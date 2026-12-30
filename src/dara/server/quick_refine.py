"""Fast in-process re-refinement of a completed task ("quick refine").

The normal workflow re-refines a candidate by queueing a new task in the worker process,
which pays for a process hand-off, a document decode and EFLECH.  Here the same science
(``dara.final_refinement_spec`` mirrors ``dara.jobs``) runs in a small thread pool of the
server process: caches for the decoded document, the observed peaks and the generated
``.str`` files make a repeat start in well under a second, and the run time is BGMN's.

Threading rules:

* montydb stores are only opened on the event-loop thread (route code and ``_finish``);
* worker threads only read/write files below ``<montydb parent>/quick-refine/<task uuid>``;
* the process environment is not written after start-up (see ``ensure_bgmn_env``).
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import re
import shutil
import statistics
import tempfile
import threading
import time
from collections import OrderedDict
from concurrent.futures import Future, ThreadPoolExecutor
from contextlib import contextmanager
from copy import deepcopy
from dataclasses import dataclass, field
from datetime import datetime, timezone
from inspect import signature
from pathlib import Path
from typing import Annotated, Any, Literal
from uuid import UUID, uuid4

import numpy as np
import pandas as pd
from fastapi import APIRouter, HTTPException
from monty.json import MontyDecoder
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictInt,
    field_validator,
    model_validator,
)

from dara.analysis_range import normalize_excluded_ranges, validate_analysis_range
from dara import background_curve, structure_model
from dara.bgmn_worker import RefinementCancelled
from dara.cif import Cif
from dara.cif2str import cif2str
from dara.final_refinement_spec import REFINEMENT_CODE_DATE, build_final_refinement_spec
from dara.refine import RefinementPhase, do_refinement, single_refinement_threads, with_single_refinement_threads
from dara.refinement_controls import RefinementControls
from dara.selected_refinement import valid_reference_filename
from dara.server import versions
from dara.server.setting import get_dara_server_settings
from dara.server.utils import get_result_store, get_worker_store, not_completed_detail
from dara.utils import process_phase_name

logger = logging.getLogger("dara.server.quick_refine")

router = APIRouter(prefix="/api")

MAX_PHASES = 20
MAX_QUEUED = 8
FAILED_RUN_KEEP_S = 24 * 3600
JOB_ID_RE = re.compile(r"^q-[0-9a-f]{12}$")
COD_SOURCE_RE = re.compile(r"^cod:(\d{1,9})$")
MP_SOURCE_RE = re.compile(r"^mp:((?:mp|mvc)-\d{1,9})$")
LIBRARY_SOURCE_RE = re.compile(r"^library:([A-Za-z0-9_-]{1,64})$")
# Full Fit-workspace re-refinements run to BGMN's native convergence (matching automatic
# final refinement) so displaced patterns with broad b1 windows never truncate mid-valley.
# Quick add-phase previews ("fast" mode, fixed base phases & EPS2) still use FAST_ADD_ITMAX.
QUICK_REFINE_ITMAX: int | None = None
# Adding a phase keeps the phases of the base fit at their refined lattice, peak-width and
# specimen-displacement values (their scale and preferred orientation are still refined) and
# caps each stage at 15 steps. Measured on 9 candidates: 2.6x faster in total, the same ranking,
# Rwp 0.0-0.3 higher and weight fractions mostly within 2 %; a cap of 10 let a non-existent phase
# look like the best match. The result is a quick check: "Refine all phases" makes the full fit.
FAST_ADD_ITMAX = 15
FAST_ORIGINS = ("add_hint", "add_peak_search")
# A phase added by hand is usually a trace with a few visible peaks, and its lattice drifts
# onto the misfit of the major phases. Task 9 (hematite at the observed 33.44/35.89 deg):
# +-2 % moved (104) to 34.11 deg (3.1 wt%, peaks still unexplained); +-0.5 % still ended at
# the window edge in "Refine all phases"; the database lattice fits both peaks (unexplained
# 3 -> 1). It stays at the database lattice in this and every later version unless the user
# sets the lattice control.
ADDED_PHASE_LATTICE_RANGE = "fixed"
_FIXED_KEYS = ("A", "B", "C", "ALPHA", "BETA", "GAMMA", "k1", "k2", "B1")

_STAGES = ("Queued", "Preparing inputs", "Refining", "Peak diagnostics", "Storing version", "Done")
_ACTIVE = ("queued", "running")


# --------------------------------------------------------------------------- request
class QuickPhase(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ref: str = Field(min_length=1, max_length=200)
    source: str = Field(default="task", max_length=80)

    @field_validator("source")
    @classmethod
    def _source(cls, value: str) -> str:
        if value == "task" or COD_SOURCE_RE.match(value) or MP_SOURCE_RE.match(value) or LIBRARY_SOURCE_RE.match(value):
            return value
        raise ValueError("source must be 'task', 'cod:<code>', 'mp:<material id>' or 'library:<id>'")


class QuickBackground(BaseModel):
    model_config = ConfigDict(extra="forbid")

    degree: int | None = Field(default=None, ge=2, le=20)
    excluded_ranges: list[list[float]] | None = None
    wmin: float | None = Field(default=None, ge=0, le=180)
    wmax: float | None = Field(default=None, ge=0, le=180)
    replace_excluded_ranges: bool = False
    # ``[[two_theta, y], ...]``: a user-defined curve (``null`` drops it); see dara.background_curve.
    anchors: list[list[float]] | None = None
    interpolation: Literal["pchip"] = background_curve.INTERPOLATION

    @field_validator("anchors")
    @classmethod
    def _anchors(cls, value):
        if value is None:
            return None
        # The refined range and the excluded ranges are checked against the data in the run.
        return background_curve.validate_anchors(value, lo=-np.inf, hi=np.inf)

    @model_validator(mode="after")
    def _one_model(self):
        if self.anchors is not None and self.degree is not None:
            raise ValueError("Use either background polynomial terms or anchor points, not both.")
        if self.wmin is not None and self.wmax is not None and self.wmin >= self.wmax:
            raise ValueError("wmin must be less than wmax.")
        return self

    @field_validator("excluded_ranges")
    @classmethod
    def _ranges(cls, value):
        if value is None:
            return None
        try:
            return normalize_excluded_ranges(value)
        except ValueError as exc:
            raise ValueError(str(exc)) from exc


_ELEMENT = Field(pattern=r"^[A-Z][a-z]?$")


class QuickOccupancy(BaseModel):
    """One occupancy constraint of a structure refinement (design 2.6)."""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["exchange", "substitution", "vacancy"]
    sites: list[Annotated[StrictInt, Field(ge=0)]] | None = Field(default=None, min_length=2, max_length=2)
    elements: list[Annotated[str, _ELEMENT]] | None = Field(default=None, min_length=2, max_length=2)
    site: Annotated[StrictInt, Field(ge=0)] | None = None
    host: Annotated[str, _ELEMENT] | None = None
    dopant: Annotated[str, _ELEMENT] | None = None
    element: Annotated[str, _ELEMENT] | None = None

    @model_validator(mode="after")
    def _fields(self):
        needed = {
            "exchange": {"sites", "elements"},
            "substitution": {"site", "host", "dopant"},
            "vacancy": {"site", "element"},
        }[self.kind]
        given = {name for name in ("sites", "elements", "site", "host", "dopant", "element") if getattr(self, name) is not None}
        if given != needed:
            raise ValueError(f"A {self.kind} constraint takes exactly: {', '.join(sorted(needed))}.")
        return self


class QuickStructure(BaseModel):
    """Structure model of one phase: free coordinates, B and occupancy constraints."""

    model_config = ConfigDict(extra="forbid")

    phase: str = Field(min_length=1, max_length=200)
    positions: list[Annotated[StrictInt, Field(ge=0)]] = Field(default_factory=list, max_length=50)
    thermal: Literal["fixed", "overall", "per_element"] = "fixed"
    occupancy: list[QuickOccupancy] = Field(default_factory=list, max_length=6)
    reset: bool = False  # drop the structure model of the phase

    @model_validator(mode="after")
    def _something(self):
        empty = not self.positions and self.thermal == "fixed" and not self.occupancy
        if self.reset and not empty:
            raise ValueError("A reset takes only the phase.")
        if not self.reset and empty:
            raise ValueError("Choose positions, a thermal model or an occupancy constraint to refine.")
        return self

    def spec(self) -> dict:
        """Canonical spec (JSON data): equal requests give equal cache keys."""
        return {
            "phase": self.phase,
            "positions": sorted(set(self.positions)),
            "thermal": self.thermal,
            "occupancy": [item.model_dump(exclude_none=True) for item in self.occupancy],
        }


class QuickRefineRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    base: Annotated[StrictInt, Field(ge=0)] | str = "best"
    phases: list[QuickPhase] = Field(default_factory=list, max_length=MAX_PHASES)
    remove: list[str] = Field(default_factory=list, max_length=MAX_PHASES)
    controls: RefinementControls | None = None
    background: QuickBackground | None = None
    label: str | None = Field(default=None, max_length=120)
    origin: Literal[
        "add_hint", "add_peak_search", "swap", "remove", "background", "manual", "refine_all", "structure",
        "le_bail",
    ] = "manual"
    structure: QuickStructure | None = None
    # ``{phase: true}`` fits that phase by Le Bail (LeBail=1: free reflection intensities, no
    # amount); ``false`` returns it to a Rietveld phase. Later versions inherit the choice.
    le_bail: dict[Annotated[str, Field(min_length=1, max_length=200)], StrictBool] | None = Field(
        default=None, max_length=MAX_PHASES
    )
    refine_mode: Literal["auto", "fast", "full"] = "auto"

    @field_validator("base")
    @classmethod
    def _base(cls, value):
        try:
            versions.parse_selection(value)  # 422 for anything outside the grammar
        except HTTPException as exc:
            raise ValueError(exc.detail) from exc
        return value

    @model_validator(mode="after")
    def _non_empty(self):
        if sum(bool(value) for value in (self.le_bail or {}).values()) > 1:
            raise ValueError("Only one phase can be fitted by Le Bail at a time.")
        if self.origin == "le_bail":
            if self.phases or self.remove:
                raise ValueError("A Le Bail change keeps the phase set; do not add or remove phases.")
            if not self.le_bail:
                raise ValueError("A Le Bail change needs le_bail: {phase: true or false}.")
        if self.origin == "structure":
            if self.phases or self.remove:
                raise ValueError("A structure refinement keeps the phase set; do not add or remove phases.")
            if self.le_bail:
                raise ValueError("Switch Le Bail phases in a refinement of their own.")
            if self.structure is None:
                raise ValueError("A structure refinement needs a structure block.")
            return self
        if self.structure is not None:
            raise ValueError("The structure block needs origin 'structure'.")
        if self.origin == "refine_all":
            if self.phases or self.remove:
                raise ValueError("Refine all phases keeps the phase set; do not add or remove phases.")
            return self
        if not (self.phases or self.remove or self.controls or self.background or self.le_bail):
            raise ValueError("Nothing to re-refine: add or remove a phase, or change a setting.")
        return self


# --------------------------------------------------------------------------- cache paths
def cache_root() -> Path:
    return Path(get_dara_server_settings().montydb_path).resolve().parent / "quick-refine"


def task_cache(task_uuid: str) -> Path:
    return cache_root() / str(UUID(str(task_uuid)))


def _replace(source: Path | str, target: Path, *, attempts: int = 6) -> None:
    """os.replace that tolerates brief Windows locks (antivirus, a concurrent reader).

    Cache files are deterministic, so when the target already exists after the
    retries the existing copy is kept and the temporary file discarded.
    """
    for attempt in range(attempts):
        try:
            os.replace(source, target)
            return
        except PermissionError:
            if attempt == attempts - 1:
                if Path(target).is_file():
                    try:
                        os.unlink(source)
                    except OSError:
                        pass
                    return
                raise
            time.sleep(0.05 * (2 ** attempt))


def _atomic_write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temp = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as stream:
            stream.write(text)
        _replace(temp, path)
    except BaseException:
        try:
            os.unlink(temp)
        except OSError:
            pass
        raise


# --------------------------------------------------------------------------- jobs
def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


@dataclass
class QuickJob:
    job_id: str
    task_id: int
    task_uuid: str
    label: str
    seq: int
    status: str = "queued"
    stage: str = "Queued"
    created_at: str = field(default_factory=_now_iso)
    started_at: str | None = None
    eta_s: float | None = None
    eta_n: int = 0  # earlier runs the estimate is based on (0: no estimate)
    error: str | None = None
    version: int | None = None
    reused: bool = False  # ``version`` is an existing fit with the same inputs (no BGMN run)
    replaces: int | None = None  # quick-check version superseded (deleted) by this full fit
    timings: dict = field(default_factory=dict)
    # Strong reference to the decoded task document (or, failing that, the raw stored one),
    # taken at POST time so that cache eviction cannot fail a job that is still queued.
    discarded: bool = field(default=False, repr=False)  # its task was deleted
    document: Any = field(default=None, repr=False)
    raw: Any = field(default=None, repr=False)
    cancel: threading.Event = field(default_factory=threading.Event, repr=False)
    _started: float | None = field(default=None, repr=False)
    _finished: float | None = field(default=None, repr=False)

    def elapsed(self) -> float:
        if self._started is None:
            return 0.0
        return round((self._finished or time.monotonic()) - self._started, 3)

    def snapshot(self, position: int = 0) -> dict:
        return {
            "job_id": self.job_id,
            "task_id": self.task_id,
            "task_uuid": self.task_uuid,
            "status": self.status,
            "stage": self.stage,
            "created_at": self.created_at,
            "started_at": self.started_at,
            "elapsed_s": self.elapsed(),
            "eta_s": self.eta_s,
            "eta_n": self.eta_n,
            "error": self.error,
            "version": self.version,
            "reused": self.reused,
            "replaces": self.replaces,
            "label": self.label,
            # ``position`` is 1-based while queued (0 otherwise); ``ahead`` is the number of
            # active jobs in front of this one (a queued job with ahead == 0 starts next).
            "position": position,
            "ahead": max(0, int(position) - 1) if self.status == "queued" and position else 0,
            "timings": dict(self.timings),
            # What a queued job is waiting for, so the page does not look stuck at 0 s.
            **(_waiting_for(self) if self.status == "queued" else {}),
        }


_LOCK = threading.RLock()
_JOBS: "OrderedDict[str, QuickJob]" = OrderedDict()
_SEQ = 0
_TASKS: set = set()  # strong references to the asyncio finish tasks


def _persist(job: QuickJob) -> None:
    if job.discarded:
        return  # the task (and its cache directory) is gone; do not recreate it
    try:
        path = task_cache(job.task_uuid) / "jobs" / f"{job.job_id}.json"
        _atomic_write(path, json.dumps(job.snapshot(self_position(job)), default=str))
    except Exception:  # noqa: BLE001 - persistence is diagnostics only
        logger.debug("Could not persist job %s", job.job_id, exc_info=True)


def self_position(job: QuickJob) -> int:
    """0 while running (or finished); otherwise 1 + the active jobs ahead in the queue."""
    with _LOCK:
        if job.status != "queued":
            return 0
        return 1 + sum(1 for other in _JOBS.values() if other.status in _ACTIVE and other.seq < job.seq)


def _waiting_for(job: QuickJob) -> dict:
    """Label, stage and run time of the active job directly in front of a queued ``job``."""
    with _LOCK:
        ahead = [other for other in _JOBS.values() if other.status in _ACTIVE and other.seq < job.seq]
    if not ahead:
        return {}
    first = min(ahead, key=lambda other: (other.status != "running", other.seq))
    return {"ahead_label": first.label, "ahead_stage": first.stage, "ahead_elapsed_s": first.elapsed()}


def _update(job: QuickJob, **fields) -> None:
    with _LOCK:
        for key, value in fields.items():
            setattr(job, key, value)
        if fields.get("status") == "running" and job._started is None:
            job._started = time.monotonic()
            job.started_at = _now_iso()
        if fields.get("status") in ("done", "failed", "cancelled"):
            job._finished = time.monotonic()
    _persist(job)


def _new_job(task_id: int, task_uuid: str, label: str) -> QuickJob:
    global _SEQ  # noqa: PLW0603
    with _LOCK:
        _SEQ += 1
        job = QuickJob(f"q-{uuid4().hex[:12]}", task_id, task_uuid, label, _SEQ)
        _JOBS[job.job_id] = job
        while len(_JOBS) > 200:
            oldest = next(iter(_JOBS))
            if _JOBS[oldest].status in _ACTIVE:
                break
            _JOBS.pop(oldest)
    return job


def _queued_count() -> int:
    with _LOCK:
        return sum(1 for job in _JOBS.values() if job.status == "queued")


def _read_job_file(path: Path) -> dict | None:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    with _LOCK:
        live = data.get("job_id") in _JOBS
    if data.get("status") in _ACTIVE and not live:
        data = {**data, "status": "failed", "stage": "Done", "error": "Interrupted by a server restart."}
    return data


def _load_job_file(job_id: str) -> dict | None:
    """Job snapshot from disk (jobs of a previous server run, or evicted from memory)."""
    root = cache_root()
    if not root.is_dir():
        return None
    for path in root.glob(f"*/jobs/{job_id}.json"):
        data = _read_job_file(path)
        if data is not None:
            return data
    return None


def recover_interrupted(root: Path | None = None) -> int:
    """Rewrite jobs left ``queued``/``running`` by a previous server run as failed."""
    base = root if root is not None else cache_root()
    fixed = 0
    if not base.is_dir():
        return fixed
    for path in base.glob("*/jobs/q-*.json"):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if data.get("status") in _ACTIVE:
            data.update(status="failed", stage="Done", error="Interrupted by a server restart.")
            try:
                _atomic_write(path, json.dumps(data, default=str))
                fixed += 1
            except OSError:
                pass
    return fixed


# --------------------------------------------------------------------------- executors
_REFINE: ThreadPoolExecutor | None = None
_PREP: ThreadPoolExecutor | None = None
_EXEC_LOCK = threading.Lock()


def _refine_pool() -> ThreadPoolExecutor:
    global _REFINE  # noqa: PLW0603
    with _EXEC_LOCK:
        if _REFINE is None:
            workers = max(1, int(os.getenv("DARA_QUICK_WORKERS", "1")))
            _REFINE = ThreadPoolExecutor(max_workers=workers, thread_name_prefix="dara-quick")
        return _REFINE


def _prep_pool() -> ThreadPoolExecutor:
    global _PREP  # noqa: PLW0603
    with _EXEC_LOCK:
        if _PREP is None:
            _PREP = ThreadPoolExecutor(max_workers=1, thread_name_prefix="dara-quick-prep")
        return _PREP


def shutdown() -> None:
    """Cancel every job and stop the pools without waiting (called from the app lifespan)."""
    global _REFINE, _PREP  # noqa: PLW0603
    with _LOCK:
        for job in _JOBS.values():
            job.cancel.set()
    with _EXEC_LOCK:
        pools, _REFINE, _PREP = [_REFINE, _PREP], None, None
    for pool in pools:
        if pool is not None:
            pool.shutdown(wait=False, cancel_futures=True)


# --------------------------------------------------------------------------- document cache
class _DocumentCache:
    """Decoded documents of COMPLETED tasks (immutable), at most ``size`` of them."""

    def __init__(self, size: int = 4):
        self.size = size
        self._lock = threading.Lock()
        self._items: "OrderedDict[str, Future]" = OrderedDict()

    def has(self, key: str) -> bool:
        with self._lock:
            return key in self._items

    def peek(self, key: str):
        """The decoded document if it is ready right now, else ``None`` (never blocks)."""
        with self._lock:
            future = self._items.get(key)
        if future is not None and future.done() and future.exception() is None:
            return future.result()
        return None

    def get(self, key: str, raw: dict | None, ready=None):
        """Decoded document for ``key``.

        ``ready`` is an already decoded document held by the caller (see ``QuickJob.document``);
        it is used, and re-cached, when the entry was evicted since the request was accepted.
        """
        with self._lock:
            future = self._items.get(key)
            if future is not None:
                self._items.move_to_end(key)
                owner = False
            else:
                if raw is None and ready is None:
                    raise RuntimeError("The stored task data is no longer cached; retry the request.")
                future = Future()
                self._items[key] = future
                while len(self._items) > self.size:
                    self._items.popitem(last=False)
                owner = True
        if owner:
            try:
                future.set_result(ready if ready is not None else MontyDecoder().process_decoded(raw))
            except BaseException as exc:
                with self._lock:
                    self._items.pop(key, None)
                future.set_exception(exc)
                raise
        return future.result()

    def clear(self) -> None:
        with self._lock:
            self._items.clear()

    def discard(self, key: str) -> None:
        with self._lock:
            self._items.pop(key, None)


_DOCUMENTS = _DocumentCache()

_INFLIGHT_LOCK = threading.Lock()
_INFLIGHT: dict[str, list] = {}


@contextmanager
def _single_flight(key: str):
    """Serialize concurrent disk-cache miss computations for the same key."""
    with _INFLIGHT_LOCK:
        entry = _INFLIGHT.get(key)
        if entry is None:
            entry = [threading.Lock(), 0]
            _INFLIGHT[key] = entry
        entry[1] += 1
        lock = entry[0]
    try:
        with lock:
            yield
    finally:
        with _INFLIGHT_LOCK:
            entry[1] -= 1
            if entry[1] == 0:
                _INFLIGHT.pop(key, None)


def _read_raw_document(task_uuid: str) -> dict:
    with get_result_store() as store:
        stored = store.query_one({"uuid": task_uuid})
    if not stored or "output" not in stored:
        raise HTTPException(404, "Task result not found")
    return stored["output"]


def _raw_for(task_uuid: str) -> dict | None:
    """Raw stored document unless the decoded one is cached already (event-loop thread)."""
    return None if _DOCUMENTS.has(task_uuid) else _read_raw_document(task_uuid)


def _document_handles(task_uuid: str) -> tuple:
    """``(decoded, raw)``: the decoded document if it is cached and ready, else the raw one.

    Exactly one is not ``None``; the caller keeps it alive so that cache eviction between
    accepting a request and running it cannot make the request fail (event-loop thread).
    """
    decoded = _DOCUMENTS.peek(task_uuid)
    if decoded is not None:
        return decoded, None
    return None, _read_raw_document(task_uuid)


# --------------------------------------------------------------------------- pattern / peaks / str caches
def _sha1(*parts: str) -> str:
    digest = hashlib.sha1()
    for part in parts:
        digest.update(part.encode("utf-8"))
        digest.update(b"\0")
    return digest.hexdigest()


def _ensure_pattern(document, task_dir: Path) -> Path:
    path = task_dir / "pattern" / "xrd_data.xy"
    if not path.is_file():
        path.parent.mkdir(parents=True, exist_ok=True)
        temp = path.with_name(f"xrd_data.{uuid4().hex[:8]}.tmp.xy")
        document.xrd_data.to_xy_file(temp)
        _replace(temp, path)
    return path


def _refine_default(name: str):
    return signature(do_refinement).parameters[name].default if name in signature(do_refinement).parameters else None


def _profile_stamp(profile: str) -> str:
    if str(profile).startswith("user-"):
        try:
            from dara.instrument_profiles import registered_profile_path

            stat = Path(registered_profile_path(profile)).stat()
            return f"{stat.st_mtime_ns}:{stat.st_size}"
        except Exception:  # noqa: BLE001
            return "?"
    return ""


def _range_params(refinement_params: dict | None) -> dict:
    return {
        key: value
        for key, value in (refinement_params or {}).items()
        if key in {"wmin", "wmax", "excluded_ranges"}
    }


def _compute_peaks(pattern_path: Path, wavelength, profile, range_params: dict) -> pd.DataFrame:
    from dara.peak_detection import detect_peaks

    frame = detect_peaks(
        str(pattern_path), wavelength=wavelength, instrument_profile=str(profile), **range_params
    )
    return frame[["2theta", "intensity"]].reset_index(drop=True)


def _observed_peaks(task_dir: Path, pattern_path: Path, kwargs: dict, refinement_params: dict | None):
    """Observed peaks exactly as ``_attach_peak_markers`` would detect them (cached on disk)."""
    wavelength = kwargs.get("wavelength", _refine_default("wavelength") or "Cu")
    profile = kwargs.get("instrument_profile", _refine_default("instrument_profile"))
    ranges = _range_params(refinement_params)
    pattern_digest = hashlib.sha1(pattern_path.read_bytes()).hexdigest()
    key = _sha1(
        pattern_digest, json.dumps(wavelength, default=str), str(profile), _profile_stamp(str(profile)),
        json.dumps(ranges, sort_keys=True, default=str),
    )
    cache = task_dir / "peaks" / f"{key[:16]}.json"
    try:
        data = json.loads(cache.read_text(encoding="utf-8"))
        return pd.DataFrame({"2theta": data["2theta"], "intensity": data["intensity"]})
    except (OSError, ValueError, KeyError):
        pass
    with _single_flight(f"peaks:{cache}"):
        try:
            data = json.loads(cache.read_text(encoding="utf-8"))
            return pd.DataFrame({"2theta": data["2theta"], "intensity": data["intensity"]})
        except (OSError, ValueError, KeyError):
            pass
        frame = _compute_peaks(pattern_path, wavelength, profile, ranges)
        try:
            _atomic_write(
                cache,
                json.dumps({"2theta": [float(v) for v in frame["2theta"]],
                            "intensity": [float(v) for v in frame["intensity"]]}),
            )
        except OSError:
            logger.debug("Could not cache observed peaks", exc_info=True)
        return frame


_STR_VOLATILE = re.compile(r"//\s*generated by pymatgen.*$", re.M)


def strip_str_timestamp(text: str) -> str:
    """``.str`` text without the generation-time comment (for byte comparisons)."""
    return _STR_VOLATILE.sub("// generated by pymatgen", text)


def _cached_str(task_dir: Path, stem: str, cif_text: str, params: dict) -> Path:
    key = _sha1(cif_text, json.dumps(params, sort_keys=True, default=str))[:16]  # short: Windows MAX_PATH
    out = task_dir / "str" / key / f"{stem}.str"
    if out.is_file():
        return out
    # The structure model (design 2.6) is applied to the generated text; cif2str never sees it.
    params = dict(params)
    model = params.pop("structure_model", None)
    task_dir.mkdir(parents=True, exist_ok=True)
    temp = Path(tempfile.mkdtemp(dir=task_dir, prefix="str-"))
    try:
        cif_path = temp / f"{stem}.cif"
        cif_path.write_text(cif_text)
        cif2str(cif_path, "", temp, **params)
        if model:
            generated = temp / f"{stem}.str"
            generated.write_text(
                structure_model.apply_to_str(generated.read_text(), model, structure_model.site_table(cif_path))
            )
        out.parent.mkdir(parents=True, exist_ok=True)
        _replace(temp / f"{stem}.str", out)
    finally:
        shutil.rmtree(temp, ignore_errors=True)
    return out


# --------------------------------------------------------------------------- phase planning
class QuickRefineError(ValueError):
    """The request cannot be run (reported as a failed job with this message)."""


@dataclass
class PhasePlan:
    stems: list[str]
    cifs: dict[str, Cif]
    removed: list[str]
    added: list[str]
    library_stems: list[str]


def _short_name(stem: str) -> str:
    return stem.split("_")[0] or stem


def record_label(request: QuickRefineRequest, base_version: dict | None) -> str:
    """Label of the new version. A full fit of a quick check repeats what the quick check did,
    because the quick check itself is removed and must not be named."""
    if request.origin == "refine_all" and not request.label and base_version:
        quick = (versions.display_label(base_version) or "").strip()
        if quick and not quick.endswith("all phases refined"):
            return f"{quick}, all phases refined"
    return default_label(request)


def structure_label(structure: QuickStructure) -> str:
    """``Structure: YFeO3 (3 positions, overall B, Y/Fe exchange)`` (design 2.6)."""
    name = _short_name(structure.phase)
    if structure.reset:
        return f"Structure model reset: {name}"
    parts = []
    count = len(set(structure.positions))
    if count:
        parts.append(f"{count} position{'s' if count != 1 else ''}")
    if structure.thermal != "fixed":
        parts.append("overall B" if structure.thermal == "overall" else "B per element")
    for item in structure.occupancy:
        if item.kind == "exchange":
            parts.append(f"{'/'.join(item.elements)} exchange")
        elif item.kind == "substitution":
            parts.append(f"{item.dopant} on {item.host} site")
        else:
            parts.append(f"{item.element} vacancy")
    return f"Structure: {name} ({', '.join(parts)})" if parts else f"Structure: {name}"


def le_bail_label(choices: dict) -> str:
    """``Le Bail: Co3O4`` / ``Le Bail off: Co3O4`` (both joined by ``, ``)."""
    on = ", ".join(_short_name(stem) for stem, value in choices.items() if value)
    off = ", ".join(_short_name(stem) for stem, value in choices.items() if not value)
    return ", ".join(part for part in (on and f"Le Bail: {on}", off and f"Le Bail off: {off}") if part)


def default_label(request: QuickRefineRequest) -> str:
    if request.label:
        return request.label.strip()
    if request.origin == "structure" and request.structure is not None:
        return structure_label(request.structure)
    if request.origin == "le_bail":
        return le_bail_label(request.le_bail)
    added = ", ".join(_short_name(p.ref) for p in request.phases)
    removed = ", ".join(_short_name(value) for value in request.remove)
    kind = request.origin
    if kind == "add_hint" and added:
        return f"Added {added}"
    if kind == "add_peak_search" and added:
        return f"Added {added}"
    if kind == "swap" and added and removed:
        return f"Swapped {removed} for {added}"
    if kind == "remove" and removed:
        return f"Removed {removed}"
    if kind == "background":
        if request.background and request.background.anchors:
            return background_curve.label(request.background.anchors)
        return "Background / excluded-range change"
    if kind == "refine_all":
        return "All phases refined"
    parts = []
    if added:
        parts.append(f"added {added}")
    if removed:
        parts.append(f"removed {removed}")
    if request.controls:
        parts.append("changed refinement controls")
    if request.background:
        parts.append("changed background")
    if request.le_bail:
        parts.append(le_bail_label(request.le_bail))
    return ("Re-refinement: " + ", ".join(parts)) if parts else "Re-refinement"


def _group_heads(groups) -> list[str]:
    stems = []
    for group in groups:
        head = group[0] if isinstance(group, (list, tuple)) else group
        stems.append(str(head.filename))
    return stems


def base_phase_stems(document, selection, base_version: dict | None, refs: dict) -> list[str]:
    """Phase stems of the base fit (candidate, best result or earlier version)."""
    if isinstance(selection, tuple):
        return list((base_version or {}).get("phases") or [])
    if isinstance(selection, int):
        if selection >= len(document.results or []):
            raise QuickRefineError("Unknown candidate index")
        return _group_heads(document.results[selection][0])
    from dara.server.api_router import _matching_result_index

    final = document.final_result
    if final is None:
        raise QuickRefineError("The task has no final result to start from.")
    index = _matching_result_index(document, final)
    if index is not None:
        return _group_heads(document.results[index][0])
    # Fall back to the BGMN phase names of the final fit.
    names = list(final.lst_data.phases_results)
    by_name = {process_phase_name(stem): stem for stem in refs}
    stems = [by_name[name] for name in names if name in by_name]
    if len(stems) != len(names):
        raise QuickRefineError("Could not identify the phases of the best result.")
    return stems


def _resolve_new_cif(item: QuickPhase, refs: dict, library: dict) -> tuple[str, Cif, str | None]:
    """Return ``(stem, cif, library_marker)`` for one requested phase."""
    if item.source == "task":
        cif = refs.get(item.ref)
        if cif is None:
            raise QuickRefineError(f"Reference {item.ref} is not available for this task.")
        return item.ref, cif, None
    cod = COD_SOURCE_RE.match(item.source)
    if cod:
        from dara import structure_db

        code = cod.group(1)
        if not re.fullmatch(rf"^.+_\(cod_{code}\)-\d+$", item.ref) or not valid_reference_filename(item.ref):
            raise QuickRefineError(f"Reference name {item.ref} does not match COD entry {code}.")
        path = structure_db.cod_cache_dir() / f"{code}.cif"
        if not structure_db.is_valid_cif_file(path):
            raise QuickRefineError(f"COD entry {code} is not in the local cache.")
        cif = Cif.from_file(path)
        cif.filename = item.ref
        return item.ref, cif, None
    mp = MP_SOURCE_RE.match(item.source)
    if mp:
        from dara import structure_db

        material_id = mp.group(1)
        if f"_(mp_{material_id})" not in item.ref or not valid_reference_filename(item.ref):
            raise QuickRefineError(f"Reference name {item.ref} does not match Materials Project entry {material_id}.")
        path = structure_db.mp_cache_dir() / f"{material_id}.cif"
        if not structure_db.is_valid_cif_file(path):
            raise QuickRefineError(f"Materials Project entry {material_id} is not in the local cache.")
        cif = Cif.from_file(path)
        cif.filename = item.ref
        return item.ref, cif, None
    match = LIBRARY_SOURCE_RE.match(item.source)
    cif = library.get(match.group(1)) if match else None
    if cif is None:
        raise QuickRefineError(f"Unknown reference library entry for {item.ref}.")
    stem = str(cif.name)
    if not valid_reference_filename(stem):
        raise QuickRefineError("The reference library CIF has an invalid name.")
    cif.filename = stem
    return stem, cif, stem


def plan_phases(
    document, selection, base_version: dict | None, request: QuickRefineRequest, library: dict
) -> PhasePlan:
    refs = versions.version_reference_map(document, base_version or {})
    stems = base_phase_stems(document, selection, base_version, refs)
    if not stems:
        raise QuickRefineError("The base fit has no phases.")
    removed: list[str] = []
    for value in request.remove:
        matches = [s for s in stems if value in (s, process_phase_name(s))]
        if not matches:
            raise QuickRefineError(f"Cannot remove {value}: it is not in the base phase set.")
        removed.append(matches[0])
    if len(set(removed)) != len(removed):
        raise QuickRefineError("A phase was listed for removal more than once.")
    kept = [s for s in stems if s not in removed]
    cifs = {s: refs[s] for s in kept if s in refs}
    missing = [s for s in kept if s not in cifs]
    if missing:
        raise QuickRefineError(f"Reference structure for {missing[0]} is not stored with this task.")
    added: list[str] = []
    library_stems: list[str] = []
    for item in request.phases:
        stem, cif, marker = _resolve_new_cif(item, refs, library)
        if stem in cifs or stem in added:
            raise QuickRefineError(f"{stem} is already part of the phase set.")
        cifs[stem] = cif
        added.append(stem)
        if marker:
            library_stems.append(marker)
    final = kept + added
    if not final:
        raise QuickRefineError("A refinement needs at least one phase.")
    if len(final) > MAX_PHASES:
        raise QuickRefineError(f"At most {MAX_PHASES} phases can be refined together.")
    # BGMN identifies phases by name; two references with one name would share a .lst section.
    names = [process_phase_name(stem) for stem in final]
    clash = next((name for name in names if names.count(name) > 1), None)
    if clash is not None:
        raise QuickRefineError(f"Two phases share the BGMN name {clash}; keep only one of them.")
    for stem in final:
        if not valid_reference_filename(stem):
            raise QuickRefineError("Invalid reference CIF filename.")
    return PhasePlan(final, {s: cifs[s] for s in final}, removed, added, library_stems)


def merge_background(base_params: dict | None, background: QuickBackground | None) -> dict:
    """Refinement parameters with the requested background change applied.

    ``degree`` replaces ``background_degree`` (``None`` after an explicit ``null`` returns to
    BGMN's automatic choice) and drops a user-defined curve; ``anchors`` replace the curve
    (``background_anchors``, ``None`` drops it) and the polynomial degree. A request without
    either keeps the base's background, curve included. ``wmin``/``wmax`` update or drop the
    range limits when supplied. ``excluded_ranges`` are *added* unless
    ``replace_excluded_ranges`` is True (in which case they replace, or clear when empty/None).
    """
    params = deepcopy(base_params or {})
    if background is None:
        return params
    given = background.model_fields_set
    if "degree" in given:
        params.pop("background_anchors", None)
        if background.degree is None:
            params.pop("background_degree", None)
        else:
            params["background_degree"] = background.degree
    if "anchors" in given:
        params.pop("background_anchors", None)
        if background.anchors is not None:
            params.pop("background_degree", None)
            params["background_anchors"] = deepcopy(background.anchors)
    if "wmin" in given:
        if background.wmin is None:
            params.pop("wmin", None)
        else:
            params["wmin"] = float(background.wmin)
    if "wmax" in given:
        if background.wmax is None:
            params.pop("wmax", None)
        else:
            params["wmax"] = float(background.wmax)
    if background.replace_excluded_ranges:
        if background.excluded_ranges:
            params["excluded_ranges"] = normalize_excluded_ranges(background.excluded_ranges)
        else:
            params.pop("excluded_ranges", None)
    elif background.excluded_ranges:
        params["excluded_ranges"] = normalize_excluded_ranges(
            list(params.get("excluded_ranges") or []) + background.excluded_ranges
        )
    if "anchors" not in given and params.get("background_anchors"):
        lo = params.get("wmin")
        hi = params.get("wmax")
        excluded = params.get("excluded_ranges") or []
        kept = [
            pt for pt in params["background_anchors"]
            if (lo is None or float(pt[0]) >= float(lo) - 1e-3)
            and (hi is None or float(pt[0]) <= float(hi) + 1e-3)
            and not any(low < float(pt[0]) < high for low, high in excluded)
        ]
        if len(kept) < background_curve.MIN_ANCHORS:
            raise QuickRefineError(
                f"Fewer than {background_curve.MIN_ANCHORS} background anchor points remain inside "
                "the updated analysis range; redraw or clear the background curve."
            )
        params["background_anchors"] = kept
    return params


# --------------------------------------------------------------------------- structure refinement
def structure_models(request: QuickRefineRequest, plan: PhasePlan, base_version: dict | None) -> dict:
    """``stem -> structure spec`` of the new run.

    A version inherits the models of its base (kept in ``effective_phase_params``); a
    structure request sets or, with ``reset``, drops the model of its phase.
    """
    models = {
        stem: model for stem, model in versions.structure_models(base_version).items() if stem in plan.stems
    }
    if request.origin == "structure":
        structure = request.structure
        if structure.phase not in plan.stems:
            raise QuickRefineError(f"{structure.phase} is not part of the base fit.")
        if structure.reset:
            models.pop(structure.phase, None)
        else:
            models[structure.phase] = structure.spec()
    return models


def le_bail_stems(request: QuickRefineRequest, plan: PhasePlan, base_version: dict | None) -> list[str]:
    """Phases of the new run fitted by Le Bail: the base version's, changed by ``request.le_bail``."""
    stems = set(versions.le_bail_stems(base_version)) & set(plan.stems)
    for value, on in (request.le_bail or {}).items():
        matches = [stem for stem in plan.stems if value in (stem, process_phase_name(stem))]
        if not matches:
            raise QuickRefineError(f"{value} is not part of the base fit.")
        (stems.add if on else stems.discard)(matches[0])
    if len(stems) > 1:
        # BGMN 4.2.22 (task 120, 2026-11-17): only the first LeBail=1 phase drops its GEWICHT;
        # the second keeps GEWICHT=0.0+-1.8 and its lattice/B1 e.s.d. diverge (A=0.8+-1.7).
        raise QuickRefineError(
            f"Only one phase can be fitted by Le Bail at a time (now: {', '.join(sorted(stems))})."
        )
    return sorted(stems)


_SITES: "OrderedDict[str, list]" = OrderedDict()
_SITES_LOCK = threading.Lock()


def cif_sites(cif_text: str, stem: str) -> list[dict]:
    """``structure_model.site_table`` of a reference (cached by CIF text)."""
    key = _sha1(cif_text)
    with _SITES_LOCK:
        if key in _SITES:
            _SITES.move_to_end(key)
            return deepcopy(_SITES[key])
    with tempfile.TemporaryDirectory(prefix="sites-") as folder:
        path = Path(folder) / f"{stem}.cif"
        path.write_text(cif_text)
        sites = structure_model.site_table(path)
    with _SITES_LOCK:
        _SITES[key] = sites
        while len(_SITES) > 16:
            _SITES.popitem(last=False)
    return deepcopy(sites)


def _number(value) -> float | None:
    value = value[0] if isinstance(value, (tuple, list)) and value else value
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def structure_context(document, selection, base_version: dict | None, stem: str) -> dict:
    """Facts about phase ``stem`` in the base fit for ``structure_model.validate`` (unknown: missing)."""
    from dara.refinement_status import phase_status
    from dara.result import lst_phase_sections_by_name, parse_lst_section

    refinement = base_refinement(document, selection, base_version)
    if refinement is None:
        return {}
    lst = refinement.lst_data
    phase = lst.phases_results.get(stem)
    context: dict = {}
    try:
        weight = refinement.get_phase_weights().get(stem)
        if weight is not None:
            context["weight_percent"] = float(weight) * 100
    except (TypeError, ValueError, ZeroDivisionError, AttributeError):
        pass
    context["narrow"] = stem in ((base_version or {}).get("narrow_lattice_stems") or [])
    rwp, rexp = _number(getattr(lst, "rwp", None)), _number(getattr(lst, "rexp", None))
    context["base_rwp"] = rwp
    context["base_gof"] = rwp / rexp if rwp is not None and rexp else None
    if phase is not None:
        context["spacegroup_number"] = getattr(phase, "spacegroup_no", None)
    found = re.match(r"^[^_]+_(\d+)_", stem)
    context["database_spacegroup_number"] = int(found.group(1)) if found else None

    raw = getattr(lst, "raw_lst", None)
    if isinstance(raw, str) and raw:
        sections = lst_phase_sections_by_name(raw)  # matched by name, else by position (as the API does)
        by_name = dict(sections)
        index = list(lst.phases_results).index(stem) if stem in lst.phases_results else -1
        text = by_name.get(stem)
        if text is None and 0 <= index < len(sections) and len(sections) == len(lst.phases_results):
            text = sections[index][1]
        text = text or ""
        params = ((base_version or {}).get("effective_phase_params") or {}).get(stem) if base_version else None
        if params is None:
            params = getattr(document, "final_refinement_params", None) or {}
        context["refinement_status"] = phase_status(
            text, parse_lst_section(text) if text else {},
            lattice_spec=params.get("lattice_range"), b1_spec=params.get("b1"),
            k2_spec=params.get("k2"), overall_rwp=rwp,
        )
    peaks = getattr(refinement, "peak_data", None)
    if peaks is not None and "phase" in getattr(peaks, "columns", []):
        own = peaks.loc[peaks["phase"] == stem, "intensity"].to_numpy(dtype=float)
        if own.size:
            context["n_reflections"] = int((own >= 0.01 * own.max()).sum())
    return context


def structure_report(document, selection, base_version: dict | None, stem: str, spec: dict) -> dict:
    """Sites of phase ``stem`` and the refusals/warnings of ``spec`` (worker thread, no store access).

    Raises ``QuickRefineError`` when the phase is not part of the base fit.
    """
    refs = versions.version_reference_map(document, base_version or {})
    if stem not in base_phase_stems(document, selection, base_version, refs):
        raise QuickRefineError(f"{stem} is not part of the base fit.")
    cif = refs.get(stem)
    if cif is None:
        raise QuickRefineError(f"Reference structure for {stem} is not stored with this task.")
    try:
        sites = cif_sites(str(cif), stem)
    except Exception as exc:  # noqa: BLE001 - CIF2StrError, unsupported symmetry settings, ...
        logger.info("No site table for %s", stem, exc_info=True)
        message = f"The structure of {stem} cannot be parameterised: {exc}"
        return {
            "sites": [], "context": {}, "n_parameters": 0, "max_parameters": 0, "warnings": [],
            "refusals": [{"code": "unsupported_structure", "message": message[:300]}],
        }
    context = structure_context(document, selection, base_version, stem)
    return {"sites": sites, "context": context, **structure_model.validate({**spec, "phase": stem}, sites, context)}


async def check_structure_request(record: dict, request: QuickRefineRequest, selection, base_version) -> None:
    """422 with ``{"refusals": [...]}`` when the structure refinement breaks a rule (R1-R9)."""
    document = await load_document(record["uuid"])
    structure = request.structure
    if structure.phase in versions.le_bail_stems(base_version) and not structure.reset:
        raise HTTPException(422, f"{structure.phase} is fitted by Le Bail: its atoms take no part in the fit. "
                                 "Switch it back to a Rietveld phase first.")
    loop = asyncio.get_running_loop()
    try:
        report = await loop.run_in_executor(
            None, structure_report, document, selection, base_version, structure.phase, structure.spec()
        )
    except QuickRefineError as exc:
        raise HTTPException(422, str(exc)) from exc
    if report["refusals"] and not structure.reset:
        raise HTTPException(422, {"refusals": report["refusals"]})


# --------------------------------------------------------------------------- fast Add phase
def is_fast(request: QuickRefineRequest) -> bool:
    """Whether to run the quick check (base phases fixed, short iteration cap)."""
    if request.refine_mode == "full":
        return False
    if request.controls or request.background or request.le_bail:
        return False
    if request.refine_mode == "fast":
        return bool(request.phases) and not request.remove
    return request.origin in FAST_ORIGINS and bool(request.phases) and not request.remove


def base_refinement(document, selection, base_version: dict | None):
    """``RefinementResult`` of the fit a request starts from (``None`` if it cannot be read)."""
    try:
        if isinstance(selection, tuple):
            return versions.version_refinement(base_version) if base_version else None
        if isinstance(selection, int):
            return document.results[selection][1]
        return document.final_result
    except Exception:  # noqa: BLE001 - without it the run simply refines everything
        return None


def _lst_section(raw_lst: str, phase: str) -> dict:
    marker = f"Local parameters and GOALs for phase {phase}\n"
    if marker not in raw_lst:
        return {}
    section = raw_lst.split(marker, 1)[1].split("Atomic positions", 1)[0]
    return dict(re.findall(r"^([A-Za-z0-9]+)=([-0-9.eE]+)", section, re.MULTILINE))


def fix_base_phases(run_dir: Path, str_paths: list[Path], stems: list[str], raw_lst: str) -> tuple[list, list]:
    """Copies of the ``.str`` files in ``run_dir`` with the base phases' refined values fixed.

    Lattice parameters, k1, k2 and B1 of the phases named in ``stems`` become constants equal to
    their values in the base fit's ``.lst``; every other phase (the added ones) is copied as is.
    Returns ``(paths, fixed stems)``; a phase missing from the ``.lst`` stays free.
    """
    run_dir.mkdir(parents=True, exist_ok=True)
    out, fixed = [], []
    for path in str_paths:
        text = Path(path).read_text()
        if path.stem in stems:
            phase = re.search(r"^PHASE=(\S+)", text, re.MULTILINE)
            values = _lst_section(raw_lst, phase.group(1)) if phase else {}
            changed = re.sub(
                r"PARAM=([A-Za-z0-9]+)=[-0-9.eE]+_[-0-9.eE]+\^[-0-9.eE]+",
                lambda m: f"{m.group(1)}={values[m.group(1)]}"
                if m.group(1) in _FIXED_KEYS and m.group(1) in values else m.group(0),
                text,
            )
            if changed != text:
                text = changed
                fixed.append(path.stem)
        target = run_dir / Path(path).name
        target.write_text(text)
        out.append(target)
    return out, fixed


def base_eps2(raw_lst: str) -> float | None:
    match = re.search(r"^EPS2=([-0-9.eE]+)", raw_lst or "", re.MULTILINE)
    return float(match.group(1)) if match else None


# --------------------------------------------------------------------------- the job body
def _remove_run_dir(path: Path) -> None:
    shutil.rmtree(path, ignore_errors=True)


def _cleanup_old_runs(task_dir: Path) -> None:
    runs = task_dir / "runs"
    if not runs.is_dir():
        return
    cutoff = time.time() - FAILED_RUN_KEEP_S
    for child in runs.iterdir():
        try:
            if child.stat().st_mtime < cutoff:
                shutil.rmtree(child, ignore_errors=True)
        except OSError:
            continue


def fit_key(stems: list[str], cif_texts: dict, *, refine_mode: str, base, phase_params,
            overrides, effective: dict, refinement_params: dict, uploaded: list) -> str:
    """Digest of everything that decides a re-refinement's result (de-duplication of versions).

    A quick check also depends on the fit it starts from (its base phases are held there).
    The refinement code date makes an identical request re-run after a refinement upgrade;
    ``peaks`` marks results whose stored peak list may predate a parsing fix (quick checks
    before 2026-11-05 lost the fixed EPS2 correction).
    """
    payload = {
        "code": REFINEMENT_CODE_DATE,
        "peaks": 2,
        "phases": sorted(stems),
        "cifs": {stem: _sha1(cif_texts[stem]) for stem in sorted(stems)},
        "refine_mode": refine_mode,
        "iteration_cap": FAST_ADD_ITMAX if refine_mode == "fast" else QUICK_REFINE_ITMAX,
        "base": base if refine_mode == "fast" else None,
        "phase_params": versions.encode_json(phase_params),
        "overrides": versions.encode_json(overrides),
        "effective": versions.encode_json({stem: effective[stem] for stem in stems}),
        "refinement_params": versions.encode_json(refinement_params),
        "uploaded": sorted(uploaded),
    }
    return _sha1(json.dumps(payload, sort_keys=True, default=str))


def record_origin(kind: str, selection, plan: PhasePlan, base_version: dict | None,
                  replaces: int | None) -> dict:
    """``origin`` of a new version record.

    A full fit that replaces a quick check is recorded against the quick check's own base:
    the quick check is deleted when the full fit is stored, so nothing may point at it.
    What the quick check added or removed is carried over (``replaces`` keeps its number).
    """
    origin = {
        "kind": kind,
        "base": versions.format_selection(selection),
        "added": list(plan.added),
        "removed": list(plan.removed),
    }
    if replaces is None:
        return origin
    previous = (base_version or {}).get("origin") or {}
    base = previous.get("base")
    origin["base"] = "best" if base is None or base == "" else base
    for field in ("added", "removed"):
        merged = list(previous.get(field) or [])
        merged += [stem for stem in origin[field] if stem not in merged]
        origin[field] = merged
    return origin


def _run_job(job: QuickJob, record: dict, raw: dict | None, base_version: dict | None,
             library: dict, request: QuickRefineRequest, existing: dict | None = None,
             still_stored=None) -> dict:
    """Worker-thread body; returns the version payload (no store access here).

    ``existing`` maps the fit keys of stored versions to their numbers; a request whose
    result is already stored returns ``{"reused": number, ...}`` without running BGMN.
    ``still_stored(number)`` re-checks that version first (it may have been deleted while
    the job was queued); the run goes ahead when it is gone.
    """
    if job.cancel.is_set():
        raise RefinementCancelled("Cancelled before it started.")
    t_start = time.monotonic()
    _update(job, status="running", stage="Preparing inputs")
    task_uuid = record["uuid"]
    task_dir = task_cache(task_uuid)
    document = _DOCUMENTS.get(task_uuid, raw if raw is not None else job.raw, job.document)
    job.raw = None  # decoded now; the cache (or this local) holds it from here on
    if job.discarded:  # the task was deleted while the document was being decoded
        _DOCUMENTS.discard(task_uuid)
        raise RefinementCancelled("The task was deleted.")
    selection = versions.parse_selection(request.base)
    plan = plan_phases(document, selection, base_version, request, library)

    base_params = (
        (base_version or {}).get("refinement_params")
        if base_version is not None
        else (getattr(document, "search_kwargs", None) or {}).get("refinement_params")
    )
    refinement_params = merge_background(base_params, request.background)
    if request.background and (
        {"wmin", "wmax", "excluded_ranges"} & request.background.model_fields_set
        or request.background.replace_excluded_ranges
    ):
        validate_analysis_range(
            np.asarray(document.xrd_data.angles, dtype=float),
            refinement_params.get("wmin"), refinement_params.get("wmax"),
            refinement_params.get("excluded_ranges"),
        )
    check_anchors(refinement_params, document.xrd_data.angles)

    function_kwargs = (record.get("job") or {}).get("function_kwargs") or {}
    inherited_uploaded = list((base_version or {}).get("uploaded_stems") or [])
    uploaded = sorted(set(inherited_uploaded) | set(plan.library_stems))
    pattern_path = _ensure_pattern(document, task_dir)
    identity_paths = [Path(f"{stem}.cif") for stem in plan.stems]  # only the stems matter here
    base_phase_params = deepcopy((base_version or {}).get("phase_params")) if base_version else None
    base_overrides = deepcopy((base_version or {}).get("overrides")) if base_version else None
    if request.controls is not None and base_version is not None:
        orig_params = getattr(document, "final_refinement_params", None) or {}
        orig_overrides = function_kwargs.get("final_refinement_overrides") or {}
        control_keys = {
            "lattice": ("lattice_range",),
            "orientation": ("gewicht",),
            "peak_width": ("k1", "k2", "b1"),
        }
        for field_name, keys in control_keys.items():
            if field_name in request.controls.model_fields_set and getattr(request.controls, field_name) == "inherit":
                for param_key in keys:
                    if base_phase_params is not None:
                        if param_key in orig_params:
                            base_phase_params[param_key] = deepcopy(orig_params[param_key])
                        else:
                            base_phase_params.pop(param_key, None)
                    if base_overrides is not None:
                        if param_key in orig_overrides:
                            base_overrides[param_key] = deepcopy(orig_overrides[param_key])
                        else:
                            base_overrides.pop(param_key, None)
    spec = build_final_refinement_spec(
        document, function_kwargs, identity_paths,
        controls=request.controls,
        phase_params=base_phase_params,
        overrides=base_overrides,
        extra_additional_stems=uploaded,
        refinement_params=refinement_params,
    )
    effective = spec.effective_phase_params()
    narrow = narrow_lattice_stems(request, plan, base_version)
    for stem in narrow:
        effective[stem] = {**effective[stem], "lattice_range": ADDED_PHASE_LATTICE_RANGE}
    le_bail = le_bail_stems(request, plan, base_version)
    for stem, model in structure_models(request, plan, base_version).items():
        if stem not in le_bail:  # Le Bail intensities are free; the atoms take no part
            effective[stem] = {**effective[stem], "structure_model": model}
    for stem in le_bail:
        effective[stem] = {**effective[stem], "lebail": True}  # cif2str writes LeBail=1
    fast = is_fast(request)
    cif_texts = {stem: str(cif) for stem, cif in plan.cifs.items()}
    key = fit_key(
        plan.stems, cif_texts, refine_mode="fast" if fast else "full",
        base=versions.format_selection(selection), phase_params=spec.phase_params,
        overrides=_spec_overrides(spec), effective=effective,
        refinement_params=refinement_params, uploaded=uploaded,
    )
    replaces = (
        selection[1] if request.origin == "refine_all" and versions.is_quick_check(base_version) else None
    )
    if key in (existing or {}) and (still_stored is None or still_stored(existing[key])):
        _update(job, stage="Storing version")
        return {"reused": existing[key], "fit_key": key, "replaces": replaces}

    peaks_future = _prep_pool().submit(
        _observed_peaks, task_dir, pattern_path, spec.refinement_kwargs,
        spec.refinement_kwargs.get("refinement_params"),
    )
    str_paths = [
        _cached_str(task_dir, stem, cif_texts[stem], effective[stem]) for stem in plan.stems
    ]
    if job.cancel.is_set():
        raise RefinementCancelled("Cancelled while preparing.")
    prepare_s = time.monotonic() - t_start

    marks: dict[str, float] = {}

    def lazy_peaks():
        marks["bgmn_done"] = time.monotonic()
        _update(job, stage="Peak diagnostics")
        return peaks_future.result()

    run_dir = task_dir / "runs" / job.job_id
    run_kwargs = with_single_refinement_threads(spec.refinement_kwargs)
    if QUICK_REFINE_ITMAX is not None:
        run_kwargs["refinement_params"]["itmax"] = QUICK_REFINE_ITMAX
    else:
        run_kwargs["refinement_params"].pop("itmax", None)
    fixed_stems: list[str] = []
    if fast:
        raw_lst = getattr(getattr(base_refinement(document, selection, base_version), "lst_data", None), "raw_lst", "")
        kept = [stem for stem in plan.stems if stem not in plan.added]
        if raw_lst:
            str_paths, fixed_stems = fix_base_phases(run_dir, str_paths, kept, raw_lst)
            eps2 = base_eps2(raw_lst)
            if eps2 is not None:
                run_kwargs["refinement_params"]["eps2"] = eps2
        run_kwargs["refinement_params"]["itmax"] = FAST_ADD_ITMAX
    _update(job, stage="Refining")
    t_bgmn = time.monotonic()
    try:
        result = do_refinement(
            pattern_path=pattern_path,
            phases=str_paths,
            working_dir=run_dir,
            phase_params=spec.phase_params,
            show_progress=False,
            observed_peaks=lazy_peaks,
            cancel_event=job.cancel,
            **run_kwargs,
        )
    except BaseException:
        if job.cancel.is_set():
            _remove_run_dir(run_dir)
        raise
    t_done = time.monotonic()
    bgmn_s = marks.get("bgmn_done", t_done) - t_bgmn
    diagnostics_s = t_done - marks.get("bgmn_done", t_done)
    _remove_run_dir(run_dir)

    refs_before = versions.document_references(document)
    new_cifs = [
        {"filename": stem, "cif_text": cif_texts[stem]}
        for stem in plan.stems
        if stem not in refs_before
    ]
    effective_final = {stem: effective[stem] for stem in plan.stems}
    base_controls = (base_version or {}).get("controls")
    if request.controls:
        merged_controls = dict(base_controls) if isinstance(base_controls, dict) else {}
        dumped_controls = request.controls.model_dump()
        for field_name in request.controls.model_fields_set:
            merged_controls[field_name] = dumped_controls[field_name]
        for field_name, value in dumped_controls.items():
            merged_controls.setdefault(field_name, value)
        controls_out = merged_controls
    else:
        controls_out = base_controls
    record_out = {
        "job_id": job.job_id,
        "label": record_label(request, base_version),
        "origin": record_origin(request.origin, selection, plan, base_version, replaces),
        "phases": plan.stems,
        "cifs": new_cifs,
        "uploaded_stems": uploaded,
        # The run inherits the base's controls when the request has none; merge unset fields too.
        "controls": controls_out,
        "background": background_record(request, base_version, refinement_params, result),
        "phase_params": versions.encode_json(spec.phase_params),
        "overrides": versions.encode_json(_spec_overrides(spec)),
        "refinement_params": versions.encode_json(refinement_params),
        "effective_phase_params": versions.encode_json(effective_final),
        "elapsed_s": None,
        "bgmn_s": round(bgmn_s, 3),
        "iteration_cap": run_kwargs["refinement_params"].get("itmax"),
        "n_threads": run_kwargs["refinement_params"].get("n_threads"),
        "fit_key": key,
        "replaces": replaces,
        "narrow_lattice_stems": narrow,
        # "fast": the base phases were held at the base fit (see FAST_ADD_ITMAX); "full" otherwise.
        "refine_mode": "fast" if fast else "full",
        "fixed_phases": fixed_stems,
        "result": versions.encode_json(result),
    }
    if job.cancel.is_set():
        raise RefinementCancelled("Cancelled.")
    t_summary = time.monotonic()
    _update(job, stage="Peak diagnostics")
    extra_uploaded = [plan.cifs[s] for s in plan.library_stems if s in plan.cifs]
    record_out["summary"] = versions.build_version_summary(
        record, document, record_out, extra_uploaded=extra_uploaded
    )
    summary_s = time.monotonic() - t_summary
    total = time.monotonic() - t_start
    record_out["elapsed_s"] = round(total, 3)
    timings = {
        "prepare_s": round(prepare_s, 3),
        "bgmn_s": round(bgmn_s, 3),
        "diagnostics_s": round(diagnostics_s, 3),
        "summary_s": round(summary_s, 3),
        "total_s": round(total, 3),
    }
    _update(job, stage="Storing version", timings=timings)
    return record_out


def check_anchors(refinement_params: dict, angles) -> None:
    """A user-defined background must lie in the refined range and outside the excluded ranges."""
    anchors = refinement_params.get("background_anchors")
    if anchors is None:
        return
    angles = np.asarray(angles, dtype=float)
    wmin, wmax = refinement_params.get("wmin"), refinement_params.get("wmax")
    try:
        background_curve.validate_anchors(
            anchors,
            lo=wmin if wmin is not None else float(np.nanmin(angles)),
            hi=wmax if wmax is not None else float(np.nanmax(angles)),
            excluded_ranges=refinement_params.get("excluded_ranges"),
        )
    except ValueError as exc:
        raise QuickRefineError(str(exc)) from exc


def background_record(request: QuickRefineRequest, base_version: dict | None,
                      refinement_params: dict, result) -> dict | None:
    """``background`` of a new version record (``None``: the analysis' own background).

    A user-defined curve is recorded with the scale and constant BGMN refined, also when it
    was inherited from the base version (the scale belongs to this fit).
    """
    anchors = refinement_params.get("background_anchors")
    excluded = refinement_params.get("excluded_ranges") or []
    base_bg = (base_version or {}).get("background") if isinstance((base_version or {}).get("background"), dict) else {}
    given = request.background.model_fields_set if request.background is not None else set()
    range_fields = {}
    for key in ("wmin", "wmax"):
        if key in given:
            if refinement_params.get(key) is not None:
                range_fields[key] = refinement_params[key]
        elif key in base_bg and refinement_params.get(key) is not None:
            range_fields[key] = refinement_params[key]
    if anchors is not None:
        from dara.export.pattern_data import measured_frame

        data = getattr(result, "plot_data", None)
        scale, constant = (  # the fitted background in measured units, as the anchors were drawn (not the .dia's)
            background_curve.fitted_scale(data.x, measured_frame(data)[2], anchors)
            if data is not None else (None, None)
        )
        return {"degree": None, "excluded_ranges": excluded, **range_fields,
                **background_curve.record(anchors, scale, constant)}
    if request.background:
        return {"degree": refinement_params.get("background_degree"), "excluded_ranges": excluded, **range_fields}
    return (base_version or {}).get("background")


def narrow_lattice_stems(request, plan, base_version) -> list[str]:
    """Phases added by hand (now or in an ancestor version) that keep the narrow lattice window.

    An explicit lattice control from the user applies to every phase instead.
    """
    if request.controls is not None and request.controls.lattice != "inherit":
        return []
    inherited = set((base_version or {}).get("narrow_lattice_stems") or [])
    added = set(plan.added) if request.origin in FAST_ORIGINS else set()
    return sorted((inherited | added) & set(plan.stems))


def _spec_overrides(spec) -> dict:
    return dict(getattr(spec, "overrides", None) or {})


# --------------------------------------------------------------------------- scheduling
_NO_DEGREE = object()


def _record_degree(record: dict):
    """Explicit background degree a stored version was refined with (``None``: automatic)."""
    params = record.get("refinement_params")
    return params.get("background_degree") if isinstance(params, dict) else None


def effective_degree(request: QuickRefineRequest, base_version: dict | None, record: dict):
    """Background degree the new run will use (``None``: automatic)."""
    background = request.background
    if background is not None and "degree" in background.model_fields_set:
        return background.degree
    if base_version is not None:
        return _record_degree(base_version)
    params = (((record.get("job") or {}).get("function_kwargs") or {}).get("search_kwargs") or {})
    params = params.get("refinement_params")
    return params.get("background_degree") if isinstance(params, dict) else None


ETA_MIN_RUNS = 2


def _eta(task_uuid: str, n_phases: int | None, degree=_NO_DEGREE, *,
         refine_mode: str = "full", n_threads: int | None = None) -> tuple[float | None, int]:
    """``(median BGMN time, runs)`` of comparable earlier versions; ``(None, 0)`` without.

    Comparable means the same refinement mode (a quick check caps the iterations and holds
    the base phases), BGMN thread count, resulting phase count and, with a known ``degree``,
    background degree.  At least ``ETA_MIN_RUNS`` such runs are needed: a single run or a
    different kind of run makes a misleading estimate.
    """
    if not n_phases:
        return None, 0
    try:
        records = versions.list_versions(task_uuid)
    except Exception:  # noqa: BLE001
        return None, 0
    pool = [
        r["bgmn_s"] for r in records
        if r.get("bgmn_s")
        and (r.get("refine_mode") or "full") == refine_mode
        and (n_threads is None or r.get("n_threads") == n_threads)
        and len(r.get("phases") or []) == n_phases
        and (degree is _NO_DEGREE or _record_degree(r) == degree)
    ]
    if len(pool) < ETA_MIN_RUNS:
        return None, 0
    return round(statistics.median(pool), 1), len(pool)


def _result_phase_count(request: QuickRefineRequest, record: dict, base_version: dict | None,
                        document) -> int | None:
    """Phase count of the fit a request will produce (``None`` when the base is not known)."""
    selection = versions.parse_selection(request.base)
    if base_version is not None:
        base = len(base_version.get("phases") or [])
    elif isinstance(selection, int):
        try:
            base = len(document.results[selection][0]) if document is not None else 0
        except (AttributeError, IndexError, TypeError):
            base = 0
    else:
        base = len((record.get("summary") or {}).get("final_phases") or [])
    if not base:
        return None
    return base - len(request.remove) + len(request.phases)


async def _finish(job: QuickJob, future, task_index: int, rerun=None) -> None:
    """Persist the outcome on the event-loop thread (the only thread allowed to open stores)."""
    try:
        await _finish_inner(job, future, task_index, rerun)
    finally:
        job.document = job.raw = None  # release the strong references
        if job.discarded:  # a running job may have written files after the task was deleted
            shutil.rmtree(task_cache(job.task_uuid), ignore_errors=True)


async def _await_outcome(job: QuickJob, future) -> dict | None:
    """The worker's payload, or ``None`` once a cancellation or failure is recorded."""
    try:
        payload = await future
    except RefinementCancelled:
        _update(job, status="cancelled", stage="Done", error=None)
        return None
    except asyncio.CancelledError:
        _update(job, status="cancelled", stage="Done")
        raise
    except Exception as exc:  # noqa: BLE001
        logger.info("Quick refinement %s failed", job.job_id, exc_info=True)
        message = str(exc).strip().splitlines()[0] if str(exc).strip() else exc.__class__.__name__
        _update(job, status="failed", stage="Done", error=message[:500])
        return None
    if job.cancel.is_set() or job.discarded:
        _update(job, status="cancelled", stage="Done")
        return None
    return payload


def _matching_version(task_uuid: str, payload: dict) -> int | None:
    """Stored version with the payload's fit (``None`` when there is none or it was deleted)."""
    candidates = (payload.get("reused"), _stored_versions_by_key(task_uuid).get(payload.get("fit_key")))
    for number in candidates:
        if number is None:
            continue
        try:
            versions.load_version(task_uuid, number, light=True)
        except HTTPException:
            continue
        return number
    return None


async def _finish_inner(job: QuickJob, future, task_index: int, rerun=None) -> None:
    payload = await _await_outcome(job, future)
    if payload is None:
        return
    try:
        # Another job may have stored the same fit while this one ran: keep the stored one.
        number = _matching_version(job.task_uuid, payload)
        if number is None and "result" not in payload and rerun is not None:
            # The version to reuse was deleted after the worker checked it: refine after all.
            payload = await _await_outcome(job, rerun())
            if payload is None:
                return
            number = _matching_version(job.task_uuid, payload)
        if number is not None:
            reused = True
        elif "result" not in payload:  # last resort: nothing to reuse and no fit to store
            _update(job, status="failed", stage="Done",
                    error="The matching version was deleted meanwhile; run the re-refinement again.")
            return
        else:
            payload["created_at"] = versions.utc_now()
            number = versions.save_version(job.task_uuid, task_index, payload)
            reused = False
    except Exception as exc:  # noqa: BLE001
        logger.warning("Could not store version for %s", job.job_id, exc_info=True)
        _update(job, status="failed", stage="Done", error=f"Could not store the result: {exc}"[:500])
        return
    replaces = payload.get("replaces")
    if replaces is not None and replaces != number:
        _retire_quick_check(job.task_uuid, replaces)
    _update(job, status="done", stage="Done", version=number, reused=reused, replaces=replaces)


def _still_stored_check(loop, task_uuid: str):
    """``number -> bool`` for worker threads: looks the version up on the event-loop thread."""

    def still_stored(number: int) -> bool:
        async def check() -> bool:
            try:
                versions.load_version(task_uuid, number, light=True)
            except HTTPException:
                return False
            return True

        try:
            return asyncio.run_coroutine_threadsafe(check(), loop).result(timeout=30)
        except Exception:  # noqa: BLE001  (loop closing: the finish step re-checks)
            return True

    return still_stored


def _stored_versions_by_key(task_uuid: str) -> dict:
    """``fit_key -> version number`` of the stored versions (older records have no key)."""
    out: dict = {}
    for item in versions.list_versions(task_uuid):
        if item.get("fit_key"):
            out.setdefault(item["fit_key"], item["version"])
    return out


def _retire_quick_check(task_uuid: str, number: int) -> None:
    """Delete the quick check a full fit was made from (it is superseded; never adoptable)."""
    try:
        record = versions.load_version(task_uuid, number, light=True)
        if not versions.is_quick_check(record):
            return
        versions.tombstone_version(task_uuid, number)
        from dara.server import api_router

        api_router._version_plot_json.cache_clear()
    except Exception:  # noqa: BLE001 - the new version is stored either way
        logger.debug("Could not retire quick check %s", number, exc_info=True)


def completed_task(task_id: int) -> dict:
    """Worker record of a COMPLETED task (404 / 409 otherwise).  Event-loop thread only."""
    with get_worker_store() as store:
        record = store.query_one({"index": task_id})
    if record is None:
        raise HTTPException(404, "Task not found")
    if record.get("status") != "COMPLETED":
        raise HTTPException(409, not_completed_detail(record.get("status")))
    return record


async def submit_quick_refine(task_id: int, request: QuickRefineRequest) -> dict:
    """Queue a quick refinement; returns as soon as the job is scheduled."""
    record = completed_task(task_id)
    if _queued_count() >= MAX_QUEUED:
        raise HTTPException(429, "Too many re-refinements are waiting; try again shortly.")
    selection = versions.parse_selection(request.base)
    base_version = (
        versions.load_version(record["uuid"], selection[1]) if isinstance(selection, tuple) else None
    )
    if request.origin == "refine_all" and not versions.is_quick_check(base_version):
        raise HTTPException(409, "Refine all phases starts from a quick-check version.")
    if request.origin == "structure":
        await check_structure_request(record, request, selection, base_version)
    library: dict = {}
    wanted = [m.group(1) for p in request.phases if (m := LIBRARY_SOURCE_RE.match(p.source))]
    if wanted:
        try:
            from dara.server.reference_library_router import load_library_cifs

            library = dict(zip(wanted, load_library_cifs(wanted)))
        except ImportError:
            raise HTTPException(400, "The reference CIF library is not available on this server.")
        except KeyError as exc:
            raise HTTPException(400, f"Unknown reference library CIF: {exc.args[0]}")
    refs_seen: set[str] = set()
    for item in request.phases:
        if item.ref in refs_seen:
            raise HTTPException(400, "Add each reference only once.")
        refs_seen.add(item.ref)
    decoded, raw = _document_handles(record["uuid"])
    job = _new_job(task_id, record["uuid"], default_label(request))
    job.document, job.raw = decoded, raw
    job.eta_s, job.eta_n = _eta(
        record["uuid"], _result_phase_count(request, record, base_version, decoded),
        effective_degree(request, base_version, record),
        refine_mode="fast" if is_fast(request) else "full",
        n_threads=single_refinement_threads(),
    )
    existing = _stored_versions_by_key(record["uuid"])
    _persist(job)
    loop = asyncio.get_running_loop()

    def rerun():
        """Run BGMN after all (the version this job was to reuse was deleted meanwhile)."""
        return loop.run_in_executor(
            _refine_pool(), _run_job, job, dict(record), raw, base_version, library, request,
        )

    try:
        future = loop.run_in_executor(
            _refine_pool(), _run_job, job, dict(record), raw, base_version, library, request,
            existing, _still_stored_check(loop, record["uuid"]),
        )
    except RuntimeError as exc:
        _update(job, status="failed", stage="Done", error="The server is shutting down.")
        raise HTTPException(503, "The server is shutting down.") from exc
    task = asyncio.create_task(_finish(job, future, record["index"], rerun))
    _TASKS.add(task)
    task.add_done_callback(_TASKS.discard)
    position = self_position(job)
    return {
        "job_id": job.job_id,
        "status": "queued",
        "eta_s": job.eta_s,
        "eta_n": job.eta_n,
        "position": position,
        "ahead": max(0, position - 1),
    }


def task_peaks(task_uuid: str, document) -> pd.DataFrame:
    """EFLECH peaks (``2theta``, ``intensity``) of a task's pattern with its own wavelength,
    instrument profile and analysis range (cached on disk)."""
    task_dir = task_cache(task_uuid)
    pattern = _ensure_pattern(document, task_dir)
    kwargs = {
        key: value
        for key, value in (document.search_kwargs or {}).items()
        if key in {"wavelength", "instrument_profile"}
    }
    return _observed_peaks(
        task_dir, pattern, kwargs, (document.search_kwargs or {}).get("refinement_params")
    )


PROFILE_FIT_VERSION = "4"  # bump when peak_profile.fit_peak_profiles changes its results


def task_profile_fits(task_uuid: str, two_theta, observed, background, positions, wavelength, excluded_ranges=None) -> list[dict]:
    """``peak_profile.fit_peak_profiles`` of one fit of a task, cached on disk by its inputs (the
    fit's curves, the peak positions, wavelength and excluded ranges), so the peak table and the
    Williamson-Hall view of one selection fit the peaks once."""
    from dara.export.peak_profile import fit_peak_profiles

    arrays = [np.ascontiguousarray(values, dtype=float) for values in (two_theta, observed, background, positions)]
    digest = hashlib.sha1()
    for values in arrays:
        digest.update(values.tobytes())
        digest.update(b"\0")
    key = _sha1(PROFILE_FIT_VERSION, digest.hexdigest(), json.dumps(wavelength, default=str),
                json.dumps(excluded_ranges or [], default=str))
    cache = task_cache(task_uuid) / "profiles" / f"{key[:16]}.json"
    try:
        return json.loads(cache.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass
    with _single_flight(f"profiles:{cache}"):
        try:
            return json.loads(cache.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass
        results = fit_peak_profiles(*arrays, wavelength, excluded_ranges)
        try:
            _atomic_write(cache, json.dumps(results))
        except OSError:
            logger.debug("Could not cache peak profile fits", exc_info=True)
        return results


RIR_VERSION = "4"  # bump when dara.rir changes its results


def task_rir(task_uuid: str, structures: dict, observed: list[dict], reflections: list[dict], wavelength,
             rietveld=None, labels=None) -> dict:
    """``rir.rir_quantification`` of one fit of a task, cached on disk by its inputs (structures,
    observed peaks, reflections, wavelength, Rietveld fractions), so each selection is computed once."""
    from dara.rir import rir_quantification

    text = json.dumps(
        [{name: getattr(value, "as_dict", lambda: value)() for name, value in structures.items()},
         observed, reflections, wavelength, rietveld, labels], default=str, sort_keys=True)
    cache = task_cache(task_uuid) / "rir" / f"{_sha1(RIR_VERSION, text)[:16]}.json"
    try:
        return json.loads(cache.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass
    with _single_flight(f"rir:{cache}"):
        try:
            return json.loads(cache.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass
        result = rir_quantification(structures, observed, reflections, wavelength=wavelength, rietveld=rietveld, labels=labels)
        try:
            _atomic_write(cache, json.dumps(result))
        except OSError:
            logger.debug("Could not cache the RIR analysis", exc_info=True)
        return result


def warm_task(record: dict, raw: dict | None) -> None:
    """Pre-decode the document and pre-compute the observed peaks (best effort)."""

    def work():
        try:
            task_peaks(record["uuid"], _DOCUMENTS.get(record["uuid"], raw))
        except Exception:  # noqa: BLE001
            logger.debug("Quick-refine warm-up failed", exc_info=True)

    try:
        _prep_pool().submit(work)
    except RuntimeError:
        pass


def maybe_warm(record: dict) -> None:
    """Event-loop helper used by the versions listing: warm a cold COMPLETED task."""
    if record.get("status") != "COMPLETED" or _DOCUMENTS.has(record["uuid"]):
        return
    try:
        warm_task(dict(record), _read_raw_document(record["uuid"]))
    except Exception:  # noqa: BLE001
        logger.debug("Could not start the quick-refine warm-up", exc_info=True)


# --------------------------------------------------------------------------- routes
@router.post("/task/{task_id}/quick-refine", status_code=202)
async def quick_refine(task_id: int, request: QuickRefineRequest):
    return await submit_quick_refine(task_id, request)


def _job_payload(job_id: str) -> dict:
    if not JOB_ID_RE.match(job_id):
        raise HTTPException(404, "Unknown job")
    with _LOCK:
        job = _JOBS.get(job_id)
        if job is not None:
            return job.snapshot(self_position(job))
    data = _load_job_file(job_id)
    if data is None:
        raise HTTPException(404, "Unknown job")
    return data


@router.get("/quick-jobs/{job_id}")
async def get_quick_job(job_id: str):
    return _job_payload(job_id)


@router.post("/quick-jobs/{job_id}/cancel")
async def cancel_quick_job(job_id: str):
    if not JOB_ID_RE.match(job_id):
        raise HTTPException(404, "Unknown job")
    with _LOCK:
        job = _JOBS.get(job_id)
        if job is not None and job.status in _ACTIVE:
            job.cancel.set()
            if job.status == "queued":
                _update(job, status="cancelled", stage="Done")
    return _job_payload(job_id)


@router.get("/task/{task_id}/quick-jobs")
async def task_quick_jobs(task_id: int):
    with get_worker_store() as store:
        record = store.query_one({"index": task_id})
    if record is None:
        raise HTTPException(404, "Task not found")
    seen: dict[str, dict] = {}
    try:
        directory = task_cache(record["uuid"]) / "jobs"
    except ValueError:
        directory = None
    if directory is not None and directory.is_dir():
        files = sorted(directory.glob("q-*.json"), key=lambda p: p.stat().st_mtime, reverse=True)[:10]
        for path in files:
            data = _read_job_file(path)
            if data:
                seen[data["job_id"]] = data
    with _LOCK:
        for job in _JOBS.values():
            if job.task_uuid == record["uuid"]:
                seen[job.job_id] = job.snapshot(self_position(job))
    ordered = sorted(seen.values(), key=lambda item: item.get("created_at") or "", reverse=True)
    active = [item for item in ordered if item.get("status") in _ACTIVE]
    recent = [item for item in ordered if item.get("status") not in _ACTIVE][:10]
    return {"task_id": task_id, "active": active, "recent": recent, "jobs": active + recent}


def discard_task(task_uuid: str) -> dict:
    """Forget a deleted task: cancel its quick jobs, drop caches and delete its cache directory.

    Returns ``{"cancelled": n, "removed_cache": bool}``.  Event-loop thread.
    """
    uuid = str(UUID(str(task_uuid)))
    cancelled = 0
    with _LOCK:
        mine = [job for job in _JOBS.values() if job.task_uuid == uuid]
        for job in mine:
            job.discarded = True
            if job.status in _ACTIVE:
                job.cancel.set()
                cancelled += 1
                if job.status == "queued":
                    _update(job, status="cancelled", stage="Done")
    _DOCUMENTS.discard(uuid)
    target = task_cache(uuid)
    removed = False
    root = cache_root().resolve()
    # ``task_cache`` is root/<canonical uuid>; refuse anything that is not exactly that.
    if target.resolve().parent == root and target.is_dir() and not target.is_symlink():
        shutil.rmtree(target, ignore_errors=True)
        removed = not target.exists()
    return {"cancelled": cancelled, "removed_cache": removed}


# --------------------------------------------------------------------------- shared document access
async def load_document(task_uuid: str):
    """Decoded document of a COMPLETED task, cached; decoding runs off the event loop.

    The stored document is read on the calling (event-loop) thread, as montydb requires.
    """
    ready, raw = _document_handles(task_uuid)
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(None, _DOCUMENTS.get, task_uuid, raw, ready)


async def load_completed(task_id: int) -> tuple[dict, Any]:
    """``(worker record, decoded document)`` of a COMPLETED task (cached document)."""
    record = completed_task(task_id)
    return record, await load_document(record["uuid"])


async def apply_recipe_to_task(
    target_task_id: int,
    *,
    phase_cifs: list[tuple[str, Any]],
    controls: RefinementControls | None = None,
    background: QuickBackground | None = None,
    label: str = "Applied series fit recipe",
    auto_adopt: bool = False,
) -> dict:
    """Create a full re-refinement version on ``target_task_id`` from a source fit's recipe.

    Runs inside the event loop using the existing quick-refine thread pool and stores the
    resulting version cleanly without altering the task's original ``v1`` fit.
    """
    from dara.cif import Cif
    from dara.server.review_router import ADOPTION_HISTORY_MAX

    record = completed_task(target_task_id)
    document = await load_document(record["uuid"])
    if not phase_cifs:
        raise QuickRefineError("Recipe has no phase CIFs.")
    if len(phase_cifs) > MAX_PHASES:
        raise QuickRefineError(f"At most {MAX_PHASES} phases can be refined together.")

    target_uuid = record["uuid"]
    task_dir = task_cache(target_uuid)
    pattern_path = _ensure_pattern(document, task_dir)
    base_params = (getattr(document, "search_kwargs", None) or {}).get("refinement_params")
    refinement_params = merge_background(base_params, background)
    if background and (
        {"wmin", "wmax", "excluded_ranges"} & background.model_fields_set
        or background.replace_excluded_ranges
    ):
        validate_analysis_range(
            np.asarray(document.xrd_data.angles, dtype=float),
            refinement_params.get("wmin"),
            refinement_params.get("wmax"),
            refinement_params.get("excluded_ranges"),
        )

    stems: list[str] = []
    cif_map: dict[str, Cif] = {}
    for raw_stem, raw_cif in phase_cifs:
        stem = str(raw_stem)
        if not valid_reference_filename(stem):
            raise QuickRefineError(f"Invalid phase reference filename: {stem}")
        cif_obj = raw_cif if isinstance(raw_cif, Cif) else Cif.from_str(str(raw_cif))
        cif_obj.filename = stem
        stems.append(stem)
        cif_map[stem] = cif_obj

    function_kwargs = (record.get("job") or {}).get("function_kwargs") or {}
    identity_paths = [Path(f"{stem}.cif") for stem in stems]
    spec = build_final_refinement_spec(
        document,
        function_kwargs,
        identity_paths,
        controls=controls,
        extra_additional_stems=stems,
        refinement_params=refinement_params,
    )
    effective = spec.effective_phase_params()
    cif_texts = {stem: str(cif_map[stem]) for stem in stems}
    key = fit_key(
        stems,
        cif_texts,
        refine_mode="full",
        base="best",
        phase_params=spec.phase_params,
        overrides=_spec_overrides(spec),
        effective=effective,
        refinement_params=refinement_params,
        uploaded=sorted(stems),
    )
    existing = _stored_versions_by_key(target_uuid)
    if key in existing:
        version_no = existing[key]
        loaded = versions.load_version(target_uuid, version_no, light=True)
        rwp = ((loaded.get("metrics") or {}).get("rwp"))
        reused = True
    else:
        job = _new_job(target_task_id, target_uuid, label[:120])
        _update(job, status="running", stage="Refining (series recipe)")
        loop = asyncio.get_running_loop()

        def _exec_recipe():
            run_dir = task_dir / "runs" / job.job_id
            run_dir.mkdir(parents=True, exist_ok=True)
            t0 = time.monotonic()
            phases_in = []
            for stem in stems:
                cif_path = run_dir / f"{stem}.cif"
                cif_path.write_text(cif_texts[stem], encoding="utf-8")
                phases_in.append(RefinementPhase(path=cif_path, params=dict(effective[stem])))
            rparams = {**refinement_params, "n_threads": single_refinement_threads()}
            result = do_refinement(
                pattern_path=pattern_path,
                phases=phases_in,
                wavelength=(document.search_kwargs or {}).get("wavelength", "Cu"),
                instrument_profile=(document.search_kwargs or {}).get("instrument_profile", "Aeris-fds-Pixcel1d-Medipix3"),
                working_dir=run_dir,
                phase_params=spec.phase_params,
                refinement_params=rparams,
                show_progress=False,
                cancel_event=job.cancel,
            )
            elapsed = round(time.monotonic() - t0, 3)
            return result, elapsed, run_dir

        try:
            result, elapsed, run_dir = await loop.run_in_executor(_refine_pool(), _exec_recipe)
        except Exception as exc:
            _update(job, status="failed", stage="Done", error=str(exc)[:500])
            raise
        payload = {
            "job_id": job.job_id,
            "label": label[:120],
            "origin": {"kind": "series_recipe", "base": "best", "added": [], "removed": []},
            "phases": stems,
            "cifs": {stem: cif_texts[stem] for stem in stems},
            "uploaded_stems": sorted(stems),
            "controls": controls.model_dump() if controls else None,
            "background": background_record(
                QuickRefineRequest(base="best", background=background, origin="manual") if background else QuickRefineRequest(base="best", origin="refine_all"),
                None,
                refinement_params,
                result,
            ),
            "phase_params": versions.encode_json(spec.phase_params),
            "overrides": versions.encode_json(_spec_overrides(spec)),
            "refinement_params": versions.encode_json(refinement_params),
            "effective_phase_params": versions.encode_json({s: effective[s] for s in stems}),
            "elapsed_s": elapsed,
            "fit_key": key,
            "refine_mode": "full",
            "result": versions.encode_result(result),
            "metrics": {"rwp": float(result.lst_data.rwp), "gof": getattr(result.lst_data, "gof", None)},
            "created_at": versions.utc_now(),
        }
        version_no = versions.save_version(target_uuid, target_task_id, payload)
        rwp = float(result.lst_data.rwp)
        reused = False
        _remove_run_dir(run_dir)
        _update(job, status="done", stage="Done", version=version_no, reused=False)

    if auto_adopt:
        with get_worker_store() as store:
            rec = store.query_one({"index": target_task_id})
            if rec is not None:
                review = dict(rec.get("review") or {})
                sel = f"version:{version_no}"
                now_iso = _now_iso()
                history = list(review.get("history") or [])
                history.append({"selection": sel, "at": now_iso, "note": label[:120]})
                review.update({
                    "selection": sel,
                    "adopted": sel,
                    "adopted_at": now_iso,
                    "updated_at": now_iso,
                    "history": history[-ADOPTION_HISTORY_MAX:],
                })
                rec["review"] = review
                store.update(rec)
                from dara.server import task_index

                task_index.upsert_task_record(rec)
    return {"task_id": target_task_id, "status": "done", "version": version_no, "rwp": rwp, "reused": reused}
