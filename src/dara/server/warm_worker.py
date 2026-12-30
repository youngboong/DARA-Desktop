"""Persistent warm worker process for fast DARA job execution.

Keeps Python scientific libraries (pymatgen, scipy, spg.json) hot between jobs while preserving
per-job process isolation on cancellation (the supervisor kills this process tree only).
Communicates over a dedicated duplicated stdout JSON-lines channel so normal job stdout/stderr
redirect cleanly into each task's ``job.log``.
"""

from __future__ import annotations

import json
import os
import sys
import traceback
from pathlib import Path

DEFAULT_MAX_JOBS = 25


def _write_msg(control_out, payload: dict) -> None:
    control_out.write(json.dumps(payload, default=str) + "\n")
    control_out.flush()


def _preload() -> None:
    """Warm expensive imports and static crystallographic tables once per worker lifetime."""
    from dara.bgmn_worker import ensure_bgmn_env

    ensure_bgmn_env(Path(__file__).resolve().parents[1] / "bgmn" / "BGMNwin")
    try:
        from dara.cif2str import _load_spg_db

        _load_spg_db()
    except Exception:  # noqa: BLE001
        pass
    import dara.jobs  # noqa: F401
    import dara.server.worker  # noqa: F401


def _run_one(cmd: dict) -> tuple[bool, str | None]:
    from dara.server.worker import execute_job

    uuid = str(cmd["uuid"])
    progress_dir = str(cmd["progress_dir"])
    Path(progress_dir).mkdir(parents=True, exist_ok=True)
    log_path = Path(progress_dir) / "job.log"

    saved_owner = os.environ.get("DARA_TASK_OWNER_PID")
    saved_dir = os.environ.get("DARA_TASK_PROGRESS_DIR")
    saved_mp = os.environ.get("MP_API_KEY")
    saved_threads = os.environ.get("DARA_SINGLE_BGMN_THREADS")

    saved_fd1 = os.dup(1)
    saved_fd2 = os.dup(2)
    saved_stdout = sys.stdout
    saved_stderr = sys.stderr
    log_file = open(log_path, "ab", buffering=0)  # noqa: SIM115
    try:
        os.environ["DARA_TASK_OWNER_PID"] = str(os.getpid())
        os.environ["DARA_TASK_PROGRESS_DIR"] = progress_dir
        if cmd.get("mp_api_key") is not None:
            os.environ["MP_API_KEY"] = str(cmd["mp_api_key"])
        elif "MP_API_KEY" in os.environ and cmd.get("clear_mp_api_key"):
            os.environ.pop("MP_API_KEY", None)
        if cmd.get("single_bgmn_threads") is not None:
            os.environ["DARA_SINGLE_BGMN_THREADS"] = str(int(cmd["single_bgmn_threads"]))
        elif "DARA_SINGLE_BGMN_THREADS" in os.environ:
            os.environ.pop("DARA_SINGLE_BGMN_THREADS", None)

        sys.stdout.flush()
        sys.stderr.flush()
        os.dup2(log_file.fileno(), 1)
        os.dup2(log_file.fileno(), 2)
        sys.stdout = open(1, "w", encoding="utf-8", errors="replace", closefd=False, buffering=1)  # noqa: SIM115
        sys.stderr = open(2, "w", encoding="utf-8", errors="replace", closefd=False, buffering=1)  # noqa: SIM115
        execute_job(uuid)
        return True, None
    except Exception:  # noqa: BLE001
        return False, traceback.format_exc()
    finally:
        try:
            sys.stdout.flush()
            sys.stderr.flush()
        except Exception:  # noqa: BLE001
            pass
        try:
            sys.stdout.close()
            sys.stderr.close()
        except Exception:  # noqa: BLE001
            pass
        os.dup2(saved_fd1, 1)
        os.dup2(saved_fd2, 2)
        os.close(saved_fd1)
        os.close(saved_fd2)
        sys.stdout = saved_stdout
        sys.stderr = saved_stderr
        log_file.close()
        for key, prev in (
            ("DARA_TASK_OWNER_PID", saved_owner),
            ("DARA_TASK_PROGRESS_DIR", saved_dir),
            ("MP_API_KEY", saved_mp),
            ("DARA_SINGLE_BGMN_THREADS", saved_threads),
        ):
            if prev is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = prev


def main() -> int:
    control_fd = os.dup(1)
    control_out = os.fdopen(control_fd, "w", encoding="utf-8", buffering=1)
    devnull_fd = os.open(os.devnull, os.O_WRONLY)
    saved_fd1 = os.dup(1)
    saved_fd2 = os.dup(2)
    try:
        os.dup2(devnull_fd, 1)
        os.dup2(devnull_fd, 2)
        _preload()
    finally:
        os.dup2(saved_fd1, 1)
        os.dup2(saved_fd2, 2)
        os.close(saved_fd1)
        os.close(saved_fd2)
        os.close(devnull_fd)

    _write_msg(control_out, {"ready": True, "pid": os.getpid()})
    handled = 0
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            cmd = json.loads(line)
        except ValueError as exc:
            _write_msg(control_out, {"done": True, "uuid": None, "ok": False, "error": f"bad command: {exc}"})
            continue
        if cmd.get("shutdown"):
            break
        max_jobs = int(cmd.get("max_jobs") or DEFAULT_MAX_JOBS)
        ok, err = _run_one(cmd)
        handled += 1
        _write_msg(control_out, {"done": True, "uuid": cmd.get("uuid"), "ok": ok, "error": err, "handled": handled})
        if handled >= max_jobs:
            break
    control_out.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
