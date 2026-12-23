"""Folder watcher for unattended XRD instrument drop-folder automation (`xrd watch`)."""

from __future__ import annotations

import csv
import fnmatch
import hashlib
import json
import os
import shutil
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from dara.client import SUMMARY_CSV_COLUMNS, SUPPORTED_PATTERN_EXTS, DaraClient, _summary_to_row

_TEMP_SUFFIXES = frozenset({".tmp", ".part", ".partial", ".crdownload"})
_FAILED_STATUSES = frozenset({"FIZZLED", "CANCELLED", "FAILED", "ERROR"})


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _is_inside(path: Path, directory: Path | None) -> bool:
    if directory is None:
        return False
    try:
        path.resolve().relative_to(directory.resolve())
        return True
    except ValueError:
        return False


def _load_state(state_path: Path) -> dict[str, dict[str, Any]]:
    if not state_path.is_file():
        return {}
    try:
        data = json.loads(state_path.read_text(encoding="utf-8"))
        entries = data.get("entries")
        return dict(entries) if isinstance(entries, dict) else {}
    except (OSError, ValueError, TypeError):
        return {}


def _save_state(state_path: Path, entries: dict[str, dict[str, Any]]) -> None:
    state_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = state_path.with_name(f".{state_path.name}.{os.getpid()}.tmp")
    payload = json.dumps({"version": 1, "entries": entries}, indent=2, sort_keys=True) + "\n"
    tmp_path.write_text(payload, encoding="utf-8")
    os.replace(tmp_path, state_path)


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _is_readable_nonempty(path: Path) -> bool:
    try:
        with path.open("rb") as fh:
            return len(fh.read(1)) == 1
    except OSError:
        return False


def _safe_move(src: Path, dest_dir: Path) -> Path:
    dest_dir.mkdir(parents=True, exist_ok=True)
    candidate = dest_dir / src.name
    counter = 1
    while candidate.exists():
        candidate = dest_dir / f"{src.stem}_{counter}{src.suffix}"
        counter += 1
    shutil.move(str(src), str(candidate))
    return candidate


def _append_csv_row(csv_path: Path, summary: dict[str, Any]) -> None:
    csv_path.parent.mkdir(parents=True, exist_ok=True)
    needs_header = not csv_path.exists() or csv_path.stat().st_size == 0
    with csv_path.open("a", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=SUMMARY_CSV_COLUMNS, lineterminator="\n")
        if needs_header:
            writer.writeheader()
        writer.writerow(_summary_to_row(summary))


def _emit_event(event: dict[str, Any], *, quiet: bool) -> None:
    if not quiet:
        print(json.dumps(event), flush=True)


def _discover_files(
    watch_dir: Path,
    *,
    recursive: bool,
    glob_pattern: str | None,
    state_path: Path,
    excluded_dirs: list[Path],
) -> list[tuple[str, Path]]:
    iterator = watch_dir.rglob("*") if recursive else watch_dir.iterdir()
    found: list[tuple[str, Path]] = []
    state_resolved = state_path.resolve()
    use_rel_glob = bool(glob_pattern and ("/" in glob_pattern or "\\" in glob_pattern))
    norm_glob = glob_pattern.replace("\\", "/") if glob_pattern else None

    for path in iterator:
        if not path.is_file():
            continue
        if path.name.startswith("."):
            continue
        if path.suffix.lower() in _TEMP_SUFFIXES:
            continue
        if path.suffix.lower() not in SUPPORTED_PATTERN_EXTS:
            continue
        try:
            resolved = path.resolve()
        except OSError:
            continue
        if resolved == state_resolved:
            continue
        if any(_is_inside(resolved, exc_dir) for exc_dir in excluded_dirs):
            continue
        try:
            rel_posix = resolved.relative_to(watch_dir.resolve()).as_posix()
        except ValueError:
            rel_posix = path.name
        if norm_glob:
            target = rel_posix if use_rel_glob else path.name
            if not fnmatch.fnmatch(target, norm_glob):
                continue
        found.append((rel_posix, path))

    found.sort(key=lambda item: item[0])
    return found


