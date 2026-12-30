import React from 'react';
import { Alert, Button, Drawer, Modal, Radio, Space, Spin, Tag, Tooltip, Typography, message } from 'antd';
import { CloseOutlined, EyeOutlined, TableOutlined } from '@ant-design/icons';
import { NOT_AVAILABLE, postJson } from './QuickRefineProgress';
import ReferenceSearch, { ExistingMark } from './ReferenceSearch';
import ChemicalFormula, { FormulaText, SpaceGroupSymbol } from './ChemicalFormula';
import PeriodicTablePicker from './PeriodicTablePicker.js';
import { existingPhase, failureText, formatSelection, formatSpaceGroup, formulaOfPhase, knownDisplayFormula, refSourceForHint } from './versions.mjs';
import {
  CANDIDATES_SHOWN, autoMatchStrength, collectHints, compareCandidates, hintText, isSlowCandidate, matchStrength, significantPeaks,
} from './peakSelection.mjs';

const { Text } = Typography;
const POOLS = ['candidate', 'input', 'library', 'cod'];
const RETRY_MS = 3000;
const MAX_RETRIES = 60; // 3 min: right after a server start the COD pool took ~2 min to load
const AUTO_SHOWN = 5;
const MAX_EXTRA_ELEMENTS = 8;

/** Drawer width; kept as fallback width when rendered outside an inline workspace dock. */
export const DRAWER_WIDTH = 'min(560px, max(360px, 38vw))';

const SOURCE_LABEL = { task: 'This task', library: 'Library', cod: 'COD' };
const SHORT_STRENGTH = { 'Strong match': 'Strong', 'Possible match': 'Possible', 'Weak match': 'Weak' };

function sourceKind(source) {
  return String(source || 'task').split(':')[0];
}

function mergeCandidates(previous, incoming) {
  const byRef = new Map(previous.map(item => [`${item.source}|${item.ref}`, item]));
  for (const item of incoming) byRef.set(`${item.source}|${item.ref}`, item);
  return [...byRef.values()].sort(compareCandidates);
}

const peakList = peaks => peaks.map(peak => `${Number(peak).toFixed(2)}°`).join(', ');

export function candidateFormula(candidate) {
  return knownDisplayFormula(candidate.ref) || candidate.formula || formulaOfPhase(candidate.ref || candidate.name || '');
}

