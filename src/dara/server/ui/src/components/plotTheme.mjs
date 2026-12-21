// One plot chrome for the Plotly layouts of the app: the page's type and inks instead of Plotly's
// Verdana and greys. Plotly writes these into SVG attributes, where a CSS variable does not resolve,
// so the values of layout.css and tokens.css are repeated here.

// The body stack of layout.css.
const FAMILY = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', 'Oxygen', 'Ubuntu', 'Cantarell', 'Fira Sans', 'Droid Sans', 'Helvetica Neue', sans-serif";
const TEXT = '#1c1f1d'; // --dara-text
const TEXT_SECONDARY = '#4a504c'; // --dara-text-secondary
const LINE = '#c9cdc6'; // --dara-border-strong
const GRID = '#eef0ec';

/** Spread first into a layout: legend and titles follow it (an axis title is 1.2 × the size: 14 px). */
export const PLOT_LAYOUT = {
  font: { family: FAMILY, size: 12, color: TEXT },
  // Hover labels do not inherit the layout font.
  hoverlabel: { bgcolor: '#ffffff', bordercolor: LINE, font: { family: FAMILY, size: 12, color: TEXT } },
};

/** Spread first into every axis (a colour bar takes its `tickfont`). */
export const PLOT_AXIS = {
  linecolor: LINE,
  tickcolor: LINE,
  zerolinecolor: LINE,
  gridcolor: GRID,
  tickfont: { size: 12, color: TEXT_SECONDARY },
};

/**
 * One tick format for measured intensity on every plot: thousands separators (25,000), no SI
 * suffix (no '10k' next to '5000'), a true minus. `INTENSITY_TICKFORMAT` for Plotly's own ticks;
 * `formatIntensityTick` gives the same text where a plot writes its own `ticktext`.
 */
export const INTENSITY_TICKFORMAT = ',';

export function formatIntensityTick(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  const abs = Math.abs(number);
  const text = abs >= 1 ? abs.toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(Number(abs.toPrecision(2)));
  return `${number < 0 && text !== '0' ? '−' : ''}${text}`;
}

/** The intensity axis title of every plot (as in the exported figures): counts unless the data say otherwise. */
export const intensityAxisTitle = meta => (meta?.counts === false ? 'Intensity (a.u.)' : 'Intensity (counts)');

/**
 * Sequential ramp of the data blue for many ordered curves, light to dark, every stop at least 3:1
 * on white: --dara-accent a quarter of the way to white, --dara-accent, --dara-accent-hover, and
 * the dark end of the 2θ map scale.
 */
export const PLOT_RAMP = ['#6f91ab', '#3f6c8f', '#2d5170', '#1b3348'];

/** Fill of a 2θ span the analysis leaves out (outside the analysed range, an excluded interval), as the result plot shades it. */
export const PLOT_EXCLUDED = 'rgba(134, 140, 136, 0.14)';

/** Background curve colour across all plots and the background anchor editor (--dara-shell-mark). */
export const PLOT_BACKGROUND = '#c99a2e';
