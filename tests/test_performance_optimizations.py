"""Regression and equivalence tests for Stages 1, 2, and 3 performance optimizations."""

from __future__ import annotations

import math
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

from dara import cif2str, hardware
from dara.cif import Cif
from dara.search import prefilter as pf
from dara.search import quick_rank as qr
from dara.search import tree as tree_mod

DATA = Path(__file__).parent / "test_data"


# --------------------------------------------------------------------------- #
# Step 1: adaptive hardware sizing
# --------------------------------------------------------------------------- #
def test_effective_cpu_budget_adapts_to_cores_load_and_memory(monkeypatch):
    monkeypatch.delenv("DARA_MAX_WORKERS", raising=False)
    monkeypatch.delenv("DARA_RAY_NUM_CPUS", raising=False)
    monkeypatch.setattr(hardware, "detect_cpu_count", lambda: 2)
    monkeypatch.setattr(hardware, "_sample_cpu_busy", lambda sample_s=0.05: 0.05)
    monkeypatch.setattr(hardware, "available_memory_gb", lambda: 16.0)
    assert hardware.effective_cpu_budget() == 2

    monkeypatch.setattr(hardware, "detect_cpu_count", lambda: 4)
    assert hardware.effective_cpu_budget() == 3  # reserves 1 core for UI when total >= 4

    monkeypatch.setattr(hardware, "detect_cpu_count", lambda: 24)
    assert hardware.effective_cpu_budget() == 23

    # Heavy live CPU load (75% busy) lowers budget without starving to 0
    monkeypatch.setattr(hardware, "_sample_cpu_busy", lambda sample_s=0.05: 0.75)
    assert hardware.effective_cpu_budget() == 6

    # Low free RAM further caps BGMN concurrency
    monkeypatch.setattr(hardware, "_sample_cpu_busy", lambda sample_s=0.05: 0.0)
    monkeypatch.setattr(hardware, "available_memory_gb", lambda: 0.95)
    assert hardware.effective_cpu_budget() == 3

    # Env override wins
    monkeypatch.setenv("DARA_MAX_WORKERS", "5")
    assert hardware.effective_cpu_budget() == 5


def test_plan_bgmn_concurrency_invariants(monkeypatch):
    monkeypatch.delenv("DARA_BGMN_N_THREADS", raising=False)
    monkeypatch.delenv("DARA_SINGLE_BGMN_THREADS", raising=False)
    for budget in (1, 2, 4, 8, 12, 23):
        for n_jobs in (1, 2, 3, 6, 20):
            parallel, threads = hardware.plan_bgmn_concurrency(n_jobs, budget=budget)
            assert parallel >= 1 and threads >= 1
            assert parallel * threads <= budget
    assert hardware.plan_bgmn_concurrency(2, budget=23) == (2, 8)
    assert hardware.plan_bgmn_concurrency(1, budget=23, max_threads_per_bgmn=None) == (1, 23)
    assert hardware.plan_bgmn_concurrency(1, budget=23) == (1, 8)


def test_process_pool_workers_respects_budget_ram_and_cap(monkeypatch):
    monkeypatch.setattr(hardware, "available_memory_gb", lambda: 16.0)
    assert hardware.process_pool_workers(100, budget=24, max_cap=16) == 16
    assert hardware.process_pool_workers(3, budget=24, max_cap=16) == 3
    monkeypatch.setattr(hardware, "available_memory_gb", lambda: 1.5)
    assert hardware.process_pool_workers(10, budget=24, memory_per_worker_gb=0.25) == 4


# --------------------------------------------------------------------------- #
# Step 2: cif2str fast Wyckoff evaluator & template cache
# --------------------------------------------------------------------------- #
def test_wyckoff_fast_eval_matches_asteval_for_all_spg_expressions():
    from asteval import Interpreter

    spg_db = cif2str._load_spg_db()
    seen = set()
    for entry in spg_db.values():
        for setting in entry.get("settings", []):
            for wyck in setting.get("wyckoffs", {}).values():
                for notation in wyck.get("std_notations", []):
                    for expr in notation.split(" "):
                        seen.add(expr)
    x, y, z = 0.137, 0.291, 0.423
    for expr in sorted(seen):
        fast = cif2str._eval_wyckoff_expr(expr, x, y, z)
        ref = Interpreter(use_numpy=False, symtable={"x": x, "y": y, "z": z}).eval(expr)
        assert math.isclose(fast, ref, rel_tol=1e-12, abs_tol=1e-12), expr


