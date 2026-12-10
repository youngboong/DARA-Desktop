import assert from 'node:assert/strict';
import { runAfterSuccess } from '../src/dara/server/ui/src/components/submitHelpers.mjs';

// every step runs even if an earlier one throws, and nothing propagates
{
  const calls = [];
  const logged = [];
  const boom = new TypeError('n is not a function');
  const errors = runAfterSuccess([
    () => calls.push('reset'),
    () => { throw boom; },
    () => calls.push('notify'),
  ], (...args) => logged.push(args));
  assert.deepEqual(calls, ['reset', 'notify']);
  assert.deepEqual(errors, [boom]);
  assert.equal(logged.length, 1);
  assert.equal(logged[0][1], boom);
}

// no failures -> no errors, nothing logged
{
  const logged = [];
  assert.deepEqual(runAfterSuccess([() => {}, () => {}], (...a) => logged.push(a)), []);
  assert.equal(logged.length, 0);
}

// a throwing logger does not break the helper
assert.equal(runAfterSuccess([() => { throw new Error('x'); }], () => { throw new Error('log'); }).length, 1);

console.log('submit helpers ok');

{
  const { REMEMBERED_FIELDS, pickRemembered, readRemembered, writeRemembered, forgetRemembered } = await import('../src/dara/server/ui/src/components/submitHelpers.mjs');
  const store = new Map();
  const storage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
  const values = { user: 'Y.An', analysis_mode: 'reaction', temperature: 900, elements: ['Fe', 'O'],
    precursor_formulas: 'Fe2O3', instrument_profile: 'Aeris', wavelength_lab: 'Cu', two_theta_min: 10 };
  assert.ok(writeRemembered(storage, values, { lattice: 'fixed' }));
  const saved = readRemembered(storage);
  assert.deepEqual(saved.fields, { user: 'Y.An', analysis_mode: 'reaction', temperature: 900, instrument_profile: 'Aeris', wavelength_lab: 'Cu' });
  assert.deepEqual(saved.controls, { lattice: 'fixed' });
  assert.ok(!('elements' in saved.fields) && !('two_theta_min' in saved.fields), 'sample-specific inputs are not kept');
  assert.ok(REMEMBERED_FIELDS.includes('user'));
  assert.deepEqual(pickRemembered(null).fields, {});
  store.set('dara.submitDefaults.v1', '{broken');
  assert.equal(readRemembered(storage), null);
  forgetRemembered(storage);
  assert.equal(readRemembered(storage), null);
  assert.equal(readRemembered({ getItem: () => { throw new Error('blocked'); } }), null);
  assert.equal(writeRemembered({ setItem: () => { throw new Error('quota'); } }, values), false);
  console.log('remembered submit settings ok');
}

// advanced options: only real differences from the defaults are reported
{
  const { advancedChanges, ADVANCED_DEFAULTS } = await import('../src/dara/server/ui/src/components/submitHelpers.mjs');
  const controls = { lattice: 'inherit', lattice_percent: 2, orientation: 'inherit', peak_width: 'inherit' };
  assert.deepEqual(advancedChanges({}, controls, controls), []);
  assert.deepEqual(advancedChanges(null), []);
  assert.deepEqual(advancedChanges({ ...ADVANCED_DEFAULTS, library_cif_ids: [], additional_phases: [], reuse_additional_cifs: true }, { ...controls }, controls), []);
  assert.deepEqual(advancedChanges({ max_analysis_minutes: undefined, screening_timeout_s: undefined }), []);
  assert.deepEqual(advancedChanges({ screening_timeout_s: null }), ['screening limit']);
  assert.deepEqual(advancedChanges({ use_mp: false, max_analysis_minutes: 30 }), ['MP', 'time limit']);
  assert.deepEqual(advancedChanges({ mp_e_hull_cutoff: 0.1, candidate_prefilter: false }), ['E-hull cutoff', 'pre-filter']);
  assert.deepEqual(advancedChanges({}, { ...controls, orientation: 'SPHAR4' }, controls), ['refinement controls']);
  assert.deepEqual(advancedChanges({ library_cif_ids: ['a'], additional_phases: [{}], reuse_additional_cifs: false }),
    ['library CIFs', 'additional CIFs', 'saved CIFs not reused']);
  console.log('advanced changes ok');
}

