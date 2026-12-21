import assert from 'node:assert/strict';
import {
  HKL_FONT_PX, HKL_LABEL_PX, HKL_MAX_LABELS, HKL_MAX_LIFT_PX, HKL_ROOM_SHARE, HKL_STRONGEST_ROOM_SHARE, curveValueAt, dAxisTicks, hklLabelPx,
  hklPlotText, hklText,
  lowerIndex, ownedHklCandidates, peakAnchorX, placeHklLabels, stickHklCandidates, topForLabels,
} from '../src/dara/server/ui/src/components/plotLabels.mjs';
import { buildRefinementView } from '../src/dara/server/ui/src/components/refinementPlotState.mjs';

assert.equal(hklText(1, 1, 0), '(110)');
assert.equal(hklText(3, 1, 1), '(311)');
assert.equal(hklText(1, 0, 12), '(1 0 12)');
// One notation app-wide (tables, plot labels, workspace): negative indices carry crystallographic overbars
// (combining macron U+0304 in plain text), spaced only when an index has two digits.
assert.equal(hklText(-1, 0, 2), '(1\u030402)');
assert.equal(hklText(1, 0, -4), '(104\u0304)');
assert.equal(hklText(-10, 2, 3), '(1\u03040\u0304 2 3)');
assert.equal(hklText('2', '2', '-1'), '(221\u0304)', 'numbers given as text');
assert(!/[<>]/.test(hklText(-1, -1, -2)) && /\u0304/.test(hklText(-1, -1, -2)), 'combining overbar, no markup');
assert.equal(hklPlotText(1, 1, 0), '(110)');
assert.equal(hklPlotText(1, 0, -4), '(10<span style="text-decoration: overline">4</span>)');
assert.equal(hklPlotText(-10, 0, -2), '(<span style="text-decoration: overline">10</span> 0 <span style="text-decoration: overline">2</span>)');
assert.equal(hklLabelPx(hklPlotText(1, 0, -4), 10), hklLabelPx('(104)', 10), 'HTML overline tags do not inflate label length');

assert.equal(lowerIndex([1, 2, 3], 2), 1);
assert.equal(lowerIndex([1, 2, 3], 0), 0);
assert.equal(lowerIndex([1, 2, 3], 4), 3);
assert.equal(curveValueAt({ xs: [1, 2, 3], ys: [0, 10, 20] }, 2.5), 15);
assert.equal(curveValueAt({ xs: [1, 2, 3], ys: [0, 10, 20] }, 5), 0, 'outside the curve: nothing');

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

// A fit as the server sends it: Observed, Calculated, Background, Obs − calc, and per phase a base
// trace (the background), its profile (background + the phase) and its Bragg ticks [h, k, l, I].
// `phases`: {name, color, peaks: [[2θ, height, width]], ticks: [[2θ, h, k, l, I]]}.
function fit(phases, { range = [20, 60], step = 0.01, background = 100, observed = null } = {}) {
  const xs = [];
  for (let x = range[0]; x <= range[1] + 1e-9; x += step) xs.push(Number(x.toFixed(4)));
  const own = phases.map(phase => xs.map(x => phase.peaks.reduce((sum, [c, h, w = 0.08]) => sum + h * Math.exp(-(((x - c) / w) ** 2)), 0)));
  const base = xs.map(() => background);
  const calc = xs.map((_, i) => background + own.reduce((sum, ys) => sum + ys[i], 0));
  const data = [
    { name: 'Observed', x: xs, y: observed ? calc.map((value, i) => observed(xs[i], value)) : calc, mode: 'markers', marker: { color: 'rgba(0,0,0,.75)', size: 3 } },
    { name: 'Calculated', x: xs, y: calc, mode: 'lines', line: { color: '#d4380d' } },
    { name: 'Background', x: xs, y: base, mode: 'lines', hoverinfo: 'skip' },
    { name: 'Difference', meta: 'difference', x: xs, y: xs.map(() => 0), xaxis: 'x2', yaxis: 'y2' },
  ];
  phases.forEach((phase, k) => {
    data.push({ name: phase.name, meta: 'phase-profile', legendgroup: phase.name, showlegend: false, hoverinfo: 'none', x: xs, y: base });
    data.push({ name: `${phase.name} (50.00 wt%)`, meta: 'phase-profile', legendgroup: phase.name, x: xs, y: base.map((value, i) => value + own[k][i]) });
    data.push({ name: `${phase.name} (50.00 wt%)`, meta: 'reflection', legendgroup: phase.name, marker: { color: phase.color },
      x: phase.ticks.map(tick => tick[0]), y: phase.ticks.map(() => 0), customdata: phase.ticks.map(tick => tick.slice(1)) });
  });
  return { layout: { xaxis: { range }, yaxis: { domain: [0.36, 1] }, xaxis2: { range, matches: 'x' }, yaxis2: { domain: [0, 0.2] },
    margin: { t: 40, b: 60, l: 80, r: 24 } }, data };
}
const hklOf = view => view.layout.annotations.filter(item => item.textangle === -90);
const calcAt = (plot, x) => curveValueAt({ xs: plot.data[1].x, ys: plot.data[1].y }, x);

