import assert from 'node:assert/strict';
import {
  MAX_SERIES_FILES, availableLatticeParameters, fitTraces, hasActiveItems, latticeTraces, phaseLabels, phaseTraces,
  progress, plotlyPhaseLabel, quantityLabel, readSeriesFigure, seriesFigureHref, seriesPreviewRows, taskIds,
  tasksWithoutFit, writeSeriesFigure, xAxis,
} from '../src/dara/server/ui/src/components/seriesTrends.mjs';

const lattice = (a, esd) => ({ a: { value: a, esd }, c: { value: a * 1.6, esd: esd * 2 } });
const zno = (wt, esd, a) => ({ name: 'ZnO_186_(cod_1)-0', label: 'Zincite, ZnO', weight_percent: wt, weight_esd_percent: esd, lattice: lattice(a, 0.0001) });
const item = (id, order, value, state, phases, extra = {}) => ({
  task_id: id, name: `s${id}`, order,
  variable: value === null ? null : { raw: `${value}C`, value, unit: '°C' },
  state, summary: phases === null ? null : { schema: 2, final_rwp: 7 + id, best_rwp: 6 + id, gof: 2 + id / 10, phases, ...extra },
});

const items = [
  item(11, 0, 300, 'COMPLETED', [zno(90, 0.5, 3.25), { name: 'Z', label: 'Zn2SiO4', weight_percent: 10, weight_esd_percent: 0.4 }]),
  item(12, 1, 500, 'COMPLETED', [zno(100, 0.2, 3.26)]),
  item(13, 2, 700, 'RUNNING', null),
];

// --- x axis ----------------------------------------------------------------------
let axis = xAxis(items);
assert.deepEqual(axis.values, [300, 500, 700]);
assert.equal(axis.title, 'Temperature (°C)', 'the quantity with its unit');
assert.equal(axis.unit, '°C');
assert.equal(plotlyPhaseLabel('Fe2O3, R-3c'), 'Fe<sub>2</sub>O<sub>3</sub>, <i>R</i><span style="text-decoration:overline">3</span><i>c</i>');
assert.equal(plotlyPhaseLabel('Fe2O3, R3\u0304c'), 'Fe<sub>2</sub>O<sub>3</sub>, <i>R</i><span style="text-decoration:overline">3</span><i>c</i>', 'overbar combining mark in input matches space group regex');
assert.equal(plotlyPhaseLabel('Fe2O3 · R-3c'), 'Fe<sub>2</sub>O<sub>3</sub>, <i>R</i><span style="text-decoration:overline">3</span><i>c</i>', 'an old " · " label reads too');
assert.equal(plotlyPhaseLabel('Zincite, ZnO'), 'Zincite, ZnO', 'a mineral name stays as written');
assert.equal(plotlyPhaseLabel('V3.8366O9.74788, Pmmn'), 'V<sub>3.837</sub>O<sub>9.748</sub>, <i>Pmmn</i>', 'amounts rounded as in the tables');
assert.equal(plotlyPhaseLabel('ZnO2 #2'), 'ZnO<sub>2</sub> #2', 'the number of a second entry is not an amount');
assert.equal(plotlyPhaseLabel('<b>x</b> & y'), '&lt;b&gt;x&lt;/b&gt; &amp; y', 'markup in a name is shown as typed');
assert.equal(axis.usesVariable, true);
assert.equal(axis.dtick, undefined, 'a variable axis keeps automatic ticks');
assert.equal(quantityLabel('°C'), 'Temperature (°C)');
assert.equal(quantityLabel('min'), 'Time (min)');
assert.equal(quantityLabel('rpm'), 'Variable (rpm)');
const noVariable = xAxis([item(1, 0, null, 'COMPLETED', []), item(2, 1, 5, 'COMPLETED', [])]);
assert.deepEqual(noVariable.values, [1, 2]);
assert.equal(noVariable.title, 'Sample order');
assert.equal(noVariable.dtick, 1, 'whole-number ticks on the order axis');
assert.equal(xAxis(Array.from({ length: 30 }, (_, index) => item(index + 1, index, null, 'COMPLETED', []))).dtick, 3);
// An unfinished item without a variable does not force the order axis.
const partial = xAxis([item(1, 0, 10, 'COMPLETED', []), item(2, 1, null, 'READY', null)]);
assert.equal(partial.usesVariable, true);
assert.equal(xAxis([]).title, 'Sample order');
assert.equal(xAxis(undefined).values.length, 0);

