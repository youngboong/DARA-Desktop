import React from 'react';
import Loadable from 'react-loadable';
import { Alert, Button, Modal, Radio, Select, Space, Spin, Table, Tag, Tooltip } from 'antd';
import { SwapOutlined } from '@ant-design/icons';
import { CrispInfoIcon } from './CrispIcons';
import { FormulaText } from './ChemicalFormula';
import usePlotView, { NAVIGATION_CONFIG, NAVIGATION_DRAGMODE, NAVIGATION_HELP } from './usePlotView';
import { addDSpacingHover, viewChangeFromRelayout } from './plotNavigation.mjs';
import { TRAY_LINES } from './composition.mjs';
import { windowRange } from './fitWorkspace.mjs';
import { PLOT_AXIS, PLOT_LAYOUT, formatIntensityTick, intensityAxisTitle } from './plotTheme.mjs';
import { NOT_AVAILABLE, requestJson } from './QuickRefineProgress';
import {
  QUICK_CHECK_HINT, REFINE_ALL_FIRST, canonicalSelection, failureText, formatSelection, isQuickCheck, phaseSymbolLookup, selectOptionGroups, selectionLabel,
  weightRows,
} from './versions.mjs';

const Plot = Loadable({ loader: () => import('./RefinementPlotly'), loading: () => <Spin /> });

const signedSqrt = value => (value == null || !Number.isFinite(value) ? value : Math.sign(value) * Math.sqrt(Math.abs(value)));
const transformForScale = (values, scale) => {
  if (!Array.isArray(values) || scale === 'linear') return values;
  if (scale === 'sqrt') return values.map(signedSqrt);
  if (scale === 'log') return values.map(v => (v != null && v > 0 ? v : null));
  return values;
};
function sqrtAxisTicks(minRaw, maxRaw) {
  const candidates = [0, 10, 50, 100, 200, 500, 1000, 2000, 5000, 1e4, 2e4, 5e4, 1e5, 2e5, 5e5, 1e6];
  const hi = Math.max(0, Number(maxRaw) || 0);
  const lo = Math.max(0, Number(minRaw) || 0);
  const picked = [];
  for (let exp = 0; exp <= 7; exp += 1) {
    for (const m of [1, 2, 5]) {
      const v = m * (10 ** exp);
      if (v >= lo && v <= hi && !picked.some(p => Math.abs(Math.sqrt(p) - Math.sqrt(v)) < Math.sqrt(hi) / 8)) picked.push(v);
    }
  }
  const vals = picked.length >= 2 ? [0, ...picked].filter((v, i, a) => v >= lo && a.indexOf(v) === i) : candidates.filter(v => v >= lo && v <= hi);
  return { tickvals: vals.map(v => Math.sqrt(v)), ticktext: vals.map(formatIntensityTick) };
}

const fixed = (value, digits = 2) => (value == null || !Number.isFinite(Number(value)) ? '—' : Number(value).toFixed(digits));
const count = value => (Array.isArray(value) ? value.length : value == null ? '—' : Number(value));
const unexplainedText = side => (side?.n_unexplained == null ? '—' : side.n_unexplained_minor
  ? `${side.n_unexplained - side.n_unexplained_minor} (+${side.n_unexplained_minor} minor)` : Number(side.n_unexplained));
// A skipped check (no precursor amounts) has no level: show nothing rather than "skipped".
const massBalanceText = block => (block?.level ? String(block.level) : '—');

const DISCLAIMER = 'Based on ΔRwp only; verify residuals and phase chemistry.';
// A and B in the palette's line colours (blue, ochre), as the tags beside the selects.
const [COLOR_A, COLOR_B] = [TRAY_LINES[1], TRAY_LINES[2]];

function verdictTag(verdict) {
  if (!verdict) return null;
  const delta = verdict.rwp_delta == null ? '' : ` (ΔRwp ${verdict.rwp_delta > 0 ? '+' : verdict.rwp_delta < 0 ? '−' : ''}${Math.abs(verdict.rwp_delta).toFixed(2)})`;
  const tag = verdict.better === 'b' ? <Tag color="green">B fits better{delta}</Tag>
    : verdict.better === 'a' ? <Tag color="orange">A fits better{delta}</Tag>
      : <Tag>Similar fit{delta}</Tag>;
  // A quick-check note is already the warning banner: the tooltip keeps to the general caveat.
  return <Tooltip title={DISCLAIMER}>{tag}</Tooltip>;
}

function regionBounds(region) {
  if (Array.isArray(region.range) && region.range.length === 2) return region.range;
  if (Number.isFinite(region.start) && Number.isFinite(region.end)) return [region.start, region.end];
  return [region.two_theta - 0.5, region.two_theta + 0.5];
}

