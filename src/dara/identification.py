"""Phase identification without refinement: the result of a search-match, as HighScore, Match! and
Jade give it (accepted phases with their reference lines on the pattern, peak list with phase/hkl
assignment, semi-quantification by RIR, crystallite size by Scherrer).

The accepted reference structures keep the lattice scale, zero shift and intensity scale the
search-match scoring found for them (:func:`dara.search.quick_rank._score`, scored on the whole
net pattern as their ranking row). Their calculated reflections (2θ Kα1, d, hkl, intensity,
multiplicity) come from the RIR module's line calculation (:func:`dara.rir.reflection_lines`)
at those positions and heights. :class:`IdentificationFit` presents the measured pattern, the
search-match's background (:func:`dara.search.prefilter.observed_profile`) and these reflections
the way the classical result tools read a refinement, without a calculated curve or weight fractions.
"""

from __future__ import annotations

import logging
from functools import cached_property
from types import SimpleNamespace

import numpy as np
import pandas as pd
from monty.json import MSONable

logger = logging.getLogger(__name__)

MODE = "identification"
NOT_AVAILABLE = "Not available for an identification result: refine the phases with Rietveld first."
REFLECTION_MERGE_DEG = 1e-4  # one reflection per d (symmetry equivalents), not merged card lines


class IdentifiedPhase:
    """``lst_data.phases_results`` entry: the reference structure at the matched lattice scale.

    ``eps2`` is the search-match's zero shift ``z·cos θ`` of this phase in BGMN's EPS2 form."""

    def __init__(self, structure, spacegroup_no, eps2):
        self.structure, self.spacegroup_no, self.eps2 = structure, spacegroup_no, eps2

    def get_structure(self, lattice_fallback=None):
        return self.structure


class IdentificationFit:
    """The fit-like view the peak list, observed peaks, RIR, Williamson-Hall, cell refinement and
    pattern downloads read (``plot_data``, ``peak_data``, ``lst_data.phases_results``)."""

    identification = True

    def __init__(self, x, y_obs, y_bkg, peak_data, phases):
        # shortcut: no calculated peak widths (structs), so an observed peak is assigned within 0.1° of a
        # line (peak_list.ASSIGN_TOLERANCE_DEG) where a refinement widens it to the calculated FWHM.
        self.plot_data = SimpleNamespace(x=x, y_obs=y_obs, y_bkg=y_bkg, y_calc=None, structs={})
        self.peak_data = peak_data
        self.lst_data = SimpleNamespace(phases_results=phases, raw_lst="", rwp=None)

    def get_phase_weights(self):
        raise ValueError("An identification result has no weight fractions.")


def _sorted_pattern(xrd_data):
    x = np.asarray(xrd_data.angles, dtype=float)
    y = np.asarray(xrd_data.intensities, dtype=float)
    n = min(len(x), len(y))
    x, y = x[:n], y[:n]
    ok = np.isfinite(x) & np.isfinite(y)
    order = np.argsort(x[ok], kind="stable")
    return x[ok][order], y[ok][order]


def _spacegroup_of(name: str) -> int | None:
    parts = str(name).split("_")
    return int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else None


