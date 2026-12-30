import React from 'react';
import { Link, navigate } from 'gatsby';
import Loadable from 'react-loadable';
import {
  Alert, Button, Checkbox, Dropdown, Input, InputNumber, Modal, Popover, Progress, Select, Space, Spin, Switch, Table,
  Tabs, Tag, Tooltip, Typography, message,
} from 'antd';
import {
  DeleteOutlined, DownOutlined, DownloadOutlined, EllipsisOutlined, LineChartOutlined, PlusOutlined, ReloadOutlined,
  SearchOutlined, SlidersOutlined,
} from '@ant-design/icons';
import { CrispStopIcon } from '../components/CrispIcons';
import Layout from '../components/Layout';
import { spaClick } from '../components/HeaderMenu';
import { resultColumns } from '../components/ResultColumns';
import { downloadTable, errorText, responseError } from '../components/exportTable';
import { postJson } from '../components/QuickRefineProgress';
import { taskHref } from '../components/sampleNav.mjs';
import { cancelRowOpen, formatDate, isIdentificationEntry, openRowOnClick } from '../components/resultsList.mjs';
import FigureExportDialog, { useFigureStyle } from '../components/FigureExportDialog';
import SeriesRecipeModal from '../components/SeriesRecipeModal';
import ChemicalFormula from '../components/ChemicalFormula';
import { clipRange, plotText } from '../components/patternComparison.mjs';
import { PLOT_AXIS, PLOT_LAYOUT } from '../components/plotTheme.mjs';
import {
  availableLatticeParameters, fitTraces, hasActiveItems, latticeTraces, phaseLabels, phaseTraces, plotlyPhaseLabel,
  progress, quantityLabel, readSeriesFigure, seriesFigureHref, taskIds, tasksWithoutFit, writeSeriesFigure, xAxis,
} from '../components/seriesTrends.mjs';

const URL = process.env.NODE_ENV === 'production' ? '/api' : 'http://localhost:8001/api';
const POLL_MS = 10000;
const MAX_RETRY_MS = 60000;
const MAX_EXPORT = 50;
const PAGE_SIZES = [20, 50, 100];

let plotlyCore = null;
const Plotly = Loadable({
  // The trend plots are scatter traces with error bars, which Plotly's core holds: no full bundle. Not
  // RefinementPlotly: its wheel zoom would stop the page from scrolling over three charts.
  loader: () => Promise.all([import('react-plotly.js/factory'), import('plotly.js/lib/core')])
    .then(([factory, core]) => {
      plotlyCore = core.default || core;
      return (factory.default || factory)(plotlyCore);
    }),
  loading: ({ error, timedOut, retry }) => (error || timedOut ? (
    <Alert type="error" showIcon message="Plot failed to load."
      action={<Button size="small" icon={<ReloadOutlined aria-hidden="true" />} onClick={retry}>Retry</Button>} />
  ) : <Spin />),
  timeout: 20000,
});

const PARAMETER_LABEL = { a: 'a (Å)', b: 'b (Å)', c: 'c (Å)', alpha: 'α (°)', beta: 'β (°)', gamma: 'γ (°)' };

const AXIS = { ...PLOT_AXIS, showline: true, mirror: true, ticks: 'outside', zeroline: false };

const baseLayout = (axis, yTitle, extra = {}) => ({
  ...PLOT_LAYOUT,
  autosize: true, height: 420, margin: { t: 20, l: 70, r: 70, b: 60 },
  // `dtick`: the sample order is ticked in whole numbers.
  xaxis: { ...AXIS, title: plotText(axis.title), ...(axis.dtick ? { dtick: axis.dtick } : {}) },
  yaxis: { ...AXIS, title: yTitle },
  legend: { orientation: 'h', x: 0, y: -0.25 },
  hovermode: 'closest',
  ...extra,
});

const PLOT_CONFIG = { responsive: true, displaylogo: false, displayModeBar: false };

const errorBars = values => ({ type: 'data', array: values, visible: values.some(value => value !== null) });

const pageItem = (page, type, element) => (type === 'prev' || type === 'next'
  ? React.cloneElement(element, { 'aria-label': type === 'prev' ? 'Previous page' : 'Next page' }) : element);

// A member of a sequential series whose hand-over did not happen as planned.
const HANDOFF_MARKS = new Map([
  ['skipped', { text: 'Not seeded', tip: 'The previous pattern had no usable fit, so this one ran with its own settings.' }],
  ['fallback', { text: 'Searched again', tip: 'The fit started from the previous pattern left peaks unexplained.' }],
]);

const storage = () => {
  try {
    return window.localStorage;
  } catch (e) {
    return null;
  }
};

const downloadChartSvg = async (node, filename) => {
  if (!node) return;
  const lib = plotlyCore || (await import('plotly.js/lib/core')).default;
  lib.downloadImage(node, { format: 'svg', filename });
};

function usePlotSvg(filename, title, enabled = true) {
  const nodeRef = React.useRef(null);
  const [ready, setReady] = React.useState(false);
  const bind = React.useMemo(() => ({
    onInitialized: (_, gd) => { nodeRef.current = gd; setReady(true); },
    onUpdate: (_, gd) => { nodeRef.current = gd; setReady(true); },
  }), []);
  const button = ready && enabled ? (
    <Button type="text" size="small" icon={<DownloadOutlined aria-hidden="true" />}
      aria-label={`Export ${title} plot (SVG)`}
      onClick={() => downloadChartSvg(nodeRef.current, filename)}>
      SVG
    </Button>
  ) : null;
  return { bind, button };
}

function ChartBlock({ title, note, action = null, children }) {
  return <section className="dara-panel" style={{ marginBottom: 16 }}>
    <div className="dara-review-head" style={{ marginBottom: 8 }}>
      <div>
        <h2>{title}</h2>
        {note ? <Typography.Text type="secondary" style={{ fontSize: 'var(--dara-font-12)' }}>{note}</Typography.Text> : null}
      </div>
      {action}
    </div>
    {children}
  </section>;
}

function PhaseChart({ items, axis, onOpenTask }) {
  // A phase without an amount in the whole series (an identified one) has no line: no legend entry, no empty frame.
  const traces = phaseTraces(items).filter(trace => trace.y.some(value => value !== null));
  const completedIds = taskIds(items, { completedOnly: true });
  const svg = usePlotSvg('dara-series-phase-fractions', 'Phase fractions', traces.length > 0);
  return <ChartBlock title="Phase fractions" note="Relative crystalline wt%." action={svg.button}>
    {!traces.length ? (
      <Alert type="info" showIcon message="No phase fraction data yet." />
    ) : (
      <Plotly
        data={traces.map(trace => ({
          type: 'scatter', mode: 'lines+markers', name: plotlyPhaseLabel(trace.label), x: trace.x, y: trace.y,
          customdata: completedIds, error_y: errorBars(trace.err), connectgaps: false,
        }))}
        layout={baseLayout(axis, 'Weight fraction (wt%)')}
        config={PLOT_CONFIG}
        {...svg.bind}
        onClick={event => {
          const taskId = event?.points?.[0]?.customdata;
          if (taskId != null) onOpenTask(taskId);
        }}
        style={{ width: '100%' }}
        useResizeHandler
      />
    )}
  </ChartBlock>;
}

