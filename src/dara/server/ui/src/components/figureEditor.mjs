// Pure helpers and state reducers for the interactive figure editor in FigureExportDialog (tested with node).

export const EMPTY_FIGURE_EDITS = Object.freeze({
  phase_labels: {},
  xlabel: '',
  ylabel: '',
  xlabel_size: null,
  ylabel_size: null,
  tick_size: null,
  legend_size: null,
  hkl_size: null,
  height_ratio: null,
  legend_hidden: false,
  legend_pos: null,
  hkl_hidden: [],
  hkl_moves: {},
  hkl_added: [],
  text_boxes: [],
});

const SIZE_KEYS = ['xlabel_size', 'ylabel_size', 'tick_size', 'legend_size', 'hkl_size'];

const finiteOrNull = value => {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

export function cloneFigureEdits(edits = EMPTY_FIGURE_EDITS) {
  return {
    phase_labels: { ...(edits?.phase_labels || {}) },
    xlabel: String(edits?.xlabel || ''),
    ylabel: String(edits?.ylabel || ''),
    xlabel_size: finiteOrNull(edits?.xlabel_size),
    ylabel_size: finiteOrNull(edits?.ylabel_size),
    tick_size: finiteOrNull(edits?.tick_size),
    legend_size: finiteOrNull(edits?.legend_size),
    hkl_size: finiteOrNull(edits?.hkl_size),
    height_ratio: finiteOrNull(edits?.height_ratio),
    legend_hidden: Boolean(edits?.legend_hidden),
    legend_pos: Array.isArray(edits?.legend_pos) && edits.legend_pos.length === 2 ? [...edits.legend_pos] : null,
    hkl_hidden: [...(edits?.hkl_hidden || [])],
    hkl_moves: Object.fromEntries(
      Object.entries(edits?.hkl_moves || {}).map(([k, v]) => [k, v ? { ...v } : v]),
    ),
    hkl_added: (edits?.hkl_added || []).map(item => ({ ...item, hkl: Array.isArray(item.hkl) ? [...item.hkl] : [] })),
    text_boxes: (edits?.text_boxes || []).map(item => ({ ...item })),
  };
}

export function hasFigureEdits(edits) {
  if (!edits) return false;
  if (Object.values(edits.phase_labels || {}).some(v => typeof v === 'string' && v.trim())) return true;
  if (String(edits.xlabel || '').trim() || String(edits.ylabel || '').trim()) return true;
  if (SIZE_KEYS.some(key => finiteOrNull(edits[key]) !== null)) return true;
  if (finiteOrNull(edits.height_ratio) !== null) return true;
  if (edits.legend_hidden) return true;
  if (Array.isArray(edits.legend_pos) && edits.legend_pos.length === 2) return true;
  if ((edits.hkl_hidden || []).length > 0) return true;
  if (Object.keys(edits.hkl_moves || {}).length > 0) return true;
  if ((edits.hkl_added || []).length > 0) return true;
  if ((edits.text_boxes || []).length > 0) return true;
  return false;
}

export function cleanFigureEdits(edits) {
  if (!hasFigureEdits(edits)) return null;
  const phase_labels = {};
  for (const [k, v] of Object.entries(edits.phase_labels || {})) {
    if (typeof v === 'string' && v.trim()) phase_labels[k] = v.trim();
  }
  const out = {};
  if (Object.keys(phase_labels).length) out.phase_labels = phase_labels;
  if (String(edits.xlabel || '').trim()) out.xlabel = String(edits.xlabel).trim();
  if (String(edits.ylabel || '').trim()) out.ylabel = String(edits.ylabel).trim();
  for (const key of SIZE_KEYS) {
    const val = finiteOrNull(edits[key]);
    if (val !== null) out[key] = val;
  }
  const hr = finiteOrNull(edits.height_ratio);
  if (hr !== null) out.height_ratio = hr;
  if (edits.legend_hidden) out.legend_hidden = true;
  if (Array.isArray(edits.legend_pos) && edits.legend_pos.length === 2) out.legend_pos = [...edits.legend_pos];
  if ((edits.hkl_hidden || []).length) out.hkl_hidden = [...edits.hkl_hidden];
  if (Object.keys(edits.hkl_moves || {}).length) out.hkl_moves = cloneFigureEdits(edits).hkl_moves;
  if ((edits.hkl_added || []).length) out.hkl_added = cloneFigureEdits(edits).hkl_added;
  if ((edits.text_boxes || []).length) out.text_boxes = cloneFigureEdits(edits).text_boxes;
  return Object.keys(out).length ? out : null;
}

export function clampAx(value, min = 0.01, max = 0.99) {
  const n = Number(value);
  if (!Number.isFinite(n)) return (min + max) / 2;
  return Math.min(max, Math.max(min, Number(n.toFixed(5))));
}

/**
 * Convert normalized stage fraction ``(fx, fy)`` (`0..1` left->right, top->bottom of whole SVG image)
 * into Matplotlib ``axes fraction`` `(ax_x, ax_y)` (`0..1` left->right, bottom->top) plus ``inside`` flag.
 */
export function stageFracToAx(fx, fy, axesBox) {
  if (!axesBox || !(axesBox.width > 0) || !(axesBox.height > 0)) {
    return { ax_x: 0.5, ax_y: 0.5, inside: false };
  }
  const inside = fx >= axesBox.left && fx <= axesBox.left + axesBox.width
    && fy >= axesBox.top && fy <= axesBox.top + axesBox.height;
  const ax_x = clampAx((fx - axesBox.left) / axesBox.width);
  const ax_y = clampAx((axesBox.top + axesBox.height - fy) / axesBox.height);
  return { ax_x, ax_y, inside };
}

export function axToTwoTheta(axX, xlim) {
  if (!Array.isArray(xlim) || xlim.length !== 2) return null;
  const [lo, hi] = [Number(xlim[0]), Number(xlim[1])];
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || !(hi > lo) || !Number.isFinite(axX)) return null;
  return lo + axX * (hi - lo);
}

