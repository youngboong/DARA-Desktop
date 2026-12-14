"""BGMN instrument profiles (.ger) from Fundamental Parameters instead of GEOMET ray tracing.

GEOMET traces rays for 3-15+ minutes per device file. The NIST FPA code (``dara.nist_fpa``) computes the
same Bragg-Brentano line profiles in well under a second per angle; each profile is then written as the
sum of squared Lorentzians that MAKEGEQ reads from a .ger file.

.ger block per angle: ``THETA=<theta deg> N=<n> GSUM=<g>``, then n lines ``weight position width``:
weight = area fraction, position and width in theta radians, profile(d) = sum w * SL((d + p) / b) / (b pi/2)
with SL(u) = 1 / (1 + u^2)^2. Matched against the bundled GEOMET files (D8, X'Pert, Aeris, PW1800,
MiniFlex: FWHM within a few %, centroids within ~0.001 deg) and against real Aeris refinements.
"""
import math
import re

import numpy as np

_FUNCS = {name: getattr(math, name) for name in ("sin", "cos", "tan", "asin", "acos", "atan", "sqrt", "exp", "log")}
_FUNCS.update(sqr=lambda x: x * x, abs=abs, min=min, max=max)
_ASSIGN = re.compile(r"^\s*([A-Za-z]\w*(?:\[\d+\])?)\s*=\s*(.+?)\s*$")
_SAFE = re.compile(r"^[\w\s.+\-*/(),]+$")
_WAVELENGTH = 1.5405925e-10  # any line works: the emission profile is a delta, the .lam file adds the spectrum
# BGMN's PColl/SColl are half the axial angle the NIST code expects (also why BGMN wants half the nominal
# Bruker Soller angle); found by matching GEOMET's .ger files.
SOLLER_FACTOR = 2.0
FIT_TOLERANCE = 0.01  # L1 of the squared-Lorentzian sum against the FPA profile (GEOMET's EPSG is 0.7 %)


def device_values(device_text, two_theta=None):
    """Numeric values of a .sav's assignments; expressions in zweiTheta use ``two_theta`` (deg)."""
    raw = {}
    for line in device_text.splitlines():
        match = _ASSIGN.match(line.split("%")[0])
        # Arithmetic only: device files may come from users, and the values go through eval below.
        if match and _SAFE.match(match.group(2)) and "__" not in match.group(2):
            raw[match.group(1)] = match.group(2)
    env = dict(_FUNCS, zweiTheta=two_theta if two_theta is not None else float("nan"))
    for _ in range(len(raw)):  # assignments may use names defined further down
        changed = False
        for name, expr in raw.items():
            if name in env and not name.startswith("zweiTheta["):
                continue
            try:
                value = float(eval(expr, {"__builtins__": {}}, env))  # noqa: S307 - arithmetic of a device file
            except Exception:  # undefined name so far, or a text value like REFLEXION
                continue
            if name not in env or env[name] != value:
                env[name], changed = value, True
        if not changed:
            break
    values = {k: v for k, v in env.items() if isinstance(v, float) and not math.isnan(v)}
    values["GEOMETRY"] = raw.get("GEOMETRY", "REFLEXION").strip().upper()
    values["angles"] = sorted(v for k, v in values.items() if k.startswith("zweiTheta["))
    return values


def supported(device_text):
    """Whether FPA can stand in for GEOMET: flat reflection geometry only (no capillary or transmission)."""
    return device_values(device_text)["GEOMETRY"] == "REFLEXION"


def _divergence(env, two_theta):
    """Equatorial divergence (rad) of the rays that land on the sample."""
    if not env.get("HSlitW"):
        return 0.0
    div = env["HSlitW"] / (env["R"] - env.get("HSlitR", 0.0))
    if env.get("SamplD"):  # beam longer than the sample: only the rays that hit it count, as in GEOMET
        div = min(div, env["SamplD"] * math.sin(math.radians(two_theta / 2)) / env["R"])
    return div


