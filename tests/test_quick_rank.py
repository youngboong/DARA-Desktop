"""Quick ranking (search-match): scoring, grouping, residual combination, stick cache, API."""

import asyncio
import json
import threading
from pathlib import Path

import numpy as np
import pytest

from dara.search import quick_rank as qr
from dara.search.prefilter import _merge_reflections

DATA = Path(__file__).parent / "test_data"
L1, L2 = 1.540598, 1.544426


def _two_theta(d, scale=1.0, lam=L1):
    return 2 * np.degrees(np.arcsin(lam / (2 * scale * np.asarray(d, float))))


def _pattern(phases, fwhm=0.1, seed=0):
    """Synthetic Cu K-alpha pattern: ``phases`` is ``[(d, rel, amount, lattice scale)]``."""
    x = np.arange(10.0, 80.0, 0.01)
    y = 50.0 + 0.2 * (80 - x)
    sig2 = (fwhm / 2.3548) ** 2
    for d, rel, amount, scale in phases:
        for lam, weight in ((L1, 1.0), (L2, 0.5)):
            for t, h in zip(_two_theta(d, scale, lam), rel):
                y = y + weight * amount * h * np.exp(-((x - t) ** 2) / (2 * sig2))
    rng = np.random.default_rng(seed)
    return x, rng.poisson(y).astype(float)


def _cand(source, formula, d, rel, sg=1, theoretical=False):
    d = np.asarray(d, float)
    tt = _two_theta(d)
    return qr.Candidate(
        source=source, formula=formula, spacegroup=sg, path=Path("unused.cif"),
        theoretical=theoretical, sticks=_merge_reflections(tt, np.asarray(rel, float) * 100, d, 0.1),
    )


A_D = [4.10, 3.20, 2.71, 2.45, 2.10, 1.83, 1.64, 1.52, 1.40]
A_I = [1.0, 0.45, 0.8, 0.3, 0.6, 0.25, 0.4, 0.2, 0.3]
B_D = [5.30, 3.55, 2.95, 2.30, 1.95, 1.71, 1.48]
B_I = [0.7, 1.0, 0.5, 0.65, 0.35, 0.3, 0.45]
C_D = [6.10, 3.85, 2.58, 2.20, 1.77, 1.58]  # decoy: nothing of it is measured
C_I = [1.0, 0.8, 0.6, 0.5, 0.4, 0.3]


def _rank(cands, phases, **kw):
    x, y = _pattern(phases)
    return qr.rank(x, y, cands, wavelength="Cu", **kw)


def test_two_phase_pattern_ranks_both_true_phases_on_top():
    cands = [_cand("cod:3", "Cc", C_D, C_I), _cand("cod:1", "Aa", A_D, A_I), _cand("cod:2", "Bb", B_D, B_I)]
    out = _rank(cands, [(A_D, A_I, 2000, 1.0), (B_D, B_I, 1200, 1.0)])
    assert {row["formula"] for row in out["ranking"][:2]} == {"Aa", "Bb"}
    top = out["ranking"][0]
    assert top["matched"] == top["expected"] and top["sticks"]
    assert [c["formula"] for c in out["combination"]][:2] == ["Aa", "Bb"]


def test_one_percent_lattice_shift_is_tolerated():
    cands = [_cand("cod:3", "Cc", C_D, C_I), _cand("cod:1", "Aa", A_D, A_I), _cand("cod:2", "Bb", B_D, B_I)]
    out = _rank(cands, [(A_D, A_I, 2000, 1.01), (B_D, B_I, 1200, 1.0)])
    assert {row["formula"] for row in out["ranking"][:2]} == {"Aa", "Bb"}
    a = next(row for row in out["ranking"] if row["formula"] == "Aa")
    assert a["lattice_scale"] == pytest.approx(1.01, abs=0.003)


def test_candidate_missing_a_strong_peak_ranks_low():
    # three of A's strong lines plus a strongest line at d=3.0 where the pattern is flat
    # (with 4 strong lines no outlier is forgiven; with 5+ the worst 20 % are)
    bad = _cand("cod:4", "Dd", [3.0, 4.10, 2.71, 2.10], [1.0, 1.0, 0.8, 0.6])
    cands = [bad, _cand("cod:1", "Aa", A_D, A_I), _cand("cod:2", "Bb", B_D, B_I)]
    out = _rank(cands, [(A_D, A_I, 2000, 1.0), (B_D, B_I, 1200, 1.0)])
    order = [row["formula"] for row in out["ranking"]]
    assert order.index("Dd") > order.index("Aa") and order.index("Dd") > order.index("Bb")
    dd = out["ranking"][order.index("Dd")]
    assert dd["score"] < 0.05


def test_duplicates_group_into_one_row_with_cod_representing_mp():
    cands = [
        _cand("mp:mp-9", "Aa", A_D, A_I, theoretical=True),
        _cand("cod:1", "Aa", A_D, A_I), _cand("cod:5", "Aa", A_D, A_I),
        _cand("cod:6", "Aa", A_D, A_I, sg=2),
        _cand("cod:2", "Bb", B_D, B_I),
    ]
    out = _rank(cands, [(A_D, A_I, 2000, 1.0), (B_D, B_I, 1200, 1.0)])
    rows = [row for row in out["ranking"] if row["formula"] == "Aa"]
    assert len(rows) == 2  # space groups 1 and 2
    first = next(row for row in rows if row["spacegroup"] == 1)
    assert first["source"].startswith("cod:") and first["duplicates"] == 2
    assert "mp:mp-9" in first["sources"] and not first["theoretical"]
    assert all("polymorph" in row["flags"] for row in rows)


def test_variant_flag_for_close_compositions():
    rows = qr.group_rows([
        (_cand("cod:1", "Fe2O3", A_D, A_I), {"score": 0.5}),
        (_cand("cod:2", "Fe7.9O12", B_D, B_I), {"score": 0.3}),
        (_cand("cod:3", "FeO", C_D, C_I), {"score": 0.2}),
    ])
    flags = {row["key"][0]: row["flags"] for row in rows}
    assert flags["Fe7.9O12"] == ["variant of Fe2O3"] and flags["FeO"] == []


def test_residual_second_step_picks_the_minor_phase_not_a_duplicate():
    cands = [_cand("cod:1", "Aa", A_D, A_I), _cand("cod:7", "Aa", A_D, A_I, sg=2), _cand("cod:2", "Bb", B_D, B_I),
             _cand("cod:3", "Cc", C_D, C_I)]
    out = _rank(cands, [(A_D, A_I, 3000, 1.0), (B_D, B_I, 600, 1.0)])
    combo = out["combination"]
    assert combo[0]["formula"] == "Aa" and combo[1]["formula"] == "Bb"
    assert combo[1]["gain"] >= qr.STOP_GAIN
    assert all(c["formula"] != "Cc" for c in combo)
    assert combo[-1]["explained_total"] <= 1.0


def test_combination_step_reports_the_ranking_rows_representative():
    # cod:8 also claims A's two strongest lines: it represents the Bb row on the full pattern,
    # but on the residual (A removed) the plain cod:2 of the same group scores higher
    b_overlap = _cand("cod:8", "Bb", B_D + [4.10, 2.71], B_I + [1.0, 0.9])
    cands = [_cand("cod:1", "Aa", A_D, A_I), b_overlap, _cand("cod:2", "Bb", B_D, B_I)]
    out = _rank(cands, [(A_D, A_I, 2000, 1.0), (B_D, B_I, 1200, 1.0)])
    row = next(r for r in out["ranking"] if r["formula"] == "Bb")
    step = next(c for c in out["combination"] if c["formula"] == "Bb")
    assert step["source"] == row["source"] and "picked" in row["flags"]


def test_grid_points_with_neutral_peaks_do_not_hide_a_perfect_match():
    # at lattice scales < 1 both strong lines move into the excluded ranges (K = inf there)
    d = [_two_theta_inv(30.0), _two_theta_inv(60.0)]
    x, y = _pattern([(d, [1.0, 0.8], 2000, 1.0)])
    out = qr.rank(x, y, [_cand("cod:1", "Aa", d, [1.0, 0.8])], wavelength="Cu",
                  excluded_ranges=[[30.5, 32.0], [61.0, 64.0]])
    assert out["ranking"][0]["score"] > 0.3  # 0 while the inf grid points sorted first


def _two_theta_inv(two_theta, lam=L1):
    return lam / (2 * np.sin(np.radians(two_theta / 2)))


def test_flat_pattern_gives_a_caveat_not_a_ranking():
    x = np.arange(10, 80, 0.01)
    out = qr.rank(x, np.full_like(x, 100.0), [_cand("cod:1", "Aa", A_D, A_I)])
    assert out["ranking"] == [] and out["caveats"]


