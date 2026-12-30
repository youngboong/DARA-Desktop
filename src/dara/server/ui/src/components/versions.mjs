// Pure helpers for result versions, quick re-refinement requests and selection strings.
// Selection grammar (same as the server): 'best' | <candidate source index> | 'version:<n>'.
// 'version:1' is the original analysis and is treated as 'best'.

import { tidyFormula } from './composition.mjs';

const VERSION_RE = /^version:([1-9]\d{0,5})$/;
const COD_STEM_RE = /_\(cod_(\d+)\)-\d+$/;

const finite = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));
const fixed = (value, digits = 2) => (finite(value) ? Number(value).toFixed(digits) : '—');

/** `'best' | number | {version: n}` or `null` when the value is not a valid selection. */
export function parseSelection(value) {
  if (value === 'best') return 'best';
  if (typeof value === 'boolean') return null;
  if (typeof value === 'number') return Number.isInteger(value) && value >= 0 ? value : null;
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const n = value.version;
    if (!Number.isInteger(n) || n < 1 || n > 999999) return null;
    return n === 1 ? 'best' : { version: n };
  }
  if (typeof value === 'string') {
    const text = value.trim();
    if (/^\d+$/.test(text)) return Number(text);
    const match = VERSION_RE.exec(text);
    if (match) return Number(match[1]) === 1 ? 'best' : { version: Number(match[1]) };
  }
  return null;
}

/**
 * `'best'` when `sel` names the candidate that is the automatic fit (v1: the candidate with the
 * final result's Rwp), else `sel` unchanged. Adopting "C1" and "v1" is the same fit, saved once.
 */
export function canonicalSelection(sel, allResults = [], finalResult = null) {
  const parsed = parseSelection(sel);
  if (parsed === 'best') return 'best';
  if (typeof parsed !== 'number') return sel;
  const results = allResults || [];
  const index = results.findIndex(item => item.rwp === finalResult?.rwp);
  return index >= 0 && (results[index].source_index ?? index) === parsed ? 'best' : sel;
}

/** Inverse of `parseSelection`: `'best' | number | 'version:n'`. */
export function formatSelection(sel) {
  const parsed = parseSelection(sel);
  if (parsed === null) return null;
  if (parsed === 'best' || typeof parsed === 'number') return parsed;
  return `version:${parsed.version}`;
}

/**
 * True when an HTTP error means "this server has no such endpoint" (FastAPI's generic 404/405
 * or a non-JSON error page), as opposed to a handler answering 404 with its own detail such as
 * "Version 99 not found" - that detail should be shown to the user.
 */
export function isMissingEndpoint(status, detail) {
  if (status === 405) return true;
  if (status !== 404) return false;
  const text = String(detail ?? '').trim();
  return !text || text === 'Not Found' || /^Request failed \(HTTP \d+\)\.?$/.test(text);
}

export const SERVER_DOWN = 'The AUTRIX server did not answer. Check that the app is still running, then try again.';
/** Read when the server answered with an error and no sentence of its own (the HTTP code stays in the browser's log). */
export const SERVER_ERROR = 'The server reported an error. Try again.';
/** Bare HTTP reason phrases returned in JSON `detail` carry no explanation: fall back to the caller's sentence. */
export const HTTP_REASONS = new Set([
  'bad request', 'unauthorized', 'forbidden', 'not found', 'method not allowed',
  'request timeout', 'conflict', 'unprocessable entity', 'unprocessable content',
  'too many requests', 'internal server error', 'not implemented', 'bad gateway',
  'service unavailable', 'gateway timeout',
]);

/**
 * A failure in words for the page: `SERVER_DOWN` when the request never got an answer (the
 * browser's `Failed to fetch` / `TypeError`), the server's own sentence when it sent one, else
 * `fallback` (never a bare HTTP code or reason phrase; `SERVER_ERROR`, the message of a request without the
 * server's sentence, gives way to the caller's own fallback too, as does the `SyntaxError` of an
 * answer that is not JSON).
 */
export function failureText(error, fallback = SERVER_ERROR) {
  const text = String(error?.message ?? error ?? '').trim();
  if (error?.name === 'TypeError' || /^(TypeError: )?(Failed to fetch|NetworkError|Load failed)/i.test(text)) return SERVER_DOWN;
  if (error?.name === 'SyntaxError') return fallback; // an error page in text (FastAPI's "Internal Server Error")
  return !text || text === SERVER_ERROR || HTTP_REASONS.has(text.toLowerCase()) || /^(Error: )?Request failed \(HTTP \d+\)\.?$/.test(text) ? fallback : text;
}

/**
 * Displayed candidate holding a source index: `{number, result, member}` (1-based number, the
 * displayed row, and the `merged_results` entry when the index was merged into that row), or null.
 */
export function displayedCandidateOf(allResults = [], sourceIndex) {
  const results = allResults || [];
  for (let i = 0; i < results.length; i += 1) {
    const result = results[i];
    if ((result.source_index ?? i) === sourceIndex) return { number: i + 1, result, member: null };
    const member = (result.merged_results || []).find(item => item.source_index === sourceIndex);
    if (member) return { number: i + 1, result, member };
  }
  return null;
}

/** Short database record of a reference name: `cod_1010004` from `Bi2O3_14_(cod_1010004)-0`. */
const recordOf = name => /\(([^()]+)\)[^()]*$/.exec(String(name ?? ''))?.[1] ?? String(name ?? '');

/** Merged results of a displayed row that use other database records (not only another phase order). */
export function referenceVariants(result) {
  return (result?.merged_results || []).filter(m => m.differing_phases?.length);
}

/**
 * Label of a result merged into displayed candidate `number`, the server's wording
 * (`versions.merged_label`) with the short code: `C1, other reference (cod_1010004)` for other
 * database records, `C1 (stored #2)` when only the phase order differs.
 */
export function mergedLabel(number, member) {
  const differing = member?.differing_phases || [];
  return differing.length
    ? `C${number}, other reference (${differing.map(recordOf).join(', ')})`
    : `C${number} (stored #${member.source_index + 1})`;
}

/**
 * Short suffix for a result merged into a displayed candidate, worded like `mergedLabel`:
 * ` (other reference)` when it used other database records, ` (stored #N)` when only the phase
 * order differs; empty for the displayed row itself.
 */
function memberSuffix(member) {
  if (!member) return '';
  return member.differing_phases?.length ? ' (other reference)' : ` (stored #${member.source_index + 1})`;
}

/** `mergedLabel` for a merged result; null for a displayed row. */
function memberLabel(found) {
  return found?.member ? mergedLabel(found.number, found.member) : null;
}

/** ` — Rwp 6.24 %`, the one Rwp format of the fit labels; empty without a value. */
const rwpSuffix = rwp => (finite(rwp) ? ` — Rwp ${Number(rwp).toFixed(2)} %` : '');

/** Human label for a selection. `data` = `{all_results, versions}`. */
export function selectionLabel(sel, data = {}) {
  const parsed = parseSelection(sel);
  if (parsed === 'best') return 'v1 (automatic fit)';
  if (typeof parsed === 'number') {
    const found = displayedCandidateOf(data.all_results, parsed);
    if (!found) return `Search fit #${parsed + 1}`;
    return `${memberLabel(found) || `C${found.number}`}${rwpSuffix((found.member || found.result).rwp)}`;
  }
  if (parsed) {
    const version = (data.versions || []).find(item => item.version === parsed.version);
    if (!version && versionGone(data.versions, parsed)) return `v${parsed.version} (deleted)`;
    return `v${parsed.version}${version?.label ? ` — ${versionLabel(version, data.versions)}` : ''}`;
  }
  return '';
}

/**
 * Fit view state of a task page address (`?id=9&fit=version:12`): `undefined` (closed, or an
 * invalid value), `null` (best fit), a candidate source index or `'version:n'`.
 */
