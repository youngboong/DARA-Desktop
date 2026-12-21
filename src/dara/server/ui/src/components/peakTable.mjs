// Cells of the Peaks tables (observed peaks, size / strain, calculated reflections, unit cell).
import { hklText } from './plotLabels.mjs';

/**
 * Miller indices as the plot labels print them, "(−1 1 0)", from the server's "-1 1 0" or
 * [-1, 1, 0]; `[` `]` for the refined subgroup's indices. Other text is returned unchanged,
 * null stays null.
 */
export function hklLabel(value, brackets = false) {
  if (value == null) return null;
  const parts = Array.isArray(value) ? value.map(String) : String(value).trim().split(/\s+/);
  if (parts.length !== 3 || !parts.every(part => /^-?\d+$/.test(part))) return value;
  const text = hklText(...parts.map(Number));
  return brackets ? `[${text.slice(1, -1)}]` : text;
}

// A peak whose profile fit failed or is too weak has no relative intensity worth reading.
const NO_REL_INTENSITY = new Set(['fit failed', 'too weak']);

/** `Rel. I (%)` of an observed peak, or null (shown as a dash). */
export const relIntensity = row => (NO_REL_INTENSITY.has(row?.fit_note) ? null : row?.intensity_rel_percent ?? null);

/** True when a row of `rows` has a value under `key` (the column is shown only then). */
export const anyValue = (rows, key) => (rows || []).some(row => row?.[key] != null && row[key] !== '');
