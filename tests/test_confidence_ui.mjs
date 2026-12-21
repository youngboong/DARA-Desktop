import assert from 'node:assert/strict';
import {
  EXPORT_FORMATS, FIGURE_FILES, displacementTag, evidenceLines, exportHref, figureHref, selectionQuery, levelRank, overallAlertClass, overallAlertType, overallColor, reasonsText,
  missingCell, patternFiles, patternHref, screeningTags, treatedObservedName, treatmentQuery, unexplainedSummary, unexplainedTooltipLines, verdictColor,
  overallLabel, overallShortLabel, massBalanceText,
} from '../src/dara/server/ui/src/components/confidence.mjs';

// --- levels ------------------------------------------------------------------
assert.equal(overallAlertType('high'), 'success');
assert.equal(overallAlertType('check'), 'warning');
assert.equal(overallAlertType('expert'), 'warning', 'Expert review is not a failure: no red banner');
assert.equal(overallAlertClass('expert'), 'dara-alert-escalate');
assert.equal(overallAlertClass('check'), undefined);
assert.equal(overallAlertType(undefined), 'info');
assert.equal(overallColor('high'), 'green');
assert.equal(overallColor('check'), 'gold');
assert.equal(overallColor('expert'), 'lime');
assert.equal(overallColor(null), 'default');
assert.equal(verdictColor('confident'), 'green');
assert.equal(verdictColor('ambiguous'), 'gold');
assert.equal(verdictColor('weak'), 'red');
assert.equal(verdictColor('nope'), 'default');
assert.ok(levelRank('high') < levelRank('check'));
assert.ok(levelRank('check') < levelRank('expert'));
assert.ok(levelRank('confident') < levelRank('ambiguous') && levelRank('ambiguous') < levelRank('weak'));
assert.ok(levelRank('expert') < levelRank(undefined));
// The verdict names, long and short, as everywhere in the app (the server's labels).
assert.deepEqual(['high', 'check', 'expert'].map(overallLabel), ['High confidence', 'Check recommended', 'Expert review recommended']);
assert.deepEqual(['high', 'check', 'expert'].map(overallShortLabel), ['High', 'Check', 'Expert review']);
assert.deepEqual(reasonsText({ reasons: ['a', 'b'] }), ['a', 'b']);
assert.deepEqual(reasonsText(undefined), []);
// the banner lists every reason, the peak ones included (the diagnostics row only counts peaks)
assert.deepEqual(reasonsText({ reasons: [
  'Weak evidence for X (2.0 wt%).',
  '2 significant unexplained peaks at 21.00°, 30.00° (largest 4.0% of the strongest peak).',
  '1 weak peak matches a Cu Kβ line of a strong reflection.',
] }).length, 3);

// --- evidence lines --------------------------------------------------------------
const evidence = {
  presence_fraction: 0.8, n_candidates: 5, weight_percent: 31.2, weight_sigma: 78.04,
  alternative: { candidate_number: 2, source_index: 3, rwp: 7.9, delta_rwp: 0.3, replaced_by: ['x'] },
  hamilton: { ratio: 1.21, critical: 1.003, significant: true, b: 12, dof: 3980, alpha: 0.01 },
  computed_structure: true, lattice_at_bound: true, lattice_change_pct: 1.6,
};
assert.deepEqual(evidenceLines(evidence), [
  'Present in 80 % of fits',
  'The amount is 78 times its uncertainty',
  'C2 without this phase: Rwp 7.90 % (+0.30)',
  'Hamilton test: R = 1.210 vs critical 1.003 → significant',
  'Computed (MP) reference structure',
  'Lattice parameter at refinement limit',
  'Lattice changed by +1.60 % from the reference',
]);
assert.deepEqual(evidenceLines({ weight_sigma: 3.04 }), ['The amount is 3.0 times its uncertainty']);
assert.deepEqual(evidenceLines({ presence_fraction: 0.4, hamilton: { ratio: 1, critical: 1.2, significant: false } }), [
  'Present in 40 % of fits',
  'Hamilton test: R = 1.000 vs critical 1.200 → not significant',
]);
assert.deepEqual(evidenceLines({ alternative: null, hamilton: null, weight_sigma: null }), []);
assert.deepEqual(evidenceLines(undefined), []);

