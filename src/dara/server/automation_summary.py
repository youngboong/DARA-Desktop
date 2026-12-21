"""Machine-readable task summaries and unattended automation policies for SDL integration."""

from __future__ import annotations

import logging
import math
import re
from typing import Any

from pymatgen.core import Composition

from dara.server.confidence import phase_identity
from dara.server.failure_summary import summarize_failure

logger = logging.getLogger(__name__)

SCHEMA_VERSION = "1.0"
_LATTICE_KEYS = ("a", "b", "c", "alpha", "beta", "gamma")


def _finite(value: Any, digits: int | None = None) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(num):
        return None
    return round(num, digits) if digits is not None else num


def _normalize_formula(text: str | None) -> str | None:
    if not text or not isinstance(text, str):
        return None
    cleaned = text.strip()
    if not cleaned:
        return None
    try:
        return Composition(cleaned).reduced_formula
    except Exception:
        return cleaned.lower()


def _phase_formula(phase: dict) -> str | None:
    formula = phase.get("formula")
    if isinstance(formula, str) and formula.strip():
        return formula.strip()
    name = str(phase.get("name") or "")
    if not name:
        return None
    ident_formula, _ = phase_identity(name)
    if ident_formula:
        return ident_formula
    head = name.split("_")[0].strip()
    return head or None


def _phase_source(phase_name: str) -> str | None:
    if not phase_name:
        return None
    cod = re.search(r"cod[_-]?(\d+)", phase_name, re.I)
    if cod:
        return f"cod:{cod.group(1)}"
    mp = re.search(r"mp[-_](\d+)", phase_name, re.I)
    if mp:
        return f"mp:mp-{mp.group(1)}"
    return "user"


def _spacegroup_sym(number: int | None) -> str | None:
    if number is None:
        return None
    try:
        from dara.plot import spacegroup_symbol

        return spacegroup_symbol(int(number))
    except Exception:
        return None


def _phase_weight(phase: dict) -> float | None:
    for key in ("wt_pct", "weight_percent", "rir_wt_pct", "rir_weight_percent"):
        val = _finite(phase.get(key))
        if val is not None:
            return val
    return None


def _phase_esd(phase: dict) -> float | None:
    for key in ("esd", "weight_esd_percent"):
        val = _finite(phase.get(key))
        if val is not None:
            return val
    return None


def match_target_phase(
    target_query: str | None,
    phases: list[dict],
    purity_target_pct: float | None = None,
) -> tuple[dict | None, list[dict]]:
    """Match ``target_query`` against extracted ``phases`` by reduced composition.

    Returns ``(target_block, impurities_list)``. When ``target_query`` is empty/None,
    returns ``(None, [])``.
    """
    norm_query = _normalize_formula(target_query)
    if norm_query is None:
        return None, []

    matched: list[dict] = []
    impurities: list[dict] = []
    for phase in phases or []:
        if not isinstance(phase, dict):
            continue
        p_norm = _normalize_formula(_phase_formula(phase))
        if p_norm == norm_query:
            matched.append(phase)
        else:
            impurities.append(phase)

    weights = [_phase_weight(p) for p in matched]
    finite_weights = [w for w in weights if w is not None]
    wt_pct = round(sum(finite_weights), 4) if finite_weights else None

    esd: float | None = None
    if len(matched) == 1:
        esd = _phase_esd(matched[0])
    elif len(matched) > 1:
        esds = [_phase_esd(p) for p in matched]
        if all(e is not None for e in esds):
            esd = round(math.hypot(*esds), 4)

    purity_target = _finite(purity_target_pct)
    purity_met: bool | None = None
    if wt_pct is not None and purity_target is not None:
        purity_met = bool(wt_pct >= purity_target)

    # Order matched names with highest weight first for deterministic primary reporting.
    ranked_matched = sorted(
        matched,
        key=lambda p: (-(_phase_weight(p) if _phase_weight(p) is not None else -1.0), str(p.get("name") or "")),
    )
    matched_names = [str(p["name"]) for p in ranked_matched if p.get("name")]

    target_block = {
        "query": str(target_query).strip(),
        "normalized_formula": norm_query,
        "found": bool(matched),
        "wt_pct": wt_pct,
        "esd": esd,
        "purity_target_pct": purity_target,
        "purity_met": purity_met,
        "matched_phases": matched_names,
    }
    return target_block, impurities