export function dragDeltaAx(dxPx, dyPx, stageW, stageH, axesBox) {
  if (!(stageW > 0) || !(stageH > 0) || !axesBox || !(axesBox.width > 0) || !(axesBox.height > 0)) {
    return { dAxX: 0, dAxY: 0 };
  }
  return {
    dAxX: (dxPx / stageW) / axesBox.width,
    dAxY: -(dyPx / stageH) / axesBox.height,
  };
}

export function nearestReflections(reflections, twoTheta, { radius = 0.6, limit = 8 } = {}) {
  if (!Array.isArray(reflections) || !Number.isFinite(twoTheta)) return [];
  return reflections
    .filter(r => r && Number.isFinite(r.two_theta) && Math.abs(r.two_theta - twoTheta) <= radius)
    .sort((a, b) => Math.abs(a.two_theta - twoTheta) - Math.abs(b.two_theta - twoTheta) || (b.rel_pct || 0) - (a.rel_pct || 0))
    .slice(0, limit);
}

/** Format `[h, k, l]` into `{ spaced, items: [{ text, overline }] }` for clean React overbar rendering. */
export function hklParts(hkl) {
  const arr = Array.isArray(hkl) ? hkl.slice(0, 3) : [0, 0, 0];
  const spaced = arr.some(v => Math.abs(Number(v)) > 9);
  const items = arr.map(v => {
    const n = Number(v) || 0;
    return { text: String(Math.abs(n)), overline: n < 0 };
  });
  return { spaced, items };
}

export function hideHkl(edits, id) {
  const next = cloneFigureEdits(edits);
  const addedIdx = next.hkl_added.findIndex(item => item.id === id);
  if (addedIdx >= 0) {
    next.hkl_added.splice(addedIdx, 1);
    return next;
  }
  if (!next.hkl_hidden.includes(id)) next.hkl_hidden.push(id);
  delete next.hkl_moves[id];
  return next;
}

export function unhideHkl(edits, id) {
  const next = cloneFigureEdits(edits);
  next.hkl_hidden = next.hkl_hidden.filter(item => item !== id);
  return next;
}

export function addHkl(edits, reflection, autoEnabled = true) {
  if (!reflection?.id) return cloneFigureEdits(edits);
  const next = cloneFigureEdits(edits);
  if (next.hkl_hidden.includes(reflection.id)) {
    next.hkl_hidden = next.hkl_hidden.filter(item => item !== reflection.id);
    if (autoEnabled) return next;
  }
  if (!next.hkl_added.some(item => item.id === reflection.id)) {
    next.hkl_added.push({
      id: reflection.id,
      two_theta: Number(reflection.two_theta),
      hkl: [...reflection.hkl],
      phase_index: Number(reflection.phase_index) || 0,
    });
  }
  return next;
}

