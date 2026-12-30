import React from 'react';
import { Link, navigate } from 'gatsby';
import Layout from '../components/Layout';
import { Button, Dropdown, Input, Modal, Select, Table, Tooltip, message } from 'antd';
import {
  DeleteOutlined, DownloadOutlined, DownOutlined, EllipsisOutlined, LineChartOutlined, PlusOutlined, ReloadOutlined, SearchOutlined, TableOutlined,
} from '@ant-design/icons';
import { CrispStopIcon } from '../components/CrispIcons';
import { spaClick } from '../components/HeaderMenu';
import { confirmRetryFix, retryTask } from '../components/ResultWorkflows';
import { API as URL, postJson, requestJson } from '../components/QuickRefineProgress';
import { retryChangeLines } from '../components/versions.mjs';
import { readRemembered } from '../components/submitHelpers.mjs';
import { taskHref } from '../components/sampleNav.mjs';
import { resultColumns } from '../components/ResultColumns';
import { downloadResults, downloadTable, errorText, responseError } from '../components/exportTable';
import { MAX_PATTERNS } from '../components/patternComparison.mjs';
import {
  ACTIVE_STATES, MAX_LIMIT, PAGE_SIZES, STATES, apiQuery, backQuery, cancelRowOpen, clearable, clearedView, deletable,
  fileRunCounts, filtersActive, hasActiveRows, hiddenSelectedCount, isIdentificationEntry, KEPT_SELECTION, mergeUsers,
  nonTransientFailure, openRowOnClick, parseResultsView, partitionSelected, parseTaskIds, phaseAmounts, resultsSearch,
  retryable, sameUser, stateLabel, tasksQuery, whoseOptions, whoseValue,
} from '../components/resultsList.mjs';

const POLL_MS = 5000;
const MAX_POLL_ERRORS = 3;
const MAX_COMPARE = MAX_PATTERNS;
const MAX_ZIP = 50; // the server's id limit, as for the table export
const VERDICT_OPTIONS = [
  { value: 'high', label: 'High' }, { value: 'check', label: 'Check' },
  { value: 'expert', label: 'Expert review' }, { value: 'no-fit', label: 'No fit found' },
  { value: 'identification', label: 'Identification' },
];
const STATE_OPTIONS = STATES.map(value => ({ value, label: stateLabel(value) }));
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
// A selection too long for a task link's address waits here (this tab only) until Back returns.
const SELECTION_KEY = 'dara.results.selected';
const session = () => { try { return window.sessionStorage; } catch (error) { return null; } };
const ROW_STYLE = { cursor: 'pointer' }; // the whole row opens its task
const checkboxProps = entry => ({ 'aria-label': `Select task ${entry.fw_id}` });
// antd names the two arrows of the pagination by their icons ("left", "right").
const pageItem = (page, type, element) => (type === 'prev' || type === 'next'
  ? React.cloneElement(element, { 'aria-label': type === 'prev' ? 'Previous page' : 'Next page' }) : element);

async function fetchList(query, signal) {
  const response = await fetch(`${URL}/tasks?${query}`, { signal });
  if (!response.ok) throw await responseError(response, 'Try again; if it fails again, restart AUTRIX.');
  return response.json();
}

// The last answer of the latest queries. Back from a task draws its rows in the first render, which
// is when the router restores the scroll position; a query change keeps the rows on screen meanwhile.
const lastAnswers = new Map();
const MAX_ANSWERS = 8;
function keepAnswer(answer) {
  lastAnswers.delete(answer.query);
  lastAnswers.set(answer.query, answer);
  if (lastAnswers.size > MAX_ANSWERS) lastAnswers.delete(lastAnswers.keys().next().value);
}

// The view of an address (filters, sort, page, size, selection) and the user remembered by the Submit form.
function addressView(search) {
  const remembered = String(readRemembered(window.localStorage)?.fields?.user || '').trim();
  const view = parseResultsView(search, remembered);
  if (new URLSearchParams(search).get('selected') === KEPT_SELECTION) view.selected = parseTaskIds(session()?.getItem(SELECTION_KEY));
  return { remembered, view };
}

// The view and last answer of an address seen before in this tab, else null. Always null on a full
// load (nothing kept yet), so the first render is the one the server sent.
function restored(search) {
  if (!lastAnswers.size || new URLSearchParams(search).get('from') === 'series') return null;
  const { remembered, view } = addressView(search);
  const data = lastAnswers.get(apiQuery(view));
  return data ? { remembered, view, data } : null;
}

