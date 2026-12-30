import { addDSpacingHover, clampRange, finiteRange } from './plotNavigation.mjs';
import {
  D_TICK_PX, HKL_APEX_DEG, HKL_FONT_PX, HKL_LABEL_PX, HKL_MIN_PEAK_PX, HKL_ROOM_SHARE, HKL_STRONGEST_ROOM_SHARE, curveValueAt, dAxisTicks, hklLabelPx, hklPlotText,
  lowerIndex, ownedHklCandidates, peakAnchorX, placeHklLabels, stickHklCandidates, topForLabels,
} from './plotLabels.mjs';
import { INTENSITY_TICKFORMAT, PLOT_AXIS, formatIntensityTick, intensityAxisTitle } from './plotTheme.mjs';
import { breakLineGaps, decimateMinMax } from './plotDecimation.mjs';

// Keep legend selection in React state: Plotly's internal visibility is lost
// whenever a toolbar action supplies a fresh data array.
export function legendKey(trace, index) {
  return trace.legendgroup || `trace:${index}`;
}

export function isTraceSelected(trace, index, selection) {
  const explicit = selection[legendKey(trace, index)];
  if (explicit !== undefined) return explicit;
  // Phases start selected, so their Bragg rows show as in HighScore/TOPAS; the Profiles and
  // Bragg switches decide what of a selected phase is drawn.
  if (trace.meta === 'phase-profile' || trace.meta === 'reflection') return true;
  return trace.visible !== false && trace.visible !== 'legendonly';
}

function numbers(values) {
  // Plotly 6 may encode numeric arrays as typed-array JSON.
  if (Array.isArray(values) || ArrayBuffer.isView(values)) return Array.from(values);
  if (!values?.bdata) return [];
  const bytes = Uint8Array.from(atob(values.bdata), c => c.charCodeAt(0));
  const type = { f8: Float64Array, f4: Float32Array, i4: Int32Array, i2: Int16Array,
    i1: Int8Array, u4: Uint32Array, u2: Uint16Array, u1: Uint8Array }[values.dtype];
  return type ? Array.from(new type(bytes.buffer)) : [];
}

// Plotly.react recalculates every trace whose arrays are new objects (tens of ms per zoom step), so an
// array derived from a server array is made once per source and `key` and then reused: a zoom only redraws.
const derivedArrays = new WeakMap();
function derived(source, key, make) {
  if (!source || typeof source !== 'object') return make();
  let made = derivedArrays.get(source);
  if (!made) derivedArrays.set(source, (made = new Map()));
  if (!made.has(key)) made.set(key, make());
  return made.get(key);
}
const numbersOf = values => derived(values, 'numbers', () => numbers(values));

const signedSqrt = value => (value == null || !Number.isFinite(value) ? value : Math.sign(value) * Math.sqrt(Math.abs(value)));

/** Ticks of a log intensity axis between 10^lo and 10^hi: the powers of ten, with 2 and 5 times them when fewer than two fit. */
function logTicks(lo, hi) {
  const inside = [];
  for (let exp = Math.floor(lo); exp <= Math.ceil(hi) && inside.length < 40; exp += 1) {
    [1, 2, 5].forEach(mult => {
      const value = Number((mult * (10 ** exp)).toPrecision(12));
      if (Math.log10(value) >= lo - 1e-9 && Math.log10(value) <= hi + 1e-9) inside.push({ value, decade: mult === 1 });
    });
  }
  const decades = inside.filter(tick => tick.decade);
  const ticks = (decades.length >= 2 ? decades : inside).map(tick => tick.value);
  return { tickvals: ticks, ticktext: ticks.map(formatIntensityTick) };
}

function sqrtTicks(lowerSqrt, upperSqrt) {
  const startSqrt = Math.max(0, lowerSqrt);
  if (!(upperSqrt > startSqrt)) return { tickvals: [], ticktext: [] };
  const rawLo = startSqrt * startSqrt;
  const rawHi = upperSqrt * upperSqrt;
  const span = upperSqrt - startSqrt;
  const minGap = span / 8;
  let values;
  if (rawLo > 0 && rawHi / rawLo < 4) {
    values = positiveTicks(rawLo, rawHi);
  } else {
    const picked = [];
    const tryAdd = v => {
      if (v < rawLo - 1e-12 || v > rawHi + 1e-12) return;
      const s = Math.sqrt(Math.max(0, v));
      if (picked.some(other => Math.abs(Math.sqrt(other) - s) < minGap)) return;
      picked.push(Number(v.toPrecision(12)));
    };
    if (startSqrt === 0) tryAdd(0);
    const maxExp = Math.floor(Math.log10(Math.max(rawHi, 1e-12)));
    const minExp = Math.max(maxExp - 6, rawLo > 0 ? Math.floor(Math.log10(rawLo)) - 1 : maxExp - 6);
    for (const mult of [1, 5, 2, 2.5, 3, 7.5]) {
      for (let exp = maxExp; exp >= minExp; exp -= 1) {
        tryAdd(mult * (10 ** exp));
      }
    }
    values = picked.sort((a, b) => a - b);
  }
  return {
    tickvals: values.map(v => Math.sqrt(v)),
    ticktext: values.map(formatIntensityTick),
  };
}

function positiveTicks(lower, upper) {
  const start = Math.max(0, lower);
  const rough = Math.max(upper - start, 1e-9) / 5;
  const power = 10 ** Math.floor(Math.log10(rough));
  const factor = [1, 2, 2.5, 5, 10].find(v => v * power >= rough) || 10;
  const step = factor * power;
  const ticks = [];
  for (let value = Math.ceil(start / step) * step; value <= upper && ticks.length < 30; value += step) {
    ticks.push(Number(value.toPrecision(12)));
  }
  return ticks;
}

const withDCache = new WeakMap();

// Hover shows d-spacing when the server sent the Kα1 wavelength (layout.meta).
function withDSpacing(plot) {
  const wavelength = Number(plot.layout?.meta?.wavelength_angstrom);
  if (!(wavelength > 0)) return plot;
  if (!withDCache.has(plot)) withDCache.set(plot, { ...plot, data: addDSpacingHover(plot.data, wavelength) });
  return withDCache.get(plot);
}

function cloneLayout(layout) {
  // Plotly writes zoom ranges back into the layout objects it is given. The
  // cached server layout is shared between renders (and xaxis2 "matches" x),
  // so a shallow copy let an old 2θ zoom survive "Reset zoom".
  return typeof structuredClone === 'function' ? structuredClone(layout) : JSON.parse(JSON.stringify(layout));
}

function intensityStats(plot, isShown, xRange) {
  const [lo, hi] = xRange ? [Math.min(...xRange), Math.max(...xRange)] : [-Infinity, Infinity];
  let maximum = -Infinity;
  let minimum = Infinity;
  let smallestPositive = Infinity;
  plot.data.forEach((trace, index) => {
    // Lane traces (reference sticks, observed peaks, difference, Bragg band) and legend proxies never scale the pattern axis.
    if (['y2', 'y3'].includes(trace.yaxis)
      || ['reflection', 'difference', 'diagnostic', 'reference-legend'].includes(trace.meta)
      || !isShown(trace, index)) return;
    const xs = numbersOf(trace.x);
    numbersOf(trace.y).forEach((value, i) => {
      if (!Number.isFinite(value) || xs[i] < lo || xs[i] > hi) return;
      maximum = Math.max(maximum, value);
      minimum = Math.min(minimum, value);
      if (value > 0) smallestPositive = Math.min(smallestPositive, value);
    });
  });
  return { maximum, minimum, smallestPositive };
}

