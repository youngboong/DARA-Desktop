import React, { useEffect, useRef, useState } from 'react';
import Loadable from 'react-loadable';
import styled from 'styled-components';
import { Alert, Button, Checkbox, Input, InputNumber, message, Popover, Progress, Radio, Slider, Space, Spin, Switch, Table, Tag, Tooltip } from 'antd';
import { ArrowLeftOutlined, CloseOutlined, DownOutlined, FilterOutlined, PlusOutlined, ReloadOutlined, RightOutlined, SearchOutlined, WarningOutlined, ZoomOutOutlined } from '@ant-design/icons';
import { navigate } from 'gatsby';
import ChemicalFormula from './ChemicalFormula';
import PeriodicTablePicker from './PeriodicTablePicker.js';
import { progressPercent } from './structureLibrary.mjs';
import {
  MAX_REFINE, SORTERS, assignColors, backgroundLabel, backgroundSettings as automaticBackground, backgroundSettings, backgroundTraces, combinationText, taskRankingBody, defaultSelection, nextMatches, overlayTraces, pollDelay, poolText,
  progressText, rankingNotes, rankingRows, unrankedRows, refineSelection, requestKey, rowKeyAction, sourceInfo, suggestedKeys, toggleKey,
  mismatchView, poolSources, startingPoints, unexplainedMarkers, unexplainedStatus, weakNotSelected, windowRange, withPoints, withResidualProfile, zoomWindow,
  alternativeGroups, alternativeOf, alternativeRecords, unexplainedRows, peakTitle, peakCandidateRows, withPreviewRow, zoomAfterRelayout,
  withAddedRow, peakFocusShapes, curveAt, nextColor, GRANULARITY, BENDING, kalphaPair, stripKalpha2,
  nearestPeakTwoTheta, nextRowIndex,
} from './quickRanking.mjs';
import { viewChangeFromRelayout } from './plotNavigation.mjs';
import { addAnchor, anchorError, curveWarnings, pchip, removeAnchor } from './backgroundAnchors.mjs';

const Plot = Loadable({ loader: () => import('./RefinementPlotly'), loading: () => <div className="dara-qr-plot-area" /> });
const URL = process.env.NODE_ENV === 'production' ? '/api' : 'http://localhost:8001/api';
const DOUBLE_CLICK_MS = 300; // Plotly's default doubleClickDelay

// A cancelled job stops on the server; older servers have no DELETE, so its errors are ignored.
// Each job is cancelled once (a Cancel and the poll loop noticing it would send two DELETEs).
const cancelled = new Set();
const cancelJob = (id, keepalive = false) => {
  if (!id || cancelled.has(id)) return;
  cancelled.add(id);
  fetch(`${URL}/quick-ranking/${id}`, { method: 'DELETE', keepalive }).catch(() => {});
};
// The pattern a request ranks: the uploaded file, or the stored pattern of a task.
const patternOf = body => {
  const file = body.get('pattern_file');
  return file && typeof file === 'object' ? `${file.name}|${file.size}|${file.lastModified}` : `task:${body.get('source_task_id')}`;
};

/**
 * State of the quick ranking (search-match) of the submission page; it lives with the page, so the
 * last ranking survives "Back to setup". `buildRequest()` returns the multipart body (pattern file,
 * elements, formulas, wavelength, range) or throws an Error with a user message; a body with
 * `source_task_id` and no file ranks the stored pattern of that task (a rerun).
 * Opening the workspace pushes a history entry, so the browser's Back returns to the setup.
 */
export function useQuickRanking(buildRequest) {
  const [shown, setShown] = useState(false);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const [state, setState] = useState({ status: 'idle' }); // + key, data | error | progress
  const [selected, setSelectedKeys] = useState([]);
  const [colors, setColors] = useState({});
  const [focused, setFocused] = useState(null);
  const [theoretical, setTheoretical] = useState(false);
  const [refining, setRefining] = useState(false);
  const [identifying, setIdentifying] = useState(false);
  const [residual, setResidual] = useState(null); // {key, data} | {key, error} of the current selection
  const run = useRef(0);
  const job = useRef(null);
  const scroll = useRef(0);
  const status = useRef(state.status);
  status.current = state.status;
  const ownBack = useRef(false); // a history.back() of close(): its popstate is not the user's Back
  const returnTo = useRef(null); // opened from a task's "Review matches": Back returns to that task page
  const background = useRef(null); // accepted "Background…" settings, sent with every ranking request
  const backgroundFor = useRef(null); // the pattern they were set on: another pattern ranks with the automatic background
  const preselect = useRef(null); // reference ids to select when the next ranking finishes (a reopened identification)

  const setSelected = keys => {
    setSelectedKeys(keys);
    setColors(previous => assignColors(previous, keys));
  };
  const request = includeTheoretical => {
    const body = buildRequest();
    body.set('include_theoretical', String(includeTheoretical));
    const settings = backgroundOf(body);
    if (settings) body.set('background', JSON.stringify(settings));
    return body;
  };
  // The accepted background settings when they were set on the pattern of `body`, else none.
  const backgroundOf = body => (background.current && backgroundFor.current === patternOf(body) ? background.current : null);
  const setBackground = settings => {
    background.current = settings;
    try { backgroundFor.current = patternOf(buildRequest()); } catch (error) { backgroundFor.current = null; }
  };
  let currentKey = null;
  try { currentKey = requestKey(request(theoretical).entries()); } catch (error) { /* no pattern yet */ }

  /**
   * Ranks with the setup's inputs. `keepSelection` (Run again, Theoretical structures, a new
   * background) ticks the selected structures again where the new ranking has them; otherwise the
   * new ranking starts from its suggestion (a ticked row of an earlier ranking is not refined with it).
   */
  const start = async (includeTheoretical = theoretical, { keepSelection = false } = {}) => {
    let body;
    try {
      body = request(includeTheoretical);
    } catch (error) {
      setState({ status: 'error', error: String(error.message || error) });
      return;
    }
    const sequence = ++run.current;
    cancelJob(job.current);
    job.current = null;
    if (keepSelection && selected.length && !preselect.current) preselect.current = [...selected];
    setSelected([]);
    setFocused(null);
    const key = requestKey(body.entries());
    setState({ status: 'pending', key, progress: { phase: 'listing' } });
    const storedTask = body.get('source_task_id');
    try {
      let response = await fetch(storedTask ? `${URL}/task/${storedTask}/quick-ranking` : `${URL}/quick-ranking`, storedTask
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(taskRankingBody(body.entries())) }
        : { method: 'POST', body });
      let data = await response.json().catch(() => ({}));
      for (let attempt = 0; response.ok && data.status === 'pending'; attempt += 1) {
        if (sequence !== run.current) { cancelJob(data.job_id); return; }
        job.current = data.job_id;
        setState({ status: 'pending', key, progress: data });
        await new Promise(resolve => setTimeout(resolve, pollDelay(attempt)));
        if (sequence !== run.current) return;
        response = await fetch(`${URL}/quick-ranking/${data.job_id}`);
        data = await response.json().catch(() => ({}));
      }
      if (sequence !== run.current) return;
      job.current = null;
      if (!response.ok) throw new Error(data.detail || 'Search-match failed.');
      if (data.status === 'error') throw new Error(data.error || 'Search-match failed.');
      setState({ status: 'done', key, data });
      const asked = preselect.current || [];
      const wanted = asked.filter(source => (data.ranking || []).some(row => row.source === source));
      preselect.current = null;
      if (asked.length > wanted.length) {
        const missing = asked.length - wanted.length;
        message.warning(`${missing} of the ${asked.length} selected phases ${missing === 1 ? 'is' : 'are'} not in this ranking${
          wanted.length ? '' : ': the suggestion is selected instead'}.`, 8);
      }
      setSelected(wanted.length ? wanted : defaultSelection(data));
    } catch (error) {
      if (sequence === run.current) setState({ status: 'error', key, error: String(error.message || error) });
    }
  };
  const cancel = () => {
    run.current += 1;
    cancelJob(job.current);
    job.current = null;
    setState({ status: 'idle' });
  };

  useEffect(() => {
    // A reload or a closed tab stops a running ranking too: it would hold the server's one ranking slot.
    const stop = () => cancelJob(job.current, true);
    window.addEventListener('pagehide', stop);
    return () => { window.removeEventListener('pagehide', stop); run.current += 1; cancelJob(job.current); };
  }, []);

  const closeView = restoreScroll => {
    if (status.current === 'pending') cancel();
    setShown(false);
    if (restoreScroll) requestAnimationFrame(() => window.scrollTo(0, scroll.current));
  };
  // Browser Back from the workspace: back to the setup, as "Back to setup" (to the task page when opened
  // from one); Forward shows it again.
  useEffect(() => {
    const onPop = event => {
      if (ownBack.current) { ownBack.current = false; return; }
      if (!event.state?.daraQuick && returnTo.current) navigate(returnTo.current, { replace: true });
      else if (!event.state?.daraQuick) closeView(true);
      else if (!shownRef.current) { scroll.current = window.scrollY; setShown(true); window.scrollTo(0, 0); }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // What is left after the selected phases: unexplained peaks and the best matches for them.
  // Debounced; answered in well under a second from the finished job's pool.
  const jobId = state.status === 'done' ? state.data?.job_id : null;
  const selectionKey = selected.join('|');
  useEffect(() => {
    if (!jobId || !selected.length) { setResidual(null); return undefined; }
    const key = `${jobId}|${selectionKey}`;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`${URL}/quick-ranking/${jobId}/residual`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ selected }),
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(response.status === 404 ? 'Search-match session expired; re-run.'
            : response.status === 409 ? 'Search-match still running.' : body.detail || 'Residual calculation failed');
        }
        if (current) setResidual({ key, data: body });
      } catch (error) {
        if (current) setResidual({ key, error: String(error.message || error) });
      }
    }, 250);
    return () => { current = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, selectionKey]);
  const residualKey = jobId && selected.length ? `${jobId}|${selectionKey}` : null;

  const ranked = state.status === 'done' && state.key === currentKey ? state.data : null;
  return {
    shown, state, selected, setSelected, colors, focused, setFocused, theoretical, refining, identifying, ranked, start, cancel,
    backLabel: returnTo.current ? 'Back to result' : 'Back to setup',
    // The residual of the current selection (`stale` while the newer one is on its way).
    residual: residual ? { ...residual, stale: residual.key !== residualKey } : null,
    /**
     * Shows the workspace: the last ranking when its inputs are unchanged, else a new one. A stored
     * search-match reopens with `{selected, background, theoretical}`: a new ranking with those
     * settings, its reference ids selected where the ranking has them.
     */
    open(stored = null, from = null) {
      returnTo.current = from;
      scroll.current = window.scrollY;
      setShown(true);
      if (!window.history.state?.daraQuick) window.history.pushState({ ...(window.history.state || {}), daraQuick: true }, '');
      window.scrollTo(0, 0);
      if (stored) {
        setBackground(stored.background || null);
        preselect.current = stored.selected?.length ? [...stored.selected] : null;
        const withTheoretical = Boolean(stored.theoretical);
        setTheoretical(withTheoretical);
        start(withTheoretical);
        return;
      }
      if (!ranked && state.status !== 'pending') start(theoretical);
    },
    /** Back to the setup; a pending ranking is cancelled. */
    close(restoreScroll = true) {
      if (returnTo.current) { if (status.current === 'pending') cancel(); navigate(returnTo.current); return; }
      closeView(restoreScroll);
      if (window.history.state?.daraQuick) { ownBack.current = true; window.history.back(); }
    },
    /**
     * Adds `row` (a peak candidate or next match): the very record whose lines were shown, as a ranking
     * row of its own when the ranking lists its structure under another record.
     */
    addPhase(row) {
      if (!row?.source || selected.includes(row.source) || selected.length >= MAX_REFINE) return;
      setState(previous => (previous.status === 'done' ? { ...previous, data: withAddedRow(previous.data, row) } : previous));
      setSelected([...selected, row.source]);
    },
    toggleTheoretical(checked) {
      setTheoretical(checked);
      start(checked, { keepSelection: true });
    },
    /** Ranks again with HighScore-style background settings ({method, granularity, bending_factor, anchors}). */
    rankWithBackground(settings) {
      setBackground(settings);
      start(theoretical, { keepSelection: true });
    },
    /**
     * `onRefine({referenceIds, formulas})` resolves to whether a refinement was submitted; `extra`
     * keys (alternatives to tell apart) are refined with the selected phases.
     */
    async refine(onRefine, extra = []) {
      setRefining(true);
      let submitted = false;
      try {
        submitted = await onRefine(refineSelection(state.data, [...selected, ...extra]));
      } finally {
        setRefining(false);
      }
      return submitted; // on success the page opens the new task
    },
    /**
     * `onIdentify({referenceIds, background})` (selection order; the ranking's background settings,
     * base points included) saves the identification; resolves to whether it was saved.
     */
    async identify(onIdentify) {
      setIdentifying(true);
      try {
        // In ranking order, as a refinement takes them; the theoretical switch is stored so a reopened
        // identification ranks the same pool (an MP-only phase stays selectable).
        let settings = null;
        try { settings = backgroundOf(buildRequest()); } catch (error) { /* no pattern: none */ }
        await onIdentify({ referenceIds: refineSelection(state.data, selected).referenceIds, background: settings,
          alternatives: alternativeRecords(state.data, selected), theoretical });
      } finally {
        setIdentifying(false);
      }
    },
  };
}

