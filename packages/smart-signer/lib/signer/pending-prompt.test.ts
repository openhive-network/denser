import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PendingPrompt } from './pending-prompt.ts';

/** A prompt the test answers or cancels, counting how often it is shown */
function controlledPrompt() {
  const shown: Array<{ answer: (value: string) => void; cancel: (error: Error) => void }> = [];
  const open = () =>
    new Promise<string>((answer, cancel) => {
      shown.push({ answer, cancel });
    });
  return { shown, open };
}

describe('PendingPrompt', () => {
  it('gives requests made while the prompt is open its one answer', async () => {
    const prompt = new PendingPrompt<string>();
    const { shown, open } = controlledPrompt();

    const first = prompt.ask(open);
    const second = prompt.ask(open);
    shown[0].answer('secret');

    assert.deepEqual(await Promise.all([first, second]), ['secret', 'secret']);
    assert.equal(shown.length, 1);
  });

  it('keeps no answer once the prompt resolves: the next request asks again', async () => {
    const prompt = new PendingPrompt<string>();
    const { shown, open } = controlledPrompt();

    const first = prompt.ask(open);
    shown[0].answer('secret');
    await first;

    const next = prompt.ask(open);
    assert.equal(shown.length, 2);
    shown[1].answer('typed again');
    assert.equal(await next, 'typed again');
  });

  it('keeps nothing once the prompt is cancelled: the next request asks again', async () => {
    const prompt = new PendingPrompt<string>();
    const { shown, open } = controlledPrompt();

    const first = prompt.ask(open);
    shown[0].cancel(new Error('cancelled'));
    await assert.rejects(first, /cancelled/);

    const next = prompt.ask(open);
    assert.equal(shown.length, 2);
    shown[1].answer('secret');
    assert.equal(await next, 'secret');
  });

  it('keeps a newer prompt open when an older, dropped one settles', async () => {
    const prompt = new PendingPrompt<string>();
    const { shown, open } = controlledPrompt();

    const older = prompt.ask(open);
    prompt.drop();
    const newer = prompt.ask(open);
    shown[0].answer('old');
    await older;

    assert.equal(prompt.ask(open), newer);
    assert.equal(shown.length, 2);
    shown[1].answer('new');
    assert.equal(await newer, 'new');
  });
});
