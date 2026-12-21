import asyncio
import io
import json
import os
import subprocess
import sys
import threading
from copy import deepcopy
from types import SimpleNamespace
from uuid import uuid4
from zipfile import ZipFile

import numpy as np
import pytest
from fastapi import HTTPException, UploadFile
from monty.json import MontyDecoder
from pydantic import ValidationError

from dara import instrument_profiles, task_progress
from dara.cif2str import make_peak_parameter_str
from dara.generate_control_file import copy_instrument_files
from dara.refinement_controls import RefinementControls, apply_controls, override_phase_settings
from dara.server import candidate_comparison_router as comparison, instrument_router, task_control_router as control, worker
from test_selected_refinement import _document, _refined, references


def test_controls_preserve_and_bound():
    original = {"lattice_range": .03, "gewicht": "SPHAR4", "k1": "0_0^1"}
    assert apply_controls(original, RefinementControls()) == original
    changed = apply_controls(original, RefinementControls(lattice="fixed", orientation="isotropic", peak_width="instrument_only"))
    assert original["lattice_range"] == .03
    assert changed["lattice_range"] == "fixed" and changed["gewicht"] == "0_0"
    generated = make_peak_parameter_str(changed['k1'], changed['k2'], changed['b1'], changed['gewicht'], 4)
    assert "k1=0" in generated and "B1=0" in generated
    assert "PARAM=k1" not in generated
    assert apply_controls(None, RefinementControls(lattice="refine", lattice_percent=3))["lattice_range"] == .03
    for data in ({"lattice_percent":0}, {"lattice_percent":float('nan')}, {"orientation":"arbitrary"}, {"unsafe":1}):
        with pytest.raises(ValidationError):
            RefinementControls(**data)


def test_explicit_controls_override_screening_constraints():
    from dara.refine import RefinementPhase
    original = RefinementPhase(path='test.cif', params={'k1':'0_0^0.01','lattice_range':.05})
    overrides = apply_controls({}, RefinementControls(lattice='fixed', peak_width='refine'))
    adjusted = override_phase_settings([original], overrides)[0]
    assert adjusted.params['lattice_range'] == 'fixed'
    assert adjusted.params['k1'] == '0_0^1'
    assert original.params['lattice_range'] == .05


def test_atomic_checkpoint_and_owner_guard(tmp_path, monkeypatch, references):
    monkeypatch.setenv("DARA_TASK_PROGRESS_DIR", str(tmp_path))
    monkeypatch.setenv("DARA_TASK_OWNER_PID", "other-process")
    task_progress.report_progress("bad")
    assert not (tmp_path / 'progress.json').exists()
    monkeypatch.setenv("DARA_TASK_OWNER_PID", str(os.getpid()))
    task_progress.report_progress("Final refinement", 1, 2)
    assert json.loads((tmp_path / 'progress.json').read_text())['completed'] == 1
    working = tmp_path / 'work'
    working.mkdir()
    (working / 'sample.xy').write_text('10 1\n20 5\n30 1\n')
    task_progress.checkpoint_candidate(1, _refined(references), working)
    with ZipFile(tmp_path / 'candidate_1.zip') as archive:
        decoded = MontyDecoder().process_decoded(json.loads(archive.read('refinement.json')))
        assert decoded.lst_data.rwp == 5
        assert 'sample.xy' in archive.namelist()
    assert not list(tmp_path.glob('*.tmp'))


@pytest.fixture
def record_store(monkeypatch, tmp_path):
    rows = [{"index": 1, "uuid": str(uuid4()), "status":"READY"}]
    class Store:
        def __enter__(self): return self
        def __exit__(self, *args): pass
        def query_one(self, criteria):
            return next((deepcopy(row) for row in rows if all(row.get(k)==v for k,v in criteria.items())), None)
        def update(self, record): rows[0].update(record)
    monkeypatch.setattr(control, 'get_worker_store', Store)
    monkeypatch.setattr(worker, 'get_worker_store', Store)
    monkeypatch.setattr(control, 'get_dara_server_settings', lambda: SimpleNamespace(montydb_path=str(tmp_path/'montydb')))
    return rows


