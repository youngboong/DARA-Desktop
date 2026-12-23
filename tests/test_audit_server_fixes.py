"""Regression tests for Worker 2 server router and report/export fixes."""

from __future__ import annotations

import asyncio
import json
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import numpy as np
import pytest
from fastapi import HTTPException, UploadFile
from pydantic import ValidationError

from dara.refinement_controls import RefinementControls
from dara.server import (
    api_router,
    candidate_comparison_router as cmp_router,
    fit_cautions as fc,
    internal_standard,
    peak_significance as ps,
    quick_rank_router,
    quick_refine,
    reference_library_router as ref_lib,
    retry_router,
    review_router,
    series_router,
    table_export,
    update_router as up,
    versions,
    versions_router,
)
from dara.server.quick_refine import QuickBackground, QuickPhase, QuickRefineError, QuickRefineRequest
from dara.server.report import builder, figures


# 1. fit_cautions.py: classified missing-peak branch calls lattice_cautions
def test_fit_cautions_classified_branch_applies_lattice_cautions():
    phase_details = {
        "Spinel_227_(cod_1)-0": {
            "lattice_parameters": {"a": {"value": 0.8, "esd": 4.1}},
        }
    }
    diagnostics = {"counts_by_class": {"significant": 0, "minor": 0, "instrument": 0}}
    cautions = fc.fit_cautions(
        {"rwp": 8.0, "gof": 1.2},
        phase_details,
        diagnostics,
        lattice_flags=[{"phase": "Spinel_227_(cod_1)-0", "parameter": "a"}],
    )
    codes = [c["code"] for c in cautions]
    assert "lattice_undetermined" in codes
    assert "lattice_at_bound" not in codes


# 2. quick_refine.py: QuickBackground range fields, anchor filtering, is_fast, inherit revert
def test_quick_background_wmin_wmax_validation_and_merge():
    with pytest.raises(ValidationError, match="wmin must be less than wmax"):
        QuickBackground(wmin=50.0, wmax=20.0)
    with pytest.raises(ValidationError, match="wmin must be less than wmax"):
        QuickBackground(wmin=30.0, wmax=30.0)

    base = {
        "wmin": 10.0,
        "wmax": 80.0,
        "excluded_ranges": [[20.0, 22.0]],
        "background_anchors": [[12.0, 100.0], [21.0, 120.0], [35.0, 90.0], [75.0, 80.0]],
    }
    merged = quick_refine.merge_background(
        base,
        QuickBackground(wmin=15.0, wmax=60.0, excluded_ranges=[[30.0, 32.0]], replace_excluded_ranges=True),
    )
    assert merged["wmin"] == 15.0
    assert merged["wmax"] == 60.0
    assert merged["excluded_ranges"] == [[30.0, 32.0]]
    # Anchors at 12 and 75 fall outside [15, 60]; 21 is kept because old excluded range was replaced.
    assert merged["background_anchors"] == [[21.0, 120.0], [35.0, 90.0]]

    cleared = quick_refine.merge_background(
        base,
        QuickBackground(wmin=None, wmax=None, replace_excluded_ranges=True, excluded_ranges=[]),
    )
    assert "wmin" not in cleared and "wmax" not in cleared and "excluded_ranges" not in cleared

    with pytest.raises(QuickRefineError, match="Fewer than"):
        quick_refine.merge_background(
            base,
            QuickBackground(wmin=33.0, wmax=40.0),
        )


def test_quick_refine_is_fast_false_when_settings_changed():
    assert quick_refine.is_fast(QuickRefineRequest(phases=[QuickPhase(ref="A")], origin="add_hint")) is True
    assert quick_refine.is_fast(
        QuickRefineRequest(phases=[QuickPhase(ref="A")], origin="add_hint", controls=RefinementControls(orientation="isotropic"))
    ) is False
    assert quick_refine.is_fast(
        QuickRefineRequest(phases=[QuickPhase(ref="A")], origin="add_hint", background=QuickBackground(degree=6))
    ) is False
    assert quick_refine.is_fast(
        QuickRefineRequest(phases=[QuickPhase(ref="A")], origin="add_hint", le_bail={"A": True})
    ) is False


