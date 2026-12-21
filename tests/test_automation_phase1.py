"""Tests for Phase 1 Track 1: machine-readable summary API, SDL metadata & idempotency,
and unattended automation policies (auto-retry, auto-adopt, escalation, sequential fallback)."""

from __future__ import annotations

import asyncio
import io
import json
import shutil
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit
from uuid import uuid4

import numpy as np
import pandas as pd
import pytest
from fastapi import FastAPI, UploadFile
from maggma.stores import MontyStore

from dara.server import api_router, automation_summary, identification_router, series_router, worker

DATA = Path(__file__).parent / "test_data"


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _multipart_body(fields: dict[str, str], files: list[tuple[str, str, bytes]] | None = None):
    """Encode multipart/form-data without external dependencies."""
    boundary = "----DaraTestBoundary7MA4YWxkTrZu0gW"
    chunks: list[bytes] = []
    for key, val in fields.items():
        chunks.append(
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="{key}"\r\n\r\n'
            f"{val}\r\n".encode("utf-8")
        )
    for field_name, filename, content in files or []:
        chunks.append(
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="{field_name}"; filename="{filename}"\r\n'
            f"Content-Type: application/octet-stream\r\n\r\n".encode("utf-8")
            + content
            + b"\r\n"
        )
    chunks.append(f"--{boundary}--\r\n".encode("utf-8"))
    return b"".join(chunks), f"multipart/form-data; boundary={boundary}"


class ASGIClient:
    """Minimal ASGI client exercising real FastAPI routes without httpx."""

    def __init__(self, app: FastAPI):
        self.app = app

    def request(
        self,
        method: str,
        url: str,
        *,
        body: bytes = b"",
        content_type: str = "application/json",
        extra_headers: list[tuple[bytes, bytes]] | None = None,
    ):
        async def run():
            parts = urlsplit(url)
            messages = []

            async def receive():
                return {"type": "http.request", "body": body, "more_body": False}

            async def send(message):
                messages.append(message)

            headers = [(b"content-type", content_type.encode("utf-8"))]
            if extra_headers:
                headers.extend(extra_headers)
            await self.app(
                {
                    "type": "http",
                    "asgi": {"version": "3.0"},
                    "http_version": "1.1",
                    "method": method,
                    "scheme": "http",
                    "path": parts.path,
                    "root_path": "",
                    "query_string": parts.query.encode("utf-8"),
                    "server": ("test", 80),
                    "client": ("test", 123),
                    "headers": headers,
                },
                receive,
                send,
            )
            start = next(m for m in messages if m["type"] == "http.response.start")
            raw = b"".join(m.get("body", b"") for m in messages if m["type"] == "http.response.body")
            return SimpleNamespace(
                status_code=start["status"],
                json=lambda: json.loads(raw),
                content=raw,
                text=raw.decode("utf-8", errors="replace"),
            )

        return asyncio.run(run())

    def get(self, url: str):
        return self.request("GET", url)

    def post_form(self, url: str, fields: dict[str, str], files: list[tuple[str, str, bytes]] | None = None):
        body, ctype = _multipart_body(fields, files)
        return self.request("POST", url, body=body, content_type=ctype)


def _worker_store(path: Path) -> MontyStore:
    return MontyStore(
        database_name="dara",
        collection_name="jobs",
        database_path=str(path),
        storage="sqlite",
        key=["uuid", "index"],
    )


def _result_store(path: Path) -> MontyStore:
    return MontyStore(
        database_name="dara",
        collection_name="outputs",
        database_path=str(path),
        storage="sqlite",
        key=["uuid", "index"],
    )


@pytest.fixture
def isolated_env(tmp_path, monkeypatch):
    """Isolated MontyDB stores and FastAPI ASGI client."""
    db_dir = tmp_path / "montydb"
    monkeypatch.setenv("DARA_SERVER_MONTYDB_PATH", str(db_dir))
    app = FastAPI()
    app.include_router(api_router.router)
    app.include_router(identification_router.router)
    app.include_router(series_router.router)
    return SimpleNamespace(tmp_path=tmp_path, db_dir=db_dir, client=ASGIClient(app))


# ---------------------------------------------------------------------------
# 1. match_target_phase
# ---------------------------------------------------------------------------


