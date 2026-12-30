import assert from 'node:assert/strict';
import { alignLegendMarkers, drawSnugOverbars, tspanCharRange } from '../src/dara/server/ui/src/components/svgOverbars.mjs';

function makeNode(nodeType, { tagName = '', value = '', attrs = {}, style = {}, children = [] } = {}) {
  const node = {
    nodeType,
    tagName,
    nodeValue: value,
    attrs: { ...attrs },
    style: { ...style },
    childNodes: [],
    parentNode: null,
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 && idx + 1 < this.parentNode.childNodes.length ? this.parentNode.childNodes[idx + 1] : null;
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
    },
    setAttribute(name, val) {
      this.attrs[name] = String(val);
    },
    appendChild(child) {
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    },
    insertBefore(child, ref) {
      child.parentNode = this;
      const idx = ref ? this.childNodes.indexOf(ref) : -1;
      if (idx < 0) this.childNodes.push(child);
      else this.childNodes.splice(idx, 0, child);
      return child;
    },
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.childNodes.indexOf(this);
      if (idx >= 0) this.parentNode.childNodes.splice(idx, 1);
      this.parentNode = null;
    },
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    },
    closest(tag) {
      let cur = this;
      while (cur) {
        if (cur.tagName && cur.tagName.toLowerCase() === tag.toLowerCase()) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
  };
  children.forEach(child => node.appendChild(child));
  return node;
}

const textNode = value => makeNode(3, { value });
const el = (tagName, attrs = {}, children = [], style = {}) => makeNode(1, { tagName, attrs, children, style });

function makeDoc() {
  return {
    createElementNS(ns, tag) {
      assert.equal(ns, 'http://www.w3.org/2000/svg');
      return el(tag);
    },
  };
}

function makeTextEl({ children, chars, transform = '', fontSize = '12px', fill = '#8a6500' }) {
  const node = el('text', transform ? { transform } : {}, children, { fontSize, fill });
  node.getNumberOfChars = () => chars.length;
  node.getStartPositionOfChar = i => ({ x: chars[i].x0, y: chars[i].y });
  node.getEndPositionOfChar = i => ({ x: chars[i].x1, y: chars[i].y });
  return node;
}

function makeGraph(nodes) {
  const doc = makeDoc();
  const root = el('g', {}, nodes);
  const all = () => {
    const out = [];
    const walk = node => {
      out.push(node);
      (node.childNodes || []).forEach(walk);
    };
    walk(root);
    return out;
  };
  return {
    root,
    ownerDocument: doc,
    querySelectorAll(selector) {
      const items = all();
      if (selector === 'line.dara-overbar') {
        return items.filter(n => n.tagName === 'line' && n.getAttribute('class') === 'dara-overbar');
      }
      if (selector === 'tspan[style], tspan[data-dara-overbar="1"]') {
        return items.filter(n => n.tagName === 'tspan'
          && (n.getAttribute('style') !== null || n.getAttribute('data-dara-overbar') === '1'));
      }
      return [];
    },
  };
}

// Helper to build uniform char metrics for a string.
function charBoxes(str, xStart = 0, step = 6, y = 20) {
  return [...str].map((_, i) => ({ x0: xStart + i * step, x1: xStart + (i + 1) * step, y }));
}

// 1. Preceding <sub>, zero-width-space resetter, and <i> siblings ("Zn₂GeO₄, R3̅").
{
  const sub2 = el('tspan', { style: 'font-size:70%' }, [textNode('2')]);
  const reset1 = el('tspan', { dy: '-0.21em' }, [textNode('\u200b')]);
  const sub4 = el('tspan', { style: 'font-size:70%' }, [textNode('4')]);
  const reset2 = el('tspan', { dy: '-0.21em' }, [textNode('\u200b')]);
  const italicR = el('tspan', { style: 'font-style:italic' }, [textNode('R')]);
  const over3 = el('tspan', { style: 'text-decoration:overline' }, [textNode('3')], { textDecoration: 'overline' });
  const full = 'Zn2\u200bGeO4\u200b, R3';
  const textEl = makeTextEl({
    children: [textNode('Zn'), sub2, reset1, textNode('GeO'), sub4, reset2, textNode(', '), italicR, over3],
    chars: charBoxes(full, 10, 6, 40),
    transform: 'translate(80, 120)',
    fontSize: '12px',
    fill: '#8a6500',
  });
  const range = tspanCharRange(textEl, over3);
  assert.deepEqual(range, { start: full.length - 1, end: full.length - 1 });

  const gd = makeGraph([textEl]);
  drawSnugOverbars(gd);
  const lines = gd.querySelectorAll('line.dara-overbar');
  assert.equal(lines.length, 1);
  const line = lines[0];
  assert.equal(textEl.nextSibling, line, 'bar inserted directly after <text>');
  const c = charBoxes(full, 10, 6, 40)[range.start];
  const inset = Math.min(0.6, (c.x1 - c.x0) * 0.06);
  assert.equal(line.getAttribute('x1'), (c.x0 + inset).toFixed(2));
  assert.equal(line.getAttribute('x2'), (c.x1 - inset).toFixed(2));
  assert.equal(line.getAttribute('y1'), (40 - 0.84 * 12).toFixed(2));
  assert.equal(line.getAttribute('y2'), (40 - 0.84 * 12).toFixed(2));
  assert.equal(line.getAttribute('stroke'), '#8a6500');
  assert.equal(line.getAttribute('stroke-width'), Math.max(0.9, 12 * 0.085).toFixed(2));
  assert.equal(line.getAttribute('stroke-linecap'), 'butt');
  assert.equal(line.getAttribute('pointer-events'), 'none');
  assert.equal(line.getAttribute('transform'), 'translate(80, 120)');
  assert.equal(over3.getAttribute('data-dara-overbar'), '1');
  assert.equal(over3.style.textDecoration, 'none');

  // 4. Idempotent second call after textDecoration was cleared.
  drawSnugOverbars(gd);
  const linesAfter = gd.querySelectorAll('line.dara-overbar');
  assert.equal(linesAfter.length, 1, 'no duplicate line on redraw');
  assert.equal(linesAfter[0].getAttribute('y1'), (40 - 0.84 * 12).toFixed(2));
}

