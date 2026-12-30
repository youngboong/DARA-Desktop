import React from 'react';
import { Alert, Button, Modal, Progress, Space, Spin, Tag, message } from 'antd';
import { LoadingOutlined } from '@ant-design/icons';
import { CrispCheckIcon, CrispClockIcon, CrispCloseIcon } from './CrispIcons';
import { API } from './QuickRefineProgress';
import { stateLabel } from './resultsList.mjs';
import { errorText } from './exportTable';

const STAGE_DISPLAY = { 'Final candidate refinement': 'Final fit refinement' };
const stageText = data => {
  if (data.status === 'READY') return 'Waiting in queue';
  const stage = stateLabel(data.stage);
  return stage === stateLabel(data.status) ? '' : (STAGE_DISPLAY[stage] || stage);
};
const etaText = seconds => (seconds < 60 ? ', <1 min remaining' : `, ~${Math.round(seconds / 60)} min remaining`);
const COUNTED = {
  'Screening reference phases': ['reference', 'references', 'screened'],
  'Final candidate refinement': ['fit', 'fits', 'refined'],
  'Checking listed phases': ['listed phase', 'listed phases', 'checked'],
  'Refining user-selected phases': ['refinement', 'refinements', 'finished'],
};
const counted = data => {
  const [one, many, verb] = COUNTED[data.stage] || ['step', 'steps', 'done'];
  return { noun: data.total === 1 ? one : many, verb };
};

const FIT_ICON = {
  done: <CrispCheckIcon style={{ color: 'var(--dara-ok)' }} aria-hidden="true" />,
  failed: <CrispCloseIcon style={{ color: 'var(--dara-fail)' }} aria-hidden="true" />,
  running: <LoadingOutlined style={{ color: 'var(--dara-accent)' }} aria-hidden="true" />,
  queued: <CrispClockIcon style={{ color: 'var(--dara-text-hint)' }} aria-hidden="true" />,
};

