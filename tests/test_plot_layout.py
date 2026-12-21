import re
from pathlib import Path

import pytest
from types import SimpleNamespace

import numpy as np
import pandas as pd

from dara.plot import AXIS, GRID, PHASE_COLORS, TEXT, TEXT_SECONDARY, peaks_in_fit_range, visualize


def test_practical_plot_layout_preserves_profiles_and_reflections():
    names = [f"phase_{i}" for i in range(12)]
    result = SimpleNamespace(
        plot_data=SimpleNamespace(
            x=[10., 20., 30.], y_obs=[5., 20., 8.],
            y_calc=[6., 18., 9.], y_bkg=[1., 1., 1.],
            structs={name: [1., 2., 1.] for name in names},
        ),
        lst_data=SimpleNamespace(pattern_name="test", rwp=8.),
        peak_data=pd.DataFrame([
            {"phase": name, "2theta": 20., "intensity": 2.} for name in names
        ]),
        get_phase_weights=lambda: {},
    )
    fig = visualize(result, diff_offset=True,
                    missing_peaks=[[20., 0.], [31., 1.]],
                    extra_peaks=[[9., 1.]],
                    intensity_mismatch_peaks=[[10., 0.], [40., 0.]])
    diff = next(trace for trace in fig.data if trace.name == "Difference")
    np.testing.assert_equal(diff.y, [-1., 2., -1.])
    assert diff.yaxis == "y2"
    reflections = [trace for trace in fig.data if trace.meta == "reflection"]
    assert len({trace.y[0] for trace in reflections}) == 12
    assert all(trace.visible == "legendonly" and trace.yaxis is None for trace in reflections)
    assert "hkl" in reflections[0].hovertemplate
    missing = next(trace for trace in fig.data if trace.name == "Unexplained peaks")
    assert missing.y[0] == 0.
    assert missing.visible is True
    assert list(missing.x) == [20.]
    assert len(next(t for t in fig.data if t.name == "Extra peaks").x) == 0
    assert list(next(t for t in fig.data if t.name == "Intensity mismatch").x) == [10.]
    assert fig.layout.xaxis2.matches == "x"
    assert fig.layout.xaxis2.title.text == "2θ (°)"
    assert fig.layout.yaxis2.title.text == "Obs − calc"
    assert next(t for t in fig.data if t.name == "Observed").marker.color == "rgba(0,0,0,.75)"
    assert next(t for t in fig.data if t.name == "Calculated").line.color == "#d4380d"
    assert not any("Missing" in str(t.name) for t in fig.data)
    assert "RebeccaPurple" not in fig.to_json()
    assert not {"blue", "green"} & {
        getattr(getattr(t, k), "color", None) for t in fig.data for k in ("marker", "line")}
    assert any(t.fill == "tonexty" and t.visible == "legendonly" and t.legendgroup in names for t in fig.data)
    # the page's ink, hairline and grid; the phases in the palette of the UI, which comes round after eight
    assert fig.layout.font.color == TEXT == "#1c1f1d"
    assert fig.layout.yaxis.linecolor == fig.layout.xaxis2.tickcolor == AXIS == "#c9cdc6"
    assert fig.layout.yaxis.gridcolor == fig.layout.yaxis2.gridcolor == GRID == "#eef0ec"
    assert [trace.marker.color for trace in reflections] == [PHASE_COLORS[i % len(PHASE_COLORS)] for i in range(12)]
    assert next(t for t in fig.data if t.fill == "tonexty" and t.legendgroup == names[1]).line.color == PHASE_COLORS[1]


