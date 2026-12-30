import React from 'react';
import createPlotlyComponent from 'react-plotly.js/factory';
import Plotly from 'plotly.js/lib/core';
import Scatter from 'plotly.js/lib/scatter';
import {
  clampRange, finiteRange, insideRange, panRange, viewChangeFromRelayout, viewRangeUpdate, wheelNotches, wheelZoomRange, xRangeUpdate,
} from './plotNavigation.mjs';
import { HIT_PX, addAnchor } from './backgroundAnchors.mjs';
import { axisToIntensity } from './plotAnnotations.mjs';
import { alignLegendMarkers, drawSnugOverbars } from './svgOverbars.mjs';

// The refinement view only renders scatter traces. Importing react-plotly.js
// directly pulls every Plotly trace type (maps, 3-D, finance, etc.) into the
// lazy chunk and makes the first "Visualize result" click unnecessarily slow.
Plotly.register([Scatter]);

const Plot = createPlotlyComponent(Plotly);

const PAN_BUTTONS = new Set([1, 2]); // middle, right
const CLICK_SLOP_PX = 3;
// Trailing debounce after wheel zoom so React rebuilds Auto-Y, Observed mode and hkl once per gesture (RA4).
const NAVIGATE_SETTLE_MS = 200;
const LAYOUT_AXES = ['xaxis', 'xaxis2', 'xaxis3', 'yaxis', 'yaxis2', 'yaxis3'];

// Plotly.relayout mutates gd.layout's axis objects and .range arrays in place. Give Plotly fresh
// axis copies so a caller's memoized layout (e.g. RefinementPlot's view.layout on Reset zoom) is
// never overwritten by an in-flight wheel/pan relayout.
function cloneLayoutAxes(layout) {
  if (!layout || typeof layout !== 'object') return layout;
  const copy = { ...layout };
  for (const key of LAYOUT_AXES) {
    const axis = layout[key];
    if (axis && typeof axis === 'object') {
      copy[key] = Array.isArray(axis.range) ? { ...axis, range: [...axis.range] } : { ...axis };
    }
  }
  return copy;
}

function dataXBounds(gd) {
  let lo = Infinity;
  let hi = -Infinity;
  (gd._fullData || []).forEach(trace => {
    if (trace.visible === false || !trace.x) return;
    for (let i = 0; i < trace.x.length; i += 1) {
      const value = Number(trace.x[i]);
      if (Number.isFinite(value)) { lo = Math.min(lo, value); hi = Math.max(hi, value); }
    }
  });
  return lo < hi ? [lo, hi] : null;
}

/** `{xa, ya, yName, px, py}` of the panel under a client position (pattern, Bragg band, Obs − calc), or `null`. */
function plotAreaTarget(gd, clientX, clientY) {
  const full = gd?._fullLayout;
  if (!full?.xaxis) return null;
  const rect = gd.getBoundingClientRect();
  const px = clientX - rect.left;
  const py = clientY - rect.top;
  const xa = full.xaxis;
  if (px < xa._offset || px > xa._offset + xa._length) return null;
  for (const name of ['yaxis', 'yaxis2', 'yaxis3']) {
    const ya = full[name];
    if (ya && py >= ya._offset && py <= ya._offset + ya._length) {
      return { xa, ya, yName: name, px: px - xa._offset, py: py - ya._offset };
    }
  }
  return null;
}

/**
 * 2θ under the mouse of a click, or `null`. Peak selection uses this instead of the hovered
 * point: Plotly's hover is throttled and picks the closest point in 2-D, so right after the mouse
 * moved it can still name the previous peak (or a point of another curve).
 */
export function cursorTwoTheta(gd, mouseEvent) {
  if (!mouseEvent || !Number.isFinite(mouseEvent.clientX)) return null;
  const target = plotAreaTarget(gd, mouseEvent.clientX, mouseEvent.clientY);
  if (!target) return null;
  const x = Number(target.xa.p2l(target.px));
  return Number.isFinite(x) ? x : null;
}