def test_match_target_phase_formula_equivalence_and_purity():
    phases = [
        {"name": "NbBiO4_56_(cod_1001)-0", "formula": "NbBiO4", "wt_pct": 88.5, "esd": 0.4},
        {"name": "Bi2O3_14_(cod_2002)-0", "formula": "Bi2O3", "wt_pct": 11.5, "esd": 0.4},
    ]
    target, impurities = automation_summary.match_target_phase("BiNbO4", phases, purity_target_pct=85.0)
    assert target is not None
    assert target["found"] is True
    assert target["normalized_formula"] == "NbBiO4"
    assert target["query"] == "BiNbO4"
    assert target["wt_pct"] == pytest.approx(88.5)
    assert target["esd"] == pytest.approx(0.4)
    assert target["purity_target_pct"] == pytest.approx(85.0)
    assert target["purity_met"] is True
    assert target["matched_phases"] == ["NbBiO4_56_(cod_1001)-0"]
    assert [p["formula"] for p in impurities] == ["Bi2O3"]

    # Purity unmet
    target_unmet, _ = automation_summary.match_target_phase("BiNbO4", phases, purity_target_pct=95.0)
    assert target_unmet["purity_met"] is False

    # Polymorph summation + quadrature esd + RIR fallback
    poly_phases = [
        {"name": "TiO2_136_(cod_1)-0", "formula": "TiO2", "wt_pct": 60.0, "esd": 0.3},
        {"name": "TiO2_141_(cod_2)-0", "formula": "TiO2", "wt_pct": 30.0, "esd": 0.4},
        {"name": "ZnO_186_(cod_3)-0", "formula": "ZnO", "wt_pct": 10.0, "esd": 0.2},
    ]
    poly_target, poly_imp = automation_summary.match_target_phase("TiO2", poly_phases, purity_target_pct=90.0)
    assert poly_target["found"] is True
    assert poly_target["wt_pct"] == pytest.approx(90.0)
    assert poly_target["esd"] == pytest.approx(0.5)
    assert poly_target["purity_met"] is True
    assert poly_target["matched_phases"] == ["TiO2_136_(cod_1)-0", "TiO2_141_(cod_2)-0"]
    assert len(poly_imp) == 1 and poly_imp[0]["formula"] == "ZnO"

    # Identification RIR fallback
    rir_phases = [{"name": "Bi2O3_14_(cod_2)", "formula": "Bi2O3", "wt_pct": None, "rir_wt_pct": 72.3}]
    rir_target, rir_imp = automation_summary.match_target_phase("Bi2O3", rir_phases, purity_target_pct=70.0)
    assert rir_target["wt_pct"] == pytest.approx(72.3)
    assert rir_target["purity_met"] is True
    assert rir_imp == []

    # Empty / None target query
    assert automation_summary.match_target_phase(None, phases, 90.0) == (None, [])
    assert automation_summary.match_target_phase("   ", phases, 90.0) == (None, [])


# ---------------------------------------------------------------------------
# 2. build_machine_summary
# ---------------------------------------------------------------------------

EXPECTED_SUMMARY_KEYS = {
    "schema_version", "task_id", "uuid", "filename", "external_id", "idempotency_key",
    "analysis_mode", "status", "verdict", "needs_human_review", "adopted", "auto_adopted",
    "rwp", "gof", "explained", "target_phase", "phases", "impurities", "unexplained_peaks",
    "reason_codes", "cautions", "escalated_to_task_id", "escalation_reasons",
    "fallback_from_sequential", "fallback_reasons", "auto_retries", "error",
}


