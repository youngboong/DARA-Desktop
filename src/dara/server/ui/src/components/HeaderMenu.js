import { Menu, Modal } from 'antd';
import styled, { createGlobalStyle } from 'styled-components';
import { useEffect, useRef, useState } from 'react';
import { Link, navigate } from 'gatsby';
import { leaveWarning } from './leaveGuard.mjs';
import React from 'react';
import UpdateDialog from './UpdateDialog';
import { UPDATE_CHECK_MS, isBusy, settingsUpdateLabel, showUpdateTag } from './appUpdate.mjs';
import { MpKeyDialog } from './ReferenceLibrary.js';
import { StructureLibraryModal } from './StructureLibrary.js';

const URL = process.env.NODE_ENV === 'production' ? '/api' : 'http://localhost:8001/api';

const StyledMenu = styled(Menu)`
  border-bottom: none;
`;

const ICON_SUBMIT = (
  <svg viewBox='0 0 16 16' width='16' height='16' fill='none' stroke='currentColor' strokeWidth='1.5' strokeLinecap='round' strokeLinejoin='round' shapeRendering='geometricPrecision' aria-hidden='true'>
    <path d='M8 10V2.5M5 5.5 8 2.5l3 3' />
    <path d='M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2' />
  </svg>
);
const ICON_RESULTS = (
  <svg viewBox='0 0 16 16' width='16' height='16' fill='none' stroke='currentColor' strokeWidth='1.5' strokeLinecap='round' strokeLinejoin='round' shapeRendering='geometricPrecision' aria-hidden='true'>
    <path d='M2.5 12.5h11' />
    <path d='M4.5 10V7M8 10V4.5M11.5 10V6' />
  </svg>
);
const ICON_SERIES = (
  <svg viewBox='0 0 16 16' width='16' height='16' fill='none' stroke='currentColor' strokeWidth='1.5' strokeLinecap='round' strokeLinejoin='round' shapeRendering='geometricPrecision' aria-hidden='true'>
    <path d='M2.5 4.5 8 2l5.5 2.5L8 7 2.5 4.5Z' />
    <path d='M2.5 8 8 10.5 13.5 8' />
    <path d='M2.5 11.5 8 14l5.5-2.5' />
  </svg>
);
const ICON_GEAR = (
  <svg viewBox='0 0 24 24' width='18' height='18' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round' shapeRendering='geometricPrecision' aria-hidden='true'>
    <circle cx='12' cy='12' r='3.2' />
    <path d='M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' />
  </svg>
);

// The Help popup renders in <body>, outside the header's styles: its states take the app's data blue, not antd's.
const NavPopupStyle = createGlobalStyle`
  .dara-nav-popup.ant-menu-submenu-popup .ant-menu-sub .ant-menu-item:hover,
  .dara-nav-popup.ant-menu-submenu-popup .ant-menu-sub .ant-menu-item-active,
  .dara-nav-popup.ant-menu-submenu-popup .ant-menu-sub .ant-menu-item-selected,
  .dara-nav-popup.ant-menu-submenu-popup .ant-menu-sub .ant-menu-item:hover a,
  .dara-nav-popup.ant-menu-submenu-popup .ant-menu-sub .ant-menu-item-active a,
  .dara-nav-popup.ant-menu-submenu-popup .ant-menu-sub .ant-menu-item-selected a {
    color: var(--dara-accent);
  }

  .dara-nav-popup.ant-menu-submenu-popup .ant-menu-sub .ant-menu-item-selected,
  .dara-nav-popup.ant-menu-submenu-popup .ant-menu-sub .ant-menu-item:active {
    background-color: var(--dara-accent-bg);
  }

  /* Settings popup items match the 32 px row rhythm of dropdowns. */
  .dara-nav-popup.ant-menu-submenu-popup .ant-menu-sub .ant-menu-item,
  .dara-nav-popup.ant-menu-submenu-popup .ant-menu-sub .ant-menu-item:not(:last-child) {
    height: 32px;
    line-height: 32px;
    margin-top: 0;
    margin-bottom: 0;
  }

  /* An item without a link inside takes the focus itself: its ring sits inside, where the popup does not clip it. */
  .dara-nav-popup.ant-menu-submenu-popup .ant-menu-item:focus-visible {
    outline-offset: -2px;
  }
`;

// Header items without a link inside (Help, the update tag): rc-menu renders them with tabindex -1.
const KEY_STOPS = '.dara-nav-help > .ant-menu-submenu-title, li.dara-nav-update';
const helpTitle = () => document.querySelector('.dara-nav-help > .ant-menu-submenu-title');

// Menu key for the current path; task and compare pages belong to Results, or to Series when
// opened from a series (`from=series`, or a task's `back` naming one).
export function keyForPath(pathname, search = '') {
  const first = pathname.split('/').filter(Boolean)[0];
  if (!first) return 'submit';
  if (!['task', 'compare'].includes(first)) return first;
  const params = new URLSearchParams(search);
  const back = new URLSearchParams(params.get('back') || '');
  return params.get('from') === 'series' || back.get('from') === 'series' ? 'series' : 'results';
}

