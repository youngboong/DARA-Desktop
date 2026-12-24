"""Identification results (search-match without refinement) and the search-match residual step."""

import asyncio
import io
import json
import re
import shutil
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from dara.export.peak_profile import doublet, doublet_area
from dara.export.pattern_treatment import kalpha_pair
from dara.rir import calculated_rir, diffracting_power
from dara.search import quick_rank as qr
from test_quick_rank import A_D, A_I, B_D, B_I, C_D, C_I, _cand, _pattern
from test_rir import RUTILE, ZNO, _structure

IDS = ["cod:9004178", "cod:9007432"]  # ZnO, rutile
WEIGHTS = {"ZnO": 0.3, "TiO2": 0.7}


def _mixture_xy() -> tuple[bytes, list[float]]:
    """ZnO/rutile pattern (Kα1+Kα2 pseudo-Voigt lines, areas ∝ w·I/(V²ρ), Poisson noise) as .xy
    text, and the positions a peak search finds."""
    pair = kalpha_pair("Cu")
    x = np.arange(20.0, 90.0, 0.01)
    clean = np.full(x.shape, 100.0)
    unit, positions = doublet_area(1.0, 0.1, 0.5, pair), []
    for phase, path in (("ZnO", ZNO), ("TiO2", RUTILE)):
        structure = _structure(path)
        lines = calculated_rir(structure, "Cu")["lines"]
        for two_theta, intensity in zip(lines["two_theta"], lines["intensity"]):
            if two_theta < 89:
                height = 4.0e7 * WEIGHTS[phase] * diffracting_power(structure, intensity) / unit
                clean += doublet(x, two_theta, height, 0.1, 0.5, pair)
                if height > 30:
                    positions.append(float(two_theta))
    y = np.random.default_rng(1).poisson(clean).astype(float)
    text = "\n".join(f"{a:.4f} {b:.1f}" for a, b in zip(x, y)) + "\n"
    return text.encode(), sorted(positions)


@pytest.fixture
def server(tmp_path, monkeypatch):
    """Private task stores and COD cache with the two reference CIFs; the peak search (EFLECH)
    returns the true line positions."""
    from dara.server import quick_refine

    monkeypatch.setenv("DARA_SERVER_MONTYDB_PATH", str(tmp_path / "montydb"))
    monkeypatch.setenv("DARA_COD_CACHE_DIR", str(tmp_path / "cod"))
    (tmp_path / "cod").mkdir()
    shutil.copy(ZNO, tmp_path / "cod" / "9004178.cif")
    shutil.copy(RUTILE, tmp_path / "cod" / "9007432.cif")
    content, positions = _mixture_xy()
    monkeypatch.setattr(quick_refine, "_compute_peaks", lambda *a, **k: pd.DataFrame(
        {"2theta": positions, "intensity": [1.0] * len(positions)}))
    return content


def _create(content, **fields):
    from fastapi import UploadFile

    from dara.server import identification_router

    form = {"user": "amy", "reference_ids": json.dumps(IDS), "elements": '["Zn","Ti","O"]',
            "precursor_formulas": "[]", "wavelength": "Cu", "two_theta_min": None, "two_theta_max": None,
            "excluded_ranges": "[]", "instrument_profile": "Aeris-fds-Pixcel1d-Medipix3", "sample": "batch 7",
            "confirm_wavelength": False, **fields}
    if content is None:  # the stored pattern of another task (form field source_task_id)
        return identification_router.create_identification(**form)
    return identification_router.create_identification(pattern_file=UploadFile(io.BytesIO(content), filename="mix.xy"), **form)


