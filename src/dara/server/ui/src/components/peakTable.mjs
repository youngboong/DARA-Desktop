// Cells of the Peaks tables (observed peaks, size / strain, calculated reflections, unit cell).
import { hklText } from './plotLabels.mjs';

/**
 * Parse a 3-integer Miller index (array `[h, k, l]` or whitespace-separated string `"-1 1 0"`)
 * into `{ spaced, items: [{ text, overline }] }` for overbar rendering; `null` otherwise.
 */
export function hklTokens(value) {
  if (value == null) return null;
  const parts = Array.isArray(value) ? value.map(String) : String(value).trim().split(/\s+/);
  if (parts.length !== 3 || !parts.every(part => /^-?\d+$/.test(part))) return null;
  const values = parts.map(Number);
  return {
    spaced: values.some(n => Math.abs(n) > 9),
    items: values.map(n => ({ text: String(Math.abs(n)), overline: n < 0 })),
  };
}

/**
 * Miller indices with crystallographic overbars, "(1̄10)", from the server's "-1 1 0" or
 * [-1, 1, 0]; `[` `]` for the refined subgroup's indices. Other text is returned unchanged,
 * null stays null.
 */
export function hklLabel(value, brackets = false) {
  if (value == null) return null;
  const tokens = hklTokens(value);
  if (!tokens) return value;
  const text = hklText(...tokens.items.map(item => (item.overline ? -Number(item.text) : Number(item.text))));
  return brackets ? `[${text.slice(1, -1)}]` : text;
}

// A peak whose profile fit failed or is too weak has no relative intensity worth reading.
const NO_REL_INTENSITY = new Set(['fit failed', 'too weak']);

/** `Rel. I (%)` of an observed peak, or null (shown as a dash). */
export const relIntensity = row => (NO_REL_INTENSITY.has(row?.fit_note) ? null : row?.intensity_rel_percent ?? null);

/** True when a row of `rows` has a value under `key` (the column is shown only then). */
export const anyValue = (rows, key) => (rows || []).some(row => row?.[key] != null && row[key] !== '');
