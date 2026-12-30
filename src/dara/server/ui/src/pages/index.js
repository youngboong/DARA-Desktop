import React, { useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import Layout from '../components/Layout';
import { Alert, AutoComplete, Button, Checkbox, Form, Input, InputNumber, message, Modal, Popover, Radio, Select, Space, Switch, Table, Tag, Tooltip, Upload } from 'antd';
import { CloseOutlined, FileOutlined, PlusOutlined, RightOutlined, TableOutlined, UploadOutlined } from '@ant-design/icons';
import { CrispMinusIcon, CrispQuestionIcon, CrispWarningIcon } from '../components/CrispIcons';
import { CalibrateProfile, DEFAULT_CONTROLS, InstrumentManager, RefinementControlsEditor } from '../components/PracticalControls';
import { qualityAlertItems, wavelengthMismatch } from '../components/dataQuality.mjs';
import { MpKeyStatus, ReferenceLibraryField, useReferenceLibrary } from '../components/ReferenceLibrary';
import { MAX_SERIES_FILES, seriesPreviewRows } from '../components/seriesTrends.mjs';
import { COMMON_STANDARDS } from '../components/InternalStandardCard';
import { FwhmCurveButton } from '../components/InstrumentFwhmCurve';
import { intervalProblem } from '../components/backgroundAnchors.mjs';
import { curveText } from '../components/instrumentCurve.mjs';
import {
  advancedChanges, batchKept, batchName, batchRowView, checkElements, forgetRemembered, hexId, limiter, previewShape, readRecentElements, readRemembered,
  fileChemistryPlan, newestCalibration, rangeError, rangeSummaryText, rememberElements, runAfterSuccess, setKey, submitLeave, tabLeavesStops, tabStops, writeRemembered,
  clonedChemistry, formulaElements, formulaSymbols, keptRequired, mustRequest, pickerChemistry,
  detailMessage, formulaError, normalizeNewControls, readFailure,
} from '../components/submitHelpers.mjs';
import UploadButton, { openUploadOnSpace } from '../components/UploadButton';
import { phaseSetIdFromSearch, phaseSetLabel, withoutPhaseSet } from '../components/knownPhases.mjs';
// explicit .js: on case-insensitive disks webpack would resolve quickRanking.mjs / structureLibrary.mjs first
import QuickRankingWorkspace, { QuickRankingSummary, useQuickRanking } from '../components/QuickRanking.js';
import { NO_ANSWER, REACTION_TEMPERATURE, elementsMeta, inspectedTemperature, statusFailureText } from '../components/quickRanking.mjs';
import PeriodicTablePicker from '../components/PeriodicTablePicker.js';
import StructureLibrary from '../components/StructureLibrary.js';
import { setLeaveGuard } from '../components/leaveGuard.mjs';
import { GuardedLink } from '../components/HeaderMenu';
import { MiddleText } from '../components/ResultColumns';

const URL = process.env.NODE_ENV === 'production' ? '/api' : 'http://localhost:8001/api';
const { confirm } = Modal;
const { Dragger } = Upload;

// Layout: cards with labels above the inputs. From WIDE_LAYOUT px the form splits into a main
// column (sample, chemistry, instrument, advanced) and a sticky side column (run card);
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
    border: 1px solid var(--dara-border-subtle);
    border-radius: var(--dara-radius-md, var(--dara-radius));
    box-shadow: var(--dara-shadow-card, none);
    padding: 14px 18px 16px;
  }
  .dara-card > :last-child { margin-bottom: 0; }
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
  /* Flat inlaid drop zone inside Sample & pattern so it never reads as a nested card. */
  .dara-card .ant-upload.ant-upload-drag {
    background: var(--dara-ground);
    border: 1px dashed var(--dara-border-strong);
    border-radius: var(--dara-radius) !important;
    transition: border-color 0.14s ease, background-color 0.14s ease;
  }
  .dara-card .ant-upload.ant-upload-drag:not(.ant-upload-disabled):hover {
    border-color: var(--dara-accent);
    background: var(--dara-accent-bg);
  }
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
  /* Elements: the input gives way, the Periodic table button stays on its row (two fields side by side at 1366 px). */
  .dara-inline.nowrap { flex-wrap: nowrap; }
  .dara-inline.nowrap > .ant-btn { flex: none; }
  .dara-instrument-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 8px; }
  .dara-instrument-actions .ant-btn {
    height: 26px; padding: 0 10px; font-size: var(--dara-font-12);
    background: var(--dara-btn-bg); border-color: transparent; color: var(--dara-text-secondary);
  }
  .dara-instrument-actions .ant-btn:not([disabled]):hover,
  .dara-instrument-actions .ant-btn:not([disabled]):focus {
    background: var(--dara-btn-hover); border-color: transparent; color: var(--dara-accent-hover);
  }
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
  .dara-batch-ok { color: var(--dara-text); }
  .dara-batch-fail { color: var(--dara-fail); }
  .dara-batch-wait { color: var(--dara-text-secondary); }
  /* antd's warning text (#faad14) is too light on white: the review tone carries it. */
  .ant-form-item-explain-warning { color: var(--dara-review); }
  .dara-run-submitted { margin: 0; padding: 0 0 10px; list-style: none; font-size: var(--dara-font-13); color: var(--dara-text-secondary); }
  .dara-run-submitted li + li { margin-top: 2px; }
  .dara-file-row {
    display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-height: 36px; padding: 4px 8px 4px 12px;
    background: var(--dara-surface-sunken); border: 1px solid var(--dara-border); border-radius: var(--dara-radius);
    transition: border-color 0.15s, background-color 0.15s;
  }
  .dara-file-row.is-dragover { border-color: var(--dara-accent); background: var(--dara-surface); }
  .dara-file-row .name { flex: 1 1 160px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dara-file-row .meta { color: var(--dara-text-secondary); font-size: var(--dara-font-12); white-space: nowrap; }
  .dara-pattern-strip {
    border: 1px solid var(--dara-border); border-radius: var(--dara-radius); overflow: hidden;
    background: var(--dara-surface-sunken); transition: border-color 0.15s, background-color 0.15s;
  }
  .dara-pattern-strip.is-dragover { border-color: var(--dara-accent); background: var(--dara-surface); }
  .dara-pattern-strip .dara-file-row { border: 0; border-radius: 0; background: transparent; flex-wrap: nowrap; }
  .dara-pattern-strip-preview { border-top: 1px solid var(--dara-border); background: var(--dara-surface); }
  .dara-pattern-preview { display: block; width: 100%; height: 80px; margin-top: 8px; border: 1px solid var(--dara-border); border-radius: var(--dara-radius); background: var(--dara-surface); }
  .dara-pattern-strip .dara-pattern-preview { margin-top: 0; border: 0; border-radius: 0; }
  .dara-series-bar { margin-top: 8px; display: flex; align-items: center; gap: 12px; font-size: var(--dara-font-13); }
  .dara-excluded-row .ant-form-item-explain { display: none; }
  .dara-excluded-error { color: var(--dara-fail); font-size: var(--dara-font-12); line-height: 1.5; margin-top: 2px; }
  .dara-pattern-preview path { fill: none; stroke: var(--dara-text-secondary); stroke-width: 1; vector-effect: non-scaling-stroke; }
  .dara-pattern-preview rect { fill: var(--dara-surface-sunken); }
  .dara-pattern-preview rect.dara-preview-drag { fill: rgba(63, 108, 143, 0.22); stroke: var(--dara-accent); stroke-width: 1; vector-effect: non-scaling-stroke; }
  .dara-pattern-preview rect.dara-preview-drag-exclude { fill: rgba(181, 72, 42, 0.22); stroke: var(--dara-mark); stroke-width: 1; vector-effect: non-scaling-stroke; }
  .dara-pattern-preview-wrap { position: relative; user-select: none; }
  .dara-pattern-preview-readout { position: absolute; top: 4px; right: 6px; background: #1c1f1d; color: #f7f8f5; font-size: 12px; font-variant-numeric: tabular-nums; padding: 1px 6px; border-radius: 3px; pointer-events: none; }
  .dara-pattern-preview-bar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px 8px; margin-top: 4px; font-size: var(--dara-font-12); color: var(--dara-text-secondary); }
  .dara-pattern-preview-axis { position: relative; display: flex; justify-content: space-between; color: var(--dara-text-secondary); font-size: var(--dara-font-12); font-variant-numeric: tabular-nums; }
  .dara-pattern-preview-axis .tick { position: absolute; top: 0; transform: translateX(-50%); }
  .dara-pattern-preview-axis .tick::before { content: ''; position: absolute; left: 50%; top: -5px; height: 4px; border-left: 1px solid var(--dara-border-strong); }
  .dara-recent { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-top: 4px; }
  .dara-recent .ant-tag { margin: 0; line-height: 18px; font-size: var(--dara-font-12); }
  .dara-recent .ant-btn-link { height: auto; padding: 0 4px; }
  .dara-must-tags { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-top: 4px; }
  .dara-must-tags .ant-tag { margin: 0; line-height: 18px; font-size: var(--dara-font-12); }
  /* A required element looks like its cell in the periodic table; clicking the chip removes the required mark. */
  .dara-must-tags .ant-tag.is-required { border-color: var(--dara-accent); background: var(--dara-accent); color: var(--dara-surface); cursor: pointer; }
  .dara-must-tags .ant-tag.is-required:hover { border-color: var(--dara-accent-hover); background: var(--dara-accent-hover); }
  .dara-must-label { color: var(--dara-text-secondary); font-size: var(--dara-font-12); }
  .dara-qr-summary {
    display: flex; align-items: flex-start; justify-content: space-between; gap: 12px;
    margin: 0 0 12px; padding: 8px 12px;
    background: var(--dara-surface-sunken); border: 1px solid var(--dara-border); border-radius: var(--dara-radius);
  }
  .dara-qr-summary-meta { color: var(--dara-text-secondary); font-size: var(--dara-font-12); }
  .dara-advanced-toggle {
    display: flex; align-items: center; gap: 8px; width: 100%;
    margin: 0; padding: 0; border: 0; background: none; cursor: pointer; text-align: left;
  }
  .dara-advanced-toggle .anticon { transition: transform 0.2s; color: var(--dara-text-hint); font-size: var(--dara-font-12); }
  .dara-advanced-toggle[aria-expanded='true'] .anticon { transform: rotate(90deg); }
  .dara-advanced-toggle .dara-card-title { margin: 0; }
  .dara-advanced-toggle .note { margin-left: auto; color: var(--dara-text-hint); font-size: var(--dara-font-12); }
  /* The changed settings by name: the text gives way to the title, the end is cut. */
  .dara-advanced-toggle .note.changed { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dara-text); }
  .dara-mode-radio { display: flex; }
  .dara-mode-radio .ant-radio-button-wrapper { flex: 1 1 auto; text-align: center; }
  .dara-advanced-body { margin-top: 12px; }
  .dara-advanced-body[hidden] { display: none; }
  /* Field help is a button in the label: Tab reaches it and its text opens on focus. */
  .ant-form-item-label > label .ant-form-item-tooltip {
    display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px;
    margin-inline-start: 2px; padding: 0; border: 0; border-radius: var(--dara-radius); background: none;
    color: var(--dara-text-hint); font-size: var(--dara-font-14); line-height: 1; cursor: help;
  }
  .ant-form-item-label > label .ant-form-item-tooltip:hover { color: var(--dara-text); }
  /* Files table: the name takes the free width; what else a row says is small print under it. */
  .dara-files-instrument { margin-left: 12px; font-weight: 400; font-size: var(--dara-font-12); color: var(--dara-text-secondary); }
  .dara-file-sub { display: block; font-size: var(--dara-font-12); color: var(--dara-text-hint); overflow-wrap: anywhere; }
  .dara-file-sub.note { color: var(--dara-review); }
  @media (min-width: ${WIDE_LAYOUT}px) {
    max-width: ${PAGE_MAX_WIDTH}px;
    .dara-submit-layout {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 340px;
      gap: 20px;
      align-items: start;
    }
    .dara-submit-main, .dara-submit-side { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
    /* The run card stays in view while the main column scrolls; a side column taller than the
       window scrolls with the page (no nested scroll area). */
    .dara-submit-side { position: sticky; top: 16px; }
    .dara-card-run { order: 0; }
  }
  @media (min-width: 1440px) {
    .dara-submit-layout {
      grid-template-columns: minmax(0, 1fr) 360px;
    }
  }
`;

// Modes carry the name of their method, the words an XRD analyst already uses.
const MODE_LABELS = {
  search_match: 'Search-match', elemental: 'Rietveld phase search', known_mixture: 'Known-phase refinement', reaction: 'Reaction check',
};
const DEFAULT_MODE = 'search_match';
// What each mode gives: one line each, so the fields below keep their place.
const MODE_NOTES = {
  search_match: 'Ranks database phases against peaks (no wt% amounts).',
  elemental: 'Finds phases and their wt% amounts.',
  known_mixture: 'Refines only the listed phases.',
  reaction: 'Fits phases predicted from the precursors.',
};
// One name per field; the formula list changes its name with the mode.
const FORMULA_LABELS = { search_match: 'Expected formulas', elemental: 'Expected formulas', known_mixture: 'Phases to refine', reaction: 'Precursors' };
const FORMULA_REQUIRED = { known_mixture: 'Add at least one phase to refine.', reaction: 'Add at least one precursor.' };
// What the run does with the listed formulas (src/dara/jobs.py); amounts feed the mass balance of a Rietveld result.
const FORMULA_AMOUNTS = 'Optional amounts for mass balance: 2 TiO2 or TiO2:0.2004g.';
const FORMULA_HELP = {
  search_match: 'Always included as candidates.',
  elemental: `Always included as candidates. ${FORMULA_AMOUNTS}`,
  known_mixture: `The phases that are refined. ${FORMULA_AMOUNTS}`,
  reaction: `The candidate phases are predicted from these precursors. ${FORMULA_AMOUNTS}`,
};
// Modes that search the element system (elements, or formulas to derive them from).
const SEARCH_MODES = ['search_match', 'elemental'];
const PATTERN_ACCEPT = '.xy,.xye,.xrdml,.raw,.rasx,.txt,.scn,.ras,.brml,.csv,.dat,.asc';
// The server tells only air and oxygen from a closed system: one option for it, shown for the older stored values too.
const ATMOSPHERES = [['air', 'Air'], ['oxygen', 'Oxygen'], ['inert', 'Closed system (inert, vacuum or reducing gas)']];
const closedSystem = value => (['vacuum', 'reducing'].includes(value) ? 'inert' : value);
const filesText = count => `${count} ${count === 1 ? 'file' : 'files'}`;
// The rule of src/dara/series.py, for the analyst who names the files.
const SERIES_NAMING = 'Series variable is parsed from filenames as a number with its unit (e.g. sample_300C.xrdml).';

// A field's help as a button in its label: Tab reaches it, its text opens on hover/focus, is the
// button's description, and closes on Escape without moving focus.
const FieldHelpButton = React.forwardRef(function FieldHelpButton({ label, text, id, className }, ref) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = event => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen(false);
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open]);
  return (
    <Tooltip ref={ref} title={text} trigger={['hover', 'focus']} open={open} onOpenChange={setOpen}>
      <button type="button" className={className} aria-label={`Help: ${label}`} aria-describedby={id}>
        <CrispQuestionIcon aria-hidden="true" /><span id={id} hidden>{text}</span>
      </button>
    </Tooltip>
  );
});
const fieldHelp = (label, title) => {
  const id = `dara-help-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  return { title: null, icon: <FieldHelpButton label={label} text={title} id={id} /> };
};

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
function SeriesPatternInput({ fileList = [], count = fileList.length, onChange, grouped, onToggleGrouped, onClear, disabled = false }) {
  const [dragOver, setDragOver] = useState(false);
  if (fileList.length > 0) {
    const appendDropped = event => {
      event.preventDefault();
      setDragOver(false);
      if (disabled) return;
      const dropped = [...(event.dataTransfer?.files || [])];
      if (!dropped.length) return;
      const wrapped = dropped.map((file, index) => ({
        uid: file.uid || `drop-${Date.now()}-${index}`,
        name: file.name,
        size: file.size,
        type: file.type,
        lastModified: file.lastModified,
        originFileObj: file,
      }));
      onChange?.({ fileList: [...fileList, ...wrapped] });
    };
    return (
      <div
        className={`dara-file-row${dragOver ? ' is-dragover' : ''}`}
        onDragOver={event => {
          if (!disabled && event.dataTransfer?.types?.includes('Files')) {
            event.preventDefault();
            setDragOver(true);
          }
        }}
        onDragLeave={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) setDragOver(false);
        }}
        onDrop={appendDropped}
      >
        <FileOutlined aria-hidden="true" />
        <span className="name">
          {`${filesText(count)}${grouped ? ' (series)' : ''}`}
        </span>
        <Checkbox checked={grouped} disabled={disabled} onChange={event => onToggleGrouped?.(event.target.checked)}>
          Group as series
        </Checkbox>
        <UploadButton multiple maxCount={MAX_SERIES_FILES} fileList={fileList} showUploadList={false}
          beforeUpload={() => false} onChange={onChange} accept={PATTERN_ACCEPT}
          size="small" icon={<PlusOutlined aria-hidden="true" />} disabled={disabled || fileList.length >= MAX_SERIES_FILES}>
          Add more files…
        </UploadButton>
        {onClear ? <Button size="small" disabled={disabled} onClick={onClear}>Clear</Button> : null}
      </div>
    );
  }
  return (
    <div>
      <Dragger multiple maxCount={MAX_SERIES_FILES} fileList={fileList} beforeUpload={() => false}
        onChange={onChange} showUploadList={false} accept={PATTERN_ACCEPT} disabled={disabled}>
        <p className="ant-upload-drag-icon"><UploadOutlined aria-hidden="true" /></p>
        <p className="ant-upload-text">{grouped ? 'Drop or select series patterns' : 'Add XRD patterns'}</p>
        <p className="ant-upload-hint">2–{MAX_SERIES_FILES} files (same format and acquisition settings)</p>
      </Dragger>
      <div className="dara-series-bar">
        <Checkbox checked={grouped} disabled={disabled} onChange={event => onToggleGrouped?.(event.target.checked)}>
          Group as series
        </Checkbox>
        {onClear ? <Button size="small" disabled={disabled} onClick={onClear}>Back to single pattern</Button> : null}
      </div>
    </div>
  );
}

