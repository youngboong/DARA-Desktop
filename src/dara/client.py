"""Pure-Python HTTP client SDK, recipe loader, and CSV formatter for AUTRIX automation."""

from __future__ import annotations

import csv
import glob
import io
import json
import os
import time
from collections.abc import Iterable
from contextlib import ExitStack
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlparse

import requests
import yaml
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

SUPPORTED_PATTERN_EXTS = {
    ".xrdml",
    ".xy",
    ".xye",
    ".txt",
    ".scn",
    ".csv",
    ".dat",
    ".asc",
    ".ras",
    ".rasx",
    ".brml",
    ".raw",
}

RECIPE_ALLOWED_KEYS = frozenset(
    {
        "user",
        "mode",
        "elements",
        "must_elements",
        "precursors",
        "instrument_profile",
        "wavelength",
        "two_theta_min",
        "two_theta_max",
        "excluded_ranges",
        "target_phase",
        "target_purity_pct",
        "auto_adopt_high",
        "escalate_to_rietveld",
        "sequential",
        "sequential_fallback",
        "use_cod",
        "use_mp",
        "mp_e_hull_cutoff",
        "max_mp_structures",
        "candidate_prefilter",
        "screening_timeout_s",
        "temperature",
        "atmosphere",
        "server_url",
    }
)

DEFAULT_CANDIDATE_PREFILTER = True
DEFAULT_SCREENING_TIMEOUT_S = 300.0

VALID_MODES = frozenset({"identification", "elemental", "reaction", "known_mixture"})
TERMINAL_STATUSES = frozenset({"COMPLETED", "FIZZLED", "CANCELLED"})

SUMMARY_CSV_COLUMNS = [
    "task_id",
    "external_id",
    "filename",
    "analysis_mode",
    "status",
    "verdict",
    "needs_human_review",
    "adopted",
    "rwp",
    "gof",
    "explained",
    "target_phase",
    "target_found",
    "target_wt_pct",
    "target_esd",
    "purity_met",
    "phases",
    "unexplained_count",
    "escalated_to_task_id",
    "error",
]


def _validate_recipe(data: Any, *, source: str = "recipe") -> dict[str, Any]:
    """Validate a recipe mapping and return a shallow copy."""
    if not isinstance(data, dict):
        raise ValueError(f"Invalid {source}: expected a mapping/object, got {type(data).__name__}.")
    unknown = sorted(set(data.keys()) - RECIPE_ALLOWED_KEYS)
    if unknown:
        raise ValueError(f"Unknown recipe key(s) in {source}: {', '.join(unknown)}.")
    mode = data.get("mode")
    if mode is not None and mode not in VALID_MODES:
        valid = ", ".join(sorted(VALID_MODES))
        raise ValueError(f"Invalid recipe mode {mode!r} in {source}. Expected one of: {valid}.")
    return dict(data)


def load_recipe(path: str | Path) -> dict[str, Any]:
    """Load and validate a YAML or JSON analysis recipe file."""
    recipe_path = Path(path)
    suffix = recipe_path.suffix.lower()
    raw_text = recipe_path.read_text(encoding="utf-8")
    if suffix in {".yaml", ".yml"}:
        data = yaml.safe_load(raw_text)
    elif suffix == ".json":
        data = json.loads(raw_text)
    else:
        raise ValueError(
            f"Unsupported recipe file extension {suffix!r} for {recipe_path}. Expected .yaml, .yml, or .json."
        )
    return _validate_recipe(data, source=str(recipe_path))


def _first_present(*values: Any) -> Any:
    for value in values:
        if value is not None:
            return value
    return None


def _format_phases(phases: Any) -> str:
    if phases is None:
        return ""
    if isinstance(phases, str):
        return phases
    if isinstance(phases, list):
        parts: list[str] = []
        for item in phases:
            if isinstance(item, dict):
                label = _first_present(
                    item.get("formula"),
                    item.get("display_formula"),
                    item.get("name"),
                    item.get("phase"),
                    "",
                )
                wt = _first_present(item.get("wt_pct"), item.get("weight_percent"), item.get("rir_wt_pct"))
                if wt is not None and isinstance(wt, (int, float)):
                    parts.append(f"{label} ({wt:.1f}%)")
                else:
                    parts.append(str(label))
            else:
                parts.append(str(item))
        return "; ".join(part for part in parts if part)
    return str(phases)


