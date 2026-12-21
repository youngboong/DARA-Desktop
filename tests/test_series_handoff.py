"""Sequential series: what the worker hands from one member to the next, what it records about
it, and the order in which the members run."""

from __future__ import annotations

import asyncio
from contextlib import nullcontext
from copy import deepcopy
from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4

import pytest
from maggma.stores import MontyStore
from pymatgen.core import Lattice, Structure

from dara.cif import Cif
from dara.server import worker

MGO, NIO = "MgO_225_(cod_1000053)", "NiO_225_(cod_1010093)"
RECORD = {"uuid": "member-2", "job": {"metadata": {"series": {"id": "s1", "sequential": True, "prev_uuid": "prev"}}}}


def _rocksalt(name, a):
    return Structure(Lattice.cubic(a), [name[:2], "O"], [[0, 0, 0], [0.5, 0.5, 0.5]])


def _listed(name):
    """A structure of the analyst's list, as submitted (a = 4.21 A)."""
    return Cif.from_structure(_rocksalt(name, 4.21), filename=name)


class _Phase:
    def __init__(self, structure):
        self.structure = structure

    def get_structure(self, lattice_fallback=None):
        return self.structure


class _ResultStore:
    def __init__(self, outputs):
        self._outputs = outputs

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def query_one(self, criteria=None):
        return self._outputs.get((criteria or {}).get("uuid"))


class _WorkerStore:
    def __init__(self, records):
        self._records = records

    def query_one(self, criteria=None):
        return self._records.get((criteria or {}).get("uuid"))


@pytest.fixture
def previous_fit(monkeypatch):
    """``previous_fit(*names)``: the previous member completed with these phases, refined to a = 4.25 A."""

    def make(*names):
        refined = {name: _Phase(_rocksalt(name, 4.25)) for name in names}
        document = SimpleNamespace(
            final_result=SimpleNamespace(lst_data=SimpleNamespace(phases_results=refined)), results=[], input_cifs=[])
        monkeypatch.setattr(worker, "get_result_store", lambda: _ResultStore({"prev": {"output": document}}))
        monkeypatch.setattr(worker.MontyDecoder, "process_decoded", lambda self, obj: obj)
        return _WorkerStore({"prev": {"uuid": "prev", "status": "COMPLETED"}})

    return make


def test_known_phase_set_keeps_every_listed_structure(previous_fit, tmp_path):
    """NiO was not detected in the previous pattern: it is still refined in this one."""
    store = previous_fit(MGO)
    mgo, nio = _listed(MGO), _listed(NIO)
    submitted = {"analysis_mode": "known_mixture", "precursors": ["MgO", "NiO"], "cif_dbs": ["cod"],
                 "search_kwargs": {"max_phases": 5}}
    job = SimpleNamespace(function_kwargs={**deepcopy(submitted), "fixed_phase_cifs": [mgo, nio]})
    assert worker._apply_sequential_handoff(RECORD, job, store, str(tmp_path)) is True
    structures = job.function_kwargs.pop("fixed_phase_cifs")
    assert [cif.filename for cif in structures] == [MGO, NIO]  # the analyst's list, in its order
    assert structures[0].to_structure().lattice.a == pytest.approx(4.25, abs=1e-4)  # as refined before
    assert structures[1] is nio  # as submitted
    assert job.function_kwargs == submitted  # formulas, databases and phase limit are not touched

    # none of the previous phases is in the list: nothing to hand over
    other = SimpleNamespace(function_kwargs={**deepcopy(submitted), "fixed_phase_cifs": [nio]})
    assert worker._apply_sequential_handoff(RECORD, other, store, str(tmp_path)) is False
    assert other.function_kwargs == {**submitted, "fixed_phase_cifs": [nio]}


def test_known_phase_formula_list_runs_as_submitted_when_a_listed_phase_was_absent(previous_fit, tmp_path):
    store = previous_fit(MGO)
    submitted = {"analysis_mode": "known_mixture", "precursors": ["MgO", "NiO"], "cif_dbs": ["cod"],
                 "search_kwargs": {"max_phases": 5}}
    job = SimpleNamespace(function_kwargs=deepcopy(submitted))
    assert worker._apply_sequential_handoff(RECORD, job, store, str(tmp_path)) is False
    assert job.function_kwargs == submitted


