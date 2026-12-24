// The analyst's choices for a saved figure (pure: node tests import it). The server draws the
// figure (report/figures.py); the choices travel as query pairs of its URL.

/**
 * Look of a saved figure (the server's `peaks`, `names`, `bars`, `dpi`, `range`) with its file
 * (`widthMm`, `format`); the defaults are the report figure's.
 */
export const FIGURE_STYLE_DEFAULT = {
  peaks: 'hkl', names: 'legend', bars: true, widthMm: 170, format: 'png', dpi: 600, range: 'full', reportHkl: false,
};
const FIGURE_STYLE_CHOICES = {
  peaks: ['hkl', 'symbols', 'none'], names: ['legend', 'strips', 'yaxis'], bars: [true, false], format: ['png', 'svg', 'pdf'],
  dpi: [300, 600], range: ['full', 'zoom', 'custom'], reportHkl: [true, false],
};
export const FIGURE_STYLE_KEY = 'dara-figure-style';

/** `value` with every unknown or missing choice replaced by its default. */
export function figureStyle(value) {
  const style = { ...FIGURE_STYLE_DEFAULT };
  Object.keys(FIGURE_STYLE_CHOICES).forEach(key => {
    if (FIGURE_STYLE_CHOICES[key].includes(value?.[key])) style[key] = value[key];
  });
  const widthNum = Number(value?.widthMm);
  if (typeof value?.widthMm !== 'boolean' && value?.widthMm != null && value?.widthMm !== '' && Number.isFinite(widthNum) && widthNum >= 40 && widthNum <= 250) {
    style.widthMm = Math.round(widthNum * 10) / 10;
  }
  return style;
}

/** The last choice of this browser (`storage`: localStorage, or null when blocked). */
export function readFigureStyle(storage) {
  try {
    return figureStyle(JSON.parse(storage?.getItem(FIGURE_STYLE_KEY) || 'null'));
  } catch (e) {
    return { ...FIGURE_STYLE_DEFAULT };
  }
}

export function writeFigureStyle(storage, style) {
  try {
    storage?.setItem(FIGURE_STYLE_KEY, JSON.stringify(figureStyle(style)));
  } catch (e) { /* private mode: the choice is not remembered */ }
}

/** `[name, value]` query pairs of the look, only where it differs from the server default. */
export function figureStylePairs(style) {
  const { peaks, names, bars, format, dpi } = figureStyle(style);
  return [
    ...(peaks !== 'hkl' ? [['peaks', peaks]] : []),
    ...(names !== 'legend' ? [['names', names]] : []),
    ...(bars ? [] : [['bars', '0']]),
    ...(format === 'png' && dpi !== 600 ? [['dpi', String(dpi)]] : []),
  ];
}

/** Append figure `dpi` (PNG only, when not 600) and zoomed/custom 2θ bounds to a figure URL. */
export function withFigureParams(url, style, zoomRange = null, customRange = null) {
  const { format, dpi, range } = figureStyle(style);
  const pairs = [];
  if (format === 'png' && dpi !== 600 && !/[?&]dpi=/.test(url)) pairs.push(['dpi', String(dpi)]);
  const chosenRange = range === 'zoom' ? zoomRange : range === 'custom' ? customRange : null;
  if (Array.isArray(chosenRange) && chosenRange.length === 2 && chosenRange[0] != null && chosenRange[1] != null) {
    const [a, b] = [Number(chosenRange[0]), Number(chosenRange[1])];
    if (Number.isFinite(a) && Number.isFinite(b) && b > a) {
      pairs.push(['two_theta_min', a.toFixed(2)], ['two_theta_max', b.toFixed(2)]);
    }
  }
  if (!pairs.length) return url;
  const query = pairs.map(([name, value]) => `${name}=${value}`).join('&');
  return `${url}${url.includes('?') ? '&' : '?'}${query}`;
}
