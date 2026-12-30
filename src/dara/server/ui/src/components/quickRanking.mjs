// Pure helpers of the quick ranking workspace (search-match). No React, no fetch: tested with node.
import { seedAnchors } from './backgroundAnchors.mjs';
import { TRAY_LINES, tidyFormula } from './composition.mjs';
import { hklText as millerText } from './plotLabels.mjs';
import { PLOT_AXIS, PLOT_BACKGROUND, PLOT_EXCLUDED, formatIntensityTick } from './plotTheme.mjs';
import { detailMessage, formulaSymbols } from './submitHelpers.mjs';
import { HTTP_REASONS, SERVER_DOWN } from './versions.mjs';

export const MAX_REFINE = 12; // Known-phase refinement takes at most 12 phases
/**
 * Stick colour of a selected phase, in selection order: the app's one phase palette (the line
 * colours of the composition tray and the fit plot); the swatches and the table use the same colour.
 */
export const PHASE_COLORS = TRAY_LINES;
/** Start of the caveat of a ranking whose required elements the server dropped (`must_relaxed`); quick_rank.py writes it. */
export const RELAXED_CAVEAT = 'Required elements off';
const MEASURED_COLOR = '#1c1f1d'; // --dara-text: the observed pattern as a thin dark line
const BACKGROUND_COLOR = PLOT_BACKGROUND; // --dara-shell-mark
// The peak marks take no phase colour (the palette's blue and ochre are sticks): an unexplained peak is a
// triangle in the review tone, the peak whose candidates are shown the same triangle in ink.
const UNEXPLAINED_COLOR = '#874d00'; // --dara-review: a peak that needs a look
const CHOSEN_COLOR = MEASURED_COLOR;
const SHOWN_TINT = '#e9f0f5'; // --dara-accent-bg: the row shown in the plot, tinted the same in the table and its lane
// A candidate in the residual's next matches is worth adding when it explains at least this share of
// the net pattern with at least 2 lines: the greedy suggestion's own stop rule (quick_rank.STOP_GAIN).
export const NEXT_MIN_GAIN = 0.03;

// Tones of the flags: the suggestion's picks in the data blue, weak picks in the review colour, the rest quiet.
const FLAG_TONES = { picked: 'accent', weak: 'review' };
// The server's "picked" reads as the user's choice beside a checkbox: it is the suggestion's.
const FLAG_LABELS = { picked: 'suggested' };
const FLAG_TITLES = {
  picked: 'Included in the automatic phase suggestion',
  weak: 'Minor share of net intensity',
  polymorph: 'Other polymorphs of this formula are ranked',
  theoretical: 'Computed (theoretical) structure from Materials Project',
};
const MINUS = '−'; // the minus sign of every number a person reads

/** Table key of a ranking row: its source id (unique per row). */
export const rowKey = row => row.source;

/** `{label, color, title?, variantOf?}` tags for a row's flags ("variant of X" shortens to "variant" with X in its tooltip). */
export function flagTags(flags) {
  return (flags || []).map(flag => {
    if (flag.startsWith('variant of ')) {
      const parent = flag.slice(11);
      return { label: 'variant', color: 'default', variantOf: parent, title: `Variant of ${parent}` };
    }
    return {
      label: FLAG_LABELS[flag] || flag,
      color: FLAG_TONES[flag] || 'default',
      ...(FLAG_TITLES[flag] ? { title: FLAG_TITLES[flag] } : {}),
    };
  });
}

/** "34 %" from a 0..1 fraction; an em dash for a missing value. */
export function percent(value, digits = 0) {
  return Number.isFinite(value) ? `${(value * 100).toFixed(digits)} %` : '—';
}

/** `value` with its sign as a person reads it: "+0.4", "−1.8" (U+2212), "0.0" when it rounds to zero. */
export function signed(value, digits = 1) {
  if (!Number.isFinite(value)) return '—';
  const text = Math.abs(value).toFixed(digits);
  if (Number(text) === 0) return text;
  return `${value > 0 ? '+' : MINUS}${text}`;
}

/** Signed lattice change in percent of a lattice scale ("+0.4 %", "−0.3 %"). */
export function latticePercent(scale) {
  return Number.isFinite(scale) ? `${signed((scale - 1) * 100)} %` : '—';
}

/** What the cell change of a phase is (the workspace and the identification page head their column with it). */
export const CELL_SHIFT_HELP = 'How far the reference cell was scaled to fit the peaks';

/** The fitted 2θ shift as read beside the cell change: "+0.300°", "−0.150°" (U+2212); null without one. */
export const fittedShiftText = shift => (Number.isFinite(shift) ? `${signed(shift, 3)}°` : null);

/** The quiet tag of a 2θ shift fitted to the edge of its window (common on real data), or null. */
export function shiftLimitTag(row) {
  if (!row?.shift_at_limit) return null;
  const text = fittedShiftText(row.shift);
  return { label: '2θ shift at limit', color: 'default',
    title: `The fitted 2θ shift${text ? ` (${text})` : ''} is at the edge of its window: the pattern may be displaced further.` };
}

/**
 * Pattern-level caution when at least half of the ranked phases (and at least two) hit the 2θ shift
 * window edge: replaces per-row `2θ shift at limit` tags in the workspace so one specimen displacement
 * does not repeat on every row. Returns null otherwise.
 */
export function shiftLimitCaution(response) {
  const ranking = response?.ranking || [];
  const limited = ranking.filter(row => row?.shift_at_limit);
  if (limited.length < 2 || limited.length * 2 < ranking.length) return null;
  const shifts = limited.map(row => row.shift).filter(Number.isFinite);
  let value = '';
  if (shifts.length) {
    const pos = shifts.some(v => v > 0);
    const neg = shifts.some(v => v < 0);
    const sortedAbs = shifts.map(Math.abs).sort((a, b) => a - b);
    const medAbs = sortedAbs[Math.floor(sortedAbs.length / 2)];
    if (pos && neg) value = ` (±${medAbs.toFixed(2)}°)`;
    else value = ` (${signed(neg ? -medAbs : medAbs, 2)}°)`;
  }
  return `Fitted 2θ shift at its limit${value} for most phases: specimen displacement is likely.`;
}

/** Below this share of the net intensity a selected phase is marked weak: the suggestion's own stop rule (NEXT_MIN_GAIN). */
export const WEAK_SHARE = NEXT_MIN_GAIN;
/** From this cell change (|cell scale − 1|) a selected phase is marked for its shift. */
export const LARGE_CELL_SHIFT = 0.01;

/** What sets a selected phase apart in words: "weak: 2 % of intensity", "large shift: −1.8 %" (it does not block saving). */
export function selectionMarks(row) {
  const marks = [];
  if (Number.isFinite(row?.score) && row.score < WEAK_SHARE) marks.push(`weak: ${percent(row.score)} of intensity`);
  if (Number.isFinite(row?.lattice_scale) && Math.abs(row.lattice_scale - 1) >= LARGE_CELL_SHIFT - 1e-9) {
    marks.push(`large shift: ${latticePercent(row.lattice_scale)}`);
  }
  return marks;
}

/** Human label and link of a source id ("cod:1000041", "mp:mp-19770", "lib:<id>"). */
export function sourceInfo(source, label = null) {
  const [kind, id] = String(source || '').split(/:(.*)/s);
  if (kind === 'cod') return { label: `COD ${id}`, url: `https://www.crystallography.net/cod/${id}.html` };
  if (kind === 'mp') return { label: `MP ${id}`, url: `https://next-gen.materialsproject.org/materials/${id}` };
  if (kind === 'lib') return { label: label ? `CIF: ${label}` : `CIF ${id.slice(0, 8)}`, url: null };
  return { label: String(source || ''), url: null };
}

