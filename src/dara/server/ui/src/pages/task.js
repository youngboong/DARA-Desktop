import React from 'react';
import styled from 'styled-components';
import Layout from '../components/Layout';
import { Alert, Badge, Button, Checkbox, Descriptions, Divider, Dropdown, Input, InputNumber, List, message, Modal, Popover, Radio, Select, Space, Spin, Switch, Table, Tabs, Tag, Tooltip, Typography } from 'antd';
import { AimOutlined, ArrowDownOutlined, ArrowUpOutlined, CloseOutlined, CopyOutlined, DeleteOutlined, DownOutlined, DownloadOutlined, EditOutlined, EllipsisOutlined, InfoCircleOutlined, LeftOutlined, LineChartOutlined, RightOutlined, SaveOutlined, SearchOutlined, SlidersOutlined } from '@ant-design/icons';
import Loadable from 'react-loadable'
import parse from 'html-react-parser';
import { gofTone, peakCountTone, toneColor } from '../components/statusTone.mjs';
import { buildRefinementView, countedUnexplained, exclusionViewRange, isTraceSelected, keepUnexplained, legendKey, withTreatedObserved } from '../components/refinementPlotState.mjs';
import { topResidualPeaks, viewChangeFromRelayout } from '../components/plotNavigation.mjs';
import { NAVIGATION_CONFIG, NAVIGATION_DRAGMODE } from '../components/usePlotView';
import { formatParameterWithEsd, latticeParameterRows, latticeStateNote } from '../components/latticeParameters.mjs';
import { crystalliteSizeCell, microstrainCell } from '../components/crystalliteSize.mjs';
import { amountTag } from '../components/statusTags.mjs';
import { knownPhaseNotes, mpFallbackNotes, phaseSetUrl } from '../components/knownPhases.mjs';
import StatusTag from '../components/StatusTag';
import { PhaseSelectionButton, RefinementControlsDialog, ReviewPanel, TaskFailurePanel, downloadReport, useTaskReview } from '../components/ResultWorkflows';
import { TaskProgress } from '../components/PracticalControls';
import ChemicalFormula, { SpaceGroupSymbol } from '../components/ChemicalFormula';
import FigureExportDialog, { useFigureStyle } from '../components/FigureExportDialog';
import { withFigureParams } from '../components/figureExport.mjs';
import FitCautions from '../components/FitCautionsPanel';
import { cautionDisplay, cautionRemedies, cautionSortValue, cautionTagColor, cautionTooltip, countCautions } from '../components/fitCautions.mjs';
import { listContext, positionText, resultsHref, seriesOf, taskHref } from '../components/sampleNav.mjs';
import { SMOOTH_WINDOWS, figureHref, levelRank, missingCell, patternFiles, patternHref, treatedObservedName, treatmentQuery, unexplainedSummary, unexplainedTooltipLines, reasonsText } from '../components/confidence.mjs';
import { agreementText, isIdentification, peakStatusText, phasesFoundText, refinedTasks, rirText, scherrerByPhase, sizeText } from '../components/identification.mjs';
import { latticePercent, sourceInfo } from '../components/quickRanking.mjs';
import { ConfidenceBanner, DisplacementTag, DownloadMenu, OverallTag, ScreeningTags, StateTag, VerdictTag } from '../components/ConfidenceViews';
import VersionsPanel, { useVersions } from '../components/VersionsPanel';
import QuickRefineProgress, { API, NOT_AVAILABLE, postJson, requestJson, useQuickRefine } from '../components/QuickRefineProgress';
import PeakCandidatesDrawer, { DRAWER_WIDTH } from '../components/PeakCandidatesDrawer';
import FitCompare from '../components/FitCompare';
import StructureRefineDrawer, { StructureResults } from '../components/StructureRefineDrawer';
import { structurePhases } from '../components/structureModel.mjs';
import PeakListTab from '../components/PeakListTab';
import RirSemiQuant from '../components/RirSemiQuant';
import LeBailDialog from '../components/LeBailDialog';
import useAdvancedTools from '../components/useAdvancedTools';
import useTaskAnnotations from '../components/useTaskAnnotations';
import { cleanAnnotationText, newAnnotationId, plotAnnotations, removeAnnotation, upsertAnnotation } from '../components/plotAnnotations.mjs';
import InternalStandardCard from '../components/InternalStandardCard';
import BackgroundEditor, { BackgroundCurvePanel } from '../components/BackgroundEditor';
import { addAnchor, anchorError, anchorLabel, curveWarnings, fitSeries, pchip, removeAnchor, seedAnchors, traceNumbers } from '../components/backgroundAnchors.mjs';
import useKeyboardShortcuts, { FIT_MODAL_CLASS, HELP_MODAL_CLASS } from '../components/useKeyboardShortcuts';
import { MOUSE_HELP, SHORTCUT_HELP, sampleStep } from '../components/keyboardShortcuts.mjs';
import {
  collectHints, hintsPending, observedPeak, peakFromPlotClick, peakShapes, phaseGroupNames, previewTrace, significantPeaks, updatePeakSelection,
} from '../components/peakSelection.mjs';
import { noFitHints, searchOptionsText } from '../components/resultsList.mjs';
import { colorPhaseTraces, compositionSegments, fillIndex, fillKeys, tidyFormula, trayLine } from '../components/composition.mjs';
import {
  BASELINE_LABEL, QUICK_CHECK_HINT, REFINE_ALL_FIRST, addedLabel, alternativeLink, alternativeOfVerdict, availableComparisonBase, baselineRequest, comparisonBase,
  controlsLabel, deltaBaseText, deltaStrip, deltaText, leBailPhases, displayedCandidateOf, fitFromSearch, phaseSymbolLookup, searchWithFit,
  formulaOfPhase, isQuickCheck, canonicalSelection, knownDisplayFormula, needsBaseline, parseSelection, plotQuery, refineAllRequest, relabelPhaseTraces,
  rememberDisplayFormulas, removeManyRequest,
  referenceVariants, replacementOf, runText, selectOptionGroups, selectionLabel, spacegroupOfPhase, versionGone, versionPhaseOptions, versionReadyText,
  weightSpread, weightText, NEAR_RWP_RATIO, phaseRecordLine, displayFormula, distinctPhaseLabel, formatSelection, formatSpaceGroup, phaseTableTsv, plainSpaceGroup } from '../components/versions.mjs';

const { Text } = Typography;
const HINT_POLL_MS = 3000;
const HINT_POLL_MAX = 60; // 3 min: right after a server start the COD pool took ~2 min

const URL = API;

async function downloadResultArchive(taskId, resultIndex) {
  const query = resultIndex === undefined ? '' : `?idx=${resultIndex}`;
  const response = await fetch(`${URL}/task/${taskId}/download${query}`);
  if (!response.ok) {
    let detail = `Download failed (HTTP ${response.status})`;
    try {
      const body = await response.json();
      detail = body.detail || detail;
    } catch (_) {
      // Keep the HTTP status when the server did not return JSON.
    }
    throw new Error(detail);
  }

  const blob = await response.blob();
  const disposition = response.headers.get('Content-Disposition') || '';
  const filenameMatch = disposition.match(/filename="?([^";]+)"?/i);
  const filename = filenameMatch?.[1] || `dara_task_${taskId}.zip`;
  const objectUrl = window.URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.URL.revokeObjectURL(objectUrl);
}

function DownloadButton({ taskId, resultIndex, children, ...buttonProps }) {
  const [loading, setLoading] = React.useState(false);
  const download = async () => {
    setLoading(true);
    try {
      await downloadResultArchive(taskId, resultIndex);
      message.success('Result ZIP downloaded.');
    } catch (error) {
      message.error(error.message || 'Could not download the result.');
    } finally {
      setLoading(false);
    }
  };
  return <Button {...buttonProps} loading={loading} onClick={download}>{children}</Button>;
}

const Container = styled.div`
& code {
  background-color: rgba(0, 0, 0, 0.1);
  border-radius: var(--dara-radius);
  padding: .2em .4em;
  font-size: 85%;
  text-align: center;
}

.no-highlight {
  color: var(--dara-text-secondary);
  background-color: rgba(0, 0, 0, 0.03);
}

.highlight {
  color: black;
}

.representative-phase {
  font-weight: bold;
  color: black;
  font-size: 1em;
  border-radius: var(--dara-radius);
  border: 1px solid var(--dara-text-secondary);
  padding: .2em .4em;
}

.phase-identity {
  display: inline-flex;
  flex-direction: column;
  line-height: 1.35;
}

.phase-identity-primary {
  color: var(--dara-text);
  font-weight: 600;
}

.phase-identity-secondary {
  color: var(--dara-text-secondary);
  font-size: 0.86em;
  font-weight: normal;
}

.phases-container {
  line-height: 2;
}

.error-code {
  background-color: var(--dara-surface-sunken);
  padding: 10px;
  border-radius: var(--dara-radius);
  border: 1px solid var(--dara-border-strong);
  color: var(--dara-text);
  overflow-x: scroll;
}
`

const SpinContainer = styled.div`
  display: flex;
  justify-content: center;
  align-items: center;
  height: 100%;
  width: 100%;
`

const TitleContriner = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
`

const ResultTitleContainer = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
`



const Plotly = Loadable({
  loader: () => import('../components/RefinementPlotly'),
  loading: ({ timedOut }) =>
    timedOut ? (
      <blockquote>Error: Loading Plotly timed out.</blockquote>
    ) : (
      <Spin />
    ),
  timeout: 10000,
})

const plotRequests = new Map();

function plotUrl(taskId, plotId) {
  return `${URL}/task/${taskId}/plot${plotQuery(plotId === null ? 'best' : plotId)}`;
}

function loadPlot(taskId, plotId) {
  const requestUrl = plotUrl(taskId, plotId);
  if (!plotRequests.has(requestUrl)) {
    const request = fetch(requestUrl)
      .then(response => {
        if (!response.ok) throw new Error(`Could not load plot (HTTP ${response.status}).`);
        return response.json();
      })
      // Older servers returned a JSON string. Keep compatibility while the
      // direct JSON response rolls out.
      .then(response => typeof response === 'string' ? JSON.parse(response) : response)
      .catch(error => {
        plotRequests.delete(requestUrl);
        throw error;
      });
    // Bound retained plot data when an operator reviews many tasks in one tab.
    if (plotRequests.size >= 24) plotRequests.delete(plotRequests.keys().next().value);
    plotRequests.set(requestUrl, request);
  }
  return plotRequests.get(requestUrl);
}

function preloadPlot(taskId, plotId) {
  Plotly.preload();
  if (taskId !== undefined && plotId !== undefined) loadPlot(taskId, plotId).catch(() => {});
}


/** A plot-toolbar switch with its label: the label is clickable and sits tight to its switch. */
function PlotSwitch({ label, ariaLabel = label, help, checked, onChange }) {
  return <label className="dara-toolbar-item">
    <Tooltip title={help}><span>{label}</span></Tooltip>
    <Switch size="small" aria-label={ariaLabel} checked={checked} onChange={onChange} />
  </label>;
}

const ANNOTATING_HINT = 'Click pattern to add label · drag to move · click label to edit/delete';
const SCALE_OPTIONS = [
  { value: 'linear', label: 'Linear' },
  { value: 'sqrt', label: '√I' },
  { value: 'log', label: 'Log' },
];

function formatSignedResidual(value) {
  const abs = Math.abs(value);
  const sign = value >= 0 ? '+' : '−';
  const mag = abs >= 10 ? Math.round(abs).toLocaleString('en-US') : abs.toFixed(2);
  return `${sign}${mag}`;
}

/** Inline text field of a plot label at (px, py) of the plot: Enter or leaving the field saves, Esc cancels. */
function AnnotationEditor({ editor, onCommit, onCancel, onDelete }) {
  const [text, setText] = React.useState(editor.text);
  const done = React.useRef(false);
  const finish = action => { if (!done.current) { done.current = true; action(); } };
  return <div className="dara-annotation-editor" style={{ left: editor.px, top: editor.py - 4 }}>
    <Input size="small" autoFocus value={text} maxLength={120} placeholder="Label text" aria-label="Annotation text" style={{ width: 220 }}
      onChange={event => setText(event.target.value)}
      onKeyDown={event => {
        if (event.key === 'Enter') { event.preventDefault(); finish(() => onCommit(text)); }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(onCancel); }
      }}
      onBlur={() => finish(() => onCommit(text))} />
    {onDelete ? <Tooltip title="Delete this label"><Button size="small" danger icon={<DeleteOutlined />} aria-label="Delete label"
      onMouseDown={event => event.preventDefault()} onClick={() => finish(onDelete)} /></Tooltip> : null}
  </div>;
}

