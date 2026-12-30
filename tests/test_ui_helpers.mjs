import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cautionBadgeStyle, cautionSortValue, cautionTagColor, cautionTooltip, cautionsBesideBanner, countCautions, sortCautions,
} from '../src/dara/server/ui/src/components/fitCautions.mjs';
import {
  adoptedLabel, adoptedRwp, formatFixed, phasesLabel, phasesTooltip, stateLabel, tasksQuery,
} from '../src/dara/server/ui/src/components/resultsList.mjs';
import {
  detailMessage, qualityAlertItems, qualityStatText, wavelengthMismatch,
} from '../src/dara/server/ui/src/components/dataQuality.mjs';

import {
  libraryOptionText, mpKeyTag, responseDetailText, validationText,
} from '../src/dara/server/ui/src/components/libraryHelpers.mjs';

assert.equal(adoptedRwp({ adopted_rwp: 21.1, best_rwp: 22.95 }), 21.1);
assert.equal(adoptedRwp({ best_rwp: 22.95 }), 22.95);
assert.equal(adoptedRwp(undefined), undefined);

// --- fit cautions -----------------------------------------------------------
const cautions = [
  { code: 'correlated_residuals', level: 'info', message: 'dw' },
  { code: 'poor_fit', level: 'warning', message: 'poor' },
  { code: 'missing_peaks_remain', level: 'info', message: 'missing' },
  { code: 'lattice_at_bound', level: 'warning', message: 'lattice' },
];
assert.deepEqual(sortCautions(cautions).map(item => item.code),
  ['poor_fit', 'lattice_at_bound', 'correlated_residuals', 'missing_peaks_remain']);
assert.deepEqual(sortCautions(undefined), []);
assert.deepEqual(countCautions(cautions), { total: 4, warnings: 2, info: 2 });
assert.deepEqual(countCautions([]), { total: 0, warnings: 0, info: 0 });
assert.equal(countCautions(undefined), null);
assert.equal(cautionTagColor(cautions), 'orange');
assert.equal(cautionTagColor([cautions[0]]), 'default');
assert.equal(cautionTagColor(undefined), 'default');
assert.equal(cautionBadgeStyle(undefined), null);
assert.equal(cautionBadgeStyle([]).background, '#f0f2ee');
const greenChannel = style => Number(/rgb\(\d+,\s*(\d+),\s*\d+\)/.exec(style.background)[1]);
const infoOne = cautionBadgeStyle([{ level: 'info' }]);
const warnTwo = cautionBadgeStyle([{ level: 'warning' }, { level: 'warning' }]);
const warnFour = cautionBadgeStyle(Array.from({ length: 4 }, () => ({ level: 'warning' })));
const warnSix = cautionBadgeStyle(Array.from({ length: 6 }, () => ({ level: 'warning' })));
assert.ok(greenChannel(infoOne) > greenChannel(warnTwo));
assert.ok(greenChannel(warnTwo) > greenChannel(warnFour));
assert.ok(greenChannel(warnFour) > greenChannel(warnSix));
assert.equal(cautionTooltip(cautions), 'poor\nlattice\ndw\nmissing');
assert.ok(cautionSortValue(cautions) > cautionSortValue([cautions[0]]));
assert.ok(cautionSortValue([cautions[0]]) > cautionSortValue([]));
assert.equal(cautionSortValue(undefined), Infinity);

// --- results list -----------------------------------------------------------
assert.equal(formatFixed(6.2634), '6.26');
assert.equal(formatFixed(null), '—');
assert.equal(formatFixed(undefined), '—');
assert.equal(formatFixed(NaN), '—');
assert.deepEqual(adoptedLabel('best'), { text: 'v1', title: 'Automatic fit (v1) adopted' });
assert.equal(adoptedLabel(2).text, '#3');
assert.equal(adoptedLabel(0).text, '#1');
assert.equal(adoptedLabel(null), null);
assert.equal(adoptedLabel(undefined), null);
const summary = { final_phase_labels: ['Anatase', 'Rutile', 'A', 'B', 'C'], final_phases: ['x', 'y'] };
assert.equal(phasesLabel(summary), 'Anatase, Rutile, A, … (+2)');
assert.equal(phasesLabel(summary, 10), 'Anatase, Rutile, A, B, C');
assert.equal(phasesLabel({ final_phase_labels: [] }), null);
assert.equal(phasesLabel(null), null);
assert.equal(phasesTooltip(summary), 'x\ny');
assert.equal(phasesTooltip({}), null);
assert.equal(phasesTooltip({ final_phases: ['ZnO_186_(cod_9004178)'], phases: [{ label: 'ZnO, P63mc',
  provenance: { label: 'Experimental structure (COD 9004178)' } }] }), 'ZnO, P63mc — Experimental structure (COD 9004178)');
