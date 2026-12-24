import assert from 'node:assert/strict';
import test from 'node:test';
import {
  adoptedLabel, adoptedRwp, apiQuery, backQuery, cancelRowOpen, chunks, clearable, clearedView, deletable, displayName, exportFilename,
  fileRunCounts, filtersActive, formatDate, hasActiveRows, hiddenSelectedCount, isIdentificationEntry, mergeCsv, mergeUsers, middleSplit,
  nonTransientFailure, openRowOnClick, opensRow, parseResultsView, partitionSelected, phaseAmounts, phasesTooltip,
  resultsSearch, retryable, rowStatusLine, runCountFor, verdictView, whoseOptions, whoseValue,
} from '../src/dara/server/ui/src/components/resultsList.mjs';
import { readFileSync } from 'node:fs';
import { listContext, resultsHref } from '../src/dara/server/ui/src/components/sampleNav.mjs';
import { guardHistory, leaveWarning, setLeaveGuard } from '../src/dara/server/ui/src/components/leaveGuard.mjs';
import { errorText, responseError } from '../src/dara/server/ui/src/components/exportTable.js';

test('the Results view round-trips through the address', () => {
  const view = parseResultsView('?page=3&limit=500&user=Ann&name=ZnO&state=FIZZLED,BOGUS&verdict=expert,check&sort=rwp&order=desc&selected=41,9,9,x,22');
  assert.deepEqual(view, {
    page: 3, limit: 100, user: 'Ann', name: 'ZnO', state: ['FIZZLED'], verdict: ['expert', 'check'],
    sort: 'rwp', order: 'desc', selected: [41, 9, 22], exact: false,
  });
  assert.equal(resultsSearch(view), 'page=3&limit=100&user=Ann&name=ZnO&state=FIZZLED&verdict=expert,check&sort=rwp&order=desc&selected=41,9,22');
  assert.deepEqual(parseResultsView(`?${resultsSearch(view)}`), view);
  // The server gets no selection and no empty user.
  assert.equal(apiQuery(view), 'page=3&limit=100&user=Ann&name=ZnO&state=FIZZLED&verdict=expert%2Ccheck&sort=rwp&order=desc');
  assert.equal(apiQuery({ ...view, user: '' }, { page: 1, limit: 100 }).includes('user='), false);
  // The Verdict filter also offers identifications.
  assert.deepEqual(parseResultsView('?verdict=identification,bogus').verdict, ['identification']);
  assert.ok(apiQuery(parseResultsView('?verdict=identification')).endsWith('&verdict=identification'));
});

test('no user in the address means the remembered user; an empty one means all users', () => {
  assert.equal(parseResultsView('', 'ann').user, 'ann');
  // My tasks: the whole user name, kept in the address and sent to the server
  const mine = parseResultsView('', 'ann');
  assert.equal(mine.exact, true);
  assert.equal(resultsSearch(mine), 'page=1&limit=50&user=ann&exact=1');
  assert.deepEqual(parseResultsView(`?${resultsSearch(mine)}`), mine);
  assert.ok(apiQuery(mine).includes('user=ann&user_exact=true'));
  assert.equal(parseResultsView('?user=ann').exact, false, 'a typed user filter stays "contains"');
  assert.equal(parseResultsView('?user=', 'ann').user, '');
  assert.equal(parseResultsView('', null).user, '');
  assert.equal(resultsSearch(parseResultsView('?user=', 'ann')), 'page=1&limit=50&user=');
  const defaults = parseResultsView('?page=0&limit=-5&sort=evil&order=up');
  assert.deepEqual([defaults.page, defaults.limit, defaults.sort, defaults.order], [1, 50, null, null]);
  assert.equal(filtersActive(defaults), false);
  assert.equal(filtersActive({ ...defaults, verdict: ['high'] }), true);
});