/**
 * Plot title with the pattern name: the server titles the figure after BGMN's working file
 * (`xrd_data.xy (Rwp=2.96%)`), so the name part is replaced and the Rwp kept.
 */
/**
 * Traces with the observed pattern replaced by a display-treated one (`intensity` on the same 2θ
 * grid) and renamed `name`. The difference trace keeps the measured residual. Unchanged when
 * `treated` is null or its length does not match the observed trace.
 */
export function withTreatedObserved(data, treated, name) {
  if (!treated?.intensity) return data;
  const index = data.findIndex(trace => !trace.meta && trace.name === 'Observed');
  if (index < 0 || numbers(data[index].x).length !== treated.intensity.length) return data;
  return data.map((trace, i) => (i === index ? { ...trace, x: numbers(trace.x), y: treated.intensity, name } : trace));
}

export function patternTitle(title, name) {
  const text = typeof title === 'string' ? title : title?.text;
  if (!name || typeof text !== 'string') return title;
  const rwp = / \(Rwp=[^)]*\)$/.exec(text);
  const next = `${name}${rwp ? rwp[0] : ''}`;
  return typeof title === 'string' ? next : { ...title, text: next };
}

/** Largest share of the measured 2θ range that "Use current view" may exclude. */
export const MAX_EXCLUDED_SHARE = 0.9;

/**
 * 2θ window offered as an excluded interval ("Use current view"): only a real zoom, never the
 * whole pattern. `null` without a zoom or when the window covers more than 90 % of the
 * measured range (excluding it would leave almost nothing to fit).
 */
export function exclusionViewRange(xRange, fullRange) {
  const view = finiteRange(xRange);
  if (!view) return null;
  const [lo, hi] = [Math.min(...view), Math.max(...view)];
  const full = finiteRange(fullRange);
  if (full && hi - lo > MAX_EXCLUDED_SHARE * Math.abs(full[1] - full[0])) return null;
  return [lo, hi];
}

// Below this plot width the legend column gets smaller text and only the room it needs
// (the server reserves 290 px, which leaves too little for the pattern at 1280 px).
export const COMPACT_LEGEND_WIDTH = 1400;
// Below this plot width the legend is drawn in rows under the plot instead of beside it.
export const LEGEND_BELOW_WIDTH = 1200;
// Legend rows under a narrow plot: one row is about 24 px at font size 12 (the app's smallest
// text size), and an entry about 40 px (symbol and gap) plus 7 px per character.
export const LEGEND_ROW_PX = 24;
const LEGEND_FONT_SIZE = 12;
const LEGEND_ENTRY_PX = 40;
const LEGEND_CHAR_PX = 7;
const LEGEND_GAP_PX = 10; // between the 2θ title and the first legend row

/** Text of a legend entry without HTML tags (`TiFe<sub>2</sub>O<sub>5</sub>` -> `TiFe2O5`). */
const legendText = name => String(name ?? '').replace(/<[^>]*>/g, '');

/** Points Plotly draws of a trace: none without x and y, and then it has no legend entry either. */
function pointCount(trace) {
  const [x, y] = [trace?.x, trace?.y].map(values => (values == null ? null : numbersOf(values).length));
  return x === null ? (y ?? 0) : y === null ? x : Math.min(x, y);
}

/**
 * Rows a horizontal legend needs for `data` in `width` px: the entries Plotly shows (a trace with
 * `showlegend: false`, a hidden one or one without points has none, a legend group appears once)
 * packed left to right.
 */
export function legendRowCount(data = [], width = 0) {
  const seen = new Set();
  const widths = [];
  (data || []).forEach(trace => {
    if (trace?.showlegend === false || trace?.visible === false || !pointCount(trace)) return;
    if (trace?.legendgroup) {
      if (seen.has(trace.legendgroup)) return;
      seen.add(trace.legendgroup);
    }
    widths.push(LEGEND_ENTRY_PX + LEGEND_CHAR_PX * legendText(trace?.name).length);
  });
  if (!widths.length) return 0;
  const room = Math.max(Number(width) || 0, 200);
  let rows = 1;
  let used = 0;
  widths.forEach(entry => {
    if (used > 0 && used + entry > room) { rows += 1; used = 0; }
    used += entry;
  });
  return rows;
}

// Bragg rows and peak markers are positions, not intensities: they get a band of their own under
// the pattern (y axis 3, in pixels from its top), the same in Linear, √I and Log.
/** Pitch of the Bragg tick rows (one line of 12 px text per row). */
export const BRAGG_ROW_PX = 19;
/** Compact Bragg-row pitch on short plots (< SHORT_PLOT_HEIGHT_PX, e.g. 1366x768) so the pattern keeps room. */
export const COMPACT_BRAGG_ROW_PX = 16;
/** Height of the row of peak markers above the Bragg rows. */
export const MARKER_ROW_PX = 12;
const COMPACT_MARKER_ROW_PX = 10;
/** Plots shorter than this use compact Bragg rows, capped Obs − calc height and a tighter bottom margin. */
export const SHORT_PLOT_HEIGHT_PX = 480;
/** Maximum Obs − calc panel height (px) on short plots. */
export const SHORT_RESIDUAL_MAX_PX = 54;
const SHORT_MARGIN_BOTTOM_PX = 46;
const BAND_PAD_PX = 3;
// What the 2θ tick labels keep under the band, above the Obs − calc panel: the room the server
// leaves beyond it goes to the band first, so the pattern keeps its height on tall plots.
const TICK_GAP_PX = 34;
// A Rietveld fit's pattern (with its band) reaches down to this gap above the Obs − calc panel,
// whose 2θ tick labels serve both panels.
const PANEL_GAP_PX = 12;
// An axis title in pixels per character (the titles' 14 px font), for the title clash below.
const AXIS_TITLE_CHAR_PX = 6.5;
// Below this height the Obs − calc panel gets at most three ticks: Plotly's own five overlap.
const SHORT_RESIDUAL_PX = 80;
const DEFAULT_FIGURE_PX = 450; // before the plot is measured
/** Above this many points in the 2θ window `Observed` is drawn as a 1 px line (markers redraw too slowly). */
export const OBSERVED_LINE_POINTS = 1500;
/** Above this many points in a continuous trace, peak-preserving min-max decimation engages. */
export const DECIMATE_THRESHOLD_POINTS = 3600;

/** A phase's legend name without the amount (`Bi2O3, P21/c (56.81 wt%)` -> `Bi2O3, P21/c`): the amounts are in the result line. */
const withoutAmount = name => (typeof name === 'string' ? name.replace(/ \([^()]*wt%[^()]*\)$/, '') : name);

// While Observed is display-treated (Kα2 stripped, smoothed), the fit's curves and the residual are
// those of the raw data: the curves are drawn faint and say so in their names.
export const RAW_FIT_SUFFIX = ' (raw data)';
export const RAW_FIT_OPACITY = 0.35;