def _summary_to_row(summary: dict[str, Any]) -> dict[str, Any]:
    quality = summary.get("fit_quality") if isinstance(summary.get("fit_quality"), dict) else {}
    if not quality and isinstance(summary.get("quality"), dict):
        quality = summary["quality"]
    raw_target_phase = summary.get("target_phase")
    if isinstance(raw_target_phase, dict):
        target = raw_target_phase
        target_name = _first_present(
            target.get("query"),
            target.get("normalized_formula"),
            target.get("phase"),
            target.get("formula"),
        )
    else:
        target = summary.get("target") if isinstance(summary.get("target"), dict) else {}
        target_name = _first_present(
            raw_target_phase,
            target.get("query"),
            target.get("normalized_formula"),
            target.get("phase"),
            target.get("formula"),
        )
    escalation = summary.get("escalation") if isinstance(summary.get("escalation"), dict) else {}

    unexplained = summary.get("unexplained_count")
    if unexplained is None and isinstance(summary.get("unexplained_peaks"), list):
        unexplained = len(summary["unexplained_peaks"])

    row: dict[str, Any] = {
        "task_id": _first_present(summary.get("task_id"), summary.get("wf_id")),
        "external_id": summary.get("external_id"),
        "filename": summary.get("filename"),
        "analysis_mode": summary.get("analysis_mode"),
        "status": summary.get("status"),
        "verdict": summary.get("verdict"),
        "needs_human_review": summary.get("needs_human_review"),
        "adopted": summary.get("adopted"),
        "rwp": _first_present(summary.get("rwp"), quality.get("rwp")),
        "gof": _first_present(summary.get("gof"), quality.get("gof")),
        "explained": _first_present(summary.get("explained"), quality.get("explained")),
        "target_phase": target_name,
        "target_found": _first_present(summary.get("target_found"), target.get("found")),
        "target_wt_pct": _first_present(
            summary.get("target_wt_pct"), target.get("wt_pct"), target.get("weight_percent")
        ),
        "target_esd": _first_present(
            summary.get("target_esd"), target.get("esd"), target.get("weight_esd_percent")
        ),
        "purity_met": _first_present(summary.get("purity_met"), target.get("purity_met")),
        "phases": _format_phases(summary.get("phases")),
        "unexplained_count": unexplained,
        "escalated_to_task_id": _first_present(summary.get("escalated_to_task_id"), escalation.get("task_id")),
        "error": _first_present(summary.get("error"), summary.get("error_summary")),
    }
    return {col: ("" if row[col] is None else row[col]) for col in SUMMARY_CSV_COLUMNS}


def summaries_to_csv(summaries: list[dict[str, Any]]) -> str:
    """Convert a list of task summary dicts into a flat CSV string."""
    buf = io.StringIO()
    writer = csv.DictWriter(buf, fieldnames=SUMMARY_CSV_COLUMNS, lineterminator="\n")
    writer.writeheader()
    for summary in summaries:
        writer.writerow(_summary_to_row(summary))
    return buf.getvalue()


def _bool_str(value: bool) -> str:
    return "true" if value else "false"


def _merge_recipe(recipe: dict[str, Any] | str | Path | None, overrides: dict[str, Any]) -> dict[str, Any]:
    if recipe is None:
        base: dict[str, Any] = {}
    elif isinstance(recipe, (str, Path)):
        base = load_recipe(recipe)
    elif isinstance(recipe, dict):
        base = _validate_recipe(recipe)
    else:
        raise TypeError(f"recipe must be a dict, path string, or Path, got {type(recipe).__name__}.")
    merged = dict(base)
    for key, value in overrides.items():
        if value is not None:
            merged[key] = value
    return merged


def _expand_pattern_item(item: str | Path) -> tuple[list[Path], str | None]:
    raw = str(item)
    path = Path(raw)
    if path.is_dir():
        files = sorted(
            (child for child in path.iterdir() if child.is_file() and child.suffix.lower() in SUPPORTED_PATTERN_EXTS),
            key=lambda p: p.name,
        )
        return files, path.resolve().name
    if path.is_file():
        return [path], None
    if glob.has_magic(raw):
        matched = sorted(Path(m) for m in glob.glob(raw))
        files: list[Path] = []
        for entry in matched:
            if entry.is_dir():
                files.extend(
                    sorted(
                        (
                            child
                            for child in entry.iterdir()
                            if child.is_file() and child.suffix.lower() in SUPPORTED_PATTERN_EXTS
                        ),
                        key=lambda p: p.name,
                    )
                )
            elif entry.is_file():
                files.append(entry)
        return files, None
    raise FileNotFoundError(f"Pattern path not found: {item}")


