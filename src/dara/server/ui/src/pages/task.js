import React from 'react';
import styled from 'styled-components';
import Layout from '../components/Layout';
import { Alert, Badge, Button, Checkbox, Descriptions, Divider, Dropdown, Input, InputNumber, List, message, Modal, Popover, Radio, Select, Space, Spin, Switch, Table, Tabs, Tag, Tooltip, Typography } from 'antd';
import { ArrowDownOutlined, ArrowUpOutlined, CloseOutlined, CompressOutlined, CopyOutlined, DeleteOutlined, DownOutlined, DownloadOutlined, EditOutlined, EllipsisOutlined, ExpandOutlined, LeftOutlined, LineChartOutlined, MenuFoldOutlined, MenuUnfoldOutlined, RightOutlined, SaveOutlined, ScissorOutlined, SearchOutlined, SlidersOutlined } from '@ant-design/icons';
import { CrispExclamationIcon, CrispInfoIcon, CrispTargetIcon } from '../components/CrispIcons';
import Loadable from 'react-loadable'
import parse from 'html-react-parser';
import { gofTone, peakCountTone, rwpTone, toneColor } from '../components/statusTone.mjs';
import { buildRefinementView, countedUnexplained, exclusionViewRange, isTraceSelected, keepUnexplained, legendKey, readoutValue, withTreatedObserved } from '../components/refinementPlotState.mjs';
import { clampRange, finiteRange, panRangeBy, topResidualPeaks, viewChangeFromRelayout, zoomRangeBy } from '../components/plotNavigation.mjs';
import { NAVIGATION_CONFIG, NAVIGATION_DRAGMODE } from '../components/usePlotView';
import { formatParameterWithEsd, latticeParameterRows, latticeStateNote } from '../components/latticeParameters.mjs';
import { crystalliteSizeCell, microstrainCell, orientationCell, orientationSummary, showOrientationColumn } from '../components/crystalliteSize.mjs';
import { amountTag } from '../components/statusTags.mjs';
import { knownPhaseNotes, mpFallbackNotes, phaseSetUrl } from '../components/knownPhases.mjs';
import StatusTag from '../components/StatusTag';
import { PhaseSelectionButton, ReviewPanel, TaskFailurePanel, downloadReport, useTaskReview } from '../components/ResultWorkflows';
import { TaskProgress } from '../components/PracticalControls';
import ChemicalFormula, { FormulaText, SpaceGroupSymbol } from '../components/ChemicalFormula';
import FigureExportDialog, { useFigureStyle } from '../components/FigureExportDialog';
import { withFigureParams } from '../components/figureExport.mjs';
import FitCautions from '../components/FitCautionsPanel';
import { cautionBadgeStyle, cautionDisplay, cautionRemedies, cautionSortValue, cautionTooltip, countCautions } from '../components/fitCautions.mjs';
import { compareHref, listContext, positionText, resultsHref, seriesOf, taskHref } from '../components/sampleNav.mjs';
import { SMOOTH_WINDOWS, figureHref, levelRank, massBalanceText, missingCell, patternFiles, patternHref, selectionParams, treatedObservedName, treatmentQuery, unexplainedSummary, unexplainedTooltipLines, reasonsText } from '../components/confidence.mjs';
import { NOT_VERIFIED, agreementText, isIdentification, peakStatusText, pendingRefinements, phasesFoundText, refineQueuedText, refinedTasks, rirAmounts, rirText, rirWithheldText, scherrerByPhase, sizeText, stoppedRefinement, unassignedPeaks, verifyMarks } from '../components/identification.mjs';
import { navigate } from 'gatsby';
import { CELL_SHIFT_HELP, fittedShiftText, latticePercent, shiftLimitTag, sourceInfo } from '../components/quickRanking.mjs';
import { ConfidenceBanner, DisplacementTag, DownloadMenu, KpiChip, OverallTag, ScreeningTags, StateTag, VerdictTag, fileLink, menuChoice } from '../components/ConfidenceViews';
import { GuardedLink } from '../components/HeaderMenu';
import VersionsPanel, { useVersions } from '../components/VersionsPanel';
import QuickRefineProgress, { API, NOT_AVAILABLE, postJson, requestJson, useQuickRefine } from '../components/QuickRefineProgress';
import PeakCandidatesDrawer from '../components/PeakCandidatesDrawer';
import FitCompare from '../components/FitCompare';
import StructureRefineDrawer, { StructureResults } from '../components/StructureRefineDrawer';
import { structurePhases } from '../components/structureModel.mjs';
import PeakListTab from '../components/PeakListTab';
import RirSemiQuant from '../components/RirSemiQuant';
import LeBailDialog from '../components/LeBailDialog';
import useTaskAnnotations from '../components/useTaskAnnotations';
import { cleanAnnotationText, newAnnotationId, plotAnnotations, removeAnnotation, upsertAnnotation } from '../components/plotAnnotations.mjs';
import InternalStandardCard from '../components/InternalStandardCard';
import BackgroundEditor, { BackgroundCurvePanel } from '../components/BackgroundEditor';
import { addAnchor, anchorError, anchorLabel, curveWarnings, fitSeries, pchip, removeAnchor, seedAnchors, traceNumbers } from '../components/backgroundAnchors.mjs';
import useKeyboardShortcuts, { FIT_MODAL_CLASS, HELP_MODAL_CLASS } from '../components/useKeyboardShortcuts';
import { SHORTCUT_HELP, mouseHelp, sampleStep } from '../components/keyboardShortcuts.mjs';
import {
  hintsPending, observedPeak, peakFromPlotClick, peakShapes, phaseGroupNames, previewTrace, significantPeaks, updatePeakSelection,
} from '../components/peakSelection.mjs';
import { foldBoundaryExclusions, plotBoxStyle, readParamsOpen, shownDeltaRows, writeParamsOpen } from '../components/fitWorkspace.mjs';
import RefinementParamsSidebar, { clipSidebarLabel } from '../components/RefinementParamsSidebar';
import SeriesRecipeModal from '../components/SeriesRecipeModal';
import { noFitHints, searchOptionsText } from '../components/resultsList.mjs';
import { colorPhaseTraces, compositionSegments, fillIndex, fillKeys, tidyFormula, trayLine } from '../components/composition.mjs';
import { PLOT_BACKGROUND, PLOT_EXCLUDED } from '../components/plotTheme.mjs';
import {
  BASELINE_LABEL, QUICK_CHECK_HINT, REFINE_ALL_FIRST, addedLabel, alternativeLink, alternativeOfVerdict, availableComparisonBase, baselineRequest, comparisonBase,
  controlsLabel, databaseIdOf, deltaBaseText, deltaStrip, deltaText, leBailPhases, displayedCandidateOf, fitFromSearch, phaseSymbolLookup, searchWithFit,
  formulaOfPhase, isQuickCheck, canonicalSelection, knownDisplayFormula, needsBaseline, parseSelection, plotQuery, refineAllRequest, relabelPhaseTraces,
  rememberDisplayFormulas, removeManyRequest,
  referenceVariants, replacementOf, runText, selectOptionGroups, selectionLabel, spaceGroupPlotHtml, spacegroupOfPhase, versionGone, versionPhaseOptions, versionReadyText,
  weightSpread, weightText, NEAR_RWP_RATIO, phaseRecordLine, displayFormula, distinctPhaseLabel, formatSelection, formatSpaceGroup, phaseTableTsv, plainSpaceGroup, failureText } from '../components/versions.mjs';

const { Text } = Typography;
const HINT_POLL_MS = 3000;
const HINT_POLL_MAX = 60; // 3 min: right after a server start the COD pool took ~2 min

const URL = API;