import { checkElements, previewShape, previewTicks, readRecentElements, rememberElements, unrecognisedTokens } from '../src/dara/server/ui/src/components/submitHelpers.mjs';

// element entry: case normalised where the reading is unique, unknown entries named
{
  const typed = checkElements('ti zn,O; Xx');
  assert.deepEqual(typed.symbols, ['Ti', 'Zn', 'O']);
  assert.deepEqual(typed.invalid, ['Xx']);
  assert.equal(typed.text, 'Ti, Zn, O, Xx');
  assert.equal(typed.error, 'Not an element symbol: Xx');
  assert.deepEqual(checkElements('FE, ZN, o, Fe').symbols, ['Fe', 'Zn', 'O'], 'all-caps with one reading, duplicates once');
  assert.equal(checkElements('CO, Zn').error, 'Not an element symbol: CO (Co, or C and O?)');
  assert.equal(checkElements('').error, null);
  assert.deepEqual(checkElements(' , ').symbols, []);
}

// recent element sets: distinct sets, most recent first, at most 5, corrupt storage ignored
{
  const store = new Map();
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  rememberElements(storage, ['Co', 'O', 'Zn']);
  rememberElements(storage, ['Bi', 'Mo', 'O']);
  assert.deepEqual(rememberElements(storage, ['Zn', 'Co', 'O']), [['Zn', 'Co', 'O'], ['Bi', 'Mo', 'O']]);
  ['H', 'He', 'Li', 'Be', 'B'].forEach(symbol => rememberElements(storage, [symbol]));
  assert.equal(readRecentElements(storage).length, 5);
  assert.equal(rememberElements(storage, ['Xx']).length, 5, 'invalid sets are not stored');
  assert.deepEqual(readRecentElements({ getItem: () => '{bad' }), []);
  assert.deepEqual(readRecentElements({ getItem: () => { throw new Error('denied'); } }), []);
  assert.deepEqual(readRecentElements(null), []);
}

// file-name tokens the chemistry did not use
assert.deepEqual(unrecognisedTokens('SnO2_Pt_cat.xrdml', { formulas: ['SnO2'], elements: ['Sn', 'O'] }), ['Pt', 'cat']);
assert.deepEqual(unrecognisedTokens('CoO-ZnO_1100C_60min.xrdml', { formulas: ['CoO', 'ZnO'] }), []);
assert.deepEqual(unrecognisedTokens('Bi2O3-2MoO3_400C_60min.xrdml', { formulas: ['Bi2O3', 'MoO3'] }), []);
assert.deepEqual(unrecognisedTokens('C:/data/NCM811_2h.xy', { formulas: [] }), ['NCM811']);

// pattern preview geometry: line through the box, shaded range limits and excluded intervals
{
  const shape = previewShape({ two_theta: [10, 20, 30], intensity: [0, 10, 5] }, { width: 100, height: 10, start: 15, excluded: [[25, 40]] });
  assert.equal(shape.d, 'M0.0 9.0L50.0 1.0L100.0 5.0');
  assert.deepEqual(shape.shades, [{ x: 0, width: 25 }, { x: 75, width: 25 }]);
  assert.equal(previewShape({ two_theta: [10], intensity: [1] }), null);
  assert.equal(previewShape(null), null);
  // tick labels between the end values: round 2θ values, none crowding an end label
  assert.deepEqual(previewTicks(5, 80).map(tick => tick.value), [20, 30, 40, 50, 60, 70]);
  // the first tick clears the longer start label ("2θ 10.0°")
  assert.deepEqual(previewTicks(10, 140).map(tick => tick.value), [40, 60, 80, 100, 120]);
  assert.deepEqual(previewTicks(10, 30).map(tick => tick.value), [15, 20, 25]);
  assert.equal(previewTicks(20, 20).length, 0);
  assert.ok(previewTicks(5, 80).every(tick => tick.at >= 0.12 && tick.at <= 0.88));
}