const RefinementPlot = React.forwardRef(function RefinementPlot({
  task_id, plot_id, excludedRanges = [], peaks = [], onPeakClick, previewSticks = null, onGroups, title = null, phaseColor = null, phaseLegend = null,
  // 2θ of the unexplained peaks the page counts (countedUnexplained); null draws the server's markers as they are.
  unexplained = null,
  // Background curve editing: {anchors, selected, onChange, onAdd, onRemove, onSelect, blocked(x)} or null.
  anchorEdit = null,
  // Leaves the Phases / Peaks / Structure tab bar in view under the workspace plot, down to a 768 px screen.
  height = 'clamp(320px, min(58vh, calc(100vh - 380px)), 1000px)', compact = false,
  // Display treatment of the observed trace ({kalpha2, smooth}) and its setter; null hides the control.
  display = null, onDisplayChange = null,
  // Told whether label editing is on, when the caller shows the hint (and pauses its own peak-click hint).
  onAnnotatingChange = null,
  // An identification draws reference sticks: no phase profiles, Bragg rows or fit diagnostics to switch.
  identification = false,
}, ref) {
  const [plot, setPlot] = React.useState(undefined);
  const [error, setError] = React.useState('');
  const [scale, setScale] = React.useState('linear');
  const [showDiagnostics, setShowDiagnostics] = React.useState(true);
  const [showPhaseProfiles, setShowPhaseProfiles] = React.useState(false);
  const [showReflections, setShowReflections] = React.useState(true);
  const [hklLabels, setHklLabels] = React.useState(false);
  const [dAxis, setDAxis] = React.useState(false);
  const [resetKey, setResetKey] = React.useState(0);
  const [residualIndex, setResidualIndex] = React.useState(-1);
  const [selection, setSelection] = React.useState({});
  const [yRange, setYRange] = React.useState(null);
  const [xRange, setXRange] = React.useState(null);
  const [fitY, setFitY] = React.useState(true);
  // The analyst's text labels: one list per task, drawn on every fit and version of it.
  const [annotations, saveAnnotations] = useTaskAnnotations(task_id);
  const [showAnnotations, setShowAnnotations] = React.useState(true);
  const [annotating, setAnnotating] = React.useState(false);
  const [labelEditor, setLabelEditor] = React.useState(null); // {id | null, x, intensity, px, py, text}
  const lastLegendKey = React.useRef(null);
  const sameLegendClicked = React.useRef(false);
  // Cursor readout written straight to the DOM, so hovering never re-renders the plot.
  const readoutRef = React.useRef(null);
  // Width of the plot: below COMPACT_LEGEND_WIDTH the legend column is made narrower.
  const [plotWidth, setPlotWidth] = React.useState(null);
  const [plotHeight, setPlotHeight] = React.useState(null); // room for the hkl labels above the peaks
  const containerRef = React.useRef(null);
  React.useEffect(() => {
    const element = containerRef.current;
    if (!element) return undefined;
    // Layout width, not getBoundingClientRect: the workspace modal opens with a zoom transform,
    // and a width read mid-animation put the legend under a squeezed plot.
    const measure = () => { setPlotWidth(element.offsetWidth || null); setPlotHeight(element.offsetHeight || null); };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [plot]);
  const resetView = () => { setXRange(null); setYRange(null); setResidualIndex(-1); setResetKey(value => value + 1); };
  // Keyboard shortcuts act through this handle; it always reads the latest state.
  const latest = React.useRef({});
  latest.current = { plot, xRange };
  React.useImperativeHandle(ref, () => ({
    reset: () => { setXRange(null); setYRange(null); setResidualIndex(-1); setResetKey(value => value + 1); },
    toggleFitY: () => { setFitY(value => !value); setYRange(null); },
    zoomTo: (lo, hi) => {
      const a = Number(lo);
      const b = Number(hi);
      if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) return;
      setXRange([Math.min(a, b), Math.max(a, b)]);
      setYRange(null);
    },
    togglePhase: name => {
      const current = latest.current.plot;
      const index = (current?.data || []).findIndex(trace => trace.legendgroup === name && trace.meta === 'phase-profile');
      if (index < 0) return;
      const trace = current.data[index];
      const key = legendKey(trace, index);
      setSelection(previous => ({ ...previous, [key]: !isTraceSelected(trace, index, previous) }));
      setYRange(null);
    },
    // Only a real zoom: the unzoomed range would exclude the whole pattern.
    getViewRange: () => exclusionViewRange(latest.current.xRange, latest.current.plot?.layout?.xaxis?.range),
    // Current 2θ zoom window for figure cropping, or null when viewing the full pattern.
    getZoomRange: () => {
      const current = latest.current.xRange;
      if (!Array.isArray(current) || current.length !== 2) return null;
      const [a, b] = [Math.min(Number(current[0]), Number(current[1])), Math.max(Number(current[0]), Number(current[1]))];
      if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return null;
      const full = latest.current.plot?.layout?.xaxis?.range;
      if (Array.isArray(full) && full.length === 2) {
        const span = Math.abs(Number(full[1]) - Number(full[0]));
        if (Number.isFinite(span) && span > 0 && b - a >= span * 0.999) return null;
      }
      return [a, b];
    },
  }), []);
  React.useEffect(() => {
    setPlot(undefined);
    setError('');
    setSelection({});
    setYRange(null);
    setResidualIndex(-1);
    // The 2θ zoom stays when another fit of the same pattern is shown (as in HighScore / Profex),
    // unless the new fit does not cover it (another analysis range).
    if (onGroups) onGroups([]);
    if (task_id === undefined || plot_id === undefined) return;
    let active = true;
    loadPlot(task_id, plot_id)
      .then(response => {
        if (!active) return;
        // x can also arrive packed (Plotly's typed-array JSON): then the view clamps the kept range.
        const xs = (response?.data || []).find(trace => !trace.meta && trace.name === 'Observed')?.x;
        const observed = Array.isArray(xs) ? xs.filter(Number.isFinite) : [];
        const covered = range => !observed.length
          || (Math.min(...range) >= observed.reduce((a, b) => Math.min(a, b)) && Math.max(...range) <= observed.reduce((a, b) => Math.max(a, b)));
        setXRange(range => (Array.isArray(range) && covered(range) ? range : null));
        setPlot(response);
        if (onGroups) onGroups(phaseGroupNames(response));
      })
      .catch(error => { if (active) setError(error.message); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task_id, plot_id]);
  // Kα2 stripping / smoothing of the observed trace only (display): the fit, residual and tables stay on the measured data.
  const kalpha2Offered = Boolean(plot?.layout?.meta?.kalpha2);
  const shownDisplay = display ? { kalpha2: display.kalpha2 && kalpha2Offered, smooth: display.smooth } : null;
  const treatment = compact ? '' : treatmentQuery(shownDisplay);
  const [treated, setTreated] = React.useState(null); // {query, intensity} or {query, error}
  React.useEffect(() => {
    if (!treatment || task_id === undefined || plot_id === undefined) return undefined;
    let active = true;
    const sel = encodeURIComponent(plot_id === null ? 'best' : String(plot_id));
    requestJson(`/task/${task_id}/pattern-treated?sel=${sel}&${treatment}`)
      .then(body => { if (active) setTreated({ query: treatment, intensity: body.intensity }); })
      .catch(failure => { if (active) setTreated({ query: treatment, error: failure.message || 'Request failed' }); });
    return () => { active = false; };
  }, [task_id, plot_id, treatment]);
  const shownTreated = treatment && treated?.query === treatment && !treated.error ? treated : null;
  // react-plotly redraws (a full Plotly.react, 100-500 ms) whenever data, layout or config is a
  // new object, so they are rebuilt only when what they show changes, not on every page render.
  // Legend formulas from the CIFs (NH4H2PO4, not the file stem's PH6NO4); trace order is unchanged.
  const legendLabeled = plot ? keepUnexplained((phaseLegend || (d => d))(colorPhaseTraces(relabelPhaseTraces(plot.data), phaseColor)), unexplained) : null;
  const labeled = legendLabeled && shownTreated ? withTreatedObserved(legendLabeled, shownTreated, treatedObservedName(shownDisplay)) : legendLabeled;
  // The label and colour functions only rename and recolour phase traces: this key describes their
  // output. It reads the colours from phaseColor, because Plotly normalizes the colours of drawn traces in place.
  const labelKey = (labeled || []).map((trace, index) => [trace?.name, phaseColor && ['phase-profile', 'reflection'].includes(plot.data[index]?.meta)
    ? phaseColor(plot.data[index].legendgroup) : ''].join('\u0000')).join('\u0001') + (unexplained ? `\u0002${unexplained.join(',')}` : '');
  const view = React.useMemo(() => (plot ? buildRefinementView({ ...plot, data: labeled }, {
    selection, showDiagnostics, showPhaseProfiles, showReflections, scale, yRange, xRange, fitY, plotWidth, title, hklLabels, dAxis, plotHeight: hklLabels ? plotHeight : null,
  }) : null),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [plot, labelKey, shownTreated, selection, showDiagnostics, showPhaseProfiles, showReflections, scale, yRange, xRange, fitY, plotWidth, title, hklLabels, dAxis, hklLabels && plotHeight]);
  // The edited curve and its anchors are two extra traces; without editing the key is constant, so
  // the plot is not redrawn. During a drag RefinementPlotly restyles them directly.
  const editing = Boolean(anchorEdit);
  const grid = React.useMemo(() => (editing && plot ? fitSeries(plot)?.x || null : null), [editing, plot]);
  const anchorKey = editing ? JSON.stringify([anchorEdit.anchors, anchorEdit.selected]) : '';
  const data = React.useMemo(() => {
    let traces = view && previewSticks?.length
      ? [...view.data, previewTrace(previewSticks, scale === 'sqrt' ? Math.sqrt(Math.max(observedPeak(plot) * 0.8, 0)) : observedPeak(plot) * 0.8, { floor: scale === 'log' ? 1 : 0 })]
      : view?.data;
    if (traces && editing && grid) {
      const { anchors, selected } = anchorEdit;
      traces = [...traces,
        { x: grid, y: pchip(anchors, grid), type: 'scatter', mode: 'lines', name: 'Edited background', meta: 'bg-curve',
          // Not in plot.data, so the legend click handlers could not toggle it.
          line: { color: '#1677ff', width: 2 }, hoverinfo: 'skip', showlegend: false },
        { x: anchors.map(point => point[0]), y: anchors.map(point => point[1]), type: 'scatter', mode: 'markers', name: 'Anchors',
          meta: 'bg-anchors', cliponaxis: false, showlegend: false,
          marker: { size: 7, color: anchors.map((_, index) => (index === selected ? '#1677ff' : 'rgba(255,255,255,0)')), line: { color: '#1677ff', width: 1.5 } },
          hovertemplate: '2θ %{x:.3f}°<br>%{y:.1f}<extra>Anchor</extra>' }];
    }
    return traces;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, previewSticks, plot, scale, grid, anchorKey]);
  const anchorEditing = React.useMemo(() => (editing && grid ? {
    ...anchorEdit, curveOf: (anchors, xs) => pchip(anchors, xs || grid),
  } : null),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [editing, grid, anchorKey, anchorEdit?.onChange]);
  const excludedKey = JSON.stringify(excludedRanges);
  const residualPeaks = React.useMemo(() => {
    if (identification || !plot?.data?.length) return [];
    const diffTrace = plot.data.find(trace => trace?.meta === 'difference');
    if (diffTrace) return topResidualPeaks(diffTrace.x, diffTrace.y, { excludedRanges });
    const obs = plot.data.find(trace => !trace?.meta && trace?.name === 'Observed');
    const calc = plot.data.find(trace => !trace?.meta && trace?.name === 'Calculated');
    if (!obs || !calc) return [];
    const xs = traceNumbers(obs.x);
    const yObs = traceNumbers(obs.y);
    const yCalc = traceNumbers(calc.y);
    const n = Math.min(xs.length, yObs.length, yCalc.length);
    if (!n) return [];
    const diff = new Array(n);
    for (let i = 0; i < n; i += 1) diff[i] = yObs[i] - yCalc[i];
    return topResidualPeaks(xs, diff, { excludedRanges });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plot, identification, excludedKey]);
  React.useEffect(() => { setResidualIndex(-1); }, [excludedKey]);
  const jumpResidual = () => {
    if (!residualPeaks.length) return;
    const next = residualIndex >= 0 ? (residualIndex + 1) % residualPeaks.length : 0;
    const peak = residualPeaks[next];
    setResidualIndex(next);
    setXRange([peak.twoTheta - 2, peak.twoTheta + 2]);
    setYRange(null);
  };
  const peaksKey = JSON.stringify(peaks);
  const labelsShown = (showAnnotations || annotating) && annotations.length > 0;
  const layout = React.useMemo(() => (view ? { ...view.layout, autosize: true,
    annotations: [...(view.layout.annotations || []), ...(labelsShown ? plotAnnotations(annotations, { scale }) : [])],
    shapes: [...(view.layout.shapes || []), ...excludedRanges.flatMap(([x0, x1]) => [
      { type: 'rect', xref: 'x', yref: 'y domain', x0, x1, y0: 0, y1: 1, fillcolor: 'rgba(130,130,130,0.15)', line: { width: 0 }, layer: 'below' },
      { type: 'rect', xref: 'x2', yref: 'y2 domain', x0, x1, y0: 0, y1: 1, fillcolor: 'rgba(130,130,130,0.15)', line: { width: 0 }, layer: 'below' },
    ]), ...peakShapes(peaks)],
    dragmode: NAVIGATION_DRAGMODE,
    uirevision: `${task_id}-${plot_id}-${resetKey}` } : null),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [view, excludedKey, peaksKey, task_id, plot_id, resetKey, annotations, labelsShown, scale]);
  // Label editing (RefinementPlotly attachAnnotating): the labels follow the view's own annotations.
  const annotationOffset = view?.layout?.annotations?.length || 0;
  const annotate = annotating && !compact && !anchorEdit ? {
    offset: annotationOffset, ids: annotations.map(item => item.id),
    onAdd: (x, intensity, px, py) => setLabelEditor({ id: null, x, intensity, px, py, text: '' }),
    onEdit: (id, px, py) => setLabelEditor({ ...annotations.find(item => item.id === id), px, py }),
    onMove: (id, x, intensity) => {
      const item = annotations.find(entry => entry.id === id);
      if (item) saveAnnotations(upsertAnnotation(annotations, { ...item, two_theta: Number(x.toFixed(4)), intensity: Number(intensity.toFixed(2)) }));
    },
  } : null;
  const annotatingNow = Boolean(annotate);
  React.useEffect(() => { onAnnotatingChange?.(annotatingNow); return () => onAnnotatingChange?.(false); }, [annotatingNow, onAnnotatingChange]);
  const commitLabel = text => {
    const editor = labelEditor;
    setLabelEditor(null);
    const clean = cleanAnnotationText(text);
    if (!editor) return;
    if (editor.id && !clean) { saveAnnotations(removeAnnotation(annotations, editor.id)); return; }
    if (!clean || (editor.id && clean === editor.text)) return;
    const next = upsertAnnotation(annotations, editor.id ? { id: editor.id, two_theta: editor.two_theta, intensity: editor.intensity, text: clean }
      : { id: newAnnotationId(), two_theta: Number(editor.x.toFixed(4)), intensity: Number(Math.max(editor.intensity, 0).toFixed(2)), text: clean });
    if (next) saveAnnotations(next);
    else message.warning('A task holds at most 50 labels.');
  };
  // Ranges are React state: Plotly's own reset/autoscale buttons would only
  // restore the state they were last given, so Reset zoom replaces them.
  // An identification's figure is the phase-identification figure of its Download menu (one export
  // control): no screen-view image buttons here.
  const config = React.useMemo(() => ({ responsive: true, displaylogo: false, ...NAVIGATION_CONFIG,
    ...(identification ? { modeBarButtonsToRemove: [...NAVIGATION_CONFIG.modeBarButtonsToRemove, 'toImage'] } : {}) }), [identification]);
  const figureName = identification ? null : `dara_${task_id}_${String(plot_id ?? 'best').replace(':', '_')}_figure`;
  // Plotly keeps the handlers of its last redraw; these stable ones always call the current render's.
  const handlers = React.useRef({});
  const plotHandlers = React.useMemo(() => Object.fromEntries(['onLegendClick', 'onLegendDoubleClick', 'onDoubleClick', 'onClick', 'onHover', 'onRelayout']
    .map(name => [name, event => handlers.current[name](event)])), []);
  if (error) return <Alert type="error" showIcon message={error} />;
  // The container is measured while loading too, so the first draw already has the final width.
  if (!plot) return <div ref={containerRef} style={{ width: '100%' }}><Spin /></div>;
  const toggleLegend = event => {
    const index = event.curveNumber;
    const trace = plot.data[index];
    const key = legendKey(trace, index);
    sameLegendClicked.current = lastLegendKey.current === key;
    lastLegendKey.current = key;
    setSelection(previous => ({ ...previous,
      [legendKey(trace, index)]: !isTraceSelected(trace, index, previous) }));
    setYRange(null);
    return false;
  };
  const isolateLegend = event => {
    // Plotly can count quick clicks on different legend items as a double
    // click. Only isolate when both clicks really targeted the same item.
    if (!sameLegendClicked.current) return false;
    const selectedKey = legendKey(plot.data[event.curveNumber], event.curveNumber);
    setSelection(Object.fromEntries(plot.data.map((trace, index) => [legendKey(trace, index),
      trace.legendgroup ? legendKey(trace, index) === selectedKey : isTraceSelected(trace, index, selection)])));
    setYRange(null);
    return false;
  };
  const handleClick = event => {
    if (!onPeakClick || annotate) return;
    const peak = peakFromPlotClick(plot, event);
    if (peak !== null) onPeakClick(peak, Boolean(event.event?.shiftKey));
  };
  const wavelength = Number(plot.layout?.meta?.wavelength_angstrom);
  const showReadout = event => {
    const point = event?.points?.[0];
    const element = readoutRef.current;
    if (!point || !element || !Number.isFinite(Number(point.x))) return;
    const twoTheta = Number(point.x);
    const d = wavelength > 0 ? wavelength / (2 * Math.sin((twoTheta * Math.PI) / 360)) : null;
    const set = (key, text) => { const cell = element.querySelector(`[data-k="${key}"]`); if (cell) cell.textContent = text; };
    element.classList.add('dara-readout-live');
    set('x', twoTheta.toFixed(3));
    set('d', Number.isFinite(d) ? d.toFixed(4) : '–');
    // Names may carry <sub>/<i> (phase labels); everything else in them is shown as text.
    const name = String(point.data?.name || 'I').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/&lt;(\/?)(sub|i)&gt;/g, '<$1$2>');
    const cell = element.querySelector('[data-k="n"]');
    if (cell) cell.innerHTML = name;
    // A stick strip's y is its row, not an intensity; sqrt scale plots signedSqrt(I).
    const rawY = Number(point.y);
    const displayY = scale === 'sqrt' && !['reflection', 'difference', 'diagnostic'].includes(point.data?.meta)
      ? Math.sign(rawY) * rawY * rawY : rawY;
    set('i', point.data?.yaxis !== 'y2' && Number.isFinite(displayY) ? Math.round(displayY).toLocaleString('en-US') : '');
  };
  handlers.current = {
    onLegendClick: toggleLegend,
    onLegendDoubleClick: isolateLegend,
    onDoubleClick: resetView,
    onClick: handleClick,
    onHover: showReadout,
    onRelayout: event => {
      const change = viewChangeFromRelayout(event, { full: view.fullXRange });
      if ('xRange' in change) setXRange(change.xRange);
      // A y box (Auto-Y off) becomes the data window; the bands are drawn below it.
      if ('yRange' in change) setYRange(change.yRange);
    },
  };
  const hasDiagnosticMarkers = Boolean(plot?.data?.some(trace => trace?.meta === 'diagnostic'
    && (Array.isArray(trace.x) ? trace.x.some(Number.isFinite) : Boolean(trace.x?.bdata))));
  const activeResidual = residualPeaks.length
    ? residualPeaks[residualIndex >= 0 && residualIndex < residualPeaks.length ? residualIndex : 0]
    : null;
  const residualButton = activeResidual ? <Tooltip
    title={residualIndex >= 0
      ? `2θ ${activeResidual.twoTheta.toFixed(2)}° (ΔI ${formatSignedResidual(activeResidual.residual)}) · click for next`
      : `Jump to largest residual: 2θ ${activeResidual.twoTheta.toFixed(2)}° (ΔI ${formatSignedResidual(activeResidual.residual)})`}>
    <Button size="small" icon={<AimOutlined />} onClick={jumpResidual}>
      {residualIndex >= 0 ? `Residual ${residualIndex + 1}/${residualPeaks.length}` : 'Max residual'}
    </Button>
  </Tooltip> : null;
  const activeDisplayCount = (dAxis && wavelength > 0 ? 1 : 0)
    + (onDisplayChange && kalpha2Offered && display?.kalpha2 ? 1 : 0)
    + (onDisplayChange && display?.smooth ? 1 : 0);
  const displayMenuContent = <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 200 }}>
    {wavelength > 0 ? <PlotSwitch label="d axis" help="Top d-spacing axis (Å, Kα1)" checked={dAxis} onChange={setDAxis} /> : null}
    {!identification || hasDiagnosticMarkers ? <PlotSwitch label="Markers" ariaLabel="Peak markers" help="Unexplained-peak and diagnostic markers" checked={showDiagnostics} onChange={setShowDiagnostics} /> : null}
    {annotations.length ? <PlotSwitch label="Labels" ariaLabel="Show annotations" help="Show plot annotations" checked={labelsShown}
      onChange={value => { setShowAnnotations(value); if (!value) { setAnnotating(false); setLabelEditor(null); } }} /> : null}
    {onDisplayChange ? <>
      <Divider style={{ margin: '2px 0' }} />
      <Tooltip title={identification ? 'Display only; peak tables use raw data' : 'Display only; fit, residual, and tables use raw data'}>
        <span className="dara-toolbar-caption">Display only</span>
      </Tooltip>
      {kalpha2Offered ? <Tooltip title="Rachinger Kα2 stripping (I(Kα2)/I(Kα1) = 0.5)">
        <Checkbox checked={display.kalpha2} onChange={event => onDisplayChange({ ...display, kalpha2: event.target.checked })}>Strip Kα2</Checkbox>
      </Tooltip> : null}
      <label className="dara-toolbar-item" style={{ justifyContent: 'space-between' }}>
        <Tooltip title="Savitzky–Golay smoothing (order 2, window in points)"><span>Smooth</span></Tooltip>
        <Select size="small" aria-label="Smoothing window" value={display.smooth} onChange={value => onDisplayChange({ ...display, smooth: value })} style={{ width: 72 }}
          options={SMOOTH_WINDOWS.map(points => ({ value: points, label: points ? String(points) : 'Off' }))} />
      </label>
    </> : null}
  </div>;
  const hasDisplayMenu = wavelength > 0 || !identification || hasDiagnosticMarkers || annotations.length > 0 || Boolean(onDisplayChange);
  return <>
    {/* The page preview keeps lightweight Scale + Reset zoom controls; the workspace adds full tools. */}
    {compact ? <div className="dara-toolbar dara-plot-toolbar">
      <div className="dara-toolbar-group" aria-label="Axes">
        <label className="dara-toolbar-item">
          <span>Scale</span>
          <Select size="small" aria-label="Intensity scale" value={scale} onChange={value => { setScale(value); setYRange(null); }} style={{ width: 80 }}
            options={SCALE_OPTIONS} />
        </label>
      </div>
      <div className="dara-toolbar-group">
        {residualButton}
        <Button size="small" onClick={resetView}>Reset zoom</Button>
      </div>
    </div> : <div className="dara-toolbar dara-plot-toolbar">
      {/* Axes | primary overlays | display popover & view */}
      <div className="dara-toolbar-group" aria-label="Axes">
        <label className="dara-toolbar-item">
          <span>Scale</span>
          <Select size="small" value={scale} onChange={value => { setScale(value); setYRange(null); }} style={{ width: 80 }}
            options={SCALE_OPTIONS} />
        </label>
        <PlotSwitch label="Auto-Y" help="Auto-fit Y axis to visible 2θ range (F)" checked={fitY} onChange={value => { setFitY(value); setYRange(null); }} />
      </div>
      <div className="dara-toolbar-group" aria-label="Shown on the plot">
        {identification ? null : <>
          <PlotSwitch label="Profiles" ariaLabel="Phase profiles" help="Phase profiles" checked={showPhaseProfiles} onChange={setShowPhaseProfiles} />
          <PlotSwitch label="Bragg" ariaLabel="Bragg positions" help="Bragg positions" checked={showReflections} onChange={value => { setShowReflections(value); setYRange(null); }} />
        </>}
        <PlotSwitch label="hkl" ariaLabel="hkl labels" help="Miller indices (hkl) of strongest visible reflections" checked={hklLabels} onChange={value => { setHklLabels(value); setYRange(null); }} />
        {anchorEdit ? null : <Tooltip title="Add/edit plot annotations">
          <Button size="small" type={annotating ? 'primary' : 'default'} icon={<EditOutlined />} aria-label="Annotate" aria-pressed={annotating}
            onClick={() => { setAnnotating(value => !value); setLabelEditor(null); setShowAnnotations(true); }} /></Tooltip>}
      </div>
      <div className="dara-toolbar-group">
        {hasDisplayMenu ? <Popover trigger="click" placement="bottomRight" title="Display options" content={displayMenuContent}>
          <Button size="small" aria-haspopup="dialog">
            Display
            {activeDisplayCount ? <span style={{ display: 'inline-block', width: 6, height: 6, borderRadius: '50%', background: 'var(--dara-accent)', marginLeft: 5, verticalAlign: 'middle' }} aria-label={`${activeDisplayCount} active`} /> : null}
            {' '}<DownOutlined />
          </Button>
        </Popover> : null}
        {residualButton}
        <Button size="small" onClick={resetView}>Reset zoom</Button>
        <Tooltip title={`Drag: zoom · Shift/right-drag: pan · Wheel: zoom 2θ · Double-click: reset · Click legend: toggle phase${onPeakClick ? ' · Click peak: search (Shift: multi)' : ''} · ?: shortcuts`}>
          <InfoCircleOutlined aria-label="Plot navigation help" style={{ color: 'var(--dara-text-hint)' }} />
        </Tooltip>
      </div>
    </div>}
    {treatment && treated?.query === treatment && treated.error ? <div style={{ marginBottom: 4 }}><Text type="secondary" style={{ fontSize: 12 }}>
      {`Treated pattern unavailable (${treated.error}); showing raw observed data.`}</Text></div> : null}
    <div ref={readoutRef} className="dara-readout" aria-label="Cursor position">
      <span className="dara-readout-hint" />
      <span className="dara-readout-value">2θ <b data-k="x">–</b>°</span>
      {wavelength > 0 ? <span className="dara-readout-value">d <b data-k="d">–</b> Å</span> : null}
      <span className="dara-readout-value"><span data-k="n">I</span> <b data-k="i">–</b></span>
    </div>
    {annotate && !onAnnotatingChange ? <div className="dara-footnote" style={{ marginBottom: 4 }}>{ANNOTATING_HINT}</div> : null}
    <div ref={containerRef} style={{ width: '100%', position: 'relative' }}>
    <Plotly key={`${task_id}-${plot_id}`} data={data} xBounds={view.fullXRange} layout={layout} config={config} figureName={figureName} anchorEdit={anchorEditing} annotate={annotate}
      {...plotHandlers} useResizeHandler style={{ height, width: '100%' }} />
    {labelEditor && annotate ? <AnnotationEditor key={`${labelEditor.id}-${labelEditor.px}-${labelEditor.py}`} editor={labelEditor} onCommit={commitLabel}
      onCancel={() => setLabelEditor(null)}
      onDelete={labelEditor.id ? () => { setLabelEditor(null); saveAnnotations(removeAnnotation(annotations, labelEditor.id)); } : null} /> : null}
    </div>
  </>;
});

const COMMON_PHASES = {
  'Al2O3:167': { name: 'Corundum', structure: 'Trigonal' },
  'CaCO3:62': { name: 'Aragonite', structure: 'Orthorhombic' },
  'CaCO3:167': { name: 'Calcite', structure: 'Trigonal' },
  'CaF2:225': { name: 'Fluorite', structure: 'Cubic' },
  'Cr2O3:167': { name: 'Eskolaite', structure: 'Trigonal' },
  'Fe2O3:167': { name: 'Hematite', structure: 'Trigonal' },
  'Fe3O4:227': { name: 'Magnetite', structure: 'Cubic' },
  'Fe:225': { name: 'Austenite (γ-Fe)', structure: 'FCC' },
  'Fe:229': { name: 'Ferrite (α-Fe)', structure: 'BCC' },
  'In2O3:206': { name: 'Bixbyite-type', structure: 'Cubic' },
  'Mg(OH)2:164': { name: 'Brucite', structure: 'Trigonal' },
  'TiO2:61': { name: 'Brookite', structure: 'Orthorhombic' },
  'TiO2:136': { name: 'Rutile', structure: 'Tetragonal' },
  'TiO2:141': { name: 'Anatase', structure: 'Tetragonal' },
  'ZnO:186': { name: 'Zincite', structure: 'Hexagonal' },
};

function crystalSystem(spaceGroup) {
  if (!spaceGroup) return undefined;
  if (spaceGroup <= 2) return 'Triclinic';
  if (spaceGroup <= 15) return 'Monoclinic';
  if (spaceGroup <= 74) return 'Orthorhombic';
  if (spaceGroup <= 142) return 'Tetragonal';
  if (spaceGroup <= 167) return 'Trigonal';
  if (spaceGroup <= 194) return 'Hexagonal';
  return 'Cubic';
}

function parsePhaseReference(reference = '') {
  const match = reference.match(/^(.+?)_(\d+)_\(([^)]+)\)(?:-(.*))?$/);
  if (!match) return { formula: reference };
  const [, formula, spaceGroupText, databaseId] = match;
  const spaceGroup = Number(spaceGroupText);
  return {
    formula,
    spaceGroup,
    databaseId,
    crystalSystem: crystalSystem(spaceGroup),
    common: COMMON_PHASES[`${formula}:${spaceGroup}`],
  };
}


/** "COD 9007583" for `cod_9007583`, "MP mp-1235059" for `mp_mp-1235059` or `mp-1235059`. */
function databaseLabel(databaseId) {
  const cod = /^cod_(\d+)$/i.exec(databaseId || '');
  if (cod) return `COD ${cod[1]}`;
  const mp = /^(?:mp_)?(mp-\d+)$/i.exec(databaseId || '');
  if (mp) return `MP ${mp[1].toLowerCase()}`;
  const icsd = /^icsd_(\d+)$/i.exec(databaseId || '');
  if (icsd) return `ICSD ${icsd[1]}`;
  return databaseId;
}

/** External reference URL for a COD or Materials Project phase, or null. */
function databaseUrl(reference) {
  const databaseId = parsePhaseReference(reference).databaseId || '';
  const cod = /^cod_(\d+)$/i.exec(databaseId);
  if (cod) return `https://www.crystallography.net/cod/${cod[1]}.html`;
  const mp = /^(?:mp_)?(mp-\d+)$/i.exec(databaseId);
  if (mp) return `https://next-gen.materialsproject.org/materials/${mp[1].toLowerCase()}`;
  return null;
}

function PhaseIdentity({ reference, formulaHtml, metadata, compact = false, showDatabaseId = false }) {
  const parsedPhase = parsePhaseReference(reference);
  // A phase refined in a subgroup setting is named by its database space group (design 2.1 F).
  const refinedGroup = metadata?.spacegroup_number || parsedPhase.spaceGroup;
  const spaceGroup = metadata?.database_spacegroup_number || refinedGroup;
  const subgroup = metadata?.database_spacegroup_symbol && metadata?.spacegroup_symbol
    && metadata.database_spacegroup_number !== metadata.spacegroup_number ? metadata : null;
  const phase = {
    ...parsedPhase,
    spaceGroup,
    crystalSystem: crystalSystem(spaceGroup),
    common: COMMON_PHASES[`${parsedPhase.formula}:${spaceGroup}`],
  };
  // The CIF's conventional formula (display only) wins over the name's and the group head's.
  const conventional = knownDisplayFormula(reference);
  const formula = conventional ? <ChemicalFormula formula={conventional} />
    : formulaHtml ? parse(formulaHtml) : <ChemicalFormula formula={phase.formula} />;
  // Compact labels (trays, lists) name the formula and space group; the mineral name is in the tables and tooltips.
  const primary = phase.common && !compact ? <>{phase.common.name} ({formula})</> : formula;
  const structure = phase.common?.structure || phase.crystalSystem;
  const spaceGroupLabel = subgroup
    ? <Tooltip title={subgroup.setting_note}><span><SpaceGroupSymbol symbol={subgroup.database_spacegroup_symbol} /> {`(No. ${phase.spaceGroup})`} (refined as <SpaceGroupSymbol symbol={subgroup.spacegroup_symbol} />)</span></Tooltip>
    : metadata?.spacegroup_symbol
    ? <><SpaceGroupSymbol symbol={metadata.spacegroup_symbol} /> {`(No. ${phase.spaceGroup})`}</>
    : phase.spaceGroup ? `Space group No. ${phase.spaceGroup}` : null;
  const dbText = showDatabaseId && parsedPhase.databaseId ? databaseLabel(parsedPhase.databaseId) : null;
  const dbHref = dbText ? databaseUrl(reference) : null;
  const dbNode = dbText
    ? (dbHref
      ? <a href={dbHref} target="_blank" rel="noopener noreferrer" className="dara-phase-db-link" onClick={event => event.stopPropagation()}>{dbText}</a>
      : <span className="dara-phase-db-link">{dbText}</span>)
    : null;
  const baseSecondary = [structure, spaceGroupLabel].filter(Boolean);
  const secondary = baseSecondary.length || dbNode ? <>
    {baseSecondary.map((item, index) => <React.Fragment key={index}>{index ? ', ' : ''}{item}</React.Fragment>)}
    {dbNode ? <>{baseSecondary.length ? ' · ' : ''}{dbNode}</> : null}
  </> : null;

  return (
    <span className="phase-identity" style={{ display: 'inline-flex', flexDirection: 'column', lineHeight: 1.35 }}>
      <span className="phase-identity-primary" style={{ fontWeight: 600 }}><span className="phase-identity-formula">{primary}</span>
        {/* Compact rows still name the space group: candidates often differ only by polymorph. In a
            narrow tray compartment it wraps out of sight as a whole instead of being cut. */}
        {compact && phase.spaceGroup ? <span className="phase-identity-sg" style={{ fontWeight: 400, color: 'var(--dara-text-secondary)' }}>{' '}{metadata?.database_spacegroup_symbol || metadata?.spacegroup_symbol ? <SpaceGroupSymbol symbol={metadata.database_spacegroup_symbol || metadata.spacegroup_symbol} /> : formatSpaceGroup(null, phase.spaceGroup)}{showDatabaseId && parsedPhase.databaseId ? `, ${databaseLabel(parsedPhase.databaseId)}` : ''}</span> : null}</span>
      {!compact && secondary ? <span className="phase-identity-secondary" style={{ fontSize: '0.86em', color: 'var(--dara-text-secondary)' }}>{secondary}</span> : null}
    </span>
  );
}

