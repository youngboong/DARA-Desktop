"""Tests for Track A: must_elements filtering, direct phase search/overlay, arbitrary 2theta
peak lookup, and Sequential Series Rietveld handoff."""

from __future__ import annotations

import asyncio
import io
import json
import shutil
import threading
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
from fastapi import FastAPI, HTTPException, UploadFile
from maggma.stores import MontyStore
from pymatgen.core import Lattice, Structure

from dara.cif import Cif
from dara.search import quick_rank as qr
from dara.search.prefilter import _merge_reflections
from dara.server import api_router, quick_rank_router, series_router, worker

DATA = Path(__file__).parent / "test_data"
L1, L2 = 1.540598, 1.544426


def _two_theta(d, scale=1.0, lam=L1):
    return 2.0 * np.degrees(np.arcsin(lam / (2.0 * scale * np.asarray(d, float))))


def _pattern(phases, fwhm=0.1, seed=0):
    x = np.arange(10.0, 80.0, 0.01)
    y = 50.0 + 0.2 * (80.0 - x)
    sig2 = (fwhm / 2.3548) ** 2
    for d, rel, amount, scale in phases:
        for lam, weight in ((L1, 1.0), (L2, 0.5)):
            for t, h in zip(_two_theta(d, scale, lam), rel):
                y = y + weight * amount * h * np.exp(-((x - t) ** 2) / (2.0 * sig2))
    rng = np.random.default_rng(seed)
    return x, rng.poisson(y).astype(float)


def _cand(source, formula, d, rel, sg=1):
    d = np.asarray(d, float)
    tt = _two_theta(d)
    return qr.Candidate(
        source=source, formula=formula, spacegroup=sg, path=Path("unused.cif"),
        sticks=_merge_reflections(tt, np.asarray(rel, float) * 100.0, d, 0.1),
    )


A_D = [4.10, 3.20, 2.71, 2.45, 2.10, 1.83, 1.64]
A_I = [1.0, 0.45, 0.8, 0.3, 0.6, 0.25, 0.4]
B_D = [5.30, 3.55, 2.95, 2.30, 1.95, 1.71]
B_I = [0.7, 1.0, 0.5, 0.65, 0.35, 0.3]


# --------------------------------------------------------------------------- #
# 1. must_elements filtering
# --------------------------------------------------------------------------- #


@pytest.fixture
def fake_sources(tmp_path, monkeypatch):
    """COD (BiFeO3, Fe2O3, Bi2O3, TiO2) and MP (BiFeO3, Fe2O3) rows with cached CIFs and sticks."""
    from dara import known_phases, structure_db

    for env, sub in (("DARA_COD_CACHE_DIR", "cod"), ("DARA_MP_CACHE_DIR", "mp"), ("DARA_STICK_CACHE_DIR", "sticks")):
        folder = tmp_path / sub
        folder.mkdir(exist_ok=True)
        monkeypatch.setenv(env, str(folder))

    class FakeDB:
        preparsed_info = {
            "Bi-Fe-O": [("BiFeO3", "1001001", 161, 0.0)],
            "Fe-O": [("Fe2O3", "1001002", 167, 0.0)],
            "Bi-O": [("Bi2O3", "1001003", 14, 0.0)],
            "O-Ti": [("TiO2", "1001004", 136, 0.0)],
        }

    for code in ("1001001", "1001002", "1001003", "1001004"):
        shutil.copy(DATA / "BiFeO3.cif", tmp_path / "cod" / f"{code}.cif")
    for mid in ("mp-101", "mp-102"):
        shutil.copy(DATA / "BiFeO3.cif", tmp_path / "mp" / f"{mid}.cif")

    monkeypatch.setattr(structure_db, "shared_cod_database", lambda: FakeDB())
    monkeypatch.setattr(known_phases, "mp_configured", lambda: True)
    monkeypatch.setattr(
        qr, "mp_pool_rows",
        lambda elements, cutoff, limit, precursors: [
            {"material_id": "mp-101", "formula": "BiFeO3", "spacegroup": 161, "e_above_hull": 0.0, "theoretical": False},
            {"material_id": "mp-102", "formula": "Fe2O3", "spacegroup": 167, "e_above_hull": 0.0, "theoretical": False},
        ],
    )
    monkeypatch.setattr(
        qr, "simulate_reflections",
        lambda path, lam, rng: (np.array([22.0, 32.0]), np.array([100.0, 60.0]), np.array([4.03, 2.79])),
    )


def test_build_pool_must_elements_filters_and_auto_merges(fake_sources):
    # Bi omitted from allowed elements ["Fe", "O"] -> auto-merged; only phases with BOTH Bi and Fe survive
    pool = qr.build_pool(
        ["Fe", "O"], [], L1, (10.0, 86.0),
        must_elements=["bi", "Fe"],
    )
    sources = sorted(c.source for c in pool.candidates)
    assert sources == ["cod:1001001", "mp:mp-101"]


