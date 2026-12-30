import React, { useEffect, useRef, useState } from 'react';
import { Button, Layout as LayoutAntd } from 'antd';
import styled from 'styled-components';
import HeaderMenu, { GuardedLink } from './HeaderMenu';
import { Link } from 'gatsby';
import Helmet from 'react-helmet';
import favicon from '../images/favicon.ico';
import { startPresence } from './presence.mjs';

import 'antd/dist/antd.css';
import './tokens.css';
import './layout.css';

const BREAK_POINT = 768;

const {
  Header: HeaderAntd,
  Content: ContentAntd,
} = LayoutAntd;

// shortcut: antd 4 has no option to keep its icons out of a control's name (the sorter's carets join a sortable
// column's name, the loading icon a button's, InputNumber steppers expose "up"/"down" images), and Plotly names its
// mode-bar buttons in data-title only: fixed in the DOM as nodes arrive. Drop on antd 5 and a Plotly that names them.
const UNNAMED = [
  '.ant-table-column-sorter:not([aria-hidden])',
  '.ant-btn-loading-icon:not([aria-hidden])',
  '.ant-input-number-handler .anticon:not([aria-hidden])',
  'a.modebar-btn[data-title]:not([href]):not([aria-label])',
].join(', ');
function nameControls(root) {
  const nodes = [...root.querySelectorAll(UNNAMED)];
  if (root.matches(UNNAMED)) nodes.push(root);
  nodes.forEach(node => {
    if (!node.matches('a.modebar-btn')) { node.setAttribute('aria-hidden', 'true'); return; }
    node.setAttribute('role', 'button');
    node.setAttribute('aria-label', node.getAttribute('data-title'));
  });
}

// shortcut: antd 4's Modal focuses its hidden focus-trap sentinels on open and at the ends of a Tab
// loop (Chrome logs "Blocked aria-hidden…" and Tab stops on an invisible 0x0 node). Move focus on to
// the dialog's first control, or to the last on Shift+Tab from inside. Drop on antd 5.
const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
function leaveSentinel(event) {
  const node = event.target;
  if (!(node instanceof HTMLElement) || node.getAttribute('aria-hidden') !== 'true') return;
  const dialog = node.closest('.ant-modal');
  if (!dialog) return;
  const controls = [...dialog.querySelectorAll(FOCUSABLE)]
    .filter(item => item.getAttribute('aria-hidden') !== 'true' && !item.disabled && item.tabIndex >= 0 && item.getClientRects().length);
  const fromInside = event.relatedTarget && dialog.contains(event.relatedTarget);
  (fromInside && node === dialog.firstElementChild ? controls[controls.length - 1] : controls[0])?.focus();
}

