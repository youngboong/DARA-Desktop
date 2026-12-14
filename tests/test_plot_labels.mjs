import assert from 'node:assert/strict';
import { HKL_MAX_LABELS, dAxisTicks, hklLabelPx, hklText, pickHklLabels, topForLabels } from '../src/dara/server/ui/src/components/plotLabels.mjs';
import { buildRefinementView } from '../src/dara/server/ui/src/components/refinementPlotState.mjs';

assert.equal(hklText(1, 1, 0), '(110)');
assert.equal(hklText(-1, 0, 2), '(1̄02)');
assert.equal(hklText(1, 0, 12), '(1 0 12)');

{
  const reflections = [
    { x: 30, intensity: 100 }, { x: 30.1, intensity: 90 }, { x: 31, intensity: 50 }, { x: 50, intensity: 10 },
  ];
  // The weaker neighbour within the gap is dropped; the result is in 2θ order.
  assert.deepEqual(pickHklLabels(reflections, [20, 60], 0.5).map(item => item.x), [30, 31, 50]);
  // Zooming in (smaller gap in degrees) reveals the neighbour; the window filters.
  assert.deepEqual(pickHklLabels(reflections, [29, 32], 0.05).map(item => item.x), [30, 30.1, 31]);
  const many = Array.from({ length: 100 }, (_, i) => ({ x: 10 + i, intensity: i }));
  assert.equal(pickHklLabels(many, [0, 200], 0.5).length, HKL_MAX_LABELS);
}

{
  const lambda = 1.540598;
  const twoThetaOf = d => (360 / Math.PI) * Math.asin(lambda / (2 * d));
  const ticks = dAxisTicks([10, 80], lambda, 2);
  assert.equal(ticks.tickvals.length, ticks.ticktext.length);
  assert(ticks.ticktext.includes('5') && ticks.ticktext.includes('2') && ticks.ticktext.includes('1.5'));
  ticks.ticktext.forEach((text, i) => assert(Math.abs(twoThetaOf(Number(text)) - ticks.tickvals[i]) < 1e-9));
  ticks.tickvals.forEach((x, i) => { if (i) assert(x - ticks.tickvals[i - 1] >= 2); });
  // A zoomed window gets finer d values.
  const zoomed = dAxisTicks([40, 45], lambda, 0.5);
  assert(zoomed.ticktext.some(text => text.split('.')[1]?.length >= 2), zoomed.ticktext.join());
  assert.equal(dAxisTicks([10, 80], NaN, 2), null);
}

