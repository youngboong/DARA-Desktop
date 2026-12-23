import React from 'react';
import { Alert, Button, InputNumber, message, Modal, Popover, Radio, Space, Table, Tooltip, Typography } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { backgroundRequest } from './versions.mjs';
import { MIN_ANCHORS, intervalProblem } from './backgroundAnchors.mjs';

const { Text } = Typography;

export { backgroundRequest };

/**
 * One Background control (the search-match uses the same words): Automatic, Polynomial terms or
 * Manual points (drawn on the plot), plus the 2θ intervals excluded from the fit.
 */
function EditorForm({
  busy, getView, onSubmit, baseDegree, manual, manualAnchors = null, onEditCurve,
  twoThetaRange = null, intervalsOnly = false, initialRanges = [], initialWmin = null, initialWmax = null,
}) {
  // A fit with an explicit degree keeps it unless the user switches to Automatic (which resets it).
  const hasBase = baseDegree != null && Number.isFinite(Number(baseDegree));
  const [method, setMethod] = React.useState(manual ? 'manual' : hasBase ? 'terms' : 'auto');
  const auto = method !== 'terms';
  const [degree, setDegree] = React.useState(hasBase ? Number(baseDegree) : 8);
  const [wmin, setWmin] = React.useState(initialWmin ?? null);
  const [wmax, setWmax] = React.useState(initialWmax ?? null);
  React.useEffect(() => {
    setWmin(initialWmin ?? null);
    setWmax(initialWmax ?? null);
  }, [initialWmin, initialWmax]);
  const initialKey = JSON.stringify(initialRanges || []);
  const startingRanges = () => (Array.isArray(initialRanges) && initialRanges.length
    ? initialRanges.map(range => [range?.[0] ?? null, range?.[1] ?? null])
    : []);
  const [ranges, setRanges] = React.useState(startingRanges);
  React.useEffect(() => {
    setRanges(startingRanges());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialKey, intervalsOnly]);
  const setRange = (index, position, value) => setRanges(previous => previous.map((range, i) => (i === index
    ? (position === 0 ? [value, range[1]] : [range[0], value]) : range)));
  const useViewForRange = () => {
    const view = getView?.();
    if (!view) {
      message.info('Zoom into a 2θ region first');
      return;
    }
    const [lo, hi] = [Math.min(...view), Math.max(...view)];
    setWmin(Number(lo.toFixed(2)));
    setWmax(Number(hi.toFixed(2)));
  };
  const useCurrentView = () => {
    // `getView` returns null unless the plot is zoomed into part of the pattern.
    const view = getView?.();
    if (!view) {
      message.info('Zoom into 2θ region to exclude first');
      return;
    }
    const [lo, hi] = [Math.min(...view), Math.max(...view)];
    const pair = [Number(lo.toFixed(2)), Number(hi.toFixed(2))];
    setRanges(previous => {
      const empty = previous.findIndex(item => item?.[0] == null && item?.[1] == null);
      if (empty === -1) return [...previous, pair];
      return previous.map((item, idx) => (idx === empty ? pair : item));
    });
  };
  const validRanges = ranges
    .filter(([lo, hi]) => Number.isFinite(lo) && Number.isFinite(hi) && lo < hi)
    .map(([lo, hi]) => [Number(lo), Number(hi)]);
  const rangeBoundsError = (wmin != null && (!Number.isFinite(Number(wmin)) || Number(wmin) < 0 || Number(wmin) > 180))
    || (wmax != null && (!Number.isFinite(Number(wmax)) || Number(wmax) < 0 || Number(wmax) > 180))
    ? '2θ must be between 0° and 180°'
    : (wmin != null && wmax != null && !(Number(wmin) < Number(wmax)) ? '"Start" must be below "End"' : null);
  const base = {
    degree,
    ranges,
    baseDegree: hasBase ? Number(baseDegree) : null,
    baseRanges: initialRanges,
    replaceExcluded: true,
    wmin,
    wmax,
    baseWmin: initialWmin,
    baseWmax: initialWmax,
  };
  // Automatic over a manual curve resets it (as "Back to automatic" of the curve panel does).
  const kept = backgroundRequest({ ...base, auto: true, manual: true }); // the manual curve with new intervals / range
  const request = method === 'manual' ? (manual ? kept : null)
    : manual && method === 'auto'
      ? {
        background: { degree: null, ...(kept ? kept.background : { excluded_ranges: [] }) },
        label: ['Background: automatic', ...(kept?.label ? [kept.label] : [])].join('; '),
      }
      : backgroundRequest({ ...base, auto, manual: false });
  const problems = ranges.map(range => intervalProblem(range, twoThetaRange));
  const invalid = Boolean(rangeBoundsError) || problems.some((problem, index) => Boolean(problem) && (ranges[index]?.[0] != null || ranges[index]?.[1] != null));
  const droppedAnchors = manual && Array.isArray(manualAnchors)
    ? manualAnchors.filter(point => {
      const x = Number(point?.[0]);
      if (!Number.isFinite(x)) return false;
      if (wmin != null && Number.isFinite(Number(wmin)) && x < Number(wmin) - 1e-3) return true;
      if (wmax != null && Number.isFinite(Number(wmax)) && x > Number(wmax) + 1e-3) return true;
      return validRanges.some(([lo, hi]) => lo < x && x < hi);
    }).length
    : 0;
  return <div style={{ width: 360 }}>
    <Space direction="vertical" size="small" style={{ width: '100%' }}>
      {/* `intervalsOnly`: the fit keeps its background method (set elsewhere); only the range and intervals change. */}
      {intervalsOnly ? null : <div>
        <Radio.Group size="small" optionType="button" value={method} onChange={event => setMethod(event.target.value)} aria-label="Background method"
          options={[{ value: 'auto', label: 'Automatic' }, { value: 'terms', label: 'Polynomial terms' },
            ...(onEditCurve || manual ? [{ value: 'manual', label: 'Manual points' }] : [])]} />
        {method === 'terms' ? <div style={{ marginTop: 6 }}>
          <InputNumber id="bg-terms" aria-label="Background polynomial terms" min={2} max={20} precision={0}
            value={degree} onChange={value => setDegree(value ?? 8)} addonAfter="terms" />
        </div> : null}
      </div>}
      <div>
        <strong>2θ range (°)</strong>
        <div style={{ marginTop: 6 }}>
          <Space>
            <InputNumber aria-label="2θ range start" placeholder="Start" min={0} max={180} step={1} value={wmin} onChange={setWmin} />
            <span>to</span>
            <InputNumber aria-label="2θ range end" placeholder="End" min={0} max={180} step={1} value={wmax} onChange={setWmax} />
          </Space>
          {rangeBoundsError ? (
            <div style={{ marginTop: 2, fontSize: 'var(--dara-font-12)' }}><Text type="danger">{rangeBoundsError}</Text></div>
          ) : null}
        </div>
        <div style={{ marginTop: 6 }}>
          <Space wrap>
            <Tooltip title="Use current zoomed 2θ range">
              <Button size="small" onClick={useViewForRange} disabled={!getView}>Use current view</Button>
            </Tooltip>
            <Button size="small" onClick={() => { setWmin(null); setWmax(null); }} disabled={wmin == null && wmax == null}>Reset</Button>
          </Space>
        </div>
      </div>
      <div>
        <strong>Excluded 2θ intervals (°)</strong>
        {ranges.map((range, index) => <div key={index} style={{ marginTop: 6 }}>
          <Space>
            <InputNumber aria-label={`Excluded interval ${index + 1} from`} min={0} max={180} value={range[0]} step={0.5} onChange={value => setRange(index, 0, value)} />
            <span>–</span>
            <InputNumber aria-label={`Excluded interval ${index + 1} to`} min={0} max={180} value={range[1]} step={0.5} onChange={value => setRange(index, 1, value)} />
            <Button size="small" icon={<DeleteOutlined aria-hidden="true" />} aria-label={`Remove interval ${index + 1}`}
              onClick={() => setRanges(previous => previous.filter((_, i) => i !== index))} />
          </Space>
          {/* said, not only a disabled button: an unusable interval would otherwise fail silently */}
          {problems[index] && (range[0] != null || range[1] != null) ? (
            <div style={{ marginTop: 2, fontSize: 'var(--dara-font-12)' }}><Text type="danger">{problems[index]}</Text></div>
          ) : null}
        </div>)}
        <div style={{ marginTop: 6 }}>
          <Space wrap>
            <Button size="small" icon={<PlusOutlined aria-hidden="true" />} onClick={() => setRanges(previous => [...previous, [null, null]])}>Add interval</Button>
            <Tooltip title="Add current zoomed 2θ range">
              <Button size="small" onClick={useCurrentView} disabled={!getView}>Use current view</Button>
            </Tooltip>
          </Space>
        </div>
      </div>
      {droppedAnchors > 0 ? <Alert type="warning" showIcon
        message={`${droppedAnchors} manual background anchor${droppedAnchors === 1 ? ' is' : 's are'} outside the new 2θ range or inside an excluded interval.`} /> : null}
      <Space wrap>
        {method === 'manual' && onEditCurve && !intervalsOnly ? <Button type="primary" disabled={busy} onClick={onEditCurve}>Edit points</Button> : null}
        {method !== 'manual' || request ? <Button type={method === 'manual' && !intervalsOnly ? 'default' : 'primary'} disabled={!request || invalid || busy} loading={busy}
          onClick={() => onSubmit(request.background, request.label)}>Refine as new version</Button> : null}
      </Space>
    </Space>
  </div>;
}

