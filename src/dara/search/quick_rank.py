"""Quick phase ranking ("search-match"): a ranked list of candidates to refine, in seconds.

This is never a result: it reports no amounts and identifies nothing. It ranks the
reference structures a phase search could use by how much of the measured net
intensity their strong reflections can explain, then greedily combines the best ones
on the residual.

Per candidate (all numpy, no BGMN):

1. Observed profile as in :func:`dara.search.prefilter.observed_profile`.
2. Sticks merged within 0.1 deg; strong peaks = rel >= 0.10, at most 15.
3. Amount bound ``K`` from the :func:`~dara.search.prefilter.candidate_bound` grid (lattice
   scale 0.98..1.02, zero shift +-0.3 deg, worst 20 % of strong peaks ignored).
4. Explained fraction ``E`` at the 6 best grid points: Gaussian K-alpha1 + 0.5 K-alpha2 sticks
   of height ``K * rel``; ``E = sum(min(model, residual)) / sum(net)``.
5. ``score = E * (1 - 5 |s - 1|)``.
6. ``matched``/``expected``: strong peaks whose observed window maximum reaches half the model.
7. Greedy combination: subtract the best model, re-score, at most 3 more steps, stop below a
   gain of 0.03 or, as an analyst stops searching again, when no significant unexplained peak
   is left (:func:`residual_maxima`, the rule of :func:`residual_step`); a pick with gain below
   0.08 is "weak". A row is passed over unless at least 2 of its lines predicted above the noise
   floor are present in the net pattern (``correlated``; Match!'s default minimum of correlated
   peaks). A later pick is chosen on the residual outside the accepted phases' strong lines
   (:func:`_masked`), so a misfit left inside them does not pick a phase; its gain is the unmasked
   one. A doped entry of a formula the user entered gives way to that formula's row
   (:func:`_named_instead`).
8. Grouping: same (formula, space group) is one row; same formula with another space group is a
   "polymorph"; a composition within 3.5 at% of a higher row is a "variant of X".
9. Alternatives: a polymorph, variant or doped (:func:`_doped_form`) row whose strong lines fall on
   the same positions as another row's (:func:`same_peaks`) cannot be told apart by peak
   matching; each lists the other in ``alternatives`` (no order between them is claimed).

Simulated reflections ("sticks") are cached on disk per structure and wavelength
(:func:`stick_cache_dir`), so a warm pool of ~150 candidates scores in about a second.
"""

from __future__ import annotations

import itertools
import math
import os
import threading
import time
import warnings
from collections import OrderedDict
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field, replace
from functools import lru_cache
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter1d, maximum_filter1d
from scipy.signal import peak_prominences

from dara.hardware import effective_cpu_budget, process_pool_workers
from dara.search.prefilter import (
    PrefilterConfig,
    _fast_interp,
    _in_ranges,
    _merge_reflections,
    background_settings,
    candidate_bound,
    observed_profile,
    prepare_candidate_geometry,
    simulate_reflections,
)
from dara.utils import get_logger

logger = get_logger(__name__)

STICK_VERSION = 1
STICK_CACHE_ENV_VAR = "DARA_STICK_CACHE_DIR"
# Sticks are simulated over the smallest of these ranges that covers the pattern (+-6 deg),
# then cropped, so one file serves every pattern measured with that wavelength.
CANONICAL_RANGES = ((1.0, 90.0), (1.0, 130.0), (1.0, 178.0))

CONFIG = PrefilterConfig(scale_range=(0.98, 1.02), min_strong=2)
TOP_GRID_POINTS = 6
# the amount bound K reads the window maximum (+-window_hw_deg), so tens of grid points tie on it; the
# lattice scale and shift reported (and the sticks drawn) are the tied point whose lines sit best on the
# residual, among this many grid points (_aligned)
TIED_GRID_POINTS = 48
SCALE_PENALTY = 5.0
STOP_GAIN = 0.03
WEAK_GAIN = 0.08
MAX_EXTRA_STEPS = 3
# a later pick is chosen on the residual outside +-MASK_FWHM FWHM of the accepted phases' lines of at
# least MASK_REL of their strongest (_masked). On the 40-sample benchmark 1.25-2 FWHM with the strong
# lines lost no truth phase (1.5: +2 found, false picks unchanged); all lines (0.01) lost Fe7.784O12.
MASK_FWHM = 1.5
MASK_REL = 0.1
# a pick needs at least this many correlated lines (Match!'s default "Min. no. of corr. peaks")
MIN_CORRELATED = 2
# a doped entry gives way to an entered formula that explains less by under this (the least gain
# worth a combination step)
NAMED_SLACK = STOP_GAIN
VARIANT_AT_FRACTION = 0.035
MAX_ROWS = 60
MAX_STICKS = 60
# an unexplained peak must stand out of its surroundings: its prominence (height above the higher of
# the minima on either side) within +-PROMINENCE_FWHM FWHM. On 8 dataset patterns with one phase left
# out, 3 FWHM kept every left-out phase's strongest peaks and dropped the bumps on explained tails.
PROMINENCE_FWHM = 3.0


# --------------------------------------------------------------------------- #
# stick cache
# --------------------------------------------------------------------------- #
def stick_cache_dir() -> Path:
    """Folder of cached sticks: ``$DARA_STICK_CACHE_DIR`` or ``dara_sticks`` next to the COD cache."""
    configured = os.environ.get(STICK_CACHE_ENV_VAR, "").strip()
    if configured:
        return Path(configured).expanduser().resolve()
    from dara.structure_db import cod_cache_dir

    return cod_cache_dir().parent / "dara_sticks"


def canonical_range(two_theta_range) -> tuple[float, float]:
    need_lo = max(1.0, float(two_theta_range[0]))
    need_hi = min(178.0, float(two_theta_range[1]))
    for lo, hi in CANONICAL_RANGES:
        if lo <= need_lo and hi >= need_hi:
            return lo, hi
    return CANONICAL_RANGES[-1]


def stick_path(source_id: str, wavelength_a: float) -> Path:
    """``<cache>/w<lambda>-v<version>/<source>_<id>.npz`` for ``source_id`` like ``cod:1000041``."""
    safe = str(source_id).replace(":", "_").replace("/", "_").replace("\\", "_")
    return stick_cache_dir() / f"w{wavelength_a:.5f}-v{STICK_VERSION}" / f"{safe}.npz"


_MEMO: "OrderedDict[str, tuple]" = OrderedDict()
_MEMO_MAX = 20000
_MEMO_LOCK = threading.Lock()


def _read_sticks(path: Path):
    key = str(path)
    with _MEMO_LOCK:
        hit = _MEMO.get(key)
        if hit is not None:
            _MEMO.move_to_end(key)
            return hit
    try:
        with np.load(path) as data:
            hit = (
                float(data["lo"]), float(data["hi"]), bool(data["failed"]),
                data["two_theta"].copy(), data["intensity"].copy(), data["d"].copy(),
            )
    except Exception:  # noqa: BLE001 - unreadable or partial file: simulate again
        return None
    with _MEMO_LOCK:
        _MEMO[key] = hit
        while len(_MEMO) > _MEMO_MAX:
            _MEMO.popitem(last=False)
    return hit


def _write_sticks(path: Path, lo, hi, failed, two_theta, intensity, d) -> None:
    import tempfile

    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=f".{path.stem}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as handle:
            np.savez(
                handle, lo=lo, hi=hi, failed=failed, version=STICK_VERSION,
                two_theta=np.asarray(two_theta, float), intensity=np.asarray(intensity, float),
                d=np.asarray(d, float),
            )
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise
    with _MEMO_LOCK:
        _MEMO.pop(str(path), None)


def cached_sticks(source_id: str, wavelength_a: float, two_theta_range):
    """Cached ``(two_theta, intensity, d)`` covering the range, ``"failed"``, or ``None`` (not cached)."""
    hit = _read_sticks(stick_path(source_id, wavelength_a))
    if hit is None:
        return None
    lo, hi, failed, two_theta, intensity, d = hit
    want = canonical_range(two_theta_range)
    if lo > want[0] or hi < want[1]:
        return None
    if failed:
        return "failed"
    keep = (two_theta >= two_theta_range[0]) & (two_theta <= two_theta_range[1])
    return two_theta[keep], intensity[keep], d[keep]


def simulate_sticks(source_id: str, cif_path, wavelength_a: float, two_theta_range):
    """Sticks of a structure for ``two_theta_range``: from the cache, else simulated and cached.

    Returns ``None`` when the structure cannot be simulated (remembered in the cache).
    """
    cached = cached_sticks(source_id, wavelength_a, two_theta_range)
    if cached is not None:
        return None if isinstance(cached, str) else cached
    lo, hi = canonical_range(two_theta_range)
    path = stick_path(source_id, wavelength_a)
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            two_theta, intensity, d = simulate_reflections(Path(cif_path), wavelength_a, (lo, hi))
        failed = False
    except Exception as exc:  # noqa: BLE001
        logger.debug("Sticks of %s failed: %s", source_id, exc)
        two_theta = intensity = d = np.zeros(0)
        failed = True
    try:
        _write_sticks(path, lo, hi, failed, two_theta, intensity, d)
    except OSError:
        logger.debug("Could not cache sticks of %s", source_id, exc_info=True)
    if failed:
        return None
    keep = (two_theta >= two_theta_range[0]) & (two_theta <= two_theta_range[1])
    return two_theta[keep], intensity[keep], d[keep]


# --------------------------------------------------------------------------- #
# candidate pool
# --------------------------------------------------------------------------- #
@dataclass
class Candidate:
    source: str  # "cod:1000041" or "mp:mp-19770"
    formula: str  # reduced formula
    spacegroup: int | None
    path: Path
    e_above_hull: float | None = None
    theoretical: bool = False
    sticks: tuple | None = None  # merged (two_theta, intensity, d)
    stand_in_for: str | None = None  # the source this MP structure replaces (it could not be used)

    @property
    def kind(self) -> str:
        return self.source.split(":", 1)[0]


@dataclass
class Pool:
    candidates: list[Candidate] = field(default_factory=list)
    rows: int = 0
    cached: int = 0
    missing_cif: int = 0
    simulated: int = 0
    failed: int = 0
    downloaded: int = 0
    unavailable: int = 0
    sources: dict = field(default_factory=dict)
    caveats: list[str] = field(default_factory=list)
    #: compounds without a usable structure: ``{source, formula, spacegroup, reason}``, listed under the ranking
    unranked: list[dict] = field(default_factory=list)

    def summary(self) -> dict:
        return {
            "rows": self.rows, "cached": self.cached, "missing_cif": self.missing_cif,
            "simulated": self.simulated, "failed": self.failed, "sources": dict(self.sources),
            "candidates": len(self.candidates), "downloaded": self.downloaded,
            "unavailable": self.unavailable, "without_structure": len(self.unranked),
        }


@lru_cache(maxsize=8192)
def _reduced(formula) -> str:
    from pymatgen.core import Composition

    try:
        return Composition(str(formula)).reduced_formula
    except Exception:  # noqa: BLE001
        return str(formula)


_THEORETICAL_MEMO: dict[str, bool] = {}
_THEORETICAL_DISK: dict[str, bool] = {}
_THEORETICAL_CACHE_PATH: Path | None = None
_THEORETICAL_DIRTY = False
_THEORETICAL_LOCK = threading.Lock()


def _ensure_theoretical_cache() -> Path:
    import json

    global _THEORETICAL_CACHE_PATH, _THEORETICAL_DISK, _THEORETICAL_DIRTY
    target = stick_cache_dir() / "cod-theoretical.json"
    if _THEORETICAL_CACHE_PATH != target:
        _THEORETICAL_CACHE_PATH = target
        _THEORETICAL_DIRTY = False
        try:
            loaded = json.loads(target.read_text(encoding="utf-8"))
            _THEORETICAL_DISK = {str(k): bool(v) for k, v in loaded.items()} if isinstance(loaded, dict) else {}
        except (OSError, ValueError, TypeError):
            _THEORETICAL_DISK = {}
    return target


def _flush_theoretical_cache() -> None:
    import json

    global _THEORETICAL_DIRTY
    with _THEORETICAL_LOCK:
        if not _THEORETICAL_DIRTY or _THEORETICAL_CACHE_PATH is None:
            return
        from dara.structure_db import atomic_write_text

        try:
            atomic_write_text(_THEORETICAL_CACHE_PATH, json.dumps(_THEORETICAL_DISK))
            _THEORETICAL_DIRTY = False
        except OSError:
            logger.debug("Could not persist cod-theoretical cache", exc_info=True)


def _cod_theoretical(path: Path) -> bool:
    from dara.structure_db import cod_cache_dir, is_theoretical_cif

    global _THEORETICAL_DIRTY
    key = str(path)
    with _THEORETICAL_LOCK:
        if key in _THEORETICAL_MEMO:
            return _THEORETICAL_MEMO[key]
        in_shared_cod = False
        try:
            in_shared_cod = path.parent.resolve() == cod_cache_dir().resolve()
        except OSError:
            pass
        if in_shared_cod:
            _ensure_theoretical_cache()
            disk_hit = _THEORETICAL_DISK.get(path.stem)
            if disk_hit is not None:
                _THEORETICAL_MEMO[key] = disk_hit
                return disk_hit
    value = is_theoretical_cif(path)
    with _THEORETICAL_LOCK:
        _THEORETICAL_MEMO[key] = value
        if in_shared_cod:
            _ensure_theoretical_cache()
            _THEORETICAL_DISK[path.stem] = bool(value)
            _THEORETICAL_DIRTY = True
    return value


_MP_ROWS_MEMO: dict[tuple, tuple[float, list[dict]]] = {}
MP_MEMO_TTL_S = 86400.0  # in memory and on disk (_mp_rows_path): MP entries change between releases
OFFLINE_MEMO_TTL_S = 60.0  # offline fallback stays in memory briefly without poisoning the disk cache


def _mp_rows_path(key: tuple) -> Path:
    """``<stick cache>/mp-pool/<hash>.json``: the listed MP rows of one query, kept across restarts."""
    import hashlib

    digest = hashlib.sha1(repr(key).encode()).hexdigest()[:20]
    return stick_cache_dir() / "mp-pool" / f"{digest}.json"


