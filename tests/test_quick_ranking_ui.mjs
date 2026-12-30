import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_REFINE, SORTERS, assignColors, combinationText, defaultSelection, flagTags, latticePercent, overlayTraces, percent,
  pollDelay, poolText, progressText as rankingProgress, rankingRows, unrankedRows, refineSelection, requestKey, rowKeyAction, sourceInfo,
  toggleKey, signed, selectionMarks, WEAK_SHARE, LARGE_CELL_SHIFT, othersText, NO_ANSWER, EXPIRED, statusFailureText, retryable, formulaNeeds,
  elementsButtonText, elementsMeta, searchEmptyText, hklText, explainedRows, notRestoredText, analysedRange, outsideAnalysed, analysedShapes,
  CELL_SHIFT_HELP, fittedShiftText, shiftLimitTag, shiftLimitCaution, logLowerBound, selectedAlternativePairs,
} from '../src/dara/server/ui/src/components/quickRanking.mjs';
import { SERVER_DOWN } from '../src/dara/server/ui/src/components/versions.mjs';
import { PLOT_EXCLUDED } from '../src/dara/server/ui/src/components/plotTheme.mjs';
import {
  durationText, jobOutcome, parseElements, progressPercent, progressText, remainingRows, sizeText,
} from '../src/dara/server/ui/src/components/structureLibrary.mjs';

const response = {
  status: 'done',
  elapsed_s: 1.234,
  pool: { rows: 60, cached: 55, missing_cif: 3, simulated: 2, sources: { cod: 50, mp: 4 }, candidates: 54 },
  profile: { two_theta: [10, 20, 30], net: [0, 5, 1] },
  ranking: [
    { rank: 1, formula: 'Y2O3', spacegroup: 206, spacegroup_symbol: 'Ia-3', source: 'cod:1513300', score: 0.3408,
      explained: 0.35, matched: 5, expected: 5, lattice_scale: 0.997, flags: ['polymorph', 'picked'], duplicates: 2,
      sticks: [[29.1, 120.5], [33.8, 30]] },
    { rank: 2, formula: 'YFeO3', spacegroup: 62, source: 'mp:mp-1', score: 0.31, explained: 0.32, matched: 11,
      expected: 11, lattice_scale: 1.004, flags: ['picked', 'weak', 'variant of Y2O3', 'theoretical'], duplicates: 0,
      sticks: [[32.0, 50]] },
    { rank: 3, formula: 'Fe2O3', spacegroup: 167, source: 'cod:2108027', score: 0.17, explained: 0.18, matched: 11,
      expected: 11, lattice_scale: 1.0, flags: [], duplicates: 0, sticks: [] },
  ],
  combination: [
    { step: 1, formula: 'Y2O3', source: 'cod:1513300', gain: 0.346, weak: false },
    { step: 2, formula: 'YFeO3', source: 'mp:mp-1', gain: 0.05, weak: true },
  ],
};

// display strings
assert.equal(percent(0.3408), '34 %');
assert.equal(percent(undefined), '—');
assert.equal(latticePercent(0.997), '−0.3 %', 'U+2212, the minus a person reads');
assert.equal(latticePercent(1.004), '+0.4 %');
assert.equal(latticePercent(1.0), '0.0 %');
assert.equal(signed(-1.84), '−1.8');
assert.equal(signed(0.04), '0.0', 'rounds to zero: no sign');
assert.equal(signed(0.3, 3), '+0.300');
assert.equal(signed(undefined), '—');
assert.deepEqual(sourceInfo('cod:1513300'), { label: 'COD 1513300', url: 'https://www.crystallography.net/cod/1513300.html' });
assert.equal(sourceInfo('mp:mp-1').label, 'MP mp-1');
assert.deepEqual(sourceInfo('lib:abc123456789', 'NaCl.cif'), { label: 'CIF: NaCl.cif', url: null });
assert.deepEqual(sourceInfo('lib:abc123456789'), { label: 'CIF abc12345', url: null });
assert.deepEqual(flagTags(['weak', 'picked', 'variant of Y2O3', 'other']).map(tag => tag.color), ['review', 'accent', 'default', 'default']);
assert.deepEqual(flagTags(['picked', 'weak']).map(tag => tag.label), ['suggested', 'weak'], 'the suggestion\'s pick, not the analyst\'s');
assert.deepEqual(flagTags(['picked', 'weak']).map(tag => tag.title), [
  'Included in the automatic phase suggestion',
  'Minor share of net intensity',
]);
assert.deepEqual(flagTags(['variant of Y2O3']), [{ label: 'variant', color: 'default', variantOf: 'Y2O3', title: 'Variant of Y2O3' }]);

const rows = rankingRows(response);
assert.equal(rows[0].key, 'cod:1513300');
assert.equal(rows[0].peaksText, '5/5');
assert.equal(rows[0].spacegroupText, 'Ia-3 (206)');
assert.equal(rows[1].spacegroupText, 62, 'no symbol: the number');
assert.equal(rows[0].scoreText, '34 %');
assert.deepEqual(rankingRows(null), []);
// the fitted 2θ shift, a quiet tag when it sits on the edge of its window; the other records of the structure
const shifted = rankingRows({ ranking: [{ ...response.ranking[0], shift: -0.3, shift_at_limit: true,
  sources: ['cod:1513300', 'cod:1', 'mp:mp-2'], duplicates: 3 }] })[0];
assert.equal(shifted.shiftText, '−0.300°');
const atLimit = shifted.tags.find(tag => tag.label === '2θ shift at limit');
assert.equal(atLimit.color, 'default', 'common on real data: it must not shout');
assert.match(atLimit.title, /−0\.300°/);
assert.equal(rows[0].shiftText, null, 'no shift in the answer: none shown');
assert.ok(!rows[0].tags.some(tag => tag.label === '2θ shift at limit'));
// the same helpers write the identification page's Cell shift column (phases[].shift, phases[].shift_at_limit)
assert.equal(fittedShiftText(0.3), '+0.300°');
assert.equal(fittedShiftText(-0.15), '−0.150°');
assert.equal(fittedShiftText(undefined), null);
assert.deepEqual(shiftLimitTag({ shift: 0.3, shift_at_limit: true }), { label: '2θ shift at limit', color: 'default',
  title: 'The fitted 2θ shift (+0.300°) is at the edge of its window: the pattern may be displaced further.' });
assert.equal(shiftLimitTag({ shift_at_limit: true }).title, 'The fitted 2θ shift is at the edge of its window: the pattern may be displaced further.');
assert.equal(shiftLimitTag({ shift: 0.3, shift_at_limit: false }), null);
assert.equal(shiftLimitTag(null), null);
assert.equal(CELL_SHIFT_HELP, 'How far the reference cell was scaled to fit the peaks');
// when at least half of ranked rows (2+ rows) hit the 2θ shift limit, one workspace caution replaces the per-row tags
const manyAtLimit = {
  ranking: [
    { ...response.ranking[0], source: 'cod:1', shift: 0.3, shift_at_limit: true },
    { ...response.ranking[1], source: 'cod:2', shift: 0.3, shift_at_limit: true },
    { ...response.ranking[2], source: 'cod:3', shift: 0.05, shift_at_limit: false },
  ],
};
assert.equal(shiftLimitCaution(manyAtLimit), 'Fitted 2θ shift at its limit (+0.30°) for most phases: specimen displacement is likely.');
assert.ok(rankingRows(manyAtLimit).every(row => !row.tags.some(tag => tag.label === '2θ shift at limit')), 'caution replaces per-row tags');
assert.equal(shiftLimitCaution({ ranking: [
  { ...response.ranking[0], source: 'cod:1', shift: -0.3, shift_at_limit: true },
  { ...response.ranking[1], source: 'cod:2', shift: -0.3, shift_at_limit: true },
] }), 'Fitted 2θ shift at its limit (−0.30°) for most phases: specimen displacement is likely.');
assert.equal(shiftLimitCaution({ ranking: [
  { ...response.ranking[0], source: 'cod:1', shift: 0.3, shift_at_limit: true },
  { ...response.ranking[1], source: 'cod:2', shift: -0.3, shift_at_limit: true },
] }), 'Fitted 2θ shift at its limit (±0.30°) for most phases: specimen displacement is likely.');
assert.equal(shiftLimitCaution({ ranking: [
  { ...response.ranking[0], source: 'cod:1', shift: 0.3, shift_at_limit: true },
  { ...response.ranking[1], source: 'cod:2', shift: 0.02, shift_at_limit: false },
  { ...response.ranking[2], source: 'cod:3', shift: 0.01, shift_at_limit: false },
] }), null, 'fewer than half: keep per-row tags');
assert.equal(shiftLimitCaution({ ranking: [{ ...response.ranking[0], shift: 0.3, shift_at_limit: true }] }), null, 'single row keeps its tag');
// one server-down sentence for the whole app
assert.equal(NO_ANSWER, SERVER_DOWN);
assert.equal(othersText(shifted), 'Same structure: COD 1, MP mp-2, 1 more record');
assert.equal(othersText(rows[0]), 'Same structure: 2 more records', 'no list from an older server: the count');
assert.equal(othersText(rows[2]), null);