def test_quick_refine_background_record_includes_wmin_wmax_when_set():
    req = QuickRefineRequest(background=QuickBackground(wmin=15.0, wmax=70.0))
    rec = quick_refine.background_record(req, None, {"wmin": 15.0, "wmax": 70.0, "excluded_ranges": []}, None)
    assert rec == {"degree": None, "excluded_ranges": [], "wmin": 15.0, "wmax": 70.0}
    # Inherited range fields stay on child versions unless explicitly cleared.
    child_req = QuickRefineRequest(background=QuickBackground(degree=6))
    child = quick_refine.background_record(child_req, {"background": rec}, {"wmin": 15.0, "wmax": 70.0, "background_degree": 6}, None)
    assert child == {"degree": 6, "excluded_ranges": [], "wmin": 15.0, "wmax": 70.0}
    drop_req = QuickRefineRequest(background=QuickBackground(wmin=None))
    dropped = quick_refine.background_record(drop_req, {"background": rec}, {"wmax": 70.0}, None)
    assert dropped == {"degree": None, "excluded_ranges": [], "wmax": 70.0}


def test_quick_refine_controls_inherit_reverts_and_merges(monkeypatch, tmp_path):
    from dara.xrd import XRDData
    from test_quick_refine import FakeStore, _fake_refinement
    from test_selected_refinement import _document, _refined
    from dara.cif import Cif
    from monty.json import MontyEncoder
    from datetime import datetime
    import pandas as pd

    nacl = (
        "data_NaCl\n_symmetry_space_group_name_H-M 'P 1'\n"
        "loop_\n_symmetry_equiv_pos_as_xyz\nx,y,z\n"
        "_cell_length_a 5.64\n_cell_length_b 5.64\n_cell_length_c 5.64\n"
        "_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 90\n"
        "loop_\n_atom_site_label\n_atom_site_type_symbol\n_atom_site_fract_x\n_atom_site_fract_y\n_atom_site_fract_z\n"
        "Na1 Na 0 0 0\nCl1 Cl 0.5 0.5 0.5\n"
    )
    ref1 = Cif.from_str(nacl)
    ref1.filename = "NaCl_225_(cod_1)-0"
    ref2 = Cif.from_str(nacl)
    ref2.filename = "NaCl_225_(cod_2)-0"
    refs = [ref1, ref2]
    document = _document(refs)
    document.xrd_data = XRDData(np.linspace(10, 30, 41), np.full(41, 5.0), errors=np.full(41, 1.0))
    document.final_refinement_params = {
        "gewicht": "SPHAR4", "lattice_range": 0.02, "k1": "0_0^1", "k2": "0_0^0.001", "b1": "0_0^0.05",
    }
    task_uuid = str(uuid4())
    stamp = datetime(2026, 9, 8, 1, 0, 0)
    record = {
        "index": 11, "uuid": task_uuid, "status": "COMPLETED", "user": "tester",
        "submitted_time": stamp, "start_time": stamp, "end_time": stamp,
        "job": {"name": "test.xy", "function_kwargs": {}, "metadata": {}},
    }
    workers = FakeStore([record])
    results = FakeStore([{"uuid": task_uuid, "output": json.loads(json.dumps(document, cls=MontyEncoder))}])
    vstore = FakeStore()
    captured = []
    monkeypatch.setattr(quick_refine, "get_worker_store", workers)
    monkeypatch.setattr(quick_refine, "get_result_store", results)
    monkeypatch.setattr(versions, "get_versions_store", vstore)
    monkeypatch.setattr(quick_refine, "cache_root", lambda: tmp_path / "qr")
    monkeypatch.setattr(quick_refine, "_compute_peaks", lambda *a, **k: pd.DataFrame({"2theta": [20.0], "intensity": [10.0]}))
    monkeypatch.setattr(quick_refine, "do_refinement", _fake_refinement(captured))
    quick_refine._DOCUMENTS.clear()
    quick_refine._JOBS.clear()

    async def main():
        j1 = await quick_refine.submit_quick_refine(
            11, QuickRefineRequest(controls=RefinementControls(lattice="fixed", orientation="isotropic"))
        )
        while (await quick_refine.get_quick_job(j1["job_id"]))["status"] in ("queued", "running"):
            await asyncio.sleep(0.02)
        j2 = await quick_refine.submit_quick_refine(
            11, QuickRefineRequest(base="version:2", controls=RefinementControls(lattice="inherit"))
        )
        while (await quick_refine.get_quick_job(j2["job_id"]))["status"] in ("queued", "running"):
            await asyncio.sleep(0.02)
        return await quick_refine.get_quick_job(j1["job_id"]), await quick_refine.get_quick_job(j2["job_id"])

    try:
        r1, r2 = asyncio.run(main())
        assert r1["status"] == "done" and r2["status"] == "done"
        assert captured[1]["phase_params"]["lattice_range"] == 0.02
        assert captured[1]["phase_params"]["gewicht"] == "0_0"
        stored = {item["version"]: item for item in vstore.query({"uuid": task_uuid})}
        assert stored[3]["controls"]["lattice"] == "inherit"
        assert stored[3]["controls"]["orientation"] == "isotropic"
        assert "lattice_range" not in (stored[3]["overrides"] or {})
    finally:
        quick_refine.shutdown()
        quick_refine._DOCUMENTS.clear()
        quick_refine._JOBS.clear()


