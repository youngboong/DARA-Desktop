import React from 'react';
import { Link, navigate } from 'gatsby';
import {
  Alert, Button, Checkbox, Dropdown, InputNumber, Radio, Select, Space, Spin, Switch, Table, Tag, Tooltip, Typography,
} from 'antd';
import {
  ArrowDownOutlined, ArrowUpOutlined, CloseOutlined, DownloadOutlined, DownOutlined,
  LineChartOutlined, ReloadOutlined, SwapOutlined,
} from '@ant-design/icons';
import { CrispInfoIcon } from '../components/CrispIcons';
import Loadable from 'react-loadable';
import Layout from '../components/Layout';
import { spaClick } from '../components/HeaderMenu';
import {
  MAX_LINE_PATTERNS, MAX_PATTERNS, applyRestyleVisibility, clipRange, commonGrid, comparisonCsv, comparisonTableOrder,
  comparisonTraces, differenceCsv, differenceCurves, mapMatrix, measuredAngularBounds, parseComparisonTaskIds,
  parseSeriesValues, patternColors, patternDashes, plotText, rangesDiffer, removePatternById, shownIntensities,
  swapPatternsById,
} from '../components/patternComparison.mjs';
import { TRAY_LINES } from '../components/composition.mjs';
import { viewChangeFromRelayout } from '../components/plotNavigation.mjs';
import { INTENSITY_TICKFORMAT, PLOT_AXIS, PLOT_LAYOUT, intensityAxisTitle } from '../components/plotTheme.mjs';
import { NAVIGATION_CONFIG, NAVIGATION_DRAGMODE, plotNavigationHelp } from '../components/usePlotView';
import { MiddleText, PhasesCell, VerdictCell, copyWithoutLineBreaks } from '../components/ResultColumns';
import { errorText } from '../components/exportTable';
import {
  adoptedRwp, formatFixed, isIdentificationEntry, middleSplit, phaseAmounts, tasksQuery, verdictView,
} from '../components/resultsList.mjs';
import { taskHref } from '../components/sampleNav.mjs';
import { quantityLabel } from '../components/seriesTrends.mjs';

const URL = process.env.NODE_ENV === 'production' ? '/api' : 'http://localhost:8001/api';
let plotlyCore = null;
const Plotly = Loadable({
  // RefinementPlotly registers scatter only; the map adds the heatmap trace to the same Plotly core here.
  loader: () => Promise.all([import('../components/RefinementPlotly'), import('plotly.js/lib/core'), import('plotly.js/lib/heatmap')])
    .then(([component, core, heatmap]) => {
      plotlyCore = core.default || core;
      plotlyCore.register([heatmap.default || heatmap]);
      return component;
    }),
  loading: ({ error, timedOut, retry }) => (error || timedOut ? (
    <Alert type="error" showIcon message="Plot failed to load."
      action={<Button size="small" icon={<ReloadOutlined aria-hidden="true" />} onClick={retry}>Retry</Button>} />
  ) : <Spin />),
  timeout: 20000,
});

const DASH_ARRAY = { solid: undefined, dash: '5 2.5', dot: '2 2' };

