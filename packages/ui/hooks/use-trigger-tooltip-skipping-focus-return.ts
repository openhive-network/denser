import { useCallback, useRef, useState } from 'react';

/**
 * The open state of a tooltip whose trigger is also a menu's trigger. Pass `onTooltipOpenChange` to
 * the Tooltip and `onMenuCloseAutoFocus` to the menu content's `onCloseAutoFocus`: the focus the
 * closing menu returns to the trigger does not open the tooltip, while hover and the user's own
 * focus (Tab back to the trigger) still do.
 */
export function useTriggerTooltipSkippingFocusReturn() {
  const [isTooltipOpen, setIsTooltipOpen] = useState(false);
  const isReturningFocusRef = useRef(false);

  const onMenuCloseAutoFocus = useCallback(() => {
    isReturningFocusRef.current = true;
    // Radix focuses the trigger synchronously, after this handler, in the same event dispatch
    queueMicrotask(() => {
      isReturningFocusRef.current = false;
    });
  }, []);

  const onTooltipOpenChange = useCallback((open: boolean) => {
    if (open && isReturningFocusRef.current) return;
    setIsTooltipOpen(open);
  }, []);

  return { isTooltipOpen, onTooltipOpenChange, onMenuCloseAutoFocus };
}
