import { expect, type Locator } from '@playwright/test';
import type { LoginForm } from './pages/loginForm';

/**
 * Layout checks of the sign-in dialog in either direction (`loginDialogRtl*.spec.ts`): the close
 * button against the shown step's heading, and a button's icon against its text.
 */

// me-2 on "Other sign-in options", me-4 on the methods list
const MIN_ICON_GAP_PX = 8;

/**
 * The width, in px, by which the dialog's close button overlaps the shown step's heading (its title
 * and the info button beside it) on a line they share; 0 when they are clear of each other
 */
function closeButtonOverHeading(dialog: Locator): Promise<number> {
  return dialog.evaluate((content) => {
    const close = content.querySelector('[data-testid="close-dialog"]')?.getBoundingClientRect();
    const titleId = content.getAttribute('aria-labelledby');
    const title = titleId ? document.getElementById(titleId) : null;
    if (!close || !title) throw new Error('the dialog shows no close button or no step heading');
    const parts = title.parentElement?.tagName === 'H3' ? [title] : Array.from(title.parentElement?.children ?? []);
    const overlaps = parts
      .flatMap((part) => Array.from(part.getClientRects()))
      .filter((rect) => rect.top < close.bottom && rect.bottom > close.top)
      .map((rect) => Math.min(rect.right, close.right) - Math.max(rect.left, close.left));
    return Math.max(0, ...overlaps);
  });
}

/**
 * The button's direction and the gap, in px, between its icon and its text on the side the text
 * starts from (negative when the icon sits on the other side or covers the text)
 */
function iconGap(button: Locator): Promise<{ direction: string; gap: number }> {
  return button.evaluate((element) => {
    const icon = element.querySelector('svg')?.getBoundingClientRect();
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const textRects: DOMRect[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      textRects.push(range.getBoundingClientRect());
    }
    if (!icon || textRects.length === 0) throw new Error('the button has no icon or no text');
    const { direction } = getComputedStyle(element);
    const gap =
      direction === 'rtl'
        ? icon.left - Math.max(...textRects.map((rect) => rect.right))
        : Math.min(...textRects.map((rect) => rect.left)) - icon.right;
    return { direction, gap };
  });
}

/** Expects the close button clear of the heading of the step the dialog shows, named `view` */
export async function expectHeadingClear(loginForm: LoginForm, view: string): Promise<void> {
  await expect(loginForm.loginDialog).toHaveAttribute('aria-labelledby', /.+/);
  expect(await closeButtonOverHeading(loginForm.loginDialog), `close button over the ${view} heading`).toBe(0);
}

/** Expects `button`, laid out in `direction`, to keep its icon MIN_ICON_GAP_PX from where its text starts */
export async function expectIconGap(button: Locator, direction: 'rtl' | 'ltr', name: string): Promise<void> {
  const measured = await iconGap(button);
  expect(measured.direction, name).toBe(direction);
  expect(measured.gap, `${name}: icon gap on the text-start side`).toBeGreaterThanOrEqual(MIN_ICON_GAP_PX);
}