{
  // P2: a label belongs to a peak its own phase makes.
  const A = { name: 'A', color: '#c00', peaks: [[30, 1000], [40, 3000, 0.1], [52, 800]],
    ticks: [[30, 1, 1, 1, 100], [40, 2, 0, 0, 300], [52, 2, 2, 0, 80], [55, 3, 1, 1, 5]] };
  const B = { name: 'B', color: '#06c', peaks: [[30.02, 200], [40.25, 600], [45, 400]],
    ticks: [[30.02, 1, 0, 0, 50], [40.25, 1, 1, 0, 150], [45, 2, 1, 1, 100], [50, 3, 1, 0, 120]] };
  const plot = fit([A, B]);
  const options = { plotWidth: 1600, plotHeight: 700, hklLabels: true, showPhaseProfiles: false };
  const full = hklOf(buildRefinementView(plot, options));
  const named = (labels, text) => labels.find(item => item.text === text);
  // Shared line: A makes 1000 of 1200 counts at 30°, so A labels it and B does not.
  assert(named(full, '(111)'), 'the dominant phase labels a shared line');
  assert(!named(full, '(100)'), 'the minor phase of a shared line has no label');
  // No-peak reflection: B has no intensity at 50°, so no label there; a reflection under 3 % of its phase's strongest neither.
  assert(!named(full, '(310)') && !named(full, '(311)'));
  // A label sits on its own phase's peak top, above the curves, in its phase colour, at 12 px.
  const a111 = named(full, '(111)');
  assert(Math.abs(a111.x - 30) < 0.011 && a111.y >= calcAt(plot, a111.x) - 1e-9 && a111.font.color === '#c00' && a111.font.size === HKL_FONT_PX);
  assert(full.every(item => item.xshift === undefined && item.yref === 'y' && item.yanchor === 'bottom'), 'never beside its peak');
  // Shoulder: B's peak at 40.25° on the flank of A's 40° peak. Zoomed in, B's label sits on B's own top,
  // not on the summed curve's maximum next door; in the full view it would float on A's flank: left out.
  const b110Full = named(full, '(110)');
  assert(!b110Full || Math.abs(b110Full.x - 40.25) < 0.011, 'never on the neighbour');
  const zoomed = hklOf(buildRefinementView(plot, { ...options, xRange: [39, 41.5] }));
  const b110 = named(zoomed, '(110)');
  assert(b110 && Math.abs(b110.x - 40.25) < 0.011 && b110.font.color === '#06c', 'the shoulder is labelled at its own top');
  assert(named(zoomed, '(200)') && Math.abs(named(zoomed, '(200)').x - 40) < 0.011);
  // Both phases' strongest peaks in view keep their labels.
  assert(named(full, '(200)') && named(full, '(211)'));
}

{
  // ownedHklCandidates on its own: share, 3 % and apex rules.
  const xs = Array.from({ length: 201 }, (_, i) => 29 + i * 0.01);
  const peak = (c, h, w = 0.05) => xs.map(x => h * Math.exp(-(((x - c) / w) ** 2)));
  const phases = new Map([['A', { xs, ys: peak(30, 1000) }], ['B', { xs, ys: peak(30.03, 300) }]]);
  const reflections = [
    { x: 30, h: 1, k: 1, l: 1, intensity: 100, phase: 'A' },
    { x: 30.03, h: 2, k: 0, l: 0, intensity: 90, phase: 'B' },
    { x: 30.9, h: 2, k: 2, l: 0, intensity: 40, phase: 'A' }, // nothing of A there
    { x: 29.98, h: 1, k: 0, l: 0, intensity: 2, phase: 'A' }, // under 3 % of A's strongest
  ];
  const candidates = ownedHklCandidates(reflections, phases, [29, 31]);
  assert.deepEqual(candidates.map(item => `${item.phase}${item.h}${item.k}${item.l}`), ['A111']);
  assert(Math.abs(candidates[0].x - 30) < 1e-9 && Math.abs(candidates[0].own - 1000) < 1e-6);
  // Without a profile (an old fit) the tick itself is the candidate.
  const bare = ownedHklCandidates([{ x: 30.5, h: 1, k: 0, l: 1, intensity: 10, phase: 'C' }], phases, [29, 31]);
  assert.equal(bare.length, 1);
  assert(Number.isNaN(bare[0].own) && bare[0].x === 30.5);
}

