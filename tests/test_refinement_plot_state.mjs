import assert from 'node:assert/strict';
import {
  BRAGG_ROW_PX, COMPACT_BRAGG_ROW_PX, MARKER_ROW_PX, OBSERVED_LINE_POINTS, SHORT_PLOT_HEIGHT_PX, SHORT_RESIDUAL_MAX_PX,
  buildRefinementView, countedUnexplained, keepUnexplained, readoutValue, rowLabelPx, splitPeakAngles,
} from '../src/dara/server/ui/src/components/refinementPlotState.mjs';

const plot = { layout: { yaxis: {}, xaxis: {} }, data: [
  { name: 'Observed', x: [20, 30], y: [10, 100] },
  ...['A', 'B', 'C'].flatMap(group => [
    { name: group, meta: 'phase-profile', legendgroup: group, x: [20, 30], y: [5, 10], visible: 'legendonly' },
    { name: group, meta: 'reflection', legendgroup: group, x: [20, 30], y: [-20, -20], marker: { color: 'red' }, visible: 'legendonly' },
  ]),
] };
assert.deepEqual(buildRefinementView(plot).rows, ['A', 'B', 'C'], 'phases start selected: their Bragg rows show');
const closed = buildRefinementView(plot, { selection: { A: false, B: false, C: false } });
assert.equal(closed.rows.length, 0);
assert.equal(closed.layout.yaxis3, undefined, 'no rows, no band');
const opened = buildRefinementView(plot, { selection: { A: true, B: false, C: true } });
assert.deepEqual(opened.rows, ['A', 'C']);
// The Bragg rows are positions, not intensities: their own band (y axis 3) under the pattern.
const noRows = buildRefinementView(plot, { selection: { A: true, B: false, C: true }, showReflections: false });
assert.deepEqual(opened.layout.yaxis.range, noRows.layout.yaxis.range, 'the rows take no intensity range');
assert(opened.data.filter(trace => trace.meta === 'reflection' && trace.visible === true).every(trace => trace.yaxis === 'y3'));
assert(opened.layout.yaxis.tickvals.every(value => value >= 0));
assert.equal(opened.layout.xaxis.title.text, ''); // the 2θ title is under the Obs − calc panel only
const remaining = buildRefinementView(plot, { selection: { A: false, B: false, C: true } });
assert.deepEqual(remaining.rows, ['C']);
assert.equal(remaining.data[6].y[0], opened.data[2].y[0]); // no empty row after hiding A
assert.equal(opened.data[2].y[0] - opened.data[6].y[0], BRAGG_ROW_PX, 'one row pitch apart');
const profilesOff = buildRefinementView(plot, { selection: { A: false, B: false, C: true }, showPhaseProfiles: false });
assert.equal(profilesOff.data[1].visible, 'legendonly');
assert.equal(profilesOff.data[5].visible, true, 'a selected phase keeps a full-colour legend entry');
assert(profilesOff.data[5].y.every(value => value === null), 'but draws no profile');
assert.equal(profilesOff.data[6].visible, true); // toolbar preserves C's selection
// The band is the same in Linear, √I and Log.
for (const scale of ['sqrt', 'log']) {
  const other = buildRefinementView(plot, { selection: { A: false, B: false, C: true }, scale });
  assert.deepEqual(other.data[6].y, remaining.data[6].y);
  assert.deepEqual(other.layout.yaxis3, remaining.layout.yaxis3);
  assert.deepEqual(other.layout.annotations[0], remaining.layout.annotations[0]);
}
assert.equal(remaining.layout.annotations[0].yref, 'y3');
assert.equal(remaining.layout.annotations[0].y, remaining.data[6].y[0], 'the row name sits beside its row');
assert.deepEqual(plot.data[6].y, [-20, -20]); // plotting state never mutates source
console.log('Legend selection, compact rows, nonnegative ticks, toolbar persistence and log scale passed.');

{
  // P5 / F2: the band of a server layout (pattern 0.36-1, Obs − calc 0-0.2): compact pitch and
  // capped Obs − calc height on short plots (< SHORT_PLOT_HEIGHT_PX), full BRAGG_ROW_PX on tall plots.
  const server = { ...plot, layout: { xaxis: { range: [20, 30], linecolor: '#c9cdc6', linewidth: 1 }, yaxis: { domain: [0.36, 1] },
    xaxis2: { range: [20, 30], matches: 'x' }, yaxis2: { domain: [0, 0.2] }, margin: { t: 40, b: 60, l: 80, r: 24 } } };
  for (const plotHeight of [388, 420, 626, 900]) {
    let previous = 0;
    const isShort = plotHeight < SHORT_PLOT_HEIGHT_PX;
    const pitch = isShort ? COMPACT_BRAGG_ROW_PX : BRAGG_ROW_PX;
    for (const selection of [{ A: true, B: false, C: false }, { A: true, B: true, C: false }, { A: true, B: true, C: true }]) {
      const view = buildRefinementView(server, { selection, plotHeight, plotWidth: 1200 });
      const area = plotHeight - (view.layout.margin.t ?? 40) - (view.layout.margin.b ?? 60);
      const [bottom, top] = view.layout.yaxis3.domain;
      const bandPx = (top - bottom) * area;
      assert(Math.abs(bandPx - (6 + view.rows.length * pitch)) < 1e-6, `${plotHeight} px: ${bandPx} vs ${6 + view.rows.length * pitch}`);
      assert(bandPx > previous, 'the band grows with the phases');
      previous = bandPx;
      assert.equal(view.layout.yaxis.domain[0], top, 'the pattern starts where the band ends');
      const y2Top = view.layout.yaxis2.domain[1];
      if (isShort) assert(y2Top * area <= SHORT_RESIDUAL_MAX_PX + 1e-6, `${plotHeight} px: residual ${y2Top * area}`);
      else assert.equal(y2Top, 0.2);
      assert(bottom > y2Top && bottom <= 0.36, 'the band takes the room under the pattern first');
      assert(BRAGG_ROW_PX >= 18 && COMPACT_BRAGG_ROW_PX >= 15 && COMPACT_BRAGG_ROW_PX < BRAGG_ROW_PX);
      assert.deepEqual(view.layout.yaxis3.range, [-bandPx, 0].map(value => Math.round(value * 1e6) / 1e6));
      assert.equal(view.layout.xaxis.anchor, 'y3', 'the 2θ axis runs under the band');
      assert.equal(view.layout.xaxis.mirror, true, 'no tick marks mirrored into the pattern');
      assert(view.layout.shapes.some(shape => shape.type === 'line' && shape.yref === 'y domain' && shape.y0 === 1 && shape.y1 === 1),
        'the frame line above the pattern');
    }
  }
  // The row names fit left of the band.
  const named = buildRefinementView({ ...server, data: server.data.map(trace => (trace.meta ? { ...trace, name: `${trace.name}<sub>16.8</sub>O<sub>42</sub>, Pbam (12.0 wt%)` } : trace)) },
    { plotHeight: 420, plotWidth: 1200 });
  assert(named.layout.annotations.every(note => note.text.endsWith('Pbam')));
  assert(named.layout.margin.l >= 20 + 7 * 'A, Pbam'.length + 5 * '16.842'.length);
}

