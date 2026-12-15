import React, { useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import Layout from '../components/Layout';
import { Alert, AutoComplete, Button, Form, Input, InputNumber, message, Modal, Popover, Radio, Select, Space, Switch, Table, Tag, Tooltip, Typography, Upload } from 'antd';
import { CloseOutlined, FileOutlined, MinusCircleOutlined, PlusOutlined, RightOutlined, StarFilled, TableOutlined, UploadOutlined, WarningOutlined } from '@ant-design/icons';
import { CalibrateProfile, DEFAULT_CONTROLS, InstrumentManager, RefinementControlsEditor } from '../components/PracticalControls';
import { detailMessage, qualityAlertItems, wavelengthMismatch } from '../components/dataQuality.mjs';
import { MpKeyStatus, ReferenceLibraryField, useReferenceLibrary } from '../components/ReferenceLibrary';
import { MAX_SERIES_FILES, seriesPreviewRows } from '../components/seriesTrends.mjs';
import { COMMON_STANDARDS } from '../components/InternalStandardCard';
import { FwhmCurveButton } from '../components/InstrumentFwhmCurve';
import { curveText } from '../components/instrumentCurve.mjs';
import useAdvancedTools from '../components/useAdvancedTools';
import {
  advancedChanges, batchKept, batchName, batchRowView, checkElements, forgetRemembered, hexId, limiter, previewShape, readRecentElements, readRemembered,
  fileChemistryPlan, newestCalibration, rememberElements, runAfterSuccess, submitLeave, unrecognisedTokens, writeRemembered,
} from '../components/submitHelpers.mjs';
import { phaseSetIdFromSearch, phaseSetLabel, withoutPhaseSet } from '../components/knownPhases.mjs';
// explicit .js: on case-insensitive disks webpack would resolve quickRanking.mjs / structureLibrary.mjs first
import QuickRankingWorkspace, { QuickRankingSummary, useQuickRanking } from '../components/QuickRanking.js';
import PeriodicTablePicker from '../components/PeriodicTablePicker.js';
import StructureLibrary from '../components/StructureLibrary.js';
import { setLeaveGuard } from '../components/leaveGuard.mjs';
import { MiddleText } from '../components/ResultColumns';

const URL = process.env.NODE_ENV === 'production' ? '/api' : 'http://localhost:8001/api';
const { confirm } = Modal;
const { Dragger } = Upload;

// Layout: cards with labels above the inputs. From WIDE_LAYOUT px the form splits into a main
// column (sample, chemistry, instrument) and a sticky side column (run card, advanced options);
// below it the cards stack in the order sample, chemistry, instrument, advanced, run.
const PAGE_MAX_WIDTH = 1440;
const SINGLE_COLUMN_MAX_WIDTH = 960;
const WIDE_LAYOUT = 1200;

const Container = styled.div`
  font-size: var(--dara-font-14);
  width: 100%;
  max-width: ${SINGLE_COLUMN_MAX_WIDTH}px;
  margin: 0 auto;
  .dara-submit-layout { display: flex; flex-direction: column; gap: 16px; margin-bottom: 24px; }
  .dara-submit-main, .dara-submit-side { display: contents; }
  .dara-card-sample { order: 1; }
  .dara-card-chemistry { order: 2; }
  .dara-card-instrument { order: 3; }
  .dara-card-advanced { order: 4; }
  .dara-card-run { order: 5; }
  .dara-card {
    min-width: 0;
    background: var(--dara-surface);
    border: 1px solid var(--dara-border);
    border-radius: var(--dara-radius);
    padding: 12px 16px 4px;
  }
  .dara-card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;
  }
  .dara-card-title {
    margin: 0;
    font-size: var(--dara-font-14);
    font-weight: 600;
    color: var(--dara-text);
  }
  .dara-card-extra {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--dara-font-12);
    color: var(--dara-text-secondary);
  }
  .dara-subhead { font-weight: 500; margin-bottom: 8px; }
  .ant-form-item { margin-bottom: 12px; }
  .ant-form-vertical .ant-form-item-label { padding-bottom: 4px; }
  .ant-form-item-extra { font-size: var(--dara-font-12); }
  /* Compact drop zone so the form fits cleanly above the fold at 1366x768. */
  .ant-upload.ant-upload-drag .ant-upload { padding: 12px 16px; }
  .ant-upload.ant-upload-drag p.ant-upload-drag-icon { margin-bottom: 4px; font-size: 20px; line-height: 1; }
  .ant-upload.ant-upload-drag p.ant-upload-text { margin-bottom: 2px; font-size: var(--dara-font-13); }
  .ant-upload.ant-upload-drag p.ant-upload-hint { font-size: var(--dara-font-12); }
  /* Notes inside a card fill the card instead of shrinking to their text. */
  .ant-alert, .dara-note-group, .dara-card .dara-caution-list { width: auto; max-width: none; }
  .dara-card .ant-alert { margin-bottom: 12px; }
  .dara-card .dara-caution-list { margin-bottom: 12px; font-size: var(--dara-font-13); }
  .dara-card .dara-caution-list ul { margin: 0; }
  .dara-note-group > .ant-alert { margin-bottom: 4px; padding: 4px 12px; }
  .dara-field-row {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 200px), 1fr));
    gap: 0 16px;
  }
  .dara-field-row.wide-cells { grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); }
  .dara-field-row > label { display: block; margin-bottom: 12px; }
  .dara-inline { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .dara-inline > .grow { flex: 1 1 240px; min-width: 0; }
  .dara-instrument-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 6px; }
  .dara-instrument-actions .ant-btn { height: 24px; padding: 0 8px; font-size: var(--dara-font-12); }
  .dara-run-summary { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 3px 12px; margin: 0 0 12px; font-size: var(--dara-font-13); }
  .dara-run-summary dt { color: var(--dara-text-secondary); }
  .dara-run-summary dd { margin: 0; overflow-wrap: anywhere; }
  .dara-run-summary .missing { color: var(--dara-text-hint); }
  .dara-run-actions { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 10px; padding-bottom: 8px; }
  .dara-run-actions.single { grid-template-columns: minmax(0, 1fr); }
  /* Two actions side by side at 1366 px: the labels fit without clipping. */
  .dara-run-actions .ant-btn-lg { padding-left: 8px; padding-right: 8px; }
  .dara-run-action-note { margin: 4px 0 0; color: var(--dara-text-hint); font-size: var(--dara-font-12); }
  .dara-run-footer {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 6px 0 8px; border-top: 1px solid var(--dara-border);
    font-size: var(--dara-font-12); color: var(--dara-text-secondary);
  }
  .dara-run-summary .invalid { color: var(--dara-fail); }
  .dara-batch-ok { color: var(--dara-text); }
  .dara-batch-fail { color: var(--dara-fail); }
  .dara-batch-wait { color: var(--dara-text-secondary); }
  /* antd's warning text (#faad14) is too light on white: the review tone carries it. */
  .ant-form-item-explain-warning { color: var(--dara-review); }
  .dara-run-submitted { margin: 0; padding: 0 0 10px; list-style: none; font-size: var(--dara-font-13); color: var(--dara-text-secondary); }
  .dara-run-submitted li + li { margin-top: 2px; }
  .dara-file-row {
    display: flex; align-items: center; gap: 8px; min-height: 36px; padding: 4px 8px 4px 12px;
    background: var(--dara-surface-sunken); border: 1px solid var(--dara-border); border-radius: var(--dara-radius);
  }
  .dara-file-row .name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dara-file-row .meta { color: var(--dara-text-secondary); font-size: var(--dara-font-12); white-space: nowrap; }
  .dara-pattern-preview { display: block; width: 100%; height: 80px; margin-top: 8px; border: 1px solid var(--dara-border); border-radius: var(--dara-radius); background: var(--dara-surface); }
  .dara-pattern-preview path { fill: none; stroke: var(--dara-text-secondary); stroke-width: 1; vector-effect: non-scaling-stroke; }
  .dara-pattern-preview rect { fill: var(--dara-surface-sunken); }
  .dara-pattern-preview-axis { position: relative; display: flex; justify-content: space-between; color: var(--dara-text-secondary); font-size: var(--dara-font-12); font-variant-numeric: tabular-nums; }
  .dara-pattern-preview-axis .tick { position: absolute; top: 0; transform: translateX(-50%); }
  .dara-pattern-preview-axis .tick::before { content: ''; position: absolute; left: 50%; top: -5px; height: 4px; border-left: 1px solid var(--dara-border-strong); }
  .dara-recent { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-top: 4px; }
  .dara-recent .ant-tag { margin: 0; line-height: 18px; font-size: var(--dara-font-12); }
  .dara-recent .ant-btn-link { height: auto; padding: 0 4px; }
  .dara-must-tags { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-top: 4px; }
  .dara-must-tags .ant-tag { margin: 0; line-height: 18px; font-size: var(--dara-font-12); }
  .dara-must-label { color: var(--dara-text-secondary); font-size: var(--dara-font-12); }
  .dara-qr-summary {
    display: flex; align-items: flex-start; justify-content: space-between; gap: 12px;
    margin: 0 0 12px; padding: 8px 12px;
    background: var(--dara-surface-sunken); border: 1px solid var(--dara-border); border-radius: var(--dara-radius);
  }
  .dara-qr-summary-meta { color: var(--dara-text-secondary); font-size: var(--dara-font-12); }
  .dara-advanced-toggle {
    display: flex; align-items: center; gap: 8px; width: 100%;
    margin: 0; padding: 0 0 8px; border: 0; background: none; cursor: pointer; text-align: left;
  }
  .dara-advanced-toggle .anticon { transition: transform 0.2s; color: var(--dara-text-hint); font-size: var(--dara-font-12); }
  .dara-advanced-toggle[aria-expanded='true'] .anticon { transform: rotate(90deg); }
  .dara-advanced-toggle .dara-card-title { margin: 0; }
  .dara-advanced-toggle .note { margin-left: auto; color: var(--dara-text-hint); font-size: var(--dara-font-12); }
  .dara-mode-radio { display: flex; }
  .dara-mode-radio .ant-radio-button-wrapper { flex: 1 1 auto; text-align: center; }
  .dara-advanced-body[hidden] { display: none; }
  @media (min-width: ${WIDE_LAYOUT}px) {
    max-width: ${PAGE_MAX_WIDTH}px;
    .dara-submit-layout {
      display: grid;
      grid-template-columns: minmax(0, 3fr) minmax(380px, 2fr);
      gap: 24px;
      align-items: start;
    }
    .dara-submit-main, .dara-submit-side { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
    /* The run card stays in view while the main column scrolls; a side column taller than the
       window scrolls with the page (no nested scroll area). */
    .dara-submit-side { position: sticky; top: 16px; }
    .dara-card-run { order: 0; }
  }
`;

// Modes carry the name of their method, the words an XRD analyst already uses.
const MODE_LABELS = {
  search_match: 'Search-match', elemental: 'Rietveld phase search', known_mixture: 'Known-phase refinement', reaction: 'Reaction check',
};
const DEFAULT_MODE = 'search_match';
// One name per field; the formula list changes its name with the mode.
const FORMULA_LABELS = { search_match: 'Expected formulas', elemental: 'Expected formulas', known_mixture: 'Phases to refine', reaction: 'Precursors' };
// Modes that search the element system (elements, or formulas to derive them from).
const SEARCH_MODES = ['search_match', 'elemental'];
const PATTERN_ACCEPT = '.xy,.xye,.xrdml,.raw,.rasx,.txt,.scn,.ras,.brml,.csv,.dat,.asc';

function Card({ name, title, extra, children }) {
  return <section className={`dara-card dara-card-${name}`} aria-label={title}>
    <div className="dara-card-head">
      <h2 className="dara-card-title">{title}</h2>
      {extra ? <div className="dara-card-extra">{extra}</div> : null}
    </div>
    {children}
  </section>;
}

/** Series upload control: compact single-row bar once files are loaded; drop zone when empty. */
function SeriesPatternInput({ fileList = [], onChange, grouped }) {
  if (fileList.length > 0) {
    return (
      <div className="dara-file-row">
        <FileOutlined aria-hidden="true" />
        <span className="name">
          {`${fileList.length} ${fileList.length === 1 ? 'file' : 'files'}${grouped ? ' (series)' : ''}`}
        </span>
        <Upload multiple maxCount={MAX_SERIES_FILES} fileList={fileList} showUploadList={false}
          beforeUpload={() => false} onChange={onChange} accept={PATTERN_ACCEPT}>
          <Button size="small" icon={<PlusOutlined />} disabled={fileList.length >= MAX_SERIES_FILES}>
            Add more files…
          </Button>
        </Upload>
      </div>
    );
  }
  return (
    <Dragger multiple maxCount={MAX_SERIES_FILES} fileList={fileList} beforeUpload={() => false}
      onChange={onChange} showUploadList={false} accept={PATTERN_ACCEPT}>
      <p className="ant-upload-drag-icon"><UploadOutlined /></p>
      <p className="ant-upload-text">{grouped ? 'Drop or select series patterns' : 'Add XRD patterns'}</p>
      <p className="ant-upload-hint">2–{MAX_SERIES_FILES} files (same format and acquisition settings)</p>
    </Dragger>
  );
}

/** Controlled Elements text input paired with the inline Periodic table Popover button. */
function ElementsField({ id, value, onChange, onBlur, picker }) {
  return (
    <div className="dara-inline">
      <Input
        id={id}
        className="grow"
        placeholder="In, La, Ti, O"
        autoComplete="off"
        value={value}
        onChange={onChange}
        onBlur={onBlur}
      />
      {picker}
    </div>
  );
}

const INSTRUMENT_NAMES = [
  'synchrotron',
  'Aeris-fds-Pixcel1d-Medipix3',
  'LBL-d8-LynxEyeXE',
  'd8-solxe-fds-0600',
  'siemens-d5000-fds1mm',
  'RMS-D8-ADS-15-LynxEyeXE',
  'Rigaku-Miniflex-600-DTEXultra2-fds',
  'Rigaku-SmartLab-CBO-BB-FDS05deg',
  'PW3040-FDS-ADS-Xcelerator',
  'xpert-pixcel-0500',
];

const WAVELENGTHS = [
  ['Cu', 1.540598], ['Co', 1.789010], ['Cr', 2.289760], ['Fe', 1.936042], ['Mo', 0.709300],
];

const commaList = value => JSON.stringify(
  (value || '').split(',').map(item => item.trim()).filter(Boolean)
);
const uploadFile = value => value?.originFileObj || value;
const withName = (list, name) => (list.includes(name) ? list : [...list, name]); // a recalibrated profile is listed once
// "Fe2O3 contains Fe: ..." for the first formula with an element outside the entered ones (none entered: null).
const formulaOutside = (elements, formulas) => {
  const symbols = checkElements(elements).symbols;
  if (!symbols.length) return null;
  const found = (formulas || '').split(',').map(item => item.trim()).filter(Boolean)
    .map(formula => [formula, (formula.match(/[A-Z][a-z]?/g) || []).filter(symbol => !symbols.includes(symbol))])
    .find(([, extra]) => extra.length);
  return found ? `${found[0]} contains ${found[1].join(', ')}: add it to the elements or remove the formula.` : null;
};
const splitList = value => (value || '').split(',').map(item => item.trim()).filter(Boolean);
const elementList = value => JSON.stringify(checkElements(value).symbols);
const fileKey = file => (file ? `${file.uid}:${file.name}` : null);
// An excluded-interval row left empty is ignored (by the search-match and the Rietveld run alike).
const completeRanges = ranges => (ranges || []).filter(item => item?.[0] != null && item?.[1] != null);
// The same file (name, size, date) chosen twice is listed once.
const sameFile = item => `${item.name}|${uploadFile(item)?.size}|${uploadFile(item)?.lastModified}`;
const uniqueFiles = list => (list || []).filter((item, index, all) => all.findIndex(other => sameFile(other) === sameFile(item)) === index);

// 'm min' below one hour, 'h:mm h' from one hour on.
const formatDuration = seconds => {
  if (!Number.isFinite(seconds)) return '';
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min`;
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')} h`;
};
const ESTIMATE_ALERT_TYPE = { ok: 'info', long: 'warning', very_long: 'error', unknown: 'info' };

// Shown only when it changes the decision: a long run, a reached MP limit or formulas without a structure.
function EstimateAlert({ estimate, loading, prefilter }) {
  if (!estimate) return null;
  const { candidates = {}, runtime_s: runtime, suggestions = [], level } = estimate;
  if (!['long', 'very_long'].includes(level) && !candidates.mp_capped && !candidates.no_cod_formulas?.length) return null;
  let message = null;
  if (candidates.expected_after_dedup != null) {
    const parts = [];
    if (candidates.cod != null) parts.push(`${candidates.cod} COD`);
    if (candidates.mp != null) parts.push(`${candidates.mp} MP`);
    // The per-database split is bookkeeping; a reached MP limit is kept (raising it changes the search).
    message = `~${prefilter && candidates.prefilter_expected_after != null ? candidates.prefilter_expected_after : candidates.expected_after_dedup} candidate structures`
      + (candidates.mp_capped ? ' (MP limit reached)' : '');
  } else {
    message = candidates.note || 'Candidate estimate unavailable';
  }
  return (
    <Alert
      style={{ marginBottom: 16, opacity: loading ? 0.6 : 1 }}
      showIcon
      type={ESTIMATE_ALERT_TYPE[level] || 'info'}
      message={message}
      description={(
        <div>
          {candidates.expected_after_dedup != null && candidates.note ? <div>{candidates.note}</div> : null}
          {candidates.no_cod_formulas?.length ? <div>{`${candidates.no_cod_formulas.join(', ')}: not in COD (${
            candidates.no_cod_source === 'mp' ? 'using Materials Project' : 'add CIF or MP API key'}).`}</div> : null}
          {runtime ? (
            <div>{`Est. runtime: ${formatDuration(runtime.expected)} (${formatDuration(runtime.low)}–${formatDuration(runtime.high)})`}</div>
          ) : null}
          {suggestions.length ? <ul style={{ margin: '4px 0 0', paddingLeft: 20 }}>{suggestions.map(item => <li key={item}>{item}</li>)}</ul> : null}
        </div>
      )}
    />
  );
}

/** The scan of the chosen file, as HighScore, Jade and Match! show it on opening; ranges left out are shaded. */
function PatternPreview({ points, start, end, excluded }) {
  const shape = previewShape(points, { width: 600, height: 80, start, end, excluded });
  if (!shape) return null;
  return <div>
    <svg className="dara-pattern-preview" viewBox="0 0 600 80" preserveAspectRatio="none" role="img"
      aria-label={`Measured pattern from ${shape.lo.toFixed(1)} to ${shape.hi.toFixed(1)} degrees 2θ`}>
      {shape.shades.map(item => <rect key={item.x} x={item.x} y={0} width={item.width} height={80} />)}
      <path d={shape.d} />
    </svg>
    <div className="dara-pattern-preview-axis" aria-hidden="true">
      <span>{`2θ ${shape.lo.toFixed(1)}°`}</span>
      {shape.ticks.map(tick => <span key={tick.value} className="tick" style={{ left: `${(tick.at * 100).toFixed(2)}%` }}>{`${tick.value}°`}</span>)}
      <span>{`${shape.hi.toFixed(1)}°`}</span>
    </div>
  </div>;
}

function Submission() {
  const [form] = Form.useForm();
  const [analysisMode, setAnalysisMode] = useState(DEFAULT_MODE);
  const [synchrotron, setSynchrotron] = useState(false);
  const [previousInstrument, setPreviousInstrument] = useState('Aeris-fds-Pixcel1d-Medipix3');
  const [instrumentNames, setInstrumentNames] = useState(INSTRUMENT_NAMES);
  const [instrumentDetails, setInstrumentDetails] = useState({});
  const [calibratable, setCalibratable] = useState([]);
  const [fwhmCurves, setFwhmCurves] = useState({}); // {profile: summary} of the stored instrument FWHM curves
  const [advanced] = useAdvancedTools(); // the FWHM curve is an advanced analysis tool
  const [refinementControls, setRefinementControls] = useState(DEFAULT_CONTROLS);
  const selectedInstrument = Form.useWatch('instrument_profile', form);
  const [patternInspection, setPatternInspection] = useState(null);
  const [inspectingPattern, setInspectingPattern] = useState(false);
  const inspectionSequence = useRef(0);
  const autoElements = useRef(null);
  const autoFormulas = useRef(null); // formulas filled from the file name, cleared with the file
  const [msg, setMsg] = useState(null);
  const [spinning, setSpinning] = useState(false);
  const submitting = useRef(false); // a second click while the first submission is on its way does nothing
  const leaving = useRef(false); // set before the page opens a task, so the leave warning stays quiet
  const leave = url => { leaving.current = true; window.location.href = url; };
  const [submittedTasks, setSubmittedTasks] = useState([]); // [{id, name}] of this page, newest first
  const [recentElements, setRecentElements] = useState([]);
  const [mustElements, setMustElements] = useState([]); // required elements (must be present in candidate phases)
  const mustElementsRef = useRef(mustElements);
  mustElementsRef.current = mustElements;
  const [periodicOpen, setPeriodicOpen] = useState(false);
  const [sequentialSeries, setSequentialSeries] = useState(false);
  const [cloneSource, setCloneSource] = useState(null);
  const [phaseSet, setPhaseSet] = useState(null); // {id, phases: [{formula, spacegroup}] | null, error?}
  const [usingRemembered, setUsingRemembered] = useState(false);
  const browserStorage = () => (typeof window === 'undefined' ? null : window.localStorage);
  // Settings from the last submission in this browser (user, modes, databases, limits, instrument).
  const applyRemembered = saved => {
    if (!saved) return false;
    form.setFieldsValue(saved.fields);
    setAnalysisMode(saved.fields.analysis_mode ?? DEFAULT_MODE);
    setSynchrotron(Boolean(saved.fields.synchrotron));
    if (saved.controls) setRefinementControls(saved.controls);
    setUsingRemembered(true);
    return true;
  };
  // The remembered settings go; the loaded pattern (or files) and the sample name stay, and the
  // file's suggestions (instrument, radiation, elements) are applied again on the defaults.
  const resetToDefaults = () => confirm({
    title: 'Reset to defaults?',
    content: 'Clears saved defaults. Loaded pattern is kept.',
    okText: 'Reset', cancelText: 'Cancel',
    onOk() {
      const kept = form.getFieldsValue(['pattern_file', 'series_files', 'series_name', 'sample']);
      forgetRemembered(browserStorage());
      form.resetFields();
      form.setFieldsValue(kept);
      setAnalysisMode(DEFAULT_MODE);
      setSynchrotron(false);
      setRefinementControls(DEFAULT_CONTROLS);
      setUsingRemembered(false);
      mustElementsRef.current = [];
      setMustElements([]);
      setSequentialSeries(false);
      autoElements.current = null;
      autoFormulas.current = null;
      firstSeriesFile.current = null;
      if (seriesMode) onSeriesFilesChange({ fileList: kept.series_files || [] });
      else inspectFile(kept.pattern_file ? uploadFile(kept.pattern_file) : null);
    },
  });
  const [loadingClone, setLoadingClone] = useState(false);
  // A stored search-match to reopen once the clone's settings are in the form: /?clone_task=ID&search=1,
  // or any identification task ({selected, background, theoretical}).
  const [reopenSearch, setReopenSearch] = useState(null);
  const [seriesMode, setSeriesMode] = useState(false); // several files: the per-file list replaces the pattern field
  const [grouped, setGrouped] = useState(false); // the Series switch: several files grouped as one series
  // "Identify all": {seriesId, running, rows: {file key: {state, taskId, phases, error}}}
  const [batch, setBatch] = useState(null);
  const [perFileSwitch, setPerFileChemistry] = useState(false); // each file's elements from its name
  const [verifyKeys, setVerifyKeys] = useState([]); // identified files ticked for "Verify selected with Rietveld"
  const [verifying, setVerifying] = useState(false);
  const batchRun = useRef(0); // a new batch, a switch of the file mode or leaving the page stops the running one
  const mounted = useRef(true); // false once the page is left; a submission on its way still reports
  useEffect(() => () => { batchRun.current += 1; mounted.current = false; }, []);
  const updateBatchRow = (key, entry) => setBatch(previous => (previous
    ? { ...previous, rows: { ...previous.rows, [key]: { ...previous.rows[key], ...entry } } } : previous));
  // "Submit a series" from the Series page opens the form in series mode.
  useEffect(() => { if (new URLSearchParams(window.location.search).get('series')) { setSeriesMode(true); setGrouped(true); } }, []);
  const [seriesPreview, setSeriesPreview] = useState(null);
  const seriesFiles = Form.useWatch('series_files', form);
  const firstSeriesFile = useRef(null);
  const [seriesInspections, setSeriesInspections] = useState({}); // file key -> inspection | {error}
  const inspections = useRef({}); // file key -> promise of its inspection (each file once)
  const inspectQueue = useRef(limiter(3));
  const library = useReferenceLibrary();
  const [estimate, setEstimate] = useState(null);
  const [estimating, setEstimating] = useState(false);
  const referenceIds = useRef([]); // structures picked in the quick ranking, sent once by onSubmit
  const watchedMode = Form.useWatch('analysis_mode', form);
  const watchedElements = Form.useWatch('elements', form);
  const watchedPrecursors = Form.useWatch('precursor_formulas', form);
  const watchedUseCod = Form.useWatch('use_cod', form);
  const watchedUseMp = Form.useWatch('use_mp', form);
  const watchedEHull = Form.useWatch('mp_e_hull_cutoff', form);
  const watchedMaxMp = Form.useWatch('max_mp_structures', form);
  const watchedPrefilter = Form.useWatch('candidate_prefilter', form);
  const watchedMaxMinutes = Form.useWatch('max_analysis_minutes', form);
  const watchedWavelengthLab = Form.useWatch('wavelength_lab', form);
  // The synchrotron wavelength is entered in Å (as everywhere in the app); the server takes nm.
  const watchedWavelengthSync = Form.useWatch('wavelength_sync_a', form);
  const syncNm = value => (value === undefined || value === null || value === '' ? '' : String(Number((Number(value) / 10).toPrecision(10))));
  const watchedThetaMax = Form.useWatch('two_theta_max', form);
  const watchedPattern = Form.useWatch('pattern_file', form);
  const watchedLibraryCifs = Form.useWatch('library_cif_ids', form);
  const watchedAdditional = Form.useWatch('additional_phases', form);
  const watchedReuseCifs = Form.useWatch('reuse_additional_cifs', form);
  const watchedThetaMin = Form.useWatch('two_theta_min', form);
  const watchedScreening = Form.useWatch('screening_timeout_s', form);
  const watchedExcluded = Form.useWatch('excluded_ranges', form);
  const elementCheck = checkElements(watchedElements);
  useEffect(() => { setRecentElements(readRecentElements(browserStorage())); }, []);

  // Advanced options are collapsed unless one of them differs from its default (remembered
  // settings, a cloned task, or a validation error there); the card never closes by itself.
  // Options a search-match does not use (hidden in that mode) are not counted as changed there.
  const rietveldOnly = value => (analysisMode === 'search_match' ? undefined : value);
  const changedAdvanced = advancedChanges({
    use_cod: watchedUseCod, use_mp: watchedUseMp, mp_e_hull_cutoff: watchedEHull, max_mp_structures: watchedMaxMp,
    candidate_prefilter: rietveldOnly(watchedPrefilter), screening_timeout_s: rietveldOnly(watchedScreening),
    max_analysis_minutes: rietveldOnly(watchedMaxMinutes), library_cif_ids: watchedLibraryCifs, additional_phases: rietveldOnly(watchedAdditional),
    reuse_additional_cifs: rietveldOnly(watchedReuseCifs),
  }, rietveldOnly(refinementControls), DEFAULT_CONTROLS);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [standardOpen, setStandardOpen] = useState(false);
  const hasAdvancedChanges = changedAdvanced.length > 0;
  useEffect(() => { if (hasAdvancedChanges) setAdvancedOpen(true); }, [hasAdvancedChanges]);

  useEffect(() => {
    fetch(`${URL}/instrument-profiles`)
      .then(response => response.ok ? response.json() : Promise.reject(new Error('Profile list unavailable')))
      .then(data => {
        if (Array.isArray(data.profiles) && data.profiles.length) setInstrumentNames(data.profiles);
        setInstrumentDetails(data.details || {});
        // A remembered (or suggested) profile moves to its newest calibration; a cloned task keeps its own.
        const current = form.getFieldValue('instrument_profile');
        const newest = newestCalibration(current, data.details || {});
        if (newest !== current && !new URLSearchParams(window.location.search).get('clone_task')) {
          form.setFieldsValue({ instrument_profile: newest });
        }
        setCalibratable(data.calibratable || []);
        setFwhmCurves(data.fwhm_curves || {});
      })
      .catch(() => {});
  }, []);

  // Candidate/run-time estimate: debounced, and the previous request is aborted.
  const inspectedThetaMax = patternInspection?.two_theta_max;
  const inspectedPoints = patternInspection?.data_points;
  useEffect(() => {
    const mode = watchedMode || DEFAULT_MODE;
    const { symbols: elementSymbols, error: elementError } = checkElements(watchedElements);
    const precursorList = splitList(watchedPrecursors);
    // The candidate and run-time estimate is the Rietveld run's; a search-match takes seconds.
    if (mode === 'search_match' || elementError || (mode === 'elemental' && !elementSymbols.length && !precursorList.length) || (mode !== 'elemental' && !precursorList.length)) {
      setEstimate(null);
      setEstimating(false);
      return undefined;
    }
    const controller = new AbortController();
    setEstimating(true); // the shown estimate is faded at once: it is for the previous inputs
    const timer = setTimeout(() => {
      const thetaMax = Number.isFinite(watchedThetaMax) ? watchedThetaMax : inspectedThetaMax;
      fetch(`${URL}/submission/estimate`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({
          analysis_mode: mode,
          elements: elementSymbols,
          precursor_formulas: precursorList,
          use_cod: watchedUseCod !== false,
          use_mp: watchedUseMp !== false,
          mp_e_hull_cutoff: watchedEHull ?? 0.05,
          max_mp_structures: watchedMaxMp ?? 100,
          candidate_prefilter: watchedPrefilter !== false,
          wavelength: synchrotron ? (syncNm(watchedWavelengthSync) || 'Cu') : (watchedWavelengthLab || 'Cu'),
          two_theta_max: Number.isFinite(thetaMax) ? thetaMax : null,
          data_points: Number.isFinite(inspectedPoints) ? inspectedPoints : null,
          max_analysis_minutes: watchedMaxMinutes ?? null,
        }),
      })
        .then(response => response.ok ? response.json() : Promise.reject(new Error('Estimate unavailable')))
        .then(data => { setEstimate(data); setEstimating(false); })
        .catch(error => { if (error.name !== 'AbortError') { setEstimate(null); setEstimating(false); } });
    }, 600);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [watchedMode, watchedElements, watchedPrecursors, watchedUseCod, watchedUseMp, watchedEHull, watchedMaxMp,
    watchedPrefilter, watchedMaxMinutes, watchedWavelengthLab, watchedWavelengthSync, watchedThetaMax,
    synchrotron, inspectedThetaMax, inspectedPoints]);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('clone_task')) return;
    applyRemembered(readRemembered(browserStorage()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // "Use these phases for other files" opens /?phase_set=<task id>: Known-phase refinement with the
  // exact structures of that task's adopted result. (After the remembered-settings effect, so the
  // locked mode wins.)
  useEffect(() => {
    const id = phaseSetIdFromSearch(window.location.search);
    if (id === null) return undefined;
    let active = true;
    setPhaseSet({ id, phases: null });
    form.setFieldsValue({ analysis_mode: 'known_mixture' });
    setAnalysisMode('known_mixture');
    fetch(`${URL}/task/${id}/phase-set`)
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.detail || 'Failed to load task phases.');
        return data;
      })
      .then(data => { if (active) setPhaseSet({ id, phases: data.phases }); })
      .catch(error => { if (active) setPhaseSet({ id, phases: null, error: String(error.message || error) }); });
    return () => { active = false; };
  }, [form]);
  const clearPhaseSet = () => {
    setPhaseSet(null);
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${withoutPhaseSet(window.location.search)}${window.location.hash}`);
  };

  useEffect(() => {
    const sourceId = new URLSearchParams(window.location.search).get('clone_task');
    if (!sourceId || !/^\d+$/.test(sourceId)) return;
    let active = true;
    setLoadingClone(true);
    fetch(`${URL}/task/${sourceId}/rerun-settings`)
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.detail || 'Failed to load saved settings.');
        return data;
      })
      .then(data => {
        if (!active) return;
        const settings = data.settings;
        // A rerun of a task that reused a phase set refines the same stored structures, not the formulas.
        // (Not when it is opened for its search-match: that ranks the database again.)
        if (data.phase_set?.length && new URLSearchParams(window.location.search).get('search') !== '1') setPhaseSet({ id: settings.phase_set_from ?? data.source_task_id, phases: data.phase_set, stored: true });
        const isSync = typeof settings.wavelength === 'number';
        form.setFieldsValue({
          ...settings,
          elements: (settings.elements || []).join(', '),
          precursor_formulas: (settings.precursor_formulas || []).join(', '),
          synchrotron: isSync,
          wavelength_sync_a: isSync ? String(Number((Number(settings.wavelength) * 10).toPrecision(8))) : undefined,
          wavelength_lab: isSync ? 'Cu' : settings.wavelength,
          excluded_ranges: settings.excluded_ranges || [],
          reuse_additional_cifs: true,
          candidate_prefilter: settings.candidate_prefilter === true,
          screening_timeout_s: settings.screening_timeout_s ?? null,
          max_analysis_minutes: settings.max_analysis_minutes ?? null,
          standard_formula: settings.internal_standard?.formula,
          standard_wt: settings.internal_standard?.wt_percent,
        });
        if (settings.internal_standard) setStandardOpen(true);
        // An identification is a Search-match result: it reopens in the Search-match mode, as does any
        // task opened for its search-match (search=1); a Saved identification then is remembered as one.
        const identification = settings.analysis_mode === 'identification';
        const searchAgain = identification || new URLSearchParams(window.location.search).get('search') === '1';
        const mode = searchAgain ? 'search_match' : settings.analysis_mode;
        if (searchAgain) form.setFieldsValue({ analysis_mode: mode });
        setAnalysisMode(mode);
        if (searchAgain) {
          setReopenSearch({ selected: settings.reference_ids || [], background: settings.background || null, theoretical: settings.include_theoretical });
        }
        setSynchrotron(isSync);
        setPreviousInstrument(settings.instrument_profile);
        const clonedMust = Array.isArray(settings.must_elements) ? settings.must_elements : [];
        mustElementsRef.current = clonedMust;
        setMustElements(clonedMust);
        setCloneSource(data);
      })
      .catch(error => { if (active) setMsg(String(error.message || error)); })
      .finally(() => { if (active) setLoadingClone(false); });
    return () => { active = false; };
  }, [form]);

  useEffect(() => {
    const names = (seriesFiles || []).map(item => item.name);
    if (!seriesMode || !grouped || names.length < 2) {
      setSeriesPreview(null);
      return undefined;
    }
    const controller = new AbortController();
    fetch(`${URL}/series/preview`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filenames: names }), signal: controller.signal,
    })
      .then(response => response.ok ? response.json() : Promise.reject(new Error('Preview unavailable')))
      .then(setSeriesPreview)
      .catch(error => { if (error.name !== 'AbortError') setSeriesPreview({ error: String(error.message || error) }); });
    return () => controller.abort();
  }, [seriesMode, grouped, seriesFiles]);

  // Every series file is inspected once (at most three at a time) for the per-file table.
  const seriesInspection = item => {
    const key = fileKey(item);
    if (!inspections.current[key]) {
      inspections.current[key] = inspectQueue.current(() => fetchInspection(uploadFile(item)));
      inspections.current[key]
        .then(data => setSeriesInspections(previous => ({ ...previous, [key]: data })),
          error => setSeriesInspections(previous => ({ ...previous, [key]: { error: String(error.message || error) } })));
    }
    return inspections.current[key];
  };
  useEffect(() => { if (seriesMode) (seriesFiles || []).forEach(seriesInspection); }, [seriesMode, seriesFiles]); // eslint-disable-line react-hooks/exhaustive-deps

  const removeSeriesFile = key => {
    const list = (form.getFieldValue('series_files') || []).filter(item => fileKey(item) !== key);
    form.setFieldsValue({ series_files: list });
    onSeriesFilesChange({ fileList: list });
  };
  const onSeriesFilesChange = (info, isGrouped = grouped) => {
    // Outside a series, one file left goes back to the single pattern field (none: the empty field).
    if (!isGrouped && (info?.fileList?.length || 0) < 2) { switchSeriesMode(false, info?.fileList?.[0]); return; }
    setBatch(previous => (previous?.running ? previous : null)); // results of other files go
    if (info?.fileList?.length && !(form.getFieldValue('series_name') || '').trim()) {
      form.setFieldValue('series_name', batchName(info.fileList.map(item => item.name)));
    }
    // The first file's inspection sets the instrument and wavelength (not the elements: each file has
    // its own); re-apply when another file becomes first.
    const first = info?.fileList?.[0];
    const key = fileKey(first);
    if (key === firstSeriesFile.current) return;
    firstSeriesFile.current = key;
    inspectFile(first ? uploadFile(first) : null, first ? seriesInspection(first) : null, false);
  };

  // `checked`: the file list (a series) or the single pattern field, holding `keep` if given.
  const switchSeriesMode = (checked, keep = null) => {
    batchRun.current += 1; // a running "Identify all" stops sending
    setSeriesMode(checked);
    setGrouped(checked);
    if (!checked) setSequentialSeries(false);
    setBatch(null);
    firstSeriesFile.current = null;
    form.setFieldsValue({ pattern_file: keep || undefined, series_files: [] });
    setSeriesPreview(null);
    inspectFile(keep ? uploadFile(keep) : null);
  };
  // The Series switch. Several files stay when it is turned off; turning it on carries an already-loaded pattern.
  const toggleSeriesMode = checked => {
    if (seriesMode) {
      const files = form.getFieldValue('series_files') || [];
      if (checked || files.length >= 2) setGrouped(checked);
      else switchSeriesMode(false, files[0]);
      return;
    }
    const existing = form.getFieldValue('pattern_file');
    if (!existing) { switchSeriesMode(true); return; }
    const raw = uploadFile(existing);
    const carried = existing.originFileObj ? existing : {
      uid: existing.uid || `carry-${Date.now()}`, name: existing.name || raw?.name,
      size: raw?.size, type: raw?.type, lastModified: raw?.lastModified, originFileObj: raw,
    };
    batchRun.current += 1;
    setSeriesMode(true);
    setGrouped(true);
    setBatch(null);
    firstSeriesFile.current = null;
    setSeriesPreview(null);
    form.setFieldsValue({ pattern_file: undefined, series_files: [carried] });
    onSeriesFilesChange({ fileList: [carried] }, true);
  };
  // Several files dropped on (or selected in) the pattern field: they all go to the per-file list.
  const takeSeveral = dropped => {
    if (dropped.length > MAX_SERIES_FILES) message.warning(`Limit ${MAX_SERIES_FILES} files; kept first ${MAX_SERIES_FILES}.`);
    const files = dropped.slice(0, MAX_SERIES_FILES);
    batchRun.current += 1;
    const list = files.map(file => ({ uid: file.uid, name: file.name, size: file.size, type: file.type, lastModified: file.lastModified, originFileObj: file }));
    setSeriesMode(true);
    setBatch(null);
    firstSeriesFile.current = null;
    form.setFieldsValue({ pattern_file: undefined, series_files: list, series_name: batchName(list.map(item => item.name)) });
    setSeriesPreview(null);
    onSeriesFilesChange({ fileList: list });
  };

  const inspectPattern = info => {
    const fileValue = info?.fileList?.length ? info.file : null;
    const hadPattern = Boolean(watchedPattern);
    const differentFile = fileKey(fileValue) !== fileKey(watchedPattern);
    form.setFieldValue('pattern_file', fileValue);
    if (hadPattern && differentFile) {
      form.setFieldValue('precursor_formulas', '');
      autoFormulas.current = null;
    }
    return inspectFile(uploadFile(fileValue));
  };
  const removePattern = () => {
    form.setFieldValue('pattern_file', null);
    form.setFieldValue('precursor_formulas', '');
    autoFormulas.current = null;
    inspectFile(null);
  };

  const fetchInspection = async file => {
    const body = new FormData();
    body.append('pattern_file', file);
    const response = await fetch(`${URL}/pattern/inspect`, { method: 'POST', body });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || 'Pattern inspection failed.');
    return data;
  };

  /**
   * Inspects `file` (or awaits `pending`, its inspection already on its way) and applies the suggestions;
   * `chemistry` false leaves the elements and formulas alone (the first of several files speaks only for itself).
   */
  const inspectFile = async (file, pending = null, chemistry = true) => {
    const sequence = ++inspectionSequence.current;
    if (autoElements.current !== null && form.getFieldValue('elements') === autoElements.current) {
      form.setFieldValue('elements', '');
    }
    if (autoFormulas.current !== null && form.getFieldValue('precursor_formulas') === autoFormulas.current) {
      form.setFieldValue('precursor_formulas', '');
    }
    autoElements.current = null;
    autoFormulas.current = null;
    setPatternInspection(null);
    if (!file) {
      setInspectingPattern(false);
      return;
    }

    setInspectingPattern(true);
    try {
      const data = await (pending || fetchInspection(file));
      if (sequence !== inspectionSequence.current) return;

      const suggestion = data.profile_suggestion;
      const updates = {};
      const inferredElements = data.filename_chemistry?.elements || [];
      const applyElements = chemistry && inferredElements.length > 0 && !(form.getFieldValue('elements') || '').trim();
      if (applyElements) {
        updates.elements = inferredElements.join(', ');
        autoElements.current = updates.elements;
      }
      // The file name's formulas fill the expected formulas or precursors when the list is empty;
      // typed entries are never replaced. In Known-phase refinement they are only offered: a file
      // name often names the precursors of a reaction product, not the phases in it.
      const inferredFormulas = data.filename_chemistry?.formulas || [];
      const applyFormulas = chemistry && inferredFormulas.length > 0 && form.getFieldValue('analysis_mode') !== 'known_mixture'
        && !(form.getFieldValue('precursor_formulas') || '').trim();
      if (applyFormulas) {
        updates.precursor_formulas = inferredFormulas.join(', ');
        autoFormulas.current = updates.precursor_formulas;
      }
      if (suggestion?.profile) {
        updates.instrument_profile = newestCalibration(suggestion.profile, instrumentDetails);
        setPreviousInstrument(updates.instrument_profile);
        setSynchrotron(false);
        updates.synchrotron = false;
      }
      if (data.recommended_wavelength && WAVELENGTHS.some(item => item[0] === data.recommended_wavelength)) {
        updates.wavelength_lab = data.recommended_wavelength;
      }
      form.setFieldsValue(updates);
      setPatternInspection({ ...data, elementsAutoApplied: applyElements, formulasAutoApplied: applyFormulas });
    } catch (error) {
      if (sequence === inspectionSequence.current) {
        setPatternInspection({ error: String(error.message || error) });
      }
    } finally {
      if (sequence === inspectionSequence.current) setInspectingPattern(false);
    }
  };

  // Search-match request of `file` with the form's settings (or the snapshot `values`); `chemistry`
  // ({elements, formulas}) replaces the form's.
  const searchMatchBody = (file, chemistry = null, values = form.getFieldsValue(true)) => {
    const body = new FormData();
    if (file) body.append('pattern_file', file);
    body.append('elements', chemistry ? JSON.stringify(chemistry.elements) : elementList(values.elements));
    const required = chemistry ? (chemistry.mustElements || []) : mustElementsRef.current;
    body.append('must_elements', JSON.stringify(required));
    body.append('precursor_formulas', chemistry ? JSON.stringify(chemistry.formulas || []) : commaList(values.precursor_formulas));
    body.append('wavelength', synchrotron ? Number((Number(values.wavelength_sync_a) / 10).toPrecision(10)) : (values.wavelength_lab || 'Cu'));
    if (values.two_theta_min != null) body.append('two_theta_min', values.two_theta_min);
    if (values.two_theta_max != null) body.append('two_theta_max', values.two_theta_max);
    body.append('excluded_ranges', JSON.stringify(completeRanges(values.excluded_ranges)));
    body.append('use_cod', values.use_cod !== false);
    body.append('use_mp', values.use_mp !== false);
    body.append('mp_e_hull_cutoff', values.mp_e_hull_cutoff ?? 0.05);
    body.append('max_mp_structures', values.max_mp_structures ?? 100);
    body.append('library_cif_ids', JSON.stringify(values.library_cif_ids || []));
    return body;
  };
  // Quick ranking: the current pattern and chemistry, without validating the whole form.
  const quickRankingRequest = () => {
    const values = form.getFieldsValue(true);
    if (!values.pattern_file && !cloneSource) throw new Error('No pattern loaded.');
    const body = searchMatchBody(values.pattern_file ? uploadFile(values.pattern_file) : null);
    // A rerun without a replacement file ranks the source task's stored pattern.
    if (!values.pattern_file) body.append('source_task_id', cloneSource.source_task_id);
    return body;
  };
  // "Refine selected": a Known-phase refinement of exactly the ranked structures. Resolves to
  // whether it was submitted; otherwise (invalid form, cancelled, server error) the form is restored
  // so a later Submit never runs a formula search without the chosen structures.
  const refineRanked = async ({ referenceIds: ids, formulas }) => {
    const previous = form.getFieldsValue(['analysis_mode', 'precursor_formulas']);
    const previousMode = analysisMode;
    form.setFieldsValue({ analysis_mode: 'known_mixture', precursor_formulas: formulas.join(', ') });
    setAnalysisMode('known_mixture');
    referenceIds.current = ids;
    let submitted = false;
    try {
      // An explicit action on the chosen phases: no confirmation; on success the new task opens.
      // Known-phase mode was for the ranked structures only: the next analysis keeps the user's mode.
      submitted = await onSubmit({ openTask: true, rememberedMode: previous.analysis_mode, confirmed: true });
      // The workspace hides the form: name the first error and go back to the setup, where it is
      // marked; the ranking stays open behind the Run card's "Open search-match".
      const invalid = submitted ? [] : form.getFieldsError().filter(item => item.errors.length);
      if (invalid.length) {
        message.error(`Not submitted: ${invalid[0].errors[0]}`);
        showField(invalid[0].name);
      }
    } finally {
      referenceIds.current = [];
      if (!submitted || !leaving.current) {
        form.setFieldsValue(previous);
        setAnalysisMode(previousMode);
      }
    }
    if (submitted && !leaving.current) quick.close(); // an older server without the task id: back to the setup
    return submitted;
  };
  const quick = useQuickRanking(quickRankingRequest);
  // Back to the setup with `name` marked, in view and focused.
  const showField = name => {
    quick.close(false);
    setTimeout(() => {
      form.scrollToField(name, { block: 'center' });
      form.getFieldInstance(name)?.focus?.({ preventScroll: true });
    }, 0);
  };
  // Opened in the render where the clone is in place, so the ranking request carries its stored pattern.
  useEffect(() => {
    if (!reopenSearch || !cloneSource) return;
    setReopenSearch(null);
    const params = new URLSearchParams(window.location.search);
    quick.open(reopenSearch, params.get('search') === '1' ? `/task/?id=${params.get('clone_task')}` : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reopenSearch, cloneSource]);
  const openSearchMatch = () => {
    setMsg(null); // an error of an earlier submission is not the search-match's
    setRecentElements(rememberElements(browserStorage(), checkElements(form.getFieldValue('elements')).symbols));
    quick.open();
  };
  // Leaving with a pattern or a ranking on the page asks first (refresh, closing the tab, another site).
  // Series files saved as tasks by "Identify all" are kept: leaving then loses nothing. A submission
  // on its way goes on when the header leaves the page (submitLeave).
  const seriesKept = batchKept(batch, (seriesFiles || []).map(fileKey));
  const { unload: unsaved, inApp: leaveText } = submitLeave({
    loaded: Boolean(watchedPattern || ((seriesFiles || []).length && !seriesKept)), files: seriesMode,
    // A ranking of a stored task's pattern can be opened again from that task: only a file of the user's counts.
    ranking: Boolean(watchedPattern && (quick.ranked || quick.state.status === 'pending')), submitting: spinning, batch, verifying });
  useEffect(() => {
    if (!unsaved) return undefined;
    const warn = event => { if (!leaving.current) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    // The header's links and the browser's Back to another page of the app change the route
    // without unloading: they ask through the leave guard (gatsby-browser.js guards Back).
    const unguard = setLeaveGuard(() => (leaving.current ? null : leaveText));
    return () => { window.removeEventListener('beforeunload', warn); unguard(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unsaved, leaveText]);

  // "Save identification": the selected phases as the result, without refinement. Uses the ranking's
  // pattern and chemistry with the setup's user, sample and instrument; a field the setup has not
  // filled in yet takes the user back to it, like "Refine with Rietveld".
  const saveIdentification = async ({ referenceIds: ids, background, alternatives = [], theoretical = false }) => {
    let values;
    try {
      values = await form.validateFields(['user', 'instrument_profile', ...(synchrotron ? ['wavelength_sync_a'] : ['wavelength_lab'])]);
    } catch (error) {
      const first = (error?.errorFields || [])[0];
      if (first) {
        message.error(`Not saved: ${first.errors[0]}`);
        showField(first.name);
      }
      return false;
    }
    let body;
    try {
      // A rerun without a new file sends `source_task_id`: the server reuses the stored pattern.
      body = quickRankingRequest();
    } catch (error) {
      setMsg(String(error.message || error));
      return false;
    }
    body.append('user', values.user);
    const sample = form.getFieldValue('sample');
    if (sample?.trim()) body.append('sample', sample.trim());
    body.append('instrument_profile', values.instrument_profile);
    body.append('reference_ids', JSON.stringify(ids));
    // Stored with the search-match settings: a reopened identification ranks with theoretical structures again.
    body.append('include_theoretical', String(Boolean(theoretical)));
    // Candidates peak matching cannot tell apart from an accepted phase: kept for "Tell apart with Rietveld".
    if (alternatives.length) body.append('alternatives', JSON.stringify(alternatives));
    // The background the ranking used (sliders or base points): stored and named in the report's methods.
    if (background) body.set('background', JSON.stringify(background));
    setMsg(null);
    const send = async confirmed => {
      if (confirmed) body.set('confirm_wavelength', 'true');
      const response = await fetch(`${URL}/identification`, { method: 'POST', body });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.wf_id != null) {
        runAfterSuccess([
          () => writeRemembered(browserStorage(), form.getFieldsValue(true), refinementControls),
          () => leave(`/task/?id=${data.wf_id}`),
        ]);
        return true;
      }
      const mismatch = wavelengthMismatch(data.detail);
      if (mismatch && !confirmed) {
        return new Promise(resolve => Modal.confirm({
          title: 'Wavelength mismatch',
          content: `${mismatch.filename ? `${mismatch.filename}: ` : ''}${mismatch.message} Save with selected wavelength?`,
          okText: 'Save anyway', cancelText: 'Cancel',
          onOk: () => send(true).then(resolve, failure => { setMsg(String(failure.message || failure)); resolve(false); }),
          onCancel: () => resolve(false),
        }));
      }
      setMsg(detailMessage(data.detail, `Save failed (HTTP ${response.status}).`));
      return false;
    };
    try {
      return await send(false);
    } catch (error) {
      setMsg(String(error.message || error));
      return false;
    }
  };

  /**
   * "Identify all": one automatic identification per file (the search-match suggestion, as "Use
   * suggestion"), saved as a series. Files are sent one after another; the server ranks them in
   * turn while this page follows each task, and a file that fails is reported in its row.
   */
  const identifyAll = async () => {
    let values;
    try {
      values = await form.validateFields(['user', 'instrument_profile', ...(grouped ? ['series_name'] : []), 'series_files', 'elements',
        'precursor_formulas', synchrotron ? 'wavelength_sync_a' : 'wavelength_lab']);
    } catch (error) {
      focusFirstError(error);
      return;
    }
    const run = ++batchRun.current;
    const stopped = () => run !== batchRun.current;
    // The settings at the click hold for every file: later edits of the form do not reach the batch.
    const snapshot = form.getFieldsValue(true);
    const perFile = perFileChemistry;
    const rows = [...seriesRows];
    const preview = Object.fromEntries((seriesPreview?.items || []).map(item => [item.filename, item]));
    const files = Object.fromEntries((values.series_files || []).map(item => [fileKey(item), uploadFile(item)]));
    // Outside a series each identification is an ordinary task (no series id).
    const series = grouped ? { id: hexId(12), name: values.series_name.trim(), size: rows.length } : null;
    const update = (key, entry) => { if (!stopped()) updateBatchRow(key, entry); };
    setVerifyKeys([]);
    setMsg(null);
    setBatch({ seriesId: series?.id ?? null, running: true, rows: Object.fromEntries(rows.map(row => [row.key, { state: 'queued' }])) });
    const started = [];
    let wavelengthAsked = false;
    let wavelengthConfirmed = false;
    for (const [index, row] of rows.entries()) {
      if (stopped()) return;
      update(row.key, { state: 'sending' });
      const chemistry = perFile && row.elements.length ? { elements: row.elements, formulas: row.formulas } : null;
      const body = searchMatchBody(files[row.key], chemistry, snapshot);
      body.append('user', values.user);
      body.append('instrument_profile', values.instrument_profile);
      body.append('automatic', 'true');
      if (series) body.append('series', JSON.stringify({ ...series, order: preview[row.filename]?.order ?? index, variable: preview[row.filename]?.variable ?? null }));
      try {
        let response;
        let data;
        for (;;) {
          if (wavelengthConfirmed) body.set('confirm_wavelength', 'true');
          response = await fetch(`${URL}/identification`, { method: 'POST', body });
          data = await response.json().catch(() => ({}));
          const mismatch = !response.ok && !wavelengthAsked ? wavelengthMismatch(data.detail) : null;
          if (!mismatch || stopped()) break;
          // Asked once for the batch: the answer holds for every file.
          wavelengthAsked = true;
          wavelengthConfirmed = await new Promise(resolve => Modal.confirm({
            title: 'Wavelength mismatch',
            content: `${mismatch.filename ? `${mismatch.filename}: ` : ''}${mismatch.message} Identify all files with selected wavelength?`,
            okText: 'Identify anyway', cancelText: 'Cancel', onOk: () => resolve(true), onCancel: () => resolve(false),
          }));
          if (!wavelengthConfirmed) break;
        }
        if (wavelengthAsked && !wavelengthConfirmed) {
          // "Don't identify" stops the batch: this file and the ones after it are not sent.
          rows.slice(index).forEach(rest => update(rest.key, { state: 'skipped' }));
          break;
        }
        if (!response.ok || data.wf_id == null) throw new Error(detailMessage(data.detail, `Not saved (HTTP ${response.status}).`));
        update(row.key, { state: 'running', taskId: data.wf_id });
        started.push([row.key, data.wf_id]);
      } catch (error) {
        update(row.key, { state: 'failed', error: String(error.message || error) });
      }
    }
    if (started.length) runAfterSuccess([() => writeRemembered(browserStorage(), snapshot, refinementControls)]);
    // Follow the tasks until each is done (the server works through them one search-match at a time).
    let open = started;
    while (open.length) {
      await new Promise(resolve => setTimeout(resolve, 1500));
      if (stopped()) return;
      const next = [];
      for (const [key, taskId] of open) {
        try {
          const task = await requestTask(taskId);
          if (task.status === 'COMPLETED') update(key, { state: 'done', phases: (task.phases || []).map(phase => phase.formula) });
          else if (['FIZZLED', 'CANCELLED'].includes(task.status)) {
            // error_summary: {title, detail, ...} of the failed task (the detail names the cause)
            const summary = task.error_summary;
            update(key, { state: 'failed', error: String(summary?.detail || summary?.title || `Task ${taskId}: ${task.status.toLowerCase()}`) });
          }
          else next.push([key, taskId]);
        } catch (error) {
          next.push([key, taskId]); // a missed poll is tried again
        }
      }
      open = next;
    }
    if (!stopped()) setBatch(previous => (previous ? { ...previous, running: false } : previous));
  };
  // Back to the first field with an error: in view and focused (the Run card stays where it is).
  const focusFirstError = error => {
    const first = (error?.errorFields || [])[0];
    if (!first) return;
    setTimeout(() => {
      form.scrollToField(first.name, { block: 'center' });
      form.getFieldInstance(first.name)?.focus?.({ preventScroll: true });
    }, 0);
  };
  // "Verify selected with Rietveld": each ticked identification goes to the existing refine hand-off
  // (a Known-phase refinement of its phases, queued as a new task).
  const verifySelected = async () => {
    setVerifying(true);
    for (const key of verifyKeys) {
      const entry = batch?.rows?.[key];
      if (entry?.state !== 'done' || entry.refinedTaskId != null) continue;
      try {
        const response = await fetch(`${URL}/task/${entry.taskId}/refine`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.wf_id == null) throw new Error(detailMessage(data.detail, `HTTP ${response.status}`));
        updateBatchRow(key, { refinedTaskId: data.wf_id, verifyError: null });
      } catch (error) {
        updateBatchRow(key, { verifyError: String(error.message || error) });
      }
    }
    setVerifyKeys([]);
    setVerifying(false);
  };
  const requestTask = async taskId => {
    const response = await fetch(`${URL}/task/${taskId}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  };

  /**
   * Validates and submits the form; resolves to whether the server accepted it. `openTask` opens the
   * new task page; `rememberedMode` is the mode remembered for the next analysis; `confirmed` skips
   * the confirmation of a long run or a series.
   */
  const onSubmit = async ({ openTask = false, rememberedMode = null, confirmed = false } = {}) => {
    if (submitting.current) return false;
    let values;
    try {
      values = await form.validateFields();
    } catch (error) {
      const advancedNames = ['use_cod', 'use_mp', 'mp_e_hull_cutoff', 'max_mp_structures', 'candidate_prefilter',
        'screening_timeout_s', 'max_analysis_minutes', 'library_cif_ids', 'additional_phases', 'reuse_additional_cifs'];
      if ((error?.errorFields || []).some(item => advancedNames.includes(item.name?.[0]))) setAdvancedOpen(true);
      if ((error?.errorFields || []).some(item => String(item.name?.[0]).startsWith('standard_'))) setStandardOpen(true);
      // The Run card stays in view while the field with the error may be far above it.
      focusFirstError(error);
      return false;
    }

    const formData = new FormData();
    formData.append('user', values.user);
    if (values.sample?.trim()) formData.append('sample', values.sample.trim());
    formData.append('analysis_mode', values.analysis_mode);
    formData.append('elements', elementList(values.elements));
    formData.append('must_elements', JSON.stringify(mustElementsRef.current));
    formData.append('precursor_formulas', commaList(values.precursor_formulas));
    if (phaseSet && !phaseSet.stored) formData.append('phase_set_task_id', phaseSet.id);
    if (cloneSource?.phase_set?.length && !phaseSet) formData.append('reuse_phase_set', 'false');
    formData.append('temperature', values.analysis_mode === 'reaction' ? values.temperature : -1);
    formData.append('atmosphere', values.atmosphere ?? form.getFieldValue('atmosphere') ?? 'air');
    formData.append('instrument_profile', values.instrument_profile);
    formData.append('refinement_controls', JSON.stringify(refinementControls));
    formData.append('wavelength', synchrotron ? Number((Number(values.wavelength_sync_a) / 10).toPrecision(10)) : values.wavelength_lab);
    formData.append('use_cod', values.use_cod);
    formData.append('use_mp', values.use_mp);
    formData.append('mp_e_hull_cutoff', values.mp_e_hull_cutoff);
    formData.append('max_mp_structures', values.max_mp_structures);
    if (values.standard_formula?.trim()) {
      formData.append('internal_standard', JSON.stringify({ formula: values.standard_formula.trim(), wt_percent: values.standard_wt }));
    }
    formData.append('library_cif_ids', JSON.stringify(values.library_cif_ids || []));
    if (referenceIds.current.length) formData.append('reference_ids', JSON.stringify(referenceIds.current));
    formData.append('candidate_prefilter', String(values.candidate_prefilter !== false));
    if (values.screening_timeout_s != null) formData.append('screening_timeout_s', values.screening_timeout_s);
    if (values.max_analysis_minutes != null) formData.append('max_analysis_minutes', values.max_analysis_minutes);
    if (seriesMode) {
      // Without the Series switch each file becomes its own task: no series is recorded.
      if (grouped) formData.append('series_name', (values.series_name || '').trim());
      else formData.append('grouped', 'false');
      if (grouped && sequentialSeries && values.analysis_mode !== 'search_match') formData.append('sequential', 'true');
      if (perFileChemistry && SEARCH_MODES.includes(values.analysis_mode)) formData.append('per_file_chemistry', 'true');
      (values.series_files || []).forEach(file => formData.append('pattern_files', uploadFile(file)));
    } else {
      if (values.pattern_file) formData.append('pattern_file', uploadFile(values.pattern_file));
      if (cloneSource) formData.append('source_task_id', cloneSource.source_task_id);
      formData.append('reuse_additional_cifs', values.reuse_additional_cifs !== false);
    }
    if (values.two_theta_min != null) formData.append('two_theta_min', values.two_theta_min);
    if (values.two_theta_max != null) formData.append('two_theta_max', values.two_theta_max);
    formData.append('excluded_ranges', JSON.stringify(completeRanges(values.excluded_ranges)));
    (values.additional_phases || []).forEach(file => formData.append('additional_phases', uploadFile(file)));

    setMsg(null);
    submitting.current = true;
    // Once sent, the request goes on when the page is left inside the app: its outcome is then a message.
    const report = text => (mounted.current ? setMsg(text) : message.error(`Not submitted: ${text}`, 10));
    const onPage = steps => (mounted.current ? steps : []);
    // The returned promise resolves to whether the server accepted the task, once every dialog is closed.
    let submitted = false;
    let finish;
    const done = new Promise(resolve => { finish = () => { submitting.current = false; resolve(submitted); }; });
    const fileCount = (values.series_files || []).length;
    const patternName = seriesMode ? (grouped ? values.series_name : `${fileCount} files`) : (uploadFile(values.pattern_file)?.name || cloneSource?.filename);
    const remembered = { ...form.getFieldsValue(true), ...(rememberedMode ? { analysis_mode: rememberedMode } : {}) };
    const send = confirmedWavelength => {
      if (confirmedWavelength) formData.set('confirm_wavelength', 'true');
      return fetch(`${URL}${seriesMode ? '/submit-series' : '/submit'}`, { method: 'POST', body: formData })
        .then(response => response.json().catch(() => ({ detail: `Submission failed (HTTP ${response.status}).` })))
        .then(data => {
          // Once the server confirms the submission, UI follow-up failures must never be reported as a failed submission.
          if (data.message === 'submitted' && data.series_id) {
            submitted = true;
            const seriesUrl = `/series/?id=${encodeURIComponent(data.series_id)}`;
            runAfterSuccess([
              () => writeRemembered(browserStorage(), remembered, refinementControls),
              () => rememberElements(browserStorage(), checkElements(values.elements).symbols),
              () => message.success(`Series submitted (${(data.task_ids || []).length} tasks).`),
              ...onPage([() => leave(seriesUrl)]),
            ]);
            return false;
          }
          if (data.message === 'submitted') {
            submitted = true;
            const taskId = data.wf_id;
            if (openTask && taskId != null) {
              runAfterSuccess([
                () => writeRemembered(browserStorage(), remembered, refinementControls),
                () => rememberElements(browserStorage(), checkElements(values.elements).symbols),
                ...onPage([() => leave(`/task/?id=${taskId}`)]),
                ...(mounted.current ? [] : [() => message.success(`Analysis submitted: Task ${taskId}`)]),
              ]);
              return false;
            }
            // Several files without Series: one task each, and the page starts over like a single submission.
            const taskIds = seriesMode ? (data.task_ids || []) : [];
            runAfterSuccess([
              () => writeRemembered(browserStorage(), remembered, refinementControls),
              () => setRecentElements(rememberElements(browserStorage(), checkElements(values.elements).symbols)),
              ...onPage([() => form.resetFields(),
              () => { if (seriesMode) { switchSeriesMode(false); setPerFileChemistry(false); } },
              () => { mustElementsRef.current = []; setMustElements([]); setSequentialSeries(false); },
              () => { autoElements.current = null; autoFormulas.current = null; },
              () => setCloneSource(null),
              () => {
                // The copied task is submitted: a reload must not copy it again (nor reopen Series).
                const params = new URLSearchParams(window.location.search);
                if (!params.has('clone_task') && !params.has('series')) return;
                ['clone_task', 'search', 'series'].forEach(key => params.delete(key));
                window.history.replaceState(window.history.state, '', `${window.location.pathname}${params.toString() ? `?${params}` : ''}${window.location.hash}`);
              },
              () => setPatternInspection(null),
              () => setAnalysisMode(DEFAULT_MODE),
              () => setSynchrotron(false),
              () => applyRemembered(readRemembered(browserStorage())),
              () => {
                if (phaseSet?.stored) setPhaseSet(null);
                else if (phaseSet) { form.setFieldsValue({ analysis_mode: 'known_mixture' }); setAnalysisMode('known_mixture'); }
              },
              () => {
                if (taskIds.length) setSubmittedTasks(list => [{ id: `files-${taskIds[0]}`, count: taskIds.length }, ...list].slice(0, 3));
                else if (taskId != null) setSubmittedTasks(list => [{ id: taskId, name: patternName }, ...list].slice(0, 3));
              }]),
              () => (data.warnings || []).forEach(item => message.warning(item.message, 10)),
              () => (taskIds.length
                ? message.success({ content: <>{`${taskIds.length} analyses queued. Open `}<a href="/results/">Results</a>.</>, duration: 8 })
                : message.success(taskId != null ? `Analysis submitted: Task ${taskId}` : 'Analysis submitted')),
            ]);
            return false;
          }
          const mismatch = wavelengthMismatch(data.detail);
          if (mismatch && !confirmedWavelength) {
            // The recorded and selected wavelengths differ: ask, never silently change either.
            Modal.confirm({
              title: 'Wavelength mismatch',
              content: `${mismatch.filename ? `${mismatch.filename}: ` : ''}${mismatch.message} Submit with selected wavelength?`,
              okText: 'Submit anyway',
              cancelText: 'Cancel',
              // The dialog closes at once: a sent request cannot be taken back, so "Don't submit" is offered only before.
              onOk() {
                setSpinning(true);
                send(true)
                  .catch(error => report(String(error)))
                  .finally(() => { setSpinning(false); finish(); });
              },
              onCancel: () => finish(),
            });
            return true;
          }
          report(detailMessage(data.detail, JSON.stringify(data)));
          return false;
        });
    };
    // Called without returning the request: a dialog that started it closes, the Run button spins.
    const go = () => {
      setSpinning(true);
      send(false)
        .then(waiting => { if (!waiting) finish(); }) // true: the wavelength dialog finishes it
        .catch(error => { report(String(error)); finish(); })
        .finally(() => setSpinning(false));
    };
    // A routine run starts at once (the Run card already shows what will run); a series or a long
    // estimate first says what will run and for how long.
    const runtime = estimate?.runtime_s;
    const long = ['long', 'very_long'].includes(estimate?.level);
    if (confirmed || (!seriesMode && !long)) {
      go();
      return done;
    }
    confirm({
      title: !seriesMode ? `Run analysis${runtime ? ` (~${formatDuration(runtime.expected)})` : ''}?`
        : grouped ? `Run series (${fileCount} patterns)?` : `Run ${fileCount} analyses?`,
      width: 520,
      content: <dl className="dara-confirm-summary">
        <dt>Mode</dt><dd>{MODE_LABELS[values.analysis_mode]}</dd>
        <dt>{!seriesMode ? 'Pattern' : grouped ? 'Series' : 'Files'}</dt><dd>{seriesMode && grouped ? `${values.series_name}, ${fileCount} files` : patternName}</dd>
        {seriesMode && perFileChemistry ? <><dt>Elements</dt><dd>{`From each filename${checkElements(values.elements).symbols.length
          ? `; fallback ${checkElements(values.elements).symbols.join(', ')}` : ''}`}</dd></>
          : checkElements(values.elements).symbols.length ? <><dt>Elements</dt><dd>{checkElements(values.elements).symbols.join(', ')}</dd></> : null}
        {splitList(values.precursor_formulas).length ? <><dt>{FORMULA_LABELS[values.analysis_mode]}</dt><dd>{splitList(values.precursor_formulas).join(', ')}</dd></> : null}
        {estimate?.candidates?.expected_after_dedup != null ? <><dt>Candidates</dt><dd>{`~${estimate.candidates.expected_after_dedup}`}</dd></> : null}
        {runtime ? <><dt>Run time</dt><dd>{`~${formatDuration(runtime.expected)} (${formatDuration(runtime.low)}–${formatDuration(runtime.high)})${seriesMode ? ' / file' : ''}`}</dd></> : null}
        {estimate?.suggestions?.length ? <><dt>To shorten</dt><dd>{estimate.suggestions[0]}</dd></> : null}
      </dl>,
      okText: !seriesMode ? 'Run analysis' : grouped ? `Run series (${fileCount} files)` : `Run ${fileCount} analyses`,
      cancelText: 'Cancel',
      onOk: go,
      onCancel: () => finish(),
    });
    return done;
  };

  const searchOnly = analysisMode === 'search_match';

  const instrumentLabel = name => (instrumentDetails[name]
    ? `${instrumentDetails[name].label} — ${instrumentDetails[name].verified ? 'operator verified' : 'unverified'}`
    : name);
  const missing = text => <span className="missing">{text}</span>;
  const seriesCount = (seriesFiles || []).length;
  const patternSummary = seriesMode
    ? (seriesCount ? `${seriesCount} files${grouped ? ' (series)' : ''}` : missing('No files selected'))
    : watchedPattern?.name
      || (cloneSource ? `${cloneSource.filename} (from Task ${cloneSource.source_task_id})` : missing('No file selected'));
  const elementSummary = elementCheck.symbols.join(', ');
  const formulaSummary = splitList(watchedPrecursors).join(', ');
  // The file was recorded with another anode than the one selected (from the inspection; a lab anode only).
  const recordedRadiation = !seriesMode && !synchrotron ? patternInspection?.recommended_wavelength : null;
  const wavelengthWarning = recordedRadiation && watchedWavelengthLab && recordedRadiation !== watchedWavelengthLab
    ? { recorded: recordedRadiation, chosen: watchedWavelengthLab } : null;
  const useRecorded = recorded => {
    if (!WAVELENGTHS.some(item => item[0] === recorded)) return;
    form.setFieldsValue({ wavelength_lab: recorded });
    quick.start();
  };
  const updateChemistryFromQuick = ({ elements: nextElements = [], mustElements: nextMust = [] }) => {
    const cleanedMust = nextMust.filter(el => nextElements.includes(el));
    form.setFieldsValue({ elements: nextElements.join(', ') });
    autoElements.current = null;
    mustElementsRef.current = cleanedMust;
    setMustElements(cleanedMust);
    form.validateFields(['elements']).catch(() => {});
    quick.start();
  };
  const fileChemistry = patternInspection?.filename_chemistry;
  // Without either database only library and uploaded CIFs are candidates.
  const noDatabase = watchedUseCod === false && watchedUseMp === false;
  const unrecognised = fileChemistry ? unrecognisedTokens(patternInspection.filename, fileChemistry) : [];
  const offeredFormulas = analysisMode === 'known_mixture' && !phaseSet && fileChemistry?.formulas?.length
    && splitList(watchedPrecursors).join(', ') !== fileChemistry.formulas.join(', ') ? fileChemistry.formulas : null;
  // Series: the files whose names point to other elements than the ones every file runs with.
  const seriesItems = seriesMode ? (seriesFiles || []) : [];
  const seriesOrder = Object.fromEntries((seriesPreview?.items?.length ? seriesPreviewRows(seriesPreview) : []).map(row => [row.filename, row]));
  const seriesRows = seriesItems.map(item => {
    const data = seriesInspections[fileKey(item)];
    const order = seriesOrder[item.name];
    const notes = data?.error ? [data.error] : data ? [
      ...qualityAlertItems(data).filter(note => note.type !== 'info').map(note => note.message),
      ...(!synchrotron && data.recommended_wavelength && watchedWavelengthLab && data.recommended_wavelength !== watchedWavelengthLab
        ? [`Recorded with ${data.recommended_wavelength}`] : []),
    ] : [];
    return {
      key: fileKey(item), filename: item.name, order: order?.order ?? null, variableText: order?.variableText ?? '—',
      pending: !data, elements: data?.filename_chemistry?.elements || [], formulas: data?.filename_chemistry?.formulas || [],
      result: batch?.rows?.[fileKey(item)] || null,
      instrument: data ? (data.profile_suggestion?.profile || data.metadata?.instrument_system || '—') : 'Reading…',
      range: Number.isFinite(data?.two_theta_min) && Number.isFinite(data?.two_theta_max) ? `${data.two_theta_min.toFixed(1)}–${data.two_theta_max.toFixed(1)}°` : '—',
      notes,
    };
  }).sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity));
  const usedElements = elementCheck.symbols.length ? elementCheck.symbols
    : [...new Set(splitList(watchedPrecursors).flatMap(formula => formula.match(/[A-Z][a-z]?/g) || []))];
  const otherChemistry = seriesRows.filter(row => row.elements.some(symbol => !usedElements.includes(symbol)));
  const batchDone = batch && !batch.running ? Object.values(batch.rows) : null;
  const wavelengthSummary = synchrotron
    ? (watchedWavelengthSync ? `${watchedWavelengthSync} Å (synchrotron)` : missing('wavelength not set'))
    : (watchedWavelengthLab || 'Cu');
  const rangeSummary = watchedThetaMin != null || watchedThetaMax != null
    ? `2θ ${watchedThetaMin ?? 'start'}–${watchedThetaMax ?? 'end'}°`
    : null; // the measured range is the default: not restated
  const selected = instrumentDetails[selectedInstrument];
  const hasChemistry = elementCheck.symbols.length > 0 || splitList(watchedPrecursors).length > 0;
  // Several files: each runs with its own name's chemistry unless elements or formulas were entered for all.
  // Only the modes that search the element system take it: entered phases stay.
  const { perFile: perFileChemistry, missing: noChemistryFiles } = fileChemistryPlan({
    searchMode: seriesMode && SEARCH_MODES.includes(analysisMode), chosen: perFileSwitch, entered: hasChemistry, rows: seriesRows });
  const unreadable = Boolean(!seriesMode && watchedPattern && patternInspection?.error);
  const outsideNote = formulaOutside(watchedElements, watchedPrecursors);
  const quickReady = Boolean(watchedPattern || cloneSource) && !unreadable && !elementCheck.error && hasChemistry && !outsideNote;
  const quickNote = !watchedPattern && !cloneSource ? 'No pattern loaded'
    : unreadable ? 'Unreadable pattern'
    : elementCheck.error ? `${elementCheck.error}`
      : outsideNote ? outsideNote
      : !hasChemistry ? 'Enter elements or expected formulas'
        : null;
  // Once a batch saved any file it is not sent again (a second series of the same files); change the files to start over.
  const batchSaved = Object.values(batch?.rows || {}).some(entry => entry.taskId != null);
  const identifyReady = seriesCount >= 2 && !batch?.running && !batchSaved && !elementCheck.error && (hasChemistry || perFileChemistry);
  const msgAlert = msg ? <Alert message={msg} type="error" showIcon closable onClose={() => setMsg(null)} /> : null;
  const patternFileSize = uploadFile(watchedPattern)?.size;
  const patternMetaParts = [
    !seriesMode && Number.isFinite(patternInspection?.two_theta_min) && Number.isFinite(patternInspection?.two_theta_max)
      ? `${patternInspection.two_theta_min.toFixed(1)}–${patternInspection.two_theta_max.toFixed(1)}°` : null,
    !seriesMode && Number.isFinite(patternInspection?.data_points)
      ? `${patternInspection.data_points.toLocaleString()} pts` : null,
    Number.isFinite(patternFileSize)
      ? (patternFileSize < 1024 ? `${patternFileSize} bytes` : `${Math.round(patternFileSize / 1024).toLocaleString()} KB`) : null,
  ].filter(Boolean);
  const sampleCautions = !inspectingPattern && patternInspection && !patternInspection.error ? [
    ...(!patternInspection.profile_suggestion
      ? [{ key: 'profile', tone: 'review', text: `${seriesMode ? `${patternInspection.filename || 'First file'}: no` : 'No'} matching instrument profile; select manually.` }]
      : []),
    ...qualityAlertItems(patternInspection).filter(item => item.type !== 'info')
      .map((item, index) => ({ key: `quality-${index}`, tone: item.type === 'error' ? 'fail' : 'review', text: item.message })),
    ...(fileChemistry && !seriesMode && unrecognised.length
      ? [{ key: 'tokens', tone: 'review', text: `Unparsed filename tokens: ${unrecognised.join(', ')}.` }]
      : []),
  ] : [];
  const instrumentSummary = selectedInstrument ? (selected?.label || selectedInstrument) : null;

  return (
    <Layout hasSider={false} title="Submit">
      {/* The workspace replaces the setup on screen; the form stays mounted with its file and values. */}
      {quick.shown ? <QuickRankingWorkspace quick={quick} onRefine={refineRanked} onIdentify={saveIdentification} alert={msgAlert}
        mismatch={wavelengthWarning} onUseRecorded={useRecorded}
        wavelength={synchrotron ? null : (watchedWavelengthLab || 'Cu')}
        elements={elementCheck.symbols}
        mustElements={mustElements}
        onUpdateChemistry={updateChemistryFromQuick}
        context={[watchedPattern?.name || cloneSource?.filename || null,
          ['Elements', elementSummary], ['Required', mustElements.join(', ')], [FORMULA_LABELS[analysisMode], formulaSummary],
          ['Radiation', wavelengthSummary], rangeSummary]} /> : null}
      <Container hidden={quick.shown}>
        <h1 className="dara-sr-only">New analysis</h1>
        <Form className="dara-submit-layout" layout="vertical" form={form} autoComplete="off"
          initialValues={{
            analysis_mode: DEFAULT_MODE, temperature: 800, atmosphere: 'air', use_cod: true,
            use_mp: true, mp_e_hull_cutoff: 0.05, max_mp_structures: 100,
            wavelength_lab: 'Cu', instrument_profile: 'Aeris-fds-Pixcel1d-Medipix3', synchrotron: false,
            excluded_ranges: [], reuse_additional_cifs: true,
            candidate_prefilter: true, screening_timeout_s: 300, max_analysis_minutes: null,
          }}
          onValuesChange={(changed, values) => {
            setAnalysisMode(values.analysis_mode);
            if (Object.prototype.hasOwnProperty.call(changed, 'elements')) autoElements.current = null;
            if (Object.prototype.hasOwnProperty.call(changed, 'precursor_formulas')) autoFormulas.current = null;
            if (Object.prototype.hasOwnProperty.call(changed, 'analysis_mode')) {
              // An error of the previous mode's rules (formulas required) does not stay on screen.
              form.setFields([{ name: 'precursor_formulas', errors: [] }, { name: 'elements', errors: [] }]);
              // File-name formulas are filled in only as expected formulas or precursors; in
              // Known-phase refinement they are offered instead (often the precursors of a product).
              // Several files: the first file's name does not speak for the others.
              const named = seriesMode ? '' : (patternInspection?.filename_chemistry?.formulas || []).join(', ');
              const current = (values.precursor_formulas || '').trim();
              if (changed.analysis_mode === 'known_mixture' && autoFormulas.current !== null && current === autoFormulas.current) {
                form.setFieldValue('precursor_formulas', '');
                autoFormulas.current = null;
              } else if (changed.analysis_mode !== 'known_mixture' && named && !current) {
                form.setFieldValue('precursor_formulas', named);
                autoFormulas.current = named;
              }
            }
          }}
        >
          <div className="dara-submit-main">
            <Card
              name="sample"
              title="Sample & pattern"
              extra={!cloneSource && !loadingClone ? (
                <Tooltip title="Group files varying one condition (e.g., T, t) into a plotted series.">
                  <label className="dara-toolbar-item" style={{ fontSize: 'var(--dara-font-12)', color: 'var(--dara-text-secondary)' }}>
                    <span>Series</span>
                    <Switch size="small" checked={seriesMode && grouped} onChange={toggleSeriesMode} aria-label="Series" disabled={Boolean(batch?.running || verifying)} />
                  </label>
                </Tooltip>
              ) : null}
            >
              <div className="dara-field-row">
                <Form.Item label="User" name="user" rules={[{ required: true, message: 'Username required.' }]}>
                  <Input placeholder="Username" />
                </Form.Item>
                {/* Not remembered between submissions: each pattern is its own sample; hidden in Series mode. */}
                {!seriesMode ? (
                  <Form.Item label="Sample name" name="sample">
                    <Input placeholder="e.g. NCM811 calcined 800 °C, batch 3 (optional)" maxLength={120} autoComplete="off" />
                  </Form.Item>
                ) : null}
                {seriesMode && grouped ? (
                  <Form.Item label="Series name" name="series_name" rules={[{ required: true, whitespace: true, message: 'Series name required.' }, { max: 120 }]}>
                    <Input placeholder="e.g. ZnO anneal series" maxLength={120} />
                  </Form.Item>
                ) : null}
                {seriesMode && grouped && analysisMode !== 'search_match' ? (
                  <Form.Item
                    label="Sequential refinement"
                    tooltip="Carry converged phases and lattice parameters from each pattern to the next"
                  >
                    <Switch
                      checked={sequentialSeries}
                      onChange={setSequentialSeries}
                      aria-label="Sequential refinement"
                    />
                  </Form.Item>
                ) : null}
              </div>
              {loadingClone ? <Alert type="info" showIcon message="Loading saved settings…" /> : null}
              {cloneSource ? (
                <Alert type="info" showIcon message={`Copied from Task ${cloneSource.source_task_id}: ${cloneSource.filename}`} />
              ) : null}
              {seriesMode ? (
                <>
                  <Form.Item label="XRD patterns" name="series_files" valuePropName="fileList" getValueFromEvent={event => uniqueFiles(event?.fileList)}
                    rules={[{ required: true, type: 'array', min: 2, message: 'At least 2 patterns required.' }]}
                    tooltip="XRDML metadata auto-fills instrument and radiation.">
                    <SeriesPatternInput grouped={grouped} onChange={info => onSeriesFilesChange({ ...info, fileList: uniqueFiles(info?.fileList) })} />
                  </Form.Item>
                  {seriesPreview?.error ? <Alert type="warning" showIcon message="Series order preview unavailable" description={seriesPreview.error} /> : null}
                  {/* Each file's own elements show in the Elements column and the Run card: only a file
                      that would run with other elements, or with none, is called out. */}
                  {!perFileChemistry && otherChemistry.length ? <Alert type="warning" showIcon
                    message={`${otherChemistry.length}/${seriesRows.length} filenames specify elements outside ${usedElements.join(', ') || 'input'}`}
                    description={`${otherChemistry.map(row => `${row.filename} (${row.elements.filter(symbol => !usedElements.includes(symbol)).join(', ')})`).join('; ')}.`} /> : null}
                  {perFileChemistry && !hasChemistry && noChemistryFiles.length ? <Alert type="warning" showIcon
                    message={`No chemistry parsed from ${noChemistryFiles.join(', ')}; enter elements manually.`} /> : null}
                  {/* Nothing entered: there is nothing else to run with, so no switch. */}
                  {seriesRows.length && SEARCH_MODES.includes(analysisMode) && hasChemistry && (perFileChemistry || otherChemistry.length) ? <div style={{ marginBottom: 16 }}>
                    <Switch size="small" checked={perFileChemistry} onChange={setPerFileChemistry} aria-label="Use each file's own elements" />
                    <span style={{ marginLeft: 8 }}>Use elements from each filename</span></div> : null}
                  {seriesRows.length ? (
                    <div style={{ marginBottom: 16 }}>
                      <div className="dara-subhead">Files</div>
                      <Table size="small" pagination={false} rowKey="key" dataSource={seriesRows} scroll={{ x: 'max-content' }}
                        columns={[
                          ...(seriesPreview?.items?.length ? [{ title: 'Order', dataIndex: 'order', width: 64, className: 'dara-num' }] : []),
                          // The end that tells files of a series apart ("…_60min.xrdml") stays when the name is shortened.
                          { title: 'File', dataIndex: 'filename', render: (name, row) => <span title={name} style={{ display: 'block', width: 220 }}><MiddleText text={name} /></span> },
                          ...(seriesPreview?.items?.length ? [{ title: seriesPreview.unit ? `Variable (${seriesPreview.unit})` : 'Variable', dataIndex: 'variableText' }] : []),
                          { title: 'Elements in name', dataIndex: 'elements', render: list => (list.length ? list.join(', ') : '—') },
                          // Once identified, the result takes the place of the file inspection columns.
                          ...(batch ? [] : [
                            { title: 'Instrument', dataIndex: 'instrument' },
                            { title: '2θ', dataIndex: 'range', className: 'dara-num' },
                            { title: 'Notes', dataIndex: 'notes', width: 220, render: notes => (notes.length ? <Typography.Text type="warning" title={notes.join('\n')}>{notes[0]}{notes.length > 1 ? ` (+${notes.length - 1})` : ''}</Typography.Text> : '—') },
                          ]),
                          ...(batch ? [{ title: 'Identification', dataIndex: 'result', width: 280, render: entry => {
                            const view = batchRowView(entry);
                            const text = <span className={view.tone ? `dara-batch-${view.tone}` : 'dara-batch-wait'}>{view.text}</span>;
                            const verify = entry?.refinedTaskId != null
                              ? <a href={`/task/?id=${entry.refinedTaskId}`}>{`Rietveld Task ${entry.refinedTaskId}`}</a>
                              : entry?.verifyError ? <span className="dara-batch-fail">{`Not verified: ${entry.verifyError}`}</span> : null;
                            return entry?.taskId != null ? <span className="dara-inline"><a href={`/task/?id=${entry.taskId}`}>{`Task ${entry.taskId}`}</a>{text}{verify}</span> : text;
                          } }] : []),
                          // Before a batch: a file can be taken out of the list one by one.
                          ...(batch ? [] : [{ title: <span className="dara-sr-only">Remove</span>, key: 'remove', width: 40, render: (_, row) => (
                            <Button type="text" size="small" icon={<CloseOutlined />} aria-label={`Remove ${row.filename}`} onClick={() => removeSeriesFile(row.key)} />) }]),
                        ]}
                        rowSelection={batch && !batch.running ? { selectedRowKeys: verifyKeys, onChange: setVerifyKeys, columnWidth: 36,
                          getCheckboxProps: row => ({ disabled: row.result?.state !== 'done' || row.result?.refinedTaskId != null,
                            'aria-label': `Verify ${row.filename}` }) } : undefined} />
                      {batchDone?.some(entry => entry.state === 'done') ? <div className="dara-inline" style={{ margin: '8px 0' }}>
                        <Button onClick={verifySelected} loading={verifying} disabled={!verifyKeys.length}>
                          {`Verify selected with Rietveld${verifyKeys.length ? ` (${verifyKeys.length})` : ''}`}</Button>
                      </div> : null}
                    </div>
                  ) : null}
                </>
              ) : (
                <Form.Item label={cloneSource ? 'Replacement pattern (optional)' : 'XRD pattern'} name="pattern_file" rules={[{ required: !cloneSource, message: 'Pattern file required.' }]}
                  tooltip="XRDML metadata auto-fills instrument and radiation.">
                  {watchedPattern ? (
                    // After a file is chosen the drop zone gives way to the file and its scan.
                    <div className="dara-file-row">
                      <FileOutlined aria-hidden="true" />
                      <span className="name" title={watchedPattern.name}>{watchedPattern.name}</span>
                      {patternMetaParts.length ? <span className="meta dara-num">{patternMetaParts.join(' · ')}</span> : null}
                      <Upload showUploadList={false} beforeUpload={() => false} onChange={inspectPattern} accept={PATTERN_ACCEPT}>
                        <Button size="small">Change…</Button>
                      </Upload>
                      <Button size="small" onClick={removePattern}>Remove</Button>
                    </div>
                  ) : (
                    <Dragger maxCount={1} multiple onChange={inspectPattern} accept={PATTERN_ACCEPT}
                      beforeUpload={(file, list) => {
                        if (list.length < 2 || cloneSource) return false;
                        if (file === list[0]) takeSeveral(list);
                        return Upload.LIST_IGNORE;
                      }}>
                      <p className="ant-upload-drag-icon"><UploadOutlined /></p>
                      <p className="ant-upload-text">{cloneSource ? 'Select a replacement file (optional)' : 'Drop or select the XRD pattern'}</p>
                      <p className="ant-upload-hint">xrdml, xy, xye, txt, csv, dat, asc, ras, rasx, brml, raw</p>
                    </Dragger>
                  )}
                </Form.Item>
              )}
              {!seriesMode && watchedPattern && patternInspection?.preview ? <div style={{ margin: '-6px 0 12px' }}>
                <PatternPreview points={patternInspection.preview} start={watchedThetaMin} end={watchedThetaMax} excluded={watchedExcluded} />
              </div> : null}
              {inspectingPattern ? (
                <Alert type="info" showIcon message="Inspecting pattern…" />
              ) : patternInspection?.error ? (
                <Alert type="error" showIcon message={seriesMode ? 'First file unreadable' : 'Pattern unreadable'} description={patternInspection.error} />
              ) : null}
              {sampleCautions.length ? (
                <div className="dara-caution-list" role="note" aria-label="Pattern inspection notes">
                  <ul>
                    {sampleCautions.map(item => (
                      <li key={item.key}>
                        <WarningOutlined style={{ color: item.tone === 'fail' ? 'var(--dara-fail)' : 'var(--dara-review)', flexShrink: 0 }} />
                        <span>{item.text}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </Card>

            <Card name="chemistry" title="Chemistry">
              <Form.Item
                label="Analysis mode"
                name="analysis_mode"
                extra={analysisMode === 'known_mixture'
                  ? <div style={{ fontSize: 'var(--dara-font-12)', color: 'var(--dara-text-secondary)', marginTop: 4 }}>Refines listed phases only.</div>
                  : null}
              >
                <Radio.Group className="dara-mode-radio" name="analysis_mode" optionType="button" buttonStyle="solid" disabled={Boolean(phaseSet) || Boolean(batch?.running)}
                  options={Object.entries(MODE_LABELS).map(([value, label]) => ({ value, label }))} />
              </Form.Item>
              <div className="dara-field-row wide-cells">
                <Form.Item label="Elements" name="elements" dependencies={['precursor_formulas']}
                  rules={[
                    { validator: (_, value) => (checkElements(value).error ? Promise.reject(new Error(checkElements(value).error)) : Promise.resolve()) },
                    // Search-match and Rietveld phase search take the same input: elements, or formulas to derive them from.
                    ({ getFieldValue }) => ({ validator: (_, value) => (SEARCH_MODES.includes(getFieldValue('analysis_mode')) && (!perFileChemistry || noChemistryFiles.length)
                      && !checkElements(value).symbols.length && !splitList(getFieldValue('precursor_formulas')).length
                      ? Promise.reject(new Error(noChemistryFiles.length ? `Elements required for ${noChemistryFiles.join(', ')}.` : 'Elements or expected formulas required.'))
                      : Promise.resolve()) }),
                    // A search-match ranks a listed formula whatever the elements: it must not name another element.
                    ({ getFieldValue }) => ({ validator: (_, value) => {
                      const outside = getFieldValue('analysis_mode') === 'search_match' ? formulaOutside(value, getFieldValue('precursor_formulas')) : null;
                      return outside ? Promise.reject(new Error(outside)) : Promise.resolve();
                    } }),
                  ]}
                  tooltip="Derived from formulas if left blank."
                  extra={<>
                    {mustElements.length ? (
                      <div className="dara-must-tags">
                        <span className="dara-must-label">Must:</span>
                        {mustElements.map(el => (
                          <Tag
                            key={el}
                            color="gold"
                            closable
                            onClose={event => {
                              event.preventDefault();
                              const next = mustElements.filter(item => item !== el);
                              mustElementsRef.current = next;
                              setMustElements(next);
                            }}
                          >
                            <StarFilled style={{ fontSize: 9, marginRight: 3 }} />{el}
                          </Tag>
                        ))}
                      </div>
                    ) : null}
                    {recentElements.length ? <div className="dara-recent">
                      <span className="dara-must-label">Recent:</span>
                      {recentElements.slice(0, 5).map(set => {
                        const apply = () => {
                          form.setFieldsValue({ elements: set.join(', ') });
                          autoElements.current = null;
                          const keptMust = mustElements.filter(el => set.includes(el));
                          mustElementsRef.current = keptMust;
                          setMustElements(keptMust);
                          form.validateFields(['elements']).catch(() => {});
                        };
                        return (
                          <Tag
                            key={set.join()}
                            role="button"
                            tabIndex={0}
                            style={{ cursor: 'pointer' }}
                            onClick={apply}
                            onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); apply(); } }}
                          >
                            {set.join(', ')}
                          </Tag>
                        );
                      })}
                    </div> : null}
                  </>}>
                  <ElementsField
                    onBlur={() => {
                      const value = form.getFieldValue('elements') || '';
                      const { text, symbols } = checkElements(value);
                      if (value.trim() && text !== value) form.setFieldValue('elements', text);
                      if (mustElements.length) {
                        const kept = mustElements.filter(el => symbols.includes(el));
                        if (kept.length !== mustElements.length) {
                          mustElementsRef.current = kept;
                          setMustElements(kept);
                        }
                      }
                    }}
                    picker={
                      <Popover
                        trigger="click"
                        placement="bottomLeft"
                        title="Periodic table"
                        open={periodicOpen}
                        onOpenChange={setPeriodicOpen}
                        content={
                          <PeriodicTablePicker
                            allowed={elementCheck.symbols}
                            required={mustElements}
                            onChange={({ allowed, required }) => {
                              form.setFieldsValue({ elements: allowed.join(', ') });
                              autoElements.current = null;
                              mustElementsRef.current = required;
                              setMustElements(required);
                              form.validateFields(['elements']).catch(() => {});
                            }}
                          />
                        }
                      >
                        <Button icon={<TableOutlined />} aria-haspopup="dialog">Periodic table</Button>
                      </Popover>
                    }
                  />
                </Form.Item>
                {phaseSet ? (
                  <Form.Item label="Phases to refine">
                    {phaseSet.error
                      ? <Alert type="error" showIcon message={phaseSet.error} />
                      : <Alert type="info" showIcon
                        message={phaseSet.phases ? phaseSetLabel(phaseSet.id, phaseSet.phases) : `Loading phases from Task ${phaseSet.id}…`} />}
                    <Button type="link" size="small" style={{ padding: 0, height: 'auto' }} onClick={clearPhaseSet}>Enter formulas instead</Button>
                  </Form.Item>
                ) : (
                  <Form.Item label={FORMULA_LABELS[analysisMode] || 'Expected formulas'}
                    name="precursor_formulas" rules={[{ required: !SEARCH_MODES.includes(analysisMode), message: 'Chemical formulas required.' }]}
                    tooltip="Always included as candidates. Optional amounts for mass balance: 2 TiO2 or TiO2:0.2004g."
                    extra={offeredFormulas ? <span className="dara-recent">From the file name:
                      <Button type="link" size="small" onClick={() => {
                        form.setFieldsValue({ precursor_formulas: offeredFormulas.join(', ') });
                        form.validateFields(['precursor_formulas', 'elements']).catch(() => {});
                      }}>{`Use ${offeredFormulas.join(', ')}`}</Button></span> : null}>
                    <Input placeholder="In2O3, La(OH)3, TiO2" autoComplete="off" />
                  </Form.Item>
                )}
              </div>
              {analysisMode === 'reaction' ? (
                <div className="dara-field-row wide-cells">
                  <Form.Item label="Temperature (°C)" name="temperature" rules={[{ required: true }]}>
                    <InputNumber min={27} max={1727} style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item label="Atmosphere" name="atmosphere">
                    <Select options={[
                      { value: 'air', label: 'Air (open O₂, pO₂ = 0.21 atm)' },
                      { value: 'oxygen', label: 'Oxygen (open O₂, standard state)' },
                      { value: 'inert', label: 'Inert / closed system' },
                      { value: 'vacuum', label: 'Vacuum / closed system' },
                      { value: 'reducing', label: 'Reducing / closed system' },
                    ]} />
                  </Form.Item>
                </div>
              ) : null}
              {searchOnly ? null : <button type="button" className="dara-advanced-toggle" style={{ paddingBottom: 8 }} aria-expanded={standardOpen} aria-controls="dara-standard-body"
                onClick={() => setStandardOpen(open => !open)}>
                <RightOutlined />
                <span>Internal standard (optional)</span>
                <span className="note">For absolute phase amounts</span>
              </button>}
              <div id="dara-standard-body" hidden={searchOnly || !standardOpen}>
                <div className="dara-field-row wide-cells">
                  <Form.Item label="Standard formula" name="standard_formula"
                    rules={[({ getFieldValue }) => ({ validator: (_, value) => (getFieldValue('standard_wt') != null && !(value || '').trim()
                      ? Promise.reject(new Error('Standard formula required.')) : Promise.resolve()) })]}>
                    <AutoComplete placeholder="Si" allowClear options={COMMON_STANDARDS.map(value => ({ value }))} />
                  </Form.Item>
                  <Form.Item label="Added amount (wt% of the mixture)" name="standard_wt" dependencies={['standard_formula']}
                    rules={[({ getFieldValue }) => ({ validator: (_, value) => (!(getFieldValue('standard_formula') || '').trim() ? Promise.resolve()
                      : Number.isFinite(value) && value > 0 && value < 100 ? Promise.resolve()
                        : Promise.reject(new Error('Amount must be 0–100 wt%.'))) })]}>
                    <InputNumber min={0} max={100} step={0.5} style={{ width: '100%' }} placeholder="10" />
                  </Form.Item>
                </div>
              </div>
            </Card>

            <Card name="instrument" title="Instrument & range">
              <Form.Item
                label="Instrument profile"
                extra={selected && !selected.verified && !selected.calibration
                  ? 'Unverified instrument profile — calibrate against a standard before size/strain analysis.'
                  : null}
              >
                <Form.Item name="instrument_profile" noStyle>
                  <Select showSearch optionFilterProp="search" aria-label="Instrument profile" style={{ width: '100%' }}
                    options={instrumentNames.map(name => ({ value: name, search: instrumentLabel(name),
                      label: advanced && fwhmCurves[name] ? <>{instrumentLabel(name)} <span className="dara-dim">(FWHM curve {curveText(fwhmCurves[name])})</span></> : instrumentLabel(name) }))} />
                </Form.Item>
                <div className="dara-instrument-actions">
                  <InstrumentManager buttonLabel="Register profile…" buttonSize="small" onRegistered={profile => {
                    setInstrumentNames(previous => withName(previous, profile.id));
                    setInstrumentDetails(previous => ({ ...previous, [profile.id]: profile }));
                    if (profile.has_sav) setCalibratable(previous => withName(previous, profile.id));
                    form.setFieldsValue({ instrument_profile: profile.id });
                  }} />
                  <CalibrateProfile profile={selectedInstrument} enabled={calibratable.includes(selectedInstrument)}
                    wavelength={watchedWavelengthLab || 'Cu'} onCalibrated={(profile, curve) => {
                      if (curve?.usable) setFwhmCurves(previous => ({ ...previous, [profile.id]: curve }));
                      setInstrumentNames(previous => withName(previous, profile.id));
                      setInstrumentDetails(previous => ({ ...previous, [profile.id]: profile }));
                      setCalibratable(previous => withName(previous, profile.id));
                      // a calibration that failed its checks is saved but only used when picked
                      if (profile.calibration?.passed) form.setFieldsValue({ instrument_profile: profile.id });
                    }} />
                  {advanced && selectedInstrument && selectedInstrument !== 'synchrotron'
                    ? <FwhmCurveButton size="small" profile={selectedInstrument} profileLabel={instrumentLabel(selectedInstrument)}
                      wavelength={watchedWavelengthLab || 'Cu'}
                      onChange={curve => setFwhmCurves(previous => {
                        const { [selectedInstrument]: _, ...rest } = previous;
                        return curve ? { ...rest, [selectedInstrument]: curve } : rest;
                      })} /> : null}
                </div>
              </Form.Item>
              <div className="dara-field-row">
                {!synchrotron ? (
                  <Form.Item label="Radiation" name="wavelength_lab" rules={[{ required: true }]}
                    validateStatus={wavelengthWarning ? 'warning' : undefined}
                    help={wavelengthWarning ? `Wavelength mismatch: file ${wavelengthWarning.recorded}, selected ${wavelengthWarning.chosen}.` : undefined}>
                    <Select options={WAVELENGTHS.map(item => ({ value: item[0], label: `${item[0]} Kα1 (${item[1].toFixed(4)} Å)` }))} />
                  </Form.Item>
                ) : (
                  <Form.Item label="Wavelength (Å)" name="wavelength_sync_a" rules={[{ required: true, message: 'Wavelength in Å, e.g. 0.7293' },
                    { validator: (_, value) => (value == null || value === '' || (/^(\d+\.?\d*|\.\d+)$/.test(String(value).trim()) && Number(value) > 0)
                      ? Promise.resolve() : Promise.reject(new Error('Wavelength in Å above 0, e.g. 0.7293'))) }]}>
                    <Input />
                  </Form.Item>
                )}
                <Form.Item label="Synchrotron" name="synchrotron" valuePropName="checked">
                  <Switch onChange={checked => {
                    setSynchrotron(checked);
                    if (checked) {
                      setPreviousInstrument(form.getFieldValue('instrument_profile'));
                      form.setFieldsValue({ instrument_profile: 'synchrotron' });
                    } else {
                      form.setFieldsValue({ instrument_profile: previousInstrument });
                    }
                  }} />
                </Form.Item>
              </div>
              <div className="dara-field-row wide-cells">
                <Form.Item label="2θ range (°)" tooltip="Defaults to full measured range.">
                  <Space>
                    <Form.Item name="two_theta_min" noStyle><InputNumber min={0} max={180} placeholder="Start" aria-label="Analysis start angle" style={{ width: 96 }} /></Form.Item>
                    <span>to</span>
                    <Form.Item name="two_theta_max" noStyle dependencies={['two_theta_min']}
                      rules={[({ getFieldValue }) => ({ validator: (_, value) => (value != null && getFieldValue('two_theta_min') != null && value <= getFieldValue('two_theta_min')
                        ? Promise.reject(new Error('End angle must exceed start angle.')) : Promise.resolve()) })]}><InputNumber min={0} max={180} placeholder="End" aria-label="Analysis end angle" style={{ width: 96 }} /></Form.Item>
                  </Space>
                </Form.Item>
                <Form.Item label="Excluded 2θ intervals (°)" tooltip="Exclude confirmed holder or artifact peaks.">
                  <Form.List name="excluded_ranges">
                    {(fields, { add, remove }) => (
                      <Space direction="vertical" style={{ width: '100%' }}>
                        {fields.map(field => (
                          <Space key={field.key} align="start">
                            <Form.Item name={[field.name, 0]} dependencies={[['excluded_ranges', field.name, 1]]} style={{ marginBottom: 0 }}
                              rules={[({ getFieldValue }) => ({ validator: (_, value) => (value == null && getFieldValue(['excluded_ranges', field.name, 1]) != null
                                ? Promise.reject(new Error('Start angle required')) : Promise.resolve()) })]}>
                              <InputNumber min={0} max={180} placeholder="Start" aria-label="Excluded interval start" style={{ width: 96 }} />
                            </Form.Item>
                            <span style={{ lineHeight: '32px' }}>to</span>
                            <Form.Item name={[field.name, 1]} dependencies={[['excluded_ranges', field.name, 0]]} style={{ marginBottom: 0 }}
                              rules={[({ getFieldValue }) => ({ validator: (_, value) => {
                                // An empty row is ignored; a half-filled or reversed one is an error.
                                const start = getFieldValue(['excluded_ranges', field.name, 0]);
                                if (value == null) return start != null ? Promise.reject(new Error('End angle required')) : Promise.resolve();
                                return start != null && value <= start ? Promise.reject(new Error('End must exceed start')) : Promise.resolve();
                              } })]}>
                              <InputNumber min={0} max={180} placeholder="End" aria-label="Excluded interval end" style={{ width: 96 }} />
                            </Form.Item>
                            <Button type="text" icon={<MinusCircleOutlined />} onClick={() => remove(field.name)} aria-label="Remove excluded interval" />
                          </Space>
                        ))}
                        <Button type="dashed" icon={<PlusOutlined />} onClick={() => add([null, null])}>Add excluded interval</Button>
                      </Space>
                    )}
                  </Form.List>
                </Form.Item>
              </div>
            </Card>
          </div>

          <div className="dara-submit-side">
            <Card name="run" title="Run">
              <dl className="dara-run-summary">
                <dt>Pattern</dt><dd>{patternSummary}</dd>
                <dt>Mode</dt><dd>{MODE_LABELS[analysisMode] || analysisMode}</dd>
                <dt>Elements</dt><dd>{elementCheck.error ? <span className="invalid">{elementCheck.error}</span>
                  : perFileChemistry ? `From each file name${elementSummary ? `; fallback ${elementSummary}` : ''}`
                  : elementSummary ? `${elementSummary}${mustElements.length ? ` (must: ${mustElements.join(', ')})` : ''}`
                  : missing(formulaSummary || !SEARCH_MODES.includes(analysisMode) ? 'From formulas' : 'Not entered')}</dd>
                {formulaSummary ? <><dt>{FORMULA_LABELS[analysisMode] || 'Formulas'}</dt><dd>{formulaSummary}</dd></> : null}
                <dt>Setup</dt><dd>{instrumentSummary ? <>{instrumentSummary}{' · '}{wavelengthSummary}</> : <>{missing('No instrument')}{' · '}{wavelengthSummary}</>}{rangeSummary ? ` · ${rangeSummary}` : ''}</dd>
              </dl>
              {searchOnly ? null : <EstimateAlert estimate={estimate} loading={estimating} prefilter={watchedPrefilter !== false} />}
              {noDatabase ? <Alert type="warning" showIcon message="COD and MP disabled; only library and uploaded CIFs will be searched." /> : null}
              {seriesMode ? null : <QuickRankingSummary quick={quick} />}
              {quick.shown ? null : msgAlert}
              {/* One primary action per mode. Search-match mode:
                  Search-match (one file) or Identify all (several). Rietveld modes: Run analysis, with
                  search-match as the secondary action. */}
              {searchOnly ? <div className="dara-run-actions single">
                {seriesMode ? <div>
                  <Button type="primary" size="large" block onClick={identifyAll} loading={batch?.running} disabled={!identifyReady}>
                    {`Identify all${seriesCount ? ` (${seriesCount})` : ''}`}
                  </Button>
                  {batchDone || seriesCount < 2 ? <p className="dara-run-action-note">{batchDone
                    ? <>{`${batchDone.filter(entry => entry.state === 'done').length} of ${batchDone.length} identified. `}
                      {!batchSaved ? 'Nothing saved.' : batch.seriesId ? <a href={`/series/?id=${encodeURIComponent(batch.seriesId)}`}>Open in Series</a>
                        : <a href="/results/">Open Results</a>}</>
                    : 'At least 2 files required'}</p> : null}
                </div> : <div>
                  <Button type="primary" size="large" block onClick={openSearchMatch} disabled={!quickReady}>
                    {quick.ranked ? 'Open search-match' : 'Search-match'}
                  </Button>
                  {quickNote ? <p className="dara-run-action-note">{quickNote}</p> : null}
                </div>}
              </div> : <div className={`dara-run-actions${seriesMode ? ' single' : ''}`}>
                {seriesMode ? null : <div>
                  <Button size="large" block onClick={openSearchMatch} disabled={!quickReady}>
                    {quick.ranked ? 'Open search-match' : 'Search-match'}
                  </Button>
                  {quickNote ? <p className="dara-run-action-note">{quickNote}</p> : null}
                </div>}
                <div>
                  <Button type="primary" size="large" block onClick={() => onSubmit()} loading={spinning}
                    // Nothing to analyse yet: no pattern (a rerun reuses the original one) and no series files.
                    disabled={spinning || loadingClone || unreadable || (phaseSet && !phaseSet.phases) || (seriesMode ? !seriesCount : !watchedPattern && !cloneSource)}>
                    {!seriesMode ? 'Run analysis' : grouped ? `Run series${seriesCount ? ` (${seriesCount} files)` : ''}` : `Run analysis (${seriesCount} files)`}
                  </Button>
                </div>
              </div>}
              {submittedTasks.length ? <ul className="dara-run-submitted" aria-label="Submitted from this page">
                {submittedTasks.map(task => <li key={task.id}>
                  {task.count ? <>Submitted: <a href="/results/">{`${task.count} analyses`}</a></>
                    : <>Submitted: <a href={`/task/?id=${task.id}`}>{`Task ${task.id}`}</a>{task.name ? <span className="dara-dim">{` ${task.name}`}</span> : null}</>}
                </li>)}
              </ul> : null}
              {usingRemembered && !cloneSource ? (
                <div className="dara-run-footer">
                  <span>Saved defaults active</span>
                  <Button type="link" size="small" style={{ padding: 0, height: 'auto', fontSize: 'var(--dara-font-12)' }} onClick={resetToDefaults}>Reset</Button>
                </div>
              ) : null}
            </Card>

            <section className="dara-card dara-card-advanced" aria-label="Advanced options">
              <button type="button" className="dara-advanced-toggle" aria-expanded={advancedOpen} aria-controls="dara-advanced-body"
                onClick={() => setAdvancedOpen(open => !open)}>
                <RightOutlined />
                <h2 className="dara-card-title">Advanced</h2>
                {hasAdvancedChanges
                  ? <Tag color="blue" style={{ marginLeft: 'auto', marginRight: 0 }} title={changedAdvanced.join(', ')}>{changedAdvanced.length} changed</Tag>
                  : <span className="note">{searchOnly ? 'Databases, library CIFs' : 'Databases, limits, refinement, extra CIFs'}</span>}
              </button>
              <div id="dara-advanced-body" className="dara-advanced-body" hidden={!advancedOpen}>
                <Form.Item label="Reference databases">
                  <Space wrap size={[16, 8]}>
                    <span><Form.Item name="use_cod" valuePropName="checked" noStyle>
                      <Switch checkedChildren="COD" unCheckedChildren="COD" />
                    </Form.Item><span style={{ marginLeft: 8 }}>experimental</span></span>
                    <span><Form.Item name="use_mp" valuePropName="checked" noStyle>
                      <Switch checkedChildren="MP" unCheckedChildren="MP" />
                    </Form.Item><span style={{ marginLeft: 8 }}>computed supplement</span></span>
                    <MpKeyStatus />
                    <StructureLibrary />
                  </Space>
                </Form.Item>
                <div className="dara-field-row">
                  <Form.Item label="MP E-hull cutoff (eV/atom)" name="mp_e_hull_cutoff" tooltip="Maximum energy above hull for MP structures.">
                    <InputNumber min={0} max={1} step={0.01} style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item label="Maximum MP structures" name="max_mp_structures">
                    <InputNumber min={1} max={1000} style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item label="Reference screening limit (s)" name="screening_timeout_s" hidden={searchOnly}>
                    <InputNumber min={60} max={1200} step={30} placeholder="1200" style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item label="Maximum analysis time (min)" name="max_analysis_minutes" hidden={searchOnly}
                    tooltip="Stops search at limit and returns best partial result.">
                    <InputNumber min={5} max={720} placeholder="No limit" style={{ width: '100%' }} />
                  </Form.Item>
                </div>
                <Form.Item label="Candidate pre-filter" name="candidate_prefilter" valuePropName="checked" hidden={searchOnly}
                  tooltip="Skip references whose strongest peaks are absent.">
                  <Switch />
                </Form.Item>
                {searchOnly ? null : <RefinementControlsEditor bare value={refinementControls} onChange={setRefinementControls} />}
                {cloneSource?.additional_cif_count > 0 && !searchOnly ? (
                  <Form.Item label={`Reuse ${cloneSource.additional_cif_count} saved reference CIFs`} name="reuse_additional_cifs" valuePropName="checked">
                    <Switch />
                  </Form.Item>
                ) : null}
                <ReferenceLibraryField library={library} />
                <Form.Item label="Additional reference CIFs" name="additional_phases" valuePropName="fileList" getValueFromEvent={event => event?.fileList} hidden={searchOnly}>
                  <Upload beforeUpload={() => false} multiple accept=".cif">
                    <Button icon={<UploadOutlined />}>Select CIF files</Button>
                  </Upload>
                </Form.Item>
              </div>
            </section>
          </div>
        </Form>
      </Container>
    </Layout>
  );
}

// Every navigation to this page (the header's DARA logo or Submit link, also while already here) mounts a
// fresh form: no file, chemistry, search-match or batch carries over; the per-browser remembered
// settings apply again. The quick ranking's own history entries keep the key, so Back does not reset it.
export default function SubmitPage({ location }) {
  return <Submission key={location?.key || 'initial'} />;
}
