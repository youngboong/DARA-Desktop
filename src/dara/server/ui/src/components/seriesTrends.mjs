// Pure helpers that turn the series detail payload into plot-ready arrays. Missing
// values stay ``null`` so Plotly draws a gap instead of a misleading zero.

import { tidyFormula } from './composition.mjs';
import { figureStylePairs } from './figureExport.mjs';
import { plotText } from './patternComparison.mjs';
import { ELEMENT_SYMBOLS } from './submitHelpers.mjs';
import { spaceGroupParts } from './versions.mjs';

export const LATTICE_PARAMETERS = ['a', 'b', 'c', 'alpha', 'beta', 'gamma'];
const ACTIVE_STATES = new Set(['READY', 'RUNNING', 'CANCELLING']);

const number = value => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
const isCompleted = item => item?.state === 'COMPLETED';
const phasesOf = item => (Array.isArray(item?.summary?.phases) ? item.summary.phases : []);

export const phaseKey = phase => phase?.label || phase?.name || '';

const SPACE_GROUP = /^[PIFCRAB][0-9abcdemn\-_/:₀-₉\u0304]+$/;

/**
 * A phase label ("Fe2O3, R-3c"; " · " in labels stored before) as Plotly text, written as the tables write it
 * (ChemicalFormula): formula amounts tidied and as subscripts, the space group as International Tables print it
 * (italic letters, screw subscripts, an overbar as a combining macron); a trailing " #2" keeps its digits.
 */