{
  // The pattern (with its band) reaches down to 12 px above the Obs − calc panel, whose 2θ tick
  // labels serve both panels; on a short plot the intensity title is shortened rather than run into
  // the Obs − calc title, and the residual panel gets three ticks at most.
  const server = { ...plot, layout: { xaxis: { range: [20, 30] }, yaxis: { domain: [0.36, 1], title: { text: 'Intensity' } },
    xaxis2: { range: [20, 30], matches: 'x' }, yaxis2: { domain: [0, 0.2], title: { text: 'Obs − calc' } }, margin: { t: 40, b: 60, l: 80, r: 24 } } };
  for (const selection of [{ A: true, B: false, C: false }, { A: false, B: false, C: false }]) {
    const view = buildRefinementView(server, { selection, plotHeight: 600, plotWidth: 1200 });
    const lowest = view.layout.yaxis3 ? view.layout.yaxis3.domain[0] : view.layout.yaxis.domain[0];
    assert(Math.abs((lowest - 0.2) * (600 - 40 - 60) - 12) < 1e-6, `gap ${(lowest - 0.2) * 500}`);
    assert.equal(view.layout.xaxis.showticklabels, false);
    assert.equal(view.layout.yaxis.title.text, 'Intensity (counts)');
    assert.equal(view.layout.yaxis2.nticks, undefined, 'a tall residual panel keeps Plotly\'s ticks');
  }
  const short = { selection: { A: false, B: false, C: false }, plotHeight: 260, plotWidth: 1200 };
  assert.equal(buildRefinementView(server, short).layout.yaxis.title.text, 'Counts');
  assert.equal(buildRefinementView({ ...server, layout: { ...server.layout, meta: { counts: false } } }, short).layout.yaxis.title.text, 'Intensity');
  assert.equal(buildRefinementView(server, short).layout.yaxis2.nticks, 3);
  assert.equal(buildRefinementView(server, { ...short, selection: { A: true, B: true, C: true } }).layout.yaxis.title.text, 'Intensity (counts)',
    'the band keeps the titles apart');
  assert.equal(server.layout.yaxis.domain[0], 0.36, 'the server layout is not changed');
}

{
  // Peak markers come at intensity 0: they are drawn in the top row of the band, wherever the
  // intensity window is, and Auto-Y starts the axis under the lowest shown intensity, not at zero.
  const plot = {
    layout: { xaxis: { range: [10, 80] }, yaxis: {} },
    data: [
      { name: 'Observed', x: [20, 30, 40, 50], y: [1500, 4000, 1600, 1550] },
      { name: 'Missing peaks', meta: 'diagnostic', x: [30, 45], y: [0, 0], mode: 'markers' },
    ],
  };
  const zoomed = buildRefinementView(plot, { xRange: [25, 45], fitY: true });
  const markers = zoomed.data.find(trace => trace.name === 'Missing peaks');
  assert.equal(markers.yaxis, 'y3');
  const [blo, bhi] = zoomed.layout.yaxis3.range;
  assert.ok(markers.y.every(y => y > blo && y < bhi && y > -(3 + MARKER_ROW_PX)), `markers ${markers.y} outside their row`);
  assert.equal(bhi - blo, 2 * 3 + MARKER_ROW_PX, 'a band of the marker row only');
  assert.ok(zoomed.layout.yaxis.range[0] > 1400, 'the intensity axis starts under the visible baseline');
  const full = buildRefinementView(plot, {});
  const fullMarkers = full.data.find(trace => trace.name === 'Missing peaks');
  assert.deepEqual(fullMarkers.y, markers.y, 'the marker row does not move with the window');
  assert.equal(fullMarkers.cliponaxis, false);
  const withTicks = buildRefinementView({ ...plot, data: [...plot.data,
    { name: 'A', meta: 'reflection', legendgroup: 'A', x: [31], y: [0], marker: { color: '#000' } }] }, { selection: { A: true } });
  const tickY = withTicks.data.find(trace => trace.meta === 'reflection').y[0];
  assert.ok(tickY < withTicks.data.find(trace => trace.name === 'Missing peaks').y[0], 'Bragg rows sit below the markers');
  assert.ok(tickY > withTicks.layout.yaxis3.range[0]);
  console.log('diagnostic marker position ok');
}

{
  // A user intensity range (box zoom with Auto-Y off) is the data window: the marker band and the
  // Bragg rows go below it, so nothing leaves the main panel or reaches the Obs − calc panel.
  const plot = {
    layout: { xaxis: { range: [10, 80] }, yaxis: {}, xaxis2: { range: [10, 80], matches: 'x' }, yaxis2: {} },
    data: [
      { name: 'Observed', x: [20, 30, 40, 50], y: [1500, 4000, 1600, 1550] },
      { name: 'Missing peaks', meta: 'diagnostic', x: [30, 45], y: [0, 0], mode: 'markers' },
      { name: 'A', meta: 'reflection', legendgroup: 'A', x: [31], y: [0], marker: { color: '#000' } },
      { name: 'B (12.0 wt%)', meta: 'reflection', legendgroup: 'B', x: [41], y: [0], marker: { color: '#111' } },
    ],
  };
  for (const yRange of [[1500, 5000], [-1345, 8980], [3000, 3100]]) {
    for (const fitY of [false, true]) {
      const view = buildRefinementView(plot, { selection: { A: true, B: true }, yRange, xRange: [25, 45], fitY });
      assert.deepEqual(view.layout.yaxis.range, yRange, 'the window is the axis');
      const [lo, hi] = view.layout.yaxis3.range;
      const markers = view.data.find(trace => trace.name === 'Missing peaks').y[0];
      const rows = view.data.filter(trace => trace.meta === 'reflection').map(trace => trace.y[0]);
      assert(markers < hi && markers > lo, `markers ${markers} not in the band`);
      assert(rows.every(y => y < markers && y > lo), `rows ${rows} outside ${lo}..${markers}`);
      assert.equal(view.layout.annotations.length, 2);
      assert(view.layout.annotations.every(note => note.yref === 'y3' && note.y > lo && note.y < hi));
      assert.deepEqual(view.layout.annotations.map(note => note.text), ['A', 'B'], 'row names without the amount');
      assert(view.layout.yaxis.tickvals.every(value => value >= yRange[0] - 1e-9), 'no ticks under the window');
      assert.equal(view.layout.yaxis.fixedrange, false);
    }
  }
  // Log scale: the user range comes in log10 units; the band is the same as in Linear.
  const logView = buildRefinementView(plot, { selection: { A: true }, scale: 'log', yRange: [3, 3.7] });
  assert.deepEqual(logView.layout.yaxis.range, [3, 3.7]);
  const linearView = buildRefinementView(plot, { selection: { A: true }, yRange: [1000, 5000] });
  assert.deepEqual(logView.data.find(trace => trace.meta === 'reflection' && trace.visible === true).y,
    linearView.data.find(trace => trace.meta === 'reflection' && trace.visible === true).y);
  assert.deepEqual(logView.layout.yaxis3, linearView.layout.yaxis3);
  // Narrow plots (<= 1280 px screens) get a compact legend instead of the fixed 290 px column.
  const narrow = buildRefinementView({ ...plot, layout: { ...plot.layout, margin: { l: 155, r: 290 } } }, { plotWidth: 1216 });
  assert.equal(narrow.layout.margin.r, 24);
  assert.equal(narrow.layout.legend.font.size, 12);
  const wide = buildRefinementView({ ...plot, layout: { ...plot.layout, margin: { l: 155, r: 290 } } }, { plotWidth: 1800 });
  assert.equal(wide.layout.margin.r, 290);
  console.log('user intensity window keeps markers, Bragg rows and labels inside the main panel ok');
}

