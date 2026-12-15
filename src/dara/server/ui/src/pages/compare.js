import React from 'react';
import { Alert, Button, Checkbox, InputNumber, Radio, Select, Space, Spin, Switch, Table, Tooltip, Typography } from 'antd';
import { DownloadOutlined, InfoCircleOutlined, ReloadOutlined } from '@ant-design/icons';
import Loadable from 'react-loadable';
import Layout from '../components/Layout';
import {
  comparisonTraces, differenceCsv, differenceCurves, mapMatrix, measuredAngularBounds, parseComparisonTaskIds, parseSeriesValues, shownIntensities,
} from '../components/patternComparison.mjs';
import { TRAY_LINES } from '../components/composition.mjs';
import { viewChangeFromRelayout } from '../components/plotNavigation.mjs';
import { NAVIGATION_CONFIG, NAVIGATION_DRAGMODE, NAVIGATION_HELP } from '../components/usePlotView';
import { MiddleText } from '../components/ResultColumns';
import { errorText } from '../components/exportTable';
import { middleSplit } from '../components/resultsList.mjs';
import { taskHref } from '../components/sampleNav.mjs';

const URL = process.env.NODE_ENV === 'production' ? '/api' : 'http://localhost:8001/api';
const Plotly = Loadable({
  // RefinementPlotly registers scatter only; the map adds the heatmap trace to the same Plotly core here.
  loader: () => Promise.all([import('../components/RefinementPlotly'), import('plotly.js/lib/core'), import('plotly.js/lib/heatmap')])
    .then(([component, core, heatmap]) => { (core.default || core).register([heatmap.default || heatmap]); return component; }),
  loading: ({ timedOut }) => timedOut ? <Alert type="error" message="Plot failed to load. Refresh to retry." /> : <Spin />,
  timeout: 20000,
});

// Sequential, one hue (data blue of the theme), light to dark.
const MAP_COLORS = [[0, '#f7f8f5'], [0.25, '#c5d6e3'], [0.55, '#7ea3c0'], [0.8, '#3f6c8f'], [1, '#1b3348']];
const AXIS = { showline: true, mirror: true, ticks: 'outside', zeroline: false };
const VIEWS = [
  { value: 'stack', label: 'Overlay / stack' },
  { value: 'map', label: 'Map' },
  { value: 'difference', label: 'Difference' },
];
// At most about 40 characters; the end that tells a series apart ("…--8min") stays.
const shortName = pattern => {
  const [head, tail] = middleSplit(pattern.name);
  const room = 40 - tail.length;
  return `#${pattern.task_id} ${head.length > room ? `${head.slice(0, room - 1)}…` : head}${tail}`;
};
// A series variable with only a few values reads as categories: a linear axis would stretch two
// rows over -1…11 with empty space between them.
const FEW_VALUES = 6;
const finiteOrNull = value => (value === null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));

function saveText(text, filename) {
  const link = document.createElement('a');
  link.href = window.URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  link.download = filename;
  link.click();
  window.URL.revokeObjectURL(link.href);
}