def _read_mp_rows(key: tuple) -> list[dict] | None:
    import json

    try:
        data = json.loads(_mp_rows_path(key).read_text(encoding="utf-8"))
        if data.get("key") == repr(key) and 0 <= time.time() - float(data["time"]) < MP_MEMO_TTL_S:
            return list(data["rows"])
    except (OSError, ValueError, KeyError, TypeError):
        pass  # missing, stale or partial: query again
    return None


def _write_mp_rows(key: tuple, rows: list[dict]) -> None:
    import json

    from dara.structure_db import atomic_write_text

    try:  # temp file + rename: concurrent writers of the same query leave one whole file
        atomic_write_text(_mp_rows_path(key), json.dumps({"key": repr(key), "time": time.time(), "rows": rows}))
    except OSError:
        logger.debug("Could not keep the Materials Project rows on disk", exc_info=True)


def mp_pool_rows(elements, e_hull_cutoff: float, limit: int, formulas=()) -> list[dict]:
    """MP candidates of a chemical system through the normal search's queries (cached on disk).

    As the search does (``get_cifs_by_chemsys`` + ``get_cifs_by_formulas``): the element set,
    then the named ``formulas`` (precursors) the system query did not return on their own, so its
    ``limit`` cap (lowest energy above hull first) cannot cut a named phase; named formulas are
    kept even when organic. Only element sets and formulas are sent to Materials Project. Raises
    when the query fails and no cached structures stand in.
    """
    from dara.structure_db import COMMON_GASES, MaterialsProjectDatabase, is_molecular_organic

    names = sorted({str(e) for e in elements})
    named = sorted({_reduced(f) for f in formulas if _fractions(_reduced(f)) is not None})
    key = (tuple(names), float(e_hull_cutoff), int(limit), tuple(named))
    memo = _MP_ROWS_MEMO.get(key)
    if memo is not None and time.monotonic() - memo[0] < MP_MEMO_TTL_S:
        return memo[1]
    stored = _read_mp_rows(key)
    if stored is not None:
        _MP_ROWS_MEMO[key] = (time.monotonic(), stored)
        return stored
    db = MaterialsProjectDatabase(max_structures=limit, e_hull_filter=e_hull_cutoff)
    systems = ["-".join(c) for n in range(1, len(names) + 1) for c in itertools.combinations(names, n)]
    docs = list(db._query(chemsys=systems, deduplicate=False))
    found = {db._doc_value(d, "structure").composition.reduced_formula for d in docs
             if db._doc_value(d, "structure") is not None}
    missing = [f for f in named if f not in found]
    if missing:
        try:
            docs += db._query(formulas=missing, max_structures=max(limit, 20 * len(missing)), deduplicate=False)
        except Exception:  # noqa: BLE001 - offline with none cached: the system query stands
            logger.warning("Quick ranking: Materials Project query of the named formulas failed", exc_info=True)
    rows, seen = [], set()
    for doc in docs:
        structure = db._doc_value(doc, "structure")
        if structure is None:
            continue
        row = db._index_row(doc, structure.composition)
        if row["material_id"] in seen:
            continue
        if row["formula"] in COMMON_GASES or (is_molecular_organic(row["formula"]) and row["formula"] not in named):
            continue
        seen.add(row["material_id"])
        rows.append(row)
    if not db.offline_cache_used:  # an offline stand-in is not kept for the day
        _MP_ROWS_MEMO[key] = (time.monotonic(), rows)
        _write_mp_rows(key, rows)
    else:
        _MP_ROWS_MEMO[key] = (time.monotonic() - MP_MEMO_TTL_S + OFFLINE_MEMO_TTL_S, rows)
    return rows


FETCH_CHUNK = 8  # COD ids per step: cancel and progress granularity (4 polite connections)


def _fetch_missing(pool: Pool, sources: list[str], report, should_stop) -> bool:
    """Download ``cod:<id>`` / ``mp:<id>`` CIFs into the shared caches; ``True`` when stopped.

    Reuses the structure library's COD downloader (polite, remembers 404s) and the MP cache
    download. A source that is unreachable adds a caveat; the ranking goes on with the cache.
    """
    from types import SimpleNamespace

    from dara import structure_library as lib
    from dara.structure_db import MaterialsProjectDatabase

    cod_ids = [s.split(":", 1)[1] for s in sources if s.startswith("cod:")]
    mp_ids = [s.split(":", 1)[1] for s in sources if s.startswith("mp:")]
    total = len(sources)
    report("downloading", 0, total)
    try:
        if cod_ids:
            emit = SimpleNamespace(emit=lambda phase, done, _total, *args, **kwargs: report("downloading", done, total))
            try:
                lib._download_cod(cod_ids, emit, should_stop, chunk_size=FETCH_CHUNK)
            except ConnectionError:
                logger.warning("Quick ranking: COD is not reachable", exc_info=True)
                pool.caveats.append(
                    "COD (www.crystallography.net) is not reachable: run again when the connection is back "
                    "to rank its structures that are not downloaded yet."
                )
        if mp_ids:
            lib._check_cancel(should_stop)
            try:
                MaterialsProjectDatabase().download_to_cache(mp_ids, "queries")
            except Exception:  # noqa: BLE001 - offline or a bad key: rank what is cached
                logger.warning("Quick ranking: Materials Project download failed", exc_info=True)
                pool.caveats.append("Materials Project structures could not be downloaded.")
            report("downloading", total, total)
    except lib.Cancelled:
        return True
    return False


def _usable_sticks(cached):
    """Merged ``(two_theta, intensity, d)`` of cached sticks, ``None`` when failed or empty."""
    if cached is None or isinstance(cached, str):
        return None
    two_theta, intensity, d = (np.asarray(v, float) for v in cached)
    ok = np.isfinite(two_theta) & np.isfinite(intensity) & np.isfinite(d) & (d > 0) & (intensity > 0)
    return _merge_reflections(two_theta[ok], intensity[ok], d[ok], CONFIG.merge_deg) if ok.any() else None


def stick_range(angles, wmin=None, wmax=None) -> tuple[float, float]:
    """2θ range the sticks of a pattern are taken over: the analysis range +-6°."""
    x = np.asarray(angles, float)
    lo = float(np.nanmin(x)) if wmin is None else float(wmin)
    hi = float(np.nanmax(x)) if wmax is None else float(wmax)
    return max(1.0, lo - 6.0), min(178.0, hi + 6.0)


def candidate_records(candidates) -> list[dict]:
    """JSON rows of ranked candidates (no sticks), for :func:`cached_candidates`."""
    return [{"source": c.source, "formula": c.formula, "spacegroup": c.spacegroup, "path": str(c.path),
             "e_above_hull": c.e_above_hull, "theoretical": bool(c.theoretical),
             "stand_in_for": c.stand_in_for} for c in candidates]


def cached_candidates(records, wavelength, two_theta_range) -> list[Candidate] | None:
    """Candidates of :func:`candidate_records` with their sticks from the stick cache; ``None`` when
    a structure or its sticks are no longer cached (rank again)."""
    lam1, _ = wavelength_lines(wavelength)
    out = []
    for row in records:
        path = Path(row["path"])
        sticks = _usable_sticks(cached_sticks(row["source"], lam1, two_theta_range))
        if sticks is None or not path.is_file():
            return None
        out.append(Candidate(source=row["source"], formula=row["formula"], spacegroup=row.get("spacegroup"),
                             path=path, e_above_hull=row.get("e_above_hull"),
                             theoretical=bool(row.get("theoretical")), sticks=sticks,
                             stand_in_for=row.get("stand_in_for")))
    return out


def _normalize_elements(elements: Sequence[str] | None) -> list[str]:
    """Normalize element symbols (strip, canonical casing for valid elements), sorted & unique.
    ``ValueError`` for a token that is no element symbol."""
    if not elements:
        return []
    from pymatgen.core import Element

    out: set[str] = set()
    for raw in elements:
        token = str(raw).strip()
        if not token:
            continue
        if Element.is_valid_symbol(token):
            out.add(token)
        elif token.islower() and Element.is_valid_symbol(token.capitalize()):
            out.add(token.capitalize())
        else:  # passed on, it would match no formula: an empty ranking and no reason given
            raise ValueError(f"Unknown element symbol: {token}")
    return sorted(out)


def _has_must_elements(formula: str, must_set: set[str]) -> bool:
    """True when ``formula`` contains every element in ``must_set``."""
    if not must_set:
        return True
    fracs = _fractions(_reduced(formula))
    return bool(fracs and must_set <= set(fracs))


def build_pool(
    elements,
    precursors,
    wavelength_a: float,
    two_theta_range,
    *,
    e_hull_cutoff: float = 0.05,
    use_cod: bool = True,
    use_mp: bool = True,
    mp_limit: int = 100,
    include_theoretical: bool = False,
    simulate: bool = True,
    fetch: bool = False,
    should_stop=None,
    progress=None,
    extra=(),
    must_elements: Sequence[str] | None = None,
) -> Pool:
    """Candidates of the normal phase search with sticks (cache first, then simulation).

    With ``fetch`` the CIFs missing from the caches are downloaded first, into the caches a
    search and the structure library use; one that cannot be fetched is skipped and counted.
    ``progress(phase, done, total)`` reports "listing", "downloading" and "simulating".
    ``should_stop()`` ends the pool early (between downloads and between simulations).
    ``extra`` are the user's own structures (``lib:<id>`` reference-library CIFs), ranked with
    the database candidates whatever their elements.
    ``must_elements``: when non-empty, keep only candidates whose composition contains every
    listed element (auto-merged into allowed ``elements`` if omitted); a named formula
    (``precursors``) is kept whatever its elements.
    """
    from dara import known_phases
    from dara.structure_db import cod_cache_dir, cod_candidate_rows, mp_cache_dir

    report = progress or (lambda phase, done, total: None)
    report("listing", 0, 0)
    pool = Pool()
    must_set = set(_normalize_elements(must_elements))
    named = {_reduced(f) for f in precursors or ()}

    def keep(formula) -> bool:
        return _reduced(formula) in named or _has_must_elements(formula, must_set)

    merged_elements = sorted({*_normalize_elements(elements), *must_set}) if must_set else list(elements or [])
    entries: list[Candidate] = []
    cod_rows: list[tuple] = []
    mp_rows: list[dict] = []
    if use_cod:
        cod_rows = cod_candidate_rows(list(merged_elements), list(precursors or []), e_hull_cutoff)
        if must_set:
            cod_rows = [row for row in cod_rows if keep(row[0])]
    if use_mp:
        if not known_phases.mp_configured():
            pool.caveats.append("Materials Project is not configured (no MP_API_KEY): COD only.")
        else:
            try:
                listed = mp_pool_rows(merged_elements, e_hull_cutoff, mp_limit, list(precursors or []))
            except Exception as exc:  # noqa: BLE001
                from dara.structure_db import _is_connection_error

                logger.warning("Quick ranking: Materials Project query failed", exc_info=True)
                pool.caveats.append(
                    "Materials Project is not reachable: COD only." if _is_connection_error(exc)
                    else "The Materials Project query failed: COD only."
                )
                listed = []
            if must_set:
                listed = [r for r in listed if keep(r["formula"])]
            mp_rows = [r for r in listed if include_theoretical or not r.get("theoretical")]
            hidden = len(listed) - len(mp_rows)
            if hidden:
                pool.caveats.append(
                    f"{hidden} computed-only (theoretical) Materials Project structures are hidden; "
                    "tick 'Include computed structures' to rank them."
                )
    cod_folder, mp_folder = cod_cache_dir(), mp_cache_dir()
    missing = [f"cod:{code}" for _, code, _, _ in cod_rows if not (cod_folder / f"{code}.cif").is_file()]
    missing += [f"mp:{r['material_id']}" for r in mp_rows if not (mp_folder / f"{r['material_id']}.cif").is_file()]
    if fetch and missing:
        if _fetch_missing(pool, missing, report, should_stop):
            return pool
        # once more for what a passing failure left out; a COD 404 (removed entry) is not asked again
        removed = _removed_cod()
        again = [s for s in missing if not _cached_cif(s).is_file() and s.split(":", 1)[1] not in removed]
        if again and _fetch_missing(pool, again, report, should_stop):
            return pool
    removed = _removed_cod() if missing else set()
    lost: list[dict] = []  # without a usable structure: an MP stand-in or a row under the ranking

    def lose(source, formula, sg, reason):
        lost.append({"source": source, "formula": formula, "spacegroup": sg, "reason": reason})

    not_fetched = "download failed" if fetch else "not downloaded yet"
    for formula, code, sg, e_hull in cod_rows:
        path = cod_folder / f"{code}.cif"
        if not path.is_file():
            pool.missing_cif += 1
            lose(f"cod:{code}", _reduced(formula), int(sg) if sg is not None else None,
                 "removed from COD" if code in removed else not_fetched)
        elif not _cod_theoretical(path):
            entries.append(Candidate(
                source=f"cod:{code}", formula=_reduced(formula),
                spacegroup=int(sg) if sg is not None else None, path=path, e_above_hull=e_hull,
            ))
    for row in mp_rows:
        path = mp_folder / f"{row['material_id']}.cif"
        if not path.is_file():
            pool.missing_cif += 1
            lose(f"mp:{row['material_id']}", row["formula"], row.get("spacegroup"), not_fetched)
            continue
        entries.append(Candidate(
            source=f"mp:{row['material_id']}", formula=row["formula"],
            spacegroup=row.get("spacegroup"), path=path,
            e_above_hull=row.get("e_above_hull"), theoretical=bool(row.get("theoretical")),
        ))
    entries.extend(extra)
    pool.rows = len(cod_rows) + len(mp_rows) + len(extra)
    if fetch and missing:
        pool.downloaded = len(missing) - pool.missing_cif
        pool.unavailable = pool.missing_cif
    _flush_theoretical_cache()
    fresh: set[str] = set()
    cached_map: dict[str, object] = {}
    if simulate:
        todo = []
        for e in entries:
            hit = cached_sticks(e.source, wavelength_a, two_theta_range)
            cached_map[e.source] = hit
            if hit is None:
                todo.append(e)
        if len(todo) >= PARALLEL_STICKS_MIN:
            fresh = _simulate_in_processes(todo, wavelength_a, two_theta_range, report, should_stop)
    for index, entry in enumerate(entries):
        if should_stop is not None and should_stop():
            break
        report("simulating", index, len(entries))
        if simulate and entry.source not in fresh:
            cached = cached_map.get(entry.source)
        else:
            cached = cached_sticks(entry.source, wavelength_a, two_theta_range)
        if cached is None:
            if not simulate:
                continue
            cached = simulate_sticks(entry.source, entry.path, wavelength_a, two_theta_range)
            pool.simulated += 1
        elif entry.source in fresh:
            pool.simulated += 1
        else:
            pool.cached += 1
        entry.sticks = _usable_sticks(cached)
        if entry.sticks is None:
            pool.failed += 1
            lose(entry.source, entry.formula, entry.spacegroup, "unreadable CIF")
            continue
        pool.candidates.append(entry)
        pool.sources[entry.kind] = pool.sources.get(entry.kind, 0) + 1
    if lost and not (should_stop is not None and should_stop()):
        _stand_ins(pool, lost, wavelength_a, two_theta_range, include_theoretical=include_theoretical,
                   query=fetch and use_mp)
    return pool


