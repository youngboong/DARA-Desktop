import React from 'react';
import { navigate } from 'gatsby';
import { Alert, Button, Input, message, Modal, Space, Table, Tag, Tooltip, Typography } from 'antd';
import { EditOutlined, SaveOutlined } from '@ant-design/icons';
import { readRemembered, runAfterSuccess } from './submitHelpers.mjs';
import { API, NOT_AVAILABLE, postJson, requestJson } from './QuickRefineProgress';
import { selectionQuery, withHkl } from './confidence.mjs';
import { databaseIdOf, displayFormula, failureText, retryChangeLines, selectedPhasesRequest } from './versions.mjs';
import { setLeaveGuard } from './leaveGuard.mjs';

async function responseJson(response) {
  const body = await response.json();
  if (!response.ok) throw new Error(typeof body.detail === 'string' ? body.detail : `Request failed (HTTP ${response.status}).`);
  return body;
}

/**
 * The task's review: the adopted fit (`selection`) and the lab notes. `save(choice, {notes, done})`
 * stores `choice` with `notes` (default: the notes as typed) and toasts `done`; `saveNotes()` stores
 * the typed notes and keeps the adoption.
 */
export function useTaskReview(taskId) {
  const [saved, setSaved] = React.useState({ selection: null, notes: '' });
  const [selection, setSelection] = React.useState(null);
  const [notes, setNotes] = React.useState('');
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState('');
  React.useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    fetch(`${API}/task/${taskId}/review`, { signal: controller.signal })
      .then(responseJson).then(body => {
        setSaved(body); setSelection(body.selection); setNotes(body.notes); setError('');
      }).catch(e => { if (e.name !== 'AbortError') setError(`Could not load the lab notes: ${failureText(e)}`); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [taskId]);
  const save = async (choice = selection, { notes: text = notes, done = null } = {}) => {
    setSaving(true);
    try {
      const body = await responseJson(await fetch(`${API}/task/${taskId}/review`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        // The adopter is the user name remembered by the Submit form (the one "My tasks" uses), if any.
        body: JSON.stringify({ selection: choice, notes: text, adopted_by: String(readRemembered(window.localStorage)?.fields?.user || '').trim() || null }),
      }));
      // Already saved on the server; UI follow-up problems must not look like a failed save.
      runAfterSuccess([
        () => setSaved(body), () => setSelection(body.selection), () => setError(''),
        () => message.success(done || ((choice ?? null) === (saved.selection ?? null) ? 'Lab notes saved.' : 'Review saved.')),
      ]);
      return true;
    } catch (e) { message.error(`Not saved: ${failureText(e)}`); return false; }
    finally { setSaving(false); }
  };
  const saveNotes = () => save(saved.selection ?? null, { done: 'Lab notes saved.' });
  const dirty = selection !== saved.selection || notes !== saved.notes;
  // Unsaved notes: the browser asks before the page is reloaded or closed, the app before an in-app link leaves it.
  React.useEffect(() => {
    if (!dirty) return undefined;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    const unguard = setLeaveGuard(() => 'Lab notes are not saved.');
    return () => { window.removeEventListener('beforeunload', warn); unguard(); };
  }, [dirty]);
  return { saved, selection, setSelection, notes, setNotes, loading, saving, error, save, saveNotes, dirty };
}

/** Download the printable HTML report of `selection` (undefined = the saved adopted choice). */
/**
 * Downloads the report: `format` 'bundle' = one ZIP with the PDF and an editable Word file,
 * 'html' = the HTML page. The file name is the server's.
 */
export async function downloadReport(taskId, selection, format = 'bundle', hkl = false) {
  const bundle = format === 'bundle';
  const hide = message.loading(bundle ? 'Generating PDF + DOCX report…' : 'Generating HTML report…', 0);
  try {
    const path = bundle ? 'report.zip' : 'report';
    const response = await fetch(`${API}/task/${taskId}/${path}${withHkl(selection === undefined ? '' : selectionQuery(selection), hkl)}`);
    if (!response.ok) await responseJson(response);
    const blob = await response.blob();
    const named = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') || '')?.[1];
    const objectUrl = window.URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = named || `dara_task_${taskId}_${String(selection ?? 'adopted').replace(':', '_')}_report.${bundle ? 'zip' : 'html'}`;
    document.body.appendChild(anchor); anchor.click(); anchor.remove();
    setTimeout(() => window.URL.revokeObjectURL(objectUrl), 1000);
    hide();
    message.success(bundle ? 'Report downloaded (PDF + DOCX ZIP).' : 'HTML report downloaded.');
  } catch (e) { hide(); message.error(`Could not download the report: ${failureText(e)}`); }
}

