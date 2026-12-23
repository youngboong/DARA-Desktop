"""Immutable user instrument-profile registry. Registration is not calibration."""
import json
import math
import re
import subprocess
import tempfile
from pathlib import Path
from uuid import UUID


def registry_directory():
    from dara.server.setting import get_dara_server_settings

    return Path(get_dara_server_settings().montydb_path).resolve().parent / "instrument-profiles"


def registered_profiles():
    profiles = {}
    for path in registry_directory().glob("*/metadata.json"):
        try:
            item = json.loads(path.read_text(encoding="utf-8"))
            profiles[item["id"]] = item
        except (OSError, ValueError, KeyError):
            continue
    return profiles


def registered_profile_path(identifier):
    suffix = str(identifier).removeprefix("user-")
    canonical = str(UUID(suffix))
    if str(identifier) != f"user-{canonical}":
        raise ValueError("Invalid registered profile identifier")
    path = registry_directory() / canonical / "instrument.geq"
    if not path.is_file():
        raise FileNotFoundError("Registered instrument profile not found")
    return path


# ---- Profiles compiled from the instrument's own settings ----------------------------------

# Profile positions (deg 2theta) used by the bundled device files.
_ANGLES = (2, 4, 8, 13, 20, 30, 42, 56, 76, 90, 105, 120, 135, 150)
_VERZERR = re.compile(r"^[ \t]*VERZERR[ \t]*=([^%\r\n]*)", re.M)


def setup_device_file(setup):
    """BGMN device file (.sav) for a Bragg-Brentano instrument described in datasheet units.

    ``setup`` keys: radius, focus_length, focus_width (mm); divergence ("fixed"/"automatic") with
    divergence_angle (deg) or irradiated_length (mm) and divergence_distance (mm);
    soller_primary, soller_secondary (deg, nominal); bruker_soller (BGMN wants half the nominal
    angle for Bruker Soller slits); sample_diameter, beam_mask, beam_mask_distance,
    antiscatter_width, antiscatter_distance (mm, the last four optional);
    detector ("linear"/"point") with detector_length, strip_width, detector_height (mm);
    monochromator ("none"/"graphite").
    """
    soller = 0.5 if setup.get("bruker_soller") else 1.0
    lines = ["SAVE=N", "VERZERR=instrument.ger", "GEQ=instrument.geq", "GEOMETRY=REFLEXION",
             f"R={setup['radius']:g}", f"FocusH={setup['focus_length']:g}", f"FocusW={setup['focus_width']:g}",
             f"HSlitR={setup['divergence_distance']:g}"]
    if setup["divergence"] == "fixed":
        lines += [f"div={setup['divergence_angle']:g}", "HSlitW=2*tan(div*pi/360)*(R-HSlitR)"]
    else:  # automatic slit: constant irradiated length (formula of the bundled ADS device files)
        lines += [f"irr={setup['irradiated_length']:g}",
                  "HSlitW=(2*(R-HSlitR)*irr*sin(pi*zweiTheta/360))/(2*R+irr*cos(pi*zweiTheta/360))"]
    lines += [f"PColl={math.radians(setup['soller_primary']) * soller:.5f}",
              f"SColl={math.radians(setup['soller_secondary']) * soller:.5f}",
              f"SamplD={setup['sample_diameter']:g}"]
    if setup.get("beam_mask") and setup.get("beam_mask_distance"):
        lines += [f"VSlitH={setup['beam_mask']:g}", f"VSlitR={setup['beam_mask_distance']:g}"]
    if setup.get("antiscatter_width") and setup.get("antiscatter_distance"):
        lines += [f"SSlitW={setup['antiscatter_width']:g}", f"SSlitR={setup['antiscatter_distance']:g}"]
    if setup["detector"] == "linear":
        lines += [f"DetArrayW={setup['detector_length']:g}", f"DetW={setup['strip_width']:g}"]
    else:  # point detector: DetW is the receiving slit
        lines += [f"DetW={setup['strip_width']:g}"]
    if setup.get("detector_height"):
        lines += [f"DetH={setup['detector_height']:g}"]
    if setup.get("monochromator") == "graphite":  # secondary graphite (002) for Cu, as in the bundled files
        lines += ["MonR=R+50", "POL=sqr(cos(26.6*pi/180))"]
    else:
        lines += ["POL=1"]
    lines += [f"zweiTheta[{index}]={angle}" for index, angle in enumerate(_ANGLES, 1)]
    lines += ["WMIN=2", "WMAX=150", "WSTEP=2*sin(pi*zweiTheta/180)", "GSUM=Y", "NTHREADS=8", "pi=2*acos(0)"]
    return "\n".join(lines) + "\n"