test('one select says whose tasks are listed; old links keep their meaning', () => {
  const mine = parseResultsView('', 'ann');
  const options = whoseOptions(['Ann', 'bob', 'Carol'], 'ann', mine);
  assert.deepEqual(options.map(item => item.text), ['Mine (ann)', 'All users', 'bob', 'Carol']);
  assert.equal(whoseValue(mine, 'ann'), 'mine');
  assert.equal(whoseValue(parseResultsView('?user=', 'ann'), 'ann'), 'all');
  // A user of the list is matched as the whole name, like Mine: the count beside the name is the list's total.
  const bob = options.find(item => item.text === 'bob');
  const picked = { ...mine, user: bob.user, exact: bob.exact };
  assert.equal(resultsSearch(picked), 'page=1&limit=50&user=bob&exact=1');
  assert.equal(whoseValue(picked, 'ann'), bob.value);
  assert.equal(whoseValue(parseResultsView('?user=BOB&exact=1', 'ann'), 'ann'), bob.value, 'case is ignored');
  // A link made with the old user box ("contains"): the same rows, shown as its own choice.
  const old = parseResultsView('?user=an', 'ann');
  assert.equal(whoseValue(old, 'ann'), 'text:an');
  assert.deepEqual(whoseOptions(['Ann', 'bob'], 'ann', old).slice(-1), [{ value: 'text:an', text: 'Contains "an"', user: 'an', exact: false }]);
  // A link to a user whose tasks are gone still names that user.
  assert.equal(whoseOptions(['bob'], 'ann', parseResultsView('?user=Dave&exact=1', 'ann')).slice(-1)[0].text, 'Dave');
  // Nobody remembered: no Mine.
  assert.deepEqual(whoseOptions(['bob'], '', parseResultsView('', null)).map(item => item.value), ['all', 'user:bob']);
});

test('"Clear filters" keeps whose tasks are listed', () => {
  const mine = parseResultsView('?page=3&name=zno&state=COMPLETED', 'ann');
  assert.equal(clearable(mine), true);
  const cleared = clearedView(mine);
  assert.deepEqual([cleared.user, cleared.exact, cleared.name, cleared.state, cleared.page], ['ann', true, '', [], 1]);
  assert.equal(clearable(cleared), false, 'Mine alone is nothing to clear');
  const all = clearedView(parseResultsView('?user=&verdict=high', 'ann'));
  assert.deepEqual([all.user, all.exact, all.verdict], ['', false, []]);
  assert.equal(clearable(parseResultsView('?user=bob&exact=1', 'ann')), false, 'nor is another user of the list');
  const old = parseResultsView('?user=an', 'ann');
  assert.equal(clearable(old), true, 'the "contains" user of an old link is cleared');
  assert.deepEqual([clearedView(old).user, clearedView(old).exact], ['', false]);
});

test('final phases of a refined fit carry their amounts, the largest first', () => {
  const symbols = ['P21/c', 'Pmmn', 'Pmn21', 'C2/c', 'P63mc']; // stands for isSpaceGroup of ChemicalFormula.js
  const isSymbol = text => symbols.includes(text);
  const summary = { phases: [
    { label: 'V2O5, Pmmn', weight_percent: 33.3412 },
    { label: 'Bi2O3, P21/c', weight_percent: 56.76, provenance: { label: 'Experimental structure (COD 1010004)' } },
    { label: 'VBiO4, C2/c', weight_percent: 9.9 },
  ] };
  assert.deepEqual(phaseAmounts(summary, isSymbol),
    [{ text: 'Bi2O3', amount: '56.8' }, { text: 'V2O5', amount: '33.3' }, { text: 'VBiO4', amount: '9.9' }]);
  assert.equal(phasesTooltip(summary),
    'Bi2O3, P21/c — 56.8 wt% — Experimental structure (COD 1010004)\nV2O5, Pmmn — 33.3 wt%\nVBiO4, C2/c — 9.9 wt%');
  // Two structures of one formula keep their space groups; a mineral name is no space group.
  assert.deepEqual(phaseAmounts({ phases: [{ label: 'V2O5, Pmmn', weight_percent: 40 }, { label: 'V2O5, Pmn21', weight_percent: 60 }] }, isSymbol),
    [{ text: 'V2O5, Pmn21', amount: '60.0' }, { text: 'V2O5, Pmmn', amount: '40.0' }]);
  assert.deepEqual(phaseAmounts({ phases: [{ label: 'Anatase, TiO2', weight_percent: 60.24 }, { label: 'Rutile, TiO2', weight_percent: 39.76 }] }, isSymbol),
    [{ text: 'Anatase, TiO2', amount: '60.2' }, { text: 'Rutile, TiO2', amount: '39.8' }]);
  // A phase without an amount (Le Bail) comes last; a lone phase at 100 wt% without e.s.d. prints '100', matching the task page.
  assert.deepEqual(phaseAmounts({ phases: [{ label: 'A', weight_percent: null }, { label: 'ZnO, P63mc', weight_percent: 100 }] }, isSymbol),
    [{ text: 'ZnO', amount: '100' }, { text: 'A', amount: null }]);
  // With an e.s.d., the decimal places follow weightText (task page & report precision).
  assert.deepEqual(phaseAmounts({ phases: [{ label: 'Bi2O3, P21/c', weight_percent: 56.76, weight_esd_percent: 0.04 }] }, isSymbol),
    [{ text: 'Bi2O3', amount: '56.76' }]);
  // Parenthesized space-group labels strip cleanly when unique and remain when two polymorphs share a formula.
  assert.deepEqual(phaseAmounts({ phases: [{ label: 'Bi2O3 (P21/c)', weight_percent: 56.76 }, { label: 'VBiO4 (C2/c)', weight_percent: 43.24 }] }, isSymbol),
    [{ text: 'Bi2O3', amount: '56.8' }, { text: 'VBiO4', amount: '43.2' }]);
  assert.deepEqual(phaseAmounts({ phases: [{ label: 'Bi2O3 (P21/c)', weight_percent: 60 }, { label: 'Bi2O3 (C2/c)', weight_percent: 40 }] }, isSymbol),
    [{ text: 'Bi2O3 (P21/c)', amount: '60.0' }, { text: 'Bi2O3 (C2/c)', amount: '40.0' }]);
  const identified = { phases: [{ label: 'b', weight_percent: null }, { label: 'a', weight_percent: null }] };
  assert.equal(phaseAmounts(identified, isSymbol), null);
  assert.equal(phasesTooltip(identified), 'b\na', 'stored order');
  assert.equal(phaseAmounts({}), null);
  assert.equal(phaseAmounts(null), null);
});

