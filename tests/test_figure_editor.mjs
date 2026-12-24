import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EMPTY_FIGURE_EDITS, addHkl, addTextBox, axToTwoTheta, cleanFigureEdits, deleteItems,
  dragDeltaAx, hasFigureEdits, hideHkl, hklParts, moveHkl, moveItems, moveLegend,
  nearestReflections, removeTextBox, resetHklMove, resetLegend, resetMovedItems,
  selectionKey, setAxisLabel, setFontSize, setHeightRatio, setLegendHidden, setPhaseLabel,
  stageFracToAx, toggleHklLeader, toggleHklLeaderMany, toggleSelection, unhideHkl,
  updateTextBox, updateTextBoxesMany,
} from '../src/dara/server/ui/src/components/figureEditor.mjs';

test('figureEditor coordinate transforms and nearestReflections', () => {
  const axesBox = { left: 0.1, top: 0.1, width: 0.8, height: 0.7 };
  assert.deepEqual(stageFracToAx(0.5, 0.45, axesBox), { ax_x: 0.5, ax_y: 0.5, inside: true });
  assert.equal(stageFracToAx(0.05, 0.5, axesBox).inside, false);
  assert.equal(axToTwoTheta(0.5, [10, 90]), 50);

  const delta = dragDeltaAx(40, -35, 1000, 1000, axesBox);
  assert.ok(Math.abs(delta.dAxX - 0.05) < 1e-9);
  assert.ok(Math.abs(delta.dAxY - 0.05) < 1e-9);

  const refls = [
    { id: '0:27.700:(1 2 0)', two_theta: 27.7, hkl: [1, 2, 0], phase_index: 0, rel_pct: 100 },
    { id: '1:27.900:(0 1 1)', two_theta: 27.9, hkl: [0, 1, 1], phase_index: 1, rel_pct: 40 },
    { id: '0:33.400:(2 0 0)', two_theta: 33.4, hkl: [2, 0, 0], phase_index: 0, rel_pct: 55 },
  ];
  const near = nearestReflections(refls, 27.72, { radius: 0.5 });
  assert.equal(near.length, 2);
  assert.equal(near[0].id, '0:27.700:(1 2 0)');
  assert.deepEqual(hklParts([-2, 1, 0]), {
    spaced: false,
    items: [
      { text: '2', overline: true },
      { text: '1', overline: false },
      { text: '0', overline: false },
    ],
  });
  assert.equal(hklParts([0, 16, 0]).spaced, true);
});

test('figureEditor reducers track HKL hide/add/move/leader, text boxes, phases, legend, axes', () => {
  let state = EMPTY_FIGURE_EDITS;
  assert.equal(hasFigureEdits(state), false);
  assert.equal(cleanFigureEdits(state), null);

  state = setPhaseLabel(state, 'Bi2O3_14_(P21/c)', 'α-Bi_2O_3');
  state = setAxisLabel(state, 'x', '2θ (°)');
  state = setAxisLabel(state, 'y', 'Intensity (arb.)');
  state = moveLegend(state, 0.72, 0.88);
  assert.equal(hasFigureEdits(state), true);

  state = hideHkl(state, '0:27.700:(1 2 0)');
  assert.deepEqual(state.hkl_hidden, ['0:27.700:(1 2 0)']);
  // Re-adding a previously hidden auto reflection unhides it
  state = addHkl(state, { id: '0:27.700:(1 2 0)', two_theta: 27.7, hkl: [1, 2, 0], phase_index: 0 }, true);
  assert.deepEqual(state.hkl_hidden, []);

  // Adding a brand-new reflection adds it to hkl_added, and moving + leader updates it
  state = addHkl(state, { id: '1:35.100:(2 1 1)', two_theta: 35.1, hkl: [2, 1, 1], phase_index: 1 }, true);
  assert.equal(state.hkl_added.length, 1);
  state = moveHkl(state, { id: '1:35.100:(2 1 1)', custom: true }, 0.44, 0.62);
  state = toggleHklLeader(state, { id: '1:35.100:(2 1 1)', custom: true });
  assert.equal(state.hkl_added[0].leader, true);
  state = resetHklMove(state, '1:35.100:(2 1 1)');
  assert.equal(state.hkl_added[0].ax_x, undefined);

  // Moving auto HKL + toggling leader
  state = moveHkl(state, { id: '0:27.700:(1 2 0)', custom: false }, 0.35, 0.81);
  state = toggleHklLeader(state, { id: '0:27.700:(1 2 0)', custom: false });
  assert.equal(state.hkl_moves['0:27.700:(1 2 0)'].leader, true);
  state = unhideHkl(hideHkl(state, '0:27.700:(1 2 0)'), '0:27.700:(1 2 0)');
  assert.equal(state.hkl_moves['0:27.700:(1 2 0)'], undefined);

  // Text boxes
  state = addTextBox(state, { id: 'tb1', text: 'ZnO peak', ax_x: 0.4, ax_y: 0.6, color: '#0072B2', fontsize: 9, boxed: true });
  state = updateTextBox(state, 'tb1', { text: 'Updated note', boxed: false });
  assert.equal(state.text_boxes[0].text, 'Updated note');
  assert.equal(state.text_boxes[0].boxed, false);
  state = removeTextBox(state, 'tb1');
  assert.equal(state.text_boxes.length, 0);

  state = setLegendHidden(resetLegend(state), true);
  const clean = cleanFigureEdits(state);
  assert.equal(clean.legend_hidden, true);
  assert.equal(clean.legend_pos, undefined);
});