def test_cancel_transitions_and_progress(record_store):
    assert asyncio.run(control.cancel(1))['status'] == 'CANCELLED'
    assert asyncio.run(control.progress(1))['completed_candidates'] == 0
    record_store[0]['status'] = 'RUNNING'
    assert asyncio.run(control.cancel(1))['status'] == 'CANCELLING'
    record_store[0]['status'] = 'COMPLETED'
    with pytest.raises(HTTPException) as error:
        asyncio.run(control.cancel(1))
    assert error.value.status_code == 409
    with pytest.raises(ValueError):
        control.task_directory('../../escape')


def test_supervisor_cancels_only_owned_process(record_store, monkeypatch):
    class Process:
        pid = 999999
        def poll(self): return None
    process = Process()
    def launch(*args, **kwargs):
        record_store[0]['status'] = 'CANCELLING'
        return process
    monkeypatch.setattr(worker.subprocess, 'Popen', launch)
    killed = []
    monkeypatch.setattr(worker, '_terminate_tree', lambda proc: killed.append(proc))
    worker.run_job(record_store[0]['uuid'])
    assert killed == [process]
    assert record_store[0]['status'] == 'CANCELLED'


def test_actual_owned_process_termination():
    # Small disposable child, no user processes or jobs involved.
    process = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)'])
    try:
        worker._terminate_tree(process)
        assert process.poll() is not None
    finally:
        if process.poll() is None: process.kill()


def test_registration_validation_and_profile_copy(tmp_path, monkeypatch):
    monkeypatch.setattr(instrument_profiles, 'registry_directory', lambda: tmp_path/'profiles')
    monkeypatch.setattr(instrument_router, 'registry_directory', lambda: tmp_path/'profiles')
    def request(**kwargs):
        return asyncio.run(instrument_router.register_profile(label='Lab Cu', geometry='Bragg-Brentano, fixed slit', radiation='Cu',
            notes=kwargs.pop('notes',''), verified=kwargs.pop('verified',False), verified_by=kwargs.pop('verified_by',''),
            geq=UploadFile(file=io.BytesIO(b'geq fixture'),filename='lab.geq'), ger=None, **kwargs))
    with pytest.raises(HTTPException):
        request(verified=True)
    profile = request()
    assert not profile['verified']
    assert profile['id'] in instrument_profiles.registered_profiles()
    directory = tmp_path/'work'
    directory.mkdir()
    name = copy_instrument_files(profile['id'], directory)
    assert (directory/f'{name}.geq').read_bytes() == b'geq fixture'
    with pytest.raises(ValueError):
        instrument_profiles.registered_profile_path('user-../../escape')


def test_a_profile_name_is_registered_once(tmp_path, monkeypatch):
    monkeypatch.setattr(instrument_profiles, 'registry_directory', lambda: tmp_path/'profiles')
    monkeypatch.setattr(instrument_router, 'registry_directory', lambda: tmp_path/'profiles')
    compiled = []
    monkeypatch.setattr(instrument_profiles, 'compile_device_file', lambda text: compiled.append(text) or (b'geq', b'ger'))
    def upload(label):
        return asyncio.run(instrument_router.register_profile(label=label, geometry='Bragg-Brentano', radiation='Cu', notes='',
            verified=False, verified_by='', geq=UploadFile(file=io.BytesIO(b'geq fixture'), filename='lab.geq'), ger=None))
    def build(label):
        return asyncio.run(instrument_router.build_profile(instrument_router.InstrumentSetup(
            label=label, radiation='Cu', radius=280, divergence='fixed', divergence_angle=0.5, divergence_distance=180,
            detector='linear', detector_length=14.4, strip_width=0.075)))
    upload('Lab Cu')
    build('Lab D8')
    for again, name in ((lambda: upload(' Lab Cu '), 'Lab Cu'), (lambda: build('Lab Cu'), 'Lab Cu'), (lambda: upload('Lab D8'), 'Lab D8')):
        with pytest.raises(HTTPException) as refused:
            again()
        assert (refused.value.status_code, refused.value.detail) == (409, f'A profile named "{name}" already exists.')
    assert len(compiled) == 1  # refused before the compile
    assert sorted(item['label'] for item in instrument_profiles.registered_profiles().values()) == ['Lab Cu', 'Lab D8']
    assert upload('Lab Cu 2')['label'] == 'Lab Cu 2'
    # a calibration stores its derived label through _store: not refused there, the finished fit would be lost
    assert instrument_router._store('Lab D8', 'BB', 'Cu', '', False, '', {'.geq': b'geq'})['label'] == 'Lab D8'