def test_identification_task_and_its_result_tools(server):
    from fastapi import HTTPException

    from dara.server import api_router, cell_refinement_router, identification_router
    from dara.server.utils import get_worker_store

    async def scenario():
        created = await _create(server)
        assert created["status"] == "COMPLETED"
        task_id = created["wf_id"]
        payload = await api_router.result(task_id)
        assert payload["analysis_mode"] == "identification" and payload["final_result"] is None
        assert payload["best_rwp"] is None and payload["sample"] == "batch 7"
        zno, rutile = payload["phases"]
        assert zno["name"].endswith("(cod_9004178)") and rutile["name"].endswith("(cod_9007432)")
        for phase in payload["phases"]:
            assert phase["matched"] == phase["expected"] > 0 and phase["lattice_scale"] == pytest.approx(1.0, abs=0.003)
            assert phase["weight_percent"] is None and phase["observed_peaks"] > 0
            assert abs(phase["shift"]) < 0.3 and phase["shift_at_limit"] is False  # the 2θ shift, inside its window
        assert zno["rir_weight_percent"] == pytest.approx(30, abs=4)
        assert rutile["rir_weight_percent"] == pytest.approx(70, abs=4)
        assert payload["rir_complete"] is True and payload["rir_missing"] == []
        assert payload["peak_counts"]["unexplained"] == 0 and payload["explained"] > 0.5
        assert payload["instrument_corrected"] is False
        assert set(payload["scherrer_by_phase"]) == {zno["name"], rutile["name"]}
        assert all(entry["median"] > 0 and entry["n"] > 0 for entry in payload["scherrer_by_phase"].values())
        assert payload["capabilities"]["report"] and payload["capabilities"]["figure"]
        assert payload["capabilities"]["table_csv"] is False

        plot = json.loads((await api_router.plot(task_id, None, None)).body)
        assert [trace["name"] for trace in plot["data"][:2]] == ["Observed", "Background"]
        assert plot["data"][0]["mode"] == "lines"  # the measured pattern as a line
        # one strip per phase under the pattern (axis y2), then the observed peaks' strip, then legend proxies (F27)
        assert [(trace.get("meta"), trace.get("yaxis")) for trace in plot["data"][2:]] == [
            ("reference-sticks", "y2")] * 2 + [("observed-peaks", "y2")] + [("reference-legend", None)] * 2
        assert plot["data"][2]["showlegend"] is False and plot["data"][3]["showlegend"] is False
        proxies = [trace for trace in plot["data"] if trace.get("meta") == "reference-legend"]
        assert [p["mode"] for p in proxies] == ["markers", "markers"]
        assert [p["marker"]["symbol"] for p in proxies] == [142, 142]
        assert [p["legendgroup"] for p in proxies] == [plot["data"][2]["legendgroup"], plot["data"][3]["legendgroup"]]
        assert [p["marker"]["color"] for p in proxies] == [plot["data"][2]["line"]["color"], plot["data"][3]["line"]["color"]]
        assert plot["data"][2]["name"] == "ZnO (<i>P</i>6<sub>3</sub><i>mc</i>, COD 9004178)"  # as the table
        assert " · " not in plot["data"][3]["name"] and "P42" not in plot["data"][3]["name"]
        sticks = plot["data"][2]  # Miller indices in the hover as the app writes them, one text per point
        assert "hkl %{text}" in sticks["hovertemplate"] and len(sticks["text"]) == len(sticks["customdata"])
        assert "(101)" in sticks["text"] and not any("-" in text for text in sticks["text"])
        assert plot["layout"]["xaxis2"]["matches"] == "x" and plot["layout"]["yaxis2"]["domain"][1] < plot["layout"]["yaxis"]["domain"][0]
        assert not any(trace["name"] in ("Calculated", "Difference") for trace in plot["data"])
        # an unexplained peak is marked under the pattern and in the accent colour of the peak strip
        from monty.json import MontyDecoder

        from dara.server.utils import get_result_store

        with get_worker_store() as store:
            uuid = store.query_one({"index": task_id})["uuid"]
        with get_result_store() as store:
            document = MontyDecoder().process_decoded(store.query_one({"uuid": uuid})["output"])
        document.__dict__["unexplained_peaks"] = [[40.0, 50.0, 2.25]]  # the cached property's value
        traces = document.figure([31.77, 40.0]).data
        marked = next(trace for trace in traces if trace.meta == "diagnostic")
        assert marked.name == "Unexplained peaks" and list(marked.x) == [40.0]
        strips = [[float(v) for v in trace.x[::3]] for trace in traces if trace.meta == "observed-peaks"]
        assert strips == [[31.77], [40.0]]  # explained, then unexplained (accent)

        peaks = await api_router.task_peaks(task_id, None)
        row = next(r for r in peaks["rows"] if r["phase"] == zno["name"] and (r["h"], r["k"], r["l"]) == (1, 0, 1))
        assert row["d_angstrom"] == pytest.approx(2.476, abs=0.01) and row["intensity_rel_phase_percent"] == 100.0
        observed = await api_router.task_peaks_measured(task_id, None, 0.89, None, None)
        assert observed["unassigned"] == 0 and all(r["size_nm"] for r in observed["rows"] if r["fit_note"] is None)
        rir = await api_router.task_rir_quantification(task_id, None)
        assert rir["complete"] and all(r["weight_percent_rietveld"] is None for r in rir["phases"])
        wh = await api_router.task_williamson_hall(task_id, None, 0.89, None, None)
        assert {p["phase"] for p in wh["phases"]} == {zno["name"], rutile["name"]}
        cell = await cell_refinement_router.task_cell_refinement(task_id, None, None, 0, 0, None, "unit")
        assert cell["rietveld_shift"] is None
        a = next(p for p in cell["phases"] if p["phase"] == zno["name"])
        assert a["rietveld"] is None and a["note"] is None and a["parameters"]["a"]["value"] == pytest.approx(3.25, abs=0.01)
        fit_csv = (await api_router.task_pattern_csv(task_id, None)).body.decode("utf-8-sig").splitlines()[0]
        assert fit_csv.split(",")[:4] == ["two_theta_deg", "d_angstrom", "observed", "background"]
        assert "calculated" not in fit_csv
        bgsub = (await api_router.task_pattern_xy(task_id, "background_subtracted", None, False, None)).body
        assert len(bgsub.splitlines()) > 1000

        # refine hand-off: a linked Known-phase refinement queued as a new task
        handed = await identification_router.refine_identification(task_id)
        with get_worker_store() as store:
            new = store.query_one({"index": handed["wf_id"]})
            old = store.query_one({"index": task_id})
        assert new["status"] == "READY" and old["refined_as"] == [handed["wf_id"]]
        settings = new["job"]["metadata"]["submission_settings"]
        assert settings["analysis_mode"] == "known_mixture" and settings["reference_ids"] == IDS
        assert settings["identified_from"] == task_id
        assert (await api_router.result(handed["wf_id"]))["identified_from"] == task_id
        assert (await api_router.result(task_id))["refined_as"] == [{"task_id": handed["wf_id"], "status": "READY"}]
        # each refinement with its status: a cancelled one is said as such, a deleted one is MISSING
        with get_worker_store() as store:
            new["status"] = "CANCELLED"
            store.update(new)
            old["refined_as"] = [handed["wf_id"], 9999]
            store.update(old)
        assert (await api_router.result(task_id))["refined_as"] == [
            {"task_id": handed["wf_id"], "status": "CANCELLED"}, {"task_id": 9999, "status": "MISSING"}]
        with get_worker_store() as store:
            new["status"] = "READY"
            store.update(new)
            old["refined_as"] = [handed["wf_id"]]
            store.update(old)
        with pytest.raises(HTTPException) as info:
            await identification_router.refine_identification(handed["wf_id"])
        assert info.value.status_code == 409

        # mixed task kinds in the Results list
        listed = {row["fw_id"]: row for row in (await api_router.get_all_tasks(1, 10, None, None, None))["tasks"]}
        summary = listed[task_id]["summary"]
        assert summary["analysis_mode"] == "identification" and summary["best_rwp"] is None
        assert summary["final_phases"] == [zno["name"], rutile["name"]] and summary["final_phase_labels"]
        assert listed[handed["wf_id"]]["state"] == "READY" and listed[handed["wf_id"]]["summary"] is None
        return task_id

    task_id = asyncio.run(scenario())

    from types import SimpleNamespace

    from dara.server.app import app

    assert identification_router.refuse_refinement_tools in [m.kwargs.get("dispatch") for m in app.user_middleware]

    async def passed(request):
        return "passed"

    def guard(path):
        request = SimpleNamespace(url=SimpleNamespace(path=f"/api/task/{task_id}/{path}"))
        return asyncio.run(identification_router.refuse_refinement_tools(request, passed))

    for path in ("versions", "versions/1", "fit-compare", "fit-curves", "structure-sites", "quick-refine",
                 "internal-standard", "refine-selected", "export/cif", "download", "table.csv"):
        response = guard(path)
        assert response.status_code == 409 and b"identification" in response.body, path
    for path in ("", "plot", "peaks", "observed-peaks.csv", "rir", "williamson-hall", "cell-refinement",
                 "pattern.xy", "annotations", "refine", "report", "report.zip", "figure.png", "figure.svg"):
        assert guard(path) == "passed", path
    assert asyncio.run(api_router.delete_result(task_id))["message"] == "deleted"
    with pytest.raises(HTTPException) as info:
        asyncio.run(api_router.result(task_id))
    assert info.value.status_code == 404