def line_profile(env, two_theta, step_deg, window_deg, absorption_cm=None):
    """(offsets in deg 2theta, intensities) of the instrument profile at ``two_theta``; ``absorption_cm``
    (linear attenuation, cm^-1) adds the transparency of an infinitely thick specimen."""
    from dara.nist_fpa import FP_profile

    if abs(two_theta - 90.0) < 0.05:  # the NIST code drops axial divergence at exactly 90 deg
        two_theta = 90.0 - 0.05
    radius = env["R"] * 1e-3
    profile = FP_profile(anglemode="twotheta", output_gaussian_smoother_bins_sigma=None, oversampling=8)
    profile.set_parameters(equatorial_divergence_deg=math.degrees(_divergence(env, two_theta)),
                           dominant_wavelength=_WAVELENGTH, diffractometer_radius=radius)
    profile.set_parameters(convolver="emission", emiss_wavelengths=np.array([_WAVELENGTH]),
                           emiss_intensities=np.array([1.0]), emiss_lor_widths=np.array([1e-17]),
                           emiss_gauss_widths=np.array([1e-17]))
    if env.get("FocusW"):
        profile.set_parameters(convolver="tube_tails", main_width=env["FocusW"] * 1e-3, tail_left=-1e-6,
                               tail_right=1e-6, tail_intens=0.0)
    if env.get("DetW"):
        profile.set_parameters(convolver="receiver_slit", slit_width=env["DetW"] * 1e-3)
    if env.get("DetArrayW"):  # strips up to half the array length off the centre
        profile.set_parameters(convolver="si_psd", si_psd_window_bounds=(0.0, env["DetArrayW"] / 2 * 1e-3))
    soller_i = math.degrees(env.get("PColl", 0.0)) * SOLLER_FACTOR
    soller_d = math.degrees(env.get("SColl", 0.0)) * SOLLER_FACTOR
    if soller_i or soller_d:
        focus = env.get("FocusH", 10.0)
        sample = min(env.get("SamplD", 1e3), env.get("SamplH", 1e3), env.get("VSlitH", 1e3), 1e3)
        profile.set_parameters(convolver="axial", axDiv="full", slit_length_source=focus * 1e-3,
                               # equal source and receiver lengths trip the NIST code
                               slit_length_target=env.get("DetH", focus) * 1e-3 * 1.00001,
                               length_sample=sample * 1e-3, n_integral_points=20,
                               angI_deg=soller_i or 90.0, angD_deg=soller_d or 90.0)
    if absorption_cm:
        profile.set_parameters(convolver="absorption", absorption_coefficient=absorption_cm * 100, sample_thickness=None)
    profile.set_optimized_window(twotheta_window_center_deg=two_theta, twotheta_approx_window_fullwidth_deg=window_deg,
                                 twotheta_exact_bin_spacing_deg=step_deg)
    profile.set_parameters(twotheta0_deg=two_theta)
    result = profile.compute_line_profile()
    return result.twotheta_deg - two_theta, np.clip(result.peak, 0, None)


def _sum_sl(params, x):
    y = np.zeros_like(x)
    for log_w, pos, log_b in params.reshape(-1, 3):
        b = math.exp(log_b)
        y += math.exp(log_w) * 2 / (math.pi * b) / (1 + ((x + pos) / b) ** 2) ** 2
    return y


def _sum_sl_jacobian(params, x):
    columns = []
    for log_w, pos, log_b in params.reshape(-1, 3):
        b = math.exp(log_b)
        u = (x + pos) / b
        g = 1 / (1 + u * u) ** 2
        dg = -4 * u / (1 + u * u) ** 3
        k = math.exp(log_w) * 2 / (math.pi * b)
        columns += [k * g, k * dg / b, k * (-g - u * dg)]
    return np.array(columns).T


def _merge_near_duplicates(components, *, tol: float = 0.25, min_weight: float = 1e-4):
    """Merge near-identical squared-Lorentzian components (weight, pos, width).

    BGMN's MAKEGEQ.EXE can hang (singular Jacobian) when two components in one .ger block
    converge onto virtually the same position and width. Merging them preserves the profile
    while eliminating degeneracy.
    """
    merged: list[list[float]] = []
    # Process strongest first so small components fold cleanly into dominant ones.
    for w, p, b in sorted(components, key=lambda row: -float(row[0])):
        w, p, b = float(w), float(p), float(b)
        if not (math.isfinite(w) and math.isfinite(p) and math.isfinite(b)) or w < min_weight or b <= 0:
            continue
        folded = False
        for item in merged:
            scale = min(b, item[2])
            if abs(p - item[1]) < tol * scale and abs(b - item[2]) < tol * scale:
                total = item[0] + w
                item[1] = (item[0] * item[1] + w * p) / total
                item[2] = (item[0] * item[2] + w * b) / total
                item[0] = total
                folded = True
                break
        if not folded:
            merged.append([w, p, b])
    if not merged:
        return np.asarray(components, dtype=float)
    return np.asarray(merged, dtype=float)