/** The lab notes of a result, saved on their own; the adopted fit is set where the fits are shown. */
export function ReviewPanel({ review, style = null }) {
  return <section aria-label="Lab notes" className="dara-panel" style={style || undefined}>
    <div className="dara-review-head">
      <h2>Lab notes</h2>
    </div>
    {review.error ? <Alert type="error" showIcon message={review.error} style={{ marginBottom: 10 }} /> : null}
    <Input.TextArea aria-label="Lab notes" value={review.notes} maxLength={10000}
      showCount={{ formatter: ({ count, maxLength }) => (count >= 9000 ? `${count} / ${maxLength}` : '') }} rows={3}
      disabled={review.loading || !!review.error || review.saving} onChange={event => review.setNotes(event.target.value)}
      placeholder="Sample treatment, interpretation, reasons for choosing a fit, remaining unexplained peaks…" />
    <div className="dara-review-actions">
      <Tooltip title="Included in downloaded reports">
        <Button type="primary" icon={<SaveOutlined aria-hidden="true" />} loading={review.saving} disabled={review.loading || !!review.error || !review.dirty}
          onClick={() => review.saveNotes()}>Save notes</Button>
      </Tooltip>
      {review.dirty ? <Typography.Text style={{ color: 'var(--dara-review)' }}>Unsaved changes</Typography.Text> : null}
    </div>
  </section>;
}

/**
 * "Select phases…" button and the "Choose reference phases" checklist. The checked phases are
 * submitted through the quick re-refinement path (`onSubmit(request)`), which stores a new version
 * of the same task. Refinement controls are not set here: the workspace's Parameters panel is
 * their one editor.
 */
/** `openSignal` (a counter) opens the dialog from elsewhere, e.g. a menu; `hideButton` drops the own button. */
export function PhaseSelectionButton({ taskId, phases = [], extraPhases = [], symbolOf, renderPhase, searchText = null, busy = false, onSubmit, disabledReason = null, openSignal = 0, hideButton = false, ...props }) {
  const [visible, setVisible] = React.useState(false);
  const [available, setAvailable] = React.useState([]);
  const [selected, setSelected] = React.useState([]);
  const [filter, setFilter] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState('');
  const open = async () => {
    setVisible(true); setLoading(true); setFilter(''); setError(''); setAvailable([]); setSelected([]);
    try {
      const body = await responseJson(await fetch(`${API}/task/${taskId}/phase-options`));
      // Phases added in versions (not stored with the task) are offered too.
      const offered = [...new Set([...body.phases, ...extraPhases.map(item => item.ref)])];
      setAvailable(offered);
      setSelected(phases.filter(phase => offered.includes(phase)));
    } catch (e) { setError(failureText(e)); }
    finally { setLoading(false); }
  };
  // Only a change after mounting opens the dialog (the counter outlives this button).
  const lastSignal = React.useRef(openSignal);
  React.useEffect(() => {
    if (openSignal === lastSignal.current) return;
    lastSignal.current = openSignal;
    open();
  }, [openSignal]); // eslint-disable-line react-hooks/exhaustive-deps
  const sources = Object.fromEntries(extraPhases.map(item => [item.ref, item.source]));
  const request = selectedPhasesRequest({ current: phases, selected, available, sources, symbolOf });
  const submit = () => {
    if (!request) return;
    setVisible(false);
    onSubmit(request);
  };
  return <>
    {hideButton ? null : <Tooltip title={disabledReason || 'Select phases to refine as a new version'}>
      <span><Button {...props} icon={<EditOutlined aria-hidden="true" />} disabled={busy || props.disabled || Boolean(disabledReason)} onClick={open}>Select phases…</Button></span>
    </Tooltip>}
    <Modal title="Choose reference phases" open={visible} width={850}
      onCancel={() => setVisible(false)} onOk={submit} okText="Refine as new version"
      okButtonProps={{ disabled: loading || !request || selected.length > 20 }}>
      <Typography.Paragraph type="secondary">Select one CIF per phase.</Typography.Paragraph>
      {error ? <Alert type="error" showIcon message={error} style={{ marginBottom: 12 }} /> : null}
      <Input.Search aria-label="Filter phase references" placeholder="Filter formula or COD / MP reference" value={filter} onChange={e => setFilter(e.target.value)} />
      <p style={{ marginTop: 8 }}>{`${selected.length} / 20`}</p>
      <Table size="small" loading={loading} rowKey="reference" pagination={{ pageSize: 8 }}
        rowSelection={{
          selectedRowKeys: selected, preserveSelectedRowKeys: true,
          onChange: values => { setSelected(values); setError(''); },
          getCheckboxProps: row => ({ 'aria-label': `Select ${displayFormula(row.reference)}, ${databaseIdOf(row.reference) || row.reference}` }),
        }}
        dataSource={available.filter(name => {
          const query = filter.trim().toLowerCase();
          if (!query) return true;
          return [name, displayFormula(name), databaseIdOf(name), searchText?.(name)]
            .filter(Boolean).some(part => String(part).toLowerCase().includes(query));
        }).map(reference => ({ reference }))}
        columns={[{ title: 'Reference phase', dataIndex: 'reference', render: ref => renderPhase ? renderPhase(ref) : ref },
          { title: 'Reference ID', dataIndex: 'reference', render: ref => <Typography.Text style={{ overflowWrap: 'anywhere' }} type="secondary">{databaseIdOf(ref) || ref}</Typography.Text> },
          { title: 'In this fit', dataIndex: 'reference', render: ref => phases.includes(ref) ? <Tag>Included</Tag> : null }]} />
    </Modal>
  </>;
}

