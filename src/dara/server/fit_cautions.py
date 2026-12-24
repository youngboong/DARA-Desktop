"""Non-prescriptive automated cautions shown next to refinement statistics.

These are review flags, not verdicts: each message states a measurable property
of the fit and what it may imply, never that a result is right or wrong.
"""

from __future__ import annotations

import logging
import re
import tempfile
import threading
from collections import Counter, OrderedDict
from html import unescape
from pathlib import Path

from dara.cif_names import cif_stem

logger = logging.getLogger("dara.server.fit_cautions")

POOR_GOF = 3.0
POOR_RWP = 25.0
MIN_WEIGHT_PERCENT = 1.0
LOW_DURBIN_WATSON = 1.0
LATTICE_BOUND_FRACTION = 0.9


def _display_name(name: str) -> str:
    try:
        from dara.plot import phase_display_name

        return unescape(re.sub(r"<[^>]+>", "", phase_display_name(name)))
    except Exception:
        return str(name)


def record_label(name) -> str | None:
    """Database record of a reference as the phase list names it (``COD 9012051``,
    ``MP mp-28226``, ``ICSD 51688``), or ``None``."""
    from dara.structure_quality import reference_provenance

    info = reference_provenance(str(name))
    source, number = info.get("source"), info.get("database_id")
    if not number or source not in {"cod", "mp", "icsd"}:
        return None
    return f"{'MP' if source == 'mp' else source.upper()} {number}"


def entry_labels(names) -> dict[str, str]:
    """``{name: label}`` for text: :func:`_display_name`, plus the database record for entries
    that would read the same (same formula and space group): ``MnCr2O4, Fd-3m, MP mp-28226``."""
    labels = {name: _display_name(name) for name in dict.fromkeys(names or [])}
    shared = Counter(labels.values())
    out = {}
    for name, label in labels.items():
        record = record_label(name) if shared[label] > 1 else None
        if record:
            out[name] = f"{label[:-1]}, {record})" if label.endswith(")") else f"{label} ({record})"
        else:
            out[name] = label
    return out


def _number(value) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number == number and number not in (float("inf"), float("-inf")) else None


def _caution(code: str, level: str, message: str, phase: str | None = None) -> dict:
    return {"code": code, "level": level, "message": message, "phase": phase}


# A refined lattice parameter whose e.s.d. exceeds this fraction of its value is not determined:
# the normal matrix was (near) singular. BGMN then prints the value rounded to the e.s.d.'s
# precision (task 118 Le Bail, 2026-11-24: "A=0.8+-4.1" for a cell refined in 0.819-0.852 nm),
# so the printed number may even lie outside the refinement window.
UNDETERMINED_LATTICE_ESD = 0.01


def undetermined_lattice(phase_details) -> dict[str, list[str]]:
    """``{phase: [parameter, ...]}`` of refined lattice parameters that the data did not determine."""
    out: dict[str, list[str]] = {}
    for phase, details in (phase_details or {}).items():
        for key, item in ((details or {}).get("lattice_parameters") or {}).items():
            value, esd = _number((item or {}).get("value")), _number((item or {}).get("esd"))
            if value and esd is not None and esd > UNDETERMINED_LATTICE_ESD * abs(value):
                out.setdefault(phase, []).append(str(key))
    return out


def lattice_cautions(cautions, phase_details) -> list[dict]:
    """``cautions`` with ``lattice_undetermined`` warnings added for undetermined cells, and their
    ``lattice_at_bound`` warnings dropped (those compared the rounded printed value)."""
    undetermined = undetermined_lattice(phase_details)
    kept = [
        item for item in cautions or []
        if not (isinstance(item, dict) and item.get("code") == "lattice_at_bound" and item.get("phase") in undetermined)
    ]
    have = {item.get("phase") for item in kept if isinstance(item, dict) and item.get("code") == "lattice_undetermined"}
    for phase, parameters in undetermined.items():
        if phase in have:
            continue
        kept.append(_caution(
            "lattice_undetermined",
            "warning",
            f"{_display_name(phase)}: undetermined lattice ({', '.join(parameters)}, "
            "e.s.d. > 1 %; singular refinement). Fit not adoptable.",
            phase,
        ))
    return kept


