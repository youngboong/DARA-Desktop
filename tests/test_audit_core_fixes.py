"""Focused regression tests for Worker 1 core engine, parsing, search, CLI, and launcher fixes."""

from __future__ import annotations

import json
import re
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import numpy as np
import pytest

from dara import jobs
from dara.client import DaraClient
from dara.eflech_worker import EflechWorker
from dara.generate_control_file import generate_control_file
from dara.instrument_profiles import fwhm_curve_from_standard
from dara.miller import space_group_number
from dara.refinement_status import structure_results
from dara.result import (
    DiaResult,
    LstResult,
    PhaseResult,
    RefinementMetrics,
    RefinementResult,
    get_result,
    parse_dia,
    parse_lst,
    parse_lst_value,
    parse_par,
)
from dara.search.core import run_expansion_loop
from dara.search.data_model import SearchNodeData, SearchResult
from dara.search.tree import (
    BaseSearchTree,
    SearchTree,
    calculate_fom_and_strain,
    get_natural_break_results,
)
from dara.utils import process_phase_name
from dara.watch import watch_folder
from dara.xrd import PatternFormatError, load_raw


def _minimal_lst_text(
    *,
    header_extra: str = "1-rho=12.5%",
    rpb_part: str = "Rpb=15.0%  ",
    include_atoms: bool = True,
    gewicht_line: str = "GEWICHT=0.5000+-0.0100",
    phase_bgmn_name: str = "PhaseA",
) -> str:
    atoms_block = (
        f"Atomic positions for phase {phase_bgmn_name}\n"
        "---------------------------------------------\n"
        "  4     0.0000  0.0000  0.0000     E=(NI+2(1.0000))\n"
        if include_atoms
        else ""
    )
    return (
        "Rietveld refinement to file(s) sample.xy\n"
        "BGMN version 4.2.22, 100 measured points, 1 peaks, 5 parameters\n"
        "12 iteration steps\n\n"
        f"Rp=3.0%  {rpb_part}R=4.0%  Rwp=-5.0e-01% Rexp=2.5e+00%\n"
        "Durbin-Watson d=1.2e+00\n"
        f"{header_extra}\n\n"
        "Global parameters and GOALs\n"
        "****************************\n"
        "EPS2=-0.0010+-0.0001\n\n"
        f"Local parameters and GOALs for phase {phase_bgmn_name}\n"
        "******************************************************\n"
        "SpacegroupNo=225\n"
        "HermannMauguin=Fm-3m\n"
        "XrayDensity=6.0\n"
        "Rphase=4.0%\n"
        "UNIT=NM\n"
        "A=0.4180+-UNDEF\n"
        f"{gewicht_line}\n"
        f"{atoms_block}"
    )


def test_parse_lst_handles_missing_rpb_rho_signed_sci_and_missing_atoms(tmp_path):
    lst_path = tmp_path / "sample.lst"
    lst_path.write_text(
        _minimal_lst_text(
            header_extra="",
            rpb_part="",
            include_atoms=False,
            gewicht_line="GEWICHT=SPHAR4, MeanValue(GEWICHT)=1.23e-04",
        ),
        encoding="utf-8",
    )
    lst = parse_lst(lst_path, ["Phase_A"])
    assert lst.rpb is None
    assert lst.rho is None
    assert lst.rwp == pytest.approx(-0.5)
    assert lst.rexp == pytest.approx(2.5)
    assert lst.d == pytest.approx(1.2)
    phase = lst.phases_results["Phase_A"]
    assert phase.gewicht == pytest.approx(1.23e-4)
    assert phase.gewicht_name == "SPHAR4"
    assert phase.a == pytest.approx(0.418)
    assert phase.atom_positions == []
    assert phase.atom_positions_string == ""


