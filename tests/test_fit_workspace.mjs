import assert from 'node:assert/strict';
import {
  FILL_MIN_HEIGHT, PARAMS_OPEN_KEY, foldBoundaryExclusions, plotBoxStyle, readParamsOpen, shownDeltaRows, windowRange, writeParamsOpen,
} from '../src/dara/server/ui/src/components/fitWorkspace.mjs';
import { deltaStrip, deltaText } from '../src/dara/server/ui/src/components/versions.mjs';

// plot box: px, CSS length, fill; the loading box holds the toolbar's room too
assert.deepEqual(plotBoxStyle('fill'), { width: '100%', flex: '1 1 0', minHeight: FILL_MIN_HEIGHT });
assert.deepEqual(plotBoxStyle('fill', true), plotBoxStyle('fill'), 'a filling plot needs no extra room');
assert.deepEqual(plotBoxStyle(420), { width: '100%', minHeight: 420 });
assert.deepEqual(plotBoxStyle(420, true), { width: '100%', minHeight: 'calc(420px + 52px)' });
assert.equal(plotBoxStyle('clamp(320px, 58vh, 1000px)', true).minHeight, 'calc(clamp(320px, 58vh, 1000px) + 52px)');

// differences from the rounded values the strip shows
const row = (key, a, b, extra = {}) => ({ key, label: key, a, b, delta: a === null || b === null ? null : b - a, digits: 2, better: false, ...extra });
const [gof] = shownDeltaRows([row('gof', 1.294, 1.296)]);
assert.equal(gof.a, 1.29);
assert.equal(gof.b, 1.3);
assert.equal(gof.delta, 0.01, 'not 0.002 -> ±0.00');
assert.equal(deltaText(gof), '1.29 → 1.30 (+0.01)');
const [rwp] = shownDeltaRows([row('rwp', 7.104, 6.196)]);
assert.equal(deltaText(rwp), '7.10 → 6.20 (−0.90)');
assert.equal(rwp.better, true, 'a lower Rwp is better');
const [worse] = shownDeltaRows([row('rwp', 6.24, 10.62)]);
assert.equal(worse.better, false);
assert.equal(deltaText(worse), '6.24 → 10.62 (+4.38)');

// unchanged rows: left out, except the fit's own Rwp and GOF
const same = shownDeltaRows([row('rwp', 2.641, 2.644), row('gof', 1.29, 1.29), row('n_unexplained', 0, 0, { digits: 0 }), row('wt:A', 50.001, 49.998)]);
assert.deepEqual(same.map(item => [item.key, Boolean(item.unchanged)]), [['rwp', true], ['gof', true]]);
assert.deepEqual(shownDeltaRows([row('n_unexplained', 0, 1, { digits: 0 })]).map(item => deltaText(item)), ['0 → 1 (+1)']);

// rows without a difference stay as deltaText prints them
assert.deepEqual(shownDeltaRows([row('wt:A', null, null)]), [], 'nothing on either side');
assert.equal(deltaText(shownDeltaRows([row('wt:A', null, 28.987)])[0]), 'new 28.99');
assert.equal(deltaText(shownDeltaRows([row('wt:A', 12.5, null)])[0]), 'removed (was 12.50)');
assert.deepEqual(shownDeltaRows([row('wt:A', null, null, { leBailA: true, leBailB: true })]), [], 'Le Bail on both sides did not change');
const [leBail] = shownDeltaRows([{ ...row('wt:A', 50.351, null), leBailB: true }]);
assert.equal(deltaText(leBail), '50.35 → Le Bail');
const [relative] = shownDeltaRows([{ ...row('wt:A', 49.654, 100), delta: null, relative: 'b' }]);
assert.equal(deltaText(relative), '49.65 → 100.00 (relative)');
assert.equal(shownDeltaRows([row('wt:A', 10, 12.344)])[0].better, false, 'wt% is never better or worse');

// with the rows deltaStrip builds
const strip = shownDeltaRows(deltaStrip(
  { fit_quality: { rwp: 6.244, gof: 1.944 }, weight_percent: { 'Bi2O3_14': 56.81, 'V2O5_59': 33.31 }, peak_diagnostics: { counts_by_class: { significant: 0 } } },
  { fit_quality: { rwp: 10.621, gof: 3.291 }, weight_percent: { 'Bi2O3_14': 73.27, 'V2O5_59': 33.31 }, peak_diagnostics: { counts_by_class: { significant: 1 } } },
));
assert.deepEqual(strip.map(item => item.key), ['rwp', 'gof', 'n_unexplained', 'wt:Bi2O3_14'], 'an unchanged wt% row is left out');

// intensity window of a zoomed region
const x = [10, 11, 12, 13, 14];
assert.deepEqual(windowRange(x, [[1, 5, 9, 3, 100], [2, 4, 10, 2, -50]], 11, 13, 0), [2, 10]);
assert.deepEqual(windowRange(x, [[1, 5, 9, 3, 100]], 11, 13), [2.7, 9.3], '5 % of the span on each side');
assert.deepEqual(windowRange(x, [[1, 5, NaN, 3, 100]], 12, 12, 0.05), null, 'no finite point in the window');
assert.deepEqual(windowRange(x, [[4, 4, 4, 4, 4]], 10, 14), [3.8, 4.2], 'a flat window still has a span');
assert.deepEqual(windowRange(x, [[0, 0, 0, 0, 0]], 10, 14), [-1, 1]);
assert.equal(windowRange([], [[]], 0, 1), null);

// remembered Parameters panel
const memory = () => {
  const values = new Map();
  return { getItem: key => (values.has(key) ? values.get(key) : null), setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key), values };
};
const storage = memory();
assert.equal(readParamsOpen(storage), false, 'closed until the analyst opens it');
writeParamsOpen(true, storage);
assert.equal(storage.values.get(PARAMS_OPEN_KEY), '1');
assert.equal(readParamsOpen(storage), true);
writeParamsOpen(false, storage);
assert.equal(readParamsOpen(storage), false);
const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => { throw new Error('blocked'); } };
assert.equal(readParamsOpen(blocked), false);
assert.doesNotThrow(() => writeParamsOpen(true, blocked));
assert.equal(readParamsOpen(null), false);

// foldBoundaryExclusions: edge-touching cuts trim wmin/wmax; interior stays excluded
assert.deepEqual(
  foldBoundaryExclusions([[9.9, 24.1], [61.3, 100.1]], [9.9, 100.1]),
  { wmin: 24.1, wmax: 61.3, excluded: [], trimmed: true },
);
assert.deepEqual(
  foldBoundaryExclusions([[10.0, 20.0], [35.0, 38.0], [85.0, 100.0]], [10.0, 100.0]),
  { wmin: 20.0, wmax: 85.0, excluded: [[35.0, 38.0]], trimmed: true },
);
assert.deepEqual(
  foldBoundaryExclusions([[30.0, 35.0]], [10.0, 100.0], 15.0, 90.0),
  { wmin: 15.0, wmax: 90.0, excluded: [[30.0, 35.0]], trimmed: false },
);
// whole-pattern guard refuses to collapse below 0.5 deg
assert.deepEqual(
  foldBoundaryExclusions([[10.0, 60.0], [59.8, 100.0]], [10.0, 100.0]),
  { wmin: null, wmax: null, excluded: [[10.0, 60.0], [59.8, 100.0]], trimmed: false },
);

console.log('fit workspace helpers: ok');