def test_cif2str_template_cache_does_not_leak_custom_params(tmp_path):
    cif_path = DATA / "BiFeO3.cif"
    out_a = cif2str.cif2str(
        cif_path, working_dir=tmp_path, lattice_range=0.02,
        custom_params_map={"*": {"TDS": "0.050000"}},
    )
    text_a = out_a.read_text(encoding="utf-8")
    out_b = cif2str.cif2str(cif_path, working_dir=tmp_path, lattice_range=0.05)
    text_b = out_b.read_text(encoding="utf-8")
    assert "TDS=0.050000" in text_a
    assert "TDS=0.050000" not in text_b
    assert "TDS=0.010000" in text_b
    # Repeating with same parameters gives identical body (excluding timestamp comment)
    out_b2 = cif2str.cif2str(cif_path, working_dir=tmp_path, lattice_range=0.05)
    assert out_b2.read_text(encoding="utf-8").splitlines()[1:] == text_b.splitlines()[1:]


# --------------------------------------------------------------------------- #
# Step 4: prefilter fast interp, precomputed geometry & stick cache
# --------------------------------------------------------------------------- #
def test_fast_interp_matches_np_interp():
    angles = np.linspace(10.0, 90.0, 8001)
    values = np.sin(angles * 0.3) * 1000.0 + 50.0
    step = float(angles[1] - angles[0])
    queries = np.array([5.0, 10.0, 10.005, 33.337, 89.999, 90.0, 95.0])
    np.testing.assert_allclose(
        pf._fast_interp(queries, angles, values, step),
        np.interp(queries, angles, values),
        rtol=0.0,
        atol=1e-9,
    )


def test_candidate_bound_geom_matches_direct():
    L1 = 1.540598
    x = np.arange(10.0, 90.0, 0.01)
    y = 100.0 + 10000.0 * np.exp(-0.5 * ((x - 30.0) / 0.05) ** 2) + 8000.0 * np.exp(-0.5 * ((x - 45.0) / 0.05) ** 2)
    profile = pf.observed_profile(x, y)
    assert profile.uniform_step is not None
    tth = np.array([22.0, 30.0, 45.0, 58.0, 70.0])
    inten = np.array([30.0, 100.0, 80.0, 25.0, 20.0])
    d = L1 / (2.0 * np.sin(np.radians(tth / 2.0)))
    direct = pf.candidate_bound(profile, tth, inten, d, wavelength_a=L1, top_k=10)
    geom = pf.prepare_candidate_geometry(profile, tth, inten, d, wavelength_a=L1)
    reused = pf.candidate_bound(profile, tth, inten, d, wavelength_a=L1, top_k=10, geom=geom)
    assert reused == direct


def test_prefilter_simulate_all_reuses_stick_cache(tmp_path, monkeypatch):
    monkeypatch.setenv("DARA_STICK_CACHE_DIR", str(tmp_path))
    qr._MEMO.clear()
    qr._write_sticks(
        qr.stick_path("cod:12345", 1.540598),
        1.0, 90.0, False,
        np.array([20.0, 30.0, 40.0]),
        np.array([100.0, 50.0, 30.0]),
        np.array([4.43, 2.97, 2.25]),
    )
    called = []
    monkeypatch.setattr(pf, "simulate_reflections", lambda *a, **kw: called.append(a))
    out = pf._simulate_all(
        [Path("ZnO_186_(cod_12345)-0.cif")],
        1.540598,
        (10.0, 80.0),
        simulate=None,
        parallel=False,
        config=pf.PrefilterConfig(),
    )
    assert called == []
    assert "ZnO_186_(cod_12345)-0" in out
    assert isinstance(out["ZnO_186_(cod_12345)-0"], tuple)


