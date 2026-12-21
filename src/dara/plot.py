from __future__ import annotations

from contextlib import contextmanager
from contextvars import ContextVar
from functools import lru_cache
from typing import TYPE_CHECKING
from html import escape
import re

import numpy as np
import plotly.graph_objects as go

if TYPE_CHECKING:
    from dara.result import RefinementResult


@lru_cache(maxsize=512)
def cached_spacegroup(number: int):
    """Memoized ``SpaceGroup.from_int_number`` (building a cubic group takes seconds).

    The returned object is shared: callers must only read it.
    """
    from pymatgen.symmetry.groups import SpaceGroup

    return SpaceGroup.from_int_number(number)


def spacegroup_symbol(number) -> str:
    """Hermann-Mauguin symbol of a space-group number (``ValueError`` when invalid)."""
    return cached_spacegroup(int(number)).symbol


def spacegroup_tokens(symbol) -> list[tuple[str, str]]:
    """Hermann-Mauguin symbol as International Tables print it, in ``(kind, text)`` pieces: ``italic``
    (lattice, mirror and glide letters), ``digit`` (upright), ``bar`` (rotoinversion digit, overbar),
    ``screw`` (subscript of the preceding digit) and ``slash``. Accepts ``Fd-3m``, ``P6_3/mmc``,
    ``P63/mmc``, ``R-3m:H``; full monoclinic ``C12/c1`` is shortened to ``C2/c``."""
    text = re.sub(r"[\s:].*$", "", str(symbol or "").strip())
    if "_" not in text:  # "P63/mmc": which digits are screw components only the symbol table knows (P312 ≠ P3₁2)
        table = _screw_symbols()
        text = table.get(text) or table.get(f"{text[:1]}1{text[1:]}1", text)  # P21/c: as P121/c1
    text = re.sub(r"^([A-Z])1(.+)1$", r"\1\2", text)
    pieces: list[tuple[str, str]] = []
    index = 0
    while index < len(text):
        char, following = text[index], text[index + 1] if index + 1 < len(text) else ""
        if char in "-_" and following.isdigit():
            pieces.append(("bar" if char == "-" else "screw", following))
            index += 2
            continue
        if char.isdigit():
            pieces.append(("digit", char))
        elif char == "/":
            pieces.append(("slash", "/"))
        elif char.isalpha():
            if pieces and pieces[-1][0] == "italic":
                pieces[-1] = ("italic", pieces[-1][1] + char)
            else:
                pieces.append(("italic", char))
        index += 1
    return pieces


@lru_cache(maxsize=1)
def _screw_symbols() -> dict[str, str]:
    """``{"P63/mmc": "P6_3/mmc", ...}`` from pymatgen's symbol table."""
    try:
        from pymatgen.symmetry.groups import SpaceGroup

        return {symbol.replace("_", ""): symbol for symbol in SpaceGroup.SG_SYMBOLS if "_" in symbol}
    except Exception:  # noqa: BLE001 - digits stay upright
        return {}


def spacegroup_html(symbol) -> str:
    """Space-group symbol as HTML: italic letters, ``<sub>`` screw components, overbar digits."""
    out = []
    for kind, text in spacegroup_tokens(symbol):
        text = escape(text)
        out.append({"italic": f"<i>{text}</i>", "screw": f"<sub>{text}</sub>",
                    "bar": f'<span style="text-decoration:overline">{text}</span>'}.get(kind, text))
    return "".join(out)


def spacegroup_mathtext(symbol) -> str:
    """Space-group symbol as matplotlib mathtext (``$...$``): ``\\mathit`` letters, upright digits,
    subscript screw components, ``\\overline`` rotoinversions (a rule: SVG keeps it over its digit,
    a ``\\bar`` accent glyph drifts in browsers)."""
    out = []
    for kind, text in spacegroup_tokens(symbol):
        out.append({"italic": rf"\mathit{{{text}}}", "screw": rf"_{{\mathrm{{{text}}}}}",
                    "bar": rf"\overline{{\mathrm{{{text}}}}}", "slash": r"\mathrm{/}"}.get(kind, rf"\mathrm{{{text}}}"))
    return f"${''.join(out)}$" if out else ""


