import assert from 'node:assert/strict';
import test from 'node:test';
import {
  completedRefinements, isIdentification, median, peakStatusText, pendingRefinements, phasesFoundText, refinedTasks, refineQueuedText, rirAmounts, rirText, rirWithheldText,
  scherrerByPhase, sizeText, stoppedRefinement, unassignedPeaks, verifyMarks,
} from '../src/dara/server/ui/src/components/identification.mjs';

test('identification mode and summary texts', () => {
  assert.equal(isIdentification({ analysis_mode: 'identification' }), true);
  assert.equal(isIdentification({ analysis_mode: 'known_mixture' }), false);
  assert.equal(isIdentification(null), false);
  assert.equal(peakStatusText({ observed: 32, assigned: 32, unexplained: 0 }), 'All 32 peaks assigned');
  // The Peaks tab's list decides, not the workspace's count of significant unexplained peaks (task 4: 87 of 95, 0 unexplained).
  assert.equal(peakStatusText({ observed: 95, assigned: 87, unexplained: 0 }), '87 of 95 peaks assigned');
  assert.equal(unassignedPeaks({ observed: 95, assigned: 87, unexplained: 0 }), 8);
  assert.equal(peakStatusText({ observed: 158, assigned: 132, unexplained: 4 }), '132 of 158 peaks assigned');
  assert.equal(unassignedPeaks({ observed: 22, assigned: 22, unexplained: 0 }), 0);
  assert.equal(peakStatusText({ observed: 1, assigned: 1 }), 'All 1 peak assigned');
  assert.equal(peakStatusText({ observed: 0, assigned: 0 }), null);
  assert.equal(peakStatusText({ observed: 5 }), null);
  assert.equal(unassignedPeaks({ observed: 5 }), null);
  assert.equal(peakStatusText(null), null);
  assert.equal(refineQueuedText(23, ['CuO', 'Mn3O4']), 'Task 23 queued: Rietveld refinement of CuO, Mn3O4');
  assert.equal(phasesFoundText([{}, {}]), '2 phases found');
  assert.equal(phasesFoundText([{}]), '1 phase found');
  assert.deepEqual(refinedTasks({ refined_as: [122, 'x'] }), [122]);
  assert.deepEqual(refinedTasks({}), []);
  // Each refinement with its status: a cancelled, failed or deleted one is none to open.
  const refined_as = [{ task_id: 21, status: 'COMPLETED' }, { task_id: 22, status: 'CANCELLED' }, { task_id: 23, status: 'MISSING' }];
  assert.deepEqual(refinedTasks({ refined_as }), [21]);
  assert.deepEqual(stoppedRefinement({ refined_as }), { id: 22, text: 'was cancelled' }, 'the newest attempt still there');
  assert.deepEqual(stoppedRefinement({ refined_as: [{ task_id: 24, status: 'FIZZLED' }] }), { id: 24, text: 'failed' });
  assert.equal(stoppedRefinement({ refined_as: [...refined_as, { task_id: 25, status: 'RUNNING' }] }), null, 'a newer one runs');
  assert.deepEqual(refinedTasks({ refined_as: [...refined_as, { task_id: 25, status: 'RUNNING' }] }), [21, 25]);
  // RM4: completed vs pending split for the header
  assert.deepEqual(completedRefinements({ refined_as: [...refined_as, { task_id: 25, status: 'RUNNING' }, { task_id: 26, status: 'READY' }] }), [21]);
  assert.deepEqual(completedRefinements({ refined_as: [122] }), [122], 'legacy bare id counts as completed');
  assert.deepEqual(pendingRefinements({ refined_as: [...refined_as, { task_id: 25, status: 'RUNNING' }, { task_id: 26, status: 'READY' }] }),
    [{ id: 25, status: 'RUNNING', text: 'running' }, { id: 26, status: 'READY', text: 'queued' }]);
  assert.deepEqual(pendingRefinements({ refined_as }), []);
  assert.equal(stoppedRefinement({ refined_as: [122] }), null);
});

test('Scherrer size per phase: the median over its peaks with a size', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  assert.equal(median([null, 'x']), null);
  const sizes = scherrerByPhase([
    { phase: 'A', size_nm: 40 }, { phase: 'A', size_nm: 50 }, { phase: 'A', size_nm: null }, { phase: 'A', size_nm: 44 },
    { phase: 'B', size_nm: 30 }, { phase: null, size_nm: 99 },
  ]);
  assert.deepEqual(sizes, { A: { median: 44, n: 3 }, B: { median: 30, n: 1 } });
  assert.equal(sizeText(sizes.A), '44 nm');
  assert.equal(sizeText(undefined), '—');
  assert.equal(rirText(56.02), '56.0');
  assert.equal(rirText(null), null);
});