# --------------------------------------------------------------------------- #
# Step 5: Branch-and-Bound equivalence & single-pass must_auto
# --------------------------------------------------------------------------- #
def test_branch_and_bound_matches_unpruned_greedy_ranking():
    L1, L2 = 1.540598, 1.544426
    x = np.arange(10.0, 80.0, 0.01)
    y = np.full_like(x, 50.0)
    sig2 = (0.1 / 2.3548) ** 2

    def add_phase(ds, rels, amp):
        nonlocal y
        for lam, w in ((L1, 1.0), (L2, 0.5)):
            for d, r in zip(ds, rels):
                tt = 2.0 * np.degrees(np.arcsin(lam / (2.0 * d)))
                y = y + w * amp * r * np.exp(-((x - tt) ** 2) / (2.0 * sig2))

    p1 = ([4.10, 3.20, 2.71, 2.45, 2.10, 1.83], [1.0, 0.5, 0.8, 0.3, 0.6, 0.25])
    p2 = ([5.30, 3.55, 2.95, 2.30, 1.95], [0.7, 1.0, 0.5, 0.65, 0.35])
    add_phase(*p1, 2000.0)
    add_phase(*p2, 900.0)

    def make_cand(src, formula, ds, rels, sg):
        d_arr = np.asarray(ds, float)
        tt = 2.0 * np.degrees(np.arcsin(L1 / (2.0 * d_arr)))
        return qr.Candidate(src, formula, sg, Path("x.cif"), sticks=pf._merge_reflections(tt, np.asarray(rels) * 100.0, d_arr, 0.1))

    cands = [
        make_cand("cod:1", "Aa", *p1, 1),
        make_cand("cod:2", "Bb", *p2, 2),
        *[make_cand(f"cod:{10 + i}", f"D{i}", [3.8 - i * 0.07, 2.6 - i * 0.03, 1.7 + i * 0.02], [1.0, 0.8, 0.6], 3 + i) for i in range(15)],
    ]
    with_bb = qr.rank(x, y, cands, wavelength="Cu")
    ctx, _ = qr._context(x, y, wavelength="Cu", wmin=None, wmax=None, excluded_ranges=None)
    # Compare step-1 masked scoring pruned vs unpruned
    lines = qr._line_positions(ctx, cands[0], qr._score(ctx, cands[0]), qr.MASK_REL)
    masked = qr._masked(ctx, lines)
    qr._subtract(masked, qr._score(ctx, cands[0])["model"])
    geoms = {id(c): pf.prepare_candidate_geometry(masked.profile, *c.sticks, wavelength_a=L1, excluded_ranges=masked.profile.excluded, config=qr.CONFIG) for c in cands}
    areas = {id(c): qr._unit_area(masked, geoms[id(c)]) for c in cands}
    hint = {id(c): 1.0 if c.formula == "Bb" else 0.1 for c in cands}
    pruned = qr._score_rows(masked, cands, {("Aa", 1)}, flags=False, geoms=geoms, unit_areas=areas, order_hint=hint, named=set())
    plain = qr._score_rows(masked, cands, {("Aa", 1)}, flags=False)
    assert pruned[0]["candidate"].formula == plain[0]["candidate"].formula == "Bb"
    assert [c["formula"] for c in with_bb["combination"]][:2] == ["Aa", "Bb"]


# --------------------------------------------------------------------------- #
# Step 3: scipy group_phases equivalence & zero-Ray paths
# --------------------------------------------------------------------------- #
def test_group_phases_scipy_clusters_similar_and_distinct(monkeypatch):
    from dara.refine import RefinementPhase

    def fake_res(stem, peaks):
        import pandas as pd

        return SimpleNamespace(
            peak_data=pd.DataFrame(peaks, columns=["phase", "2theta", "intensity"]),
            lst_data=SimpleNamespace(
                rho=1.0,
                phases_results={stem: SimpleNamespace(a=0.4, b=0.4, c=0.4, gewicht=1.0, B1=0.0)},
            ),
        )

    p1 = RefinementPhase(path=Path("A_1_(cod_1)-0.cif"))
    p2 = RefinementPhase(path=Path("A_1_(cod_2)-0.cif"))
    p3 = RefinementPhase(path=Path("B_1_(cod_3)-0.cif"))
    monkeypatch.setattr(tree_mod, "calculate_fom_and_strain", lambda ph, res: (1.0, 0.0))
    all_res = {
        p1: fake_res(p1.path.stem, [(p1.path.stem, 20.0, 100.0), (p1.path.stem, 40.0, 50.0)]),
        p2: fake_res(p2.path.stem, [(p2.path.stem, 20.0, 100.0), (p2.path.stem, 40.0, 50.0)]),
        p3: fake_res(p3.path.stem, [(p3.path.stem, 33.0, 100.0), (p3.path.stem, 55.0, 80.0)]),
    }
    grouped = tree_mod.group_phases(all_res, distance_threshold=0.1)
    assert grouped[p1]["group_id"] == grouped[p2]["group_id"]
    assert grouped[p1]["group_id"] != grouped[p3]["group_id"]