def _cached_cif(source: str) -> Path:
    from dara.structure_db import cod_cache_dir, mp_cache_dir

    kind, ident = source.split(":", 1)
    return (cod_cache_dir() if kind == "cod" else mp_cache_dir()) / f"{ident}.cif"


def _removed_cod() -> set[str]:
    from dara.structure_library import _read_unavailable

    return _read_unavailable()


#: Energy above hull (eV/atom) up to which Materials Project is asked for a stand-in structure.
STAND_IN_E_HULL = 0.5
STAND_IN_TRIES = 3  # MP structures tried per compound before it is listed without a structure
_NO_STAND_IN: dict[str, float] = {}  # formula -> epoch time when MP last had no stand-in for it
_NO_STAND_IN_LOADED_DIR: Path | None = None


def _no_stand_in_path() -> Path:
    return stick_cache_dir() / "no_stand_in.json"


def _ensure_no_stand_in_loaded() -> None:
    import json

    global _NO_STAND_IN_LOADED_DIR  # noqa: PLW0603
    cache_dir = stick_cache_dir()
    if _NO_STAND_IN_LOADED_DIR == cache_dir:
        return
    _NO_STAND_IN_LOADED_DIR = cache_dir
    try:
        data = json.loads(_no_stand_in_path().read_text(encoding="utf-8"))
        if isinstance(data, dict):
            now = time.time()
            for formula, ts in data.items():
                if isinstance(formula, str) and isinstance(ts, (int, float)) and 0 <= now - float(ts) < MP_MEMO_TTL_S:
                    _NO_STAND_IN.setdefault(formula, float(ts))
    except (OSError, ValueError, TypeError):
        pass


def _save_no_stand_in() -> None:
    import json

    from dara.structure_db import atomic_write_text

    now = time.time()
    fresh = {f: ts for f, ts in _NO_STAND_IN.items() if 0 <= now - float(ts) < MP_MEMO_TTL_S}
    try:
        atomic_write_text(_no_stand_in_path(), json.dumps(fresh))
    except OSError:
        logger.debug("Could not persist no_stand_in cache", exc_info=True)


def _stand_ins(pool: Pool, lost: list[dict], wavelength_a, two_theta_range, *, include_theoretical, query) -> None:
    """Keep compounds whose structure could not be used in the ranking.

    A compound (formula, space group) another entry already represents needs nothing. Otherwise the
    Materials Project structure of the same formula stands in (same space group first, then the lowest
    energy above hull; from the MP cache, else asked for when ``query``). A compound with none is
    listed in ``pool.unranked`` with the reason.
    """
    from dara.structure_db import MaterialsProjectDatabase, mp_cache_dir, mp_cache_rows

    have = {(c.formula, c.spacegroup) for c in pool.candidates}
    todo, seen = [], set()
    for row in lost:
        key = (row["formula"], row["spacegroup"])
        if key not in have and key not in seen:
            seen.add(key)
            todo.append(row)
    if not todo:
        return
    folder = mp_cache_dir()
    used = {c.source for c in pool.candidates} | {row["source"] for row in lost}
    wanted = {row["formula"] for row in todo}

    def options() -> dict[str, list[dict]]:
        found: dict[str, list[dict]] = {}
        for mid, row in mp_cache_rows().items():
            if (row.get("formula") in wanted and f"mp:{mid}" not in used
                    and (include_theoretical or not row.get("theoretical")) and (folder / f"{mid}.cif").is_file()):
                found.setdefault(row["formula"], []).append(row)
        return found

    _ensure_no_stand_in_loaded()
    found = options()
    now = time.time()  # persisted across restarts for MP_MEMO_TTL_S (as the pool rows)
    absent = sorted(f for f in wanted - set(found) if now - _NO_STAND_IN.get(f, -math.inf) >= MP_MEMO_TTL_S)
    if absent and query:
        from dara import known_phases

        if known_phases.mp_configured():
            try:
                db = MaterialsProjectDatabase()
                db._query(formulas=absent, e_hull_filter=STAND_IN_E_HULL, max_structures=20 * len(absent), deduplicate=False)
                found = options()
                if not db.offline_cache_used:  # an offline answer is not kept (as mp_pool_rows)
                    _NO_STAND_IN.update({f: now for f in absent if f not in found})
                    _save_no_stand_in()
            except Exception:  # noqa: BLE001 - offline or a bad key: the compounds are listed instead
                logger.warning("Quick ranking: Materials Project stand-in query failed", exc_info=True)
    for row in todo:
        choices = sorted(found.get(row["formula"], []), key=lambda r: (
            r.get("spacegroup") != row["spacegroup"],
            r["e_above_hull"] if r.get("e_above_hull") is not None else float("inf")))
        stand_in = None
        for choice in choices[:STAND_IN_TRIES]:
            source = f"mp:{choice['material_id']}"
            if source in used:
                continue
            path = folder / f"{choice['material_id']}.cif"
            cached = cached_sticks(source, wavelength_a, two_theta_range)
            if cached is None:
                cached = simulate_sticks(source, path, wavelength_a, two_theta_range)
                pool.simulated += 1
            sticks = _usable_sticks(cached)
            if sticks is not None:
                stand_in = Candidate(
                    source=source, formula=row["formula"], spacegroup=choice.get("spacegroup"), path=path,
                    e_above_hull=choice.get("e_above_hull"), theoretical=bool(choice.get("theoretical")),
                    sticks=sticks, stand_in_for=row["source"])
                break
        if stand_in is None:
            pool.unranked.append(row)
            continue
        used.add(stand_in.source)
        pool.candidates.append(stand_in)
        pool.sources["mp"] = pool.sources.get("mp", 0) + 1


#: Uncached structures from which the sticks are simulated in worker processes: a pymatgen
#: simulation takes ~0.3 s of pure Python, and starting a Windows worker pool ~2-3 s.
PARALLEL_STICKS_MIN = 32
STICK_CHUNK = 4


def _simulate_in_processes(entries, wavelength_a, two_theta_range, report, should_stop) -> set[str]:
    """Simulate and cache the sticks of ``entries`` in worker processes; returns the sources done.

    Any failure of the pool leaves the rest to the serial loop of :func:`build_pool`.
    """
    from concurrent.futures import FIRST_COMPLETED, ProcessPoolExecutor, wait

    from dara.structure_library import _stick_job

    chunks = [entries[i : i + STICK_CHUNK] for i in range(0, len(entries), STICK_CHUNK)]
    workers = process_pool_workers(len(chunks))
    done: set[str] = set()
    try:
        with ProcessPoolExecutor(max_workers=workers) as executor:
            pending = {executor.submit(_stick_job, [(e.source, str(e.path)) for e in chunk],
                                       wavelength_a, two_theta_range): chunk for chunk in chunks}
            while pending:
                finished, _ = wait(pending, timeout=1.0, return_when=FIRST_COMPLETED)
                for future in finished:
                    chunk = pending.pop(future)
                    future.result()
                    done.update(e.source for e in chunk)
                report("simulating", len(done), len(entries))
                if should_stop is not None and should_stop():
                    for future in pending:
                        future.cancel()
                    break
    except Exception:  # noqa: BLE001
        logger.warning("Quick ranking: parallel stick simulation failed; simulating serially", exc_info=True)
    return done


# --------------------------------------------------------------------------- #
# scoring
# --------------------------------------------------------------------------- #
def wavelength_lines(wavelength) -> tuple[float, float | None]:
    """``(K-alpha1, K-alpha2 or None)`` in angstrom for a target name or a value in nm."""
    from dara.search.candidate_cost import wavelength_angstrom
    from dara.utils import ANODE_LINES_A

    if isinstance(wavelength, str) and wavelength.strip().lower() in ANODE_LINES_A:
        alpha1, alpha2, _ = ANODE_LINES_A[wavelength.strip().lower()]
        return alpha1, alpha2
    return wavelength_angstrom(wavelength), None


def estimate_fwhm(x: np.ndarray, net: np.ndarray, step: float) -> float:
    """FWHM of the strongest net peak, clipped to 0.05..0.5 deg."""
    if not len(net) or not np.isfinite(net).any():
        return 0.1
    i = int(np.nanargmax(net))
    half = net[i] / 2
    left = i
    while left > 0 and net[left] > half:
        left -= 1
    right = i
    while right < len(net) - 1 and net[right] > half:
        right += 1
    return float(np.clip((right - left) * step, 0.05, 0.5))


@dataclass
class _Context:
    profile: object  # ObservedProfile with window_max of the current residual
    x: np.ndarray
    index_of: object  # 2theta -> fractional sample index
    residual: np.ndarray
    total: float
    fwhm: float
    lam1: float
    lam2: float | None
    window: int = 1  # samples of the window_max filter
    net_window: np.ndarray | None = None  # window_max of the net pattern (before any subtraction)
    observed: np.ndarray | None = None  # the net pattern (clipped at 0) before any subtraction


def _context(angles, intensities, *, wavelength, wmin, wmax, excluded_ranges,
             background=None) -> tuple[_Context | None, str | None]:
    """``(context, None)`` of a pattern for scoring, or ``(None, caveat)`` when it cannot be ranked.

    ``background``: ``prefilter.background_settings`` (validated) or ``None`` for the default."""
    lam1, lam2 = wavelength_lines(wavelength)
    profile = observed_profile(
        angles, intensities, wmin=wmin, wmax=wmax, excluded_ranges=excluded_ranges, config=CONFIG,
        background=background,
    )
    if not profile.usable or profile.net is None:
        return None, "The pattern is too short or too flat to rank candidates."
    x = profile.angles
    valid = (x >= profile.lo) & (x <= profile.hi) & ~_in_ranges(x, profile.excluded)
    residual = np.where(valid, np.maximum(profile.net, 0.0), 0.0)
    total = float(residual.sum())
    if total <= 0:
        return None, "No net intensity above the background."
    window = max(1, round(2 * CONFIG.window_hw_deg / profile.step)) + 1
    samples = np.arange(len(x), dtype=float)
    net_window = maximum_filter1d(residual, window, mode="nearest")
    return _Context(
        profile=replace(profile, window_max=net_window),
        x=x, index_of=lambda t: np.interp(t, x, samples), residual=residual, total=total,
        fwhm=estimate_fwhm(x, residual, profile.step), lam1=lam1, lam2=lam2, window=window,
        net_window=net_window, observed=residual,
    ), None


def _masked(ctx: _Context, lines) -> _Context:
    """``ctx`` whose residual is zero within ``MASK_FWHM`` FWHM of the accepted phases' ``lines``.

    The greedy combination chooses its next pick on this: a misfit left inside an accepted phase's
    peaks is not evidence of another phase (a phase whose strongest line sits in the accepted
    triplet would otherwise win on it). The gain it reports stays the unmasked one."""
    lines = np.sort(np.asarray(lines, float))
    if not MASK_FWHM or not lines.size:
        return ctx
    edges = np.r_[-np.inf, lines, np.inf]
    i = np.searchsorted(edges, ctx.x)
    near = np.minimum(ctx.x - edges[i - 1], edges[i] - ctx.x) < MASK_FWHM * ctx.fwhm
    return replace(ctx, residual=np.where(near, 0.0, ctx.residual))


def _subtract(ctx: _Context, model) -> None:
    """Remove an accepted phase's model from the residual (one step of the greedy combination)."""
    ctx.residual = np.maximum(ctx.residual - model, 0.0)
    ctx.profile = replace(ctx.profile, window_max=maximum_filter1d(ctx.residual, ctx.window, mode="nearest"))


def _positions(d, scale, shift, lam):
    arg = lam / (2.0 * scale * d)
    ok = arg < 1.0
    two_theta = 2.0 * np.degrees(np.arcsin(np.clip(arg, 0.0, 1.0)))
    return two_theta + shift * np.cos(np.radians(two_theta / 2.0)), ok


def _models(ctx: _Context, sticks, rel, points) -> np.ndarray:
    """Unit-amplitude model profiles ``(len(points), len(x))``: height ``rel`` per stick."""
    x = ctx.x
    n = len(x)
    lo, hi = ctx.profile.lo - 1.0, ctx.profile.hi + 1.0
    _, _, d = sticks
    sig2 = (ctx.fwhm / 2.3548) ** 2
    half = int(math.ceil(4.0 * math.sqrt(sig2) / ctx.profile.step)) + 1
    offsets = np.arange(-half, half + 1)
    lines = [(ctx.lam1, 1.0)] + ([(ctx.lam2, 0.5)] if ctx.lam2 else [])
    flat_index, flat_value = [], []
    for row, (scale, shift) in enumerate(points):
        for lam, weight in lines:
            pos, ok = _positions(d, scale, shift, lam)
            sel = ok & (pos > lo) & (pos < hi)
            if not sel.any():
                continue
            pos = pos[sel]
            center = np.rint(ctx.index_of(pos)).astype(int)
            index = center[:, None] + offsets[None, :]
            good = (index >= 0) & (index < n)
            value = (weight * rel[sel])[:, None] * np.exp(
                -((x[np.clip(index, 0, n - 1)] - pos[:, None]) ** 2) / (2.0 * sig2)
            )
            flat_index.append(index[good] + row * n)
            flat_value.append(value[good])
    if not flat_index:
        return np.zeros((len(points), n))
    return np.bincount(
        np.concatenate(flat_index), np.concatenate(flat_value), minlength=len(points) * n
    ).reshape(len(points), n)


