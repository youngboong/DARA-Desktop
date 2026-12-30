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
  // a number left blank runs with its default: not a change
  assert.deepEqual(advancedChanges({ screening_timeout_s: null, mp_e_hull_cutoff: null, max_mp_structures: null, max_analysis_minutes: null }), []);
  assert.deepEqual(advancedChanges({ screening_timeout_s: 600 }), ['screening limit']);
  assert.deepEqual(advancedChanges({ use_cod: false, use_mp: false, max_analysis_minutes: 30 }), ['COD off', 'MP off', 'time limit']);
  assert.deepEqual(advancedChanges({ mp_e_hull_cutoff: 0.1, candidate_prefilter: false }), ['E-hull cutoff', 'pre-filter off']);
  assert.deepEqual(advancedChanges({}, { ...controls, orientation: 'SPHAR4' }, controls), ['refinement controls']);
  assert.deepEqual(advancedChanges({ library_cif_ids: ['a'], additional_phases: [{}], reuse_additional_cifs: false }),
    ['library CIFs', 'additional CIFs', 'saved CIFs not reused']);
  console.log('advanced changes ok');
}

import { checkElements, previewShape, previewTicks, readRecentElements, rememberElements } from '../src/dara/server/ui/src/components/submitHelpers.mjs';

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
  // the common start ends at a separator, never inside a number or a word
  assert.equal(batchName(['V2O5_0p3015-TiO2_600C.xrdml', 'V2O5_0p4005-NiO_600C.xrdml']), 'V2O5');
  assert.equal(batchName(['sample_300C.xy', 'sample_350C.xy']), 'sample');
  assert.equal(batchName(['ZnO_1.xy', 'ZnO_10.xy']), 'ZnO');
  assert.equal(batchName(['NCM811_a.xy', 'NCM622_b.xy']), 'Batch of 2 files');
  assert.equal(batchName(['CuO-MnO_800C_60min.xrdml']), 'CuO-MnO_800C_60min', 'one file: its own name');
  assert.equal(batchName(['CuO-MnO_800C_60min.xrdml', 'CuO-MnO_900C_60min.xrdml']), 'CuO-MnO');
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

{
  const {
    clonedChemistry, keptRequired, mustRequest, pickerChemistry,
  } = await import('../src/dara/server/ui/src/components/submitHelpers.mjs');
  // Entered elements default to not required; explicit required marks follow edits and clones.
  assert.deepEqual(pickerChemistry({ allowed: ['Cr', 'Mn', 'O'], required: ['Cr'] }), { elements: ['Cr', 'Mn', 'O'], required: ['Cr'] });
  assert.deepEqual(pickerChemistry({ allowed: ['Cr', 'Mn', 'O'], required: ['Cr', 'Fe'] }), { elements: ['Cr', 'Mn', 'O'], required: ['Cr'] });
  const req = ['Mn', 'O'];
  assert.deepEqual(keptRequired(req, ['Cr', 'O']), ['O']);
  assert.equal(keptRequired(req, ['Mn', 'O', 'Cr']), req);
  // Cloned identification restores saved must_elements; empty or non-identification starts with none required.
  const stored = { analysis_mode: 'identification', elements: ['Bi', 'Nb', 'O'] };
  assert.deepEqual(clonedChemistry({ ...stored, must_elements: ['Bi', 'O'] }), { required: ['Bi', 'O'] });
  assert.deepEqual(clonedChemistry(stored), { required: [] });
  assert.deepEqual(clonedChemistry({ analysis_mode: 'known_mixture', elements: ['Bi', 'O'], must_elements: ['Bi'] }), { required: [] });
  assert.deepEqual(clonedChemistry(undefined), { required: [] });
  // Search-match request sends only explicitly required elements (default none, auto fallback off).
  assert.deepEqual(mustRequest({ symbols: ['Cr', 'Mn', 'O'] }), { must: [], auto: false });
  assert.deepEqual(mustRequest({ symbols: ['Cr', 'Mn', 'O'], required: ['Cr'] }), { must: ['Cr'], auto: false });
  assert.deepEqual(mustRequest({ symbols: ['Cr', 'Mn', 'O'], required: ['Fe'] }), { must: [], auto: false });
  assert.deepEqual(mustRequest({ symbols: ['O'], required: ['O'], chemistry: { elements: ['Li', 'Co', 'O'] } }), { must: [], auto: false });
  console.log('required elements ok');
}