{
  // The plot div sets the size; a fixed server height would override autosize.
  const sized = { layout: { height: 760, width: 1200, xaxis: { range: [10, 80] }, yaxis: {} },
    data: [{ name: 'Observed', x: [20, 30], y: [10, 100] }] };
  const view = buildRefinementView(sized);
  assert.equal(view.layout.height, undefined);
  assert.equal(view.layout.width, undefined);
  assert.equal(view.layout.autosize, true);
  assert.equal(sized.layout.height, 760); // source layout untouched
  console.log('layout follows the container size ok');
}

// --- audit fixes: exclusion window, pattern title, legend under a narrow plot ---------------------
import { exclusionViewRange, patternTitle, LEGEND_BELOW_WIDTH } from '../src/dara/server/ui/src/components/refinementPlotState.mjs';
{
  assert.equal(exclusionViewRange(null, [10, 100]), null, 'no zoom: nothing to exclude');
  assert.equal(exclusionViewRange([9.9, 100.09], [9.9, 100.09]), null, 'the whole pattern is refused');
  assert.equal(exclusionViewRange([12, 95], [10, 100]), null, 'more than 90 % is refused');
  assert.deepEqual(exclusionViewRange([30, 20], [10, 100]), [20, 30]);
  assert.deepEqual(exclusionViewRange([20, 30], null), [20, 30]);

  assert.equal(patternTitle('xrd_data.xy (Rwp=2.96%)', 'Fe2O3_1000C.xrdml'), 'Fe2O3_1000C.xrdml (Rwp=2.96%)');
  assert.deepEqual(patternTitle({ text: 'xrd_data.xy (Rwp=2.96%)', x: 0.5 }, 'P'), { text: 'P (Rwp=2.96%)', x: 0.5 });
  assert.equal(patternTitle('xrd_data.xy (Rwp=2.96%)', null), 'xrd_data.xy (Rwp=2.96%)');
  const titled = buildRefinementView({ ...plot, layout: { ...plot.layout, title: { text: 'xrd_data.xy (Rwp=1.00%)' } } }, { title: 'S1' });
  assert.equal(titled.layout.title.text, 'S1 (Rwp=1.00%)');

  const below = buildRefinementView({ ...plot, layout: { ...plot.layout, margin: { l: 155, r: 290 } } }, { plotWidth: LEGEND_BELOW_WIDTH - 1 });
  assert.equal(below.layout.legend.orientation, 'h');
  assert.equal(below.layout.margin.r, 24);
  const beside = buildRefinementView({ ...plot, layout: { ...plot.layout, margin: { l: 155, r: 290 } } }, { plotWidth: LEGEND_BELOW_WIDTH });
  assert.notEqual(beside.layout.legend?.orientation, 'h');
  console.log('exclusion window, title and legend placement ok');
}

// --- legend under a narrow plot: rows reserve bottom margin, legend anchored at the figure bottom --
import { legendRowCount, LEGEND_ROW_PX } from '../src/dara/server/ui/src/components/refinementPlotState.mjs';
{
  const base = ['Observed', 'Calculated', 'Background', 'Difference', 'Missing peaks', 'Extra peaks', 'Intensity mismatch']
    .map(name => ({ name, x: [20, 30], y: [1, 2] }));
  const phases = n => Array.from({ length: n }, (_, i) => [
    { name: `Ph${i}<sub>2</sub>O<sub>3</sub> · Cmcm (12.34 wt%)`, meta: 'phase-profile', legendgroup: `P${i}`, x: [20, 30], y: [1, 2], visible: 'legendonly' },
    { name: `Ph${i} ticks`, meta: 'reflection', legendgroup: `P${i}`, showlegend: false, x: [20, 30], y: [0, 0], marker: { color: 'red' }, visible: 'legendonly' },
  ]).flat();
  assert.equal(legendRowCount([], 800), 0);
  assert.equal(legendRowCount([{ name: 'A', x: [1] }, { name: 'B', x: [1], showlegend: false }], 800), 1, 'hidden entries take no room');
  // Plotly draws no entry for a trace without points (an empty marker trace) or a hidden one.
  const long = name => ({ name: `${name} ${'x'.repeat(60)}`, x: [20], y: [1] });
  assert.equal(legendRowCount([long('A'), long('B'), { ...long('C'), x: [], y: [] }, { ...long('D'), visible: false }], 1000), 1);
  assert.equal(legendRowCount([long('A'), long('B'), long('C')], 1000), 2);
  assert.equal(legendRowCount([{ name: 'A', legendgroup: 'g', x: [1] }, { name: 'A2', legendgroup: 'g', x: [1] }], 50), 1, 'a group is one entry');
  const few = legendRowCount([...base, ...phases(2)], 500);
  const many = legendRowCount([...base, ...phases(6)], 500);
  assert.ok(many > few, `more phases need more rows (${few} -> ${many})`);
  assert.ok(legendRowCount([...base, ...phases(6)], 300) >= many, 'a narrower plot needs at least as many rows');
  for (const [n, width] of [[4, 880], [6, 880], [4, 640], [6, 640]]) {
    const view = buildRefinementView({ ...plot, data: [...base, ...phases(n)], layout: { ...plot.layout, margin: { l: 155, r: 290, b: 65 } } }, { plotWidth: width });
    const rows = legendRowCount(view.data, width - 155 - 24);
    assert.equal(view.layout.margin.b, 65 + 10 + rows * LEGEND_ROW_PX, `${n} phases at ${width} px reserve every legend row`);
    assert.equal(view.layout.legend.yref, 'container');
    assert.equal(view.layout.legend.y, 0);
    assert.equal(view.layout.legend.yanchor, 'bottom');
  }
  // Horizontal top legend (identification / Rietveld plot) pins to container top and reserves margin.t.
  const topLeg = buildRefinementView({
    ...plot,
    data: [...base.slice(0, 2), ...phases(3)],
    layout: { ...plot.layout, margin: { l: 80, r: 24, t: 40, b: 60 }, legend: { orientation: 'h', x: 0, y: 1.02, yanchor: 'bottom' } },
  }, { plotWidth: 960 });
  const topRows = legendRowCount(topLeg.data, 960 - 80 - 24);
  assert.equal(topLeg.layout.legend.yref, 'container');
  assert.equal(topLeg.layout.legend.y, 1);
  assert.equal(topLeg.layout.legend.yanchor, 'top');
  assert.ok(topLeg.layout.margin.t >= 14 + topRows * LEGEND_ROW_PX);
  console.log('legend rows reserve bottom margin ok');
}

