import assert from 'node:assert/strict';
import { anyValue, hklLabel, relIntensity } from '../src/dara/server/ui/src/components/peakTable.mjs';

const minus = '−';
// hkl as on the plot labels: a minus sign for negative indices, spaced then and above 9
assert.equal(hklLabel('1 1 0'), '(110)');
assert.equal(hklLabel('2 1 -1'), `(2 1 ${minus}1)`);
assert.equal(hklLabel('-1 0 2'), `(${minus}1 0 2)`);
assert.equal(hklLabel(' 0 16 2 '), '(0 16 2)');
assert.equal(hklLabel([-1, 1, 0]), `(${minus}1 1 0)`);
assert.equal(hklLabel([1, -1, 0], true), `[1 ${minus}1 0]`, 'subgroup indices in brackets');
// anything that is not three integers is shown as the server sent it
assert.equal(hklLabel('1 0 -1 2'), '1 0 -1 2');
assert.equal(hklLabel('110'), '110');
assert.equal(hklLabel(null), null);
assert.equal(hklLabel(undefined), null);

// Rel. I: a dash for a peak whose profile fit failed or is too weak
assert.equal(relIntensity({ intensity_rel_percent: 12.5 }), 12.5);
assert.equal(relIntensity({ intensity_rel_percent: 12.5, fit_note: 'overlapped' }), 12.5);
assert.equal(relIntensity({ intensity_rel_percent: 12.5, fit_note: 'fit failed' }), null);
assert.equal(relIntensity({ intensity_rel_percent: 3.1, fit_note: 'too weak' }), null);
assert.equal(relIntensity({}), null);

// optional columns: shown only when a row has the value (today's server sends no rel_height_percent)
assert.equal(anyValue([{ a: null }, { a: 0 }], 'a'), true);
assert.equal(anyValue([{ a: null }, {}], 'a'), false);
assert.equal(anyValue([{ fit_note: '' }], 'fit_note'), false);
assert.equal(anyValue(undefined, 'a'), false);

console.log('test_peak_table ok');