{
  // Elements left blank: those of the formulas, read as the server reads them.
  const { formulaElements, formulaSymbols } = await import('../src/dara/server/ui/src/components/submitHelpers.mjs');
  assert.deepEqual(formulaSymbols('La(OH)3'), ['La', 'O', 'H']);
  assert.deepEqual(formulaSymbols('TiO2:0.2G'), ['Ti', 'O'], 'the amount is not part of the formula');
  assert.deepEqual(formulaElements('Cr2O3, MnO'), ['Cr', 'O', 'Mn']);
  assert.deepEqual(formulaElements('2 TiO2, BaCO3:0.5MOL'), ['Ti', 'O', 'Ba', 'C']);
  assert.deepEqual(formulaElements('MmO, TiO2'), [], 'a symbol outside the element table: left to the server');
  assert.deepEqual(formulaElements(''), []);
  assert.deepEqual(formulaElements(undefined), []);
  console.log('formula elements ok');
}

{
  // A formula with a symbol that is not an element is named, in the server's words (formulaError)
  const { formulaError } = await import('../src/dara/server/ui/src/components/submitHelpers.mjs');
  assert.equal(formulaError('MnCr2O4, MmO'), 'MmO: Mm is not an element.');
  assert.equal(formulaError('Xx2O3'), 'Xx2O3: Xx is not an element.');
  assert.equal(formulaError('2 TiO2, Lo2CO3:0.5g'), 'Lo2CO3: Lo is not an element.', 'without the amount');
  assert.equal(formulaError('3*Zm2O3'), 'Zm2O3: Zm is not an element.', 'without the coefficient');
  assert.equal(formulaError('Mno'), 'Mno: Mno is not an element.', 'a symbol runs to the next capital, as on the server');
  assert.equal(formulaError('mno'), 'mno: mno is not an element.', 'all lower-case entry refused');
  assert.equal(formulaError('MnCr2O4, mno'), 'mno: mno is not an element.');
  assert.equal(formulaError('Mn2o3'), 'Mn2o3: o is not an element.', 'lower-case symbol after digit refused');
  assert.equal(formulaError('si'), 'si: si is not an element.');
  assert.equal(formulaError('In2O3, La(OH)3, 2 TiO2, BaCO3:0.5mol, Li1.5CoO2'), null);
  assert.equal(formulaError('D2O, T2O'), null, 'hydrogen isotopes, as the server reads them');
  assert.equal(formulaError(''), null);
  assert.equal(formulaError(undefined), null);
  console.log('formula check ok');
}