function ResultsPage({ location }) {
  const [first] = React.useState(() => restored(location.search)); // Back from a task: its view and rows at once
  const [view, setView] = React.useState(first ? first.view : null);
  const [remembered, setRemembered] = React.useState(first ? first.remembered : '');
  const [data, setData] = React.useState(first ? first.data : null); // the last answer: {tasks, total_tasks}, its query and view
  const [loadError, setLoadError] = React.useState(null);
  const [pollErrors, setPollErrors] = React.useState(0);
  const [reloadToken, setReloadToken] = React.useState(0);
  const [exporting, setExporting] = React.useState(null); // {done, total} while an export runs
  const [busy, setBusy] = React.useState(false);
  const [users, setUsers] = React.useState([]);
  const [nameText, setNameText] = React.useState(first ? first.view.name : ''); // typed, applied with Enter or with any other filter
  const [rowsVersion, setRowsVersion] = React.useState(0); // bumped when selected rows of other pages arrive
  const [userCounts, setUserCounts] = React.useState({}); // lower-case user → task count
  const [zipping, setZipping] = React.useState(false);
  const [fixes, setFixes] = React.useState({}); // failed task id → its retry plan, when the plan changes a setting
  const askedFix = React.useRef(new Set());
  const rowsById = React.useRef(null); // every row seen, for bulk actions on selections across pages
  if (!rowsById.current) rowsById.current = new Map((first?.data.tasks || []).map(entry => [entry.fw_id, entry]));

  // The view lives in the address: filters, sort, page, size and selection (Back from a task restores it).
  React.useEffect(() => {
    const params = new URLSearchParams(location.search);
    // A task opened from a series returns there (its `back` is "from=series&id=…").
    if (params.get('from') === 'series' && params.get('id')) {
      navigate(`/series/?id=${encodeURIComponent(params.get('id'))}`, { replace: true });
      return;
    }
    if (first) return;
    const initial = addressView(location.search);
    setRemembered(initial.remembered);
    setView(initial.view);
    setNameText(initial.view.name);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  React.useEffect(() => {
    if (!view) return;
    window.history.replaceState(window.history.state, '', `${window.location.pathname}?${resultsSearch(view)}`);
    try { session()?.setItem(SELECTION_KEY, view.selected.join(',')); } catch (error) { /* storage full or blocked */ }
  }, [view]);

  // Debounced live filtering for sample/file name (Enter still applies immediately).
  React.useEffect(() => {
    if (!view) return undefined;
    const trimmed = nameText.trim();
    if (trimmed === view.name) return undefined;
    const timer = window.setTimeout(() => {
      setView(previous => (previous && previous.name !== trimmed ? { ...previous, page: 1, name: trimmed } : previous));
    }, 250);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nameText]);

  const query = view ? apiQuery(view) : null;
  // A filter change also applies the text typed in the name filter without Enter.
  const update = patch => setView(previous => ({ ...previous, page: 1, name: nameText.trim(), ...patch }));
  const setSelected = selected => setView(previous => ({ ...previous, selected }));

  const remember = tasks => {
    (tasks || []).forEach(entry => rowsById.current.set(entry.fw_id, entry));
    setUsers(previous => mergeUsers(previous, (tasks || []).map(entry => entry.user)));
  };
  // Every user with stored tasks (and their counts), not only those of the loaded rows.
  React.useEffect(() => {
    fetch(`${URL}/tasks/users`).then(response => (response.ok ? response.json() : null)).then(body => {
      if (!body?.users) return;
      setUserCounts(Object.fromEntries(body.users.map(item => [item.user.toLowerCase(), item.count])));
      setUsers(previous => mergeUsers(previous, body.users.map(item => item.user)));
    }).catch(() => {}); // an older server: suggestions from the loaded rows only
  }, []);

  // An answer is shown and kept with the query and view it answers (the view names an empty state).
  const show = body => {
    const answer = { ...body, query, view };
    remember(body.tasks);
    keepAnswer(answer);
    setData(answer);
  };

  React.useEffect(() => () => cancelRowOpen(), []);

  // First load of a query: errors replace the table (with Retry).
  React.useEffect(() => {
    if (!query) return undefined;
    const controller = new AbortController();
    setLoadError(null);
    setPollErrors(0);
    fetchList(query, controller.signal)
      .then(async body => {
        // When a user-scoped unfiltered view is empty, check once whether any other user has tasks
        // so "Show all users" never leads straight into a second empty state.
        let hasOtherTasks = null;
        if (body.total_tasks === 0 && !filtersActive(view) && view.user) {
          try {
            const all = await fetchList(tasksQuery({ page: 1, limit: 1 }), controller.signal);
            hasOtherTasks = (all?.total_tasks ?? 0) > 0;
          } catch (error) {
            if (controller.signal.aborted) return;
            hasOtherTasks = true;
          }
        }
        if (controller.signal.aborted) return;
        show({ ...body, hasOtherTasks });
      })
      .catch(error => {
        if (controller.signal.aborted) return;
        setLoadError(errorText(error));
        setData(previous => (previous?.query === query ? previous : null)); // the count of another query's answer goes too
      });
    return () => controller.abort();
  }, [query, reloadToken]);

  // Live list: SSE /api/tasks/stream pushes changes instantaneously; falls back to 5 s polling.
  const live = Boolean(data && data.query === query && hasActiveRows(data.tasks));
  const paused = pollErrors >= MAX_POLL_ERRORS;
  React.useEffect(() => {
    if (!query || paused) return undefined;
    let stopped = false;
    let timer = null;
    let es = null;
    const refresh = () => {
      if (stopped || document.hidden) return;
      fetchList(query)
        .then(body => { if (!stopped) { show(body); setPollErrors(0); } })
        .catch(() => { if (!stopped) setPollErrors(count => count + 1); });
    };
    const startPolling = () => {
      if (!live || timer) return;
      timer = setInterval(refresh, POLL_MS);
    };
    if (typeof window !== 'undefined' && typeof window.EventSource === 'function') {
      try {
        let initialSeen = false;
        es = new window.EventSource(`${URL}/tasks/stream`);
        es.onmessage = () => {
          if (!initialSeen) { initialSeen = true; return; }
          refresh();
        };
        es.onerror = () => {
          if (es) { es.close(); es = null; }
          startPolling();
        };
      } catch (_) {
        startPolling();
      }
    } else {
      startPolling();
    }
    const onVisible = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      es?.close();
      if (timer) clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [live, paused, query]);

  // Selected rows of other pages (a selection restored from the address) are loaded, so a bulk
  // action knows their state and user before it counts them; until then it skips them.
  const selectedKey = view ? view.selected.join(',') : '';
  React.useEffect(() => {
    const missing = (view?.selected || []).filter(id => !rowsById.current.has(id));
    if (!missing.length) return undefined;
    const controller = new AbortController();
    Promise.all(Array.from({ length: Math.ceil(missing.length / MAX_LIMIT) }, (_, index) => fetchList(
      tasksQuery({ page: 1, limit: MAX_LIMIT, ids: missing.slice(index * MAX_LIMIT, (index + 1) * MAX_LIMIT) }), controller.signal)))
      .then(bodies => {
        bodies.forEach(body => remember(body.tasks));
        // Tasks deleted since the selection was made leave it. An answer with other rows comes from
        // an older server that ignores `ids`: it says nothing about these.
        const found = bodies.flatMap(body => body.tasks.map(entry => entry.fw_id));
        const gone = missing.filter(id => !found.includes(id));
        if (gone.length && found.every(id => missing.includes(id))) {
          setView(previous => ({ ...previous, selected: previous.selected.filter(id => !gone.includes(id)) }));
        }
        setRowsVersion(version => version + 1);
      })
      .catch(() => {}); // an older server without ids: those rows stay skipped
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey]);

  // Deleting the last row of the last page: back to the page that now is the last one.
  React.useEffect(() => {
    if (!data || data.query !== query || data.tasks.length || !data.total_tasks || view.page <= 1) return;
    setView(previous => ({ ...previous, page: Math.max(1, Math.ceil(data.total_tasks / previous.limit)) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const reload = () => { setPollErrors(0); setReloadToken(token => token + 1); };

  if (!view) return <Layout hasSider={false} title="Results"><div className="dara-results" /></Layout>;

  // Until the answer of a changed query arrives the last answer stays: its rows (dimmed), count and pages.
  const loading = !data || data.query !== query;
  const tasks = data ? data.tasks : null;
  const total = data ? data.total_tasks : null;
  const matching = loading ? null : total; // "export all" needs the count of this query, not of the last one
  const pageIds = (tasks || []).map(entry => entry.fw_id);
  const back = backQuery(view);
  const hrefOf = entry => taskHref(entry.fw_id, { ids: pageIds, back });
  const sourceHref = id => taskHref(id, { back });
  const sortOrder = key => (view.sort === key ? (view.order === 'asc' ? 'ascend' : view.order === 'desc' ? 'descend'
    : key === 'submitted' ? 'descend' : 'ascend') : !view.sort && key === 'submitted' ? 'descend' : null);
  const sorter = key => ({
    sorter: true, sortOrder: sortOrder(key), showSorterTooltip: false,
    sortDirections: key === 'submitted' ? ['descend', 'ascend', 'descend'] : ['ascend', 'descend', 'ascend'],
  });

  const deleteTask = async taskId => {
    try {
      const response = await fetch(`${URL}/task/${taskId}`, { method: 'DELETE' });
      if (!response.ok) throw await responseError(response, `Task ${taskId} could not be deleted. Try again.`);
      message.success(`Task ${taskId} deleted.`);
      setSelected(view.selected.filter(id => id !== taskId));
      reload();
    } catch (error) {
      message.error(errorText(error)); // the confirm closes; the row stays
    }
  };
  const stopTask = async entry => {
    try {
      await postJson(`/task/${entry.fw_id}/cancel`, {});
      message.success(entry.state === 'READY' ? `Task ${entry.fw_id} removed from queue.` : `Stopping task ${entry.fw_id}.`);
      reload();
    } catch (error) {
      message.error(errorText(error));
    }
  };

  // A failed task's fix is offered only when its retry plan changes a setting, as on the task page;
  // prefetched on hover/focus of the row's menu button so Delete… does not shift when the menu opens.
  const askFix = entry => {
    if (entry.state !== 'FIZZLED' || isIdentificationEntry(entry) || askedFix.current.has(entry.fw_id)) return;
    askedFix.current.add(entry.fw_id);
    setFixes(previous => ({ ...previous, [entry.fw_id]: { loading: true, plan: null } }));
    requestJson(`/task/${entry.fw_id}/retry-plan`)
      .then(plan => {
        const valid = plan?.supported !== false && plan?.label && retryChangeLines(plan.changes).length ? plan : null;
        setFixes(previous => ({ ...previous, [entry.fw_id]: { loading: false, plan: valid } }));
      })
      .catch(error => {
        if (error?.status === 409) {
          setFixes(previous => ({ ...previous, [entry.fw_id]: { loading: false, plan: null } }));
          return;
        }
        askedFix.current.delete(entry.fw_id); // no fix offered; asked again at the next hover/opening
        setFixes(previous => {
          const next = { ...previous };
          delete next[entry.fw_id];
          return next;
        });
      });
  };

  const rowMenu = entry => {
    const active = ACTIVE_STATES.includes(entry.state);
    const fixState = entry.state === 'FIZZLED' ? fixes[entry.fw_id] : null;
    const fix = fixState?.plan || null;
    const fixLoading = Boolean(fixState?.loading);
    const topItems = [
      ...(active ? [] : [{ key: 'rerun', label: <Link to={`/?clone_task=${entry.fw_id}`}>Rerun…</Link> }]),
      ...(retryable(entry) ? [{ key: 'retry', icon: <ReloadOutlined aria-hidden="true" />, label: 'Retry (same settings)' }] : []),
      ...(fixLoading ? [{ key: 'retry-fix-loading', disabled: true, label: 'Checking suggested fix…' }]
        : fix ? [{ key: 'retry-fix', label: fix.label }] : []),
      ...(entry.state === 'READY' ? [{ key: 'stop', icon: <CrispStopIcon aria-hidden="true" />, label: 'Remove from queue' }] : []),
      ...(entry.state === 'RUNNING' ? [{ key: 'stop', icon: <CrispStopIcon aria-hidden="true" />, label: 'Stop' }] : []),
    ];
    return {
      items: [
        ...topItems,
        ...(topItems.length ? [{ type: 'divider' }] : []),
        { key: 'delete', danger: true, icon: <DeleteOutlined aria-hidden="true" />, label: 'Delete…', disabled: active },
      ],
      onClick: ({ key }) => {
        if (key === 'retry') retryTask(entry.fw_id, false);
        if (key === 'retry-fix' && fix) confirmRetryFix(entry.fw_id, fix.label, fix.changes);
        // Stop and Delete open with the focus on Cancel: Enter must not confirm them.
        if (key === 'stop') Modal.confirm({
          title: entry.state === 'READY' ? `Remove task ${entry.fw_id} from queue?` : `Stop task ${entry.fw_id}?`,
          okText: entry.state === 'READY' ? 'Remove from queue' : 'Stop', okButtonProps: { danger: true }, cancelText: 'Cancel',
          autoFocusButton: 'cancel',
          onOk: () => stopTask(entry),
        });
        if (key === 'delete') Modal.confirm({
          title: `Delete task ${entry.fw_id}?`, content: 'Permanently deletes stored results.',
          okText: 'Delete', okButtonProps: { danger: true }, cancelText: 'Cancel', autoFocusButton: 'cancel',
          onOk: () => deleteTask(entry.fw_id),
        });
      },
    };
  };

  const identOnly = view.verdict.length === 1 && view.verdict[0] === 'identification';
  const hasAmounts = tasks ? tasks.some(entry => Boolean(phaseAmounts(entry.summary))) : !identOnly;
  const runCounts = fileRunCounts(tasks);
  const filterByFile = fileName => {
    setNameText(fileName);
    setView(previous => ({ ...previous, page: 1, name: fileName }));
  };
  const filterHref = fileName => `/results?${resultsSearch({ ...view, page: 1, name: fileName })}`;
  const columns = resultColumns({ hrefOf, sourceHref, sorter, amounts: hasAmounts, runCounts, onFilterFile: filterByFile, filterHref });
  const tableColumns = [
    columns.id, columns.name, columns.verdict,
    ...(identOnly ? [] : [columns.rwp, columns.gof]),
    columns.phases, columns.submitted, columns.user,
    {
      title: <span className="dara-sr-only">Actions</span>, key: 'actions', width: 68, fixed: 'right',
      render: (_, entry) => (
        <span className="dara-row-actions">
          <Tooltip title={isIdentificationEntry(entry) ? 'No fit files for identification tasks; open task for exports'
            : entry.state === 'COMPLETED' ? 'Download results (ZIP)' : 'Not completed'}>
            <Button type="text" size="small" icon={<DownloadOutlined aria-hidden="true" />} aria-label={`Download results of task ${entry.fw_id} (ZIP)`}
              href={entry.state === 'COMPLETED' && !isIdentificationEntry(entry) ? `${URL}/task/${entry.fw_id}/download` : undefined} download
              disabled={entry.state !== 'COMPLETED' || isIdentificationEntry(entry)} />
          </Tooltip>
          <Dropdown trigger={['click']} menu={rowMenu(entry)} onOpenChange={open => { if (open) askFix(entry); }}>
            <Button type="text" size="small" icon={<EllipsisOutlined aria-hidden="true" />} aria-label={`More actions for task ${entry.fw_id}`}
              onMouseEnter={() => askFix(entry)} onFocus={() => askFix(entry)} />
          </Dropdown>
        </span>
      ),
    },
  ];

  // --- selection and bulk actions ---------------------------------------------------------
  const selected = view.selected;
  const compare = partitionSelected(selected, rowsById.current, entry => entry.state === 'COMPLETED');
  const fit = partitionSelected(selected, rowsById.current, entry => !isIdentificationEntry(entry));
  // Under My tasks a bulk delete never removes another user's task (one selected under All users, say);
  // a bulk stop follows the same rule, and so does the list of one other user.
  const inScope = entry => !view.exact || sameUser(entry.user, view.user);
  const removable = partitionSelected(selected, rowsById.current, entry => deletable(entry) && inScope(entry));
  const stoppable = partitionSelected(selected, rowsById.current, entry => ['READY', 'RUNNING'].includes(entry.state) && inScope(entry));
  const hiddenSelected = hiddenSelectedCount(selected, pageIds);
  const hiddenRemovable = hiddenSelectedCount(removable.ids, pageIds);
  const retryIds = selected.filter(id => retryable(rowsById.current.get(id)));
  const nonTransientCount = selected.filter(id => nonTransientFailure(rowsById.current.get(id))).length;
  const compareTip = compare.ids.length < 2 ? `Select 2–${MAX_COMPARE} completed tasks to compare`
    : compare.ids.length > MAX_COMPARE ? `Max ${MAX_COMPARE} patterns (${compare.ids.length} selected)`
      : compare.skipped.length ? `${plural(compare.skipped.length, 'unfinished task')} excluded` : null;

  const exportIds = async (ids, skipped) => {
    if (!ids.length) { message.info('No tasks with fit data to export.'); return; }
    setExporting({ done: 0, total: ids.length });
    try {
      const filename = await downloadTable(ids, done => setExporting(previous => ({ ...previous, done })));
      message.success(`Exported ${plural(ids.length, 'task')} to ${filename}${skipped ? ` (${plural(skipped, 'identification')} skipped)` : ''}.`);
    } catch (error) {
      message.error(errorText(error));
    } finally {
      setExporting(null);
    }
  };
  // Every task matching the filter, in the list's order: the ids are gathered page by page.
  const exportAll = async () => {
    setExporting({ done: 0, total: matching || 0 });
    let ids = [];
    let skipped = 0;
    try {
      for (let page = 1; page <= Math.ceil((matching || 0) / MAX_LIMIT); page += 1) {
        const body = await fetchList(apiQuery(view, { page, limit: MAX_LIMIT }));
        remember(body.tasks);
        body.tasks.forEach(entry => { if (isIdentificationEntry(entry)) skipped += 1; else ids.push(entry.fw_id); });
      }
    } catch (error) {
      setExporting(null);
      message.error(`The table could not be exported. ${errorText(error)}`);
      return;
    }
    ids = [...new Set(ids)];
    await exportIds(ids, skipped);
  };
  const confirmExportAll = () => {
    if ((matching || 0) <= 200) { exportAll(); return; }
    Modal.confirm({
      title: `Export all ${matching} matching tasks?`,
      content: `Estimated time: ~${Math.ceil(matching / 50 * 15 / 60)} min.`,
      okText: 'Export', cancelText: 'Cancel', onOk: () => { exportAll(); },
    });
  };
  const exportMenu = {
    items: [
      { key: 'selected', label: `Selected tasks (${fit.ids.length})`, disabled: !fit.ids.length },
      { key: 'all', label: `All ${matching ?? ''} matching the filter`, disabled: !matching },
    ],
    onClick: ({ key }) => (key === 'all' ? confirmExportAll() : exportIds(fit.ids, fit.skipped.length)),
  };

  // One confirmation, then one request per task: the OK button counts the tasks done, and Cancel
  // (or Esc) leaves the tasks not reached yet alone. `done(ok ids, failed lines)` reports; a failed
  // line names the tasks of one reason ("12, 13: The server reported an error. Try again.").
  const confirmBulk = ({ ids, request, running, done, ...config }) => {
    const run = { cancelled: false };
    const dialog = Modal.confirm({
      cancelText: 'Cancel',
      ...config,
      onCancel: () => { run.cancelled = true; },
      onOk: async () => {
        setBusy(true);
        const ok = [];
        const failed = []; // [task id, reason]
        // antd reports an Esc only after the dialog's closing animation: the key itself stops the run.
        const onEscape = event => { if (event.key === 'Escape') run.cancelled = true; };
        document.addEventListener('keydown', onEscape, true);
        for (const id of ids) {
          if (run.cancelled) break;
          dialog.update({ okText: `${running} ${ok.length + failed.length} / ${ids.length}…` });
          try { await request(id); ok.push(id); } catch (error) { failed.push([id, errorText(error)]); }
        }
        document.removeEventListener('keydown', onEscape, true);
        setBusy(false);
        const reasons = new Map();
        failed.forEach(([id, reason]) => reasons.set(reason, [...(reasons.get(reason) || []), id]));
        done(ok, [...reasons].map(([reason, failedIds]) => `${failedIds.join(', ')}: ${reason}`));
        reload();
      },
    });
  };
  const bulkDelete = () => confirmBulk({
    ids: removable.ids, running: 'Deleting',
    title: `Delete ${plural(removable.ids.length, 'task')}?`,
    content: <>Permanently deletes stored results.{hiddenRemovable
      ? ` ${hiddenRemovable} not on this page.` : ''}{removable.skipped.length
      ? ` ${removable.skipped.length} skipped (active${view.exact ? ' or other user' : ''}).` : ''}</>,
    okText: `Delete ${removable.ids.length}`, okButtonProps: { danger: true }, autoFocusButton: 'cancel',
    request: async id => {
      const response = await fetch(`${URL}/task/${id}`, { method: 'DELETE' });
      if (!response.ok) throw await responseError(response, 'The server reported an error. Try again.');
    },
    done: (ok, failed) => {
      setView(previous => ({ ...previous, selected: previous.selected.filter(id => !ok.includes(id)) }));
      // Everything deleted, or what a Cancel or a failure left: "12 of 31 tasks deleted."
      if (ok.length === removable.ids.length) message.success(`${plural(ok.length, 'task')} deleted.`);
      else if (ok.length || !failed.length) message.info(`${ok.length} of ${plural(removable.ids.length, 'task')} deleted.`);
      if (failed.length) message.error(`Not deleted: ${failed.join('; ')}`, 8);
    },
  });
  const bulkRetry = () => confirmBulk({
    ids: retryIds, running: 'Retrying',
    title: `Retry ${plural(retryIds.length, 'failed task')}?`,
    content: 'Queues new tasks with identical settings. Failed tasks are kept.',
    okText: 'Retry',
    request: id => postJson(`/task/${id}/retry`, { apply_remedy: false }),
    done: (ok, failed) => {
      if (ok.length) message.success(`${ok.length} ${ok.length === 1 ? 'retry' : 'retries'} queued.`);
      if (failed.length) message.error(`Not retried: ${failed.join('; ')}`, 8);
    },
  });
  // The row's request for every queued or running task of the selection: a queued task leaves the
  // queue at once (the server answers CANCELLED), a running one stops at its next step.
  const bulkStop = () => {
    let removed = 0;
    const elsewhere = stoppable.ids.filter(id => !pageIds.includes(id)).length;
    confirmBulk({
      ids: stoppable.ids, running: 'Stopping',
      title: `Stop ${plural(stoppable.ids.length, 'task')}?`,
      content: elsewhere ? `${elsewhere} not on this page.` : undefined,
      okText: `Stop ${stoppable.ids.length}`, okButtonProps: { danger: true }, autoFocusButton: 'cancel',
      request: async id => { if ((await postJson(`/task/${id}/cancel`, {}))?.status === 'CANCELLED') removed += 1; },
      done: (ok, failed) => {
        const stopping = ok.length - removed;
        const parts = [stopping ? `Stopping ${plural(stopping, 'task')}` : null, removed ? `${plural(removed, 'task')} removed from queue` : null];
        if (ok.length) message.success(`${parts.filter(Boolean).join('; ')}.`);
        if (failed.length) message.error(`Not stopped: ${failed.join('; ')}`, 8);
      },
    });
  };
  // The ZIP goes to the server with every selected id: tasks without fit files are named in its SKIPPED.txt.
  const zipReady = partitionSelected(selected, rowsById.current, entry => entry.state === 'COMPLETED' && !isIdentificationEntry(entry));
  const zipLabel = selected.length > MAX_ZIP ? `Download results (ZIP) (max ${MAX_ZIP})`
    : `Download results (ZIP) (${zipReady.ids.length})`;
  const downloadZip = async () => {
    setZipping(true);
    try {
      const filename = await downloadResults(selected);
      const left = selected.length - zipReady.ids.length;
      message.success(`Saved ${filename}${left ? ` (${left} without fit files; see SKIPPED.txt)` : ''}.`);
    } catch (error) {
      message.error(errorText(error));
    } finally {
      setZipping(false);
    }
  };
  const retryTip = nonTransientCount && !retryIds.length
    ? 'Bulk retry applies only to transient failures; open a failed task or use Rerun…'
    : nonTransientCount
      ? `${plural(nonTransientCount, 'non-transient failure')} excluded (open task or use Rerun…)`
      : null;
  const bulkMenu = {
    items: [
      { key: 'zip', icon: <DownloadOutlined aria-hidden="true" />, label: zipLabel, disabled: !zipReady.ids.length || selected.length > MAX_ZIP },
      {
        key: 'retry',
        icon: <ReloadOutlined aria-hidden="true" />,
        label: retryTip ? <Tooltip title={retryTip} placement="left"><span>{`Retry failed (${retryIds.length})`}</span></Tooltip> : `Retry failed (${retryIds.length})`,
        disabled: !retryIds.length,
      },
      { key: 'stop', icon: <CrispStopIcon aria-hidden="true" />, label: `Stop (${stoppable.ids.length})`, disabled: !stoppable.ids.length },
      { key: 'delete', icon: <DeleteOutlined aria-hidden="true" />, danger: true, label: `Delete (${removable.ids.length})…`, disabled: !removable.ids.length },
      { type: 'divider' },
      { key: 'clear', label: 'Clear selection' },
    ],
    onClick: ({ key }) => {
      if (key === 'zip') downloadZip();
      if (key === 'retry') bulkRetry();
      if (key === 'stop') bulkStop();
      if (key === 'delete') bulkDelete();
      if (key === 'clear') setSelected([]);
    },
  };

  // --- states -------------------------------------------------------------------------------
  // "Clear filters" empties name, status and verdict; whose tasks are listed stays.
  const clearFilters = () => { setNameText(''); setView(clearedView); };
  let body;
  let clearInBody = false; // the empty state offers "Clear filters" itself: the filter bar then does not repeat it
  if (loadError) {
    body = <div className="dara-empty" role="alert">
      <h2>Failed to load results</h2>
      <p>{loadError}</p>
      <Button icon={<ReloadOutlined aria-hidden="true" />} onClick={reload}>Retry</Button>
    </div>;
  } else if (data && total === 0) {
    // The empty state speaks of the answer on screen; its button turns while the next answer loads. Its buttons
    // are default ones: the page's one primary action is the header's New analysis.
    const filtered = filtersActive(data.view);
    const userEmpty = Boolean(data.view.user) && data.hasOtherTasks !== false;
    clearInBody = filtered;
    body = filtered || userEmpty ? <div className="dara-empty">
      <h2>{filtered ? 'No matching tasks' : `No tasks for ${data.view.user}`}</h2>
      <div className="dara-empty-actions">
        {filtered ? <Button loading={loading} onClick={clearFilters}>Clear filters</Button>
          : <Button loading={loading} onClick={() => update({ user: '', exact: false })}>Show all users</Button>}
      </div>
    </div> : <div className="dara-empty">
      <h2>No analyses</h2>
      <p>Use New analysis above to start a phase search or refinement.</p>
    </div>;
  } else {
    body = <Table
      size="small"
      className="dara-results-table"
      loading={loading}
      rowKey="fw_id"
      // Fixed layout: short columns keep their widths, Name and Final phases share the rest;
      // below 1140 px the table scrolls instead of squeezing Name and Final phases.
      tableLayout="fixed"
      scroll={{ x: 1140 }}
      dataSource={tasks || []}
      // The first load shows the spinner alone in a blank body, not antd's "No data" under it.
      locale={tasks ? undefined : { emptyText: <div style={{ height: 120 }} /> }}
      columns={tableColumns}
      showSorterTooltip={false}
      onRow={entry => ({ style: ROW_STYLE, onClick: event => openRowOnClick(event, () => navigate(hrefOf(entry))) })}
      onChange={(pagination, _, sort, extra) => {
        if (extra?.action === 'sort') {
          const key = sort.order ? sort.columnKey : null;
          update({ sort: key, order: key ? (sort.order === 'ascend' ? 'asc' : 'desc') : null });
        }
        if (extra?.action === 'paginate') {
          setView(previous => ({ ...previous, page: pagination.pageSize !== previous.limit ? 1 : pagination.current, limit: pagination.pageSize }));
        }
      }}
      rowSelection={{
        selectedRowKeys: selected,
        preserveSelectedRowKeys: true,
        columnWidth: 36,
        getCheckboxProps: checkboxProps,
        onChange: keys => setSelected(keys),
      }}
      pagination={{
        total: total || 0, pageSize: view.limit, current: view.page, size: 'small',
        showSizeChanger: true, pageSizeOptions: PAGE_SIZES, itemRender: pageItem,
      }} />;
  }

  // Whose tasks are listed: Mine, All users or one user, each user with the count of stored tasks.
  const whose = whoseOptions(users, remembered, view).map(item => {
    const count = item.exact ? userCounts[item.user.toLowerCase()] : 0;
    const countText = count ? plural(count, 'task') : null;
    return {
      ...item,
      'aria-label': countText ? `${item.text}, ${countText}` : item.text, // read in place of the internal value
      label: countText ? <span className="dara-user-option">{item.text}<span className="dara-num">{countText}</span></span> : item.text,
    };
  });

  const compareHref = compare.ids.length >= 2 && compare.ids.length <= MAX_COMPARE
    ? `/compare/?tasks=${compare.ids.join(',')}&back=${encodeURIComponent(back)}`
    : undefined;
  const noSelectedFits = selected.length > 0 && !fit.ids.length;
  const exportLeftTip = noSelectedFits
    ? 'Selected identification tasks have no fit table; use the arrow to export all matching tasks'
    : fit.skipped.length ? `${plural(fit.skipped.length, 'identification task')} excluded (no fit)` : null;

  const hasNote = paused || total !== null;
  return (
    <Layout hasSider={false} title="Results">
      <div className="dara-results">
        <div className="dara-page-head">
          <h1>Results</h1>
          {hasNote ? (
            <span className="dara-page-note" aria-live="polite">
              {total !== null ? plural(total, 'task') : null}
              {total !== null && paused ? ', ' : null}
              {paused ? <>Updates paused <Button type="link" size="small" style={{ padding: 0, height: 'auto' }} onClick={reload}>Retry</Button></> : null}
            </span>
          ) : null}
          <div className="dara-page-actions">
            {selected.length > 0 ? (
              <>
                <Tooltip title={compareTip}>
                  <Button icon={<LineChartOutlined aria-hidden="true" />} disabled={!compareHref}
                    href={compareHref} onClick={compareHref ? spaClick(compareHref) : undefined}>
                    {`Compare patterns (${compare.ids.length})`}</Button>
                </Tooltip>
                <Dropdown menu={bulkMenu} disabled={busy || zipping} trigger={['click']}>
                  <Button loading={busy || zipping} title={hiddenSelected ? 'Includes selected tasks outside current page/filter' : undefined}>
                    {zipping ? 'Preparing ZIP…' : `${selected.length} selected${hiddenSelected ? ` (${hiddenSelected} not shown)` : ''}`} <DownOutlined aria-hidden="true" /></Button>
                </Dropdown>
              </>
            ) : null}
            {/* Disable when nothing would be exported; keep the dropdown unlocked if matching tasks exist when only identification tasks are selected. */}
            <Dropdown.Button icon={<DownOutlined aria-hidden="true" />} menu={exportMenu} loading={Boolean(exporting)}
              disabled={!matching && !fit.ids.length}
              buttonsRender={([left, right]) => [
                <Tooltip key="left" title={exportLeftTip}>
                  {noSelectedFits ? React.cloneElement(left, { disabled: true }) : left}
                </Tooltip>,
                React.cloneElement(right, { 'aria-label': 'Export options' }),
              ]}
              onClick={() => (selected.length ? exportIds(fit.ids, fit.skipped.length) : confirmExportAll())}>
              <TableOutlined aria-hidden="true" style={{ marginRight: 6 }} />
              {exporting ? `Exporting ${exporting.done} / ${exporting.total}…`
                : selected.length ? `Export ${plural(fit.ids.length, 'task')} (CSV)` : 'Export table (CSV)'}
            </Dropdown.Button>
            <Button type="primary" icon={<PlusOutlined aria-hidden="true" />} href="/" onClick={spaClick('/')}>New analysis</Button>
          </div>
        </div>
        <div className="dara-filters" role="search" aria-label="Filter the results">
          <Input
            prefix={<SearchOutlined style={{ color: 'var(--dara-text-hint)' }} aria-hidden="true" />}
            placeholder="Sample or file name"
            allowClear
            value={nameText}
            onChange={event => setNameText(event.target.value)}
            onPressEnter={() => update({ name: nameText.trim() })}
            aria-label="Filter by sample or file name"
            className="dara-filter-name"
          />
          {/* Whose tasks: one select, searchable by typing; the list is as wide as its longest name and count. */}
          <Select showSearch value={whoseValue(view, remembered)} options={whose} optionLabelProp="text" optionFilterProp="text"
            dropdownMatchSelectWidth={false} notFoundContent="No matching user" aria-label="Whose tasks" className="dara-filter-user"
            onChange={(_, option) => update({ user: option.user, exact: option.exact })} />
          <Select mode="multiple" allowClear placeholder="Status" aria-label="Status" value={view.state} options={STATE_OPTIONS}
            maxTagCount="responsive" maxTagPlaceholder={omitted => `+${omitted.length}`} dropdownMatchSelectWidth={false}
            className="dara-filter-select" onChange={state => update({ state })} />
          <Select mode="multiple" allowClear placeholder="Verdict" aria-label="Verdict" value={view.verdict} options={VERDICT_OPTIONS}
            maxTagCount="responsive" maxTagPlaceholder={omitted => `+${omitted.length}`} dropdownMatchSelectWidth={false}
            className="dara-filter-select" onChange={verdict => update({ verdict })} />
          {clearable(view) && !clearInBody ? <Button type="link" size="small" style={{ padding: 0, height: 'auto' }} onClick={clearFilters}>Clear filters</Button> : null}
        </div>
        {body}
      </div>
    </Layout>
  );
}

export default ResultsPage;