// antd 4 Dropdown leaves focus on the trigger after Enter opens it: ArrowDown/ArrowUp enter the open
// menu instead of scrolling the page.
function openDropdownArrow(event) {
  if ((event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || event.altKey || event.ctrlKey || event.metaKey) return;
  const trigger = event.target instanceof Element ? event.target.closest('.ant-dropdown-open') : null;
  if (!trigger) return;
  const menu = [...document.querySelectorAll('.ant-dropdown:not(.ant-dropdown-hidden) .ant-dropdown-menu')]
    .reverse().find(el => el.getClientRects().length);
  if (!menu) return;
  event.preventDefault();
  menu.focus({ preventScroll: true });
  const code = event.key === 'ArrowDown' ? 40 : 38;
  menu.dispatchEvent(new KeyboardEvent('keydown', { key: event.key, keyCode: code, which: code, bubbles: true, cancelable: true }));
}

// When a dialog or confirmation opened from a menu (dropdown or Help) closes, rc-dialog tries to
// refocus the now-hidden menu item and focus falls to body: remember the menu's trigger and restore it.
function watchModalTriggers() {
  let pending = null;
  const triggers = new WeakMap();
  const wraps = new Map();
  const isVisible = el => Boolean(el && el.isConnected && el.getClientRects().length);
  const isWrapVisible = wrap => wrap.isConnected && wrap.style.display !== 'none';

  const capture = event => {
    if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (target.closest('.ant-dropdown, .ant-dropdown-menu-submenu-popup')) {
      const openTrigger = document.querySelector('.ant-dropdown-open');
      if (openTrigger) pending = { node: openTrigger, at: Date.now() };
      return;
    }
    if (target.closest('.dara-nav-popup')) {
      const help = document.querySelector('.dara-nav-help > .ant-menu-submenu-title');
      if (help) pending = { node: help, at: Date.now() };
      return;
    }
    const control = target.closest('button, [href], [role="button"], [role="menuitem"]');
    pending = control ? { node: control, at: Date.now() } : null;
  };

  const recordOpen = wrap => {
    if (pending && Date.now() - pending.at < 1500 && !wrap.contains(pending.node)) {
      triggers.set(wrap, pending.node);
    }
    pending = null;
  };

  const restoreClose = wrap => {
    const trigger = triggers.get(wrap);
    triggers.delete(wrap);
    if (!trigger) return;
    const active = document.activeElement;
    const lost = !active || active === document.body || !isVisible(active);
    if (lost && isVisible(trigger)) trigger.focus({ preventScroll: true });
  };

  const trackWrap = wrap => {
    if (wraps.has(wrap)) return;
    const state = { visible: isWrapVisible(wrap), observer: null };
    if (state.visible) recordOpen(wrap);
    state.observer = new MutationObserver(() => {
      const now = isWrapVisible(wrap);
      if (now === state.visible) return;
      state.visible = now;
      if (now) recordOpen(wrap);
      else restoreClose(wrap);
    });
    state.observer.observe(wrap, { attributes: true, attributeFilter: ['style'] });
    wraps.set(wrap, state);
  };

  const untrackWrap = wrap => {
    const state = wraps.get(wrap);
    if (!state) return;
    state.observer.disconnect();
    wraps.delete(wrap);
    if (state.visible) restoreClose(wrap);
  };

  const findWraps = node => {
    if (!(node instanceof Element)) return [];
    return node.matches('.ant-modal-wrap') ? [node] : [...node.querySelectorAll('.ant-modal-wrap')];
  };

  document.querySelectorAll('.ant-modal-wrap').forEach(trackWrap);
  document.addEventListener('pointerdown', capture, true);
  document.addEventListener('keydown', capture, true);

  return {
    onAdded: node => findWraps(node).forEach(trackWrap),
    onRemoved: node => findWraps(node).forEach(untrackWrap),
    cleanup: () => {
      document.removeEventListener('pointerdown', capture, true);
      document.removeEventListener('keydown', capture, true);
      wraps.forEach(state => state.observer.disconnect());
      wraps.clear();
    },
  };
}

// Focus moves to the content in place: following the #main link would add a history entry and scroll the header away.
const skipToContent = event => {
  event.preventDefault();
  document.getElementById('main').focus({ preventScroll: true });
};

function Header({ current }) {
  return (
    <HeaderAntd>
      <div className='dara-header-inner'>
        <a className='dara-skip-link' href='#main' onClick={skipToContent}>Skip to content</a>
        <GuardedLink className='page-title' to='/' aria-label='AUTRIX, new analysis'>
          {/* Mark: crisp XRD diffraction sticks layered over two interlocking translucent gears. */}
          <svg className='page-title-mark' viewBox='0 0 28 28' width='28' height='28' shapeRendering='geometricPrecision' aria-hidden='true'>
            <g fill='#e8f3ee' fillOpacity='0.28' fillRule='evenodd'>
              <path d='M16.07,13.60L17.80,14.74L17.48,15.76L15.37,15.80L14.98,16.40L13.99,17.43L14.40,19.46L13.45,19.96L11.93,18.49L11.23,18.64L9.80,18.67L8.66,20.40L7.64,20.08L7.60,17.97L7.00,17.58L5.97,16.59L3.94,17.00L3.44,16.05L4.91,14.53L4.76,13.83L4.73,12.40L3.00,11.26L3.32,10.24L5.43,10.20L5.82,9.60L6.81,8.57L6.40,6.54L7.35,6.04L8.87,7.51L9.57,7.36L11.00,7.33L12.14,5.60L13.16,5.92L13.20,8.03L13.80,8.42L14.83,9.41L16.86,9.00L17.36,9.95L15.89,11.47L16.04,12.17ZM12.95,13.00A2.55,2.55 0 1,0 7.85,13.00A2.55,2.55 0 1,0 12.95,13.00Z' />
              <path d='M23.53,9.59L24.44,10.87L23.87,11.64L22.32,11.16L21.79,11.49L20.61,11.86L19.96,13.30L19.00,13.18L18.64,11.60L18.10,11.31L17.18,10.48L15.61,10.63L15.24,9.74L16.43,8.64L16.40,8.02L16.67,6.81L15.76,5.53L16.33,4.76L17.88,5.24L18.41,4.91L19.59,4.54L20.24,3.10L21.20,3.22L21.56,4.80L22.10,5.09L23.02,5.92L24.59,5.77L24.96,6.66L23.77,7.76L23.80,8.38ZM21.65,8.20A1.55,1.55 0 1,0 18.55,8.20A1.55,1.55 0 1,0 21.65,8.20Z' />
            </g>
            <path
              d='M5.5 21.8V14.5M10.2 21.8V5.5M14.8 21.8V15.8M19.4 21.8V9.2M23.5 21.8V16.8'
              fill='none'
              stroke='var(--dara-brass-bg)'
              strokeWidth='2.15'
              strokeLinecap='square'
            />
            <path d='M2.5 23.8H25.5' fill='none' stroke='currentColor' strokeWidth='1.65' strokeLinecap='square' />
          </svg>
          <span className='page-title-text'>AUTRIX</span>
          <span className='page-title-sub'>Automated Rietveld &amp; Identification for XRD</span>
        </GuardedLink>
        <HeaderMenu current={current} />
      </div>
    </HeaderAntd>
  )
}

/** A render error shows the header, one line and a way back instead of a white page. */
class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) { console.error(error); }
  render() {
    if (!this.state.error) return this.props.children;
    return <div role="alert" className="dara-empty">
      <h1>This page could not be displayed</h1>
      <p>Reload the page to try again.</p>
      <div className="dara-empty-actions">
        <Button type="primary" onClick={() => window.location.reload()}>Reload</Button>
        <Link to="/results/" className="ant-btn" onClick={() => this.setState({ error: null })}>Back to Results</Link>
      </div>
    </div>;
  }
}