// --- phases ----------------------------------------------------------------------
const traces = phaseTraces(items);
assert.deepEqual(traces.map(trace => trace.label), ['Zincite, ZnO', 'Zn2SiO4']);
assert.deepEqual(traces[0], { label: 'Zincite, ZnO', x: [300, 500], y: [90, 100], err: [0.5, 0.2] });
// A phase missing from one sample is a gap (null), never a zero.
assert.deepEqual(traces[1], { label: 'Zn2SiO4', x: [300, 500], y: [10, null], err: [0.4, null] });
assert.deepEqual(phaseLabels(items), ['Zincite, ZnO', 'Zn2SiO4']);
// Merge by label across different reference names, with a name fallback.
const merged = phaseTraces([
  item(1, 0, 1, 'COMPLETED', [{ name: 'A_1', label: 'Anatase', weight_percent: 5 }]),
  item(2, 1, 2, 'COMPLETED', [{ name: 'A_2', label: 'Anatase', weight_percent: 6 }, { name: 'Raw_name', weight_percent: 7 }]),
]);
assert.deepEqual(merged.map(trace => trace.label), ['Anatase', 'Raw_name']);
assert.deepEqual(merged[0].y, [5, 6]);
assert.deepEqual(merged[1].y, [null, 7]);
// Schema-1 summaries have no phases.
assert.deepEqual(phaseTraces([{ task_id: 1, order: 0, state: 'COMPLETED', summary: { schema: 1 } }]), []);
// Two database entries of one non-stoichiometric phase (same space group, close composition) are one trace.
const vanadia = (name, label, wt) => ({ name, label, weight_percent: wt, lattice: lattice(11.5, 0.001) });
const variants = [
  item(1, 0, 1, 'COMPLETED', [vanadia('V3.8366O9.74788_59_(cod_1)-0', 'V3.8366O9.74788, Pmmn', 40)]),
  item(2, 1, 2, 'COMPLETED', [vanadia('V3.5206O9.64556_59_(cod_2)-0', 'V3.5206O9.64556, Pmmn', 50)]),
  item(3, 2, 3, 'COMPLETED', [vanadia('V3.5206O9.64556_59_(cod_2)-0', 'V3.5206O9.64556, Pmmn', 60)]),
];
assert.deepEqual(phaseTraces(variants).map(trace => [trace.label, trace.y]), [['V3.8366O9.74788, Pmmn', [40, 50, 60]]]);
assert.deepEqual(latticeTraces(variants, 'V3.8366O9.74788, Pmmn', 'a').y, [11.5, 11.5, 11.5], 'the lattice plot follows the same phase');
// One formula in two known space groups is two phases; a multiple of the formula and a name without a space group join.
const titania = phaseTraces([
  item(1, 0, 1, 'COMPLETED', [{ name: 'TiO2_141_(cod_1)-0', label: 'Anatase, TiO2', weight_percent: 70 }, { name: 'TiO2_136_(cod_2)-0', label: 'Rutile, TiO2', weight_percent: 30 }]),
  item(2, 1, 2, 'COMPLETED', [{ name: 'Ti2O4_136_(mp_3)-0', label: 'Rutile, Ti2O4', weight_percent: 80 }, { name: 'TiO2_141_(cod_1)-0', label: 'Anatase, TiO2', weight_percent: 20 }]),
  item(3, 2, 3, 'COMPLETED', [{ name: 'TiO2', label: 'TiO2', weight_percent: 100 }]),
]);
assert.deepEqual(titania.map(trace => [trace.label, trace.y]), [['Anatase, TiO2', [70, 20, 100]], ['Rutile, TiO2', [30, 80, null]]]);
// Close compositions in different space groups, and other elements, stay apart.
assert.equal(phaseTraces([
  item(1, 0, 1, 'COMPLETED', [{ name: 'Fe3O4_227_(cod_1)-0', label: 'Magnetite, Fe3O4', weight_percent: 100 }]),
  item(2, 1, 2, 'COMPLETED', [{ name: 'Fe2O3_167_(cod_2)-0', label: 'Hematite, Fe2O3', weight_percent: 60 }, { name: 'Mg(OH)2_164_(cod_3)-0', label: 'Brucite, Mg(OH)2', weight_percent: 40 }]),
]).length, 3);
// Two entries of one phase in the same task are two traces, the second one numbered.
const twice = phaseTraces([
  item(1, 0, 1, 'COMPLETED', [{ name: 'ZnO_186_(cod_1)-0', label: 'Zincite, ZnO', weight_percent: 60 }, { name: 'ZnO_186_(cod_2)-0', label: 'Zincite, ZnO', weight_percent: 40 }]),
  item(2, 1, 2, 'COMPLETED', [{ name: 'ZnO_186_(cod_1)-0', label: 'Zincite, ZnO', weight_percent: 100 }]),
]);
assert.deepEqual(twice.map(trace => [trace.label, trace.y]), [['Zincite, ZnO', [60, 100]], ['Zincite, ZnO #2', [40, null]]]);

