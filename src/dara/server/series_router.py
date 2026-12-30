"""Series batch analysis: submit several patterns as one ordered series and inspect it."""

from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import re
import shutil
import tempfile
import threading
from collections import OrderedDict
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated, Literal, Optional
from uuid import uuid4

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field

from dara.cif import Cif
from dara.series import parse_series_variables, series_order
from dara.server.task_summary import SUMMARY_REFRESH_GAVE_UP
from dara.server.utils import convert_to_local_tz, get_worker_store
try:
    from dara.server.utils import default_user, resolve_user
except ImportError:  # concurrent build fallback until dara.server.utils provides them
    def default_user() -> str:
        from dara.server import utils as _utils

        fn = getattr(_utils, "default_user", None)
        if fn is not None:
            return fn()
        import getpass

        for key in ("USERNAME", "USER", "LOGNAME"):
            value = (os.environ.get(key) or "").strip()
            if value:
                return value
        try:
            return (getpass.getuser() or "").strip() or "unknown"
        except Exception:
            return "unknown"

    def resolve_user(user: str | None = "") -> str:
        from dara.server import utils as _utils

        fn = getattr(_utils, "resolve_user", None)
        if fn is not None:
            return fn(user)
        cleaned = (user or "").strip()
        return cleaned or default_user()
from dara.xrd import load_pattern

logger = logging.getLogger("dara.server.series")

router = APIRouter(prefix="/api")

MAX_SERIES_FILES = 50
MIN_SERIES_FILES = 2
TIME_FORMAT = "%Y-%m-%d %H:%M:%S"

# Tasks whose summary could not be upgraded to the current schema; do not decode
# their stored documents again on every poll of the series page (shared with /api/tasks).
_summary_refresh_gave_up = SUMMARY_REFRESH_GAVE_UP


def _build_job(pattern, name, **fields):
    """Build one analysis job (wrapper so tests can replace it)."""
    from dara.server.api_router import build_submission_job

    return build_submission_job(pattern, name, **fields)


def _queue(job, user):
    """Queue a job and return its index (wrapper so tests can replace it)."""
    from dara.server.worker import add_job_to_queue

    return add_job_to_queue(job, user=user)


def _wavelength_mismatch(pattern, path, wavelength):
    """Recorded-vs-selected wavelength check (wrapper so tests can replace it)."""
    from dara.server.api_router import _wavelength_mismatch as check

    return check(pattern, path, wavelength)


class SeriesPreviewRequest(BaseModel):
    filenames: list[str] = Field(default_factory=list, max_length=MAX_SERIES_FILES)


def _preview(filenames: list[str]) -> dict:
    parsed = parse_series_variables(filenames)
    order = series_order(filenames, parsed["variables"])
    return {
        "unit": parsed["unit"],
        "items": [
            {"filename": name, "order": position, "variable": variable}
            for name, position, variable in zip(filenames, order, parsed["variables"])
        ],
    }


@router.post("/series/preview")
async def preview_series(request: SeriesPreviewRequest):
    """Parse the ordering variable from file names without touching any file."""
    return _preview([Path(name).name for name in request.filenames])


# Modes that search the element system; the others refine the phases the user entered.
PER_FILE_CHEMISTRY_MODES = ("elemental", "search_match")


def file_chemistry(filename: str, enabled: bool) -> dict:
    """``elements`` / ``precursor_formulas`` form fields from the file name (``{}`` when off or none)."""
    import json

    from dara.filename_chemistry import suggest_filename_chemistry

    if not enabled:
        return {}
    chemistry = suggest_filename_chemistry(filename)
    if not chemistry.get("elements"):
        return {}
    return {"elements": json.dumps(chemistry["elements"]), "precursor_formulas": json.dumps(chemistry.get("formulas") or [])}


def _prefixed(exc: HTTPException, filename: str) -> HTTPException:
    if isinstance(exc.detail, str):
        return HTTPException(status_code=exc.status_code, detail=f"{filename}: {exc.detail}")
    return exc