def test_build_pool_keeps_named_formulas_whatever_the_must_elements(fake_sources):
    pool = qr.build_pool(["Bi", "Fe", "O"], ["Fe2O3"], L1, (10.0, 86.0), must_elements=["Bi", "Fe"])
    assert sorted(c.source for c in pool.candidates) == ["cod:1001001", "cod:1001002", "mp:mp-101", "mp:mp-102"]


def test_rank_respects_must_elements():
    x, y = _pattern([(A_D, A_I, 2000, 1.0), (B_D, B_I, 1500, 1.0)])
    cands = [
        _cand("cod:1000001", "BiFeO3", A_D, A_I, sg=161),
        _cand("cod:1000002", "Fe2O3", B_D, B_I, sg=167),
    ]
    out = qr.rank(x, y, cands, must_elements=["Bi"])
    assert [row["formula"] for row in out["ranking"]] == ["BiFeO3"]
    assert out["unexplained"] > 0  # the Fe2O3 peaks
    # a named formula is a candidate whatever the required elements
    named = qr.rank(x, y, cands, must_elements=["Bi"], named=["Fe2O3"])
    assert {row["formula"] for row in named["ranking"]} == {"BiFeO3", "Fe2O3"}
    assert named["unexplained"] == 0
    # nothing picked: every significant peak is unexplained
    assert qr.rank(x, y, [], must_elements=["Bi"])["unexplained"] >= out["unexplained"] > 0
    with pytest.raises(ValueError, match="Unknown element symbol: Xx"):  # not an empty ranking without a word
        qr.rank(x, y, cands, must_elements=["Bi", "Xx"])


C_D = [4.60, 3.80, 2.55, 2.02]  # a phase without a candidate
C_I = [1.0, 0.7, 0.8, 0.5]


def _fake_pools(monkeypatch, cands):
    calls = []

    def build_pool(elements, precursors, lam, two_theta_range, *, must_elements=None, **kwargs):
        calls.append(list(must_elements or []))
        return qr.Pool(candidates=list(cands))

    monkeypatch.setattr(qr, "build_pool", build_pool)
    return calls


def test_quick_ranking_drops_the_required_elements_when_they_leave_peaks_unexplained(monkeypatch):
    cands = [_cand("cod:1000001", "BiFeO3", A_D, A_I, sg=161), _cand("cod:1000002", "Fe2O3", B_D, B_I, sg=167)]
    x, y = _pattern([(A_D, A_I, 2000, 1.0), (B_D, B_I, 1500, 1.0)])
    calls = _fake_pools(monkeypatch, cands)
    phases = []
    out = qr.quick_ranking(x, y, elements=["Bi", "Fe", "O"], must_elements=["Fe", "Bi"], must_auto=True,
                           progress=lambda phase, done, total: phases.append(phase))
    assert calls == [["Bi", "Fe"], []]
    assert phases.count("ranking") == 2  # progress goes on through the second pass
    assert out["must_relaxed"] is True and out["must_elements"] == []
    assert {step["formula"] for step in out["combination"]} == {"BiFeO3", "Fe2O3"}
    assert "Required elements off: phases without all of Bi, Fe explain more of the pattern." in out["caveats"]

    # without must_auto the filter stays, whatever it leaves
    calls.clear()
    kept = qr.quick_ranking(x, y, elements=["Bi", "Fe", "O"], must_elements=["Bi", "Fe"])
    assert calls == [["Bi", "Fe"]]
    assert kept["must_relaxed"] is False and kept["must_elements"] == ["Bi", "Fe"]
    assert [step["formula"] for step in kept["combination"]] == ["BiFeO3"]


def test_quick_ranking_keeps_the_required_elements_when_the_free_pass_explains_no_more(monkeypatch):
    cands = [_cand("cod:1000001", "BiFeO3", A_D, A_I, sg=161), _cand("cod:1000002", "Fe2O3", B_D, B_I, sg=167)]
    x, y = _pattern([(A_D, A_I, 2000, 1.0), (C_D, C_I, 1500, 1.0)])  # C: no candidate explains it
    calls = _fake_pools(monkeypatch, cands)
    out = qr.quick_ranking(x, y, elements=["Bi", "Fe", "O"], must_elements=["Bi", "Fe"], must_auto=True)
    assert calls == [["Bi", "Fe"], []]  # the second pass ran and was not adopted
    assert out["must_relaxed"] is False and out["must_elements"] == ["Bi", "Fe"]
    assert [step["formula"] for step in out["combination"]] == ["BiFeO3"]
    assert not any(c.startswith("Required elements off") for c in out["caveats"])