async function downloadResultArchive(taskId, resultIndex) {
  const query = resultIndex === undefined ? '' : `?idx=${resultIndex}`;
  const response = await fetch(`${URL}/task/${taskId}/download${query}`);
  if (!response.ok) {
    let detail = '';
    try {
      const body = await response.json();
      detail = typeof body.detail === 'string' ? body.detail : '';
    } catch (_) {
      // No JSON: the HTTP status stays in the browser's log; the page says what failed.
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
      message.error(`Could not download the result. ${failureText(error, 'Try again.')}`);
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
  font-size: var(--dara-font-12);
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
  margin-bottom: var(--dara-space-3);
`

const ResultTitleContainer = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
`

/* Sticky table headers inside the workspace's short tab pane: single-table CSS sticky avoids
   rc-table split-header clipping while .ant-tabs-content-holder provides both X and Y scroll. */
const WorkspaceMain = styled.div`
  .dara-ws-tabs .dara-fit-table {
    max-width: none;
  }
  .dara-ws-tabs .ant-table table {
    width: max-content;
    min-width: 100%;
  }
  .dara-ws-tabs thead.ant-table-thead > tr > th {
    position: sticky;
    top: var(--dara-ws-sticky-top, 0px);
    z-index: 3;
    background: var(--dara-surface);
    box-shadow: inset 0 -1px 0 var(--dara-border-strong);
  }
  .dara-ws-tabs thead.ant-table-thead > tr > th.ant-table-column-has-sorters:hover {
    background: var(--dara-surface-sunken);
  }
  .dara-ws-tabs .ant-table-thead > tr > th.dara-ws-actions-col,
  .dara-ws-tabs .ant-table-tbody > tr > td.dara-ws-actions-col {
    position: sticky;
    right: 0;
    padding-left: var(--dara-space-2);
    padding-right: var(--dara-space-2);
    background: var(--dara-surface);
    text-align: center;
  }
  .dara-ws-tabs .ant-table-thead > tr > th.dara-ws-actions-col {
    z-index: 4;
  }
  .dara-ws-tabs .ant-table-tbody > tr > td.dara-ws-actions-col {
    z-index: 2;
  }
  .dara-ws-tabs .ant-table-tbody > tr.ant-table-row:hover > td.dara-ws-actions-col {
    background: var(--dara-surface-sunken);
  }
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
const plotValues = new Map();

function plotUrl(taskId, plotId) {
  return `${URL}/task/${taskId}/plot${plotQuery(plotId === null ? 'best' : plotId)}`;
}

function peekPlot(taskId, plotId) {
  if (taskId === undefined || plotId === undefined) return undefined;
  return plotValues.get(plotUrl(taskId, plotId));
}

// The plot of a fit could not be read (the HTTP status stays in the browser's log).
const PLOT_FAILED = 'The plot could not be loaded. Reload the page; if it fails again, restart AUTRIX.';

function loadPlot(taskId, plotId) {
  const requestUrl = plotUrl(taskId, plotId);
  if (!plotRequests.has(requestUrl)) {
    const request = fetch(requestUrl)
      .then(response => {
        if (!response.ok) throw new Error(PLOT_FAILED);
        return response.json();
      })
      // Older servers returned a JSON string. Keep compatibility while the
      // direct JSON response rolls out.
      .then(response => {
        const parsed = typeof response === 'string' ? JSON.parse(response) : response;
        if (plotValues.size >= 24) plotValues.delete(plotValues.keys().next().value);
        plotValues.set(requestUrl, parsed);
        return parsed;
      })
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


/** A plot-toolbar switch with its label: the label is clickable and sits tight to its switch; its tooltip shows on hover and on keyboard focus. */
function PlotSwitch({ label, ariaLabel = label, help, checked, onChange, spread = false }) {
  return <Tooltip title={help} mouseEnterDelay={0.35}>
    <label className="dara-toolbar-item" style={spread ? { justifyContent: 'space-between', width: '100%' } : undefined}>
      <span>{label}</span>
      <Switch size="small" aria-label={ariaLabel} checked={checked} onChange={onChange} />
    </label>
  </Tooltip>;
}

const ANNOTATING_HINT = 'Click pattern to add label, drag to move, click label to edit/delete';
const SCALE_OPTIONS = [
  { value: 'linear', label: 'Linear' },
  { value: 'sqrt', label: '√I' },
  { value: 'log', label: 'Log' },
];

function dedupeRanges(ranges = []) {
  const seen = new Set();
  const out = [];
  for (const item of ranges) {
    if (!Array.isArray(item) || item.length < 2) continue;
    const [lo, hi] = [Number(item[0]), Number(item[1])];
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) continue;
    const key = `${lo.toFixed(4)}:${hi.toFixed(4)}`;
    if (!seen.has(key)) { seen.add(key); out.push([lo, hi]); }
  }
  return out;
}

function exclusionsOfFit(versionNumber, versionData, taskExcluded) {
  if (versionNumber && versionData) {
    const raw = versionData.refinement_params?.excluded_ranges ?? versionData.background?.excluded_ranges ?? [];
    return dedupeRanges(raw);
  }
  return dedupeRanges(taskExcluded || []);
}

function formatSignedResidual(value) {
  const abs = Math.abs(value);
  const sign = value >= 0 ? '+' : '−';
  const mag = abs >= 10 ? Math.round(abs).toLocaleString('en-US') : abs.toFixed(2);
  return `${sign}${mag}`;
}

/** Inline text field of a plot label clamped within plot bounds: Enter or leaving saves, Esc cancels. */
function AnnotationEditor({ editor, bounds = null, onCommit, onCancel, onDelete }) {
  const [text, setText] = React.useState(editor.text);
  const done = React.useRef(false);
  const finish = action => { if (!done.current) { done.current = true; action(); } };
  const maxLeft = Number.isFinite(bounds?.width) ? Math.max(8, bounds.width - (onDelete ? 276 : 240)) : null;
  const maxTop = Number.isFinite(bounds?.height) ? Math.max(8, bounds.height - 40) : null;
  const left = maxLeft === null ? Math.max(8, editor.px) : Math.max(8, Math.min(editor.px, maxLeft));
  const top = maxTop === null ? Math.max(8, editor.py - 4) : Math.max(8, Math.min(editor.py - 4, maxTop));
  return <div className="dara-annotation-editor" style={{ left, top }}>
    <Input size="small" autoFocus value={text} maxLength={120} placeholder="Label text" aria-label="Annotation text" style={{ width: 220 }}
      onChange={event => setText(event.target.value)}
      onKeyDown={event => {
        if (event.key === 'Enter') { event.preventDefault(); finish(() => onCommit(text)); }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(onCancel); }
      }}
      onBlur={() => finish(() => onCommit(text))} />
    {onDelete ? <Tooltip title="Delete this label"><Button size="small" danger icon={<DeleteOutlined aria-hidden="true" />} aria-label="Delete label"
      onMouseDown={event => event.preventDefault()} onClick={() => finish(onDelete)} /></Tooltip> : null}
  </div>;
}

const RefinementPlot = React.forwardRef(function RefinementPlot({
  task_id, plot_id, excludedRanges = [], peaks = [], onPeakClick, previewSticks = null, onGroups, title = null, phaseColor = null, phaseLegend = null,
  // 2θ of the unexplained peaks the page counts (countedUnexplained); null draws the server's markers as they are.
  unexplained = null,
  // Background curve editing: {anchors, selected, onChange, onAdd, onRemove, onSelect, blocked(x)} or null.
  anchorEdit = null,
  // The default serves the identification page; the workspace passes height="fill", the task page its own clamp.
  height = 'clamp(340px, min(62vh, calc(100vh - 320px)), 1000px)', compact = false, fitName = null,
  // Display treatment of the observed trace ({kalpha2, smooth}) and its setter; null hides the control.
  display = null, onDisplayChange = null,
  // Told whether label editing is on, when the caller shows the hint (and pauses its own peak-click hint).
  onAnnotatingChange = null,
  // An identification draws reference sticks: no phase profiles, Bragg rows or fit diagnostics to switch.
  identification = false,
  excludeActive = false, onToggleExcludeMode = null, rangeSelectMode = null, onRangeSelect = null, onExclusionClick = null,
}, ref) {
  const [plot, setPlot] = React.useState(() => peekPlot(task_id, plot_id));
  const [loadingPlot, setLoadingPlot] = React.useState(false);
  const loadedTaskRef = React.useRef(task_id);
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
  React.useEffect(() => {
    if (excludeActive) {
      setAnnotating(false);
      setLabelEditor(null);
    }
  }, [excludeActive]);
  const lastLegendKey = React.useRef(null);
  const sameLegendClicked = React.useRef(false);
  // Cursor readout written straight to the DOM, so hovering never re-renders the plot.
  const readoutRef = React.useRef(null);
  const hoveredTraceRef = React.useRef(null);
  const cursorXRef = React.useRef(null);
  const [helpOpen, setHelpOpen] = React.useState(false);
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
  // A plot inside a scrolling page leaves the wheel to the page: there Ctrl+wheel (or a pinch) zooms,
  // and touch swipes scroll the page instead of Plotly cancelling touchstart (RA15).
  const wheelNeedsCtrl = compact || identification;
  React.useEffect(() => {
    const element = containerRef.current;
    if (!wheelNeedsCtrl || !element) return undefined;
    const stopTouch = event => event.stopPropagation();
    element.addEventListener('touchstart', stopTouch, { capture: true, passive: true });
    return () => element.removeEventListener('touchstart', stopTouch, { capture: true });
  }, [wheelNeedsCtrl, plot]);
  // Banner unexplained-peak buttons zoom the inline plot to ±1° (F12), reusing Max residual's relayout path.
  React.useEffect(() => {
    if (!compact || typeof window === 'undefined') return undefined;
    const onZoomPeak = event => {
      const tt = Number(event?.detail?.twoTheta);
      const half = Number(event?.detail?.half) || 1;
      if (!Number.isFinite(tt)) return;
      setXRange(clampRange([tt - half, tt + half], finiteRange(latest.current.plot?.layout?.xaxis?.range)));
      setYRange(null);
      const section = containerRef.current?.closest?.('.dara-inline-fit') || containerRef.current;
      section?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    };
    window.addEventListener('dara:zoom-peak', onZoomPeak);
    return () => window.removeEventListener('dara:zoom-peak', onZoomPeak);
  }, [compact]);
  // Dismiss an open plot-help tooltip on Escape without moving focus or closing the workspace modal (RA8).
  React.useEffect(() => {
    if (!helpOpen || typeof window === 'undefined') return undefined;
    const onKey = event => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setHelpOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [helpOpen]);
  React.useImperativeHandle(ref, () => ({
    reset: () => { setXRange(null); setYRange(null); setResidualIndex(-1); setResetKey(value => value + 1); },
    toggleFitY: () => { setFitY(value => !value); setYRange(null); },
    zoomTo: (lo, hi) => {
      const a = Number(lo);
      const b = Number(hi);
      if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) return;
      // Clamped as drawn, so the state is the window on screen (Figure… offers it as "Current zoom").
      setXRange(clampRange([Math.min(a, b), Math.max(a, b)], finiteRange(latest.current.plot?.layout?.xaxis?.range)));
      setYRange(null);
    },
    // Keys: `factor` × the 2θ window about its centre (0.5 in, 2 out); `fraction` of its width sideways (negative: left).
    zoomBy: factor => {
      const next = zoomRangeBy(latest.current.xRange, factor, finiteRange(latest.current.plot?.layout?.xaxis?.range));
      if (next) setXRange(next);
    },
    panBy: fraction => {
      const next = panRangeBy(latest.current.xRange, fraction, finiteRange(latest.current.plot?.layout?.xaxis?.range));
      if (next) setXRange(next);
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
    setError('');
    setSelection({});
    setYRange(null);
    setResidualIndex(-1);
    const applyResponse = response => {
      // x can also arrive packed (Plotly's typed-array JSON): then the view clamps the kept range.
      const xs = (response?.data || []).find(trace => !trace.meta && trace.name === 'Observed')?.x;
      const observed = Array.isArray(xs) ? xs.filter(Number.isFinite) : [];
      const covered = range => !observed.length
        || (Math.min(...range) >= observed.reduce((a, b) => Math.min(a, b)) && Math.max(...range) <= observed.reduce((a, b) => Math.max(a, b)));
      setXRange(range => (Array.isArray(range) && covered(range) ? range : null));
      setPlot(response);
      setLoadingPlot(false);
      if (onGroups) onGroups(phaseGroupNames(response));
    };
    if (task_id !== loadedTaskRef.current) {
      loadedTaskRef.current = task_id;
      setPlot(undefined);
      if (onGroups) onGroups([]);
    }
    if (task_id === undefined || plot_id === undefined) {
      setLoadingPlot(false);
      return undefined;
    }
    const cached = peekPlot(task_id, plot_id);
    if (cached) {
      applyResponse(cached);
      return undefined;
    }
    // Keep the previous fit of the same task on screen while loading the next (zero blank flash).
    setLoadingPlot(true);
    let active = true;
    loadPlot(task_id, plot_id)
      .then(response => {
        if (!active) return;
        applyResponse(response);
      })
      .catch(error => { if (active) { setLoadingPlot(false); setError(failureText(error, PLOT_FAILED)); } });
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
      .catch(failure => { if (active) setTreated({ query: treatment, error: failureText(failure) }); });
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
  // One object while the traces read the same: their arrays then stay the same objects, and a zoom
  // redraws without Plotly recalculating every trace.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const labeledPlot = React.useMemo(() => (plot ? { ...plot, data: labeled } : null), [plot, labelKey, shownTreated]);
  const view = React.useMemo(() => (labeledPlot ? buildRefinementView(labeledPlot, {
    selection, showDiagnostics, showPhaseProfiles, showReflections, scale, yRange, xRange, fitY, plotWidth, title, hklLabels, dAxis, plotHeight,
    userLabels: showAnnotations || annotating ? annotations : [], rawFit: Boolean(shownTreated),
  }) : null),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [labeledPlot, shownTreated, selection, showDiagnostics, showPhaseProfiles, showReflections, scale, yRange, xRange, fitY, plotWidth, title, hklLabels, dAxis, plotHeight,
    annotations, showAnnotations, annotating]);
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
      const toPlotY = value => (scale === 'sqrt' ? Math.sqrt(Math.max(value, 0)) : value);
      traces = [...traces,
        { x: grid, y: pchip(anchors, grid).map(toPlotY), type: 'scatter', mode: 'lines', name: 'Edited background', meta: 'bg-curve',
          // Not in plot.data, so the legend click handlers could not toggle it.
          line: { color: PLOT_BACKGROUND, width: 2 }, hoverinfo: 'skip', showlegend: false },
        { x: anchors.map(point => point[0]), y: anchors.map(point => toPlotY(point[1])),
          customdata: anchors.map(point => point[1]), type: 'scatter', mode: 'markers', name: 'Anchors',
          meta: 'bg-anchors', cliponaxis: false, showlegend: false,
          marker: { size: 7, color: anchors.map((_, index) => (index === selected ? PLOT_BACKGROUND : 'rgba(255,255,255,0)')), line: { color: PLOT_BACKGROUND, width: 1.5 } },
          hovertemplate: '2θ %{x:.3f}°<br>%{customdata:.1f}<extra>Anchor</extra>' }];
    }
    return traces;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, previewSticks, plot, scale, grid, anchorKey]);
  const anchorEditing = React.useMemo(() => (editing && grid ? {
    ...anchorEdit, scale, curveOf: (anchors, xs) => pchip(anchors, xs || grid),
  } : null),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [editing, grid, anchorKey, anchorEdit?.onChange, scale]);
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
    setXRange(clampRange([peak.twoTheta - 2, peak.twoTheta + 2], view?.fullXRange));
    setYRange(null);
  };
  const peaksKey = JSON.stringify(peaks);
  const labelsShown = (showAnnotations || annotating) && annotations.length > 0;
  // Excluded ranges and selected peaks cross the Bragg band (y axis 3) as they cross the pattern.
  const bandToo = shapes => (view?.layout?.yaxis3
    ? [...shapes, ...shapes.filter(shape => shape.yref === 'y domain').map(shape => ({ ...shape, yref: 'y3 domain' }))] : shapes);
  const layout = React.useMemo(() => (view ? { ...view.layout, autosize: true,
    annotations: [...(view.layout.annotations || []), ...(labelsShown ? plotAnnotations(annotations, { scale, xRange: view.layout.xaxis?.range }) : [])],
    shapes: [...(view.layout.shapes || []), ...bandToo([...excludedRanges.flatMap(([x0, x1]) => [
      { type: 'rect', xref: 'x', yref: 'y domain', x0, x1, y0: 0, y1: 1, fillcolor: PLOT_EXCLUDED, line: { width: 0 }, layer: 'below' },
      { type: 'rect', xref: 'x2', yref: 'y2 domain', x0, x1, y0: 0, y1: 1, fillcolor: PLOT_EXCLUDED, line: { width: 0 }, layer: 'below' },
    ]), ...peakShapes(peaks)])],
    dragmode: NAVIGATION_DRAGMODE,
    uirevision: `${task_id}-${plot_id}-${resetKey}` } : null),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [view, excludedKey, peaksKey, task_id, plot_id, resetKey, annotations, labelsShown, scale]);
  // Label editing (RefinementPlotly attachAnnotating): the labels follow the view's own annotations.
  const annotationOffset = view?.layout?.annotations?.length || 0;
  const annotate = annotating && !compact && !anchorEdit && !excludeActive ? {
    offset: annotationOffset, ids: annotations.map(item => item.id), scale,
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
  // A figure is saved through the Figure… dialog of the Download menu (one export control): no mode bar.
  const config = React.useMemo(() => ({ responsive: true, displaylogo: false, ...NAVIGATION_CONFIG, displayModeBar: false }), []);
  // Plotly keeps the handlers of its last redraw; these stable ones always call the current render's.
  const handlers = React.useRef({});
  const plotHandlers = React.useMemo(() => Object.fromEntries(['onLegendClick', 'onLegendDoubleClick', 'onDoubleClick', 'onClick', 'onHover', 'onUnhover',
    'onAfterPlot', 'onCursor', 'onNavigate', 'onRelayout'].map(name => [name, (...args) => handlers.current[name](...args)])), []);
  if (error) return <Alert type="error" showIcon message={error} />;
  // The container is measured while loading too, so the first draw already has the final width.
  if (!plot) return <div ref={containerRef} style={{ ...plotBoxStyle(height, true), display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Spin /></div>;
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
    // Only a phase is isolated: a double-click on Observed, a curve or a marker row changes nothing.
    const clicked = plot.data[event.curveNumber];
    if (!clicked?.legendgroup) return false;
    const selectedKey = legendKey(clicked, event.curveNumber);
    setSelection(previous => {
      // The second double-click on the phase shown alone shows all phases again.
      const alone = plot.data.every((trace, index) => !trace.legendgroup
        || (legendKey(trace, index) === selectedKey) === isTraceSelected(trace, index, previous));
      return Object.fromEntries(plot.data.map((trace, index) => [legendKey(trace, index),
        trace.legendgroup ? alone || legendKey(trace, index) === selectedKey : isTraceSelected(trace, index, previous)]));
    });
    setYRange(null);
    return false;
  };
  const handleClick = event => {
    if (!onPeakClick || annotate) return;
    const peak = peakFromPlotClick(plot, event);
    if (peak !== null) onPeakClick(peak, Boolean(event.event?.ctrlKey || event.event?.metaKey || event.event?.shiftKey));
  };
  const wavelength = Number(plot.layout?.meta?.wavelength_angstrom);
  // The readout follows the mouse over the panels (2θ, d) and clears when it leaves; the curve under
  // the mouse adds its name and value (hover events), until it is left or the plot is redrawn.
  const readoutCell = key => readoutRef.current?.querySelector(`[data-k="${key}"]`);
  const setReadout = (key, text) => { const cell = readoutCell(key); if (cell) cell.textContent = text; };
  const writeTraceValue = (trace, twoTheta) => {
    const displayY = readoutValue(trace, twoTheta, scale);
    setReadout('i', !Number.isFinite(displayY) ? '' : trace?.meta === 'difference' ? formatSignedResidual(displayY)
      : !['y2', 'y3'].includes(trace?.yaxis) ? Math.round(displayY).toLocaleString('en-US') : '');
  };
  const hidePoint = () => {
    hoveredTraceRef.current = null;
    const part = readoutCell('p');
    if (part) part.hidden = true;
  };
  const showCursor = twoTheta => {
    cursorXRef.current = twoTheta;
    const element = readoutRef.current;
    if (!element) return;
    element.classList.toggle('dara-readout-live', twoTheta !== null);
    if (twoTheta === null) { hidePoint(); return; }
    const d = wavelength > 0 ? wavelength / (2 * Math.sin((twoTheta * Math.PI) / 360)) : null;
    setReadout('x', twoTheta.toFixed(3));
    setReadout('d', Number.isFinite(d) ? d.toFixed(4) : '–');
    if (hoveredTraceRef.current) writeTraceValue(hoveredTraceRef.current, twoTheta);
  };
  const showReadout = event => {
    const point = event?.points?.[0];
    const part = readoutCell('p');
    if (!point || !part) return;
    // Names may carry <sub>/<i> or overline spans (phase labels); everything else in them is shown as text.
    const trace = point.data ? { ...point.data, x: point.fullData?.x ?? point.data.x, y: point.fullData?.y ?? point.data.y } : point.fullData;
    const name = String(trace?.name || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/&lt;(\/?)(sub|i)&gt;/g, '<$1$2>')
      .replace(/&lt;span style="text-decoration:\s*overline"&gt;([^&<>]*)&lt;\/span&gt;/g, '<span style="display:inline-block;line-height:0.9;border-top:1px solid currentColor">$1</span>');
    const cell = readoutCell('n');
    if (cell) cell.innerHTML = name;
    hoveredTraceRef.current = name ? trace : null;
    // Pair the hovered curve's name with its interpolated intensity at the cursor 2θ, never a distant 2-D point (RP3).
    const at = Number.isFinite(cursorXRef.current) ? cursorXRef.current : Number(event?.xvals?.[0]);
    writeTraceValue(trace, at);
    part.hidden = !name;
  };
  handlers.current = {
    onLegendClick: toggleLegend,
    onLegendDoubleClick: isolateLegend,
    onDoubleClick: () => { if (!editing && !excludeActive && !annotatingNow) resetView(); },
    onClick: handleClick,
    onHover: showReadout,
    onUnhover: hidePoint,
    onAfterPlot: hidePoint,
    onCursor: showCursor,
    // Wheel and pan: the window is drawn once, with its Auto-Y range and labels.
    onNavigate: (range, nextY) => {
      if (range) setXRange(clampRange(range, view.fullXRange));
      if (nextY !== undefined) setYRange(nextY);
    },
    onRelayout: event => {
      const change = viewChangeFromRelayout(event, { full: view.fullXRange });
      if ('xRange' in change) setXRange(change.xRange);
      // A y box (Auto-Y off) becomes the data window; the bands are drawn below it.
      if ('yRange' in change) setYRange(change.yRange);
    },
  };
  // Markers as drawn: the page's count of unexplained peaks may leave none.
  const hasDiagnosticMarkers = Boolean(legendLabeled?.some(trace => trace?.meta === 'diagnostic'
    && (Array.isArray(trace.x) ? trace.x.some(Number.isFinite) : Boolean(trace.x?.bdata))));
  const activeResidual = residualPeaks.length
    ? residualPeaks[residualIndex >= 0 && residualIndex < residualPeaks.length ? residualIndex : 0]
    : null;
  const residualButton = activeResidual ? <Tooltip
    title={residualIndex >= 0
      ? `2θ ${activeResidual.twoTheta.toFixed(2)}° (ΔI ${formatSignedResidual(activeResidual.residual)}), click for next`
      : `Jump to largest residual: 2θ ${activeResidual.twoTheta.toFixed(2)}° (ΔI ${formatSignedResidual(activeResidual.residual)})`}>
    <Button size="small" icon={<CrispTargetIcon aria-hidden="true" />} onClick={jumpResidual}>
      {residualIndex >= 0 ? `Residual ${residualIndex + 1}/${residualPeaks.length}` : 'Max residual'}
    </Button>
  </Tooltip> : null;
  const activeDisplayCount = (dAxis && wavelength > 0 ? 1 : 0)
    + (onDisplayChange && kalpha2Offered && display?.kalpha2 ? 1 : 0)
    + (onDisplayChange && display?.smooth ? 1 : 0);
  const displayMenuContent = <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 200 }}>
    {wavelength > 0 ? <PlotSwitch spread label="d axis" help="Top d-spacing axis (Å, Kα1)" checked={dAxis} onChange={setDAxis} /> : null}
    {hasDiagnosticMarkers ? <PlotSwitch spread label="Markers" ariaLabel="Peak markers" help="Unexplained-peak and diagnostic markers" checked={showDiagnostics} onChange={setShowDiagnostics} /> : null}
    {annotations.length ? <PlotSwitch spread label="Labels" ariaLabel="Show annotations" help="Show plot annotations" checked={labelsShown}
      onChange={value => { setShowAnnotations(value); if (!value) { setAnnotating(false); setLabelEditor(null); } }} /> : null}
    {onDisplayChange ? <>
      <Divider style={{ margin: '2px 0' }} />
      <Tooltip title={identification ? 'Display only; peak tables use raw data' : 'Display only; fit, residual, and tables use raw data'}>
        <span className="dara-toolbar-caption">Display only</span>
      </Tooltip>
      {kalpha2Offered ? <PlotSwitch spread label="Strip Kα2" help="Rachinger Kα2 stripping (I(Kα2)/I(Kα1) = 0.5)"
        checked={Boolean(display.kalpha2)} onChange={checked => onDisplayChange({ ...display, kalpha2: checked })} /> : null}
      <label className="dara-toolbar-item" style={{ justifyContent: 'space-between', width: '100%' }}>
        <Tooltip title="Savitzky–Golay smoothing (order 2, window in points)"><span>Smooth</span></Tooltip>
        <Select size="small" aria-label="Smoothing window" value={display.smooth} onChange={value => onDisplayChange({ ...display, smooth: value })} style={{ width: 80 }}
          options={SMOOTH_WINDOWS.map(points => ({ value: points, label: points ? `${points} pts` : 'Off' }))} />
      </label>
    </> : null}
  </div>;
  const hasDisplayMenu = wavelength > 0 || hasDiagnosticMarkers || annotations.length > 0 || Boolean(onDisplayChange);
  const hklSwitch = <PlotSwitch label="hkl" ariaLabel="hkl labels" help="hkl labels: Miller indices of the strongest visible reflections" checked={hklLabels}
    onChange={value => { setHklLabels(value); setYRange(null); }} />;
  const helpText = `Drag: zoom; Shift/right-drag: pan; ${wheelNeedsCtrl ? 'Ctrl+wheel' : 'Wheel'}: zoom 2θ; Double-click: reset; Click legend: toggle phase${onPeakClick ? '; Click peak: search (Ctrl+click: multi)' : ''}; ?: shortcuts`;
  const helpId = `dara-plot-help-${compact ? 'inline' : identification ? 'ident' : 'ws'}`;
  const navigationHelp = <Tooltip trigger={['hover', 'focus']} open={helpOpen} onOpenChange={setHelpOpen} title={helpText}>
    <button type="button" className="dara-plot-help" aria-label="Plot navigation help" aria-describedby={helpId}
      style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 22, height: 22, padding: 0, border: 0,
        borderRadius: 'var(--dara-radius)', background: 'none', color: 'var(--dara-text-hint)', fontSize: 'var(--dara-font-14)',
        lineHeight: 1, cursor: 'help' }}
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setHelpOpen(false); } }}>
      <CrispInfoIcon aria-hidden="true" /><span id={helpId} hidden>{helpText}</span>
    </button>
  </Tooltip>;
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
      <div className="dara-toolbar-group" aria-label="Shown on the plot">{hklSwitch}</div>
      <div className="dara-toolbar-group">
        {residualButton}
        <Button size="small" onClick={resetView}>Reset zoom</Button>
        {navigationHelp}
      </div>
    </div> : <div className="dara-toolbar dara-plot-toolbar">
      {/* Axes | primary overlays | display popover & view */}
      <div className="dara-toolbar-group" aria-label="Axes">
        <label className="dara-toolbar-item">
          <span>Scale</span>
          <Select size="small" aria-label="Intensity scale" value={scale} onChange={value => { setScale(value); setYRange(null); }} style={{ width: 80 }}
            options={SCALE_OPTIONS} />
        </label>
        <PlotSwitch label="Auto-Y" help="Auto-Y: fit the intensity axis to the visible 2θ range (F)" checked={fitY} onChange={value => { setFitY(value); setYRange(null); }} />
      </div>
      <div className="dara-toolbar-group" aria-label="Shown on the plot">
        {identification ? null : <>
          <PlotSwitch label="Profiles" ariaLabel="Phase profiles" help="Phase profiles: the calculated pattern of each phase" checked={showPhaseProfiles} onChange={setShowPhaseProfiles} />
          <PlotSwitch label="Bragg" ariaLabel="Bragg positions" help="Bragg positions: a row of reflection ticks for each phase" checked={showReflections} onChange={value => { setShowReflections(value); setYRange(null); }} />
        </>}
        {hklSwitch}
        {anchorEdit ? null : <Tooltip title="Add/edit plot annotations">
          <Button size="small" type={annotating ? 'primary' : 'default'} icon={<EditOutlined aria-hidden />} aria-pressed={annotating}
            onClick={() => { setAnnotating(value => !value); setLabelEditor(null); setShowAnnotations(true); }}>Annotate</Button></Tooltip>}
        {identification || anchorEdit || !onToggleExcludeMode ? null : <Tooltip title="Drag across the plot to exclude a 2θ interval; click a shaded band to remove it">
          <Button size="small" className="dara-ws-toggle" type="default" icon={<ScissorOutlined aria-hidden="true" />} aria-pressed={excludeActive}
            onClick={() => { if (!excludeActive) { setAnnotating(false); setLabelEditor(null); } onToggleExcludeMode(); }}>Exclude 2θ</Button>
        </Tooltip>}
      </div>
      <div className="dara-toolbar-group">
        {hasDisplayMenu ? <Popover trigger="click" placement="bottomRight" title="Display options" content={displayMenuContent}>
          <Button size="small" className="dara-ws-toggle" aria-pressed={activeDisplayCount > 0} aria-haspopup="dialog">
            Display
            {activeDisplayCount ? <span style={{ display: 'inline-block', width: 6, height: 6, borderRadius: '50%', background: '#ffffff', marginLeft: 5, verticalAlign: 'middle' }} aria-label={`${activeDisplayCount} active`} /> : null}
            {' '}<DownOutlined aria-hidden />
          </Button>
        </Popover> : null}
        {residualButton}
        <Button size="small" onClick={resetView}>Reset zoom</Button>
        {navigationHelp}
      </div>
    </div>}
    {treatment && treated?.query === treatment && treated.error ? <div style={{ marginBottom: 4 }}><Text type="secondary" style={{ fontSize: 12 }}>
      {`Display options not applied: the plot shows the measured pattern. ${treated.error}`}</Text></div> : null}
    <div ref={readoutRef} className="dara-readout" aria-label="Cursor position">
      <span className="dara-readout-hint" />
      <span className="dara-readout-value">2θ <b data-k="x">–</b>°</span>
      {wavelength > 0 ? <span className="dara-readout-value">d <b data-k="d">–</b> Å</span> : null}
      <span className="dara-readout-value" data-k="p" hidden><span data-k="n" /> <b data-k="i" /></span>
    </div>
    {annotate ? <div className="dara-footnote" style={{ marginBottom: 4 }}>{ANNOTATING_HINT}</div> : null}
    <div ref={containerRef} tabIndex={0} role="group" aria-label={identification ? 'Pattern plot' : fitName ? `Fit plot, ${fitName}` : 'Fit plot'} className="dara-plot-box" style={{ ...plotBoxStyle(height), position: 'relative', opacity: loadingPlot ? 0.72 : 1, transition: 'opacity 120ms ease' }}>
    <Plotly key={String(task_id)} data={data} xBounds={view.fullXRange} layout={layout} config={config} anchorEdit={anchorEditing} annotate={annotate} wheelNeedsCtrl={wheelNeedsCtrl}
      rangeSelectMode={rangeSelectMode} onRangeSelect={onRangeSelect} onExclusionClick={onExclusionClick} excludedRanges={excludedRanges}
      {...plotHandlers} useResizeHandler style={{ height: height === 'fill' ? '100%' : height, width: '100%' }} />
    {labelEditor && annotate ? <AnnotationEditor key={`${labelEditor.id}-${labelEditor.px}-${labelEditor.py}`} editor={labelEditor} bounds={{ width: plotWidth, height: plotHeight }} onCommit={commitLabel}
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

function PhaseIdentity({ reference, formulaHtml, metadata, compact = false, showDatabaseId = false, dotColor = null }) {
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
    {dbNode ? <>{baseSecondary.length ? ', ' : ''}{dbNode}</> : null}
  </> : null;

  return (
    <span className="phase-identity" style={{ display: 'inline-flex', flexDirection: 'column', lineHeight: 1.35 }}>
      <span className="phase-identity-primary" style={{ fontWeight: 600 }}>{!compact && dotColor ? <i className="dara-phase-dot" aria-hidden="true" style={{ background: dotColor }} /> : null}<span className="phase-identity-formula">{primary}</span>
        {/* Compact rows still name the space group: candidates often differ only by polymorph. In a
            narrow tray compartment it wraps out of sight as a whole instead of being cut. */}
        {compact && phase.spaceGroup ? <span className="phase-identity-sg" style={{ fontWeight: 400, color: 'var(--dara-text-secondary)' }}>{' ('}{metadata?.database_spacegroup_symbol || metadata?.spacegroup_symbol ? <SpaceGroupSymbol symbol={metadata.database_spacegroup_symbol || metadata.spacegroup_symbol} /> : formatSpaceGroup(null, phase.spaceGroup)}{showDatabaseId && parsedPhase.databaseId ? `, ${databaseLabel(parsedPhase.databaseId)}` : ''}{')'}</span> : null}</span>
      {!compact && secondary ? <span className="phase-identity-secondary" style={{ fontSize: 'var(--dara-font-12)', color: 'var(--dara-text-secondary)' }}>{secondary}</span> : null}
    </span>
  );
}

/** The peak counts that need a look (no zero-count tags); `null` when every count is zero. */
function PeakDiagnosticTags({ diagnostics }) {
  if (!diagnostics) return <Text type="secondary">Diagnostics unavailable</Text>;
  const counts = diagnostics?.counts || {};
  const unexplained = unexplainedSummary(diagnostics);
  const unexplainedCount = unexplained ? unexplained.significant + unexplained.minor + unexplained.instrument : Number(counts.missing) || 0;
  if (!unexplainedCount && !counts.extra && !counts.intensity_mismatch) return null;
  return (
    <Space size="small" wrap>
      {!unexplainedCount ? null : unexplained ? (
        <Tooltip title={<div style={{ whiteSpace: 'pre-line' }}>{unexplainedTooltipLines(diagnostics).join('\n') || 'No unexplained peaks.'}</div>}>
          <Tag color={unexplained.color}>{unexplained.text}</Tag>
        </Tooltip>
      ) : (
        <Tag color={toneColor(peakCountTone(counts.missing))}>{`Unexplained ${counts.missing}`}</Tag>
      )}
      {counts.extra ? <Tag>{`Extra ${counts.extra}`}</Tag> : null}
      {counts.intensity_mismatch ? <Tag>{`Intensity mismatch ${counts.intensity_mismatch}`}</Tag> : null}
    </Space>
  );
}

function formatMetric(value, digits = 2) {
  return value === null || value === undefined || Number.isNaN(Number(value))
    ? '—' : Number(value).toFixed(digits);
}

/**
 * Rwp, GOF and DW chips with one plain sentence each (as the page's verdict bar), as loose chips
 * of the row they sit in. `dwOnly`: in a delta row that already has Rwp and GOF.
 */
function FitQualitySummary({ quality, cautions = null, dwOnly = false }) {
  if (!quality) return <Text type="secondary">Fit statistics unavailable</Text>;
  const dwVal = Number(quality.durbin_watson);
  const dwWarn = Number.isFinite(dwVal) && dwVal < 1;
  const dw = <KpiChip label="DW" value={formatMetric(quality.durbin_watson)} review={dwWarn}
    tip="Durbin–Watson: 2 means independent residuals; below 1 the e.s.d. values are underestimated." />;
  if (dwOnly) return dw;
  const details = `Weighted-profile R-factor over 2θ ${formatMetric(quality.two_theta_min)}–${formatMetric(quality.two_theta_max)}°; Rexp ${formatMetric(quality.rexp)} %, Rp ${formatMetric(quality.rp)} %.`;
  return <>
    <KpiChip label="Rwp" value={`${formatMetric(quality.rwp)} %`} review={rwpTone(quality.rwp, cautions) === 'review'} tip={details} />
    <KpiChip label="GOF" value={formatMetric(quality.gof)} review={gofTone(quality.gof) === 'review'} tip="Goodness of fit, Rwp / Rexp; flagged above 3." />
    {dw}
  </>;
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
      <div key={`${item.candidate}-${item.phase}`}>{`${phaseRecordLine(item.phase)} (${PRUNE_REASON[item.reason] || item.reason}${item.weight_percent == null ? '' : `, ${weightText(item.weight_percent)} wt%`})`}</div>)}</div>}>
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

/** Preferred-orientation cell of a phase (`orientationCell`) when the fit says anything about it; no
 * strength: the refinement listing gives none. */
const orientationView = row => orientationCell(row.preferred_orientation);

/** The background of the automatic fit: "Auto" (BGMN does not report its number of terms), "n terms", "manual curve (n points)". */
const backgroundText = model => (model?.mode === 'fixed' ? `${model.terms} terms`
  : model?.mode === 'curve' ? `manual curve (${model.anchors} points)` : model?.mode === 'auto' ? 'Auto' : null);

const isAngleRow = row => (row.names || []).some(name => name === 'alpha' || name === 'beta' || name === 'gamma') || /^[αβγ]/.test(row.label || '');

function renderLatticeItem(value, index, prefix = '') {
  const valText = formatParameterWithEsd(value.parameter);
  if (!valText) return null;
  const stateTag = latticeStateNote(value) ? <StatusTag kind={value.state === 'at_limit' ? 'at_limit' : 'fixed'}
    tooltip={value.state === 'at_limit' ? 'Parameter hit refinement bound (no e.s.d.).' : 'Fixed at database cell (not refined).'} /> : null;
  const item = <span key={`${prefix}${value.label}-${index}`} className="dara-lp-item"
    style={value.fixed ? { color: 'var(--dara-text-secondary)' } : undefined}>
    <span className="dara-lp-key">{value.label}</span>
    <span className="dara-lp-eq">=</span>
    <span>{valText}{stateTag}</span>
  </span>;
  if (value.fixed) return <Tooltip key={`${prefix}${value.label}-${index}`} title="Set by the space group">{item}</Tooltip>;
  return value.constrained
    ? <Tooltip key={`${prefix}${value.label}-${index}`} title="Constrained equal by the space group">{item}</Tooltip>
    : item;
}

function renderLatticeBlock(rows, prefix = '') {
  const lengths = rows.filter(row => !isAngleRow(row)).map((row, index) => renderLatticeItem(row, index, prefix)).filter(Boolean);
  const angles = rows.filter(isAngleRow).map((row, index) => renderLatticeItem(row, index, prefix)).filter(Boolean);
  if (!lengths.length && !angles.length) return null;
  return <div className="dara-lp-block">
    {lengths.length ? <div className="dara-lp-group">{lengths}</div> : null}
    {angles.length ? <div className="dara-lp-angles">{angles}</div> : null}
  </div>;
}

function PhaseRefinementTable({ phases = [], metadata = {}, details = {}, confidence = null, rowActions = null, spread = null, weightsRelative = false, format = undefined, inWorkspace = false, phaseColor = null }) {
  const dataSource = phases.map(phase => ({ phase, ...(details?.[phase] || {}) }));
  const verdictColumn = confidence?.phases ? [{
    title: <Tooltip title="How well the pattern supports this phase"><span>Verdict</span></Tooltip>,
    key: 'verdict', width: 112, className: 'dara-col-center', showSorterTooltip: false,
    sorter: (a, b) => levelRank(confidence.phases[a.phase]?.level) - levelRank(confidence.phases[b.phase]?.level),
    render: (_, row) => <VerdictTag verdict={confidence.phases[row.phase]} format={format} phase={row.phase} /> }] : [];
  // A quiet column, only when phases of this fit differ in preferred orientation.
  const showOrientation = showOrientationColumn(dataSource);
  const orientationColumn = showOrientation ? [{
    title: <Tooltip title="Correction for crystallites that lie in a preferred direction (texture)">
      <span>Pref. orientation</span></Tooltip>,
    key: 'orientation', width: 196, render: (_, row) => {
      const po = orientationView(row);
      const text = !po || po.text === 'None' ? <Text type="secondary">None</Text> : po.text;
      const wrapped = <span style={{ display: 'inline-block', whiteSpace: 'normal', lineHeight: 1.4 }}>{text}</span>;
      return po?.tooltip ? <Tooltip title={po.tooltip}>{wrapped}</Tooltip> : wrapped;
    } }] : [];
  return <Table className={inWorkspace ? undefined : 'dara-standalone-table'} size="small" pagination={false} rowKey="phase"
    scroll={{ x: showOrientation ? 1640 : 1368 }} tableLayout="fixed" dataSource={dataSource}
    columns={[
      { title: 'Phase', dataIndex: 'phase', width: inWorkspace ? 226 : 256,
        render: phase => (
          <div className="dara-phase-card">
            <PhaseIdentity reference={phase} metadata={metadata?.[phase]} showDatabaseId dotColor={phaseColor ? phaseColor(phase) : null} />
          </div>
        ) },
      ...verdictColumn,
      { title: weightsRelative
        ? <Tooltip title="Share of the Rietveld phases only (a Le Bail phase has no amount); ± is the estimated standard deviation from this fit."><span>wt% ± e.s.d.<div className="dara-th-note">relative to the Rietveld phases</div></span></Tooltip>
        : <Tooltip title="Share of the crystalline phases (amorphous and unidentified material excluded); ± is the estimated standard deviation from this fit."><span>wt% ± e.s.d.</span></Tooltip>,
        className: 'dara-num', width: 152,
        render: (_, row) => {
          if (row.le_bail) return <StatusTag text="Le Bail" tooltip="Le Bail fit (free reflection intensities; no wt%)" />;
          if (row.weight_percent == null) return '—';
          const tag = amountTag(row, confidence?.phases?.[row.phase]?.weight_flag);
          const range = spread?.[formulaOfPhase(row.phase)];
          return <span><span className="dara-num dara-wt-value">{weightText(row.weight_percent, row.weight_esd_percent)}</span>
            {/* On its own line, so the left-aligned amounts keep one clean column. */}
            {tag ? (
              <div>
                <Tooltip title={tag.tooltip} trigger={['hover', 'focus']}>
                  <span className={`dara-wt-note dara-wt-note-${tag.tone === 'fail' ? 'fail' : 'review'}`} tabIndex={0}>
                    <CrispExclamationIcon aria-hidden="true" />
                    <span>{tag.text}</span>
                  </span>
                </Tooltip>
              </div>
            ) : null}
            {/* Model dependence of the amount: the ± above is for this one fit only. */}
            {range ? <Tooltip title={`wt% range across ${range.n} fits within ${Math.round((NEAR_RWP_RATIO - 1) * 100)} % of the best Rwp`}>
              <div><Text type="secondary" style={{ fontSize: 'var(--dara-font-12)' }}>{`${range.min.toFixed(1)}–${range.max.toFixed(1)} wt% across ${range.n} fits`}</Text></div>
            </Tooltip> : null}</span>;
        } },
      { title: <Tooltip title="Refined lattice parameters with their estimated standard deviations; muted values are set by the space group."><span>Lattice parameters</span></Tooltip>,
        width: 384,
        render: (_, row) => {
          const spaceGroup = metadata?.[row.phase]?.spacegroup_number;
          const values = latticeParameterRows(row.lattice_parameters || {}, spaceGroup);
          const refined = metadata?.[row.phase];
          // A phase refined in a subgroup setting is shown first in its database setting (as on cards).
          const database = row.database_lattice ? latticeParameterRows(row.database_lattice, row.database_lattice.spacegroup_number) : [];
          return values.length ? <Space direction="vertical" size={2}>
            {/* A stored cell whose angles contradict the crystal system: its six values, named for what they are. */}
            {values.some(value => value.primitive) ? <Tooltip title="These are the values of the primitive cell as stored, not the conventional cell of the space group.">
              <Text type="secondary" style={{ fontSize: 'var(--dara-font-12)' }}>Primitive cell</Text>
            </Tooltip> : null}
            {database.length ? <>
              <Tooltip title="Converted from refined subgroup cell (approximate e.s.d., correlations ignored)">
                <Text type="secondary" style={{ fontSize: 'var(--dara-font-12)' }}>
                  In the <SpaceGroupSymbol symbol={refined?.database_spacegroup_symbol || ''} /> setting</Text>
              </Tooltip>
              {renderLatticeBlock(database, 'db-')}
            </> : null}
            {refined?.setting_note && refined.spacegroup_symbol ? <Text type="secondary" style={{ fontSize: 'var(--dara-font-12)', marginTop: database.length ? 4 : 0 }}>
              {database.length ? 'Refined in ' : 'Lattice in '}<SpaceGroupSymbol symbol={refined.spacegroup_symbol} />{database.length ? '' : ' setting'}</Text> : null}
            {renderLatticeBlock(values)}
          </Space> : '—';
        } },
      ...orientationColumn,
      // Units once, in the titles; the cells are bare numbers.
      { title: <Tooltip title="Calculated from the refined cell and structure"><span>Density (g/cm³)</span></Tooltip>, className: 'dara-num dara-col-center', width: 108, render: (_, row) => row.xray_density == null ? '—' : Number(row.xray_density).toFixed(3) },
      { title: <Tooltip title="R-factor of this phase alone"><span>Rphase (%)</span></Tooltip>, className: 'dara-num dara-col-center', width: 88, render: (_, row) => row.rphase == null ? '—' : Number(row.rphase).toFixed(2) },
      { title: <Tooltip title="Crystallite size from peak broadening"><span>Crystallite size (nm)</span></Tooltip>, className: 'dara-num dara-col-center', width: 138, render: (_, row) => {
        const cell = crystalliteSizeCell(row);
        return cell.tooltip ? <Tooltip title={cell.tooltip}><span>{cell.text}</span></Tooltip> : cell.text;
      } },
      { title: <Tooltip title="Microstrain from peak broadening"><span>Microstrain (%)</span></Tooltip>, className: 'dara-num dara-col-center', width: 130, render: (_, row) => {
        const cell = microstrainCell(row);
        const text = cell.tooltip ? <Tooltip title={cell.tooltip}><span>{cell.text}</span></Tooltip> : cell.text;
        return cell.note ? <span>{text} <Tooltip title={cell.note} trigger={['hover', 'focus']}><CrispInfoIcon aria-label={cell.note} tabIndex={0} style={{ color: 'var(--dara-text-secondary)' }} /></Tooltip></span> : text;
      } },
      ...(rowActions ? [{ title: <span className="dara-sr-only">Actions</span>, key: 'row-actions',
        ...(inWorkspace ? { width: 40, className: 'dara-ws-actions-col' } : { width: 48, fixed: 'right' }),
        render: (_, row) => rowActions(row) }] : []),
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
    ? ` Final fit Rwp: ${formatMetric(finalResult.fit_quality?.rwp ?? finalResult.rwp)} %.` : ''}`;
}

/**
 * A version's metrics, said once as changes against its base (`vs v2:`), as loose chips of the
 * row they sit in: differences of the shown (rounded) values, unchanged rows left out, and DW
 * after Rwp and GOF. Without any change to show it is the plain Rwp / GOF / DW chips.
 */
function DeltaStrip({ rows, lead = 'vs v1:', quality = null }) {
  const shown = shownDeltaRows(rows);
  if (!shown.length) return <FitQualitySummary quality={quality} />;
  const fitMetric = row => row.key === 'rwp' || row.key === 'gof';
  // Chips stay neutral (a better GOF can still be a poor one); only the arrow says which way it moved.
  const chip = row => {
    const weight = row.key.startsWith('wt:');
    // Rwp is a percentage, written as everywhere else: `Rwp 6.24 % → 10.62 % (+4.38)`.
    const unit = row.key === 'rwp' ? ' %' : '';
    const tone = row.unchanged || weight || row.delta === null ? null : row.better ? 'var(--dara-ok)' : row.delta > 0 ? 'var(--dara-review)' : null;
    return <Tag key={row.key}>
      {weight ? <><ChemicalFormula formula={row.label.replace(/ wt%$/, '')} /> wt%</> : row.label}{' '}
      {row.unchanged ? `${row.b.toFixed(row.digits ?? 2)}${unit} (unchanged)` : deltaText(row).replace(/^(\S+) → (\S+)/, `$1${unit} → $2${unit}`)}
      {tone ? <span role="img" aria-label={row.better ? 'improved' : 'worse'} style={{ color: tone, marginLeft: 4 }}>{row.better ? <ArrowDownOutlined aria-hidden="true" /> : <ArrowUpOutlined aria-hidden="true" />}</span> : null}
    </Tag>;
  };
  return <>
    <Text type="secondary">{lead}</Text>
    {shown.filter(fitMetric).map(chip)}
    <FitQualitySummary quality={quality} dwOnly />
    {shown.filter(row => !fitMetric(row)).map(chip)}
  </>;
}

// `identification`: only the keys that act on an identification page (no fits, phase legend or peak selection).
function ShortcutHelp({ open, onClose, identification = false, wheelNeedsCtrl = false }) {
  const rows = list => (identification ? list.filter(row => !row.workspace) : list);
  // Keys and mouse side by side, so the sheet fits a 720 px screen.
  return <Modal title="Keyboard shortcuts" open={open} onCancel={onClose} footer={null} keyboard={false}
    wrapClassName={HELP_MODAL_CLASS} width="min(780px, calc(100vw - 32px))" centered>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16, alignItems: 'start' }}>
      <Table size="small" pagination={false} rowKey="keys" dataSource={rows(SHORTCUT_HELP)}
        columns={[{ title: 'Keys', dataIndex: 'keys', width: 132, render: keys => <code>{keys}</code> }, { title: 'Action', dataIndex: 'action' }]} />
      <Table size="small" pagination={false} rowKey="keys" dataSource={rows(mouseHelp(wheelNeedsCtrl))}
        columns={[{ title: 'Mouse (plot)', dataIndex: 'keys', width: 132, render: keys => <code>{keys}</code> }, { title: 'Action', dataIndex: 'action' }]} />
    </div>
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
      navigate(taskHref(target, context));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [context]);
  return context;
}