/** Table rows of a quick ranking response with display strings. */
export function rankingRows(response) {
  // When a pattern-level caution covers the 2θ shift limit, suppress the repeated per-row tag.
  const hideShiftLimit = Boolean(shiftLimitCaution(response));
  return (response?.ranking || []).map(row => {
    // the fitted 2θ shift (degrees); one on the edge of its fit window gets a quiet tag (common on real data)
    const limitTag = hideShiftLimit ? null : shiftLimitTag(row);
    return {
      ...row,
      key: rowKey(row),
      scoreText: percent(row.score),
      explainedText: percent(row.explained),
      peaksText: `${row.matched}/${row.expected}`,
      latticeText: latticePercent(row.lattice_scale),
      shiftText: fittedShiftText(row.shift),
      spacegroupText: row.spacegroup_symbol ? `${row.spacegroup_symbol} (${row.spacegroup})` : (row.spacegroup ?? '—'),
      tags: [...flagTags(row.flags), ...(limitTag ? [limitTag] : []),
        // a Materials Project structure standing in for a COD entry that could not be used
        ...(row.stand_in_for ? [{ label: `instead of ${sourceInfo(row.stand_in_for).label}`, color: 'default' }] : [])],
      sourceLabel: sourceInfo(row.source, row.source_label).label,
      // the other records of the same structure (the server lists up to 20 of `duplicates`)
      others: (row.sources || []).filter(source => source !== row.source).map(source => sourceInfo(source).label),
      marks: selectionMarks(row),
    };
  });
}

/** Tooltip of a row's id when other records hold the same structure ("Same structure: COD 1, MP mp-2, 1 more record"), else null. */
export function othersText(row) {
  const listed = row?.others || [];
  const more = Math.max(0, (row?.duplicates || 0) - listed.length);
  if (!listed.length && !more) return null;
  return `Same structure: ${[...listed, ...(more ? [`${more} more record${more === 1 ? '' : 's'}`] : [])].join(', ')}`;
}

/**
 * One line summary of the greedy combination ("Fe2O3 + ZnO (weak)"). Phase names only: a step's
 * gain is a share of the intensity explained, not an amount, and read as wt% beside a formula.
 */
export function combinationText(combination) {
  return (combination || [])
    .map(step => `${step.formula}${step.weak ? ' (weak)' : ''}`)
    .join(' + ');
}

/**
 * Stick colour of each selected row: a row keeps its colour while it stays selected; a newly
 * selected row takes the first colour no other selected row uses.
 */
export function assignColors(previous, selectedKeys) {
  const colors = {};
  const keys = selectedKeys || [];
  keys.forEach(key => { if (previous?.[key]) colors[key] = previous[key]; });
  keys.forEach((key, index) => {
    if (colors[key]) return;
    const used = new Set(Object.values(colors));
    colors[key] = nextColor(colors, index);
  });
  return colors;
}

/** The colour a row selected next would take (the first one no selected row uses). */
export function nextColor(colors, index = Object.keys(colors || {}).length) {
  const used = new Set(Object.values(colors || {}));
  return PHASE_COLORS.find(color => !used.has(color)) || PHASE_COLORS[index % PHASE_COLORS.length];
}

// Vertical segments of `sticks` ([2θ, height]); each rises from `base(2θ)` (the baseline, or the
// background curve when the measured pattern is shown with it).
const stickXY = (sticks, base = () => 0) => {
  const x = [];
  const y = [];
  for (const [tt, height] of sticks || []) {
    if (!Number.isFinite(tt) || !Number.isFinite(height)) continue;
    const from = base(tt);
    x.push(tt, tt, null);
    y.push(from, from + Math.max(0, height), null);
  }
  return { x, y };
};

/**
 * Exact Bragg shift of stick positions (2θ in degrees) for fractional lattice shift `deltaFrac`
 * (Δd/d, e.g. +0.01 = +1% expansion -> peaks shift to lower 2θ):
 * sin(θ') = sin(θ) / (1 + deltaFrac). Returns `null` for entries where |sin(θ')| >= 1.
 * When `deltaFrac === 0`, returns `twoTheta` unchanged.
 */
export function shiftSticks(twoTheta, deltaFrac) {
  if (!Array.isArray(twoTheta)) return [];
  if (!deltaFrac || !Number.isFinite(deltaFrac)) return twoTheta;
  const denom = 1 + deltaFrac;
  if (denom <= 0) return twoTheta.map(() => null);
  return twoTheta.map(tt => {
    if (!Number.isFinite(tt) || tt < 0 || tt > 180) return null;
    const sinThetaPrime = Math.sin((tt * Math.PI) / 360) / denom;
    if (!Number.isFinite(sinThetaPrime) || Math.abs(sinThetaPrime) >= 1) return null;
    return (360 / Math.PI) * Math.asin(sinThetaPrime);
  });
}

/**
 * Finds the highest interior local maximum of `y` within `|x - clickedX| <= halfWindow`;
 * falls back to `clickedX` if none exists.
 */
export function nearestPeakTwoTheta(x, y, clickedX, halfWindow = 0.25) {
  if (!Array.isArray(x) || !Array.isArray(y) || x.length < 3 || y.length !== x.length || !Number.isFinite(clickedX)) {
    return clickedX;
  }
  let bestX = null;
  let bestY = -Infinity;
  let bestDist = Infinity;
  for (let i = 1; i < x.length - 1; i += 1) {
    const xi = x[i];
    if (!Number.isFinite(xi)) continue;
    const dist = Math.abs(xi - clickedX);
    if (dist > halfWindow) continue;
    const prev = y[i - 1];
    const curr = y[i];
    const next = y[i + 1];
    if (!Number.isFinite(prev) || !Number.isFinite(curr) || !Number.isFinite(next)) continue;
    if (curr >= prev && curr >= next && (curr > prev || curr > next)) {
      if (curr > bestY || (curr === bestY && dist < bestDist)) {
        bestY = curr;
        bestX = xi;
        bestDist = dist;
      }
    }
  }
  return bestX !== null ? bestX : clickedX;
}

/**
 * Next row index in `rows` moving by `direction` (+1 or -1) from `currentSource`,
 * clamped to `0..rows.length - 1` (returns -1 when `rows` is empty).
 */
export function nextRowIndex(rows, currentSource, direction) {
  if (!Array.isArray(rows) || !rows.length) return -1;
  const idx = rows.findIndex(row => (row?.source ?? row?.key ?? row) === currentSource);
  if (idx < 0) return direction < 0 ? rows.length - 1 : 0;
  return Math.max(0, Math.min(rows.length - 1, idx + direction));
}

// The sticks of `row` with its display-only Bragg shift (`shifts` {[source]: deltaFrac}) applied.
const shiftedSticks = (row, shifts) => {
  const deltaFrac = shifts?.[rowKey(row)] || 0;
  if (!deltaFrac || !row.sticks?.length) return row.sticks || [];
  const shifted = shiftSticks(row.sticks.map(pair => pair[0]), deltaFrac);
  return row.sticks.map((pair, i) => [shifted[i], pair[1]]).filter(([tt]) => Number.isFinite(tt));
};

/**
 * Plotly traces of the pattern: the net pattern and the sticks of the previewed row (`focusedKey`) only,
 * scaled to the pattern: in its colour when it is selected, else dotted in the colour it takes when added.
 * The selected phases have a lane each under the pattern (`stickLanes`), so no phase covers another.
 * `options.base` ({two_theta, net}, the background curve) lifts the sticks onto it and leaves the
 * pattern out (the measured pattern with its background is drawn by the caller).
 * `options.shifts` ({[source]: deltaFrac}) applies a display-only Bragg shift to matching rows.
 * No hover boxes ('none' still answers clicks): the cursor readout beside the plot says where the pointer is.
 */
export function overlayTraces(response, selectedKeys, colors = assignColors({}, selectedKeys), focusedKey = null, options = {}) {
  const traces = [];
  const profile = response?.profile;
  const base = options.base ? at => curveAt(options.base, at) : undefined;
  if (profile?.two_theta?.length && !base) {
    traces.push({
      type: 'scatter', mode: 'lines', name: 'Measured (background removed)', x: profile.two_theta, y: profile.net,
      line: { color: MEASURED_COLOR, width: 1 }, hoverinfo: 'none',
    });
  }
  const row = focusedKey === null ? null : (response?.ranking || []).find(item => rowKey(item) === focusedKey);
  if (row) {
    const selected = (selectedKeys || []).includes(focusedKey);
    traces.push({
      type: 'scatter', mode: 'lines', name: `${row.formula} (${sourceInfo(row.source, row.source_label).label})`, meta: 'sticks',
      ...stickXY(shiftedSticks(row, options.shifts), base), connectgaps: false, hoverinfo: 'none',
      line: selected ? { color: colors[focusedKey] || PHASE_COLORS[0], width: 1.5 } : { color: nextColor(colors), width: 1.5, dash: 'dot' },
    });
  }
  return traces;
}