/** `#rgb` or `#rrggbb` as an rgba() string, or null for any other colour. */
// shortcut: hex only (the server's and the tray colours); extend when a profile colour arrives as rgb().
function hexRgba(color, alpha) {
  const hex = typeof color === 'string' ? color.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i) : null;
  if (!hex) return null;
  const pairs = hex[1].length === 3 ? [...hex[1]].map(digit => digit + digit) : hex[1].match(/../g);
  return `rgba(${pairs.map(pair => parseInt(pair, 16)).join(', ')}, ${alpha})`;
}

/** Width in pixels of a Bragg-row name at 12 px (subscripts are smaller; HTML tags and combining overbars add no width). */
export function rowLabelPx(text) {
  const html = String(text ?? '');
  const clean = value => legendText(value).replace(/\u0304/g, '');
  const sub = [...html.matchAll(/<sub>(.*?)<\/sub>/g)].reduce((sum, match) => sum + clean(match[1]).length, 0);
  return 7 * (clean(html).length - sub) + 5 * sub;
}

export function buildRefinementView(plot, {
  selection = {}, showDiagnostics = true, showPhaseProfiles = true,
  showReflections = true, scale = 'linear', yRange = null, xRange = null, fitY = true, plotWidth = null, title = null,
  hklLabels = false, dAxis = false, plotHeight = null, userLabels = [], rawFit = false,
} = {}) {
  plot = withDSpacing(plot);
  const baseLayout = cloneLayout(plot.layout);
  // The plot div sets the size: a fixed server height would override autosize and
  // push the Obs − calc panel under the content below (or leave an empty band).
  delete baseLayout.height;
  delete baseLayout.width;
  baseLayout.autosize = true;
  const fullX = finiteRange(baseLayout.xaxis?.range);
  // The 2θ window never leaves the measured range.
  const xWindow = xRange ? (clampRange(xRange, fullX) || null) : null;
  const shown = (trace, index) => {
    if (!isTraceSelected(trace, index, selection)) return false;
    return trace.meta !== 'phase-profile' || showPhaseProfiles;
  };
  // A user intensity range (box zoom with Auto-Y off) is the data window; the marker row and the
  // Bragg rows have their own band under it.
  const userY = finiteRange(yRange);
  // Auto-Y scales the intensity axis to the shown traces in the visible 2θ window (the whole
  // pattern when not zoomed), so a high background does not leave the lower panel empty.
  // With Auto-Y off the axis starts at zero.
  let fitted = Boolean(fitY);
  let stats = fitted ? intensityStats(plot, shown, xWindow || null) : intensityStats(plot, () => true, null);
  if (!Number.isFinite(stats.maximum)) {
    fitted = false;
    stats = intensityStats(plot, () => true, null);
  }
  let maximum = Number.isFinite(stats.maximum) ? stats.maximum : 1;
  let minimum = fitted ? stats.minimum : Math.min(0, stats.minimum);
  if (!fitted) maximum = Math.max(1, maximum);
  // The analyst's labels ({two_theta, intensity}) in the window stay on the axis in every scale: Plotly hides one above it.
  const [labelLo, labelHi] = xWindow || fullX || [-Infinity, Infinity];
  for (const label of userLabels || []) {
    if (label.two_theta >= labelLo && label.two_theta <= labelHi) maximum = Math.max(maximum, Number(label.intensity) || 0);
  }
  let smallestPositive = stats.smallestPositive;
  if (!Number.isFinite(minimum)) minimum = 0;
  if (!Number.isFinite(smallestPositive)) smallestPositive = 1;
  if (scale === 'log' && maximum > 0) {
    // A single near-zero float should never stretch a log axis across 8 decades and squash the pattern.
    smallestPositive = Math.max(smallestPositive, maximum * 1e-4);
  }
  if (scale === 'sqrt' && !userY) {
    minimum = signedSqrt(minimum);
    maximum = signedSqrt(maximum);
  }
  if (userY) {
    if (scale === 'log') {
      smallestPositive = 10 ** userY[0];
      maximum = 10 ** userY[1];
    } else {
      [minimum, maximum] = userY;
    }
  }
  const span = Math.max(maximum - minimum, 1e-9);
  const unit = fitted || userY ? span : maximum;
  // Peak markers get the top row of the band, above the Bragg rows.
  const markersShown = showDiagnostics && plot.data.some((trace, index) =>
    trace.meta === 'diagnostic' && isTraceSelected(trace, index, selection) && numbersOf(trace.x).some(Number.isFinite));
  const figurePx = plotHeight > 150 ? plotHeight : DEFAULT_FIGURE_PX;
  const shortPlot = Number.isFinite(plotHeight) && plotHeight > 150 && plotHeight < SHORT_PLOT_HEIGHT_PX;
  const braggRowPx = shortPlot ? COMPACT_BRAGG_ROW_PX : BRAGG_ROW_PX;
  const markerRowPx = shortPlot ? COMPACT_MARKER_ROW_PX : MARKER_ROW_PX;
  const rows = [];
  const annotations = [];
  const xView = xWindow || fullX;
  const rowY = row => -(BAND_PAD_PX + (markersShown ? markerRowPx : 0) + (row + 0.5) * braggRowPx);
  const data = plot.data.map((trace, index) => {
    const selected = isTraceSelected(trace, index, selection);
    let enabled = selected;
    if (trace.meta === 'diagnostic') enabled = selected && showDiagnostics;
    // Keep the phase legend clickable even when profile display is disabled.
    if (trace.meta === 'phase-profile') enabled = selected && showPhaseProfiles;
    if (trace.meta === 'reflection') enabled = selected && showReflections;
    const visible = enabled ? true : 'legendonly';
    const name = ['phase-profile', 'reflection'].includes(trace.meta) ? withoutAmount(trace.name) : trace.name;
    // Without a marker to draw there may be no band: an empty marker trace on y axis 3 would make
    // Plotly add a default full-height axis whose subplot covers the pattern.
    if (trace.meta === 'diagnostic' && enabled && markersShown) {
      // Peak markers arrive at intensity 0: they are drawn in their row of the band.
      const x = numbersOf(trace.x);
      const row = -(BAND_PAD_PX + markerRowPx / 2);
      return { ...trace, visible, yaxis: 'y3', cliponaxis: false, x, y: derived(trace.x, `row ${row}`, () => x.map(() => row)) };
    }
    // A selected phase with profiles switched off keeps a full-colour legend entry (its Bragg row
    // is drawn) but plots no curve: same trace, no y values.
    if (trace.meta === 'phase-profile' && selected && !showPhaseProfiles) {
      const x = numbersOf(trace.x); // typed or encoded arrays come back as plain numbers
      return { ...trace, name, visible: true, hoverinfo: 'skip', x, y: derived(trace.x, 'nulls', () => x.map(() => null)) };
    }
    if (trace.meta === 'reflection' && enabled) {
      const y = rowY(rows.length);
      rows.push(trace.legendgroup);
      annotations.push({
        x: 0, xref: 'paper', xanchor: 'right', xshift: -10, y, yref: 'y3',
        text: name, showarrow: false, align: 'right', font: { size: shortPlot ? 11 : 12, color: trace.marker.color },
      });
      const x = numbersOf(trace.x);
      const customRows = Array.isArray(trace.customdata) && Array.isArray(trace.customdata[0]) ? trace.customdata : null;
      const hover = customRows?.length ? {
        text: derived(customRows, 'hkl-text', () => customRows.map(row => {
          const [h, k, l] = Array.isArray(row) ? row : [];
          return [h, k, l].every(v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))) ? hklPlotText(h, k, l) : '(? ? ?)';
        })),
        hovertemplate: `2θ %{x:.4f}°${customRows[0].length >= 5 ? '<br>d %{customdata[4]:.4f} Å' : ''}<br>hkl %{text}<br>Intensity: %{customdata[3]:.1f}<extra>${name}</extra>`,
      } : {};
      // `maxdisplayed` of all ticks: Plotly then draws those in the window only, never fewer.
      return { ...trace, ...hover, name, visible, yaxis: 'y3', x, y: derived(trace.x, `row ${y}`, () => x.map(() => y)), marker: { ...trace.marker, maxdisplayed: Math.max(x.length, 1) } };
    }
    const next = { ...trace, name, visible };
    // Curves report the cursor to the readout strip without Plotly's hover box; ticks and markers keep theirs.
    // A curve without a name (the base under a phase profile) is not reported at all.
    if ((!trace.meta || ['phase-profile', 'difference'].includes(trace.meta)) && trace.hoverinfo !== 'skip') {
      next.hoverinfo = name ? 'none' : 'skip';
      delete next.hovertemplate;
    }
    // A phase's legend entry stands for its Bragg row too: it says raw data only while its profile is drawn.
    if (rawFit && (trace.meta === 'phase-profile' ? showPhaseProfiles : !trace.meta && trace.name === 'Calculated')) {
      // Plotly drops the opacity of a filled curve and of the curve under its fill: a profile fades by its colours.
      const faint = trace.meta === 'phase-profile' ? hexRgba(trace.line?.color, RAW_FIT_OPACITY) : null;
      if (faint) {
        next.line = { ...trace.line, color: faint };
        if (trace.fill && trace.fill !== 'none') next.fillcolor = hexRgba(trace.line.color, RAW_FIT_OPACITY / 2);
      } else next.opacity = RAW_FIT_OPACITY;
      if (name) next.name = `${name}${RAW_FIT_SUFFIX}`;
    }
    if (rawFit && trace.meta === 'difference') next.name = `${name}${RAW_FIT_SUFFIX}`;
    if (scale === 'sqrt' && trace.yaxis !== 'y2' && !['reflection', 'difference', 'diagnostic'].includes(trace.meta)) {
      next.y = derived(trace.y, 'sqrt', () => numbers(trace.y).map(signedSqrt));
    }
    if (!trace.meta && trace.mode === 'markers') {
      // Observed: thousands of SVG dots redraw too slowly for zoom and pan, so a wide window gets a line.
      const xs = numbersOf(trace.x);
      const count = xView ? lowerIndex(xs, xView[1] + 1e-9) - lowerIndex(xs, xView[0] - 1e-9) : xs.length;
      if (count > OBSERVED_LINE_POINTS) Object.assign(next, { mode: 'lines', line: { color: trace.marker?.color, width: 1 } });
      // A narrow window: Plotly draws every marker of the trace unless `maxdisplayed` makes it keep those in view.
      else next.marker = { ...trace.marker, maxdisplayed: OBSERVED_LINE_POINTS };
    }
    const isBreakableLine = (
      (!trace.meta && ['Observed', 'Calculated', 'Background'].includes(trace.name || ''))
      || trace.meta === 'phase-profile'
      || trace.meta === 'difference'
    );
    if (isBreakableLine && next.mode === 'lines' && next.x && next.y) {
      const broken = derived(trace.x, `gap:${trace.meta || trace.name}:${scale}:${rawFit ? 1 : 0}`, () => {
        const xs = Array.isArray(next.x) ? next.x : numbersOf(next.x);
        const ys = Array.isArray(next.y) ? next.y : numbersOf(next.y);
        return breakLineGaps(xs, ys);
      });
      next.x = broken.x;
      next.y = broken.y;
      next.connectgaps = false;
    }
    const isDecimatableLine = (!trace.meta && ['Observed', 'Calculated', 'Background'].includes(trace.name || ''))
      || trace.meta === 'difference';
    if (isDecimatableLine && next.mode === 'lines' && Array.isArray(next.x) && next.x.length > DECIMATE_THRESHOLD_POINTS) {
      const dec = decimateMinMax(next.x, next.y, 1600, xView);
      if (dec.x.length < next.x.length) {
        next.x = dec.x;
        next.y = dec.y;
      }
    }
    return next;
  });
  // The intensity axis holds the data window only.
  let range;
  if (userY) range = [...userY];
  else if (scale === 'log') {
    const [lo, hi] = [Math.log10(smallestPositive), Math.log10(maximum)];
    const decades = Math.max(hi - lo, 0.1);
    range = [lo - 0.035 * decades, hi + 0.05 * decades];
  } else range = [minimum - unit * 0.035, maximum + unit * 0.05];
  const axisTitle = baseLayout.yaxis?.title;
  const yaxis = { ...baseLayout.yaxis, type: scale === 'log' ? 'log' : 'linear', range, autorange: false,
    // While the intensity axis follows the 2θ window, box zoom and pan act on 2θ only.
    fixedrange: Boolean(fitY && !userY), tickmode: 'array',
    title: { ...(axisTitle && typeof axisTitle === 'object' ? axisTitle : {}), text: intensityAxisTitle(plot.layout?.meta) },
  };
  // The 2θ title is drawn once, under the Obs − calc panel, and so are the 2θ tick labels when that
  // panel shares the 2θ axis (`xaxis2`): the pattern keeps its tick marks only.
  // An identification (reference sticks, no Obs - calc panel) does the same when its stick panel shares the
  // 2θ axis (`xaxis2` matching `x`); one without that panel keeps its 2θ axis as the server draws it.
  const identification = plot.data.some(trace => trace?.meta === 'reference-sticks');
  const sharedX = Boolean(baseLayout.xaxis2) && (!identification || baseLayout.xaxis2.matches === 'x');
  const xaxis = { ...baseLayout.xaxis, showticklabels: !sharedX, ...(identification && !sharedX ? {} : { title: { text: '' } }) };
  if (xView) Object.assign(xaxis, { range: [...xView], autorange: false });
  const layout = { ...baseLayout, annotations, yaxis, xaxis };
  // Bragg-row labels sit left of the band: widen the left margin so the longest is not clipped.
  const labelWidth = Math.max(0, ...annotations.map(item => 20 + rowLabelPx(item.text)));
  if (labelWidth > (Number(layout.margin?.l) || 0)) layout.margin = { ...(layout.margin || {}), l: Math.ceil(labelWidth) };
  if (title) layout.title = patternTitle(layout.title, title);
  if (layout.xaxis2 && xView) Object.assign(layout.xaxis2, { range: [...xView], autorange: false });
  // The residual intensity never zooms: a box there is a 2θ band. When zoomed in on a Rietveld
  // pattern with Auto-Y on, rescale the residual axis to the visible window while keeping 0 in view.
  if (layout.yaxis2) {
    // Obs − calc is in counts too: the tick format of the intensity axis (-1,000, not -1000).
    let nextY2 = { ...layout.yaxis2, fixedrange: true, ...(identification ? {} : { tickformat: INTENSITY_TICKFORMAT }) };
    // The residual panel's title says so too, on a second line (the panel is short at 768 px).
    const y2Title = typeof nextY2.title === 'string' ? { text: nextY2.title } : nextY2.title;
    if (rawFit && !identification && y2Title?.text) nextY2.title = { ...y2Title, text: `${y2Title.text}<br>${RAW_FIT_SUFFIX.trim()}` };
    if (!identification && fitY && xWindow) {
      const [xLo, xHi] = [Math.min(...xWindow), Math.max(...xWindow)];
      let lo = Infinity;
      let hi = -Infinity;
      data.forEach(trace => {
        if (trace.meta !== 'difference' || trace.visible === false || trace.visible === 'legendonly') return;
        const xs = numbersOf(trace.x);
        numbersOf(trace.y).forEach((value, i) => {
          if (!Number.isFinite(value) || xs[i] < xLo || xs[i] > xHi) return;
          if (value < lo) lo = value;
          if (value > hi) hi = value;
        });
      });
      if (Number.isFinite(lo) && Number.isFinite(hi)) {
        const span = Math.max(hi - lo, Math.max(Math.abs(lo), Math.abs(hi)) * 0.2);
        // A flat zero residual has no span: Plotly's own range then.
        if (span > 0) {
          const pad = span * 0.1;
          nextY2 = { ...nextY2, range: [Math.min(lo, 0) - pad, Math.max(hi, 0) + pad], autorange: false };
        }
      }
    }
    layout.yaxis2 = nextY2;
  }
  // Stick-strip names of identifications saved before they were subscripted on the server.
  if (identification && Array.isArray(layout.yaxis2?.ticktext)) {
    layout.yaxis2.ticktext = layout.yaxis2.ticktext.map(text => (String(text).includes('<sub>') ? text
      : String(text).replace(/(^|>)([^<]+)/g, (match, edge, words) => edge + words.replace(/(\d+(?:\.\d+)?)/g, '<sub>$1</sub>'))));
  }
  const narrow = Number.isFinite(plotWidth) && plotWidth > 0;
  // A legend the server already draws in rows above the plot stays there at any width: moving it
  // under the 2θ axis when the Add phase drawer narrows the plot put it out of sight.
  if (narrow && plotWidth < LEGEND_BELOW_WIDTH && layout.legend?.orientation !== 'h') {
    // Narrow plot (1366 px screen with the Add phase drawer open): a legend column would take a
    // third of the 2θ axis, so the legend goes in rows under the plot.
    // The bottom margin grows by the legend rows, and the legend sits at the bottom of the figure
    // (container coordinates), so it stays under the 2θ title and is never clipped.
    const margin = layout.margin || {};
    const rows = legendRowCount(data, plotWidth - (Number(margin.l) || 0) - 24);
    const bottom = Number.isFinite(Number(margin.b)) ? Number(margin.b) : 65;
    layout.margin = { ...margin, r: 24, b: bottom + LEGEND_GAP_PX + rows * LEGEND_ROW_PX };
    layout.legend = { ...(layout.legend || {}), orientation: 'h', xref: 'paper', x: 0, xanchor: 'left',
      yref: 'container', y: 0, yanchor: 'bottom', font: { ...(layout.legend?.font || {}), size: LEGEND_FONT_SIZE } };
  } else if (narrow && plotWidth < COMPACT_LEGEND_WIDTH) {
    // Plotly widens the right margin to the legend's own width when it needs more.
    layout.margin = { ...(layout.margin || {}), r: 24 };
    layout.legend = { ...(layout.legend || {}), font: { ...(layout.legend?.font || {}), size: LEGEND_FONT_SIZE }, itemwidth: 30 };
  }
  // A horizontal legend above the plot (`y >= 1` in paper coordinates) can be pushed into the top of
  // the axes frame by Plotly when `margin.t` is tight; pin it to the container top and reserve rows.
  if (layout.legend?.orientation === 'h' && Number(layout.legend?.y) >= 1 && layout.legend?.yref !== 'container') {
    const margin = layout.margin || {};
    const topRows = legendRowCount(data, (narrow ? plotWidth : 1000) - (Number(margin.l) || 80) - (Number(margin.r) || 24));
    layout.margin = { ...margin, t: Math.max(Number(margin.t) || 0, 14 + topRows * LEGEND_ROW_PX) };
    layout.legend = { ...layout.legend, yref: 'container', y: 1, yanchor: 'top' };
  }
  const wavelength = Number(plot.layout?.meta?.wavelength_angstrom);
  // Degrees per pixel of the 2θ axis, so label and tick gaps stay the same on screen at any zoom.
  const widthPx = Math.max((narrow ? plotWidth : 1000) - (Number(layout.margin?.l) || 80) - (Number(layout.margin?.r) || 24), 200);
  const degPerPx = xView ? (xView[1] - xView[0]) / widthPx : 0;
  // The d-axis top margin comes first: the band and the hkl room are measured in the final plot box.
  if (dAxis && wavelength > 0 && xView) {
    // A second 2θ axis on top of the main panel whose tick labels are d-spacings: the data
    // stay plotted against 2θ, so zoom and pan are unchanged.
    layout.xaxis3 = { ...dAxisTicks(xView, wavelength, D_TICK_PX * degPerPx), tickmode: 'array',
      overlaying: 'x', anchor: 'y', side: 'top', range: [...xView], autorange: false,
      showgrid: false, zeroline: false, showline: false, ticks: 'outside', ticklen: 4,
      tickcolor: baseLayout.xaxis?.tickcolor, tickfont: baseLayout.xaxis?.tickfont || PLOT_AXIS.tickfont,
      title: { text: 'd (Å)', standoff: 4, font: { size: 12 } } };
    layout.margin = { ...(layout.margin || {}), t: Math.max(Number(layout.margin?.t) || 0, 40) + 34 };
    // A legend row above the panel would sit on the d labels: pin it to the top of the figure.
    if (layout.legend?.yref !== 'container') layout.legend = { ...(layout.legend || {}), yref: 'container', y: 1, yanchor: 'top' };
    // Plotly draws an axis only when a trace uses it: an empty trace, last, so trace indices hold.
    data.push({ type: 'scatter', mode: 'lines', x: [...xView], y: [null, null], xaxis: 'x3', yaxis: 'y',
      hoverinfo: 'skip', showlegend: false, meta: 'd-axis' });
  }
  // On short plots with the legend above (not below), trim extra bottom whitespace below the 2θ title.
  if (shortPlot && !(layout.legend?.yref === 'container' && layout.legend?.y === 0)) {
    const curBottom = Number(layout.margin?.b);
    if (Number.isFinite(curBottom) && curBottom > SHORT_MARGIN_BOTTOM_PX) {
      layout.margin = { ...(layout.margin || {}), b: SHORT_MARGIN_BOTTOM_PX };
    }
  }
  // The band of the marker row and the Bragg rows: y axis 3, cut from the bottom of the main panel
  // (and from the room the server leaves under it), its range in pixels from its top.
  const margin = layout.margin || {};
  const areaPx = Math.max(figurePx - Number(margin.t ?? 100) - Number(margin.b ?? 80), 120);
  // On short Rietveld plots cap the Obs − calc residual panel so the main pattern keeps its height (F2).
  if (shortPlot && !identification && Array.isArray(layout.yaxis2?.domain)) {
    const [y2Lo, y2Hi] = layout.yaxis2.domain;
    const maxTop = y2Lo + SHORT_RESIDUAL_MAX_PX / areaPx;
    if (y2Hi > maxTop) layout.yaxis2 = { ...layout.yaxis2, domain: [y2Lo, maxTop] };
  }
  const below = Array.isArray(layout.yaxis2?.domain) ? Math.max(...layout.yaxis2.domain) : null;
  // Without 2θ tick labels of its own the pattern takes the room the server leaves for them.
  const serverDomain = baseLayout.yaxis?.domain || [0, 1];
  const mainDomain = sharedX && below !== null && serverDomain[0] > below
    ? [Math.min(below + PANEL_GAP_PX / areaPx, serverDomain[0]), serverDomain[1]] : serverDomain;
  if (mainDomain !== serverDomain) yaxis.domain = mainDomain;
  let panelPx = areaPx * (mainDomain[1] - mainDomain[0]);
  const bandPx = rows.length || markersShown ? 2 * BAND_PAD_PX + (markersShown ? markerRowPx : 0) + rows.length * braggRowPx : 0;
  if (bandPx) {
    const gapPx = below !== null && mainDomain[0] > below ? (mainDomain[0] - below) * areaPx : 0;
    const bottom = mainDomain[0] - Math.max(0, Math.min(bandPx, gapPx - (sharedX ? PANEL_GAP_PX : TICK_GAP_PX))) / areaPx;
    const top = Math.min(bottom + bandPx / areaPx, (bottom + mainDomain[1]) / 2); // at most half of it on a tiny plot
    yaxis.domain = [top, mainDomain[1]];
    panelPx = areaPx * (mainDomain[1] - top);
    layout.yaxis3 = { domain: [bottom, top], anchor: 'x', range: [-bandPx, 0], autorange: false, fixedrange: true,
      showline: true, mirror: true, linecolor: baseLayout.yaxis?.linecolor, linewidth: baseLayout.yaxis?.linewidth,
      showgrid: false, zeroline: false, showticklabels: false, ticks: '' };
    // The 2θ axis runs under the band, its mirror line rules the pattern off from the band. The frame
    // line above the pattern is a shape: a mirror over both panels would put tick marks into the pattern.
    Object.assign(xaxis, { anchor: 'y3', mirror: true });
    layout.shapes = [...(layout.shapes || []), { type: 'line', xref: 'paper', x0: 0, x1: 1, yref: 'y domain', y0: 1, y1: 1,
      line: { color: xaxis.linecolor, width: xaxis.linewidth || 1 }, layer: 'above' }];
  }
  if (sharedX && below !== null) {
    // Each panel's title is centred on its panel: on a short pattern the intensity title would run
    // into the Obs − calc title, so it is shortened then.
    const titlePx = text => AXIS_TITLE_CHAR_PX * Math.max(...String(text ?? '').split('<br>').map(line => legendText(line).length));
    const overrun = (text, px) => Math.max(0, (titlePx(text) - px) / 2);
    const residualPx = areaPx * (below - Math.min(...layout.yaxis2.domain));
    const y2Title = typeof layout.yaxis2.title === 'string' ? layout.yaxis2.title : layout.yaxis2.title?.text;
    if (overrun(yaxis.title.text, panelPx) + overrun(y2Title, residualPx) > areaPx * ((yaxis.domain || mainDomain)[0] - below)) {
      yaxis.title = { ...yaxis.title, text: plot.layout?.meta?.counts === false ? 'Intensity' : 'Counts' };
    }
    if (residualPx < SHORT_RESIDUAL_PX) {
      const titleObj = typeof layout.yaxis2.title === 'string' ? { text: layout.yaxis2.title } : layout.yaxis2.title;
      // Keep the Obs − calc title at 12 px (instead of Plotly's 14.4 px default) so it stays clear of the Bragg band above it.
      layout.yaxis2 = {
        ...layout.yaxis2,
        nticks: 3,
        ...(titleObj?.text ? { title: { ...titleObj, font: { ...(titleObj.font || {}), size: 12 } } } : {}),
      };
    }
  }
  if (hklLabels && xView) {
    const labels = hklAnnotations(plot, data, selection, xView, { scale, range, width: widthPx, height: panelPx, degPerPx, raise: !userY });
    range[1] = labels.top;
    annotations.push(...labels.annotations);
  }
  // Ticks cover the data window only, half a label clear of the band (its row names sit beside it),
  // in one format (25,000); the upper panel's negative intensities get none.
  const clear = bandPx ? (8 / panelPx) * (range[1] - range[0]) : 0;
  const ticks = scale === 'log' ? logTicks(range[0] + clear, range[1])
    : scale === 'sqrt' ? sqrtTicks(Math.max(minimum, range[0] + clear), range[1])
      : (values => ({ tickvals: values, ticktext: values.map(formatIntensityTick) }))(positiveTicks(range[0] + clear, range[1]));
  Object.assign(yaxis, ticks);
  let finalData = data;
  if (showPhaseProfiles) {
    const sharedBkg = data.find(trace => !trace.meta && trace.name === 'Background');
    if (sharedBkg) {
      const hasLegacyBase = new Set();
      data.forEach(trace => {
        if (trace.meta === 'phase-profile' && trace.showlegend === false && trace.fill !== 'tonexty' && trace.legendgroup) {
          hasLegacyBase.add(trace.legendgroup);
        }
      });
      const needsBase = data.some(trace => trace.meta === 'phase-profile' && trace.fill === 'tonexty'
        && trace.visible === true && !hasLegacyBase.has(trace.legendgroup));
      if (needsBase) {
        finalData = [];
        data.forEach(trace => {
          if (trace.meta === 'phase-profile' && trace.fill === 'tonexty'
            && trace.visible === true && !hasLegacyBase.has(trace.legendgroup)) {
            finalData.push({
              x: sharedBkg.x,
              y: sharedBkg.y,
              mode: 'lines',
              line: { color: trace.line?.color, width: 0 },
              fill: null,
              showlegend: false,
              hoverinfo: 'skip',
              legendgroup: trace.legendgroup,
              meta: 'phase-profile',
              visible: true,
            });
          }
          finalData.push(trace);
        });
      }
    }
  }
  return { data: finalData, layout, rows, fullXRange: fullX || null };
}