def test_build_machine_summary_rietveld_ident_and_non_completed():
    # Rietveld COMPLETED
    rec = {
        "index": 7,
        "uuid": "u-riet-7",
        "status": "COMPLETED",
        "external_id": "SDL-007",
        "idempotency_key": "idem-7",
        "auto_retries": 1,
        "review": {"selection": "best", "adopted": "best", "auto_adopted": True},
        "job": {
            "name": "sample7.xy",
            "metadata": {
                "submission_settings": {
                    "filename": "sample7.xy",
                    "analysis_mode": "elemental",
                    "external_id": "SDL-007",
                    "idempotency_key": "idem-7",
                    "target_phase": "BiNbO4",
                    "target_purity_pct": 85.0,
                },
                "series": {
                    "id": "ser123",
                    "fallback_from_sequential": True,
                    "fallback_reasons": ["high_rwp"],
                },
            },
        },
    }
    riet_summary = {
        "status": "COMPLETED",
        "analysis_mode": "elemental",
        "final_result": {
            "rwp": 6.42,
            "phases": ["NbBiO4_56_(cod_1001)-0", "Bi2O3_14_(cod_2002)-0"],
            "weight_percent": {"NbBiO4_56_(cod_1001)-0": 91.2, "Bi2O3_14_(cod_2002)-0": 8.8},
            "phase_metadata": {
                "NbBiO4_56_(cod_1001)-0": {"spacegroup_number": 56, "spacegroup_symbol": "Pnna"},
                "Bi2O3_14_(cod_2002)-0": {"spacegroup_number": 14, "spacegroup_symbol": "P2_1/c"},
            },
            "fit_quality": {"rwp": 6.42, "gof": 1.35},
            "phase_details": {
                "NbBiO4_56_(cod_1001)-0": {
                    "weight_percent": 91.2,
                    "weight_esd_percent": 0.3,
                    "lattice_parameters": {
                        "a": {"value": 4.98, "esd": 0.001},
                        "b": {"value": 11.71, "esd": 0.002},
                        "c": {"value": 5.67, "esd": 0.001},
                    },
                },
                "Bi2O3_14_(cod_2002)-0": {
                    "weight_percent": 8.8,
                    "weight_esd_percent": 0.3,
                    "lattice_parameters": {},
                },
            },
            "peak_diagnostics": {"missing_classified": [], "missing": []},
            "cautions": [],
            "confidence": {"overall": {"level": "high"}, "phases": {}},
        },
    }
    out = automation_summary.build_machine_summary(rec, rietveld_summary=riet_summary)
    assert set(out.keys()) == EXPECTED_SUMMARY_KEYS
    assert out["schema_version"] == automation_summary.SCHEMA_VERSION
    assert out["verdict"] == "high"
    assert out["needs_human_review"] is False
    assert out["adopted"] == "best" and out["auto_adopted"] is True
    assert out["rwp"] == pytest.approx(6.42) and out["gof"] == pytest.approx(1.35)
    assert out["target_phase"]["found"] is True and out["target_phase"]["purity_met"] is True
    assert len(out["impurities"]) == 1 and out["impurities"][0]["formula"] == "Bi2O3"
    assert out["phases"][0]["lattice"]["a"] == pytest.approx(4.98)
    assert out["phases"][0]["lattice"]["alpha"] == pytest.approx(90.0)
    assert out["fallback_from_sequential"] is True and out["fallback_reasons"] == ["high_rwp"]
    assert out["auto_retries"] == 1
    json.dumps(out)  # strictly JSON-serializable

    # An unexplained peak carries its height relative to the strongest net peak (the verdict's measure).
    riet_summary["final_result"]["peak_diagnostics"]["missing_classified"] = [
        {"two_theta": 46.578, "class": "significant", "rel_height": 0.02701, "snr": 15.3},
        {"two_theta": 50.0, "class": "noise", "rel_height": 0.001, "snr": 1.2},
    ]
    peaks = automation_summary.build_machine_summary(rec, rietveld_summary=riet_summary)["unexplained_peaks"]
    assert peaks == [{"two_theta": 46.578, "class": "significant", "rel_intensity": 0.027}]

    # Identification COMPLETED
    ident_rec = {
        "index": 8,
        "uuid": "u-ident-8",
        "status": "COMPLETED",
        "escalated_to_task_id": 9,
        "escalation_reasons": ["unexplained_peaks"],
        "job": {
            "name": "ident8.xy",
            "metadata": {"submission_settings": {"analysis_mode": "identification", "filename": "ident8.xy"}},
        },
    }
    ident_data = {
        "analysis_mode": "identification",
        "explained": 0.91,
        "unexplained_peaks": [[42.1, 150.0]],
        "phases": [
            {
                "name": "ZnO_186_(cod_9004178)",
                "formula": "ZnO",
                "spacegroup": 186,
                "spacegroup_symbol": "P6_3mc",
                "source": "cod:9004178",
                "rir_weight_percent": 100.0,
                "explained": 0.91,
                "matched": 10,
                "expected": 10,
                "lattice_scale": 1.001,
                "alternatives": [],
            }
        ],
    }
    ident_out = automation_summary.build_machine_summary(ident_rec, identification_data=ident_data)
    assert set(ident_out.keys()) == EXPECTED_SUMMARY_KEYS
    assert ident_out["verdict"] == "identification"
    assert ident_out["needs_human_review"] is True
    assert ident_out["phases"][0]["wt_pct"] is None
    assert ident_out["phases"][0]["rir_wt_pct"] == pytest.approx(100.0)
    assert ident_out["escalated_to_task_id"] == 9
    assert "unexplained_peaks" in ident_out["reason_codes"]

    # Clean identification does not need human review
    clean_ident = {**ident_data, "unexplained_peaks": []}
    clean_out = automation_summary.build_machine_summary(ident_rec, identification_data=clean_ident)
    assert clean_out["needs_human_review"] is False

    # READY and FIZZLED
    ready_out = automation_summary.build_machine_summary({"index": 10, "uuid": "u10", "status": "READY", "job": {"name": "q.xy", "metadata": {}}})
    assert ready_out["verdict"] is None and ready_out["needs_human_review"] is False and ready_out["error"] is None

    fizz_out = automation_summary.build_machine_summary({
        "index": 11, "uuid": "u11", "status": "FIZZLED",
        "error": "ValueError: No peaks are detected in the pattern",
        "job": {"name": "f.xy", "metadata": {}},
    })
    assert fizz_out["verdict"] is None and fizz_out["needs_human_review"] is True
    assert "No peaks" in fizz_out["error"]
    assert fizz_out["reason_codes"] == ["no_peaks"]


def test_machine_summary_reports_the_adopted_fit(monkeypatch):
    """An adopted candidate (or a member merged into it) or version is reported, not the automatic fit."""
    bi, vb, v2 = "Bi2O3_14_(cod_9012546)", "VBiO4_15_(cod_9013437)", "V2O5_59_(cod_2020756)"
    automatic = {
        "rwp": 6.24, "phases": [bi, vb, v2], "weight_percent": {bi: 56.8, vb: 9.9, v2: 33.3},
        "fit_quality": {"gof": 1.94}, "confidence": {"overall": {"level": "high"}}, "cautions": [],
    }
    candidate = {
        "rwp": 7.5, "phases": [[f"{bi}.cif"], [f"{v2}.cif"]], "highlighted_phases": [bi, v2],
        "weight_percent": {bi: 60.0, v2: 40.0}, "fit_quality": {"gof": 2.1},
        "confidence": {"overall": {"level": "check"}}, "cautions": [], "source_index": 3,
        "merged_results": [{
            "source_index": 5, "rwp": 7.6, "highlighted_phases": [bi, "V2O5_59_(cod_1000)"],
            "weight_percent": {bi: 61.0, "V2O5_59_(cod_1000)": 39.0}, "fit_quality": {"gof": 2.2},
        }],
    }
    payload = {"status": "COMPLETED", "final_result": automatic, "all_results": [candidate]}

    def summary_for(selection):
        record = {"index": 6, "uuid": "u6", "status": "COMPLETED", "review": {"selection": selection},
                  "job": {"name": "t6.xy", "metadata": {}}}
        return automation_summary.build_machine_summary(record, document=object(), rietveld_summary=payload)

    best = summary_for("best")
    assert (best["rwp"], best["verdict"], len(best["phases"])) == (6.24, "high", 3)
    adopted = summary_for(3)
    assert adopted["adopted"] == 3 and adopted["rwp"] == 7.5 and adopted["gof"] == 2.1
    assert adopted["verdict"] == "check" and [p["wt_pct"] for p in adopted["phases"]] == [60.0, 40.0]
    member = summary_for(5)
    assert member["rwp"] == 7.6 and member["phases"][1]["source"] == "cod:1000"
    assert summary_for(9)["rwp"] == 6.24  # an index that no longer exists: the automatic fit

    version = {"rwp": 10.62, "phases": [bi, vb, v2], "weight_percent": {bi: 73.27, vb: 6.24, v2: 20.49},
               "fit_quality": {"gof": 3.288}, "confidence": {"overall": {"level": "check"}}, "cautions": []}
    monkeypatch.setattr(api_router, "_adopted_version_record", lambda job: {"version": 2, "summary": version})
    monkeypatch.setattr(api_router, "enrich_version_summary", lambda job, doc, record, summary: summary)
    adopted_version = summary_for("version:2")
    assert adopted_version["adopted"] == "version:2"
    assert (adopted_version["rwp"], adopted_version["gof"], adopted_version["verdict"]) == (10.62, 3.288, "check")
    assert adopted_version["phases"][0]["wt_pct"] == 73.27


