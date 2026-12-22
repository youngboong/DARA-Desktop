"""DARA command-line interface (`xrd` / `dara`)."""

from __future__ import annotations

import argparse
import difflib
import json
import os
import sys
from pathlib import Path
from typing import Any

import requests
from pydantic import BaseModel
from pydantic_settings import CliApp, CliSubCommand

from dara.client import RECIPE_ALLOWED_KEYS, DaraClient, _validate_recipe, is_loopback_url, load_recipe
from dara.server.setting import DaraServerSettings


class Server(DaraServerSettings):
    """Run the DARA server in a Web UI."""

    def cli_cmd(self) -> None:
        from dara.server.app import launch_app

        launch_app()


class DaraCli(BaseModel):
    server: CliSubCommand[Server]

    def cli_cmd(self) -> None:
        CliApp.run_subcommand(self)


DEFAULT_CLI_SERVER_URL = "http://127.0.0.1:8898"
FAILED_STATUSES = frozenset({"FIZZLED", "CANCELLED", "FAILED", "ERROR"})
IN_PROGRESS_STATUSES = frozenset({"READY", "QUEUED", "RUNNING", "CANCELLING"})

_CONFIG_KEY_ALIASES: dict[str, str] = {
    "profile": "instrument_profile",
    "instrument-profile": "instrument_profile",
    "server": "server_url",
    "server-url": "server_url",
    "must": "must_elements",
    "must-elements": "must_elements",
    "excluded": "excluded_ranges",
    "excluded-ranges": "excluded_ranges",
    "target": "target_phase",
    "target-phase": "target_phase",
    "purity": "target_purity_pct",
    "target-purity-pct": "target_purity_pct",
    "auto-adopt": "auto_adopt_high",
    "auto-adopt-high": "auto_adopt_high",
    "escalate": "escalate_to_rietveld",
    "escalate-to-rietveld": "escalate_to_rietveld",
    "sequential-fallback": "sequential_fallback",
    "cod": "use_cod",
    "use-cod": "use_cod",
    "mp": "use_mp",
    "cod-only": "use_mp",
    "use-mp": "use_mp",
    "mp-e-hull": "mp_e_hull_cutoff",
    "mp-e-hull-cutoff": "mp_e_hull_cutoff",
    "max-mp": "max_mp_structures",
    "max-mp-structures": "max_mp_structures",
    "prefilter": "candidate_prefilter",
    "no-prefilter": "candidate_prefilter",
    "candidate-prefilter": "candidate_prefilter",
    "screening-timeout": "screening_timeout_s",
    "screening-timeout-s": "screening_timeout_s",
    "two-theta-min": "two_theta_min",
    "two-theta-max": "two_theta_max",
}


def cli_config_path() -> Path:
    """Return the path to the persistent CLI defaults JSON file."""
    override = (os.environ.get("DARA_CLI_CONFIG") or "").strip()
    if override:
        return Path(override).expanduser()
    return Path.home() / ".dara" / "cli-defaults.json"


def load_cli_defaults(path: Path | None = None) -> dict[str, Any]:
    """Load and validate persistent CLI defaults, returning {} if not created yet."""
    cfg_path = path if path is not None else cli_config_path()
    if not cfg_path.is_file():
        return {}
    data = json.loads(cfg_path.read_text(encoding="utf-8"))
    return _validate_recipe(data, source=str(cfg_path))