// --- lattice ---------------------------------------------------------------------
assert.deepEqual(latticeTraces(items, 'Zincite, ZnO', 'a'), { label: 'Zincite, ZnO', parameter: 'a', x: [300, 500], y: [3.25, 3.26], err: [0.0001, 0.0001] });
const missingLattice = latticeTraces(items, 'Zn2SiO4', 'a');
assert.deepEqual(missingLattice.y, [null, null]);
assert.deepEqual(latticeTraces(items, 'Zincite, ZnO', 'beta').y, [null, null]);
assert.deepEqual(availableLatticeParameters(items, 'Zincite, ZnO'), ['a', 'c']);
assert.deepEqual(availableLatticeParameters(items, 'Zn2SiO4'), []);
assert.deepEqual(availableLatticeParameters(items, 'Unknown'), []);
const monoItems = [
  item(1, 0, 300, 'COMPLETED', [{ name: 'M_14', label: 'Mono', weight_percent: 100, lattice: {
    a: { value: 5.1, esd: 0.01 }, b: { value: 5.2, esd: 0.01 }, c: { value: 5.3, esd: 0.01 }, beta: { value: 99.5, esd: 0.1 },
  } }]),
  item(2, 1, 500, 'RUNNING', [{ name: 'M_14', label: 'Mono', weight_percent: 100, lattice: { alpha: { value: 90 } } }]),
];
assert.deepEqual(availableLatticeParameters(monoItems, 'Mono'), ['a', 'b', 'c', 'beta']);

// --- fit -------------------------------------------------------------------------
const fit = fitTraces(items);
assert.deepEqual(fit.x, [300, 500]);
assert.deepEqual(fit.rwp, [18, 19]);
assert.deepEqual(fit.gof.map(value => Math.round(value * 10) / 10), [3.1, 3.2]);
assert.deepEqual(fitTraces([item(1, 0, 1, 'COMPLETED', null)]).rwp, [null]);

// --- ids and progress ----------------------------------------------------------------
assert.deepEqual(taskIds(items), [11, 12, 13]);
assert.deepEqual(taskIds(items, { completedOnly: true }), [11, 12]);
assert.deepEqual(taskIds(undefined), []);
assert.equal(hasActiveItems(items), true);
assert.equal(hasActiveItems(items.slice(0, 2)), false);
assert.deepEqual(progress(items), { done: 2, total: 3 });
// Members the stacked figure leaves out: finished ones only (a running task is not "without a fit" yet).
assert.equal(tasksWithoutFit(items, [11, 12]), 0);
assert.equal(tasksWithoutFit(items, [11]), 1, 'a completed task without a usable result');
assert.equal(tasksWithoutFit([...items, item(14, 3, 900, 'FIZZLED', null), item(15, 4, 950, 'CANCELLED', null)], [11, 12]), 2);
assert.equal(tasksWithoutFit(undefined, []), 0);