def test_identification_payload_names_the_phases_without_a_usable_rir_line(monkeypatch):
    from types import SimpleNamespace

    from dara.server import api_router, identification_router

    spinel, oxide = "Mn9.544Cr14.456O32_227_(cod_9005291)", "MnO2_164_(cod_9009111)"
    rir = {"complete": False, "missing": [oxide], "phases": [
        {"phase": spinel, "rir": 4.769, "weight_percent_rir": None},
        {"phase": oxide, "rir": 4.425, "weight_percent_rir": None}]}

    async def peak_rows(task_id, sel):
        return None

    async def measured(task_id, sel, *args, peak_rows=None):
        return None, [], None, None, None, None, {}

    async def rir_of(task_id, sel, *, observed=None, peak_rows=None):
        return None, None, None, rir

    monkeypatch.setattr(api_router, "_peak_rows_of", peak_rows)
    monkeypatch.setattr(api_router, "_measured_peak_rows_of", measured)
    monkeypatch.setattr(api_router, "_rir_of", rir_of)
    job = {"index": 8, "status": "COMPLETED", "job": {"name": "mix.xy", "metadata": {}}}
    document = SimpleNamespace(
        phases=[{"name": name, "spacegroup": number, "reflections": {"two_theta": [35.5]}}
                for name, number in ((spinel, 227), (oxide, 164))],
        explained=0.9, precursors=[], elements=["Cr", "Mn", "O"], search_kwargs={}, input_cifs=[],
        unexplained_peaks=[],
    )
    payload = asyncio.run(identification_router.identification_payload(job, document))
    assert payload["rir_complete"] is False
    assert payload["rir_missing"] == ["MnO2"] == [payload["phases"][1]["label"]]  # named as the phase table
    rir.pop("missing")  # a result cached before the list existed
    assert asyncio.run(identification_router.identification_payload(job, document))["rir_missing"] == []


def test_identification_rejects_bad_input(server):
    from fastapi import HTTPException

    async def scenario():
        for fields, text in (({"reference_ids": "[]"}, "Accept 1 to 12"),
                             ({"reference_ids": '["cod:1234567"]'}, "not in the local cache"),
                             ({"instrument_profile": "nope"}, "Unknown instrument profile")):
            with pytest.raises(HTTPException) as info:
                await _create(server, **fields)
            assert info.value.status_code == 400 and text in str(info.value.detail)

    asyncio.run(scenario())


def test_identification_keeps_the_search_match_databases_for_a_rerun(server):
    from dara.server import api_router

    async def scenario():
        stored = await _create(server, use_cod=True, use_mp=False, mp_e_hull_cutoff=0.1, max_mp_structures=40)
        settings = (await api_router.rerun_settings(stored["wf_id"]))["settings"]
        assert (settings["use_cod"], settings["use_mp"]) == (True, False)
        assert (settings["mp_e_hull_cutoff"], settings["max_mp_structures"]) == (0.1, 40)
        old = (await api_router.rerun_settings((await _create(server))["wf_id"]))["settings"]
        # no stored choice: MP on, as the task's search-match (quick_ranking_task) reranks it
        assert (old["use_cod"], old["use_mp"], old["max_mp_structures"]) == (True, True, 100)
        assert settings["analysis_mode"] == "identification" and settings["reference_ids"] == IDS
        assert settings["background"]["method"] == "sonneveld_visser"  # the default, stored with the task

    asyncio.run(scenario())


def test_identification_from_a_stored_task_pattern_and_old_records_settings(server):
    from fastapi import HTTPException

    from dara.server import api_router

    async def scenario():
        first = await _create(server)
        again = await _create(None, source_task_id=first["wf_id"])
        assert again["status"] == "COMPLETED"
        payload = await api_router.result(again["wf_id"])
        assert payload["task_label"] == "mix.xy" and len(payload["phases"]) == 2
        with pytest.raises(HTTPException) as info:
            await _create(server, source_task_id=first["wf_id"])  # both a file and a task
        assert info.value.status_code == 400

    asyncio.run(scenario())
    # identification tasks stored before the search-match settings were kept: an mp: structure means MP was on
    old = {"analysis_mode": "identification", "reference_ids": ["cod:1", "mp:mp-19770"]}
    assert api_router.stored_search_match({}, old) == {"use_mp": True}
    assert api_router.stored_search_match({}, {**old, "reference_ids": ["cod:1"]}) == {}
    assert api_router.stored_search_match({"search_match": {"use_mp": False}}, old) == {"use_mp": False}


def test_task_search_match_takes_the_upload_options_and_the_stored_background(server, monkeypatch):
    from fastapi import HTTPException

    from dara.server import quick_rank_router as router_module

    seen = []
    monkeypatch.setattr(router_module, "_run", lambda params: seen.append(params) or {
        "ranking": [], "combination": [], "caveats": []})
    router_module._JOBS.clear()
    background = {"method": "sonneveld_visser", "granularity": 20, "bending_factor": 1}

    async def scenario():
        stored = await _create(server, use_mp=False, background=json.dumps(background))
        task_id = stored["wf_id"]
        view = await router_module.quick_ranking_task(task_id)
        assert view["wavelength_mismatch"] is None
        assert seen[-1]["background"]["method"] == "sonneveld_visser" and seen[-1]["use_mp"] is False
        request = router_module.TaskQuickRankingRequest(
            elements=["zn", "o"], wavelength="Co", use_mp=True, max_mp_structures=40, two_theta_min=25.0,
            background={"method": "rolling_minimum"})
        await router_module.quick_ranking_task(task_id, request)
        params = seen[-1]
        assert params["elements"] == ["O", "Zn"] and params["wavelength"] == "Co" and params["use_mp"] is True
        assert params["mp_limit"] == 40 and params["wmin"] == 25.0 and params["background"]["method"] == "rolling_minimum"
        with pytest.raises(HTTPException) as info:
            await router_module.quick_ranking_task(task_id, router_module.TaskQuickRankingRequest(
                background={"method": "sonneveld_visser", "granularity": 1}))
        assert info.value.status_code == 400 and "Granularity" in info.value.detail

    asyncio.run(scenario())


