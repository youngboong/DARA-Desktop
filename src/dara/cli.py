"""DARA command-line interface (`dara server`, `identify`, `run`, `batch`, `status`)."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from pydantic import BaseModel
from pydantic_settings import CliApp, CliSubCommand

from dara.client import DaraClient, load_recipe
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


def _parse_csv_list(raw: str | None) -> list[str] | None:
    if raw is None:
        return None
    return [item.strip() for item in raw.split(",") if item.strip()]


def _single_exit_code(item: dict[str, Any]) -> int:
    status = str(item.get("status") or "").upper()
    if status in {"FIZZLED", "CANCELLED", "FAILED", "ERROR"}:
        return 1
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
    parser.add_argument("--server", default=None, help="DARA server URL (default: $DARA_SERVER_URL or http://127.0.0.1:8000).")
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
    parser.add_argument("--user", default=None, help="Submitting user name (default: recipe user or 'cli').")
    parser.add_argument("--profile", dest="instrument_profile", default=None, help="Instrument profile name.")
    parser.add_argument("--wavelength", default=None, help="X-ray wavelength (e.g. Cu, Co, or numeric nm).")
    parser.add_argument("--confirm-wavelength", action="store_true", default=False, help="Proceed even if pattern wavelength differs.")
    parser.add_argument("--no-wait", action="store_true", default=False, help="Submit and return immediately without polling.")


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="dara",
        description="DARA command-line interface for server launch and headless XRD automation.",
    )
    sub = parser.add_subparsers(dest="command")

    sub.add_parser("server", help="Run the DARA web server (run 'dara server --help' for server options).")

    p_ident = sub.add_parser("identify", help="Submit an automatic phase identification task.")
    p_ident.add_argument("pattern", help="Path to XRD pattern file.")
    _add_analysis_flags(p_ident)
    p_ident.add_argument("--escalate", dest="escalate_to_rietveld", action="store_true", default=None, help="Escalate to Rietveld refinement when needed.")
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
    p_batch.add_argument("--follow-escalation", action="store_true", default=False, help="Wait for escalated Rietveld tasks.")
    p_batch.add_argument("--sequential", action="store_true", default=None, help="Run as a sequential Rietveld series.")
    p_batch.add_argument("--no-sequential-fallback", dest="sequential_fallback", action="store_false", default=None, help="Disable fallback to full search during sequential series.")
    p_batch.add_argument("--series-name", default=None, help="Name for a sequential series.")
    p_batch.add_argument("--export", dest="export_csv", default=None, help="Export flat CSV summary to this path.")
    p_batch.add_argument("--out-dir", default=None, help="Write per-pattern <stem>.summary.json files to this directory.")
    _add_common_flags(p_batch)

    p_status = sub.add_parser("status", help="Inspect or wait on an existing task.")
    p_status.add_argument("task_id", nargs="?", type=int, default=None, help="Numeric DARA task ID.")
    p_status.add_argument("--external-id", default=None, help="Look up task(s) by external ID.")
    p_status.add_argument("--wait", action="store_true", default=False, help="Poll until task finishes.")
    p_status.add_argument("--follow-escalation", action="store_true", default=False, help="Follow Rietveld escalation when waiting.")
    _add_common_flags(p_status)

    return parser


def _make_client(server_url: str | None, recipe_data: dict[str, Any] | None = None) -> DaraClient:
    effective_url = server_url if server_url is not None else (recipe_data or {}).get("server_url")
    return DaraClient(base_url=effective_url)


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint for `dara`."""
    args_list = list(sys.argv[1:] if argv is None else argv)

    if args_list and args_list[0] == "server":
        CliApp.run(Server, cli_args=args_list[1:])
        return 0

    parser = _build_parser()
    args = parser.parse_args(args_list)

    if args.command is None:
        parser.print_help()
        return 0

    try:
        recipe_data = load_recipe(args.recipe) if getattr(args, "recipe", None) else None
        client = _make_client(args.server, recipe_data)

        if args.command == "identify":
            wait = not args.no_wait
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
            )
            _emit_output(result, out=args.out, quiet=args.quiet)
            return _exit_code_for_result(result, waited=wait)

        if args.command == "run":
            wait = not args.no_wait
            result = client.submit(
                args.pattern,
                mode=args.mode,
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
                external_id=args.external_id,
                idempotency_key=args.idempotency_key,
                confirm_wavelength=args.confirm_wavelength,
                wait=wait,
            )
            _emit_output(result, out=args.out, quiet=args.quiet)
            return _exit_code_for_result(result, waited=wait)

        if args.command == "batch":
            wait = not args.no_wait
            extra_kwargs: dict[str, Any] = {}
            for key in (
                "target_phase",
                "target_purity_pct",
                "auto_adopt_high",
                "escalate_to_rietveld",
                "instrument_profile",
                "wavelength",
            ):
                val = getattr(args, key, None)
                if val is not None:
                    extra_kwargs[key] = val
            if args.confirm_wavelength:
                extra_kwargs["confirm_wavelength"] = True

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

        if args.command == "status":
            if args.task_id is None and not args.external_id:
                print("Error: provide a task_id or --external-id.", file=sys.stderr)
                return 1
            if args.task_id is not None:
                result = (
                    client.wait(args.task_id, follow_escalation=args.follow_escalation)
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
                        )
                        for t in tasks
                    ]
                else:
                    result = tasks
            _emit_output(result, out=args.out, quiet=args.quiet)
            return _exit_code_for_result(result, waited=True)

        parser.print_help()
        return 1
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
