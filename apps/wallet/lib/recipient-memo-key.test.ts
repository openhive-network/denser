import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { MemoKeyRead, RecipientMemoEncryption } from './recipient-memo-key.ts';

// Under node's type stripping the `@smart-signer/` alias does not resolve
const MODULES: Record<string, string> = {
  '@smart-signer/lib/memo-layout': new URL('../../../packages/smart-signer/lib/memo-layout.ts', import.meta.url).href
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (MODULES[specifier]) return { url: MODULES[specifier], shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

const { encryptMemoForRecipient, MemoKeyMismatchError, ServerMemoKeyUnavailableError, UnknownRecipientError } =
  await import('./recipient-memo-key.ts');

/** quochuy's memo key, and a memo teamvn sent them from Peakd: encrypted to that key. */
const SERVER_KEY = 'STM62zRP1wB3gkWjGm1Wg4C3eLa9UGYPiMhSQycRAySAUtdyTmRda';
const MEMO_TO_SERVER_KEY =
  '#96yFR73bPWYcfCKyFBD8EPaZRVxCB3a9KWM1Rbh9sgZHp7W9gKsgY7FbSthzX8nvwYkr3Ri7RNTHV8iAHQdYE5goQVHDN72BQZA3F9f1iGQHnsYV837sJaVg6bnjdJQcLGwzWBKDjpHHyau61szDD9B';
/** teamvn's memo key */
const OTHER_KEY = 'STM7PHiVv5EDPbGo8rc9PFsUhHqg5x7LB6PjpBhgkdqfnWRrLLDPs';
const PLAINTEXT = '#hello';

const answers =
  (key: string | null): MemoKeyRead =>
  async () =>
    key;
const fails =
  (error: Error): MemoKeyRead =>
  async () => {
    throw error;
  };

/** The keys the memo was encrypted to, by the stand-in signer that returns `encrypted`. */
function encryptingTo(encrypted: string) {
  const keys: string[] = [];
  const encrypt = async (memoKey: string) => {
    keys.push(memoKey);
    return encrypted;
  };
  return { keys, encrypt };
}

const encryptFor = (reads: Omit<RecipientMemoEncryption, 'encrypt'>, encrypt: RecipientMemoEncryption['encrypt']) =>
  encryptMemoForRecipient('quochuy', PLAINTEXT, { ...reads, encrypt });

describe('encryptMemoForRecipient', () => {
  it("encrypts to the server's key when the browser's node answers the same", async () => {
    const asked: string[] = [];
    const read: MemoKeyRead = async (account) => {
      asked.push(account);
      return SERVER_KEY;
    };
    const signer = encryptingTo(MEMO_TO_SERVER_KEY);
    const memo = await encryptFor({ readFromBrowserNode: read, readFromServer: read }, signer.encrypt);
    assert.equal(memo, MEMO_TO_SERVER_KEY);
    assert.deepEqual(signer.keys, [SERVER_KEY]);
    assert.deepEqual(asked, ['quochuy', 'quochuy']);
  });

  it("refuses a memo the signer encrypted to another key than the server's", async () => {
    const signer = encryptingTo(MEMO_TO_SERVER_KEY);
    await assert.rejects(
      encryptFor({ readFromBrowserNode: answers(OTHER_KEY), readFromServer: answers(OTHER_KEY) }, signer.encrypt),
      /another key/
    );
  });

  it("encrypts nothing when the browser's node answers another key than the server", async () => {
    for (const [browser, server] of [
      [OTHER_KEY, SERVER_KEY],
      [OTHER_KEY, null],
      [null, SERVER_KEY]
    ]) {
      const signer = encryptingTo(MEMO_TO_SERVER_KEY);
      await assert.rejects(
        encryptFor({ readFromBrowserNode: answers(browser), readFromServer: answers(server) }, signer.encrypt),
        MemoKeyMismatchError
      );
      assert.deepEqual(signer.keys, []);
    }
  });

  it('encrypts nothing when the server cannot answer, whatever the browser node says', async () => {
    const down = new Error('502');
    for (const browser of [answers(SERVER_KEY), answers(OTHER_KEY), fails(new Error('node down'))]) {
      const signer = encryptingTo(MEMO_TO_SERVER_KEY);
      await assert.rejects(
        encryptFor({ readFromBrowserNode: browser, readFromServer: fails(down) }, signer.encrypt),
        (error: unknown) => error instanceof ServerMemoKeyUnavailableError && error.cause === down
      );
      assert.deepEqual(signer.keys, []);
    }
  });

  it('encrypts nothing for an account neither has', async () => {
    const signer = encryptingTo(MEMO_TO_SERVER_KEY);
    await assert.rejects(
      encryptFor({ readFromBrowserNode: answers(null), readFromServer: answers(null) }, signer.encrypt),
      UnknownRecipientError
    );
    assert.deepEqual(signer.keys, []);
  });

  it("passes on the browser node's failure when the server answered", async () => {
    const nodeDown = new Error('node down');
    const signer = encryptingTo(MEMO_TO_SERVER_KEY);
    await assert.rejects(
      encryptFor({ readFromBrowserNode: fails(nodeDown), readFromServer: answers(SERVER_KEY) }, signer.encrypt),
      nodeDown
    );
    assert.deepEqual(signer.keys, []);
  });
});