def _total(result):
    return result["combination"][-1]["explained_total"]


def test_quick_ranking_drops_the_required_elements_when_the_free_pass_explains_more_intensity(monkeypatch):
    # a line on every peak, strong only where the pattern is weak: no peak position is left unexplained
    # although little of the intensity is explained (NbBiO4 in Bi2O3-Nb2O5_500C)
    weak = {2.95, 2.45, 1.95, 1.83, 1.71}
    dense = _cand("cod:1000003", "Bi2Fe4O9", A_D + B_D, [1.0 if d in weak else 0.12 for d in A_D + B_D], sg=55)
    cands = [dense, _cand("cod:1000001", "Fe2O3", A_D, A_I, sg=167), _cand("cod:1000002", "Bi2O3", B_D, B_I, sg=14)]
    x, y = _pattern([(A_D, A_I, 2000, 1.0), (B_D, B_I, 1500, 1.0)])
    filtered, free = qr.rank(x, y, cands, must_elements=["Bi", "Fe"]), qr.rank(x, y, cands)
    assert filtered["unexplained"] == free["unexplained"] == 0  # the peak count alone would keep the filter
    assert _total(free) >= _total(filtered) + qr.STOP_GAIN
    calls = _fake_pools(monkeypatch, cands)
    out = qr.quick_ranking(x, y, elements=["Bi", "Fe", "O"], must_elements=["Bi", "Fe"], must_auto=True)
    assert calls == [["Bi", "Fe"], []]  # the second pass runs whatever the first one leaves
    assert out["must_relaxed"] is True and out["must_elements"] == []
    assert [step["formula"] for step in out["combination"]] == ["Fe2O3", "Bi2O3"]
    assert "Required elements off: phases without all of Bi, Fe explain more of the pattern." in out["caveats"]


def test_quick_ranking_keeps_the_required_elements_when_the_free_pass_explains_little_more(monkeypatch):
    # the phase without Bi fits A's intensities better, by less than a combination step is worth
    off = [v * (0.7 if i % 2 else 1.0) for i, v in enumerate(A_I)]
    cands = [_cand("cod:1000001", "BiFeO3", A_D, off, sg=161), _cand("cod:1000002", "Fe2O3", A_D, A_I, sg=167)]
    x, y = _pattern([(A_D, A_I, 2000, 1.0), (C_D, C_I, 1500, 1.0)])  # C: no candidate explains it
    filtered, free = qr.rank(x, y, cands, must_elements=["Bi", "Fe"]), qr.rank(x, y, cands)
    assert filtered["unexplained"] == free["unexplained"] > 0
    assert 0 < _total(free) - _total(filtered) < qr.STOP_GAIN
    calls = _fake_pools(monkeypatch, cands)
    out = qr.quick_ranking(x, y, elements=["Bi", "Fe", "O"], must_elements=["Bi", "Fe"], must_auto=True)
    assert calls == [["Bi", "Fe"], []]
    assert out["must_relaxed"] is False and out["must_elements"] == ["Bi", "Fe"]
    assert [step["formula"] for step in out["combination"]] == ["BiFeO3"]
    assert not any(c.startswith("Required elements off") for c in out["caveats"])


def test_quick_ranking_job_keeps_the_effective_inputs(monkeypatch):
    monkeypatch.setattr(quick_rank_router, "_run", lambda params: {
        "ranking": [], "combination": [], "caveats": [], "must_elements": [], "must_relaxed": True, "_candidates": []})
    params = {"angles": [1.0], "intensities": [1.0], "elements": ["Bi", "Fe", "O"], "must_elements": ["Bi", "Fe"],
              "must_auto": True}

    async def scenario():
        view = await quick_rank_router._start_and_wait(params, ["must-auto-test", params["must_elements"]])
        job = quick_rank_router._JOBS[view["job_id"]]
        if job.get("task") is not None:
            await job["task"]
        return view["job_id"], job

    job_id, job = asyncio.run(scenario())
    assert job["params"]["must_elements"] == [] and "must_auto" not in job["params"]
    assert params["must_auto"] is True  # the request's own dict is left as it was
    quick_rank_router._JOBS.pop(job_id, None)