def compile_device_file(device_text, timeout=1800, absorption_cm=None):
    """(GEQ, GER) bytes for a device file: the .ger from Fundamental Parameters (seconds) for reflection
    geometry, else from BGMN's GEOMET ray tracing (3-15+ minutes); then MAKEGEQ. ``absorption_cm`` adds
    specimen transparency on the Fundamental Parameters path (used while calibrating with a standard)."""
    from dara import fpa_instrument
    from dara.bgmn_worker import BGMNWorker, ensure_bgmn_env

    folder = BGMNWorker().bgmn_folder
    ensure_bgmn_env(folder)
    with tempfile.TemporaryDirectory(prefix="dara-geq-") as tmp:
        (Path(tmp) / "instrument.sav").write_text(device_text, encoding="utf-8")
        programs = ("GEOMET.EXE", "MAKEGEQ.EXE")
        if fpa_instrument.supported(device_text):
            ger_name = _VERZERR.search(device_text)
            ger_name = ger_name.group(1).strip() if ger_name else "instrument.ger"
            (Path(tmp) / ger_name).write_text(fpa_instrument.ger_text(device_text, absorption_cm), encoding="latin-1")
            programs = ("MAKEGEQ.EXE",)
        for program in programs:
            prog_timeout = min(timeout, 120) if program == "MAKEGEQ.EXE" else timeout
            done = subprocess.run([str(folder / program), "instrument.sav"], cwd=tmp, capture_output=True,
                                  text=True, errors="replace", timeout=prog_timeout, stdin=subprocess.DEVNULL)
            if done.returncode != 0:
                raise RuntimeError(f"{program} failed: {(done.stdout + done.stderr).strip()[-400:]}")
        geq, ger = Path(tmp) / "instrument.geq", Path(tmp) / "instrument.ger"
        if not geq.is_file() or not geq.stat().st_size:
            raise RuntimeError("BGMN did not write a GEQ file; check the settings.")
        return geq.read_bytes(), ger.read_bytes() if ger.is_file() else None


# ---- Calibration of DetW and the axial Soller slits with a measured standard ----------------
# The procedure of the Fundamental-Parameters programs (Cheary, Coelho & Cline 2004, J. Res. NIST 109:1):
# start from the datasheet geometry, fine-tune a few instrument terms against a line-profile standard
# whose own size and transparency are modelled apart, then keep the instrument terms fixed for samples.

DEVICES = Path(__file__).parent / "data" / "BGMN-Templates" / "Devices"
# Line-profile standards shipped with the package (COD ids in the file names).
STANDARDS = {"Si": "Si_9013102.cif", "LaB6": "LaB6_1000057.cif", "Al2O3": "Al2O3_1000032.cif"}
_NUMBER = r"(\d+(?:\.\d*)?(?:[eE][-+]?\d+)?)[ \t]*$"
_DETW = re.compile(r"^([ \t]*DetW[ \t]*=[ \t]*)" + _NUMBER, re.M)
_SOLLER = re.compile(r"^([ \t]*[PS]Coll[ \t]*=[ \t]*)" + _NUMBER, re.M)
DETW_BOUNDS = (0.005, 3.0)  # mm: physical strip width / receiving slit range
SCAN_FACTORS = (0.35, 0.6, 0.8, 1, 1.25, 1.6, 2.5)  # dense near the datasheet value: b1 flattens the Rwp curve below the true DetW
SOLLER_FACTORS = (0.7, 0.85, 1.0, 1.15, 1.3)  # applied to both PColl and SColl
# Progress steps: the baseline fit with the profile in use, each scan point (compile + fit) with one
# parabolic step per stage (the Soller scan shares its 1.0 point with the DetW scan), the final compile.
SCAN_COMPILES = 1 + (len(SCAN_FACTORS) + 1) + len(SOLLER_FACTORS) + 1
# shortcut: loose powder ~50 % dense (Cheary et al. 2004 §4.4; NIST quotes μ≈500 cm^-1 for LaB6 SRM 660a powder), measure packing if transparency matters
POWDER_PACKING = 0.5
# Quality checks. Cheary et al. 2004: refined FPA values normally lie within ±10 % of the actual ones;
# a large 2theta range keeps the instrument terms from correlating.
DETW_TOLERANCE = 0.3  # relative change of DetW from the device file
SOLLER_RANGE = (0.8, 1.2)
MIN_STANDARD_SIZE_NM = 200.0
MIN_TWO_THETA_MAX = 100.0


