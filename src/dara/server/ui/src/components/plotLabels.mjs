// Pure helpers for the fit plot's hkl labels and d-spacing axis (node tests import them).

/** Most hkl labels drawn in one view (the report figure draws at most 14 on a whole pattern). */
export const HKL_MAX_LABELS = 25;
/** Font size of the hkl labels, the plot's own text size. */
export const HKL_FONT_PX = 12;
/** Width in pixels of a rotated hkl label (one line of 12 px text): labels closer than this would touch. */
export const HKL_LABEL_PX = 16;
/** Most the hkl labels may shrink the pattern (share of its height on screen), and only when a label needs the room. */
export const HKL_ROOM_SHARE = 0.12;
/** ... raised to this share (up to 40 %) for the label of the strongest peak in view alone, which is always drawn when it fits in it. */
export const HKL_STRONGEST_ROOM_SHARE = 0.4;
/** A reflection is labelled only where its phase makes at least this share of the calculated peak (above background). */
export const HKL_MIN_SHARE = 0.5;
/** ... and only when its intensity is at least this share of the phase's strongest reflection in view. */
export const HKL_MIN_RELATIVE = 0.03;
/** Least drawn height of the phase's own peak, in pixels: below it there is no peak to label. */
export const HKL_MIN_PEAK_PX = 3;
/** A label lifted more than this above its own peak (by the flank of a taller neighbour) would name the neighbour: left out. */
export const HKL_MAX_LIFT_PX = 12;
/** Half-width (2θ degrees) around a Bragg tick where its phase's own peak top is looked for. */
export const HKL_APEX_DEG = 0.1;
/** Least distance between two d-axis tick labels, in pixels. */
export const D_TICK_PX = 48;

/**
 * Miller indices in plain text (tables, notes, tooltips): crystallographic overbar via combining
 * macron (U+0304), spaced only when an index has two digits: (110), (102̄), (1 0 12), (1̄0̄ 2 3).
 */
export function hklText(h, k, l) {
  const values = [h, k, l].map(Number);
  const spaced = values.some(value => Math.abs(value) > 9);
  return `(${values.map(value => (value < 0 ? [...String(-value)].map(ch => `${ch}\u0304`).join('') : String(value))).join(spaced ? ' ' : '')})`;
}

/**
 * Miller indices for Plotly SVG labels and hovers: crystallographic overbar via inline span
 * (`text-decoration: overline`), spaced only when an index has two digits: `(10<span ...>4</span>)`,
 * `(<span ...>10</span> 0 2)`. Renders cleanly when rotated −90° (unlike Unicode combining macron).
 */
export function hklPlotText(h, k, l) {
  const values = [h, k, l].map(Number);
  const spaced = values.some(value => Math.abs(value) > 9);
  return `(${values.map(value => (value < 0
    ? `<span style="text-decoration: overline">${-value}</span>`
    : String(value))).join(spaced ? ' ' : '')})`;
}

/**
 * Length in pixels of a rotated "(hkl)" label at `fontPx` with its 3 px gap above the curve: digits
 * and minus signs about 0.58 em, brackets and spaces 0.33 em (HTML tags from `hklPlotText` stripped).
 */
export function hklLabelPx(text, fontPx = HKL_FONT_PX) {
  const visible = String(text).replace(/<[^>]+>/g, '').replace(/\u0304/g, '');
  return 3 + fontPx * [...visible].reduce((sum, char) => sum + (/[\d−]/.test(char) ? 0.58 : 0.33), 0);
}

