import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  INTENSITY_TICKFORMAT, PLOT_AXIS, PLOT_LAYOUT, PLOT_RAMP, formatIntensityTick, intensityAxisTitle,
} from '../src/dara/server/ui/src/components/plotTheme.mjs';

const css = name => readFileSync(new URL(`../src/dara/server/ui/src/components/${name}`, import.meta.url), 'utf8');
const token = name => new RegExp(`--dara-${name}:\\s*(#[0-9a-f]{6})`).exec(css('tokens.css'))[1];

// Plotly cannot read CSS variables: the theme repeats the page's values and must follow them.
test('the plot chrome repeats the font and inks of the page', () => {
  const body = /body\s*\{[^}]*font-family:([^;]+);/.exec(css('layout.css'))[1];
  const families = text => text.split(',').map(family => family.trim().replace(/['"]/g, ''));
  assert.deepEqual(families(PLOT_LAYOUT.font.family), families(body));
  assert.equal(PLOT_LAYOUT.hoverlabel.font.family, PLOT_LAYOUT.font.family);
  assert.equal(PLOT_LAYOUT.font.color, token('text'));
  assert.equal(PLOT_AXIS.tickfont.color, token('text-secondary'));
  assert.equal(PLOT_AXIS.tickfont.size, 12);
  assert.equal(PLOT_AXIS.linecolor, token('border-strong'));
  assert.ok(PLOT_RAMP.includes(token('accent')) && PLOT_RAMP.includes(token('accent-hover')), 'the ramp is the data blue');
});

// F88: one intensity tick format and one axis title for every plot.
test('intensity ticks read 25,000 everywhere, and the axis says counts or a.u.', () => {
  assert.equal(INTENSITY_TICKFORMAT, ',', "Plotly's own ticks: thousands separators, no SI suffix");
  assert.deepEqual([0, 5, 500, 5000, 10000, 25000, 1234567].map(formatIntensityTick), ['0', '5', '500', '5,000', '10,000', '25,000', '1,234,567']);
  assert.equal(formatIntensityTick(2.5), '2.5');
  assert.equal(formatIntensityTick(0.05), '0.05');
  assert.equal(formatIntensityTick(-2000), '−2,000', 'a true minus');
  assert.equal(formatIntensityTick(NaN), '');
  assert.equal(intensityAxisTitle({ counts: true }), 'Intensity (counts)');
  assert.equal(intensityAxisTitle(undefined), 'Intensity (counts)');
  assert.equal(intensityAxisTitle({ counts: false }), 'Intensity (a.u.)');
});
