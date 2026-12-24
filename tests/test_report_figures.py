import re
import struct

import numpy as np
import pandas as pd
import pytest
from types import SimpleNamespace

from dara.server import review_router
from dara.server.report.figures import fit_figure

from test_report import A, B, _context, _refinement


def _fit(with_peaks=True):
    x = np.linspace(10, 80, 800)
    obs = 20 + 800 * np.exp(-0.5 * ((x - 30) / 0.1) ** 2)
    peaks = pd.DataFrame({
        "2theta": [30.0, 45.0, 50.0, 60.0, 65.0],
        "phase": [A, A, B, B, B],
    })
    refinement = SimpleNamespace(
        plot_data=SimpleNamespace(x=x, y_obs=obs, y_calc=obs * 0.98, y_bkg=np.full_like(x, 20.0)),
        lst_data=SimpleNamespace(phases_results={A: object(), B: object()}),
    )
    if with_peaks:
        refinement.peak_data = peaks
    return refinement


def _png_size(content):
    assert content[:8] == b"\x89PNG\r\n\x1a\n"
    return struct.unpack(">II", content[16:24])


def test_png_size_follows_width_and_dpi():
    content = fit_figure(_fit(), fmt="png", dpi=200, width_mm=100)
    width, height = _png_size(content)
    assert width == pytest.approx(100 / 25.4 * 200, abs=2)
    assert height == pytest.approx(width * 0.68, abs=3)
    assert content.startswith(b"\x89PNG")


def test_dpi_and_width_are_clamped():
    width, _ = _png_size(fit_figure(_fit(), fmt="png", dpi=5, width_mm=10))
    assert width == pytest.approx(40 / 25.4 * 72, abs=2)
    width, _ = _png_size(fit_figure(_fit(), fmt="png", dpi=72, width_mm=5000))
    assert width == pytest.approx(250 / 25.4 * 72, abs=2)


def test_svg_has_text_legend_and_one_tick_row_per_phase():
    svg = fit_figure(_fit(), fmt="svg", excluded_ranges=[[20.0, 25.0]]).decode("utf-8")
    assert "<svg" in svg
    assert "Excluded from refinement" in svg
    assert 'id="ticks-0"' in svg and 'id="ticks-1"' in svg and 'id="ticks-2"' not in svg
    for label in ("Observed", "Calculated", "Background", "Difference"):
        assert label in svg
    assert "Intensity (counts)" in svg
    assert "2θ (°)" in svg
    assert "Excluded from refinement" not in fit_figure(_fit(), fmt="svg").decode("utf-8")
    assert "Intensity (a.u.)" in fit_figure(_fit(), fmt="svg", counts_like=False).decode("utf-8")


def test_svg_is_deterministic_and_handles_missing_peak_data():
    first = fit_figure(_fit(), fmt="svg")
    assert first == fit_figure(_fit(), fmt="svg")
    svg = fit_figure(_fit(with_peaks=False), fmt="svg").decode("utf-8")
    assert "ticks-0" not in svg


def test_invalid_inputs_raise_value_error():
    with pytest.raises(ValueError):
        fit_figure(_fit(), fmt="gif")
    broken = _fit()
    broken.plot_data.x = np.array([np.nan, np.nan])
    with pytest.raises(ValueError):
        fit_figure(broken, fmt="png")


def test_phase_labels_override():
    svg = fit_figure(_fit(), fmt="svg", phase_labels={A: "Phase one", B: "Phase two"}).decode()
    assert "Phase one" in svg and "Phase two" in svg


# --- endpoint -----------------------------------------------------------------------

def test_figure_endpoint(monkeypatch):
    client, _, _ = _context(
        monkeypatch, final=_refinement(7.0), results=[_refinement(7.0), _refinement(8.0)]
    )
    png = client.get("/api/task/9/figure.png?dpi=100&width_mm=80")
    assert png.status_code == 200 and png.headers["Content-Type"] == "image/png"
    assert "dara_task_9_Sample_figure_80mm_nolabels_100dpi.png" in png.headers["Content-Disposition"]
    width, _ = _png_size(png.content)
    assert width == pytest.approx(80 / 25.4 * 100, abs=2)

    svg = client.get("/api/task/9/figure.svg?idx=1")
    assert svg.status_code == 200 and svg.headers["Content-Type"] == "image/svg+xml"
    assert "dara_task_9_Sample_figure_170mm_nolabels_candidate_2.svg" in svg.headers["Content-Disposition"]
    assert b"Excluded from refinement" in svg.content

    pdf = client.get("/api/task/9/figure.pdf?width_mm=85")
    assert pdf.status_code == 200 and pdf.headers["Content-Type"] == "application/pdf" and pdf.content.startswith(b"%PDF")
    assert client.get("/api/task/9/figure.gif").status_code == 404
    assert client.get("/api/task/9/figure.svg?idx=0&best=true").status_code == 422
    assert client.get("/api/task/9/figure.svg?idx=99").status_code == 404
    assert client.get("/api/task/77/figure.svg").status_code == 404


def test_figure_file_name_carries_the_options_off_their_default(monkeypatch):
    """Two figures of one task made with different options never download under one name (P30)."""
    client, _, _ = _context(monkeypatch, final=_refinement(7.0), results=[_refinement(7.0)])

    def name(query):
        response = client.get(f"/api/task/9/figure.{query}")
        assert response.status_code == 200
        return re.search(r'filename="?([^";]+)', response.headers["Content-Disposition"]).group(1)

    assert name("png") == "dara_task_9_Sample_figure_170mm_nolabels_600dpi.png"
    assert name("png?hkl=true&dpi=300") == "dara_task_9_Sample_figure_170mm_300dpi.png"
    assert name("png?hkl=true&dpi=5000") == "dara_task_9_Sample_figure_170mm_1200dpi.png"  # the dpi drawn
    zoom = "two_theta_min=28&two_theta_max=37"
    assert name(f"svg?hkl=true&width_mm=85&{zoom}") == "dara_task_9_Sample_figure_85mm_28-37deg.svg"
    assert name("pdf?hkl=true&two_theta_min=30") == "dara_task_9_Sample_figure_170mm_30-80deg.pdf"  # the range drawn
    zoom = "two_theta_min=27.25&two_theta_max=27.75"
    assert name(f"svg?hkl=true&{zoom}") == "dara_task_9_Sample_figure_170mm_27.25-27.75deg.svg"


def test_figure_endpoint_reports_render_failures(monkeypatch):
    client, _, _ = _context(monkeypatch, final=_refinement(7.0), results=[_refinement(7.0)])

    def boom(*args, **kwargs):
        raise RuntimeError("no font")

    monkeypatch.setattr("dara.server.report.figures.fit_figure", boom)
    response = client.get("/api/task/9/figure.png")
    assert response.status_code == 500
    assert "Figure rendering failed: no font" in response.text