{
  const plot = { layout: { xaxis: { range: [20, 60] }, yaxis: {}, meta: { wavelength_angstrom: 1.540598 } }, data: [
    { name: 'Observed', x: [20, 30, 40, 50, 60], y: [10, 500, 10, 200, 10] },
    { name: 'Difference', meta: 'difference', x: [20, 60], y: [0, 0], xaxis: 'x2', yaxis: 'y2' },
    { name: 'A', meta: 'reflection', legendgroup: 'A', x: [30, 50], y: [-5, -5], marker: { color: 'red' },
      customdata: [[1, 1, 1, 100], [2, 0, 0, 40]], visible: 'legendonly' },
    { name: 'B', meta: 'reflection', legendgroup: 'B', x: [40], y: [-5], marker: { color: 'blue' },
      customdata: [[1, 0, 0, 80]], visible: 'legendonly' },
  ] };
  const off = buildRefinementView(plot, { plotWidth: 1600 });
  assert.equal(off.layout.annotations.length, 2); // Bragg-row labels only
  assert.equal(off.layout.xaxis3, undefined);
  const on = buildRefinementView(plot, { plotWidth: 1600, hklLabels: true, dAxis: true, selection: { B: false } });
  const labels = on.layout.annotations.filter(item => item.textangle === -90);
  assert.deepEqual(labels.map(item => item.text), ['(111)', '(200)']);
  assert.equal(labels[0].y, 500, 'label sits on the curve top');
  assert(labels.every(item => item.yref === 'y' && item.font.color === 'red'), 'main panel, phase colour');
  assert(on.layout.yaxis.range[1] > off.layout.yaxis.range[1], 'room for the labels');
  assert.equal(on.layout.xaxis3.overlaying, 'x');
  assert.deepEqual(on.layout.xaxis3.range, [20, 60]);
  assert(on.layout.xaxis3.tickvals.length > 2);
  assert.equal(on.data.at(-1).xaxis, 'x3', 'an empty trace makes Plotly draw the d axis');
  assert.equal(on.data.length, plot.data.length + 1);
  assert.equal(on.layout.legend.yref, 'container', 'legend above the d labels');
  const zoomed = buildRefinementView(plot, { plotWidth: 1600, hklLabels: true, xRange: [45, 55] });
  assert.deepEqual(zoomed.layout.annotations.filter(item => item.textangle === -90).map(item => item.text), ['(200)']);
  const noWavelength = buildRefinementView({ ...plot, layout: { ...plot.layout, meta: {} } }, { dAxis: true });
  assert.equal(noWavelength.layout.xaxis3, undefined, 'no d axis without a wavelength');
}
{
  // Room above each label: the top is raised until the label fits inside the frame.
  assert.equal(hklLabelPx('(1̄02)', 10), 3 + 6.2 * 5, 'the overbar adds no length');
  const top = topForLabels([{ y: 100, px: 40 }, { y: 50, px: 40 }], [0, 105], 200);
  assert(Math.abs((top - 100) / top * 200 - 40) < 1e-9, 'the tallest label just fits');
  assert.equal(topForLabels([{ y: 10, px: 40 }], [0, 105], 200), 105, 'never lowered');
  // An identification: the reference stick stands above the observed points; its label sits on the stick.
  const plot = { layout: { xaxis: { range: [20, 60] }, yaxis: {}, margin: { t: 40, b: 60 } }, data: [
    { name: 'Observed', x: [20, 30, 40, 60], y: [10, 400, 10, 10] },
    { name: 'TiO2', meta: 'reference-sticks', legendgroup: 'T', x: [30, 30, 30], y: [10, 520, null],
      line: { color: '#0072b2' }, customdata: [[1, 0, 1, 510], [1, 0, 1, 510], [1, 0, 1, 510]] },
  ] };
  const view = buildRefinementView(plot, { plotWidth: 1200, plotHeight: 300, hklLabels: true });
  const [label] = view.layout.annotations.filter(item => item.textangle === -90);
  assert.equal(label.y, 520, 'above the stick, not across it');
  assert.equal(label.font.color, '#0072b2');
  const [bottom, upper] = view.layout.yaxis.range;
  assert((upper - label.y) / (upper - bottom) * 200 >= hklLabelPx(label.text, 11) - 1e-9, 'inside the frame');
  // A short panel: the top rises by at most a quarter of the data range; a label that does not fit
  // above its peak hangs from the top of the frame beside it (the strongest peaks keep their labels).
  const short = buildRefinementView(plot, { plotWidth: 1200, plotHeight: 130, hklLabels: true });
  const hung = short.layout.annotations.filter(item => item.textangle === -90);
  assert.equal(hung.length, 1);
  assert(hung[0].y < short.layout.yaxis.range[1] && hung[0].xshift > 0);
  assert(short.layout.yaxis.range[1] <= 520 + 0.3 * (520 - Math.min(0, 10)) + 1e-9, 'the pattern keeps its height');
}
{
  // Peak snapping within ±0.15°: snaps to true interior local peak tip and ignores a tall neighbor 0.5° away or rising shoulder.
  const xs = [];
  const ys = [];
  for (let i = 0; i <= 100; i += 1) {
    const x = Number((29.5 + i * 0.02).toFixed(2)); // 29.50 .. 31.50
    // Peak A centered at 30.06 (height 200), tall neighbor peak B centered at 30.60 (height 5000).
    const y = 10 + 190 * Math.exp(-(((x - 30.06) / 0.05) ** 2)) + 4990 * Math.exp(-(((x - 30.60) / 0.08) ** 2));
    xs.push(x);
    ys.push(y);
  }
  const plot = {
    layout: { xaxis: { range: [10, 90] }, yaxis: {}, margin: { t: 40, b: 60 }, meta: { wavelength_angstrom: 1.540598 } },
    data: [
      { name: 'Observed', x: xs, y: ys },
      { name: 'A', meta: 'reflection', legendgroup: 'A', x: [30.00], y: [-5], marker: { color: '#c00' },
        customdata: [[1, 1, 1, 100]], visible: 'legendonly' },
    ],
  };
  // Wide view: minGap > 1°, so unclamped minGap/2 would have grabbed the 5000 neighbor at 30.60.
  const view = buildRefinementView(plot, { plotWidth: 800, hklLabels: true });
  const [label] = view.layout.annotations.filter(item => item.textangle === -90);
  assert.ok(Math.abs(label.x - 30.06) < 0.021, `expected label snapped near 30.06, got ${label.x}`);
  assert.ok(label.y < 300, `label must sit on its own peak (~200), not neighbor (~5000); got ${label.y}`);

  // Sqrt scale places hkl label at sqrt(height) and keeps tickvals/ticktext in sync.
  const sqrtView = buildRefinementView(plot, { plotWidth: 800, plotHeight: 320, hklLabels: true, scale: 'sqrt' });
  const [sqrtLabel] = sqrtView.layout.annotations.filter(item => item.textangle === -90);
  assert.ok(Math.abs(sqrtLabel.y - Math.sqrt(label.y)) < 1e-6, 'sqrt hkl label y matches sqrt(height)');
  assert.equal(sqrtView.layout.yaxis.tickvals.length, sqrtView.layout.yaxis.ticktext.length);

  // dAxis + hklLabels ordering: dAxis adds +34px top margin BEFORE hkl headroom calculation.
  const both = buildRefinementView(plot, { plotWidth: 1200, plotHeight: 240, hklLabels: true, dAxis: true });
  const noD = buildRefinementView(plot, { plotWidth: 1200, plotHeight: 240, hklLabels: true, dAxis: false });
  assert.equal(both.layout.margin.t, noD.layout.margin.t + 34);
  assert.ok(both.layout.yaxis.range[1] >= noD.layout.yaxis.range[1], 'smaller plot area with dAxis needs at least as much y headroom');
}
{
  // Multi-phase round-robin: minor phase still receives hkl labels even when major phase has > HKL_MAX_LABELS peaks.
  const majorX = Array.from({ length: 30 }, (_, i) => 15 + i * 2);
  const minorX = [16, 26, 36, 46];
  const obsX = [...majorX, ...minorX].sort((a, b) => a - b);
  const obsY = obsX.map(x => (minorX.includes(x) ? 150 : 1000));
  const multiPlot = {
    layout: { xaxis: { range: [10, 80] }, yaxis: {} },
    data: [
      { name: 'Observed', x: obsX, y: obsY },
      { name: 'Major', meta: 'reflection', legendgroup: 'Major', x: majorX, y: majorX.map(() => -5), marker: { color: '#c00' },
        customdata: majorX.map((_, i) => [1, 0, i + 1, 1000 - i]), visible: 'legendonly' },
      { name: 'Minor', meta: 'reflection', legendgroup: 'Minor', x: minorX, y: minorX.map(() => -5), marker: { color: '#06c' },
        customdata: minorX.map((_, i) => [0, 1, i + 1, 50 - i]), visible: 'legendonly' },
    ],
  };
  const view = buildRefinementView(multiPlot, { plotWidth: 1600, hklLabels: true });
  const hkl = view.layout.annotations.filter(item => item.textangle === -90);
  assert.equal(hkl.length, HKL_MAX_LABELS);
  const minorLabeled = hkl.filter(item => item.font.color === '#06c');
  assert.equal(minorLabeled.length, minorX.length, 'all non-overlapping minor-phase reflections get labeled via round-robin');
}
console.log('hkl labels and d-axis ticks passed.');