export function fitFromSearch(search) {
  const value = new URLSearchParams(search || '').get('fit');
  if (value === null) return undefined;
  const parsed = parseSelection(value);
  if (parsed === null) return undefined;
  if (parsed === 'best') return null;
  return typeof parsed === 'number' ? parsed : `version:${parsed.version}`;
}

/** `search` with `fit` set to the open fit (`plotId` as in `fitFromSearch`) or removed. */
export function searchWithFit(search, plotId) {
  const params = new URLSearchParams(search || '');
  params.delete('fit');
  const value = plotId === undefined ? null : plotId === null ? 'best' : formatSelection(plotId);
  // Written by hand: URLSearchParams would encode `version:12` as `version%3A12`.
  const text = [params.toString(), value === null ? '' : `fit=${value}`].filter(Boolean).join('&');
  return text ? `?${text}` : '';
}

/** Query string for `/task/{id}/plot`. */
export function plotQuery(sel) {
  const parsed = parseSelection(sel);
  if (parsed === null || parsed === 'best') return '';
  if (typeof parsed === 'number') return `?idx=${parsed}`;
  return `?sel=version:${parsed.version}`;
}

/** COD stem -> numeric code, or `null`. */
export function codCodeFromStem(stem) {
  const match = COD_STEM_RE.exec(String(stem || ''));
  return match ? match[1] : null;
}

/**
 * `{ref, source}` for a trace hint (hint.phase is the reference stem). COD stems need a
 * source of `cod:<code>`; a COD hint without a recoverable code cannot be added (`null`).
 */
export function refSourceForHint(hint) {
  const ref = hint?.phase;
  if (!ref || typeof ref !== 'string') return null;
  if (hint.source === 'cod') {
    const code = codCodeFromStem(ref);
    return code ? { ref, source: `cod:${code}` } : null;
  }
  if (/_\(cod_/.test(ref) && !codCodeFromStem(ref)) return null;
  return { ref, source: 'task' };
}

/** Plain formula of a phase name such as `Fe3O4_227_(cod_9002316)-0` (identity keys use this). */
export function formulaOfPhase(name) {
  const match = String(name || '').match(/^(.+?)_(\d+)_\(/);
  return match ? match[1] : String(name || '');
}

// Reference name -> conventional formula from its CIF (`display_formulas` of the task and
// versions payloads: NH4H2PO4 for `PH6NO4_19_(cod_9007583)-3`). Display only: identity keys,
// merging and requests keep the name's formula. The `-n` suffix is ignored (same record).
const DISPLAY_FORMULAS = new Map();
const withoutVariant = name => String(name || '').replace(/\)-[^()]*$/, ')');

/** Remember the `display_formulas` map of a payload. */
export function rememberDisplayFormulas(map) {
  Object.entries(map || {}).forEach(([name, formula]) => {
    if (!name || typeof formula !== 'string' || !formula) return;
    DISPLAY_FORMULAS.set(name, formula);
    DISPLAY_FORMULAS.set(withoutVariant(name), formula);
  });
}

/** Conventional formula of a reference name, or `null` when its CIF states none. */
export function knownDisplayFormula(name) {
  const key = String(name || '');
  return DISPLAY_FORMULAS.get(key) ?? DISPLAY_FORMULAS.get(withoutVariant(key)) ?? null;
}

/** Formula to show for a phase name: the CIF's conventional formula, else the name's. */
export function displayFormula(name, fallback = null) {
  return tidyFormula(knownDisplayFormula(name) ?? (fallback || formulaOfPhase(name)));
}

const htmlFormula = formula => String(formula).replace(/&/g, '&amp;').replace(/</g, '&lt;')
  .replace(/(\d+(?:\.\d+)?)/g, '<sub>$1</sub>');

/**
 * Plot traces with the server's legend formula (`PH<sub>6</sub>NO<sub>4</sub>, …`, from the
 * name) replaced by the conventional one; traces are matched by `legendgroup` (the phase name).
 */
export function relabelPhaseTraces(data) {
  if (!Array.isArray(data)) return data;
  return data.map(trace => {
    const formula = knownDisplayFormula(trace?.legendgroup);
    const raw = htmlFormula(formulaOfPhase(trace?.legendgroup));
    if (!formula || typeof trace.name !== 'string' || !trace.name.includes(raw)) return trace;
    return { ...trace, name: trace.name.replace(raw, htmlFormula(formula)) };
  });
}

const SUBSCRIPT_DIGITS = '₀₁₂₃₄₅₆₇₈₉';
const MAX_LABEL = 120; // the server rejects longer quick-refine labels

/** Space-group number of a phase name such as `CaCO3_167_(cod_1547347)-0`, or `null`. */
export function spacegroupOfPhase(name) {
  const match = String(name || '').match(/^.+?_(\d+)_\(/);
  return match ? Number(match[1]) : null;
}

/**
 * Weight-fraction rows of two fits keyed by phase identity (formula + space group; the server's
 * `phase_identity` map gives the reduced formula), so one compound refined from different
 * database records shares a row. Unknown identities fall back to the name. Phases of one
 * identity in a fit are paired with the other fit's by weight and numbered (`Fe2O3 #2`).
 * `a`/`b` are fit-compare sides (`{weight_percent, phase_identity}`).
 */
export function weightRows(a, b, symbolOf = () => null) {
  const rows = identityRows(a, b);
  // Two compounds with one formula (polymorphs: Y2O3 Ia-3 and I2₁3) get their space group.
  const keysOf = new Map();
  rows.forEach(row => keysOf.set(row.base, (keysOf.get(row.base) || new Set()).add(row.group)));
  return rows.map(({ base, group, ...row }) => {
    if (keysOf.get(base).size < 2) return row;
    const name = row.names[0];
    const sg = formatSpacegroup(symbolOf(name), spacegroupOfPhase(name));
    return sg === '?' ? row : { ...row, formula: row.formula.replace(base, `${base} (${sg})`) };
  });
}

/**
 * Phases of a fit fitted by Le Bail (no weight fraction): `le_bail_phases` of a version or
 * fit-compare side, or `phase_details[name].le_bail` of a result.
 */
export function leBailPhases(fit) {
  if (Array.isArray(fit?.le_bail_phases)) return fit.le_bail_phases;
  return Object.entries(fit?.phase_details || {}).filter(([, detail]) => detail?.le_bail).map(([name]) => name);
}

function identityRows(a, b) {
  const groups = new Map();
  [['a', a], ['b', b]].forEach(([side, fit]) => {
    const identity = fit?.phase_identity || {};
    const weights = fit?.weight_percent || {};
    // A Le Bail phase has no weight: its row comes from the phase list (identity keys).
    const leBail = new Set(leBailPhases(fit));
    const names = [...new Set([...Object.keys(weights), ...Object.keys(identity), ...leBail])];
    names.map(name => [name, weights[name]]).forEach(([name, value]) => {
      const number = spacegroupOfPhase(name);
      // Disordered CIFs (Y31.99952O47.99904) share the row of their reduced formula (Y2O3).
      const raw = identity[name] || (number == null ? `name:${name}` : `${formulaOfPhase(name)}_${number}`);
      const key = raw.replace(/^[^_:]+(?=_)/, formula => tidyFormula(formula));
      if (!groups.has(key)) groups.set(key, { a: [], b: [] });
      groups.get(key)[side].push({ name, value: finite(value) ? Number(value) : null, leBail: leBail.has(name) });
    });
  });
  const byWeight = (x, y) => (y.value ?? -Infinity) - (x.value ?? -Infinity);
  const recordKey = name => databaseIdOf(name) || name;
  return [...groups].flatMap(([key, group]) => {
    group.a.sort(byWeight);
    group.b.sort(byWeight);
    // Pair entries of the same database record first so a record present in both fits never splits across rows.
    const pairs = [];
    const restA = [];
    const remainingB = [...group.b];
    for (const itemA of group.a) {
      const match = remainingB.findIndex(itemB => recordKey(itemB.name) === recordKey(itemA.name));
      if (match >= 0) pairs.push([itemA, remainingB.splice(match, 1)[0]]);
      else restA.push(itemA);
    }
    const restSize = Math.max(restA.length, remainingB.length);
    for (let i = 0; i < restSize; i += 1) pairs.push([restA[i] || null, remainingB[i] || null]);
    const size = pairs.length;
    return pairs.map(([itemA, itemB], i) => {
      const names = [...new Set([itemA?.name, itemB?.name].filter(Boolean))];
      const records = [...new Set(names.map(recordKey))];
      return {
        key: size > 1 ? `${key}#${i + 1}` : key,
        base: displayFormula(names[0]),
        group: key,
        // One compound twice in a fit (two database records): named by its record, not "#1 / #2".
        formula: `${displayFormula(names[0])}${size > 1 ? ` (${records.join(' / ')})` : ''}`,
        names,
        a: itemA?.value ?? null,
        b: itemB?.value ?? null,
        aLeBail: Boolean(itemA?.leBail),
        bLeBail: Boolean(itemB?.leBail),
      };
    });
  });
}

/**
 * Short Hermann–Mauguin symbol with subscripted screw axes, for copies and exports: `P2₁/c` from
 * BGMN's full `P12_1/c1`, `C2/c` from `C12/c1`, `Cm` from `C1m1`, `P4₂/mnm`, `R-3c`; `SG 14` when
 * only the number is known, `?` when neither is.
 */
export function plainSpaceGroup(symbol, number) {
  if (symbol) {
    const short = String(symbol).trim()
      // Monoclinic full symbols name the two non-unique axes with 1: drop them (b, c or a unique).
      .replace(/^([A-Z])1(\S+)1$/, '$1$2').replace(/^([A-Z])11(\S+)$/, '$1$2').replace(/^([A-Z])(\S+)11$/, '$1$2');
    return short.replace(/_(\d)/g, (_, digit) => SUBSCRIPT_DIGITS[Number(digit)]);
  }
  return finite(number) ? `SG ${Number(number)}` : '?';
}

const OVERBAR = '\u0304'; // combining macron on the digit before it, as seriesTrends.mjs labels

/** `plainSpaceGroup` with rotoinversions overbarred (`Fm3̄m`, `R3̄c`), the one space-group format shown in the UI. */
export const formatSpaceGroup = (symbol, number) => plainSpaceGroup(symbol, number).replace(/-(\d)/g, `$1${OVERBAR}`);

/** Plotly SVG-safe HTML for a space-group symbol (`<i>`, `<sub>`, `<span style="text-decoration:overline">`), avoiding combining `\u0304`. */
export function spaceGroupPlotHtml(symbol, number) {
  if (symbol) {
    const parts = spaceGroupParts(symbol);
    if (parts.length) {
      return parts.map(part => {
        if (part.kind === 'italic') return `<i>${part.text}</i>`;
        if (part.kind === 'screw') return `<sub>${part.text}</sub>`;
        if (part.kind === 'bar') return `<span style="text-decoration:overline">${part.text}</span>`;
        return part.text;
      }).join('');
    }
  }
  return finite(number) ? `SG ${Number(number)}` : '?';
}

// Symbols without underscores whose digit pairs are not (or not all) screw axes: P312, not P3₁2.
const SCREW_FREE_FORMS = {
  P422: 'P422', P4212: 'P42_12', I422: 'I422', P312: 'P312', P321: 'P321', P3121: 'P3_121', P3221: 'P3_221',
  R32: 'R32', P31m: 'P31m', P31c: 'P31c', P622: 'P622', P432: 'P432', P4232: 'P4_232', F432: 'F432',
  F4132: 'F4_132', I432: 'I432', P4332: 'P4_332', P4132: 'P4_132', I4132: 'I4_132',
};

/**
 * A space-group symbol as International Tables print it, in `{kind, text}` pieces: `italic` (lattice,
 * mirror and glide letters), `digit` (upright), `bar` (rotoinversion, overbar), `screw` (subscript of the
 * digit before it) and `slash`. Takes `Fd-3m`, `P6_3/mmc`, `P63/mmc`, `P2₁/c`, `R-3m:H`; `C12/c1` -> C2/c.
 * Same rules as `spacegroup_tokens` in dara/plot.py.
 */
export function spaceGroupParts(symbol) {
  let text = String(symbol || '').trim().replace(/[\s:].*$/, '')
    .replace(/(\d)\u0304/g, '-$1') // an overbarred digit from formatSpaceGroup
    .replace(/[₀-₉]/g, digit => `_${SUBSCRIPT_DIGITS.indexOf(digit)}`)
    .replace(/^([A-Z])1(\S+)1$/, '$1$2');
  if (!text.includes('_') && SCREW_FREE_FORMS[text]) text = SCREW_FREE_FORMS[text];
  else if (!text.includes('_')) {
    // a digit right after a larger axis digit is its screw component (63 -> 6₃); never after an overbar
    let axis = null;
    text = [...text].map((char, index, chars) => {
      if (!/\d/.test(char)) { axis = null; return char; }
      if (axis !== null && Number(char) < Number(axis)) { axis = null; return `_${char}`; }
      axis = chars[index - 1] === '-' ? null : char;
      return char;
    }).join('');
  }
  const parts = [];
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1] || '';
    if ((char === '-' || char === '_') && /\d/.test(next)) {
      parts.push({ kind: char === '-' ? 'bar' : 'screw', text: next });
      index += 1;
    } else if (/\d/.test(char)) parts.push({ kind: 'digit', text: char });
    else if (char === '/') parts.push({ kind: 'slash', text: '/' });
    else if (/[A-Za-z]/.test(char)) {
      const last = parts[parts.length - 1];
      if (last?.kind === 'italic') last.text += char; else parts.push({ kind: 'italic', text: char });
    }
  }
  return parts;
}