/** Top of the curves `{xs, ys}` between `x0` and `x1` (axis units), the lines between samples included. */
function curvesTop(curves, x0, x1) {
  let top = -Infinity;
  curves.forEach(({ xs, ys }) => {
    for (let i = lowerIndex(xs, x0); i < xs.length && xs[i] <= x1; i += 1) {
      if (Number.isFinite(ys[i]) && ys[i] > top) top = ys[i];
    }
    [x0, x1].forEach(edge => {
      const i = lowerIndex(xs, edge);
      if (i > 0 && i < xs.length && xs[i] > xs[i - 1] && Number.isFinite(ys[i - 1]) && Number.isFinite(ys[i])) {
        top = Math.max(top, ys[i - 1] + (ys[i] - ys[i - 1]) * ((edge - xs[i - 1]) / (xs[i] - xs[i - 1])));
      }
    });
  });
  return top;
}

/**
 * "(hkl)" labels of the view (rules in plotLabels.mjs): reflections of the shown phases whose own
 * phase makes the peak (an identification: whose stick is the tallest there), laid out on screen
 * strongest first, each phase's strongest peak before the rest, without overlap and inside the
 * frame. `width` × `height`: the main panel in pixels. With `raise` the top of the intensity axis
 * may rise for them, by at most HKL_ROOM_SHARE of the pattern's height, and by up to
 * HKL_STRONGEST_ROOM_SHARE for the label of the strongest (tallest) peak in view alone: it is laid
 * out first and no other label is added by that extra room. Returns `{annotations, top}`.
 */