// Mouse navigation for XRD plots (see plotNavigation.mjs): Plotly draws the left-drag zoom
// box (layout dragmode 'zoom'); 2θ panning, the wheel and the range clamp are handled here,
// because Plotly's own pan and scroll zoom neither stop at the data nor use a fixed step.
// With `ctrlRef.current` the wheel zooms only with Ctrl held (a trackpad pinch too); without Ctrl it scrolls the page.
// With `navigateRef.current` the wheel and pan windows go to the caller, which draws them (one redraw, its own y range).
function attachNavigation(gd, boundsRef, ctrlRef, navigateRef, suppressRelayoutRef, cancelSettleRef, lastCommittedRef) {
  let drag = null;
  let frame = null;
  let pending = null;
  let settleTimer = null;
  let settledView = null;

  const bounds = () => finiteRange(boundsRef.current) || dataXBounds(gd);
  const hasX2 = () => Boolean(gd._fullLayout?.xaxis2);
  const hasX3 = () => Boolean(gd._fullLayout?.xaxis3);
  const currentRange = () => finiteRange(gd._fullLayout?.xaxis?.range);
  const currentYRange = () => finiteRange(gd._fullLayout?.yaxis?.range);
  const canPanY = target => target.yName === 'yaxis' && target.ya?.type !== 'category' && Boolean(currentYRange());
  const sameRange = (a, b) => Boolean(a && b && Math.abs(a[0] - b[0]) < 1e-12 && Math.abs(a[1] - b[1]) < 1e-12);

  const inPlotArea = (clientX, clientY) => plotAreaTarget(gd, clientX, clientY);

  const cancelSettle = () => {
    if (frame !== null) {
      window.cancelAnimationFrame(frame.raf);
      window.clearTimeout(frame.timer);
      frame = null;
    }
    pending = null;
    if (settleTimer !== null) {
      window.clearTimeout(settleTimer);
      settleTimer = null;
    }
    settledView = null;
  };
  cancelSettleRef.current = cancelSettle;

  const commitNow = view => {
    cancelSettle();
    if ((view?.x || view?.y) && navigateRef.current) {
      lastCommittedRef.current = view;
      navigateRef.current(view.x, view.y);
    }
  };

  const scheduleCommit = view => {
    if (!navigateRef.current) return;
    settledView = view;
    if (settleTimer !== null) window.clearTimeout(settleTimer);
    settleTimer = window.setTimeout(() => {
      settleTimer = null;
      const commit = settledView;
      settledView = null;
      if ((commit?.x || commit?.y) && navigateRef.current) {
        lastCommittedRef.current = commit;
        navigateRef.current(commit.x, commit.y);
      }
    }, NAVIGATE_SETTLE_MS);
  };

  // One fast Plotly.relayout per animation frame during wheel/pan gestures; when `onNavigate` is
  // provided, React view rebuild (Auto-Y, Observed markers/lines switch, hkl labels) commits once
  // when the gesture settles (RA4). Callers without `onNavigate` keep normal `onRelayout` sync.
  const flush = () => {
    if (frame === null) return;
    window.cancelAnimationFrame(frame.raf);
    window.clearTimeout(frame.timer);
    frame = null;
    const next = pending;
    pending = null;
    if (!next) return;
    const shownX = currentRange();
    const shownY = currentYRange();
    const xChanged = Boolean(next.x && !sameRange(shownX, next.x));
    const yChanged = Boolean(next.y && !sameRange(shownY, next.y));
    if (xChanged || yChanged) {
      const update = viewRangeUpdate({
        xRange: xChanged ? next.x : null,
        yRange: yChanged ? next.y : null,
        xaxis2: hasX2(),
        xaxis3: hasX3(),
      });
      if (navigateRef.current) {
        suppressRelayoutRef.current += 1;
        Promise.resolve(Plotly.relayout(gd, update)).finally(() => {
          suppressRelayoutRef.current = Math.max(0, suppressRelayoutRef.current - 1);
        });
        scheduleCommit(next);
      } else {
        Plotly.relayout(gd, update);
      }
    }
  };
  const apply = view => {
    pending = view;
    if (frame !== null) return;
    frame = { raf: window.requestAnimationFrame(flush), timer: window.setTimeout(flush, 50) };
  };

  const stopDrag = () => {
    drag = null;
    gd.style.cursor = '';
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('mouseup', onUp, true);
  };

  function onMove(event) {
    if (!drag) return;
    event.preventDefault();
    const dx = Math.abs(event.clientX - drag.x);
    const dy = Math.abs(event.clientY - drag.y);
    if (!drag.movedX && dx >= CLICK_SLOP_PX) drag.movedX = true;
    if (!drag.movedY && drag.yRange && dy >= CLICK_SLOP_PX) drag.movedY = true;
    if (!drag.movedX && !drag.movedY) return;
    gd.style.cursor = 'grabbing';
    const degreesPerPixel = (drag.range[1] - drag.range[0]) / drag.length;
    const nextX = drag.movedX ? panRange(drag.range, -(event.clientX - drag.x) * degreesPerPixel, bounds()) : undefined;
    const nextY = drag.movedY
      ? panRange(drag.yRange, (event.clientY - drag.y) * ((drag.yRange[1] - drag.yRange[0]) / drag.yLength), null)
      : undefined;
    apply({ x: nextX, y: nextY });
  }

  function onUp(event) {
    if (!drag) return;
    event.preventDefault();
    event.stopPropagation();
    const { movedX, movedY, button } = drag;
    const moved = movedX || movedY;
    const finalView = moved
      ? (pending || settledView || { x: movedX ? currentRange() : undefined, y: movedY ? currentYRange() : undefined })
      : null;
    stopDrag();
    if (moved) {
      if (frame !== null) flush();
      if (finalView?.x || finalView?.y) commitNow(finalView);
      return;
    }
    // Shift+click (several peaks) must still reach the plot: Plotly never saw this mousedown,
    // so emit its click event. The 2θ comes from the mouse position: `gd._hoverdata` can still
    // hold the previously hovered peak when the click follows a quick mouse move.
    const cursorX = !moved && button === 0 ? cursorTwoTheta(gd, event) : null;
    if (cursorX !== null) gd.emit('plotly_click', { points: gd._hoverdata || [], event, cursorX });
  }

  const onDown = event => {
    const pan = PAN_BUTTONS.has(event.button) || (event.button === 0 && event.shiftKey);
    if (!pan) return;
    const target = inPlotArea(event.clientX, event.clientY);
    const range = currentRange();
    if (!target || !range) return;
    // Capture phase: Plotly's drag layer must not start a zoom box or its own (unclamped) pan.
    event.preventDefault();
    event.stopPropagation();
    const yRange = canPanY(target) ? currentYRange() : null;
    drag = {
      x: event.clientX, y: event.clientY, button: event.button, movedX: false, movedY: false,
      range, length: Math.max(target.xa._length, 1),
      yRange, yLength: yRange ? Math.max(target.ya._length, 1) : 1,
    };
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('mouseup', onUp, true);
  };

  const onWheel = event => {
    if (ctrlRef.current && !event.ctrlKey) return;
    const target = inPlotArea(event.clientX, event.clientY);
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    const range = pending?.x || currentRange();
    const notches = wheelNotches(event);
    if (!range || !notches) return;
    const center = target.xa.p2l(target.px);
    apply({ x: wheelZoomRange(range, center, notches, bounds()), y: undefined });
  };

  const onContextMenu = event => {
    if (inPlotArea(event.clientX, event.clientY)) event.preventDefault();
  };

  // Safety net for the gestures Plotly still handles (axis drags, box zoom): a 2θ window that
  // leaves the measured range is moved back inside it.
  const onRelayout = event => {
    const change = viewChangeFromRelayout(event || {});
    if (!change.xRange) return;
    const full = bounds();
    if (insideRange(change.xRange, full)) return;
    const fixed = clampRange(change.xRange, full);
    if (fixed) Plotly.relayout(gd, xRangeUpdate(fixed, { xaxis2: hasX2() }));
  };

  gd.addEventListener('mousedown', onDown, true);
  gd.addEventListener('wheel', onWheel, { capture: true, passive: false });
  gd.addEventListener('contextmenu', onContextMenu);
  if (typeof gd.on === 'function') gd.on('plotly_relayout', onRelayout);
  return () => {
    stopDrag();
    cancelSettle();
    if (cancelSettleRef.current === cancelSettle) cancelSettleRef.current = null;
    if (frame !== null) {
      window.cancelAnimationFrame(frame.raf);
      window.clearTimeout(frame.timer);
      frame = null;
    }
    gd.removeEventListener('mousedown', onDown, true);
    gd.removeEventListener('wheel', onWheel, { capture: true });
    gd.removeEventListener('contextmenu', onContextMenu);
    if (typeof gd.removeListener === 'function') gd.removeListener('plotly_relayout', onRelayout);
  };
}

