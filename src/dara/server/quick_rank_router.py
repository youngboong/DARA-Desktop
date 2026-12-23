"""Quick ranking ("search-match") endpoints: candidates to refine, never a result.

``POST /api/quick-ranking`` (multipart pattern upload) and ``POST /api/task/{id}/quick-ranking``
start a ranking in a worker thread (``asyncio.to_thread``) and wait a few seconds for it.
A warm pool answers ``{"status": "done", ...}`` directly; otherwise the answer is
``{"status": "pending", "job_id"}`` and ``GET /api/quick-ranking/{job_id}`` returns the same
shape until the ranking is done. The same inputs reuse a running job, or a finished one for
``REUSE_DONE_S``. The pending view carries ``phase`` ("listing", "downloading", "simulating",
"ranking"), ``done`` and ``total`` (0 when unknown); ``DELETE /api/quick-ranking/{job_id}``
stops the job at its next check and forgets it (downloaded files stay).
``POST /api/quick-ranking/{job_id}/residual`` accepts phases and searches again against what is
left (``quick_rank.residual_step``) on the finished job's pool;
``POST /api/quick-ranking/{job_id}/peak-candidates`` lists the pool's candidates with a strong line
at one unexplained peak (``quick_rank.peak_candidates``).
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import tempfile
import threading
import time
from collections import OrderedDict
from pathlib import Path
from typing import Annotated, Optional

from fastapi import APIRouter, Body, File, Form, HTTPException, Query, UploadFile
from pydantic import BaseModel, ConfigDict, Field

from dara.utils import get_logger

logger = get_logger(__name__)

router = APIRouter(prefix="/api")

WAIT_S = 6.0
REUSE_DONE_S = 60.0  # a finished ranking is reused this long (its caveats may go stale)
MAX_ELEMENTS = 12
_JOBS_MAX = 16
_JOBS: "OrderedDict[str, dict]" = OrderedDict()
_JOBS_LOCK = threading.Lock()
_RUN_LOCK = threading.Lock()  # one ranking at a time: stick simulation is CPU and memory heavy


def _touch(job_id: str):
    """The job ``job_id`` (or ``None``), marked as just used (call under ``_JOBS_LOCK``): the store
    evicts the least recently used job, never one the user is still working on."""
    job = _JOBS.get(job_id)
    if job is not None:
        _JOBS.move_to_end(job_id)
    return job


def _add_symbols(rows) -> None:
    from dara.server.api_router import _spacegroup_symbol

    lib_names = None
    for row in rows:
        number = row.get("spacegroup")
        try:
            row["spacegroup_symbol"] = _spacegroup_symbol(number) if number else None
        except Exception:  # noqa: BLE001
            row["spacegroup_symbol"] = None
        source = str(row.get("source") or "")
        if source.startswith("lib:"):
            if lib_names is None:
                try:
                    from dara.server import reference_library_router

                    lib_names = {
                        str(entry.get("id")): entry["filename"]
                        for entry in (reference_library_router._read_registry() or [])
                        if isinstance(entry, dict) and entry.get("id") and entry.get("filename")
                    }
                except Exception:  # noqa: BLE001
                    lib_names = {}
            filename = lib_names.get(source[4:])
            if filename:
                row["source_label"] = filename


def _error_text(exc: Exception) -> str:
    """What the analyst reads when a search-match fails: no exception class names."""
    from dara.structure_db import _is_connection_error

    if _is_connection_error(exc):
        return "The structure databases could not be reached. Check the internet connection and try again."
    return str(exc) or "The search-match failed."


def _run(params: dict) -> dict:
    from dara.search.quick_rank import quick_ranking
    from dara.server.reference_library_router import library_candidates

    params = dict(params)
    extra = library_candidates(params.pop("library_ids", None) or [])
    with _RUN_LOCK:
        result = quick_ranking(**params, extra_candidates=extra)
    _add_symbols(result["ranking"] + result["combination"] + (result.get("unranked") or []))
    return result


def _job_view(job_id: str, job: dict) -> dict:
    if job["cancel"].is_set():
        return {"status": "cancelled", "job_id": job_id}
    mismatch = job.get("wavelength_mismatch")
    if job["status"] == "done":
        result = {**job["result"], "status": "done", "job_id": job_id, "wavelength_mismatch": mismatch}
        if mismatch:  # not blocking (the user may be right), but stated first
            result["caveats"] = [mismatch["message"], *(result.get("caveats") or [])]
        return result
    if job["status"] == "error":
        return {"status": "error", "job_id": job_id, "error": job["error"]}
    phase, done, total = job["progress"]  # one tuple, swapped atomically by the worker thread
    return {"status": "pending", "job_id": job_id, "elapsed_s": round(time.monotonic() - job["started"], 1),
            "phase": phase, "done": done, "total": total, "wavelength_mismatch": mismatch}


def _reusable(job) -> bool:
    if job is None or job["status"] == "error":
        return False  # a failed ranking is tried again
    # a finished one goes stale: the library or the MP key may have changed since
    return job["status"] != "done" or time.monotonic() - job["finished"] <= REUSE_DONE_S


async def _start_and_wait(params: dict, key_parts, wavelength_mismatch: dict | None = None, stored=None) -> dict:
    """``stored()``: ``(result, candidates)`` of a ranking kept with a task for these inputs, or
    ``None``; it stands in for a new ranking when no reusable job exists."""
    job_id = hashlib.sha1(json.dumps(key_parts, sort_keys=True, default=str).encode()).hexdigest()[:16]
    kept = None
    if stored is not None:
        with _JOBS_LOCK:
            exists = _reusable(_JOBS.get(job_id))
        kept = None if exists else await asyncio.to_thread(stored)
    with _JOBS_LOCK:
        job = _JOBS.get(job_id)
        if not _reusable(job):
            job = None
        if job is None:
            job = {"status": "pending", "started": time.monotonic(), "result": None, "error": None, "task": None,
                   "progress": ("listing", 0, 0), "cancel": threading.Event(), "params": params,
                   "wavelength_mismatch": wavelength_mismatch}
            if kept is not None:
                job.update(status="done", result=kept[0], candidates=kept[1], finished=time.monotonic())
            _JOBS[job_id] = job
            while len(_JOBS) > _JOBS_MAX:
                _, evicted = _JOBS.popitem(last=False)  # least recently used
                evicted["cancel"].set()  # an evicted pending ranking stops at its next check
            fresh = kept is None
        else:
            _JOBS.move_to_end(job_id)
            fresh = False
    if fresh:
        from dara.structure_library import Cancelled

        def progress(phase, done, total):
            job["progress"] = (phase, int(done), int(total))

        async def runner():
            try:
                result = await asyncio.to_thread(
                    _run, {**params, "progress": progress, "should_stop": job["cancel"].is_set}
                )
                job["candidates"] = result.pop("_candidates", None)  # pool of the residual steps
                # the inputs really used: stored with a task and matched by the residual steps as such
                job["params"] = {**{k: v for k, v in params.items() if k != "must_auto"},
                                 "must_elements": result.get("must_elements", params.get("must_elements", []))}
                job["result"] = result
                job["finished"] = time.monotonic()
                job["status"] = "done"
            except Cancelled:
                job["status"] = "cancelled"
            except Exception as exc:  # noqa: BLE001
                logger.warning("Quick ranking failed", exc_info=True)
                job["error"] = _error_text(exc)
                job["status"] = "error"

        job["task"] = asyncio.create_task(runner())
    task = job.get("task")
    if task is not None and not task.done():
        await asyncio.wait({task}, timeout=WAIT_S)
    return _job_view(job_id, job)


STORED_RANKING = "search-match.json"  # in the task's folder (deleted with the task)
_STORED_VERSION = 1


def _ranking_inputs(params: dict) -> dict:
    """The ranking inputs of ``params`` without the pattern (a task's pattern is fixed), as JSON
    gives them back; a wavelength in nm compares as a number."""
    inputs = {key: value for key, value in params.items() if key not in ("angles", "intensities")}
    try:
        inputs["wavelength"] = float(inputs["wavelength"])
    except (TypeError, ValueError, KeyError):
        pass
    return json.loads(json.dumps(inputs, sort_keys=True, default=str))


def _ranking_path(uuid) -> Path:
    from dara.server.task_control_router import task_directory

    return task_directory(uuid) / STORED_RANKING


def store_ranking(uuid, params: dict, result: dict, candidates) -> None:
    """Keep a finished ranking (``result`` as the job holds it) with the task ``uuid`` so reopening
    its search-match (:func:`quick_ranking_task`) with the same inputs does not rank again. The
    candidates are kept as rows; their sticks are read back from the stick cache."""
    from dara.search.quick_rank import candidate_records
    from dara.structure_db import atomic_write_text

    view = {key: value for key, value in result.items()
            if not key.startswith("_") and key not in ("status", "job_id", "wavelength_mismatch")}
    try:
        atomic_write_text(_ranking_path(uuid), json.dumps({
            "version": _STORED_VERSION, "inputs": _ranking_inputs(params), "result": view,
            "candidates": candidate_records(candidates or [])}))
    except (OSError, ValueError, TypeError):  # a convenience: reopening ranks again
        logger.warning("Could not keep the search-match of task %s", uuid, exc_info=True)


def stored_ranking(uuid, params: dict):
    """``(result, candidates)`` kept with the task ``uuid`` (:func:`store_ranking`) when it was
    ranked with these ``params``; ``None`` otherwise or when a structure is no longer cached."""
    from dara.search.quick_rank import cached_candidates, shift_at_limit, stick_range

    try:
        data = json.loads(_ranking_path(uuid).read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError):
        return None
    if data.get("version") != _STORED_VERSION or data.get("inputs") != _ranking_inputs(params):
        return None
    candidates = cached_candidates(data.get("candidates") or [], params["wavelength"],
                                   stick_range(params["angles"], params["wmin"], params["wmax"]))
    for row in data["result"].get("ranking") or []:  # kept before rows carried it
        if "shift" in row:
            row.setdefault("shift_at_limit", shift_at_limit(row["shift"]))
    return None if not candidates else (data["result"], candidates)


def done_job_for(pattern, sources) -> dict | None:
    """The most recently used finished job of the same pattern whose ranking lists every one of
    ``sources`` (the ranking a "Save identification" accepted phases from), or ``None``."""
    wanted = set(sources)
    angles, intensities = [float(v) for v in pattern.angles], [float(v) for v in pattern.intensities]
    with _JOBS_LOCK:
        jobs = list(_JOBS.values())[::-1]
    for job in jobs:
        known_sources = {row["source"] for row in (job.get("result") or {}).get("ranking") or []}
        known_sources |= set((job.get("extra_candidates") or {}).keys())
        if (job["status"] == "done" and job.get("candidates") is not None and not job["cancel"].is_set()
                and job["params"]["angles"] == angles and job["params"]["intensities"] == intensities
                and wanted <= known_sources):
            return job
    return None


def _exists(ref: str) -> bool:
    from dara.search.quick_rank import reference_path

    try:
        reference_path(ref)
        return True
    except KeyError:
        return False


def _library_ids(raw) -> list[str]:
    """Reference-library CIF ids to rank with the databases (``/api/submit``'s ``library_cif_ids``);
    400 naming an unknown id."""
    from dara.server.api_router import _parse_string_list
    from dara.server.reference_library_router import library_candidates

    ids = list(dict.fromkeys(raw if isinstance(raw, list) else _parse_string_list(raw)))
    try:
        library_candidates(ids)
    except KeyError as exc:
        raise HTTPException(status_code=400, detail=f"Unknown reference library CIF: {exc.args[0]}")
    return ids


def background_param(raw) -> dict:
    """Validated search-match background settings (``prefilter.background_settings``) of a request:
    a JSON text (form field) or a dict; empty means the default. 400 when invalid."""
    from dara.search.prefilter import background_settings

    try:
        if isinstance(raw, str):
            raw = json.loads(raw) if raw.strip() else None
        if raw is not None and not isinstance(raw, dict):
            raise ValueError("Background settings must be an object.")
        return background_settings(raw)
    except ValueError as exc:  # json.JSONDecodeError is a ValueError
        raise HTTPException(status_code=400, detail=f"Invalid background settings: {exc}")


def _common_params(pattern, *, elements, precursors, wavelength, range_params, e_hull, use_cod, use_mp,
                   max_mp, include_theoretical, library_ids=(), background=None, must_elements=(),
                   must_auto=False) -> dict:
    params = {
        "angles": [float(v) for v in pattern.angles],
        "intensities": [float(v) for v in pattern.intensities],
        "elements": elements,
        "precursors": precursors,
        "must_elements": list(must_elements or []),
        "wavelength": wavelength,
        "wmin": range_params.get("wmin"),
        "wmax": range_params.get("wmax"),
        "excluded_ranges": range_params.get("excluded_ranges"),
        "e_hull_cutoff": float(e_hull),
        "use_cod": bool(use_cod),
        "use_mp": bool(use_mp),
        "mp_limit": int(max_mp),
        "include_theoretical": bool(include_theoretical),
        "library_ids": list(library_ids),
        "background": background or background_param(None),
    }
    if must_auto and params["must_elements"]:  # only then: rankings stored without the key still match
        params["must_auto"] = True
    return params


def _must_elements(raw) -> list[str]:
    """Validated sorted list of mandatory element symbols."""
    from dara.server.api_router import _parse_string_list, element_symbols

    if not raw:
        return []
    tokens = list(raw) if isinstance(raw, (list, tuple)) else _parse_string_list(raw)
    return element_symbols(tokens) if tokens else []


def _elements_and_precursors(elements_raw, precursors_raw, must=()) -> tuple[list[str], list[str]]:
    """Elements (entered, else those of the formulas; the required ``must`` of :func:`_must_elements`
    added) and formulas of a request; 400 or 422 when invalid."""
    from dara.server.api_router import _parse_string_list, element_symbols, formula_elements
    from dara.server.mass_balance import split_precursor_entries

    try:
        precursors, _ = split_precursor_entries(_parse_string_list(precursors_raw))
        elements = element_symbols(_parse_string_list(elements_raw))
        if not elements:
            elements = formula_elements(precursors)
        # merged only now: required elements must not stand in for the ones derived from the formulas
        elements = sorted({*elements, *must})
        # A listed formula is a guaranteed candidate: one with an element outside the entered
        # ones would be ranked although the sample is said not to contain that element.
        outside = {formula: [e for e in formula_elements([formula]) if e not in elements] for formula in precursors}
        outside = {formula: extra for formula, extra in outside.items() if extra}
    except (ValueError, KeyError) as exc:
        raise HTTPException(status_code=400, detail=f"Invalid elements or formulas: {exc}")
    if not elements:
        raise HTTPException(status_code=400, detail="Enter the elements (or formulas) of the sample.")
    if outside:
        formula, extra = next(iter(outside.items()))
        one = len(extra) == 1
        raise HTTPException(status_code=400, detail=f"{formula} contains {', '.join(extra)}, which {'is' if one else 'are'} "
                            f"not among the elements: add {'it' if one else 'them'} to the elements or remove the formula.")
    if len(elements) > MAX_ELEMENTS:  # the pool spans every sub-system: 2^n chemical systems
        raise HTTPException(
            status_code=422,
            detail=f"The search-match takes at most {MAX_ELEMENTS} elements ({len(elements)} given); "
            "remove elements that cannot form crystalline phases in the sample.",
        )
    return elements, precursors


async def read_upload(pattern_file, two_theta_min, two_theta_max, excluded_ranges, wavelength=None):
    """``(file name, bytes, pattern, range params)`` of an uploaded pattern (400 when unreadable or
    the range is invalid); with ``wavelength`` also 400 when the file names another anode
    (``/api/submit``'s check)."""
    from dara.analysis_range import validate_analysis_range
    from dara.xrd import load_pattern

    name = Path(pattern_file.filename or "pattern.xy").name
    content = await pattern_file.read()
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / name
        path.write_bytes(content)
        try:
            pattern = load_pattern(path)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=f"Could not read pattern: {exc}")
        if wavelength is not None:
            from dara.server.api_router import _wavelength_mismatch

            mismatch = _wavelength_mismatch(pattern, path, wavelength)
            if mismatch:
                raise HTTPException(status_code=400, detail=mismatch)
    try:
        range_params = validate_analysis_range(pattern.angles, two_theta_min, two_theta_max, excluded_ranges)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return name, content, pattern, range_params


def _mismatch(pattern, filename: str, wavelength) -> dict | None:
    """``/api/submit``'s recorded-vs-chosen wavelength check (XRDML), reported, not blocking."""
    from dara.server.api_router import _wavelength_mismatch

    try:
        return _wavelength_mismatch(pattern, Path(filename), str(wavelength))
    except Exception:  # noqa: BLE001 - the ranking goes on without the check
        logger.warning("Wavelength check failed", exc_info=True)
        return None


@router.post("/quick-ranking")
async def quick_ranking_upload(
    pattern_file: Annotated[UploadFile, File()],
    elements: Annotated[str, Form()] = "[]",
    precursor_formulas: Annotated[str, Form()] = "[]",
    wavelength: Annotated[str, Form()] = "Cu",
    two_theta_min: Annotated[Optional[float], Form()] = None,
    two_theta_max: Annotated[Optional[float], Form()] = None,
    excluded_ranges: Annotated[str, Form()] = "[]",
    include_theoretical: Annotated[bool, Form()] = False,
    use_cod: Annotated[bool, Form()] = True,
    use_mp: Annotated[bool, Form()] = True,
    mp_e_hull_cutoff: Annotated[float, Form()] = 0.05,
    max_mp_structures: Annotated[int, Form()] = 100,
    library_cif_ids: Annotated[str, Form()] = "[]",
    background: Annotated[str, Form()] = "",
    must_elements: Annotated[str, Form()] = "[]",
    must_auto: Annotated[bool, Form()] = False,
):
    """Search-match of an uploaded pattern. ``background``: JSON ``{method: "auto" |
    "sonneveld_visser" | "rolling_minimum", granularity, bending_factor, anchors: [[2theta, y]]}``."""
    must_list = _must_elements(must_elements)
    element_list, precursors = _elements_and_precursors(elements, precursor_formulas, must_list)
    library_ids = _library_ids(library_cif_ids)
    settings = background_param(background)
    if not 0 <= mp_e_hull_cutoff <= 1 or not 1 <= max_mp_structures <= 1000:
        raise HTTPException(status_code=400, detail="Invalid Materials Project limits")
    name, content, pattern, range_params = await read_upload(pattern_file, two_theta_min, two_theta_max, excluded_ranges)
    params = _common_params(
        pattern, elements=element_list, precursors=precursors, wavelength=wavelength,
        range_params=range_params, e_hull=mp_e_hull_cutoff, use_cod=use_cod, use_mp=use_mp,
        max_mp=max_mp_structures, include_theoretical=include_theoretical, library_ids=library_ids,
        background=settings, must_elements=must_list, must_auto=must_auto,
    )
    key = [hashlib.sha1(content).hexdigest(), {k: v for k, v in params.items() if k not in ("angles", "intensities")}]
    return await _start_and_wait(params, key, _mismatch(pattern, name, wavelength))


class TaskQuickRankingRequest(BaseModel):
    """Options of the upload variant; each one left out takes the task's stored value."""

    model_config = ConfigDict(extra="forbid")
    include_theoretical: Optional[bool] = None
    library_cif_ids: list[str] = Field(default_factory=list, max_length=50)
    background: Optional[dict] = None
    elements: Optional[list[str]] = None
    precursor_formulas: Optional[list[str]] = None
    must_elements: Optional[list[str]] = None
    must_auto: Optional[bool] = None
    wavelength: Optional[str] = None
    two_theta_min: Optional[float] = None
    two_theta_max: Optional[float] = None
    excluded_ranges: Optional[list[list[float]]] = None
    use_cod: Optional[bool] = None
    use_mp: Optional[bool] = None
    mp_e_hull_cutoff: Optional[float] = None
    max_mp_structures: Optional[int] = None


@router.post("/task/{task_id}/quick-ranking")
async def quick_ranking_task(task_id: int, request: TaskQuickRankingRequest | None = None):
    """Search-match of a stored task's pattern (e.g. reopening an identification result) with the
    task's settings, each overridable as on the upload variant; the XRDML wavelength check of the
    stored file applies as there (reported, not blocking)."""
    from dara.analysis_range import validate_analysis_range
    from dara.server.api_router import _saved_task_input, stored_search_match

    request = request or TaskQuickRankingRequest()
    record, kwargs, pattern = _saved_task_input(task_id)  # store access: event-loop thread
    search = kwargs.get("search_kwargs") or {}
    refine = search.get("refinement_params") or {}
    saved = ((record.get("job") or {}).get("metadata") or {}).get("submission_settings") or {}
    must_list = _must_elements(
        request.must_elements if request.must_elements is not None else saved.get("must_elements")
    )
    elements, precursors = _elements_and_precursors(
        json.dumps(request.elements if request.elements is not None else list(kwargs.get("elements") or [])),
        json.dumps(request.precursor_formulas if request.precursor_formulas is not None
                   else list(kwargs.get("precursors") or [])),
        must_list,
    )
    fields_set = request.model_fields_set
    if any(name in fields_set for name in ("two_theta_min", "two_theta_max", "excluded_ranges")):
        wmin = request.two_theta_min if "two_theta_min" in fields_set else refine.get("wmin")
        wmax = request.two_theta_max if "two_theta_max" in fields_set else refine.get("wmax")
        excluded = (
            (request.excluded_ranges or [])
            if "excluded_ranges" in fields_set
            else (refine.get("excluded_ranges") or [])
        )
        try:
            refine = validate_analysis_range(
                pattern.angles,
                wmin,
                wmax,
                json.dumps(excluded),
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
    classes = {db.get("@class") for db in kwargs.get("cif_dbs") or [] if isinstance(db, dict)}
    mp_db = next((db for db in kwargs.get("cif_dbs") or []
                  if isinstance(db, dict) and db.get("@class") == "MaterialsProjectDatabase"), {})
    ranked = stored_search_match(kwargs, saved)  # an identification task's own search-match settings
    saved_library_ids = [  # its accepted library structures that still exist
        ref[4:] for ref in saved.get("reference_ids") or [] if str(ref).startswith("lib:") and _exists(ref)
    ]
    library_ids = list(dict.fromkeys([*request.library_cif_ids, *saved_library_ids]))

    def option(name, stored):
        value = getattr(request, name)
        return stored if value is None else value

    e_hull = option("mp_e_hull_cutoff", ranked.get("mp_e_hull_cutoff", kwargs.get("database_e_hull_filter", 0.05)))
    max_mp = option("max_mp_structures", ranked.get("max_mp_structures", mp_db.get("max_structures", 100)))
    if not 0 <= e_hull <= 1 or not 1 <= max_mp <= 1000:
        raise HTTPException(status_code=400, detail="Invalid Materials Project limits")
    params = _common_params(
        pattern, elements=elements, precursors=precursors,
        wavelength=option("wavelength", search.get("wavelength", "Cu")),
        range_params=refine, e_hull=e_hull,
        use_cod=option("use_cod", ranked.get("use_cod", True if not classes else "CODDatabase" in classes)),
        use_mp=option("use_mp", ranked.get("use_mp", True if not classes else "MaterialsProjectDatabase" in classes)),
        max_mp=max_mp,
        include_theoretical=option("include_theoretical", ranked.get("include_theoretical", False)),
        library_ids=_library_ids(library_ids),
        # an identification task's own background, unless the request sets one
        background=background_param(request.background if request.background is not None else search.get("background")),
        must_elements=must_list, must_auto=bool(request.must_auto),
    )
    key = [f"task:{task_id}:{record.get('uuid')}", {k: v for k, v in params.items() if k not in ("angles", "intensities")}]
    uuid = record.get("uuid")

    def stored():  # the ranking an identification was saved from, if made with these inputs
        try:
            return stored_ranking(uuid, params)
        except ValueError:  # a legacy record without a UUID keeps nothing
            return None

    return await _start_and_wait(params, key, _mismatch(pattern, record["job"].get("name") or "", params["wavelength"]),
                                 stored=stored)


@router.get("/quick-ranking/{job_id}")
async def quick_ranking_status(job_id: str):
    with _JOBS_LOCK:
        job = _touch(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Unknown or expired search-match; start it again.")
    task = job.get("task")
    if task is not None and not task.done():
        await asyncio.wait({task}, timeout=2.0)
    return _job_view(job_id, job)


def _job_candidates(job: dict) -> list:
    """Pool candidates plus the selected structures from outside the pool kept on ``job``."""
    base = list(job.get("candidates") or [])
    extras = job.get("extra_candidates") or {}
    if not extras:
        return base
    seen = {c.source for c in base}
    return base + [c for source, c in list(extras.items()) if source not in seen]  # another request may add one


def _ensure_selected_candidates(job: dict, selected: list[str]) -> list:
    """Auto-load any unknown ``selected`` source from local caches onto ``job['extra_candidates']``."""
    from dara.search.quick_rank import load_candidate, stick_range, wavelength_lines

    cands = _job_candidates(job)
    known = {c.source for c in cands}
    missing = [source for source in selected if source not in known]
    if not missing:
        return cands
    params = job["params"]
    lam1, _ = wavelength_lines(params["wavelength"])
    s_range = stick_range(params["angles"], params["wmin"], params["wmax"])
    added = False
    for source in missing:
        cand = load_candidate(source, lam1, s_range)
        if cand is not None:
            job.setdefault("extra_candidates", {})[source] = cand
            added = True
    if added:
        job.pop("scored", None)
    return _job_candidates(job)


def _search_and_score(job: dict, q: str, limit: int) -> tuple[list[dict], int]:
    """Run ``direct_search`` off the event loop and score non-pool matches against ``job``'s pattern:
    ``(rows, not_downloaded)``."""
    from dara.search.quick_rank import (
        _context,
        _score,
        _sticks_for_display,
        direct_search,
        load_candidate,
        shift_at_limit,
        stick_range,
        wavelength_lines,
    )

    params = job["params"]
    lam1, _ = wavelength_lines(params["wavelength"])
    s_range = stick_range(params["angles"], params["wmin"], params["wmax"])
    angles = params["angles"]
    lo = float(params["wmin"]) if params.get("wmin") is not None else float(min(angles))
    hi = float(params["wmax"]) if params.get("wmax") is not None else float(max(angles))

    hits, not_downloaded = direct_search(q, wavelength=params["wavelength"], two_theta_range=(lo, hi), limit=limit,
                                         elements=params.get("elements") or ())
    if not hits:
        return [], not_downloaded

    ranking_by_source = {row["source"]: row for row in (job.get("result") or {}).get("ranking") or []}
    cands_by_source = {c.source: c for c in _job_candidates(job)}
    ctx = None
    ctx_ready = False
    enriched: list[dict] = []

    for item in hits:
        source = item["source"]
        if source in ranking_by_source:
            row = ranking_by_source[source]
            enriched.append({
                "source": source,
                "source_kind": row.get("source_kind", source.split(":", 1)[0]),
                "formula": item["formula"],
                "spacegroup": item["spacegroup"],
                "spacegroup_symbol": item["spacegroup_symbol"],
                "score": row.get("score", 0.0),
                "explained": row.get("explained", 0.0),
                "matched": row.get("matched", 0),
                "expected": row.get("expected", 0),
                "lattice_scale": row.get("lattice_scale", 1.0),
                "shift": row.get("shift", 0.0),
                "shift_at_limit": shift_at_limit(row.get("shift", 0.0)),
                "amplitude": row.get("amplitude", 0.0),
                "e_above_hull": item.get("e_above_hull"),
                "theoretical": bool(item.get("theoretical")),
                "flags": list(row.get("flags") or []),
                "sticks": row.get("sticks") or [],
                "in_pool": True,
            })
            continue

        if not ctx_ready:
            ctx, _ = _context(
                params["angles"], params["intensities"],
                wavelength=params["wavelength"], wmin=params.get("wmin"), wmax=params.get("wmax"),
                excluded_ranges=params.get("excluded_ranges"), background=params.get("background"),
            )
            ctx_ready = True

        # not kept on the job: only a selected structure becomes its candidate (_ensure_selected_candidates)
        cand = cands_by_source.get(source) or load_candidate(source, lam1, s_range)

        score_res = _score(ctx, cand) if (ctx is not None and cand is not None) else None
        raw_sticks = item.get("sticks") or {"two_theta": [], "intensity": []}
        fallback_height = max(1.0, 0.25 * float(ctx.profile.net_max)) if ctx is not None else 100.0
        if score_res is not None and ctx is not None and cand is not None:
            sticks = _sticks_for_display(cand, score_res, ctx.lam1, ctx.profile.lo, ctx.profile.hi)
            if not sticks and raw_sticks.get("two_theta"):
                sticks = [[t, round(float(v) * fallback_height, 2)]
                          for t, v in zip(raw_sticks["two_theta"], raw_sticks["intensity"])]
            enriched.append({
                "source": source,
                "source_kind": cand.kind,
                "formula": item["formula"],
                "spacegroup": item["spacegroup"],
                "spacegroup_symbol": item["spacegroup_symbol"],
                "score": round(float(score_res["score"]), 4),
                "explained": round(float(score_res["explained"]), 4),
                "matched": int(score_res["matched"]),
                "expected": int(score_res["expected"]),
                "lattice_scale": round(float(score_res["scale"]), 4),
                "shift": round(float(score_res["shift"]), 3),
                "shift_at_limit": shift_at_limit(score_res["shift"]),
                "amplitude": round(float(score_res["amplitude"]), 3),
                "e_above_hull": item.get("e_above_hull"),
                "theoretical": bool(item.get("theoretical")),
                "flags": ["theoretical"] if item.get("theoretical") else [],
                "sticks": sticks,
                "in_pool": False,
            })
        else:
            sticks = [[t, round(float(v) * fallback_height, 2)]
                      for t, v in zip(raw_sticks.get("two_theta") or [], raw_sticks.get("intensity") or [])]
            enriched.append({
                "source": source,
                "source_kind": source.split(":", 1)[0],
                "formula": item["formula"],
                "spacegroup": item["spacegroup"],
                "spacegroup_symbol": item["spacegroup_symbol"],
                "score": 0.0,
                "explained": 0.0,
                "matched": 0,
                "expected": 0,
                "lattice_scale": 1.0,
                "shift": 0.0,
                "shift_at_limit": False,
                "amplitude": 0.0,
                "e_above_hull": item.get("e_above_hull"),
                "theoretical": bool(item.get("theoretical")),
                "flags": ["theoretical"] if item.get("theoretical") else [],
                "sticks": sticks,
                "in_pool": False,
            })

    return enriched, not_downloaded


@router.get("/quick-ranking/{job_id}/search")
async def quick_ranking_direct_search(
    job_id: str,
    q: str = "",
    limit: int = Query(25, ge=1, le=100),
):
    """Search locally cached COD/MP structures by formula or ID and score against the job's pattern.
    ``not_downloaded``: index entries that match but whose structure is not on this computer (left out)."""
    with _JOBS_LOCK:
        job = _touch(job_id)
    if job is None or job["cancel"].is_set():
        raise HTTPException(status_code=404, detail="Unknown or expired search-match; start it again.")
    if job["status"] != "done":
        raise HTTPException(status_code=409, detail="The search-match has not finished.")
    results, not_downloaded = await asyncio.to_thread(_search_and_score, job, q, limit)
    return {"job_id": job_id, "query": q, "results": results, "not_downloaded": not_downloaded}


class ResidualRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    selected: list[str] = Field(default_factory=list, max_length=12)


def _alternatives_of(job: dict, selected: list[str]) -> list[str]:
    """Ranking rows listed as an alternative of a selected one: the same strong peaks, so neither a
    next match nor a peak candidate."""
    ranking = (job.get("result") or {}).get("ranking") or []
    return [alt for row in ranking if row.get("source") in selected for alt in row.get("alternatives") or []]


@router.post("/quick-ranking/{job_id}/residual")
async def quick_ranking_residual(job_id: str, request: ResidualRequest):
    """Accept ``selected`` (source ids, in order) and look at what is left: the share of the net
    intensity they explain together, the residual net pattern, its unexplained peaks and the
    ranking against the residual (``next``, without the selection's alternatives), as one more step
    of the greedy combination. Reuses the finished job's pool and auto-loads any directly-searched
    local structure."""
    from dara.search.quick_rank import residual_step

    with _JOBS_LOCK:
        job = _touch(job_id)
    if job is None or job["cancel"].is_set():
        raise HTTPException(status_code=404, detail="Unknown or expired search-match; start it again.")
    if job["status"] != "done" or job.get("candidates") is None:
        raise HTTPException(status_code=409, detail="The search-match has not finished.")
    params = job["params"]
    selected = list(dict.fromkeys(source.strip() for source in request.selected))
    alternatives = _alternatives_of(job, selected)

    def _run_residual():
        cands = _ensure_selected_candidates(job, selected)
        return residual_step(
            params["angles"], params["intensities"], cands, selected,
            wavelength=params["wavelength"], wmin=params["wmin"], wmax=params["wmax"],
            excluded_ranges=params["excluded_ranges"], background=params.get("background"), exclude=alternatives,
        )

    try:
        result = await asyncio.to_thread(_run_residual)
    except KeyError as exc:
        raise HTTPException(status_code=400, detail=f"{exc.args[0]} is not a ranked structure of this search-match.")
    scored = result.pop("_scored", None)
    if scored is not None:
        job["scored"] = scored  # the peak lookup of this selection reuses it (peak-candidates)
    _add_symbols(result["next"])
    return {"job_id": job_id, "selected": selected, **result}


class PeakCandidatesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    two_theta: float = Field(gt=0, lt=180)
    selected: list[str] = Field(default_factory=list, max_length=12)


@router.post("/quick-ranking/{job_id}/peak-candidates")
async def quick_ranking_peak_candidates(job_id: str, request: PeakCandidatesRequest):
    """Candidates of the finished job's pool with a strong line at any clicked 2θ
    (``quick_rank.peak_candidates``), after the ``selected`` phases (source ids, in order); the
    selected phases and their alternatives are left out."""
    from dara.search.quick_rank import peak_candidates

    with _JOBS_LOCK:
        job = _touch(job_id)
    if job is None or job["cancel"].is_set():
        raise HTTPException(status_code=404, detail="Unknown or expired search-match; start it again.")
    if job["status"] != "done" or job.get("candidates") is None:
        raise HTTPException(status_code=409, detail="The search-match has not finished.")
    params = job["params"]
    selected = list(dict.fromkeys(source.strip() for source in request.selected))
    alternatives = _alternatives_of(job, selected)

    def _run_peak_candidates():
        cands = _ensure_selected_candidates(job, selected)
        return peak_candidates(
            params["angles"], params["intensities"], cands, selected,
            request.two_theta, wavelength=params["wavelength"], wmin=params["wmin"], wmax=params["wmax"],
            excluded_ranges=params["excluded_ranges"], background=params.get("background"), exclude=alternatives,
            scored=job.get("scored"),
        )

    try:
        result = await asyncio.to_thread(_run_peak_candidates)
    except KeyError as exc:
        raise HTTPException(status_code=400, detail=f"{exc.args[0]} is not a ranked structure of this search-match.")
    _add_symbols(result["candidates"])
    return {"job_id": job_id, "selected": selected, **result}


@router.post("/quick-ranking/{job_id}/background")
async def quick_ranking_background(job_id: str, settings: Optional[dict] = Body(None)):
    """Background curve only (no ranking) of the job's pattern for ``settings`` (the ranking's
    ``background`` object): ``{two_theta, observed, intensity, settings}``, decimated like the
    ranking's ``background``, so the settings can be tried before the ranking is run with them."""
    from dara.search.prefilter import observed_profile
    from dara.search.quick_rank import CONFIG, background_view

    with _JOBS_LOCK:
        job = _touch(job_id)
    if job is None or job["cancel"].is_set():
        raise HTTPException(status_code=404, detail="Unknown or expired search-match; start it again.")
    params, chosen = job["params"], background_param(settings)
    profile = await asyncio.to_thread(
        observed_profile, params["angles"], params["intensities"], wmin=params["wmin"], wmax=params["wmax"],
        excluded_ranges=params["excluded_ranges"], config=CONFIG, background=chosen,
    )
    if profile.background is None:
        raise HTTPException(status_code=422, detail="The pattern is too short for a background.")
    return background_view(profile, chosen)


@router.delete("/quick-ranking/{job_id}")
async def quick_ranking_cancel(job_id: str):
    """Stop a ranking at its next check and forget it, so the same request starts afresh."""
    with _JOBS_LOCK:
        job = _JOBS.pop(job_id, None)
    if job is None:
        raise HTTPException(status_code=404, detail="Unknown or expired search-match; start it again.")
    job["cancel"].set()
    return {"status": "cancelled", "job_id": job_id}
