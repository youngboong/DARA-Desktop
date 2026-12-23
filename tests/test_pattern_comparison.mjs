import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  MAX_LINE_PATTERNS, MAX_PATTERNS, OVERLAY_DASHES, applyRestyleVisibility, clipRange, comparisonCsv, comparisonTableOrder,
  comparisonTraces, mapMatrix, measuredAngularBounds, parseComparisonTaskIds, patternColors, patternDashes, plotText,
  rangesDiffer, removePatternById, swapPatternsById,
} from '../src/dara/server/ui/src/components/patternComparison.mjs';
import { NAVIGATION_HELP, plotNavigationHelp } from '../src/dara/server/ui/src/components/usePlotView.js';
import { TRAY_LINES } from '../src/dara/server/ui/src/components/composition.mjs';

test('task selection is unique, positive and bounded', () => {
  assert.deepEqual(parseComparisonTaskIds('1,2,2,-3,NaN,, 8 '), [1, 2, 8]);
  // A series of more than 20 patterns keeps them all (the map draws every one); the cap is 100.
  assert.equal(parseComparisonTaskIds(Array.from({length: 30}, (_, i) => i + 1).join(',')).length, 30);
  assert.equal(parseComparisonTaskIds(Array.from({length: 150}, (_, i) => i + 1).join(',')).length, 100);
  assert.equal(MAX_PATTERNS, 100);
  assert.equal(MAX_LINE_PATTERNS, 20);
});

test('names reach Plotly as typed: markup is escaped', () => {
  assert.equal(plotText('<b>bold</b> & "q"'), '&lt;b&gt;bold&lt;/b&gt; &amp; "q"');
  assert.equal(plotText(null), '');
  const patterns = [
    {task_id: 1, name: '<b>bold</b> & co', angles: [10, 11, 12], intensities: [1, 2, 3]},
    {task_id: 2, name: 'plain', angles: [10, 11, 12], intensities: [1, 2, 3]},
  ];
  const [trace] = comparisonTraces(patterns);
  assert.equal(trace.name, '#1 &lt;b&gt;bold&lt;/b&gt; &amp; co');
  assert.equal(trace.meta, '#1 &lt;b&gt;bold&lt;/b&gt; &amp; co');
  assert.deepEqual(mapMatrix(patterns).labels, ['#1 &lt;b&gt;bold&lt;/b&gt; &amp; co', '#2 plain']);
});

test('a typed 2θ range is cut to the measured range', () => {
  assert.deepEqual(clipRange([0, 200], [10, 90]), [10, 90]);
  assert.deepEqual(clipRange([20, 30], [10, 90]), [20, 30]);
  assert.deepEqual(clipRange([5, 30], [10, 90]), [10, 30]);
  assert.equal(clipRange([120, 150], [10, 90]), null, 'nothing of it is measured');
  assert.equal(clipRange([30, 20], [10, 90]), null, 'minimum above maximum');
  assert.equal(clipRange([null, 30], [10, 90]), null);
  assert.equal(clipRange([20, 30], undefined), null);
  assert.equal(clipRange(undefined, [10, 90]), null);
});

