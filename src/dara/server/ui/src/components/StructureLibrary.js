import React, { useEffect, useRef, useState } from 'react';
import { CheckCircleOutlined } from '@ant-design/icons';
import { Alert, Button, Descriptions, Input, Modal, Progress, Space, Spin, Typography } from 'antd';
import {
  jobOutcome, phaseLabel, progressPercent, progressText, remainingRows,
} from './structureLibrary.mjs';
import { checkElements } from './submitHelpers.mjs';
import { failureText } from './versions.mjs';

const URL = process.env.NODE_ENV === 'production' ? '/api' : 'http://localhost:8001/api';

/** What a download still has to do, or that everything is already on this computer. */
function RemainingLines({ remaining }) {
  const rows = remainingRows(remaining);
  if (rows === null) {
    return (
      <Typography.Text>
        <CheckCircleOutlined aria-hidden="true" style={{ color: 'var(--dara-ok)', marginRight: 8 }} />Up to date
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

/** Standalone modal for downloading structure packs or custom element sets for offline use. */
export function StructureLibraryModal({ open, onClose, afterClose = undefined }) {
  const [overview, setOverview] = useState(null);
  const [error, setError] = useState(null);
  const [customText, setCustomText] = useState('');
  const [job, setJob] = useState(null);
  const customCheck = checkElements(customText);
  const custom = customCheck.symbols;
  const customError = customText.trim() ? customCheck.error : null;
  // The poll below outlives renders: it reads the elements typed now, not those at its start.
  const customRef = useRef(custom);
  customRef.current = custom;

  const load = (elements = []) => fetch(`${URL}/structure-library${elements.length ? `?elements=${elements.join(',')}` : ''}`)
    .then(response => response.json().then(data => (response.ok ? data : Promise.reject(new Error(typeof data.detail === 'string' ? data.detail : '')))))
    .then(data => { setOverview(data); setJob(data.job); setError(null); })
    .catch(reason => setError(`Could not read the structure library: ${failureText(reason)}`));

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
  }).then(response => response.json().then(data => (response.ok ? data : Promise.reject(new Error(typeof data.detail === 'string' ? data.detail : '')))))
    .then(data => { setJob(data.job); setError(null); })
    .catch(reason => setError(`${path === 'cancel' ? 'Could not stop the download' : 'Could not start the download'}: ${failureText(reason)}`));

  const packs = overview?.packs || [];
  // the shown custom estimate is for the typed elements and says nothing is left to fetch
  const customUpToDate = overview?.custom?.remaining?.count === 0
    && [...custom].sort().join(' ') === overview.custom.elements.join(' ');
  const running = Boolean(job?.running);
  const line = job?.last;
  const percent = progressPercent(line);
  const outcome = jobOutcome(job);
  return (
    <Modal title="Structure library" open={open} onCancel={onClose} afterClose={afterClose} footer={null} width={640}
      centered bodyStyle={{ maxHeight: 'calc(100vh - 180px)', overflowY: 'auto' }}>
      <Space direction="vertical" style={{ width: '100%' }} size={12}>
        {error ? <Alert type="error" showIcon message={error} /> : null}
        {!overview && !error ? <Spin /> : null}
        {overview && !overview.mp_configured ? (
          <Alert type="warning" showIcon message="Materials Project is not configured: only COD structures can be downloaded." />
        ) : null}
        {packs.map(pack => (
          <div key={pack.id} style={{ padding: 12, border: '1px solid var(--dara-border)', borderRadius: 'var(--dara-radius)' }}>
            <Space direction="vertical" style={{ width: '100%' }} size={8}>
              <Typography.Text strong>{pack.name}</Typography.Text>
              <Typography.Text type="secondary">
                {pack.id === 'essentials'
                  ? `Pure elements, binary oxides, hydroxides & carbonates across ${pack.elements.length} elements (COD)`
                  : pack.elements.join(' ')}
              </Typography.Text>
              <RemainingLines remaining={pack.remaining} />
              {pack.remaining?.count ? (
                <Button type={pack.id === 'essentials' ? 'primary' : 'default'} disabled={running}
                  onClick={() => post('download', { packs: [pack.id], ...(pack.id === 'essentials' || !overview?.mp_configured ? { sources: ['cod'] } : {}) })}>
                  Download
                </Button>
              ) : null}
            </Space>
          </div>
        ))}
        {overview ? (
          <>
            <Typography.Text strong>Custom elements</Typography.Text>
            <Space.Compact style={{ width: '100%' }}>
              <Input placeholder="e.g. Li Co Ni Mn O" value={customText} onChange={event => setCustomText(event.target.value)}
                onPressEnter={() => { if (custom.length && !customError) load(custom); }} aria-label="Custom elements" />
              <Button disabled={!custom.length || Boolean(customError)} onClick={() => load(custom)}>Estimate</Button>
              <Button disabled={!custom.length || Boolean(customError) || running || customUpToDate}
                onClick={() => post('download', { elements: custom, ...(!overview?.mp_configured ? { sources: ['cod'] } : {}) })}>Download</Button>
            </Space.Compact>
            {customError ? <div role="alert" style={{ color: 'var(--dara-review)', fontSize: 'var(--dara-font-12)' }}>{customError}</div> : null}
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
                    {job.cancelling ? 'Stopping…' : 'Cancel'}
                  </Button>
                </div>
              </>
            ) : <Alert type={outcome.type} showIcon message={outcome.text} />}
          </div>
        ) : null}
      </Space>
    </Modal>
  );
}

/** "Structure library" button and modal: pre-download pack structures for offline use. */
export function StructureLibraryButton({ children = 'Structure library', ...buttonProps }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="link" size="small" onClick={() => setOpen(true)} style={{ padding: 0 }} {...buttonProps}>{children}</Button>
      <StructureLibraryModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}

export default function StructureLibrary() {
  return <StructureLibraryButton />;
}