def test_phase_result_optional_defaults_and_gewicht_undef_error():
    phase = PhaseResult()
    assert phase.spacegroup_no is None
    assert phase.hermann_mauguin is None
    assert phase.xray_density is None
    assert phase.rphase is None
    assert phase.unit == "NM"
    assert phase.gewicht is None
    assert phase.gewicht_name is None

    undef_phase = PhaseResult(GEWICHT="SPHAR4, MeanValue(GEWICHT)=UNDEF")
    assert undef_phase.gewicht is None
    assert undef_phase.gewicht_name == "SPHAR4"

    err_phase = PhaseResult(GEWICHT="SPHAR2, MeanValue(GEWICHT)=ERROR")
    assert err_phase.gewicht is None
    assert err_phase.gewicht_name == "SPHAR2"

    assert parse_lst_value("0.4180+-UNDEF") == pytest.approx(0.418)
    assert parse_lst_value("1.5e-2+-ERROR") == pytest.approx(0.015)
    assert parse_lst_value("UNDEF+-0.01") is None


def test_parse_par_maps_by_name_not_position_and_strips_lines(tmp_path):
    par_path = tmp_path / "sample.par"
    par_path.write_text(
        "PEAKZAHL=1 TITEL=x LAMBDA=CU POL=1.00000 EPS1=0.0 EPS2=0.0\n"
        "  2 1000.0 0.50000 PHASE=PhaseB 1 0 0  \n",
        encoding="utf-8",
    )
    df = parse_par(par_path, ["Phase_A", "Phase-B"])
    assert len(df) == 1
    assert df.loc[0, "phase"] == "Phase-B"
    assert df.loc[0, "phase_idx"] == 1

    sav_path = tmp_path / "sample.sav"
    sav_path.write_text(
        "STRUC[1]=Alpha.str\nSTRUC[2]=Beta.str\nEPS1=0.0\nEPS2=0.0\n",
        encoding="utf-8",
    )
    lst_text = (
        _minimal_lst_text(phase_bgmn_name="CustomA")
        + "\n"
        "Local parameters and GOALs for phase Custom-B\n"
        "******************************************************\n"
        "SpacegroupNo=225\n"
        "GEWICHT=0.5000+-0.0100\n"
    )
    (tmp_path / "sample.lst").write_text(lst_text, encoding="utf-8")
    (tmp_path / "sample.dia").write_text(
        "header\n20.0 100.0 99.0 10.0 50.0 39.0\n", encoding="utf-8"
    )
    (tmp_path / "sample.par").write_text(
        "PEAKZAHL=1 TITEL=x LAMBDA=CU POL=1.00000 EPS1=0.0 EPS2=0.0\n"
        "  2 1000.0 0.50000 PHASE=Custom-B 1 0 0\n",
        encoding="utf-8",
    )
    res = get_result(sav_path)
    assert list(res.peak_data["phase"]) == ["Beta"]
    assert list(res.peak_data["phase_idx"]) == [1]
    assert len(res.plot_data.x) == 1


def test_parse_dia_single_row_and_empty(tmp_path):
    empty_dia = tmp_path / "empty.dia"
    empty_dia.write_text("header\n", encoding="utf-8")
    res_empty = parse_dia(empty_dia, ["A"])
    assert res_empty.x == []
    assert res_empty.structs == {"A": []}

    single_dia = tmp_path / "single.dia"
    single_dia.write_text("header\n20.0 10.0 9.0 1.0 8.0\n", encoding="utf-8")
    res_single = parse_dia(single_dia, ["A"])
    assert res_single.x == [20.0]
    assert res_single.structs == {"A": [8.0]}


def test_process_phase_name_strips_specials_and_prefixes_digit():
    assert process_phase_name("2Bi2O3-a:b@c") == "P2Bi2O3abc"
    assert process_phase_name("ZnO_186_(cod_9004178)-0") == "ZnO186cod90041780"
    empty_out = process_phase_name("!@#$-")
    assert empty_out.startswith("P") and re.fullmatch(r"[A-Za-z]+", empty_out)