/** Older name of `formatSpaceGroup`. */
export const formatSpacegroup = formatSpaceGroup;

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/**
 * Server prose with the given space-group symbols (as stored: `P12_1/c1`, or with the underscores
 * dropped: `P121/c1`) rewritten by `formatSpaceGroup`. Only listed symbols are touched.
 */
export function formatSymbolsInText(text, symbols = []) {
  const forms = new Map();
  (symbols || []).filter(Boolean).forEach(symbol => {
    const raw = String(symbol);
    forms.set(raw, formatSpaceGroup(raw));
    forms.set(raw.replace(/_/g, ''), formatSpaceGroup(raw));
  });
  const keys = [...forms.keys()].filter(key => key !== forms.get(key)).sort((a, b) => b.length - a.length);
  if (!keys.length) return String(text ?? '');
  const pattern = new RegExp(`(^|[^\\w/-])(${keys.map(escapeRegExp).join('|')})(?![\\w/])`, 'g');
  return String(text ?? '').replace(pattern, (_, lead, symbol) => `${lead}${forms.get(symbol)}`);
}

const clip = text => (text.length > MAX_LABEL ? `${text.slice(0, MAX_LABEL - 1)}…` : text);

/**
 * Formulas of a phase list, with the space group appended to a formula that occurs more than once
 * (`Bi2O3 (SG 14), Nb16.8O42, Bi2O3 (SG 15)`). `symbolOf(name)` may supply the symbol.
 */
export function phaseLabels(phases = [], symbolOf = () => null) {
  const list = phases || [];
  const formulas = list.map(formulaOfPhase);
  const groups = list.map(identityOf);
  return list.map((name, i) => {
    if (formulas.filter(f => f === formulas[i]).length < 2) return displayFormula(name);
    // Same formula and space group twice (two database records): the record tells them apart.
    const id = groups.filter(g => g === groups[i]).length > 1 ? databaseIdOf(name) : null;
    return `${displayFormula(name)} (${[formatSpaceGroup(symbolOf(name), spacegroupOfPhase(name)), id].filter(Boolean).join(', ')})`;
  });
}