CANDIDATES = lambda: [_cand("cod:1", "Aa", A_D, A_I), _cand("cod:2", "Bb", B_D, B_I), _cand("cod:3", "Cc", C_D, C_I)]  # noqa: E731
B_LINES = [float(t) for t in 2 * np.degrees(np.arcsin(1.540598 / (2 * np.asarray(B_D))))]


def test_residual_step_after_accepting_one_and_both_phases():
    # strong lines: the net pattern also holds the background estimate's noise bias, never explained
    x, y = _pattern([(A_D, A_I, 20000, 1.0), (B_D, B_I, 12000, 1.0)])
    one = qr.residual_step(x, y, CANDIDATES(), ["cod:1"])
    assert one["next"][0]["source"] == "cod:2" and [s["source"] for s in one["steps"]] == ["cod:1"]
    assert all(row["formula"] != "Aa" for row in one["next"])
    found = [peak[0] for peak in one["unexplained_peaks"]]
    assert all(any(abs(f - t) < 0.15 for f in found) for t in B_LINES)  # B's lines are what is left
    assert all(peak[2] == pytest.approx(1.540598 / (2 * np.sin(np.radians(peak[0] / 2))), abs=1e-3)
               for peak in one["unexplained_peaks"])  # [2theta, height, d]
    assert len(one["profile"]["two_theta"]) == len(one["profile"]["net"])
    both = qr.residual_step(x, y, CANDIDATES(), ["cod:1", "cod:2"])
    assert both["explained"] > 0.85 and both["unexplained_peaks"] == []
    assert both["explained"] == pytest.approx(sum(s["gain"] for s in both["steps"]), abs=2e-3)
    with pytest.raises(KeyError):
        qr.residual_step(x, y, CANDIDATES(), ["cod:9"])


def test_residual_step_does_not_depend_on_tick_order():
    # overlapping lines: subtracting in tick order would leave different residuals
    x, y = _pattern([(A_D, A_I, 20000, 1.0), (B_D, B_I, 12000, 1.0), (C_D, C_I, 6000, 1.0)])
    ab = qr.residual_step(x, y, CANDIDATES(), ["cod:1", "cod:2", "cod:3"])
    ba = qr.residual_step(x, y, CANDIDATES(), ["cod:3", "cod:2", "cod:1"])
    assert ab["explained"] == ba["explained"] and ab["unexplained_peaks"] == ba["unexplained_peaks"]
    assert ab["profile"] == ba["profile"]
    assert {s["source"]: s["gain"] for s in ab["steps"]} == {s["source"]: s["gain"] for s in ba["steps"]}
    assert [s["source"] for s in ba["steps"]] == ["cod:3", "cod:2", "cod:1"]  # in the order asked


def test_residual_endpoint_reuses_the_finished_job(monkeypatch):
    import time

    from fastapi import HTTPException

    from dara.server import quick_rank_router as router_module

    x, y = _pattern([(A_D, A_I, 2000, 1.0), (B_D, B_I, 1200, 1.0)])
    params = {"angles": list(x), "intensities": list(y), "wavelength": "Cu", "wmin": None, "wmax": None,
              "excluded_ranges": None}
    router_module._JOBS["job1"] = {"status": "done", "result": {}, "cancel": __import__("threading").Event(),
                                   "params": params, "candidates": CANDIDATES(), "finished": time.monotonic()}
    request = router_module.ResidualRequest(selected=["cod:1"])
    started = time.perf_counter()
    body = asyncio.run(router_module.quick_ranking_residual("job1", request))
    assert time.perf_counter() - started < 2.0
    assert body["selected"] == ["cod:1"] and body["next"][0]["formula"] == "Bb" and "spacegroup_symbol" in body["next"][0]
    with pytest.raises(HTTPException) as info:
        asyncio.run(router_module.quick_ranking_residual("job1", router_module.ResidualRequest(selected=["cod:9"])))
    assert info.value.status_code == 400
    del router_module._JOBS["job1"]
    with pytest.raises(HTTPException) as info:
        asyncio.run(router_module.quick_ranking_residual("job1", request))
    assert info.value.status_code == 404


def test_peak_candidates_endpoint_lists_the_candidates_with_a_line_at_the_peak(monkeypatch):
    import time

    from fastapi import HTTPException

    from dara.server import quick_rank_router as router_module

    x, y = _pattern([(A_D, A_I, 2000, 1.0), (B_D, B_I, 1200, 1.0)])
    params = {"angles": list(x), "intensities": list(y), "wavelength": "Cu", "wmin": None, "wmax": None,
              "excluded_ranges": None}
    ranking = [{"source": "cod:1", "alternatives": []}]
    router_module._JOBS["job2"] = {"status": "done", "result": {"ranking": ranking},
                                   "cancel": __import__("threading").Event(), "params": params,
                                   "candidates": CANDIDATES(), "finished": time.monotonic()}
    peak = B_LINES[1]  # B's strongest line (d 3.55), left unexplained after A; Cc has no line there
    request = router_module.PeakCandidatesRequest(two_theta=peak, selected=["cod:1"])
    started = time.perf_counter()
    body = asyncio.run(router_module.quick_ranking_peak_candidates("job2", request))
    assert time.perf_counter() - started < 1.0
    assert body["d"] == pytest.approx(3.55, abs=0.005)
    assert [row["source"] for row in body["candidates"]] == ["cod:2"]  # not Cc, not the selected Aa
    row = body["candidates"][0]
    assert row["line"]["rel"] == 1.0 and abs(row["line"]["two_theta"] - peak) <= qr.CONFIG.window_hw_deg
    assert row["score"] > 0 and "spacegroup_symbol" in row and row["sticks"]
    assert body["explained_by"] == []  # no selected line there
    # a peak the selection explains is answered with the selected line that explains it
    a_peak = float(2 * np.degrees(np.arcsin(1.540598 / (2 * A_D[0]))))
    explained = asyncio.run(router_module.quick_ranking_peak_candidates(
        "job2", router_module.PeakCandidatesRequest(two_theta=a_peak, selected=["cod:1"])))
    assert explained["candidates"] == []
    line = explained["explained_by"][0]
    assert (line["source"], line["formula"], line["hkl"], line["intensity"]) == ("cod:1", "Aa", None, 100.0)
    assert abs(line["two_theta"] - a_peak) < 0.05
    # after the residual of the same selection the lookup reuses its scoring, with the same answer
    asyncio.run(router_module.quick_ranking_residual("job2", router_module.ResidualRequest(selected=["cod:1"])))
    assert router_module._JOBS["job2"]["scored"]["selected"] == ("cod:1",)
    again = asyncio.run(router_module.quick_ranking_peak_candidates("job2", request))
    assert again["candidates"] == body["candidates"]
    # a scoring made before a structure was added is not reused: the new one is looked up too
    candidates = router_module._JOBS["job2"]["candidates"]
    candidates.append(_cand("cod:4", "Dd", B_D, B_I, sg=2))
    more = asyncio.run(router_module.quick_ranking_peak_candidates("job2", request))
    assert {row["source"] for row in more["candidates"]} == {"cod:2", "cod:4"}
    candidates.pop()
    # nothing has a line at 75 deg
    empty = asyncio.run(router_module.quick_ranking_peak_candidates(
        "job2", router_module.PeakCandidatesRequest(two_theta=75.0, selected=["cod:1"])))
    assert empty["candidates"] == [] and empty["total"] == 0
    # an alternative of a selected phase is not offered again
    ranking[0]["alternatives"] = ["cod:2"]
    body = asyncio.run(router_module.quick_ranking_peak_candidates("job2", request))
    assert body["candidates"] == []
    with pytest.raises(HTTPException) as info:
        asyncio.run(router_module.quick_ranking_peak_candidates(
            "job2", router_module.PeakCandidatesRequest(two_theta=peak, selected=["cod:9"])))
    assert info.value.status_code == 400
    del router_module._JOBS["job2"]
    with pytest.raises(HTTPException) as info:
        asyncio.run(router_module.quick_ranking_peak_candidates("job2", request))
    assert info.value.status_code == 404