def _aligned(ctx: _Context, d, rel, inside, points) -> tuple:
    """The point of ``points`` (``(K, scale, shift)``, all with the same K) whose strong lines sit best on
    the residual: the largest sum over the lines of ``residual(K-alpha1) + 0.5 residual(K-alpha2)``, each
    line relative to its window maximum (so every line counts alike and a K-alpha1 stick sits left of a
    blended apex, as it should).

    The scoring keeps the first grid points of a tie (the lowest lattice scales, with a compensating
    shift); drawn there, the sticks tilt off the observed apexes (Bi2O3 at 500 C: 0.03-0.05 deg left
    at 26 deg, 0.02-0.06 deg right at 55 deg). The score is not changed by this."""
    if len(points) == 1:
        return points[0]
    strong = np.flatnonzero(inside & (rel >= CONFIG.strong_rel))
    strong = strong[np.argsort(-rel[strong], kind="stable")][: CONFIG.max_strong]
    _, scale, shift = (np.array(v)[:, None] for v in zip(*points))
    pos1, _ = _positions(d[strong][None, :], scale, shift, ctx.lam1)
    height = np.interp(pos1, ctx.x, ctx.residual)
    if ctx.lam2:
        pos2, _ = _positions(d[strong][None, :], scale, shift, ctx.lam2)
        height = height + 0.5 * np.interp(pos2, ctx.x, ctx.residual)
    top = np.interp(pos1, ctx.x, ctx.profile.window_max)
    return points[int(np.argmax((height / np.maximum(top, 1e-12)).sum(axis=1)))]


def _score(ctx: _Context, cand: Candidate, geom: dict | None = None) -> dict | None:
    two_theta, weight, d = cand.sticks
    bound = candidate_bound(
        ctx.profile, two_theta, weight, d, wavelength_a=ctx.lam1,
        excluded_ranges=ctx.profile.excluded, config=CONFIG, top_k=TIED_GRID_POINTS,
        geom=geom,
    )
    if bound["K"] is None or not bound.get("grid_top"):
        return None
    points = [(k, s, z) for k, s, z in bound["grid_top"] if np.isfinite(k) and k > 0]
    if not points:
        return {"score": 0.0, "explained": 0.0, "amplitude": 0.0, "scale": 1.0, "shift": 0.0,
                "matched": 0, "expected": int(bound["n_strong"]), "model": None, "rel": None, "correlated": 0}
    lo, hi = ctx.profile.lo, ctx.profile.hi
    if geom is not None and geom.get("judgeable"):
        inside = geom["inside_mask"]
        rel = geom["rel_all"]
        strong = geom["strong_indices"]
    else:
        inside = (two_theta > lo + CONFIG.edge_margin_deg) & (two_theta < hi - CONFIG.edge_margin_deg)
        rel = weight / weight[inside].max()
        usable = inside & ~_in_ranges(two_theta, ctx.profile.excluded, CONFIG.excluded_margin_deg) & (
            rel >= CONFIG.strong_rel
        )
        strong = np.where(usable)[0]
        strong = strong[np.argsort(-rel[strong], kind="stable")][: CONFIG.max_strong]
    tied, points = points, points[:TOP_GRID_POINTS]
    amplitude = np.array([k for k, _, _ in points])
    models = _models(ctx, cand.sticks, rel, [(s, z) for _, s, z in points]) * amplitude[:, None]
    explained = np.minimum(models, ctx.residual[None, :]).sum(axis=1) / ctx.total
    scales = np.array([s for _, s, _ in points])
    scores = explained * (1.0 - SCALE_PENALTY * np.abs(scales - 1.0))
    best = int(np.argmax(scores))
    _, scale, shift = points[best]
    a = float(amplitude[best])
    pos, _ = _positions(d[strong], scale, shift, ctx.lam1)
    observed = _fast_interp(pos, ctx.profile.angles, ctx.profile.window_max, ctx.profile.uniform_step)
    matched = int(np.sum(observed >= 0.5 * a * rel[strong]))
    # lines that should be visible (predicted above the noise floor) and are there in the measured
    # net pattern, overlapped or not: the "correlated peaks" a classical search-match counts
    pos, ok = _positions(d, scale, shift, ctx.lam1)
    visible = ok & (pos > lo + CONFIG.edge_margin_deg) & (pos < hi - CONFIG.edge_margin_deg) & ~_in_ranges(
        pos, ctx.profile.excluded, CONFIG.excluded_margin_deg) & (a * rel >= ctx.profile.floor)
    correlated = int(np.sum(visible & (_fast_interp(pos, ctx.x, ctx.net_window, ctx.profile.uniform_step) >= 0.5 * a * rel)))
    # reported and drawn at the tied grid point that puts the lines on the observed peaks
    _, scale, shift = _aligned(ctx, d, rel, inside, [p for p in tied if p[0] == points[best][0]])
    return {
        "score": float(scores[best]), "explained": float(explained[best]), "amplitude": a,
        "scale": float(scale), "shift": float(shift), "matched": matched,
        "expected": int(len(strong)), "model": models[best], "rel": rel, "correlated": correlated,
    }


_FRACTIONS: dict[str, dict | None] = {}


def _fractions(formula: str) -> dict | None:
    if formula not in _FRACTIONS:
        from pymatgen.core import Composition

        try:
            comp = Composition(formula).fractional_composition
            _FRACTIONS[formula] = {e.symbol: float(v) for e, v in comp.items()}
        except Exception:  # noqa: BLE001
            _FRACTIONS[formula] = None
    return _FRACTIONS[formula]


def _close_composition(a: str, b: str, tolerance: float = VARIANT_AT_FRACTION) -> bool:
    fa, fb = _fractions(a), _fractions(b)
    if fa is None or fb is None or set(fa) != set(fb):
        return False
    return max(abs(fa[e] - fb[e]) for e in fa) <= tolerance


def group_rows(scored: list[tuple[Candidate, dict]], flags: bool = True) -> list[dict]:
    """One row per (formula, space group), best first; COD (experimental) represents a group.

    ``scored`` holds ``(candidate, score dict)``. Each row has ``key``, ``candidate``, ``best``,
    ``members`` and ``flags`` (``polymorph``, ``variant of X``, ``theoretical``).
    """
    groups: "OrderedDict[tuple, list]" = OrderedDict()
    for cand, result in sorted(scored, key=lambda item: -item[1]["score"]):
        groups.setdefault((cand.formula, cand.spacegroup), []).append((cand, result))
    rows = []
    for key, members in groups.items():
        # the user's own structure represents its group, then COD (experimental) over MP
        experimental = [m for m in members if m[0].kind == "lib"] or [m for m in members if m[0].kind == "cod"]
        cand, result = (experimental or members)[0]
        rows.append({"key": key, "candidate": cand, "best": result, "members": members, "flags": []})
    rows.sort(key=lambda row: -row["best"]["score"])
    if not flags:
        return rows
    sgs_by_formula: dict[str, set] = {}
    for row in rows:
        sgs_by_formula.setdefault(row["key"][0], set()).add(row["key"][1])
    for index, row in enumerate(rows):
        formula = row["key"][0]
        if len(sgs_by_formula[formula]) > 1:
            row["flags"].append("polymorph")
        for higher in rows[:index]:
            other = higher["key"][0]
            if other != formula and _close_composition(formula, other):
                row["flags"].append(f"variant of {other}")
                break
        if row["candidate"].theoretical:
            row["flags"].append("theoretical")
    return rows


def _sticks_for_display(cand: Candidate, result: dict, lam1: float, lo: float, hi: float) -> list:
    two_theta, _, d = cand.sticks
    rel = result.get("rel")
    if rel is None:
        return []
    pos, ok = _positions(d, result["scale"], result["shift"], lam1)
    keep = np.where(ok & (pos >= lo) & (pos <= hi) & (rel >= 0.01))[0]
    keep = keep[np.argsort(-rel[keep])][:MAX_STICKS]
    keep = keep[np.argsort(pos[keep])]
    return [[round(float(pos[i]), 3), round(float(result["amplitude"] * rel[i]), 2)] for i in keep]


def shift_at_limit(shift: float) -> bool:
    """Whether a fitted 2θ shift (``shift`` of a row, degrees) sits on the edge of the window the fit
    may use (+-``CONFIG.shift_max_deg``): the pattern may be displaced by more than the fit could follow."""
    return bool(abs(shift) >= CONFIG.shift_max_deg - CONFIG.shift_step_deg / 2)  # the outermost grid point


def _row_payload(rank: int, row: dict, lam1: float, lo: float, hi: float) -> dict:
    cand, result = row["candidate"], row["best"]
    sources = [m[0].source for m in row["members"]]
    return {
        "rank": rank,
        "formula": cand.formula,
        "spacegroup": cand.spacegroup,
        "source": cand.source,
        "source_kind": cand.kind,  # "cod", "mp" or "lib" (the user's reference library)
        "sources": sources[:20],
        "score": round(result["score"], 4),
        "explained": round(result["explained"], 4),
        "matched": result["matched"],
        "expected": result["expected"],
        "lattice_scale": round(result["scale"], 4),
        "shift": round(result["shift"], 3),
        "shift_at_limit": shift_at_limit(result["shift"]),
        "amplitude": round(result["amplitude"], 3),
        "flags": list(row["flags"]),
        "duplicates": len(row["members"]) - 1,
        "e_above_hull": cand.e_above_hull,
        "theoretical": bool(cand.theoretical),
        "stand_in_for": cand.stand_in_for,
        "sticks": _sticks_for_display(cand, result, lam1, lo, hi),
    }


def _unit_area(ctx: _Context, geom: dict | None) -> float:
    """Strict upper bound on sampled unit-amplitude model sum across all sticks."""
    if not geom or not geom.get("judgeable"):
        return 0.0
    sig = ctx.fwhm / 2.3548
    ka = 1.5 if ctx.lam2 else 1.0
    return float(geom["rel_all"].sum()) * ka * (math.sqrt(2.0 * math.pi) * sig / ctx.profile.step + 1.0)


def _score_rows(
    ctx: _Context,
    candidates,
    excluded_keys,
    flags: bool = True,
    *,
    geoms: dict[int, dict] | None = None,
    unit_areas: dict[int, float] | None = None,
    order_hint: dict[int, float] | None = None,
    named: set[str] | None = None,
) -> list[dict]:
    """Score every candidate against the current residual, grouped (:func:`group_rows`)."""
    return group_rows(
        _score_all(
            ctx, candidates, excluded_keys,
            geoms=geoms, unit_areas=unit_areas, order_hint=order_hint, named=named,
            use_bound_prune=not flags and ctx.profile.uniform_step is not None,
        ),
        flags,
    )


def _score_all(
    ctx: _Context,
    candidates,
    excluded_keys,
    *,
    geoms: dict[int, dict] | None = None,
    unit_areas: dict[int, float] | None = None,
    order_hint: dict[int, float] | None = None,
    named: set[str] | None = None,
    use_bound_prune: bool = False,
) -> list[tuple[Candidate, dict]]:
    active = [cand for cand in candidates if (cand.formula, cand.spacegroup) not in excluded_keys]
    if not active:
        return []
    if use_bound_prune and geoms is not None and unit_areas is not None and order_hint is not None:
        ordered = sorted(active, key=lambda c: -order_hint.get(id(c), 0.0))
        named_set = named or set()
        scored: list[tuple[Candidate, dict]] = []
        skipped: list[Candidate] = []
        best_eligible = -1.0
        for cand in ordered:
            cid = id(cand)
            geom = geoms.get(cid)
            if best_eligible > 0.0 and cand.formula not in named_set and geom and geom.get("judgeable"):
                bound = candidate_bound(
                    ctx.profile, *cand.sticks, wavelength_a=ctx.lam1,
                    excluded_ranges=ctx.profile.excluded, config=CONFIG, top_k=1, geom=geom,
                )
                k_max = bound.get("K")
                if k_max is not None and np.isfinite(k_max) and (k_max * unit_areas.get(cid, 0.0)) / ctx.total < best_eligible:
                    skipped.append(cand)
                    continue
            try:
                result = _score(ctx, cand, geom=geom)
            except Exception:  # noqa: BLE001
                logger.debug("Scoring %s failed", cand.source, exc_info=True)
                continue
            if result is not None:
                scored.append((cand, result))
                if result["model"] is not None and result["correlated"] >= MIN_CORRELATED and result["score"] > best_eligible:
                    best_eligible = result["score"]
        if best_eligible < 0.0 and skipped:
            for cand in skipped:
                try:
                    result = _score(ctx, cand, geom=geoms.get(id(cand)))
                except Exception:  # noqa: BLE001
                    continue
                if result is not None:
                    scored.append((cand, result))
        return scored

    def _one(cand: Candidate):
        try:
            result = _score(ctx, cand, geom=geoms.get(id(cand)) if geoms is not None else None)
        except Exception:  # noqa: BLE001
            logger.debug("Scoring %s failed", cand.source, exc_info=True)
            return None
        return (cand, result) if result is not None else None

    if len(active) >= 200:
        workers = min(effective_cpu_budget(), 8)
        if workers > 1:
            with ThreadPoolExecutor(max_workers=workers) as pool:
                return [item for item in pool.map(_one, active) if item is not None]
    scored = []
    for cand in active:
        item = _one(cand)
        if item is not None:
            scored.append(item)
    return scored