{
  // Server error details as text: a FastAPI validation list reads "field: message", never JSON (detailMessage)
  const { detailMessage, readFailure } = await import('../src/dara/server/ui/src/components/submitHelpers.mjs');
  const list = [
    { type: 'float_parsing', loc: ['body', 'mp_e_hull_cutoff'], msg: 'Input should be a valid number, unable to parse string as a number', input: 'null' },
    { type: 'int_parsing', loc: ['body', 'max_mp_structures'], msg: 'Input should be a valid integer', input: 'null' },
  ];
  assert.equal(detailMessage(list, 'fallback'),
    'mp_e_hull_cutoff: Input should be a valid number, unable to parse string as a number; max_mp_structures: Input should be a valid integer');
  assert.equal(detailMessage([{ loc: ['body', 'excluded_ranges', 0, 1], msg: 'too large' }]), 'excluded_ranges.0.1: too large');
  assert.equal(detailMessage([{ loc: ['body'], msg: 'Field required' }]), 'Field required');
  assert.equal(detailMessage([{ msg: 'no place' }, { other: 1 }, null]), 'no place');
  assert.equal(detailMessage([], 'fallback'), 'fallback');
  assert.equal(detailMessage([{ other: 1 }], 'fallback'), 'fallback');
  assert.equal(detailMessage('plain', 'fallback'), 'plain');
  assert.equal(detailMessage({ message: 'obj' }), 'obj');
  assert.equal(detailMessage({ code: 'x' }, 'fallback'), 'fallback');
  assert.equal(detailMessage(undefined, 'fallback'), 'fallback');
  // An unreadable file: the reason without the words its alert already carries, capitalised
  assert.equal(readFailure('Could not read pattern: notpattern.txt: no numeric data found.', 'notpattern.txt'), 'No numeric data found.');
  assert.equal(readFailure('Could not read pattern: unsupported format', 'a.raw'), 'Unsupported format');
  assert.equal(readFailure('Failed to fetch', 'a.xy'), 'Failed to fetch');
  assert.equal(readFailure('The AUTRIX server did not answer.', 'a.xy'), 'The AUTRIX server did not answer.');
  console.log('server detail text ok');
}

{
  // Arrow keys in the periodic table: the nearest cell in the same row or column, gaps passed over.
  const { pickerNeighbour } = await import('../src/dara/server/ui/src/components/submitHelpers.mjs');
  const cells = [['H', 1, 1], ['He', 1, 18], ['Li', 2, 1], ['Be', 2, 2], ['B', 2, 13], ['Na', 3, 1], ['Ba', 6, 2], ['Hf', 6, 4],
    ['Rf', 7, 4], ['La', 8, 4], ['Ce', 8, 5], ['Ac', 9, 4]];
  assert.equal(pickerNeighbour(cells, 'H', 'ArrowRight'), 'He');
  assert.equal(pickerNeighbour(cells, 'He', 'ArrowLeft'), 'H');
  assert.equal(pickerNeighbour(cells, 'Be', 'ArrowRight'), 'B');
  assert.equal(pickerNeighbour(cells, 'H', 'ArrowDown'), 'Li');
  assert.equal(pickerNeighbour(cells, 'Na', 'ArrowUp'), 'Li');
  assert.equal(pickerNeighbour(cells, 'Ba', 'ArrowRight'), 'Hf', 'over the lanthanide marker');
  assert.equal(pickerNeighbour(cells, 'Rf', 'ArrowDown'), 'La', 'into the lanthanide row');
  assert.equal(pickerNeighbour(cells, 'Ac', 'ArrowUp'), 'La');
  assert.equal(pickerNeighbour(cells, 'H', 'ArrowUp'), null);
  assert.equal(pickerNeighbour(cells, 'La', 'ArrowLeft'), null);
  assert.equal(pickerNeighbour(cells, 'Be', 'ArrowUp'), null, 'nothing above in its column');
  assert.equal(pickerNeighbour(cells, 'H', 'Enter'), null);
  assert.equal(pickerNeighbour(cells, 'Xx', 'ArrowDown'), null);
  console.log('picker keys ok');
}