def test_two_calibrations_on_one_day_get_two_labels(tmp_path, monkeypatch):
    from datetime import datetime
    monkeypatch.setattr(instrument_router, 'registry_directory', lambda: tmp_path / 'profiles')
    fit = dict(detw=0.11, detw_start=0.075, soller_factor=None, absorption_cm=None, rwp_start=6.0, rwp=5.0,
               apparent_size_nm=None, curve=[], soller_curve=[], checks=[], passed=True, geq=b'geq', ger=None, sav='SAVE=N')
    monkeypatch.setattr(instrument_profiles, 'calibrate_profile_parameters', lambda *args: fit)
    clock = {}

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return clock['now'].astimezone(tz)
    monkeypatch.setattr(instrument_router, 'datetime', Clock)

    def calibrate(label, standard, hour, minute):
        clock['now'] = datetime(2026, 12, 15, hour, minute, 5).astimezone()  # local time
        pattern = tmp_path / f'run{hour}{minute}' / 'standard.xy'
        pattern.parent.mkdir()
        pattern.write_text('20 1\n')
        job = {'id': 'j', 'status': 'running', 'profile': 'user-x', 'standard': standard, 'wavelength': 'Cu'}
        instrument_router._run_calibration(job, 'SAVE=N', None, pattern, {'label': label, 'geometry': 'BB', 'radiation': 'Cu'})
        assert job['status'] == 'done', job
        assert job['result']['calibration']['date'] == '2026-12-15'  # the local day, as in the label
        return job['result']['label']

    first, second = calibrate('Lab D8', 'LaB6', 14, 30), calibrate('Lab D8', 'LaB6', 14, 42)
    assert (first, second) == ('Lab D8, calibrated (LaB6, 2026-12-15 14:30)', 'Lab D8, calibrated (LaB6, 2026-12-15 14:42)')
    # a recalibration replaces the suffix, in the old day-only form too
    assert calibrate(first, 'Si', 15, 10) == 'Lab D8, calibrated (Si, 2026-12-15 15:10)'
    assert calibrate('Lab D8, calibrated (LaB6, 2026-12-01)', 'Si', 15, 20) == 'Lab D8, calibrated (Si, 2026-12-15 15:20)'



def test_profile_built_from_instrument_setup(tmp_path, monkeypatch):
    monkeypatch.setattr(instrument_router, 'registry_directory', lambda: tmp_path/'profiles')
    seen = {}
    def compile_(text):
        seen['text'] = text.splitlines()
        return b'geq', b'ger'
    monkeypatch.setattr(instrument_profiles, 'compile_device_file', compile_)
    setup = dict(label='Lab D8', radiation='Cu', radius=280, divergence='automatic', irradiated_length=12,
                 divergence_distance=180, soller_primary=2.5, soller_secondary=2.5, bruker_soller=True,
                 detector='linear', detector_length=14.4, strip_width=0.075, detector_height=16)
    profile = asyncio.run(instrument_router.build_profile(instrument_router.InstrumentSetup(**setup)))
    lines = seen['text']
    assert {'R=280', 'irr=12', 'HSlitR=180', 'PColl=0.02182', 'DetArrayW=14.4', 'DetW=0.075', 'POL=1', 'GEQ=instrument.geq'} <= set(lines)
    assert not profile['verified'] and 'automatic 12 mm' in profile['geometry']
    assert (tmp_path/'profiles'/profile['id'].removeprefix('user-')/'instrument.sav').is_file()
    for bad in ({'divergence': 'fixed'}, {'divergence_distance': 300}, {'detector_length': None}):
        with pytest.raises(HTTPException):
            asyncio.run(instrument_router.build_profile(instrument_router.InstrumentSetup(**{**setup, **bad})))


