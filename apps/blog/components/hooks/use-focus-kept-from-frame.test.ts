import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { act, createElement, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const { useFocusKeptFromFrame } = await import('./use-focus-kept-from-frame.ts');

describe('useFocusKeptFromFrame', () => {
  let dom: JSDOM;
  let root: Root;

  function Probe({ active }: { active: boolean }) {
    const frameRef = useRef<HTMLIFrameElement>(null);
    useFocusKeptFromFrame(frameRef, active);
    return createElement(
      'div',
      null,
      createElement('input', { id: 'field' }),
      createElement('iframe', { id: 'frame', ref: frameRef, tabIndex: -1 })
    );
  }

  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  const render = async (active: boolean) => {
    await act(async () => root.render(createElement(Probe, { active })));
    await settle();
  };
  const focus = async (id: string) => {
    dom.window.document.getElementById(id)?.focus();
    await settle();
  };
  const focusedId = () => dom.window.document.activeElement?.id;

  before(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  });

  beforeEach(() => {
    dom = new JSDOM('<!doctype html><body id="body"><div id="root"></div></body>', { url: 'https://blog.example/' });
    // Not implemented in jsdom
    dom.window.focus = () => {};
    Object.assign(globalThis, {
      window: dom.window,
      document: dom.window.document,
      HTMLElement: dom.window.HTMLElement
    });
    root = createRoot(dom.window.document.getElementById('root') as HTMLElement);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    dom.window.close();
  });

  after(() => {
    for (const name of ['window', 'document', 'HTMLElement']) Reflect.deleteProperty(globalThis, name);
  });

  it('gives the focus back to the field the user types in, each time the frame takes it', async () => {
    await render(true);
    await focus('field');
    await focus('frame');
    assert.equal(focusedId(), 'field');
    await focus('frame');
    assert.equal(focusedId(), 'field');
  });

  it('takes the focus from the frame when nothing on the page had it', async () => {
    await render(true);
    await focus('frame');
    assert.equal(focusedId(), 'body');
  });

  it('takes it from a frame that has it when the chat closes', async () => {
    await render(false);
    await focus('frame');
    await render(true);
    assert.equal(focusedId(), 'body');
  });

  it('leaves the focus to the frame of an open chat', async () => {
    await render(true);
    await render(false);
    await focus('field');
    await focus('frame');
    assert.equal(focusedId(), 'frame');
  });
});
