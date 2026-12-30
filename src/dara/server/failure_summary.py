"""Turn stored job tracebacks into short, actionable explanations."""

from __future__ import annotations

import re

_RULES: list[tuple[str, re.Pattern, str, str]] = [
    (
        "interrupted",
        re.compile(
            r"Job process exited without a completed result|"
            r"Unexpected shutdown of the worker process|"
            r"KeyboardInterrupt",
            re.I,
        ),
        "Analysis interrupted",
        "Server stopped or worker crashed. Rerun task; completed checkpoints retained.",
    ),
    (
        "no_peaks",
        re.compile(r"No peaks are detected in the pattern", re.I),
        "No diffraction peaks detected",
        "Verify 2θ/intensity columns and analysis range.",
    ),
    (
        "no_candidates",
        re.compile(r"No reference (CIFs were|structure was) found", re.I),
        "No candidate structures found",
        "Verify element list, enable COD/MP, or upload reference CIFs.",
    ),
    (
        # identification_router.NO_SUGGESTION: an automatic Search-match found nothing to save.
        "no_suggestion",
        re.compile(r"search-match suggests no phase", re.I),
        "Search-match found no phase",
        "No candidate accounts for pattern intensity. Verify elements/databases or select phases in Search-match.",
    ),
    (
        "final_refinement_failed",
        re.compile(r"Final refinement failed for every candidate", re.I),
        "Final refinement failed for all candidates",
        "Reduce or change reference phases, verify instrument profile/wavelength, or adjust refinement controls.",
    ),
    (
        "mp_key",
        re.compile(
            r"MP_API_KEY is not set|"
            r"(MPRest|Materials Project).{0,200}(401|403|api key|unauthori[sz]ed)",
            re.I | re.S,
        ),
        "Materials Project API key missing or rejected",
        "",  # filled per install from mp_router.key_hint() in summarize_failure
    ),
    (
        "bgmn_exit",
        re.compile(r"Error in BGMN refinement.*?exit code is (-?\d+)", re.I | re.S),
        "Refinement failed (exit code {0})",
        "Check CIF validity, instrument profile, and wavelength.",
    ),
    (
        # Peak detection (EFLECH) has its own fixed limit; the screening time limit does not apply to it.
        "eflech_timeout",
        re.compile(
            r"^.*eflech.*timed out after.*$|^.*TimeoutExpired.*eflech.*$",
            re.I | re.M,
        ),
        "Peak detection timed out",
        "Peak detection exceeded its fixed time limit (independent of the screening limit). "
        "Narrow 2θ range or exclude noisy regions.",
    ),
    (
        "timeout",
        re.compile(r"TimeoutExpired|timed out after", re.I),
        "Calculation step timed out",
        "Narrow 2θ range or reduce candidate count and rerun.",
    ),
    (
        "network",
        re.compile(
            r"ConnectionError|Max retries exceeded|NameResolutionError|"
            r"getaddrinfo failed|URLError|SSLError|ReadTimeout|HTTPSConnectionPool",
            re.I,
        ),
        "Database network error",
        "Verify network/proxy access to COD/Materials Project, or use uploaded CIFs.",
    ),
    (
        # Texts of ray.exceptions (OutOfMemoryError, ObjectStoreFullError, WorkerCrashedError,
        # NodeDiedError); before "memory", which "OutOfMemoryError" would match.
        "ray_memory",
        re.compile(
            r"OutOfMemoryError|ObjectStoreFullError|object store is full|WorkerCrashedError|"
            r"The worker died unexpectedly|NodeDiedError",
            re.I,
        ),
        "Parallel workers out of memory",
        "Transient memory exhaustion; close other applications and retry.",
    ),
    (
        "ray",
        re.compile(
            r"RaySystemError|GCS server|Failed to start the dashboard|"
            r"Failed to start the raylet|ray\.init(?:\(\))? (?:failed|timed out)|"
            r"Could not (?:start|connect to) (?:the )?(?:Ray|GCS)|"
            # ray/_private/node.py: a busy computer delays the worker start-up
            r"node timed out during startup|raylet failed to startup|GCS has become overloaded",
            re.I,
        ),
        "Parallel worker (Ray) startup failed",
        "Close other AUTRIX instances or check firewall/antivirus local port rules.",
    ),
    (
        "memory",
        re.compile(r"MemoryError|Unable to allocate", re.I),
        "Out of memory",
        "Close other applications, reduce candidate count, and rerun.",
    ),
]

# Failures that a retry with the same settings usually clears (no input or setting is at fault).
TEMPORARY_CODES = frozenset({"interrupted", "ray", "ray_memory"})
# Directory part of an absolute path ("C:/Users/.../eflech" -> "eflech"): paths stay in the traceback.
_DIRECTORY = re.compile(r"(?<![\w.])(?:[A-Za-z]:|/)[^'\"\s,\]]*[\\/]")

_LAST_LINE = re.compile(r"^(?:[\w.]+\.)?([A-Za-z_]\w*(?:Error|Exception|Interrupt|Exit|Warning)?)\s*:")


_EXCEPTION_LINE = re.compile(r"^\s*[\w.]+(?:Error|Exception|Interrupt)\b")


def _last_line(text: str) -> str:
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if not lines:
        return ""
    # Multi-line exceptions (e.g. pydantic ValidationError) end with a link line;
    # the last exception-looking line is the useful one.
    for line in reversed(lines):
        if _EXCEPTION_LINE.match(line):
            return line
    return lines[-1]