const isPlainPrimaryClick = (event, target) => Boolean(event) && !event.defaultPrevented && event.button === 0
  && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
  && (!target || target === '_self');

/** Client-side navigation click handler for plain `<a href>` / `<Button href>` links (preserves modified/non-primary clicks). */
export function spaClick(to) {
  return event => {
    if (!to || !isPlainPrimaryClick(event, event.currentTarget?.target)) return;
    event.preventDefault();
    navigate(to);
  };
}

/**
 * An in-app link that asks first when the page holds unsaved work (a loaded pattern, a ranking, lab notes):
 * client-side route changes do not fire `beforeunload`.
 */
export function GuardedLink({ to, children, as: Anchor = null, onClick: onOwnClick = null, ...props }) {
  const onClick = event => {
    onOwnClick?.(event);
    if (!to || !isPlainPrimaryClick(event, props.target || event.currentTarget?.target)) return;
    const warning = leaveWarning();
    if (!warning) {
      if (Anchor) {
        event.preventDefault();
        navigate(to);
      }
      return;
    }
    event.preventDefault();
    const link = event.currentTarget;
    // The safe answer has the focus: a second Enter keeps the page.
    Modal.confirm({
      title: 'Leave this page?', content: warning, okText: 'Leave', cancelText: 'Stay', autoFocusButton: 'cancel',
      onOk: () => navigate(to),
      // Opened from the Settings popup, focus cannot return to the hidden item: restore it to Settings or the link.
      afterClose: () => { if (document.activeElement === document.body) (link.closest('.dara-nav-popup') ? helpTitle() : link)?.focus(); },
    });
  };
  // `as`: a component that renders its own link from `href` (antd Button), for a link shaped as a button.
  if (Anchor) return <Anchor href={to} onClick={onClick} {...props}>{children}</Anchor>;
  return <Link to={to} onClick={onClick} {...props}>{children}</Link>;
}

