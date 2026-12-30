import React from 'react';
import { Link } from 'gatsby';
import { Tag, Tooltip } from 'antd';
import ChemicalFormula, { isSpaceGroup } from './ChemicalFormula';
import { StateTag } from './ConfidenceViews';
import { toneColor } from './statusTone.mjs';
import {
  adoptedLabel, adoptedRwp, displayName, formatDate, formatFixed, isIdentificationEntry, middleSplit, phaseAmounts, phasesTooltip,
  rowStatusLine, runCountFor, verdictView,
} from './resultsList.mjs';
import { weightText } from './versions.mjs';

// Results, Series (and any list of tasks) share these cells: one meaning, one form.

// Flex children of an inline-flex box serialise with a line break between them; strip it when
// the selection lies wholly inside this element so copied names stay unbroken.
export const copyWithoutLineBreaks = event => {
  const sel = window.getSelection();
  if (sel && event.currentTarget.contains(sel.anchorNode) && event.currentTarget.contains(sel.focusNode)) {
    event.clipboardData.setData('text/plain', sel.toString().replace(/\r?\n/g, ''));
    event.preventDefault();
  }
};

/** Text that keeps its distinguishing end when it does not fit ("Fe2O3_long…--8min.xrdml"). */
export function MiddleText({ text, className = '' }) {
  const [head, tail] = middleSplit(text);
  return <span className={`dara-mid ${className}`} onCopy={copyWithoutLineBreaks}><span className="dara-mid-head">{head}</span>
    {tail ? <span className="dara-mid-tail">{tail}</span> : null}</span>;
}

// Failed and cancelled rows, unfinished rows and searches without a fit have no metrics: their cells are dimmed.
const noResult = entry => ['FIZZLED', 'CANCELLED'].includes(entry.state) || verdictView(entry)?.text === 'No fit';
const metricCell = entry => ({ className: noResult(entry) || entry.state !== 'COMPLETED' ? 'dara-dim' : '' });

/**
 * Two-line task name cell: line 1 is the primary name link and adoption mark; line 2 (muted 12 px)
 * carries the secondary filename, rerun source, and series link. Unfinished rows add a status line.
 */