def should_escalate_identification(
    ident_payload: dict,
    target_info: dict | None = None,
    *,
    explained_threshold: float = 0.85,
) -> tuple[bool, list[str]]:
    """Decide whether a completed identification task should escalate to Known-phase Rietveld."""
    reasons: list[str] = []
    payload = ident_payload if isinstance(ident_payload, dict) else {}

    if payload.get("unexplained_peaks"):
        reasons.append("unexplained_peaks")

    phases = payload.get("phases") or []
    if any(isinstance(p, dict) and bool(p.get("alternatives")) for p in phases):
        reasons.append("polymorph_ambiguity")

    explained = _finite(payload.get("explained"))
    if explained is not None and explained < explained_threshold:
        reasons.append("low_explained")

    if isinstance(target_info, dict) and target_info.get("found") is True:
        reasons.append("target_phase_detected")

    return bool(reasons), reasons


def should_fallback_sequential(
    rwp: float | None,
    prev_rwp: float | None,
    n_unexplained_sig: int = 0,
) -> tuple[bool, list[str]]:
    """Decide whether a sequential known-phase handoff should fall back to a full search."""
    reasons: list[str] = []
    rwp_val = _finite(rwp)
    prev_val = _finite(prev_rwp)

    if rwp_val is None:
        reasons.append("no_fit")
    else:
        if rwp_val > 15.0:
            reasons.append("high_rwp")
        if prev_val is not None and (rwp_val - prev_val) > 5.0:
            reasons.append("rwp_jump")

    try:
        sig_count = int(n_unexplained_sig or 0)
    except (TypeError, ValueError):
        sig_count = 0
    if sig_count > 0:
        reasons.append("unexplained_peaks")

    return bool(reasons), reasons


def _extract_lattice(lattice_params: dict | None, spacegroup_number: int | None = None) -> dict | None:
    if not isinstance(lattice_params, dict) or not lattice_params:
        return None
    raw_values: dict[str, float] = {}
    for key in _LATTICE_KEYS:
        entry = lattice_params.get(key)
        if isinstance(entry, dict):
            val = _finite(entry.get("value"), 6)
        else:
            val = _finite(entry, 6)
        if val is not None:
            raw_values[key] = val
    if spacegroup_number is not None and len(raw_values) < len(_LATTICE_KEYS):
        try:
            from dara.server.table_export import lattice_with_symmetry

            filled = lattice_with_symmetry(lattice_params, spacegroup_number)
            for key in _LATTICE_KEYS:
                if key not in raw_values and key in filled:
                    val = _finite(filled[key][0], 6)
                    if val is not None:
                        raw_values[key] = val
        except Exception:
            pass
    return {key: raw_values.get(key) for key in _LATTICE_KEYS} if raw_values else None


def _dedupe(items: list[str]) -> list[str]:
    return list(dict.fromkeys(item for item in items if item))


