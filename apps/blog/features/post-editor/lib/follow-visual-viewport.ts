/** The visual viewport's size and offset, and the layout viewport's size, as the editor lays out by them. */
export interface ViewportGeometry {
  width: number;
  height: number;
  offsetTop: number;
  layoutWidth: number;
  layoutHeight: number;
}

interface VisualViewportSource extends EventTarget {
  readonly width: number;
  readonly height: number;
  readonly offsetTop: number;
}

/** The part of `window` followed here; a `Window` is one. */
export interface ViewportWindow extends EventTarget {
  readonly visualViewport: VisualViewportSource | null;
  readonly innerWidth: number;
  readonly innerHeight: number;
  requestAnimationFrame(callback: FrameRequestCallback): number;
  cancelAnimationFrame(handle: number): void;
}

interface FollowCallbacks {
  /** With the first geometry, and with each one that differs from the last */
  onChange?: (geometry: ViewportGeometry) => void;
  /** Once a changed geometry has held for SETTLE_FRAMES frames, with the settled geometry it changed from */
  onSettle?: (from: ViewportGeometry, to: ViewportGeometry) => void;
}

/** Frames a geometry must hold unchanged to count as settled */
const SETTLE_FRAMES = 10;
/** Frames followed after an event at most (about 3 s), for a geometry that never holds still */
const MAX_FOLLOW_FRAMES = 180;
const VIEWPORT_EVENTS = ['resize', 'scroll'] as const;
const WINDOW_EVENTS = ['resize', 'orientationchange'] as const;

const readGeometry = (win: ViewportWindow, viewport: VisualViewportSource): ViewportGeometry => ({
  width: viewport.width,
  height: viewport.height,
  offsetTop: viewport.offsetTop,
  layoutWidth: win.innerWidth,
  layoutHeight: win.innerHeight
});

const sameGeometry = (a: ViewportGeometry, b: ViewportGeometry) =>
  a.width === b.width &&
  a.height === b.height &&
  a.offsetTop === b.offsetTop &&
  a.layoutWidth === b.layoutWidth &&
  a.layoutHeight === b.layoutHeight;

/**
 * Follows the visual viewport, which the on-screen keyboard shrinks and pans, and the layout
 * viewport. A rotation changes both in separate events, in an order that differs between browsers,
 * and Chrome on Android goes on changing them after its last event while the keyboard settles; so
 * after each event the geometry is read again on every animation frame until it holds still.
 * Returns the function that stops following; nothing is followed without a visual viewport.
 */
export function followVisualViewport(win: ViewportWindow, { onChange, onSettle }: FollowCallbacks): () => void {
  const viewport = win.visualViewport;
  if (!viewport) return () => {};

  let seen = readGeometry(win, viewport);
  let settled = seen;
  let frame = 0;
  let stableFrames = 0;
  let followedFrames = 0;

  const read = () => {
    const geometry = readGeometry(win, viewport);
    if (sameGeometry(geometry, seen)) return false;
    seen = geometry;
    onChange?.(geometry);
    return true;
  };

  const tick = () => {
    frame = 0;
    stableFrames = read() ? 0 : stableFrames + 1;
    followedFrames++;
    if (stableFrames < SETTLE_FRAMES && followedFrames < MAX_FOLLOW_FRAMES) {
      frame = win.requestAnimationFrame(tick);
      return;
    }
    if (sameGeometry(settled, seen)) return;
    const from = settled;
    settled = seen;
    onSettle?.(from, seen);
  };

  const follow = () => {
    read();
    stableFrames = 0;
    followedFrames = 0;
    if (!frame) frame = win.requestAnimationFrame(tick);
  };

  onChange?.(seen);
  VIEWPORT_EVENTS.forEach((type) => viewport.addEventListener(type, follow));
  WINDOW_EVENTS.forEach((type) => win.addEventListener(type, follow));
  return () => {
    VIEWPORT_EVENTS.forEach((type) => viewport.removeEventListener(type, follow));
    WINDOW_EVENTS.forEach((type) => win.removeEventListener(type, follow));
    if (frame) win.cancelAnimationFrame(frame);
  };
}
