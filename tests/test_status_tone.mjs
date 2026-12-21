import assert from 'node:assert/strict';
import { adoptedTone, gofTone, levelTone, peakCountTone, rwpTone, severityTone, stateTone, toneColor } from '../src/dara/server/ui/src/components/statusTone.mjs';

// Completed is plain text; only problems and activity carry colour.
assert.equal(stateTone('COMPLETED'), null);
assert.equal(stateTone('FIZZLED'), 'fail');
assert.equal(stateTone('CANCELLED'), 'neutral');
assert.equal(stateTone('RUNNING'), 'info');
assert.equal(stateTone('CANCELLING'), 'review');
assert.equal(stateTone(undefined), null);

// Red only for failures; amber for review.
assert.equal(levelTone('high'), 'ok');
assert.equal(levelTone('check'), 'review');
assert.equal(levelTone('ambiguous'), 'review');
assert.equal(levelTone('expert'), 'escalate'); // red means failure only
assert.equal(levelTone('weak'), 'fail');
assert.equal(levelTone('unknown'), 'neutral');
assert.equal(severityTone('warning'), 'review');
assert.equal(severityTone('severe'), 'fail');

// Metrics stay neutral unless a threshold is violated.
assert.equal(gofTone(1.4), 'neutral');
assert.equal(gofTone(2.84), 'neutral');
assert.equal(gofTone(3), 'neutral');
assert.equal(gofTone(3.2), 'review');
assert.equal(gofTone(undefined), 'neutral');
// Rwp: only where the fit's own poor-fit caution stands for the Rwp (above 25 %), not for a GOF alone.
assert.equal(rwpTone(30.48, [{ code: 'poor_fit' }]), 'review');
assert.equal(rwpTone(10.62, [{ code: 'poor_fit' }]), 'neutral');
assert.equal(rwpTone(30.48, []), 'neutral');
assert.equal(rwpTone(30.48, undefined), 'neutral');
assert.equal(peakCountTone(0), 'neutral');
assert.equal(peakCountTone(3), 'review');
assert.equal(adoptedTone(), 'info');

assert.equal(toneColor(null), undefined);
assert.equal(toneColor('neutral'), 'default');
assert.equal(toneColor('fail'), 'red');
console.log('status tone tests passed');