def test_quick_ranking_upload_and_submit_forward_must_elements(monkeypatch):
    from dara.xrd import load_pattern

    captured = {}

    async def fake_start(params, key, mismatch=None, stored=None):
        captured["params"] = params
        return {"status": "done", "job_id": "testjob", "ranking": [], "combination": []}

    monkeypatch.setattr(quick_rank_router, "_start_and_wait", fake_start)
    content = (DATA / "BiFeO3.xy").read_bytes()
    asyncio.run(
        quick_rank_router.quick_ranking_upload(
            UploadFile(io.BytesIO(content), filename="BiFeO3.xy"),
            elements='["Fe", "O"]',
            must_elements='["Bi"]',
            use_mp=False,
        )
    )
    assert captured["params"]["must_elements"] == ["Bi"]
    assert captured["params"]["elements"] == ["Bi", "Fe", "O"]
    assert "must_auto" not in captured["params"]  # rankings stored before the option still match
    for must, auto, expected in (('["Bi"]', True, True), ("[]", True, None)):
        asyncio.run(quick_rank_router.quick_ranking_upload(
            UploadFile(io.BytesIO(content), filename="BiFeO3.xy"), elements='["Fe", "O"]',
            must_elements=must, must_auto=auto, use_mp=False))
        assert captured["params"].get("must_auto") is expected
    # no elements entered: they are the formulas' ones plus the required one, which does not stand in for them
    asyncio.run(quick_rank_router.quick_ranking_upload(
        UploadFile(io.BytesIO(content), filename="BiFeO3.xy"), elements="[]", precursor_formulas='["Na2CO3"]',
        must_elements='["Na", "P"]', use_mp=False))
    assert captured["params"]["elements"] == ["C", "Na", "O", "P"]
    assert captured["params"]["precursors"] == ["Na2CO3"] and captured["params"]["must_elements"] == ["Na", "P"]

    pattern = load_pattern(DATA / "BiFeO3.xy")
    job = api_router.build_submission_job(
        pattern, "BiFeO3.xy",
        analysis_mode="elemental",
        elements='["Fe", "O"]',
        must_elements='["Bi"]',
        use_cod=True,
        use_mp=False,
    )
    assert job.function_kwargs["elements"] == ["Bi", "Fe", "O"]
    assert job.metadata["submission_settings"]["must_elements"] == ["Bi"]
    assert "must_elements" not in job.function_kwargs["search_kwargs"]


# --------------------------------------------------------------------------- #
# 2. direct_search, load_candidate, and /api/quick-ranking/{job_id}/search
# --------------------------------------------------------------------------- #


@pytest.fixture
def local_catalog(tmp_path, monkeypatch):
    from dara import structure_db

    cod_dir = tmp_path / "cod"
    mp_dir = tmp_path / "mp"
    stick_dir = tmp_path / "sticks"
    for d in (cod_dir, mp_dir, stick_dir):
        d.mkdir()
    monkeypatch.setenv("DARA_COD_CACHE_DIR", str(cod_dir))
    monkeypatch.setenv("DARA_MP_CACHE_DIR", str(mp_dir))
    monkeypatch.setenv("DARA_STICK_CACHE_DIR", str(stick_dir))

    # Locally cached CIFs
    shutil.copy(DATA / "BiFeO3.cif", cod_dir / "9012546.cif")
    shutil.copy(DATA / "Bi2Fe4O9.cif", cod_dir / "9012547.cif")
    shutil.copy(DATA / "BiFeO3.cif", mp_dir / "mp-23262.cif")
    # Note: cod:9099999 and mp:mp-99999 are intentionally NOT cached on disk!

    class FakeDB:
        preparsed_info = {
            "Bi-Fe-O": [
                ("FeBiO3", "9012546", 161, 0.0),
                ("Bi2Fe4O9", "9012547", 55, 0.01),
                ("FeBiO3", "9099999", 161, 0.0),
            ],
            "O-Si": [
                ("SiO2", "9012548", 154, 0.0),
            ],
            "Co": [("Co", "9012549", 194, 0.0)],
            "C-Ca-O": [("CaCO3", "9012550", 167, 0.0)],
        }

    for code in ("9012548", "9012549", "9012550"):
        shutil.copy(DATA / "BiFeO3.cif", cod_dir / f"{code}.cif")

    mp_rows = {
        "mp-23262": {"material_id": "mp-23262", "formula": "SiO2", "spacegroup": 154, "e_above_hull": 0.0, "theoretical": False},
        "mp-99999": {"material_id": "mp-99999", "formula": "SiO2", "spacegroup": 154, "e_above_hull": 0.0, "theoretical": False},
    }

    monkeypatch.setattr(structure_db, "shared_cod_database", lambda: FakeDB())
    monkeypatch.setattr(structure_db, "mp_cache_rows", lambda: mp_rows)

    def fake_sim(path, lam, rng):
        stem = Path(path).stem
        if stem == "9012546":
            d = np.asarray(A_D, float)
            return _two_theta(d, lam=lam), np.asarray(A_I, float) * 100.0, d
        if stem == "mp-23262":
            d = np.asarray(B_D, float)
            return _two_theta(d, lam=lam), np.asarray(B_I, float) * 100.0, d
        d = np.array([3.50, 2.50, 1.90], float)
        return _two_theta(d, lam=lam), np.array([100.0, 50.0, 25.0]), d

    monkeypatch.setattr(qr, "simulate_reflections", fake_sim)
    return tmp_path