test('a click on a row opens it, except on its links and controls or after selecting text', () => {
  let selection = '';
  globalThis.window = { getSelection: () => ({ toString: () => selection }) };
  // `inside`: the row holds the target; `link`: the target is in a link; `controls`: its cell holds a button or an input
  const click = ({ inside = true, link = false, controls = false, ...keys } = {}) => ({
    currentTarget: { contains: () => inside },
    target: { closest: selector => (selector === 'a' ? (link ? {} : null) : { querySelector: () => (controls ? {} : null) }) },
    ...keys,
  });
  assert.equal(opensRow(click()), true);
  assert.equal(opensRow(click({ link: true })), false, 'a link opens itself');
  assert.equal(opensRow(click({ controls: true })), false, 'the checkbox and row-menu cells');
  assert.equal(opensRow(click({ inside: false })), false, 'a menu item or tooltip drawn outside the row');
  assert.equal(opensRow(click({ ctrlKey: true })), false);
  selection = 'Bi2O3';
  assert.equal(opensRow(click()), false, 'the click ended a text selection');
  // Delayed single-click opener: double-click (detail >= 2) cancels the first click's scheduled navigation.
  selection = '';
  const timers = new Map();
  let nextId = 1;
  const schedule = (fn, ms) => { const id = nextId++; timers.set(id, { fn, ms }); return id; };
  const clear = id => { timers.delete(id); };
  let opened = 0;
  assert.equal(openRowOnClick(click({ detail: 1 }), () => { opened += 1; }, { delay: 300, schedule, clear }), true);
  assert.equal(timers.size, 1);
  assert.equal([...timers.values()][0].ms, 300);
  // Second click of a double-click cancels it before firing.
  assert.equal(openRowOnClick(click({ detail: 2 }), () => { opened += 1; }, { delay: 300, schedule, clear }), false);
  assert.equal(timers.size, 0);
  assert.equal(opened, 0);
  // Single click that is not cancelled fires after the delay.
  assert.equal(openRowOnClick(click({ detail: 1 }), () => { opened += 1; }, { delay: 300, schedule, clear }), true);
  [...timers.values()][0].fn();
  assert.equal(opened, 1);
  // Selection created while waiting also blocks navigation.
  assert.equal(openRowOnClick(click({ detail: 1 }), () => { opened += 1; }, { delay: 300, schedule, clear }), true);
  selection = 'selected';
  [...timers.values()][0].fn();
  assert.equal(opened, 1);
  cancelRowOpen(clear);
  delete globalThis.window;
});

