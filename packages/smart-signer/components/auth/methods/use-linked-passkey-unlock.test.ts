import { after, afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';
import { act, createElement } from 'react';
import type { Root } from 'react-dom/client';

const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;

// Under node's type stripping the `@smart-signer/` alias does not resolve, nor does an enum strip
const MODULES: Record<string, string> = {
  '@smart-signer/lib/passkey-unlock/passkey-unlock': stub(
    'export class PasskeyReplacedError extends Error {}' +
      'export const unlockWithPasskeyGivingPassword = (...args) => globalThis.unlockWithPasskeyGivingPassword(...args);'
  ),
  '@smart-signer/lib/passkey-unlock/passkey-unlock-error': new URL(
    '../../../lib/passkey-unlock/passkey-unlock-error.ts',
    import.meta.url
  ).href,
  '@smart-signer/types/common': stub("export const KeyType = { posting: 'posting', active: 'active' };"),
  '@ui/lib/logging': stub('export const getLogger = () => ({ info() {}, error() {} });')
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const module = MODULES[specifier];
    if (module !== undefined) return { url: module, shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

// React DOM reads whether it runs in a browser when loaded: its focus events need the page first
const dom = new JSDOM('<!doctype html><div id="root"></div><button id="outside"></button>', {
  pretendToBeVisual: true
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  Node: dom.window.Node,
  Element: dom.window.Element,
  IS_REACT_ACT_ENVIRONMENT: true
});
const { createRoot } = await import('react-dom/client');
const { useLinkedPasskeyUnlock, ACCOUNT_FIELD_ATTRIBUTE, ACCOUNT_FIELD_NOTE_ATTRIBUTE, SIGN_IN_FIELDS_ATTRIBUTE } =
  await import('./use-linked-passkey-unlock.ts');

const ACCOUNT_SETTLE_MS = 1500;
const KEYSTROKE_MS = 250;

type Hook = ReturnType<typeof useLinkedPasskeyUnlock>;

describe('useLinkedPasskeyUnlock', () => {
  let root: Root;
  let hook: Hook;
  let asked: string[];
  let requests: { username: string; signal: AbortSignal }[];

  function Probe({ twoForms = false }: { twoForms?: boolean }) {
    hook = useLinkedPasskeyUnlock();
    // As a Radix dialog's content, focusable for a tap on its background
    return createElement(
      'div',
      { id: 'dialog', tabIndex: -1 },
      createElement('button', { id: 'close', type: 'button' }),
      createElement(
        'div',
        twoForms ? { [SIGN_IN_FIELDS_ATTRIBUTE]: '' } : null,
        createElement(
          'form',
          null,
          createElement(
            'div',
            { [ACCOUNT_FIELD_ATTRIBUTE]: '' },
            createElement('input', {
              id: 'account',
              onBlur: hook.onAccountFieldBlur,
              onKeyDown: hook.onAccountFieldKeyDown
            }),
            // The button choosing a stored account
            createElement('button', { id: 'chevron', type: 'button', onBlur: hook.onAccountFieldBlur })
          ),
          createElement(
            'p',
            { [ACCOUNT_FIELD_NOTE_ATTRIBUTE]: '', onFocus: hook.onAccountNoteFocus },
            createElement('button', { id: 'note', type: 'button' })
          ),
          createElement('input', { id: 'password', type: 'password' })
        ),
        createElement('form', null, createElement('input', { id: 'next-form-password', type: 'password' }))
      )
    );
  }

  const element = (id: string) => dom.window.document.getElementById(id) as HTMLInputElement;
  const advance = (ms: number) => act(() => mock.timers.tick(ms));
  // What the form does on each change of the account field: the ask waits for the field to settle
  const typeAccount = (username: string) => act(() => hook.askOnceSettled(() => asked.push(username)));
  const typeLetterByLetter = (username: string) => {
    for (let length = 1; length <= username.length; length += 1) {
      typeAccount(username.slice(0, length));
      advance(KEYSTROKE_MS);
    }
  };
  const pressKey = (key: string) =>
    act(() => {
      element('account').dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true }));
    });

  // As a browser does where focus moves to no element: jsdom's `blur()` gives the document instead
  const blurToNothing = () =>
    act(() => {
      element('account').dispatchEvent(new dom.window.FocusEvent('focusout', { relatedTarget: null, bubbles: true }));
    });

  // Switching window or app: the page keeps its tab shown but loses focus
  let pageFocused = true;
  const leavePage = () => {
    pageFocused = false;
  };
  const returnToPage = () => {
    pageFocused = true;
    act(() => {
      dom.window.dispatchEvent(new dom.window.FocusEvent('focus'));
    });
  };
  // Switching tab: the page is hidden as well
  const hideTab = () => {
    pageFocused = false;
    Object.defineProperty(dom.window.document, 'visibilityState', { value: 'hidden', configurable: true });
    act(() => {
      dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
    });
  };
  const showTab = () => {
    pageFocused = true;
    Reflect.deleteProperty(dom.window.document, 'visibilityState');
    act(() => {
      dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
    });
  };

  beforeEach(() => {
    asked = [];
    pageFocused = true;
    mock.method(dom.window.document, 'hasFocus', () => pageFocused);
    requests = [];
    Object.assign(globalThis, {
      unlockWithPasskeyGivingPassword: (
        _client: unknown,
        username: string,
        _keyType: string,
        _userVerification: string,
        { signal }: { signal: AbortSignal }
      ) => {
        requests.push({ username, signal });
        return new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(new Error('aborted')))
        );
      }
    });
    mock.timers.enable({ apis: ['setTimeout'] });
    root = createRoot(dom.window.document.getElementById('root') as HTMLElement);
    act(() => root.render(createElement(Probe)));
    element('account').focus();
  });

  afterEach(() => {
    act(() => root.unmount());
    mock.timers.reset();
    mock.restoreAll();
  });

  after(() => {
    dom.window.close();
  });

  it('asks nothing for a prefix the user pauses on for a second, and once for the name typed after', () => {
    typeLetterByLetter('guest4test');
    advance(1000);
    typeAccount('guest4test1');
    advance(ACCOUNT_SETTLE_MS - 1);
    assert.deepEqual(asked, []);
    advance(1);
    assert.deepEqual(asked, ['guest4test1']);
  });

  it('asks at once when Tab moves focus on to the password field, and not again once the field settles', () => {
    typeLetterByLetter('guest4test');
    act(() => element('password').focus());
    assert.deepEqual(asked, ['guest4test']);
    advance(ACCOUNT_SETTLE_MS);
    assert.deepEqual(asked, ['guest4test']);
  });

  it('asks at once when focus moves on to a field in another form of the same sign-in', () => {
    act(() => root.render(createElement(Probe, { twoForms: true })));
    typeLetterByLetter('guest4test');
    act(() => element('next-form-password').focus());
    assert.deepEqual(asked, ['guest4test']);
    advance(ACCOUNT_SETTLE_MS);
    assert.deepEqual(asked, ['guest4test']);
  });

  it('waits for the field to settle when focus moves to a form of another kind', () => {
    typeLetterByLetter('guest4test');
    act(() => element('next-form-password').focus());
    assert.deepEqual(asked, []);
  });

  it('asks at once on Enter in the account field', () => {
    typeLetterByLetter('guest4test');
    pressKey('Enter');
    assert.deepEqual(asked, ['guest4test']);
    advance(ACCOUNT_SETTLE_MS);
    assert.deepEqual(asked, ['guest4test']);
  });

  it('asks nothing at once on another key', () => {
    typeLetterByLetter('guest4test');
    pressKey('Tab');
    assert.deepEqual(asked, []);
  });

  it('waits for the field to settle when focus leaves the form', () => {
    typeLetterByLetter('guest4test');
    act(() => element('outside').focus());
    assert.deepEqual(asked, []);
    advance(ACCOUNT_SETTLE_MS);
    assert.deepEqual(asked, ['guest4test']);
  });

  it('asks at once when a tap on the form background moves focus to no element', () => {
    typeLetterByLetter('guest4test');
    blurToNothing();
    assert.deepEqual(asked, ['guest4test']);
    advance(ACCOUNT_SETTLE_MS);
    assert.deepEqual(asked, ['guest4test']);
  });

  it('asks at once when a tap on the form background moves focus to the dialog holding the form', () => {
    typeLetterByLetter('guest4test');
    act(() => element('dialog').focus());
    assert.deepEqual(asked, ['guest4test']);
  });

  it('waits for the field to settle when focus moves to the dialog close button', () => {
    typeLetterByLetter('guest4test');
    act(() => element('close').focus());
    assert.deepEqual(asked, []);
    advance(ACCOUNT_SETTLE_MS);
    assert.deepEqual(asked, ['guest4test']);
  });

  it('waits for the field to settle when the page loses focus, then for the page to have it back', () => {
    typeLetterByLetter('guest4test');
    leavePage();
    blurToNothing();
    assert.deepEqual(asked, []);
    advance(ACCOUNT_SETTLE_MS);
    assert.deepEqual(asked, []);
    returnToPage();
    assert.deepEqual(asked, ['guest4test']);
    returnToPage();
    advance(ACCOUNT_SETTLE_MS);
    assert.deepEqual(asked, ['guest4test']);
  });

  it('asks a field settled while the tab is hidden once the tab is shown again', () => {
    typeLetterByLetter('guest4test');
    hideTab();
    advance(ACCOUNT_SETTLE_MS);
    assert.deepEqual(asked, []);
    showTab();
    assert.deepEqual(asked, ['guest4test']);
  });

  it('asks nothing on return for a field settled out of view and changed since', () => {
    typeLetterByLetter('guest4test');
    leavePage();
    advance(ACCOUNT_SETTLE_MS);
    typeAccount('guest4test1');
    returnToPage();
    assert.deepEqual(asked, []);
    advance(ACCOUNT_SETTLE_MS);
    assert.deepEqual(asked, ['guest4test1']);
  });

  it('asks nothing on return for a field settled out of view once the form is closing', () => {
    typeLetterByLetter('guest4test');
    hideTab();
    advance(ACCOUNT_SETTLE_MS);
    act(() => hook.close());
    showTab();
    assert.deepEqual(asked, []);
  });

  it('asks nothing on return once unmounted while waiting for the page', () => {
    typeLetterByLetter('guest4test');
    leavePage();
    advance(ACCOUNT_SETTLE_MS);
    act(() => root.unmount());
    returnToPage();
    assert.deepEqual(asked, []);
    act(() => {
      root = createRoot(dom.window.document.getElementById('root') as HTMLElement);
    });
  });

  it('asks nothing when focus moves into a note on the account, as the passkey trouble link, nor once the field settles', () => {
    typeLetterByLetter('guest4test');
    act(() => element('note').focus());
    assert.deepEqual(asked, []);
    advance(ACCOUNT_SETTLE_MS);
    assert.deepEqual(asked, []);
    act(() => element('password').focus());
    assert.deepEqual(asked, []);
  });

  it('asks nothing when focus moves into a note on the account during the settle, from outside the form', () => {
    typeLetterByLetter('guest4test');
    act(() => element('close').focus());
    advance(ACCOUNT_SETTLE_MS / 2);
    act(() => element('note').focus());
    advance(ACCOUNT_SETTLE_MS);
    assert.deepEqual(asked, []);
  });

  it('keeps waiting for the field to settle when focus moves on to its account chooser', () => {
    typeLetterByLetter('guest4test');
    act(() => element('chevron').focus());
    assert.deepEqual(asked, []);
    advance(ACCOUNT_SETTLE_MS);
    assert.deepEqual(asked, ['guest4test']);
  });

  it('asks at once when focus leaves the account chooser for the dialog background', () => {
    typeLetterByLetter('guest4test');
    act(() => element('chevron').focus());
    act(() => element('dialog').focus());
    assert.deepEqual(asked, ['guest4test']);
  });

  it('asks nothing as Tab moves from the account field over its chooser on to the note', () => {
    typeLetterByLetter('guest4test');
    act(() => element('chevron').focus());
    act(() => element('note').focus());
    advance(ACCOUNT_SETTLE_MS);
    assert.deepEqual(asked, []);
  });

  it('asks nothing on blur or Enter for an account already asked', () => {
    typeLetterByLetter('guest4test');
    advance(ACCOUNT_SETTLE_MS);
    assert.deepEqual(asked, ['guest4test']);
    // Focus moving on to the passkey trouble link's buttons after a cancelled request
    pressKey('Enter');
    act(() => element('password').focus());
    assert.deepEqual(asked, ['guest4test']);
  });

  it('asks nothing on blur or Enter once the form is closing', () => {
    typeLetterByLetter('guest4test');
    act(() => hook.close());
    pressKey('Enter');
    act(() => element('password').focus());
    advance(ACCOUNT_SETTLE_MS);
    assert.deepEqual(asked, []);
  });

  describe('with a request open', () => {
    let outcome: Promise<unknown>;
    const signals = () => requests.map(({ signal }) => signal.aborted);
    // Lets the aborted request's rejection and the wait for the page settle
    const settle = () => act(async () => {});

    beforeEach(() => {
      act(() => {
        outcome = hook.unlock({} as never, 'guest4test', 'posting' as never, ['guest4test']);
      });
    });

    afterEach(() => {
      showTab();
      act(() => hook.close());
    });

    it('aborts it when the page goes hidden, and asks once more when the page is back in view', async () => {
      hideTab();
      await settle();
      assert.deepEqual(signals(), [true]);
      assert.equal(hook.isAsking('guest4test'), true);
      showTab();
      await settle();
      assert.deepEqual(signals(), [true, false]);
      assert.deepEqual(
        requests.map(({ username }) => username),
        ['guest4test', 'guest4test']
      );
      act(() => hook.close());
      assert.equal(await outcome, null);
    });

    it('asks once more as soon as the page is shown again, while a stale sheet still holds its focus', async () => {
      hideTab();
      await settle();
      leavePage();
      Reflect.deleteProperty(dom.window.document, 'visibilityState');
      act(() => {
        dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
      });
      await settle();
      assert.deepEqual(signals(), [true, false]);
      returnToPage();
      await settle();
      assert.equal(requests.length, 2);
    });

    it('aborts the ask made on return once the form closes, leaving no request open', async () => {
      hideTab();
      await settle();
      showTab();
      await settle();
      act(() => hook.close());
      assert.deepEqual(signals(), [true, true]);
      assert.equal(hook.isAsking('guest4test'), false);
      assert.equal(await outcome, null);
    });

    it('aborts nothing when the page loses focus alone, as to the passkey sheet', async () => {
      leavePage();
      act(() => {
        dom.window.dispatchEvent(new dom.window.FocusEvent('blur'));
      });
      blurToNothing();
      await settle();
      assert.deepEqual(signals(), [false]);
    });

    it('asks nothing on return once the account changed while the page was hidden', async () => {
      hideTab();
      await settle();
      act(() => hook.abortOtherThan('guest4test1'));
      assert.equal(await outcome, null);
      showTab();
      await settle();
      assert.equal(requests.length, 1);
    });

    it('asks nothing on return once the form closed while the page was hidden', async () => {
      hideTab();
      await settle();
      act(() => hook.close());
      assert.equal(await outcome, null);
      showTab();
      await settle();
      assert.equal(requests.length, 1);
    });
  });

  it('asks a request started while the tab is hidden only once the page is shown and focused', async () => {
    hideTab();
    let outcome: Promise<unknown> = Promise.resolve();
    act(() => {
      outcome = hook.unlock({} as never, 'guest4test', 'posting' as never, ['guest4test']);
    });
    leavePage();
    Reflect.deleteProperty(dom.window.document, 'visibilityState');
    act(() => {
      dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange'));
    });
    await act(async () => {});
    assert.equal(requests.length, 0);
    returnToPage();
    await act(async () => {});
    assert.equal(requests.length, 1);
    act(() => hook.close());
    assert.equal(await outcome, null);
  });

  it('keeps one request open: asking for the account changed to aborts the one open', async () => {
    const accounts = ['guest4test', 'guest4test1'];
    const ask = (username: string) => {
      let outcome: Promise<unknown> = Promise.resolve();
      act(() => {
        outcome = hook.unlock({} as never, username, 'posting' as never, accounts);
      });
      return outcome;
    };
    const first = ask('guest4test');
    const second = ask('guest4test1');
    assert.deepEqual(
      requests.map(({ username, signal }) => [username, signal.aborted]),
      [
        ['guest4test', true],
        ['guest4test1', false]
      ]
    );
    assert.equal(await first, null);
    assert.equal(hook.isAsking('guest4test1'), true);
    act(() => hook.close());
    assert.equal(await second, null);
  });
});
