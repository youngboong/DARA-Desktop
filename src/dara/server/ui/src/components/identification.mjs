/** Identification results (search-match phases accepted without refinement): pure helpers. */

import { stateLabel } from './resultsList.mjs';

export const IDENTIFICATION = 'identification';

/** Whether a task payload (or a results-list summary) is an identification without refinement. */
export const isIdentification = data => data?.analysis_mode === IDENTIFICATION;

const finite = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));

/** Observed peaks the Peaks tab lists without a phase (`observed` − `assigned`), or null when unknown. */
export function unassignedPeaks(counts) {
  if (!counts || !finite(counts.observed) || !finite(counts.assigned)) return null;
  return Math.max(0, Number(counts.observed) - Number(counts.assigned));
}

/** "All 22 peaks assigned" / "87 of 95 peaks assigned" (the Peaks tab's list), or null when unknown. */
export function peakStatusText(counts) {
  const open = unassignedPeaks(counts);
  if (open === null || !Number(counts.observed)) return null;
  const observed = Number(counts.observed);
  const peaks = `peak${observed === 1 ? '' : 's'}`;
  return open ? `${observed - open} of ${observed} ${peaks} assigned` : `All ${observed} ${peaks} assigned`;
}

/** "2 phases found". */
export const phasesFoundText = phases => `${(phases || []).length} phase${(phases || []).length === 1 ? '' : 's'} found`;

/** Median of the finite values, or null. */
export function median(values) {
  const sorted = values.filter(finite).map(Number).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** `{phase: {median, n}}`: the median Scherrer size (nm) of each phase over its peaks with a size. */
export function scherrerByPhase(rows) {
  const sizes = {};
  (rows || []).forEach(row => {
    if (!row?.phase || !finite(row.size_nm)) return;
    (sizes[row.phase] = sizes[row.phase] || []).push(Number(row.size_nm));
  });
  return Object.fromEntries(Object.entries(sizes).map(([phase, list]) => [phase, { median: median(list), n: list.length }]));
}

/** "46 nm" (median, rounded) or "—". */
export const sizeText = entry => (entry && finite(entry.median) ? `${Math.round(entry.median)} nm` : '—');

/** "56.0" (RIR wt%) or null when the phase has none. */
export const rirText = value => (finite(value) ? Number(value).toFixed(1) : null);

/**
 * RIR amounts are given only when every phase has one: the others normalised to 100 % would
 * overstate them. `withheld`: some phase has none (`complete` false, or other phases have one);
 * `missing`: the phases the amounts tell apart as having none (none when no phase has one).
 */
export function rirAmounts(phases, complete) {
  const list = phases || [];
  const missing = list.filter(row => !finite(row.rir_weight_percent));
  const shown = list.length > 0 && !missing.length;
  const partial = missing.length < list.length;
  return { shown, withheld: !shown && (partial || complete === false), missing: partial ? missing : [] };
}

const listText = names => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** "RIR amounts are not given: MnO2 has no usable RIR line." (no names: not every phase has one). */
export function rirWithheldText(names) {
  if (!names?.length) return 'RIR amounts are not given: not every phase has a usable RIR line.';
  return `RIR amounts are not given: ${listText(names)} ${names.length === 1 ? 'has' : 'have'} no usable RIR line.`;
}

/**
 * Review marks of a matched phase from the numbers its row shows: a lattice shift of 1.0 % or more
 * (as printed, one decimal; the search allows ±2 %) or fewer than half of its strong peaks matched.
 */
export function verifyMarks(row) {
  const marks = [];
  const shift = (Number(row?.lattice_scale) - 1) * 100;
  if (finite(row?.lattice_scale) && Number(Math.abs(shift).toFixed(1)) >= 1) marks.push('large shift: verify');
  if (finite(row?.matched) && finite(row?.expected) && 2 * Number(row.matched) < Number(row.expected)) marks.push('few peaks matched: verify');
  return marks;
}

/** "Task 23 queued: Rietveld refinement of CuO, Mn3O4". */
export const refineQueuedText = (taskId, names) => `Task ${taskId} queued: Rietveld refinement of ${(names || []).join(', ')}`;

// A refinement that was cancelled or failed is none to open; a deleted one (MISSING) is left out silently.
const STOPPED = { CANCELLED: 'was cancelled', FIZZLED: 'failed' };
const PENDING = new Set(['READY', 'PENDING', 'RUNNING', 'CANCELLING']);

/** Entries of `refined_as` (`{task_id, status}`, oldest first; a bare id from an older server is one to open). */
const refinements = data => (Array.isArray(data?.refined_as) ? data.refined_as : [])
  .map(item => (item && typeof item === 'object' ? { id: Number(item.task_id), status: item.status ?? null } : { id: Number(item), status: null }))
  .filter(item => Number.isInteger(item.id));

/** Links of the refinements made from an identification that can be opened (completed or in progress), newest last. */
export const refinedTasks = data => refinements(data).filter(item => !STOPPED[item.status] && item.status !== 'MISSING').map(item => item.id);

/** Completed refinements made from an identification (including legacy bare ids with status null), oldest first. */
export const completedRefinements = data => refinements(data)
  .filter(item => item.status === 'COMPLETED' || item.status === null).map(item => item.id);

/** Queued or running refinements made from an identification: `[{id, status, text}]`, oldest first. */
export const pendingRefinements = data => refinements(data)
  .filter(item => PENDING.has(item.status))
  .map(item => ({ id: item.id, status: item.status, text: stateLabel(item.status).toLowerCase() }));

/** The newest refinement of an identification when it stopped: `{id, text}` ("was cancelled", "failed"), else null. */
export function stoppedRefinement(data) {
  const last = refinements(data).filter(item => item.status !== 'MISSING').slice(-1)[0];
  return last && STOPPED[last.status] ? { id: last.id, text: STOPPED[last.status] } : null;
}

/** Status of an identification: its phases come from peak matching; a Rietveld fit verifies them. */
export const NOT_VERIFIED = 'Peak matching only · not verified by a fit';

/**
 * Line of a phase-agreement item (GET /task/{id}/phase-agreement): the other task is the Rietveld
 * refinement on an identification's page (`otherKind` "Rietveld"), the identification on a refinement's.
 */
export function agreementText(item, otherKind) {
  const task = `${otherKind} Task ${item.task_id}`;
  if (item.agree === null || item.agree === undefined) {
    const status = item.status === 'MISSING' ? 'deleted' : item.status ? stateLabel(item.status).toLowerCase() : 'pending';
    return `${task}: ${status}`;
  }
  if (item.agree) return `${task}: same phases`;
  const parts = [];
  if (item.only_here?.length) parts.push(`only here ${item.only_here.join(', ')}`);
  if (item.only_there?.length) parts.push(`only in Task ${item.task_id} ${item.only_there.join(', ')}`);
  return `${task}: phases differ (${parts.join('; ')})`;
}