def standard_cif(standard):
    return Path(__file__).parent / "data" / "standards" / STANDARDS[standard]


def standard_absorption_cm(standard, wavelength):
    """Linear attenuation coefficient (cm^-1) of the standard as a loose powder, or None when BGMN has
    no mass absorption table for the anode or an element is missing from it."""
    from pymatgen.core import Structure

    from dara.rir import ANOMALOUS_FILES

    name = ANOMALOUS_FILES.get(str(wavelength).strip().lower())
    path = Path(__file__).parent / "bgmn" / "BGMNwin" / name.replace(".ANO", ".MDR") if name else None
    if path is None or not path.is_file():
        return None
    table = {}  # (mu/rho) in cm^2/g, International Tables 1995
    for line in path.read_text(encoding="latin-1").splitlines():
        parts = line.split()
        if len(parts) == 2 and not line.startswith("%"):
            try:
                table[parts[0].capitalize()] = float(parts[1])
            except ValueError:
                continue
    structure = Structure.from_file(standard_cif(standard))
    composition = structure.composition.element_composition
    if any(element.symbol not in table for element in composition):
        return None
    mass = sum(composition.get_wt_fraction(element) * table[element.symbol] for element in composition)
    return POWDER_PACKING * float(structure.density) * mass


def device_file_text(profile):
    """Device file (.sav) behind a registered or bundled profile, or None when there is none."""
    if str(profile).startswith("user-"):
        path = registered_profile_path(profile).with_name("instrument.sav")
    else:
        name = Path(str(profile)).name
        if name != str(profile) or not (DEVICES / f"{name}.geq").is_file():
            raise FileNotFoundError("Instrument profile not found")
        path = next((p for p in (DEVICES / f"{name}.sav", DEVICES / f"{name}.SAV") if p.is_file()), None)
    if path is None or not path.is_file():
        return None
    # latin-1: some bundled files carry non-UTF-8 comment bytes. LF only: write_text adds CR on Windows.
    return path.read_bytes().decode("latin-1").replace("\r\n", "\n")


def device_detw(device_text):
    """Numeric DetW of a device file, or None when it is missing or an expression."""
    match = _DETW.search(device_text)
    return float(match.group(2)) if match else None


def device_soller(device_text):
    """Whether PColl and SColl are both plain numbers (only then is the Soller scale fitted)."""
    return {m.group(1).strip()[:5] for m in _SOLLER.finditer(device_text)} == {"PColl", "SColl"}


def with_detw(device_text, detw):
    """Device file with another DetW, writing instrument.geq/.ger like ``setup_device_file``."""
    text = _DETW.sub(lambda m: f"{m.group(1)}{detw:.5g}", device_text, count=1)
    text = re.sub(r"^[ \t]*GEQ[ \t]*=.*$", "GEQ=instrument.geq", text, flags=re.M)
    return re.sub(r"^[ \t]*VERZERR[ \t]*=.*$", "VERZERR=instrument.ger", text, flags=re.M)


def with_soller(device_text, factor):
    """Device file with PColl and SColl scaled by ``factor`` (unchanged for None)."""
    if factor is None:
        return device_text
    return _SOLLER.sub(lambda m: f"{m.group(1)}{float(m.group(2)) * factor:.5g}", device_text)


def scan_grid(start, factors, bounds):
    """The values :func:`scan_minimum` evaluates first: ``factors`` x ``start`` within ``bounds``."""
    return sorted({min(max(start * f, bounds[0]), bounds[1]) for f in factors})