// --- mass balance line of Run details: no bare grade word (F80) ------------------------------
const balance = { status: 'evaluated', level: 'ok', max_deviation: 0.0912, deviation_sigma: 0.0034, thresholds: { ok_max: 0.1, warning_min: 0.2 },
  expected_ratio: 'Bi:V = 0.50:0.50', observed_ratio: 'Bi:V = 0.41:0.59' };
// the limit the server grades with: ok threshold + 2 sigma of the deviation (task 6: 0.10 + 0.0068)
assert.equal(massBalanceText(balance), 'Within tolerance (largest difference 0.091, limit 0.107): expected Bi:V = 0.50:0.50, refined Bi:V = 0.41:0.59');
assert.equal(massBalanceText({ ...balance, level: 'warning', max_deviation: 0.25 }).startsWith('Outside tolerance (largest difference 0.250, limit 0.107): '), true);
assert.equal(massBalanceText({ ...balance, deviation_sigma: undefined }).startsWith('Within tolerance (largest difference 0.091, limit 0.100): '), true);
assert.equal(massBalanceText({ ...balance, tolerance: 0.12 }).startsWith('Within tolerance (largest difference 0.091, limit 0.120): '), true, 'the server tolerance when stored');
assert.equal(massBalanceText({ ...balance, message: 'Mass balance agrees.' }).startsWith('Within tolerance (largest difference 0.091'), true, 'one sentence form on the page');
// the three decimals the server grades on: 0.1023 against 0.10 is outside, and reads so (SV1)
assert.equal(massBalanceText({ ...balance, level: 'caution', max_deviation: 0.1023, tolerance: 0.1 }).startsWith('Outside tolerance (largest difference 0.102, limit 0.100): '), true);
assert.equal(massBalanceText({ status: 'evaluated', level: 'ok', message: 'Agrees with the precursors.' }), 'Agrees with the precursors.', 'no ratios: the server sentence as it comes');
assert.equal(massBalanceText({ status: 'skipped', reason: 'Add precursor amounts.' }), null);
assert.equal(massBalanceText(null), null);

// --- displacement ----------------------------------------------------------------
// Neutral (no accent blue) and without engine terms; the review tone and a reason only when the fit's cautions flag it.
assert.deepEqual(
  displacementTag({ eps2: -0.0017, radius_mm: 145, displacement_mm: -0.24, level: 'info', message: 'm', convention: 'c' }),
  { label: 'Specimen displacement', value: '−0.24 mm', text: 'Specimen displacement −0.24 mm', color: 'default', review: false, tooltip: 'm\nc' },
);
assert.equal(displacementTag({ displacement_mm: 0.5, radius_mm: 145, level: 'ok' }).text, 'Specimen displacement +0.50 mm');
assert.equal(displacementTag({ displacement_mm: 2.5, radius_mm: 145, level: 'severe' }).color, 'default', 'no caution passed: neutral');
const flagged = [{ code: 'sample_displacement', level: 'warning', message: 'Refined specimen displacement: +1.10 mm (EPS2 = 0.00759) is large.' }];
const warned = displacementTag({ displacement_mm: 1.1, radius_mm: 145, level: 'warning' }, flagged);
assert.deepEqual([warned.color, warned.review], ['gold', true]);
assert.equal(warned.tooltip, 'Large: check the specimen height and the instrument profile.');
assert.match(displacementTag({ displacement_mm: 2.5, radius_mm: 145, level: 'severe' }, flagged).tooltip, /^Too large: peak positions/);
assert.equal(displacementTag({ displacement_mm: 1.1, radius_mm: 145, level: 'warning' }, [{ code: 'poor_fit' }]).review, false);
// T22: without the goniometer radius the chip is the peak shift the server computed, never an engine variable
const noRadius = displacementTag({ eps2: -0.0017, radius_mm: null, displacement_mm: null, two_theta_shift_deg_at_30: 0.1881, level: 'unknown' });
assert.equal(noRadius.text, 'Peak shift +0.19° at 30° 2θ');
assert.deepEqual([noRadius.label, noRadius.value], ['Peak shift', '+0.19° at 30° 2θ']);
assert.equal(displacementTag({ two_theta_shift_deg_at_30: -0.18 }).value, '−0.18° at 30° 2θ');
assert.equal(noRadius.color, 'default');
assert.equal(noRadius.tooltip, null);
assert.equal(displacementTag({ eps2: -0.0017, radius_mm: null }), null, 'no shift field: no chip');
// the server's sentence and sign convention are the tooltip; an older server's (engine terms) are not shown
const current = displacementTag({ radius_mm: 145, displacement_mm: -0.24, two_theta_shift_deg_at_30: 0.18,
  message: 'Specimen displacement from the fit: −0.24 mm (shifts peaks by +0.18° at 30° 2θ).', convention: 'Δ2θ = −2 (s/R) cos θ (s: specimen displacement, R: goniometer radius)' });