def _result_exit_code(summary: dict[str, Any], *, waited: bool) -> int:
    if not waited:
        return 0
    status = str(summary.get("status") or "").upper()
    if status in _FAILED_STATUSES or summary.get("error"):
        return 1
    if status == "COMPLETED":
        return 2 if bool(summary.get("needs_human_review")) else 0
    return 3


def watch_folder(
    client: DaraClient,
    watch_dir: str | Path,
    *,
    mode: str | None = None,
    recipe: dict[str, Any] | None = None,
    glob_pattern: str | None = None,
    recursive: bool = False,
    settle_seconds: float = 3.0,
    scan_interval: float = 1.0,
    include_existing: bool = False,
    state_file: str | Path | None = None,
    out_dir: str | Path | None = None,
    export_csv: str | Path | None = None,
    archive_dir: str | Path | None = None,
    error_dir: str | Path | None = None,
    once: bool = False,
    per_file_chemistry: bool = False,
    escalate_to_rietveld: bool | None = None,
    follow_escalation: bool = False,
    external_id_prefix: str | None = None,
    wait: bool = True,
    poll_interval: float | None = None,
    max_wait: float | None = None,
    quiet: bool = False,
    **submit_kwargs: Any,
) -> int:
    """Watch ``watch_dir`` for stable XRD pattern files and submit them to DARA."""
    root = Path(watch_dir)
    if not root.is_dir():
        raise FileNotFoundError(f"Watch directory not found: {root}")

    state_path = Path(state_file) if state_file is not None else root / ".xrd-watch-state.json"
    out_path = Path(out_dir) if out_dir is not None else None
    csv_path = Path(export_csv) if export_csv is not None else None
    archive_path = Path(archive_dir) if archive_dir is not None else None
    error_path = Path(error_dir) if error_dir is not None else None
    excluded_dirs = [d for d in (out_path, archive_path, error_path) if d is not None]

    state_existed = state_path.is_file()
    entries = _load_state(state_path)
    eff_mode = mode or (recipe or {}).get("mode") or "elemental"
    seen: dict[str, tuple[int, int, float]] = {}

    if not include_existing and not state_existed:
        baseline_added = False
        for rel, path in _discover_files(
            root,
            recursive=recursive,
            glob_pattern=glob_pattern,
            state_path=state_path,
            excluded_dirs=excluded_dirs,
        ):
            if rel in entries:
                continue
            try:
                st = path.stat()
            except OSError:
                continue
            entries[rel] = {
                "size": st.st_size,
                "mtime_ns": st.st_mtime_ns,
                "status": "baseline",
                "processed_at": _utc_now_iso(),
            }
            baseline_added = True
        if baseline_added:
            _save_state(state_path, entries)

    exit_codes: list[int] = []

    def _scan_once(now: float) -> list[tuple[str, Path, int, int]]:
        ready: list[tuple[str, Path, int, int]] = []
        current = _discover_files(
            root,
            recursive=recursive,
            glob_pattern=glob_pattern,
            state_path=state_path,
            excluded_dirs=excluded_dirs,
        )
        live_rels = {rel for rel, _ in current}
        for stale_rel in list(seen.keys()):
            if stale_rel not in live_rels:
                seen.pop(stale_rel, None)

        for rel, path in current:
            try:
                st = path.stat()
            except OSError:
                continue
            prev = entries.get(rel)
            if prev and prev.get("size") == st.st_size and prev.get("mtime_ns") == st.st_mtime_ns:
                continue
            if st.st_size <= 0:
                seen[rel] = (st.st_size, st.st_mtime_ns, now)
                continue
            marker = seen.get(rel)
            if marker is None or marker[0] != st.st_size or marker[1] != st.st_mtime_ns:
                seen[rel] = (st.st_size, st.st_mtime_ns, now)
                first_seen = now
            else:
                first_seen = marker[2]
            if (now - first_seen) >= settle_seconds and _is_readable_nonempty(path):
                ready.append((rel, path, st.st_size, st.st_mtime_ns))
        return ready

    def _process_file(rel: str, path: Path, size: int, mtime_ns: int) -> None:
        digest = _sha256_file(path)
        idempotency_key = f"watch:{rel}:{digest[:16]}"
        external_id = f"{external_id_prefix}:{path.stem}" if external_id_prefix else path.stem

        per_recipe = dict(recipe) if recipe else {}
        if per_file_chemistry:
            from dara.filename_chemistry import suggest_filename_chemistry

            chem = suggest_filename_chemistry(path.name)
            if chem.get("elements"):
                per_recipe["elements"] = list(chem["elements"])
                per_recipe["precursors"] = list(chem.get("formulas") or [])

        call_kwargs = {k: v for k, v in submit_kwargs.items() if v is not None}
        if poll_interval is not None:
            call_kwargs["poll_interval"] = poll_interval
        if max_wait is not None:
            call_kwargs["max_wait"] = max_wait

        try:
            if eff_mode == "identification":
                ident_kwargs = {
                    k: v
                    for k, v in call_kwargs.items()
                    if k not in {
                        "additional_cifs",
                        "internal_standard",
                        "temperature",
                        "atmosphere",
                        "candidate_prefilter",
                        "screening_timeout_s",
                    }
                }
                if escalate_to_rietveld is not None:
                    ident_kwargs["escalate_to_rietveld"] = escalate_to_rietveld
                summary = client.identify(
                    path,
                    recipe=per_recipe or None,
                    external_id=external_id,
                    idempotency_key=idempotency_key,
                    wait=wait,
                    follow_escalation=follow_escalation,
                    **ident_kwargs,
                )
            else:
                summary = client.submit(
                    path,
                    mode=eff_mode,
                    recipe=per_recipe or None,
                    external_id=external_id,
                    idempotency_key=idempotency_key,
                    wait=wait,
                    **call_kwargs,
                )
            code = _result_exit_code(summary, waited=wait)
            exit_codes.append(code)
            task_id = summary.get("task_id") or summary.get("wf_id")
            status = str(summary.get("status") or ("QUEUED" if not wait else "UNKNOWN"))

            if out_path is not None:
                out_path.mkdir(parents=True, exist_ok=True)
                (out_path / f"{path.stem}.summary.json").write_text(
                    json.dumps(summary, indent=2) + "\n",
                    encoding="utf-8",
                )
            if csv_path is not None:
                _append_csv_row(csv_path, summary)

            moved_to: str | None = None
            if code == 1 and error_path is not None:
                moved_to = str(_safe_move(path, error_path))
            elif code != 1 and archive_path is not None:
                moved_to = str(_safe_move(path, archive_path))

            entries[rel] = {
                "size": size,
                "mtime_ns": mtime_ns,
                "sha256": digest,
                "task_id": task_id,
                "status": status,
                "exit_code": code,
                "processed_at": _utc_now_iso(),
            }
            _save_state(state_path, entries)
            seen.pop(rel, None)
            event: dict[str, Any] = {
                "event": "processed",
                "file": rel,
                "task_id": task_id,
                "status": status,
                "verdict": summary.get("verdict"),
                "needs_human_review": summary.get("needs_human_review"),
                "exit_code": code,
            }
            if moved_to:
                event["moved_to"] = moved_to
            _emit_event(event, quiet=quiet)
        except Exception as exc:
            exit_codes.append(1)
            moved_to = str(_safe_move(path, error_path)) if error_path is not None and path.exists() else None
            entries[rel] = {
                "size": size,
                "mtime_ns": mtime_ns,
                "sha256": digest,
                "status": "error",
                "error": str(exc),
                "processed_at": _utc_now_iso(),
            }
            _save_state(state_path, entries)
            seen.pop(rel, None)
            event = {"event": "error", "file": rel, "error": str(exc)}
            if moved_to:
                event["moved_to"] = moved_to
            _emit_event(event, quiet=quiet)

    if once:
        _scan_once(time.monotonic())
        if seen and settle_seconds > 0:
            time.sleep(settle_seconds)
        for rel, path, size, mtime_ns in _scan_once(time.monotonic()):
            _process_file(rel, path, size, mtime_ns)
        if 1 in exit_codes:
            return 1
        if 3 in exit_codes:
            return 3
        if 2 in exit_codes:
            return 2
        return 0

    try:
        while True:
            for rel, path, size, mtime_ns in _scan_once(time.monotonic()):
                _process_file(rel, path, size, mtime_ns)
            time.sleep(max(0.1, scan_interval))
    except KeyboardInterrupt:
        _emit_event({"event": "stopped"}, quiet=quiet)
        return 0
