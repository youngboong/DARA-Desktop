import logging
import os
import subprocess
import sys
import threading
import time
import sys
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from traceback import format_exc

from monty.serialization import MontyDecoder

from dara.server.utils import get_job_store, get_result_store, get_worker_store

logger = logging.getLogger("dara.server.worker")


_SERVER = None  # (pid, create_time) of the server process that started this worker
_WAKE_EVENT = None  # multiprocessing.Event set when a new READY task is queued


def __getattr__(name: str):
    if name == "ray":
        import ray as _ray

        globals()["ray"] = _ray
        return _ray
    if name == "run_locally":
        from jobflow.managers.local import run_locally as _run_locally

        globals()["run_locally"] = _run_locally
        return _run_locally
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


def set_wake_event(event) -> None:
    """Register the event used to wake the worker immediately when a task is queued."""
    global _WAKE_EVENT  # noqa: PLW0603
    _WAKE_EVENT = event


def notify_worker() -> None:
    """Wake the worker process immediately; safe no-op if no wake event is attached."""
    event = _WAKE_EVENT
    if event is not None:
        try:
            event.set()
        except Exception:  # noqa: BLE001
            pass


def _watch_server() -> None:
    """Remember the parent (server) process so the worker can stop when it disappears."""
    global _SERVER  # noqa: PLW0603
    import psutil

    try:
        parent = psutil.Process(os.getppid())
        _SERVER = (parent.pid, parent.create_time())
    except (psutil.Error, OSError):
        _SERVER = None


def _server_gone() -> bool:
    """True when the server that started this worker has exited (killed or crashed).

    An orphaned worker would keep taking jobs from the same database as the worker of the
    next server start; the creation time guards against a reused process id.
    """
    if _SERVER is None:
        return False
    import psutil

    pid, created = _SERVER
    try:
        return psutil.Process(pid).create_time() != created
    except psutil.NoSuchProcess:
        return True
    except (psutil.Error, OSError):
        return False


def _should_stop(stop_event) -> bool:
    return (stop_event is not None and stop_event.is_set()) or _server_gone()


def worker_process(stop_event=None, settings=None, wake_event=None):
    """Start the job worker process."""
    logger.info("Starting worker process for job execution...")
    if settings:
        for key, value in settings.items():
            if value is not None:
                os.environ[f"DARA_SERVER_{key.upper()}"] = str(value)
    if stop_event is not None:
        _watch_server()
    mark_running_jobs_as_fizzled()
    with get_worker_store() as worker_store:  # a store older than the counter: its numbers count as issued
        _record_issued(worker_store, _issued_index(worker_store))

    while not _should_stop(stop_event):
        # Read again for every job: a member set READY again by an automatic retry runs before
        # the next member of its series, which is seeded from it.
        pending = get_all_pending_jobs(sort_by_submitted_time=True)
        if pending:
            logger.debug(f"Job {pending[0]} has started...")
            run_job(pending[0], stop_event)
            continue
        if wake_event is not None:
            wake_event.wait(1.0)
            wake_event.clear()
        elif stop_event is not None:
            stop_event.wait(0.5)
        else:
            time.sleep(0.5)


def _terminate_tree(process):
    """Terminate only descendants of this task, never unrelated server jobs."""
    import psutil

    try:
        parent = psutil.Process(process.pid)
        children = parent.children(recursive=True)
        # Stop spawning new children before terminating the snapshot.
        parent.suspend()
        for child in reversed(children):
            try:
                child.kill()
            except psutil.NoSuchProcess:
                pass
        parent.kill()
        psutil.wait_procs(children + [parent], timeout=5)
    except psutil.NoSuchProcess:
        pass
    process.wait(timeout=10)


JOB_LOG_NAME = "job.log"