def test_next_best_match_leaves_out_the_alternatives_of_the_selection():
    import threading
    import time

    from dara.server import quick_rank_router as router_module

    x, y = _pattern([(A_D, A_I, 2000, 1.0), (B_D, B_I, 1200, 1.0)])
    params = {"angles": list(x), "intensities": list(y), "wavelength": "Cu", "wmin": None, "wmax": None,
              "excluded_ranges": None}
    ranking = [{"source": "cod:1", "alternatives": []}]
    router_module._JOBS["job3"] = {"status": "done", "result": {"ranking": ranking}, "cancel": threading.Event(),
                                   "params": params, "candidates": CANDIDATES(), "finished": time.monotonic()}
    request = router_module.ResidualRequest(selected=["cod:1"])
    assert asyncio.run(router_module.quick_ranking_residual("job3", request))["next"][0]["source"] == "cod:2"
    # listed as an alternative of the selected phase (the same strong peaks): not offered again as a next match
    ranking[0]["alternatives"] = ["cod:2"]
    body = asyncio.run(router_module.quick_ranking_residual("job3", request))
    assert body["next"] and "cod:2" not in [row["source"] for row in body["next"]]
    del router_module._JOBS["job3"]


def test_peak_lookup_names_the_selected_line_with_its_hkl():
    from dara.search.prefilter import _merge_reflections

    text, _ = _mixture_xy()
    x, y = np.loadtxt(text.decode().splitlines(), unpack=True)
    cands = []
    for source, formula, path in (("cod:9004178", "ZnO", ZNO), ("cod:9007432", "TiO2", RUTILE)):
        two_theta, intensity, d = qr.simulate_reflections(path, 1.540598, (14.0, 96.0))
        cands.append(qr.Candidate(source=source, formula=formula, spacegroup=None, path=Path(path),
                                  sticks=_merge_reflections(two_theta, intensity, d, qr.CONFIG.merge_deg)))
    zno = qr.peak_candidates(x, y, cands, ["cod:9004178"], 36.25)  # ZnO (1 0 1), its strongest line
    line = zno["explained_by"][0]
    assert (line["source"], line["formula"], line["hkl"], line["intensity"]) == ("cod:9004178", "ZnO", [1, 0, 1], 100.0)
    drawn = qr.rank(x, y, cands)["ranking"]  # at the position its stick is drawn at
    sticks = next(row["sticks"] for row in drawn if row["source"] == "cod:9004178")
    assert min(abs(t - line["two_theta"]) for t, _ in sticks) < 1e-6
    # rutile (1 1 0) is no line of the selection: nothing explains it, rutile is the candidate
    rutile = qr.peak_candidates(x, y, cands, ["cod:9004178"], 27.45)
    assert rutile["explained_by"] == [] and [row["source"] for row in rutile["candidates"]] == ["cod:9007432"]
    both = qr.peak_candidates(x, y, cands, ["cod:9004178", "cod:9007432"], 27.45)["explained_by"]
    assert [(item["source"], item["hkl"]) for item in both] == [("cod:9007432", [1, 1, 0])]


def test_identification_report_figure_and_bundle(server):
    import zipfile

    from dara.server import annotations_router, review_router

    async def scenario():
        task_id = (await _create(server))["wf_id"]
        await annotations_router.save_annotations(task_id, annotations_router.AnnotationsUpdate(
            annotations=[{"id": "a1", "two_theta": 36.25, "intensity": 900.0, "text": "ZnO 101 marker"}]))
        html = (await review_router.download_report(task_id, None, False, None, True)).body.decode()
        figure = (await review_router.download_figure(task_id, "svg", None, False, 600, 170, None, True)).body.decode()
        bundle = (await review_router.download_report_bundle(task_id, None, False, None, False)).body
        return html, figure, bundle

    html, figure, bundle = asyncio.run(scenario())
    headings = re.findall(r"<h2>\d+\. ([^<]+)</h2>", html)
    assert headings == ["Summary", "Experimental and methods", "Results", "Assessment", "Limitations", "References"]
    assert "XRD phase identification" in html and "search-match" in html and "no structure was refined" in html
    assert "Search-match statistics." in html and "Semi-quantitative phase analysis." in html
    assert "Peak matching only, not verified by a fit." in html
    assert "wt% (RIR)" in html and "I/Ic" in html and "Crystallite size, Scherrer (nm)" in html
    assert "COD&nbsp;9004178" in html and "COD&nbsp;9007432" in html
    assert "Hubbard" in html and "Chung" in html and "Patterson" in html and "Crystallography Open Database" in html
    assert "lower bounds" in html  # no instrument FWHM curve: the Scherrer sizes are not corrected
    assert "Every observed peak is assigned" in html
    assert html.index("Y. Fei") < html.index("Gražulis")  # DARA is reference 1, as in the Rietveld report
    assert "reference structure at its matched lattice" in html  # the RIR assumption fits this result
    for rietveld_only in ("Rwp", "GOF", "Fit statistics", "Phase verdicts", "Mass balance", "± esd", "Difference"):
        assert rietveld_only not in html, rietveld_only
    assert "ZnO 101 marker" in html and "<svg" in html  # the report figure carries the annotation
    assert "ZnO 101 marker" in figure and "Difference" not in figure and "Calculated" not in figure
    names = zipfile.ZipFile(io.BytesIO(bundle)).namelist()
    assert any(n.endswith(".docx") for n in names) and any(n.endswith((".pdf", ".html")) for n in names)