// The cursor readout: `cursorRef.current(twoTheta)` with the 2θ under the mouse while it is over a panel,
// `null` when it is not; after a redraw (zoom, pan) again for a mouse that stayed where it was.
function attachCursor(gd, cursorRef) {
  let last = null;
  const report = () => {
    const target = last && plotAreaTarget(gd, last.x, last.y);
    const twoTheta = target ? Number(target.xa.p2l(target.px)) : NaN;
    cursorRef.current?.(Number.isFinite(twoTheta) ? twoTheta : null);
  };
  const onMove = event => { last = { x: event.clientX, y: event.clientY }; report(); };
  const onLeave = () => { last = null; cursorRef.current?.(null); };
  const onRedraw = () => { if (last) report(); };
  gd.addEventListener('mousemove', onMove);
  gd.addEventListener('mouseleave', onLeave);
  if (typeof gd.on === 'function') gd.on('plotly_afterplot', onRedraw);
  return () => {
    gd.removeEventListener('mousemove', onMove);
    gd.removeEventListener('mouseleave', onLeave);
    if (typeof gd.removeListener === 'function') gd.removeListener('plotly_afterplot', onRedraw);
  };
}

const toAxisY = (y, scale) => (scale === 'sqrt' ? Math.sqrt(Math.max(y, 0)) : y);

/** Pixel position of data point (x, y) in the main panel, relative to the plot div, or `null`. */
function dataToPixel(full, x, y, scale = 'linear') {
  const xa = full.xaxis;
  const ya = full.yaxis;
  const ly = ya.type === 'log' ? (y > 0 ? Math.log10(y) : NaN) : toAxisY(y, scale);
  const px = xa._offset + xa.l2p(x);
  const py = ya._offset + ya.l2p(ly);
  return Number.isFinite(px) && Number.isFinite(py) ? { px, py } : null;
}

/** Intensity (data units, >= 0) at a pixel row of the main panel. */
function pixelToIntensity(full, py, scale = 'linear') {
  const ya = full.yaxis;
  const value = ya.p2l(py - ya._offset);
  if (ya.type === 'log') return Math.max(10 ** value, 0);
  if (scale === 'sqrt') return value > 0 ? value * value : 0;
  return Math.max(value, 0);
}

const roundTo = (value, digits) => Number(value.toFixed(digits));