test('fileRunCounts counts loaded rows sharing a file name', () => {
  const counts = fileRunCounts([
    { fw_id: 7, name: 'Cr2O3-2MnO_1100C_60min.xrdml' },
    { fw_id: 8, name: 'Cr2O3-2MnO_1100C_60min.xrdml' },
    { fw_id: 9, name: '  cr2o3-2mno_1100c_60min.xrdml ' },
    { fw_id: 10, name: 'other.xy' },
    { fw_id: 11, name: '' },
  ]);
  assert.equal(runCountFor(counts, { name: 'Cr2O3-2MnO_1100C_60min.xrdml' }), 3);
  assert.equal(runCountFor(counts, { name: 'other.xy' }), 1);
  assert.equal(runCountFor(counts, { name: 'missing.xy' }), 0);
  assert.equal(runCountFor(counts, {}), 0);
});

test('a task link returns to the same view, selection included', () => {
  const view = parseResultsView('?page=2&user=&state=COMPLETED&selected=1,2');
  const context = listContext(`?id=2&list=1,2&back=${encodeURIComponent(backQuery(view))}`, 2);
  assert.equal(resultsHref(context), '/results?page=2&limit=50&user=&state=COMPLETED&selected=1%2C2');
  const many = { ...view, selected: Array.from({ length: 600 }, (_, index) => 100000 + index) };
  assert.ok(backQuery(many).endsWith('&selected=kept'), 'too long for the task link: kept in the tab');
  assert.deepEqual(parseResultsView(`?${backQuery(many)}`).selected, [], 'restored by the page, not the parser');
});

test('verdicts, states and the line under the name', () => {
  const done = summary => ({ state: 'COMPLETED', summary: { schema: 5, final_rwp: 8, final_phases: ['a'], ...summary } });
  assert.equal(verdictView(done({ confidence_overall: 'high' })).text, 'High');
  assert.deepEqual([verdictView(done({ confidence_overall: 'expert' })).text, verdictView(done({ confidence_overall: 'expert' })).tone], ['Expert review', 'escalate']);
  assert.equal(verdictView(done({ final_rwp: null, final_phases: [] })).text, 'No fit');
  assert.equal(verdictView(done({ analysis_mode: 'identification' })), null);
  assert.equal(verdictView({ state: 'RUNNING' }), null);
  assert.deepEqual(rowStatusLine({ state: 'RUNNING', progress: { stage: 'Screening reference phases', percent: 45 } }),
    { tone: 'info', percent: 45, text: 'Screening reference phases 45 %' });
  assert.equal(rowStatusLine({ state: 'RUNNING' }), null, 'nothing beyond the Running tag yet');
  assert.equal(rowStatusLine({ state: 'RUNNING', progress: { percent: 10 } }).text, '10 %');
  assert.equal(rowStatusLine({ state: 'READY', queue_position: 3 }).text, 'Position 3 in the queue');
  assert.equal(rowStatusLine({ state: 'READY' }), null);
  assert.equal(rowStatusLine({ state: 'CANCELLING' }), null);
  assert.equal(rowStatusLine({ state: 'FIZZLED', error_summary: { title: 'Out of memory' } }).text, 'Out of memory');
  assert.equal(rowStatusLine({ state: 'COMPLETED' }), null);
  assert.equal(hasActiveRows([{ state: 'COMPLETED' }, { state: 'READY' }]), true);
  assert.equal(hasActiveRows([{ state: 'COMPLETED' }]), false);
});

test('Rwp of the adopted fit, as the server sorts it', () => {
  assert.equal(adoptedRwp({ final_rwp: 7.5, best_rwp: 9 }), 7.5);
  assert.equal(adoptedRwp({ adopted_rwp: 6, final_rwp: 7.5 }), 6);
  assert.equal(adoptedRwp({ best_rwp: 9 }), 9);
});

test('adopted fit short codes match the task page (C<n>, v<n>), with #N as fallback for old summaries', () => {
  assert.deepEqual(adoptedLabel(1, 2), { text: 'C2', title: 'Fit C2 adopted' });
  assert.deepEqual(adoptedLabel(2, { adopted: 2, adopted_number: 1 }), { text: 'C1', title: 'Fit C1 adopted' });
  assert.deepEqual(adoptedLabel(2, { adopted: 1, adopted_number: 2 }), { text: '#3', title: 'Fit #3 adopted' },
    'a stale summary for another adoption must not supply its C-number');
  assert.deepEqual(adoptedLabel(1), { text: '#2', title: 'Fit #2 adopted' });
  assert.deepEqual(adoptedLabel('best', 2), { text: 'v1', title: 'Automatic fit (v1) adopted' });
  assert.deepEqual(adoptedLabel('version:3'), { text: 'v3', title: 'Version 3 adopted' });
});

