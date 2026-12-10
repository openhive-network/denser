/** Watches the history traversals of a deployment under `basePath`; see `watchProfilePopState`. */
export interface IProfilePopStateWatch {
  /** Takes up the pathname a client-side navigation has put in place since the last traversal. */
  syncPath: () => void;
  dispose: () => void;
}

/**
 * Calls `reload` after a Back or Forward that moves from or to a profile route (`/@…` below
 * `basePath`), so the route's own handler serves it. A traversal that keeps the pathname (an open
 * dialog's own history entry going away, a hash) calls nothing.
 */
export function watchProfilePopState(
  win: Pick<Window, 'location' | 'addEventListener' | 'removeEventListener'>,
  basePath: string,
  reload: () => void
): IProfilePopStateWatch {
  const isProfile = (pathname: string) => pathname.replace(basePath, '').startsWith('/@');
  let lastPathname = win.location.pathname;
  const onPopState = () => {
    const previous = lastPathname;
    lastPathname = win.location.pathname;
    if (lastPathname === previous) return;
    // Lets the browser complete the traversal first
    if (isProfile(previous) || isProfile(lastPathname)) setTimeout(reload, 0);
  };
  win.addEventListener('popstate', onPopState);
  return {
    syncPath: () => {
      lastPathname = win.location.pathname;
    },
    dispose: () => win.removeEventListener('popstate', onPopState)
  };
}