/**
 * "Background…" editor of the fit view. `onSubmit(background, label)` starts a quick re-refinement.
 * Without `open` it is a button with a popover; with `open`/`onOpenChange` it is a modal opened
 * from elsewhere (a menu). `intervalsOnly`: only the 2θ range and excluded intervals ("2θ range").
 */
export default function BackgroundEditor({
  busy, disabled, getView, onSubmit, baseDegree = null, manual = false, manualAnchors = null,
  open: controlledOpen, onOpenChange, onEditCurve = null, twoThetaRange = null, intervalsOnly = false,
  initialRanges = [], initialWmin = null, initialWmax = null,
}) {
  const [localOpen, setLocalOpen] = React.useState(false);
  if (controlledOpen !== undefined) {
    return <Modal title={intervalsOnly ? '2θ range' : 'Background'} open={controlledOpen} footer={null} width={420} destroyOnClose
      onCancel={() => onOpenChange?.(false)}>
      <EditorForm busy={busy} getView={getView} baseDegree={baseDegree} manual={manual} manualAnchors={manualAnchors}
        twoThetaRange={twoThetaRange} intervalsOnly={intervalsOnly} initialRanges={initialRanges}
        initialWmin={initialWmin} initialWmax={initialWmax}
        onEditCurve={onEditCurve ? () => { onOpenChange?.(false); onEditCurve(); } : null}
        onSubmit={(background, label) => { onOpenChange?.(false); onSubmit(background, label); }} />
    </Modal>;
  }
  return <Popover trigger="click" open={localOpen} onOpenChange={setLocalOpen} placement="bottomLeft" title="Background"
    content={<EditorForm busy={busy} getView={getView} baseDegree={baseDegree} manual={manual} manualAnchors={manualAnchors}
      twoThetaRange={twoThetaRange} initialRanges={initialRanges} initialWmin={initialWmin} initialWmax={initialWmax}
      onEditCurve={onEditCurve ? () => { setLocalOpen(false); onEditCurve(); } : null}
      onSubmit={(background, label) => { setLocalOpen(false); onSubmit(background, label); }} />}>
    <Button disabled={disabled}>Background…</Button>
  </Popover>;
}