function LatticeChart({ items, axis, onOpenTask }) {
  const labels = phaseLabels(items);
  const [phase, setPhase] = React.useState(undefined);
  const [parameter, setParameter] = React.useState('a');
  const selected = labels.includes(phase) ? phase : labels[0];
  const availableParams = availableLatticeParameters(items, selected);
  const activeParam = availableParams.includes(parameter) ? parameter : (availableParams[0] || 'a');
  const completedIds = taskIds(items, { completedOnly: true });
  const trace = labels.length && availableParams.length ? latticeTraces(items, selected, activeParam) : null;
  const hasPlot = Boolean(trace && trace.y.some(value => value !== null));
  const svg = usePlotSvg(`dara-series-lattice-${activeParam}`, 'Lattice parameters', hasPlot);

  return <ChartBlock title="Lattice parameters" action={svg.button}>
    {!labels.length ? (
      <Alert type="info" showIcon message="No lattice parameter data yet." />
    ) : (
      <>
        <div className="dara-toolbar">
          <div className="dara-toolbar-group">
            <label className="dara-toolbar-item"><span>Phase</span>
              <Select size="small" aria-label="Phase" style={{ width: 260 }} value={selected} onChange={setPhase}
                options={labels.map(label => ({ value: label, label: <ChemicalFormula formula={label} /> }))} /></label>
            <label className="dara-toolbar-item"><span>Parameter</span>
              <Select size="small" aria-label="Lattice parameter" style={{ width: 120 }} value={activeParam}
                disabled={!availableParams.length} onChange={setParameter}
                options={availableParams.map(key => ({ value: key, label: PARAMETER_LABEL[key] }))} /></label>
          </div>
        </div>
        {!hasPlot ? (
          <Alert type="info" showIcon message={availableParams.length ? `${PARAMETER_LABEL[activeParam]} not reported for this phase.` : 'No lattice parameters reported for this phase.'} />
        ) : (
          <Plotly
            data={[{
              type: 'scatter', mode: 'lines+markers', name: `${plotlyPhaseLabel(selected)} — ${activeParam}`,
              x: trace.x, y: trace.y, customdata: completedIds, error_y: errorBars(trace.err), connectgaps: false,
            }]}
            layout={baseLayout(axis, PARAMETER_LABEL[activeParam], { showlegend: false })}
            config={PLOT_CONFIG}
            {...svg.bind}
            onClick={event => {
              const taskId = event?.points?.[0]?.customdata;
              if (taskId != null) onOpenTask(taskId);
            }}
            style={{ width: '100%' }}
            useResizeHandler
          />
        )}
      </>
    )}
  </ChartBlock>;
}

function FitChart({ items, axis, onOpenTask }) {
  const fit = fitTraces(items);
  const completedIds = taskIds(items, { completedOnly: true });
  const hasPlot = !fit.rwp.every(value => value === null);
  const svg = usePlotSvg('dara-series-fit', 'Fit quality', hasPlot);
  // Rwp only: for scans measured alike GOF is Rwp times a constant, and its line hid the Rwp line. GOF is in the hover.
  const hover = fit.x.map((x, index) => [
    axis.usesVariable ? `${x}${axis.unit ? ` ${plotText(axis.unit)}` : ''}` : `Sample ${x}`,
    fit.rwp[index] === null ? null : `Rwp ${fit.rwp[index].toFixed(2)} %`,
    fit.gof[index] === null ? null : `GOF ${fit.gof[index].toFixed(2)}`,
  ].filter(Boolean).join('<br>'));
  return <ChartBlock title="Fit quality" action={svg.button}>
    {!hasPlot ? (
      <Alert type="info" showIcon message="No fit statistics yet." />
    ) : (
      <Plotly
        data={[{
          type: 'scatter', mode: 'lines+markers', name: 'Rwp (%)', x: fit.x, y: fit.rwp,
          customdata: completedIds, hovertext: hover, hovertemplate: '%{hovertext}<extra></extra>', connectgaps: false,
        }]}
        layout={baseLayout(axis, 'Rwp (%)', { showlegend: false })}
        config={PLOT_CONFIG}
        {...svg.bind}
        onClick={event => {
          const taskId = event?.points?.[0]?.customdata;
          if (taskId != null) onOpenTask(taskId);
        }}
        style={{ width: '100%' }}
        useResizeHandler
      />
    )}
  </ChartBlock>;
}

/**
 * The series' measured patterns stacked (first task at the bottom) over one reference strip per
 * phase, as the journal figure itself: the preview is the SVG the Download menu saves.
 * `missing`: how many finished members have no fit to draw.
 */