def le_bail_names(phase_details) -> list[str]:
    """Phases of ``phase_details`` fitted by Le Bail (``le_bail: true``, no amount)."""
    return [name for name, details in (phase_details or {}).items() if (details or {}).get("le_bail")]


def fit_cautions(
    fit_quality: dict,
    phase_details: dict,
    diagnostics: dict | None,
    *,
    counts_like: bool | None = None,
    lattice_flags: list[dict] | None = None,
    phase_confidence: dict | None = None,
) -> list[dict]:
    """Return advisory cautions for one refinement, in a fixed order.

    ``phase_confidence`` is ``confidence["phases"]`` (optional): it adds the
    ``weight_uncertain`` and ``duplicate_phase`` cautions.
    """
    fit_quality = fit_quality or {}
    phase_details = phase_details or {}
    cautions: list[dict] = []
    gof = _number(fit_quality.get("gof"))
    rwp = _number(fit_quality.get("rwp"))
    labels = entry_labels([*phase_details, *(phase_confidence or {})])

    def label(phase):
        return labels.get(phase) or _display_name(phase)

    reasons = []
    if gof is not None and gof < 1.0:
        reasons.append(
            f"Rwp < Rexp (GOF {gof:.2f} < 1); overestimated Rexp or over-parameterized model."
        )
    if counts_like is False:
        reasons.append(
            "Non-count intensity scale; Rexp and GOF require raw counts."
        )
    if reasons:
        cautions.append(_caution("rexp_unreliable", "info", " ".join(reasons)))

    if (gof is not None and gof > POOR_GOF) or (rwp is not None and rwp > POOR_RWP):
        rwp_text = f"{rwp:.2f} %" if rwp is not None else "n/a"
        gof_text = f"{gof:.2f}" if gof is not None else "n/a"
        cautions.append(
            _caution(
                "poor_fit",
                "warning",
                f"High residuals (Rwp {rwp_text}, GOF {gof_text}); inspect difference curve.",
            )
        )

    for phase, details in phase_details.items():
        details = details or {}
        weight = _number(details.get("weight_percent"))
        esd = _number(details.get("weight_esd_percent"))
        if weight is None:
            continue
        esd_text = f" (± {esd:.2f})" if esd is not None else ""
        if esd is not None and weight < 2 * esd:
            cautions.append(
                _caution(
                    "insignificant_phase",
                    "warning",
                    f"{label(phase)}: {weight:.2f} wt%{esd_text}, < 2σ; "
                    "phase presence unconfirmed.",
                    phase,
                )
            )
        elif weight < MIN_WEIGHT_PERCENT:
            cautions.append(
                _caution(
                    "insignificant_phase",
                    "warning",
                    f"{label(phase)}: {weight:.2f} wt%{esd_text}, "
                    "< 1 wt% detection limit.",
                    phase,
                )
            )

    le_bail = le_bail_names(phase_details)
    if le_bail:
        cautions.append(
            _caution(
                "weights_relative",
                "info",
                f"Relative wt% only (excludes Le Bail phase(s): "
                f"{', '.join(label(name) for name in le_bail)}).",
            )
        )

    for phase, details in phase_details.items():
        status = (details or {}).get("refinement_status")
        if isinstance(status, dict) and status.get("level") == "failed":
            # the undefined refinement variables (engine names) are in the phase's refinement status
            cautions.append(
                _caution(
                    "refinement_failed",
                    "warning",
                    f"{label(phase)}: refinement failed; weight fraction unreliable.",
                    phase,
                )
            )
    for phase, assessed in (phase_confidence or {}).items():
        if not isinstance(assessed, dict):
            continue
        sibling = (assessed.get("evidence") or {}).get("sibling")
        if sibling and sibling.get("kind") in ("duplicate", "near_duplicate"):
            cautions.append(
                _caution(
                    "duplicate_phase", "warning",
                    f"{label(phase)}: {sibling.get('message')}", phase,
                )
            )
        elif assessed.get("weight_flag") == "uncertain":
            cautions.append(
                _caution(
                    "weight_uncertain",
                    "warning",
                    f"{label(phase)}: weight fraction uncertain "
                    "(ambiguous identification or fixed lattice).",
                    phase,
                )
            )

    by_phase: dict[str, list[str]] = {}
    for flag in lattice_flags or []:
        if isinstance(flag, dict) and flag.get("phase") and flag.get("parameter"):
            by_phase.setdefault(flag["phase"], []).append(str(flag["parameter"]))
    for phase, parameters in by_phase.items():
        cautions.append(
            _caution(
                "lattice_at_bound",
                "warning",
                f"{label(phase)}: lattice parameter {', '.join(parameters)} within 10 % "
                "of refinement bound; verify reference structure.",
                phase,
            )
        )

    durbin_watson = _number(fit_quality.get("durbin_watson"))
    if durbin_watson is not None and durbin_watson < LOW_DURBIN_WATSON:
        cautions.append(
            _caution(
                "correlated_residuals",
                "info",
                f"Durbin–Watson {durbin_watson:.2f} < 1 (correlated residuals); "
                "e.s.d. values underestimated.",
            )
        )

    classes = (diagnostics or {}).get("counts_by_class")
    if isinstance(classes, dict):
        cautions.extend(_classified_missing_cautions(diagnostics, classes))
        return lattice_cautions(cautions, phase_details)
    missing = _number(((diagnostics or {}).get("counts") or {}).get("missing"))
    if missing is not None and missing >= 1:
        cautions.append(
            _caution(
                "missing_peaks_remain",
                "warning" if missing >= 3 else "info",
                f"{int(missing)} observed peak(s) unexplained.",
            )
        )
    return lattice_cautions(cautions, phase_details)