def test_refinement_maker_passes_correct_kwargs(monkeypatch, tmp_path):
    monkeypatch.chdir(tmp_path)
    captured = {}

    class FakeCif:
        data = {"Fe": {}}

        def __str__(self):
            return "data_Fe\n"

    class FakeXrd:
        def to_xy_file(self, path):
            Path(path).write_text("10.0 100.0\n", encoding="utf-8")

    fake_result = SimpleNamespace(lst_data=SimpleNamespace(rwp=3.5))
    monkeypatch.setattr(jobs, "do_refinement", lambda **kw: captured.update(kw) or fake_result)
    monkeypatch.setattr(jobs, "RefinementDocument", lambda **kw: kw)
    maker = jobs.RefinementMaker(save=True)
    maker.make.original(maker, FakeXrd(), [FakeCif()], instrument_name="CustomInst")
    assert "phases" in captured and "phase_paths" not in captured
    assert captured["instrument_profile"] == "CustomInst"
    assert "instrument_name" not in captured


def test_structure_results_uses_highest_occupancy_and_bare_element():
    phase = SimpleNamespace(
        atom_positions=[
            {
                "multiplicity": 4,
                "xyz": [0.0, 0.0, 0.0],
                "species": {"O-2": 0.15, "Ni+2": 0.85},
                "refined": {},
            }
        ],
        atom_positions_string="",
    )
    spec = {
        "thermal": "per_element",
        "positions": [],
        "occupancy": [{"kind": "vacancy", "site": 0, "element": "ni"}],
    }
    values = {"BNI": (0.008, 0.001), "occ0": (0.85, 0.02)}
    out = structure_results(phase, spec, values)
    assert out["sites"][0]["b_iso"] == pytest.approx({"value": 0.8, "esd": 0.1, "state": "refined"})
    assert [p["name"] for p in out["parameters"]] == ["occ0", "BNI"]
    species_by_el = {s["element"]: s["occupancy"]["esd"] for s in out["sites"][0]["species"]}
    assert species_by_el["Ni+2"] == pytest.approx(0.02)
    assert species_by_el["O-2"] is None


def test_tree_rho_rpb_none_guards_and_warm_start_clamping(monkeypatch, tmp_path):
    from dara.refine import RefinementPhase

    lst = LstResult(
        raw_lst="",
        pattern_name="p.xy",
        num_steps=1,
        Rp=1.0,
        Rpb=None,
        R=1.0,
        Rwp=2.0,
        Rexp=1.0,
        d=None,
        rho=None,
        phases_results={
            "A": PhaseResult(A=0.4, GEWICHT=1.0, B1=0.05, k1=2.0),
        },
        EPS1=0.5,
        EPS2=-0.5,
    )
    res = SimpleNamespace(lst_data=lst)
    monkeypatch.setattr("dara.search.tree.cached_initial_lattice_abc", lambda _: (4.0, 4.0, 4.0))
    fom, strain = calculate_fom_and_strain(RefinementPhase(path=Path("A.cif")), res)
    assert np.isfinite(fom) and strain == pytest.approx(0.0)

    ref_res = RefinementResult(
        lst_data=lst,
        plot_data=DiaResult(x=[0.0], y_obs=[0.0], y_calc=[0.0], y_bkg=[0.0], structs={}),
        peak_data={},
        refinement_metrics=RefinementMetrics(rwp=2.0),
    )
    sr = SearchResult(
        phases=((RefinementPhase(path=Path("A.cif")),),),
        foms=((1.0,),),
        lattice_strains=((0.0,),),
        refinement_result=ref_res,
        number_of_pinned_phases=0,
        missing_peaks=[],
        extra_peaks=[],
    )
    assert get_natural_break_results([sr]) == [sr]
    assert get_natural_break_results([]) == []

    # Warm-start skips fixed specs and clamps active bounds.
    st = SearchTree.__new__(SearchTree)
    st.pinned_phases = []
    phase_a = RefinementPhase(path=Path("A.cif"), params={"k1": "0_0^1", "b1": "fixed"})
    st.cif_paths = [phase_a]
    st.refinement_params = {"eps1": "fixed", "eps2": "0_-0.05^0.05"}
    st.phase_params = {"k1": "0_0^1", "b1": "0_0^0.01"}
    st._screen_phases = lambda _: {phase_a: res}
    updated = st._get_all_cleaned_phases_result()
    updated_phase = next(iter(updated))
    assert st.refinement_params["eps1"] == "fixed"
    assert st.refinement_params["eps2"] == "-0.050000_-0.05^0.05"
    assert updated_phase.params["k1"] == "1.000000_0.0^1.0"
    assert updated_phase.params["b1"] == "fixed"