def scan_minimum(rwp_at, start, factors, bounds):
    """Value with the lowest Rwp: a log grid of ``factors`` x ``start`` within ``bounds``, then one
    parabolic step. Returns (best, {value: Rwp}); ``rwp_at`` is called at most len(factors) + 1 times."""
    import numpy as np

    grid = scan_grid(start, factors, bounds)
    curve = {value: rwp_at(value) for value in grid}
    best = min(curve, key=curve.get)
    index = grid.index(best)
    step = None
    if 0 < index < len(grid) - 1:
        a, b, _ = np.polyfit(np.log(grid[index - 1:index + 2]), [curve[d] for d in grid[index - 1:index + 2]], 2)
        if a > 0:
            step = float(np.exp(-b / (2 * a)))
            step = step if grid[index - 1] < step < grid[index + 1] else None
    if step is None:  # best at the edge or no minimum: halve the gap to the better neighbour
        neighbours = [grid[i] for i in (index - 1, index + 1) if 0 <= i < len(grid)]
        step = math.sqrt(best * min(neighbours, key=curve.get)) if neighbours else None
    if step is not None and round(step, 5) not in {round(d, 5) for d in curve}:
        curve[step] = rwp_at(step)
    return min(curve, key=curve.get), curve


def fit_standard(folder, pattern_path, standard, wavelength):
    """Rwp and apparent size (nm or None) of the standard refined with ``folder/instrument.geq``.

    Lattice (1 %), zero and displacement are free; of the specimen broadening only the Lorentzian size
    term b1 refines (TOPAS refines CS_L of the standard), so k1 and k2 cannot soak up instrument terms.
    """
    import numpy as np

    from dara.refine import do_refinement, single_refinement_threads
    from dara.refinement_controls import DEFAULT_PHASE_PARAMS, RefinementControls, apply_controls
    from dara.utils import get_number, rwp

    params = apply_controls(None, RefinementControls(lattice="refine", lattice_percent=1, orientation="isotropic",
                                                     peak_width="instrument_only"))
    params["b1"] = DEFAULT_PHASE_PARAMS["b1"]
    # the fits run one after another: BGMN may use the whole machine (same result, less time)
    result = do_refinement(pattern_path, [standard_cif(standard)], wavelength=wavelength,
                           instrument_profile=Path(folder) / "instrument.geq", working_dir=Path(folder) / "fit",
                           phase_params=params,
                           refinement_params={"eps1": "0_-0.002^0.002", "n_threads": single_refinement_threads()},
                           observed_peaks=np.zeros((0, 2)))  # no peak markers needed
    phase = next(iter(result.lst_data.phases_results.values()))
    size = get_number((phase.model_extra or {}).get("GrainSize(1,1,1)"))
    # the .lst rounds Rwp to 0.01 %, coarser than the change across the scan near the minimum
    return float(rwp(result.plot_data.y_calc, result.plot_data.y_obs)), size


def calibration_checks(fit, two_theta_max):
    """Failed quality checks of a calibration result: [{"code", "message"}], empty when it passed."""
    checks = []

    def fail(code, message):
        if code not in {check["code"] for check in checks}:
            checks.append({"code": code, "message": message})

    stages = [("detector width", fit["detw"], fit["curve"])]
    if fit["soller_factor"] is not None:
        stages.append(("Soller slit scale", fit["soller_factor"], fit["soller_curve"]))
    for name, best, curve in stages:
        values = [value for value, _ in curve]
        if best in (min(values), max(values)):  # the true minimum may lie outside the scanned range
            fail("scan_edge", f"The best {name} lies at the end of the searched range; the true value may lie outside it.")
    soller = fit["soller_factor"]
    if (abs(fit["detw"] / fit["detw_start"] - 1) > DETW_TOLERANCE
            or soller is not None and not SOLLER_RANGE[0] <= soller <= SOLLER_RANGE[1]):
        fail("far_from_datasheet", "The fitted values are far from the datasheet values. Check the slit, strip "
             "and Soller values of the device file and the alignment of the instrument.")
    size = fit["apparent_size_nm"]
    if size is not None and size < MIN_STANDARD_SIZE_NM:
        fail("standard_broadened", f"The standard shows size broadening ({size:.0f} nm). "
             "Use NIST LaB6 (SRM 660) or Si (SRM 640).")
    if two_theta_max < MIN_TWO_THETA_MAX:
        fail("narrow_range", f"The pattern ends at {two_theta_max:.0f}° 2θ. Measure the standard to high angle "
             "(e.g. 20–140°) so the instrument terms are not confused.")
    if fit["rwp"] >= fit["rwp_start"]:
        fail("not_better", "The calibrated profile does not fit the standard better than the profile in use.")
    return checks