import { withTreatedObserved } from '../src/dara/server/ui/src/components/refinementPlotState.mjs';
{
  const traces = [
    { x: [1, 2, 3], y: [5, 6, 5], name: 'Observed', type: 'scatter' },
    { x: [1, 2, 3], y: [5, 5, 5], name: 'Calculated', type: 'scatter' },
    { x: [1, 2, 3], y: [0, 1, 0], name: 'Difference', meta: 'difference' },
  ];
  const treated = withTreatedObserved(traces, { intensity: [4, 5, 4] }, 'Observed (smoothed)');
  assert.deepEqual(treated[0].y, [4, 5, 4]);
  assert.equal(treated[0].name, 'Observed (smoothed)');
  assert.equal(treated[2], traces[2]); // the residual stays the measured one
  assert.equal(withTreatedObserved(traces, { intensity: [1] }, 'x'), traces); // other grid: unchanged
  assert.equal(withTreatedObserved(traces, null, 'x'), traces);
  console.log('treated observed trace ok');
}

{
  // P7: while Observed is display-treated, the fit's curves are those of the raw data: Calculated and
  // the drawn phase profiles are faint and say so, the residual and its panel title too; Background,
  // Observed and a phase entry that stands for its Bragg row only keep their look and name.
  const fit = {
    layout: { xaxis: { range: [10, 80] }, yaxis: {}, xaxis2: { range: [10, 80], matches: 'x' }, yaxis2: { title: { text: 'Obs − calc' } } },
    data: [
      { name: 'Observed (Kα2 stripped)', x: [20, 30], y: [5, 9], mode: 'markers' },
      { name: 'Calculated', x: [20, 30], y: [5, 8], mode: 'lines' },
      { name: 'Background', x: [20, 30], y: [4, 4], mode: 'lines' },
      { name: 'Difference', meta: 'difference', xaxis: 'x2', yaxis: 'y2', x: [20, 30], y: [0, 1] },
      { meta: 'phase-profile', legendgroup: 'A', showlegend: false, hoverinfo: 'none', x: [20, 30], y: [4, 4], line: { color: '#3d7a4e', width: 0 } },
      { name: 'A (40.00 wt%)', meta: 'phase-profile', legendgroup: 'A', x: [20, 30], y: [5, 8], fill: 'tonexty', line: { color: '#3d7a4e', width: 1.5 } },
      { name: 'A (40.00 wt%)', meta: 'reflection', legendgroup: 'A', showlegend: false, x: [30], y: [0], marker: { color: '#c00' }, customdata: [[1, 1, 1, 100]] },
    ],
  };
  const byName = (view, start) => view.data.find(trace => String(trace.name).startsWith(start));
  const raw = buildRefinementView(fit, { rawFit: true, showPhaseProfiles: true });
  assert.equal(byName(raw, 'Calculated').name, 'Calculated (raw data)');
  assert.equal(byName(raw, 'Calculated').opacity, 0.35);
  assert.equal(raw.data[5].name, 'A (raw data)');
  // Plotly ignores the opacity of a filled curve (and of the one under it): the profile fades by its colours.
  assert.equal(raw.data[5].line.color, 'rgba(61, 122, 78, 0.35)');
  assert.equal(raw.data[5].line.width, 1.5);
  assert.equal(raw.data[5].fillcolor, 'rgba(61, 122, 78, 0.175)');
  assert.equal(raw.data[4].line.color, 'rgba(61, 122, 78, 0.35)', 'the fill base of the profile is faint too');
  assert.equal(raw.data[4].fillcolor, undefined);
  assert.equal(raw.data[5].opacity, undefined);
  const named = buildRefinementView({ ...fit, data: fit.data.map((trace, index) => (index === 5 ? { ...trace, line: { color: 'teal' } } : trace)) }, { rawFit: true, showPhaseProfiles: true });
  assert.equal(named.data[5].line.color, 'teal', 'a colour that is not hex is kept (opacity only)');
  assert.equal(named.data[5].opacity, 0.35);
  assert.equal(byName(raw, 'Difference').name, 'Difference (raw data)');
  assert.equal(raw.layout.yaxis2.title.text, 'Obs − calc<br>(raw data)');
  assert.equal(byName(raw, 'Background').opacity, undefined);
  assert.equal(raw.data[0].opacity, undefined);
  const rowsOnly = buildRefinementView(fit, { rawFit: true, showPhaseProfiles: false });
  assert.equal(rowsOnly.data[5].name, 'A', 'profiles off: the entry stands for the Bragg row, not raw data');
  const plain = buildRefinementView(fit, { showPhaseProfiles: true });
  assert.equal(byName(plain, 'Calculated').name, 'Calculated');
  assert.equal(byName(plain, 'Calculated').opacity, undefined);
  assert.equal(plain.data[5].line.color, '#3d7a4e');
  assert.equal(plain.data[5].fillcolor, undefined);
  assert.equal(plain.layout.yaxis2.title.text, 'Obs − calc');
  // P19: a curve without a name (the base under a profile) is never reported to the readout.
  assert.equal(plain.data[4].hoverinfo, 'skip');
  assert.equal(plain.data[5].hoverinfo, 'none');
  console.log('raw-data marking of a display-treated fit ok');
}

