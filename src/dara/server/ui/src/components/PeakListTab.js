import React from 'react';
import Loadable from 'react-loadable';
import { Alert, Button, InputNumber, Radio, Select, Spin, Table, Tooltip, Typography } from 'antd';
import { DownloadOutlined, SearchOutlined } from '@ant-design/icons';
import { API, NOT_AVAILABLE, requestJson } from './QuickRefineProgress';
import { anyValue, hklLabel, hklTokens, relIntensity } from './peakTable.mjs';
import { hklPlotText } from './plotLabels.mjs';
import ChemicalFormula, { HklIndex } from './ChemicalFormula';
import { failureText, spacegroupOfPhase } from './versions.mjs';
import { curveRangeText, curveText, instrumentQuery } from './instrumentCurve.mjs';
import { FwhmCurveDialog } from './InstrumentFwhmCurve';
import CellRefinementView from './CellRefinementView';
import { DEFAULT_SHIFT_MODEL, SHIFT_MODELS } from './cellRefinement.mjs';

const { Text } = Typography;
const Plot = Loadable({ loader: () => import('./RefinementPlotly'), loading: () => <Spin /> });

const SCHERRER_K = [
  { value: 0.89, label: 'K = 0.89' },
  { value: 0.94, label: 'K = 0.94' },
  { value: 1, label: 'K = 1.0' },
];
const K_HELP = 'Scherrer factor K (0.89 spherical, 0.94 cubic, 1.0 general)';
const INSTRUMENT_HELP = 'Instrument FWHM subtracted before size/strain (quadratic if η < 0.5, linear otherwise). Standard curve: Caglioti FWHM(2θ); Constant: fixed value.';
const WH_HELP = 'Williamson–Hall: β·cos θ = K·λ/D + 4ε·sin θ (requires ≥ 4 peaks spanning ≥ 30° 2θ).';
const SIZE_HELP = 'Per-peak Scherrer size and per-phase Williamson–Hall size/strain.';
const CELL_HELP = 'Least-squares unit-cell refinement from indexed Kα1 peak positions.';
const SHIFT_HELP = '2θ correction model (zero shift, specimen displacement, or internal standard).';
const FIT_NOTE_HELP = {
  merged: 'Within 1 FWHM of a stronger peak; fitted together',
  overlapped: 'Overlapped with neighbouring peak; width unresolved',
  'too weak': 'Width uncertainty > 30 %',
  'fit failed': 'Profile fit did not converge or hit width bound',
};
// Why a peak has no FWHM of its own, beside the FWHM column (which holds numbers only).
const noteColumn = key => ({ title: 'Note', key: 'note', sorter: (a, b) => String(a[key] ?? '').localeCompare(String(b[key] ?? '')),
  render: (_, row) => (row[key] ? <Tooltip title={FIT_NOTE_HELP[row[key]] || null}><Text type="secondary" className="dara-nowrap">{row[key]}</Text></Tooltip> : null) });
const hklCell = value => <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{value != null ? <HklIndex value={value} /> : <Text type="secondary">—</Text>}</span>;
const QUIET_NOTE = 'Single-peak estimates; Rietveld phase sizes are the primary reported values.';
const CONSTANT_NOTE = 'Constant instrument FWHM ignores 2θ dependence; sizes are approximate.';

/** Footnote of the instrument correction the server applied (`instrument` block of the response). */
function correctionNote(applied) {
  if (applied?.mode === 'constant') return CONSTANT_NOTE;
  if (applied?.mode !== 'curve') return null;
  const clamped = applied.clamped > 0
    ? ` ${applied.clamped} peak${applied.clamped === 1 ? '' : 's'} outside the standard's range use${applied.clamped === 1 ? 's' : ''} the edge value.` : '';
  return `Instrument broadening removed with the ${applied.standard || 'standard'} curve measured on ${applied.measured_on || 'an unknown date'} (${curveRangeText(applied.two_theta_range)}).${clamped}`;
}

// Negative values take the minus sign (U+2212), as on the plot axes.
// A value that rounds to zero prints without a sign (no "−0.000").
const fixed = digits => value => (value == null ? '—' : Number(value).toFixed(digits).replace(/^-(?=0\.?0*$)/, '').replace(/^-/, '\u2212'));

// Formula with the space group, so polymorphs of one formula (R-3c and R-3m Fe2O3) stay apart.
// The page's name for each phase of the fit (`name -> label | null`): formula, space group and, where
// those repeat, the database record. Without it the server's label and the space-group number.
const PhaseLabels = React.createContext(null);
const phaseText = (row, labelOf = null) => {
  const own = labelOf?.(row.phase);
  if (own) return own;
  const label = row.phase_label || row.phase; const sg = spacegroupOfPhase(row.phase);
  return sg && !/ · |, /.test(String(label)) ? `${label} (SG ${sg})` : label;
};

// The instrument FWHM is remembered per instrument profile; the page works without storage.
const fwhmKey = profile => `dara-instrument-fwhm:${profile}`;
function storedFwhm(profile) {
  try { const value = Number(window.localStorage.getItem(fwhmKey(profile))); return value > 0 ? value : null; } catch (e) { return null; }
}
function storeFwhm(profile, value) {
  try { if (value) window.localStorage.setItem(fwhmKey(profile), String(value)); else window.localStorage.removeItem(fwhmKey(profile)); } catch (e) { /* private mode */ }
}