/** Controlled Elements text input paired with the inline Periodic table Popover button. */
// `aria-label`: its own name (the label's help button would be read as part of it).
const ElementsField = React.forwardRef(function ElementsField({ id, value, onChange, onBlur, picker, 'aria-label': ariaLabel }, ref) {
  return (
    <div className="dara-inline nowrap">
      <Input
        ref={ref}
        id={id}
        aria-label={ariaLabel}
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
});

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
  if (!symbols.length || formulaError(formulas)) return null; // a symbol that is no element is reported at the formulas
  const found = (formulas || '').split(',').map(item => item.trim()).filter(Boolean)
    .map(formula => [formula, formulaSymbols(formula).filter(symbol => !symbols.includes(symbol))])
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
// The candidate count of an estimate: one number for the Run card and the confirmation.
const candidateCount = (estimate, prefilter) => {
  const candidates = estimate?.candidates || {};
  return prefilter && candidates.prefilter_expected_after != null ? candidates.prefilter_expected_after : candidates.expected_after_dedup;
};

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
    message = `~${candidateCount(estimate, prefilter)} candidate structures`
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

/** The scan of the chosen file, as HighScore, Jade and Match! show it on opening; drag sets 2θ range or excludes. */
function PatternPreview({ points, start, end, excluded, onRangeChange, onAddExcluded, onRemoveExcluded, onResetRange }) {
  const svgRef = React.useRef(null);
  const [drag, setDrag] = React.useState(null);
  const [dragMode, setDragMode] = React.useState('range');
  const shape = previewShape(points, { width: 600, height: 80, start, end, excluded });
  if (!shape) return null;

  const angleAt = clientX => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || !rect.width) return shape.lo;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return Number((shape.lo + ratio * (shape.hi - shape.lo)).toFixed(2));
  };
  const onPointerDown = event => {
    if (event.button !== 0 || (!onRangeChange && !onAddExcluded)) return;
    const exclude = (dragMode === 'exclude' || Boolean(event.shiftKey)) && Boolean(onAddExcluded);
    if (!exclude && !onRangeChange) return;
    const a = angleAt(event.clientX);
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDrag({ a, b: a, exclude });
  };
  const onPointerMove = event => {
    if (!drag) return;
    setDrag(prev => (prev ? { ...prev, b: angleAt(event.clientX) } : null));
  };
  const onPointerUp = event => {
    if (!drag) return;
    const { a, b, exclude } = drag;
    setDrag(null);
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    if (hi - lo < 0.2) return;
    if (exclude) onAddExcluded?.([lo, hi]);
    else onRangeChange?.(lo, hi);
  };
  const dragX = drag ? ((Math.min(drag.a, drag.b) - shape.lo) / (shape.hi - shape.lo || 1)) * 600 : 0;
  const dragW = drag ? ((Math.abs(drag.b - drag.a)) / (shape.hi - shape.lo || 1)) * 600 : 0;
  const excludedItems = (excluded || [])
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => Array.isArray(r) && r[0] != null && r[1] != null && Number.isFinite(Number(r[0])) && Number.isFinite(Number(r[1])) && Number(r[1]) > Number(r[0]));
  const hasRange = start != null || end != null || excludedItems.length > 0;

  return <div className="dara-pattern-preview-wrap">
    <svg ref={svgRef} className="dara-pattern-preview" viewBox="0 0 600 80" preserveAspectRatio="none" shapeRendering="geometricPrecision" role="img"
      style={{ cursor: onRangeChange || onAddExcluded ? 'crosshair' : 'default' }}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => setDrag(null)}
      aria-label={`Measured pattern from ${shape.lo.toFixed(1)} to ${shape.hi.toFixed(1)} degrees 2θ`}>
      {shape.shades.map(item => <rect key={item.x} x={item.x} y={0} width={item.width} height={80} />)}
      <path d={shape.d} vectorEffect="non-scaling-stroke" />
      {drag && dragW > 0 ? (
        <rect className={drag.exclude ? 'dara-preview-drag-exclude' : 'dara-preview-drag'} x={dragX} y={0} width={dragW} height={80} />
      ) : null}
    </svg>
    {drag && Math.abs(drag.b - drag.a) >= 0.05 ? (
      <span className="dara-pattern-preview-readout">
        {`${drag.exclude ? 'Exclude' : 'Range'} ${Math.min(drag.a, drag.b).toFixed(2)}–${Math.max(drag.a, drag.b).toFixed(2)}°`}
      </span>
    ) : null}
    <div className="dara-pattern-preview-axis" aria-hidden="true">
      <span>{`2θ ${shape.lo.toFixed(1)}°`}</span>
      {shape.ticks.map(tick => <span key={tick.value} className="tick" style={{ left: `${(tick.at * 100).toFixed(2)}%` }}>{`${tick.value}°`}</span>)}
      <span>{`${shape.hi.toFixed(1)}°`}</span>
    </div>
    {(onRangeChange || onAddExcluded) ? (
      <div className="dara-pattern-preview-bar">
        <Space size={6} wrap align="center">
          {onRangeChange && onAddExcluded ? (
            <Radio.Group size="small" optionType="button" value={dragMode}
              onChange={e => setDragMode(e.target.value)}
              options={[{ value: 'range', label: 'Range' }, { value: 'exclude', label: 'Exclude' }]} />
          ) : null}
          <span>{dragMode === 'exclude' && onAddExcluded ? 'drag to exclude' : 'drag to set 2θ'}</span>
          {excludedItems.map(({ r, i }) => (
            <Tag key={i} closable style={{ marginInlineEnd: 0 }} onClose={e => { e.preventDefault(); onRemoveExcluded?.(i); }}>
              {`${Number(r[0]).toFixed(1)}–${Number(r[1]).toFixed(1)}°`}
            </Tag>
          ))}
        </Space>
        {hasRange ? <Button type="link" size="small" style={{ padding: 0, height: 'auto', fontSize: 'var(--dara-font-12)' }} onClick={onResetRange}>Reset range</Button> : null}
      </div>
    ) : null}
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
  const defaultUserRef = useRef('');
  const loadingCloneRef = useRef(false);
  const [patternDragOver, setPatternDragOver] = useState(false);
  const [refinementControls, setRefinementControls] = useState(DEFAULT_CONTROLS);
  const selectedInstrument = Form.useWatch('instrument_profile', form);
  const [patternInspection, setPatternInspection] = useState(null);
  const [inspectingPattern, setInspectingPattern] = useState(false);
  const inspectionSequence = useRef(0);
  const autoElements = useRef(null);
  const autoFormulas = useRef(null); // formulas filled from the file name, cleared with the file
  const temperatureTyped = useRef(false); // a temperature the analyst typed wins over the file's (inspectedTemperature)
  const [msg, setMsg] = useState(null);
  const [spinning, setSpinning] = useState(false);
  const submitting = useRef(false); // a second click while the first submission is on its way does nothing
  const leaving = useRef(false); // set before the page opens a task, so the leave warning stays quiet
  const leave = url => { leaving.current = true; window.location.href = url; };
  const [submittedTasks, setSubmittedTasks] = useState([]); // [{id, name}] of this page, newest first
  const [recentElements, setRecentElements] = useState([]);
  // Entered elements are allowed in search-match candidates; only elements explicitly marked here are required.
  const [requiredElements, setRequiredElements] = useState([]);
  const requiredRef = useRef(requiredElements);
  requiredRef.current = requiredElements;
  const setRequired = next => {
    requiredRef.current = next;
    setRequiredElements(next);
  };
  const mustElementsRef = useRef([]); // the derived required elements, set below
  const [periodicOpen, setPeriodicOpen] = useState(false);
  const periodicButton = useRef(null);
  const requiredRow = useRef(null);
  // Escape in the periodic table: closed, and the keyboard is back on its button.
  const closePeriodic = () => { setPeriodicOpen(false); periodicButton.current?.focus(); };
  // Clicking a Required chip removes its required mark while keeping the element selected.
  const unrequireElement = (symbol, byKey = false) => {
    setRequired(requiredRef.current.filter(item => item !== symbol));
    if (byKey) setTimeout(() => (requiredRow.current?.querySelector('.ant-tag') || periodicButton.current)?.focus(), 0);
  };
  const [sequentialSeries, setSequentialSeries] = useState(false);
  const [cloneSource, setCloneSource] = useState(null);
  const [phaseSet, setPhaseSet] = useState(null); // {id, phases: [{formula, spacegroup}] | null, error?}
  const [usingRemembered, setUsingRemembered] = useState(false);
  const browserStorage = () => (typeof window === 'undefined' ? null : window.localStorage);
  // Settings from the last submission in this browser (user, modes, databases, limits, instrument).
  const applyRemembered = saved => {
    if (!saved) return false;
    const fields = { ...saved.fields };
    if (fields.atmosphere) fields.atmosphere = closedSystem(fields.atmosphere);
    // The switch is the one control for synchrotron: settings saved with only one of the two follow it.
    const sync = Boolean(fields.synchrotron) || fields.instrument_profile === 'synchrotron';
    if (sync) {
      if (fields.instrument_profile && fields.instrument_profile !== 'synchrotron') setPreviousInstrument(fields.instrument_profile);
      Object.assign(fields, { synchrotron: true, instrument_profile: 'synchrotron' });
    }
    form.setFieldsValue(fields);
    setAnalysisMode(saved.fields.analysis_mode ?? DEFAULT_MODE);
    setSynchrotron(sync);
    if (saved.controls) setRefinementControls(normalizeNewControls(saved.controls));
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
      if (defaultUserRef.current) form.setFieldsValue({ user: defaultUserRef.current });
      setAnalysisMode(DEFAULT_MODE);
      setSynchrotron(false);
      setRefinementControls(DEFAULT_CONTROLS);
      setUsingRemembered(false);
      setRequired([]);
      setSequentialSeries(false);
      autoElements.current = null;
      autoFormulas.current = null;
      temperatureTyped.current = false;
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
  const autoSeriesName = useRef(null); // the series name the page filled in; a typed one is kept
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
  // Shown on the Run card when set: Reaction check conditions and the internal standard.
  const watchedTemperature = Form.useWatch('temperature', form);
  const watchedAtmosphere = Form.useWatch('atmosphere', form);
  const watchedStandard = Form.useWatch('standard_formula', form);
  const watchedStandardWt = Form.useWatch('standard_wt', form);
  const elementCheck = checkElements(watchedElements);
  // Elements left blank: a search-match runs with those of the formulas; none are required unless marked.
  const usedElements = elementCheck.symbols.length ? elementCheck.symbols : formulaElements(watchedPrecursors);
  const requiredShown = keptRequired(requiredElements, elementCheck.symbols);
  const mustElements = keptRequired(requiredElements, usedElements);
  mustElementsRef.current = mustElements;
  useEffect(() => { setRecentElements(readRecentElements(browserStorage())); }, []);

  // Advanced options are collapsed unless one of them differs from its default (remembered
  // settings, a cloned task, or a validation error there); the card never closes by itself.
  // Options a search-match does not use (hidden in that mode) are not counted as changed there.
  const rietveldOnly = value => (analysisMode === 'search_match' ? undefined : value);
  // The pre-filter screens a search for phases: Known-phase refinement runs every listed phase.
  const prefilterUsed = !['search_match', 'known_mixture'].includes(analysisMode);
  const changedAdvanced = advancedChanges({
    use_cod: watchedUseCod, use_mp: watchedUseMp, mp_e_hull_cutoff: watchedEHull, max_mp_structures: watchedMaxMp,
    candidate_prefilter: prefilterUsed ? watchedPrefilter : undefined, screening_timeout_s: rietveldOnly(watchedScreening),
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
        const serverDefaultUser = typeof data.default_user === 'string' ? data.default_user.trim() : '';
        defaultUserRef.current = serverDefaultUser;
        if (serverDefaultUser && !loadingCloneRef.current && !(form.getFieldValue('user') || '').trim()) {
          form.setFieldsValue({ user: serverDefaultUser });
        }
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
    if (mode === 'search_match' || elementError || formulaError(watchedPrecursors) || (mode === 'elemental' && !elementSymbols.length && !precursorList.length) || (mode !== 'elemental' && !precursorList.length)) {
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
          // Known-phase refinement runs every listed phase: the run never pre-filters it (src/dara/search/prefilter.py).
          candidate_prefilter: mode !== 'known_mixture' && watchedPrefilter !== false,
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
      .catch(() => { throw new Error(NO_ANSWER); })
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(statusFailureText(response.status, data.detail, `Loading the phases of Task ${id}`));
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
    loadingCloneRef.current = true;
    setLoadingClone(true);
    fetch(`${URL}/task/${sourceId}/rerun-settings`)
      .catch(() => { throw new Error(NO_ANSWER); })
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(statusFailureText(response.status, data.detail, `Loading the settings of Task ${sourceId}`));
        return data;
      })
      .then(data => {
        if (!active) return;
        const settings = data.settings;
        // A rerun of a task that reused a phase set refines the same stored structures, not the formulas.
        // (Not when it is opened for its search-match: that ranks the database again.)
        if (data.phase_set?.length && new URLSearchParams(window.location.search).get('search') !== '1') setPhaseSet({ id: settings.phase_set_from ?? data.source_task_id, phases: data.phase_set, stored: true });
        // A synchrotron wavelength (a number, in nm) or the synchrotron profile sets the one switch; the profile follows it.
        const numeric = typeof settings.wavelength === 'number';
        const isSync = numeric || settings.instrument_profile === 'synchrotron';
        form.setFieldsValue({
          ...settings,
          user: (settings.user || '').trim() || defaultUserRef.current || undefined,
          ...(settings.atmosphere ? { atmosphere: closedSystem(settings.atmosphere) } : {}),
          ...(isSync ? { instrument_profile: 'synchrotron' } : {}),
          elements: (settings.elements || []).join(', '),
          precursor_formulas: (settings.precursor_formulas || []).join(', '),
          synchrotron: isSync,
          wavelength_sync_a: numeric ? String(Number((Number(settings.wavelength) * 10).toPrecision(8))) : undefined,
          wavelength_lab: numeric ? 'Cu' : settings.wavelength,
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
        const reviewSearch = new URLSearchParams(window.location.search).get('search') === '1';
        const searchAgain = identification || reviewSearch;
        const mode = searchAgain ? 'search_match' : settings.analysis_mode;
        if (searchAgain) form.setFieldsValue({ analysis_mode: mode });
        setAnalysisMode(mode);
        setSynchrotron(isSync);
        if (settings.instrument_profile && settings.instrument_profile !== 'synchrotron') setPreviousInstrument(settings.instrument_profile);
        const cloned = clonedChemistry(settings);
        setRequired(cloned.required);
        setCloneSource(data);
        if (!searchAgain) return null;
        const reopen = { selected: settings.reference_ids || [], background: settings.background || null, theoretical: settings.include_theoretical };
        // The saved phases' formulas name one that the new ranking cannot bring back ("Not restored: MnO2 (COD …)");
        // the settings count as loading until then.
        return fetch(`${URL}/task/${sourceId}`).then(response => (response.ok ? response.json() : null)).catch(() => null)
          .then(task => {
            if (!active) return;
            const formulas = Object.fromEntries((task?.phases || []).filter(phase => phase.source && phase.formula).map(phase => [phase.source, phase.formula]));
            setReopenSearch({ ...reopen, formulas });
          });
      })
      .catch(error => { if (active) setMsg(String(error.message || error)); })
      .finally(() => {
        loadingCloneRef.current = false;
        if (active) setLoadingClone(false);
      });
    return () => { active = false; };
  }, [form]);

  // A file that cannot be read (its inspection failed) takes no part in the run, the order or the series variable.
  const unreadableFile = item => Boolean(seriesInspections[fileKey(item)]?.error);
  const readableNames = seriesMode ? (seriesFiles || []).filter(item => !unreadableFile(item)).map(item => item.name) : [];
  const readableNamesKey = JSON.stringify(readableNames);
  // Once inspections mark unreadable files, keep the auto-filled series name aligned with the readable files only.
  useEffect(() => {
    if (!seriesMode || !readableNames.length) return;
    const typed = (form.getFieldValue('series_name') || '').trim();
    if (!typed || typed === autoSeriesName.current) {
      const next = batchName(readableNames);
      if (next !== autoSeriesName.current || !typed) {
        autoSeriesName.current = next;
        form.setFieldValue('series_name', next);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seriesMode, readableNamesKey]);
  const previewNames = seriesMode && grouped ? readableNames : [];
  const previewKey = JSON.stringify(previewNames);
  useEffect(() => {
    if (previewNames.length < 2) {
      setSeriesPreview(null);
      return undefined;
    }
    const controller = new AbortController();
    fetch(`${URL}/series/preview`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filenames: previewNames }), signal: controller.signal,
    })
      .then(response => response.ok ? response.json() : Promise.reject(new Error(statusFailureText(response.status, undefined, 'The order preview'))))
      .then(setSeriesPreview)
      // a TypeError: the request got no answer
      .catch(error => { if (error.name !== 'AbortError') setSeriesPreview({ error: error instanceof TypeError ? NO_ANSWER : String(error.message || error) }); });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey]);

  // Every series file is inspected once (at most three at a time) for the per-file table.
  const seriesInspection = item => {
    const key = fileKey(item);
    if (!inspections.current[key]) {
      inspections.current[key] = inspectQueue.current(() => fetchInspection(uploadFile(item)));
      inspections.current[key]
        .then(data => setSeriesInspections(previous => ({ ...previous, [key]: data })),
          error => setSeriesInspections(previous => ({ ...previous, [key]: { error: String(error.message || error), noAnswer: Boolean(error.noAnswer) } })));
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
    // The default name follows the files until the analyst types one.
    const typed = (form.getFieldValue('series_name') || '').trim();
    if (info?.fileList?.length && (!typed || typed === autoSeriesName.current)) {
      autoSeriesName.current = batchName(info.fileList.map(item => item.name));
      form.setFieldValue('series_name', autoSeriesName.current);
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
    if (!checked) {
      setSequentialSeries(false);
      if (!keep) {
        setVerifyKeys([]);
        setPerFileChemistry(false);
      }
    }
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
    autoSeriesName.current = batchName(list.map(item => item.name));
    form.setFieldsValue({ pattern_file: undefined, series_files: list, series_name: autoSeriesName.current });
    setSeriesPreview(null);
    onSeriesFilesChange({ fileList: list });
  };

  const inspectPattern = info => {
    const fileValue = info?.fileList?.length ? info.file : null;
    // Another file in place of a loaded one or a rerun's stored pattern: its name's chemistry replaces the previous one.
    const replacing = Boolean(fileValue) && (watchedPattern ? fileKey(fileValue) !== fileKey(watchedPattern) : Boolean(cloneSource));
    form.setFieldValue('pattern_file', fileValue);
    return inspectFile(uploadFile(fileValue), null, true, replacing);
  };
  const removePattern = () => {
    form.setFieldValue('pattern_file', null);
    inspectFile(null);
  };

  const fetchInspection = async file => {
    const body = new FormData();
    body.append('pattern_file', file);
    let response;
    try {
      response = await fetch(`${URL}/pattern/inspect`, { method: 'POST', body });
    } catch (error) {
      throw Object.assign(new Error(NO_ANSWER), { noAnswer: true }); // not the file's fault
    }
    const data = await response.json().catch(() => ({}));
    // A server error says nothing about the file either.
    if (!response.ok) throw Object.assign(new Error(statusFailureText(response.status, data.detail, 'Checking the pattern')), { noAnswer: response.status >= 500 });
    return data;
  };

  /**
   * Inspects `file` (or awaits `pending`, its inspection already on its way) and applies the suggestions;
   * `chemistry` false leaves the elements and formulas alone (the first of several files speaks only for itself).
   * `replace`: the file takes the place of another one. When its name suggests a chemistry, that replaces the
   * elements and the formulas, typed ones too (they belonged to the previous file); a name that suggests
   * nothing changes neither.
   */
  const inspectFile = async (file, pending = null, chemistry = true, replace = false) => {
    const sequence = ++inspectionSequence.current;
    if (!replace) {
      if (autoElements.current !== null && form.getFieldValue('elements') === autoElements.current) {
        form.setFieldValue('elements', '');
        setRequired([]); // the previous pattern's marks go with its elements
      }
      if (autoFormulas.current !== null && (form.getFieldValue('precursor_formulas') || '').trim() === autoFormulas.current.trim()) {
        form.setFieldValue('precursor_formulas', '');
      }
      autoElements.current = null;
      autoFormulas.current = null;
    }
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
      const inferredFormulas = data.filename_chemistry?.formulas || [];
      // In place of another file, a name that suggests a chemistry replaces both fields.
      const replacing = replace && chemistry && (inferredElements.length > 0 || inferredFormulas.length > 0);
      const applyElements = chemistry && inferredElements.length > 0 && (replacing || !(form.getFieldValue('elements') || '').trim());
      if (applyElements || replacing) {
        updates.elements = inferredElements.join(', ');
        autoElements.current = updates.elements || null;
        setRequired([]); // a new pattern starts with no required elements
      }
      // The file name's formulas fill the expected formulas or precursors when the list is empty (or
      // replace auto-filled ones from the previous file); manually typed formulas stay untouched. In
      // Known-phase refinement they are only offered: a file name often names precursors, not phases.
      const currentFormulas = (form.getFieldValue('precursor_formulas') || '').trim();
      const hasManualFormulas = Boolean(currentFormulas) && currentFormulas !== (autoFormulas.current || '').trim();
      const applyFormulas = chemistry && inferredFormulas.length > 0 && form.getFieldValue('analysis_mode') !== 'known_mixture'
        && !hasManualFormulas && (replacing || !currentFormulas);
      // A Known-phase rerun keeps its stored "Phases to refine" even when a replacement pattern is loaded.
      if (applyFormulas || (replacing && !hasManualFormulas && !(cloneSource && form.getFieldValue('analysis_mode') === 'known_mixture'))) {
        updates.precursor_formulas = applyFormulas ? inferredFormulas.join(', ') : '';
        autoFormulas.current = updates.precursor_formulas || null;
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
      // The temperature the file records, in Reaction check (not from one file of several).
      const temperature = inspectedTemperature(data, { mode: form.getFieldValue('analysis_mode'), typed: temperatureTyped.current, series: !chemistry });
      if (temperature !== null) updates.temperature = temperature;
      form.setFieldsValue(updates);
      setPatternInspection({ ...data, elementsAutoApplied: applyElements, formulasAutoApplied: applyFormulas });
    } catch (error) {
      if (sequence === inspectionSequence.current) {
        setPatternInspection({ error: String(error.message || error), noAnswer: Boolean(error.noAnswer) });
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
    // Elements left blank: those of the formulas are allowed; only explicitly marked elements are required.
    const typed = checkElements(values.elements).symbols;
    const { must, auto } = mustRequest({ symbols: typed.length ? typed : formulaElements(values.precursor_formulas),
      required: keptRequired(requiredRef.current, typed), chemistry });
    body.append('must_elements', JSON.stringify(must));
    if (auto) body.append('must_auto', 'true');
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
  // "Apply anyway" on a server-relaxed caution (if any): re-run keeping only phases inside the filter.
  const applyRequiredAnyway = () => {
    quick.start(undefined, { keepSelection: 'ranked' });
  };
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
  const openSearchMatch = async () => {
    // A range or an excluded interval in error (also a half-filled one) is shown at its field: the ranking is not sent with it.
    const rows = form.getFieldValue('excluded_ranges') || [];
    try {
      await form.validateFields(['two_theta_min', 'two_theta_max',
        ...rows.flatMap((_, index) => [['excluded_ranges', index, 0], ['excluded_ranges', index, 1]])]);
    } catch (error) {
      focusFirstError(error);
      return;
    }
    setMsg(null); // an error of an earlier submission is not the search-match's
    setRecentElements(rememberElements(browserStorage(), checkElements(form.getFieldValue('elements')).symbols));
    quick.open();
  };
  // Leaving with a pattern or a ranking on the page asks first (refresh, closing the tab, another site).
  // Series files saved as tasks by "Identify all" are kept: leaving then loses nothing. A submission
  // on its way goes on when the header leaves the page (submitLeave).
  const seriesKept = batchKept(batch, (seriesFiles || []).filter(item => !unreadableFile(item)).map(fileKey));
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
      values = await form.validateFields(['instrument_profile', ...(synchrotron ? ['wavelength_sync_a'] : ['wavelength_lab'])]);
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
      // Stored is what the ranking applied (a dropped filter: none), not what was asked: the task's
      // settings then equal the inputs of the ranking kept with it, and "Review matches" reopens that one.
      const applied = quick.state.data?.must_elements;
      if (Array.isArray(applied)) {
        body.set('must_elements', JSON.stringify(applied));
        body.delete('must_auto');
      }
    } catch (error) {
      setMsg(String(error.message || error));
      return false;
    }
    body.append('user', (form.getFieldValue('user') || '').trim());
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
          onOk: () => send(true).then(resolve, () => { setMsg(NO_ANSWER); resolve(false); }),
          onCancel: () => resolve(false),
        }));
      }
      setMsg(statusFailureText(response.status, data.detail, 'Saving the identification'));
      return false;
    };
    try {
      return await send(false);
    } catch (error) {
      setMsg(NO_ANSWER); // the request got no answer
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
    const excludedRows = form.getFieldValue('excluded_ranges') || [];
    try {
      values = await form.validateFields(['instrument_profile', ...(grouped ? ['series_name'] : []), 'series_files', 'elements',
        'precursor_formulas', synchrotron ? 'wavelength_sync_a' : 'wavelength_lab',
        'two_theta_min', 'two_theta_max',
        ...excludedRows.flatMap((_, index) => [['excluded_ranges', index, 0], ['excluded_ranges', index, 1]])]);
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
      body.append('user', (snapshot.user || '').trim());
      body.append('instrument_profile', values.instrument_profile);
      body.append('automatic', 'true');
      if (series) body.append('series', JSON.stringify({ ...series, order: preview[row.filename]?.order ?? index, variable: preview[row.filename]?.variable ?? null }));
      try {
        let response;
        let data;
        for (;;) {
          if (wavelengthConfirmed) body.set('confirm_wavelength', 'true');
          response = await fetch(`${URL}/identification`, { method: 'POST', body }).catch(() => { throw new Error(NO_ANSWER); });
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
        if (!response.ok || data.wf_id == null) throw new Error(statusFailureText(response.status, data.detail, 'Saving the identification'));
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
        const response = await fetch(`${URL}/task/${entry.taskId}/refine`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
          .catch(() => { throw new Error(NO_ANSWER); });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.wf_id == null) throw new Error(statusFailureText(response.status, data.detail, 'Starting the refinement'));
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
    const runFiles = (values.series_files || []).filter(file => !unreadableFile(file)); // an unreadable file is not sent
    formData.append('user', (values.user || '').trim());
    if (values.sample?.trim()) formData.append('sample', values.sample.trim());
    formData.append('analysis_mode', values.analysis_mode);
    formData.append('elements', elementList(values.elements));
    // Required elements apply to a search-match only: those its ranking applied are sent with the
    // structures it ranked ("Refine selected").
    formData.append('must_elements', JSON.stringify(referenceIds.current.length ? (quick.state.data?.must_elements ?? mustElementsRef.current) : []));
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
    // A number left blank runs with its default (the field's placeholder), as in the search-match request.
    formData.append('mp_e_hull_cutoff', values.mp_e_hull_cutoff ?? 0.05);
    formData.append('max_mp_structures', values.max_mp_structures ?? 100);
    if (values.standard_formula?.trim()) {
      formData.append('internal_standard', JSON.stringify({ formula: values.standard_formula.trim(), wt_percent: values.standard_wt }));
    }
    if (referenceIds.current.length === 0) formData.append('library_cif_ids', JSON.stringify(values.library_cif_ids || []));
    if (referenceIds.current.length) formData.append('reference_ids', JSON.stringify(referenceIds.current));
    formData.append('candidate_prefilter', String(values.candidate_prefilter !== false));
    formData.append('screening_timeout_s', values.screening_timeout_s ?? 300);
    if (values.max_analysis_minutes != null) formData.append('max_analysis_minutes', values.max_analysis_minutes);
    if (seriesMode) {
      // Without the Series switch each file becomes its own task: no series is recorded.
      if (grouped) formData.append('series_name', (values.series_name || '').trim());
      else formData.append('grouped', 'false');
      if (grouped && sequentialSeries && values.analysis_mode !== 'search_match') formData.append('sequential', 'true');
      if (perFileChemistry && SEARCH_MODES.includes(values.analysis_mode)) formData.append('per_file_chemistry', 'true');
      runFiles.forEach(file => formData.append('pattern_files', uploadFile(file)));
    } else {
      if (values.pattern_file) formData.append('pattern_file', uploadFile(values.pattern_file));
      if (cloneSource) formData.append('source_task_id', cloneSource.source_task_id);
      formData.append('reuse_additional_cifs', referenceIds.current.length ? false : values.reuse_additional_cifs !== false);
    }
    if (values.two_theta_min != null) formData.append('two_theta_min', values.two_theta_min);
    if (values.two_theta_max != null) formData.append('two_theta_max', values.two_theta_max);
    formData.append('excluded_ranges', JSON.stringify(completeRanges(values.excluded_ranges)));
    if (referenceIds.current.length === 0) (values.additional_phases || []).forEach(file => formData.append('additional_phases', uploadFile(file)));

    setMsg(null);
    submitting.current = true;
    // Once sent, the request goes on when the page is left inside the app: its outcome is then a message.
    const report = text => (mounted.current ? setMsg(text) : message.error(`Not submitted: ${text}`, 10));
    const onPage = steps => (mounted.current ? steps : []);
    // The returned promise resolves to whether the server accepted the task, once every dialog is closed.
    let submitted = false;
    let finish;
    const done = new Promise(resolve => { finish = () => { submitting.current = false; resolve(submitted); }; });
    const patternName = uploadFile(values.pattern_file)?.name || cloneSource?.filename;
    const remembered = { ...form.getFieldsValue(true), ...(rememberedMode ? { analysis_mode: rememberedMode } : {}) };
    const send = confirmedWavelength => {
      if (confirmedWavelength) formData.set('confirm_wavelength', 'true');
      return fetch(`${URL}${seriesMode ? '/submit-series' : '/submit'}`, { method: 'POST', body: formData })
        .then(response => response.json().catch(() => ({ detail: statusFailureText(response.status, undefined, 'The submission') })),
          () => ({ detail: NO_ANSWER })) // the request got no answer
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
              () => { setRequired([]); setSequentialSeries(false); },
              () => { autoElements.current = null; autoFormulas.current = null; temperatureTyped.current = false; },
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
                if (defaultUserRef.current && !(form.getFieldValue('user') || '').trim()) {
                  form.setFieldsValue({ user: defaultUserRef.current });
                }
              },
              () => {
                if (phaseSet?.stored) setPhaseSet(null);
                else if (phaseSet) { form.setFieldsValue({ analysis_mode: 'known_mixture' }); setAnalysisMode('known_mixture'); }
              },
              () => {
                if (taskIds.length) setSubmittedTasks(list => [{ id: `files-${taskIds[0]}`, count: taskIds.length }, ...list].slice(0, 3));
                // Named as the task page names it: by the sample name when one was given.
                else if (taskId != null) setSubmittedTasks(list => [{ id: taskId, name: values.sample?.trim() || patternName }, ...list].slice(0, 3));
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
          report(detailMessage(data.detail, 'Submission failed: unexpected server response.'));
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
    const candidates = candidateCount(estimate, prefilterOn);
    const confirmModifiers = modifiersFor(values);
    confirm({
      // The number of files is said once, in the title.
      title: !seriesMode ? `Run analysis${runtime ? ` (~${formatDuration(runtime.expected)})` : ''}?`
        : `${grouped ? 'Run series' : 'Run analysis'} (${filesText(runFiles.length)})?`,
      width: 520,
      content: <dl className="dara-confirm-summary">
        <dt>Mode</dt><dd>{[MODE_LABELS[values.analysis_mode], ...modeParts(values)].join(', ')}</dd>
        {!seriesMode ? <><dt>Pattern</dt><dd>{patternName}</dd></> : grouped ? <><dt>Series</dt><dd>{values.series_name}</dd></> : null}
        {confirmModifiers.length ? <><dt>Modifiers</dt><dd>{confirmModifiers.join(', ')}</dd></> : null}
        {candidates != null ? <><dt>Candidates</dt><dd>{`~${candidates}`}</dd></> : null}
        {runtime ? <><dt>Run time</dt><dd>{`~${formatDuration(runtime.expected)} (${formatDuration(runtime.low)}–${formatDuration(runtime.high)})${seriesMode ? ' / file' : ''}`}</dd></> : null}
        {estimate?.suggestions?.length ? <><dt>To shorten</dt><dd>{estimate.suggestions[0]}</dd></> : null}
      </dl>,
      okText: seriesMode && grouped ? 'Run series' : 'Run analysis',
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
  // A registered or calibrated laboratory profile is selected; the Synchrotron switch goes off with it.
  const selectLabProfile = id => {
    setSynchrotron(false);
    setPreviousInstrument(id);
    form.setFieldsValue({ instrument_profile: id, synchrotron: false });
  };
  const missing = text => <span className="missing">{text}</span>;
  const seriesCount = (seriesFiles || []).filter(item => !unreadableFile(item)).length; // the files that run
  const patternSummary = seriesMode
    ? (seriesCount ? `${filesText(seriesCount)}${grouped ? ' (series)' : ''}` : missing('No files selected'))
    : watchedPattern?.name
      || (cloneSource ? `${cloneSource.filename} (from Task ${cloneSource.source_task_id})` : missing('No file selected'));
  // Explicit required marks act on a search-match only: shown in Chemistry and Run modifiers.
  const showRequiredTags = requiredShown.length > 0 && (searchOnly || !seriesMode);
  const requiredScope = searchOnly ? '' : ' in Search-match';
  const formulaSummary = splitList(watchedPrecursors).join(', ');
  // The file was recorded with another anode than the one selected (from the inspection; a lab anode only).
  const recordedRadiation = !seriesMode && !synchrotron ? patternInspection?.recommended_wavelength : null;
  const wavelengthWarning = recordedRadiation && watchedWavelengthLab && recordedRadiation !== watchedWavelengthLab
    ? { recorded: recordedRadiation, chosen: watchedWavelengthLab } : null;
  // Re-ranks from the workspace keep the selected phases (one the new ranking lacks is fetched back or named).
  const useRecorded = recorded => {
    if (!WAVELENGTHS.some(item => item[0] === recorded)) return;
    form.setFieldsValue({ wavelength_lab: recorded });
    quick.start(undefined, { keepSelection: true });
  };
  // The Elements field set from a periodic table. A change of the marks alone leaves an auto-filled
  // list auto-filled: the next pattern still replaces it.
  const setPickedElements = symbols => {
    const text = symbols.join(', ');
    if (text !== form.getFieldValue('elements')) autoElements.current = null;
    form.setFieldsValue({ elements: text });
  };
  const updateChemistryFromQuick = ({ elements: nextElements = [], mustElements: nextMust = [], formulas: nextFormulas } = {}) => {
    const prevElements = form.getFieldValue('elements');
    const prevAutoElements = autoElements.current;
    const prevRequired = [...requiredRef.current];
    const hasFormulas = Array.isArray(nextFormulas);
    const prevFormulas = hasFormulas ? form.getFieldValue('precursor_formulas') : undefined;
    const prevAutoFormulas = autoFormulas.current;
    const onRestore = () => {
      form.setFieldsValue({
        elements: prevElements,
        ...(hasFormulas ? { precursor_formulas: prevFormulas } : {}),
      });
      autoElements.current = prevAutoElements;
      autoFormulas.current = prevAutoFormulas;
      setRequired(prevRequired);
    };
    const addedRequired = nextMust.some(el => !requiredRef.current.includes(el));
    setPickedElements(nextElements);
    setRequired(keptRequired(nextMust, nextElements));
    if (hasFormulas) {
      const joined = nextFormulas.join(', ');
      if (joined !== (prevFormulas || '').trim()) autoFormulas.current = null;
      form.setFieldsValue({ precursor_formulas: joined });
    }
    form.validateFields(['elements', ...(hasFormulas ? ['precursor_formulas'] : [])]).catch(() => {});
    quick.start(undefined, { keepSelection: addedRequired ? 'ranked' : true, onRestore });
  };
  const updateRangeFromQuick = ({ min = null, max = null, excluded = [] } = {}) => {
    const prevRange = form.getFieldsValue(['two_theta_min', 'two_theta_max', 'excluded_ranges']);
    const onRestore = () => {
      form.setFieldsValue({
        two_theta_min: prevRange.two_theta_min ?? null,
        two_theta_max: prevRange.two_theta_max ?? null,
        excluded_ranges: prevRange.excluded_ranges || [],
      });
    };
    form.setFieldsValue({
      two_theta_min: min ?? null,
      two_theta_max: max ?? null,
      excluded_ranges: excluded || [],
    });
    form.validateFields(['two_theta_min', 'two_theta_max']).catch(() => {});
    quick.start(undefined, { keepSelection: true, onRestore });
  };
  const addLibraryCifsFromQuick = async addedIds => {
    await library.reload?.();
    const existing = form.getFieldValue('library_cif_ids') || [];
    const merged = [...new Set([...existing, ...(addedIds || [])])];
    form.setFieldsValue({ library_cif_ids: merged });
    quick.start(undefined, { keepSelection: true });
  };
  const fileChemistry = patternInspection?.filename_chemistry;
  // Without either database only library and uploaded CIFs are candidates.
  const noDatabase = watchedUseCod === false && watchedUseMp === false;
  // Reaction check predicts the products from Materials Project data: without it the server refuses the run.
  const needsMp = analysisMode === 'reaction' && watchedUseMp === false;
  const offeredFormulas = analysisMode === 'known_mixture' && !phaseSet && fileChemistry?.formulas?.length
    && splitList(watchedPrecursors).join(', ') !== fileChemistry.formulas.join(', ') ? fileChemistry.formulas : null;
  // Series: the files whose names point to other elements than the ones every file runs with.
  const seriesItems = seriesMode ? (seriesFiles || []) : [];
  const seriesOrder = Object.fromEntries((seriesPreview?.items?.length ? seriesPreviewRows(seriesPreview) : []).map(row => [row.filename, row]));
  // A file that cannot be read is named above the table with its reason; the table lists the files that run.
  const unreadableFiles = seriesItems.filter(unreadableFile)
    .map(item => ({ key: fileKey(item), filename: item.name, reason: readFailure(seriesInspections[fileKey(item)].error, item.name) }));
  const seriesRows = seriesItems.filter(item => !unreadableFile(item)).map(item => {
    const data = seriesInspections[fileKey(item)];
    const order = seriesOrder[item.name];
    const notes = data ? [
      ...qualityAlertItems(data).filter(note => note.type !== 'info').map(note => note.message),
      ...(!synchrotron && data.recommended_wavelength && watchedWavelengthLab && data.recommended_wavelength !== watchedWavelengthLab
        ? [`Recorded with ${data.recommended_wavelength}`] : []),
    ] : [];
    return {
      key: fileKey(item), filename: item.name, order: order?.order ?? null, variableText: order?.variableText ?? '—',
      pending: !data, elements: data?.filename_chemistry?.elements || [], formulas: data?.filename_chemistry?.formulas || [],
      result: batch?.rows?.[fileKey(item)] || null,
      instrument: data?.profile_suggestion?.profile || data?.metadata?.instrument_system || null,
      range: Number.isFinite(data?.two_theta_min) && Number.isFinite(data?.two_theta_max) ? `${data.two_theta_min.toFixed(1)}–${data.two_theta_max.toFixed(1)}°` : '—',
      notes,
    };
  }).sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity));
  // One instrument for every file is said once above the table; differing ones under each name.
  const seriesInstruments = seriesRows.some(row => row.pending) ? [] : [...new Set(seriesRows.map(row => row.instrument))];
  const sharedInstrument = seriesInstruments.length === 1 ? seriesInstruments[0] : null;
  const otherChemistry = seriesRows.filter(row => row.elements.some(symbol => !usedElements.includes(symbol)));
  const batchDone = batch && !batch.running ? Object.values(batch.rows) : null;
  const wavelengthSummary = synchrotron
    ? (watchedWavelengthSync ? `${watchedWavelengthSync} Å (synchrotron)` : missing('wavelength not set'))
    : (watchedWavelengthLab || 'Cu');
  // The measured 2θ range of the loaded pattern (or stored task pattern): the analysis range is checked against it.
  const measuredMin = Number.isFinite(patternInspection?.two_theta_min) ? patternInspection.two_theta_min
    : (!seriesMode && !watchedPattern && Number.isFinite(cloneSource?.pattern?.two_theta_min) ? cloneSource.pattern.two_theta_min : null);
  const measuredMax = Number.isFinite(patternInspection?.two_theta_max) ? patternInspection.two_theta_max
    : (!seriesMode && !watchedPattern && Number.isFinite(cloneSource?.pattern?.two_theta_max) ? cloneSource.pattern.two_theta_max : null);
  const measured = Number.isFinite(measuredMin) && Number.isFinite(measuredMax)
    ? { min: measuredMin, max: measuredMax,
      text: `${measuredMin.toFixed(1)}–${measuredMax.toFixed(1)}°` } : null;
  const rangeSummary = rangeSummaryText(watchedThetaMin, watchedThetaMax, measured);
  const excludedRanges = completeRanges(watchedExcluded);
  const excludedSummary = excludedRanges.length ? `excluded ${excludedRanges.map(([start, end]) => `${start}–${end}°`).join(', ')}` : null;
  const selected = instrumentDetails[selectedInstrument];
  const hasChemistry = elementCheck.symbols.length > 0 || splitList(watchedPrecursors).length > 0;
  // Several files: each runs with its own name's chemistry unless elements or formulas were entered for all.
  // Only the modes that search the element system take it: entered phases stay.
  const { perFile: perFileChemistry, missing: noChemistryFiles } = fileChemistryPlan({
    searchMode: seriesMode && SEARCH_MODES.includes(analysisMode), chosen: perFileSwitch, entered: hasChemistry, rows: seriesRows });
  // A server that did not answer says nothing about the file.
  const unreadable = Boolean(!seriesMode && watchedPattern && patternInspection?.error && !patternInspection.noAnswer);
  const outsideNote = formulaOutside(watchedElements, watchedPrecursors);
  const formulaNote = formulaError(watchedPrecursors);
  const quickReady = Boolean(watchedPattern || cloneSource) && !unreadable && !elementCheck.error && !formulaNote && hasChemistry && !outsideNote;
  const quickNote = !watchedPattern && !cloneSource ? 'No pattern loaded'
    : unreadable ? 'Unreadable pattern'
    : elementCheck.error ? `${elementCheck.error}`
      : formulaNote ? formulaNote
      : outsideNote ? outsideNote
      : !hasChemistry ? 'Enter elements or expected formulas'
        : null;
  // Once a batch saved any file it is not sent again (a second series of the same files); change the files to start over.
  const batchSaved = Object.values(batch?.rows || {}).some(entry => entry.taskId != null);
  const identifyReady = seriesCount >= 2 && !batch?.running && !batchSaved && !elementCheck.error && (hasChemistry || (perFileChemistry && !seriesRows.some(r => r.pending)));
  const msgAlert = msg ? <Alert message={msg} type="error" showIcon closable onClose={() => setMsg(null)} /> : null;
  const currentElementsKey = setKey(elementCheck.symbols);
  const otherRecent = recentElements.filter(set => setKey(set) !== currentElementsKey);
  // Either angle, or another pattern, re-checks the range at its field (the start alone can leave the measured range).
  useEffect(() => {
    if (watchedThetaMin == null && watchedThetaMax == null && !form.getFieldError('two_theta_max').length) return;
    form.validateFields(['two_theta_max']).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watchedThetaMin, watchedThetaMax, measured?.text]);
  // The file row shows what the analysis range is chosen from: the measured range and the step.
  const patternMetaParts = !seriesMode && measured ? [
    measured.text,
    Number.isFinite(patternInspection?.quality_stats?.median_step) ? `step ${patternInspection.quality_stats.median_step.toFixed(3)}°` : null,
  ].filter(Boolean) : [];
  const sampleCautions = !inspectingPattern && patternInspection && !patternInspection.error ? [
    ...(!patternInspection.profile_suggestion
      ? [{ key: 'profile', tone: 'review', text: `${seriesMode ? `${patternInspection.filename || 'First file'}: no` : 'No'} matching instrument profile; select manually.` }]
      : []),
    ...qualityAlertItems(patternInspection).filter(item => item.type !== 'info')
      .map((item, index) => ({ key: `quality-${index}`, tone: item.type === 'error' ? 'fail' : 'review', text: item.message })),
  ] : [];
  // Settings that change the result and are set away from the main fields, in short form for the Run card and the confirmation.
  const modeParts = values => [
    values.analysis_mode === 'reaction' && values.temperature != null
      ? `${values.temperature} °C, ${{ air: 'air', oxygen: 'oxygen' }[values.atmosphere] || 'closed system'}` : null,
    seriesMode && grouped && sequentialSeries && values.analysis_mode !== 'search_match' ? 'sequential' : null,
  ].filter(Boolean);
  const modifiersFor = values => {
    const excluded = completeRanges(values.excluded_ranges);
    const standard = values.analysis_mode === 'search_match' || formulaError(values.standard_formula) ? '' : (values.standard_formula || '').trim();
    const rangePart = rangeSummaryText(values.two_theta_min, values.two_theta_max, measured);
    const reqShown = keptRequired(requiredRef.current, checkElements(values.elements).symbols);
    const noDb = values.use_cod === false && values.use_mp === false;
    const libCount = (values.library_cif_ids || []).length;
    return [
      rangePart,
      excluded.length ? `excluded ${excluded.map(([start, end]) => `${start}–${end}°`).join(', ')}` : null,
      SEARCH_MODES.includes(values.analysis_mode) && reqShown.length ? `required: ${reqShown.join(', ')}` : null,
      seriesMode && perFileChemistry && SEARCH_MODES.includes(values.analysis_mode) ? 'per-file elements' : null,
      standard ? `standard ${standard}${values.standard_wt != null ? ` ${values.standard_wt} wt%` : ''}` : null,
      noDb ? 'library/CIFs only' : values.use_mp === false ? 'COD only' : values.use_cod === false ? 'MP only' : null,
      libCount ? `${libCount} library CIF${libCount === 1 ? '' : 's'}` : null,
    ].filter(Boolean);
  };
  const shown = {
    analysis_mode: analysisMode,
    temperature: watchedTemperature,
    atmosphere: watchedAtmosphere,
    two_theta_min: watchedThetaMin,
    two_theta_max: watchedThetaMax,
    excluded_ranges: watchedExcluded,
    standard_formula: watchedStandard,
    standard_wt: watchedStandardWt,
    elements: watchedElements,
    use_cod: watchedUseCod,
    use_mp: watchedUseMp,
    library_cif_ids: watchedLibraryCifs,
  };
  const activeModifiers = modifiersFor(shown);
  // The estimate counts with the pre-filter only where the run applies it.
  const prefilterOn = prefilterUsed && watchedPrefilter !== false;

  return (
    // The window title follows the screen: the workspace's own heading while it is shown.
    <Layout hasSider={false} title={quick.shown ? 'Search-match' : 'Submit'}>
      {/* The workspace replaces the setup on screen; the form stays mounted with its file and values. */}
      {quick.shown ? <QuickRankingWorkspace quick={quick} onRefine={refineRanked} onIdentify={saveIdentification} alert={msgAlert}
        mismatch={wavelengthWarning} onUseRecorded={useRecorded}
        wavelength={synchrotron ? (Number(watchedWavelengthSync) || null) : (watchedWavelengthLab || 'Cu')}
        elements={usedElements}
        mustElements={mustElements}
        formulas={splitList(watchedPrecursors)}
        onUpdateChemistry={updateChemistryFromQuick}
        range={{
          min: watchedThetaMin ?? null,
          max: watchedThetaMax ?? null,
          excluded: excludedRanges,
          ...(measured ? { measured } : {}),
        }}
        onUpdateRange={updateRangeFromQuick}
        onAddLibraryCifs={addLibraryCifsFromQuick}
        // Nothing required here (a reopened identification whose filter was dropped): nothing to insist on.
        onApplyRequired={mustElements.length ? applyRequiredAnyway : null}
        // Each element named once, explicit required elements beside it if any; the analysed range with its excluded intervals.
        context={[watchedPattern?.name || cloneSource?.filename || null,
          ['Elements', elementsMeta(usedElements, mustElements, { relaxed: quick.state.data?.must_relaxed === true })], [FORMULA_LABELS[analysisMode], formulaSummary],
          ['Radiation', wavelengthSummary], rangeSummary, excludedSummary]} /> : null}
      <Container hidden={quick.shown} onKeyDown={openUploadOnSpace}>
        {/* One h1 per state: the workspace has its own. */}
        {quick.shown ? null : <h1 className="dara-sr-only">New analysis</h1>}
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
            setMsg(null); // a refusal of the last attempt was about the values as they were
            if (Object.prototype.hasOwnProperty.call(changed, 'elements')) {
              autoElements.current = null;
              setRequired(keptRequired(requiredRef.current, checkElements(changed.elements || '').symbols));
            }
            if (Object.prototype.hasOwnProperty.call(changed, 'precursor_formulas')) autoFormulas.current = null;
            if (Object.prototype.hasOwnProperty.call(changed, 'temperature')) temperatureTyped.current = true;
            if (Object.prototype.hasOwnProperty.call(changed, 'analysis_mode')) {
              // Reaction check chosen after the file was added: the temperature the file records.
              const temperature = inspectedTemperature(patternInspection, { mode: changed.analysis_mode, typed: temperatureTyped.current, series: seriesMode });
              if (temperature !== null) form.setFieldValue('temperature', temperature);
              // Mode-specific required errors clear on mode switch; invalid element or formula symbols stay an error in every mode.
              const badFormula = formulaError(values.precursor_formulas);
              const badElements = checkElements(values.elements).error;
              form.setFields([
                { name: 'precursor_formulas', errors: badFormula ? [badFormula] : [] },
                { name: 'elements', errors: badElements ? [badElements] : [] },
              ]);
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
            <Card name="sample" title="Pattern">
              {loadingClone ? <Alert type="info" showIcon message="Loading saved settings…" /> : null}
              {cloneSource ? (
                <Alert type="info" showIcon message={`Copied from Task ${cloneSource.source_task_id}: ${cloneSource.filename}`} />
              ) : null}
              {seriesMode ? (
                <>
                  <Form.Item label="XRD patterns" name="series_files" valuePropName="fileList" getValueFromEvent={event => uniqueFiles(event?.fileList)}
                    // Two files that can be read: an unreadable one takes no part in the run.
                    rules={[{ required: true, validator: (_, list) => ((list || []).filter(item => !unreadableFile(item)).length >= 2
                      ? Promise.resolve() : Promise.reject(new Error('At least 2 files required.'))) }]}
                    tooltip={fieldHelp('XRD patterns', `${grouped ? `${SERIES_NAMING} ` : ''}XRDML metadata auto-fills instrument and radiation.`)}>
                    <SeriesPatternInput grouped={grouped} count={seriesCount} disabled={Boolean(batch?.running || verifying)}
                      onToggleGrouped={toggleSeriesMode} onClear={() => switchSeriesMode(false)}
                      onChange={info => onSeriesFilesChange({ ...info, fileList: uniqueFiles(info?.fileList) })} />
                  </Form.Item>
                  {seriesPreview?.error ? <Alert type="warning" showIcon message="Series order preview unavailable" description={seriesPreview.error} /> : null}
                  {/* A file that cannot be read is named with the reason: it is left out of the run, the order and the notes below. */}
                  {unreadableFiles.map(row => <Alert key={row.key} type="error" showIcon message={`${seriesInspections[row.key]?.noAnswer ? 'Not checked' : 'Unreadable file'}, left out: ${row.filename}`} description={row.reason}
                    action={batch ? null : <Button size="small" onClick={() => removeSeriesFile(row.key)}>Remove</Button>} />)}
                  {/* Each file's own elements show in the Elements column and the Run card: only a file
                      that would run with other elements, or with none, is called out. */}
                  {!perFileChemistry && otherChemistry.length ? <Alert type="warning" showIcon
                    message={`${otherChemistry.length}/${seriesRows.length} file names name elements that are not entered`}
                    description={`${otherChemistry.map(row => `${row.filename} (${row.elements.filter(symbol => !usedElements.includes(symbol)).join(', ')})`).join('; ')}.`} /> : null}
                  {perFileChemistry && !hasChemistry && noChemistryFiles.length ? <Alert type="warning" showIcon
                    message={`No chemistry parsed from ${noChemistryFiles.join(', ')}; enter elements manually.`} /> : null}
                  {/* Nothing entered: there is nothing else to run with, so no switch. */}
                  {seriesRows.length && SEARCH_MODES.includes(analysisMode) && hasChemistry && (perFileChemistry || otherChemistry.length) ? <div style={{ marginBottom: 16 }}>
                    <Switch size="small" checked={perFileChemistry} onChange={setPerFileChemistry} aria-label="Use elements from each file name" />
                    <span style={{ marginLeft: 8 }}>Use elements from each file name</span></div> : null}
                  {seriesRows.length ? (
                    <div style={{ marginBottom: 16 }}>
                      <div className="dara-subhead">Files{sharedInstrument ? <span className="dara-files-instrument">{`Instrument: ${sharedInstrument}`}</span> : null}</div>
                      {/* Fixed layout: the table keeps to the card, the file name takes the width the other columns leave. */}
                      <Table size="small" pagination={false} rowKey="key" dataSource={seriesRows} tableLayout="fixed"
                        columns={[
                          ...(seriesPreview?.items?.length ? [{ title: 'Order', dataIndex: 'order', width: 64, className: 'dara-num' }] : []),
                          // The end that tells files of a series apart ("…_60min.xrdml") stays when the name is shortened.
                          { title: 'File', dataIndex: 'filename', render: (name, row) => <>
                            <span title={name} style={{ display: 'block' }}><MiddleText text={name} /></span>
                            {/* What the inspection says about this file alone: its instrument when the files differ, its warnings. */}
                            {batch ? null : row.pending ? <span className="dara-file-sub">Reading…</span> : <>
                              {seriesInstruments.length > 1 && row.instrument ? <span className="dara-file-sub">{row.instrument}</span> : null}
                              {row.notes.map(note => <span key={note} className="dara-file-sub note">{note}</span>)}
                            </>}
                          </> },
                          ...(seriesPreview?.items?.length ? [{ title: seriesPreview.unit ? `Variable (${seriesPreview.unit})` : 'Variable', dataIndex: 'variableText', width: 120 }] : []),
                          { title: 'Elements in name', dataIndex: 'elements', width: 136, render: list => (list.length ? list.join(', ') : '—') },
                          // Once identified, the result takes the place of the file inspection columns.
                          ...(batch ? [] : [{ title: '2θ', dataIndex: 'range', width: 108, className: 'dara-num' }]),
                          ...(batch ? [{ title: 'Identification', dataIndex: 'result', render: entry => {
                            const view = batchRowView(entry);
                            const text = <span className={view.tone ? `dara-batch-${view.tone}` : 'dara-batch-wait'}>{view.text}</span>;
                            const verify = entry?.refinedTaskId != null
                              ? <GuardedLink to={`/task/?id=${entry.refinedTaskId}`}>{`Rietveld Task ${entry.refinedTaskId}`}</GuardedLink>
                              : entry?.verifyError ? <span className="dara-batch-fail">{`Not verified: ${entry.verifyError}`}</span> : null;
                            return entry?.taskId != null ? <span className="dara-inline"><GuardedLink to={`/task/?id=${entry.taskId}`}>{`Task ${entry.taskId}`}</GuardedLink>{entry?.state === 'done' ? <GuardedLink to={`/?clone_task=${entry.taskId}&search=1`}>Inspect</GuardedLink> : null}{text}{verify}</span> : text;
                          } }] : []),
                          // Before a batch: a file can be taken out of the list one by one.
                          ...(batch ? [] : [{ title: <span className="dara-sr-only">Remove</span>, key: 'remove', width: 56, render: (_, row) => (
                            <Button type="text" size="small" icon={<CloseOutlined aria-hidden="true" />} aria-label={`Remove ${row.filename}`} onClick={() => removeSeriesFile(row.key)} />) }]),
                        ]}
                        rowSelection={batch && !batch.running ? { selectedRowKeys: verifyKeys, onChange: setVerifyKeys, columnWidth: 36,
                          getCheckboxProps: row => ({ disabled: row.result?.state !== 'done' || row.result?.refinedTaskId != null,
                            'aria-label': `Verify ${row.filename}` }) } : undefined} />
                      {batchDone ? <div className="dara-inline" style={{ margin: '8px 0' }}>
                        {batchDone.some(entry => entry.state === 'done') ? <Button onClick={verifySelected} loading={verifying} disabled={!verifyKeys.length}>
                          {`Verify selected with Rietveld${verifyKeys.length ? ` (${verifyKeys.length})` : ''}`}</Button> : null}
                        <Button onClick={() => switchSeriesMode(false)}>New batch</Button>
                      </div> : null}
                    </div>
                  ) : null}
                </>
              ) : (
                <Form.Item label={cloneSource ? 'Replacement pattern (optional)' : 'XRD pattern'} name="pattern_file" rules={[{ required: !cloneSource, message: 'Pattern file required.' }]}
                  tooltip={fieldHelp(cloneSource ? 'Replacement pattern' : 'XRD pattern', 'XRDML metadata auto-fills instrument and radiation.')}>
                  {watchedPattern ? (
                    // Unified strip: the file row and its scan preview share one border and accept dropped replacements.
                    <div
                      className={`dara-pattern-strip${patternDragOver ? ' is-dragover' : ''}`}
                      onDragOver={event => {
                        if (event.dataTransfer?.types?.includes('Files')) {
                          event.preventDefault();
                          setPatternDragOver(true);
                        }
                      }}
                      onDragLeave={event => {
                        if (!event.currentTarget.contains(event.relatedTarget)) setPatternDragOver(false);
                      }}
                      onDrop={event => {
                        event.preventDefault();
                        setPatternDragOver(false);
                        const dropped = [...(event.dataTransfer?.files || [])];
                        if (!dropped.length) return;
                        const accepted = dropped.filter(file => PATTERN_ACCEPT.split(',').some(ext => file.name.toLowerCase().endsWith(ext)));
                        const list = accepted.length ? accepted : dropped;
                        if (list.length >= 2 && !cloneSource) {
                          takeSeveral(list.map((file, idx) => Object.assign(file, { uid: file.uid || `drop-${Date.now()}-${idx}` })));
                        } else {
                          const first = list[0];
                          if (!first.uid) first.uid = `drop-${Date.now()}`;
                          inspectPattern({
                            file: { uid: first.uid, name: first.name, size: first.size, type: first.type, lastModified: first.lastModified, originFileObj: first },
                            fileList: [first],
                          });
                        }
                      }}
                    >
                      <div className="dara-file-row">
                        <FileOutlined aria-hidden="true" />
                        <span className="name" title={watchedPattern.name}>{watchedPattern.name}</span>
                        {patternMetaParts.length ? <span className="meta dara-num">{patternMetaParts.join(', ')}</span> : null}
                        <UploadButton multiple={!cloneSource} showUploadList={false} onChange={inspectPattern} accept={PATTERN_ACCEPT} size="small"
                          beforeUpload={(file, list) => {
                            if (list.length >= 2 && !cloneSource) {
                              if (file === list[0]) takeSeveral(list);
                              return Upload.LIST_IGNORE;
                            }
                            return false;
                          }}>
                          Change…
                        </UploadButton>
                        <Button size="small" onClick={removePattern}>Remove</Button>
                      </div>
                      {patternInspection?.preview ? (
                        <div className="dara-pattern-strip-preview">
                          <PatternPreview
                            points={patternInspection.preview}
                            start={watchedThetaMin}
                            end={watchedThetaMax}
                            excluded={watchedExcluded}
                            onRangeChange={(lo, hi) => form.setFieldsValue({ two_theta_min: lo, two_theta_max: hi })}
                            onAddExcluded={interval => {
                              const prev = Array.isArray(form.getFieldValue('excluded_ranges')) ? form.getFieldValue('excluded_ranges') : [];
                              const idx = prev.findIndex(r => !Array.isArray(r) || (r[0] == null && r[1] == null));
                              const next = idx >= 0 ? prev.map((r, i) => (i === idx ? interval : r)) : [...prev, interval];
                              form.setFieldsValue({ excluded_ranges: next });
                            }}
                            onRemoveExcluded={index => {
                              const prev = Array.isArray(form.getFieldValue('excluded_ranges')) ? form.getFieldValue('excluded_ranges') : [];
                              form.setFieldsValue({ excluded_ranges: prev.filter((_, i) => i !== index) });
                            }}
                            onResetRange={() => form.setFieldsValue({ two_theta_min: null, two_theta_max: null, excluded_ranges: [] })}
                          />
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <Dragger maxCount={1} multiple onChange={inspectPattern} accept={PATTERN_ACCEPT}
                      beforeUpload={(file, list) => {
                        if (list.length < 2 || cloneSource) return false;
                        if (file === list[0]) takeSeveral(list);
                        return Upload.LIST_IGNORE;
                      }}>
                      <p className="ant-upload-drag-icon"><UploadOutlined aria-hidden="true" /></p>
                      <p className="ant-upload-text">{cloneSource ? 'Select a replacement file (optional)' : 'Drop one pattern, or several for a batch or series'}</p>
                      <p className="ant-upload-hint">xrdml, xy, xye, txt, csv, dat, asc, ras, rasx, brml, raw, scn</p>
                    </Dragger>
                  )}
                </Form.Item>
              )}
              {inspectingPattern ? (
                <Alert type="info" showIcon message="Inspecting pattern…" />
              ) : !seriesMode && patternInspection?.error ? (
                // Several files: each unreadable one has its own alert above the table.
                <Alert type="error" showIcon message={patternInspection.noAnswer ? 'Pattern not checked' : 'Pattern unreadable'}
                  description={readFailure(patternInspection.error, uploadFile(watchedPattern)?.name)} />
              ) : null}
              {sampleCautions.length ? (
                <div className="dara-caution-list" role="note" aria-label="Pattern inspection notes">
                  <ul>
                    {sampleCautions.map(item => (
                      <li key={item.key}>
                        <CrispWarningIcon aria-hidden="true" style={{ color: item.tone === 'fail' ? 'var(--dara-fail)' : 'var(--dara-review)', flexShrink: 0 }} />
                        <span>{item.text}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <div className="dara-field-row wide-cells">
                {/* Not remembered between submissions: each pattern is its own sample; hidden in Series mode. */}
                {!seriesMode ? (
                  <Form.Item label="Sample name" name="sample">
                    <Input placeholder="e.g. NCM811, 800 °C" maxLength={120} autoComplete="off" />
                  </Form.Item>
                ) : grouped ? (
                  <Form.Item label="Series name" name="series_name" rules={[{ required: true, whitespace: true, message: 'Series name required.' }, { max: 120 }]}>
                    <Input placeholder="e.g. ZnO anneal series" maxLength={120} />
                  </Form.Item>
                ) : null}
                <Form.Item label="User" name="user">
                  <Input placeholder={defaultUserRef.current || 'Username'} />
                </Form.Item>
                {seriesMode && grouped && analysisMode !== 'search_match' ? (
                  <Form.Item
                    label="Sequential refinement"
                    tooltip={fieldHelp('Sequential refinement', 'Each pattern starts from the refined phases and lattice parameters of the previous one; the search runs again when that fit leaves peaks unexplained.')}
                  >
                    <Switch
                      checked={sequentialSeries}
                      onChange={setSequentialSeries}
                      aria-label="Sequential refinement"
                    />
                  </Form.Item>
                ) : null}
              </div>
            </Card>

            <Card name="chemistry" title="Analysis setup">
              <Form.Item
                label="Analysis mode"
                name="analysis_mode"
                extra={<div style={{ fontSize: 'var(--dara-font-12)', color: 'var(--dara-text-secondary)', marginTop: 4 }}>{MODE_NOTES[analysisMode]}</div>}
              >
                <Radio.Group className="dara-mode-radio" name="analysis_mode" optionType="button" buttonStyle="solid" disabled={Boolean(phaseSet) || Boolean(batch?.running)}
                  options={Object.entries(MODE_LABELS).map(([value, label]) => ({ value, label }))} />
              </Form.Item>
              <div className="dara-field-row wide-cells">
                {/* Known-phase refinement and Reaction check run on the formulas directly, so Elements is hidden there. */}
                {SEARCH_MODES.includes(analysisMode) ? <Form.Item label="Elements" name="elements" dependencies={['precursor_formulas']}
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
                  tooltip={fieldHelp('Elements', 'Click a selected element again in the periodic table to mark it required; leave blank to derive from formulas.')}
                  // Nothing to show: no extra row (antd reserves its height even when empty).
                  extra={showRequiredTags || otherRecent.length ? <>
                    {showRequiredTags ? (
                      <div className="dara-must-tags" ref={requiredRow}>
                        <span className="dara-must-label">{`Required${requiredScope}:`}</span>
                        {requiredShown.map(el => (
                          <Tooltip key={el} title={`Remove required mark for ${el}`} trigger={['hover', 'focus']}>
                            <Tag
                              className="is-required"
                              role="button"
                              tabIndex={0}
                              aria-label={`Remove required mark for ${el}`}
                              onClick={() => unrequireElement(el)}
                              onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); unrequireElement(el, true); } }}
                            >
                              {el}
                            </Tag>
                          </Tooltip>
                        ))}
                      </div>
                    ) : null}
                    {otherRecent.length ? <div className="dara-recent">
                      <span className="dara-must-label">Recent:</span>
                      {otherRecent.slice(0, 5).map(set => {
                        const apply = () => {
                          form.setFieldsValue({ elements: set.join(', ') });
                          autoElements.current = null;
                          setRequired([]);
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
                  </> : null}>
                  <ElementsField
                    aria-label="Elements"
                    onBlur={() => {
                      const value = form.getFieldValue('elements') || '';
                      const { text, symbols } = checkElements(value);
                      if (value.trim() && text !== value) form.setFieldValue('elements', text);
                      const kept = keptRequired(requiredRef.current, symbols);
                      if (kept !== requiredRef.current) setRequired(kept);
                    }}
                    picker={
                      <>
                        <Button ref={periodicButton} icon={<TableOutlined aria-hidden="true" />} aria-haspopup="dialog" aria-expanded={periodicOpen} onClick={() => setPeriodicOpen(true)}>Periodic table</Button>
                        <Modal title="Elements" open={periodicOpen} onCancel={closePeriodic} footer={null} width={616} centered>
                          <PeriodicTablePicker
                            open={periodicOpen}
                            allowed={elementCheck.symbols}
                            required={requiredShown}
                            showRequired={searchOnly}
                            onChange={change => {
                              const next = pickerChemistry(change);
                              setPickedElements(next.elements);
                              // Off <-> On outside Search-match: keep required marks for retained elements.
                              if (searchOnly) setRequired(next.required);
                              else setRequired(keptRequired(requiredRef.current, next.elements));
                              form.validateFields(['elements']).catch(() => {});
                            }}
                          />
                        </Modal>
                      </>
                    }
                  />
                </Form.Item> : null}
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
                    name="precursor_formulas"
                    rules={[{ required: !SEARCH_MODES.includes(analysisMode), message: FORMULA_REQUIRED[analysisMode] || 'Chemical formulas required.' },
                      // Each entry is checked against the element table at the field, in every mode (the server refuses it too).
                      { validator: (_, value) => (formulaError(value) ? Promise.reject(new Error(formulaError(value))) : Promise.resolve()) }]}
                    tooltip={fieldHelp(FORMULA_LABELS[analysisMode] || 'Expected formulas', FORMULA_HELP[analysisMode] || FORMULA_HELP.elemental)}
                    extra={offeredFormulas ? <span className="dara-recent">From the file name:
                      <Button type="link" size="small" onClick={() => {
                        form.setFieldsValue({ precursor_formulas: offeredFormulas.join(', ') });
                        form.validateFields(['precursor_formulas', 'elements']).catch(() => {});
                      }}>{`Use ${offeredFormulas.join(', ')}`}</Button></span> : null}>
                    <Input aria-label={FORMULA_LABELS[analysisMode] || 'Expected formulas'} placeholder="In2O3, La(OH)3, TiO2" autoComplete="off" />
                  </Form.Item>
                )}
              </div>
              {analysisMode === 'reaction' ? (
                <div className="dara-field-row wide-cells">
                  <Form.Item label="Temperature (°C)" name="temperature" rules={[{ required: true, message: 'Temperature required.' }]}>
                    <InputNumber min={REACTION_TEMPERATURE.min} max={REACTION_TEMPERATURE.max} style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item label="Atmosphere" name="atmosphere">
                    <Select options={ATMOSPHERES.map(([value, label]) => ({ value, label }))} />
                  </Form.Item>
                </div>
              ) : null}
              {searchOnly ? null : <button type="button" className="dara-advanced-toggle" style={{ paddingBottom: 8 }} aria-expanded={standardOpen} aria-controls="dara-standard-body"
                onClick={() => setStandardOpen(open => !open)}>
                <RightOutlined aria-hidden="true" />
                <span>Internal standard (optional)</span>
                <span className="note">For absolute phase amounts</span>
              </button>}
              <div id="dara-standard-body" hidden={searchOnly || !standardOpen}>
                <div className="dara-field-row wide-cells">
                  <Form.Item label="Standard formula" name="standard_formula" dependencies={['standard_wt']}
                    rules={[({ getFieldValue }) => ({ validator: (_, value) => (getFieldValue('standard_wt') != null && !(value || '').trim()
                      ? Promise.reject(new Error('Standard formula required.')) : Promise.resolve()) }),
                      { validator: (_, value) => (formulaError(value) ? Promise.reject(new Error(formulaError(value))) : Promise.resolve()) }]}>
                    <AutoComplete placeholder="Si" allowClear options={COMMON_STANDARDS.map(value => ({ value }))}
                      onKeyDown={event => { if (event.key === 'Escape' && event.target.value) event.preventDefault(); }} />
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

            <Card name="instrument" title="Instrument">
              <Form.Item
                label="Instrument profile"
                tooltip={fieldHelp('Instrument profile', 'fds: fixed divergence slit; ads: automatic divergence slit')}
                extra={!searchOnly && selected && !selected.verified && !selected.calibration
                  ? 'Unverified instrument profile — calibrate against a standard before size/strain analysis.'
                  : null}
              >
                <Form.Item name="instrument_profile" noStyle>
                  {/* The Synchrotron switch is the one control for the synchrotron profile: while it is on, the list shows only that profile. */}
                  <Select showSearch optionFilterProp="search" aria-label="Instrument profile" style={{ width: '100%' }} disabled={synchrotron}
                    options={(synchrotron ? ['synchrotron'] : instrumentNames.filter(name => name !== 'synchrotron')).map(name => ({ value: name, search: instrumentLabel(name),
                      label: fwhmCurves[name] ? <>{instrumentLabel(name)} <span className="dara-dim">(FWHM curve {curveText(fwhmCurves[name])})</span></> : instrumentLabel(name) }))} />
                </Form.Item>
                <div className="dara-instrument-actions">
                  <InstrumentManager buttonLabel="Register profile…" buttonSize="small" onRegistered={profile => {
                    setInstrumentNames(previous => withName(previous, profile.id));
                    setInstrumentDetails(previous => ({ ...previous, [profile.id]: profile }));
                    if (profile.has_sav) setCalibratable(previous => withName(previous, profile.id));
                    selectLabProfile(profile.id);
                  }} />
                  <CalibrateProfile profile={selectedInstrument} enabled={calibratable.includes(selectedInstrument)}
                    wavelength={watchedWavelengthLab || 'Cu'} onCalibrated={(profile, curve) => {
                      if (curve?.usable) setFwhmCurves(previous => ({ ...previous, [profile.id]: curve }));
                      setInstrumentNames(previous => withName(previous, profile.id));
                      setInstrumentDetails(previous => ({ ...previous, [profile.id]: profile }));
                      setCalibratable(previous => withName(previous, profile.id));
                      // a calibration that failed its checks is saved but only used when picked
                      if (profile.calibration?.passed) selectLabProfile(profile.id);
                    }} />
                  {selectedInstrument && selectedInstrument !== 'synchrotron'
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
                  <Form.Item label="Radiation" name="wavelength_lab" rules={[{ required: true, message: 'Radiation required.' }]}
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
                  <Switch size="small" onChange={checked => {
                    setSynchrotron(checked);
                    if (checked) {
                      // Switching off brings back the laboratory profile chosen before.
                      const current = form.getFieldValue('instrument_profile');
                      if (current && current !== 'synchrotron') setPreviousInstrument(current);
                      form.setFieldsValue({ instrument_profile: 'synchrotron' });
                    } else {
                      form.setFieldsValue({ instrument_profile: previousInstrument });
                    }
                  }} />
                </Form.Item>
              </div>
              <div className="dara-field-row wide-cells">
                <Form.Item label="2θ range (°)">
                  <Space>
                    <Form.Item name="two_theta_min" noStyle><InputNumber min={0} max={180} placeholder="Start" aria-label="Analysis start angle" style={{ width: 96 }} /></Form.Item>
                    <span>to</span>
                    {/* The range's one error, for both angles: reversed, or (a pattern loaded) outside the measured range as the server checks it. */}
                    <Form.Item name="two_theta_max" noStyle dependencies={['two_theta_min']}
                      rules={[({ getFieldValue }) => ({ validator: (_, value) => {
                        const err = rangeError(getFieldValue('two_theta_min'), value, measured);
                        return err ? Promise.reject(new Error(err)) : Promise.resolve();
                      } })]}><InputNumber min={0} max={180} placeholder="End" aria-label="Analysis end angle" style={{ width: 96 }} /></Form.Item>
                  </Space>
                </Form.Item>
                <Form.Item label="Excluded 2θ intervals (°)">
                  <Form.List name="excluded_ranges">
                    {(fields, { add, remove }) => (
                      <Space direction="vertical" style={{ width: '100%' }}>
                        {fields.map(field => {
                          const rowErrors = [
                            ...(form.getFieldError(['excluded_ranges', field.name, 0]) || []),
                            ...(form.getFieldError(['excluded_ranges', field.name, 1]) || []),
                          ];
                          return (
                            <div key={field.key} className="dara-excluded-row">
                              <Space align="start">
                                <Form.Item name={[field.name, 0]} dependencies={[['excluded_ranges', field.name, 1]]} style={{ marginBottom: 0 }}
                                  rules={[({ getFieldValue }) => ({ validator: (_, value) => (value == null && getFieldValue(['excluded_ranges', field.name, 1]) != null
                                    ? Promise.reject(new Error('Start angle required')) : Promise.resolve()) })]}>
                                  <InputNumber min={0} max={180} placeholder="Start" aria-label="Excluded interval start" style={{ width: 96 }} />
                                </Form.Item>
                                <span style={{ lineHeight: '32px' }}>to</span>
                                <Form.Item name={[field.name, 1]} dependencies={[['excluded_ranges', field.name, 0]]} style={{ marginBottom: 0 }}
                                  rules={[({ getFieldValue }) => ({ validator: (_, value) => {
                                    // An empty row is ignored; a half-filled, reversed, or out-of-range one is an error.
                                    const start = getFieldValue(['excluded_ranges', field.name, 0]);
                                    if (value == null) return start != null ? Promise.reject(new Error('End angle required')) : Promise.resolve();
                                    if (start != null && value <= start) return Promise.reject(new Error('End must exceed start'));
                                    if (start != null && value != null) {
                                      const problem = intervalProblem([Number(start), Number(value)], measured ? [measured.min, measured.max] : null);
                                      if (problem) return Promise.reject(new Error(problem));
                                    }
                                    return Promise.resolve();
                                  } })]}>
                                  <InputNumber min={0} max={180} placeholder="End" aria-label="Excluded interval end" style={{ width: 96 }} />
                                </Form.Item>
                                <Button type="text" icon={<CrispMinusIcon aria-hidden="true" />} onClick={() => remove(field.name)} aria-label="Remove excluded interval" />
                              </Space>
                              {rowErrors.length ? <div className="dara-excluded-error" role="alert">{rowErrors[0]}</div> : null}
                            </div>
                          );
                        })}
                        <Button type="dashed" icon={<PlusOutlined aria-hidden="true" />} onClick={() => add([null, null])}>Add excluded interval</Button>
                      </Space>
                    )}
                  </Form.List>
                </Form.Item>
              </div>
            </Card>

            <section className="dara-card dara-card-advanced" aria-label="Advanced options">
              <button type="button" className="dara-advanced-toggle" aria-expanded={advancedOpen} aria-controls="dara-advanced-body"
                onClick={() => setAdvancedOpen(open => !open)}>
                <RightOutlined aria-hidden="true" />
                <h2 className="dara-card-title">Advanced</h2>
                {/* The changed settings by name, in the text itself (the end is cut when long). */}
                {hasAdvancedChanges
                  ? <span className="note changed">{`Changed: ${changedAdvanced.join(', ')}`}</span>
                  : <span className="note">{searchOnly ? 'Databases, library CIFs' : 'Databases, limits, refinement, extra CIFs'}</span>}
              </button>
              <div id="dara-advanced-body" className="dara-advanced-body" hidden={!advancedOpen}>
                <Form.Item label="Reference databases">
                  <Space wrap size={[16, 8]}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Form.Item name="use_cod" valuePropName="checked" noStyle>
                      <Switch checkedChildren="COD" unCheckedChildren="COD" />
                    </Form.Item><span>experimental</span></span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Form.Item name="use_mp" valuePropName="checked" noStyle>
                      <Switch checkedChildren="MP" unCheckedChildren="MP" />
                    </Form.Item><span>computed supplement</span></span>
                    <MpKeyStatus />
                    <StructureLibrary />
                  </Space>
                </Form.Item>
                <div className="dara-field-row">
                  {/* Left blank, a number runs with its default, shown as the placeholder. A field with a help button in its
                      label has its own name: the button would be read as part of it. */}
                  <Form.Item label="MP E-hull cutoff (eV/atom)" name="mp_e_hull_cutoff">
                    <InputNumber aria-label="MP E-hull cutoff (eV/atom)" min={0} max={1} step={0.01} placeholder="0.05" style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item label="Maximum MP structures" name="max_mp_structures">
                    <InputNumber min={1} max={1000} placeholder="100" style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item label="Reference screening limit (s)" name="screening_timeout_s" hidden={searchOnly}
                    tooltip={fieldHelp('Reference screening limit', 'Time for the test fit of each reference structure; one that takes longer is left out.')}>
                    <InputNumber aria-label="Reference screening limit (s)" min={60} max={1200} step={30} placeholder="300" style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item label="Maximum analysis time (min)" name="max_analysis_minutes" hidden={searchOnly}
                    tooltip={fieldHelp('Maximum analysis time', 'Stops search at limit and returns best partial result.')}>
                    <InputNumber aria-label="Maximum analysis time (min)" min={5} max={720} placeholder="No limit" style={{ width: '100%' }} />
                  </Form.Item>
                </div>
                {/* Known-phase refinement refines every listed phase: nothing to pre-filter there. */}
                <Form.Item label="Candidate pre-filter" name="candidate_prefilter" valuePropName="checked" hidden={!prefilterUsed}
                  tooltip={fieldHelp('Candidate pre-filter', 'Skip references whose strongest peaks are absent.')}>
                  <Switch aria-label="Candidate pre-filter" />
                </Form.Item>
                {searchOnly ? null : <RefinementControlsEditor bare hasSaved={Boolean(cloneSource)} value={refinementControls} onChange={setRefinementControls} />}
                {cloneSource?.additional_cif_count > 0 && !searchOnly ? (
                  <Form.Item label={`Reuse ${cloneSource.additional_cif_count} saved reference CIFs`} name="reuse_additional_cifs" valuePropName="checked">
                    <Switch />
                  </Form.Item>
                ) : null}
                <ReferenceLibraryField library={library} />
                <Form.Item label="Additional reference CIFs" name="additional_phases" valuePropName="fileList" getValueFromEvent={event => event?.fileList} hidden={searchOnly}>
                  <UploadButton beforeUpload={() => false} multiple accept=".cif" icon={<UploadOutlined aria-hidden="true" />}>
                    Select CIF files
                  </UploadButton>
                </Form.Item>
              </div>
            </section>
          </div>

          <div className="dara-submit-side">
            <Card name="run" title="Run">
              <dl className="dara-run-summary">
                <dt>Pattern</dt><dd>{patternSummary}</dd>
                <dt>Mode</dt><dd>{[MODE_LABELS[analysisMode] || analysisMode, ...modeParts(shown)].join(', ')}</dd>
                {activeModifiers.length ? <><dt>Modifiers</dt><dd>{activeModifiers.join(', ')}</dd></> : null}
              </dl>
              {searchOnly ? null : <EstimateAlert estimate={estimate} loading={estimating} prefilter={prefilterOn} />}
              {noDatabase ? <Alert type="warning" showIcon message="COD and MP disabled; only library and uploaded CIFs will be searched." /> : null}
              {!searchOnly || seriesMode ? null : <QuickRankingSummary quick={quick} />}
              {quick.shown ? null : msgAlert}
              {searchOnly ? <div className="dara-run-actions single">
                {seriesMode ? <div>
                  <Button type="primary" size="large" block onClick={identifyAll} loading={batch?.running} disabled={!identifyReady}>
                    {`Identify all${seriesCount ? ` (${seriesCount})` : ''}`}
                  </Button>
                  {batchDone || seriesCount < 2 ? <p className="dara-run-action-note">{batchDone
                    ? <>{`${batchDone.filter(entry => entry.state === 'done').length} of ${batchDone.length} identified. `}
                      {!batchSaved ? 'Nothing saved.' : batch.seriesId ? <GuardedLink to={`/series/?id=${encodeURIComponent(batch.seriesId)}`}>Open in Series</GuardedLink>
                        : <GuardedLink to="/results/">Open Results</GuardedLink>}</>
                    : 'At least 2 files required'}</p> : null}
                </div> : <div>
                  <Button type="primary" size="large" block onClick={openSearchMatch} disabled={!quickReady}>
                    {quick.ranked ? 'Open search-match' : 'Run search-match'}
                  </Button>
                  {quickNote ? <p className="dara-run-action-note">{quickNote}</p> : null}
                </div>}
              </div> : <div className="dara-run-actions single">
                <div>
                  <Button type="primary" size="large" block onClick={() => onSubmit()} loading={spinning}
                    // Nothing to analyse yet: no pattern (a rerun reuses the original one) and fewer than 2 readable series files;
                    // a Reaction check without Materials Project (the server refuses it).
                    disabled={spinning || loadingClone || unreadable || needsMp || (phaseSet && !phaseSet.phases) || (seriesMode ? seriesCount < 2 : !watchedPattern && !cloneSource)}>
                    {`${seriesMode && grouped ? 'Run series' : 'Run analysis'}${seriesMode && seriesCount ? ` (${filesText(seriesCount)})` : ''}`}
                  </Button>
                  {seriesMode && seriesCount < 2 ? <p className="dara-run-action-note">At least 2 files required</p> : null}
                  {needsMp ? <p className="dara-run-action-note">Requires Materials Project: turn on MP under Advanced.</p> : null}
                </div>
              </div>}
              {submittedTasks.length ? <ul className="dara-run-submitted" aria-label="Submitted from this page">
                {submittedTasks.map(task => <li key={task.id}>
                  {/* Leaving through the page's own question, like the header's links. */}
                  {task.count ? <>Submitted: <GuardedLink to="/results/">{`${task.count} analyses`}</GuardedLink></>
                    : <>Submitted: <GuardedLink to={`/task/?id=${task.id}`}>{`Task ${task.id}`}</GuardedLink>{task.name ? <span className="dara-dim">{` ${task.name}`}</span> : null}</>}
                </li>)}
              </ul> : null}
              {usingRemembered && !cloneSource ? (
                <div className="dara-run-footer">
                  <span>Saved defaults active</span>
                  <Button type="link" size="small" style={{ padding: 0, height: 'auto', fontSize: 'var(--dara-font-12)' }} onClick={resetToDefaults}>Reset</Button>
                </div>
              ) : null}
            </Card>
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