def test_stick_cache_roundtrip_and_failure_marker(tmp_path, monkeypatch):
    monkeypatch.setenv("DARA_STICK_CACHE_DIR", str(tmp_path))
    calls = []

    def fake(path, lam, rng):
        calls.append(rng)
        return np.array([20.0, 30.0, 100.0]), np.array([100.0, 50.0, 10.0]), np.array([4.4, 3.0, 1.0])

    monkeypatch.setattr(qr, "simulate_reflections", fake)
    first = qr.simulate_sticks("cod:1", "x.cif", L1, (10.0, 86.0))
    assert calls == [(1.0, 90.0)] and list(first[0]) == [20.0, 30.0]
    again = qr.simulate_sticks("cod:1", "x.cif", L1, (12.0, 80.0))
    assert len(calls) == 1 and list(again[0]) == [20.0, 30.0]
    wider = qr.simulate_sticks("cod:1", "x.cif", L1, (10.0, 110.0))  # not covered: simulate again
    assert calls[-1] == (1.0, 130.0) and list(wider[0]) == [20.0, 30.0, 100.0]

    def broken(path, lam, rng):
        calls.append("broken")
        raise ValueError("no structure")

    monkeypatch.setattr(qr, "simulate_reflections", broken)
    assert qr.simulate_sticks("cod:2", "x.cif", L1, (10.0, 86.0)) is None
    assert qr.simulate_sticks("cod:2", "x.cif", L1, (10.0, 86.0)) is None
    assert calls.count("broken") == 1  # the failure is remembered


def test_reference_cifs_resolve_cached_cod_and_reject_unknown(tmp_path, monkeypatch):
    monkeypatch.setenv("DARA_COD_CACHE_DIR", str(tmp_path))
    (tmp_path / "1234567.cif").write_text((DATA / "BiFeO3.cif").read_text())
    cifs = qr.reference_cifs(["cod:1234567"])
    formula, number, tag = cifs[0].filename.split("_", 2)
    assert sorted(formula) == sorted("BiFeO3") and number.isdigit() and tag == "(cod_1234567)"
    assert len(qr.reference_cifs(["cod:1234567", "cod:1234567 "])) == 1  # one phase, not two
    for bad in ("cod:7654321", "icsd:1", "mp:../x"):
        with pytest.raises(KeyError):
            qr.reference_cifs([bad])


def test_submit_reference_ids_become_a_known_phase_refinement(tmp_path, monkeypatch):
    from fastapi import HTTPException

    from dara.server import api_router
    from dara.xrd import load_pattern

    monkeypatch.setenv("DARA_COD_CACHE_DIR", str(tmp_path))
    (tmp_path / "1234567.cif").write_text((DATA / "BiFeO3.cif").read_text())
    pattern = load_pattern(DATA / "BiFeO3.xy")
    job = api_router.build_submission_job(pattern, "BiFeO3.xy", use_mp=False, reference_ids='["cod:1234567"]')
    kwargs = job.function_kwargs
    assert kwargs["analysis_mode"] == "known_mixture" and kwargs["cif_dbs"] == []
    assert [c.filename for c in kwargs["fixed_phase_cifs"]][0].endswith("(cod_1234567)")
    assert job.metadata["submission_settings"]["reference_ids"] == ["cod:1234567"]
    with pytest.raises(HTTPException) as info:
        api_router.build_submission_job(pattern, "BiFeO3.xy", use_mp=False, reference_ids='["cod:999"]')
    assert info.value.status_code == 400


def test_router_pending_then_done(monkeypatch):
    import io

    from fastapi import HTTPException, UploadFile

    from dara.server import quick_rank_router as router_module

    release = threading.Event()
    runs = []

    def slow(params):
        runs.append(1)
        assert params["elements"] == ["Bi", "Fe", "O"] and params["use_mp"] is False
        release.wait(10)
        return {"status": "done", "pool": {"rows": 0}, "ranking": [], "combination": [], "elapsed_s": 0.1,
                "caveats": []}

    monkeypatch.setattr(router_module, "_run", slow)
    monkeypatch.setattr(router_module, "WAIT_S", 0.1)
    router_module._JOBS.clear()
    content = (DATA / "BiFeO3.xy").read_bytes()

    def upload(**fields):
        fields.setdefault("use_mp", False)
        return router_module.quick_ranking_upload(
            UploadFile(io.BytesIO(content), filename="BiFeO3.xy"),
            **{"precursor_formulas": "[]", "wavelength": "Cu", "two_theta_min": None, "two_theta_max": None,
               "excluded_ranges": "[]", "include_theoretical": False, "use_cod": True,
               "mp_e_hull_cutoff": 0.05, "max_mp_structures": 100, **fields},
        )

    async def scenario():
        first = await upload(elements='["Fe","Bi","O"]')
        assert first["status"] == "pending" and first["job_id"]
        release.set()
        for _ in range(50):
            polled = await router_module.quick_ranking_status(first["job_id"])
            if polled["status"] == "done":
                break
        assert polled["status"] == "done" and polled["ranking"] == []
        again = await upload(elements='["Fe","Bi","O"]')
        assert again["status"] == "done" and again["job_id"] == first["job_id"]  # same inputs reuse the job
        assert len(runs) == 1
        router_module._JOBS[first["job_id"]]["finished"] -= router_module.REUSE_DONE_S + 1
        third = await upload(elements='["Fe","Bi","O"]')
        for _ in range(50):
            if (await router_module.quick_ranking_status(third["job_id"]))["status"] == "done":
                break
        assert len(runs) == 2  # a finished ranking is not reused forever (stale caveats)
        with pytest.raises(HTTPException) as info:
            await upload(elements=json.dumps(["H", "Li", "Be", "B", "C", "N", "O", "F", "Na", "Mg", "Al", "Si", "P"]))
        assert info.value.status_code == 422 and "at most 12" in info.value.detail
        with pytest.raises(HTTPException) as info:
            await router_module.quick_ranking_status("unknown")
        assert info.value.status_code == 404
        with pytest.raises(HTTPException) as info:
            await upload(elements="[]")
        assert info.value.status_code == 400

    asyncio.run(scenario())


def test_prefilter_simulation_ignores_the_stick_cache(tmp_path, monkeypatch):
    from dara.search import prefilter

    monkeypatch.setenv("DARA_STICK_CACHE_DIR", str(tmp_path))
    monkeypatch.setattr(qr, "simulate_reflections",
                        lambda path, lam, rng: (np.array([20.0, 30.0]), np.array([100.0, 50.0]), np.array([4.4, 3.0])))
    qr.simulate_sticks("cod:1234567", "x.cif", L1, (10.0, 86.0))
    # a search CIF may be repaired in place under the same tag: the normal search never reads
    # cached sticks, so the missing CIF fails instead of borrowing another structure's sticks
    with pytest.raises(Exception):
        prefilter.simulate_reflections(Path("Fe2O3_167_(cod_1234567)-0.cif"), L1, (14.0, 86.0))


# --------------------------------------------------------------------------- #
# fetch on demand, progress, cancel (offline: fake downloaders)
# --------------------------------------------------------------------------- #
FETCH_CIF = "data_x\n_cell_length_a 4.0\n_cell_length_b 4.0\n_cell_length_c 4.0\n"


@pytest.fixture
def fetch_caches(tmp_path, monkeypatch):
    from dara import known_phases, structure_db

    for name in ("COD", "MP", "STICK"):
        monkeypatch.setenv(f"DARA_{name}_CACHE_DIR", str(tmp_path / name.lower()))
    monkeypatch.setattr(structure_db.CODDatabase, "REQUEST_DELAY_S", 0)
    monkeypatch.setattr(known_phases, "mp_configured", lambda: False)
    monkeypatch.setattr(qr, "simulate_reflections",
                        lambda path, lam, rng: (np.array([20.0, 30.0]), np.array([100.0, 50.0]), np.array([4.4, 3.0])))

    def use_index(codes):
        class FakeDB:
            preparsed_info = {"Li-O": [("Li2O", code, 225, 0.0) for code in codes]}

        monkeypatch.setattr(structure_db, "shared_cod_database", lambda: FakeDB())

    return tmp_path, use_index


def _fake_cod(monkeypatch, calls, failing=()):
    from dara import structure_db

    lock = threading.Lock()

    def download(cod_id, max_attempts=3):
        with lock:
            calls.append(cod_id)
        if cod_id in failing:
            raise ConnectionError("connection reset")
        return FETCH_CIF

    monkeypatch.setattr(structure_db.CODDatabase, "_download_cod", staticmethod(download))