// Background curve editing (see backgroundAnchors.mjs): drag an anchor vertically, click the curve
// to add one, Alt+click an anchor to remove it. `editRef.current` is null when not editing, so the
// listener is attached once and stays idle. While dragging only the curve and anchor traces are
// restyled (one per animation frame); React state gets the anchors on mouseup.
function attachAnchorEditing(gd, editRef) {
  let drag = null;
  let frame = null;

  const traceIndex = meta => (gd.data || []).findIndex(trace => trace.meta === meta);
  const mainPanel = (clientX, clientY) => {
    const full = gd._fullLayout;
    if (!full?.xaxis || !full?.yaxis) return null;
    const rect = gd.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const { xaxis: xa, yaxis: ya } = full;
    if (px < xa._offset || px > xa._offset + xa._length || py < ya._offset || py > ya._offset + ya._length) return null;
    return { full, px, py };
  };
  const hitAnchor = (edit, at) => {
    let best = -1;
    let bestDistance = HIT_PX;
    edit.anchors.forEach(([x, y], index) => {
      const point = dataToPixel(at.full, x, y, edit.scale);
      const distance = point ? Math.hypot(point.px - at.px, point.py - at.py) : Infinity;
      if (distance <= bestDistance) { best = index; bestDistance = distance; }
    });
    return best;
  };

  const draw = () => {
    frame = null;
    if (!drag) return;
    const curve = drag.edit.curveOf(drag.anchors);
    const [curveIndex, anchorIndex] = [traceIndex('bg-curve'), traceIndex('bg-anchors')];
    if (curveIndex < 0 || anchorIndex < 0) return;
    const update = {
      y: [curve.map(v => toAxisY(v, drag.edit.scale)), drag.anchors.map(point => toAxisY(point[1], drag.edit.scale))],
    };
    if (drag.edit.moveX || drag.added) update.x = [gd.data[curveIndex].x, drag.anchors.map(point => point[0])];
    Plotly.restyle(gd, update, [curveIndex, anchorIndex]);
    Plotly.restyle(gd, { customdata: [drag.anchors.map(point => point[1])] }, [anchorIndex]);
  };

  // `edit.moveX` ([lo, hi] 2θ) lets a point move sideways too, between its neighbours and inside [lo, hi].
  const xAt = (edit, clientX, rect) => {
    const xa = gd._fullLayout.xaxis;
    const [lo, hi] = edit.moveX;
    const before = drag.anchors[drag.index - 1];
    const after = drag.anchors[drag.index + 1];
    const min = before ? before[0] + 1e-3 : lo;
    const max = after ? after[0] - 1e-3 : hi;
    return roundTo(Math.min(Math.max(xa.p2l(clientX - rect.left - xa._offset), min), max), 4);
  };

  function onMove(event) {
    if (!drag) return;
    event.preventDefault();
    const rect = gd.getBoundingClientRect();
    const y = roundTo(pixelToIntensity(gd._fullLayout, event.clientY - rect.top, drag.edit.scale), 2);
    const x = drag.edit.moveX ? xAt(drag.edit, event.clientX, rect) : null;
    drag.anchors = drag.anchors.map((point, index) => (index === drag.index ? [x ?? point[0], y] : point));
    drag.moved = true;
    if (frame === null) frame = window.requestAnimationFrame(draw);
  }

  function onUp(event) {
    if (!drag) return;
    event.preventDefault();
    event.stopPropagation();
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('mouseup', onUp, true);
    if (frame !== null) { window.cancelAnimationFrame(frame); frame = null; }
    const { edit, anchors, moved, added, index } = drag;
    drag = null;
    if (moved) { edit.onChange(anchors); if (added) edit.onSelect(index); } else if (added) edit.onAdd(added);
  }

  const onDown = event => {
    const edit = editRef.current;
    if (!edit || event.button !== 0 || event.shiftKey) return;
    const at = mainPanel(event.clientX, event.clientY);
    if (!at) return;
    const index = hitAnchor(edit, at);
    const stop = () => { event.preventDefault(); event.stopPropagation(); };
    if (index >= 0) {
      stop();
      if (event.altKey) { edit.onRemove(index); return; }
      edit.onSelect(index);
      drag = { edit, index, anchors: edit.anchors, moved: false };
      window.addEventListener('mousemove', onMove, true);
      window.addEventListener('mouseup', onUp, true);
      return;
    }
    // A press on the curve (within HIT_PX) between the range ends adds an anchor there; keeping
    // the button down drags the new anchor in the same gesture.
    const x = at.full.xaxis.p2l(at.px - at.full.xaxis._offset);
    const [y] = edit.curveOf(edit.anchors, [x]);
    const point = dataToPixel(at.full, x, y, edit.scale);
    if (!point || Math.abs(point.py - at.py) > HIT_PX || edit.blocked(x)) return;
    const added = [roundTo(x, 4), roundTo(y, 2)];
    // `edit.seed()`: the base points a curve without any (an automatic one) starts from, so it does not jump.
    const base = !edit.anchors.length && edit.seed ? edit.seed() : edit.anchors;
    const anchors = addAnchor(base, added);
    if (anchors === base) return;
    stop();
    drag = { edit, index: anchors.findIndex(item => item[0] === added[0]), anchors, moved: false, added };
    const layer = gd.querySelector('.nsewdrag');
    if (layer) layer.style.cursor = 'grabbing';
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('mouseup', onUp, true);
  };

  // Within HIT_PX of the curve (outside a blocked range) a press adds a point there.
  const onCurve = (edit, at) => {
    const x = at.full.xaxis.p2l(at.px - at.full.xaxis._offset);
    if (edit.blocked(x)) return false;
    const point = dataToPixel(at.full, x, edit.curveOf(edit.anchors, [x])[0], edit.scale);
    return Boolean(point) && Math.abs(point.py - at.py) <= HIT_PX;
  };
  // Plotly's drag layer keeps a crosshair cursor; show what a press would do instead, with `edit.hint`
  // as the hover hint on the curve.
  const onHover = event => {
    const edit = editRef.current;
    const layer = gd.querySelector('.nsewdrag');
    if (!layer || drag) return;
    const at = edit ? mainPanel(event.clientX, event.clientY) : null;
    const anchor = at && hitAnchor(edit, at) >= 0;
    const curve = at && !anchor && onCurve(edit, at);
    layer.style.cursor = anchor ? (event.altKey ? 'not-allowed' : edit.moveX ? 'move' : 'ns-resize') : curve ? 'grab' : '';
    if (curve && edit.hint) layer.setAttribute('title', edit.hint);
    else layer.removeAttribute('title');
  };

  gd.addEventListener('mousedown', onDown, true);
  gd.addEventListener('mousemove', onHover);
  return () => {
    drag = null;
    if (frame !== null) window.cancelAnimationFrame(frame);
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('mouseup', onUp, true);
    gd.removeEventListener('mousedown', onDown, true);
    gd.removeEventListener('mousemove', onHover);
  };
}