def _exit_message(directory, returncode) -> str:
    """Error text for a job process that ended without a result: exit code plus its last output."""
    text = "Job process exited without a completed result. Completed checkpoints are retained."
    if returncode is not None:
        text += f" Exit code: {returncode}."
    try:
        lines = (directory / JOB_LOG_NAME).read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        lines = []
    tail = [line for line in lines if line.strip()][-40:]
    if tail:
        text += "\nLast output of the job process:\n" + "\n".join(tail)
    return text


MAX_AUTO_RETRIES = 2


def _apply_remedy_to_record(record: dict, changes: dict) -> None:
    """Apply ``remedy_changes`` output to a task record's settings and kwargs in place."""
    if not isinstance(changes, dict) or not changes:
        return
    job = record.setdefault("job", {})
    metadata = job.setdefault("metadata", {})
    settings = metadata.setdefault("submission_settings", {})
    kwargs = job.get("function_kwargs")
    for key, value in changes.items():
        settings[key] = value
        if isinstance(kwargs, dict):
            if key == "candidate_prefilter":
                kwargs["candidate_prefilter"] = bool(value)
            elif key == "screening_timeout_s" and value is not None:
                kwargs["screening_timeout_s"] = float(value)
            elif key == "max_analysis_minutes" and value is not None:
                kwargs["max_runtime_s"] = float(value) * 60.0


def _maybe_schedule_auto_retry(uuid: str, directory: Path | None = None, stop_event=None) -> bool:
    """Reset a transiently FIZZLED job back to READY (up to ``MAX_AUTO_RETRIES`` times)."""
    from dara.server.failure_summary import TEMPORARY_CODES, remedy_changes, summarize_failure

    if _should_stop(stop_event):
        return False
    if directory is not None and (directory / "cancel.requested").exists():
        return False
    with get_worker_store() as store:
        record = store.query_one({"uuid": uuid})
        if not record or record.get("status") != "FIZZLED":
            return False
        failure = summarize_failure(record.get("error"))
        if not failure or failure.get("code") not in TEMPORARY_CODES:
            return False
        retries = int(record.get("auto_retries") or 0)
        if retries >= MAX_AUTO_RETRIES:
            return False
        new_retries = retries + 1
        record["auto_retries"] = new_retries
        if new_retries >= 2:
            settings = ((record.get("job") or {}).get("metadata") or {}).get("submission_settings") or {}
            changes = remedy_changes(failure["code"], settings)
            if changes:
                _apply_remedy_to_record(record, changes)
        record["status"] = "READY"
        record["error"] = None
        record["end_time"] = None
        store.update(record)
    logger.warning(
        "Auto-retrying job %s (attempt %d/%d) after transient failure (%s).",
        uuid, new_retries, MAX_AUTO_RETRIES, failure["code"],
    )
    return True


def run_job(uuid, stop_event=None):
    from dara.server.mp_router import sync_worker_mp_key
    from dara.server.task_control_router import task_directory

    with get_worker_store() as store:
        record = store.query_one({"uuid": uuid})
        if not record or record["status"] != "READY":
            return
        record.update(status="RUNNING", start_time=datetime.now(timezone.utc))
        store.update(record)
    directory = task_directory(uuid)
    directory.mkdir(parents=True, exist_ok=True)
    env = os.environ.copy()
    sync_worker_mp_key(env)
    env["DARA_TASK_PROGRESS_DIR"] = str(directory)
    process = None
    cancelled = False
    # Output of the job process goes to the task directory, so a crash without a Python
    # traceback (native crash, killed process) still leaves its reason behind.
    log = open(directory / JOB_LOG_NAME, "ab")  # noqa: SIM115 - closed in finally
    try:
        process = subprocess.Popen([sys.executable, "-m", "dara.server.job_runner", uuid], env=env,
                                   stdout=log, stderr=subprocess.STDOUT)
        while process.poll() is None:
            with get_worker_store() as store:
                record = store.query_one({"uuid": uuid})
            if record["status"] in {"CANCELLING", "CANCELLED"} or (directory / "cancel.requested").exists() or _should_stop(stop_event):
                cancelled = True
                _terminate_tree(process)
                with get_worker_store() as store:
                    record = store.query_one({"uuid": uuid})
                    if record["status"] != "COMPLETED":
                        record.update(status="CANCELLED", end_time=datetime.now(timezone.utc))
                        store.update(record)
                return
            time.sleep(0.5)
    except Exception:
        if process is not None and process.poll() is None:
            _terminate_tree(process)
        logger.exception("Job supervisor failed")
    finally:
        log.close()
        with get_worker_store() as store:
            record = store.query_one({"uuid": uuid})
            if record and record["status"] in {"RUNNING", "CANCELLING"}:
                record.update(status="FIZZLED", end_time=datetime.now(timezone.utc),
                              error=_exit_message(directory, process.poll() if process is not None else None))
                store.update(record)
        if not cancelled:
            _maybe_schedule_auto_retry(uuid, directory, stop_event)