assert.equal(combinationText(response.combination), 'Y2O3 + YFeO3 (weak)', 'phase names only: a gain is no amount');
const ranked = response.ranking.length;
const rankedText = `${ranked} phase${ranked === 1 ? '' : 's'} ranked`;
assert.equal(poolText(response), rankedText, 'the ranked rows on screen, not the pool size; no timing or cache counts');

// selection: weak picks are not ticked by default; refine keeps ranking order
assert.deepEqual(defaultSelection(response), ['cod:1513300']);
// the Selected list marks a weak or strongly shifted phase in words (it does not block saving)
assert.deepEqual(selectionMarks({ score: 0.02, lattice_scale: 0.982 }), ['weak: 2 % of intensity', 'large shift: −1.8 %']);
assert.deepEqual(selectionMarks({ score: 0.03, lattice_scale: 1.009 }), [], 'weak below 3 % of the intensity, a shift from 1 %');
assert.deepEqual(selectionMarks({ score: 0.5, lattice_scale: 1.01 }), ['large shift: +1.0 %']);
assert.deepEqual([WEAK_SHARE, LARGE_CELL_SHIFT], [0.03, 0.01]);
assert.deepEqual(rows[0].marks, []);
assert.deepEqual(selectionMarks({}), []);
assert.deepEqual(refineSelection(response, ['cod:2108027', 'cod:1513300']), {
  referenceIds: ['cod:1513300', 'cod:2108027'], formulas: ['Y2O3', 'Fe2O3'],
});
assert.equal(MAX_REFINE, 12);

// overlay: the net pattern and the previewed row's sticks only (the selected rows have lanes), sticks as vertical segments
const traces = overlayTraces(response, ['mp:mp-1', 'cod:1513300']);
assert.equal(traces.length, 1, 'nothing previewed: the pattern alone');
assert.equal(traces[0].name, 'Measured (background removed)');
assert.equal(traces[0].hoverinfo, 'none', 'no hover box; a click still answers');
const focusedSticks = overlayTraces(response, ['mp:mp-1', 'cod:1513300'], undefined, 'cod:1513300');
assert.equal(focusedSticks.length, 2);
assert.deepEqual(focusedSticks[1].x, [29.1, 29.1, null, 33.8, 33.8, null]);
assert.deepEqual(focusedSticks[1].y, [0, 120.5, null, 0, 30, null]);
assert.equal(focusedSticks[1].meta, 'sticks');
assert.deepEqual(overlayTraces(null, []), []);

// stable colours: a row keeps its colour when another is deselected; a new row takes a free colour
const colors = assignColors({}, ['a', 'b', 'c']);
assert.equal(new Set(Object.values(colors)).size, 3);
const fewer = assignColors(colors, ['a', 'c']);
assert.equal(fewer.c, colors.c);
assert.equal(assignColors(fewer, ['a', 'c', 'd']).d, colors.b, 'the freed colour is reused');
assert.equal(Object.keys(assignColors({}, Array.from({ length: 12 }, (_, i) => `k${i}`))).length, 12, 'more rows than colours');

// focused row: a dotted preview when not selected, in its own colour when selected; colours follow the map
const preview = overlayTraces(response, ['cod:1513300'], { 'cod:1513300': '#123456' }, 'cod:2108027');
assert.equal(preview.length, 2);
assert.equal(preview[1].line.dash, 'dot');
const shownRow = overlayTraces(response, ['cod:1513300'], { 'cod:1513300': '#123456' }, 'cod:1513300')[1];
assert.deepEqual([shownRow.line.color, shownRow.line.dash], ['#123456', undefined]);
// the preview is dotted in the colour the row takes when added
const { nextColor } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
assert.equal(preview[1].line.color, nextColor({ 'cod:1513300': '#123456' }));
assert.equal(nextColor(assignColors({}, ['a'])), assignColors({}, ['a', 'b']).b);
// on the background curve: no net pattern, each stick rises from the curve
const lifted = overlayTraces(response, ['cod:1513300'], {}, 'cod:1513300', { base: { two_theta: [0, 100], net: [10, 10] } });
assert.equal(lifted.length, 1);
assert.deepEqual(lifted[0].y, [10, 130.5, null, 10, 40, null]);
assert.equal(overlayTraces(response, [], {}, 'nope').length, 1);

// pool line: one count, the rows on screen (as on the Run card), then those without a structure
assert.equal(poolText({ ...response, pool: { ...response.pool, downloaded: 12, unavailable: 3 } }), rankedText);
assert.equal(poolText({ pool: { candidates: 1 }, ranking: [{ source: 'cod:1' }] }), '1 phase ranked');
const unranked = [{ source: 'cod:9', formula: 'LiO2', spacegroup: 58, reason: 'removed from COD' }];
assert.equal(poolText({ ...response, unranked }), `${rankedText}, +1 without structure`);
assert.deepEqual(unrankedRows({ unranked }).map(row => [row.key, row.sourceLabel, row.reason]), [['cod:9', 'COD 9', 'removed from COD']]);
assert.deepEqual(unrankedRows(null), []);
// an MP structure standing in for a COD entry says so
const standIn = rankingRows({ ranking: [{ ...response.ranking[0], source: 'mp:mp-2', stand_in_for: 'cod:1000002' }] })[0];
assert.ok(standIn.tags.some(tag => tag.label === 'instead of COD 1000002'));

// progress: phase and counts are optional; the elapsed time is not shown (old servers send only elapsed_s)
assert.equal(rankingProgress({ phase: 'downloading', done: 1200, total: 2000, elapsed_s: 8.4 }), 'Downloading structures, 1,200 of 2,000');
assert.equal(rankingProgress({ phase: 'simulating', total: 0, elapsed_s: 0.2 }), 'Simulating reference patterns');
assert.equal(rankingProgress({ elapsed_s: 3 }), 'Ranking candidates');
assert.equal(rankingProgress(undefined), 'Ranking candidates');

// sorting
const byRank = [...rows].sort(SORTERS.score).map(row => row.rank);
assert.deepEqual(byRank, [3, 2, 1]);
assert.deepEqual([...rows].sort(SORTERS.lattice).map(row => row.rank), [3, 1, 2]);
assert.deepEqual([...rows].sort(SORTERS.peaks).map(row => row.rank), [1, 2, 3], 'equal share: more peaks last');
assert.equal(SORTERS.lattice({}, {}), 0);
assert.equal(SORTERS.peaks({ matched: 0, expected: 0 }, { matched: 1, expected: 2 }) < 0, true);