// Text labels of the analyst (see plotAnnotations.mjs), while `annotateRef.current` is set:
// `{offset, ids, scale, onAdd(x, intensity, px, py), onEdit(id, px, py), onMove(id, x, intensity)}`, where
// the labels are the layout annotations from index `offset` on, in the order of `ids` (`scale`: the
// intensity scale they are drawn in, 'linear' | 'sqrt' | 'log'). A click on
// the main panel adds a label (a drag there still draws the zoom box); a label is dragged to move
// it or clicked to edit it. Pixel positions are relative to the plot div.
function attachAnnotating(gd, annotateRef) {
  let drag = null;
  let press = null;
  let frame = null;

  const panelAt = (clientX, clientY) => {
    const full = gd._fullLayout;
    if (!full?.xaxis || !full?.yaxis) return null;
    const rect = gd.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const { xaxis: xa, yaxis: ya } = full;
    if (px < xa._offset || px > xa._offset + xa._length || py < ya._offset || py > ya._offset + ya._length) return null;
    return { full, px, py };
  };
  const hitLabel = (annotate, clientX, clientY) => annotate.ids.findIndex((_, i) => {
    const element = gd.querySelector(`.annotation[data-index="${annotate.offset + i}"]`);
    const box = element?.getBoundingClientRect();
    return Boolean(box && box.width && clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom);
  });
  // Axis value (log10 on a log axis, √I on a √I one) and data intensity of a pixel row of the main panel.
  const yAt = (full, py) => full.yaxis.p2l(py - full.yaxis._offset);
  const intensity = (full, value) => axisToIntensity(value, annotateRef.current?.scale || full.yaxis.type);

  const draw = () => {
    frame = null;
    if (drag?.to) Plotly.relayout(gd, { [`annotations[${drag.index}].x`]: drag.to.x, [`annotations[${drag.index}].y`]: drag.to.y });
  };
  function onMove(event) {
    if (!drag) return;
    event.preventDefault();
    if (!drag.moved && Math.abs(event.clientX - drag.clientX) < CLICK_SLOP_PX && Math.abs(event.clientY - drag.clientY) < CLICK_SLOP_PX) return;
    drag.moved = true;
    const full = gd._fullLayout;
    const { xaxis: xa, yaxis: ya } = full;
    const rect = gd.getBoundingClientRect();
    // The label's point stays 1 px inside the main panel: Plotly does not draw a label whose point is off its axes.
    const px = Math.min(Math.max(event.clientX - rect.left - drag.dx, xa._offset + 1), xa._offset + xa._length - 1);
    const py = Math.min(Math.max(event.clientY - rect.top - drag.dy, ya._offset + 1), ya._offset + ya._length - 1);
    drag.to = { x: xa.p2l(px - xa._offset), y: yAt(full, py) };
    if (frame === null) frame = window.requestAnimationFrame(draw);
  }
  function onUp(event) {
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('mouseup', onUp, true);
    if (frame !== null) { window.cancelAnimationFrame(frame); frame = null; }
    const current = drag;
    drag = null;
    const annotate = annotateRef.current;
    if (!current || !annotate) return;
    event.preventDefault();
    event.stopPropagation();
    if (current.moved && current.to) annotate.onMove(current.id, current.to.x, intensity(gd._fullLayout, current.to.y));
    else annotate.onEdit(current.id, current.anchor.px, current.anchor.py);
  }
  function onPressUp(event) {
    window.removeEventListener('mouseup', onPressUp, true);
    const start = press;
    press = null;
    const annotate = annotateRef.current;
    if (!start || !annotate || event.button !== 0) return;
    if (Math.abs(event.clientX - start.clientX) >= CLICK_SLOP_PX || Math.abs(event.clientY - start.clientY) >= CLICK_SLOP_PX) return;
    const at = panelAt(start.clientX, start.clientY);
    if (!at) return;
    const x = at.full.xaxis.p2l(at.px - at.full.xaxis._offset);
    annotate.onAdd(x, intensity(at.full, yAt(at.full, at.py)), at.px, at.py);
  }

  const onDown = event => {
    const annotate = annotateRef.current;
    if (!annotate || event.button !== 0 || event.shiftKey) return;
    const index = hitLabel(annotate, event.clientX, event.clientY);
    if (index >= 0) {
      event.preventDefault();
      event.stopPropagation();
      const full = gd._fullLayout;
      const shown = full.annotations?.[annotate.offset + index];
      const rect = gd.getBoundingClientRect();
      const anchor = shown ? { px: full.xaxis._offset + full.xaxis.l2p(shown.x), py: full.yaxis._offset + full.yaxis.l2p(shown.y) }
        : { px: event.clientX - rect.left, py: event.clientY - rect.top };
      drag = { id: annotate.ids[index], index: annotate.offset + index, clientX: event.clientX, clientY: event.clientY,
        dx: event.clientX - rect.left - anchor.px, dy: event.clientY - rect.top - anchor.py, anchor, moved: false };
      window.addEventListener('mousemove', onMove, true);
      window.addEventListener('mouseup', onUp, true);
      return;
    }
    // Not stopped: a drag from here still draws Plotly's zoom box; only a click adds a label.
    if (panelAt(event.clientX, event.clientY)) {
      press = { clientX: event.clientX, clientY: event.clientY };
      window.addEventListener('mouseup', onPressUp, true);
    }
  };
  const onHover = event => {
    const annotate = annotateRef.current;
    const layer = gd.querySelector('.nsewdrag');
    if (!layer || drag) return;
    if (!annotate) {
      if (layer.style.cursor === 'move' || layer.style.cursor === 'text') layer.style.cursor = '';
      return;
    }
    layer.style.cursor = hitLabel(annotate, event.clientX, event.clientY) >= 0 ? 'move'
      : panelAt(event.clientX, event.clientY) ? 'text' : '';
  };

  gd.addEventListener('mousedown', onDown, true);
  gd.addEventListener('mousemove', onHover);
  return () => {
    drag = null;
    press = null;
    if (frame !== null) window.cancelAnimationFrame(frame);
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('mouseup', onUp, true);
    window.removeEventListener('mouseup', onPressUp, true);
    gd.removeEventListener('mousedown', onDown, true);
    gd.removeEventListener('mousemove', onHover);
  };
}