function PeakDiagnosticTags({ diagnostics }) {
  if (!diagnostics) return <Text type="secondary">Diagnostics unavailable</Text>;
  const counts = diagnostics?.counts || {};
  const unexplained = unexplainedSummary(diagnostics);
  return (
    <Space size="small" wrap>
      {unexplained ? (
        <Tooltip title={<div style={{ whiteSpace: 'pre-line' }}>{unexplainedTooltipLines(diagnostics).join('\n') || 'No unexplained peaks.'}</div>}>
          <Tag color={unexplained.color}>{unexplained.text}</Tag>
        </Tooltip>
      ) : (
        <Tag color={toneColor(peakCountTone(counts.missing))}>{`Unexplained ${counts.missing || 0}`}</Tag>
      )}
      <Tag>{`Extra ${counts.extra || 0}`}</Tag>
      <Tag>{`Intensity mismatch ${counts.intensity_mismatch || 0}`}</Tag>
    </Space>
  );
}

function formatMetric(value, digits = 2) {
  return value === null || value === undefined || Number.isNaN(Number(value))
    ? '—' : Number(value).toFixed(digits);
}

/** Rwp, GOF and DW; the other statistics are in the Rwp tooltip. `dwOnly`: beside a delta row that already has Rwp and GOF. */
function FitQualitySummary({ quality, dwOnly = false }) {
  if (!quality) return <Text type="secondary">Fit statistics unavailable</Text>;
  const details = [
    `Rp ${formatMetric(quality.rp)}%`, `Rexp ${formatMetric(quality.rexp)}%`, `χ² ${formatMetric(quality.chi_squared)}`,
    `2θ ${formatMetric(quality.two_theta_min)}–${formatMetric(quality.two_theta_max)}°`,
    `${quality.data_points ?? '—'} points, ${quality.iterations ?? '—'} iterations`,
  ];
  if (dwOnly) return <Tooltip title={<div style={{ whiteSpace: 'pre-line' }}>{['Durbin–Watson residual autocorrelation', ...details].join('\n')}</div>}>
    <Tag>DW {formatMetric(quality.durbin_watson)}</Tag></Tooltip>;
  return <Space size="small" wrap>
    <Tooltip title={<div style={{ whiteSpace: 'pre-line' }}>{details.join('\n')}</div>}><Tag>Rwp {formatMetric(quality.rwp)} %</Tag></Tooltip>
    <Tooltip title="Goodness of fit (Rwp / Rexp)"><Tag color={toneColor(gofTone(quality.gof))}>GOF {formatMetric(quality.gof)}</Tag></Tooltip>
    <Tooltip title="Durbin–Watson statistic (ideal ≈ 2; < 1 indicates correlated residuals)"><Tag color={toneColor(Number(quality.durbin_watson) < 1 ? 'review' : 'neutral')}>DW {formatMetric(quality.durbin_watson)}</Tag></Tooltip>
  </Space>;
}

const STOP_STAGE_LABEL = { screening: 'reference screening', search: 'phase search', final_refinement: 'final refinement' };

const PRUNE_REASON = { failed: 'refinement failed', negligible: 'below 0.5 wt%', duplicate: 'same phase as a heavier one', removed_no_peak_evidence: 'removing it left no peak unexplained' };

// Only what changes the reading of the result; the search's own counts are internals. The time-limit
// stop is on the Run row.
const searchSummaryShown = summary => Boolean(summary.final_refinement_failed || summary.final_refinement_skipped || summary.pruned_phases?.length);

function SearchSummary({ summary = {} }) {
  return <Space size="small" wrap>
    {summary.final_refinement_failed ? <Tag color="red">{`${summary.final_refinement_failed} final refinement failed`}</Tag> : null}
    {summary.final_refinement_skipped ? <Tag color="orange">{`${summary.final_refinement_skipped} final refinement(s) skipped (time limit)`}</Tag> : null}
    {/* Phases that collapsed or repeated another one were dropped and the fit refined again. */}
    {summary.pruned_phases?.length ? <Tooltip title={<div>{summary.pruned_phases.map(item =>
      <div key={`${item.candidate}-${item.phase}`}>{`${item.phase} (${PRUNE_REASON[item.reason] || item.reason}${item.weight_percent == null ? '' : `, ${item.weight_percent} wt%`})`}</div>)}</div>}>
      <Tag>{`${summary.pruned_phases.length} phase(s) dropped after final refinement`}</Tag>
    </Tooltip> : null}
  </Space>;
}

/** Known-phase tasks: listed phases that are not in the automatic fit, and formulas taken from
 * Materials Project for lack of a COD structure (one line each, under the Phases table). */
function KnownPhaseNotes({ data, style }) {
  const notes = [
    ...knownPhaseNotes(data?.search_summary?.known_phases),
    ...mpFallbackNotes(data?.candidate_summary?.mp_fallback_formulas),
  ];
  if (!notes.length) return null;
  return <div style={{ margin: '8px 0', ...style }}>
    {notes.map(note => <div key={note}><Text type="secondary">{note}</Text></div>)}
  </div>;
}

function parameterText(name, parameter) {
  const value = formatParameterWithEsd(parameter);
  return value ? `${name} = ${value}` : null;
}

/** Preferred-orientation model of a phase ("SPHAR4", "none") when the fit says anything about it; no
 * strength: BGMN's listing gives none. `reduced` when BGMN lowered the requested order. */
function orientationView(row) {
  const po = row.preferred_orientation;
  if (!po || !(po.corrected || po.requested || po.reduced_by_bgmn)) return null;
  return { model: po.corrected ? po.model : 'none', reduced: Boolean(po.reduced_by_bgmn) };
}

/** The background of the automatic fit: "Auto" (BGMN does not report its number of terms), "n terms", "manual curve (n points)". */
const backgroundText = model => (model?.mode === 'fixed' ? `${model.terms} terms`
  : model?.mode === 'curve' ? `manual curve (${model.anchors} points)` : model?.mode === 'auto' ? 'Auto' : null);

function PhaseRefinementTable({ phases = [], metadata = {}, details = {}, confidence = null, rowActions = null, spread = null, weightsRelative = false, format = undefined }) {
  const dataSource = phases.map(phase => ({ phase, ...(details?.[phase] || {}) }));
  const verdictColumn = confidence?.phases ? [{
    title: <Tooltip title="Phase confidence verdict"><span>Verdict</span></Tooltip>,
    key: 'verdict', width: 120,
    sorter: (a, b) => levelRank(confidence.phases[a.phase]?.level) - levelRank(confidence.phases[b.phase]?.level),
    render: (_, row) => <VerdictTag verdict={confidence.phases[row.phase]} format={format} /> }] : [];
  // A quiet column, only when a phase of this fit was refined with a texture correction.
  const orientationColumn = dataSource.some(row => orientationView(row)) ? [{
    title: <Tooltip title="BGMN spherical-harmonics preferred orientation (SPHAR order)">
      <span>Pref. orientation</span></Tooltip>,
    key: 'orientation', render: (_, row) => {
      const po = orientationView(row);
      if (!po) return <Text type="secondary">none</Text>;
      return <>{po.model === 'none' ? <Text type="secondary">none</Text> : po.model}
        {po.reduced ? <>{' '}<Tooltip title={`Requested ${row.preferred_orientation.requested}; reduced by BGMN.`}>
          <Text type="secondary" className="dara-th-note">(reduced by BGMN)</Text></Tooltip></> : null}</>;
    } }] : [];
  return <Table size="small" pagination={false} rowKey="phase" scroll={{ x: 'max-content' }} tableLayout="auto" dataSource={dataSource}
    columns={[
      { title: 'Phase', dataIndex: 'phase', width: 245,
        render: phase => <PhaseIdentity reference={phase} metadata={metadata?.[phase]} showDatabaseId /> },
      ...verdictColumn,
      { title: weightsRelative
        ? <Tooltip title="Normalized over Rietveld phases only (Le Bail phase excluded); ± BGMN e.s.d."><span>wt% ± e.s.d.<div className="dara-th-note">relative to the Rietveld phases</div></span></Tooltip>
        : <Tooltip title="Normalized over crystalline phases (amorphous/unidentified excluded); ± BGMN e.s.d."><span>wt% ± e.s.d.</span></Tooltip>,
        className: 'dara-num',
        render: (_, row) => {
          if (row.le_bail) return <StatusTag text="Le Bail" tooltip="Le Bail fit (free reflection intensities; no wt%)" />;
          if (row.weight_percent == null) return '—';
          const tag = amountTag(row, confidence?.phases?.[row.phase]?.weight_flag);
          const range = spread?.[formulaOfPhase(row.phase)];
          return <span>{weightText(row.weight_percent, row.weight_esd_percent)}
            {/* On its own line, so the right-aligned amounts keep one decimal column. */}
            {tag ? <div><StatusTag text={tag.text} tone={tag.tone} tooltip={tag.tooltip} /></div> : null}
            {/* Model dependence of the amount: the ± above is for this one fit only. */}
            {range ? <Tooltip title={`wt% range across ${range.n} candidates within ${Math.round((NEAR_RWP_RATIO - 1) * 100)}% of best Rwp`}>
              <div><Text type="secondary" style={{ fontSize: 'var(--dara-font-12)' }}>{`${range.min.toFixed(1)}–${range.max.toFixed(1)} wt% across ${range.n} candidates`}</Text></div>
            </Tooltip> : null}</span>;
        } },
      { title: <Tooltip title="Refined lattice parameters (± BGMN e.s.d.; symmetry constraints indicated)"><span>Lattice parameters</span></Tooltip>,
        render: (_, row) => {
          const spaceGroup = metadata?.[row.phase]?.spacegroup_number;
          const values = latticeParameterRows(row.lattice_parameters || {}, spaceGroup);
          const refined = metadata?.[row.phase];
          // A phase refined in a subgroup setting is shown first in its database setting (as on cards).
          const database = row.database_lattice ? latticeParameterRows(row.database_lattice, row.database_lattice.spacegroup_number) : [];
          return values.length ? <Space direction="vertical" size={1}>
            {database.length ? <>
              <Tooltip title="Converted from refined subgroup cell (approximate e.s.d., correlations ignored)">
                <Text type="secondary" style={{ fontSize: 'var(--dara-font-12)' }}>
                  In the <SpaceGroupSymbol symbol={refined?.database_spacegroup_symbol || ''} /> setting</Text>
              </Tooltip>
              {database.map((value, index) => <span key={`db-${value.label}-${index}`} style={{ whiteSpace: 'nowrap' }}>{parameterText(value.label, value.parameter)}</span>)}
            </> : null}
            {refined?.setting_note && refined.spacegroup_symbol ? <Text type="secondary" style={{ fontSize: 'var(--dara-font-12)', marginTop: database.length ? 4 : 0 }}>
              {database.length ? 'Refined in ' : 'Lattice in '}<SpaceGroupSymbol symbol={refined.spacegroup_symbol} />{database.length ? '' : ' setting'}</Text> : null}
            {/* One line per parameter: value, unit and (symmetry) never split. */}
            {values.map((value, index) => <span key={`${value.label}-${index}`} style={{ whiteSpace: 'nowrap' }}>
              {parameterText(value.label, value.parameter)}
              {latticeStateNote(value) ? <StatusTag kind={value.state === 'at_limit' ? 'at_limit' : 'fixed'}
                tooltip={value.state === 'at_limit' ? 'Parameter hit refinement bound (no e.s.d.).' : 'Fixed at database cell (not refined).'} /> : null}
              {value.constrained ? <Tooltip title={value.fixed
                ? 'Fixed by space-group symmetry'
                : 'Constrained equal by space-group symmetry'}>
                <Text type="secondary" style={{ marginLeft: 6, fontSize: 'var(--dara-font-12)', whiteSpace: 'nowrap' }}>(symmetry)</Text>
              </Tooltip> : null}
            </span>)}
          </Space> : '—';
        } },
      ...orientationColumn,
      { title: 'Density', className: 'dara-num', render: (_, row) => row.xray_density == null ? '—' : `${Number(row.xray_density).toFixed(3)} g/cm³` },
      { title: <Tooltip title="Phase-specific R-factor (BGMN Rphase)"><span>Rphase</span></Tooltip>, className: 'dara-num', render: (_, row) => row.rphase == null ? '—' : `${Number(row.rphase).toFixed(2)}%` },
      { title: 'Crystallite size', className: 'dara-num', render: (_, row) => {
        const cell = crystalliteSizeCell(row);
        return cell.tooltip ? <Tooltip title={cell.tooltip}><span>{cell.text}</span></Tooltip> : cell.text;
      } },
      { title: <Tooltip title="BGMN microstrain = sqrt(k2) (%)"><span>Microstrain (%)</span></Tooltip>, className: 'dara-num', render: (_, row) => {
        const cell = microstrainCell(row);
        const text = cell.tooltip ? <Tooltip title={cell.tooltip}><span>{cell.text}</span></Tooltip> : cell.text;
        return cell.note ? <span>{text} <Tooltip title={cell.note}><InfoCircleOutlined style={{ color: 'var(--dara-text-secondary)' }} /></Tooltip></span> : text;
      } },
      ...(rowActions ? [{ title: <span className="dara-sr-only">Actions</span>, key: 'row-actions', width: 48, render: (_, row) => rowActions(row) }] : []),
    ]} />;
}


function normalizePlotId(value) {
  if (value === undefined) return undefined;
  if (value === null || value === 'best') return null;
  const parsed = parseSelection(value);
  if (parsed === null) return undefined;
  if (parsed === 'best') return null;
  return typeof parsed === 'number' ? parsed : `version:${parsed.version}`;
}

const phaseSetKey = phases => [...new Set((phases || []).map(name => `${formulaOfPhase(name)}_${spacegroupOfPhase(name)}`))].sort().join('|');

/** Tooltip of a candidate card that only has a screening fit. */
function screeningCardTooltip(result, finalResult) {
  const quality = result.fit_quality || {};
  const range = quality.two_theta_min != null && quality.two_theta_max != null
    ? ` (2θ ${formatMetric(quality.two_theta_min, 0)}–${formatMetric(quality.two_theta_max, 0)}°)` : '';
  const sameAsBest = finalResult?.phases?.length && phaseSetKey(result.highlighted_phases) === phaseSetKey(finalResult.phases);
  return `Screening fit${range} (restricted/fast); Rwp and wt% not final.${sameAsBest
    ? ` Final fit Rwp: ${formatMetric(finalResult.fit_quality?.rwp ?? finalResult.rwp)}%.` : ''}`;
}

function DeltaStrip({ rows, lead = 'vs v1:', extra = null }) {
  const shown = rows.filter(row => row.a !== null || row.b !== null);
  if (!shown.length) return null;
  // A change that rounds to zero is not colored as better or worse.
  const visible = row => row.delta !== null && Number(Math.abs(row.delta).toFixed(row.digits ?? 2)) !== 0;
  return <div style={{ marginBottom: 8 }}>
    <Space wrap size={[4, 4]}>
      <Text type="secondary">{lead}</Text>
      {/* Chips stay neutral (a better GOF can still be a poor one); only the arrow says which way it moved. */}
      {shown.map(row => {
        const tone = !visible(row) || row.key.startsWith('wt:') ? null : row.better ? 'var(--dara-ok)' : row.delta > 0 ? 'var(--dara-review)' : null;
        return <Tag key={row.key}>
          {row.key.startsWith('wt:') ? <ChemicalFormula formula={row.label} /> : row.label} {deltaText(row)}
          {tone ? <span aria-label={row.better ? 'improved' : 'worse'} style={{ color: tone, marginLeft: 4 }}>{row.better ? <ArrowDownOutlined /> : <ArrowUpOutlined />}</span> : null}
        </Tag>;
      })}
      {extra}
    </Space>
  </div>;
}

function ShortcutHelp({ open, onClose }) {
  return <Modal title="Keyboard shortcuts" open={open} onCancel={onClose} footer={null} keyboard={false}
    wrapClassName={HELP_MODAL_CLASS} width={420}>
    <Table size="small" pagination={false} rowKey="keys" dataSource={SHORTCUT_HELP}
      columns={[{ title: 'Keys', dataIndex: 'keys', width: 110, render: keys => <code>{keys}</code> }, { title: 'Action', dataIndex: 'action' }]} />
    <Table size="small" pagination={false} rowKey="keys" dataSource={MOUSE_HELP} style={{ marginTop: 12 }}
      columns={[{ title: 'Mouse (plot)', dataIndex: 'keys', width: 110, render: keys => <code>{keys}</code> }, { title: 'Action', dataIndex: 'action' }]} />
  </Modal>;
}

// The Submit page's names of the modes and of their formula field.
const ANALYSIS_MODE = {
  known_mixture: 'Known-phase refinement',
  identification: 'Search-match',
  elemental: 'Rietveld phase search',
  reaction: 'Reaction check',
  selected_phases: 'User-selected phase refinement',
};
const FORMULA_LABEL = { elemental: 'Expected formulas', known_mixture: 'Phases to refine', reaction: 'Precursors' };

function InstrumentText({ details }) {
  if (!details) return null;
  const extra = [details.geometry, details.radiation, details.notes].filter(Boolean).join(', ');
  return <Tooltip title={extra || null}>
    <span>{details.label} <Tag color={details.verified ? 'green' : 'orange'}>{details.verified ? 'operator-verified' : 'unverified'}</Tag></span>
  </Tooltip>;
}