# ---------------------------------------------------------------------------
# 3. API endpoints: idempotency, external_id lookup, summary.json, series
# ---------------------------------------------------------------------------


def test_submit_idempotency_external_id_and_summary_endpoint(isolated_env):
    client = isolated_env.client
    xy_bytes = (DATA / "BiFeO3.xy").read_bytes()

    form = {
        "user": "sdl-bot",
        "analysis_mode": "elemental",
        "elements": '["Bi","Fe","O"]',
        "use_cod": "true",
        "use_mp": "false",
        "external_id": "EXP-2026-001",
        "idempotency_key": "key-abc-123",
        "target_phase": "BiFeO3",
        "target_purity_pct": "90.0",
        "auto_adopt_high": "true",
    }
    r1 = client.post_form("/api/submit", form, files=[("pattern_file", "BiFeO3.xy", xy_bytes)])
    assert r1.status_code == 200, r1.text
    d1 = r1.json()
    task_id = d1["wf_id"]
    assert "deduplicated" not in d1

    # Second submit with identical idempotency_key deduplicates
    r2 = client.post_form("/api/submit", form, files=[("pattern_file", "BiFeO3.xy", xy_bytes)])
    assert r2.status_code == 200, r2.text
    d2 = r2.json()
    assert d2["wf_id"] == task_id
    assert d2["deduplicated"] is True
    assert d2["status"] == "READY"

    # Lookup by external_id returns exactly one task
    r_ext = client.get("/api/tasks/by-external-id/EXP-2026-001")
    assert r_ext.status_code == 200
    ext_data = r_ext.json()
    assert ext_data["external_id"] == "EXP-2026-001"
    assert len(ext_data["tasks"]) == 1
    assert ext_data["tasks"][0]["task_id"] == task_id
    assert ext_data["tasks"][0]["idempotency_key"] == "key-abc-123"

    # GET /api/task/{id}/summary.json for READY task
    r_sum = client.get(f"/api/task/{task_id}/summary.json")
    assert r_sum.status_code == 200
    s_data = r_sum.json()
    assert set(s_data.keys()) == EXPECTED_SUMMARY_KEYS
    assert s_data["status"] == "READY"
    assert s_data["external_id"] == "EXP-2026-001"
    assert s_data["needs_human_review"] is False

    # GET /api/task/{id}/summary.json for COMPLETED Rietveld task
    from dara.server import quick_refine
    from test_submission_refactor import _job_and_document

    riet_job, riet_doc = _job_and_document()
    riet_job["index"] = 99
    riet_job["uuid"] = str(uuid4())
    riet_job["external_id"] = "EXP-RIET-99"
    riet_job["job"]["metadata"]["submission_settings"] = {
        "analysis_mode": "elemental",
        "filename": "caf2.xy",
        "external_id": "EXP-RIET-99",
        "target_phase": "CaF2",
        "target_purity_pct": 95.0,
    }
    with api_router.get_worker_store() as store:
        store.update(riet_job)
    quick_refine._DOCUMENTS.get(riet_job["uuid"], None, ready=riet_doc)
    r_riet = client.get("/api/task/99/summary.json")
    assert r_riet.status_code == 200, r_riet.text
    s_riet = r_riet.json()
    assert set(s_riet.keys()) == EXPECTED_SUMMARY_KEYS
    assert s_riet["status"] == "COMPLETED"
    assert s_riet["verdict"] in {"high", "check", "expert"}
    assert s_riet["rwp"] == pytest.approx(4.0)
    assert s_riet["target_phase"]["found"] is True
    assert s_riet["target_phase"]["purity_met"] is True
    assert s_riet["impurities"] == []

    # Check stored submission_settings
    with api_router.get_worker_store() as store:
        rec = store.query_one({"index": task_id})
    settings = rec["job"]["metadata"]["submission_settings"]
    assert settings["external_id"] == "EXP-2026-001"
    assert settings["idempotency_key"] == "key-abc-123"
    assert settings["target_phase"] == "BiFeO3"
    assert settings["target_purity_pct"] == pytest.approx(90.0)
    assert settings["auto_adopt_high"] is True
    assert rec["external_id"] == "EXP-2026-001"
    assert rec["idempotency_key"] == "key-abc-123"