/** The intensity scales of the pattern, as on the result page. */
export const INTENSITY_SCALES = [{ value: 'linear', label: 'Linear' }, { value: 'sqrt', label: '√I' }, { value: 'log', label: 'Log' }];
/** Lowest count a log axis shows: a stick starts there. */
export const LOG_FLOOR = 1;

/** Plotted value of `value` counts on `scale`: the signed √ for √I; counts for Linear and Log (a log axis takes the log itself). */
export const scaledY = (value, scale) => (scale === 'sqrt' && Number.isFinite(value) ? Math.sign(value) * Math.sqrt(Math.abs(value)) : value);

/**
 * `trace` (y in counts) as drawn on the intensity `scale`. On a log axis a count at or below zero leaves a
 * gap, and a stick (`meta: 'sticks'`) starts at LOG_FLOOR.
 */
export function scaledTrace(trace, scale) {
  if (scale === 'sqrt') return { ...trace, y: trace.y.map(value => scaledY(value, scale)) };
  if (scale !== 'log') return trace;
  const floor = trace.meta === 'sticks' ? LOG_FLOOR : null;
  return { ...trace, y: trace.y.map(value => (value === null || value === undefined || value > 0 ? value : floor)) };
}

/** Axis range of `range` ([lo, hi] counts) on `scale` (a log axis range is in decades); null stays null. */
export function axisRange(range, scale) {
  if (!range) return null;
  const [lo, hi] = range;
  if (scale === 'sqrt') return [scaledY(lo, scale), scaledY(hi, scale)];
  if (scale === 'log') {
    const bottom = Math.max(lo, LOG_FLOOR);
    return [Math.log10(bottom), Math.log10(Math.max(hi, 10 * LOG_FLOOR, bottom * 1.2))];
  }
  return [lo, hi];
}

/**
 * Lower bound (counts) for a Measured Log axis: 0.8 × the smallest positive value across `curves`
 * (`{two_theta, net}`) inside `range` (or the whole curve when `range` is null), floored at `LOG_FLOOR`.
 * Returns 0 when no positive value is present (Net / Residual keep 0 -> LOG_FLOOR).
 */
export function logLowerBound(curves, range = null) {
  let min = Infinity;
  for (const curve of curves || []) {
    const xs = curve?.two_theta || [];
    const ys = curve?.net || [];
    for (let i = 0; i < ys.length; i += 1) {
      if (range && !(xs[i] >= range[0] && xs[i] <= range[1])) continue;
      const y = ys[i];
      if (Number.isFinite(y) && y > 0 && y < min) min = y;
    }
  }
  return Number.isFinite(min) ? Math.max(LOG_FLOOR, 0.8 * min) : 0;
}

/**
 * Plotly tick options for a log intensity axis covering `range` ([lo, hi] in decades):
 * one tick per decade on wide spans (Net/Residual), 1/2/5 ticks on 0.7–2.2 decades (Measured),
 * and automatic sub-decade ticks below 0.7 decades (where 1/2/5 can leave 0–1 ticks).
 */
export function logAxisTicks(range) {
  const span = Array.isArray(range) && range.length === 2 && Number.isFinite(range[0]) && Number.isFinite(range[1])
    ? Math.abs(range[1] - range[0]) : 0;
  if (span >= 2.2) return { dtick: 1 };
  if (span >= 0.7) return { dtick: 'D2' };
  return { nticks: 4 };
}

/**
 * Ticks of a √I axis up to `top` (√ units): round counts about evenly spaced on the axis, written as the
 * other intensity axes are (`formatIntensityTick`: 2,500, not 2.5k).
 */
export function sqrtTicks(top) {
  if (!(top > 0)) return { tickvals: [], ticktext: [] };
  const highest = top * top;
  const gap = top / 8;
  const picked = [0];
  const decade = Math.floor(Math.log10(highest));
  for (const mult of [1, 5, 2, 2.5, 3, 7.5]) {
    for (let exponent = decade; exponent >= decade - 6; exponent -= 1) {
      const value = Number((mult * 10 ** exponent).toPrecision(12));
      if (value <= highest * (1 + 1e-9) && picked.every(other => Math.abs(Math.sqrt(other) - Math.sqrt(value)) >= gap)) picked.push(value);
    }
  }
  picked.sort((a, b) => a - b);
  return { tickvals: picked.map(value => Math.sqrt(value)), ticktext: picked.map(formatIntensityTick) };
}

// Height (0..1) of a stick of relative intensity `rel` in a lane on `scale`: three decades on Log.
const laneHeight = (rel, scale) => (scale === 'sqrt' ? Math.sqrt(rel) : scale === 'log' ? Math.max(0, 1 + Math.log10(rel) / 3) : rel);
const escapeHtml = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * A formula as a lane label (Plotly text), written as the lists write it (`tidyFormula`): numbers as
 * subscripts, cut with an ellipsis after `room` letters' width (a subscript digit counts 0.6), never
 * inside a number. The label column has a fixed width, so the pattern does not move when the selection
 * changes; the list beside the plot has the full name.
 */
export function laneFormula(formula, room = 13) {
  let used = 0;
  let html = '';
  for (const part of tidyFormula(formula || '').match(/\d+(?:\.\d+)?|\D+/g) || []) {
    const number = /^\d/.test(part);
    used += part.length * (number ? 0.6 : 1);
    if (used > room) return `${html}…`;
    html += number ? `<sub>${part}</sub>` : escapeHtml(part);
  }
  return html;
}

/**
 * The stick lanes under the pattern (axes x2/y2), top down: the previewed row when it is not selected (its
 * slot is kept, empty, otherwise: the lanes stay put while the preview moves through the table), then each
 * selected row in selection order, its sticks scaled to its own strongest line on the intensity `scale`.
 * Returns `{traces, tickvals, ticktext, shapes, slots}`. A lane is told by its place, its label (the formula
 * in the phase colour, bold for the previewed row, whose lane is tinted as its table row) and the mark the
 * lists use beside the label (a selected phase's swatch, the preview's dotted stick), not by colour alone.
 */
export function stickLanes(response, { selected = [], colors = {}, focused = null, shifts = {}, scale = 'linear' } = {}) {
  const rows = response?.ranking || [];
  const byKey = key => rows.find(row => rowKey(row) === key);
  const chosen = selected.map(byKey).filter(Boolean);
  const preview = focused !== null && !selected.includes(focused) ? byKey(focused) : null;
  const slots = rows.length ? chosen.length + 1 : 0;
  const lanes = [
    ...(preview ? [{ row: preview, slot: 0, color: nextColor(colors), dotted: true }] : []),
    ...chosen.map((row, index) => ({ row, slot: index + 1, color: colors[rowKey(row)] || PHASE_COLORS[index % PHASE_COLORS.length] })),
  ];
  const drawn = { traces: [], tickvals: [], ticktext: [], shapes: [], slots };
  // pixel-sized marks just left of the lane, in the gap the labels keep from the axis (`LANE_LABEL_GAP`)
  const mark = (lo, shape) => ({ xref: 'paper', xsizemode: 'pixel', xanchor: 0, yref: 'y2', ysizemode: 'pixel', yanchor: lo + 0.5, ...shape });
  lanes.forEach(({ row, slot, color, dotted }) => {
    const lo = slots - 1 - slot;
    const sticks = shiftedSticks(row, shifts);
    const strongest = Math.max(0, ...sticks.map(pair => pair[1]).filter(Number.isFinite));
    const scaled = sticks.map(([tt, height]) => [tt, strongest > 0 && height > 0 ? 0.76 * laneHeight(height / strongest, scale) : 0]);
    drawn.traces.push({
      type: 'scatter', mode: 'lines', name: `${row.formula} (${sourceInfo(row.source, row.source_label).label})`, meta: 'lane', xaxis: 'x2', yaxis: 'y2',
      ...stickXY(scaled, () => lo + 0.12), connectgaps: false, hoverinfo: 'none',
      line: { color, width: 1.5, ...(dotted ? { dash: 'dot' } : {}) },
    });
    const shown = rowKey(row) === focused;
    const name = laneFormula(row.formula);
    drawn.tickvals.push(lo + 0.5);
    drawn.ticktext.push(`<span style="color:${color}">${shown ? `<b>${name}</b>` : name}</span>`);
    if (shown) {
      drawn.shapes.push({ type: 'rect', xref: 'paper', x0: 0, x1: 1, yref: 'y2', y0: lo, y1: lo + 1, layer: 'below', line: { width: 0 }, fillcolor: SHOWN_TINT });
    }
    drawn.shapes.push(dotted
      ? mark(lo, { type: 'line', x0: -9, x1: -9, y0: -6, y1: 6, line: { color, width: 2, dash: 'dot' } })
      : mark(lo, { type: 'rect', x0: -14, x1: -4, y0: -5, y1: 5, line: { width: 0 }, fillcolor: color }));
  });
  // hairline rules between the lanes
  for (let edge = 1; edge < slots; edge += 1) {
    drawn.shapes.push({ type: 'line', xref: 'paper', x0: 0, x1: 1, yref: 'y2', y0: edge, y1: edge, layer: 'below', line: { color: PLOT_AXIS.gridcolor, width: 1 } });
  }
  return drawn;
}