def test_zero_ray_batch_refinement_and_screen_phases(monkeypatch):
    from dara.refine import RefinementPhase

    monkeypatch.setattr(tree_mod, "_ray_active", lambda: False)
    seen_threads = []

    def fake_refine(pattern, phases, wavelength="Cu", instrument_profile=None, phase_params=None, refinement_params=None, bgmn_timeout=None, **kw):
        seen_threads.append(refinement_params.get("n_threads"))
        return SimpleNamespace(lst_data=SimpleNamespace(rpb=1.0, rwp=5.0))

    monkeypatch.setattr(tree_mod, "do_refinement_no_saving", fake_refine)
    monkeypatch.setattr(tree_mod, "plan_bgmn_concurrency", lambda n: (2, 4))
    out = tree_mod.batch_refinement(Path("p.xy"), [[RefinementPhase(path=Path("A.cif"))], [RefinementPhase(path=Path("B.cif"))]])
    assert len(out) == 2 and seen_threads == [4, 4]


# --------------------------------------------------------------------------- #
# Step 6: Stage 3 direct known-phase fast path guard & fallback
# --------------------------------------------------------------------------- #
def test_can_use_direct_known_refinement_guards(monkeypatch):
    from dara import jobs

    monkeypatch.delenv("DARA_DIRECT_KNOWN_REFINEMENT", raising=False)
    assert jobs._can_use_direct_known_refinement(
        "known_mixture", ["Bi2O3_14_(cod_9012546)", "Nb16.8O42_55_(cod_2106534)"],
        [Path("Bi2O3_14_(cod_9012546).cif"), Path("Nb16.8O42_55_(cod_2106534).cif")],
        max_phases=2, run_final_refinement=True,
    )
    assert jobs._can_use_direct_known_refinement(
        "known_mixture", ["Zn(FeO2)2_227_(cod_9005111)", "ZnO_186_(cod_9004178)"],
        [Path("Zn(FeO2)2_227_(cod_9005111).cif"), Path("ZnO_186_(cod_9004178).cif")],
        max_phases=2, run_final_refinement=True,
    )
    # Competing spinels (same SG 227, shared elements)
    assert not jobs._can_use_direct_known_refinement(
        "known_mixture", ["Mn9.544Cr14.456O32_227_(cod_9005291)", "MnCr2O4_227_(cod_9012051)"],
        [Path("Mn9.544Cr14.456O32_227_(cod_9005291).cif"), Path("MnCr2O4_227_(cod_9012051).cif")],
        max_phases=2, run_final_refinement=True,
    )
    # Same SG 225 and shared Cl
    assert not jobs._can_use_direct_known_refinement(
        "known_mixture", ["NaCl_225_(cod_5)-0", "KCl_225_(cod_6)-0"],
        [Path("NaCl_225_(cod_5)-0.cif"), Path("KCl_225_(cod_6)-0.cif")],
        max_phases=2, run_final_refinement=True,
    )
    # Explicit env kill-switch
    monkeypatch.setenv("DARA_DIRECT_KNOWN_REFINEMENT", "off")
    assert not jobs._can_use_direct_known_refinement(
        "known_mixture", ["ZnO_186_(cod_9004178)"], [Path("ZnO_186_(cod_9004178).cif")],
        max_phases=1, run_final_refinement=True,
    )


def test_direct_known_refinement_falls_back_when_rwp_too_high(monkeypatch, tmp_path):
    from test_runtime_budget import FakeRefinement, FakeResult, run_job, salt

    monkeypatch.delenv("DARA_DIRECT_KNOWN_REFINEMENT", raising=False)
    cif = Cif.from_str(salt("Zn", 4.0))
    cif.filename = "ZnO_186_(cod_9004178)-0"

    def fake_search(by_stem):
        return [FakeResult([by_stem["ZnO_186_(cod_9004178)-0"]])]

    # Good Rwp (<= 25%): direct fast path skips search_phases completely
    doc_ok, cap_ok = run_job(
        monkeypatch, tmp_path, write_formulas=True, search_returns=fake_search,
        make_kwargs={"analysis_mode": "known_mixture", "precursors": ["ZnO"], "fixed_phase_cifs": [cif]},
        refinement_factory=lambda phases: FakeRefinement(4.2),
    )
    assert doc_ok.search_summary.get("direct_known_refinement") is True
    assert "searched" not in cap_ok

    # Bad Rwp (> 25%): direct fast path falls back to full search_phases
    fb_dir = tmp_path / "fb"
    fb_dir.mkdir()
    doc_fb, cap_fb = run_job(
        monkeypatch, fb_dir, write_formulas=True, search_returns=fake_search,
        make_kwargs={"analysis_mode": "known_mixture", "precursors": ["ZnO"], "fixed_phase_cifs": [cif]},
        refinement_factory=lambda phases: FakeRefinement(35.0),
    )
    assert not doc_fb.search_summary.get("direct_known_refinement")
    assert cap_fb.get("searched") == ["ZnO_186_(cod_9004178)-0"]


