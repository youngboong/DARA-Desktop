import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  compareVersions, isBusy, parseVersion, plainNotes, refusal, settingsUpdateLabel, showUpdateTag, updateStateText,
} from '../src/dara/server/ui/src/components/appUpdate.mjs';

// Numeric per component, leading "v" ignored, missing parts count as 0.
assert.deepEqual(parseVersion('v1.3.10'), [1, 3, 10]);
assert.equal(parseVersion('1.3.1-rc1'), null);
assert.equal(compareVersions('1.3.10', '1.3.9'), 1);
assert.equal(compareVersions('1.3.1', 'v1.3.1.0'), 0);
assert.equal(compareVersions('1.3.0', '1.3.1'), -1);
assert.equal(compareVersions('x', '1.3.1'), null);

const base = { current: '1.3.1', latest: '1.3.2', packaged: true, available: true, state: 'idle', progress: null, error: null };
assert.equal(showUpdateTag(base), true);
assert.equal(showUpdateTag({ ...base, packaged: false }), false);  // a source checkout never offers updates
assert.equal(showUpdateTag({ ...base, latest: '1.3.1' }), false);
assert.equal(showUpdateTag({ ...base, available: false }), false);
assert.equal(showUpdateTag(null), false);

assert.equal(updateStateText({ ...base, available: false, latest: '1.3.1' }), 'AUTRIX 1.3.1 is up to date');
assert.equal(updateStateText({ ...base, state: 'downloading', progress: 42 }), 'Downloading 42 %');
assert.equal(updateStateText({ ...base, state: 'verifying' }), 'Verifying…');
assert.equal(updateStateText({ ...base, state: 'installing' }), 'Installing: AUTRIX will close and reopen');
assert.equal(updateStateText({ ...base, state: 'error', error: 'damaged' }), 'damaged');
assert.equal(updateStateText({ ...base, available: false, error: 'offline' }), 'offline');
assert.equal(updateStateText(null), 'Checking…');
assert.ok(isBusy({ state: 'verifying' }) && !isBusy({ state: 'error' }) && !isBusy(null));

assert.deepEqual(refusal({ detail: { message: 'Analyses are running', force: true } }), { message: 'Analyses are running', force: true });
assert.deepEqual(refusal({ detail: 'Up to date' }), { message: 'Up to date', force: false });
assert.equal(refusal(null).force, false);

// Release notes: markdown marks go, list bullets keep "• ", identifiers in code spans keep underscores.
assert.equal(plainNotes([
  "## What's new", '', '- **Faster** search ([#12](https://example.org/12))', '  * `quick_rank` and `__init__` cached',
  '', '---', '<!-- generated -->', '> Note: see <https://example.org>', '```', 'pip install dara', '```', '1. Unchanged numbering',
].join('\r\n')), "What's new\n\n• Faster search (#12)\n  • quick_rank and __init__ cached\n\nNote: see https://example.org\npip install dara\n1. Unchanged numbering");
assert.equal(plainNotes('Fixes a crash.'), 'Fixes a crash.');
assert.equal(plainNotes(null), '');

const dialogSrc = readFileSync(new URL('../src/dara/server/ui/src/components/UpdateDialog.js', import.meta.url), 'utf8');
const headerSrc = readFileSync(new URL('../src/dara/server/ui/src/components/HeaderMenu.js', import.meta.url), 'utf8');

assert.equal(settingsUpdateLabel({ ...base, available: false, latest: '1.3.1' }), 'Update app');
assert.equal(settingsUpdateLabel({ ...base, packaged: false }), 'Update app');
assert.equal(settingsUpdateLabel(base), 'Update app (1.3.2)');
assert.equal(settingsUpdateLabel({ ...base, state: 'downloading', progress: 42 }), 'Updating app (42%)…');
assert.equal(settingsUpdateLabel({ ...base, state: 'verifying' }), 'Updating app…');

assert.ok(dialogSrc.includes('refreshOnOpen = false') && dialogSrc.includes('!busy && (refreshOnOpen || !status?.available)'),
  'UpdateDialog refreshes only when asked or not yet available');
assert.ok(dialogSrc.includes('autoInstall = false'), 'UpdateDialog supports one-click autoInstall');
assert.ok(headerSrc.includes('settingsUpdateLabel') && headerSrc.includes('autoInstall={auto_install}'),
  'HeaderMenu Settings item triggers one-click update with autoInstall');
assert.ok(dialogSrc.includes("footer={[<Button key=\"close\" onClick={onClose}>{busy ? 'Hide' : 'Close'}</Button>, ...actions]}"),
  'UpdateDialog uses explicit footer with Hide/Close');
assert.ok(dialogSrc.includes('{busy ? <Progress') && dialogSrc.includes("type={refused ? 'default' : 'primary'}"),
  'UpdateDialog shows active progress for all busy states and demotes Retry when refused');

console.log('app update UI helpers ok');
assert.equal(updateStateText({ state: 'ready', available: false }), 'The installed version could not be read.', 'never "AUTRIX undefined"');