REMEDY_LABELS = {
    "timeout": "Retry with longer time limits",
    "mp_key": "Retry without Materials Project",
    "network": "Retry without Materials Project",
    "memory": "Retry with fewer MP structures and the candidate pre-filter",
    "no_candidates": "Retry with COD enabled and more MP structures",
    "final_refinement_failed": "Retry with lattice refinement limited to 3 %",
}


def _number(value, default):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return default
    return number if number == number and number > 0 else default


def remedy_changes(code: str, settings: dict) -> dict | None:
    """New values for the ``_rerun_settings()["settings"]`` keys, or ``None`` if no remedy applies.

    Pure: ``settings`` is not modified. ``settings["_additional_cif_count"]`` (optional) is the
    number of uploaded reference CIFs that the rerun keeps.
    """
    if code not in REMEDY_LABELS or not isinstance(settings, dict):
        return None
    use_mp = bool(settings.get("use_mp"))
    use_cod = bool(settings.get("use_cod"))
    if code == "timeout":
        changes: dict = {
            "screening_timeout_s": min(
                7200, 2 * _number(settings.get("screening_timeout_s"), 1200)
            ),
        }
        minutes = _number(settings.get("max_analysis_minutes"), None)
        if minutes is not None:
            changes["max_analysis_minutes"] = min(1440, 1.5 * minutes)
        return changes
    if code in {"mp_key", "network"}:
        if settings.get("analysis_mode") == "reaction" or not use_mp:
            return None
        changes = {"use_mp": False}
        if not use_cod and not int(settings.get("_additional_cif_count") or 0):
            changes["use_cod"] = True
        return changes
    if code == "memory":
        changes = {"candidate_prefilter": True}
        if use_mp:
            current = int(_number(settings.get("max_mp_structures"), 100))
            changes["max_mp_structures"] = min(50, current)
        return changes
    if code == "no_candidates":
        changes = {"use_cod": True}
        if use_mp:
            current = int(_number(settings.get("max_mp_structures"), 100))
            changes["max_mp_structures"] = max(300, current)
        return changes
    return {"refinement_controls": {"lattice": "refine", "lattice_percent": 3}}


# Limits enforced by ``build_submission_job``; a remedy never asks for more than it accepts.
SCREENING_TIMEOUT_RANGE_S = (60.0, 1200.0)
ANALYSIS_MINUTES_RANGE = (5.0, 720.0)
LEGACY_SCREENING_TIMEOUT_S = 1200.0  # what ``screening_timeout_s=None`` means (see dara.jobs)


def _clamp(changes: dict) -> dict:
    out = dict(changes)
    if "screening_timeout_s" in out:
        lo, hi = SCREENING_TIMEOUT_RANGE_S
        out["screening_timeout_s"] = float(min(hi, max(lo, out["screening_timeout_s"])))
    if "max_analysis_minutes" in out:
        lo, hi = ANALYSIS_MINUTES_RANGE
        out["max_analysis_minutes"] = float(min(hi, max(lo, out["max_analysis_minutes"])))
    return out


def _effective(key: str, value):
    """Value a setting has in effect: ``None`` timeout = legacy 1200 s, ``None`` minutes = no limit."""
    if key == "screening_timeout_s":
        return LEGACY_SCREENING_TIMEOUT_S if value is None else float(value)
    if key == "max_analysis_minutes":
        return None if value is None else float(value)
    return value


def effective_changes(code: str | None, settings: dict | None) -> dict | None:
    """The :func:`remedy_changes` a retry applies: clamped to what a submission accepts, without
    the ones that equal the saved setting (they would not alter the run); ``None`` if none is left."""
    changes = remedy_changes(code, settings) if code and isinstance(settings, dict) else None
    if not changes:
        return None
    changes = {
        key: value for key, value in _clamp(changes).items()
        if _effective(key, settings.get(key)) != _effective(key, value)
    }
    return changes or None


def summarize_failure(error_text: str | None, settings: dict | None = None) -> dict | None:
    """Return ``{"code", "title", "hint", "detail", "remedy", "temporary"}`` or ``None`` for empty input.

    ``remedy`` is ``{"label"}`` only when ``settings`` (the task's saved settings as a retry reruns
    them, ``retry_router.remedy_settings``) are given and :func:`effective_changes` finds a change
    for them; else ``None``. ``temporary``: a retry with the same settings
    (``POST /api/task/{id}/retry``) usually works. ``detail`` is the last error line without
    directories (the full text is the traceback).
    """
    if not error_text or not str(error_text).strip():
        return None
    text = str(error_text)
    last = _last_line(text)
    detail = _DIRECTORY.sub("", last)[:300]
    for code, pattern, title, hint in _RULES:
        match = pattern.search(text)
        if match:
            if "{0}" in title:
                title = title.format(match.group(1))
            if code == "mp_key":
                from dara.server.mp_router import key_hint

                hint = f"{key_hint()} Or rerun without Materials Project, using COD or reference CIFs."
            temporary = code in TEMPORARY_CODES
            remedy = {"label": REMEDY_LABELS[code]} if effective_changes(code, settings) else None
            return {
                "code": code, "title": title, "hint": hint, "detail": detail,
                "remedy": remedy, "temporary": temporary,
            }
    # The exception type stays in `detail`; the title is read in the Results list.
    title = "Analysis stopped by an unexpected error" if _LAST_LINE.match(last) else "Analysis failed"
    return {
        "code": "unknown",
        "title": title,
        "hint": "See technical details below.",
        "detail": detail,
        "remedy": None,
        "temporary": False,
    }
