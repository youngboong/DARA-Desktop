"""Human review and self-contained, printable result summaries.

Review metadata belongs to the task record, not the immutable fit output: adopting
a chemically plausible candidate never changes the minimum-Rwp result.
"""

from __future__ import annotations

import asyncio
import base64
import json
import math
import re
from datetime import datetime, timezone
from html import escape
from typing import Annotated, Literal, Optional

import numpy as np
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field, StrictInt, StringConstraints

from dara.server import quick_refine, versions
from dara.server.utils import download_name, get_worker_store, not_completed_detail

router = APIRouter(prefix="/api")


class ReviewUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    selection: (
        Literal["best"]
        | StrictInt
        | Annotated[str, StringConstraints(pattern=r"^version:[1-9]\d{0,5}$")]
        | None
    ) = None
    notes: str = Field(default="", max_length=10000)
    # Who adopts (no login: the name the client remembers, e.g. from the Submit form); never the submitter.
    adopted_by: Optional[str] = Field(default=None, max_length=120)


async def _load_completed_task(task_id: int):
    """``(task, document)`` of a COMPLETED task; the decoded document is cached."""
    try:
        return await quick_refine.load_completed(task_id)
    except HTTPException as error:
        if error.status_code != 409:
            raise
        with get_worker_store() as store:
            record = store.query_one({"index": task_id})
        if record is None:
            raise
        raise HTTPException(409, not_completed_detail(record.get("status"))) from error


ADOPTION_HISTORY_MAX = 20


def _review_metadata(task: dict) -> dict:
    """Review payload; ``adopted_*``/``previous``/``history`` are absent from older records."""
    review = task.get("review") or {}
    return {
        "selection": review.get("selection"),
        "notes": review.get("notes", ""),
        "updated_at": review.get("updated_at"),
        "adopted_at": review.get("adopted_at"),
        "adopted_by": review.get("adopted_by"),
        "previous": review.get("previous"),
        "history": list(review.get("history") or []),
    }


def _select_refinement(document, selection, task=None):
    return _resolve(document, selection, task)[0]


def _resolve(document, selection, task=None):
    """``versions.resolve_refinement`` with the legacy 422 for non-selection values."""
    if selection is not None and (
        isinstance(selection, bool) or not isinstance(selection, (int, str))
    ):
        raise HTTPException(422, "Selection must be 'best' or a candidate source index")
    if isinstance(selection, int) and selection < 0:
        raise HTTPException(404, "Search result index out of range")
    return versions.resolve_refinement(document, task, selection)


@router.get("/task/{task_id}/review")
async def get_review(task_id: int):
    return _review_metadata(quick_refine.completed_task(task_id))


QUICK_CHECK_MESSAGE = (
    "This version is a quick check with the base phases fixed. "
    "Use \"Refine all phases\" and adopt or report that version instead."
)


def _refuse_quick_check(task: dict, selection) -> None:
    """409 for a fast Add-phase version: it is not a final fit (adopt or report the full one)."""
    if not _is_version_selection(selection):
        return
    record = versions.load_version(task["uuid"], versions.parse_selection(selection)[1], light=True)
    if versions.is_quick_check(record):
        raise HTTPException(409, QUICK_CHECK_MESSAGE)


UNDETERMINED_MESSAGE = (
    "This version cannot be adopted: a lattice parameter is not determined by the data "
    "(the refinement was degenerate). Adopt another fit."
)


def _refuse_undetermined(task: dict, selection) -> None:
    """409 for a version whose refined cell the data did not determine (``undetermined_lattice``)."""
    from dara.server.fit_cautions import undetermined_lattice

    if not _is_version_selection(selection):
        return
    record = versions.load_version(task["uuid"], versions.parse_selection(selection)[1], light=True)
    if undetermined_lattice(((record or {}).get("summary") or {}).get("phase_details")):
        raise HTTPException(409, UNDETERMINED_MESSAGE)