def _found(query, **kwargs):
    """Sources ``direct_search`` returns for ``query``, in order."""
    return [r["source"] for r in qr.direct_search(query, **kwargs)[0]]


def test_direct_search_priority_and_local_only(local_catalog):
    # 1) Exact COD ID (with and without prefix)
    by_cod, not_downloaded = qr.direct_search("cod:9012546", two_theta_range=(15.0, 60.0))
    assert [r["source"] for r in by_cod] == ["cod:9012546"] and not_downloaded == 0
    assert by_cod[0]["formula"] == "FeBiO3"
    assert by_cod[0]["spacegroup"] == 161
    assert by_cod[0]["spacegroup_symbol"]
    sticks = by_cod[0]["sticks"]
    assert isinstance(sticks, dict) and set(sticks) == {"two_theta", "intensity"}
    assert all(15.0 <= t <= 60.0 for t in sticks["two_theta"])
    assert max(sticks["intensity"]) == pytest.approx(1.0)
    # as the Source column prints it, as stored, or the digits alone: that one entry first
    for query in ("COD 9012546", "cod 9012546", "Cod:  9012546", "cod : 9012546", "9012546"):
        assert _found(query) == ["cod:9012546"], query

    # 2) Exact MP ID (with and without prefix); uncached mp-99999 never returned, but counted
    for query in ("MP mp-23262", "mp:mp-23262", "MP: MP-23262", "mp mp-23262", "mp-23262"):
        assert _found(query) == ["mp:mp-23262"], query
    assert qr.direct_search("mp-99999") == ([], 1)
    assert qr.direct_search("cod:9099999") == ([], 1)

    # 3) Exact formula match (case-insensitive "sio2" & reordered composition "O2Si" -> "SiO2")
    assert set(_found("sio2")) == {"cod:9012548", "mp:mp-23262"}
    assert set(_found("O2Si")) == {"cod:9012548", "mp:mp-23262"}
    assert qr.direct_search("SiO2")[1] == 1  # mp-99999 is in the index, its structure is not here

    # 4) Exact formula beats substring formula
    mixed, not_downloaded = qr.direct_search("BiFeO3")
    assert mixed[0]["source"] == "cod:9012546" and not_downloaded == 1  # cod:9099999
    assert _found("Bi2Fe4") == ["cod:9012547"]

    # 5) A formula as typed keeps its case and the element boundary: Co is cobalt, CO carbon and oxygen
    assert [r["formula"] for r in qr.direct_search("Co")[0]] == ["Co"]  # no carbonate
    assert [r["formula"] for r in qr.direct_search("CO")[0]] == ["CaCO3"]  # no cobalt metal
    # capitals that are no formula (caps lock) are matched without case, as before
    assert [r["formula"] for r in qr.direct_search("CACO3")[0]] == ["CaCO3"]

    # 6) No letter and no ID: nothing. Digits alone are the start of a COD ID, never part of a formula
    for query in ("(", "1 2", "%", "2"):  # "2" was in Bi2Fe4O9 and SiO2
        assert qr.direct_search(query) == ([], 0), query
    assert _found("90125") == ["cod:9012546", "cod:9012548", "cod:9012549", "cod:9012550", "cod:9012547"]
    assert _found("9012547")[0] == "cod:9012547" and qr.direct_search("9")[1] == 1  # cod:9099999

    # 7) Within a tier the sample's elements first: SiO2 before the Bi-Fe-O and Ca-C-O phases for Si, O
    assert _found("O") == ["cod:9012546", "cod:9012548", "cod:9012550", "cod:9012547", "mp:mp-23262"]
    assert _found("O", elements=["O", "Si"]) == ["cod:9012548", "mp:mp-23262", "cod:9012546", "cod:9012550",
                                                "cod:9012547"]