export function NameCell({
  entry, href, sourceHref = id => `/task/?id=${id}`, hideSeries = false, runCount = 0, onFilterFile = null, filterHref = null,
}) {
  const { primary, secondary } = displayName(entry);
  const adopted = adoptedLabel(entry.adopted ?? entry.summary?.adopted, entry.summary);
  const status = rowStatusLine(entry);
  const source = entry.source_task_id;
  const showSeries = !hideSeries && Boolean(entry.series?.id);
  const seriesOrder = (entry.series?.order ?? 0) + 1;
  const seriesText = showSeries ? `${entry.series.name} #${seriesOrder}` : null;
  const fileName = String(entry?.name || '').trim();
  const runsLink = runCount >= 2 && fileName && onFilterFile ? (
    <a
      className="dara-row-runs"
      href={filterHref ? filterHref(fileName) : '#'}
      title={`Show all runs of ${fileName}`}
      aria-label={`${runCount} runs of ${fileName}`}
      onClick={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onFilterFile(fileName);
      }}
    >{`${runCount} runs`}</a>
  ) : null;
  const hasSubline = Boolean(secondary || source != null || showSeries);
  return <div className="dara-name-cell">
    <div className="dara-row-name">
      <Tooltip title={secondary ? <>{primary}<br />{secondary}</> : primary} placement="topLeft" mouseEnterDelay={0.5}>
        <Link to={href} className="dara-row-primary" aria-label={primary} onCopy={copyWithoutLineBreaks}><MiddleText text={primary} /></Link>
      </Tooltip>
      {adopted ? <Tooltip title={adopted.title}><span className="dara-adopted-mark">{adopted.text}</span></Tooltip> : null}
      {!secondary ? runsLink : null}
    </div>
    {hasSubline ? (
      <div className="dara-row-name" style={{ fontSize: 'var(--dara-font-12)', color: 'var(--dara-text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {secondary ? <MiddleText text={secondary} className="dara-row-file" /> : null}
        {secondary ? runsLink : null}
        {source != null ? <Link className="dara-row-meta" to={sourceHref(source)}>{`rerun of #${source}`}</Link> : null}
        {showSeries ? (
          <Link className="dara-row-meta dara-row-series" to={`/series/?id=${encodeURIComponent(entry.series.id)}`}
            title={seriesText} aria-label={seriesText} onCopy={copyWithoutLineBreaks}>
            <span className="dara-row-meta-name">{entry.series.name}</span>
            <span className="dara-row-meta-num">{` #${seriesOrder}`}</span>
          </Link>
        ) : null}
      </div>
    ) : null}
    {status ? <div className={`dara-row-status dara-row-status-${status.tone}`}>
      {status.percent !== null && status.percent !== undefined
        ? <span className="dara-row-progress" aria-hidden="true"><i style={{ width: `${status.percent}%` }} /></span> : null}
      {status.text}
    </div> : null}
  </div>;
}

/** Verdict of a completed task (High, Check, Expert review, No fit, Identification); otherwise the job state. */
export function VerdictCell({ entry }) {
  const verdict = verdictView(entry);
  if (verdict) {
    return <Tooltip title={verdict.title} trigger={['hover', 'focus']}>
      <Tag tabIndex={0} color={toneColor(verdict.tone)} style={{ marginRight: 0 }}>{verdict.text}</Tag></Tooltip>;
  }
  if (entry.state === 'COMPLETED' && isIdentificationEntry(entry)) {
    return <Tooltip title="Search-match identification: not verified by a Rietveld fit." trigger={['hover', 'focus']}>
      <Tag tabIndex={0} style={{ marginRight: 0 }}>Identification</Tag></Tooltip>;
  }
  return <StateTag state={entry.state} />;
}

/** All final phases as formulas (CSS ellipsis fills available width), full provenance in the tooltip.
 *  A refined fit shows each phase with its amount in wt%, the largest first; its space group is in the tooltip. */
export function PhasesCell({ entry }) {
  const labels = Array.isArray(entry.summary?.final_phase_labels) ? entry.summary.final_phase_labels : [];
  if (!labels.length) return '—';
  const amounts = phaseAmounts(entry.summary, isSpaceGroup);
  const summaryPhases = Array.isArray(entry.summary?.phases)
    ? [...entry.summary.phases.filter(item => item?.label)].sort(
      (a, b) => (Number.isFinite(b.weight_percent) ? b.weight_percent : -1) - (Number.isFinite(a.weight_percent) ? a.weight_percent : -1),
    )
    : [];
  const tip = summaryPhases.length ? (
    <div className="dara-phases-tip-list">
      {summaryPhases.map((item, idx) => {
        const wt = Number.isFinite(item.weight_percent)
          ? weightText(item.weight_percent, item.weight_esd_percent, { bare: true })
          : null;
        return (
          <div key={idx} className="dara-phases-tip-row">
            <span className="dara-phases-tip-name"><ChemicalFormula formula={String(item.label)} /></span>
            {wt ? <span className="dara-phases-tip-wt">{`${wt} wt%`}</span> : null}
            {item.provenance?.label ? <span className="dara-phases-tip-prov">{item.provenance.label}</span> : null}
          </div>
        );
      })}
    </div>
  ) : <div style={{ whiteSpace: 'pre-line' }}>{phasesTooltip(entry.summary)}</div>;
  return <Tooltip title={tip} trigger={['hover', 'focus']}>
    <span className="dara-row-phases" tabIndex={0}>
      {amounts
        ? amounts.map((item, index) => (
          <span key={index} className="dara-phase-pill">
            <span className="dara-phase-pill-name"><ChemicalFormula formula={item.text} /></span>
            {item.amount ? <span className="dara-phase-pill-wt">{`${item.amount}%`}</span> : null}
          </span>
        ))
        : labels.map((item, index) => {
          const text = String(item);
          const paren = /^(.+?)\s+\(([^()]+)\)$/.exec(text);
          if (paren && isSpaceGroup(paren[2])) {
            return (
              <span key={index} className="dara-phase-pill">
                <span className="dara-phase-pill-name"><ChemicalFormula formula={paren[1]} /></span>
                <span className="dara-phase-pill-sg"><ChemicalFormula formula={paren[2]} /></span>
              </span>
            );
          }
          const cut = text.lastIndexOf(', ');
          const hasSg = cut > 0 && isSpaceGroup(text.slice(cut + 2));
          return (
            <span key={index} className="dara-phase-pill">
              <span className="dara-phase-pill-name"><ChemicalFormula formula={hasSg ? text.slice(0, cut) : text} /></span>
              {hasSg ? <span className="dara-phase-pill-sg"><ChemicalFormula formula={text.slice(cut + 2)} /></span> : null}
            </span>
          );
        })}
    </span>
  </Tooltip>;
}

/**
 * Column definitions by name. `hrefOf(entry)` is the task link; `sorter(key)` adds server-side
 * sorting props (Results), or nothing (Series).
 */
export function resultColumns(
  { hrefOf, sourceHref, sorter = () => ({}), hideSeries: optHideSeries = false, amounts: optAmounts = true, runCounts = null, onFilterFile = null, filterHref = null },
  { hideSeries = optHideSeries, amounts = optAmounts } = {},
) {
  return {
    id: { title: 'ID', dataIndex: 'fw_id', key: 'fw_id', width: 52, className: 'dara-num dara-col-center' },
    name: {
      title: 'Name', key: 'name', width: '26%', ...sorter('name'),
      render: (_, entry) => <NameCell entry={entry} href={hrefOf(entry)} sourceHref={sourceHref} hideSeries={hideSeries}
        runCount={runCounts ? runCountFor(runCounts, entry) : 0} onFilterFile={onFilterFile} filterHref={filterHref} />,
    },
    verdict: { title: 'Verdict', key: 'verdict', width: 128, className: 'dara-col-center', ...sorter('verdict'), render: (_, entry) => <VerdictCell entry={entry} /> },
    rwp: {
      title: 'Rwp (%)',
      key: 'rwp', width: 84, className: 'dara-num dara-col-center', onCell: metricCell, ...sorter('rwp'),
      render: (_, entry) => (noResult(entry) || entry.state !== 'COMPLETED' ? '—' : formatFixed(adoptedRwp(entry.summary))),
    },
    gof: {
      title: 'GOF',
      key: 'gof', width: 68, className: 'dara-num dara-col-center', onCell: metricCell, ...sorter('gof'),
      render: (_, entry) => (noResult(entry) || entry.state !== 'COMPLETED' ? '—' : formatFixed(entry.summary?.gof)),
    },
    phases: { title: amounts ? 'Final phases (wt%)' : 'Final phases', key: 'phases', onCell: metricCell, render: (_, entry) => <PhasesCell entry={entry} /> },
    submitted: {
      title: 'Submitted', key: 'submitted', dataIndex: 'created_on', width: 134, className: 'dara-nowrap', ...sorter('submitted'),
      render: value => formatDate(value) || '—',
    },
    user: { title: 'User', dataIndex: 'user', key: 'user', width: 92, ellipsis: true },
  };
}
