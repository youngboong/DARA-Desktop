/**
 * Peak-preserving viewport min-max bucket decimation and gap breaking for high-density 1D XRD curves.
 * Guarantees every local peak apex and valley in each horizontal pixel bucket is kept
 * in ascending 2theta order, never clipping sharp Bragg reflections or bridging omitted intervals.
 */

export function breakLineGaps(x, y, { minGapDeg = 0.5, stepFactor = 5 } = {}) {
  const n = Math.min(Array.isArray(x) || ArrayBuffer.isView(x) ? x.length : 0, Array.isArray(y) || ArrayBuffer.isView(y) ? y.length : 0);
  if (n < 3) return { x, y };

  // Estimate median positive step from a bounded sample of adjacent finite pairs.
  const stride = Math.max(1, Math.floor((n - 1) / 200));
  const steps = [];
  for (let i = 1; i < n && steps.length < 200; i += stride) {
    const a = Number(x[i - 1]);
    const b = Number(x[i]);
    if (Number.isFinite(a) && Number.isFinite(b) && b > a) steps.push(b - a);
  }
  const medianStep = steps.length
    ? steps.sort((a, b) => a - b)[Math.floor(steps.length / 2)]
    : 0;
  const threshold = Math.max(minGapDeg, medianStep * stepFactor);

  let hasGap = false;
  let prevX = NaN;
  let prevFinite = false;
  for (let i = 0; i < n; i += 1) {
    const xi = Number(x[i]);
    const yi = y[i] == null ? NaN : Number(y[i]);
    const finite = Number.isFinite(xi) && Number.isFinite(yi);
    if (finite && prevFinite && xi - prevX > threshold) {
      hasGap = true;
      break;
    }
    if (finite) {
      prevX = xi;
      prevFinite = true;
    } else {
      prevFinite = false;
    }
  }
  if (!hasGap) return { x, y };

  const outX = [];
  const outY = [];
  prevX = NaN;
  prevFinite = false;
  for (let i = 0; i < n; i += 1) {
    const xi = Number(x[i]);
    const rawY = y[i];
    const yi = rawY == null ? NaN : Number(rawY);
    const finite = Number.isFinite(xi) && Number.isFinite(yi);
    if (finite && prevFinite && xi - prevX > threshold) {
      outX.push((prevX + xi) / 2);
      outY.push(null);
    }
    outX.push(x[i]);
    outY.push(rawY);
    if (finite) {
      prevX = xi;
      prevFinite = true;
    } else {
      prevFinite = false;
    }
  }
  return { x: outX, y: outY };
}

function decimateSegment(x, y, start, end, buckets) {
  const count = end - start;
  if (count <= buckets * 2) {
    return {
      x: Array.from(x).slice(start, end),
      y: Array.from(y).slice(start, end),
    };
  }
  const outX = [x[start]];
  const outY = [y[start]];
  const innerStart = start + 1;
  const innerEnd = end - 1;
  const innerCount = innerEnd - innerStart;
  const step = innerCount / buckets;

  for (let b = 0; b < buckets; b += 1) {
    const bLo = innerStart + Math.floor(b * step);
    const bHi = Math.min(innerEnd, b === buckets - 1 ? innerEnd : innerStart + Math.floor((b + 1) * step));
    if (bLo >= bHi) continue;

    let minIdx = -1;
    let maxIdx = -1;
    let minVal = Infinity;
    let maxVal = -Infinity;
    for (let i = bLo; i < bHi; i += 1) {
      const raw = y[i];
      const val = raw == null ? NaN : Number(raw);
      if (!Number.isFinite(val)) continue;
      if (val < minVal) { minVal = val; minIdx = i; }
      if (val > maxVal) { maxVal = val; maxIdx = i; }
    }
    if (minIdx === -1) continue;
    if (minIdx === maxIdx) {
      outX.push(x[minIdx]);
      outY.push(y[minIdx]);
    } else if (minIdx < maxIdx) {
      outX.push(x[minIdx], x[maxIdx]);
      outY.push(y[minIdx], y[maxIdx]);
    } else {
      outX.push(x[maxIdx], x[minIdx]);
      outY.push(y[maxIdx], y[minIdx]);
    }
  }
  outX.push(x[end - 1]);
  outY.push(y[end - 1]);
  return { x: outX, y: outY };
}

export function decimateMinMax(x, y, maxBuckets = 1600, xRange = null) {
  const n = Math.min(Array.isArray(x) || ArrayBuffer.isView(x) ? x.length : 0, Array.isArray(y) || ArrayBuffer.isView(y) ? y.length : 0);
  if (n === 0) return { x: [], y: [] };

  let start = 0;
  let end = n;
  if (Array.isArray(xRange) && xRange.length === 2 && Number.isFinite(Number(xRange[0])) && Number.isFinite(Number(xRange[1]))) {
    const lo = Number(xRange[0]);
    const hi = Number(xRange[1]);
    while (start < n && Number(x[start]) < lo) start += 1;
    if (start > 0) start -= 1;
    while (end > start && Number(x[end - 1]) > hi) end -= 1;
    if (end < n) end += 1;
  }

  const count = end - start;
  const buckets = Math.max(16, Math.floor(Number(maxBuckets) || 1600));
  if (count <= buckets * 2) {
    if (start === 0 && end === n) return { x, y };
    return { x: Array.from(x).slice(start, end), y: Array.from(y).slice(start, end) };
  }

  // Split around null/non-finite breaks so excluded-gap separators stay intact.
  const segments = [];
  let segStart = -1;
  let totalFinite = 0;
  for (let i = start; i < end; i += 1) {
    const raw = y[i];
    const ok = raw != null && Number.isFinite(Number(raw)) && Number.isFinite(Number(x[i]));
    if (ok) {
      if (segStart === -1) segStart = i;
    } else if (segStart !== -1) {
      segments.push([segStart, i, x[i]]);
      totalFinite += i - segStart;
      segStart = -1;
    }
  }
  if (segStart !== -1) {
    segments.push([segStart, end, null]);
    totalFinite += end - segStart;
  }
  if (!segments.length) return { x: [], y: [] };
  if (segments.length === 1 && segments[0][0] === start && segments[0][1] === end) {
    return decimateSegment(x, y, start, end, buckets);
  }

  const outX = [];
  const outY = [];
  segments.forEach(([sLo, sHi, sepX], idx) => {
    const share = Math.max(16, Math.round((buckets * (sHi - sLo)) / Math.max(totalFinite, 1)));
    const seg = decimateSegment(x, y, sLo, sHi, share);
    for (let i = 0; i < seg.x.length; i += 1) {
      outX.push(seg.x[i]);
      outY.push(seg.y[i]);
    }
    if (idx < segments.length - 1) {
      const nextLo = segments[idx + 1][0];
      outX.push(sepX != null && Number.isFinite(Number(sepX)) ? sepX : (Number(x[sHi - 1]) + Number(x[nextLo])) / 2);
      outY.push(null);
    }
  });
  return { x: outX, y: outY };
}