/** Sample list the page was opened from (Results passes `list` and `back`; see sampleNav.mjs). */
function useSampleList(taskId) {
  const search = typeof window === 'undefined' ? '' : window.location.search;
  const context = React.useMemo(() => listContext(search, taskId), [search, taskId]);
  // [ / ] or Alt+←/→ open the previous / next sample; a dialog or the fit workspace keeps its own keys.
  React.useEffect(() => {
    if (!context.ids.length) return undefined;
    const onKey = event => {
      const step = sampleStep(event);
      const target = step === 'prev' ? context.prev : step === 'next' ? context.next : null;
      if (target === null || document.querySelector('.ant-modal-wrap:not([style*="display: none"])')) return;
      event.preventDefault();
      window.location.href = taskHref(target, context);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [context]);
  return context;
}

/**
 * Title row of every task state: the list it came from (Results, or Series › name for a task
 * opened from a series) › Task n: sample, the sample steps, the actions.
 */
function TaskTitle({ taskId, name, series = null, context, children = null }) {
  const position = positionText(context);
  const seriesId = seriesOf(context);
  const trail = seriesId ? <><a href="/series/" style={{ fontWeight: 400 }}>Series</a>{' › '}
    <a href={`/series/?id=${encodeURIComponent(seriesId)}`} style={{ fontWeight: 400 }}>{series?.id === seriesId && series.name ? series.name : 'This series'}</a></>
    : <a href={resultsHref(context)} style={{ fontWeight: 400 }}>Results</a>;
  return <TitleContriner className="dara-task-title">
    <h2 style={{ margin: 0, fontSize: 'var(--dara-font-20)', overflowWrap: 'anywhere' }}>{trail}{' › '}{`Task ${taskId}${name ? `: ${name}` : ''}`}</h2>
    <Space wrap align="center" style={{ justifyContent: 'flex-end' }}>
      {position ? <nav aria-label={seriesId ? 'Samples of the series' : 'Samples of the Results list'} className="dara-sample-nav">
        <Tooltip title="Previous sample ([ or Alt+←)"><Button size="small" type="text" icon={<LeftOutlined />} disabled={context.prev === null}
          href={context.prev === null ? undefined : taskHref(context.prev, context)}>Previous</Button></Tooltip>
        <span className="dara-num">{position}</span>
        <Tooltip title="Next sample (] or Alt+→)"><Button size="small" type="text" disabled={context.next === null}
          href={context.next === null ? undefined : taskHref(context.next, context)}>Next <RightOutlined /></Button></Tooltip>
      </nav> : null}
      {children}
    </Space>
  </TitleContriner>;
}

/** Short code of a selection: v1, v3, C2 ("C1, other reference" for a merged record). */
function selectionCode(sel, versions, allResults) {
  return parseSelection(sel ?? 'best') === 'best' ? 'v1' : selectionLabel(sel, { versions, all_results: allResults }).split(' — ')[0];
}

/** "2026-11-11" of an ISO time, or null. */
const dayOf = value => (/^\d{4}-\d{2}-\d{2}/.exec(String(value || '')) || [null])[0];

/** Clipboard write with the old execCommand fallback (plain http pages have no clipboard API). */
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (_) {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const done = document.execCommand('copy');
    area.remove();
    return done;
  }
}

const clipSidebarLabel = text => (text.length > 120 ? `${text.slice(0, 119)}…` : text);

function buildSidebarInitial(controls, baseDegree, manualBackground, leBail) {
  const c = controls || {};
  const hasDeg = baseDegree != null && Number.isFinite(Number(baseDegree));
  const pct = Number(c.lattice_percent);
  return {
    lattice: ['inherit', 'fixed', 'refine'].includes(c.lattice) ? c.lattice : 'inherit',
    lattice_percent: Number.isFinite(pct) && pct > 0 ? Math.min(10, Math.max(0.01, pct)) : 2,
    orientation: ['inherit', 'isotropic', 'SPHAR2', 'SPHAR4'].includes(c.orientation) ? c.orientation : 'inherit',
    peak_width: ['inherit', 'instrument_only', 'refine'].includes(c.peak_width) ? c.peak_width : 'inherit',
    bgMode: manualBackground ? 'manual' : (hasDeg ? 'terms' : 'auto'),
    bgDegree: hasDeg ? Math.min(20, Math.max(2, Math.round(Number(baseDegree)))) : 8,
    leBail: leBail?.[0] || null,
    removed: [],
  };
}

function latticeSelectValue(lattice, latticePercent) {
  if (lattice === 'fixed' || lattice === 'inherit') return lattice;
  if (Math.abs(Number(latticePercent) - 0.5) < 1e-6) return 'tight';
  if (Math.abs(Number(latticePercent) - 5) < 1e-6) return 'loose';
  return 'refine';
}

/**
 * Inline refinement parameter sidebar of the Fit workspace: lattice tolerance, preferred
 * orientation, peak broadening, background, active phases (Le Bail / remove), Apply & refine,
 * Reset, and latest Rwp delta pill. Wired to the same POST /api/task/{id}/quick-refine endpoint.
 */
function RefinementParamsSidebar({
  resetKey, controls = null, baseDegree = null, manualBackground = null,
  phases = [], leBail = [], phaseDetails = {}, phaseLabel, symbolOf,
  busy = false, disabled = false, disabledReason = null, rwpDelta = null,
  advanced = false, onEditPoints, onSubmit,
}) {
  const initial = React.useMemo(
    () => buildSidebarInitial(controls, baseDegree, manualBackground, leBail),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resetKey],
  );
  const [draft, setDraft] = React.useState(initial);
  React.useEffect(() => { setDraft(initial); }, [initial]);

  const update = patch => setDraft(previous => ({ ...previous, ...patch }));
  const locked = busy || disabled;

  const removed = draft.removed.filter(phase => phases.includes(phase));
  const kept = phases.filter(phase => !removed.includes(phase));
  const activeCount = kept.length;

  const controlsChanged = draft.lattice !== initial.lattice
    || (draft.lattice === 'refine' && Number(draft.lattice_percent) !== Number(initial.lattice_percent))
    || draft.orientation !== initial.orientation
    || draft.peak_width !== initial.peak_width;
  const bgChanged = draft.bgMode !== initial.bgMode
    || (draft.bgMode === 'terms' && Number(draft.bgDegree) !== Number(initial.bgDegree));

  const initLeBail = initial.leBail && kept.includes(initial.leBail) ? initial.leBail : null;
  const nextLeBail = draft.leBail && kept.includes(draft.leBail) ? draft.leBail : null;
  let leBailPayload = null;
  if (nextLeBail !== initLeBail) {
    leBailPayload = {};
    if (initLeBail) leBailPayload[initLeBail] = false;
    if (nextLeBail) leBailPayload[nextLeBail] = true;
  }

  const dirty = controlsChanged || bgChanged || removed.length > 0 || Boolean(leBailPayload);

  const handleLatticePreset = value => {
    if (value === 'inherit' || value === 'fixed') update({ lattice: value });
    else if (value === 'tight') update({ lattice: 'refine', lattice_percent: 0.5 });
    else if (value === 'loose') update({ lattice: 'refine', lattice_percent: 5 });
    else update({ lattice: 'refine', lattice_percent: 2 });
  };

  const handleSubmit = () => {
    if (!dirty || locked || activeCount < 1) return;
    const clampedPct = Number.isFinite(Number(draft.lattice_percent)) && Number(draft.lattice_percent) > 0
      ? Math.min(10, Math.max(0.01, Number(draft.lattice_percent))) : 2;
    const controlsPayload = {
      lattice: draft.lattice,
      lattice_percent: clampedPct,
      orientation: draft.orientation,
      peak_width: draft.peak_width,
    };
    const degreeInt = Math.min(20, Math.max(2, Math.round(Number(draft.bgDegree) || 8)));
    const bgPayload = draft.bgMode === 'terms' ? { degree: degreeInt } : { degree: null };
    const bgLabel = draft.bgMode === 'terms' ? `Background: ${degreeInt} terms` : 'Background: automatic';

    const changeKinds = [controlsChanged, bgChanged, removed.length > 0, Boolean(leBailPayload)].filter(Boolean).length;
    if (changeKinds === 1 && removed.length > 0) {
      onSubmit(removeManyRequest(removed, phases, symbolOf));
      return;
    }
    if (changeKinds === 1 && leBailPayload) {
      onSubmit({ origin: 'le_bail', le_bail: leBailPayload });
      return;
    }
    if (changeKinds === 1 && bgChanged) {
      onSubmit({ phases: [], background: bgPayload, origin: 'background', label: bgLabel });
      return;
    }
    const parts = [];
    if (controlsChanged) parts.push(controlsLabel(controlsPayload) || 'Refinement controls');
    if (bgChanged) parts.push(bgLabel);
    if (removed.length > 0) parts.push(removeManyRequest(removed, phases, symbolOf).label);
    if (leBailPayload) {
      const enabled = Object.entries(leBailPayload).find(([, on]) => on)?.[0];
      parts.push(enabled ? `Le Bail: ${phaseLabel(enabled)}` : 'Rietveld (all phases)');
    }
    const request = { phases: [], remove: removed, origin: 'manual', label: clipSidebarLabel(parts.join('; ')) };
    if (controlsChanged) request.controls = controlsPayload;
    if (bgChanged) request.background = bgPayload;
    if (leBailPayload) request.le_bail = leBailPayload;
    onSubmit(request);
  };

  let deltaPill = null;
  if (rwpDelta && Number.isFinite(rwpDelta.a) && Number.isFinite(rwpDelta.b) && Number.isFinite(rwpDelta.delta)) {
    const mag = Math.abs(rwpDelta.delta).toFixed(2);
    const isZero = Number(mag) === 0;
    const sign = isZero ? '±' : rwpDelta.delta > 0 ? '+' : '−';
    const color = isZero ? undefined : rwpDelta.delta < 0 ? 'green' : 'orange';
    deltaPill = <Tag color={color} className="dara-ws-delta-pill">
      {`Rwp ${rwpDelta.a.toFixed(2)}% → ${rwpDelta.b.toFixed(2)}% (${sign}${mag}%)`}
    </Tag>;
  }

  return <aside className="dara-ws-params" aria-label="Refinement parameters">
    <div className="dara-ws-params-head" style={{ flexWrap: 'wrap' }}>
      <span className="dara-ws-params-title">Refinement parameters</span>
      {deltaPill}
    </div>
    {disabledReason ? <Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>{disabledReason}</Text> : null}
    <div className="dara-ws-param-group">
      <span className="dara-ws-param-label">Lattice tolerance</span>
      <div className="dara-ws-param-row">
        <Select size="small" aria-label="Sidebar lattice tolerance" disabled={locked}
          value={latticeSelectValue(draft.lattice, draft.lattice_percent)} onChange={handleLatticePreset}
          options={[
            { value: 'inherit', label: 'Default' },
            { value: 'fixed', label: 'Fixed (0%)' },
            { value: 'tight', label: 'Tight (±0.5%)' },
            { value: 'refine', label: 'Custom (±%)' },
            { value: 'loose', label: 'Loose (±5%)' },
          ]} />
        {draft.lattice === 'refine' ? <InputNumber size="small" aria-label="Sidebar lattice bound percent"
          disabled={locked} min={0.01} max={10} step={0.5} style={{ width: 82, flex: '0 0 82px' }}
          value={draft.lattice_percent} addonAfter="%"
          onChange={value => update({ lattice_percent: value ?? 2 })} /> : null}
      </div>
    </div>
    <div className="dara-ws-param-group">
      <span className="dara-ws-param-label">Preferred orientation</span>
      <Select size="small" aria-label="Sidebar preferred orientation" disabled={locked} style={{ width: '100%' }}
        value={draft.orientation} onChange={orientation => update({ orientation })}
        options={[
          { value: 'inherit', label: 'Default' },
          { value: 'isotropic', label: 'Off (isotropic)' },
          { value: 'SPHAR2', label: 'SPHAR2 (order 2)' },
          { value: 'SPHAR4', label: 'SPHAR4 (order 4)' },
        ]} />
    </div>
    <div className="dara-ws-param-group">
      <span className="dara-ws-param-label">Peak broadening</span>
      <Select size="small" aria-label="Sidebar peak broadening" disabled={locked} style={{ width: '100%' }}
        value={draft.peak_width} onChange={peak_width => update({ peak_width })}
        options={[
          { value: 'inherit', label: 'Default' },
          { value: 'refine', label: 'Refine (size + strain)' },
          { value: 'instrument_only', label: 'Instrument only' },
        ]} />
    </div>
    <div className="dara-ws-param-group">
      <span className="dara-ws-param-label">
        <span>Background</span>
        <Button type="link" size="small" disabled={locked} onClick={onEditPoints}>Edit points…</Button>
      </span>
      <div className="dara-ws-param-row">
        <Radio.Group size="small" optionType="button" disabled={locked} aria-label="Sidebar background mode"
          value={draft.bgMode === 'manual' ? null : draft.bgMode}
          onChange={event => update({ bgMode: event.target.value })}
          options={[{ value: 'auto', label: 'Auto' }, { value: 'terms', label: 'Polynomial' }]} />
        {draft.bgMode === 'terms' ? <InputNumber size="small" aria-label="Sidebar background polynomial degree"
          disabled={locked} min={2} max={20} precision={0} style={{ width: 64, flex: '0 0 64px' }}
          value={draft.bgDegree} onChange={value => update({ bgDegree: value ?? 8 })} /> : null}
      </div>
      {draft.bgMode === 'manual' ? <Text type="secondary" style={{ fontSize: 'var(--dara-font-12)' }}>
        {`Manual curve (${manualBackground?.anchors?.length || ''} pts)`}
      </Text> : null}
    </div>
    <div className="dara-ws-param-group" style={{ marginBottom: 0 }}>
      <span className="dara-ws-param-label">{`Phases (${activeCount})`}</span>
      <div className="dara-ws-phase-list">
        {phases.map(phase => {
          const isRemoved = removed.includes(phase);
          const isLeBail = !isRemoved && draft.leBail === phase;
          const otherLeBail = !isRemoved && draft.leBail !== null && draft.leBail !== phase;
          const label = phaseLabel(phase);
          const wt = phaseDetails?.[phase]?.weight_percent;
          const tip = isRemoved ? `${label} (staged for removal)`
            : `${label}${phaseDetails?.[phase]?.le_bail ? ' · Le Bail' : wt != null ? ` · ${Number(wt).toFixed(1)} wt%` : ''}`;
          return <div key={phase} className={`dara-ws-phase-item${isRemoved ? ' is-removed' : ''}`}>
            <Tooltip title={tip}>
              <span className="dara-ws-phase-name"><ChemicalFormula formula={label} /></span>
            </Tooltip>
            <span className="dara-ws-phase-controls">
              {isRemoved ? <Button size="small" type="link" style={{ padding: 0, height: 'auto', fontSize: 'var(--dara-font-12)' }}
                disabled={locked} onClick={() => update({ removed: removed.filter(item => item !== phase) })}>Undo</Button> : <>
                {advanced || isLeBail ? <Tooltip title={otherLeBail ? 'BGMN allows one Le Bail phase at a time' : 'Fit intensities freely (no wt%)'}>
                  <Checkbox checked={isLeBail} disabled={locked || otherLeBail}
                    onChange={event => update({ leBail: event.target.checked ? phase : null })}>Le Bail</Checkbox>
                </Tooltip> : null}
                <Tooltip title={activeCount <= 1 ? 'At least one phase is required' : 'Remove phase'}>
                  <Button size="small" type="text" icon={<CloseOutlined />} style={{ width: 20, height: 20, padding: 0 }}
                    aria-label={`Remove ${label}`} disabled={locked || activeCount <= 1}
                    onClick={() => update({
                      removed: [...removed, phase],
                      leBail: draft.leBail === phase ? null : draft.leBail,
                    })} />
                </Tooltip>
              </>}
            </span>
          </div>;
        })}
      </div>
    </div>
    <div className="dara-ws-param-actions">
      <Button type="primary" size="small" loading={busy} disabled={locked || !dirty || activeCount < 1} onClick={handleSubmit}>
        Apply &amp; refine
      </Button>
      <Button type="link" size="small" style={{ padding: '0 4px', height: 'auto' }}
        disabled={locked || !dirty} onClick={() => setDraft(initial)}>Reset</Button>
    </div>
  </aside>;
}