/**
 * Steps of the greedy suggestion with formula subscripts: "Fe2O3 + ZnO (weak)". Names only: a step's
 * gain is a share of the intensity explained, and a percentage beside a formula reads as an amount.
 */
function Suggestion({ combination }) {
  return <span title={combinationText(combination)}>{combination.map((step, index) => <React.Fragment key={step.source}>
    {index ? ' + ' : ''}<ChemicalFormula formula={step.formula} />{step.weak ? ' (weak)' : ''}
  </React.Fragment>)}</span>;
}

/**
 * The background view of `settings` on the finished search-match `jobId` (its pattern, not ranked
 * again): `{two_theta, observed, intensity, settings}`. Throws an Error with a user message.
 */
async function backgroundView(jobId, settings) {
  let response;
  try {
    response = await fetch(`${URL}/quick-ranking/${jobId}/background`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings),
    });
  } catch (error) {
    throw new Error('Server unreachable');
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(response.status === 404 ? 'Search-match session expired; re-run.' : body.detail || `HTTP ${response.status}`);
  return body;
}

/**
 * The one Background control of the search-match (HighScore's "Determine Background"; the fit view's
 * Background uses the same words): the method: Automatic, Sonneveld & Visser with HighScore's
 * granularity and bending factor, or Manual points dragged on the plot. While the sliders move, the
 * curve is drawn on the measured pattern (`onShow(true)`, `onPreview(view)` from the finished job's
 * pattern); "Accept and rank again" ranks with it; Manual points opens the point editor (`onManual`).
 */
