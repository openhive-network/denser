import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { act, createElement, StrictMode, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const { useCloseOnBack } = await import('./use-close-on-back.ts');

describe('useCloseOnBack', () => {
  let dom: JSDOM;
  let root: Root;
  let setOpen: (open: boolean) => void;
  let backs: number;

  function Probe({ initiallyOpen }: { initiallyOpen: boolean }) {
    const [open, setOpenState] = useState(initiallyOpen);
    setOpen = setOpenState;
    useCloseOnBack(open, () => {
      backs += 1;
      setOpenState(false);
    });
    return createElement('span', { id: 'state' }, open ? 'open' : 'closed');
  }

  // A history traversal ends in a task of its own, after which popstate has been dispatched.
  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  const shown = () => dom.window.document.getElementById('state')?.textContent;
  const history = () => dom.window.history;
  const mount = async (initiallyOpen = false, strict = false) => {
    root = createRoot(dom.window.document.getElementById('root') as HTMLElement);
    const probe = createElement(Probe, { initiallyOpen });
    await act(async () => root.render(strict ? createElement(StrictMode, null, probe) : probe));
    await settle();
  };
  const openDialog = async () => {
    await act(async () => setOpen(true));
    await settle();
  };
  const closeDialog = async () => {
    await act(async () => setOpen(false));
    await settle();
  };
  const back = async () => {
    history().back();
    await settle();
  };

  before(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  });

  beforeEach(() => {
    dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://blog.example/trending' });
    Object.assign(globalThis, { window: dom.window, document: dom.window.document });
    history().replaceState({ __NA: true }, '');
    history().pushState({ __NA: true, page: 'post' }, '', '/post');
    backs = 0;
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    dom.window.close();
  });

  after(() => {
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'document');
  });

  it('closes the open dialog on Back and keeps the page', async () => {
    await mount();
    const length = history().length;
    await openDialog();
    assert.equal(history().length, length + 1);

    await back();

    assert.equal(shown(), 'closed');
    assert.equal(backs, 1);
    assert.equal(dom.window.location.pathname, '/post');
    assert.deepEqual(history().state, { __NA: true, page: 'post' });
  });

  it('takes its entry off when the dialog closes otherwise, so one Back leaves the page', async () => {
    await mount();
    await openDialog();
    await closeDialog();

    assert.deepEqual(history().state, { __NA: true, page: 'post' });
    await back();
    assert.equal(dom.window.location.pathname, '/trending');
    assert.equal(backs, 0);
  });

  it('adds no history over repeated opening and closing', async () => {
    await mount();
    const length = history().length;
    for (let round = 0; round < 5; round += 1) {
      await openDialog();
      await closeDialog();
    }
    await openDialog();

    assert.equal(history().length, length + 1);
    await back();
    assert.equal(shown(), 'closed');
    await back();
    assert.equal(dom.window.location.pathname, '/trending');
  });

  it('takes its entry off when the open dialog unmounts', async () => {
    await mount();
    await openDialog();
    await act(async () => root.unmount());
    await settle();
    root = createRoot(dom.window.document.getElementById('root') as HTMLElement);

    assert.deepEqual(history().state, { __NA: true, page: 'post' });
  });

  it('leaves an entry another navigation has covered', async () => {
    await mount();
    await openDialog();
    history().pushState({ __NA: true, page: 'other' }, '', '/other');
    await closeDialog();

    assert.equal(dom.window.location.pathname, '/other');
  });

  it('keeps one entry when StrictMode runs the effect of a dialog mounted open twice', async () => {
    const length = history().length;
    await mount(true, true);

    assert.equal(shown(), 'open');
    assert.equal(history().length, length + 1);
    await back();
    assert.equal(shown(), 'closed');
    assert.equal(dom.window.location.pathname, '/post');
  });
});