def test_missing_cifs_are_fetched_on_demand_and_failures_counted(fetch_caches, monkeypatch):
    from dara import known_phases, structure_db

    tmp, use_index = fetch_caches
    use_index(["1000001", "1000002", "1000003"])
    (tmp / "cod").mkdir()
    (tmp / "cod" / "1000001.cif").write_text(FETCH_CIF)
    calls, steps = [], []
    _fake_cod(monkeypatch, calls, failing={"1000003"})
    monkeypatch.setattr(known_phases, "mp_configured", lambda: True)
    monkeypatch.setattr(qr, "mp_pool_rows", lambda *a: [
        {"material_id": "mp-1", "formula": "Li2O", "spacegroup": 225, "e_above_hull": 0.0, "theoretical": False}])

    def mp_download(self, ids, index_name, timeout_s=120):
        assert ids == ["mp-1"] and index_name == "queries"  # the server's own MP index file
        (tmp / "mp").mkdir(exist_ok=True)
        (tmp / "mp" / "mp-1.cif").write_text(FETCH_CIF)

    monkeypatch.setattr(structure_db.MaterialsProjectDatabase, "download_to_cache", mp_download)
    pool = qr.build_pool(["Li", "O"], [], L1, (10.0, 86.0), fetch=True,
                         progress=lambda *step: steps.append(step))
    assert sorted(calls) == ["1000002", "1000003", "1000003"]  # cached: not fetched; a failure: once more
    summary = pool.summary()
    assert summary["downloaded"] == 2 and summary["unavailable"] == summary["missing_cif"] == 1
    assert summary["candidates"] == 3 and summary["sources"] == {"cod": 2, "mp": 1}
    assert pool.unranked == []  # Li2O (225) is ranked from the other entries
    assert {s[0] for s in steps} == {"listing", "downloading", "simulating"}
    assert all(isinstance(s[1], int) and isinstance(s[2], int) for s in steps)
    assert ("downloading", 3, 3) in steps
    # without fetch (library callers, the benchmark) nothing is downloaded
    calls.clear()
    pool = qr.build_pool(["Li", "O"], [], L1, (10.0, 86.0), use_mp=False)
    assert calls == [] and pool.summary()["downloaded"] == 0 and pool.missing_cif == 1


def test_unreachable_cod_ranks_the_cache_and_says_so(fetch_caches, monkeypatch):
    tmp, use_index = fetch_caches
    codes = [f"10000{i:02d}" for i in range(10)]
    use_index(codes)
    (tmp / "cod").mkdir()
    (tmp / "cod" / f"{codes[0]}.cif").write_text(FETCH_CIF)
    calls = []
    _fake_cod(monkeypatch, calls, failing=set(codes))
    pool = qr.build_pool(["Li", "O"], [], L1, (10.0, 86.0), use_mp=False, fetch=True)
    assert len(calls) == 2 * qr.FETCH_CHUNK  # gave up after one failed step (and its one retry), not 9 retries
    assert len(pool.candidates) == 1 and pool.unavailable == 9 and pool.downloaded == 0
    assert any("not reachable" in c for c in pool.caveats)


def test_stop_between_download_steps_keeps_finished_files(fetch_caches, monkeypatch):
    from dara.structure_library import Cancelled

    tmp, use_index = fetch_caches
    use_index([f"10000{i:02d}" for i in range(12)])
    calls = []
    _fake_cod(monkeypatch, calls)
    stop = lambda: len(calls) >= 1  # noqa: E731
    pool = qr.build_pool(["Li", "O"], [], L1, (10.0, 86.0), use_mp=False, fetch=True, should_stop=stop)
    assert len(calls) == qr.FETCH_CHUNK and pool.candidates == []
    assert len(list((tmp / "cod").glob("*.cif"))) == qr.FETCH_CHUNK and not list((tmp / "cod").glob("*.tmp"))
    x, y = _pattern([(A_D, A_I, 2000, 1.0)])
    with pytest.raises(Cancelled):
        qr.quick_ranking(x, y, elements=["Li", "O"], use_mp=False, should_stop=stop)


def test_router_progress_and_cancel(monkeypatch):
    import io
    import time

    from fastapi import HTTPException, UploadFile

    from dara.server import quick_rank_router as router_module
    from dara.structure_library import Cancelled

    runs = []

    def downloading(params):
        runs.append(1)
        while not params["should_stop"]():
            params["progress"]("downloading", 3, 9)
            time.sleep(0.01)
        raise Cancelled()

    monkeypatch.setattr(router_module, "_run", downloading)
    monkeypatch.setattr(router_module, "WAIT_S", 0.2)
    router_module._JOBS.clear()
    content = (DATA / "BiFeO3.xy").read_bytes()

    def upload():
        return router_module.quick_ranking_upload(
            UploadFile(io.BytesIO(content), filename="BiFeO3.xy"), elements='["Fe","Bi","O"]',
            precursor_formulas="[]", wavelength="Cu", two_theta_min=None, two_theta_max=None,
            excluded_ranges="[]", include_theoretical=False, use_cod=True, use_mp=False,
            mp_e_hull_cutoff=0.05, max_mp_structures=100,
        )

    async def scenario():
        first = await upload()
        assert first["status"] == "pending"
        assert (first["phase"], first["done"], first["total"]) == ("downloading", 3, 9)
        job = router_module._JOBS[first["job_id"]]
        assert await router_module.quick_ranking_cancel(first["job_id"]) == {
            "status": "cancelled", "job_id": first["job_id"]}
        await asyncio.wait({job["task"]}, timeout=5)
        assert job["status"] == "cancelled"  # the worker stopped at its next check
        for call in (router_module.quick_ranking_status, router_module.quick_ranking_cancel):
            with pytest.raises(HTTPException) as info:
                await call(first["job_id"])
            assert info.value.status_code == 404
        again = await upload()  # the same request starts afresh
        assert again["status"] == "pending" and again["job_id"] == first["job_id"] and len(runs) == 2
        job = router_module._JOBS[again["job_id"]]
        await router_module.quick_ranking_cancel(again["job_id"])
        await asyncio.wait({job["task"]}, timeout=5)

    asyncio.run(scenario())


def test_suggested_structure_with_unphysical_density_is_left_out(monkeypatch):
    pool = qr.Pool()
    pool.candidates = [_cand("cod:1", "A", A_D, A_I), _cand("cod:2", "B", B_D, B_I, sg=2)]
    pool.candidates[0].path = Path("bad.cif")
    monkeypatch.setattr(qr, "build_pool", lambda *a, **k: pool)
    monkeypatch.setattr(qr, "_unphysical_density", lambda path: path.name == "bad.cif")
    x, y = _pattern([(A_D, A_I, 2000, 1.0), (B_D, B_I, 1200, 1.0)])  # peaks above the noise floor
    result = qr.quick_ranking(x, y, elements=["A"])
    assert [row["source"] for row in result["ranking"]] == ["cod:2"]
    assert [step["source"] for step in result["combination"]] == ["cod:2"]
    assert any("unphysical density (cod:1)" in text for text in result["caveats"])


def _broad_b_pattern(extra_at=40.0):
    """A sharp (0.1 deg) and a broad (0.35 deg) phase, plus one peak of neither at ``extra_at``: the
    search-match model takes the sharp phase's width, so the broad peaks leave residual lobes on their flanks."""
    x, sharp = _pattern([(A_D, A_I, 20000, 1.0)], fwhm=0.1, seed=1)
    extra = [([L1 / (2 * np.sin(np.radians(extra_at / 2)))], [1.0], 2000, 1.0)] if extra_at else []
    _, broad = _pattern([(B_D, B_I, 8000, 1.0), *extra], fwhm=0.35, seed=2)
    return x, sharp + broad - (50.0 + 0.2 * (80 - x))


def test_unexplained_peaks_are_observed_peaks_not_misfit_flanks():
    # classical rule: an unexplained peak is an observed peak with no accepted line within the tolerance
    cands = [_cand("cod:1", "Aa", A_D, A_I), _cand("cod:2", "Bb", B_D, B_I)]
    x, y = _broad_b_pattern()
    left = qr.residual_step(x, y, cands, ["cod:1", "cod:2"])
    assert [round(peak[0]) for peak in left["unexplained_peaks"]] == [40]  # no flank lobe of B, the extra peak stays
    t, height, _ = left["unexplained_peaks"][0]
    net = np.interp(t, *(np.asarray(left["profile"][k]) for k in ("two_theta", "net")))
    assert abs(t - 40.0) < 0.05 and height > 1500 and height >= net  # at the observed apex, its height
    # ranked again with another background (HighScore's granularity / bending, or base points): the same peak
    for background in ({"method": "sonneveld_visser", "granularity": 60, "bending_factor": 2},
                       {"method": "auto", "anchors": [[12.0, 63.6], [35.0, 59.0], [60.0, 54.0], [79.5, 50.1]]}):
        again = qr.residual_step(x, y, cands, ["cod:1", "cod:2"], background=background)
        assert [round(peak[0]) for peak in again["unexplained_peaks"]] == [40], background
    x, y = _broad_b_pattern(extra_at=None)
    assert qr.residual_step(x, y, cands, ["cod:1", "cod:2"])["unexplained_peaks"] == []