@router.put("/task/{task_id}/review")
async def save_review(task_id: int, update: ReviewUpdate):
    task, document = await _load_completed_task(task_id)
    selection = update.selection
    if isinstance(selection, str) and selection.startswith("version:"):
        parsed = versions.parse_selection(selection)
        selection = "best" if parsed == "best" else versions.format_selection(parsed)
        _refuse_quick_check(task, selection)
        if selection != (task.get("review") or {}).get("selection"):  # notes of an earlier adoption still save
            _refuse_undetermined(task, selection)
    if selection is not None:
        _select_refinement(document, selection, task)
    now = datetime.now(timezone.utc).isoformat()
    # Reload immediately before writing, preserving any unrelated task metadata.
    with get_worker_store() as store:
        current = store.query_one({"index": task_id})
        if current is None or current.get("uuid") != task.get("uuid"):
            raise HTTPException(404, "Task no longer exists")
        old = current.get("review") or {}
        review = {
            "selection": selection,
            "notes": update.notes,
            "updated_at": now,
            "adopted_at": old.get("adopted_at"),
            "adopted_by": old.get("adopted_by"),
            "previous": old.get("previous"),
            "history": list(old.get("history") or []),
        }
        if old.get("selection") != selection:
            current["summary"] = None  # the results list shows the adopted fit: summarize again
            # No login: only the name the request gives (None when it gives none).
            user = (update.adopted_by or "").strip() or None
            if old.get("selection") is not None:
                review["previous"] = {
                    "selection": old.get("selection"),
                    "adopted_at": old.get("adopted_at") or old.get("updated_at"),
                    "adopted_by": old.get("adopted_by"),
                }
            review["adopted_at"], review["adopted_by"] = (now, user) if selection is not None else (None, None)
            review["history"] = (
                review["history"] + [{"selection": selection, "at": now, "by": user}]
            )[-ADOPTION_HISTORY_MAX:]
        current["review"] = review
        store.update(current)
    return _review_metadata(current)


def _number(value, digits=5) -> str:
    if value is None:
        return "—"
    try:
        numeric = float(value)
    except (TypeError, ValueError):
        return "—"
    return f"{numeric:.{digits}g}" if math.isfinite(numeric) else "—"


def _parameter(value: dict) -> str:
    raw = value.get("value")
    uncertainty = value.get("esd")
    text = _number(raw, 8)
    if uncertainty is not None and math.isfinite(float(uncertainty)):
        text += f" ± {_number(abs(float(uncertainty)), 2)}"
    return text + ("°" if value.get("unit") == "deg" else f" {value.get('unit', '')}")


def _table(headers: list[str], rows: list[list[str]]) -> str:
    return (
        "<table><thead><tr>"
        + "".join(f"<th>{escape(header)}</th>" for header in headers)
        + "</tr></thead><tbody>"
        + "".join("<tr>" + "".join(f"<td>{cell}</td>" for cell in row) + "</tr>" for row in rows)
        + "</tbody></table>"
    )


def _provenance(phase_name: str) -> str:
    from dara.server.table_export import provenance

    label, url = provenance(phase_name)
    if url:
        return f'<a href="{escape(url, quote=True)}">{escape(label)}</a>'
    return escape(label)