// keyboard and selection
assert.equal(rowKeyAction('ArrowDown'), 'next');
assert.equal(rowKeyAction('ArrowUp'), 'previous');
assert.equal(rowKeyAction(' '), 'toggle');
assert.equal(rowKeyAction('Enter'), 'toggle');
assert.equal(rowKeyAction('Home'), 'first');
assert.equal(rowKeyAction('End'), 'last');
assert.equal(rowKeyAction('a'), null);
assert.deepEqual(toggleKey(['a', 'b'], 'a'), ['b']);
assert.deepEqual(toggleKey(['b'], 'a'), ['b', 'a']);
// the Elements button shows count + explicit required count; the header names elements quietly unless required is set
assert.equal(elementsButtonText(['Cr', 'Mn', 'O'], []), 'Elements (3)');
assert.equal(elementsButtonText(['Cr', 'Mn', 'O'], ['Cr', 'Mn', 'O']), 'Elements (3, 3 required)');
assert.equal(elementsButtonText(['Fe', 'O', 'Sr', 'C'], ['Fe', 'O', 'Sr', 'C'], { relaxed: true }), 'Elements (4, 4 required, not applied)');
assert.equal(elementsButtonText(['Cr', 'Mn', 'O'], ['Cr', 'Mn']), 'Elements (3, 2 required)');
assert.equal(elementsButtonText(['Cr', 'Mn', 'O'], ['Cr', 'Mn'], { relaxed: true }), 'Elements (3, 2 required, not applied)');
assert.equal(elementsButtonText(['Cr', 'Mn', 'O'], [], { relaxed: true }), 'Elements (3)');
assert.equal(elementsButtonText([], []), 'Elements');
assert.equal(elementsMeta(['Cr', 'Mn', 'O'], []), 'Cr, Mn, O');
assert.equal(elementsMeta(['Cu', 'Mn', 'O'], ['Cu', 'Mn', 'O'], { relaxed: true }), 'Cu, Mn, O (required, not applied: Cu, Mn, O)');
assert.equal(elementsMeta([], []), '');
assert.equal(elementsMeta(['Cr', 'Mn', 'O'], ['Cr', 'Mn']), 'Cr, Mn, O (required: Cr, Mn)');
assert.equal(elementsMeta(['Cr', 'Mn', 'O'], ['Cr', 'Mn'], { relaxed: true }), 'Cr, Mn, O (required, not applied: Cr, Mn)');
// Apply & re-rank says why it cannot run: an expected formula needs an element that is off
assert.equal(formulaNeeds(['CuO', 'MnO'], ['Mn', 'O']), 'CuO needs Cu');
assert.equal(formulaNeeds(['2 TiO2', 'Cu2O:0.2g'], ['O']), 'TiO2 needs Ti; Cu2O needs Cu', 'amounts and coefficients are no formula');
assert.equal(formulaNeeds(['D2O'], ['H', 'O']), null, 'D is hydrogen');
assert.equal(formulaNeeds([], ['O']), null);

// request identity: same inputs, same key; another file or value, another key
const file = { name: 'x.xy', size: 10, lastModified: 1 };
assert.equal(requestKey([['pattern_file', file], ['elements', '["Fe"]']]), requestKey([['pattern_file', { ...file }], ['elements', '["Fe"]']]));
assert.notEqual(requestKey([['pattern_file', file]]), requestKey([['pattern_file', { ...file, size: 11 }]]));
assert.notEqual(requestKey([['include_theoretical', 'true']]), requestKey([['include_theoretical', 'false']]));

assert.equal(pollDelay(0), 200); // the server long-polls 2 s: a short gap, no dead wait
assert.equal(pollDelay(10), 200);

// a failure in one sentence: what could not be done and what to do (never [object Object], Failed to fetch, a bare HTTP code or reason phrase)
assert.equal(statusFailureText(0, undefined, 'The residual'), NO_ANSWER);
assert.equal(statusFailureText(404, 'Unknown or expired search-match; start it again.', 'The residual'), EXPIRED);
assert.equal(statusFailureText(500, undefined, 'The residual'), 'The residual failed on the server. Try again; if it fails again, restart AUTRIX.');
assert.equal(statusFailureText(500, { code: 7 }, 'The residual'), 'The residual failed on the server. Try again; if it fails again, restart AUTRIX.');
assert.equal(statusFailureText(500, 'Internal Server Error', 'The search-match'), 'The search-match failed on the server. Try again; if it fails again, restart AUTRIX.');
assert.equal(statusFailureText(502, 'Bad Gateway', 'The search-match'), 'The search-match failed on the server. Try again; if it fails again, restart AUTRIX.');
assert.equal(statusFailureText(400, { message: 'CuO contains Cu: add it to the elements.' }, 'The search-match'), 'CuO contains Cu: add it to the elements.');
assert.equal(statusFailureText(422, [{ loc: ['body', 'selected'], msg: 'List should have at most 12 items' }], 'The residual'),
  'The residual was refused (selected: List should have at most 12 items).');
assert.deepEqual([0, 500, 503, 400, 404, 422].map(retryable), [true, true, true, false, false, false], 'a retry cures no refusal');
// an empty phase search: where it looked, what the index holds beyond it and the one action, the case rule
assert.deepEqual(searchEmptyText('NaCl', 0), ['No match among the structures on this computer.']);
assert.deepEqual(searchEmptyText('SiO2', 125), ['No match among the structures on this computer.',
  '125 more in the database index are not on this computer. Add their elements under Elements and re-rank: the search-match downloads the ones it ranks.']);
assert.equal(searchEmptyText('SIO2', 0)[1], 'Formulas are case-sensitive: SiO2, not SIO2.');
assert.equal(searchEmptyText('COD 1514113', 0).length, 1, 'an id is no formula');
assert.equal(searchEmptyText('O', 0).length, 1, 'one capital is a symbol');
// a clicked peak the selection explains says by which phase and line
assert.equal(hklText([3, 1, 1]), '(311)');
assert.equal(hklText([1, 0, -2]), '(102\u0304)');
assert.equal(hklText([10, 0, 2]), '(10 0 2)');
assert.equal(hklText(null), null);
assert.deepEqual(explainedRows({ explained_by: [{ source: 'cod:9005291', formula: 'Mn9.544Cr14.456O32', hkl: [3, 1, 1], two_theta: 35.461, intensity: 100 }] })
  .map(item => [item.formula, item.hkl]), [['Mn9.544Cr14.456O32', '(311)']]);
assert.equal(explainedRows({ explained_by: Array.from({ length: 5 }, (_, i) => ({ source: `cod:${i}`, formula: 'X', hkl: null })) }).length, 3);
assert.deepEqual(explainedRows({}), []);
// a selected phase a new ranking could not bring back is named
assert.deepEqual(notRestoredText([{ source: 'cod:1514113', formula: 'MnO2', reason: 'missing' }]),
  ['Not restored: MnO2 (COD 1514113) is not among the structures on this computer.']);
assert.deepEqual(notRestoredText([{ source: 'cod:1', formula: null, reason: 'failed' }]), ['Not restored: COD 1. The AUTRIX server did not answer; use Run again.']);
assert.deepEqual(notRestoredText(), []);
// the analysed range: what lies outside it is shaded and a click there says so
const analysed = analysedRange([['two_theta_min', '25'], ['two_theta_max', '70'], ['excluded_ranges', '[[44, 42]]']]);
assert.deepEqual(analysed, { min: 25, max: 70, excluded: [[42, 44]] });
assert.deepEqual(analysedRange([['excluded_ranges', '[]']]), { min: null, max: null, excluded: [] });
assert.deepEqual([43, 20, 75, 35.5].map(x => outsideAnalysed(x, analysed)), [true, true, true, false]);
assert.equal(outsideAnalysed(43, null), false);
assert.deepEqual(analysedShapes(analysed, [10, 80]).map(shape => [shape.x0, shape.x1]), [[10, 25], [70, 80], [42, 44]]);
assert.equal(analysedShapes(analysed, [10, 80])[0].fillcolor, PLOT_EXCLUDED);
assert.deepEqual(analysedShapes({ min: null, max: null, excluded: [] }, [10, 80]), [], 'the whole measured range: nothing shaded');

// structure library helpers
assert.deepEqual(parseElements('li, FE o;O  xx1 Zn'), ['Li', 'Fe', 'O', 'Zn']);
assert.equal(sizeText(340.4), '340 MB');
assert.equal(sizeText(2048), '2.0 GB');
assert.equal(durationText(230.7), 'about 3 h 51 min');
assert.equal(durationText(12), 'about 12 min');
assert.equal(progressPercent({ done: 5, total: 20 }), 25);
assert.equal(progressPercent({ done: 0, total: 0 }), null);
assert.equal(progressText({ done: 1200, total: 20167, eta_s: 600, message: '' }), '1,200 of 20,167, 10 min left');
const left = (count, download, disk, minutes, mp = false) => ({
  count, mp_estimated: mp, download_mb: { total: download }, disk_mb: { total: disk }, minutes: { total: minutes },
});
assert.equal(remainingRows(left(0, 0, 0, 0)), null); // up to date: no size, time or button
assert.deepEqual(remainingRows(left(90385, 594.8, 2530.8, 186.5)), [
  ['Remaining', '90,385 structures'], ['Download', '595 MB'], ['Disk space', '2.5 GB'], ['Expected time', 'about 3 h 7 min'],
]);
assert.deepEqual(remainingRows(left(40, 0, 0.8, 3.2, true)).map(([label]) => label), ['Remaining', 'Disk space', 'Expected time']);
assert.equal(remainingRows(left(40, 0, 0.8, 3.2, true))[0][1], '~40 structures');
assert.equal(jobOutcome({ running: true }), null);
assert.equal(jobOutcome({ running: false, exit_code: 0 }).type, 'success');
assert.equal(jobOutcome({ running: false, exit_code: 2, last: { message: 'Stopped' } }).text, 'Stopped');
assert.equal(jobOutcome({ running: false, exit_code: 1 }).type, 'error');