def _flatten_seed_refs(items) -> list:
    out = []
    for item in items or []:
        if isinstance(item, (list, tuple)):
            out.extend(_flatten_seed_refs(item))
        elif item is not None:
            out.append(item)
    return out


def _sequential_seed_cifs(prev_uuid: str, worker_store, tmp_dir: str) -> list | None:
    """Extract converged phase structures (with refined lattice parameters) from ``prev_uuid``
    as temporary CIF files in ``tmp_dir``. Returns ``None`` if unavailable or unusable."""
    import re

    from dara.cif import Cif
    from dara.export.refined_cif import phase_structure

    prev_record = worker_store.query_one(criteria={"uuid": prev_uuid})
    if not prev_record or prev_record.get("status") != "COMPLETED":
        status = prev_record.get("status") if prev_record else "missing"
        logger.info(
            "Sequential handoff skipped: previous task %s has status %s; using original settings.",
            prev_uuid, status,
        )
        return None

    with get_result_store() as result_store:
        stored = result_store.query_one({"uuid": prev_uuid})
    if not stored or "output" not in stored:
        logger.info(
            "Sequential handoff skipped: no stored result for %s; using original settings.",
            prev_uuid,
        )
        return None

    document = MontyDecoder().process_decoded(stored["output"])
    final_result = getattr(document, "final_result", None)
    lst_data = getattr(final_result, "lst_data", None)
    phases_results = getattr(lst_data, "phases_results", None) or {}
    if not phases_results:
        logger.info(
            "Sequential handoff skipped: previous task %s has no converged phases; using original settings.",
            prev_uuid,
        )
        return None

    ref_by_name: dict[str, object] = {}
    doc_results = getattr(document, "results", None) or []
    candidate_refs = []
    if doc_results:
        first_entry = doc_results[0]
        if isinstance(first_entry, (list, tuple)) and first_entry:
            candidate_refs.extend(_flatten_seed_refs(first_entry[0]))
    candidate_refs.extend(_flatten_seed_refs(getattr(document, "input_cifs", None)))
    for cif in candidate_refs:
        fname = getattr(cif, "filename", None) or ""
        if fname:
            ref_by_name.setdefault(fname, cif)
            ref_by_name.setdefault(Path(str(fname)).stem, cif)

    seed_dir = Path(tmp_dir) / "sequential_seed"
    seed_dir.mkdir(parents=True, exist_ok=True)
    seed_cifs: list[Cif] = []
    for index, phase_name in enumerate(phases_results):
        ref_cif = ref_by_name.get(phase_name)
        try:
            structure, _ = phase_structure(phase_name, final_result, reference_cif=ref_cif)
            cif = Cif.from_structure(structure, filename=phase_name)
        except Exception:  # noqa: BLE001
            logger.warning(
                "Sequential handoff: could not extract refined structure for phase %s from %s",
                phase_name, prev_uuid, exc_info=True,
            )
            if ref_cif is None:
                continue
            cif = ref_cif
        safe_stem = re.sub(r"[^A-Za-z0-9._()-]+", "_", str(phase_name)).strip("_") or f"phase_{index}"
        cif_path = seed_dir / f"{index:02d}_{safe_stem}.cif"
        cif_path.write_text(str(cif), encoding="utf-8")
        loaded = Cif.from_file(cif_path)
        loaded.filename = phase_name
        seed_cifs.append(loaded)

    if not seed_cifs:
        logger.info(
            "Sequential handoff skipped: no extractable phase structures from %s; using original settings.",
            prev_uuid,
        )
        return None
    return seed_cifs