export function TaskProgress({ taskId, onStatusChange, queuePosition = null }) {
  const [data, setData] = React.useState(null);
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    let timer = null;
    let es = null;
    const controller = new AbortController();

    const applyPayload = body => {
      if (!active) return;
      setData(body);
      setError('');
      onStatusChange?.(body.status);
    };

    const startPolling = () => {
      const poll = async () => {
        try {
          const response = await fetch(`${API}/task/${taskId}/progress`, { signal: controller.signal });
          const body = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : 'AUTRIX could not read the progress of this analysis. Reload the page if this stays.');
          applyPayload(body);
          if (['READY', 'RUNNING', 'CANCELLING'].includes(body.status)) {
            timer = setTimeout(poll, body.status === 'READY' ? 1000 : 2000);
          }
        } catch (e) {
          if (active && !controller.signal.aborted) {
            setError(e instanceof TypeError ? 'The AUTRIX server did not answer. Check that the app is still running; progress updates resume by themselves.' : e.message);
            timer = setTimeout(poll, 4000);
          }
        }
      };
      poll();
    };

    if (typeof window !== 'undefined' && typeof window.EventSource === 'function') {
      try {
        es = new window.EventSource(`${API}/task/${taskId}/progress/stream`);
        es.onmessage = event => {
          try {
            const body = JSON.parse(event.data);
            applyPayload(body);
            if (['COMPLETED', 'FIZZLED', 'CANCELLED'].includes(body.status)) {
              es?.close();
              es = null;
            }
          } catch (_) { /* ignore malformed frame */ }
        };
        es.onerror = () => {
          if (es) { es.close(); es = null; }
          if (active) startPolling();
        };
      } catch (_) {
        startPolling();
      }
    } else {
      startPolling();
    }

    return () => {
      active = false;
      es?.close();
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [taskId, onStatusChange]);

  const queued = data?.status === 'READY';
  const cancel = () => Modal.confirm({
    title: queued ? 'Remove from queue?' : 'Stop analysis?',
    content: queued ? 'Task will be marked cancelled and can be rerun.'
      : 'Terminates active run. Completed fit checkpoints remain downloadable.',
    okText: queued ? 'Remove from queue' : 'Stop analysis',
    cancelText: 'Cancel',
    okButtonProps: { danger: true },
    autoFocusButton: 'cancel',
    async onOk() {
      setBusy(true);
      try {
        const response = await fetch(`${API}/task/${taskId}/cancel`, { method: 'POST' });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : 'The analysis could not be stopped. Try again.');
        setData(previous => ({ ...previous, status: body.status }));
        onStatusChange?.(body.status);
      } catch (e) { message.error(errorText(e)); }
      finally { setBusy(false); }
    },
  });

  const warning = error ? <Alert type="warning" showIcon message={error} style={data ? { marginTop: 8 } : undefined} /> : null;
  if (!data) return warning;
  if (data.status === 'COMPLETED') return null;
  if (data.status === 'CANCELLED' && !(data.total > 0) && !(data.completed_candidates > 0)) return null;
  if (data.status === 'FIZZLED' && !(data.total > 0)) {
    return data.completed_candidates > 0
      ? <p><Button href={`${API}/task/${taskId}/checkpoints`} download>{`Download completed fits (${data.completed_candidates})`}</Button></p>
      : null;
  }

  const liveFits = Array.isArray(data.live_fits) && data.live_fits.length > 0 ? data.live_fits : null;

  return (
    <section aria-label="Analysis progress" className="dara-panel" style={{ padding: 16, border: '1px solid var(--dara-border)', borderRadius: 'var(--dara-radius)', marginBottom: 16 }}>
      <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
        <Space wrap>
          <Tag>{stateLabel(data.status)}</Tag>
          {stageText(data) ? <strong>{stageText(data)}</strong> : null}
          {data.status === 'RUNNING' && !(data.total > 0) ? <Spin size="small" aria-label="Working" /> : null}
          {data.detail ? <span className="dara-num" style={{ fontSize: 'var(--dara-font-13)', color: 'var(--dara-accent)', fontWeight: 600 }}>{data.detail}</span> : null}
          {queued && Number.isFinite(Number(queuePosition)) && queuePosition > 0 ? <span>{`Queue position ${queuePosition}`}</span> : null}
        </Space>
        <Space wrap>
          {data.completed_candidates > 0 ? <Button size="small" href={`${API}/task/${taskId}/checkpoints`} download>{`Download completed fits (${data.completed_candidates})`}</Button> : null}
          {['READY', 'RUNNING', 'CANCELLING'].includes(data.status) ? (
            <Button size="small" danger loading={busy} disabled={data.status === 'CANCELLING'} onClick={cancel}>
              {data.status === 'CANCELLING' ? 'Stopping…' : queued ? 'Remove from queue' : 'Stop analysis'}
            </Button>
          ) : null}
        </Space>
      </Space>

      {data.total > 0 && ['FIZZLED', 'CANCELLED'].includes(data.status) ? (
        <p style={{ margin: '8px 0 0' }}>{`${data.status === 'CANCELLED' ? 'Cancelled' : 'Failed'} after ${data.completed} of ${data.total} ${counted(data).noun}.`}</p>
      ) : null}
      {data.total > 0 && !['FIZZLED', 'CANCELLED'].includes(data.status) ? (
        <div style={{ marginTop: 8 }}>
          <Progress percent={Math.round((100 * data.completed) / data.total)} status={data.status === 'RUNNING' ? 'active' : 'normal'} showInfo={false} strokeColor="var(--dara-accent)" />
          <p style={{ margin: '4px 0 0', fontSize: 'var(--dara-font-13)', fontVariantNumeric: 'tabular-nums' }}>
            {`${data.completed} / ${data.total} ${counted(data).noun} ${counted(data).verb}`}
            {data.status === 'RUNNING' && Number.isFinite(data.eta_s) ? etaText(data.eta_s) : ''}
          </p>
        </div>
      ) : null}

      {liveFits ? (
        <div aria-label="Candidate refinement progress" style={{ marginTop: 12, border: '1px solid var(--dara-border)', borderRadius: 'var(--dara-radius)', background: 'var(--dara-surface-sunken)' }}>
          {liveFits.map((fit, idx) => (
            <div key={fit.index} style={{
              display: 'grid',
              gridTemplateColumns: '42px minmax(0, 1fr) 92px 84px',
              gap: 8,
              alignItems: 'center',
              padding: '6px 10px',
              fontSize: 'var(--dara-font-13)',
              borderTop: idx > 0 ? '1px solid var(--dara-border)' : 'none',
            }}>
              <span className="dara-num" style={{ textAlign: 'left', color: 'var(--dara-text-secondary)', fontWeight: 600 }}>{`C${fit.index}`}</span>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {(fit.phases || []).length ? fit.phases.join(' + ') : `Candidate ${fit.index}`}
              </span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: 'var(--dara-text-secondary)', fontSize: 'var(--dara-font-12)' }}>
                {FIT_ICON[fit.status] || FIT_ICON.queued}
                {fit.status === 'done' ? 'Done' : fit.status === 'running' ? 'Refining' : fit.status === 'failed' ? 'Failed' : 'Queued'}
              </span>
              <span className="dara-num" style={{ fontWeight: fit.rwp != null ? 600 : 400, color: fit.rwp != null ? 'var(--dara-text)' : 'var(--dara-text-hint)' }}>
                {fit.rwp != null ? `${Number(fit.rwp).toFixed(2)} %` : '—'}
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {warning}
    </section>
  );
}

export default TaskProgress;