def test_combination_stops_when_no_significant_peak_is_left_unexplained():
    # a dense decoy that only fits the background noise would still pass the gain stop (>= STOP_GAIN)
    tt = np.arange(12.5, 79, 1.37)
    decoy = _cand("cod:5", "Ee", list(L1 / (2 * np.sin(np.radians(tt / 2)))), [1.0] * len(tt))
    cands = [_cand("cod:1", "Aa", A_D, A_I), _cand("cod:2", "Bb", B_D, B_I), _cand("cod:3", "Cc", C_D, C_I), decoy]
    x, y = _pattern([(A_D, A_I, 2000, 1.0), (B_D, B_I, 1200, 1.0)])
    out = qr.rank(x, y, cands)
    assert [c["formula"] for c in out["combination"]] == ["Aa", "Bb"]
    left = qr.residual_step(x, y, cands, ["cod:1", "cod:2"])  # the same rule, shared
    assert left["unexplained_peaks"] == [] and left["next"][0]["formula"] == "Ee"
    assert left["next"][0]["explained"] >= qr.STOP_GAIN  # the gain alone would have picked it
    assert "picked" not in next(r for r in out["ranking"] if r["formula"] == "Ee")["flags"]
    # a real minor phase leaves its peaks unexplained, so the search goes on to it
    x, y = _pattern([(A_D, A_I, 20000, 1.0), (B_D, B_I, 12000, 1.0), (C_D, C_I, 3000, 1.0)])
    assert [c["formula"] for c in qr.rank(x, y, cands)["combination"]] == ["Aa", "Bb", "Cc"]


def test_unexplained_peaks_must_stand_out_of_their_surroundings():
    # Bi2O3 + Nb2O5 at 500 C with its suggested combination: 31.93 (a faint shoulder), 33.55 and 46.86 deg
    # are noise bumps on the tails of explained peaks (prominence 0-5 sigma), not peaks
    from dara.xrd import load_pattern

    sticks = json.loads((DATA / "Bi2O3-Nb2O5_sticks.json").read_text())
    cands = [qr.Candidate(source=s, formula=v["formula"], spacegroup=v["spacegroup"], path=Path("unused.cif"),
                          sticks=tuple(np.asarray(v[k], float) for k in ("two_theta", "intensity", "d")))
             for s, v in sticks.items()]
    pattern = load_pattern(Path(__file__).parents[1] / "dataset/binary_reactions/Bi2O3-Nb2O5_500C_60min.xrdml")
    left = qr.residual_step(pattern.angles, pattern.intensities, cands, list(sticks))
    assert left["explained"] > 0.75
    assert not [p for p in left["unexplained_peaks"] if any(abs(p[0] - t) < 0.1 for t in (31.93, 33.549, 46.86))]


def _extra_peak(x, y, at, height, fwhm=0.1):
    return y + np.random.default_rng(3).poisson(
        height * np.exp(-((x - at) ** 2) / (2 * (fwhm / 2.3548) ** 2))).astype(float)


def test_weak_real_peaks_are_still_unexplained_peaks():
    cands = [_cand("cod:1", "Aa", A_D, A_I), _cand("cod:2", "Bb", B_D, B_I)]
    x, y = _pattern([(A_D, A_I, 20000, 1.0), (B_D, B_I, 12000, 1.0)])
    # a weak isolated peak (4 % of the strongest) and one on the flank of A's strongest line (21.66 deg),
    # 0.3 deg away with a clear dip between them
    strongest = float(_two_theta(A_D[0]))
    y = _extra_peak(x, _extra_peak(x, y, 40.0, 800), strongest - 0.3, 1500)
    left = qr.residual_step(x, y, cands, ["cod:1", "cod:2"])
    found = [p[0] for p in left["unexplained_peaks"]]
    assert any(abs(t - 40.0) < 0.05 for t in found), found
    assert any(abs(t - (strongest - 0.3)) < 0.05 for t in found), found
    assert len(found) == 2, found


def test_sticks_are_drawn_where_the_lines_are():
    # the amount bound ties over the +-0.08 deg window; drawn at the tie's lowest lattice scale (and a
    # compensating shift) the sticks tilted up to 0.07 deg off the lines of a 0.2 deg wide pattern
    cands = [_cand("cod:1", "Aa", A_D, A_I), _cand("cod:2", "Bb", B_D, B_I)]
    for scale in (1.0, 0.996):
        x, y = _pattern([(A_D, A_I, 20000, scale), (B_D, B_I, 12000, 1.0)], fwhm=0.2)
        row = next(r for r in qr.rank(x, y, cands)["ranking"] if r["formula"] == "Aa")
        drawn = np.array([t for t, _ in row["sticks"]])
        assert np.abs(drawn - _two_theta(A_D, scale)).max() < 0.02, (scale, row["lattice_scale"], row["shift"])


def test_a_shift_at_the_edge_of_its_window_is_marked():
    # a specimen displaced by more than the +-0.3 deg the fit may follow: the row's 2theta shift sits at the limit
    cands = [_cand("cod:1", "Aa", A_D, A_I)]
    x, y = _pattern([(A_D, A_I, 20000, 1.0)])
    row = qr.rank(x, y, cands)["ranking"][0]
    assert abs(row["shift"]) < qr.CONFIG.shift_max_deg and row["shift_at_limit"] is False
    displaced = qr.rank(x, np.interp(x - 0.60, x, y), cands)["ranking"][0]
    assert displaced["shift"] == pytest.approx(qr.CONFIG.shift_max_deg) and displaced["shift_at_limit"] is True
    assert qr.shift_at_limit(-0.45) and not qr.shift_at_limit(-0.40)


def test_ranking_reports_a_wavelength_mismatch_without_blocking(monkeypatch):
    import io

    from fastapi import UploadFile

    from dara.server import api_router
    from dara.server import quick_rank_router as router_module

    seen = []
    monkeypatch.setattr(router_module, "_run", lambda params: {
        "ranking": [], "combination": [], "caveats": ["COD only."]})
    monkeypatch.setattr(api_router, "_wavelength_mismatch", lambda pattern, path, wavelength: seen.append(
        (path.name, wavelength)) or {"code": "wavelength_mismatch", "message": "Recorded 1.5406 A, chosen 1.7890 A.",
                                     "recorded_angstrom": 1.5406, "selected_angstrom": 1.789})
    router_module._JOBS.clear()

    async def scenario():
        view = await router_module.quick_ranking_upload(
            UploadFile(io.BytesIO((DATA / "BiFeO3.xy").read_bytes()), filename="BiFeO3.xy"),
            elements='["Bi","Fe","O"]', precursor_formulas="[]", wavelength="Co", two_theta_min=None,
            two_theta_max=None, excluded_ranges="[]", include_theoretical=False, use_cod=True, use_mp=False,
            mp_e_hull_cutoff=0.05, max_mp_structures=100)
        for _ in range(50):
            if view["status"] == "done":
                break
            view = await router_module.quick_ranking_status(view["job_id"])
        return view

    view = asyncio.run(scenario())
    assert seen == [("BiFeO3.xy", "Co")]
    assert view["status"] == "done" and view["wavelength_mismatch"]["selected_angstrom"] == 1.789
    assert view["caveats"] == ["Recorded 1.5406 A, chosen 1.7890 A.", "COD only."]


def test_refinement_takes_every_anode_with_a_bgmn_profile(tmp_path, monkeypatch):
    from fastapi import HTTPException

    from dara.server import api_router
    from dara.xrd import load_pattern

    monkeypatch.setenv("DARA_COD_CACHE_DIR", str(tmp_path))
    (tmp_path / "1234567.cif").write_text((DATA / "BiFeO3.cif").read_text())
    pattern = load_pattern(DATA / "BiFeO3.xy")
    lam = Path(api_router.__file__).parents[1] / "bgmn" / "BGMNwin"
    for anode in api_router.REFINEMENT_ANODES:
        assert (lam / f"{anode.upper()}.LAM").exists() or not lam.exists()
        job = api_router.build_submission_job(pattern, "BiFeO3.xy", use_mp=False, wavelength=anode,
                                              reference_ids='["cod:1234567"]')
        assert job.function_kwargs["search_kwargs"]["wavelength"] == anode
    with pytest.raises(HTTPException) as info:
        api_router.build_submission_job(pattern, "BiFeO3.xy", use_mp=False, wavelength="Ag",
                                        reference_ids='["cod:1234567"]')
    assert info.value.status_code == 400 and "Ag" in info.value.detail
    assert qr.wavelength_lines("Ag")[0] == pytest.approx(0.5594075)  # the search-match takes Ag