def test_series_submit_persists_automation_fields(monkeypatch):
    built, queued = [], []

    def fake_build(pattern, name, **fields):
        built.append((name, fields))
        return SimpleNamespace(name=name, uuid=f"u-{name}", metadata={})

    def fake_queue(job, user):
        queued.append(job)
        return len(queued)

    monkeypatch.setattr(series_router, "_build_job", fake_build)
    monkeypatch.setattr(series_router, "_queue", fake_queue)
    monkeypatch.setattr(series_router, "_wavelength_mismatch", lambda *a: None)
    monkeypatch.setattr(series_router, "load_pattern", lambda path: SimpleNamespace(name=path.name))

    uploads = [
        UploadFile(file=io.BytesIO(b"20 1\n30 2\n"), filename="s_300C.xy"),
        UploadFile(file=io.BytesIO(b"20 1\n30 2\n"), filename="s_500C.xy"),
    ]
    res = asyncio.run(
        series_router.submit_series(
            user="sdl",
            pattern_files=uploads,
            series_name="Ramp",
            elements='["Zn","O"]',
            analysis_mode="elemental",
            use_mp=False,
            sequential=True,
            external_id="BATCH-99",
            target_phase="ZnO",
            target_purity_pct=92.5,
            auto_adopt_high=True,
            sequential_fallback=False,
        )
    )
    assert res["sequential"] is True and len(queued) == 2
    for _, fields in built:
        assert fields["external_id"] == "BATCH-99"
        assert fields["target_phase"] == "ZnO"
        assert fields["target_purity_pct"] == pytest.approx(92.5)
        assert fields["auto_adopt_high"] is True
    for job in queued:
        assert job.metadata["series"]["sequential_fallback"] is False


# ---------------------------------------------------------------------------
# 4. Identification escalation & idempotency
# ---------------------------------------------------------------------------


def test_should_escalate_identification_triggers_and_non_trigger():
    clean = {"explained": 0.92, "unexplained_peaks": [], "phases": [{"name": "ZnO", "alternatives": []}]}
    assert automation_summary.should_escalate_identification(clean, None) == (False, [])

    # Unexplained peaks
    flag, reasons = automation_summary.should_escalate_identification({**clean, "unexplained_peaks": [[35.0, 100.0]]})
    assert flag is True and reasons == ["unexplained_peaks"]

    # Polymorph ambiguity
    flag, reasons = automation_summary.should_escalate_identification(
        {**clean, "phases": [{"name": "TiO2", "alternatives": [{"source": "cod:2"}]}]}
    )
    assert flag is True and reasons == ["polymorph_ambiguity"]

    # Low explained
    flag, reasons = automation_summary.should_escalate_identification({**clean, "explained": 0.72})
    assert flag is True and reasons == ["low_explained"]

    # Target phase detected
    flag, reasons = automation_summary.should_escalate_identification(clean, {"found": True, "wt_pct": 80.0})
    assert flag is True and reasons == ["target_phase_detected"]


def test_identification_idempotency_and_auto_escalation(tmp_path, monkeypatch):
    from test_identification import IDS, _mixture_xy
    from test_rir import RUTILE, ZNO
    from dara.server import quick_refine

    monkeypatch.setenv("DARA_SERVER_MONTYDB_PATH", str(tmp_path / "montydb"))
    monkeypatch.setenv("DARA_COD_CACHE_DIR", str(tmp_path / "cod"))
    (tmp_path / "cod").mkdir()
    shutil.copy(ZNO, tmp_path / "cod" / "9004178.cif")
    shutil.copy(RUTILE, tmp_path / "cod" / "9007432.cif")
    content, positions = _mixture_xy()
    monkeypatch.setattr(
        quick_refine,
        "_compute_peaks",
        lambda *a, **k: pd.DataFrame({"2theta": positions, "intensity": [1.0] * len(positions)}),
    )

    app = FastAPI()
    app.include_router(api_router.router)
    app.include_router(identification_router.router)
    client = ASGIClient(app)

    form = {
        "user": "sdl",
        "reference_ids": json.dumps(IDS),
        "elements": '["Zn","Ti","O"]',
        "external_id": "SDL-IDENT-1",
        "idempotency_key": "ident-idem-1",
        "target_phase": "ZnO",
        "target_purity_pct": "25.0",
        "auto_adopt_high": "true",
        "escalate_to_rietveld": "true",
    }
    r1 = client.post_form("/api/identification", form, files=[("pattern_file", "mix.xy", content)])
    assert r1.status_code == 200, r1.text
    d1 = r1.json()
    ident_id = d1["wf_id"]
    assert d1["status"] == "COMPLETED"

    # Idempotency deduplication on /api/identification
    r2 = client.post_form("/api/identification", form, files=[("pattern_file", "mix.xy", content)])
    assert r2.status_code == 200
    d2 = r2.json()
    assert d2["wf_id"] == ident_id and d2["deduplicated"] is True

    # Verify escalation queued a Known-phase Rietveld task inheriting metadata
    sum_resp = client.get(f"/api/task/{ident_id}/summary.json")
    assert sum_resp.status_code == 200
    s_ident = sum_resp.json()
    assert s_ident["verdict"] == "identification"
    assert s_ident["target_phase"]["found"] is True
    assert s_ident["target_phase"]["purity_met"] is True
    escalated_id = s_ident["escalated_to_task_id"]
    assert isinstance(escalated_id, int) and escalated_id != ident_id
    assert "target_phase_detected" in s_ident["escalation_reasons"]

    with api_router.get_worker_store() as store:
        riet_rec = store.query_one({"index": escalated_id})
    assert riet_rec is not None and riet_rec["status"] == "READY"
    riet_settings = riet_rec["job"]["metadata"]["submission_settings"]
    assert riet_settings["analysis_mode"] == "known_mixture"
    assert riet_settings["identified_from"] == ident_id
    assert riet_settings["external_id"] == "SDL-IDENT-1"
    assert riet_settings["target_phase"] == "ZnO"
    assert riet_settings["target_purity_pct"] == pytest.approx(25.0)
    assert riet_settings["auto_adopt_high"] is True
    assert "idempotency_key" not in riet_settings

    # External ID lookup now sees BOTH the identification and escalated Rietveld task
    ext_resp = client.get("/api/tasks/by-external-id/SDL-IDENT-1").json()
    assert [t["task_id"] for t in ext_resp["tasks"]] == [ident_id, escalated_id]