# --------------------------------------------------------------------------- #
# Pass 2: weighted-core screening pool, tier plan, volume dedup, lazy jobflow
# --------------------------------------------------------------------------- #
def test_core_budget_pool_backfill_priority_and_cancel():
    import threading

    pool = tree_mod._CoreBudgetPool(10)
    assert pool.acquire(8)
    # 2 tokens left: a 4-token waiter blocks while a 2-token waiter can backfill immediately.
    got_four = threading.Event()
    got_two = threading.Event()

    def wait_four():
        assert pool.acquire(4)
        got_four.set()
        pool.release(4)

    t4 = threading.Thread(target=wait_four)
    t4.start()
    while not pool._waiters:
        pass
    assert pool.acquire(2)
    got_two.set()
    assert got_two.is_set() and not got_four.is_set()
    pool.release(2)
    pool.release(8)
    t4.join(timeout=2.0)
    assert got_four.is_set()

    # Heavy waiter gets priority over a light waiter when enough tokens become free.
    assert pool.acquire(10)
    order: list[str] = []
    heavy_entered = threading.Event()
    light_entered = threading.Event()

    def wait_heavy():
        heavy_entered.set()
        assert pool.acquire(8)
        order.append("heavy")
        pool.release(8)

    def wait_light():
        light_entered.set()
        assert pool.acquire(2)
        order.append("light")
        pool.release(2)

    th = threading.Thread(target=wait_heavy)
    tl = threading.Thread(target=wait_light)
    th.start()
    heavy_entered.wait(timeout=1.0)
    while len(pool._waiters) < 1:
        pass
    tl.start()
    light_entered.wait(timeout=1.0)
    while len(pool._waiters) < 2:
        pass
    pool.release(10)
    th.join(timeout=2.0)
    tl.join(timeout=2.0)
    assert order == ["heavy", "light"]

    # Cancelled waiter exits cleanly without deadlock.
    assert pool.acquire(10)
    ev = threading.Event()
    result: list[bool] = []

    def wait_cancel():
        result.append(pool.acquire(4, cancel_event=ev))

    tc = threading.Thread(target=wait_cancel)
    tc.start()
    while not pool._waiters:
        pass
    ev.set()
    pool.wake_all()
    tc.join(timeout=2.0)
    assert result == [False]
    pool.release(10)


def test_screening_phase_plan_tiers_and_env_override(monkeypatch):
    monkeypatch.delenv("DARA_BGMN_N_THREADS", raising=False)
    monkeypatch.delenv("DARA_SCREENING_ITMAX", raising=False)
    monkeypatch.delenv("DARA_HEAVY_SCREENING_ITMAX", raising=False)
    monkeypatch.delenv("DARA_MEDIUM_SCREENING_ITMAX", raising=False)

    assert tree_mod._screening_phase_plan(900, budget=23, base_threads=2, caller_params={}) == (8, 25)
    assert tree_mod._screening_phase_plan(900, budget=6, base_threads=2, caller_params={}) == (3, 25)
    assert tree_mod._screening_phase_plan(238, budget=23, base_threads=2, caller_params={}) == (4, 35)
    assert tree_mod._screening_phase_plan(170, budget=23, base_threads=2, caller_params={}) == (4, 45)
    assert tree_mod._screening_phase_plan(100, budget=23, base_threads=2, caller_params={}) == (2, 45)
    assert tree_mod._screening_phase_plan(900, budget=23, base_threads=2, caller_params={"itmax": 50}) == (8, None)

    monkeypatch.setenv("DARA_SCREENING_ITMAX", "off")
    assert tree_mod._screening_phase_plan(900, budget=23, base_threads=2, caller_params={}) == (8, None)
    assert tree_mod._screening_phase_plan(238, budget=23, base_threads=2, caller_params={}) == (4, None)
    assert tree_mod._screening_phase_plan(100, budget=23, base_threads=2, caller_params={}) == (2, None)