# 3. versions_router.py: structure_sites returns current_model
def test_structure_sites_includes_current_model(monkeypatch):
    model = {"phase": "Fe2O3_167_(cod_1)-0", "positions": [0], "thermal": "fixed", "occupancy": []}
    monkeypatch.setattr(versions_router, "_completed_task", lambda tid: {"uuid": "u-1"})
    monkeypatch.setattr(versions, "load_version", lambda uid, num: {"effective_phase_params": {"Fe2O3_167_(cod_1)-0": {"structure_model": model}}})

    async def fake_load_doc(uid):
        return object()

    monkeypatch.setattr(quick_refine, "load_document", fake_load_doc)
    monkeypatch.setattr(
        quick_refine,
        "structure_report",
        lambda doc, sel, base, phase, spec: {
            "sites": [{"species": [{"element": "Fe"}]}],
            "refusals": [],
            "warnings": [],
            "max_parameters": 2,
            "context": {"n_reflections": 12},
        },
    )
    out = asyncio.run(versions_router.structure_sites(1, phase="Fe2O3_167_(cod_1)-0", sel="version:2"))
    assert out["current_model"] == model


# 4. candidate_comparison_router.py: overlap alignment on trimmed 2theta grids
def _fit_obj(x, y_obs, y_calc, phases):
    return SimpleNamespace(
        plot_data=SimpleNamespace(x=x, y_obs=y_obs, y_calc=y_calc),
        lst_data=SimpleNamespace(phases_results={p: object() for p in phases}),
    )


def test_compare_fits_aligns_overlapping_grid_and_checks_disagreement():
    xa = np.array([10.0, 10.1, 10.2, 10.3, 10.4])
    xb = np.array([10.10005, 10.20004, 10.30002])
    ya = np.array([1.0, 2.0, 3.0, 4.0, 5.0])
    yb = np.array([2.0, 3.0, 4.0])
    out = cmp_router.compare_fits(
        _fit_obj(xa, ya, ya, ["A"]),
        _fit_obj(xb, yb, yb + 0.5, ["A"]),
    )
    assert out["x"].shape == (3,)
    assert np.allclose(out["observed"], [2.0, 3.0, 4.0])
    assert out["valid"].all()

    with pytest.raises(HTTPException) as exc:
        cmp_router.compare_fits(_fit_obj(xa, ya, ya, ["A"]), _fit_obj(np.array([20.0, 20.1]), np.array([1.0, 2.0]), np.array([1.0, 2.0]), ["A"]))
    assert exc.value.status_code == 409

    with pytest.raises(HTTPException) as exc2:
        cmp_router.compare_fits(_fit_obj(xa, ya, ya, ["A"]), _fit_obj(xb, yb + 1.0, yb, ["A"]))
    assert exc2.value.status_code == 409