{
  // P22: a marker trace without a finite point (the page's count left none) takes no marker row.
  const fit = {
    layout: { xaxis: { range: [10, 80] }, yaxis: {} },
    data: [
      { name: 'Observed', x: [20, 30], y: [5, 9] },
      { name: 'A', meta: 'reflection', legendgroup: 'A', x: [30], y: [0], marker: { color: '#c00' } },
      { name: 'Unexplained peaks', meta: 'diagnostic', x: [null], y: [null], mode: 'markers' },
    ],
  };
  assert.deepEqual(buildRefinementView(fit, { plotHeight: 500 }).layout.yaxis3.range, [-(6 + BRAGG_ROW_PX), 0]);
  const marked = { ...fit, data: [...fit.data.slice(0, 2), { ...fit.data[2], x: [40], y: [0] }] };
  assert.deepEqual(buildRefinementView(marked, { plotHeight: 500 }).layout.yaxis3.range, [-(6 + MARKER_ROW_PX + BRAGG_ROW_PX), 0]);
  // ... and with the Bragg rows off there is no band: no trace may stay on y axis 3 then (Plotly would
  // add a default full-height axis whose subplot covers the pattern).
  const bare = buildRefinementView(fit, { plotHeight: 500, showReflections: false });
  assert.equal(bare.layout.yaxis3, undefined);
  assert(bare.data.every(trace => trace.yaxis !== 'y3'), bare.data.map(trace => trace.yaxis).join());
  console.log('empty marker row ok');
}

// --- sqrt Y-scale and clamped log floor ---
{
  const multi = {
    layout: { xaxis: { range: [10, 80] }, yaxis: {}, xaxis2: { range: [10, 80], matches: 'x' }, yaxis2: {} },
    data: [
      { name: 'Observed', x: [20, 30, 40, 50], y: [-16, 0, 100, 25000] },
      { name: 'Calculated', x: [20, 30, 40, 50], y: [0, 4, 100, 24900] },
      { name: 'Background', x: [20, 30, 40, 50], y: [4, 4, 4, 4] },
      { name: 'Difference', meta: 'difference', xaxis: 'x2', yaxis: 'y2', x: [20, 30, 40, 50], y: [-16, -4, 0, 100] },
      { name: 'Missing peaks', meta: 'diagnostic', x: [35], y: [0], mode: 'markers' },
      { name: 'A (80 wt%)', meta: 'phase-profile', legendgroup: 'A', x: [20, 30, 40, 50], y: [0, null, 81, 22500], visible: 'legendonly' },
      { name: 'A (80 wt%)', meta: 'reflection', legendgroup: 'A', x: [40, 50], y: [-10, -10], marker: { color: '#c00' }, visible: 'legendonly' },
    ],
  };
  const view = buildRefinementView(multi, { scale: 'sqrt', selection: { A: true } });
  assert.equal(view.layout.yaxis.type, 'linear', 'sqrt renders on a linear Plotly axis');
  assert.equal(view.layout.yaxis.tickmode, 'array');
  assert.deepEqual(view.data[0].y, [-4, 0, 10, Math.sqrt(25000)], 'signed sqrt on Observed');
  assert.deepEqual(view.data[2].y, [2, 2, 2, 2], 'sqrt on Background');
  assert.deepEqual(view.data[3].y, [-16, -4, 0, 100], 'difference trace on yaxis2 stays untouched');
  assert.deepEqual(view.data[5].y, [0, null, 9, 150], 'phase-profile transforms finite values and preserves nulls');
  assert.deepEqual(multi.data[0].y, [-16, 0, 100, 25000], 'source data is never mutated');
  assert.equal(view.layout.yaxis.tickvals.length, view.layout.yaxis.ticktext.length);
  assert.ok(view.layout.yaxis.tickvals.length >= 4, 'readable sqrt ticks generated');
  // One tick format on every scale: thousands separators, no '1k' next to '20000'.
  assert.ok(view.layout.yaxis.ticktext.includes('1,000') && view.layout.yaxis.ticktext.includes('20,000'),
    `unexpected sqrt ticktext: ${view.layout.yaxis.ticktext.join(', ')}`);
  // Tick positions are sqrt of their labeled original intensities.
  const idx1k = view.layout.yaxis.ticktext.indexOf('1,000');
  assert.ok(Math.abs(view.layout.yaxis.tickvals[idx1k] - Math.sqrt(1000)) < 1e-9);
  const markerY = view.data.find(trace => trace.meta === 'diagnostic').y[0];
  const braggY = view.data.find(trace => trace.meta === 'reflection').y[0];
  const linear = buildRefinementView(multi, { selection: { A: true } });
  assert.equal(braggY, linear.data.find(trace => trace.meta === 'reflection').y[0], 'Bragg rows: the same band as in Linear');
  assert.equal(markerY, linear.data.find(trace => trace.meta === 'diagnostic').y[0]);
  assert.ok(braggY < markerY, 'markers above the Bragg rows');
  assert.equal(view.layout.annotations[0].y, braggY, 'Bragg row label aligns with its row');
  assert.equal(view.layout.annotations[0].text, 'A', 'without the amount');
  assert.equal(view.data[5].name, 'A', 'legend names without the amount');
  // User zoom in sqrt space preserves bounds; the rows stay in their band.
  const zoomed = buildRefinementView(multi, { scale: 'sqrt', selection: { A: true }, yRange: [10, 120] });
  assert.deepEqual(zoomed.layout.yaxis.range, [10, 120]);
  assert.equal(zoomed.data.find(trace => trace.meta === 'reflection').yaxis, 'y3');

  // Log scale floor clamp: a single tiny positive point (1e-4) next to 50000 must not stretch 8+ decades.
  const tinyLog = {
    layout: { xaxis: { range: [10, 80] }, yaxis: {} },
    data: [
      { name: 'Observed', x: [20, 30, 40], y: [1e-4, 500, 50000] },
      { name: 'A', meta: 'reflection', legendgroup: 'A', x: [30], y: [0], marker: { color: '#000' } },
    ],
  };
  const logClamped = buildRefinementView(tinyLog, { scale: 'log', selection: { A: true } });
  const [logLo, logHi] = logClamped.layout.yaxis.range;
  assert.ok(logHi - logLo < 6, `log floor should be clamped (got span ${(logHi - logLo).toFixed(2)} decades)`);
  assert.equal(logClamped.data[1].yaxis, 'y3', 'the Bragg row takes no decade of the log axis');
  // Log ticks: whole decades when the window spans two or more, 1-2-5 steps within a narrower one.
  assert.deepEqual(logClamped.layout.yaxis.ticktext, ['10', '100', '1,000', '10,000']);
  // Plotly takes the tick values of a log axis in data units.
  assert.deepEqual(logClamped.layout.yaxis.tickvals, [10, 100, 1000, 10000]);
  const narrowLog = buildRefinementView({ ...tinyLog, data: [{ name: 'Observed', x: [20, 30, 40], y: [800, 1500, 4000] }] }, { scale: 'log' });
  assert.deepEqual(narrowLog.layout.yaxis.ticktext, ['1,000', '2,000']);
  console.log('sqrt scale and clamped log floor ok');
}

