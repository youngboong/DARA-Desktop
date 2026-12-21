"""Evidence-based confidence for refined phases and whole refinements (F3).

Every statement produced here is a statement about evidence ("present in 2 of 5
candidate models"), never a claim that a result is right or wrong. The public
entry points never raise: a criterion that cannot be evaluated is reported as
``None`` and skipped; a total failure yields ``None`` so callers simply omit the
``confidence`` key.
"""

from __future__ import annotations

import logging
import math
import re
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

import numpy as np

from dara import known_phases
from dara.cif_names import cif_stem

logger = logging.getLogger("dara.server.confidence")

# 2: one phase = same formula, or same space group and close composition; 3: Rwp in reasons to 2
# decimals; 4: plain displacement text, "6.24 %" percents, same-label entries named by their record
SCHEMA = 4

PRESENCE_CONFIDENT = 0.6
SIGMA_CONFIDENT = 3.0
SIGMA_WEAK = 2.0
MIN_WEIGHT_PERCENT = 1.0
ALT_RWP_ABS = 0.5  # alternative if Rwp_alt - Rwp_target <= max(ALT_RWP_ABS, ALT_RWP_REL * Rwp_target)
ALT_RWP_REL = 0.05
HAMILTON_ALPHA = 0.01
COMPUTED_LATTICE_CHANGE_PCT = 1.5
GOF_HIGH = 3.0
GOF_EXPERT = 4.0
RWP_EXPERT = 25.0
MISSING_HIGH_MAX = 1
MISSING_EXPERT_MIN = 5
MISSING_SIGNIFICANT_EXPERT_MIN = 4
MISSING_SIGNIFICANT_REL_SUM_EXPERT = 0.20
WEAK_MAJOR_WT = 5.0
AMBIGUOUS_MAJOR_WT = 20.0  # wt% from which an Ambiguous / fixed-lattice amount is flagged uncertain
FAILED_FRACTION_EXPERT = 0.5
SCREENING_MISSING_EXPERT_FRACTION = 0.25
DISP_INFO_MM, DISP_WARNING_MM, DISP_SEVERE_MM = 0.3, 1.0, 2.0
DISP_INFO_DEG, DISP_WARNING_DEG, DISP_SEVERE_DEG = 0.17, 0.55, 1.1  # |d2theta| at 2theta = 30 deg
EPS2_BOUND = 0.05
EPS2_AT_BOUND = 0.9 * EPS2_BOUND  # default refinement window "0_-0.05^0.05"
BROAD_BG_REL_HEIGHT = 0.15
BROAD_BG_MIN_WIDTH_DEG = 8.0

DISPLACEMENT_CONVENTION = "Δ2θ = −2 (s/R) cos θ (s: specimen displacement, R: goniometer radius)"
_DEVICE_DIR = Path(__file__).resolve().parents[1] / "data" / "BGMN-Templates" / "Devices"
_RADIUS_LINE = re.compile(r"^\s*R\s*=\s*([0-9.]+)\s*$")
_LST_COUNTS = re.compile(
    r"BGMN version ([\w.]+), (\d+) measured points, (\d+) peaks, (\d+) parameters"
)

LEVEL_LABELS = {"confident": "Confident", "ambiguous": "Ambiguous", "weak": "Weak evidence"}
OVERALL_LABELS = {
    "high": "High confidence",
    "check": "Check recommended",
    "expert": "Expert review recommended",
}


# ---------------------------------------------------------------------------
# small helpers
# ---------------------------------------------------------------------------

def _num(value) -> float | None:
    """Finite float or ``None`` (tuples take their first element)."""
    if isinstance(value, (tuple, list)):
        value = value[0] if value else None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _value_esd(value) -> tuple[float | None, float | None]:
    if isinstance(value, (tuple, list)):
        if len(value) >= 2:
            return _num(value[0]), _num(value[1])
        return (_num(value[0]) if value else None), None
    return _num(value), None


def _label(name: str) -> str:
    try:
        from dara.server.fit_cautions import _display_name

        return _display_name(name)
    except Exception:
        return str(name)


def _labels(target) -> dict[str, str]:
    """Text label of each phase of ``target``; entries of one formula and space group are told
    apart by their database record (``fit_cautions.entry_labels``)."""
    try:
        from dara.server.fit_cautions import entry_labels

        return entry_labels(target.identities)
    except Exception:
        return {}


def _signed(value: float, digits: int) -> str:
    """``+0.12`` / ``−0.24`` (U+2212) for text a person reads."""
    return f"{value:+.{digits}f}".replace("-", "−")


def _int_or_none(value) -> int | None:
    try:
        return int(value) if value is not None else None
    except (TypeError, ValueError):
        return None


def _round(value, digits=3):
    number = _num(value)
    return None if number is None else round(number, digits)


# ---------------------------------------------------------------------------
# public helpers
# ---------------------------------------------------------------------------

@lru_cache(maxsize=64)
def instrument_radius_mm(instrument_profile: str | None) -> float | None:
    """Goniometer radius (mm) from the bundled BGMN device ``.sav`` file, else ``None``."""
    if not instrument_profile or not re.fullmatch(r"[\w.\- ]+", str(instrument_profile)):
        return None
    try:
        stem = str(instrument_profile)
        for suffix in (".sav", ".SAV"):
            path = _DEVICE_DIR / f"{stem}{suffix}"
            if not path.is_file():
                continue
            for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
                match = _RADIUS_LINE.match(line)
                if match:
                    return float(match.group(1))
    except (OSError, ValueError):
        return None
    return None


def raw_lst_counts(raw_lst: str | None) -> dict:
    """Parse the BGMN version line of a ``.lst`` listing."""
    empty = {"bgmn_version": None, "points": None, "peaks": None, "parameters": None}
    if not raw_lst or not isinstance(raw_lst, str):
        return empty
    match = _LST_COUNTS.search(raw_lst)
    if not match:
        return empty
    return {
        "bgmn_version": match.group(1),
        "points": int(match.group(2)),
        "peaks": int(match.group(3)),
        "parameters": int(match.group(4)),
    }