def test_report_falls_back_to_builtin_svg_when_matplotlib_fails(monkeypatch):
    client, _, _ = _context(monkeypatch, final=_refinement(7.0), results=[_refinement(7.0)])

    def boom(*args, **kwargs):
        raise RuntimeError("no font")

    monkeypatch.setattr("dara.server.report.builder.fit_figure", boom)
    html = client.get("/api/task/9/report?best=true").text
    assert "<svg " in html and "Excluded from refinement" in html
    # the figure caption stays below the figure; table captions sit above their tables
    assert re.search(r"</svg><figcaption>Figure 1\. ", html)
    assert re.search(r"<table><caption><b>Table 1\.</b> ", html)
    assert review_router._fit_svg  # fallback remains available


def test_journal_style_axes_fonts_and_formats():
    from dara.server.report.figures import PHASE_COLORS, radiation_text

    assert radiation_text("Cu") == "Cu Kα" and radiation_text("0.07293") == "λ = 0.7293 Å"
    assert radiation_text(None) is None and radiation_text("unknown") is None
    svg = fit_figure(_fit(), fmt="svg", radiation="Cu Kα").decode("utf-8")
    assert "2θ (°)" in svg and "Cu Kα" not in svg
    assert "Arial" in svg or "DejaVu Sans" in svg  # real text with the journal font (or its fallback)
    assert PHASE_COLORS[0].lower() in svg.lower()  # Okabe-Ito tick rows
    assert fit_figure(_fit(), fmt="pdf").startswith(b"%PDF")


def test_hkl_labels_stay_inside_the_frame_and_off_the_legend():
    """A Rietveld fit: each label sits on the curve and inside the frame, and the strongest label
    wins a collision."""
    import matplotlib

    matplotlib.use("Agg")
    x = np.linspace(10, 80, 1400)
    one, two = 800 * np.exp(-0.5 * ((x - 30) / 0.1) ** 2), 300 * np.exp(-0.5 * ((x - 78) / 0.1) ** 2)
    obs = 20 + one + two
    peaks = pd.DataFrame({"2theta": [30.0, 30.05, 78.0], "phase": [A, A, B], "intensity": [950.0, 100.0, 280.0],
                          "h": [1, 2, 3], "k": [0, 0, 1], "l": [1, 0, 1]})
    refinement = SimpleNamespace(
        plot_data=SimpleNamespace(x=x, y_obs=obs, y_calc=obs * 0.98, y_bkg=np.full_like(x, 20.0),
                                  structs={A: one * 0.98, B: two * 0.98}),
        lst_data=SimpleNamespace(phases_results={A: object(), B: object()}), peak_data=peaks,
    )
    svg = fit_figure(refinement, fmt="svg", hkl_labels=True).decode("utf-8")
    assert "(101)" in svg  # the strongest line
    assert "(200)" not in svg  # 0.05° from the strongest: left out
    # (311) sits under the legend at the top right only if it fits; never drawn across it
    from dara.server.report import figures

    seen = {}
    original = figures._draw_hkl_labels

    def spy(figure, ax, legend, *args, **kwargs):
        original(figure, ax, legend, *args, **kwargs)
        renderer = figure.canvas.get_renderer()
        frame = ax.get_window_extent(renderer)
        boxes = [text.get_window_extent(renderer) for text in ax.texts]
        seen["inside"] = all(box.y1 <= frame.y1 + 0.5 for box in boxes)
        seen["off_legend"] = not any(box.overlaps(legend.get_window_extent(renderer)) for box in boxes)
        seen["count"] = len(boxes)

    figures._draw_hkl_labels = spy
    try:
        fit_figure(refinement, fmt="png", dpi=100, hkl_labels=True)
    finally:
        figures._draw_hkl_labels = original
    assert seen == {"inside": True, "off_legend": True, "count": seen["count"]} and seen["count"] >= 1


# --- phase-identification figure ------------------------------------------------------

def _identification(two_phases=True):
    x = np.linspace(10, 80, 1400)
    obs = 300 + 2 * x + 800 * np.exp(-0.5 * ((x - 30) / 0.1) ** 2) + 300 * np.exp(-0.5 * ((x - 50) / 0.1) ** 2)
    peaks = pd.DataFrame({"2theta": [30.0, 30.05, 44.0, 50.0], "phase": [A, A, A, B],
                          "intensity": [950.0, 100.0, 20.0, 280.0],
                          "h": [1, 2, 1, 3], "k": [0, 0, 1, 1], "l": [1, 0, 1, 1]})
    phases = {A: object(), B: object()} if two_phases else {A: object()}
    return SimpleNamespace(
        plot_data=SimpleNamespace(x=x, y_obs=obs, y_calc=None, y_bkg=np.full_like(x, 300.0)),
        lst_data=SimpleNamespace(phases_results=phases), peak_data=peaks[peaks["phase"].isin(phases)],
    )


def test_identification_figure_is_the_paper_style_one():
    """Measured line (raw), no background, no y numbers, one strip per phase with its reflections where
    the search-match placed them (the positions the page draws and the labels sit on, never the database
    positions beside them), the phases named in a legend, Miller indices of every phase in its colour."""
    import matplotlib

    from dara.server.report import figures

    matplotlib.use("Agg")
    references = {A: (np.array([29.9, 44.0]), np.array([100.0, 40.0]))}
    captured = {}
    original = figures.pattern_figure

    def spy(patterns, phases, **kwargs):
        captured.update(patterns=patterns, phases=phases, kwargs=kwargs)
        return original(patterns, phases, **kwargs)

    figures.pattern_figure = spy
    try:
        svg = fit_figure(_identification(), fmt="svg", references=references).decode("utf-8")
        default = dict(captured)
        fit_figure(_identification(), fmt="svg", references=references, peaks="symbols")
        symbols = dict(captured)
    finally:
        figures.pattern_figure = original
    assert "Intensity (a.u.)" in svg and "Background" not in svg and "Observed" not in svg
    assert "(101)" in svg and "(200)" not in svg  # 0.05° from the strongest: left out
    assert "(311)" in svg  # the second phase is labelled too, in its colour
    assert "COD" not in svg  # the database record is in the report, never in the figure
    pattern, (strip_a, strip_b) = default["patterns"][0], default["phases"]
    assert list(strip_a["two_theta"]) == [30.0, 30.05, 44.0]  # the matched lines, not the references passed
    assert np.allclose(strip_a["intensity"], [100.0, 100 * 100 / 950, 100 * 20 / 950])
    assert list(strip_b["two_theta"]) == [50.0] and list(strip_b["intensity"]) == [100.0]
    assert default["kwargs"]["names"] == "legend" and default["kwargs"]["bars"] is True
    assert not pattern["marks"] and not default["kwargs"]["symbols"]
    assert np.allclose(pattern["y"], _identification().plot_data.y_obs)  # raw: no background subtracted
    # symbols: lines of at least 10 % of the phase's strongest, one per 0.3°, and no Miller indices
    marks = symbols["patterns"][0]["marks"]
    assert list(marks[0]) == [30.0] and list(marks[1]) == [50.0]
    assert symbols["kwargs"]["symbols"] is True and symbols["kwargs"]["hkl"] is None