{
  // P6: an analyst's label above the pattern (placed in Log, or in the hkl headroom) stays on the
  // axis in every scale; one outside the 2θ window and a user zoom leave the range alone.
  const one = { layout: { xaxis: { range: [10, 80] }, yaxis: {} }, data: [{ name: 'Observed', x: [20, 30, 40], y: [100, 900, 400] }] };
  const userLabels = [{ two_theta: 30, intensity: 1500 }, { two_theta: 70, intensity: 5000 }];
  const top = (options) => buildRefinementView(one, { ...options, userLabels }).layout.yaxis.range[1];
  const bare = (options) => buildRefinementView(one, options).layout.yaxis.range[1];
  assert(top({ xRange: [10, 50] }) > 1500 && bare({ xRange: [10, 50] }) < 1500, 'Linear');
  assert(top({ xRange: [10, 50], scale: 'sqrt' }) > Math.sqrt(1500), '√I');
  assert(top({ xRange: [10, 50], scale: 'log' }) > Math.log10(1500), 'Log');
  assert(top({ xRange: [10, 80] }) > 5000, 'both labels in the window');
  assert.deepEqual(buildRefinementView(one, { userLabels, yRange: [0, 1000] }).layout.yaxis.range, [0, 1000], 'a user zoom is kept');
  console.log('labels stay on the intensity axis ok');
}

{
  // F88: one axis title and one tick format; F106: no hover box on the curves (the readout shows
  // them), Bragg ticks and markers keep theirs; A7: Observed is a 1 px line over a wide window.
  const xs = Array.from({ length: 3001 }, (_, i) => 10 + i * 0.02);
  const fitPlot = {
    layout: { xaxis: { range: [10, 70] }, yaxis: { title: { text: 'Intensity', standoff: 4 } }, meta: { counts: true } },
    data: [
      { name: 'Observed', x: xs, y: xs.map(x => 100 + 24000 * Math.exp(-(((x - 30) / 0.1) ** 2))), mode: 'markers', marker: { color: 'rgba(0,0,0,.75)', size: 3 },
        hovertemplate: '%{y}' },
      { name: 'Calculated', x: xs, y: xs.map(() => 100), mode: 'lines', hovertemplate: '%{y}' },
      { name: 'Background', x: xs, y: xs.map(() => 100), mode: 'lines', hoverinfo: 'skip' },
      { name: 'Difference', meta: 'difference', x: xs, y: xs.map(() => 0), xaxis: 'x2', yaxis: 'y2', hovertemplate: '%{y}' },
      { name: 'A (40.00 wt%)', meta: 'phase-profile', legendgroup: 'A', x: xs, y: xs.map(() => 100), hovertemplate: '%{y}' },
      { name: 'A (40.00 wt%)', meta: 'reflection', legendgroup: 'A', x: [30], y: [0], marker: { color: '#c00' }, customdata: [[1, 1, 1, 100]], hovertemplate: 'hkl' },
      { name: 'Unexplained peaks', meta: 'diagnostic', x: [40], y: [0], mode: 'markers', hovertemplate: 'peak' },
    ],
  };
  const view = buildRefinementView(fitPlot, { plotWidth: 1400, plotHeight: 600 });
  assert.equal(view.layout.yaxis.title.text, 'Intensity (counts)');
  assert.equal(view.layout.yaxis.title.standoff, 4, 'the server title style stays');
  assert.equal(buildRefinementView({ ...fitPlot, layout: { ...fitPlot.layout, meta: { counts: false } } }).layout.yaxis.title.text, 'Intensity (a.u.)');
  assert(view.layout.yaxis.ticktext.includes('10,000'));
  assert(view.layout.yaxis.ticktext.every(text => /^\d{1,3}(,\d{3})*$/.test(text)), view.layout.yaxis.ticktext.join());
  for (const index of [0, 1, 3, 4]) {
    assert.equal(view.data[index].hoverinfo, 'none', `${view.data[index].name}: no hover box`);
    assert.equal(view.data[index].hovertemplate, undefined);
  }
  assert.equal(view.data[2].hoverinfo, 'skip', 'the background stays out of the hover');
  assert.equal(view.data[5].hovertemplate, '2θ %{x:.4f}°<br>hkl %{text}<br>Intensity: %{customdata[3]:.1f}<extra>A</extra>');
  assert.deepEqual(view.data[5].text, ['(111)']);
  assert.equal(view.data[6].hovertemplate, 'peak');
  assert.equal(view.data[4].name, 'A', 'legend names without the amount');
  assert.equal(fitPlot.data[4].name, 'A (40.00 wt%)', 'source untouched');
  // A7: 3001 points in view: a line in the colour of the markers; a 10° window (501 points): the
  // markers, of which Plotly draws those in view only (maxdisplayed).
  assert(xs.length > OBSERVED_LINE_POINTS);
  assert.equal(view.data[0].mode, 'lines');
  assert.deepEqual(view.data[0].line, { color: 'rgba(0,0,0,.75)', width: 1 });
  assert.equal(view.data[0].name, 'Observed');
  const zoomed = buildRefinementView(fitPlot, { plotWidth: 1400, plotHeight: 600, xRange: [25, 35] });
  assert.equal(zoomed.data[0].mode, 'markers');
  assert.deepEqual(zoomed.data[0].marker, { ...fitPlot.data[0].marker, maxdisplayed: OBSERVED_LINE_POINTS });
  assert.equal(fitPlot.data[0].marker.maxdisplayed, undefined, 'the source trace is not changed');
  console.log('axis title, tick format, curve hover and Observed line ok');
}