const identityOf = name => `${formulaOfPhase(name)}_${spacegroupOfPhase(name)}`;

/** Database record of a phase name for labels: `COD 1010912`, `ICSD 51182`, `MP mp-1235059`; `null` if none. */
export function databaseIdOf(name) {
  const match = String(name || '').match(/^.+?_\d+_\(([^)]+)\)/);
  if (!match) return null;
  return match[1].replace(/^(cod|icsd)_(\d+)$/i, (_, db, n) => `${db.toUpperCase()} ${n}`).replace(/^mp_(mp-\d+)$/i, 'MP $1');
}

/**
 * Label of phase `name` within the phase list of one fit: `ZrO2, P2₁/c`, with the database record
 * where that formula and space group occur more than once (`ZrO2, P2₁/c, COD 1010912`).
 */
export function distinctPhaseLabel(name, phases = [], symbolOf = () => null) {
  const repeated = (phases || []).filter(other => identityOf(other) === identityOf(name)).length > 1;
  const sg = spacegroupOfPhase(name) === null && !symbolOf(name) ? null : formatSpaceGroup(symbolOf(name), spacegroupOfPhase(name));
  const detail = [sg, repeated ? databaseIdOf(name) : null].filter(Boolean).join(', ');
  return detail ? `${displayFormula(name)} (${detail})` : displayFormula(name);
}

/**
 * `name -> space-group symbol` from phase metadata maps (`{name: {spacegroup_symbol}}`, as in
 * task results and version fits) and symbol maps (`{name: 'R-3c'}`, the `phase_symbols` of
 * version rows and fit-compare sides); `null` when unknown (labels then fall back to `SG n`).
 */
export function phaseSymbolLookup({ metadata = [], symbols = [] } = {}) {
  const map = new Map();
  (metadata || []).forEach(block => Object.entries(block || {}).forEach(([name, value]) => {
    if (value?.spacegroup_symbol && !map.has(name)) map.set(name, value.spacegroup_symbol);
  }));
  (symbols || []).forEach(block => Object.entries(block || {}).forEach(([name, symbol]) => {
    if (symbol && !map.has(name)) map.set(name, symbol);
  }));
  return name => map.get(name) ?? null;
}

function spacegroupLabel(item, versions, symbolOf) {
  const label = withAddedRecord(item?.label || '', item, symbolOf);
  const added = item?.origin?.added || [];
  const twin = label && added.length && (versions || []).some(other => other !== item
    && other.version !== item.version && other.label === label);
  if (!twin) return label;
  const groups = added.map(ref => formatSpacegroup(item.phase_symbols?.[ref] ?? symbolOf(ref), spacegroupOfPhase(ref)))
    .filter(sg => sg !== '?');
  return groups.length ? `${label} (${groups.join(', ')})` : label;
}

/**
 * Label of version row `item`; when another version has the same label (older versions named
 * only the formula they added), the added references' space groups are appended. Versions that
 * still share a label after that are told apart by a run number (` (run 2)` from the second one on).
 */
export function versionLabel(item, versions = [], symbolOf = () => null) {
  const label = spacegroupLabel(item, versions, symbolOf);
  if (!label) return label;
  const same = (versions || []).filter(other => other.version !== item.version
    && spacegroupLabel(other, versions, symbolOf) === label).concat(item).sort((a, b) => a.version - b.version);
  // The oldest keeps the plain label; later ones read "(run 2)", "(run 3)".
  const run = same.findIndex(other => other.version === item.version) + 1;
  return run > 1 ? `${label} (run ${run})` : label;
}

/**
 * Earlier version with the same phase set, Rwp (within 0.005 %) and unexplained count as `item`, or `null`:
 * two routes that converged on one fit.
 */
export function sameFitAs(item, versions = []) {
  const key = row => [...(row?.phases || [])].sort().join('|');
  if (!item?.phases?.length || !Number.isFinite(Number(item.rwp))) return null;
  return (versions || []).filter(other => other.version < item.version && key(other) === key(item)
    && Math.abs(Number(other.rwp) - Number(item.rwp)) < 0.005 && other.n_unexplained === item.n_unexplained).sort((a, b) => a.version - b.version)[0] || null;
}

/** One line per database record for tooltips: `Fe2O3, R-3c, COD 9000139` (raw name if unparsed). */
export function phaseRecordLine(name, symbol = null) {
  const match = String(name || '').match(/^(.+?)_(\d+)_\(([^)]+)\)/);
  if (!match) return String(name || '');
  return [displayFormula(name), formatSpacegroup(symbol, Number(match[2])), databaseIdOf(name)].join(', ');
}

/**
 * Label of a version that adds one phase: `Added Fe2O3`, or `Added Fe2O3 (R-3m)` when that
 * formula is already in the displayed fit or in another version (otherwise two versions read
 * the same), with the database record when formula and space group are there too
 * (`Added MnCr2O4 (Fd-3m, MP mp-28226)`). `spacegroup` = `{symbol, number}`; `ref` is the added reference name.
 */
export function addedLabel(formula, { symbol = null, number = null, ref = null } = {}, { displayedPhases = [], versions = [] } = {}) {
  const name = String(formula || formulaOfPhase(ref) || '');
  const names = [...(displayedPhases || []),
    ...(versions || []).flatMap(item => [...(item.phases || []), ...(item.origin?.added || [])])];
  const known = new Set(names.map(formulaOfPhase));
  const clash = known.has(name) || (ref && known.has(formulaOfPhase(ref)));
  const group = clash ? formatSpacegroup(symbol, number ?? spacegroupOfPhase(ref)) : '?';
  const record = ref && names.some(other => other !== ref && identityOf(other) === identityOf(ref)) ? databaseIdOf(ref) : null;
  const shown = (ref && knownDisplayFormula(ref)) || name; // the clash test stays on the name's formula
  const bracket = [group !== '?' ? group : null, record].filter(Boolean).join(', ');
  return clip(`Added ${shown}${bracket ? ` (${bracket})` : ''}`);
}

/**
 * A stored `Added …` label of a version whose added entry repeats the formula and space group of
 * another phase of that version, with the added record named (labels stored before `addedLabel` did):
 * `Added MnCr2O4 (SG 227), all phases refined` -> `Added MnCr2O4 (Fd-3m, MP mp-28226), all phases refined`.
 */
function withAddedRecord(label, item, symbolOf) {
  const added = item?.origin?.added || [];
  const ref = added.length === 1 ? added[0] : null;
  const record = ref ? databaseIdOf(ref) : null;
  if (!record || label.includes(record) || !(item.phases || []).some(other => other !== ref && identityOf(other) === identityOf(ref))) return label;
  const head = `Added ${knownDisplayFormula(ref) || formulaOfPhase(ref)}`;
  if (!label.startsWith(head)) return label;
  const rest = label.slice(head.length);
  const tail = rest.startsWith(' (') && rest.includes(')') ? rest.slice(rest.indexOf(')') + 1) : rest;
  const group = formatSpacegroup(item.phase_symbols?.[ref] ?? symbolOf(ref), spacegroupOfPhase(ref));
  return `${head} (${[group !== '?' ? group : null, record].filter(Boolean).join(', ')})${tail}`;
}

/**
 * The evidence object offered for a phase verdict. The API nests it under `verdict.evidence`;
 * a structure-model alternative (same compound, other space group) wins over a phase-set
 * alternative. Either one is a stored candidate with its own fit, so the UI only links to it.
 */
export function alternativeOfVerdict(verdict) {
  const evidence = verdict?.evidence || verdict;
  return evidence?.structure_model_alternative || evidence?.alternative || null;
}