/**
 * Row key (`row.source`) of the lane containing y2-axis coordinate `y2Val` (`0..slots`),
 * matching `stickLanes()` slot ordering (slot 0 = preview lane at top, slots 1..N = `selected`).
 */
export function laneKeyAtY(y2Val, { selected = [], focused = null, rows = [] } = {}) {
  const byKey = key => (rows || []).find(row => rowKey(row) === key);
  const chosen = (selected || []).map(byKey).filter(Boolean);
  const slots = (rows || []).length ? chosen.length + 1 : 0;
  if (!slots || !Number.isFinite(y2Val) || y2Val < 0 || y2Val > slots) return null;
  const preview = focused !== null && !(selected || []).includes(focused) ? byKey(focused) : null;
  const slot = Math.max(0, Math.min(slots - 1, Math.floor(slots - y2Val)));
  if (slot === 0) return preview ? rowKey(preview) : null;
  return chosen[slot - 1] ? rowKey(chosen[slot - 1]) : null;
}

/**
 * Key of the selected phase in `chosen` with the strongest shifted stick within `tolerance` (°) of `twoTheta`.
 */
export function peakOwnerKey(chosen, twoTheta, shifts = {}, tolerance = 0.25) {
  if (!Array.isArray(chosen) || !chosen.length || !Number.isFinite(twoTheta)) return null;
  let bestKey = null;
  let bestIntensity = -Infinity;
  let bestDist = Infinity;
  for (const row of chosen) {
    for (const [tt, height] of shiftedSticks(row, shifts)) {
      if (!Number.isFinite(tt) || !Number.isFinite(height)) continue;
      const dist = Math.abs(tt - twoTheta);
      if (dist > tolerance) continue;
      if (height > bestIntensity || (height === bestIntensity && dist < bestDist)) {
        bestIntensity = height;
        bestDist = dist;
        bestKey = rowKey(row);
      }
    }
  }
  return bestKey;
}

/** Room between a lane label and its lane, where the lane's mark sits (px). */
export const LANE_LABEL_GAP = 18;
/** Margins of the search-match figure (px): the left one holds the lane labels (`laneFormula`'s width). */
export const FIGURE_MARGIN = { l: 112, r: 12, t: 8, b: 40 };

/**
 * Heights of the search-match figure with `slots` lanes in a window `viewport` px high: the drawing (pattern
 * and lanes) takes at least 45 % of a tall window (33 % below 900 px so laptop viewports keep >= 4 rows)
 * and the pattern at least 200 px (180 beside more than 8 lanes); a lane is 20 px high on tall windows
 * (16 on short windows or beside more than 5 lanes, 14 beside more than 8: its 12 px label still fits).
 * Returns `{height}` (the whole figure, px) and the axis domains `{pattern, lanes}` (lanes null without any).
 */
export function laneGeometry(slots, viewport) {
  const short = viewport > 0 && viewport < 900;
  const lane = slots > 8 ? 14 : (short || slots > 5) ? 16 : 20;
  const lanes = slots * lane;
  const gap = slots ? 10 : 0;
  const share = short ? 0.33 : 0.45;
  const drawing = Math.max(Math.round(share * (viewport || 0)), (slots > 8 ? 180 : 200) + lanes + gap);
  return {
    height: drawing + FIGURE_MARGIN.t + FIGURE_MARGIN.b,
    pattern: [(lanes + gap) / drawing, 1],
    lanes: slots ? [0, lanes / drawing] : null,
  };
}

/** The cursor readout at 2θ `x` over the shown `curve` ({two_theta, net}): `{x: '35.610', d: '2.5190', i: '8,336'}`; d null without a wavelength. */
export function readoutText(x, curve, wavelength) {
  const sin = Math.sin((x * Math.PI) / 360);
  const d = wavelength > 0 && sin > 1e-6 ? wavelength / (2 * sin) : null;
  return { x: x.toFixed(3), d: d === null ? null : d.toFixed(4), i: formatIntensityTick(Math.round(curveAt(curve, x))) };
}

/** Rows to refine: source ids (for `reference_ids`) and formulas, in ranking order. */
export function refineSelection(response, selectedKeys) {
  const chosen = new Set(selectedKeys || []);
  const rows = (response?.ranking || []).filter(row => chosen.has(rowKey(row)));
  return { referenceIds: rows.map(row => row.source), formulas: rows.map(row => row.formula) };
}

const comboKeys = (response, steps) => {
  const picked = new Set(steps.map(step => step.source));
  return (response?.ranking || []).filter(row => picked.has(row.source)).map(rowKey).slice(0, MAX_REFINE);
};

/** Rows ticked by default: the greedy combination's non-weak picks. */
export const defaultSelection = response => comboKeys(response, (response?.combination || []).filter(step => !step.weak));

/** Every suggested row, weak picks included ("Use suggestion"). */
export const suggestedKeys = response => comboKeys(response, response?.combination || []);

/** Weak suggested phases that are not selected: `[{key, formula}]` for the "not selected" notice. */
export function weakNotSelected(response, selectedKeys) {
  const chosen = new Set(selectedKeys || []);
  const known = new Set((response?.ranking || []).map(rowKey));
  return (response?.combination || [])
    .filter(step => step.weak && known.has(step.source) && !chosen.has(step.source))
    .map(step => ({ key: step.source, formula: step.formula }));
}

const HIDDEN_THEORETICAL = /^(\d+) computed-only \(theoretical\) .* hidden/;

/** The caveats of a ranking without the routine "N theoretical structures hidden" note (it goes into the pool line). */
export const rankingNotes = response => (response?.caveats || []).filter(text => !HIDDEN_THEORETICAL.test(text));

/**
 * The one count of a ranking, as in the Search-match view and on the Run card: the ranked rows on
 * screen ("47 phases ranked"), then the compounds listed without a structure ("+3 without structure").
 * The theoretical switch says whether computed structures are in; timings and cache counts are not shown.
 */
export function poolText(response) {
  if (!response?.pool && !response?.ranking) return '';
  const n = (response.ranking || []).length;
  const without = (response.unranked || []).length;
  return `${n} phase${n === 1 ? '' : 's'} ranked${without ? `, +${without} without structure` : ''}`;
}

/** Rows of the compounds without a usable structure (listed under the ranking), with display strings. */
export function unrankedRows(response) {
  return (response?.unranked || []).map(row => ({
    ...row,
    key: row.source,
    sourceLabel: sourceInfo(row.source, row.source_label).label,
  }));
}

/** Delay before the next poll of a pending ranking (ms). The server holds each poll up to 2 s and
 * answers as soon as the ranking is done, so a short gap shows the result without waiting. */