@lru_cache(maxsize=512)
def _reduced_formula(token: str) -> str | None:
    try:
        from pymatgen.core import Composition

        return Composition(token).reduced_formula
    except Exception:
        return None


def phase_identity(name: str, metadata: dict | None = None) -> tuple[str | None, int | None]:
    """Reduced formula and database space-group number of a refined phase name.

    The space group comes from the ``<formula>_<number>_(...)`` token of the reference name
    (the database record). The refined BGMN setting in ``metadata`` can differ for the same
    structure (hematite refined as C12/c1, number 15), so it is only a fallback.
    """
    parts = str(name).split("_")
    formula = _reduced_formula(parts[0]) if parts and parts[0] else None
    number = None
    if len(parts) > 1 and parts[1].isdigit():
        number = int(parts[1])
    if number is None:
        number = _int_or_none((metadata or {}).get("spacegroup_number"))
    return formula, number


def _crystal_family(number: int | None) -> str | None:
    """Coarse crystal family of a space-group number (setting/subgroup noise stays inside it)."""
    if number is None:
        return None
    for upper, family in ((2, "triclinic"), (15, "monoclinic"), (74, "orthorhombic"),
                          (142, "tetragonal"), (194, "hexagonal"), (230, "cubic")):
        if number <= upper:
            return family
    return None


def hamilton_test(
    rwp_full, rwp_restricted, n_points, params_full, params_restricted, alpha=HAMILTON_ALPHA
) -> dict | None:
    """Hamilton R-ratio test of the full model against a restricted (nested) model."""
    try:
        rwp_full, rwp_restricted = float(rwp_full), float(rwp_restricted)
        n_points, params_full = int(n_points), int(params_full)
        params_restricted = int(params_restricted)
    except (TypeError, ValueError):
        return None
    if not (math.isfinite(rwp_full) and math.isfinite(rwp_restricted)) or rwp_full <= 0:
        return None
    b = params_full - params_restricted
    dof = n_points - params_full
    if b < 1 or dof < 1:
        return None
    try:
        from scipy.stats import f as f_distribution

        critical = math.sqrt(b / dof * float(f_distribution.ppf(1 - alpha, b, dof)) + 1)
    except Exception:
        return None
    ratio = rwp_restricted / rwp_full
    return {
        "ratio": float(ratio),
        "critical": float(critical),
        "significant": bool(ratio > critical),
        "b": int(b),
        "dof": int(dof),
        "alpha": float(alpha),
    }


def _eps2_from(lst_data):
    for source in (lst_data, getattr(lst_data, "model_extra", None)):
        if source is None:
            continue
        if isinstance(source, dict):
            value = source.get("EPS2")
        else:
            value = getattr(source, "EPS2", None)
        if value is not None:
            return value
    return None


def sample_displacement(lst_data, instrument_profile: str | None) -> dict:
    """Interpret the refined BGMN EPS2 parameter as specimen displacement (texts name no engine
    variable)."""
    eps2, esd = _value_esd(_eps2_from(lst_data))
    radius = instrument_radius_mm(instrument_profile)
    result = {
        "eps2": eps2,
        "eps2_esd": esd,
        "radius_mm": radius,
        "displacement_mm": None,
        "displacement_mm_esd": None,
        "two_theta_shift_deg_at_30": None,
        "at_bound": False,
        "level": "unknown",
        "convention": DISPLACEMENT_CONVENTION,
        "message": "Refined specimen displacement unavailable.",
    }
    if eps2 is None:
        return result
    shift = -2 * eps2 * math.cos(math.radians(15)) * 180 / math.pi
    result["two_theta_shift_deg_at_30"] = shift
    if radius is not None:
        result["displacement_mm"] = eps2 * radius
        if esd is not None:
            result["displacement_mm_esd"] = abs(esd * radius)
    at_bound = abs(eps2) >= EPS2_AT_BOUND
    result["at_bound"] = at_bound
    if radius is not None:
        magnitude, ladder = abs(eps2 * radius), (DISP_INFO_MM, DISP_WARNING_MM, DISP_SEVERE_MM)
    else:
        magnitude, ladder = abs(shift), (DISP_INFO_DEG, DISP_WARNING_DEG, DISP_SEVERE_DEG)
    if at_bound or magnitude > ladder[2]:
        level = "severe"
    elif magnitude > ladder[1]:
        level = "warning"
    elif magnitude > ladder[0]:
        level = "info"
    else:
        level = "ok"
    result["level"] = level
    peaks = f"shifts peaks by {_signed(shift, 2)}° at 30° 2θ"
    if radius is None:
        result["message"] = (
            f"Specimen displacement from the fit {peaks}; goniometer radius unknown for this profile."
        )
        return result
    base = f"Specimen displacement from the fit: {_signed(eps2 * radius, 2)} mm ({peaks})"
    if level in {"ok", "info"}:
        message = base + "."
    elif level == "warning":
        message = base + "; large: verify specimen height and instrument profile."
    elif at_bound:
        message = base + "; at the refinement limit: peak positions and lattice parameters unreliable."
    else:
        message = base + "; excessive: peak positions and lattice parameters unreliable."
    result["message"] = message
    return result