/** Queue a new analysis from a FIZZLED task. Navigates to the new task on success. */
export async function retryTask(taskId, applyRemedy) {
  try {
    const body = await postJson(`/task/${taskId}/retry`, { apply_remedy: Boolean(applyRemedy) });
    if (body?.wf_id == null) throw new Error('Server did not return a task ID.');
    message.success(`Retry queued as task ${body.wf_id}.`);
    navigate(`/task/?id=${body.wf_id}`);
  } catch (e) {
    message.error(e.missing ? NOT_AVAILABLE : `Not retried: ${failureText(e)}`);
  }
}

/**
 * The confirmation of a failed task's suggested fix, the same on the task page and in the Results row
 * menu: the task and the fix ("Retry task 15 with COD enabled?"), the changes the new task is queued with.
 */
export function confirmRetryFix(taskId, label, changes) {
  Modal.confirm({
    title: `${label.replace(/^Retry/, `Retry task ${taskId}`)}?`,
    width: 520,
    content: <div>
      <p>A new task is queued with these changes:</p>
      <ul>{retryChangeLines(changes).map(line => <li key={line}>{line}</li>)}</ul>
    </div>,
    okText: 'Retry',
    cancelText: 'Cancel',
    onOk: () => retryTask(taskId, true),
  });
}

/**
 * Retry buttons of a failed task: the suggested fix (after a confirmation of the changes) and a copy of
 * the conditions. The fix is offered only when the server's retry plan changes a setting: the summary
 * names a remedy for the kind of failure (older servers even when this task already has the setting).
 */
export function RetryActions({ taskId, errorSummary }) {
  const [retrying, setRetrying] = React.useState(false);
  const [plan, setPlan] = React.useState(null); // the retry plan, when it changes something
  const remedyLabel = errorSummary?.remedy?.label || null;
  React.useEffect(() => {
    setPlan(null);
    if (!remedyLabel) return undefined;
    let cancelled = false;
    requestJson(`/task/${taskId}/retry-plan`)
      .then(body => { if (!cancelled && body?.supported !== false && retryChangeLines(body?.changes).length) setPlan(body); })
      .catch(() => { /* no plan: no fix offered; Rerun stays */ });
    return () => { cancelled = true; };
  }, [taskId, remedyLabel]);
  // A failure that a retry with the same settings usually clears (Ray memory or start-up): one click.
  const temporary = errorSummary?.temporary === true;
  const retrySame = async () => { setRetrying(true); await retryTask(taskId, false); setRetrying(false); };
  const fixLabel = plan ? plan.label || remedyLabel : null;
  const retryWithFix = () => confirmRetryFix(taskId, fixLabel, plan.changes);
  return <Space wrap>
    {temporary ? <Button type="primary" loading={retrying} onClick={retrySame}>Retry (same settings)</Button> : null}
    <Button type={temporary ? 'default' : 'primary'} href={`/?clone_task=${taskId}`}>Rerun…</Button>
    {fixLabel ? <Button onClick={retryWithFix}>{fixLabel}</Button> : null}
  </Space>;
}

/** Failed task: what failed, the likely cause and the recommended action; the raw error is under "Details". */
export function TaskFailurePanel({ taskId, errorSummary, errorTb }) {
  // The backend's last traceback line ("ValueError: message") is the plain cause; the class name alone says little.
  const cause = String(errorSummary?.detail || '').split('\n')[0].trim();
  // The exception text and local paths are for whoever debugs it: only under "Technical details".
  return <section className="dara-failure" role="alert" aria-label="Analysis failed">
    {/* h2 under the page's title (tokens.css `.dara-failure h2`) */}
    <h2>{errorSummary?.title || 'Analysis failed'}</h2>
    <p>{errorSummary?.temporary ? 'Transient error; inputs and settings are unaffected. ' : ''}
      {errorSummary?.hint || 'No cause recorded. Check Technical details or rerun.'}</p>
    <RetryActions taskId={taskId} errorSummary={errorSummary} />
    {cause || errorTb ? <details style={{ marginTop: 12 }}><summary>Technical details</summary>
      {cause ? <p style={{ overflowWrap: 'anywhere' }}>{cause}</p> : null}
      {errorTb ? <pre>{errorTb}</pre> : null}
    </details> : null}
  </section>;
}