def test_plot_is_in_the_measured_units_and_ticks_carry_the_lattice_d():
    from pymatgen.core import Lattice

    spinel = "MnCr2O4_227_(cod_9012051)"
    lattice = Lattice.cubic(8.4545)
    result = SimpleNamespace(
        # BGMN's .dia: observed, calculated and background one count above the measured file
        plot_data=SimpleNamespace(
            x=[34., 35., 36.], y_obs=[11., 101., 21.], y_calc=[10., 99., 21.], y_bkg=[6., 6., 6.],
            structs={spinel: [3., 90., 14.]},
        ),
        lst_data=SimpleNamespace(phases_results={spinel: SimpleNamespace(get_structure=lambda: SimpleNamespace(lattice=lattice))}),
        # the tick of (311) sits where the specimen displacement put it
        peak_data=pd.DataFrame([{"phase": spinel, "2theta": 35.2, "intensity": 100., "h": 1, "k": 3, "l": 1}]),
        get_phase_weights=lambda: {spinel: 1.0},
    )
    fig = visualize(result)
    curve = {trace.name: list(trace.y) for trace in fig.data if not trace.meta}
    assert curve["Observed"] == [10., 100., 20.] and curve["Calculated"] == [9., 98., 20.]
    assert curve["Background"] == [5., 5., 5.]
    assert list(next(t for t in fig.data if t.name == "Difference").y) == [1., 2., 0.]  # unchanged
    assert list(next(t for t in fig.data if t.meta == "phase-profile" and t.fill == "tonexty").y) == [8., 95., 19.]
    tick = next(t for t in fig.data if t.meta == "reflection")
    h, k, l, intensity, d = np.asarray(tick.customdata, dtype=float)[0]
    assert (h, k, l, intensity) == (3, 1, 1, 100)  # the indices a paper writes
    assert d == pytest.approx(8.4545 / np.sqrt(11))  # 2.5491 Å: the peak list's d, not Bragg's law on 35.2°
    assert abs(d - 1.540598 / (2 * np.sin(np.radians(35.2 / 2)))) > 1e-3
    assert tick.hovertemplate.startswith("2θ %{x:.4f}°<br>d %{customdata[4]:.4f} Å<br>hkl %{text}<br>Intensity: %{customdata[3]:.1f}<extra>")
    assert "_(cod_" not in tick.hovertemplate
    profile = next(t for t in fig.data if t.meta == "phase-profile" and t.fill == "tonexty")
    assert "_(cod_" not in profile.hovertemplate
    assert fig.layout.xaxis.tickfont.color == fig.layout.yaxis.tickfont.color == TEXT_SECONDARY == "#4a504c"
    assert list(tick.text) == ["(311)"]  # as the app writes it
    # without a refined cell (an identification, a Le Bail phase) the tick has no d of its own
    result.lst_data = SimpleNamespace(phases_results={})
    tick = next(t for t in visualize(result).data if t.meta == "reflection")
    assert len(tick.customdata[0]) == 4 and "customdata[4]" not in tick.hovertemplate


def test_unexplained_peak_markers_distinguish_significant_and_minor():
    result = SimpleNamespace(
        plot_data=SimpleNamespace(
            x=[10., 30., 50., 70.], y_obs=[10., 200., 50., 10.],
            y_calc=[10., 180., 50., 10.], y_bkg=[10., 10., 10., 10.],
            structs={},
        ),
        lst_data=SimpleNamespace(pattern_name="test", rwp=5.),
        peak_data=pd.DataFrame(columns=["phase", "2theta", "intensity"]),
        get_phase_weights=lambda: {},
    )
    fig = visualize(
        result,
        missing_peaks=[[5., 1.], [30.4, 2.], [31.9, 5.], [57.0, 1.5], [80., 1.]],
        missing_classes=["minor", "minor", "significant", "minor", "significant"],
    )
    missing = next(t for t in fig.data if t.name == "Unexplained peaks")
    assert list(missing.x) == [30.4, 31.9, 57.0]
    assert list(missing.marker.symbol) == [153, 53, 153]  # open for minor, filled for significant
    assert list(missing.text) == ["Minor unexplained peak", "Significant unexplained peak", "Minor unexplained peak"]


def test_phase_palette_is_the_one_of_the_ui():
    """One phase palette on every screen: the Python plots draw with TRAY_LINES of composition.mjs."""
    source = Path(__file__).resolve().parents[1] / "src/dara/server/ui/src/components/composition.mjs"
    listed = re.search(r"TRAY_LINES = \[([^\]]*)\]", source.read_text(encoding="utf-8")).group(1)
    assert tuple(re.findall(r"#[0-9a-fA-F]{6}", listed)) == PHASE_COLORS


