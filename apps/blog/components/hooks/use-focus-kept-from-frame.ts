import { useEffect, type RefObject } from 'react';

/**
 * While `active`, gives the focus back to the element of this page that had it whenever the page in
 * the frame takes it. A chat client focuses its message box once it has loaded, and Safari lets it
 * even when the frame is `inert` and not rendered: what the user types here would go there.
 */
export function useFocusKeptFromFrame(frameRef: RefObject<HTMLIFrameElement | null>, active: boolean): void {
  useEffect(() => {
    if (!active) return;
    let focused: HTMLElement | null = null;
    const check = () => {
      const { activeElement } = document;
      if (activeElement && activeElement === frameRef.current) {
        frameRef.current.blur();
        // Safari leaves the keyboard to the frame's page after `blur()` alone
        window.focus();
        focused?.focus({ preventScroll: true });
      } else {
        focused = activeElement instanceof HTMLElement ? activeElement : null;
      }
    };
    // The browser sends these events before it has moved the focus
    const checkSoon = () => setTimeout(check);

    check();
    document.addEventListener('focusin', checkSoon);
    document.addEventListener('focusout', checkSoon);
    window.addEventListener('blur', checkSoon);
    return () => {
      document.removeEventListener('focusin', checkSoon);
      document.removeEventListener('focusout', checkSoon);
      window.removeEventListener('blur', checkSoon);
    };
  }, [frameRef, active]);
}