function HeaderMenu({ current = '' } = {}) {
  // The path is read after mount (effect below): the first client render must match the server markup, or hydration leaves the mark off.
  const [ selected_key, set_selected_key ] = useState(current);
  const [ update, set_update ] = useState(null);
  const [ update_open, set_update_open ] = useState(false);
  const [ refresh_on_open, set_refresh_on_open ] = useState(false);
  const [ auto_install, set_auto_install ] = useState(false);
  const [ mpKeyOpen, setMpKeyOpen ] = useState(false);
  const [ structLibOpen, setStructLibOpen ] = useState(false);

  useEffect(() => {
    set_selected_key(current || keyForPath(window.location.pathname, window.location.search));
  }, [current]);
  const [open_keys, set_open_keys] = useState([]);
  const keep_open = useRef(false);

  // Version and update state; the server caches the GitHub check for 6 h.
  useEffect(() => {
    const load = () => fetch(`${URL}/update`).then(response => (response.ok ? response.json() : null))
      .then(data => { if (data) set_update(data); }).catch(() => {});
    load();
    const timer = setInterval(load, UPDATE_CHECK_MS);
    return () => clearInterval(timer);
  }, []);

  const busy_update = isBusy(update);
  // Keep polling update progress in the header while downloading/verifying/installing even if the modal is hidden.
  useEffect(() => {
    if (!busy_update) return undefined;
    const timer = setInterval(() => {
      fetch(`${URL}/update`).then(response => (response.ok ? response.json() : null))
        .then(data => { if (data) set_update(data); }).catch(() => {});
    }, 1000);
    return () => clearInterval(timer);
  }, [busy_update]);

  // shortcut: rc-menu has no prop for a tab stop on these items, so tabindex is set on its DOM; drop this once rc-menu takes one.
  const show_tag = showUpdateTag(update) || busy_update;
  useEffect(() => {
    document.querySelectorAll(KEY_STOPS).forEach(node => node.setAttribute('tabindex', '0'));
  }, [show_tag]);

  // rc-menu opens Settings on Enter and ArrowDown (focus on its first item) but not on Space: Space does the same here,
  // and on the update tag it opens the dialog as Enter does. In the popup Space acts as Enter, and Tab closes the popup
  // and returns to Settings: the popup sits at the end of <body>.
  const handleKeyDown = event => {
    const node = event.target;
    const in_popup = Boolean(node.closest('.dara-nav-popup'));
    if (event.key === 'Tab' && in_popup) {
      event.preventDefault();
      set_open_keys([]);
      helpTitle()?.focus();
      return;
    }
    if (event.key !== ' ') return;
    if (in_popup) {
      event.preventDefault();
      node.click();
    } else if (node.matches('li.dara-nav-update')) {
      event.preventDefault();
      set_refresh_on_open(false);
      set_auto_install(false);
      set_update_open(true);
    } else if (node === helpTitle()) {
      event.preventDefault();
      if (open_keys.includes('help')) {
        set_open_keys([]);
        return;
      }
      set_open_keys(['help']);
      let frames = 30; // the popup mounts and turns visible over the next frames
      const focusFirst = () => {
        const item = document.getElementById(node.getAttribute('aria-controls'))?.querySelector('li[role^="menuitem"]');
        const target = item?.querySelector('a[href]') || item;
        target?.focus();
        frames -= 1;
        if (document.activeElement !== target && frames > 0) requestAnimationFrame(focusFirst);
      };
      requestAnimationFrame(focusFirst);
    }
  };

  const handleClick = ({ key }) => {
    // The click decides the open keys; rc-menu's own open change in the same event is ignored.
    keep_open.current = true;
    setTimeout(() => { keep_open.current = false; }, 0);
    if (key === 'update') { set_refresh_on_open(false); set_auto_install(false); set_update_open(true); }
    if (key === 'check-update') { set_refresh_on_open(true); set_auto_install(true); set_update_open(true); }
    if (key === 'mp-key') setMpKeyOpen(true);
    if (key === 'structure-library') setStructLibOpen(true);
    set_open_keys([]);
  };

  const update_pill = update?.state === 'downloading'
    ? `Updating ${update.progress ?? 0}%`
    : busy_update ? 'Updating…' : 'Update available';

  return (
    <>
    <NavPopupStyle />
    {/* Uncontrolled active item: rc-menu moves it with the arrow keys (Enter or Down opens Settings).
        Each item is its own tab stop (links, Settings, the update tag); the bar itself is not one. */}
    <nav className='dara-header-dock' aria-label='Main'>
      <StyledMenu className='dara-nav-dock' mode='horizontal'
        tabIndex={-1}
        // The selected item follows the page (each page mounts the header): a click that the leave
        // guard stops must not mark another page.
        selectedKeys={[selected_key]}
        onClick={handleClick}
        inlineCollapsed={false}
        disabledOverflow
      >
        <Menu.Item key='submit'>
          <GuardedLink to='/'>{ICON_SUBMIT}<span>Submit</span></GuardedLink>
        </Menu.Item>
        <Menu.Item key='results'>
          <GuardedLink to='/results/'>{ICON_RESULTS}<span>Results</span></GuardedLink>
        </Menu.Item>
        <Menu.Item key='series'>
          <GuardedLink to='/series/'>{ICON_SERIES}<span>Series</span></GuardedLink>
        </Menu.Item>
      </StyledMenu>
    </nav>
    <div className='dara-header-utils'>
      <StyledMenu className='dara-nav-utils' mode='horizontal'
        tabIndex={-1}
        triggerSubMenuAction='click'
        selectedKeys={[]}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        openKeys={open_keys}
        onOpenChange={keys => { if (!keep_open.current) set_open_keys(keys); }}
        inlineCollapsed={false}
        disabledOverflow
      >
        {show_tag ? (
          <Menu.Item key='update' className='dara-nav-update'
            title={busy_update ? 'Update in progress — click to view' : `AUTRIX ${update?.latest} is available`}>
            <span className='dara-update-tag'>{update_pill}</span>
          </Menu.Item>
        ) : null}
        <Menu.SubMenu key='help' className='dara-nav-help' popupClassName='dara-nav-popup'
          title={<span className='dara-nav-help-title' aria-label='Settings' title='Settings'>{ICON_GEAR}</span>}
          onTitleClick={() => set_open_keys(prev => (prev.includes('help') ? [] : ['help']))}>
          <Menu.Item key='mp-key'>Materials Project API key…</Menu.Item>
          <Menu.Item key='structure-library'>Structure library…</Menu.Item>
          {update?.packaged || update?.current ? <Menu.Divider /> : null}
          {update?.packaged ? (
            <Menu.Item key='check-update' className={show_tag ? 'dara-nav-update-item' : undefined}>
              {settingsUpdateLabel(update)}
            </Menu.Item>
          ) : null}
          {update?.current ? <Menu.Item key='version' disabled className='dara-version-item'>{`AUTRIX ${update.current}`}</Menu.Item> : null}
        </Menu.SubMenu>
      </StyledMenu>
    </div>
    <MpKeyDialog open={mpKeyOpen} onClose={() => setMpKeyOpen(false)} />
    <StructureLibraryModal open={structLibOpen} onClose={() => setStructLibOpen(false)} />
    {update?.packaged ? (
      <UpdateDialog open={update_open} onClose={() => set_update_open(false)} status={update} onStatus={set_update}
        refreshOnOpen={refresh_on_open} autoInstall={auto_install}
        // Opened from the Settings popup, focus cannot return to its hidden item and stays in the closing dialog: it goes to Settings.
        afterClose={() => { if (!document.activeElement || document.activeElement === document.body || document.activeElement.closest('.ant-modal-wrap')) helpTitle()?.focus(); }} />
    ) : null}
    </>
  )
}

export default HeaderMenu;