function hklAnnotations(plot, data, selection, [lo, hi], { scale, range, width, height, degPerPx, raise }) {
  const axis = value => (scale === 'log' ? (value > 0 ? Math.log10(value) : NaN) : scale === 'sqrt' ? signedSqrt(value) : value);
  const reflections = [];
  const sticks = [];
  const parts = new Map(); // phase -> {base, profile}: the calculated intensity of each phase over the background
  plot.data.forEach((trace, index) => {
    if (trace.meta === 'phase-profile' && trace.legendgroup) {
      parts.set(trace.legendgroup, { ...parts.get(trace.legendgroup), [trace.showlegend === false ? 'base' : 'profile']: trace });
    }
    // Bragg ticks of a Rietveld fit, or the reference sticks of an identification (same hkl customdata).
    if (!['reflection', 'reference-sticks'].includes(trace.meta)) return;
    const rows = Array.isArray(trace.customdata) ? trace.customdata : [];
    const phase = trace.legendgroup || `trace:${index}`;
    const shown = isTraceSelected(trace, index, selection);
    const color = data[index]?.marker?.color || trace.marker?.color || data[index]?.line?.color;
    numbersOf(trace.x).forEach((x, i) => {
      const [h, k, l, value] = rows[i] || [];
      if (![h, k, l].every(number => Number.isFinite(Number(number)))) return;
      if (trace.meta === 'reference-sticks') sticks.push({ x, h, k, l, value, phase, shown, color });
      else if (shown) reflections.push({ x, h, k, l, intensity: value, phase, color });
    });
  });
  const curveOf = name => {
    const trace = plot.data.find(item => !item.meta && (item.name === name || (name === 'Observed' && /^Observed(?:\b|$)/.test(item.name || ''))));
    return trace ? { xs: numbersOf(trace.x), ys: numbersOf(trace.y) } : null;
  };
  const sharedBackground = curveOf('Background');
  const phases = new Map();
  parts.forEach(({ base, profile }, phase) => {
    if (!profile) return;
    const under = base ? numbersOf(base.y) : (sharedBackground ? sharedBackground.ys : []);
    phases.set(phase, { xs: numbersOf(profile.x), ys: numbersOf(profile.y).map((value, i) => (Number(value) || 0) - (Number(under[i]) || 0)) });
  });
  // Half a label's width and a pixel more: Plotly rounds where it draws the box, and a steep flank
  // (a log axis) rises many pixels within one.
  const halfBox = (HKL_LABEL_PX / 2 + 1) * degPerPx;
  // An identification's observed peak positions (its "Peaks" strip): its sticks are labelled on those only.
  const peaks = plot.data.filter(trace => trace.meta === 'observed-peaks').flatMap(trace => numbersOf(trace.x)).filter(Number.isFinite);
  const rawCandidates = reflections.length || !sticks.length ? ownedHklCandidates(reflections, phases, [lo, hi], HKL_APEX_DEG)
    : stickHklCandidates(sticks, [lo, hi], Math.max(HKL_APEX_DEG, halfBox), peaks);
  // Everything drawn in the main panel: a label never crosses a curve or a reference stick.
  const curves = data.filter(trace => trace.visible === true && !['y2', 'y3'].includes(trace.yaxis)
    && !['reflection', 'diagnostic', 'difference', 'd-axis', 'reference-legend'].includes(trace.meta))
    .map(trace => ({ xs: numbersOf(trace.x), ys: numbersOf(trace.y).map(value => (scale === 'log' ? (value > 0 ? Math.log10(value) : NaN) : value)),
      dots: trace.mode === 'markers', observed: !trace.meta && /^Observed(?:\b|$)/.test(trace.name || '') }));
  const gap = curves.some(curve => curve.dots) ? 5 : 3; // clear of Observed's dots too
  const observedCurve = !reflections.length && sticks.length ? curveOf('Observed') : null;
  // Identification sticks sit at search-match shifted positions; anchor each label on its observed peak apex
  // within ±0.15° (matching figures._peak_anchor) so deep zooms do not drop the label via HKL_MAX_LIFT_PX (RM2).
  const candidates = observedCurve
    ? rawCandidates.map(item => ({ ...item, x: peakAnchorX(observedCurve, item.x, 0.15) }))
    : rawCandidates;
  const calc = curveOf('Calculated');
  const background = calc ? null : sharedBackground;
  // A taller neighbour is told by the fit's curves: the scatter of the observed points is no neighbour.
  const fitted = curves.filter(curve => !curve.observed);
  const model = calc && fitted.length ? fitted : curves;
  const [bottom, top0] = range;
  const items = candidates.map(item => {
    const text = hklPlotText(item.h, item.k, item.l);
    // the phase's own peak as drawn: the calculated curve (an identification: background and stick) with and without it
    const total = !Number.isFinite(item.own) ? NaN
      : calc ? curveValueAt(calc, item.x) : (background ? curveValueAt(background, item.x) : 0) + item.own;
    return { ...item, text, px: hklLabelPx(text) + gap - 3,
      under: curvesTop(curves, item.x - halfBox, item.x + halfBox),
      rise: curvesTop(model, item.x - halfBox, item.x + halfBox) - curvesTop(model, item.x - degPerPx, item.x + degPerPx),
      drawn: Number.isFinite(total) ? axis(total) - axis(total - item.own) : Infinity,
      peak: Number.isFinite(total) ? total : -Infinity };
  }).filter(item => Number.isFinite(item.under) && Number.isFinite(item.rise)
    && !((item.drawn / (top0 - bottom)) * height < HKL_MIN_PEAK_PX));
  const strength = item => (Number.isFinite(item.own) ? item.own : Number(item.intensity) || 0);
  items.sort((a, b) => strength(b) - strength(a));
  const xPx = x => ((x - lo) / (hi - lo)) * width;
  const inFrame = items.filter(item => xPx(item.x) >= HKL_LABEL_PX / 2 && xPx(item.x) <= width - HKL_LABEL_PX / 2);
  // The strongest peak in view is the tallest drawn (without profiles: the strongest reflection); it goes first.
  const strongest = inFrame.reduce((best, item) => (item.peak > best.peak ? item : best), inFrame[0]);
  const rest = items.filter(item => item !== strongest);
  const seen = new Set(strongest ? [strongest.phase] : []);
  const firsts = rest.filter(item => !seen.has(item.phase) && seen.add(item.phase));
  const ordered = [...(strongest ? [strongest] : []), ...firsts, ...rest.filter(item => !firsts.includes(item))];
  // the room a label needs, with 2 px to spare (placeHklLabels keeps 1 px under the frame top)
  const need = list => topForLabels(list.map(item => ({ y: item.under, px: item.px + 2 })), [bottom, top0], height);
  // the top of the axis when the labels take `share` of the pattern's height
  const room = share => bottom + (top0 - bottom) / (1 - share);
  const place = (list, at) => placeHklLabels(list.map(item => ({ ...item, cx: xPx(item.x),
    base: ((at - item.under) / (at - bottom)) * height, lift: (item.rise / (at - bottom)) * height })), { width, height });
  let top = raise ? Math.max(top0, Math.min(room(HKL_ROOM_SHARE), need(inFrame))) : top0;
  let placed = place(ordered, top);
  const isStrongest = item => Boolean(item && strongest && item.phase === strongest.phase && item.x === strongest.x);
  if (raise && strongest && !isStrongest(placed[0])) {
    // The strongest peak keeps its label: the axis rises for it alone, and the other labels are
    // those kept without the extra room (no label is added by it).
    const higher = Math.min(room(HKL_STRONGEST_ROOM_SHARE), need([strongest]));
    const again = higher > top ? place([strongest, ...placed], higher) : [];
    if (isStrongest(again[0])) [placed, top] = [again, higher];
  }
  // Only the room the kept labels need (lowering the top only spreads them further apart).
  if (raise) top = Math.max(top0, Math.min(top, need(placed)));
  const annotations = placed.sort((a, b) => a.x - b.x).map(item => ({
    x: item.x, xref: 'x', y: item.under, yref: 'y', text: item.text, showarrow: false, textangle: -90,
    yanchor: 'bottom', yshift: gap, font: { family: 'Arial, Helvetica, sans-serif', size: HKL_FONT_PX, color: item.color },
  }));
  return { annotations, top };
}