{
  // stickHklCandidates (identification): own stick, the taller phase's stick and an observed peak.
  const sticks = [
    { x: 30, h: 1, k: 1, l: 1, value: 500, phase: 'T', shown: true },
    { x: 30, h: 1, k: 1, l: 1, value: 500, phase: 'T', shown: true }, // a stick is drawn as several points
    { x: 30.05, h: 1, k: 0, l: 0, value: 100, phase: 'M', shown: true },
    { x: 40, h: 2, k: 0, l: 0, value: 200, phase: 'T', shown: true },
    { x: 48, h: 1, k: 0, l: 2, value: 300, phase: 'M', shown: true }, // no observed peak near it
  ];
  const found = stickHklCandidates(sticks, [20, 60], 0.1, [30.02, 40.1]);
  assert.deepEqual(found.map(item => `${item.phase}${item.x}`), ['T30', 'T40']);
  assert.equal(found[0].own, 500);
  assert.equal(stickHklCandidates(sticks, [20, 60], 0.1).length, 3, 'without a peak list every dominant stick');
}

{
  // placeHklLabels: strongest first, no overlap, inside the frame, not lifted by a neighbour.
  const item = (cx, base, extra = {}) => ({ cx, base, lift: 0, px: 30, ...extra });
  const kept = placeHklLabels([item(100, 100), item(110, 100), item(130, 100), item(5, 100), item(300, 20), item(400, 100, { lift: HKL_MAX_LIFT_PX + 1 })],
    { width: 500, height: 200 });
  assert.deepEqual(kept.map(entry => entry.cx), [100, 130], 'overlap, frame (left and top) and lift');
  assert.equal(placeHklLabels(Array.from({ length: 40 }, (_, i) => item(20 + i * 20, 100)), { width: 1000, height: 200 }).length, HKL_MAX_LABELS);
  assert.equal(kept[0].box.right - kept[0].box.left, HKL_LABEL_PX);
}

{
  // hklLabelPx: digits and minus signs 0.58 em, brackets and spaces 0.33 em, plus the 3 px gap.
  assert(Math.abs(hklLabelPx('(102)', 10) - (3 + 10 * (2 * 0.33 + 3 * 0.58))) < 1e-9);
  assert.equal(hklLabelPx(hklText(-1, 0, 2), 10), hklLabelPx('(102)', 10), 'combining overbar adds no width');
  // Room above each label: the top is raised until the label fits inside the frame.
  const top = topForLabels([{ y: 100, px: 40 }, { y: 50, px: 40 }], [0, 105], 200);
  assert(Math.abs((top - 100) / top * 200 - 40) < 1e-9, 'the tallest label just fits');
  assert.equal(topForLabels([{ y: 10, px: 40 }], [0, 105], 200), 105, 'never lowered');
}