def test_reference_library_cifs_are_ranked_and_handed_on(tmp_path, monkeypatch):
    import io

    from fastapi import HTTPException, UploadFile

    from dara.server import quick_rank_router as router_module

    monkeypatch.setenv("DARA_SERVER_MONTYDB_PATH", str(tmp_path / "montydb"))
    library = tmp_path / "reference-cifs"
    library.mkdir()
    item = "ab" * 16
    (library / f"{item}.cif").write_text((DATA / "BiFeO3.cif").read_text())
    (library / "registry.json").write_text(json.dumps({"items": [
        {"id": item, "filename": "mine.cif", "formula": "BiFeO3", "spacegroup_number": 161}]}))
    monkeypatch.setattr(router_module, "WAIT_S", 0.1)
    router_module._JOBS.clear()

    def upload(ids):
        return router_module.quick_ranking_upload(
            UploadFile(io.BytesIO((DATA / "BiFeO3.xy").read_bytes()), filename="BiFeO3.xy"),
            elements='["Bi","Fe","O"]', precursor_formulas="[]", wavelength="Cu", two_theta_min=None,
            two_theta_max=None, excluded_ranges="[]", include_theoretical=False, use_cod=False, use_mp=False,
            mp_e_hull_cutoff=0.05, max_mp_structures=100, library_cif_ids=json.dumps(ids))

    async def scenario():
        view = await upload([item])
        for _ in range(600):
            if view["status"] != "pending":
                break
            view = await router_module.quick_ranking_status(view["job_id"])
        with pytest.raises(HTTPException) as info:
            await upload(["cd" * 16])
        assert info.value.status_code == 400 and "cd" * 16 in info.value.detail
        return view

    view = asyncio.run(scenario())
    assert view["status"] == "done", view
    top = view["ranking"][0]
    assert top["source"] == f"lib:{item}" and top["source_kind"] == "lib" and top["spacegroup"] == 161
    cif = qr.reference_cifs([f"lib:{item}"])[0]
    assert cif.filename.endswith(f"(lib_{item})")


def test_bending_factor_is_a_gentle_curvature_independent_of_the_step():
    # an amorphous halo (300 counts, 8 deg wide) under sharp peaks, measured at a fine and a coarse step
    from dara.search.prefilter import background_settings, observed_profile

    def run(step, bending):
        x = np.arange(10.0, 90.0, step)
        halo = 300.0 * np.exp(-0.5 * ((x - 25.0) / (8 / 2.3548)) ** 2)
        lines = ((22, 3000), (26.5, 1500), (44, 2000), (63, 1200))
        peaks = sum(h * np.exp(-0.5 * ((x - c) / 0.05) ** 2) for c, h in lines)
        y = np.random.default_rng(0).poisson(200.0 + halo + peaks).astype(float)
        profile = observed_profile(x, y, background=background_settings(
            {"method": "sonneveld_visser", "granularity": 20, "bending_factor": bending}))
        taken = np.clip(profile.background - 200.0, 0, None).sum() / halo.sum()  # share of the halo in the background
        apex = [profile.net[np.argmin(np.abs(x - c))] / h for c, h in ((22, 3000), (26.5, 1500))]
        return taken, min(apex)

    for step in (0.01, 0.04):
        taken = [run(step, b)[0] for b in (0, 0.5, 1, 5, 10)]
        assert all(a < b for a, b in zip(taken, taken[1:])), (step, taken)  # more bending follows more of it
        # one 0.5 step is small; 10 follows the halo
        assert taken[1] - taken[0] < 0.25 and taken[-1] > 0.6, (step, taken)
        assert run(step, 10)[1] > 0.85  # and still does not climb into the peaks on it
    # roughly the same at both steps (sigma, the unit, is that of the 0.03 deg smoothed pattern)
    assert abs(run(0.01, 5)[0] - run(0.04, 5)[0]) < 0.25
    # stored settings of the earlier scale (0..50) are taken as the top of the new one
    assert background_settings({"bending_factor": 50})["bending_factor"] == 10.0


def test_sonneveld_visser_background_follows_a_curved_base_under_peaks():
    from dara.search.prefilter import background_settings, observed_profile, sonneveld_visser

    x = np.arange(10.0, 80.0, 0.02)
    base = 200.0 + 3000.0 * np.exp(-(x - 10.0) / 3.0) + 0.5 * (x - 10.0)  # low-angle rise
    peaks = sum(5000.0 * np.exp(-0.5 * ((x - c) / 0.06) ** 2) for c in (14.0, 31.7, 36.2, 47.5, 56.6, 62.9))
    y = base + peaks
    curve = sonneveld_visser(y, 20, 1.0, 5.0, 0.02)
    under = np.zeros_like(x, bool)
    for c in (31.7, 36.2, 47.5, 56.6, 62.9):
        under |= np.abs(x - c) < 0.05
    assert np.max(np.abs(curve[under] - base[under])) < 0.05 * 5000  # does not ride up the peaks
    assert abs(curve[np.searchsorted(x, 11.0)] - base[np.searchsorted(x, 11.0)]) < 150  # follows the rise
    assert np.all(sonneveld_visser(base, 20, 0.0, 1.0, 0.02) <= base.max())
    settings = background_settings({"method": "auto"})
    assert settings == {"method": "sonneveld_visser", "granularity": 20, "bending_factor": 0.0, "anchors": None}
    for bad in ({"method": "magic"}, {"granularity": 1}, {"bending_factor": -1}, {"colour": 1},
                {"bending_factor": 51}, {"anchors": [[20, 1]]}):
        with pytest.raises(ValueError):
            background_settings(bad)
    flat = background_settings({"anchors": [[10.0, 100.0], [80.0, 100.0]]})
    profile = observed_profile(x, y, background=flat)
    assert np.allclose(profile.background, 100.0)  # the analyst's base points replace the automatic curve
    sv = observed_profile(x, y, background=background_settings({"method": "sonneveld_visser"}))
    assert sv.usable and sv.background.shape == x.shape


def test_flat_pattern_is_rejected_before_the_pool_is_listed(monkeypatch):
    def no_pool(*args, **kwargs):
        raise AssertionError("the pool must not be built for a flat pattern")

    monkeypatch.setattr(qr, "build_pool", no_pool)
    x = np.arange(10, 80, 0.01)
    out = qr.quick_ranking(x, np.full_like(x, 100.0), elements=["Fe", "O"], use_mp=False)
    assert out["status"] == "done" and out["ranking"] == [] and "too flat" in out["caveats"][0]
    assert out["_candidates"] == [] and out["pool"]["candidates"] == 0


def test_background_preview_of_a_job_without_ranking(monkeypatch):
    import io

    from fastapi import HTTPException, UploadFile

    from dara.server import quick_rank_router as router_module

    monkeypatch.setattr(router_module, "_run", lambda params: {"ranking": [], "combination": [], "caveats": []})
    router_module._JOBS.clear()

    async def scenario():
        view = await router_module.quick_ranking_upload(
            UploadFile(io.BytesIO((DATA / "BiFeO3.xy").read_bytes()), filename="BiFeO3.xy"),
            elements='["Bi","Fe","O"]', precursor_formulas="[]", wavelength="Cu", two_theta_min=None,
            two_theta_max=None, excluded_ranges="[]", include_theoretical=False, use_cod=True, use_mp=False,
            mp_e_hull_cutoff=0.05, max_mp_structures=100)
        curve = await router_module.quick_ranking_background(
            view["job_id"], {"method": "sonneveld_visser", "granularity": 10, "bending_factor": 2})
        assert curve["settings"]["granularity"] == 10 and len(curve["two_theta"]) == len(curve["intensity"]) > 100
        assert set(curve) == {"two_theta", "observed", "intensity", "settings"}
        with pytest.raises(HTTPException) as info:
            await router_module.quick_ranking_background(view["job_id"], {"method": "spline"})
        assert info.value.status_code == 400
        with pytest.raises(HTTPException) as info:
            await router_module.quick_ranking_background("nope", None)
        assert info.value.status_code == 404

    asyncio.run(scenario())


def test_alternatives_are_related_rows_with_the_same_strong_peaks():
    """Peak matching cannot tell apart a variant (or polymorph) whose strong lines coincide."""
    tio2 = {"source": "cod:1", "formula": "TiO2", "flags": [], "sticks": [[25.3, 100], [37.8, 20], [48.0, 30], [70.0, 5]]}
    same = {"source": "cod:2", "formula": "Ti0.99O2", "flags": ["variant of TiO2"],
            "sticks": [[25.33, 90], [37.85, 22], [48.05, 28]]}
    rutile = {"source": "cod:3", "formula": "TiO2", "flags": ["polymorph"], "sticks": [[27.4, 100], [36.1, 50], [54.3, 60]]}
    other = {"source": "cod:4", "formula": "ZnO", "flags": [], "sticks": [[25.3, 100], [37.8, 20], [48.0, 30]]}
    assert qr.same_peaks(tio2["sticks"], same["sticks"])
    assert not qr.same_peaks(tio2["sticks"], rutile["sticks"])
    assert not qr.same_peaks(tio2["sticks"], [[25.3, 100], [37.8, 20], [48.0, 30], [62.0, 40]]), "an extra strong line"
    rows = [tio2, same, rutile, other]
    qr.mark_alternatives(rows)
    assert tio2["alternatives"] == ["cod:2"] and same["alternatives"] == ["cod:1"]
    assert rutile["alternatives"] == [] and other["alternatives"] == []  # same peaks but unrelated: not flagged