def rank(
    angles,
    intensities,
    candidates: list[Candidate],
    *,
    wavelength="Cu",
    wmin=None,
    wmax=None,
    excluded_ranges=None,
    max_rows: int = MAX_ROWS,
    background=None,
    named=(),
    must_elements: Sequence[str] | None = None,
    _geoms: dict[int, dict] | None = None,
    _unit_areas: dict[int, float] | None = None,
    _precomputed_step0: dict[int, tuple[Candidate, dict]] | None = None,
) -> dict:
    """Rank candidates and combine the best ones; see the module docstring.

    Returns ``{ranking, combination, fwhm, profile, background, unexplained, caveats}``
    (``unexplained``: significant peaks the combination leaves, :func:`residual_maxima`). ``profile`` is the
    net (background-removed) pattern, decimated, for an overlay of the sticks; ``background`` the
    curve that was removed (:func:`background_view`). ``background``: settings for
    ``prefilter.background_settings`` (``None``: the default method). ``named``: formulas the user
    entered (precursors); a doped entry of the same structure gives way to one of them
    (:func:`_named_instead`). ``must_elements``: when non-empty, keep only candidates whose
    formula contains every listed element (a named formula is kept anyway).
    """
    settings = background_settings(background)
    ctx, caveat = _context(angles, intensities, wavelength=wavelength, wmin=wmin, wmax=wmax,
                           excluded_ranges=excluded_ranges, background=settings)
    if ctx is None:
        return {"ranking": [], "combination": [], "fwhm": None, "profile": None,
                "background": {"settings": settings}, "caveats": [caveat]}
    profile, x, lam1, fwhm = ctx.profile, ctx.x, ctx.lam1, ctx.fwhm
    must_set = set(_normalize_elements(must_elements))
    named = {_reduced(f) for f in named}
    usable = [c for c in candidates if c.sticks is not None
              and (not must_set or c.kind == "lib" or c.formula in named or _has_must_elements(c.formula, must_set))]

    if _geoms is not None:
        geoms = _geoms
    else:
        geoms = {
            id(cand): prepare_candidate_geometry(
                ctx.profile, *cand.sticks, wavelength_a=lam1,
                excluded_ranges=ctx.profile.excluded, config=CONFIG,
            )
            for cand in usable
        }
    if _unit_areas is not None:
        unit_areas = _unit_areas
    else:
        unit_areas = {id(cand): _unit_area(ctx, geoms.get(id(cand))) for cand in usable}
    if _precomputed_step0 is not None:
        missing_cands = [cand for cand in usable if id(cand) not in _precomputed_step0]
        extra_scored = _score_all(ctx, missing_cands, set(), geoms=geoms) if missing_cands else []
        raw_scored = [_precomputed_step0[id(cand)] for cand in usable if id(cand) in _precomputed_step0] + extra_scored
    else:
        raw_scored = _score_all(ctx, usable, set(), geoms=geoms)
    order_hint = {id(cand): result["score"] for cand, result in raw_scored}
    rows = group_rows(raw_scored, flags=True)
    ranking = [_row_payload(i + 1, row, lam1, profile.lo, profile.hi) for i, row in enumerate(rows[:max_rows])]

    combination, picked, explained_total, lines, masks = [], set(), 0.0, [], []
    # a residual step may regroup to another member; report the ranking row's representative
    representative = {row["key"]: row["candidate"] for row in rows}
    stage_rows = rows
    for step in range(MAX_EXTRA_STEPS + 1):
        if step:
            stage_rows = _score_rows(
                _masked(ctx, np.concatenate(masks)), usable, picked, flags=False,
                geoms=geoms, unit_areas=unit_areas, order_hint=order_hint, named=named,
            )
        top = next((row for row in stage_rows if row["best"]["model"] is None
                    or (step and row["best"]["explained"] < STOP_GAIN)
                    or row["best"]["correlated"] >= MIN_CORRELATED), None)
        if top is None:
            break
        gain = top["best"]["explained"]
        if step and gain < STOP_GAIN:
            break
        if top["best"]["model"] is None:
            break
        instead = _named_instead(ctx, top, stage_rows, named)
        if instead is not top:
            picked.add(top["key"])  # the doped entry is the same phase: not a later pick
            top = instead
        if step:  # chosen on the masked residual; its gain and model are the whole residual's
            unmasked = _score(ctx, top["candidate"], geom=geoms.get(id(top["candidate"])))
            if unmasked is not None and unmasked["model"] is not None:
                top = {**top, "best": unmasked}
        gain = top["best"]["explained"]
        explained_total += gain
        cand = representative.get(top["key"], top["candidate"])
        combination.append({
            "step": step + 1, "formula": cand.formula, "spacegroup": cand.spacegroup,
            "source": cand.source, "gain": round(gain, 4), "explained_total": round(explained_total, 4),
            "weak": gain < WEAK_GAIN, "theoretical": bool(cand.theoretical),
            "flags": list(top["flags"]) + (["weak"] if gain < WEAK_GAIN else []),
        })
        picked.add(top["key"])
        lines.append(_line_positions(ctx, top["candidate"], top["best"]))
        masks.append(_line_positions(ctx, top["candidate"], top["best"], MASK_REL))
        _subtract(ctx, top["best"]["model"])
        if not residual_maxima(ctx, np.concatenate(lines)):
            break  # as an analyst stops searching again: no significant unexplained peak is left
    picked_sources = {c["source"] for c in combination}
    for row in ranking:
        if row["source"] in picked_sources:
            row["flags"].append("picked")
        weak = next((c["weak"] for c in combination if c["source"] == row["source"]), False)
        if weak:
            row["flags"].append("weak")
    mark_alternatives(ranking)

    return {
        "ranking": ranking,
        "combination": combination,
        "fwhm": round(fwhm, 3),
        "profile": _decimated(x, np.maximum(profile.net, 0.0)),
        "background": background_view(profile, settings),
        "unexplained": len(residual_maxima(ctx, np.concatenate(lines) if lines else ())),
        "caveats": [],
    }


def _fractional(formula: str) -> bool:
    """Whether a reduced formula has a non-integer amount (a doped or non-stoichiometric entry)."""
    from pymatgen.core import Composition

    try:
        return any(abs(v - round(v)) > 1e-3 for v in Composition(formula).values())
    except Exception:  # noqa: BLE001
        return False


def _doped_form(formula: str, spacegroup, base: str, base_spacegroup) -> bool:
    """``formula`` is a doped (fractional) entry of ``base``'s structure: same space group, a
    non-integer formula, and every element of ``base`` in it (Zn1.7Co0.3O2 of ZnO)."""
    fa, fb = _fractions(formula), _fractions(base)
    return (formula != base and spacegroup is not None and spacegroup == base_spacegroup
            and fa is not None and fb is not None and set(fb) <= set(fa)
            and _fractional(formula) and not _fractional(base))


def _named_instead(ctx: _Context, top: dict, stage_rows: list[dict], named: set) -> dict:
    """A pick that is a doped entry (:func:`_doped_form`) of a formula the user entered gives way to
    that formula's row when their strong lines coincide (:func:`same_peaks`) and it explains as much
    (less by under ``NAMED_SLACK``): peak matching cannot tell them apart, and the entered
    composition is the sample knowledge that decides."""
    formula, spacegroup = top["key"]
    if not named or formula in named:
        return top
    lo, hi = ctx.profile.lo, ctx.profile.hi
    mine = _sticks_for_display(top["candidate"], top["best"], ctx.lam1, lo, hi)
    for row in stage_rows:
        base, base_sg = row["key"]
        if (base in named and row["best"]["model"] is not None
                and row["best"]["explained"] >= max(STOP_GAIN, top["best"]["explained"] - NAMED_SLACK)
                and _doped_form(formula, spacegroup, base, base_sg)
                and same_peaks(mine, _sticks_for_display(row["candidate"], row["best"], ctx.lam1, lo, hi))):
            return row
    return top


def _strong_positions(sticks, config=CONFIG) -> np.ndarray:
    lines = np.asarray([line for line in sticks or [] if len(line) == 2], dtype=float).reshape(-1, 2)
    if not len(lines) or not lines[:, 1].max() > 0:
        return np.empty(0)
    strong = lines[lines[:, 1] >= config.strong_rel * lines[:, 1].max()]
    return strong[np.argsort(-strong[:, 1], kind="stable")][: config.max_strong, 0]


def same_peaks(a_sticks, b_sticks, config=CONFIG) -> bool:
    """Whether two rows' strong lines (at least ``strong_rel`` of their strongest, at most
    ``max_strong``, at their matched positions) coincide: every strong line of each lies within the
    observed-maximum window (2 * ``window_hw_deg``) of a strong line of the other."""
    a, b = _strong_positions(a_sticks, config), _strong_positions(b_sticks, config)
    if not len(a) or not len(b):
        return False
    tolerance = 2 * config.window_hw_deg
    return bool(np.all(np.min(np.abs(a[:, None] - b[None, :]), axis=1) <= tolerance)
                and np.all(np.min(np.abs(b[:, None] - a[None, :]), axis=1) <= tolerance))


def _related(a: dict, b: dict) -> bool:
    """Polymorphs (same formula), a "variant of" the other's formula, or a doped entry of the
    other's structure (:func:`_doped_form`)."""
    return (a["formula"] == b["formula"] or f"variant of {a['formula']}" in b["flags"]
            or f"variant of {b['formula']}" in a["flags"]
            or _doped_form(a["formula"], a.get("spacegroup"), b["formula"], b.get("spacegroup"))
            or _doped_form(b["formula"], b.get("spacegroup"), a["formula"], a.get("spacegroup")))


def mark_alternatives(rows: list[dict]) -> None:
    """``alternatives`` (sources) of each ranking row: related rows with the same strong peaks."""
    for row in rows:
        row["alternatives"] = []
    for a, b in itertools.combinations(rows, 2):
        if _related(a, b) and same_peaks(a["sticks"], b["sticks"]):
            a["alternatives"].append(b["source"])
            b["alternatives"].append(a["source"])


