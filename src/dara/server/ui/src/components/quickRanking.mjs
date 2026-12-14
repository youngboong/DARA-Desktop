// Pure helpers of the quick ranking workspace (search-match). No React, no fetch: tested with node.
import { seedAnchors } from './backgroundAnchors.mjs';

export const MAX_REFINE = 12; // Known-phase refinement takes at most 12 phases
/**
 * Stick colour of a selected phase, in selection order: the Okabe-Ito colour-blind-safe set,
 * deepened to read as 1.5 px sticks on white; the swatches and the table use the same colour.
 */
export const PHASE_COLORS = ['#0b6fae', '#d07a00', '#079473', '#b85d95', '#3a9fd6', '#c4511a', '#77712a', '#5a4f99'];
const MEASURED_COLOR = '#1c1f1d'; // --dara-text: the observed pattern as a thin dark line
const BACKGROUND_COLOR = '#c99a2e'; // --dara-shell-mark
const UNEXPLAINED_COLOR = '#874d00'; // --dara-review: a peak that needs a look
const CHOSEN_COLOR = '#3f6c8f'; // --dara-accent: the peak whose candidates are shown
// A candidate in the residual's next matches is worth adding when it explains at least this share of
// the net pattern with at least 2 lines: the greedy suggestion's own stop rule (quick_rank.STOP_GAIN).
export const NEXT_MIN_GAIN = 0.03;

// Tones of the flags: the suggestion's picks in the data blue, weak picks in the review colour, the rest quiet.
const FLAG_TONES = { picked: 'accent', weak: 'review' };

/** Table key of a ranking row: its source id (unique per row). */
export const rowKey = row => row.source;

/** `{label, color}` tags for a row's flags (variant tags keep their text). */
export function flagTags(flags) {
  return (flags || []).map(flag => ({
    label: flag,
    color: FLAG_TONES[flag] || 'default',
  }));
}

/** "34 %" from a 0..1 fraction; an em dash for a missing value. */
export function percent(value, digits = 0) {
  return Number.isFinite(value) ? `${(value * 100).toFixed(digits)} %` : '—';
}

/** Signed lattice change in percent of a lattice scale ("+0.4 %"). */
export function latticePercent(scale) {
  if (!Number.isFinite(scale)) return '—';
  const value = (scale - 1) * 100;
  const text = Math.abs(value) < 0.05 ? '0.0' : value.toFixed(1);
  return `${value > 0.049 ? '+' : ''}${text} %`;
}

/** Human label and link of a source id ("cod:1000041" / "mp:mp-19770"). */
export function sourceInfo(source) {
  const [kind, id] = String(source || '').split(/:(.*)/s);
  if (kind === 'cod') return { label: `COD ${id}`, url: `https://www.crystallography.net/cod/${id}.html` };
  if (kind === 'mp') return { label: `MP ${id}`, url: `https://next-gen.materialsproject.org/materials/${id}` };
  return { label: String(source || ''), url: null };
}

/** Table rows of a quick ranking response with display strings. */
export function rankingRows(response) {
  return (response?.ranking || []).map(row => ({
    ...row,
    key: rowKey(row),
    scoreText: percent(row.score),
    explainedText: percent(row.explained),
    peaksText: `${row.matched}/${row.expected}`,
    latticeText: latticePercent(row.lattice_scale),
    spacegroupText: row.spacegroup_symbol ? `${row.spacegroup_symbol} (${row.spacegroup})` : (row.spacegroup ?? '—'),
    // a Materials Project structure standing in for a COD entry that could not be used
    tags: [...flagTags(row.flags), ...(row.stand_in_for
      ? [{ label: `instead of ${sourceInfo(row.stand_in_for).label}`, color: 'default' }] : [])],
    sourceLabel: sourceInfo(row.source).label,
  }));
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

/**
 * Plotly traces: the net pattern, vertical sticks of each selected row in its colour, and the
 * focused row (the preview) drawn dotted in the colour it takes when added, bolder when it is selected.
 * `options.base` ({two_theta, net}, the background curve) lifts the sticks onto it and leaves the
 * pattern out (the measured pattern with its background is drawn by the caller).
 * `options.shifts` ({[source]: deltaFrac}) applies a display-only Bragg shift to matching rows.
 */
export function overlayTraces(response, selectedKeys, colors = assignColors({}, selectedKeys), focusedKey = null, options = {}) {
  const traces = [];
  const profile = response?.profile;
  const base = options.base ? at => curveAt(options.base, at) : undefined;
  if (profile?.two_theta?.length && !base) {
    traces.push({
      type: 'scatter', mode: 'lines', name: 'Measured (background removed)', x: profile.two_theta, y: profile.net,
      line: { color: MEASURED_COLOR, width: 1 }, hoverinfo: 'x+y',
    });
  }
  const chosen = new Set(selectedKeys || []);
  (response?.ranking || []).forEach(row => {
    const key = rowKey(row);
    const selected = chosen.has(key);
    if (!selected && key !== focusedKey) return;
    const deltaFrac = options.shifts?.[key] || 0;
    let rowSticks = row.sticks;
    if (deltaFrac && rowSticks?.length) {
      const shifted = shiftSticks(rowSticks.map(pair => pair[0]), deltaFrac);
      rowSticks = rowSticks.map((pair, i) => [shifted[i], pair[1]]).filter(([tt]) => Number.isFinite(tt));
    }
    traces.push({
      type: 'scatter', mode: 'lines', name: `${row.formula} (${sourceInfo(row.source).label})`, ...stickXY(rowSticks, base),
      connectgaps: false, hoverinfo: 'name',
      line: selected
        ? { color: colors[key] || PHASE_COLORS[0], width: key === focusedKey ? 2.5 : 1.5 }
        : { color: nextColor(colors), width: 1.5, dash: 'dot' },
    });
  });
  return traces;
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
    sourceLabel: sourceInfo(row.source).label,
  }));
}

