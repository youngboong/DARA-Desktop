"""FPA instrument profiles stand in for GEOMET: compare with the bundled GEOMET .ger files."""
import math
import os

import numpy as np
import pytest

from dara import fpa_instrument as fi
from dara import instrument_profiles as ip


def read_ger(text):
    blocks = []
    for line in text.splitlines():
        if line.startswith("THETA="):
            fields = dict(item.split("=") for item in line.split())
            blocks.append({"two_theta": 2 * float(fields["THETA"]), "gsum": float(fields["GSUM"]), "rows": []})
        elif blocks and line.strip():
            blocks[-1]["rows"].append([float(v) for v in line.split()])
    return blocks


def fwhm_and_centroid(rows, two_theta):
    """FWHM and centroid (deg 2theta) of a .ger block."""
    x = np.linspace(-3, 3, 24001) if two_theta < 10 else np.linspace(-1, 1, 8001)
    d = x * math.pi / 360
    y = sum(w * 2 / (math.pi * b) / (1 + ((d + p) / b) ** 2) ** 2 for w, p, b in rows)
    above = np.where(y >= y.max() / 2)[0]
    return x[above[-1]] - x[above[0]], float((x * y).sum() / y.sum())


def test_device_values_evaluates_expressions_and_skips_unsafe_text():
    text = "R=145\npi=2*acos(0)\ndiv=1\nHSlitW=2*tan(div*pi/360)*(R-HSlitR)\nHSlitR=20\n" \
           "irr=10\nW=irr*sin(pi*zweiTheta/360)\nzweiTheta[2]=8\nzweiTheta[1]=2\nX=().__class__\nGEOMETRY=REFLEXION\n"
    values = fi.device_values(text, two_theta=60)
    assert values["HSlitW"] == pytest.approx(2 * math.tan(math.pi / 360) * 125)
    assert values["W"] == pytest.approx(10 * math.sin(math.pi / 6))
    assert values["angles"] == [2.0, 8.0]
    assert "X" not in values
    assert "W" not in fi.device_values(text)  # zweiTheta-dependent and no angle given
    assert fi.supported(text)
    assert not fi.supported(text.replace("REFLEXION", "CAPILLARY"))


@pytest.mark.parametrize("name", ["Aeris-fds-Pixcel1d-Medipix3", "d8-lynxeye-fds-05mm"])
def test_fpa_profiles_match_geomet(name):
    """FWHM within 20 % and centroid within 0.004 deg of GEOMET from 12 deg up (beam-overflow angles aside).

    The widest gap is Aeris at 12 deg (+17 %); real Aeris refinements still gave the same Rwp (+0.00-0.07)."""
    text = ip.device_file_text(name)
    geomet = read_ger((ip.DEVICES / f"{name}.ger").read_text(encoding="latin-1"))
    fpa = read_ger(fi.ger_text(text))
    assert [b["two_theta"] for b in fpa] == pytest.approx([b["two_theta"] for b in geomet])
    for g, f in zip(geomet, fpa):
        assert sum(w for w, _, _ in f["rows"]) == pytest.approx(1, abs=0.03)
        assert all(b > 0 for _, _, b in f["rows"])
        if g["two_theta"] < 12:
            continue
        (gw, gc), (fw, fc) = fwhm_and_centroid(g["rows"], g["two_theta"]), fwhm_and_centroid(f["rows"], f["two_theta"])
        assert fw == pytest.approx(gw, rel=0.2), g["two_theta"]
        assert fc == pytest.approx(gc, abs=0.004), g["two_theta"]


def test_relative_intensity_follows_geomet_for_an_automatic_slit():
    name = "xpert-xcel-ads-10mm"
    text = ip.device_file_text(name)
    ratios = [b["gsum"] / fi.relative_intensity(fi.device_values(text, b["two_theta"]), b["two_theta"])
              for b in read_ger((ip.DEVICES / f"{name}.ger").read_text(encoding="latin-1"))]
    assert max(ratios) / min(ratios) < 1.15  # GSUM spans 0.07-2.2 here; only a constant factor may remain


def test_merge_near_duplicates_folds_degenerate_lorentzians():
    from dara import fpa_instrument

    # Two nearly identical components (observed to trigger MAKEGEQ singular-Jacobian hangs)
    # fold into one with summed weight and weighted-average position/width.
    raw = np.array([
        [0.07034, 0.0003571, 0.00016630],
        [0.06823, 0.0003579, 0.00016288],
        [0.50000, -0.0001000, 0.00012000],
        [0.00001, 0.0010000, 0.00020000],  # negligible weight dropped
    ])
    merged = fpa_instrument._merge_near_duplicates(raw)
    assert len(merged) == 2
    assert pytest.approx(merged[:, 0].sum(), abs=1e-5) == 0.07034 + 0.06823 + 0.50000
    # Distinct component stays intact
    assert np.any(np.isclose(merged[:, 0], 0.5, atol=1e-6))
    # Merged pair carries summed weight
    assert np.any(np.isclose(merged[:, 0], 0.07034 + 0.06823, atol=1e-6))


@pytest.mark.slow
@pytest.mark.skipif(os.environ.get("DARA_RUN_SLOW") != "1", reason="real MAKEGEQ run (DARA_RUN_SLOW=1)")
def test_compile_device_file_uses_fpa_and_makegeq():
    text = ip.device_file_text("Aeris-fds-Pixcel1d-Medipix3")
    geq, ger = ip.compile_device_file(ip.with_detw(text, 0.055))
    assert geq and ger.startswith(b"GEOMETRY=REFLEXION")
