import React from 'react';

/**
 * Focuses `ref` (a dialog's first field) when `open` turns true. Left alone, antd's Modal focuses its
 * hidden focus-trap sentinel: Chrome logs "Blocked aria-hidden…" and a screen reader starts on nothing.
 * One frame later than the dialog's own effect, which has recorded the element to refocus on close.
 */
export default function useOpenFocus(open, ref) {
  React.useEffect(() => {
    if (!open) return undefined;
    const frame = requestAnimationFrame(() => ref.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, ref]);
}