def test_known_phase_formula_list_is_seeded_when_every_listed_phase_was_fitted(previous_fit, tmp_path):
    store = previous_fit(MGO, NIO)
    job = SimpleNamespace(function_kwargs={
        "analysis_mode": "known_mixture", "precursors": ["NiO", "MgO"], "cif_dbs": ["cod"],
        "search_kwargs": {"max_phases": 5}})
    assert worker._apply_sequential_handoff(RECORD, job, store, str(tmp_path)) is True
    kwargs = job.function_kwargs
    assert [cif.filename for cif in kwargs["fixed_phase_cifs"]] == [MGO, NIO]
    assert all(cif.to_structure().lattice.a == pytest.approx(4.25, abs=1e-4) for cif in kwargs["fixed_phase_cifs"])
    assert sorted(kwargs["precursors"]) == ["MgO", "NiO"] and kwargs["cif_dbs"] == []
    assert kwargs["search_kwargs"]["max_phases"] == 2


def _upload(formula, a, filename):
    """An uploaded CIF: the job names it by its structure (``cif.name``, e.g. ``MgO_221``), not by its file name."""
    return Cif.from_structure(_rocksalt(formula, a), filename=filename)


def test_an_uploaded_structure_fitted_before_is_refined_once(previous_fit, tmp_path):
    """Search mode with uploads: the upload that was in the previous fit arrives as its refined seed only."""
    mgo, coo = _upload("MgO", 4.21, "lab_mgo"), _upload("CoO", 4.26, "lab_coo")
    store = previous_fit(mgo.name, NIO)  # the upload as the job named it, and a database phase
    job = SimpleNamespace(function_kwargs={"analysis_mode": "elemental", "elements": ["Mg", "Ni", "Co", "O"],
                                           "cif_dbs": ["cod"], "additional_cifs": [mgo, coo], "search_kwargs": {}})
    assert worker._apply_sequential_handoff(RECORD, job, store, str(tmp_path)) is True
    kwargs = job.function_kwargs
    assert [cif.filename for cif in kwargs["fixed_phase_cifs"]] == [mgo.name, NIO]
    assert kwargs["additional_cifs"] == [coo]  # not in the previous fit: stays as uploaded

    # two uploads of one structure type are told apart as the job tells them apart (MgO_221, MgO_221_2)
    first, second = _upload("MgO", 4.21, "mgo_a"), _upload("MgO", 4.20, "mgo_b")
    store = previous_fit(f"{second.name}_2")
    job = SimpleNamespace(function_kwargs={"analysis_mode": "elemental", "elements": ["Mg", "O"], "cif_dbs": [],
                                           "additional_cifs": [first, second], "search_kwargs": {}})
    assert worker._apply_sequential_handoff(RECORD, job, store, str(tmp_path / "two")) is True
    assert job.function_kwargs["additional_cifs"] == [first]


# --- what a completed member records --------------------------------------------------------


def _store(path):
    return MontyStore(database_name="dara", collection_name="jobs", database_path=str(path),
                      storage="sqlite", key=["uuid", "index"])


def _complete_member(tmp_path, monkeypatch, *, series, handed_off, seeded_rwp=8.0):
    """``worker.execute_job`` on task 9, stored after task 7 of the same series; returns the stored
    series metadata. ``series["prev_uuid"]`` is replaced by the uuid of task 7. The hand-over, ray,
    jobflow and the fit are fakes (as in ``test_automation_phase1``)."""
    db_dir = tmp_path / f"db_{uuid4().hex[:6]}"
    monkeypatch.setenv("DARA_SERVER_MONTYDB_PATH", str(db_dir))
    prev_uuid, uuid = str(uuid4()), str(uuid4())
    now = datetime.now(timezone.utc)
    series = {"id": "ser1", "name": "Ramp", "order": 1, "size": 2, **series}
    if "prev_uuid" in series:
        series["prev_uuid"] = prev_uuid
    with _store(db_dir) as store:
        store.update({"index": 7, "uuid": prev_uuid, "status": "COMPLETED", "submitted_time": now,
                      "summary": {"final_rwp": 7.0}, "job": {"name": "step1.xy", "metadata": {}}})
        store.update({"index": 9, "uuid": uuid, "status": "RUNNING", "submitted_time": now, "start_time": now,
                      "job": {"name": "step2.xy", "metadata": {"series": series},
                              "function_kwargs": {"analysis_mode": "elemental", "elements": ["Zn", "O"]}}})
    monkeypatch.setattr(worker.ray, "is_initialized", lambda: True)
    monkeypatch.setattr(worker.ray, "shutdown", lambda: None)
    monkeypatch.setattr(worker, "_apply_sequential_handoff", lambda record, job, store, tmp_dir: handed_off)
    monkeypatch.setattr(worker, "MontyDecoder", lambda: SimpleNamespace(
        process_decoded=lambda d: SimpleNamespace(uuid=uuid, function_kwargs=dict(d["function_kwargs"]))
        if isinstance(d, dict) and "function_kwargs" in d else d))
    runs = []

    def fake_run_locally(job_obj, **kwargs):
        runs.append(1)
        rwp = seeded_rwp if len(runs) == 1 else 6.5
        fit = SimpleNamespace(lst_data=SimpleNamespace(rwp=rwp, phases_results={"ZnO_186_(cod_1)-0": object()}))
        return {uuid: {1: SimpleNamespace(output=SimpleNamespace(final_result=fit, best_rwp=rwp))}}

    monkeypatch.setattr(worker, "run_locally", fake_run_locally)
    monkeypatch.setattr(worker, "get_job_store", lambda store: store)
    monkeypatch.setattr("dara.server.task_summary.summarize_stored_result", lambda uuid, runtime: {"best_rwp": 6.5})
    worker.execute_job(uuid)
    with _store(db_dir) as store:
        record = store.query_one({"uuid": uuid})
    assert record["status"] == "COMPLETED"
    return record["job"]["metadata"]["series"]


