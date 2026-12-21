import assert from 'node:assert/strict';
import test from 'node:test';
import { rirWithheldText } from '../src/dara/server/ui/src/components/identification.mjs';
import { lineText, missingPhases, rirRows, signedText } from '../src/dara/server/ui/src/components/rirView.mjs';
import {
  ANNOTATION_SHOWN_CHARS, MAX_ANNOTATIONS, axisToIntensity, cleanAnnotationText, escapePlotText, intensityToAxis, newAnnotationId, plotAnnotations,
  removeAnnotation, upsertAnnotation,
} from '../src/dara/server/ui/src/components/plotAnnotations.mjs';

// Every phase has a usable line: every phase has an amount.
const body = { complete: true, phases: [
  { phase: 'ZnO_186', phase_label: 'ZnO', line_hkl: '1 0 1', line_two_theta: 36.2531, weight_percent_rir: 56.05, weight_percent_rietveld: 49.65 },
  { phase: 'NiO_225', phase_label: 'NiO', line_hkl: '2 0 0', line_two_theta: 43.2905, weight_percent_rir: 43.95, weight_percent_rietveld: 50.35 },
] };
// One phase without a usable line: no phase has an amount, `missing` names it by key.
const incomplete = { complete: false, missing: ['NiO_225'], phases: [
  { ...body.phases[0], weight_percent_rir: null },
  { phase: 'NiO_225', phase_label: 'NiO', line_hkl: null, line_two_theta: null, weight_percent_rir: null, weight_percent_rietveld: 50.35 },
] };

test('RIR rows carry RIR − Rietveld', () => {
  const rows = rirRows(body);
  assert.equal(rows[0].key, 'ZnO_186');
  assert.ok(Math.abs(rows[0].delta - 6.4) < 1e-9);
  assert.ok(Math.abs(rows[1].delta + 6.4) < 1e-9);
  assert.deepEqual(rirRows(incomplete).map(row => row.delta), [null, null]);
  assert.deepEqual(rirRows(null), []);
  // the line's hkl as the tables and the plot write it
  assert.equal(lineText(body.phases[0]), '(101) 36.25°');
  assert.equal(lineText({ line_hkl: '2 2 -1', line_two_theta: 29.2112 }), '(221\u0304) 29.21°');
  assert.equal(lineText({ line_hkl: '1 0 -1 2', line_two_theta: 30 }), '(1 0 -1 2) 30.00°', 'four indices as sent');
  assert.equal(lineText(incomplete.phases[1]), null);
  assert.equal(signedText(6.4), '+6.4');
  assert.equal(signedText(-9.75), '−9.8');
  assert.equal(signedText(0.01), '0.0');
  assert.equal(signedText(null), '—');
});

test('RIR notice names the phases without a usable line', () => {
  assert.deepEqual(missingPhases(incomplete), ['NiO']);
  assert.deepEqual(missingPhases({ ...incomplete, missing: ['NiO_225', 'ZnO_186'] }), ['NiO', 'ZnO']);
  assert.deepEqual(missingPhases(body), []);
  // A body cached by an older server: no `missing`, the other phases normalised among themselves.
  assert.deepEqual(missingPhases({ complete: false, phases: [{ ...body.phases[0], weight_percent_rir: 100 }, incomplete.phases[1]] }), ['NiO']);
  // the notice is the identification page's one sentence (identification.mjs)
  assert.equal(rirWithheldText(['MnO2']), 'RIR amounts are not given: MnO2 has no usable RIR line.');
  assert.equal(rirWithheldText(['A', 'B']), 'RIR amounts are not given: A and B have no usable RIR line.');
  assert.equal(rirWithheldText(['A', 'B', 'C']), 'RIR amounts are not given: A, B and C have no usable RIR line.');
});

test('annotation text is one line of plain text, escaped for Plotly', () => {
  assert.equal(cleanAnnotationText('  a\nb\tc  '), 'a b c');
  assert.equal(cleanAnnotationText('x'.repeat(130)).length, 120);
  assert.equal(cleanAnnotationText(null), '');
  assert.equal(escapePlotText('<a href="x">&</a>'), '&lt;a href="x"&gt;&amp;&lt;/a&gt;');
  assert.match(newAnnotationId(), /^[A-Za-z0-9_-]{1,40}$/);
});

test('annotation list edits and the Plotly annotations', () => {
  const one = { id: 'a', two_theta: 30, intensity: 100, text: '<b>' };
  let list = upsertAnnotation([], one);
  list = upsertAnnotation(list, { ...one, text: 'moved', two_theta: 31 });
  assert.deepEqual(list, [{ ...one, text: 'moved', two_theta: 31 }]);
  assert.deepEqual(removeAnnotation(list, 'a'), []);
  const full = Array.from({ length: MAX_ANNOTATIONS }, (_, i) => ({ ...one, id: `n${i}` }));
  assert.equal(upsertAnnotation(full, { ...one, id: 'new' }), null);
  assert.equal(upsertAnnotation(full, { ...one, id: 'n3', text: 'edit' })[3].text, 'edit');
  const [drawn] = plotAnnotations([one]);
  assert.equal(drawn.text, '&lt;b&gt;');
  assert.equal(drawn.name, 'user:a');
  assert.deepEqual([drawn.x, drawn.y, drawn.showarrow], [30, 100, false]);
  assert.equal(plotAnnotations([one], { scale: 'log' })[0].y, 2);
});

test('annotations keep their counts in every scale; a long one is cut on the plot', () => {
  const one = { id: 'a', two_theta: 30, intensity: 400, text: 'peak' };
  for (const scale of ['linear', 'sqrt', 'log']) {
    const [drawn] = plotAnnotations([one], { scale });
    assert.ok(Math.abs(axisToIntensity(drawn.y, scale) - 400) < 1e-9, `${scale}: a click there saves the same counts`);
  }
  assert.equal(plotAnnotations([one], { scale: 'sqrt' })[0].y, 20, 'the √I axis plots √I');
  assert.equal(intensityToAxis(-9, 'sqrt'), -3);
  assert.equal(axisToIntensity(-3, 'sqrt'), -9);
  assert.equal(plotAnnotations([one])[0].hovertext, undefined);
  const [cut] = plotAnnotations([{ ...one, text: 'Unidentified shoulder <near> the main peak' }]);
  assert.equal(cut.text, escapePlotText(`${'Unidentified shoulder <near> the main peak'.slice(0, ANNOTATION_SHOWN_CHARS - 1)}…`));
  assert.equal(cut.hovertext, escapePlotText('Unidentified shoulder <near> the main peak'), 'the full text on hover');
  // Near an end of the 2θ window a label extends inwards.
  const anchors = plotAnnotations([21, 50, 79].map((x, i) => ({ ...one, id: `p${i}`, two_theta: x })), { xRange: [20, 80] }).map(item => item.xanchor);
  assert.deepEqual(anchors, ['left', 'center', 'right']);
});