def _rietveld_phases_from_final(final_result: dict) -> list[dict]:
    phase_details = final_result.get("phase_details") or {}
    phase_metadata = final_result.get("phase_metadata") or {}
    weight_percent = final_result.get("weight_percent") or {}
    names = list(final_result.get("phases") or phase_details.keys())

    out: list[dict] = []
    for name in names:
        name_str = str(name)
        detail = phase_details.get(name_str) or {}
        meta = phase_metadata.get(name_str) or {}
        formula, sg_from_name = phase_identity(name_str, meta)
        sg_num = meta.get("spacegroup_number")
        if sg_num is None:
            sg_num = sg_from_name
        sg_sym = meta.get("spacegroup_symbol") or _spacegroup_sym(sg_num)
        wt_pct = _finite(
            detail.get("weight_percent")
            if detail.get("weight_percent") is not None
            else weight_percent.get(name_str),
            4,
        )
        esd = _finite(detail.get("weight_esd_percent"), 4)
        lattice = _extract_lattice(detail.get("lattice_parameters"), sg_num)
        out.append({
            "name": name_str,
            "formula": formula or name_str.split("_")[0],
            "spacegroup": sg_num,
            "spacegroup_symbol": sg_sym,
            "source": _phase_source(name_str),
            "wt_pct": wt_pct,
            "esd": esd,
            "lattice": lattice,
        })
    return out


def _rietveld_phases_from_stored_summary(stored_summary: dict) -> list[dict]:
    out: list[dict] = []
    for entry in stored_summary.get("phases") or []:
        if not isinstance(entry, dict):
            continue
        name_str = str(entry.get("name") or "")
        if not name_str:
            continue
        sg_num = entry.get("spacegroup_number")
        formula, sg_from_name = phase_identity(name_str)
        if sg_num is None:
            sg_num = sg_from_name
        prov = entry.get("provenance") if isinstance(entry.get("provenance"), dict) else {}
        source = prov.get("database_id")
        if source and prov.get("source") in {"cod", "mp"} and ":" not in str(source):
            source = f"{prov['source']}:{source}"
        out.append({
            "name": name_str,
            "formula": formula or name_str.split("_")[0],
            "spacegroup": sg_num,
            "spacegroup_symbol": _spacegroup_sym(sg_num),
            "source": source or _phase_source(name_str),
            "wt_pct": _finite(entry.get("weight_percent"), 4),
            "esd": _finite(entry.get("weight_esd_percent"), 4),
            "lattice": _extract_lattice(entry.get("lattice"), sg_num),
        })
    return out


def _rietveld_unexplained_peaks(final_result: dict) -> list[Any]:
    diag = final_result.get("peak_diagnostics") or {}
    classified = diag.get("missing_classified")
    if isinstance(classified, list):
        peaks = []
        for item in classified:
            if not isinstance(item, dict):
                continue
            cls = item.get("class")
            if cls in {"significant", "minor"}:
                peaks.append({
                    "two_theta": _finite(item.get("two_theta"), 4),
                    "class": cls,
                    # schema 1.0 key; the value is the fraction of the strongest net peak (``rel_height``)
                    "rel_intensity": _finite(item.get("rel_height"), 4),
                })
        return peaks
    missing = diag.get("missing")
    if isinstance(missing, list):
        return [_finite(v, 4) for v in missing if _finite(v) is not None]
    return []


def _rietveld_reason_codes(verdict: str | None, final_result: dict, cautions: list[dict]) -> list[str]:
    codes: list[str] = []
    if verdict == "no_fit":
        codes.append("no_fit")
    for caution in cautions:
        if isinstance(caution, dict) and caution.get("code"):
            codes.append(str(caution["code"]))
    confidence = final_result.get("confidence") if isinstance(final_result, dict) else None
    if isinstance(confidence, dict):
        phase_conf = confidence.get("phases") or {}
        for assessed in phase_conf.values():
            if not isinstance(assessed, dict):
                continue
            lvl = assessed.get("level")
            if lvl == "weak":
                codes.append("weak_phase")
            elif lvl == "ambiguous":
                codes.append("ambiguous_phase")
            if assessed.get("weight_flag") == "unreliable":
                codes.append("unreliable_weight")
        disp = confidence.get("sample_displacement") or {}
        if disp.get("level") in {"warning", "severe"}:
            codes.append(f"sample_displacement_{disp['level']}")
        bg = confidence.get("broad_background") or {}
        if bg.get("detected"):
            codes.append("broad_background")
    return _dedupe(codes)