def _fit_svg(refinement, excluded_ranges=None) -> str:
    """Render full-resolution vectors, retaining narrow peaks and residuals."""
    data = refinement.plot_data
    x = np.asarray(data.x, dtype=float)
    observed = np.asarray(data.y_obs, dtype=float)
    calculated = np.asarray(data.y_calc, dtype=float)
    background = np.asarray(data.y_bkg, dtype=float)
    finite_x = x[np.isfinite(x)]
    if finite_x.size < 2:
        return "<p>Fit plot unavailable.</p>"
    low, high = float(finite_x.min()), float(finite_x.max())
    if high <= low:
        return "<p>Fit plot unavailable.</p>"
    values = np.concatenate((observed, calculated, background))
    values = values[np.isfinite(values)]
    y_low = min(0.0, float(values.min())) if values.size else 0.0
    y_high = max(float(values.max()), y_low + 1) if values.size else 1.0
    residual = observed - calculated
    finite_residual = residual[np.isfinite(residual)]
    r_max = max(float(np.max(np.abs(finite_residual))), 1.0) if finite_residual.size else 1.0
    left, right, top, bottom, r_top, r_bottom = 82, 1060, 50, 345, 410, 510
    scale_x = lambda value: left + (value - low) / (high - low) * (right - left)
    scale_y = lambda value: bottom - (value - y_low) / (y_high - y_low) * (bottom - top)
    scale_r = lambda value: (r_top + r_bottom) / 2 - value / r_max * (r_bottom - r_top) / 2
    steps = np.diff(finite_x)
    positive_steps = steps[steps > 0]
    gap_limit = float(np.median(positive_steps)) * 3 if positive_steps.size else float("inf")

    def path(values, scale):
        points, connected, previous_x = [], False, None
        for angle, value in zip(x, values):
            if not np.isfinite(angle) or not np.isfinite(value):
                connected = False
                continue
            if previous_x is not None and angle - previous_x > gap_limit:
                connected = False
            points.append(f"{'L' if connected else 'M'}{scale_x(angle):.2f},{scale(value):.2f}")
            connected, previous_x = True, angle
        return " ".join(points)

    out = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1100 565" role="img" aria-label="Observed and calculated diffraction patterns with separate difference panel">', '<rect width="1100" height="565" fill="white"/>']
    for label, color, label_x in (("Observed", "#111827", 82), ("Calculated", "#dc2626", 250), ("Background", "#94a3b8", 430), ("Difference (Obs − calc)", "#2563eb", 625)):
        out.append(f'<line x1="{label_x}" x2="{label_x + 25}" y1="20" y2="20" stroke="{color}" stroke-width="2"/><text x="{label_x + 32}" y="25" font-size="14">{label}</text>')
    for y0, y1 in ((top, bottom), (r_top, r_bottom)):
        out.append(f'<rect x="{left}" y="{y0}" width="{right-left}" height="{y1-y0}" fill="none" stroke="#64748b"/>')
        for interval in excluded_ranges or []:
            try:
                start, end = map(float, interval)
            except (TypeError, ValueError):
                continue
            if not np.isfinite([start, end]).all() or end <= low or start >= high:
                continue
            x0, x1 = scale_x(max(low, start)), scale_x(min(high, end))
            if x1 > x0:
                out.append(f'<rect x="{x0:.2f}" y="{y0}" width="{x1-x0:.2f}" height="{y1-y0}" fill="#e2e8f0"><title>Excluded from refinement</title></rect>')
    for y_values, scale, color in ((observed, scale_y, "#111827"), (calculated, scale_y, "#dc2626"), (background, scale_y, "#94a3b8"), (residual, scale_r, "#2563eb")):
        out.append(f'<path d="{path(y_values, scale)}" fill="none" stroke="{color}" stroke-width="1"/>')
    for value in np.linspace(low, high, 7):
        px = scale_x(value)
        for y_end in (bottom, r_bottom):
            out.append(f'<path d="M{px:.2f},{y_end}v6" stroke="#64748b"/><text x="{px:.2f}" y="{y_end+23}" text-anchor="middle" font-size="12">{value:.2f}</text>')
    for value in np.linspace(y_low, y_high, 5):
        out.append(f'<text x="{left-8}" y="{scale_y(value)+4:.2f}" text-anchor="end" font-size="12">{value:.4g}</text>')
    for value in (-r_max, 0, r_max):
        out.append(f'<text x="{left-8}" y="{scale_r(value)+4:.2f}" text-anchor="end" font-size="12">{value:.4g}</text>')
    out.extend((f'<line x1="{left}" x2="{right}" y1="{scale_r(0)}" y2="{scale_r(0)}" stroke="#94a3b8" stroke-dasharray="3 3"/>', '<text x="570" y="390" text-anchor="middle" font-size="14">2θ (°)</text>', '<text x="570" y="553" text-anchor="middle" font-size="14">2θ (°)</text>', '<text x="18" y="200" text-anchor="middle" transform="rotate(-90 18 200)" font-size="14">Intensity</text>', '<text x="18" y="460" text-anchor="middle" transform="rotate(-90 18 460)" font-size="14">Obs − calc</text>', '</svg>'))
    return "".join(out)


def _public_settings(value):
    """Never put API credentials into a portable report."""
    if isinstance(value, dict):
        return {
            key: "[redacted]" if re.search(r"api.?key|token|password|secret", str(key), re.I) else _public_settings(item)
            for key, item in value.items()
        }
    if isinstance(value, (list, tuple)):
        return [_public_settings(item) for item in value]
    return value


async def _render_report(task_id: int, task: dict, document, selection, review: dict, hkl: bool = False) -> str:
    # Local import lets the application register this router without import cycles.
    from dara.server.report.builder import build_report_html

    if getattr(document, "analysis_mode", None) == "identification":  # search-match result, no refinement
        from dara.server.api_router import _measured_peak_rows_of, _peak_rows_of, _rir_of
        from dara.server.report.builder import build_identification_report_html

        _resolve(document, selection, task)  # only the result itself ("best") exists
        peak_rows = await _peak_rows_of(task_id, None)
        _, observed, *_, scherrer = await _measured_peak_rows_of(task_id, None, peak_rows=peak_rows)
        rir = (await _rir_of(task_id, None, observed=observed, peak_rows=peak_rows))[3]
        return build_identification_report_html(
            task_id, task, document, review, observed=observed, scherrer=scherrer, rir=rir, hkl_labels=hkl,
        )

    if _is_version_selection(selection):
        number = versions.parse_selection(selection)[1]
        record = versions.load_version(task["uuid"], number)
        view = versions.document_view(document, task, record)
        label = f"Version {number} \u2014 {record.get('label') or 'Re-refinement'}"
        job_view = versions.version_job_view(task, f"v{number}", record.get("overrides"))
        return build_report_html(
            task_id, job_view, view, "best", review,
            selection_label=label, selection_key=f"version:{number}", hkl_labels=hkl,
        )
    return build_report_html(task_id, task, document, selection, review, hkl_labels=hkl)