test('residual helpers: status by unexplained peaks, next matches, residual profile, markers, zoom', async () => {
  const { unexplainedStatus, nextMatches, withResidualProfile, unexplainedMarkers, zoomWindow } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  assert.equal(unexplainedStatus({ unexplained_peaks: [[19.3, 400], [31.5, 1300]] }), '2 unexplained peaks');
  assert.equal(unexplainedStatus({ unexplained_peaks: [[19.3, 400]] }), '1 unexplained peak');
  assert.equal(unexplainedStatus({ unexplained_peaks: [] }), 'No unexplained peaks');
  const residual = { next: [
    { rank: 1, formula: 'Co3O4', source: 'cod:9005896', spacegroup: 227, spacegroup_symbol: 'Fd-3m', score: 0.2056, matched: 9, expected: 9, lattice_scale: 1 },
    { rank: 2, formula: 'X', source: 'cod:1', score: 0.1, matched: 1, expected: 2 },
    { rank: 3, formula: 'Y', source: 'cod:2', score: 0.1, matched: 1, expected: 2 },
    { rank: 4, formula: 'Z', source: 'cod:3', score: 0.1, matched: 1, expected: 2 }],
  profile: { two_theta: [10, 11], net: [1, 2] } };
  const next = nextMatches(residual, [{ key: 'cod:9005896' }]);
  assert.equal(next.length, 3);
  assert.deepEqual([next[0].key, next[0].scoreText, next[0].peaksText, next[0].inRanking], ['cod:9005896', '21 %', '9/9', true]);
  assert.equal(next[1].inRanking, false);
  assert.deepEqual(withResidualProfile({ profile: { two_theta: [1] }, ranking: [] }, residual).profile, residual.profile);
  assert.deepEqual(withResidualProfile({ profile: 'p' }, null).profile, 'p');
  const markers = unexplainedMarkers([[19.3, 400], [31.5, 1300]]);
  assert.deepEqual([markers.x, markers.y, markers.meta], [[19.3, 31.5], [0, 0], 'unexplained']);
  // above the top of the shown data near each peak (5 % of the highest point), the selected one larger
  const shown = unexplainedMarkers([[19.3, 400], [31.5, 1300]], { two_theta: [19.2, 19.3, 25, 31.5], net: [300, 500, 1000, 1300] }, 31.5);
  assert.deepEqual(shown.y, [565, 1365]);
  // the review tone and a shape for a peak to look at; ink (no phase or link colour) for the one whose candidates are shown
  assert.deepEqual([shown.marker.size, shown.marker.color, shown.marker.symbol], [[9, 10], ['#874d00', '#1c1f1d'], 'triangle-down']);
  assert.equal(shown.hoverinfo, 'none');
  // √I: 5 % of √(highest) above √(value); Log: a third of a decade above the value (at least LOG_FLOOR)
  const rooted = unexplainedMarkers([[19.3, 400]], { two_theta: [19.3, 25], net: [400, 10000] }, null, 'sqrt');
  assert.deepEqual(rooted.y, [25]);
  const logged = unexplainedMarkers([[19.3, 400], [25, 0]], { two_theta: [19.3, 25], net: [400, 0] }, null, 'log');
  assert.deepEqual(logged.y, [800, 2]);
  assert.deepEqual(zoomWindow(11, [10, 100]), [10, 14]);
  assert.deepEqual(zoomWindow(50, [10, 100], 1), [49, 51]);
});

test('intensity range of a zoom window', async () => {
  const { windowRange } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  const profile = { two_theta: [10, 11, 12, 13], net: [5, 50, 20, 900] };
  assert.deepEqual(windowRange(profile, [10.5, 12.5]), [0, 54]);
  assert.deepEqual(windowRange(profile, [10.5, 12.5], 108), [0, 108], 'a small bump keeps its size against the whole pattern');
  assert.equal(windowRange(profile, [20, 30]), null);
});

test('suggestion: names only, weak picks offered, routine theoretical note in the pool line', async () => {
  const { suggestedKeys, weakNotSelected, rankingNotes } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  assert.deepEqual(suggestedKeys(response), ['cod:1513300', 'mp:mp-1']);
  assert.deepEqual(weakNotSelected(response, ['cod:1513300']), [{ key: 'mp:mp-1', formula: 'YFeO3' }]);
  assert.deepEqual(weakNotSelected(response, ['cod:1513300', 'mp:mp-1']), []);
  const withNote = { ...response, caveats: ['21 computed-only (theoretical) Materials Project structures are hidden; tick it.', 'COD unreachable'] };
  assert.deepEqual(rankingNotes(withNote), ['COD unreachable']);
  assert.equal(poolText(withNote), `${withNote.ranking.length} phases ranked`); // the switch says whether they are in
});

test('wavelength mismatch of a ranking: anode names from either shape', async () => {
  const { mismatchView } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  assert.deepEqual(mismatchView({ recorded: 'Cu', chosen: 'Co' }), { recorded: 'Cu', chosen: 'Co' });
  assert.deepEqual(mismatchView({ code: 'wavelength_mismatch', recorded_angstrom: 1.5406, selected_angstrom: 1.78901 }), { recorded: 'Cu', chosen: 'Co' });
  assert.deepEqual(mismatchView({ recorded_angstrom: 1.5406, selected_angstrom: 0.72932 }), { recorded: 'Cu', chosen: '0.7293 Å' });
  assert.equal(mismatchView(null), null);
  assert.equal(mismatchView({ recorded_angstrom: null }), null);
});

test('background view: measured and background only when the response carries the curve; settings clamped', async () => {
  const { backgroundTraces, backgroundSettings } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  assert.equal(backgroundTraces(undefined), null, 'older servers: no toggle');
  assert.equal(backgroundTraces({ settings: { method: 'rolling_minimum' } }), null, 'an unrankable pattern: settings only');
  const traces = backgroundTraces({ two_theta: [10, 20], observed: [11, 12], intensity: [10, 10] });
  assert.deepEqual(traces.map(trace => trace.name), ['Measured', 'Background']);
  assert.deepEqual(traces[1].y, [10, 10]);
  assert.equal(backgroundTraces({ two_theta: [10, 20], observed: [1], intensity: [1, 2] }), null);
  assert.deepEqual(backgroundSettings(null), { method: 'auto', granularity: 20, bending_factor: 0 });
  assert.deepEqual(backgroundSettings({ method: 'sonneveld_visser', granularity: 400, bending_factor: -1 }),
    { method: 'sonneveld_visser', granularity: 100, bending_factor: 0 });
  // stored settings of the older, wider ranges are clamped without an error; bending in steps of 0.5
  assert.deepEqual(backgroundSettings({ method: 'sonneveld_visser', granularity: 2, bending_factor: 37.3 }),
    { method: 'sonneveld_visser', granularity: 5, bending_factor: 10 });
  assert.equal(backgroundSettings({ bending_factor: 2.3 }).bending_factor, 2.5);
  assert.equal(backgroundSettings({ granularity: 33.6 }).granularity, 34);
  assert.equal(backgroundSettings({ method: 'rolling_minimum' }).method, 'auto', 'the server default is "auto"');
});

test('manual background: points seeded on the automatic curve, or the ones in use; settings with and without them', async () => {
  const { startingPoints, withPoints } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  const x = Array.from({ length: 201 }, (_, i) => 10 + i * 0.1);
  const intensity = x.map(value => 100 + 400 * Math.exp(-(value - 10) / 3)); // a low-angle rise
  const observed = intensity.map((value, i) => value + (Math.abs(x[i] - 20) < 0.3 ? 2000 : 0)); // one peak
  const points = startingPoints({ two_theta: x, observed, intensity, settings: { method: 'auto' } });
  assert.ok(points.length >= 3 && points.length <= 20, 'a modest number');
  assert.deepEqual([points[0][0], points.at(-1)[0]], [10, 30], 'both range ends');
  assert.ok(points.every(([at]) => Math.abs(at - 20) >= 0.3), 'never on the peak');
  assert.ok(points.every((point, i) => !i || point[0] > points[i - 1][0]), 'sorted');
  const inUse = [[10, 5], [30, 6]];
  assert.deepEqual(startingPoints({ two_theta: x, observed, intensity, settings: { anchors: inUse } }), inUse);
  assert.deepEqual(startingPoints(undefined), []);
  assert.deepEqual(withPoints({ method: 'sonneveld_visser', granularity: 30, bending_factor: 2, anchors: [[1, 1]] }, inUse),
    { method: 'sonneveld_visser', granularity: 30, bending_factor: 2, anchors: inUse });
  assert.deepEqual(withPoints({ method: 'auto', anchors: inUse }, []), { method: 'auto', granularity: 20, bending_factor: 0 },
    'back to automatic drops the points');
});