/**
 * Title row of every task state: the list it came from (Results, or Series › name for a task
 * opened from a series) › Task n: sample, the sample steps, the actions. The page's one h1;
 * `meta` (where the result came from) follows the title on its line, below it when the line is full.
 */
function TaskTitle({ taskId, name, series = null, context, children = null, meta = null }) {
  const position = positionText(context);
  const seriesId = seriesOf(context);
  const comparison = compareHref(context); // opened from Compare: the way back to that comparison
  // In-app links leave through GuardedLink: unsaved lab notes are asked about first.
  const trail = <>{seriesId ? <><GuardedLink to="/series/" style={{ fontWeight: 400 }}>Series</GuardedLink>{' › '}
    <GuardedLink to={`/series/?id=${encodeURIComponent(seriesId)}`} style={{ fontWeight: 400 }}>{series?.id === seriesId && series.name ? series.name : 'This series'}</GuardedLink></>
    : <GuardedLink to={resultsHref(context)} style={{ fontWeight: 400 }}>Results</GuardedLink>}
    {comparison ? <>{' › '}<GuardedLink to={comparison} style={{ fontWeight: 400 }}>Compare patterns</GuardedLink></> : null}</>;
  return <TitleContriner className="dara-task-title">
    <div className="dara-task-title-main">
      {/* One line as before; the heading itself is the task and its sample, the trail is navigation. */}
      <div style={{ fontSize: 'var(--dara-font-20)', fontWeight: 600, overflowWrap: 'anywhere' }}>
        <nav aria-label="Breadcrumb" style={{ display: 'inline' }}>{trail}{' › '}</nav>
        <h1 style={{ display: 'inline', margin: 0, fontSize: 'inherit', fontWeight: 'inherit' }}>{`Task ${taskId}${name ? `: ${name}` : ''}`}</h1>
      </div>
      {meta ? <span className="dara-task-title-meta">{meta}</span> : null}
    </div>
    <Space wrap align="center" style={{ justifyContent: 'flex-end' }}>
      {position ? <nav aria-label={seriesId ? 'Samples of the series' : 'Samples of the Results list'} className="dara-sample-nav">
        <GuardedLink as={Button} size="small" type="text" icon={<LeftOutlined aria-hidden="true" />} disabled={context.prev === null}
          to={context.prev === null ? undefined : taskHref(context.prev, context)}>Previous</GuardedLink>
        <span className="dara-num">{position}</span>
        <GuardedLink as={Button} size="small" type="text" disabled={context.next === null}
          to={context.next === null ? undefined : taskHref(context.next, context)}>Next <RightOutlined aria-hidden="true" /></GuardedLink>
      </nav> : null}
      {/* The actions wrap as one group, never Download on one line and Rerun on the next. */}
      {React.Children.toArray(children).length ? <Space align="center">{children}</Space> : null}
    </Space>
  </TitleContriner>;
}

/** Short code of a selection: v1, v3, C2 ("C1, other reference" for a merged record). */
function selectionCode(sel, versions, allResults) {
  return parseSelection(sel ?? 'best') === 'best' ? 'v1' : selectionLabel(sel, { versions, all_results: allResults }).split(' — ')[0];
}

/** "2026-11-11" of a stored (UTC) time, as the local day, or null. */
const dayOf = value => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString('sv') : null;
};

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