class IdentificationDocument(MSONable):
    """Stored result of an identification task (the ``output`` in the result store)."""

    analysis_mode = MODE
    results = ()
    final_refinement_params = None

    def __init__(self, xrd_data, search_kwargs, input_cifs, phases, explained=None, elements=None,
                 precursors=None, unexplained_peaks=None):
        self.xrd_data = xrd_data
        self.search_kwargs = search_kwargs
        self.input_cifs = list(input_cifs)
        self.phases = phases
        self.explained = explained
        self.elements = elements or []
        self.precursors = precursors or []
        if unexplained_peaks is not None:
            self.__dict__["unexplained_peaks"] = unexplained_peaks

    def as_dict(self) -> dict:
        if "unexplained_peaks" not in self.__dict__:
            self.__dict__["unexplained_peaks"] = None
            try:
                return super().as_dict()
            finally:
                self.__dict__.pop("unexplained_peaks", None)
        return super().as_dict()

    def _range(self) -> dict:
        return (self.search_kwargs or {}).get("refinement_params") or {}

    @cached_property
    def final_result(self) -> IdentificationFit:
        from dara.search.prefilter import background_settings, observed_profile
        from dara.search.quick_rank import CONFIG

        x, y = _sorted_pattern(self.xrd_data)
        rng = self._range()
        # the background of the search-match (stored with the task; older tasks: the default)
        profile = observed_profile(x, y, wmin=rng.get("wmin"), wmax=rng.get("wmax"),
                                   excluded_ranges=rng.get("excluded_ranges"), config=CONFIG,
                                   background=background_settings(
                                       (self.search_kwargs or {}).get("background") or LEGACY_BACKGROUND))
        keep = (x >= profile.lo) & (x <= profile.hi)
        rows, phases = [], {}
        structures = {cif.filename: cif for cif in self.input_cifs}
        for phase in self.phases:
            r = phase["reflections"]
            for i, (h, k, l) in enumerate(r["hkl"]):
                rows.append({"phase": phase["name"], "2theta": r["two_theta"][i], "h": h, "k": k, "l": l,
                             "intensity": r["intensity"][i], "multiplicity": r["multiplicity"][i]})
            structure = structures[phase["name"]].to_structure()
            structure.scale_lattice(structure.volume * phase["lattice_scale"] ** 3)
            # z·cos θ (deg) = -2·EPS2·cos θ (rad), as dara.utils.angular_correction
            phases[phase["name"]] = IdentifiedPhase(structure, phase.get("spacegroup"), -np.radians(phase["shift"]) / 2)
        frame = pd.DataFrame(rows, columns=["phase", "2theta", "h", "k", "l", "intensity", "multiplicity"])
        return IdentificationFit(x[keep], y[keep], profile.background[keep], frame, phases)

    @cached_property
    def unexplained_peaks(self) -> list[list[float]] | None:
        """``[2θ, height, d]`` of the peaks the accepted phases leave unexplained, by the Search-match
        workspace's rule for the same selection (``quick_rank.residual_step`` → ``residual_maxima``),
        so the task page and the workspace count the same peaks. ``None`` when the reflections of a
        phase cannot be simulated again."""
        from dara.search import quick_rank as qr

        kw, rng = self.search_kwargs or {}, self._range()
        sources = [phase.get("source") for phase in self.phases]
        if not sources or not all(sources):
            return None
        x, y = _sorted_pattern(self.xrd_data)
        background = kw.get("background") or LEGACY_BACKGROUND
        common = dict(wavelength=kw.get("wavelength", "Cu"), wmin=rng.get("wmin"), wmax=rng.get("wmax"),
                      excluded_ranges=rng.get("excluded_ranges"))
        try:
            from dara.search.prefilter import _merge_reflections, background_settings

            ctx, _ = qr._context(x, y, **common, background=background_settings(background))
            if ctx is None:
                return None
            stick_range = (max(1.0, ctx.profile.lo - 6.0), min(178.0, ctx.profile.hi + 6.0))  # as identify
            candidates = []
            for phase, source in zip(self.phases, sources):
                sticks = qr.simulate_sticks(source, qr.reference_path(source), ctx.lam1, stick_range)
                if sticks is None or isinstance(sticks, str):
                    return None
                two_theta, intensity, d = (np.asarray(v, float) for v in sticks)
                ok = np.isfinite(two_theta) & np.isfinite(intensity) & np.isfinite(d) & (d > 0) & (intensity > 0)
                candidates.append(qr.Candidate(
                    source=source, formula=str(phase.get("formula") or ""), spacegroup=phase.get("spacegroup"),
                    path=qr.reference_path(source),
                    sticks=_merge_reflections(two_theta[ok], intensity[ok], d[ok], qr.CONFIG.merge_deg)))
            return qr.residual_step(x, y, candidates, sources, **common, max_rows=0,
                                    background=background)["unexplained_peaks"]
        except Exception:  # noqa: BLE001 - the observed-peak assignment then stands alone
            logger.debug("Unexplained peaks of the identification unavailable", exc_info=True)
            return None

    def phase_label(self, phase: dict) -> str:
        """Legend text of an accepted phase: formula, short space-group symbol and reference code
        ("CoWO<sub>4</sub>, <i>P</i>2/<i>c</i>, mp-19092"), as the phase table names it."""
        import re
        from html import escape

        from dara.plot import display_formula_of, spacegroup_html, spacegroup_symbol
        from dara.server.report.figures import phase_card

        formula = display_formula_of(phase["name"]) or phase.get("formula") or phase["name"]
        formula_html = re.sub(r"(\d+(?:\.\d+)?)", r"<sub>\1</sub>", escape(str(formula)))
        details = []
        try:
            details.append(spacegroup_html(spacegroup_symbol(phase["spacegroup"])))
        except (TypeError, ValueError, KeyError):
            pass
        card = phase_card(phase["name"])
        if card:
            details.append(escape(card))
        return f"{formula_html} ({', '.join(details)})" if details else formula_html

    def figure(self, peaks=None):
        """Plotly figure as a search-match program shows its result: the measured pattern (a line)
        over its background, and under it one strip per accepted phase with its reference sticks at
        the matched positions (relative heights), plus a strip of the observed peak positions
        (``peaks``: 2θ of the task's observed peaks) with the unexplained ones in the accent colour,
        which are also marked under the pattern. No calculated curve or difference (no fit)."""
        import plotly.graph_objects as go

        from dara.miller import hkl_html
        from dara.plot import AXIS, FONT, GRID, PHASE_COLORS, TEXT, TEXT_SECONDARY

        fit = self.final_result
        x, bkg = np.asarray(fit.plot_data.x, float), np.asarray(fit.plot_data.y_bkg, float)
        lo, hi = float(x.min()), float(x.max())
        open_peaks = [p[0] for p in self.unexplained_peaks or [] if lo <= p[0] <= hi]
        peaks = [float(p) for p in (peaks if peaks is not None else []) if lo <= float(p) <= hi]
        accent = "#cf1322"
        rows = len(self.phases)
        colors = [PHASE_COLORS[i % len(PHASE_COLORS)] for i in range(rows)]
        fig = go.Figure()
        fig.add_trace(go.Scatter(x=x, y=fit.plot_data.y_obs, mode="lines", name="Observed",
                                 line=dict(color="rgba(0,0,0,.85)", width=1)))
        fig.add_trace(go.Scatter(x=x, y=bkg, mode="lines", name="Background", hoverinfo="skip",
                                 line=dict(color="#c99a2e", width=1.5)))

        def sticks(tt, base, top):  # vertical lines as one trace: bottom, top, gap per line
            return np.repeat(tt, 3), np.column_stack([base, top, np.full(np.shape(tt), np.nan)]).ravel()

        # strip rows (axis y2), top down: observed peaks (row `rows`), then the phases in legend order
        for i, phase in enumerate(self.phases):
            r = phase["reflections"]
            tt, height = np.asarray(r["two_theta"], float), np.asarray(r["intensity"], float)
            rel = height / height.max() if height.size and height.max() > 0 else height
            base = float(rows - 1 - i)
            label = self.phase_label(phase)
            data = [[h, k, l, value, 100 * share] for (h, k, l), value, share in zip(r["hkl"], height, rel)]
            sx, sy = sticks(tt, np.full(tt.shape, base), base + 0.85 * rel)
            fig.add_trace(go.Scatter(
                x=sx, y=sy, xaxis="x2", yaxis="y2", mode="lines", line=dict(color=colors[i], width=1.5),
                name=label, legendgroup=phase["name"], showlegend=False, meta="reference-sticks",
                customdata=[row for row in data for _ in range(3)],
                text=[hkl_html(row[:3]) for row in data for _ in range(3)],
                hovertemplate=("2θ %{x:.4f}°<br>hkl %{text}"
                               "<br>Relative intensity: %{customdata[4]:.1f} %<extra>" + label + "</extra>"),
            ))
        explained = [p for p in peaks if not any(abs(p - q) <= 0.02 for q in open_peaks)]
        for values, color, name in ((explained, "rgba(0,0,0,.55)", "Observed peak"), (open_peaks, accent, "Unexplained peak")):
            if values:
                sx, sy = sticks(np.asarray(values), np.full(len(values), rows + 0.1), np.full(len(values), rows + 0.6))
                fig.add_trace(go.Scatter(x=sx, y=sy, xaxis="x2", yaxis="y2", mode="lines", showlegend=False, name=name,
                                         line=dict(color=color, width=1.5 if color == accent else 1), meta="observed-peaks",
                                         hovertemplate="2θ %{x:.3f}°<extra>" + name + "</extra>"))
        if open_peaks:  # under the pattern too (the page's marker band): where the badge's peaks are
            fig.add_trace(go.Scatter(
                x=open_peaks, y=[0.0] * len(open_peaks), mode="markers", name="Unexplained peaks", meta="diagnostic",
                marker=dict(color=accent, symbol="triangle-up", size=9),
                hovertemplate="2θ %{x:.3f}°<br>Not explained by the accepted phases<extra>Unexplained peak</extra>"))
        # Legend-only proxy per phase: vertical tick bar glyph matching the stick strips (F27).
        for i, phase in enumerate(self.phases):
            fig.add_trace(go.Scatter(
                x=[None], y=[None], mode="markers",
                marker=dict(symbol=142, size=8, color=colors[i], line=dict(color=colors[i], width=1.5)),
                name=self.phase_label(phase), legendgroup=phase["name"], meta="reference-legend",
                hoverinfo="skip", showlegend=True,
            ))
        strip = min(0.45, 0.07 * (rows + 0.6))
        ticks = [rows + 0.35] + [rows - 1 - i + 0.4 for i in range(rows)]
        # the name in the plot's ink (a phase colour is for marks, not for 12 px text); the colour on a leading square
        names = ["Peaks"] + [f'<span style="color:{colors[i]}">■</span> {self.phase_label(phase).split(" (")[0].split(", ")[0]}'
                             for i, phase in enumerate(self.phases)]
        frame = dict(showline=True, linewidth=1, linecolor=AXIS, mirror=True)
        fig.update_layout(
            autosize=True, height=640 + 40 * rows, margin=dict(l=80, r=24, t=40, b=60), hovermode="closest",
            dragmode="zoom", plot_bgcolor="white", legend_title="",
            font=dict(family=FONT, size=12, color=TEXT),
            xaxis=dict(range=[lo, hi], domain=[0, 1], anchor="y", showgrid=False, title=dict(text=""), **frame),
            yaxis=dict(domain=[strip + 0.06, 1], title="Intensity", gridcolor=GRID, **frame),
            xaxis2=dict(range=[lo, hi], domain=[0, 1], anchor="y2", matches="x", showgrid=False,
                        title=dict(text="2θ (°)", standoff=8), **frame),
            yaxis2=dict(domain=[0, strip], range=[0, rows + 0.7], fixedrange=True, showgrid=False, zeroline=False,
                        tickmode="array", tickvals=ticks, ticktext=names, ticks="", **frame),
            legend=dict(orientation="h", x=0, xanchor="left", y=1.02, yanchor="bottom", groupclick="togglegroup",
                        font=dict(size=12), borderwidth=0, bgcolor="rgba(0,0,0,0)"),
        )
        fig.update_xaxes(ticks="outside", tickwidth=1, tickcolor=AXIS, ticklen=5, tickfont=dict(color=TEXT_SECONDARY))
        fig.update_yaxes(tickwidth=1, tickcolor=AXIS, ticklen=5, tickfont=dict(color=TEXT_SECONDARY))
        fig.update_layout(yaxis_ticks="outside")
        return fig