def broad_background(x, y_obs, y_bkg) -> dict:
    """Detect a broad (amorphous-like) hump in the refined background."""
    none = {"detected": False, "width_deg": None, "relative_height": None}
    try:
        x = np.asarray(x, dtype=float)
        y_obs = np.asarray(y_obs, dtype=float)
        y_bkg = np.asarray(y_bkg, dtype=float)
        if not (x.shape == y_obs.shape == y_bkg.shape):
            return none
        keep = np.isfinite(x) & np.isfinite(y_obs) & np.isfinite(y_bkg)
        x, y_obs, y_bkg = x[keep], y_obs[keep], y_bkg[keep]
        if x.size < 20:
            return none
        order = np.argsort(x)
        x, y_obs, y_bkg = x[order], y_obs[order], y_bkg[order]
        n_edge = max(5, int(round(0.02 * x.size)))
        x0, y0 = float(np.median(x[:n_edge])), float(np.median(y_bkg[:n_edge]))
        x1, y1 = float(np.median(x[-n_edge:])), float(np.median(y_bkg[-n_edge:]))
        if x1 <= x0:
            return none
        baseline = y0 + (x - x0) * (y1 - y0) / (x1 - x0)
        excess = y_bkg - baseline
        reference = float(np.percentile(y_obs - y_bkg, 99.5))
        if not reference > 0:
            return none
        peak = float(excess.max())
        if not peak > 0:
            return {"detected": False, "width_deg": None, "relative_height": 0.0}
        above = excess > 0.5 * peak
        width = 0.0
        start = None
        for index, flag in enumerate(above):
            if flag and start is None:
                start = index
            if (not flag or index == above.size - 1) and start is not None:
                end = index if flag else index - 1
                width = max(width, float(x[end] - x[start]))
                start = None
        detected = bool(
            peak > BROAD_BG_REL_HEIGHT * reference and width > BROAD_BG_MIN_WIDTH_DEG
        )
        return {
            "detected": detected,
            "width_deg": width if detected else None,
            "relative_height": peak / reference,
        }
    except Exception:
        logger.debug("Broad-background check skipped", exc_info=True)
        return none


# ---------------------------------------------------------------------------
# evaluation
# ---------------------------------------------------------------------------

@dataclass
class CandidateEvidence:
    key: str  # "final" or "candidate:<source_index>"
    number: int | None  # 1-based displayed candidate number (None for final)
    source_index: int | None
    rwp: float | None
    gof: float | None
    identities: dict[str, tuple[str | None, int | None]]  # phase name -> identity
    phase_details: dict  # _phase_refinement_details() output
    refinement: object | None = None
    lattice_flags: list[dict] = field(default_factory=list)  # [{"phase", "parameter"}]
    reference_lattices: dict[str, dict] = field(default_factory=dict)  # phase -> {"a","b","c"} (Å)
    refined_spacegroups: dict[str, int | None] = field(default_factory=dict)  # BGMN setting
    durbin_watson: float | None = None


def plain_symbol(symbol) -> str:
    """Space-group symbol for running text: ``P2_12_12_1`` -> ``P212121``."""
    return str(symbol or "").replace("_", "")


_SIBLING_RANK = {"duplicate": 3, "near_duplicate": 2, "polymorph": 1}


def _sibling_info(target: CandidateEvidence, phase: str) -> dict | None:
    """Strongest relation of ``phase`` to another phase with the same reduced formula."""
    keys = _phase_keys(target)
    base = keys[phase][0]
    if str(base).startswith("name:"):
        return None
    number = (target.identities.get(phase) or (None, None))[1]
    best = None
    for other, key in keys.items():
        if other == phase or key[0] != base:
            continue
        other_number = (target.identities.get(other) or (None, None))[1]
        if number is None or other_number is None:
            continue
        if number == other_number:
            kind = "duplicate"
        elif _crystal_family(number) == _crystal_family(other_number):
            kind = "near_duplicate"
        else:
            kind = "polymorph"
        if best is None or _SIBLING_RANK[kind] > _SIBLING_RANK[best["kind"]]:
            # the label names the space group (and the record when the entries share both)
            label = _labels(target).get(other) or _label(other)
            if kind == "polymorph":
                message = f"Polymorph of {label}."
            else:
                message = f"Same compound as {label}; weight split between entries unreliable."
            best = {"kind": kind, "phase": other, "message": message}
    return best


def _phase_keys(candidate: CandidateEvidence) -> dict[str, tuple]:
    """Formula-level key of every phase: ``(reduced formula, ordinal)``.

    Phases are compared by reduced formula, not by space group: the same compound listed in
    another setting or as a subgroup (Fe2O3 R-3c / C2/c, Y2O3 Ia-3 / I2_13) is the same phase,
    and an alternative that only swaps the structure model is not a model "without this phase".
    The ordinal separates genuinely coexisting polymorphs of one formula in one model.
    """

    def group_of(identity):
        return (identity or (None, None))[1]

    keys: dict[str, tuple] = {}
    seen: dict[str, int] = {}
    ordered = sorted(
        candidate.identities.items(),
        key=lambda item: (group_of(item[1]) is None, group_of(item[1]) or 0, item[0]),
    )
    for name, identity in ordered:
        formula = identity[0] if identity and identity[0] is not None else None
        base = formula if formula is not None else "name:" + str(name)
        ordinal = seen.get(base, 0)
        seen[base] = ordinal + 1
        keys[name] = (base, ordinal)
    return keys


def same_phase(a: tuple, b: tuple) -> bool:
    """Whether two phase identities ``(reduced formula, space-group number)`` are one phase: the
    same reduced formula (any setting), or the same space group and a composition within the
    Search-match "variant of" tolerance (the rule of :func:`_phase_keys` and
    :func:`merge_close_compositions`)."""
    from dara.search.quick_rank import _close_composition

    if a[0] is None or b[0] is None:
        return False
    return a[0] == b[0] or (a[1] is not None and a[1] == b[1] and _close_composition(a[0], b[0]))


def phase_set_differences(here: list[str], there: list[str]) -> tuple[list[str], list[str]]:
    """Phase names of ``here`` with no same phase in ``there``, and the other way round."""
    ids_here = {name: phase_identity(name) for name in here}
    ids_there = {name: phase_identity(name) for name in there}
    only_here = [n for n, i in ids_here.items() if not any(same_phase(i, j) for j in ids_there.values())]
    only_there = [n for n, j in ids_there.items() if not any(same_phase(i, j) for i in ids_here.values())]
    return only_here, only_there