export function plotlyPhaseLabel(label) {
  const [, head, tail = ''] = /^([\s\S]*?)(\s[#(][\s\S]*)?$/.exec(String(label || ''));
  return head.split(/ · |, /).map(segment => {
    if (SPACE_GROUP.test(segment) && (/[0-9\-_/]/.test(segment) || segment.length >= 4)) {
      return spaceGroupParts(segment).map(part => (part.kind === 'italic' ? `<i>${plotText(part.text)}</i>`
        : part.kind === 'screw' ? `<sub>${plotText(part.text)}</sub>` : part.kind === 'bar' ? `<span style="text-decoration:overline">${plotText(part.text)}</span>`
          : plotText(part.text))).join('');
    }
    // A database record ("COD 1010912") and a name ("Bixbyite-type") stay as written.
    if (/\s/.test(segment) || /[a-z]{2}/.test(segment)) return plotText(segment);
    return plotText(tidyFormula(segment)).replace(/(\d+(?:\.\d+)?)/g, '<sub>$1</sub>');
  }).join(', ') + plotText(tail);
}

// The quantity a series variable's unit measures, for the axis title ("Temperature (°C)").
const QUANTITY = { '°C': 'Temperature', K: 'Temperature', min: 'Time', h: 'Time', s: 'Time', d: 'Time' };

/** A series variable by name with its unit: "Temperature (°C)"; "Variable (rpm)" for a unit of no known quantity. */
export const quantityLabel = unit => (unit ? `${QUANTITY[unit] || 'Variable'} (${unit})` : 'Variable');

/** Whether the page should keep polling. */
export const hasActiveItems = items => (items || []).some(item => ACTIVE_STATES.has(item?.state));

/** Task ids in series order, optionally only the finished ones. */
export function taskIds(items, { completedOnly = false } = {}) {
  return (items || []).filter(item => !completedOnly || isCompleted(item)).map(item => item.task_id);
}

/** Finished members (completed, failed or cancelled) that are not among `shownIds`, the tasks the stacked figure can draw. */
export function tasksWithoutFit(items, shownIds) {
  const shown = new Set(shownIds);
  return (items || []).filter(item => !ACTIVE_STATES.has(item?.state) && !shown.has(item?.task_id)).length;
}

/**
 * x values for every item: the parsed variable when every completed item has one, else order.
 * The order axis carries `dtick`, a whole-number tick step (Plotly would tick 1, 1.5, 2).
 */
export function xAxis(items) {
  const list = items || [];
  const completed = list.filter(isCompleted);
  const unit = list.map(item => item?.variable?.unit).find(Boolean);
  const useVariable = completed.length > 0 && completed.every(item => number(item.variable?.value) !== null);
  if (useVariable) {
    return {
      values: list.map(item => number(item.variable?.value)),
      title: quantityLabel(unit),
      unit: unit || '',
      usesVariable: true,
    };
  }
  return {
    values: list.map((item, index) => (number(item?.order) ?? index) + 1),
    title: 'Sample order',
    unit: '',
    usesVariable: false,
    dtick: Math.max(1, Math.ceil(list.length / 12)),
  };
}

const ELEMENTS = new Set(ELEMENT_SYMBOLS);
const AMOUNT = /([A-Z][a-z]?)(\d+(?:\.\d+)?)?/g;
const BRACKET = /\(([^()]*)\)(\d+(?:\.\d+)?)?/;
const amountOf = text => (text === undefined ? 1 : Number(text));
const gcd = (a, b) => (b ? gcd(b, a % b) : a);

// Element amounts of a formula ("Mg(OH)2", "V3.84O9.75"), or null for any other text.
function formulaAmounts(text) {
  let flat = String(text || '');
  // Innermost brackets first, their factor multiplied through.
  for (let group = BRACKET.exec(flat); group; group = BRACKET.exec(flat)) {
    const factor = amountOf(group[2]);
    const inner = group[1].replace(AMOUNT, (_, element, amount) => `${element}${amountOf(amount) * factor}`);
    flat = flat.slice(0, group.index) + inner + flat.slice(group.index + group[0].length);
  }
  if (!/^(?:[A-Z][a-z]?(?:\d+(?:\.\d+)?)?)+$/.test(flat)) return null;
  const amounts = new Map();
  for (const [, element, amount] of flat.matchAll(AMOUNT)) {
    if (!ELEMENTS.has(element)) return null;
    amounts.set(element, (amounts.get(element) || 0) + amountOf(amount));
  }
  return amounts;
}

// Composition and database space-group number of a reference name ("<formula>_<number>_(…)"), or
// null when the name does not start with a formula.
function phaseIdentity(name) {
  const [formula, group] = String(name || '').split('_');
  const amounts = formulaAmounts(formula);
  const values = amounts ? [...amounts.values()] : [];
  const total = values.reduce((sum, value) => sum + value, 0);
  if (!(total > 0)) return null;
  const whole = values.every(value => Math.abs(value - Math.round(value)) < 1e-8);
  const divisor = whole ? values.map(Math.round).reduce((a, b) => gcd(a, b)) : 1;
  return {
    // Whole amounts reduce to the smallest ones (Ti2O4 is TiO2); any other formula compares as written.
    formula: [...amounts].sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([element, value]) => `${element}${whole ? Math.round(value) / divisor : value}`).join(' '),
    fractions: new Map([...amounts].map(([element, value]) => [element, value / total])),
    group: /^\d+$/.test(group || '') ? Number(group) : null,
  };
}

// Largest difference in atom fraction between two database entries of one phase (VARIANT_AT_FRACTION of quick_rank.py).
const VARIANT_AT_FRACTION = 0.035;

// One phase across tasks, by the rule that groups the phases of the stacked figure on the server
// (`_one_phase` of series_router.py): the same reduced formula, unless both database space groups are
// known and differ (anatase and rutile stay two phases); or the same space group and a composition
// within the tolerance (two database entries of a non-stoichiometric phase).
function onePhase(a, b) {
  if (!a || !b) return false;
  if (a.formula === b.formula) return a.group === null || b.group === null || a.group === b.group;
  return a.group !== null && a.group === b.group && a.fractions.size === b.fractions.size
    && [...a.fractions].every(([element, fraction]) => Math.abs(fraction - b.fractions.get(element)) <= VARIANT_AT_FRACTION);
}

// The phases of the completed items as one group per phase, in order of appearance:
// `{label, phases: Map(item -> its phase)}`. A phase joins a group by `onePhase`, or by an equal label
// (names that hold no formula). Two phases of one task never share a group; a second group of one
// label is numbered ("ZnO #2").
function phaseGroups(items) {
  const groups = [];
  (items || []).filter(isCompleted).forEach(item => {
    phasesOf(item).forEach(phase => {
      const label = phaseKey(phase);
      if (!label) return;
      const identity = phaseIdentity(phase.name);
      let group = groups.find(candidate => !candidate.phases.has(item)
        && (candidate.label === label || onePhase(identity, candidate.identity)));
      if (!group) {
        group = { label, identity, phases: new Map() };
        groups.push(group);
      }
      group.phases.set(item, phase);
    });
  });
  const seen = new Map();
  return groups.map(({ label, phases }) => {
    const count = (seen.get(label) || 0) + 1;
    seen.set(label, count);
    return { label: count > 1 ? `${label} #${count}` : label, phases };
  });
}

/** One trace per phase (see `phaseGroups`): weight percent with its e.s.d. over the completed items. */
export function phaseTraces(items) {
  const list = (items || []).filter(isCompleted);
  const { values } = xAxis(items);
  const xs = new Map((items || []).map((item, index) => [item, values[index]]));
  return phaseGroups(items).map(({ label, phases }) => ({
    label,
    x: list.map(item => xs.get(item)),
    // A phase missing from one sample is a gap, never a zero.
    y: list.map(item => number(phases.get(item)?.weight_percent)),
    err: list.map(item => number(phases.get(item)?.weight_esd_percent)),
  }));
}

/** Phases available for the lattice plot, in first-seen order. */
export function phaseLabels(items) {
  return phaseTraces(items).map(trace => trace.label);
}

/** Lattice parameters with at least one reported value for `label` across completed items. */
export function availableLatticeParameters(items, label) {
  if (!label) return [];
  const list = (items || []).filter(isCompleted);
  const phases = phaseGroups(items).find(group => group.label === label)?.phases;
  if (!phases) return [];
  return LATTICE_PARAMETERS.filter(param =>
    list.some(item => number(phases.get(item)?.lattice?.[param]?.value) !== null));
}

/** Lattice parameter (value and e.s.d.) of one phase (a label of `phaseLabels`) across the completed items. */
export function latticeTraces(items, label, parameter) {
  const list = (items || []).filter(isCompleted);
  const { values } = xAxis(items);
  const xs = new Map((items || []).map((item, index) => [item, values[index]]));
  const phases = phaseGroups(items).find(group => group.label === label)?.phases;
  const entries = list.map(item => phases?.get(item)?.lattice?.[parameter]);
  return {
    label,
    parameter,
    x: list.map(item => xs.get(item)),
    y: entries.map(entry => number(entry?.value)),
    err: entries.map(entry => number(entry?.esd)),
  };
}

/** Rwp and GOF over the completed items. */
export function fitTraces(items) {
  const list = (items || []).filter(isCompleted);
  const { values } = xAxis(items);
  const xs = new Map((items || []).map((item, index) => [item, values[index]]));
  return {
    x: list.map(item => xs.get(item)),
    rwp: list.map(item => number(item.summary?.final_rwp ?? item.summary?.best_rwp)),
    gof: list.map(item => number(item.summary?.gof)),
  };
}

/** {done, total} progress for the header. */
export function progress(items) {
  const list = items || [];
  return { done: list.filter(item => item?.state === 'COMPLETED').length, total: list.length };
}

export const MAX_SERIES_FILES = 50;

/** Rows for the submit-page preview table, in series order (1-based). */
export function seriesPreviewRows(preview) {
  const items = Array.isArray(preview?.items) ? preview.items : [];
  return [...items]
    .sort((a, b) => a.order - b.order)
    .map(item => ({
      filename: item.filename,
      order: item.order + 1,
      variableText: item.variable ? `${item.variable.value} ${item.variable.unit}` : '—',
    }));
}

const validFigureRange = range => (Array.isArray(range) && range.length === 2
  && Number.isFinite(Number(range[0])) && Number.isFinite(Number(range[1])) && Number(range[1]) > Number(range[0])
  ? [Number(range[0]), Number(range[1])] : null);

/**
 * URL of the series' stacked-pattern figure (`format` png/svg/pdf, `widthMm` 170 or 85). `tasks`:
 * the selected task ids, left out when all `allTasks` are selected; `phases`: the selected phase
 * keys (always sent, so an empty selection draws no strips); `download` asks for an attachment;
 * `style` the figure's look (`figureStyle` of figureExport.mjs); `range` optional `[tmin, tmax]`.
 */
export function seriesFigureHref(api, seriesId, {
  tasks, allTasks, phases, normalize = false, format = 'svg', widthMm = 170, download = false, style = null, labels = null, range = null,
}) {
  const query = new URLSearchParams();
  if (tasks && allTasks && tasks.length !== allTasks.length) query.set('tasks', tasks.join(','));
  if (phases) query.set('phases', phases.join(','));
  if (normalize) query.set('normalize', 'true');
  const named = Object.fromEntries(Object.entries(labels || {}).filter(([, text]) => String(text || '').trim()));
  if (Object.keys(named).length) query.set('labels', JSON.stringify(named));
  const bounds = validFigureRange(range);
  if (bounds) {
    query.set('tmin', String(Number(bounds[0].toFixed(2))));
    query.set('tmax', String(Number(bounds[1].toFixed(2))));
  }
  if (widthMm !== 170) query.set('width_mm', String(widthMm));
  if (style) figureStylePairs(style).forEach(([name, value]) => query.set(name, value));
  if (download) query.set('download', 'true');
  const text = query.toString().replace(/%2C/g, ',');
  return `${api}/series/${encodeURIComponent(seriesId)}/figure.${format}${text ? `?${text}` : ''}`;
}

const seriesFigureKey = seriesId => `dara-series-figure:${seriesId}`;

/**
 * The stacked figure of a series as last chosen in this browser (`storage`: localStorage, or null
 * when blocked): `{figure, known}`, or null without a stored choice. `known` holds the tasks and
 * phases the choice was made from, so that tasks completed since can be told from deselected ones.
 */
export function readSeriesFigure(storage, seriesId) {
  try {
    const stored = JSON.parse(storage?.getItem(seriesFigureKey(seriesId)) || 'null');
    if (![stored?.tasks, stored?.phases, stored?.knownTasks, stored?.knownPhases].every(Array.isArray)) return null;
    const range = validFigureRange(stored.range);
    return {
      figure: {
        tasks: stored.tasks,
        phases: stored.phases,
        normalize: stored.normalize === true,
        labels: stored.labels && typeof stored.labels === 'object' ? stored.labels : {},
        ...(range ? { range } : {}),
      },
      known: { tasks: stored.knownTasks.map(task_id => ({ task_id })), phases: stored.knownPhases.map(key => ({ key })) },
    };
  } catch (e) {
    return null;
  }
}

/** Stores the choice `figure` of a series made from `options` (`{tasks, phases}` of its figure options). */
export function writeSeriesFigure(storage, seriesId, figure, options) {
  try {
    const range = validFigureRange(figure.range);
    storage?.setItem(seriesFigureKey(seriesId), JSON.stringify({
      tasks: figure.tasks,
      phases: figure.phases,
      normalize: figure.normalize,
      labels: figure.labels || {},
      ...(range ? { range } : {}),
      knownTasks: (options?.tasks || []).map(task => task.task_id),
      knownPhases: (options?.phases || []).map(phase => phase.key),
    }));
  } catch (e) { /* private mode: the choice is not remembered */ }
}