function StackedPatterns({ options, figure, onChange, src, onExport, missing = 0 }) {
  const [shown, setShown] = React.useState({ src: null, failed: false });
  const [imageAttempt, setImageAttempt] = React.useState(0);
  const [draft, setDraft] = React.useState(null);
  const [labelsOpen, setLabelsOpen] = React.useState(false);
  const bounds = Array.isArray(options?.two_theta_bounds) && options.two_theta_bounds.length === 2 ? options.two_theta_bounds : null;
  const [fromVal, setFromVal] = React.useState(() => figure.range?.[0] ?? null);
  const [toVal, setToVal] = React.useState(() => figure.range?.[1] ?? null);
  React.useEffect(() => {
    setFromVal(figure.range?.[0] ?? null);
    setToVal(figure.range?.[1] ?? null);
  }, [figure.range?.[0], figure.range?.[1]]);
  const typedRange = React.useRef([null, null]);
  typedRange.current = [fromVal, toVal];
  const resolveRange = ([rawMin, rawMax]) => {
    if ((rawMin === null || rawMin === undefined || rawMin === '') && (rawMax === null || rawMax === undefined || rawMax === '')) return null;
    const lo = rawMin === null || rawMin === undefined || rawMin === '' ? bounds?.[0] : Number(rawMin);
    const hi = rawMax === null || rawMax === undefined || rawMax === '' ? bounds?.[1] : Number(rawMax);
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || !(hi > lo)) return null;
    return bounds ? clipRange([lo, hi], bounds) : [lo, hi];
  };
  const canApply = Boolean(resolveRange([fromVal, toVal]));
  const applyRange = () => {
    const next = resolveRange(typedRange.current);
    if (!next) return;
    setFromVal(next[0]);
    setToVal(next[1]);
    onChange({ ...figure, range: next });
  };
  const resetRange = () => {
    setFromVal(null);
    setToVal(null);
    onChange({ ...figure, range: null });
  };
  const thetaLimits = bounds ? { min: Math.floor(bounds[0] * 100) / 100, max: Math.ceil(bounds[1] * 100) / 100 } : { min: 0, max: 180 };
  const labels = draft ?? figure.labels ?? {};
  const hasAnyLabel = Object.values(labels).some(value => String(value || '').trim());
  const applyLabels = () => {
    onChange({ ...figure, labels: draft || {} });
    setDraft(null);
    setLabelsOpen(false);
  };
  const cancelLabels = () => {
    setDraft(null);
    setLabelsOpen(false);
  };
  const missingNote = missing ? `${missing} ${missing === 1 ? 'task without a fit is' : 'tasks without a fit are'} not shown` : null;
  if (!options.tasks.length) return missingNote ? <Alert type="info" showIcon message={missingNote} /> : null;
  const imgSrc = imageAttempt ? `${src}${src.includes('?') ? '&' : '?'}retry=${imageAttempt}` : src;
  const loading = shown.src !== imgSrc;
  const weight = phase => (phase.max_weight_percent === null ? '' : ` (max ${phase.max_weight_percent.toFixed(1)} wt%)`);
  return <div>
    <div className="dara-toolbar">
      <div className="dara-toolbar-group">
        <label className="dara-toolbar-item"><span>Tasks</span>
          <Select mode="multiple" size="small" aria-label="Tasks in the figure" style={{ width: 150 }} maxTagCount={0}
            maxTagPlaceholder={() => `${figure.tasks.length} of ${options.tasks.length}`}
            value={figure.tasks} onChange={tasks => onChange({ ...figure, tasks })} dropdownMatchSelectWidth={false} placeholder="None"
            dropdownRender={menu => (
              <>
                <div className="dara-select-bulk" onMouseDown={event => event.preventDefault()}>
                  <Button type="link" size="small" disabled={figure.tasks.length === options.tasks.length}
                    onClick={() => onChange({ ...figure, tasks: options.tasks.map(task => task.task_id) })}>All</Button>
                  <Button type="link" size="small" disabled={!figure.tasks.length}
                    onClick={() => onChange({ ...figure, tasks: [] })}>None</Button>
                </div>
                {menu}
              </>
            )}
            options={options.tasks.map(task => ({ value: task.task_id, label: `#${task.task_id} ${task.label}` }))} /></label>
        <label className="dara-toolbar-item"><span>Phases</span>
          <Select mode="multiple" size="small" aria-label="Phases in the figure" style={{ width: 150 }} maxTagCount={0}
            maxTagPlaceholder={() => `${figure.phases.length} of ${options.phases.length}`}
            value={figure.phases} onChange={phases => onChange({ ...figure, phases })} dropdownMatchSelectWidth={false} placeholder="None"
            dropdownRender={menu => (
              <>
                <div className="dara-select-bulk" onMouseDown={event => event.preventDefault()}>
                  <Button type="link" size="small" disabled={figure.phases.length === options.phases.length}
                    onClick={() => onChange({ ...figure, phases: options.phases.map(phase => phase.key) })}>All</Button>
                  <Button type="link" size="small" disabled={!figure.phases.length}
                    onClick={() => onChange({ ...figure, phases: [] })}>None</Button>
                </div>
                {menu}
              </>
            )}
            options={options.phases.map(phase => ({ value: phase.key, label: <><ChemicalFormula formula={phase.label} />{weight(phase)}</> }))} /></label>
      </div>
      <div className="dara-toolbar-group">
        <Popover trigger="click" placement="bottomLeft" title="Pattern labels" open={labelsOpen}
          onOpenChange={open => {
            if (open) setDraft({ ...(figure.labels || {}) });
            else setDraft(null);
            setLabelsOpen(open);
          }}
          content={
            <div onKeyDown={event => { if (event.key === 'Escape') cancelLabels(); }}>
              <div className="dara-figure-labels">
                {options.tasks.filter(task => figure.tasks.includes(task.task_id)).map(task =>
                  <label key={task.task_id}><span className="dara-num">#{task.task_id}</span>
                    <Input size="small" value={labels[task.task_id] ?? ''} placeholder={task.label} maxLength={80}
                      aria-label={`Label of task ${task.task_id}`}
                      onChange={event => setDraft({ ...labels, [task.task_id]: event.target.value })}
                      onPressEnter={applyLabels} /></label>)}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 10, paddingTop: 8, borderTop: '1px solid var(--dara-border)' }}>
                <Button size="small" disabled={!hasAnyLabel} onClick={() => setDraft({})}>Reset</Button>
                <Space size="small">
                  <Button size="small" onClick={cancelLabels}>Cancel</Button>
                  <Button size="small" type="primary" onClick={applyLabels}>Apply</Button>
                </Space>
              </div>
            </div>
          }>
          <Button size="small">Labels</Button>
        </Popover>
        <Tooltip title="Normalize each pattern's max intensity to 100">
          <label className="dara-toolbar-item"><span>Normalize</span>
            <Switch size="small" checked={figure.normalize} onChange={normalize => onChange({ ...figure, normalize })} aria-label="Normalize each pattern" /></label>
        </Tooltip>
      </div>
      <div className="dara-toolbar-group">
        <label className="dara-toolbar-item" htmlFor="series-figure-theta-min"><span>2θ (°)</span>
          <InputNumber size="small" id="series-figure-theta-min" aria-label="Minimum two theta" precision={2} {...thetaLimits}
            placeholder={bounds ? bounds[0].toFixed(1) : 'Min'} value={fromVal}
            onChange={value => { typedRange.current = [value, typedRange.current[1]]; setFromVal(value); }}
            onPressEnter={applyRange} style={{ width: 72 }} /></label>
        <span>–</span>
        <InputNumber size="small" aria-label="Maximum two theta" precision={2} {...thetaLimits}
          placeholder={bounds ? bounds[1].toFixed(1) : 'Max'} value={toVal}
          onChange={value => { typedRange.current = [typedRange.current[0], value]; setToVal(value); }}
          onPressEnter={applyRange} style={{ width: 72 }} />
        <Button size="small" disabled={!canApply} onClick={applyRange}>Apply</Button>
        {figure.range ? <Button size="small" onClick={resetRange}>Reset range</Button> : null}
      </div>
      {onExport ? <div className="dara-toolbar-group" style={{ marginLeft: 'auto', borderLeft: 'none', paddingLeft: 0 }}>
        <Button size="small" icon={<DownloadOutlined aria-hidden="true" />} disabled={!figure.tasks.length} onClick={onExport}>Export figure…</Button>
      </div> : null}
    </div>
    {missingNote ? <Typography.Text className="dara-footnote" style={{ marginBottom: 'var(--dara-space-2)' }}>{missingNote}</Typography.Text> : null}
    {!figure.tasks.length ? <Alert type="info" showIcon message="Select at least one task." /> : <>
      {shown.src === imgSrc && shown.failed ? (
        <Alert type="error" showIcon message="Failed to render figure." description="Verify server connection and reload."
          style={{ marginBottom: 8 }}
          action={<Button size="small" icon={<ReloadOutlined aria-hidden="true" />} onClick={() => setImageAttempt(value => value + 1)}>Retry</Button>} />
      ) : null}
      <div className="dara-figure-preview" aria-busy={loading}>
        <img key={imgSrc} src={imgSrc} alt="Stacked measured patterns with the reference patterns of the phases"
          onLoad={() => setShown({ src: imgSrc, failed: false })} onError={() => setShown({ src: imgSrc, failed: true })} />
        {loading ? <div className="dara-figure-preview-wait"><Spin /></div> : null}
      </div>
    </>}
  </div>;
}