assert.equal(current.tooltip, 'Specimen displacement from the fit: −0.24 mm (shifts peaks by +0.18° at 30° 2θ).\nΔ2θ = −2 (s/R) cos θ (s: specimen displacement, R: goniometer radius)');
assert.equal(displacementTag({ radius_mm: 145, displacement_mm: 0.12, message: 'Refined specimen displacement: +0.12 mm (EPS2 = 0.00082).', convention: 's = EPS2 x R (Delta2theta = -2 EPS2 cos theta)' }).tooltip, null);
assert.ok(!/EPS2/.test(JSON.stringify(displacementTag({ eps2: 0.004, radius_mm: null, level: 'warning' }, flagged))));
assert.equal(displacementTag(null), null);
assert.equal(displacementTag({ level: 'ok' }), null);

// --- screening tags --------------------------------------------------------------
assert.deepEqual(screeningTags(undefined), []);
assert.deepEqual(screeningTags({ rejected: [], computed_only_phases: [] }), []);
const tags = screeningTags({
  rejected: [
    { file: 'A.cif', source: 'cod', reasons: [{ code: 'x', severity: 'error', message: 'No atoms' }, { code: 'y', message: 'Bad cell' }] },
    { file: 'B.cif', reasons: [] },
  ],
  computed_only_phases: [{ formula: 'Li2O', spacegroup: 225, file: 'mp-1.cif' }],
  mp_lattice_window: { enabled: true, range: [0.02, 0.05], applied_to: ['mp-1'] },
});
assert.deepEqual(tags.map(tag => tag.key), ['rejected', 'computed_only', 'mp_window']);
assert.equal(tags[0].text, '2 CIFs excluded by structure checks');
assert.equal(tags[0].color, 'volcano');
assert.equal(tags[0].tooltip, 'A.cif: No atoms; Bad cell\nB.cif: excluded');
assert.equal(tags[1].text, '1 phase only available as computed structures');
assert.equal(tags[1].color, 'purple');
assert.equal(tags[1].tooltip, 'Li2O (SG 225)');
assert.equal(tags[2].text, 'Widened lattice window for 1 computed structure (2.0 %…5.0 %)');
assert.equal(screeningTags({ mp_lattice_window: { enabled: true, range: null, applied_to: ['a', 'b'] } })[0].text,
  'Widened lattice window for 2 computed structures');
assert.deepEqual(screeningTags({ mp_lattice_window: { enabled: true, range: [0.02, 0.05], applied_to: [] } }), []);

