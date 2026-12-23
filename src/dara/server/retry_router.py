"""Retry a failed task, optionally with the suggested fix for its failure cause."""

from __future__ import annotations

import logging
from copy import deepcopy
from types import SimpleNamespace

from fastapi import APIRouter, HTTPException
from monty.json import MontyDecoder
from pydantic import BaseModel, ConfigDict

from dara.selected_refinement import SelectedPhaseRefinementMaker
from dara.server.api_router import _rerun_settings, _saved_task_input, build_submission_job
from dara.server.failure_summary import REMEDY_LABELS, effective_changes, summarize_failure
from dara.server.worker import add_job_to_queue

logger = logging.getLogger("dara.server.retry")

router = APIRouter(prefix="/api")

# ``_rerun_settings`` reads the pattern only for its 2θ span, which no remedy uses.
_NO_PATTERN = SimpleNamespace(angles=())


class RetryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    apply_remedy: bool = False


def _is_selected_phase(record: dict, kwargs: dict) -> bool:
    name = str((record.get("job") or {}).get("name") or "")
    return name.endswith(" [selected phases]") or (
        "context" in kwargs and "analysis_mode" not in kwargs
    )


def _remedy_input(rerun: dict) -> dict:
    return {**rerun["settings"], "_additional_cif_count": rerun["additional_cif_count"]}


def remedy_settings(record: dict) -> dict | None:
    """Settings a retry of the stored task ``record`` reruns with (the input of
    ``failure_summary.effective_changes``), or ``None`` when no remedy applies (a selected-phase
    refinement, an identification task, or settings that cannot be read). Pass them to ``summarize_failure``."""
    from dara.server.identification_router import is_identification

    if is_identification(record):
        return None
    try:
        kwargs = deepcopy((record.get("job") or {}).get("function_kwargs") or {})
        if _is_selected_phase(record, kwargs):
            return None
        return _remedy_input(_rerun_settings(record, kwargs, _NO_PATTERN))
    except Exception:  # noqa: BLE001 - the failure is then shown without a remedy
        logger.info("Settings of task %s unreadable for a remedy", record.get("index"), exc_info=True)
        return None


def _plan(task_id: int) -> dict:
    """Everything a retry needs; raises 404/409 like ``_saved_task_input``."""
    record, kwargs, pattern = _saved_task_input(task_id)
    status = record.get("status")
    selected = _is_selected_phase(record, kwargs)
    summary = summarize_failure(record.get("error"))
    code = summary["code"] if summary else None
    plan = {
        "record": record, "kwargs": kwargs, "pattern": pattern, "status": status,
        "selected": selected, "code": code, "label": None,
        "changes": None, "rerun": None, "settings": None,
    }
    if selected:
        return plan
    rerun = _rerun_settings(record, kwargs, pattern)
    plan["rerun"], plan["settings"] = rerun, dict(rerun["settings"])
    plan["changes"] = effective_changes(code, _remedy_input(rerun))
    if plan["changes"] is not None:
        plan["label"] = REMEDY_LABELS[code]
    return plan


@router.get("/task/{task_id}/retry-plan")
async def retry_plan(task_id: int):
    plan = _plan(task_id)
    supported, reason = True, None
    if plan["status"] != "FIZZLED":
        supported, reason = False, "Only failed tasks can be retried."
    elif plan["selected"]:
        reason = "No automatic remedy for selected-phase refinements."
    elif plan["changes"] is None:
        reason = "No automatic remedy for this failure."
    return {
        "code": plan["code"],
        "label": plan["label"],
        "changes": plan["changes"],
        "retry_unchanged": supported,
        "supported": supported,
        "reason": reason,
    }


def _requeue_selected(task_id: int, plan: dict) -> int:
    record = plan["record"]
    try:
        decoded = MontyDecoder().process_decoded(plan["kwargs"])
        job = SelectedPhaseRefinementMaker(name=record["job"]["name"]).make(**decoded)
    except Exception as exc:
        logger.exception("Selected-phase retry of task %s failed", task_id)
        raise HTTPException(409, "The saved selected-phase input could not be restored.") from exc
    details = (record["job"].get("metadata") or {}).get("instrument_profile_details")
    if details:
        job.metadata["instrument_profile_details"] = details
    job.metadata["retry_of"] = task_id
    return add_job_to_queue(job, record.get("user", ""))


@router.post("/task/{task_id}/retry")
async def retry_task(task_id: int, request: RetryRequest | None = None):
    request = request or RetryRequest()
    plan = _plan(task_id)
    if plan["status"] != "FIZZLED":
        raise HTTPException(409, "Only failed tasks can be retried.")
    if plan["selected"]:
        if request.apply_remedy:
            raise HTTPException(409, "No automatic remedy for selected-phase refinements.")
        return {"wf_id": _requeue_selected(task_id, plan), "applied": None, "retry_of": task_id}

    kwargs, rerun = plan["kwargs"], plan["rerun"]
    settings = dict(plan["settings"])
    user = settings.pop("user", "")
    for key in ("reference_ids", "include_theoretical", "background"):  # search-match settings only
        settings.pop(key, None)
    applied = None
    if request.apply_remedy and plan["changes"]:
        settings.update(plan["changes"])
        applied = {"code": plan["code"], "label": plan["label"], "changes": plan["changes"]}
    additional_cifs = MontyDecoder().process_decoded(
        kwargs.get("additional_cifs") or kwargs.get("cifs") or []
    )
    job = build_submission_job(
        plan["pattern"],
        rerun["filename"],
        **settings,
        additional_cifs=additional_cifs,
        library_cif_ids="[]",
        original_kwargs=kwargs,
        source_task_id=task_id,
    )
    submission = job.metadata.setdefault("submission_settings", {})
    submission["retry_of"] = task_id
    submission["retry_remedy"] = plan["code"] if applied else None
    return {"wf_id": add_job_to_queue(job, user), "applied": applied, "retry_of": task_id}