def _stacked():
    x = np.linspace(20, 60, 400)
    one = {"x": x, "y": 10 + np.exp(-0.5 * ((x - 30) / 0.2) ** 2), "label": "S1 $", "marks": {0: [30.0], 1: [30.0]}}
    two = {"x": x, "y": 50 + 9 * np.exp(-0.5 * ((x - 40) / 0.2) ** 2), "label": "S2", "marks": {1: [40.0]}}
    strips = [{"label": "P1", "two_theta": [30.0], "intensity": [100.0]},
              {"label": "P2", "two_theta": [40.0], "intensity": [60.0]}]
    return one, two, strips


def test_pattern_figure_styles_and_stays_deterministic():
    from dara.server.report.figures import PHASE_COLORS, pattern_figure

    one, two, strips = _stacked()
    first = pattern_figure([one, two], strips, fmt="svg", normalize=True)
    assert first == pattern_figure([one, two], strips, fmt="svg", normalize=True)
    svg = first.decode("utf-8")
    assert "S1 $" in svg and "S2" in svg and "P1" in svg and "P2" in svg
    assert PHASE_COLORS[0].lower() in svg.lower() and PHASE_COLORS[1].lower() in svg.lower()
    single = pattern_figure([one], strips[:1], fmt="svg").decode("utf-8")
    assert PHASE_COLORS[0].lower() in single.lower()  # the strip
    width, height = _png_size(pattern_figure([one, two], strips, fmt="png", dpi=100, width_mm=85))
    assert width == pytest.approx(85 / 25.4 * 100, abs=2) and height > width * 0.5
    # every style draws, and each changes the figure
    styles = [{}, {"symbols": True}, {"names": "strips"}, {"bars": False}, {"names": "strips", "bars": False},
              {"symbols": True, "names": "strips"}]
    drawn = [pattern_figure([one, two], strips, fmt="svg", **style) for style in styles]
    assert len(set(drawn[:4])) == 4 and drawn[3] == drawn[4]  # without strips the names stay in the legend
    _, no_bars = _png_size(pattern_figure([one, two], strips, fmt="png", dpi=100, bars=False))
    _, with_bars = _png_size(pattern_figure([one, two], strips, fmt="png", dpi=100))
    assert no_bars < with_bars
    with pytest.raises(ValueError):
        pattern_figure([{"x": [1.0], "y": [1.0]}], [], fmt="svg")
    with pytest.raises(ValueError):
        pattern_figure([one], [], fmt="gif")


def test_legend_clears_the_curves_and_labels_under_it():
    """A strong peak and its Miller index under the upper-right legend: the top is raised above them."""
    import matplotlib

    from dara.server.report import figures

    matplotlib.use("Agg")
    x = np.linspace(20, 60, 800)
    pattern = {"x": x, "y": 10 + 100 * np.exp(-0.5 * ((x - 58) / 0.1) ** 2), "label": None}
    strips = [{"label": "A long phase name · COD 1234567", "two_theta": [58.0], "intensity": [100.0]},
              {"label": "Second phase · COD 7654321", "two_theta": [30.0], "intensity": [100.0]}]
    seen = {}
    original = figures._clear_legend

    def spy(figure, ax, legend, texts, points, bottom, top):
        original(figure, ax, legend, texts, points, bottom, top)
        renderer = figure.canvas.get_renderer()
        figure.canvas.draw()
        box = legend.get_window_extent(renderer)
        peak = ax.transData.transform((58.0, float(np.max(pattern["y"]) - 10) / 100))
        seen["peak_below"] = peak[1] < box.y0
        seen["texts_off"] = not any(text.get_window_extent(renderer).overlaps(box) for text in texts)
        seen["texts"] = len(texts)

    figures._clear_legend = spy
    try:
        figures.pattern_figure([pattern], strips, fmt="png", dpi=100, hkl=[(58.0, "(311)", 0)])
    finally:
        figures._clear_legend = original
    assert seen == {"peak_below": True, "texts_off": True, "texts": 1}


def test_eight_phases_of_a_figure_differ_in_colour_and_symbol(monkeypatch):
    """Five colours and five symbols came round together: the sixth phase looked like the first."""
    import math

    from dara.server.report import figures

    assert len(set(figures.PHASE_COLORS[:7])) == 7
    assert math.gcd(len(figures.PHASE_COLORS), len(figures.PHASE_MARKERS)) == 1  # a pair comes back after their product
    one, _, _ = _stacked()
    strips = [{"label": f"P{index}", "two_theta": [30.0], "intensity": [100.0]} for index in range(8)]
    pairs = []
    original = figures._clear_legend

    def spy(figure, ax, legend, *args):
        pairs.extend((handle.get_color(), handle.get_marker()) for handle in legend.legend_handles)
        original(figure, ax, legend, *args)

    monkeypatch.setattr(figures, "_clear_legend", spy)
    figures.pattern_figure([one], strips, fmt="png", dpi=72, symbols=True)
    assert len(pairs) == len(set(pairs)) == 8


@pytest.mark.parametrize(("n_patterns", "n_phases", "names"), [
    (3, 2, "legend"), (5, 7, "legend"), (22, 2, "legend"), (50, 12, "legend"), (50, 12, "strips")])
def test_stacked_figure_stays_on_a_journal_page(n_patterns, n_phases, names):
    """At 170 mm width 22 patterns, or 5 with 7 phases, were 323 and 328 mm high."""
    from dara.server.report.figures import MAX_HEIGHT_MM, pattern_figure

    one, _, _ = _stacked()
    patterns = [{**one, "label": f"S{index}"} for index in range(n_patterns)]
    strips = [{"label": f"Phase {index} (a long name)", "two_theta": [30.0], "intensity": [100.0]}
              for index in range(n_phases)]
    _, height = _png_size(pattern_figure(patterns, strips, fmt="png", dpi=100, width_mm=170, names=names))
    assert height / 100 * 25.4 <= MAX_HEIGHT_MM + 0.5
    if n_patterns == 3:  # a figure that fits keeps its height
        assert height / 100 * 25.4 == pytest.approx(201.7, abs=0.3)