def test_mp_pool_queries_named_formulas_on_their_own(monkeypatch):
    """A named precursor (an oxalate hydrate) the chemical-system query did not return (its structure
    cap cuts) is queried by formula, as the search does; a named organic is kept; a named formula
    already returned is not queried again."""
    from types import SimpleNamespace

    from pymatgen.core import Composition

    from dara import structure_db

    def doc(material_id, formula):
        return {"material_id": material_id, "formula_pretty": formula, "symmetry": {"number": 15},
                "energy_above_hull": 0.0, "theoretical": False,
                "structure": SimpleNamespace(composition=Composition(formula))}

    calls = []

    def query(self, *, formulas=None, chemsys=None, max_structures=None, **kwargs):
        calls.append((formulas, max_structures))
        if formulas:
            return [doc("mp-2", "FeC2O4(H2O)2"), doc("mp-4", "C2H2O4"), doc("mp-1", "Fe2O3")]
        return [doc("mp-1", "Fe2O3"), doc("mp-3", "C6H6")]

    monkeypatch.setattr(structure_db.MaterialsProjectDatabase, "_query", query)
    qr._MP_ROWS_MEMO.clear()
    rows = qr.mp_pool_rows(["C", "Fe", "H", "O"], 0.05, 100, ["FeC2O4(H2O)2", "H2C2O4", "Fe2O3"])
    assert [r["material_id"] for r in rows] == ["mp-1", "mp-2", "mp-4"]  # no duplicate, C6H6 left out
    assert calls[1] == (["FeH4(CO3)2", "HCO2"], 100)  # reduced formulas
    qr._MP_ROWS_MEMO.clear()


def test_a_pick_needs_correlated_lines_above_the_noise_floor(monkeypatch):
    """Lines predicted above the noise floor and present in the pattern are counted (Match!'s
    "correlated peaks"); a row with fewer than MIN_CORRELATED is passed over by the combination."""
    cands = [_cand("cod:3", "Cc", C_D, C_I), _cand("cod:1", "Aa", A_D, A_I), _cand("cod:2", "Bb", B_D, B_I)]
    x, y = _pattern([(A_D, A_I, 2000, 1.0), (B_D, B_I, 1200, 1.0)])
    ctx, _ = qr._context(x, y, wavelength="Cu", wmin=None, wmax=None, excluded_ranges=None)
    assert qr._score(ctx, cands[1])["correlated"] == len(A_D)  # every line of A is there
    assert qr._score(ctx, cands[0])["correlated"] < qr.MIN_CORRELATED  # nothing of C is measured
    assert [c["formula"] for c in qr.rank(x, y, cands)["combination"]][:2] == ["Aa", "Bb"]
    monkeypatch.setattr(qr, "MIN_CORRELATED", len(B_D) + 1)  # B (7 lines) can no longer pass, A (9) can
    assert [c["formula"] for c in qr.rank(x, y, cands)["combination"]] == ["Aa"]


def test_doped_entry_gives_way_to_the_entered_formula_of_the_same_structure():
    assert qr._doped_form("Zn1.7Co0.3O2", 186, "ZnO", 186)
    assert qr._doped_form("Ti4H0.36O8", 141, "TiO2", 141)  # interstitial H in anatase
    assert not qr._doped_form("ZnFe2O4", 227, "Fe3O4", 227), "a stoichiometric compound is no dopant"
    assert not qr._doped_form("Zn1.7Co0.3O2", 186, "ZnO", 225), "another structure"
    # the doped entry fits a little better (intensities closer), the entered formula almost as well
    doped = _cand("cod:5", "Zn1.7Co0.3O2", A_D, A_I, sg=186)
    base = _cand("cod:6", "ZnO", A_D, [v * (0.9 if i % 2 else 1.0) for i, v in enumerate(A_I)], sg=186)
    cands = [doped, base, _cand("cod:2", "Bb", B_D, B_I)]
    x, y = _pattern([(A_D, A_I, 2000, 1.0), (B_D, B_I, 1200, 1.0)])
    plain = qr.rank(x, y, cands)
    assert plain["combination"][0]["formula"] == "Zn1.7Co0.3O2"
    named = qr.rank(x, y, cands, named=["ZnO", "Bb"])
    assert [c["formula"] for c in named["combination"]] == ["ZnO", "Bb"]  # the doped entry is not picked later
    row = next(r for r in named["ranking"] if r["formula"] == "ZnO")
    assert row["alternatives"] == ["cod:5"]


def test_formula_outside_the_entered_elements_is_refused():
    from fastapi import HTTPException

    from dara.server.quick_rank_router import _elements_and_precursors

    assert _elements_and_precursors('["Zn", "O"]', '["ZnO"]')[1] == ["ZnO"]
    with pytest.raises(HTTPException) as info:
        _elements_and_precursors('["Zn", "O"]', '["ZnO", "Fe2O3"]')
    assert info.value.status_code == 400 and info.value.detail.startswith("Fe2O3 contains Fe, which is not")


def _raw_sticks(d, rel):
    d = np.asarray(d, float)
    return _two_theta(d), np.asarray(rel, float) * 100, d


def test_search_candidate_cap_keeps_best_rows_protected_and_unscored():
    x, y = _pattern([(A_D, A_I, 2000, 1.0), (B_D, B_I, 1200, 1.0)])
    sticks = {
        "Aa_1_(cod_1)-0": _raw_sticks(A_D, A_I), "Aa_1_(cod_5)-1": _raw_sticks(A_D, A_I),  # one row
        "Bb_2_(cod_2)-0": _raw_sticks(B_D, B_I),
        "Cc_3_(cod_3)-0": _raw_sticks(C_D, C_I),
        "Ee_3_(cod_6)-0": _raw_sticks(C_D, C_I),  # a decoy the user listed
    }
    stems = [*sticks, "Ff_4_(cod_7)-0"]  # no sticks (simulation failed): kept
    dropped, report = qr.search_candidate_cap(
        x, y, sticks, stems, keep_rows=2, protected={"Ee_3_(cod_6)-0"}, wavelength="Cu")
    assert dropped == {"Cc_3_(cod_3)-0"}
    assert report["rows"] == 4 and report["after"] == len(stems) - 1


def test_search_candidate_cap_drops_computed_only_structures_and_does_not_rank_them():
    x, y = _pattern([(A_D, A_I, 2000, 1.0), (B_D, B_I, 1200, 1.0)])
    sticks = {
        "Aa_1_(mp_mp-1)-0": _raw_sticks(A_D, A_I),  # computed-only: would be the best row
        "Bb_2_(cod_2)-0": _raw_sticks(B_D, B_I),
        "Cc_3_(cod_3)-0": _raw_sticks(C_D, C_I),
        "Ee_3_(mp_mp-6)-0": _raw_sticks(C_D, C_I),  # computed-only but protected
    }
    dropped, report = qr.search_candidate_cap(
        x, y, sticks, list(sticks), keep_rows=2, protected={"Ee_3_(mp_mp-6)-0"},
        computed_only={"Aa_1_(mp_mp-1)-0", "Ee_3_(mp_mp-6)-0"}, wavelength="Cu")
    assert dropped == {"Aa_1_(mp_mp-1)-0"}  # Cc keeps the second row Aa no longer takes
    assert report["computed_only_dropped"] == 1 and report["rows"] == 3


def test_search_candidate_cap_keeps_everything_for_an_unrankable_pattern():
    x = np.arange(10.0, 80.0, 0.01)
    dropped, report = qr.search_candidate_cap(
        x, np.full_like(x, 100.0), {"Cc_3_(cod_3)-0": _raw_sticks(C_D, C_I)}, ["Cc_3_(cod_3)-0"], keep_rows=0)
    assert dropped == set() and report["reason_not_applied"]


def test_search_candidate_cap_protects_minor_phase_via_residual():
    # Major phase A plus a weak minor phase B (~8 % amplitude), plus 20 decoys overlapping A so B
    # falls below keep_rows=5 in single-pass unmasked scoring.
    x, y = _pattern([(A_D, A_I, 4000, 1.0), (B_D, B_I, 320, 1.0)])
    sticks = {
        "Aa_1_(cod_1)-0": _raw_sticks(A_D, A_I),
        "Bb_2_(cod_2)-0": _raw_sticks(B_D, B_I),
    }
    for i in range(20):
        # Slightly perturbed versions of A that share its strong peaks and outrank weak B in pass 0.
        d_var = [d * (1.0 + 0.0008 * ((i % 5) - 2)) for d in A_D]
        sticks[f"Var{i}O_{10 + i}_(cod_{100 + i})-0"] = _raw_sticks(d_var, A_I)
    dropped, report = qr.search_candidate_cap(x, y, sticks, list(sticks), keep_rows=5, wavelength="Cu")
    assert "Aa_1_(cod_1)-0" not in dropped
    assert "Bb_2_(cod_2)-0" not in dropped
    assert report["residual_kept_rows"] >= 1