def _report_selection(idx, best: bool, review: dict, sel: str | None = None):
    """Precedence: ``idx`` > ``best`` > ``sel`` > the adopted review selection."""
    sel = sel if isinstance(sel, str) else None  # direct calls leave the Query default object
    if idx is not None and best:
        raise HTTPException(422, "Choose either idx or best, not both")
    if idx is not None:
        return idx
    if best:
        return "best"
    if sel is not None:
        return versions.format_selection(versions.parse_selection(sel))
    return review["selection"] if review["selection"] is not None else "best"


def _is_version_selection(selection) -> bool:
    return isinstance(selection, str) and selection.startswith("version:")


def _download_selection(selection):
    """Selection argument of ``download_name`` (``None`` for the final fit)."""
    return None if selection == "best" else selection


@router.get("/task/{task_id}/report")
async def download_report(
    task_id: int,
    idx: int | None = Query(None, ge=0),
    best: bool = False,
    sel: str | None = Query(None),
    hkl: bool = False,
):
    if idx is not None and best:
        raise HTTPException(422, "Choose either idx or best, not both")
    task, document = await _load_completed_task(task_id)
    review = _review_metadata(task)
    selection = _report_selection(idx, best, review, sel)
    _refuse_quick_check(task, selection)
    html = await _render_report(task_id, task, document, selection, review, hkl is True)
    filename = download_name(
        task_id, task["job"]["name"], "report", _download_selection(selection), "html"
    )
    return Response(
        html,
        media_type="text/html",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/task/{task_id}/report.zip")
async def download_report_bundle(
    task_id: int,
    idx: int | None = Query(None, ge=0),
    best: bool = False,
    sel: str | None = Query(None),
    hkl: bool = False,
):
    """The report as PDF (printed by a local Edge/Chrome) and as an editable Word file, in one ZIP.

    Without a browser to print with, the HTML report takes the PDF's place.
    """
    import io
    import zipfile

    from starlette.concurrency import run_in_threadpool

    from dara.server.api_router import _counts_like
    from dara.server.report.export import html_to_docx, html_to_pdf
    from dara.server.report.figures import fit_figure

    if idx is not None and best:
        raise HTTPException(422, "Choose either idx or best, not both")
    task, document = await _load_completed_task(task_id)
    review = _review_metadata(task)
    selection = _report_selection(idx, best, review, sel)
    _refuse_quick_check(task, selection)
    html = await _render_report(task_id, task, document, selection, review, hkl is True)
    try:
        from dara.plot import display_formulas_scope
        from dara.server.display_formula import task_display_formulas

        refinement, meta = _resolve(document, selection, task)
        formulas = task_display_formulas(document, task.get("uuid"))

        def _render_bundle_figure() -> bytes:
            with display_formulas_scope(formulas):
                return fit_figure(
                    refinement, fmt="png", dpi=300, width_mm=170,
                    excluded_ranges=(meta.get("refinement_params") or {}).get("excluded_ranges"),
                    counts_like=_counts_like(document), hkl_labels=hkl is True,
                    peaks="hkl" if hkl is True else "none",
                    annotations=task.get("annotations"),
                    radiation=figure_radiation(document),
                )

        figure_png = await asyncio.to_thread(_render_bundle_figure)
    except Exception:  # noqa: BLE001 - the Word file is written without the figure
        figure_png = None
    pdf = await run_in_threadpool(html_to_pdf, html)
    docx = await run_in_threadpool(html_to_docx, html, figure_png)

    def name(ext: str) -> str:
        return download_name(task_id, task["job"]["name"], "report", _download_selection(selection), ext)

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        if pdf:
            archive.writestr(name("pdf"), pdf)
        else:
            archive.writestr(name("html"), html)
        archive.writestr(name("docx"), docx)
    return Response(
        buffer.getvalue(),
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{name("zip")}"',
            "X-Content-Type-Options": "nosniff",
        },
    )