// Sequential, one hue (data blue of the theme), light to dark.
const MAP_COLORS = [[0, '#f7f8f5'], [0.25, '#c5d6e3'], [0.55, '#7ea3c0'], [0.8, '#3f6c8f'], [1, '#1b3348']];
const AXIS = { ...PLOT_AXIS, showline: true, mirror: true, ticks: 'outside', zeroline: false };
const VIEWS = [
  { value: 'stack', label: 'Stack' },
  { value: 'overlay', label: 'Overlay' },
  { value: 'map', label: 'Map' },
  { value: 'difference', label: 'Difference' },
];
// At most about `length` characters of the name; the end that tells a series apart ("…--8min") stays.
const shortName = (pattern, length = 40) => {
  const [head, tail] = middleSplit(pattern.name);
  const room = length - tail.length;
  return `#${pattern.task_id} ${head.length > room ? `${head.slice(0, room - 1)}…` : head}${tail}`;
};
// A series variable with only a few values reads as categories: a linear axis would stretch two
// rows over -1…11 with empty space between them.
const FEW_VALUES = 6;
const finiteOrNull = value => (value === null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
// The stack offset follows the shown scale: 110 for patterns normalised to 100, else 1.1 × the
// largest shown value (√I of the counts with √I on).
const stackOffset = (patterns, normalize, sqrt) => (normalize ? 110 : Math.ceil(1.1 * patterns.reduce((size, pattern) => shownIntensities(pattern.intensities, { normalize: false, sqrt })
  .reduce((top, value) => (Number.isFinite(value) ? Math.max(top, Math.abs(value)) : top), size), 0)));

function saveText(text, filename) {
  const link = document.createElement('a');
  link.href = window.URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  link.download = filename;
  link.click();
  window.URL.revokeObjectURL(link.href);
}

function CompareTaskPicker({ initialPatterns, crumb, backQuery, seriesId }) {
  const [tasks, setTasks] = React.useState([]);
  const [pickerLoading, setPickerLoading] = React.useState(true);
  const [picked, setPicked] = React.useState(() => initialPatterns.map(pattern => pattern.task_id));

  React.useEffect(() => {
    setPicked(initialPatterns.map(pattern => pattern.task_id));
  }, [initialPatterns]);

  React.useEffect(() => {
    const controller = new AbortController();
    setPickerLoading(true);
    fetch(`${URL}/tasks?${tasksQuery({ page: 1, limit: MAX_PATTERNS, state: 'COMPLETED' })}`, { signal: controller.signal })
      .then(response => (response.ok ? response.json() : null))
      .then(body => {
        if (!controller.signal.aborted && body?.tasks) setTasks(body.tasks);
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setPickerLoading(false);
      });
    return () => controller.abort();
  }, []);

  const options = React.useMemo(() => {
    const byId = new Map();
    initialPatterns.forEach(pattern => {
      byId.set(pattern.task_id, `#${pattern.task_id} ${pattern.name}`);
    });
    tasks.forEach(entry => {
      if (!byId.has(entry.fw_id)) {
        const labelName = String(entry.sample || '').trim() || entry.name || `Task ${entry.fw_id}`;
        byId.set(entry.fw_id, `#${entry.fw_id} ${labelName}`);
      }
    });
    return [...byId.entries()].map(([value, label]) => ({ value, label }));
  }, [initialPatterns, tasks]);

  const canCompare = picked.length >= 2 && picked.length <= MAX_PATTERNS;
  const compareParams = new URLSearchParams();
  if (canCompare) compareParams.set('tasks', picked.join(','));
  if (seriesId) {
    compareParams.set('from', 'series');
    compareParams.set('id', seriesId);
  } else if (backQuery) {
    compareParams.set('back', backQuery);
  }
  const target = `/compare/?${compareParams.toString().replace(/%2C/g, ',')}`;

  return <div className="dara-empty">
    {initialPatterns.length
      ? <><h2>Only one pattern selected</h2><p>{`Select at least one more completed task (2–${MAX_PATTERNS} total).`}</p></>
      : <><h2>No patterns selected</h2><p>{`Choose 2–${MAX_PATTERNS} completed tasks below or select them in Results.`}</p></>}
    <div style={{ marginBottom: 16 }}>
      <Select
        mode="multiple"
        showSearch
        allowClear
        optionFilterProp="label"
        placeholder="Search completed tasks by ID, sample, or file name"
        aria-label="Select completed tasks to compare"
        value={picked}
        onChange={setPicked}
        options={options}
        loading={pickerLoading}
        notFoundContent={pickerLoading ? <Spin size="small" /> : 'No completed tasks found'}
        maxTagCount="responsive"
        style={{ width: '100%', maxWidth: 520 }}
      />
    </div>
    <div className="dara-empty-actions">
      <Button type="primary" icon={<LineChartOutlined aria-hidden="true" />} disabled={!canCompare}
        href={canCompare ? target : undefined} onClick={canCompare ? spaClick(target) : undefined}>
        {`Compare patterns (${picked.length})`}
      </Button>
      <Button href={crumb.href} onClick={spaClick(crumb.href)}>{`Back to ${crumb.text}`}</Button>
      <Button href="/" onClick={spaClick('/')}>New analysis</Button>
    </div>
  </div>;
}

function MeasuredComparePage({ location }) {
  const params = new URLSearchParams(location.search);
  const taskQuery = params.get('tasks') || '';
  const urlTaskIds = parseComparisonTaskIds(taskQuery);
  const urlTaskKey = urlTaskIds.join(',');
  // A series passes its variable (temperature, time) per task: the map uses it as its y axis.
  const valuesQuery = params.get('values') || '';
  const unit = params.get('unit') || '';
  // Where the comparison was opened from: a series, or a Results view (its query in `back`).
  const seriesId = params.get('from') === 'series' ? params.get('id') : null;
  const backQuery = params.get('back') || '';
  const initialRange = [finiteOrNull(params.get('xmin')), finiteOrNull(params.get('xmax'))];
  const [patterns, setPatterns] = React.useState([]);
  const [localOrder, setLocalOrder] = React.useState(null);
  const [taskMeta, setTaskMeta] = React.useState(() => new Map());
  const [hidden, setHidden] = React.useState(() => new Set());
  const plotNodeRef = React.useRef(null);
  const loadedTaskKeyRef = React.useRef(null);
  const prevAttemptRef = React.useRef(0);
  const seriesValueMapRef = React.useRef(new Map());
  const [errors, setErrors] = React.useState([]);
  const [loading, setLoading] = React.useState(true);
  const [attempt, setAttempt] = React.useState(0);
  // View, normalisation, √I, the 2θ range, the stack offset and the difference pair with its factor are kept
  // in the address (a reload or a shared link keeps them).
  const [view, setView] = React.useState(() => (VIEWS.some(item => item.value === params.get('view')) ? params.get('view') : 'stack'));
  const [normalize, setNormalize] = React.useState(() => params.get('norm') !== '0');
  const [sqrt, setSqrt] = React.useState(() => params.get('sqrt') === '1');
  // Spacing of the Stack view. null until the patterns are loaded when they are not normalised: it follows their counts.
  const [offset, setOffset] = React.useState(() => {
    const given = finiteOrNull(params.get('offset'));
    return given !== null && given >= 0 ? given : params.get('norm') !== '0' ? 110 : null;
  });
  const [minimum, setMinimum] = React.useState(null);
  const [maximum, setMaximum] = React.useState(null);
  const [range, setRange] = React.useState(() => (initialRange[0] !== null && initialRange[1] !== null && initialRange[0] < initialRange[1] ? initialRange : undefined));
  const [viewRevision, setViewRevision] = React.useState(0);
  const [pair, setPair] = React.useState(() => ['a', 'b'].map(key => finiteOrNull(params.get(key)))); // task ids of A and B
  const [scale, setScale] = React.useState(() => {
    const given = finiteOrNull(params.get('k'));
    return given !== null && given >= 0 ? given : 'auto';
  }); // 'auto' or the factor k of B

  React.useEffect(() => {
    if (urlTaskKey === loadedTaskKeyRef.current && attempt === prevAttemptRef.current) return undefined;
    prevAttemptRef.current = attempt;
    const controller = new AbortController();
    const ids = parseComparisonTaskIds(taskQuery);
    setLoading(true);
    setLocalOrder(null);
    setErrors([]);
    setPatterns([]);
    setTaskMeta(new Map());
    const metaPromise = ids.length
      ? fetch(`${URL}/tasks?${tasksQuery({ page: 1, limit: MAX_PATTERNS, ids })}`, { signal: controller.signal })
        .then(response => (response.ok ? response.json() : null))
        .catch(() => null)
      : Promise.resolve(null);
    const patternsPromise = Promise.all(ids.map(async taskId => {
      try {
        const response = await fetch(`${URL}/task/${taskId}/pattern`, { signal: controller.signal });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : 'AUTRIX could not read its pattern.');
        // Legends, the map and the A/B lists name a pattern by its sample; the file stays in the table.
        return { pattern: { ...body, file: body.name, name: body.sample || body.name } };
      } catch (error) {
        return { error: `Task ${taskId}: ${errorText(error)}` };
      }
    }));
    Promise.all([patternsPromise, metaPromise]).then(([outcomes, metaBody]) => {
      if (controller.signal.aborted) return;
      const loaded = outcomes.filter(item => item.pattern).map(item => item.pattern);
      const parsedVals = parseSeriesValues(valuesQuery, ids.length);
      seriesValueMapRef.current = parsedVals ? new Map(ids.map((id, index) => [id, parsedVals[index]])) : new Map();
      loadedTaskKeyRef.current = urlTaskKey;
      setPatterns(loaded);
      setTaskMeta(new Map((metaBody?.tasks || []).map(entry => [entry.fw_id, entry])));
      setErrors(outcomes.filter(item => item.error).map(item => item.error));
      // Stack/Overlay draw up to MAX_LINE_PATTERNS curves at once; extra patterns start unchecked.
      setHidden(new Set(loaded.slice(MAX_LINE_PATTERNS).map(pattern => pattern.task_id)));
      // Difference A and B can pick any loaded pattern, defaulting to the first two.
      setPair(previous => previous.map((id, index) => (loaded.some(pattern => pattern.task_id === id) ? id : loaded[index]?.task_id ?? null)));
      setOffset(previous => previous ?? stackOffset(loaded.slice(0, MAX_LINE_PATTERNS), normalize, sqrt));
      const bounds = measuredAngularBounds(loaded);
      // A range of the address is cut to the measured one; with nothing of it measured the view is the full range.
      const shown = clipRange(range, bounds);
      setRange(shown || undefined);
      setMinimum(shown ? shown[0] : bounds ? bounds[0] : null);
      setMaximum(shown ? shown[1] : bounds ? bounds[1] : null);
      setLoading(false);
    });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlTaskKey, attempt]);

  // Stack and Overlay draw at most MAX_LINE_PATTERNS patterns at a time; when more are loaded, only visible ones are drawn.
  const linePatterns = React.useMemo(() => (
    patterns.length <= MAX_LINE_PATTERNS
      ? patterns
      : patterns.filter(pattern => !hidden.has(pattern.task_id)).slice(0, MAX_LINE_PATTERNS)
  ), [patterns, hidden]);
  const visibleLinePatterns = React.useMemo(
    () => linePatterns.filter(pattern => !hidden.has(pattern.task_id)),
    [linePatterns, hidden],
  );
  // The comparison as shown, as its address: it replaces the page address, and a task opened from the table carries it.
  const address = React.useMemo(() => {
    const next = new URLSearchParams(location.search);
    const set = (key, value) => (value === null ? next.delete(key) : next.set(key, value));
    if (localOrder) {
      if (localOrder.length) set('tasks', localOrder.join(','));
      else next.delete('tasks');
      if (seriesValueMapRef.current.size && localOrder.every(id => seriesValueMapRef.current.has(id))) {
        set('values', localOrder.map(id => seriesValueMapRef.current.get(id)).join(','));
      }
    }
    set('view', view === 'stack' ? null : view);
    set('norm', normalize ? null : '0');
    set('sqrt', sqrt ? '1' : null);
    set('xmin', range ? String(Number(Math.min(...range).toFixed(3))) : null);
    set('xmax', range ? String(Number(Math.max(...range).toFixed(3))) : null);
    set('offset', offset === null || (normalize && offset === 110) ? null : String(offset));
    // A and B are written when they are not the first two patterns.
    ['a', 'b'].forEach((key, index) => set(key, pair[index] !== null && pair[index] !== (patterns[index]?.task_id ?? null) ? String(pair[index]) : null));
    set('k', scale === 'auto' ? null : String(scale));
    return next.toString().replace(/%2C/g, ',');
  }, [location.search, localOrder, view, normalize, sqrt, range, offset, pair, patterns, scale]);
  React.useEffect(() => {
    window.history.replaceState(window.history.state, '', `${window.location.pathname}?${address}`);
  }, [address]);

  // Offset 0 in Stack draws the patterns on one baseline, as Overlay does.
  const stacked = view === 'stack' && offset > 0;
  const spacing = view === 'overlay' ? 0 : offset ?? 0;
  const traces = React.useMemo(() => comparisonTraces(linePatterns, {
    normalize, offset: spacing, sqrt, hidden, overlay: view === 'overlay',
  }), [linePatterns, normalize, spacing, sqrt, hidden, view]);
  const lineColors = React.useMemo(() => patternColors(linePatterns.length), [linePatterns]);
  const lineDashes = React.useMemo(() => patternDashes(linePatterns.length, { overlay: view === 'overlay' }), [linePatterns.length, view]);
  const dashedOverlay = view === 'overlay' && linePatterns.length > TRAY_LINES.length;
  const seriesValues = React.useMemo(() => (
    seriesValueMapRef.current.size && patterns.every(pattern => seriesValueMapRef.current.has(pattern.task_id))
      ? patterns.map(pattern => seriesValueMapRef.current.get(pattern.task_id))
      : null
  ), [patterns]);
  const map = React.useMemo(() => (view === 'map' && patterns.length > 1 ? mapMatrix(patterns, { normalize, sqrt, values: seriesValues }) : null),
    [view, patterns, normalize, sqrt, seriesValues]);
  // Rows named by their pattern show a shortened name on the axis: the hover of every cell of a row has the full one.
  const mapNames = React.useMemo(() => (map && !map.numeric ? map.z.map((row, index) => new Array(row.length).fill(map.labels[index])) : null), [map]);
  const patternA = patterns.find(pattern => pattern.task_id === pair[0]);
  const patternB = patterns.find(pattern => pattern.task_id === pair[1]);
  const difference = React.useMemo(() => (view === 'difference' && patternA && patternB && patternA !== patternB
    ? differenceCurves(patternA, patternB, scale) : null), [view, patternA, patternB, scale]);
  const wavelengths = new Set(patterns.map(pattern => pattern.wavelength).filter(Boolean));
  const missingRadiation = patterns.some(pattern => !pattern.wavelength);
  // Zoom and pan stay inside the measured 2θ range; the view starts there (no autorange padding).
  const bounds = React.useMemo(() => measuredAngularBounds(patterns), [patterns]);
  const validRange = Boolean(clipRange([minimum, maximum], bounds));
  // The offset follows the new scale; an offset of 0 (one baseline) fits every scale and stays.
  const changeNormalization = value => {
    setNormalize(value);
    if (offset > 0) setOffset(stackOffset(linePatterns, value, sqrt));
    setViewRevision(previous => previous + 1);
  };
  const changeSqrt = value => {
    setSqrt(value);
    if (offset > 0) setOffset(stackOffset(linePatterns, normalize, value));
    setViewRevision(previous => previous + 1);
  };
  // The 2θ inputs as last reported: Enter applies a value the input has just clamped, before it is rendered.
  const typedRange = React.useRef([null, null]);
  typedRange.current = [minimum, maximum];
  const applyRange = () => {
    // A typed range is cut to the measured one, as zoom and pan are.
    const next = clipRange(typedRange.current, bounds);
    if (!next) return;
    setRange(next);
    setMinimum(next[0]);
    setMaximum(next[1]);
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
  const intensityTitle = normalize
    ? (sqrt ? 'Normalized √intensity' : 'Normalized intensity')
    : (sqrt ? '√Intensity (counts)' : intensityAxisTitle());
  const offsetLabel = normalize ? 'Offset (% of max)' : sqrt ? 'Offset (√counts)' : 'Offset (counts)';

  let plot = null;
  if (view === 'stack' || view === 'overlay') {
    const height = view === 'stack' ? Math.max(480, Math.min(1200, 300 + 24 * linePatterns.length)) : 480;
    // Keep the horizontal legend cleanly below the 2θ axis title across tall and short plots while Plotly auto-expands margin.b.
    const estMargin = Math.min(180, 90 + Math.ceil(linePatterns.length / 4) * 20);
    const legendY = -Math.min(0.24, Math.max(0.11, 70 / Math.max(260, height - estMargin)));
    plot = { data: traces, layout: {
      height,
      margin: { t: 20, l: 80, r: 24, b: 64 },
      // Offset curves share no intensity scale: the axis has no tick values and its title says so.
      yaxis: stacked
        ? { ...PLOT_AXIS, title: `${sqrt ? '√Intensity' : 'Intensity'} (${normalize ? 'normalized, offset' : 'offset'})`, showline: true, showticklabels: false, showgrid: false, zeroline: false }
        : { ...PLOT_AXIS, title: intensityTitle, showline: true, ticks: 'outside', zeroline: false, ...(!normalize ? { tickformat: INTENSITY_TICKFORMAT } : {}) },
      // The legend reads from the top of the stack down; visibility is owned by `hidden` state.
      legend: { orientation: 'h', x: 0, y: legendY, xanchor: 'left', yanchor: 'top', traceorder: stacked ? 'reversed' : 'normal' },
      colorway: lineColors,
    } };
  } else if (view === 'map' && map) {
    const rows = map.y.length;
    const linear = map.numeric && rows > FEW_VALUES;
    const plotUnit = plotText(unit);
    // Without a series variable the rows are the patterns in list order.
    const rowLabels = map.numeric ? map.y.map(value => `${value}${unit ? ` ${plotUnit}` : ''}`) : patterns.map(pattern => plotText(shortName(pattern, 32)));
    const tickvals = Array.from({ length: rows }, (_, index) => index);
    const hoverRows = mapNames || (!linear ? map.z.map((row, index) => new Array(row.length).fill(rowLabels[index])) : null);
    const mapZFormat = !normalize && !sqrt ? ',.0f' : ',.4~g';
    plot = { data: [{
      type: 'heatmap', x: map.x, y: linear ? map.y : tickvals, z: map.z, colorscale: MAP_COLORS, zsmooth: false,
      colorbar: {
        title: { text: intensityTitle, side: 'right' }, thickness: 12, outlinewidth: 0, tickfont: PLOT_AXIS.tickfont,
        ...(!normalize ? { tickformat: INTENSITY_TICKFORMAT } : {}),
      },
      ...(hoverRows ? { hovertext: hoverRows } : {}),
      hovertemplate: `2θ %{x:.3f}°<br>${hoverRows ? '%{hovertext}' : `%{y}${plotUnit ? ` ${plotUnit}` : ''}`}<br>${intensityTitle} %{z:${mapZFormat}}<extra></extra>`,
    }], layout: {
      height: Math.max(380, 140 + rows * 28),
      margin: { t: 20, l: 85, r: 25, b: 60 },
      yaxis: {
        ...AXIS,
        title: map.numeric ? (unit ? plotText(quantityLabel(unit)) : 'Series variable') : '',
        type: 'linear',
        ...(!linear ? { tickmode: 'array', tickvals, ticktext: rowLabels } : {}),
        automargin: true,
      },
    } };
  } else if (view === 'difference' && difference) {
    plot = { data: [
      { type: 'scatter', mode: 'lines', name: `A: ${plotText(shortName(patternA))}`, x: difference.x, y: difference.a, line: { width: 1.25, color: TRAY_LINES[0] },
        hovertemplate: '2θ %{x:.4f}°<br>A %{y:,.0f}<extra></extra>' },
      { type: 'scatter', mode: 'lines', name: `${difference.k === 1 ? '' : `${Number(difference.k.toPrecision(4))}·`}B: ${plotText(shortName(patternB))}`,
        x: difference.x, y: difference.b, line: { width: 1.25, color: TRAY_LINES[1] }, hovertemplate: '2θ %{x:.4f}°<br>k·B %{y:,.0f}<extra></extra>' },
      { type: 'scatter', mode: 'lines', name: 'A − k·B', x: difference.x, y: difference.difference, xaxis: 'x', yaxis: 'y2',
        line: { width: 1, color: '#8c8c8c' }, hovertemplate: '2θ %{x:.4f}°<br>A − k·B %{y:,.0f}<extra></extra>' },
    ], layout: {
      height: 600,
      margin: { t: 40, l: 85, r: 25, b: 60 },
      yaxis: { ...AXIS, title: intensityAxisTitle(), tickformat: INTENSITY_TICKFORMAT, domain: [0.34, 1] },
      yaxis2: { ...AXIS, title: 'A − k·B', tickformat: INTENSITY_TICKFORMAT, domain: [0, 0.26], anchor: 'x', zeroline: true },
      legend: { orientation: 'h', x: 0, y: 1.02, xanchor: 'left', yanchor: 'bottom' },
    } };
  }
  const overlapNote = view === 'map' && map?.grid.differs
    ? `2θ ranges differ; showing common range ${map.grid.range[0].toFixed(2)}–${map.grid.range[1].toFixed(2)}°.`
    : null;

  const crumb = seriesId ? { href: `/series/?id=${encodeURIComponent(seriesId)}`, text: 'Series' }
    : { href: backQuery ? `/results?${new URLSearchParams(backQuery).toString()}` : '/results', text: 'Results' };
  // A task opened from the table goes back where the comparison came from; `compare` holds the comparison itself
  // for the way back to it (sampleNav drops a `back` of more than 2000 characters, so a longer one goes without).
  const origin = seriesId ? `from=series&id=${encodeURIComponent(seriesId)}` : backQuery;
  const withCompare = `${origin}${origin ? '&' : ''}compare=${encodeURIComponent(address)}`;
  const taskContext = { ids: patterns.map(pattern => pattern.task_id), back: withCompare.length <= 2000 ? withCompare : origin };
  const showLineChecks = view === 'stack' || view === 'overlay';
  const viewLabel = VIEWS.find(item => item.value === view)?.label || view;
  const ready = !loading && patterns.length >= 2;
  const cutNote = ready && showLineChecks && patterns.length > MAX_LINE_PATTERNS
    ? `Showing ${visibleLinePatterns.length} of ${patterns.length} patterns (max ${MAX_LINE_PATTERNS} in ${viewLabel})`
    : null;
  const wavelengthList = [...wavelengths];
  const wavelengthWarning = ready && patterns.length > 1 && (wavelengths.size > 1 || missingRadiation)
    ? (wavelengths.size > 1
      ? `Wavelength mismatch (${wavelengthList.join(', ')}${missingRadiation ? ', unrecorded' : ''}) — 2θ peak positions are not directly comparable.`
      : 'Wavelength not recorded for one or more selected patterns.')
    : null;
  // Two decimals as the inputs show them, rounded outwards so that the measured ends stay inside.
  const thetaLimits = bounds ? { min: Math.floor(bounds[0] * 100) / 100, max: Math.ceil(bounds[1] * 100) / 100 } : {};
  // Columns that say the same on every row are left out; ranges within half the coarsest step match.
  const rangeTexts = React.useMemo(
    () => patterns.map(({ angles }) => (angles.length ? `${angles[0].toFixed(3)}–${angles[angles.length - 1].toFixed(3)}` : '—')),
    [patterns],
  );
  const showRangeCol = React.useMemo(() => rangesDiffer(patterns), [patterns]);
  const wavelengthsDiffer = new Set(patterns.map(pattern => pattern.wavelength || '')).size > 1;
  const lineGrid = React.useMemo(() => commonGrid(visibleLinePatterns), [visibleLinePatterns]);
  const csvPatterns = view === 'map' ? patterns : visibleLinePatterns;
  const csvAvailable = view === 'difference' ? Boolean(difference) : Boolean(view === 'map' ? map : lineGrid);
  const downloadCsv = () => {
    if (view === 'difference' && difference && patternA && patternB) {
      saveText(
        differenceCsv(difference, `#${patternA.task_id} ${patternA.name}`, `#${patternB.task_id} ${patternB.name}`),
        `dara_difference_${patternA.task_id}-${patternB.task_id}.csv`,
      );
      return;
    }
    const text = comparisonCsv(csvPatterns, { normalize, sqrt });
    if (!text) return;
    const tag = csvPatterns.length <= 4 ? csvPatterns.map(p => p.task_id).join('-') : `${csvPatterns.length}patterns`;
    saveText(text, `dara_compare_${view}_${tag}.csv`);
  };
  const downloadSvg = async () => {
    const node = plotNodeRef.current;
    if (!node) return;
    const lib = plotlyCore || (await import('plotly.js/lib/core')).default;
    lib.downloadImage(node, { format: 'svg', filename: `dara-pattern-${view}` });
  };
  const hasFits = patterns.some(pattern => {
    const task = taskMeta.get(pattern.task_id);
    return task && task.state === 'COMPLETED' && !isIdentificationEntry(task);
  });
  const hasAmounts = patterns.some(pattern => Boolean(phaseAmounts(taskMeta.get(pattern.task_id)?.summary)));
  const shownIds = React.useMemo(() => linePatterns.map(pattern => pattern.task_id), [linePatterns]);
  const tableRows = React.useMemo(() => {
    const lineIndexById = new Map(linePatterns.map((pattern, index) => [pattern.task_id, index]));
    const items = patterns.map((pattern, index) => {
      const lineIndex = lineIndexById.get(pattern.task_id);
      const inLine = lineIndex !== undefined;
      return {
        ...pattern,
        inLine,
        color: inLine ? lineColors[lineIndex] : null,
        dash: inLine ? lineDashes[lineIndex] : 'solid',
        seriesValue: seriesValues ? seriesValues[index] : null,
        rangeText: rangeTexts[index],
        task: taskMeta.get(pattern.task_id) || null,
      };
    });
    return comparisonTableOrder(items, { stacked, maxLines: MAX_LINE_PATTERNS, shownIds });
  }, [patterns, linePatterns, lineColors, lineDashes, seriesValues, rangeTexts, taskMeta, stacked, shownIds]);
  const shownCount = patterns.filter(pattern => !hidden.has(pattern.task_id)).length;
  const maxToggleable = Math.min(patterns.length, MAX_LINE_PATTERNS);
  const allLinesShown = maxToggleable > 0 && shownCount >= maxToggleable;
  const someLinesShown = shownCount > 0 && shownCount < maxToggleable;
  const toggleAllLines = show => {
    if (!show) {
      setHidden(new Set(patterns.map(pattern => pattern.task_id)));
      return;
    }
    const keep = new Set(patterns.filter(pattern => !hidden.has(pattern.task_id)).map(pattern => pattern.task_id));
    for (const pattern of patterns) {
      if (keep.size >= MAX_LINE_PATTERNS) break;
      keep.add(pattern.task_id);
    }
    setHidden(new Set(patterns.filter(pattern => !keep.has(pattern.task_id)).map(pattern => pattern.task_id)));
  };
  const toggleVisibility = (taskId, show) => {
    if (show && shownCount >= MAX_LINE_PATTERNS) return;
    setHidden(previous => {
      const next = new Set(previous);
      if (show) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };
  const canSwapRows = (indexA, indexB) => {
    const rowA = tableRows[indexA];
    const rowB = tableRows[indexB];
    if (!rowA || !rowB || rowA.task_id === rowB.task_id) return false;
    if (stacked && rowA.inLine !== rowB.inLine) return false;
    return true;
  };
  const swapRows = (indexA, indexB) => {
    if (!canSwapRows(indexA, indexB)) return;
    const idA = tableRows[indexA].task_id;
    const idB = tableRows[indexB].task_id;
    const next = swapPatternsById(patterns, idA, idB);
    const nextIds = next.map(pattern => pattern.task_id);
    loadedTaskKeyRef.current = nextIds.join(',');
    setLocalOrder(nextIds);
    setPatterns(next);
  };
  const removePattern = taskId => {
    const next = removePatternById(patterns, taskId);
    const nextIds = next.map(pattern => pattern.task_id);
    loadedTaskKeyRef.current = nextIds.join(',');
    setLocalOrder(nextIds);
    setPatterns(next);
    setHidden(previous => {
      if (!previous.has(taskId)) return previous;
      const updated = new Set(previous);
      updated.delete(taskId);
      return updated;
    });
    setPair(previous => {
      const [a, b] = previous;
      if (a !== taskId && b !== taskId) return previous;
      const pickOther = keep => next.find(pattern => pattern.task_id !== keep)?.task_id ?? null;
      if (a === taskId && b === taskId) return [next[0]?.task_id ?? null, next[1]?.task_id ?? null];
      if (a === taskId) return [pickOther(b), b];
      return [a, pickOther(a)];
    });
    const nextBounds = measuredAngularBounds(next);
    const clipped = clipRange(range, nextBounds);
    setRange(clipped || undefined);
    setMinimum(clipped ? clipped[0] : nextBounds ? nextBounds[0] : null);
    setMaximum(clipped ? clipped[1] : nextBounds ? nextBounds[1] : null);
  };
  const helpText = plotNavigationHelp({
    wheelNeedsCtrl: true,
    dSpacing: showLineChecks && patterns.some(pattern => Number(pattern.wavelength_angstrom) > 0),
  });
  return <Layout hasSider={false} title="Compare patterns">
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <div className="dara-page-head" style={{ marginBottom: 0 }}>
        <h1>
          <Link key={mounted ? 'client' : 'server'} to={crumb.href} style={{ fontWeight: 400 }}>{crumb.text}</Link>
          {' › '}Compare patterns
        </h1>
        {ready ? <Tooltip title={helpText} trigger={['hover', 'focus']}>
          <Button type="text" size="small" icon={<CrispInfoIcon aria-hidden="true" />} aria-label="Comparison notes" style={{ color: 'var(--dara-text-hint)' }} />
        </Tooltip> : null}
        {ready ? <div className="dara-page-actions">
          <Dropdown trigger={['click']} disabled={!csvAvailable && !plot} menu={{
            items: [
              { key: 'csv', label: 'Data (CSV)', disabled: !csvAvailable },
              { key: 'svg', label: 'Plot image (SVG)', disabled: !plot },
            ],
            onClick: ({ key }) => {
              if (key === 'csv') downloadCsv();
              if (key === 'svg') downloadSvg();
            },
          }}>
            <Button icon={<DownloadOutlined aria-hidden="true" />}>Download <DownOutlined aria-hidden="true" /></Button>
          </Dropdown>
        </div> : null}
      </div>
      {loading ? <div style={{ padding: '48px 0', textAlign: 'center' }}><Spin /></div> : null}
      {!loading && patterns.length < 2 ? (errors.length ? <div className="dara-empty" role="alert">
        <h2>Failed to load patterns</h2>
        <ul className="dara-error-list">{errors.map(error => <li key={error}>{error}</li>)}</ul>
        <div className="dara-empty-actions"><Button type="primary" icon={<ReloadOutlined aria-hidden="true" />} onClick={() => setAttempt(value => value + 1)}>Retry</Button>
          <Button href={crumb.href} onClick={spaClick(crumb.href)}>{`Back to ${crumb.text}`}</Button></div>
      </div> : <CompareTaskPicker initialPatterns={patterns} crumb={crumb} backQuery={backQuery} seriesId={seriesId} />) : null}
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
          <label className="dara-toolbar-item" htmlFor="pattern-offset"><span>{offsetLabel}</span>
            <InputNumber size="small" id="pattern-offset" min={0} value={offset} onChange={value => { setOffset(value ?? 0); setViewRevision(previous => previous + 1); }} style={{ width: 76 }} /></label>
        </div> : null}
        {view === 'difference' ? <div className="dara-toolbar-group" aria-label="Difference">
          {['A', 'B'].map((name, index) => <label key={name} className="dara-toolbar-item"><span>{name}</span>
            <Select size="small" showSearch optionFilterProp="label" aria-label={`Pattern ${name}`} value={pair[index]} style={{ minWidth: 220 }} dropdownMatchSelectWidth={false}
              onChange={value => setPair(previous => (index ? [previous[0], value] : [value, previous[1]]))}
              options={patterns.map(pattern => ({ value: pattern.task_id, label: shortName(pattern) }))} /></label>)}
          <Tooltip title="Swap A and B">
            <Button size="small" icon={<SwapOutlined aria-hidden="true" />} aria-label="Swap A and B"
              disabled={pair[0] === pair[1]} onClick={() => setPair(([a, b]) => [b, a])} />
          </Tooltip>
          <label className="dara-toolbar-item"><Tooltip title="A − k·B (Auto minimizes Σ(A − k·B)²)"><span>k</span></Tooltip>
            <InputNumber size="small" aria-label="Scale factor of B" min={0} step={0.05} value={difference ? Number(difference.k.toPrecision(5)) : null}
              disabled={scale === 'auto'} onChange={value => setScale(Number.isFinite(value) ? value : 1)} style={{ width: 88 }} /></label>
          <Checkbox checked={scale === 'auto'} onChange={event => setScale(event.target.checked ? 'auto' : Number((difference?.k ?? 1).toPrecision(5)))}>Auto</Checkbox>
        </div> : null}
        <div className="dara-toolbar-group">
          <label className="dara-toolbar-item" htmlFor="comparison-theta-min">2θ (°)
            <InputNumber size="small" id="comparison-theta-min" aria-label="Minimum two theta" precision={2} {...thetaLimits} value={minimum}
              onChange={value => { typedRange.current = [value, typedRange.current[1]]; setMinimum(value); }} onPressEnter={applyRange} style={{ width: 74 }} /></label>
          <span>–</span>
          <InputNumber size="small" aria-label="Maximum two theta" precision={2} {...thetaLimits} value={maximum}
            onChange={value => { typedRange.current = [typedRange.current[0], value]; setMaximum(value); }} onPressEnter={applyRange} style={{ width: 74 }} />
          <Button size="small" disabled={!validRange} onClick={applyRange}>Apply</Button>
          <Button size="small" onClick={resetView}>Reset view</Button>
        </div>
      </div>}
      {cutNote ? <Typography.Text className="dara-footnote">{cutNote}</Typography.Text> : null}
      {overlapNote ? <Typography.Text className="dara-footnote">{overlapNote}</Typography.Text> : null}
      {view === 'map' && patterns.length > 1 && !map ? <Alert type="warning" showIcon message="No overlapping 2θ range to map." /> : null}
      {ready && view === 'difference' && pair[0] === pair[1] ? <Alert type="info" showIcon message="Select two distinct patterns for A and B." /> : null}
      {view === 'difference' && difference && !difference.x.length ? <Alert type="warning" showIcon message="No 2θ overlap between A and B." /> : null}
      {ready && plot && <div tabIndex={0} role="group" aria-label={`Pattern comparison plot (${viewLabel})`} className="dara-plot-box">
        <Plotly
          data={plot.data}
          layout={{
            ...PLOT_LAYOUT,
            autosize: true, hovermode: 'closest', dragmode: NAVIGATION_DRAGMODE, uirevision: `${loadedTaskKeyRef.current || taskQuery}-${view}-${viewRevision}`,
            ...plot.layout,
            // A copy: Plotly writes box zooms into the range array it is given, and bounds is the zoom limit.
            xaxis: { ...AXIS, title: '2θ (°)', range: xRange, autorange: !xRange, ...(view === 'difference' ? { anchor: 'y2' } : {}) },
          }}
          onInitialized={(_, gd) => { plotNodeRef.current = gd; }}
          onUpdate={(_, gd) => { plotNodeRef.current = gd; }}
          onRestyle={eventData => {
            if (view === 'stack' || view === 'overlay') {
              setHidden(previous => applyRestyleVisibility(previous, eventData, linePatterns.map(p => p.task_id)));
            }
          }}
          onRelayout={event => {
            const change = viewChangeFromRelayout(event, { full: bounds });
            if (change.xRange) { setRange(change.xRange); setMinimum(Number(Math.min(...change.xRange).toFixed(3))); setMaximum(Number(Math.max(...change.xRange).toFixed(3))); }
          }}
          onDoubleClick={resetView} xBounds={bounds} wheelNeedsCtrl
          config={{ responsive: true, displaylogo: false, ...NAVIGATION_CONFIG, displayModeBar: false, toImageButtonOptions: { format: 'svg', filename: `dara-pattern-${view}` } }}
          style={{ width: '100%' }} useResizeHandler
        />
      </div>}
      {ready && <Table size="small" className="dara-results-table" rowKey="task_id" dataSource={tableRows} pagination={false} tableLayout="fixed" scroll={{ x: 960 }} columns={[
        ...(showLineChecks ? [{
          title: (
            <Tooltip title={allLinesShown ? 'Hide all patterns' : patterns.length > MAX_LINE_PATTERNS ? `Show up to ${MAX_LINE_PATTERNS} patterns` : 'Show all patterns'}>
              <Checkbox
                checked={allLinesShown}
                indeterminate={someLinesShown}
                aria-label={allLinesShown ? 'Hide all patterns' : 'Show all patterns'}
                onChange={event => toggleAllLines(event.target.checked)}
              />
            </Tooltip>
          ),
          key: 'show', width: 36,
          render: (_, row) => {
            const shown = !hidden.has(row.task_id);
            const atLimit = !shown && shownCount >= MAX_LINE_PATTERNS;
            return atLimit ? (
              <Tooltip title={`At most ${MAX_LINE_PATTERNS} patterns can be shown in ${viewLabel}; hide another first`}>
                <span><Checkbox checked={false} disabled aria-label={`Task ${row.task_id} hidden (max ${MAX_LINE_PATTERNS} shown)`} /></span>
              </Tooltip>
            ) : (
              <Checkbox
                checked={shown}
                aria-label={`Show task ${row.task_id} (${row.name})`}
                onChange={event => toggleVisibility(row.task_id, event.target.checked)}
              />
            );
          },
        }] : []),
        { title: 'ID', dataIndex: 'task_id', width: 56, className: 'dara-num' },
        { title: 'Sample / file', width: '28%', render: (_, row) => {
          const isA = view === 'difference' && row.task_id === pair[0];
          const isB = view === 'difference' && row.task_id === pair[1];
          return <div className="dara-row-name">
            {showLineChecks ? (
              dashedOverlay ? (
                row.inLine ? (
                  <svg width="18" height="10" aria-hidden="true" style={{ flexShrink: 0, alignSelf: 'center' }}>
                    <line x1="0" y1="5" x2="18" y2="5" stroke={row.color} strokeWidth="2" strokeDasharray={DASH_ARRAY[row.dash]} />
                  </svg>
                ) : <span aria-hidden="true" style={{ display: 'inline-block', width: 18, height: 10, flexShrink: 0 }} />
              ) : (
                <span aria-hidden="true" style={{
                  display: 'inline-block', width: 10, height: 10, borderRadius: 2,
                  background: row.color || 'transparent', flexShrink: 0, alignSelf: 'center',
                }} />
              )
            ) : view === 'difference' ? (
              <>
                {isA ? <>
                  <span aria-hidden="true" style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: TRAY_LINES[0], flexShrink: 0, alignSelf: 'center' }} />
                  <Tag style={{ marginRight: 0 }}>A</Tag>
                </> : null}
                {isB ? <>
                  <span aria-hidden="true" style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: TRAY_LINES[1], flexShrink: 0, alignSelf: 'center' }} />
                  <Tag style={{ marginRight: 0 }}>B</Tag>
                </> : null}
              </>
            ) : null}
            <Link to={taskHref(row.task_id, taskContext)} className="dara-row-primary" aria-label={row.name} onCopy={copyWithoutLineBreaks}><MiddleText text={row.name} /></Link>
            {row.file && row.file !== row.name ? <MiddleText text={row.file} className="dara-row-file" /> : null}
          </div>;
        } },
        { title: 'Verdict', key: 'verdict', width: 118, render: (_, row) => (row.task ? <VerdictCell entry={row.task} /> : '—') },
        ...(hasFits ? [{
          title: 'Rwp (%)', key: 'rwp', width: 76, className: 'dara-num',
          render: (_, row) => {
            const task = row.task;
            if (!task || task.state !== 'COMPLETED' || isIdentificationEntry(task) || verdictView(task)?.text === 'No fit') return '—';
            return formatFixed(adoptedRwp(task.summary));
          },
        }] : []),
        { title: hasAmounts ? 'Final phases (wt%)' : 'Final phases', key: 'phases', render: (_, row) => (row.task ? <PhasesCell entry={row.task} /> : '—') },
        ...(seriesValues ? [{ title: unit ? quantityLabel(unit) : 'Variable', width: 110, className: 'dara-num', render: (_, row) => row.seriesValue }] : []),
        ...(showRangeCol ? [{ title: '2θ range (°)', width: 140, className: 'dara-num', render: (_, row) => row.rangeText }] : []),
        ...(wavelengthsDiffer ? [{ title: 'Analysis wavelength', dataIndex: 'wavelength', width: 150, render: value => value || 'Not recorded' }] : []),
        {
          title: <span className="dara-sr-only">Order</span>, key: 'order_actions', width: 96, fixed: 'right',
          render: (_, row, rowIndex) => (
            <span className="dara-row-actions">
              <Tooltip title="Move up">
                <Button type="text" size="small" icon={<ArrowUpOutlined aria-hidden="true" />}
                  aria-label={`Move task ${row.task_id} up`}
                  disabled={rowIndex === 0 || !canSwapRows(rowIndex, rowIndex - 1)}
                  onClick={() => swapRows(rowIndex, rowIndex - 1)} />
              </Tooltip>
              <Tooltip title="Move down">
                <Button type="text" size="small" icon={<ArrowDownOutlined aria-hidden="true" />}
                  aria-label={`Move task ${row.task_id} down`}
                  disabled={rowIndex === tableRows.length - 1 || !canSwapRows(rowIndex, rowIndex + 1)}
                  onClick={() => swapRows(rowIndex, rowIndex + 1)} />
              </Tooltip>
              <Tooltip title="Remove from comparison">
                <Button type="text" size="small" className="dara-row-action-danger" icon={<CloseOutlined aria-hidden="true" />}
                  aria-label={`Remove task ${row.task_id} from comparison`}
                  onClick={() => removePattern(row.task_id)} />
              </Tooltip>
            </span>
          ),
        },
      ]} />}
    </Space>
  </Layout>;
}

export default function ComparePage({ location }) {
  return <MeasuredComparePage location={location} />;
}