@router.post("/submit-series")
async def submit_series(
    pattern_files: Annotated[list[UploadFile], File()],
    user: Annotated[str, Form()] = "",
    series_name: Annotated[str, Form()] = "",
    precursor_formulas: Annotated[str, Form()] = "[]",
    elements: Annotated[str, Form()] = "[]",
    must_elements: Annotated[str, Form()] = "[]",
    analysis_mode: Annotated[str, Form()] = "",
    instrument_profile: Annotated[str, Form()] = "Aeris-fds-Pixcel1d-Medipix3",
    wavelength: Annotated[str, Form()] = "Cu",
    temperature: Annotated[int, Form()] = -1,
    atmosphere: Annotated[str, Form()] = "air",
    use_cod: Annotated[bool, Form()] = True,
    use_mp: Annotated[bool, Form()] = True,
    mp_e_hull_cutoff: Annotated[float, Form()] = 0.05,
    max_mp_structures: Annotated[int, Form()] = 100,
    additional_phases: Annotated[list[UploadFile], File()] = None,
    library_cif_ids: Annotated[str, Form()] = "[]",
    two_theta_min: Annotated[float | None, Form()] = None,
    two_theta_max: Annotated[float | None, Form()] = None,
    excluded_ranges: Annotated[str, Form()] = "[]",
    refinement_controls: Annotated[str, Form()] = "{}",
    confirm_wavelength: Annotated[bool, Form()] = False,
    candidate_prefilter: Annotated[Optional[bool], Form()] = None,
    screening_timeout_s: Annotated[Optional[float], Form()] = None,
    max_analysis_minutes: Annotated[Optional[float], Form()] = None,
    internal_standard: Annotated[str, Form()] = "",
    phase_set_task_id: Annotated[Optional[int], Form()] = None,
    per_file_chemistry: Annotated[bool, Form()] = False,
    grouped: Annotated[bool, Form()] = True,
    sequential: Annotated[bool, Form()] = False,
    external_id: Annotated[str, Form()] = "",
    target_phase: Annotated[str, Form()] = "",
    target_purity_pct: Annotated[Optional[float], Form()] = None,
    auto_adopt_high: Annotated[bool, Form()] = False,
    sequential_fallback: Annotated[bool, Form()] = True,
):
    """Validate and build every job first, then queue them all in series order.

    ``per_file_chemistry``: each file runs with the elements and formulas its name gives (a batch
    of different samples); a name without chemistry runs with the form's elements and formulas. Only
    the modes that search the element system take it: the phases entered for a Known-phase or
    Reaction run are never replaced by a file name.

    ``grouped=False``: a batch of independent files. Each file becomes an ordinary task, queued in
    file order; no series is recorded and ``series_name`` is not needed."""
    per_file_chemistry = per_file_chemistry and analysis_mode in PER_FILE_CHEMISTRY_MODES
    name = (series_name or "").strip()
    if grouped and not 1 <= len(name) <= 120:
        raise HTTPException(status_code=400, detail="Series name must be 1 to 120 characters")
    files = list(pattern_files or [])
    if not MIN_SERIES_FILES <= len(files) <= MAX_SERIES_FILES:
        raise HTTPException(
            status_code=400,
            detail=f"{'A series needs' if grouped else 'Submit'} {MIN_SERIES_FILES} to {MAX_SERIES_FILES} pattern files",
        )
    filenames = [Path(item.filename or "pattern.xy").name for item in files]
    duplicates = sorted({item for item in filenames if filenames.count(item) > 1})
    if duplicates:
        raise HTTPException(
            status_code=400,
            detail=f"Duplicate file names in the series: {', '.join(duplicates)}",
        )

    phase_set = None

    def build_jobs():  # pattern files and CIFs parsed in a worker thread: 20 files take ~20 s
        cifs = []
        if additional_phases:
            with tempfile.TemporaryDirectory() as temp_dir:
                for phase in additional_phases:
                    phase_name = Path(phase.filename or "reference.cif").name
                    with open(Path(temp_dir) / phase_name, "wb") as handle:
                        shutil.copyfileobj(phase.file, handle)
                    cif_file = Cif.from_file(Path(temp_dir) / phase_name)
                    if not cif_file.data:
                        raise HTTPException(status_code=400, detail="Invalid additional CIF file provided")
                    cifs.append(cif_file)

        fields = {
            "analysis_mode": analysis_mode,
            "precursor_formulas": precursor_formulas,
            "elements": elements,
            "must_elements": must_elements,
            "instrument_profile": instrument_profile,
            "wavelength": wavelength,
            "temperature": temperature,
            "atmosphere": atmosphere,
            "use_cod": use_cod,
            "use_mp": use_mp,
            "mp_e_hull_cutoff": mp_e_hull_cutoff,
            "max_mp_structures": max_mp_structures,
            "library_cif_ids": library_cif_ids,
            "two_theta_min": two_theta_min,
            "two_theta_max": two_theta_max,
            "excluded_ranges": excluded_ranges,
            "refinement_controls": refinement_controls,
            "candidate_prefilter": candidate_prefilter,
            "screening_timeout_s": screening_timeout_s,
            "max_analysis_minutes": max_analysis_minutes,
            "internal_standard": internal_standard,
            "external_id": external_id,
            "target_phase": target_phase,
            "target_purity_pct": target_purity_pct,
            "auto_adopt_high": auto_adopt_high,
        }
        if phase_set is not None:  # every file of the series gets the same exact structures
            fields["phase_set_cifs"] = phase_set
            fields["phase_set_from"] = phase_set_task_id
        jobs = []
        for upload, filename in zip(files, filenames):
            try:
                with tempfile.TemporaryDirectory() as pattern_dir:
                    pattern_path = Path(pattern_dir) / filename
                    with open(pattern_path, "wb") as handle:
                        shutil.copyfileobj(upload.file, handle)
                    try:
                        pattern = load_pattern(pattern_path)
                    except Exception as exc:
                        raise HTTPException(
                            status_code=400, detail=f"Could not read pattern: {exc}"  # prefixed below
                        )
                    if not confirm_wavelength:
                        mismatch = _wavelength_mismatch(pattern, pattern_path, wavelength)
                        if mismatch:
                            raise HTTPException(status_code=400, detail={**mismatch, "filename": filename})
                jobs.append(_build_job(pattern, filename, **{**fields, **file_chemistry(filename, per_file_chemistry)},
                                       additional_cifs=list(cifs)))
            except HTTPException as exc:
                raise _prefixed(exc, filename) from exc
            except Exception as exc:
                raise HTTPException(status_code=400, detail=f"{filename}: {exc}") from exc
        return jobs

    try:
        if phase_set_task_id is not None:
            from dara.server.api_router import resolve_phase_set

            phase_set = await resolve_phase_set(phase_set_task_id)
        jobs = await asyncio.to_thread(build_jobs)
    except HTTPException:
        raise
    except Exception as exc:
        logger.warning("Series submission failed", exc_info=True)
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    resolved_user = resolve_user(user)
    if not grouped:
        return {"message": "submitted", "task_ids": [_queue(job, resolved_user) for job in jobs]}

    parsed = parse_series_variables(filenames)
    order = series_order(filenames, parsed["variables"])
    series_id = uuid4().hex[:12]
    queued = sorted(range(len(jobs)), key=lambda index: order[index])
    prev_uuid = None
    for index in queued:
        series_meta = {
            "id": series_id,
            "name": name,
            "order": order[index],
            "size": len(jobs),
            "variable": parsed["variables"][index],
            "sequential": bool(sequential),
            "sequential_fallback": bool(sequential_fallback),
        }
        if sequential and prev_uuid is not None:
            series_meta["prev_uuid"] = prev_uuid
        jobs[index].metadata["series"] = series_meta
        prev_uuid = getattr(jobs[index], "uuid", None)
    task_ids = [_queue(jobs[index], resolved_user) for index in queued]
    return {
        "message": "submitted",
        "series_id": series_id,
        "task_ids": task_ids,
        "variables": [parsed["variables"][index] for index in queued],
        "unit": parsed["unit"],
        "sequential": bool(sequential),
    }


# --- listing -------------------------------------------------------------------------