def test_detw_scan_picks_minimum_of_rwp_curve():
    calls = []
    def rwp_at(detw):
        calls.append(detw)
        return 5 + np.log(detw / 0.11) ** 2
    scan = lambda rwp, start: instrument_profiles.scan_minimum(rwp, start, instrument_profiles.SCAN_FACTORS,
                                                               instrument_profiles.DETW_BOUNDS)
    best, curve = scan(rwp_at, 0.075)
    assert len(calls) <= len(instrument_profiles.SCAN_FACTORS) + 1
    assert abs(best - 0.11) < 1e-6 and min(curve.values()) == curve[best]
    edge, _ = scan(lambda d: d, 0.075)  # monotonic: lowest bound wins
    assert edge == min(_) and edge >= instrument_profiles.DETW_BOUNDS[0]


def test_soller_scan_finds_minimum_and_flags_edge():
    factors, bounds = instrument_profiles.SOLLER_FACTORS, (instrument_profiles.SOLLER_FACTORS[0], instrument_profiles.SOLLER_FACTORS[-1])
    best, curve = instrument_profiles.scan_minimum(lambda f: 5 + np.log(f / 0.93) ** 2, 1.0, factors, bounds)
    assert abs(best - 0.93) < 1e-6 and len(curve) == len(factors) + 1
    edge, edge_curve = instrument_profiles.scan_minimum(lambda f: f, 1.0, factors, bounds)
    assert edge == 0.7
    fit = dict(detw=0.075, detw_start=0.075, curve=[(0.05, 6), (0.075, 5), (0.1, 6)], soller_factor=edge,
               soller_curve=sorted(edge_curve.items()), apparent_size_nm=None, rwp=5, rwp_start=6)
    assert {c['code'] for c in instrument_profiles.calibration_checks(fit, 140)} == {'scan_edge', 'far_from_datasheet'}


def test_calibration_quality_checks():
    good = dict(detw=0.08, detw_start=0.075, curve=[(0.05, 6), (0.08, 5), (0.1, 6)], soller_factor=1.0,
                soller_curve=[(0.85, 6), (1.0, 5), (1.15, 6)], apparent_size_nm=900.0, rwp=5, rwp_start=6)
    check = lambda two_theta_max=140, **changes: [c['code'] for c in instrument_profiles.calibration_checks({**good, **changes}, two_theta_max)]
    assert check() == [] and check(apparent_size_nm=None) == [] and check(soller_factor=None, soller_curve=[]) == []
    assert check(detw=0.05) == ['scan_edge', 'far_from_datasheet']
    assert check(detw=0.1, curve=[(0.05, 6), (0.1, 5), (0.2, 6)]) == ['far_from_datasheet']  # +33 %
    assert check(soller_factor=1.25, soller_curve=[(1.0, 6), (1.25, 5), (1.3, 6)]) == ['far_from_datasheet']
    assert check(apparent_size_nm=120.0) == ['standard_broadened']
    assert check(two_theta_max=90) == ['narrow_range']
    assert check(rwp=6) == ['not_better']
    message = instrument_profiles.calibration_checks({**good, 'apparent_size_nm': 120.0}, 140)[0]['message']
    assert 'SRM 660' in message


def test_standard_absorption_from_bgmn_tables():
    packing = instrument_profiles.POWDER_PACKING
    assert instrument_profiles.standard_absorption_cm('LaB6', 'Cu') / packing == pytest.approx(1120, rel=0.05)
    assert instrument_profiles.standard_absorption_cm('Si', 'Cu') / packing == pytest.approx(148, rel=0.05)
    assert instrument_profiles.standard_absorption_cm('Si', 'Xx') is None