// --- submit-page preview -----------------------------------------------------------
assert.equal(MAX_SERIES_FILES, 50);
assert.deepEqual(seriesPreviewRows({ unit: '°C', items: [
  { filename: 'b.xy', order: 1, variable: { raw: '500C', value: 500, unit: '°C' } },
  { filename: 'a.xy', order: 0, variable: { raw: '300C', value: 300, unit: '°C' } },
  { filename: 'c.xy', order: 2, variable: null },
] }), [
  { filename: 'a.xy', order: 1, variableText: '300 °C' },
  { filename: 'b.xy', order: 2, variableText: '500 °C' },
  { filename: 'c.xy', order: 3, variableText: '—' },
]);
assert.deepEqual(seriesPreviewRows(null), []);

// The stacked-pattern figure: all tasks need no list; the phases are always explicit.
assert.equal(seriesFigureHref('/api', 'ab c', { tasks: [1, 2], allTasks: [1, 2], phases: ['X_1_(cod_1)', 'Y_2'] }),
  '/api/series/ab%20c/figure.svg?phases=X_1_%28cod_1%29,Y_2');
assert.equal(seriesFigureHref('/api', 's', { tasks: [2], allTasks: [1, 2], phases: [], normalize: true, format: 'png', widthMm: 85, download: true }),
  '/api/series/s/figure.png?tasks=2&phases=&normalize=true&width_mm=85&download=true');
assert.equal(seriesFigureHref('/api', 's', { format: 'pdf' }), '/api/series/s/figure.pdf');
// A 2θ window appends tmin and tmax; an invalid range is omitted.
assert.equal(seriesFigureHref('/api', 's', { format: 'svg', range: [25, 45.25] }), '/api/series/s/figure.svg?tmin=25&tmax=45.25');
assert.equal(seriesFigureHref('/api', 's', { format: 'svg', range: [45, 25] }), '/api/series/s/figure.svg');
assert.equal(seriesFigureHref('/api', 's', { format: 'svg', range: null }), '/api/series/s/figure.svg');

// The figure choice of a series is remembered per series id, with the options it was made from.
const stored = new Map();
const storage = { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) };
assert.equal(readSeriesFigure(storage, 'abc'), null);
writeSeriesFigure(storage, 'abc', { tasks: [11], phases: ['ZnO_186'], normalize: true, labels: { 11: 'as made' } },
  { tasks: [{ task_id: 11, label: 'a' }, { task_id: 12, label: 'b' }], phases: [{ key: 'ZnO_186' }, { key: 'Zn2SiO4_148' }] });
assert.deepEqual(readSeriesFigure(storage, 'abc'), {
  figure: { tasks: [11], phases: ['ZnO_186'], normalize: true, labels: { 11: 'as made' } },
  known: { tasks: [{ task_id: 11 }, { task_id: 12 }], phases: [{ key: 'ZnO_186' }, { key: 'Zn2SiO4_148' }] },
});
assert.equal(readSeriesFigure(storage, 'other'), null, 'another series has its own choice');
// A chosen 2θ window is remembered alongside tasks, phases and labels.
writeSeriesFigure(storage, 'rng', { tasks: [11], phases: ['ZnO_186'], normalize: false, labels: {}, range: [25, 45] },
  { tasks: [{ task_id: 11 }], phases: [{ key: 'ZnO_186' }] });
assert.deepEqual(readSeriesFigure(storage, 'rng').figure.range, [25, 45]);
stored.set('dara-series-figure:abc', '{"tasks":"all"}');
assert.equal(readSeriesFigure(storage, 'abc'), null, 'a damaged entry is ignored');
assert.equal(readSeriesFigure(null, 'abc'), null, 'blocked storage');
writeSeriesFigure(null, 'abc', { tasks: [], phases: [] }, null);

console.log('series trend tests passed');
