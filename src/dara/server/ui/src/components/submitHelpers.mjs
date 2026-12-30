import { detailMessage as plainDetail } from './dataQuality.mjs';

/**
 * Text of a server error `detail`. FastAPI's validation list ([{loc: ['body', 'field'], msg}, ...])
 * reads "field: message; ..."; a detail of no known shape gives `fallback`, never JSON.
 */
export function detailMessage(detail, fallback = '') {
  if (!Array.isArray(detail)) return plainDetail(detail, fallback);
  const lines = detail.filter(item => typeof item?.msg === 'string').map(item => {
    const field = Array.isArray(item.loc) ? item.loc.slice(1).join('.') : ''; // loc[0] is the request part ("body")
    return field ? `${field}: ${item.msg}` : item.msg;
  });
  return lines.length ? lines.join('; ') : fallback;
}

/**
 * Run UI follow-up work after the server has confirmed a change (e.g. a submission).
 *
 * The server-side change is already done, so an exception in a follow-up step (form reset, state
 * updates, notifications) must never be reported to the user as a failure of the operation itself.
 * Every step runs even when an earlier one throws; failures are logged and returned.
 */
export function runAfterSuccess(steps, log = console.error) {
  const errors = [];
  for (const step of steps) {
    try {
      step();
    } catch (error) {
      errors.push(error);
      try { log('Post-success UI step failed (the operation itself succeeded):', error); } catch (_) { /* ignore */ }
    }
  }
  return errors;
}

// --- settings carried over from the last submission (per browser) ---------------------------
export const SUBMIT_DEFAULTS_KEY = 'dara.submitDefaults.v1';

/** Submit-form fields that stay the same between runs. Sample-specific inputs (pattern, elements,
 * precursors, 2θ range, excluded intervals, CIFs) are not carried over. */
export const REMEMBERED_FIELDS = [
  'user', 'analysis_mode', 'temperature', 'atmosphere', 'use_cod', 'use_mp', 'mp_e_hull_cutoff',
  'max_mp_structures', 'candidate_prefilter', 'screening_timeout_s', 'max_analysis_minutes',
  'instrument_profile', 'synchrotron', 'wavelength_lab', 'wavelength_sync_a',
];

export function pickRemembered(values, controls = null) {
  const fields = {};
  for (const key of REMEMBERED_FIELDS) {
    if (values && values[key] !== undefined) fields[key] = values[key];
  }
  return { fields, controls: controls && typeof controls === 'object' ? controls : null };
}

/** Saved settings, or ``null`` when there are none or storage is unavailable or corrupt. */
export function readRemembered(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(SUBMIT_DEFAULTS_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object' || !parsed.fields || typeof parsed.fields !== 'object') return null;
    return pickRemembered(parsed.fields, parsed.controls);
  } catch (_) {
    return null;
  }
}

export function writeRemembered(storage, values, controls = null) {
  try {
    storage?.setItem(SUBMIT_DEFAULTS_KEY, JSON.stringify(pickRemembered(values, controls)));
    return true;
  } catch (_) {
    return false;
  }
}

export function forgetRemembered(storage) {
  try { storage?.removeItem(SUBMIT_DEFAULTS_KEY); } catch (_) { /* storage unavailable */ }
}

// --- advanced submit options ----------------------------------------------------------------
/** Defaults of the options shown in the collapsible "Advanced" card of the submit form. */
export const ADVANCED_DEFAULTS = {
  use_cod: true, use_mp: true, mp_e_hull_cutoff: 0.05, max_mp_structures: 100,
  candidate_prefilter: true, screening_timeout_s: 300, max_analysis_minutes: null,
};

// The three switches are on by default: changed means off, and the label says so.
const ADVANCED_LABELS = {
  use_cod: 'COD off', use_mp: 'MP off', mp_e_hull_cutoff: 'E-hull cutoff', max_mp_structures: 'MP limit',
  candidate_prefilter: 'pre-filter off', screening_timeout_s: 'screening limit', max_analysis_minutes: 'time limit',
};

const sameControls = (a, b) => Object.keys({ ...a, ...b }).every(key => a?.[key] === b?.[key]);