console.log('element entry, recent sets, file-name tokens and preview ok');

// bounded concurrency: never more than n at a time, every result delivered, a failure stays its own
{
  const { limiter } = await import('../src/dara/server/ui/src/components/submitHelpers.mjs');
  const run = limiter(2);
  let active = 0;
  let peak = 0;
  const job = (value, fail = false) => () => new Promise((resolve, reject) => {
    active += 1; peak = Math.max(peak, active);
    setTimeout(() => { active -= 1; (fail ? reject : resolve)(fail ? new Error(String(value)) : value); }, 5);
  });
  const results = await Promise.allSettled([1, 2, 3, 4, 5].map(value => run(job(value, value === 3))));
  assert.equal(peak, 2);
  assert.deepEqual(results.map(item => item.status), ['fulfilled', 'fulfilled', 'rejected', 'fulfilled', 'fulfilled']);
  assert.equal(results[4].value, 5);
  console.log('limiter ok');
}

{
  const { batchName, batchRowView, hexId } = await import('../src/dara/server/ui/src/components/submitHelpers.mjs');
  assert.equal(batchName(['V2O5-2ZnO_300C_60min.xrdml', 'V2O5-2ZnO_400C_60min.xrdml']), 'V2O5-2ZnO');
  assert.equal(batchName(['CoO-ZnO_1100C.xrdml', 'Fe2O3-2TiO2_1000C.xrdml', 'GeO2.xy']), 'Batch of 3 files');
  assert.equal(batchName([]), '');
  assert.deepEqual(batchRowView({ state: 'done', phases: ['ZnO', 'V2O5'] }), { text: 'ZnO + V2O5', tone: 'ok' });
  assert.deepEqual(batchRowView({ state: 'failed', error: 'Could not read pattern' }), { text: 'Could not read pattern', tone: 'fail' });
  assert.equal(batchRowView({ state: 'running' }).text, 'Searching');
  assert.equal(batchRowView(undefined).text, 'Queued');
  assert.deepEqual(batchRowView({ state: 'skipped' }), { text: 'Not identified' });
  assert.match(hexId(), /^[0-9a-f]{12}$/);
  console.log('batch helpers ok');
}

{
  // Leaving after "Identify all" warns only while a file would be lost (batchKept)
  const { batchKept } = await import('../src/dara/server/ui/src/components/submitHelpers.mjs');
  const rows = { a: { state: 'done', taskId: 1 }, b: { state: 'failed', taskId: 2, error: 'fizzled' } };
  assert.equal(batchKept({ running: false, rows }, ['a', 'b']), true); // a failed task is still a saved task
  assert.equal(batchKept({ running: true, rows }, ['a', 'b']), true); // all sent: the server runs them
  assert.equal(batchKept({ running: true, rows: { ...rows, b: { state: 'sending' } } }, ['a', 'b']), false);
  assert.equal(batchKept({ running: false, rows: { ...rows, b: { state: 'failed', error: 'HTTP 500' } } }, ['a', 'b']), false); // never sent
  assert.equal(batchKept({ running: false, rows }, ['a', 'b', 'c']), false); // a file added after the batch
  assert.equal(batchKept(null, ['a']), false);
  assert.equal(batchKept({ running: false, rows }, []), false);
  console.log('batch kept ok');
}