# 5. report/figures.py: legend_pos no duplicate borderaxespad, _custom_mathtext safe, uploaded CIF stem
def test_figures_mathtext_escaping_and_uploaded_stem():
    assert "_{50\\%}" in figures._custom_mathtext("X_{50%}")
    # '#' and '\' cannot be parsed by Matplotlib mathtext: fall back cleanly without raising.
    assert "_{a#b}" in figures._custom_mathtext("X_{a#b}")
    assert r"_{a\b}" in figures._custom_mathtext(r"X_{a\b}")
    assert "Hematite" in figures._default_label("Fe2O3_167")
    assert r"Fe$\mathregular{_{2}}$O$\mathregular{_{3}}$" in figures._default_label("Fe2O3_167")
    assert "R-3c" in figures._default_plain_label("Fe2O3_167")

    # Dragged legend position must not raise TypeError: multiple values for borderaxespad.
    x = np.linspace(10, 40, 100)
    y = 10.0 + 50.0 * np.exp(-((x - 25.0) ** 2) / 0.2)
    svg = figures.pattern_figure(
        [{"x": x, "y": y, "label": "s1"}],
        [{"key": "Fe2O3_167", "label": "Fe2O3", "two_theta": [25.0], "intensity": [100.0]}],
        fmt="svg",
        custom={"legend_pos": [0.85, 0.85]},
    )
    assert b"<svg" in svg


# 6. report/builder.py: uploaded CIF stem and formatted spacegroup_symbol in hint interpretation
def test_builder_uploaded_stem_and_hint_symbol_html():
    assert builder._plain_name("La2O3_164") == "La2O3"
    assert "<sub>" in builder._name_html("Fe2O3_167")
    html = builder._interpretation_html(
        {"hint": {"formula": "Fe2O3", "spacegroup_symbol": "P2_1/c"}},
        None,
    )
    assert "Fe2O3" in html
    assert "<i>P</i>" in html or "<sub>" in html


# 7. review_router.py: display_formulas_scope applied for fit_figure
def test_review_router_uses_display_formulas_scope(monkeypatch):
    from dara.plot import display_formula_of

    seen = {}

    async def fake_load(tid):
        return (
            {"index": 1, "uuid": "u-1", "job": {"name": "s.xy"}, "review": {}},
            SimpleNamespace(search_kwargs={}, analysis_mode="elemental"),
        )

    monkeypatch.setattr(review_router, "_load_completed_task", fake_load)
    monkeypatch.setattr(
        review_router, "_resolve",
        lambda doc, sel, task: (SimpleNamespace(plot_data=SimpleNamespace(x=[10.0, 20.0], y_calc=[1.0, 2.0])), {}),
    )
    monkeypatch.setattr("dara.server.api_router._counts_like", lambda doc: True)
    monkeypatch.setattr("dara.server.display_formula.task_display_formulas", lambda doc, uid: {"PH6NO4_19_(cod_1)-0": "NH4H2PO4"})

    def fake_fit_figure(*args, **kwargs):
        seen["formula"] = display_formula_of("PH6NO4_19_(cod_1)-0")
        return b"<svg/>"

    monkeypatch.setattr("dara.server.report.figures.fit_figure", fake_fit_figure)
    content, _, _ = asyncio.run(review_router._render_task_figure(1, "svg"))
    assert content == b"<svg/>"
    assert seen["formula"] == "NH4H2PO4"


# 8. table_export.py: candidate rows receive _standard_block
def test_table_export_passes_standard_block_for_candidates(monkeypatch):
    calls = []

    def fake_block(task, result):
        calls.append(result.get("source_index"))
        return {"phases": [{"name": "A", "absolute_wt_percent": 42.0, "absolute_esd_percent": 0.5}], "amorphous": {"mixture_wt_percent": 10.0}}

    monkeypatch.setattr(table_export, "_standard_block", fake_block)
    summary = {
        "final_result": {"source_index": "best", "phase_details": {"A": {"weight_percent": 50.0}}},
        "all_results": [{"source_index": 3, "phase_details": {"A": {"weight_percent": 50.0}}}],
    }
    rows = table_export.task_table_rows(1, {"review": {}}, summary)
    cand_row = next(r for r in rows if r["candidate"] == "1")
    assert 3 in calls
    assert cand_row["absolute_wt_percent"] == 42.0


