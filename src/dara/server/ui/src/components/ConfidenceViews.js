import React from 'react';
import { Button, Dropdown, Space, Tag, Tooltip } from 'antd';
import {
  CheckCircleFilled, DownloadOutlined, DownOutlined, ExclamationCircleFilled,
  InfoCircleOutlined, QuestionCircleOutlined, WarningFilled,
} from '@ant-design/icons';
import { FormulaText } from './ChemicalFormula';
import {
  EXPORT_FORMATS, FIGURE_FILES, displacementTag, evidenceLines, exportHref, figureHref, patternHref,
  overallColor, overallShortLabel, patternFiles, reasonsText, screeningTags, verdictColor,
} from './confidence.mjs';

import { reasonItems } from './fitCautions.mjs';
import { splitPeakAngles } from './refinementPlotState.mjs';
import { stateLabel } from './resultsList.mjs';
import { stateTone, toneColor } from './statusTone.mjs';
import { API } from './QuickRefineProgress';
import { downloadReport } from './ResultWorkflows';
import { figureHkl } from './FigureExportDialog';

const lines = values => <div style={{ whiteSpace: 'pre-line' }}>{values.map((value, index) => <div key={index}><FormulaText text={value} /></div>)}</div>;

// `format(text)` -> {text, parameters} words server prose for the page (fitCautions.cautionDisplay);
// an item of `reasonItems` (`{message, phase}`) is read as its message.
const plainFormat = item => ({ text: item?.message ?? item, parameters: null });
const formatted = (format, values) => values.map(value => format(value).text);

const VERDICT_LEVELS = new Set(['high', 'check', 'expert']);

const verdictIcon = level => {
  if (level === 'high') return <CheckCircleFilled aria-hidden="true" />;
  if (level === 'check') return <ExclamationCircleFilled aria-hidden="true" />;
  if (level === 'expert') return <WarningFilled aria-hidden="true" />;
  return <InfoCircleOutlined aria-hidden="true" />;
};

let nextHelpId = 0;

/** Tooltip that dismisses on Escape (whether opened by focus or hover) without moving focus. */
export const DismissibleTooltip = React.forwardRef(function DismissibleTooltip({ children, ...props }, ref) {
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    if (!open) return undefined;
    const onKey = event => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setOpen(false);
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open]);
  return <Tooltip ref={ref} {...props} open={open} onOpenChange={setOpen}>{children}</Tooltip>;
});

/** Named help button with a hover/focus tooltip that dismisses on Escape without moving focus. */
export const HelpButton = React.forwardRef(function HelpButton(
  { label, text, id: explicitId, className = 'dara-help-btn', icon = null, style }, ref,
) {
  const autoId = React.useRef(null);
  if (!autoId.current) { nextHelpId += 1; autoId.current = `dara-help-btn-${nextHelpId}`; }
  const id = explicitId || autoId.current;
  return (
    <DismissibleTooltip ref={ref} title={text} trigger={['hover', 'focus']}>
      <button type="button" className={className} style={style} aria-label={label} aria-describedby={id}>
        {icon || <InfoCircleOutlined aria-hidden="true" />}
        <span id={id} hidden>{text}</span>
      </button>
    </DismissibleTooltip>
  );
});

// One inline element: a flex parent must not take the formula's text and subscripts apart.
// Unexplained-peak 2θ angles become link buttons that zoom the plot to ±1° (F12).
const renderReason = (reason, onPeakZoom = null) => {
  const parts = onPeakZoom ? splitPeakAngles(reason.text) : null;
  return <span>
    {parts ? parts.map((part, i) => (part.value !== null ? (
      <Tooltip key={i} title="Zoom plot to ±1°">
        <Button type="link" size="small" className="dara-verdict-peak"
          style={{ height: 'auto', padding: 0, fontSize: 'inherit', lineHeight: 'inherit', verticalAlign: 'baseline', fontVariantNumeric: 'tabular-nums' }}
          onClick={() => onPeakZoom(part.value)}>{part.text}</Button>
      </Tooltip>
    ) : <FormulaText key={i} text={part.text} />)) : <FormulaText text={reason.text} />}
    {reason.parameters ? <HelpButton label="Parameters without a value" text={`Parameters without a value: ${reason.parameters}`} /> : null}
  </span>;
};

/**
 * Compact Verdict Bar at the top of a completed result; nothing for tasks without confidence data.
 * `subject` names the fit it judges ("v1 (adopted)"); optional `metrics`, `phases` and `adoption`
 * slots keep the top summary in one cohesive flat surface. The reasons stand next to the verdict,
 * one per line: all of them unless the verdict is High (its notes fold behind "+N more").
 */