#: Reference name -> conventional formula from its CIF (``NH4H2PO4`` for ``PH6NO4_19_(...)``),
#: set by ``display_formulas_scope`` for the document being summarized or exported.
#: Display only: identities and every computation keep the name's formula.
_DISPLAY_FORMULAS: ContextVar[dict] = ContextVar("dara_display_formulas", default={})


def _variant_free(reference) -> str:
    return re.sub(r"\)-[^()]*$", ")", str(reference))


@contextmanager
def display_formulas_scope(mapping):
    """Use ``mapping`` (name -> formula) in ``phase_display_name`` inside this block."""
    merged = dict(_DISPLAY_FORMULAS.get())
    for name, formula in (mapping or {}).items():
        if name and isinstance(formula, str) and formula:
            merged[str(name)] = formula
            merged.setdefault(_variant_free(name), formula)
    token = _DISPLAY_FORMULAS.set(merged)
    try:
        yield merged
    finally:
        _DISPLAY_FORMULAS.reset(token)


def hydroxide(formula: str) -> str:
    """pymatgen writes hydroxide groups as (HO); chemists write (OH): La(HO)3 -> La(OH)3, LiHO -> LiOH
    (the same rule as the web page, composition.mjs)."""
    import re

    text = str(formula).replace("(HO)", "(OH)")
    return re.sub(r"^([A-Z][a-z]?)HO$", r"\1OH", text)


def display_formula_of(reference) -> str | None:
    """Conventional formula of ``reference`` in the current scope, or ``None``."""
    known = _DISPLAY_FORMULAS.get()
    if not known:
        return None
    return known.get(str(reference)) or known.get(_variant_free(reference))


#: (formula in the reference name, space-group number) -> mineral or common name
COMMON_PHASE_NAMES = {
    ("Al2O3", "167"): "Corundum", ("CaCO3", "62"): "Aragonite",
    ("CaCO3", "167"): "Calcite", ("CaF2", "225"): "Fluorite",
    ("Cr2O3", "167"): "Eskolaite", ("Fe2O3", "167"): "Hematite",
    ("Fe3O4", "227"): "Magnetite", ("Fe", "225"): "Austenite (γ-Fe)",
    ("Fe", "229"): "Ferrite (α-Fe)", ("In2O3", "206"): "Bixbyite-type",
    ("Mg(OH)2", "164"): "Brucite", ("TiO2", "61"): "Brookite",
    ("TiO2", "136"): "Rutile", ("TiO2", "141"): "Anatase",
    ("ZnO", "186"): "Zincite",
}


def phase_display_name(reference: str) -> str:
    """Readable phase names, with the database reference retained in hover."""
    # Database names end in "_(cod_…)"; an uploaded CIF's name is only "FeBiO3_161".
    match = re.match(r"^(.+?)_(\d+)(?:_\(|$)", reference)
    if not match:
        return escape(reference)
    formula, group = match.groups()
    shown = display_formula_of(reference)
    common = COMMON_PHASE_NAMES.get((formula, group))
    formula = re.sub(r"(\d+(?:\.\d+)?)", r"<sub>\1</sub>", escape(shown or formula))
    if common:
        return f"{common}, {formula}"
    # Unknown common names still show formula and crystallographic identity.
    try:
        symbol = spacegroup_symbol(group)
        symbol = re.sub(r"_(\d)", r"<sub>\1</sub>", escape(symbol))
        return f"{formula}, {symbol}"
    except ValueError:
        return formula


def peaks_in_fit_range(peaks, angles):
    """Keep only finite diagnostic positions inside this refinement's range."""
    if peaks is None:
        return None
    values = np.asarray(peaks, dtype=float).reshape(-1, 2)
    angles = np.asarray(angles, dtype=float)
    angles = angles[np.isfinite(angles)]
    if not angles.size:
        return values[:0]
    return values[
        np.isfinite(values[:, 0])
        & (values[:, 0] >= angles.min())
        & (values[:, 0] <= angles.max())
    ]


def _missing_in_fit_range(peaks, classes, angles):
    """Filter missing peaks (and aligned class labels, if any) to the refinement's 2θ range."""
    if peaks is None:
        return None, None
    values = np.asarray(peaks, dtype=float).reshape(-1, 2)
    angles = np.asarray(angles, dtype=float)
    angles = angles[np.isfinite(angles)]
    if not angles.size:
        return values[:0], ([] if classes is not None else None)
    mask = np.isfinite(values[:, 0]) & (values[:, 0] >= angles.min()) & (values[:, 0] <= angles.max())
    kept_classes = None
    if classes is not None:
        cls_list = list(classes)
        if len(cls_list) == len(values):
            kept_classes = [cls_list[i] for i in np.flatnonzero(mask)]
    return values[mask], kept_classes


FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'
# Plot chrome as the page draws it: ink (--dara-text), secondary ink (--dara-text-secondary),
# hairline (--dara-border-strong), the workspace plot's grid.
TEXT = "#1c1f1d"
TEXT_SECONDARY = "#4a504c"
AXIS = "#c9cdc6"
GRID = "#eef0ec"
# Phase colours of the screen plots: TRAY_LINES of ui/src/components/composition.mjs, so a phase keeps
# its colour from page to page (tests/test_plot_layout.py compares the two lists).
PHASE_COLORS = ("#3d7a4e", "#3f6c8f", "#8a6100", "#9c5b3f", "#6b5b9a", "#2f7d78", "#7d7356", "#9a4f72")


def visualize(
    result: RefinementResult,
    diff_offset: bool = False,
    missing_peaks: list[list[float]] | np.ndarray | None = None,
    extra_peaks: list[list[float]] | np.ndarray | None = None,
    intensity_mismatch_peaks: list[list[float]] | np.ndarray | None = None,
    phase_colors: dict[str, str] | None = None,
    missing_classes: list[str] | None = None,
):
    """Visualize the result from the refinement. It uses plotly as the backend engine.

    Args:
        intensity_mismatch_peaks: optional (N, 2) array of [2theta, 0.0] markers
            for matched peaks whose calculated height/area deviates from
            observed; drawn the same way as ``missing_peaks``/``extra_peaks``
            when provided.
        missing_classes: optional per-point significance class (``"significant"`` or
            ``"minor"``) aligned with ``missing_peaks``; significant peaks draw a
            filled marker (symbol 53) and minor peaks an open marker (symbol 153).
    """
    from dara.export.pattern_data import measured_frame

    plot_data = result.plot_data
    # intensities in the units of the measured file, as every export writes them (not the .dia's)
    observed, calculated, background = measured_frame(plot_data)
    missing_peaks, kept_missing_classes = _missing_in_fit_range(missing_peaks, missing_classes, plot_data.x)
    extra_peaks = peaks_in_fit_range(extra_peaks, plot_data.x)
    intensity_mismatch_peaks = peaks_in_fit_range(intensity_mismatch_peaks, plot_data.x)

    # Create a Plotly figure with size 800x600
    fig = go.Figure()

    # Adding scatter plot for observed data
    fig.add_trace(
        go.Scatter(
            x=plot_data.x,
            y=observed.tolist(),
            mode="markers",
            marker=dict(color="rgba(0,0,0,.75)", size=3, symbol="circle"),
            name="Observed",
        )
    )

    # Adding line plot for calculated data
    fig.add_trace(
        go.Scatter(
            x=plot_data.x,
            y=calculated.tolist(),
            mode="lines",
            line=dict(color="#d4380d", width=1.5),
            name="Calculated",
        )
    )

    # Adding line plot for background
    fig.add_trace(
        go.Scatter(
            x=plot_data.x,
            y=background.tolist(),
            mode="lines",
            line=dict(color="#c99a2e", width=1.2, dash="dash"),
            name="Background",
            opacity=0.8,
        )
    )

    diff = observed - calculated
    # Difference is always kept on its own scale. ``diff_offset`` remains in
    # the public signature for compatibility with older Python callers.
    fig.add_trace(
        go.Scatter(
            x=plot_data.x,
            y=diff,
            mode="lines",
            line=dict(color="#8c8c8c", width=1),
            name="Difference",
            xaxis="x2",
            yaxis="y2",
            meta="difference",
            hovertemplate="2θ %{x:.4f}°<br>Obs − calc: %{y:.5g}<extra>Difference</extra>",
        )
    )

    # if there is no phase weight, it will return an empty dictionary (not shown in the legend)
    try:
        weight_fractions = result.get_phase_weights()
    except (TypeError, ValueError, ZeroDivisionError):
        weight_fractions = {}
    # a phase without a weight (Le Bail) leaves the others' fractions relative to each other
    relative = ", relative" if weight_fractions and len(weight_fractions) < len(plot_data.structs) else ""

    peak_data = result.peak_data
    from dara.miller import FixedMetric, hkl_html, refined_lattice, space_group_number, usual_hkl

    max_y = max(observed + background)
    min_y_diff = min(diff)
    # Adding dashed lines for phases
    for i, (phase_name, phase) in enumerate(plot_data.structs.items()):
        # add area under the curve between the curve and the background
        color = (phase_colors or {}).get(phase_name, PHASE_COLORS[i % len(PHASE_COLORS)])

        label = phase_display_name(phase_name)
        name = (f"{label} ({weight_fractions[phase_name] * 100:.2f} wt%{relative})"
                if phase_name in weight_fractions else label)
        fig.add_trace(
            go.Scatter(
                x=plot_data.x,
                y=background.tolist(),
                mode="lines",
                line=dict(color=color, width=0),
                fill=None,
                showlegend=False,
                hoverinfo="none",
                legendgroup=phase_name,
                meta="phase-profile",
                visible="legendonly",
            )
        )
        fig.add_trace(
            go.Scatter(
                x=plot_data.x,
                y=np.array(phase) + background,
                mode="lines",
                line=dict(color=color, width=1.5),
                fill="tonexty",
                name=name,
                visible="legendonly",
                legendgroup=phase_name,
                meta="phase-profile",
                hovertemplate=("2θ %{x:.4f}°<br>Phase + background: %{y:.5g}"
                               f"<extra>{label}</extra>"),
            )
        )
        refl = peak_data[peak_data["phase"] == phase_name]["2theta"]
        phase_peaks = peak_data[peak_data["phase"] == phase_name]
        intensity = phase_peaks["intensity"]
        reflection_y = (i + 1) * -max_y * 0.1 + min_y_diff
        lattice = refined_lattice(result, phase_name)
        metric = None if lattice is None else FixedMetric(lattice)
        d_line = ""
        if {"h", "k", "l"}.issubset(phase_peaks.columns):
            listed = [tuple(int(value) for value in item) for item in zip(phase_peaks["h"], phase_peaks["k"], phase_peaks["l"])]
            # the indices a paper writes, as in the report figures and the reflection list
            hkl = [usual_hkl(item, space_group_number(phase_name), metric) for item in listed]
            rows = [[*indices, value] for indices, value in zip(hkl, intensity)]
            texts = [hkl_html(indices) for indices in hkl]
            if metric is not None:
                # d of the refined cell, as the peak list prints it (d_source "lattice"); the tick's 2θ
                # includes the specimen displacement, so Bragg's law on it gives another d
                rows = [row + [float(metric.d_hkl(item))] for row, item in zip(rows, listed)]
                d_line = "<br>d %{customdata[4]:.4f} Å"
        else:
            rows = [["?", "?", "?", value] for value in intensity]
            texts = ["(? ? ?)"] * len(rows)
        fig.add_trace(
            go.Scatter(
                x=refl,
                y=np.ones(len(refl)) * reflection_y,
                mode="markers",
                marker={
                    "symbol": 142,
                    "size": 5,
                    "color": color,
                },
                name=name,
                legendgroup=phase_name,
                showlegend=False,
                visible="legendonly",
                meta="reflection",
                customdata=rows,
                text=texts,
                hovertemplate=(
                    f"2θ %{{x:.4f}}°{d_line}<br>hkl %{{text}}"
                    "<br>Intensity: %{customdata[3]:.1f}"
                    f"<extra>{label}</extra>"
                ),
            )
        )

    if missing_peaks is not None:
        missing_peaks = np.array(missing_peaks).reshape(-1, 2)
        if kept_missing_classes is not None:
            symbols = [53 if cls == "significant" else 153 for cls in kept_missing_classes]
            marker = dict(color="#cf1322", symbol=symbols, size=7, opacity=0.8, line=dict(color="#cf1322", width=1.5))
            texts = [
                "Significant unexplained peak" if cls == "significant" else "Minor unexplained peak"
                for cls in kept_missing_classes
            ]
            hover = "2θ %{x:.4f}°<br>%{text}<extra>Unexplained peak</extra>"
        else:
            marker = dict(color="#cf1322", symbol=53, size=7, opacity=0.6)
            texts = [f"{x:.2f}, {y:.2f}" for x, y in missing_peaks]
            hover = "2θ %{x:.4f}°<br>Observed peak not explained<extra>Missing peak</extra>"
        fig.add_trace(
            go.Scatter(
                x=missing_peaks[:, 0],
                y=np.zeros_like(missing_peaks[:, 0]),
                mode="markers",
                marker=marker,
                name="Unexplained peaks",
                showlegend=True,
                visible=True,
                meta="diagnostic",
                text=texts,
                hovertemplate=hover,
            )
        )

    if extra_peaks is not None:
        extra_peaks = np.array(extra_peaks).reshape(-1, 2)
        fig.add_trace(
            go.Scatter(
                x=extra_peaks[:, 0],
                y=np.zeros_like(extra_peaks[:, 0]),
                mode="markers",
                marker=dict(color="#597ef7", symbol=53, size=7, opacity=0.6),
                name="Extra peaks",
                showlegend=True,
                visible=True,
                meta="diagnostic",
                text=[f"{x:.2f}, {y:.2f}" for x, y in extra_peaks],
                hovertemplate="2θ %{x:.4f}°<br>Calculated peak not observed<extra>Extra peak</extra>",
            )
        )

    if intensity_mismatch_peaks is not None:
        intensity_mismatch_peaks = np.array(intensity_mismatch_peaks).reshape(-1, 2)
        fig.add_trace(
            go.Scatter(
                x=intensity_mismatch_peaks[:, 0],
                y=np.zeros_like(intensity_mismatch_peaks[:, 0]),
                mode="markers",
                marker=dict(color="#d48806", symbol=53, size=7, opacity=0.6),
                name="Intensity mismatch",
                showlegend=True,
                visible=True,
                meta="diagnostic",
                text=[f"{x:.2f}, {y:.2f}" for x, y in intensity_mismatch_peaks],
                hovertemplate="2θ %{x:.4f}°<br>Matched position, mismatched intensity<extra>Intensity mismatch</extra>",
            )
        )

    # Updating layout with titles and labels
    fig.update_layout(
        autosize=True,
        height=760,
        margin=dict(l=80, r=24, t=40, b=60),
        hovermode="closest",
        dragmode="zoom",
        xaxis=dict(
            range=[min(plot_data.x), max(plot_data.x)],
            domain=[0, 1],
            anchor="y",
            showline=True,
            linewidth=1,
            linecolor=AXIS,
            mirror=True,
            showticklabels=True,
            showgrid=False,
            title=dict(text="2θ (°)", standoff=8),
        ),
        legend_title="",
        font=dict(family=FONT, size=12, color=TEXT),
        plot_bgcolor="white",
        yaxis=dict(domain=[0.36, 1], showline=True, linewidth=1,
                   linecolor=AXIS, mirror=True, title="Intensity", gridcolor=GRID,
                   tickmode="array", tickvals=np.linspace(0, max_y, 6).tolist()),
        xaxis2=dict(range=[min(plot_data.x), max(plot_data.x)], domain=[0, 1],
                    anchor="y2", matches="x", title="2θ (°)", showline=True,
                    linewidth=1, linecolor=AXIS, mirror=True, showgrid=False),
        yaxis2=dict(domain=[0, 0.20], title="Obs − calc", showline=True,
                    linewidth=1, linecolor=AXIS, mirror=True, zeroline=True,
                    zerolinecolor=AXIS, gridcolor=GRID),
        legend=dict(orientation="h", x=0, xanchor="left", y=1.02,
                    yanchor="bottom", groupclick="togglegroup",
                    font=dict(size=12), borderwidth=0, bgcolor="rgba(0,0,0,0)"),
        legend_tracegroupgap=1,
    )

    fig.add_shape(type="line", x0=min(plot_data.x), x1=max(plot_data.x),
                  y0=0, y1=0, xref="x2", yref="y2",
                  line=dict(color=AXIS, width=1))

    # add tick
    fig.update_xaxes(ticks="outside", tickwidth=1, tickcolor=AXIS, ticklen=5, tickfont=dict(color=TEXT_SECONDARY))
    fig.update_yaxes(ticks="outside", tickwidth=1, tickcolor=AXIS, ticklen=5, tickfont=dict(color=TEXT_SECONDARY))

    return fig
