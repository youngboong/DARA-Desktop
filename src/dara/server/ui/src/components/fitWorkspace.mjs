/**
 * Fit workspace helpers: the room a plot takes, the changes a version shows against its base,
 * the intensity window of a zoomed comparison and the remembered Parameters panel.
 */

/** Smallest height of a plot that fills its column (`height="fill"`). */
export const FILL_MIN_HEIGHT = 240;
// Toolbar and cursor readout above a page plot: held free while the plot data loads.
export const PLOT_CHROME_HEIGHT = 52;

const cssLength = value => (typeof value === 'number' ? `${value}px` : String(value));

/**
 * Style of the plot box for `height` (px, a CSS length or 'fill': the rest of a flex column).
 * `loading`: the box stands in for toolbar, readout and plot, so nothing below it moves later.
 */
export function plotBoxStyle(height, loading = false) {
  if (height === 'fill') return { width: '100%', flex: '1 1 0', minHeight: FILL_MIN_HEIGHT };
  return { width: '100%', minHeight: loading ? `calc(${cssLength(height)} + ${PLOT_CHROME_HEIGHT}px)` : height };
}

const rounded = (value, digits) => (value === null || value === undefined || !Number.isFinite(Number(value))
  ? null : Number(Number(value).toFixed(digits)));

/**
 * Rows of `deltaStrip` as the strip shows them: values rounded to their digits and the difference
 * taken from the rounded values (1.294 -> 1.296 reads 1.29 -> 1.30 (+0.01)). A row that did not
 * change is left out; Rwp and GOF stay as `unchanged` rows, since the fit's own value is still news.
 */
export function shownDeltaRows(rows = []) {
  return rows.flatMap(row => {
    const digits = row.digits ?? 2;
    const a = rounded(row.a, digits);
    const b = rounded(row.b, digits);
    if (a === null && b === null) return [];
    if (row.leBailA && row.leBailB) return [];
    const comparable = row.delta !== null && row.delta !== undefined && a !== null && b !== null;
    const delta = comparable ? rounded(b - a, digits) : null;
    const metric = !String(row.key).startsWith('wt:');
    if (comparable && delta === 0) return metric && ['rwp', 'gof'].includes(row.key) ? [{ ...row, a, b, delta, better: false, unchanged: true }] : [];
    return [{ ...row, a, b, delta, better: metric && comparable ? delta < 0 : false }];
  });
}

/**
 * [min, max] of the `series` (arrays over `x`) inside the 2θ window [lo, hi], widened by `pad` of
 * the span on each side; null when no finite point lies in the window.
 */
export function windowRange(x = [], series = [], lo, hi, pad = 0.05) {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < x.length; i += 1) {
    const at = Number(x[i]);
    if (!(at >= lo && at <= hi)) continue;
    for (const values of series) {
      const value = Number(values?.[i]);
      if (!Number.isFinite(value)) continue;
      if (value < min) min = value;
      if (value > max) max = value;
    }
  }
  if (min === Infinity) return null;
  const span = max - min;
  // A flat window gets a span from its level (or 1 at zero), so the axis is never a single value.
  const margin = pad * (span || Math.abs(max)) || (span ? 0 : 1);
  return [min - margin, max + margin];
}

export const PARAMS_OPEN_KEY = 'dara-fit-parameters';

/** This browser's local storage, or null (server render, storage blocked). */
export function browserStorage() {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch (error) {
    return null;
  }
}

/** Whether the analyst left the Parameters panel open; closed when nothing is stored. */
export function readParamsOpen(storage = browserStorage()) {
  try {
    return storage?.getItem(PARAMS_OPEN_KEY) === '1';
  } catch (error) {
    return false;
  }
}

/** Remembers the Parameters panel open or closed on this computer. */
export function writeParamsOpen(open, storage = browserStorage()) {
  try {
    if (open) storage?.setItem(PARAMS_OPEN_KEY, '1');
    else storage?.removeItem(PARAMS_OPEN_KEY);
  } catch (error) {
    // Storage blocked: the panel keeps its state for this page only.
  }
}