// "dara_series_ZnO anneal.csv": the series name, without characters a file name cannot hold.
const seriesCsvName = name => `dara_series_${String(name || 'series').replace(/[\\/:*?"<>|]+/g, '_').trim().slice(0, 80) || 'series'}.csv`;

// "300 °C" (value, a space, the unit); the token from the file name when it has no value.
const variableText = variable => (variable?.value !== null && variable?.value !== undefined
  ? `${variable.value}${variable.unit ? ` ${variable.unit}` : ''}` : variable?.raw ?? '—');

function confirmStopSeries(seriesId, name, onDone) {
  Modal.confirm({
    title: `Stop active tasks in "${name || seriesId}"?`,
    content: 'Queued tasks are removed from the queue and running tasks stop at the next step.',
    okText: 'Stop active',
    okButtonProps: { danger: true },
    cancelText: 'Cancel',
    autoFocusButton: 'cancel',
    onOk: async () => {
      try {
        const res = await postJson(`/series/${encodeURIComponent(seriesId)}/cancel`, {});
        const cancelled = res?.cancelled?.length || 0;
        const stopping = res?.stopping?.length || 0;
        const parts = [
          cancelled ? `${cancelled} removed from queue` : null,
          stopping ? `stopping ${stopping} running` : null,
        ].filter(Boolean);
        message.success(parts.length ? `${parts.join('; ')}.` : 'No active tasks to stop.');
        onDone?.();
      } catch (error) {
        message.error(errorText(error));
      }
    },
  });
}

function confirmRetrySeries(seriesId, name, { fizzledCount = null, cancelledCount = null } = {}, onDone) {
  const onlyCancelled = fizzledCount === 0 && (cancelledCount || 0) > 0;
  let includeCancelled = onlyCancelled;
  const showCancelledCheck = cancelledCount === null || (cancelledCount > 0 && !onlyCancelled);
  Modal.confirm({
    title: `Retry failed tasks in "${name || seriesId}"?`,
    content: (
      <div>
        <p style={{ marginBottom: showCancelledCheck ? 8 : 0 }}>
          Resets failed members in-place back to the queue, preserving series order and sequential handoff.
        </p>
        {showCancelledCheck ? (
          <Checkbox defaultChecked={false} onChange={event => { includeCancelled = event.target.checked; }}>
            {cancelledCount != null
              ? `Also retry ${cancelledCount} cancelled ${cancelledCount === 1 ? 'task' : 'tasks'}`
              : 'Include cancelled tasks'}
          </Checkbox>
        ) : null}
      </div>
    ),
    okText: 'Retry failed',
    cancelText: 'Cancel',
    onOk: async () => {
      try {
        const res = await postJson(`/series/${encodeURIComponent(seriesId)}/retry`, { include_cancelled: includeCancelled });
        const count = res?.retried?.length || 0;
        message.success(`${count} ${count === 1 ? 'task' : 'tasks'} queued for retry.`);
        onDone?.();
      } catch (error) {
        message.error(errorText(error));
      }
    },
  });
}

function confirmDeleteSeries(seriesId, name, totalTasks, onDone) {
  Modal.confirm({
    title: `Delete series "${name || seriesId}"?`,
    content: `Permanently deletes ${totalTasks ? `all ${totalTasks} tasks in this series` : 'this series'} and stored results.`,
    okText: 'Delete series',
    okButtonProps: { danger: true },
    cancelText: 'Cancel',
    autoFocusButton: 'cancel',
    onOk: async () => {
      try {
        const response = await fetch(`${URL}/series/${encodeURIComponent(seriesId)}`, { method: 'DELETE' });
        if (!response.ok) throw await responseError(response, 'Could not delete series.');
        try { storage()?.removeItem(`dara-series-figure:${seriesId}`); } catch (e) { /* ignore */ }
        message.success('Series deleted.');
        onDone?.();
      } catch (error) {
        message.error(errorText(error));
      }
    },
  });
}

function seriesActionMenu({
  seriesId, name, totalTasks, hasActive, hasFailed, fizzledCount = null, cancelledCount = null, isIdentification = false, onRefresh, onDeleted,
}) {
  return {
    items: [
      { key: 'stop', icon: <CrispStopIcon aria-hidden="true" />, label: 'Stop active', disabled: !hasActive },
      ...(isIdentification ? [] : [{ key: 'retry', icon: <ReloadOutlined aria-hidden="true" />, label: 'Retry failed', disabled: !hasFailed }]),
      { type: 'divider' },
      {
        key: 'delete',
        icon: <DeleteOutlined aria-hidden="true" />,
        danger: true,
        disabled: hasActive,
        label: hasActive ? (
          <Tooltip title="Stop active tasks before deleting this series" placement="left">
            <span>Delete series…</span>
          </Tooltip>
        ) : 'Delete series…',
      },
    ],
    onClick: ({ key }) => {
      if (key === 'stop') confirmStopSeries(seriesId, name, onRefresh);
      if (key === 'retry') confirmRetrySeries(seriesId, name, { fizzledCount, cancelledCount }, onRefresh);
      if (key === 'delete') confirmDeleteSeries(seriesId, name, totalTasks, onDeleted);
    },
  };
}