# ---------------------------------------------------------------------------
# 5. Sequential fallback policy + worker execution
# ---------------------------------------------------------------------------


def test_should_fallback_sequential_rules():
    assert automation_summary.should_fallback_sequential(8.0, 7.0, 0) == (False, [])
    assert automation_summary.should_fallback_sequential(None, 7.0, 0) == (True, ["no_fit"])
    assert automation_summary.should_fallback_sequential(16.5, 14.0, 0) == (True, ["high_rwp"])
    assert automation_summary.should_fallback_sequential(13.5, 7.0, 0) == (True, ["rwp_jump"])
    assert automation_summary.should_fallback_sequential(9.0, 8.0, 2) == (True, ["unexplained_peaks"])
    flag, reasons = automation_summary.should_fallback_sequential(18.0, 9.0, 1)
    assert flag is True and set(reasons) == {"high_rwp", "rwp_jump", "unexplained_peaks"}


def _fake_doc(rwp: float | None):
    if rwp is None:
        return SimpleNamespace(final_result=None, best_rwp=None)
    return SimpleNamespace(
        final_result=SimpleNamespace(lst_data=SimpleNamespace(rwp=rwp, phases_results={"ZnO_186_(cod_1)-0": object()})),
        best_rwp=rwp,
    )


def _run_worker_sequential_case(tmp_path, monkeypatch, *, seeded_rwp, prev_rwp, sequential_fallback=True):
    db_dir = tmp_path / f"db_{uuid4().hex[:6]}"
    monkeypatch.setenv("DARA_SERVER_MONTYDB_PATH", str(db_dir))
    prev_uuid = str(uuid4())
    curr_uuid = str(uuid4())
    now = datetime.now(timezone.utc)

    with _worker_store(db_dir) as store:
        store.update({
            "index": 1, "uuid": prev_uuid, "status": "COMPLETED", "submitted_time": now,
            "summary": {"best_rwp": prev_rwp, "final_rwp": prev_rwp},
            "job": {"name": "step1.xy", "metadata": {}},
        })
        store.update({
            "index": 2, "uuid": curr_uuid, "status": "RUNNING", "submitted_time": now, "start_time": now,
            "job": {
                "name": "step2.xy",
                "metadata": {
                    "series": {
                        "id": "ser1", "name": "Ramp", "order": 1, "size": 2,
                        "sequential": True, "sequential_fallback": sequential_fallback,
                        "prev_uuid": prev_uuid,
                    },
                    "submission_settings": {"analysis_mode": "elemental", "filename": "step2.xy"},
                },
                "function_kwargs": {"analysis_mode": "elemental", "elements": ["Zn", "O"], "cif_dbs": ["cod"]},
            },
        })

    monkeypatch.setattr(worker.ray, "is_initialized", lambda: True)
    monkeypatch.setattr(worker.ray, "shutdown", lambda: None)

    def fake_handoff(job_record, job_obj, ws, tmp_dir):
        job_obj.function_kwargs["analysis_mode"] = "known_mixture"
        job_obj.function_kwargs["cif_dbs"] = []
        return True

    monkeypatch.setattr(worker, "_apply_sequential_handoff", fake_handoff)
    monkeypatch.setattr(
        worker,
        "MontyDecoder",
        lambda: SimpleNamespace(
            process_decoded=lambda d: SimpleNamespace(
                uuid=curr_uuid,
                function_kwargs=dict(d.get("function_kwargs") or {}),
            ) if isinstance(d, dict) and "function_kwargs" in d else d
        ),
    )

    calls = []

    def fake_run_locally(job_obj, **kwargs):
        calls.append(dict(job_obj.function_kwargs))
        doc = _fake_doc(seeded_rwp if len(calls) == 1 else 6.5)
        return {curr_uuid: {1: SimpleNamespace(output=doc)}}

    monkeypatch.setattr(worker, "run_locally", fake_run_locally)
    monkeypatch.setattr(worker, "get_job_store", lambda s: s)
    monkeypatch.setattr("dara.server.task_summary.summarize_stored_result", lambda u, rt: {"best_rwp": 6.5})

    worker.execute_job(curr_uuid)
    with _worker_store(db_dir) as store:
        updated = store.query_one({"uuid": curr_uuid})
    return calls, updated


def test_worker_sequential_fallback_triggers_and_restores_search(tmp_path, monkeypatch):
    calls, updated = _run_worker_sequential_case(tmp_path, monkeypatch, seeded_rwp=18.2, prev_rwp=7.0)
    assert len(calls) == 2
    assert calls[0]["analysis_mode"] == "known_mixture"
    assert calls[1]["analysis_mode"] == "elemental" and calls[1]["cif_dbs"] == ["cod"]
    series_meta = updated["job"]["metadata"]["series"]
    assert series_meta["fallback_from_sequential"] is True
    assert set(series_meta["fallback_reasons"]) == {"high_rwp", "rwp_jump"}
    assert updated["status"] == "COMPLETED"