def _largest_percent(diagnostics: dict, cls: str) -> float:
    values = [
        _number(entry.get("rel_height")) or 0.0
        for entry in diagnostics.get("missing_classified") or []
        if isinstance(entry, dict) and entry.get("class") == cls
    ]
    return 100.0 * max(values) if values else 0.0


def _classified_missing_cautions(diagnostics: dict, classes: dict) -> list[dict]:
    """Cautions for unexplained peaks classified by height and signal-to-noise ratio."""
    from dara.server.confidence import trace_hint_sentence

    out: list[dict] = []
    significant = _count(classes.get("significant"))
    minor = _count(classes.get("minor"))
    instrument = _count(classes.get("instrument"))
    if significant >= 1:
        out.append(
            _caution(
                "missing_peaks_remain",
                "warning" if significant >= 3 else "info",
                f"{significant} significant unexplained peak(s) "
                f"(largest {_largest_percent(diagnostics, 'significant'):.1f} % of the strongest peak).",
            )
        )
    if minor >= 1:
        out.append(
            _caution(
                "minor_unexplained_peaks",
                "info",
                f"{minor} minor unexplained peak(s) "
                f"(largest {_largest_percent(diagnostics, 'minor'):.1f} % of the strongest peak); "
                "excluded from verdict."
                + trace_hint_sentence(
                    diagnostics.get("trace_hints"),
                    [
                        e.get("two_theta")
                        for e in diagnostics.get("missing_classified") or []
                        if isinstance(e, dict) and e.get("class") == "minor"
                        and e.get("two_theta") is not None
                    ],
                ),
            )
        )
    if instrument >= 1:
        from dara.server.peak_significance import instrument_line_phrase

        anode = ((diagnostics.get("missing_significance") or {}).get("anode")) or None
        label = instrument_line_phrase(
            [
                e for e in diagnostics.get("missing_classified") or []
                if isinstance(e, dict) and e.get("class") == "instrument"
            ],
            anode,
        )
        out.append(
            _caution(
                "instrument_lines",
                "info",
                f"{instrument} weak peak(s) match {label} lines of strong reflections "
                "(not counted as unexplained).",
            )
        )
    return out