SEQUENTIAL = {"sequential": True, "prev_uuid": "task 7"}


def test_completed_member_records_what_the_handover_did(tmp_path, monkeypatch):
    seeded = _complete_member(tmp_path, monkeypatch, series=SEQUENTIAL, handed_off=True)
    assert (seeded["handoff"], seeded["seed_task"]) == ("seeded", 7)
    assert "fallback_from_sequential" not in seeded

    searched_again = _complete_member(tmp_path, monkeypatch, series=SEQUENTIAL, handed_off=True, seeded_rwp=18.2)
    assert (searched_again["handoff"], searched_again["seed_task"]) == ("fallback", 7)
    assert searched_again["fallback_from_sequential"] is True and searched_again["fallback_reasons"]

    skipped = _complete_member(tmp_path, monkeypatch, series=SEQUENTIAL, handed_off=False)
    assert skipped["handoff"] == "skipped" and "seed_task" not in skipped


@pytest.mark.parametrize("series", [{"sequential": True}, {"sequential": False}])  # first member; plain series
def test_nothing_is_recorded_without_a_handover(tmp_path, monkeypatch, series):
    stored = _complete_member(tmp_path, monkeypatch, series=series, handed_off=False)
    assert "handoff" not in stored and "seed_task" not in stored


def test_task_list_and_task_page_return_the_recorded_handover(monkeypatch):
    """Both answer with the stored series object: ``handoff`` and ``seed_task`` arrive as recorded."""
    from dara.server import api_router

    series = {"id": "ser1", "order": 1, "sequential": True, "handoff": "seeded", "seed_task": 7}
    record = {"index": 9, "status": "COMPLETED", "job": {"name": "step2.xy", "metadata": {"series": series}}}
    assert api_router.list_row(record, None)["series"] == series

    async def stored_result(task_id):
        return {}

    monkeypatch.setattr(api_router, "_result", stored_result)
    monkeypatch.setattr(api_router, "get_worker_store",
                        lambda: nullcontext(SimpleNamespace(query_one=lambda criteria: record)))
    assert asyncio.run(api_router.result(9))["series"] == series


# --- order of execution ---------------------------------------------------------------------


def test_worker_reads_the_queue_again_for_every_job(monkeypatch):
    """A member that an automatic retry set READY again runs before the next member of its series."""
    queue = ["m1", "m2", "m3"]
    ran = []

    class Stop:  # stops the worker once the queue is empty
        def is_set(self):
            return not queue

        def wait(self, seconds):
            pass

    def pending(sort_by_submitted_time=False):
        assert sort_by_submitted_time
        return list(queue)

    def run(uuid, stop_event=None):
        ran.append(uuid)
        if ran != ["m1"]:  # the first run of m1 crashes: it stays queued, as after an automatic retry
            queue.remove(uuid)

    monkeypatch.setattr(worker, "get_all_pending_jobs", pending)
    monkeypatch.setattr(worker, "run_job", run)
    monkeypatch.setattr(worker, "mark_running_jobs_as_fizzled", lambda: None)
    monkeypatch.setattr(worker, "_watch_server", lambda: None)
    monkeypatch.setattr(worker, "_SERVER", None)
    worker.worker_process(Stop())
    assert ran == ["m1", "m1", "m2", "m3"]