def test_worker_sequential_fallback_does_not_trigger_on_good_fit_or_disabled(tmp_path, monkeypatch):
    calls, updated = _run_worker_sequential_case(tmp_path, monkeypatch, seeded_rwp=8.0, prev_rwp=7.0)
    assert len(calls) == 1
    assert not updated["job"]["metadata"]["series"].get("fallback_from_sequential")

    calls_off, updated_off = _run_worker_sequential_case(
        tmp_path, monkeypatch, seeded_rwp=22.0, prev_rwp=7.0, sequential_fallback=False
    )
    assert len(calls_off) == 1
    assert not updated_off["job"]["metadata"]["series"].get("fallback_from_sequential")


# ---------------------------------------------------------------------------
# 6. Worker transient auto-retry
# ---------------------------------------------------------------------------


def test_worker_transient_auto_retry_caps_at_two_and_skips_non_transient(tmp_path, monkeypatch):
    db_dir = tmp_path / "montydb"
    monkeypatch.setenv("DARA_SERVER_MONTYDB_PATH", str(db_dir))
    u_trans = str(uuid4())
    u_perm = str(uuid4())
    now = datetime.now(timezone.utc)

    with _worker_store(db_dir) as store:
        store.update({
            "index": 1, "uuid": u_trans, "status": "FIZZLED", "submitted_time": now, "end_time": now,
            "error": "RaySystemError: Failed to start the raylet",
            "job": {"name": "a.xy", "metadata": {"submission_settings": {}}},
        })
        store.update({
            "index": 2, "uuid": u_perm, "status": "FIZZLED", "submitted_time": now, "end_time": now,
            "error": "ValueError: No peaks are detected in the pattern",
            "job": {"name": "b.xy", "metadata": {"submission_settings": {}}},
        })

    # Retry 1 succeeds -> READY
    assert worker._maybe_schedule_auto_retry(u_trans) is True
    with _worker_store(db_dir) as store:
        r = store.query_one({"uuid": u_trans})
    assert r["status"] == "READY" and r["auto_retries"] == 1 and r["error"] is None and r["end_time"] is None

    # Simulate second transient failure -> Retry 2 succeeds -> READY
    with _worker_store(db_dir) as store:
        r = store.query_one({"uuid": u_trans})
        r.update(status="FIZZLED", error="OutOfMemoryError: The worker died unexpectedly", end_time=now)
        store.update(r)
    assert worker._maybe_schedule_auto_retry(u_trans) is True
    with _worker_store(db_dir) as store:
        r = store.query_one({"uuid": u_trans})
    assert r["status"] == "READY" and r["auto_retries"] == 2

    # Simulate third transient failure -> cap reached -> stays FIZZLED
    with _worker_store(db_dir) as store:
        r = store.query_one({"uuid": u_trans})
        r.update(status="FIZZLED", error="RaySystemError: GCS server failed", end_time=now)
        store.update(r)
    assert worker._maybe_schedule_auto_retry(u_trans) is False
    with _worker_store(db_dir) as store:
        r = store.query_one({"uuid": u_trans})
    assert r["status"] == "FIZZLED" and r["auto_retries"] == 2

    # Non-transient error NEVER auto-retries
    assert worker._maybe_schedule_auto_retry(u_perm) is False
    with _worker_store(db_dir) as store:
        rp = store.query_one({"uuid": u_perm})
    assert rp["status"] == "FIZZLED" and int(rp.get("auto_retries") or 0) == 0


def test_run_job_schedules_auto_retry_after_subprocess_crash(tmp_path, monkeypatch):
    db_dir = tmp_path / "montydb"
    monkeypatch.setenv("DARA_SERVER_MONTYDB_PATH", str(db_dir))
    u_crash = str(uuid4())
    now = datetime.now(timezone.utc)

    with _worker_store(db_dir) as store:
        store.update({
            "index": 1, "uuid": u_crash, "status": "READY", "submitted_time": now,
            "job": {"name": "crash.xy", "metadata": {"submission_settings": {}}},
        })

    class FakeProc:
        pid = 99999

        def poll(self):
            return -11  # immediate native crash exit

    monkeypatch.setattr(worker.subprocess, "Popen", lambda *a, **k: FakeProc())
    worker.run_job(u_crash)

    with _worker_store(db_dir) as store:
        rec = store.query_one({"uuid": u_crash})
    # Native crash produces _exit_message ("Job process exited without a completed result") -> code "interrupted" -> auto-retry!
    assert rec["status"] == "READY"
    assert rec["auto_retries"] == 1
    assert rec["error"] is None