def displacement_caution(displacement: dict | None) -> dict | None:
    """Caution for a large refined specimen displacement (``None`` when unremarkable)."""
    if not isinstance(displacement, dict):
        return None
    if displacement.get("level") not in {"warning", "severe"}:
        return None
    return _caution(
        "sample_displacement", "warning", str(displacement.get("message") or ""), None
    )


def broad_background_caution(info: dict | None) -> dict | None:
    """Information about a broad background hump (``None`` when not detected)."""
    if not isinstance(info, dict) or not info.get("detected"):
        return None
    width = _number(info.get("width_deg"))
    if width is None:
        return None
    return _caution(
        "broad_background",
        "info",
        f"Broad background hump (~{width:.0f}° wide); wt% normalized to crystalline phases only "
        "(amorphous content unquantified).",
        None,
    )


def _count(value) -> int:
    number = _number(value)
    return int(number) if number is not None else 0


def search_cautions(candidate_summary: dict | None, search_summary: dict | None) -> list[dict]:
    """Cautions about how complete the candidate search was (empty for older documents).

    Describes the whole run (screening time-outs, an analysis stopped at its time limit,
    candidates skipped by the pre-filter), so it applies to the final result only.
    """
    candidate_summary = candidate_summary if isinstance(candidate_summary, dict) else {}
    search_summary = search_summary if isinstance(search_summary, dict) else {}
    cautions: list[dict] = []

    unavailable = candidate_summary.get("cod_unavailable")
    if isinstance(unavailable, (list, tuple)) and unavailable:
        count = len(unavailable)
        cautions.append(
            _caution(
                "references_unavailable",
                "warning",
                f"{count} COD reference{'s' if count != 1 else ''} failed to download "
                f"and {'were' if count != 1 else 'was'} skipped.",
            )
        )

    offline = candidate_summary.get("mp_offline_cache")
    if isinstance(offline, int) and offline > 0:
        cautions.append(
            _caution(
                "mp_offline_cache",
                "warning",
                f"Materials Project unreachable; used {offline} cached structure"
                f"{'s' if offline != 1 else ''} only.",
            )
        )

    screening = candidate_summary.get("screening")
    screening = screening if isinstance(screening, dict) else {}
    timed_out = [
        item for item in screening.get("timed_out_candidates") or [] if isinstance(item, dict)
    ]
    if timed_out:
        names = ", ".join(
            _display_name(Path(str(item.get("file", ""))).stem) for item in timed_out[:5]
        )
        if len(timed_out) > 5:
            names += ", …"
        cautions.append(
            _caution(
                "screening_timed_out",
                "warning",
                f"{len(timed_out)} reference structure(s) exceeded screening timeout "
                f"and were skipped: {names}. Use Known-phase refinement if expected.",
            )
        )

    if search_summary.get("stopped_early"):
        budget = _number(search_summary.get("runtime_budget_s"))
        limit = f" ({budget / 60:g} min)" if budget is not None else ""
        stage = search_summary.get("stopped_at_stage")
        if stage == "screening":
            missing = _count(search_summary.get("screening_not_screened")) or _count(
                screening.get("not_screened_deadline")
            )
            where = "reference screening" + (f" ({missing} references not screened)" if missing else "")
        elif stage == "search":
            where = "the phase-combination search"
        elif stage == "final_refinement":
            skipped = _count(search_summary.get("final_refinement_skipped"))
            where = "final refinement" + (f" ({skipped} candidates not refined)" if skipped else "")
        else:
            where = "the search"
        cautions.append(
            _caution(
                "search_incomplete",
                "warning",
                f"Stopped at time limit{limit} during {where}; best result found so far (incomplete).",
            )
        )

    prefilter = candidate_summary.get("prefilter")
    prefilter = prefilter if isinstance(prefilter, dict) else {}
    excluded = _count(prefilter.get("excluded"))
    if prefilter.get("applied") and excluded > 0:
        cautions.append(
            _caution(
                "prefilter_applied",
                "info",
                f"{excluded} of {_count(prefilter.get('before'))} candidate references skipped "
                "by pre-filter (strongest calculated peaks absent).",
            )
        )
    return cautions