def test_le_bail_legend_marks_the_other_weights_relative():
    from types import SimpleNamespace

    from dara.plot import visualize

    x = np.linspace(20, 30, 50)
    result = SimpleNamespace(
        plot_data=SimpleNamespace(x=x, y_obs=x * 0 + 5, y_calc=x * 0 + 5, y_bkg=x * 0 + 1,
                                  structs={"A_1_(cod_1)": x * 0 + 2, "B_2_(cod_2)": x * 0 + 2}),
        peak_data=pd.DataFrame({"phase": ["A_1_(cod_1)", "B_2_(cod_2)"], "2theta": [22.0, 25.0], "intensity": [1.0, 1.0],
                                "h": [1, 1], "k": [0, 1], "l": [0, 0]}),
        get_phase_weights=lambda: {"A_1_(cod_1)": 1.0},  # B is a Le Bail phase: no weight
    )
    names = [trace.name for trace in visualize(result=result).data if trace.name]
    assert any(name.endswith("(100.00 wt%, relative)") for name in names)
    result.get_phase_weights = lambda: {"A_1_(cod_1)": 0.25, "B_2_(cod_2)": 0.75}
    names = [trace.name for trace in visualize(result=result).data if trace.name]
    assert any(name.endswith("(25.00 wt%)") for name in names) and not any("relative" in name for name in names)


def test_worker_start_leaves_a_running_identification_to_the_server(server):
    from datetime import datetime, timezone

    from dara.server.utils import get_worker_store
    from dara.server.worker import add_task_record, mark_running_jobs_as_fizzled

    now = datetime.now(timezone.utc)
    ident = add_task_record({"uuid": "u-ident", "status": "RUNNING", "submitted_time": now, "job": {
        "name": "a.xy", "metadata": {"submission_settings": {"analysis_mode": "identification"}}}})
    search = add_task_record({"uuid": "u-search", "status": "RUNNING", "submitted_time": now, "job": {"name": "b.xy"}})

    def status(index):
        with get_worker_store() as store:
            return store.query_one({"index": index})["status"]

    mark_running_jobs_as_fizzled()  # the worker's start-up, while the server computes the identification
    assert status(ident) == "RUNNING" and status(search) == "FIZZLED"
    mark_running_jobs_as_fizzled(identification=True)  # the server's own start-up
    assert status(ident) == "FIZZLED"


def test_automatic_identification_takes_the_suggestion_and_joins_its_series(server, monkeypatch):
    """"Identify all": no reference ids; the worker ranks, accepts the non-weak suggestion, and the
    task is an ordinary identification (editable via the search-match) in its batch's series."""
    from fastapi import HTTPException

    from dara.server import api_router, identification_router, series_router
    from dara.server import quick_rank_router as router_module
    from dara.server.utils import get_worker_store

    combination = [{"source": IDS[0], "weak": False}, {"source": IDS[1], "weak": False}, {"source": "cod:5", "weak": True}]
    calls = []
    monkeypatch.setattr(router_module, "_run", lambda params: calls.append(params) or {
        "ranking": [], "combination": combination if params["elements"] != ["O"] else [], "caveats": [],
        "_candidates": [qr.Candidate(source=ref, formula="", spacegroup=None, path=qr.reference_path(ref)) for ref in IDS]})
    assert identification_router.suggested_ids({"combination": combination}) == IDS

    async def done(index):
        for _ in range(400):
            with get_worker_store() as store:
                record = store.query_one({"index": index})
            if record["status"] != "RUNNING":
                return record
            await asyncio.sleep(0.05)
        raise AssertionError("still running")

    series = {"id": "abc123def456", "name": "anneal", "order": 0, "size": 2, "variable": None}  # order 0-based, as /submit-series

    async def scenario():
        first = await _create(server, reference_ids="[]", automatic=True, use_mp=False, series=json.dumps(series))
        assert first["status"] == "RUNNING"  # answered at once
        second = await _create(server, reference_ids="[]", automatic=True, elements='["O"]',
                               series=json.dumps({**series, "order": 1}))
        record = await done(first["wf_id"])
        assert record["status"] == "COMPLETED"
        assert calls[0]["use_mp"] is False and calls[0]["elements"] == ["O", "Ti", "Zn"]
        settings = (await api_router.rerun_settings(first["wf_id"]))["settings"]
        assert settings["reference_ids"] == IDS and settings["analysis_mode"] == "identification"
        payload = await api_router.result(first["wf_id"])
        assert len(payload["phases"]) == 2
        # reopening its search-match shows the stored ranking at once: nothing is ranked again
        router_module._JOBS.clear()
        monkeypatch.setattr(router_module, "_run", lambda params: (_ for _ in ()).throw(AssertionError("ranked again")))
        reopened = await router_module.quick_ranking_task(first["wf_id"])
        assert reopened["status"] == "done" and reopened["combination"] == combination
        job = router_module._JOBS[reopened["job_id"]]
        assert [c.source for c in job["candidates"]] == IDS and all(c.sticks is not None for c in job["candidates"])
        residual = await router_module.quick_ranking_residual(reopened["job_id"], router_module.ResidualRequest(selected=IDS[:1]))
        assert residual["steps"][0]["source"] == IDS[0]  # the residual pool is rebuilt from the stick cache
        other = await router_module.quick_ranking_task(first["wf_id"], router_module.TaskQuickRankingRequest(use_cod=False))
        assert other["status"] in ("pending", "error")  # other inputs: ranked again, not the stored one
        failed = await done(second["wf_id"])
        assert failed["status"] == "FIZZLED" and failed["error"] == identification_router.NO_SUGGESTION
        listed = (await series_router.list_series())["series"]
        assert [(item["series_id"], item["n_tasks"]) for item in listed if item["name"] == "anneal"] == [("abc123def456", 2)]
        for fields, text in (({"automatic": True, "reference_ids": json.dumps(IDS)}, "takes no reference_ids"),
                             ({"automatic": True, "reference_ids": "[]", "series": '{"id": "x"}'}, "Invalid series")):
            with pytest.raises(HTTPException) as info:
                await _create(server, **fields)
            assert info.value.status_code == 400 and text in str(info.value.detail)

    asyncio.run(scenario())