test('stored-pattern ranking: the setup options as typed JSON', async () => {
  const { taskRankingBody } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  assert.deepEqual(taskRankingBody([
    ['source_task_id', '121'], ['elements', '["Co","O"]'], ['precursor_formulas', '[]'], ['wavelength', 'Cu'],
    ['two_theta_min', '15'], ['excluded_ranges', '[[20,21]]'], ['use_cod', 'true'], ['use_mp', 'false'],
    ['mp_e_hull_cutoff', '0.05'], ['max_mp_structures', '100'], ['library_cif_ids', '[]'], ['include_theoretical', 'false'],
    ['background', '{"method":"sonneveld_visser","granularity":30}'],
  ]), {
    include_theoretical: false, library_cif_ids: [], elements: ['Co', 'O'], precursor_formulas: [], wavelength: 'Cu',
    two_theta_min: 15, excluded_ranges: [[20, 21]], use_cod: true, use_mp: false, mp_e_hull_cutoff: 0.05,
    max_mp_structures: 100, background: { method: 'sonneveld_visser', granularity: 30 },
  });
  assert.deepEqual(taskRankingBody([['include_theoretical', 'true']]), { include_theoretical: true, library_cif_ids: [], elements: [], precursor_formulas: [] });
});

{
  const { alternativeGroups, alternativeOf, alternativeRecords } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  const ranking = [
    { source: 'cod:1', formula: 'TiO2', spacegroup: 141, alternatives: ['cod:2'] },
    { source: 'cod:2', formula: 'Ti0.99O2', spacegroup: 141, alternatives: ['cod:1'] },
    { source: 'cod:3', formula: 'ZnO', spacegroup: 186, alternatives: [] },
  ];
  assert.deepEqual(Object.keys(alternativeGroups(ranking, ['cod:1', 'cod:3'])), ['cod:1']);
  assert.deepEqual(alternativeGroups(ranking, ['cod:1', 'cod:2']), {}, 'both selected: nothing to tell apart here');
  assert.deepEqual(selectedAlternativePairs(ranking, ['cod:1', 'cod:2']).map(([a, b]) => [a.source, b.source]), [['cod:1', 'cod:2']], 'warn once when both members are selected');
  assert.deepEqual(selectedAlternativePairs(ranking, ['cod:1', 'cod:3']), []);
  assert.deepEqual(alternativeOf(ranking, ['cod:1'])['cod:2'].map(row => row.source), ['cod:1']);
  const three = [...ranking, { source: 'cod:4', formula: 'TiO2', spacegroup: 141, alternatives: ['cod:2'] }];
  assert.deepEqual(alternativeOf(three, ['cod:1', 'cod:4'])['cod:2'].map(row => row.source), ['cod:1', 'cod:4'], 'every selected row it stands in for');
  assert.deepEqual(alternativeRecords({ ranking }, ['cod:1']), [{ source: 'cod:2', formula: 'Ti0.99O2', spacegroup: 141, of: 'cod:1' }]);
  console.log('alternatives ok');
}

test('background control label: the method in use', async () => {
  const { backgroundLabel } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  assert.equal(backgroundLabel(null), 'Bg: Auto');
  assert.equal(backgroundLabel({ method: 'sonneveld_visser', granularity: 35 }), 'Bg: G35/B0');
  assert.equal(backgroundLabel({ method: 'sonneveld_visser', granularity: 20, bending_factor: 0 }), 'Bg: Auto');
  assert.equal(backgroundLabel({ method: 'auto', anchors: [[10, 1], [20, 2], [30, 3]] }), 'Bg: 3 pts');
});

test('peak lookup: peak rows, title, candidate rows and their preview', async () => {
  const { unexplainedRows, peakTitle, peakCandidateRows, withPreviewRow } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  const peaks = unexplainedRows({ unexplained_peaks: [[31.718, 618.6, 2.8191], [20.4, 762]] });
  assert.deepEqual(peaks[0], { x: 31.718, height: 618.6, d: 2.8191, key: '31.718' });
  assert.equal(peaks[1].d, null);
  assert.equal(peakTitle(peaks[0]), 'Candidates for 2θ 31.72° (d 2.819 Å)');
  assert.equal(peakTitle(peaks[1]), 'Candidates for 2θ 20.40°');
  const rows = peakCandidateRows({ candidates: [
    { formula: 'V2O5', source: 'cod:1', score: 0.048, matched: 13, expected: 15, lattice_scale: 0.998, line: { two_theta: 31.7, d: 2.82, rel: 0.491 }, sticks: [[31.7, 10]] },
    { formula: 'VIn2O5', source: 'cod:2', score: 0.028, matched: 14, expected: 15, line: { rel: 1 } }] }, [{ key: 'cod:1' }]);
  assert.deepEqual(rows.map(row => [row.key, row.lineText, row.peaksText, row.scoreText, row.inRanking]),
    [['cod:1', '49 %', '13/15', '5 %', true], ['cod:2', '100 %', '14/15', '3 %', false]]);
  assert.deepEqual(peakCandidateRows(null), []);
  // a group represented by another record than in the ranking: added as the ranking's row
  const regrouped = peakCandidateRows({ candidates: [{ formula: 'ZnO', source: 'cod:9', sources: ['cod:9', 'cod:8'], line: { rel: 1 } }] },
    [{ key: 'cod:8', sources: ['cod:8', 'cod:9'] }]);
  assert.deepEqual(regrouped.map(row => [row.key, row.inRanking]), [['cod:8', true]]);
  const response = { ranking: [{ source: 'cod:1', sticks: [[30, 1]] }, { source: 'cod:5' }] };
  assert.deepEqual(withPreviewRow(response, rows[0]).ranking.map(row => [row.source, row.sticks]), [['cod:5', undefined], ['cod:1', [[31.7, 10]]]]);
  assert.equal(withPreviewRow(response, null), response);
});

test('unexplained markers sit on the curve at the peak, not on a neighbour within 0.15 deg', async () => {
  const { unexplainedMarkers, curveAt } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  const profile = { two_theta: [27.3, 27.4, 27.5, 27.6, 27.7], net: [100, 400, 2000, 9000, 20000] };
  assert.equal(curveAt(profile, 27.45), 1200);
  assert.equal(curveAt(profile, 27.4), 400);
  assert.equal(curveAt(profile, 30), 0);
  assert.equal(curveAt(profile, 27.0), 0);
  // 27.4: the shown value there plus 5 % of the highest point (the 27.6 / 27.7 maxima are not taken)
  assert.deepEqual(unexplainedMarkers([[27.4, 400]], profile).y, [1400]);
});

test('zoom after a Plotly relayout: the whole range resets both axes, a pan keeps the intensity rule', async () => {
  const { zoomAfterRelayout } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  const bounds = [10, 100];
  const peak = { range: [18, 22], y: 'fit', revision: 3 };
  assert.equal(zoomAfterRelayout(peak, {}, bounds), null);
  // wheel / pan: the 2θ window changes, the intensity keeps following it
  assert.deepEqual(zoomAfterRelayout(peak, { xRange: [16, 24] }, bounds), { range: [16, 24], y: 'fit', whole: false });
  // wheel back out to the measured range, an axis reset or Plotly's autoscale: the whole pattern on both axes
  assert.deepEqual(zoomAfterRelayout(peak, { xRange: [10, 100] }, bounds), { range: null, y: null, whole: true });
  assert.deepEqual(zoomAfterRelayout(peak, { xRange: null, yRange: null }, bounds), { range: null, y: null, whole: true });
  assert.deepEqual(zoomAfterRelayout(peak, { xRange: null }, bounds), { range: null, y: null, whole: true });
  // a zoom box fixes both axes; the y axis alone back to autorange keeps the window
  assert.deepEqual(zoomAfterRelayout(peak, { xRange: [19, 21], yRange: [0, 500] }, bounds), { range: [19, 21], y: [0, 500], whole: false });
  assert.deepEqual(zoomAfterRelayout(peak, { yRange: null }, bounds), { range: [18, 22], y: null, whole: false });
  // the normal view (y autorange) stays autorange under the wheel
  assert.deepEqual(zoomAfterRelayout({ range: null, y: null }, { xRange: [30, 40] }, bounds), { range: [30, 40], y: null, whole: false });
});