def _apply_sequential_handoff(job_record: dict, job_obj, worker_store, tmp_dir: str) -> bool:
    """When ``job_record`` belongs to a sequential series with a previous task, seed ``job_obj``
    from the previous task's converged phase structures (falling back cleanly on any failure)."""
    series_meta = ((job_record.get("job") or {}).get("metadata") or {}).get("series") or {}
    if not series_meta.get("sequential"):
        return False
    prev_uuid = series_meta.get("prev_uuid")
    if not prev_uuid:
        return False
    try:
        from dara import known_phases

        seed_cifs = _sequential_seed_cifs(prev_uuid, worker_store, tmp_dir)
        if not seed_cifs:
            return False
        kwargs = getattr(job_obj, "function_kwargs", None)
        if not isinstance(kwargs, dict):
            return False
        if kwargs.get("analysis_mode") == "known_mixture":
            # Known-phase refinement: the previous fit never shortens the analyst's phase list.
            fixed = list(kwargs.get("fixed_phase_cifs") or [])
            if fixed:  # phase set: a refined structure replaces its own entry, the rest stays as submitted
                refined = {cif.filename: cif for cif in seed_cifs}
                seeded = [refined.get(cif.filename or cif.name, cif) for cif in fixed]
                carried = sum(new is not old for new, old in zip(seeded, fixed))
                if carried:
                    kwargs["fixed_phase_cifs"] = seeded
                logger.info(
                    "Sequential handoff for %s: %d of %d listed structure(s) start from %s.",
                    job_record.get("uuid"), carried, len(fixed), prev_uuid,
                )
                return bool(carried)
            # formula list: seeded only when the previous fit holds every listed phase
            listed = {known_phases.reduced_formula(formula) for formula in kwargs.get("precursors") or []}
            fitted = {known_phases.reduced_formula(formula) for formula in known_phases.formulas_of_cifs(seed_cifs)}
            if not listed <= fitted:
                logger.info(
                    "Sequential handoff skipped for %s: a listed phase is not in the fit of %s; "
                    "using original settings.", job_record.get("uuid"), prev_uuid,
                )
                return False
        kwargs["analysis_mode"] = "known_mixture"
        kwargs["fixed_phase_cifs"] = seed_cifs
        uploads = list(kwargs.get("additional_cifs") or [])
        if uploads:  # an upload fitted before arrives refined in the seed; its copy would be refined twice
            from dara.cif_names import unique_stems

            seed_names = {cif.filename for cif in seed_cifs}
            # the job names uploads by structure (``cif.name``), as the previous fit lists them
            kwargs["additional_cifs"] = [
                cif for cif, stem in zip(uploads, unique_stems([cif.name for cif in uploads])) if stem not in seed_names
            ]
        kwargs["precursors"] = known_phases.formulas_of_cifs(seed_cifs)
        kwargs["cif_dbs"] = []
        search_kwargs = dict(kwargs.get("search_kwargs") or {})
        search_kwargs["max_phases"] = max(1, len(seed_cifs))
        kwargs["search_kwargs"] = search_kwargs
        logger.info(
            "Sequential handoff applied for %s: seeded %d converged phase(s) from %s.",
            job_record.get("uuid"), len(seed_cifs), prev_uuid,
        )
        return True
    except Exception:  # noqa: BLE001 - never crash a sequential task; fall back to original params
        logger.warning(
            "Sequential handoff failed for %s (prev %s); falling back to original settings.",
            job_record.get("uuid"), prev_uuid, exc_info=True,
        )
        return False


