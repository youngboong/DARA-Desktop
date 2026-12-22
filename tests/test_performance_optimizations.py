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