def merge_close_compositions(candidates) -> None:
    """Give database records of one phase with slightly different formulas one formula.

    Same phase = same reduced formula (any setting, see ``_phase_keys``), or the same database
    space group and a composition within the Search-match "variant of" tolerance
    (``quick_rank._close_composition``): Ti1.984O4 / TiO2 (both P4_2/mnm) and
    Ti3.9996Fe8.0004O20 / TiFe2O5 (both Cmcm) are one phase each. Close compositions in
    different space groups stay apart (Fe3O4 / Fe2O3). The shortest formula of a cluster
    represents it. Rewrites ``identities`` in place; idempotent.
    """
    from dara.search.quick_rank import _close_composition

    everything = {
        identity for candidate in candidates for identity in candidate.identities.values()
        if identity and identity[0] is not None and identity[1] is not None
    }
    representatives: list[tuple] = []
    canonical: dict[tuple, str] = {}
    for formula, number in sorted(everything, key=lambda item: (len(item[0]), item[0], item[1])):
        rep = next(
            (r for r in representatives if r[1] == number and _close_composition(formula, r[0])),
            None,
        )
        if rep is None:
            representatives.append((formula, number))
        elif rep[0] != formula:
            canonical[(formula, number)] = rep[0]
    if not canonical:
        return
    for candidate in candidates:
        candidate.identities = {
            name: (canonical.get(identity, identity[0]), identity[1]) if identity else identity
            for name, identity in candidate.identities.items()
        }


def _identity_set(candidate: CandidateEvidence) -> frozenset:
    return frozenset(_phase_keys(candidate).values())


def _is_computed(name: str) -> bool:
    try:
        from dara.structure_quality import reference_provenance  # W1 helper (optional)

        return bool(reference_provenance(name).get("computed"))
    except Exception:
        return "_(mp_" in name or "_(mp-" in name


def _lattice_change_pct(target: CandidateEvidence, phase: str) -> float | None:
    reference = target.reference_lattices.get(phase)
    if not reference:
        return None
    try:
        from dara.server.table_export import lattice_with_symmetry

        details = target.phase_details.get(phase) or {}
        # The refined lattice follows the setting BGMN used, not the database label.
        group = target.refined_spacegroups.get(phase)
        if group is None:
            group = target.identities.get(phase, (None, None))[1]
        refined = lattice_with_symmetry(details.get("lattice_parameters"), group)
    except Exception:
        return None
    changes = []
    for key in ("a", "b", "c"):
        ref, new = _num(reference.get(key)), refined.get(key, (None, None))[0]
        new = _num(new)
        if ref and new:
            changes.append(abs(new - ref) / ref * 100)
    if not changes:
        return None
    change = max(changes)
    # A change this large almost certainly means a different cell setting, not refinement.
    return change if change <= 12.0 else None


def _hamilton_for(target: CandidateEvidence, phase: str, displayed) -> dict | None:
    try:
        wanted = _identity_set(target) - {_phase_keys(target)[phase]}
        if not wanted:
            return None
        full = raw_lst_counts(getattr(getattr(target.refinement, "lst_data", None), "raw_lst", None))
        if full["points"] is None or full["parameters"] is None or target.rwp is None:
            return None
        best = None
        for candidate in displayed:
            if candidate is target or _identity_set(candidate) != wanted or candidate.rwp is None:
                continue
            restricted = raw_lst_counts(
                getattr(getattr(candidate.refinement, "lst_data", None), "raw_lst", None)
            )
            if restricted["parameters"] is None:
                continue
            outcome = hamilton_test(
                target.rwp, candidate.rwp, full["points"], full["parameters"], restricted["parameters"]
            )
            if outcome is not None and (best is None or candidate.rwp < best[0]):
                best = (candidate.rwp, outcome)
        return best[1] if best else None
    except Exception:
        return None


def _alternative_for(target: CandidateEvidence, phase: str, displayed) -> dict | None:
    if target.rwp is None:
        return None
    own = _identity_set(target)
    ident = _phase_keys(target)[phase]
    allowed = max(ALT_RWP_ABS, ALT_RWP_REL * target.rwp)
    best = None
    for candidate in displayed:
        if candidate is target or candidate.rwp is None:
            continue
        keys = _identity_set(candidate)
        if keys == own or ident in keys:
            continue  # same phases (possibly in another setting) or this phase is still there
        delta = candidate.rwp - target.rwp
        if delta <= allowed and (best is None or candidate.rwp < best.rwp):
            best = candidate
    if best is None:
        return None
    best_keys = _phase_keys(best)
    replaced = [_label(name) for name in best.identities if best_keys[name] not in own]
    number = best.number if best.number is not None else (
        best.source_index + 1 if best.source_index is not None else None
    )
    return {
        "candidate_number": number,
        "source_index": best.source_index,
        "rwp": float(best.rwp),
        "delta_rwp": float(best.rwp - target.rwp),
        "replaced_by": replaced,
    }


def _structure_model_alternative(target: CandidateEvidence, phase: str, displayed) -> dict | None:
    """Best near-equal candidate that holds the same compound with another space group."""
    if target.rwp is None:
        return None
    ident = _phase_keys(target)[phase]
    own_group = (target.identities.get(phase) or (None, None))[1]
    if own_group is None:
        return None
    allowed = max(ALT_RWP_ABS, ALT_RWP_REL * target.rwp)
    best = None
    for candidate in displayed:
        if candidate is target or candidate.rwp is None or candidate.rwp - target.rwp > allowed:
            continue
        for name, key in _phase_keys(candidate).items():
            group = (candidate.identities.get(name) or (None, None))[1]
            if key != ident or group is None or group == own_group:
                continue
            if best is None or candidate.rwp < best[0].rwp:
                best = (candidate, group)
    if best is None:
        return None
    candidate, group = best
    number = candidate.number if candidate.number is not None else (
        candidate.source_index + 1 if candidate.source_index is not None else None
    )
    return {
        "candidate_number": number,
        "source_index": candidate.source_index,
        "rwp": float(candidate.rwp),
        "delta_rwp": float(candidate.rwp - target.rwp),
        "spacegroup_number": int(group),
        "own_spacegroup_number": int(own_group),
        # A different crystal family is a real polymorph; within one family it is a
        # setting/subgroup variant of the same structure type.
        "polymorph": _crystal_family(group) != _crystal_family(own_group),
    }