// --- run-time control tags --------------------------------------------------------
assert.deepEqual(screeningTags({ prefilter: { applied: false, excluded: 3 } }), []);
assert.deepEqual(screeningTags({ prefilter: { applied: true, excluded: 0 }, screening: { timed_out_candidates: [], not_screened_deadline: 0 } }), []);
assert.deepEqual(screeningTags({ rejected: [], screening: {} }), []);
const many = Array.from({ length: 35 }, (_, i) => ({ file: `P${i}_1_(cod_${i})-0.cif`, score: 0.0123 * i }));
const runtimeTags = screeningTags({
  prefilter: { applied: true, excluded: 35, before: 120, excluded_candidates: many },
  screening: {
    timed_out_candidates: [{ file: 'Big_2_(mp_1)-0.cif', weight: 'very_heavy', timeout_s: 600 },
      { file: 'Huge_2_(mp_2)-0.cif', weight: 'heavy', timeout_s: 300 }],
    not_screened_deadline: 1,
    not_screened_candidates: ['Late_1_(cod_9)-0.cif'],
  },
});
assert.deepEqual(runtimeTags.map(tag => tag.key), ['prefilter', 'screening_timeout', 'not_screened']);
assert.equal(runtimeTags[0].text, '35 CIFs skipped by pre-filter');
assert.equal(runtimeTags[0].color, 'geekblue');
const prefilterLines = runtimeTags[0].tooltip.split('\n');
assert.equal(prefilterLines[0], 'Strongest calculated peaks not found in the pattern.');
assert.equal(prefilterLines[1], 'P0_1_(cod_0)-0.cif (0 %)');
assert.equal(prefilterLines[2], 'P1_1_(cod_1)-0.cif (1 %)');
assert.equal(prefilterLines.length, 1 + 30 + 1);
assert.equal(prefilterLines[31], '…');
assert.equal(runtimeTags[1].text, '2 references timed out in screening');
assert.equal(runtimeTags[1].color, 'orange');
assert.equal(runtimeTags[1].tooltip, 'Big_2_(mp_1)-0.cif (very_heavy, limit 600 s)\nHuge_2_(mp_2)-0.cif (heavy, limit 300 s)');
assert.equal(runtimeTags[2].text, '1 reference not screened (time limit)');
assert.equal(runtimeTags[2].color, 'red');
assert.equal(runtimeTags[2].tooltip, 'Late_1_(cod_9)-0.cif');
assert.equal(screeningTags({ prefilter: { applied: true, excluded: 1, excluded_candidates: [{ file: 'A.cif', score: 0.5 }] } })[0].text,
  '1 CIF skipped by pre-filter');
assert.equal(screeningTags({ prefilter: { applied: true, excluded: 1, excluded_candidates: [{ file: 'A.cif', score: 0.5 }] } })[0].tooltip,
  'Strongest calculated peaks not found in the pattern.\nA.cif (50 %)');

// --- download links --------------------------------------------------------------
assert.equal(selectionQuery(undefined), '');
assert.equal(selectionQuery('best'), '?best=true');
assert.equal(selectionQuery(null), '?best=true');
assert.equal(selectionQuery(3), '?idx=3');
assert.equal(selectionQuery(0), '?idx=0');
assert.equal(selectionQuery(-1), '');
assert.equal(figureHref('/api', 7, 'png'), '/api/task/7/figure.png');
assert.equal(figureHref('/api', 7, 'svg', 2), '/api/task/7/figure.svg?idx=2');
assert.equal(figureHref('/api', 7, 'pdf', 2, true, 85), '/api/task/7/figure.pdf?idx=2&hkl=true&width_mm=85');
assert.equal(figureHref('/api', 7, 'png', undefined, false, 85), '/api/task/7/figure.png?width_mm=85');
assert.deepEqual(FIGURE_FILES.map(file => file.key).slice(0, 2), ['figure:png:170', 'figure:png:85']);
assert.equal(FIGURE_FILES.length, 6);
assert.equal(exportHref('/api', 7, 'topas', 'best'), '/api/task/7/export/topas?best=true');
assert.deepEqual(EXPORT_FORMATS.map(item => item.key), ['profex', 'topas', 'gsas2', 'highscore']);

