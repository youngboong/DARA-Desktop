"""Indexed SQLite metadata sidecar for fast Results/Series queries and SSE change tracking.

MontyDB stays the authoritative store; this sidecar mirrors scalar listing fields and keeps
a monotonic ``change_seq`` so ``/api/tasks/stream`` pushes changes without full collection scans.
All writes are best-effort and never break task execution.
"""

from __future__ import annotations

import logging
import os
import re
import sqlite3
import threading
import time
from contextlib import closing
from pathlib import Path

from dara.server.setting import get_dara_server_settings

logger = logging.getLogger("dara.server.task_index")

_LOCK = threading.Lock()
_SCHEMA_READY: set[str] = set()
_VERDICT_ORDER = {"high": 0, "check": 1, "expert": 2}
_LIST_PROJECTION = [
    "index", "uuid", "status", "user", "submitted_time", "summary",
    "job.name", "job.metadata.submission_settings", "job.metadata.series",
]


def index_db_path() -> Path:
    return Path(get_dara_server_settings().montydb_path).resolve().parent / "task_index.sqlite"


def _connect(path: Path | None = None) -> sqlite3.Connection:
    target = path or index_db_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target), timeout=5.0)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.execute("PRAGMA busy_timeout=5000")
    key = str(target)
    if key not in _SCHEMA_READY:
        with _LOCK:
            if key not in _SCHEMA_READY:
                conn.executescript(
                    """
                    CREATE TABLE IF NOT EXISTS tasks_meta (
                        task_index INTEGER PRIMARY KEY,
                        uuid TEXT UNIQUE NOT NULL,
                        status TEXT NOT NULL,
                        user TEXT,
                        user_lower TEXT,
                        name TEXT,
                        sample TEXT,
                        analysis_mode TEXT,
                        submitted_time TEXT,
                        submitted_ts REAL,
                        series_id TEXT,
                        verdict TEXT,
                        verdict_order INTEGER,
                        rwp REAL,
                        gof REAL,
                        updated_at REAL NOT NULL
                    );
                    CREATE INDEX IF NOT EXISTS idx_tasks_meta_status ON tasks_meta (status);
                    CREATE INDEX IF NOT EXISTS idx_tasks_meta_submitted ON tasks_meta (submitted_ts DESC, task_index DESC);
                    CREATE INDEX IF NOT EXISTS idx_tasks_meta_user ON tasks_meta (user_lower);
                    CREATE INDEX IF NOT EXISTS idx_tasks_meta_series ON tasks_meta (series_id);
                    CREATE INDEX IF NOT EXISTS idx_tasks_meta_verdict ON tasks_meta (verdict);
                    CREATE TABLE IF NOT EXISTS index_meta (
                        k TEXT PRIMARY KEY,
                        v INTEGER NOT NULL
                    );
                    INSERT OR IGNORE INTO index_meta (k, v) VALUES ('change_seq', 0);
                    """
                )
                conn.commit()
                _SCHEMA_READY.add(key)
    return conn


def _float_or_none(value) -> float | None:
    try:
        out = float(value)
    except (TypeError, ValueError):
        return None
    return out if out == out and out not in (float("inf"), float("-inf")) else None


def _submitted_fields(value) -> tuple[str | None, float | None]:
    if value is None:
        return None, None
    if hasattr(value, "isoformat") and hasattr(value, "timestamp"):
        try:
            return value.isoformat(), float(value.timestamp())
        except (TypeError, ValueError, OSError):
            return str(value), None
    text = str(value)
    return text, None


def _row_from_record(record: dict) -> tuple | None:
    idx = record.get("index")
    uid = record.get("uuid")
    if idx is None or not uid:
        return None
    job = record.get("job") or {}
    meta = job.get("metadata") or {}
    settings = meta.get("submission_settings") or {}
    series = meta.get("series") or {}
    summary = record.get("summary") if isinstance(record.get("summary"), dict) else {}
    status = str(record.get("status") or "UNKNOWN").upper()
    user = record.get("user")
    user_str = user if isinstance(user, str) and user.strip() else None
    user_lower = user_str.strip().lower() if user_str else None
    name = str(job.get("name") or "") or None
    sample_raw = settings.get("sample")
    sample = sample_raw.strip() if isinstance(sample_raw, str) and sample_raw.strip() else None
    mode = summary.get("analysis_mode") or settings.get("analysis_mode")
    mode_str = str(mode) if mode else None
    submitted_str, submitted_ts = _submitted_fields(record.get("submitted_time"))
    series_id = str(series["id"]) if isinstance(series, dict) and series.get("id") else None

    verdict = None
    if status == "COMPLETED":
        if "identification" in (summary.get("analysis_mode"), settings.get("analysis_mode")):
            verdict = "identification"
        elif summary.get("confidence_overall") in _VERDICT_ORDER:
            verdict = summary["confidence_overall"]
        elif summary.get("no_fit") or (
            summary.get("final_rwp") is None
            and summary.get("best_rwp") is None
            and summary.get("has_fit") is False
        ):
            verdict = "no-fit"
    verdict_ord = _VERDICT_ORDER.get(verdict) if verdict else None
    rwp = _float_or_none(summary.get("final_rwp", summary.get("best_rwp")))
    gof = _float_or_none(summary.get("gof"))
    return (
        int(idx), str(uid), status, user_str, user_lower, name, sample,
        mode_str, submitted_str, submitted_ts, series_id, verdict, verdict_ord,
        rwp, gof, time.time(),
    )