def _failed_sentence(label: str) -> str:
    # the undefined refinement variables (engine names) are in the phase's refinement status
    return f"Refinement of {label} failed; its amount is not reliable."


def _phase_assessment(target: CandidateEvidence, phase: str, displayed) -> dict:
    ident = _phase_keys(target)[phase]
    details = target.phase_details.get(phase) or {}
    weight = _num(details.get("weight_percent"))
    esd = _num(details.get("weight_esd_percent"))
    sigma = weight / esd if (weight is not None and esd) else None

    n_candidates = len(displayed)
    presence = None
    containing = 0
    if n_candidates > 1:
        containing = sum(1 for c in displayed if ident in _identity_set(c))
        presence = containing / n_candidates

    try:
        alternative = _alternative_for(target, phase, displayed)
    except Exception:
        alternative = None
    try:
        model_alt = _structure_model_alternative(target, phase, displayed)
    except Exception:
        model_alt = None
    hamilton = _hamilton_for(target, phase, displayed)
    computed = _is_computed(phase)
    at_bound = any(flag.get("phase") == phase for flag in target.lattice_flags or [])
    change = _lattice_change_pct(target, phase)

    weak = (
        (weight is not None and weight < MIN_WEIGHT_PERCENT)
        or (sigma is not None and sigma < SIGMA_WEAK)
        or at_bound
    )
    confident = (
        not weak
        and (presence is None or presence >= PRESENCE_CONFIDENT)
        and (sigma is None or sigma >= SIGMA_CONFIDENT)
        and alternative is None
        and not (model_alt is not None and model_alt["polymorph"])
        and (hamilton is None or hamilton["significant"])
        and not (computed and change is not None and change > COMPUTED_LATTICE_CHANGE_PCT)
    )
    level = "weak" if weak else ("confident" if confident else "ambiguous")

    status = details.get("refinement_status")
    status = status if isinstance(status, dict) else {}
    sibling = _sibling_info(target, phase)
    duplicate = sibling is not None and sibling["kind"] in ("duplicate", "near_duplicate")
    if duplicate and level == "confident":
        level = "ambiguous"
    major = weight is not None and weight >= AMBIGUOUS_MAJOR_WT
    fixed_lattice = "lattice_fixed" in (status.get("codes") or [])
    if status.get("level") == "failed":
        weight_flag = "unreliable"
    elif duplicate or (major and (level in ("ambiguous", "weak") or fixed_lattice)):
        weight_flag = "uncertain"
    else:
        weight_flag = None

    label = _labels(target).get(phase) or _label(phase)
    lead: list[str] = []
    tail: list[str] = []
    if weight_flag == "unreliable":
        lead.append(_failed_sentence(label))
    if duplicate:
        lead.append(sibling["message"])
    if level == "ambiguous" and major:
        tail.append(
            f"{label} ({weight:.1f} wt%): identification ambiguous; weight fraction uncertain."
        )
    elif weight_flag == "uncertain" and fixed_lattice and not duplicate:
        tail.append(
            f"Lattice fixed at reference values; weight fraction ({weight:.1f} wt%) uncertain."
        )
    if sibling is not None and sibling["kind"] == "polymorph":
        tail.append(sibling["message"])

    reasons: list[str] = []
    if at_bound:
        reasons.append("Lattice parameter at refinement limit.")
    if weight is not None and weight < MIN_WEIGHT_PERCENT:
        reasons.append(f"Weight fraction {weight:.1f} wt% is below {MIN_WEIGHT_PERCENT:g} wt%.")
    if sigma is not None and sigma < SIGMA_CONFIDENT:
        reasons.append(f"Weight fraction {sigma:.1f}σ (< {SIGMA_CONFIDENT:g}σ).")
    if presence is not None and presence < PRESENCE_CONFIDENT:
        reasons.append(f"Present in {containing} of {n_candidates} fits.")
    if alternative is not None:
        number = alternative["candidate_number"]
        who = f"Fit {number}" if number is not None else "Another fit"
        reasons.append(
            f"{who} without this phase gives comparable fit "
            f"(Rwp {alternative['rwp']:.2f} % vs {target.rwp:.2f} %)."
        )
    model_note = None
    if model_alt is not None:
        number = model_alt["candidate_number"]
        who = f"Fit {number}" if number is not None else "Another fit"
        kind = "polymorph" if model_alt["polymorph"] else "structure model"
        model_note = (
            f"{who} gives comparable fit (Rwp {model_alt['rwp']:.2f} % vs {target.rwp:.2f} %) "
            f"with another {kind} (SG {model_alt['spacegroup_number']} vs {model_alt['own_spacegroup_number']})."
        )
        reasons.append(model_note)
    if hamilton is not None and not hamilton["significant"]:
        reasons.append(
            "Removing this phase does not increase Rwp significantly "
            f"(Hamilton test, α = {hamilton['alpha']:g})."
        )
    if computed and change is not None and change > COMPUTED_LATTICE_CHANGE_PCT:
        reasons.append(
            "Reference structure is computed (Materials Project); its lattice changed by "
            f"{change:.1f} % on refinement."
        )
    if level == "confident":
        parts = []
        if presence is not None:
            parts.append(
                "Present in all fits"
                if containing == n_candidates
                else f"Present in {containing} of {n_candidates} fits"
            )
        if weight is not None:
            text = f"weight fraction {weight:.1f}"
            if esd is not None:
                text += f" ± {esd:.1f}"
            parts.append(text + " wt%")
        if hamilton is not None and hamilton["significant"]:
            parts.append(
                f"removing it increases Rwp significantly (Hamilton test, α = {hamilton['alpha']:g})"
            )
        if parts:
            sentence = "; ".join(parts)
            reasons = [sentence[0].upper() + sentence[1:] + "."]
            if model_note:
                reasons.append(model_note)
    reasons = (lead + reasons)[: 4 - len(tail)] + tail if tail else lead + reasons
    if not reasons:
        reasons.append("No criterion could be evaluated for this phase.")
    return {
        "level": level,
        "label": LEVEL_LABELS[level],
        "weight_flag": weight_flag,
        "reasons": reasons[:4],
        "evidence": {
            "presence_fraction": _round(presence, 3),
            "n_candidates": n_candidates,
            "weight_percent": _round(weight, 3),
            "weight_sigma": _round(sigma, 2),
            "alternative": alternative,
            "structure_model_alternative": model_alt,
            "hamilton": hamilton,
            "computed_structure": bool(computed),
            "lattice_at_bound": bool(at_bound),
            "lattice_change_pct": _round(change, 2),
            "sibling": sibling,
        },
        "_weight": weight,
    }