export function moveHkl(edits, item, ax_x, ax_y) {
  if (!item?.id) return cloneFigureEdits(edits);
  const next = cloneFigureEdits(edits);
  const cx = clampAx(ax_x);
  const cy = clampAx(ax_y);
  const added = next.hkl_added.find(entry => entry.id === item.id);
  if (added) {
    added.ax_x = cx;
    added.ax_y = cy;
    return next;
  }
  const prev = next.hkl_moves[item.id] || {};
  next.hkl_moves[item.id] = {
    ax_x: cx,
    ax_y: cy,
    leader: prev.leader ?? Boolean(item.leader),
  };
  return next;
}

export function toggleHklLeader(edits, item) {
  if (!item?.id) return cloneFigureEdits(edits);
  const next = cloneFigureEdits(edits);
  const added = next.hkl_added.find(entry => entry.id === item.id);
  if (added) {
    const on = !added.leader;
    added.leader = on;
    if (on && (added.ax_x == null || added.ax_y == null)) {
      added.ax_x = clampAx(item.ax_x);
      added.ax_y = clampAx(item.ax_y);
    }
    return next;
  }
  const prev = next.hkl_moves[item.id];
  next.hkl_moves[item.id] = {
    ax_x: clampAx(prev?.ax_x ?? item.ax_x),
    ax_y: clampAx(prev?.ax_y ?? item.ax_y),
    leader: !(prev?.leader ?? Boolean(item.leader)),
  };
  return next;
}

export function resetHklMove(edits, id) {
  const next = cloneFigureEdits(edits);
  delete next.hkl_moves[id];
  const added = next.hkl_added.find(entry => entry.id === id);
  if (added) {
    delete added.ax_x;
    delete added.ax_y;
    delete added.leader;
  }
  return next;
}

export function addTextBox(edits, box) {
  const next = cloneFigureEdits(edits);
  const text = String(box?.text || '').trim().slice(0, 160);
  if (!text) return next;
  next.text_boxes.push({
    id: String(box.id || `tb-${Date.now()}`),
    text,
    ax_x: clampAx(box.ax_x),
    ax_y: clampAx(box.ax_y),
    color: String(box.color || '#000000'),
    fontsize: Number(box.fontsize) || 9,
    boxed: box.boxed !== false,
  });
  return next;
}

export function updateTextBox(edits, id, patch) {
  const next = cloneFigureEdits(edits);
  const found = next.text_boxes.find(entry => entry.id === id);
  if (!found) return next;
  if (patch.text !== undefined) {
    const t = String(patch.text).slice(0, 160);
    if (!t.trim()) {
      next.text_boxes = next.text_boxes.filter(entry => entry.id !== id);
      return next;
    }
    found.text = t;
  }
  if (patch.ax_x !== undefined) found.ax_x = clampAx(patch.ax_x);
  if (patch.ax_y !== undefined) found.ax_y = clampAx(patch.ax_y);
  if (patch.color !== undefined) found.color = String(patch.color);
  if (patch.fontsize !== undefined) found.fontsize = Number(patch.fontsize);
  if (patch.boxed !== undefined) found.boxed = Boolean(patch.boxed);
  return next;
}

export function removeTextBox(edits, id) {
  const next = cloneFigureEdits(edits);
  next.text_boxes = next.text_boxes.filter(entry => entry.id !== id);
  return next;
}

export function setPhaseLabel(edits, key, label) {
  const next = cloneFigureEdits(edits);
  const val = String(label || '');
  if (!val.trim()) delete next.phase_labels[key];
  else next.phase_labels[key] = val;
  return next;
}

export function moveLegend(edits, lx, ly) {
  const next = cloneFigureEdits(edits);
  next.legend_hidden = false;
  next.legend_pos = [clampAx(lx, 0.04, 1.05), clampAx(ly, 0.04, 1.15)];
  return next;
}

export function resetLegend(edits) {
  const next = cloneFigureEdits(edits);
  next.legend_pos = null;
  next.legend_hidden = false;
  return next;
}

export function setLegendHidden(edits, hidden) {
  const next = cloneFigureEdits(edits);
  next.legend_hidden = Boolean(hidden);
  return next;
}

export function setAxisLabel(edits, axis, value) {
  const next = cloneFigureEdits(edits);
  if (axis === 'x') next.xlabel = String(value || '');
  else next.ylabel = String(value || '');
  return next;
}