/**
 * Panel of the background curve editor, beside the plot while the curve is edited on it (`side`),
 * so dragging an anchor never moves the plot; above it otherwise.
 * `anchors` are `[[2θ, y], ...]`; `onChange(anchors)` replaces them; `selected` is the anchor
 * index Delete removes. `warnings` never block; `error` (anchors the server would reject) does.
 * The texts default to the fit view's; the search-match passes its own (`help`, `submitText`, ...).
 */
export function BackgroundCurvePanel({
  anchors, selected = null, onChange, onSelect, onRemove, warnings = [], error = null, busy = false,
  canReset = false, onSubmit, onReset, onCancel, side = false,
  help = 'Drag points vertically; click curve to add; Alt+click or Delete to remove.',
  submitText = 'Refine as new version', resetText = 'Back to automatic',
  resetTitle = canReset ? 'Reset to the automatic background polynomial' : 'Already using automatic background',
}) {
  const setY = (index, value) => {
    if (!Number.isFinite(value)) return;
    onChange(anchors.map((point, i) => (i === index ? [point[0], Math.max(value, 0)] : point)));
  };
  const columns = [
    { title: '2θ (°)', dataIndex: 'x', width: 90, render: value => value.toFixed(3) },
    { title: 'Intensity', dataIndex: 'y', render: (value, row) => <InputNumber size="small" min={0} step={10} value={value}
      aria-label={`Intensity of anchor ${row.index + 1} at ${row.x.toFixed(3)}°`} style={{ width: 110 }}
      onFocus={() => onSelect(row.index)} onChange={next => { if (next !== null) setY(row.index, Number(next)); }} /> },
    { title: '', dataIndex: 'index', width: 40, render: index => <Button size="small" type="text" icon={<DeleteOutlined aria-hidden="true" />}
      aria-label={`Remove anchor ${index + 1}`} disabled={anchors.length <= MIN_ANCHORS} onClick={event => { event.stopPropagation(); onRemove(index); }} /> },
  ];
  const rows = anchors.map(([x, y], index) => ({ key: index, index, x, y }));
  return <div role="region" aria-label="Background curve editor" className={side ? 'dara-curve-side' : undefined} style={{ marginBottom: side ? 0 : 8, padding: '8px 12px',
    border: '1px solid var(--dara-border)', borderRadius: 'var(--dara-radius)', background: 'var(--dara-surface-sunken)' }}>
    <Space align="start" wrap size={side ? 'middle' : 'large'} direction={side ? 'vertical' : 'horizontal'} style={{ width: '100%' }}>
      <div style={{ maxWidth: 420 }}>
        <Text strong>Background: manual points</Text> <Text type="secondary">{`(${anchors.length} ${anchors.length === 1 ? 'point' : 'points'})`}</Text>
        <div><Text type="secondary">{help}</Text></div>
        {error ? <Alert type="error" showIcon message={error} style={{ marginTop: 8 }} /> : null}
        {warnings.map(text => <Alert key={text} type="warning" showIcon message={text} style={{ marginTop: 8 }} />)}
        <Space wrap style={{ marginTop: 8 }}>
          <Button type="primary" disabled={busy || Boolean(error)} loading={busy} onClick={onSubmit}>{submitText}</Button>
          <Tooltip title={resetTitle}>
            <Button disabled={busy || !canReset} onClick={onReset}>{resetText}</Button>
          </Tooltip>
          <Button onClick={onCancel}>Cancel</Button>
        </Space>
      </div>
      <Table size="small" columns={columns} dataSource={rows} pagination={false} scroll={{ y: side ? 260 : 150 }} style={{ width: '100%' }}
        rowClassName={row => (row.index === selected ? 'ant-table-row-selected' : '')}
        onRow={row => ({ onClick: () => onSelect(row.index) })} />
    </Space>
  </div>;
}