_FIGURE_MEDIA = {"png": "image/png", "svg": "image/svg+xml", "pdf": "application/pdf"}


def figure_radiation(document) -> str | None:
    """Radiation named in a figure's 2θ axis title ("Cu Kα"), from the task's wavelength setting."""
    from dara.server.report.figures import radiation_text

    return radiation_text((getattr(document, "search_kwargs", None) or {}).get("wavelength"))


def figure_references(document, refinement, names=None) -> dict:
    """``{phase: (2θ, relative intensity)}`` of the reference strips of a series figure: the
    calculated pattern of each phase's database structure at the task's Kα1 wavelength. A phase whose
    structure is not at hand is left out (its strip then shows the reflections of the result)."""
    import logging

    from dara.server.api_router import _reference_pool
    from dara.server.report.figures import reference_lines

    try:
        from dara.search.candidate_cost import wavelength_angstrom

        wavelength = wavelength_angstrom((getattr(document, "search_kwargs", None) or {}).get("wavelength", "Cu"))
        x = np.asarray(refinement.plot_data.x, dtype=float)
        low, high = float(np.nanmin(x)), float(np.nanmax(x))
        from pathlib import Path

        pool = {Path(str(getattr(cif, "filename", "") or "")).name.removesuffix(".cif"): cif
                for cif in _reference_pool(document, refinement)}
    except Exception:  # noqa: BLE001 - the figure is drawn with the result's reflections
        logging.getLogger(__name__).debug("Reference strips unavailable", exc_info=True)
        return {}
    out = {}
    for name in names if names is not None else list(refinement.lst_data.phases_results):
        cif = pool.get(str(name))
        if cif is None:
            continue
        try:
            out[name] = reference_lines(cif.to_structure(), wavelength, low, high)
        except Exception:  # noqa: BLE001
            logging.getLogger(__name__).debug("Reference pattern of %s failed", name, exc_info=True)
    return out


class FigureInteractiveRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")

    format: Literal["preview", "png", "svg", "pdf"] = "preview"
    preview_format: Literal["svg", "png"] = "svg"
    include_reflections: bool = True
    idx: int | None = Field(default=None, ge=0)
    best: bool = False
    dpi: int = 600
    width_mm: float = 170
    sel: str | None = None
    hkl: bool = False
    peaks: Literal["hkl", "symbols", "none"] = "hkl"
    names: Literal["legend", "strips", "yaxis"] = "legend"
    bars: bool = True
    two_theta_min: float | None = None
    two_theta_max: float | None = None
    custom: dict | None = None