/** Pinned toolbar bar inside the short workspace tab pane; reports its height so sticky table heads sit right below it. */
function StickyBar({ active, onHeight, children }) {
  const ref = React.useRef(null);
  React.useEffect(() => {
    if (!active || !onHeight || !ref.current) return undefined;
    const element = ref.current;
    const report = () => onHeight(Math.round(element.getBoundingClientRect().height));
    report();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => {
      observer.disconnect();
      onHeight(0);
    };
  }, [active, onHeight]);
  if (!active) return children;
  return <div ref={ref} style={{
    position: 'sticky', top: 0, left: 0, zIndex: 4, background: 'var(--dara-surface)',
    display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 'var(--dara-space-4)',
    rowGap: 'var(--dara-space-2)', paddingBottom: 'var(--dara-space-2)',
  }}>{children}</div>;
}

/**
 * "Peaks" tab of the fit view: the calculated reflections of the displayed fit and the peaks found in
 * the measured pattern; with the advanced analysis tools also crystallite size / microstrain
 * (Scherrer per peak, Williamson–Hall per phase) and the unit cell from the peak positions.
 * Loads when the tab is shown. `onPeakClick(twoTheta, shift)`: the plot's peak click, offered on
 * each observed peak (`selectedPeaks` are shown pressed); null leaves the action out.
 * `unassignedSignal`: a new number (the page's "N unassigned" link) opens Observed peaks filtered to
 * the unassigned ones.
 * `inWorkspace`: when rendered inside the fit workspace's short scrolling pane, pins the toolbar
 * and keeps single-table layout so CSS sticky column headers stay aligned below the toolbar.
 */
