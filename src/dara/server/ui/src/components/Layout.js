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
      <div style={{ position: 'relative', display: 'flex', justifyContent: 'space-between' }}>
        <a className='dara-skip-link' href='#main' onClick={skipToContent}>Skip to content</a>
        <GuardedLink className='page-title' to='/' aria-label='DARA, new analysis'>
          {/* Mark: a reference stick pattern on its baseline, the line list every phase card carries. */}
          <svg className='page-title-mark' viewBox='0 0 24 24' width='22' height='22' aria-hidden='true'>
            <path d='M5 19V12M9 19V5M13 19V14M17 19V8M21 19V15' fill='none' stroke='var(--dara-shell-mark)' strokeWidth='2' strokeLinecap='square' />
            <path d='M2 21H23' fill='none' stroke='currentColor' strokeWidth='1.5' strokeLinecap='square' />
          </svg>
          <span className='page-title-text'>DARA</span>
          <span className='page-title-sub'>XRD phase analysis</span>
        </GuardedLink>
        <nav aria-label='Main'><HeaderMenu current={current}></HeaderMenu></nav>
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
    padding: 0 clamp(16px, 2vw, 48px);
    height: 48px;
    line-height: 48px;
    background: var(--dara-shell);
  }

  .ant-layout-header .ant-menu-horizontal {
    line-height: 48px;
    background: transparent;
    color: var(--dara-shell-text-dim);
  }

  .ant-layout-header .ant-menu-horizontal > .ant-menu-item a,
  .ant-layout-header .ant-menu-horizontal > .ant-menu-submenu .ant-menu-submenu-title {
    color: var(--dara-shell-text-dim);
  }

  /* Hovered, focused, open and selected items: shell text and the ochre mark, never antd's blue. */
  .ant-layout-header .ant-menu-horizontal > .ant-menu-item:hover a,
  .ant-layout-header .ant-menu-horizontal > .ant-menu-item:has(:focus-visible) a,
  .ant-layout-header .ant-menu-horizontal > .ant-menu-item-selected a,
  .ant-layout-header .ant-menu-horizontal > .ant-menu-submenu:hover .ant-menu-submenu-title,
  .ant-layout-header .ant-menu-horizontal > .ant-menu-submenu:has(:focus-visible) .ant-menu-submenu-title,
  .ant-layout-header .ant-menu-horizontal > .ant-menu-submenu-open .ant-menu-submenu-title,
  .ant-layout-header .ant-menu-horizontal > .ant-menu-submenu-selected .ant-menu-submenu-title {
    color: var(--dara-shell-text);
  }

  .ant-layout-header .ant-menu-horizontal > .ant-menu-item.dara-nav-update:focus-visible .dara-update-tag {
    color: var(--dara-shell-text);
    border-color: var(--dara-shell-text);
  }

  .ant-layout-header .ant-menu-horizontal > .ant-menu-item::after,
  .ant-layout-header .ant-menu-horizontal > .ant-menu-submenu::after {
    border-bottom-width: 3px;
  }

  /* rc-menu keeps an item "active" after the focus has left it: that alone draws no mark. */
  .ant-layout-header .ant-menu-horizontal > .ant-menu-item-active::after,
  .ant-layout-header .ant-menu-horizontal > .ant-menu-submenu-active::after {
    border-bottom-color: transparent;
  }

  .ant-layout-header .ant-menu-horizontal > .ant-menu-item-selected::after,
  .ant-layout-header .ant-menu-horizontal > .ant-menu-item:hover::after,
  .ant-layout-header .ant-menu-horizontal > .ant-menu-item:has(:focus-visible)::after,
  .ant-layout-header .ant-menu-horizontal > .ant-menu-submenu:hover::after,
  .ant-layout-header .ant-menu-horizontal > .ant-menu-submenu:has(:focus-visible)::after,
  .ant-layout-header .ant-menu-horizontal > .ant-menu-submenu-open::after,
  .ant-layout-header .ant-menu-horizontal > .ant-menu-submenu-selected::after {
    border-bottom-color: var(--dara-shell-mark);
  }

  .ant-layout-header .ant-menu-horizontal > .ant-menu-item.dara-nav-update::after,
  .ant-layout-header .ant-menu-horizontal > .ant-menu-item.dara-nav-update:hover::after,
  .ant-layout-header .ant-menu-horizontal > .ant-menu-item.dara-nav-update.ant-menu-item-selected::after {
    border-bottom-color: transparent;
  }

  .dara-nav-help-title {
    display: inline-flex;
    align-items: center;
  }

  .page-title {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    height: 48px;
    color: var(--dara-shell-text);
  }

  .page-title-mark {
    flex: none;
  }

  .page-title-text {
    font-size: 17px;
    font-weight: 700;
    line-height: 1;
    letter-spacing: 0.14em;
  }

  /* Descriptor set off by a hairline, in the shell's own dim tint. */
  .page-title-sub {
    padding-left: 12px;
    border-left: 1px solid rgba(247, 248, 245, 0.28);
    font-size: var(--dara-font-12);
    line-height: 16px;
    letter-spacing: 0.02em;
    color: var(--dara-shell-text-dim);
    white-space: nowrap;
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

  @media (max-width: 568px) {
    .page-title-sub {
      display: none;
    }

    .page-title {
      margin-right: 8px;
    }

    .ant-layout-header .ant-menu-horizontal > .ant-menu-item,
    .ant-layout-header .ant-menu-horizontal > .ant-menu-submenu {
      padding: 0 8px;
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
          {/* Short: the desktop window title shows the start ("Results | DARA", "Task 41 | DARA"). */}
          <title>{title ? `${title} | DARA` : 'DARA | XRD phase analysis'}</title>
          <link rel="icon" href={favicon} />
          <meta name="keywords" content="DARA, XRD, Rietveld refinement, phase identification" />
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