def test_a_misfit_left_inside_an_accepted_phase_does_not_pick_a_phase(monkeypatch):
    """The measured A has more intensity in two of its lines than its card: what is left inside them
    is not another phase. Ww (lines only there) explains more of the residual than the true minor Bb,
    but nothing outside A's lines; the next pick is chosen outside them and reports its whole gain."""
    x, y = _pattern([(A_D, A_I, 2000, 1.0), ([4.10, 2.71], [1.0, 0.5], 2000, 1.0), (B_D, B_I, 300, 1.0)])
    cands = [_cand("cod:1", "Aa", A_D, A_I), _cand("cod:2", "Bb", B_D, B_I), _cand("cod:9", "Ww", [4.10, 2.71], [1.0, 0.5])]
    out = qr.rank(x, y, cands, wavelength="Cu")
    assert [c["formula"] for c in out["combination"]] == ["Aa", "Bb"]
    ctx, _ = qr._context(x, y, wavelength="Cu", wmin=None, wmax=None, excluded_ranges=None)
    qr._subtract(ctx, qr._score(ctx, cands[0])["model"])
    assert out["combination"][1]["gain"] == pytest.approx(qr._score(ctx, cands[1])["explained"], abs=1e-3)  # unmasked
    monkeypatch.setattr(qr, "MASK_FWHM", 0)  # without the mask the misfit picks Ww
    assert [c["formula"] for c in qr.rank(x, y, cands, wavelength="Cu")["combination"]][:2] == ["Aa", "Ww"]


def test_structures_whose_sticks_fail_are_covered_by_their_compound(fetch_caches, monkeypatch):
    tmp, use_index = fetch_caches
    use_index(["1000001", "1000002"])
    (tmp / "cod").mkdir()
    for code in ("1000001", "1000002"):
        (tmp / "cod" / f"{code}.cif").write_text(FETCH_CIF)

    def simulate(path, lam, rng):
        if "1000002" in str(path):
            raise ValueError("Invalid CIF file with no structures!")
        return np.array([20.0, 30.0]), np.array([100.0, 50.0]), np.array([4.4, 3.0])

    monkeypatch.setattr(qr, "simulate_reflections", simulate)
    pool = qr.build_pool(["Li", "O"], [], L1, (10.0, 86.0), use_mp=False)
    assert pool.failed == 1 and len(pool.candidates) == 1
    assert pool.unranked == []  # the same compound is ranked from cod:1000001


def test_mp_pool_rows_are_kept_on_disk_for_a_day(tmp_path, monkeypatch):
    """A restarted server lists the same MP query from disk; an expired file is queried again."""
    from types import SimpleNamespace

    from pymatgen.core import Composition

    from dara import structure_db

    monkeypatch.setenv("DARA_STICK_CACHE_DIR", str(tmp_path))
    calls = []

    def query(self, *, formulas=None, chemsys=None, max_structures=None, **kwargs):
        calls.append(chemsys)
        return [{"material_id": "mp-1", "formula_pretty": "Li2O", "symmetry": {"number": 225},
                 "energy_above_hull": 0.0, "theoretical": False,
                 "structure": SimpleNamespace(composition=Composition("Li2O"))}]

    monkeypatch.setattr(structure_db.MaterialsProjectDatabase, "_query", query)
    qr._MP_ROWS_MEMO.clear()
    first = qr.mp_pool_rows(["Li", "O"], 0.05, 100)
    qr._MP_ROWS_MEMO.clear()  # a new server process
    assert qr.mp_pool_rows(["Li", "O"], 0.05, 100) == first and len(calls) == 1
    files = list((tmp_path / "mp-pool").glob("*.json"))
    assert len(files) == 1 and not list((tmp_path / "mp-pool").glob("*.tmp"))
    data = json.loads(files[0].read_text(encoding="utf-8"))
    files[0].write_text(json.dumps({**data, "time": data["time"] - qr.MP_MEMO_TTL_S - 1}), encoding="utf-8")
    qr._MP_ROWS_MEMO.clear()
    qr.mp_pool_rows(["Li", "O"], 0.05, 100)
    assert len(calls) == 2  # expired: asked again
    qr.mp_pool_rows(["Li", "O"], 0.05, 50)
    assert len(calls) == 3  # another query is another file
    qr._MP_ROWS_MEMO.clear()


def test_a_saved_identification_keeps_the_ranking_it_was_accepted_from(tmp_path, monkeypatch):
    """"Save identification" finds the finished job of the same pattern that ranked the accepted
    phases; the stored ranking stands in for a new one only for the same inputs and while the
    structures' sticks are cached."""
    from types import SimpleNamespace

    from dara.server import quick_rank_router as router_module

    monkeypatch.setenv("DARA_SERVER_MONTYDB_PATH", str(tmp_path / "srv" / "montydb"))
    monkeypatch.setenv("DARA_STICK_CACHE_DIR", str(tmp_path / "sticks"))
    cif = tmp_path / "a.cif"
    cif.write_text(FETCH_CIF)
    monkeypatch.setattr(qr, "simulate_reflections",
                        lambda path, lam, rng: (np.array([20.0, 30.0]), np.array([100.0, 50.0]), np.array([4.4, 3.0])))
    qr.simulate_sticks("cod:1", cif, L1, (14.0, 86.0))  # cached as the ranking leaves it
    pattern = SimpleNamespace(angles=[20.0, 50.0, 80.0], intensities=[1.0, 2.0, 3.0])
    params = {"angles": [20.0, 50.0, 80.0], "intensities": [1.0, 2.0, 3.0], "wavelength": "Cu", "wmin": None,
              "wmax": None, "excluded_ranges": None, "elements": ["Li", "O"], "use_mp": True, "library_ids": []}
    result = {"ranking": [{"source": "cod:1"}], "combination": [{"source": "cod:1"}], "caveats": []}
    cand = qr.Candidate(source="cod:1", formula="Li2O", spacegroup=225, path=cif)
    router_module._JOBS.clear()
    router_module._JOBS["j"] = {"status": "done", "candidates": [cand], "cancel": threading.Event(), "params": params,
                                "result": result}
    job = router_module.done_job_for(pattern, ["cod:1"])
    assert job is router_module._JOBS["j"] and router_module.done_job_for(pattern, ["cod:2"]) is None
    uuid = "12345678-1234-5678-1234-567812345678"
    router_module.store_ranking(uuid, job["params"], {**result, "_candidates": [cand], "status": "done"}, [cand])
    result_back, candidates = router_module.stored_ranking(uuid, params)
    assert result_back == result and [c.source for c in candidates] == ["cod:1"] and candidates[0].sticks is not None
    # a row kept before rows carried shift_at_limit gets it on the way back
    router_module.store_ranking(uuid, params, {**result, "ranking": [{"source": "cod:1", "shift": -0.45}]}, [cand])
    assert router_module.stored_ranking(uuid, params)[0]["ranking"] == [
        {"source": "cod:1", "shift": -0.45, "shift_at_limit": True}]
    router_module.store_ranking(uuid, job["params"], {**result, "_candidates": [cand], "status": "done"}, [cand])
    assert router_module.stored_ranking(uuid, {**params, "use_mp": False}) is None  # other inputs
    kept = router_module.stored_ranking
    router_module._JOBS.clear()
    view = asyncio.run(router_module._start_and_wait(params, ["k"], stored=lambda: kept(uuid, params)))
    assert view["status"] == "done" and view["combination"] == result["combination"]
    router_module._JOBS.clear()


def test_sticks_simulated_in_processes_match_the_serial_ones(fetch_caches, monkeypatch):
    import shutil

    from dara.search import prefilter

    tmp, use_index = fetch_caches
    monkeypatch.setattr(qr, "simulate_reflections", prefilter.simulate_reflections)  # the workers' function
    data = Path(__file__).parent / "test_data"
    codes = {"1000001": "BiFeO3", "1000002": "Bi2Fe4O9"}
    use_index(list(codes))
    (tmp / "cod").mkdir()
    for code, name in codes.items():
        shutil.copy(data / f"{name}.cif", tmp / "cod" / f"{code}.cif")
    monkeypatch.setattr(qr, "PARALLEL_STICKS_MIN", 1)
    serial_simulate = qr.simulate_sticks
    monkeypatch.setattr(qr, "simulate_sticks", None)  # this process must not simulate
    parallel = qr.build_pool(["Li", "O"], [], L1, (10.0, 86.0), use_mp=False)
    monkeypatch.setattr(qr, "simulate_sticks", serial_simulate)
    assert parallel.simulated == 2 and parallel.cached == 0 and len(parallel.candidates) == 2
    shutil.rmtree(tmp / "stick")
    monkeypatch.setattr(qr, "PARALLEL_STICKS_MIN", 10**9)
    serial = qr.build_pool(["Li", "O"], [], L1, (10.0, 86.0), use_mp=False)
    for a, b in zip(parallel.candidates, serial.candidates):
        assert a.source == b.source
        for x, y in zip(a.sticks, b.sticks):
            np.testing.assert_array_equal(x, y)