def calibrate_profile_parameters(device_text, start_geq, pattern_path, standard, wavelength="Cu",
                                 progress=lambda done, total: None):
    """Fit the axial Soller scale, then DetW of ``device_text`` to a measured standard.

    Each trial compiles the profile with the standard's transparency and refines the standard with its
    own size free; the saved profile is compiled once more without transparency (instrument only).
    ``start_geq``: the .geq in use so far, for the starting Rwp. Returns the files and figures.
    """
    import shutil

    from dara.xrd import load_pattern

    start = device_detw(device_text)
    if start is None:
        raise ValueError("The device file has no numeric DetW to calibrate.")
    two_theta_max = float(max(load_pattern(pattern_path).angles))
    absorption = standard_absorption_cm(standard, wavelength)
    soller = 1.0 if device_soller(device_text) else None
    done = [0]

    def step():
        done[0] = min(done[0] + 1, SCAN_COMPILES - 1)
        progress(done[0], SCAN_COMPILES)

    with tempfile.TemporaryDirectory(prefix="dara-calibrate-") as tmp:
        baseline = Path(tmp) / "start"
        baseline.mkdir()
        shutil.copy(start_geq, baseline / "instrument.geq")
        if Path(start_geq).with_suffix(".ger").is_file():
            shutil.copy(Path(start_geq).with_suffix(".ger"), baseline / "instrument.ger")
        progress(0, SCAN_COMPILES)
        rwp_start = fit_standard(baseline, pattern_path, standard, wavelength)[0]
        step()
        fits = {}
        compiled = {}

        def key_of(detw, factor):
            return round(detw, 6), factor if factor is None else round(factor, 6)

        def compile_at(detw, factor):
            return compile_device_file(with_soller(with_detw(device_text, detw), factor), absorption_cm=absorption)

        def precompile(points):
            """Compile the profiles of a scan grid side by side in processes (the FPA .ger is pure Python,
            MAKEGEQ runs seconds); the fits stay serial. Any failure leaves the compile to ``evaluate``."""
            from concurrent.futures import ProcessPoolExecutor

            todo = {key_of(*p): p for p in points if key_of(*p) not in fits and key_of(*p) not in compiled}
            if len(todo) < 2:
                return
            texts = [with_soller(with_detw(device_text, detw), factor) for detw, factor in todo.values()]
            try:
                with ProcessPoolExecutor(max_workers=len(todo)) as pool:
                    for key, files in zip(todo, pool.map(compile_device_file, texts, [1800] * len(texts),
                                                         [absorption] * len(texts))):
                        compiled[key] = files
            except Exception:  # noqa: BLE001
                import logging

                logging.getLogger(__name__).warning("Parallel profile compile failed; compiling one by one", exc_info=True)

        def evaluate(detw, factor):
            key = key_of(detw, factor)
            if key not in fits:
                folder = Path(tmp) / str(len(fits))
                folder.mkdir()
                geq, ger = compiled.pop(key) if key in compiled else compile_at(detw, factor)
                (folder / "instrument.geq").write_bytes(geq)
                if ger:
                    (folder / "instrument.ger").write_bytes(ger)
                fits[key] = fit_standard(folder, pattern_path, standard, wavelength)
                step()
            return fits[key]

        # Soller first: axial divergence moves Rwp far more than DetW, and a DetW scanned under a wrong
        # Soller value soaks up the axial error (seen on a synthetic LaB6 with both terms off)
        soller_curve = {}
        if soller is not None:
            soller_bounds = (SOLLER_FACTORS[0], SOLLER_FACTORS[-1])
            precompile([(start, value) for value in scan_grid(1.0, SOLLER_FACTORS, soller_bounds)])
            soller, soller_curve = scan_minimum(lambda value: evaluate(start, value)[0], 1.0, SOLLER_FACTORS,
                                                soller_bounds)
        precompile([(value, soller) for value in scan_grid(start, SCAN_FACTORS, DETW_BOUNDS)])
        detw, curve = scan_minimum(lambda value: evaluate(value, soller)[0], start, SCAN_FACTORS, DETW_BOUNDS)
        rwp, size = evaluate(detw, soller)
        sav = with_soller(with_detw(device_text, detw), soller)
        geq, ger = compile_device_file(sav)  # transparency belongs to the specimen, not the instrument
        step()
    progress(SCAN_COMPILES, SCAN_COMPILES)
    result = {"geq": geq, "ger": ger, "sav": sav, "detw": detw, "detw_start": start, "soller_factor": soller,
              "absorption_cm": absorption, "rwp_start": rwp_start, "rwp": rwp, "apparent_size_nm": size,
              "curve": sorted(curve.items()), "soller_curve": sorted(soller_curve.items())}
    result["checks"] = calibration_checks(result, two_theta_max)
    result["passed"] = not result["checks"]
    return result