{
  // F100, P2/M26: hkl makes room only when a label needs it, at most HKL_ROOM_SHARE of the pattern,
  // or up to HKL_STRONGEST_ROOM_SHARE for the strongest peak's label alone; a label that does not fit
  // is left out (never hung beside its peak), and the pattern keeps its scale.
  const peaks = [[30, 4000], [35.5, 17000], [43, 6000], [57, 3000], [63, 9000]];
  const plot = fit([{ name: 'S', color: '#c00', peaks: peaks.map(([c, h]) => [c, h, 0.1]),
    ticks: [[30, 2, 2, 0, 30], [35.5, 3, 1, 1, 100], [43, 4, 0, 0, 25], [57, 5, 1, 1, 10], [63, 4, 4, 0, 50]] }], { range: [20, 80] });
  const off = buildRefinementView(plot, { plotWidth: 1200, plotHeight: 500 });
  const [bottom0, top0] = off.layout.yaxis.range;
  for (let plotHeight = 200; plotHeight <= 1000; plotHeight += 40) {
    for (let plotWidth = 1000; plotWidth <= 1800; plotWidth += 200) {
      const view = buildRefinementView(plot, { plotWidth, plotHeight, hklLabels: true });
      const labels = hklOf(view);
      const [bottom, top] = view.layout.yaxis.range;
      const share = 1 - (top0 - bottom) / (top - bottom);
      const strongest = labels.some(item => item.text === '(311)');
      assert.equal(bottom, bottom0);
      assert(top >= top0 - 1e-9 && share <= HKL_STRONGEST_ROOM_SHARE + 1e-9, `${plotWidth}x${plotHeight}: at most 40 % room`);
      assert(share <= HKL_ROOM_SHARE + 1e-9 || strongest, `${plotWidth}x${plotHeight}: more than 12 % for the strongest peak's label only`);
      assert(labels.every(item => item.xshift === undefined && item.y < top), `${plotWidth}x${plotHeight}: above its peak, inside the frame`);
      if (!strongest) assert(top <= top0 + 1e-9 || labels.length, 'no room is taken for a label not drawn');
      // A 768 px screen's workspace keeps it; a tiny plot leaves it out where 40 % does not hold the label.
      if (plotHeight >= 320) assert(strongest, `${plotWidth}x${plotHeight}: the strongest peak is labelled`);
      if (plotHeight <= 200) assert(!strongest, `${plotWidth}x${plotHeight}: never more than 40 %`);
    }
  }
  // No other label gains from the strongest peak's extra room: a second peak almost as tall keeps
  // no label where it needs more than 12 % ...
  const twin = fit([{ name: 'S', color: '#c00', peaks: [[35.5, 17000, 0.1], [63, 16500, 0.1], [45, 3000, 0.1]],
    ticks: [[35.5, 3, 1, 1, 100], [63, 4, 4, 0, 97], [45, 2, 2, 2, 18]] }], { range: [20, 80] });
  const twinTexts = plotHeight => hklOf(buildRefinementView(twin, { plotWidth: 1200, plotHeight, hklLabels: true })).map(item => item.text);
  assert.deepEqual(twinTexts(320), ['(311)', '(222)'], 'the strongest peak only');
  assert.deepEqual(twinTexts(440), ['(311)', '(222)', '(440)'], '... and both where 12 % holds the second label');
  // The strongest peak is the tallest drawn: here a peak two phases make (A labels it), not C's
  // peak, though C's own share of its peak is the larger.
  const shared = fit([
    { name: 'A', color: '#c00', peaks: [[35.5, 12000, 0.1]], ticks: [[35.5, 3, 1, 1, 100]] },
    { name: 'B', color: '#06c', peaks: [[35.5, 5000, 0.12]], ticks: [[35.52, 1, 1, 1, 100]] },
    { name: 'C', color: '#363', peaks: [[50, 14000, 0.1]], ticks: [[50, 2, 2, 2, 100]] },
  ], { range: [20, 80] });
  const sharedLabels = hklOf(buildRefinementView(shared, { plotWidth: 1200, plotHeight: 360, hklLabels: true }));
  assert(sharedLabels.some(item => item.text === '(311)' && item.font.color === '#c00'), sharedLabels.map(item => item.text).join());
  // Labels that fit under the data top take no room at all (at 200 px the strongest peak's label
  // does not fit in 40 %).
  const low = fit([{ name: 'S', color: '#c00', peaks: [[30, 17000, 0.1], [50, 2000, 0.1]], ticks: [[30, 1, 1, 1, 100], [50, 2, 0, 0, 10]] }], { range: [20, 80] });
  const lowOff = buildRefinementView(low, { plotWidth: 1400, plotHeight: 200 });
  const lowOn = buildRefinementView(low, { plotWidth: 1400, plotHeight: 200, hklLabels: true });
  assert.deepEqual(hklOf(lowOn).map(item => item.text), ['(200)']);
  assert.deepEqual(lowOn.layout.yaxis.range, lowOff.layout.yaxis.range, 'switching hkl on does not rescale the pattern');
}