def test_standard_fit_refines_only_its_size(monkeypatch):
    import dara.refine
    seen = {}
    def refine(pattern_path, cifs, **kwargs):
        seen.update(kwargs)
        phase = SimpleNamespace(model_extra={'GrainSize(1,1,1)': (850.0, 20.0)})
        # Rwp comes from the fitted curve at full precision: sqrt(sum (c - o)^2 / o / sum o)
        plot = SimpleNamespace(y_obs=[100.0, 100.0], y_calc=[110.0, 90.0])
        return SimpleNamespace(lst_data=SimpleNamespace(rwp=4.2, phases_results={'LaB6': phase}), plot_data=plot)
    monkeypatch.setattr(dara.refine, 'do_refinement', refine)
    rwp, size = instrument_profiles.fit_standard('folder', 'lab6.xy', 'LaB6', 'Cu')
    assert rwp == pytest.approx(10.0) and size == 850.0
    params = seen['phase_params']
    assert params['k1'] == params['k2'] == 'fixed' and params['b1'] == '0_0^0.05'


def test_only_flat_reflection_profiles_calibrate(tmp_path, monkeypatch):
    from dara.server import api_router
    monkeypatch.setattr(instrument_profiles, 'registry_directory', lambda: tmp_path / 'profiles')
    listed = asyncio.run(api_router.instrument_profiles())
    assert 'RMS-D8-Capillary-500um-LynxEyeXE' not in listed['calibratable']
    assert 'Aeris-fds-Pixcel1d-Medipix3' in listed['calibratable']
    pattern = UploadFile(file=io.BytesIO(b'20 1\n21 2\n'), filename='si.xy')
    with pytest.raises(HTTPException) as error:
        asyncio.run(instrument_router.calibrate_profile(profile='RMS-D8-Capillary-500um-LynxEyeXE', standard='Si',
                                                        wavelength='Cu', pattern_file=pattern))
    assert error.value.status_code == 400 and 'Bragg-Brentano' in error.value.detail


def test_pattern_uploads_over_64_mb_are_rejected():
    big = lambda: UploadFile(file=io.BytesIO(b'0' * (instrument_router.PATTERN_LIMIT + 1)), filename='big.xy')
    for call in (lambda: instrument_router.calibrate_profile(profile='Aeris-fds-Pixcel1d-Medipix3', standard='Si',
                                                             wavelength='Cu', pattern_file=big()),
                 lambda: instrument_router.measure_fwhm_curve('Aeris-fds-Pixcel1d-Medipix3', 'Si', 'Cu', big())):
        with pytest.raises(HTTPException) as error:
            asyncio.run(call())
        assert error.value.status_code == 400 and '64 MB' in error.value.detail