_UPSERT_SQL = """
INSERT INTO tasks_meta (
    task_index, uuid, status, user, user_lower, name, sample,
    analysis_mode, submitted_time, submitted_ts, series_id, verdict, verdict_order,
    rwp, gof, updated_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(task_index) DO UPDATE SET
    uuid=excluded.uuid,
    status=excluded.status,
    user=excluded.user,
    user_lower=excluded.user_lower,
    name=excluded.name,
    sample=excluded.sample,
    analysis_mode=excluded.analysis_mode,
    submitted_time=excluded.submitted_time,
    submitted_ts=excluded.submitted_ts,
    series_id=excluded.series_id,
    verdict=excluded.verdict,
    verdict_order=excluded.verdict_order,
    rwp=excluded.rwp,
    gof=excluded.gof,
    updated_at=excluded.updated_at
"""


def _bump_seq(conn: sqlite3.Connection) -> None:
    conn.execute(
        "INSERT INTO index_meta (k, v) VALUES ('change_seq', 1) "
        "ON CONFLICT(k) DO UPDATE SET v = v + 1"
    )


def upsert_task_record(record: dict) -> None:
    """Mirror one task record's scalar metadata and bump ``change_seq``."""
    row = _row_from_record(record or {})
    if row is None:
        return
    try:
        with closing(_connect()) as conn:
            conn.execute(_UPSERT_SQL, row)
            _bump_seq(conn)
            conn.commit()
    except Exception:  # noqa: BLE001 - sidecar must never fail a real task operation
        logger.debug("task_index upsert failed", exc_info=True)


def delete_task_record(*, task_index: int | None = None, uuid: str | None = None) -> None:
    """Remove one task row from the sidecar and bump ``change_seq``."""
    if task_index is None and not uuid:
        return
    try:
        with closing(_connect()) as conn:
            if task_index is not None:
                conn.execute("DELETE FROM tasks_meta WHERE task_index = ?", (int(task_index),))
            else:
                conn.execute("DELETE FROM tasks_meta WHERE uuid = ?", (str(uuid),))
            _bump_seq(conn)
            conn.commit()
    except Exception:  # noqa: BLE001
        logger.debug("task_index delete failed", exc_info=True)


def bump_change_seq() -> None:
    """Signal SSE listeners when metadata changed outside ``upsert_task_record``."""
    try:
        with closing(_connect()) as conn:
            _bump_seq(conn)
            conn.commit()
    except Exception:  # noqa: BLE001
        logger.debug("task_index bump failed", exc_info=True)


def current_change_seq() -> int:
    """Monotonic sequence counter for ``/api/tasks/stream`` (0 if sidecar not created yet)."""
    target = index_db_path()
    if not target.is_file():
        return 0
    try:
        with closing(sqlite3.connect(str(target), timeout=2.0)) as conn:
            row = conn.execute("SELECT v FROM index_meta WHERE k = 'change_seq'").fetchone()
            return int(row[0]) if row else 0
    except sqlite3.Error:
        return 0


def _collection_is_sqlite(worker_store) -> bool:
    from dara.server.utils import DaraMontyStore

    return (
        isinstance(worker_store, DaraMontyStore)
        and getattr(worker_store, "storage", None) == "sqlite"
        and getattr(worker_store, "database_path", ":memory:") != ":memory:"
    )


def _collection_row_count(worker_store) -> int | None:
    coll = getattr(worker_store, "_collection", None)
    if coll is None:
        return None
    try:
        repo = coll.database.client._storage._repository
        path = os.path.join(repo, worker_store.database_name, worker_store.collection_name + ".collection")
        if not os.path.isfile(path):
            return 0
        with closing(sqlite3.connect(path, timeout=3.0)) as conn:
            row = conn.execute("SELECT COUNT(*) FROM documents").fetchone()
            return int(row[0]) if row else 0
    except Exception:  # noqa: BLE001
        return None


def sync_if_needed(worker_store) -> bool:
    """Ensure ``tasks_meta`` matches the authoritative MontyDB SQLite jobs collection.

    Returns ``False`` for mocked/in-memory stores so tests bypass the sidecar transparently.
    """
    if not _collection_is_sqlite(worker_store):
        return False
    try:
        actual_count = _collection_row_count(worker_store)
        if actual_count is None:
            return False
        with closing(_connect()) as conn:
            meta_count = int(conn.execute("SELECT COUNT(*) FROM tasks_meta").fetchone()[0])
            if meta_count == actual_count:
                return True
            docs = list(worker_store.query(criteria={}, properties=_LIST_PROJECTION))
            rows = [r for d in docs if (r := _row_from_record(d)) is not None]
            conn.execute("DELETE FROM tasks_meta")
            if rows:
                conn.executemany(_UPSERT_SQL, rows)
            _bump_seq(conn)
            conn.commit()
        return True
    except Exception:  # noqa: BLE001
        logger.debug("task_index sync failed", exc_info=True)
        return False


