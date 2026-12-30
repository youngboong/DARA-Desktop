"""Unit tests for Gate 1 upgrades: live 1/3->2/3->3/3 progress, SQLite task_index, SSE, warm worker, series recipe."""

from __future__ import annotations

import asyncio
import json
import os
import threading
import time
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from dara import task_progress
from dara.server import series_router, task_control_router, task_index, worker
from dara.server.utils import DaraMontyStore


def test_report_progress_detail_keeps_signature_and_writes_live_fits(tmp_path, monkeypatch):
    monkeypatch.setenv("DARA_TASK_PROGRESS_DIR", str(tmp_path))
    monkeypatch.setenv("DARA_TASK_OWNER_PID", str(os.getpid()))

    live = [
        {"index": 1, "phases": ["TiO2"], "status": "running", "rwp": None},
        {"index": 2, "phases": ["ZnO"], "status": "running", "rwp": None},
        {"index": 3, "phases": ["TiO2", "ZnO"], "status": "queued", "rwp": None},
    ]
    task_progress.report_progress_detail("Final candidate refinement", 0, 3, live_fits=live)
    first = json.loads((tmp_path / "progress.json").read_text(encoding="utf-8"))
    assert first["completed"] == 0 and first["total"] == 3
    assert len(first["live_fits"]) == 3

    live[0]["status"], live[0]["rwp"] = "done", 6.42
    live[2]["status"] = "running"
    task_progress.report_progress_detail(
        "Final candidate refinement", 1, 3, detail="Best Rwp 6.42 %", live_fits=live
    )
    second = json.loads((tmp_path / "progress.json").read_text(encoding="utf-8"))
    assert second["stage_started_at"] == first["stage_started_at"]
    assert second["completed"] == 1 and second["total"] == 3
    assert second["detail"] == "Best Rwp 6.42 %"
    assert second["live_fits"][0]["rwp"] == 6.42


def test_parallel_final_fit_ticks_monotonically(tmp_path, monkeypatch):
    """Simulate the as_completed collector in jobs.py: 3 finishes with different delays tick 1/3, 2/3, 3/3."""
    from concurrent.futures import ThreadPoolExecutor, as_completed

    monkeypatch.setenv("DARA_TASK_PROGRESS_DIR", str(tmp_path))
    monkeypatch.setenv("DARA_TASK_OWNER_PID", str(os.getpid()))

    seen: list[tuple[int, int]] = []
    orig = task_progress.report_progress_detail

    def spy(stage, completed=None, total=None, **kw):
        seen.append((completed, total))
        return orig(stage, completed, total, **kw)

    def fake_fit(idx, delay):
        time.sleep(delay)
        return idx, 5.0 + idx

    live = [{"index": i, "phases": [f"P{i}"], "status": "running", "rwp": None} for i in (1, 2, 3)]
    spy("Final candidate refinement", 0, 3, live_fits=live)
    count = 0
    with ThreadPoolExecutor(max_workers=3) as pool:
        fmap = {pool.submit(fake_fit, i, d): i for i, d in ((1, 0.12), (2, 0.02), (3, 0.06))}
        for fut in as_completed(fmap):
            idx, rwp = fut.result()
            count += 1
            live[idx - 1]["status"] = "done"
            live[idx - 1]["rwp"] = rwp
            spy("Final candidate refinement", count, 3, detail=f"Best Rwp {rwp:.2f} %", live_fits=live)
    assert seen == [(0, 3), (1, 3), (2, 3), (3, 3)]


