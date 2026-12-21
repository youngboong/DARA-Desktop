// Task result page fixes (bug sweep 2026-11-24, T1-T22).
import assert from 'node:assert/strict';
import { canonicalSelection } from '../src/dara/server/ui/src/components/versions.mjs';

// T1: adopting C1 (the candidate that is v1) saves and reads as 'best'.
{
  const results = [{ rwp: 7.15, source_index: 0 }, { rwp: 7.16, source_index: 2 }];
  const final = { rwp: 7.15 };
  assert.equal(canonicalSelection(0, results, final), 'best');
  assert.equal(canonicalSelection('0', results, final), 'best');
  assert.equal(canonicalSelection(2, results, final), 2);
  assert.equal(canonicalSelection('version:1', results, final), 'best');
  assert.equal(canonicalSelection('version:3', results, final), 'version:3');
  assert.equal(canonicalSelection(0, [], final), 0);
}

// T9: the strongest reflection's label sits above its peak inside the frame; where the top cannot rise
// enough for it (at most 40 % of the pattern for the strongest peak in view), it is left out rather than hung beside the peak.
{
  const { buildRefinementView } = await import('../src/dara/server/ui/src/components/refinementPlotState.mjs');
  const { HKL_STRONGEST_ROOM_SHARE } = await import('../src/dara/server/ui/src/components/plotLabels.mjs');
  const xs = Array.from({ length: 401 }, (_, i) => 10 + i * 0.1);
  const plot = {
    data: [
      { name: 'Observed', meta: 'observed', visible: true, x: xs, y: xs.map(x => (Math.abs(x - 30) < 0.05 ? 1000 : 10)) },
      { name: 'ZnO', meta: 'reflection', legendgroup: 'ZnO', marker: { color: '#123456' }, x: [30], y: [0], customdata: [[1, 0, 0, 100]] },
    ],
    layout: { xaxis: { range: [10, 50] }, yaxis: { range: [0, 1000] }, margin: { l: 60, r: 24, t: 10, b: 40 } },
  };
  const view = buildRefinementView(plot, { hklLabels: true, plotHeight: 600, plotWidth: 800 });
  const label = (view.layout.annotations || []).find(item => item.text === '(100)');
  assert.ok(label, 'the strongest peak is labelled');
  assert.ok(label.y <= view.layout.yaxis.range[1] && label.xshift === undefined, 'above its peak, inside the frame');
  const short = buildRefinementView(plot, { hklLabels: true, plotHeight: 250, plotWidth: 800 });
  const [, plain] = buildRefinementView(plot, { plotHeight: 250, plotWidth: 800 }).layout.yaxis.range;
  const [bottom, raised] = short.layout.yaxis.range;
  assert.ok((short.layout.annotations || []).some(item => item.text === '(100)'), 'more than 12 % of room, within 40 %: kept');
  assert.ok((raised - plain) / (raised - bottom) > 0.12 && (raised - plain) / (raised - bottom) <= HKL_STRONGEST_ROOM_SHARE, String(raised));
  const cramped = { ...plot, layout: { ...plot.layout, yaxis: { range: [0, 1000], domain: [0.36, 1] }, xaxis2: { range: [10, 50], matches: 'x' }, yaxis2: { domain: [0, 0.2] }, margin: { l: 60, r: 24, t: 40, b: 40 } } };
  const low = buildRefinementView(cramped, { hklLabels: true, plotHeight: 160, plotWidth: 800 });
  assert.ok(!(low.layout.annotations || []).some(item => item.text === '(100)'), 'no room: left out');
  assert.deepEqual(low.layout.yaxis.range, buildRefinementView(cramped, { plotHeight: 160, plotWidth: 800 }).layout.yaxis.range, 'the pattern keeps its scale');
}

// T14: an excluded interval outside the pattern or inverted is named, not silently refused.
{
  const { intervalProblem } = await import('../src/dara/server/ui/src/components/backgroundAnchors.mjs');
  assert.equal(intervalProblem([20, 25], [10, 100]), null);
  assert.match(intervalProblem([25, 20], [10, 100]), /below/);
  assert.match(intervalProblem([120, 130], [10, 100]), /outside the measured range \(10\.0–100\.0°\)/);
  assert.equal(intervalProblem([5, 15], [10, 100]), null); // overlaps the range
  assert.match(intervalProblem([null, 20]), /both ends/);
  assert.equal(intervalProblem([120, 130], [undefined, undefined]), null); // range unknown
}

// T4: a version whose cell the data did not determine is not offered for adoption.
{
  const { selectOptionGroups } = await import('../src/dara/server/ui/src/components/versions.mjs');
  const versions = [{ version: 1 }, { version: 2, label: 'Le Bail: ZnO', adoptable: false, rwp: 7.07 }, { version: 3, label: 'x', rwp: 7 }];
  const options = selectOptionGroups([], versions, { adoptable: true }).find(group => group.label === 'Versions').options;
  assert.deepEqual(options.map(item => Boolean(item.disabled)), [true, false]);
  const shown = selectOptionGroups([], versions).find(group => group.label === 'Versions').options;
  assert.ok(shown.every(item => !item.disabled)); // the fit view still shows it
}

