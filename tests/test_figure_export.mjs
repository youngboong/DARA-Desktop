import assert from 'node:assert/strict';

{
  const { FIGURE_STYLE_DEFAULT, FIGURE_STYLE_KEY, figureStyle, figureStylePairs, readFigureStyle, withFigureParams, writeFigureStyle } =
    await import('../src/dara/server/ui/src/components/figureExport.mjs');
  const { figureHref } = await import('../src/dara/server/ui/src/components/confidence.mjs');
  const { seriesFigureHref } = await import('../src/dara/server/ui/src/components/seriesTrends.mjs');
  // unknown or damaged choices fall back to the report figure's defaults
  assert.deepEqual(figureStyle({ peaks: 'dots', names: 'strips', bars: 'no', widthMm: 85, format: 'gif', dpi: 150, range: 'bad' }),
    { ...FIGURE_STYLE_DEFAULT, names: 'strips', widthMm: 85 });
  assert.equal(FIGURE_STYLE_DEFAULT.dpi, 600);
  assert.equal(FIGURE_STYLE_DEFAULT.range, 'full');
  assert.equal(FIGURE_STYLE_DEFAULT.reportHkl, false);
  // backward compatibility with legacy localStorage entries (missing dpi / range / reportHkl)
  assert.deepEqual(figureStyle({ peaks: 'symbols', names: 'legend', bars: false, widthMm: 85, format: 'pdf' }),
    { peaks: 'symbols', names: 'legend', bars: false, widthMm: 85, format: 'pdf', dpi: 600, range: 'full', reportHkl: false });
  assert.equal(figureStyle({ reportHkl: true }).reportHkl, true);
  assert.equal(figureStyle({ reportHkl: 'yes' }).reportHkl, false);
  const store = new Map();
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  assert.deepEqual(readFigureStyle(storage), FIGURE_STYLE_DEFAULT);
  writeFigureStyle(storage, { peaks: 'symbols', bars: false, format: 'pdf', dpi: 300, range: 'zoom' });
  assert.deepEqual(readFigureStyle(storage), { ...FIGURE_STYLE_DEFAULT, peaks: 'symbols', bars: false, format: 'pdf', dpi: 300, range: 'zoom' });
  store.set(FIGURE_STYLE_KEY, '{broken');
  assert.deepEqual(readFigureStyle(storage), FIGURE_STYLE_DEFAULT);
  const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.deepEqual(readFigureStyle(blocked), FIGURE_STYLE_DEFAULT);
  writeFigureStyle(blocked, FIGURE_STYLE_DEFAULT); // no throw
  assert.deepEqual(readFigureStyle(null), FIGURE_STYLE_DEFAULT);
  // only what differs from the server default goes in the URL
  assert.deepEqual(figureStylePairs(FIGURE_STYLE_DEFAULT), []);
  assert.deepEqual(figureStylePairs({ peaks: 'none', names: 'strips', bars: false }), [['peaks', 'none'], ['names', 'strips'], ['bars', '0']]);
  assert.equal(figureStyle({ names: 'yaxis' }).names, 'yaxis');
  assert.deepEqual(figureStylePairs({ names: 'yaxis' }), [['names', 'yaxis']]);
  assert.equal(figureStyle({ widthMm: 120 }).widthMm, 120);
  assert.equal(figureStyle({ widthMm: 120.36 }).widthMm, 120.4);
  assert.equal(figureStyle({ widthMm: 10 }).widthMm, FIGURE_STYLE_DEFAULT.widthMm);
  assert.equal(figureStyle({ widthMm: 400 }).widthMm, FIGURE_STYLE_DEFAULT.widthMm);
  assert.equal(figureStyle({ widthMm: true }).widthMm, FIGURE_STYLE_DEFAULT.widthMm);
  assert.deepEqual(figureStylePairs({ format: 'png', dpi: 300 }), [['dpi', '300']]);
  assert.deepEqual(figureStylePairs({ format: 'svg', dpi: 300 }), [], 'dpi is omitted for vector formats');
  assert.equal(figureHref('/api', 7, 'svg', undefined, false, 170, FIGURE_STYLE_DEFAULT), '/api/task/7/figure.svg');
  assert.equal(figureHref('/api', 7, 'png', 2, false, 85, { peaks: 'symbols' }), '/api/task/7/figure.png?idx=2&width_mm=85&peaks=symbols');
  assert.equal(seriesFigureHref('/api', 's', { format: 'svg', style: { bars: false } }), '/api/series/s/figure.svg?bars=0');
  // withFigureParams appends dpi (PNG only, non-default) and zoomed 2θ bounds without duplicating dpi
  assert.equal(withFigureParams('/api/task/7/figure.png', { format: 'png', dpi: 300, range: 'zoom' }, [20, 50]),
    '/api/task/7/figure.png?dpi=300&two_theta_min=20.00&two_theta_max=50.00');
  assert.equal(withFigureParams('/api/task/7/figure.png?dpi=300', { format: 'png', dpi: 300, range: 'zoom' }, [20.5, 50.25]),
    '/api/task/7/figure.png?dpi=300&two_theta_min=20.50&two_theta_max=50.25');
  assert.equal(withFigureParams('/api/task/7/figure.svg?sel=version:2', { format: 'svg', dpi: 300, range: 'zoom' }, [20, 50]),
    '/api/task/7/figure.svg?sel=version:2&two_theta_min=20.00&two_theta_max=50.00');
  assert.equal(withFigureParams('/api/task/7/figure.png', { format: 'png', dpi: 600, range: 'zoom' }, null),
    '/api/task/7/figure.png');
  assert.equal(withFigureParams('/api/task/7/figure.png', { format: 'png', dpi: 600, range: 'custom' }, [20, 50], [15.5, 45.25]),
    '/api/task/7/figure.png?two_theta_min=15.50&two_theta_max=45.25');
  assert.equal(withFigureParams('/api/task/7/figure.png', { format: 'png', dpi: 600, range: 'custom' }, null, [45, 15]),
    '/api/task/7/figure.png');
  console.log('figure style ok');
}