function TaskDetail({ data, task_id, onDelete, sampleList }) {
  // The open fit is mirrored in the address (`?id=9&fit=version:12`): a reload or a new tab
  // opens the same fit.
  const [plot_id, setPlotIdRaw] = React.useState(() => fitFromSearch(typeof window === 'undefined' ? '' : window.location.search));
  const setPlotId = React.useCallback(value => setPlotIdRaw(normalizePlotId(value)), []);
  // Opening the workspace is a step in the browser history: Back closes it instead of leaving the task.
  React.useEffect(() => {
    const next = searchWithFit(window.location.search, plot_id);
    if (next === window.location.search) return;
    const url = `${window.location.pathname}${next}${window.location.hash}`;
    const wasOpen = fitFromSearch(window.location.search) !== undefined;
    if (!wasOpen && plot_id !== undefined) window.history.pushState({ ...(window.history.state || {}), daraFit: true }, '', url);
    else if (wasOpen && plot_id === undefined && window.history.state?.daraFit) window.history.back();
    else window.history.replaceState(window.history.state, '', url);
  }, [plot_id]);
  React.useEffect(() => {
    const onPop = () => setPlotIdRaw(fitFromSearch(window.location.search));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const [previewSel, setPreviewSel] = React.useState(undefined); // fit drawn on the page (undefined: the adopted one)
  const [display, setDisplay] = React.useState({ kalpha2: false, smooth: 0 }); // display treatment of the fit plot's observed trace
  const [phaseSignal, setPhaseSignal] = React.useState(0); // opens Select phases… from the Refine menu
  const [figureStyle, setFigureStyle] = useFigureStyle();
  const [figureTarget, setFigureTarget] = React.useState(null); // null | { selection, zoomRange }
  const savedReview = useTaskReview(task_id);
  const summaryShown = React.useRef(false); // later reloads (after an edit) keep the page in place
  // Quick checks are approximate fits: every adoption path (review select, versions table,
  // compare window) goes through this one guard.
  const review = {
    ...savedReview,
    save: async (picked = savedReview.selection) => {
      // C1 is the automatic fit v1: one fit, one saved selection ('best').
      const choice = picked === null ? null : canonicalSelection(picked, data.all_results, data.final_result);
      if (isQuickCheck(store.versions, choice)) {
        message.warning(`${QUICK_CHECK_HINT} ${REFINE_ALL_FIRST}.`);
        return false;
      }
      const parsedChoice = parseSelection(choice);
      if (parsedChoice && typeof parsedChoice === 'object' && store.versions.find(item => item.version === parsedChoice.version)?.adoptable === false
        && formatSelection(choice) !== formatSelection(savedReview.saved?.selection)) {
        message.warning(`v${parsedChoice.version}: cannot adopt (undetermined lattice parameter).`);
        return false;
      }
      // Replacing an adoption (possibly a colleague's) is said in words, naming both fits.
      const saved = savedReview.saved || {};
      const old = saved.selection ?? null;
      if (old !== null && formatSelection(choice) !== formatSelection(canonicalSelection(old, data.all_results, data.final_result))) {
        const code = sel => selectionCode(sel, store.versions, data.all_results);
        // Older reviews have no adoption time: the last save stands in for it, said as such.
        const when = [dayOf(saved.adopted_at) ? `adopted ${dayOf(saved.adopted_at)}` : dayOf(saved.updated_at) && `saved ${dayOf(saved.updated_at)}`,
          saved.adopted_by && `by ${saved.adopted_by}`].filter(Boolean).join(' ');
        const notesNameOld = (savedReview.notes || '').includes(code(old));
        const confirmed = await new Promise(resolve => Modal.confirm({
          title: choice === null ? `Clear adopted fit (${code(old)})?` : `Adopt ${code(choice)} instead of ${code(old)}${when ? ` (${when})` : ''}?`,
          content: <>
            <p>Reports and downloads use the adopted fit.</p>
            {notesNameOld ? <p>{`Notes reference ${code(old)}.`}</p> : null}
          </>,
          okText: choice === null ? 'Remove adoption' : `Adopt ${code(choice)}`, cancelText: `Keep ${code(old)}`,
          onOk: () => resolve(true), onCancel: () => resolve(false),
        }));
        if (!confirmed) return false;
      }
      return savedReview.save(choice);
    },
  };
  const [versionDetails, setVersionDetails] = React.useState({});
  const [versionError, setVersionError] = React.useState('');
  const [compare, setCompare] = React.useState(null);
  const [peaks, setPeaks] = React.useState([]);
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [plotAnnotating, setPlotAnnotating] = React.useState(false); // the workspace plot is in label editing
  const [structureOpen, setStructureOpen] = React.useState(false);
  const [leBailOpen, setLeBailOpen] = React.useState(null); // {initial: phase | null} while the Le Bail dialog is open
  // Specialist tools (RIR, Le Bail) only with "Advanced analysis tools"; existing results always display.
  const [advanced] = useAdvancedTools();
  const [fitTab, setFitTab] = React.useState('phases');
  // Internal standard of the best fit after an edit (undefined: the task summary's own block).
  const [bestStandard, setBestStandard] = React.useState(undefined);
  const [preview, setPreview] = React.useState(null);
  const [helpOpen, setHelpOpen] = React.useState(false);
  const [phaseGroups, setPhaseGroups] = React.useState([]);
  const plotRef = React.useRef(null);
  const inlinePlotRef = React.useRef(null);
  const plotIdRef = React.useRef(plot_id);
  plotIdRef.current = plot_id;
  const shownSelRef = React.useRef(null); // the fit the page shows (set below, once it is known)
  const peaksRef = React.useRef(peaks);
  peaksRef.current = peaks;
  const refreshVersionsRef = React.useRef(async () => []);

  const handleVersion = React.useCallback(async (n, job, meta = {}) => {
    const list = await refreshVersionsRef.current();
    const item = list.find(entry => entry.version === n);
    const text = versionReadyText(n, job, item?.rwp);
    const sel = n === 1 ? null : `version:${n}`;
    if (meta.afterDone === 'compare') {
      // A duplicate request compares the existing version it matched.
      if (job?.reused) message.info(text);
      else message.success(text);
      setCompare({ a: availableComparisonBase(meta.base ?? 'best', list, n), b: sel ?? 'best' });
    } else if (job?.reused) {
      // A duplicate request: nothing new was refined, the existing version is opened instead.
      message.info(text);
      setPlotId(sel);
    } else {
      // The view follows the new version only while it still shows the fit the job started from;
      // a user who moved on to another fit meanwhile keeps it and gets a link instead.
      const open = plotIdRef.current;
      const shown = open !== undefined ? open : shownSelRef.current;
      const onBase = meta.base === undefined || formatSelection(shown ?? 'best') === formatSelection(meta.base ?? 'best');
      const view = () => (plotIdRef.current !== undefined ? setPlotId(sel) : setPreviewSel(sel));
      if (onBase) {
        message.success(text);
        view();
      } else {
        message.success({ content: <span>{`${text} `}<a onClick={view}>{`View v${n}`}</a></span>, duration: 8 });
      }
    }
  }, [setPlotId]);
  const quick = useQuickRefine(task_id, { onVersion: handleVersion });
  const store = useVersions(task_id, { polling: quick.busy });
  const refreshVersions = store.refresh;
  refreshVersionsRef.current = refreshVersions;
  const quickShown = quick.available !== false && store.available !== false;

  // A version can disappear (deleted, or a quick check replaced by its full fit): move the fit
  // view and the compare window to its replacement instead of showing a missing version.
  React.useEffect(() => {
    if (store.loading) return;
    if (versionGone(store.versions, plot_id)) {
      setPlotId(replacementOf(store.versions, parseSelection(plot_id).version));
    }
    setCompare(previous => {
      if (!previous) return previous;
      const fix = sel => (versionGone(store.versions, sel) ? replacementOf(store.versions, parseSelection(sel).version) : sel);
      const next = { a: fix(previous.a), b: fix(previous.b) };
      return next.a === previous.a && next.b === previous.b ? previous : next;
    });
  }, [store.versions, store.loading, plot_id, setPlotId]);

  // Candidate 1 is usually the best fit, which the page draws already: then only Plotly is warmed.
  const firstResult = data.all_results[0];
  const firstPlotId = firstResult && firstResult.rwp === data.final_result?.rwp ? undefined
    : firstResult?.source_index ?? (data.all_results.length ? 0 : null);
  const referenceMetadata = Object.assign({}, data.final_result.phase_metadata,
    ...data.all_results.map(result => result.phase_metadata));
  const renderReference = reference => <PhaseIdentity reference={reference} metadata={referenceMetadata[reference]} />;
  // Space-group symbols for labels that repeat a formula: task references, opened version fits
  // and the symbols the versions list carries for every version phase.
  const symbolOf = phaseSymbolLookup({
    metadata: [referenceMetadata, ...Object.values(versionDetails).map(body => body?.final_result?.phase_metadata)],
    symbols: store.versions.map(item => item.phase_symbols),
  });

  const currentSel = plot_id === null || plot_id === undefined ? 'best' : plot_id;
  const versionNumber = typeof plot_id === 'string' ? (parseSelection(plot_id)?.version ?? null) : null;
  // A version opened from the address is only loaded once the versions list says it exists:
  // a deleted one is replaced (effect above) without a 404 from /plot or /versions/N first.
  const versionPending = versionNumber !== null && (store.loading || versionGone(store.versions, plot_id));
  const versionData = versionNumber ? versionDetails[versionNumber] : null;
  // Deltas against 'best' use the baseline version (same code as the new version) when it exists;
  // a base that is gone (replaced quick check, deleted version) falls back to the best fit.
  const effectiveBase = versionData ? availableComparisonBase(versionData.origin?.base ?? 'best', store.versions, versionNumber) : null;
  const baseParsed = effectiveBase !== null ? parseSelection(effectiveBase) : null;
  const baseVersionNumber = baseParsed && typeof baseParsed === 'object' ? baseParsed.version : null;
  // The task summary shows the adopted fit once one is saved (a version or a candidate).
  const adoptedSel = savedReview.saved?.selection == null ? null
    : canonicalSelection(savedReview.saved.selection, data.all_results, data.final_result);
  const adoptedParsed = adoptedSel === null ? null : parseSelection(adoptedSel);
  const adoptedVersionNumber = adoptedParsed && typeof adoptedParsed === 'object' && !versionGone(store.versions, adoptedSel)
    ? adoptedParsed.version : null;
  // A version picked in the versions table is described on the page too, so its result is loaded.
  const previewParsed = typeof previewSel === 'string' ? parseSelection(previewSel) : null;
  const previewVersionNumber = previewParsed && typeof previewParsed === 'object' && !versionGone(store.versions, previewSel)
    ? previewParsed.version : null;
  // A previewed version that was deleted is no longer described: the page returns to the adopted fit.
  const previewGone = Boolean(previewParsed && typeof previewParsed === 'object' && versionGone(store.versions, previewSel));
  React.useEffect(() => { if (previewGone) setPreviewSel(undefined); }, [previewGone]);
  // Until the adopted fit is known and loaded, the summary would show the best fit and then jump.
  const summaryPending = !summaryShown.current
    && (savedReview.loading || (adoptedVersionNumber && !(adoptedVersionNumber in versionDetails)));
  React.useEffect(() => {
    // The warm-up waits for the plot shown on the page: the server builds one plot at a time.
    if (summaryPending) return undefined;
    let active = true;
    let cancel = () => {};
    Promise.allSettled([...plotRequests.values()]).then(() => {
      if (!active) return;
      const warm = () => preloadPlot(task_id, firstPlotId);
      if (window.requestIdleCallback) {
        const handle = window.requestIdleCallback(warm, { timeout: 1500 });
        cancel = () => window.cancelIdleCallback(handle);
      } else {
        const handle = window.setTimeout(warm, 250);
        cancel = () => window.clearTimeout(handle);
      }
    });
    return () => { active = false; cancel(); };
  }, [task_id, firstPlotId, summaryPending]);
  React.useEffect(() => {
    if (versionPending) return undefined;
    // A failed load is stored as null, so it is not requested again in a loop.
    const wanted = [versionNumber, baseVersionNumber, adoptedVersionNumber, previewVersionNumber].filter(n => n && !(n in versionDetails));
    if (!wanted.length) return undefined;
    let active = true;
    setVersionError('');
    wanted.forEach(n => {
      requestJson(`/task/${task_id}/versions/${n}`)
        .then(body => { if (active) setVersionDetails(previous => ({ ...previous, [n]: body })); })
        .catch(error => {
          if (active) setVersionDetails(previous => ({ ...previous, [n]: null }));
          // Only the displayed version is worth an error; a missing base just leaves out the deltas.
          if (active && n === versionNumber) setVersionError(error.missing ? NOT_AVAILABLE : error.message);
        });
    });
    return () => { active = false; };
  }, [task_id, versionNumber, baseVersionNumber, versionDetails, versionPending, adoptedVersionNumber, previewVersionNumber]);
  // "Find phases for the unexplained peaks" opens the fit and the drawer together.
  const openDrawerWithFit = React.useRef(false);
  React.useEffect(() => {
    // A different fit has different peaks: drop the selection, any tick preview and an old error.
    setPeaks([]);
    setPreview(null);
    setVersionError('');
    setDrawerOpen(openDrawerWithFit.current && plot_id !== undefined);
    setStructureOpen(false);
    setFitTab('phases');
    openDrawerWithFit.current = false;
  }, [plot_id]);

  // A merged result (other database record) shows its own Rwp, weights and fit statistics.
  const candidateSummary = index => {
    const found = displayedCandidateOf(data.all_results, index);
    return found ? (found.member || found.result) : undefined;
  };
  const displayedResult = plot_id === undefined ? undefined
    : plot_id === null ? data.final_result
      : versionNumber ? versionData?.final_result
        : candidateSummary(plot_id);
  const findSummary = sel => {
    const parsed = parseSelection(sel);
    if (parsed === 'best' || parsed === null) return data.final_result;
    if (typeof parsed === 'number') return candidateSummary(parsed);
    return versionDetails[parsed.version]?.final_result;
  };
  const baseSummary = versionData ? findSummary(effectiveBase) : null;
  const adoptedSummary = adoptedSel === null || adoptedParsed === 'best' ? null : findSummary(adoptedSel);
  const deltaRows = versionData?.final_result && baseSummary ? deltaStrip(baseSummary, versionData.final_result, symbolOf) : [];
  const displayedPhases = displayedResult ? (displayedResult.highlighted_phases || displayedResult.phases || []) : [];
  const displayedLeBail = leBailPhases(displayedResult);
  // Explicit background polynomial degree of the displayed fit (null: BGMN chooses it).
  const baseDegree = versionNumber ? (versionData?.background?.degree ?? null)
    : (data.final_refinement_params?.background_degree ?? null);

  // Set only while the baseline check below is in flight, so a failed baseline is retried later.
  const baselineChecking = React.useRef(false);
  const runQuick = async (body, meta = {}) => {
    if (quick.busy || baselineChecking.current) {
      message.info('Refinement already running for this task.');
      return;
    }
    const request = { base: currentSel, ...body };
    if (store.baselineStale && parseSelection(request.base) === 'best') {
      // The stored result predates the current refinement code: queue a baseline with today's code
      // first (silently; the server runs jobs in order) so comparisons use the same code. The
      // current versions and queue decide, so a baseline that failed is queued again.
      baselineChecking.current = true;
      try {
        const [list, jobs] = await Promise.all([
          refreshVersions({ silent: true }),
          requestJson(`/task/${task_id}/quick-jobs`).catch(() => null),
        ]);
        const queue = Array.isArray(jobs) ? jobs : (jobs?.jobs || jobs?.active || []);
        const baselineQueued = queue.some(job => ['queued', 'running'].includes(job.status) && job.label === BASELINE_LABEL);
        if (!baselineQueued && needsBaseline(true, list.length ? list : store.versions, request)) {
          await postJson(`/task/${task_id}/quick-refine`, baselineRequest());
        }
      } catch (_) {
        // Not queued; the user's own job still runs and the next one tries again.
      } finally {
        baselineChecking.current = false;
      }
    }
    quick.start(request, { base: currentSel, afterDone: 'view', ...meta });
  };
  // Fast Add-phase versions keep the base phases fixed; this makes the full fit (which replaces the
  // quick check) and compares it with the quick check's own base.
  const refineAll = n => runQuick(refineAllRequest(n, store.versions));
  const quickCheck = versionData?.refine_mode === 'fast';
  const notAdoptable = Boolean(versionNumber) && store.versions.find(item => item.version === versionNumber)?.adoptable === false;
  const addHint = (hint, target) => runQuick({
    phases: [target], origin: 'add_hint',
    label: addedLabel(hint.formula || formulaOfPhase(hint.phase), { symbol: hint.spacegroup_symbol ?? symbolOf(hint.phase), number: hint.spacegroup_number, ref: hint.phase },
      { displayedPhases, versions: store.versions }),
  });
  // The API nests the alternatives under `verdict.evidence`; an alternative is a stored candidate.
  const alternativeOf = phase => alternativeOfVerdict(displayedResult?.confidence?.phases?.[phase]);
  // Phase row actions sit in one menu, so the phases table stays within the workspace width.
  const rowActions = row => {
    const link = alternativeLink(alternativeOf(row.phase), data.all_results, plot_id);
    const items = [
      ...(link ? [{ key: 'view', label: link.text, title: link.title }] : []),
      ...(displayedPhases.length >= 2 ? [{ key: 'refit', label: 'Refit without this phase…', disabled: quick.busy }] : []),
      // Returning a Le Bail phase to Rietveld stays possible with the advanced tools off.
      ...(advanced || displayedLeBail.includes(row.phase)
        ? [{ key: 'lebail', label: displayedLeBail.includes(row.phase) ? 'Switch to Rietveld…' : 'Le Bail fit…', disabled: quick.busy }] : []),
    ];
    if (!items.length) return null;
    const onClick = ({ key }) => {
      if (key === 'view') setPlotId(link.sel);
      if (key === 'lebail') setLeBailOpen({ initial: row.phase });
      if (key === 'refit') Modal.confirm({ title: 'Remove phase and refine?', content: 'Creates a new version; current fit is kept.',
        okText: 'Refine as new version', cancelText: 'Cancel', onOk: () => runQuick(removeManyRequest([row.phase], displayedPhases, symbolOf)) });
    };
    return <Dropdown trigger={['click']} menu={{ items, onClick }}>
      <Button size="small" icon={<EllipsisOutlined />} aria-label="Phase actions" />
    </Dropdown>;
  };

  // A click only changes the selection, never the layout: opening or closing the drawer here
  // would resize the plot under the cursor between the click and the next Shift+click. The
  // drawer opens with "Add phase for these peaks" (and an open drawer follows the selection).
  const onPeakClick = (peak, shift) => {
    const next = updatePeakSelection(peaksRef.current, peak, { shift });
    setPeaks(next);
    if (!next.length) setPreview(null);
  };
  const [suggestionCount, setSuggestionCount] = React.useState(0);
  const clearPeaks = () => { setPeaks([]); setPreview(null); setDrawerOpen(false); };
  const addCandidate = candidate => {
    setDrawerOpen(false);
    setPreview(null);
    runQuick({
      phases: [{ ref: candidate.ref, source: candidate.source }], origin: 'add_peak_search',
      label: addedLabel(candidate.formula || formulaOfPhase(candidate.ref),
        { symbol: candidate.spacegroup_symbol ?? symbolOf(candidate.ref), number: candidate.spacegroup_number, ref: candidate.ref },
        { displayedPhases, versions: store.versions }),
    });
  };
  // A quick check is changed only through "Refine all phases"; the drawer stays closed on it.
  const drawerShown = drawerOpen && plot_id !== undefined && !quickCheck;
  const structureShown = structureOpen && plot_id !== undefined && !quickCheck;
  const sideShown = drawerShown || structureShown;
  const peakClicksOn = quickShown && !quickCheck;

  const options = [
    'best',
    ...data.all_results.flatMap((result, index) => [result.source_index ?? index, ...referenceVariants(result).map(m => m.source_index)]),
    ...store.versions.filter(item => item.version > 1).map(item => `version:${item.version}`),
  ];
  const keyContext = React.useRef({});
  keyContext.current = { options, current: currentSel, phaseGroups, peakSelectionCount: peaks.length, helpOpen, drawerOpen: sideShown };
  useKeyboardShortcuts(plot_id !== undefined && !compare, keyContext, {
    select: action => setPlotId(action.value === 'best' ? null : action.value),
    'toggle-phase': action => plotRef.current?.togglePhase(action.name),
    reset: () => plotRef.current?.reset(),
    'fit-y': () => plotRef.current?.toggleFitY(),
    help: () => setHelpOpen(true),
    'close-help': () => setHelpOpen(false),
    'close-drawer': () => { setDrawerOpen(false); setStructureOpen(false); },
    'clear-peaks': clearPeaks,
    close: () => setPlotId(undefined),
  });
  const selectOptions = selectOptionGroups(data.all_results, store.versions);
  const [backgroundOpen, setBackgroundOpen] = React.useState(false);
  const [controlsOpen, setControlsOpen] = React.useState(false); // Refine > Refinement controls…
  const [paramsOpen, setParamsOpen] = React.useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 1280 : true));
  // Background curve editor on the plot: {anchors, selected, series, lo, hi, excluded} or null.
  const [curveEdit, setCurveEdit] = React.useState(null);
  React.useEffect(() => setCurveEdit(null), [plot_id]);
  const manualBackground = versionData?.background?.mode === 'manual' ? versionData.background : null;
  const startCurveEdit = () => {
    const params = (versionNumber ? versionData?.refinement_params : data.additional_search_options?.refinement_params) || {};
    const excluded = [...excludedRanges, ...(versionData?.background?.excluded_ranges || [])];
    loadPlot(task_id, plot_id).then(plot => {
      const series = fitSeries(plot);
      if (!series?.x.length) { message.error('No background curve available for this fit.'); return; }
      const lo = Number.isFinite(params.wmin) ? params.wmin : series.x.reduce((a, b) => Math.min(a, b));
      const hi = Number.isFinite(params.wmax) ? params.wmax : series.x.reduce((a, b) => Math.max(a, b));
      // A manual fit is edited from its own anchors; otherwise the start follows the refined background.
      const anchors = manualBackground?.anchors || seedAnchors({ ...series, lo, hi, excluded });
      setCurveEdit({ anchors, selected: null, series, lo, hi, excluded });
    }).catch(error => message.error(error.message));
  };
  const editAnchors = React.useMemo(() => (curveEdit ? {
    anchors: curveEdit.anchors,
    selected: curveEdit.selected,
    onChange: anchors => setCurveEdit(previous => previous && { ...previous, anchors }),
    onAdd: point => setCurveEdit(previous => {
      if (!previous) return previous;
      const anchors = addAnchor(previous.anchors, point);
      return { ...previous, anchors, selected: anchors.findIndex(item => item[0] === point[0]) };
    }),
    onRemove: index => setCurveEdit(previous => previous && { ...previous, anchors: removeAnchor(previous.anchors, index), selected: null }),
    onSelect: index => setCurveEdit(previous => previous && { ...previous, selected: index }),
    blocked: x => x < curveEdit.lo || x > curveEdit.hi || curveEdit.excluded.some(([a, b]) => a < x && x < b),
  } : null), [curveEdit]);
  const curveError = curveEdit ? anchorError(curveEdit.anchors, curveEdit) : null;
  const curveWarningList = React.useMemo(() => (curveEdit ? curveWarnings({ ...curveEdit.series, ...curveEdit }) : []), [curveEdit]);
  const curveEditing = Boolean(curveEdit);
  React.useEffect(() => {
    if (!curveEditing) return undefined;
    const onKey = event => {
      if (event.key !== 'Delete' || event.target?.closest?.('input, textarea, [contenteditable="true"]')) return;
      setCurveEdit(previous => (previous && previous.selected !== null
        ? { ...previous, anchors: removeAnchor(previous.anchors, previous.selected), selected: null } : previous));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [curveEditing]);
  const submitCurve = () => {
    const { anchors } = curveEdit;
    // The editor stays open until the new version is shown (plot_id effect), so a failed run keeps the edits.
    runQuick({ phases: [], background: { anchors, interpolation: 'pchip' }, origin: 'background', label: anchorLabel(anchors) });
  };
  const resetCurve = () => {
    setCurveEdit(null);
    runQuick({ phases: [], background: { degree: null }, origin: 'background', label: 'Background: automatic' });
  };
  // Nothing adopted yet and a full version fits better than v1: point at it (the choice stays the user's).
  const betterVersion = adoptedSel !== null ? null : store.versions.filter(item => item.version > 1 && item.refine_mode !== 'fast'
    && Number(item.rwp) < Number(store.versions[0]?.rwp)).sort((x, y) => x.rwp - y.rwp)[0] || null;
  // Candidate rows numbered by search rank; the best one is the automatic fit (selection null = v1).
  const v1Index = data.all_results.findIndex(other => other.rwp === data.final_result?.rwp);
  const candidateRows = data.all_results.map((item, index) => ({ ...item, candidate_number: index + 1,
    source_index: item.source_index ?? index, sel: index === v1Index ? null : (item.source_index ?? index),
    // v1's tray counts the cautions its Cautions list shows (the final fit adds task-level ones, e.g. references_unavailable).
    ...(index === v1Index && Array.isArray(data.final_result?.cautions) ? { cautions: data.final_result.cautions } : {}) }));
  // A phase (formula and space group) keeps one compartment colour in every tray; two database
  // records of one compound in a fit get different fills.
  const identityKey = phase => { const parsed = parsePhaseReference(phase); return `${tidyFormula(parsed.formula)}:${parsed.spaceGroup}`; };
  const keyOfPhase = fillKeys([
    ...candidateRows.map(row => ({ phases: row.highlighted_phases || [], weights: row.weight_percent || {} })),
    ...store.versions.map(item => ({ phases: item.phases || [], weights: item.weight_percent || {} })),
  ], identityKey);
  const trayKey = phase => keyOfPhase.get(phase) ?? identityKey(phase);
  const trayFills = fillIndex([...candidateRows.flatMap(row => (row.highlighted_phases || []).map(trayKey)),
    ...store.versions.flatMap(item => (item.phases || []).map(trayKey))]);
  // The plot draws each phase in its tray colour (darker line of the same hue).
  const phaseColor = phase => trayLine(trayFills.get(trayKey(phase)));
  const mineralOf = phase => COMMON_PHASES[identityKey(phase)]?.name || null;
  const databaseSymbolOf = phase => referenceMetadata[phase]?.database_spacegroup_symbol || symbolOf(phase);
  // Legend entries and Bragg rows read like the trays: "Fe2O3, R-3c (35.89 wt%)", with the database
  // record where a formula and space group repeat ("ZrO2, P2₁/c, COD 1010912 (1.24 wt%)").
  const phaseLegend = traces => {
    const phases = [...new Set((traces || []).filter(trace => trace?.meta === 'phase-profile' && trace.legendgroup).map(trace => trace.legendgroup))];
    return (traces || []).map(trace => {
      if (!['phase-profile', 'reflection'].includes(trace?.meta) || !trace.legendgroup || typeof trace.name !== 'string') return trace;
      const [, weight = ''] = /( \([^()]*wt%\))?$/.exec(trace.name);
      const label = distinctPhaseLabel(trace.legendgroup, phases.length ? phases : [trace.legendgroup], databaseSymbolOf)
        .replace(/^[^·,]+/, formula => formula.replace(/(\d+(?:\.\d+)?)/g, '<sub>$1</sub>'));
      return { ...trace, name: `${label}${weight}` };
    });
  };
  // Labels of the displayed fit's phases (Peaks tab, cautions, clean-up), as in the legend.
  const labelIn = phases => name => distinctPhaseLabel(name, phases, databaseSymbolOf);
  const isAdoptedRow = row => adoptedSel !== null && (row.sel === adoptedSel || (row.sel === null && adoptedSel === 'best'));
  const defaultSel = adoptedSummary ? adoptedSel : null;
  const shownSel = previewSel !== undefined ? previewSel : defaultSel;
  shownSelRef.current = shownSel;
  // Everything under the trays (verdict, phases, cautions, details) describes the fit picked
  // above, the adopted one by default; adopting stays a separate, explicit step.
  const summary = findSummary(shownSel ?? 'best') || adoptedSummary || data.final_result;
  const shownParsed = shownSel === null ? null : parseSelection(shownSel);
  const shownVersionNumber = shownParsed && typeof shownParsed === 'object' ? shownParsed.version : null;
  const shownStandard = shownVersionNumber
    ? versionDetails[shownVersionNumber]?.internal_standard
    : (shownSel === null ? (bestStandard !== undefined ? bestStandard : data.internal_standard) : (summary?.internal_standard ?? null));
  const shownLabel = selectionLabel(shownSel ?? 'best', { versions: store.versions, all_results: data.all_results }).split(' — ')[0];
  const shownIsAdopted = adoptedSel !== null && (shownSel === adoptedSel || (shownSel === null && adoptedSel === 'best'));
  const summaryHeading = `Phases (${shownLabel}${shownIsAdopted ? ', adopted' : ''})`;
  const shownRwp = shownSel === null ? data.final_result?.rwp
    : typeof shownSel === 'number' ? candidateRows.find(row => row.sel === shownSel)?.rwp
      : store.versions.find(item => `version:${item.version}` === shownSel)?.rwp;
  const otherCandidate = data.all_results.length > 1
    ? (data.all_results.find((_, idx) => idx !== v1Index) ?? data.all_results[1])
    : null;
  const otherVersion = store.versions.find(item => item.version > 1);
  const firstOtherCandidate = otherCandidate
    ? (otherCandidate.source_index ?? data.all_results.indexOf(otherCandidate))
    : (otherVersion ? `version:${otherVersion.version}` : null);
  // "Compare…" in the fit view: a version against the fit its deltas use, a candidate against
  // the best fit, the best fit against the next candidate. Overlays the fit view.
  const compareFromFit = plot_id === undefined ? null
    : versionNumber ? { a: effectiveBase ?? comparisonBase('best', store.versions, versionNumber), b: currentSel }
      : plot_id === null ? (firstOtherCandidate === null ? null : { a: 'best', b: firstOtherCandidate })
        : { a: 'best', b: currentSel };
  const reportBlocked = review.loading || review.error ? 'unavailable' : review.dirty ? 'save the review first' : null;
  const downloadZip = () => downloadResultArchive(task_id)
    .then(() => message.success('Result ZIP downloaded.'))
    .catch(error => message.error(error.message || 'Could not download the result.'));
  const searchSummary = data.search_summary || {};
  const excludedRanges = data.additional_search_options?.refinement_params?.excluded_ranges || [];
  const hasBanner = Boolean(summary?.confidence?.overall?.level);
  const addPhaseTip = quickCheck ? REFINE_ALL_FIRST
    : suggestionCount ? `${suggestionCount} candidate match${suggestionCount === 1 ? '' : 'es'} for unexplained peaks` : null;
  // The fit the page describes, by its short code ("v3", "C2"), as named in the banner and the headings.
  const shownCode = selectionCode(shownSel, store.versions, data.all_results);
  const shownPhases = summary.highlighted_phases || summary.phases || [];
  // How server prose about one fit is worded on the page: one space-group format, records of repeated phases.
  const fitContext = fit => ({
    phases: fit?.highlighted_phases || fit?.phases || [], symbolOf: databaseSymbolOf, details: fit?.phase_details || {},
    confidence: fit?.confidence?.phases || {},
    symbols: Object.values(fit?.phase_metadata || {}).flatMap(item => [item?.spacegroup_symbol, item?.database_spacegroup_symbol]).filter(Boolean),
  });
  const formatFor = fit => { const context = fitContext(fit); return text => cautionDisplay(text, context); };
  const summaryFormat = formatFor(summary);
  const workspaceFormat = formatFor(displayedResult);
  const workspaceAdopted = adoptedSel !== null && formatSelection(currentSel) === formatSelection(adoptedSel);
  const rwpRow = deltaRows.find(row => row.key === 'rwp');
  const sidebarRwpDelta = React.useMemo(() => {
    if (!versionNumber) return null;
    if (rwpRow && rwpRow.a !== null && rwpRow.b !== null && rwpRow.delta !== null) {
      return { a: rwpRow.a, b: rwpRow.b, delta: rwpRow.delta };
    }
    const verItem = store.versions.find(item => item.version === versionNumber);
    const nextRwp = Number(verItem?.rwp);
    const baseSel = availableComparisonBase(verItem?.origin?.base ?? 'best', store.versions, versionNumber);
    const baseParsedLocal = parseSelection(baseSel);
    const prevRwp = baseParsedLocal === 'best'
      ? Number(data.final_result?.rwp)
      : typeof baseParsedLocal === 'number'
        ? Number(candidateSummary(baseParsedLocal)?.rwp)
        : Number(store.versions.find(item => item.version === baseParsedLocal?.version)?.rwp);
    if (!Number.isFinite(prevRwp) || !Number.isFinite(nextRwp)) return null;
    return { a: prevRwp, b: nextRwp, delta: nextRwp - prevRwp };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versionNumber, rwpRow, store.versions, data.final_result, data.all_results]);
  const showParams = paramsOpen && quickShown && Boolean(displayedResult) && !sideShown && !curveEdit;
  const sidebarResetKey = `${currentSel}|${versionData ? 'v' : 'n'}|${displayedPhases.join(',')}|${displayedLeBail.join(',')}|${baseDegree ?? ''}|${manualBackground ? 'm' : ''}|${JSON.stringify(versionData?.controls || null)}`;
  // Cautions that name a removable phase: one click per phase, or one "Clean up model" run (semi-automatic).
  const remediesOf = fit => cautionRemedies(fit?.cautions, { weights: fit?.weight_percent || {}, confidence: fit?.confidence?.phases || {},
    phases: fit?.highlighted_phases || fit?.phases || [] });
  const removeBlocked = quick.busy ? 'Refinement running' : null;
  const removeFrom = (sel, phases) => (quickShown && !isQuickCheck(store.versions, sel)
    ? names => runQuick({ ...removeManyRequest(names, phases, databaseSymbolOf), base: sel ?? 'best' }, { base: sel ?? 'best' }) : null);
  const minRwp = Math.min(...data.all_results.map(item => Number(item.rwp)).filter(Number.isFinite));
  // The wt% spread is over the near-best candidates: shown only under a fit that is one of them.
  const spreadShown = !summary.weights_relative && typeof shownSel !== 'string' && Number(shownRwp) <= minRwp * NEAR_RWP_RATIO;
  const savedMeta = savedReview.saved || {};
  const adoptedText = adoptedSel === null ? null : [selectionCode(adoptedSel, store.versions, data.all_results),
    [dayOf(savedMeta.adopted_at) || (dayOf(savedMeta.updated_at) && `saved ${dayOf(savedMeta.updated_at)}`), savedMeta.adopted_by && `by ${savedMeta.adopted_by}`]
      .filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const copyPhaseTable = fit => async () => {
    const done = await copyText(phaseTableTsv(fit?.highlighted_phases || fit?.phases || [], { details: fit?.phase_details, symbolOf: databaseSymbolOf }));
    if (done) message.success('Phase table copied (TSV).');
    else message.error('Failed to copy phase table.');
  };
  // Beside a Le Bail phase the fractions are normalised over the Rietveld phases only: said so.
  const amountText = row => (row?.le_bail ? 'Le Bail' : row?.weight_percent == null ? '—'
    : `${weightText(row.weight_percent, row.weight_esd_percent)} wt%${summary.weights_relative ? ' (relative)' : ''}`);

  const quality = summary?.fit_quality;
  const sigUnexplained = significantPeaks(summary?.peak_diagnostics).length;
  const summaryQualityDetails = quality ? [
    `Rp ${formatMetric(quality.rp)}%`, `Rexp ${formatMetric(quality.rexp)}%`, `χ² ${formatMetric(quality.chi_squared)}`,
    `2θ ${formatMetric(quality.two_theta_min)}–${formatMetric(quality.two_theta_max)}°`,
    `${quality.data_points ?? '—'} points, ${quality.iterations ?? '—'} iterations`,
  ].join('\n') : '';
  const dwVal = Number(quality?.durbin_watson);
  const dwWarn = Number.isFinite(dwVal) && dwVal < 1;
  const summaryMetrics = (quality || summary?.confidence?.sample_displacement || sigUnexplained > 0) ? (
    <span className="dara-kpi-group">
      {quality ? <>
        <Tooltip title={<div style={{ whiteSpace: 'pre-line' }}>{summaryQualityDetails}</div>}>
          <span className="dara-kpi-chip">
            <span className="dara-kpi-chip-label">Rwp</span>
            <span className="dara-kpi-chip-value">{formatMetric(quality.rwp)}%</span>
          </span>
        </Tooltip>
        <Tooltip title="Goodness of fit (Rwp / Rexp)">
          <span className="dara-kpi-chip">
            <span className="dara-kpi-chip-label">GOF</span>
            <span className="dara-kpi-chip-value">{formatMetric(quality.gof)}</span>
          </span>
        </Tooltip>
        <Tooltip title="Durbin–Watson statistic (ideal ≈ 2; < 1 indicates correlated residuals)">
          <span className="dara-kpi-chip" style={dwWarn ? { background: 'var(--dara-review-bg)', borderColor: 'var(--dara-review-border)' } : undefined}>
            <span className="dara-kpi-chip-label" style={dwWarn ? { color: 'var(--dara-review)' } : undefined}>DW</span>
            <span className="dara-kpi-chip-value" style={dwWarn ? { color: 'var(--dara-review)' } : undefined}>{formatMetric(quality.durbin_watson)}</span>
          </span>
        </Tooltip>
      </> : null}
      <DisplacementTag confidence={summary?.confidence} />
      {sigUnexplained > 0 ? (
        <Tooltip title={<div style={{ whiteSpace: 'pre-line' }}>{unexplainedTooltipLines(summary?.peak_diagnostics).join('\n') || 'Unexplained peaks'}</div>}>
          <span className="dara-kpi-chip" style={{ background: 'var(--dara-review-bg)', borderColor: 'var(--dara-review-border)' }}>
            <span className="dara-kpi-chip-label" style={{ color: 'var(--dara-review)' }}>Unexplained</span>
            <span className="dara-kpi-chip-value" style={{ color: 'var(--dara-review)' }}>{sigUnexplained}</span>
          </span>
        </Tooltip>
      ) : null}
    </span>
  ) : null;
  const summaryPhases = shownPhases.length ? shownPhases.map(name => (
    <span key={name} className="dara-result-phase">
      <i aria-hidden="true" style={{ background: trayFills.get(trayKey(name)) }} />
      <span><ChemicalFormula formula={labelIn(shownPhases)(name)} /></span>
      <span className="dara-num">{amountText(summary.phase_details?.[name])}</span>
    </span>
  )) : null;
  const shownQuickCheck = isQuickCheck(store.versions, shownSel ?? 'best');
  const shownNotAdoptable = Boolean(shownVersionNumber) && store.versions.find(item => item.version === shownVersionNumber)?.adoptable === false;
  const summaryAdoption = <>
    <span>{adoptedText ? <>Adopted: {adoptedText}</> : 'Not adopted yet'}</span>
    {candidateRows.length <= 1 && !shownQuickCheck ? (
      <Tooltip title={shownNotAdoptable && !shownIsAdopted ? 'Cannot adopt: undetermined lattice parameter' : 'Set as adopted fit (saves notes)'}>
        <span>
          <Button size="small" disabled={review.loading || !!review.error || review.saving || (shownNotAdoptable && !shownIsAdopted)}
            loading={review.saving} onClick={() => review.save(shownSel === null ? 'best' : shownSel)}>
            {shownIsAdopted ? 'Adopted' : 'Adopt'}
          </Button>
        </span>
      </Tooltip>
    ) : null}
    <a href="#phase-table">Phases</a>
  </>;
  const activeFitTab = displayedResult && fitTab === 'structure' && !structurePhases(displayedResult.phase_details).length ? 'phases' : fitTab;
  const searchOptionsSummary = searchOptionsText(data.additional_search_options);

  if (!summaryPending) summaryShown.current = true;
  else return <SpinContainer><Spin size='large' tip='Loading results…' /></SpinContainer>;

  return (
    <>
      <TaskTitle taskId={task_id} name={data.sample || data.task_label} series={data.series} context={sampleList}>
        <Tooltip title="Uses adopted fit (or best fit)" placement="left">
          <span><DownloadMenu taskId={task_id} reportBlocked={reportBlocked}
            onFigure={() => setFigureTarget({ selection: undefined, zoomRange: inlinePlotRef.current?.getZoomRange?.() ?? null })}
            extraItems={[
            { key: 'csv', label: <a href={`${URL}/task/${task_id}/table.csv`}>Table (CSV)</a> },
            { key: 'zip', label: 'All results (ZIP)', onClick: downloadZip },
          ]} /></span>
        </Tooltip>
        <Button href={`/?clone_task=${task_id}`}>Rerun</Button>
        <TaskMoreMenu onDelete={onDelete} taskId={task_id} />
      </TaskTitle>
      <Divider style={{ margin: '10px 0' }} />
      {data.identified_from ? <p className="dara-ident-summary" style={{ margin: '-4px 0 8px' }}>
        <span>{'Refined from the identification '}<a href={`/task/?id=${data.identified_from}`}>{`Task ${data.identified_from}`}</a></span>
        <span aria-hidden="true">·</span>
        <PhaseAgreement taskId={task_id} otherKind="Identification" deps={data.identified_from} bare /></p> : null}
      {hasBanner ? (
        <ConfidenceBanner confidence={summary?.confidence} format={summaryFormat}
          subject={`${shownCode}${shownIsAdopted ? ' (adopted)' : ''}`}
          metrics={summaryMetrics}
          phases={summaryPhases}
          adoption={summaryAdoption}
          action={sigUnexplained > 0
            ? <Button size="small" icon={<SearchOutlined />} onClick={() => { openDrawerWithFit.current = true; setPlotId(shownSel); }}>
              Search unexplained peaks
            </Button> : null} />
      ) : (
        <section className="dara-result-line" aria-label={`Phases and amounts of ${shownCode}`}>
          <span className="dara-result-fit"><span className="dara-code">{shownCode}</span></span>
          {summaryMetrics}
          {summaryPhases}
          <span className="dara-result-meta">{summaryAdoption}</span>
        </section>
      )}
      {candidateRows.length > 1 ? <>
        {/* The candidate phase sets are listed when multiple candidates exist; a row click shows its fit below. */}
        <ResultTitleContainer>
          <h3 style={{ marginTop: 8, marginBottom: 0 }}>{`Candidates (${candidateRows.length})`}</h3>
          <Button disabled={firstOtherCandidate === null}
            // A is the adopted fit (or v1); B is the fit shown in the plot, else the next candidate.
            onClick={() => { const base = adoptedSel ?? 'best'; const shown = shownSel ?? 'best';
              setCompare({ a: base, b: shown !== base ? shown : firstOtherCandidate }); }}>Compare fits</Button>
        </ResultTitleContainer>
        <Table size="small" pagination={false} scroll={{ x: 'max-content' }} tableLayout="auto" style={{ marginTop: 4, marginBottom: 12 }}
          rowKey="source_index"
          dataSource={candidateRows}
          // A row click shows that candidate's fit in the plot below (buttons keep their own action).
          onRow={row => ({ onClick: event => { if (!event.target.closest('button, a')) setPreviewSel(row.sel); },
            onKeyDown: event => { if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) { event.preventDefault(); setPreviewSel(row.sel); } },
            tabIndex: 0, 'aria-current': row.sel === shownSel ? 'true' : undefined, style: { cursor: 'pointer' }, title: 'Show this fit in the plot' })}
          rowClassName={row => (row.sel === shownSel ? 'dara-row-shown' : '')}
          columns={[
            { title: 'Tray', dataIndex: 'candidate_number', className: 'dara-tray-code', render: (n, row) => <Space size={4} direction="vertical">
              <span className="dara-code">{`C${n}`}{row.sel === null ? <span className="dara-code-sub">v1</span> : null}</span>
              {isAdoptedRow(row) ? <span className="dara-adopted-mark">Adopted</span> : null}
            </Space> },
            // The tray: compartments sized by wt% (always 100 % wide), labelled inside when there is
            // room; the database record and the other matching records are in each one's tooltip.
            { title: 'Composition (wt%)', render: (_, row) => {
              const segments = compositionSegments(row.highlighted_phases || [], row.weight_percent);
              const narrow = segments.filter(seg => seg.share < 16);
              const tipOf = (phase, slot) => {
                const others = [...new Set((row.phases?.[slot] || []).filter(other => other !== phase))];
                return [...(mineralOf(phase) ? [mineralOf(phase)] : []), phaseRecordLine(phase, symbolOf(phase)),
                  ...(others.length ? [`${others.length} other matching record${others.length === 1 ? '' : 's'}:`, ...others.slice(0, 8).map(other => phaseRecordLine(other, symbolOf(other)))] : [])];
              };
              const wtText = seg => (seg.wt === null ? 'wt% n/a' : Number(seg.wt).toFixed(1));
              // Two records of one compound in this tray: each named by its record.
              const repeatedInRow = phase => segments.filter(other => identityKey(other.phase) === identityKey(phase)).length > 1;
              return <div className="dara-tray">
                <div className="dara-tray-bar">
                  {/* A compartment too narrow for its label is a keyboard stop too: focus shows the same tooltip. */}
                  {segments.map((seg, slot) => <Tooltip key={seg.phase} placement="topLeft" mouseEnterDelay={0.2} trigger={['hover', 'focus']}
                    title={<div>{[`${wtText(seg)}${seg.wt === null ? '' : ' wt%'}`, ...tipOf(seg.phase, slot)].map(line => <div key={line}>{line}</div>)}</div>}>
                    <div className="dara-tray-cell" style={{ width: `${seg.share}%`, background: trayFills.get(trayKey(seg.phase)) }}
                      {...(seg.share < 16 ? { tabIndex: 0, role: 'img', 'aria-label': `${phaseRecordLine(seg.phase, symbolOf(seg.phase))}, ${wtText(seg)}${seg.wt === null ? '' : ' wt%'}` } : {})}>
                      {seg.share >= 16 ? <>
                        <span className="dara-tray-name"><PhaseIdentity reference={seg.phase} metadata={row.phase_metadata?.[seg.phase]} compact showDatabaseId={repeatedInRow(seg.phase)} /></span>
                        <span className="dara-num">{wtText(seg)}</span>
                      </> : null}
                    </div>
                  </Tooltip>)}
                </div>
                {narrow.length ? <div className="dara-tray-rest">{narrow.map(seg => <span key={seg.phase}>
                  <i style={{ background: trayFills.get(trayKey(seg.phase)) }} />
                  <PhaseIdentity reference={seg.phase} metadata={row.phase_metadata?.[seg.phase]} compact showDatabaseId={repeatedInRow(seg.phase)} />
                  <span className="dara-num">{wtText(seg)}</span>
                </span>)}</div> : null}
              </div>;
            } },
            { title: <Tooltip title="Weighted-profile R-factor (Rwp)"><span>Rwp (%)</span></Tooltip>, dataIndex: 'rwp', className: 'dara-num', sorter: (a,b) => a.rwp-b.rwp, defaultSortOrder: 'ascend', render: (value,row) => <>{formatMetric(value)}
              {/* Only the exception is marked: a screening fit (restricted range, fast) is not a final number. */}
              {row.is_final_refined ? null : <Tooltip title={screeningCardTooltip(row, data.final_result)}><Tag style={{ marginLeft: 6 }}>Screening</Tag></Tooltip>}</> },
            { title: <Tooltip title="Goodness of fit (Rwp / Rexp)"><span>GOF</span></Tooltip>, className: 'dara-num', sorter: (a,b) => (a.fit_quality?.gof ?? Infinity)-(b.fit_quality?.gof ?? Infinity), render: (_,row) => formatMetric(row.fit_quality?.gof) },
            { title: 'Unexplained', className: 'dara-num', sorter: (a,b) => missingCell(a.peak_diagnostics).sortValue-missingCell(b.peak_diagnostics).sortValue, render: (_,row) => missingCell(row.peak_diagnostics).text },
            { title: 'Cautions',
              sorter: (a,b) => cautionSortValue(a.cautions)-cautionSortValue(b.cautions),
              render: (_,row) => {
                const counts = countCautions(row.cautions);
                if (!counts) return '—';
                return <Tooltip title={<div style={{ whiteSpace: 'pre-line' }}>{counts.total ? cautionTooltip(row.cautions) : 'No automated cautions.'}</div>}>
                  <Tag color={cautionTagColor(row.cautions)}>{counts.total}</Tag>
                </Tooltip>;
              } },
            // Shown only when the candidates differ; the same level everywhere is the banner's verdict.
            ...(new Set(candidateRows.map(row => row.confidence?.overall?.level)).size > 1 ? [{ title: 'Confidence',
              sorter: (a,b) => levelRank(a.confidence?.overall?.level)-levelRank(b.confidence?.overall?.level),
              render: (_,row) => <OverallTag confidence={row.confidence} short /> }] : []),
            { title: 'Actions', render: (_,row) => <Space size="small">
              <Button size="small" icon={<LineChartOutlined />} onMouseEnter={() => preloadPlot(task_id, row.sel)} onFocus={() => preloadPlot(task_id, row.sel)} onClick={() => setPlotId(row.sel)}>Open</Button>
              <Tooltip title="Set as adopted fit (saves notes)">
                <span><Button size="small" disabled={review.loading || !!review.error || review.saving}
                  onClick={() => review.save(row.sel === null ? 'best' : row.sel)}>{isAdoptedRow(row) ? 'Adopted' : 'Adopt'}</Button></span>
              </Tooltip>
              <Tooltip title="Download (ZIP)"><DownloadButton taskId={task_id} resultIndex={row.source_index} size="small" icon={<DownloadOutlined />} aria-label={`Download candidate ${row.candidate_number}`} /></Tooltip>
            </Space> },
          ]} />
      </> : null}
      {/* The fit of the tray picked above, drawn on the page; the workspace adds the editing tools. */}
      {plot_id === undefined ? <section aria-label="Fit plot" className="dara-inline-fit">
        <div className="dara-inline-fit-head">
          <Space size="small" wrap>
            <Text strong>{selectionLabel(shownSel ?? 'best', { versions: store.versions, all_results: data.all_results }).split(' — Rwp')[0]}</Text>
            {Number.isFinite(Number(shownRwp)) ? <Text type="secondary" className="dara-num">{`Rwp ${formatMetric(shownRwp)} %`}</Text> : null}
            {shownIsAdopted ? <span className="dara-adopted-mark">Adopted</span> : null}
            {/* Viewing another fit: the whole page follows it; one click returns to the default. */}
            {shownSel !== defaultSel ? <Button type="link" size="small" style={{ padding: 0 }} onClick={() => setPreviewSel(undefined)}>
              {adoptedSummary ? 'Show the adopted fit' : 'Show v1'}</Button> : null}
          </Space>
          {betterVersion ? <Text type="secondary">
            {/* Rwp alone favours more parameters: GOF and the caution count go with it. */}
            {`v${betterVersion.version}: Rwp ${formatMetric(betterVersion.rwp)} % vs ${formatMetric(store.versions[0]?.rwp)} %, GOF ${formatMetric(betterVersion.gof)} vs ${formatMetric(store.versions[0]?.gof)}${betterVersion.cautions_count ? `, ${betterVersion.cautions_count} caution${betterVersion.cautions_count === 1 ? '' : 's'}` : ''}. `}
            <Button type="link" size="small" style={{ padding: 0 }} onClick={() => setPreviewSel(`version:${betterVersion.version}`)}>Show</Button>
          </Text> : null}
          <Button type="primary" icon={<LineChartOutlined />} onClick={() => setPlotId(shownSel)}>Open fit workspace</Button>
        </div>
        <RefinementPlot ref={inlinePlotRef} task_id={task_id} plot_id={shownSel} excludedRanges={excludedRanges} height={420} compact phaseColor={phaseColor} phaseLegend={phaseLegend}
          unexplained={countedUnexplained(summary?.peak_diagnostics)} />
      </section> : null}
      <FitCautions cautions={summary.cautions} besideBanner={hasBanner} bannerReasons={reasonsText(summary?.confidence?.overall)} showHidden
        fit={fitContext(summary)} remedies={remediesOf(summary)} onRemove={removeFrom(shownSel, shownPhases)} removeBlocked={removeBlocked}
        labelOf={labelIn(shownPhases)} />
      <div className="dara-section-head" id="phase-table">
        <h3>{summaryHeading}</h3>
        <Tooltip title="Copy as TSV (phase, space group, wt%, ± e.s.d.)">
          <Button size="small" icon={<CopyOutlined />} onClick={copyPhaseTable(summary)}>Copy phase table</Button>
        </Tooltip>
      </div>
      <PhaseRefinementTable phases={shownPhases} metadata={summary.phase_metadata} details={summary.phase_details} confidence={summary.confidence}
        spread={spreadShown ? weightSpread(data.all_results) : null} weightsRelative={Boolean(summary.weights_relative)} format={summaryFormat} />
      {/* The known-phase outcomes describe the automatic fit (v1), not a previewed/adopted candidate or version. */}
      <KnownPhaseNotes data={data} style={shownSel !== null ? { display: 'none' } : undefined} />
      <InternalStandardCard taskId={task_id} renderPhase={renderReference}
        block={shownStandard}
        onSaved={next => { setBestStandard(next); setVersionDetails({}); }} />
      <VersionsPanel taskId={task_id} store={store} review={review} adoptedSel={adoptedSel} analysisMode={data.analysis_mode}
        onView={setPlotId} onPreview={setPreviewSel} shownSel={shownSel} onCompare={(a, b) => setCompare({ a, b })} symbolOf={symbolOf} onRefineAll={quickShown ? refineAll : null} refineBusy={quick.busy}
        extra={quickShown && quick.job ? <QuickRefineProgress job={quick.job} onCancel={quick.cancel} onDismiss={quick.dismiss} /> : null} />
      <div className="dara-task-footer-grid">
        <ReviewPanel data={data} review={review} versions={store.versions} />
        <section aria-label="Run details" className="dara-panel">
          <h3 style={{ margin: '0 0 10px', fontSize: 'var(--dara-font-14)', fontWeight: 600 }}>Run details</h3>
          <Descriptions className="dara-details-list" column={1} size="small">
            <Descriptions.Item label="Pattern file">{data.task_label}</Descriptions.Item>
            <Descriptions.Item label="Analysis mode">{ANALYSIS_MODE[data.analysis_mode] || data.analysis_mode || (data.use_rxn_predictor ? "Reaction check" : ANALYSIS_MODE.elemental)}</Descriptions.Item>
            <Descriptions.Item label="Run">
              {runText(data.start_time, null)}
              {searchSummary.stopped_early ? <Tag color="gold" style={{ marginLeft: 8 }}>{`Stopped at time limit (${STOP_STAGE_LABEL[searchSummary.stopped_at_stage] || 'search'})`}</Tag> : null}
            </Descriptions.Item>
            <Descriptions.Item label="Peak diagnostics">
              <PeakDiagnosticTags diagnostics={summary.peak_diagnostics} />
            </Descriptions.Item>
            {/* A passed mass balance is one quiet line (the report states it); a failed one is in the summary above. */}
            {summary.mass_balance?.status === 'evaluated' && summary.mass_balance.expected_ratio ? <Descriptions.Item label="Mass balance">
              {`${summary.mass_balance.level === 'ok' ? 'Agrees' : 'Differs'}: expected ${summary.mass_balance.expected_ratio}, refined ${summary.mass_balance.observed_ratio}`}
            </Descriptions.Item> : null}
          </Descriptions>
          <details style={{ marginTop: 10 }}>
            <summary>Analysis settings</summary>
            <Descriptions className="dara-details-list" column={1} size="small" style={{ marginTop: 8 }}>
              {data.temperature ? <Descriptions.Item label="Temperature">{data.temperature}</Descriptions.Item> : null}
              {data.use_rxn_predictor ? <Descriptions.Item label="Reaction network">Yes</Descriptions.Item> : null}
              {(data.elements || []).length ? <Descriptions.Item label="Elements">{data.elements.join(', ')}</Descriptions.Item> : null}
              <Descriptions.Item label="Reference databases">{(data.candidate_sources || []).map(source => source.toUpperCase()).join(' + ') || "Uploaded CIFs"}</Descriptions.Item>
              <Descriptions.Item label="Candidate CIFs">{data.candidate_summary?.after ?? "Unknown"}
                <ScreeningTags candidateSummary={data.candidate_summary} />
              </Descriptions.Item>
              {(data.precursors || []).length ? <Descriptions.Item label={FORMULA_LABEL[data.analysis_mode] || 'Expected formulas'}>{data.precursors.join(', ')}</Descriptions.Item> : null}
              {searchOptionsSummary ? <Descriptions.Item label="Search options">{searchOptionsSummary}</Descriptions.Item> : null}
              {backgroundText(data.final_result?.background) ? <Descriptions.Item label="Background polynomial terms">
                {backgroundText(data.final_result.background)}</Descriptions.Item> : null}
              {excludedRanges.length ? <Descriptions.Item label="Excluded 2θ">
                <Tooltip title="Shaded in the fit plot; omitted from fitting">
                  <span>{excludedRanges.map(([lo, hi]) => `${lo}–${hi}°`).join(', ')}</span>
                </Tooltip>
              </Descriptions.Item> : null}
              {data.instrument_profile_details ? <Descriptions.Item label="Instrument">
                <InstrumentText details={data.instrument_profile_details} />
              </Descriptions.Item> : null}
              {searchSummary.parent_task_id ? <Descriptions.Item label="Derived from">
                <a href={`/task/?id=${searchSummary.parent_task_id}`}>Task {searchSummary.parent_task_id}</a>
              </Descriptions.Item> : null}
              {searchSummaryShown(searchSummary) ? <Descriptions.Item label="Hypothesis search"><SearchSummary summary={searchSummary} /></Descriptions.Item> : null}
            </Descriptions>
          </details>
        </section>
      </div>
      {/* The Add phase drawer sits beside the fit instead of covering the plot. */}
      {/* The fit selector names the fit; the title only names the workspace. */}
      <Modal title="Fit workspace" open={plot_id !== undefined} onCancel={() => setPlotId(undefined)} footer={null}
        width={sideShown ? `calc(100vw - ${DRAWER_WIDTH} - 32px)` : 'calc(100vw - 32px)'}
        style={{ top: 16, ...(sideShown ? { marginRight: `calc(${DRAWER_WIDTH} + 8px)`, marginLeft: 'auto' } : {}) }}
        bodyStyle={{ padding: '12px 16px' }}
        keyboard={false} wrapClassName={FIT_MODAL_CLASS}>
        <Space wrap style={{ marginBottom: 12 }}>
          <Select aria-label="Displayed fit" style={{ minWidth: 360, maxWidth: '40vw' }} value={currentSel}
            onChange={value => setPlotId(value === 'best' ? null : value)} options={selectOptions} />
          {/* Adopting is decided here, with the fit in view (HighScore: accept the refined model). */}
          {displayedResult ? (workspaceAdopted
            ? <Tooltip title={adoptedText ? `Adopted: ${adoptedText}` : null}><span className="dara-adopted-mark">Adopted</span></Tooltip>
            : <Tooltip title={quickCheck ? `${REFINE_ALL_FIRST} before adopting` : notAdoptable ? 'Cannot adopt: undetermined lattice parameter' : review.error ? 'Review failed to load' : 'Set as adopted fit (saves notes)'}>
              <span><Button disabled={quickCheck || notAdoptable || review.loading || !!review.error || review.saving} loading={review.saving}
                onClick={() => review.save(currentSel)}>Adopt this fit</Button></span>
            </Tooltip>) : null}
          {quickShown && displayedResult ? <>
            <Tooltip title={addPhaseTip}>
              <Badge count={quickCheck ? 0 : suggestionCount} size="small" offset={[-4, 2]} color="var(--dara-info)" title={`${suggestionCount} suggested phases`}>
                <span><Button type={!quickCheck && (suggestionCount || collectHints(displayedResult?.peak_diagnostics).length) ? 'primary' : 'default'}
                  disabled={quickCheck} onClick={() => { setStructureOpen(false); setDrawerOpen(true); }}>Add phase…</Button></span>
              </Badge>
            </Tooltip>
            {/* The other edits that make a new version share one menu. */}
            <Dropdown trigger={['click']} disabled={quick.busy || quickCheck}
              menu={{ items: [
                { key: 'phases', label: 'Select phases…', title: 'Select phases to refine as a new version' },
                { key: 'controls', label: 'Refinement controls…', title: 'Preferred orientation, lattice window, and peak broadening' },
                { key: 'background', label: 'Background…', title: 'Automatic, polynomial terms, manual points, or excluded 2θ ranges' },
                // Specialist and indicative: with "Advanced analysis tools" (Help menu) only.
                ...(advanced ? [{ type: 'divider' },
                  { key: 'structure', label: 'Structure…', title: 'Refine atomic positions, B, or occupancies (indicative)' },
                  { key: 'lebail', label: 'Le Bail fit of a phase…', title: 'Fit one phase with free reflection intensities (no wt%)' }] : []),
              ], onClick: ({ key }) => {
                if (key === 'phases') setPhaseSignal(n => n + 1);
                if (key === 'controls') setControlsOpen(true);
                if (key === 'background') setBackgroundOpen(true);
                if (key === 'structure') { setDrawerOpen(false); setStructureOpen(true); }
                if (key === 'lebail') setLeBailOpen({ initial: null });
              } }}>
              <Tooltip title={quickCheck ? REFINE_ALL_FIRST : quick.busy ? 'Refinement running' : null}>
                <Button disabled={quick.busy || quickCheck}>Refine <DownOutlined /></Button>
              </Tooltip>
            </Dropdown>
            <Tooltip title={showParams ? 'Hide refinement parameters panel' : 'Show inline refinement parameters panel'}>
              <Button icon={<SlidersOutlined />} type={showParams ? 'primary' : 'default'} aria-pressed={showParams}
                onClick={() => {
                  if (sideShown || curveEdit) {
                    setDrawerOpen(false);
                    setStructureOpen(false);
                    setCurveEdit(null);
                    setParamsOpen(true);
                  } else {
                    setParamsOpen(open => !open);
                  }
                }}>Parameters</Button>
            </Tooltip>
          </> : null}
          {displayedResult ? <DownloadMenu taskId={task_id} selection={currentSel} label="Download this fit" treatment={display}
            onFigure={() => setFigureTarget({ selection: currentSel, zoomRange: plotRef.current?.getZoomRange?.() ?? null })}
            blocked={quickCheck ? REFINE_ALL_FIRST : null} reportBlocked={reportBlocked} /> : null}
          {compareFromFit ? <Tooltip title="Compare this fit with its base">
            <Button onClick={() => setCompare(compareFromFit)}>Compare…</Button>
          </Tooltip> : null}
        </Space>
        {quickShown ? <QuickRefineProgress job={quick.job} onCancel={quick.cancel} onDismiss={quick.dismiss} /> : null}
        {versionError ? <Alert type="error" showIcon message={versionError} style={{ marginBottom: 12 }} /> : null}
        {versionNumber && !versionData && !versionError ? <Spin /> : null}
        {displayedResult ? <>
          {quickCheck ? <Alert type="warning" showIcon style={{ marginBottom: 12 }} message={QUICK_CHECK_HINT}
            action={quickShown ? <Button size="small" type="primary" disabled={quick.busy} onClick={() => refineAll(versionNumber)}>Refine all phases</Button> : null} /> : null}
          {/* A version shows its metrics once, as changes against its base, in one row. */}
          {versionNumber && deltaRows.length ? <DeltaStrip rows={deltaRows} lead={deltaBaseText(effectiveBase, data.all_results)} extra={<>
            <FitQualitySummary quality={displayedResult.fit_quality} dwOnly />
            <OverallTag confidence={displayedResult.confidence} format={workspaceFormat} />
            <DisplacementTag confidence={displayedResult.confidence} />
          </>} /> : <Space size="small" wrap style={{ marginBottom: 12 }}>
            <FitQualitySummary quality={displayedResult.fit_quality} />
            <OverallTag confidence={displayedResult.confidence} format={workspaceFormat} />
            <DisplacementTag confidence={displayedResult.confidence} />
          </Space>}
        </> : null}
        <div className={showParams ? 'dara-ws-body' : undefined}>
          <div className="dara-ws-main">
            {/* One fixed-height row, so selecting a peak never moves the plot. */}
            {peakClicksOn ? <div style={{ height: 32, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 8, overflowX: 'auto', whiteSpace: 'nowrap' }}>
              {peaks.length ? <>
                <Text type="secondary">Selected peaks:</Text>
                {peaks.map(peak => <Tag key={peak} closable color="volcano" style={{ marginInlineEnd: 0 }}
                  onClose={event => { event.preventDefault(); onPeakClick(peak, true); }}>{`${peak.toFixed(2)}°`}</Tag>)}
                <Button size="small" type={drawerShown ? 'default' : 'primary'} onClick={() => setDrawerOpen(true)}>Add phase for these peaks</Button>
                <Button size="small" onClick={clearPeaks}>Clear</Button>
              </> : <Text type="secondary">{plotAnnotating ? ANNOTATING_HINT : 'Click peak to search references (Shift+click: multi-select)'}</Text>}
            </div> : null}
            {/* While the background curve is edited its anchor table sits beside the plot, so a drag never moves the plot. */}
            <div className={curveEdit ? 'dara-plot-with-side' : undefined}>
              <div className="dara-plot-main">
                <RefinementPlot ref={plotRef} task_id={task_id} plot_id={versionPending ? undefined : plot_id} title={data.task_label}
                  unexplained={countedUnexplained(displayedResult?.peak_diagnostics)}
                  excludedRanges={[...excludedRanges, ...(versionData?.background?.excluded_ranges || [])]}
                  peaks={peaks} previewSticks={preview?.sticks || null} onGroups={setPhaseGroups} phaseColor={phaseColor} phaseLegend={phaseLegend}
                  onPeakClick={peakClicksOn && !curveEdit ? onPeakClick : undefined} anchorEdit={editAnchors} display={display} onDisplayChange={setDisplay}
                  onAnnotatingChange={peakClicksOn ? setPlotAnnotating : null} />
              </div>
              {curveEdit ? <BackgroundCurvePanel side anchors={curveEdit.anchors} selected={curveEdit.selected}
                onChange={editAnchors.onChange} onSelect={editAnchors.onSelect} onRemove={editAnchors.onRemove}
                warnings={curveWarningList} error={curveError} busy={quick.busy}
                canReset={Boolean(manualBackground) || baseDegree !== null} onSubmit={submitCurve} onReset={resetCurve}
                onCancel={() => setCurveEdit(null)} /> : null}
            </div>
            {displayedResult ? <>
              <Tabs activeKey={activeFitTab} onChange={setFitTab}
                tabBarExtraContent={activeFitTab === 'phases' ? (
                  <Tooltip title="Copy as TSV (phase, space group, wt%, ± e.s.d.)">
                    <Button size="small" icon={<CopyOutlined />} onClick={copyPhaseTable(displayedResult)}>Copy phase table</Button>
                  </Tooltip>
                ) : null}
                items={[
                  { key: 'phases', label: 'Phases', children: <>
                    <PhaseRefinementTable phases={displayedPhases}
                      metadata={displayedResult.phase_metadata} details={displayedResult.phase_details} confidence={displayedResult.confidence}
                      rowActions={quickShown && !quickCheck ? rowActions : null} weightsRelative={Boolean(displayedResult.weights_relative)} format={workspaceFormat} />
                    {currentSel === 'best' ? <KnownPhaseNotes data={data} /> : null}
                    <FitCautions cautions={displayedResult.cautions} style={{ margin: '12px 0' }}
                      fit={fitContext(displayedResult)} remedies={remediesOf(displayedResult)} onRemove={removeFrom(currentSel, displayedPhases)}
                      removeBlocked={removeBlocked} labelOf={labelIn(displayedPhases)} />
                    {advanced ? <RirSemiQuant taskId={task_id} sel={currentSel} phaseLabel={name => (displayedPhases.includes(name) ? labelIn(displayedPhases)(name) : null)} /> : null}
                  </> },
                  { key: 'peaks', label: 'Peaks', children: <PeakListTab taskId={task_id} sel={currentSel} active={fitTab === 'peaks' && !versionPending}
                    phaseLabel={name => (displayedPhases.includes(name) ? labelIn(displayedPhases)(name) : null)}
                    onFocusTwoTheta={tt => plotRef.current?.zoomTo?.(tt - 2, tt + 2)} /> },
                  ...(structurePhases(displayedResult.phase_details).length ? [{ key: 'structure', label: 'Structure',
                    children: <StructureResults details={displayedResult.phase_details} renderPhase={renderReference} /> }] : []),
                ]} />
            </> : null}
          </div>
          {showParams ? <RefinementParamsSidebar
            resetKey={sidebarResetKey}
            controls={versionData?.controls || null}
            baseDegree={baseDegree}
            manualBackground={manualBackground}
            phases={displayedPhases}
            leBail={displayedLeBail}
            phaseDetails={displayedResult?.phase_details || {}}
            phaseLabel={labelIn(displayedPhases)}
            symbolOf={databaseSymbolOf}
            busy={quick.busy}
            disabled={quickCheck}
            disabledReason={quickCheck ? REFINE_ALL_FIRST : null}
            rwpDelta={sidebarRwpDelta}
            advanced={advanced}
            onEditPoints={startCurveEdit}
            onSubmit={request => runQuick(request)} /> : null}
        </div>
      </Modal>
      {quickShown && displayedResult ? <>
        <PhaseSelectionButton taskId={task_id} phases={displayedPhases} renderPhase={renderReference} busy={quick.busy}
          extraPhases={versionPhaseOptions(displayedPhases, store.versions)} symbolOf={symbolOf} hideButton openSignal={phaseSignal}
          onSubmit={request => runQuick(request)} />
        <BackgroundEditor open={backgroundOpen} onOpenChange={setBackgroundOpen} busy={quick.busy} disabled={quick.busy} baseDegree={baseDegree}
          manual={Boolean(manualBackground)} onEditCurve={startCurveEdit}
          twoThetaRange={[displayedResult?.fit_quality?.two_theta_min, displayedResult?.fit_quality?.two_theta_max]}
          getView={() => plotRef.current?.getViewRange?.() || null}
          onSubmit={(background, label) => runQuick({ phases: [], background, origin: 'background', label })} />
        <RefinementControlsDialog open={controlsOpen} busy={quick.busy} onCancel={() => setControlsOpen(false)}
          onSubmit={request => { setControlsOpen(false); runQuick(request); }} />
      </> : null}
      <LeBailDialog open={Boolean(leBailOpen) && !quickCheck} initial={leBailOpen?.initial} phases={advanced ? displayedPhases : displayedLeBail} leBail={displayedLeBail}
        renderPhase={renderReference} busy={quick.busy} onCancel={() => setLeBailOpen(null)}
        onSubmit={request => { setLeBailOpen(null); runQuick(request); }} />
      <StructureRefineDrawer taskId={task_id} sel={currentSel} phases={displayedPhases} renderPhase={renderReference} open={structureShown} leBail={displayedLeBail}
        busy={quick.busy} onClose={() => setStructureOpen(false)} onSubmit={request => runQuick(request)} />
      <PeakCandidatesDrawer taskId={task_id} sel={currentSel} peaks={peaks} open={drawerShown}
        diagnostics={displayedResult?.peak_diagnostics} onAddHint={(hint, target) => { setDrawerOpen(false); addHint(hint, target); }}
        active={plot_id !== undefined && !versionPending && !quickCheck} onSuggestions={setSuggestionCount}
        displayedPhases={displayedPhases} versions={store.versions} onOpenVersion={n => setPlotId(n === 1 ? null : `version:${n}`)}
        onClose={() => setDrawerOpen(false)} onPreview={setPreview} previewRef={preview?.key} onAdd={addCandidate} busy={quick.busy} />
      <FitCompare taskId={task_id} a={compare?.a} b={compare?.b} open={Boolean(compare)} onClose={() => setCompare(null)}
        adopting={review.saving} allResults={data.all_results} versions={store.versions} onSelect={(a, b) => setCompare({ a, b })}
        onAdoptB={async sel => { if (await review.save(sel)) setCompare(null); }}
        onViewB={sel => { setCompare(null); setPlotId(sel); }} />
      <FigureExportDialog open={Boolean(figureTarget)} onClose={() => setFigureTarget(null)} mode="rietveld"
        zoomRange={figureTarget?.zoomRange ?? null} style={figureStyle} onStyle={setFigureStyle}
        hrefOf={style => withFigureParams(
          figureHref(URL, task_id, style.format, figureTarget?.selection, style.peaks !== 'none', style.widthMm),
          style,
          figureTarget?.zoomRange ?? null,
        )} />
      <ShortcutHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
    </>
  )
}

/** "2026-10-30 17:07" from "2026-10-30 17:07:02…": minutes are enough to place a run. */
const toMinute = value => String(value ?? '').replace(/^(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}):\d{2}.*$/, '$1');

function TaskDetailedUnfinished({ data, taskId }) {
  const { status, submitted_on, start_time, end_time, error_tb, error_summary } = data;
  return (<>
    {status === 'FIZZLED' ? <TaskFailurePanel taskId={taskId} errorSummary={error_summary} errorTb={error_tb} /> : null}
    <Descriptions bordered column={1} size='small' labelStyle={{ width: 160 }}>
    {/* A failed run names itself in the title and the failure panel above. */}
    {status !== 'FIZZLED' ? <Descriptions.Item label="Name" span={1}>{data.task_label}</Descriptions.Item> : null}
    {status !== 'FIZZLED' ? <Descriptions.Item label="Status" span={1}><StateTag state={status} /></Descriptions.Item> : null}
    <Descriptions.Item label="Submitted on" span={1}>{toMinute(submitted_on)}</Descriptions.Item>
    {start_time ? <Descriptions.Item label="Start time" span={1}>{toMinute(start_time)}</Descriptions.Item> : <></>}
    {end_time ? <Descriptions.Item label="End time" span={1}>{toMinute(end_time)}</Descriptions.Item> : <></>}
    {error_tb && status !== 'FIZZLED' ? <Descriptions.Item label="Error details" span={1}>
      <details>
        <summary>Technical details (traceback)</summary>
        <div className="error-code"><pre style={{ whiteSpace: "break-spaces", fontSize: "0.9em" }}>{error_tb}</pre></div>
      </details>
    </Descriptions.Item> : <></>}
  </Descriptions>
  </>)
}


/** Delete lives in a "more" menu; it keeps the existing confirm dialog. */
function TaskMoreMenu({ onDelete, taskId = null }) {
  // The adopted result's exact structures can be reused on other files (Submit page, known-phase mode).
  const reuse = taskId == null ? [] : [
    { key: 'reuse', label: 'Apply phase set to files…', title: 'Refine adopted phases on other patterns' },
    { key: 'reuse-series', label: 'Apply phase set to series…', title: 'Refine adopted phases on a pattern series' },
  ];
  const onClick = ({ key }) => {
    if (key === 'delete') onDelete();
    else window.location.href = phaseSetUrl(taskId, key === 'reuse-series');
  };
  return <Dropdown trigger={['click']} menu={{ items: [...reuse, { key: 'delete', danger: true, icon: <DeleteOutlined />, label: 'Delete…' }], onClick }}>
    <Button icon={<EllipsisOutlined />} aria-label="More actions" />
  </Dropdown>;
}

/** Shown when the server has no result to display (unknown task, or a run that stored none). */
/** The measured pattern alone, so a run without a fit still shows what was analyzed. */
function MeasuredPattern({ taskId }) {
  const [pattern, setPattern] = React.useState(null);
  React.useEffect(() => {
    const controller = new AbortController();
    fetch(`${URL}/task/${taskId}/pattern`, { signal: controller.signal })
      .then(response => (response.ok ? response.json() : null)).then(setPattern).catch(() => {});
    return () => controller.abort();
  }, [taskId]);
  if (!pattern?.angles?.length) return null;
  return <Plotly
    data={[{ x: pattern.angles, y: pattern.intensities, type: 'scatter', mode: 'lines', name: 'Observed', line: { color: '#000', width: 1 } }]}
    layout={{ autosize: true, height: 320, margin: { t: 16, l: 70, r: 20, b: 50 }, showlegend: false,
      xaxis: { title: '2θ (°)', showline: true, mirror: true, ticks: 'outside', zeroline: false },
      yaxis: { title: 'Intensity', showline: true, ticks: 'outside', zeroline: false } }}
    config={{ responsive: true, displaylogo: false }} style={{ width: '100%' }} useResizeHandler />;
}

/** What the run searched (its saved settings) and what to widen, for a search that found no fit. */
function SearchSettingsSummary({ data, taskId }) {
  const [settings, setSettings] = React.useState(null);
  React.useEffect(() => {
    const controller = new AbortController();
    fetch(`${URL}/task/${taskId}/rerun-settings`, { signal: controller.signal })
      .then(response => (response.ok ? response.json() : null)).then(body => setSettings(body?.settings || {})).catch(() => {});
    return () => controller.abort();
  }, [taskId]);
  const s = settings || {};
  const databases = [s.use_cod ? 'COD' : null, s.use_mp ? `Materials Project (E_hull ≤ ${s.mp_e_hull_cutoff} eV/atom, ≤ ${s.max_mp_structures})` : null].filter(Boolean).join(' + ');
  const range = s.two_theta_min != null || s.two_theta_max != null ? `${s.two_theta_min ?? 'start'}–${s.two_theta_max ?? 'end'}°` : 'Whole pattern';
  const items = [
    ['Mode', ANALYSIS_MODE[s.analysis_mode] || s.analysis_mode],
    ['Elements', (data.elements || s.elements || []).join(', ')],
    [FORMULA_LABEL[s.analysis_mode] || 'Expected formulas', (data.precursors || s.precursor_formulas || []).join(', ')],
    ['Databases', databases],
    ['Candidate CIFs', data.candidate_summary?.after != null ? `${data.candidate_summary.after} screened` : null],
    ['Candidate pre-filter', settings ? (s.candidate_prefilter ? 'On' : 'Off') : null],
    ['2θ range', settings ? range : null],
    ['Instrument', settings ? s.instrument_profile : null],
    ['Radiation', settings ? s.wavelength : null],
    ['Run', data.start_time ? runText(data.start_time, null) : null],
  ].filter(([, value]) => value);
  const hints = settings ? noFitHints(s, data) : [];
  return <div style={{ maxWidth: 760, margin: '16px auto 0', textAlign: 'left' }}>
    {hints.length ? <Alert type="info" showIcon style={{ marginBottom: 12 }} message="Suggested adjustments"
      description={<ul style={{ margin: 0, paddingLeft: 18 }}>{hints.map(hint => <li key={hint}>{hint}</li>)}</ul>} /> : null}
    <Descriptions bordered size="small" column={1}>
      {items.map(([label, value]) => <Descriptions.Item key={label} label={label}>{value}</Descriptions.Item>)}
    </Descriptions>
  </div>;
}

function TaskUnavailable({ taskId, reason, data = null, context = null }) {
  const missing = /not found/i.test(reason || '');
  if (!taskId) return <div className="dara-empty">
    <h3>No task selected</h3>
    <p>Select a task from Results.</p>
    <Button type="primary" href={resultsHref(context)}>Back to Results</Button>
  </div>;
  if (data?.no_result) return <>
    <div className="dara-empty">
      <h3>No valid fit found</h3>
      <p>{reason || 'No phase combination converged. Review settings below and rerun.'}</p>
      <KnownPhaseNotes data={data} style={{ textAlign: 'center' }} />
      <Space>
        <Button type="primary" href={`/?clone_task=${taskId}`}>Rerun with edited settings…</Button>
        <Button href={resultsHref(context)}>Back to Results</Button>
      </Space>
      <SearchSettingsSummary data={data} taskId={taskId} />
    </div>
    <MeasuredPattern taskId={taskId} />
  </>;
  return <div className="dara-empty">
    <h3>{missing ? `Task ${taskId} not found` : 'No result available'}</h3>
    <p>{missing ? 'Task may have been deleted.'
      : (reason && !/^No search result/i.test(reason) ? reason : 'Analysis completed without a stored result.')}</p>
    <Space>
      <Button type={missing ? 'primary' : 'default'} href={resultsHref(context)}>Back to Results</Button>
      {missing ? null : <Button type="primary" href={`/?clone_task=${taskId}`}>Rerun</Button>}
    </Space>
  </div>;
}

/**
 * Whether an identification and its Rietveld refinement found the same phases (GET
 * /task/{id}/phase-agreement), one line per linked task; `otherKind` names the other task.
 */
function PhaseAgreement({ taskId, otherKind, deps, bare = false }) {
  const [items, setItems] = React.useState([]);
  React.useEffect(() => {
    let current = true;
    requestJson(`/task/${taskId}/phase-agreement`).then(body => { if (current) setItems(body.items || []); }).catch(() => {});
    return () => { current = false; };
  }, [taskId, deps]);
  // `bare`: the verdict alone, where the line already names the other task.
  return items.map(item => <span key={item.task_id} className={item.agree === false ? 'dara-ident-open' : undefined}>
    {bare ? null : <a href={`/task/?id=${item.task_id}`}>{`${otherKind} Task ${item.task_id}`}</a>}
    {bare ? agreementText(item, otherKind).slice(`${otherKind} Task ${item.task_id}: `.length) : agreementText(item, otherKind).slice(`${otherKind} Task ${item.task_id}`.length)}
  </span>);
}

/** "Amount by RIR" and "Crystallite size" are the quantities of an identification: shown regardless of the advanced tools. */
function IdentificationPhaseTable({ phases, sizes, rirComplete, onTellApart, busy }) {
  const corrected = sizes?.corrected;
  return <Table size="small" pagination={false} rowKey="name" scroll={{ x: 'max-content' }} tableLayout="auto" dataSource={phases}
    columns={[
      { title: 'Phase', key: 'phase', render: (_, row) => {
        const { label, url } = sourceInfo(row.source);
        return <>
          {/* The symbol may come without underscores ("P63mc"): written as given, never as a formula. */}
          <div><Text strong><ChemicalFormula formula={row.formula} />{row.spacegroup_symbol ? <>{' ('}<SpaceGroupSymbol symbol={row.spacegroup_symbol} />{')'}</> : ''}</Text></div>
          <Text type="secondary" style={{ fontSize: 'var(--dara-font-12)' }}>
            {url ? <a href={url} target="_blank" rel="noreferrer">{label}</a> : label}{row.spacegroup ? `, No. ${row.spacegroup}` : ''}</Text>
          {row.alternatives?.length ? <div className="dara-ident-alt">
            <Tooltip title="Overlapping strong peaks; indistinguishable by peak matching"><span>Alternatives: </span></Tooltip>
            {row.alternatives.map((other, index) => <React.Fragment key={other.source}>{index ? ', ' : ''}
              <ChemicalFormula formula={other.formula} />{` ${sourceInfo(other.source).label}`}</React.Fragment>)}
            {' '}<Tooltip title="Run known-phase Rietveld with alternatives to resolve">
              <Button size="small" type="link" loading={busy} onClick={() => onTellApart(row.alternatives.map(other => other.source))}>Resolve via Rietveld</Button></Tooltip>
          </div> : null}
        </>;
      } },
      { title: <Tooltip title="Matched / total strong calculated peaks in range"><span>Peaks</span></Tooltip>,
        key: 'matched', className: 'dara-num',
        render: (_, row) => <Tooltip title={row.observed_peaks == null ? null : `${row.observed_peaks} observed peaks assigned to this phase`}>
          <span>{`${row.matched ?? '—'}/${row.expected ?? '—'}`}</span></Tooltip> },
      { title: <Tooltip title="Best-fit lattice shift (d scale − 1); unrefined"><span>Lattice</span></Tooltip>,
        key: 'lattice', className: 'dara-num', render: (_, row) => latticePercent(row.lattice_scale) },
      { title: <Tooltip title="RIR (I/Ic) semi-quantitative wt%, normalized over identified phases">
        <span>RIR (wt%)</span></Tooltip>,
        key: 'rir', className: 'dara-num', render: (_, row) => {
          const text = rirText(row.rir_weight_percent);
          if (text === null) return <Tooltip title={rirComplete === false ? 'No usable RIR line; remaining phases normalized' : 'Unavailable'}><Text type="secondary">—</Text></Tooltip>;
          return <Tooltip title={row.rir == null ? null : `I/Ic = ${Number(row.rir).toFixed(2)}`}><span>{text}</span></Tooltip>;
        } },
      { title: <Tooltip title={corrected ? 'Median instrument-corrected Scherrer size (nm)' : 'Median uncorrected Scherrer size (lower bound, nm)'}>
        <span>{corrected ? 'Crystallite size (nm)' : 'Crystallite size (nm) ≥'}</span></Tooltip>,
        key: 'size', className: 'dara-num', render: (_, row) => {
          const entry = sizes?.byPhase?.[row.name];
          return entry ? <Tooltip title={`Median of ${entry.n} peak${entry.n === 1 ? '' : 's'}`}><span>{sizeText(entry).replace(' nm', '')}</span></Tooltip>
            : <Text type="secondary">{sizes ? '—' : '…'}</Text>;
        } },
    ]} />;
}

function normalizedScherrer(data) {
  const raw = data?.scherrer_by_phase;
  if (raw == null || typeof raw !== 'object') return null;
  if ('by_phase' in raw || 'byPhase' in raw) {
    return { byPhase: raw.by_phase || raw.byPhase || {}, corrected: Boolean(raw.corrected ?? data.instrument_corrected) };
  }
  return { byPhase: raw, corrected: Boolean(data.instrument_corrected ?? data.scherrer_corrected) };
}

function identificationPhaseTableTsv(phases = [], sizes = null) {
  const header = ['Phase', 'Space group', 'Reference', 'Peaks', 'Lattice', 'RIR (wt%)',
    sizes?.corrected ? 'Crystallite size (nm)' : 'Crystallite size (nm) ≥'];
  const rows = (phases || []).map(row => {
    const sg = plainSpaceGroup(row.spacegroup_symbol, row.spacegroup);
    const ref = sourceInfo(row.source).label || '';
    const peaks = row.matched != null && row.expected != null ? `${row.matched}/${row.expected}` : '';
    const lattice = row.lattice_scale != null ? latticePercent(row.lattice_scale) : '';
    const rir = rirText(row.rir_weight_percent) ?? '';
    const entry = sizes?.byPhase?.[row.name];
    const size = entry && Number.isFinite(Number(entry.median)) ? String(Math.round(Number(entry.median))) : '';
    return [row.formula || row.name || '', sg === '?' ? '' : sg, ref, peaks, lattice, rir, size];
  });
  return [header, ...rows].map(cells => cells.join('\t')).join('\n');
}

/**
 * Result page of an identification (search-match phases accepted without refinement). Same frame
 * as a Rietveld result: title row with the actions, one summary line, the pattern with the
 * reference sticks, then Phases / Peaks. Quantities are the RIR amounts and Scherrer sizes; anything
 * that needs a fit (versions, editors, compare, exports) is absent.
 */
function IdentificationDetail({ data, task_id, onDelete, sampleList }) {
  const [advanced] = useAdvancedTools();
  const [display, setDisplay] = React.useState({ kalpha2: false, smooth: 0 });
  const [tab, setTab] = React.useState('phases');
  const precomputedSizes = React.useMemo(() => normalizedScherrer(data), [data]);
  const [fetchedSizes, setFetchedSizes] = React.useState(null); // {byPhase, corrected}
  const [refining, setRefining] = React.useState(false);
  const [figureOpen, setFigureOpen] = React.useState(false);
  const [figureZoom, setFigureZoom] = React.useState(null);
  const [figureStyle, setFigureStyle] = useFigureStyle();
  const [helpOpen, setHelpOpen] = React.useState(false);
  const plotRef = React.useRef(null);
  const review = useTaskReview(task_id);
  React.useEffect(() => {
    if (precomputedSizes !== null) return undefined;
    let current = true;
    setFetchedSizes(null);
    requestJson(`/task/${task_id}/observed-peaks?sel=best`)
      .then(body => { if (current) setFetchedSizes({ byPhase: scherrerByPhase(body.rows), corrected: (body.instrument?.mode ?? 'none') !== 'none' }); })
      .catch(() => { if (current) setFetchedSizes({ byPhase: {}, corrected: false }); });
    return () => { current = false; };
  }, [task_id, precomputedSizes]);
  const sizes = precomputedSizes ?? fetchedSizes;
  const keyContext = React.useRef({});
  keyContext.current = { helpOpen };
  useKeyboardShortcuts(!figureOpen, keyContext, {
    reset: () => plotRef.current?.reset(),
    'fit-y': () => plotRef.current?.toggleFitY(),
    help: () => setHelpOpen(true),
    'close-help': () => setHelpOpen(false),
  });
  const refine = async (extra = []) => {
    setRefining(true);
    try {
      const body = await postJson(`/task/${task_id}/refine`, extra.length ? { extra_reference_ids: extra } : {});
      window.location.href = `/task/?id=${body.wf_id}`;
    } catch (error) {
      message.error(error.message || 'Failed to submit refinement.');
      setRefining(false);
    }
  };
  const phases = data.phases || [];
  // One label per phase in every table of the page: formula, space group.
  const identLabel = name => { const row = phases.find(item => item.name === name); return row ? `${row.formula}, ${formatSpaceGroup(row.spacegroup_symbol, row.spacegroup)}` : null; };
  const status = peakStatusText(data.peak_counts);
  const open = data.unexplained_peaks || [];
  const refined = refinedTasks(data);
  const searchOpts = data.additional_search_options || {};
  const rangeParams = searchOpts.refinement_params || {};
  const excludedRanges = rangeParams.excluded_ranges || [];
  const twoThetaRange = rangeParams.wmin != null || rangeParams.wmax != null
    ? `${rangeParams.wmin ?? 'start'}–${rangeParams.wmax ?? 'end'}°` : 'Whole pattern';
  const copyIdentPhaseTable = async () => {
    const done = await copyText(identificationPhaseTableTsv(phases, sizes));
    if (done) message.success('Phase table copied (TSV).');
    else message.error('Failed to copy phase table.');
  };
  const downloads = [
    // Always offered: rendering a whole figure only to decide whether to show the item cost a render per visit.
    { key: 'report-formats', label: 'Report', children: [{ key: 'report', label: 'PDF + Word' }, { key: 'report-html', label: 'HTML' }] },
    { key: 'figure', label: 'Figure…' },
    { key: 'pattern', label: 'Pattern data', children: patternFiles(display).map(file => ({
      key: `pattern:${file.key}`,
      label: <a href={patternHref(URL, task_id, file.path, 'best')}>{file.key === 'fit' ? 'Pattern & background (CSV)' : file.label}</a>,
    })) },
    { key: 'peaks', label: <a href={`${URL}/task/${task_id}/peaks.csv?sel=best`}>Reference reflections (CSV)</a> },
    { key: 'observed', label: <a href={`${URL}/task/${task_id}/observed-peaks.csv?sel=best`}>Observed peaks (CSV)</a> },
    { key: 'rir', label: <a href={`${URL}/task/${task_id}/rir.csv?sel=best`}>RIR amounts (CSV)</a> },
  ];
  const onDownload = ({ key }) => {
    if (key === 'report') downloadReport(task_id, undefined, 'bundle');
    if (key === 'report-html') downloadReport(task_id, undefined, 'html');
    if (key === 'figure') {
      setFigureZoom(plotRef.current?.getZoomRange?.() ?? null);
      setFigureOpen(true);
    }
  };
  return <>
    <FigureExportDialog open={figureOpen} onClose={() => setFigureOpen(false)} mode="identification" zoomRange={figureZoom}
      style={figureStyle} onStyle={setFigureStyle}
      hrefOf={style => withFigureParams(figureHref(URL, task_id, style.format, undefined, false, style.widthMm, style), style, figureZoom)} />
    <ShortcutHelp open={helpOpen} onClose={() => setHelpOpen(false)} />
    <TaskTitle taskId={task_id} name={data.sample || data.task_label} series={data.series} context={sampleList}>
      <Dropdown trigger={['click']} menu={{ items: downloads, onClick: onDownload }}>
        <Button icon={<DownloadOutlined />}>Download <DownOutlined /></Button>
      </Dropdown>
      {/* Back to the Search-match workspace with this pattern: add or drop phases, then save again. */}
      <Tooltip title="Reopen in Search-match to edit phases (saves as new task)">
        <Button href={`/?clone_task=${task_id}&search=1`}>Review matches</Button>
      </Tooltip>
      {/* Once refined, the refinement is the next step; refining again stays possible but secondary. */}
      {refined.length ? <Button type="primary" href={`/task/?id=${refined[refined.length - 1]}`}>{`Open refinement (Task ${refined[refined.length - 1]})`}</Button> : null}
      <Tooltip title={refined.length ? 'Submit another Rietveld refinement task' : 'Run Rietveld refinement as a new task (wt%, lattice, fit quality)'}>
        <Button type={refined.length ? 'default' : 'primary'} loading={refining} onClick={() => refine()}>{refined.length ? 'Refine again' : 'Refine with Rietveld'}</Button>
      </Tooltip>
      <TaskMoreMenu onDelete={onDelete} taskId={task_id} />
    </TaskTitle>
    <Divider style={{ margin: '10px 0' }} />
    <div className="dara-ident-summary">
      <Tag className="dara-ident-mode">Search-match</Tag>
      <span>{phasesFoundText(phases)}</span>
      {status ? <span className={open.length ? 'dara-ident-open' : undefined}>{status}</span> : null}
      {open.length ? <Popover trigger={['click', 'hover']} content={open.map(peak => `${Number(peak[0]).toFixed(2)}°`).join(', ')}>
        <Button type="link" size="small" style={{ padding: 0 }} aria-label="2θ of the unexplained peaks">Show 2θ</Button></Popover> : null}
      {refined.length ? <span>{'Refined with Rietveld: '}{refined.map((id, index) => <React.Fragment key={id}>{index ? ', ' : ''}<a href={`/task/?id=${id}`}>{`Task ${id}`}</a></React.Fragment>)}</span> : null}
    </div>
    <section aria-label="Pattern and reference sticks" className="dara-inline-fit">
      <RefinementPlot ref={plotRef} task_id={task_id} plot_id={null} title={data.task_label} excludedRanges={excludedRanges}
        identification display={display} onDisplayChange={setDisplay} />
    </section>
    <Tabs activeKey={tab} onChange={setTab}
      tabBarExtraContent={tab === 'phases' ? (
        <Tooltip title="Copy as TSV (phase, space group, RIR wt%, crystallite size)">
          <Button size="small" icon={<CopyOutlined />} onClick={copyIdentPhaseTable}>Copy phase table</Button>
        </Tooltip>
      ) : null}
      items={[
        { key: 'phases', label: 'Phases', children: <>
          {refined.length ? <p className="dara-ident-summary dara-ident-status">
            <PhaseAgreement taskId={task_id} otherKind="Rietveld" deps={refined.join()} />
          </p> : null}
          <div className="dara-fit-table"><IdentificationPhaseTable phases={phases} sizes={sizes} rirComplete={data.rir_complete} onTellApart={refine} busy={refining} /></div>
          {advanced ? <RirSemiQuant taskId={task_id} sel="best" identification phaseLabel={identLabel} /> : null}
        </> },
        { key: 'peaks', label: 'Peaks', children: <PeakListTab taskId={task_id} sel="best" active={tab === 'peaks'} identification
          phaseLabel={identLabel} onFocusTwoTheta={tt => plotRef.current?.zoomTo?.(tt - 2, tt + 2)} /> },
      ]} />
    <div className="dara-task-footer-grid">
      <section aria-label="Lab notes" className="dara-panel">
        <h3 style={{ margin: '0 0 10px', fontSize: 'var(--dara-font-14)', fontWeight: 600 }}>Lab notes</h3>
        {review.error ? <Alert type="error" showIcon message={review.error} style={{ marginBottom: 8 }} /> : null}
        <Input.TextArea aria-label="Lab notes" value={review.notes} maxLength={10000} showCount rows={3}
          disabled={review.loading || !!review.error || review.saving} onChange={event => review.setNotes(event.target.value)}
          placeholder="Sample treatment, phase identification notes, remaining unexplained peaks…" />
        <Space wrap style={{ marginTop: 12 }}>
          <Tooltip title="Included in downloaded reports">
            <Button type="primary" icon={<SaveOutlined />} loading={review.saving} disabled={review.loading || !!review.error || !review.dirty}
              onClick={() => review.save(review.saved.selection ?? null)}>Save notes</Button>
          </Tooltip>
          {review.dirty ? <Text type="warning">Unsaved changes</Text> : null}
        </Space>
      </section>
      <section aria-label="Run and analysis settings" className="dara-panel">
        <h3 style={{ margin: '0 0 10px', fontSize: 'var(--dara-font-14)', fontWeight: 600 }}>Run &amp; analysis settings</h3>
        <Descriptions className="dara-details-list" column={1} size="small">
          <Descriptions.Item label="Radiation">{searchOpts.wavelength || data.instrument_profile_details?.radiation || '—'}</Descriptions.Item>
          <Descriptions.Item label="Instrument">
            {data.instrument_profile_details ? <InstrumentText details={data.instrument_profile_details} /> : (searchOpts.instrument_profile || '—')}
          </Descriptions.Item>
          {(data.elements || []).length ? <Descriptions.Item label="Elements">{data.elements.join(', ')}</Descriptions.Item> : null}
          <Descriptions.Item label="2θ range">{twoThetaRange}</Descriptions.Item>
          {excludedRanges.length ? <Descriptions.Item label="Excluded 2θ">
            <Tooltip title="Shaded in the plot; omitted from peak matching">
              <span>{excludedRanges.map(([lo, hi]) => `${lo}–${hi}°`).join(', ')}</span>
            </Tooltip>
          </Descriptions.Item> : null}
          {data.start_time ? <Descriptions.Item label="Run">{runText(data.start_time, data.runtime)}</Descriptions.Item> : null}
        </Descriptions>
      </section>
    </div>
  </>;
}

function TaskPage({ location }) {
  // The static build renders this page without a query string; reading the id only after
  // mounting keeps the first client render equal to that HTML (a hydration mismatch kept the
  // spinner's centring class on the title row of unfinished tasks).
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);
  const task_id = mounted ? new URLSearchParams(location.search).get('id') : null;
  const sampleList = useSampleList(task_id);
  const [error, setError] = React.useState("");

  const [data, setData] = React.useState(undefined);
  const [statusRevision, setStatusRevision] = React.useState('');
  const handleStatusChange = React.useCallback(status => setStatusRevision(status), []);
  const deleteTask = () => {
    Modal.confirm({
      title: `Delete task ${task_id}?`,
      content: 'This permanently removes the stored result.',
      okText: 'Delete',
      okButtonProps: { danger: true },
      cancelText: 'Cancel',
      async onOk() {
        const response = await fetch(`${URL}/task/${task_id}`, { method: 'DELETE' });
        if (!response.ok) {
          const body = await response.json();
          throw new Error(body.detail || 'Failed to delete task.');
        }
        window.location.href = resultsHref(sampleList);
      },
    });
  };
  const loadedId = React.useRef(null);
  React.useEffect(() => {
    if (!mounted) return undefined;
    // Another task (sample navigation): the previous one's result must not stay on screen.
    if (loadedId.current !== task_id) { loadedId.current = task_id; setData(undefined); setError(''); }
    if (!/^\d+$/.test(task_id || '')) { setError(task_id ? `Task ${task_id} not found` : ''); setData(null); return undefined; }
    let cancelled = false;
    fetch(`${URL}/task/${task_id}`)
      .then(async response => {
        if (response.ok) return response.json();
        const body = await response.json().catch(() => ({}));
        // FastAPI validation errors carry a list; only a string detail is shown.
        throw new Error(typeof body.detail === 'string' ? body.detail : `Request failed (HTTP ${response.status})`);
      })
      .then(body => { if (!cancelled) { rememberDisplayFormulas(body?.display_formulas); setData(body); } })
      .catch(e => { if (!cancelled) { setError(e.message || 'Failed to load task.'); setData(null); } });
    return () => { cancelled = true; };
  }, [mounted, task_id, statusRevision]);

  // Trace hints are simulated in the background after the first load; poll the task summary
  // (every 3 s, for at most 60 s) until the server reports no pending hints.
  const hintsArePending = Boolean(data && data.status === 'COMPLETED' && hintsPending(data));
  React.useEffect(() => {
    if (!hintsArePending) return undefined;
    let cancelled = false;
    let timer = null;
    let attempts = 0;
    const step = () => {
      timer = setTimeout(async () => {
        attempts += 1;
        let more = true;
        try {
          const response = await fetch(`${URL}/task/${task_id}`);
          if (response.ok) {
            const next = await response.json();
            if (cancelled) return;
            if (next && next.status === 'COMPLETED') { rememberDisplayFormulas(next.display_formulas); setData(next); }
            more = hintsPending(next);
          }
        } catch (_) { /* keep the current data; try again until the time is up */ }
        if (!cancelled && more && attempts < HINT_POLL_MAX) step();
      }, HINT_POLL_MS);
    };
    step();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [task_id, hintsArePending]);

  // A completed run that stored no fit (design J) comes back as 200 with no_result.
  const noResult = Boolean(data?.no_result);
  // "Task 122: sample" in the browser tab and the title row, in every state.
  const name = data?.sample || data?.task_label || '';
  return (
    <Layout hasSider={false} title={task_id ? `Task ${task_id}${name ? `: ${name}` : ''}` : 'Result'}>
      <Container>
        {/* A finished task carries its own header with the actions (TaskDetail). */}
        {data && data.status === 'COMPLETED' && !noResult ? null : task_id ? <TaskTitle taskId={task_id} name={name} series={data?.series} context={sampleList}>
          {data && !noResult && !['FIZZLED', 'READY', 'RUNNING', 'CANCELLING'].includes(data.status) ? <Button href={`/?clone_task=${task_id}`}>Rerun</Button> : null}
          {data && !['READY','RUNNING','CANCELLING'].includes(data.status) ? <TaskMoreMenu onDelete={deleteTask} /> : null}
        </TaskTitle> : null}
        {data && data.status !== 'COMPLETED' ? <TaskProgress taskId={task_id} onStatusChange={handleStatusChange} queuePosition={data.queue_position ?? null} /> : null}
        {
          data === null || noResult ? <TaskUnavailable taskId={task_id} reason={noResult ? data.message : error} data={noResult ? data : null} context={sampleList} /> : <></>
        }
        {
          data === undefined ? <SpinContainer><Spin size='large' tip={task_id ? `Loading task ${task_id}…` : 'Loading…'}></Spin></SpinContainer> : <></> 
        }
        {
          data && data.status === "COMPLETED" && !noResult ? (isIdentification(data)
            ? <IdentificationDetail data={data} task_id={task_id} onDelete={deleteTask} sampleList={sampleList} />
            : <TaskDetail data={data} task_id={task_id} onDelete={deleteTask} sampleList={sampleList} />) : <></> 
        }
        {
          data && data.status !== "COMPLETED" ? <TaskDetailedUnfinished data={data} taskId={task_id} /> : <></>
        }
        {/* A cancelled run still shows what was measured, as a run without a result does. */}
        {data?.status === 'CANCELLED' ? <section aria-label="Measured pattern" style={{ marginTop: 16 }}><MeasuredPattern taskId={task_id} /></section> : null}
      </Container>
    </Layout>
  )
}

export default TaskPage;