_LIST_PROPERTIES = ["index", "status", "submitted_time", "job.metadata", "job.name"]
_DETAIL_PROPERTIES = [
    "index", "uuid", "status", "submitted_time", "start_time", "end_time", "summary",
    "job.metadata", "job.name", "user", "review.selection", "error",
]
# Fields of a series item taken from its Results list row (``api_router.list_row``).
_ROW_FIELDS = ("sample", "adopted", "created_on", "user", "error_summary", "progress")


def _series_of(record: dict) -> dict | None:
    series = ((record.get("job") or {}).get("metadata") or {}).get("series")
    return series if isinstance(series, dict) and series.get("id") else None


def _query_series(properties: list[str], series_id: str | None = None) -> list[dict]:
    criteria = (
        {"job.metadata.series.id": series_id}
        if series_id
        else {"job.metadata.series": {"$exists": True}}
    )
    with get_worker_store() as store:
        try:
            records = list(store.query(criteria=criteria, properties=properties))
        except Exception:
            logger.info("Series query failed; scanning all tasks", exc_info=True)
            records = list(store.query({}, properties=properties))
    return [record for record in records if (series := _series_of(record)) and (not series_id or series["id"] == series_id)]


def _stamp(value) -> str | None:
    if value is None:
        return None
    try:
        return convert_to_local_tz(value).strftime(TIME_FORMAT)
    except Exception:
        return None


def _unit_of(variables) -> str | None:
    return next((item.get("unit") for item in variables if isinstance(item, dict)), None)


@router.get("/series")
async def list_series():
    """Series overview, newest first."""
    from dara.server.identification_router import is_identification

    groups: dict[str, dict] = {}
    for record in _query_series(_LIST_PROPERTIES):
        series = _series_of(record)
        group = groups.setdefault(
            series["id"],
            {"series_id": series["id"], "name": series.get("name") or "", "times": [], "n_tasks": 0,
             "n_completed": 0, "n_failed": 0, "n_fizzled": 0, "n_cancelled": 0, "variables": [],
             "is_identification": False},
        )
        group["n_tasks"] += 1
        status = record.get("status")
        group["n_completed"] += status == "COMPLETED"
        group["n_fizzled"] += status == "FIZZLED"
        group["n_cancelled"] += status == "CANCELLED"
        group["n_failed"] += status in {"FIZZLED", "CANCELLED"}
        group["is_identification"] = group["is_identification"] or is_identification(record)
        group["variables"].append(series.get("variable"))
        if record.get("submitted_time") is not None:
            group["times"].append(record["submitted_time"])
    items = []
    for group in groups.values():
        created = min(group["times"]) if group["times"] else None
        items.append((
            created,
            {
                "series_id": group["series_id"],
                "name": group["name"],
                "created_on": _stamp(created),
                "n_tasks": group["n_tasks"],
                "n_completed": group["n_completed"],
                "n_failed": group["n_failed"],
                "n_fizzled": group["n_fizzled"],
                "n_cancelled": group["n_cancelled"],
                "unit": _unit_of(group["variables"]),
                "analysis_mode": "identification" if group["is_identification"] else None,
            },
        ))
    items.sort(key=lambda pair: (_sort_time(pair[0]), pair[1]["series_id"]), reverse=True)
    return {"series": [item for _, item in items]}


def _sort_time(value) -> float:
    try:
        return value.timestamp() if value.tzinfo else value.replace(tzinfo=None).timestamp()
    except Exception:
        return 0.0


def _refreshed_summary(record: dict) -> dict | None:
    """Return a current-schema summary for a completed task, upgrading and persisting if needed."""
    from dara.server import task_summary

    # ``get_worker_store`` is resolved here so tests can replace it on this module.
    return task_summary.refresh_stale_summary(record, lambda: get_worker_store())


@router.get("/series/{series_id}")
async def get_series(series_id: str):
    records = _query_series(_DETAIL_PROPERTIES, series_id)
    if not records:
        raise HTTPException(status_code=404, detail="Series not found")
    from dara.server.api_router import list_row

    entries = []
    for record in records:
        series = _series_of(record)
        summary = _refreshed_summary(record)
        row = list_row(record, summary)
        entries.append({
            **{key: row[key] for key in _ROW_FIELDS},
            "task_id": record["index"],
            "name": (record.get("job") or {}).get("name"),
            "order": series.get("order", 0),
            "variable": series.get("variable"),
            # sequential hand-over of a completed member ("seeded" | "skipped" | "fallback", else None) and its source task
            "handoff": series.get("handoff"),
            "seed_task": series.get("seed_task"),
            "state": record.get("status"),
            "summary": summary,
            "_time": record.get("submitted_time"),
        })
    entries.sort(key=lambda item: (item["order"], item["task_id"]))
    times = [item.pop("_time") for item in entries if item["_time"] is not None]
    for item in entries:
        item.pop("_time", None)
    first = _series_of(records[0])
    return {
        "series_id": series_id,
        "name": first.get("name") or "",
        "unit": _unit_of([item["variable"] for item in entries]),
        "created_on": _stamp(min(times)) if times else None,
        "sequential": bool(first.get("sequential", False)),
        "items": entries,
    }


class SeriesRetryRequest(BaseModel):
    include_cancelled: bool = False


def _series_checkpoint_dir(uuid_value: str) -> Path | None:
    from dara.server.task_control_router import task_directory

    try:
        return task_directory(uuid_value)
    except ValueError:
        return None