/**
 * Link from a phase verdict's alternative (a stored candidate) to its fit: `{sel, text, title}`,
 * or `null` when there is none or it is the fit already shown (`displayed`). The server's
 * `candidate_number` is a stored index + 1 for results merged into a displayed candidate, so the
 * label comes from the displayed candidates (`C1, other reference (cod_…)`).
 */
export function alternativeLink(alternative, allResults = [], displayed = null) {
  const index = alternative?.source_index;
  if (!Number.isInteger(index) || index < 0) return null;
  if (formatSelection(displayed) === index) return null;
  const found = displayedCandidateOf(allResults, index);
  const title = selectionLabel(index, { all_results: allResults }).split(' — ')[0];
  const text = found ? `View C${found.number}${memberSuffix(found.member)}` : `View stored result #${index + 1}`;
  return { sel: index, text, title: `Show ${title}` };
}

/**
 * Quick-refine body for the "Select phases" checklist: adds the checked references that are not in
 * the displayed fit and removes the displayed ones that were unchecked (only references that were
 * offered in the checklist). `null` when nothing changes or nothing would be left.
 */
export function selectedPhasesRequest({ current = [], selected = [], available = [], controls = null, defaultControls = null, sources = {}, symbolOf = () => null }) {
  const have = new Set(current);
  const want = new Set(selected);
  const offered = new Set(available);
  const add = [...want].filter(name => !have.has(name));
  const remove = [...have].filter(name => offered.has(name) && !want.has(name));
  // Refinement controls alone (same phases) are a valid request too.
  const changedControls = controls && JSON.stringify(controls) !== JSON.stringify(defaultControls) ? controls : null;
  if (!add.length && !remove.length && !changedControls) return null;
  if (have.size - remove.length + add.length < 1) return null;
  // Formulas, with the space group when one repeats ("TiO2, Fe2O3 (R-3c), Fe2O3 (R-3m)").
  const names = phaseLabels([...have].filter(name => !remove.includes(name)).concat(add), symbolOf);
  const body = {
    phases: add.map(ref => ({ ref, source: sources[ref] || 'task' })),
    remove,
    origin: 'manual',
    label: clip(add.length || remove.length ? `Selected phases: ${names.join(', ')}` : 'Changed refinement controls'),
  };
  if (changedControls) body.controls = changedControls;
  return body;
}

/**
 * References offered in "Select phases" besides the task's own: the displayed fit's phases (they
 * resolve from the base fit) and COD references added by any version (fetched from the COD cache
 * again). Library references of other versions are left out: their library id is not stored.
 * Returns `[{ref, source}]` without duplicates.
 */
export function versionPhaseOptions(displayedPhases = [], versions = []) {
  const out = new Map();
  (displayedPhases || []).forEach(ref => out.set(ref, 'task'));
  (versions || []).filter(item => item.version > 1).forEach(item => (item.origin?.added || []).forEach(ref => {
    const code = codCodeFromStem(ref);
    if (code && !out.has(ref)) out.set(ref, `cod:${code}`);
  }));
  return [...out].map(([ref, source]) => ({ ref, source }));
}

/** Quick-refine body that drops one phase. */
export function removeRequest(phaseName, current = [], symbolOf = () => null) {
  return removeManyRequest([phaseName], current, symbolOf);
}

/**
 * Quick-refine body that drops several phases of the displayed fit (`current`) in one new version:
 * the label names each one as `phaseLabels` does (space group and record where a formula repeats).
 */
export function removeManyRequest(names = [], current = [], symbolOf = () => null) {
  const list = (current || []).length ? current : names;
  const labels = phaseLabels(list, symbolOf);
  const named = names.map(name => (list.includes(name) ? labels[list.indexOf(name)] : displayFormula(name)));
  return { phases: [], remove: [...names], origin: 'remove', label: clip(`Remove ${named.join(', ')}`) };
}

/**
 * Quick-refine request that fits `target` by Le Bail, or returns it to Rietveld when it already is
 * one of `current` (the displayed fit's Le Bail phases). BGMN fits one Le Bail phase per run, so
 * another Le Bail phase goes back to Rietveld in the same request.
 */
export function leBailRequest(target, current = []) {
  const others = current.filter(name => name !== target).map(name => [name, false]);
  return { origin: 'le_bail', le_bail: { ...Object.fromEntries(others), [target]: !current.includes(target) } };
}

const METRICS = [
  { key: 'rwp', label: 'Rwp', digits: 2, read: s => s?.fit_quality?.rwp ?? s?.rwp },
  { key: 'gof', label: 'GOF', digits: 2, read: s => s?.fit_quality?.gof ?? s?.gof },
  { key: 'n_unexplained', label: 'Significant unexplained', digits: 0, read: unexplainedCount },
];

// Significant peaks only, as the task card's headline count ("9 significant, 8 minor").
function unexplainedCount(summary) {
  const counts = summary?.peak_diagnostics?.counts_by_class;
  if (counts && typeof counts === 'object') return Number(counts.significant || 0);
  if (finite(summary?.n_unexplained)) return Number(summary.n_unexplained) - Number(summary.n_unexplained_minor || 0);
  const missing = summary?.peak_diagnostics?.counts?.missing;
  return finite(missing) ? Number(missing) : null;
}

/** Metric deltas next -> base. `better` = lower (for residual-style metrics, and for wt% never). */
export function deltaStrip(base, next, symbolOf = () => null) {
  const rows = METRICS.map(({ key, label, digits, read }) => {
    const a = read(base);
    const b = read(next);
    const known = finite(a) && finite(b);
    const delta = known ? Number(b) - Number(a) : null;
    return { key, label, a: finite(a) ? Number(a) : null, b: finite(b) ? Number(b) : null, delta, digits,
      better: known ? delta < 0 : false };
  });
  const wa = base?.weight_percent || {};
  const wb = next?.weight_percent || {};
  const [la, lb] = [new Set(leBailPhases(base)), new Set(leBailPhases(next))];
  const phases = [...new Set([...Object.keys(wa), ...Object.keys(wb), ...la, ...lb])];
  // Fractions relative to the Rietveld phases (a Le Bail phase is left out) are not comparable
  // with absolute ones: such a row shows both values without a difference.
  const relativeA = Boolean(base?.weights_relative);
  const relativeB = Boolean(next?.weights_relative);
  // A formula that occurs twice (Fe2O3 R-3c and R-3m) gets its space group, as in phaseLabels.
  const labels = phaseLabels(phases, symbolOf);
  for (const [i, phase] of phases.entries()) {
    const a = finite(wa[phase]) ? Number(wa[phase]) : null;
    const b = finite(wb[phase]) ? Number(wb[phase]) : null;
    const leBailA = la.has(phase);
    const leBailB = lb.has(phase);
    rows.push({ key: `wt:${phase}`, label: `${labels[i]} wt%`, phase, a, b, digits: 2, leBailA, leBailB,
      relative: !leBailB && relativeB ? 'b' : !leBailA && relativeA ? 'a' : null,
      delta: a !== null && b !== null && relativeA === relativeB ? b - a : null, better: false });
  }
  return rows;
}

/**
 * Lead text of a version's delta strip naming what it is compared with: `vs v2:` (the baseline
 * or the version it was made from), `vs best fit:` or `vs candidate 2:`.
 */
export function deltaBaseText(base, allResults = []) {
  const parsed = parseSelection(base);
  if (parsed === null || parsed === 'best') return 'vs v1:';
  if (typeof parsed === 'number') {
    const found = displayedCandidateOf(allResults, parsed);
    return `vs ${found ? `fit ${found.number}${memberSuffix(found.member)}` : `stored result #${parsed + 1}`}:`;
  }
  return `vs v${parsed.version}:`;
}