assert.equal(tasksQuery({ page: 2, limit: 10 }), 'page=2&limit=10');
assert.equal(tasksQuery({ page: 1, limit: 25, state: 'FIZZLED,CANCELLED' }), 'page=1&limit=25&state=FIZZLED%2CCANCELLED');
assert.equal(tasksQuery({ page: 1, limit: 25, user: 'a b', name: 'BiFeO3 (x)', selected: [3, 4] }),
  'page=1&limit=25&user=a%20b&name=BiFeO3%20(x)&selected=3,4');

// --- data quality -----------------------------------------------------------
const inspection = {
  load_warnings: ['2 comment lines skipped'],
  quality_checks: [
    { code: 'coarse_step', level: 'warning', message: 'step' },
    { code: 'not_counts', level: 'info', message: 'counts' },
  ],
};
assert.deepEqual(qualityAlertItems(inspection), [
  { type: 'warning', message: 'step' },
  { type: 'info', message: 'counts' },
  { type: 'info', message: 'Reading note: 2 comment lines skipped' },
]);
assert.deepEqual(qualityAlertItems(null), []);
assert.equal(qualityStatText({ median_step: 0.02, span: 70, snr_db: 47.3 }), 'step 0.020°, span 70.0°, SNR ≈ 47 dB');
assert.equal(qualityStatText({ median_step: null, span: null, snr_db: null }), null);
assert.equal(qualityStatText(undefined), null);
assert.equal(wavelengthMismatch({ code: 'wavelength_mismatch', message: 'm' }).message, 'm');
assert.equal(wavelengthMismatch('text'), null);
assert.equal(detailMessage('plain'), 'plain');
assert.equal(detailMessage({ message: 'obj' }), 'obj');
assert.equal(detailMessage(undefined, 'fallback'), 'fallback');

// --- reference library and MP key status -----------------------------------------------
assert.equal(libraryOptionText({ formula: 'ZnO', spacegroup_number: 186, filename: 'zno.cif' }), 'ZnO (SG 186) — zno.cif');
assert.equal(libraryOptionText({ filename: 'x.cif' }), 'Unknown formula (SG ?) — x.cif');
assert.equal(validationText([{ code: 'a', message: 'one' }, { message: 'two' }, 'three']), 'one\ntwo\nthree');
assert.equal(validationText(undefined), '');
assert.equal(mpKeyTag(null), null);
assert.equal(mpKeyTag({ configured: false }).color, 'orange');
assert.equal(mpKeyTag({ configured: false }).text, 'MP key not configured');
// how an analyst enters a key: Settings link hint fallback, or server-supplied key_hint
const sourceHint = 'Set your API key in Settings › Materials Project API key…';
const installedHint = 'Close DARA, then run "C:\\Users\\a\\AppData\\Local\\Programs\\DARA\\DARA.exe" --set-api-key in Windows Run (Win+R).';
assert.equal(mpKeyTag({ configured: false }).tooltip, sourceHint);
assert.equal(mpKeyTag({ configured: false, key_hint: installedHint }).tooltip, installedHint);
assert.deepEqual(mpKeyTag({ configured: true, valid: true, checked_at: null, key_hint: installedHint }), { text: 'MP key valid', color: 'green', tooltip: null });
// rejected key appends key_hint; unreachable network keeps its own sentence without key_hint
assert.deepEqual(mpKeyTag({ configured: true, valid: false, error: 'The Materials Project rejected this API key.', key_hint: sourceHint }),
  { text: 'MP key rejected', color: 'red', tooltip: `The Materials Project rejected this API key. ${sourceHint}` });
assert.deepEqual(mpKeyTag({ configured: true, valid: false, error: 'The Materials Project rejected this API key.', key_hint: installedHint }),
  { text: 'MP key rejected', color: 'red', tooltip: `The Materials Project rejected this API key. ${installedHint}` });
assert.deepEqual(mpKeyTag({ configured: true, valid: false, error: 'The Materials Project rejected this API key.' }),
  { text: 'MP key rejected', color: 'red', tooltip: `The Materials Project rejected this API key. ${sourceHint}` });
const unreachable = 'Could not reach the Materials Project. Check the internet connection, then press Re-check.';
assert.deepEqual(mpKeyTag({ configured: true, valid: null, error: unreachable, key_hint: installedHint }),
  { text: 'MP key not verified', color: 'default', tooltip: unreachable });
assert.equal(mpKeyTag({ configured: true, valid: null, error: null }).text, 'MP key not verified');
assert.equal(mpKeyTag({ configured: true, valid: null, error: null }).tooltip, 'The key could not be checked (offline?).');
const fakeResponse = (status, body) => ({ status, json: async () => { if (body === undefined) throw new Error('no json'); return body; } });
assert.equal(await responseDetailText(fakeResponse(409, { detail: { message: 'Already in library', id: 'x' } })), 'Already in library');
assert.equal(await responseDetailText(fakeResponse(413, { detail: 'File too large' })), 'File too large');
assert.equal(await responseDetailText(fakeResponse(500)), 'Request failed (HTTP 500)');