def test_phase_equivalence_ids_collapses_broken_cifs_by_volume_only(tmp_path):
    from dara.jobs import _phase_equivalence_ids
    from dara.search.candidate_cost import cif_cell_volume

    valid_cif = tmp_path / "V2O5_59_(cod_1)-0.cif"
    broken_cif = tmp_path / "V4O9.76_59_(cod_2).cif"
    diff_vol_cif = tmp_path / "V4O9.90_59_(cod_3).cif"
    missing_cif = tmp_path / "V4O9.99_59_(cod_4).cif"

    valid_cif.write_text(
        "data_v2o5\n"
        "_cell_length_a 11.51\n_cell_length_b 3.56\n_cell_length_c 4.37\n"
        "_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 90\n"
        "_cell_volume 179.05\n"
        "_symmetry_space_group_name_H-M 'P m m n'\n"
        "loop_\n_atom_site_label\n_atom_site_type_symbol\n_atom_site_fract_x\n"
        "_atom_site_fract_y\n_atom_site_fract_z\n_atom_site_occupancy\n"
        "V1 V 0.0 0.0 0.0 1.0\nO1 O 0.5 0.5 0.5 1.0\n",
        encoding="utf-8",
    )
    # Invalid occupancy > 1 forces pymatgen parse failure; volume matches within 0.3%.
    broken_cif.write_text(
        "data_v4o9\n"
        "_cell_length_a 11.52\n_cell_length_b 3.56\n_cell_length_c 4.37\n"
        "_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 90\n"
        "_cell_volume 179.42(5)\n"
        "loop_\n_atom_site_label\n_atom_site_type_symbol\n_atom_site_fract_x\n"
        "_atom_site_fract_y\n_atom_site_fract_z\n_atom_site_occupancy\n"
        "V1 V 0.0 0.0 0.0 1.2\nO1 O 0.5 0.5 0.5 1.2\n",
        encoding="utf-8",
    )
    # No _cell_volume line: tests length/angle fallback, and volume differs by > 3%.
    diff_vol_cif.write_text(
        "data_v4o9_big\n"
        "_cell_length_a 12.50\n_cell_length_b 3.56\n_cell_length_c 4.37\n"
        "_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 90\n"
        "loop_\n_atom_site_label\n_atom_site_type_symbol\n_atom_site_fract_x\n"
        "_atom_site_fract_y\n_atom_site_fract_z\n_atom_site_occupancy\n"
        "V1 V 0.0 0.0 0.0 1.2\nO1 O 0.5 0.5 0.5 1.2\n",
        encoding="utf-8",
    )
    assert cif_cell_volume(broken_cif) == pytest.approx(179.42, abs=1e-4)
    assert cif_cell_volume(diff_vol_cif) == pytest.approx(12.50 * 3.56 * 4.37, abs=1e-2)
    assert cif_cell_volume(missing_cif) is None

    slot = tuple(SimpleNamespace(path=p) for p in (valid_cif, broken_cif, diff_vol_cif, missing_cif))
    ids = _phase_equivalence_ids([SimpleNamespace(phases=(slot,))])
    assert ids[valid_cif] == ids[broken_cif]
    assert ids[diff_vol_cif] != ids[valid_cif]
    assert ids[missing_cif] != ids[valid_cif]