/**
 * Intensity of the hovered `trace` at cursor `twoTheta` in display units (counts on Linear/Log/√I,
 * signed residual on Difference, NaN for lane traces on y2/y3 or outside the curve). Used by the
 * live cursor readout so 2θ and intensity always describe the same angle (RP3).
 */
export function readoutValue(trace, twoTheta, scale = 'linear') {
  if (!trace || !Number.isFinite(twoTheta)) return NaN;
  if (['reflection', 'diagnostic', 'reference-sticks', 'observed-peaks', 'reference-legend'].includes(trace.meta)) return NaN;
  if (['y2', 'y3'].includes(trace.yaxis) && trace.meta !== 'difference') return NaN;
  const xs = numbersOf(trace.x);
  const ys = numbersOf(trace.y);
  const n = Math.min(xs.length, ys.length);
  if (!n) return NaN;
  const i = lowerIndex(xs, twoTheta);
  if (i >= n || (i === 0 && xs[0] > twoTheta)) return NaN;
  let raw;
  if (xs[i] === twoTheta || i === 0) {
    raw = ys[i] == null ? NaN : Number(ys[i]);
  } else {
    const y0 = ys[i - 1] == null ? NaN : Number(ys[i - 1]);
    const y1 = ys[i] == null ? NaN : Number(ys[i]);
    if (!Number.isFinite(y0) || !Number.isFinite(y1)) return NaN;
    const t = (twoTheta - xs[i - 1]) / (xs[i] - xs[i - 1]);
    raw = y0 * (1 - t) + y1 * t;
  }
  if (!Number.isFinite(raw)) return NaN;
  if (scale === 'sqrt' && trace.meta !== 'difference') return Math.sign(raw) * raw * raw;
  return raw;
}