test('RIR amounts only when every phase has one; the line under the table names the others', () => {
  const spinel = { formula: 'Mn9.544Cr14.456O32', rir_weight_percent: 100 };
  // Today's server: the phase without a usable line has no amount, the other one 100 %.
  const today = rirAmounts([spinel, { formula: 'MnO2', rir_weight_percent: null }], false);
  assert.deepEqual([today.shown, today.withheld], [false, true]);
  assert.deepEqual(today.missing.map(row => row.formula), ['MnO2']);
  // The coming server withholds every amount: not shown, and the phases alone cannot name the one without.
  assert.deepEqual(rirAmounts([{ ...spinel, rir_weight_percent: null }, { formula: 'MnO2' }], false), { shown: false, withheld: true, missing: [] });
  // No RIR at all (not calculated): dashes, nothing withheld.
  assert.deepEqual(rirAmounts([{ formula: 'MnO2' }], null), { shown: false, withheld: false, missing: [] });
  const all = rirAmounts([{ rir_weight_percent: 64.9 }, { rir_weight_percent: '35.1' }], true);
  assert.deepEqual([all.shown, all.withheld], [true, false]);
  assert.equal(rirAmounts([]).shown, false);
  assert.equal(rirWithheldText(['MnO2']), 'RIR amounts are not given: MnO2 has no usable RIR line.');
  assert.equal(rirWithheldText(['MnO2', 'Mn3O4', 'CuO']), 'RIR amounts are not given: MnO2, Mn3O4 and CuO have no usable RIR line.');
  assert.equal(rirWithheldText([]), 'RIR amounts are not given: not every phase has a usable RIR line.');
});

test('review marks of a matched phase: lattice shift of 1.0 % or more as printed, fewer than half of the peaks', () => {
  assert.deepEqual(verifyMarks({ lattice_scale: 1.02, matched: 9, expected: 10 }), ['large shift: verify']);
  assert.deepEqual(verifyMarks({ lattice_scale: 0.99, matched: 5, expected: 10 }), ['large shift: verify']);
  assert.deepEqual(verifyMarks({ lattice_scale: 1.0094, matched: 8, expected: 8 }), []); // printed +0.9 %
  assert.deepEqual(verifyMarks({ lattice_scale: 1.001, matched: 4, expected: 10 }), ['few peaks matched: verify']);
  assert.deepEqual(verifyMarks({ lattice_scale: 1.015, matched: 2, expected: 5 }), ['large shift: verify', 'few peaks matched: verify']);
  assert.deepEqual(verifyMarks({ lattice_scale: null, matched: null, expected: 0 }), []);
  assert.deepEqual(verifyMarks(undefined), []);
});

{
  const { NOT_VERIFIED, agreementText } = await import('../src/dara/server/ui/src/components/identification.mjs');
  assert.equal(NOT_VERIFIED, 'Peak matching only · not verified by a fit');
  assert.equal(agreementText({ task_id: 9, agree: null, status: 'RUNNING' }, 'Rietveld'), 'Rietveld Task 9: running');
  assert.equal(agreementText({ task_id: 19, agree: null, status: 'READY' }, 'Rietveld'), 'Rietveld Task 19: queued');
  assert.equal(agreementText({ task_id: 18, agree: null, status: 'FIZZLED' }, 'Rietveld'), 'Rietveld Task 18: failed');
  assert.equal(agreementText({ task_id: 17, agree: null, status: 'MISSING' }, 'Rietveld'), 'Rietveld Task 17: deleted');
  assert.equal(agreementText({ task_id: 16, agree: null, status: 'CANCELLING' }, 'Rietveld'), 'Rietveld Task 16: stopping');
  assert.equal(agreementText({ task_id: 9, agree: true }, 'Rietveld'), 'Rietveld Task 9: same phases');
  assert.equal(agreementText({ task_id: 4, agree: false, only_here: ['ZnO'], only_there: ['V2O5', 'TiO2'] }, 'Identification'),
    'Identification Task 4: phases differ (only here ZnO; only in Task 4 V2O5, TiO2)');
  console.log('agreement text ok');
}