/** Labels of the advanced options that differ from their defaults. Fields not yet in the form
 * (``undefined``) and a number left blank (``null``: the run takes the default) count as default. */
export function advancedChanges(values, controls = null, defaultControls = null) {
  const v = values || {};
  const changed = [];
  for (const [key, fallback] of Object.entries(ADVANCED_DEFAULTS)) {
    const value = v[key];
    if (value === undefined) continue;
    if ((value ?? fallback) !== fallback) changed.push(ADVANCED_LABELS[key]);
  }
  if (controls && defaultControls && !sameControls(controls, defaultControls)) changed.push('refinement controls');
  if (Array.isArray(v.library_cif_ids) && v.library_cif_ids.length) changed.push('library CIFs');
  if (Array.isArray(v.additional_phases) && v.additional_phases.length) changed.push('additional CIFs');
  if (v.reuse_additional_cifs === false) changed.push('saved CIFs not reused');
  return changed;
}

// --- element entry --------------------------------------------------------------------------
export const ELEMENT_SYMBOLS = ('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se '
  + 'Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W '
  + 'Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh '
  + 'Fl Mc Lv Ts Og').split(' ');
const SYMBOLS = new Set(ELEMENT_SYMBOLS);

/** Symbol of one typed entry: as typed, or case-normalised when that is the only reading ("fe" → Fe, "ZN" → Zn;
 * "CO" stays unresolved: Co, or C and O). */
function symbolOf(raw) {
  if (SYMBOLS.has(raw)) return raw;
  if (!/^[A-Za-z]{1,2}$/.test(raw)) return null;
  const symbol = raw[0].toUpperCase() + raw.slice(1).toLowerCase();
  if (!SYMBOLS.has(symbol)) return null;
  if (raw.length === 2 && raw === raw.toUpperCase() && SYMBOLS.has(raw[0]) && SYMBOLS.has(raw[1])) return null;
  return symbol;
}

/**
 * An Elements entry ("Ti zn,O Xx"): `symbols` (distinct, typed order), `invalid` entries, `error` (a field message
 * naming them, or null) and the normalised `text` ("Ti, Zn, O, Xx"; invalid entries stay visible).
 */
export function checkElements(value) {
  const symbols = [];
  const invalid = [];
  for (const raw of String(value || '').split(/[\s,;]+/).filter(Boolean)) {
    const symbol = symbolOf(raw);
    const list = symbol ? symbols : invalid;
    if (!list.includes(symbol || raw)) list.push(symbol || raw);
  }
  const unresolved = invalid.filter(raw => /^[A-Z]{2}$/.test(raw) && symbolOf(raw[0] + raw[1].toLowerCase()));
  const error = invalid.length
    ? `Not ${invalid.length === 1 ? 'an element symbol' : 'element symbols'}: ${invalid.join(', ')}${
      unresolved.length ? ` (${unresolved.map(raw => `${raw[0]}${raw[1].toLowerCase()}, or ${raw[0]} and ${raw[1]}`).join('; ')}?)` : ''}`
    : null;
  return { symbols, invalid, error, text: [...symbols, ...invalid].join(', ') };
}

// --- recent element sets (per browser) ------------------------------------------------------
export const RECENT_ELEMENTS_KEY = 'dara.recentElements.v1';
const MAX_RECENT = 5;
export const setKey = symbols => [...symbols].sort().join(',');

/** The last element sets used in this browser, most recent first ([] when unavailable or corrupt). */
export function readRecentElements(storage) {
  try {
    const list = JSON.parse(storage?.getItem(RECENT_ELEMENTS_KEY) || '[]');
    return Array.isArray(list)
      ? list.filter(item => Array.isArray(item) && item.length && item.every(symbol => SYMBOLS.has(symbol))).slice(0, MAX_RECENT)
      : [];
  } catch (_) {
    return [];
  }
}

/** Puts `symbols` first among the recent sets (an equal set moves up); returns the new list. */
export function rememberElements(storage, symbols) {
  const current = readRecentElements(storage);
  if (!symbols?.length || !symbols.every(symbol => SYMBOLS.has(symbol))) return current;
  const list = [[...symbols], ...current.filter(item => setKey(item) !== setKey(symbols))].slice(0, MAX_RECENT);
  try { storage?.setItem(RECENT_ELEMENTS_KEY, JSON.stringify(list)); } catch (_) { /* storage unavailable */ }
  return list;
}