def save_cli_defaults(data: dict[str, Any], path: Path | None = None) -> Path:
    """Validate and atomically write persistent CLI defaults."""
    validated = _validate_recipe(data, source="cli defaults")
    cfg_path = path if path is not None else cli_config_path()
    cfg_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = cfg_path.with_name(f".{cfg_path.name}.{os.getpid()}.tmp")
    tmp_path.write_text(json.dumps(validated, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp_path, cfg_path)
    return cfg_path


def _normalize_config_key(raw: str) -> str:
    cleaned = raw.strip().lstrip("-").lower()
    canonical = _CONFIG_KEY_ALIASES.get(cleaned, cleaned.replace("-", "_"))
    if canonical not in RECIPE_ALLOWED_KEYS:
        valid = ", ".join(sorted(RECIPE_ALLOWED_KEYS))
        raise ValueError(f"Unknown config key '{raw}'. Valid keys: {valid}.")
    return canonical


def _validate_profile_name(profile: str, server_url: str, *, force: bool) -> None:
    if force or not is_loopback_url(server_url):
        return
    try:
        from dara.instrument_profiles import builtin_instrument_profiles, registered_profiles

        known = builtin_instrument_profiles() + list(registered_profiles())
    except Exception:
        return
    if not known or profile in known:
        return
    matches = difflib.get_close_matches(profile, known, n=3, cutoff=0.4)
    hint = f" Did you mean: {', '.join(matches)}?" if matches else ""
    raise ValueError(
        f"Unknown instrument profile '{profile}'.{hint} "
        f"Run '{_cli_prog()} profiles' to list available profiles or pass --force."
    )


def _cli_prog() -> str:
    stem = Path(sys.argv[0]).stem.lower() if sys.argv else ""
    return stem if stem in {"xrd", "dara"} else "xrd"


def _parse_csv_list(raw: str | None) -> list[str] | None:
    if raw is None:
        return None
    return [item.strip() for item in raw.split(",") if item.strip()]


def _parse_excluded_ranges(raw: str | None) -> list[list[float]] | None:
    if raw is None:
        return None
    text = raw.strip()
    if not text:
        return []
    ranges: list[list[float]] = []
    for chunk in text.split(","):
        part = chunk.strip()
        if not part:
            continue
        if "-" not in part:
            raise ValueError(f"Invalid excluded range '{part}': expected 'min-max' (e.g. '28-29.5,43-45').")
        lo_str, hi_str = part.split("-", 1)
        lo, hi = float(lo_str.strip()), float(hi_str.strip())
        if lo >= hi:
            raise ValueError(f"Invalid excluded range '{part}': lower bound must be less than upper bound.")
        ranges.append([lo, hi])
    return ranges


def _parse_internal_standard(raw: str | None) -> dict[str, Any] | None:
    if raw is None:
        return None
    text = raw.strip()
    if not text:
        return None
    if ":" not in text:
        raise ValueError(f"Invalid internal standard '{text}': expected 'Formula:wt%' (e.g. 'Al2O3:10').")
    formula, wt_str = text.rsplit(":", 1)
    formula = formula.strip()
    weight = float(wt_str.strip())
    if not formula or not (0.0 < weight < 100.0):
        raise ValueError(f"Invalid internal standard '{text}': formula required and wt% must be between 0 and 100.")
    return {"formula": formula, "wt_percent": weight}


def _single_exit_code(item: dict[str, Any]) -> int:
    status = str(item.get("status") or "").upper()
    if status in FAILED_STATUSES:
        return 1
    if status in IN_PROGRESS_STATUSES:
        return 3
    if status == "COMPLETED":
        return 2 if bool(item.get("needs_human_review")) else 0
    if item.get("error"):
        return 1
    return 0


def _exit_code_for_result(result: dict[str, Any] | list[dict[str, Any]], *, waited: bool) -> int:
    if not waited:
        return 0
    if isinstance(result, list):
        if not result:
            return 1
        codes = [_single_exit_code(item) for item in result]
        if 1 in codes:
            return 1
        if 3 in codes:
            return 3
        if 2 in codes:
            return 2
        return 0
    return _single_exit_code(result)


def _emit_output(result: Any, *, out: str | None, quiet: bool) -> None:
    rendered = json.dumps(result, indent=2)
    if out:
        out_path = Path(out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(rendered + "\n", encoding="utf-8")
    if not quiet:
        print(rendered)


def _add_common_flags(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--server", default=None, help="DARA server URL (default: $DARA_SERVER_URL or http://127.0.0.1:8898).")
    parser.add_argument("--token", default=None, help="API token for remote LAN servers (default: $DARA_API_TOKEN).")
    parser.add_argument("--timeout", type=float, default=None, help="HTTP request timeout in seconds (default: 60).")
    parser.add_argument("--out", default=None, help="Write JSON output to this file path.")
    parser.add_argument("-q", "--quiet", action="store_true", help="Suppress JSON output on stdout.")


def _add_analysis_flags(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--elements", default=None, help="Comma-separated elements (e.g. Bi,O,V).")
    parser.add_argument("--must", dest="must_elements", default=None, help="Comma-separated required elements (e.g. O).")
    parser.add_argument("--precursors", default=None, help="Comma-separated precursor formulas (e.g. Bi2O3,V2O5).")
    parser.add_argument("--recipe", default=None, help="Path to YAML or JSON recipe file.")
    parser.add_argument("--target", dest="target_phase", default=None, help="Target phase formula.")
    parser.add_argument("--purity", dest="target_purity_pct", type=float, default=None, help="Target purity threshold (wt%%).")
    parser.add_argument("--auto-adopt", dest="auto_adopt_high", action="store_true", default=None, help="Auto-adopt high-confidence results.")
    parser.add_argument("--no-auto-adopt", dest="auto_adopt_high", action="store_false", default=None, help="Disable auto-adopt (overrides saved defaults/recipe).")
    parser.add_argument("--user", default=None, help="Submitting user name (default: recipe user or 'cli').")
    parser.add_argument("--profile", dest="instrument_profile", default=None, help="Instrument profile name.")
    parser.add_argument("--wavelength", default=None, help="X-ray wavelength (Cu, Co, Cr, Fe, Mo, or numeric nm).")
    parser.add_argument("--confirm-wavelength", action="store_true", default=False, help="Proceed even if pattern wavelength differs.")
    parser.add_argument("--mp", dest="use_mp", action="store_true", default=None, help="Enable Materials Project lookup (overrides saved defaults/recipe).")
    parser.add_argument("--no-mp", "--cod-only", dest="use_mp", action="store_false", default=None, help="Disable Materials Project lookup (use COD only).")
    parser.add_argument("--cod", dest="use_cod", action="store_true", default=None, help="Enable COD lookup (overrides saved defaults/recipe).")
    parser.add_argument("--no-cod", dest="use_cod", action="store_false", default=None, help="Disable COD lookup.")
    parser.add_argument("--prefilter", dest="candidate_prefilter", action="store_true", default=None, help="Enable candidate pre-filtering before BGMN screening (default: on).")
    parser.add_argument("--no-prefilter", dest="candidate_prefilter", action="store_false", default=None, help="Disable candidate pre-filtering (screen every candidate).")
    parser.add_argument("--screening-timeout", dest="screening_timeout_s", type=float, default=None, help="Per-candidate screening timeout in seconds (default: 300).")
    parser.add_argument("--excluded", default=None, help="Excluded 2-theta ranges (e.g. '28-29.5,43-45').")
    parser.add_argument("--no-defaults", action="store_true", default=False, help="Ignore saved defaults from 'xrd config' for this run.")
    parser.add_argument("--max-wait", type=float, default=None, help="Maximum polling wait time in seconds.")
    parser.add_argument("--poll-interval", type=float, default=None, help="Polling interval in seconds.")
    parser.add_argument("--no-wait", action="store_true", default=False, help="Submit and return immediately without polling.")


def _build_parser(prog: str | None = None) -> argparse.ArgumentParser:
    prog = prog or _cli_prog()
    parser = argparse.ArgumentParser(
        prog=prog,
        description="DARA command-line interface for server launch and headless XRD automation.",
    )
    sub = parser.add_subparsers(dest="command")

    sub.add_parser("server", help=f"Run the DARA web server (run '{prog} server --help' for server options).")
    sub.add_parser("library", help=f"Manage the offline structure library (run '{prog} library --help').")

    p_health = sub.add_parser("health", help="Check DARA server readiness (GET /api/health).")
    _add_common_flags(p_health)

    p_inspect = sub.add_parser("inspect", help="Validate a pattern file and read metadata/profile suggestion.")
    p_inspect.add_argument("pattern", help="Path to XRD pattern file.")
    _add_common_flags(p_inspect)

    p_profiles = sub.add_parser("profiles", help="List available instrument profiles.")
    _add_common_flags(p_profiles)

    p_cancel = sub.add_parser("cancel", help="Cancel a queued or running task.")
    p_cancel.add_argument("task_id", type=int, help="Numeric DARA task ID.")
    _add_common_flags(p_cancel)

    p_config = sub.add_parser("config", help="View or save default CLI options (instrument profile, wavelength, etc.).")
    p_config.add_argument("--out", default=None, help="Write JSON output to this file path.")
    p_config.add_argument("-q", "--quiet", action="store_true", help="Suppress JSON output on stdout.")
    config_sub = p_config.add_subparsers(dest="config_action")

    p_cfg_show = config_sub.add_parser("show", help="Show saved CLI defaults and config file path.")
    p_cfg_show.add_argument("--out", default=None, help="Write JSON output to this file path.")
    p_cfg_show.add_argument("-q", "--quiet", action="store_true", help="Suppress JSON output on stdout.")

    p_cfg_set = config_sub.add_parser("set", help="Save default CLI options to ~/.dara/cli-defaults.json.")
    p_cfg_set.add_argument("--from-recipe", default=None, help="Import defaults from a YAML or JSON recipe file.")
    p_cfg_set.add_argument("--server", dest="server_url", default=None, help="Default DARA server URL.")
    p_cfg_set.add_argument("--user", default=None, help="Default submitting user name.")
    p_cfg_set.add_argument("--mode", choices=["identification", "elemental", "reaction", "known_mixture"], default=None, help="Default analysis mode.")
    p_cfg_set.add_argument("--profile", dest="instrument_profile", default=None, help="Default instrument profile name.")
    p_cfg_set.add_argument("--wavelength", default=None, help="Default X-ray wavelength (Cu, Co, Cr, Fe, Mo, or numeric nm).")
    p_cfg_set.add_argument("--elements", default=None, help="Default comma-separated elements.")
    p_cfg_set.add_argument("--must", dest="must_elements", default=None, help="Default comma-separated required elements.")
    p_cfg_set.add_argument("--precursors", default=None, help="Default comma-separated precursor formulas.")
    p_cfg_set.add_argument("--two-theta-min", type=float, default=None, help="Default minimum 2-theta angle.")
    p_cfg_set.add_argument("--two-theta-max", type=float, default=None, help="Default maximum 2-theta angle.")
    p_cfg_set.add_argument("--excluded", default=None, help="Default excluded 2-theta ranges (e.g. '28-29.5,43-45').")
    p_cfg_set.add_argument("--target", dest="target_phase", default=None, help="Default target phase formula.")
    p_cfg_set.add_argument("--purity", dest="target_purity_pct", type=float, default=None, help="Default target purity threshold (wt%%).")
    p_cfg_set.add_argument("--auto-adopt", dest="auto_adopt_high", action="store_true", default=None, help="Default to auto-adopt high-confidence results.")
    p_cfg_set.add_argument("--no-auto-adopt", dest="auto_adopt_high", action="store_false", default=None, help="Default to disable auto-adopt.")
    p_cfg_set.add_argument("--escalate", dest="escalate_to_rietveld", action="store_true", default=None, help="Default to escalate identification to Rietveld.")
    p_cfg_set.add_argument("--no-escalate", dest="escalate_to_rietveld", action="store_false", default=None, help="Default to disable escalation.")
    p_cfg_set.add_argument("--sequential", dest="sequential", action="store_true", default=None, help="Default to sequential series refinement.")
    p_cfg_set.add_argument("--no-sequential", dest="sequential", action="store_false", default=None, help="Default to disable sequential series mode.")
    p_cfg_set.add_argument("--sequential-fallback", dest="sequential_fallback", action="store_true", default=None, help="Default to enable sequential fallback.")
    p_cfg_set.add_argument("--no-sequential-fallback", dest="sequential_fallback", action="store_false", default=None, help="Default to disable sequential fallback.")
    p_cfg_set.add_argument("--cod", dest="use_cod", action="store_true", default=None, help="Default to enable COD lookup.")
    p_cfg_set.add_argument("--no-cod", dest="use_cod", action="store_false", default=None, help="Default to disable COD lookup.")
    p_cfg_set.add_argument("--mp", dest="use_mp", action="store_true", default=None, help="Default to enable Materials Project lookup.")
    p_cfg_set.add_argument("--no-mp", "--cod-only", dest="use_mp", action="store_false", default=None, help="Default to disable Materials Project lookup (COD only).")
    p_cfg_set.add_argument("--mp-e-hull", dest="mp_e_hull_cutoff", type=float, default=None, help="Default MP energy above hull cutoff (eV/atom).")
    p_cfg_set.add_argument("--max-mp", dest="max_mp_structures", type=int, default=None, help="Default max MP structures.")
    p_cfg_set.add_argument("--prefilter", dest="candidate_prefilter", action="store_true", default=None, help="Default to enable candidate pre-filtering before screening.")
    p_cfg_set.add_argument("--no-prefilter", dest="candidate_prefilter", action="store_false", default=None, help="Default to disable candidate pre-filtering.")
    p_cfg_set.add_argument("--screening-timeout", dest="screening_timeout_s", type=float, default=None, help="Default per-candidate screening timeout in seconds.")
    p_cfg_set.add_argument("--temperature", type=float, default=None, help="Default reaction temperature (C).")
    p_cfg_set.add_argument("--atmosphere", default=None, help="Default reaction atmosphere.")
    p_cfg_set.add_argument("--force", action="store_true", default=False, help="Save instrument profile without checking local profile list.")
    p_cfg_set.add_argument("--out", default=None, help="Write JSON output to this file path.")
    p_cfg_set.add_argument("-q", "--quiet", action="store_true", help="Suppress JSON output on stdout.")

    p_cfg_unset = config_sub.add_parser("unset", help="Remove one or more saved default keys.")
    p_cfg_unset.add_argument("keys", nargs="+", help="Config keys or CLI aliases to remove (e.g. profile cod-only).")
    p_cfg_unset.add_argument("--out", default=None, help="Write JSON output to this file path.")
    p_cfg_unset.add_argument("-q", "--quiet", action="store_true", help="Suppress JSON output on stdout.")

    p_cfg_reset = config_sub.add_parser("reset", help="Delete the saved CLI defaults file.")
    p_cfg_reset.add_argument("--out", default=None, help="Write JSON output to this file path.")
    p_cfg_reset.add_argument("-q", "--quiet", action="store_true", help="Suppress JSON output on stdout.")

    p_ident = sub.add_parser("identify", help="Submit an automatic phase identification task.")
    p_ident.add_argument("pattern", help="Path to XRD pattern file.")
    _add_analysis_flags(p_ident)
    p_ident.add_argument("--escalate", dest="escalate_to_rietveld", action="store_true", default=None, help="Escalate to Rietveld refinement when needed.")
    p_ident.add_argument("--no-escalate", dest="escalate_to_rietveld", action="store_false", default=None, help="Disable escalation to Rietveld (overrides saved defaults/recipe).")
    p_ident.add_argument("--follow-escalation", action="store_true", default=False, help="Wait for escalated Rietveld task when waiting.")
    p_ident.add_argument("--external-id", default=None, help="External correlation ID.")
    p_ident.add_argument("--idempotency-key", default=None, help="Idempotency key to avoid duplicate submissions.")
    p_ident.add_argument("--sample", default=None, help="Sample label.")
    p_ident.add_argument("--two-theta-min", type=float, default=None, help="Minimum 2-theta angle.")
    p_ident.add_argument("--two-theta-max", type=float, default=None, help="Maximum 2-theta angle.")
    _add_common_flags(p_ident)

    p_run = sub.add_parser("run", help="Submit a Rietveld refinement task.")
    p_run.add_argument("pattern", help="Path to XRD pattern file.")
    p_run.add_argument("--mode", choices=["elemental", "reaction", "known_mixture"], default=None, help="Analysis mode.")
    _add_analysis_flags(p_run)
    p_run.add_argument("--cif", dest="additional_cifs", action="append", default=None, help="Additional reference CIF file (repeatable).")
    p_run.add_argument("--internal-standard", default=None, help="Internal standard as 'Formula:wt%%' (e.g. 'Al2O3:10').")
    p_run.add_argument("--temperature", type=float, default=None, help="Reaction temperature (C).")
    p_run.add_argument("--atmosphere", default=None, help="Reaction atmosphere (e.g. air, Ar, N2).")
    p_run.add_argument("--external-id", default=None, help="External correlation ID.")
    p_run.add_argument("--idempotency-key", default=None, help="Idempotency key to avoid duplicate submissions.")
    p_run.add_argument("--sample", default=None, help="Sample label.")
    p_run.add_argument("--two-theta-min", type=float, default=None, help="Minimum 2-theta angle.")
    p_run.add_argument("--two-theta-max", type=float, default=None, help="Maximum 2-theta angle.")
    _add_common_flags(p_run)

    p_batch = sub.add_parser("batch", help="Submit a batch or sequential series of XRD patterns.")
    p_batch.add_argument("patterns", nargs="+", help="Pattern file paths, directories, or glob patterns.")
    p_batch.add_argument("--mode", choices=["identification", "elemental", "reaction", "known_mixture"], default=None, help="Analysis mode.")
    _add_analysis_flags(p_batch)
    p_batch.add_argument("--escalate", dest="escalate_to_rietveld", action="store_true", default=None, help="Escalate identification tasks to Rietveld.")
    p_batch.add_argument("--no-escalate", dest="escalate_to_rietveld", action="store_false", default=None, help="Disable escalation to Rietveld (overrides saved defaults/recipe).")
    p_batch.add_argument("--follow-escalation", action="store_true", default=False, help="Wait for escalated Rietveld tasks.")
    p_batch.add_argument("--sequential", action="store_true", default=None, help="Run as a sequential Rietveld series.")
    p_batch.add_argument("--no-sequential-fallback", dest="sequential_fallback", action="store_false", default=None, help="Disable fallback to full search during sequential series.")
    p_batch.add_argument("--series-name", default=None, help="Name for a sequential series.")
    p_batch.add_argument("--per-file-chemistry", action="store_true", default=False, help="Infer elements/formulas from each filename.")
    p_batch.add_argument("--external-id", default=None, help="External correlation ID.")
    p_batch.add_argument("--idempotency-key", default=None, help="Base idempotency key (per-file suffix added for multi-file batches).")
    p_batch.add_argument("--two-theta-min", type=float, default=None, help="Minimum 2-theta angle.")
    p_batch.add_argument("--two-theta-max", type=float, default=None, help="Maximum 2-theta angle.")
    p_batch.add_argument("--temperature", type=float, default=None, help="Reaction temperature (C).")
    p_batch.add_argument("--atmosphere", default=None, help="Reaction atmosphere.")
    p_batch.add_argument("--export", dest="export_csv", default=None, help="Export flat CSV summary to this path.")
    p_batch.add_argument("--out-dir", default=None, help="Write per-pattern <stem>.summary.json files to this directory.")
    _add_common_flags(p_batch)

    p_watch = sub.add_parser("watch", help="Watch a drop folder and submit stable XRD files automatically.")
    p_watch.add_argument("directory", help="Directory to watch for XRD pattern files.")
    p_watch.add_argument("--mode", choices=["identification", "elemental", "reaction", "known_mixture"], default=None, help="Analysis mode (default: recipe mode or 'elemental').")
    _add_analysis_flags(p_watch)
    p_watch.add_argument("--glob", dest="glob_pattern", default=None, help="Optional filename glob filter (e.g. '*.xrdml').")
    p_watch.add_argument("--recursive", action="store_true", default=False, help="Scan subdirectories recursively.")
    p_watch.add_argument("--settle", dest="settle_seconds", type=float, default=3.0, help="Seconds file size/mtime must stay unchanged before submitting.")
    p_watch.add_argument("--scan-interval", type=float, default=1.0, help="Polling interval between folder scans in seconds.")
    p_watch.add_argument("--include-existing", action="store_true", default=False, help="Submit files already present at startup.")
    p_watch.add_argument("--state-file", default=None, help="State JSON path (default: <directory>/.xrd-watch-state.json).")
    p_watch.add_argument("--out-dir", default=None, help="Write per-pattern <stem>.summary.json files here.")
    p_watch.add_argument("--export", dest="export_csv", default=None, help="Append summary rows to this CSV file.")
    p_watch.add_argument("--archive-dir", default=None, help="Move processed files into this folder.")
    p_watch.add_argument("--error-dir", default=None, help="Move failed/errored files into this folder.")
    p_watch.add_argument("--once", action="store_true", default=False, help="Process currently ready files once and exit.")
    p_watch.add_argument("--per-file-chemistry", action="store_true", default=False, help="Infer elements/formulas from each filename.")
    p_watch.add_argument("--escalate", dest="escalate_to_rietveld", action="store_true", default=None, help="Escalate identification tasks to Rietveld.")
    p_watch.add_argument("--no-escalate", dest="escalate_to_rietveld", action="store_false", default=None, help="Disable escalation to Rietveld (overrides saved defaults/recipe).")
    p_watch.add_argument("--follow-escalation", action="store_true", default=False, help="Wait for escalated Rietveld tasks.")
    p_watch.add_argument("--external-id", default=None, help="Prefix for generated external IDs.")
    p_watch.add_argument("--two-theta-min", type=float, default=None, help="Minimum 2-theta angle.")
    p_watch.add_argument("--two-theta-max", type=float, default=None, help="Maximum 2-theta angle.")
    p_watch.add_argument("--cif", dest="additional_cifs", action="append", default=None, help="Additional reference CIF file (repeatable).")
    p_watch.add_argument("--internal-standard", default=None, help="Internal standard as 'Formula:wt%%' (e.g. 'Al2O3:10').")
    p_watch.add_argument("--temperature", type=float, default=None, help="Reaction temperature (C).")
    p_watch.add_argument("--atmosphere", default=None, help="Reaction atmosphere.")
    _add_common_flags(p_watch)

    p_status = sub.add_parser("status", help="Inspect or wait on an existing task.")
    p_status.add_argument("task_id", nargs="?", type=int, default=None, help="Numeric DARA task ID.")
    p_status.add_argument("--external-id", default=None, help="Look up task(s) by external ID.")
    p_status.add_argument("--wait", action="store_true", default=False, help="Poll until task finishes.")
    p_status.add_argument("--follow-escalation", action="store_true", default=False, help="Follow Rietveld escalation when waiting.")
    p_status.add_argument("--max-wait", type=float, default=None, help="Maximum polling wait time in seconds.")
    p_status.add_argument("--poll-interval", type=float, default=None, help="Polling interval in seconds.")
    _add_common_flags(p_status)

    return parser


def _resolve_server_url(
    server_url: str | None,
    recipe_data: dict[str, Any] | None = None,
    saved_defaults: dict[str, Any] | None = None,
) -> str:
    return (
        server_url
        if server_url is not None
        else (recipe_data or {}).get("server_url")
        or os.environ.get("DARA_SERVER_URL")
        or (saved_defaults or {}).get("server_url")
        or DEFAULT_CLI_SERVER_URL
    )


def _make_client(
    server_url: str | None,
    recipe_data: dict[str, Any] | None = None,
    *,
    saved_defaults: dict[str, Any] | None = None,
    timeout: float | None = None,
    api_token: str | None = None,
) -> DaraClient:
    effective_url = _resolve_server_url(server_url, recipe_data, saved_defaults)
    client_kwargs: dict[str, Any] = {}
    if timeout is not None:
        client_kwargs["timeout"] = timeout
    if api_token is not None:
        client_kwargs["api_token"] = api_token
    return DaraClient(base_url=effective_url, **client_kwargs)


def _optional_kwargs(mapping: dict[str, Any]) -> dict[str, Any]:
    return {key: value for key, value in mapping.items() if value is not None}


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint for `xrd` / `dara`."""
    args_list = list(sys.argv[1:] if argv is None else argv)

    if args_list and args_list[0] == "server":
        CliApp.run(Server, cli_args=args_list[1:])
        return 0

    if args_list and args_list[0] == "library":
        from dara.structure_library import main as library_main

        return library_main(args_list[1:], prog=f"{_cli_prog()} library")

    parser = _build_parser(prog=_cli_prog())
    args = parser.parse_args(args_list)

    if args.command is None:
        parser.print_help()
        return 0

    effective_url = DEFAULT_CLI_SERVER_URL
    try:
        if args.command == "config":
            cfg_path = cli_config_path()
            action = args.config_action or "show"
            if action == "show":
                result = {"path": str(cfg_path), "defaults": load_cli_defaults(cfg_path)}
                _emit_output(result, out=args.out, quiet=args.quiet)
                return 0
            if action == "reset":
                if cfg_path.exists():
                    cfg_path.unlink()
                result = {"path": str(cfg_path), "defaults": {}}
                _emit_output(result, out=args.out, quiet=args.quiet)
                return 0
            if action == "unset":
                current = load_cli_defaults(cfg_path)
                removed: list[str] = []
                for raw_key in args.keys:
                    key = _normalize_config_key(raw_key)
                    if key in current:
                        current.pop(key)
                        removed.append(key)
                save_cli_defaults(current, cfg_path)
                result = {"path": str(cfg_path), "removed": removed, "defaults": current}
                _emit_output(result, out=args.out, quiet=args.quiet)
                return 0
            if action == "set":
                current = load_cli_defaults(cfg_path)
                imported = load_recipe(args.from_recipe) if args.from_recipe else {}
                updates = _optional_kwargs(
                    {
                        "server_url": args.server_url,
                        "user": args.user,
                        "mode": args.mode,
                        "instrument_profile": args.instrument_profile,
                        "wavelength": args.wavelength,
                        "elements": _parse_csv_list(args.elements),
                        "must_elements": _parse_csv_list(args.must_elements),
                        "precursors": _parse_csv_list(args.precursors),
                        "two_theta_min": args.two_theta_min,
                        "two_theta_max": args.two_theta_max,
                        "excluded_ranges": _parse_excluded_ranges(args.excluded),
                        "target_phase": args.target_phase,
                        "target_purity_pct": args.target_purity_pct,
                        "auto_adopt_high": args.auto_adopt_high,
                        "escalate_to_rietveld": args.escalate_to_rietveld,
                        "sequential": args.sequential,
                        "sequential_fallback": args.sequential_fallback,
                        "use_cod": args.use_cod,
                        "use_mp": args.use_mp,
                        "mp_e_hull_cutoff": args.mp_e_hull_cutoff,
                        "max_mp_structures": args.max_mp_structures,
                        "candidate_prefilter": args.candidate_prefilter,
                        "screening_timeout_s": args.screening_timeout_s,
                        "temperature": args.temperature,
                        "atmosphere": args.atmosphere,
                    }
                )
                if not imported and not updates:
                    raise ValueError(f"Specify at least one option to save (run '{_cli_prog()} config set --help').")
                merged = {**current, **imported, **updates}
                profile_to_check = updates.get("instrument_profile") or imported.get("instrument_profile")
                if profile_to_check:
                    check_url = _resolve_server_url(None, imported, merged)
                    _validate_profile_name(str(profile_to_check), check_url, force=args.force)
                save_cli_defaults(merged, cfg_path)
                result = {"path": str(cfg_path), "defaults": merged}
                _emit_output(result, out=args.out, quiet=args.quiet)
                return 0
            parser.print_help()
            return 1

        saved_defaults = {} if getattr(args, "no_defaults", False) else load_cli_defaults()
        explicit_recipe = load_recipe(args.recipe) if getattr(args, "recipe", None) else None
        merged_recipe = {**saved_defaults, **(explicit_recipe or {})}
        recipe_data = merged_recipe if merged_recipe else None
        effective_url = _resolve_server_url(args.server, explicit_recipe, saved_defaults)
        client = _make_client(
            args.server,
            explicit_recipe,
            saved_defaults=saved_defaults,
            timeout=getattr(args, "timeout", None),
            api_token=getattr(args, "token", None),
        )

        if args.command == "health":
            result = client.health()
            _emit_output(result, out=args.out, quiet=args.quiet)
            return 0 if str(result.get("status") or "").lower() == "ok" else 1

        if args.command == "inspect":
            result = client.inspect(args.pattern)
            _emit_output(result, out=args.out, quiet=args.quiet)
            return 0

        if args.command == "profiles":
            try:
                result = client.profiles()
            except requests.exceptions.ConnectionError:
                if not is_loopback_url(effective_url):
                    raise
                from dara.instrument_profiles import local_instrument_profiles

                result = local_instrument_profiles()
            _emit_output(result, out=args.out, quiet=args.quiet)
            return 0

        if args.command == "cancel":
            result = client.cancel(args.task_id)
            _emit_output(result, out=args.out, quiet=args.quiet)
            return 0

        if args.command == "identify":
            wait = not args.no_wait
            extra = _optional_kwargs(
                {
                    "excluded_ranges": _parse_excluded_ranges(args.excluded),
                    "use_cod": args.use_cod,
                    "use_mp": args.use_mp,
                    "poll_interval": args.poll_interval,
                    "max_wait": args.max_wait,
                }
            )
            result = client.identify(
                args.pattern,
                elements=_parse_csv_list(args.elements),
                must_elements=_parse_csv_list(args.must_elements),
                precursors=_parse_csv_list(args.precursors),
                recipe=recipe_data,
                user=args.user,
                sample=args.sample,
                instrument_profile=args.instrument_profile,
                wavelength=args.wavelength,
                two_theta_min=args.two_theta_min,
                two_theta_max=args.two_theta_max,
                target_phase=args.target_phase,
                target_purity_pct=args.target_purity_pct,
                auto_adopt_high=args.auto_adopt_high,
                escalate_to_rietveld=args.escalate_to_rietveld,
                external_id=args.external_id,
                idempotency_key=args.idempotency_key,
                confirm_wavelength=args.confirm_wavelength,
                wait=wait,
                follow_escalation=args.follow_escalation,
                **extra,
            )
            _emit_output(result, out=args.out, quiet=args.quiet)
            return _exit_code_for_result(result, waited=wait)

        if args.command == "run":
            wait = not args.no_wait
            extra = _optional_kwargs(
                {
                    "excluded_ranges": _parse_excluded_ranges(args.excluded),
                    "use_cod": args.use_cod,
                    "use_mp": args.use_mp,
                    "candidate_prefilter": args.candidate_prefilter,
                    "screening_timeout_s": args.screening_timeout_s,
                    "additional_cifs": args.additional_cifs,
                    "internal_standard": _parse_internal_standard(args.internal_standard),
                    "temperature": args.temperature,
                    "atmosphere": args.atmosphere,
                    "poll_interval": args.poll_interval,
                    "max_wait": args.max_wait,
                }
            )
            run_recipe = (
                ({k: v for k, v in recipe_data.items() if k != "mode"} or None)
                if recipe_data and recipe_data.get("mode") == "identification" and args.mode is None
                else recipe_data
            )
            result = client.submit(
                args.pattern,
                mode=args.mode,
                elements=_parse_csv_list(args.elements),
                must_elements=_parse_csv_list(args.must_elements),
                precursors=_parse_csv_list(args.precursors),
                recipe=run_recipe,
                user=args.user,
                sample=args.sample,
                instrument_profile=args.instrument_profile,
                wavelength=args.wavelength,
                two_theta_min=args.two_theta_min,
                two_theta_max=args.two_theta_max,
                target_phase=args.target_phase,
                target_purity_pct=args.target_purity_pct,
                auto_adopt_high=args.auto_adopt_high,
                external_id=args.external_id,
                idempotency_key=args.idempotency_key,
                confirm_wavelength=args.confirm_wavelength,
                wait=wait,
                **extra,
            )
            _emit_output(result, out=args.out, quiet=args.quiet)
            return _exit_code_for_result(result, waited=wait)

        if args.command == "batch":
            wait = not args.no_wait
            extra_kwargs = _optional_kwargs(
                {
                    "target_phase": args.target_phase,
                    "target_purity_pct": args.target_purity_pct,
                    "auto_adopt_high": args.auto_adopt_high,
                    "escalate_to_rietveld": args.escalate_to_rietveld,
                    "instrument_profile": args.instrument_profile,
                    "wavelength": args.wavelength,
                    "two_theta_min": args.two_theta_min,
                    "two_theta_max": args.two_theta_max,
                    "excluded_ranges": _parse_excluded_ranges(args.excluded),
                    "use_cod": args.use_cod,
                    "use_mp": args.use_mp,
                    "candidate_prefilter": args.candidate_prefilter,
                    "screening_timeout_s": args.screening_timeout_s,
                    "external_id": args.external_id,
                    "idempotency_key": args.idempotency_key,
                    "temperature": args.temperature,
                    "atmosphere": args.atmosphere,
                    "poll_interval": args.poll_interval,
                    "max_wait": args.max_wait,
                }
            )
            if args.confirm_wavelength:
                extra_kwargs["confirm_wavelength"] = True
            if args.per_file_chemistry:
                extra_kwargs["per_file_chemistry"] = True

            result = client.batch(
                args.patterns,
                recipe=recipe_data,
                mode=args.mode,
                elements=_parse_csv_list(args.elements),
                must_elements=_parse_csv_list(args.must_elements),
                precursors=_parse_csv_list(args.precursors),
                sequential=args.sequential,
                sequential_fallback=args.sequential_fallback,
                series_name=args.series_name,
                user=args.user,
                wait=wait,
                follow_escalation=args.follow_escalation,
                out_dir=args.out_dir,
                export_csv=args.export_csv,
                **extra_kwargs,
            )
            _emit_output(result, out=args.out, quiet=args.quiet)
            return _exit_code_for_result(result, waited=wait)

        if args.command == "watch":
            from dara.watch import watch_folder

            watch_kwargs = _optional_kwargs(
                {
                    "elements": _parse_csv_list(args.elements),
                    "must_elements": _parse_csv_list(args.must_elements),
                    "precursors": _parse_csv_list(args.precursors),
                    "user": args.user,
                    "instrument_profile": args.instrument_profile,
                    "wavelength": args.wavelength,
                    "two_theta_min": args.two_theta_min,
                    "two_theta_max": args.two_theta_max,
                    "excluded_ranges": _parse_excluded_ranges(args.excluded),
                    "target_phase": args.target_phase,
                    "target_purity_pct": args.target_purity_pct,
                    "auto_adopt_high": args.auto_adopt_high,
                    "use_cod": args.use_cod,
                    "use_mp": args.use_mp,
                    "candidate_prefilter": args.candidate_prefilter,
                    "screening_timeout_s": args.screening_timeout_s,
                    "additional_cifs": args.additional_cifs,
                    "internal_standard": _parse_internal_standard(args.internal_standard),
                    "temperature": args.temperature,
                    "atmosphere": args.atmosphere,
                }
            )
            if args.confirm_wavelength:
                watch_kwargs["confirm_wavelength"] = True

            return watch_folder(
                client,
                args.directory,
                mode=args.mode,
                recipe=recipe_data,
                glob_pattern=args.glob_pattern,
                recursive=args.recursive,
                settle_seconds=args.settle_seconds,
                scan_interval=args.scan_interval,
                include_existing=args.include_existing,
                state_file=args.state_file,
                out_dir=args.out_dir,
                export_csv=args.export_csv,
                archive_dir=args.archive_dir,
                error_dir=args.error_dir,
                once=args.once,
                per_file_chemistry=args.per_file_chemistry,
                escalate_to_rietveld=args.escalate_to_rietveld,
                follow_escalation=args.follow_escalation,
                external_id_prefix=args.external_id,
                wait=not args.no_wait,
                poll_interval=args.poll_interval,
                max_wait=args.max_wait,
                quiet=args.quiet,
                **watch_kwargs,
            )

        if args.command == "status":
            if args.task_id is None and not args.external_id:
                print("Error: provide a task_id or --external-id.", file=sys.stderr)
                return 1
            wait_kwargs = _optional_kwargs(
                {"poll_interval": args.poll_interval, "max_wait": args.max_wait}
            )
            if args.task_id is not None:
                result = (
                    client.wait(args.task_id, follow_escalation=args.follow_escalation, **wait_kwargs)
                    if args.wait
                    else client.summary(args.task_id)
                )
            else:
                tasks = client.by_external_id(args.external_id)
                if args.wait:
                    result = [
                        client.wait(
                            int(t.get("task_id") or t.get("wf_id")),
                            follow_escalation=args.follow_escalation,
                            **wait_kwargs,
                        )
                        for t in tasks
                    ]
                else:
                    result = tasks
            _emit_output(result, out=args.out, quiet=args.quiet)
            return _exit_code_for_result(result, waited=True)

        parser.print_help()
        return 1
    except requests.exceptions.ConnectionError:
        if is_loopback_url(effective_url):
            print(
                f"Error: Cannot connect to DARA server at {effective_url}. "
                f"Launch DARA Desktop or run '{_cli_prog()} server' first.",
                file=sys.stderr,
            )
        else:
            print(
                f"Error: Cannot connect to DARA server at {effective_url}. "
                "Check --server URL and network access.",
                file=sys.stderr,
            )
        return 1
    except KeyboardInterrupt:
        return 130
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