/**
 * Plotly scatter plot with the DARA navigation. `xBounds` is the measured 2θ range that zoom
 * and pan stay inside (default: the extent of the plotted data). `anchorEdit` turns on background
 * curve editing: `{anchors, curveOf(anchors, xs?), blocked(x), onChange, onAdd, onRemove, onSelect, moveX?}`
 * (`curveOf` without `xs` gives the curve on the plotted 2θ grid; `blocked(x)` is true where no
 * anchor may be added; `moveX` [lo, hi] lets a dragged anchor move in 2θ as well, between its
 * neighbours; `seed()` the points a press on a curve without points starts from; `hint` the hover text
 * on the curve). The curve and anchors are the traces with meta 'bg-curve' / 'bg-anchors'.
 * `annotate` turns on label editing (see attachAnnotating). `wheelNeedsCtrl`: the wheel zooms only with
 * Ctrl held (a plot inside a scrolling page). `onCursor(twoTheta | null)` follows the mouse over the panels.
 * `onNavigate([lo, hi])` takes the 2θ window of a wheel step or pan move: the caller redraws with it
 * (without it the window is applied here by a relayout).
 */
function attachRangeSelect(gd, modeRef, onSelectRef, onExclusionClickRef, excludedRef) {
  let drag = null;
  let overlay = null;
  let badge = null;

  const ensureOverlay = () => {
    if (overlay && overlay.isConnected) return overlay;
    const host = gd.parentElement || gd;
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    overlay = document.createElement('div');
    overlay.style.cssText = 'position:absolute;pointer-events:none;background:rgba(181,72,42,0.16);border-left:1px solid #b5482a;border-right:1px solid #b5482a;z-index:20;display:none;';
    badge = document.createElement('span');
    badge.style.cssText = 'position:absolute;top:6px;left:50%;transform:translateX(-50%);background:#1c1f1d;color:#f7f8f5;font-size:12px;font-variant-numeric:tabular-nums;padding:2px 6px;border-radius:3px;white-space:nowrap;';
    overlay.appendChild(badge);
    host.appendChild(overlay);
    return overlay;
  };

  const hideOverlay = () => {
    if (overlay) overlay.style.display = 'none';
  };

  const mainPanel = (clientX, clientY) => {
    const full = gd._fullLayout;
    if (!full?.xaxis || !full?.yaxis) return null;
    const rect = gd.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const { xaxis: xa, yaxis: ya } = full;
    if (px < xa._offset || px > xa._offset + xa._length || py < ya._offset || py > ya._offset + ya._length) return null;
    return { xa, ya, px, py };
  };

  const SNAP_PX = 8;
  const clampPx = (px, xa) => {
    const loPx = xa._offset;
    const hiPx = xa._offset + xa._length;
    const clamped = Math.min(hiPx, Math.max(loPx, px));
    if (clamped - loPx <= SNAP_PX) return loPx;
    if (hiPx - clamped <= SNAP_PX) return hiPx;
    return clamped;
  };

  const updateOverlay = (x0, x1) => {
    const { xa, ya } = drag;
    const loPx = xa._offset;
    const hiPx = xa._offset + xa._length;
    const left = Math.max(loPx, Math.min(x0, x1));
    const right = Math.min(hiPx, Math.max(x0, x1));
    const el = ensureOverlay();
    const gdRect = gd.getBoundingClientRect();
    const hostRect = (gd.parentElement || gd).getBoundingClientRect();
    const offsetLeft = gdRect.left - hostRect.left;
    const offsetTop = gdRect.top - hostRect.top;
    el.style.left = `${offsetLeft + left}px`;
    el.style.top = `${offsetTop + ya._offset}px`;
    el.style.width = `${Math.max(1, right - left)}px`;
    el.style.height = `${ya._length}px`;
    el.style.display = 'block';
    const lo = Number(xa.p2l(left - loPx));
    const hi = Number(xa.p2l(right - loPx));
    if (badge && Number.isFinite(lo) && Number.isFinite(hi)) {
      const a = Math.min(lo, hi);
      const b = Math.max(lo, hi);
      const touchLeft = left <= loPx + 1;
      const touchRight = right >= hiPx - 1;
      if (touchLeft && !touchRight) badge.textContent = `Cut start → ${b.toFixed(2)}°`;
      else if (touchRight && !touchLeft) badge.textContent = `Cut end → ${a.toFixed(2)}°`;
      else badge.textContent = `Exclude ${a.toFixed(2)}–${b.toFixed(2)}°`;

      // Clamp badge inside plot horizontal borders so edge cuts never clip the label.
      const center = (left + right) / 2;
      const halfW = Math.min(90, Math.max(48, (badge.offsetWidth || 120) / 2));
      if (center - halfW < loPx + 4) {
        badge.style.left = '4px';
        badge.style.right = 'auto';
        badge.style.transform = 'none';
      } else if (center + halfW > hiPx - 4) {
        badge.style.left = 'auto';
        badge.style.right = '4px';
        badge.style.transform = 'none';
      } else {
        badge.style.left = '50%';
        badge.style.right = 'auto';
        badge.style.transform = 'translateX(-50%)';
      }
    }
  };

  const onMove = event => {
    if (!drag) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = gd.getBoundingClientRect();
    const px = clampPx(event.clientX - rect.left, drag.xa);
    drag.curX = px;
    if (Math.abs(px - drag.startX) >= CLICK_SLOP_PX) drag.moved = true;
    updateOverlay(drag.startX, px);
  };

  const onUp = event => {
    if (!drag) return;
    event.preventDefault();
    event.stopPropagation();
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('mouseup', onUp, true);
    const { xa, startX, curX, moved } = drag;
    drag = null;
    hideOverlay();
    if (!moved) {
      const clickX = Number(xa.p2l(startX - xa._offset));
      const list = excludedRef.current || [];
      const hitIdx = list.findIndex(item => Array.isArray(item) && clickX >= Number(item[0]) && clickX <= Number(item[1]));
      if (hitIdx >= 0) onExclusionClickRef.current?.(hitIdx);
      return;
    }
    const a = Number(xa.p2l(startX - xa._offset));
    const b = Number(xa.p2l(curX - xa._offset));
    if (Number.isFinite(a) && Number.isFinite(b)) {
      const lo = Number(Math.min(a, b).toFixed(2));
      const hi = Number(Math.max(a, b).toFixed(2));
      if (hi - lo >= 0.05) onSelectRef.current?.([lo, hi]);
    }
  };

  const onDown = event => {
    if (modeRef.current !== 'exclude' || event.button !== 0 || event.shiftKey) return;
    const hit = mainPanel(event.clientX, event.clientY);
    if (!hit) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = clampPx(hit.px, hit.xa);
    drag = { xa: hit.xa, ya: hit.ya, startX, curX: startX, moved: false };
    updateOverlay(startX, startX);
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('mouseup', onUp, true);
  };

  const onHover = event => {
    const layer = gd.querySelector('.nsewdrag');
    if (!layer || drag) return;
    if (modeRef.current === 'exclude') {
      const hit = mainPanel(event.clientX, event.clientY);
      if (hit) {
        const hoverX = Number(hit.xa.p2l(hit.px - hit.xa._offset));
        const list = excludedRef.current || [];
        const onBand = list.some(item => Array.isArray(item) && hoverX >= Number(item[0]) && hoverX <= Number(item[1]));
        if (onBand) {
          layer.style.cursor = 'pointer';
          layer.setAttribute('title', 'Click to remove exclusion');
        } else {
          layer.style.cursor = 'col-resize';
          layer.removeAttribute('title');
        }
        return;
      }
    }
    if (layer.style.cursor === 'col-resize' || layer.style.cursor === 'pointer') {
      layer.style.cursor = '';
      if (layer.getAttribute('title') === 'Click to remove exclusion') layer.removeAttribute('title');
    }
  };

  gd.addEventListener('mousedown', onDown, true);
  gd.addEventListener('mousemove', onHover);
  return () => {
    drag = null;
    hideOverlay();
    overlay?.remove();
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('mouseup', onUp, true);
    gd.removeEventListener('mousedown', onDown, true);
    gd.removeEventListener('mousemove', onHover);
  };
}