/** Candidates explaining `peaks` (POST /task/{id}/peak-candidates), re-polled while COD loads. */
function usePeakCandidates(taskId, selText, peaks, enabled, extraElements = []) {
  const [candidates, setCandidates] = React.useState([]);
  const [loading, setLoading] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState('');
  const peaksKey = (peaks || []).join(',');
  const extraKey = (extraElements || []).join(',');

  React.useEffect(() => {
    setCandidates([]);
    setError('');
    setPending(false);
    if (!enabled || !peaks?.length) { setLoading(false); return undefined; }
    let active = true;
    let timer = null;
    const controller = new AbortController();
    setLoading(true);
    const run = async attempt => {
      try {
        const payload = { sel: selText, two_theta: peaks, pools: POOLS };
        if (extraElements?.length) payload.extra_elements = extraElements;
        const body = await postJson(`/task/${taskId}/peak-candidates`,
          payload, { signal: controller.signal });
        if (!active) return;
        setCandidates(previous => (attempt === 0 ? mergeCandidates([], body.candidates || []) : mergeCandidates(previous, body.candidates || [])));
        setLoading(false);
        const waiting = (body.pools_pending || []).includes('cod');
        setPending(waiting && attempt < MAX_RETRIES);
        if (waiting && attempt < MAX_RETRIES) timer = setTimeout(() => run(attempt + 1), RETRY_MS);
      } catch (e) {
        if (!active || e.name === 'AbortError') return;
        setLoading(false);
        setPending(false);
        setError(e.missing ? NOT_AVAILABLE : `Could not search for phases: ${failureText(e)}`);
      }
    };
    run(0);
    return () => { active = false; controller.abort(); if (timer) clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, taskId, selText, peaksKey, extraKey]);

  return { candidates, loading, pending, error };
}

function CandidateList({
  search, peaks, limit, previewRef, onPreview, onAdd, busy, emptyText,
  strengthOf = matchStrength, list = '', existingOf, onOpenVersion, stagedRefs = [], onStage = null,
}) {
  const { candidates, loading, pending, error } = search;
  // The rest of a long list ("+N more") is shown on request; a new peak selection collapses it.
  const [expanded, setExpanded] = React.useState(false);
  const peaksKey = (peaks || []).join(',');
  React.useEffect(() => setExpanded(false), [peaksKey]);
  if (error) return <Alert type="error" showIcon message={error} style={{ marginBottom: 12 }} />;
  if (loading) {
    return <Space direction="vertical" style={{ width: '100%', padding: 24, textAlign: 'center' }}>
      <Spin />
      <Text type="secondary">Searching…</Text>
    </Space>;
  }
  // While COD is still loading, "no match" would be premature.
  if (!candidates.length) {
    return <Text type="secondary">{pending ? <><Spin size="small" style={{ marginRight: 8 }} />Searching COD…</> : emptyText}</Text>;
  }
  const shown = limit && !expanded ? candidates.slice(0, limit) : candidates;
  return <>
    {pending ? <Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>Still searching COD…</Text> : null}
    <ul className="dara-cand-list">
      {shown.map(candidate => {
        // The same reference can be in both lists; only the row that was clicked shows its ticks.
        const key = `${list}|${candidate.source}|${candidate.ref}`;
        const previewing = previewRef === key;
        const disabledReason = candidate.cif_available === false ? 'Local CIF unavailable.'
          : busy ? 'Refinement already running.' : null;
        const strength = strengthOf(candidate);
        const existing = existingOf(candidate.ref);
        const staged = stagedRefs.some(entry => entry.ref === candidate.ref);
        const matchedCount = candidate.matched?.length ?? 0;
        const peakText = `${matchedCount}/${peaks.length} peak${peaks.length === 1 ? '' : 's'}`;
        const absentText = candidate.n_strong ? `, ${candidate.strong_unobserved ?? 0} of ${candidate.n_strong} strong lines absent` : '';
        return <li key={`${candidate.source}|${candidate.ref}`} className={`dara-cand-row${previewing ? ' is-previewing' : ''}`}>
          <div className="dara-cand-line1">
            <span className="dara-cand-name">
              <Tooltip title={candidate.ref} placement="topLeft">
                <strong><ChemicalFormula formula={candidateFormula(candidate)} /></strong>
              </Tooltip>
              {candidate.spacegroup_symbol || candidate.spacegroup_number ? (
                <Tooltip title={candidate.spacegroup_number ? `Space group No. ${candidate.spacegroup_number}` : null}>
                  <span className="dara-cand-sg">
                    {'('}{candidate.spacegroup_symbol ? <SpaceGroupSymbol symbol={candidate.spacegroup_symbol} /> : formatSpaceGroup(null, candidate.spacegroup_number)}{')'}
                  </span>
                </Tooltip>
              ) : null}
            </span>
            <span className="dara-cand-meta">
              <span className="dara-cand-src">{SOURCE_LABEL[sourceKind(candidate.source)] || candidate.source}</span>
              {strength ? (
                <Tooltip placement="topRight" title="Strong: ≥2 peaks matched, 0 strong lines absent. Possible: matched with few absent lines (single peak max Possible). Weak: partial overlap.">
                  <Tag color={strength.color} className="dara-cand-pill">{SHORT_STRENGTH[strength.label] || strength.label}</Tag>
                </Tooltip>
              ) : null}
              {isSlowCandidate(candidate) ? (
                <Tooltip placement="topRight" title={`${candidate.n_lines} reflections (slow refinement)`}>
                  <Tag color="orange" className="dara-cand-pill">Slow</Tag>
                </Tooltip>
              ) : null}
            </span>
          </div>
          <div className="dara-cand-line2">
            <span className="dara-cand-metrics" title={`${peakText}${absentText}`}>{`${peakText}${absentText}`}</span>
            <span className="dara-cand-actions">
              <Button size="small" className="dara-cand-ticks" aria-pressed={previewing} icon={<EyeOutlined aria-hidden="true" />}
                disabled={!candidate.sticks?.length} aria-label={previewing ? 'Hide ticks' : 'Preview ticks'}
                onClick={() => onPreview(previewing ? null : { key, sticks: candidate.sticks })}>
                {previewing ? 'Hide' : 'Ticks'}
              </Button>
              {existing ? <ExistingMark existing={existing} onOpenVersion={onOpenVersion} /> : <>
                {onStage ? (
                  <Tooltip placement="topRight" title={disabledReason || (staged ? 'Remove from staged phases' : 'Stage phase to refine several together')}>
                    <span><Button size="small" className="dara-ws-toggle" aria-pressed={staged} disabled={Boolean(disabledReason)} onClick={() => onStage(candidate)}>
                      {staged ? 'Staged' : 'Stage'}
                    </Button></span>
                  </Tooltip>
                ) : null}
                <Tooltip placement="topRight" title={disabledReason || 'Add and refine as a new version'}>
                  <span><Button size="small" type="primary" disabled={Boolean(disabledReason)} onClick={() => onAdd(candidate)}>Add</Button></span>
                </Tooltip>
              </>}
            </span>
          </div>
        </li>;
      })}
    </ul>
    {limit && candidates.length > limit ? <Button type="link" size="small" style={{ padding: 0 }} onClick={() => setExpanded(value => !value)}>
      {expanded ? 'Show fewer' : `+${candidates.length - limit} more`}
    </Button> : null}
  </>;
}

export { ExistingMark };

/**
 * "Add phase" drawer / inline dock: DARA's suggestions for the displayed fit (trial-refined trace
 * candidates and unexplained peaks search), reference search, and clicked-peak candidate search.
 */
export default function PeakCandidatesDrawer({
  taskId, sel, peaks, open, onClose, onPreview, previewRef, onAdd, busy, diagnostics = null, onAddHint, onSuggestions,
  active = true, displayedPhases = [], versions = [], onOpenVersion,
  inline = false, refineMode = 'full', onRefineModeChange = null,
  stagedRefs = [], onStage = null, onClearStaged = null, onRefineStaged = null,
  taskElements = [],
}) {
  const [extraElements, setExtraElements] = React.useState([]);
  const [elementsOpen, setElementsOpen] = React.useState(false);
  React.useEffect(() => { setExtraElements([]); setElementsOpen(false); }, [taskId]);
  const baseElements = React.useMemo(
    () => Array.from(new Set((taskElements || []).filter(Boolean))),
    [taskElements],
  );
  const selText = formatSelection(sel) ?? 'best';
  const autoPeaks = significantPeaks(diagnostics);
  // Runs as soon as the fit is shown (`active`), so the "Add phase…" button can announce matches.
  const auto = usePeakCandidates(taskId, selText, autoPeaks, active && autoPeaks.length > 0, extraElements);
  const clicked = usePeakCandidates(taskId, selText, peaks, open && peaks?.length > 0, extraElements);
  const autoStrength = candidate => autoMatchStrength(candidate, autoPeaks.length);
  const useful = auto.candidates.filter(candidate => autoStrength(candidate).label === 'Possible match').length;

  React.useEffect(() => { if (onSuggestions) onSuggestions(auto.loading ? 0 : useful); }, [auto.loading, useful]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => { if (!open && onPreview) onPreview(null); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const existingOf = ref => existingPhase(ref, displayedPhases, versions);
  const listProps = { previewRef, onPreview, onAdd, busy, existingOf, onOpenVersion, stagedRefs, onStage };
  const hints = collectHints(diagnostics);
  const [hintTicks, setHintTicks] = React.useState({});
  React.useEffect(() => setHintTicks({}), [taskId, selText]);
  const previewHint = async (hint, key) => {
    if (previewRef === key) { onPreview(null); return; }
    let sticks = hint.sticks?.length ? hint.sticks : hintTicks[hint.phase];
    if (!Array.isArray(sticks)) {
      setHintTicks(previous => ({ ...previous, [hint.phase]: 'loading' }));
      try {
        for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
          const body = await postJson(`/task/${taskId}/peak-candidates`,
            { sel: selText, two_theta: hint.matched_peaks.slice(0, 10), pools: POOLS, limit: 50 });
          sticks = (body.candidates || []).find(candidate => candidate.ref === hint.phase)?.sticks;
          if (sticks?.length || !(body.pools_pending || []).includes('cod')) break;
          await new Promise(resolve => setTimeout(resolve, RETRY_MS));
        }
      } catch (_) { sticks = null; }
      setHintTicks(previous => ({ ...previous, [hint.phase]: sticks?.length ? sticks : 'none' }));
    }
    if (sticks?.length) onPreview({ key, sticks });
  };

  if (inline && !open) return null;

  const modeToggle = onRefineModeChange ? (
    <Tooltip title="Full fit refines all phases together; Quick check holds existing phases fixed for speed">
      <Radio.Group size="small" optionType="button" buttonStyle="solid" value={refineMode === 'fast' ? 'fast' : 'full'}
        aria-label="Add phase refinement mode" onChange={event => onRefineModeChange(event.target.value)}
        options={[{ value: 'full', label: 'Full fit' }, { value: 'fast', label: 'Quick check' }]} />
    </Tooltip>
  ) : null;

  const clickedSection = <div style={{ marginBottom: 16 }}>
    <Typography.Title level={5} style={{ marginTop: 0 }}>{peaks?.length ? `Clicked peaks ${peakList(peaks)}` : 'Clicked peaks'}</Typography.Title>
    {peaks?.length
      ? <CandidateList list="clicked" search={clicked} peaks={peaks} limit={CANDIDATES_SHOWN} emptyText="No reference matched the selected peaks." {...listProps} />
      : <Text type="secondary">Click peaks in the plot, or search one from the Peaks tab (Ctrl+click to multi-select).</Text>}
  </div>;

  const stagedBar = stagedRefs.length > 0 ? (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '6px 10px', marginBottom: 12,
      background: 'var(--dara-surface-sunken)', border: '1px solid var(--dara-border)', borderRadius: 6 }}>
      <Text strong>{`${stagedRefs.length} phase${stagedRefs.length === 1 ? '' : 's'} staged`}</Text>
      <Space size="small">
        {onClearStaged ? <Button size="small" onClick={onClearStaged}>Clear</Button> : null}
        {onRefineStaged ? <Button size="small" type="primary" disabled={busy} onClick={onRefineStaged}>{`Refine staged (${stagedRefs.length})`}</Button> : null}
      </Space>
    </div>
  ) : null;

  const elementsRow = <div className="dara-el-bar">
    <span className="dara-el-label">Elements</span>
    {baseElements.map(el => <span key={`base-${el}`} className="dara-el-pill">{el}</span>)}
    {extraElements.map(el => (
      <Tag key={`extra-${el}`} color="blue" closable style={{ margin: 0 }}
        onClose={event => { event.preventDefault(); setExtraElements(previous => previous.filter(item => item !== el)); }}>
        {`+${el}`}
      </Tag>
    ))}
    <Button size="small" className="dara-el-add" icon={<TableOutlined aria-hidden="true" />} onClick={() => setElementsOpen(true)}>
      {extraElements.length ? 'Edit' : '+ Elements'}
    </Button>
  </div>;

  const elementsModal = <Modal title="Add impurity elements" open={elementsOpen} onCancel={() => setElementsOpen(false)} width={616} centered
    footer={<Space>
      {extraElements.length ? <Button onClick={() => setExtraElements([])}>Reset</Button> : null}
      <Button type="primary" onClick={() => setElementsOpen(false)}>Done</Button>
    </Space>}>
    {baseElements.length
      ? <p style={{ marginTop: 0, marginBottom: 8, color: 'var(--dara-text-secondary)', fontSize: 12 }}>{`Task elements (${baseElements.join(', ')}) are always included. Select up to ${MAX_EXTRA_ELEMENTS} extra elements to search for impurities.`}</p>
      : <p style={{ marginTop: 0, marginBottom: 8, color: 'var(--dara-text-secondary)', fontSize: 12 }}>{`Select up to ${MAX_EXTRA_ELEMENTS} elements to include in peak search.`}</p>}
    <PeriodicTablePicker
      open={elementsOpen}
      showRequired={false}
      allowed={extraElements}
      onChange={({ allowed }) => {
        const next = allowed.filter(el => !baseElements.includes(el));
        if (next.length > MAX_EXTRA_ELEMENTS) {
          message.warning(`Select at most ${MAX_EXTRA_ELEMENTS} extra elements.`);
          setExtraElements(next.slice(0, MAX_EXTRA_ELEMENTS));
        } else {
          setExtraElements(next);
        }
      }}
    />
  </Modal>;

  const content = <>
    {!inline && modeToggle ? <div style={{ marginBottom: 12 }}>{modeToggle}</div> : null}
    {stagedBar}
    {elementsRow}
    {peaks?.length ? clickedSection : null}
    <ReferenceSearch onAdd={onAdd} busy={busy || !onAdd} taskId={taskId} sel={selText}
      onPreview={onPreview} previewRef={previewRef} existingOf={existingOf} onOpenVersion={onOpenVersion}
      stagedRefs={stagedRefs} onStage={onStage} />
    <Typography.Title level={5}>Suggestions</Typography.Title>
    {!hints.length && !autoPeaks.length ? <Text type="secondary" style={{ display: 'block', marginBottom: 16 }}>
      {diagnostics?.hints_pending ? <><Spin size="small" style={{ marginRight: 8 }} />Looking for suggestions…</> : 'No suggestions for this fit.'}
    </Text> : null}
    {hints.length ? <div aria-label="Trace phase hints" style={{ marginBottom: 12 }}>
      <Text strong style={{ display: 'block', marginBottom: 6 }}>Trial-refined trace candidates</Text>
      <ul className="dara-cand-list">
        {hints.map(hint => {
          const target = refSourceForHint(hint);
          const existing = existingOf(hint.phase);
          const key = `hint|${hint.phase}`;
          const previewing = previewRef === key;
          const staged = stagedRefs.some(entry => entry.ref === hint.phase);
          return <li key={hint.phase} className={`dara-cand-row${previewing ? ' is-previewing' : ''}`}>
            <div className="dara-cand-line1">
              <span className="dara-cand-name" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
                <FormulaText text={hintText(hint)} />
              </span>
            </div>
            <div className="dara-cand-line2">
              <span className="dara-cand-metrics">Trial-refined trace match</span>
              <span className="dara-cand-actions">
                <Button size="small" className="dara-cand-ticks" aria-pressed={previewing} icon={<EyeOutlined aria-hidden="true" />}
                  loading={hintTicks[hint.phase] === 'loading'}
                  disabled={!onPreview || hintTicks[hint.phase] === 'none' || (!hint.sticks?.length && !hint.matched_peaks?.length)}
                  aria-label={previewing ? 'Hide ticks' : 'Preview ticks'}
                  onClick={() => previewHint(hint, key)}>
                  {previewing ? 'Hide' : 'Ticks'}
                </Button>
                {existing ? <ExistingMark existing={existing} onOpenVersion={onOpenVersion} /> : <>
                  {onStage && target ? (
                    <Button size="small" className="dara-ws-toggle" aria-pressed={staged} disabled={busy}
                      onClick={() => onStage({ ref: hint.phase, ...target })}>
                      {staged ? 'Staged' : 'Stage'}
                    </Button>
                  ) : null}
                  <Tooltip placement="topRight" title={!target ? 'Local CIF unavailable.' : busy ? 'Refinement already running.' : 'Add and refine as a new version'}>
                    <span><Button size="small" type="primary" disabled={!target || busy || !onAddHint} onClick={() => onAddHint(hint, target)}>Add</Button></span>
                  </Tooltip>
                </>}
              </span>
            </div>
          </li>;
        })}
      </ul>
    </div> : null}
    {autoPeaks.length ? <div aria-label="Significant unexplained peaks" style={{ marginBottom: 16 }}>
      <Text strong style={{ display: 'block', marginBottom: 4 }}>{`Unexplained peaks (${peakList(autoPeaks)})`}</Text>
      <CandidateList list="auto" search={auto} peaks={autoPeaks} limit={AUTO_SHOWN} emptyText="No reference matched these peaks." strengthOf={autoStrength} {...listProps} />
    </div> : null}
    {!peaks?.length ? clickedSection : null}
  </>;

  if (inline) {
    return <aside className="dara-ws-side" aria-label="Add phase">
      <div className="dara-ws-side-head">
        <span>Add phase</span>
        <Space size="small">
          {modeToggle}
          <Button type="text" size="small" icon={<CloseOutlined aria-hidden="true" />} aria-label="Close Add phase" onClick={onClose} />
        </Space>
      </div>
      <div className="dara-ws-side-body">{content}</div>
      {elementsModal}
    </aside>;
  }

  return <Drawer title="Add phase" placement="right" width={DRAWER_WIDTH}
    open={open} onClose={onClose} keyboard={false} mask={false} destroyOnClose={false} className="dara-peak-drawer">
    {content}
    {elementsModal}
  </Drawer>;
}