def test_legend_takes_a_second_column_only_where_it_fits(monkeypatch):
    from dara.server.report import figures

    one, _, _ = _stacked()
    seen = []
    original = figures._clear_legend

    def spy(figure, ax, legend, *args):
        original(figure, ax, legend, *args)
        figure.canvas.draw()
        renderer = figure.canvas.get_renderer()
        box, frame = legend.get_window_extent(renderer), ax.get_window_extent(renderer)
        columns = len({round(text.get_window_extent(renderer).x0) for text in legend.get_texts()})
        seen.append((columns, frame.x0 <= box.x0 and box.x1 <= frame.x1))

    monkeypatch.setattr(figures, "_clear_legend", spy)
    for label, width in (("P", 170), ("A phase name too long for two columns", 85)):
        strips = [{"label": f"{label}{index}", "two_theta": [30.0], "intensity": [100.0]} for index in range(7)]
        figures.pattern_figure([one], strips, fmt="png", dpi=72, width_mm=width)
    assert seen == [(2, True), (1, True)]


def test_figure_phase_label_is_name_formula_and_space_group_without_the_record():
    from dara.server.report.figures import phase_strip_label

    assert phase_strip_label("ZnO_186_(cod_9004178)-0") == r"Zincite, ZnO ($\mathit{P}\mathrm{6}_{\mathrm{3}}\mathit{mc}$)"
    assert phase_strip_label("NiO_225_(cod_1010093)-0") == r"NiO ($\mathit{Fm}\overline{\mathrm{3}}\mathit{m}$)"
    assert "mp-" not in phase_strip_label("La(HO)3_176_(mp_mp-625394)-0")
    assert phase_strip_label("ZnO_186_(cod_9004178)-0", "My $label") == r"My \$label"


def test_hydroxide_groups_are_written_oh():
    from dara.plot import hydroxide
    from dara.server.report.html import tidy_formula

    assert hydroxide("La(HO)3") == "La(OH)3" and hydroxide("LiHO") == "LiOH" and hydroxide("ZnO") == "ZnO"
    assert tidy_formula("La(HO)3") == "La(OH)3"


def test_font_size_scales_with_width_and_minor_phase_not_starved_at_85mm():
    from dara.server.report.figures import _font_size, interleaved_hkl, pattern_figure

    assert _font_size(85.0) == 8.0
    assert _font_size(170.0) == 10.0

    # Phase 0 has a giant peak at 27.4°; Phase 1's strongest line at 28.5° sits on its flank (collides at 85 mm),
    # while Phase 1 has a clear peak at 58.3° and Phase 2 has many clear peaks. Phase 1 must still be labelled.
    x = np.linspace(10, 100, 1800)
    y = (
        10.0
        + 1000 * np.exp(-0.5 * ((x - 27.4) / 0.25) ** 2)
        + 400 * np.exp(-0.5 * ((x - 33.2) / 0.25) ** 2)
        + 300 * np.exp(-0.5 * ((x - 46.3) / 0.25) ** 2)
        + 120 * np.exp(-0.5 * ((x - 28.5) / 0.25) ** 2)
        + 150 * np.exp(-0.5 * ((x - 58.3) / 0.25) ** 2)
        + 200 * np.exp(-0.5 * ((x - 20.3) / 0.25) ** 2)
        + 150 * np.exp(-0.5 * ((x - 15.4) / 0.25) ** 2)
        + 140 * np.exp(-0.5 * ((x - 31.0) / 0.25) ** 2)
        + 130 * np.exp(-0.5 * ((x - 41.5) / 0.25) ** 2)
        + 120 * np.exp(-0.5 * ((x - 62.3) / 0.25) ** 2)
    )
    strips = [
        {"label": "Bi2O3", "two_theta": [27.4, 33.2, 46.3], "intensity": [100, 40, 30]},
        {"label": "VBiO4", "two_theta": [28.5, 58.3], "intensity": [100, 60]},
        {"label": "V2O5", "two_theta": [20.3, 15.4, 31.0, 41.5, 62.3], "intensity": [100, 75, 70, 65, 60]},
    ]
    hkl = interleaved_hkl([
        [(27.4, "(120)"), (33.2, "(200)"), (46.3, "(041)")],
        [(28.5, "(112)"), (58.3, "(312)")],
        [(20.3, "(001)"), (15.4, "(200)"), (31.0, "(400)"), (41.5, "(002)"), (62.3, "(710)")],
    ])
    svg_85 = pattern_figure([{"x": x, "y": y, "label": None}], strips, fmt="svg", width_mm=85, hkl=hkl).decode("utf-8")
    svg_170 = pattern_figure([{"x": x, "y": y, "label": None}], strips, fmt="svg", width_mm=170, hkl=hkl).decode("utf-8")
    assert "(312)" in svg_85 or "(112)" in svg_85, "Phase 1 must not be starved to 0 labels at 85 mm"
    assert "(120)" in svg_85 and "(001)" in svg_85
    assert "font: 10px" in svg_170 or "font-size: 10px" in svg_170 or "10px" in svg_170
    assert "font: 8px" in svg_85 or "font-size: 8px" in svg_85 or "8px" in svg_85


def test_peak_anchor_snaps_to_local_max_and_avoids_tall_shoulder():
    from dara.server.report.figures import _peak_anchor

    x = np.linspace(20.0, 40.0, 2001)  # 0.01 deg step
    # Tall peak at 27.4 deg and isolated peak at 30.04 deg
    y = 20.0 + 1000.0 * np.exp(-0.5 * ((x - 27.4) / 0.15) ** 2) + 400.0 * np.exp(-0.5 * ((x - 30.04) / 0.1) ** 2)

    # Slightly offset reflection near isolated peak snaps directly to peak apex (30.04)
    px, py = _peak_anchor(x, y, 30.0, half_window=0.15)
    assert px == pytest.approx(30.04, abs=0.011)
    assert py == pytest.approx(420.0, abs=1.0)

    # Reflection on steep falling shoulder of the tall 27.4 deg peak does NOT grab the tall flank
    px_s, py_s = _peak_anchor(x, y, 27.62, half_window=0.15)
    assert px_s == pytest.approx(27.62, abs=1e-6)
    assert py_s == pytest.approx(float(np.interp(27.62, x, y)), abs=1e-6)
    assert py_s < float(y[np.abs(x - 27.62) <= 0.15].max()) - 100.0

    # Pure flat region anchors at the requested position (no drift to window edge)
    px_f, py_f = _peak_anchor(x, np.full_like(x, 50.0), 35.0, half_window=0.15)
    assert px_f == pytest.approx(35.0, abs=1e-6) and py_f == pytest.approx(50.0, abs=1e-6)