// --- unexplained peaks ---------------------------------------------------------------------------
assert.equal(unexplainedSummary({ counts: { missing: 2 } }), null);
assert.equal(unexplainedSummary(undefined), null);
assert.equal(unexplainedSummary({ counts_by_class: 'x' }), null);
assert.deepEqual(unexplainedTooltipLines({ counts: { missing: 2 } }), []);
const classified = {
  counts: { missing: 6 },
  counts_by_class: { noise: 2, minor: 2, significant: 1, instrument: 1, total: 6 },
  missing_classified: [
    { two_theta: 46.58, rel_height: 0.0270, snr: 15.3, class: 'significant', attribution: null, hint: null },
    { two_theta: 33.44, rel_height: 0.0375, snr: 5.4, class: 'minor', attribution: null,
      hint: { formula: 'Fe2O3', spacegroup_symbol: 'R-3c' } },
    { two_theta: 32.43, rel_height: 0.008, snr: 6.1, class: 'instrument',
      attribution: { type: 'kbeta', parent_two_theta: 36.0 }, hint: null },
    { two_theta: 37.65, rel_height: 0.0084, snr: 11.4, class: 'instrument',
      attribution: { type: 'w_lalpha', parent_two_theta: 39.24 }, hint: null },
    { two_theta: 50.0, rel_height: 0.001, snr: 1.2, class: 'noise', attribution: null, hint: null },
    { two_theta: 51.0, rel_height: 0.001, snr: 1.2, class: 'noise', attribution: null, hint: null },
  ],
};
const summary = unexplainedSummary(classified);
assert.equal(summary.significant, 1);
assert.equal(summary.noise, 2);
assert.equal(summary.total, 6);
assert.equal(summary.text, 'Unexplained 1 significant, 2 minor, 1 instrument');
assert.equal(summary.color, 'volcano');
assert.equal(unexplainedSummary({ counts_by_class: { noise: 3, minor: 1, significant: 0, instrument: 0, total: 4 } }).color, 'default', 'minor peaks alone are not a warning');
assert.equal(unexplainedSummary({ counts_by_class: { noise: 3, minor: 0, significant: 0, instrument: 0 } }).text, 'Unexplained 0 significant');
assert.equal(unexplainedSummary({ counts_by_class: { noise: 3, minor: 0, significant: 0, instrument: 0 } }).color, 'default');
// "trace" only for minor peaks: a significant peak with a hint reads "consistent with X"
assert.ok(unexplainedTooltipLines({ missing_classified: [
  { two_theta: 21, rel_height: 0.1, snr: 20, class: 'significant', hint: { formula: 'Fe3O4' } },
  { two_theta: 30, rel_height: 0.01, snr: 6, class: 'minor', hint: { formula: 'MgO' } },
] }).every((line, index) => index === 0 ? /consistent with Fe3O4$/.test(line) : /consistent with trace MgO$/.test(line)));
assert.deepEqual(unexplainedTooltipLines(classified), [
  '32.43°, 0.8 %, S/N 6.1, instrument, Kβ line of 36.00°',
  '33.44°, 3.8 %, S/N 5.4, minor, consistent with trace Fe2O3 (R3̄c)',
  '37.65°, 0.8 %, S/N 11.4, instrument, W Lα1 line of 39.24°',
  '46.58°, 2.7 %, S/N 15.3, significant',
  '2 weak features within noise',
]);
assert.deepEqual(unexplainedTooltipLines({ counts_by_class: { noise: 1, minor: 0, significant: 0, instrument: 0 } }),
  ['1 weak feature within noise']);