@router.post("/series/{series_id}/cancel")
async def cancel_series(series_id: str):
    """Cancel queued and running members of a series (queued first to block sequential handoff)."""
    light = _query_series(["index", "uuid", "status", "job.metadata.series"], series_id)
    if not light:
        raise HTTPException(status_code=404, detail="Series not found")
    light.sort(key=lambda record: (_series_of(record).get("order", 0), record["index"]))

    ready_ids = [record["index"] for record in light if record.get("status") == "READY"]
    running_ids = [record["index"] for record in light if record.get("status") in {"RUNNING", "CANCELLING"}]
    cancelled: list[int] = []
    stopping: list[int] = []

    def touch_cancel(uuid_value: str) -> None:
        directory = _series_checkpoint_dir(uuid_value)
        if directory is None:
            return
        directory.mkdir(parents=True, exist_ok=True)
        (directory / "cancel.requested").touch()

    with get_worker_store() as store:
        # Mark READY -> CANCELLED first so the sequential worker cannot start task N+1 mid-cancel.
        for task_id in ready_ids:
            record = store.query_one({"index": task_id})
            if not record or record.get("status") != "READY":
                continue
            touch_cancel(record["uuid"])
            record.update(status="CANCELLED", end_time=datetime.now(timezone.utc))
            store.update(record)
            cancelled.append(task_id)

        for task_id in running_ids:
            record = store.query_one({"index": task_id})
            if not record:
                continue
            status = record.get("status")
            if status == "READY":
                touch_cancel(record["uuid"])
                record.update(status="CANCELLED", end_time=datetime.now(timezone.utc))
                store.update(record)
                cancelled.append(task_id)
            elif status == "RUNNING":
                touch_cancel(record["uuid"])
                record["status"] = "CANCELLING"
                store.update(record)
                stopping.append(task_id)
            elif status == "CANCELLING":
                touch_cancel(record["uuid"])
                stopping.append(task_id)

    return {"series_id": series_id, "cancelled": cancelled, "stopping": stopping}


@router.post("/series/{series_id}/retry")
async def retry_series(series_id: str, request: SeriesRetryRequest | None = None):
    """Reset failed (and optionally cancelled) series members in-place back to READY."""
    from dara.server.identification_router import is_identification

    request = request or SeriesRetryRequest()
    light = _query_series(["index", "uuid", "status", "job.metadata"], series_id)
    if not light:
        raise HTTPException(status_code=404, detail="Series not found")
    if any(is_identification(record) for record in light):
        raise HTTPException(
            status_code=409,
            detail="Identification series cannot be retried on the Rietveld queue; rerun from Submit.",
        )
    light.sort(key=lambda record: (_series_of(record).get("order", 0), record["index"]))

    statuses = {"FIZZLED", "CANCELLED"} if request.include_cancelled else {"FIZZLED"}
    target_ids = [record["index"] for record in light if record.get("status") in statuses]
    if not target_ids:
        detail = "No failed or cancelled tasks to retry." if request.include_cancelled else "No failed tasks to retry."
        raise HTTPException(status_code=409, detail=detail)

    retried: list[int] = []
    with get_worker_store() as store:
        for task_id in target_ids:
            record = store.query_one({"index": task_id})
            if not record or record.get("status") not in statuses:
                continue
            record["status"] = "READY"
            record["error"] = None
            record["start_time"] = None
            record["end_time"] = None
            record["summary"] = None
            record["auto_retries"] = 0
            series_meta = ((record.get("job") or {}).get("metadata") or {}).get("series")
            if isinstance(series_meta, dict):
                for key in ("handoff", "seed_task", "fallback_from_sequential", "fallback_reasons"):
                    series_meta.pop(key, None)
            store.update(record)
            _summary_refresh_gave_up.discard(record["uuid"])
            directory = _series_checkpoint_dir(record["uuid"])
            if directory is not None:
                for filename in ("cancel.requested", "progress.json"):
                    try:
                        (directory / filename).unlink(missing_ok=True)
                    except OSError:
                        logger.warning("Could not unlink %s for task %s", filename, task_id, exc_info=True)
            retried.append(task_id)

    if not retried:
        detail = "No failed or cancelled tasks to retry." if request.include_cancelled else "No failed tasks to retry."
        raise HTTPException(status_code=409, detail=detail)
    return {"series_id": series_id, "retried": retried}


@router.delete("/series/{series_id}")
async def delete_series(series_id: str):
    """Delete an entire series and all member task records once none are active."""
    from dara.server.api_router import delete_task_record

    records = _query_series(["index", "status", "job.metadata.series"], series_id)
    if not records:
        raise HTTPException(status_code=404, detail="Series not found")
    if any(record.get("status") in {"READY", "RUNNING", "CANCELLING"} for record in records):
        raise HTTPException(status_code=409, detail="Stop active tasks before deleting this series.")
    records.sort(key=lambda record: (_series_of(record).get("order", 0), record["index"]))
    deleted: list[int] = []
    for record in records:
        task_id = record["index"]
        delete_task_record(task_id)
        deleted.append(task_id)
    return {"message": "deleted", "series_id": series_id, "deleted": deleted}


# ---------------------------------------------------------------------------
# stacked-pattern figure of a series
# ---------------------------------------------------------------------------

DEFAULT_MIN_WEIGHT_PERCENT = 1.0  # refined phases below this in every task start unselected
_FIGURE_MEDIA = {"png": "image/png", "svg": "image/svg+xml", "pdf": "application/pdf"}


def _one_phase(a: tuple, b: tuple) -> bool:
    """Same phase across tasks: the same-phase rule of the confidence checks, and, when both
    database space groups are known, the same one (anatase and rutile stay two strips)."""
    from dara.server.confidence import same_phase

    return same_phase(a, b) and (a[1] is None or b[1] is None or a[1] == b[1])


def _plain_phase_label(name: str) -> str:
    import re
    from html import unescape

    from dara.plot import hydroxide, phase_display_name

    # the database record stays in the report; the picker names the phase as the figure does
    return hydroxide(unescape(re.sub(r"<[^>]+>", "", phase_display_name(name))))


def group_phases(tasks: list[tuple[int, list[str], dict]]) -> list[dict]:
    """One entry per phase across ``tasks`` (``(task id, phase names, {name: weight fraction})`` in
    series order): ``{key, identity, names: {task id: name}, max_weight, first}``, the largest amount
    first, otherwise in order of appearance. Two phases of one task are never merged."""
    from dara.server.confidence import phase_identity

    groups: list[dict] = []
    for task_id, names, weights in tasks:
        for name in names:
            identity = phase_identity(name)
            group = next((group for group in groups if task_id not in group["names"]
                          and _one_phase(identity, group["identity"])), None)
            if group is None:
                group = {"key": name, "identity": identity, "names": {}, "max_weight": None, "first": len(groups)}
                groups.append(group)
            group["names"][task_id] = name
            if name in weights:
                group["max_weight"] = max(group["max_weight"] or 0.0, 100.0 * float(weights[name]))
    groups.sort(key=lambda group: (-(group["max_weight"] or 0.0), group["first"]))
    return groups


