/** The analyst's text labels on the fit plot of a task (GET/PUT /api/task/{id}/annotations). */

export const MAX_ANNOTATIONS = 50;
export const MAX_ANNOTATION_TEXT = 120;

/** Annotation text as typed, made one line of plain text within the length limit ('' when nothing is left). */
export function cleanAnnotationText(text) {
  // eslint-disable-next-line no-control-regex
  return String(text ?? '').replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim().slice(0, MAX_ANNOTATION_TEXT).trim();
}

/** Plotly draws a subset of HTML in annotation text: escape it so the label stays plain text. */
export const escapePlotText = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A new annotation id (the server accepts [A-Za-z0-9_-]{1,40}). */
export const newAnnotationId = () => `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** `list` with `item` replaced (same id) or appended; null when the list is full. */
export function upsertAnnotation(list, item) {
  const index = list.findIndex(entry => entry.id === item.id);
  if (index >= 0) return list.map((entry, i) => (i === index ? item : entry));
  return list.length >= MAX_ANNOTATIONS ? null : [...list, item];
}

export const removeAnnotation = (list, id) => list.filter(entry => entry.id !== id);

/** Characters of a label drawn on the plot; a longer one ends in an ellipsis (full text on hover and in the editor). */
export const ANNOTATION_SHOWN_CHARS = 24;

/** Axis value on the main panel of an intensity in counts, for `scale` 'linear' | 'sqrt' | 'log' (log10 positions). */
export function intensityToAxis(intensity, scale = 'linear') {
  const value = Number(intensity);
  if (scale === 'log') return Math.log10(Math.max(value, 1e-9));
  if (scale === 'sqrt') return Math.sign(value) * Math.sqrt(Math.abs(value));
  return value;
}

/** Intensity in counts at an axis value of the main panel (the inverse of `intensityToAxis`). */
export function axisToIntensity(value, scale = 'linear') {
  const number = Number(value);
  if (scale === 'log') return 10 ** number;
  if (scale === 'sqrt') return Math.sign(number) * number * number;
  return number;
}

/**
 * Plotly layout annotations of `list` on the main panel, at the same counts in every `scale`.
 * Each label stands just above the point that was clicked; near an end of the 2θ window
 * (`xRange`) it extends inwards, so it stays inside the frame. `name` ties the Plotly annotation
 * to its id, so the editor can find it.
 */
export function plotAnnotations(list, { scale = 'linear', xRange = null } = {}) {
  const [lo, hi] = Array.isArray(xRange) && xRange.length === 2 ? [Math.min(...xRange), Math.max(...xRange)] : [NaN, NaN];
  return list.map(item => {
    const chars = [...String(item.text)];
    const cut = chars.length > ANNOTATION_SHOWN_CHARS;
    const share = (item.two_theta - lo) / (hi - lo);
    return {
      x: item.two_theta,
      y: intensityToAxis(item.intensity, scale),
      xref: 'x', yref: 'y', name: `user:${item.id}`,
      text: escapePlotText(cut ? `${chars.slice(0, ANNOTATION_SHOWN_CHARS - 1).join('').trimEnd()}…` : item.text),
      ...(cut ? { hovertext: escapePlotText(item.text) } : {}),
      showarrow: false, xanchor: share < 0.12 ? 'left' : share > 0.88 ? 'right' : 'center', yanchor: 'bottom', yshift: 2,
      font: { size: 12, color: '#1c1f1d' }, bgcolor: 'rgba(255,255,255,0.85)', bordercolor: '#c9cdc6', borderwidth: 1, borderpad: 2,
    };
  });
}