# ---- Instrument FWHM curve (Caglioti) from a measured standard ------------------------------

CURVE_MIN_PEAKS = 5
CURVE_MIN_SPAN_DEG = 40.0
CURVE_MAX_RMS_DEG = 0.02
_MIN_REL_INTENSITY = 1.0  # % of the strongest calculated reflection
_SNAP_DEG = 0.3  # a measured peak may sit this far from its calculated angle (zero shift, displacement)


def caglioti_fwhm(curve, two_theta):
    """Instrument FWHM b (deg) of ``curve`` at ``two_theta``: sqrt(U tan^2 + V tan + W).

    Outside the 2theta range of the standard's peaks the nearest edge value is used (no
    extrapolation). Returns ``(b, clamped)``; b is None when the curve is not positive there."""
    angle = min(max(float(two_theta), curve["two_theta_min"]), curve["two_theta_max"])
    t = math.tan(math.radians(angle / 2))
    square = curve["u"] * t * t + curve["v"] * t + curve["w"]
    return (math.sqrt(square) if square > 0 else None), angle != float(two_theta)


def fwhm_curve_from_standard(angles, intensities, standard, wavelength="Cu", excluded_ranges=None):
    """Caglioti curve FWHM^2 = U tan^2(theta) + V tan(theta) + W of a measured line-broadening standard.

    Background: the running-minimum estimate of the search pre-filter (``observed_profile``).
    Peak positions: the standard's own reflections (shipped CIF, Kalpha1), each moved to the
    highest net point within 0.3 deg, then pseudo-Voigt doublet fits (``fit_peak_profiles``)
    and a weighted least-squares fit of FWHM^2 against tan(theta).
    """
    import dataclasses

    import numpy as np

    from dara.export.peak_profile import fit_peak_profiles
    from dara.search.prefilter import PrefilterConfig, observed_profile, simulate_reflections
    from dara.search.quick_rank import wavelength_lines

    x = np.asarray(angles, dtype=float)
    y = np.asarray(intensities, dtype=float)
    finite = np.isfinite(x) & np.isfinite(y)
    order = np.argsort(x[finite], kind="stable")
    x, y = x[finite][order], y[finite][order]
    report = {"standard": standard, "wavelength": wavelength, "u": None, "v": None, "w": None,
              "u_esd": None, "v_esd": None, "w_esd": None, "two_theta_min": None, "two_theta_max": None,
              "peaks": [], "peak_count": 0, "rms_deg": None, "usable": False, "reason": None}
    # no smoothing, so that observed - net is the background alone
    profile = observed_profile(x, y, excluded_ranges=excluded_ranges,
                               config=dataclasses.replace(PrefilterConfig(), smooth_half_width_deg=0.0))
    if not profile.usable:
        report["reason"] = "The pattern is too short or too flat."
        return report
    net = profile.net
    background = y - net
    calculated, height, _ = simulate_reflections(standard_cif(standard), wavelength_lines(wavelength)[0],
                                                 (float(x[0]) + _SNAP_DEG, float(x[-1]) - _SNAP_DEG))
    positions = []
    if height.size:
        for center in calculated[height >= _MIN_REL_INTENSITY * height.max() / 100]:
            near = np.flatnonzero(np.abs(x - center) <= _SNAP_DEG)
            if near.size:
                positions.append(float(x[near[np.argmax(net[near])]]))
    fits = fit_peak_profiles(x, y, background, positions, wavelength, excluded_ranges)
    points = sorted({(round(f["two_theta_fit"], 4), f["fwhm_deg"], f["fwhm_esd_deg"]) for f in fits
                     if f["fit_note"] is None and f["fwhm_esd_deg"] > 0})
    report["peaks"] = [{"two_theta": tt, "fwhm_deg": round(h, 5), "fwhm_esd_deg": round(e, 5)} for tt, h, e in points]
    report["peak_count"] = len(points)
    if len(points) < 3:
        report["reason"] = f"{len(points)} peaks of {standard} could be fitted; at least {CURVE_MIN_PEAKS} are needed."
        return report
    tt, h, e = (np.array(column) for column in zip(*points))
    t = np.tan(np.radians(tt / 2))
    design = np.column_stack((t * t, t, np.ones_like(t)))
    sigma = 2 * h * e  # esd of FWHM^2
    (u, v, w), *_ = np.linalg.lstsq(design / sigma[:, None], h * h / sigma, rcond=None)
    dof = len(points) - 3
    chi2 = float(np.sum(((design @ (u, v, w) - h * h) / sigma) ** 2)) / dof if dof else 1.0
    esd = np.sqrt(np.clip(np.diag(np.linalg.pinv((design / sigma[:, None]).T @ (design / sigma[:, None])) * chi2), 0, None))
    lo, hi = float(tt.min()), float(tt.max())
    report.update(u=float(u), v=float(v), w=float(w), u_esd=float(esd[0]), v_esd=float(esd[1]), w_esd=float(esd[2]),
                  two_theta_min=lo, two_theta_max=hi)
    grid = np.tan(np.radians(np.linspace(lo, hi, 200) / 2))
    positive = bool(np.all(u * grid**2 + v * grid + w > 0))
    if positive:
        fitted = np.sqrt(design @ (u, v, w))
        report["rms_deg"] = float(np.sqrt(np.mean((fitted - h) ** 2)))
    reasons = []
    if len(points) < CURVE_MIN_PEAKS:
        reasons.append(f"{len(points)} peaks fitted; at least {CURVE_MIN_PEAKS} are needed")
    if hi - lo < CURVE_MIN_SPAN_DEG:
        reasons.append(f"fitted peaks span {hi - lo:.1f} deg 2theta; at least {CURVE_MIN_SPAN_DEG:.0f} deg is needed")
    if not positive:
        reasons.append("the fitted FWHM^2 is not positive over the covered range")
    elif report["rms_deg"] > CURVE_MAX_RMS_DEG:
        reasons.append(f"residual RMS {report['rms_deg']:.3f} deg exceeds {CURVE_MAX_RMS_DEG} deg")
    report["usable"] = not reasons
    report["reason"] = "; ".join(reasons) or None
    return report