async def _series_figure_data(series_id: str) -> dict:
    """Completed tasks of a series in series order with their adopted result (or identification),
    and the union of their phases grouped into one entry per phase."""
    from dara.server import review_router
    from dara.server.api_router import list_row

    records = _query_series(_DETAIL_PROPERTIES, series_id)
    if not records:
        raise HTTPException(status_code=404, detail="Series not found")
    records.sort(key=lambda record: (_series_of(record).get("order", 0), record["index"]))
    tasks, phase_lists = [], []
    for record in records:
        if record.get("status") != "COMPLETED":
            continue
        try:
            task, document = await review_router._load_completed_task(record["index"])
            selection = review_router._report_selection(None, False, review_router._review_metadata(task), None)
            refinement, _ = review_router._resolve(document, selection, task)
            names = list(refinement.lst_data.phases_results)
        except Exception:  # noqa: BLE001 - a task without a usable result is left out of the figure
            logger.info("Series figure: task %s has no usable result", record.get("index"), exc_info=True)
            continue
        try:
            weights = refinement.get_phase_weights()
        except Exception:  # noqa: BLE001 - an identification has no weight fractions
            weights = {}
        file_name = (record.get("job") or {}).get("name") or f"Task {record['index']}"
        sample = list_row(record, _refreshed_summary(record)).get("sample")
        tasks.append({"task_id": record["index"], "task_uuid": record.get("uuid"), "sample": sample, "stem": Path(str(file_name)).stem,
                      "variable": _variable_text(_series_of(record).get("variable")),
                      "document": document, "refinement": refinement})
        phase_lists.append((record["index"], names, weights))
    # File names of a series share most of their text; the figure shows only the part that differs.
    shortened = iter(short_labels([item["stem"] for item in tasks if not (item["sample"] or item["variable"])]))
    for item in tasks:
        item["label"] = item["sample"] or item["variable"] or next(shortened)
    groups = group_phases(phase_lists)
    for group in groups:
        group["label"] = _plain_phase_label(group["key"])
    return {"tasks": tasks, "groups": groups}


def _default_phase(group: dict) -> bool:
    return group["max_weight"] is None or group["max_weight"] >= DEFAULT_MIN_WEIGHT_PERCENT


def _variable_text(variable) -> str | None:
    """The series variable as the series table writes it (``25 °C``); ``None`` without a number."""
    value = variable.get("value") if isinstance(variable, dict) else None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return f"{value:.12g} {variable.get('unit') or ''}".strip()


def _is_formula(token: str) -> bool:
    from pymatgen.core import Composition

    try:
        return Composition(token).valid
    except Exception:  # noqa: BLE001 - any other text
        return False


_AMOUNT_RE = re.compile(r"\d+(?:[.p]\d+)?(?=[_\- ]|$)")  # a number without a unit: "0p8011", not "900C"


def short_labels(stems: list[str]) -> list[str]:
    """The part of each file name that differs within the series: the text shared by all at the start
    and at the end is dropped at a separator (``_``, ``-``, space, ``.``). A single name, or one that
    would become empty, is kept whole. An amount keeps the formula before it
    (``V2O5_0p8011-ZrO2_0p2012``, never ``0p8011-ZrO2_0p2012``)."""
    if len(stems) < 2:
        return list(stems)
    separators = "_- ."

    def shared_prefix(values):
        first = values[0]
        n = 0
        while n < len(first) and all(len(v) > n and v[n] == first[n] for v in values):
            n += 1
        # back to a separator; the point of a decimal number ("0.8011") is not one
        while n > 0 and (first[n - 1] not in separators or (
                first[n - 1] == "." and first[n - 2:n - 1].isdigit() and first[n:n + 1].isdigit())):
            n -= 1
        return n

    start = shared_prefix(stems)
    end = shared_prefix([stem[::-1] for stem in stems])
    before = re.search(r"([^_\- .]+)_$", stems[0][:start])  # the shared token that ends at the cut
    if before and _is_formula(before.group(1)) and any(
            _AMOUNT_RE.match(stem[start:len(stem) - end]) for stem in stems if len(stem) - end > start):
        start = before.start()  # the amount keeps its formula
    out = []
    for stem in stems:
        part = stem[start:len(stem) - end] if len(stem) - end > start else ""
        part = part.strip(separators)
        out.append(part or stem)
    return out


@router.get("/series/{series_id}/figure-options")
async def series_figure_options(series_id: str):
    """Tasks and phases a series figure can show, with the default selection."""
    import numpy as np

    data = await _series_figure_data(series_id)
    bounds = None
    if data["tasks"]:
        lows = [float(np.nanmin(item["refinement"].plot_data.x)) for item in data["tasks"]
                if np.isfinite(item["refinement"].plot_data.x).any()]
        highs = [float(np.nanmax(item["refinement"].plot_data.x)) for item in data["tasks"]
                 if np.isfinite(item["refinement"].plot_data.x).any()]
        if lows and highs and max(highs) > min(lows):
            bounds = [round(min(lows), 2), round(max(highs), 2)]
    return {
        "tasks": [{"task_id": item["task_id"], "label": item["label"]} for item in data["tasks"]],
        "phases": [{
            "key": group["key"], "label": group["label"], "tasks": list(group["names"]),
            "max_weight_percent": None if group["max_weight"] is None else round(group["max_weight"], 2),
            "default": _default_phase(group),
        } for group in data["groups"]],
        "two_theta_bounds": bounds,
    }


_SERIES_REF_LINES_CACHE: OrderedDict[tuple[str, str], tuple] = OrderedDict()
_SERIES_REF_LINES_CACHE_MAX = 128


