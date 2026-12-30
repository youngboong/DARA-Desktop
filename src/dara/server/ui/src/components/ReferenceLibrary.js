import React from 'react';
import { Alert, Button, Form, Input, message, Modal, Popconfirm, Select, Space, Table, Tag, Tooltip } from 'antd';
import { DeleteOutlined, SearchOutlined, UploadOutlined } from '@ant-design/icons';
import { CrispQuestionIcon, CrispWarningIcon } from './CrispIcons';
import { libraryOptionText, mpKeyTag, responseDetailText, uploadLibraryCifs, validationText } from './libraryHelpers.mjs';
import { HelpButton } from './ConfidenceViews';
import UploadButton from './UploadButton';
import { failureText } from './versions.mjs';
import useOpenFocus from './useOpenFocus';

export { uploadLibraryCifs };

const API = process.env.NODE_ENV === 'production' ? '/api' : 'http://localhost:8001/api';

/** Load the reference CIF library. ``available`` stays false when the endpoint is absent. */
export function useReferenceLibrary() {
  const [items, setItems] = React.useState([]);
  const [available, setAvailable] = React.useState(false);
  const reload = React.useCallback(() => fetch(`${API}/reference-cifs`)
    .then(response => response.ok ? response.json() : Promise.reject(new Error('unavailable')))
    .then(body => {
      const next = Array.isArray(body.items) ? body.items : [];
      setItems(next);
      setAvailable(true);
      return next;
    })
    .catch(() => { setItems([]); setAvailable(false); return []; }), []);
  React.useEffect(() => { reload(); }, [reload]);
  return { items, available, reload };
}

function WarningMark({ validation }) {
  if (!validation?.length) return null;
  return <Tooltip title={<div style={{ whiteSpace: 'pre-line' }}>{validationText(validation)}</div>}>
    <CrispWarningIcon style={{ color: 'var(--dara-review)', marginLeft: 6 }} aria-label="Validation warnings" />
  </Tooltip>;
}

const matchesQuery = (item, query) => {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [item.filename, item.formula, item.note, item.spacegroup_number != null ? String(item.spacegroup_number) : '']
    .some(field => String(field || '').toLowerCase().includes(q));
};