def test_duplicate_phase_set_excludes_parent_from_leaves():
    from dara.refine import RefinementPhase

    pa = RefinementPhase(path=Path("A.cif"))
    pb = RefinementPhase(path=Path("B.cif"))
    pc = RefinementPhase(path=Path("C.cif"))
    lst_ok = LstResult(
        raw_lst="",
        pattern_name="p.xy",
        num_steps=1,
        Rp=1.0,
        Rpb=10.0,
        R=1.0,
        Rwp=2.0,
        Rexp=1.0,
        d=1.0,
        rho=1.0,
        phases_results={},
    )
    fake_res = RefinementResult(
        lst_data=lst_ok,
        plot_data=DiaResult(x=[0.0], y_obs=[0.0], y_calc=[0.0], y_bkg=[0.0], structs={}),
        peak_data={},
        refinement_metrics=RefinementMetrics(rwp=2.0),
    )
    tree_kwargs = {
        "pattern_path": Path("p.xy"),
        "all_phases_result": {},
        "peak_obs": np.empty((0, 2)),
        "refine_params": {},
        "phase_params": {},
        "intensity_threshold": 0.1,
        "wavelength": "Cu",
        "instrument_profile": "Aeris-fds-Pixcel1d-Medipix3",
        "express_mode": False,
        "maximum_grouping_distance": 0.1,
        "max_phases": 3,
        "rpb_threshold": 1.0,
    }
    tree = SearchTree.__new__(SearchTree)
    BaseSearchTree.__init__(tree, **tree_kwargs)
    tree.express_mode = False
    tree.phases_grouped = {}
    tree.create_node(
        identifier="root",
        data=SearchNodeData(current_result=None, current_phases=[], status="expanded"),
    )
    subtree = BaseSearchTree(**tree_kwargs)
    subtree.create_node(
        identifier="b",
        data=SearchNodeData(current_result=fake_res, current_phases=[pb], status="expanded", group_id=0),
    )
    subtree.create_node(
        identifier="ba",
        parent="b",
        data=SearchNodeData(current_result=fake_res, current_phases=[pb, pa], status="pending", group_id=0),
    )
    subtree.create_node(
        identifier="bc",
        parent="b",
        data=SearchNodeData(current_result=fake_res, current_phases=[pb, pc], status="no_improvement", group_id=0),
    )

    def fake_submit(t, nid):
        return nid

    def fake_wait(pending):
        return pending[:1], pending[1:]

    def fake_get_loop(task):
        if task == "root":
            out = BaseSearchTree(**tree_kwargs)
            out.create_node(
                identifier="root",
                data=SearchNodeData(current_result=None, current_phases=[], status="expanded"),
            )
            out.create_node(
                identifier="a",
                parent="root",
                data=SearchNodeData(current_result=fake_res, current_phases=[pa], status="pending", group_id=0),
            )
            out.create_node(
                identifier="b",
                parent="root",
                data=SearchNodeData(current_result=fake_res, current_phases=[pb], status="pending", group_id=0),
            )
            return out
        if task == "a":
            out = BaseSearchTree(**tree_kwargs)
            out.create_node(
                identifier="a",
                data=SearchNodeData(current_result=fake_res, current_phases=[pa], status="expanded", group_id=0),
            )
            out.create_node(
                identifier="ab",
                parent="a",
                data=SearchNodeData(current_result=fake_res, current_phases=[pa, pb], status="pending", group_id=0),
            )
            return out
        if task == "b":
            return subtree
        out = BaseSearchTree(**tree_kwargs)
        out.create_node(
            identifier=task,
            data=SearchNodeData(current_result=fake_res, current_phases=[pa, pb], status="expanded", group_id=0),
        )
        return out

    run_expansion_loop(
        tree,
        max_worker=1,
        submit=fake_submit,
        wait=fake_wait,
        get=fake_get_loop,
    )
    assert tree.get_node("ba").data.status == "duplicate_phase_set"
    leaves = tree.get_search_results()
    assert len(leaves) == 1
    assert {p.path.stem for grp in leaves[0].phases for p in grp} == {"A", "B"}