export function ConfidenceBanner({ confidence, action = null, style = null, subject = null, format = plainFormat, metrics = null, phases = null, adoption = null, onPeakZoom = null }) {
  const overall = confidence?.overall;
  const level = VERDICT_LEVELS.has(overall?.level) ? overall.level : 'neutral';
  const [expanded, setExpanded] = React.useState(level !== 'high');
  React.useEffect(() => { setExpanded(level !== 'high'); }, [level]);
  if (!overall?.level) return null;
  const zoomPeak = onPeakZoom || (twoTheta => {
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('dara:zoom-peak', { detail: { twoTheta, half: 1 } }));
  });
  const reasons = reasonItems(reasonsText(overall), confidence?.phases).map(format);
  const shown = expanded ? reasons : reasons.slice(0, 1);
  const toggle = reasons.length > 1 ? (
    <Button type="link" size="small" className="dara-verdict-toggle" aria-expanded={expanded}
      onClick={() => setExpanded(value => !value)}>
      {expanded ? 'Hide' : `+${reasons.length - 1} more`}
    </Button>
  ) : null;
  return (
    <section className={`dara-verdict-bar dara-verdict-${level}`} style={style || undefined}>
      <div className="dara-verdict-main">
        <span className="dara-verdict-lead" role="status">
          <span className="dara-verdict-badge">
            {verdictIcon(level)}
            <span>{overall.label || overall.level}</span>
          </span>
          {subject ? <span className="dara-verdict-subject">{subject}</span> : null}
        </span>
        {shown.length ? (
          <ul className="dara-verdict-reasons">
            {shown.map((reason, index) => <li key={index}>{renderReason(reason, zoomPeak)}{index === shown.length - 1 ? toggle : null}</li>)}
          </ul>
        ) : null}
        <div className="dara-verdict-right">
          {metrics}
          {action}
          <DismissibleTooltip trigger={['hover', 'focus']} title="How confidence is assessed (opens in your web browser)">
            <a className="dara-verdict-help" href="/tutorial#result-confidence" target="_blank" rel="noopener noreferrer"
              aria-label="How confidence is assessed (opens in your web browser)">
              <QuestionCircleOutlined aria-hidden="true" />
            </a>
          </DismissibleTooltip>
        </div>
      </div>
      {phases || adoption ? (
        <div className="dara-verdict-phases">
          {phases ? <div className="dara-verdict-phases-list">{phases}</div> : null}
          {adoption ? <div className="dara-verdict-adoption">{adoption}</div> : null}
        </div>
      ) : null}
    </section>
  );
}

/** Job state: plain text when Completed; a tag only for states that need attention. */
export function StateTag({ state }) {
  const tone = stateTone(state);
  return tone ? <Tag color={toneColor(tone)}>{stateLabel(state)}</Tag> : <span>{stateLabel(state)}</span>;
}

/** Per-phase verdict tag with the evidence behind it in the tooltip; `phase` (its name) lets a sibling sentence name both entries. */
export function VerdictTag({ verdict, format = plainFormat, phase = null }) {
  if (!verdict?.level) return <span>—</span>;
  const reasons = phase ? reasonItems(reasonsText(verdict), { [phase]: verdict }) : reasonsText(verdict);
  const content = [...formatted(format, reasons), ...evidenceLines(verdict.evidence).map(line => `• ${line}`)];
  const tag = <Tag color={verdictColor(verdict.level)}>{verdict.label || verdict.level}</Tag>;
  return content.length ? <Tooltip title={lines(content)}>{tag}</Tooltip> : tag;
}

/** Overall candidate tag for the candidates table. */
export function OverallTag({ confidence, short = false, format = plainFormat }) {
  const overall = confidence?.overall;
  if (!overall?.level) return <span>—</span>;
  const reasons = formatted(format, reasonsText(overall));
  const full = overall.label || overall.level;
  const tag = <Tag color={overallColor(overall.level)}>{short ? overallShortLabel(overall.level) || full : full}</Tag>;
  const tip = short ? [full, ...reasons] : reasons;
  return tip.length ? <Tooltip title={lines(tip)}>{tag}</Tooltip> : tag;
}

/** Specimen-displacement estimate as a tag (`chip`: a `KpiChip`): neutral unless `cautions` (the same fit's) flag it. */
export function DisplacementTag({ confidence, cautions = null, chip = false }) {
  const tag = displacementTag(confidence?.sample_displacement, cautions);
  if (!tag) return null;
  // The server's sentence and its sign convention, one per line.
  const tip = tag.tooltip ? <div style={{ whiteSpace: 'pre-line' }}>{tag.tooltip}</div> : null;
  if (chip) return <KpiChip label={tag.label} value={tag.value} review={tag.review} tip={tip} />;
  const element = <Tag color={tag.color}>{tag.text}</Tag>;
  return tip ? <Tooltip title={tip}>{element}</Tooltip> : element;
}