export function pollDelay() {
  return 200;
}

const PHASES = {
  listing: 'Listing candidate structures',
  downloading: 'Downloading structures',
  simulating: 'Simulating reference patterns',
  ranking: 'Ranking candidates',
};

/** Progress line of a pending ranking ("Downloading structures, 12 of 40"); phase, done and total are optional. */
export function progressText(view) {
  const parts = [PHASES[view?.phase] || 'Ranking candidates'];
  if (view?.total > 0) parts.push(`${(view.done ?? 0).toLocaleString('en-US')} of ${view.total.toLocaleString('en-US')}`);
  return parts.join(', ');
}

/** Table sorters (ascending): rank, score, share of strong peaks found, lattice change size. */
const peakShare = row => (row.expected > 0 ? row.matched / row.expected : 0);
const latticeOff = row => (Number.isFinite(row.lattice_scale) ? Math.abs(row.lattice_scale - 1) : Infinity);
export const SORTERS = {
  rank: (a, b) => a.rank - b.rank,
  score: (a, b) => (a.score ?? -1) - (b.score ?? -1),
  peaks: (a, b) => peakShare(a) - peakShare(b) || (a.matched ?? 0) - (b.matched ?? 0),
  lattice: (a, b) => latticeOff(a) - latticeOff(b) || 0, // NaN (both missing) counts as equal
};

/** Candidate table keys on a focused row: Up/Down (Home/End) move the focus, Space and Enter toggle its selection. */
export function rowKeyAction(key) {
  return { ArrowDown: 'next', ArrowUp: 'previous', Home: 'first', End: 'last', ' ': 'toggle', Enter: 'toggle' }[key] || null;
}

/** Read when the server does not answer (the app stopped, the connection is lost): the app's one sentence for it. */
export const NO_ANSWER = SERVER_DOWN;
/** Read when the server no longer holds the search-match (it keeps the last few; a restart forgets them). */
export const EXPIRED = 'This search-match is no longer on the server. Use Run again.';

/**
 * One sentence for a request of the workspace that failed: what could not be done and what to do, never
 * "[object Object]", "Failed to fetch", a bare HTTP code or an HTTP reason phrase. `status` is 0 when the
 * server did not answer; `detail` the answer's `detail` (the server's own sentence, `{message}` or FastAPI's
 * validation list); `what` the action in words ("The residual"). A retry can cure only `!status` and 5xx (`retryable`).
 */
export function statusFailureText(status, detail, what) {
  if (!status) return NO_ANSWER;
  if (status === 404 && /expired search-match/i.test(String(detail))) return EXPIRED;
  const raw = detailMessage(detail, '');
  const text = HTTP_REASONS.has(raw.trim().toLowerCase()) ? '' : raw;
  if (!text) return `${what} failed on the server. Try again; if it fails again, restart AUTRIX.`;
  return Array.isArray(detail) ? `${what} was refused (${text}).` : text;
}

/** Whether a failure with HTTP `status` (0: no answer) can be cured by trying again. */
export const retryable = status => !status || status >= 500;