def fast_task_users(worker_store) -> list[dict] | None:
    """Case-merged ``[{user, count}]`` from SQLite sidecar, or ``None`` to fall back."""
    if not sync_if_needed(worker_store):
        return None
    try:
        with closing(_connect()) as conn:
            rows = conn.execute(
                "SELECT user, COUNT(*) FROM tasks_meta "
                "WHERE user IS NOT NULL AND user != '' AND user != 'unknown' "
                "GROUP BY user"
            ).fetchall()
        merged: dict[str, list[tuple[int, str]]] = {}
        for user, count in rows:
            merged.setdefault(user.strip().lower(), []).append((int(count), user))
        users = [
            {"user": max(spellings)[1], "count": sum(c for c, _ in spellings)}
            for spellings in merged.values()
        ]
        return sorted(users, key=lambda item: item["user"].lower())
    except sqlite3.Error:
        return None


def _natural_name_key(name: str | None, sample: str | None):
    text = (sample or name or "").lower()
    return tuple((0, int(p)) if p.isdecimal() else (1, p) for p in re.split(r"(\d+)", text))


def fast_task_index_query(
    worker_store,
    *,
    user: str | None = None,
    user_exact: bool = False,
    ids: list[int] | None = None,
    modes: list[str] | None = None,
    name: str | None = None,
    states: list[str] | None = None,
    verdicts: list[str] | None = None,
    sort: str = "submitted",
    order: str = "desc",
    skip: int = 0,
    limit: int = 10,
) -> tuple[list[int], int] | None:
    """Return ``(page_task_indices, total_count)`` using SQLite indexes, or ``None`` to fall back."""
    if not sync_if_needed(worker_store):
        return None
    where: list[str] = []
    params: list = []
    if user == "unknown":
        where.append("user IS NULL")
    elif user is not None and user.strip():
        needle = user.strip().lower()
        if user_exact:
            where.append("user_lower = ?")
            params.append(needle)
        else:
            where.append("user_lower LIKE ? ESCAPE '\\'")
            params.append("%" + needle.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%")
    if ids is not None:
        if not ids:
            return [], 0
        placeholders = ",".join("?" for _ in ids)
        where.append(f"task_index IN ({placeholders})")
        params.extend(int(i) for i in ids)
    if modes:
        placeholders = ",".join("?" for _ in modes)
        where.append(f"analysis_mode IN ({placeholders})")
        params.extend(modes)
    if name is not None and name.strip():
        escaped = "%" + name.strip().lower().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        where.append("(LOWER(COALESCE(name, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(sample, '')) LIKE ? ESCAPE '\\')")
        params.extend([escaped, escaped])
    if states:
        placeholders = ",".join("?" for _ in states)
        where.append(f"status IN ({placeholders})")
        params.extend(s.upper() for s in states)
    if verdicts:
        placeholders = ",".join("?" for _ in verdicts)
        where.append(f"verdict IN ({placeholders})")
        params.extend(v.lower() for v in verdicts)

    clause = (" WHERE " + " AND ".join(where)) if where else ""
    direction = "DESC" if order == "desc" else "ASC"
    try:
        with closing(_connect()) as conn:
            if sort == "name":
                rows = conn.execute(f"SELECT task_index, name, sample FROM tasks_meta{clause}", params).fetchall()
                rows.sort(key=lambda r: (_natural_name_key(r[1], r[2]), r[0]), reverse=(order == "desc"))
                total = len(rows)
                return [int(r[0]) for r in rows[skip : skip + limit]], total
            total = int(conn.execute(f"SELECT COUNT(*) FROM tasks_meta{clause}", params).fetchone()[0])
            if sort == "submitted":
                order_sql = f"submitted_ts IS NULL ASC, submitted_ts {direction}, task_index {direction}"
            elif sort == "rwp":
                order_sql = f"rwp IS NULL ASC, rwp {direction}, task_index {direction}"
            elif sort == "gof":
                order_sql = f"gof IS NULL ASC, gof {direction}, task_index {direction}"
            else:
                order_sql = f"verdict_order IS NULL ASC, verdict_order {direction}, task_index {direction}"
            rows = conn.execute(
                f"SELECT task_index FROM tasks_meta{clause} ORDER BY {order_sql} LIMIT ? OFFSET ?",
                [*params, int(limit), int(skip)],
            ).fetchall()
            return [int(r[0]) for r in rows], total
    except sqlite3.Error:
        logger.debug("fast_task_index_query failed; falling back", exc_info=True)
        return None