// --- pattern preview ------------------------------------------------------------------------
/**
 * SVG geometry of a small pattern preview in a `width` × `height` box: the line `d` and the shaded
 * 2θ intervals (outside `start`–`end`, and `excluded` [[a, b], ...]) as `{x, width}`. Null for fewer than 2 points.
 */
export function previewShape(points, { width = 600, height = 80, start = null, end = null, excluded = [] } = {}) {
  const xs = points?.two_theta || [];
  const ys = points?.intensity || [];
  const pairs = xs.map((x, i) => [x, ys[i]]).filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  if (pairs.length < 2) return null;
  const lo = pairs[0][0];
  const hi = pairs[pairs.length - 1][0];
  const top = Math.max(...pairs.map(([, y]) => y));
  const bottom = Math.min(...pairs.map(([, y]) => y));
  const sx = x => ((x - lo) / (hi - lo || 1)) * width;
  const sy = y => height - 1 - ((y - bottom) / (top - bottom || 1)) * (height - 2);
  const d = pairs.map(([x, y], i) => `${i ? 'L' : 'M'}${sx(x).toFixed(1)} ${sy(y).toFixed(1)}`).join('');
  const intervals = [
    ...(Number.isFinite(start) && start > lo ? [[lo, start]] : []),
    ...(Number.isFinite(end) && end < hi ? [[end, hi]] : []),
    ...(excluded || []).filter(item => Number.isFinite(item?.[0]) && Number.isFinite(item?.[1])),
  ];
  const shades = intervals
    .map(([a, b]) => [Math.max(lo, Math.min(a, b)), Math.min(hi, Math.max(a, b))])
    .filter(([a, b]) => b > a)
    .map(([a, b]) => ({ x: sx(a), width: sx(b) - sx(a) }));
  return { d, shades, lo, hi, ticks: previewTicks(lo, hi) };
}

/**
 * 2θ tick labels between the end values of the preview: a round step (1, 2, 5, 10 or 20°) giving
 * at most 8 ticks, each `{value, at}` (`at`: 0..1 across the box), none within 12 % of an end label
 * (the start label "2θ 10.0°" is about a tenth of the box wide at 1200 px).
 */
export function previewTicks(lo, hi) {
  const span = hi - lo;
  if (!(span > 0)) return [];
  const step = [1, 2, 5, 10, 20].find(value => span / value <= 8) || 50;
  const ticks = [];
  for (let value = Math.ceil(lo / step) * step; value < hi; value += step) {
    const at = (value - lo) / span;
    if (at >= 0.12 && at <= 0.88) ticks.push({ value, at });
  }
  return ticks;
}

/** `run(task)` runs `task()` (returning a promise) with at most `n` tasks at a time; resolves with its result. */
export function limiter(n) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= n || !queue.length) return;
    active += 1;
    const [task, resolve, reject] = queue.shift();
    Promise.resolve().then(task).then(resolve, reject).finally(() => { active -= 1; next(); });
  };
  return task => new Promise((resolve, reject) => { queue.push([task, resolve, reject]); next(); });
}

/**
 * Default name of a batch of files (a series): the common start of the file names without the
 * extension and trailing separators ("V2O5-2ZnO" of V2O5-2ZnO_300C.xrdml, V2O5-2ZnO_400C.xrdml),
 * else "Batch of N files".
 */
export function batchName(names) {
  const stems = (names || []).map(name => String(name).replace(/\.[^.]*$/, ''));
  if (!stems.length) return '';
  let common = stems[0];
  stems.forEach(stem => { while (!stem.startsWith(common)) common = common.slice(0, -1); });
  // A start that ends inside a word or number ("V2O5_0p" of V2O5_0p30…, V2O5_0p40…) goes back to the separator before it.
  if (stems.some(stem => stem.length > common.length && !/[\s_\-.,;+]/.test(stem[common.length]))) common = common.replace(/[^\s_\-.,;+]*$/, '');
  common = common.replace(/[\s_\-.,;+]+$/, '');
  return common.length >= 3 ? common : `Batch of ${stems.length} files`;
}

