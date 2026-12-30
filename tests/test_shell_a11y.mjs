// App shell, keyboard/focus, forced-colors, tutorial and copy invariants (U10f).
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const read = rel => readFileSync(new URL(`../src/dara/server/ui/src/${rel}`, import.meta.url), 'utf8');

test('HeaderMenu: Settings menu, spaClick/GuardedLink, 32px rows, modals and update polling', () => {
  const src = read('components/HeaderMenu.js');
  const clickIdx = src.indexOf('const handleClick =');
  const keepIdx = src.indexOf('keep_open.current = true', clickIdx);
  const mpIdx = src.indexOf("if (key === 'mp-key')", clickIdx);
  assert.ok(clickIdx > 0 && keepIdx > clickIdx && keepIdx < mpIdx, 'keep_open guards all menu item clicks before key branches');
  assert.match(src, /export function spaClick\(to\)/, 'spaClick(to) exported for plain links');
  assert.match(src, /if \(Anchor\)\s*\{\s*event\.preventDefault\(\);\s*navigate\(to\);/,
    'GuardedLink routes Anchor left-clicks through Gatsby navigate');
  assert.match(src, /afterClose:\s*\(\)\s*=>\s*\{\s*if \(document\.activeElement === document\.body\)/, 'GuardedLink restores focus when body gets it');
  assert.match(src, /height:\s*32px;\s*line-height:\s*32px;/, 'Settings popup items use 32 px row height');
  assert.ok(src.includes("triggerSubMenuAction='click'") && src.includes("prev.includes('help') ? [] : ['help']"), 'Settings submenu toggles on click');
  assert.ok(src.includes("aria-label='Settings'") && src.includes("title='Settings'"), 'header menu stays named Settings without advanced dot');
  assert.ok(!src.includes('CederGroupHub.github.io') && !src.includes("key='tutorial'") && !src.includes('useAdvancedTools') && !src.includes('dara-nav-adv-dot'),
    'Documentation, Tutorial and Advanced analysis tools removed from HeaderMenu');
  assert.ok(src.includes("key='mp-key'") && src.includes('<MpKeyDialog') && src.includes("key='structure-library'") && src.includes('<StructureLibraryModal'),
    'Settings exposes Materials Project API key and Structure library dialogs');
  assert.ok(src.includes('isBusy(update)') && src.includes('refreshOnOpen={refresh_on_open}'), 'header polls busy updates and passes refreshOnOpen');
});

test('Layout: RG6 sentinel loop, RG8 dropdown arrow keys, RG3 modal trigger restore, RA9 stepper icons, RA10 h1 boundary, single Helmet', () => {
  const src = read('components/Layout.js');
  assert.ok(src.includes('.ant-input-number-handler .anticon:not([aria-hidden])'), 'InputNumber stepper icons hidden from AX tree');
  assert.ok(src.includes('node === dialog.firstElementChild ? controls[controls.length - 1] : controls[0]'), 'Tab/Shift+Tab loop skips modal sentinels');
  assert.ok(src.includes('function openDropdownArrow('), 'ArrowDown/ArrowUp enter open dropdown menus');
  assert.ok(src.includes('function watchModalTriggers('), 'global modal trigger restore active');
  assert.ok(src.includes('<h1>This page could not be displayed</h1>'), 'ErrorBoundary uses h1');
  assert.ok(!src.includes('<h3>This page could not be displayed</h3>'), 'ErrorBoundary no longer skips heading level');
  assert.ok(src.includes('Reload') && src.includes('Back to Results') && src.includes('dara-empty-actions'), 'ErrorBoundary offers Reload and Back to Results actions');
  assert.ok(!src.includes('Halmet') && !src.includes('SiderAntd') && !src.includes('function Sider('), 'Halmet typo and unused Sider removed');
  assert.equal((src.match(/<Helmet\b/g) || []).length, 1, 'merged into a single Helmet block');
  assert.ok(src.includes('<meta charSet="utf-8" />'), 'charSet uses React camelCase');
});

test('CSS tokens and layout: RA6 forced-colors, RM8 affix-wrapper focus ring, RT12 type scale, design tokens & contracts', () => {
  const tokens = read('components/tokens.css');
  const layout = read('components/layout.css');
  assert.ok(tokens.includes('.ant-input-affix-wrapper:has(input:focus-visible)'), 'affix wrapper draws single focus ring');
  assert.ok(tokens.includes('.ant-input-affix-wrapper input:focus-visible { outline: none !important; }'), 'inner input drops duplicate ring');
  assert.ok(tokens.includes('.ant-switch { border: 1px solid ButtonText; }'), 'forced-colors switches get visible border');
  assert.ok(tokens.includes('--dara-control-border: #868c88;'), '3:1+ interactive control border token preserved');
  assert.ok(tokens.includes('--dara-radius: 6px;') && tokens.includes('--dara-radius-md: 10px;'), 'radius tokens defined');
  assert.ok(tokens.includes('--dara-shadow-card:') && tokens.includes('--dara-shadow-popover:'), 'card and popover shadow tokens defined');
  assert.ok(tokens.includes('--dara-brass-bg: #dfb54c;') && tokens.includes('--dara-neutral: #4a504c;') && tokens.includes('--dara-neutral-bg: #f2f4f0;') && tokens.includes('--dara-neutral-border: #d2d6ce;'),
    'warm neutral and brass tokens defined');
  assert.ok(tokens.includes(':not(.ant-btn-text):not([disabled]):hover') && tokens.includes('.ant-btn-text:not([disabled]):hover'), 'text button hover avoids blue border flash');
  assert.ok(tokens.includes('.ant-slider:hover .ant-slider-rail { background-color: #6d736f; }'), 'slider rail hover darkens instead of inverting');
  assert.ok(tokens.includes('.ant-layout-content h2 { font-size: var(--dara-font-16); font-weight: 600;'), 'section h2 uses 16px/600 scale');
  assert.ok(tokens.includes('.dara-pt-grid .dara-pt-cell.is-required') && tokens.includes('.dara-pt-legend .dara-pt-dot.is-selected'), 'forced-colors periodic table states covered');
  assert.ok(tokens.includes('.ant-modal-title, .ant-modal-confirm-body .ant-modal-confirm-title { font-size: var(--dara-font-14); font-weight: 600;'), 'modal titles on 14px/600 scale');
  assert.match(layout, /\.dara-verdict-phases\s*\{[^}]*font-size:\s*var\(--dara-font-14\)/, 'verdict phases row uses 14px token');
  for (const cls of [
    '.dara-standalone-table', '.dara-plot-box', '.dara-loading-box', '.dara-ws-splitter',
    '.dara-ws-plot.is-hidden', '.dara-ws-tabs.is-expanded', '.dara-ws-side', '.dara-ws-side-head',
    '.dara-ws-side-body', '.dara-lp-block', '.dara-lp-group', '.dara-lp-angles', '.dara-lp-item',
    '.dara-lp-key', '.dara-ident-summary', '.dara-ident-agreement', '.dara-select-bulk', '.dara-empty-actions',
  ]) {
    assert.ok(layout.includes(cls), `shared layout class ${cls} defined`);
  }
  assert.match(layout, /\.dara-filter-select\s*\{\s*width:\s*205px;\s*\}/, 'filter select widened to 205px');
  assert.ok(!layout.includes('.dara-name-cell > a') && !layout.includes('.dara-name-meta'), 'dead Results name rules removed');
});

test('Tutorial template: RG4 active section line, F40 accent links, RA11 66ch line measure', () => {
  const src = read('templates/mdTemplates.js');
  assert.ok(src.includes('.markdown-body a { color: var(--dara-accent); }'), 'tutorial links use accent token');
  assert.ok(src.includes('.markdown-body p, .markdown-body li { line-height: 1.6; max-width: 66ch; }'), 'tutorial prose capped at 66ch');
  assert.ok(src.includes('const limit = atEnd ? window.innerHeight : window.innerHeight / 4;'), 'linked heading honoured in top quarter and at page end');
  assert.ok(!src.includes('const target = atEnd ? linked() : null;'), 'old atEnd-only linked check removed');
});

test('Help tooltips, verdict ?, and StructureLibrary ellipsis: RG5, RA8, RG14', () => {
  const conf = read('components/ConfidenceViews.js');
  const cautions = read('components/FitCautionsPanel.js');
  const refLib = read('components/ReferenceLibrary.js');
  const submit = read('pages/index.js');
  const structLib = read('components/StructureLibrary.js');

  assert.ok(conf.includes('How confidence is assessed (opens in your web browser)'), 'verdict ? wording matches desktop launcher');
  assert.ok(!conf.includes('in a new tab'), 'verdict ? no longer claims a new tab');
  assert.ok(!conf.includes('<InfoCircleOutlined aria-label="Parameters without a value" tabIndex={0}'), 'ConfidenceViews uses button, not focusable img');
  assert.ok(!cautions.includes('<InfoCircleOutlined aria-label="Parameters without a value"'), 'FitCautionsPanel uses button, not focusable img');
  assert.ok(refLib.includes('<HelpButton label="Help: Reference library CIFs"'), 'ReferenceLibrary help dismissible on Escape');
  assert.ok(submit.includes('const FieldHelpButton = React.forwardRef('), 'Submit fieldHelp dismissible on Escape');
  assert.ok(structLib.includes("'Stopping…'") && !structLib.includes("'Stopping...'"), 'StructureLibrary uses typographic ellipsis');
});