def _extract_output_document(uuid: str, result):
    """Load the completed output document from ``result_store`` (falling back to ``run_locally``'s return)."""
    try:
        with get_result_store() as result_store:
            stored = result_store.query_one({"uuid": uuid})
        if stored and "output" in stored:
            return MontyDecoder().process_decoded(stored["output"])
    except Exception:
        logger.debug("Could not read result_store output for %s", uuid, exc_info=True)
    if isinstance(result, dict):
        responses = result.get(uuid)
        if isinstance(responses, dict) and responses:
            first = next(iter(responses.values()))
            return getattr(first, "output", first)
    return None


def _sequential_fit_metrics(document) -> tuple[float | None, int]:
    """Return ``(rwp, n_unexplained_sig)`` for a completed sequential handoff document."""
    final_result = getattr(document, "final_result", None) if document is not None else None
    if final_result is None:
        return None, 0
    rwp = getattr(getattr(final_result, "lst_data", None), "rwp", None)
    n_sig = 0
    try:
        from dara.server.api_router import _classified_peak_diagnostics

        diag = _classified_peak_diagnostics(document, final_result, hint_mode="off")
        by_class = (diag or {}).get("counts_by_class") or {}
        n_sig = int(by_class.get("significant") or 0)
    except Exception:
        logger.debug("Could not classify missing peaks for sequential fallback check", exc_info=True)
    return rwp, n_sig


def _has_not_adoptable_caution(cautions) -> bool:
    for item in cautions or []:
        if not isinstance(item, dict):
            continue
        code = str(item.get("code") or "").lower()
        msg = str(item.get("message") or "").lower()
        if code in {"not_adoptable", "lattice_undetermined"} or "not adoptable" in msg:
            return True
    return False


def _maybe_auto_adopt(job: dict, document) -> bool:
    """Auto-adopt ``best`` on ``job`` when ``auto_adopt_high`` is set and verdict is adoptable High."""
    settings = ((job.get("job") or {}).get("metadata") or {}).get("submission_settings") or {}
    if not settings.get("auto_adopt_high") or document is None:
        return False
    try:
        from dara.server.api_router import summarize_document

        doc_summary = summarize_document(job, document, persist_summary=False)
        final_res = (doc_summary or {}).get("final_result")
        if not isinstance(final_res, dict):
            return False
        verdict = ((final_res.get("confidence") or {}).get("overall") or {}).get("level")
        if verdict != "high" or _has_not_adoptable_caution(final_res.get("cautions")):
            return False
        now_iso = datetime.now(timezone.utc).isoformat()
        job["review"] = {
            "selection": "best",
            "adopted": "best",
            "auto_adopted": True,
            "adopted_at": now_iso,
            "updated_at": now_iso,
            "notes": "Auto-adopted (high confidence)",
        }
        return True
    except Exception:
        logger.warning("Auto-adopt check failed for job %s", job.get("uuid"), exc_info=True)
        return False