# 9. series_router.py: internal_standard forwarded, id series retry 409, n_fizzled/n_cancelled
def test_series_router_counts_and_id_retry_and_standard(monkeypatch):
    records = [
        {"index": 1, "uuid": "u1", "status": "FIZZLED", "submitted_time": None,
         "job": {"name": "a.xy", "metadata": {"series": {"id": "s1", "name": "S", "order": 0}, "submission_settings": {"analysis_mode": "identification"}}}},
        {"index": 2, "uuid": "u2", "status": "CANCELLED", "submitted_time": None,
         "job": {"name": "b.xy", "metadata": {"series": {"id": "s1", "name": "S", "order": 1}}}},
    ]
    monkeypatch.setattr(series_router, "_query_series", lambda props, sid=None: records)
    listed = asyncio.run(series_router.list_series())["series"]
    assert listed[0]["n_failed"] == 2
    assert listed[0]["n_fizzled"] == 1
    assert listed[0]["n_cancelled"] == 1

    with pytest.raises(HTTPException) as exc:
        asyncio.run(series_router.retry_series("s1"))
    assert exc.value.status_code == 409
    assert "Identification series" in exc.value.detail

    seen = {}
    monkeypatch.setattr(series_router, "_build_job", lambda pat, name, **kw: seen.update(kw) or SimpleNamespace(metadata={}, uuid="u"))
    monkeypatch.setattr(series_router, "_queue", lambda job, user: 99)
    monkeypatch.setattr(series_router, "_wavelength_mismatch", lambda *a: None)
    monkeypatch.setattr("dara.server.series_router.load_pattern", lambda p: SimpleNamespace(angles=[10.0, 20.0]))
    files = [
        UploadFile(filename="t1.xy", file=BytesIO(b"10 1\n20 2\n")),
        UploadFile(filename="t2.xy", file=BytesIO(b"10 1\n20 2\n")),
    ]
    asyncio.run(series_router.submit_series(files, series_name="Std", elements='["Si"]', internal_standard='{"formula":"Si","wt_percent":10}'))
    assert seen["internal_standard"] == '{"formula":"Si","wt_percent":10}'


# 10. api_router.py: list_row analysis_mode & reference_list ignores library/additional_cifs
def test_api_router_list_row_analysis_mode_and_reference_list_ignores_extras(monkeypatch):
    row = api_router.list_row(
        {
            "index": 1, "uuid": "u", "status": "COMPLETED", "submitted_time": None,
            "job": {"name": "a.xy", "metadata": {"submission_settings": {"analysis_mode": "known_mixture"}}},
        },
        None,
    )
    assert row["analysis_mode"] == "known_mixture"

    dummy_cif = SimpleNamespace(filename="X_1_(cod_1)-0", name="X_1")
    monkeypatch.setattr("dara.search.quick_rank.reference_cifs", lambda refs: [dummy_cif])
    monkeypatch.setattr("dara.known_phases.formulas_of_cifs", lambda cifs: ["Si"])
    captured = {}

    class DummyMaker:
        def __init__(self, **kw):
            pass

        def make(self, **kw):
            captured.update(kw)
            return SimpleNamespace(metadata={})

    monkeypatch.setattr(api_router, "PhaseSearchMaker", DummyMaker)
    monkeypatch.setattr(api_router, "validate_analysis_range", lambda *a, **k: {})
    pattern = SimpleNamespace(angles=np.array([10.0, 20.0, 30.0]))
    job = api_router.build_submission_job(
        pattern,
        "sample.xy",
        reference_ids=["cod:1"],
        library_cif_ids=["deadbeef" * 4],
        additional_cifs=[SimpleNamespace(filename="extra")],
        use_cod=False,
        use_mp=False,
    )
    assert captured["additional_cifs"] == []
    assert job.metadata["submission_settings"]["library_cif_ids"] == []