test('what is left: next matches only while one adds a meaningful share; nothing significant left', async () => {
  const { nextMatches, unexplainedStatus, NEXT_MIN_GAIN } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  const residual = { unexplained_peaks: [], next: [
    { rank: 1, formula: 'A', source: 'cod:1', explained: 0.05, score: 0.05, matched: 5, expected: 6 },
    { rank: 2, formula: 'B', source: 'cod:2', explained: NEXT_MIN_GAIN - 0.001, score: 0.02, matched: 5, expected: 6 },
    { rank: 3, formula: 'C', source: 'cod:3', explained: 0.2, score: 0.2, matched: 1, expected: 6 }] };
  const next = nextMatches(residual, []);
  assert.deepEqual(next.map(row => row.key), ['cod:1']);
  assert.equal(unexplainedStatus(residual, next), 'No unexplained peaks');
  assert.equal(unexplainedStatus(residual, []), 'Nothing significant left');
  assert.equal(unexplainedStatus({ unexplained_peaks: [[30, 100]] }, []), '1 unexplained peak');
});

test('adding a peak candidate adds the record whose lines were shown, not its group representative', async () => {
  const { withAddedRow, peakCandidateRows, rankingRows } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  const ranking = [{ rank: 1, formula: 'NbBiO4', source: 'cod:1524671', sources: ['cod:1524671', 'mp:mp-555100'], score: 0.17, matched: 9, expected: 11, flags: [] }];
  const rows = rankingRows({ ranking });
  const [candidate] = peakCandidateRows({ candidates: [{ formula: 'NbBiO4', source: 'mp:mp-555100', sources: ['mp:mp-555100'], score: 0.06,
    matched: 13, expected: 15, flags: ['polymorph'], sticks: [[31.93, 50]], line: { two_theta: 31.93, rel: 0.52 } }] }, rows);
  assert.equal(candidate.key, 'cod:1524671', 'shown beside its ranking row');
  assert.equal(candidate.source, 'mp:mp-555100');
  const added = withAddedRow({ ranking, job_id: 'j' }, candidate);
  assert.equal(added.job_id, 'j');
  assert.deepEqual(added.ranking.map(row => [row.source, row.rank]), [['cod:1524671', 1], ['mp:mp-555100', 2]]);
  assert.deepEqual(added.ranking[1].sticks, [[31.93, 50]]);
  assert.equal(added.ranking[1].key, undefined, 'display fields are not stored');
  assert.deepEqual(rankingRows(added).map(row => row.key), ['cod:1524671', 'mp:mp-555100']);
  // a record the ranking lists already is not added twice
  assert.equal(withAddedRow(added, { ...candidate }), added);
});

test('peak focus band', async () => {
  const { peakFocusShapes } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  assert.deepEqual(peakFocusShapes(null), []);
  const [band] = peakFocusShapes(30);
  assert.deepEqual([band.x0, band.x1, band.yref], [29.88, 30.12, 'paper']);
});

test('Rachinger Kα2 stripping: lab anodes only, removes Kα2 doublet, preserves smooth background', async () => {
  const { kalphaPair, stripKalpha2 } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  assert.deepEqual(kalphaPair('Cu'), [1.540598, 1.544426]);
  assert.equal(kalphaPair('0.4128'), null);
  assert.equal(kalphaPair(null), null);
  const [l1, l2] = kalphaPair('Cu');
  const x = Array.from({ length: 401 }, (_, i) => 58 + i * 0.01); // 58..62 deg where Cu Kα1/Kα2 separate clearly
  const p1 = 60.0;
  const p2 = (360 / Math.PI) * Math.asin(Math.sin((p1 * Math.PI) / 360) * (l2 / l1));
  const gauss = (t, c) => Math.exp(-0.5 * ((t - c) / 0.03) ** 2);
  const k1 = x.map(t => 1000 * gauss(t, p1));
  const doublet = x.map((t, i) => k1[i] + 500 * gauss(t, p2));
  const stripped = stripKalpha2(x, doublet, 'Cu');
  const atK2 = x.findIndex(t => t >= p2);
  assert.ok(stripped[atK2] < 20, `Kα2 peak removed (got ${stripped[atK2]})`);
  assert.ok(Math.abs(stripped[200] - 1000) < 5, `Kα1 peak preserved (got ${stripped[200]})`);
  // With background: smooth background stays untouched
  const bg = x.map(t => 200 + (t - 58) * 10);
  const withBg = stripKalpha2(x, doublet.map((y, i) => y + bg[i]), 'Cu', bg);
  assert.ok(Math.abs(withBg[atK2] - bg[atK2]) < 20, 'background preserved at stripped Kα2 position');
  assert.ok(Math.abs(withBg[0] - bg[0]) < 1e-9, 'baseline unchanged');
  // Non-anode wavelength returns input unchanged
  assert.equal(stripKalpha2(x, doublet, '0.4128'), doublet);
});

test('shiftSticks: exact Bragg shift direction, identity at 0, and |sinθ| >= 1 bounds', async () => {
  const { shiftSticks, overlayTraces } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  const peaks = [30, 60, 175];
  // Zero shift returns input unchanged
  assert.equal(shiftSticks(peaks, 0), peaks);
  // +1% lattice expansion -> lower 2θ
  const expanded = shiftSticks(peaks, 0.01);
  assert.ok(expanded[0] < 30 && expanded[1] < 60 && expanded[2] < 175, 'positive Δd/d shifts peaks to lower 2θ');
  const expected30 = (360 / Math.PI) * Math.asin(Math.sin((30 * Math.PI) / 360) / 1.01);
  assert.ok(Math.abs(expanded[0] - expected30) < 1e-9, 'matches exact Bragg formula');
  // -5% lattice contraction -> higher 2θ; 175° exceeds sinθ' >= 1 -> null
  const contracted = shiftSticks(peaks, -0.05);
  assert.ok(contracted[0] > 30 && contracted[1] > 60, 'negative Δd/d shifts peaks to higher 2θ');
  assert.equal(contracted[2], null, 'out-of-bounds |sinθ\'| >= 1 returns null');
  // Invalid denominator <= 0 returns all nulls
  assert.deepEqual(shiftSticks([30, 60], -1), [null, null]);
  // overlayTraces applies options.shifts per source
  const shiftedTraces = overlayTraces(response, ['cod:1513300'], {}, 'cod:1513300', { shifts: { 'cod:1513300': 0.02 } });
  const expected291 = (360 / Math.PI) * Math.asin(Math.sin((29.1 * Math.PI) / 360) / 1.02);
  assert.ok(Math.abs(shiftedTraces[1].x[0] - expected291) < 1e-9, 'overlayTraces shifts stick x positions');
});

test('nearestPeakTwoTheta: highest interior local max within window, fallback to clickedX', async () => {
  const { nearestPeakTwoTheta } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  const x = [29.7, 29.8, 29.9, 30.0, 30.1, 30.2, 30.3, 30.4];
  const y = [10, 40, 20, 80, 150, 60, 20, 500]; // local max at 29.8 (40) and 30.1 (150); 30.4 is boundary (ignored)
  // Snaps to highest interior local maximum within ±0.25 of 30.0 -> 30.1
  assert.equal(nearestPeakTwoTheta(x, y, 30.0, 0.25), 30.1);
  // Boundary point 30.4 is not an interior maximum -> falls back to 30.35 or picks 30.1 if in window
  assert.equal(nearestPeakTwoTheta(x, y, 30.35, 0.1), 30.35);
  // Monotonic slope has no local maximum -> fallback
  assert.equal(nearestPeakTwoTheta([10, 10.1, 10.2, 10.3], [1, 2, 3, 4], 10.15, 0.25), 10.15);
  // Flat baseline has no local maximum -> fallback
  assert.equal(nearestPeakTwoTheta([10, 10.1, 10.2, 10.3], [5, 5, 5, 5], 10.15, 0.25), 10.15);
  // Empty input -> fallback
  assert.equal(nearestPeakTwoTheta([], [], 25.0, 0.25), 25.0);
});