/**
 * Side-by-side comparison of two fits (any selections) of one task; the single comparison window.
 * A and B are chosen with the selects (`onSelect(a, b)` updates the parent's state). A quick check
 * on either side is flagged, and B cannot be adopted while it is one.
 */
export default function FitCompare({ taskId, a, b, open, onClose, onAdoptB, adopting, onViewB, allResults = [], versions = [], finalResult = null, onSelect }) {
  const [data, setData] = React.useState(null);
  const [error, setError] = React.useState('');
  const [scale, setScale] = React.useState('linear');
  // Intensity ranges fitted to a "Largest differences" window ({y, y2}); a zoom of the analyst's own ends it.
  const [windowFit, setWindowFit] = React.useState(null);
  // The view starts at (and never leaves) the measured 2θ range, not Plotly's padded autorange.
  const xs = data?.x || [];
  const view = usePlotView(xs.length > 1 ? [Number(xs[0]), Number(xs[xs.length - 1])] : null);
  // An old address's candidate index of the automatic fit (fit=0) reads as v1, the option the selects list.
  const selA = formatSelection(canonicalSelection(a, allResults, finalResult));
  const selB = formatSelection(canonicalSelection(b, allResults, finalResult));
  React.useEffect(() => {
    if (!open || selA === null || selB === null) return undefined;
    const controller = new AbortController();
    setData(null);
    setError('');
    setWindowFit(null);
    view.reset();
    requestJson(`/task/${taskId}/fit-compare?a=${encodeURIComponent(selA)}&b=${encodeURIComponent(selB)}`, { signal: controller.signal })
      .then(setData)
      .catch(e => { if (e.name !== 'AbortError') setError(e.missing ? NOT_AVAILABLE : `Could not compare the fits: ${failureText(e)}`); });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, taskId, selA, selB]);

  const groups = selectOptionGroups(allResults, versions);
  const names = { all_results: allResults, versions };
  const labelA = selectionLabel(selA, names) || String(selA);
  const labelB = selectionLabel(selB, names) || String(selB);
  const quickA = isQuickCheck(versions, selA) || data?.a?.refine_mode === 'fast';
  const quickB = isQuickCheck(versions, selB) || data?.b?.refine_mode === 'fast';
  // one row per compound: the same phase from another database record shares it
  const symbolOf = phaseSymbolLookup({ metadata: allResults.map(result => result.phase_metadata),
    symbols: [data?.a?.phase_symbols, data?.b?.phase_symbols, ...versions.map(item => item.phase_symbols)] });
  const weights = data ? weightRows(data.a, data.b, symbolOf) : [];
  const massBalance = data && (data.a?.mass_balance?.level || data.b?.mass_balance?.level);
  const rows = data ? [
    { key: 'rwp', metric: 'Rwp (%)', a: fixed(data.a?.rwp), b: fixed(data.b?.rwp) },
    { key: 'gof', metric: 'GOF', a: fixed(data.a?.gof), b: fixed(data.b?.gof) },
    // A Le Bail phase has no amount; fractions without it are relative to the Rietveld phases.
    ...weights.map(row => ({ key: `wt:${row.key}`, metric: `${row.formula} (wt%)`, title: row.names.join(' / '),
      a: row.aLeBail ? 'Le Bail' : `${fixed(row.a)}${row.a != null && data.a?.weights_relative ? ' (relative)' : ''}`,
      b: row.bLeBail ? 'Le Bail' : `${fixed(row.b)}${row.b != null && data.b?.weights_relative ? ' (relative)' : ''}` })),
    ...(massBalance ? [{ key: 'mb', metric: 'Mass balance', a: massBalanceText(data.a?.mass_balance), b: massBalanceText(data.b?.mass_balance) }] : []),
    // Same "significant (+minor)" form as the candidate and version tables.
    { key: 'unexplained', metric: 'Unexplained peaks', a: unexplainedText(data.a), b: unexplainedText(data.b) },
    { key: 'cautions', metric: 'Cautions', a: count(data.a?.cautions), b: count(data.b?.cautions) },
  ] : [];
  const regions = data?.regions || [];
  const shapes = regions.flatMap(region => {
    const [x0, x1] = regionBounds(region);
    return [
      { type: 'rect', xref: 'x', yref: 'y domain', x0, x1, y0: 0, y1: 1, fillcolor: 'rgba(255,193,7,0.18)', line: { width: 0 }, layer: 'below' },
      { type: 'rect', xref: 'x2', yref: 'y2 domain', x0, x1, y0: 0, y1: 1, fillcolor: 'rgba(255,193,7,0.18)', line: { width: 0 }, layer: 'below' },
    ];
  });
  const adoptBlockedA = quickA ? REFINE_ALL_FIRST : null;
  const adoptBlocked = quickB ? REFINE_ALL_FIRST : null;
  const resetView = () => { setWindowFit(null); view.reset(); };
  const changeScale = value => { setScale(value); setWindowFit(null); view.clearY(); };
  // A difference region: its 2θ window, both intensity axes fitted to the data inside it.
  const showRegion = region => {
    const [x0, x1] = regionBounds(region);
    const lo = Math.max(data.x[0], x0 - 0.5);
    const hi = Math.min(data.x[data.x.length - 1], x1 + 0.5);
    view.setXRange([lo, hi]);
    const toAxis = values => (scale === 'log'
      ? (Array.isArray(values) ? values.map(v => (v != null && v > 0 ? Math.log10(v) : null)) : values)
      : transformForScale(values, scale));
    const obsY = toAxis(data.observed);
    const aY = toAxis(data.a_calculated);
    const bY = toAxis(data.b_calculated);
    setWindowFit({ y: windowRange(data.x, [obsY, aY, bY], lo, hi),
      y2: windowRange(data.x, [data.a_residual, data.b_residual], lo, hi) });
  };
  const onRelayout = event => {
    const change = viewChangeFromRelayout(event);
    if ('xRange' in change || 'yRange' in change) setWindowFit(null);
    view.onRelayout(event);
  };
  const fitted = range => (range ? { range, autorange: false } : {});
  const yAll = data ? [...(data.observed || []), ...(data.a_calculated || []), ...(data.b_calculated || [])].filter(Number.isFinite) : [];
  const yMaxRaw = yAll.length ? Math.max(...yAll) : 0;
  const sqrtTicks = scale === 'sqrt' ? sqrtAxisTicks(0, yMaxRaw) : {};
  // One screen high: the metrics in a narrow column beside the plot, so the difference curve is always in view.
  return <Modal title="Compare fits" open={open} width="calc(100vw - 32px)" style={{ top: 16 }}
    footer={null} onCancel={onClose} wrapClassName="dara-compare-modal" destroyOnClose>
    <Space wrap style={{ width: '100%', justifyContent: 'space-between', marginBottom: 8 }}>
      <Space wrap>
        <Tag color="blue">A</Tag>
        <Select aria-label="Fit A" style={{ minWidth: 300, maxWidth: '34vw' }} value={selA ?? undefined} options={groups}
          onChange={value => onSelect?.(value, selB)} disabled={!onSelect} />
        <Tooltip title="Swap A and B">
          <Button size="small" icon={<SwapOutlined aria-hidden="true" />} aria-label="Swap A and B" disabled={!onSelect} onClick={() => onSelect?.(selB, selA)} />
        </Tooltip>
        <Tag color="orange">B</Tag>
        <Select aria-label="Fit B" style={{ minWidth: 300, maxWidth: '34vw' }} value={selB ?? undefined} options={groups}
          onChange={value => onSelect?.(selA, value)} disabled={!onSelect} />
      </Space>
      <Radio.Group size="small" optionType="button" buttonStyle="solid" value={scale} aria-label="Intensity scale"
        onChange={event => changeScale(event.target.value)}
        options={[{ value: 'linear', label: 'Linear' }, { value: 'sqrt', label: '√I' }, { value: 'log', label: 'Log' }]} />
    </Space>
    {error ? <Alert showIcon type="error" message={error} /> : !data ? <div className="dara-loading-box"><Spin tip="Comparing fits…" /></div> : <div className="dara-compare-body">
      <div className="dara-compare-side">
        {quickA || quickB ? <Alert type="warning" showIcon
          message={`${quickA && quickB ? 'A and B' : quickA ? 'A' : 'B'}: ${QUICK_CHECK_HINT}`} /> : null}
        <Space wrap>
          {verdictTag(data.verdict)}
          <Tooltip title={adoptBlockedA}>
            <span><Button loading={adopting} disabled={!onAdoptB || Boolean(adoptBlockedA)} onClick={() => onAdoptB(selA)}>Adopt A</Button></span>
          </Tooltip>
          <Tooltip title={adoptBlocked}>
            <span><Button loading={adopting} disabled={!onAdoptB || Boolean(adoptBlocked)} onClick={() => onAdoptB(selB)}>Adopt B</Button></span>
          </Tooltip>
          {onViewB ? <Button type="primary" onClick={() => onViewB(selB)}>View B</Button> : null}
        </Space>
        <Table size="small" pagination={false} rowKey="key" dataSource={rows} tableLayout="auto" columns={[
          { title: 'Metric', dataIndex: 'metric', render: (text, row) => (row.title ? <Tooltip title={row.title}><span><FormulaText text={text} /></span></Tooltip> : text) },
          { title: <Tooltip title={labelA}><span>A</span></Tooltip>, dataIndex: 'a', className: 'dara-num' },
          { title: <Tooltip title={labelB}><span>B</span></Tooltip>, dataIndex: 'b', className: 'dara-num' },
        ]} />
        <Space wrap size={[8, 8]}>
          {regions.length ? <>
            <Tooltip title="Largest model-disagreement regions (ΔI)">
              <span>Largest differences:</span>
            </Tooltip>
            {regions.map(region => <Button key={region.two_theta} size="small" onClick={() => showRegion(region)}>
              {`${Number(region.two_theta).toFixed(3)}°`}</Button>)}
          </> : null}
          <Button size="small" onClick={resetView}>Reset zoom</Button>
          <Tooltip trigger={['hover', 'focus']} title={NAVIGATION_HELP}><CrispInfoIcon tabIndex={0} aria-label="Plot navigation help" style={{ color: 'var(--dara-text-hint)' }} /></Tooltip>
        </Space>
      </div>
      <div className="dara-compare-plot">
        <Plot style={{ width: '100%', height: '100%' }} useResizeHandler
          data={addDSpacingHover([
            { x: data.x, y: transformForScale(data.observed, scale), name: 'Observed', type: 'scatter', mode: 'markers', marker: { size: 3, color: '#333' },
              ...(scale === 'sqrt' && Array.isArray(data.observed) ? { customdata: data.observed.map(v => [v]), hovertemplate: '%{fullData.name}: %{customdata[0]:.1f}<extra></extra>' } : {}) },
            { x: data.x, y: transformForScale(data.a_calculated, scale), name: 'A calculated', type: 'scatter', mode: 'lines', line: { color: COLOR_A },
              ...(scale === 'sqrt' && Array.isArray(data.a_calculated) ? { customdata: data.a_calculated.map(v => [v]), hovertemplate: '%{fullData.name}: %{customdata[0]:.1f}<extra></extra>' } : {}) },
            { x: data.x, y: transformForScale(data.b_calculated, scale), name: 'B calculated', type: 'scatter', mode: 'lines', line: { color: COLOR_B, dash: 'dash' },
              ...(scale === 'sqrt' && Array.isArray(data.b_calculated) ? { customdata: data.b_calculated.map(v => [v]), hovertemplate: '%{fullData.name}: %{customdata[0]:.1f}<extra></extra>' } : {}) },
            { x: data.x, y: data.a_residual, name: 'A obs − calc', type: 'scatter', mode: 'lines', xaxis: 'x2', yaxis: 'y2', line: { color: COLOR_A } },
            { x: data.x, y: data.b_residual, name: 'B obs − calc', type: 'scatter', mode: 'lines', xaxis: 'x2', yaxis: 'y2', line: { color: COLOR_B, dash: 'dash' } },
          ], data.wavelength_angstrom)}
          layout={{ ...PLOT_LAYOUT, autosize: true, margin: { l: 76, r: 24, t: 60, b: 60 },
            legend: { ...PLOT_LAYOUT.legend, orientation: 'h', x: 0, xanchor: 'left', y: 1.03, yanchor: 'bottom' },
            hovermode: 'x unified', dragmode: NAVIGATION_DRAGMODE,
            shapes,
            xaxis: { ...PLOT_AXIS, domain: [0, 1], anchor: 'y', showticklabels: true, ...view.xaxis },
            xaxis2: { ...PLOT_AXIS, domain: [0, 1], anchor: 'y2', matches: 'x', title: '2θ (°)', showticklabels: true, ...view.xaxis },
            yaxis: { ...PLOT_AXIS, domain: [0.40, 1], type: scale === 'log' ? 'log' : 'linear', title: intensityAxisTitle(scale), ...sqrtTicks, ...view.yaxis, ...fitted(windowFit?.y) },
            yaxis2: { ...PLOT_AXIS, domain: [0, 0.28], title: 'Obs − calc', zeroline: true, fixedrange: true, ...(windowFit?.y2 ? fitted(windowFit.y2) : { autorange: true }) },
            uirevision: `${selA}-${selB}:${scale}:${view.revision}` }}
          xBounds={view.full} onRelayout={onRelayout} onDoubleClick={resetView}
          config={{ responsive: true, displayModeBar: false, displaylogo: false, ...NAVIGATION_CONFIG, toImageButtonOptions: { format: 'svg', filename: `task_${taskId}_fit_compare` } }} />
      </div>
    </div>}
  </Modal>;
}