// T10: an identification plot keeps its 2θ axis title (it has no Obs − calc panel to carry it).
{
  const { buildRefinementView } = await import('../src/dara/server/ui/src/components/refinementPlotState.mjs');
  const plot = { layout: { xaxis: { range: [20, 60], title: { text: '2θ (°)' } }, yaxis: {} }, data: [
    { name: 'Observed', x: [20, 30, 60], y: [10, 400, 10] },
    { name: 'TiO2', meta: 'reference-sticks', legendgroup: 'T', x: [30, 30, 30], y: [10, 420, null], customdata: [[1, 0, 1, 1], [1, 0, 1, 1], [1, 0, 1, 1]] },
  ] };
  assert.equal(buildRefinementView(plot).layout.xaxis.title.text, '2θ (°)');
  // With its stick panel on a shared 2θ axis (xaxis2 matching x) the tick numbers are drawn once, under the
  // sticks, as on a Rietveld fit: the pattern loses its own and comes down into their room.
  const panels = { layout: { xaxis: { range: [20, 60], title: { text: '' } }, yaxis: { domain: [0.242, 1] },
    xaxis2: { range: [20, 60], matches: 'x', anchor: 'y2', title: { text: '2θ (°)' } }, yaxis2: { domain: [0, 0.182], range: [0, 1.7] } },
  data: [plot.data[0], { ...plot.data[1], xaxis: 'x2', yaxis: 'y2', y: [0, 1, null] }] };
  const shared = buildRefinementView(panels, { plotHeight: 720 }).layout;
  assert.equal(shared.xaxis.showticklabels, false);
  assert.equal(shared.xaxis2.title.text, '2θ (°)', 'the title stays under the sticks');
  assert.ok(shared.yaxis.domain[0] < 0.242 && shared.yaxis.domain[0] > 0.182, shared.yaxis.domain.join());
  // A stick panel on an axis of its own keeps both sets of tick numbers.
  const own = { layout: { ...panels.layout, xaxis2: { ...panels.layout.xaxis2, matches: undefined } }, data: panels.data };
  assert.equal(buildRefinementView(own, { plotHeight: 720 }).layout.xaxis.showticklabels, true);
}

// T21: d-axis ticks keep round values (no 3.42 between 4 and 3) unless zoomed in.
{
  const { dAxisTicks } = await import('../src/dara/server/ui/src/components/plotLabels.mjs');
  const ticks = dAxisTicks([10, 100], 1.5406, 1.9).ticktext.map(Number);
  assert.ok(ticks.every(d => Math.abs(d * 40 - Math.round(d * 40)) < 1e-6 || d >= 2), ticks.join());
  assert.ok(!ticks.includes(3.42));
}

// Track 3 regression guards: task page parity, bug fixes, unified FigureExportDialog, VersionsPanel polling/hkl.
{
  const { readFileSync } = await import('node:fs');
  const taskSrc = readFileSync(new URL('../src/dara/server/ui/src/pages/task.js', import.meta.url), 'utf8');
  const dialogSrc = readFileSync(new URL('../src/dara/server/ui/src/components/FigureExportDialog.js', import.meta.url), 'utf8');
  const confSrc = readFileSync(new URL('../src/dara/server/ui/src/components/ConfidenceViews.js', import.meta.url), 'utf8');
  const versionsSrc = readFileSync(new URL('../src/dara/server/ui/src/components/VersionsPanel.js', import.meta.url), 'utf8');

  // Critical #1: KnownPhaseNotes hidden whenever shownSel !== null; InternalStandardCard uses shownStandard (from shownSel).
  assert.ok(taskSrc.includes('style={shownSel !== null ? { display: \'none\' } : undefined}'), 'KnownPhaseNotes tracks shownSel');
  assert.ok(taskSrc.includes('block={shownStandard}'), 'InternalStandardCard resolves from shownSel');
  // Critical #2: MeasuredPattern uses scatter (not scattergl).
  assert.ok(!taskSrc.includes("type: 'scattergl'"), 'MeasuredPattern does not use scattergl');
  // High #7: sqrt scale option + compact preview Scale & Reset zoom.
  assert.ok(taskSrc.includes("{ value: 'sqrt', label: '√I' }"), 'sqrt scale option present');
  assert.ok(taskSrc.includes('compact ? <div className="dara-toolbar dara-plot-toolbar">'), 'compact plot shows toolbar');
  // High #8: Identification parity & speed.
  assert.ok(taskSrc.includes('data?.scherrer_by_phase'), 'IdentificationDetail reads precomputed scherrer_by_phase');
  assert.ok(taskSrc.includes("'Pattern & background (CSV)'"), 'Identification pattern.csv label fixed');
  assert.ok(taskSrc.includes('identificationPhaseTableTsv'), 'Identification Copy phase table TSV present');
  // High #9 & #12: No destroyInactiveTabPane on task Tabs, PeakListTab zoom handler, unified FigureExportDialog.
  assert.ok(!taskSrc.includes('destroyInactiveTabPane'), 'Tabs preserve state without destroyInactiveTabPane');
  assert.ok(taskSrc.includes('onFocusTwoTheta={tt => { plotRef.current?.zoomTo?.(tt - 2, tt + 2); revealElement(plotSectionRef.current); }}'), 'PeakListTab zooms plot and brings it into view');
  assert.ok(taskSrc.includes('mode="rietveld"'), 'Rietveld wired to FigureExportDialog');
  assert.ok(dialogSrc.includes("mode === 'rietveld'") && dialogSrc.includes('Current zoom ('), 'FigureExportDialog supports rietveld and zoom bounds');
  assert.ok(confSrc.includes('onFigure = null') && confSrc.includes("label: 'Figure…'"), 'DownloadMenu supports onFigure dialog callback');
  assert.ok(versionsSrc.includes('figureHkl()') && versionsSrc.includes('if (!polling) return undefined;'), 'VersionsPanel forwards the Figure dialog\'s hkl choice and gates polling');
}