function SeriesDetail({ id, onName }) {
  const [data, setData] = React.useState(undefined);
  const [error, setError] = React.useState(null); // {text, notFound, retryIn}
  const [attempt, setAttempt] = React.useState(0);
  const [optionsAttempt, setOptionsAttempt] = React.useState(0);
  const [exporting, setExporting] = React.useState(false);
  const [figureOptions, setFigureOptions] = React.useState(null); // {tasks, phases, completed} or {error}
  const [figure, setFigure] = React.useState({ tasks: [], phases: [], normalize: false });
  const [figureStyle, setFigureStyle] = useFigureStyle();
  const [figureOpen, setFigureOpen] = React.useState(false);
  const [recipeOpen, setRecipeOpen] = React.useState(false);
  const [selectedIds, setSelectedIds] = React.useState([]);
  const completedCount = (data?.items || []).filter(item => item.state === 'COMPLETED').length;

  // Tasks and phases of the stacked figure: reloaded when another task completes. The first load
  // selects all tasks and the default phases; later loads keep the user's choice and add only the
  // newly completed tasks and new default phases.
  const knownOptions = React.useRef(null);
  // The choice of an earlier visit (tasks, phases, labels) comes back as the user's choice.
  React.useEffect(() => {
    const stored = readSeriesFigure(storage(), id);
    if (!stored) return;
    knownOptions.current = stored.known;
    setFigure(stored.figure);
  }, [id]);
  const changeFigure = next => {
    setFigure(next);
    writeSeriesFigure(storage(), id, next, knownOptions.current);
  };
  React.useEffect(() => {
    if (!completedCount) return undefined;
    let active = true;
    setFigureOptions(previous => (previous?.error ? null : previous));
    fetch(`${URL}/series/${encodeURIComponent(id)}/figure-options`)
      .then(response => (response.ok ? response.json() : Promise.reject(new Error('Reload the page to try again.'))))
      .then(body => {
        if (!active) return;
        const known = knownOptions.current;
        knownOptions.current = body;
        // `completed`: the number of completed tasks these options were loaded for.
        setFigureOptions({ ...body, completed: completedCount });
        const taskIdsNow = body.tasks.map(task => task.task_id);
        const defaults = body.phases.filter(phase => phase.default).map(phase => phase.key);
        setFigure(previous => (!known ? { ...previous, tasks: taskIdsNow, phases: defaults } : {
          ...previous,
          tasks: [...previous.tasks.filter(task => taskIdsNow.includes(task)),
            ...taskIdsNow.filter(task => !known.tasks.some(old => old.task_id === task))],
          phases: [...previous.phases.filter(key => body.phases.some(phase => phase.key === key)),
            ...defaults.filter(key => !known.phases.some(phase => phase.key === key))],
        }));
      })
      .catch(e => { if (active) setFigureOptions({ error: errorText(e) }); });
    return () => { active = false; };
  }, [id, completedCount, optionsAttempt]);

  // Subscribes to /tasks/stream for instant refresh; falls back to polling while active tasks run.
  React.useEffect(() => {
    let active = true;
    let timer = null;
    let sseTimer = null;
    let es = null;
    let failures = 0;
    let pendingPoll = false;
    const scheduleNext = delay => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!active) return;
        if (document.hidden) { pendingPoll = true; return; }
        load();
      }, delay);
    };
    const load = () => fetch(`${URL}/series/${encodeURIComponent(id)}`)
      .then(async response => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok) {
          const failure = new Error(typeof body.detail === 'string' ? body.detail : 'AUTRIX could not read this series.');
          failure.notFound = response.status === 404;
          throw failure;
        }
        return body;
      })
      .then(body => {
        if (!active) return;
        failures = 0;
        pendingPoll = false;
        setData(body);
        setError(null);
        if (!es && hasActiveItems(body.items)) scheduleNext(POLL_MS);
      })
      .catch(e => {
        if (!active) return;
        if (e.notFound) { setError({ text: errorText(e), notFound: true }); setData(null); return; }
        const delay = Math.min(POLL_MS * 2 ** failures, MAX_RETRY_MS);
        failures += 1;
        setError({ text: errorText(e), retryIn: delay / 1000 });
        setData(previous => previous ?? null);
        scheduleNext(delay);
      });
    let initialSeen = false;
    const scheduleSseLoad = () => {
      if (!active) return;
      if (!initialSeen) { initialSeen = true; return; }
      if (document.hidden) { pendingPoll = true; return; }
      if (sseTimer) window.clearTimeout(sseTimer);
      sseTimer = window.setTimeout(() => {
        sseTimer = null;
        if (active && !document.hidden) load();
      }, 250);
    };
    if (typeof window !== 'undefined' && typeof window.EventSource === 'function') {
      try {
        es = new window.EventSource(`${URL}/tasks/stream`);
        es.onmessage = scheduleSseLoad;
        es.onerror = () => {
          if (es) { es.close(); es = null; }
          if (active) scheduleNext(POLL_MS);
        };
      } catch (_) {
        es = null;
      }
    }
    const onVisible = () => {
      if (!document.hidden && pendingPoll && active) {
        pendingPoll = false;
        load();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    load();
    return () => {
      active = false;
      es?.close();
      if (sseTimer) window.clearTimeout(sseTimer);
      if (timer) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [id, attempt]);
  React.useEffect(() => () => cancelRowOpen(), []);
  React.useEffect(() => { if (data?.name) onName(data.name); }, [data?.name, onName]);

  if (data === undefined) return <div style={{ padding: '48px 0', textAlign: 'center' }}><Spin size="large" /></div>;
  if (data === null) {
    return <div className="dara-empty" role="alert">
      <h1>{error?.notFound ? 'Series not found' : 'Failed to load series'}</h1>
      {error?.notFound ? null : <p>{`${error?.text} Retrying in ${error?.retryIn} s.`}</p>}
      <div className="dara-empty-actions">
        {error?.notFound ? null : <Button type="primary" icon={<ReloadOutlined aria-hidden="true" />} onClick={() => setAttempt(value => value + 1)}>Retry now</Button>}
        <Button type={error?.notFound ? 'primary' : 'default'} href="/series/" onClick={spaClick('/series/')}>All series</Button>
        <Link to="/results/">Results</Link>
      </div>
    </div>;
  }

  const items = data.items || [];
  const axis = xAxis(items);
  const { done, total } = progress(items);
  const fizzledCount = items.filter(item => item.state === 'FIZZLED').length;
  const cancelledCount = items.filter(item => item.state === 'CANCELLED').length;
  const failedCount = fizzledCount + cancelledCount;
  const active = hasActiveItems(items);
  // The comparison takes every completed pattern: its map draws them all.
  const completedIds = taskIds(items, { completedOnly: true });
  // The series variable goes along, so the comparison map can use it as its y axis.
  const valueOf = new Map(items.map((item, index) => [item.task_id, axis.values[index]]));
  const compareHrefFor = ids => {
    const compareValues = axis.usesVariable
      ? `&values=${ids.map(taskId => valueOf.get(taskId)).join(',')}${axis.unit ? `&unit=${encodeURIComponent(axis.unit)}` : ''}`
      : '';
    return `/compare/?tasks=${ids.join(',')}${compareValues}&from=series&id=${encodeURIComponent(id)}`;
  };
  const compareUrl = completedIds.length >= 2 ? compareHrefFor(completedIds) : undefined;
  const selectedCompletedIds = items
    .filter(item => selectedIds.includes(item.task_id) && item.state === 'COMPLETED')
    .map(item => item.task_id);
  const selectedCompareUrl = selectedCompletedIds.length >= 2 ? compareHrefFor(selectedCompletedIds) : undefined;
  // The table holds fits: identifications and unfinished tasks would be empty rows.
  const fitItems = items.filter(item => item.state === 'COMPLETED' && item.summary?.analysis_mode !== 'identification');
  // A batch of identifications ("Identify all") has no refined amounts or fit quality to plot.
  const identified = items.some(item => item.state === 'COMPLETED' && item.summary?.analysis_mode === 'identification');
  const allIds = fitItems.map(item => item.task_id).slice(0, MAX_EXPORT);
  const seriesIds = taskIds(items);
  // A task opened here knows the series order (Previous / Next sample) and returns to this series.
  const back = `from=series&id=${encodeURIComponent(id)}`;
  const openTask = taskId => navigate(taskHref(taskId, { ids: seriesIds, back }));
  const columns = resultColumns({
    hrefOf: row => taskHref(row.fw_id, { ids: seriesIds, back }),
    sourceHref: task => taskHref(task, { back }),
    hideSeries: true,
    amounts: fitItems.length > 0,
  });
  // The name cell of a member whose hand-over did not happen as planned says so.
  const nameColumn = {
    ...columns.name,
    render: (value, row, index) => {
      const cell = columns.name.render(value, row, index);
      const mark = HANDOFF_MARKS.get(row.handoff);
      return mark ? <>{cell}<Tooltip title={mark.tip} trigger={['hover', 'focus']}>
        <Tag tabIndex={0} style={{ marginRight: 0, marginTop: 'var(--dara-space-1)' }}>{mark.text}</Tag></Tooltip></> : cell;
    },
  };
  const rows = items.map(item => ({ ...item, fw_id: item.task_id, adopted: item.adopted ?? item.summary?.adopted }));
  const figureReady = Boolean(figureOptions?.tasks?.length) && figure.tasks.length > 0;
  // Finished members the stacked figure cannot draw; counted once its options belong to the tasks shown here.
  const missing = figureOptions?.tasks && figureOptions.completed === completedCount
    ? tasksWithoutFit(items, figureOptions.tasks.map(task => task.task_id)) : 0;
  const figureHref = (style, download = false) => seriesFigureHref(URL, id, {
    tasks: figure.tasks, allTasks: figureOptions?.tasks || [], phases: figure.phases, normalize: figure.normalize,
    format: style.format, widthMm: style.widthMm, download, style, labels: figure.labels,
    range: style?.range === 'zoom' ? figure.range : null,
  });
  const downloads = [
    {
      key: 'table',
      label: !allIds.length ? 'Results table (CSV) — no completed fits'
        : fitItems.length > MAX_EXPORT ? `Results table (CSV — first ${MAX_EXPORT} of ${fitItems.length} fits)`
          : 'Results table (CSV)',
      disabled: !allIds.length,
    },
    { key: 'figure', label: 'Stacked patterns figure…', disabled: !figureReady },
  ];
  const compareTip = completedIds.length < 2 ? 'At least 2 completed tasks required' : null;
  const metaParts = [
    `${total} ${total === 1 ? 'task' : 'tasks'}`,
    data.unit ? quantityLabel(data.unit) : 'Ordered by filename',
    data.created_on ? `Submitted ${formatDate(data.created_on)}` : null,
  ].filter(Boolean);
  const exportTable = async () => {
    setExporting(true);
    try {
      message.success(`Exported to ${await downloadTable(allIds, undefined, seriesCsvName(data.name))}.`);
    } catch (e) {
      message.error(errorText(e));
    } finally {
      setExporting(false);
    }
  };
  const manageMenu = seriesActionMenu({
    seriesId: id,
    name: data.name,
    totalTasks: total,
    hasActive: active,
    hasFailed: failedCount > 0,
    fizzledCount,
    cancelledCount,
    isIdentification: data.analysis_mode === 'identification' || items.some(isIdentificationEntry),
    onRefresh: () => setAttempt(value => value + 1),
    onDeleted: () => navigate('/series/'),
  });

  const tasksPane = (
    <div>
      {selectedIds.length > 0 ? (
        <div className="dara-toolbar" style={{ marginBottom: 8 }}>
          <div className="dara-toolbar-group">
            <Tooltip title={selectedCompletedIds.length < 2 ? 'Select at least 2 completed tasks to compare' : null}>
              <span>
                <Button size="small" icon={<LineChartOutlined aria-hidden="true" />} disabled={!selectedCompareUrl}
                  href={selectedCompareUrl} onClick={selectedCompareUrl ? spaClick(selectedCompareUrl) : undefined}>
                  {`Compare selected (${selectedCompletedIds.length})`}
                </Button>
              </span>
            </Tooltip>
            <Button size="small" type="link" onClick={() => setSelectedIds([])}>Clear selection</Button>
          </div>
        </div>
      ) : null}
      <Table size="small" className="dara-results-table" rowKey="fw_id" pagination={false} dataSource={rows} tableLayout="fixed"
        scroll={rows.length > 10 ? { x: 1040, y: 420 } : { x: 1040 }}
        rowSelection={{
          selectedRowKeys: selectedIds,
          preserveSelectedRowKeys: true,
          columnWidth: 36,
          getCheckboxProps: row => ({ 'aria-label': `Select task ${row.fw_id}` }),
          onChange: keys => setSelectedIds(keys),
        }}
        onRow={row => ({
          style: { cursor: 'pointer' },
          onClick: event => {
            if (event.target?.closest?.('.ant-tag')) { cancelRowOpen(); return; }
            openRowOnClick(event, () => openTask(row.fw_id));
          },
        })}
        columns={[
          { title: 'Order', dataIndex: 'order', key: 'order', width: 64, className: 'dara-num dara-col-center', render: value => value + 1 },
          // Columns without a value in the whole series are left out: Variable, and Rwp and GOF of identifications.
          ...(items.some(item => item.variable) ? [{ title: 'Variable', key: 'variable', width: 100, className: 'dara-num', render: (_, row) => variableText(row.variable) }] : []),
          nameColumn, columns.verdict,
          ...(fitItems.length ? [columns.rwp, columns.gof] : []),
          columns.phases,
        ]} />
    </div>
  );

  const stackedPane = (
    <div>
      {figureOptions?.error ? (
        <Alert type="warning" showIcon message={`Failed to load stacked patterns: ${figureOptions.error}`}
          style={{ marginBottom: 8 }}
          action={<Button size="small" icon={<ReloadOutlined aria-hidden="true" />} onClick={() => setOptionsAttempt(value => value + 1)}>Retry</Button>} />
      ) : null}
      {!completedCount ? <Alert type="info" showIcon message="Complete at least 1 task to preview stacked patterns." />
        : !figureOptions ? <div style={{ padding: '32px 0', textAlign: 'center' }}><Spin /></div>
          : figureOptions.tasks ? <StackedPatterns options={figureOptions} figure={figure} onChange={changeFigure} missing={missing}
            src={figureHref({ ...figureStyle, format: 'svg', widthMm: 170, range: figure.range ? 'zoom' : 'full' })} onExport={() => setFigureOpen(true)} /> : null}
    </div>
  );

  // Trends need completed fits: without one an identification series says what to run, any other series what is missing.
  const trendsPane = fitItems.length < 2
    ? <Alert type="info" showIcon message={!fitItems.length && identified ? 'Run Rietveld refinement to plot trends.' : 'At least 2 completed fits required for trend plots.'} />
    : (
      <div>
        <PhaseChart items={items} axis={axis} onOpenTask={openTask} />
        <LatticeChart items={items} axis={axis} onOpenTask={openTask} />
        <FitChart items={items} axis={axis} onOpenTask={openTask} />
      </div>
    );

  return <Space direction="vertical" size="middle" style={{ width: '100%' }}>
    {error ? <Alert type="warning" showIcon message={`Refresh failed: ${error.text}`}
      description={`Retrying in ${error.retryIn} s.`} action={<Button size="small" onClick={() => setAttempt(value => value + 1)}>Retry now</Button>} /> : null}
    <div className="dara-page-head" style={{ marginBottom: 0 }}>
      <div>
        <h1><Link to="/series/" style={{ fontWeight: 400 }}>Series</Link>{' › '}{data.name}</h1>
        <div className="dara-page-note" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 2 }}>
          <span>{metaParts.join(', ')}</span>
          {data.sequential ? <Tooltip trigger={['hover', 'focus']} title="Each pattern starts from the refined phases and lattice parameters of the previous one.">
            <Tag color="blue" tabIndex={0} style={{ marginRight: 0, lineHeight: '18px' }}>Sequential</Tag>
          </Tooltip> : null}
        </div>
      </div>
      <div className="dara-page-actions">
        <Tooltip title={fitItems.length < 2 ? 'At least 2 completed refinements required' : null}>
          <span><Button icon={<SlidersOutlined aria-hidden="true" />} disabled={fitItems.length < 2}
            onClick={() => setRecipeOpen(true)}>Apply recipe…</Button></span>
        </Tooltip>
        <Tooltip title={compareTip}>
          <span><Button icon={<LineChartOutlined aria-hidden="true" />} disabled={!compareUrl}
            href={compareUrl} onClick={compareUrl ? spaClick(compareUrl) : undefined}>Compare patterns</Button></span>
        </Tooltip>
        <Dropdown trigger={['click']} menu={{ items: downloads, onClick: ({ key }) => { if (key === 'table') exportTable(); if (key === 'figure') setFigureOpen(true); } }}>
          <Button icon={<DownloadOutlined aria-hidden="true" />} loading={exporting}>{exporting ? 'Exporting…' : 'Download'} <DownOutlined aria-hidden="true" /></Button>
        </Dropdown>
        <Dropdown trigger={['click']} menu={manageMenu}>
          <Button icon={<EllipsisOutlined aria-hidden="true" />} aria-label="Manage series" />
        </Dropdown>
      </div>
    </div>
    {done < total ? (
      active ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <Progress percent={total ? Math.round((done / total) * 100) : 0} showInfo={false} style={{ flex: '1 1 160px', minWidth: 0, margin: 0 }} />
          <Typography.Text style={{ whiteSpace: 'nowrap' }}>{`${done} / ${total} completed${failedCount ? `, ${failedCount} failed or cancelled` : ''}`}</Typography.Text>
        </div>
      ) : failedCount > 0 ? (
        <div className="dara-page-note" style={{ color: 'var(--dara-fail)' }}>
          {`${done} / ${total} completed, ${failedCount} failed or cancelled`}
        </div>
      ) : null
    ) : null}
    <Tabs defaultActiveKey={completedCount > 0 && !active ? 'stacked' : 'tasks'} items={[
      { key: 'tasks', label: `Tasks (${total})`, children: tasksPane },
      { key: 'stacked', label: 'Stacked patterns', children: stackedPane },
      { key: 'trends', label: 'Trends', children: trendsPane },
    ]} />
    {figureReady ? <FigureExportDialog title="Stacked patterns figure" open={figureOpen} onClose={() => setFigureOpen(false)}
      style={figureStyle} onStyle={setFigureStyle} hrefOf={figureHref} zoomRange={figure.range ?? null} fullRange={figureOptions?.two_theta_bounds ?? null} rangeLabel="Selected range"
      interactive={{
        endpoint: `${URL}/series/${encodeURIComponent(id)}/figure-interactive`,
        bodyOf: (s, format, custom) => {
          const allTasks = figureOptions?.tasks || [];
          const named = Object.fromEntries(Object.entries(figure.labels || {}).filter(([, text]) => String(text || '').trim()));
          const chosenRange = s.range === 'zoom' ? figure.range : s.range === 'custom' ? s.customRange : null;
          const bounds = Array.isArray(chosenRange) && chosenRange.length === 2
            && chosenRange[0] != null && chosenRange[1] != null
            && Number(chosenRange[1]) > Number(chosenRange[0])
            ? { tmin: Number(chosenRange[0]), tmax: Number(chosenRange[1]) }
            : {};
          return {
            format,
            ...(figure.tasks && allTasks.length && figure.tasks.length !== allTasks.length ? { tasks: figure.tasks.join(',') } : {}),
            ...(figure.phases ? { phases: figure.phases.join(',') } : {}),
            normalize: Boolean(figure.normalize),
            ...(Object.keys(named).length ? { labels: named } : {}),
            width_mm: s.widthMm,
            dpi: s.dpi,
            peaks: s.peaks,
            names: s.names,
            bars: s.bars,
            ...bounds,
            ...(custom ? { custom } : {}),
          };
        },
      }} /> : null}
    <SeriesRecipeModal
      open={recipeOpen}
      onClose={() => setRecipeOpen(false)}
      seriesId={id}
      items={items}
      onFinished={() => setAttempt(value => value + 1)}
    />
  </Space>;
}