def fit_squared_lorentzians(x, y, n):
    """(n x 3 array of weight, position, width; L1 error) for a unit-area profile y(x), x in theta radians."""
    from scipy.optimize import least_squares, nnls

    keep = np.where(y > y.max() * 1e-4)[0]  # drop the empty window edges, thin to ~800 points
    x, y = x[keep[0]:keep[-1] + 1:max(1, (keep[-1] - keep[0]) // 800)], y[keep[0]:keep[-1] + 1:max(1, (keep[-1] - keep[0]) // 800)]
    cdf = np.cumsum(y) / y.sum()
    above = np.where(y >= y.max() / 2)[0]
    fwhm = max(x[above[-1]] - x[above[0]], 2 * (x[1] - x[0]))
    # Start: non-negative weights over a grid of positions x widths; keep the n largest, then refine.
    keys = [(c, b) for c in np.interp(np.linspace(0.005, 0.995, 60), cdf, x) for b in np.geomspace(fwhm / 5, fwhm * 1.5, 8)]
    basis = np.array([2 / (math.pi * b) / (1 + ((x - c) / b) ** 2) ** 2 for c, b in keys]).T
    weights, _ = nnls(basis, y, maxiter=2000)
    top = [i for i in np.argsort(weights)[::-1][:n] if weights[i] > 0]
    start = np.array([[math.log(weights[i]), -keys[i][0], math.log(keys[i][1])] for i in top]).ravel()
    error = lambda p: float(np.abs(_sum_sl(p, x) - y).sum() / y.sum())  # noqa: E731
    lower = np.tile([math.log(1e-6), -x[-1], math.log(fwhm / 5)], len(top))  # no spikes narrower than fwhm/5
    upper = np.tile([math.log(2.0), -x[0], math.log(fwhm * 4)], len(top))
    start = np.clip(start, lower + 1e-9, upper - 1e-9)
    best = start
    try:
        scale = y.max()
        fit = least_squares(lambda p: (_sum_sl(p, x) - y) / scale, start, jac=lambda p: _sum_sl_jacobian(p, x) / scale,
                            bounds=(lower, upper), method="trf", max_nfev=300)
        if np.all(np.isfinite(fit.x)) and error(fit.x) < error(start):
            best = fit.x
    except (ValueError, FloatingPointError):
        pass
    best = best.reshape(-1, 3)
    raw = np.column_stack([np.exp(best[:, 0]), best[:, 1], np.exp(best[:, 2])])
    merged = _merge_near_duplicates(raw)
    merged_params = np.column_stack([np.log(merged[:, 0]), merged[:, 1], np.log(merged[:, 2])]).ravel()
    return merged, error(merged_params)


def relative_intensity(env, two_theta, samples=4001):
    """GSUM: divergence (deg) times the share of the fan landing on a round sample (SamplD, axial beam VSlitH).

    Proportional to GEOMET's GSUM within ~1 % (fixed slits) and ~10 % (automatic slits, lowest angles);
    the constant factor goes into the refined scale."""
    if not env.get("HSlitW"):
        return 1.0
    alpha = env["HSlitW"] / (env["R"] - env.get("HSlitR", 0.0))
    if not env.get("SamplD"):
        return math.degrees(alpha)
    radius, theta = env["SamplD"] / 2, math.radians(two_theta / 2)
    width = env.get("VSlitH", env.get("FocusH", 10.0))
    phi = np.linspace(-alpha / 2, alpha / 2, samples)
    with np.errstate(divide="ignore", invalid="ignore"):
        x = env["R"] * np.sin(phi) / np.sin(theta + phi)
        chord = 2 * np.sqrt(np.clip(radius * radius - x * x, 0, None))
    hit = np.where((theta + phi > 0) & (np.abs(x) < radius), np.minimum(1.0, chord / width), 0.0)
    return math.degrees(alpha) * float(hit.mean())


def ger_text(device_text, absorption_cm=None):
    """.ger text for a reflection device file: one FPA profile per zweiTheta[i] (with specimen
    transparency when ``absorption_cm`` is given, see ``line_profile``)."""
    angles = device_values(device_text)["angles"]
    if not angles:
        raise ValueError("The device file lists no zweiTheta[i] angles.")
    lines = ["GEOMETRY=REFLEXION TubeTails=0.0000"]
    for two_theta in angles:
        env = device_values(device_text, two_theta)
        window = min(max(6.0, 60 / max(two_theta, 1)), 40.0)
        x, y = line_profile(env, two_theta, window / 4000, window, absorption_cm)
        x = x * math.pi / 360  # deg 2theta -> rad theta
        y = y / np.trapezoid(y, x)
        best = None
        for n in (5, 7, 9, 12):  # fewest components within tolerance: each one costs BGMN time
            components, err = fit_squared_lorentzians(x, y, n)
            if best is None or err < best[1]:
                best = (components, err)
            if err < FIT_TOLERANCE:
                break
        components = best[0]
        lines.append(f"THETA={two_theta / 2:.4f} N={len(components)} GSUM={relative_intensity(env, two_theta):.5e}")
        lines += [f"{w:.5f} {p:.7f} {b:.8f}" for w, p, b in components]
    return "\n".join(lines) + "\n"