const formulaMissingElements = (entry, have) => {
  const formula = String(entry).replace(/:[^:]*$/, '').replace(/^\s*(\d+(?:\.\d+)?|\.\d+)\s*\*?\s*(?=[A-Z([])/, '').trim();
  // D and T are hydrogen to the server
  const missing = [...new Set(formulaSymbols(formula).map(symbol => (symbol === 'D' || symbol === 'T' ? 'H' : symbol)))]
    .filter(symbol => !have.has(symbol));
  return formula && missing.length ? { formula, missing } : null;
};

/**
 * Why the expected `formulas` ("2 TiO2" and "TiO2:0.2g" read as TiO2) cannot be ranked with the `allowed`
 * elements, as the server refuses them: "CuO needs Cu" ("; " between formulas), or null.
 */
export function formulaNeeds(formulas, allowed) {
  const have = new Set(allowed || []);
  const needs = (formulas || []).map(entry => {
    const info = formulaMissingElements(entry, have);
    return info ? `${info.formula} needs ${info.missing.join(', ')}` : null;
  }).filter(Boolean);
  return needs.length ? needs.join('; ') : null;
}

/** Expected `formulas` entries that contain an element outside `allowed`. */
export function conflictingFormulas(formulas, allowed) {
  const have = new Set(allowed || []);
  return (formulas || []).filter(entry => Boolean(formulaMissingElements(entry, have)));
}

/** The Elements button count and explicit required count: "Elements (3)", "Elements (3, 1 required)", "Elements". */
export function elementsButtonText(elements = [], required = [], { relaxed = false } = {}) {
  if (!elements.length) return 'Elements';
  const must = elements.filter(symbol => required.includes(symbol)).length;
  if (!must) return `Elements (${elements.length})`;
  return `Elements (${elements.length}, ${must} required${relaxed ? ', not applied' : ''})`;
}

/** The elements in the header meta: "Cr, Mn, O", or "Cr, Mn, O (required: Cr)" when required elements are set. */
export function elementsMeta(elements = [], required = [], { relaxed = false } = {}) {
  if (!elements.length) return '';
  const must = elements.filter(symbol => required.includes(symbol));
  if (!must.length) return elements.join(', ');
  return `${elements.join(', ')} (required${relaxed ? ', not applied' : ''}: ${must.join(', ')})`;
}

/** Limits of the Reaction check temperature field (°C). */
export const REACTION_TEMPERATURE = { min: 27, max: 1727 };

/**
 * The reaction temperature (°C) to fill in from a pattern inspection's `temperature_c` (the temperature the
 * file records), or null: only in Reaction check `mode`, for one file (not a `series`), while the analyst has
 * not `typed` a temperature, and only a number the field takes (a missing or null key changes nothing).
 */
export function inspectedTemperature(inspection, { mode, typed = false, series = false } = {}) {
  const value = inspection?.temperature_c;
  if (mode !== 'reaction' || typed || series || typeof value !== 'number' || !Number.isFinite(value)) return null;
  return value >= REACTION_TEMPERATURE.min && value <= REACTION_TEMPERATURE.max ? value : null;
}

/**
 * What an empty phase search says: where it looked; the index entries not on this computer (`notDownloaded`
 * counts all of them, computed and unstable ones too, so they are never called candidates) and the action that
 * downloads the ones a ranking uses; the case rule when `query` is in capitals ("SIO2" reads as S, I and O).
 */
export function searchEmptyText(query, notDownloaded = 0) {
  const lines = ['No match among the structures on this computer.'];
  if (notDownloaded > 0) {
    lines.push(`${notDownloaded.toLocaleString('en-US')} more in the database index ${notDownloaded === 1 ? 'is' : 'are'} not on this computer. `
      + 'Add their elements under Elements and re-rank: the search-match downloads the ones it ranks.');
  }
  const text = String(query || '').trim();
  // two or more letters, all capitals; an id (four digits or more) is no formula
  if (/[A-Z][^a-z]*[A-Z]/.test(text) && !/[a-z]/.test(text) && !/\d{4}/.test(text)) lines.push('Formulas are case-sensitive: SiO2, not SIO2.');
  return lines;
}

/** Miller indices of a line with crystallographic overbars (plotLabels.mjs): "(311)", "(102̄)"; null without them. */
export function hklText(hkl) {
  if (!Array.isArray(hkl) || hkl.length !== 3 || !hkl.every(Number.isInteger)) return null;
  return millerText(...hkl);
}

/** The selected phases with a line at a clicked peak (`explained_by` of a peak lookup), strongest first, at most three. */
export const explainedRows = lookup => (lookup?.explained_by || []).slice(0, 3)
  .map((item, index) => ({ key: `${item.source}|${index}`, source: item.source, formula: item.formula, hkl: hklText(item.hkl), hklRaw: item.hkl }));

/**
 * The lines naming selected phases a new ranking could not bring back (`lost`: `{source, formula, reason}`,
 * reason 'missing' when the structure is not on this computer, 'failed' when the lookup got no answer).
 */
export function notRestoredText(lost = []) {
  const name = item => (item.formula ? `${item.formula} (${sourceInfo(item.source).label})` : sourceInfo(item.source).label);
  const missing = lost.filter(item => item.reason !== 'failed').map(name);
  const failed = lost.filter(item => item.reason === 'failed').map(name);
  return [
    missing.length ? `Not restored: ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not among the structures on this computer.` : null,
    failed.length ? `Not restored: ${failed.join(', ')}. The AUTRIX server did not answer; use Run again.` : null,
  ].filter(Boolean);
}

/** `keys` with `key` added (at the end) or removed. */
export const toggleKey = (keys, key) => (keys.includes(key) ? keys.filter(item => item !== key) : [...keys, key]);

/** Identity of a ranking request (multipart entries); a file counts by name, size and date. */
export function requestKey(entries) {
  return JSON.stringify(Array.from(entries || [], ([name, value]) => [
    name, value && typeof value === 'object' ? `${value.name}|${value.size}|${value.lastModified}` : String(value),
  ]));
}

// --- what is left after the selected phases (POST /quick-ranking/{job}/residual) -------------

/**
 * Status of a selection from its residual: the number of unexplained peaks, or, without any, whether a
 * candidate would still add a meaningful share (`next`: the meaningful next matches). (The `explained`
 * share is not a completeness measure: it stays well below 100 % for a complete phase set.)
 */
export function unexplainedStatus(residual, next = null) {
  const n = (residual?.unexplained_peaks || []).length;
  if (n) return `${n} unexplained peak${n === 1 ? '' : 's'}`;
  return next && !next.length ? 'Nothing significant left' : 'No unexplained peaks';
}

/**
 * `row` (a row scored against what is left) with the key of its ranking row: a group of records of one
 * structure may be represented by another record there (the best one of the group differs), so the
 * records of both rows are compared. `inRanking` when such a row exists (it can be selected).
 */
function asRankingRow(row, rows) {
  const records = new Set([row.key, ...(row.sources || [])]);
  const match = rows.find(other => other.key === row.key) || rows.find(other => records.has(other.key)
    || (other.sources || []).some(source => records.has(source)));
  return { ...row, key: match ? match.key : row.key, inRanking: Boolean(match) };
}

/**
 * Up to `limit` best matches for what is left as table rows; `inRanking` when the row's structure is
 * in the ranking. Only matches that would still add a meaningful share (NEXT_MIN_GAIN, 2 lines).
 */
export function nextMatches(residual, rows = [], limit = 3) {
  const worth = row => !Number.isFinite(row.explained) || (row.explained >= NEXT_MIN_GAIN && (row.matched ?? 2) >= 2);
  return rankingRows({ ranking: (residual?.next || []).filter(worth).slice(0, limit) }).map(row => asRankingRow(row, rows));
}

/**
 * The ranking response with `row` (a peak candidate or next match, one database record) as a row of
 * its own when the ranking lists that structure under another record: the analyst adds the record
 * whose lines were shown, not the group's representative (its lattice can differ, its line miss the peak).
 */
export function withAddedRow(response, row) {
  const ranking = response?.ranking || [];
  if (!row?.source || ranking.some(item => item.source === row.source)) return response;
  const { key, inRanking, lineText, line, scoreText, explainedText, peaksText, latticeText, shiftText, spacegroupText, tags, sourceLabel, others, marks, ...raw } = row;
  const rank = Math.max(0, ...ranking.map(item => item.rank || 0)) + 1;
  return { ...response, ranking: [...ranking, { ...raw, rank, flags: [...(raw.flags || [])], alternatives: [] }] };
}

/** The ranking response with the residual net pattern in place of the measured one (the "what is left" view). */
export const withResidualProfile = (response, residual) => (residual?.profile?.two_theta?.length ? { ...response, profile: residual.profile } : response);

/** Value of the curve `profile` ({two_theta, net}, 2θ ascending) at 2θ `at`, linearly interpolated; 0 outside it. */
export function curveAt(profile, at) {
  const xs = profile?.two_theta || [];
  const ys = profile?.net || [];
  const i = xs.findIndex(t => t >= at);
  if (i < 0 || !Number.isFinite(at)) return 0;
  if (i === 0) return xs[0] === at && Number.isFinite(ys[0]) ? ys[0] : 0;
  const [x0, x1, y0, y1] = [xs[i - 1], xs[i], ys[i - 1], ys[i]];
  if (![y0, y1].every(Number.isFinite)) return 0;
  return x1 === x0 ? y1 : y0 + ((y1 - y0) * (at - x0)) / (x1 - x0);
}

/**
 * Markers above the unexplained peaks: a small downward triangle `pad` above the shown `profile` at
 * each peak's 2θ (the server reports the observed peak's apex, so the marker sits on that peak and
 * never on a neighbour's flank); the `selected` peak (its 2θ) is ink and slightly larger. The y values
 * are on the intensity `scale` (the pad is 5 % of the highest point there; on Log a third of a decade).
 * `meta: 'unexplained'` identifies them on click.
 */
export function unexplainedMarkers(peaks, profile = null, selected = null, scale = 'linear') {
  const x = (peaks || []).map(peak => peak[0]).filter(Number.isFinite);
  const highest = Math.max(0, ...(profile?.net || []).filter(Number.isFinite));
  const pad = 0.05 * scaledY(highest, scale);
  const top = scale === 'log' ? at => Math.max(curveAt(profile, at), LOG_FLOOR) * 2
    : at => Math.max(0, scaledY(curveAt(profile, at), scale)) + pad;
  const isSelected = at => Number.isFinite(selected) && Math.abs(at - selected) < 1e-6;
  return {
    type: 'scatter', mode: 'markers', name: 'Unexplained peaks', meta: 'unexplained', x, y: x.map(top), cliponaxis: false,
    marker: {
      symbol: 'triangle-down', size: x.map(at => (isSelected(at) ? 10 : 9)),
      color: x.map(at => (isSelected(at) ? CHOSEN_COLOR : UNEXPLAINED_COLOR)), line: { width: 0 },
    },
    hoverinfo: 'none',
  };
}

/** Rows of the unexplained-peak list: `{x, d, height, key}` from the residual's `[2θ, height, d]`. */
export const unexplainedRows = residual => (residual?.unexplained_peaks || [])
  .filter(peak => Number.isFinite(peak?.[0]))
  .map(peak => ({ x: peak[0], height: peak[1], d: Number.isFinite(peak[2]) ? peak[2] : null, key: peak[0].toFixed(3) }));

/** "Candidates for 2θ 31.72° (d 2.819 Å)" (no d part when it is unknown). */
export const peakTitle = peak => `Candidates for 2θ ${Number(peak.x).toFixed(2)}°${Number.isFinite(peak.d) ? ` (d ${peak.d.toFixed(3)} Å)` : ''}`;

/**
 * Rows of a peak lookup (`POST /quick-ranking/{job}/peak-candidates`) as table rows with `lineText`
 * (the relative intensity of the candidate's line at the peak) and `inRanking` (it can be added).
 */
export function peakCandidateRows(response, rows = []) {
  return rankingRows({ ranking: response?.candidates || [] }).map(row => ({
    ...asRankingRow(row, rows), lineText: Number.isFinite(row.line?.rel) ? `${Math.round(row.line.rel * 100)} %` : '—',
  }));
}

/** The ranking response with `row` (a peak candidate) standing in for its ranking row, so its sticks preview. */
export const withPreviewRow = (response, row) => (row
  ? { ...response, ranking: [...(response?.ranking || []).filter(item => rowKey(item) !== rowKey(row)), row] } : response);

/**
 * Plotly shapes marking the chosen peak at 2θ `x`: a faint band of ±`half` degrees over the whole
 * height, so the peak is found at a glance and the curve under it stays readable.
 */
export const peakFocusShapes = (x, half = 0.12) => (Number.isFinite(x) ? [{
  type: 'rect', xref: 'x', yref: 'paper', x0: x - half, x1: x + half, y0: 0, y1: 1, layer: 'below',
  line: { width: 0 }, fillcolor: 'rgba(63, 108, 143, 0.08)',
}] : []);

/**
 * The 2θ range a ranking request analyses, from its form entries: `{min, max, excluded}` (null ends: the
 * measured ends; `excluded` the intervals left out, each [lo, hi]).
 */
export function analysedRange(entries) {
  const form = Object.fromEntries(entries || []);
  const excluded = json(form.excluded_ranges, []);
  const end = value => (Number.isFinite(number(value)) ? number(value) : null);
  return {
    min: end(form.two_theta_min),
    max: end(form.two_theta_max),
    excluded: (Array.isArray(excluded) ? excluded : [])
      .filter(pair => Array.isArray(pair) && pair.length === 2 && pair.every(Number.isFinite))
      .map(([a, b]) => [Math.min(a, b), Math.max(a, b)]),
  };
}

/** Whether 2θ `x` lies outside the analysed `range`: before its start, after its end or in an excluded interval. */
export function outsideAnalysed(x, range) {
  if (!range || !Number.isFinite(x)) return false;
  return (Number.isFinite(range.min) && x < range.min) || (Number.isFinite(range.max) && x > range.max)
    || (range.excluded || []).some(([lo, hi]) => x >= lo && x <= hi);
}

/**
 * Plotly shapes shading what the ranking left out of the plotted 2θ extent `bounds`: the measured pattern
 * outside the analysed `range` and its excluded intervals, quietly under the data (as the result plot does).
 */
export function analysedShapes(range, bounds) {
  if (!range || !Array.isArray(bounds) || !bounds.every(Number.isFinite)) return [];
  const [lo, hi] = bounds;
  return [
    Number.isFinite(range.min) && range.min > lo ? [lo, range.min] : null,
    Number.isFinite(range.max) && range.max < hi ? [range.max, hi] : null,
    ...(range.excluded || []).map(([a, b]) => [Math.max(lo, a), Math.min(hi, b)]),
  ].filter(span => span && span[1] > span[0]).map(([x0, x1]) => ({
    type: 'rect', xref: 'x', yref: 'paper', x0, x1, y0: 0, y1: 1, layer: 'below', line: { width: 0 }, fillcolor: PLOT_EXCLUDED,
  }));
}

/** 2θ window of `half` degrees on either side of `x`, kept inside `bounds` (wide enough to keep the neighbours in view). */
export function zoomWindow(x, bounds, half = 3) {
  const [lo, hi] = Array.isArray(bounds) && bounds.every(Number.isFinite) ? bounds : [-Infinity, Infinity];
  return [Math.max(lo, x - half), Math.min(hi, x + half)];
}

/**
 * Plot view after a Plotly relayout `change` (`viewChangeFromRelayout`, 2θ clamped to `bounds`) of the
 * search-match plot. `zoom` is `{range, y, revision}`: `range` the 2θ window (null: whole pattern),
 * `y` null (Plotly's autorange), 'fit' (the intensity follows the shown window, as a click on an
 * unexplained peak sets it) or a fixed [lo, hi] (a zoom box). A 2θ reset or a window back at the
 * whole measured range is the whole pattern on both axes (`whole: true`); a pan or wheel step keeps
 * the intensity rule, so a peak's fitted axis never stays behind while the 2θ window widens.
 * Returns the next `{range, y, whole}` or null when nothing changed.
 */
export function zoomAfterRelayout(zoom, change, bounds) {
  const hasX = 'xRange' in change;
  const hasY = 'yRange' in change;
  if (!hasX && !hasY) return null;
  const full = Array.isArray(bounds) && bounds.every(Number.isFinite) ? bounds : null;
  const isWhole = range => !range || (full && Math.abs(range[0] - full[0]) <= 1e-6 * (full[1] - full[0])
    && Math.abs(range[1] - full[1]) <= 1e-6 * (full[1] - full[0]));
  const range = hasX ? change.xRange : zoom.range;
  if (hasX && isWhole(range) && (!hasY || change.yRange === null)) return { range: null, y: null, whole: true };
  const y = hasY ? change.yRange : zoom.y;
  return { range: isWhole(range) ? null : range, y, whole: false };
}

/**
 * Intensity range [0, top] of `profile` inside the 2θ `range` (null when there is none): 1.08 × the
 * highest value in the window, so a neighbour's strong peak is never cut, and at least `floor` (a
 * share of the whole pattern), so a small bump keeps its true size instead of filling the frame.
 */
export function windowRange(profile, range, floor = 0) {
  let top = -Infinity;
  (profile?.two_theta || []).forEach((x, i) => {
    const y = profile.net?.[i];
    if (x >= range[0] && x <= range[1] && Number.isFinite(y)) top = Math.max(top, y);
  });
  return top > 0 ? [0, Math.max(top * 1.08, floor)] : null;
}

// Kα1 of the lab anodes (Å), as the setup lists them.
const ANODES = { Cu: 1.540598, Co: 1.78901, Cr: 2.28976, Fe: 1.936042, Mo: 0.7093 };
// (Kα1, Kα2) in Å of the lab anodes (matches dara.utils.ANODE_LINES_A); null for synchrotron/numeric.
const KALPHA_PAIRS = {
  cu: [1.540598, 1.544426], cr: [2.28976, 2.293663], fe: [1.936042, 1.93998],
  co: [1.78901, 1.7929], ni: [1.65791, 1.661747], mo: [0.709319, 0.713609],
};
const KALPHA2_RATIO = 0.5;
const anodeOf = angstrom => (Number.isFinite(angstrom)
  ? Object.keys(ANODES).find(name => Math.abs(ANODES[name] - angstrom) < 0.002) || `${angstrom.toFixed(4)} Å` : null);

/** `[Kα1, Kα2]` in Å for a lab anode name, or null for numeric/synchrotron wavelengths. */
export const kalphaPair = wavelength => (typeof wavelength === 'string'
  ? KALPHA_PAIRS[wavelength.trim().toLowerCase()] || null : null);

/**
 * Rachinger Kα2 stripping for display (mirrors `dara.export.pattern_treatment.treat`).
 * With `background`, strips the net signal and adds the background back unchanged.
 */
export function stripKalpha2(twoTheta, intensity, wavelength, background = null) {
  const pair = kalphaPair(wavelength);
  if (!pair || !twoTheta?.length || intensity?.length !== twoTheta.length) return intensity;
  const ratio = pair[0] / pair[1];
  const base = background?.length === twoTheta.length ? background : null;
  const net = base ? intensity.map((y, i) => y - base[i]) : intensity;
  const out = new Array(twoTheta.length);
  const floor = base ? -Infinity : 0;
  let j = -1;
  for (let i = 0; i < twoTheta.length; i += 1) {
    const shifted = (360 / Math.PI) * Math.asin(Math.min(1, Math.max(-1, Math.sin((twoTheta[i] * Math.PI) / 360) * ratio)));
    while (j + 1 < i && twoTheta[j + 1] <= shifted) j += 1;
    if (j < 0) {
      out[i] = Math.max(net[i], floor);
      continue;
    }
    const step = twoTheta[j + 1] - twoTheta[j];
    const t = step > 0 ? (shifted - twoTheta[j]) / step : 0;
    const value = j + 1 === i
      ? (net[i] - KALPHA2_RATIO * (1 - t) * out[j]) / (1 + KALPHA2_RATIO * t)
      : net[i] - KALPHA2_RATIO * ((1 - t) * out[j] + t * out[j + 1]);
    out[i] = Math.max(value, floor);
  }
  return base ? out.map((y, i) => Math.max(0, y + base[i])) : out;
}

/**
 * `{recorded, chosen}` of a ranking's `wavelength_mismatch` (anode names where they match one, else
 * "0.7293 Å"), from `{recorded, chosen}` or `{recorded_angstrom, selected_angstrom}`; null without one.
 */
export function mismatchView(mismatch) {
  if (!mismatch || typeof mismatch !== 'object') return null;
  const recorded = mismatch.recorded ?? anodeOf(mismatch.recorded_angstrom);
  const chosen = mismatch.chosen ?? anodeOf(mismatch.selected_angstrom);
  return recorded && chosen ? { recorded: String(recorded), chosen: String(chosen) } : null;
}

/**
 * Traces of the "Background" view (HighScore's measured pattern with its background): the measured
 * (smoothed) pattern and the curve the ranking removed, from the response's `background`
 * (`{two_theta, observed, intensity}`); null when the server sends no curve.
 */
export function backgroundTraces(view) {
  const x = view?.two_theta;
  if (!x?.length || view.observed?.length !== x.length || view.intensity?.length !== x.length) return null;
  return [
    { type: 'scatter', mode: 'lines', name: 'Measured', x, y: view.observed, line: { color: MEASURED_COLOR, width: 1 }, hoverinfo: 'none' },
    { type: 'scatter', mode: 'lines', name: 'Background', meta: 'bg-curve', x, y: view.intensity, line: { color: BACKGROUND_COLOR, width: 2 }, hoverinfo: 'none' },
  ];
}

/** Slider ranges of the background control: granularity 5..100 (step 1), bending factor 0..10 (step 0.5). */
export const GRANULARITY = { min: 5, max: 100, step: 1, initial: 20 };
export const BENDING = { min: 0, max: 10, step: 0.5, initial: 0 };
const clampTo = (value, { min, max, step, initial }) => (Number.isFinite(value)
  ? Math.min(max, Math.max(min, Math.round(value / step) * step)) : initial);

/**
 * Background settings of the search-match with the control's defaults and limits: `method` "auto"
 * (the default method) or "sonneveld_visser" (HighScore's granularity and bending factor, kept inside
 * GRANULARITY and BENDING; stored settings outside them are clamped).
 */
export function backgroundSettings(settings) {
  return {
    method: settings?.method === 'sonneveld_visser' ? 'sonneveld_visser' : 'auto',
    granularity: clampTo(Number(settings?.granularity ?? NaN), GRANULARITY),
    bending_factor: clampTo(Number(settings?.bending_factor ?? NaN), BENDING),
  };
}

/**
 * Starting base points of HighScore's manual background on the Background view `view`
 * ({two_theta, observed, intensity, settings}): the points in use, else points seeded on the
 * automatic curve as the fit view seeds them (greedy, at most SEED_MAX; off-peak where the
 * measured pattern is within 3σ of the curve).
 */
export function startingPoints(view) {
  const given = view?.settings?.anchors;
  if (given?.length) return given.map(point => [Number(point[0]), Number(point[1])]);
  if (!backgroundTraces(view)) return [];
  return seedAnchors({ x: view.two_theta, yObs: view.observed, yCalc: view.observed, yBkg: view.intensity });
}

/** Label of the one Background control ("Bg: Auto", "Bg: G20/B0", "Bg: 3 pts"). */
export function backgroundLabel(settings) {
  const n = settings?.anchors?.length || 0;
  if (n) return `Bg: ${n} ${n === 1 ? 'pt' : 'pts'}`;
  const s = backgroundSettings(settings);
  if (settings?.method === 'sonneveld_visser' && (s.granularity !== 20 || s.bending_factor !== 0)) {
    return `Bg: G${s.granularity}/B${s.bending_factor}`;
  }
  return 'Bg: Auto';
}

/** Compact label for the Range popover button ("Range: full", "Range: 15–80°", "Range: 15–80° (+1)"). */
export function rangeButtonLabel(range) {
  const min = Number.isFinite(range?.min) ? range.min : null;
  const max = Number.isFinite(range?.max) ? range.max : null;
  const nExcl = Array.isArray(range?.excluded) ? range.excluded.length : 0;
  const span = min != null && max != null ? `${min}–${max}°`
    : min != null ? `≥${min}°`
      : max != null ? `≤${max}°`
        : 'full';
  return `Range: ${span}${nExcl ? ` (+${nExcl})` : ''}`;
}

/** Ranking settings with the base points `anchors` (none: back to the automatic curve of `settings`). */
export const withPoints = (settings, anchors) => ({ ...backgroundSettings(settings), ...(anchors?.length ? { anchors } : {}) });

const json = (value, fallback) => { try { return JSON.parse(value); } catch (_) { return fallback; } };
const number = value => (value === null || value === undefined || value === '' ? undefined : Number(value));
const nullableNumber = value => (value === 'null' ? null : number(value));

/**
 * JSON body of `POST /task/{id}/quick-ranking` (a stored pattern) from the multipart ranking request
 * the setup builds (`entries` of its FormData): the same options, typed.
 * When `includeNullRange` is true, omitted `two_theta_min`/`two_theta_max` are emitted explicitly as `null`
 * so clearing bounds overrides stored task bounds.
 */
export function taskRankingBody(entries, { includeNullRange = false } = {}) {
  const form = Object.fromEntries(entries || []);
  const minVal = nullableNumber(form.two_theta_min);
  const maxVal = nullableNumber(form.two_theta_max);
  const body = {
    include_theoretical: form.include_theoretical === 'true',
    library_cif_ids: json(form.library_cif_ids, []),
    elements: json(form.elements, []),
    must_elements: form.must_elements ? json(form.must_elements, undefined) : undefined,
    must_auto: form.must_auto === undefined ? undefined : form.must_auto === 'true',
    precursor_formulas: json(form.precursor_formulas, []),
    wavelength: form.wavelength === undefined ? undefined : String(form.wavelength),
    two_theta_min: minVal !== undefined ? minVal : (includeNullRange ? null : undefined),
    two_theta_max: maxVal !== undefined ? maxVal : (includeNullRange ? null : undefined),
    excluded_ranges: json(form.excluded_ranges, undefined),
    use_cod: form.use_cod === undefined ? undefined : form.use_cod === 'true',
    use_mp: form.use_mp === undefined ? undefined : form.use_mp === 'true',
    mp_e_hull_cutoff: number(form.mp_e_hull_cutoff),
    max_mp_structures: number(form.max_mp_structures),
    background: form.background ? json(form.background, undefined) : undefined,
  };
  return Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined));
}