/** Why a file could not be read, without what its alert already says: the server's "Could not read pattern: <name>: " goes. */
export function readFailure(error, filename) {
  const reason = String(error || '').replace(/^Could not read pattern:\s*/, '');
  const trimmed = filename && reason.startsWith(`${filename}: `) ? reason.slice(String(filename).length + 2) : reason;
  return trimmed ? trimmed[0].toUpperCase() + trimmed.slice(1) : trimmed;
}

/**
 * Row of a file in "Identify all": `{text, tone}` from its state (`queued`, `sending`, `running`
 * {taskId}, `done` {taskId, phases}, `failed` {error}, `skipped`: not sent after "Don't identify");
 * tone `ok` / `fail` / undefined.
 */
export function batchRowView(entry) {
  if (!entry || entry.state === 'queued') return { text: 'Queued' };
  if (entry.state === 'skipped') return { text: 'Not identified' };
  if (entry.state === 'sending') return { text: 'Uploading' };
  if (entry.state === 'running') return { text: 'Searching' };
  if (entry.state === 'done') {
    const phases = entry.phases || [];
    return { text: phases.length ? phases.join(' + ') : 'No phase', tone: 'ok' };
  }
  return { text: entry.error || 'Failed', tone: 'fail' };
}

/**
 * Whether every file of `keys` is kept by the "Identify all" `batch` (each was saved as a task:
 * `rows[key].taskId`), so leaving the page loses none of them; the tasks run on the server. False
 * without a batch, or when a file was not sent (yet, or its upload failed, or it was added afterwards).
 */
export function batchKept(batch, keys) {
  return Boolean(batch && keys?.length && keys.every(key => batch.rows?.[key]?.taskId != null));
}

/**
 * What leaving the Submit page would lose. `unload`: a reload or a closed tab asks first (with the
 * browser's own text). `inApp`: the text of the app's "Leave this page?", or null to leave at once.
 * A submission on its way (`submitting`) goes on when the page is left inside the app (the request
 * is not tied to the page), but a reload stops it. "Identify all" and "Verify selected" send file by
 * file from this page (`batch` rows still queued or sending, `verifying`): leaving skips the rest.
 */
export function submitLeave({ loaded = false, ranking = false, files = false, submitting = false, batch = null, verifying = false } = {}) {
  const sending = verifying || Boolean(batch?.running && Object.values(batch.rows || {}).some(row => ['queued', 'sending'].includes(row?.state)));
  if (sending) return { unload: true, inApp: 'Files not sent yet are skipped.' };
  if (submitting) return { unload: true, inApp: null };
  if (!loaded && !ranking) return { unload: false, inApp: null };
  return { unload: true, inApp: `The loaded ${files ? 'files' : 'pattern'}${ranking ? ', the settings and the search-match ranking are' : ' and the settings are'} not kept.` };
}

/**
 * Several files in a mode that searches the element system (`searchMode`): whether each file runs
 * with the chemistry of its own name (`perFile`: switched on, or nothing entered under Chemistry,
 * since then no file may borrow another's), and the inspected `rows` that then have none
 * (`missing`: their file names; they need entered elements).
 */
export function fileChemistryPlan({ searchMode, chosen, entered, rows = [] }) {
  const perFile = Boolean(searchMode && (chosen || !entered));
  const missing = perFile && !entered ? rows.filter(row => !row.pending && !row.elements?.length).map(row => row.filename) : [];
  return { perFile, missing };
}

/** A random lower-case hexadecimal id of `length` digits (a batch's series id). */
export function hexId(length = 12, random = Math.random) {
  return Array.from({ length }, () => Math.floor(random() * 16).toString(16)).join('');
}

/**
 * Newest calibration of `profile`: among the registered profiles (`details`, id -> metadata) calibrated
 * from the same base profile (followed back through recalibrations) whose quality checks passed, the most
 * recent one; `profile` when there is none. A standard measured later describes the instrument as it is now;
 * a calibration that failed its checks (or predates them) is only used when the analyst picks it.
 */