def test_watch_excludes_prefilter_and_screening_timeout(tmp_path):
    pat = tmp_path / "sample.xy"
    pat.write_text("10.0 100.0\n20.0 200.0\n", encoding="utf-8")
    client = MagicMock()
    client.identify.return_value = {"task_id": 1, "status": "COMPLETED", "needs_human_review": False}
    code = watch_folder(
        client,
        tmp_path,
        mode="identification",
        include_existing=True,
        settle_seconds=0.0,
        once=True,
        quiet=True,
        candidate_prefilter=True,
        screening_timeout_s=30.0,
    )
    assert code == 0
    _, kwargs = client.identify.call_args
    assert "candidate_prefilter" not in kwargs
    assert "screening_timeout_s" not in kwargs


def test_batch_sequential_sets_elemental_mode_for_per_file_chemistry(tmp_path):
    p1 = tmp_path / "a.xy"
    p2 = tmp_path / "b.xy"
    p1.write_text("10 1\n", encoding="utf-8")
    p2.write_text("10 1\n", encoding="utf-8")
    client = DaraClient("http://localhost:8898")
    captured = {}

    def fake_post(url, data=None, files=None, timeout=None):
        captured["data"] = dict(data or {})
        resp = MagicMock()
        resp.raise_for_status.return_value = None
        resp.json.return_value = {"task_ids": [1, 2], "series_id": "s1"}
        return resp

    with patch.object(client.session, "post", side_effect=fake_post):
        client.batch(
            [p1, p2],
            sequential=True,
            per_file_chemistry=True,
            wait=False,
        )
    assert captured["data"]["analysis_mode"] == "elemental"


def test_eflech_breakpoints_clamps_poly_order_and_guards_empty_neg_residuals():
    xy = np.column_stack([np.linspace(20.0, 22.0, 6), np.full(6, 100.0)])
    bps = EflechWorker.get_background_breakpoints(ru=15, xy_content=xy)
    assert len(bps) >= 2
    assert bps[0]["mean"] == pytest.approx(20.0)
    assert bps[-1]["mean"] == pytest.approx(22.0)


def test_instrument_profiles_empty_reflections_does_not_crash(monkeypatch):
    angles = np.linspace(10.0, 80.0, 500)
    intensities = np.full_like(angles, 10.0)
    intensities[100] = 500.0
    monkeypatch.setattr(
        "dara.search.prefilter.simulate_reflections",
        lambda *a, **kw: (np.array([]), np.array([]), np.array([])),
    )
    report = fwhm_curve_from_standard(angles, intensities, standard="LaB6", wavelength="Cu")
    assert report["usable"] is False
    assert report["peak_count"] == 0


def test_generate_control_file_does_not_overwrite_pattern_in_place(tmp_path):
    pat = tmp_path / "same.xy"
    original = "0.5 0.0\n15.0 100.0\n20.0 200.0\n25.0 50.0\n"
    pat.write_text(original, encoding="utf-8")
    str_file = tmp_path / "A.str"
    str_file.write_text("PHASE=A\n", encoding="utf-8")
    with pytest.warns(UserWarning):
        generate_control_file(pat, [str_file], "Aeris-fds-Pixcel1d-Medipix3", working_dir=tmp_path)
    assert pat.read_text(encoding="utf-8") == original


def test_load_raw_rejects_invalid_count_and_truncation(tmp_path):
    raw = tmp_path / "bad.raw"
    buf = bytearray(3162)
    buf[3154:3158] = (1).to_bytes(4, "little")
    raw.write_bytes(buf)
    with pytest.raises(PatternFormatError):
        load_raw(raw)

    buf[3154:3158] = (500).to_bytes(4, "little")
    raw.write_bytes(buf)
    with pytest.raises(PatternFormatError):
        load_raw(raw)


def test_space_group_number_supports_uploaded_cif_names():
    assert space_group_number("ZnO_186_(cod_9004178)-0") == 186
    assert space_group_number("FeBiO3_161") == 161
    assert space_group_number("NoGroup") == 0