// Many peaks: the 8 largest (by 2θ), then one line that points to the full list.
const crowded = { counts_by_class: { significant: 12, minor: 0, instrument: 0, noise: 3 },
  missing_classified: Array.from({ length: 12 }, (_, i) => ({ two_theta: 20 + i, rel_height: (i + 1) / 100, snr: 9, class: 'significant' })) };
const crowdedLines = unexplainedTooltipLines(crowded);
assert.equal(crowdedLines.length, 9);
assert.equal(crowdedLines[0], '24.00°, 5.0 %, S/N 9.0, significant', 'the four smallest are left out');
assert.equal(crowdedLines[8], 'and 4 more: see the Peaks tab');
assert.equal(unexplainedTooltipLines(crowded, { max: 20 }).at(-1), '3 weak features within noise');
assert.deepEqual(missingCell(classified), { text: '1 (+2 minor)', sortValue: 1002 });
assert.deepEqual(missingCell({ counts_by_class: { noise: 2, minor: 0, significant: 0, instrument: 0 } }),
  { text: '0', sortValue: 0 });
assert.deepEqual(missingCell({ counts: { missing: 4 } }), { text: '4', sortValue: 4000 });
assert.deepEqual(missingCell(undefined), { text: '—', sortValue: Infinity });
assert.ok(missingCell({ counts_by_class: { significant: 2, minor: 0 } }).sortValue > missingCell({ counts_by_class: { significant: 1, minor: 9 } }).sortValue);

// --- pattern data downloads take the selection as `sel` ------------------------
assert.equal(patternHref('/api', 3, 'pattern.csv', undefined), '/api/task/3/pattern.csv');
assert.equal(patternHref('/api', 3, 'pattern.csv', 'best'), '/api/task/3/pattern.csv?sel=best');
assert.equal(patternHref('/api', 3, 'pattern.xy?kind=background_subtracted', 2), '/api/task/3/pattern.xy?kind=background_subtracted&sel=2');
assert.equal(patternHref('/api', 3, 'pattern.csv', 'version:4'), '/api/task/3/pattern.csv?sel=version%3A4');

// Display treatments: the treated download appears only while one is on.
assert.equal(treatmentQuery({ kalpha2: false, smooth: 0 }), '');
assert.equal(treatmentQuery({ kalpha2: true, smooth: 11 }), 'kalpha2=1&smooth=11');
assert.equal(patternFiles({ kalpha2: false, smooth: 0 }).length, 3);
const treatedFile = patternFiles({ kalpha2: false, smooth: 7 }).at(-1);
assert.equal(treatedFile.label, 'Measured pattern as displayed (.xy)');
assert.equal(patternHref('/api', 3, treatedFile.path, 'best'), '/api/task/3/pattern.xy?kind=measured&smooth=7&sel=best');
assert.equal(treatedObservedName({ kalpha2: true, smooth: 11 }), 'Observed (Kα2 stripped, smoothed)');
assert.equal(treatedObservedName({ kalpha2: true, smooth: 0 }), 'Observed (Kα2 stripped)');

import { splitPeakAngles } from '../src/dara/server/ui/src/components/refinementPlotState.mjs';

// --- F12: banner unexplained-peak angles become clickable tokens ---
assert.deepEqual(
  splitPeakAngles('1 significant unexplained peak at 31.93° (2.8 % of the strongest peak).').filter(part => part.value !== null),
  [{ text: '31.93°', value: 31.93 }],
);
assert.deepEqual(
  splitPeakAngles('2 significant unexplained peaks at 31.93°, 46.58° (largest 2.8 % of the strongest peak).').filter(part => part.value !== null),
  [{ text: '31.93°', value: 31.93 }, { text: '46.58°', value: 46.58 }],
);
assert.equal(splitPeakAngles('2 minor unexplained peaks (up to 1.9 % of the strongest peak) do not affect the verdict.'), null);

console.log('confidence UI tests passed');
