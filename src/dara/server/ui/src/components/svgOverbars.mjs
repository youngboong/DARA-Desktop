// Redraws SVG `text-decoration: overline` tspans as snug <line> bars hugging digit cap-height.
// In Segoe UI / Arial, SVG overline draws at WinAscent (~1.08 em), floating above digits and
// colliding with the row above in stacked Bragg-row labels.

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * UTF-16 character range `[start, end]` (inclusive) occupied by `tspan`'s text inside `textEl`,
 * or `null` when `tspan` contains no text nodes.
 */
export function tspanCharRange(textEl, tspan) {
  if (!textEl || !tspan) return null;
  let offset = 0;
  let start = -1;
  let length = 0;
  const walk = node => {
    const children = node.childNodes || [];
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      if (child.nodeType === 3) {
        const len = (child.nodeValue || '').length;
        if (len > 0 && tspan.contains(child)) {
          if (start < 0) start = offset;
          length += len;
        }
        offset += len;
      } else {
        walk(child);
      }
    }
  };
  walk(textEl);
  return start >= 0 && length > 0 ? { start, end: start + length - 1 } : null;
}

/**
 * Replaces SVG `text-decoration: overline` on matching `<tspan>` elements inside `gd` with snug
 * `<line class="dara-overbar">` elements positioned just above digit cap-height. Idempotent across
 * Plotly redraws and partial relayouts.
 */
export function drawSnugOverbars(gd) {
  if (!gd?.querySelectorAll) return;
  gd.querySelectorAll('line.dara-overbar').forEach(node => node.remove());
  const candidates = gd.querySelectorAll('tspan[style], tspan[data-dara-overbar="1"]');
  const doc = gd.ownerDocument || (typeof document !== 'undefined' ? document : null);
  const getStyle = typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
    ? el => window.getComputedStyle(el)
    : () => null;
  candidates.forEach(tspan => {
    const already = tspan.getAttribute('data-dara-overbar') === '1';
    const inlineStyle = tspan.getAttribute('style') || '';
    if (!already && !/overline/i.test(inlineStyle)) return;
    const textEl = typeof tspan.closest === 'function' ? tspan.closest('text') : null;
    if (!textEl || !textEl.parentNode) return;
    if (typeof textEl.getStartPositionOfChar !== 'function' || typeof textEl.getEndPositionOfChar !== 'function') return;
    const range = tspanCharRange(textEl, tspan);
    if (!range) return;
    let p0;
    let p1;
    try {
      if (typeof textEl.getNumberOfChars === 'function' && textEl.getNumberOfChars() <= range.end) return;
      p0 = textEl.getStartPositionOfChar(range.start);
      p1 = textEl.getEndPositionOfChar(range.end);
    } catch {
      return;
    }
    if (!Number.isFinite(p0?.x) || !Number.isFinite(p0?.y) || !Number.isFinite(p1?.x) || !Number.isFinite(p1?.y)) return;
    if (!(p1.x > p0.x + 0.5) || Math.abs(p1.y - p0.y) >= 1) return;
    const cs = getStyle(tspan) || getStyle(textEl);
    const parentCs = cs || getStyle(textEl);
    const parsedFs = parseFloat(cs?.fontSize || parentCs?.fontSize || textEl.style?.fontSize || '');
    const fs = Number.isFinite(parsedFs) && parsedFs > 0 ? parsedFs : 12;
    const fill = cs?.fill || parentCs?.fill || textEl.style?.fill || textEl.getAttribute('fill') || 'currentColor';
    const inset = Math.min(0.6, (p1.x - p0.x) * 0.06);
    const yBar = p0.y - 0.84 * fs;
    const strokeWidth = Math.max(0.9, fs * 0.085);
    const createEl = doc?.createElementNS ? doc.createElementNS(SVG_NS, 'line') : null;
    if (!createEl) return;
    createEl.setAttribute('class', 'dara-overbar');
    createEl.setAttribute('x1', (p0.x + inset).toFixed(2));
    createEl.setAttribute('x2', (p1.x - inset).toFixed(2));
    createEl.setAttribute('y1', yBar.toFixed(2));
    createEl.setAttribute('y2', yBar.toFixed(2));
    createEl.setAttribute('stroke', fill);
    createEl.setAttribute('stroke-width', strokeWidth.toFixed(2));
    createEl.setAttribute('stroke-linecap', 'butt');
    createEl.setAttribute('pointer-events', 'none');
    const tf = textEl.getAttribute('transform');
    if (tf) createEl.setAttribute('transform', tf);
    textEl.parentNode.insertBefore(createEl, textEl.nextSibling);
    tspan.setAttribute('data-dara-overbar', '1');
    if (tspan.style) tspan.style.textDecoration = 'none';
  });
}

function parseTranslate(tf) {
  const m = /translate\(\s*([+-]?[\d.eE+-]+)(?:[\s,]+([+-]?[\d.eE+-]+))?\s*\)/.exec(String(tf || ''));
  if (!m) return [0, 0];
  const tx = parseFloat(m[1]);
  const ty = m[2] === undefined ? 0 : parseFloat(m[2]);
  return [Number.isFinite(tx) ? tx : 0, Number.isFinite(ty) ? ty : 0];
}

/**
 * Vertically centers marker-only Plotly legend symbols (such as unexplained/mismatch triangles)
 * against their text labels. Line+marker traces are untouched. Idempotent across redraws.
 */
export function alignLegendMarkers(gd) {
  if (!gd?.querySelectorAll) return;
  const rows = gd.querySelectorAll('g.legend g.traces');
  rows.forEach(row => {
    if (row.querySelector?.('g.legendlines path.js-line')) return;
    const text = row.querySelector?.('text.legendtext');
    const pt = row.querySelector?.('g.legendpoints path.scatterpts');
    if (!text || !pt) return;
    if (typeof text.getBBox !== 'function' || typeof pt.getBBox !== 'function') return;
    let tb;
    let pb;
    try {
      tb = text.getBBox();
      pb = pt.getBBox();
    } catch {
      return;
    }
    if (!Number.isFinite(tb?.y) || !Number.isFinite(tb?.height) || tb.height <= 0) return;
    if (!Number.isFinite(pb?.y) || !Number.isFinite(pb?.height) || pb.height <= 0) return;
    let baseTf = pt.getAttribute('data-dara-base-tf');
    if (baseTf === null) {
      baseTf = pt.getAttribute('transform') || '';
      pt.setAttribute('data-dara-base-tf', baseTf);
    }
    const [tx, ty] = parseTranslate(baseTf);
    const textMid = tb.y + tb.height * 0.46;
    const ptMid = ty + pb.y + pb.height * 0.5;
    const dy = textMid - ptMid;
    if (!Number.isFinite(dy) || Math.abs(dy) <= 0.25 || Math.abs(dy) >= 12) return;
    pt.setAttribute('transform', `translate(${tx},${(ty + dy).toFixed(2)})`);
  });
}