// --- zoomed residual panel (yaxis2) rescaling ---
{
  const rietveld = {
    layout: {
      xaxis: { range: [10, 80] },
      yaxis: {},
      xaxis2: { range: [10, 80], matches: 'x' },
      yaxis2: { range: [-1200, 1200] },
    },
    data: [
      { name: 'Observed', x: [15, 30, 35, 40, 70], y: [100, 200, 250, 220, 5000] },
      { name: 'Difference', meta: 'difference', xaxis: 'x2', yaxis: 'y2', x: [15, 30, 35, 40, 70], y: [-1000, -12, 18, 5, 950] },
    ],
  };
  const zoomed = buildRefinementView(rietveld, { xRange: [28, 42], fitY: true });
  assert.equal(zoomed.layout.yaxis2.autorange, false);
  assert.equal(zoomed.layout.yaxis2.fixedrange, true);
  assert.ok(zoomed.layout.yaxis2.range[0] <= -12 && zoomed.layout.yaxis2.range[0] > -30,
    `expected zoomed yaxis2 lower bound near -15, got ${zoomed.layout.yaxis2.range[0]}`);
  assert.ok(zoomed.layout.yaxis2.range[1] >= 18 && zoomed.layout.yaxis2.range[1] < 35,
    `expected zoomed yaxis2 upper bound near 21, got ${zoomed.layout.yaxis2.range[1]}`);

  // All-positive residual inside window still frames zero cleanly.
  const positiveOnly = buildRefinementView(rietveld, { xRange: [34, 42], fitY: true });
  assert.ok(positiveOnly.layout.yaxis2.range[0] < 0 && positiveOnly.layout.yaxis2.range[1] > 18);

  // R1-5: no floor of 1 count on the span: a pattern in fractions keeps its residual readable; a flat
  // zero residual has no span and keeps Plotly's own range.
  const scaled = { ...rietveld, data: rietveld.data.map(trace => ({ ...trace, y: trace.y.map(value => value / 5000) })) };
  const small = buildRefinementView(scaled, { xRange: [28, 42], fitY: true }).layout.yaxis2.range;
  assert.ok(small[0] <= -12 / 5000 && small[1] >= 18 / 5000 && small[1] - small[0] < 0.01, `residual range ${small}`);
  const flat = { ...rietveld, data: [rietveld.data[0], { ...rietveld.data[1], y: [0, 0, 0, 0, 0] }] };
  const flatAxis = buildRefinementView(flat, { xRange: [28, 42], fitY: true }).layout.yaxis2;
  assert.notEqual(flatAxis.autorange, false);
  assert.deepEqual(flatAxis.range, [-1200, 1200], 'the server range, not a made-up one');

  // With Auto-Y off or no zoom, server yaxis2 range is kept.
  const noFit = buildRefinementView(rietveld, { xRange: [28, 42], fitY: false });
  assert.deepEqual(noFit.layout.yaxis2.range, [-1200, 1200]);
  const full = buildRefinementView(rietveld, { fitY: true });
  assert.deepEqual(full.layout.yaxis2.range, [-1200, 1200]);
  // F88: Obs − calc ticks in the format of the intensity axis.
  assert.equal(full.layout.yaxis2.tickformat, ',');

  // Identification stick-strip yaxis2 is never rescaled when zooming.
  const ident = {
    layout: {
      xaxis: { range: [10, 80] },
      yaxis: {},
      xaxis2: { range: [10, 80], matches: 'x' },
      yaxis2: { range: [-0.5, 1.5], ticktext: ['TiO2'] },
    },
    data: [
      { name: 'Observed', x: [15, 30, 40, 70], y: [100, 200, 220, 5000] },
      { name: 'TiO2', meta: 'reference-sticks', legendgroup: 'TiO2', xaxis: 'x2', yaxis: 'y2', x: [30, 30, null], y: [0, 1, null] },
    ],
  };
  const zoomedIdent = buildRefinementView(ident, { xRange: [28, 42], fitY: true });
  assert.deepEqual(zoomedIdent.layout.yaxis2.range, [-0.5, 1.5]);
  console.log('zoomed residual yaxis2 rescaling ok');
}