# ---------------------------------------------------------------------------
# lattice_at_bound (best effort; never raises)
# ---------------------------------------------------------------------------

_PARAM_PATTERN = re.compile(
    r"PARAM=(A|B|C|ALPHA|BETA|GAMMA)=(-?\d+(?:\.\d+)?)_(-?\d+(?:\.\d+)?)\^(-?\d+(?:\.\d+)?)",
    re.I,
)
_LATTICE_FLAG_CACHE: OrderedDict[str, list[dict]] = OrderedDict()
_LATTICE_FLAG_CACHE_SIZE = 32
# Reached from request handlers (event loop) and version summaries (worker threads).
_LATTICE_FLAG_LOCK = threading.Lock()


def _cif_keys(cif) -> set[str]:
    keys = set()
    for attr in ("filename", "name"):
        try:
            value = getattr(cif, attr, None)
        except Exception:
            value = None
        if value:
            keys.add(cif_stem(value) if attr == "filename" else str(value))
    return keys


def lattice_range_resolver(
    global_range, additional_cifs=None, additional_params=None, overrides=None, *, mp_window=None
):
    """Return ``f(cif) -> lattice_range`` mirroring how ``do_refinement`` merges settings.

    Precedence (lowest to highest), as in ``dara.refine.do_refinement``: the global
    final-refinement parameters, then per-phase parameters (``additional_cif_params``
    for user-supplied CIFs), then explicit ``final_refinement_overrides``.
    """
    extra_keys: set[str] = set()
    for cif in additional_cifs or []:
        extra_keys |= _cif_keys(cif)
    extra = additional_params if isinstance(additional_params, dict) else {}
    forced = overrides if isinstance(overrides, dict) else {}

    window = None
    if isinstance(mp_window, (list, tuple)) and len(mp_window) == 2:
        try:
            from dara.structure_quality import effective_lattice_range

            window = tuple(mp_window)
        except ImportError:  # W1 module not installed: keep the plain logic
            effective_lattice_range = None
    if window is not None:
        additional_names = set(extra_keys)

        def resolve(cif):
            filename = getattr(cif, "filename", None)
            keys = sorted(_cif_keys(cif))
            name = cif_stem(filename) if filename else (keys[0] if keys else "")
            try:
                return effective_lattice_range(
                    name, global_range,
                    additional_cif_names=additional_names,
                    additional_params=extra,
                    overrides=forced,
                    mp_window=window,
                )
            except Exception:
                logger.debug("effective_lattice_range failed", exc_info=True)
                value = global_range
                if extra_keys & _cif_keys(cif) and "lattice_range" in extra:
                    value = extra["lattice_range"]
                if "lattice_range" in forced:
                    value = forced["lattice_range"]
                return value

        return resolve

    def resolve(cif):
        value = global_range
        if extra_keys & _cif_keys(cif) and "lattice_range" in extra:
            value = extra["lattice_range"]
        if "lattice_range" in forced:
            value = forced["lattice_range"]
        return value

    return resolve