def test_equivalence_merges_oxidation_states_and_prefers_stoichiometric(tmp_path):
    from dara.jobs import _distinct_phase_combinations, _phase_equivalence_ids

    neutral = tmp_path / "Bi2O3_14_(cod_1)-0.cif"
    charged = tmp_path / "Bi2O3_14_(cod_2)-0.cif"
    stoich = tmp_path / "V2O5_59_(cod_3)-0.cif"
    disordered = tmp_path / "V3.5206O9.64556_59_(cod_4).cif"

    neutral.write_text(
        "data_bi2o3_n\n"
        "_cell_length_a 5.849\n_cell_length_b 8.166\n_cell_length_c 7.510\n"
        "_cell_angle_alpha 90\n_cell_angle_beta 113.0\n_cell_angle_gamma 90\n"
        "_cell_volume 330.15\n"
        "_symmetry_space_group_name_H-M 'P 21/c'\n"
        "loop_\n_atom_site_label\n_atom_site_type_symbol\n_atom_site_fract_x\n"
        "_atom_site_fract_y\n_atom_site_fract_z\n_atom_site_occupancy\n"
        "Bi1 Bi 0.1 0.2 0.3 1.0\nO1 O 0.4 0.5 0.6 1.0\n",
        encoding="utf-8",
    )
    charged.write_text(
        "data_bi2o3_c\n"
        "_cell_length_a 5.830\n_cell_length_b 8.140\n_cell_length_c 7.480\n"
        "_cell_angle_alpha 90\n_cell_angle_beta 67.07\n_cell_angle_gamma 90\n"
        "_cell_volume 326.92\n"
        "_symmetry_space_group_name_H-M 'P 21/c'\n"
        "loop_\n_atom_site_label\n_atom_site_type_symbol\n_atom_site_fract_x\n"
        "_atom_site_fract_y\n_atom_site_fract_z\n_atom_site_occupancy\n"
        "Bi1 Bi3+ 0.1 0.2 0.3 1.0\nO1 O2- 0.4 0.5 0.6 1.0\n",
        encoding="utf-8",
    )
    stoich.write_text(
        "data_v2o5\n"
        "_cell_length_a 11.51\n_cell_length_b 3.56\n_cell_length_c 4.37\n"
        "_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 90\n"
        "_cell_volume 179.21\n"
        "_symmetry_space_group_name_H-M 'P m m n'\n"
        "loop_\n_atom_site_label\n_atom_site_type_symbol\n_atom_site_fract_x\n"
        "_atom_site_fract_y\n_atom_site_fract_z\n_atom_site_occupancy\n"
        "V1 V 0.0 0.0 0.0 1.0\nO1 O 0.5 0.5 0.5 1.0\n",
        encoding="utf-8",
    )
    disordered.write_text(
        "data_v2o5_dis\n"
        "_cell_length_a 11.52\n_cell_length_b 3.56\n_cell_length_c 4.37\n"
        "_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 90\n"
        "_cell_volume 179.51\n"
        "_symmetry_space_group_name_H-M 'P m m n'\n"
        "loop_\n_atom_site_label\n_atom_site_type_symbol\n_atom_site_fract_x\n"
        "_atom_site_fract_y\n_atom_site_fract_z\n_atom_site_occupancy\n"
        "V1 V 0.0 0.0 0.0 0.88\nO1 O 0.5 0.5 0.5 0.96\n",
        encoding="utf-8",
    )

    res = SimpleNamespace(
        phases=(
            (SimpleNamespace(path=neutral), SimpleNamespace(path=charged)),
            (SimpleNamespace(path=disordered), SimpleNamespace(path=stoich)),
        ),
        foms=((0.8, 0.9), (0.95, 0.85)),
        lattice_strains=((0.0, 0.0), (0.0, 0.0)),
        refinement_result=SimpleNamespace(lst_data=SimpleNamespace(rwp=6.2)),
    )
    ids = _phase_equivalence_ids([res])
    assert ids[neutral] == ids[charged]
    assert ids[stoich] == ids[disordered]

    hyps = _distinct_phase_combinations([res], limit=5)
    assert len(hyps) == 1
    chosen = {item[0].path for item in hyps[0][1]}
    assert stoich in chosen and disordered not in chosen
    assert charged in chosen


def test_final_refinement_skips_dominated_screening_hypotheses(monkeypatch, tmp_path):
    from test_runtime_budget import FakeRefinement, FakeResult, run_job, salt

    files = {
        "ZnO_186_(cod_1)-0": salt("Zn", 4.0),
        "MgO_225_(cod_2)-0": salt("Mg", 4.2),
        "CaO_225_(cod_3)-0": salt("Ca", 4.8),
    }

    def fake_search(by_stem):
        return [
            FakeResult([by_stem["ZnO_186_(cod_1)-0"]], rwp=6.2),
            FakeResult([by_stem["MgO_225_(cod_2)-0"]], rwp=6.4),
            FakeResult([by_stem["CaO_225_(cod_3)-0"]], rwp=12.5),
        ]

    doc, _ = run_job(
        monkeypatch,
        tmp_path,
        files=files,
        search_returns=fake_search,
        refinement_factory=lambda phases: FakeRefinement(6.0),
    )
    assert doc.search_summary["selected_for_final_refinement"] == 2
    assert doc.search_summary["final_refinement_attempted"] == 2
    refined_names = [
        group[0].filename for group_list, _ in doc.results for group in group_list
    ]
    assert "ZnO_186_(cod_1)-0" in refined_names
    assert "MgO_225_(cod_2)-0" in refined_names
    assert "CaO_225_(cod_3)-0" not in refined_names