// --- RP2 (Bragg tick hover), RP3 (cursor readoutValue), RM7/VRM-X1 (identification y2 skip), F12, F27 ---
{
  // RP2: reflection tick gets U+2212 hkl text, Intensity label, no file stem, legend name in <extra>.
  const rp2 = {
    layout: { xaxis: { range: [20, 40] }, yaxis: {} },
    data: [
      { name: 'Observed', x: [20, 40], y: [100, 100] },
      {
        name: 'Bi<sub>2</sub>O<sub>3</sub>, P2₁/c (56.81 wt%)',
        meta: 'reflection',
        legendgroup: 'Bi2O3_14_(cod_9012546)',
        x: [27.249],
        y: [-10],
        marker: { color: '#3d7a4e' },
        customdata: [[1, 1, -2, 708.31, 3.3125]],
        hovertemplate: '2θ %{x:.4f}°<br>d %{customdata[4]:.4f} Å<br>hkl (1 1 -2)<br>Relative reflection intensity: %{customdata[3]:.4g}<br>Bi2O3_14_(cod_9012546)<extra>Bi<sub>2</sub>O<sub>3</sub>, P12<sub>1</sub>/c1</extra>',
      },
    ],
  };
  const view = buildRefinementView(rp2, { plotWidth: 1200, plotHeight: 600 });
  const tick = view.data[1];
  assert.deepEqual(tick.text, ['(11<span style="text-decoration: overline">2</span>)']);
  assert.ok(!tick.hovertemplate.includes('_(cod_'), 'file stem removed');
  assert.ok(!tick.hovertemplate.includes('Relative reflection'), 'intensity renamed');
  assert.equal(tick.hovertemplate, '2θ %{x:.4f}°<br>d %{customdata[4]:.4f} Å<br>hkl %{text}<br>Intensity: %{customdata[3]:.1f}<extra>Bi<sub>2</sub>O<sub>3</sub>, P2₁/c</extra>');
  assert.equal(tick.customdata[0][2], -2, 'customdata stays numeric');

  // RP3: readoutValue interpolates the hovered trace at cursor 2θ, back-converts sqrt, skips y2/y3 rows.
  const flank = { name: 'Calculated', x: [35.5, 35.6, 36.0], y: [17000, 10000, 2500] };
  assert.equal(readoutValue(flank, 36.0, 'linear'), 2500);
  assert.ok(Math.abs(readoutValue(flank, 35.8, 'linear') - 6250) < 1e-6);
  const sqrtTrace = { name: 'Calculated', x: [35.5, 36.0], y: [Math.sqrt(16000), Math.sqrt(2500)] };
  assert.ok(Math.abs(readoutValue(sqrtTrace, 36.0, 'sqrt') - 2500) < 1e-6);
  const diffTrace = { name: 'Difference', meta: 'difference', yaxis: 'y2', x: [35.0, 36.0], y: [-100, 200] };
  assert.equal(readoutValue(diffTrace, 35.5, 'sqrt'), 50, 'difference stays linear even on sqrt scale');
  assert.ok(Number.isNaN(readoutValue({ name: 'A', meta: 'reflection', yaxis: 'y3', x: [35.0], y: [-10] }, 35.0, 'linear')));
  assert.ok(Number.isNaN(readoutValue({ name: 'A', meta: 'reference-sticks', yaxis: 'y2', x: [35.0, 35.0], y: [0, 1] }, 35.0, 'linear')));

  // RM7 + VRM-X1 + F27: identification y2 sticks and legend proxies do not drag Auto-Y or Log down to zero.
  const identFull = {
    layout: { xaxis: { range: [10, 90] }, yaxis: { domain: [0.25, 1] }, xaxis2: { range: [10, 90], matches: 'x' }, yaxis2: { domain: [0, 0.18] } },
    data: [
      { name: 'Observed', x: [10, 35.5, 90], y: [2100, 17800, 2200] },
      { name: 'Background', x: [10, 35.5, 90], y: [2100, 2500, 2200] },
      { name: 'Spinel', meta: 'reference-sticks', legendgroup: 'S', showlegend: false, xaxis: 'x2', yaxis: 'y2', x: [35.5, 35.5, null], y: [0, 0.85, null] },
      { name: 'Observed peak', meta: 'observed-peaks', showlegend: false, xaxis: 'x2', yaxis: 'y2', x: [35.5, 35.5, null], y: [1.1, 1.6, null] },
      { name: 'Spinel', meta: 'reference-legend', legendgroup: 'S', mode: 'markers', marker: { symbol: 142, color: '#3d7a4e' }, x: [null], y: [null], hoverinfo: 'skip', showlegend: true },
    ],
  };
  const linAuto = buildRefinementView(identFull, { fitY: true, scale: 'linear' });
  assert.ok(linAuto.layout.yaxis.range[0] > 1400 && linAuto.layout.yaxis.range[0] < 2100, `Auto-Y bottom lifted off 0: ${linAuto.layout.yaxis.range}`);
  const logAuto = buildRefinementView(identFull, { fitY: true, scale: 'log' });
  assert.ok(logAuto.layout.yaxis.range[0] > Math.log10(2100 * 0.7), `Log bottom follows observed min: ${logAuto.layout.yaxis.range}`);
  assert.equal(legendRowCount(identFull.data, 800), 1);
  const hiddenPhase = buildRefinementView(identFull, { selection: { S: false } });
  assert.equal(hiddenPhase.data[2].visible, 'legendonly');
  assert.equal(hiddenPhase.data[4].visible, 'legendonly');

  // F12: countedUnexplained + keepUnexplained distinguish significant (53 filled) vs minor (153 open); splitPeakAngles parses angles.
  const diag = {
    missing_classified: [
      { two_theta: 13.68, class: 'noise' },
      { two_theta: 30.424, class: 'minor' },
      { two_theta: 31.935, class: 'significant' },
      { two_theta: 46.578, class: 'significant' },
      { two_theta: 57.01, class: 'minor' },
    ],
  };
  const counted = countedUnexplained(diag);
  assert.deepEqual([...counted], [30.424, 31.935, 46.578, 57.01]);
  const kept = keepUnexplained([
    { name: 'Unexplained peaks', meta: 'diagnostic', x: [13.68, 30.42, 31.93, 46.58, 57.01], y: [0, 0, 0, 0, 0], marker: { color: '#cf1322', symbol: 53, size: 7 } },
  ], counted)[0];
  assert.deepEqual(kept.x, [30.42, 31.93, 46.58, 57.01]);
  assert.deepEqual(kept.marker.symbol, [153, 53, 53, 153]);
  assert.deepEqual(splitPeakAngles('2 significant unexplained peaks at 31.93°, 46.58° (largest 2.8 % of the strongest peak).'), [
    { text: '2 significant unexplained peaks at ', value: null },
    { text: '31.93°', value: 31.93 },
    { text: ', ', value: null },
    { text: '46.58°', value: 46.58 },
    { text: ' (largest 2.8 % of the strongest peak).', value: null },
  ]);
  assert.equal(splitPeakAngles('Refined displacement shifts peaks by +0.18° at 30° 2θ.'), null);

  // RA12: top d-spacing axis (xaxis3) inherits unified secondary tickfont colour (#4a504c).
  const withD = buildRefinementView({
    layout: {
      meta: { wavelength_angstrom: 1.5406 },
      xaxis: { range: [20, 60], tickcolor: '#c9cdc6', tickfont: { color: '#4a504c' } },
      yaxis: {},
    },
    data: [{ name: 'Observed', x: [20, 40, 60], y: [100, 1000, 100] }],
  }, { dAxis: true, plotWidth: 1000, plotHeight: 500 });
  assert.equal(withD.layout.xaxis3.tickfont?.color, '#4a504c');
  const withDFallback = buildRefinementView({
    layout: {
      meta: { wavelength_angstrom: 1.5406 },
      xaxis: { range: [20, 60] },
      yaxis: {},
    },
    data: [{ name: 'Observed', x: [20, 40, 60], y: [100, 1000, 100] }],
  }, { dAxis: true, plotWidth: 1000, plotHeight: 500 });
  assert.equal(withDFallback.layout.xaxis3.tickfont?.color, '#4a504c');
  console.log('RP2, RP3, RM7/VRM-X1, F12, F27, RA12 tests ok');

  // rowLabelPx strips HTML tags (italic, sub, overline span) and combining U+0304 macrons accurately
  const htmlLabel = 'Zn<sub>2</sub>GeO<sub>4</sub>, <i>R</i><span style="text-decoration:overline">3</span>';
  const combiningLabel = 'Zn<sub>2</sub>GeO<sub>4</sub>, R3\u0304';
  assert.equal(rowLabelPx(htmlLabel), 7 * 9 + 5 * 2);
  assert.equal(rowLabelPx(combiningLabel), rowLabelPx(htmlLabel));
  const overlineView = buildRefinementView({
    layout: { xaxis: { range: [10, 80] }, yaxis: {}, margin: { l: 40, r: 24, t: 40, b: 60 } },
    data: [
      { name: 'Observed', x: [20, 40], y: [100, 1000] },
      { name: `${htmlLabel} (50.0 wt%)`, meta: 'reflection', legendgroup: 'ZGO', x: [30], y: [0], marker: { color: '#3d7a4e' } },
    ],
  }, { plotWidth: 1000, plotHeight: 500 });
  assert.equal(overlineView.layout.margin.l, Math.ceil(20 + 7 * 9 + 5 * 2));
  console.log('rowLabelPx HTML & combining overbar tests ok');
}
