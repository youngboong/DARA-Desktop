/** Semi-quantitative RIR (I/Ic) view beside the Rietveld weight fractions (GET /api/task/{id}/rir). */
import { hklLabel } from './peakTable.mjs';

const finite = value => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));

/** Rows of the RIR table: the response's phases with `delta` = RIR − Rietveld wt% (null when either is missing). */
export function rirRows(body) {
  return (body?.phases || []).map(phase => ({
    ...phase,
    key: phase.phase,
    delta: finite(phase.weight_percent_rir) && finite(phase.weight_percent_rietveld)
      ? Number(phase.weight_percent_rir) - Number(phase.weight_percent_rietveld) : null,
  }));
}

/** "(311) 37.10°", "(2 2 −1) 29.21°" for the line a phase was quantified with (hkl as the tables write it), or null. */
export function lineText(phase) {
  if (!phase?.line_hkl || !finite(phase.line_two_theta)) return null;
  const hkl = String(hklLabel(phase.line_hkl));
  return `${hkl.startsWith('(') ? hkl : `(${hkl})`} ${Number(phase.line_two_theta).toFixed(2)}°`;
}

/**
 * Phases without a usable RIR line, by their labels, for the notice: from the server's `missing`
 * (phase keys); a body without it (cached by an older server) from the rows without a fraction.
 */
export function missingPhases(body) {
  const rows = body?.phases || [];
  const keys = Array.isArray(body?.missing) ? body.missing
    : rows.filter(phase => !finite(phase.weight_percent_rir)).map(phase => phase.phase);
  return keys.map(key => rows.find(phase => phase.phase === key)?.phase_label || key);
}

/** A signed number with the minus sign (U+2212) and an explicit "+": "+6.4", "−9.8"; "—" when missing. */
export function signedText(value, digits = 1) {
  if (!finite(value)) return '—';
  const text = Math.abs(Number(value)).toFixed(digits);
  return Number(text) === 0 ? text : `${Number(value) < 0 ? '−' : '+'}${text}`;
}