test('nextRowIndex: clamps +1/-1 navigation and handles missing/empty rows', async () => {
  const { nextRowIndex } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  const items = [{ source: 'cod:1' }, { source: 'cod:2' }, { source: 'cod:3' }];
  assert.equal(nextRowIndex(items, 'cod:1', 1), 1);
  assert.equal(nextRowIndex(items, 'cod:2', 1), 2);
  assert.equal(nextRowIndex(items, 'cod:3', 1), 2, 'clamped at end');
  assert.equal(nextRowIndex(items, 'cod:2', -1), 0);
  assert.equal(nextRowIndex(items, 'cod:1', -1), 0, 'clamped at start');
  assert.equal(nextRowIndex(items, null, 1), 0, 'from none going down starts at 0');
  assert.equal(nextRowIndex(items, null, -1), 2, 'from none going up starts at last');
  assert.equal(nextRowIndex([], 'cod:1', 1), -1, 'empty returns -1');
});

test('taskRankingBody forwards must_elements when provided', async () => {
  const { taskRankingBody } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  const body = taskRankingBody([['elements', '["Fe","O"]'], ['must_elements', '["Fe"]'], ['include_theoretical', 'false']]);
  assert.deepEqual(body.must_elements, ['Fe']);
});

test('taskRankingBody forwards must_auto as a boolean', async () => {
  const { taskRankingBody } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  assert.equal(taskRankingBody([['must_elements', '["Fe"]'], ['must_auto', 'true']]).must_auto, true);
  assert.equal('must_auto' in taskRankingBody([['must_elements', '["Fe"]']]), false);
});

test('the dropped-filter caveat the workspace looks for is the one quick_rank.py writes', async () => {
  const { readFileSync } = await import('node:fs');
  const { RELAXED_CAVEAT } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  const python = readFileSync(new URL('../src/dara/search/quick_rank.py', import.meta.url), 'utf8');
  assert.equal(RELAXED_CAVEAT, 'Required elements off');
  assert.ok(python.includes(`${RELAXED_CAVEAT}:`), 'quick_rank.py no longer writes "Required elements off:"');
});

test('selected phases take the shared phase palette', async () => {
  const { PHASE_COLORS, nextColor } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  const { TRAY_LINES } = await import('../src/dara/server/ui/src/components/composition.mjs');
  assert.equal(PHASE_COLORS, TRAY_LINES);
  assert.equal(nextColor({}), TRAY_LINES[0]);
  assert.equal(nextColor({ a: TRAY_LINES[0] }), TRAY_LINES[1]);
});

test('intensity scales: √I and Log as on the result page, ticks in counts', async () => {
  const { INTENSITY_SCALES, LOG_FLOOR, scaledY, scaledTrace, axisRange, logAxisTicks, sqrtTicks } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  const { INTENSITY_TICKFORMAT, formatIntensityTick } = await import('../src/dara/server/ui/src/components/plotTheme.mjs');
  assert.deepEqual(INTENSITY_SCALES.map(item => item.value), ['linear', 'sqrt', 'log']);
  assert.deepEqual([scaledY(400, 'sqrt'), scaledY(-9, 'sqrt'), scaledY(400, 'linear'), scaledY(400, 'log'), scaledY(null, 'sqrt')], [20, -3, 400, 400, null]);
  const measured = { name: 'Measured', y: [0, 400, -5, null] };
  assert.equal(scaledTrace(measured, 'linear'), measured);
  assert.deepEqual(scaledTrace(measured, 'sqrt').y, [0, 20, -Math.sqrt(5), null]);
  assert.deepEqual(scaledTrace(measured, 'log').y, [null, 400, null, null], 'no count at or below zero on a log axis: a gap');
  assert.deepEqual(scaledTrace({ meta: 'sticks', y: [0, 120.5, null] }, 'log').y, [LOG_FLOOR, 120.5, null], 'a stick starts at the floor');
  assert.equal(axisRange(null, 'sqrt'), null);
  assert.deepEqual(axisRange([0, 400], 'sqrt'), [0, 20]);
  assert.deepEqual(axisRange([0, 1000], 'log'), [0, 3], 'decades');
  assert.deepEqual(axisRange([0, 5], 'log'), [0, 1], 'one decade at least');
  assert.deepEqual(axisRange([1000, 10000], 'log'), [3, 4], 'Measured log view keeps its positive lower bound');
  assert.deepEqual(axisRange([2, 50], 'linear'), [2, 50]);
  // Measured Log lower bound: 0.8 × smallest positive count in the shown window across measured and background curves
  const measuredCurve = { two_theta: [10, 20, 30, 40], net: [2500, 2000, 15000, 3000] };
  const bgCurve = { two_theta: [10, 20, 30, 40], net: [2400, 2100, 2200, 2900] };
  assert.equal(logLowerBound([measuredCurve, bgCurve]), 1600);
  assert.equal(logLowerBound([measuredCurve, bgCurve], [25, 40]), 1760, 'follows the zoomed 2θ window');
  assert.equal(logLowerBound([{ two_theta: [10, 20], net: [0, -5] }]), 0, 'no positive value falls back to 0 -> LOG_FLOOR');
  // Log tick spacing: decades on wide spans, 1/2/5 on 0.7..2.2 decades, auto sub-decade ticks below 0.7
  assert.deepEqual(logAxisTicks([0, 4.36]), { dtick: 1 }, 'wide Net/Residual log span keeps one tick per decade');
  assert.deepEqual(logAxisTicks([3.24, 4.42]), { dtick: 'D2' }, 'Measured whole-pattern log span gets 1/2/5 ticks');
  assert.deepEqual(logAxisTicks([3.41, 3.65]), { nticks: 4 }, 'sub-decade zoomed log span omits D2 so ticks never vanish');
  assert.deepEqual(logAxisTicks([3.41, 3.82]), { nticks: 4 }, '0.41-decade span also gets automatic sub-decade ticks');
  assert.deepEqual(logAxisTicks(null), { nticks: 4 });
  const ticks = sqrtTicks(100);
  assert.deepEqual(ticks.ticktext, ['0', '200', '1,000', '2,000', '5,000', '7,500', '10,000'], 'round counts, written as the other axes');
  assert.deepEqual(ticks.tickvals, [0, 200, 1000, 2000, 5000, 7500, 10000].map(Math.sqrt));
  assert.deepEqual(sqrtTicks(0), { tickvals: [], ticktext: [] });
  // one intensity format on every plot: separators, no SI suffix, a true minus
  assert.equal(INTENSITY_TICKFORMAT, ',');
  assert.deepEqual([25000, -1200, 0.5, 0, NaN].map(formatIntensityTick), ['25,000', '−1,200', '0.5', '0', '']);
});