def execute_job(uuid):
    """Run a job remotely by its UUID."""
    run_locally_fn = globals().get("run_locally")
    if run_locally_fn is None:
        from jobflow.managers.local import run_locally as run_locally_fn

    from dara.server.automation_summary import should_fallback_sequential
    from dara.task_progress import report_progress

    report_progress("Starting the refinement")
    with get_worker_store() as worker_store:
        job = worker_store.query_one(criteria={"uuid": uuid})
        try:
            fallback_used = False
            fallback_reasons: list[str] = []
            with TemporaryDirectory() as tmp_dir:
                job_obj = MontyDecoder().process_decoded(job["job"])
                original_kwargs = deepcopy(getattr(job_obj, "function_kwargs", None))
                original_mode = (
                    original_kwargs.get("analysis_mode")
                    if isinstance(original_kwargs, dict)
                    else None
                )
                series_meta = ((job.get("job") or {}).get("metadata") or {}).get("series") or {}
                handed_off = _apply_sequential_handoff(job, job_obj, worker_store, tmp_dir)
                can_fallback = bool(
                    handed_off
                    and series_meta.get("sequential_fallback", True)
                    and original_mode in {"elemental", "reaction"}
                )
                seeded_error = None
                result = None
                try:
                    result = run_locally_fn(
                        job_obj,
                        raise_immediately=True,
                        store=get_job_store(get_result_store()),
                        root_dir=tmp_dir,
                    )
                except Exception as exc:
                    if not can_fallback:
                        raise
                    seeded_error = exc
                    logger.info(
                        "Sequential seeded run for %s failed (%s); evaluating fallback.",
                        uuid, exc,
                    )

                if can_fallback:
                    if seeded_error is not None:
                        rwp, n_unexplained_sig = None, 0
                    else:
                        seeded_doc = _extract_output_document(uuid, result)
                        rwp, n_unexplained_sig = _sequential_fit_metrics(seeded_doc)
                    prev_uuid = series_meta.get("prev_uuid")
                    prev_rwp = None
                    if prev_uuid:
                        prev_record = worker_store.query_one(criteria={"uuid": prev_uuid})
                        if prev_record:
                            prev_summary = prev_record.get("summary") or {}
                            prev_rwp = (
                                prev_summary.get("final_rwp")
                                if prev_summary.get("final_rwp") is not None
                                else prev_summary.get("best_rwp")
                            )
                    trigger, reasons = should_fallback_sequential(rwp, prev_rwp, n_unexplained_sig)
                    if trigger:
                        logger.info(
                            "Sequential fallback triggered for %s (reasons=%s); restoring %s search.",
                            uuid, reasons, original_mode,
                        )
                        job_obj.function_kwargs = deepcopy(original_kwargs)
                        fallback_dir = Path(tmp_dir) / "fallback"
                        fallback_dir.mkdir(parents=True, exist_ok=True)
                        result = run_locally_fn(
                            job_obj,
                            raise_immediately=True,
                            store=get_job_store(get_result_store()),
                            root_dir=str(fallback_dir),
                        )
                        fallback_used = True
                        fallback_reasons = list(reasons)
                    elif seeded_error is not None:
                        raise seeded_error

            job = worker_store.query_one(criteria={"uuid": uuid})
            if series_meta.get("sequential") and series_meta.get("prev_uuid"):
                # What the hand-over did for this member (shown on the series and task pages).
                series = job.setdefault("job", {}).setdefault("metadata", {}).setdefault("series", {})
                series["handoff"] = "fallback" if fallback_used else "seeded" if handed_off else "skipped"
                if handed_off:
                    seed = worker_store.query_one(criteria={"uuid": series_meta["prev_uuid"]}, properties=["index"])
                    series["seed_task"] = (seed or {}).get("index")
            if fallback_used:
                job.setdefault("job", {}).setdefault("metadata", {}).setdefault("series", {})
                job["job"]["metadata"]["series"]["fallback_from_sequential"] = True
                job["job"]["metadata"]["series"]["fallback_reasons"] = fallback_reasons
            job["status"] = "COMPLETED"
            job["end_time"] = datetime.now(tz=timezone.utc)
            job["result"] = result
            try:
                from dara.server.task_summary import runtime_seconds, summarize_stored_result

                job["summary"] = summarize_stored_result(
                    uuid, runtime_seconds(job.get("start_time"), job["end_time"])
                )
            except Exception:
                logger.exception("Could not build the result summary for job %s", uuid)
            if ((job.get("job") or {}).get("metadata") or {}).get("submission_settings", {}).get("auto_adopt_high"):
                _maybe_auto_adopt(job, _extract_output_document(uuid, result))
            worker_store.update(job)
            return result
        except Exception:
            job = worker_store.query_one(criteria={"uuid": uuid})
            job["status"] = "FIZZLED"
            job["error"] = format_exc()
            job["end_time"] = datetime.now(tz=timezone.utc)
            worker_store.update(job)
        except KeyboardInterrupt:
            job["status"] = "FIZZLED"
            job["error"] = format_exc()
            worker_store.update(job)
            raise
        finally:
            ray_mod = globals().get("ray") or sys.modules.get("ray")
            if ray_mod is not None and ray_mod.is_initialized():
                ray_mod.shutdown()


