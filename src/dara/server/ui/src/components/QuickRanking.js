import React, { useEffect, useRef, useState } from 'react';
import Loadable from 'react-loadable';
import styled from 'styled-components';
import { Alert, Button, Checkbox, Input, InputNumber, message, Popover, Progress, Radio, Select, Slider, Space, Spin, Switch, Table, Tag, Tooltip } from 'antd';
import { ArrowLeftOutlined, CloseOutlined, DeleteOutlined, DownOutlined, FilterOutlined, PlusOutlined, ReloadOutlined, RightOutlined, SearchOutlined, ZoomOutOutlined } from '@ant-design/icons';
import { CrispWarningIcon } from './CrispIcons';
import { navigate } from 'gatsby';
import ChemicalFormula, { HklIndex } from './ChemicalFormula';
import PeriodicTablePicker from './PeriodicTablePicker.js';
import UploadButton from './UploadButton';
import { uploadLibraryCifs } from './libraryHelpers.mjs';
import { progressPercent } from './structureLibrary.mjs';
import {
  MAX_REFINE, SORTERS, assignColors, backgroundLabel, backgroundSettings as automaticBackground, backgroundSettings, backgroundTraces, combinationText, taskRankingBody, defaultSelection, nextMatches, overlayTraces, pollDelay, poolText,
  progressText, rankingNotes, rankingRows, unrankedRows, refineSelection, requestKey, rowKeyAction, sourceInfo, toggleKey,
  mismatchView, startingPoints, unexplainedMarkers, unexplainedStatus, weakNotSelected, windowRange, withPoints, withResidualProfile, zoomWindow,
  alternativeGroups, alternativeOf, alternativeRecords, selectedAlternativePairs, unexplainedRows, peakTitle, peakCandidateRows, withPreviewRow, zoomAfterRelayout,
  withAddedRow, peakFocusShapes, curveAt, nextColor, GRANULARITY, BENDING, kalphaPair, stripKalpha2,
  nearestPeakTwoTheta, RELAXED_CAVEAT, NO_ANSWER, EXPIRED, statusFailureText, retryable, formulaNeeds, conflictingFormulas, elementsButtonText, searchEmptyText,
  explainedRows, notRestoredText, analysedRange, analysedShapes, outsideAnalysed, othersText, signed, CELL_SHIFT_HELP, shiftLimitCaution, rangeButtonLabel,
  INTENSITY_SCALES, FIGURE_MARGIN, LANE_LABEL_GAP, axisRange, logAxisTicks, logLowerBound, laneGeometry, laneKeyAtY, peakOwnerKey, readoutText, scaledTrace, scaledY, sqrtTicks, stickLanes,
} from './quickRanking.mjs';
import { panRangeBy, viewChangeFromRelayout, zoomRangeBy } from './plotNavigation.mjs';
import { actionForKey } from './keyboardShortcuts.mjs';
import { addAnchor, anchorError, curveWarnings, intervalProblem, pchip, removeAnchor } from './backgroundAnchors.mjs';
import { INTENSITY_TICKFORMAT, PLOT_AXIS, PLOT_LAYOUT } from './plotTheme.mjs';
import { rangeError, tabLeavesStops, tabStops } from './submitHelpers.mjs';