def _resolve_patterns(patterns: str | Path | Iterable[str | Path]) -> tuple[list[Path], str | None]:
    items = [patterns] if isinstance(patterns, (str, Path)) else list(patterns)
    resolved: list[Path] = []
    seen: set[Path] = set()
    default_series_name: str | None = None
    for idx, item in enumerate(items):
        files, folder_name = _expand_pattern_item(item)
        if idx == 0 and len(items) == 1 and folder_name:
            default_series_name = folder_name
        for file_path in files:
            key = file_path.resolve()
            if key not in seen:
                seen.add(key)
                resolved.append(file_path)
    if not resolved:
        raise FileNotFoundError(f"No supported XRD pattern files found for: {patterns!r}")
    return resolved, default_series_name


def _extract_task_id(payload: dict[str, Any]) -> int:
    task_id = _first_present(payload.get("wf_id"), payload.get("task_id"))
    if task_id is None:
        raise ValueError(f"Server response did not include a task id: {payload!r}")
    return int(task_id)


_LOOPBACK_HOSTS = frozenset({"127.0.0.1", "localhost", "::1"})


def is_loopback_url(url: str) -> bool:
    """Return True when the URL targets the local loopback interface."""
    return (urlparse(url).hostname or "").lower() in _LOOPBACK_HOSTS


def _build_resilient_session(base_url: str) -> requests.Session:
    session = requests.Session()
    is_loopback = is_loopback_url(base_url)
    retry = Retry(
        total=3,
        connect=0 if is_loopback else 3,
        read=2,
        status=3,
        backoff_factor=0.5,
        status_forcelist=(502, 503, 504),
        allowed_methods=frozenset({"GET", "HEAD", "OPTIONS"}),
    )
    adapter = HTTPAdapter(max_retries=retry)
    session.mount("http://", adapter)
    session.mount("https://", adapter)
    if is_loopback:
        session.trust_env = False
    return session