async def _render_task_figure(
    task_id: int,
    fmt: str,
    *,
    idx: int | None = None,
    best: bool = False,
    dpi: int = 600,
    width_mm: float = 170,
    sel: str | None = None,
    hkl: bool = False,
    peaks: str = "hkl",
    names: str = "legend",
    bars: bool = True,
    two_theta_min: float | None = None,
    two_theta_max: float | None = None,
    custom: dict | None = None,
    with_meta: bool = False,
    include_reflections: bool = True,
):
    if fmt not in _FIGURE_MEDIA:
        raise HTTPException(404, "Unsupported figure format; use png, svg or pdf")
    if idx is not None and best:
        raise HTTPException(422, "Choose either idx or best, not both")
    lo = float(two_theta_min) if isinstance(two_theta_min, (int, float)) and not isinstance(two_theta_min, bool) else None
    hi = float(two_theta_max) if isinstance(two_theta_max, (int, float)) and not isinstance(two_theta_max, bool) else None
    if lo is not None and hi is not None and hi <= lo:
        raise HTTPException(422, "two_theta_max must be greater than two_theta_min")
    task, document = await _load_completed_task(task_id)
    review = _review_metadata(task)
    selection = _report_selection(idx, best, review, sel)
    refinement, meta = _resolve(document, selection, task)
    from dara.server.api_router import _counts_like
    from dara.server.report.figures import DPI_RANGE, WIDTH_MM_RANGE, _crop_window, fit_figure

    window = None
    if lo is not None or hi is not None:
        x = np.asarray(refinement.plot_data.x, dtype=float)
        x = x[np.isfinite(x)]
        if x.size >= 2:  # data without a usable range: the renderer says so
            try:
                window = _crop_window(float(x.min()), float(x.max()), lo, hi)
            except ValueError:
                window = None
            if window is None or np.count_nonzero((x >= window[0]) & (x <= window[1])) < 2:
                raise HTTPException(
                    422, f"Choose a 2θ window inside the measured range {x.min():.2f}–{x.max():.2f}°."
                )
    excluded = (meta.get("refinement_params") or {}).get("excluded_ranges")
    counts_like = _counts_like(document)
    radiation = figure_radiation(document)
    annotations = task.get("annotations")
    meta_out: dict | None = {} if with_meta else None

    from dara.plot import display_formulas_scope
    from dara.server.display_formula import task_display_formulas

    formulas = task_display_formulas(document, task.get("uuid"))

    def _render() -> bytes:
        with display_formulas_scope(formulas):
            return fit_figure(
                refinement, fmt=fmt, dpi=dpi, width_mm=width_mm, excluded_ranges=excluded,
                counts_like=counts_like, hkl_labels=hkl is True, annotations=annotations,
                radiation=radiation,
                peaks=peaks, names=names, bars=bars,
                two_theta_min=lo, two_theta_max=hi,
                custom=custom, meta_out=meta_out,
                include_reflections=include_reflections,
            )

    try:
        content = await asyncio.to_thread(_render)
    except Exception as exc:
        raise HTTPException(500, f"Figure rendering failed: {exc}") from exc

    kind = f"figure_{min(max(float(width_mm), WIDTH_MM_RANGE[0]), WIDTH_MM_RANGE[1]):g}mm"
    if window is not None:
        kind += f"_{round(window[0], 2):g}-{round(window[1], 2):g}deg"
    if getattr(refinement.plot_data, "y_calc", None) is None:  # an identification: its own style options
        kind += {"symbols": "_symbols", "none": "_nolabels"}.get(peaks, "")
        kind += (f"_{names}" if names in {"strips", "yaxis"} else "") if bars else "_nobars"
    else:
        if hkl is not True:
            kind += "_nolabels"
        if names in {"strips", "yaxis"}:
            kind += f"_{names}"
    if fmt == "png":
        kind += f"_{min(max(int(dpi), DPI_RANGE[0]), DPI_RANGE[1])}dpi"
    filename = download_name(task_id, task["job"]["name"], kind, _download_selection(selection), fmt)
    return content, meta_out, filename


@router.get("/task/{task_id}/figure.{fmt}")
async def download_figure(
    task_id: int,
    fmt: str,
    idx: int | None = Query(None, ge=0),
    best: bool = False,
    dpi: int = 600,
    width_mm: float = 170,
    sel: str | None = Query(None),
    hkl: bool = False,
    peaks: Literal["hkl", "symbols", "none"] = "hkl",
    names: Literal["legend", "strips", "yaxis"] = "legend",
    bars: bool = True,
    two_theta_min: float | None = Query(None),
    two_theta_max: float | None = Query(None),
):
    """Publication-style fit figure (PNG, SVG or PDF) of the selected refinement; ``width_mm`` about
    85 for a single journal column, 170 for a double one. ``names`` selects phase-label placement
    (``legend``, ``strips`` or ``yaxis``)."""
    content, _, filename = await _render_task_figure(
        task_id, fmt, idx=idx, best=best, dpi=dpi, width_mm=width_mm, sel=sel,
        hkl=hkl, peaks=peaks, names=names, bars=bars,
        two_theta_min=two_theta_min, two_theta_max=two_theta_max,
    )
    return Response(
        content,
        media_type=_FIGURE_MEDIA[fmt],
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, max-age=60",
        },
    )


@router.post("/task/{task_id}/figure-interactive")
async def interactive_figure(task_id: int, body: FigureInteractiveRequest):
    """Render an editable figure with live preview metadata (``format='preview'``) or download binary."""
    is_preview = body.format == "preview"
    use_png_preview = is_preview and body.preview_format == "png"
    render_fmt = "png" if use_png_preview else ("svg" if is_preview else body.format)
    render_dpi = (220 if body.width_mm < 120 else 170) if use_png_preview else body.dpi
    content, meta_out, filename = await _render_task_figure(
        task_id, render_fmt,
        idx=body.idx, best=body.best, dpi=render_dpi, width_mm=body.width_mm, sel=body.sel,
        hkl=body.hkl, peaks=body.peaks, names=body.names, bars=body.bars,
        two_theta_min=body.two_theta_min, two_theta_max=body.two_theta_max,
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
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Content-Type-Options": "nosniff",
        },
    )