def profile_key(profile):
    """Canonical name of a registered (``user-<uuid>``) or bundled profile; raises when unknown."""
    profile = str(profile)
    if profile.startswith("user-"):
        registered_profile_path(profile)
        return profile
    if Path(profile).name != profile or not (DEVICES / f"{profile}.geq").is_file():
        raise FileNotFoundError("Instrument profile not found")
    return profile


def _curve_path(profile):
    # Registered profiles are immutable and bundled ones read-only: the curve is a separate record.
    return registry_directory() / "fwhm-curves" / f"{profile_key(profile)}.json"


def load_fwhm_curve(profile):
    """Stored FWHM curve of ``profile`` or None (also for an unknown profile)."""
    try:
        return json.loads(_curve_path(profile).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def save_fwhm_curve(profile, curve):
    path = _curve_path(profile)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(curve), encoding="utf-8")
    temporary.replace(path)


def delete_fwhm_curve(profile):
    """True when a stored curve was removed."""
    path = _curve_path(profile)
    if not path.is_file():
        return False
    path.unlink()
    return True


def stored_fwhm_curves():
    """{profile: summary} of every stored curve, for the profile listing."""
    curves = {}
    for path in (registry_directory() / "fwhm-curves").glob("*.json"):
        try:
            curve = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        curves[path.stem] = {key: curve.get(key) for key in (
            "standard", "measured_on", "two_theta_min", "two_theta_max", "rms_deg", "peak_count", "pattern")}
    return curves


def builtin_instrument_profiles() -> list[str]:
    device_dir = Path(__file__).parent / "data" / "BGMN-Templates" / "Devices"
    return sorted(path.stem for path in device_dir.glob("*.geq"))


def local_instrument_profiles() -> dict[str, object]:
    """Return built-in and user-registered instrument profiles directly from local disk."""
    from dara.fpa_instrument import supported

    custom = registered_profiles()
    profiles = builtin_instrument_profiles() + list(custom)
    calibratable = []
    for name in profiles:
        try:
            device = device_file_text(name)
            if device is not None and device_detw(device) is not None and supported(device):
                calibratable.append(name)
        except (OSError, ValueError):
            continue
    return {
        "profiles": profiles,
        "details": custom,
        "calibratable": calibratable,
        "fwhm_curves": stored_fwhm_curves(),
        "source": "local",
    }