def test_two_theta_crop_and_endpoint_validation(monkeypatch):
    x = np.linspace(10, 80, 1400)
    one, two = 800 * np.exp(-0.5 * ((x - 30) / 0.1) ** 2), 600 * np.exp(-0.5 * ((x - 70) / 0.1) ** 2)
    obs = 20 + one + two
    peaks = pd.DataFrame({
        "2theta": [30.0, 70.0], "phase": [A, B], "intensity": [900.0, 700.0],
        "h": [1, 2], "k": [0, 1], "l": [1, 0],
    })
    refinement = SimpleNamespace(
        plot_data=SimpleNamespace(x=x, y_obs=obs, y_calc=obs * 0.99, y_bkg=np.full_like(x, 20.0),
                                  structs={A: one * 0.99, B: two * 0.99}),
        lst_data=SimpleNamespace(phases_results={A: object(), B: object()}),
        peak_data=peaks,
    )
    cropped = fit_figure(refinement, fmt="svg", hkl_labels=True, two_theta_min=20.0, two_theta_max=45.0).decode("utf-8")
    assert "(101)" in cropped and "(210)" not in cropped and "2θ (°)" in cropped

    ident_cropped = fit_figure(
        _identification(), fmt="svg", two_theta_min=20.0, two_theta_max=40.0
    ).decode("utf-8")
    assert "(101)" in ident_cropped and "(311)" not in ident_cropped and "2θ (°)" in ident_cropped

    with pytest.raises(ValueError):
        fit_figure(refinement, fmt="svg", two_theta_min=60.0, two_theta_max=30.0)

    client, _, _ = _context(monkeypatch, final=_refinement(7.0), results=[_refinement(7.0)])
    ok = client.get("/api/task/9/figure.svg?two_theta_min=20&two_theta_max=50")
    assert ok.status_code == 200 and ok.headers.get("Cache-Control") == "private, max-age=60"
    assert client.get("/api/task/9/figure.svg?two_theta_min=50&two_theta_max=20").status_code == 422


def test_rietveld_hkl_phase_colored_centered_and_clears_annotations():
    from dara.server.report import figures

    x = np.linspace(10, 80, 1400)
    one = 800 * np.exp(-0.5 * ((x - 25.0) / 0.1) ** 2)
    two = 500 * np.exp(-0.5 * ((x - 45.0) / 0.1) ** 2) + 350 * np.exp(-0.5 * ((x - 60.0) / 0.1) ** 2)
    obs = 20 + one + two
    peaks = pd.DataFrame({
        "2theta": [25.0, 45.0, 60.0], "phase": [A, B, B],
        "intensity": [900.0, 500.0, 350.0],
        "h": [1, 1, 2], "k": [0, 1, 0], "l": [1, 0, 0],
    })
    refinement = SimpleNamespace(
        plot_data=SimpleNamespace(x=x, y_obs=obs, y_calc=obs * 0.99, y_bkg=np.full_like(x, 20.0),
                                  structs={A: one * 0.99, B: two * 0.99}),
        lst_data=SimpleNamespace(phases_results={A: object(), B: object()}),
        peak_data=peaks,
    )
    seen = {}
    original = figures._draw_hkl_labels

    def spy(figure, ax, legend, *args, **kwargs):
        original(figure, ax, legend, *args, **kwargs)
        renderer = figure.canvas.get_renderer()
        obs_list = list(kwargs.get("obstacles") or ())
        hkl_texts = [t for t in ax.texts if t not in obs_list]
        seen["colors"] = {t.get_text(): t.get_color() for t in hkl_texts}
        seen["align"] = [(t.get_ha(), t.get_va(), t.get_rotation_mode()) for t in hkl_texts]
        seen["clears_note"] = all(
            not t.get_window_extent(renderer).overlaps(note.get_window_extent(renderer))
            for t in hkl_texts for note in obs_list
        )

    figures._draw_hkl_labels = spy
    try:
        fit_figure(
            refinement, fmt="png", dpi=100, hkl_labels=True,
            annotations=[{"two_theta": 45.0, "intensity": 520.0, "text": "Overlap note"}],
        )
    finally:
        figures._draw_hkl_labels = original
    assert seen["colors"].get("(101)") == figures.PHASE_COLORS[0]
    assert seen["colors"].get("(200)") == figures.PHASE_COLORS[1]
    assert all(item == ("left", "center", "anchor") for item in seen["align"])
    assert seen["clears_note"] is True


# --- which peaks get a Miller index (P1), the legend over a zoom (P10), index spacing (M32) -----------

def _two_phase_fit(structs=True):
    """A makes the tall peak at 30°, where B's strongest line (110) also falls (B adds 1.5 % of it); B's own
    peak at 50°; A's (220) at 60° has 2 % of A's strongest, its (311) at 70° 5 %."""
    x = np.linspace(10, 80, 2801)

    def peak(centre, height):
        return height * np.exp(-0.5 * ((x - centre) / 0.1) ** 2)

    a = peak(30.0, 1000.0) + peak(60.0, 20.0) + peak(70.0, 50.0)
    b = peak(30.02, 15.0) + peak(50.0, 6.0)
    calc = 20 + a + b
    peaks = pd.DataFrame({"2theta": [30.0, 60.0, 70.0, 30.02, 50.0], "phase": [A, A, A, B, B],
                          "intensity": [1000.0, 20.0, 50.0, 15.0, 6.0],
                          "h": [1, 2, 3, 1, 2], "k": [0, 2, 1, 1, 0], "l": [1, 0, 1, 0, 0]})
    return SimpleNamespace(
        plot_data=SimpleNamespace(x=x, y_obs=calc.copy(), y_calc=calc, y_bkg=np.full_like(x, 20.0),
                                  **({"structs": {A: a, B: b}} if structs else {})),
        lst_data=SimpleNamespace(phases_results={A: object(), B: object()}), peak_data=peaks,
    )