def evaluate_confidence(
    target: CandidateEvidence,
    displayed: list[CandidateEvidence],
    *,
    counts_like: bool | None,
    missing_peaks: int | None,
    search_summary: dict | None,
    instrument_profile: str | None,
    missing_summary: dict | None = None,
) -> dict | None:
    """Return the ``confidence`` JSON block for ``target`` (``None`` on total failure)."""
    try:
        displayed = list(displayed or [])
        try:
            merge_close_compositions([target, *displayed])
        except Exception:
            logger.debug("Composition merge failed", exc_info=True)
        phases: dict[str, dict] = {}
        weights: dict[str, float | None] = {}
        for phase in target.identities:
            try:
                assessed = _phase_assessment(target, phase, displayed)
            except Exception:
                logger.debug("Phase confidence failed for %s", phase, exc_info=True)
                continue
            weights[phase] = assessed.pop("_weight")
            phases[phase] = assessed

        lst_data = getattr(target.refinement, "lst_data", None)
        try:
            displacement = sample_displacement(lst_data, instrument_profile)
        except Exception:
            displacement = sample_displacement(None, instrument_profile)
        plot_data = getattr(target.refinement, "plot_data", None)
        try:
            background = broad_background(
                plot_data.x, plot_data.y_obs, plot_data.y_bkg
            )
        except Exception:
            background = {"detected": False, "width_deg": None, "relative_height": None}

        overall = _overall(
            target, phases, weights, displacement, background,
            counts_like=counts_like, missing_peaks=missing_peaks, search_summary=search_summary,
            missing_summary=missing_summary,
        )
        return {
            "schema": SCHEMA,
            "overall": overall,
            "phases": phases,
            "sample_displacement": displacement,
            "broad_background": background,
        }
    except Exception:
        logger.warning("Confidence evaluation failed", exc_info=True)
        return None


def _classified_entries(missing_summary, cls: str) -> list[dict]:
    entries = (missing_summary or {}).get("missing_classified")
    if not isinstance(entries, list):
        return []
    return [e for e in entries if isinstance(e, dict) and e.get("class") == cls]


def _rel_pct(entry) -> float:
    return (_num(entry.get("rel_height")) or 0.0) * 100.0


def _significant_reasons(missing_summary) -> tuple[list[str], list[str]]:
    """``(expert, check)`` reasons for significant unexplained peaks."""
    sig = sorted(
        _classified_entries(missing_summary, "significant"),
        key=lambda e: -(_num(e.get("rel_height")) or 0.0),
    )
    if not sig:
        return [], []
    n = len(sig)
    largest = _rel_pct(sig[0])
    total = sum((_num(e.get("rel_height")) or 0.0) for e in sig)
    single = (
        f"1 significant unexplained peak at {(_num(sig[0].get('two_theta')) or 0.0):.2f}° "
        f"({largest:.1f} % of the strongest peak)."
    )
    if n >= MISSING_SIGNIFICANT_EXPERT_MIN or total >= MISSING_SIGNIFICANT_REL_SUM_EXPERT:
        if n == 1:
            return [single], []
        return [
            f"{n} significant unexplained peaks (largest {largest:.1f} % of the strongest peak)."
        ], []
    if n == 1:
        return [], [single]
    angles = ", ".join(f"{(_num(e.get('two_theta')) or 0.0):.2f}°" for e in sig[:3])
    if n > 3:
        angles += ", …"
    return [], [
        f"{n} significant unexplained peaks at {angles} "
        f"(largest {largest:.1f} % of the strongest peak)."
    ]


def trace_hint_sentence(hints, minor_positions=None) -> str:
    """`` Positions are consistent with ...`` for the first hint (else empty).

    "trace" is added only when every peak the hint explains is in ``minor_positions`` (2θ of
    the minor-class peaks); a hint that also explains a significant peak is not a trace.
    """
    if not isinstance(hints, list) or not hints or not isinstance(hints[0], dict):
        return ""
    first = hints[0]
    formula = first.get("formula")
    if not formula:
        return ""
    symbol = first.get("spacegroup_symbol")
    label = f"{formula} ({plain_symbol(symbol)})" if symbol else str(formula)
    matched = first.get("matched_peaks") or []
    # Without peak positions (hints stored by older versions) nothing can disprove "trace".
    trace = minor_positions is None or not matched or all(
        any(abs(float(m) - float(p)) <= 1e-3 for p in minor_positions) for m in matched
    )
    return f" Positions are consistent with {'trace ' if trace else ''}{label}."