function SeriesList() {
  const [data, setData] = React.useState(undefined);
  const [error, setError] = React.useState('');
  const [attempt, setAttempt] = React.useState(0);
  const [query, setQuery] = React.useState('');
  const [pageSize, setPageSize] = React.useState(20);
  React.useEffect(() => () => cancelRowOpen(), []);
  // Subscribes to /tasks/stream for instant refresh; falls back to polling while a series has active members.
  React.useEffect(() => {
    let active = true;
    let timer = null;
    let sseTimer = null;
    let es = null;
    let shown = false;
    let pendingPoll = false;
    const scheduleNext = delay => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!active) return;
        if (document.hidden) { pendingPoll = true; return; }
        load();
      }, delay);
    };
    const load = () => fetch(`${URL}/series`)
      .then(response => (response.ok ? response.json() : Promise.reject(new Error('Try again; if it fails again, restart AUTRIX.'))))
      .then(body => {
        if (!active) return;
        const series = body.series || [];
        shown = true;
        pendingPoll = false;
        setError('');
        setData(series);
        if (!es && series.some(row => (row.n_completed ?? 0) + (row.n_failed ?? 0) < (row.n_tasks ?? 0))) scheduleNext(POLL_MS);
      })
      .catch(e => {
        if (!active) return;
        // A refresh that fails keeps the list on screen and is tried again.
        if (shown) { scheduleNext(POLL_MS); return; }
        setError(errorText(e));
        setData([]);
      });
    let initialSeen = false;
    const scheduleSseLoad = () => {
      if (!active) return;
      if (!initialSeen) { initialSeen = true; return; }
      if (document.hidden) { pendingPoll = true; return; }
      if (sseTimer) window.clearTimeout(sseTimer);
      sseTimer = window.setTimeout(() => {
        sseTimer = null;
        if (active && !document.hidden) load();
      }, 250);
    };
    if (typeof window !== 'undefined' && typeof window.EventSource === 'function') {
      try {
        es = new window.EventSource(`${URL}/tasks/stream`);
        es.onmessage = scheduleSseLoad;
        es.onerror = () => {
          if (es) { es.close(); es = null; }
          if (active) scheduleNext(POLL_MS);
        };
      } catch (_) {
        es = null;
      }
    }
    const onVisible = () => {
      if (!document.hidden && pendingPoll && active) {
        pendingPoll = false;
        load();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    setError('');
    load();
    return () => {
      active = false;
      es?.close();
      if (sseTimer) window.clearTimeout(sseTimer);
      if (timer) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [attempt]);
  // The name is the link; a click elsewhere on the row opens the series too, by the rule of the Results rows.
  const openRow = row => ({
    style: { cursor: 'pointer' },
    onClick: event => openRowOnClick(event, () => navigate(`/series/?id=${encodeURIComponent(row.series_id)}`)),
  });
  const needle = query.trim().toLowerCase();
  const filtered = data ? (needle ? data.filter(row => String(row.name || row.series_id || '').toLowerCase().includes(needle)) : data) : [];
  const reload = () => setAttempt(value => value + 1);
  return <>
    <div className="dara-page-head">
      <h1>Series</h1>
      {data !== undefined ? (
        <span className="dara-page-note" aria-live="polite">
          {needle ? `${filtered.length} of ${data.length} series` : `${data.length} series`}
        </span>
      ) : null}
      {data?.length ? (
        <div className="dara-page-actions">
          <Button type="primary" icon={<PlusOutlined aria-hidden="true" />} href="/?series=1" onClick={spaClick('/?series=1')}>New series</Button>
        </div>
      ) : null}
    </div>
    {!error && data?.length ? (
      <div className="dara-filters" role="search" aria-label="Filter series">
        <Input
          prefix={<SearchOutlined style={{ color: 'var(--dara-text-hint)' }} aria-hidden="true" />}
          placeholder="Series name"
          allowClear
          value={query}
          onChange={event => setQuery(event.target.value)}
          aria-label="Filter series by name"
          className="dara-filter-name"
        />
      </div>
    ) : null}
    {error ? <div className="dara-empty" role="alert"><h2>Failed to load series list</h2><p>{error}</p>
      <Button type="primary" icon={<ReloadOutlined aria-hidden="true" />} onClick={reload}>Retry</Button></div> : null}
    {error ? null : data !== undefined && !data.length ? <div className="dara-empty">
      <h2>No series</h2>
      <p>A series groups patterns that vary one condition (temperature, time) and plots the phase amounts against it.</p>
      <Button type="primary" icon={<PlusOutlined aria-hidden="true" />} href="/?series=1" onClick={spaClick('/?series=1')}>New series</Button>
    </div> : data === undefined ? <div style={{ padding: '48px 0', textAlign: 'center' }}><Spin /></div> : <Table size="small" className="dara-results-table" rowKey="series_id" dataSource={filtered}
      showSorterTooltip={false}
      pagination={{
        pageSize,
        pageSizeOptions: PAGE_SIZES,
        showSizeChanger: true,
        hideOnSinglePage: filtered.length <= 20,
        size: 'small',
        onChange: (_, size) => { if (size) setPageSize(size); },
        itemRender: pageItem,
      }}
      locale={{ emptyText: needle ? 'No matching series' : 'No series' }} onRow={openRow}
      columns={[
        {
          title: 'Name', dataIndex: 'name',
          sorter: (a, b) => String(a.name || a.series_id || '').localeCompare(String(b.name || b.series_id || ''), undefined, { numeric: true, sensitivity: 'base' }),
          render: (text, row) => <Link to={`/series/?id=${encodeURIComponent(row.series_id)}`}>{text || row.series_id}</Link>,
        },
        {
          title: 'Submitted', dataIndex: 'created_on', className: 'dara-nowrap', defaultSortOrder: 'descend',
          sorter: (a, b) => String(a.created_on || '').localeCompare(String(b.created_on || '')),
          render: formatDate,
        },
        {
          title: 'Completed', key: 'completed', className: 'dara-num dara-col-center',
          sorter: (a, b) => (a.n_completed ?? 0) - (b.n_completed ?? 0),
          render: (_, row) => `${row.n_completed ?? 0} / ${row.n_tasks ?? 0}${row.n_failed ? `, ${row.n_failed} failed or cancelled` : ''}`,
        },
        {
          title: 'Variable', dataIndex: 'unit',
          sorter: (a, b) => String(a.unit ? quantityLabel(a.unit) : '').localeCompare(String(b.unit ? quantityLabel(b.unit) : '')),
          render: value => (value ? quantityLabel(value) : '—'),
        },
        {
          title: <span className="dara-sr-only">Actions</span>, key: 'actions', width: 48, fixed: 'right',
          render: (_, row) => {
            const hasActive = (row.n_completed ?? 0) + (row.n_failed ?? 0) < (row.n_tasks ?? 0);
            const hasFailed = (row.n_failed ?? 0) > 0;
            return (
              <span className="dara-row-actions">
                <Dropdown trigger={['click']} menu={seriesActionMenu({
                  seriesId: row.series_id,
                  name: row.name,
                  totalTasks: row.n_tasks,
                  hasActive,
                  hasFailed,
                  fizzledCount: row.n_fizzled ?? null,
                  cancelledCount: row.n_cancelled ?? null,
                  isIdentification: row.analysis_mode === 'identification',
                  onRefresh: reload,
                  onDeleted: reload,
                })}>
                  <Button type="text" size="small" icon={<EllipsisOutlined aria-hidden="true" />}
                    aria-label={`Actions for series ${row.name || row.series_id}`} />
                </Dropdown>
              </span>
            );
          },
        },
      ]} />}
  </>;
}

export default function SeriesPage({ location }) {
  const id = new URLSearchParams(location.search).get('id');
  const [name, setName] = React.useState('');
  return <Layout hasSider={false} title={id && name ? `${name} series` : 'Series'}>
    {id ? <SeriesDetail key={id} id={id} onName={setName} /> : <SeriesList />}
  </Layout>;
}