# 11. retry_router.py: remedy_settings returns None for identification tasks
def test_retry_router_remedy_settings_none_for_identification():
    record = {
        "index": 5,
        "job": {"name": "id.xy", "metadata": {"submission_settings": {"analysis_mode": "identification"}}},
    }
    assert retry_router.remedy_settings(record) is None


# 12. quick_rank_router.py: union request.library_cif_ids with saved lib: IDs
def test_quick_rank_task_unions_library_ids(monkeypatch):
    monkeypatch.setattr(
        api_router, "_saved_task_input",
        lambda tid: (
            {
                "uuid": "u-1",
                "job": {
                    "name": "s.xy",
                    "metadata": {"submission_settings": {"reference_ids": ["lib:saved1"]}},
                },
            },
            {"elements": ["Si"], "precursors": [], "search_kwargs": {"wavelength": "Cu"}},
            SimpleNamespace(angles=np.array([10.0, 20.0]), intensities=np.array([1.0, 2.0])),
        ),
    )
    monkeypatch.setattr(api_router, "stored_search_match", lambda kwargs, saved: {})
    monkeypatch.setattr(quick_rank_router, "_exists", lambda ref: ref == "lib:saved1")
    monkeypatch.setattr(quick_rank_router, "_library_ids", lambda ids: list(ids))
    monkeypatch.setattr(quick_rank_router, "_mismatch", lambda *a: None)
    seen = {}

    async def fake_start(params, *a, **k):
        seen["library_ids"] = params["library_ids"]
        return {"status": "done"}

    monkeypatch.setattr(quick_rank_router, "_start_and_wait", fake_start)
    asyncio.run(quick_rank_router.quick_ranking_task(1, quick_rank_router.TaskQuickRankingRequest(library_cif_ids=["req1", "saved1"])))
    assert seen["library_ids"] == ["req1", "saved1"]


# 13. reference_library_router.py: MP ID search and canonical cif.name ref
def test_reference_library_mp_id_search_and_canonical_ref(tmp_path, monkeypatch):
    from dara import structure_db

    mp_dir = tmp_path / "mp"
    mp_dir.mkdir()
    (mp_dir / "library-rows-all.json").write_text(
        json.dumps({"rows": [{"material_id": "mp-19770", "formula": "Fe2O3", "spacegroup": 167, "e_above_hull": 0.0}]}),
        encoding="utf-8",
    )
    monkeypatch.setattr(structure_db, "mp_cache_dir", lambda: mp_dir)
    monkeypatch.setattr(structure_db, "cod_cache_dir", lambda: tmp_path / "cod")
    (tmp_path / "cod").mkdir()
    monkeypatch.setattr(ref_lib, "library_directory", lambda: tmp_path / "lib")
    monkeypatch.setattr(structure_db, "shared_cod_database", lambda: SimpleNamespace(preparsed_info={}))
    monkeypatch.setattr(ref_lib, "_mp_rows", lambda reduced: [])

    found = ref_lib.search_references("MP-19770")
    assert len(found) == 1 and found[0]["source"] == "mp:mp-19770"

    nacl = (
        "data_NaCl\n_symmetry_space_group_name_H-M 'P 1'\n"
        "loop_\n_symmetry_equiv_pos_as_xyz\nx,y,z\n"
        "_cell_length_a 5.64\n_cell_length_b 5.64\n_cell_length_c 5.64\n"
        "_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 90\n"
        "loop_\n_atom_site_label\n_atom_site_type_symbol\n_atom_site_fract_x\n_atom_site_fract_y\n_atom_site_fract_z\n"
        "Na1 Na 0 0 0\nCl1 Cl 0.5 0.5 0.5\n"
    ).encode()
    added = asyncio.run(ref_lib.add_reference_cif(UploadFile(filename="custom_name.cif", file=BytesIO(nacl)), ""))
    assert added["ref"] == "NaCl_221"
    matches = ref_lib.search_references("NaCl")
    assert matches[0]["ref"] == "NaCl_221"


