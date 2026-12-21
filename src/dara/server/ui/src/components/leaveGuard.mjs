// In-app navigation (header links are client-side route changes) does not fire `beforeunload`:
// a page with unsaved work registers a warning here and the header asks before leaving.

let guard = null;
let guardPath = null; // the page that registered it: Back within it (the search-match view, the fit workspace) is its own

// A page is its path and the item it shows (`/task/?id=7`): Back from one task to another leaves the page.
const pageOf = location => `${location.pathname}?${new URLSearchParams(location.search || '').get('id') ?? ''}`;

/** Registers `warning()` (text, or null when nothing would be lost); returns the unregister function. */
export function setLeaveGuard(warning) {
  guard = warning;
  guardPath = typeof window === 'undefined' ? null : pageOf(window.location);
  return () => { if (guard === warning) guard = null; };
}

/** The current warning text, or null. */
export const leaveWarning = () => (guard ? guard() || null : null);

/**
 * The browser's Back or Forward to another page of the app is a route change too. Installed before
 * the router listens (gatsby-browser.js), this listener stamps a monotonic `daraIndex` on every
 * history state so it knows the direction and size of a popstate step: while a page holds unsaved
 * work it steps back (`go(-step)`, hidden from the router so the page is not remounted) and calls
 * `ask(text, leave)`; `leave()` replays `go(step)` and lets that popstate reach the router.
 */
export function guardHistory(ask) {
  const { history } = window;
  const withIndex = (state, i) => (state && typeof state === 'object' && !Array.isArray(state) ? { ...state, daraIndex: i } : { daraIndex: i });
  let index = typeof history.state?.daraIndex === 'number' ? history.state.daraIndex : Math.max(0, (history.length || 1) - 1);
  if (typeof history.replaceState === 'function') {
    const origReplace = history.replaceState.bind(history);
    if (typeof history.state?.daraIndex !== 'number') origReplace(withIndex(history.state, index), '');
    history.replaceState = (state, ...rest) => origReplace(withIndex(state, index), ...rest);
  }
  if (typeof history.pushState === 'function') {
    const origPush = history.pushState.bind(history);
    history.pushState = (state, ...rest) => {
      index += 1;
      return origPush(withIndex(state, index), ...rest);
    };
  }
  let restoring = false;
  let passing = false;
  window.addEventListener('popstate', event => {
    const next = event?.state?.daraIndex ?? history.state?.daraIndex;
    const prev = index;
    if (typeof next === 'number') index = next;
    if (restoring) { restoring = false; event.stopImmediatePropagation(); return; }
    if (passing) { passing = false; return; }
    const warning = leaveWarning();
    if (!warning || pageOf(window.location) === guardPath) return;
    event.stopImmediatePropagation();
    // Fall back to Back (-1 -> restore with go(1)) for an unindexed history entry.
    const step = typeof next === 'number' && next !== prev ? next - prev : -1;
    restoring = true;
    history.go(-step);
    ask(warning, () => {
      passing = true;
      history.go(step);
    });
  });
}
