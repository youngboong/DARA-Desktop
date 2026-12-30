import assert from 'node:assert/strict';
import { breakLineGaps, decimateMinMax } from '../src/dara/server/ui/src/components/plotDecimation.mjs';

// Below threshold: untouched passthrough
{
  const x = [10, 11, 12, 13];
  const y = [1, 5, 2, 3];
  const res = decimateMinMax(x, y, 16);
  assert.deepEqual(res.x, x);
  assert.deepEqual(res.y, y);
}

// High density: preserves exact peak apex, valley, endpoints, and ascending x order
{
  const n = 10000;
  const x = Array.from({ length: n }, (_, i) => 10 + i * 0.01);
  const y = Array.from({ length: n }, () => 100);
  const peakIdx = 4321;
  const valleyIdx = 7654;
  y[peakIdx] = 98765;
  y[valleyIdx] = -42;

  const res = decimateMinMax(x, y, 200);
  assert.ok(res.x.length <= 402, `expected <= 402 points, got ${res.x.length}`);
  assert.equal(res.x[0], x[0]);
  assert.equal(res.x[res.x.length - 1], x[n - 1]);
  assert.ok(res.y.includes(98765), 'sharp peak tip must be preserved');
  assert.ok(res.y.includes(-42), 'sharp valley must be preserved');
  for (let i = 1; i < res.x.length; i += 1) {
    assert.ok(res.x[i] >= res.x[i - 1], 'x order must remain non-decreasing');
  }
}

// Viewport zoom: returns full resolution when zoomed into narrow window
{
  const n = 8000;
  const x = Array.from({ length: n }, (_, i) => 10 + i * 0.01);
  const y = Array.from({ length: n }, (_, i) => Math.sin(i));
  const zoomed = decimateMinMax(x, y, 500, [20.0, 22.0]);
  assert.ok(zoomed.x.length > 190 && zoomed.x.length < 210);
  assert.ok(zoomed.x[0] <= 20.0 && zoomed.x[zoomed.x.length - 1] >= 22.0);
}

// Gap breaking: inserts null break across omitted 2theta gap; leaves contiguous grid untouched
{
  const gx = [10, 10.1, 10.2, 20.0, 20.1, 20.2];
  const gy = [1, 2, 3, 4, 5, 6];
  const brk = breakLineGaps(gx, gy);
  assert.ok(brk.y.includes(null), 'gap must insert null separator');
  assert.equal(brk.x.length, gx.length + 1);
  assert.equal(brk.y[3], null);

  const contX = [10, 10.1, 10.2, 10.3];
  const contY = [1, 2, 3, 4];
  const untouched = breakLineGaps(contX, contY);
  assert.equal(untouched.x, contX, 'contiguous arrays returned unchanged');
}

// Decimation preserves explicit null gap breaks
{
  const seg1X = Array.from({ length: 4000 }, (_, i) => 10 + i * 0.01);
  const seg1Y = Array.from({ length: 4000 }, () => 50);
  const seg2X = Array.from({ length: 4000 }, (_, i) => 60 + i * 0.01);
  const seg2Y = Array.from({ length: 4000 }, () => 80);
  const res = decimateMinMax([...seg1X, 55, ...seg2X], [...seg1Y, null, ...seg2Y], 400);
  assert.ok(res.y.includes(null), 'decimation must keep null gap break');
}

console.log('plot decimation ok');
