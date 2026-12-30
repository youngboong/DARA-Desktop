from __future__ import annotations

import csv
import io
import json
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock

import pytest
import yaml

from dara import cli
from dara.client import (
    SUMMARY_CSV_COLUMNS,
    SUPPORTED_PATTERN_EXTS,
    DaraClient,
    load_recipe,
    summaries_to_csv,
)


@pytest.fixture(autouse=True)
def _isolate_cli_config(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DARA_CLI_CONFIG", str(tmp_path / "cli-defaults.json"))


class _FakeResponse:
    def __init__(self, payload: Any, status_code: int = 200) -> None:
        self._payload = payload
        self.status_code = status_code

    def raise_for_status(self) -> None:
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}: {self._payload}")

    def json(self) -> Any:
        return self._payload


class _FakeSession:
    """Minimal requests.Session mock capturing GET/POST calls and returning scripted replies."""

    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []
        self._get_routes: dict[str, list[_FakeResponse]] = {}
        self._post_routes: dict[str, list[_FakeResponse]] = {}

    def on_get(self, url_suffix: str, *payloads: Any, status_code: int = 200) -> None:
        self._get_routes.setdefault(url_suffix, []).extend(
            _FakeResponse(p, status_code=status_code) for p in payloads
        )

    def on_post(self, url_suffix: str, *payloads: Any, status_code: int = 200) -> None:
        self._post_routes.setdefault(url_suffix, []).extend(
            _FakeResponse(p, status_code=status_code) for p in payloads
        )

    def _pop(self, routes: dict[str, list[_FakeResponse]], url: str) -> _FakeResponse:
        for suffix, queue in routes.items():
            if url.endswith(suffix):
                if len(queue) > 1:
                    return queue.pop(0)
                return queue[0]
        raise AssertionError(f"Unexpected URL in fake session: {url}")

    def get(self, url: str, *, timeout: float | None = None, **kwargs: Any) -> _FakeResponse:
        self.calls.append({"method": "GET", "url": url, "timeout": timeout, **kwargs})
        return self._pop(self._get_routes, url)

    def post(
        self,
        url: str,
        *,
        data: dict[str, Any] | None = None,
        files: Any = None,
        timeout: float | None = None,
        **kwargs: Any,
    ) -> _FakeResponse:
        captured_files: list[tuple[str, str, bytes]] = []
        if isinstance(files, dict):
            for field, val in files.items():
                fname, fobj = val[0], val[1]
                captured_files.append((field, fname, fobj.read()))
        elif isinstance(files, list):
            for field, val in files:
                fname, fobj = val[0], val[1]
                captured_files.append((field, fname, fobj.read()))
        self.calls.append(
            {
                "method": "POST",
                "url": url,
                "data": dict(data) if data is not None else None,
                "files": captured_files,
                "timeout": timeout,
                **kwargs,
            }
        )
        return self._pop(self._post_routes, url)


# --- load_recipe ----------------------------------------------------------------------


def test_load_recipe_yaml_and_yml(tmp_path: Path) -> None:
    recipe_data = {
        "user": "robot-1",
        "mode": "elemental",
        "elements": ["Bi", "O", "V"],
        "must_elements": ["O"],
        "precursors": ["Bi2O3", "V2O5"],
        "wavelength": "Cu",
        "two_theta_min": 10.0,
        "two_theta_max": 80.0,
        "excluded_ranges": [[43.0, 45.0]],
        "target_phase": "BiVO4",
        "target_purity_pct": 85.0,
        "auto_adopt_high": True,
        "escalate_to_rietveld": True,
        "sequential": False,
        "sequential_fallback": True,
        "use_cod": True,
        "use_mp": False,
        "mp_e_hull_cutoff": 0.05,
        "max_mp_structures": 50,
        "temperature": 600,
        "atmosphere": "air",
        "server_url": "http://127.0.0.1:8898",
    }
    p_yaml = tmp_path / "recipe.yaml"
    p_yaml.write_text(yaml.safe_dump(recipe_data), encoding="utf-8")
    assert load_recipe(p_yaml) == recipe_data

    p_yml = tmp_path / "recipe.yml"
    p_yml.write_text(yaml.safe_dump({"mode": "identification", "elements": ["Fe", "O"]}), encoding="utf-8")
    assert load_recipe(p_yml) == {"mode": "identification", "elements": ["Fe", "O"]}


def test_load_recipe_json(tmp_path: Path) -> None:
    p_json = tmp_path / "recipe.json"
    p_json.write_text(json.dumps({"mode": "reaction", "precursors": ["Li2CO3", "TiO2"]}), encoding="utf-8")
    loaded = load_recipe(p_json)
    assert loaded["mode"] == "reaction"
    assert loaded["precursors"] == ["Li2CO3", "TiO2"]


def test_load_recipe_rejects_unknown_keys(tmp_path: Path) -> None:
    p = tmp_path / "bad.yaml"
    p.write_text(yaml.safe_dump({"mode": "elemental", "bogus_key": 123, "other_bad": True}), encoding="utf-8")
    with pytest.raises(ValueError, match="Unknown recipe key.*bogus_key.*other_bad"):
        load_recipe(p)


def test_load_recipe_rejects_invalid_mode(tmp_path: Path) -> None:
    p = tmp_path / "bad_mode.json"
    p.write_text(json.dumps({"mode": "magic_mode"}), encoding="utf-8")
    with pytest.raises(ValueError, match="Invalid recipe mode"):
        load_recipe(p)


def test_load_recipe_rejects_non_mapping_and_bad_ext(tmp_path: Path) -> None:
    p_list = tmp_path / "list.yaml"
    p_list.write_text("- a\n- b\n", encoding="utf-8")
    with pytest.raises(ValueError, match="mapping"):
        load_recipe(p_list)

    p_txt = tmp_path / "recipe.toml"
    p_txt.write_text("mode = 'elemental'\n", encoding="utf-8")
    with pytest.raises(ValueError, match="Unsupported recipe file extension"):
        load_recipe(p_txt)


# --- summaries_to_csv -----------------------------------------------------------------