/**
 * One metric chip of the verdict bar or result line. `review` takes the review tone; `tip` (one plain
 * sentence) is its tooltip, and then the chip takes keyboard focus too.
 */
export function KpiChip({ label, value, review = false, tip = null }) {
  const chip = <span className={`dara-kpi-chip${review ? ' dara-kpi-review' : ''}`} tabIndex={tip ? 0 : undefined}>
    <span className="dara-kpi-chip-label">{label}</span>
    <span className="dara-kpi-chip-value">{value}</span>
  </span>;
  return tip ? <Tooltip title={tip} trigger={['hover', 'focus']}>{chip}</Tooltip> : chip;
}

/** Tags describing candidate screening (CIFs excluded, computed-only phases, widened window). */
export function ScreeningTags({ candidateSummary }) {
  const tags = screeningTags(candidateSummary);
  if (!tags.length) return null;
  return <Space size={[6, 4]} wrap className="dara-screening-tags">
    {tags.map(tag => <Tooltip key={tag.key} title={tag.tooltip ? lines([tag.tooltip]) : undefined}>
      <Tag color={tag.color}>{tag.text}</Tag>
    </Tooltip>)}
  </Space>;
}

/**
 * A menu item that downloads a file: the `download` attribute keeps the app's router out of it
 * (without it the click opens "Page not found"); the server names the file.
 */
export const fileLink = (href, text) => <a href={href} download>{text}</a>;

/**
 * Menu `onClick` wrapper of a menu button (`triggerOf()` returns it): focus goes back to the button
 * (the chosen item is hidden with the menu, and a dialog opened from it returns focus there), and
 * a keyboard choice of a file item follows its link once, as a click does.
 */
export function menuChoice(triggerOf, onChoose) {
  return info => {
    triggerOf()?.focus();
    if (info.domEvent?.type === 'keydown') {
      // The key has done its work here: neither the focused link nor the button (focused now) acts on it again.
      info.domEvent.preventDefault();
      info.domEvent.target?.closest?.('li')?.querySelector('a[href]')?.click();
    }
    onChoose(info);
  };
}

/**
 * One "Download" dropdown for a result selection: report, figure (PNG/SVG), export for other
 * programs, plus `extraItems` (`{key, label, onClick?}`). `selection` undefined = the adopted fit.
 * `blocked` (a reason) disables the whole menu, e.g. for a quick check; `reportBlocked` only the report.
 * `treatment` (`{kalpha2, smooth}` of the fit plot) adds the measured pattern as displayed to Pattern data.
 * Miller indices on figures and in the report follow the Figure dialog's remembered choice.
 */
export function DownloadMenu({ taskId, selection, size, blocked = null, reportBlocked = null, extraItems = [], label = 'Download', treatment = null, onFigure = null, onBeforeReport = null }) {
  const trigger = React.useRef(null);
  const figureItem = onFigure
    ? { key: 'figure', label: 'Figure…' }
    : { key: 'figure', label: 'Figure', children: FIGURE_FILES.map(file => ({
      key: file.key, label: fileLink(figureHref(API, taskId, file.format, selection, figureHkl(), file.widthMm), file.label) })) };
  const items = [
    { key: 'report-formats', disabled: Boolean(reportBlocked), label: reportBlocked ? `Report (${reportBlocked})` : 'Report',
      children: [{ key: 'report', label: 'PDF + Word' }, { key: 'report-html', label: 'HTML' }] },
    figureItem,
    { key: 'export', label: 'Export for…', children: EXPORT_FORMATS.map(format => ({
      key: `export:${format.key}`, label: fileLink(exportHref(API, taskId, format.key, selection), format.label) })) },
    { key: 'pattern', label: 'Pattern data', children: patternFiles(treatment).map(file => ({
      key: `pattern:${file.key}`, label: fileLink(patternHref(API, taskId, file.path, selection), file.label) })) },
    ...extraItems.map(({ onClick, ...item }) => item),
  ];
  // Any choice closes the menu (antd's own state: the menu is not controlled).
  const onClick = menuChoice(() => trigger.current, async ({ key }) => {
    if (key === 'report' || key === 'report-html') {
      if (onBeforeReport && !(await onBeforeReport())) return;
      downloadReport(taskId, selection, key === 'report' ? 'bundle' : 'html', figureHkl());
    }
    if (key === 'figure' && onFigure) onFigure();
    extraItems.find(item => item.key === key)?.onClick?.();
  });
  const button = <Button ref={trigger} size={size} icon={<DownloadOutlined aria-hidden="true" />} disabled={Boolean(blocked)}>
    {label} <DownOutlined aria-hidden="true" /></Button>;
  if (blocked) return <Tooltip title={blocked}><span>{button}</span></Tooltip>;
  return <Dropdown menu={{ items, onClick }} trigger={['click']}>{button}</Dropdown>;
}