export function selectionKey(sel) {
  if (!sel?.kind) return '';
  return `${sel.kind}:${sel.id ?? ''}`;
}

const isAxisSel = sel => sel?.kind === 'xlabel' || sel?.kind === 'ylabel';

export function toggleSelection(list, item, additive = false) {
  const current = Array.isArray(list) ? list : [];
  if (!item?.kind) return additive ? current : [];
  if (isAxisSel(item)) return [item];
  if (!additive) return [item];
  const base = current.filter(entry => !isAxisSel(entry));
  const key = selectionKey(item);
  if (base.some(entry => selectionKey(entry) === key)) {
    return base.filter(entry => selectionKey(entry) !== key);
  }
  return [...base, item];
}

export function setFontSize(edits, key, value) {
  if (!SIZE_KEYS.includes(key)) return cloneFigureEdits(edits);
  const next = cloneFigureEdits(edits);
  const num = finiteOrNull(value);
  if (num === null) {
    next[key] = null;
    return next;
  }
  const clamped = Math.min(20, Math.max(5, Math.round(num * 2) / 2));
  next[key] = clamped;
  return next;
}

export function setHeightRatio(edits, ratio) {
  const next = cloneFigureEdits(edits);
  const num = finiteOrNull(ratio);
  if (num === null) {
    next.height_ratio = null;
    return next;
  }
  next.height_ratio = Math.min(1.3, Math.max(0.35, Math.round(num * 100) / 100));
  return next;
}

export function moveItems(edits, items, dAxX, dAxY) {
  let next = cloneFigureEdits(edits);
  const dx = Number(dAxX) || 0;
  const dy = Number(dAxY) || 0;
  for (const entry of items || []) {
    if (!entry?.item) continue;
    const { kind, id, item } = entry;
    if (kind === 'hkl') {
      next = moveHkl(next, item, Number(item.ax_x) + dx, Number(item.ax_y) + dy);
    } else if (kind === 'legend') {
      next = moveLegend(next, Number(item.ax_x) + dx, Number(item.ax_y) + dy);
    } else if (kind === 'text') {
      next = updateTextBox(next, id, {
        ax_x: Number(item.ax_x) + dx,
        ax_y: Number(item.ax_y) + dy,
      });
    }
  }
  return next;
}

export function deleteItems(edits, items) {
  let next = cloneFigureEdits(edits);
  for (const entry of items || []) {
    if (!entry?.kind) continue;
    if (entry.kind === 'hkl') {
      next = hideHkl(next, entry.id);
    } else if (entry.kind === 'text') {
      next = removeTextBox(next, entry.id);
    } else if (entry.kind === 'legend') {
      next = setLegendHidden(next, true);
    }
  }
  return next;
}

export function toggleHklLeaderMany(edits, hklItems) {
  const list = (hklItems || []).filter(item => item?.id);
  if (!list.length) return cloneFigureEdits(edits);
  let next = cloneFigureEdits(edits);
  const isOn = item => {
    const added = next.hkl_added.find(entry => entry.id === item.id);
    if (added) return Boolean(added.leader);
    const mv = next.hkl_moves[item.id];
    return mv?.leader ?? Boolean(item.leader);
  };
  const target = !list.every(isOn);
  for (const item of list) {
    const added = next.hkl_added.find(entry => entry.id === item.id);
    if (added) {
      added.leader = target;
      if (target && (added.ax_x == null || added.ax_y == null)) {
        added.ax_x = clampAx(item.ax_x);
        added.ax_y = clampAx(item.ax_y);
      }
      continue;
    }
    const prev = next.hkl_moves[item.id];
    next.hkl_moves[item.id] = {
      ax_x: clampAx(prev?.ax_x ?? item.ax_x),
      ax_y: clampAx(prev?.ax_y ?? item.ax_y),
      leader: target,
    };
  }
  return next;
}

export function resetMovedItems(edits, items) {
  let next = cloneFigureEdits(edits);
  for (const entry of items || []) {
    if (entry?.kind === 'hkl') next = resetHklMove(next, entry.id);
    else if (entry?.kind === 'legend') next = resetLegend(next);
  }
  return next;
}

export function updateTextBoxesMany(edits, ids, patch) {
  let next = cloneFigureEdits(edits);
  for (const id of ids || []) {
    next = updateTextBox(next, id, patch);
  }
  return next;
}