{
  // Leaving the Submit page: an accepted or sent submission never asks; only unsent work does (submitLeave)
  const { submitLeave } = await import('../src/dara/server/ui/src/components/submitHelpers.mjs');
  assert.deepEqual(submitLeave({}), { unload: false, inApp: null }); // nothing loaded (also after a success reset)
  assert.deepEqual(submitLeave({ loaded: true, files: true, submitting: true }), { unload: true, inApp: null }); // request in flight
  assert.equal(submitLeave({ loaded: true, files: true }).inApp, 'The loaded files and the settings are not kept.');
  assert.equal(submitLeave({ loaded: true, ranking: true }).inApp, 'The loaded pattern, the settings and the search-match ranking are not kept.');
  const batch = { running: true, rows: { a: { state: 'running', taskId: 1 }, b: { state: 'queued' } } };
  assert.equal(submitLeave({ loaded: true, files: true, batch }).inApp, 'Files not sent yet are skipped.');
  // every file sent: the identifications run on the server, the files are kept
  assert.deepEqual(submitLeave({ batch: { running: true, rows: { a: { state: 'running', taskId: 1 } } } }), { unload: false, inApp: null });
  assert.equal(submitLeave({ verifying: true }).inApp, 'Files not sent yet are skipped.');
  console.log('submit leave ok');
}

{
  // Several files: each file's own chemistry unless elements were entered for all (fileChemistryPlan)
  const { fileChemistryPlan } = await import('../src/dara/server/ui/src/components/submitHelpers.mjs');
  const rows = [{ filename: 'ZnO_1.xy', elements: ['Zn', 'O'] }, { filename: 'sample_7.xy', elements: [] }, { filename: 'x.xy', elements: [], pending: true }];
  assert.deepEqual(fileChemistryPlan({ searchMode: true, chosen: false, entered: false, rows }), { perFile: true, missing: ['sample_7.xy'] });
  assert.deepEqual(fileChemistryPlan({ searchMode: true, chosen: false, entered: true, rows }), { perFile: false, missing: [] }); // typed for all
  assert.deepEqual(fileChemistryPlan({ searchMode: true, chosen: true, entered: true, rows }), { perFile: true, missing: [] }); // typed ones fill the gaps
  assert.deepEqual(fileChemistryPlan({ searchMode: false, chosen: true, entered: false, rows }), { perFile: false, missing: [] }); // entered phases stay
  console.log('file chemistry plan ok');
}

// newest calibration of a profile, followed back through recalibrations
{
  const { newestCalibration } = await import('../src/dara/server/ui/src/components/submitHelpers.mjs');
  const details = {
    'user-a': { created_at: '2026-01-01T00:00:00Z', calibration: { source_profile: 'Aeris', passed: true } },
    'user-b': { created_at: '2026-03-01T00:00:00Z', calibration: { source_profile: 'user-a', passed: true } },
    'user-c': { created_at: '2026-02-01T00:00:00Z', calibration: { source_profile: 'Other', passed: true } },
    'user-d': { created_at: '2026-04-01T00:00:00Z' }, // registered, not calibrated
    'user-e': { created_at: '2026-05-01T00:00:00Z', calibration: { source_profile: 'Aeris', passed: false } }, // failed checks
    'user-f': { created_at: '2026-06-01T00:00:00Z', calibration: { source_profile: 'Other' } }, // before the checks
    'user-g': { created_at: '2026-01-01T00:00:00Z', calibration: { source_profile: 'Legacy' } },
  };
  assert.equal(newestCalibration('Aeris', details), 'user-b');
  assert.equal(newestCalibration('user-a', details), 'user-b'); // an older calibration moves to the newest
  assert.equal(newestCalibration('Other', details), 'user-c');
  assert.equal(newestCalibration('user-d', details), 'user-d');
  assert.equal(newestCalibration('Plain', details), 'Plain');
  assert.equal(newestCalibration('Aeris', {}), 'Aeris');
  assert.equal(newestCalibration('Legacy', details), 'Legacy'); // no passed calibration: keep the choice
  assert.equal(newestCalibration('user-e', details), 'user-b'); // a failed one moves to the newest passed one
  console.log('newest calibration ok');
}