def background_view(profile, settings: dict) -> dict:
    """The removed background, decimated like ``profile``: ``two_theta``, ``observed`` (the
    smoothed pattern it was taken from), ``intensity`` (the curve) and the ``settings`` used."""
    stride = max(1, len(profile.angles) // 3000)
    return {
        "two_theta": [round(float(v), 4) for v in profile.angles[::stride]],
        "observed": [round(float(v), 2) for v in (profile.net + profile.background)[::stride]],
        "intensity": [round(float(v), 2) for v in profile.background[::stride]],
        "settings": settings,
    }


def _decimated(x, values) -> dict:
    stride = max(1, len(x) // 3000)
    return {"two_theta": [round(float(v), 4) for v in x[::stride]],
            "net": [round(float(v), 2) for v in values[::stride]]}


def _line_positions(ctx: _Context, cand: Candidate, result: dict, min_rel: float = 0.01) -> np.ndarray:
    """K-alpha1 and K-alpha2 positions of a scored candidate's displayed sticks (rel >= 0.01)."""
    keep = result["rel"] >= min_rel
    d = cand.sticks[2][keep]
    return np.concatenate([_positions(d, result["scale"], result["shift"], lam)[0]
                           for lam in (ctx.lam1, ctx.lam2) if lam])


def residual_maxima(ctx: _Context, lines=()) -> list[list[float]]:
    """``[2theta, height]`` of the observed peaks the accepted phases leave unexplained, the rule of a
    classical search-match (an observed peak with no line of an accepted phase within the matching
    tolerance). A peak is a local maximum of the net pattern before any subtraction (over the
    scoring window) whose height is above the ranking's noise floor (``ObservedProfile.floor``: 6
    sigma or 3 % of the strongest net peak) and significant by the unexplained-peak classification
    (``peak_significance``: 8 sigma and 2 %). It is unexplained when no line of ``lines`` (the
    accepted phases' line positions) lies within max(0.1°, model FWHM), the peak list's assignment
    rule (``peak_list.observed_peak_rows``), and the residual at its apex is still above that floor.
    Like the peak search of a commercial search-match it must also stand out of its surroundings:
    its prominence in the net pattern (height above the higher of the minima on either side within
    ``PROMINENCE_FWHM`` FWHM) passes the same significance (8 sigma and 2 %), so a noise bump or a
    shoulder on the tail of a strong peak is not a peak. ``height`` is the observed apex height. A
    misfit lobe on the flank of an explained peak is not a peak of the pattern and is never reported."""
    from dara.server.peak_significance import SIGNIFICANT_REL, SIGNIFICANT_SNR

    profile = ctx.profile
    floor = max(profile.floor, SIGNIFICANT_SNR * profile.sigma, SIGNIFICANT_REL * profile.net_max)
    net = ctx.observed if ctx.observed is not None else ctx.residual
    top = ctx.net_window if ctx.net_window is not None else profile.window_max
    rising = net > np.r_[-np.inf, net[:-1]]  # first sample of a flat top only
    index = np.flatnonzero((net >= top) & rising & (net > floor) & (ctx.residual > floor))
    if index.size:
        wlen = 2 * int(round(PROMINENCE_FWHM * ctx.fwhm / profile.step)) + 1
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")  # a zero prominence is an answer here, not a problem
            prominence = peak_prominences(net, index, wlen=wlen)[0]
        index = index[prominence >= max(SIGNIFICANT_SNR * profile.sigma, SIGNIFICANT_REL * profile.net_max)]
    lines = np.asarray(lines, dtype=float)
    if lines.size:
        tolerance = _line_tolerance(ctx.fwhm)
        index = [i for i in index if np.min(np.abs(lines - ctx.x[i])) > tolerance]
    return [[round(float(ctx.x[i]), 3), round(float(net[i]), 2)] for i in index]


def _line_tolerance(fwhm: float) -> float:
    """How far from an accepted phase's line an observed peak is still explained by it: max(0.1°, model FWHM)."""
    from dara.export.peak_list import ASSIGN_TOLERANCE_DEG

    return max(ASSIGN_TOLERANCE_DEG, fwhm)


def residual_step(angles, intensities, candidates, selected, *, wavelength="Cu", wmin=None, wmax=None,
                  excluded_ranges=None, max_rows: int = MAX_ROWS, background=None, exclude=()) -> dict:
    """One more step of the greedy combination (:func:`rank`) for any selection.

    The models of the ``selected`` sources are subtracted from the net pattern as the combination
    subtracts its picks, in an order fixed by the set (:func:`_after_selection`). Returns ``explained`` (share of the net intensity the
    selection explains together), ``steps`` (``source``, ``gain`` of each), ``profile`` (the
    residual, decimated like the ranking's), ``unexplained_peaks`` (:func:`residual_maxima`) and
    ``next``: ranking rows scored against the residual without the selection's (formula, space
    group) groups and those of the ``exclude`` sources (the selection's alternatives: the same peaks,
    so no next match). Raises ``KeyError(source)`` for a source that is not a scored candidate.
    """
    settings = background_settings(background)
    ctx, by_source, steps, lines, caveat, drawn = _after_selection(
        angles, intensities, candidates, selected, wavelength=wavelength, wmin=wmin, wmax=wmax,
        excluded_ranges=excluded_ranges, background=settings)
    if ctx is None:
        return {"explained": None, "steps": [], "profile": None, "unexplained_peaks": [], "next": [],
                "background": {"settings": settings}, "caveats": [caveat]}
    keys = {(by_source[s].formula, by_source[s].spacegroup) for s in [*selected, *exclude] if s in by_source}
    scored = _score_all(ctx, list(by_source.values()), keys)
    rows = group_rows(scored)
    lo, hi = ctx.profile.lo, ctx.profile.hi

    def kept(result):  # without the model curve
        return {k: v for k, v in result.items() if k != "model"}

    return {
        # the candidates fitted to this residual and the selection's drawn fits, without their model
        # curves (not JSON): the router keeps it so a peak lookup on the same selection is not scored again
        "_scored": {"selected": tuple(selected), "count": len(by_source), "keys": keys, "lo": lo, "hi": hi,
                    "lam1": ctx.lam1, "fwhm": ctx.fwhm,
                    "pairs": [(c, kept(r)) for c, r in scored], "drawn": [(c, kept(r)) for c, r in drawn]},
        "explained": round(1.0 - float(ctx.residual.sum()) / ctx.total, 4),
        "steps": steps,
        "profile": _decimated(ctx.x, ctx.residual),
        "background": background_view(ctx.profile, settings),
        # [2theta, height, d]: d of K-alpha1 for the peak list
        "unexplained_peaks": [[t, h, round(_d_spacing(t, ctx.lam1), 4)]
                              for t, h in residual_maxima(ctx, np.concatenate(lines) if lines else ())],
        "next": [_row_payload(i + 1, row, ctx.lam1, lo, hi) for i, row in enumerate(rows[:max_rows])],
        "caveats": [],
    }


def _d_spacing(two_theta: float, lam: float) -> float:
    return lam / (2.0 * math.sin(math.radians(two_theta / 2.0)))


def _after_selection(angles, intensities, candidates, selected, *, wavelength, wmin, wmax, excluded_ranges,
                     background):
    """``(ctx, by_source, steps, lines, caveat, drawn)``: the scoring context with the ``selected`` sources'
    models subtracted (as the combination subtracts its picks); ``ctx`` is ``None`` with a caveat
    when the pattern cannot be ranked. Raises ``KeyError(source)`` for an unknown source.
    ``lines``: the subtracted phases' line positions (:func:`_line_positions`); ``drawn``:
    ``(candidate, score)`` of each selected phase fitted to the whole net pattern, as its ranking row
    (the positions its sticks are drawn at).

    The subtraction order is fixed by the sources, not by the order they were ticked: the one
    that explains most of the whole pattern first (the combination's order), ties by source id.
    So the residual, its unexplained peaks and each step's gain depend on the set alone; ``steps``
    are returned in the order of ``selected``."""
    by_source = {c.source: c for c in candidates if c.sticks is not None}
    for source in selected:
        if source not in by_source:
            raise KeyError(source)
    ctx, caveat = _context(angles, intensities, wavelength=wavelength, wmin=wmin, wmax=wmax,
                           excluded_ranges=excluded_ranges, background=background)
    steps, lines = {}, []
    if ctx is None:
        return None, by_source, [], lines, caveat, []
    first = {source: _score(ctx, by_source[source]) for source in dict.fromkeys(selected)}
    drawn = [(by_source[s], first[s]) for s in first if first[s] is not None and first[s]["model"] is not None]
    order = sorted(first, key=lambda s: (-(first[s]["score"] if first[s] else -1.0), s))
    for index, source in enumerate(order):
        result = first[source] if index == 0 else _score(ctx, by_source[source])
        model = None if result is None else result["model"]
        steps[source] = {"source": source, "gain": 0.0 if model is None else round(result["explained"], 4)}
        if model is not None:
            lines.append(_line_positions(ctx, by_source[source], result))
            _subtract(ctx, model)
    return ctx, by_source, [steps[source] for source in selected], lines, None, drawn


PEAK_CANDIDATES = 6


def peak_candidates(angles, intensities, candidates, selected, two_theta: float, *, wavelength="Cu", wmin=None,
                    wmax=None, excluded_ranges=None, background=None, exclude=(), limit: int = PEAK_CANDIDATES,
                    scored=None) -> dict:
    """Candidates of the pool with a strong line at one unexplained peak: the d-spacing lookup of a
    classical search-match (phases with a strong line at a given d), restricted to this pool.

    After the ``selected`` models are subtracted (:func:`residual_step`), each candidate is fitted to
    the residual as the ranking fits it; it qualifies when one of its strong lines (``strong_rel``
    of its strongest in range) lies, at the fitted lattice scale and shift, within ``window_hw_deg``
    of ``two_theta`` (K-alpha1). The selection's (formula, space group) groups and those of the
    ``exclude`` sources (their alternatives) are left out. Rows are grouped as the ranking groups
    them and ordered by what they explain of the residual, then by the line's relative intensity;
    each row is a ranking row plus ``line`` ``{two_theta, d, rel}``. Returns ``{two_theta, d,
    candidates, total, explained_by, caveats}`` (``total``: rows before the ``limit``;
    ``explained_by``: the selected phases' lines at this 2θ, :func:`_explained_by`). ``scored``: the
    ``_scored`` of :func:`residual_step` for the same ``selected`` and as many candidates (nothing
    is scored again).
    """
    lam1, lam2 = wavelength_lines(wavelength)
    head = {"two_theta": round(float(two_theta), 3), "d": round(_d_spacing(float(two_theta), lam1), 4)}
    by_source = {c.source: c for c in candidates if c.sticks is not None}
    keys = {(by_source[s].formula, by_source[s].spacegroup) for s in [*selected, *exclude] if s in by_source}
    hw = CONFIG.window_hw_deg
    # the order is fixed by the set; the count tells a scoring made before a structure was added, the
    # keys one that left out more groups than this lookup does
    if (scored is not None and sorted(scored["selected"]) == sorted(selected)
            and scored.get("count") == len(by_source) and scored["keys"] <= keys):
        lo, hi, pairs, drawn, fwhm = scored["lo"], scored["hi"], scored["pairs"], scored["drawn"], scored["fwhm"]
    else:
        ctx, by_source, _, _, caveat, drawn = _after_selection(
            angles, intensities, candidates, selected, wavelength=wavelength, wmin=wmin, wmax=wmax,
            excluded_ranges=excluded_ranges, background=background_settings(background))
        if ctx is None:
            return {**head, "candidates": [], "total": 0, "explained_by": [], "caveats": [caveat]}
        lo, hi, fwhm = ctx.profile.lo, ctx.profile.hi, ctx.fwhm
        s_lo, s_hi = CONFIG.scale_range
        near = []
        for cand in by_source.values():
            tt, weight, d = cand.sticks
            inside = (tt > lo + CONFIG.edge_margin_deg) & (tt < hi - CONFIG.edge_margin_deg)
            if (cand.formula, cand.spacegroup) in keys or not inside.any():
                continue
            # cheap test first: can a strong line reach the peak anywhere on the lattice grid?
            reach = (_positions(d, s_hi, -CONFIG.shift_max_deg, lam1)[0] <= two_theta + hw) & (
                _positions(d, s_lo, CONFIG.shift_max_deg, lam1)[0] >= two_theta - hw)
            if (reach & (weight / weight[inside].max() >= CONFIG.strong_rel)).any():
                near.append(cand)
        pairs = _score_all(ctx, near, keys)
    found = []
    for cand, result in pairs:
        if (cand.formula, cand.spacegroup) in keys or result.get("rel") is None:
            continue
        d = cand.sticks[2]
        pos, ok = _positions(d, result["scale"], result["shift"], lam1)
        hit = np.flatnonzero(ok & (result["rel"] >= CONFIG.strong_rel) & (np.abs(pos - two_theta) <= hw))
        if not len(hit):
            continue
        i = hit[np.argmax(result["rel"][hit])]
        line = {"two_theta": round(float(pos[i]), 3), "d": round(float(d[i] * result["scale"]), 4),
                "rel": round(float(result["rel"][i]), 3)}
        found.append((cand, {**result, "line": line}))
    rows = group_rows(found, flags=False)
    rows.sort(key=lambda row: (-row["best"]["score"], -row["best"]["line"]["rel"]))
    payload = [{**_row_payload(i + 1, row, lam1, lo, hi), "line": row["best"]["line"]}
               for i, row in enumerate(rows[:limit])]
    return {**head, "candidates": payload, "total": len(rows),
            "explained_by": _explained_by(drawn, float(two_theta), lam1, lam2, _line_tolerance(fwhm), hi), "caveats": []}


EXPLAINED_BY = 3


def _explained_by(drawn, two_theta: float, lam1: float, lam2: float | None, tolerance: float, hi: float) -> list[dict]:
    """``{source, formula, hkl, two_theta, intensity}`` of the selected phases' lines at a peak at
    ``two_theta``, at the positions their sticks are drawn at (``drawn`` of :func:`_after_selection`):
    lines of at least 1 % whose K-alpha1 or K-alpha2 position lies within ``tolerance``, the rule of
    :func:`residual_maxima`. The highest line first (the phase that puts most intensity there), at
    most ``EXPLAINED_BY``. ``two_theta`` is the line's K-alpha1 position, ``intensity`` relative to
    its phase's strongest line in range (0-100), ``hkl`` ``None`` when the structure cannot be read."""
    found = []
    for cand, result in drawn:
        tt, _, d = cand.sticks
        pos, near = _positions(d, result["scale"], result["shift"], lam1)
        near = near & (np.abs(pos - two_theta) <= tolerance)
        if lam2:
            pos2, ok2 = _positions(d, result["scale"], result["shift"], lam2)
            near |= ok2 & (np.abs(pos2 - two_theta) <= tolerance)
        for i in np.flatnonzero(near & (result["rel"] >= 0.01)):
            found.append((result["amplitude"] * result["rel"][i], cand, tt[i], pos[i], result["rel"][i]))
    found.sort(key=lambda item: -item[0])
    return [{"source": cand.source, "formula": cand.formula,
             "hkl": _hkl_at(cand.path, lam1, min(179.0, hi + 5.0), float(unshifted)),
             "two_theta": round(float(fitted), 3), "intensity": min(100.0, round(100.0 * float(rel), 1))}
            for _, cand, unshifted, fitted, rel in found[:EXPLAINED_BY]]


def _hkl_at(path, lam1: float, two_theta_max: float, two_theta: float) -> list[int] | None:
    """hkl of the strongest calculated reflection within the stick merge window of a stick's
    unshifted position ``two_theta``; ``None`` without a readable structure or a reflection there."""
    lines = _calculated_lines(path, lam1, two_theta_max)
    if lines is None:
        return None
    positions, intensity, hkl = lines
    near = np.flatnonzero(np.abs(positions - two_theta) <= CONFIG.merge_deg)
    return list(hkl[near[np.argmax(intensity[near])]]) if len(near) else None


@lru_cache(maxsize=64)
def _calculated_lines(path: Path, lam1: float, two_theta_max: float):
    """``(two_theta, intensity, hkl)`` of a CIF's reflections as an identification lists them
    (``identification.identify``), at the unshifted positions; ``None`` when it cannot be read."""
    from dara.cif import Cif
    from dara.identification import REFLECTION_MERGE_DEG
    from dara.rir import reflection_lines

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            lines = reflection_lines(Cif.from_file(path).to_structure(), lam1, two_theta_max=two_theta_max,
                                     merge_deg=REFLECTION_MERGE_DEG)
    except Exception:  # noqa: BLE001 - the line is reported without its hkl
        logger.debug("Reflections of %s unavailable", path, exc_info=True)
        return None
    return lines["two_theta"], lines["intensity"], lines["hkl"]


@lru_cache(maxsize=4096)
def _unphysical_density(path: Path) -> bool:
    """Whether the CIF's computed density is outside the range the phase search accepts."""
    from pymatgen.core import Structure

    from dara.structure_quality import _DENSITY_RANGE

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            density = float(Structure.from_file(path).density)
    except Exception:  # noqa: BLE001 - unreadable here: the refinement reports it
        return False
    return not _DENSITY_RANGE[0] <= density <= _DENSITY_RANGE[1]


def quick_ranking(
    angles,
    intensities,
    *,
    elements,
    precursors=(),
    wavelength="Cu",
    wmin=None,
    wmax=None,
    excluded_ranges=None,
    e_hull_cutoff: float = 0.05,
    use_cod: bool = True,
    use_mp: bool = True,
    mp_limit: int = 100,
    include_theoretical: bool = False,
    progress=None,
    should_stop=None,
    extra_candidates=(),
    background=None,
    must_elements: Sequence[str] | None = None,
    must_auto: bool = False,
) -> dict:
    """Pool (missing CIFs downloaded) + ranking in the response shape of ``/api/quick-ranking``.

    ``progress(phase, done, total)`` as in :func:`build_pool`, then ``"ranking"``. Raises
    ``structure_library.Cancelled`` when ``should_stop()`` turns true before the ranking.
    ``must_auto``: with ``must_elements`` the pattern is always ranked a second time without the
    filter. That pass is the result when it leaves fewer unexplained peaks or explains at least
    ``STOP_GAIN`` more of the pattern; otherwise the filtered pass is. Without ``must_auto`` the
    filter is hard (one pass). ``must_elements`` of the result is the filter really applied;
    ``must_relaxed`` tells that it was dropped. ``ValueError`` for a required element that is no
    element symbol.
    """
    from dara.structure_library import Cancelled

    started = time.perf_counter()
    lam1, _ = wavelength_lines(wavelength)
    two_theta_range = stick_range(angles, wmin, wmax)
    stopped = should_stop or (lambda: False)
    if stopped():
        raise Cancelled()
    settings = background_settings(background)
    ctx, caveat = _context(angles, intensities, wavelength=wavelength, wmin=wmin, wmax=wmax,
                           excluded_ranges=excluded_ranges, background=settings)
    if ctx is None:  # a too short or flat pattern: nothing is listed, downloaded or simulated
        return {"status": "done", "pool": Pool().summary(), "ranking": [], "combination": [], "fwhm": None,
                "profile": None, "background": {"settings": settings},
                "elapsed_s": round(time.perf_counter() - started, 3), "pool_s": 0.0, "caveats": [caveat],
                "unranked": [], "_candidates": []}
    def _rank_with_density_retry(pool_obj, base_candidates, active_must, *, geoms=None, unit_areas=None, step0=None):
        candidates = list(base_candidates)
        for _ in range(4):
            res = rank(
                angles, intensities, candidates, wavelength=wavelength, wmin=wmin, wmax=wmax,
                excluded_ranges=excluded_ranges, background=background, named=precursors,
                must_elements=active_must, _geoms=geoms, _unit_areas=unit_areas, _precomputed_step0=step0,
            )
            # a suggested structure with an impossible density makes the refinement of the whole
            # selection fail: drop it and rank again
            picks = {step["source"] for step in res["combination"]}  # only these: a CIF read each
            bad = {c.source for c in candidates
                   if c.source in picks and c.path is not None and _unphysical_density(c.path)}
            if not bad:
                break
            candidates = [c for c in candidates if c.source not in bad]
            pool_obj.caveats.append(
                f"{len(bad)} structure{'s' if len(bad) != 1 else ''} with an unphysical density "
                f"({', '.join(sorted(bad))}) left out of the ranking."
            )
        return candidates, res

    def run(must):
        """Pool and ranking with the ``must`` filter: ``(pool, candidates, result, pool seconds)``."""
        begun = time.perf_counter()
        pool = build_pool(
            elements, precursors, lam1, two_theta_range, e_hull_cutoff=e_hull_cutoff,
            use_cod=use_cod, use_mp=use_mp, mp_limit=mp_limit, include_theoretical=include_theoretical,
            fetch=True, should_stop=should_stop, progress=progress, extra=list(extra_candidates),
            must_elements=must,
        )
        if stopped():
            raise Cancelled()
        if progress is not None:
            progress("ranking", 0, 0)
        pool_s = time.perf_counter() - begun
        candidates, result = _rank_with_density_retry(pool, pool.candidates, must)
        return pool, candidates, result, pool_s

    must = _normalize_elements(must_elements)
    if must:  # the pass without the filter still lists the required elements
        elements = sorted({*_normalize_elements(elements), *must})
    relaxed = False
    if must_auto and must:
        # Single-pass build & step-0 scoring: evaluate both must-filtered and free passes in memory.
        begun = time.perf_counter()
        pool = build_pool(
            elements, precursors, lam1, two_theta_range, e_hull_cutoff=e_hull_cutoff,
            use_cod=use_cod, use_mp=use_mp, mp_limit=mp_limit, include_theoretical=include_theoretical,
            fetch=True, should_stop=should_stop, progress=progress, extra=list(extra_candidates),
            must_elements=[],
        )
        if stopped():
            raise Cancelled()
        if progress is not None:
            progress("ranking", 0, 0)
        pool_s = time.perf_counter() - begun
        all_usable = [c for c in pool.candidates if c.sticks is not None]
        geoms = {
            id(cand): prepare_candidate_geometry(
                ctx.profile, *cand.sticks, wavelength_a=lam1,
                excluded_ranges=ctx.profile.excluded, config=CONFIG,
            )
            for cand in all_usable
        }
        unit_areas = {id(cand): _unit_area(ctx, geoms.get(id(cand))) for cand in all_usable}
        step0 = {
            id(cand): (cand, res)
            for cand, res in _score_all(ctx, all_usable, set(), geoms=geoms)
        }
        must_set = set(must)
        named_set = {_reduced(f) for f in precursors}
        must_base = [
            c for c in pool.candidates
            if c.kind == "lib" or c.formula in named_set or _has_must_elements(c.formula, must_set)
        ]
        must_cands, must_result = _rank_with_density_retry(
            pool, must_base, must, geoms=geoms, unit_areas=unit_areas, step0=step0,
        )
        free_cands, free_result = _rank_with_density_retry(
            pool, pool.candidates, [], geoms=geoms, unit_areas=unit_areas, step0=step0,
        )

        def total(r):
            return r["combination"][-1]["explained_total"] if r["combination"] else 0.0

        if (free_result.get("unexplained", 0) < must_result.get("unexplained", 0)
                or total(free_result) >= total(must_result) + STOP_GAIN):
            relaxed = True
            candidates, result = free_cands, free_result
        else:
            candidates, result = must_cands, must_result
        pool_summary = pool.summary() if relaxed else {**pool.summary(), "candidates": len(candidates)}
    else:
        pool, candidates, result, pool_s = run(must)
        pool_summary = pool.summary()
    if relaxed:
        # the UI finds this caveat by its start, "Required elements off": keep it
        pool.caveats.append(
            f"Required elements off: phases without all of {', '.join(must)} explain more of the pattern.")
    return {
        "status": "done",
        "pool": pool_summary,
        "ranking": result["ranking"],
        "combination": result["combination"],
        "fwhm": result["fwhm"],
        "profile": result["profile"],
        "background": result["background"],
        "elapsed_s": round(time.perf_counter() - started, 3),
        "pool_s": round(pool_s, 3),
        "caveats": list(dict.fromkeys(pool.caveats + result["caveats"])),  # a retried download says it once
        "unranked": pool.unranked,  # compounds without a usable structure, listed under the ranking
        "must_elements": [] if relaxed else must,
        "must_relaxed": relaxed,
        "_candidates": candidates,  # the ranked pool, kept by the router for residual steps; not JSON
    }


# --------------------------------------------------------------------------- #
# candidate cap for the Rietveld phase search
# --------------------------------------------------------------------------- #
#: (formula, space group) rows of the ranking whose structures the phase search refines.
#: On the 40-sample benchmark (scripts/check_quick_rank.py --mp, 95 truth phases) a truth phase
#: ranked at most 26th, and at most 14th when it is not a listed precursor (those are kept anyway).
#: That ranking left computed-only (theoretical) Materials Project structures out, and so does the cap.
SEARCH_KEEP_ROWS = 30


def _stem_key(stem: str) -> tuple[str, str]:
    """(reduced formula, space group) of a reference file stem ``Fe2O3_167_(cod_1)-0``."""
    parts = stem.split("_")
    return _reduced(parts[0]), parts[1] if len(parts) > 1 else ""


def search_candidate_cap(
    angles,
    intensities,
    sticks: dict[str, tuple],
    stems,
    *,
    keep_rows: int = SEARCH_KEEP_ROWS,
    max_per_row: int = 2,
    protected=(),
    computed_only=(),
    wavelength="Cu",
    wmin=None,
    wmax=None,
    excluded_ranges=None,
) -> tuple[set[str], dict]:
    """Stems the phase search can skip: structures outside the ``keep_rows`` best ranking rows.

    Rows are (formula, space group) groups ranked by their best quick-ranking score against the
    measured pattern. For larger pools (>15 scored stems with a clear top match >= 0.15), zero-match
    decoys (score < 0.015), heavy non-matching structures (score < 0.04 and >= 150 merged peaks),
    and redundant structures beyond ``max_per_row`` in the same (formula, SG) row are also skipped.
    Protected stems, stems without simulated sticks and stems that cannot be scored are always kept.
    ``computed_only`` stems (theoretical Materials Project structures) are neither ranked nor kept
    unless protected: their low-symmetry cells made single fits take minutes, and no benchmark truth
    phase needs one. Returns ``(dropped_stems, report)``.
    """
    stems = list(stems)
    report = {"keep_rows": keep_rows, "before": len(stems), "after": len(stems), "dropped": 0, "rows": 0}
    ctx, caveat = _context(angles, intensities, wavelength=wavelength, wmin=wmin, wmax=wmax,
                           excluded_ranges=excluded_ranges)
    if ctx is None:
        report["reason_not_applied"] = caveat
        return set(), report
    protected = set(protected)
    computed = {stem for stem in stems if stem in set(computed_only) and stem not in protected}
    best: dict[tuple, float] = {}
    scored: dict[str, tuple[tuple, float, int]] = {}
    raw_scored: list[tuple[Candidate, dict]] = []
    geoms: dict[int, dict] = {}
    stem_key: dict[str, tuple] = {}
    for stem in stems:
        if stem in computed:
            continue
        raw = sticks.get(stem)
        if raw is None:
            continue
        two_theta, intensity, d = (np.asarray(v, float) for v in raw)
        ok = np.isfinite(two_theta) & np.isfinite(intensity) & np.isfinite(d) & (d > 0) & (intensity > 0)
        if not ok.any():
            continue
        merged = _merge_reflections(two_theta[ok], intensity[ok], d[ok], CONFIG.merge_deg)
        key = _stem_key(stem)
        geom = prepare_candidate_geometry(
            ctx.profile, *merged, wavelength_a=ctx.lam1,
            excluded_ranges=ctx.profile.excluded, config=CONFIG,
        )
        cand = Candidate(
            source=stem,
            formula=key[0],
            spacegroup=int(key[1]) if key[1].isdigit() else None,
            path=Path(stem),
            sticks=merged,
        )
        try:
            result = _score(ctx, cand, geom=geom)
        except Exception:  # noqa: BLE001 - an unscored structure is kept
            continue
        if result is None:
            continue
        score = float(result["score"])
        scored[stem] = (key, score, int(len(merged[0])))
        raw_scored.append((cand, result))
        geoms[id(cand)] = geom
        stem_key[stem] = key
        best[key] = max(best.get(key, float("-inf")), score)
    rows = sorted(best, key=lambda key: -best[key])
    top_rows = set(rows[:keep_rows])
    residual_kept_rows: set[tuple] = set()
    top_score = max(best.values(), default=0.0)
    RESIDUAL_PROTECT_STEPS = 4
    RESIDUAL_PROTECT_PER_STEP = 3
    if len(scored) > 15 and top_score >= 0.15:
        picked_keys: set[tuple] = set()
        lines: list[np.ndarray] = []
        masks: list[np.ndarray] = []
        step0 = sorted(
            (
                (cand, res)
                for cand, res in raw_scored
                if res["model"] is not None and res["correlated"] >= MIN_CORRELATED
            ),
            key=lambda item: -item[1]["score"],
        )
        if step0:
            first_c, first_r = step0[0]
            picked_keys.add(stem_key[first_c.source])
            lines.append(_line_positions(ctx, first_c, first_r))
            masks.append(_line_positions(ctx, first_c, first_r, MASK_REL))
            _subtract(ctx, first_r["model"])
            for _ in range(RESIDUAL_PROTECT_STEPS - 1):
                if not residual_maxima(ctx, np.concatenate(lines)):
                    break
                remaining = [cand for cand, _ in raw_scored if stem_key[cand.source] not in picked_keys]
                if not remaining:
                    break
                masked_ctx = _masked(ctx, np.concatenate(masks))
                res_scored = _score_all(masked_ctx, remaining, set(), geoms=geoms)
                by_row: dict[tuple, tuple[float, Candidate, dict]] = {}
                for cand, res in res_scored:
                    rkey = stem_key[cand.source]
                    if rkey in picked_keys:
                        continue
                    prev = by_row.get(rkey)
                    if prev is None or res["score"] > prev[0]:
                        by_row[rkey] = (float(res["score"]), cand, res)
                eligible = [
                    (sc, cand, res, rkey)
                    for rkey, (sc, cand, res) in by_row.items()
                    if res["model"] is not None
                    and res["correlated"] >= MIN_CORRELATED
                    and res["explained"] >= STOP_GAIN
                    and sc >= 0.05
                ]
                if not eligible:
                    break
                eligible.sort(key=lambda item: -item[0])
                for _, _, _, rkey in eligible[:RESIDUAL_PROTECT_PER_STEP]:
                    residual_kept_rows.add(rkey)
                _, top_c, _, top_key = eligible[0]
                unmasked = _score(ctx, top_c, geom=geoms.get(id(top_c)))
                if unmasked is None or unmasked["model"] is None:
                    break
                picked_keys.add(top_key)
                lines.append(_line_positions(ctx, top_c, unmasked))
                masks.append(_line_positions(ctx, top_c, unmasked, MASK_REL))
                _subtract(ctx, unmasked["model"])
    kept_rows = top_rows | residual_kept_rows
    dropped = {stem for stem, (key, _, _) in scored.items() if key not in kept_rows and stem not in protected}
    zero_match_dropped = 0
    per_row_dropped = 0
    if len(scored) > 15 and top_score >= 0.15:
        by_row_keep: dict[tuple, list[tuple[float, str]]] = {}
        for stem, (key, score, n_peaks) in scored.items():
            if stem in dropped or stem in protected:
                continue
            if key not in residual_kept_rows and (score < 0.015 or (score < 0.04 and n_peaks >= 150)):
                dropped.add(stem)
                zero_match_dropped += 1
                continue
            by_row_keep.setdefault(key, []).append((score, stem))
        if max_per_row > 0:
            for entries in by_row_keep.values():
                if len(entries) <= max_per_row:
                    continue
                entries.sort(key=lambda item: -item[0])
                for _, stem in entries[max_per_row:]:
                    dropped.add(stem)
                    per_row_dropped += 1
    dropped |= computed
    report.update({
        "after": len(stems) - len(dropped),
        "dropped": len(dropped),
        "rows": len(rows),
        "computed_only_dropped": len(computed),
        "zero_match_dropped": zero_match_dropped,
        "per_row_dropped": per_row_dropped,
        "residual_kept_rows": len(residual_kept_rows - top_rows),
    })
    return dropped, report


# --------------------------------------------------------------------------- #
# reference ids -> CIFs ("Refine selected")
# --------------------------------------------------------------------------- #
def reference_path(ref: str) -> Path:
    """Cached CIF of ``cod:<id>`` / ``mp:<material id>``, or the reference-library CIF of
    ``lib:<id>``; ``KeyError(ref)`` when malformed or not available."""
    import re

    from dara.structure_db import cod_cache_dir, is_valid_cif_file, mp_cache_dir

    match = re.fullmatch(r"(cod):(\d{5,9})|(mp):((?:mp|mvc)-\d+)|lib:([0-9a-f]{32})", ref)
    if not match:
        raise KeyError(ref)
    if match.group(5):
        from dara.server.reference_library_router import library_directory

        path = library_directory() / f"{match.group(5)}.cif"
    else:
        path = cod_cache_dir() / f"{match.group(2)}.cif" if match.group(1) else mp_cache_dir() / f"{match.group(4)}.cif"
    if not is_valid_cif_file(path):
        raise KeyError(ref)
    return path


def reference_cifs(ids) -> list:
    """Cached CIFs for ``cod:<id>`` / ``mp:<material id>`` in the order given.

    Each CIF is named like a search candidate (``Fe2O3_167_(cod_1234)``) so the result keeps
    its provenance. Raises ``KeyError(id)`` for a malformed id or a structure not cached.
    """
    from dara.cif import Cif
    from dara.structure_db import mp_cache_rows

    cifs = []
    for ref in dict.fromkeys(str(ref).strip() for ref in ids):
        path = reference_path(ref)
        code = path.stem
        tag = f"{ref.split(':', 1)[0]}_{code}"
        cif = Cif.from_file(path)
        structure = cif.to_structure()
        row = mp_cache_rows().get(code) if tag.startswith("mp_") else None
        number = row.get("spacegroup") if row else None
        if number is None:
            try:
                number = structure.get_space_group_info(symprec=0.1)[1]
            except Exception:  # noqa: BLE001
                number = "unknown"
        cif.filename = f"{structure.composition.reduced_formula}_{number}_({tag})"
        cifs.append(cif)
    return cifs


# --------------------------------------------------------------------------- #
# direct phase lookup & single-candidate loader (outside the search-match pool)
# --------------------------------------------------------------------------- #
_COD_ID_INDEX_CACHE: tuple[int | None, dict[str, tuple[str, int | None, float | None]]] = (None, {})


def _cod_entry_by_id(code: str) -> tuple[str, int | None, float | None] | None:
    """``(formula, spacegroup, e_above_hull)`` for one COD id from the local catalog."""
    global _COD_ID_INDEX_CACHE
    from dara.structure_db import shared_cod_database

    try:
        info = shared_cod_database().preparsed_info
    except Exception:  # noqa: BLE001
        return None
    cache_id, table = _COD_ID_INDEX_CACHE
    if cache_id != id(info):
        table = {}
        for rows in info.values():
            for formula, cid, sg, e_hull in rows:
                sid = str(cid)
                if sid not in table:
                    table[sid] = (formula, int(sg) if sg is not None else None, e_hull)
        _COD_ID_INDEX_CACHE = (id(info), table)
    return table.get(str(code))


def _cif_formula_and_sg(path: Path) -> tuple[str, int | None]:
    from dara.cif import Cif

    structure = Cif.from_file(path).to_structure()
    formula = structure.composition.reduced_formula
    try:
        sg = int(structure.get_space_group_info(symprec=0.1)[1])
    except Exception:  # noqa: BLE001
        sg = None
    return formula, sg


def _sg_symbol(number: int | None) -> str | None:
    if number is None:
        return None
    try:
        from dara.plot import spacegroup_symbol

        return spacegroup_symbol(int(number))
    except Exception:  # noqa: BLE001
        return None


def load_candidate(
    source: str, lam1: float, stick_range: tuple[float, float]
) -> Candidate | None:
    """Load one locally cached structure (``cod:<id>``, ``mp:<id>``, ``lib:<id>``) as a
    scored-ready :class:`Candidate`, or ``None`` if unavailable/unreadable."""
    from dara.structure_db import mp_cache_rows

    ref = str(source or "").strip()
    try:
        path = reference_path(ref)
    except KeyError:
        return None
    sticks = _usable_sticks(simulate_sticks(ref, path, float(lam1), stick_range))
    if sticks is None:
        return None

    kind, ident = ref.split(":", 1)
    formula: str | None = None
    sg: int | None = None
    e_hull: float | None = None
    theoretical = False

    if kind == "mp":
        row = mp_cache_rows().get(ident)
        if row:
            formula = row.get("formula")
            sg = int(row["spacegroup"]) if row.get("spacegroup") is not None else None
            e_hull = row.get("e_above_hull")
            theoretical = bool(row.get("theoretical"))
    elif kind == "cod":
        entry = _cod_entry_by_id(ident)
        if entry is not None:
            formula, sg, e_hull = entry
        theoretical = _cod_theoretical(path)

    if not formula:
        try:
            formula, parsed_sg = _cif_formula_and_sg(path)
            if sg is None:
                sg = parsed_sg
        except Exception:  # noqa: BLE001
            formula = ident

    return Candidate(
        source=ref,
        formula=_reduced(formula),
        spacegroup=sg,
        path=path,
        e_above_hull=e_hull,
        theoretical=theoretical,
        sticks=sticks,
    )


def _cached_cif_stems(folder: Path) -> set[str]:
    try:
        if not folder.is_dir():
            return set()
        return {name[:-4] for name in os.listdir(folder) if name.endswith(".cif")}
    except OSError:
        return set()


def _parse_query_reduced_formula(query: str) -> str | None:
    """Reduced formula of ``query`` when it parses as a valid chemical formula."""
    import re

    if not re.search(r"[A-Za-z]", query) or ":" in query or "-" in query:
        return None
    from pymatgen.core import Composition, Element

    try:
        comp = Composition(query)
        if not comp.elements or not all(Element.is_valid_symbol(e.symbol) for e in comp.elements):
            return None
        return comp.reduced_formula
    except Exception:  # noqa: BLE001
        return None


@lru_cache(maxsize=65536)
def _reduced_text(formula: str) -> str:
    """:func:`_reduced`, remembered: a formula search compares every cached catalog row."""
    return _reduced(formula)


def direct_search(
    query: str,
    *,
    wavelength="Cu",
    two_theta_range=(5.0, 120.0),
    limit: int = 25,
    elements=(),
) -> tuple[list[dict], int]:
    """Search locally cached COD and Materials Project structures by ID or formula: ``(results,
    not_downloaded)``.

    Priority tiers:
    1. Exact source ID, written as the tables print it or as stored: ``COD 9012546``,
       ``cod:9012546``, ``9012546``, ``MP mp-23262``, ``mp:mp-23262``, ``mp-23262`` (any case).
    2. Exact reduced/chemical formula match, or a COD ID that starts with the digits typed.
    3. Substring formula match.
    Within a tier, hits whose elements all belong to ``elements`` (the sample's) come first.

    A query that reads as a formula the way it is typed is matched with its case and on element
    boundaries: ``Co`` is cobalt and never the ``CO`` of a carbonate, ``CO`` never cobalt metal.
    Any other query (all lower case, or capitals that are no formula: ``FE2O3``) is matched without
    case (``co`` finds both). Digits alone are a COD ID or its start, never part of a formula; a
    query with no letter that is no ID matches nothing.

    Only locally cached CIFs are included (zero network I/O); ``not_downloaded`` counts the index
    entries (COD catalog, Materials Project index) that match but whose structure is not on this
    computer.
    """
    import re

    from dara.structure_db import cod_cache_dir, mp_cache_dir, mp_cache_rows, shared_cod_database

    q = str(query or "").strip()
    if not q or limit <= 0:
        return [], 0
    q_lower = q.lower()

    # the prefix as the Source column prints it ("COD 9012546", "MP mp-23262") or as stored ("cod:")
    cod_match = re.fullmatch(r"(?:cod(?:\s*:\s*|\s+))?(\d+)", q_lower)
    mp_match = re.fullmatch(r"(?:mp(?:\s*:\s*|\s+))?((?:mp|mvc)-\d+)", q_lower)
    cod_digits = cod_match.group(1) if cod_match else None
    mp_exact = mp_match.group(1) if mp_match else None
    if cod_digits is None and mp_exact is None and not re.search(r"[A-Za-z]", q):
        return [], 0  # "(", "1 2": no formula and no ID
    reduced_q = None if (cod_digits or mp_exact) else _parse_query_reduced_formula(q)
    # the text as typed or as a reduced formula, not ending inside a two-letter symbol
    parts = [re.compile(re.escape(text) + r"(?![a-z])") for text in {q, reduced_q or q}]

    cod_folder, mp_folder = cod_cache_dir(), mp_cache_dir()
    cached_cod = _cached_cif_stems(cod_folder)
    cached_mp = _cached_cif_stems(mp_folder)
    sample = set(elements or ())

    # (tier, outside the sample's elements, kind_rank, e_hull_sort, source, formula, sg, e_hull, theoretical, path)
    matches: list[tuple] = []
    seen_sources: set[str] = set()
    not_downloaded = 0

    def _outside(formula_str: str) -> bool:
        return bool(sample) and not set(re.findall(r"[A-Z][a-z]?", formula_str)) <= sample

    def _classify_formula(formula_str: str) -> int | None:
        if cod_digits is not None or mp_exact is not None:  # an ID is never part of a formula
            return None
        if reduced_q is not None:  # a formula as typed: its capitals say where each element starts
            if _reduced_text(formula_str) == reduced_q:
                return 1
            return 2 if any(part.search(formula_str) for part in parts) else None
        fl = formula_str.lower()  # no formula as typed (all lower case, FE2O3): no element boundary to keep
        if fl == q_lower:
            return 1
        return 2 if q_lower in fl else None

    # 1) Local COD catalog (every row is matched: those not downloaded are counted)
    try:
        cod_info = shared_cod_database().preparsed_info
    except Exception:  # noqa: BLE001
        cod_info = {}
    for rows in cod_info.values():
        for formula, code, sg, e_hull in rows:
            cid = str(code)
            source = f"cod:{cid}"
            if source in seen_sources:
                continue
            if cod_digits is not None and cid.startswith(cod_digits):
                tier = 0 if cid == cod_digits else 1
            else:
                tier = _classify_formula(str(formula))
            if tier is None:
                continue
            seen_sources.add(source)
            if cid not in cached_cod:
                not_downloaded += 1
                continue
            sg_int = int(sg) if sg is not None else None
            eh_sort = float(e_hull) if e_hull is not None else float("inf")
            matches.append((tier, _outside(str(formula)), 0, eh_sort, source, _reduced(formula), sg_int, e_hull,
                            False, cod_folder / f"{cid}.cif"))
    if cod_digits and cod_digits in cached_cod and f"cod:{cod_digits}" not in seen_sources:
        path = cod_folder / f"{cod_digits}.cif"
        try:
            formula, sg_int = _cif_formula_and_sg(path)
        except Exception:  # noqa: BLE001
            formula, sg_int = cod_digits, None
        seen_sources.add(f"cod:{cod_digits}")
        matches.append((0, _outside(str(formula)), 0, float("inf"), f"cod:{cod_digits}", _reduced(formula), sg_int,
                        None, False, path))

    # 2) Local MP index (a row's CIF may not be downloaded)
    for mid, row in mp_cache_rows().items():
        mid_str = str(mid)
        source = f"mp:{mid_str}"
        if source in seen_sources:
            continue
        formula = str(row.get("formula") or "")
        if mp_exact is not None and mid_str.lower() == mp_exact:
            tier = 0
        else:
            tier = _classify_formula(formula)
        if tier is None:
            continue
        seen_sources.add(source)
        if mid_str not in cached_mp:
            not_downloaded += 1
            continue
        sg_val = row.get("spacegroup")
        sg_int = int(sg_val) if sg_val is not None else None
        e_hull = row.get("e_above_hull")
        eh_sort = float(e_hull) if e_hull is not None else float("inf")
        matches.append((tier, _outside(formula), 1, eh_sort, source, _reduced(formula), sg_int, e_hull,
                        bool(row.get("theoretical")), mp_folder / f"{mid_str}.cif"))
    if mp_exact:
        matched_stem = next((stem for stem in cached_mp if stem.lower() == mp_exact), None)
        if matched_stem and f"mp:{matched_stem}" not in seen_sources:
            path = mp_folder / f"{matched_stem}.cif"
            try:
                formula, sg_int = _cif_formula_and_sg(path)
            except Exception:  # noqa: BLE001
                formula, sg_int = matched_stem, None
            seen_sources.add(f"mp:{matched_stem}")
            matches.append((0, _outside(str(formula)), 1, float("inf"), f"mp:{matched_stem}", _reduced(formula),
                            sg_int, None, False, path))

    matches.sort(key=lambda item: item[:5])
    lam1, _ = wavelength_lines(wavelength)
    lo, hi = float(two_theta_range[0]), float(two_theta_range[1])

    results: list[dict] = []
    for _, _, _, _, source, formula, sg_int, e_hull, theoretical, path in matches:
        if len(results) >= limit:
            break
        raw = simulate_sticks(source, path, lam1, (lo, hi))
        usable = _usable_sticks(raw)
        if usable is None:
            continue
        tt, inten, _ = usable
        keep = (tt >= lo) & (tt <= hi)
        if not keep.any():
            tt_out, rel_out = np.zeros(0), np.zeros(0)
        else:
            tt_k, inten_k = tt[keep], inten[keep]
            max_i = float(inten_k.max())
            rel_k = inten_k / max_i if max_i > 0 else np.zeros_like(inten_k)
            strong = np.flatnonzero(rel_k >= 0.01)
            strong = strong[np.argsort(-rel_k[strong], kind="stable")][:MAX_STICKS]
            strong = strong[np.argsort(tt_k[strong], kind="stable")]
            tt_out, rel_out = tt_k[strong], rel_k[strong]
        results.append({
            "source": source,
            "formula": formula,
            "spacegroup": sg_int,
            "spacegroup_symbol": _sg_symbol(sg_int),
            "e_above_hull": e_hull,
            "theoretical": theoretical,
            "sticks": {
                "two_theta": [round(float(v), 3) for v in tt_out],
                "intensity": [round(float(v), 4) for v in rel_out],
            },
        })
    return results, not_downloaded