def test_eflech_slices_xy_to_wmin_wmax_before_teil_check(monkeypatch, tmp_path):
    worker = EflechWorker.__new__(EflechWorker)
    pat = tmp_path / "p.xy"
    xy = np.column_stack([np.linspace(10.0, 90.0, 81), np.full(81, 100.0)])
    np.savetxt(pat, xy)
    seen = {}

    def fake_gen(pattern_path, **kw):
        ctrl = pattern_path.parent / "control.sav"
        ctrl.write_text("WMIN2[1]==20.0\nWMAX2[1]==35.0\n", encoding="utf-8")
        return ctrl

    monkeypatch.setattr(worker, "generate_control_file", fake_gen)
    monkeypatch.setattr(worker, "run_eflech", lambda *a, **kw: "RU=3\n" if kw.get("mode") == "teil" else "")
    monkeypatch.setattr(worker, "parse_peak_list", lambda *a, **kw: None)
    monkeypatch.setattr(
        worker,
        "_teil_ranges_need_patch",
        lambda wmins, wmaxs, span: seen.setdefault("span", span) is not None,
    )
    monkeypatch.setattr(
        worker,
        "patch_control_file_after_teil",
        lambda ctrl, ru, arr: seen.setdefault("patched_bounds", (float(arr[0, 0]), float(arr[-1, 0]))),
    )
    worker.run_peak_detection(pat, wmin=20.0, wmax=40.0)
    assert seen["span"] == pytest.approx(20.0)
    assert seen["patched_bounds"] == (20.0, 40.0)


def test_identification_allows_none_model(monkeypatch):
    from dara import identification

    fake_cif = SimpleNamespace(
        filename="ZnO_186_(cod_1)-0",
        to_structure=lambda: SimpleNamespace(
            composition=SimpleNamespace(reduced_formula="ZnO")
        ),
    )
    fake_ctx = SimpleNamespace(
        lam1=1.540598,
        profile=SimpleNamespace(lo=10.0, hi=80.0),
    )
    monkeypatch.setattr("dara.search.quick_rank._context", lambda *a, **kw: (fake_ctx, None))
    monkeypatch.setattr("dara.search.quick_rank.reference_path", lambda ref: Path("ZnO.cif"))
    monkeypatch.setattr(
        "dara.search.quick_rank.simulate_sticks",
        lambda *a, **kw: (np.array([31.8, 36.2]), np.array([60.0, 100.0]), np.array([2.81, 2.48])),
    )
    monkeypatch.setattr(
        "dara.search.quick_rank._score",
        lambda ctx, cand: {
            "model": None,
            "score": 0.0,
            "explained": 0.0,
            "matched": 0,
            "expected": 2,
            "scale": None,
            "shift": None,
            "amplitude": None,
        },
    )
    monkeypatch.setattr(
        "dara.rir.reflection_lines",
        lambda *a, **kw: {
            "two_theta": np.array([31.8, 36.2]),
            "d": np.array([2.81, 2.48]),
            "hkl": [(1, 0, 0), (1, 0, 1)],
            "intensity": np.array([60.0, 100.0]),
            "multiplicity": np.array([6, 12]),
        },
    )
    monkeypatch.setattr(
        "dara.search.quick_rank.residual_step",
        lambda *a, **kw: {"steps": [{"gain": 0.0}], "explained": 0.0},
    )
    phases, explained = identification.identify(
        np.linspace(10.0, 80.0, 100),
        np.full(100, 10.0),
        [fake_cif],
        ["cod:1"],
    )
    assert len(phases) == 1
    assert phases[0]["amplitude"] == 0.0
    assert phases[0]["lattice_scale"] == 1.0
    assert explained == 0.0


def test_dara_launcher_source_is_csharp5_and_has_fixes():
    text = Path("packaging/launcher/AutrixLauncher.cs").read_text(encoding="utf-8")
    assert "void PostZoomFactor(bool sync)" in text
    assert r'\"zoom-query\"' in text
    assert "webViewReady.IsFaulted || webViewReady.IsCanceled" in text
    assert "api/update/install-failed" in text
    assert '$\"' not in text
    assert "?." not in text
    assert "out var " not in text