/** Text for a delta row such as `7.10 → 6.20 (−0.90)`. */
export function deltaText(row) {
  const d = row.digits ?? 2;
  // A Le Bail phase has no amount; relative fractions are marked as such.
  const side = (value, leBail, relative) => (leBail ? 'Le Bail' : `${fixed(value, d)}${relative ? ' (relative)' : ''}`);
  if (row.leBailA || row.leBailB) {
    if (row.leBailA && row.leBailB) return 'Le Bail';
    return `${side(row.a, row.leBailA, row.relative === 'a')} → ${side(row.b, row.leBailB, row.relative === 'b')}`;
  }
  if (row.relative && row.a !== null && row.b !== null) return `${side(row.a, false, row.relative === 'a')} → ${side(row.b, false, row.relative === 'b')}`;
  // A phase only in one fit reads as added or removed, not as "— → 28.99".
  if (row.a === null && row.b !== null) return `new ${fixed(row.b, d)}`;
  if (row.b === null && row.a !== null) return `removed (was ${fixed(row.a, d)})`;
  const arrow = `${fixed(row.a, d)} → ${fixed(row.b, d)}`;
  if (row.delta === null || row.delta === undefined) return arrow;
  // The sign follows the rounded value: a change below the shown precision is "±0.00", not "−0.00".
  const magnitude = Math.abs(row.delta).toFixed(d);
  const sign = Number(magnitude) === 0 ? '±' : row.delta > 0 ? '+' : '−';
  return `${arrow} (${sign}${magnitude})`;
}

/**
 * Quick-refine `background` object and label from the editor state; `null` when it would change
 * nothing. `baseDegree` is the explicit polynomial degree of the fit being edited (`null` when
 * BGMN chooses it): choosing Auto on such a fit sends `degree: null` to reset it. `manual` is true
 * when the fit uses a user-defined curve: Auto then sends no `degree` (it would drop the curve).
 * When `replaceExcluded` is true, the full normalized interval list is compared against `baseRanges`
 * and `replace_excluded_ranges: true` is sent when it differs (supporting deletion and narrowing).
 * When `wmin` or `wmax` is provided, changes against `baseWmin`/`baseWmax` are included (`null` resets).
 */
export function backgroundRequest({
  auto, degree, ranges, baseDegree = null, manual = false, baseRanges = [],
  wmin = undefined, wmax = undefined, baseWmin = null, baseWmax = null,
  replaceExcluded = false,
}) {
  const normalize = list => (list || [])
    .filter(pair => Array.isArray(pair) && pair.length >= 2 && Number.isFinite(Number(pair[0])) && Number.isFinite(Number(pair[1])) && Number(pair[0]) < Number(pair[1]))
    .map(([lo, hi]) => [Number(lo), Number(hi)]);
  const samePair = (a, b) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;
  const sortRanges = list => [...list].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const normBound = value => (finite(value) ? Number(value) : null);
  const sameBound = (a, b) => (a === null && b === null) || (a !== null && b !== null && Math.abs(a - b) < 1e-6);

  const baseExcluded = normalize(baseRanges);
  const nextExcluded = normalize(ranges);
  let excluded;
  let excludedChanged;
  if (replaceExcluded) {
    const sortedBase = sortRanges(baseExcluded);
    const sortedNext = sortRanges(nextExcluded);
    excludedChanged = sortedBase.length !== sortedNext.length || sortedNext.some((pair, i) => !samePair(pair, sortedBase[i]));
    excluded = excludedChanged ? sortedNext : [];
  } else {
    excluded = nextExcluded.filter(pair => !baseExcluded.some(existing => samePair(existing, pair)));
    excludedChanged = excluded.length > 0;
  }

  const bLo = normBound(baseWmin);
  const bHi = normBound(baseWmax);
  const nLo = wmin === undefined ? bLo : normBound(wmin);
  const nHi = wmax === undefined ? bHi : normBound(wmax);
  const wminChanged = wmin !== undefined && !sameBound(nLo, bLo);
  const wmaxChanged = wmax !== undefined && !sameBound(nHi, bHi);
  const rangeChanged = wminChanged || wmaxChanged;

  const hasBase = finite(baseDegree);
  const terms = auto ? null : degree;
  const resetsToAuto = terms === null && hasBase;
  const sameDegree = terms !== null && hasBase && Number(terms) === Number(baseDegree);
  const degreeChanged = !((terms === null && !hasBase) || sameDegree);
  if (!excludedChanged && !rangeChanged && !degreeChanged) return null;

  const parts = [];
  if (terms !== null && !sameDegree) parts.push(`Background: ${terms} terms`);
  if (resetsToAuto) parts.push('Background: automatic');
  if (rangeChanged) {
    parts.push(nLo === null && nHi === null ? '2θ range: full' : `2θ range: ${nLo ?? 'start'}–${nHi ?? 'end'}°`);
  }
  if (excludedChanged) {
    parts.push(excluded.length ? `Excluded ${excluded.map(([lo, hi]) => `${lo}–${hi}`).join(', ')}°` : 'Cleared excluded ranges');
  }

  const background = {};
  // A manual curve stays unless a degree is chosen ("Reset to automatic" lives in the curve panel).
  if (!(manual && terms === null)) background.degree = terms;
  background.excluded_ranges = excluded;
  if (replaceExcluded && excludedChanged) background.replace_excluded_ranges = true;
  if (wminChanged) background.wmin = nLo;
  if (wmaxChanged) background.wmax = nHi;
  return { background, label: parts.join('; ') };
}

export const BASELINE_LABEL = 'Baseline (current code)';

/** True when `sel` is a fast Add-phase version (base phases fixed): a quick check, not a final fit. */
export function isQuickCheck(versions = [], sel) {
  const parsed = parseSelection(sel);
  if (!parsed || typeof parsed !== 'object') return false;
  return (versions || []).some(item => item.version === parsed.version && item.refine_mode === 'fast');
}

/**
 * Quick-refine body that refines every phase of quick check `n` again (its full fit). The quick
 * check is removed once refined, so the label repeats what it did instead of naming it.
 */
export function refineAllRequest(n, versions = []) {
  const quickLabel = (versions || []).find(item => item.version === n)?.label;
  return { base: `version:${n}`, origin: 'refine_all', label: refinedLabel(quickLabel) };
}

/** "Added Fe2O3" -> "Added Fe2O3, all phases refined"; plain "All phases refined" without one ("Added X · all phases refined" read too). */
export function refinedLabel(quickLabel) {
  const text = String(quickLabel || '').replace(/(?:\s*·|,)\s*all phases refined$/i, '').trim();
  return text ? `${text}, all phases refined` : 'All phases refined';
}

export const QUICK_CHECK_HINT = 'Preliminary fit (base phases fixed; Rwp and wt% approximate)';

/** Why an action is unavailable on a quick check (adopt, report, export, further changes). */
export const REFINE_ALL_FIRST = 'Refine all phases first';

/**
 * Selection the full fit made from quick check `n` is compared with: the quick check's own base
 * (the quick check itself is removed by the server once refined), mapped through `comparisonBase`.
 */
export function refineAllBase(versions = [], n) {
  const row = (versions || []).find(item => item.version === n);
  const base = formatSelection(row?.origin?.base ?? 'best') ?? 'best';
  return comparisonBase(base, versions, null);
}

/** True when `sel` names a version that is not in the (loaded, non-empty) `versions` list. */
export function versionGone(versions = [], sel) {
  const parsed = parseSelection(sel);
  if (!parsed || typeof parsed !== 'object' || !(versions || []).length) return false;
  return !versions.some(item => item.version === parsed.version);
}

/**
 * Where to go when version `n` disappeared: the full fit that replaced it (`replaces: n`, or a
 * refine_all made from it), otherwise the best fit.
 */
export function replacementOf(versions = [], n) {
  const found = [...(versions || [])].sort((a, b) => b.version - a.version).find(item => item.replaces === n
    || (item.origin?.kind === 'refine_all' && formatSelection(item.origin?.base ?? null) === `version:${n}`));
  return found ? `version:${found.version}` : 'best';
}

