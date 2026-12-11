import { afterEach, before, beforeEach, after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const { watchProfilePopState } = await import('./profile-pop-state.ts');
const { useCloseOnBack } = await import('../../../components/hooks/use-close-on-back.ts');

describe('watchProfilePopState', () => {
  let dom: JSDOM;
  let root: Root | null;
  let reloads: number;
  let watch: ReturnType<typeof watchProfilePopState>;
  let setOpen: (open: boolean) => void;

  function Dialog() {
    const [open, setOpenState] = useState(false);
    setOpen = setOpenState;
    useCloseOnBack(open, () => setOpenState(false));
    return createElement('span', { id: 'dialog' }, open ? 'open' : 'closed');
  }

  // jsdom runs a history traversal as two chained timer tasks; one long timer can fire between
  // them when the event loop stalls, so wait over several timer turns.
  const SETTLE_TURNS = 4;
  const settle = () =>
    act(async () => {
      for (let turn = 0; turn < SETTLE_TURNS; turn += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
    });
  const history = () => dom.window.history;
  const pathname = () => dom.window.location.pathname;
  // A client-side navigation: Next.js pushes the entry, then the pathname reaches the watch.
  const navigate = (path: string) => {
    history().pushState({ __NA: true }, '', path);
    watch.syncPath();
  };
  const back = async () => {
    history().back();
    await settle();
  };
  const forward = async () => {
    history().forward();
    await settle();
  };
  const mountDialog = async () => {
    root = createRoot(dom.window.document.getElementById('root') as HTMLElement);
    await act(async () => root?.render(createElement(Dialog)));
    await settle();
  };
  const dialogShown = () => dom.window.document.getElementById('dialog')?.textContent;

  before(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  });

  beforeEach(() => {
    dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://site.example/blog/trending' });
    Object.assign(globalThis, { window: dom.window, document: dom.window.document });
    reloads = 0;
    root = null;
    watch = watchProfilePopState(dom.window, '/blog', () => {
      reloads += 1;
    });
  });

  afterEach(async () => {
    if (root) await act(async () => root?.unmount());
    watch.dispose();
    dom.window.close();
  });

  after(() => {
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'document');
  });

  it('does not reload when a popstate keeps the profile URL', async () => {
    navigate('/blog/@alice');
    history().pushState({ __NA: true, __dialogEntry: 'x' }, '');

    await back();

    assert.equal(pathname(), '/blog/@alice');
    assert.equal(reloads, 0);
  });

  it('does not reload when the sign-in dialog on a profile closes, by X or by Back', async () => {
    navigate('/blog/hive-1/@bob/post');
    navigate('/blog/@alice');
    await mountDialog();

    await act(async () => setOpen(true));
    await settle();
    await act(async () => setOpen(false));
    await settle();
    assert.equal(reloads, 0);

    await act(async () => setOpen(true));
    await settle();
    await back();
    assert.equal(dialogShown(), 'closed');
    assert.equal(pathname(), '/blog/@alice');
    assert.equal(reloads, 0);

    await back();
    assert.equal(pathname(), '/blog/hive-1/@bob/post');
    assert.equal(reloads, 1);
  });

  it('reloads on Back and Forward between a profile and a post', async () => {
    navigate('/blog/@alice');
    navigate('/blog/hive-1/@alice/post');

    await back();
    assert.equal(pathname(), '/blog/@alice');
    assert.equal(reloads, 1);

    await forward();
    assert.equal(pathname(), '/blog/hive-1/@alice/post');
    assert.equal(reloads, 2);
  });

  it('reloads between two profile routes and not between two other routes', async () => {
    navigate('/blog/@alice');
    navigate('/blog/@alice/comments');
    await back();
    assert.equal(reloads, 1);

    navigate('/blog/hot');
    navigate('/blog/created');
    await back();
    assert.equal(pathname(), '/blog/hot');
    assert.equal(reloads, 1);
  });

  it('stops reloading once disposed', async () => {
    navigate('/blog/@alice');
    navigate('/blog/hot');
    watch.dispose();

    await back();
    assert.equal(reloads, 0);
  });
});