# Background of identification tasks stored before the settings were recorded (the default then).
LEGACY_BACKGROUND = {"method": "rolling_minimum"}


def identify(angles, intensities, cifs, sources, *, wavelength="Cu", wmin=None, wmax=None,
             excluded_ranges=None, background=None, include_unexplained: bool = False):
    """``(phases, explained)`` of the accepted reference structures ``cifs`` (``sources``: their
    ``cod:``/``mp:`` ids, cached, in the same order).

    Each phase is scored on the whole net pattern as in the ranking (lattice scale, shift,
    amplitude, matched/expected strong peaks); ``gain`` and ``explained`` follow the greedy
    combination's subtraction in the given order (:func:`quick_rank.residual_step`). Raises
    ``ValueError`` when the pattern or a phase cannot be matched in the analysis range.
    """
    from dara.rir import reflection_lines
    from dara.search import quick_rank as qr
    from dara.search.prefilter import _merge_reflections

    from dara.search.prefilter import background_settings

    ctx, caveat = qr._context(angles, intensities, wavelength=wavelength, wmin=wmin, wmax=wmax,
                              excluded_ranges=excluded_ranges, background=background_settings(background))
    if ctx is None:
        raise ValueError(caveat)
    lam1, lo, hi = ctx.lam1, ctx.profile.lo, ctx.profile.hi
    edge = qr.CONFIG.edge_margin_deg
    stick_range = (max(1.0, lo - 6.0), min(178.0, hi + 6.0))  # as quick_ranking
    candidates, phases = [], []
    for cif, source in zip(cifs, sources):
        name = cif.filename
        sticks = qr.simulate_sticks(source, qr.reference_path(source), lam1, stick_range)
        if sticks is None:
            raise ValueError(f"The reflections of {name} could not be calculated.")
        two_theta, intensity, d = (np.asarray(v, float) for v in sticks)
        ok = np.isfinite(two_theta) & np.isfinite(intensity) & np.isfinite(d) & (d > 0) & (intensity > 0)
        structure = cif.to_structure()
        cand = qr.Candidate(source=source, formula=structure.composition.reduced_formula,
                            spacegroup=_spacegroup_of(name), path=qr.reference_path(source),
                            sticks=_merge_reflections(two_theta[ok], intensity[ok], d[ok], qr.CONFIG.merge_deg))
        result = qr._score(ctx, cand)
        if result is None:
            raise ValueError(f"{name} has too few strong reflections in the analysis range to be matched.")
        candidates.append(cand)
        if result["model"] is None:
            scale, shift, amplitude = 1.0, 0.0, 0.0
        else:
            scale, shift, amplitude = result["scale"], result["shift"], result["amplitude"]
        # shortcut: multiplicity counts the reciprocal points of a d with the strongest |F|² (rir.reflection_lines);
        # an accidental equal-|F|² coincidence counts with it. Use the space-group operations if exact m matters.
        lines = reflection_lines(structure, lam1, two_theta_max=min(179.0, hi + 5.0), merge_deg=REFLECTION_MERGE_DEG)
        pos, reachable = qr._positions(lines["d"], scale, shift, lam1)
        # heights on the scoring's scale: the strongest 0.1-degree line inside the range = amplitude
        inside = (lines["two_theta"] > lo + edge) & (lines["two_theta"] < hi - edge)
        _, merged, _ = _merge_reflections(lines["two_theta"][inside], lines["intensity"][inside],
                                          lines["d"][inside], qr.CONFIG.merge_deg)
        top = float(merged.max()) if len(merged) else float(lines["intensity"].max())
        keep = np.flatnonzero(reachable & (pos >= lo) & (pos <= hi))
        phases.append({
            "name": name, "source": source, "formula": cand.formula, "spacegroup": cand.spacegroup,
            "score": round(result["score"], 4), "explained": round(result["explained"], 4),
            "matched": result["matched"], "expected": result["expected"], "lattice_scale": round(scale, 4),
            "shift": round(shift, 3), "amplitude": round(amplitude, 3),
            "reflections": {
                "two_theta": [round(float(pos[i]), 4) for i in keep],
                "d": [round(float(scale * lines["d"][i]), 5) for i in keep],
                "hkl": [list(lines["hkl"][i]) for i in keep],
                "intensity": [round(float(amplitude * lines["intensity"][i] / top), 3) for i in keep],
                "multiplicity": [int(lines["multiplicity"][i]) for i in keep],
            },
        })
    combined = qr.residual_step(angles, intensities, candidates, list(sources), wavelength=wavelength,
                                wmin=wmin, wmax=wmax, excluded_ranges=excluded_ranges, max_rows=0,
                                background=background)
    for phase, step in zip(phases, combined["steps"]):
        phase["gain"] = step["gain"]
    if include_unexplained:
        return phases, combined["explained"], combined["unexplained_peaks"]
    return phases, combined["explained"]