const LayoutContainer = styled(LayoutAntd)`
  background: var(--dara-ground);
  min-height: 100vh;

  .ant-layout-header {
    padding: 0 clamp(16px, 2vw, 36px);
    height: 54px;
    line-height: 54px;
    background: var(--dara-shell);
    box-shadow: 0 1px 0 rgba(0, 0, 0, 0.16);
  }

  .dara-header-inner {
    position: relative;
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    gap: 16px;
    height: 54px;
  }

  .dara-header-dock {
    justify-self: center;
    display: flex;
    align-items: center;
    height: 54px;
  }

  .dara-header-utils {
    justify-self: end;
    display: flex;
    align-items: center;
    height: 54px;
  }

  .ant-layout-header .dara-nav-dock.ant-menu-horizontal {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    line-height: 36px;
    border-bottom: none;
    background: transparent;
  }

  .ant-layout-header .dara-nav-dock.ant-menu-horizontal > .ant-menu-item {
    display: inline-flex;
    align-items: center;
    height: 36px;
    line-height: 36px;
    padding: 0 18px;
    border-radius: 8px;
    margin: 0 !important;
    top: 0;
    transition: background-color 0.14s ease, color 0.14s ease;
  }

  .ant-layout-header .dara-nav-dock.ant-menu-horizontal > .ant-menu-item a {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 14px;
    font-weight: 600;
    color: rgba(247, 248, 245, 0.78);
    white-space: nowrap;
  }

  .ant-layout-header .dara-nav-dock.ant-menu-horizontal > .ant-menu-item:hover,
  .ant-layout-header .dara-nav-dock.ant-menu-horizontal > .ant-menu-item:has(:focus-visible) {
    background: rgba(255, 255, 255, 0.08);
  }

  .ant-layout-header .dara-nav-dock.ant-menu-horizontal > .ant-menu-item:hover a,
  .ant-layout-header .dara-nav-dock.ant-menu-horizontal > .ant-menu-item:has(:focus-visible) a {
    color: #ffffff;
  }

  .ant-layout-header .dara-nav-dock.ant-menu-horizontal > .ant-menu-item-selected {
    background: rgba(255, 255, 255, 0.14);
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.18);
  }

  .ant-layout-header .dara-nav-dock.ant-menu-horizontal > .ant-menu-item-selected a {
    color: #ffffff;
  }

  .ant-layout-header .dara-nav-dock.ant-menu-horizontal > .ant-menu-item::after {
    left: 18px;
    right: 18px;
    bottom: 0;
    border-bottom-width: 2.5px;
    border-bottom-color: transparent !important;
    border-radius: 2px;
  }

  .ant-layout-header .dara-nav-dock.ant-menu-horizontal > .ant-menu-item-selected::after {
    border-bottom-color: var(--dara-brass-bg) !important;
  }

  .ant-layout-header .dara-nav-utils.ant-menu-horizontal {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    line-height: 34px;
    border-bottom: none;
    background: transparent;
  }

  .ant-layout-header .dara-nav-utils.ant-menu-horizontal > .ant-menu-item,
  .ant-layout-header .dara-nav-utils.ant-menu-horizontal > .ant-menu-submenu {
    margin: 0 !important;
    top: 0;
    padding: 0 !important;
  }

  .ant-layout-header .dara-nav-utils.ant-menu-horizontal > .ant-menu-item::after,
  .ant-layout-header .dara-nav-utils.ant-menu-horizontal > .ant-menu-submenu::after {
    border-bottom-color: transparent !important;
  }

  .ant-layout-header .dara-nav-utils.ant-menu-horizontal > .ant-menu-item.dara-nav-update:focus-visible .dara-update-tag {
    color: var(--dara-shell-text);
    border-color: var(--dara-shell-text);
  }

  .ant-layout-header .dara-nav-utils.ant-menu-horizontal > .ant-menu-submenu.dara-nav-help {
    display: inline-flex;
    align-items: center;
    height: 34px;
    line-height: 1;
    padding: 0 !important;
    margin: 0 !important;
  }

  .ant-layout-header .dara-nav-help > .ant-menu-submenu-title {
    display: inline-flex !important;
    align-items: center;
    justify-content: center;
    width: 34px;
    height: 34px;
    line-height: 1 !important;
    padding: 0 !important;
    margin: 0;
    border-radius: 8px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(255, 255, 255, 0.05);
    color: rgba(247, 248, 245, 0.86);
    transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
  }

  .ant-layout-header .dara-nav-help > .ant-menu-submenu-title .ant-menu-title-content {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    line-height: 1;
  }

  .ant-layout-header .dara-nav-help:hover > .ant-menu-submenu-title,
  .ant-layout-header .dara-nav-help.ant-menu-submenu-open > .ant-menu-submenu-title,
  .ant-layout-header .dara-nav-help:has(:focus-visible) > .ant-menu-submenu-title {
    background: rgba(255, 255, 255, 0.14);
    border-color: rgba(255, 255, 255, 0.24);
    color: #ffffff;
  }

  .dara-nav-help-title {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    line-height: 1;
  }

  .dara-nav-help-title svg {
    display: block;
  }

  .page-title {
    justify-self: start;
    display: inline-flex;
    align-items: center;
    gap: 10px;
    height: 54px;
    min-width: 0;
    color: var(--dara-shell-text);
  }

  .page-title-mark {
    flex: none;
  }

  .page-title-text {
    font-size: 17px;
    font-weight: 700;
    line-height: 1;
    letter-spacing: 0.12em;
    flex: none;
  }

  /* Descriptor set off by a hairline, in the shell's own dim tint. */
  .page-title-sub {
    padding-left: 12px;
    border-left: 1px solid rgba(247, 248, 245, 0.26);
    font-size: 11.5px;
    line-height: 15px;
    letter-spacing: 0.015em;
    color: var(--dara-shell-text-dim);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .page-title:hover {
    color: var(--dara-shell-text);
  }

  .page-title:hover .page-title-sub {
    color: var(--dara-shell-text);
  }

  /* Skip link: above the window until the keyboard reaches it, then a white label in the brand's place. */
  .dara-skip-link {
    position: absolute;
    top: var(--dara-space-2);
    left: 0;
    z-index: 1;
    padding: 0 var(--dara-space-3);
    line-height: 32px;
    background: var(--dara-surface);
    border-radius: var(--dara-radius);
    transform: translateY(-200%);
  }

  .dara-skip-link:focus {
    transform: none;
  }

  .dara-skip-link:focus + .page-title {
    opacity: 0;
  }

  /* The skip link's target takes focus without a ring around the whole page. */
  .ant-layout-content:focus-visible {
    outline: none !important;
  }

  .ant-layout-footer {
    background: var(--dara-ground);
  }

  .ant-layout-content {
    padding: 16px clamp(16px, 2vw, 40px) 24px;
    min-width: 0;
  }

  .ant-divider-horizontal {
    margin: 8px 0;
  }

  .ant-menu-title-content {
    font-weight: 500;
  }

  @media (max-width: ${BREAK_POINT}px) {
    .main-container {
      flex-direction: column !important;
    }

    .ant-layout-content {
      padding: 12px 16px 20px;
    }

    .main-container > .ant-layout-content {
      width: 100% !important;
    }
  }

  @media (max-width: 1280px) {
    .dara-header-inner {
      grid-template-columns: auto 1fr auto;
    }
  }

  @media (max-width: 980px) {
    .page-title-sub {
      display: none;
    }
  }

  @media (max-width: 568px) {
    .page-title {
      margin-right: 4px;
    }

    .ant-layout-header .dara-nav-dock.ant-menu-horizontal > .ant-menu-item {
      padding: 0 10px;
    }

    .ant-layout-header .dara-nav-dock.ant-menu-horizontal > .ant-menu-item a {
      font-size: 13px;
      gap: 5px;
    }
  }
`;