def test_direct_search_endpoint_scores_and_integrates_with_residual_and_peak_candidates(local_catalog):
    x, y = _pattern([(A_D, A_I, 2500, 1.0), (B_D, B_I, 1500, 1.0)])
    cand_a = qr.load_candidate("cod:9012546", L1, (10.0, 86.0))
    assert cand_a is not None
    ranked = qr.rank(x, y, [cand_a], wavelength="Cu")

    params = {
        "angles": x.tolist(),
        "intensities": y.tolist(),
        "elements": ["Bi", "Fe", "O"],
        "precursors": [],
        "must_elements": [],
        "wavelength": "Cu",
        "wmin": None,
        "wmax": None,
        "excluded_ranges": None,
        "background": None,
    }
    job_id = "job-direct-1"
    quick_rank_router._JOBS.clear()
    quick_rank_router._JOBS[job_id] = {
        "status": "done",
        "cancel": threading.Event(),
        "params": params,
        "result": ranked,
        "candidates": [cand_a],
        "finished": 0.0,
    }

    # Pool hit: in_pool=True, carries ranking metrics
    res_pool = asyncio.run(quick_rank_router.quick_ranking_direct_search(job_id, q="cod:9012546", limit=10))
    assert len(res_pool["results"]) == 1 and res_pool["not_downloaded"] == 0
    hit_pool = res_pool["results"][0]
    assert hit_pool["in_pool"] is True
    assert hit_pool["explained"] == ranked["ranking"][0]["explained"]
    assert hit_pool["matched"] == ranked["ranking"][0]["matched"]
    assert hit_pool["shift_at_limit"] is ranked["ranking"][0]["shift_at_limit"]
    # an index match whose structure is not on this computer is counted, not listed
    res_index = asyncio.run(quick_rank_router.quick_ranking_direct_search(job_id, q="FeBiO3", limit=10))
    assert [hit["source"] for hit in res_index["results"]] == ["cod:9012546"] and res_index["not_downloaded"] == 1

    # Non-pool hit (mp:mp-23262 matches B_D peaks in pattern): in_pool=False, real score
    res_ext = asyncio.run(quick_rank_router.quick_ranking_direct_search(job_id, q="mp-23262", limit=10))
    assert len(res_ext["results"]) == 1
    hit_ext = res_ext["results"][0]
    assert hit_ext["in_pool"] is False
    assert hit_ext["explained"] > 0.1 and hit_ext["matched"] > 0
    assert hit_ext["expected"] > 0 and hit_ext["sticks"]
    assert hit_ext["shift_at_limit"] is qr.shift_at_limit(hit_ext["shift"])
    # a search result is no candidate of the job: not offered as a next match or for a peak
    assert "extra_candidates" not in quick_rank_router._JOBS[job_id]
    only_a = asyncio.run(
        quick_rank_router.quick_ranking_residual(job_id, quick_rank_router.ResidualRequest(selected=["cod:9012546"]))
    )
    assert only_a["next"] == []

    # Residual works with directly-searched phase selected, which makes it a candidate
    resid = asyncio.run(
        quick_rank_router.quick_ranking_residual(
            job_id, quick_rank_router.ResidualRequest(selected=["cod:9012546", "mp:mp-23262"])
        )
    )
    assert resid["explained"] > 0.7
    assert "mp:mp-23262" in quick_rank_router._JOBS[job_id]["extra_candidates"]

    # Also test residual auto-loading a non-pool source WITHOUT prior /search call
    quick_rank_router._JOBS[job_id].pop("extra_candidates", None)
    resid_auto = asyncio.run(
        quick_rank_router.quick_ranking_residual(
            job_id, quick_rank_router.ResidualRequest(selected=["cod:9012546", "mp:mp-23262"])
        )
    )
    assert resid_auto["explained"] > 0.7
    assert "mp:mp-23262" in quick_rank_router._JOBS[job_id]["extra_candidates"]

    # Arbitrary 2theta peak-candidates lookup (clicking directly on B's main peak, no unexplained restriction)
    b_main_2th = float(_two_theta(B_D[1]))  # d=3.55, rel=1.0
    pk = asyncio.run(
        quick_rank_router.quick_ranking_peak_candidates(
            job_id, quick_rank_router.PeakCandidatesRequest(two_theta=b_main_2th, selected=["cod:9012546"])
        )
    )
    assert [c["source"] for c in pk["candidates"]] == ["mp:mp-23262"]

    # Clicking any arbitrary 2theta (even on A's already-present peak with empty selection) succeeds
    a_main_2th = float(_two_theta(A_D[0]))
    pk_any = asyncio.run(
        quick_rank_router.quick_ranking_peak_candidates(
            job_id, quick_rank_router.PeakCandidatesRequest(two_theta=a_main_2th, selected=[])
        )
    )
    assert any(c["source"] == "cod:9012546" for c in pk_any["candidates"])
    quick_rank_router._JOBS.clear()