/** Tooltip of the pool line: the candidates per database ("COD 50, MP 4"), or null. */
export function poolSources(response) {
  const sources = Object.entries(response?.pool?.sources || {}).map(([kind, n]) => `${kind.toUpperCase()} ${n}`).join(', ');
  return sources || null;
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

/** Candidate table keys: Up/Down move the focused row, Space toggles its selection. */
export function rowKeyAction(key) {
  return { ArrowDown: 'next', ArrowUp: 'previous', ' ': 'toggle' }[key] || null;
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
  const { key, inRanking, lineText, line, scoreText, explainedText, peaksText, latticeText, spacegroupText, tags, sourceLabel, ...raw } = row;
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
 * never on a neighbour's flank); the `selected` peak (its 2θ) uses the interactive colour and a
 * slightly larger triangle. `meta: 'unexplained'` identifies them on click.
 */
export function unexplainedMarkers(peaks, profile = null, selected = null) {
  const x = (peaks || []).map(peak => peak[0]).filter(Number.isFinite);
  const highest = Math.max(0, ...(profile?.net || []).filter(Number.isFinite));
  const pad = 0.05 * highest;
  const top = at => Math.max(0, curveAt(profile, at)) + pad;
  const isSelected = at => Number.isFinite(selected) && Math.abs(at - selected) < 1e-6;
  return {
    type: 'scatter', mode: 'markers', name: 'Unexplained peaks', meta: 'unexplained', x, y: x.map(top), cliponaxis: false,
    marker: {
      symbol: 'triangle-down', size: x.map(at => (isSelected(at) ? 10 : 9)),
      color: x.map(at => (isSelected(at) ? CHOSEN_COLOR : UNEXPLAINED_COLOR)), line: { width: 0 },
    },
    hovertemplate: 'Unexplained peak %{x:.2f}° 2θ<br>Click for candidates<extra></extra>',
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
    { type: 'scatter', mode: 'lines', name: 'Measured', x, y: view.observed, line: { color: MEASURED_COLOR, width: 1 }, hoverinfo: 'x+y' },
    { type: 'scatter', mode: 'lines', name: 'Background', meta: 'bg-curve', x, y: view.intensity, line: { color: BACKGROUND_COLOR, width: 2 }, hoverinfo: 'x+y' },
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

/** Label of the one Background control: the method in use ("Background: automatic", "…: granularity 20", "…: 9 points"). */
export function backgroundLabel(settings) {
  const n = settings?.anchors?.length || 0;
  if (n) return `Background: ${n} points`;
  const s = backgroundSettings(settings);
  if (settings?.method === 'sonneveld_visser' && (s.granularity !== 20 || s.bending_factor !== 0)) {
    return `Background: granularity ${s.granularity}, bending ${s.bending_factor}`;
  }
  return 'Background: automatic';
}

/** Ranking settings with the base points `anchors` (none: back to the automatic curve of `settings`). */
export const withPoints = (settings, anchors) => ({ ...backgroundSettings(settings), ...(anchors?.length ? { anchors } : {}) });

const json = (value, fallback) => { try { return JSON.parse(value); } catch (_) { return fallback; } };
const number = value => (value === null || value === undefined || value === '' ? undefined : Number(value));

/**
 * JSON body of `POST /task/{id}/quick-ranking` (a stored pattern) from the multipart ranking request
 * the setup builds (`entries` of its FormData): the same options, typed.
 */
export function taskRankingBody(entries) {
  const form = Object.fromEntries(entries || []);
  const body = {
    include_theoretical: form.include_theoretical === 'true',
    library_cif_ids: json(form.library_cif_ids, []),
    elements: json(form.elements, []),
    must_elements: form.must_elements ? json(form.must_elements, undefined) : undefined,
    precursor_formulas: json(form.precursor_formulas, []),
    wavelength: form.wavelength === undefined ? undefined : String(form.wavelength),
    two_theta_min: number(form.two_theta_min),
    two_theta_max: number(form.two_theta_max),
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