def _drawn_labels(monkeypatch, refinement, **kwargs):
    """``{text: (2θ, colour)}`` of the Miller indices on the saved figure, and the figure's own checks."""
    from dara.server.report import figures

    seen = {}
    original = figures._save

    def spy(figure, fmt, dpi):
        ax = figure.axes[0]
        renderer = figure.canvas.get_renderer()
        figure.canvas.draw()
        frame, box = ax.get_window_extent(renderer), ax.get_legend().get_window_extent(renderer)
        data = refinement.plot_data
        x = np.asarray(data.x, dtype=float)
        top = np.fmax(np.asarray(data.y_obs, dtype=float), np.asarray(data.y_calc, dtype=float))
        shown = (x >= ax.get_xlim()[0]) & (x <= ax.get_xlim()[1])
        points = ax.transData.transform(np.column_stack([x[shown], top[shown]]))
        seen["covered"] = int(((points[:, 0] > box.x0) & (points[:, 0] < box.x1)
                               & (points[:, 1] > box.y0) & (points[:, 1] < box.y1)).sum())
        seen["legend_inside"] = frame.y0 <= box.y0 and box.y1 <= frame.y1
        labels = [text for text in ax.texts if text.get_rotation() == 90]
        seen["labels"] = {text.get_text(): (float(text.xy[0]), text.get_color()) for text in labels}
        seen["in_frame"] = all(frame.x0 - 0.5 <= text.get_window_extent(renderer).x0
                               and text.get_window_extent(renderer).x1 <= frame.x1 + 0.5
                               and text.get_window_extent(renderer).y1 <= frame.y1 + 0.5 for text in labels)
        return original(figure, fmt, dpi)

    monkeypatch.setattr(figures, "_save", spy)
    fit_figure(refinement, fmt="png", dpi=100, hkl_labels=True, **kwargs)
    return seen


def test_hkl_label_only_on_a_peak_its_phase_makes(monkeypatch):
    """B's strongest line under A's tall peak is not written there (B makes 1.5 % of it); A's 2 % line makes
    no visible peak; B's (200) is written on B's own peak, in B's colour."""
    from dara.server.report.figures import PHASE_COLORS

    seen = _drawn_labels(monkeypatch, _two_phase_fit())
    assert set(seen["labels"]) == {"(101)", "(200)", "(311)"}
    assert seen["labels"]["(101)"][1] == PHASE_COLORS[0] and seen["labels"]["(311)"][1] == PHASE_COLORS[0]
    assert seen["labels"]["(200)"] == (pytest.approx(50.0, abs=0.03), PHASE_COLORS[1])
    assert seen["in_frame"] and seen["covered"] == 0 and seen["legend_inside"]
    # without the phases' own profiles nothing tells which phase makes a peak: no index is written
    assert _drawn_labels(monkeypatch, _two_phase_fit(structs=False))["labels"] == {}
    # one phase: the calculated curve above background is its profile
    single = _two_phase_fit(structs=False)
    single.lst_data.phases_results = {A: object()}
    single.peak_data = single.peak_data[single.peak_data["phase"] == A]
    assert set(_drawn_labels(monkeypatch, single)["labels"]) == {"(101)", "(311)"}


def test_zoom_on_a_peak_under_the_legend_keeps_its_label_and_the_data_clear(monkeypatch):
    """A zoom whose strongest peak sits under the upper-right legend: the legend covered the peak and its
    label was dropped (P10). Now no data point lies under the legend and the peak keeps its label, at both
    journal widths; a figure whose peaks leave the legend's corner low keeps the legend inside the frame."""
    x = np.linspace(28, 37, 901)
    one = 7000 * np.exp(-0.5 * ((x - 30.18) / 0.06) ** 2) + 16000 * np.exp(-0.5 * ((x - 35.48) / 0.06) ** 2)
    calc = 2300 + one
    refinement = SimpleNamespace(
        plot_data=SimpleNamespace(x=x, y_obs=calc.copy(), y_calc=calc, y_bkg=np.full_like(x, 2300.0), structs={A: one}),
        lst_data=SimpleNamespace(phases_results={A: object()}),
        peak_data=pd.DataFrame({"2theta": [30.18, 35.48], "phase": [A, A], "intensity": [32.0, 100.0],
                                "h": [2, 3], "k": [2, 1], "l": [0, 1]}),
    )
    for width in (170, 85):
        seen = _drawn_labels(monkeypatch, refinement, width_mm=width)
        assert seen["covered"] == 0 and seen["in_frame"], width
        assert {"(311)", "(220)"} <= set(seen["labels"]), width
    assert _drawn_labels(monkeypatch, _two_phase_fit(), width_mm=170)["legend_inside"]


def test_hkl_text_separates_two_digit_indices():
    from dara.server.report.figures import _hkl_text

    assert _hkl_text([1, 2, 0]) == "(120)" and _hkl_text([1, 1, -1]) == r"$(11\overline{1})$"
    assert _hkl_text([0, 16, 0]) == "(0 16 0)"  # never read as (0160)
    assert _hkl_text([2, 16, -1]) == r"$(2\ 16\ \overline{1})$"  # mathtext drops a plain space
    assert _hkl_text([-10, 0, 2]) == r"$(\overline{10}\ 0\ 2)$"


def test_hkl_overline_digits_share_baseline():
    """Overlined digits in mathtext stay on the exact same baseline as plain digits (no crooked bar)."""
    import matplotlib
    from matplotlib import mathtext
    from matplotlib.font_manager import FontProperties
    from dara.server.report.figures import _rc

    with matplotlib.rc_context(_rc(8.0)):
        parser = mathtext.MathTextParser("path")
        for expr in (r"$(32\overline{2})$", r"$(\overline{10}\ 0\ \overline{2})$"):
            parsed = parser.parse(expr, dpi=72, prop=FontProperties(size=6.4))
            ys = [round(float(g[5]), 4) for g in parsed.glyphs]
            assert len(set(ys)) == 1, f"baseline drift in {expr}: {ys}"
            assert parsed.rects, f"missing overline rect in {expr}"


def test_identification_labels_stay_inside_the_frame(monkeypatch):
    """A phase's strongest line at the very end of the range: its index crossed the frame (M6)."""
    from dara.server.report import figures

    ident = _identification()
    x = ident.plot_data.x
    ident.plot_data.y_obs = ident.plot_data.y_obs + 400 * np.exp(-0.5 * ((x - 79.95) / 0.05) ** 2)
    ident.peak_data = pd.concat([ident.peak_data, pd.DataFrame(
        {"2theta": [79.95], "phase": [B], "intensity": [500.0], "h": [4], "k": [0], "l": [0]})], ignore_index=True)
    seen = {}
    original = figures._pattern_hkl

    def spy(figure, ax, *args, **kwargs):
        top, labels = original(figure, ax, *args, **kwargs)
        renderer = figure.canvas.get_renderer()
        frame = ax.get_window_extent(renderer)
        seen["texts"] = [label.get_text() for label in labels]
        seen["inside"] = all(frame.x0 - 0.5 <= label.get_window_extent(renderer).x0
                             and label.get_window_extent(renderer).x1 <= frame.x1 + 0.5 for label in labels)
        return top, labels

    monkeypatch.setattr(figures, "_pattern_hkl", spy)
    for width in (170, 85):
        fit_figure(ident, fmt="png", dpi=100, width_mm=width)
        assert seen["inside"] and "(101)" in seen["texts"] and "(400)" not in seen["texts"], width