// --- alternatives: candidates peak matching cannot tell apart (the ranking's `alternatives`) ------

/**
 * `{selected key: [rows]}`: for each selected row, the unselected rows with the same strong peaks
 * that the server marks as its alternatives (a polymorph or variant). No order between them is claimed.
 */
export function alternativeGroups(rows, selectedKeys) {
  const chosen = new Set(selectedKeys || []);
  const byKey = Object.fromEntries((rows || []).map(row => [row.key ?? rowKey(row), row]));
  return Object.fromEntries([...chosen].map(key => [key, (byKey[key]?.alternatives || [])
    .filter(other => byKey[other] && !chosen.has(other)).map(other => byKey[other])]).filter(([, list]) => list.length));
}

/** Pairs `[rowA, rowB]` of selected rows that are alternatives of each other (same structure, near composition). */
export function selectedAlternativePairs(rows, selectedKeys) {
  const keys = selectedKeys || [];
  const chosen = new Set(keys);
  const byKey = Object.fromEntries((rows || []).map(row => [row.key ?? rowKey(row), row]));
  const pairs = [];
  const seen = new Set();
  for (const key of keys) {
    const row = byKey[key];
    for (const other of row?.alternatives || []) {
      if (!chosen.has(other) || !byKey[other] || other === key) continue;
      const id = key < other ? `${key}|${other}` : `${other}|${key}`;
      if (seen.has(id)) continue;
      seen.add(id);
      pairs.push([row, byKey[other]]);
    }
  }
  return pairs;
}

/** `{row key: [selected rows]}` of the rows that are an alternative of one or more selected rows (the table marks them). */
export function alternativeOf(rows, selectedKeys) {
  const byKey = Object.fromEntries((rows || []).map(row => [row.key ?? rowKey(row), row]));
  const of = {};
  Object.entries(alternativeGroups(rows, selectedKeys)).forEach(([key, list]) => list.forEach(row => {
    const alt = row.key ?? rowKey(row);
    of[alt] = [...(of[alt] || []), byKey[key]];
  }));
  return of;
}

/** Alternatives saved with an identification: `[{source, formula, spacegroup, of}]`. */
export function alternativeRecords(response, selectedKeys) {
  return Object.entries(alternativeGroups(response?.ranking || [], selectedKeys))
    .flatMap(([of, list]) => list.map(row => ({ source: row.source, formula: row.formula, spacegroup: row.spacegroup ?? null, of })));
}