def test_identification_strip_names_are_in_ink_behind_a_square_in_the_phase_colour():
    from dara.identification import IdentificationDocument, IdentificationFit

    lines = {"two_theta": [31.8, 36.3], "intensity": [60.0, 100.0], "hkl": [(1, 0, 0), (1, 0, 1)]}
    document = IdentificationDocument(None, {}, [], [
        {"name": "ZnO_186_(cod_9004178)", "formula": "ZnO", "spacegroup": 186, "reflections": lines},
        {"name": "TiO2_136_(cod_9007432)", "formula": "TiO2", "spacegroup": 136, "reflections": lines},
    ], unexplained_peaks=[])
    x = np.linspace(20.0, 60.0, 5)
    document.__dict__["final_result"] = IdentificationFit(x, np.ones(5), np.zeros(5), None, {})  # the cached property's value
    figure = document.figure()
    assert figure.layout.yaxis2.ticktext == (
        "Peaks", f'<span style="color:{PHASE_COLORS[0]}">■</span> ZnO',
        f'<span style="color:{PHASE_COLORS[1]}">■</span> TiO<sub>2</sub>')
    assert [trace.line.color for trace in figure.data if trace.meta == "reference-sticks"] == list(PHASE_COLORS[:2])
    assert figure.layout.font.color == TEXT and figure.layout.yaxis2.linecolor == AXIS
    assert figure.layout.xaxis.tickfont.color == figure.layout.yaxis.tickfont.color == TEXT_SECONDARY == "#4a504c"
    assert figure.layout.yaxis.gridcolor == GRID


def test_peak_range_boundaries_empty_and_nonfinite():
    peaks = [[9., 1.], [10., 2.], [30., 3.], [31., 4.], [np.nan, np.nan]]
    np.testing.assert_equal(peaks_in_fit_range(peaks, [30., 10.]), [[10., 2.], [30., 3.]])
    assert peaks_in_fit_range(None, [10., 30.]) is None
    assert peaks_in_fit_range([], [10., 30.]).shape == (0, 2)
    assert peaks_in_fit_range(peaks, []).shape == (0, 2)


@pytest.mark.parametrize("symbol,html,mathtext", [
    ("P6_3mc", "<i>P</i>6<sub>3</sub><i>mc</i>", r"$\mathit{P}\mathrm{6}_{\mathrm{3}}\mathit{mc}$"),
    ("Fd-3m", '<i>Fd</i><span style="text-decoration:overline">3</span><i>m</i>', r"$\mathit{Fd}\overline{\mathrm{3}}\mathit{m}$"),
    ("P2_1/c", "<i>P</i>2<sub>1</sub>/<i>c</i>", None),
    ("P21/c", "<i>P</i>2<sub>1</sub>/<i>c</i>", None),
    ("Ia-3", '<i>Ia</i><span style="text-decoration:overline">3</span>', None),
    ("R-3m:H", '<i>R</i><span style="text-decoration:overline">3</span><i>m</i>', None),
    ("Pmn2_1", "<i>Pmn</i>2<sub>1</sub>", None),
    ("P63/mmc", "<i>P</i>6<sub>3</sub>/<i>mmc</i>", r"$\mathit{P}\mathrm{6}_{\mathrm{3}}\mathrm{/}\mathit{mmc}$"),
    ("C12/c1", "<i>C</i>2/<i>c</i>", None),
    ("P312", "<i>P</i>312", None),  # not P3₁2: the symbol table decides
    ("P-421m", '<i>P</i><span style="text-decoration:overline">4</span>2<sub>1</sub><i>m</i>', None),
])
def test_space_group_symbols_follow_international_tables(symbol, html, mathtext):
    from dara.plot import spacegroup_html, spacegroup_mathtext

    assert spacegroup_html(symbol) == html
    if mathtext:
        assert spacegroup_mathtext(symbol) == mathtext
