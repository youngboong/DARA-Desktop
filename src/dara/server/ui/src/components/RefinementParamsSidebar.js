import React from 'react';
import { Button, Checkbox, InputNumber, Radio, Select, Tag, Tooltip, Typography } from 'antd';
import { CloseOutlined } from '@ant-design/icons';
import ChemicalFormula from './ChemicalFormula';
import { baseControlDefaults } from './submitHelpers.mjs';
import { addedLabel, controlsLabel, formulaOfPhase, removeManyRequest } from './versions.mjs';

const { Text } = Typography;

export const clipSidebarLabel = text => (text.length > 120 ? `${text.slice(0, 119)}…` : text);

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
 * The Parameters panel of the Fit workspace, its one editor of the fit's settings: lattice
 * tolerance, preferred orientation, peak broadening, background, active phases (Le Bail / remove),
 * Apply & refine and Reset. Wired to the same POST /api/task/{id}/quick-refine endpoint.
 * Hidden (`hidden`) it keeps its staged edits; `onDirtyChange(staged)` reports whether there are any.
 */
export default function RefinementParamsSidebar({
  resetKey, controls = null, basePhaseParams = null, baseDegree = null, manualBackground = null,
  phases = [], leBail = [], phaseDetails = {}, phaseLabel, symbolOf,
  busy = false, disabled = false, disabledReason = null,
  onEditPoints, onSubmit, onClose = null, hidden = false, id, onDirtyChange,
  stagedAdded = [], onRemoveStaged = null, onClearStaged = null, addRefineMode = 'full',
}) {
  const initial = React.useMemo(
    () => buildSidebarInitial(controls, baseDegree, manualBackground, leBail),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resetKey],
  );
  const base = React.useMemo(() => baseControlDefaults(basePhaseParams), [basePhaseParams]);
  const [draft, setDraft] = React.useState(initial);
  React.useEffect(() => { setDraft(initial); }, [initial]);

  const update = patch => setDraft(previous => ({ ...previous, ...patch }));
  const locked = busy || disabled;

  const removed = draft.removed.filter(phase => phases.includes(phase));
  const kept = phases.filter(phase => !removed.includes(phase));
  const activeCount = kept.length + stagedAdded.length;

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

  const dirty = controlsChanged || bgChanged || removed.length > 0 || Boolean(leBailPayload) || stagedAdded.length > 0;
  React.useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  React.useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const handleLatticePreset = value => {
    if (value === 'fixed' && base.latticeFixed && initial.lattice === 'inherit') update({ lattice: 'inherit' });
    else if (value === 'inherit' || value === 'fixed') update({ lattice: value });
    else if (value === 'tight') update({ lattice: 'refine', lattice_percent: 0.5 });
    else if (value === 'loose') update({ lattice: 'refine', lattice_percent: 5 });
    else update({ lattice: 'refine', lattice_percent: 2 });
  };

  const handleSubmit = async () => {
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

    const changeKinds = [controlsChanged, bgChanged, removed.length > 0, Boolean(leBailPayload), stagedAdded.length > 0].filter(Boolean).length;
    if (changeKinds === 1 && stagedAdded.length > 0) {
      const addedNames = stagedAdded.map(item => item.formula || formulaOfPhase(item.ref));
      const accepted = await onSubmit({
        phases: stagedAdded.map(({ ref, source }) => ({ ref, source: source || 'task' })),
        origin: 'add_peak_search',
        refine_mode: addRefineMode,
        label: clipSidebarLabel(stagedAdded.length === 1
          ? addedLabel(addedNames[0], { symbol: stagedAdded[0].spacegroup_symbol ?? symbolOf(stagedAdded[0].ref), number: stagedAdded[0].spacegroup_number, ref: stagedAdded[0].ref }, { displayedPhases: phases })
          : `Added ${addedNames.join(' + ')}`),
      });
      if (accepted) onClearStaged?.();
      return;
    }
    if (changeKinds === 1 && removed.length > 0) {
      onSubmit(removeManyRequest(removed, phases, symbolOf));
      return;
    }
    if (changeKinds === 1 && leBailPayload) {
      onSubmit({ origin: 'le_bail', le_bail: leBailPayload, refine_mode: 'full' });
      return;
    }
    if (changeKinds === 1 && bgChanged) {
      onSubmit({ phases: [], background: bgPayload, origin: 'background', refine_mode: 'full', label: bgLabel });
      return;
    }
    const parts = [];
    if (stagedAdded.length > 0) parts.push(`Added ${stagedAdded.map(item => item.formula || formulaOfPhase(item.ref)).join(' + ')}`);
    if (controlsChanged) parts.push(controlsLabel(controlsPayload) || 'Refinement controls');
    if (bgChanged) parts.push(bgLabel);
    if (removed.length > 0) parts.push(removeManyRequest(removed, phases, symbolOf).label);
    if (leBailPayload) {
      const enabled = Object.entries(leBailPayload).find(([, on]) => on)?.[0];
      parts.push(enabled ? `Le Bail: ${phaseLabel(enabled)}` : 'Rietveld (all phases)');
    }
    const request = {
      phases: stagedAdded.map(({ ref, source }) => ({ ref, source: source || 'task' })),
      remove: removed,
      origin: 'manual',
      label: clipSidebarLabel(parts.join('; ')),
    };
    const forceFull = Boolean(controlsChanged || bgChanged || leBailPayload);
    if (stagedAdded.length > 0 || forceFull) request.refine_mode = forceFull ? 'full' : addRefineMode;
    if (controlsChanged) request.controls = controlsPayload;
    if (bgChanged) request.background = bgPayload;
    if (leBailPayload) request.le_bail = leBailPayload;
    const accepted = await onSubmit(request);
    if (accepted && stagedAdded.length > 0) onClearStaged?.();
  };

  return <aside className="dara-ws-params" aria-label="Parameters" id={id} hidden={hidden}>
    <div className="dara-ws-params-head">
      <span className="dara-ws-params-title">Parameters</span>
      {onClose ? <Button type="text" size="small" icon={<CloseOutlined aria-hidden="true" />} aria-label="Close Parameters" onClick={onClose} /> : null}
    </div>
    {disabledReason ? <Text type="secondary" style={{ display: 'block', marginBottom: 8 }}>{disabledReason}</Text> : null}
    <div className="dara-ws-param-group">
      <span className="dara-ws-param-label">Lattice tolerance</span>
      <div className="dara-ws-param-row">
        <Select size="small" aria-label="Lattice tolerance" disabled={locked}
          value={base.latticeFixed && draft.lattice === 'inherit' ? 'fixed' : latticeSelectValue(draft.lattice, draft.lattice_percent)}
          onChange={handleLatticePreset}
          options={base.latticeFixed ? [
            { value: 'fixed', label: 'Fixed, 0 % (default)' },
            { value: 'tight', label: 'Tight (±0.5 %)' },
            { value: 'refine', label: 'Custom' },
            { value: 'loose', label: 'Loose (±5 %)' },
          ] : [
            { value: 'inherit', label: base.latticeLabel },
            { value: 'fixed', label: 'Fixed (0 %)' },
            { value: 'tight', label: 'Tight (±0.5 %)' },
            { value: 'refine', label: 'Custom' },
            { value: 'loose', label: 'Loose (±5 %)' },
          ]} />
        {draft.lattice === 'refine' ? <InputNumber size="small" aria-label="Lattice tolerance (±%)"
          disabled={locked} min={0.01} max={10} step={0.5} style={{ width: 82, flex: '0 0 82px' }}
          value={draft.lattice_percent} addonAfter="%"
          onChange={value => update({ lattice_percent: value ?? 2 })} /> : null}
      </div>
    </div>
    <div className="dara-ws-param-group">
      <span className="dara-ws-param-label">Preferred orientation</span>
      <Select size="small" aria-label="Preferred orientation" disabled={locked} style={{ width: '100%' }}
        value={draft.orientation === 'inherit' ? base.orientation : draft.orientation}
        onChange={next => update({ orientation: next === base.orientation && initial.orientation === 'inherit' ? 'inherit' : next })}
        options={[
          { value: 'SPHAR4', label: base.orientation === 'SPHAR4' ? 'Spherical harmonics, order 4 (default)' : 'Spherical harmonics, order 4' },
          { value: 'SPHAR2', label: base.orientation === 'SPHAR2' ? 'Spherical harmonics, order 2 (default)' : 'Spherical harmonics, order 2' },
          { value: 'isotropic', label: base.orientation === 'isotropic' ? 'Off, isotropic (default)' : 'Off (isotropic)' },
        ]} />
    </div>
    <div className="dara-ws-param-group">
      <span className="dara-ws-param-label">Peak broadening</span>
      <Select size="small" aria-label="Peak broadening" disabled={locked} style={{ width: '100%' }}
        value={draft.peak_width === 'inherit' ? base.peakWidth : draft.peak_width}
        onChange={next => update({ peak_width: next === base.peakWidth && initial.peak_width === 'inherit' ? 'inherit' : next })}
        options={[
          { value: 'refine', label: base.peakWidth === 'refine' ? 'Refine size and strain (default)' : 'Refine size and strain' },
          { value: 'instrument_only', label: base.peakWidth === 'instrument_only' ? 'Instrument only (default)' : 'Instrument only' },
        ]} />
    </div>
    <div className="dara-ws-param-group">
      <span className="dara-ws-param-label">
        <span>Background</span>
        <Button type="link" size="small" disabled={locked} onClick={onEditPoints}>Edit points…</Button>
      </span>
      <div className="dara-ws-param-row">
        <Radio.Group size="small" optionType="button" disabled={locked} aria-label="Background"
          value={draft.bgMode === 'manual' ? null : draft.bgMode}
          onChange={event => update({ bgMode: event.target.value })}
          options={[{ value: 'auto', label: 'Auto' }, { value: 'terms', label: 'Polynomial' }]} />
        {draft.bgMode === 'terms' ? <InputNumber size="small" aria-label="Background polynomial terms"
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
            : `${label}${phaseDetails?.[phase]?.le_bail ? ', Le Bail' : wt != null ? `, ${Number(wt).toFixed(1)} wt%` : ''}`;
          return <div key={phase} className={`dara-ws-phase-item${isRemoved ? ' is-removed' : ''}`}>
            <Tooltip title={tip}>
              <span className="dara-ws-phase-name"><ChemicalFormula formula={label} /></span>
            </Tooltip>
            <span className="dara-ws-phase-controls">
              {isRemoved ? <Button size="small" type="link" style={{ padding: 0, height: 'auto', fontSize: 'var(--dara-font-12)' }}
                disabled={locked} onClick={() => update({
                  removed: removed.filter(item => item !== phase),
                  leBail: initial.leBail === phase && draft.leBail === null ? phase : draft.leBail,
                })}>Undo</Button> : <>
                <Tooltip title={otherLeBail ? 'One Le Bail phase per fit' : 'Fit intensities freely (no wt%)'}>
                  <Checkbox checked={isLeBail} disabled={locked || otherLeBail}
                    onChange={event => update({ leBail: event.target.checked ? phase : null })}>Le Bail</Checkbox>
                </Tooltip>
                <Tooltip title={activeCount <= 1 ? 'At least one phase is required' : 'Remove phase'}>
                  <Button size="small" type="text" icon={<CloseOutlined aria-hidden="true" />} style={{ width: 20, height: 20, padding: 0 }}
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
        {stagedAdded.map(entry => {
          const label = entry.formula || formulaOfPhase(entry.ref);
          return <div key={`staged:${entry.ref}`} className="dara-ws-phase-item">
            <Tooltip title={`Staged to add: ${entry.ref}`}>
              <span className="dara-ws-phase-name"><ChemicalFormula formula={label} /> <Tag style={{ marginInlineEnd: 0 }}>staged</Tag></span>
            </Tooltip>
            <span className="dara-ws-phase-controls">
              <Tooltip title="Remove from staged phases">
                <Button size="small" type="text" icon={<CloseOutlined aria-hidden="true" />} style={{ width: 20, height: 20, padding: 0 }}
                  aria-label={`Unstage ${label}`} disabled={locked} onClick={() => onRemoveStaged?.(entry.ref)} />
              </Tooltip>
            </span>
          </div>;
        })}
      </div>
    </div>
    <div className="dara-ws-param-actions">
      <Button type={dirty ? 'primary' : 'default'} size="small" loading={busy} disabled={locked || !dirty || activeCount < 1} onClick={handleSubmit}>
        Apply &amp; refine
      </Button>
      <Button type="link" size="small" style={{ padding: '0 4px', height: 'auto' }}
        disabled={locked || !dirty} onClick={() => { setDraft(initial); onClearStaged?.(); }}>Reset</Button>
    </div>
  </aside>;
}
