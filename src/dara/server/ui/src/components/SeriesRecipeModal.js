import React from 'react';
import { Alert, Button, Checkbox, Modal, Progress, Select, Space, Typography, message } from 'antd';
import { LoadingOutlined } from '@ant-design/icons';
import { CrispCheckIcon, CrispCloseIcon } from './CrispIcons';
import { API, postJson } from './QuickRefineProgress';
import { errorText } from './exportTable';
import { isIdentificationEntry } from './resultsList.mjs';

const { Text } = Typography;

export default function SeriesRecipeModal({
  open,
  onClose,
  seriesId,
  items = [],
  defaultSourceTaskId = null,
  defaultSelection = 'adopted',
  onFinished = null,
}) {
  const completedRefinements = React.useMemo(
    () => (items || []).filter(item => (item.state || item.status) === 'COMPLETED' && !isIdentificationEntry(item)),
    [items],
  );
  const [sourceId, setSourceId] = React.useState(defaultSourceTaskId);
  const [includeControls, setIncludeControls] = React.useState(true);
  const [includeBackground, setIncludeBackground] = React.useState(true);
  const [includeRange, setIncludeRange] = React.useState(true);
  const [autoAdopt, setAutoAdopt] = React.useState(false);
  const [targets, setTargets] = React.useState([]);
  const [job, setJob] = React.useState(null);
  const [starting, setStarting] = React.useState(false);
  const [error, setError] = React.useState('');

  const wasOpenRef = React.useRef(false);
  React.useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;
    const first = completedRefinements.find(item => item.task_id === defaultSourceTaskId)?.task_id
      ?? completedRefinements[0]?.task_id ?? null;
    setSourceId(first);
    setTargets(completedRefinements.filter(item => item.task_id !== first).map(item => item.task_id));
    setJob(null);
    setError('');
  }, [open, defaultSourceTaskId, completedRefinements]);

  const peerOptions = React.useMemo(
    () => completedRefinements.filter(item => item.task_id !== sourceId),
    [completedRefinements, sourceId],
  );

  React.useEffect(() => {
    if (!job || job.status !== 'running') return undefined;
    let active = true;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(`${API}/series/${encodeURIComponent(seriesId)}/apply-recipe/${encodeURIComponent(job.job_id)}`);
        const body = await res.json().catch(() => ({}));
        if (!res.ok) return;
        if (!active) return;
        setJob(body);
        if (body.status !== 'running') {
          onFinished?.(body);
        }
      } catch (_) { /* keep polling */ }
    }, 1500);
    return () => { active = false; window.clearInterval(timer); };
  }, [job, seriesId, onFinished]);

  const start = async () => {
    if (!sourceId || !targets.length) return;
    setStarting(true);
    setError('');
    try {
      const body = await postJson(`/series/${encodeURIComponent(seriesId)}/apply-recipe`, {
        source_task_id: sourceId,
        selection: defaultSelection || 'adopted',
        target_task_ids: targets,
        include_controls: includeControls,
        include_background: includeBackground,
        include_range: includeRange,
        auto_adopt: autoAdopt,
      });
      setJob(body);
      message.success(`Applying fit recipe to ${body.total} sample(s).`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setStarting(false);
    }
  };

  const labelOf = item => item.sample || item.name || item.filename || `Task ${item.task_id}`;
  const running = job?.status === 'running';

  return (
    <Modal
      title="Apply fit recipe to series"
      open={open}
      onCancel={onClose}
      width={560}
      footer={[
        <Button key="close" onClick={onClose}>{job ? (running ? 'Run in background' : 'Close') : 'Cancel'}</Button>,
        !job ? (
          <Button key="apply" type="primary" loading={starting} disabled={!sourceId || !targets.length} onClick={start}>
            {`Apply to ${targets.length} sample${targets.length === 1 ? '' : 's'}`}
          </Button>
        ) : null,
      ]}
    >
      {error ? <Alert type="error" showIcon message={error} style={{ marginBottom: 12 }} /> : null}
      {!completedRefinements.length ? (
        <Alert type="info" showIcon message="At least two completed refinements are needed to propagate a fit recipe." />
      ) : !job ? (
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <Text strong>Source sample</Text>
            <Select
              value={sourceId}
              style={{ width: '100%' }}
              onChange={val => {
                setSourceId(val);
                setTargets(completedRefinements.filter(item => item.task_id !== val).map(item => item.task_id));
              }}
              options={completedRefinements.map(item => ({ value: item.task_id, label: `Task ${item.task_id}: ${labelOf(item)}` }))}
            />
          </label>

          <div>
            <Text strong style={{ display: 'block', marginBottom: 6 }}>Include from source fit</Text>
            <Space wrap size="middle">
              <Checkbox checked={includeControls} onChange={e => setIncludeControls(e.target.checked)}>Refinement controls</Checkbox>
              <Checkbox checked={includeBackground} onChange={e => setIncludeBackground(e.target.checked)}>Background</Checkbox>
              <Checkbox checked={includeRange} onChange={e => setIncludeRange(e.target.checked)}>2θ range and exclusions</Checkbox>
            </Space>
            <div style={{ marginTop: 8 }}>
              <Checkbox checked={autoAdopt} onChange={e => setAutoAdopt(e.target.checked)}>Auto-adopt created versions on targets</Checkbox>
            </div>
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <Text strong>{`Target samples (${targets.length} / ${peerOptions.length})`}</Text>
              <Space size="small">
                <Button type="link" size="small" style={{ padding: 0 }} onClick={() => setTargets(peerOptions.map(i => i.task_id))}>Select all</Button>
                <Button type="link" size="small" style={{ padding: 0 }} onClick={() => setTargets([])}>Clear</Button>
              </Space>
            </div>
            <div style={{ maxHeight: 210, overflowY: 'auto', border: '1px solid var(--dara-border)', borderRadius: 'var(--dara-radius)', padding: '6px 10px' }}>
              {peerOptions.length === 0 ? <Text type="secondary">No other completed refinement tasks in this series.</Text> : (
                <Checkbox.Group
                  value={targets}
                  onChange={setTargets}
                  style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
                >
                  {peerOptions.map(item => (
                    <Checkbox key={item.task_id} value={item.task_id}>
                      {`Task ${item.task_id}: ${labelOf(item)}`}
                    </Checkbox>
                  ))}
                </Checkbox.Group>
              )}
            </div>
          </div>
        </Space>
      ) : (
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <div>
            <Progress percent={job.total ? Math.round((100 * job.completed) / job.total) : 0} status={running ? 'active' : (job.status === 'done' ? 'success' : 'exception')} />
            <Text style={{ fontVariantNumeric: 'tabular-nums' }}>{`${job.completed} / ${job.total} samples finished`}</Text>
          </div>
          <div style={{ maxHeight: 240, overflowY: 'auto', border: '1px solid var(--dara-border)', borderRadius: 'var(--dara-radius)', background: 'var(--dara-surface-sunken)' }}>
            {(job.results || []).map((row, idx) => (
              <div key={row.task_id} style={{
                display: 'grid',
                gridTemplateColumns: '76px minmax(0, 1fr) 88px',
                gap: 8,
                padding: '6px 10px',
                fontSize: 'var(--dara-font-13)',
                borderTop: idx > 0 ? '1px solid var(--dara-border)' : 'none',
                alignItems: 'center',
              }}>
                <span className="dara-num" style={{ textAlign: 'left', fontWeight: 600 }}>{`Task ${row.task_id}`}</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  {row.status === 'done' ? <CrispCheckIcon style={{ color: 'var(--dara-ok)' }} aria-hidden="true" />
                    : row.status === 'failed' ? <CrispCloseIcon style={{ color: 'var(--dara-fail)' }} aria-hidden="true" />
                    : row.status === 'running' ? <LoadingOutlined style={{ color: 'var(--dara-accent)' }} aria-hidden="true" /> : null}
                  {row.status === 'done' ? `v${row.version}${row.reused ? ' (reused)' : ''}` : row.status === 'failed' ? (row.error || 'Failed') : row.status === 'running' ? 'Refining…' : 'Queued'}
                </span>
                <span className="dara-num">{row.rwp != null ? `${Number(row.rwp).toFixed(2)} %` : '—'}</span>
              </div>
            ))}
          </div>
        </Space>
      )}
    </Modal>
  );
}