def test_worker_import_skips_ray_and_jobflow():
    import os
    import subprocess
    import sys

    env = {**os.environ, "PYTHONPATH": str(Path(__file__).resolve().parents[1] / "src")}
    proc = subprocess.run(
        [sys.executable, "-c", "import sys, dara.server.worker; print('ray=' + str('ray' in sys.modules) + ',jobflow=' + str('jobflow' in sys.modules))"],
        capture_output=True,
        text=True,
        env=env,
        check=True,
    )
    assert proc.stdout.strip().endswith("ray=False,jobflow=False")


def test_final_refinement_omits_itmax_by_default_and_honors_env_override(monkeypatch, tmp_path):
    from dara import jobs
    from test_runtime_budget import FakeRefinement, FakeResult, run_job, salt

    assert jobs.FINAL_REFINEMENT_ITMAX is None
    monkeypatch.delenv("DARA_FINAL_ITMAX", raising=False)
    files = {"ZnO_186_(cod_1)-0": salt("Zn", 4.0)}

    def fake_search(by_stem):
        return [FakeResult([by_stem["ZnO_186_(cod_1)-0"]], rwp=6.0)]

    default_dir = tmp_path / "default"
    default_dir.mkdir()
    _, cap_default = run_job(
        monkeypatch,
        default_dir,
        files=files,
        search_returns=fake_search,
        refinement_factory=lambda phases: FakeRefinement(5.1),
    )
    assert cap_default["refinements"]
    assert "itmax" not in (cap_default["refinements"][0].get("refinement_params") or {})

    monkeypatch.setenv("DARA_FINAL_ITMAX", "60")
    env_dir = tmp_path / "env"
    env_dir.mkdir()
    _, cap_env = run_job(
        monkeypatch,
        env_dir,
        files=files,
        search_returns=fake_search,
        refinement_factory=lambda phases: FakeRefinement(5.1),
    )
    assert cap_env["refinements"]
    assert cap_env["refinements"][0]["refinement_params"]["itmax"] == 60


def test_final_refinement_recovers_with_conservative_b1_on_rwp_regression(monkeypatch, tmp_path):
    from test_runtime_budget import FakeRefinement, FakeResult, run_job, salt

    files = {"ZnO_186_(cod_1)-0": salt("Zn", 4.0)}

    def fake_search(by_stem):
        return [FakeResult([by_stem["ZnO_186_(cod_1)-0"]], rwp=5.9)]

    # Regression (21.2 > 5.9 + 3.0) triggers one recovery refit with b1=0_0^0.005 and keeps 5.1.
    def regressed_factory(phases, call_counter=[]):
        call_counter.append(1)
        return FakeRefinement(21.2 if len(call_counter) == 1 else 5.1)

    rec_dir = tmp_path / "recover"
    rec_dir.mkdir()
    doc_rec, cap_rec = run_job(
        monkeypatch,
        rec_dir,
        files=files,
        search_returns=fake_search,
        refinement_factory=lambda phases: regressed_factory(phases),
    )
    assert len(cap_rec["refinements"]) == 2
    saved_phase_params = (next(rec_dir.glob("0_best_rwp_*")) / "phase_params.json").read_text(encoding="utf-8")
    assert '"b1": "0_0^0.005"' in saved_phase_params
    assert doc_rec.best_rwp == pytest.approx(5.1)

    # Normal fit (5.5 <= 5.9 + 3.0) does not retry.
    ok_dir = tmp_path / "ok"
    ok_dir.mkdir()
    doc_ok, cap_ok = run_job(
        monkeypatch,
        ok_dir,
        files=files,
        search_returns=fake_search,
        refinement_factory=lambda phases: FakeRefinement(5.5),
    )
    assert len(cap_ok["refinements"]) == 1
    assert doc_ok.best_rwp == pytest.approx(5.5)
