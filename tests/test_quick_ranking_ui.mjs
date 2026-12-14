import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_REFINE, SORTERS, assignColors, combinationText, defaultSelection, flagTags, latticePercent, overlayTraces, percent,
  pollDelay, poolSources, poolText, progressText as rankingProgress, rankingRows, unrankedRows, refineSelection, requestKey, rowKeyAction, sourceInfo,
  toggleKey,
} from '../src/dara/server/ui/src/components/quickRanking.mjs';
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
assert.equal(latticePercent(0.997), '-0.3 %');
assert.equal(latticePercent(1.004), '+0.4 %');
assert.equal(latticePercent(1.0), '0.0 %');
assert.deepEqual(sourceInfo('cod:1513300'), { label: 'COD 1513300', url: 'https://www.crystallography.net/cod/1513300.html' });
assert.equal(sourceInfo('mp:mp-1').label, 'MP mp-1');
assert.deepEqual(flagTags(['weak', 'picked', 'variant of Y2O3', 'other']).map(tag => tag.color), ['review', 'accent', 'default', 'default']);

const rows = rankingRows(response);
assert.equal(rows[0].key, 'cod:1513300');
assert.equal(rows[0].peaksText, '5/5');
assert.equal(rows[0].spacegroupText, 'Ia-3 (206)');
assert.equal(rows[1].spacegroupText, 62, 'no symbol: the number');
assert.equal(rows[0].scoreText, '34 %');
assert.deepEqual(rankingRows(null), []);

assert.equal(combinationText(response.combination), 'Y2O3 + YFeO3 (weak)', 'phase names only: a gain is no amount');
const ranked = response.ranking.length;
const rankedText = `${ranked} phase${ranked === 1 ? '' : 's'} ranked`;
assert.equal(poolText(response), rankedText, 'the ranked rows on screen, not the pool size; no timing or cache counts');
assert.equal(poolSources(response), 'COD 50, MP 4');
assert.equal(poolSources({}), null);

// selection: weak picks are not ticked by default; refine keeps ranking order
assert.deepEqual(defaultSelection(response), ['cod:1513300']);
assert.deepEqual(refineSelection(response, ['cod:2108027', 'cod:1513300']), {
  referenceIds: ['cod:1513300', 'cod:2108027'], formulas: ['Y2O3', 'Fe2O3'],
});
assert.equal(MAX_REFINE, 12);

// overlay: the net pattern plus one stick trace per selected row, sticks as vertical segments
const traces = overlayTraces(response, ['mp:mp-1', 'cod:1513300']);
assert.equal(traces.length, 3);
assert.equal(traces[0].name, 'Measured (background removed)');
assert.deepEqual(traces[1].x, [29.1, 29.1, null, 33.8, 33.8, null]);
assert.deepEqual(traces[1].y, [0, 120.5, null, 0, 30, null]);
assert.notEqual(traces[1].line.color, traces[2].line.color);
assert.deepEqual(overlayTraces(null, []), []);

// stable colours: a row keeps its colour when another is deselected; a new row takes a free colour
const colors = assignColors({}, ['a', 'b', 'c']);
assert.equal(new Set(Object.values(colors)).size, 3);
const fewer = assignColors(colors, ['a', 'c']);
assert.equal(fewer.c, colors.c);
assert.equal(assignColors(fewer, ['a', 'c', 'd']).d, colors.b, 'the freed colour is reused');
assert.equal(Object.keys(assignColors({}, Array.from({ length: 12 }, (_, i) => `k${i}`))).length, 12, 'more rows than colours');

// focused row: a dotted preview when not selected, bold when selected; colours follow the map
const preview = overlayTraces(response, ['cod:1513300'], { 'cod:1513300': '#123456' }, 'cod:2108027');
assert.equal(preview.length, 3);
assert.equal(preview[1].line.color, '#123456');
assert.equal(preview[2].line.dash, 'dot');
assert.equal(overlayTraces(response, ['cod:1513300'], {}, 'cod:1513300')[1].line.width, 2.5);
// the preview is dotted in the colour the row takes when added
const { nextColor } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
assert.equal(preview[2].line.color, nextColor({ 'cod:1513300': '#123456' }));
assert.equal(nextColor(assignColors({}, ['a'])), assignColors({}, ['a', 'b']).b);
// on the background curve: no net pattern, each stick rises from the curve
const lifted = overlayTraces(response, ['cod:1513300'], {}, null, { base: { two_theta: [0, 100], net: [10, 10] } });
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
assert.equal(rowKeyAction('Enter'), null);
assert.deepEqual(toggleKey(['a', 'b'], 'a'), ['b']);
assert.deepEqual(toggleKey(['b'], 'a'), ['b', 'a']);

// request identity: same inputs, same key; another file or value, another key
const file = { name: 'x.xy', size: 10, lastModified: 1 };
assert.equal(requestKey([['pattern_file', file], ['elements', '["Fe"]']]), requestKey([['pattern_file', { ...file }], ['elements', '["Fe"]']]));
assert.notEqual(requestKey([['pattern_file', file]]), requestKey([['pattern_file', { ...file, size: 11 }]]));
assert.notEqual(requestKey([['include_theoretical', 'true']]), requestKey([['include_theoretical', 'false']]));

assert.equal(pollDelay(0), 200); // the server long-polls 2 s: a short gap, no dead wait
assert.equal(pollDelay(10), 200);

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
  assert.deepEqual([shown.marker.size, shown.marker.color, shown.marker.symbol], [[9, 10], ['#874d00', '#3f6c8f'], 'triangle-down']);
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
  assert.deepEqual(alternativeOf(ranking, ['cod:1'])['cod:2'].map(row => row.source), ['cod:1']);
  const three = [...ranking, { source: 'cod:4', formula: 'TiO2', spacegroup: 141, alternatives: ['cod:2'] }];
  assert.deepEqual(alternativeOf(three, ['cod:1', 'cod:4'])['cod:2'].map(row => row.source), ['cod:1', 'cod:4'], 'every selected row it stands in for');
  assert.deepEqual(alternativeRecords({ ranking }, ['cod:1']), [{ source: 'cod:2', formula: 'Ti0.99O2', spacegroup: 141, of: 'cod:1' }]);
  console.log('alternatives ok');
}

test('background control label: the method in use', async () => {
  const { backgroundLabel } = await import('../src/dara/server/ui/src/components/quickRanking.mjs');
  assert.equal(backgroundLabel(null), 'Background: automatic');
  assert.equal(backgroundLabel({ method: 'sonneveld_visser', granularity: 35 }), 'Background: granularity 35, bending 0');
  assert.equal(backgroundLabel({ method: 'sonneveld_visser', granularity: 20, bending_factor: 0 }), 'Background: automatic');
  assert.equal(backgroundLabel({ method: 'auto', anchors: [[10, 1], [20, 2], [30, 3]] }), 'Background: 3 points');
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
  const shiftedTraces = overlayTraces(response, ['cod:1513300'], {}, null, { shifts: { 'cod:1513300': 0.02 } });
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