def test_identification_stores_the_required_elements_it_used(server, monkeypatch):
    """A saved identification keeps its required elements for a clone; an automatic one keeps the
    list its search-match really applied (none after the automatic fallback), in its stored ranking too."""
    from dara.server import api_router
    from dara.server import quick_rank_router as router_module
    from dara.server.utils import get_worker_store

    combination = [{"source": IDS[0], "weak": False}, {"source": IDS[1], "weak": False}]
    calls = []

    def fake_run(params):
        calls.append(params)
        return {"ranking": [], "combination": combination, "caveats": [],
                "must_elements": [] if len(calls) == 1 else ["O", "Ti", "Zn"], "must_relaxed": len(calls) == 1,
                "_candidates": [qr.Candidate(source=ref, formula="", spacegroup=None, path=qr.reference_path(ref))
                                for ref in IDS]}

    monkeypatch.setattr(router_module, "_run", fake_run)

    async def done(index):
        for _ in range(400):
            with get_worker_store() as store:
                record = store.query_one({"index": index})
            if record["status"] != "RUNNING":
                return record
            await asyncio.sleep(0.05)
        raise AssertionError("still running")

    async def scenario():
        manual = await _create(server, must_elements='["Zn", "O"]')
        assert (await api_router.rerun_settings(manual["wf_id"]))["settings"]["must_elements"] == ["O", "Zn"]
        # no elements entered: they are the formulas' ones; the required one does not stand in for them
        derived = await _create(server, elements="[]", precursor_formulas='["ZnO", "TiO2"]', must_elements='["Zn"]')
        settings = (await api_router.rerun_settings(derived["wf_id"]))["settings"]
        assert settings["elements"] == ["O", "Ti", "Zn"] and settings["must_elements"] == ["Zn"]
        relaxed = await _create(server, reference_ids="[]", automatic=True, use_mp=False,
                                must_elements='["Zn","Ti","O"]', must_auto=True)
        record = await done(relaxed["wf_id"])
        assert calls[0]["must_auto"] is True and calls[0]["must_elements"] == ["O", "Ti", "Zn"]
        assert "must_elements" not in record["job"]["metadata"]["submission_settings"]
        stored = json.loads(router_module._ranking_path(record["uuid"]).read_text(encoding="utf-8"))
        assert stored["inputs"]["must_elements"] == [] and "must_auto" not in stored["inputs"]
        kept = await _create(server, reference_ids="[]", automatic=True, use_mp=False,
                             must_elements='["Zn","Ti","O"]', must_auto=True)
        record = await done(kept["wf_id"])
        assert record["job"]["metadata"]["submission_settings"]["must_elements"] == ["O", "Ti", "Zn"]

    asyncio.run(scenario())


def test_alternatives_are_stored_refined_together_and_phase_sets_compared(server):
    """"Tell apart with Rietveld": the stored alternatives join the refinement hand-off; the
    phase-agreement view compares an identification with its refinements by the same-phase rule."""
    from fastapi import HTTPException

    from dara.server import api_router, identification_router
    from dara.server.confidence import phase_set_differences, same_phase
    from dara.server.utils import get_worker_store

    alternative = [{"source": IDS[1], "formula": "TiO2", "spacegroup": 136, "of": IDS[0]}]

    async def scenario():
        created = await _create(server, reference_ids=json.dumps(IDS[:1]), alternatives=json.dumps(alternative))
        task_id = created["wf_id"]
        payload = await api_router.result(task_id)
        assert payload["phases"][0]["alternatives"] == alternative
        with pytest.raises(HTTPException) as info:
            await identification_router.refine_identification(
                task_id, identification_router.RefineRequest(extra_reference_ids=["cod:1234567"]))
        assert info.value.status_code == 400
        handed = await identification_router.refine_identification(
            task_id, identification_router.RefineRequest(extra_reference_ids=[IDS[1]]))
        with get_worker_store() as store:
            new = store.query_one({"index": handed["wf_id"]})
        assert new["job"]["metadata"]["submission_settings"]["reference_ids"] == IDS
        view = await identification_router.phase_agreement(task_id)
        assert view["items"] == [{"task_id": handed["wf_id"], "status": "READY", "agree": None, "only_here": [], "only_there": []}]
        back = await identification_router.phase_agreement(handed["wf_id"])
        assert [item["task_id"] for item in back["items"]] == [task_id]
        with pytest.raises(HTTPException):
            await _create(server, alternatives=json.dumps([{"source": "cod:5", "of": "cod:6"}]))

    asyncio.run(scenario())
    assert same_phase(("Fe2O3", 167), ("Fe2O3", 15)) and same_phase(("TiO2", 136), ("Ti0.99O2", 136))
    assert not same_phase(("Fe3O4", 227), ("Fe2O3", 167))
    only_here, only_there = phase_set_differences(["ZnO_186_(cod_1)", "TiO2_136_(cod_2)"], ["ZnO_186_(cod_9)", "Fe2O3_167_(cod_3)"])
    assert only_here == ["TiO2_136_(cod_2)"] and only_there == ["Fe2O3_167_(cod_3)"]