def test_exact_id_search_finds_a_saved_phase_whatever_the_pool_elements_and_theoretical_switch(
        local_catalog, monkeypatch):
    # the workspace restores a saved phase a new ranking does not list by asking for its id: a COD
    # structure outside the job's elements, and a computed MP structure while theoretical ones are hidden
    from dara import structure_db

    shutil.copy(DATA / "BiFeO3.cif", local_catalog / "mp" / "mp-555.cif")
    rows = {**structure_db.mp_cache_rows(), "mp-555": {
        "material_id": "mp-555", "formula": "ZnO", "spacegroup": 186, "e_above_hull": 0.2, "theoretical": True}}
    monkeypatch.setattr(structure_db, "mp_cache_rows", lambda: rows)
    x, y = _pattern([(A_D, A_I, 2500, 1.0)])
    cand_a = qr.load_candidate("cod:9012546", L1, (10.0, 86.0))
    params = {"angles": x.tolist(), "intensities": y.tolist(), "elements": ["Bi", "Fe", "O"], "precursors": [],
              "must_elements": ["Bi"], "wavelength": "Cu", "wmin": None, "wmax": None, "excluded_ranges": None,
              "background": None, "include_theoretical": False}
    quick_rank_router._JOBS.clear()
    quick_rank_router._JOBS["job-ids"] = {"status": "done", "cancel": threading.Event(), "params": params,
                                          "result": qr.rank(x, y, [cand_a]), "candidates": [cand_a], "finished": 0.0}
    for ref, theoretical in (("cod:9012548", False), ("mp:mp-555", True)):
        body = asyncio.run(quick_rank_router.quick_ranking_direct_search("job-ids", q=ref, limit=1))
        assert [hit["source"] for hit in body["results"]] == [ref], ref
        assert body["results"][0]["in_pool"] is False and body["results"][0]["theoretical"] is theoretical
    quick_rank_router._JOBS.clear()


# --------------------------------------------------------------------------- #
# 3. Sequential Series submission, detail exposure, and worker handoff/fallback
# --------------------------------------------------------------------------- #


def test_submit_series_sequential_links_prev_uuid_and_detail_exposes_flag(tmp_path, monkeypatch):
    built = []
    queued = []

    def fake_build(pattern, name, **fields):
        built.append((name, fields))
        return SimpleNamespace(name=name, uuid=f"uuid-{name}", metadata={})

    def fake_queue(job, user):
        queued.append((job, user))
        return 200 + len(queued)

    monkeypatch.setattr(series_router, "_build_job", fake_build)
    monkeypatch.setattr(series_router, "_queue", fake_queue)
    monkeypatch.setattr(series_router, "_wavelength_mismatch", lambda *a: None)
    monkeypatch.setattr(series_router, "load_pattern", lambda path: SimpleNamespace(name=path.name))

    uploads = [
        UploadFile(io.BytesIO(b"20 1\n30 2\n"), filename=n)
        for n in ("ZnO_700C.xy", "ZnO_300C.xy", "ZnO_500C.xy")
    ]
    resp = asyncio.run(
        series_router.submit_series(
            user="amy",
            pattern_files=uploads,
            series_name="SeqAnneal",
            elements='["Zn", "O"]',
            must_elements='["Zn"]',
            analysis_mode="elemental",
            use_mp=False,
            sequential=True,
        )
    )
    assert resp["sequential"] is True
    assert [f["must_elements"] for _, f in built] == ['["Zn"]', '["Zn"]', '["Zn"]']
    # Sorted order: 300C -> 500C -> 700C
    ordered_jobs = [job for job, _ in queued]
    assert [j.name for j in ordered_jobs] == ["ZnO_300C.xy", "ZnO_500C.xy", "ZnO_700C.xy"]
    s0, s1, s2 = [j.metadata["series"] for j in ordered_jobs]
    assert s0["sequential"] is True and "prev_uuid" not in s0
    assert s1["sequential"] is True and s1["prev_uuid"] == "uuid-ZnO_300C.xy"
    assert s2["sequential"] is True and s2["prev_uuid"] == "uuid-ZnO_500C.xy"

    # Verify GET /api/series/{series_id} exposes sequential flag
    store = MontyStore(
        database_name="dara", collection_name="jobs", database_path=str(tmp_path),
        storage="sqlite", key=["uuid", "index"],
    )
    now = datetime(2026, 5, 1, 12, tzinfo=timezone.utc)
    with store:
        for idx, job in enumerate(ordered_jobs, start=1):
            store.update({
                "uuid": job.uuid, "index": idx, "status": "READY", "submitted_time": now,
                "job": {"name": job.name, "metadata": job.metadata},
            })
    monkeypatch.setattr(series_router, "get_worker_store", lambda: MontyStore(
        database_name="dara", collection_name="jobs", database_path=str(tmp_path),
        storage="sqlite", key=["uuid", "index"],
    ))
    detail = asyncio.run(series_router.get_series(resp["series_id"]))
    assert detail["sequential"] is True
    assert [item["order"] for item in detail["items"]] == [0, 1, 2]