// A caution is left out beside the banner only when one of the banner's reasons states it.
const bannerCautions = [
  { code: 'mass_balance', severity: 'info', message: 'Mass balance' },
  { code: 'minor_unexplained_peaks', severity: 'info', message: 'Minor peaks' },
  { code: 'poor_fit', severity: 'warning', message: 'Poor fit' },
];
const bannerReasons = ['Mass balance: Phase fractions imply Bi:V = 0.05:0.95, but ….', '2 minor unexplained peaks (up to 1.9% of the strongest peak) do not affect the verdict.'];
assert.deepEqual(cautionsBesideBanner(bannerCautions, true, bannerReasons).map(item => item.code), ['poor_fit']);
assert.equal(cautionsBesideBanner(bannerCautions, false).length, 3);
assert.deepEqual(cautionsBesideBanner(bannerCautions, true, [...bannerReasons, 'GOF is 7.20.']), [], 'the banner already states the residuals');
// Reasons cut by the server's cap of four are not stated: those cautions stay in the list.
assert.deepEqual(cautionsBesideBanner(bannerCautions, true, ['Weak evidence for X.', '3 reference structure(s) timed out during screening.']).length, 3);
assert.deepEqual(cautionsBesideBanner([{ code: 'missing_peaks_remain' }, { code: 'instrument_lines' }], true,
  ['1 significant unexplained peak at 26.50° (5.4% of the strongest peak).', '1 weak peak matches a Cu Kβ line of a strong reflection.']), []);

assert.equal(stateLabel('READY'), 'Queued');
assert.equal(stateLabel('FIZZLED'), 'Failed');
assert.equal(stateLabel('SOMETHING'), 'SOMETHING');

console.log('UI helper tests passed');

import { noFitHints } from '../src/dara/server/ui/src/components/resultsList.mjs';

{
  const settings = { analysis_mode: 'elemental', elements: ['Al', 'Nb'], candidate_prefilter: true, use_cod: true, use_mp: true, mp_e_hull_cutoff: 0.05 };
  const hints = noFitHints(settings, { candidate_summary: { after: 79 }, search_summary: { screening_results_retained: 0 } });
  assert.match(hints[0], /None of the 79 candidate references/);
  assert(hints.some(text => /no O/.test(text)) && hints.some(text => /pre-filter/.test(text)) && hints.some(text => /E_hull/.test(text)));
  const plain = noFitHints({ analysis_mode: 'elemental', elements: ['Fe', 'O'], use_cod: true, use_mp: false }, {});
  assert.equal(plain.length, 1, 'only the general note when nothing in the settings stands out');
  console.log('no-fit hints ok');
}

test('results list: identification tasks are left out of fit-only actions', async () => {
  const { fitTaskIds, isIdentificationEntry } = await import('../src/dara/server/ui/src/components/resultsList.mjs');
  const tasks = [{ fw_id: 121, summary: { analysis_mode: 'identification' } }, { fw_id: 120, summary: { analysis_mode: 'known_mixture' } }];
  assert.equal(isIdentificationEntry(tasks[0]), true);
  assert.equal(isIdentificationEntry(tasks[1]), false);
  assert.deepEqual(fitTaskIds([120, 121, 99], tasks), { ids: [120, 99], skipped: [121] });
});

test('uploadLibraryCifs handles multi-upload, 409 reuse, and errors', async () => {
  const { uploadLibraryCifs } = await import('../src/dara/server/ui/src/components/libraryHelpers.mjs');
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, form: init.body });
    const f = init.body.get('file');
    if (f.name === 'new.cif') return { ok: true, status: 200, json: async () => ({ id: 'id-new' }) };
    if (f.name === 'dup.cif') return { ok: false, status: 409, json: async () => ({ detail: { id: 'id-dup', message: 'Duplicate' } }) };
    return { ok: false, status: 400, json: async () => ({ detail: 'Invalid CIF' }) };
  };
  const files = [new File(['a'], 'new.cif'), new File(['b'], 'dup.cif'), new File(['c'], 'bad.cif')];
  const res = await uploadLibraryCifs(files, { api: '/api', fetchImpl: fakeFetch });
  assert.equal(calls.length, 3);
  assert.deepEqual(res.ids, ['id-new', 'id-dup']);
  assert.deepEqual(res.added.map(x => x.id), ['id-new']);
  assert.deepEqual(res.reused.map(x => x.id), ['id-dup']);
  assert.deepEqual(res.errors, [{ filename: 'bad.cif', message: 'Invalid CIF' }]);
});

test('structureLibrary parseElements uses exact symbol rules (CO is rejected)', async () => {
  const { parseElements } = await import('../src/dara/server/ui/src/components/structureLibrary.mjs');
  assert.deepEqual(parseElements('Fe, O'), ['Fe', 'O']);
  assert.deepEqual(parseElements('CO'), []);
});