function MeasuredComparePage({ location }) {
  const params = new URLSearchParams(location.search);
  const taskQuery = params.get('tasks') || '';
  // A series passes its variable (temperature, time) per task: the map uses it as its y axis.
  const valuesQuery = params.get('values') || '';
  const unit = params.get('unit') || '';
  // Where the comparison was opened from: a series, or a Results view (its query in `back`).
  const seriesId = params.get('from') === 'series' ? params.get('id') : null;
  const backQuery = params.get('back') || '';
  const initialRange = [finiteOrNull(params.get('xmin')), finiteOrNull(params.get('xmax'))];
  const [patterns, setPatterns] = React.useState([]);
  const [errors, setErrors] = React.useState([]);
  const [loading, setLoading] = React.useState(true);
  const [attempt, setAttempt] = React.useState(0);
  // View, normalisation, √I and the 2θ range are kept in the address (a reload or a shared link keeps them).
  const [view, setView] = React.useState(() => (['stack', 'map', 'difference'].includes(params.get('view')) ? params.get('view') : 'stack'));
  const [normalize, setNormalize] = React.useState(() => params.get('norm') !== '0');
  const [sqrt, setSqrt] = React.useState(() => params.get('sqrt') === '1');
  const [offset, setOffset] = React.useState(110);
  const lastOffset = React.useRef(110);
  const [minimum, setMinimum] = React.useState(null);
  const [maximum, setMaximum] = React.useState(null);
  const [range, setRange] = React.useState(() => (initialRange[0] !== null && initialRange[1] !== null && initialRange[0] < initialRange[1] ? initialRange : undefined));
  const [viewRevision, setViewRevision] = React.useState(0);
  const [pair, setPair] = React.useState([null, null]); // task ids of A and B
  const [scale, setScale] = React.useState('auto'); // 'auto' or the factor k of B

  React.useEffect(() => {
    const controller = new AbortController();
    const ids = parseComparisonTaskIds(taskQuery);
    setLoading(true);
    setErrors([]);
    setPatterns([]);
    Promise.all(ids.map(async taskId => {
      try {
        const response = await fetch(`${URL}/task/${taskId}/pattern`, { signal: controller.signal });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : `HTTP ${response.status}`);
        // Legends, the map and the A/B lists name a pattern by its sample; the file stays in the table.
        return { pattern: { ...body, file: body.name, name: body.sample || body.name } };
      } catch (error) {
        return { error: `Task ${taskId}: ${errorText(error)}` };
      }
    })).then(outcomes => {
      if (controller.signal.aborted) return;
      const loaded = outcomes.filter(item => item.pattern).map(item => item.pattern);
      setPatterns(loaded);
      setErrors(outcomes.filter(item => item.error).map(item => item.error));
      setPair([loaded[0]?.task_id ?? null, loaded[1]?.task_id ?? null]);
      const bounds = measuredAngularBounds(loaded);
      setMinimum(range ? range[0] : bounds ? bounds[0] : null);
      setMaximum(range ? range[1] : bounds ? bounds[1] : null);
      setLoading(false);
    });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskQuery, attempt]);

  React.useEffect(() => {
    const next = new URLSearchParams(window.location.search);
    const set = (key, value) => (value === null ? next.delete(key) : next.set(key, value));
    set('view', view === 'stack' ? null : view);
    set('norm', normalize ? null : '0');
    set('sqrt', sqrt ? '1' : null);
    set('xmin', range ? String(Number(Math.min(...range).toFixed(3))) : null);
    set('xmax', range ? String(Number(Math.max(...range).toFixed(3))) : null);
    window.history.replaceState(window.history.state, '', `${window.location.pathname}?${next.toString().replace(/%2C/g, ',')}`);
  }, [view, normalize, sqrt, range]);

  const traces = React.useMemo(() => comparisonTraces(patterns, { normalize, offset, sqrt }), [patterns, normalize, offset, sqrt]);
  const seriesValues = React.useMemo(() => {
    const ids = parseComparisonTaskIds(taskQuery);
    const values = parseSeriesValues(valuesQuery, ids.length);
    if (!values) return null;
    const byId = new Map(ids.map((id, index) => [id, values[index]]));
    return patterns.map(pattern => byId.get(pattern.task_id));
  }, [taskQuery, valuesQuery, patterns]);
  const map = React.useMemo(() => (view === 'map' && patterns.length > 1 ? mapMatrix(patterns, { normalize, sqrt, values: seriesValues }) : null),
    [view, patterns, normalize, sqrt, seriesValues]);
  const patternA = patterns.find(pattern => pattern.task_id === pair[0]);
  const patternB = patterns.find(pattern => pattern.task_id === pair[1]);
  const difference = React.useMemo(() => (view === 'difference' && patternA && patternB && patternA !== patternB
    ? differenceCurves(patternA, patternB, scale) : null), [view, patternA, patternB, scale]);
  const wavelengths = new Set(patterns.map(pattern => pattern.wavelength).filter(Boolean));
  const missingRadiation = patterns.some(pattern => !pattern.wavelength);
  // Zoom and pan stay inside the measured 2θ range; the view starts there (no autorange padding).
  const bounds = React.useMemo(() => measuredAngularBounds(patterns), [patterns]);
  const validRange = minimum !== null && maximum !== null && Number.isFinite(minimum) && Number.isFinite(maximum) && minimum < maximum;
  // The stack offset follows the shown scale: 110 for patterns normalised to 100, else 1.1 × the
  // largest shown value (√I of the counts with √I on).
  const offsetFor = (norm, root) => (norm ? 110 : Math.ceil(1.1 * patterns.reduce((size, pattern) => shownIntensities(pattern.intensities, { normalize: false, sqrt: root })
    .reduce((top, value) => (Number.isFinite(value) ? Math.max(top, Math.abs(value)) : top), size), 0)));
  const changeNormalization = value => {
    const nextOffset = offsetFor(value, sqrt);
    lastOffset.current = nextOffset;
    setNormalize(value);
    if (offset > 0) setOffset(nextOffset);
    setViewRevision(previous => previous + 1);
  };
  const changeSqrt = value => {
    const nextOffset = offsetFor(normalize, value);
    lastOffset.current = nextOffset;
    setSqrt(value);
    if (offset > 0) setOffset(nextOffset);
    setViewRevision(previous => previous + 1);
  };
  const toggleStackOverlay = () => {
    if (offset > 0) {
      lastOffset.current = offset;
      setOffset(0);
    } else {
      setOffset(lastOffset.current || offsetFor(normalize, sqrt) || 110);
    }
  };
  const applyRange = () => {
    if (!validRange) return;
    setRange([minimum, maximum]);
    setViewRevision(previous => previous + 1);
  };
  // Server-rendered links keep the build's address on hydration: the breadcrumb is drawn again once mounted.
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => { setMounted(true); }, []);
  const resetView = () => {
    const bounds = measuredAngularBounds(patterns);
    setRange(undefined);
    setMinimum(bounds ? bounds[0] : null);
    setMaximum(bounds ? bounds[1] : null);
    setViewRevision(previous => previous + 1);
  };
  const xRange = (range || bounds) ? [...(range || bounds)] : undefined;
  const intensityTitle = `${normalize ? 'Normalized' : 'Measured'} ${sqrt ? '√intensity' : 'intensity'}`;

  let plot = null;
  if (view === 'stack') {
    const legendHeight = Math.ceil(patterns.length / 3) * 24;
    plot = { data: traces, layout: {
      height: 480 + legendHeight,
      margin: { t: 20, l: 80, r: 24, b: 64 + legendHeight },
      yaxis: { title: `${intensityTitle}${offset > 0 ? ' + offset' : ''}`, showline: true, ticks: 'outside', zeroline: false },
      legend: { orientation: 'h', x: 0, y: -0.14, xanchor: 'left', yanchor: 'top' },
      colorway: TRAY_LINES,
    } };
  } else if (view === 'map' && map) {
    const rows = map.y.length;
    const linear = map.numeric && rows > FEW_VALUES;
    const rowLabels = map.numeric ? map.y.map(value => `${value}${unit ? ` ${unit}` : ''}`) : map.labels;
    plot = { data: [{
      type: 'heatmap', x: map.x, y: linear ? map.y : rowLabels, z: map.z, colorscale: MAP_COLORS, zsmooth: false,
      colorbar: { title: { text: intensityTitle, side: 'right' }, thickness: 12, outlinewidth: 0 },
      hovertemplate: `2θ %{x:.3f}°<br>${linear ? `%{y} ${unit}` : '%{y}'}<br>${intensityTitle} %{z:.4g}<extra></extra>`,
    }], layout: {
      height: Math.max(380, 140 + rows * 28),
      margin: { t: 20, l: map.numeric ? 85 : 260, r: 25, b: 60 },
      yaxis: { ...AXIS, title: map.numeric ? (unit || 'Series variable') : '', type: linear ? 'linear' : 'category', automargin: true },
    } };
  } else if (view === 'difference' && difference) {
    plot = { data: [
      { type: 'scatter', mode: 'lines', name: `A: ${shortName(patternA)}`, x: difference.x, y: difference.a, line: { width: 1.25, color: TRAY_LINES[0] },
        hovertemplate: '2θ %{x:.4f}°<br>A %{y:.4g}<extra></extra>' },
      { type: 'scatter', mode: 'lines', name: `${difference.k === 1 ? '' : `${Number(difference.k.toPrecision(4))}·`}B: ${shortName(patternB)}`,
        x: difference.x, y: difference.b, line: { width: 1.25, color: TRAY_LINES[1] }, hovertemplate: '2θ %{x:.4f}°<br>k·B %{y:.4g}<extra></extra>' },
      { type: 'scatter', mode: 'lines', name: 'A − k·B', x: difference.x, y: difference.difference, xaxis: 'x', yaxis: 'y2',
        line: { width: 1, color: '#8c8c8c' }, hovertemplate: '2θ %{x:.4f}°<br>A − k·B %{y:.4g}<extra></extra>' },
    ], layout: {
      height: 600,
      margin: { t: 40, l: 85, r: 25, b: 60 },
      yaxis: { ...AXIS, title: 'Measured intensity', domain: [0.34, 1] },
      yaxis2: { ...AXIS, title: 'A − k·B', domain: [0, 0.26], anchor: 'x', zeroline: true, zerolinecolor: '#c9cdc6' },
      legend: { orientation: 'h', x: 0, y: 1.02, xanchor: 'left', yanchor: 'bottom' },
    } };
  }
  const overlapNote = view === 'map' && map?.grid.differs
    ? `2θ ranges differ; showing common range ${map.grid.range[0].toFixed(2)}–${map.grid.range[1].toFixed(2)}°.`
    : null;

  const crumb = seriesId ? { href: `/series/?id=${encodeURIComponent(seriesId)}`, text: 'Series' }
    : { href: backQuery ? `/results?${new URLSearchParams(backQuery).toString()}` : '/results', text: 'Results' };
  const ready = !loading && patterns.length >= 2;
  const wavelengthList = [...wavelengths];
  const wavelengthWarning = ready && patterns.length > 1 && (wavelengths.size > 1 || missingRadiation)
    ? (wavelengths.size > 1
      ? `Wavelength mismatch (${wavelengthList.join(', ')}${missingRadiation ? ', unrecorded' : ''}) — 2θ peak positions are not directly comparable.`
      : 'Wavelength not recorded for one or more selected patterns.')
    : null;
  return <Layout hasSider={false} title="Compare patterns">
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <div className="dara-page-head" style={{ marginBottom: 0 }}>
        <h1>
          <a key={mounted ? 'client' : 'server'} href={crumb.href} style={{ fontWeight: 400 }}>{crumb.text}</a>
          {' › '}Compare patterns
        </h1>
        {ready ? <Tooltip title={NAVIGATION_HELP}>
          <Button type="text" size="small" icon={<InfoCircleOutlined />} aria-label="Comparison notes" style={{ color: 'var(--dara-text-hint)' }} />
        </Tooltip> : null}
        {ready && view === 'difference' ? <div className="dara-page-actions">
          <Button icon={<DownloadOutlined />} disabled={!difference}
            onClick={() => saveText(differenceCsv(difference, `#${patternA.task_id} ${patternA.name}`, `#${patternB.task_id} ${patternB.name}`),
              `dara_difference_${patternA.task_id}-${patternB.task_id}.csv`)}>Download CSV</Button>
        </div> : null}
      </div>
      {loading ? <div style={{ padding: '48px 0', textAlign: 'center' }}><Spin /></div> : null}
      {!loading && patterns.length < 2 ? (errors.length ? <div className="dara-empty" role="alert">
        <h3>Failed to load patterns</h3>
        <ul className="dara-error-list">{errors.map(error => <li key={error}>{error}</li>)}</ul>
        <div className="dara-empty-actions"><Button type="primary" icon={<ReloadOutlined />} onClick={() => setAttempt(value => value + 1)}>Retry</Button>
          <Button href={crumb.href}>{`Back to ${crumb.text}`}</Button></div>
      </div> : <div className="dara-empty">
        <h3>No patterns selected</h3>
        <p>Select 2–20 completed tasks in Results.</p>
        <div className="dara-empty-actions"><Button type="primary" href={crumb.href}>{`Go to ${crumb.text}`}</Button><Button href="/">Submit pattern</Button></div>
      </div>) : null}
      {ready && errors.length ? <Alert type="error" showIcon
        message={errors.length === 1 ? errors[0] : `${errors.length} patterns failed to load: ${errors.join('; ')}`} /> : null}
      {wavelengthWarning ? <Alert type="warning" showIcon message={wavelengthWarning} /> : null}
      {ready && patterns.some(pattern => pattern.dropped_points > 0) && <Alert type="warning" showIcon message="Non-finite intensity points omitted." />}
      {ready && <div className="dara-toolbar" style={{ marginBottom: 0 }}>
        {patterns.length > 1 ? <div className="dara-toolbar-group">
          <Radio.Group size="small" optionType="button" aria-label="Comparison view" value={view} options={VIEWS}
            onChange={event => { setView(event.target.value); setViewRevision(previous => previous + 1); }} />
        </div> : null}
        {view !== 'difference' ? <div className="dara-toolbar-group" aria-label="Intensity">
          <Tooltip title="Normalize max |I| to 100">
            <label className="dara-toolbar-item"><span>Normalize</span><Switch size="small" checked={normalize} onChange={changeNormalization} aria-label="Normalize max intensity to 100" /></label>
          </Tooltip>
          <Tooltip title="Square-root intensity (highlights weak peaks)">
            <label className="dara-toolbar-item"><span>√I</span><Switch size="small" checked={sqrt} onChange={changeSqrt} aria-label="Square-root intensity" /></label>
          </Tooltip>
        </div> : null}
        {view === 'stack' ? <div className="dara-toolbar-group">
          <label className="dara-toolbar-item" htmlFor="pattern-offset">Offset
            <InputNumber size="small" id="pattern-offset" min={0} value={offset} onChange={value => {
              const next = value ?? 0;
              if (next > 0) lastOffset.current = next;
              setOffset(next);
            }} style={{ width: 76 }} /></label>
          <Button size="small" onClick={toggleStackOverlay}>{offset > 0 ? 'Overlay' : 'Stack'}</Button>
        </div> : null}
        {view === 'difference' ? <div className="dara-toolbar-group" aria-label="Difference">
          {['A', 'B'].map((name, index) => <label key={name} className="dara-toolbar-item"><span>{name}</span>
            <Select size="small" aria-label={`Pattern ${name}`} value={pair[index]} style={{ width: 220 }} dropdownMatchSelectWidth={false}
              onChange={value => setPair(previous => (index ? [previous[0], value] : [value, previous[1]]))}
              options={patterns.map(pattern => ({ value: pattern.task_id, label: shortName(pattern) }))} /></label>)}
          <label className="dara-toolbar-item"><Tooltip title="A − k·B (Auto minimizes Σ(A − k·B)²)"><span>k</span></Tooltip>
            <InputNumber size="small" aria-label="Scale factor of B" min={0} step={0.05} value={difference ? Number(difference.k.toPrecision(5)) : null}
              disabled={scale === 'auto'} onChange={value => setScale(Number.isFinite(value) ? value : 1)} style={{ width: 88 }} /></label>
          <Checkbox checked={scale === 'auto'} onChange={event => setScale(event.target.checked ? 'auto' : Number((difference?.k ?? 1).toPrecision(5)))}>Auto</Checkbox>
        </div> : null}
        <div className="dara-toolbar-group">
          <label className="dara-toolbar-item" htmlFor="comparison-theta-min">2θ (°)
            <InputNumber size="small" id="comparison-theta-min" aria-label="Minimum two theta" precision={2} value={minimum} onChange={setMinimum} onPressEnter={applyRange} style={{ width: 74 }} /></label>
          <span>–</span>
          <InputNumber size="small" aria-label="Maximum two theta" precision={2} value={maximum} onChange={setMaximum} onPressEnter={applyRange} style={{ width: 74 }} />
          <Button size="small" disabled={!validRange} onClick={applyRange}>Apply</Button>
          <Button size="small" onClick={resetView}>Reset view</Button>
        </div>
      </div>}
      {overlapNote ? <Typography.Text className="dara-footnote">{overlapNote}</Typography.Text> : null}
      {view === 'map' && patterns.length > 1 && !map ? <Alert type="warning" showIcon message="No overlapping 2θ range to map." /> : null}
      {ready && view === 'difference' && pair[0] === pair[1] ? <Alert type="info" showIcon message="Select two distinct patterns for A and B." /> : null}
      {view === 'difference' && difference && !difference.x.length ? <Alert type="warning" showIcon message="No 2θ overlap between A and B." /> : null}
      {ready && plot && <Plotly
        data={plot.data}
        layout={{
          autosize: true, hovermode: 'closest', dragmode: NAVIGATION_DRAGMODE, uirevision: `${taskQuery}-${view}-${viewRevision}`,
          ...plot.layout,
          // A copy: Plotly writes box zooms into the range array it is given, and bounds is the zoom limit.
          xaxis: { ...AXIS, title: '2θ (°)', range: xRange, autorange: !xRange, ...(view === 'difference' ? { anchor: 'y2' } : {}) },
        }}
        onRelayout={event => {
          const change = viewChangeFromRelayout(event, { full: bounds });
          if (change.xRange) { setRange(change.xRange); setMinimum(Number(Math.min(...change.xRange).toFixed(3))); setMaximum(Number(Math.max(...change.xRange).toFixed(3))); }
        }}
        onDoubleClick={resetView} xBounds={bounds}
        config={{ responsive: true, displaylogo: false, ...NAVIGATION_CONFIG, toImageButtonOptions: { format: 'svg', filename: `dara-pattern-${view}` } }}
        style={{ width: '100%' }} useResizeHandler
      />}
      {ready && <Table size="small" className="dara-results-table" rowKey="task_id" dataSource={patterns} pagination={false} scroll={{ x: 640 }} columns={[
        { title: 'ID', dataIndex: 'task_id', width: 60, className: 'dara-num' },
        { title: 'Sample / file', render: (_, row, index) => <div className="dara-row-name">
          <span aria-hidden="true" style={{
            display: 'inline-block', width: 10, height: 10, borderRadius: 2,
            background: TRAY_LINES[index % TRAY_LINES.length], flexShrink: 0, alignSelf: 'center',
          }} />
          <a href={taskHref(row.task_id, { ids: patterns.map(pattern => pattern.task_id), back: seriesId ? `from=series&id=${seriesId}` : backQuery })}
            className="dara-row-primary">{row.name}</a>
          {row.file && row.file !== row.name ? <MiddleText text={row.file} className="dara-row-file" /> : null}
        </div> },
        ...(seriesValues ? [{ title: unit ? `Variable (${unit})` : 'Variable', className: 'dara-num', render: (_, row, index) => seriesValues[index] }] : []),
        { title: '2θ range (°)', className: 'dara-num', render: (_, row) => `${row.angles[0].toFixed(3)}–${row.angles[row.angles.length - 1].toFixed(3)}` },
        { title: 'Points', className: 'dara-num', render: (_, row) => row.angles.length },
        { title: 'Analysis wavelength', dataIndex: 'wavelength', render: value => value || 'Not recorded' },
        { title: 'Pattern source', dataIndex: 'source' },
      ]} />}
    </Space>
  </Layout>;
}

export default function ComparePage({ location }) {
  return <MeasuredComparePage location={location} />;
}