# ---------------------------------------------------------------------------
# 7. Worker auto_adopt_high
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "auto_adopt_high, verdict, cautions, expect_adopted",
    [
        (True, "high", [], True),
        (True, "high", [{"code": "not_adoptable", "level": "warning", "message": "Fit not adoptable."}], False),
        (True, "high", [{"code": "lattice_undetermined", "level": "warning", "message": "Fit not adoptable."}], False),
        (True, "check", [], False),
        (True, "expert", [], False),
        (False, "high", [], False),
    ],
)
def test_worker_auto_adopt_high_policy(tmp_path, monkeypatch, auto_adopt_high, verdict, cautions, expect_adopted):
    db_dir = tmp_path / f"adopt_{uuid4().hex[:6]}"
    monkeypatch.setenv("DARA_SERVER_MONTYDB_PATH", str(db_dir))
    u = str(uuid4())
    now = datetime.now(timezone.utc)

    with _worker_store(db_dir) as store:
        store.update({
            "index": 1, "uuid": u, "status": "RUNNING", "submitted_time": now, "start_time": now,
            "job": {
                "name": "adopt.xy",
                "metadata": {"submission_settings": {"analysis_mode": "elemental", "auto_adopt_high": auto_adopt_high}},
                "function_kwargs": {"analysis_mode": "elemental"},
            },
        })

    monkeypatch.setattr(worker.ray, "is_initialized", lambda: True)
    monkeypatch.setattr(worker.ray, "shutdown", lambda: None)
    monkeypatch.setattr(
        worker,
        "MontyDecoder",
        lambda: SimpleNamespace(process_decoded=lambda d: SimpleNamespace(uuid=u, function_kwargs={"analysis_mode": "elemental"})),
    )
    doc = _fake_doc(5.5)
    monkeypatch.setattr(worker, "run_locally", lambda *a, **k: {u: {1: SimpleNamespace(output=doc)}})
    monkeypatch.setattr(worker, "get_job_store", lambda s: s)
    monkeypatch.setattr("dara.server.task_summary.summarize_stored_result", lambda *a: {"best_rwp": 5.5, "confidence_overall": verdict})
    monkeypatch.setattr(
        api_router,
        "summarize_document",
        lambda job, document, persist_summary=False: {
            "final_result": {
                "confidence": {"overall": {"level": verdict}},
                "cautions": cautions,
            }
        },
    )

    worker.execute_job(u)
    with _worker_store(db_dir) as store:
        rec = store.query_one({"uuid": u})

    assert rec["status"] == "COMPLETED"
    if expect_adopted:
        review = rec.get("review") or {}
        assert review.get("adopted") == "best"
        assert review.get("selection") == "best"
        assert review.get("auto_adopted") is True
        assert review.get("adopted_at")
        assert review.get("notes") == "Auto-adopted (high confidence)"
    else:
        assert not (rec.get("review") or {}).get("auto_adopted")
        assert not (rec.get("review") or {}).get("adopted")


# ---------------------------------------------------------------------------
# 8. Health probe, by-external-id parity, and optional LAN API token auth
# ---------------------------------------------------------------------------


def test_health_route_and_optional_api_token_middleware(monkeypatch):
    from dara.server.app import app as real_app

    client = ASGIClient(real_app)

    monkeypatch.delenv("DARA_API_TOKEN", raising=False)
    r_open = client.get("/api/health")
    assert r_open.status_code == 200
    body = r_open.json()
    assert body["status"] == "ok"
    assert body["auth_enabled"] is False
    assert isinstance(body["worker_alive"], bool)
    assert client.get("/api/instrument-profiles").status_code == 200

    monkeypatch.setenv("DARA_API_TOKEN", "xrd-lan-secret")
    r_health = client.get("/api/health")
    assert r_health.status_code == 200 and r_health.json()["auth_enabled"] is True

    assert client.get("/api/instrument-profiles").status_code == 401
    assert client.request(
        "GET", "/api/instrument-profiles", extra_headers=[(b"authorization", b"Bearer wrong")]
    ).status_code == 401
    assert client.request(
        "GET", "/api/instrument-profiles", extra_headers=[(b"authorization", b"Bearer xrd-lan-secret")]
    ).status_code == 200
    assert client.request(
        "GET", "/api/instrument-profiles", extra_headers=[(b"x-api-key", b"xrd-lan-secret")]
    ).status_code == 200


def test_by_external_id_matches_summary_json_for_completed_tasks(tmp_path, monkeypatch):
    from test_identification import IDS, _mixture_xy
    from test_rir import RUTILE, ZNO
    from dara.server import quick_refine

    monkeypatch.setenv("DARA_SERVER_MONTYDB_PATH", str(tmp_path / "montydb"))
    monkeypatch.setenv("DARA_COD_CACHE_DIR", str(tmp_path / "cod"))
    (tmp_path / "cod").mkdir()
    shutil.copy(ZNO, tmp_path / "cod" / "9004178.cif")
    shutil.copy(RUTILE, tmp_path / "cod" / "9007432.cif")
    content, positions = _mixture_xy()
    monkeypatch.setattr(
        quick_refine,
        "_compute_peaks",
        lambda *a, **k: pd.DataFrame({"2theta": positions, "intensity": [1.0] * len(positions)}),
    )

    app = FastAPI()
    app.include_router(api_router.router)
    app.include_router(identification_router.router)
    client = ASGIClient(app)

    r1 = client.post_form(
        "/api/identification",
        {
            "user": "sdl",
            "reference_ids": json.dumps(IDS),
            "elements": '["Zn","Ti","O"]',
            "external_id": "PARITY-1",
        },
        files=[("pattern_file", "mix.xy", content)],
    )
    assert r1.status_code == 200, r1.text
    task_id = r1.json()["wf_id"]

    full_summary = client.get(f"/api/task/{task_id}/summary.json").json()
    ext_summary = client.get("/api/tasks/by-external-id/PARITY-1").json()["tasks"][0]
    assert ext_summary == full_summary
    assert ext_summary["explained"] is not None