class DaraClient:
    """HTTP client for headless AUTRIX server automation."""

    def __init__(
        self,
        base_url: str | None = None,
        *,
        timeout: float = 60.0,
        session: requests.Session | None = None,
        api_token: str | None = None,
    ) -> None:
        url = (
            base_url
            if base_url is not None
            else os.environ.get("AUTRIX_SERVER_URL") or os.environ.get("DARA_SERVER_URL") or "http://127.0.0.1:8000"
        )
        self.base_url = url.rstrip("/")
        self.timeout = timeout
        self.session = session if session is not None else _build_resilient_session(self.base_url)
        token = (
            api_token
            if api_token is not None
            else os.environ.get("AUTRIX_API_TOKEN") or os.environ.get("DARA_API_TOKEN") or ""
        ).strip()
        if token and hasattr(self.session, "headers"):
            self.session.headers["Authorization"] = f"Bearer {token}"

    def _url(self, path: str) -> str:
        return f"{self.base_url}{path}"

    def health(self) -> dict[str, Any]:
        """Check server health (`GET /api/health`)."""
        resp = self.session.get(self._url("/api/health"), timeout=self.timeout)
        resp.raise_for_status()
        return resp.json()

    def inspect(self, pattern_path: str | Path) -> dict[str, Any]:
        """Inspect a pattern file (`POST /api/pattern/inspect`)."""
        path = Path(pattern_path)
        with path.open("rb") as fh:
            resp = self.session.post(
                self._url("/api/pattern/inspect"),
                files={"pattern_file": (path.name, fh, "application/octet-stream")},
                timeout=self.timeout,
            )
        resp.raise_for_status()
        return resp.json()

    def summary(self, task_id: int) -> dict[str, Any]:
        """Fetch machine-readable task summary (`GET /api/task/{task_id}/summary.json`)."""
        resp = self.session.get(self._url(f"/api/task/{int(task_id)}/summary.json"), timeout=self.timeout)
        resp.raise_for_status()
        return resp.json()

    def by_external_id(self, external_id: str) -> list[dict[str, Any]]:
        """Look up tasks by external identifier (`GET /api/tasks/by-external-id/{external_id}`)."""
        encoded = quote(str(external_id), safe="")
        resp = self.session.get(self._url(f"/api/tasks/by-external-id/{encoded}"), timeout=self.timeout)
        resp.raise_for_status()
        payload = resp.json()
        if isinstance(payload, list):
            return payload
        if isinstance(payload, dict) and isinstance(payload.get("tasks"), list):
            return payload["tasks"]
        return payload

    def profiles(self) -> dict[str, Any]:
        """List available instrument profiles (`GET /api/instrument-profiles`)."""
        resp = self.session.get(self._url("/api/instrument-profiles"), timeout=self.timeout)
        resp.raise_for_status()
        return resp.json()

    def cancel(self, task_id: int) -> dict[str, Any]:
        """Request cancellation of a queued or running task (`POST /api/task/{task_id}/cancel`)."""
        resp = self.session.post(self._url(f"/api/task/{int(task_id)}/cancel"), timeout=self.timeout)
        resp.raise_for_status()
        return resp.json()

    def wait(
        self,
        task_id: int,
        *,
        poll_interval: float = 1.5,
        max_wait: float = 1800.0,
        follow_escalation: bool = False,
        max_consecutive_errors: int = 5,
    ) -> dict[str, Any]:
        """Poll `summary(task_id)` until terminal status, optionally following Rietveld escalation."""
        deadline = time.monotonic() + max_wait
        consecutive_errors = 0
        while True:
            try:
                result = self.summary(task_id)
                consecutive_errors = 0
            except requests.RequestException as exc:
                status_code = getattr(getattr(exc, "response", None), "status_code", None)
                if isinstance(status_code, int) and 400 <= status_code < 500:
                    raise
                consecutive_errors += 1
                remaining = deadline - time.monotonic()
                if consecutive_errors > max_consecutive_errors or remaining <= 0:
                    raise
                time.sleep(min(poll_interval * consecutive_errors, remaining))
                continue
            status = str(result.get("status") or "").upper()
            if status in TERMINAL_STATUSES:
                if follow_escalation and status == "COMPLETED":
                    escalation = result.get("escalation") if isinstance(result.get("escalation"), dict) else {}
                    escalated_id = _first_present(result.get("escalated_to_task_id"), escalation.get("task_id"))
                    if escalated_id is not None and int(escalated_id) != int(task_id):
                        remaining = max(0.0, deadline - time.monotonic())
                        escalated = dict(
                            self.wait(
                                int(escalated_id),
                                poll_interval=poll_interval,
                                max_wait=remaining,
                                follow_escalation=False,
                                max_consecutive_errors=max_consecutive_errors,
                            )
                        )
                        escalated["source_identification_id"] = int(task_id)
                        return escalated
                return result

            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError(
                    f"Task {task_id} did not finish within {max_wait}s (last status: {status or 'UNKNOWN'})."
                )
            time.sleep(min(poll_interval, remaining))

    def identify(
        self,
        pattern_path: str | Path,
        *,
        elements: list[str] | None = None,
        must_elements: list[str] | None = None,
        precursors: list[str] | None = None,
        recipe: dict[str, Any] | str | Path | None = None,
        user: str | None = None,
        sample: str | None = None,
        instrument_profile: str | None = None,
        wavelength: str | float | None = None,
        two_theta_min: float | None = None,
        two_theta_max: float | None = None,
        excluded_ranges: list[list[float]] | None = None,
        target_phase: str | None = None,
        target_purity_pct: float | None = None,
        auto_adopt_high: bool | None = None,
        escalate_to_rietveld: bool | None = None,
        external_id: str | None = None,
        idempotency_key: str | None = None,
        use_cod: bool | None = None,
        use_mp: bool | None = None,
        mp_e_hull_cutoff: float | None = None,
        max_mp_structures: int | None = None,
        confirm_wavelength: bool = False,
        wait: bool = True,
        follow_escalation: bool = False,
        poll_interval: float = 1.0,
        max_wait: float = 600.0,
    ) -> dict[str, Any]:
        """Submit an automatic phase identification task (`POST /api/identification`)."""
        merged = _merge_recipe(
            recipe,
            {
                "elements": elements,
                "must_elements": must_elements,
                "precursors": precursors,
                "user": user,
                "instrument_profile": instrument_profile,
                "wavelength": wavelength,
                "two_theta_min": two_theta_min,
                "two_theta_max": two_theta_max,
                "excluded_ranges": excluded_ranges,
                "target_phase": target_phase,
                "target_purity_pct": target_purity_pct,
                "auto_adopt_high": auto_adopt_high,
                "escalate_to_rietveld": escalate_to_rietveld,
                "use_cod": use_cod,
                "use_mp": use_mp,
                "mp_e_hull_cutoff": mp_e_hull_cutoff,
                "max_mp_structures": max_mp_structures,
            },
        )
        form: dict[str, str] = {
            "automatic": "true",
            "user": str(merged.get("user") or "cli"),
            "elements": json.dumps(list(merged.get("elements") or [])),
            "precursor_formulas": json.dumps(list(merged.get("precursors") or [])),
            "confirm_wavelength": _bool_str(confirm_wavelength),
        }
        if merged.get("must_elements") is not None:
            form["must_elements"] = json.dumps(list(merged["must_elements"]))
        if sample is not None:
            form["sample"] = str(sample)
        if merged.get("instrument_profile") is not None:
            form["instrument_profile"] = str(merged["instrument_profile"])
        if merged.get("wavelength") is not None:
            form["wavelength"] = str(merged["wavelength"])
        if merged.get("two_theta_min") is not None:
            form["two_theta_min"] = str(merged["two_theta_min"])
        if merged.get("two_theta_max") is not None:
            form["two_theta_max"] = str(merged["two_theta_max"])
        if merged.get("excluded_ranges") is not None:
            form["excluded_ranges"] = json.dumps(merged["excluded_ranges"])
        if merged.get("target_phase") is not None:
            form["target_phase"] = str(merged["target_phase"])
        if merged.get("target_purity_pct") is not None:
            form["target_purity_pct"] = str(merged["target_purity_pct"])
        if merged.get("auto_adopt_high") is not None:
            form["auto_adopt_high"] = _bool_str(bool(merged["auto_adopt_high"]))
        if merged.get("escalate_to_rietveld") is not None:
            form["escalate_to_rietveld"] = _bool_str(bool(merged["escalate_to_rietveld"]))
        if external_id is not None:
            form["external_id"] = str(external_id)
        if idempotency_key is not None:
            form["idempotency_key"] = str(idempotency_key)
        for bool_key in ("use_cod", "use_mp"):
            if merged.get(bool_key) is not None:
                form[bool_key] = _bool_str(bool(merged[bool_key]))
        for num_key in ("mp_e_hull_cutoff", "max_mp_structures"):
            if merged.get(num_key) is not None:
                form[num_key] = str(merged[num_key])

        path = Path(pattern_path)
        with path.open("rb") as fh:
            resp = self.session.post(
                self._url("/api/identification"),
                data=form,
                files={"pattern_file": (path.name, fh, "application/octet-stream")},
                timeout=self.timeout,
            )
        resp.raise_for_status()
        submission = resp.json()
        if not wait:
            return submission
        return self.wait(
            _extract_task_id(submission),
            poll_interval=poll_interval,
            max_wait=max_wait,
            follow_escalation=follow_escalation,
        )

    def submit(
        self,
        pattern_path: str | Path,
        *,
        mode: str | None = None,
        elements: list[str] | None = None,
        must_elements: list[str] | None = None,
        precursors: list[str] | None = None,
        recipe: dict[str, Any] | str | Path | None = None,
        user: str | None = None,
        sample: str | None = None,
        instrument_profile: str | None = None,
        wavelength: str | float | None = None,
        two_theta_min: float | None = None,
        two_theta_max: float | None = None,
        excluded_ranges: list[list[float]] | None = None,
        target_phase: str | None = None,
        target_purity_pct: float | None = None,
        auto_adopt_high: bool | None = None,
        external_id: str | None = None,
        idempotency_key: str | None = None,
        temperature: int | float | None = None,
        atmosphere: str | None = None,
        use_cod: bool | None = None,
        use_mp: bool | None = None,
        mp_e_hull_cutoff: float | None = None,
        max_mp_structures: int | None = None,
        candidate_prefilter: bool | None = None,
        screening_timeout_s: float | None = None,
        additional_cifs: Iterable[str | Path] | None = None,
        internal_standard: dict[str, Any] | None = None,
        confirm_wavelength: bool = False,
        wait: bool = True,
        poll_interval: float = 2.0,
        max_wait: float = 1800.0,
    ) -> dict[str, Any]:
        """Submit a Rietveld analysis task (`POST /api/submit`)."""
        merged = _merge_recipe(
            recipe,
            {
                "mode": mode,
                "elements": elements,
                "must_elements": must_elements,
                "precursors": precursors,
                "user": user,
                "instrument_profile": instrument_profile,
                "wavelength": wavelength,
                "two_theta_min": two_theta_min,
                "two_theta_max": two_theta_max,
                "excluded_ranges": excluded_ranges,
                "target_phase": target_phase,
                "target_purity_pct": target_purity_pct,
                "auto_adopt_high": auto_adopt_high,
                "temperature": temperature,
                "atmosphere": atmosphere,
                "use_cod": use_cod,
                "use_mp": use_mp,
                "mp_e_hull_cutoff": mp_e_hull_cutoff,
                "max_mp_structures": max_mp_structures,
                "candidate_prefilter": candidate_prefilter,
                "screening_timeout_s": screening_timeout_s,
            },
        )
        eff_prefilter = (
            DEFAULT_CANDIDATE_PREFILTER
            if merged.get("candidate_prefilter") is None
            else bool(merged["candidate_prefilter"])
        )
        eff_screening_timeout = (
            DEFAULT_SCREENING_TIMEOUT_S
            if merged.get("screening_timeout_s") is None
            else float(merged["screening_timeout_s"])
        )
        form: dict[str, str] = {
            "user": str(merged.get("user") or "cli"),
            "elements": json.dumps(list(merged.get("elements") or [])),
            "must_elements": json.dumps(list(merged.get("must_elements") or [])),
            "precursor_formulas": json.dumps(list(merged.get("precursors") or [])),
            "confirm_wavelength": _bool_str(confirm_wavelength),
            "candidate_prefilter": _bool_str(eff_prefilter),
            "screening_timeout_s": str(eff_screening_timeout),
        }
        if merged.get("mode") is not None:
            form["analysis_mode"] = str(merged["mode"])
        if sample is not None:
            form["sample"] = str(sample)
        if merged.get("instrument_profile") is not None:
            form["instrument_profile"] = str(merged["instrument_profile"])
        if merged.get("wavelength") is not None:
            form["wavelength"] = str(merged["wavelength"])
        if merged.get("two_theta_min") is not None:
            form["two_theta_min"] = str(merged["two_theta_min"])
        if merged.get("two_theta_max") is not None:
            form["two_theta_max"] = str(merged["two_theta_max"])
        if merged.get("excluded_ranges") is not None:
            form["excluded_ranges"] = json.dumps(merged["excluded_ranges"])
        if merged.get("target_phase") is not None:
            form["target_phase"] = str(merged["target_phase"])
        if merged.get("target_purity_pct") is not None:
            form["target_purity_pct"] = str(merged["target_purity_pct"])
        if merged.get("auto_adopt_high") is not None:
            form["auto_adopt_high"] = _bool_str(bool(merged["auto_adopt_high"]))
        if external_id is not None:
            form["external_id"] = str(external_id)
        if idempotency_key is not None:
            form["idempotency_key"] = str(idempotency_key)
        if merged.get("temperature") is not None:
            form["temperature"] = str(merged["temperature"])
        if merged.get("atmosphere") is not None:
            form["atmosphere"] = str(merged["atmosphere"])
        for bool_key in ("use_cod", "use_mp"):
            if merged.get(bool_key) is not None:
                form[bool_key] = _bool_str(bool(merged[bool_key]))
        for num_key in ("mp_e_hull_cutoff", "max_mp_structures"):
            if merged.get(num_key) is not None:
                form[num_key] = str(merged[num_key])
        if internal_standard is not None:
            form["internal_standard"] = json.dumps(internal_standard)

        path = Path(pattern_path)
        cif_paths = [Path(c) for c in (additional_cifs or ())]
        if cif_paths:
            with ExitStack() as stack:
                files: Any = [
                    ("pattern_file", (path.name, stack.enter_context(path.open("rb")), "application/octet-stream"))
                ]
                for cif_path in cif_paths:
                    files.append(
                        (
                            "additional_phases",
                            (cif_path.name, stack.enter_context(cif_path.open("rb")), "application/octet-stream"),
                        )
                    )
                resp = self.session.post(
                    self._url("/api/submit"),
                    data=form,
                    files=files,
                    timeout=self.timeout,
                )
        else:
            with path.open("rb") as fh:
                resp = self.session.post(
                    self._url("/api/submit"),
                    data=form,
                    files={"pattern_file": (path.name, fh, "application/octet-stream")},
                    timeout=self.timeout,
                )
        resp.raise_for_status()
        submission = resp.json()
        if not wait:
            return submission
        return self.wait(_extract_task_id(submission), poll_interval=poll_interval, max_wait=max_wait)

    def batch(
        self,
        patterns: str | Path | Iterable[str | Path],
        *,
        recipe: dict[str, Any] | str | Path | None = None,
        mode: str | None = None,
        elements: list[str] | None = None,
        must_elements: list[str] | None = None,
        precursors: list[str] | None = None,
        sequential: bool | None = None,
        sequential_fallback: bool | None = None,
        series_name: str | None = None,
        per_file_chemistry: bool = False,
        user: str | None = None,
        wait: bool = True,
        follow_escalation: bool = False,
        out_dir: str | Path | None = None,
        export_csv: str | Path | None = None,
        poll_interval: float = 2.0,
        max_wait: float = 3600.0,
        **kwargs: Any,
    ) -> list[dict[str, Any]]:
        """Submit a batch or sequential series of patterns and optionally wait/export results."""
        paths, default_folder_name = _resolve_patterns(patterns)
        merged = _merge_recipe(
            recipe,
            {
                "mode": mode,
                "elements": elements,
                "must_elements": must_elements,
                "precursors": precursors,
                "user": user,
                **{k: v for k, v in kwargs.items() if k in RECIPE_ALLOWED_KEYS and v is not None},
            },
        )
        eff_mode = merged.get("mode")
        eff_sequential = (
            bool(sequential) if sequential is not None else bool(merged.get("sequential", False))
        )
        eff_sequential_fallback = (
            bool(sequential_fallback)
            if sequential_fallback is not None
            else bool(merged.get("sequential_fallback", True))
        )

        deadline = time.monotonic() + max_wait

        if eff_sequential and eff_mode != "identification" and len(paths) >= 2:
            eff_prefilter = (
                DEFAULT_CANDIDATE_PREFILTER
                if merged.get("candidate_prefilter") is None
                else bool(merged["candidate_prefilter"])
            )
            eff_screening_timeout = (
                DEFAULT_SCREENING_TIMEOUT_S
                if merged.get("screening_timeout_s") is None
                else float(merged["screening_timeout_s"])
            )
            form: dict[str, str] = {
                "user": str(merged.get("user") or "cli"),
                "series_name": str(series_name or default_folder_name or "batch"),
                "sequential": "true",
                "sequential_fallback": _bool_str(eff_sequential_fallback),
                "grouped": "true",
                "elements": json.dumps(list(merged.get("elements") or [])),
                "must_elements": json.dumps(list(merged.get("must_elements") or [])),
                "precursor_formulas": json.dumps(list(merged.get("precursors") or [])),
                "confirm_wavelength": _bool_str(bool(kwargs.get("confirm_wavelength", False))),
                "candidate_prefilter": _bool_str(eff_prefilter),
                "screening_timeout_s": str(eff_screening_timeout),
            }
            if eff_mode is not None:
                form["analysis_mode"] = str(eff_mode)
            elif per_file_chemistry:
                form["analysis_mode"] = "elemental"
            for str_key in ("instrument_profile", "wavelength", "target_phase", "atmosphere"):
                if merged.get(str_key) is not None:
                    form[str_key] = str(merged[str_key])
            for num_key in (
                "two_theta_min",
                "two_theta_max",
                "target_purity_pct",
                "temperature",
                "mp_e_hull_cutoff",
                "max_mp_structures",
            ):
                if merged.get(num_key) is not None:
                    form[num_key] = str(merged[num_key])
            if merged.get("excluded_ranges") is not None:
                form["excluded_ranges"] = json.dumps(merged["excluded_ranges"])
            for bool_key in ("auto_adopt_high", "use_cod", "use_mp"):
                if merged.get(bool_key) is not None:
                    form[bool_key] = _bool_str(bool(merged[bool_key]))
            if per_file_chemistry:
                form["per_file_chemistry"] = "true"
            if kwargs.get("external_id") is not None:
                form["external_id"] = str(kwargs["external_id"])

            with ExitStack() as stack:
                files = [
                    ("pattern_files", (p.name, stack.enter_context(p.open("rb")), "application/octet-stream"))
                    for p in paths
                ]
                resp = self.session.post(
                    self._url("/api/submit-series"),
                    data=form,
                    files=files,
                    timeout=self.timeout,
                )
            resp.raise_for_status()
            series_resp = resp.json()
            task_ids = [int(tid) for tid in (series_resp.get("task_ids") or [])]
            if not wait:
                if not task_ids:
                    return [series_resp]
                return [
                    {
                        "wf_id": tid,
                        "task_id": tid,
                        "series_id": series_resp.get("series_id"),
                        "sequential": True,
                    }
                    for tid in task_ids
                ]
            results: list[dict[str, Any]] = []
            for tid in task_ids:
                remaining = max(0.0, deadline - time.monotonic())
                results.append(
                    self.wait(
                        tid,
                        poll_interval=poll_interval,
                        max_wait=remaining,
                        follow_escalation=follow_escalation,
                    )
                )
            item_paths: list[Path | None] = [
                paths[i] if i < len(paths) else None for i in range(len(results))
            ]
        else:
            submissions: list[tuple[Path, dict[str, Any]]] = []
            ident_extra_keys = {
                "sample",
                "instrument_profile",
                "wavelength",
                "two_theta_min",
                "two_theta_max",
                "excluded_ranges",
                "target_phase",
                "target_purity_pct",
                "auto_adopt_high",
                "escalate_to_rietveld",
                "external_id",
                "idempotency_key",
                "use_cod",
                "use_mp",
                "mp_e_hull_cutoff",
                "max_mp_structures",
                "confirm_wavelength",
            }
            submit_extra_keys = {
                "sample",
                "instrument_profile",
                "wavelength",
                "two_theta_min",
                "two_theta_max",
                "excluded_ranges",
                "target_phase",
                "target_purity_pct",
                "auto_adopt_high",
                "external_id",
                "idempotency_key",
                "temperature",
                "atmosphere",
                "use_cod",
                "use_mp",
                "mp_e_hull_cutoff",
                "max_mp_structures",
                "candidate_prefilter",
                "screening_timeout_s",
                "additional_cifs",
                "internal_standard",
                "confirm_wavelength",
            }
            base_idem = kwargs.get("idempotency_key")
            for idx, pattern_path in enumerate(paths):
                per_recipe = dict(merged)
                if per_file_chemistry:
                    from dara.filename_chemistry import suggest_filename_chemistry

                    chem = suggest_filename_chemistry(pattern_path.name)
                    if chem.get("elements"):
                        per_recipe["elements"] = list(chem["elements"])
                        per_recipe["precursors"] = list(chem.get("formulas") or [])
                if eff_mode == "identification":
                    extra = {k: v for k, v in kwargs.items() if k in ident_extra_keys}
                    if base_idem and len(paths) > 1:
                        extra["idempotency_key"] = f"{base_idem}:{idx + 1}:{pattern_path.name}"
                    sub = self.identify(
                        pattern_path,
                        recipe=per_recipe,
                        wait=False,
                        **extra,
                    )
                else:
                    extra = {k: v for k, v in kwargs.items() if k in submit_extra_keys}
                    if base_idem and len(paths) > 1:
                        extra["idempotency_key"] = f"{base_idem}:{idx + 1}:{pattern_path.name}"
                    sub = self.submit(
                        pattern_path,
                        recipe=per_recipe,
                        mode=eff_mode,
                        wait=False,
                        **extra,
                    )
                submissions.append((pattern_path, sub))

            if not wait:
                return [sub for _, sub in submissions]

            results = []
            item_paths = []
            for pattern_path, sub in submissions:
                remaining = max(0.0, deadline - time.monotonic())
                results.append(
                    self.wait(
                        _extract_task_id(sub),
                        poll_interval=poll_interval,
                        max_wait=remaining,
                        follow_escalation=follow_escalation,
                    )
                )
                item_paths.append(pattern_path)

        if out_dir is not None:
            out_path = Path(out_dir)
            out_path.mkdir(parents=True, exist_ok=True)
            for idx, (summary, fallback_path) in enumerate(zip(results, item_paths)):
                filename = summary.get("filename")
                if filename:
                    stem = Path(str(filename)).stem
                elif fallback_path is not None:
                    stem = fallback_path.stem
                else:
                    stem = f"task_{summary.get('task_id', idx)}"
                (out_path / f"{stem}.summary.json").write_text(
                    json.dumps(summary, indent=2),
                    encoding="utf-8",
                )

        if export_csv is not None:
            csv_path = Path(export_csv)
            csv_path.parent.mkdir(parents=True, exist_ok=True)
            csv_path.write_text(summaries_to_csv(results), encoding="utf-8")

        return results