export default function RefinementPlotly({
  onInitialized, onClick, onRelayout, xBounds = null, anchorEdit = null, annotate = null, wheelNeedsCtrl = false, onCursor = null, onNavigate = null,
  rangeSelectMode = null, onRangeSelect = null, onExclusionClick = null, excludedRanges = null, layout, ...props
}) {
  const detach = React.useRef(null);
  const graph = React.useRef(null);
  const suppressRelayoutRef = React.useRef(0);
  const cancelSettleRef = React.useRef(null);
  const lastCommittedRef = React.useRef(null);
  const prevUiRevisionRef = React.useRef(layout?.uirevision);
  const boundsRef = React.useRef(xBounds);
  boundsRef.current = xBounds;
  const ctrlRef = React.useRef(wheelNeedsCtrl);
  ctrlRef.current = wheelNeedsCtrl;
  const cursorRef = React.useRef(onCursor);
  cursorRef.current = onCursor;
  const navigateRef = React.useRef(onNavigate);
  navigateRef.current = onNavigate;
  const editRef = React.useRef(anchorEdit);
  editRef.current = anchorEdit;
  const annotateRef = React.useRef(annotate);
  annotateRef.current = annotate;
  const rangeModeRef = React.useRef(rangeSelectMode);
  rangeModeRef.current = rangeSelectMode;
  const onRangeSelectRef = React.useRef(onRangeSelect);
  onRangeSelectRef.current = onRangeSelect;
  const onExclusionClickRef = React.useRef(onExclusionClick);
  onExclusionClickRef.current = onExclusionClick;
  const excludedRef = React.useRef(excludedRanges);
  excludedRef.current = excludedRanges;
  const safeLayout = React.useMemo(() => cloneLayoutAxes(layout), [layout]);
  const uiRevision = layout?.uirevision;
  const xRangeProp = layout?.xaxis?.range;
  const xRange0 = Array.isArray(xRangeProp) ? xRangeProp[0] : undefined;
  const xRange1 = Array.isArray(xRangeProp) ? xRangeProp[1] : undefined;
  const yRangeProp = layout?.yaxis?.range;
  const yRange0 = Array.isArray(yRangeProp) ? yRangeProp[0] : undefined;
  const yRange1 = Array.isArray(yRangeProp) ? yRangeProp[1] : undefined;
  // Cancel any pending wheel-zoom settle timer when React updates the view externally (Reset zoom,
  // Max residual, keyboard shortcuts, banner peak zoom), while ignoring our own settled commit.
  React.useEffect(() => {
    const revChanged = prevUiRevisionRef.current !== uiRevision;
    prevUiRevisionRef.current = uiRevision;
    const committed = lastCommittedRef.current;
    lastCommittedRef.current = null;
    const xMatch = !committed?.x || (Number.isFinite(xRange0) && Number.isFinite(xRange1)
      && Math.abs(committed.x[0] - xRange0) < 1e-9 && Math.abs(committed.x[1] - xRange1) < 1e-9);
    const yMatch = committed?.y === undefined || (Number.isFinite(yRange0) && Number.isFinite(yRange1)
      && Math.abs(committed.y[0] - yRange0) < 1e-9 && Math.abs(committed.y[1] - yRange1) < 1e-9);
    if (!revChanged && committed && xMatch && yMatch) {
      return;
    }
    cancelSettleRef.current?.();
  }, [uiRevision, xRange0, xRange1, yRange0, yRange1]);
  React.useEffect(() => () => { if (detach.current) detach.current(); }, []);
  // Every click event carries `cursorX`, the 2θ under the mouse (see cursorTwoTheta).
  const handleClick = onClick ? event => onClick({
    ...event, cursorX: Number.isFinite(event?.cursorX) ? event.cursorX : cursorTwoTheta(graph.current, event?.event),
  }) : undefined;
  const handleRelayout = onRelayout ? event => {
    if (suppressRelayoutRef.current > 0) return;
    cancelSettleRef.current?.();
    onRelayout(event);
  } : undefined;
  return <Plot {...props} layout={safeLayout} onClick={handleClick} onRelayout={handleRelayout} onInitialized={(figure, gd) => {
    if (detach.current) detach.current();
    graph.current = gd;
    const detachNavigation = attachNavigation(gd, boundsRef, ctrlRef, navigateRef, suppressRelayoutRef, cancelSettleRef, lastCommittedRef);
    const detachCursor = attachCursor(gd, cursorRef);
    const detachEditing = attachAnchorEditing(gd, editRef);
    const detachAnnotating = attachAnnotating(gd, annotateRef);
    const detachRangeSelect = attachRangeSelect(gd, rangeModeRef, onRangeSelectRef, onExclusionClickRef, excludedRef);
    const onAfterPlot = () => {
      drawSnugOverbars(gd);
      alignLegendMarkers(gd);
    };
    gd.on?.('plotly_afterplot', onAfterPlot);
    onAfterPlot();
    // Keep Plotly fitted to its parent on container resizes (drawer toggle, tab switch, narrow screens), and
    // on a height-only change too (a plot that fills its column: a chip row wraps, a notice shows above it).
    let raf = null;
    let timer = null;
    let observer = null;
    if (typeof ResizeObserver !== 'undefined' && gd.parentElement) {
      const sizeOf = element => [Math.round(element?.clientWidth || 0), Math.round(element?.clientHeight || 0)];
      let [lastW, lastH] = sizeOf(gd.parentElement);
      observer = new ResizeObserver(() => {
        const [w, h] = sizeOf(gd.parentElement);
        // A hidden plot (no width or height) keeps its drawing.
        if (!w || !h || (w === lastW && h === lastH)) return;
        [lastW, lastH] = [w, h];
        if (timer !== null) window.clearTimeout(timer);
        if (raf !== null) { window.cancelAnimationFrame(raf); raf = null; }
        timer = window.setTimeout(() => {
          timer = null;
          raf = window.requestAnimationFrame(() => { raf = null; if (gd._fullLayout) Plotly.Plots.resize(gd); });
        }, 60);
      });
      observer.observe(gd.parentElement);
    }
    detach.current = () => {
      if (timer !== null) window.clearTimeout(timer);
      if (raf !== null) window.cancelAnimationFrame(raf);
      observer?.disconnect();
      gd.removeListener?.('plotly_afterplot', onAfterPlot);
      detachNavigation(); detachCursor(); detachEditing(); detachAnnotating(); detachRangeSelect();
    };
    if (onInitialized) onInitialized(figure, gd);
  }} />;
}