def test_calibration_needs_device_file_and_keeps_original(tmp_path, monkeypatch):
    profiles = tmp_path / 'profiles'
    monkeypatch.setattr(instrument_profiles, 'registry_directory', lambda: profiles)
    monkeypatch.setattr(instrument_router, 'registry_directory', lambda: profiles)
    def upload(name='lab.geq', content=b'geq fixture'):
        return UploadFile(file=io.BytesIO(content), filename=name)
    uploaded = asyncio.run(instrument_router.register_profile(label='Lab Cu', geometry='BB', radiation='Cu', notes='',
        verified=False, verified_by='', geq=upload(), ger=None))
    pattern = lambda: upload('si.xy', b'\n'.join(f'{20 + i * 0.02:.2f} {100 + i % 7}'.encode() for i in range(500)))
    with pytest.raises(HTTPException) as error:
        asyncio.run(instrument_router.calibrate_profile(profile=uploaded['id'], standard='LaB6', wavelength='Cu', pattern_file=pattern()))
    assert error.value.status_code == 400 and 'no device file (.sav)' in error.value.detail

    compiled = []
    def compile_(text, absorption_cm=None):
        compiled.append(absorption_cm)
        return text.encode(), b'ger'
    monkeypatch.setattr(instrument_profiles, 'compile_device_file', compile_)
    def fit(folder, pattern_path, standard, wavelength):
        text = (folder / 'instrument.geq').read_text()
        detw = instrument_profiles.device_detw(text)
        pcoll = float(text.split('PColl=')[1].split()[0])
        return 5 + np.log(detw / 0.11) ** 2 + np.log(pcoll / 0.04363 / 0.95) ** 2, 900.0
    monkeypatch.setattr(instrument_profiles, 'fit_standard', fit)
    built = asyncio.run(instrument_router.build_profile(instrument_router.InstrumentSetup(
        label='Lab D8', radiation='Cu', radius=280, divergence='fixed', divergence_angle=0.5, divergence_distance=180,
        detector='linear', detector_length=14.4, strip_width=0.075)))
    original = {path.name: path.read_bytes() for path in (profiles / built['id'].removeprefix('user-')).iterdir()}
    compiled.clear()
    job = asyncio.run(instrument_router.calibrate_profile(profile=built['id'], standard='LaB6', wavelength='Cu', pattern_file=pattern()))
    for _ in range(200):
        if instrument_router._CALIBRATIONS[job['id']]['status'] != 'running':
            break
        threading.Event().wait(0.05)
    done = asyncio.run(instrument_router.calibration_status(job['id']))
    assert done['status'] == 'done', done
    listed = asyncio.run(instrument_router.calibration_jobs())  # a reloaded dialog finds the job
    assert listed['jobs'][0]['id'] == job['id'] and listed['running'] is None
    assert listed['jobs'][0]['pattern'] == 'si.xy' and listed['jobs'][0]['started_at']
    stored = done['result']
    calibration = stored['calibration']
    assert stored['label'].startswith('Lab D8, calibrated (LaB6, ') and stored['id'] != built['id']
    assert abs(calibration['detw'] - 0.11) < 1e-4 and calibration['detw_start'] == 0.075
    assert abs(calibration['soller_factor'] - 0.95) < 1e-3 and len(calibration['soller_curve']) == 6
    assert calibration['rwp'] < calibration['rwp_start'] and calibration['apparent_size_nm'] == 900.0
    # trials carry the standard's transparency; the saved profile is the instrument alone
    assert calibration['absorption_cm'] == pytest.approx(560, rel=0.01)
    assert compiled[-1] is None and set(compiled[:-1]) == {calibration['absorption_cm']}
    assert len(compiled) + 1 <= instrument_profiles.SCAN_COMPILES  # + the baseline fit
    # +47 % DetW and a 20-30 deg pattern: saved, but flagged and not passed
    assert {c['code'] for c in calibration['checks']} == {'far_from_datasheet', 'narrow_range'}
    assert calibration['passed'] is False
    assert calibration['pattern'] == 'si.xy' and done['completed'] == done['total']
    folder = profiles / stored['id'].removeprefix('user-')
    assert 'DetW=0.11' in (folder / 'instrument.sav').read_text() and (folder / 'instrument.geq').is_file()
    assert 'PColl=0.0414' in (folder / 'instrument.sav').read_text() and 'Soller x0.95' in stored['notes']
    assert instrument_profiles.registered_profiles()[stored['id']]['calibration']['standard'] == 'LaB6'
    assert {path.name: path.read_bytes() for path in (profiles / built['id'].removeprefix('user-')).iterdir()} == original
    # a flat pattern gives no FWHM curve; the DetW calibration still succeeds and says why
    assert calibration['fwhm_curve'] is False and calibration['fwhm_curve_note'] and done['fwhm_curve']['usable'] is False
    assert instrument_profiles.load_fwhm_curve(stored['id']) is None


def test_candidate_comparison_grid_exclusions_and_identity(monkeypatch, references):
    document = _document(references)
    left = _refined(references)
    right = _refined(references[:1])
    right.plot_data.y_calc = [2, 2, 2]
    document.results = [([], left), ([], right)]
    document.search_kwargs = {'refinement_params': {'excluded_ranges': [[19,21]]}}
    async def load(_):
        return {}, document

    monkeypatch.setattr(comparison, '_load', load)
    response = asyncio.run(comparison.compare_candidates(1, 0, 1))
    assert response['observed'][1] is None
    assert len(response['left_only']) == 1 and not response['right_only']
    assert all(not 19 <= p['two_theta'] <= 21 for p in response['regions'])
    with pytest.raises(HTTPException):
        asyncio.run(comparison.compare_candidates(1, 0, 0))
    right.plot_data.x = [11, 21, 31]
    with pytest.raises(HTTPException) as error:
        asyncio.run(comparison.compare_candidates(1, 0, 1))
    assert error.value.status_code == 409
