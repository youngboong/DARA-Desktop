"""Local, per-job progress and completed-candidate checkpoints.

Disabled for ordinary Python use. Only the owning server job process writes;
Ray children must not overwrite the coordinator's progress.
"""
import json
import os
import time
from datetime import datetime, timezone
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

from monty.json import MontyEncoder


def progress_directory():
    value = os.environ.get("DARA_TASK_PROGRESS_DIR")
    if not value or os.environ.get("DARA_TASK_OWNER_PID") != str(os.getpid()):
        return None
    return Path(value)


def _write_progress(stage, completed=None, total=None, *, detail=None, live_fits=None):
    directory = progress_directory()
    if directory is None:
        return
    directory.mkdir(parents=True, exist_ok=True)
    now = datetime.now(timezone.utc).isoformat()
    started = now
    try:
        # Keep the start time while the stage is unchanged (best effort).
        previous = json.loads((directory / "progress.json").read_text(encoding="utf-8"))
        if previous.get("stage") == stage and previous.get("stage_started_at"):
            started = previous["stage_started_at"]
    except (OSError, ValueError, AttributeError):
        pass
    data = {"stage": stage, "completed": completed, "total": total,
            "updated_at": now, "stage_started_at": started}
    if detail is not None:
        data["detail"] = str(detail)
    if live_fits is not None:
        data["live_fits"] = list(live_fits)
    temporary = directory / "progress.tmp"
    # Progress is best effort: on Windows the rename fails while the server is reading
    # progress.json, and that must never fail the analysis itself.
    for attempt in range(5):
        try:
            temporary.write_text(json.dumps(data), encoding="utf-8")
            temporary.replace(directory / "progress.json")
            return
        except OSError:
            time.sleep(0.05 * (attempt + 1))


def report_progress(stage, completed=None, total=None):
    _write_progress(stage, completed, total)


def report_progress_detail(stage, completed=None, total=None, *, detail=None, live_fits=None):
    """Write progress metadata including optional detail text and live candidate fit statuses."""
    _write_progress(stage, completed, total, detail=detail, live_fits=live_fits)


def checkpoint_candidate(index, refinement, working_dir):
    """Publish only finished candidates, using an atomic archive rename."""
    directory = progress_directory()
    if directory is None:
        return
    directory.mkdir(parents=True, exist_ok=True)
    temporary = directory / f"candidate_{index}.tmp"
    with ZipFile(temporary, "w", ZIP_DEFLATED) as archive:
        archive.writestr("refinement.json", json.dumps(refinement, cls=MontyEncoder))
        archive.writestr("README.txt", "Completed refinement checkpoint, not a complete search result. Candidate numbers are execution order, not final Rwp ranking.\n")
        for path in Path(working_dir).iterdir():
            if path.is_file() and not path.is_symlink():
                archive.write(path, path.name)
    temporary.replace(directory / f"candidate_{index}.zip")