def test_worker_sequential_handoff_seeds_refined_lattice_and_falls_back(tmp_path, monkeypatch):
    # Create a converged refined structure with shifted lattice a=4.25 A
    refined_struct = Structure(Lattice.cubic(4.25), ["Mg", "O"], [[0, 0, 0], [0.5, 0.5, 0.5]])

    class FakePhaseResult:
        def get_structure(self, lattice_fallback=None):
            return refined_struct

    fake_doc = SimpleNamespace(
        final_result=SimpleNamespace(
            lst_data=SimpleNamespace(phases_results={"MgO_225_(cod_1000053)": FakePhaseResult()})
        ),
        results=[],
        input_cifs=[],
    )

    class FakeWorkerStore:
        def __init__(self, records):
            self._records = records

        def query_one(self, criteria=None):
            return self._records.get((criteria or {}).get("uuid"))

    class FakeResultStore:
        def __init__(self, outputs):
            self._outputs = outputs

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def query_one(self, criteria=None):
            return self._outputs.get((criteria or {}).get("uuid"))

    monkeypatch.setattr(worker, "get_result_store", lambda: FakeResultStore({"prev-ok": {"output": fake_doc}}))
    monkeypatch.setattr(worker.MontyDecoder, "process_decoded", lambda self, obj: obj)

    # 1) Happy path: previous task COMPLETED with refined phase -> seeds known_mixture with refined lattice
    job_record = {
        "uuid": "task-2",
        "job": {"metadata": {"series": {"id": "s1", "sequential": True, "prev_uuid": "prev-ok"}}},
    }
    job_obj = SimpleNamespace(function_kwargs={
        "analysis_mode": "elemental",
        "elements": ["Mg", "O"],
        "precursors": [],
        "cif_dbs": ["COD"],
        "search_kwargs": {"wavelength": "Cu"},
    })
    ws = FakeWorkerStore({"prev-ok": {"uuid": "prev-ok", "status": "COMPLETED"}})
    applied = worker._apply_sequential_handoff(job_record, job_obj, ws, str(tmp_path))
    assert applied is True
    assert job_obj.function_kwargs["analysis_mode"] == "known_mixture"
    assert job_obj.function_kwargs["cif_dbs"] == []
    assert job_obj.function_kwargs["precursors"] == ["MgO"]
    assert job_obj.function_kwargs["search_kwargs"]["max_phases"] == 1
    seeded = job_obj.function_kwargs["fixed_phase_cifs"]
    assert len(seeded) == 1
    assert seeded[0].filename == "MgO_225_(cod_1000053)"
    assert seeded[0].to_structure().lattice.a == pytest.approx(4.25, abs=1e-4)
    # Temporary CIF written in tmp_dir
    assert list((tmp_path / "sequential_seed").glob("*.cif"))

    # 2) Fallback when previous task FIZZLED or CANCELLED or missing: original kwargs untouched
    for bad_status in ("FIZZLED", "CANCELLED"):
        fallback_record = {
            "uuid": "task-3",
            "job": {"metadata": {"series": {"id": "s1", "sequential": True, "prev_uuid": "prev-bad"}}},
        }
        fallback_job = SimpleNamespace(function_kwargs={
            "analysis_mode": "elemental",
            "elements": ["Mg", "O"],
            "precursors": [],
            "cif_dbs": ["COD"],
            "search_kwargs": {"wavelength": "Cu"},
        })
        ws_bad = FakeWorkerStore({"prev-bad": {"uuid": "prev-bad", "status": bad_status}})
        assert worker._apply_sequential_handoff(fallback_record, fallback_job, ws_bad, str(tmp_path)) is False
        assert fallback_job.function_kwargs["analysis_mode"] == "elemental"
        assert fallback_job.function_kwargs["cif_dbs"] == ["COD"]
        assert "fixed_phase_cifs" not in fallback_job.function_kwargs

    # 3) Fallback when previous task COMPLETED but had no converged phases
    empty_doc = SimpleNamespace(final_result=SimpleNamespace(lst_data=SimpleNamespace(phases_results={})))
    monkeypatch.setattr(worker, "get_result_store", lambda: FakeResultStore({"prev-empty": {"output": empty_doc}}))
    empty_record = {
        "uuid": "task-4",
        "job": {"metadata": {"series": {"id": "s1", "sequential": True, "prev_uuid": "prev-empty"}}},
    }
    empty_job = SimpleNamespace(function_kwargs={"analysis_mode": "elemental", "cif_dbs": ["COD"]})
    ws_empty = FakeWorkerStore({"prev-empty": {"uuid": "prev-empty", "status": "COMPLETED"}})
    assert worker._apply_sequential_handoff(empty_record, empty_job, ws_empty, str(tmp_path)) is False
    assert empty_job.function_kwargs["analysis_mode"] == "elemental"