def _cached_series_ref_lines(review_router, item: dict, name: str):
    key = (str(item.get("task_uuid") or item["task_id"]), str(name))
    cached = _SERIES_REF_LINES_CACHE.get(key)
    if cached is not None:
        _SERIES_REF_LINES_CACHE.move_to_end(key)
        return cached
    lines = review_router.figure_references(item["document"], item["refinement"], [name]).get(name)
    if lines is not None:
        _SERIES_REF_LINES_CACHE[key] = lines
        while len(_SERIES_REF_LINES_CACHE) > _SERIES_REF_LINES_CACHE_MAX:
            _SERIES_REF_LINES_CACHE.popitem(last=False)
    return lines


class SeriesFigureInteractiveRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    format: Literal["preview", "png", "svg", "pdf"] = "preview"
    preview_format: Literal["svg", "png"] = "svg"
    include_reflections: bool = True
    tasks: Optional[str] = None
    phases: Optional[str] = None
    normalize: bool = False
    width_mm: float = 170
    dpi: int = 600
    peaks: Literal["hkl", "symbols", "none"] = "hkl"
    names: Literal["legend", "strips", "yaxis"] = "legend"
    bars: bool = True
    labels: Optional[dict | str] = None
    tmin: Optional[float] = None
    tmax: Optional[float] = None
    custom: Optional[dict] = None


async def _render_series_figure(
    series_id: str,
    fmt: str,
    *,
    tasks: Optional[str] = None,
    phases: Optional[str] = None,
    normalize: bool = False,
    width_mm: float = 170,
    dpi: int = 600,
    peaks: str = "hkl",
    names: str = "legend",
    bars: bool = True,
    labels: Optional[dict | str] = None,
    tmin: Optional[float] = None,
    tmax: Optional[float] = None,
    custom: Optional[dict] = None,
    with_meta: bool = False,
    include_reflections: bool = True,
):
    import numpy as np
    from starlette.concurrency import run_in_threadpool

    from dara.server import review_router
    from dara.server.report.figures import (
        PHASE_COLORS, _crop_window, _default_plain_label, hkl_candidates, interleaved_hkl,
        pattern_figure, peak_marks, phase_reflections_meta, phase_strip_label, result_lines,
    )
    from dara.server.utils import safe_download_stem

    if fmt not in _FIGURE_MEDIA:
        raise HTTPException(404, "Unsupported figure format; use png, svg or pdf")
    lo_req = float(tmin) if isinstance(tmin, (int, float)) and not isinstance(tmin, bool) and np.isfinite(tmin) else None
    hi_req = float(tmax) if isinstance(tmax, (int, float)) and not isinstance(tmax, bool) and np.isfinite(tmax) else None
    if (tmin is not None and lo_req is None) or (tmax is not None and hi_req is None):
        raise HTTPException(422, "tmin and tmax must be finite numbers")
    if lo_req is not None and hi_req is not None and hi_req <= lo_req:
        raise HTTPException(422, "tmax must be greater than tmin")
    data = await _series_figure_data(series_id)
    chosen = data["tasks"]
    if tasks is not None:
        wanted = {part.strip() for part in tasks.split(",") if part.strip()}
        chosen = [item for item in chosen if str(item["task_id"]) in wanted]
    if not chosen:
        raise HTTPException(422, "No completed task of this series is selected")
    if labels:  # the analyst's own names, JSON {task id: text} or dict
        try:
            raw_labels = labels if isinstance(labels, dict) else json.loads(labels)
            custom_task_labels = {str(key): str(value).strip()[:80] for key, value in raw_labels.items()}
        except (ValueError, AttributeError):
            raise HTTPException(422, "labels must be a JSON object {task id: text}")
        chosen = [{**item, "label": custom_task_labels.get(str(item["task_id"])) or item["label"]} for item in chosen]
    if phases is None:
        groups = [group for group in data["groups"] if _default_phase(group)]
    else:
        wanted = {part for part in phases.split(",") if part}
        groups = [group for group in data["groups"] if group["key"] in wanted]

    data_low = min(float(np.nanmin(item["refinement"].plot_data.x)) for item in chosen)
    data_high = max(float(np.nanmax(item["refinement"].plot_data.x)) for item in chosen)
    window = None
    if lo_req is not None or hi_req is not None:
        try:
            window = _crop_window(data_low, data_high, lo_req, hi_req)
        except ValueError:
            window = None
        has_points = window is not None and any(
            int(np.count_nonzero(
                (np.asarray(item["refinement"].plot_data.x, dtype=float) >= window[0])
                & (np.asarray(item["refinement"].plot_data.x, dtype=float) <= window[1])
            )) >= 2
            for item in chosen
        )
        if not has_points:
            raise HTTPException(
                422, f"Choose a 2θ window inside the measured range {data_low:.2f}–{data_high:.2f}°."
            )

    meta_out: dict | None = {} if with_meta else None
    from dara.plot import display_formulas_scope
    from dara.server.display_formula import task_display_formulas

    merged_display_formulas: dict[str, str] = {}
    for item in chosen:
        merged_display_formulas.update(task_display_formulas(item["document"], item.get("task_uuid")))

    def render() -> bytes:
        with display_formulas_scope(merged_display_formulas):
            return _render_inner()

    def _render_inner() -> bytes:
        low, high = window if window is not None else (data_low, data_high)
        strips = []
        refl_meta: list[dict] = []
        last = chosen[-1]
        for group_idx, group in enumerate(groups):
            task_id = next((item["task_id"] for item in chosen if item["task_id"] in group["names"]),
                           next(iter(group["names"])))
            item = next(entry for entry in data["tasks"] if entry["task_id"] == task_id)
            name = group["names"][task_id]
            lines = _cached_series_ref_lines(review_router, item, name)
            tt, relative = lines if lines is not None else result_lines(item["refinement"], name, low, high)
            if window is not None:
                tt_arr = np.asarray(tt, dtype=float)
                rel_arr = np.asarray(relative, dtype=float)
                keep = (tt_arr >= low) & (tt_arr <= high)
                tt, relative = tt_arr[keep], rel_arr[keep]
            strips.append({
                "key": group["key"],
                "default_plain": _default_plain_label(name),
                "label": phase_strip_label(name),
                "two_theta": tt,
                "intensity": relative,
            })
            if with_meta and include_reflections:
                src_item = last if last["task_id"] in group["names"] else item
                src_name = group["names"][src_item["task_id"]]
                color = PHASE_COLORS[group_idx % len(PHASE_COLORS)]
                for r in phase_reflections_meta(src_item["refinement"], [src_name], [color], low, high):
                    r_pos = r["two_theta"]
                    r_hkl = r["hkl"]
                    refl_meta.append({
                        **r,
                        "id": f"{group_idx}:{round(r_pos, 3):.3f}:({r_hkl[0]} {r_hkl[1]} {r_hkl[2]})",
                        "phase_index": group_idx,
                        "color": color,
                    })
        patterns = []
        for item in chosen:
            refinement = item["refinement"]
            marks = {index: peak_marks(refinement, group["names"][item["task_id"]], low, high)
                     for index, group in enumerate(groups) if item["task_id"] in group["names"]} if peaks == "symbols" else {}
            x_arr = np.asarray(refinement.plot_data.x, dtype=float)
            y_arr = np.asarray(refinement.plot_data.y_obs, dtype=float)
            if window is not None:
                keep = (x_arr >= low) & (x_arr <= high)
                x_arr, y_arr = x_arr[keep], y_arr[keep]
            patterns.append({"x": x_arr, "y": y_arr, "label": item["label"], "marks": marks})
        hkl = interleaved_hkl([
            hkl_candidates(last["refinement"], group["names"][last["task_id"]], low, high)
            if last["task_id"] in group["names"] else [] for group in groups]) if peaks == "hkl" else None
        return pattern_figure(patterns, strips, fmt=fmt, dpi=dpi, width_mm=width_mm, normalize=normalize,
                              radiation=review_router.figure_radiation(chosen[0]["document"]), hkl=hkl or None,
                              symbols=peaks == "symbols", names=names, bars=bars,
                              two_theta_min=low if window is not None else None,
                              two_theta_max=high if window is not None else None,
                              custom=custom, meta_out=meta_out,
                              reflections_meta=refl_meta if (with_meta and include_reflections) else None)

    try:
        content = await run_in_threadpool(render)
    except Exception as exc:
        raise HTTPException(500, f"Figure rendering failed: {exc}") from exc
    series = _series_of(_query_series(_LIST_PROPERTIES, series_id)[0]) or {}
    range_tag = f"_{round(window[0], 2):g}-{round(window[1], 2):g}deg" if window is not None else ""
    filename = f"dara_series_{safe_download_stem(series.get('name') or series_id)}_patterns_{round(float(width_mm))}mm{range_tag}.{fmt}"
    return content, meta_out, filename