test('stick lanes: the preview on top, then the selection in its order, each scaled to its own strongest line', async () => {
  const { stickLanes, laneFormula, nextColor } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  const colors = { 'cod:1513300': '#111111', 'mp:mp-1': '#222222' };
  const lanes = stickLanes(response, { selected: ['mp:mp-1', 'cod:1513300'], colors, focused: 'cod:2108027' });
  assert.equal(lanes.slots, 3, 'a lane per selected row and one for the preview');
  assert.deepEqual(lanes.traces.map(trace => [trace.meta, trace.xaxis, trace.yaxis, trace.hoverinfo]), Array(3).fill(['lane', 'x2', 'y2', 'none']));
  assert.deepEqual(lanes.tickvals, [2.5, 1.5, 0.5]);
  assert.deepEqual(lanes.traces.map(trace => trace.line.color), [nextColor(colors), '#222222', '#111111']);
  assert.equal(lanes.traces[0].line.dash, 'dot', 'the preview is dotted in the colour it takes when added');
  const y2o3 = lanes.traces[2].y;
  assert.ok(Math.abs(y2o3[1] - 0.88) < 1e-9 && Math.abs(y2o3[4] - (0.12 + (0.76 * 30) / 120.5)) < 1e-9, 'strongest line 0.76 of the lane');
  // told apart by place, label and mark, not by colour alone: bold for the previewed row, a dotted stick or a swatch beside the label
  assert.deepEqual(lanes.ticktext, [`<span style="color:${nextColor(colors)}"><b>Fe<sub>2</sub>O<sub>3</sub></b></span>`,
    '<span style="color:#222222">YFeO<sub>3</sub></span>', '<span style="color:#111111">Y<sub>2</sub>O<sub>3</sub></span>']);
  const marks = lanes.shapes.filter(shape => shape.xsizemode === 'pixel');
  assert.deepEqual(marks.map(shape => [shape.type, shape.yanchor]), [['line', 2.5], ['rect', 1.5], ['rect', 0.5]]);
  assert.deepEqual(lanes.shapes.filter(shape => shape.fillcolor === '#e9f0f5').map(shape => [shape.y0, shape.y1]), [[2, 3]], 'the previewed lane tinted as its table row');
  assert.equal(lanes.shapes.filter(shape => shape.type === 'line' && shape.xref === 'paper' && !shape.xsizemode).length, 2, 'a rule between lanes');
  // a selected row previewed: no extra lane, the empty preview lane is kept (the lanes do not move)
  const kept = stickLanes(response, { selected: ['cod:1513300'], colors, focused: 'cod:1513300' });
  assert.deepEqual([kept.slots, kept.tickvals, kept.traces.length], [2, [0.5], 1]);
  assert.match(kept.ticktext[0], /<b>/);
  // √I heights, the display-only shift, nothing ranked
  const rooted = stickLanes(response, { selected: ['cod:1513300'], scale: 'sqrt' }).traces[0].y;
  assert.ok(Math.abs(rooted[4] - (0.12 + 0.76 * Math.sqrt(30 / 120.5))) < 1e-9);
  const moved = stickLanes(response, { selected: ['cod:1513300'], shifts: { 'cod:1513300': 0.02 } }).traces[0].x[0];
  assert.ok(Math.abs(moved - (360 / Math.PI) * Math.asin(Math.sin((29.1 * Math.PI) / 360) / 1.02)) < 1e-9);
  assert.deepEqual(stickLanes(null), { traces: [], tickvals: [], ticktext: [], shapes: [], slots: 0 });
  // labels: subscripts, cut after the column's width but never inside a number, text escaped
  assert.equal(laneFormula('Mn9.544Cr14.456O32'), 'Mn<sub>9.544</sub>Cr<sub>14.456</sub>O<sub>32</sub>');
  assert.equal(laneFormula('Li7La3Zr2O12Al0.25'), 'Li<sub>7</sub>La<sub>3</sub>Zr<sub>2</sub>O<sub>12</sub>Al…');
  assert.equal(laneFormula('A<b'), 'A&lt;b');
  assert.equal(laneFormula('V3.8366O9.74788'), 'V<sub>3.837</sub>O<sub>9.748</sub>', 'written as the lists write it (tidyFormula)');
});

test('figure geometry: 45 % on tall windows, 33 % on short windows, pattern keeps 200/180 px beside lanes', async () => {
  const { laneGeometry, FIGURE_MARGIN } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  const chrome = FIGURE_MARGIN.t + FIGURE_MARGIN.b;
  assert.deepEqual(laneGeometry(0, 768), { height: 253 + chrome, pattern: [0, 1], lanes: null });
  assert.deepEqual(laneGeometry(0, 1080), { height: 486 + chrome, pattern: [0, 1], lanes: null });
  for (const [slots, viewport] of [[2, 768], [4, 768], [7, 768], [13, 768], [2, 720], [2, 864], [2, 1080], [13, 1080]]) {
    const { height, pattern, lanes } = laneGeometry(slots, viewport);
    const drawing = height - chrome;
    const share = viewport < 900 ? 0.33 : 0.45;
    assert.ok(drawing >= share * viewport - 0.5, `${slots} lanes at ${viewport}: drawing ${drawing}`);
    const minPattern = slots > 8 ? 180 : 200;
    assert.ok((1 - pattern[0]) * drawing >= minPattern - 1e-9, `${slots} lanes at ${viewport}: pattern ${(1 - pattern[0]) * drawing}`);
    assert.ok(lanes[1] * drawing >= slots * 14 - 1e-9 && lanes[1] < pattern[0], 'every lane at least 14 px, under the pattern');
  }
  assert.equal(laneGeometry(13, 768).height, 372 + chrome, 'twelve phases: the drawing grows past the floor so the pattern keeps 180 px');
  assert.equal(laneGeometry(2, 1080).height, 486 + chrome, '1920x1080 unchanged');
});

test('cursor readout and the reaction temperature from the file', async () => {
  const { readoutText, inspectedTemperature, REACTION_TEMPERATURE } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  const curve = { two_theta: [35, 36], net: [8000, 9000] };
  assert.deepEqual(readoutText(35.61, curve, 1.540598), { x: '35.610', d: '2.5191', i: '8,610' });
  assert.equal(readoutText(35.61, curve, null).d, null, 'no wavelength: no d');
  assert.deepEqual(REACTION_TEMPERATURE, { min: 27, max: 1727 });
  const reaction = { mode: 'reaction' };
  assert.equal(inspectedTemperature({ temperature_c: 1100 }, reaction), 1100);
  assert.equal(inspectedTemperature({ temperature_c: 1100 }, { ...reaction, typed: true }), null, 'a typed temperature wins');
  assert.equal(inspectedTemperature({ temperature_c: 1100 }, { ...reaction, series: true }), null, 'one file of several does not speak for the rest');
  assert.equal(inspectedTemperature({ temperature_c: 1100 }, { mode: 'search_match' }), null);
  for (const inspection of [{}, { temperature_c: null }, null, { temperature_c: '800' }, { temperature_c: 25 }, { temperature_c: 2000 }, { temperature_c: NaN }]) {
    assert.equal(inspectedTemperature(inspection, reaction), null, JSON.stringify(inspection));
  }
  assert.deepEqual([27, 1727].map(value => inspectedTemperature({ temperature_c: value }, reaction)), [27, 1727]);
});

test('conflictingFormulas, rangeButtonLabel, and includeNullRange in taskRankingBody', async () => {
  const { conflictingFormulas, rangeButtonLabel, taskRankingBody } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  assert.deepEqual(conflictingFormulas(['ZnO', 'TiO2', 'CuO'], ['Zn', 'O']), ['TiO2', 'CuO']);
  assert.deepEqual(conflictingFormulas(['ZnO'], ['Zn', 'O']), []);
  assert.equal(rangeButtonLabel(null), 'Range: full');
  assert.equal(rangeButtonLabel({ min: 15, max: 70, excluded: [] }), 'Range: 15–70°');
  assert.equal(rangeButtonLabel({ min: 15, max: null, excluded: [[20, 22]] }), 'Range: ≥15° (+1)');
  const cleared = taskRankingBody([['elements', '["Zn","O"]'], ['excluded_ranges', '[]']], { includeNullRange: true });
  assert.equal(cleared.two_theta_min, null);
  assert.equal(cleared.two_theta_max, null);
  assert.deepEqual(cleared.excluded_ranges, []);
});

test('laneKeyAtY and peakOwnerKey resolve lane clicks and peak clicks to the right phase', async () => {
  const { laneKeyAtY, peakOwnerKey } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  const rows = [
    { source: 'cod:1513300', sticks: [[30.0, 100], [45.0, 40]] },
    { source: 'mp:mp-1', sticks: [[30.05, 60], [36.2, 85]] },
    { source: 'cod:2108027', sticks: [[33.0, 95]] },
  ];
  // 2 selected + 1 empty top slot -> slots = 3: top [2,3]=preview/null, middle [1,2]=selected[0], bottom [0,1]=selected[1]
  assert.equal(laneKeyAtY(2.5, { selected: ['mp:mp-1', 'cod:1513300'], focused: 'mp:mp-1', rows }), null);
  assert.equal(laneKeyAtY(2.5, { selected: ['mp:mp-1', 'cod:1513300'], focused: 'cod:2108027', rows }), 'cod:2108027');
  assert.equal(laneKeyAtY(1.5, { selected: ['mp:mp-1', 'cod:1513300'], focused: 'cod:1513300', rows }), 'mp:mp-1');
  assert.equal(laneKeyAtY(0.5, { selected: ['mp:mp-1', 'cod:1513300'], focused: 'mp:mp-1', rows }), 'cod:1513300');
  assert.equal(laneKeyAtY(-0.1, { selected: ['mp:mp-1'], focused: null, rows }), null);
  // peakOwnerKey picks strongest stick near 2θ, accounting for cell shift
  const chosen = [rows[0], rows[1]];
  assert.equal(peakOwnerKey(chosen, 30.0), 'cod:1513300');
  assert.equal(peakOwnerKey(chosen, 36.2), 'mp:mp-1');
  assert.equal(peakOwnerKey(chosen, 55.0), null);
});

