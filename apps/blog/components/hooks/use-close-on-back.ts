'use client';

import { useEffect, useRef } from 'react';

/** The key of the history state that marks an entry as an open dialog's own. */
const DIALOG_ENTRY_KEY = '__dialogEntry';

function historyEntryId(): unknown {
  const state: unknown = window.history.state;
  return typeof state === 'object' && state !== null ? Reflect.get(state, DIALOG_ENTRY_KEY) : undefined;
}

/**
 * While `open`, keeps a history entry of the same URL on top, so the browser's Back (the Android
 * system Back gesture included) leaves that entry and calls `onBack` instead of leaving the page.
 * Once `open` turns false some other way, or the component unmounts, the entry is taken back off,
 * so a later Back goes to the previous page and repeated opening adds no history. An entry another
 * navigation has covered meanwhile is left where it is.
 */
export function useCloseOnBack(open: boolean, onBack: () => void): void {
  const entryIdRef = useRef(`${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);
  const onBackRef = useRef(onBack);
  const activeRef = useRef(false);

  useEffect(() => {
    onBackRef.current = onBack;
  });

  useEffect(() => {
    if (!open) return;
    const entryId = entryIdRef.current;
    const isOwnEntry = () => historyEntryId() === entryId;
    activeRef.current = true;
    if (!isOwnEntry()) {
      // Spread: Next.js keeps its router tree in the history state and restores it on popstate.
      window.history.pushState({ ...window.history.state, [DIALOG_ENTRY_KEY]: entryId }, '');
    }
    const onPopState = () => {
      if (!isOwnEntry()) onBackRef.current();
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      activeRef.current = false;
      window.removeEventListener('popstate', onPopState);
      // StrictMode runs the effect again at once: the entry stays for it.
      queueMicrotask(() => {
        if (!activeRef.current && isOwnEntry()) window.history.back();
      });
    };
  }, [open]);
}