// The figure's frame (`.dara-qr-figure`) holds its height while the Plotly chunk loads.
const Plot = Loadable({ loader: () => import('./RefinementPlotly'), loading: () => null });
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
// A structure by its id (cod:… / mp:…) through the phase search of a finished job, scored against its
// pattern: {row} when it is on this computer, {} when it is not, {failed} without an answer.
const findPhase = async (jobId, source) => {
  try {
    const response = await fetch(`${URL}/quick-ranking/${jobId}/search?q=${encodeURIComponent(source)}&limit=1`);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) return { failed: true };
    const hit = (body.results || [])[0];
    return hit?.source === source ? { row: hit } : {};
  } catch (error) {
    return { failed: true };
  }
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
  const [residual, setResidual] = useState(null); // {key, data} | {key, error, retry} of the current selection
  const [residualTry, setResidualTry] = useState(0); // a Retry asks the residual of the same selection again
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
  const storedFormulas = useRef({}); // {id: formula} of a reopened identification's phases: names one that is not restored
  const before = useRef(null); // {done, selected, theoretical, background, backgroundFor, onRestore} when a re-rank started: back on screen if it fails or is cancelled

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

  // The last ranking, its selection and switch as they were before the running one started; false without one.
  const restoreBefore = (extra = {}) => {
    const kept = before.current;
    before.current = null;
    if (!kept?.done) return false;
    background.current = kept.background ?? null;
    backgroundFor.current = kept.backgroundFor ?? null;
    kept.onRestore?.();
    setState({ status: 'done', ...kept.done, ...extra });
    setSelected(kept.selected);
    setTheoretical(kept.theoretical);
    return true;
  };

  /**
   * Ranks with the setup's inputs. `keepSelection` (Run again, a re-rank from the workspace) ticks the
   * selected structures again; one the new ranking lacks is fetched by its id (the phase search finds any
   * structure on this computer) and added, and one that cannot be is named (`state.lost`). Otherwise the
   * new ranking starts from its suggestion. A failed re-rank leaves the last ranking on screen with the
   * reason (`state.failure`, `retry` when trying again can help); a first ranking fails on its own screen.
   */
  const start = async (includeTheoretical = theoretical, { keepSelection = false, onRestore = null, previousBackground = null } = {}) => {
    const sequence = ++run.current;
    // the ranking on screen (with the phases added to it)
    const shownDone = state.status === 'done' ? { key: state.key, data: state.data, range: state.range } : null;
    // only a re-rank of the ranking on screen falls back to it; a ranking of other inputs fails on its own screen
    if (keepSelection) {
      const prev = before.current;
      before.current = prev
        ? {
            ...prev,
            onRestore: onRestore ? () => { onRestore(); prev.onRestore?.(); } : prev.onRestore,
          }
        : {
            done: shownDone,
            selected: [...selected],
            theoretical,
            background: previousBackground ? previousBackground.value : background.current,
            backgroundFor: previousBackground ? previousBackground.for : backgroundFor.current,
            onRestore,
          };
    } else {
      before.current = null;
    }
    const failed = (text, retry, key = null) => {
      if (sequence !== run.current) return;
      job.current = null;
      preselect.current = null;
      if (!restoreBefore({ failure: { text, retry } })) setState({ status: 'error', key, error: text, retry });
    };
    let body;
    try {
      body = request(includeTheoretical);
    } catch (error) {
      failed(String(error.message || error), false);
      return;
    }
    cancelJob(job.current);
    job.current = null;
    if (keepSelection && selected.length && !preselect.current) preselect.current = [...selected];
    // the names of the asked phases, for the line that names one that cannot be brought back
    const known = { ...storedFormulas.current, ...Object.fromEntries((shownDone?.data?.ranking || []).map(row => [row.source, row.formula])) };
    setSelected([]);
    setFocused(null);
    const key = requestKey(body.entries());
    const range = analysedRange(body.entries());
    setState({ status: 'pending', key, progress: { phase: 'listing' } });
    const storedTask = body.get('source_task_id');
    let response;
    let data;
    try {
      response = await fetch(storedTask ? `${URL}/task/${storedTask}/quick-ranking` : `${URL}/quick-ranking`, storedTask
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(taskRankingBody(body.entries(), { includeNullRange: true })) }
        : { method: 'POST', body });
      data = await response.json().catch(() => ({}));
      for (let attempt = 0; response.ok && data.status === 'pending'; attempt += 1) {
        if (sequence !== run.current) { cancelJob(data.job_id); return; }
        job.current = data.job_id;
        setState({ status: 'pending', key, progress: data });
        await new Promise(resolve => setTimeout(resolve, pollDelay(attempt)));
        if (sequence !== run.current) return;
        response = await fetch(`${URL}/quick-ranking/${data.job_id}`);
        data = await response.json().catch(() => ({}));
      }
    } catch (error) {
      failed(NO_ANSWER, true, key);
      return;
    }
    if (sequence !== run.current) return;
    job.current = null;
    if (!response.ok) { failed(statusFailureText(response.status, data.detail, 'The search-match'), retryable(response.status), key); return; }
    if (data.status === 'error') { failed(statusFailureText(500, data.error, 'The search-match'), true, key); return; }
    const asked = preselect.current || [];
    preselect.current = null;
    let ranked = data;
    const lost = [];
    const missing = asked.filter(source => !(data.ranking || []).some(row => row.source === source));
    if (keepSelection !== 'ranked' && missing.length && data.job_id) {
      const found = await Promise.all(missing.map(source => findPhase(data.job_id, source)));
      if (sequence !== run.current) return;
      found.forEach((hit, index) => {
        if (hit.row) ranked = withAddedRow(ranked, hit.row);
        else lost.push({ source: missing[index], formula: known[missing[index]] || null, reason: hit.failed ? 'failed' : 'missing' });
      });
    }
    before.current = null;
    setState({ status: 'done', key, data: ranked, range, lost });
    const wanted = asked.filter(source => (ranked.ranking || []).some(row => row.source === source));
    setSelected(wanted.length ? wanted : defaultSelection(ranked));
  };
  const cancel = () => {
    run.current += 1;
    cancelJob(job.current);
    job.current = null;
    preselect.current = null;
    if (!restoreBefore()) setState({ status: 'idle' });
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
  const residualKey = jobId && selected.length ? `${jobId}|${selectionKey}` : null;
  // The latest residual request {key, promise}: Save and Refine wait for it, since a phase added from the
  // phase search joins the search-match on the server with it (the saved ranking then lists it).
  const residualAsked = useRef(null);
  const askResidual = () => {
    if (!residualKey) return Promise.resolve(null);
    if (residualAsked.current?.key === residualKey) return residualAsked.current.promise;
    const key = residualKey;
    const promise = (async () => {
      let response;
      try {
        response = await fetch(`${URL}/quick-ranking/${jobId}/residual`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ selected }),
        });
      } catch (error) {
        return { key, error: NO_ANSWER, retry: true };
      }
      const body = await response.json().catch(() => ({}));
      return response.ok ? { key, data: body }
        : { key, error: statusFailureText(response.status, body.detail, 'The residual'), retry: retryable(response.status) };
    })();
    residualAsked.current = { key, promise };
    // a failed answer is asked again next time
    promise.then(result => { if (result.error && residualAsked.current?.promise === promise) residualAsked.current = null; });
    return promise;
  };
  useEffect(() => {
    if (!residualKey) { setResidual(null); return undefined; }
    let current = true;
    const timer = setTimeout(() => askResidual().then(result => { if (current && result) setResidual(result); }), 250);
    return () => { current = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [residualKey, residualTry]);

  const ranked = state.status === 'done' && state.key === currentKey ? state.data : null;
  return {
    shown, state, selected, setSelected, colors, focused, setFocused, theoretical, refining, identifying, ranked, start, cancel,
    backLabel: returnTo.current ? 'Back to result' : 'Back to setup',
    /** Hides the reason of a failed re-rank shown above the last ranking. */
    dismissFailure() { setState(previous => (previous.failure ? { ...previous, failure: null } : previous)); },
    // The residual of the current selection (`stale` while the newer one is on its way).
    residual: residual ? { ...residual, stale: residual.key !== residualKey } : null,
    retryResidual() { setResidual(null); setResidualTry(count => count + 1); },
    /**
     * Shows the workspace: the last ranking when its inputs are unchanged, else a new one. A stored
     * search-match reopens with `{selected, background, theoretical, formulas}`: a new ranking with those
     * settings, its reference ids selected where the ranking has them (`formulas` {id: formula} names one it has not).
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
        storedFormulas.current = stored.formulas || {};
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
      const prevBackground = background.current;
      const prevBackgroundFor = backgroundFor.current;
      setBackground(settings);
      start(theoretical, {
        keepSelection: true,
        previousBackground: { value: prevBackground, for: prevBackgroundFor },
      });
    },
    /**
     * `onRefine({referenceIds, formulas})` resolves to whether a refinement was submitted; `extra`
     * keys (alternatives to tell apart) are refined with the selected phases.
     */
    async refine(onRefine, extra = []) {
      setRefining(true);
      let submitted = false;
      try {
        await askResidual();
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
        await askResidual();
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
    throw new Error(NO_ANSWER);
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(statusFailureText(response.status, body.detail, 'The background curve'));
  return body;
}

/**
 * The one Background control of the search-match (HighScore's "Determine Background"; the fit view's
 * Background uses the same words): the method: Automatic, Sonneveld & Visser with HighScore's
 * granularity and bending factor, or Manual points dragged on the plot. While the sliders move, the
 * curve is drawn on the measured pattern (`onShow(true)`, `onPreview(view)` from the finished job's
 * pattern); "Accept and rank again" ranks with it; Manual points opens the point editor (`onManual`).
 * It takes the focus when it opens; Esc closes it with `onClose(true)` (the focus goes back to its button).
 */
function BackgroundForm({ initial, jobId, open, onAccept, onPreview, onShow, onManual, onClose }) {
  const form = useRef(null);
  const points = initial?.anchors?.length || 0;
  const initialSettings = () => ({ ...backgroundSettings(initial), ...(points ? { method: 'manual' } : {}) });
  // Kept while the popover is closed via Esc or outside click: sliders moved and not accepted come back as left.
  const [settings, setSettings] = useState(initialSettings);
  const [previewError, setPreviewError] = useState('');
  const set = (key, value) => {
    setSettings(previous => ({ ...previous, [key]: value }));
    if (key !== 'method' && onShow) onShow(true); // a moved slider shows its curve
  };
  const cancel = () => {
    setSettings(initialSettings());
    setPreviewError('');
    if (onShow) onShow(false);
    onClose(true);
  };
  useEffect(() => {
    if (!open) return undefined;
    const escape = event => { if (event.key === 'Escape') onClose(true); };
    document.addEventListener('keydown', escape);
    // On the chosen method, a frame later: in this commit the popover is still hidden.
    const frame = requestAnimationFrame(() => (form.current?.querySelector('input:checked') || form.current)?.focus({ preventScroll: true }));
    return () => { document.removeEventListener('keydown', escape); cancelAnimationFrame(frame); };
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
        if (id > shownAnswer.current) setPreviewError(error.message || NO_ANSWER);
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
    <Slider min={range.min} max={range.max} step={range.step} value={settings[key]} ariaLabelForHandle={label}
      onChange={value => set(key, value)} tooltip={{ formatter: null }} />
  </div>;
  return <div className="dara-qr-bg-form" ref={form} role="dialog" aria-label="Background" tabIndex={-1} data-focus-key="background"
    onKeyDown={event => {
      if (event.key === 'Tab' && tabLeavesStops(tabStops(event.currentTarget), document.activeElement, event.shiftKey)) {
        event.preventDefault();
        onClose(true);
      }
    }}>
    <Radio.Group size="small" value={manual ? 'manual' : 'auto'} optionType="button" onChange={event => set('method', event.target.value)} aria-label="Background method"
      options={[{ value: 'auto', label: 'Automatic' }, ...(onManual ? [{ value: 'manual', label: 'Manual points' }] : [])]} />
    {!manual ? <>
      {field('dara-qr-granularity', 'Granularity', 'granularity', GRANULARITY)}
      {field('dara-qr-bending', 'Bending factor', 'bending_factor', BENDING)}
    </> : null}
    {previewError && !manual ? <p className="dara-qr-bg-error" role="alert">{previewError}</p> : null}
    {points && !manual ? <p className="dara-qr-bg-note">{`Replaces the ${points} manual points.`}</p> : null}
    <div className="dara-qr-bg-actions">
      <Button size="small" onClick={cancel}>Cancel</Button>
      {manual ? <Button type="primary" size="small" onClick={onManual}>Edit points</Button>
        : <Button type="primary" size="small" onClick={() => onAccept(chosen)}>Apply &amp; re-rank</Button>}
      {tuned ? <Button type="link" size="small" onClick={() => setSettings(previous => ({
        ...previous, granularity: GRANULARITY.initial, bending_factor: BENDING.initial }))}>{`Default (${GRANULARITY.initial}, ${BENDING.initial})`}</Button> : null}
    </div>
  </div>;
}

/** Range and excluded 2θ interval popover form for Search-match. */
function RangeForm({ initial, bounds, open, getView, onApply, onClose }) {
  const form = useRef(null);
  const [min, setMin] = useState(initial?.min ?? null);
  const [max, setMax] = useState(initial?.max ?? null);
  const [excluded, setExcluded] = useState(() => (initial?.excluded || []).map(item => [item?.[0] ?? null, item?.[1] ?? null]));
  useEffect(() => {
    if (!open) return undefined;
    setMin(initial?.min ?? null);
    setMax(initial?.max ?? null);
    setExcluded((initial?.excluded || []).map(item => [item?.[0] ?? null, item?.[1] ?? null]));
    const escape = event => { if (event.key === 'Escape') onClose(true); };
    document.addEventListener('keydown', escape);
    const frame = requestAnimationFrame(() => (form.current?.querySelector('input') || form.current)?.focus({ preventScroll: true }));
    return () => { document.removeEventListener('keydown', escape); cancelAnimationFrame(frame); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const measured = initial?.measured || (Array.isArray(bounds) && bounds.every(Number.isFinite)
    ? { min: bounds[0], max: bounds[1], text: `${bounds[0].toFixed(1)}–${bounds[1].toFixed(1)}°` } : null);
  const minMaxError = rangeError(min, max, measured);
  const rangeBounds = measured ? [measured.min, measured.max] : null;
  const rowErrors = excluded.map(pair => (pair?.[0] == null && pair?.[1] == null ? null : intervalProblem(pair, rangeBounds)));
  const hasErrors = Boolean(minMaxError) || rowErrors.some(Boolean);

  const setExcludedAt = (index, pos, value) => setExcluded(previous => previous.map((row, idx) => (
    idx === index ? (pos === 0 ? [value, row[1]] : [row[0], value]) : row
  )));

  const useCurrentViewForRange = () => {
    const view = getView?.();
    if (!view) {
      message.info('Zoom into a 2θ region first');
      return;
    }
    const [lo, hi] = [Math.min(...view), Math.max(...view)];
    setMin(Number(lo.toFixed(2)));
    setMax(Number(hi.toFixed(2)));
  };

  const useCurrentView = () => {
    const view = getView?.();
    if (!view) {
      message.info('Zoom into a 2θ region first');
      return;
    }
    const [lo, hi] = [Math.min(...view), Math.max(...view)];
    const pair = [Number(lo.toFixed(2)), Number(hi.toFixed(2))];
    setExcluded(previous => {
      const empty = previous.findIndex(item => item?.[0] == null && item?.[1] == null);
      if (empty === -1) return [...previous, pair];
      return previous.map((item, idx) => (idx === empty ? pair : item));
    });
  };

  return (
    <div
      className="dara-qr-range-form"
      ref={form}
      role="dialog"
      aria-label="2θ range"
      tabIndex={-1}
      data-focus-key="range"
      onKeyDown={event => {
        if (event.key === 'Tab' && tabLeavesStops(tabStops(event.currentTarget), document.activeElement, event.shiftKey)) {
          event.preventDefault();
          onClose(true);
        }
      }}
    >
      <div className="dara-qr-range-section">
        <span className="dara-qr-range-label">2θ range (°)</span>
        <Space size={6}>
          <InputNumber size="small" min={0} max={180} placeholder="Start" aria-label="2θ range start"
            value={min} onChange={value => setMin(value)} style={{ width: 92 }} />
          <span>to</span>
          <InputNumber size="small" min={0} max={180} placeholder="End" aria-label="2θ range end"
            value={max} onChange={value => setMax(value)} style={{ width: 92 }} />
        </Space>
        <div style={{ marginTop: 4 }}>
          <Button size="small" onClick={useCurrentViewForRange}>Use current view</Button>
        </div>
        {minMaxError ? <div className="dara-qr-bg-error" role="alert">{minMaxError}</div> : null}
      </div>
      <div className="dara-qr-range-section">
        <span className="dara-qr-range-label">Excluded 2θ intervals (°)</span>
        {excluded.map((pair, index) => (
          <div key={index} className="dara-qr-range-row">
            <Space size={6}>
              <InputNumber size="small" min={0} max={180} step={0.5} placeholder="Start"
                aria-label={`Excluded interval ${index + 1} start`} value={pair[0]}
                onChange={value => setExcludedAt(index, 0, value)} style={{ width: 92 }} />
              <span>–</span>
              <InputNumber size="small" min={0} max={180} step={0.5} placeholder="End"
                aria-label={`Excluded interval ${index + 1} end`} value={pair[1]}
                onChange={value => setExcludedAt(index, 1, value)} style={{ width: 92 }} />
              <Button size="small" type="text" icon={<DeleteOutlined aria-hidden="true" />}
                aria-label={`Remove excluded interval ${index + 1}`}
                onClick={() => setExcluded(previous => previous.filter((_, idx) => idx !== index))} />
            </Space>
            {rowErrors[index] ? <div className="dara-qr-bg-error" role="alert">{rowErrors[index]}</div> : null}
          </div>
        ))}
        <Space wrap size={6} style={{ marginTop: 4 }}>
          <Button size="small" icon={<PlusOutlined aria-hidden="true" />}
            onClick={() => setExcluded(previous => [...previous, [null, null]])}>Add interval</Button>
          <Button size="small" onClick={useCurrentView}>Use current view</Button>
        </Space>
      </div>
      <div className="dara-qr-bg-actions">
        <Button size="small" onClick={() => onClose(true)}>Cancel</Button>
        <Button size="small" onClick={() => { setMin(null); setMax(null); setExcluded([]); }}>Reset</Button>
        <Button type="primary" size="small" disabled={hasErrors}
          onClick={() => onApply({
            min: min ?? null,
            max: max ?? null,
            excluded: excluded.filter(pair => pair?.[0] != null && pair?.[1] != null),
          })}>
          Apply &amp; re-rank
        </Button>
      </div>
    </div>
  );
}

// Column definitions, shared by the candidate table and the side lists (one term per thing).
const HELP = {
  explains: 'Share of the net intensity this phase\'s peaks account for on their own. Not an amount: refine for wt%. '
    + 'The rest is peak-shape misfit, background left in the net pattern and other phases.',
  rest: 'Residual net intensity fraction explained by this structure',
  peaks: 'Matched / total strong calculated peaks in range',
  peaksRest: 'Matched / total strong calculated peaks in residual',
  lattice: CELL_SHIFT_HELP,
  line: 'Relative line intensity at this peak (% of phase max)',
  height: 'Residual net intensity at this peak (counts)',
  flags: 'Candidate status flags; hover a tag for details',
};

/** "Ia-3 (206)" with the symbol set as a space group; a bare number when there is no symbol. */
const SpaceGroup = ({ row }) => (row.spacegroup_symbol
  ? <><ChemicalFormula formula={row.spacegroup_symbol} />{` (${row.spacegroup})`}</> : String(row.spacegroup ?? '—'));

/** Why an Add is not possible for `row`, or null (the row and its button add it). */
const addBlocked = (row, selected) => (selected.includes(row.source) ? 'Selected'
  : selected.length >= MAX_REFINE ? `${MAX_REFINE} phases at most` : null);

/**
 * One candidate that can be added (a peak candidate or a next match): a click on the row adds it,
 * hovering or focusing previews its sticks. The "+" button is the same action for the keyboard.
 * `option` (`{id, active}`): an option of the phase search list, chosen with the arrow keys and Enter
 * in the search box (its "+" is then for the mouse only, and the box keeps the focus).
 */
function AddRow({ row, selected, onAdd, onPreview, option = null, children }) {
  const blocked = addBlocked(row, selected);
  return <li className={`dara-qr-add-row${blocked ? ' is-blocked' : ''}${option?.active ? ' is-active' : ''}`} data-add-row
    {...(option ? { id: option.id, role: 'option', 'aria-selected': option.active, 'aria-disabled': Boolean(blocked) || undefined,
      onMouseDown: event => event.preventDefault() } : {})}
    onClick={blocked ? undefined : () => onAdd(row)} onMouseEnter={() => onPreview(row)} onFocus={() => onPreview(row)}>
    <div className="dara-qr-phase">
      <div><ChemicalFormula formula={row.formula} /> <span className="meta"><SpaceGroup row={row} /></span></div>
      <div className="meta">{row.sourceLabel}</div>
    </div>
    {children}
    <Tooltip title={blocked} placement="left">
      <Button size="small" type="text" className="dara-qr-add" icon={<PlusOutlined aria-hidden="true" />} disabled={Boolean(blocked)}
        {...(option ? { tabIndex: -1, 'aria-hidden': true } : {})}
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
  // the selected phases with a line here (where their sticks are drawn), strongest first
  const explained = lookup?.data ? explainedRows(lookup.data) : [];
  let content;
  if (peak.outside) content = <p className="dara-qr-peak-none">Outside the analysed range</p>;
  else if (!lookup) content = <p className="dara-qr-empty is-stale">Searching candidates…</p>;
  else if (lookup.error) content = <p className="dara-qr-empty" role="alert">{lookup.error}</p>;
  else if (!found.length) {
    content = explained.length ? <p className="dara-qr-empty">No other candidate has a line here</p>
      : <p className="dara-qr-peak-none">No candidate has a line here</p>;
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
      <Button type="text" size="small" icon={<CloseOutlined aria-hidden="true" />} aria-label="Close" onClick={() => onClose(true)} /></div>
    {explained.length && !peak.outside ? <p className="dara-qr-peak-none">{'Explained by '}
      {explained.map((item, index) => <React.Fragment key={item.key}>{index ? ', ' : ''}
        <ChemicalFormula formula={item.formula} />{item.hkl ? <> <HklIndex value={item.hklRaw} /></> : ''}</React.Fragment>)}</p> : null}
    {content}
  </div>;
}

/**
 * What the selected phases leave: the number of unexplained peaks (the selection's status), the
 * peaks themselves (a click looks up the candidates with a line there) and the best matches for what
 * is left while one would still add a meaningful share; a click on a match adds it. `lastAdd` notes a
 * peak that stays unexplained after the phase added for it.
 */
function ResidualPanel({ residual, rows, selected, onAdd, onPreview, peak, onPeak, peakLookup, lastAdd, onRetry }) {
  if (!residual) return <section className="dara-qr-left" aria-label="Residual peaks"><p className="dara-qr-left-status is-stale">Computing residual…</p></section>;
  if (residual.error) return <section className="dara-qr-left" aria-label="Residual peaks"><p className="dara-qr-empty">{residual.error}</p>
    {residual.retry ? <Button size="small" onClick={onRetry}>Retry</Button> : null}</section>;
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

/** A database or CIF record with its label/link; `tabIndex` -1 keeps it out of the Tab order. */
function SourceLink({ source, label = null, tabIndex }) {
  const info = sourceInfo(source, label);
  return info.url ? <a href={info.url} target="_blank" rel="noreferrer" style={{ whiteSpace: 'nowrap' }} tabIndex={tabIndex}>{info.label}</a> : info.label;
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

// Plot axes in the app's plot chrome (plotTheme.mjs). Plotly's toolbar keeps what an analyst uses here (zoom,
// pan, reset); no image button: the figure of an identification comes from its page.
const AXIS = { ...PLOT_AXIS, showline: true, mirror: false, ticks: 'outside', ticklen: 4, zeroline: false };
// No Plotly tips: its "Double-click to zoom back out" note covered Save identification; the reset hint is the
// workspace's own (Whole pattern). The mode-bar buttons are named by Layout's observer, as on every page.
const PLOT_CONFIG = {
  displaylogo: false, responsive: true, showTips: false,
  modeBarButtonsToRemove: ['select2d', 'lasso2d', 'zoomIn2d', 'zoomOut2d', 'autoScale2d', 'hoverClosestCartesian', 'hoverCompareCartesian', 'toggleSpikelines', 'toImage'],
};

// Height of the window, for the figure's pixel layout (laneGeometry); follows a resize.
function useWindowHeight() {
  const [height, setHeight] = useState(() => (typeof window === 'undefined' ? 768 : window.innerHeight));
  useEffect(() => {
    const resize = () => setHeight(window.innerHeight);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  return height;
}

const Workspace = styled.section`
  /* One screen under the app bar (Layout: 48 + 8 px above the content, 16 px padding above and below it): the
     page does not scroll; the candidate table and the side panel scroll in their own panes. */
  display: flex; flex-direction: column; height: calc(100vh - 88px); min-height: 560px;
  font-size: var(--dara-font-14);
  .dara-qr-head {
    flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px;
    min-height: 41px; padding-bottom: 8px; border-bottom: 1px solid var(--dara-border);
  }
  /* The inputs of this ranking on the title's line; they wrap beside the title, not under it. */
  .dara-qr-title { flex: 1 1 320px; min-width: 0; display: flex; align-items: baseline; gap: 4px 16px; }
  .dara-qr-title h1 { flex: none; margin: 0; font-size: var(--dara-font-20); font-weight: 600; line-height: 28px; }
  /* Focused on open so screen readers start here; it is not a control, so no focus ring. */
  .dara-qr-title h1:focus, .dara-qr-title h1:focus-visible { outline: none !important; }
  .dara-qr-context {
    flex: 1 1 auto; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 0 23px;
    margin: 0; color: var(--dara-text); font-size: var(--dara-font-12); line-height: 18px; overflow-wrap: anywhere;
    clip-path: inset(0); /* the dot of an item that starts a wrapped line falls outside: no line starts with one */
  }
  .dara-qr-context > span + span { position: relative; }
  .dara-qr-context > span + span::before { content: ''; position: absolute; top: 50%; transform: translateY(-50%); right: calc(100% + 10px); width: 1px; height: 11px; background: var(--dara-border); }
  .dara-qr-context .dara-qr-file { font-weight: 600; }
  .dara-qr-context-label { color: var(--dara-text-secondary); }
  .dara-qr-head + * { margin-top: 8px; }
  > .ant-alert { flex: none; margin-bottom: 8px; }
  .dara-qr-mismatch { max-width: none; }
  .dara-qr-mismatch .ant-alert-message { font-weight: 600; }
  .dara-qr-panel {
    background: var(--dara-surface); border: 1px solid var(--dara-border); border-radius: var(--dara-radius);
  }
  .dara-qr-plot { flex: none; padding: 6px 12px 4px; margin-bottom: 10px; }
  .dara-qr-plot-head {
    display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px 10px;
    min-height: 24px; font-size: var(--dara-font-12); color: var(--dara-text-secondary);
  }
  .dara-qr-plot-head b { color: var(--dara-text); font-weight: 600; }
  .dara-qr-plot-hint { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* Inline key for the pattern and background curves (lanes label the phases). */
  .dara-qr-plot-key { flex: none; display: inline-flex; align-items: center; gap: 10px; white-space: nowrap; }
  .dara-qr-plot-key-item { display: inline-flex; align-items: center; gap: 4px; }
  .dara-qr-plot-key-line { display: inline-block; width: 10px; height: 0; border-top: 1.5px solid var(--dara-text); }
  .dara-qr-plot-key-line.is-bg { border-top-width: 2px; border-top-color: var(--dara-shell-mark); }
  /* The figure: its height comes from laneGeometry (45 % of tall windows, 33 % below 900 px, keeping 200/180 px + lanes). */
  .dara-qr-figure { position: relative; }
  /* Live cursor readout: frosted pill in the figure's bottom-right corner while hovering. */
  .dara-qr-figure .dara-qr-readout {
    display: none;
    position: absolute;
    right: 16px;
    bottom: 8px;
    z-index: 3;
    pointer-events: none;
    align-items: center;
    gap: 12px;
    padding: 2px 8px;
    background: rgba(255, 255, 255, 0.88);
    backdrop-filter: blur(4px);
    border: 1px solid var(--dara-border);
    border-radius: var(--dara-radius);
  }
  .dara-qr-figure .dara-qr-readout.dara-readout-live { display: inline-flex; }
  .dara-qr-figure:focus-visible { outline: none !important; }
  /* Drawn above Plotly's white paper SVG so keyboard focus on the figure is always visible. */
  .dara-qr-figure:focus-visible::after {
    content: ''; position: absolute; inset: 0;
    outline: 2px solid var(--dara-accent); outline-offset: -2px; pointer-events: none; z-index: 2;
  }
  /* The progress panel of a ranking stands where the figure will be. */
  .dara-qr-plot-area { height: max(300px, calc(45vh + 48px)); }
  /* The previewed phase: a dotted stick in the colour it takes when added. */
  .dara-qr-preview-mark { display: inline-block; width: 0; height: 12px; margin: 0 6px -2px 2px; border-left: 2px dotted; }
  .dara-qr-wait { display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; gap: 12px; padding: 0 24px; }
  .dara-qr-wait .ant-progress { width: min(480px, 100%); }
  /* It holds the focus while a re-rank replaces the controls; it is not a control, so no focus ring. */
  .dara-qr-wait:focus, .dara-qr-wait:focus-visible { outline: none !important; }
  .dara-qr-body {
    flex: 1 1 auto; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) minmax(300px, 360px);
    grid-template-rows: minmax(0, 1fr); gap: 16px;
  }
  .dara-qr-main { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  /* Beside the table, as high as its content up to the workspace, scrolling itself so an open peak lookup is never cut off. */
  .dara-qr-body > aside { align-self: start; max-height: 100%; overflow: auto; }
  .dara-nowrap { white-space: nowrap; }
  /* On a narrow window the key hint and the count take a short second line (the count stays at its end). */
  .dara-qr-toolbar { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; margin-bottom: 8px; }
  .dara-qr-toolbar label { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; }
  .dara-qr-pool { margin-left: auto; color: var(--dara-text-secondary); font-size: var(--dara-font-12); }
  /* Dense above the table in its pane: at 1366 x 768 a note still leaves a row in sight. */
  .dara-caution-list { width: 100%; max-width: none; margin: 0 0 4px; padding: 3px 10px; font-size: var(--dara-font-13); }
  .dara-caution-list ul { margin: 0; }
  .dara-caution-list li { padding: 1px 0; }
  .dara-caution-list .anticon { color: var(--dara-review); }
  /* The candidate table scrolls under its head in its own pane (with the notes above it): the plot, the
     selected phases and the actions stay in view. A row reached with the arrow keys stops below the head. */
  .dara-qr-pane { flex: 1 1 0; min-height: 160px; overflow: auto; scroll-padding-top: 36px; }
  .dara-qr-pane .ant-table-thead > tr > th { position: sticky; top: 0; z-index: 3; }
  .dara-qr-table { border: 1px solid var(--dara-border); border-radius: var(--dara-radius-md); background: var(--dara-surface); overflow: hidden; }
  .dara-qr-table .ant-table-tbody > tr > td { padding-top: 5px; padding-bottom: 5px; }
  .dara-qr-table .ant-table-tbody > tr.ant-table-row { cursor: pointer; }
  /* The checkbox and the phase colour beside the rank mark a selected row; the tint is kept for the previewed (focused) row. */
  .dara-qr-table .ant-table-tbody > tr.ant-table-row-selected:not(.dara-row-shown) > td { background: var(--dara-surface); }
  .dara-qr-table .ant-table-tbody > tr.ant-table-row-selected:not(.dara-row-shown):hover > td { background: var(--dara-surface-sunken); }
  .dara-qr-flags { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 3px 4px; min-width: 150px; max-width: 240px; }
  .dara-qr-flags .ant-tag.dara-qr-flag { margin: 0; }
  .dara-qr-rank { display: inline-flex; align-items: center; justify-content: flex-end; gap: 8px; }
  .dara-qr-unranked { margin-top: 16px; }
  .dara-qr-unranked h2 { margin: 0 0 4px; font-size: var(--dara-font-14); font-weight: 600; }
  .dara-qr-selected { padding: 12px 12px 14px; }
  .dara-qr-selected h2 { display: flex; justify-content: space-between; align-items: baseline; margin: 0 0 6px; font-size: var(--dara-font-14); font-weight: 600; }
  .dara-qr-selected h2 span { font-weight: 400; color: var(--dara-text-secondary); font-size: var(--dara-font-12); font-variant-numeric: tabular-nums; }
  /* The keyboard lands here after "Reset to suggestion" (the button hides once the suggestion is in use); not a control, so no ring. */
  .dara-qr-selected h2:focus, .dara-qr-selected h2:focus-visible { outline: none !important; }
  .dara-qr-selected ul { margin: 0; padding: 0; list-style: none; }
  .dara-qr-selected li {
    display: grid; grid-template-columns: 12px minmax(0, 1fr) 36px 60px 24px; align-items: center; gap: 0 8px;
    padding: 5px 0; border-top: 1px solid var(--dara-border);
  }
  /* A two-line head ("Intensity explained") keeps the one-line heads on its last line. */
  .dara-qr-selected li.dara-qr-list-head { align-items: end; padding: 0 0 3px; border-top: 0; font-size: var(--dara-font-12); color: var(--dara-text-secondary); }
  .dara-qr-selected li.dara-qr-list-head > .dara-num { white-space: normal; }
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
  /* Beside the Peaks column a long formula puts its space group on the next line instead of clipping its number. */
  .dara-qr-selected .dara-qr-phase > div:first-child { white-space: normal; }
  .dara-qr-selected .dara-qr-phase > div:first-child > .meta { white-space: nowrap; }
  /* What sets a selected phase apart ("weak: 2 % of intensity"): read before saving, it does not block it. */
  .dara-qr-phase > div.dara-qr-marks { color: var(--dara-review); }
  .dara-qr-empty { margin: 0; color: var(--dara-text-secondary); }
  .dara-qr-suggest { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--dara-border-strong); }
  .dara-qr-suggest p { margin: 0 0 8px; }
  .dara-qr-suggest p:last-child { margin-bottom: 0; }
  .dara-qr-limit { margin: 8px 0 0; color: var(--dara-review); }
  /* A selected phase the new ranking could not bring back, named once. */
  .dara-qr-lost { margin: 0 0 8px; font-size: var(--dara-font-13); color: var(--dara-review); }
  .dara-qr-dup-alt { margin: 8px 0 0; font-size: var(--dara-font-13); color: var(--dara-review); }
  .dara-qr-weak { margin: 8px 0 0; font-size: var(--dara-font-13); color: var(--dara-review); }
  .dara-qr-weak .ant-btn {
    padding: 0 7px; height: 22px; line-height: 20px; vertical-align: baseline;
    border: 1px solid var(--dara-info-border); border-radius: var(--dara-radius);
    background: var(--dara-info-bg); color: var(--dara-accent); font-size: var(--dara-font-12);
  }
  .dara-qr-weak .ant-btn:not([disabled]):hover, .dara-qr-weak .ant-btn:not([disabled]):focus {
    background: var(--dara-accent); color: var(--dara-surface); border-color: var(--dara-accent);
  }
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
  .dara-qr-selected .dara-qr-peak-panel li { grid-template-columns: minmax(0, 1fr) 36px 40px 54px 24px; gap: 0 6px; }
  .dara-qr-selected .dara-qr-next li { grid-template-columns: minmax(0, 1fr) 40px 54px 24px; }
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
  .dara-qr-plot-tools { flex: none; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
  .dara-qr-tool-sep { display: inline-block; width: 1px; height: 14px; background: var(--dara-border-strong); margin: 0 2px; }
  .dara-qr-plot-tools .ant-radio-group { white-space: nowrap; }
  .dara-qr-plot-tools label { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; white-space: nowrap; }
  .dara-qr-shift-bar {
    display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px;
    margin-top: 2px; padding-top: 4px; border-top: 1px solid var(--dara-border);
    font-size: var(--dara-font-12); color: var(--dara-text-secondary);
  }
  .dara-qr-shift-phase { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
  .dara-qr-shift-phase b { color: var(--dara-text); font-weight: 600; }
  .dara-qr-shift-slider { flex: 1 1 160px; max-width: 240px; margin: 0 4px; }
  .dara-qr-shift-input { flex: none; width: 112px; }
  .dara-qr-shift-input .ant-input-number { width: 100%; min-width: 0; }
  .dara-qr-shift-input .ant-input-number-group-addon { padding: 0 6px; }
  .dara-qr-shift-input .ant-input-number-input { text-align: right; font-variant-numeric: tabular-nums; padding: 0 6px; }
  .dara-qr-range-form { display: flex; flex-direction: column; gap: 10px; width: 320px; }
  .dara-qr-range-section { display: flex; flex-direction: column; gap: 4px; }
  .dara-qr-range-label { font-size: var(--dara-font-12); color: var(--dara-text-secondary); font-weight: 500; }
  .dara-qr-range-row { display: flex; flex-direction: column; gap: 2px; }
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
  /* The option the arrow keys reached in the search box (Enter adds it). */
  .dara-qr-search-drop li.dara-qr-add-row.is-active { background: var(--dara-accent-bg); }
  .dara-qr-search-drop li.dara-qr-add-row.is-blocked { cursor: default; }
  .dara-qr-search-drop li.dara-qr-add-row.is-blocked:hover { background: none; }
  .dara-qr-search-msg { margin: 0; padding: 6px 4px; font-size: var(--dara-font-12); color: var(--dara-text-secondary); }
  .dara-qr-selected-shift { font-size: var(--dara-font-12); color: var(--dara-accent); margin-left: 4px; font-variant-numeric: tabular-nums; }
  .dara-qr-custom-peak { margin-top: 12px; }
  .dara-qr-custom-peak .dara-qr-peak-panel { border-top: 1px solid var(--dara-border); border-radius: var(--dara-radius); }
  .dara-qr-body.single { grid-template-columns: minmax(0, 1fr); }
  /* Match laneGeometry's 33 % floor below 900 px so the progress panel keeps the figure's height. */
  @media (max-height: 899px) {
    .dara-qr-plot-area { height: max(290px, calc(33vh + 48px)); }
  }
  /* Short viewports (e.g. 1366x768, 1280x720): tighten chrome and rows so >= 4 one-line rows fit with no page scroll. */
  @media (max-height: 849px) {
    .dara-qr-head { min-height: 38px; padding-bottom: 6px; }
    .dara-qr-head + * { margin-top: 6px; }
    .dara-qr-plot { padding: 4px 12px 2px; margin-bottom: 8px; }
    .dara-qr-toolbar { gap: 2px 16px; margin-bottom: 4px; }
    .dara-caution-list { margin-bottom: 2px; padding: 2px 10px; }
    .dara-qr-pane .ant-table-thead > tr > th { padding-top: 6px; padding-bottom: 6px; }
    .dara-qr-table .ant-table-tbody > tr > td { padding-top: 4px; padding-bottom: 4px; }
  }
  /* Short viewports: allow page scroll when height <= 760px so table pane keeps min-height 160px. */
  @media (max-height: 760px) {
    height: auto;
    .dara-qr-body { grid-template-rows: auto; }
    .dara-qr-body > aside { max-height: none; }
    .dara-qr-pane { flex: none; max-height: 60vh; }
  }
  /* One column: the page scrolls again, the table pane keeps a height of its own. */
  @media (max-width: 1079px) {
    height: auto;
    .dara-qr-body { grid-template-columns: minmax(0, 1fr); grid-template-rows: none; }
    .dara-qr-body > aside { max-height: none; }
    .dara-qr-pane { flex: none; max-height: 60vh; }
  }
`;

/**
 * The quick ranking workspace that replaces the submission form while it is open: the measured
 * pattern with reference sticks of the selected and the focused candidate, the candidate table and
 * the selected phases. `onRefine` submits a Known-phase refinement of the selected structures.
 */
export default function QuickRankingWorkspace({
  quick, context, wavelength, onRefine, onIdentify, alert, mismatch: inspected, onUseRecorded,
  elements = [], mustElements = [], formulas = [], onUpdateChemistry = null, onApplyRequired = null,
  range = null, onUpdateRange = null, onAddLibraryCifs = null,
}) {
  const { state, selected, setSelected, focused, setFocused, colors, residual } = quick;
  const heading = useRef(null);
  const tableContainerRef = useRef(null);
  const searchBoxRef = useRef(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const section = useRef(null);
  const waitPanel = useRef(null);
  const focusKey = useRef(null); // `data-focus-key` of the control that had the focus last (Run again, Elements, Background…)
  // A re-rank replaces the controls: the focus waits on the progress panel, then goes back to the control
  // that started it, else to the table (its tab-stop row) or the title; never to <body>.
  useEffect(() => {
    if (document.activeElement && document.activeElement !== document.body) return;
    if (state.status === 'pending') { waitPanel.current?.focus(); return; }
    const root = section.current;
    const target = (focusKey.current && root?.querySelector(`[data-focus-key="${focusKey.current}"]`))
      || root?.querySelector('.dara-qr-table tr[tabindex="0"]') || heading.current;
    target?.focus();
  }, [state.status, state.failure]);
  const [showResidual, setShowResidual] = useState(false);
  // A new ranking or an empty selection starts from the pattern view again.
  useEffect(() => { setShowResidual(false); }, [state.data?.job_id, selected.length === 0]);
  const [showBackground, setShowBackground] = useState(true); // the measured pattern with its background
  const [stripKa2, setStripKa2] = useState(false); // display-only Rachinger Kα2 stripping
  const [chosenScale, setScale] = useState('linear'); // intensity scale of the pattern and the lanes (display only)
  const windowHeight = useWindowHeight();
  const readout = useRef(null); // the cursor readout, written to the DOM so moving the pointer never re-renders the plot
  const [backgroundOpen, setBackgroundOpen] = useState(false);
  const [backgroundPreview, setBackgroundPreview] = useState(null); // live curve while the Background popover is open
  const viewBeforeBg = useRef(null); // restored when Background > Cancel hides the preview curve
  // The plot view: `range` the 2θ window (null: whole pattern), `y` null (autorange), 'fit' (follows the
  // window: a click on an unexplained-peak marker zooms there) or a zoom box's [lo, hi] (zoomAfterRelayout).
  const [zoom, setZoom] = useState({ range: null, y: null, revision: 0 });
  const pendingClick = useRef(null); // a marker click waiting out the double-click delay
  const doubleClickAt = useRef(0); // Plotly emits the second click of a double-click after it: that one is no peak click
  useEffect(() => () => clearTimeout(pendingClick.current), []);
  const [points, setPoints] = useState(null); // {anchors, selected} while the base points are edited
  const [pointsPreview, setPointsPreview] = useState(null); // {key, view} | {key, error}: the server's curve through them
  const [peak, setPeak] = useState(null); // the unexplained or clicked peak whose candidates are shown ({x, d, height, key})
  const [peakLookup, setPeakLookup] = useState(null); // {key, data} | {key, error} of `peak`
  const [peakPreview, setPeakPreview] = useState(null); // a peak candidate or search row previewed on the plot
  const [lastAdd, setLastAdd] = useState(null); // {key, formula, peak, selection} of the phase added last from the side panel
  const [activeSource, setActiveSource] = useState(null); // the previewed row: the table's tab stop, moved with the arrow keys
  const [manualShifts, setManualShifts] = useState({}); // {[source]: deltaPct (-5..+5)} display-only Bragg shift
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState(null); // {loading, items, error, query, notDownloaded}
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchActive, setSearchActive] = useState(-1); // the search option the arrow keys reached (Enter adds it)
  const [elementsOpen, setElementsOpen] = useState(false);
  const [rangeOpen, setRangeOpen] = useState(false);
  const [uploadingCif, setUploadingCif] = useState(false);
  const elementsButton = useRef(null);
  const rangeButton = useRef(null);
  const backgroundButton = useRef(null);
  const shiftBar = useRef(null);
  const selectedHeading = useRef(null);
  const laneDown = useRef(null);
  // Cancel and Escape: the element filter closes and the keyboard is back on its button.
  const closeElements = () => { setElementsOpen(false); elementsButton.current?.focus(); };
  const closeRange = restoreFocus => {
    setRangeOpen(false);
    if (restoreFocus === true) rangeButton.current?.focus();
  };
  const [draftChem, setDraftChem] = useState({ allowed: elements, required: mustElements });
  // Why Apply & re-rank cannot run: no element, or an expected formula needs one that is off ("CuO needs Cu").
  const elementsBlocked = !draftChem.allowed.length ? 'Select at least one element' : formulaNeeds(formulas, draftChem.allowed);
  const conflicts = conflictingFormulas(formulas, draftChem.allowed);
  const remainingFormulas = conflicts.length ? formulas.filter(item => !conflicts.includes(item)) : formulas;
  const dropLabel = conflicts.length <= 2 ? `Drop ${conflicts.join(', ')} & re-rank` : `Drop ${conflicts.length} formulas & re-rank`;

  const handleCifUpload = async files => {
    if (!files?.length || !onAddLibraryCifs) return;
    setUploadingCif(true);
    try {
      const result = await uploadLibraryCifs(files);
      if (result.errors.length) {
        message.error(result.errors.map(item => `${item.filename}: ${item.message}`).join('; '));
      }
      if (result.ids.length) {
        await onAddLibraryCifs(result.ids);
      }
    } finally {
      setUploadingCif(false);
    }
  };

  const data = state.status === 'done' ? state.data : null;
  const rows = rankingRows(data);
  const rowByKey = Object.fromEntries(rows.map(row => [row.key, row]));
  const chosen = selected.map(key => rowByKey[key]).filter(Boolean);
  const focusedRow = rowByKey[activeSource ?? focused];
  // The table is one tab stop: the previewed row, else the first one.
  const tabStop = focusedRow ? focusedRow.key : rows[0]?.key;
  const over = selected.length > MAX_REFINE;
  const atLimit = selected.length >= MAX_REFINE;
  // "Reset to suggestion": the selection the ranking opened with (a weak pick is offered on its own line).
  const suggestion = data ? defaultSelection(data) : [];
  const usingSuggestion = suggestion.length === selected.length && suggestion.every(key => selected.includes(key));
  const weakLeft = data ? weakNotSelected(data, selected) : [];
  // Candidates peak matching cannot tell apart from a selected phase: grouped under it, not ranked.
  const groups = alternativeGroups(rows, selected);
  const altOf = alternativeOf(rows, selected);
  const selectedAltPairs = selectedAlternativePairs(rows, selected);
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

  // Direct phase search against the finished search-match job (formula / COD / MP), 250 ms after the last key.
  useEffect(() => {
    const q = searchQuery.trim();
    setSearchActive(-1);
    if (!q || !data?.job_id) {
      setSearchResults(null);
      setSearchOpen(false);
      return undefined;
    }
    const controller = new AbortController();
    setSearchOpen(true);
    setSearchResults(previous => ({ ...previous, loading: true, items: previous?.items || [], error: null }));
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(
          `${URL}/quick-ranking/${encodeURIComponent(data.job_id)}/search?q=${encodeURIComponent(q)}&limit=25`,
          { signal: controller.signal },
        );
        const body = await response.json().catch(() => ({}));
        if (controller.signal.aborted) return;
        if (!response.ok) {
          setSearchResults({ loading: false, items: [], error: statusFailureText(response.status, body.detail, 'The phase search') });
          return;
        }
        const raw = body.results || body.candidates || body.matches || (Array.isArray(body) ? body : []);
        setSearchResults({ loading: false, items: rankingRows({ ranking: raw }), error: null, query: q, notDownloaded: body.not_downloaded || 0 });
      } catch (error) {
        if (error.name !== 'AbortError') setSearchResults({ loading: false, items: [], error: NO_ANSWER });
      }
    }, 250);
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
    setZoom(previous => (Array.isArray(previous.y) ? { ...previous, y: null } : previous));
  };
  // Esc (`restoreFocus`) puts the keyboard back on the Background button.
  const closeBackground = React.useCallback(restoreFocus => {
    setBackgroundOpen(false);
    setBackgroundPreview(null);
    if (restoreFocus === true) backgroundButton.current?.focus();
  }, []);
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

  // A row's selection from the keyboard: at the limit only a selected row can be toggled (off).
  const toggleRow = row => {
    if (!selected.includes(row.key) && atLimit) { message.warning(`${MAX_REFINE} phases at most`); return; }
    setSelected(toggleKey(selected, row.key));
  };
  // The focused row's keys (roving tab stop): the arrows, Home and End move the focus, and the preview with
  // it (onFocus); Space and Enter toggle the row. Keys of the row's link stay the link's; a clicked checkbox
  // keeps its own Space but passes the moves on.
  const onRowKey = (event, row) => {
    const action = rowKeyAction(event.key);
    const own = event.target === event.currentTarget || (action !== 'toggle' && event.target.type === 'checkbox');
    if (!action || !own || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    if (action === 'toggle') { toggleRow(row); return; }
    const list = Array.from(tableContainerRef.current?.querySelectorAll('tbody tr[data-row-key]') || []);
    const at = list.indexOf(event.currentTarget);
    ({ next: list[at + 1], previous: list[at - 1], first: list[0], last: list[list.length - 1] })[action]?.focus();
  };
  // A phase search hit joins the selection: the box empties and the added row is previewed.
  const addFound = item => {
    quick.addPhase(item);
    setPeakPreview(null);
    setActiveSource(item.source);
    setFocused(item.source);
    setSearchOpen(false);
    setSearchQuery('');
  };

  const unranked = unrankedRows(data);
  const unrankedColumns = [
    { title: 'Formula', dataIndex: 'formula', render: formula => <ChemicalFormula formula={formula} /> },
    { title: 'Space group', dataIndex: 'spacegroup', render: (_, row) => <span style={{ whiteSpace: 'nowrap' }}><SpaceGroup row={row} /></span> },
    { title: 'Source', dataIndex: 'source', render: (source, row) => <SourceLink source={source} label={row.source_label} /> },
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
      // the other records of the same structure in the id's tooltip; the link is in the Tab order of the tab-stop row only
      render: (source, row) => {
        const link = <SourceLink source={source} label={row.source_label} tabIndex={row.key === tabStop ? 0 : -1} />;
        const others = othersText(row);
        return <span style={{ whiteSpace: 'nowrap' }}>{others ? <Tooltip title={others}><span>{link}</span></Tooltip> : link}</span>;
      },
    },
    // Sortable heads keep a plain-text title (their accessible name); the help is the sorter's tooltip.
    // The matched peaks lead: the share beside them is not an amount.
    {
      title: 'Peaks', showSorterTooltip: { title: HELP.peaks },
      dataIndex: 'peaksText', width: 84, className: 'dara-num', sorter: SORTERS.peaks, sortDirections: ['descend', 'ascend'],
    },
    {
      title: 'Intensity explained', showSorterTooltip: { title: HELP.explains },
      dataIndex: 'scoreText', width: 104, className: 'dara-num', sorter: SORTERS.score, sortDirections: ['descend', 'ascend'],
    },
    {
      title: 'Cell shift', showSorterTooltip: { title: HELP.lattice },
      dataIndex: 'latticeText', width: 92, className: 'dara-num', sorter: SORTERS.lattice,
      render: (text, row) => (row.shiftText ? <Tooltip title={`Fitted 2θ shift ${row.shiftText}`}><span>{text}</span></Tooltip> : text),
    },
    {
      title: <Tooltip title={HELP.flags}>Flags</Tooltip>, dataIndex: 'tags',
      render: tags => <span className="dara-qr-flags">{tags.map(tag => {
        const node = <Tag key={`${tag.label}|${tag.variantOf || ''}`} className={`dara-qr-flag is-${tag.color}`}>{tag.label}</Tag>;
        const tip = tag.variantOf ? <>Variant of <ChemicalFormula formula={tag.variantOf} /></> : tag.title;
        return tip ? <Tooltip key={`${tag.label}|${tag.variantOf || ''}`} title={tip}>{node}</Tooltip> : node;
      })}</span>,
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
    if (!peak || !jobId || peak.outside) { setPeakLookup(null); return undefined; }
    let current = true;
    setPeakLookup(null);
    (async () => {
      let response;
      try {
        response = await fetch(`${URL}/quick-ranking/${jobId}/peak-candidates`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ two_theta: peak.x, selected }),
        });
      } catch (error) {
        if (current) setPeakLookup({ key: peak.key, error: NO_ANSWER });
        return;
      }
      const body = await response.json().catch(() => ({}));
      if (current) {
        setPeakLookup(response.ok ? { key: peak.key, data: body }
          : { key: peak.key, error: statusFailureText(response.status, body.detail, 'The peak lookup') });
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
  // The base points are dragged in counts: the editor draws on the linear scale.
  const scale = pointsEdit ? 'linear' : chosenScale;
  // The unexplained peaks are marked in every view but the base-point editor (a click there adds a point).
  const markers = !pointTraces && left?.unexplained_peaks?.length ? unexplainedMarkers(left.unexplained_peaks, curve, peak?.x, scale) : null;
  // The residual view shows what is left: the selected phases' sticks would cover it; the preview stays.
  // A peak candidate under the mouse previews its sticks (fitted to what is left) in place of the table's preview.
  const activeKey = activeSource ?? focused;
  const previewKey = peakPreview?.key ?? activeKey;
  const sticks = data ? overlayTraces(withPreviewRow(shownData, peakPreview), showResidual && left && !withBackground ? [] : selected, colors,
    previewKey, { base: withBackground ? stickBase : null, shifts: shiftFractions }) : [];
  // One lane per selected phase under the pattern, and one for a previewed phase that is not selected.
  const lanes = data?.ranking?.length ? stickLanes(withPreviewRow(data, peakPreview), {
    selected, colors, focused: previewKey, shifts: shiftFractions, scale }) : null;
  const geometry = laneGeometry(lanes?.slots || 0, windowHeight);
  // Drawn in this order: background curve and points, sticks, then the measured line over them (the
  // pattern stays readable where sticks crowd), the unexplained-peak markers on top. A press on the
  // pattern never edits the background: base points are edited only after Background > Manual points.
  const isMeasured = trace => String(trace.name || '').startsWith('Measured');
  const ka2Active = applyKa2 && !(showResidual && left && !withBackground);
  const lines = [...(withBackground || []), ...sticks].map(trace => (ka2Active && isMeasured(trace)
    ? { ...trace, name: `${trace.name} (Kα2 stripped)` } : trace));
  const traces = !data ? [] : [
    ...lines.filter(trace => !isMeasured(trace)),
    ...lines.filter(isMeasured)].map(trace => scaledTrace(trace, scale)).concat(markers ? [markers] : [], lanes?.traces || []);
  const wholeTop = Math.max(0, ...(curve?.net || []).filter(Number.isFinite));
  // On Log in Measured view, start just below the lowest measured/background count in view instead of at 1 count.
  const measuredFloor = scale === 'log' && withBackground
    ? range => logLowerBound([curve, stickBase], range)
    : () => 0;
  // 'fit' zoom: the shown curve's range in the window (counts), with the unexplained-peak markers above the data in view.
  const fitY = range => {
    const y = windowRange(curve, range, 0.12 * wholeTop);
    const mark = Math.max(0, ...(markers?.y || []).filter((_, i) => markers.x[i] >= range[0] && markers.x[i] <= range[1])
      .map(value => (scale === 'sqrt' ? value * value : value)));
    if (!y) return null;
    const lo = measuredFloor(range);
    const hi = mark ? Math.max(y[1], mark * (scale === 'log' ? 1.5 : 1.06)) : y[1];
    return [lo, Math.max(hi, lo * 1.5)];
  };
  // The residual view is scaled by what is left: a previewed candidate's sticks (fitted to the whole
  // pattern) would otherwise flatten it.
  const residualY = showResidual && left && !withBackground && bounds ? fitY(bounds) : null;
  // A zoom box's range is in the axis's own units; Log always gets a range (its autorange would reach down
  // to the smallest positive count).
  const boxY = Array.isArray(zoom.y) ? zoom.y : null;
  const countsY = zoom.y === 'fit' ? (zoom.range ? fitY(zoom.range) : null) : boxY ? null : residualY;
  const shownY = boxY || axisRange(countsY || (scale === 'log' && wholeTop > 0
    ? [measuredFloor(zoom.range), (markers ? 3 : 1.5) * wholeTop] : null), scale);
  // Log: one per decade on wide spans (Net/Residual), 1/2/5 on 0.7–2.2 decades (Measured), auto sub-decade below 0.7.
  const intensityTicks = scale === 'sqrt' ? { tickmode: 'array', ...sqrtTicks(shownY ? shownY[1] : scaledY(1.05 * wholeTop, scale)) }
    : { tickformat: INTENSITY_TICKFORMAT, ...(scale === 'log' ? logAxisTicks(shownY) : {}) };
  const yTitle = withBackground ? 'Intensity (counts)' : showResidual && left ? 'Residual (counts)' : 'Net intensity (counts)';
  // The Kα1 (or the given) wavelength: d of a clicked peak and of the cursor.
  const lambda = kalphaPair(wavelength)?.[0] ?? (Number.isFinite(Number(wavelength)) && Number(wavelength) > 0 ? Number(wavelength) : null);
  // Activate a ranked phase row (focuses it, highlights its sticks & lane, and switches Try cell shift to it).
  const activatePhase = key => {
    const row = rowByKey[key];
    if (!row) return;
    clearTimeout(pendingClick.current);
    setPeakPreview(null);
    setActiveSource(row.source);
    setFocused(row.key);
  };
  const laneKeyFromMouse = (container, clientX, clientY) => {
    if (!lanes?.slots || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
    const gd = container?.querySelector?.('.js-plotly-plot');
    const full = gd?._fullLayout;
    const y2 = full?.yaxis2;
    const x = full?.xaxis;
    if (!y2 || !x) return null;
    const box = gd.getBoundingClientRect();
    const px = clientX - box.left;
    const py = clientY - box.top;
    if (py < y2._offset || py > y2._offset + y2._length || px < 0 || px > x._offset + x._length) return null;
    const laneRows = peakPreview && !rows.some(row => row.key === peakPreview.key) ? [...rows, peakPreview] : rows;
    return laneKeyAtY(y2.p2l(py - y2._offset), { selected, focused: previewKey, rows: laneRows });
  };
  const setLaneCursor = (container, pointer) => {
    if (!container) return;
    container.style.cursor = pointer ? 'pointer' : '';
    container.querySelectorAll('.draglayer .xy2 .nsewdrag, .draglayer .x2y2 .nsewdrag').forEach(el => {
      el.style.cursor = pointer ? 'pointer' : '';
    });
  };
  // The cursor readout: the 2θ under the pointer in either panel, its d and the shown curve's intensity
  // there, written to the DOM; the plot hint (or the previewed phase) is back when the pointer leaves.
  const hideReadout = event => {
    readout.current?.classList.remove('dara-readout-live');
    setLaneCursor(event?.currentTarget, false);
  };
  const showReadout = event => {
    const hoverLane = !pointsEdit ? laneKeyFromMouse(event.currentTarget, event.clientX, event.clientY) : null;
    setLaneCursor(event.currentTarget, Boolean(hoverLane));
    const element = readout.current;
    const gd = event.currentTarget.querySelector('.js-plotly-plot');
    const full = gd?._fullLayout;
    if (!element || !full?.xaxis || !curve) return;
    const box = gd.getBoundingClientRect();
    const px = event.clientX - box.left - full.xaxis._offset;
    const py = event.clientY - box.top;
    const inPanel = ['yaxis', 'yaxis2'].some(name => full[name] && py >= full[name]._offset && py <= full[name]._offset + full[name]._length);
    if (px < 0 || px > full.xaxis._length || !inPanel) { readout.current?.classList.remove('dara-readout-live'); return; }
    const text = readoutText(full.xaxis.p2l(px), curve, lambda);
    Object.entries(text).forEach(([key, value]) => { const cell = element.querySelector(`[data-k="${key}"]`); if (cell) cell.textContent = value; });
    element.classList.add('dara-readout-live');
  };
  // Click on a stick lane or its left phase name activates that phase for Try cell shift;
  // click on an unexplained-peak marker zooms there and lists its candidates; clicking ANY 2θ point on
  // Observed/Measured/Net/Residual snaps to the nearest local peak maximum, activates its owning phase (if any), and runs peak lookup.
  const onPlotClick = event => {
    if (pointsEdit || !jobId || Date.now() - doubleClickAt.current < 100) return;
    const container = section.current?.querySelector('.dara-qr-figure');
    const laneKey = event?.event ? laneKeyFromMouse(container, event.event.clientX, event.event.clientY) : null;
    if (laneKey || event?.points?.[0]?.data?.meta === 'lane') {
      if (laneKey) activatePhase(laneKey);
      return;
    }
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
    const sinTheta = Math.sin((snappedX * Math.PI) / 360);
    const d = lambda && sinTheta > 1e-6 ? lambda / (2 * sinTheta) : null;
    // a peak the ranking left out (outside its 2θ range, in an excluded interval) is said to be, not looked up
    const customPeak = { x: snappedX, d, height: curveAt(curve, snappedX), key: snappedX.toFixed(3), custom: true,
      outside: outsideAnalysed(snappedX, state.range) };
    const ownerKey = peakOwnerKey(chosen, snappedX, shiftFractions, 0.25);
    clearTimeout(pendingClick.current);
    pendingClick.current = setTimeout(() => {
      setPeakPreview(null);
      if (ownerKey && rowByKey[ownerKey]) {
        setActiveSource(rowByKey[ownerKey].source);
        setFocused(ownerKey);
      }
      setPeak(customPeak);
    }, DOUBLE_CLICK_MS);
  };
  const onDoubleClick = () => {
    doubleClickAt.current = Date.now();
    clearTimeout(pendingClick.current);
    wholePattern();
  };
  // The plot view: the net pattern, the measured pattern with its background, or the residual.
  const plotView = withBackground ? 'measured' : showResidual && left ? 'residual' : 'net';
  const showView = view => {
    setShowBackground(view === 'measured');
    setShowResidual(view === 'residual');
    if (view !== 'measured') setBackgroundPreview(null);
    setZoom(previous => (Array.isArray(previous.y) ? { ...previous, y: null } : previous));
  };
  const previewRow = peakPreview || focusedRow;
  const previewColor = previewRow && selected.includes(previewRow.key) ? colors[previewRow.key] : nextColor(colors);
  const shiftTarget = previewRow || (chosen.length ? chosen[chosen.length - 1] : null);
  const currentShiftPct = shiftTarget ? (manualShifts[shiftTarget.source] || 0) : 0;
  // The chosen peak: a dashed line through the pattern and the lanes, in ink (no phase colour: those are sticks).
  const inspectedShapes = Number.isFinite(peak?.x) ? [
    ...peakFocusShapes(peak.x),
    {
      type: 'line', xref: 'x', yref: 'paper',
      x0: peak.x, x1: peak.x, y0: 0, y1: 1,
      line: { color: PLOT_LAYOUT.font.color, width: 1, dash: 'dash' },
    },
  ] : [];
  const peakInResidualList = Boolean(chosen.length && unexplainedRows(left).some(item => item.key === peak?.key));
  let body;
  if (state.status === 'pending') {
    const percentDone = progressPercent(state.progress);
    body = <div className="dara-qr-panel dara-qr-plot-area dara-qr-wait" role="status" ref={waitPanel} tabIndex={-1}>
      <span>{percentDone === null ? <Spin size="small" style={{ marginRight: 8 }} /> : null}{progressText(state.progress)}</span>
      {percentDone !== null ? <Progress percent={percentDone} size="small" /> : null}
      <Button onClick={quick.cancel}>Cancel</Button>
    </div>;
  } else if (state.status === 'error') {
    // Retry only where trying again can help (no answer, a server failure); an expired ranking gets the Run again its message names.
    const expired = state.error === EXPIRED;
    body = <div className="dara-failure" role="alert">
      <h2>Search-match failed</h2>
      <p>{state.error}</p>
      <Button type="primary" onClick={() => quick.close()}>{quick.backLabel}</Button>{' '}
      {state.retry || expired ? <Button onClick={() => quick.start()}>{expired ? 'Run again' : 'Retry'}</Button> : null}
    </div>;
  } else if (state.status === 'idle') {
    body = <div className="dara-empty">
      <h2>Search-match cancelled</h2>
      <Button type="primary" onClick={() => quick.start()}>Run search-match</Button>
    </div>;
  } else {
    // The wavelength mismatch leads the workspace; its message is not repeated among the notes.
    const shiftCaution = shiftLimitCaution(data);
    const caveats = [
      ...rankingNotes(data).filter(text => text !== data.wavelength_mismatch?.message),
      ...(shiftCaution ? [shiftCaution] : []),
    ];
    body = <div className={`dara-qr-body${rows.length || peak ? '' : ' single'}`}>
        <div className="dara-qr-main">
          <section className="dara-qr-panel dara-qr-plot" aria-label="Measured pattern and reference sticks">
            <div className={`dara-qr-plot-head${zoom.range || Array.isArray(zoom.y) ? ' is-zoomed' : ''}${previewRow ? ' is-preview' : ''}`}>
              <div className="dara-qr-plot-hint">
                {previewRow
                  ? <><i className="dara-qr-preview-mark" style={{ borderColor: previewColor }} aria-hidden="true" />{'Preview '}
                    <b><ChemicalFormula formula={previewRow.formula} /></b>{`, ${previewRow.sourceLabel}`}</>
                  : pointsEdit ? 'Drag points, click curve to add, Alt+click to delete' : null}
              </div>
              <span className="dara-qr-plot-key">
                <span className="dara-qr-plot-key-item">
                  <i className="dara-qr-plot-key-line" aria-hidden="true" />
                  {showResidual && left && !withBackground ? 'Residual' : 'Measured'}
                </span>
                {withBackground ? <span className="dara-qr-plot-key-item">
                  <i className="dara-qr-plot-key-line is-bg" aria-hidden="true" />Background
                </span> : null}
              </span>
              <span className="dara-qr-plot-tools">
                {zoom.range || Array.isArray(zoom.y) ? <Button size="small" icon={<ZoomOutOutlined aria-hidden="true" />} onClick={wholePattern}>Whole pattern</Button> : null}
                {pointsEdit ? <>
                  {(() => {
                    const issues = [pointsError, ...pointWarnings, ...(shownCurve?.error ? [shownCurve.error] : [])].filter(Boolean);
                    return issues.length ? <Tooltip title={issues.join('; ')}><CrispWarningIcon aria-label={issues.join(' ')}
                      style={{ color: pointsError ? 'var(--dara-fail)' : 'var(--dara-review)' }} /></Tooltip> : null;
                  })()}
                  <Tooltip title={pointsError || null}>
                    <Button size="small" type="primary" disabled={Boolean(pointsError)} data-focus-key="background"
                      onClick={() => rankWithPoints(points.anchors)}>Confirm and re-rank</Button>
                  </Tooltip>
                  {!automatic ? <Button size="small" onClick={backToAutomatic}>Auto</Button> : null}
                  <Button size="small" onClick={() => setPoints(null)}>Cancel</Button>
                </> : <>
                  {/* What the plot shows: the measured pattern with its background, the net pattern, or the residual. */}
                  <Radio.Group size="small" optionType="button" aria-label="Plot view" value={plotView}
                    onChange={event => showView(event.target.value)}
                    options={[
                      ...(backgroundTraces(data.background) ? [{ value: 'measured', label: <Tooltip title="Measured intensity and background">Measured</Tooltip> }] : []),
                      { value: 'net', label: <Tooltip title="Background-subtracted net intensity">Net</Tooltip> },
                      { value: 'residual', disabled: !left, label: <Tooltip title={left ? 'Residual intensity after selected phases' : 'Select phases first'}>Residual</Tooltip> }]} />
                  {/* As on the result page; the lanes follow it. A zoom box's intensity range goes with the old scale. */}
                  <Select size="small" aria-label="Intensity scale" value={chosenScale} options={INTENSITY_SCALES} style={{ width: 76 }}
                    onChange={value => { setScale(value); setZoom(previous => (Array.isArray(previous.y) ? { ...previous, y: null } : previous)); }} />
                  {ka2Offered ? <Tooltip title={plotView === 'residual' ? 'Display only (Measured / Net views)' : 'Rachinger Kα2 stripping (display only)'}>
                    <Checkbox checked={stripKa2} disabled={plotView === 'residual'} onChange={event => setStripKa2(event.target.checked)}>Strip Kα2</Checkbox>
                  </Tooltip> : null}
                  {onUpdateRange || data.background?.settings ? <span className="dara-qr-tool-sep" aria-hidden="true" /> : null}
                  {onUpdateRange ? <Popover trigger="click" placement="bottomRight" title="2θ range" open={rangeOpen}
                    getPopupContainer={trigger => trigger.parentElement}
                    onOpenChange={setRangeOpen}
                    content={<RangeForm key={data.job_id} initial={range || state.range} bounds={bounds} open={rangeOpen}
                      getView={() => zoom.range} onClose={closeRange}
                      onApply={nextRange => {
                        setRangeOpen(false);
                        onUpdateRange(nextRange);
                      }} />}>
                    <Button size="small" aria-haspopup="dialog" aria-expanded={rangeOpen} ref={rangeButton} data-focus-key="range">
                      {rangeButtonLabel(range || state.range)} <DownOutlined aria-hidden="true" /></Button>
                  </Popover> : null}
                  {/* One Background control: the method (automatic, granularity / bending, manual points), rank again. */}
                  {data.background?.settings ? <Popover trigger="click" placement="bottomRight" title="Background" open={backgroundOpen}
                    getPopupContainer={trigger => trigger.parentElement}
                    onOpenChange={value => {
                      if (value) viewBeforeBg.current = plotView;
                      setBackgroundOpen(value);
                      if (!value) {
                        setBackgroundPreview(null);
                        if (viewBeforeBg.current && viewBeforeBg.current !== plotView) showView(viewBeforeBg.current);
                      }
                    }}
                    content={<BackgroundForm key={data.job_id} initial={data.background.settings} jobId={data.job_id} onPreview={setBackgroundPreview}
                      open={backgroundOpen} onClose={closeBackground}
                      onShow={backgroundTraces(data.background) ? show => {
                        if (show) showView('measured');
                        else {
                          setBackgroundPreview(null);
                          if (viewBeforeBg.current && viewBeforeBg.current !== 'measured') showView(viewBeforeBg.current);
                        }
                      } : null}
                      onManual={backgroundTraces(data.background) ? () => { setBackgroundOpen(false); setBackgroundPreview(null); startPoints(); } : null}
                      onAccept={settings => {
                        setBackgroundOpen(false);
                        setBackgroundPreview(null);
                        setShowBackground(true);
                        quick.rankWithBackground(settings);
                      }} />}>
                    <Button size="small" aria-haspopup="dialog" aria-expanded={backgroundOpen} ref={backgroundButton} data-focus-key="background">
                      {backgroundLabel(data.background.settings)} <DownOutlined aria-hidden="true" /></Button>
                  </Popover> : null}
                </>}
              </span>
            </div>
            {/* Focusable and named; shares the task-page zoom/pan/reset keys while focused; peak lookup is also in the side panel. */}
            {data.profile ? <div className="dara-qr-figure" style={{ height: geometry.height }} tabIndex={0} role="group"
              aria-keyshortcuts="+ = - Shift+ArrowLeft Shift+ArrowRight R"
              aria-label={[`${yTitle} against 2θ`, chosen.length ? `stick lanes of ${chosen.map(row => row.formula).join(', ')}` : null,
                previewRow ? `preview ${previewRow.formula}` : null].filter(Boolean).join('; ')}
              onKeyDown={event => {
                const action = actionForKey(event, {});
                if (action?.type === 'reset') { event.preventDefault(); wholePattern(); return; }
                if (action?.type !== 'zoom' && action?.type !== 'pan') return;
                const next = action.type === 'zoom'
                  ? zoomRangeBy(zoom.range, action.factor, bounds)
                  : panRangeBy(zoom.range, action.fraction, bounds);
                if (!next) return;
                event.preventDefault();
                const whole = bounds && Math.abs(next[0] - bounds[0]) <= 1e-6 * (bounds[1] - bounds[0])
                  && Math.abs(next[1] - bounds[1]) <= 1e-6 * (bounds[1] - bounds[0]);
                if (whole) wholePattern();
                else setZoom(previous => ({ range: next, y: 'fit', revision: previous.revision }));
              }}
              onMouseDown={event => { laneDown.current = event.button === 0 && !event.shiftKey ? { x: event.clientX, y: event.clientY } : null; }}
              onClick={event => {
                const down = laneDown.current;
                laneDown.current = null;
                if (pointsEdit || !down || event.shiftKey || Math.abs(event.clientX - down.x) > 4 || Math.abs(event.clientY - down.y) > 4) return;
                const key = laneKeyFromMouse(event.currentTarget, event.clientX, event.clientY);
                if (key) activatePhase(key);
              }}
              onMouseMove={showReadout} onMouseLeave={hideReadout}>
              <Plot data={traces} useResizeHandler xBounds={bounds} onClick={onPlotClick} anchorEdit={pointsEdit}
                onDoubleClick={onDoubleClick} onRelayout={onRelayout} style={{ width: '100%', height: '100%' }}
                layout={{
                  ...PLOT_LAYOUT,
                  // no hover box ('none' traces still answer clicks; -1: a click anywhere in a panel is a click)
                  autosize: true, uirevision: `${state.key}-${zoom.revision}`, showlegend: false, hovermode: 'closest', hoverdistance: -1,
                  margin: FIGURE_MARGIN, paper_bgcolor: '#ffffff', plot_bgcolor: '#ffffff',
                  // what the ranking left out, shaded under the data and the lanes; the chosen peak over them
                  shapes: [...analysedShapes(state.range, bounds), ...inspectedShapes, ...(lanes?.shapes || [])],
                  // with lanes the 2θ ticks and title are under the lanes
                  xaxis: { ...AXIS, ...(lanes ? { showticklabels: false } : { title: { text: '2θ (°)', standoff: 8 } }),
                    ...(zoom.range ? { range: [...zoom.range], autorange: false } : {}) },
                  yaxis: { ...AXIS, domain: geometry.pattern, title: { text: yTitle, standoff: 8 }, type: scale === 'log' ? 'log' : 'linear',
                    ...(scale === 'log' ? {} : { rangemode: 'tozero' }), ...intensityTicks, ...(shownY ? { range: [...shownY], autorange: false } : {}) },
                  ...(lanes ? {
                    xaxis2: { ...AXIS, anchor: 'y2', matches: 'x', showgrid: false, title: { text: '2θ (°)', standoff: 8 },
                      ...(zoom.range ? { range: [...zoom.range], autorange: false } : {}) },
                    // the lane labels keep LANE_LABEL_GAP from the axis (an invisible tick) for the lanes' marks
                    yaxis2: { ...AXIS, domain: geometry.lanes, range: [0, lanes.slots], fixedrange: true, showgrid: false, tickmode: 'array',
                      tickvals: lanes.tickvals, ticktext: lanes.ticktext, ticklen: LANE_LABEL_GAP, tickcolor: 'rgba(0,0,0,0)' },
                  } : {}),
                }}
                config={PLOT_CONFIG} />
              <div className="dara-readout dara-qr-readout" ref={readout} aria-hidden="true">
                <span className="dara-readout-value">2θ <b data-k="x">–</b>°</span>
                {lambda ? <span className="dara-readout-value">d <b data-k="d">–</b> Å</span> : null}
                <span className="dara-readout-value">I <b data-k="i">–</b></span>
              </div>
            </div> : null}
            {/* A display aid: it moves the drawn sticks of one phase (a trial cell change); nothing is ranked or saved with it. */}
            {shiftTarget && !pointsEdit ? (
              <div className="dara-qr-shift-bar" role="group" aria-label="Try cell shift" ref={shiftBar}>
                <span className="dara-qr-shift-phase">
                  <i className="dara-qr-swatch" style={{ background: selected.includes(shiftTarget.key) ? colors[shiftTarget.key] : nextColor(colors) }} aria-hidden="true" />
                  <Tooltip title="Moves the drawn sticks only; nothing is saved"><span>Try cell shift</span></Tooltip>
                  <b><ChemicalFormula formula={shiftTarget.formula} /></b>
                </span>
                <Slider
                  className="dara-qr-shift-slider"
                  min={-5}
                  max={5}
                  step={0.01}
                  value={currentShiftPct}
                  tooltip={{ formatter: null }}
                  ariaLabelForHandle={`Try cell shift for ${shiftTarget.formula}`}
                  ariaValueTextFormatterForHandle={value => `${signed(value, 2)} %`}
                  onChange={value => setManualShifts(previous => ({ ...previous, [shiftTarget.source]: value }))}
                />
                <InputNumber
                  size="small"
                  className="dara-qr-shift-input"
                  min={-5}
                  max={5}
                  step={0.01}
                  precision={2}
                  addonAfter="%"
                  aria-label={`Cell shift % for ${shiftTarget.formula}`}
                  value={currentShiftPct}
                  onChange={value => {
                    if (value === null || value === undefined || !Number.isFinite(Number(value))) return;
                    const clamped = Math.min(5, Math.max(-5, Number(value)));
                    setManualShifts(previous => ({ ...previous, [shiftTarget.source]: clamped }));
                  }}
                />
                {Math.abs(currentShiftPct) > 1e-6 ? <Button
                  size="small"
                  type="link"
                  aria-label={`Reset the cell shift of ${shiftTarget.formula}`}
                  onClick={() => {
                    setManualShifts(previous => {
                      const next = { ...previous };
                      delete next[shiftTarget.source];
                      return next;
                    });
                    shiftBar.current?.querySelector('[role="slider"]')?.focus(); // the button goes; the keyboard stays on the bar
                  }}
                >
                  Reset
                </Button> : null}
              </div>
            ) : null}
          </section>
          <div className="dara-qr-toolbar">
            {/* A combobox: the arrow keys move through the results (their sticks preview), Enter adds one, Esc closes; the box keeps the focus. */}
            <div className="dara-qr-search-wrap" ref={searchBoxRef}
              onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) { setSearchOpen(false); setPeakPreview(null); } }}>
              <Input
                size="small"
                allowClear
                prefix={<SearchOutlined aria-hidden="true" />}
                placeholder="Search formula or ID"
                autoComplete="off"
                value={searchQuery}
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={Boolean(searchOpen && searchResults?.items?.length)}
                aria-controls="dara-qr-search-list"
                aria-activedescendant={searchOpen && searchResults?.items?.[searchActive] ? `dara-qr-search-${searchActive}` : undefined}
                onFocus={() => { if (searchQuery.trim()) setSearchOpen(true); }}
                onChange={event => setSearchQuery(event.target.value)}
                onKeyDown={event => {
                  const items = searchResults?.loading ? [] : searchResults?.items || [];
                  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    if (!items.length) return;
                    event.preventDefault();
                    setSearchOpen(true);
                    const at = event.key === 'ArrowDown' ? Math.min(items.length - 1, searchActive + 1) : Math.max(0, searchActive - 1);
                    setSearchActive(at);
                    setPeakPreview(items[at]);
                    document.getElementById(`dara-qr-search-${at}`)?.scrollIntoView({ block: 'nearest' });
                  } else if (event.key === 'Enter' && searchOpen && items[searchActive]) {
                    event.preventDefault();
                    if (!addBlocked(items[searchActive], selected)) addFound(items[searchActive]);
                  }
                }}
                aria-label="Search phase by formula, COD or MP id"
              />
              {searchOpen && searchResults ? (
                <div className="dara-qr-search-drop" onMouseLeave={() => setPeakPreview(null)}>
                  {searchResults.loading ? <p className="dara-qr-search-msg" role="status">Searching…</p>
                    : searchResults.error ? <p className="dara-qr-search-msg" role="alert">{searchResults.error}</p>
                    : !searchResults.items.length ? <div role="status">{searchEmptyText(searchResults.query, searchResults.notDownloaded)
                      .map(text => <p key={text} className="dara-qr-search-msg">{text}</p>)}</div>
                    : <ul id="dara-qr-search-list" role="listbox" aria-label="Phase search results">
                        {searchResults.items.map((row, index) => (
                          <AddRow
                            key={row.source}
                            row={row}
                            selected={selected}
                            option={{ id: `dara-qr-search-${index}`, active: index === searchActive }}
                            onPreview={item => { setSearchActive(index); setPeakPreview(item); }}
                            onAdd={addFound}
                          >
                            <span className="dara-num">{row.scoreText}</span>
                          </AddRow>
                        ))}
                      </ul>}
                </div>
              ) : null}
            </div>
            {onUpdateChemistry ? (
              // Beside its button: at 1366 x 768 there is no room for the table below it, and above it would cover the title row.
              <Popover
                trigger="click"
                placement="right"
                title="Elements"
                open={elementsOpen}
                getPopupContainer={trigger => trigger.parentElement}
                onOpenChange={open => {
                  if (open) setDraftChem({ allowed: elements, required: mustElements });
                  setElementsOpen(open);
                }}
                content={
                  <div role="dialog" aria-label="Elements" tabIndex={-1} data-focus-key="elements"
                    onKeyDown={event => {
                      if (event.key === 'Escape') { event.stopPropagation(); closeElements(); }
                      else if (event.key === 'Tab' && tabLeavesStops(tabStops(event.currentTarget), document.activeElement, event.shiftKey)) {
                        event.preventDefault();
                        closeElements();
                      }
                    }}>
                    <PeriodicTablePicker
                      open={elementsOpen}
                      allowed={draftChem.allowed}
                      required={draftChem.required}
                      onChange={setDraftChem}
                      compact
                      actions={<>
                        {elementsBlocked ? <span className="dara-qr-elem-reason" id="dara-qr-elem-reason">{elementsBlocked}</span> : null}
                        {draftChem.allowed.length > 0 && conflicts.length > 0 ? (
                          <Button
                            size="small"
                            onClick={() => {
                              closeElements();
                              onUpdateChemistry({ elements: draftChem.allowed, mustElements: draftChem.required, formulas: remainingFormulas });
                            }}
                          >
                            {dropLabel}
                          </Button>
                        ) : null}
                        <Button size="small" onClick={closeElements}>Cancel</Button>
                        <Button
                          size="small"
                          type="primary"
                          disabled={Boolean(elementsBlocked)}
                          aria-describedby={elementsBlocked ? 'dara-qr-elem-reason' : undefined}
                          onClick={() => {
                            closeElements();
                            onUpdateChemistry({ elements: draftChem.allowed, mustElements: draftChem.required });
                          }}
                        >
                          Apply &amp; re-rank
                        </Button>
                      </>}
                    />
                  </div>
                }
              >
                <Button ref={elementsButton} size="small" icon={<FilterOutlined aria-hidden="true" />} aria-haspopup="dialog" aria-expanded={elementsOpen}
                  data-focus-key="elements">
                  {elementsButtonText(elements, mustElements, { relaxed: data?.must_relaxed === true })}
                </Button>
              </Popover>
            ) : null}
            {onAddLibraryCifs ? (
              <UploadButton
                size="small"
                multiple
                accept=".cif"
                showUploadList={false}
                fileList={[]}
                loading={uploadingCif}
                disabled={uploadingCif}
                icon={<PlusOutlined aria-hidden="true" />}
                beforeUpload={(file, fileList) => {
                  if (file === (fileList?.[0] ?? file)) handleCifUpload(fileList?.length ? fileList : [file]);
                  return false;
                }}
              >
                CIF
              </UploadButton>
            ) : null}
            <Tooltip title="Materials Project entries that were calculated, not measured">
              <label><Switch size="small" checked={quick.theoretical} onChange={quick.toggleTheoretical} data-focus-key="computed" />Include computed structures</label>
            </Tooltip>
            <Button size="small" icon={<ReloadOutlined aria-hidden="true" />} data-focus-key="run-again"
              onClick={() => quick.start(undefined, { keepSelection: true })}>Run again</Button>
            <span className="dara-qr-pool">{poolText(data)}</span>
          </div>
          <div className="dara-qr-pane">
          {caveats.length ? <div className="dara-caution-list" role="note"><ul>
            {caveats.map(text => <li key={text}><CrispWarningIcon aria-hidden="true" /><span>{text}
              {/* The dropped filter can be insisted on: the same required elements, ranked without the fallback. */}
              {onApplyRequired && data.must_relaxed === true && text.startsWith(RELAXED_CAVEAT)
                ? <Button type="link" size="small" className="dara-caution-action" onClick={onApplyRequired}>Apply anyway</Button> : null}
            </span></li>)}</ul></div> : null}
          {rows.length ? <div className="dara-qr-table" ref={tableContainerRef}>
            <Table size="small" columns={columns} dataSource={rows} pagination={false} tableLayout="auto"
              // No scroll.x: the pane scrolls (both ways), so the head sticks to its top; a scroll.x box would hold it.
              // At the limit the other checkboxes are off, with the reason; each is named, and out of the Tab order (the row is the tab stop).
              rowSelection={{
                selectedRowKeys: selected, onChange: setSelected, columnWidth: 36, hideSelectAll: true,
                columnTitle: <span className="dara-sr-only">Select</span>,
                getCheckboxProps: row => ({
                  disabled: atLimit && !selected.includes(row.key), tabIndex: -1, 'aria-label': `Select ${row.formula}, ${row.sourceLabel}`,
                }),
                renderCell: (checked, row, index, node) => (!checked && atLimit
                  ? <Tooltip title={`${MAX_REFINE} phases at most`}>{node}</Tooltip> : node),
              }}
              rowClassName={row => (row.key === activeKey ? 'dara-row-shown dara-row-active' : '')}
              onRow={row => ({
                tabIndex: row.key === tabStop ? 0 : -1, 'aria-current': row.key === activeKey || undefined,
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
            <h2>Pattern cannot be ranked</h2>
            <p>No peaks detected in selected 2θ range.</p>
          </div> : <div className="dara-empty">
            <h2>No candidates ranked</h2>
            <p>{caveats.length ? 'See caveats above.' : 'No reference matched elements in this 2θ range.'}
              {' '}Adjust elements or databases{quick.theoretical ? '.' : ', or include computed structures.'}</p>
          </div>}
          </div>
        </div>
        {rows.length || peak ? <aside className="dara-qr-panel dara-qr-selected" aria-label="Selected phases">
          {/* The count only; the limit is named once it is reached. */}
          <h2 ref={selectedHeading} tabIndex={-1}>Selected phases {selected.length ? <span>{atLimit ? `${selected.length} (limit)` : selected.length}</span> : null}</h2>
          {notRestoredText(state.lost).map(text => <p key={text} className="dara-qr-lost" role="status">{text}</p>)}
          {chosen.length ? <ul>
            <li className="dara-qr-list-head"><span /><span>Phase</span><Tooltip title={HELP.peaks}><span className="dara-num">Peaks</span></Tooltip>
              <Tooltip title={HELP.explains}><span className="dara-num">Intensity explained</span></Tooltip><span /></li>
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
              <div><ChemicalFormula formula={row.formula} /> <span className="meta"><SpaceGroup row={row} /></span></div>
              {/* on the id's line: the formula line ends in an ellipsis in a narrow panel */}
              <div className="meta">{row.sourceLabel}
                {Math.abs(rowShift) >= 0.005 ? <>{' '}<span className="dara-qr-selected-shift">{`sticks ${signed(rowShift, 2)} %`}</span></> : null}</div>
              {row.marks.length ? <div className="meta dara-qr-marks">{row.marks.join(', ')}</div> : null}
            </div>
            <span className="dara-num" aria-label={`Peaks ${row.peaksText}`}>{row.peaksText}</span>
            <span className="dara-num" aria-label={`Intensity explained ${row.scoreText}`}>{row.scoreText}</span>
            <Button type="text" size="small" icon={<CloseOutlined aria-hidden="true" />} aria-label={`Remove ${row.formula}`}
              onClick={event => { event.stopPropagation(); setSelected(selected.filter(key => key !== row.key)); selectedHeading.current?.focus(); }} />
          </li>, groups[row.key] ? <li key={`${row.key}-alt`} className="dara-qr-alt">
            <span>{'Alternatives: '}</span>
            {groups[row.key].map((other, index) => <React.Fragment key={other.key}>{index ? ', ' : ''}
              <ChemicalFormula formula={other.formula} />{` ${other.sourceLabel}`}</React.Fragment>)}
            <div><Tooltip title={selected.length + groups[row.key].length > MAX_REFINE
              ? `${selected.length + groups[row.key].length} phases exceed limit (${MAX_REFINE}); deselect ${selected.length + groups[row.key].length - MAX_REFINE} first.`
              : 'Run known-phase Rietveld with alternatives to resolve'}>
              <Button size="small" loading={quick.refining} disabled={quick.identifying || selected.length + groups[row.key].length > MAX_REFINE}
                onClick={() => quick.refine(onRefine, groups[row.key].map(other => other.key))}>Resolve via Rietveld</Button>
            </Tooltip></div>
          </li> : null];
            })}</ul>
            : <p className="dara-qr-empty">No phase selected</p>}
          {selectedAltPairs.map(([first, second]) => <p key={`${first.key}|${second.key}`} className="dara-qr-dup-alt" role="note">
            <ChemicalFormula formula={first.formula} />{' and '}<ChemicalFormula formula={second.formula} />
            {': same structure, near composition; keep both only for two distinct phases.'}
          </p>)}
          {weakLeft.length ? <p className="dara-qr-weak">
            {'Weak, not selected: '}
            {/* One click adds the one phase it names. */}
            {weakLeft.map((item, index) => <React.Fragment key={item.key}>{index ? ' ' : ''}
              <Button type="link" size="small" icon={<PlusOutlined aria-hidden="true" />} disabled={selected.length >= MAX_REFINE}
                aria-label={`Add ${item.formula}`} onClick={() => { setSelected([...selected, item.key]); selectedHeading.current?.focus(); }}>
                <ChemicalFormula formula={item.formula} /></Button>
            </React.Fragment>)}
          </p> : null}
          {peak && !peakInResidualList ? (
            <div className="dara-qr-custom-peak">
              <PeakCandidates peak={peak} lookup={lookup.state} rows={rows} selected={selected}
                onAdd={row => lookup.add(row, peak.key)} onPreview={setPeakPreview} onClose={lookup.close} />
            </div>
          ) : null}
          {chosen.length ? <ResidualPanel residual={residual} rows={rows} selected={selected} onAdd={lookup.add} onPreview={setPeakPreview}
            peak={peak} onPeak={choosePeak} peakLookup={lookup} lastAdd={lastAdd}
            onRetry={() => { quick.retryResidual(); selectedHeading.current?.focus(); }} /> : null}
          {over ? <p className="dara-qr-limit">{`${MAX_REFINE} phases at most: remove ${selected.length - MAX_REFINE}.`}</p> : null}
          {data.combination?.length ? <div className="dara-qr-suggest">
            <p>Suggested: <Suggestion combination={data.combination} /></p>
            {usingSuggestion ? null : <Button size="small" onClick={() => { setSelected(suggestion); selectedHeading.current?.focus(); }}>Reset to suggestion</Button>}
          </div> : null}
        </aside> : null}
    </div>;
  }

  // The tooltip of a disabled action says why; an enabled one says what it does (as on the identification page).
  const actionReason = !data ? null : over ? `${MAX_REFINE} phases at most` : !selected.length ? 'Select at least one phase' : null;
  return <Workspace aria-labelledby="dara-qr-title" ref={section}
    onFocus={event => { if (event.target !== waitPanel.current) focusKey.current = event.target.closest?.('[data-focus-key]')?.dataset.focusKey || null; }}>
    <header className="dara-qr-head">
      <Button icon={<ArrowLeftOutlined aria-hidden="true" />} onClick={() => quick.close()}>{quick.backLabel}</Button>
      <div className="dara-qr-title">
        <h1 id="dara-qr-title" ref={heading} tabIndex={-1}>Search-match</h1>
        {/* The inputs of this ranking: the file, then [label, value] pairs. */}
        <p className="dara-qr-context">{context.filter(item => (Array.isArray(item) ? item[1] : item)).map((item, index) => (Array.isArray(item)
          ? <span key={index}><span className="dara-qr-context-label">{item[0]}</span> {item[1]}</span>
          : <span key={index} className={index ? undefined : 'dara-qr-file'}>{item}</span>))}</p>
      </div>
      {/* One primary action: refining is what gives amounts; saving keeps the phases without them. Hidden when no ranking data is on screen. */}
      {data ? <Space size="small" style={{ marginLeft: 'auto', flexShrink: 0 }}>
        <Tooltip title={actionReason || 'Run Rietveld refinement as a new task (wt%, lattice, fit quality)'}>
          <Button type="primary" onClick={() => quick.refine(onRefine)} loading={quick.refining} disabled={!canRefine || quick.identifying}>
            {`Refine with Rietveld (${selected.length})`}
          </Button>
        </Tooltip>
        <Tooltip title={actionReason || 'Save selected phases without refinement'}>
          <Button onClick={() => quick.identify(onIdentify)} loading={quick.identifying} disabled={!canRefine || quick.refining}>
            Save identification
          </Button>
        </Tooltip>
      </Space> : null}
    </header>
    {mismatch?.recorded ? <Alert className="dara-qr-mismatch" type="warning" showIcon role="alert"
      message={`Wavelength mismatch: file ${mismatch.recorded}, selected ${mismatch.chosen}.`}      action={onUseRecorded && /^[A-Z][a-z]?$/.test(mismatch.recorded)
        ? <Button type="primary" onClick={() => onUseRecorded(mismatch.recorded)}>{`Use ${mismatch.recorded} & re-rank`}</Button> : null} /> : null}
    {/* A re-rank that failed: the last ranking stays below; Retry only where trying again can help. */}
    {state.failure ? <Alert type="error" showIcon role="alert" closable onClose={quick.dismissFailure} message={state.failure.text}
      action={state.failure.retry ? <Button size="small" onClick={() => quick.start(undefined, { keepSelection: true })}>Retry</Button> : null} /> : null}
    {alert}
    {body}
  </Workspace>;
}
