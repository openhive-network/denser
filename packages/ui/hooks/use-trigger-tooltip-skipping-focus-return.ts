import { useCallback, useRef, useState } from 'react';

/**
 * The open state of a tooltip whose trigger is also a menu's trigger, given whether the menu is open.
 * Pass `isTooltipOpen` and `onTooltipOpenChange` to the Tooltip and `onMenuCloseAutoFocus` to the
 * menu content's `onCloseAutoFocus`. The tooltip is closed while the menu is open and stays closed
 * when it closes: neither the hover from before the menu opened, nor the focus the closing menu
 * returns to the trigger, opens it. Hover and the user's own focus (Tab back to the trigger) after
 * the menu closed still do.
 */
export function useTriggerTooltipSkippingFocusReturn(isMenuOpen: boolean) {
  const [isTooltipOpen, setIsTooltipOpen] = useState(false);
  const [wasMenuOpen, setWasMenuOpen] = useState(isMenuOpen);
  const isReturningFocusRef = useRef(false);

  // Held closed by the menu, the controlled Tooltip reports no close (the pointer leaving the
  // trigger, a click on it), so the state it had when the menu opened is dropped here
  if (isMenuOpen !== wasMenuOpen) {
    setWasMenuOpen(isMenuOpen);
    if (isMenuOpen) setIsTooltipOpen(false);
  }

  const onMenuCloseAutoFocus = useCallback(() => {
    isReturningFocusRef.current = true;
    // Radix focuses the trigger synchronously, after this handler, in the same event dispatch
    queueMicrotask(() => {
      isReturningFocusRef.current = false;
    });
  }, []);

  const onTooltipOpenChange = useCallback(
    (open: boolean) => {
      if (open && (isMenuOpen || isReturningFocusRef.current)) return;
      setIsTooltipOpen(open);
    },
    [isMenuOpen]
  );

  return { isTooltipOpen: isTooltipOpen && !isMenuOpen, onTooltipOpenChange, onMenuCloseAutoFocus };
}