const ContentContainer = styled(LayoutAntd)`
  background: var(--dara-ground);
  flex: 1 0 auto;
  width: 100%;
  max-width: 1920px;
  margin: 0 auto;
`;

let lastZoomPercent = 100;

/** Chrome-style transient zoom indicator for the WebView2 desktop window (no-op in regular browsers). */
function ZoomBadge() {
  const [percent, setPercent] = useState(lastZoomPercent);
  const [visible, setVisible] = useState(false);
  const hideTimer = useRef(null);
  const hovered = useRef(false);

  useEffect(() => {
    const webview = typeof window !== 'undefined' ? window.chrome?.webview : null;
    if (!webview?.addEventListener) return undefined;
    const scheduleHide = () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      if (hovered.current) return;
      hideTimer.current = setTimeout(() => {
        hideTimer.current = null;
        setVisible(false);
      }, 1800);
    };
    const onMessage = event => {
      let msg = event?.data;
      if (typeof msg === 'string') {
        try { msg = JSON.parse(msg); } catch (_) { return; }
      }
      if (msg?.type !== 'zoom') return;
      const factor = Number(msg.factor);
      if (!Number.isFinite(factor) || factor <= 0) return;
      const next = Math.round(factor * 100);
      if (msg.sync) {
        lastZoomPercent = next;
        setPercent(next);
        return;
      }
      if (next === lastZoomPercent) return;
      lastZoomPercent = next;
      setPercent(next);
      setVisible(true);
      scheduleHide();
    };
    webview.addEventListener('message', onMessage);
    webview.postMessage?.({ type: 'zoom-query' });
    return () => {
      webview.removeEventListener('message', onMessage);
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, []);

  const resumeHide = () => {
    hovered.current = false;
    if (!visible) return;
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      hideTimer.current = null;
      setVisible(false);
    }, 1800);
  };

  return (
    <div
      className={`dara-zoom-badge${visible ? ' is-visible' : ''}`}
      role="status"
      aria-live="polite"
      onMouseEnter={() => {
        hovered.current = true;
        if (hideTimer.current) { clearTimeout(hideTimer.current); hideTimer.current = null; }
      }}
      onMouseLeave={resumeHide}
    >
      <span className="dara-zoom-value">{percent}%</span>
      {percent !== 100 ? (
        <button
          type="button"
          className="dara-zoom-reset"
          title="Reset zoom (Ctrl+0)"
          onClick={() => {
            hovered.current = false;
            window.chrome?.webview?.postMessage({ type: 'zoom-reset' });
          }}
        >
          Reset
        </button>
      ) : null}
    </div>
  );
}