def _info_reasons(missing_summary) -> list[str]:
    """Reasons about minor and instrument peaks; they never change the verdict."""
    out: list[str] = []
    minor = _classified_entries(missing_summary, "minor")
    if minor:
        top = max(_rel_pct(e) for e in minor)
        if len(minor) == 1:
            text = (
                f"1 minor unexplained peak ({top:.1f} % of the strongest peak) "
                "does not affect the verdict."
            )
        else:
            text = (
                f"{len(minor)} minor unexplained peaks (up to {top:.1f} % of the strongest peak) "
                "do not affect the verdict."
            )
        positions = [e.get("two_theta") for e in minor if e.get("two_theta") is not None]
        out.append(text + trace_hint_sentence(missing_summary.get("trace_hints"), positions))
    instrument = _classified_entries(missing_summary, "instrument")
    if instrument:
        from dara.server.peak_significance import instrument_line_phrase

        anode = (missing_summary.get("missing_significance") or {}).get("anode")
        label = instrument_line_phrase(instrument, anode)
        if len(instrument) == 1:
            out.append(f"1 weak peak matches a {label} line of a strong reflection.")
        else:
            out.append(f"{len(instrument)} weak peaks match {label} lines of strong reflections.")
    return out


def _overall(target, phases, weights, displacement, background, *, counts_like, missing_peaks,
             search_summary, missing_summary=None) -> dict:
    missing = int(missing_peaks or 0)
    classified = isinstance(missing_summary, dict) and isinstance(
        missing_summary.get("counts_by_class"), dict
    )
    sig_expert, sig_check = _significant_reasons(missing_summary) if classified else ([], [])
    gof, rwp = target.gof, target.rwp
    expert: list[str] = []
    check: list[str] = []
    labels = _labels(target)

    def label(name):
        return labels.get(name) or _label(name)

    for name, assessed in phases.items():
        weight = weights.get(name)
        if assessed.get("weight_flag") == "unreliable":
            expert.append(_failed_sentence(label(name)))
        if assessed["level"] == "weak":
            text = f"Weak evidence for {label(name)}"
            text += f" ({weight:.1f} wt%)." if weight is not None else "."
            (expert if weight is not None and weight >= WEAK_MAJOR_WT else check).append(text)
    if classified:
        expert.extend(sig_expert)
    elif missing >= MISSING_EXPERT_MIN:
        expert.append(f"{missing} observed peaks are not explained.")
    if rwp is not None and rwp > RWP_EXPERT:
        expert.append(f"Rwp is {rwp:.2f} %.")
    if gof is not None and gof > GOF_EXPERT and counts_like is not False:
        expert.append(f"GOF is {gof:.2f}.")
    if displacement["level"] == "severe":
        expert.append(displacement["message"])
    summary = search_summary or {}
    attempted, failed = _num(summary.get("final_refinement_attempted")), _num(
        summary.get("final_refinement_failed")
    )
    if attempted and failed is not None and failed >= FAILED_FRACTION_EXPERT * attempted > 0:
        expert.append(
            f"The final refinement failed for {int(failed)} of {int(attempted)} fits."
        )
    timed = int(_num(summary.get("screening_timed_out")) or 0)
    missing_refs = timed + int(_num(summary.get("screening_not_screened")) or 0)
    total_refs = int(_num(summary.get("candidates_screened_total")) or 0)
    if total_refs and missing_refs >= SCREENING_MISSING_EXPERT_FRACTION * total_refs:
        expert.append(
            f"{missing_refs} of {total_refs} reference structures were not screened (time limit)."
        )
    elif timed:
        check.append(f"{timed} reference structure(s) timed out during screening.")
    if summary.get("stopped_early"):
        check.append("Search stopped at time limit (incomplete).")
    no_structure = [
        f"{known_phases.not_detected_text(entry)}."
        for entry in summary.get("known_phases") or []
        if isinstance(entry, dict) and entry.get("status") == "no_structure"
    ]
    check.extend(no_structure)

    seen_pairs: set = set()
    for name, assessed in phases.items():
        sibling = assessed["evidence"].get("sibling")
        if sibling and sibling["kind"] in ("duplicate", "near_duplicate"):
            pair = frozenset((name, sibling["phase"]))
            if pair not in seen_pairs:
                seen_pairs.add(pair)
                check.append(sibling["message"])
        if assessed["level"] == "ambiguous":
            check.append(f"Ambiguous evidence for {label(name)}.")
    if gof is not None and counts_like is not False and gof > GOF_HIGH:
        check.append(f"GOF is {gof:.2f}.")
    if classified:
        check.extend(sig_check)
    elif MISSING_HIGH_MAX < missing < MISSING_EXPERT_MIN:
        check.append(f"{missing} observed peaks are not explained.")
    if displacement["level"] == "warning":
        check.append(displacement["message"])
    if background.get("detected"):
        check.append(
            "Broad background hump: weight fractions refer to crystalline phases only."
        )

    info = _info_reasons(missing_summary) if classified else []
    if expert:
        level, reasons = "expert", list(dict.fromkeys(expert + check + info))
    elif check or not phases:
        level, reasons = "check", (check or ["No refined phases were found."]) + info
    else:
        from dara.server.fit_cautions import LOW_DURBIN_WATSON

        count = len(phases)
        level = "high"
        sentence = (
            "The phase is supported by every criterion"
            if count == 1
            else f"All {count} phases are supported by every criterion"
        )
        dw = target.durbin_watson
        if dw is not None and dw < LOW_DURBIN_WATSON:  # beside the correlated-residuals caution
            sentence += f"; e.s.d. values are likely underestimated (DW {dw:.2f})"
        reasons = [sentence + "."] + info
    # A listed phase without any reference structure always stays in the shortened list.
    reasons = no_structure + [reason for reason in reasons if reason not in no_structure]
    return {"level": level, "label": OVERALL_LABELS[level], "reasons": reasons[:4]}


# ---------------------------------------------------------------------------
# building evidence from results
# ---------------------------------------------------------------------------