/** First index of the ascending `xs` whose value is not below `x`. */
export function lowerIndex(xs, x) {
  let lo = 0;
  let hi = xs.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Value of the curve `{xs, ys}` (ascending xs) at `x`, linearly interpolated; 0 outside it. */
export function curveValueAt({ xs, ys }, x) {
  const i = lowerIndex(xs, x);
  if (i >= xs.length || (i === 0 && xs[0] > x)) return 0;
  if (xs[i] === x || i === 0) return Number(ys[i]) || 0;
  const t = (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
  return (Number(ys[i - 1]) || 0) * (1 - t) + (Number(ys[i]) || 0) * t;
}

/**
 * The reflections of a Rietveld fit that may carry an hkl label, each moved to its own peak.
 * `reflections`: `{x, h, k, l, intensity, phase, ...}` of the shown phases; `phases`:
 * `Map(phase -> {xs, ys})`, the calculated intensity of every phase of the fit above the
 * background (shown or not). A reflection inside `[lo, hi]` qualifies when its intensity is at
 * least HKL_MIN_RELATIVE of its phase's strongest reflection in view, its phase's own profile
 * has a top within HKL_APEX_DEG of the tick (a tick on the flank of a bigger peak of the same
 * phase is left to that peak's reflection), and its phase makes at least HKL_MIN_SHARE of the
 * calculated intensity there, so a shared line goes to the phase that makes it. One label per
 * peak top and phase (the strongest reflection). Returns the reflections with `x` at the top and
 * `own`, the phase's intensity there (`NaN` when the fit sent no profile for the phase).
 */
export function ownedHklCandidates(reflections, phases, [lo, hi], half = HKL_APEX_DEG) {
  const inside = reflections.filter(item => Number.isFinite(item.x) && item.x >= lo && item.x <= hi);
  const strongest = new Map();
  inside.forEach(item => strongest.set(item.phase, Math.max(strongest.get(item.phase) || 0, Number(item.intensity) || 0)));
  const byTop = new Map();
  inside.forEach(item => {
    if (!((Number(item.intensity) || 0) >= HKL_MIN_RELATIVE * strongest.get(item.phase))) return;
    let candidate = { ...item, own: NaN };
    let key = `${item.phase}\u0000${item.x}`;
    const profile = phases.get(item.phase);
    if (profile) {
      const { xs, ys } = profile;
      const first = lowerIndex(xs, item.x - half);
      const last = lowerIndex(xs, item.x + half) - 1;
      if (last < first) return;
      let top = first;
      for (let i = first + 1; i <= last; i += 1) if (ys[i] > ys[top]) top = i;
      if ((top === first && top > 0 && ys[top - 1] > ys[top]) || (top === last && top + 1 < ys.length && ys[top + 1] > ys[top])) return;
      const own = Number(ys[top]);
      let total = 0;
      phases.forEach(other => { total += Math.max(0, other === profile ? own : curveValueAt(other, xs[top])); });
      if (!(own > 0) || own < HKL_MIN_SHARE * total) return;
      candidate = { ...item, x: xs[top], own };
      key = `${item.phase}\u0000${top}`;
    }
    const previous = byTop.get(key);
    if (!previous || (Number(item.intensity) || 0) > (Number(previous.intensity) || 0)) byTop.set(key, candidate);
  });
  return [...byTop.values()];
}

/**
 * 2θ of the highest true local maximum of `{xs, ys}` within `|x - position| <= half` (matching
 * `figures._peak_anchor`). Keeps `position` when no local maximum exists (e.g. a shoulder).
 */
export function peakAnchorX({ xs, ys }, position, half = 0.15) {
  if (!xs?.length || !ys?.length || !Number.isFinite(position)) return position;
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return position;
  const first = lowerIndex(xs, position - half);
  const last = Math.min(lowerIndex(xs, position + half + 1e-12) - 1, n - 1);
  if (last < first) return position;
  const isMax = i => i > 0 && i < n - 1
    && Number.isFinite(ys[i - 1]) && Number.isFinite(ys[i]) && Number.isFinite(ys[i + 1])
    && ys[i] >= ys[i - 1] && ys[i] >= ys[i + 1] && (ys[i] > ys[i - 1] || ys[i] > ys[i + 1]);
  const local = [];
  for (let i = first + 1; i < last; i += 1) if (isMax(i)) local.push(i);
  if (!local.length) {
    if (isMax(first)) local.push(first);
    if (last !== first && isMax(last)) local.push(last);
  }
  if (!local.length) return position;
  let best = local[0];
  for (let k = 1; k < local.length; k += 1) {
    const i = local[k];
    if (ys[i] > ys[best] || (ys[i] === ys[best] && Math.abs(xs[i] - position) < Math.abs(xs[best] - position))) best = i;
  }
  return xs[best];
}

/** How far (2θ degrees) a reference stick may sit from the observed peak it labels. */
export const HKL_PEAK_MATCH_DEG = 0.25;

/**
 * The reference sticks of an identification that may carry an hkl label (no profiles there).
 * `sticks`: `{x, value, phase, shown, ...}` of every phase, `value` the stick height scaled to
 * the pattern (comparable between phases). A shown stick inside `[lo, hi]` qualifies when it is
 * its phase's strongest stick within `half` degrees, its phase has at least HKL_MIN_SHARE of the
 * stick heights there, it is at least HKL_MIN_RELATIVE of its phase's strongest stick in view,
 * and (given the observed peak positions `peaks`) an observed peak lies within
 * max(`half`, HKL_PEAK_MATCH_DEG): a phase is labelled on peaks of the pattern only.
 */
export function stickHklCandidates(sticks, [lo, hi], half, peaks = null) {
  const match = Math.max(half, HKL_PEAK_MATCH_DEG);
  const unique = new Map();
  sticks.forEach(item => {
    if (!Number.isFinite(item.x) || !Number.isFinite(Number(item.value))) return;
    unique.set(`${item.phase}\u0000${item.x}\u0000${item.h},${item.k},${item.l}`, item); // a stick is drawn as 2-3 points
  });
  const all = [...unique.values()];
  const strongest = new Map();
  all.forEach(item => {
    if (item.x >= lo && item.x <= hi) strongest.set(item.phase, Math.max(strongest.get(item.phase) || 0, Number(item.value)));
  });
  return all.filter(item => {
    if (!item.shown || item.x < lo || item.x > hi || !(Number(item.value) >= HKL_MIN_RELATIVE * strongest.get(item.phase))) return false;
    if (peaks?.length && !peaks.some(peak => Math.abs(peak - item.x) <= match)) return false;
    const near = all.filter(other => Math.abs(other.x - item.x) <= half);
    const ownSum = near.filter(other => other.phase === item.phase).reduce((sum, other) => sum + Math.max(0, Number(other.value)), 0);
    const total = near.reduce((sum, other) => sum + Math.max(0, Number(other.value)), 0);
    const best = near.filter(other => other.phase === item.phase).every(other => Number(other.value) < Number(item.value)
      || (Number(other.value) === Number(item.value) && other.x >= item.x));
    return best && ownSum >= HKL_MIN_SHARE * total;
  }).map(item => ({ ...item, own: Number(item.value) }));
}

/**
 * hkl labels laid out in pixel space of the main panel (`width` × `height`, y down), in the given
 * order (strongest first). An item: `{cx, base, lift, px}`: the label's centre, the top of the
 * curves under its box, how far the fit rises under the box above its own peak (px), and its
 * length with the gap. A label is kept when its box (HKL_LABEL_PX wide) lies inside the frame, it
 * is lifted at most HKL_MAX_LIFT_PX and touches no label kept before it; at most `max` labels.
 */
export function placeHklLabels(items, { width, height, max = HKL_MAX_LABELS }) {
  const kept = [];
  for (const item of items) {
    if (kept.length >= max) break;
    const box = { left: item.cx - HKL_LABEL_PX / 2, right: item.cx + HKL_LABEL_PX / 2, top: item.base - item.px, bottom: item.base };
    if (!(box.left >= 0 && box.right <= width && box.top >= 1 && box.bottom <= height)) continue;
    if (item.lift > HKL_MAX_LIFT_PX) continue;
    if (kept.some(({ box: other }) => other.left < box.right + 1 && box.left < other.right + 1
      && other.top < box.bottom && box.top < other.bottom)) continue;
    kept.push({ ...item, box });
  }
  return kept;
}

/**
 * Top of the intensity axis (data units; log10 units on a log axis) that leaves each label room
 * above its anchor: a label of `px` pixels at `y` fits when (top − y) / (top − bottom) · areaPx ≥ px.
 * `labels`: `{y, px}`; never lower than the current top.
 */
export function topForLabels(labels, [bottom, top], areaPx) {
  let needed = top;
  labels.forEach(({ y, px }) => {
    if (areaPx > px && Number.isFinite(y)) needed = Math.max(needed, (y * areaPx - px * bottom) / (areaPx - px));
  });
  return needed;
}

// Steps of the d values tried, coarse first: 10 and 5, whole numbers, halves (2.5), then
// 0.2, 0.1 ... so the axis reads 10, 5, 4, 3, 2.5, 2, 1.8, 1.6, 1.5 ... as room allows.
const D_STEPS = [10, 5, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01];

/**
 * Tick positions (2θ) and labels (d in Å) of a d-spacing axis over the 2θ window `[lo, hi]`
 * for `wavelength` Å: nice d values, coarse steps first, each at least `minGap` degrees from the
 * ticks already taken. `null` without a wavelength or window.
 */
export function dAxisTicks([lo, hi], wavelength, minGap) {
  if (!(wavelength > 0) || !(hi > lo)) return null;
  const dAt = twoTheta => wavelength / (2 * Math.sin((twoTheta * Math.PI) / 360));
  const dMin = dAt(hi);
  const dMax = lo > 0 ? dAt(lo) : Infinity;
  const ticks = [];
  for (const step of D_STEPS) {
    const first = Math.max(1, Math.ceil(dMin / step - 1e-9));
    const last = Math.min(Math.floor(dMax / step + 1e-9), first + 400); // bounded at tiny 2θ
    for (let n = first; n <= last; n += 1) {
      const d = Number((n * step).toFixed(4));
      // No odd values such as 3.42 between 4 and 3: a step finer than 1/40 of d is used only when
      // the window itself is that narrow (zoomed in).
      if (step < Math.min(d / 40, (dMax - dMin) / 8)) continue;
      const sine = wavelength / (2 * d);
      if (sine >= 1) continue;
      const x = (360 / Math.PI) * Math.asin(sine);
      if (x < lo || x > hi || ticks.some(tick => Math.abs(tick.x - x) < minGap)) continue;
      ticks.push({ x, d });
    }
  }
  ticks.sort((a, b) => a.x - b.x);
  return { tickvals: ticks.map(tick => tick.x), ticktext: ticks.map(tick => String(tick.d)) };
}