def _adopted_fit(record: dict, document, rietveld_summary: dict) -> dict | None:
    """``final_result``-shaped block of the adopted fit as the task page shows it, or ``None``
    (automatic fit adopted, nothing adopted, or the adopted fit no longer exists)."""
    selection = (record.get("review") or {}).get("selection")
    if isinstance(selection, int) and not isinstance(selection, bool):
        # a displayed candidate, or a member merged into one (same phases, other database
        # record), which shows its own Rwp, weights and fit statistics
        for row in rietveld_summary.get("all_results") or []:
            for entry in [row, *(row.get("merged_results") or [])]:
                if isinstance(entry, dict) and entry.get("source_index") == selection:
                    return {**entry, "phases": list(entry.get("highlighted_phases") or [])}
        return None
    if isinstance(selection, str) and selection.startswith("version:") and document is not None:
        try:
            from dara.server.api_router import _adopted_version_record, enrich_version_summary

            version = _adopted_version_record(record)
            if version is None or not isinstance(version.get("summary"), dict):
                return None
            return enrich_version_summary(record, document, version, version["summary"])
        except Exception:  # noqa: BLE001 - the automatic fit is reported instead
            logger.warning("Adopted %s of task %s unavailable", selection, record.get("index"), exc_info=True)
    return None


def _ident_phases_from_payload(ident_data: dict) -> tuple[list[dict], bool]:
    phases: list[dict] = []
    has_alternatives = False
    for phase in ident_data.get("phases") or []:
        if not isinstance(phase, dict):
            continue
        name_str = str(phase.get("name") or "")
        sg_num = phase.get("spacegroup")
        formula = phase.get("formula") or _phase_formula(phase)
        if phase.get("alternatives"):
            has_alternatives = True
        phases.append({
            "name": name_str,
            "formula": formula,
            "spacegroup": sg_num,
            "spacegroup_symbol": phase.get("spacegroup_symbol") or _spacegroup_sym(sg_num),
            "source": phase.get("source") or _phase_source(name_str),
            "wt_pct": None,
            "rir_wt_pct": _finite(phase.get("rir_weight_percent"), 4),
            "explained": _finite(phase.get("explained"), 4),
            "matched": phase.get("matched"),
            "expected": phase.get("expected"),
            "lattice_scale": _finite(phase.get("lattice_scale"), 6),
        })
    return phases, has_alternatives


def _ident_phases_from_document(document, settings: dict) -> tuple[list[dict], float | None, list[Any], bool]:
    alternates = settings.get("alternatives") or []
    phases: list[dict] = []
    has_alternatives = False
    for phase in getattr(document, "phases", None) or []:
        if not isinstance(phase, dict):
            continue
        name_str = str(phase.get("name") or "")
        sg_num = phase.get("spacegroup")
        src = phase.get("source") or _phase_source(name_str)
        if any(isinstance(a, dict) and a.get("of") == src for a in alternates):
            has_alternatives = True
        phases.append({
            "name": name_str,
            "formula": phase.get("formula") or _phase_formula(phase),
            "spacegroup": sg_num,
            "spacegroup_symbol": _spacegroup_sym(sg_num),
            "source": src,
            "wt_pct": None,
            "rir_wt_pct": None,
            "explained": _finite(phase.get("explained"), 4),
            "matched": phase.get("matched"),
            "expected": phase.get("expected"),
            "lattice_scale": _finite(phase.get("lattice_scale"), 6),
        })
    explained = _finite(getattr(document, "explained", None), 4)
    raw_unexplained = document.__dict__.get("unexplained_peaks") if hasattr(document, "__dict__") else None
    unexplained = [
        [_finite(pk[0], 4), _finite(pk[1], 4)]
        for pk in (raw_unexplained or [])
        if isinstance(pk, (list, tuple)) and len(pk) >= 2
    ]
    return phases, explained, unexplained, has_alternatives