export default function PeakListTab({ taskId, sel, active, phaseLabel = null, identification = false, onFocusTwoTheta = null, onPeakClick = null, selectedPeaks = [], unassignedSignal = 0, inWorkspace = false }) {
  // A search-match result has no fitted profile: its own peaks come first.
  const [view, setView] = React.useState(identification ? 'observed' : 'calculated');
  // The Observed peaks filters stay while the view switches.
  const [observedFilters, setObservedFilters] = React.useState({ assignment: 'all', phase: undefined });
  React.useEffect(() => {
    if (!unassignedSignal) return;
    setView('observed');
    setObservedFilters({ assignment: 'unassigned', phase: undefined });
  }, [unassignedSignal]);
  const shown = view;
  const [k, setK] = React.useState(0.89);
  const [instrument, setInstrument] = React.useState(null);
  const [debouncedInstrument, setDebouncedInstrument] = React.useState(null);
  const [profile, setProfile] = React.useState(null);
  // null: the server's default (the profile's curve, else the constant, else none); or 'curve' | 'constant' | 'none'.
  const [mode, setMode] = React.useState(null);
  const [applied, setApplied] = React.useState(null); // `instrument` block of the last response
  const [curve, setCurve] = React.useState(null); // the profile's curve, once a response used it
  const [curveOpen, setCurveOpen] = React.useState(false);
  const [reload, setReload] = React.useState(0);
  const [shiftModel, setShiftModel] = React.useState(DEFAULT_SHIFT_MODEL);
  const [cellPhases, setCellPhases] = React.useState([]); // [{phase, label}] of the fit, for the internal-standard choices
  const onCellPhases = React.useCallback((phases, correction) => {
    const found = [...(correction ? [{ phase: correction.standard, label: correction.phase_label || correction.standard }] : []),
      ...phases.map(entry => ({ phase: entry.phase, label: entry.phase_label || entry.phase }))];
    setCellPhases(previous => [...previous, ...found.filter(entry => !previous.some(known => known.phase === entry.phase))]);
  }, []);
  React.useEffect(() => {
    if (profile !== null) {
      const saved = storedFwhm(profile);
      setInstrument(saved);
      setDebouncedInstrument(saved);
    }
  }, [profile]);
  React.useEffect(() => {
    const timer = setTimeout(() => setDebouncedInstrument(instrument), 300);
    return () => clearTimeout(timer);
  }, [instrument]);
  // Another fit or version may have other phases: its standards are listed afresh.
  React.useEffect(() => {
    setCellPhases([]);
    setShiftModel(model => (model.startsWith('standard:') ? DEFAULT_SHIFT_MODEL : model));
  }, [sel]);
  const changeInstrument = value => {
    const next = Number.isFinite(value) && value > 0 ? value : null;
    setInstrument(next);
    if (profile !== null) storeFwhm(profile, next);
  };
  const onResponse = React.useCallback(data => {
    setProfile(data.instrument_profile ?? '');
    setApplied(data.instrument || null);
    if (data.instrument?.mode === 'curve') setCurve(data.instrument);
  }, []);
  const curveChanged = stored => {
    setCurve(null);
    setMode(previous => (stored || previous === 'curve' ? null : previous));
    setReload(value => value + 1);
  };
  const shownMode = mode ?? applied?.mode ?? (instrument ? 'constant' : 'none');
  const query = `sel=${encodeURIComponent(sel)}&${instrumentQuery({ k, mode, constant: debouncedInstrument })}`;
  const plainQuery = `sel=${encodeURIComponent(sel)}`;
  const [barHeight, setBarHeight] = React.useState(0);
  // Profiles without a file of their own (synchrotron) cannot carry a curve.
  const measurable = Boolean(profile) && profile !== 'synchrotron';
  const topToolbar = <div className="dara-toolbar" style={inWorkspace ? { marginBottom: 0 } : undefined}>
    <div className="dara-toolbar-group">
      <Radio.Group size="small" optionType="button" value={shown} onChange={event => setView(event.target.value)}
        aria-label="Peak list" options={[{ value: 'calculated', label: 'Calculated reflections' }, { value: 'observed', label: 'Observed peaks' },
          { value: 'size', label: <Tooltip title={SIZE_HELP}><span>Size / strain</span></Tooltip> },
          { value: 'cell', label: <Tooltip title={CELL_HELP}><span>Unit cell</span></Tooltip> }]} />
    </div>
    {shown === 'cell' ? <div className="dara-toolbar-group" aria-label="Unit-cell settings">
      <label className="dara-toolbar-item">
        <Tooltip title={SHIFT_HELP}><span>Shift model</span></Tooltip>
        <Select size="small" aria-label="Shift model" value={shiftModel} onChange={setShiftModel} style={{ width: 240 }} dropdownMatchSelectWidth={false}
          options={[...SHIFT_MODELS, ...cellPhases.map(entry => ({ value: `standard:${entry.phase}`,
            label: <>Internal standard: <ChemicalFormula formula={phaseLabel?.(entry.phase) || entry.label} /></> }))]} />
      </label>
    </div> : null}
    {shown !== 'size' ? null : <div className="dara-toolbar-group" aria-label="Size estimate settings">
      <Tooltip title={K_HELP}>
        <Select size="small" aria-label="Scherrer constant" value={k} onChange={setK} options={SCHERRER_K} style={{ width: 96 }} />
      </Tooltip>
      <label className="dara-toolbar-item">
        <Tooltip title={INSTRUMENT_HELP}><span>Instrument broadening</span></Tooltip>
        <Select size="small" aria-label="Instrument broadening" value={shownMode} onChange={setMode} style={{ width: curve ? 290 : 140 }}
          options={[...(curve ? [{ value: 'curve', label: `Standard curve (${curveText(curve)})` }] : []),
            { value: 'constant', label: 'Constant FWHM' }, { value: 'none', label: 'None' }]} />
      </label>
      {shownMode === 'constant' ? <InputNumber size="small" aria-label="Instrument FWHM in degrees" min={0} max={0.5} step={0.005} placeholder="0"
        value={instrument} onChange={changeInstrument} addonAfter="°" style={{ width: 110 }} /> : null}
      {measurable && applied ? <Button type="link" size="small" onClick={() => setCurveOpen(true)}>{curve ? 'Edit standard curve…' : 'Measure with a standard…'}</Button> : null}
    </div>}
  </div>;
  // The two lists put their filters on the row of the view switch (the workspace tab is short).
  // Inside the workspace, Observed and Calculated combine both toolbars into one sticky bar above the sticky table head.
  const combinedBar = inWorkspace && (shown === 'observed' || shown === 'calculated');
  return <PhaseLabels.Provider value={phaseLabel}>
    <div className={!inWorkspace && (shown === 'observed' || shown === 'calculated') ? 'dara-peaks-view' : undefined}
      style={inWorkspace ? { '--dara-ws-sticky-top': `${barHeight}px` } : undefined}>
    {combinedBar ? null : <StickyBar active={inWorkspace} onHeight={setBarHeight}>{topToolbar}</StickyBar>}
    {shown === 'observed' ? <ObservedPeaks taskId={taskId} query={plainQuery} onResponse={onResponse} active={active} onFocusTwoTheta={onFocusTwoTheta}
      onPeakClick={onPeakClick} selectedPeaks={selectedPeaks} filters={observedFilters} onFilters={setObservedFilters}
      header={combinedBar ? topToolbar : null} inWorkspace={inWorkspace} onBarHeight={setBarHeight} />
      : shown === 'size' ? <SizeStrain taskId={taskId} query={query} onResponse={onResponse} active={active} reload={reload} identification={identification} onFocusTwoTheta={onFocusTwoTheta} inWorkspace={inWorkspace} />
        : shown === 'cell' ? <CellRefinementView taskId={taskId} sel={sel} model={shiftModel} active={active} onPhases={onCellPhases} phaseLabel={phaseLabel} identification={identification} />
          : <CalculatedReflections taskId={taskId} sel={sel} active={active} widths={!identification} onFocusTwoTheta={onFocusTwoTheta}
            header={combinedBar ? topToolbar : null} inWorkspace={inWorkspace} onBarHeight={setBarHeight} />}
    </div>
    {measurable ? <FwhmCurveDialog profile={profile} open={curveOpen} onClose={() => setCurveOpen(false)} onChange={curveChanged} /> : null}
  </PhaseLabels.Provider>;
}