@router.get("/series/{series_id}/figure.{fmt}")
async def series_figure(
    series_id: str,
    fmt: str,
    tasks: Optional[str] = None,
    phases: Optional[str] = None,
    normalize: bool = False,
    width_mm: float = 170,
    dpi: int = 600,
    download: bool = False,
    peaks: Literal["hkl", "symbols", "none"] = "hkl",
    names: Literal["legend", "strips", "yaxis"] = "legend",
    bars: bool = True,
    labels: Optional[str] = None,
    tmin: Optional[float] = None,
    tmax: Optional[float] = None,
):
    """Stacked measured patterns of the series (first task at the bottom) with one reference strip
    per phase and each phase's peaks marked where it was found."""
    content, _, filename = await _render_series_figure(
        series_id, fmt, tasks=tasks, phases=phases, normalize=normalize,
        width_mm=width_mm, dpi=dpi, peaks=peaks, names=names, bars=bars,
        labels=labels, tmin=tmin, tmax=tmax,
    )
    disposition = "attachment" if download else "inline"
    return Response(
        content,
        media_type=_FIGURE_MEDIA[fmt],
        headers={"Content-Disposition": f'{disposition}; filename="{filename}"', "X-Content-Type-Options": "nosniff"},
    )


@router.post("/series/{series_id}/figure-interactive")
async def interactive_series_figure(series_id: str, body: SeriesFigureInteractiveRequest):
    """Interactive stacked-patterns figure preview (JSON image/SVG + metadata) or downloadable binary."""
    is_preview = body.format == "preview"
    use_png_preview = is_preview and body.preview_format == "png"
    render_fmt = "png" if use_png_preview else ("svg" if is_preview else body.format)
    render_dpi = (300 if body.width_mm < 120 else 240) if use_png_preview else body.dpi
    content, meta_out, filename = await _render_series_figure(
        series_id, render_fmt,
        tasks=body.tasks, phases=body.phases, normalize=body.normalize,
        width_mm=body.width_mm, dpi=render_dpi, peaks=body.peaks, names=body.names, bars=body.bars,
        labels=body.labels, tmin=body.tmin, tmax=body.tmax,
        custom=body.custom, with_meta=is_preview,
        include_reflections=body.include_reflections if is_preview else False,
    )
    if use_png_preview:
        return {
            "image": f"data:image/png;base64,{base64.b64encode(content).decode('ascii')}",
            "aspect": (meta_out or {}).get("aspect"),
            "meta": meta_out or {},
            "filename": filename,
        }
    if is_preview:
        return {"svg": content.decode("utf-8"), "meta": meta_out or {}, "filename": filename}
    return Response(
        content,
        media_type=_FIGURE_MEDIA[render_fmt],
        headers={"Content-Disposition": f'attachment; filename="{filename}"', "X-Content-Type-Options": "nosniff"},
    )


# --------------------------------------------------------------------------- series fit recipe propagation
_RECIPE_LOCK = threading.Lock()
_RECIPE_JOBS: "OrderedDict[str, dict]" = OrderedDict()


class ApplySeriesRecipeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    source_task_id: int = Field(ge=1)
    selection: str = "adopted"
    target_task_ids: list[int] | None = None
    include_controls: bool = True
    include_background: bool = True
    include_range: bool = True
    auto_adopt: bool = False