test('figureEditor multi-select, batch actions, font sizes, and height_ratio', () => {
  const a = { kind: 'hkl', id: '0:27.700:(1 2 0)' };
  const b = { kind: 'hkl', id: '1:35.100:(2 1 1)' };
  const xAxis = { kind: 'xlabel', id: 'xlabel' };
  let sel = toggleSelection([], a, false);
  assert.equal(selectionKey(sel[0]), 'hkl:0:27.700:(1 2 0)');
  sel = toggleSelection(sel, b, true);
  assert.equal(sel.length, 2);
  // Toggling existing item removes it
  assert.deepEqual(toggleSelection(sel, a, true), [b]);
  // Axis label is single-focus and never mixes with draggable items
  assert.deepEqual(toggleSelection(sel, xAxis, true), [xAxis]);
  assert.deepEqual(toggleSelection([xAxis], a, true), [a]);

  let state = EMPTY_FIGURE_EDITS;
  state = setFontSize(state, 'xlabel_size', 12.26);
  assert.equal(state.xlabel_size, 12.5);
  state = setFontSize(state, 'tick_size', 2);
  assert.equal(state.tick_size, 5);
  state = setFontSize(state, 'legend_size', 25);
  assert.equal(state.legend_size, 20);
  state = setFontSize(state, 'hkl_size', 7.5);
  state = setHeightRatio(state, 0.88);
  assert.equal(state.height_ratio, 0.88);
  state = setHeightRatio(state, 2.0);
  assert.equal(state.height_ratio, 1.3);
  assert.equal(hasFigureEdits(state), true);
  const cleanSizes = cleanFigureEdits(state);
  assert.equal(cleanSizes.xlabel_size, 12.5);
  assert.equal(cleanSizes.height_ratio, 1.3);
  assert.equal(cleanSizes.ylabel_size, undefined);

  state = addTextBox(state, { id: 'tb1', text: 'A', ax_x: 0.2, ax_y: 0.3, color: '#000000', fontsize: 8, boxed: true });
  state = addTextBox(state, { id: 'tb2', text: 'B', ax_x: 0.5, ax_y: 0.6, color: '#000000', fontsize: 8, boxed: true });
  state = updateTextBoxesMany(state, ['tb1', 'tb2'], { color: '#2b6cb0', boxed: false, fontsize: 10 });
  assert.ok(state.text_boxes.every(tb => tb.color === '#2b6cb0' && tb.boxed === false && tb.fontsize === 10));

  const h1 = { id: '0:27.700:(1 2 0)', ax_x: 0.3, ax_y: 0.5, custom: false, leader: false };
  const h2 = { id: '1:35.100:(2 1 1)', ax_x: 0.6, ax_y: 0.4, custom: false, leader: false };
  state = moveItems(state, [
    { kind: 'hkl', id: h1.id, item: h1 },
    { kind: 'text', id: 'tb1', item: state.text_boxes[0] },
    { kind: 'legend', id: 'legend', item: { ax_x: 0.8, ax_y: 0.9 } },
  ], 0.1, -0.05);
  assert.ok(Math.abs(state.hkl_moves[h1.id].ax_x - 0.4) < 1e-4);
  assert.ok(Math.abs(state.text_boxes[0].ax_y - 0.25) < 1e-4);
  assert.ok(Math.abs(state.legend_pos[0] - 0.9) < 1e-4);

  state = toggleHklLeaderMany(state, [h1, h2]);
  assert.equal(state.hkl_moves[h1.id].leader, true);
  assert.equal(state.hkl_moves[h2.id].leader, true);
  state = toggleHklLeaderMany(state, [h1, h2]);
  assert.equal(state.hkl_moves[h1.id].leader, false);
  assert.equal(state.hkl_moves[h2.id].leader, false);

  state = resetMovedItems(state, [{ kind: 'hkl', id: h1.id }, { kind: 'legend', id: 'legend' }]);
  assert.equal(state.hkl_moves[h1.id], undefined);
  assert.equal(state.legend_pos, null);

  state = deleteItems(state, [
    { kind: 'hkl', id: h2.id },
    { kind: 'text', id: 'tb2' },
    { kind: 'legend', id: 'legend' },
  ]);
  assert.deepEqual(state.hkl_hidden, [h2.id]);
  assert.deepEqual(state.text_boxes.map(tb => tb.id), ['tb1']);
  assert.equal(state.legend_hidden, true);
});