// 2. Multi-digit overbar ("(10̅ 0 2)") spans both digits.
{
  const over10 = el('tspan', { style: 'text-decoration: overline' }, [textNode('10')], { textDecoration: 'overline' });
  const full = '(10 0 2)';
  const chars = charBoxes(full, 0, 7, 30);
  const textEl = makeTextEl({
    children: [textNode('('), over10, textNode(' 0 2)')],
    chars,
    transform: 'rotate(-90, 10, 20)',
    fontSize: '12px',
    fill: '#1f5a8a',
  });
  const range = tspanCharRange(textEl, over10);
  assert.deepEqual(range, { start: 1, end: 2 });

  const gd = makeGraph([textEl]);
  drawSnugOverbars(gd);
  const lines = gd.querySelectorAll('line.dara-overbar');
  assert.equal(lines.length, 1);
  const width = chars[2].x1 - chars[1].x0;
  const inset = Math.min(0.6, width * 0.06);
  assert.equal(lines[0].getAttribute('x1'), (chars[1].x0 + inset).toFixed(2));
  assert.equal(lines[0].getAttribute('x2'), (chars[2].x1 - inset).toFixed(2));
  assert.equal(lines[0].getAttribute('transform'), 'rotate(-90, 10, 20)');
}

// 5. Fallback when hidden or zero-width leaves native overline intact and inserts no line.
{
  const over3 = el('tspan', { style: 'text-decoration:overline' }, [textNode('3')], { textDecoration: 'overline' });
  const textEl = makeTextEl({
    children: [textNode('R'), over3],
    chars: [{ x0: 0, x1: 6, y: 20 }, { x0: 6, x1: 6, y: 20 }],
    fontSize: '12px',
    fill: '#000',
  });
  const gd = makeGraph([textEl]);
  drawSnugOverbars(gd);
  assert.equal(gd.querySelectorAll('line.dara-overbar').length, 0);
  assert.equal(over3.getAttribute('data-dara-overbar'), null);
  assert.equal(over3.style.textDecoration, 'overline');
}

console.log('SVG overbar geometry, offsets, idempotency, and fallback passed.');

// 6. alignLegendMarkers centers marker-only legend symbols, skips line+marker traces, and is idempotent.
{
  const makeLegendRow = ({ hasLine = false, textBox, ptBox, ptTransform = 'translate(20,0)' }) => {
    const pt = el('path', { class: 'scatterpts', transform: ptTransform });
    pt.getBBox = () => ptBox;
    const text = el('text', { class: 'legendtext' }, [textNode('Label')]);
    text.getBBox = () => textBox;
    const line = hasLine ? el('path', { class: 'js-line' }) : null;
    const legendlines = el('g', { class: 'legendlines' }, line ? [line] : []);
    const legendpoints = el('g', { class: 'legendpoints' }, [pt]);
    const row = el('g', { class: 'traces' }, [text, legendlines, legendpoints]);
    row.querySelector = sel => {
      if (sel === 'g.legendlines path.js-line') return line;
      if (sel === 'text.legendtext') return text;
      if (sel === 'g.legendpoints path.scatterpts') return pt;
      return null;
    };
    return { row, pt };
  };
  const tri = makeLegendRow({ hasLine: false, textBox: { y: -6, height: 12 }, ptBox: { y: -2, height: 8 } });
  const curve = makeLegendRow({ hasLine: true, textBox: { y: -6, height: 12 }, ptBox: { y: -2, height: 8 } });
  const gd = {
    querySelectorAll(sel) {
      return sel === 'g.legend g.traces' ? [tri.row, curve.row] : [];
    },
  };
  alignLegendMarkers(gd);
  const firstTf = tri.pt.getAttribute('transform');
  // textMid = -6 + 5.52 = -0.48, ptMid = 0 + (-2) + 4 = 2.0, dy = -2.48
  assert.equal(firstTf, 'translate(20,-2.48)');
  assert.equal(curve.pt.getAttribute('transform'), 'translate(20,0)');
  // Idempotent on second call.
  alignLegendMarkers(gd);
  assert.equal(tri.pt.getAttribute('transform'), firstTf);
}
console.log('Legend marker vertical alignment passed.');