def test_identification_figure_labels_dominant_phase_and_observed_peaks_only(monkeypatch):
    """RM5: when two phases share a peak (even if the dominant phase is listed second), the label
    goes to the dominant phase; a line with no observed peak gets no label."""
    from dara.server.report import figures

    x = np.linspace(10, 80, 1400)
    # Observed peak at 18.49° (shared by minor A and dominant B) and at 35.5° (dominant B); nothing at 48.92°.
    y = (200.0
         + 1500.0 * np.exp(-0.5 * ((x - 18.49) / 0.08) ** 2)
         + 4000.0 * np.exp(-0.5 * ((x - 35.50) / 0.08) ** 2))
    peaks = pd.DataFrame({
        "2theta": [18.424, 48.92, 18.455, 35.46],
        "phase": [A, A, B, B],
        "intensity": [747.0, 500.0, 1530.0, 4180.0],
        "h": [0, 1, 1, 3], "k": [0, 0, 1, 1], "l": [1, 2, 1, 1],
    })
    # Minor phase A is listed FIRST, dominant phase B SECOND.
    refinement = SimpleNamespace(
        plot_data=SimpleNamespace(x=x, y_obs=y, y_calc=None, y_bkg=np.full_like(x, 200.0)),
        lst_data=SimpleNamespace(phases_results={A: object(), B: object()}),
        peak_data=peaks,
    )
    seen = {}
    original = figures._pattern_hkl

    def spy(figure, ax, *args, **kwargs):
        top, labels = original(figure, ax, *args, **kwargs)
        seen["labels"] = {label.get_text(): label.get_color() for label in labels}
        return top, labels

    monkeypatch.setattr(figures, "_pattern_hkl", spy)
    fit_figure(refinement, fmt="svg")
    assert "(111)" in seen["labels"] and seen["labels"]["(111)"] == figures.PHASE_COLORS[1]
    assert "(311)" in seen["labels"] and seen["labels"]["(311)"] == figures.PHASE_COLORS[1]
    assert "(001)" not in seen["labels"], "minor phase must not claim a peak dominated by phase B"
    assert "(102)" not in seen["labels"], "reflection with no observed peak must not be labelled"


def test_identification_figure_fallback_keeps_minor_phase_peak_in_high_dynamic_range(monkeypatch):
    """RM5: without explicit observed_peaks, the fallback peak detector must not drop a minor phase's
    ~1 % peak next to a tall major-phase peak while still ignoring flat noise."""
    from dara.server.report import figures

    rng = np.random.default_rng(7)
    x = np.linspace(10, 80, 3501)
    y = (
        500.0
        + rng.normal(0.0, 25.0, size=x.size)
        + 19000.0 * np.exp(-0.5 * ((x - 27.68) / 0.08) ** 2)
        + 260.0 * np.exp(-0.5 * ((x - 19.19) / 0.08) ** 2)
    )
    peaks = pd.DataFrame({
        "2theta": [27.68, 19.25, 48.92],
        "phase": [A, B, B],
        "intensity": [19000.0, 260.0, 200.0],
        "h": [1, 0, 1], "k": [2, 1, 0], "l": [0, 1, 2],
    })
    refinement = SimpleNamespace(
        plot_data=SimpleNamespace(x=x, y_obs=y, y_calc=None, y_bkg=np.full_like(x, 500.0)),
        lst_data=SimpleNamespace(phases_results={A: object(), B: object()}),
        peak_data=peaks,
    )
    seen = {}
    original = figures._pattern_hkl

    def spy(figure, ax, *args, **kwargs):
        top, labels = original(figure, ax, *args, **kwargs)
        seen["labels"] = {label.get_text(): label.get_color() for label in labels}
        return top, labels

    monkeypatch.setattr(figures, "_pattern_hkl", spy)
    fit_figure(refinement, fmt="svg")
    assert "(120)" in seen["labels"] and seen["labels"]["(120)"] == figures.PHASE_COLORS[0]
    assert "(011)" in seen["labels"] and seen["labels"]["(011)"] == figures.PHASE_COLORS[1]
    assert "(102)" not in seen["labels"]


def test_interactive_custom_edits_and_meta_no_backfill():
    x = np.linspace(15, 70, 1200)
    p1 = 15000 * np.exp(-0.5 * ((x - 27.7) / 0.08) ** 2)
    p2 = 4500 * np.exp(-0.5 * ((x - 33.4) / 0.08) ** 2)
    p3 = 2200 * np.exp(-0.5 * ((x - 46.5) / 0.08) ** 2)
    y = 120 + p1 + p2 + p3
    peaks = pd.DataFrame({
        "2theta": [27.7, 33.4, 46.5],
        "phase": [A, A, B],
        "intensity": [1000.0, 400.0, 350.0],
        "h": [1, 2, 0], "k": [2, 0, 4], "l": [0, 0, 1],
    })
    ref = SimpleNamespace(
        plot_data=SimpleNamespace(x=x, y_obs=y, y_calc=y, y_bkg=np.full_like(x, 120.0), structs={A: p1 + p2, B: p3}),
        lst_data=SimpleNamespace(phases_results={A: object(), B: object()}),
        peak_data=peaks,
    )
    base_meta = {}
    base_svg = fit_figure(ref, fmt="svg", hkl_labels=True, meta_out=base_meta).decode("utf-8")
    assert base_meta["axes_box"]["width"] > 0.5
    assert base_meta["legend"] and not base_meta["legend"]["hidden"]
    assert len(base_meta["phases"]) == 2
    assert len(base_meta["reflections"]) >= 3
    ids = [item["id"] for item in base_meta["hkl_items"]]
    assert len(ids) >= 2 and "(120)" in base_svg

    # Hide one HKL (must not backfill any new HKL), move one with leader, rename phase & axes, add HKL while auto off, add Korean text box
    edited_meta = {}
    custom = {
        "phase_labels": {A: "Custom_2Phase", B: "Secondary^1"},
        "xlabel": "2theta (deg)",
        "ylabel": "Counts",
        "legend_pos": [0.75, 0.85],
        "hkl_hidden": [ids[0]],
        "hkl_moves": {ids[1]: {"ax_x": 0.45, "ax_y": 0.65, "leader": True}},
        "text_boxes": [{"id": "t1", "text": "샘플 테스트", "ax_x": 0.3, "ax_y": 0.5, "color": "#0072B2", "boxed": True}],
    }
    svg_edited = fit_figure(ref, fmt="svg", hkl_labels=True, custom=custom, meta_out=edited_meta).decode("utf-8")
    assert "Counts" in svg_edited and "2theta (deg)" in svg_edited
    assert len(edited_meta["hkl_items"]) == len(base_meta["hkl_items"]) - 1
    assert all(item["id"] != ids[0] for item in edited_meta["hkl_items"])
    moved = [item for item in edited_meta["hkl_items"] if item["id"] == ids[1]][0]
    assert moved["moved"] and moved["leader"]
    assert len(edited_meta["text_items"]) == 1 and edited_meta["text_items"][0]["text"] == "샘플 테스트"

    # Adding an HKL explicitly works even when auto hkl_labels=False and legend is hidden
    added_meta = {}
    added_svg = fit_figure(
        ref, fmt="svg", hkl_labels=False,
        custom={
            "legend_hidden": True,
            "hkl_added": [{"id": "0:33.400:(2 0 0)", "two_theta": 33.4, "hkl": [2, 0, 0], "phase_index": 0}],
        },
        meta_out=added_meta,
    ).decode("utf-8")
    assert added_meta["legend"] == {"hidden": True}
    assert any(item["custom"] and item["hkl"] == [2, 0, 0] for item in added_meta["hkl_items"])
    assert "(200)" in added_svg