def test_lost_compounds_get_an_mp_stand_in_or_a_row_without_structure(fetch_caches, monkeypatch):
    """A compound whose COD CIF cannot be used is not dropped: an MP structure of the formula stands
    in (same space group first), else it is listed with the reason (decision 3)."""
    import json

    from dara import structure_db, structure_library

    tmp, _ = fetch_caches

    class FakeDB:
        preparsed_info = {"Li-O": [("Li2O", "1000001", 225, 0.0), ("Li2O2", "1000002", 194, 0.0),
                                   ("LiO2", "1000003", 58, 0.0), ("Li2O", "1000004", 62, 0.0)]}

    monkeypatch.setattr(structure_db, "shared_cod_database", lambda: FakeDB())
    (tmp / "cod").mkdir()
    (tmp / "cod" / "1000001.cif").write_text(FETCH_CIF)
    (tmp / "cod" / "1000004.cif").write_text("not a CIF")
    calls = []
    _fake_cod(monkeypatch, calls, failing={"1000002"})
    monkeypatch.setattr(structure_library, "_read_unavailable", lambda: {"1000003"})  # a COD 404
    mp = tmp / "mp"
    mp.mkdir()
    rows = [  # Li2O2: the 194 structure is preferred over a lower-energy one of another group
        {"material_id": "mp-2", "formula": "Li2O2", "spacegroup": 194, "e_above_hull": 0.02, "theoretical": False},
        {"material_id": "mp-3", "formula": "Li2O2", "spacegroup": 12, "e_above_hull": 0.0, "theoretical": False},
    ]
    for row in rows:
        (mp / f"{row['material_id']}.cif").write_text(FETCH_CIF)
    (mp / "index-queries.json").write_text(json.dumps(rows))
    monkeypatch.setattr(structure_db, "mp_cache_rows", lambda: {r["material_id"]: r for r in rows})

    def simulate(path, lam, rng):
        if "1000004" in str(path):
            raise ValueError("Invalid CIF file with no structures!")
        return np.array([20.0, 30.0]), np.array([100.0, 50.0]), np.array([4.4, 3.0])

    monkeypatch.setattr(qr, "simulate_reflections", simulate)
    pool = qr.build_pool(["Li", "O"], [], L1, (10.0, 86.0), use_mp=False, fetch=True)
    assert calls == ["1000002", "1000002"]  # retried once; the 404 entry is not asked again
    stand_ins = {c.source: c.stand_in_for for c in pool.candidates if c.stand_in_for}
    assert stand_ins == {"mp:mp-2": "cod:1000002"}
    assert sorted((r["source"], r["reason"]) for r in pool.unranked) == [
        ("cod:1000003", "removed from COD"), ("cod:1000004", "unreadable CIF")]
    assert pool.summary()["without_structure"] == 2
    x, y = _pattern([(A_D, A_I, 2000, 1.0)])
    monkeypatch.setattr(qr, "build_pool", lambda *a, **k: pool)
    out = qr.quick_ranking(x, y, elements=["Li", "O"], use_mp=False)
    assert out["unranked"] == pool.unranked
    assert all(row.get("stand_in_for") in (None, "cod:1000002") for row in out["ranking"])


def test_formulas_without_an_mp_stand_in_are_not_asked_again_for_a_day(fetch_caches, monkeypatch):
    """A re-ranking does not ask Materials Project again for a formula it had no structure of (SV3);
    after the memo's lifetime it does. An offline-cache answer or a failed query is not remembered."""
    from dara import known_phases, structure_db

    monkeypatch.setattr(known_phases, "mp_configured", lambda: True)
    monkeypatch.setattr(structure_db, "mp_cache_rows", lambda: {})
    monkeypatch.setattr(qr, "_NO_STAND_IN", {}, raising=False)
    calls, answer = [], {"offline": False, "fail": False}

    def query(self, **kwargs):
        calls.append(kwargs.get("formulas"))
        if answer["fail"]:
            raise ConnectionError("unreachable")
        self.offline_cache_used = int(answer["offline"])
        return []

    monkeypatch.setattr(structure_db.MaterialsProjectDatabase, "_query", query)
    lost = [{"source": "cod:9011573", "formula": "Fe9.5O16", "spacegroup": 186, "reason": "unreadable CIF"}]

    def rank():
        pool = qr.Pool()
        qr._stand_ins(pool, [dict(row) for row in lost], L1, (10.0, 86.0), include_theoretical=False, query=True)
        assert [row["formula"] for row in pool.unranked] == ["Fe9.5O16"]  # still listed without a structure

    rank()
    rank()
    assert calls == [["Fe9.5O16"]]  # one query for two rankings
    qr._NO_STAND_IN["Fe9.5O16"] -= qr.MP_MEMO_TTL_S + 1  # a day later
    rank()
    assert len(calls) == 2
    for case in ("offline", "fail"):
        qr._NO_STAND_IN.clear()
        answer.update(offline=case == "offline", fail=case == "fail")
        before = len(calls)
        rank()
        rank()
        assert len(calls) == before + 2, case


def test_search_match_errors_name_no_exception_class():
    import requests

    from dara.server.quick_rank_router import _error_text

    text = _error_text(requests.exceptions.SSLError("HTTPSConnectionPool(...): certificate verify failed"))
    assert "SSLError" not in text and "internet connection" in text
    assert _error_text(ValueError("Bad pattern.")) == "Bad pattern."


def test_add_symbols_sets_library_cif_source_label(monkeypatch):
    from dara.server import quick_rank_router as router_module, reference_library_router

    monkeypatch.setattr(
        reference_library_router,
        "_read_registry",
        lambda: [{"id": "abc123456789", "filename": "NaCl_custom.cif"}],
    )
    rows = [
        {"source": "lib:abc123456789", "spacegroup": 225},
        {"source": "cod:9004178", "spacegroup": 186},
    ]
    router_module._add_symbols(rows)
    assert rows[0]["source_label"] == "NaCl_custom.cif"
    assert "source_label" not in rows[1]


def test_task_search_match_honors_explicit_null_range_reset(tmp_path, monkeypatch):
    import asyncio
    from types import SimpleNamespace

    from dara.server import api_router, quick_rank_router as router_module

    monkeypatch.setenv("DARA_SERVER_MONTYDB_PATH", str(tmp_path / "montydb"))
    x = np.linspace(10.0, 90.0, 401)
    y = np.ones_like(x)
    pattern = SimpleNamespace(angles=x, intensities=y)
    record = {
        "uuid": "test-uuid-range-reset",
        "job": {"name": "mix.xy", "metadata": {"submission_settings": {"use_cod": True, "use_mp": False, "must_elements": []}}},
    }
    kwargs = {
        "elements": ["Zn", "O"],
        "precursors": [],
        "cif_dbs": [],
        "search_kwargs": {
            "wavelength": "Cu",
            "refinement_params": {
                "wmin": 20.0,
                "wmax": 60.0,
                "excluded_ranges": [[25.0, 27.0]],
            },
        },
    }
    seen = []
    monkeypatch.setattr(api_router, "_saved_task_input", lambda task_id: (record, kwargs, pattern))
    monkeypatch.setattr(router_module, "_mismatch", lambda *a: None)
    monkeypatch.setattr(router_module, "_run", lambda params: seen.append(params) or {"ranking": [], "combination": [], "caveats": []})
    router_module._JOBS.clear()

    async def scenario():
        # Omitted range keeps stored bounds
        await router_module.quick_ranking_task(77, router_module.TaskQuickRankingRequest())
        assert (seen[-1]["wmin"], seen[-1]["wmax"], seen[-1]["excluded_ranges"]) == (20.0, 60.0, [[25.0, 27.0]])
        # Explicit nulls and [] clear stored bounds
        await router_module.quick_ranking_task(
            77,
            router_module.TaskQuickRankingRequest(two_theta_min=None, two_theta_max=None, excluded_ranges=[]),
        )
        assert (seen[-1]["wmin"], seen[-1]["wmax"], seen[-1]["excluded_ranges"]) == (None, None, None)

    asyncio.run(scenario())
