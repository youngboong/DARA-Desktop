import React, { useEffect, useRef, useState } from 'react';
import { CheckCircleOutlined } from '@ant-design/icons';
import { Alert, Button, Descriptions, Input, Modal, Progress, Space, Spin, Typography } from 'antd';
import {
  jobOutcome, parseElements, phaseLabel, progressPercent, progressText, remainingRows,
} from './structureLibrary.mjs';

const URL = process.env.NODE_ENV === 'production' ? '/api' : 'http://localhost:8001/api';

/** What a download still has to do, or that everything is already on this computer. */
function RemainingLines({ remaining }) {
  const rows = remainingRows(remaining);
  if (rows === null) {
    return (
      <Typography.Text>
        <CheckCircleOutlined style={{ color: 'var(--dara-ok)', marginRight: 8 }} />Up to date
      </Typography.Text>
    );
  }
  if (!rows.length) return null;
  return (
    <Descriptions size="small" column={1} bordered>
      {rows.map(([label, value]) => <Descriptions.Item key={label} label={label}>{value}</Descriptions.Item>)}
    </Descriptions>
  );
}

/** "Structure library" button and modal: pre-download pack structures for offline use. */
export default function StructureLibrary() {
  const [open, setOpen] = useState(false);
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState(null);
  const [customText, setCustomText] = useState('');
  const [job, setJob] = useState(null);
  const custom = parseElements(customText);
  // The poll below outlives renders: it reads the elements typed now, not those at its start.
  const customRef = useRef(custom);
  customRef.current = custom;

  const load = (elements = []) => fetch(`${URL}/structure-library${elements.length ? `?elements=${elements.join(',')}` : ''}`)
    .then(response => response.json().then(data => (response.ok ? data : Promise.reject(new Error(data.detail || 'Unavailable')))))
    .then(data => { setOverview(data); setJob(data.job); setError(null); })
    .catch(reason => setError(String(reason.message || reason)));

  useEffect(() => { if (open) load(); }, [open]);

  // While a download runs, poll its progress (the job lives on the server: a refresh shows it again).
  useEffect(() => {
    if (!open || !job?.running) return undefined;
    const timer = setInterval(() => {
      fetch(`${URL}/structure-library/progress`).then(response => response.json()).then(data => {
        setJob(data.job);
        if (!data.job?.running) load(customRef.current);
      }).catch(() => {});
    }, 1500);
    return () => clearInterval(timer);
  }, [open, job?.running]);

  const post = (path, body) => fetch(`${URL}/structure-library/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
  }).then(response => response.json().then(data => (response.ok ? data : Promise.reject(new Error(data.detail || 'Failed')))))
    .then(data => { setJob(data.job); setError(null); })
    .catch(reason => setError(String(reason.message || reason)));

  const pack = overview?.packs?.[0];
  // the shown custom estimate is for the typed elements and says nothing is left to fetch
  const customUpToDate = overview?.custom?.remaining?.count === 0
    && [...custom].sort().join(' ') === overview.custom.elements.join(' ');
  const running = Boolean(job?.running);
  const line = job?.last;
  const percent = progressPercent(line);
  const outcome = jobOutcome(job);
  return (
    <>
      <Button type="link" size="small" onClick={() => setOpen(true)} style={{ padding: 0 }}>Structure library</Button>
      <Modal title="Structure library" open={open} onCancel={() => setOpen(false)} footer={null} width={640}>
        <Space direction="vertical" style={{ width: '100%' }} size={12}>
          {error ? <Alert type="error" showIcon message={error} /> : null}
          {!overview && !error ? <Spin /> : null}
          {overview && !overview.mp_configured ? (
            <Alert type="warning" showIcon message="Materials Project is not configured: only COD structures can be downloaded." />
          ) : null}
          {pack ? (
            <>
              <Typography.Text strong>{pack.name}</Typography.Text>
              <Typography.Text type="secondary">{pack.elements.join(' ')}</Typography.Text>
              <RemainingLines remaining={pack.remaining} />
              {pack.remaining?.count ? (
                <Button type="primary" disabled={running} onClick={() => post('download', { packs: [pack.id] })}>Download</Button>
              ) : null}
            </>
          ) : null}
          {overview ? (
            <>
              <Typography.Text strong>Custom elements</Typography.Text>
              <Space.Compact style={{ width: '100%' }}>
                <Input placeholder="e.g. Li Co Ni Mn O" value={customText} onChange={event => setCustomText(event.target.value)}
                  onPressEnter={() => custom.length && load(custom)} aria-label="Custom elements" />
                <Button disabled={!custom.length} onClick={() => load(custom)}>Estimate</Button>
                <Button disabled={!custom.length || running || customUpToDate} onClick={() => post('download', { elements: custom })}>Download</Button>
              </Space.Compact>
              {overview.custom ? <RemainingLines remaining={overview.custom.remaining} /> : null}
            </>
          ) : null}
          {running || outcome ? (
            <div>
              {running ? (
                <>
                  <Typography.Text>{phaseLabel(line?.phase)}</Typography.Text>
                  <Progress percent={percent ?? 0} status={job.cancelling ? 'exception' : 'active'} />
                  <Typography.Text type="secondary">{progressText(line)}</Typography.Text>
                  <div style={{ marginTop: 8 }}>
                    <Button danger disabled={job.cancelling} onClick={() => post('cancel')}>
                      {job.cancelling ? 'Stopping...' : 'Cancel'}
                    </Button>
                  </div>
                </>
              ) : <Alert type={outcome.type} showIcon message={outcome.text} />}
            </div>
          ) : null}
        </Space>
      </Modal>
    </>
  );
}
