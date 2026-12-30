import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Descriptions, Modal, Progress, Space, Typography } from 'antd';
import { isBusy, plainNotes, refusal, updateStateText } from './appUpdate.mjs';
import { SERVER_DOWN as NO_ANSWER } from './versions.mjs';

const URL = process.env.NODE_ENV === 'production' ? '/api' : 'http://localhost:8001/api';

/** The in-app update dialog (opened from the header): what is new, then download, verify, install. */
export default function UpdateDialog({
  open, onClose, status, onStatus, afterClose, refreshOnOpen = false, autoInstall = false,
}) {
  const [refused, setRefused] = useState(null);
  const [starting, setStarting] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false); // the check failed (not the install): Retry checks again
  const openRef = useRef(open);
  openRef.current = open;
  const busy = isBusy(status);

  const install = force => {
    setCheckFailed(false);
    setRefused(null);
    setStarting(true);
    fetch(`${URL}/update/install${force ? '?force=1' : ''}`, { method: 'POST' })
      .then(response => response.json().then(body => (response.ok ? onStatus(body) : setRefused(refusal(body)))))
      .catch(() => setRefused({ message: NO_ANSWER, force: false }))
      .finally(() => setStarting(false));
  };

  // Ask GitHub again when explicitly requested or when no available update is cached yet; keep known details if a manual re-check fails.
  const check = (shouldInstall = false) => {
    const prev = status;
    setCheckFailed(false);
    onStatus({ ...(prev || {}), state: 'checking', error: null });
    fetch(`${URL}/update?refresh=1`)
      .then(response => (response.ok ? response.json() : Promise.reject(new Error())))
      .then(next => {
        if (!next?.available && next?.error && prev?.available) {
          setCheckFailed(true);
          onStatus({ ...prev, state: 'error', error: next.error });
          return;
        }
        onStatus(next);
        if (openRef.current && shouldInstall && next?.packaged && next?.available && !isBusy(next)) {
          install(false);
        }
      })
      .catch(() => {
        setCheckFailed(true);
        onStatus({ ...(prev || {}), state: 'error', error: NO_ANSWER });
      });
  };
  useEffect(() => {
    if (!open) return;
    setRefused(null);
    if (!busy && (refreshOnOpen || !status?.available)) check(autoInstall);
    else if (!busy && autoInstall && status?.packaged && status?.available) install(false);
  }, [open]);  // eslint-disable-line react-hooks/exhaustive-deps

  // The download runs on the server; follow it until DARA closes for the installer.
  useEffect(() => {
    if (!open || !busy) return undefined;
    const timer = setInterval(() => {
      fetch(`${URL}/update`).then(response => response.json()).then(onStatus).catch(() => {});
    }, 1000);
    return () => clearInterval(timer);
  }, [open, busy]);  // eslint-disable-line react-hooks/exhaustive-deps

  // A button that goes away (Retry, Update now) while it has the focus would leave the keyboard on the page
  // behind the dialog: the focus waits on Close instead.
  useEffect(() => {
    if (open && document.activeElement === document.body) document.querySelector('.dara-update-dialog .ant-modal-close')?.focus();
  });

  const failed = status?.state === 'error';
  const checking = status?.state === 'checking';
  const offer = Boolean(status?.packaged && status.available);
  const published = status?.published_at ? String(status.published_at).slice(0, 10) : null;
  const notes = plainNotes(status?.notes);
  const actions = [];
  if (offer && !busy && !checking) {
    actions.push(
      <Button key="install" type={refused ? 'default' : 'primary'} loading={starting}
        onClick={() => (checkFailed ? check(autoInstall) : install(false))}>
        {failed || refused ? 'Retry' : 'Update now'}
      </Button>,
    );
    if (refused?.force) {
      actions.push(<Button key="force" disabled={starting} onClick={() => install(true)}>Update anyway</Button>);
    }
  } else if (!offer && !busy && !checking && (checkFailed || status?.error)) {
    actions.push(<Button key="retry" type="primary" onClick={() => check(autoInstall)}>Retry</Button>);
  }
  return (
    <Modal title="Update AUTRIX" open={open} onCancel={onClose} afterClose={afterClose} wrapClassName="dara-update-dialog"
      footer={[<Button key="close" onClick={onClose}>{busy ? 'Hide' : 'Close'}</Button>, ...actions]}
      width={560} maskClosable={!busy}>
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        {offer ? (
          <>
            <Descriptions size="small" column={1} bordered labelStyle={{ width: 140 }}>
              <Descriptions.Item label="Installed">{status.current}</Descriptions.Item>
              <Descriptions.Item label="New version">{status.latest}</Descriptions.Item>
              {published ? <Descriptions.Item label="Released">{published}</Descriptions.Item> : null}
              {status.size_mb ? <Descriptions.Item label="Download">{`${status.size_mb} MB`}</Descriptions.Item> : null}
            </Descriptions>
            {/* Release notes are untrusted text: shown as text, never as HTML. */}
            {notes ? <pre className="dara-update-notes">{notes}</pre> : null}
          </>
        ) : null}
        {busy || checking || !offer ? (
          <Typography.Text type={!offer && !busy ? 'secondary' : undefined}>{updateStateText(status)}</Typography.Text>
        ) : null}
        {/* The line above carries the figure/stage; the bar shows active progress across downloading, verifying, installing. */}
        {busy ? <Progress percent={status?.state === 'downloading' ? (status.progress ?? 0) : 100} status="active" showInfo={false} /> : null}
        {failed && offer ? <Alert type="error" showIcon message={status.error} /> : null}
        {refused ? <Alert type="warning" showIcon message={refused.message} /> : null}
      </Space>
    </Modal>
  );
}