/**
 * Split a verdict reason naming unexplained peak angles (`31.93°`, `46.58°`) into plain-text and
 * numeric angle tokens so the banner can render each angle as a zoom button (F12). Returns `null`
 * for reasons that do not list unexplained peak positions.
 */
export function splitPeakAngles(text) {
  const source = String(text ?? '');
  if (!/unexplained peak/i.test(source)) return null;
  const parts = [];
  const pattern = /(\d+(?:\.\d+)?)°/g;
  let last = 0;
  let match;
  let found = false;
  while ((match = pattern.exec(source)) !== null) {
    const value = Number(match[1]);
    if (!Number.isFinite(value)) continue;
    if (match.index > last) parts.push({ text: source.slice(last, match.index), value: null });
    parts.push({ text: match[0], value });
    last = match.index + match[0].length;
    found = true;
  }
  if (!found) return null;
  if (last < source.length) parts.push({ text: source.slice(last), value: null });
  return parts;
}

/**
 * 2θ of the unexplained peaks the page counts (significant and minor; noise and instrument lines
 * left out) from a fit's `peak_diagnostics`, or `null` when the payload has no classification.
 * Carries a non-enumerable `classes` array (`'significant' | 'minor'`) for marker styling (F12).
 */
export function countedUnexplained(diagnostics) {
  const classified = diagnostics?.missing_classified;
  if (!Array.isArray(classified)) return null;
  const entries = classified
    .filter(item => ['significant', 'minor'].includes(item?.class) && Number.isFinite(Number(item.two_theta)))
    .map(item => ({ twoTheta: Number(item.two_theta), cls: item.class }));
  const positions = entries.map(entry => entry.twoTheta);
  Object.defineProperty(positions, 'classes', { value: entries.map(entry => entry.cls), enumerable: false });
  return positions;
}