function Layout({ children, hasSider, title, current }) {
  useEffect(() => { startPresence(); }, []);
  useEffect(() => {
    nameControls(document.body);
    const modals = watchModalTriggers();
    const observer = new MutationObserver(records => records.forEach(record => {
      record.addedNodes.forEach(node => {
        if (node.nodeType !== 1) return;
        nameControls(node);
        modals.onAdded(node);
      });
      record.removedNodes.forEach(node => {
        if (node.nodeType === 1) modals.onRemoved(node);
      });
    }));
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener('focusin', leaveSentinel);
    document.addEventListener('keydown', openDropdownArrow);
    return () => {
      observer.disconnect();
      modals.cleanup();
      document.removeEventListener('focusin', leaveSentinel);
      document.removeEventListener('keydown', openDropdownArrow);
    };
  }, []);
  return (
      <LayoutContainer className="layout-container">
        <Helmet htmlAttributes={{ lang: 'en' }}>
          <meta charSet="utf-8" />
          <meta httpEquiv="X-UA-Compatible" content="chrome=1" />
          {/* Short: the desktop window title shows the start ("Results | AUTRIX", "Task 41 | AUTRIX"). */}
          <title>{title ? `${title} | AUTRIX` : 'AUTRIX | Automated Rietveld & Identification for XRD'}</title>
          <link rel="icon" href={favicon} />
          <meta name="keywords" content="AUTRIX, XRD, Rietveld refinement, phase identification" />
          <meta name="subject" content="XRD phase identification and Rietveld refinement" />
        </Helmet>

        <Header current={current}></Header>
        <ZoomBadge />
        <ContentContainer className='main-container'>
          <ContentAntd id='main' tabIndex={-1}>
            <ErrorBoundary>{children}</ErrorBoundary>
          </ContentAntd>
        </ContentContainer>
      </LayoutContainer>
  )
}

export { BREAK_POINT };
export default Layout;