/**
 * Message after a finished quick job: a duplicate request (`reused`) only opens the existing
 * version; otherwise the new version is announced with its Rwp.
 */
export function versionReadyText(n, job = {}, rwp = null) {
  if (job?.reused) return `Identical to v${n}; opened existing version.`;
  return `Version v${n} ready${finite(rwp) ? ` (Rwp ${Number(rwp).toFixed(2)} %)` : ''}`;
}

const samePhaseRef = (a, b) => a === b || (/_\((?:cod|mp|icsd)_/.test(String(a || '')) && withoutVariant(a) === withoutVariant(b));

/**
 * Whether reference `ref` is already in the displayed fit (`{label: 'In this fit'}`) or was added
 * by an existing version (`{label: 'In vN', version: N}`, newest first); `null` when it is new.
 */
export function existingPhase(ref, displayedPhases = [], versions = []) {
  if (!ref) return null;
  if ((displayedPhases || []).some(name => samePhaseRef(name, ref))) return { label: 'In this fit', version: null };
  const found = [...(versions || [])].filter(item => item.version > 1)
    .sort((a, b) => b.version - a.version)
    .find(item => (item.origin?.added || []).some(name => samePhaseRef(name, ref)));
  return found ? { label: `In v${found.version}`, version: found.version } : null;
}

/** Quick-refine body that re-runs the stored automatic result (v1) with today's code. */
export function baselineRequest() {
  return { base: 'best', controls: {}, origin: 'manual', label: BASELINE_LABEL };
}

/** The stored baseline version (v1 re-refined with today's code), or `null`. */
export function baselineVersion(versions = []) {
  return (versions || []).find(item => item.version > 1 && item.label === BASELINE_LABEL) || null;
}

/**
 * Selection used as "the original fit" in comparisons and deltas: the baseline version when it
 * exists (same code as the new version), otherwise the stored automatic result. `self` is the
 * version being compared (the baseline itself is compared with 'best').
 */
export function comparisonBase(sel, versions = [], self = null) {
  const parsed = parseSelection(sel);
  if (parsed !== 'best') return sel;
  const baseline = baselineVersion(versions);
  return baseline && baseline.version !== self ? `version:${baseline.version}` : 'best';
}

/**
 * `comparisonBase` for the delta strip of a version: a base that no longer exists (a replaced
 * quick check, a deleted version) falls back to the best fit instead of a missing version.
 */
export function availableComparisonBase(sel, versions = [], self = null) {
  const wanted = formatSelection(sel ?? 'best') ?? 'best';
  return comparisonBase(versionGone(versions, wanted) ? 'best' : wanted, versions, self);
}

/** True when the first re-refinement should be preceded by a silent baseline job. */
export function needsBaseline(baselineStale, versions = [], body = {}) {
  if (!baselineStale || baselineVersion(versions)) return false;
  if (body?.label === BASELINE_LABEL) return false;
  return parseSelection(body?.base ?? 'best') === 'best';
}

/**
 * Option groups for the fit selector (Best fit / Candidates / Versions); values are selections:
 * 'best', a candidate source index or 'version:n'. Used by the fit modal, the compare window and
 * (with `adoptable`, which leaves out quick checks) the adopted-fit select. A quick check that is
 * the `current` (legacy adopted) choice stays listed there as a readable, disabled option.
 */
/** Why a version is not offered for adoption (`adoptable: false` from the server). */
export const NOT_ADOPTABLE = 'cell not determined, cannot be adopted';

export function selectOptionGroups(allResults = [], versions = [], { adoptable = false, current = null } = {}) {
  const currentSel = formatSelection(current);
  const legacy = item => adoptable && item.refine_mode === 'fast';
  const shown = (versions || []).filter(item => item.version > 1 && (!legacy(item) || `version:${item.version}` === currentSel));
  // A saved choice whose version was deleted stays readable instead of showing `version:N`.
  const gone = adoptable && versionGone(versions, currentSel)
    ? [{ value: currentSel, label: `${selectionLabel(currentSel, { versions })} — adopt another fit`, disabled: true }] : [];
  // A fit is listed once: the candidate that is the automatic fit (v1's Rwp) is v1 above.
  const v1Rwp = (versions || []).find(item => item.version === 1)?.rwp;
  const v1Index = v1Rwp == null ? -1 : (allResults || []).findIndex(r => r.rwp === v1Rwp);
  const candidates = (allResults || []).flatMap((r, i) => [
    ...(i === v1Index ? [] : [{ value: r.source_index ?? i, label: `C${i + 1}${rwpSuffix(r.rwp)}` }]),
    // the same phases refined with another database record, right after their candidate
    ...referenceVariants(r).map(m => ({
      value: m.source_index,
      label: `${mergedLabel(i + 1, m)}${rwpSuffix(m.rwp)}`,
    })),
  ]);
  return [
    { label: 'Automatic', options: [{ value: 'best', label: 'v1 (automatic fit)' }] },
    ...(candidates.length ? [{ label: 'Fits', options: candidates }] : []),
    ...(shown.length ? [{ label: 'Versions',
      options: shown.map(item => (legacy(item)
        ? { value: `version:${item.version}`, label: `v${item.version} (quick check)`, disabled: true }
        : adoptable && item.adoptable === false && `version:${item.version}` !== currentSel
          ? { value: `version:${item.version}`, label: `v${item.version} (${NOT_ADOPTABLE})`, disabled: true }
        : { value: `version:${item.version}`,
          label: `v${item.version} — ${versionLabel(item, versions) || 'Re-refinement'}${rwpSuffix(item.rwp)}` })) }] : []),
    ...(gone.length ? [{ label: 'Deleted', options: gone }] : []),
  ];
}

/** Tag text for the results list / review panel. `null` for 'best' and unset. */
export function adoptedTag(selection) {
  const parsed = parseSelection(selection);
  if (parsed === null || parsed === 'best') return null;
  if (typeof parsed === 'number') return `fit ${parsed + 1} adopted`;
  return `v${parsed.version} adopted`;
}

function durationText(seconds, min = 1) {
  const s = Math.max(min, Math.round(Number(seconds) || 0));
  if (s < 90) return `${s} s`;
  return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
}

/** Rounded total for an estimate: `about 40 s` / `about 3 min`. */
function aboutText(seconds) {
  const s = Math.max(1, Math.round(seconds));
  return s < 90 ? `about ${s} s` : `about ${Math.round(s / 60)} min`;
}

/** `2026-10-25 09:02, 51 min` for the run row of a task (`start` as stored, `runtime` in s). */
export function runText(start, runtime) {
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(String(start || ''));
  const when = match ? `${match[1]} ${match[2]}` : String(start || '');
  if (!finite(runtime)) return when || '—';
  const s = Math.max(0, Math.round(Number(runtime)));
  const length = s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min`
    : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
  return when ? `${when}, ${length}` : length;
}

/** Version label in the progressive form while the job runs ("Added X" → "Adding X"). */
export function progressLabel(label) {
  const text = String(label || '');
  // "Added X, all phases refined" (" · " before) is the full fit of a quick check: nothing is being added.
  const refined = text.match(/^(.*?)(?:\s*·|,)\s*all phases refined$/i);
  if (refined) return refined[1] ? `Refining all phases (${refined[1]})` : 'Refining all phases';
  if (/^all phases refined$/i.test(text)) return 'Refining all phases';
  for (const [done, doing] of [['Added ', 'Adding '], ['Removed ', 'Removing '], ['Swapped ', 'Swapping ']]) {
    if (text.startsWith(done)) return doing + text.slice(done.length);
  }
  return text;
}

/**
 * Queue text or total-time estimate of a quick job record. Queued: the job in front and how long
 * it has run. Running: nothing without a comparable estimate (`eta_s` null), `about N s in total`
 * while within it and `taking longer than usual` once `elapsed_s` exceeds it. Never a countdown.
 */
export function etaText(job) {
  if (!job) return '';
  if (job.status === 'queued') {
    // `ahead` = jobs in front of this one; older records only have the 1-based `position`.
    const ahead = finite(job.ahead) ? Number(job.ahead) : Math.max(0, Number(job.position || 0) - 1);
    if (ahead <= 0) return 'Starting…';
    if (!job.ahead_label) return `Queued (${ahead} ahead)`;
    // Name the job in front (often the silent baseline re-refinement) and how long it has run.
    const ran = finite(job.ahead_elapsed_s) && Number(job.ahead_elapsed_s) > 0 ? ` (running ${durationText(job.ahead_elapsed_s)})` : '';
    const more = ahead > 1 ? ` + ${ahead - 1} more` : '';
    return `Waiting for ${job.ahead_label}${ran}${more}`;
  }
  if (job.status !== 'running' || !finite(job.eta_s) || Number(job.eta_s) <= 0) return '';
  const elapsed = finite(job.elapsed_s) ? Number(job.elapsed_s) : 0;
  if (elapsed > Number(job.eta_s)) return 'taking longer than usual';
  return `${aboutText(job.eta_s)} in total`;
}

/**
 * What the progress strip shows for a quick job, with exactly one time value per state.
 * `elapsed` is the live running time in seconds. Returns `{stage, time, note, percent, basis}`:
 * `time` is empty while queued (the queue text carries the only time), `percent` is `null` for
 * the indeterminate bar (no estimate, or past it) and `basis` explains the estimate.
 */
export function progressView(job, elapsed = 0) {
  if (!job) return null;
  if (job.status === 'starting') return { stage: 'Starting…', time: '', note: '', percent: null, basis: null };
  if (job.status === 'queued') return { stage: etaText(job) || 'Queued', time: '', note: '', percent: null, basis: null };
  const eta = finite(job.eta_s) && Number(job.eta_s) > 0 ? Number(job.eta_s) : null;
  const n = finite(job.eta_n) ? Number(job.eta_n) : 0;
  return {
    stage: job.stage || 'Working',
    time: durationText(elapsed, 0),
    note: etaText({ ...job, elapsed_s: elapsed }),
    percent: eta !== null && elapsed <= eta ? Math.round((elapsed / eta) * 100) : null,
    basis: eta !== null && n > 0 ? `Estimate from ${n} similar earlier run${n === 1 ? '' : 's'}` : null,
  };
}

export const NEAR_RWP_RATIO = 1.2;

/**
 * wt% of each compound (by formula, polymorphs together) across the candidates whose Rwp is
 * within `ratio` of the best one: `{formula: {min, max, n}}`. The ± of one fit hides how much
 * the amount depends on which phase model was chosen; this shows it. Only formulas found in at
 * least two such candidates are returned.
 */
export function weightSpread(allResults = [], ratio = NEAR_RWP_RATIO) {
  const rwps = (allResults || []).map(item => Number(item?.rwp)).filter(Number.isFinite);
  if (!rwps.length) return {};
  const limit = Math.min(...rwps) * ratio;
  const spread = {};
  (allResults || []).filter(item => Number(item?.rwp) <= limit).forEach(item => {
    Object.entries(item.weight_percent || {}).forEach(([name, value]) => {
      if (!Number.isFinite(Number(value))) return;
      const key = formulaOfPhase(name);
      const entry = spread[key] || (spread[key] = { min: Infinity, max: -Infinity, n: 0 });
      entry.min = Math.min(entry.min, Number(value));
      entry.max = Math.max(entry.max, Number(value));
      entry.n += 1;
    });
  });
  return Object.fromEntries(Object.entries(spread).filter(([, entry]) => entry.n >= 2));
}

/**
 * Tab-separated phase table of one fit for the clipboard (spreadsheets, lab notebooks): phase,
 * space group, wt%, ± e.s.d. (two decimals, as on screen). A Le Bail phase has no amount.
 */
export function phaseTableTsv(phases = [], { details = {}, symbolOf = () => null } = {}) {
  const rows = (phases || []).map(name => {
    const row = details?.[name] || {};
    const record = (phases || []).filter(other => identityOf(other) === identityOf(name)).length > 1 ? databaseIdOf(name) : null;
    const amount = row.le_bail ? 'Le Bail' : finite(row.weight_percent) ? Number(row.weight_percent).toFixed(2) : '';
    return [[displayFormula(name), record].filter(Boolean).join(' '), plainSpaceGroup(symbolOf(name), spacegroupOfPhase(name)),
      amount, finite(row.weight_esd_percent) && !row.le_bail ? Number(row.weight_esd_percent).toFixed(2) : ''];
  });
  return [['Phase', 'Space group', 'wt%', '± e.s.d.'], ...rows].map(cells => cells.join('\t')).join('\n');
}

/**
 * Label of a version that only changes the refinement controls, naming the change:
 * `Controls: preferred orientation (spherical harmonics, order 4), lattice ±2 %`. `null` when nothing changes.
 */
export function controlsLabel(controls = {}) {
  const parts = [];
  if (controls.orientation === 'isotropic') parts.push('no preferred orientation');
  else if (/^SPHAR\d+$/.test(controls.orientation || '')) parts.push(`preferred orientation (spherical harmonics, order ${controls.orientation.slice(5)})`);
  if (controls.lattice === 'fixed') parts.push('lattice fixed to the reference');
  else if (controls.lattice === 'refine') parts.push(`lattice ±${controls.lattice_percent} %`);
  if (controls.peak_width === 'refine') parts.push('sample broadening refined');
  else if (controls.peak_width === 'instrument_only') parts.push('instrument broadening only');
  return parts.length ? clip(`Controls: ${parts.join(', ')}`) : null;
}

const onOff = value => (value ? 'on' : 'off');
// The settings a retry plan changes, named as on the Submit form.
const RETRY_SETTINGS = {
  use_cod: value => `COD: ${onOff(value)}`,
  use_mp: value => `Materials Project: ${onOff(value)}`,
  max_mp_structures: value => `Materials Project structures: ${Number(value)}`,
  candidate_prefilter: value => `Candidate pre-filter: ${onOff(value)}`,
  screening_timeout_s: value => `Reference screening limit: ${Number(value)} s`,
  max_analysis_minutes: value => `Maximum analysis time: ${Number(value)} min`,
  refinement_controls: value => (controlsLabel(value) || 'Controls: as before').replace(/^Controls: /, 'Refinement controls: '),
};

/** One line per change of a retry plan (`{use_cod: true, max_mp_structures: 300}`): `COD: on`, … */
export function retryChangeLines(changes) {
  return Object.entries(changes && typeof changes === 'object' ? changes : {}).map(([key, value]) => {
    if (RETRY_SETTINGS[key]) return RETRY_SETTINGS[key](value);
    const name = key.replace(/_/g, ' ');
    return `${name.charAt(0).toUpperCase()}${name.slice(1)}: ${value !== null && typeof value === 'object' ? JSON.stringify(value) : value}`;
  });
}

/**
 * `wt% ± e.s.d.` rounded to the precision of the e.s.d. (at least one decimal, at most four): the
 * report's rule (`report.builder.weight_text`), so page and report print the same digits. Without
 * an e.s.d. one decimal, and a lone phase reads `100`. `bare`: the amount alone, with the same digits.
 */
export function weightText(weight, esd, { bare = false } = {}) {
  if (!finite(weight)) return '—';
  const value = Number(weight);
  if (!finite(esd) || Number(esd) < 0) return value === 100 ? '100' : value.toFixed(1);
  const error = Number(esd);
  const decimals = error > 0 ? Math.max(1, Math.min(4, -Math.floor(Math.log10(error)))) : 1;
  return bare ? value.toFixed(decimals) : `${value.toFixed(decimals)} ± ${error.toFixed(decimals)}`;
}