def reference_lattices_for(refinement, cifs, phase_names=None) -> dict[str, dict]:
    """Lattice (Å) of the input CIF of each *computed* phase, as the standardized conventional cell
    BGMN refines (a Materials Project CIF is primitive); best effort."""
    from dara.utils import standardized_lattice

    out: dict[str, dict] = {}
    try:
        names = list(phase_names or refinement.lst_data.phases_results)
    except Exception:
        return out
    for name in names:
        if not _is_computed(name):
            continue
        cif = next(
            (
                item
                for item in cifs or []
                if name in {cif_stem(item),
                            str(getattr(item, "name", "") or "")}
            ),
            None,
        )
        if cif is None:
            continue
        try:
            a, b, c = standardized_lattice(cif.to_structure()).abc
            out[name] = {"a": float(a), "b": float(b), "c": float(c)}
        except Exception:
            continue
    return out


def _q_key(name: str) -> str:
    return "Q" + re.sub(r"[^A-Za-z0-9]", "", str(name))


def fill_weight_esd(refinement, phase_details: dict) -> dict:
    """Copy of ``phase_details`` with missing weight esd taken from BGMN's ``Q<phase>`` goals.

    Refinements with preferred orientation report only a mean ``GEWICHT``; the weight
    fraction and its esd are then listed as global goals (``Q<phase>=0.6031+-0.0024``).
    The input is not modified.
    """
    filled = {name: dict(details or {}) for name, details in (phase_details or {}).items()}
    lst = getattr(refinement, "lst_data", None)
    if lst is None:
        return filled
    sources = [lst, getattr(lst, "model_extra", None)]
    for name, details in filled.items():
        if _num(details.get("weight_esd_percent")) is not None:
            continue
        key = _q_key(name)
        value = None
        for source in sources:
            if source is None:
                continue
            value = source.get(key) if isinstance(source, dict) else getattr(source, key, None)
            if value is not None:
                break
        fraction, esd = _value_esd(value)
        if fraction is not None and esd is not None and esd > 0:
            details["weight_esd_percent"] = esd * 100
    return filled


def build_evidence(
    key, number, source_index, refinement, fit_quality, phase_details, phase_metadata,
    *, lattice_flags=None, cifs=None,
) -> CandidateEvidence:
    identities = {
        name: phase_identity(name, (phase_metadata or {}).get(name))
        for name in (phase_details or {})
    }
    if not identities:
        try:
            identities = {
                name: phase_identity(name, (phase_metadata or {}).get(name))
                for name in refinement.lst_data.phases_results
            }
        except Exception:
            identities = {}
    return CandidateEvidence(
        key=key,
        number=number,
        source_index=source_index,
        rwp=_num((fit_quality or {}).get("rwp")),
        gof=_num((fit_quality or {}).get("gof")),
        durbin_watson=_num((fit_quality or {}).get("durbin_watson")),
        identities=identities,
        phase_details=fill_weight_esd(refinement, phase_details),
        refinement=refinement,
        lattice_flags=list(lattice_flags or []),
        reference_lattices=reference_lattices_for(refinement, cifs, list(identities)),
        refined_spacegroups={
            name: _int_or_none(((phase_metadata or {}).get(name) or {}).get("spacegroup_number"))
            for name in identities
        },
    )


def instrument_profile_of(document) -> str | None:
    return (getattr(document, "search_kwargs", None) or {}).get("instrument_profile")


def confidence_for_selection(
    document, selection=None, *, lattice_flags=None, hint_mode: str = "off"
) -> dict | None:
    """Confidence of the final result (``selection`` None/"best") or of one candidate.

    ``selection`` is a candidate source index (``document.results[selection]``). The
    comparison set is the displayed candidates (one per ``candidate_groups`` group), as on
    the task page; a merged-away selection is numbered as its displayed group.
    """
    try:
        from dara.server.api_router import (
            _classified_peak_diagnostics, _counts_like, _fit_quality, _flatten_cifs,
            _matching_candidate_cifs, _phase_refinement_details, _refined_phase_metadata,
            candidate_groups,
        )

        final = getattr(document, "final_result", None)
        displayed: list[CandidateEvidence] = []
        groups = candidate_groups(document)
        for number, group in enumerate(groups, start=1):
            index = group.representative
            cifs, refinement = document.results[index]
            displayed.append(
                build_evidence(
                    f"candidate:{index}", number, index, refinement,
                    _fit_quality(refinement), _phase_refinement_details(refinement),
                    _refined_phase_metadata(refinement), cifs=_flatten_cifs(cifs),
                )
            )
        if selection is None or selection == "best":
            if final is None:
                return None
            refinement, cif_pool, number, source = final, [], None, None
            cif_pool = list(getattr(document, "input_cifs", None) or []) + _matching_candidate_cifs(
                document, final
            )
            flags = lattice_flags
            key = "final"
        else:
            refinement = document.results[selection][1]
            cif_pool = _flatten_cifs(document.results[selection][0])
            number = next(
                (n for n, group in enumerate(groups, start=1) if selection in group.members), None
            )
            source, flags, key = selection, None, f"candidate:{selection}"
        quality = _fit_quality(refinement)
        target = build_evidence(
            key, number, source, refinement, quality, _phase_refinement_details(refinement),
            _refined_phase_metadata(refinement), lattice_flags=flags, cifs=cif_pool,
        )
        diagnostics = _classified_peak_diagnostics(document, refinement, hint_mode=hint_mode)
        return evaluate_confidence(
            target, displayed,
            counts_like=_counts_like(document),
            missing_peaks=(diagnostics.get("counts") or {}).get("missing"),
            search_summary=getattr(document, "search_summary", None),
            instrument_profile=instrument_profile_of(document),
            missing_summary=diagnostics,
        )
    except Exception:
        logger.warning("Document confidence failed", exc_info=True)
        return None


def confidence_for_document(
    document, *, lattice_flags=None, hint_mode: str = "off"
) -> dict | None:
    """Confidence of the final result against all (deduplicated) displayed candidates."""
    return confidence_for_selection(
        document, None, lattice_flags=lattice_flags, hint_mode=hint_mode
    )