def _asgi_post(app, path, payload):
    import asyncio
    import json

    body = json.dumps(payload).encode("utf-8")

    async def run():
        messages = []

        async def receive():
            return {"type": "http.request", "body": body, "more_body": False}

        async def send(message):
            messages.append(message)

        await app({
            "type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1",
            "method": "POST", "scheme": "http", "path": path, "root_path": "",
            "query_string": b"", "server": ("test", 80), "client": ("test", 123),
            "headers": [(b"content-type", b"application/json")],
        }, receive, send)
        start = next(item for item in messages if item["type"] == "http.response.start")
        raw = b"".join(item.get("body", b"") for item in messages if item["type"] == "http.response.body")
        headers = {key.decode().title(): value.decode() for key, value in start["headers"]}
        return SimpleNamespace(status_code=start["status"], content=raw, headers=headers, text=raw.decode("utf-8", "replace"))

    return asyncio.run(run())


def test_interactive_figure_endpoint(monkeypatch):
    import json

    client, _, _ = _context(monkeypatch, final=_refinement(7.0), results=[_refinement(7.0)])
    prev = _asgi_post(client.app, "/api/task/9/figure-interactive", {
        "format": "preview",
        "hkl": True,
        "custom": {"xlabel": "Bragg 2θ (°)", "text_boxes": [{"id": "tb1", "text": "Peak A", "ax_x": 0.4, "ax_y": 0.7}]},
    })
    assert prev.status_code == 200
    body = json.loads(prev.text)
    assert "<svg" in body["svg"] and "axes_box" in body["meta"]
    assert len(body["meta"]["text_items"]) == 1

    png = _asgi_post(client.app, "/api/task/9/figure-interactive", {
        "format": "png",
        "dpi": 100,
        "width_mm": 85,
        "hkl": False,
        "custom": {"ylabel": "Scaled I"},
    })
    assert png.status_code == 200 and png.headers["Content-Type"] == "image/png"
    assert png.content.startswith(b"\x89PNG\r\n\x1a\n")
    assert "dara_task_9_Sample_figure_85mm_nolabels_100dpi.png" in png.headers["Content-Disposition"]


def test_custom_phase_label_with_korean_and_subscript_uses_cjk_mathtext():
    import warnings
    from dara.server.report import figures

    assert figures._has_cjk({"phase_labels": {"0": "alpha-Bi_2O_3 (단사정)"}}) is True
    assert figures._has_cjk({"phase_labels": {"0": "Bi_2O_3"}}) is False
    refinement = _refinement(5.0)
    with warnings.catch_warnings(record=True) as caught:
        warnings.simplefilter("always")
        out = figures.fit_figure(
            refinement,
            fmt="png",
            dpi=100,
            custom={"phase_labels": {A: "alpha-Bi_2O_3 (단사정)"}},
        )
    assert out.startswith(b"\x89PNG\r\n\x1a\n")
    if figures._cjk_font() is not None:
        dummy_warnings = [w for w in caught if "substituting with a dummy symbol" in str(w.message)]
        assert not dummy_warnings, [str(w.message) for w in dummy_warnings]


def test_fit_and_identification_figure_legend_modes_and_custom_sizes():
    from dara.server.report import figures

    refinement = _refinement(5.0)
    for mode in ("legend", "strips", "yaxis"):
        meta = {}
        out = figures.fit_figure(
            refinement,
            fmt="png",
            dpi=100,
            width_mm=170,
            hkl_labels=True,
            names=mode,
            custom={
                "xlabel": "Bragg Angle 2θ (deg)",
                "ylabel": "Counts",
                "xlabel_size": 12.5,
                "ylabel_size": 11.0,
                "tick_size": 9.5,
                "legend_size": 8.5,
                "hkl_size": 7.5,
                "height_ratio": 0.78,
            },
            meta_out=meta,
            include_reflections=False,
        )
        assert out.startswith(b"\x89PNG\r\n\x1a\n")
        assert meta["xlabel_box"] and meta["ylabel_box"]
        assert meta["font_sizes"] == {
            "xlabel": 12.5, "ylabel": 11.0, "tick": 9.5, "legend": 8.5, "hkl": 7.5,
        }
        assert meta["aspect"] > 0
        assert "reflections" not in meta
        if mode in ("strips", "yaxis"):
            assert len(meta["strip_labels"]) == len(refinement.lst_data.phases_results)
        else:
            assert meta["strip_labels"] == []

    id_ref = _refinement(5.0)
    id_ref.plot_data.y_calc = None
    id_meta = {}
    id_out = figures.identification_figure(
        id_ref,
        fmt="png",
        dpi=100,
        width_mm=170,
        names="yaxis",
        bars=True,
        custom={"xlabel_size": 12.0, "height_ratio": 0.65},
        meta_out=id_meta,
        include_reflections=True,
    )
    assert id_out.startswith(b"\x89PNG\r\n\x1a\n")
    assert len(id_meta["strip_labels"]) == len(id_ref.lst_data.phases_results)
    assert "reflections" in id_meta


def test_interactive_figure_png_preview_and_reflections_toggle(monkeypatch):
    import json

    client, _, _ = _context(monkeypatch, final=_refinement(7.0), results=[_refinement(7.0)])
    prev = _asgi_post(client.app, "/api/task/9/figure-interactive", {
        "format": "preview",
        "preview_format": "png",
        "include_reflections": False,
        "hkl": True,
        "names": "yaxis",
        "custom": {"xlabel_size": 13.0, "height_ratio": 0.72},
    })
    assert prev.status_code == 200
    body = json.loads(prev.text)
    assert body["image"].startswith("data:image/png;base64,")
    assert body["aspect"] > 0
    assert "reflections" not in body["meta"]
    assert body["meta"]["font_sizes"]["xlabel"] == 13.0
    assert "yaxis" in body["filename"]