{
  // RP1: a lone negative-index peak (1 1 −2) in a ~148 px panel (1366x768) keeps its label within HKL_STRONGEST_ROOM_SHARE.
  const neg = fit([{ name: 'Bi2O3', color: '#3d7a4e', peaks: [[27.25, 7000, 0.04]], ticks: [[27.25, 1, 1, -2, 708]] }],
    { range: [27.0, 27.5], step: 0.005, background: 500 });
  const plain = buildRefinementView(neg, { plotWidth: 1200, plotHeight: 330, hklLabels: false });
  const withHkl = buildRefinementView(neg, { plotWidth: 1200, plotHeight: 330, hklLabels: true });
  const labels = hklOf(withHkl);
  assert.equal(labels.length, 1);
  assert.equal(labels[0].text, hklPlotText(1, 1, -2));
  const [b0, t0] = plain.layout.yaxis.range;
  const [, t1] = withHkl.layout.yaxis.range;
  const share = 1 - (t0 - b0) / (t1 - b0);
  assert(share > 0.12 && share <= HKL_STRONGEST_ROOM_SHARE + 1e-9, `expected share in (0.12, 0.4], got ${share}`);
}

{
  // RM2: peakAnchorX snaps an offset identification stick to the local observed peak apex (not a falling shoulder),
  // so deep zooms keep the strongest peak's hkl label instead of tripping HKL_MAX_LIFT_PX.
  const xs = Array.from({ length: 401 }, (_, i) => Number((33.5 + i * 0.01).toFixed(4)));
  const ys = xs.map(x => 2200 + 15600 * Math.exp(-(((x - 35.494) / 0.035) ** 2)));
  assert(Math.abs(peakAnchorX({ xs, ys }, 35.461, 0.15) - 35.494) < 0.011, 'snaps stick 0.033 deg below apex onto apex');
  assert.equal(peakAnchorX({ xs, ys }, 35.70, 0.15), 35.70, 'shoulder without local max stays at stick position');
  const ident = {
    layout: { xaxis: { range: [10, 90] }, yaxis: { domain: [0.25, 1] }, xaxis2: { range: [10, 90], matches: 'x' }, yaxis2: { domain: [0, 0.18] }, margin: { t: 40, b: 60, l: 80, r: 24 } },
    data: [
      { name: 'Observed', x: xs, y: ys, mode: 'lines' },
      { name: 'Background', x: xs, y: xs.map(() => 2200), mode: 'lines' },
      { name: 'Spinel', meta: 'reference-sticks', legendgroup: 'S', xaxis: 'x2', yaxis: 'y2', x: [35.461, 35.461, null], y: [0, 0.85, null],
        line: { color: '#3d7a4e' }, customdata: [[3, 1, 1, 15000, 100], [3, 1, 1, 15000, 100], [3, 1, 1, 15000, 100]] },
      { name: 'Observed peak', meta: 'observed-peaks', xaxis: 'x2', yaxis: 'y2', x: [35.494, 35.494, null], y: [1.1, 1.6, null] },
    ],
  };
  const zoomed = buildRefinementView(ident, { plotWidth: 1700, plotHeight: 500, xRange: [33.5, 37.5], hklLabels: true });
  const labels = hklOf(zoomed);
  assert(labels.some(item => item.text === '(311)' && Math.abs(item.x - 35.494) < 0.011), `expected (311) at apex, got ${JSON.stringify(labels)}`);
}

{
  // The scatter of the observed points is no taller neighbour: a noisy point beside the top keeps the
  // label, which stands clear of it.
  const plot = fit([{ name: 'N', color: '#363', peaks: [[48.45, 600, 0.12]], ticks: [[48.45, 1, 0, -4, 100]] }],
    { range: [48, 52], background: 700, step: 0.0107, observed: (x, value) => (Math.abs(x - 48.4744) < 0.004 ? value + 160 : value) });
  const [label] = hklOf(buildRefinementView(plot, { plotWidth: 1556, plotHeight: 626, hklLabels: true, showPhaseProfiles: false }));
  assert(label && label.text === hklPlotText(1, 0, -4), 'the label stays, with crystallographic overbar');
  assert(Math.max(...plot.data[0].y) > Math.max(...plot.data[1].y) + 100, 'the fixture has its noisy point');
  assert(label.y >= Math.max(...plot.data[0].y) - 1e-6, 'above the noisy point');
}