test('names: sample first, middle ellipsis keeps the distinguishing end, one date format', () => {
  assert.deepEqual(displayName({ name: 'a.xy', sample: 'ZnO 300' }), { primary: 'ZnO 300', secondary: 'a.xy' });
  assert.deepEqual(displayName({ name: 'a.xy', sample: '' }), { primary: 'a.xy', secondary: null });
  assert.deepEqual(displayName({ name: 'a.xy', sample: 'a.xy' }), { primary: 'a.xy', secondary: null });
  assert.deepEqual(middleSplit('V2O5-2ZnO_400C_long_measurement--8min.xrdml'), ['V2O5-2ZnO_400C_long_measurement', '--8min.xrdml']);
  assert.deepEqual(middleSplit('short.xy'), ['short.xy', '']);
  const [head, tail] = middleSplit('abcdefghijklmnopqrstuvwxyzabcdefghij');
  assert.equal(head + tail, 'abcdefghijklmnopqrstuvwxyzabcdefghij');
  assert.equal(tail.length, 10);
  assert.equal(formatDate('2026-11-12 15:40:07'), '2026-11-12 15:40');
  assert.equal(formatDate('2026-11-12T15:40:07+09:00'), '2026-11-12 15:40');
  assert.equal(formatDate(null), '');
});

test('bulk actions skip rows they do not apply to', () => {
  const rows = new Map([[1, { state: 'RUNNING' }], [2, { state: 'COMPLETED' }], [3, { state: 'FIZZLED', error_summary: { temporary: true } }]]);
  assert.deepEqual(partitionSelected([1, 2, 3, 4], rows, deletable), { ids: [2, 3], skipped: [1, 4] }, 'a row not loaded is never acted on');
  assert.equal(retryable(rows.get(3)), true);
  assert.equal(retryable({ state: 'FIZZLED', error_summary: { temporary: false } }), false);
});