test('pattern colours: the palette up to its length, then one ramp that stays readable on white', () => {
  assert.deepEqual(patternColors(3), TRAY_LINES.slice(0, 3));
  assert.deepEqual(patternColors(TRAY_LINES.length), TRAY_LINES);
  const luminance = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map(value => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
    .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
  for (const count of [9, 20, 100]) {
    const colors = patternColors(count);
    assert.equal(colors.length, count);
    assert.ok(colors.every(color => /^#[0-9a-f]{6}$/.test(color)), 'hex colours');
    assert.equal(new Set(colors).size, count, 'no colour names two patterns');
    // WCAG contrast against white, at least 3:1 for a graphical object.
    assert.ok(colors.every(color => 1.05 / (luminance(color) + 0.05) >= 3), `${count} colours at least 3:1 on white`);
    const lightness = colors.map(luminance);
    assert.ok(lightness.every((value, index) => index === 0 || value < lightness[index - 1]), 'darker along the order');
  }
});

test('normalization and stacking preserve original measured values', () => {
  const patterns = [
    {task_id: 1, name: 'Before', angles: [10, 20], intensities: [10, 20]},
    {task_id: 2, name: 'After', angles: [12, 22], intensities: [5, 10]},
  ];
  const before = JSON.stringify(patterns);
  const traces = comparisonTraces(patterns);
  assert.deepEqual(traces[0].y, [50, 100]);
  assert.deepEqual(traces[1].y, [160, 210]);
  assert.deepEqual(traces[1].customdata, [5, 10]);
  assert.deepEqual(comparisonTraces(patterns, {normalize: false, offset: 0})[0].y, [10, 20]);
  assert.equal(JSON.stringify(patterns), before);
  assert.deepEqual(measuredAngularBounds(patterns), [10, 22]);
});

test('zero and negative intensity data remain finite', () => {
  const traces = comparisonTraces([
    {task_id: 1, name: 'Zero', angles: [10, 20], intensities: [0, 0]},
    {task_id: 2, name: 'Negative', angles: [10, 20], intensities: [-2, -4]},
  ], {normalize: true, offset: 0});
  assert.deepEqual(traces[0].y, [0, 0]);
  assert.deepEqual(traces[1].y, [-50, -100]);
  assert.equal(measuredAngularBounds([]), undefined);
});

{
  const sqrtTraces = comparisonTraces([{ task_id: 1, name: 'a', angles: [10, 20], intensities: [100, 25] }], { normalize: false, offset: 0, sqrt: true });
  assert.deepEqual(sqrtTraces[0].y, [10, 5]);
  assert.deepEqual(sqrtTraces[0].customdata, [100, 25], 'hover keeps the measured intensity');
  console.log('sqrt scale ok');
}

test('common grid: overlap of the ranges at the finest step, flagged when ranges differ', async () => {
  const { commonGrid, angularStep } = await import('../src/dara/server/ui/src/components/patternComparison.mjs');
  assert.equal(angularStep([10, 10.02, 10.04, 10.06]).toFixed(3), '0.020');
  const grid = commonGrid([
    { angles: [10, 10.5, 11, 11.5, 12, 12.5, 13], intensities: [] },
    { angles: [11, 11.25, 11.5, 11.75, 12, 12.25, 12.5, 12.75, 13, 13.25, 13.5, 13.75, 14], intensities: [] },
  ]);
  assert.deepEqual(grid.range, [11, 13]);
  assert.equal(grid.step, 0.25);
  assert.deepEqual(grid.x, [11, 11.25, 11.5, 11.75, 12, 12.25, 12.5, 12.75, 13]);
  assert.equal(grid.differs, true);
  assert.equal(commonGrid([{ angles: [10, 11, 12] }, { angles: [10, 11, 12] }]).differs, false);
  assert.equal(commonGrid([{ angles: [10, 11] }, { angles: [20, 21] }]), null);
  // A very fine step over a wide range is coarsened to the point limit.
  const fine = Array.from({ length: 100001 }, (_, i) => i / 1000);
  assert.equal(commonGrid([{ angles: fine }], { maxPoints: 101 }).x.length, 101);
  // Scans whose start/end differ by less than half the coarsest step share one nominal range (RL11).
  const coarse = Array.from({ length: 100 }, (_, i) => 10.0217 + i * 0.0435);
  const dense = Array.from({ length: 397 }, (_, i) => 10.0094 + i * 0.0109);
  const subStep = commonGrid([{ angles: coarse }, { angles: dense }]);
  assert.equal(subStep.differs, false);
  assert.equal(rangesDiffer([{ angles: coarse }, { angles: dense }]), false);
  assert.equal(rangesDiffer([{ angles: [10, 11, 12] }, { angles: [11, 12, 13] }]), true);
});

test('linear interpolation, null outside the measured range', async () => {
  const { interpolate } = await import('../src/dara/server/ui/src/components/patternComparison.mjs');
  assert.deepEqual(interpolate([10, 11, 12], [0, 10, 30], [9.5, 10, 10.5, 11.5, 12, 12.5]), [null, 0, 5, 20, 30, null]);
  assert.deepEqual(interpolate([12, 10, 11], [30, 0, 10], [10.5]), [5], 'unsorted input');
});

test('map matrix: one row per pattern, list order or series-variable order', async () => {
  const { mapMatrix, parseSeriesValues } = await import('../src/dara/server/ui/src/components/patternComparison.mjs');
  const patterns = [
    { task_id: 1, name: 'hot', angles: [10, 11, 12], intensities: [0, 50, 100] },
    { task_id: 2, name: 'cold', angles: [10, 11, 12], intensities: [10, 20, 40] },
  ];
  const listed = mapMatrix(patterns, { normalize: false });
  assert.deepEqual(listed.x, [10, 11, 12]);
  assert.deepEqual(listed.y, [0, 1]);
  assert.deepEqual(listed.z, [[0, 50, 100], [10, 20, 40]]);
  assert.deepEqual(listed.labels, ['#1 hot', '#2 cold']);
  const values = parseSeriesValues('300, 25', 2);
  assert.deepEqual(values, [300, 25]);
  const ordered = mapMatrix(patterns, { normalize: true, values });
  assert.deepEqual(ordered.y, [25, 300]);
  assert.deepEqual(ordered.z[0], [25, 50, 100]);
  assert.equal(ordered.numeric, true);
  assert.equal(parseSeriesValues('1,x', 2), null);
  assert.equal(parseSeriesValues('1,2', 3), null);
  assert.equal(parseSeriesValues('', 0), null);
});

test('difference A − k·B on the grid of A, with the least-squares k', async () => {
  const { differenceCurves, differenceCsv, leastSquaresScale } = await import('../src/dara/server/ui/src/components/patternComparison.mjs');
  assert.equal(leastSquaresScale([2, 4, 6], [1, 2, 3]), 2);
  assert.equal(leastSquaresScale([1], [0]), 1);
  const a = { angles: [10, 11, 12, 13], intensities: [4, 8, 12, 99] };
  const b = { angles: [9.5, 10.5, 11.5, 12.5], intensities: [1, 3, 5, 7] }; // B = 2θ·4 − 39 → 2, 4, 6 at 10, 11, 12
  const fixed = differenceCurves(a, b, 1);
  assert.deepEqual(fixed.x, [10, 11, 12], '13° lies outside B');
  assert.deepEqual(fixed.b, [2, 4, 6]);
  assert.deepEqual(fixed.difference, [2, 4, 6]);
  const auto = differenceCurves(a, b, 'auto');
  assert.equal(auto.k, 2);
  assert.deepEqual(auto.difference, [0, 0, 0]);
  const csv = differenceCsv(auto, 'A sample', 'B sample').split('\n');
  assert.equal(csv[0], '# A = A sample; B = B sample; k = 2; B interpolated linearly onto the 2theta grid of A');
  assert.equal(csv[1], 'two_theta_deg,A,k*B,A_minus_kB');
  assert.equal(csv[2], '10,4,4,0');
});

test('hidden trace state survives legend click, double-click isolate and rebuilds (RL1)', () => {
  const patterns = [
    { task_id: 5, name: 'a', angles: [10, 20], intensities: [10, 20] },
    { task_id: 6, name: 'b', angles: [10, 20], intensities: [10, 20] },
    { task_id: 7, name: 'c', angles: [10, 20], intensities: [10, 20] },
  ];
  const ids = patterns.map(p => p.task_id);
  let hidden = new Set();
  // Single legend click hides #6.
  hidden = applyRestyleVisibility(hidden, [{ visible: ['legendonly'] }, [1]], ids);
  assert.deepEqual([...hidden], [6]);
  // Double-click isolates #6 (hides #5 and #7, shows #6).
  hidden = applyRestyleVisibility(hidden, [{ visible: ['legendonly', true, 'legendonly'] }, [0, 1, 2]], ids);
  assert.deepEqual([...hidden].sort((a, b) => a - b), [5, 7]);
  // Double-click again restores all (scalar true).
  hidden = applyRestyleVisibility(hidden, [{ visible: true }, [0, 1, 2]], ids);
  assert.equal(hidden.size, 0);
  // Traces rebuilt with hidden keep visible: 'legendonly' and comma-grouped raw hover format (RL12).
  const traces = comparisonTraces(patterns, { normalize: false, offset: 0, hidden: new Set([6]) });
  assert.equal(traces[0].visible, true);
  assert.equal(traces[1].visible, 'legendonly');
  assert.equal(traces[2].visible, true);
  assert.match(traces[0].hovertemplate, /:,\.0f/);
});

test('overlay above 8 patterns cycles dashes by index while stack stays solid (RL10)', () => {
  assert.deepEqual(OVERLAY_DASHES, ['solid', 'dash', 'dot']);
  assert.deepEqual(patternDashes(8, { overlay: true }), Array(8).fill('solid'));
  assert.deepEqual(patternDashes(10, { overlay: false }), Array(10).fill('solid'));
  assert.deepEqual(patternDashes(10, { overlay: true }).slice(0, 6), ['solid', 'dash', 'dot', 'solid', 'dash', 'dot']);
  const many = Array.from({ length: 9 }, (_, i) => ({ task_id: i + 1, name: `s${i}`, angles: [10, 20], intensities: [1, 2] }));
  const overlayTraces = comparisonTraces(many, { offset: 0, overlay: true });
  assert.equal(overlayTraces[0].line.dash, undefined);
  assert.equal(overlayTraces[1].line.dash, 'dash');
  assert.equal(overlayTraces[2].line.dash, 'dot');
  const stackTraces = comparisonTraces(many, { offset: 110, overlay: false });
  assert.ok(stackTraces.every(trace => trace.line.dash === undefined));
});

test('stack table rows match top-to-bottom trace order, with tail beyond line limit last (F28)', () => {
  const rows = [5, 6, 7].map(id => ({ task_id: id }));
  assert.deepEqual(comparisonTableOrder(rows, { stacked: true }).map(r => r.task_id), [7, 6, 5]);
  assert.deepEqual(comparisonTableOrder(rows, { stacked: false }).map(r => r.task_id), [5, 6, 7]);
  const twentyTwo = Array.from({ length: 22 }, (_, i) => ({ task_id: i + 1 }));
  const ordered = comparisonTableOrder(twentyTwo, { stacked: true, maxLines: 20 }).map(r => r.task_id);
  assert.equal(ordered[0], 20);
  assert.equal(ordered[19], 1);
  assert.deepEqual(ordered.slice(20), [21, 22]);
});

test('comparisonCsv exports a shared 2theta grid in the displayed scale (F30)', () => {
  const patterns = [
    { task_id: 5, name: 'Sample, A', angles: [10, 11, 12], intensities: [0, 25, 100] },
    { task_id: 6, name: 'Sample B', angles: [10, 11, 12], intensities: [0, 100, 400] },
  ];
  const normCsv = comparisonCsv(patterns, { normalize: true, sqrt: false }).split('\n');
  assert.match(normCsv[0], /^# 2 patterns on common 2theta grid/);
  assert.equal(normCsv[1], 'two_theta_deg,"#5 Sample, A",#6 Sample B');
  assert.equal(normCsv[2], '10,0,0');
  assert.equal(normCsv[3], '11,25,25');
  assert.equal(normCsv[4], '12,100,100');
  const sqrtCsv = comparisonCsv(patterns, { normalize: false, sqrt: true }).split('\n');
  assert.equal(sqrtCsv[3], '11,5,10');
  assert.equal(sqrtCsv[4], '12,10,20');
  assert.equal(comparisonCsv([
    { task_id: 1, name: 'a', angles: [10, 11], intensities: [1, 2] },
    { task_id: 2, name: 'b', angles: [30, 31], intensities: [1, 2] },
  ]), '');
});

test('comparisonTableOrder handles custom shownIds subset and local reorder/remove helpers', () => {
  const thirty = Array.from({ length: 30 }, (_, i) => ({ task_id: i + 1 }));
  const shownIds = [2, 5, 25, 29];
  const stackedOrder = comparisonTableOrder(thirty, { stacked: true, maxLines: 20, shownIds }).map(r => r.task_id);
  assert.deepEqual(stackedOrder.slice(0, 4), [29, 25, 5, 2], 'shown patterns sit at top in reversed trace order');
  assert.equal(stackedOrder.length, 30);
  assert.ok(!stackedOrder.slice(4).some(id => shownIds.includes(id)));
  assert.deepEqual(
    comparisonTableOrder(thirty, { stacked: false, maxLines: 20, shownIds }).slice(0, 4).map(r => r.task_id),
    [1, 2, 3, 4],
  );

  const base = [{ task_id: 10 }, { task_id: 20 }, { task_id: 30 }];
  const swapped = swapPatternsById(base, 10, 30);
  assert.deepEqual(swapped.map(r => r.task_id), [30, 20, 10]);
  assert.deepEqual(base.map(r => r.task_id), [10, 20, 30], 'original array unchanged');
  assert.equal(swapPatternsById(base, 10, 999), base);
  assert.equal(swapPatternsById(base, 10, 10), base);

  const removed = removePatternById(base, 20);
  assert.deepEqual(removed.map(r => r.task_id), [10, 30]);
  assert.deepEqual(base.map(r => r.task_id), [10, 20, 30], 'original array unchanged');
  assert.equal(removePatternById(base, 999), base);
});

test('plotNavigationHelp adapts to wheelNeedsCtrl and dSpacing while preserving NAVIGATION_HELP', () => {
  assert.equal(plotNavigationHelp(), NAVIGATION_HELP);
  assert.match(plotNavigationHelp({ wheelNeedsCtrl: true, dSpacing: true }), /Ctrl \+ mouse wheel/);
  assert.match(plotNavigationHelp({ wheelNeedsCtrl: true, dSpacing: true }), /d-spacing/);
  const noD = plotNavigationHelp({ wheelNeedsCtrl: true, dSpacing: false });
  assert.match(noD, /Ctrl \+ mouse wheel/);
  assert.ok(!noD.includes('d-spacing'));
});

test('compare.js guards pair distinctness, angular bounds re-clipping, Stack swap boundary, Offset revision, and Map duplicate ticks', () => {
  const src = readFileSync(new URL('../src/dara/server/ui/src/pages/compare.js', import.meta.url), 'utf8');
  assert.ok(src.includes('const pickOther = keep => next.find(pattern => pattern.task_id !== keep)?.task_id ?? null;'), 'removePattern picks a distinct surviving pair id');
  assert.ok(src.includes('const nextBounds = measuredAngularBounds(next);') && src.includes('const clipped = clipRange(range, nextBounds);'), 'removePattern re-clips range to surviving bounds');
  assert.ok(src.includes('if (stacked && rowA.inLine !== rowB.inLine) return false;'), 'Stack swaps cannot cross shown/hidden boundary');
  assert.ok(src.includes('setOffset(value ?? 0); setViewRevision(previous => previous + 1);'), 'Stack Offset change bumps viewRevision');
  assert.ok(src.includes("tickmode: 'array', tickvals, ticktext: rowLabels"), 'Map !linear uses unique numeric indices with explicit tick labels');
});