export function newestCalibration(profile, details = {}) {
  const base = id => {
    const seen = new Set();
    while (details[id]?.calibration?.source_profile && !seen.has(id)) {
      seen.add(id);
      id = details[id].calibration.source_profile;
    }
    return id;
  };
  const root = base(profile);
  let newest = null;
  for (const [id, item] of Object.entries(details)) {
    if (item?.calibration?.passed !== true || base(id) !== root) continue;
    if (newest === null || String(item.created_at || '') > String(details[newest].created_at || '')) newest = id;
  }
  return newest ?? profile;
}

// Required elements of the search-match. Every entered element is required unless the analyst marked
// it optional; the server may drop the filter (fallback) until the analyst insists on it (`strict`).

/** Symbols written in one formula entry, in order ("La(OH)3" → La, O, H); an amount after ":" ("TiO2:0.2g") is not part of it. */
export const formulaSymbols = formula => String(formula || '').replace(/:[^:]*$/, '').match(/[A-Z][a-z]?/g) || [];

/** Distinct elements of a formula list ("Cr2O3, MnO" → Cr, O, Mn), as the server derives them when no element
 * is entered; [] when a symbol is not in the element table (the server reads such formulas itself: D counts as H). */
export function formulaElements(formulas) {
  const found = [...new Set(String(formulas || '').split(',').flatMap(formulaSymbols))];
  return found.every(symbol => SYMBOLS.has(symbol)) ? found : [];
}

/**
 * The first entry of a formula list with a symbol that is not an element, in the words of the server's
 * refusal ("MmO: Mm is not an element."), or null. Read as the server reads an entry: without the
 * coefficient ("2 TiO2") and the amount ("TiO2:0.2g"); D and T are hydrogen isotopes there.
 */