def build_machine_summary(
    task_record: dict,
    *,
    document=None,
    identification_data: dict | None = None,
    rietveld_summary: dict | None = None,
) -> dict:
    """Build a flat, deterministic, JSON-serializable summary of any task record."""
    record = task_record if isinstance(task_record, dict) else {}
    job_dict = record.get("job") if isinstance(record.get("job"), dict) else {}
    metadata = job_dict.get("metadata") if isinstance(job_dict.get("metadata"), dict) else {}
    settings = metadata.get("submission_settings") if isinstance(metadata.get("submission_settings"), dict) else {}
    series_meta = metadata.get("series") if isinstance(metadata.get("series"), dict) else {}
    stored_summary = record.get("summary") if isinstance(record.get("summary"), dict) else {}
    review = record.get("review") if isinstance(record.get("review"), dict) else {}

    status = record.get("status")
    analysis_mode = (
        settings.get("analysis_mode")
        or (identification_data or {}).get("analysis_mode")
        or (rietveld_summary or {}).get("analysis_mode")
        or stored_summary.get("analysis_mode")
        or ((job_dict.get("function_kwargs") or {}).get("analysis_mode") if isinstance(job_dict.get("function_kwargs"), dict) else None)
    )
    filename = settings.get("filename") or job_dict.get("name")
    external_id = record.get("external_id") or settings.get("external_id") or None
    idempotency_key = record.get("idempotency_key") or settings.get("idempotency_key") or None

    adopted = review.get("selection") if review.get("selection") is not None else review.get("adopted")
    auto_adopted = bool(review.get("auto_adopted", False))

    target_query = settings.get("target_phase")
    target_purity_pct = _finite(settings.get("target_purity_pct"))

    base = {
        "schema_version": SCHEMA_VERSION,
        "task_id": record.get("index"),
        "uuid": record.get("uuid"),
        "filename": filename,
        "external_id": external_id,
        "idempotency_key": idempotency_key,
        "analysis_mode": analysis_mode,
        "status": status,
        "verdict": None,
        "needs_human_review": status in {"FIZZLED", "CANCELLED"},
        "adopted": adopted,
        "auto_adopted": auto_adopted,
        "rwp": None,
        "gof": None,
        "explained": None,
        "target_phase": None,
        "phases": [],
        "impurities": [],
        "unexplained_peaks": [],
        "reason_codes": [],
        "cautions": [],
        "escalated_to_task_id": record.get("escalated_to_task_id"),
        "escalation_reasons": list(record.get("escalation_reasons") or []),
        "fallback_from_sequential": bool(series_meta.get("fallback_from_sequential", False)),
        "fallback_reasons": list(series_meta.get("fallback_reasons") or []),
        "auto_retries": int(record.get("auto_retries") or 0),
        "error": str(record["error"]) if record.get("error") else None,
    }

    if status != "COMPLETED":
        if status == "FIZZLED" and base["error"]:
            failure = summarize_failure(base["error"])
            if failure and failure.get("code"):
                base["reason_codes"] = [str(failure["code"])]
        return base

    is_ident = (
        identification_data is not None
        or analysis_mode == "identification"
        or getattr(document, "analysis_mode", None) == "identification"
    )

    if is_ident:
        if identification_data is not None:
            phases, has_alternatives = _ident_phases_from_payload(identification_data)
            explained = _finite(identification_data.get("explained"), 4)
            raw_peaks = identification_data.get("unexplained_peaks") or []
            unexplained = [
                [_finite(pk[0], 4), _finite(pk[1], 4)]
                if isinstance(pk, (list, tuple)) and len(pk) >= 2
                else pk
                for pk in raw_peaks
            ]
        elif document is not None:
            phases, explained, unexplained, has_alternatives = _ident_phases_from_document(document, settings)
        else:
            # Lightweight summary from stored task summary without loading the full result document.
            phases = [
                {
                    "name": str(p.get("name") or ""),
                    "formula": _phase_formula(p),
                    "spacegroup": p.get("spacegroup_number"),
                    "spacegroup_symbol": _spacegroup_sym(p.get("spacegroup_number")),
                    "source": _phase_source(str(p.get("name") or "")),
                    "wt_pct": None,
                    "rir_wt_pct": None,
                    "explained": None,
                    "matched": None,
                    "expected": None,
                    "lattice_scale": None,
                }
                for p in (stored_summary.get("phases") or [])
                if isinstance(p, dict) and p.get("name")
            ]
            explained = None
            unexplained = []
            has_alternatives = bool(settings.get("alternatives"))

        reason_codes: list[str] = []
        if unexplained:
            reason_codes.append("unexplained_peaks")
        if has_alternatives:
            reason_codes.append("polymorph_ambiguity")
        if explained is not None and explained < 0.85:
            reason_codes.append("low_explained")

        target_block, impurities = match_target_phase(target_query, phases, target_purity_pct)
        base.update({
            "analysis_mode": "identification",
            "verdict": "identification",
            "needs_human_review": bool(unexplained or has_alternatives or (explained is not None and explained < 0.85)),
            "explained": explained,
            "target_phase": target_block,
            "phases": phases,
            "impurities": impurities,
            "unexplained_peaks": unexplained,
            "reason_codes": reason_codes,
            "cautions": [],
        })
        return base

    # Rietveld COMPLETED task
    if rietveld_summary is None and document is not None:
        from dara.server.api_router import summarize_document

        rietveld_summary = summarize_document(record, document, persist_summary=False)

    if isinstance(rietveld_summary, dict):
        final_result = rietveld_summary.get("final_result")
        if isinstance(final_result, dict) and not rietveld_summary.get("no_result"):
            final_result = _adopted_fit(record, document, rietveld_summary) or final_result
        if rietveld_summary.get("no_result") or not isinstance(final_result, dict):
            verdict = "no_fit"
            rwp = None
            gof = None
            phases = []
            cautions = []
            unexplained = []
            reason_codes = ["no_fit"]
        else:
            fit_quality = final_result.get("fit_quality") or {}
            rwp = _finite(
                final_result.get("rwp") if final_result.get("rwp") is not None else fit_quality.get("rwp"),
                4,
            )
            gof = _finite(fit_quality.get("gof"), 4)
            phases = _rietveld_phases_from_final(final_result)
            cautions = [dict(c) for c in (final_result.get("cautions") or []) if isinstance(c, dict)]
            unexplained = _rietveld_unexplained_peaks(final_result)
            conf_level = ((final_result.get("confidence") or {}).get("overall") or {}).get("level")
            if conf_level in {"high", "check", "expert"}:
                verdict = conf_level
            elif not phases:
                verdict = "no_fit"
            else:
                verdict = "check"
            reason_codes = _rietveld_reason_codes(verdict, final_result, cautions)
    else:
        # Lightweight path from worker_store's cached compact summary
        rwp = _finite(
            stored_summary.get("final_rwp")
            if stored_summary.get("final_rwp") is not None
            else stored_summary.get("best_rwp"),
            4,
        )
        gof = _finite(stored_summary.get("gof"), 4)
        phases = _rietveld_phases_from_stored_summary(stored_summary)
        conf_level = stored_summary.get("confidence_overall")
        if conf_level in {"high", "check", "expert"}:
            verdict = conf_level
        elif stored_summary and rwp is None and not phases:
            verdict = "no_fit"
        else:
            verdict = None
        cautions = []
        unexplained = []
        reason_codes = ["no_fit"] if verdict == "no_fit" else []

    target_block, impurities = match_target_phase(target_query, phases, target_purity_pct)
    base.update({
        "verdict": verdict,
        "needs_human_review": verdict != "high",
        "rwp": rwp,
        "gof": gof,
        "target_phase": target_block,
        "phases": phases,
        "impurities": impurities,
        "unexplained_peaks": unexplained,
        "reason_codes": reason_codes,
        "cautions": cautions,
    })
    return base