function BackgroundForm({ initial, jobId, open, onAccept, onPreview, onShow, onManual, onClose }) {
  const points = initial?.anchors?.length || 0;
  // Kept while the popover is closed (it is not destroyed): sliders moved and not accepted come back as left.
  const [settings, setSettings] = useState(() => ({ ...backgroundSettings(initial), ...(points ? { method: 'manual' } : {}) }));
  const [previewError, setPreviewError] = useState('');
  const set = (key, value) => {
    setSettings(previous => ({ ...previous, [key]: value }));
    if (key !== 'method' && onShow) onShow(true); // a moved slider shows its curve
  };
  useEffect(() => {
    if (!open) return undefined;
    const escape = event => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [open, onClose]);
  const manual = settings.method === 'manual';
  // One automatic method (Sonneveld & Visser); default values are sent as "auto".
  const tuned = !manual && (settings.granularity !== GRANULARITY.initial || settings.bending_factor !== BENDING.initial);
  const chosen = tuned ? { ...settings, method: 'sonneveld_visser' } : { method: 'auto' };
  const chosenKey = JSON.stringify(chosen);
  // The curve follows a dragged slider: a short debounce, earlier requests are not cancelled and an
  // answer older than the one shown is dropped, so the curve keeps moving while the slider does.
  const sent = useRef(0);
  const shownAnswer = useRef(0);
  useEffect(() => {
    if (!jobId || manual || !open) return undefined;
    const timer = setTimeout(async () => {
      const id = ++sent.current;
      try {
        const body = await backgroundView(jobId, chosen);
        if (id > shownAnswer.current) { shownAnswer.current = id; setPreviewError(''); onPreview(body); }
      } catch (error) {
        if (id > shownAnswer.current) setPreviewError(String(error.message || error));
      }
    }, 60);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, chosenKey, manual, open]);
  useEffect(() => { if (!open) sent.current += 1; }, [open]); // answers that arrive after closing are not shown
  const field = (id, label, key, range) => <div className="dara-qr-bg-field">
    <label htmlFor={id}>{label}</label>
    <InputNumber id={id} size="small" min={range.min} max={range.max} step={range.step} value={settings[key]} controls={false}
      onChange={value => { if (Number.isFinite(value)) set(key, Math.min(range.max, Math.max(range.min, value))); }} />
    <Slider min={range.min} max={range.max} step={range.step} value={settings[key]} aria-label={label}
      onChange={value => set(key, value)} tooltip={{ formatter: null }} />
  </div>;
  return <div className="dara-qr-bg-form">
    <Radio.Group size="small" value={manual ? 'manual' : 'auto'} optionType="button" onChange={event => set('method', event.target.value)} aria-label="Background method"
      options={[{ value: 'auto', label: 'Automatic' }, ...(onManual ? [{ value: 'manual', label: 'Manual points' }] : [])]} />
    {!manual ? <>
      {field('dara-qr-granularity', 'Granularity', 'granularity', GRANULARITY)}
      {field('dara-qr-bending', 'Bending factor', 'bending_factor', BENDING)}
    </> : null}
    {previewError && !manual ? <p className="dara-qr-bg-error" role="alert">{`Curve preview unavailable: ${previewError}`}</p> : null}
    {points && !manual ? <p className="dara-qr-bg-note">{`Replaces the ${points} manual points.`}</p> : null}
    <div className="dara-qr-bg-actions">
      {manual ? <Button type="primary" size="small" onClick={onManual}>Edit points</Button>
        : <Button type="primary" size="small" onClick={() => onAccept(chosen)}>Apply &amp; re-rank</Button>}
      {tuned ? <Button type="link" size="small" onClick={() => setSettings(previous => ({
        ...previous, granularity: GRANULARITY.initial, bending_factor: BENDING.initial }))}>{`Default (${GRANULARITY.initial}, ${BENDING.initial})`}</Button> : null}
    </div>
  </div>;
}

// Column definitions, shared by the candidate table and the side lists (one term per thing).
const HELP = {
  explains: 'Independent net intensity fraction explained (not wt%; refine to quantify)',
  rest: 'Residual net intensity fraction explained by this structure',
  peaks: 'Matched / total strong calculated peaks in range',
  peaksRest: 'Matched / total strong calculated peaks in residual',
  lattice: 'Best-fit lattice shift (d scale − 1)',
  line: 'Relative line intensity at this peak (% of phase max)',
  height: 'Residual net intensity at this peak (counts)',
  flags: 'picked: suggested; weak: minor share; polymorph: other polymorphs ranked; theoretical: computed (MP); variant of: same structure as higher row',
};

/** "Ia-3 (206)" with the symbol set as a space group; a bare number when there is no symbol. */
const SpaceGroup = ({ row }) => (row.spacegroup_symbol
  ? <><ChemicalFormula formula={row.spacegroup_symbol} />{` (${row.spacegroup})`}</> : String(row.spacegroup ?? '—'));

/** Why an Add is not possible for `row`, or null (the row and its button add it). */
const addBlocked = (row, selected) => (selected.includes(row.source) ? 'Selected'
  : selected.length >= MAX_REFINE ? `At most ${MAX_REFINE} phases` : null);

/**
 * One candidate that can be added (a peak candidate or a next match): a click on the row adds it,
 * hovering or focusing previews its sticks. The "+" button is the same action for the keyboard.
 */
function AddRow({ row, selected, onAdd, onPreview, children }) {
  const blocked = addBlocked(row, selected);
  return <li className={`dara-qr-add-row${blocked ? ' is-blocked' : ''}`} data-add-row
    onClick={blocked ? undefined : () => onAdd(row)} onMouseEnter={() => onPreview(row)} onFocus={() => onPreview(row)}>
    <div className="dara-qr-phase">
      <div><ChemicalFormula formula={row.formula} /> <span className="meta"><SpaceGroup row={row} /></span></div>
      <div className="meta">{row.sourceLabel}</div>
    </div>
    {children}
    <Tooltip title={blocked} placement="left">
      <Button size="small" type="text" className="dara-qr-add" icon={<PlusOutlined />} disabled={Boolean(blocked)}
        aria-label={`Add ${row.formula} ${row.sourceLabel}`} onClick={event => { event.stopPropagation(); onAdd(row); }} />
    </Tooltip>
  </li>;
}

/**
 * The pool's candidates with a strong line at one unexplained peak (the d-spacing lookup of a classical
 * search-match), inline under the peak's row so the plot and the previewed sticks stay in view.
 * Hovering or focusing a row previews its sticks; a click on it (or its "+") adds it. Esc, a click
 * outside or the close button dismisses it with nothing changed.
 */
function PeakCandidates({ peak, lookup, rows, selected, onAdd, onPreview, onClose }) {
  const panel = useRef(null);
  useEffect(() => {
    const outside = event => {
      // a peak row toggles the panel itself; a marker click on the plot selects another peak
      if (panel.current && !panel.current.contains(event.target) && !event.target.closest?.('.dara-qr-peak-row, .js-plotly-plot')) onClose(false);
    };
    const escape = event => { if (event.key === 'Escape') onClose(true); };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', escape); };
  }, [onClose]);
  // Bring the panel into view: the side column scrolls first, the page only as far as needed.
  useEffect(() => { panel.current?.scrollIntoView({ block: 'nearest' }); }, [lookup]);
  const found = lookup?.data ? peakCandidateRows(lookup.data, rows) : [];
  let content;
  if (!lookup) content = <p className="dara-qr-empty is-stale">Searching candidates…</p>;
  else if (lookup.error) content = <p className="dara-qr-empty" role="alert">{lookup.error}</p>;
  else if (!found.length) {
    content = <p className="dara-qr-peak-none">No matching candidates at this peak</p>;
  } else {
    content = <ul onMouseLeave={() => onPreview(null)}>
      <li className="dara-qr-list-head"><span>Phase</span>
        <Tooltip title={HELP.line}><span className="dara-num">Line</span></Tooltip>
        <Tooltip title={HELP.peaksRest}><span className="dara-num">Peaks</span></Tooltip>
        <Tooltip title={HELP.rest}><span className="dara-num">Residual</span></Tooltip><span /></li>
      {found.map(row => <AddRow key={row.source} row={row} selected={selected} onAdd={onAdd} onPreview={onPreview}>
        <span className="dara-num" aria-label={`Line ${row.lineText} at ${row.line?.two_theta}°`}>{row.lineText}</span>
        <span className="dara-num" aria-label={`Peaks ${row.peaksText}`}>{row.peaksText}</span>
        <span className="dara-num" aria-label={`Explains ${row.scoreText} of residual`}>{row.scoreText}</span>
      </AddRow>)}
    </ul>;
  }
  return <div className="dara-qr-peak-panel" ref={panel} id={`dara-qr-peak-${peak.key}`} role="region" aria-label={peakTitle(peak)}
    aria-busy={!lookup || undefined}>
    <div className="dara-qr-peak-title"><span>{peakTitle(peak)}</span>
      <Button type="text" size="small" icon={<CloseOutlined />} aria-label="Close" onClick={() => onClose(true)} /></div>
    {content}
  </div>;
}

/**
 * What the selected phases leave: the number of unexplained peaks (the selection's status), the
 * peaks themselves (a click looks up the candidates with a line there) and the best matches for what
 * is left while one would still add a meaningful share; a click on a match adds it. `lastAdd` notes a
 * peak that stays unexplained after the phase added for it.
 */
function ResidualPanel({ residual, rows, selected, onAdd, onPreview, peak, onPeak, peakLookup, lastAdd }) {
  if (!residual) return <section className="dara-qr-left" aria-label="Residual peaks"><p className="dara-qr-left-status is-stale">Computing residual…</p></section>;
  if (residual.error) return <section className="dara-qr-left" aria-label="Residual peaks"><p className="dara-qr-empty">{residual.error}</p></section>;
  const left = residual.data;
  const peaks = unexplainedRows(left);
  const open = peaks.length > 0;
  const next = nextMatches(left, rows);
  const stayed = !residual.stale && lastAdd?.peak && lastAdd.selection === selected.join('|') ? lastAdd : null;
  return <section className="dara-qr-left" aria-label="Residual peaks" aria-busy={residual.stale || undefined}>
    <p className={`dara-qr-left-status${open ? ' is-open' : ''}${residual.stale ? ' is-stale' : ''}`} role="status">{unexplainedStatus(left, next)}</p>
    {open ? <ul className="dara-qr-peaks">
      <li className="dara-qr-list-head"><span className="dara-num">2θ (°)</span><span className="dara-num">d (Å)</span>
        <Tooltip title={HELP.height}><span className="dara-num">Height</span></Tooltip><span /></li>
      {peaks.map(item => {
        const shown = peak?.key === item.key;
        return <li key={item.key}>
          <button type="button" className="dara-qr-peak-row" aria-expanded={shown} aria-controls={shown ? `dara-qr-peak-${item.key}` : undefined}
            data-peak={item.key} title="Candidates with a line at this peak" onClick={() => onPeak(shown ? null : item)}>
            <span className="dara-num">{item.x.toFixed(2)}</span>
            <span className="dara-num">{Number.isFinite(item.d) ? item.d.toFixed(3) : '—'}</span>
            <span className="dara-num">{Math.round(item.height).toLocaleString('en-US')}</span>
            <RightOutlined className="dara-qr-peak-chevron" aria-hidden="true" />
          </button>
          {stayed?.peak === item.key && !shown ? <p className="dara-qr-peak-note">
            {'Still unexplained after adding '}<ChemicalFormula formula={stayed.formula} /></p> : null}
          {shown ? <PeakCandidates peak={item} lookup={peakLookup.state} rows={rows} selected={selected}
            onAdd={row => onAdd(row, item.key)} onPreview={onPreview} onClose={peakLookup.close} /> : null}
        </li>;
      })}
    </ul> : null}
    {next.length ? <>
      <ul className="dara-qr-next" onMouseLeave={() => onPreview(null)}>
        <li className="dara-qr-list-head"><span>Next best match</span><Tooltip title={HELP.peaksRest}><span className="dara-num">Peaks</span></Tooltip>
          <Tooltip title={HELP.rest}><span className="dara-num">Residual</span></Tooltip><span /></li>
        {next.map(row => <AddRow key={row.source} row={row} selected={selected} onAdd={onAdd} onPreview={onPreview}>
          <span className="dara-num" aria-label={`Peaks ${row.peaksText}`}>{row.peaksText}</span>
          <span className="dara-num" aria-label={`Explains ${row.scoreText} of residual`}>{row.scoreText}</span>
        </AddRow>)}</ul>
    </> : null}
  </section>;
}

/** A database record with its link ("COD 1000041"). */
function SourceLink({ source }) {
  const { label, url } = sourceInfo(source);
  return url ? <a href={url} target="_blank" rel="noreferrer" style={{ whiteSpace: 'nowrap' }}>{label}</a> : label;
}

/** The last ranking on the Run card, when its inputs are still the form's (the Search-match button opens it). */
export function QuickRankingSummary({ quick }) {
  const data = quick.ranked;
  if (!data) return null;
  const count = (data.ranking || []).length;
  return <div className="dara-qr-summary">
    <div>
      <div><b>Search-match</b> <span className="dara-qr-summary-meta">
        {count ? `${poolText(data)}, ${quick.selected.length} selected` : 'no candidate ranked'}</span></div>
      {data.combination?.length ? <div>Suggested: <Suggestion combination={data.combination} /></div> : null}
    </div>
  </div>;
}

// Plot axes in the page's ink and hairlines; Plotly's toolbar keeps what an analyst uses (zoom, pan, reset, image).
const AXIS = {
  showline: true, linecolor: '#c9cdc6', mirror: false, ticks: 'outside', ticklen: 4, tickcolor: '#c9cdc6',
  gridcolor: '#eef0ec', zeroline: false, tickfont: { size: 11, color: '#4a504c' }, title: { font: { size: 12, color: '#4a504c' } },
};
const PLOT_CONFIG = {
  displaylogo: false, responsive: true,
  modeBarButtonsToRemove: ['select2d', 'lasso2d', 'zoomIn2d', 'zoomOut2d', 'autoScale2d', 'hoverClosestCartesian', 'hoverCompareCartesian', 'toggleSpikelines'],
};

const Workspace = styled.section`
  font-size: var(--dara-font-14);
  .dara-qr-head {
    display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px;
    padding-bottom: 12px; border-bottom: 1px solid var(--dara-border);
  }
  .dara-qr-title { flex: 1 1 320px; min-width: 0; }
  .dara-qr-title h1 { margin: 0; font-size: var(--dara-font-20); font-weight: 600; line-height: 28px; }
  /* Focused on open so screen readers start here; it is not a control, so no focus ring. */
  .dara-qr-title h1:focus, .dara-qr-title h1:focus-visible { outline: none !important; }
  .dara-qr-context {
    display: flex; flex-wrap: wrap; align-items: center; gap: 2px 10px;
    margin: 2px 0 0; color: var(--dara-text); font-size: var(--dara-font-12); overflow-wrap: anywhere;
  }
  .dara-qr-context > span + span::before { content: '·'; margin-right: 10px; color: var(--dara-text-hint); }
  .dara-qr-context .dara-qr-file { font-weight: 600; }
  .dara-qr-context-label { color: var(--dara-text-secondary); }
  .dara-qr-head + * { margin-top: 12px; }
  > .ant-alert { margin-bottom: 12px; }
  .dara-qr-mismatch { max-width: none; }
  .dara-qr-mismatch .ant-alert-message { font-weight: 600; }
  .dara-qr-panel {
    background: var(--dara-surface); border: 1px solid var(--dara-border); border-radius: var(--dara-radius);
  }
  .dara-qr-plot { padding: 8px 12px 4px; margin-bottom: 12px; }
  .dara-qr-plot-head {
    display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 4px 16px;
    min-height: 24px; font-size: var(--dara-font-12); color: var(--dara-text-secondary);
  }
  .dara-qr-plot-head b { color: var(--dara-text); font-weight: 600; }
  /* Plot, selection status and the first table rows share the first screen at 1366 x 768. */
  .dara-qr-plot-area { height: max(240px, 32vh); }
  /* The previewed phase: a dotted stick in the colour it takes when added. */
  .dara-qr-preview-mark { display: inline-block; width: 0; height: 12px; margin: 0 6px -2px 2px; border-left: 2px dotted; }
  .dara-qr-wait { display: flex; flex-direction: column; justify-content: center; align-items: flex-start; gap: 12px; padding: 0 24px; }
  .dara-qr-wait .ant-progress { width: min(480px, 100%); }
  .dara-qr-body { display: grid; grid-template-columns: minmax(0, 1fr) minmax(300px, 360px); gap: 16px; align-items: start; }
  /* Sticky beside the table, and scrollable itself so an open peak lookup is never cut off. */
  .dara-qr-body > aside { position: sticky; top: 16px; max-height: calc(100vh - 32px); overflow: auto; }
  .dara-nowrap { white-space: nowrap; }
  .dara-qr-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin-bottom: 8px; }
  .dara-qr-toolbar label { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; }
  .dara-qr-pool { margin-left: auto; color: var(--dara-text-secondary); font-size: var(--dara-font-12); }
  .dara-caution-list { width: 100%; max-width: none; margin-bottom: 8px; font-size: var(--dara-font-13); }
  .dara-caution-list .anticon { color: var(--dara-review); }
  /* The table grows with its rows: the page is the one scroll area (the side panel scrolls on its own). */
  .dara-qr-table .ant-table-tbody > tr.ant-table-row { cursor: pointer; }
  /* The checkbox and the phase colour beside the rank mark a selected row; the tint is kept for the previewed (focused) row. */
  .dara-qr-table .ant-table-tbody > tr.ant-table-row-selected:not(.dara-row-shown) > td { background: var(--dara-surface); }
  .dara-qr-table .ant-table-tbody > tr.ant-table-row-selected:not(.dara-row-shown):hover > td { background: var(--dara-surface-sunken); }
  .dara-qr-table .ant-table-tbody > tr.ant-table-row:focus-visible { outline-offset: -2px; }
  .dara-qr-rank { display: inline-flex; align-items: center; justify-content: flex-end; gap: 8px; }
  .dara-qr-flag { margin: 1px 4px 1px 0; padding: 0 5px; border-radius: var(--dara-radius); font-size: var(--dara-font-12); line-height: 18px;
    background: var(--dara-surface); border-color: var(--dara-border-strong); color: var(--dara-text-secondary); }
  .dara-qr-flag.is-accent { background: var(--dara-accent-bg); border-color: #c3d4e1; color: var(--dara-accent-hover); }
  .dara-qr-flag.is-review { background: var(--dara-review-bg); border-color: var(--dara-review-border); color: var(--dara-review); }
  .dara-qr-unranked { margin-top: 16px; }
  .dara-qr-unranked h2 { margin: 0 0 4px; font-size: var(--dara-font-14); font-weight: 600; }
  .dara-qr-dup { margin-left: 4px; color: var(--dara-text-secondary); font-size: var(--dara-font-12); }
  .dara-qr-selected { padding: 12px 12px 14px; }
  .dara-qr-selected h2 { display: flex; justify-content: space-between; align-items: baseline; margin: 0 0 6px; font-size: var(--dara-font-14); font-weight: 600; }
  .dara-qr-selected h2 span { font-weight: 400; color: var(--dara-text-secondary); font-size: var(--dara-font-12); font-variant-numeric: tabular-nums; }
  .dara-qr-selected ul { margin: 0; padding: 0; list-style: none; }
  .dara-qr-selected li {
    display: grid; grid-template-columns: 12px minmax(0, 1fr) 48px 24px; align-items: center; gap: 0 8px;
    padding: 5px 0; border-top: 1px solid var(--dara-border);
  }
  .dara-qr-selected li.dara-qr-list-head { padding: 0 0 3px; border-top: 0; font-size: var(--dara-font-12); color: var(--dara-text-secondary); }
  .dara-qr-list-head > span { cursor: default; }
  .dara-qr-selected .dara-num { text-align: right; font-variant-numeric: tabular-nums; }
  .dara-qr-selected li:first-child, .dara-qr-selected li.dara-qr-list-head + li { border-top: 0; }
  .dara-qr-selected li.dara-qr-selected-row { border-radius: var(--dara-radius); transition: background-color 0.12s; }
  .dara-qr-selected li.dara-qr-selected-row:hover { background: var(--dara-surface-sunken); }
  .dara-qr-selected li.dara-qr-selected-row.is-active { background: var(--dara-accent-bg); }
  /* A phase just added from the side panel: its row fades in from the data blue tint, once. */
  .dara-qr-selected li.is-new { animation: dara-qr-new 1.6s cubic-bezier(0.16, 1, 0.3, 1); }
  @keyframes dara-qr-new { from { background: var(--dara-accent-bg); } to { background: transparent; } }
  @media (prefers-reduced-motion: reduce) { .dara-qr-selected li.is-new { animation: none; } }
  .dara-qr-selected li.dara-qr-alt { display: block; padding: 0 0 6px 20px; border-top: 0; font-size: var(--dara-font-12); color: var(--dara-text-secondary); }
  .dara-qr-selected li.dara-qr-alt .ant-btn { margin-top: 2px; }
  .dara-qr-alt-rank { color: var(--dara-text-secondary); }
  .dara-qr-swatch { display: inline-block; flex: none; width: 10px; height: 10px; border-radius: var(--dara-radius); }
  .dara-qr-phase { min-width: 0; }
  .dara-qr-phase > div { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dara-qr-phase .meta { font-size: var(--dara-font-12); color: var(--dara-text-secondary); }
  /* The record line wraps instead of being clipped: a source id is read in full ("MP mp-1196012"). */
  .dara-qr-phase > div.meta { white-space: normal; overflow: visible; overflow-wrap: anywhere; }
  .dara-qr-empty { margin: 0; color: var(--dara-text-secondary); }
  .dara-qr-suggest { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--dara-border-strong); }
  .dara-qr-suggest p { margin: 0 0 8px; }
  .dara-qr-limit { margin: 8px 0 0; color: var(--dara-review); }
  .dara-qr-weak { margin: 8px 0 0; font-size: var(--dara-font-13); color: var(--dara-review); }
  .dara-qr-weak .ant-btn { padding: 0 4px; height: auto; }
  .dara-qr-left { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--dara-border-strong); }
  .dara-qr-left-status { margin: 0 0 6px; font-weight: 600; }
  .dara-qr-left-status.is-open { color: var(--dara-review); }
  .dara-qr-left-status.is-stale { opacity: 0.6; }
  /* Unexplained peaks: one button per peak; its candidates open inline under it. */
  .dara-qr-selected .dara-qr-peaks { margin: 0 0 10px; }
  .dara-qr-selected .dara-qr-peaks > li { display: block; padding: 0; }
  .dara-qr-selected .dara-qr-peaks > li.dara-qr-list-head, .dara-qr-peak-row {
    display: grid; grid-template-columns: 56px 64px minmax(0, 1fr) 16px; gap: 0 8px; align-items: center;
  }
  .dara-qr-selected .dara-qr-peaks > li.dara-qr-list-head { padding: 0 6px 3px 0; }
  .dara-qr-peak-row {
    width: 100%; padding: 4px 6px 4px 0; border: 0; border-radius: var(--dara-radius); background: none;
    font: inherit; color: inherit; text-align: left; cursor: pointer;
  }
  .dara-qr-peak-chevron { justify-self: end; font-size: 10px; color: var(--dara-text-secondary); transition: transform 0.18s cubic-bezier(0.16, 1, 0.3, 1); }
  .dara-qr-peak-row:hover { background: var(--dara-surface-sunken); }
  .dara-qr-peak-row[aria-expanded="true"] { background: var(--dara-accent-bg); color: var(--dara-accent-hover); font-weight: 600; }
  .dara-qr-peak-row[aria-expanded="true"] .dara-qr-peak-chevron { transform: rotate(90deg); color: var(--dara-accent); }
  .dara-qr-peak-row:focus-visible { outline: 2px solid var(--dara-accent); outline-offset: -2px; }
  .dara-qr-peak-note { margin: 0 0 4px; padding: 0 0 2px 8px; font-size: var(--dara-font-12); color: var(--dara-text-secondary); }
  .dara-qr-peak-panel { margin: 0 0 6px; padding: 6px 6px 6px 8px; background: var(--dara-surface-sunken); border: 1px solid var(--dara-border); border-top: 0; border-radius: 0 0 var(--dara-radius) var(--dara-radius); }
  .dara-qr-peak-title { display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 2px; font-size: var(--dara-font-12); color: var(--dara-text-secondary); }
  /* Candidate rows: the row adds the phase (the "+" is the same action for the keyboard). */
  .dara-qr-selected .dara-qr-peak-panel li { grid-template-columns: minmax(0, 1fr) 36px 40px 40px 24px; gap: 0 6px; }
  .dara-qr-selected .dara-qr-next li { grid-template-columns: minmax(0, 1fr) 40px 48px 24px; }
  .dara-qr-selected li.dara-qr-add-row { cursor: pointer; border-radius: var(--dara-radius); transition: background-color 0.12s; }
  .dara-qr-selected li.dara-qr-add-row:hover { background: var(--dara-accent-bg); }
  .dara-qr-selected .dara-qr-peak-panel li.dara-qr-add-row:hover { background: var(--dara-surface); }
  .dara-qr-selected li.dara-qr-add-row.is-blocked { cursor: default; }
  .dara-qr-selected li.dara-qr-add-row.is-blocked:hover { background: none; }
  .dara-qr-add.ant-btn { color: var(--dara-accent); }
  .dara-qr-add-row:hover .dara-qr-add.ant-btn:not([disabled]) { background: var(--dara-accent); color: var(--dara-surface); }
  .dara-qr-selected .dara-qr-next { margin-top: 2px; }
  .dara-qr-peak-panel .dara-qr-empty { font-size: var(--dara-font-12); }
  .dara-qr-peak-none { margin: 0 0 2px; font-weight: 600; }
  .dara-qr-empty.is-stale { opacity: 0.6; }
  .dara-qr-plot-tools { display: inline-flex; align-items: center; gap: 8px; }
  .dara-qr-plot-tools label { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
  .dara-qr-shift-bar {
    display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px;
    margin-top: 4px; padding-top: 6px; border-top: 1px solid var(--dara-border);
    font-size: var(--dara-font-12); color: var(--dara-text-secondary);
  }
  .dara-qr-shift-phase { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
  .dara-qr-shift-phase b { color: var(--dara-text); font-weight: 600; }
  .dara-qr-shift-slider { flex: 1 1 160px; max-width: 240px; margin: 0 4px; }
  .dara-qr-shift-val { min-width: 46px; color: var(--dara-text); font-weight: 500; }
  .dara-qr-search-wrap { position: relative; flex: 0 1 260px; min-width: 180px; }
  .dara-qr-search-drop {
    position: absolute; top: calc(100% + 4px); left: 0; right: 0; min-width: 320px; max-width: min(440px, calc(100vw - 32px));
    max-height: 280px; overflow: auto; z-index: 20;
    background: var(--dara-surface); border: 1px solid var(--dara-border-strong); border-radius: var(--dara-radius);
    box-shadow: 0 2px 8px rgba(28, 31, 29, 0.12); padding: 4px 6px;
  }
  .dara-qr-search-drop ul { margin: 0; padding: 0; list-style: none; }
  .dara-qr-search-drop li.dara-qr-add-row {
    display: grid; grid-template-columns: minmax(0, 1fr) 48px 24px; align-items: center; gap: 0 8px;
    padding: 4px; cursor: pointer; border-radius: var(--dara-radius); border-top: 1px solid var(--dara-border);
  }
  .dara-qr-search-drop li.dara-qr-add-row:first-child { border-top: 0; }
  .dara-qr-search-drop li.dara-qr-add-row:hover { background: var(--dara-accent-bg); }
  .dara-qr-search-drop li.dara-qr-add-row.is-blocked { cursor: default; }
  .dara-qr-search-drop li.dara-qr-add-row.is-blocked:hover { background: none; }
  .dara-qr-search-msg { margin: 0; padding: 6px 4px; font-size: var(--dara-font-12); color: var(--dara-text-secondary); }
  .dara-qr-elem-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--dara-border); }
  .dara-qr-selected-shift { font-size: var(--dara-font-12); color: var(--dara-accent); margin-left: 4px; font-variant-numeric: tabular-nums; }
  .dara-qr-custom-peak { margin-top: 12px; }
  .dara-qr-custom-peak .dara-qr-peak-panel { border-top: 1px solid var(--dara-border); border-radius: var(--dara-radius); }
  .dara-qr-body.single { grid-template-columns: minmax(0, 1fr); }
  @media (max-width: 1079px) {
    .dara-qr-body { grid-template-columns: minmax(0, 1fr); }
    .dara-qr-body > aside { position: static; max-height: none; }
  }
`;

/**
 * The quick ranking workspace that replaces the submission form while it is open: the measured
 * pattern with reference sticks of the selected and the focused candidate, the candidate table and
 * the selected phases. `onRefine` submits a Known-phase refinement of the selected structures.
 */
export default function QuickRankingWorkspace({
  quick, context, wavelength, onRefine, onIdentify, alert, mismatch: inspected, onUseRecorded,
  elements = [], mustElements = [], onUpdateChemistry = null,
}) {
  const { state, selected, setSelected, focused, setFocused, colors, residual } = quick;
  const heading = useRef(null);
  const tableContainerRef = useRef(null);
  const searchBoxRef = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const [showResidual, setShowResidual] = useState(false);
  // A new ranking or an empty selection starts from the pattern view again.
  useEffect(() => { setShowResidual(false); }, [state.data?.job_id, selected.length === 0]);
  const [showBackground, setShowBackground] = useState(true); // the measured pattern with its background
  const [stripKa2, setStripKa2] = useState(false); // display-only Rachinger Kα2 stripping
  const [backgroundOpen, setBackgroundOpen] = useState(false);
  const [backgroundPreview, setBackgroundPreview] = useState(null); // live curve while the Background popover is open
  // The plot view: `range` the 2θ window (null: whole pattern), `y` null (autorange), 'fit' (follows the
  // window: a click on an unexplained-peak marker zooms there) or a zoom box's [lo, hi] (zoomAfterRelayout).
  const [zoom, setZoom] = useState({ range: null, y: null, revision: 0 });
  const pendingClick = useRef(null); // a marker click waiting out the double-click delay
  useEffect(() => () => clearTimeout(pendingClick.current), []);
  const [points, setPoints] = useState(null); // {anchors, selected} while the base points are edited
  const [pointsPreview, setPointsPreview] = useState(null); // {key, view} | {key, error}: the server's curve through them
  const [peak, setPeak] = useState(null); // the unexplained or clicked peak whose candidates are shown ({x, d, height, key})
  const [peakLookup, setPeakLookup] = useState(null); // {key, data} | {key, error} of `peak`
  const [peakPreview, setPeakPreview] = useState(null); // a peak candidate or search row previewed on the plot
  const [lastAdd, setLastAdd] = useState(null); // {key, formula, peak, selection} of the phase added last from the side panel
  const [activeSource, setActiveSource] = useState(null); // highlighted candidate row for ↑/↓ fast keyboard scan
  const [tableSort, setTableSort] = useState({ field: 'rank', order: 'ascend' });
  const [manualShifts, setManualShifts] = useState({}); // {[source]: deltaPct (-5..+5)} display-only Bragg shift
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState(null); // {loading, items, error}
  const [searchOpen, setSearchOpen] = useState(false);
  const [elementsOpen, setElementsOpen] = useState(false);
  const [draftChem, setDraftChem] = useState({ allowed: elements, required: mustElements });

  const data = state.status === 'done' ? state.data : null;
  const rows = rankingRows(data);
  const SORT_BY_FIELD = { rank: SORTERS.rank, scoreText: SORTERS.score, peaksText: SORTERS.peaks, latticeText: SORTERS.lattice };
  const orderedRows = React.useMemo(() => {
    const cmp = tableSort?.order && SORT_BY_FIELD[tableSort.field];
    if (!cmp) return rows;
    const sign = tableSort.order === 'descend' ? -1 : 1;
    return [...rows].sort((a, b) => sign * cmp(a, b));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, tableSort]);
  const rowByKey = Object.fromEntries(rows.map(row => [row.key, row]));
  const chosen = selected.map(key => rowByKey[key]).filter(Boolean);
  const focusedRow = rowByKey[activeSource ?? focused];
  const over = selected.length > MAX_REFINE;
  const suggestion = data ? suggestedKeys(data) : [];
  const usingSuggestion = suggestion.every(key => selected.includes(key));
  const weakLeft = data ? weakNotSelected(data, selected) : [];
  // Candidates peak matching cannot tell apart from a selected phase: grouped under it, not ranked.
  const groups = alternativeGroups(rows, selected);
  const altOf = alternativeOf(rows, selected);
  // The ranking's own check (the server compares the file's anode with the request) wins over the setup's.
  const mismatch = mismatchView(data?.wavelength_mismatch) || inspected;

  // Reset per-job UI state when a new search-match finishes.
  useEffect(() => {
    setActiveSource(null);
    setManualShifts({});
    setSearchQuery('');
    setSearchResults(null);
    setSearchOpen(false);
  }, [data?.job_id]);

  // Direct phase search against the finished search-match job (formula / COD / MP).
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q || !data?.job_id) {
      setSearchResults(null);
      setSearchOpen(false);
      return undefined;
    }
    const controller = new AbortController();
    setSearchOpen(true);
    setSearchResults(previous => ({ loading: true, items: previous?.items || [], error: null }));
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(
          `${URL}/quick-ranking/${encodeURIComponent(data.job_id)}/search?q=${encodeURIComponent(q)}&limit=25`,
          { signal: controller.signal },
        );
        const body = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(response.status === 404 ? 'Search-match session expired; re-run.' : body.detail || `HTTP ${response.status}`);
        }
        const raw = body.results || body.candidates || body.matches || (Array.isArray(body) ? body : []);
        setSearchResults({ loading: false, items: rankingRows({ ranking: raw }), error: null });
      } catch (error) {
        if (error.name !== 'AbortError') {
          setSearchResults({ loading: false, items: [], error: String(error.message || error) });
        }
      }
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [searchQuery, data?.job_id]);

  // Dismiss direct phase search dropdown on outside click or Escape.
  useEffect(() => {
    if (!searchOpen) return undefined;
    const onOutside = event => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(event.target)) {
        setSearchOpen(false);
        setPeakPreview(null);
      }
    };
    const onEsc = event => {
      if (event.key === 'Escape') {
        setSearchOpen(false);
        setPeakPreview(null);
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [searchOpen]);

  // Fast keyboard candidate scan: ↑/↓ swaps preview sticks in 0ms; Space/Enter toggles selection.
  useEffect(() => {
    if (state.status !== 'done' || !orderedRows.length) return undefined;
    const onKeyDown = event => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (backgroundOpen || elementsOpen) return;
      const target = event.target;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      const isRow = Boolean(target?.classList?.contains?.('ant-table-row'));
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (!isRow && target?.closest?.('.ant-slider, .ant-popover, .ant-modal')) return;
        event.preventDefault();
        const dir = event.key === 'ArrowDown' ? 1 : -1;
        const idx = nextRowIndex(orderedRows, activeSource ?? focused, dir);
        if (idx < 0) return;
        const nextRow = orderedRows[idx];
        setPeakPreview(null);
        setActiveSource(nextRow.source);
        setFocused(nextRow.key);
        const container = tableContainerRef.current;
        if (container) {
          const rowsEls = container.querySelectorAll('tbody tr.ant-table-row');
          const el = Array.from(rowsEls).find(node => node.getAttribute('data-row-key') === nextRow.key);
          el?.scrollIntoView({ block: 'nearest' });
        }
        return;
      }
      if ((event.key === ' ' || event.key === 'Enter') && (activeSource ?? focused)) {
        if (!isRow && (tag === 'BUTTON' || tag === 'A' || target?.closest?.('button, a, .ant-slider, .ant-popover, .ant-modal'))) return;
        if (target?.closest?.('.ant-table-selection-column')) return;
        const key = activeSource ?? focused;
        if (!rowByKey[key]) return;
        event.preventDefault();
        setSelected(toggleKey(selected, key));
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.status, orderedRows, activeSource, focused, selected, backgroundOpen, elementsOpen]);

  const shiftFractions = React.useMemo(() => {
    const out = {};
    Object.entries(manualShifts).forEach(([src, pct]) => {
      if (Number.isFinite(pct) && Math.abs(pct) > 1e-6) out[src] = pct / 100;
    });
    return out;
  }, [manualShifts]);

  // HighScore's manual background ("Edit points" in the Background view): base points dragged on
  // the plot; the server draws the curve through them (debounced) on this ranking's pattern.
  const bgView = data?.background;
  const ka2Offered = Boolean(kalphaPair(wavelength));
  const applyKa2 = ka2Offered && stripKa2;
  const strippedObserved = React.useMemo(
    () => (applyKa2 && bgView?.two_theta?.length && bgView.observed?.length === bgView.two_theta.length
      ? stripKalpha2(bgView.two_theta, bgView.observed, wavelength, bgView.intensity) : null),
    [applyKa2, bgView, wavelength],
  );
  const strippedPreviewObserved = React.useMemo(
    () => (applyKa2 && backgroundPreview?.two_theta?.length && backgroundPreview.observed?.length === backgroundPreview.two_theta.length
      ? stripKalpha2(backgroundPreview.two_theta, backgroundPreview.observed, wavelength, backgroundPreview.intensity) : null),
    [applyKa2, backgroundPreview, wavelength],
  );
  const strippedNet = React.useMemo(
    () => (applyKa2 && data?.profile?.two_theta?.length && data.profile.net?.length === data.profile.two_theta.length
      ? stripKalpha2(data.profile.two_theta, data.profile.net, wavelength) : null),
    [applyKa2, data?.profile, wavelength],
  );
  const bgForPlot = strippedObserved ? { ...bgView, observed: strippedObserved } : bgView;
  const bgPreviewForPlot = strippedPreviewObserved ? { ...backgroundPreview, observed: strippedPreviewObserved } : backgroundPreview;
  useEffect(() => { setPoints(null); }, [data?.job_id]); // a new ranking ends the editing
  const pointsKey = points ? JSON.stringify(points.anchors) : null;
  const pointsError = points ? anchorError(points.anchors) : null;
  useEffect(() => {
    if (!pointsKey || pointsError || !data?.job_id) return undefined;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const view = await backgroundView(data.job_id, withPoints(bgView.settings, JSON.parse(pointsKey)));
        if (current) setPointsPreview({ key: pointsKey, view });
      } catch (error) {
        if (current) setPointsPreview({ key: pointsKey, error: String(error.message || error) });
      }
    }, 300);
    return () => { current = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pointsKey, pointsError, data?.job_id]);
  // Only "background above the data": without a fit there is no phase intensity to tell a peak by.
  const pointWarnings = React.useMemo(() => (points && backgroundTraces(bgView) ? curveWarnings({
    x: bgView.two_theta, yObs: bgView.observed, yCalc: bgView.intensity, yBkg: bgView.intensity, anchors: points.anchors,
  }) : []),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [pointsKey, bgView]);
  const grid = points && backgroundTraces(bgView) ? bgView.two_theta : null;
  const shownCurve = pointsPreview?.key === pointsKey ? pointsPreview : null;
  const pointsEdit = grid ? {
    anchors: points.anchors, selected: points.selected, moveX: [grid[0], grid[grid.length - 1]],
    curveOf: (anchors, xs) => pchip(anchors, xs || grid),
    blocked: x => !(x >= grid[0] && x <= grid[grid.length - 1]),
    onChange: anchors => setPoints(previous => previous && { ...previous, anchors }),
    onAdd: point => setPoints(previous => {
      if (!previous) return previous;
      const anchors = addAnchor(previous.anchors, point);
      return { anchors, selected: anchors.findIndex(item => item[0] === point[0]) };
    }),
    onRemove: index => setPoints(previous => previous && { anchors: removeAnchor(previous.anchors, index), selected: null }),
    onSelect: index => setPoints(previous => previous && { ...previous, selected: index }),
  } : null;
  const pointTraces = grid ? [backgroundTraces(bgForPlot)[0],
    { type: 'scatter', mode: 'lines', name: 'Background', meta: 'bg-curve', x: grid, hoverinfo: 'skip', line: { color: '#c99a2e', width: 2 },
      y: shownCurve?.view?.intensity?.length === grid.length ? shownCurve.view.intensity : pchip(points.anchors, grid) },
    { type: 'scatter', mode: 'markers', name: 'Base points', meta: 'bg-anchors', cliponaxis: false,
      x: points.anchors.map(point => point[0]), y: points.anchors.map(point => point[1]),
      marker: { size: 7, color: points.anchors.map((_, index) => (index === points.selected ? '#3f6c8f' : 'rgba(255,255,255,0)')), line: { color: '#3f6c8f', width: 1.5 } },
      hovertemplate: '2θ %{x:.3f}°<br>%{y:.1f}<extra>Base point</extra>' }] : null;
  const startPoints = () => {
    setPoints({ anchors: startingPoints(bgView), selected: null });
    setPointsPreview(null);
  };
  const closeBackground = React.useCallback(() => { setBackgroundOpen(false); setBackgroundPreview(null); }, []);
  // "Back to automatic": the automatic curve with the default settings (no base points, no tuned granularity).
  const automatic = backgroundLabel(bgView?.settings) === backgroundLabel(null);
  const backToAutomatic = () => {
    setPoints(null);
    setShowBackground(true);
    quick.rankWithBackground(automaticBackground(null));
  };
  const rankWithPoints = anchors => {
    setPoints(null);
    setShowBackground(true);
    quick.rankWithBackground(withPoints(bgView.settings, anchors));
  };

  const onRowKey = (event, row) => {
    // Handled globally by the workspace ↑/↓/Space/Enter scan listener to avoid double-triggering.
    if (rowKeyAction(event.key) || event.key === 'Enter') return;
    if (row && !activeSource) { setActiveSource(row.source); setFocused(row.key); }
  };

  const unranked = unrankedRows(data);
  const unrankedColumns = [
    { title: 'Formula', dataIndex: 'formula', render: formula => <ChemicalFormula formula={formula} /> },
    { title: 'Space group', dataIndex: 'spacegroup', render: (_, row) => <span style={{ whiteSpace: 'nowrap' }}><SpaceGroup row={row} /></span> },
    { title: 'Source', dataIndex: 'source', render: source => <SourceLink source={source} /> },
    { title: 'No structure', dataIndex: 'reason' },
  ];

  const columns = [
    { title: 'Rank', dataIndex: 'rank', width: 72, className: 'dara-num', sorter: SORTERS.rank, defaultSortOrder: 'ascend',
      render: (rank, row) => <span className="dara-qr-rank">
        {colors[row.key] && selected.includes(row.key) ? <i className="dara-qr-swatch" style={{ background: colors[row.key] }} aria-hidden="true" /> : null}
        {altOf[row.key] ? <Tooltip title={`Alternative of ${altOf[row.key].map(other => `${other.formula} (rank ${other.rank})`).join(', ')}`}>
          <span className="dara-qr-alt-rank">alt.</span></Tooltip> : rank}</span> },
    { title: 'Formula', dataIndex: 'formula', render: formula => <ChemicalFormula formula={formula} /> },
    { title: 'Space group', dataIndex: 'spacegroupText', render: (_, row) => <span style={{ whiteSpace: 'nowrap' }}><SpaceGroup row={row} /></span> },
    {
      title: 'Source', dataIndex: 'source',
      render: (source, row) => {
        return <span style={{ whiteSpace: 'nowrap' }}><SourceLink source={source} />
          {row.duplicates ? <Tooltip title={`${row.duplicates} more record${row.duplicates === 1 ? '' : 's'} with the same structure`}>
            <span className="dara-qr-dup">+{row.duplicates}</span></Tooltip> : null}</span>;
      },
    },
    {
      title: <Tooltip title={HELP.explains}>Explains</Tooltip>,
      dataIndex: 'scoreText', width: 84, className: 'dara-num', sorter: SORTERS.score, sortDirections: ['descend', 'ascend'],
    },
    {
      title: <Tooltip title={HELP.peaks}>Peaks</Tooltip>,
      dataIndex: 'peaksText', width: 84, className: 'dara-num', sorter: SORTERS.peaks, sortDirections: ['descend', 'ascend'],
    },
    {
      title: <Tooltip title={HELP.lattice}>Lattice</Tooltip>,
      dataIndex: 'latticeText', width: 92, className: 'dara-num', sorter: SORTERS.lattice,
    },
    {
      title: <Tooltip title={HELP.flags}>Flags</Tooltip>, dataIndex: 'tags',
      render: tags => tags.map(tag => <Tag key={tag.label} className={`dara-qr-flag is-${tag.color}`}>
        {tag.label.startsWith('variant of ') ? <>variant of <ChemicalFormula formula={tag.label.slice(11)} /></> : tag.label}</Tag>),
    },
  ];

  const canRefine = selected.length > 0 && !over && !!data;
  const left = residual?.data || null;
  const bounds = data?.profile ? [data.profile.two_theta?.[0], data.profile.two_theta?.slice(-1)[0]] : null;
  const shownData = showResidual && left ? withResidualProfile(data, left)
    : strippedNet ? { ...data, profile: { ...data.profile, net: strippedNet } } : data;

  // The candidates with a line at one unexplained peak: looked up when a peak is chosen (a list row or
  // a marker), from the finished job's pool scored for this selection. A new selection closes it.
  const jobId = data?.job_id;
  const selectionKey = selected.join('|');
  useEffect(() => { setPeak(null); setPeakPreview(null); }, [jobId, selectionKey]);
  useEffect(() => {
    if (!peak || !jobId) { setPeakLookup(null); return undefined; }
    let current = true;
    setPeakLookup(null);
    (async () => {
      try {
        const response = await fetch(`${URL}/quick-ranking/${jobId}/peak-candidates`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ two_theta: peak.x, selected }),
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(response.status === 404 ? 'Search-match session expired; re-run.' : body.detail || `HTTP ${response.status}`);
        if (current) setPeakLookup({ key: peak.key, data: body });
      } catch (error) {
        if (current) setPeakLookup({ key: peak.key, error: String(error.message || error) });
      }
    })();
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peak?.key, jobId]);
  // The intensity axis follows the window ('fit' zoom): the strongest peak in it stays whole, a small one keeps its size.
  const zoomTo = x => setZoom(previous => ({ range: zoomWindow(x, bounds), y: 'fit', revision: previous.revision }));
  // Back to the whole pattern on both axes; the chosen peak (marker and candidates) goes with the zoom.
  const wholePattern = () => {
    setPeak(null);
    setPeakPreview(null);
    setZoom(previous => ({ range: null, y: null, revision: previous.revision + 1 }));
  };
  // Plotly's own changes (wheel, pan, zoom box, axis reset) keep the zoom state in step with the plot.
  const onRelayout = event => {
    const next = zoomAfterRelayout(zoom, viewChangeFromRelayout(event || {}, { full: bounds }), bounds);
    if (!next) return;
    if (next.whole) wholePattern();
    else setZoom(previous => ({ range: next.range, y: next.y, revision: previous.revision }));
  };
  const choosePeak = item => {
    setPeakPreview(null);
    setPeak(item);
    if (item) zoomTo(item.x);
  };
  const lookup = {
    state: peakLookup && peak && peakLookup.key === peak.key ? peakLookup : null,
    preview: setPeakPreview,
    // a peak's candidate (`peakKey`) or a next match: the panel closes, the phase joins the selection
    add: (row, peakKey = null) => {
      if (!row?.source || selected.includes(row.source) || selected.length >= MAX_REFINE) return;
      setPeak(null);
      setPeakPreview(null);
      setLastAdd({ key: row.source, formula: row.formula, peak: peakKey, selection: [...selected, row.source].join('|') });
      quick.addPhase(row);
    },
    close: React.useCallback(restoreFocus => {
      const key = peak?.key;
      setPeak(null);
      setPeakPreview(null);
      if (restoreFocus && key) requestAnimationFrame(() => document.querySelector(`.dara-qr-peak-row[data-peak="${key}"]`)?.focus());
    }, [peak?.key]),
  };
  // The background view (when the server sends the curve) shows the measured pattern with the
  // background the ranking removed; the sticks stand on that curve, so they still sit on their peaks.
  const withBackground = pointTraces || (!showBackground ? null : bgPreviewForPlot ? backgroundTraces(bgPreviewForPlot) : backgroundTraces(bgForPlot));
  // The curve the plot leads with: the measured pattern in the background view, else the net (or residual) pattern.
  const backgroundShown = !pointTraces && withBackground ? (bgPreviewForPlot || bgForPlot) : null;
  const curve = backgroundShown ? { two_theta: backgroundShown.two_theta, net: backgroundShown.observed }
    : pointTraces ? { two_theta: grid, net: bgForPlot.observed } : shownData?.profile;
  // Where the sticks start: the background curve in the background views, else the baseline.
  const stickBase = backgroundShown ? { two_theta: backgroundShown.two_theta, net: backgroundShown.intensity }
    : pointTraces ? { two_theta: grid, net: pointTraces[1].y } : null;
  // The unexplained peaks are marked in every view but the base-point editor (a click there adds a point).
  const markers = !pointTraces && left?.unexplained_peaks?.length ? unexplainedMarkers(left.unexplained_peaks, curve, peak?.x) : null;
  // The residual view shows what is left: the selected phases' sticks would cover it; the preview stays.
  // A peak candidate under the mouse previews its sticks (fitted to what is left) in place of the table's preview.
  const activeKey = activeSource ?? focused;
  const sticks = data ? overlayTraces(withPreviewRow(shownData, peakPreview), showResidual && left && !withBackground ? [] : selected, colors,
    peakPreview?.key ?? activeKey, { base: withBackground ? stickBase : null, shifts: shiftFractions }) : [];
  // A shown automatic (or tuned) curve can be grabbed: a press on it starts manual points seeded from
  // that curve, so nothing jumps; the point editor then takes over (Accept and rank again, Back to automatic).
  const latentGrid = backgroundShown?.two_theta;
  // the base points of a ranking made with manual points, else points seeded on the shown curve
  const seedPoints = () => startingPoints({ ...(backgroundPreview || bgView), settings: bgView?.settings?.anchors?.length && !backgroundPreview ? bgView.settings : {} });
  const curveEdit = latentGrid && !points ? {
    anchors: [], moveX: [latentGrid[0], latentGrid[latentGrid.length - 1]],
    hint: 'Drag background curve to edit',
    curveOf: (anchors, xs) => (anchors.length ? pchip(anchors, xs || latentGrid) : (xs || latentGrid).map(x => curveAt(stickBase, x))),
    seed: seedPoints,
    blocked: x => !(x >= latentGrid[0] && x <= latentGrid[latentGrid.length - 1]),
    onChange: anchors => { closeBackground(); setPointsPreview(null); setPoints({ anchors, selected: null }); },
    onAdd: point => {
      const anchors = addAnchor(seedPoints(), point);
      closeBackground();
      setPointsPreview(null);
      setPoints({ anchors, selected: anchors.findIndex(item => item[0] === point[0]) });
    },
    onSelect: index => setPoints(previous => previous && { ...previous, selected: index }),
    onRemove: () => {},
  } : null;
  // Drawn in this order: background curve and points, sticks, then the measured line over them (the
  // pattern stays readable where sticks crowd), the unexplained-peak markers on top.
  const isMeasured = trace => String(trace.name || '').startsWith('Measured');
  const ka2Active = applyKa2 && !(showResidual && left && !withBackground);
  const lines = [...(withBackground || []), ...sticks].map(trace => (ka2Active && isMeasured(trace)
    ? { ...trace, name: `${trace.name} (Kα2 stripped)` } : trace));
  const traces = !data ? [] : [
    ...lines.filter(trace => !isMeasured(trace)),
    ...(curveEdit ? [{ type: 'scatter', mode: 'markers', meta: 'bg-anchors', x: [], y: [], hoverinfo: 'skip',
      marker: { size: 7, color: 'rgba(255,255,255,0)', line: { color: '#3f6c8f', width: 1.5 } } }] : []),
    ...lines.filter(isMeasured), ...(markers ? [markers] : [])];
  // 'fit' zoom: the shown curve's range in the window, with the unexplained-peak markers above the data in view.
  const fitY = range => {
    const whole = Math.max(0, ...(curve?.net || []).filter(Number.isFinite));
    const y = windowRange(curve, range, 0.12 * whole);
    const mark = Math.max(0, ...(markers?.y || []).filter((_, i) => markers.x[i] >= range[0] && markers.x[i] <= range[1]));
    return y && mark ? [0, Math.max(y[1], mark * 1.06)] : y;
  };
  // The residual view is scaled by what is left: a previewed candidate's sticks (fitted to the whole
  // pattern) would otherwise flatten it.
  const residualY = showResidual && left && !withBackground && bounds ? fitY(bounds) : null;
  const shownY = zoom.y === 'fit' ? (zoom.range ? fitY(zoom.range) : null) : zoom.y ?? residualY;
  // Click on an unexplained-peak marker zooms there and lists its candidates; clicking ANY 2θ point on
  // Observed/Measured/Net/Residual or any stick snaps to the nearest local peak maximum and runs peak lookup.
  const onPlotClick = event => {
    if (pointsEdit || !jobId) return;
    if (markers) {
      const point = event?.points?.find(item => item.data?.meta === 'unexplained');
      const near = unexplainedRows(left)
        .filter(item => Number.isFinite(event?.cursorX) && Math.abs(item.x - event.cursorX) <= 0.3)
        .sort((a, b) => Math.abs(a.x - event.cursorX) - Math.abs(b.x - event.cursorX))[0];
      const item = point ? unexplainedRows(left).find(row => Math.abs(row.x - Number(point.x)) < 1e-6) : near;
      if (item) {
        // Applied after Plotly's double-click delay: the first click of a double-click (back to the whole
        // pattern) must not zoom in, and redrawing the plot between its clicks would hide the double-click.
        clearTimeout(pendingClick.current);
        pendingClick.current = setTimeout(() => {
          choosePeak(item);
          requestAnimationFrame(() => document.querySelector(`.dara-qr-peak-row[data-peak="${item.key}"]`)?.scrollIntoView({ block: 'nearest' }));
        }, DOUBLE_CLICK_MS);
        return;
      }
    }
    const ptX = Number(event?.points?.[0]?.x);
    const clickedX = Number.isFinite(event?.cursorX) ? event.cursorX : ptX;
    if (!Number.isFinite(clickedX)) return;
    const snappedX = nearestPeakTwoTheta(curve?.two_theta, curve?.net, clickedX, 0.25);
    const lambda = kalphaPair(wavelength)?.[0]
      ?? (Number.isFinite(Number(wavelength)) && Number(wavelength) > 0 ? Number(wavelength) : null);
    const sinTheta = Math.sin((snappedX * Math.PI) / 360);
    const d = lambda && sinTheta > 1e-6 ? lambda / (2 * sinTheta) : null;
    const customPeak = { x: snappedX, d, height: curveAt(curve, snappedX), key: snappedX.toFixed(3), custom: true };
    clearTimeout(pendingClick.current);
    pendingClick.current = setTimeout(() => {
      setPeakPreview(null);
      setPeak(customPeak);
    }, DOUBLE_CLICK_MS);
  };
  const onDoubleClick = () => {
    clearTimeout(pendingClick.current);
    wholePattern();
  };
  // The plot view: the net pattern, the measured pattern with its background, or the residual.
  const plotView = withBackground ? 'measured' : showResidual && left ? 'residual' : 'net';
  const showView = view => {
    setShowBackground(view === 'measured');
    setShowResidual(view === 'residual');
    if (view !== 'measured') setBackgroundPreview(null);
  };
  const previewRow = peakPreview || focusedRow;
  const previewColor = previewRow && selected.includes(previewRow.key) ? colors[previewRow.key] : nextColor(colors);
  const shiftTarget = previewRow || (chosen.length ? chosen[chosen.length - 1] : null);
  const currentShiftPct = shiftTarget ? (manualShifts[shiftTarget.source] || 0) : 0;
  const inspectedShapes = Number.isFinite(peak?.x) ? [
    ...peakFocusShapes(peak.x),
    {
      type: 'line', xref: 'x', yref: 'paper',
      x0: peak.x, x1: peak.x, y0: 0, y1: 1,
      line: { color: '#3f6c8f', width: 1.5, dash: 'dash' },
    },
  ] : [];
  const peakInResidualList = Boolean(chosen.length && unexplainedRows(left).some(item => item.key === peak?.key));
  let body;
  if (state.status === 'pending') {
    const percentDone = progressPercent(state.progress);
    body = <div className="dara-qr-panel dara-qr-plot-area dara-qr-wait" role="status">
      <span>{percentDone === null ? <Spin size="small" style={{ marginRight: 8 }} /> : null}{progressText(state.progress)}</span>
      {percentDone !== null ? <Progress percent={percentDone} size="small" /> : null}
      <Button onClick={quick.cancel}>Cancel</Button>
    </div>;
  } else if (state.status === 'error') {
    body = <div className="dara-failure" role="alert">
      <h3>Search-match failed</h3>
      <p>{state.error}</p>
      <Button type="primary" onClick={() => quick.close()}>{quick.backLabel}</Button>{' '}
      <Button onClick={() => quick.start()}>Retry</Button>
    </div>;
  } else if (state.status === 'idle') {
    body = <div className="dara-empty">
      <h3>Search-match cancelled</h3>
      <Button type="primary" onClick={() => quick.start()}>Run search-match</Button>
    </div>;
  } else {
    // The wavelength mismatch leads the workspace; its message is not repeated among the notes.
    const caveats = rankingNotes(data).filter(text => text !== data.wavelength_mismatch?.message);
    body = <div className={`dara-qr-body${rows.length || peak ? '' : ' single'}`}>
        <div>
          <section className="dara-qr-panel dara-qr-plot" aria-label="Measured pattern and reference sticks">
            <div className="dara-qr-plot-head">
              <span>{previewRow
                ? <><i className="dara-qr-preview-mark" style={{ borderColor: previewColor }} aria-hidden="true" />{'Preview '}
                  <b><ChemicalFormula formula={previewRow.formula} /></b>{`, ${previewRow.sourceLabel}`}</>
                : pointsEdit ? 'Drag points · click curve to add · Alt+click to delete' : 'Click any peak on pattern for candidates · ↑/↓ scan · Space/Enter select'}</span>
              <span className="dara-qr-plot-tools">
                {zoom.range || Array.isArray(zoom.y) ? <Button size="small" icon={<ZoomOutOutlined />} onClick={wholePattern}>Whole pattern</Button> : null}
                {pointsEdit ? <>
                  {(() => {
                    const issues = [pointsError, ...pointWarnings, ...(shownCurve?.error ? [`Curve preview unavailable: ${shownCurve.error}`] : [])].filter(Boolean);
                    return issues.length ? <Tooltip title={issues.join(' · ')}><WarningOutlined style={{ color: pointsError ? 'var(--dara-fail)' : 'var(--dara-review)' }} /></Tooltip> : null;
                  })()}
                  <Tooltip title={pointsError || null}>
                    <Button size="small" type="primary" disabled={Boolean(pointsError)} onClick={() => rankWithPoints(points.anchors)}>Confirm and re-rank</Button>
                  </Tooltip>
                  {!automatic ? <Button size="small" onClick={backToAutomatic}>Auto</Button> : null}
                  <Button size="small" onClick={() => setPoints(null)}>Cancel</Button>
                </> : <>
                  {/* What the plot shows: the measured pattern with its background, the net pattern, or the residual. */}
                  <Radio.Group size="small" optionType="button" aria-label="Plot view" value={plotView}
                    onChange={event => showView(event.target.value)}
                    options={[
                      ...(backgroundTraces(data.background) ? [{ value: 'measured', label: <Tooltip title="Measured intensity + background (drag curve to edit)">Measured</Tooltip> }] : []),
                      { value: 'net', label: <Tooltip title="Background-subtracted net intensity">Net</Tooltip> },
                      { value: 'residual', disabled: !left, label: <Tooltip title={left ? 'Residual intensity after selected phases' : 'Select phases first'}>Residual</Tooltip> }]} />
                  {ka2Offered ? <Tooltip title={plotView === 'residual' ? 'Display only (Measured / Net views)' : 'Rachinger Kα2 stripping (display only)'}>
                    <Checkbox checked={stripKa2} disabled={plotView === 'residual'} onChange={event => setStripKa2(event.target.checked)}>Strip Kα2</Checkbox>
                  </Tooltip> : null}
                  {/* One Background control: the method (automatic, granularity / bending, manual points), rank again. */}
                  {data.background?.settings ? <Popover trigger="click" placement="bottomRight" title="Background" open={backgroundOpen}
                    onOpenChange={value => { setBackgroundOpen(value); if (!value) setBackgroundPreview(null); }}
                    content={<BackgroundForm key={data.job_id} initial={data.background.settings} jobId={data.job_id} onPreview={setBackgroundPreview}
                      open={backgroundOpen} onClose={closeBackground}
                      onShow={backgroundTraces(data.background) ? () => showView('measured') : null}
                      onManual={backgroundTraces(data.background) ? () => { setBackgroundOpen(false); setBackgroundPreview(null); startPoints(); } : null}
                      onAccept={settings => {
                        setBackgroundOpen(false);
                        setBackgroundPreview(null);
                        setShowBackground(true);
                        quick.rankWithBackground(settings);
                      }} />}>
                    <Button size="small" aria-haspopup="dialog">
                      {backgroundLabel(data.background.settings)} <DownOutlined /></Button>
                  </Popover> : null}
                </>}
              </span>
            </div>
            {data.profile ? <Plot data={traces} useResizeHandler xBounds={bounds} onClick={onPlotClick} anchorEdit={pointsEdit || curveEdit}
              onDoubleClick={onDoubleClick} onRelayout={onRelayout}
              className="dara-qr-plot-area" style={{ width: '100%' }}
              layout={{
                autosize: true, uirevision: `${state.key}-${zoom.revision}`, showlegend: false, hovermode: 'closest',
                margin: { l: 60, r: 12, t: 8, b: 44 }, font: { size: 12, color: '#4a504c' },
                paper_bgcolor: '#ffffff', plot_bgcolor: '#ffffff',
                hoverlabel: { bgcolor: '#ffffff', bordercolor: '#c9cdc6', font: { color: '#1c1f1d', size: 12 } },
                shapes: inspectedShapes,
                xaxis: { ...AXIS, title: { ...AXIS.title, text: '2θ (°)', standoff: 8 }, ...(zoom.range ? { range: [...zoom.range], autorange: false } : {}) },
                yaxis: { ...AXIS, title: { ...AXIS.title, text: withBackground ? 'Intensity (counts)' : showResidual && left ? 'Residual (counts)' : 'Net intensity (counts)', standoff: 8 },
                  rangemode: 'tozero', ...(shownY ? { range: [...shownY], autorange: false } : {}) },
              }}
              config={PLOT_CONFIG} /> : null}
            {shiftTarget && !pointsEdit ? (
              <div className="dara-qr-shift-bar" aria-label="Manual lattice shift">
                <span className="dara-qr-shift-phase">
                  <i className="dara-qr-swatch" style={{ background: selected.includes(shiftTarget.key) ? colors[shiftTarget.key] : nextColor(colors) }} aria-hidden="true" />
                  <span>Shift</span>
                  <b><ChemicalFormula formula={shiftTarget.formula} /></b>
                </span>
                <Slider
                  className="dara-qr-shift-slider"
                  min={-5}
                  max={5}
                  step={0.1}
                  value={currentShiftPct}
                  tooltip={{ formatter: value => `${value > 0 ? '+' : ''}${Number(value).toFixed(1)} %` }}
                  aria-label={`Manual lattice shift for ${shiftTarget.formula}`}
                  onChange={value => setManualShifts(previous => ({ ...previous, [shiftTarget.source]: value }))}
                />
                <span className="dara-num dara-qr-shift-val">
                  {`${currentShiftPct > 0.049 ? '+' : ''}${Math.abs(currentShiftPct) < 0.05 ? '0.0' : currentShiftPct.toFixed(1)} %`}
                </span>
                <Button
                  size="small"
                  type="text"
                  disabled={Math.abs(currentShiftPct) < 1e-6}
                  onClick={() => setManualShifts(previous => {
                    const next = { ...previous };
                    delete next[shiftTarget.source];
                    return next;
                  })}
                >
                  0%
                </Button>
              </div>
            ) : null}
          </section>
          <div className="dara-qr-toolbar">
            <div className="dara-qr-search-wrap" ref={searchBoxRef}>
              <Input
                size="small"
                allowClear
                prefix={<SearchOutlined />}
                placeholder="Search phase (formula, COD, MP…)"
                autoComplete="off"
                value={searchQuery}
                onFocus={() => { if (searchQuery.trim()) setSearchOpen(true); }}
                onChange={event => setSearchQuery(event.target.value)}
                aria-label="Search phase by formula, COD, or MP id"
              />
              {searchOpen && searchResults ? (
                <div className="dara-qr-search-drop" role="region" aria-label="Phase search results" onMouseLeave={() => setPeakPreview(null)}>
                  {searchResults.loading ? <p className="dara-qr-search-msg">Searching…</p>
                    : searchResults.error ? <p className="dara-qr-search-msg" role="alert">{searchResults.error}</p>
                    : !searchResults.items.length ? <p className="dara-qr-search-msg">No matching phases found.</p>
                    : <ul>
                        {searchResults.items.map(row => (
                          <AddRow
                            key={row.source}
                            row={row}
                            selected={selected}
                            onPreview={setPeakPreview}
                            onAdd={item => {
                              quick.addPhase(item);
                              setPeakPreview(null);
                              setActiveSource(item.source);
                              setFocused(item.source);
                              setSearchOpen(false);
                              setSearchQuery('');
                            }}
                          >
                            <span className="dara-num">{row.scoreText}</span>
                          </AddRow>
                        ))}
                      </ul>}
                </div>
              ) : null}
            </div>
            {onUpdateChemistry ? (
              <Popover
                trigger="click"
                placement="bottomLeft"
                title="Element filter"
                open={elementsOpen}
                onOpenChange={open => {
                  if (open) setDraftChem({ allowed: elements, required: mustElements });
                  setElementsOpen(open);
                }}
                content={
                  <div>
                    <PeriodicTablePicker
                      allowed={draftChem.allowed}
                      required={draftChem.required}
                      onChange={setDraftChem}
                      compact
                    />
                    <div className="dara-qr-elem-actions">
                      <Button size="small" onClick={() => setElementsOpen(false)}>Cancel</Button>
                      <Button
                        size="small"
                        type="primary"
                        disabled={!draftChem.allowed.length}
                        onClick={() => {
                          setElementsOpen(false);
                          onUpdateChemistry({ elements: draftChem.allowed, mustElements: draftChem.required });
                        }}
                      >
                        Apply &amp; re-rank
                      </Button>
                    </div>
                  </div>
                }
              >
                <Button size="small" icon={<FilterOutlined />} aria-haspopup="dialog">
                  {`Elements${elements.length ? ` (${elements.length}${mustElements.length ? `, ${mustElements.length} req` : ''})` : ''}`}
                </Button>
              </Popover>
            ) : null}
            <label><Switch size="small" checked={quick.theoretical} onChange={quick.toggleTheoretical} />Theoretical structures</label>
            <Button size="small" icon={<ReloadOutlined />} onClick={() => quick.start(undefined, { keepSelection: true })}>Run again</Button>
            <Tooltip title={poolSources(data)}>
              <span className="dara-qr-pool">{poolText(data)}</span></Tooltip>
          </div>
          {caveats.length ? <div className="dara-caution-list" role="note"><ul>
            {caveats.map(text => <li key={text}><WarningOutlined />{text}</li>)}</ul></div> : null}
          {rows.length ? <div className="dara-qr-table" ref={tableContainerRef}>
            <Table size="small" columns={columns} dataSource={rows} pagination={false} tableLayout="auto" scroll={{ x: 'max-content' }}
              onChange={(_, __, s) => {
                const next = Array.isArray(s) ? s[0] : s;
                setTableSort({ field: next?.field || next?.column?.dataIndex || 'rank', order: next?.order || null });
              }}
              rowSelection={{ selectedRowKeys: selected, onChange: setSelected, columnWidth: 36 }}
              rowClassName={row => (row.key === activeKey ? 'dara-row-shown dara-row-active' : '')}
              onRow={row => ({
                tabIndex: 0, 'aria-current': row.key === activeKey || undefined,
                onClick: event => {
                  if (event.target.closest?.('a, input, .ant-checkbox-wrapper')) return;
                  setPeakPreview(null);
                  setActiveSource(row.source);
                  setFocused(row.key);
                },
                onFocus: () => { setActiveSource(row.source); setFocused(row.key); },
                onKeyDown: event => onRowKey(event, row),
              })} />
          </div> : null}
          {unranked.length ? <section className="dara-qr-unranked" aria-labelledby="dara-qr-unranked-title">
            <h2 id="dara-qr-unranked-title">Without structure</h2>
            <Table size="small" columns={unrankedColumns} dataSource={unranked} pagination={false} tableLayout="auto" scroll={{ x: 'max-content' }} />
          </section> : null}
          {rows.length ? null : !data.profile ? <div className="dara-empty">
            <h3>Pattern cannot be ranked</h3>
            <p>No peaks detected in selected 2θ range.</p>
          </div> : <div className="dara-empty">
            <h3>No candidates ranked</h3>
            <p>{caveats.length ? 'See caveats above.' : 'No reference matched elements in this 2θ range.'}
              {' '}Adjust elements or databases{quick.theoretical ? '.' : ', or enable theoretical structures.'}</p>
          </div>}
        </div>
        {rows.length || peak ? <aside className="dara-qr-panel dara-qr-selected" aria-label="Selected phases">
          <h2>Selected phases <span>{`${selected.length} / ${MAX_REFINE}`}</span></h2>
          {chosen.length ? <ul>
            <li className="dara-qr-list-head"><span /><span>Phase</span><Tooltip title={HELP.explains}><span className="dara-num">Explains</span></Tooltip><span /></li>
            {chosen.map(row => {
              const rowShift = manualShifts[row.source] || 0;
              const rowClass = [
                'dara-qr-selected-row',
                row.key === activeKey ? 'is-active' : '',
                lastAdd?.key === row.key && lastAdd.selection === selected.join('|') ? 'is-new' : '',
              ].filter(Boolean).join(' ');
              return [<li
                key={row.key}
                className={rowClass}
                onClick={() => { setPeakPreview(null); setActiveSource(row.source); setFocused(row.key); }}
                style={{ cursor: 'pointer' }}
              >
            <i className="dara-qr-swatch" style={{ background: colors[row.key] }} aria-hidden="true" />
            <div className="dara-qr-phase">
              <div><ChemicalFormula formula={row.formula} /> <span className="meta"><SpaceGroup row={row} /></span>
                {Math.abs(rowShift) >= 0.05 ? <span className="dara-qr-selected-shift">{`(${rowShift > 0 ? '+' : ''}${rowShift.toFixed(1)}%)`}</span> : null}</div>
              <div className="meta">{row.sourceLabel}</div>
            </div>
            <span className="dara-num" aria-label={`Explains ${row.scoreText}`}>{row.scoreText}</span>
            <Button type="text" size="small" icon={<CloseOutlined />} aria-label={`Remove ${row.formula}`}
              onClick={event => { event.stopPropagation(); setSelected(selected.filter(key => key !== row.key)); }} />
          </li>, groups[row.key] ? <li key={`${row.key}-alt`} className="dara-qr-alt">
            <span>{'Alternatives: '}</span>
            {groups[row.key].map((other, index) => <React.Fragment key={other.key}>{index ? ', ' : ''}
              <ChemicalFormula formula={other.formula} />{` ${other.sourceLabel}`}</React.Fragment>)}
            <div><Tooltip title={selected.length + groups[row.key].length > MAX_REFINE
              ? `${selected.length + groups[row.key].length} phases exceed limit (${MAX_REFINE}); deselect ${selected.length + groups[row.key].length - MAX_REFINE} first.`
              : null}>
              <Button size="small" loading={quick.refining} disabled={quick.identifying || selected.length + groups[row.key].length > MAX_REFINE}
                onClick={() => quick.refine(onRefine, groups[row.key].map(other => other.key))}>Resolve via Rietveld</Button>
            </Tooltip></div>
          </li> : null];
            })}</ul>
            : <p className="dara-qr-empty">No phase selected</p>}
          {weakLeft.length ? <p className="dara-qr-weak">
            {'Weak, not selected: '}
            {/* One click adds the one phase it names. */}
            {weakLeft.map((item, index) => <React.Fragment key={item.key}>{index ? ' ' : ''}
              <Button type="link" size="small" icon={<PlusOutlined />} disabled={selected.length >= MAX_REFINE}
                aria-label={`Add ${item.formula}`} onClick={() => setSelected([...selected, item.key])}><ChemicalFormula formula={item.formula} /></Button>
            </React.Fragment>)}
          </p> : null}
          {peak && !peakInResidualList ? (
            <div className="dara-qr-custom-peak">
              <PeakCandidates peak={peak} lookup={lookup.state} rows={rows} selected={selected}
                onAdd={row => lookup.add(row, peak.key)} onPreview={setPeakPreview} onClose={lookup.close} />
            </div>
          ) : null}
          {chosen.length ? <ResidualPanel residual={residual} rows={rows} selected={selected} onAdd={lookup.add} onPreview={setPeakPreview}
            peak={peak} onPeak={choosePeak} peakLookup={lookup} lastAdd={lastAdd} /> : null}
          {over ? <p className="dara-qr-limit">{`At most ${MAX_REFINE} phases: remove ${selected.length - MAX_REFINE}.`}</p> : null}
          {data.combination?.length ? <div className="dara-qr-suggest">
            <p>Suggested: <Suggestion combination={data.combination} /></p>
            <Button size="small" onClick={() => setSelected(suggestion)} disabled={usingSuggestion}>Use suggestion</Button>
          </div> : null}
        </aside> : null}
    </div>;
  }

  return <Workspace aria-labelledby="dara-qr-title">
    <header className="dara-qr-head">
      <Button icon={<ArrowLeftOutlined />} onClick={() => quick.close()}>{quick.backLabel}</Button>
      <div className="dara-qr-title">
        <h1 id="dara-qr-title" ref={heading} tabIndex={-1}>Search-match</h1>
        {/* The inputs of this ranking: the file, then [label, value] pairs. */}
        <p className="dara-qr-context">{context.filter(item => (Array.isArray(item) ? item[1] : item)).map((item, index) => (Array.isArray(item)
          ? <span key={index}><span className="dara-qr-context-label">{item[0]}</span> {item[1]}</span>
          : <span key={index} className={index ? undefined : 'dara-qr-file'}>{item}</span>))}</p>
      </div>
      <Space size="small" style={{ marginLeft: 'auto', flexShrink: 0 }}>
        <Tooltip title={over ? `At most ${MAX_REFINE} phases per refinement` : null}>
          <Button onClick={() => quick.refine(onRefine)} loading={quick.refining} disabled={!canRefine || quick.identifying}>
            {`Refine with Rietveld (${selected.length})`}
          </Button>
        </Tooltip>
        <Tooltip title={over ? `At most ${MAX_REFINE} phases` : 'Save selected phases without refinement'}>
          <Button type="primary" onClick={() => quick.identify(onIdentify)} loading={quick.identifying} disabled={!canRefine || quick.refining}>
            Save identification
          </Button>
        </Tooltip>
      </Space>
    </header>
    {mismatch?.recorded ? <Alert className="dara-qr-mismatch" type="warning" showIcon role="alert"
      message={`Wavelength mismatch: file ${mismatch.recorded}, selected ${mismatch.chosen}.`}      action={onUseRecorded && /^[A-Z][a-z]?$/.test(mismatch.recorded)
        ? <Button type="primary" onClick={() => onUseRecorded(mismatch.recorded)}>{`Use ${mismatch.recorded} & re-rank`}</Button> : null} /> : null}
    {alert}
    {body}
  </Workspace>;
}