function TaskDetail({ data, task_id, onDelete, sampleList }) {
  // The open fit is mirrored in the address (`?id=9&fit=version:12`): a reload or a new tab
  // opens the same fit. An old address's candidate index of the automatic fit (fit=0) opens it as
  // the best fit (fit=best), so Compare… and Adopt see the fit they show.
  const fitOfAddress = () => {
    const fit = fitFromSearch(typeof window === 'undefined' ? '' : window.location.search);
    return typeof fit === 'number' && canonicalSelection(fit, data.all_results, data.final_result) === 'best' ? null : fit;
  };
  const [plot_id, setPlotIdRaw] = React.useState(fitOfAddress);
  const setPlotId = React.useCallback(value => setPlotIdRaw(normalizePlotId(value)), []);
  const plotIdRef = React.useRef(plot_id);
  plotIdRef.current = plot_id;
  // The popstate listener is registered once: it reads the workspace's unsaved state and leaveFit here (set below).
  const leaveRef = React.useRef({ unsaved: () => false, leaveFit: () => {} });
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
    const onPop = () => {
      const fit = fitOfAddress();
      // Back out of a workspace with unsaved edits: its entry is put back and closing asks first
      // ("Discard" closes through the plot_id effect above, one history step).
      if (fit === undefined && plotIdRef.current !== undefined && leaveRef.current.unsaved()) {
        const { pathname, search, hash } = window.location;
        window.history.pushState({ ...(window.history.state || {}), daraFit: true }, '', `${pathname}${searchWithFit(search, plotIdRef.current)}${hash}`);
        leaveRef.current.leaveFit(undefined);
        return;
      }
      setPlotIdRaw(fit);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [previewSel, setPreviewSel] = React.useState(undefined); // fit drawn on the page (undefined: the adopted one)
  const [settingsOpen, setSettingsOpen] = React.useState(false); // Run details: the analysis settings unfolded
  const [display, setDisplay] = React.useState({ kalpha2: false, smooth: 0 }); // display treatment of the fit plot's observed trace
  const [phaseSignal, setPhaseSignal] = React.useState(0); // opens Select phases… from the Refine menu
  const [figureStyle, setFigureStyle] = useFigureStyle();
  const [figureTarget, setFigureTarget] = React.useState(null); // null | { selection, zoomRange }
  const savedReview = useTaskReview(task_id);
  const summaryShown = React.useRef(false); // later reloads (after an edit) keep the page in place
  // Quick checks are approximate fits: every adoption path (bar, candidates and versions tables,
  // compare window, fit workspace) goes through this one guard. `save(sel)` adopts `sel`,
  // `save(null)` removes the adoption; the lab notes are saved on their own (`saveNotes`).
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
      const saved = savedReview.saved || {};
      const old = saved.selection ?? null;
      // Already the adopted fit (or nothing to remove): nothing to save.
      if (formatSelection(choice) === formatSelection(old === null ? null : canonicalSelection(old, data.all_results, data.final_result))) return true;
      const code = sel => selectionCode(sel, store.versions, data.all_results);
      // Replacing or removing an adoption (possibly a colleague's) is said in words, naming the fits.
      if (old !== null) {
        // Older reviews have no adoption time: the last save stands in for it, said as such.
        const when = [dayOf(saved.adopted_at) ? `adopted ${dayOf(saved.adopted_at)}` : dayOf(saved.updated_at) && `saved ${dayOf(saved.updated_at)}`,
          saved.adopted_by && `by ${saved.adopted_by}`].filter(Boolean).join(' ');
        const notesNameOld = (saved.notes || '').includes(code(old));
        const confirmed = await new Promise(resolve => Modal.confirm({
          title: choice === null ? `Remove the adoption of ${code(old)}?` : `Adopt ${code(choice)} instead of ${code(old)}${when ? ` (${when})` : ''}?`,
          content: <>
            <p>{choice === null ? 'Reports and downloads then use the automatic fit (v1).' : 'Reports and downloads use the adopted fit.'}</p>
            {notesNameOld ? <p>{`The lab notes mention ${code(old)}.`}</p> : null}
          </>,
          okText: choice === null ? 'Remove adoption' : `Adopt ${code(choice)}`, cancelText: `Keep ${code(old)}`,
          onOk: () => resolve(true), onCancel: () => resolve(false),
        }));
        if (!confirmed) return false;
      }
      // The saved notes go with it: notes being typed stay unsaved until "Save notes".
      return savedReview.save(choice, { notes: saved.notes ?? '', done: choice === null ? 'Adoption removed.' : `${code(choice)} adopted.` });
    },
  };
  // A row of the candidates or versions table shows its fit in the plot section: scrolled into
  // view when it is off screen, so the click visibly does something (the scroll: below, once the fit is in place).
  const [fitAsked, setFitAsked] = React.useState(0); // row clicks so far
  const fitScrolled = React.useRef(0); // the last click that has scrolled
  const previewFit = sel => {
    setPreviewSel(sel);
    setFitAsked(n => n + 1);
  };
  // A known-phase refinement of phases picked in the search-match workspace (no identification in
  // between) links back to that search-match; the task's stored settings tell (reference ids).
  const [fromSearchMatch, setFromSearchMatch] = React.useState(false);
  React.useEffect(() => {
    setFromSearchMatch(false);
    if (data.analysis_mode !== 'known_mixture' || data.identified_from) return undefined;
    const controller = new AbortController();
    fetch(`${URL}/task/${task_id}/rerun-settings`, { signal: controller.signal })
      .then(response => (response.ok ? response.json() : null))
      .then(body => setFromSearchMatch(Boolean(body?.settings?.reference_ids?.length)))
      .catch(() => {});
    return () => controller.abort();
  }, [task_id, data.analysis_mode, data.identified_from]);
  const [versionDetails, setVersionDetails] = React.useState({});
  const [versionErrors, setVersionErrors] = React.useState({}); // { [n]: text } for versions that failed to load
  const [compare, setCompare] = React.useState(null);
  const [peaks, setPeaks] = React.useState([]);
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [plotAnnotating, setPlotAnnotating] = React.useState(false); // the workspace plot is in label editing
  const [structureOpen, setStructureOpen] = React.useState(false);
  const [leBailOpen, setLeBailOpen] = React.useState(null); // {initial: phase | null} while the Le Bail dialog is open
  const [addRefineMode, setAddRefineMode] = React.useState('full');
  const [stagedAdded, setStagedAdded] = React.useState([]);
  const [standardSignal, setStandardSignal] = React.useState(0);
  const [tabsHeight, setTabsHeight] = React.useState(null);
  const [tabsExpanded, setTabsExpanded] = React.useState(false);
  const [draggingSplit, setDraggingSplit] = React.useState(false);
  const wsMainRef = React.useRef(null);
  const [fitTab, setFitTab] = React.useState('phases');
  // Internal standard of the best fit after an edit (undefined: the task summary's own block).
  const [bestStandard, setBestStandard] = React.useState(undefined);
  const [preview, setPreview] = React.useState(null);
  const [helpOpen, setHelpOpen] = React.useState(false);
  const [phaseGroups, setPhaseGroups] = React.useState([]);
  const plotRef = React.useRef(null);
  const inlinePlotRef = React.useRef(null);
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
  // Include metadata from opened versions and space-group symbols from the versions list,
  // with the task's own metadata spread last so version data never overrides it.
  const referenceMetadata = Object.assign(
    {},
    ...store.versions.map(item => Object.fromEntries(
      Object.entries(item.phase_symbols || {}).filter(([, sym]) => sym).map(([ref, spacegroup_symbol]) => [ref, { spacegroup_symbol }]),
    )),
    ...Object.values(versionDetails).map(body => body?.final_result?.phase_metadata),
    ...data.all_results.map(result => result.phase_metadata),
    data.final_result.phase_metadata,
  );
  const renderReference = reference => <PhaseIdentity reference={reference} metadata={referenceMetadata[reference]} />;
  const renderReferenceWithId = reference => <PhaseIdentity reference={reference} metadata={referenceMetadata[reference]} showDatabaseId />;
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
  const shownVersionError = versionNumber ? (versionErrors[versionNumber] || null) : null;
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
    const wanted = [...new Set([versionNumber, baseVersionNumber, adoptedVersionNumber, previewVersionNumber])].filter(n => n && !(n in versionDetails));
    if (!wanted.length) return undefined;
    let active = true;
    wanted.forEach(n => {
      requestJson(`/task/${task_id}/versions/${n}`)
        .then(body => {
          if (!active) return;
          setVersionDetails(previous => ({ ...previous, [n]: body }));
          setVersionErrors(previous => {
            if (!(n in previous)) return previous;
            const next = { ...previous };
            delete next[n];
            return next;
          });
        })
        .catch(error => {
          if (!active) return;
          setVersionDetails(previous => ({ ...previous, [n]: null }));
          // Store per version number so concurrent loads of other versions never clear this error and returning to it still shows it.
          setVersionErrors(previous => ({
            ...previous,
            [n]: error.missing ? NOT_AVAILABLE : `Could not load version ${n}: ${failureText(error, 'Reload the page to try again.')}`,
          }));
        });
    });
    return () => { active = false; };
  }, [task_id, versionNumber, baseVersionNumber, versionDetails, versionPending, adoptedVersionNumber, previewVersionNumber]);
  // "Find phases for the unexplained peaks" opens the fit and the drawer together.
  const openDrawerWithFit = React.useRef(false);
  React.useEffect(() => {
    // A different fit has different peaks: drop the selection and any tick preview.
    setPeaks([]);
    setPreview(null);
    setStagedAdded([]);
    setExcludeMode(false);
    setStagedRange(null);
    setDrawerOpen(openDrawerWithFit.current && plot_id !== undefined);
    setStructureOpen(false);
    setFitTab('phases');
    setTabsExpanded(false);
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
  const refParams = (versionNumber ? versionData?.refinement_params : data.additional_search_options?.refinement_params) || null;
  // Explicit background polynomial degree of the displayed fit (null: BGMN chooses it).
  const baseDegree = versionNumber
    ? (refParams?.background_degree ?? versionData?.background?.degree ?? null)
    : (refParams?.background_degree ?? data.final_refinement_params?.background_degree
      ?? (data.final_result?.background?.mode === 'fixed' ? data.final_result.background.terms : null));
  const manualBackground = versionData?.background?.mode === 'manual'
    ? versionData.background
    : (Array.isArray(refParams?.background_anchors) ? { mode: 'manual', anchors: refParams.background_anchors } : null);
  const baseWmin = refParams?.wmin ?? null;
  const baseWmax = refParams?.wmax ?? null;
  const measuredBounds = [
    data.final_result?.fit_quality?.two_theta_min ?? displayedResult?.fit_quality?.two_theta_min,
    data.final_result?.fit_quality?.two_theta_max ?? displayedResult?.fit_quality?.two_theta_max,
  ];

  // Set only while the baseline check below is in flight, so a failed baseline is retried later.
  const baselineChecking = React.useRef(false);
  const runQuick = async (body, meta = {}) => {
    if (quick.busy || baselineChecking.current) {
      message.info('Refinement already running for this task.');
      return null;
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
    return quick.start(request, { base: request.base, afterDone: 'view', ...meta });
  };
  // Fast Add-phase versions keep the base phases fixed; this makes the full fit (which replaces the
  // quick check) and compares it with the quick check's own base.
  const refineAll = n => runQuick(refineAllRequest(n, store.versions));
  const quickCheck = versionData?.refine_mode === 'fast';
  const notAdoptable = Boolean(versionNumber) && store.versions.find(item => item.version === versionNumber)?.adoptable === false;
  const addHint = (hint, target) => runQuick({
    phases: [target], origin: 'add_hint', refine_mode: addRefineMode,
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
      { key: 'lebail', label: displayedLeBail.includes(row.phase) ? 'Switch to Rietveld…' : 'Le Bail fit…', disabled: quick.busy },
    ];
    if (!items.length) return null;
    const onClick = ({ key }) => {
      if (key === 'view') leaveFit(link.sel);
      if (key === 'lebail') setLeBailOpen({ initial: row.phase });
      if (key === 'refit') Modal.confirm({ title: 'Remove phase and refine?', content: 'Creates a new version; current fit is kept.',
        okText: 'Refine as new version', cancelText: 'Cancel', onOk: () => runQuick(removeManyRequest([row.phase], displayedPhases, symbolOf)) });
    };
    return <Dropdown trigger={['click']} menu={{ items, onClick }}>
      <Button size="small" icon={<EllipsisOutlined aria-hidden="true" />} aria-label="Phase actions" />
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
      phases: [{ ref: candidate.ref, source: candidate.source }], origin: 'add_peak_search', refine_mode: addRefineMode,
      label: addedLabel(candidate.formula || formulaOfPhase(candidate.ref),
        { symbol: candidate.spacegroup_symbol ?? symbolOf(candidate.ref), number: candidate.spacegroup_number, ref: candidate.ref },
        { displayedPhases, versions: store.versions }),
    });
  };
  const toggleStage = candidate => {
    if (!candidate?.ref) return;
    setStagedAdded(previous => (previous.some(item => item.ref === candidate.ref)
      ? previous.filter(item => item.ref !== candidate.ref)
      : [...previous, {
        ref: candidate.ref, source: candidate.source || 'task',
        formula: candidate.formula || formulaOfPhase(candidate.ref),
        spacegroup_number: candidate.spacegroup_number, spacegroup_symbol: candidate.spacegroup_symbol,
      }]));
  };
  const refineStaged = async () => {
    if (!stagedAdded.length) return;
    const items = stagedAdded;
    setDrawerOpen(false);
    setPreview(null);
    const label = items.length === 1
      ? addedLabel(items[0].formula || formulaOfPhase(items[0].ref),
        { symbol: items[0].spacegroup_symbol ?? symbolOf(items[0].ref), number: items[0].spacegroup_number, ref: items[0].ref },
        { displayedPhases, versions: store.versions })
      : `Added ${items.map(item => item.formula || formulaOfPhase(item.ref)).join(' + ')}`;
    const accepted = await runQuick({
      phases: items.map(({ ref, source }) => ({ ref, source })), origin: 'add_peak_search', refine_mode: addRefineMode,
      label: clipSidebarLabel(label),
    });
    if (accepted) setStagedAdded([]);
  };
  const drawerShown = drawerOpen && plot_id !== undefined;
  const structureShown = structureOpen && plot_id !== undefined;
  const sideShown = drawerShown || structureShown;
  const peakClicksOn = quickShown;

  const options = [
    'best',
    ...data.all_results.flatMap((result, index) => [result.source_index ?? index, ...referenceVariants(result).map(m => m.source_index)]),
    ...store.versions.filter(item => item.version > 1).map(item => `version:${item.version}`),
  ];
  const keyContext = React.useRef({});
  // Zoom, pan, R, F and ? act on the plot on screen: the workspace's when it is open, else the page's.
  // The other keys belong to the workspace and wait while it is closed.
  const [excludeMode, setExcludeMode] = React.useState(false);
  // Background curve editor on the plot: {anchors, start, selected, series, lo, hi, excluded} or null
  // (`start`: the anchors it opened with; closing asks once they changed).
  const [curveEdit, setCurveEdit] = React.useState(null);
  React.useEffect(() => setCurveEdit(null), [plot_id]);
  const keysInWorkspace = plot_id !== undefined;
  const curveEditingNow = Boolean(curveEdit);
  keyContext.current = keysInWorkspace ? {
    options, current: currentSel, phaseGroups, peakSelectionCount: peaks.length,
    helpOpen, drawerOpen: sideShown, excludeMode, curveEdit: curveEditingNow,
  } : { helpOpen };
  const plotOnScreen = () => (keysInWorkspace ? plotRef : inlinePlotRef).current;
  useKeyboardShortcuts(!compare, keyContext, {
    reset: () => plotOnScreen()?.reset(),
    'fit-y': () => plotOnScreen()?.toggleFitY(),
    zoom: action => plotOnScreen()?.zoomBy?.(action.factor),
    pan: action => plotOnScreen()?.panBy?.(action.fraction),
    help: () => setHelpOpen(true),
    'close-help': () => setHelpOpen(false),
    ...(keysInWorkspace ? {
      select: action => leaveFit(action.value === 'best' ? null : action.value),
      'toggle-phase': action => plotRef.current?.togglePhase(action.name),
      'close-drawer': () => { setDrawerOpen(false); setStructureOpen(false); },
      'exit-exclude': () => setExcludeMode(false),
      'exit-curve': () => {
        if (!curveDirty()) { setCurveEdit(null); return; }
        Modal.confirm({
          title: 'Discard the background points?',
          okText: 'Discard', cancelText: 'Keep editing', autoFocusButton: 'cancel',
          onOk: () => setCurveEdit(null),
        });
      },
      'clear-peaks': clearPeaks,
      close: () => closeWorkspace(),
    } : {}),
  });
  const selectOptions = selectOptionGroups(data.all_results, store.versions);
  const [backgroundOpen, setBackgroundOpen] = React.useState(false); // Refine > 2θ range…
  // The Parameters panel starts closed; once the analyst opens it, it stays open on this computer.
  const [paramsOpen, setParamsOpen] = React.useState(readParamsOpen);
  const showParamsPanel = open => { setParamsOpen(open); writeParamsOpen(open); };
  const [paramsDirty, setParamsDirty] = React.useState(false); // the panel holds edits not applied yet
  const [winWidth, setWinWidth] = React.useState(() => (typeof window === 'undefined' ? 1440 : window.innerWidth));
  React.useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onResize = () => setWinWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const [railOpen, setRailOpen] = React.useState(() => (typeof window === 'undefined' ? true : window.innerWidth >= 1200));
  const [stagedRange, setStagedRange] = React.useState(null); // null | { wmin, wmax, excluded }
  const [seriesRecipe, setSeriesRecipe] = React.useState({ open: false, loading: false, items: [] });
  const discardAsked = React.useRef(false);
  const [discards, setDiscards] = React.useState(0); // part of the panel's reset key: "Discard" drops the staged edits
  // Leaving the shown fit (Back, another fit in the selector/rail or with ←/→) with staged
  // edits asks once; "Keep editing" stays and shows the panel again.
  const curveDirty = () => Boolean(curveEdit) && curveEdit.anchors !== curveEdit.start;
  const exclusionsDirty = stagedRange !== null;
  const leaveFit = next => {
    const curveChanged = curveDirty();
    if (!paramsDirty && !curveChanged && !exclusionsDirty) {
      if (next === undefined && plot_id !== undefined) setPreviewSel(plot_id === null ? null : plot_id);
      setPlotId(next);
      return;
    }
    if (discardAsked.current) return;
    discardAsked.current = true;
    const onlyStaged = paramsDirty && stagedAdded.length > 0 && !showParams;
    const changed = [
      onlyStaged ? 'staged phase' : (paramsDirty ? 'parameter' : null),
      curveChanged ? 'background' : null,
      exclusionsDirty ? '2θ range/exclusion' : null,
    ].filter(Boolean);
    Modal.confirm({
      title: `Discard the ${changed.join(' and ')} changes?`,
      okText: 'Discard', cancelText: 'Keep editing', autoFocusButton: 'cancel',
      onOk: () => {
        setStagedRange(null);
        setExcludeMode(false);
        setDiscards(n => n + 1);
        if (next === undefined && plot_id !== undefined) setPreviewSel(plot_id === null ? null : plot_id);
        setPlotId(next);
      },
      onCancel: () => {
        if (onlyStaged) setDrawerOpen(true);
        else if (paramsDirty) showParamsPanel(true);
      },
      afterClose: () => { discardAsked.current = false; },
    });
  };
  const closeWorkspace = () => leaveFit(undefined);
  leaveRef.current = { unsaved: () => paramsDirty || curveDirty() || exclusionsDirty, leaveFit };
  const workspaceOpen = plot_id !== undefined;
  const autoCollapseRail = (curveEditingNow && winWidth < 1500) || (sideShown && winWidth < 1366);
  const railShown = railOpen && !autoCollapseRail;
  const wasOpenRef = React.useRef(workspaceOpen);
  React.useEffect(() => {
    if (workspaceOpen && !wasOpenRef.current) {
      const handle = window.setTimeout(() => document.getElementById('dara-ws-back')?.focus(), 0);
      wasOpenRef.current = true;
      return () => window.clearTimeout(handle);
    }
    if (!workspaceOpen && wasOpenRef.current) {
      const handle = window.setTimeout(() => document.getElementById('open-fit-workspace')?.focus(), 0);
      wasOpenRef.current = false;
      return () => window.clearTimeout(handle);
    }
    wasOpenRef.current = workspaceOpen;
    return undefined;
  }, [workspaceOpen]);
  const startCurveEdit = () => {
    setExcludeMode(false);
    const params = refParams || {};
    const excluded = exclusionsOfFit(versionNumber, versionData, excludedRanges);
    loadPlot(task_id, plot_id).then(plot => {
      const series = fitSeries(plot);
      if (!series?.x.length) { message.error('No background curve available for this fit.'); return; }
      const lo = Number.isFinite(params.wmin) ? params.wmin : series.x.reduce((a, b) => Math.min(a, b));
      const hi = Number.isFinite(params.wmax) ? params.wmax : series.x.reduce((a, b) => Math.max(a, b));
      // A manual fit is edited from its own anchors; otherwise the start follows the refined background.
      const anchors = manualBackground?.anchors || seedAnchors({ ...series, lo, hi, excluded });
      setCurveEdit({ anchors, start: anchors, selected: null, series, lo, hi, excluded });
    }).catch(error => message.error(failureText(error, PLOT_FAILED)));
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
    const identity = name => `${formulaOfPhase(name)}_${spacegroupOfPhase(name)}`;
    return (traces || []).map(trace => {
      if (!['phase-profile', 'reflection'].includes(trace?.meta) || !trace.legendgroup || typeof trace.name !== 'string') return trace;
      const [, weight = ''] = /( \([^()]*wt%\))?$/.exec(trace.name);
      const list = phases.length ? phases : [trace.legendgroup];
      const repeated = list.filter(other => identity(other) === identity(trace.legendgroup)).length > 1;
      const formula = displayFormula(trace.legendgroup).replace(/(\d+(?:\.\d+)?)/g, '<sub>$1</sub>');
      const sgNum = spacegroupOfPhase(trace.legendgroup);
      const sym = databaseSymbolOf(trace.legendgroup);
      const sg = sgNum === null && !sym ? null : spaceGroupPlotHtml(sym, sgNum);
      const detail = [sg, repeated ? databaseIdOf(trace.legendgroup) : null].filter(Boolean).join(', ');
      const label = detail ? `${formula} (${detail})` : formula;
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
  // The row click's scroll waits for a version's summary (it changes the verdict bar above the plot)
  // and for the plot itself (the bar folds its reasons in an effect of its own; a plot that grows
  // during a smooth scroll moves its end): at most 2 s, then it scrolls anyway.
  React.useEffect(() => {
    if (fitScrolled.current === fitAsked || (shownVersionNumber && !(shownVersionNumber in versionDetails))) return;
    fitScrolled.current = fitAsked;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let frames = 0;
    const scroll = () => {
      const section = document.querySelector('.dara-inline-fit');
      if (section && !section.querySelector('.js-plotly-plot') && frames++ < 120) { window.requestAnimationFrame(scroll); return; }
      section?.scrollIntoView({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
    };
    window.requestAnimationFrame(scroll);
  }, [fitAsked, shownVersionNumber, versionDetails]);
  const shownStandard = shownVersionNumber
    ? versionDetails[shownVersionNumber]?.internal_standard
    : (shownSel === null ? (bestStandard !== undefined ? bestStandard : data.internal_standard) : (summary?.internal_standard ?? null));
  const shownLabel = selectionLabel(shownSel ?? 'best', { versions: store.versions, all_results: data.all_results }).split(' — ')[0];
  const shownIsAdopted = adoptedSel !== null && (shownSel === adoptedSel || (shownSel === null && adoptedSel === 'best'));
  const summaryHeading = `Phases (${[shownLabel.replace(/ \(automatic fit\)$/, ', automatic fit'), shownIsAdopted ? 'adopted' : null].filter(Boolean).join(', ')})`;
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
  const reportBlocked = review.loading || review.error ? 'unavailable' : null;
  const ensureNotesSaved = async () => (!review.dirty ? true : await review.saveNotes());
  const downloadZip = () => downloadResultArchive(task_id)
    .then(() => message.success('Result ZIP downloaded.'))
    .catch(error => message.error(`Could not download the result. ${failureText(error, 'Try again.')}`));
  const searchSummary = data.search_summary || {};
  const excludedRanges = data.additional_search_options?.refinement_params?.excluded_ranges || [];
  const baseExcluded = exclusionsOfFit(versionNumber, versionData, excludedRanges);
  const effectiveWmin = stagedRange ? stagedRange.wmin : baseWmin;
  const effectiveWmax = stagedRange ? stagedRange.wmax : baseWmax;
  const effectiveExcluded = stagedRange ? stagedRange.excluded : baseExcluded;
  const activeRangeBounds = [
    baseWmin != null && Number.isFinite(Number(baseWmin)) ? Number(baseWmin) : measuredBounds[0],
    baseWmax != null && Number.isFinite(Number(baseWmax)) ? Number(baseWmax) : measuredBounds[1],
  ];
  const previewExcluded = React.useMemo(() => {
    const out = [...effectiveExcluded];
    if (stagedRange) {
      const [mLo, mHi] = measuredBounds;
      if (effectiveWmin != null && Number.isFinite(Number(mLo)) && Number(effectiveWmin) > Number(mLo) + 0.05) {
        out.push([Number(mLo), Number(effectiveWmin)]);
      }
      if (effectiveWmax != null && Number.isFinite(Number(mHi)) && Number(effectiveWmax) < Number(mHi) - 0.05) {
        out.push([Number(effectiveWmax), Number(mHi)]);
      }
    }
    return dedupeRanges(out);
  }, [effectiveExcluded, stagedRange, measuredBounds, effectiveWmin, effectiveWmax]);
  const handleAddExcludedRange = ([lo, hi]) => {
    setStagedRange(prev => {
      const cur = prev ?? { wmin: baseWmin, wmax: baseWmax, excluded: baseExcluded };
      const folded = foldBoundaryExclusions([...cur.excluded, [lo, hi]], activeRangeBounds, cur.wmin, cur.wmax);
      return { wmin: folded.wmin, wmax: folded.wmax, excluded: dedupeRanges(folded.excluded) };
    });
  };
  const handleRemoveExcludedRange = idx => {
    const target = previewExcluded[idx];
    if (!target) return;
    const isLeftEdge = stagedRange && effectiveWmin != null && Math.abs(Number(target[1]) - Number(effectiveWmin)) < 0.05;
    const isRightEdge = stagedRange && effectiveWmax != null && Math.abs(Number(target[0]) - Number(effectiveWmax)) < 0.05;
    setStagedRange(prev => {
      const cur = prev ?? { wmin: baseWmin, wmax: baseWmax, excluded: baseExcluded };
      if (isLeftEdge) return { ...cur, wmin: null };
      if (isRightEdge) return { ...cur, wmax: null };
      return {
        ...cur,
        excluded: cur.excluded.filter(([a, b]) => !(Math.abs(Number(a) - Number(target[0])) < 0.05 && Math.abs(Number(b) - Number(target[1])) < 0.05)),
      };
    });
  };
  const handleRemoveInteriorAt = idx => {
    setStagedRange(prev => {
      const cur = prev ?? { wmin: baseWmin, wmax: baseWmax, excluded: baseExcluded };
      const list = [...cur.excluded];
      list.splice(idx, 1);
      return { ...cur, excluded: list };
    });
  };
  const handleResetWmin = () => setStagedRange(prev => ({ ...(prev ?? { wmin: baseWmin, wmax: baseWmax, excluded: baseExcluded }), wmin: null }));
  const handleResetWmax = () => setStagedRange(prev => ({ ...(prev ?? { wmin: baseWmin, wmax: baseWmax, excluded: baseExcluded }), wmax: null }));
  const applyStagedExcluded = async () => {
    if (!stagedRange) return;
    const parts = [];
    const rangeChanged = stagedRange.wmin !== baseWmin || stagedRange.wmax !== baseWmax;
    if (rangeChanged) {
      const loTxt = stagedRange.wmin != null ? Number(stagedRange.wmin).toFixed(1) : (Number.isFinite(Number(measuredBounds[0])) ? Number(measuredBounds[0]).toFixed(1) : 'start');
      const hiTxt = stagedRange.wmax != null ? Number(stagedRange.wmax).toFixed(1) : (Number.isFinite(Number(measuredBounds[1])) ? Number(measuredBounds[1]).toFixed(1) : 'end');
      parts.push(`2θ ${loTxt}–${hiTxt}°`);
    }
    if (stagedRange.excluded.length) {
      parts.push(`Excluded ${stagedRange.excluded.map(([a, b]) => `${Number(a).toFixed(1)}–${Number(b).toFixed(1)}°`).join(', ')}`);
    } else if (!rangeChanged) {
      parts.push('Cleared excluded 2θ');
    }
    const ok = await runQuick({
      phases: [],
      background: {
        wmin: stagedRange.wmin ?? null,
        wmax: stagedRange.wmax ?? null,
        excluded_ranges: stagedRange.excluded,
        replace_excluded_ranges: true,
      },
      origin: 'background',
      refine_mode: 'full',
      label: parts.join('; '),
    });
    if (ok) {
      setStagedRange(null);
      setExcludeMode(false);
    }
  };
  const openSeriesRecipe = async () => {
    const sid = data.series?.id;
    if (!sid) return;
    setSeriesRecipe(prev => ({ ...prev, loading: true }));
    try {
      const body = await requestJson(`/series/${encodeURIComponent(sid)}`);
      setSeriesRecipe({ open: true, loading: false, items: body?.items || [] });
    } catch (e) {
      setSeriesRecipe(prev => ({ ...prev, loading: false }));
      message.error(`Could not load series: ${failureText(e)}`);
    }
  };
  const hasBanner = Boolean(summary?.confidence?.overall?.level);
  const addPhaseTip = suggestionCount
    ? `${suggestionCount} candidate match${suggestionCount === 1 ? '' : 'es'} for unexplained peaks`
    : null;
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
  const paramsShown = quickShown && Boolean(displayedResult); // the panel exists (kept while hidden, with its edits)
  const showParams = paramsOpen && paramsShown && !sideShown && !curveEdit;
  // One primary action at a time: staged edits are applied (in the panel), else selected peaks are
  // searched, else the shown fit is adopted.
  const primaryAction = paramsDirty ? 'apply' : peaks.length && !drawerShown ? 'peaks' : 'adopt';
  // A version made in the workspace can be deleted there, as in the page's Versions list; the view
  // then goes back to the fit the version was made from.
  const deletableVersion = versionNumber > 1 && store.versions.find(item => item.version === versionNumber)?.deletable !== false;
  const deleteVersion = (n, fallbackBase = null) => Modal.confirm({
    title: `Delete version ${n}?`,
    content: "Removes this version's refinement.",
    okText: 'Delete', okButtonProps: { danger: true }, cancelText: 'Cancel', autoFocusButton: 'cancel',
    async onOk() {
      const deletingActive = versionNumber === n;
      const back = fallbackBase ?? effectiveBase ?? 'best';
      try {
        await store.remove(n);
        message.success(`Version ${n} deleted.`);
        if (deletingActive) setPlotId(back === 'best' ? null : back);
      } catch (e) {
        message.error(e.missing ? NOT_AVAILABLE : `Could not delete version ${n}: ${failureText(e)}`);
      }
    },
  });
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
  // All significant unexplained peaks (the automatic peak search takes the ten largest).
  const sigUnexplained = unexplainedSummary(summary?.peak_diagnostics)?.significant ?? significantPeaks(summary?.peak_diagnostics).length;
  const summaryQualityDetails = quality
    ? `Weighted-profile R-factor over 2θ ${formatMetric(quality.two_theta_min)}–${formatMetric(quality.two_theta_max)}°; Rexp ${formatMetric(quality.rexp)} %, Rp ${formatMetric(quality.rp)} %.` : '';
  const dwVal = Number(quality?.durbin_watson);
  const dwWarn = Number.isFinite(dwVal) && dwVal < 1;
  const summaryMetrics = (quality || summary?.confidence?.sample_displacement || sigUnexplained > 0) ? (
    <span className="dara-kpi-group">
      {quality ? <>
        <KpiChip label="Rwp" value={`${formatMetric(quality.rwp)} %`} review={rwpTone(quality.rwp, summary?.cautions) === 'review'} tip={summaryQualityDetails} />
        <KpiChip label="GOF" value={formatMetric(quality.gof)} review={gofTone(quality.gof) === 'review'} tip="Goodness of fit, Rwp / Rexp; flagged above 3." />
        <KpiChip label="DW" value={formatMetric(quality.durbin_watson)} review={dwWarn}
          tip="Durbin–Watson: 2 means independent residuals; below 1 the e.s.d. values are underestimated." />
      </> : null}
      <DisplacementTag confidence={summary?.confidence} cautions={summary?.cautions} chip />
      {sigUnexplained > 0 ? <KpiChip label="Unexplained" value={sigUnexplained} review
        tip={<div style={{ whiteSpace: 'pre-line' }}>{unexplainedTooltipLines(summary?.peak_diagnostics).join('\n') || 'Unexplained peaks'}</div>} /> : null}
    </span>
  ) : null;
  const summaryPhases = shownPhases.length ? shownPhases.map(name => (
    <span key={name} className="dara-result-phase">
      {/* The phase's line colour, as its Bragg ticks in the plot below. */}
      <i aria-hidden="true" style={{ background: phaseColor(name) || trayFills.get(trayKey(name)) }} />
      <span><ChemicalFormula formula={labelIn(shownPhases)(name)} /></span>
      <span className="dara-num">{amountText(summary.phase_details?.[name])}</span>
    </span>
  )) : null;
  const shownQuickCheck = isQuickCheck(store.versions, shownSel ?? 'best');
  const topSel = shownSel ?? 'best';
  const shownNotAdoptable = Boolean(shownVersionNumber) && store.versions.find(item => item.version === shownVersionNumber)?.adoptable === false;
  const reviewBusy = review.loading || !!review.error || review.saving;
  // Routine end of a High-confidence task with nothing adopted yet: Adopt is the one primary action on the page.
  const routineAdopt = hasBanner && summary?.confidence?.overall?.level === 'high' && adoptedSel === null && !shownQuickCheck && !shownNotAdoptable && !review.error && !review.loading;
  // The adoption is stated once, here; its one button acts on the fit shown: adopt it, or remove the adoption.
  const summaryAdoption = <>
    <span>{adoptedText ? <>Adopted: {adoptedText}</> : 'Not adopted yet'}</span>
    {shownQuickCheck ? null : shownIsAdopted
      ? <Button size="small" disabled={reviewBusy} loading={review.saving} onClick={() => review.save(null)}>Remove adoption</Button>
      : <Tooltip title={shownNotAdoptable ? 'Cannot adopt: undetermined lattice parameter' : null}>
        <span>
          <Button size="small" type={routineAdopt ? 'primary' : 'default'} disabled={reviewBusy || shownNotAdoptable} loading={review.saving}
            onClick={() => review.save(shownSel === null ? 'best' : shownSel)}>{`Adopt ${shownCode}`}</Button>
        </span>
      </Tooltip>}
    <a href="#phase-table">Phases</a>
  </>;
  const activeFitTab = displayedResult && fitTab === 'structure' && !structurePhases(displayedResult.phase_details).length ? 'phases' : fitTab;
  const searchOptionsSummary = searchOptionsText(data.additional_search_options);
  const diagnosticTags = PeakDiagnosticTags({ diagnostics: summary?.peak_diagnostics }); // null when every count is zero
  const handoff = data.series?.handoff; // sequential series member: 'seeded' | 'fallback' | 'skipped'

  if (!summaryPending) summaryShown.current = true;
  else return <SpinContainer><Spin size='large' tip='Loading results…' /></SpinContainer>;

  return (
    <>
      {!workspaceOpen ? <>
      <TaskTitle taskId={task_id} name={data.sample || data.task_label} series={data.series} context={sampleList}
        meta={data.identified_from ? <>
          <span>{'Refined from the identification '}<GuardedLink to={`/task/?id=${data.identified_from}`}>{`Task ${data.identified_from}`}</GuardedLink></span>
          <span aria-hidden="true">|</span>
          <PhaseAgreement taskId={task_id} otherKind="Identification" deps={data.identified_from} bare /></>
          // Phases picked in the search-match workspace: one click back to it, with this pattern.
          : fromSearchMatch ? <>
            <span>Refined from a search-match</span>
            <span aria-hidden="true">|</span>
            <GuardedLink to={`/?clone_task=${task_id}&search=1`}>Review matches</GuardedLink></> : null}>
        <Tooltip title={shownQuickCheck ? REFINE_ALL_FIRST : 'Download files for the displayed fit'} placement="left">
          <span><DownloadMenu taskId={task_id} selection={topSel}
            label={shownSel !== defaultSel ? `Download (${shownCode})` : 'Download'}
            blocked={shownQuickCheck ? REFINE_ALL_FIRST : null}
            reportBlocked={reportBlocked} onBeforeReport={ensureNotesSaved} treatment={display}
            onFigure={() => setFigureTarget({ selection: topSel, zoomRange: inlinePlotRef.current?.getZoomRange?.() ?? null })}
            extraItems={[
              { key: 'csv', label: fileLink(`${URL}/task/${task_id}/table.csv`, 'All fits table (CSV)') },
              { key: 'zip', label: 'All results (ZIP)', onClick: downloadZip },
            ]} /></span>
        </Tooltip>
        <GuardedLink as={Button} to={`/?clone_task=${task_id}`}>Rerun…</GuardedLink>
        <TaskMoreMenu onDelete={onDelete} taskId={task_id} />
      </TaskTitle>
      {hasBanner ? (
        <ConfidenceBanner confidence={summary?.confidence} format={summaryFormat}
          subject={shownCode}
          metrics={summaryMetrics}
          phases={summaryPhases}
          adoption={summaryAdoption}
          action={sigUnexplained > 0
            ? <Button size="small" icon={<SearchOutlined aria-hidden="true" />} onClick={() => { openDrawerWithFit.current = true; setPlotId(shownSel); }}>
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
      {candidateRows.length > 1 || candidateRows.some(row => row.sel !== null) ? <>
        {/* The candidate phase sets are listed when multiple candidates exist (or the one is not v1); a row click shows its fit below. */}
        <ResultTitleContainer>
          <h2 style={{ margin: '8px 0 0', fontSize: 'var(--dara-font-14)', fontWeight: 600 }}>{`Fits (${candidateRows.length})`}</h2>
          <Button disabled={firstOtherCandidate === null}
            // A is the adopted fit (or v1); B is the fit shown in the plot, else v1 (when A is not v1) or the next candidate.
            onClick={() => { const base = adoptedSel ?? 'best'; const shown = shownSel ?? 'best';
              setCompare({ a: base, b: shown !== base ? shown : (base !== 'best' ? 'best' : firstOtherCandidate) }); }}>Compare fits</Button>
        </ResultTitleContainer>
        <Table className="dara-standalone-table" size="small" pagination={false} scroll={{ x: 1060 }} tableLayout="fixed" style={{ marginTop: 4, marginBottom: 12 }}
          rowKey="source_index"
          dataSource={candidateRows}
          // A row click shows that candidate's fit in the plot below (buttons keep their own action).
          onRow={row => ({ onMouseEnter: () => preloadPlot(task_id, row.sel),
            onClick: event => { if (!event.target.closest('button, a')) previewFit(row.sel); },
            onKeyDown: event => { if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) { event.preventDefault(); previewFit(row.sel); } },
            tabIndex: 0, 'aria-current': row.sel === shownSel ? 'true' : undefined, style: { cursor: 'pointer' }, title: 'Show this fit in the plot' })}
          rowClassName={row => (row.sel === shownSel ? 'dara-row-shown' : '')}
          columns={[
            { title: 'Fit', dataIndex: 'candidate_number', width: 72, className: 'dara-tray-code', render: (n, row) => <Space size={4} direction="vertical">
              <span className="dara-code">{`C${n}`}{row.sel === null ? <span className="dara-code-sub">v1</span> : null}</span>
              {isAdoptedRow(row) ? <span className="dara-adopted-mark">Adopted</span> : null}
            </Space> },
            // The tray: compartments sized by wt% (always 100 % wide), labelled inside when there is
            // room; the database record and the other matching records are in each one's tooltip.
            { title: 'Composition (wt%)', width: 414, render: (_, row) => {
              const segments = compositionSegments(row.highlighted_phases || [], row.weight_percent);
              const narrow = segments.filter(seg => seg.share < 16);
              const tipOf = (phase, slot) => {
                const others = [...new Set((row.phases?.[slot] || []).filter(other => other !== phase))];
                return [...(mineralOf(phase) ? [mineralOf(phase)] : []), phaseRecordLine(phase, symbolOf(phase)),
                  ...(others.length ? [`${others.length} other matching record${others.length === 1 ? '' : 's'}:`, ...others.slice(0, 8).map(other => phaseRecordLine(other, symbolOf(other)))] : [])];
              };
              const wtText = seg => (seg.wt === null ? 'wt% n/a' : weightText(seg.wt, row.phase_details?.[seg.phase]?.weight_esd_percent, { bare: true }));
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
            { title: <Tooltip title="Weighted-profile R-factor (Rwp)"><span>Rwp (%)</span></Tooltip>, dataIndex: 'rwp', width: 92, className: 'dara-num dara-col-center', sorter: (a,b) => a.rwp-b.rwp, defaultSortOrder: 'ascend', render: (value,row) => <>{formatMetric(value)}
              {/* Only the exception is marked: a screening fit (restricted range, fast) is not a final number. */}
              {row.is_final_refined ? null : <Tooltip title={screeningCardTooltip(row, data.final_result)}><Tag style={{ marginLeft: 6 }}>Screening</Tag></Tooltip>}</> },
            { title: <Tooltip title="Goodness of fit (Rwp / Rexp)"><span>GOF</span></Tooltip>, width: 76, className: 'dara-num dara-col-center', sorter: (a,b) => (a.fit_quality?.gof ?? Infinity)-(b.fit_quality?.gof ?? Infinity), render: (_,row) => formatMetric(row.fit_quality?.gof) },
            { title: <Tooltip title="Durbin–Watson statistic: 2 means independent residuals; below 1 the e.s.d. values are underestimated."><span>DW</span></Tooltip>,
              width: 72, className: 'dara-num dara-col-center',
              sorter: (a, b) => (a.fit_quality?.durbin_watson ?? -Infinity) - (b.fit_quality?.durbin_watson ?? -Infinity),
              render: (_, row) => formatMetric(row.fit_quality?.durbin_watson) },
            { title: 'Unexplained', width: 118, className: 'dara-num dara-col-center', sorter: (a,b) => missingCell(a.peak_diagnostics).sortValue-missingCell(b.peak_diagnostics).sortValue, render: (_,row) => missingCell(row.peak_diagnostics).text },
            { title: 'Cautions', width: 88, className: 'dara-col-center',
              sorter: (a,b) => cautionSortValue(a.cautions)-cautionSortValue(b.cautions),
              render: (_,row) => {
                const counts = countCautions(row.cautions);
                if (!counts) return '—';
                return <Tooltip title={<div style={{ whiteSpace: 'pre-line' }}>{counts.total ? cautionTooltip(row.cautions) : 'No automated cautions.'}</div>}>
                  <Tag className="dara-tag-nodot" style={cautionBadgeStyle(row.cautions)}>{counts.total}</Tag>
                </Tooltip>;
              } },
            // Shown only when the candidates differ; the same level everywhere is the banner's verdict.
            ...(new Set(candidateRows.map(row => row.confidence?.overall?.level)).size > 1 ? [{ title: 'Confidence', width: 132, className: 'dara-col-center',
              sorter: (a,b) => levelRank(a.confidence?.overall?.level)-levelRank(b.confidence?.overall?.level),
              render: (_,row) => <OverallTag confidence={row.confidence} short /> }] : []),
            { title: 'Actions', width: 184, render: (_,row) => <Space size="small">
              <Button size="small" icon={<LineChartOutlined aria-hidden="true" />} onMouseEnter={() => preloadPlot(task_id, row.sel)} onFocus={() => preloadPlot(task_id, row.sel)} onClick={() => setPlotId(row.sel)}>Open</Button>
              {/* The adopted fit offers the way back; any other one is adopted in one click. */}
              {isAdoptedRow(row) ? <Button size="small" disabled={reviewBusy} onClick={() => review.save(null)}>Remove adoption</Button>
                : <Button size="small" disabled={reviewBusy} onClick={() => review.save(row.sel === null ? 'best' : row.sel)}>Adopt</Button>}
              <Tooltip title="Download (ZIP)"><DownloadButton taskId={task_id} resultIndex={row.source_index} size="small" icon={<DownloadOutlined aria-hidden="true" />} aria-label={`Download fit ${row.candidate_number}`} /></Tooltip>
            </Space> },
          ]} />
      </> : null}
      {plot_id === undefined && quickShown && quick.job ? <QuickRefineProgress job={quick.job} onCancel={quick.cancel} onDismiss={quick.dismiss} /> : null}
      {/* The fit of the card picked above, drawn on the page; the workspace adds the editing tools. */}
      {plot_id === undefined ? <section aria-label="Fit plot" className="dara-inline-fit">
        <div className="dara-inline-fit-head">
          <Space size="small" wrap>
            <Text strong>{selectionLabel(shownSel ?? 'best', { versions: store.versions, all_results: data.all_results }).split(' — Rwp')[0]}</Text>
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
          <Button id="open-fit-workspace" type={routineAdopt ? 'default' : 'primary'} icon={<LineChartOutlined aria-hidden="true" />} onClick={() => setPlotId(shownSel)}>Open fit workspace</Button>
        </div>
        <RefinementPlot ref={inlinePlotRef} task_id={task_id} plot_id={shownSel}
          excludedRanges={exclusionsOfFit(shownVersionNumber, shownVersionNumber ? versionDetails[shownVersionNumber] : null, excludedRanges)}
          height="clamp(320px, calc(100vh - 330px), 560px)" compact phaseColor={phaseColor} phaseLegend={phaseLegend}
          fitName={shownCode} unexplained={countedUnexplained(summary?.peak_diagnostics)} />
      </section> : null}
      <FitCautions cautions={summary.cautions} besideBanner={hasBanner} bannerReasons={reasonsText(summary?.confidence?.overall)} hasDwChip={Boolean(quality && dwWarn)} showHidden
        fit={fitContext(summary)} remedies={remediesOf(summary)} onRemove={removeFrom(shownSel, shownPhases)} removeBlocked={removeBlocked}
        labelOf={labelIn(shownPhases)} />
      <div className="dara-section-head" id="phase-table">
        <h2>{summaryHeading}</h2>
        <Space size="small">
          {shownStandard === null ? <Button size="small" onClick={() => setStandardSignal(n => n + 1)}>Add internal standard…</Button> : null}
          <Tooltip title="Copy as TSV (phase, space group, wt%, ± e.s.d.)">
            <Button size="small" icon={<CopyOutlined aria-hidden="true" />} onClick={copyPhaseTable(summary)}>Copy phase table</Button>
          </Tooltip>
        </Space>
      </div>
      <PhaseRefinementTable phases={shownPhases} metadata={summary.phase_metadata} details={summary.phase_details} confidence={summary.confidence}
        phaseColor={phaseColor} spread={spreadShown ? weightSpread(data.all_results) : null} weightsRelative={Boolean(summary.weights_relative)} format={summaryFormat} />
      {/* The known-phase outcomes describe the automatic fit (v1), not a previewed/adopted candidate or version. */}
      <KnownPhaseNotes data={data} style={shownSel !== null ? { display: 'none' } : undefined} />
      <InternalStandardCard taskId={task_id} renderPhase={renderReferenceWithId} symbolOf={databaseSymbolOf}
        block={shownStandard} fittedPhases={shownPhases} editSignal={standardSignal} hideAddButton
        onSaved={next => { setBestStandard(next); setVersionDetails({}); }} />
      <VersionsPanel taskId={task_id} store={store} review={review} adoptedSel={adoptedSel} analysisMode={data.analysis_mode}
        onView={setPlotId} onPreview={previewFit} shownSel={shownSel} onCompare={(a, b) => setCompare({ a, b })} symbolOf={symbolOf} onRefineAll={quickShown ? refineAll : null} refineBusy={quick.busy} />
      <div className="dara-task-footer-grid">
        <ReviewPanel review={review} />
        <section aria-label="Run details" className="dara-panel">
          <h2 style={{ margin: '0 0 10px', fontSize: 'var(--dara-font-14)', fontWeight: 600 }}>Run details</h2>
          <Descriptions className="dara-details-list" column={1} size="small">
            <Descriptions.Item label="Pattern file">{data.task_label}</Descriptions.Item>
            <Descriptions.Item label="Analysis mode">{ANALYSIS_MODE[data.analysis_mode] || data.analysis_mode || (data.use_rxn_predictor ? "Reaction check" : ANALYSIS_MODE.elemental)}</Descriptions.Item>
            <Descriptions.Item label="Radiation">{data.additional_search_options?.wavelength || data.instrument_profile_details?.radiation || '—'}</Descriptions.Item>
            <Descriptions.Item label="Instrument">
              {data.instrument_profile_details ? <InstrumentText details={data.instrument_profile_details} /> : (data.additional_search_options?.instrument_profile || '—')}
            </Descriptions.Item>
            <Descriptions.Item label="Submitted">
              {runText(data.submitted_on || data.start_time, null)}
              {searchSummary.stopped_early ? <Tag color="gold" style={{ marginLeft: 8 }}>{`Stopped at time limit (${STOP_STAGE_LABEL[searchSummary.stopped_at_stage] || 'search'})`}</Tag> : null}
            </Descriptions.Item>
            {/* Only peaks that need a look; no row when every count is zero. */}
            {diagnosticTags ? <Descriptions.Item label="Peak diagnostics">{diagnosticTags}</Descriptions.Item> : null}
            {/* A passed mass balance is one quiet line (the report states it); a failed one is in the summary above. */}
            {massBalanceText(summary.mass_balance) ? <Descriptions.Item label="Mass balance">{massBalanceText(summary.mass_balance)}</Descriptions.Item> : null}
          </Descriptions>
          <button type="button" className="dara-disclosure" aria-expanded={settingsOpen} aria-controls="dara-run-settings"
            onClick={() => setSettingsOpen(open => !open)}><RightOutlined aria-hidden="true" />Analysis settings</button>
          <div id="dara-run-settings" hidden={!settingsOpen}>
            <Descriptions className="dara-details-list" column={1} size="small" style={{ marginTop: 8 }}>
              {data.temperature ? <Descriptions.Item label="Temperature">{data.temperature}</Descriptions.Item> : null}
              {data.use_rxn_predictor ? <Descriptions.Item label="Reaction network">Yes</Descriptions.Item> : null}
              {(data.elements || []).length ? <Descriptions.Item label="Elements">{data.elements.join(', ')}</Descriptions.Item> : null}
              {/* A member of a sequential series says what it started from (it uploaded nothing). */}
              {handoff === 'seeded' || handoff === 'fallback' ? <Descriptions.Item label="Starting model">
                {handoff === 'fallback' ? 'Seed fit failed: searched again'
                  : data.series.seed_task != null ? <span>Started from the refined phases of <GuardedLink to={`/task/?id=${data.series.seed_task}`}>{`#${data.series.seed_task}`}</GuardedLink></span>
                  : 'Started from the refined phases of the previous pattern'}
              </Descriptions.Item> : null}
              {handoff === 'seeded' ? null : <Descriptions.Item label="Reference databases">{(data.candidate_sources || []).map(source => source.toUpperCase()).join(' + ') || "Uploaded CIFs"}</Descriptions.Item>}
              {handoff === 'seeded' ? null : <Descriptions.Item label="Candidate CIFs">
                <div className="dara-candidate-cifs">
                  <span className="dara-candidate-cifs-count">{data.candidate_summary?.after ?? 'Unknown'}</span>
                  <ScreeningTags candidateSummary={data.candidate_summary} />
                </div>
              </Descriptions.Item>}
              {(data.precursors || []).length ? <Descriptions.Item label={FORMULA_LABEL[data.analysis_mode] || 'Expected formulas'}>{data.precursors.join(', ')}</Descriptions.Item> : null}
              {searchOptionsSummary ? <Descriptions.Item label="Search options">{searchOptionsSummary}</Descriptions.Item> : null}
              {backgroundText(data.final_result?.background) ? <Descriptions.Item label="Background polynomial terms">
                {backgroundText(data.final_result.background)}</Descriptions.Item> : null}
              {orientationSummary(summary?.phase_details, shownPhases) ? <Descriptions.Item label="Preferred orientation">
                {orientationSummary(summary?.phase_details, shownPhases)}</Descriptions.Item> : null}
              {excludedRanges.length ? <Descriptions.Item label="Excluded 2θ">
                <Tooltip title="Shaded in the fit plot; omitted from fitting">
                  <span>{excludedRanges.map(([lo, hi]) => `${lo}–${hi}°`).join(', ')}</span>
                </Tooltip>
              </Descriptions.Item> : null}
              {searchSummary.parent_task_id ? <Descriptions.Item label="Derived from">
                <GuardedLink to={`/task/?id=${searchSummary.parent_task_id}`}>Task {searchSummary.parent_task_id}</GuardedLink>
              </Descriptions.Item> : null}
              {searchSummaryShown(searchSummary) ? <Descriptions.Item label="Hypothesis search"><SearchSummary summary={searchSummary} /></Descriptions.Item> : null}
            </Descriptions>
          </div>
        </section>
      </div>
      </> : null}
      {/* Docked Inline Single-Sample Workbench inside <Layout>. */}
      {workspaceOpen ? <section className={`dara-ws-inline ${FIT_MODAL_CLASS}`} aria-label="Fit workspace">
        <div className="dara-ws-inline-head">
          <Button id="dara-ws-back" size="small" icon={<LeftOutlined aria-hidden="true" />} onClick={closeWorkspace}>Task overview</Button>
          <h1 className="dara-ws-inline-title" title={data.sample || data.task_label}>{`Task ${task_id}: ${data.sample || data.task_label}`}</h1>
          {quickShown ? <QuickRefineProgress line job={quick.job} onCancel={quick.cancel} onDismiss={quick.dismiss} /> : null}
          <span className="dara-ws-inline-head-actions">
            {data.series?.id ? (
              <Button size="small" loading={seriesRecipe.loading} onClick={openSeriesRecipe}>Apply to series…</Button>
            ) : null}
            <Button type="link" size="small" className="dara-ws-keys" title="Keyboard shortcuts (?)" onClick={() => setHelpOpen(true)}>Shortcuts</Button>
          </span>
        </div>
        <div className="dara-ws-bar">
          <Button size="small" className="dara-ws-toggle" icon={railShown ? <MenuFoldOutlined aria-hidden="true" /> : <MenuUnfoldOutlined aria-hidden="true" />}
            aria-pressed={railShown} aria-label="Toggle fits rail" onClick={() => setRailOpen(v => !v)}>Fits</Button>
          {/* Redundant when the left Fit rail is visible; kept compact when collapsed. */}
          {!railShown ? (
            <Select size="small" aria-label="Displayed fit" dropdownMatchSelectWidth={false} style={{ minWidth: 260, maxWidth: '38vw' }}
              value={canonicalSelection(currentSel, data.all_results, data.final_result)}
              onChange={value => leaveFit(value === 'best' ? null : value)} options={selectOptions} />
          ) : null}
          {/* Adopting is decided here, with the fit in view (HighScore: accept the refined model). */}
          {displayedResult ? (workspaceAdopted
            ? <Space size={6} align="center">
              <Tooltip title={adoptedText ? `Adopted: ${adoptedText}` : null}><span className="dara-adopted-mark">Adopted</span></Tooltip>
              <Button size="small" disabled={reviewBusy} loading={review.saving} onClick={() => review.save(null)}>Remove adoption</Button>
            </Space>
            : <Tooltip title={quickCheck ? `${REFINE_ALL_FIRST} before adopting` : notAdoptable ? 'Cannot adopt: undetermined lattice parameter' : review.error ? 'Review failed to load' : 'Set as adopted fit'}>
              <span><Button size="small" type={primaryAction === 'adopt' ? 'primary' : 'default'} disabled={quickCheck || notAdoptable || review.loading || !!review.error || review.saving} loading={review.saving}
                onClick={() => review.save(currentSel)}>Adopt this fit</Button></span>
            </Tooltip>) : null}
          {quickShown && displayedResult ? <>
            <Tooltip title={addPhaseTip}>
              <Badge count={suggestionCount} size="small" offset={[-4, 2]} color="var(--dara-info)" title={`${suggestionCount} suggested phases`}>
                <Button size="small" className="dara-ws-toggle" aria-pressed={drawerOpen} onClick={() => { setStructureOpen(false); setDrawerOpen(v => !v); }}>Add phase…</Button>
              </Badge>
            </Tooltip>
            {/* What the Parameters panel cannot do; each item makes a new version. */}
            <Dropdown trigger={['click']} disabled={quick.busy}
              menu={{ items: [
                { key: 'phases', label: 'Choose reference phases…', title: 'Swap or add phases from the reference list of this task' },
                { key: 'background', label: '2θ range…', title: 'Set 2θ range and excluded intervals' },
                { type: 'divider' },
                { key: 'structure', label: 'Structure (indicative)…', title: 'Refine atomic positions, B, or occupancies (indicative)' },
                // Deleting sits last, apart; the adopted version stays until the adoption is removed.
                ...(deletableVersion ? [{ type: 'divider' }, { key: 'delete', danger: true, disabled: workspaceAdopted,
                  label: workspaceAdopted ? <>Delete this version…<Text type="secondary" style={{ display: 'block', fontSize: 'var(--dara-font-12)' }}>Remove the adoption first</Text></> : 'Delete this version…' }] : []),
              ], onClick: ({ key }) => {
                if (key === 'phases') setPhaseSignal(n => n + 1);
                if (key === 'background') setBackgroundOpen(true);
                if (key === 'structure') { setDrawerOpen(false); setStructureOpen(true); }
                if (key === 'delete') deleteVersion(versionNumber);
              } }}>
              <Tooltip title={quick.busy ? 'Refinement running' : null}>
                <Button size="small" disabled={quick.busy}>Refine <DownOutlined aria-hidden="true" /></Button>
              </Tooltip>
            </Dropdown>
            <Button size="small" className="dara-ws-toggle" icon={<SlidersOutlined aria-hidden="true" />} aria-pressed={showParams} aria-controls="dara-ws-params"
              onClick={() => {
                if (sideShown || curveEdit) {
                  setDrawerOpen(false);
                  setStructureOpen(false);
                  setCurveEdit(null);
                  showParamsPanel(true);
                } else {
                  showParamsPanel(!paramsOpen);
                }
              }}>
              Parameters
              {paramsDirty && !showParams ? <span style={{ display: 'inline-block', width: 6, height: 6, borderRadius: '50%', background: 'var(--dara-accent)', marginLeft: 5, verticalAlign: 'middle' }} aria-label="Unapplied parameter changes" /> : null}
            </Button>
          </> : null}
          {displayedResult ? <DownloadMenu size="small" taskId={task_id} selection={currentSel} label="Download this fit" treatment={display}
            onBeforeReport={ensureNotesSaved}
            onFigure={() => setFigureTarget({ selection: currentSel, zoomRange: plotRef.current?.getZoomRange?.() ?? null })}
            blocked={quickCheck ? REFINE_ALL_FIRST : null} reportBlocked={reportBlocked} /> : null}
          {compareFromFit ? <Tooltip title="Compare this fit with its base">
            <Button size="small" onClick={() => setCompare(compareFromFit)}>Compare…</Button>
          </Tooltip> : null}
        </div>
        {shownVersionError ? <Alert type="error" showIcon message={shownVersionError} /> : null}
        {displayedResult && quickCheck ? <Alert type="warning" showIcon message={QUICK_CHECK_HINT}
          action={quickShown ? <Button size="small" type="primary" disabled={quick.busy} onClick={() => refineAll(versionNumber)}>Refine all phases</Button> : null} /> : null}
        {/* Verdict first, then Rwp, GOF and DW as KPI chips; peaks/annotate hint renders only when needed. */}
        <div className="dara-ws-chips">
          {displayedResult ? <>
            <OverallTag confidence={displayedResult.confidence} format={workspaceFormat} />
            {versionNumber && deltaRows.length
              ? <DeltaStrip rows={deltaRows} lead={deltaBaseText(effectiveBase, data.all_results)} quality={displayedResult.fit_quality} />
              : <FitQualitySummary quality={displayedResult.fit_quality} cautions={displayedResult.cautions} />}
            <DisplacementTag confidence={displayedResult.confidence} cautions={displayedResult.cautions} chip />
          </> : versionNumber && !shownVersionError ? <Spin size="small" /> : null}
          {(peaks.length > 0 || plotAnnotating) ? <div className="dara-ws-peaks"><span className="dara-ws-peaks-inner">
            {plotAnnotating ? <Text type="secondary">{ANNOTATING_HINT}</Text> : null}
            {peaks.length ? <>
              <Text type="secondary">Selected peaks:</Text>
              {peaks.map(peak => <Tag key={peak} closable className="dara-peak-tag" style={{ marginInlineEnd: 0 }}
                onClose={event => { event.preventDefault(); onPeakClick(peak, true); }}>{`${peak.toFixed(2)}°`}</Tag>)}
              <Button size="small" type={primaryAction === 'peaks' ? 'primary' : 'default'} onClick={() => setDrawerOpen(true)}>Add phase for these peaks</Button>
              <Button size="small" onClick={clearPeaks}>Clear</Button>
            </> : null}
          </span></div> : null}
        </div>
        <div className="dara-ws-body">
          {railShown ? (() => {
            const activeCanonical = canonicalSelection(currentSel, data.all_results, data.final_result);
            const versionByNum = new Map(store.versions.map(v => [v.version, v]));
            const rootKeyOf = v => {
              let cur = v;
              const seen = new Set();
              while (cur && !seen.has(cur.version)) {
                seen.add(cur.version);
                const rawBase = cur.origin?.base ?? 'best';
                const parsed = parseSelection(rawBase);
                if (parsed && typeof parsed === 'object' && parsed.version) {
                  cur = versionByNum.get(parsed.version);
                  continue;
                }
                const canon = canonicalSelection(rawBase, data.all_results, data.final_result);
                return canon === 'best' ? 'best' : String(canon);
              }
              return 'best';
            };
            const childrenByRoot = new Map();
            store.versions.filter(v => v.version > 1).forEach(v => {
              const root = rootKeyOf(v);
              if (!childrenByRoot.has(root)) childrenByRoot.set(root, []);
              childrenByRoot.get(root).push(v);
            });
            const orderedRoots = [
              ...candidateRows.filter(row => row.sel === null),
              ...candidateRows.filter(row => row.sel !== null),
            ];
            return (
              <aside className="dara-ws-rail" aria-label="Fits and versions">
                <div className="dara-ws-rail-group">
                  <div className="dara-ws-rail-group-title">Fits</div>
                  {orderedRoots.map(row => {
                    const isBest = row.sel === null;
                    const rootSel = isBest ? 'best' : canonicalSelection(row.sel, data.all_results, data.final_result);
                    const rootKey = rootSel === 'best' ? 'best' : String(rootSel);
                    const rootActive = activeCanonical === rootSel;
                    const rootAdopted = isAdoptedRow(row);
                    const formulas = (row.highlighted_phases || []).slice(0, 2).map(name => formulaOfPhase(name));
                    const subtitle = formulas.join(', ') || (isBest ? 'Automatic fit' : 'Candidate');
                    const children = childrenByRoot.get(rootKey) || [];
                    return (
                      <div key={rootKey}>
                        <button type="button" className={`dara-ws-rail-item${rootActive ? ' is-active' : ''}`}
                          aria-current={rootActive ? 'true' : undefined}
                          onClick={() => leaveFit(row.sel)}>
                          <span className="dara-ws-rail-row">
                            <span className="dara-ws-rail-code">
                              {`C${row.candidate_number}`}
                              {isBest ? <span className="dara-ws-rail-tag">Auto</span> : null}
                              {rootAdopted ? <span className="dara-ws-rail-adopted" title="Adopted" aria-label="Adopted" /> : null}
                            </span>
                            <span className="dara-ws-rail-rwp">{row.rwp != null ? `${formatMetric(row.rwp)}%` : '—'}</span>
                          </span>
                          <span className="dara-ws-rail-sub" title={subtitle}>
                            {formulas.length ? formulas.map((f, i) => <React.Fragment key={`${f}-${i}`}>{i ? ', ' : ''}<ChemicalFormula formula={f} /></React.Fragment>) : subtitle}
                          </span>
                        </button>
                        {children.length ? (
                          <div className="dara-ws-rail-branch">
                            {children.map(item => {
                              const vSel = `version:${item.version}`;
                              const vActive = activeCanonical === vSel;
                              const vAdopted = adoptedSel !== null && formatSelection(vSel) === formatSelection(adoptedSel);
                              const canDelete = item.deletable !== false;
                              const rawParent = parseSelection(item.origin?.base);
                              const parentNote = rawParent && typeof rawParent === 'object' && rawParent.version > 1 ? `from v${rawParent.version}` : null;
                              const vSub = [parentNote, item.label || 'Refinement'].filter(Boolean).join(', ');
                              return (
                                <div key={vSel} className={`dara-ws-rail-row-wrap${vActive ? ' is-active' : ''}`}>
                                  <button type="button" className={`dara-ws-rail-item is-child${vActive ? ' is-active' : ''}`}
                                    aria-current={vActive ? 'true' : undefined}
                                    onClick={() => leaveFit(vSel)}>
                                    <span className="dara-ws-rail-row">
                                      <span className="dara-ws-rail-code">
                                        {`v${item.version}`}
                                        {vAdopted ? <span className="dara-ws-rail-adopted" title="Adopted" aria-label="Adopted" /> : null}
                                      </span>
                                      <span className="dara-ws-rail-rwp">{item.rwp != null ? `${formatMetric(item.rwp)}%` : '—'}</span>
                                    </span>
                                    <span className="dara-ws-rail-sub" title={vSub}>{vSub}</span>
                                  </button>
                                  {canDelete ? (
                                    <Tooltip title={vAdopted ? 'Remove adoption first' : `Delete v${item.version}`}>
                                      <button type="button" className="dara-ws-rail-del"
                                        aria-label={`Delete version ${item.version}`}
                                        disabled={vAdopted || quick.busy}
                                        onClick={e => { e.stopPropagation(); deleteVersion(item.version, item.origin?.base ?? rootKey); }}>
                                        <DeleteOutlined aria-hidden="true" style={{ fontSize: 11 }} />
                                      </button>
                                    </Tooltip>
                                  ) : null}
                                </div>
                              );
                            })}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </aside>
            );
          })() : null}
          <WorkspaceMain ref={wsMainRef} className="dara-ws-main">
            {(excludeMode || stagedRange !== null) ? (
              <div className="dara-ws-exclude-bar" role="region" aria-label="2θ range and exclusions">
                <span>{excludeMode ? 'Drag edges to trim start/end, drag middle to exclude:' : '2θ range & exclusions:'}</span>
                {effectiveWmin != null ? (
                  <Tag closable onClose={event => { event.preventDefault(); handleResetWmin(); }}>{`Start ≥ ${Number(effectiveWmin).toFixed(2)}°`}</Tag>
                ) : null}
                {effectiveWmax != null ? (
                  <Tag closable onClose={event => { event.preventDefault(); handleResetWmax(); }}>{`End ≤ ${Number(effectiveWmax).toFixed(2)}°`}</Tag>
                ) : null}
                {effectiveExcluded.map(([lo, hi], idx) => (
                  <Tag key={`${lo}-${hi}-${idx}`} closable onClose={event => { event.preventDefault(); handleRemoveInteriorAt(idx); }}>
                    {`${Number(lo).toFixed(2)}–${Number(hi).toFixed(2)}°`}
                  </Tag>
                ))}
                {(effectiveWmin == null && effectiveWmax == null && !effectiveExcluded.length) ? <Text type="secondary">Full range</Text> : null}
                <span className="dara-ws-exclude-actions">
                  <Button size="small" type="primary" loading={quick.busy} disabled={quick.busy || stagedRange === null} onClick={applyStagedExcluded}>
                    Apply &amp; refine
                  </Button>
                  <Button size="small" onClick={() => { setStagedRange(null); setExcludeMode(false); }}>
                    {stagedRange !== null ? 'Cancel' : 'Done'}
                  </Button>
                </span>
              </div>
            ) : null}
            {/* While the background curve is edited its anchor table sits beside the plot, so a drag never moves the plot. */}
            {/* The plot follows height-only changes of this box itself (RefinementPlotly's observer). */}
            <div className={[curveEdit ? 'dara-ws-plot dara-plot-with-side' : 'dara-ws-plot', tabsExpanded ? 'is-hidden' : ''].filter(Boolean).join(' ')}>
              <div className="dara-plot-main">
                <RefinementPlot ref={plotRef} height="fill" task_id={task_id} plot_id={versionPending ? undefined : plot_id} title={data.task_label}
                  fitName={selectionCode(currentSel, store.versions, data.all_results)}
                  unexplained={countedUnexplained(displayedResult?.peak_diagnostics)}
                  excludedRanges={previewExcluded}
                  excludeActive={excludeMode}
                  onToggleExcludeMode={quickShown ? () => setExcludeMode(v => !v) : null}
                  rangeSelectMode={excludeMode ? 'exclude' : null}
                  onRangeSelect={handleAddExcludedRange}
                  onExclusionClick={handleRemoveExcludedRange}
                  peaks={peaks} previewSticks={preview?.sticks || null} onGroups={setPhaseGroups} phaseColor={phaseColor} phaseLegend={phaseLegend}
                  onPeakClick={peakClicksOn && !curveEdit && !excludeMode ? onPeakClick : undefined} anchorEdit={editAnchors} display={display} onDisplayChange={setDisplay}
                  onAnnotatingChange={peakClicksOn ? setPlotAnnotating : null} />
              </div>
              {curveEdit ? <BackgroundCurvePanel side anchors={curveEdit.anchors} selected={curveEdit.selected}
                onChange={editAnchors.onChange} onSelect={editAnchors.onSelect} onRemove={editAnchors.onRemove}
                warnings={curveWarningList} error={curveError} busy={quick.busy}
                canReset={Boolean(manualBackground) || baseDegree !== null} onSubmit={submitCurve} onReset={resetCurve}
                onCancel={() => setCurveEdit(null)} /> : null}
            </div>
            {/* Resizable splitter and tabs keep their height (layout.css) and scroll inside. */}
            {displayedResult ? <>
              {!tabsExpanded ? <div role="separator" aria-orientation="horizontal" aria-label="Resize plot and table" tabIndex={0}
                className={`dara-ws-splitter${draggingSplit ? ' is-dragging' : ''}`}
                onPointerDown={event => {
                  event.preventDefault();
                  const startY = event.clientY;
                  const tabsEl = wsMainRef.current?.querySelector?.('.dara-ws-tabs');
                  const mainRect = wsMainRef.current?.getBoundingClientRect?.();
                  const startH = tabsEl?.getBoundingClientRect?.().height || 200;
                  const maxH = Math.max(112, Math.floor((mainRect?.height || 620) - 240));
                  setDraggingSplit(true);
                  const onMove = moveEvent => {
                    const next = Math.min(maxH, Math.max(112, Math.round(startH + (startY - moveEvent.clientY))));
                    setTabsHeight(next);
                  };
                  const onUp = () => {
                    setDraggingSplit(false);
                    window.removeEventListener('pointermove', onMove, true);
                    window.removeEventListener('pointerup', onUp, true);
                  };
                  window.addEventListener('pointermove', onMove, true);
                  window.addEventListener('pointerup', onUp, true);
                }}
                onKeyDown={event => {
                  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                  event.preventDefault();
                  const tabsEl = wsMainRef.current?.querySelector?.('.dara-ws-tabs');
                  const mainRect = wsMainRef.current?.getBoundingClientRect?.();
                  const curH = tabsHeight || tabsEl?.getBoundingClientRect?.().height || 200;
                  const maxH = Math.max(112, Math.floor((mainRect?.height || 620) - 240));
                  setTabsHeight(Math.min(maxH, Math.max(112, Math.round(curH + (event.key === 'ArrowUp' ? 24 : -24)))));
                }} /> : null}
              <Tabs className={`dara-ws-tabs${tabsExpanded ? ' is-expanded' : ''}`}
                style={!tabsExpanded && tabsHeight ? { '--dara-ws-tabs-h': `${tabsHeight}px` } : undefined}
                activeKey={activeFitTab} onChange={setFitTab}
                tabBarExtraContent={<Space size="small">
                  {activeFitTab === 'phases' ? (
                    <Tooltip title="Copy as TSV (phase, space group, wt%, ± e.s.d.)">
                      <Button size="small" icon={<CopyOutlined aria-hidden="true" />} onClick={copyPhaseTable(displayedResult)}>Copy phase table</Button>
                    </Tooltip>
                  ) : null}
                  <Button size="small" className="dara-ws-toggle" aria-pressed={tabsExpanded}
                    icon={tabsExpanded ? <CompressOutlined aria-hidden="true" /> : <ExpandOutlined aria-hidden="true" />}
                    onClick={() => setTabsExpanded(value => !value)}>
                    {tabsExpanded ? 'Show plot' : 'Expand table'}
                  </Button>
                </Space>}
                items={[
                  { key: 'phases', label: 'Phases', children: <>
                    <PhaseRefinementTable phases={displayedPhases} inWorkspace phaseColor={phaseColor}
                      metadata={displayedResult.phase_metadata} details={displayedResult.phase_details} confidence={displayedResult.confidence}
                      rowActions={quickShown ? rowActions : null} weightsRelative={Boolean(displayedResult.weights_relative)} format={workspaceFormat} />
                    {currentSel === 'best' ? <KnownPhaseNotes data={data} /> : null}
                    <FitCautions cautions={displayedResult.cautions} style={{ margin: '12px 0' }}
                      besideBanner={Boolean(displayedResult?.confidence?.overall?.level)}
                      bannerReasons={reasonsText(displayedResult?.confidence?.overall)}
                      hasDwChip={Boolean(displayedResult?.fit_quality && Number(displayedResult.fit_quality.durbin_watson) < 1)}
                      fit={fitContext(displayedResult)} remedies={remediesOf(displayedResult)} onRemove={removeFrom(currentSel, displayedPhases)}
                      removeBlocked={removeBlocked} labelOf={labelIn(displayedPhases)} />
                    <RirSemiQuant taskId={task_id} sel={currentSel} phaseLabel={name => (displayedPhases.includes(name) ? labelIn(displayedPhases)(name) : null)} />
                  </> },
                  { key: 'peaks', label: 'Peaks', children: <PeakListTab taskId={task_id} sel={currentSel} active={fitTab === 'peaks' && !versionPending}
                    inWorkspace
                    phaseLabel={name => (displayedPhases.includes(name) ? labelIn(displayedPhases)(name) : null)}
                    onFocusTwoTheta={tt => plotRef.current?.zoomTo?.(tt - 2, tt + 2)}
                    onPeakClick={peakClicksOn && !curveEdit ? onPeakClick : null} selectedPeaks={peaks} /> },
                  ...(structurePhases(displayedResult.phase_details).length ? [{ key: 'structure', label: 'Structure',
                    children: <StructureResults details={displayedResult.phase_details} renderPhase={renderReference} /> }] : []),
                ]} />
            </> : <div className="dara-ws-tabs" />}
          </WorkspaceMain>
          {paramsShown ? <RefinementParamsSidebar
            id="dara-ws-params" hidden={!showParams} onDirtyChange={setParamsDirty}
            resetKey={`${sidebarResetKey}|${discards}`}
            controls={versionData?.controls || null}
            basePhaseParams={data.final_refinement_params || null}
            baseDegree={baseDegree}
            manualBackground={manualBackground}
            phases={displayedPhases}
            leBail={displayedLeBail}
            phaseDetails={displayedResult?.phase_details || {}}
            phaseLabel={labelIn(displayedPhases)}
            symbolOf={databaseSymbolOf}
            busy={quick.busy}
            stagedAdded={stagedAdded}
            onRemoveStaged={ref => setStagedAdded(previous => previous.filter(item => item.ref !== ref))}
            onClearStaged={() => setStagedAdded([])}
            addRefineMode={addRefineMode}
            onClose={() => showParamsPanel(false)}
            onEditPoints={startCurveEdit}
            onSubmit={request => runQuick(request)} /> : null}
          {quickShown ? <PeakCandidatesDrawer inline taskId={task_id} sel={currentSel} peaks={peaks} open={drawerShown}
            diagnostics={displayedResult?.peak_diagnostics} onAddHint={(hint, target) => { setDrawerOpen(false); addHint(hint, target); }}
            active={plot_id !== undefined && !versionPending} onSuggestions={setSuggestionCount}
            displayedPhases={displayedPhases} versions={store.versions} onOpenVersion={n => leaveFit(n === 1 ? null : `version:${n}`)}
            refineMode={addRefineMode} onRefineModeChange={setAddRefineMode}
            stagedRefs={stagedAdded} onStage={toggleStage} onClearStaged={() => setStagedAdded([])} onRefineStaged={refineStaged}
            taskElements={data.elements || []}
            onClose={() => setDrawerOpen(false)} onPreview={setPreview} previewRef={preview?.key} onAdd={addCandidate} busy={quick.busy} /> : null}
          {quickShown ? <StructureRefineDrawer inline taskId={task_id} sel={currentSel} phases={displayedPhases} renderPhase={renderReference}
            open={structureShown} leBail={displayedLeBail} busy={quick.busy} onClose={() => setStructureOpen(false)}
            onSubmit={request => runQuick(request)} /> : null}
        </div>
      </section> : null}
      {data.series?.id ? (
        <SeriesRecipeModal
          open={seriesRecipe.open}
          onClose={() => setSeriesRecipe(prev => ({ ...prev, open: false }))}
          seriesId={data.series.id}
          items={seriesRecipe.items}
          defaultSourceTaskId={Number(task_id)}
          defaultSelection={currentSel}
          onFinished={() => refreshVersions?.()}
        />
      ) : null}
      {quickShown && displayedResult ? <>
        <PhaseSelectionButton taskId={task_id} phases={displayedPhases} renderPhase={renderReference} searchText={mineralOf} busy={quick.busy}
          extraPhases={versionPhaseOptions(displayedPhases, store.versions)} symbolOf={symbolOf} hideButton openSignal={phaseSignal}
          onSubmit={request => runQuick(request)} />
        {/* 2θ range and excluded intervals; the background method is set in the Parameters panel. */}
        <BackgroundEditor intervalsOnly open={backgroundOpen} onOpenChange={setBackgroundOpen} busy={quick.busy} disabled={quick.busy} baseDegree={baseDegree}
          initialRanges={baseExcluded}
          initialWmin={baseWmin}
          initialWmax={baseWmax}
          manual={Boolean(manualBackground)}
          manualAnchors={manualBackground?.anchors || null}
          twoThetaRange={measuredBounds}
          getView={() => plotRef.current?.getViewRange?.() || null}
          onSubmit={(background, label) => runQuick({ phases: [], background, origin: 'background', label })} />
      </> : null}
      <LeBailDialog open={Boolean(leBailOpen)} initial={leBailOpen?.initial} phases={displayedPhases} leBail={displayedLeBail}
        renderPhase={renderReference} busy={quick.busy} onCancel={() => setLeBailOpen(null)}
        onSubmit={request => { setLeBailOpen(null); runQuick(request); }} />
      <FitCompare taskId={task_id} a={compare?.a} b={compare?.b} open={Boolean(compare)} onClose={() => setCompare(null)}
        adopting={review.saving} allResults={data.all_results} versions={store.versions} finalResult={data.final_result} onSelect={(a, b) => setCompare({ a, b })}
        onAdoptB={async sel => { if (await review.save(sel)) setCompare(null); }}
        onViewB={sel => { setCompare(null); leaveFit(sel); }} />
      <FigureExportDialog open={Boolean(figureTarget)} onClose={() => setFigureTarget(null)} mode="rietveld"
        zoomRange={figureTarget?.zoomRange ?? null}
        fullRange={[displayedResult?.fit_quality?.two_theta_min ?? summary?.fit_quality?.two_theta_min, displayedResult?.fit_quality?.two_theta_max ?? summary?.fit_quality?.two_theta_max]}
        style={figureStyle} onStyle={setFigureStyle}
        interactive={{
          endpoint: `${URL}/task/${task_id}/figure-interactive`,
          bodyOf: (s, format, custom) => {
            const chosenRange = s.range === 'zoom' ? figureTarget?.zoomRange
              : s.range === 'custom' ? s.customRange : null;
            const bounds = Array.isArray(chosenRange) && chosenRange.length === 2
              && chosenRange[0] != null && chosenRange[1] != null
              && Number(chosenRange[1]) > Number(chosenRange[0])
              ? { two_theta_min: Number(chosenRange[0]), two_theta_max: Number(chosenRange[1]) }
              : {};
            return {
              ...selectionParams(figureTarget?.selection),
              format,
              width_mm: s.widthMm,
              dpi: s.dpi,
              hkl: s.peaks !== 'none',
              names: s.names,
              ...bounds,
              ...(custom ? { custom } : {}),
            };
          },
        }}
        hrefOf={style => withFigureParams(
          figureHref(URL, task_id, style.format, figureTarget?.selection, style.peaks !== 'none', style.widthMm, { names: style.names, dpi: style.dpi, format: style.format }),
          style,
          figureTarget?.zoomRange ?? null,
          style.customRange ?? null,
        )} />
      {/* With the workspace closed only the page keys act, as on an identification page. */}
      <ShortcutHelp identification={plot_id === undefined} wheelNeedsCtrl={plot_id === undefined} open={helpOpen} onClose={() => setHelpOpen(false)} />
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
        <div className="error-code"><pre style={{ whiteSpace: "break-spaces", fontSize: 'var(--dara-font-12)' }}>{error_tb}</pre></div>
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
  const trigger = React.useRef(null); // focus returns here (the delete dialog too)
  const onClick = menuChoice(() => trigger.current, ({ key }) => {
    if (key === 'delete') onDelete();
    else navigate(phaseSetUrl(taskId, key === 'reuse-series'));
  });
  return <Dropdown trigger={['click']} menu={{ items: [...reuse, { key: 'delete', danger: true, icon: <DeleteOutlined aria-hidden="true" />, label: 'Delete…' }], onClick }}>
    <Button ref={trigger} icon={<EllipsisOutlined aria-hidden="true" />} aria-label="More actions" />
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

function TaskUnavailable({ taskId, reason, data = null, context = null, failure = '', onRetry = null }) {
  const missing = /not found/i.test(reason || '');
  const invalid = Boolean(taskId) && !/^\d+$/.test(String(taskId));
  // Without a task there is no title row: this heading is the page's h1; under a title row, h2.
  if (!taskId) return <div className="dara-empty">
    <h1>No task selected</h1>
    <p>Select a task from Results.</p>
    <Button type="primary" href={resultsHref(context)}>Back to Results</Button>
  </div>;
  // The task could not be loaded (no answer, or a server error): nothing is known about its result.
  if (failure) return <div className="dara-empty">
    <h2>{`Could not load task ${taskId}`}</h2>
    <p>{failure}</p>
    <Space>
      <Button type="primary" onClick={onRetry}>Try again</Button>
      <Button href={resultsHref(context)}>Back to Results</Button>
    </Space>
  </div>;
  if (data?.no_result) return <>
    <div className="dara-empty">
      <h2>No valid fit found</h2>
      <p>{reason || 'No phase combination converged. Review settings below and rerun.'}</p>
      <KnownPhaseNotes data={data} style={{ textAlign: 'center' }} />
      <Space>
        <Button type="primary" href={`/?clone_task=${taskId}`}>Rerun…</Button>
        <Button href={resultsHref(context)}>Back to Results</Button>
      </Space>
      <SearchSettingsSummary data={data} taskId={taskId} />
    </div>
    <MeasuredPattern taskId={taskId} />
  </>;
  return <div className="dara-empty">
    <h2>{invalid ? 'Invalid task number' : missing ? `Task ${taskId} not found` : 'No result available'}</h2>
    <p>{missing ? 'Task may have been deleted.'
      : (reason && !/^No search result/i.test(reason) ? reason : 'Analysis completed without a stored result.')}</p>
    <Space>
      <Button type={missing || invalid ? 'primary' : 'default'} href={resultsHref(context)}>Back to Results</Button>
      {missing || invalid ? null : <Button type="primary" href={`/?clone_task=${taskId}`}>Rerun…</Button>}
    </Space>
  </div>;
}

/**
 * Whether an identification and its Rietveld refinement found the same phases (GET
 * /task/{id}/phase-agreement), one line per linked task; `otherKind` names the other task.
 */
function PhaseAgreement({ taskId, otherKind, deps, bare = false, fallbackIds = [] }) {
  const [items, setItems] = React.useState([]);
  React.useEffect(() => {
    let current = true;
    requestJson(`/task/${taskId}/phase-agreement`).then(body => { if (current) setItems(body.items || []); }).catch(() => {});
    return () => { current = false; };
  }, [taskId, deps]);
  if (!items.length && fallbackIds.length && !bare) {
    return <span>{'Refined with Rietveld: '}{fallbackIds.map((id, index) => <React.Fragment key={id}>{index ? ', ' : ''}<GuardedLink to={`/task/?id=${id}`}>{`Task ${id}`}</GuardedLink></React.Fragment>)}</span>;
  }
  // `bare`: the verdict alone, where the line already names the other task.
  return items.map(item => <span key={item.task_id} className={item.agree === false ? 'dara-ident-open' : undefined}>
    {bare ? null : <GuardedLink to={`/task/?id=${item.task_id}`}>{`${otherKind} Task ${item.task_id}`}</GuardedLink>}
    {bare ? agreementText(item, otherKind).slice(`${otherKind} Task ${item.task_id}: `.length) : agreementText(item, otherKind).slice(`${otherKind} Task ${item.task_id}`.length)}
  </span>);
}

/** "Amount by RIR" and "Crystallite size" are the quantities of an identification: shown regardless of the advanced tools. */
function IdentificationPhaseTable({ phases, sizes, rir, onTellApart, busy }) {
  const corrected = sizes?.corrected;
  return <Table className="dara-standalone-table" size="small" pagination={false} rowKey="name" scroll={{ x: 'max-content' }} tableLayout="auto" dataSource={phases}
    columns={[
      { title: 'Phase', key: 'phase', render: (_, row) => {
        const { label, url } = sourceInfo(row.source);
        const marks = verifyMarks(row);
        const system = crystalSystem(row.spacegroup);
        const sgLabel = row.spacegroup_symbol
          ? <><SpaceGroupSymbol symbol={row.spacegroup_symbol} />{row.spacegroup ? ` (No. ${row.spacegroup})` : ''}</>
          : row.spacegroup ? `Space group No. ${row.spacegroup}` : null;
        const baseSecondary = [system, sgLabel].filter(Boolean);
        const dbNode = label
          ? (url ? <a href={url} target="_blank" rel="noopener noreferrer" className="dara-phase-db-link">{label}</a> : <span className="dara-phase-db-link">{label}</span>)
          : null;
        const secondary = baseSecondary.length || dbNode ? <>
          {baseSecondary.map((item, index) => <React.Fragment key={index}>{index ? ', ' : ''}{item}</React.Fragment>)}
          {dbNode ? <>{baseSecondary.length ? ', ' : ''}{dbNode}</> : null}
        </> : null;
        return <>
          <span className="phase-identity" style={{ display: 'inline-flex', flexDirection: 'column', lineHeight: 1.35 }}>
            <span className="phase-identity-primary" style={{ fontWeight: 600 }}><ChemicalFormula formula={row.formula} /></span>
            {secondary ? <span className="phase-identity-secondary" style={{ fontSize: 'var(--dara-font-12)', color: 'var(--dara-text-secondary)' }}>{secondary}</span> : null}
          </span>
          {marks.length ? <div className="dara-ident-verify">{marks.join(', ')}</div> : null}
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
      // As in the search-match workspace: the cell change, the fitted 2θ shift on hover, a quiet tag at the shift's limit.
      { title: <Tooltip title={CELL_SHIFT_HELP}><span>Cell shift</span></Tooltip>,
        key: 'lattice', className: 'dara-num', render: (_, row) => {
          const shift = fittedShiftText(row.shift);
          const tag = shiftLimitTag(row);
          return <>
            {shift ? <Tooltip title={`Fitted 2θ shift ${shift}`}><span>{latticePercent(row.lattice_scale)}</span></Tooltip> : latticePercent(row.lattice_scale)}
            {tag ? <div><Tooltip title={tag.title}><Tag className={`dara-qr-flag is-${tag.color}`} style={{ marginRight: 0 }}>{tag.label}</Tag></Tooltip></div> : null}
          </>;
        } },
      { title: <Tooltip title="RIR (I/Ic) semi-quantitative wt%, normalized over identified phases">
        <span>RIR (wt%)</span></Tooltip>,
        key: 'rir', className: 'dara-num', render: (_, row) => {
          // Withheld amounts are explained once, by the line under the table.
          const text = rir.shown ? rirText(row.rir_weight_percent) : null;
          if (text === null) return rir.withheld ? <Text type="secondary">—</Text> : <Tooltip title="Unavailable"><Text type="secondary">—</Text></Tooltip>;
          return <Tooltip title={row.rir == null ? null : `I/Ic = ${Number(row.rir).toFixed(2)}`}><span>{text}</span></Tooltip>;
        } },
      { title: <Tooltip title={corrected ? 'Median instrument-corrected Scherrer size (nm)' : 'Median uncorrected Scherrer size (lower bound, nm)'}>
        <span>Crystallite size (nm)</span></Tooltip>,
        key: 'size', className: 'dara-num', render: (_, row) => {
          const entry = sizes?.byPhase?.[row.name];
          return entry ? <Tooltip title={`Median of ${entry.n} peak${entry.n === 1 ? '' : 's'}`}><span>{`${corrected ? '' : '≥ '}${sizeText(entry).replace(' nm', '')}`}</span></Tooltip>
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
  const header = ['Phase', 'Space group', 'Reference', 'Peaks', 'Cell shift', 'RIR (wt%)',
    sizes?.corrected ? 'Crystallite size (nm)' : 'Crystallite size (nm, lower bound)'];
  // The amounts the screen withholds stay out of the copy too.
  const rirShown = rirAmounts(phases).shown;
  const rows = (phases || []).map(row => {
    const sg = plainSpaceGroup(row.spacegroup_symbol, row.spacegroup);
    const ref = sourceInfo(row.source).label || '';
    const peaks = row.matched != null && row.expected != null ? `${row.matched}/${row.expected}` : '';
    const lattice = row.lattice_scale != null ? latticePercent(row.lattice_scale) : '';
    const rir = (rirShown ? rirText(row.rir_weight_percent) : null) ?? '';
    const entry = sizes?.byPhase?.[row.name];
    const size = entry && Number.isFinite(Number(entry.median)) ? String(Math.round(Number(entry.median))) : '';
    return [row.formula || row.name || '', sg === '?' ? '' : sg, ref, peaks, lattice, rir, size];
  });
  return [header, ...rows].map(cells => cells.join('\t')).join('\n');
}

/** Scrolls `element` into view when it is not (at once when the system asks for reduced motion). */
function revealElement(element, block = 'nearest') {
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  element?.scrollIntoView({ block, behavior: reduced ? 'auto' : 'smooth' });
}

/**
 * Result page of an identification (search-match phases accepted without refinement). Same frame
 * as a Rietveld result: title row with the actions, one summary line, the pattern with the
 * reference sticks, then Phases / Peaks. Quantities are the RIR amounts and Scherrer sizes; anything
 * that needs a fit (versions, editors, compare, exports) is absent.
 */
function IdentificationDetail({ data, task_id, onDelete, sampleList }) {
  const [display, setDisplay] = React.useState({ kalpha2: false, smooth: 0 });
  const [tab, setTab] = React.useState('phases');
  const precomputedSizes = React.useMemo(() => normalizedScherrer(data), [data]);
  const [fetchedSizes, setFetchedSizes] = React.useState(null); // {byPhase, corrected}
  const [refining, setRefining] = React.useState(false);
  const [figureOpen, setFigureOpen] = React.useState(false);
  const [figureZoom, setFigureZoom] = React.useState(null);
  const [figureStyle, setFigureStyle] = useFigureStyle();
  const [helpOpen, setHelpOpen] = React.useState(false);
  // The Peaks tab opens on Observed peaks filtered to the unassigned ones (a new value each click).
  const [unassignedSignal, setUnassignedSignal] = React.useState(0);
  const plotRef = React.useRef(null);
  const plotSectionRef = React.useRef(null);
  const tabsRef = React.useRef(null);
  const downloadTrigger = React.useRef(null);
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
    zoom: action => plotRef.current?.zoomBy?.(action.factor),
    pan: action => plotRef.current?.panBy?.(action.fraction),
    help: () => setHelpOpen(true),
    'close-help': () => setHelpOpen(false),
  });
  const refine = async (extra = []) => {
    setRefining(true);
    try {
      const body = await postJson(`/task/${task_id}/refine`, extra.length ? { extra_reference_ids: extra } : {});
      // The new task opens in place; the toast, kept across the in-app navigation, says what was queued.
      const listed = data.phases || [];
      const alternatives = listed.flatMap(row => row.alternatives || []);
      const names = [...listed.map(row => row.formula), ...extra.map(source => alternatives.find(other => other.source === source)?.formula ?? source)];
      message.success(<FormulaText text={refineQueuedText(body.wf_id, names)} />);
      navigate(`/task/?id=${body.wf_id}`);
    } catch (error) {
      message.error(`Could not start the refinement: ${failureText(error)}`);
      setRefining(false);
    }
  };
  const phases = data.phases || [];
  // One label per phase in every table of the page: formula, space group.
  const identLabel = name => { const row = phases.find(item => item.name === name); return row ? `${row.formula}, ${formatSpaceGroup(row.spacegroup_symbol, row.spacegroup)}` : null; };
  const status = peakStatusText(data.peak_counts);
  const unassigned = unassignedPeaks(data.peak_counts);
  // The Peaks tab lists them (Observed peaks, filtered to Unassigned): open it and bring it into view.
  const showUnassigned = () => {
    setTab('peaks');
    setUnassignedSignal(n => n + 1);
    requestAnimationFrame(() => revealElement(tabsRef.current, 'start'));
  };
  const open = data.unexplained_peaks || [];
  const rir = rirAmounts(phases, data.rir_complete);
  // When every amount is withheld, only the server can name the phases without a usable line
  // (`rir_missing`, already named as phases[].label).
  const rirMissing = rir.missing.length ? rir.missing.map(row => row.label || row.formula) : (data.rir_missing || []);
  // Refinements that can be opened; completed and in-progress ones are announced separately in the header.
  const refined = refinedTasks(data);
  const pending = pendingRefinements(data);
  const stopped = stoppedRefinement(data);
  const searchOpts = data.additional_search_options || {};
  const rangeParams = searchOpts.refinement_params || {};
  const excludedRanges = rangeParams.excluded_ranges || [];
  const twoThetaRange = rangeParams.wmin != null || rangeParams.wmax != null
    ? `${rangeParams.wmin ?? 'start'}–${rangeParams.wmax ?? 'end'}°` : 'Whole pattern';
  const submitted = data.submitted_on || data.start_time;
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
      label: fileLink(patternHref(URL, task_id, file.path, 'best'), file.key === 'fit' ? 'Pattern & background (CSV)' : file.label),
    })) },
    { key: 'peaks', label: fileLink(`${URL}/task/${task_id}/peaks.csv?sel=best`, 'Reference reflections (CSV)') },
    { key: 'observed', label: fileLink(`${URL}/task/${task_id}/observed-peaks.csv?sel=best`, 'Observed peaks (CSV)') },
    { key: 'rir', label: fileLink(`${URL}/task/${task_id}/rir.csv?sel=best`, 'RIR amounts (CSV)') },
  ];
  // As the result page's Download menu: auto-save dirty lab notes before opening reports.
  const onDownload = menuChoice(() => downloadTrigger.current, async ({ key }) => {
    if (key === 'report' || key === 'report-html') {
      if (review.dirty && !(await review.saveNotes())) return;
      downloadReport(task_id, undefined, key === 'report' ? 'bundle' : 'html');
    }
    if (key === 'figure') {
      setFigureZoom(plotRef.current?.getZoomRange?.() ?? null);
      setFigureOpen(true);
    }
  });
  return <>
    <FigureExportDialog open={figureOpen} onClose={() => setFigureOpen(false)} mode="identification" zoomRange={figureZoom}
      fullRange={[rangeParams.wmin ?? data.two_theta_min ?? null, rangeParams.wmax ?? data.two_theta_max ?? null]}
      style={figureStyle} onStyle={setFigureStyle}
      interactive={{
        endpoint: `${URL}/task/${task_id}/figure-interactive`,
        bodyOf: (s, format, custom) => {
          const chosenRange = s.range === 'zoom' ? figureZoom
            : s.range === 'custom' ? s.customRange : null;
          const bounds = Array.isArray(chosenRange) && chosenRange.length === 2
            && chosenRange[0] != null && chosenRange[1] != null
            && Number(chosenRange[1]) > Number(chosenRange[0])
            ? { two_theta_min: Number(chosenRange[0]), two_theta_max: Number(chosenRange[1]) }
            : {};
          return {
            format,
            width_mm: s.widthMm,
            dpi: s.dpi,
            peaks: s.peaks,
            names: s.names,
            bars: s.bars,
            ...bounds,
            ...(custom ? { custom } : {}),
          };
        },
      }}
      hrefOf={style => withFigureParams(figureHref(URL, task_id, style.format, undefined, false, style.widthMm, style), style, figureZoom, style.customRange ?? null)} />
    <ShortcutHelp identification wheelNeedsCtrl open={helpOpen} onClose={() => setHelpOpen(false)} />
    <TaskTitle taskId={task_id} name={data.sample || data.task_label} series={data.series} context={sampleList}>
      <Dropdown trigger={['click']} menu={{ items: downloads, onClick: onDownload }}>
        <Button ref={downloadTrigger} icon={<DownloadOutlined aria-hidden="true" />}>Download <DownOutlined aria-hidden="true" /></Button>
      </Dropdown>
      {/* Back to the Search-match workspace with this pattern: add or drop phases, then save again. */}
      <Tooltip title="Reopen in Search-match to edit phases (saves as new task)">
        <GuardedLink as={Button} to={`/?clone_task=${task_id}&search=1`}>Review matches</GuardedLink>
      </Tooltip>
      {/* Once refined, the refinement is the next step; refining again stays possible but secondary. */}
      {refined.length ? <GuardedLink as={Button} type="primary" to={`/task/?id=${refined[refined.length - 1]}`}>
        {`Open refinement (Task ${refined[refined.length - 1]})`}</GuardedLink> : null}
      <Tooltip title={refined.length ? 'Submit another Rietveld refinement task' : 'Run Rietveld refinement as a new task (wt%, lattice, fit quality)'}>
        <Button type={refined.length ? 'default' : 'primary'} loading={refining} onClick={() => refine()}>{refined.length ? 'Refine again' : 'Refine with Rietveld'}</Button>
      </Tooltip>
      <TaskMoreMenu onDelete={onDelete} taskId={task_id} />
    </TaskTitle>
    <div className="dara-ident-summary">
      <Tag className="dara-ident-mode">Identification</Tag>
      <span className="dara-ident-open">{NOT_VERIFIED}</span>
      <span>{phasesFoundText(phases)}</span>
      {/* Counts what the Peaks tab lists; the review tone stays for peaks the search-match left unexplained. */}
      {status ? <span className={open.length ? 'dara-ident-open' : undefined}>{status}{unassigned ? <>{', '}
        <Button type="link" size="small" onClick={showUnassigned}>{`${unassigned} unassigned`}</Button></> : null}</span> : null}
      {refined.length ? <span className="dara-ident-agreement">
        <PhaseAgreement taskId={task_id} otherKind="Rietveld" deps={refined.join()} fallbackIds={refined} />
      </span> : null}
      {pending.map(item => <span key={item.id}>{`Rietveld refinement ${item.text}: `}<GuardedLink to={`/task/?id=${item.id}`}>{`Task ${item.id}`}</GuardedLink></span>)}
      {stopped ? <span>{'Refinement '}<GuardedLink to={`/task/?id=${stopped.id}`}>{`Task ${stopped.id}`}</GuardedLink>{` ${stopped.text}`}</span> : null}
    </div>
    <section ref={plotSectionRef} aria-label="Pattern and reference sticks" className="dara-inline-fit">
      <RefinementPlot ref={plotRef} task_id={task_id} plot_id={null} title={data.task_label} excludedRanges={excludedRanges}
        identification display={display} onDisplayChange={setDisplay} />
    </section>
    <div className="dara-ident-body">
    <div ref={tabsRef}>
    <Tabs activeKey={tab} onChange={setTab}
      tabBarExtraContent={tab === 'phases' ? (
        <Tooltip title="Copy as TSV (phase, space group, RIR wt%, crystallite size)">
          <Button size="small" icon={<CopyOutlined aria-hidden="true" />} onClick={copyIdentPhaseTable}>Copy phase table</Button>
        </Tooltip>
      ) : null}
      items={[
        { key: 'phases', label: 'Phases', children: <>
          <IdentificationPhaseTable phases={phases} sizes={sizes} rir={rir} onTellApart={refine} busy={refining} />
          {rir.withheld ? <p className="dara-ident-note"><FormulaText text={rirWithheldText(rirMissing)} /></p> : null}
          <RirSemiQuant taskId={task_id} sel="best" identification phaseLabel={identLabel} />
        </> },
        { key: 'peaks', label: 'Peaks', children: <PeakListTab taskId={task_id} sel="best" active={tab === 'peaks'} identification
          unassignedSignal={unassignedSignal}
          phaseLabel={identLabel} onFocusTwoTheta={tt => { plotRef.current?.zoomTo?.(tt - 2, tt + 2); revealElement(plotSectionRef.current); }} /> },
      ]} />
    </div>
    <div className="dara-task-footer-grid">
      <section aria-label="Lab notes" className="dara-panel">
        <h2 style={{ margin: '0 0 10px', fontSize: 'var(--dara-font-14)', fontWeight: 600 }}>Lab notes</h2>
        {review.error ? <Alert type="error" showIcon message={review.error} style={{ marginBottom: 8 }} /> : null}
        <Input.TextArea aria-label="Lab notes" value={review.notes} maxLength={10000}
          showCount={{ formatter: ({ count, maxLength }) => (count >= 9000 ? `${count} / ${maxLength}` : '') }} rows={3}
          disabled={review.loading || !!review.error || review.saving} onChange={event => review.setNotes(event.target.value)}
          placeholder="Sample treatment, phase identification notes, remaining unexplained peaks…" />
        <Space wrap style={{ marginTop: 12 }}>
          <Tooltip title="Included in downloaded reports">
            <Button type="primary" icon={<SaveOutlined aria-hidden="true" />} loading={review.saving} disabled={review.loading || !!review.error || !review.dirty}
              onClick={() => review.saveNotes()}>Save notes</Button>
          </Tooltip>
          {/* As the result page's Lab notes (ReviewPanel): the review tone, readable on white. */}
          {review.dirty ? <Text style={{ color: 'var(--dara-review)' }}>Unsaved changes</Text> : null}
        </Space>
      </section>
      <section aria-label="Run and analysis settings" className="dara-panel">
        <h2 style={{ margin: '0 0 10px', fontSize: 'var(--dara-font-14)', fontWeight: 600 }}>Run &amp; analysis settings</h2>
        <Descriptions className="dara-details-list" column={1} size="small">
          {/* The title names the sample: the measured file stays traceable here. */}
          {data.sample && data.task_label && data.sample !== data.task_label ? <Descriptions.Item label="Pattern file">{data.task_label}</Descriptions.Item> : null}
          <Descriptions.Item label="Radiation">{searchOpts.wavelength || data.instrument_profile_details?.radiation || '—'}</Descriptions.Item>
          <Descriptions.Item label="Instrument">
            {data.instrument_profile_details ? <InstrumentText details={data.instrument_profile_details} /> : (searchOpts.instrument_profile || '—')}
          </Descriptions.Item>
          {(data.elements || []).length ? <Descriptions.Item label="Elements">{data.elements.join(', ')}</Descriptions.Item> : null}
          {/* One span: the item is a flex box, which would drop the spaces around the dot. */}
          <Descriptions.Item label="2θ range"><span>{twoThetaRange}{excludedRanges.length ? <>{', '}
            <Tooltip title="Shaded in the plot; omitted from peak matching">
              <span>{`excluded ${excludedRanges.map(([lo, hi]) => `${lo}–${hi}°`).join(', ')}`}</span>
            </Tooltip></> : null}</span>
          </Descriptions.Item>
          {submitted ? <Descriptions.Item label="Submitted">{runText(submitted, null)}</Descriptions.Item> : null}
        </Descriptions>
      </section>
    </div>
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
  const [loadFailure, setLoadFailure] = React.useState(''); // the task could not be loaded: what to say
  const [attempt, setAttempt] = React.useState(0); // "Try again" after a failed load

  // The loaded result and the task it belongs to: after an in-app move to another task the old result
  // is never rendered with the new id (its parts would ask the server about the new task with the old
  // task's fits and versions).
  const [loaded, setLoaded] = React.useState({ id: null, data: undefined });
  const data = loaded.id === task_id ? loaded.data : undefined;
  const [statusRevision, setStatusRevision] = React.useState('');
  const handleStatusChange = React.useCallback(status => setStatusRevision(status), []);
  const deleteTask = () => {
    const content = 'This permanently removes the stored result.';
    let busy = false;
    // antd keeps the dialog open on a rejected promise but says nothing (and logs it): the dialog
    // runs the request itself, says why it failed and stays open.
    const dialog = Modal.confirm({
      title: `Delete task ${task_id}?`,
      content,
      okText: 'Delete',
      okButtonProps: { danger: true },
      cancelText: 'Cancel',
      autoFocusButton: 'cancel',
      onOk: close => {
        if (busy) return;
        busy = true;
        dialog.update({ okButtonProps: { danger: true, loading: true } });
        fetch(`${URL}/task/${task_id}`, { method: 'DELETE' })
          .then(async response => {
            // Already gone (deleted in another window): the result is not there any more either.
            if (response.ok || response.status === 404) {
              close();
              navigate(resultsHref(sampleList));
              return;
            }
            const body = await response.json().catch(() => ({}));
            throw new Error(typeof body.detail === 'string' ? body.detail : '');
          })
          .catch(failed => {
            busy = false;
            dialog.update({ okButtonProps: { danger: true, loading: false }, content: <>
              <p>{content}</p>
              <Alert type="error" showIcon message={`Could not delete: ${failureText(failed)}`} />
            </> });
          });
      },
    });
  };
  const loadedId = React.useRef(null);
  React.useEffect(() => {
    if (!mounted) return undefined;
    // Another task (sample navigation): the previous one's messages must not stay on screen.
    if (loadedId.current !== task_id) { loadedId.current = task_id; setError(''); setLoadFailure(''); }
    if (!/^\d+$/.test(task_id || '')) { setError(task_id ? `"${task_id}" is not a task number.` : ''); setLoaded({ id: task_id, data: null }); return undefined; }
    let cancelled = false;
    fetch(`${URL}/task/${task_id}`)
      .then(async response => {
        if (response.ok) return response.json();
        const body = await response.json().catch(() => ({}));
        // FastAPI validation errors carry a list; only a string detail is shown.
        const detail = typeof body.detail === 'string' ? body.detail : '';
        // The server's answer about the task itself (gone, or no stored result) is said as such; any
        // other answer, like no answer at all, is a load that failed and can be tried again.
        throw Object.assign(new Error(detail || (response.status === 404 ? `Task ${task_id} not found` : '')),
          { answered: response.status === 404 || /^No search result/i.test(detail) });
      })
      .then(body => { if (!cancelled) { rememberDisplayFormulas(body?.display_formulas); setLoadFailure(''); setLoaded({ id: task_id, data: body }); } })
      .catch(e => {
        if (cancelled) return;
        setError(e.answered ? e.message : '');
        setLoadFailure(e.answered ? '' : failureText(e, 'The AUTRIX server could not send this task. Try again.'));
        setLoaded({ id: task_id, data: null });
      });
    return () => { cancelled = true; };
  }, [mounted, task_id, statusRevision, attempt]);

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
            if (next && next.status === 'COMPLETED') { rememberDisplayFormulas(next.display_formulas); setLoaded({ id: task_id, data: next }); }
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
          {data && !noResult && !['FIZZLED', 'READY', 'RUNNING', 'CANCELLING'].includes(data.status) ? <Button href={`/?clone_task=${task_id}`}>Rerun…</Button> : null}
          {data && !['READY','RUNNING','CANCELLING'].includes(data.status) ? <TaskMoreMenu onDelete={deleteTask} /> : null}
        </TaskTitle> : null}
        {data && data.status !== 'COMPLETED' ? <TaskProgress taskId={task_id} onStatusChange={handleStatusChange} queuePosition={data.queue_position ?? null} /> : null}
        {
          data === null || noResult ? <TaskUnavailable taskId={task_id} reason={noResult ? data.message : error} data={noResult ? data : null} context={sampleList}
            failure={noResult ? '' : loadFailure} onRetry={() => { setLoaded({ id: task_id, data: undefined }); setLoadFailure(''); setAttempt(n => n + 1); }} /> : <></>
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