def _extract_source_recipe(source_record: dict, source_doc, selection: str, req: ApplySeriesRecipeRequest):
    """Extract ``(phase_cifs, controls, background, label)`` from a completed source task fit."""
    from dara.refinement_controls import RefinementControls
    from dara.server import quick_refine, versions
    from dara.server.quick_refine import QuickBackground

    review = source_record.get("review") or {}
    raw_sel = review.get("selection") or "best" if selection == "adopted" else selection
    parsed = versions.parse_selection(raw_sel)
    base_version = (
        versions.load_version(source_record["uuid"], parsed[1])
        if isinstance(parsed, tuple)
        else None
    )
    refs = versions.version_reference_map(source_doc, base_version or {})
    stems = quick_refine.base_phase_stems(source_doc, parsed, base_version, refs)
    if not stems:
        raise HTTPException(409, "Source fit has no phases to propagate.")
    phase_cifs = [(stem, str(refs[stem])) for stem in stems if stem in refs]
    if not phase_cifs:
        raise HTTPException(409, "Source fit reference CIFs are missing.")

    controls = None
    if req.include_controls:
        raw_controls = (base_version or {}).get("controls")
        if isinstance(raw_controls, dict):
            try:
                controls = RefinementControls.model_validate(raw_controls)
            except Exception:  # noqa: BLE001
                controls = None

    ref_params = (
        (base_version or {}).get("refinement_params")
        if base_version is not None
        else (getattr(source_doc, "search_kwargs", None) or {}).get("refinement_params")
    ) or {}
    bg_fields: dict = {}
    if req.include_background:
        bg_meta = (base_version or {}).get("background") or {}
        if isinstance(bg_meta, dict) and bg_meta.get("mode") == "manual" and bg_meta.get("anchors"):
            bg_fields["anchors"] = bg_meta["anchors"]
        elif ref_params.get("background_degree") is not None:
            bg_fields["degree"] = int(ref_params["background_degree"])
    if req.include_range:
        if ref_params.get("wmin") is not None:
            bg_fields["wmin"] = float(ref_params["wmin"])
        if ref_params.get("wmax") is not None:
            bg_fields["wmax"] = float(ref_params["wmax"])
        if "excluded_ranges" in ref_params:
            bg_fields["excluded_ranges"] = list(ref_params.get("excluded_ranges") or [])
            bg_fields["replace_excluded_ranges"] = True
    background = QuickBackground.model_validate(bg_fields) if bg_fields else None
    sel_tag = f"v{parsed[1]}" if isinstance(parsed, tuple) else (f"C{parsed + 1}" if isinstance(parsed, int) else "best")
    label = f"Recipe from Task {source_record['index']} ({sel_tag})"
    return phase_cifs, controls, background, label


@router.post("/series/{series_id}/apply-recipe", status_code=202)
async def apply_series_recipe(series_id: str, body: ApplySeriesRecipeRequest):
    """Apply a source task's phases, controls, background, and 2theta range to series peers."""
    from dara.server import quick_refine
    from dara.server.identification_router import is_identification

    records = _query_series(_DETAIL_PROPERTIES, series_id)
    if not records:
        raise HTTPException(404, "Series not found")
    by_id = {int(rec["index"]): rec for rec in records}
    source_record = by_id.get(int(body.source_task_id))
    if source_record is None:
        raise HTTPException(404, f"Source task {body.source_task_id} does not belong to series {series_id}.")
    if source_record.get("status") != "COMPLETED" or is_identification(source_record):
        raise HTTPException(409, "Source task must be a completed refinement.")

    source_doc = await quick_refine.load_document(source_record["uuid"])
    phase_cifs, controls, background, label = _extract_source_recipe(source_record, source_doc, body.selection, body)

    wanted = set(int(i) for i in body.target_task_ids) if body.target_task_ids else None
    targets = [
        int(rec["index"])
        for rec in sorted(records, key=lambda r: int(r["index"]))
        if int(rec["index"]) != int(body.source_task_id)
        and rec.get("status") == "COMPLETED"
        and not is_identification(rec)
        and (wanted is None or int(rec["index"]) in wanted)
    ][:MAX_SERIES_FILES]
    if not targets:
        raise HTTPException(409, "No eligible completed target tasks found in this series.")

    job_id = f"r-{uuid4().hex[:12]}"
    tracker = {
        "job_id": job_id,
        "series_id": series_id,
        "source_task_id": int(body.source_task_id),
        "status": "running",
        "completed": 0,
        "total": len(targets),
        "results": [{"task_id": tid, "status": "queued", "version": None, "rwp": None, "error": None} for tid in targets],
    }
    with _RECIPE_LOCK:
        _RECIPE_JOBS[job_id] = tracker
        while len(_RECIPE_JOBS) > 50:
            _RECIPE_JOBS.popitem(last=False)

    async def _run_recipe_batch():
        sem = asyncio.Semaphore(2)

        async def _one(slot_idx: int, tid: int):
            async with sem:
                with _RECIPE_LOCK:
                    tracker["results"][slot_idx]["status"] = "running"
                try:
                    outcome = await quick_refine.apply_recipe_to_task(
                        tid,
                        phase_cifs=phase_cifs,
                        controls=controls,
                        background=background,
                        label=label,
                        auto_adopt=body.auto_adopt,
                    )
                    with _RECIPE_LOCK:
                        tracker["results"][slot_idx].update(outcome)
                except Exception as exc:  # noqa: BLE001
                    logger.warning("Series recipe failed for task %s", tid, exc_info=True)
                    with _RECIPE_LOCK:
                        tracker["results"][slot_idx].update(status="failed", error=str(exc)[:300])
                finally:
                    with _RECIPE_LOCK:
                        tracker["completed"] += 1

        await asyncio.gather(*(_one(i, tid) for i, tid in enumerate(targets)))
        with _RECIPE_LOCK:
            any_ok = any(r["status"] == "done" for r in tracker["results"])
            tracker["status"] = "done" if any_ok else "failed"

    asyncio.create_task(_run_recipe_batch())
    with _RECIPE_LOCK:
        return json.loads(json.dumps(tracker))


@router.get("/series/{series_id}/apply-recipe/{job_id}")
async def get_series_recipe_status(series_id: str, job_id: str):
    """Status snapshot for a running or finished series recipe job."""
    with _RECIPE_LOCK:
        tracker = _RECIPE_JOBS.get(job_id)
        if tracker is None or tracker["series_id"] != series_id:
            raise HTTPException(404, "Recipe job not found")
        return json.loads(json.dumps(tracker))