def lattice_bound_flags(refinement, reference_cifs, lattice_range) -> list[dict]:
    """Return refined lattice parameters that ended near their refinement bound.

    The bounds are regenerated from the reference CIF with the same
    ``lattice_range`` used for the final refinement. ``lattice_range`` may be a
    callable ``f(cif)`` (see :func:`lattice_range_resolver`) when phases use
    different ranges. Any problem yields ``[]``.
    """
    try:
        from dara.cif2str import cif2str

        flags: list[dict] = []
        phases = refinement.lst_data.phases_results
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            for phase_name, phase in phases.items():
                if str(getattr(phase, "unit", "NM")).upper() != "NM":
                    continue
                cif = next(
                    (
                        item
                        for item in reference_cifs or []
                        if phase_name in _cif_keys(item)
                    ),
                    None,
                )
                if cif is None:
                    continue
                phase_range = lattice_range(cif) if callable(lattice_range) else lattice_range
                if phase_range is None or phase_range == "fixed":
                    continue
                try:
                    cif_path = tmp_dir / f"{phase_name}.cif"
                    cif_path.write_text(
                        getattr(cif, "orig_string", None) or str(cif), encoding="utf-8"
                    )
                    str_path = cif2str(cif_path, working_dir=tmp_dir, lattice_range=phase_range)
                    text = Path(str_path).read_text(encoding="utf-8", errors="replace")
                except Exception:
                    continue
                for key, start, low, high in _PARAM_PATTERN.findall(text):
                    start, low, high = float(start), float(low), float(high)
                    raw = getattr(phase, key.lower(), None)
                    if isinstance(raw, (tuple, list)) and raw:
                        raw = raw[0]
                    value = _number(raw)
                    if value is None:
                        continue
                    for bound in (low, high):
                        reach = abs(bound - start)
                        if reach <= 0:
                            continue
                        moved = value - start
                        if moved * (bound - start) > 0 and abs(moved) >= (
                            LATTICE_BOUND_FRACTION * reach
                        ):
                            flags.append({"phase": phase_name, "parameter": key.lower()})
                            break
        return flags
    except Exception:
        logger.debug("Lattice-bound check skipped", exc_info=True)
        return []


def cached_lattice_flags(task_uuid, compute) -> list[dict]:
    """Memoize ``compute()`` per task so repeated page loads do not rerun cif2str."""
    if task_uuid is not None:
        with _LATTICE_FLAG_LOCK:
            if task_uuid in _LATTICE_FLAG_CACHE:
                _LATTICE_FLAG_CACHE.move_to_end(task_uuid)
                return _LATTICE_FLAG_CACHE[task_uuid]
    try:
        flags = list(compute() or [])
    except Exception:
        flags = []
    if task_uuid is not None:
        with _LATTICE_FLAG_LOCK:
            _LATTICE_FLAG_CACHE[task_uuid] = flags
            while len(_LATTICE_FLAG_CACHE) > _LATTICE_FLAG_CACHE_SIZE:
                _LATTICE_FLAG_CACHE.popitem(last=False)
    return flags


def clear_lattice_flag_cache(task_uuid=None) -> None:
    with _LATTICE_FLAG_LOCK:
        if task_uuid is None:
            _LATTICE_FLAG_CACHE.clear()
        else:
            _LATTICE_FLAG_CACHE.pop(task_uuid, None)


def _structure_parameter_name(name: str) -> str:
    """Reader-facing name of a BGMN structure variable (same wording as the UI's parameterLabel)."""
    if name.startswith("occ") and name[3:].isdigit():
        return f"occupancy {int(name[3:]) + 1}"
    if name == "Ball":
        return "B (all atoms)"
    if name.startswith("B") and name[1:].isalpha():
        return f"B ({name[1:].capitalize()})"
    return name


def structure_cautions(phase_details) -> list[dict]:
    """``structure_at_limit`` warnings for structure-refined phases whose parameters ended at
    the edge of their window (no e.s.d.): those values are not determined by the data."""
    cautions = []
    for phase, details in (phase_details or {}).items():
        structure = (details or {}).get("structure_refinement")
        if not isinstance(structure, dict):
            continue
        names = [
            f"{site.get('label', '?')} {axis}"
            for site in structure.get("sites") or []
            for axis, item in zip("xyz", site.get("xyz") or [])
            if (item or {}).get("state") == "at_limit"
        ]
        names += [
            parameter.get("label") or _structure_parameter_name(str(parameter.get("name", "?")))
            for parameter in structure.get("parameters") or []
            if parameter.get("state") == "at_limit"
        ]
        if names:
            cautions.append(
                _caution(
                    "structure_at_limit",
                    "warning",
                    f"{_display_name(phase)}: {', '.join(names)} at refinement limit (undetermined).",
                    phase,
                )
            )
    return cautions