{
  // Identification: the label of a reference stick sits above it (the stick is drawn), inside the frame.
  const plot = { layout: { xaxis: { range: [20, 60] }, yaxis: {}, margin: { t: 40, b: 60 } }, data: [
    { name: 'Observed', x: [20, 30, 40, 60], y: [10, 400, 10, 10] },
    { name: 'TiO2', meta: 'reference-sticks', legendgroup: 'T', x: [30, 30, 30], y: [10, 520, null],
      line: { color: '#0072b2' }, customdata: [[1, 0, 1, 510], [1, 0, 1, 510], [1, 0, 1, 510]] },
  ] };
  const view = buildRefinementView(plot, { plotWidth: 1200, plotHeight: 400, hklLabels: true });
  const [label] = hklOf(view);
  assert.equal(label.y, 520, 'above the stick, not across it');
  assert.equal(label.font.color, '#0072b2');
  const [bottom, upper] = view.layout.yaxis.range;
  assert((upper - label.y) / (upper - bottom) * 300 >= hklLabelPx(hklText(1, 0, 1)) - 1e-9, 'inside the frame');
  // With the observed peak list, a stick without an observed peak near it gets no label.
  const listed = { ...plot, data: [...plot.data, { name: 'Observed peak', meta: 'observed-peaks', yaxis: 'y2', x: [45, 45, null], y: [0, 1, null] }] };
  assert.equal(hklOf(buildRefinementView(listed, { plotWidth: 1200, plotHeight: 400, hklLabels: true })).length, 0);
}

{
  // Old fits without phase profiles: a label at its tick, never floating on a taller neighbour; d axis on top.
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
  const on = buildRefinementView(plot, { plotWidth: 1600, plotHeight: 600, hklLabels: true, dAxis: true, selection: { B: false } });
  const labels = hklOf(on);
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
  const zoomed = buildRefinementView(plot, { plotWidth: 1600, plotHeight: 600, hklLabels: true, xRange: [45, 55] });
  assert.deepEqual(hklOf(zoomed).map(item => item.text), ['(200)']);
  const noWavelength = buildRefinementView({ ...plot, layout: { ...plot.layout, meta: {} } }, { dAxis: true });
  assert.equal(noWavelength.layout.xaxis3, undefined, 'no d axis without a wavelength');
  // A weak reflection next to a far taller peak: in the wide view its label would float on the
  // neighbour's flank (left out); zoomed in, it sits on its own peak.
  const xs = Array.from({ length: 101 }, (_, i) => Number((29.5 + i * 0.02).toFixed(2)));
  const ys = xs.map(x => 10 + 190 * Math.exp(-(((x - 30.06) / 0.05) ** 2)) + 4990 * Math.exp(-(((x - 30.6) / 0.08) ** 2)));
  const near = { layout: { xaxis: { range: [10, 90] }, yaxis: {}, margin: { t: 40, b: 60 } }, data: [
    { name: 'Observed', x: xs, y: ys },
    { name: 'A', meta: 'reflection', legendgroup: 'A', x: [30.06], y: [-5], marker: { color: '#c00' }, customdata: [[1, 1, 1, 100]] },
  ] };
  assert.equal(hklOf(buildRefinementView(near, { plotWidth: 800, plotHeight: 600, hklLabels: true })).length, 0);
  const [own] = hklOf(buildRefinementView(near, { plotWidth: 800, plotHeight: 600, hklLabels: true, xRange: [29.8, 30.4] }));
  assert(own && own.y < 300, 'on its own peak (about 200), not the neighbour (about 5000)');
  // √I and Log place the label at the transformed height of the same top.
  const sqrtLabel = hklOf(buildRefinementView(near, { plotWidth: 800, plotHeight: 600, hklLabels: true, xRange: [29.8, 30.4], scale: 'sqrt' }))[0];
  assert(Math.abs(sqrtLabel.y - Math.sqrt(own.y)) < 1e-6);
  const logLabel = hklOf(buildRefinementView(near, { plotWidth: 800, plotHeight: 600, hklLabels: true, xRange: [29.8, 30.4], scale: 'log' }))[0];
  assert(Math.abs(logLabel.y - Math.log10(own.y)) < 1e-6);
}

{
  // Each phase's strongest peak first: a minor phase keeps a label beside a major phase with more
  // peaks than HKL_MAX_LABELS.
  const major = Array.from({ length: 30 }, (_, i) => 21 + i * 1.2);
  const plot = fit([
    { name: 'Major', color: '#c00', peaks: major.map(c => [c, 1000]), ticks: major.map((c, i) => [c, 1, 0, i + 1, 1000 - i]) },
    { name: 'Minor', color: '#06c', peaks: [[57.5, 150]], ticks: [[57.5, 0, 1, 1, 50]] },
  ], { range: [20, 60] });
  const labels = hklOf(buildRefinementView(plot, { plotWidth: 1600, plotHeight: 900, hklLabels: true }));
  assert(labels.length <= HKL_MAX_LABELS);
  assert(labels.some(item => item.font.color === '#06c'), 'the minor phase keeps its strongest peak');
}
console.log('hkl labels and d-axis ticks passed.');