_TASK_COUNTER = {"_id": "task_index"}
_TASK_RECORD_LOCK = threading.Lock()


def _issued_index(worker_store) -> int:
    """Highest task number ever issued: the counter kept beside the tasks, or the newest task of
    a store written before the counter existed."""
    newest = next(
        iter(worker_store.query(properties=["index"], sort={"index": -1}, limit=1)),
        None,
    )
    counter = worker_store._collection.database["counters"].find_one(_TASK_COUNTER) or {}
    return max(counter.get("value", 0), newest["index"] if newest else 0)


def _record_issued(worker_store, index: int) -> None:
    """Raise the counter to ``index``; it only grows, so deleting a task never frees its number."""
    worker_store._collection.database["counters"].update_one(
        _TASK_COUNTER, {"$max": {"value": index}}, upsert=True
    )


def add_task_record(record: dict) -> int:
    """Store a new task record under the next task id; returns the id."""
    settings = ((record.get("job") or {}).get("metadata") or {}).get("submission_settings") or {}
    extra: dict = {}
    ext_id = record.get("external_id") or settings.get("external_id")
    if isinstance(ext_id, str) and ext_id.strip():
        extra["external_id"] = ext_id.strip()[:120]
    idem = record.get("idempotency_key") or settings.get("idempotency_key")
    if isinstance(idem, str) and idem.strip():
        extra["idempotency_key"] = idem.strip()[:160]
    with _TASK_RECORD_LOCK, get_worker_store() as worker_store:
        next_index = _issued_index(worker_store) + 1
        _record_issued(worker_store, next_index)  # before the record: a failed write skips a number at worst
        worker_store.update({**record, **extra, "index": next_index})
    if record.get("status") == "READY":
        notify_worker()
    return next_index  # never issued twice: the counter remembers the numbers of deleted tasks


def add_job_to_queue(job, user):
    """Add a job to the queue for remote execution."""
    return add_task_record({
        "uuid": job.uuid,
        "job": job.as_dict(),
        "status": "READY",
        "submitted_time": datetime.now(tz=timezone.utc),
        "user": user,
    })


def get_all_pending_jobs(sort_by_submitted_time=False):
    """Add all pending jobs to the queue for remote execution."""
    with get_worker_store() as worker_store:
        jobs = worker_store.query(
            criteria={"status": "READY"},
            properties=["uuid"],  # polled every 3 s: skip decoding every stored pattern
            sort={"submitted_time": 1} if sort_by_submitted_time else None,
        )
        return [job["uuid"] for job in jobs]


def mark_running_jobs_as_fizzled(identification: bool = False):
    """Mark all running jobs as fizzled. Identification tasks are computed by the server, not by
    this worker: they are left alone (the worker starts while the server already takes requests)
    and ``identification=True`` (the server's start-up) marks only those."""
    from dara.server.identification_router import is_identification

    with get_worker_store() as worker_store:
        running_jobs = list(worker_store.query(criteria={"status": "RUNNING"})) + list(worker_store.query(criteria={"status": "CANCELLING"}))
        for job in running_jobs:
            if is_identification(job) != identification:
                continue
            job["status"] = "FIZZLED"
            job["end_time"] = datetime.now(tz=timezone.utc)
            job["error"] = ("The server stopped before the identification finished." if identification
                            else "Unexpected shutdown of the worker process.")
            worker_store.update(job)
            logger.warning(
                f"Job {job['uuid']} marked as fizzled due to previous shutdown."
            )