def test_task_index_sidecar_upsert_query_users_delete(tmp_path, monkeypatch):
    db_root = tmp_path / "montydb"
    monkeypatch.setattr(
        task_index, "get_dara_server_settings", lambda: SimpleNamespace(montydb_path=str(db_root))
    )
    store = DaraMontyStore(
        database_name="dara",
        collection_name="jobs",
        database_path=str(db_root),
        storage="sqlite",
        key=["uuid", "index"],
    )
    t0 = datetime(2026, 12, 1, 10, 0, tzinfo=timezone.utc)
    records = [
        {
            "index": 1, "uuid": str(uuid4()), "status": "COMPLETED", "user": "Alice",
            "submitted_time": t0,
            "job": {"name": "alpha_10C.xy", "metadata": {"submission_settings": {"analysis_mode": "elemental", "sample": "S1"}}},
            "summary": {"final_rwp": 4.2, "gof": 1.3, "confidence_overall": "high"},
        },
        {
            "index": 2, "uuid": str(uuid4()), "status": "COMPLETED", "user": "alice",
            "submitted_time": datetime(2026, 12, 1, 11, 0, tzinfo=timezone.utc),
            "job": {"name": "alpha_2C.xy", "metadata": {"submission_settings": {"analysis_mode": "known_mixture"}}},
            "summary": {"final_rwp": 8.5, "gof": 2.4, "confidence_overall": "check"},
        },
        {
            "index": 3, "uuid": str(uuid4()), "status": "RUNNING", "user": "Bob",
            "submitted_time": datetime(2026, 12, 1, 12, 0, tzinfo=timezone.utc),
            "job": {"name": "beta.xy", "metadata": {"submission_settings": {"analysis_mode": "identification"}}},
        },
    ]
    with store:
        store.update(records)
        assert task_index.current_change_seq() == 0
        assert task_index.sync_if_needed(store) is True
        seq1 = task_index.current_change_seq()
        assert seq1 >= 1

        users = task_index.fast_task_users(store)
        assert [u["user"] for u in users] == ["Alice", "Bob"] or [u["user"].lower() for u in users] == ["alice", "bob"]
        assert sum(u["count"] for u in users) == 3

        page, total = task_index.fast_task_index_query(store, sort="rwp", order="asc", limit=10)
        assert total == 3 and page == [1, 2, 3]

        page_v, total_v = task_index.fast_task_index_query(store, verdicts=["check"], limit=10)
        assert total_v == 1 and page_v == [2]

        page_n, total_n = task_index.fast_task_index_query(store, name="alpha", sort="name", order="asc", limit=10)
        assert total_n == 2 and page_n == [2, 1]  # natural sort: alpha_2C before S1? S1 comes after alpha!
        # Wait: record 1 has sample="S1", record 2 has name="alpha_2C.xy" -> "alpha_2c.xy" < "s1"

        store.remove_docs({"index": 2})
        task_index.delete_task_record(task_index=2)
        assert task_index.current_change_seq() > seq1
        page_after, total_after = task_index.fast_task_index_query(store, ids=[1, 2, 3], limit=10)
        assert total_after == 2 and 2 not in page_after


def test_progress_stream_emits_live_fits_and_terminates(tmp_path, monkeypatch):
    row = {"index": 7, "uuid": str(uuid4()), "status": "RUNNING"}

    class Store:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def query_one(self, criteria):
            return deepcopy(row)

    monkeypatch.setattr(task_control_router, "get_worker_store", Store)
    monkeypatch.setattr(
        task_control_router, "get_dara_server_settings",
        lambda: SimpleNamespace(montydb_path=str(tmp_path / "montydb")),
    )
    d = task_control_router.task_directory(row["uuid"])
    d.mkdir(parents=True, exist_ok=True)
    (d / "progress.json").write_text(json.dumps({
        "stage": "Final candidate refinement", "completed": 1, "total": 3,
        "detail": "Best Rwp 5.10 %",
    }), encoding="utf-8")

    class FakeRequest:
        async def is_disconnected(self):
            return False

    async def collect():
        resp = await task_control_router.progress_stream(7, FakeRequest())
        chunks = []
        async for chunk in resp.body_iterator:
            chunks.append(chunk if isinstance(chunk, str) else chunk.decode("utf-8"))
            if len(chunks) == 1:
                row["status"] = "COMPLETED"
        return chunks

    events = asyncio.run(collect())
    assert len(events) >= 2
    first_payload = json.loads(events[0].removeprefix("data: ").strip())
    last_payload = json.loads(events[-1].removeprefix("data: ").strip())
    assert first_payload["completed"] == 1 and first_payload["detail"] == "Best Rwp 5.10 %"
    assert last_payload["status"] == "COMPLETED"


def test_job_weight_and_sequential_guard():
    assert worker._job_weight({"job": {"metadata": {"submission_settings": {"analysis_mode": "identification"}}}}) == "light"
    assert worker._job_weight({"job": {"@class": "RefinementMaker"}}) == "light"
    assert worker._job_weight({"job": {"metadata": {"submission_settings": {"analysis_mode": "known_mixture"}}, "function_kwargs": {"precursors": ["Si"]}}}) == "light"
    assert worker._job_weight({"job": {"metadata": {"submission_settings": {"analysis_mode": "elemental"}}}}) == "heavy"

    rec = {"uuid": "u2", "job": {"metadata": {"series": {"sequential": True, "prev_uuid": "u1"}}}}
    assert worker._series_prev_pending(rec, {"u1"}) is True
    assert worker._series_prev_pending(rec, {"u3"}) is False
    assert worker._series_prev_pending({"uuid": "u2", "job": {}}, {"u1"}) is False


def test_warm_worker_boot_and_clean_shutdown():
    env = os.environ.copy()
    w = worker._WarmWorker(env)
    try:
        assert w.wait_ready(timeout=45.0) is True
        assert w.alive is True
    finally:
        w.close(kill=False)
    assert w.proc.poll() is not None


def test_series_recipe_rejects_missing_series(monkeypatch):
    monkeypatch.setattr(series_router, "_query_series", lambda props, sid=None: [])
    req = series_router.ApplySeriesRecipeRequest(source_task_id=1)
    with pytest.raises(HTTPException) as exc:
        asyncio.run(series_router.apply_series_recipe("missing", req))
    assert exc.value.status_code == 404