test('exports in parts of 50 merge into one CSV with one header', () => {
  assert.deepEqual(chunks([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.equal(chunks(Array.from({ length: 120 }, (_, index) => index)).length, 3);
  const merged = mergeCsv(['﻿task_id,phase\r\n41,ZnO\r\n', 'task_id,phase\r\n9,Fe2O3\r\n22,Y2O3\r\n']);
  assert.equal(merged, '﻿task_id,phase\r\n41,ZnO\r\n9,Fe2O3\r\n22,Y2O3\r\n');
  assert.equal(mergeCsv(['h\r\n1']), '﻿h\r\n1\r\n');
  assert.equal(mergeCsv([]), '');
  assert.equal(exportFilename(30, new Date(2026, 10, 18)), 'dara_tasks_20261118_30.csv');
});

test('the leave guard asks only while a page registers unsaved work', () => {
  assert.equal(leaveWarning(), null);
  const off = setLeaveGuard(() => 'The pattern is not kept.');
  assert.equal(leaveWarning(), 'The pattern is not kept.');
  off();
  assert.equal(leaveWarning(), null);
});

test('Back and Forward to another page with unsaved work restore direction and Leave replays the step', () => {
  const listeners = [];
  const entries = [{ pathname: '/tutorial/', search: '', hash: '', state: null }];
  let cursor = 0;
  const syncLocation = () => {
    window.location.pathname = entries[cursor].pathname;
    window.location.search = entries[cursor].search;
    window.location.hash = entries[cursor].hash;
    window.history.state = entries[cursor].state;
  };
  const pop = () => {
    const event = { state: entries[cursor].state, stopped: false, stopImmediatePropagation() { this.stopped = true; } };
    listeners.forEach(fn => fn(event));
    return event.stopped;
  };
  const goSteps = [];
  globalThis.window = {
    location: { pathname: '/tutorial/', search: '', hash: '' },
    addEventListener: (type, fn) => { if (type === 'popstate') listeners.push(fn); },
    history: {
      state: null,
      get length() { return entries.length; },
      pushState(state, _title, url) {
        const parsed = new URL(url, 'http://127.0.0.1');
        entries.splice(cursor + 1, entries.length - cursor - 1, { pathname: parsed.pathname, search: parsed.search, hash: parsed.hash, state });
        cursor = entries.length - 1;
        syncLocation();
      },
      replaceState(state, _title, url) {
        if (url !== undefined) {
          const parsed = new URL(url, 'http://127.0.0.1');
          entries[cursor] = { pathname: parsed.pathname, search: parsed.search, hash: parsed.hash, state };
        } else {
          entries[cursor] = { ...entries[cursor], state };
        }
        syncLocation();
      },
      go(step) {
        goSteps.push(step);
        cursor += step;
        syncLocation();
        pop();
      },
    },
  };
  const asked = [];
  guardHistory((text, leave) => asked.push([text, leave]));
  assert.equal(typeof entries[0].state?.daraIndex, 'number', 'initial entry is indexed');
  window.history.pushState({ key: 'res' }, '', '/results/');
  window.history.pushState({ key: 't6' }, '', '/task/?id=6');
  assert.equal(entries[1].state.key, 'res', 'existing state keys are preserved');

  // Nothing unsaved: Back reaches the router.
  cursor -= 1; syncLocation();
  assert.equal(pop(), false, 'nothing unsaved: the router goes on');

  // Return to task 6, edit notes, press Back -> Stay restores with go(+1).
  cursor += 1; syncLocation();
  pop();
  const off = setLeaveGuard(() => 'Lab notes are not saved.');
  cursor -= 1; syncLocation();
  assert.equal(pop(), true, 'Back held');
  assert.deepEqual(goSteps.slice(-1), [1], 'Back restored with go(+1)');
  assert.equal(window.location.pathname, '/task/');
  assert.equal(asked[0][0], 'Lab notes are not saved.');

  // Forward with unsaved notes: task 6 -> Results (while clean) -> Back to task 6 -> dirty -> Forward.
  off();
  window.history.pushState({}, '', '/results/?page=1');
  cursor -= 1; syncLocation();
  pop(); // now at task 6 with Results ahead at cursor + 1
  const off2 = setLeaveGuard(() => 'Lab notes are not saved.');
  cursor += 1; syncLocation(); // user presses Forward to /results/
  assert.equal(pop(), true, 'Forward held');
  assert.deepEqual(goSteps.slice(-1), [-1], 'Forward restored with go(-1)');
  assert.equal(window.location.pathname, '/task/', 'Stay keeps task URL');

  // Leave on Forward replays go(+1) and lets the popstate reach the router (no extra history entry).
  const lenBefore = entries.length;
  let passedToRouter = false;
  listeners.push(event => { if (!event.stopped) passedToRouter = true; });
  asked[1][1]();
  assert.deepEqual(goSteps.slice(-1), [1], 'Leave on Forward steps +1');
  assert.equal(window.location.pathname, '/results/');
  assert.equal(passedToRouter, true, 'router receives the replayed popstate');
  assert.equal(entries.length, lenBefore, 'no duplicate history entry pushed');

  // Back + Leave from task 6 -> Results keeps /tutorial/ one Back away.
  cursor -= 1; syncLocation();
  pop(); // back at task 6
  cursor -= 1; syncLocation(); // user presses Back to /results/
  assert.equal(pop(), true, 'Back held again');
  passedToRouter = false;
  asked[2][1]();
  assert.deepEqual(goSteps.slice(-1), [-1], 'Leave on Back steps -1');
  assert.equal(window.location.pathname, '/results/');
  assert.equal(passedToRouter, true);
  assert.equal(entries[cursor - 1].pathname, '/tutorial/', 'previous entry is still /tutorial/');
  off2();
  delete globalThis.window;
});

test('Back from one task to another with unsaved lab notes is asked; Back within the task is not', () => {
  const listeners = [];
  const steps = [];
  globalThis.window = {
    location: { pathname: '/task/', search: '?id=6&fit=best', hash: '' },
    addEventListener: (type, fn) => { if (type === 'popstate') listeners.push(fn); },
    history: {
      state: { daraFit: true },
      length: 2,
      pushState(state) { this.state = state; },
      replaceState(state) { this.state = state; },
      go: step => steps.push(step),
    },
  };
  const asked = [];
  guardHistory(text => asked.push(text));
  const pop = () => { const event = { state: window.history.state, stopped: false, stopImmediatePropagation() { this.stopped = true; } }; listeners.forEach(fn => fn(event)); return event.stopped; };
  const off = setLeaveGuard(() => 'Lab notes are not saved.');
  window.location.search = '?id=6';
  assert.equal(pop(), false, 'closing the fit workspace (same task) is the page\'s own step');
  window.location.search = '?id=5&list=5,6';
  window.history.state = null; // unindexed fallback entry
  assert.equal(pop(), true, 'another task: held');
  assert.deepEqual(steps, [1], 'unindexed entry falls back to go(1)');
  assert.deepEqual(asked, ['Lab notes are not saved.']);
  off();
  delete globalThis.window;
});

test('user suggestions merge spellings that differ only in case', () => {
  const first = mergeUsers([], ['amy', 'Bob', 'unknown', '', null]);
  assert.deepEqual(first, ['amy', 'Bob']);
  assert.equal(mergeUsers(first, ['Amy', 'bob']), first, 'nothing new: the same array');
  assert.deepEqual(mergeUsers(first, ['carol']), ['amy', 'Bob', 'carol']);
});

test('a failed load, delete or export says what failed and what to do, never a status code', async () => {
  const answer = (status, body) => ({ status, json: async () => (body === undefined ? Promise.reject(new SyntaxError('not JSON')) : body) });
  const fallback = 'The table could not be exported. Try again.';
  assert.equal((await responseError(answer(409, { detail: 'A queued or running task cannot be deleted' }), fallback)).message,
    'A queued or running task cannot be deleted', 'the server\'s own sentence');
  for (const response of [answer(500), answer(502, { detail: [{ msg: 'field required' }] })]) {
    assert.equal((await responseError(response, fallback)).message, fallback);
  }
  assert.match(errorText(new TypeError('Failed to fetch')), /^The DARA server did not answer\./);
  assert.equal(errorText(new Error('Request failed (HTTP 500).')), 'The server reported an error. Try again.');
  assert.equal(errorText(new Error('Task not found')), 'Task not found');
});

test('nonTransientFailure and hiddenSelectedCount classify selection edge cases', () => {
  assert.equal(nonTransientFailure({ state: 'FIZZLED', error_summary: { temporary: false } }), true);
  assert.equal(nonTransientFailure({ state: 'FIZZLED' }), true);
  assert.equal(nonTransientFailure({ state: 'FIZZLED', error_summary: { temporary: true } }), false);
  assert.equal(nonTransientFailure({ state: 'COMPLETED' }), false);
  assert.equal(nonTransientFailure(null), false);
  assert.equal(hiddenSelectedCount([1, 2, 3, 4], [2, 4, 5]), 2);
  assert.equal(hiddenSelectedCount([], [1, 2]), 0);
  assert.equal(hiddenSelectedCount([1, 2], []), 2);
});

test('ResultColumns preserves Identification verdict, keyboard tooltip access, and width sharing', () => {
  const colsSrc = readFileSync(new URL('../src/dara/server/ui/src/components/ResultColumns.js', import.meta.url), 'utf8');
  assert.ok(colsSrc.includes('>Identification</Tag>'), 'Identification label preserved');
  assert.ok(!colsSrc.includes('Not refined'), 'never relabelled to Not refined');
  assert.ok(!colsSrc.includes("width: '27%'"), 'Name column does not steal width from Final phases');
  assert.ok(colsSrc.includes("trigger={['hover', 'focus']}") && colsSrc.includes('tabIndex={0}'), 'keyboard tooltip access');
});

test('identification entries are detected from top-level or summary analysis_mode and are never retryable', () => {
  assert.equal(isIdentificationEntry({ analysis_mode: 'identification' }), true);
  assert.equal(isIdentificationEntry({ summary: { analysis_mode: 'identification' } }), true);
  assert.equal(isIdentificationEntry({ analysis_mode: 'elemental', summary: { analysis_mode: 'elemental' } }), false);
  assert.equal(isIdentificationEntry(null), false);
  assert.equal(retryable({ state: 'FIZZLED', analysis_mode: 'identification', error_summary: { temporary: true } }), false);
  assert.equal(retryable({ state: 'FIZZLED', summary: { analysis_mode: 'identification' }, error_summary: { temporary: true } }), false);
  assert.equal(nonTransientFailure({ state: 'FIZZLED', analysis_mode: 'identification', error_summary: { temporary: true } }), true);
  const resultsSrc = readFileSync(new URL('../src/dara/server/ui/src/pages/results.js', import.meta.url), 'utf8');
  assert.ok(resultsSrc.includes('error?.status === 409'), '409 stops retry-plan refetch loop');
});