def test_summaries_to_csv_flat_and_nested() -> None:
    summaries = [
        {
            "task_id": 10,
            "external_id": "SAMPLE-01",
            "filename": "s1.xy",
            "analysis_mode": "elemental",
            "status": "COMPLETED",
            "verdict": "pass",
            "needs_human_review": False,
            "adopted": True,
            "rwp": 6.4,
            "gof": 1.25,
            "explained": 0.98,
            "target_phase": "BiVO4",
            "target_found": True,
            "target_wt_pct": 94.2,
            "target_esd": 0.8,
            "purity_met": True,
            "phases": [{"formula": "BiVO4", "wt_pct": 94.2}, {"formula": "Bi2O3", "wt_pct": 5.8}],
            "unexplained_count": 0,
            "escalated_to_task_id": None,
            "error": None,
        },
        {
            "wf_id": 11,
            "filename": "s2.xy",
            "analysis_mode": "identification",
            "status": "FIZZLED",
            "needs_human_review": True,
            "fit_quality": {"rwp": 18.5, "gof": 2.9, "explained": 0.62},
            "target": {"phase": "BiVO4", "found": False, "weight_percent": 0.0, "purity_met": False},
            "phases": ["V2O5"],
            "unexplained_peaks": [22.1, 31.4, 44.0],
            "escalation": {"task_id": 12},
            "error": "No valid fit",
        },
    ]
    csv_text = summaries_to_csv(summaries)
    rows = list(csv.DictReader(io.StringIO(csv_text)))
    assert list(rows[0].keys()) == SUMMARY_CSV_COLUMNS
    assert len(rows) == 2

    assert rows[0]["task_id"] == "10"
    assert rows[0]["external_id"] == "SAMPLE-01"
    assert rows[0]["needs_human_review"] == "False"
    assert rows[0]["unexplained_count"] == "0"
    assert rows[0]["phases"] == "BiVO4 (94.2%); Bi2O3 (5.8%)"
    assert rows[0]["escalated_to_task_id"] == ""
    assert rows[0]["error"] == ""

    assert rows[1]["task_id"] == "11"
    assert rows[1]["rwp"] == "18.5"
    assert rows[1]["target_phase"] == "BiVO4"
    assert rows[1]["target_found"] == "False"
    assert rows[1]["target_wt_pct"] == "0.0"
    assert rows[1]["phases"] == "V2O5"
    assert rows[1]["unexplained_count"] == "3"
    assert rows[1]["escalated_to_task_id"] == "12"
    assert rows[1]["error"] == "No valid fit"


def test_summaries_to_csv_empty() -> None:
    csv_text = summaries_to_csv([])
    assert csv_text.strip() == ",".join(SUMMARY_CSV_COLUMNS)


def test_summaries_to_csv_automation_summary_target_block() -> None:
    summary = {
        "schema_version": "1.0",
        "task_id": 88,
        "external_id": "SDL-88",
        "filename": "bivo4.xy",
        "analysis_mode": "identification",
        "status": "COMPLETED",
        "verdict": "identification",
        "needs_human_review": False,
        "adopted": None,
        "rwp": None,
        "gof": None,
        "explained": 0.96,
        "target_phase": {
            "query": "BiVO4",
            "normalized_formula": "BiVO4",
            "found": True,
            "wt_pct": 91.5,
            "esd": 1.2,
            "purity_target_pct": 85.0,
            "purity_met": True,
            "matched_phases": ["BiVO4_15_(cod_9013437)"],
        },
        "phases": [{"formula": "BiVO4", "wt_pct": None, "rir_wt_pct": 91.5}],
        "unexplained_peaks": [],
        "escalated_to_task_id": 89,
        "error": None,
    }
    rows = list(csv.DictReader(io.StringIO(summaries_to_csv([summary]))))
    assert rows[0]["target_phase"] == "BiVO4"
    assert rows[0]["target_found"] == "True"
    assert rows[0]["target_wt_pct"] == "91.5"
    assert rows[0]["target_esd"] == "1.2"
    assert rows[0]["purity_met"] == "True"
    assert rows[0]["phases"] == "BiVO4 (91.5%)"
    assert rows[0]["unexplained_count"] == "0"
    assert rows[0]["escalated_to_task_id"] == "89"


# --- DaraClient -----------------------------------------------------------------------