def test_identify_passes_background_and_document_persists_unexplained_peaks(server, monkeypatch):
    from monty.json import MontyDecoder

    from dara.identification import IdentificationDocument, identify
    from dara.search.quick_rank import reference_cifs
    from dara.xrd import XRDData

    data = np.loadtxt(io.BytesIO(server))
    angles, intensities = data[:, 0], data[:, 1]
    cifs = reference_cifs(IDS)
    custom_bg = {"method": "rolling_minimum"}
    seen_bg = []
    orig_residual = qr.residual_step

    def spy_residual(*args, **kwargs):
        seen_bg.append(kwargs.get("background"))
        return orig_residual(*args, **kwargs)

    monkeypatch.setattr(qr, "residual_step", spy_residual)
    phases, explained, open_peaks = identify(
        angles, intensities, cifs, IDS, wavelength="Cu", background=custom_bg, include_unexplained=True
    )
    assert seen_bg == [custom_bg] and explained > 0.5 and isinstance(open_peaks, list)

    # Persisted unexplained_peaks survives as_dict -> MontyDecoder without re-running simulate_sticks
    xrd = XRDData(angles, intensities)
    doc = IdentificationDocument(
        xrd, {"wavelength": "Cu", "refinement_params": {}, "background": custom_bg},
        cifs, phases, explained, ["Zn", "Ti", "O"], [], unexplained_peaks=[[40.0, 50.0, 2.25]],
    )
    raw = doc.as_dict()
    assert raw["unexplained_peaks"] == [[40.0, 50.0, 2.25]]
    monkeypatch.setattr(qr, "simulate_sticks", lambda *a, **k: (_ for _ in ()).throw(AssertionError("should not recompute")))
    restored = MontyDecoder().process_decoded(raw)
    assert restored.unexplained_peaks == [[40.0, 50.0, 2.25]]

    # Backward compatibility: legacy dict without unexplained_peaks falls back to computing it
    legacy = {k: v for k, v in raw.items() if k != "unexplained_peaks"}
    monkeypatch.setattr(qr, "simulate_sticks", lambda *a, **k: (np.array([30.0]), np.array([100.0]), np.array([2.97])))
    monkeypatch.setattr(qr, "residual_step", lambda *a, **k: {"unexplained_peaks": [[42.0, 80.0, 2.15]]})
    legacy_doc = MontyDecoder().process_decoded(legacy)
    assert legacy_doc.unexplained_peaks == [[42.0, 80.0, 2.15]]


def test_quick_refine_single_flight_deduplicates_concurrent_cache_misses(tmp_path, monkeypatch):
    import threading
    import time
    from concurrent.futures import ThreadPoolExecutor
    from uuid import uuid4

    from dara.export import peak_profile
    from dara.server import quick_refine

    monkeypatch.setenv("DARA_SERVER_MONTYDB_PATH", str(tmp_path / "montydb"))
    task_uuid = str(uuid4())
    calls = []
    lock = threading.Lock()

    def slow_fit(*args, **kwargs):
        with lock:
            calls.append(1)
        time.sleep(0.05)
        return [{"two_theta_fit": 30.0, "fwhm_deg": 0.1, "fit_note": None}]

    monkeypatch.setattr(peak_profile, "fit_peak_profiles", slow_fit)
    x = np.linspace(20.0, 40.0, 100)
    y = np.ones_like(x)
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(
            lambda _: quick_refine.task_profile_fits(task_uuid, x, y, y, [30.0], "Cu"),
            range(4),
        ))
    assert len(calls) == 1
    assert all(r == results[0] for r in results)


def test_create_identification_defaults_blank_user(server, monkeypatch):
    from dara.server import utils

    monkeypatch.setattr(utils.getpass, "getuser", lambda: "alice_os")
    assert utils.default_user() == "alice_os"
    assert utils.resolve_user("") == "alice_os"
    assert utils.resolve_user("  bob  ") == "bob"

    async def scenario():
        created = await _create(server, user="   ")
        assert created["status"] == "COMPLETED"
        with utils.get_worker_store() as store:
            doc = store.query_one({"index": created["wf_id"]}, ["user"])
        assert doc["user"] == "alice_os"

    asyncio.run(scenario())


def test_build_submission_job_drops_identification_background_key(tmp_path):
    from dara.server.api_router import build_submission_job
    from dara.xrd import XYFile

    pattern = XYFile(np.linspace(10.0, 50.0, 50), np.full(50, 100.0))
    job = build_submission_job(
        pattern,
        "sample.xy",
        analysis_mode="elemental",
        elements='["Zn","O"]',
        use_cod=True,
        use_mp=False,
        instrument_profile="Aeris-fds-Pixcel1d-Medipix3",
        wavelength="Cu",
        original_kwargs={
            "search_kwargs": {
                "instrument_profile": "Aeris-fds-Pixcel1d-Medipix3",
                "wavelength": "Cu",
                "background": {"method": "sonneveld_visser", "granularity": 20},
            }
        },
    )
    assert "background" not in job.function_kwargs["search_kwargs"]


def test_phase_search_maker_filters_unknown_search_kwargs(tmp_path, monkeypatch):
    from dara import jobs as jobs_mod
    from dara.cif import Cif
    from dara.xrd import XYFile

    captured = {}

    def fake_search_phases(**kwargs):
        captured.update(kwargs)
        return []

    cif_path = tmp_path / "ZnO_186_(cod_1).cif"
    cif_path.write_text(
        "data_ZnO\n_cell_length_a 3.25\n_cell_length_b 3.25\n_cell_length_c 5.2\n"
        "_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 120\n"
        "_symmetry_space_group_name_H-M 'P 63 m c'\n"
        "loop_\n_atom_site_label\n_atom_site_type_symbol\n_atom_site_fract_x\n"
        "_atom_site_fract_y\n_atom_site_fract_z\nZn1 Zn 0.3333 0.6667 0\nO1 O 0.3333 0.6667 0.38\n",
        encoding="utf-8",
    )

    monkeypatch.setattr(jobs_mod, "search_phases", fake_search_phases)
    monkeypatch.chdir(tmp_path)
    maker = jobs_mod.PhaseSearchMaker(run_final_refinement=False)
    pattern = XYFile(np.linspace(10.0, 50.0, 50), np.full(50, 100.0))
    maker.make.original(
        maker,
        xrd_data=pattern,
        cifs=[Cif.from_file(cif_path)],
        precursors=[],
        elements=["Zn", "O"],
        analysis_mode="elemental",
        search_kwargs={
            "instrument_profile": "Aeris-fds-Pixcel1d-Medipix3",
            "wavelength": "Cu",
            "background": {"method": "sonneveld_visser"},
        },
    )
    assert "background" not in captured