/** GET `path` while `active` (again when `reload` changes); keeps prior `body` during reloads. */
function useSizeRequest(path, active, onResponse, reload) {
  const [body, setBody] = React.useState(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState('');
  React.useEffect(() => {
    setError('');
    if (!active) return undefined;
    let current = true;
    setLoading(true);
    requestJson(path)
      .then(data => { if (current) { setBody(data); setLoading(false); onResponse(data); } })
      .catch(failure => { if (current) { setLoading(false); setError(failure.missing ? NOT_AVAILABLE : failureText(failure)); } });
    return () => { current = false; };
  }, [path, active, onResponse, reload]);
  return [body, error, loading];
}

const withEsd = (value, esd, digits) => (value == null ? '—'
  : `${Number(value).toFixed(digits)}${esd != null && Number.isFinite(esd) ? ` ± ${Number(esd).toFixed(digits)}` : ''}`);

const twoThetaCell = onFocusTwoTheta => value => {
  const text = fixed(3)(value);
  if (!onFocusTwoTheta || value == null || !Number.isFinite(Number(value))) return text;
  return <Tooltip title="Zoom plot to this peak">
    <Button type="link" size="small" style={{ padding: 0, height: 'auto', fontVariantNumeric: 'tabular-nums' }}
      onClick={() => onFocusTwoTheta(Number(value))}>{text}</Button>
  </Tooltip>;
};

const csvCell = value => {
  if (value == null) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** Peaks of the measured pattern (GET /task/{id}/observed-peaks): position, intensity, fitted FWHM and the assignment to the reflections of the fit. */
function ObservedPeaks({ taskId, query, onResponse, active, onFocusTwoTheta = null, onPeakClick = null, selectedPeaks = [], filters, onFilters, header = null, inWorkspace = false, onBarHeight = null }) {
  const labelOf = React.useContext(PhaseLabels);
  // `filters` ({assignment, phase}) belong to the tab, so a view switch keeps them.
  const { assignment: filter, phase } = filters;
  const setFilter = value => onFilters(previous => ({ ...previous, assignment: value }));
  const setPhase = value => onFilters(previous => ({ ...previous, phase: value }));
  const [body, error, loading] = useSizeRequest(`/task/${taskId}/observed-peaks?${query}`, active, onResponse, 0);

  if (error) return <>{header ? <StickyBar active onHeight={onBarHeight}>{header}</StickyBar> : null}<Alert type="error" showIcon message="Failed to load observed peaks." description={error} /></>;
  if (!body) return <>{header ? <StickyBar active onHeight={onBarHeight}>{header}</StickyBar> : null}<div className="dara-loading-box" style={inWorkspace ? undefined : { minHeight: 240 }}><Spin tip="Fitting the peaks of the measured pattern" /></div></>;

  const rows = (body.rows || []).map((row, index) => ({ ...row, key: index, number: index + 1 }));
  const unassigned = rows.filter(row => !row.phase).length;
  const phases = [...new Map(rows.filter(row => row.phase).map(row => [row.phase, phaseText(row, labelOf)])).entries()];
  const activePhase = phase && phases.some(([value]) => value === phase) ? phase : undefined;
  const shown = rows.filter(row => {
    if (filter === 'assigned' && !row.phase) return false;
    if (filter === 'unassigned' && row.phase) return false;
    if (activePhase && row.phase !== activePhase) return false;
    return true;
  });
  const columns = [
    { title: '#', dataIndex: 'number', width: 46, className: 'dara-num', sorter: byNumber('number') },
    { title: '2θ (°)', dataIndex: 'two_theta_deg', width: 84, className: 'dara-num', sorter: byNumber('two_theta_deg'), render: twoThetaCell(onFocusTwoTheta) },
    { title: <Tooltip title={body.wavelength ? `Bragg's law, Kα1 of ${body.wavelength}` : null}><span>d (Å)</span></Tooltip>, dataIndex: 'd_angstrom', width: 84, className: 'dara-num', sorter: byNumber('d_angstrom'), render: fixed(4) },
    { title: <Tooltip title="Integrated intensity from the peak search"><span>Intensity</span></Tooltip>, dataIndex: 'intensity', width: 94, className: 'dara-num', sorter: byNumber('intensity'), render: fixed(1) },
    { title: <Tooltip title="Intensity relative to the strongest observed peak"><span>Rel. I (%)</span></Tooltip>, key: 'rel', width: 88, className: 'dara-num',
      sorter: (a, b) => (relIntensity(a) ?? -Infinity) - (relIntensity(b) ?? -Infinity), render: (_, row) => fixed(1)(relIntensity(row)) },
    // The verdict counts unexplained peaks by their height against the strongest peak (servers that send it).
    ...(anyValue(rows, 'rel_height_percent') ? [{ title: <Tooltip title="Height relative to the strongest peak, the measure the verdict uses"><span>Height (%)</span></Tooltip>,
      dataIndex: 'rel_height_percent', width: 92, className: 'dara-num', sorter: byNumber('rel_height_percent'), render: fixed(1) }] : []),
    { title: <Tooltip title="Pseudo-Voigt Kα1 FWHM (instrument + sample)"><span>FWHM (°)</span></Tooltip>, dataIndex: 'fwhm_deg',
      width: 112, className: 'dara-num', sorter: byNumber('fwhm_deg'),
      render: fwhmCell },
    ...(anyValue(rows, 'fit_note') ? [noteColumn('fit_note')] : []),
    { title: 'Phase', key: 'phase', sorter: (a, b) => Number(Boolean(a.phase)) - Number(Boolean(b.phase)) || String(a.phase_label).localeCompare(String(b.phase_label)),
      render: (_, row) => (row.phase ? <ChemicalFormula formula={phaseText(row, labelOf)} />
        : <span style={{ color: 'var(--dara-review)' }}>{row.unexplained_class ? `Unexplained (${row.unexplained_class})` : 'Unassigned'}</span>) },
    { title: <Tooltip title="Nearest reflection within max(0.1°, calc FWHM) in database setting"><span>hkl</span></Tooltip>, dataIndex: 'hkl', width: 86, render: hklCell },
    { title: <Tooltip title="Observed − calculated 2θ"><span>Δ2θ (°)</span></Tooltip>, dataIndex: 'delta_two_theta_deg', width: 86, className: 'dara-num',
      sorter: (a, b) => Math.abs(a.delta_two_theta_deg ?? 1e9) - Math.abs(b.delta_two_theta_deg ?? 1e9), render: fixed(3) },
    // The plot's peak click without the mouse: select this peak for the reference search (Ctrl adds it).
    ...(onPeakClick ? [{ title: <span className="dara-sr-only">Actions</span>, key: 'search', width: 44, render: (_, row) => {
      const peak = Number(row.two_theta_deg);
      if (!Number.isFinite(peak)) return null;
      const selected = selectedPeaks.some(value => Math.abs(value - peak) < 1e-9);
      return <span className="dara-row-actions"><Tooltip title="Search references (Ctrl+click: several peaks)">
        <Button type="text" size="small" icon={<SearchOutlined aria-hidden="true" />} aria-pressed={selected}
          aria-label={`Search references at ${fixed(3)(peak)}°`} onClick={event => onPeakClick(peak, Boolean(event.ctrlKey || event.metaKey || event.shiftKey))} />
      </Tooltip></span>;
    } }] : []),
  ];
  const filterToolbar = <div className="dara-toolbar" style={header ? { marginBottom: 0 } : undefined}>
    <Radio.Group size="small" optionType="button" value={filter} onChange={event => setFilter(event.target.value)} aria-label="Filter by assignment"
      options={[{ value: 'all', label: 'All' }, { value: 'assigned', label: 'Assigned' }, { value: 'unassigned', label: 'Unassigned' }]} />
    <Select size="small" allowClear aria-label="Filter by phase" placeholder="All phases" style={{ minWidth: 200 }} value={activePhase}
      onChange={value => { setPhase(value); if (value && filter === 'unassigned') setFilter('all'); }}
      options={phases.map(([value, label]) => ({ value, label: <ChemicalFormula formula={label} /> }))} />
    <Text type="secondary" className="dara-num">{`${shown.length}${activePhase || filter !== 'all' ? ` of ${rows.length}` : ''} peak${rows.length === 1 ? '' : 's'}, ${unassigned} unassigned`}</Text>
    <Button size="small" icon={<DownloadOutlined aria-hidden="true" />} href={`${API}/task/${taskId}/observed-peaks.csv?${query}`}>Download CSV</Button>
  </div>;
  return <>
    <StickyBar active={Boolean(header)} onHeight={onBarHeight}>{header}{filterToolbar}</StickyBar>
    <div className="dara-fit-table">
      <Table size="small" rowKey="key" loading={loading} dataSource={shown} columns={columns} tableLayout="fixed"
        scroll={inWorkspace ? { x: 960 } : { x: 960 }}
        pagination={{ pageSize: 50, showSizeChanger: false, hideOnSinglePage: true }} />
    </div>
  </>;
}

const byNumber = key => (a, b) => (a[key] ?? -Infinity) - (b[key] ?? -Infinity);
const phaseCell = labelOf => (_, row) => (row.phase ? <ChemicalFormula formula={phaseText(row, labelOf)} /> : <span style={{ color: 'var(--dara-review)' }}>Unassigned</span>);
// The fitted Kα1 FWHM ± e.s.d., or a dash (the Note column says why: merged, overlapped, too weak).
function fwhmCell(value, row) {
  return value == null ? '—'
    : <Tooltip title={row.eta == null ? null : `η = ${Number(row.eta).toFixed(2)} (0 Gaussian, 1 Lorentzian)`}>{withEsd(value, row.fwhm_esd_deg, 3)}</Tooltip>;
}

/** "Size / strain" view: the Scherrer size of each observed peak, then the Williamson–Hall fit per phase. */
function SizeStrain({ taskId, query, onResponse, active, reload, identification = false, onFocusTwoTheta = null, inWorkspace = false }) {
  const labelOf = React.useContext(PhaseLabels);
  const [phase, setPhase] = React.useState(undefined);
  const [body, error, loading] = useSizeRequest(`/task/${taskId}/observed-peaks?${query}`, active, onResponse, reload);
  if (error) return <Alert type="error" showIcon message="Failed to load observed peaks." description={error} />;
  if (!body) return <div className="dara-loading-box" style={inWorkspace ? undefined : { minHeight: 240 }}><Spin tip="Fitting the peaks of the measured pattern" /></div>;
  const rows = (body.rows || []).map((row, index) => ({ ...row, key: index }));
  const phases = [...new Map(rows.filter(row => row.phase).map(row => [row.phase, phaseText(row, labelOf)])).entries()];
  const activePhase = phase && phases.some(([value]) => value === phase) ? phase : undefined;
  const shown = activePhase ? rows.filter(row => row.phase === activePhase) : rows;
  const corrected = (body.instrument?.mode ?? 'none') !== 'none';
  const sizeTitle = corrected
    ? <Tooltip title="Scherrer size D = K·λ / (β·cos θ) using instrument-corrected FWHM"><span>Size (nm)</span></Tooltip>
    : <Tooltip title="Uncorrected lower bound (no instrument FWHM subtracted)"><span>Size (nm), uncorrected</span></Tooltip>;
  const columns = [
    { title: 'Phase', key: 'phase', render: phaseCell(labelOf),
      sorter: (a, b) => Number(Boolean(a.phase)) - Number(Boolean(b.phase)) || String(a.phase_label).localeCompare(String(b.phase_label)) },
    { title: <Tooltip title="Nearest reflection (database setting)"><span>hkl</span></Tooltip>, dataIndex: 'hkl', render: hklCell },
    { title: '2θ (°)', dataIndex: 'two_theta_deg', className: 'dara-num', sorter: byNumber('two_theta_deg'), render: twoThetaCell(onFocusTwoTheta) },
    { title: <Tooltip title="Pseudo-Voigt Kα1 FWHM (instrument + sample)"><span>FWHM (°)</span></Tooltip>,
      dataIndex: 'fwhm_deg', className: 'dara-num', sorter: byNumber('fwhm_deg'), render: fwhmCell },
    ...(anyValue(rows, 'fit_note') ? [noteColumn('fit_note')] : []),
    ...(corrected ? [{ title: <Tooltip title="Subtracted instrument FWHM at this 2θ"><span>Instr. (°)</span></Tooltip>,
      dataIndex: 'instrument_fwhm_deg', className: 'dara-num', sorter: byNumber('instrument_fwhm_deg'), render: fixed(3) }] : []),
    { title: sizeTitle, dataIndex: 'size_nm', className: 'dara-num', sorter: byNumber('size_nm'),
      render: (value, row) => (value != null ? fixed(0)(value)
        : <Text type="secondary">{row.size_note === 'below instrument resolution' ? '> resolution limit' : '—'}</Text>) },
  ];
  return <>
    <h2 className="dara-section-label" style={{ fontSize: 'var(--dara-font-14)' }}>Scherrer size per peak</h2>
    <div className="dara-toolbar">
      <Select size="small" allowClear aria-label="Filter by phase" placeholder="All phases" style={{ minWidth: 200 }} value={activePhase}
        onChange={setPhase} options={phases.map(([value, label]) => ({ value, label: <ChemicalFormula formula={label} /> }))} />
      <Text type="secondary" className="dara-num">{`${shown.length}${activePhase ? ` of ${rows.length}` : ''} peak${rows.length === 1 ? '' : 's'}`}</Text>
      <Button size="small" icon={<DownloadOutlined aria-hidden="true" />} href={`${API}/task/${taskId}/observed-peaks.csv?${query}`}>Download CSV</Button>
    </div>
    <div className="dara-fit-table" style={{ marginBottom: 16 }}>
      <Table size="small" rowKey="key" loading={loading} dataSource={shown} columns={columns} tableLayout="fixed"
        scroll={inWorkspace ? { x: 960 } : { x: 960 }}
        pagination={{ pageSize: 50, showSizeChanger: false, hideOnSinglePage: true }} />
    </div>
    <h2 className="dara-section-label" style={{ fontSize: 'var(--dara-font-14)' }}><Tooltip title={WH_HELP}><span>Williamson–Hall per phase</span></Tooltip></h2>
    <WilliamsonHall taskId={taskId} query={query} onResponse={onResponse} active={active} reload={reload} identification={identification} inWorkspace={inWorkspace} />
    <Text className="dara-footnote">{QUIET_NOTE} {correctionNote(body.instrument)}</Text>
  </>;
}

// A fitted but unreliable W–H line shows no number; the reason and the number stay in the tooltip (and the API).
const gated = (row, detail, text) => (row.reliable === false && row.intercept != null
  ? <Tooltip title={`${row.note}. ${detail}`}><Text type="secondary">Not reliable</Text></Tooltip> : text);

/** Williamson–Hall fit per phase (GET /task/{id}/williamson-hall) beside the Rietveld size and strain. */
function WilliamsonHall({ taskId, query, onResponse, active, reload, identification = false, inWorkspace = false }) {
  const labelOf = React.useContext(PhaseLabels);
  const [body, error, loading] = useSizeRequest(`/task/${taskId}/williamson-hall?${query}`, active, onResponse, reload);

  if (error) return <Alert type="error" showIcon message="Failed to load size/strain estimates." description={error} />;
  if (!body) return <div className="dara-loading-box" style={{ minHeight: 160 }}><Spin tip="Fitting the peaks of the measured pattern" /></div>;

  const phases = (body.phases || []).map(entry => ({ ...entry, key: entry.phase }));
  if (!phases.length) return <Alert type="info" showIcon message="No observed peaks assigned to fitted phases." />;
  const columns = [
    { title: 'Phase', key: 'phase', render: (_, row) => <>
      <ChemicalFormula formula={phaseText(row, labelOf)} />
      {row.note ? <div className="dara-cell-note">{row.note}</div> : null}
    </> },
    { title: <Tooltip title="D = K·λ / intercept"><span>W–H size (nm)</span></Tooltip>, key: 'size', className: 'dara-num',
      render: (_, row) => gated(row, `W–H size ${withEsd(row.size_nm, row.size_esd_nm, 0)} nm`, withEsd(row.size_nm, row.size_esd_nm, 0)) },
    { title: <Tooltip title="ε = slope of β·cos θ vs 4·sin θ (FWHM-based; differs from the Rietveld microstrain)"><span>W–H strain (%)</span></Tooltip>,
      key: 'strain', className: 'dara-num',
      render: (_, row) => gated(row, `W–H strain ${withEsd(row.strain_percent, row.strain_esd_percent, 3)} %`, withEsd(row.strain_percent, row.strain_esd_percent, 3)) },
    { title: 'R²', dataIndex: 'r_squared', className: 'dara-num', render: fixed(3) },
    { title: <Tooltip title="Assigned peaks with FWHM > instrument FWHM"><span>Peaks used</span></Tooltip>, key: 'used', className: 'dara-num',
      render: (_, row) => `${row.peaks_used}${row.unresolved ? ` (${row.unresolved} left out)` : ''}` },
    // An identification has no Rietveld fit to compare with.
    ...(identification ? [] : [
      { title: <Tooltip title="Crystallite size of the Rietveld fit"><span>Rietveld size (nm)</span></Tooltip>, key: 'rsize', className: 'dara-num',
        render: (_, row) => withEsd(row.rietveld?.size_nm, row.rietveld?.size_esd_nm, 0) },
      { title: <Tooltip title="Microstrain of the Rietveld fit"><span>Rietveld strain (%)</span></Tooltip>, key: 'rstrain', className: 'dara-num',
        render: (_, row) => withEsd(row.rietveld?.strain_percent, row.rietveld?.strain_esd_percent, 3) },
    ]),
  ];
  const exportCsv = () => {
    const header = [
      'phase', 'wh_size_nm', 'wh_size_esd_nm', 'wh_strain_percent', 'wh_strain_esd_percent',
      'r_squared', 'peaks_used', 'unresolved', 'reliable', 'note',
      ...(identification ? [] : ['rietveld_size_nm', 'rietveld_size_esd_nm', 'rietveld_strain_percent', 'rietveld_strain_esd_percent']),
    ];
    const lines = [header.map(csvCell).join(',')];
    phases.forEach(row => {
      const cells = [
        phaseText(row, labelOf), row.size_nm, row.size_esd_nm, row.strain_percent, row.strain_esd_percent,
        row.r_squared, row.peaks_used, row.unresolved ?? 0, row.reliable, row.note ?? '',
        ...(identification ? [] : [row.rietveld?.size_nm, row.rietveld?.size_esd_nm, row.rietveld?.strain_percent, row.rietveld?.strain_esd_percent]),
      ];
      lines.push(cells.map(csvCell).join(','));
    });
    const pointRows = phases.flatMap(entry => (entry.points || []).map(point => [
      phaseText(entry, labelOf), point.hkl ?? '', point.x, point.y, point.y_err,
    ]));
    if (pointRows.length) {
      lines.push('');
      lines.push(['phase', 'hkl', 'four_sin_theta', 'beta_cos_theta_rad', 'beta_cos_theta_esd_rad'].map(csvCell).join(','));
      pointRows.forEach(cells => lines.push(cells.map(csvCell).join(',')));
    }
    const blob = new Blob([`${lines.join('\r\n')}\r\n`], { type: 'text/csv;charset=utf-8' });
    const url = window.URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `task_${taskId}_williamson_hall.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.URL.revokeObjectURL(url);
  };
  const plotted = phases.filter(entry => entry.points.length);
  return <>
    <div className="dara-toolbar">
      <Button size="small" icon={<DownloadOutlined aria-hidden="true" />} onClick={exportCsv}>Download CSV</Button>
    </div>
    <div className="dara-fit-table" style={{ marginBottom: 12 }}>
      <Table size="small" rowKey="key" loading={loading} dataSource={phases} columns={columns} pagination={false} tableLayout="auto"
        scroll={inWorkspace ? undefined : { x: 'max-content' }} />
    </div>
    <div className="dara-wh-grid">
      {plotted.map(entry => <WilliamsonHallPlot key={entry.phase} entry={entry} />)}
    </div>
  </>;
}

/** β·cos θ against 4·sin θ for one phase, with FWHM error bars and the fitted line. */
function WilliamsonHallPlot({ entry }) {
  const labelOf = React.useContext(PhaseLabels);
  const xs = entry.points.map(point => point.x);
  const top = Math.max(...xs) * 1.05;
  const data = [{ x: xs, y: entry.points.map(point => point.y), text: entry.points.map(point => {
      const tok = hklTokens(point.hkl);
      return tok ? hklPlotText(...tok.items.map(item => (item.overline ? -Number(item.text) : Number(item.text)))) : (hklLabel(point.hkl) ?? '');
    }), type: 'scatter', mode: 'markers',
    error_y: { type: 'data', array: entry.points.map(point => point.y_err), visible: true, thickness: 1, width: 3, color: '#3f6c8f' },
    marker: { size: 7, color: '#3f6c8f' }, hovertemplate: 'hkl %{text}<br>4·sin θ %{x:.3f}<br>β·cos θ %{y:.5f} rad<extra></extra>' }];
  if (entry.intercept != null) {
    data.push({ x: [0, top], y: [entry.intercept, entry.intercept + entry.slope * top], type: 'scatter', mode: 'lines',
      // An unreliable line is drawn quiet: grey and dashed.
      line: entry.reliable ? { color: '#b5482a', width: 1.5 } : { color: '#8c8c8c', width: 1, dash: 'dash' }, hoverinfo: 'skip' });
  }
  // The title is drawn by the page (ChemicalFormula with the space group, as in the table), not by Plotly.
  const layout = { height: 250, margin: { l: 64, r: 12, t: 8, b: 44 }, showlegend: false,
    xaxis: { title: { text: '4·sin θ' }, rangemode: 'tozero', zeroline: false },
    yaxis: { title: { text: 'β·cos θ (rad)', standoff: 8 }, automargin: true, rangemode: 'tozero', zeroline: false } };
  return <figure style={{ margin: 0 }}>
    <figcaption className="dara-wh-title"><ChemicalFormula formula={phaseText(entry, labelOf)} /></figcaption>
    <Plot data={data} layout={layout} config={{ displayModeBar: false, displaylogo: false, responsive: true }} useResizeHandler style={{ width: '100%', height: 250 }} />
  </figure>;
}

/** Reflections of the displayed fit (hkl, 2θ, d, intensity, FWHM) from GET /task/{id}/peaks, filterable by phase, with the CSV from /peaks.csv. */
function CalculatedReflections({ taskId, sel, active, widths = true, onFocusTwoTheta = null, header = null, inWorkspace = false, onBarHeight = null }) {
  const labelOf = React.useContext(PhaseLabels);
  const [body, setBody] = React.useState(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState('');
  const [phase, setPhase] = React.useState(undefined);
  const query = `sel=${encodeURIComponent(sel)}`;

  React.useEffect(() => {
    setPhase(undefined);
    setError('');
    if (!active) return undefined;
    let current = true;
    setLoading(true);
    requestJson(`/task/${taskId}/peaks?${query}`)
      .then(data => { if (current) { setBody(data); setLoading(false); } })
      .catch(failure => { if (current) { setLoading(false); setError(failure.missing ? NOT_AVAILABLE : failureText(failure)); } });
    return () => { current = false; };
  }, [taskId, query, active]);

  if (error) return <>{header ? <StickyBar active onHeight={onBarHeight}>{header}</StickyBar> : null}<Alert type="error" showIcon message="Failed to load peak list." description={error} /></>;
  // Keeps a clean loading area while fetching reflections.
  if (!body) return <>{header ? <StickyBar active onHeight={onBarHeight}>{header}</StickyBar> : null}<div className="dara-loading-box" style={inWorkspace ? undefined : { minHeight: 240 }}><Spin /></div></>;

  const rows = (body.rows || []).map((row, index) => ({ ...row, key: index }));
  const phases = [...new Map(rows.map(row => [row.phase, phaseText(row, labelOf)])).entries()];
  const shown = phase ? rows.filter(row => row.phase === phase) : rows;
  const columns = [
    { title: 'Phase', key: 'phase', sorter: (a, b) => String(phaseText(a, labelOf)).localeCompare(String(phaseText(b, labelOf))),
      render: (_, row) => <ChemicalFormula formula={phaseText(row, labelOf)} /> },
    { title: <Tooltip title="Database-setting hkl (refined subgroup indices in brackets)"><span>hkl</span></Tooltip>, key: 'hkl',
      render: (_, row) => <span style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{row.hkl_database_setting
        ? <><HklIndex value={row.hkl_database_setting} /> <Text type="secondary"><HklIndex value={[row.h, row.k, row.l]} brackets /></Text></> : <HklIndex value={[row.h, row.k, row.l]} />}</span> },
    { title: '2θ (°)', dataIndex: 'two_theta_deg', className: 'dara-num', sorter: byNumber('two_theta_deg'), render: twoThetaCell(onFocusTwoTheta) },
    { title: <Tooltip title={body.wavelength ? `Wavelength: ${body.wavelength}` : null}><span>d (Å)</span></Tooltip>, dataIndex: 'd_angstrom', className: 'dara-num', sorter: byNumber('d_angstrom'), render: fixed(4) },
    { title: 'Intensity', dataIndex: 'intensity', className: 'dara-num', sorter: byNumber('intensity'), render: fixed(1) },
    { title: <Tooltip title="Relative to the strongest reflection of the same phase"><span>Rel. in phase (%)</span></Tooltip>, dataIndex: 'intensity_rel_phase_percent', className: 'dara-num', sorter: byNumber('intensity_rel_phase_percent'), render: fixed(1) },
    { title: <Tooltip title="Relative to the strongest reflection of all phases"><span>Rel. overall (%)</span></Tooltip>, dataIndex: 'intensity_rel_all_percent', className: 'dara-num', sorter: byNumber('intensity_rel_all_percent'), render: fixed(1) },
    { title: <Tooltip title="Calculated Kα1 FWHM"><span>FWHM (°)</span></Tooltip>, dataIndex: 'fwhm_deg', className: 'dara-num', sorter: byNumber('fwhm_deg'),
      render: fixed(3) },
    ...(widths && anyValue(rows, 'fwhm_note') ? [noteColumn('fwhm_note')] : []),
  ].filter(column => widths || column.dataIndex !== 'fwhm_deg'); // reference sticks have no width
  const filterToolbar = <div className="dara-toolbar" style={header ? { marginBottom: 0 } : undefined}>
    <Select size="small" allowClear aria-label="Filter by phase" placeholder="All phases" style={{ minWidth: 240 }} value={phase} onChange={setPhase}
      options={phases.map(([value, label]) => ({ value, label: <ChemicalFormula formula={label} /> }))} />
    <Text type="secondary" className="dara-num">{`${shown.length} reflection${shown.length === 1 ? '' : 's'}`}</Text>
    <Button size="small" icon={<DownloadOutlined aria-hidden="true" />} href={`${API}/task/${taskId}/peaks.csv?${query}`}>Download CSV</Button>
  </div>;
  return <>
    <StickyBar active={Boolean(header)} onHeight={onBarHeight}>{header}{filterToolbar}</StickyBar>
    <div className="dara-fit-table">
      <Table size="small" rowKey="key" loading={loading} dataSource={shown} columns={columns} tableLayout="fixed"
        scroll={inWorkspace ? { x: 960 } : { x: 960 }}
        pagination={{ pageSize: 50, showSizeChanger: false, hideOnSinglePage: true }} />
    </div>
  </>;
}