export function formulaError(formulas) {
  for (const entry of String(formulas || '').split(',')) {
    const formula = entry.replace(/:[^:]*$/, '').replace(/^\s*(\d+(?:\.\d+)?|\.\d+)\s*\*?\s*(?=[A-Z(\[])/, '').trim();
    const unknown = (formula.match(/[A-Z][a-z]*/g) || []).find(symbol => !SYMBOLS.has(symbol) && symbol !== 'D' && symbol !== 'T');
    if (unknown) return `${formula}: ${unknown} is not an element.`;
    const stray = formula.match(/(?:^|[^A-Za-z])([a-z]+)/);
    if (stray) return `${formula}: ${stray[1]} is not an element.`;
  }
  return null;
}

/** `required` without elements no longer in `symbols`; returns the same array when unchanged. */
export function keptRequired(required = [], symbols = []) {
  const kept = required.filter(symbol => symbols.includes(symbol));
  return kept.length === required.length ? required : kept;
}

/** State after a periodic-table change `{allowed, required}`: the field's elements and those marked required. */
export function pickerChemistry({ allowed = [], required = [] }) {
  return { elements: [...allowed], required: required.filter(symbol => allowed.includes(symbol)) };
}

/**
 * Required-element state of a cloned task's `settings`. Restores any explicit `must_elements` saved on
 * an identification task; every other task starts with no required elements.
 */
export function clonedChemistry(settings) {
  if (settings?.analysis_mode !== 'identification') return { required: [] };
  const elements = Array.isArray(settings.elements) ? settings.elements : [];
  const must = Array.isArray(settings.must_elements) ? settings.must_elements : [];
  return { required: must.filter(symbol => elements.includes(symbol)) };
}

/**
 * `must_elements` and `must_auto` of a search-match request: only the elements the analyst explicitly
 * marked required (default none; per-file filename chemistry also starts with none required).
 */
export function mustRequest({ symbols = [], required = [], chemistry = null }) {
  const must = chemistry ? [] : keptRequired(required, symbols);
  return { must, auto: false };
}

/**
 * The cell an arrow `key` moves to from `symbol` in a periodic table of `cells` ([symbol, row, column]):
 * the nearest one in that direction in the same row or column (empty positions are passed over);
 * null at an edge of the table and for any other key.
 */
export function pickerNeighbour(cells, symbol, key) {
  const [down, right] = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[key] || [0, 0];
  const from = cells.find(cell => cell[0] === symbol);
  if (!from || (!down && !right)) return null;
  let nearest = null;
  for (const [name, row, column] of cells) {
    const along = down ? (row - from[1]) * down : (column - from[2]) * right;
    const across = down ? column - from[2] : row - from[1];
    if (across === 0 && along > 0 && (!nearest || along < nearest[0])) nearest = [along, name];
  }
  return nearest ? nearest[1] : null;
}

/**
 * Validation error of an analysis 2θ range (`start`, `end`) against the pattern's `measured`
 * `{min, max, text}` bounds, or null when valid.
 */
export function rangeError(start, end, measured = null) {
  if (end != null && start != null && end <= start) return 'End angle must exceed start angle.';
  const lower = start ?? measured?.min;
  const upper = end ?? measured?.max;
  if (measured && (start != null || end != null) && (lower >= upper || upper < measured.min || lower > measured.max)) {
    return `Outside the measured range ${measured.text}.`;
  }
  return null;
}

/** Short Run-card / workspace summary of a valid 2θ range, or null when unset or invalid. */
export function rangeSummaryText(start, end, measured = null) {
  if (start == null && end == null) return null;
  if (rangeError(start, end, measured)) return null;
  if (start != null && end != null) return `2θ ${start}–${end}°`;
  return start != null ? `2θ from ${start}°` : `2θ up to ${end}°`;
}

/**
 * Rule suffix for the Submit Run card's Elements line: quiet when no element is required;
 * names explicitly marked required elements when set for a Search-match.
 */
export function elementRuleNote({ searchOnly, seriesMode = false, required = [] }) {
  if (!required.length || (!searchOnly && seriesMode)) return '';
  const scope = searchOnly ? '' : ' in Search-match';
  return ` (required${scope}: ${required.join(', ')})`;
}

/**
 * Whether a Tab key press (`shiftKey`) on `active` leaves a popup whose tab stops are `stops`.
 * True on Tab from the last stop, Shift+Tab from the first stop (or from the popup box itself),
 * or whenever the popup has no tab stops.
 */
export function tabLeavesStops(stops, active, shiftKey) {
  if (!stops.length) return true;
  const index = stops.indexOf(active);
  if (index === -1) return Boolean(shiftKey);
  return shiftKey ? index === 0 : index === stops.length - 1;
}

const TAB_STOP_SELECTOR = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/** Visible, enabled, keyboard-reachable tab stops inside `box`, in DOM order. */
export function tabStops(box) {
  if (!box?.querySelectorAll) return [];
  return [...box.querySelectorAll(TAB_STOP_SELECTOR)]
    .filter(node => !node.disabled && node.tabIndex >= 0 && node.getAttribute('aria-hidden') !== 'true' && node.getClientRects().length > 0);
}

/** Normalizes legacy explicit default choices on a new submission back to `inherit`. */
export function normalizeNewControls(controls) {
  if (!controls || typeof controls !== 'object') return controls;
  const next = { ...controls };
  if (next.orientation === 'SPHAR4') next.orientation = 'inherit';
  if (next.peak_width === 'refine') next.peak_width = 'inherit';
  return next;
}

/** Base defaults inferred from a task's `final_refinement_params` (matching `DEFAULT_PHASE_PARAMS`). */
export function baseControlDefaults(basePhaseParams) {
  const p = basePhaseParams && typeof basePhaseParams === 'object' ? basePhaseParams : {};
  const orientation = p.gewicht === '0_0' ? 'isotropic' : p.gewicht === 'SPHAR2' ? 'SPHAR2' : 'SPHAR4';
  const peakWidth = p.k1 === 'fixed' && p.k2 === 'fixed' && p.b1 === 'fixed' ? 'instrument_only' : 'refine';
  const latticeFixed = p.lattice_range === 'fixed';
  const range = Number(p.lattice_range);
  const latticeLabel = latticeFixed
    ? 'Fixed, 0 % (default)'
    : Number.isFinite(range) && range > 0
      ? `Default (±${Number((range * 100).toPrecision(4))} %)`
      : 'Default (±2 %)';
  return { orientation, peakWidth, latticeFixed, latticeLabel };
}