/** The "Unexplained peaks" markers reduced to `positions` (2θ, ±0.02°); `null` keeps them all.
 * When `positions` carries `.classes` (from `countedUnexplained`), significant peaks draw a filled
 * marker (53) and minor peaks an open marker (153) with matching hover labels (F12). */
export function keepUnexplained(data, positions) {
  if (!Array.isArray(positions)) return data;
  const classes = Array.isArray(positions.classes) && positions.classes.length === positions.length ? positions.classes : null;
  return (data || []).map(trace => {
    if (trace?.name !== 'Unexplained peaks') return trace;
    const xs = numbers(trace.x);
    const matched = xs.map(x => {
      let best = -1;
      let bestDist = 0.02 + 1e-12;
      for (let j = 0; j < positions.length; j += 1) {
        const d = Math.abs(positions[j] - x);
        if (d <= bestDist) { bestDist = d; best = j; }
      }
      return best;
    });
    const keep = matched.map(idx => idx >= 0);
    const pick = values => (Array.isArray(values) ? values.filter((_, i) => keep[i]) : values);
    // none left: one empty point keeps the legend entry toggleable, as the server does
    if (!keep.some(Boolean)) return { ...trace, x: [null], y: [null], text: [''] };
    const next = { ...trace, x: xs.filter((_, i) => keep[i]), y: pick(numbers(trace.y)), text: pick(trace.text) };
    if (classes) {
      const keptClasses = matched.filter(idx => idx >= 0).map(idx => classes[idx]);
      const color = trace.marker?.color || '#cf1322';
      next.marker = {
        ...trace.marker,
        color,
        opacity: 0.8,
        symbol: keptClasses.map(cls => (cls === 'significant' ? 53 : 153)),
        line: { color, width: 1.5 },
      };
      next.text = keptClasses.map(cls => (cls === 'significant' ? 'Significant unexplained peak' : 'Minor unexplained peak'));
      next.hovertemplate = '2θ %{x:.4f}°<br>%{text}<extra>Unexplained peak</extra>';
    }
    return next;
  });
}