function LibraryManager({ library, open, onClose, onAdded, onDeleted = null }) {
  const noteField = React.useRef(null);
  useOpenFocus(open, noteField); // the dialog opens on its first field
  const [note, setNote] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const { reload } = library;

  // Entries can change on the server (another tab, a manual edit); refresh whenever the dialog opens.
  React.useEffect(() => {
    if (open) {
      setError('');
      reload();
    }
  }, [open, reload]);

  const upload = async files => {
    setBusy(true);
    setError('');
    try {
      const result = await uploadLibraryCifs(files, { note });
      if (result.ids.length) {
        try {
          setNote('');
          await library.reload();
          onAdded?.(result.ids);
          if (result.reused.length && !result.added.length) {
            message.info(`${result.reused.length === 1 ? 'CIF already in library; selected.' : `${result.reused.length} CIFs already in library; selected.`}`);
          }
        } catch (e) {
          console.error('Post-upload refresh failed (the upload itself succeeded):', e);
        }
      }
      if (result.errors.length) {
        setError(result.errors.map(item => `${item.filename}: ${item.message}`).join('\n'));
      }
    } catch (e) {
      setError(failureText(e, 'The CIF could not be added to the library. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async id => {
    setError('');
    try {
      const response = await fetch(`${API}/reference-cifs/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(await responseDetailText(response));
    } catch (e) {
      setError(failureText(e, 'The CIF could not be removed from the library. Try again.'));
      return;
    }
    // Deleted on the server; a follow-up UI problem must not look like a failed delete.
    onDeleted?.(id);
    try {
      await library.reload();
    } catch (e) {
      console.error('Post-delete refresh failed (the delete itself succeeded):', e);
    }
  };

  const filteredItems = library.items.filter(item => matchesQuery(item, query));

  return <Modal title="Reference CIF library" open={open} onCancel={onClose} footer={null} width={900}>
    {error ? <Alert type="error" showIcon closable message={<div style={{ whiteSpace: 'pre-line' }}>{error}</div>} onClose={() => setError('')} style={{ marginBottom: 12 }} /> : null}
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12 }}>
      <Space wrap>
        <Input ref={noteField} placeholder="Note (optional)" value={note} onChange={event => setNote(event.target.value)} style={{ width: 240 }} maxLength={200} aria-label="Library note" />
        <UploadButton multiple accept=".cif" showUploadList={false} fileList={[]}
          beforeUpload={(file, fileList) => { if (file === (fileList?.[0] ?? file)) upload(fileList?.length ? fileList : [file]); return false; }}
          disabled={busy} loading={busy} icon={<UploadOutlined aria-hidden="true" />}>Add CIF to library</UploadButton>
      </Space>
      <Input allowClear prefix={<SearchOutlined aria-hidden="true" />} placeholder="Filter by formula, file, or note"
        value={query} onChange={event => setQuery(event.target.value)} style={{ width: 240 }} aria-label="Filter library CIFs" />
    </div>
    <Table size="small" rowKey="id" dataSource={filteredItems} pagination={{ pageSize: 8, hideOnSinglePage: true }} scroll={{ x: 760 }}
      locale={{ emptyText: query.trim() ? 'No matching CIFs.' : 'No CIFs yet.' }}
      columns={[
        { title: 'Formula', dataIndex: 'formula', render: value => value || '—' },
        { title: 'SG', dataIndex: 'spacegroup_number', render: value => value ?? '—' },
        { title: 'File', dataIndex: 'filename' },
        { title: 'Added', dataIndex: 'added_at', render: value => value ? String(value).slice(0, 16).replace('T', ' ') : '—' },
        { title: 'Note', dataIndex: 'note', render: value => value || '—' },
        { title: 'Warnings', dataIndex: 'validation', render: validation => validation?.length
          ? <Tooltip title={<div style={{ whiteSpace: 'pre-line' }}>{validationText(validation)}</div>}><Tag color="orange">{validation.length}</Tag></Tooltip>
          : '—' },
        { title: '', key: 'delete', render: (_, row) => <Popconfirm title="Remove this CIF from the library?" okText="Delete" okButtonProps={{ danger: true }} cancelText="Cancel" onConfirm={() => remove(row.id)}>
          <Button size="small" danger icon={<DeleteOutlined aria-hidden="true" />} aria-label={`Delete ${row.filename}`}>Delete</Button>
        </Popconfirm> },
      ]} />
  </Modal>;
}

const LIBRARY_HELP = 'Reference structures stored in AUTRIX; they are used together with the databases above.';

/** Form item that picks library CIFs; renders nothing when the library API is absent. */
export function ReferenceLibraryField({ library, onAdded = null }) {
  const [managing, setManaging] = React.useState(false);
  const [adding, setAdding] = React.useState(false);
  const form = Form.useFormInstance();
  const pruneMissing = React.useCallback(nextItems => {
    if (!form) return;
    const current = form.getFieldValue('library_cif_ids');
    if (!Array.isArray(current) || !current.length) return;
    const valid = new Set((nextItems || []).map(item => item.id));
    const kept = current.filter(id => valid.has(id));
    if (kept.length !== current.length) form.setFieldsValue({ library_cif_ids: kept });
  }, [form]);
  React.useEffect(() => {
    if (library.available) pruneMissing(library.items);
  }, [library.available, library.items, pruneMissing]);
  if (!library.available) return null;

  const removeSelected = id => {
    if (!form) return;
    const current = form.getFieldValue('library_cif_ids');
    if (!Array.isArray(current) || !current.includes(id)) return;
    form.setFieldsValue({ library_cif_ids: current.filter(item => item !== id) });
  };

  const selectAdded = ids => {
    if (!ids?.length) return;
    if (form) {
      const current = form.getFieldValue('library_cif_ids') || [];
      form.setFieldsValue({ library_cif_ids: Array.from(new Set([...current, ...ids])) });
    }
    onAdded?.(ids);
  };

  const quickAdd = async files => {
    setAdding(true);
    try {
      const result = await uploadLibraryCifs(files);
      if (result.ids.length) {
        await library.reload();
        selectAdded(result.ids);
      }
      if (result.errors.length) {
        message.error(result.errors.map(item => `${item.filename}: ${item.message}`).join('; '));
      }
    } finally {
      setAdding(false);
    }
  };

  return <>
    {/* The help is a named button that the keyboard reaches, as the other fields' help on the Submit form. */}
    <Form.Item label="Reference library CIFs" tooltip={{ title: null,
      icon: <HelpButton label="Help: Reference library CIFs" text={LIBRARY_HELP} id="dara-help-reference-library-cifs"
        icon={<CrispQuestionIcon aria-hidden="true" />} /> }}>
      <div style={{ display: 'flex', gap: 8, width: '100%' }}>
        <Form.Item name="library_cif_ids" noStyle>
          <Select mode="multiple" allowClear style={{ flex: '1 1 0', minWidth: 0 }} placeholder="Select library CIFs" aria-label="Reference library CIFs"
            onDropdownVisibleChange={visible => { if (visible) library.reload(); }}
            filterOption={(input, option) => String(option?.text || '').toLowerCase().includes(input.toLowerCase())}
            options={library.items.map(item => ({
              value: item.id,
              text: libraryOptionText(item),
              label: <span>{libraryOptionText(item)}<WarningMark validation={item.validation} /></span>,
            }))} />
        </Form.Item>
        <UploadButton multiple accept=".cif" showUploadList={false} fileList={[]}
          beforeUpload={(file, fileList) => { if (file === (fileList?.[0] ?? file)) quickAdd(fileList?.length ? fileList : [file]); return false; }}
          disabled={adding} loading={adding} icon={<UploadOutlined aria-hidden="true" />}>Add CIF…</UploadButton>
        <Button onClick={() => setManaging(true)}>Manage…</Button>
      </div>
    </Form.Item>
    <LibraryManager library={library} open={managing} onClose={() => setManaging(false)} onAdded={selectAdded} onDeleted={removeSelected} />
  </>;
}

/** Dialog to view, paste/save, or remove the Materials Project API key. */
export function MpKeyDialog({ open, onClose, onSaved = null, afterClose = undefined }) {
  const inputRef = React.useRef(null);
  useOpenFocus(open, inputRef);
  const [status, setStatus] = React.useState(null);
  const [apiKey, setApiKey] = React.useState('');
  const [error, setError] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [removing, setRemoving] = React.useState(false);

  React.useEffect(() => {
    if (!open) return undefined;
    let active = true;
    setApiKey('');
    setError('');
    fetch(`${API}/mp-key/status`)
      .then(response => (response.ok ? response.json() : null))
      .then(data => { if (active && data) setStatus(data); })
      .catch(() => {});
    return () => { active = false; };
  }, [open]);

  const notifyChanged = data => {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('dara-mp-key-changed'));
    onSaved?.(data);
    onClose?.();
  };

  const save = async () => {
    const trimmed = apiKey.trim();
    if (!trimmed) {
      setError('Paste your Materials Project API key.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const response = await fetch(`${API}/mp-key`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_key: trimmed }),
      });
      if (!response.ok) {
        setError(await responseDetailText(response));
        return;
      }
      const data = await response.json();
      setStatus(data);
      setApiKey('');
      if (data.valid === true) message.success('Materials Project API key saved and verified.');
      else message.info('Materials Project API key saved (could not verify online).');
      notifyChanged(data);
    } catch (err) {
      setError(failureText(err, 'Could not save the Materials Project API key. Try again.'));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    setRemoving(true);
    setError('');
    try {
      const response = await fetch(`${API}/mp-key`, { method: 'DELETE' });
      if (!response.ok) {
        setError(await responseDetailText(response));
        return;
      }
      const data = await response.json();
      setStatus(data);
      setApiKey('');
      message.success('Materials Project API key removed.');
      notifyChanged(data);
    } catch (err) {
      setError(failureText(err, 'Could not remove the Materials Project API key. Try again.'));
    } finally {
      setRemoving(false);
    }
  };

  const tag = mpKeyTag(status);
  const busy = saving || removing;
  return (
    <Modal
      title="Materials Project API key"
      open={open}
      onCancel={() => { if (!busy) onClose?.(); }}
      afterClose={afterClose}
      width={480}
      footer={[
        status?.configured ? (
          <Button key="remove" danger loading={removing} disabled={saving} onClick={remove} style={{ float: 'left' }}>
            Remove key
          </Button>
        ) : null,
        <Button key="cancel" disabled={busy} onClick={() => onClose?.()}>Cancel</Button>,
        <Button key="save" type="primary" loading={saving} disabled={removing || !apiKey.trim()} onClick={save}>
          Save key
        </Button>,
      ].filter(Boolean)}
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        {tag ? (
          <div>
            <Tag color={tag.color}>{tag.text}</Tag>
            {status?.error && status?.valid === false ? <span style={{ color: 'var(--dara-fail)', fontSize: 'var(--dara-font-12)' }}>{status.error}</span> : null}
          </div>
        ) : null}
        <p style={{ margin: 0, color: 'var(--dara-text-secondary)', fontSize: 'var(--dara-font-13)' }}>
          Paste your Materials Project API key to include MP structures in phase searches.{' '}
          Get a free key at <a href="https://materialsproject.org/api" target="_blank" rel="noreferrer">materialsproject.org/api</a>.
        </p>
        <Input.Password
          ref={inputRef}
          aria-label="Materials Project API key"
          placeholder={status?.configured ? 'Paste a new API key to replace the saved one' : 'Paste your Materials Project API key'}
          value={apiKey}
          onChange={event => setApiKey(event.target.value)}
          onPressEnter={() => { if (!busy && apiKey.trim()) save(); }}
          autoComplete="off"
          disabled={busy}
        />
        {error ? <Alert type="error" showIcon message={error} /> : null}
      </Space>
    </Modal>
  );
}

/** Materials Project key status tag with Set key… / Change and Re-check; renders nothing on failure. */
export function MpKeyStatus() {
  const [status, setStatus] = React.useState(null);
  const [checking, setChecking] = React.useState(false);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const load = React.useCallback(refresh => {
    setChecking(true);
    return fetch(`${API}/mp-key/status${refresh ? '?refresh=true' : ''}`)
      .then(response => response.ok ? response.json() : Promise.reject(new Error('unavailable')))
      .then(setStatus)
      .catch(() => setStatus(null))
      .finally(() => setChecking(false));
  }, []);
  React.useEffect(() => {
    load(false);
    const onChanged = () => load(false);
    window.addEventListener('dara-mp-key-changed', onChanged);
    return () => window.removeEventListener('dara-mp-key-changed', onChanged);
  }, [load]);
  const tag = mpKeyTag(status);
  if (!tag) return null;
  return <span style={{ whiteSpace: 'nowrap' }}>
    <Tooltip title={tag.tooltip}>
      <Tag color={tag.color} style={{ marginRight: 4 }}>{tag.text}</Tag>
    </Tooltip>
    <Button type="link" size="small" onClick={() => setDialogOpen(true)}>
      {status?.configured ? 'Change' : 'Set key…'}
    </Button>
    {status?.configured ? (
      <Button type="link" size="small" loading={checking} onClick={() => load(true)}>Re-check</Button>
    ) : null}
    <MpKeyDialog open={dialogOpen} onClose={() => setDialogOpen(false)} onSaved={next => { if (next) setStatus(next); }} />
  </span>;
}