# 14. peak_significance.py: skips failed sticks and writes canonical range
def test_peak_significance_skips_failed_and_writes_canonical_range(tmp_path, monkeypatch):
    from dara import cif as cif_mod
    from dara import structure_db
    from dara.search import prefilter
    from dara.search import quick_rank as qr

    (tmp_path / "1.cif").write_text("data_1\n")
    (tmp_path / "2.cif").write_text("data_2\n")
    monkeypatch.setattr(ps, "_STOP", SimpleNamespace(is_set=lambda: False))
    monkeypatch.setattr(ps, "_cif_cell_volume", lambda p: 100.0)
    monkeypatch.setattr(ps, "yield_cpu", lambda: None)
    monkeypatch.setattr(structure_db, "cod_cache_dir", lambda: tmp_path)
    monkeypatch.setattr(
        structure_db,
        "cod_candidate_rows",
        lambda elements, precursors, e_hull: [
            ("Al2O3", "1", 167, 0.0),
            ("TiO2", "2", 136, 0.0),
        ],
    )
    monkeypatch.setattr(qr, "_cod_theoretical", lambda p: False)
    monkeypatch.setattr(qr, "cached_sticks", lambda src, wl, rng: "failed" if src == "cod:1" else None)
    monkeypatch.setattr(
        cif_mod.Cif,
        "from_file",
        classmethod(lambda cls, p: SimpleNamespace(to_structure=lambda: SimpleNamespace(volume=100.0, lattice=object()))),
    )
    written = []
    monkeypatch.setattr(
        prefilter,
        "simulate_structure_reflections",
        lambda st, wl, rng: (np.array([15.0, 45.0, 80.0]), np.array([50.0, 100.0, 20.0]), np.array([5.9, 2.0, 1.2])),
    )
    monkeypatch.setattr(qr, "_write_sticks", lambda path, lo, hi, failed, tt, inten, d: written.append((lo, hi, len(tt))))
    monkeypatch.setattr(qr, "stick_path", lambda src, wl: tmp_path / f"{src.replace(':', '_')}.npz")

    out = ps._simulate_cod_pool(["Al", "Ti", "O"], [], 1.5406, (20.0, 50.0), fetch=False)
    assert len(out) == 1 and out[0]["code"] == "2"
    assert written == [(1.0, 90.0, 3)]
    assert out[0]["two_theta"].tolist() == [45.0]


# 15. update_router.py: install-failed endpoint and 30s expiry
def test_update_router_install_failed_and_timeout(monkeypatch):
    monkeypatch.setattr(up, "_check", {"at": None, "result": None})
    monkeypatch.setattr(up, "_job", {"state": "installing", "progress": 100, "error": None})
    monkeypatch.setattr(up, "_installing_at", 100.0)
    monkeypatch.setattr(up, "check", lambda refresh=False: up._empty())

    # Still within timeout -> stays installing
    monkeypatch.setattr(up.time, "monotonic", lambda: 120.0)
    assert up.status()["state"] == "installing"

    # Past 30s -> auto-expires to error
    monkeypatch.setattr(up.time, "monotonic", lambda: 131.0)
    expired = up.status()
    assert expired["state"] == "error" and expired["progress"] is None and expired["error"]

    # install-failed resets installing -> error
    monkeypatch.setattr(up, "_job", {"state": "installing", "progress": 100, "error": None})
    monkeypatch.setattr(up, "_installing_at", 200.0)
    res = asyncio.run(up.install_failed(up.InstallFailedRequest(error="Launch denied")))
    assert res["state"] == "error" and res["error"] == "Launch denied"


# 16. internal_standard.py: falls back to formula match when phase name changed
def test_internal_standard_falls_back_to_formula_when_phase_missing():
    phases = [
        {"name": "Si_227_(cod_2)-0", "formula": "Si", "weight_percent": 12.5, "weight_esd_percent": 0.2},
        {"name": "Fe2O3_167_(cod_1)-0", "formula": "Fe2O3", "weight_percent": 87.5, "weight_esd_percent": 0.2},
    ]
    out = internal_standard.quantify(phases, {"formula": "Si", "wt_percent": 10.0, "phase": "Si_227_(cod_old)-0"})
    assert out["status"] == "ok"
    assert out["standard_phase"] == "Si_227_(cod_2)-0"
    assert out["scale"] == pytest.approx(0.8)