{
  // Recent set key (RS16), 2θ range check and summary (RS14), Run card rule text (RS4/F1), and popup Tab exit (RG9)
  const {
    elementRuleNote, rangeError, rangeSummaryText, setKey, tabLeavesStops,
  } = await import('../src/dara/server/ui/src/components/submitHelpers.mjs');
  assert.equal(setKey(['O', 'Cr', 'Mn']), setKey(['Cr', 'Mn', 'O']));
  assert.notEqual(setKey(['Cu', 'O', 'Mn']), setKey(['Cr', 'O', 'Mn']));

  const measured = { min: 9.9, max: 100.1, text: '9.9–100.1°' };
  assert.equal(rangeError(null, null, measured), null);
  assert.equal(rangeError(20, 80, measured), null);
  assert.equal(rangeError(80, 20, measured), 'End angle must exceed start angle.');
  assert.equal(rangeError(105, null, measured), 'Outside the measured range 9.9–100.1°.');
  assert.equal(rangeError(150, 170, measured), 'Outside the measured range 9.9–100.1°.');
  assert.equal(rangeError(null, 5, measured), 'Outside the measured range 9.9–100.1°.');
  assert.equal(rangeError(null, 80, measured), null);
  assert.equal(rangeSummaryText(null, null, measured), null);
  assert.equal(rangeSummaryText(20, 80, measured), '2θ 20–80°');
  assert.equal(rangeSummaryText(20, null, measured), '2θ from 20°');
  assert.equal(rangeSummaryText(null, 80, measured), '2θ up to 80°');
  assert.equal(rangeSummaryText(105, null, measured), null, 'outside measured range is omitted');
  assert.equal(rangeSummaryText(150, 170, measured), null);
  assert.equal(rangeSummaryText(80, 20, measured), null);

  assert.equal(elementRuleNote({ searchOnly: true, required: [] }), '');
  assert.equal(elementRuleNote({ searchOnly: true, required: ['Cr'] }), ' (required: Cr)');
  assert.equal(elementRuleNote({ searchOnly: true, required: ['Cr', 'Mn'] }), ' (required: Cr, Mn)');
  assert.equal(elementRuleNote({ searchOnly: false, required: [] }), '');
  assert.equal(elementRuleNote({ searchOnly: false, required: ['Cr'] }), ' (required in Search-match: Cr)');
  assert.equal(elementRuleNote({ searchOnly: false, seriesMode: true, required: ['Cr'] }), '');

  const a = {}; const b = {}; const box = {};
  assert.equal(tabLeavesStops([a, b], a, false), false);
  assert.equal(tabLeavesStops([a, b], a, true), true);
  assert.equal(tabLeavesStops([a, b], b, false), true);
  assert.equal(tabLeavesStops([a, b], b, true), false);
  assert.equal(tabLeavesStops([a], a, false), true);
  assert.equal(tabLeavesStops([a], a, true), true);
  assert.equal(tabLeavesStops([a], box, false), false);
  assert.equal(tabLeavesStops([a], box, true), true);
  assert.equal(tabLeavesStops([], box, false), true);
  console.log('u10a submit helpers ok');
}

// refinement control normalization and inherited base defaults
{
  const { normalizeNewControls, baseControlDefaults } = await import('../src/dara/server/ui/src/components/submitHelpers.mjs');
  assert.equal(normalizeNewControls(null), null);
  assert.deepEqual(normalizeNewControls({ lattice: 'inherit', lattice_percent: 2, orientation: 'SPHAR4', peak_width: 'refine' }),
    { lattice: 'inherit', lattice_percent: 2, orientation: 'inherit', peak_width: 'inherit' });
  assert.deepEqual(normalizeNewControls({ lattice: 'fixed', lattice_percent: 2, orientation: 'SPHAR2', peak_width: 'instrument_only' }),
    { lattice: 'fixed', lattice_percent: 2, orientation: 'SPHAR2', peak_width: 'instrument_only' });
  assert.deepEqual(baseControlDefaults(null),
    { orientation: 'SPHAR4', peakWidth: 'refine', latticeFixed: false, latticeLabel: 'Default (±2 %)' });
  assert.deepEqual(baseControlDefaults({ gewicht: '0_0', k1: 'fixed', k2: 'fixed', b1: 'fixed', lattice_range: 'fixed' }),
    { orientation: 'isotropic', peakWidth: 'instrument_only', latticeFixed: true, latticeLabel: 'Fixed, 0 % (default)' });
  assert.deepEqual(baseControlDefaults({ gewicht: 'SPHAR2', k1: 'fixed', k2: '0_0^0.001', b1: 'fixed', lattice_range: 0.03 }),
    { orientation: 'SPHAR2', peakWidth: 'refine', latticeFixed: false, latticeLabel: 'Default (±3 %)' });
  console.log('refinement control helpers ok');
}