def test_client_base_url_resolution(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("DARA_SERVER_URL", raising=False)
    assert DaraClient().base_url == "http://127.0.0.1:8000"

    monkeypatch.setenv("DARA_SERVER_URL", "http://lab-host:8898/")
    assert DaraClient().base_url == "http://lab-host:8898"
    assert DaraClient("http://explicit:9000///").base_url == "http://explicit:9000"


def test_client_health_inspect_summary_and_external_id(tmp_path: Path) -> None:
    session = _FakeSession()
    session.on_get("/api/health", {"status": "ok"})
    session.on_post("/api/pattern/inspect", {"filename": "a.xy", "points": 100})
    session.on_get("/api/task/7/summary.json", {"task_id": 7, "status": "COMPLETED"})
    session.on_get("/api/tasks/by-external-id/EXT%2F1", {"tasks": [{"task_id": 7}]})

    pat = tmp_path / "a.xy"
    pat.write_text("10.0 100\n20.0 200\n", encoding="utf-8")

    client = DaraClient("http://test-server:8000", session=session)  # type: ignore[arg-type]
    assert client.health() == {"status": "ok"}
    assert client.inspect(pat)["filename"] == "a.xy"
    assert client.summary(7)["task_id"] == 7
    assert client.by_external_id("EXT/1") == [{"task_id": 7}]


def test_client_identify_merges_recipe_and_overrides(tmp_path: Path) -> None:
    session = _FakeSession()
    session.on_post("/api/identification", {"wf_id": 42, "status": "RUNNING"})
    session.on_get(
        "/api/task/42/summary.json",
        {"task_id": 42, "status": "RUNNING"},
        {"task_id": 42, "status": "COMPLETED", "needs_human_review": False},
    )

    pat = tmp_path / "sample.xy"
    pat.write_text("10 50\n20 100\n", encoding="utf-8")
    recipe_file = tmp_path / "r.yaml"
    recipe_file.write_text(
        yaml.safe_dump(
            {
                "user": "auto-lab",
                "elements": ["Bi", "V", "O"],
                "must_elements": ["O"],
                "wavelength": "Cu",
                "target_phase": "BiVO4",
                "target_purity_pct": 85.0,
                "auto_adopt_high": True,
                "escalate_to_rietveld": True,
            }
        ),
        encoding="utf-8",
    )

    client = DaraClient("http://server:8000", session=session)  # type: ignore[arg-type]
    res = client.identify(
        pat,
        recipe=recipe_file,
        elements=["Bi", "O", "V", "Mo"],
        external_id="EXT-42",
        idempotency_key="IDEM-42",
        poll_interval=0.0,
    )
    assert res["task_id"] == 42
    assert res["status"] == "COMPLETED"

    post_call = next(c for c in session.calls if c["method"] == "POST")
    assert post_call["url"] == "http://server:8000/api/identification"
    form = post_call["data"]
    assert form["automatic"] == "true"
    assert form["user"] == "auto-lab"
    assert json.loads(form["elements"]) == ["Bi", "O", "V", "Mo"]
    assert json.loads(form["must_elements"]) == ["O"]
    assert form["target_phase"] == "BiVO4"
    assert form["target_purity_pct"] == "85.0"
    assert form["auto_adopt_high"] == "true"
    assert form["escalate_to_rietveld"] == "true"
    assert form["external_id"] == "EXT-42"
    assert form["idempotency_key"] == "IDEM-42"
    assert post_call["files"][0][0] == "pattern_file"
    assert post_call["files"][0][1] == "sample.xy"


def test_client_submit_and_no_wait(tmp_path: Path) -> None:
    session = _FakeSession()
    session.on_post("/api/submit", {"wf_id": 55, "status": "QUEUED"})

    pat = tmp_path / "run.xy"
    pat.write_text("10 50\n", encoding="utf-8")

    client = DaraClient("http://server:8000", session=session)  # type: ignore[arg-type]
    sub = client.submit(
        pat,
        mode="reaction",
        precursors=["Bi2O3", "V2O5"],
        temperature=700,
        atmosphere="O2",
        use_cod=True,
        use_mp=False,
        wait=False,
    )
    assert sub == {"wf_id": 55, "status": "QUEUED"}
    post_call = session.calls[0]
    assert post_call["url"] == "http://server:8000/api/submit"
    form = post_call["data"]
    assert form["analysis_mode"] == "reaction"
    assert json.loads(form["precursor_formulas"]) == ["Bi2O3", "V2O5"]
    assert form["temperature"] == "700"
    assert form["atmosphere"] == "O2"
    assert form["use_cod"] == "true"
    assert form["use_mp"] == "false"


def test_client_wait_follow_escalation_and_timeout() -> None:
    session = _FakeSession()
    session.on_get(
        "/api/task/100/summary.json",
        {"task_id": 100, "status": "RUNNING"},
        {
            "task_id": 100,
            "status": "COMPLETED",
            "analysis_mode": "identification",
            "escalated_to_task_id": 101,
        },
    )
    session.on_get(
        "/api/task/101/summary.json",
        {"task_id": 101, "status": "QUEUED"},
        {"task_id": 101, "status": "COMPLETED", "analysis_mode": "elemental", "rwp": 7.1},
    )
    client = DaraClient("http://server:8000", session=session)  # type: ignore[arg-type]
    final = client.wait(100, poll_interval=0.0, max_wait=5.0, follow_escalation=True)
    assert final["task_id"] == 101
    assert final["rwp"] == 7.1
    assert final["source_identification_id"] == 100

    # Timeout case
    timeout_session = _FakeSession()
    timeout_session.on_get("/api/task/200/summary.json", {"task_id": 200, "status": "RUNNING"})
    t_client = DaraClient("http://server:8000", session=timeout_session)  # type: ignore[arg-type]
    with pytest.raises(TimeoutError, match="Task 200 did not finish"):
        t_client.wait(200, poll_interval=0.001, max_wait=0.01)


def test_client_batch_folder_expansion_and_exports(tmp_path: Path) -> None:
    data_dir = tmp_path / "scans"
    data_dir.mkdir()
    (data_dir / "b_sample.xy").write_text("10 10\n", encoding="utf-8")
    (data_dir / "a_sample.xrdml").write_text("<xrd/>", encoding="utf-8")
    (data_dir / "ignore.png").write_bytes(b"\x89PNG")

    assert ".xy" in SUPPORTED_PATTERN_EXTS and ".xrdml" in SUPPORTED_PATTERN_EXTS

    session = _FakeSession()
    session.on_post("/api/identification", {"wf_id": 1}, {"wf_id": 2})
    session.on_get(
        "/api/task/1/summary.json",
        {"task_id": 1, "filename": "a_sample.xrdml", "status": "COMPLETED", "needs_human_review": False},
    )
    session.on_get(
        "/api/task/2/summary.json",
        {"task_id": 2, "filename": "b_sample.xy", "status": "COMPLETED", "needs_human_review": True},
    )

    out_dir = tmp_path / "out_json"
    csv_file = tmp_path / "batch.csv"
    client = DaraClient("http://server:8000", session=session)  # type: ignore[arg-type]
    results = client.batch(
        data_dir,
        mode="identification",
        elements=["Bi", "O", "V"],
        out_dir=out_dir,
        export_csv=csv_file,
        poll_interval=0.0,
    )

    assert [r["task_id"] for r in results] == [1, 2]
    # Both submissions happen before polling begins
    assert session.calls[0]["method"] == "POST"
    assert session.calls[1]["method"] == "POST"
    assert session.calls[2]["method"] == "GET"
    assert session.calls[0]["files"][0][1] == "a_sample.xrdml"
    assert session.calls[1]["files"][0][1] == "b_sample.xy"

    # Per-pattern JSON drop & CSV export
    assert json.loads((out_dir / "a_sample.summary.json").read_text(encoding="utf-8"))["task_id"] == 1
    assert json.loads((out_dir / "b_sample.summary.json").read_text(encoding="utf-8"))["task_id"] == 2
    csv_rows = list(csv.DictReader(io.StringIO(csv_file.read_text(encoding="utf-8"))))
    assert [r["filename"] for r in csv_rows] == ["a_sample.xrdml", "b_sample.xy"]


def test_client_batch_sequential_uses_submit_series(tmp_path: Path) -> None:
    series_dir = tmp_path / "in_situ_heating"
    series_dir.mkdir()
    (series_dir / "300C.xy").write_text("10 10\n", encoding="utf-8")
    (series_dir / "500C.xy").write_text("10 20\n", encoding="utf-8")

    session = _FakeSession()
    session.on_post("/api/submit-series", {"series_id": "abc123", "task_ids": [21, 22], "sequential": True})
    session.on_get("/api/task/21/summary.json", {"task_id": 21, "filename": "300C.xy", "status": "COMPLETED"})
    session.on_get("/api/task/22/summary.json", {"task_id": 22, "filename": "500C.xy", "status": "COMPLETED"})

    client = DaraClient("http://server:8000", session=session)  # type: ignore[arg-type]
    results = client.batch(
        series_dir,
        mode="elemental",
        elements=["Bi", "O", "V"],
        sequential=True,
        sequential_fallback=False,
        poll_interval=0.0,
    )
    assert [r["task_id"] for r in results] == [21, 22]

    post_call = session.calls[0]
    assert post_call["url"] == "http://server:8000/api/submit-series"
    assert post_call["data"]["sequential"] == "true"
    assert post_call["data"]["sequential_fallback"] == "false"
    assert post_call["data"]["series_name"] == "in_situ_heating"
    assert [f[1] for f in post_call["files"]] == ["300C.xy", "500C.xy"]


# --- CLI ------------------------------------------------------------------------------


def test_cli_identify_run_batch_status_and_exit_codes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    pat = tmp_path / "sample.xy"
    pat.write_text("10 100\n", encoding="utf-8")
    out_json = tmp_path / "res.json"

    fake_client = MagicMock(spec=DaraClient)
    monkeypatch.setattr(cli, "DaraClient", lambda base_url=None: fake_client)

    # 1. identify -> COMPLETED, needs_human_review=False -> exit 0
    fake_client.identify.return_value = {"task_id": 1, "status": "COMPLETED", "needs_human_review": False}
    code = cli.main(
        [
            "identify",
            str(pat),
            "--elements",
            "Bi,O,V",
            "--must",
            "O",
            "--precursors",
            "Bi2O3,V2O5",
            "--target",
            "BiVO4",
            "--purity",
            "85",
            "--escalate",
            "--follow-escalation",
            "--auto-adopt",
            "--external-id",
            "E-1",
            "--idempotency-key",
            "K-1",
            "--out",
            str(out_json),
        ]
    )
    assert code == 0
    assert json.loads(capsys.readouterr().out)["task_id"] == 1
    assert json.loads(out_json.read_text(encoding="utf-8"))["task_id"] == 1
    ident_kwargs = fake_client.identify.call_args.kwargs
    assert ident_kwargs["elements"] == ["Bi", "O", "V"]
    assert ident_kwargs["must_elements"] == ["O"]
    assert ident_kwargs["precursors"] == ["Bi2O3", "V2O5"]
    assert ident_kwargs["target_phase"] == "BiVO4"
    assert ident_kwargs["target_purity_pct"] == 85.0
    assert ident_kwargs["escalate_to_rietveld"] is True
    assert ident_kwargs["follow_escalation"] is True
    assert ident_kwargs["auto_adopt_high"] is True
    assert ident_kwargs["wait"] is True

    # 2. run -> COMPLETED, needs_human_review=True -> exit 2
    fake_client.submit.return_value = {"task_id": 2, "status": "COMPLETED", "needs_human_review": True}
    code = cli.main(["run", str(pat), "--mode", "elemental", "--elements", "Fe, O", "--quiet"])
    assert code == 2
    assert capsys.readouterr().out == ""
    assert fake_client.submit.call_args.kwargs["elements"] == ["Fe", "O"]

    # 3. run --no-wait -> exit 0
    fake_client.submit.return_value = {"wf_id": 3, "status": "QUEUED"}
    code = cli.main(["run", str(pat), "--mode", "known_mixture", "--no-wait"])
    assert code == 0
    assert json.loads(capsys.readouterr().out)["wf_id"] == 3

    # 4. batch -> one needs review, none failed -> exit 2
    fake_client.batch.return_value = [
        {"task_id": 10, "status": "COMPLETED", "needs_human_review": False},
        {"task_id": 11, "status": "COMPLETED", "needs_human_review": True},
    ]
    code = cli.main(
        [
            "batch",
            str(pat),
            "--sequential",
            "--no-sequential-fallback",
            "--series-name",
            "ramp",
            "--export",
            str(tmp_path / "s.csv"),
            "--out-dir",
            str(tmp_path / "out"),
        ]
    )
    assert code == 2
    batch_kwargs = fake_client.batch.call_args.kwargs
    assert batch_kwargs["sequential"] is True
    assert batch_kwargs["sequential_fallback"] is False
    assert batch_kwargs["series_name"] == "ramp"
    assert len(json.loads(capsys.readouterr().out)) == 2

    # 5. batch -> one FIZZLED -> exit 1
    fake_client.batch.return_value = [
        {"task_id": 10, "status": "COMPLETED", "needs_human_review": False},
        {"task_id": 11, "status": "FIZZLED", "error": "boom"},
    ]
    assert cli.main(["batch", str(pat), "--quiet"]) == 1

    # 6. status <task_id> & status --external-id
    fake_client.summary.return_value = {"task_id": 9, "status": "CANCELLED"}
    assert cli.main(["status", "9", "--quiet"]) == 1

    fake_client.wait.return_value = {"task_id": 9, "status": "COMPLETED", "needs_human_review": False}
    assert cli.main(["status", "9", "--wait", "--quiet"]) == 0
    fake_client.wait.assert_called_once_with(9, follow_escalation=False)

    fake_client.by_external_id.return_value = [{"task_id": 9, "status": "COMPLETED", "needs_human_review": False}]
    assert cli.main(["status", "--external-id", "E-9", "--quiet"]) == 0
    fake_client.by_external_id.assert_called_once_with("E-9")


def test_cli_server_help_backwards_compatible(capsys: pytest.CaptureFixture[str]) -> None:
    with pytest.raises(SystemExit) as exc_info:
        cli.main(["server", "--help"])
    assert exc_info.value.code == 0
    help_text = capsys.readouterr().out
    assert "--port" in help_text
    assert "--host" in help_text
    assert "--montydb_path" in help_text


def test_cli_recipe_server_url_and_batch_glob_no_wait(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (tmp_path / "p1.xy").write_text("10 10\n", encoding="utf-8")
    (tmp_path / "p2.xy").write_text("10 20\n", encoding="utf-8")
    recipe = tmp_path / "r.yaml"
    recipe.write_text(
        yaml.safe_dump({"mode": "elemental", "elements": ["Bi", "O"], "server_url": "http://recipe-host:8898"}),
        encoding="utf-8",
    )

    seen_urls: list[str | None] = []
    fake_client = MagicMock(spec=DaraClient)
    fake_client.submit.return_value = {"task_id": 5, "status": "COMPLETED", "needs_human_review": False}

    def _capture_client(base_url: str | None = None) -> MagicMock:
        seen_urls.append(base_url)
        return fake_client

    monkeypatch.setattr(cli, "DaraClient", _capture_client)
    assert cli.main(["run", str(tmp_path / "p1.xy"), "--recipe", str(recipe), "--quiet"]) == 0
    assert seen_urls == ["http://recipe-host:8898"]

    # Glob expansion + wait=False does not create out_dir/export_csv
    session = _FakeSession()
    session.on_post("/api/submit", {"wf_id": 31}, {"wf_id": 32})
    real_client = DaraClient("http://server:8000", session=session)  # type: ignore[arg-type]
    out_dir = tmp_path / "should_not_exist"
    csv_out = tmp_path / "nope.csv"
    subs = real_client.batch(
        str(tmp_path / "*.xy"),
        mode="elemental",
        wait=False,
        out_dir=out_dir,
        export_csv=csv_out,
    )
    assert [s["wf_id"] for s in subs] == [31, 32]
    assert not out_dir.exists()
    assert not csv_out.exists()


def test_cli_defaults_to_port_8898_and_honors_env(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pat = tmp_path / "p1.xy"
    pat.write_text("10 10\n", encoding="utf-8")

    seen_urls: list[str | None] = []
    fake_client = MagicMock(spec=DaraClient)
    fake_client.submit.return_value = {"task_id": 7, "status": "COMPLETED", "needs_human_review": False}

    def _capture_client(base_url: str | None = None) -> MagicMock:
        seen_urls.append(base_url)
        return fake_client

    monkeypatch.setattr(cli, "DaraClient", _capture_client)
    monkeypatch.delenv("DARA_SERVER_URL", raising=False)
    assert cli.main(["run", str(pat), "--mode", "elemental", "--quiet"]) == 0
    assert seen_urls[-1] == "http://127.0.0.1:8898"

    monkeypatch.setenv("DARA_SERVER_URL", "http://custom-host:9999")
    assert cli.main(["run", str(pat), "--mode", "elemental", "--quiet"]) == 0
    assert seen_urls[-1] == "http://custom-host:9999"


def test_cli_library_subcommand_dispatches_packs_json(
    capsys: pytest.CaptureFixture[str],
) -> None:
    assert cli.main(["library", "packs", "--json"]) == 0
    payload = json.loads(capsys.readouterr().out)
    pack_ids = [pack["id"] for pack in payload["packs"]]
    assert "essentials" in pack_ids
    assert "recommended" in pack_ids


def test_cli_status_in_progress_returns_exit_code_3() -> None:
    fake_client = MagicMock(spec=DaraClient)
    for st in ("READY", "QUEUED", "RUNNING", "CANCELLING"):
        fake_client.summary.return_value = {"task_id": 4, "status": st}
        assert cli._exit_code_for_result(fake_client.summary.return_value, waited=True) == 3

    # Precedence: 1 (failed) > 3 (in progress) > 2 (review) > 0 (pass)
    assert cli._exit_code_for_result(
        [{"status": "COMPLETED", "needs_human_review": True}, {"status": "RUNNING"}], waited=True
    ) == 3
    assert cli._exit_code_for_result(
        [{"status": "RUNNING"}, {"status": "FIZZLED"}], waited=True
    ) == 1
    assert cli._exit_code_for_result({"status": "RUNNING"}, waited=False) == 0


def test_cli_operational_subcommands_and_new_flags(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    pat = tmp_path / "sample.xy"
    pat.write_text("10 100\n20 200\n30 150\n", encoding="utf-8")
    cif = tmp_path / "ref.cif"
    cif.write_text("data_ref\n", encoding="utf-8")

    captured: list[dict[str, Any]] = []
    fake_client = MagicMock(spec=DaraClient)

    def _capture_client(base_url=None, **kwargs):
        captured.append({"base_url": base_url, **kwargs})
        return fake_client

    monkeypatch.setattr(cli, "DaraClient", _capture_client)

    fake_client.health.return_value = {"status": "ok", "version": "1.3.21"}
    assert cli.main(["health", "--token", "secret", "--timeout", "15"]) == 0
    assert captured[-1] == {"base_url": "http://127.0.0.1:8898", "api_token": "secret", "timeout": 15.0}
    assert json.loads(capsys.readouterr().out)["status"] == "ok"

    fake_client.health.return_value = {"status": "degraded"}
    assert cli.main(["health", "--quiet"]) == 1

    fake_client.inspect.return_value = {"filename": "sample.xy", "format": "xy"}
    assert cli.main(["inspect", str(pat)]) == 0
    assert json.loads(capsys.readouterr().out)["format"] == "xy"

    fake_client.profiles.return_value = {"profiles": ["Aeris-fds-Pixcel1d-Medipix3"]}
    assert cli.main(["profiles"]) == 0
    assert "Aeris-fds-Pixcel1d-Medipix3" in json.loads(capsys.readouterr().out)["profiles"]

    fake_client.cancel.return_value = {"status": "CANCELLING"}
    assert cli.main(["cancel", "42"]) == 0
    fake_client.cancel.assert_called_once_with(42)
    capsys.readouterr()

    fake_client.submit.return_value = {"task_id": 8, "status": "COMPLETED", "needs_human_review": False}
    assert cli.main([
        "run", str(pat), "--mode", "elemental", "--cod-only",
        "--excluded", "28-29.5,43-45",
        "--cif", str(cif),
        "--internal-standard", "Al2O3:10",
        "--temperature", "500", "--atmosphere", "Ar",
        "--max-wait", "120", "--poll-interval", "0.5", "--quiet",
    ]) == 0
    kw = fake_client.submit.call_args.kwargs
    assert kw["use_mp"] is False
    assert kw["excluded_ranges"] == [[28.0, 29.5], [43.0, 45.0]]
    assert kw["additional_cifs"] == [str(cif)]
    assert kw["internal_standard"] == {"formula": "Al2O3", "wt_percent": 10.0}
    assert kw["temperature"] == 500.0
    assert kw["atmosphere"] == "Ar"
    assert kw["max_wait"] == 120.0
    assert kw["poll_interval"] == 0.5


def test_client_resilience_proxy_bypass_token_and_scn(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import requests

    assert ".scn" in SUPPORTED_PATTERN_EXTS

    monkeypatch.setenv("DARA_API_TOKEN", "lan-tok")
    c_local = DaraClient("http://127.0.0.1:8898")
    assert c_local.session.trust_env is False
    assert c_local.session.headers["Authorization"] == "Bearer lan-tok"

    c_remote = DaraClient("http://192.168.1.50:8898", api_token="explicit-tok")
    assert c_remote.session.trust_env is True
    assert c_remote.session.headers["Authorization"] == "Bearer explicit-tok"

    # Transient RequestException retry in wait()
    attempts = {"n": 0}

    class _FlakySession:
        headers: dict[str, str] = {}

        def get(self, url, timeout=None):
            attempts["n"] += 1
            if attempts["n"] <= 2:
                raise requests.ConnectionError("transient blip")
            return _FakeResponse({"task_id": 5, "status": "COMPLETED", "needs_human_review": False})

    flaky = DaraClient("http://server:8898", session=_FlakySession())  # type: ignore[arg-type]
    assert flaky.wait(5, poll_interval=0.0, max_wait=5.0)["status"] == "COMPLETED"
    assert attempts["n"] == 3

    # Non-sequential batch derives unique idempotency_key per file and applies per_file_chemistry
    p1 = tmp_path / "Bi2O3-V2O5_400C.xy"
    p2 = tmp_path / "ZnO_500C.xy"
    p1.write_text("10 10\n20 20\n30 30\n", encoding="utf-8")
    p2.write_text("10 10\n20 20\n30 30\n", encoding="utf-8")
    session = _FakeSession()
    session.on_post("/api/submit", {"wf_id": 1}, {"wf_id": 2})
    client = DaraClient("http://server:8898", session=session)  # type: ignore[arg-type]
    client.batch(
        [p1, p2],
        mode="elemental",
        idempotency_key="batch-k",
        external_id="EXT-B",
        per_file_chemistry=True,
        wait=False,
    )
    keys = [call["data"]["idempotency_key"] for call in session.calls]
    assert len(set(keys)) == 2
    assert keys[0].startswith("batch-k:1:")
    assert keys[1].startswith("batch-k:2:")
    assert all(call["data"]["external_id"] == "EXT-B" for call in session.calls)
    assert "Zn" in json.loads(session.calls[1]["data"]["elements"])


def test_cli_watch_once_baseline_stability_archive_and_per_file_chemistry(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    watch_dir = tmp_path / "drop"
    watch_dir.mkdir()
    old_scan = watch_dir / "old_Fe2O3.xy"
    old_scan.write_text("10 10\n20 20\n30 30\n", encoding="utf-8")
    out_dir = tmp_path / "out"
    csv_path = tmp_path / "watch.csv"
    archive_dir = tmp_path / "archive"
    state_file = tmp_path / "state.json"

    fake_client = MagicMock(spec=DaraClient)
    fake_client.submit.return_value = {
        "task_id": 12,
        "status": "COMPLETED",
        "filename": "new_ZnO.xy",
        "needs_human_review": False,
        "verdict": "high",
        "rwp": 4.2,
    }
    monkeypatch.setattr(cli, "DaraClient", lambda base_url=None: fake_client)

    # First run without --include-existing records old_Fe2O3.xy as baseline and submits nothing.
    code = cli.main([
        "watch", str(watch_dir), "--once", "--settle", "0.05",
        "--state-file", str(state_file),
        "--out-dir", str(out_dir),
        "--export", str(csv_path),
        "--archive-dir", str(archive_dir),
        "--per-file-chemistry",
    ])
    assert code == 0
    assert fake_client.submit.call_count == 0

    # Add a new scan and re-run --once: only new_ZnO.xy is submitted and archived.
    new_scan = watch_dir / "new_ZnO.xy"
    new_scan.write_text("10 15\n20 25\n30 35\n", encoding="utf-8")
    code = cli.main([
        "watch", str(watch_dir), "--once", "--settle", "0.05",
        "--state-file", str(state_file),
        "--out-dir", str(out_dir),
        "--export", str(csv_path),
        "--archive-dir", str(archive_dir),
        "--per-file-chemistry",
        "--cod-only",
        "--external-id", "DIFF1",
    ])
    assert code == 0
    assert fake_client.submit.call_count == 1
    call_kwargs = fake_client.submit.call_args.kwargs
    assert call_kwargs["use_mp"] is False
    assert call_kwargs["external_id"] == "DIFF1:new_ZnO"
    assert call_kwargs["idempotency_key"].startswith("watch:new_ZnO.xy:")
    assert "Zn" in call_kwargs["recipe"]["elements"]
    assert not new_scan.exists()
    assert (archive_dir / "new_ZnO.xy").exists()
    assert old_scan.exists()
    assert (out_dir / "new_ZnO.summary.json").exists()
    rows = list(csv.DictReader(io.StringIO(csv_path.read_text(encoding="utf-8"))))
    assert len(rows) == 1 and rows[0]["task_id"] == "12"
    capsys.readouterr()

    # Re-run with --include-existing ignores already-archived/baselined state cleanly when nothing new.
    code = cli.main([
        "watch", str(watch_dir), "--once", "--settle", "0.01",
        "--state-file", str(state_file),
        "--archive-dir", str(archive_dir),
        "--quiet",
    ])
    assert code == 0
    assert fake_client.submit.call_count == 1


def test_client_loopback_disables_connect_retries() -> None:
    local_client = DaraClient("http://127.0.0.1:8898")
    assert local_client.session.get_adapter("http://127.0.0.1:8898").max_retries.connect == 0

    remote_client = DaraClient("http://192.168.1.50:8898")
    assert remote_client.session.get_adapter("http://192.168.1.50:8898").max_retries.connect == 3


def test_cli_offline_profiles_fallback_and_clean_errors(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    import requests

    fake_client = MagicMock(spec=DaraClient)
    fake_client.profiles.side_effect = requests.exceptions.ConnectionError("refused")
    fake_client.health.side_effect = requests.exceptions.ConnectionError("refused")
    monkeypatch.setattr(cli, "DaraClient", lambda base_url=None: fake_client)

    # Default loopback URL falls back cleanly to local disk profiles with no stderr spam.
    assert cli.main(["profiles"]) == 0
    captured = capsys.readouterr()
    assert captured.err == ""
    payload = json.loads(captured.out)
    assert payload["source"] == "local"
    assert isinstance(payload["profiles"], list) and len(payload["profiles"]) > 0

    # Remote server URL does NOT fall back to local disk and emits a clean error.
    assert cli.main(["profiles", "--server", "http://192.168.1.50:8898"]) == 1
    captured = capsys.readouterr()
    assert "Error: Cannot connect to AUTRIX server at http://192.168.1.50:8898" in captured.err
    assert "urllib3" not in captured.err

    # Loopback health command gives actionable guidance without raw urllib3 text.
    assert cli.main(["health"]) == 1
    captured = capsys.readouterr()
    assert "http://127.0.0.1:8898" in captured.err
    assert "server" in captured.err
    assert "urllib3" not in captured.err

    # KeyboardInterrupt exits cleanly with 130.
    fake_client.health.side_effect = KeyboardInterrupt()
    assert cli.main(["health"]) == 130

    # Top-level --help exits 0.
    with pytest.raises(SystemExit) as exc_info:
        cli.main(["--help"])
    assert exc_info.value.code == 0


def test_cli_config_persistence_validation_and_aliases(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    cfg_path = tmp_path / "cli-defaults.json"

    # Empty initially (bare `config` and `config show`).
    assert cli.main(["config"]) == 0
    assert json.loads(capsys.readouterr().out) == {"path": str(cfg_path), "defaults": {}}
    assert cli.main(["config", "show"]) == 0
    assert json.loads(capsys.readouterr().out)["defaults"] == {}

    # Saving profile + defaults persists to disk.
    assert cli.main([
        "config", "set",
        "--profile", "Aeris-fds-Pixcel1d-Medipix3",
        "--wavelength", "Cu",
        "--cod-only",
        "--user", "krict",
        "--excluded", "28-29.5",
        "--two-theta-min", "10",
        "--two-theta-max", "90",
    ]) == 0
    saved = json.loads(capsys.readouterr().out)
    assert saved["defaults"] == {
        "instrument_profile": "Aeris-fds-Pixcel1d-Medipix3",
        "wavelength": "Cu",
        "use_mp": False,
        "user": "krict",
        "excluded_ranges": [[28.0, 29.5]],
        "two_theta_min": 10.0,
        "two_theta_max": 90.0,
    }
    assert json.loads(cfg_path.read_text(encoding="utf-8")) == saved["defaults"]

    # Typo in --profile fails with closest-match hint; --force overrides.
    assert cli.main(["config", "set", "--profile", "Aeris-fds-Pixcel1d-Medipix"]) == 1
    err = capsys.readouterr().err
    assert "Aeris-fds-Pixcel1d-Medipix3" in err
    assert cli.main(["config", "set", "--profile", "Custom-Lab-XRD", "--force"]) == 0
    assert json.loads(capsys.readouterr().out)["defaults"]["instrument_profile"] == "Custom-Lab-XRD"

    # Import from YAML recipe, unset via CLI aliases, and reset.
    recipe = tmp_path / "base.yaml"
    recipe.write_text(
        yaml.safe_dump({"elements": ["Bi", "O", "V"], "instrument_profile": "Aeris-fds-Pixcel1d-Medipix3"}),
        encoding="utf-8",
    )
    assert cli.main(["config", "set", "--from-recipe", str(recipe)]) == 0
    merged = json.loads(capsys.readouterr().out)["defaults"]
    assert merged["elements"] == ["Bi", "O", "V"]
    assert merged["instrument_profile"] == "Aeris-fds-Pixcel1d-Medipix3"

    assert cli.main(["config", "unset", "profile", "cod-only"]) == 0
    after_unset = json.loads(capsys.readouterr().out)
    assert after_unset["removed"] == ["instrument_profile", "use_mp"]
    assert "instrument_profile" not in after_unset["defaults"]
    assert "use_mp" not in after_unset["defaults"]

    assert cli.main(["config", "reset"]) == 0
    assert json.loads(capsys.readouterr().out)["defaults"] == {}
    assert not cfg_path.exists()

    # Help exits 0.
    for argv in (["config", "--help"], ["config", "set", "--help"]):
        with pytest.raises(SystemExit) as exc_info:
            cli.main(argv)
        assert exc_info.value.code == 0


def test_cli_config_precedence_and_overrides(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pat = tmp_path / "sample.xy"
    pat.write_text("10 100\n20 200\n", encoding="utf-8")

    # Save defaults including mode=identification and server_url.
    assert cli.main([
        "config", "set",
        "--server", "http://saved-host:8898",
        "--profile", "Aeris-fds-Pixcel1d-Medipix3",
        "--wavelength", "Cu",
        "--mode", "identification",
        "--cod-only",
        "--auto-adopt",
        "--user", "krict",
        "--quiet",
    ]) == 0

    seen_urls: list[str | None] = []
    fake_client = MagicMock(spec=DaraClient)
    fake_client.submit.return_value = {"task_id": 1, "status": "COMPLETED", "needs_human_review": False}
    fake_client.identify.return_value = {"task_id": 2, "status": "COMPLETED", "needs_human_review": False}
    fake_client.health.return_value = {"status": "ok"}

    def _capture_client(base_url: str | None = None) -> MagicMock:
        seen_urls.append(base_url)
        return fake_client

    monkeypatch.setattr(cli, "DaraClient", _capture_client)
    monkeypatch.delenv("DARA_SERVER_URL", raising=False)

    # 1. Saved defaults flow into health (server_url) and run (stripping mode="identification").
    assert cli.main(["health", "--quiet"]) == 0
    assert seen_urls[-1] == "http://saved-host:8898"

    assert cli.main(["run", str(pat), "--quiet"]) == 0
    run_kw = fake_client.submit.call_args.kwargs
    assert "mode" not in run_kw["recipe"]
    assert run_kw["recipe"]["instrument_profile"] == "Aeris-fds-Pixcel1d-Medipix3"
    assert run_kw["recipe"]["wavelength"] == "Cu"
    assert run_kw["recipe"]["use_mp"] is False
    assert run_kw["recipe"]["auto_adopt_high"] is True
    assert run_kw["recipe"]["user"] == "krict"

    # 2. Explicit env DARA_SERVER_URL beats saved server_url; explicit CLI flags beat saved defaults.
    monkeypatch.setenv("DARA_SERVER_URL", "http://env-host:8898")
    assert cli.main(["identify", str(pat), "--mp", "--no-auto-adopt", "--quiet"]) == 0
    assert seen_urls[-1] == "http://env-host:8898"
    id_kw = fake_client.identify.call_args.kwargs
    assert id_kw["use_mp"] is True
    assert id_kw["auto_adopt_high"] is False

    # 3. Explicit --recipe beats saved defaults (and its server_url beats DARA_SERVER_URL).
    recipe = tmp_path / "override.yaml"
    recipe.write_text(
        yaml.safe_dump({"server_url": "http://recipe-host:8898", "wavelength": "Mo", "user": "recipe-user"}),
        encoding="utf-8",
    )
    assert cli.main(["run", str(pat), "--recipe", str(recipe), "--quiet"]) == 0
    assert seen_urls[-1] == "http://recipe-host:8898"
    rec_kw = fake_client.submit.call_args.kwargs
    assert rec_kw["recipe"]["wavelength"] == "Mo"
    assert rec_kw["recipe"]["user"] == "recipe-user"
    assert rec_kw["recipe"]["instrument_profile"] == "Aeris-fds-Pixcel1d-Medipix3"

    # 4. --no-defaults ignores saved defaults completely.
    assert cli.main(["run", str(pat), "--no-defaults", "--quiet"]) == 0
    assert seen_urls[-1] == "http://env-host:8898"
    assert fake_client.submit.call_args.kwargs["recipe"] is None


def test_client_submit_and_sequential_batch_default_prefilter_parity(tmp_path: Path) -> None:
    p1 = tmp_path / "a.xy"
    p2 = tmp_path / "b.xy"
    p1.write_text("10 1\n20 2\n", encoding="utf-8")
    p2.write_text("10 2\n20 3\n", encoding="utf-8")

    session = _FakeSession()
    session.on_post("/api/submit", {"task_id": 101})
    session.on_post("/api/submit-series", {"series_id": 7, "task_ids": [201, 202]})
    client = DaraClient(base_url="http://127.0.0.1:8898")
    client.session = session  # type: ignore[assignment]

    client.submit(p1, mode="elemental", elements=["Co", "W", "O"], wait=False)
    submit_data = session.calls[-1]["data"]
    assert submit_data["candidate_prefilter"] == "true"
    assert submit_data["screening_timeout_s"] == "300.0"

    client.submit(
        p1,
        mode="elemental",
        elements=["Co", "W", "O"],
        candidate_prefilter=False,
        screening_timeout_s=600,
        wait=False,
    )
    override_data = session.calls[-1]["data"]
    assert override_data["candidate_prefilter"] == "false"
    assert override_data["screening_timeout_s"] == "600.0"

    client.batch([p1, p2], mode="elemental", elements=["Co", "W", "O"], sequential=True, wait=False)
    series_data = session.calls[-1]["data"]
    assert series_data["candidate_prefilter"] == "true"
    assert series_data["screening_timeout_s"] == "300.0"


def test_cli_prefilter_and_screening_timeout_flags_and_config(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    pat = tmp_path / "sample.xy"
    pat.write_text("10 1\n20 2\n", encoding="utf-8")

    assert cli.main(["config", "set", "--no-prefilter", "--screening-timeout", "600", "--quiet"]) == 0
    saved = cli.load_cli_defaults()
    assert saved["candidate_prefilter"] is False
    assert saved["screening_timeout_s"] == 600.0

    fake_client = MagicMock()
    fake_client.submit.return_value = {"status": "COMPLETED", "needs_human_review": False}
    monkeypatch.setattr(cli, "DaraClient", lambda base_url=None: fake_client)

    assert cli.main(["run", str(pat), "--quiet"]) == 0
    kw = fake_client.submit.call_args.kwargs
    assert kw["recipe"]["candidate_prefilter"] is False
    assert kw["recipe"]["screening_timeout_s"] == 600.0

    assert cli.main(["run", str(pat), "--prefilter", "--screening-timeout", "450", "--quiet"]) == 0
    kw2 = fake_client.submit.call_args.kwargs
    assert kw2["candidate_prefilter"] is True
    assert kw2["screening_timeout_s"] == 450.0

    assert cli.main(["run", str(pat), "--no-prefilter", "--quiet"]) == 0
    assert fake_client.submit.call_args.kwargs["candidate_prefilter"] is False


def test_cli_help_focuses_on_sdl_commands_and_keeps_hidden_aliases(
    tmp_path: Path, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    with pytest.raises(SystemExit) as exc_info:
        cli.main(["--help"])
    assert exc_info.value.code == 0
    help_text = capsys.readouterr().out
    for cmd in ("server", "health", "profiles", "config", "run", "identify", "batch", "watch", "status", "cancel"):
        assert cmd in help_text
    assert "  library" not in help_text
    assert "  inspect" not in help_text

    # Hidden subcommands and flags remain functional for backward compatibility.
    with pytest.raises(SystemExit) as exc_inspect:
        cli.main(["inspect", "--help"])
    assert exc_inspect.value.code == 0
    capsys.readouterr()

    pat = tmp_path / "sample.xy"
    pat.write_text("10 1\n20 2\n", encoding="utf-8")
    fake_client = MagicMock()
    fake_client.submit.return_value = {"status": "COMPLETED", "needs_human_review": False}
    monkeypatch.setattr(cli, "DaraClient", lambda base_url=None: fake_client)
    assert cli.main(["run", str(pat), "--no-defaults", "--confirm-wavelength", "--quiet"]) == 0
    assert fake_client.submit.call_args.kwargs["confirm_wavelength"] is True
