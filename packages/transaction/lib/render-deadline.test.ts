import { describe, it } from 'mocha';
import { expect } from 'chai';
import { ReadDeadlineError, readRenderDeadlineMs, settleWithin } from './render-deadline';

describe('readRenderDeadlineMs', () => {
  it('defaults to 10 s', () => {
    expect(readRenderDeadlineMs({})).to.equal(10_000);
  });

  it('reads DENSER_RENDER_READ_DEADLINE_S in seconds', () => {
    expect(readRenderDeadlineMs({ DENSER_RENDER_READ_DEADLINE_S: '6.5' })).to.equal(6_500);
  });

  it('falls back to the default for a value that is not a positive number', () => {
    for (const value of ['', ' ', '0', '-3', 'soon']) {
      expect(readRenderDeadlineMs({ DENSER_RENDER_READ_DEADLINE_S: value })).to.equal(10_000);
    }
  });
});

describe('settleWithin', () => {
  it('settles as the promise does while the deadline has not passed', async () => {
    const deadline = new AbortController().signal;

    expect(await settleWithin(Promise.resolve('post'), deadline, 'get_post')).to.equal('post');
    const failure = new Error('does not exist');
    expect(await settleWithin(Promise.reject(failure), deadline, 'get_post').catch((e: unknown) => e)).to.equal(
      failure
    );
  });

  it('rejects with ReadDeadlineError once the deadline passes first', async () => {
    const controller = new AbortController();
    const waited = settleWithin(new Promise<string>(() => {}), controller.signal, 'get_post');

    controller.abort();

    const error = await waited.catch((e: unknown) => e);
    expect(error).to.be.instanceOf(ReadDeadlineError).with.property('label', 'get_post');
  });

  it('rejects at once for a deadline that has already passed', async () => {
    const controller = new AbortController();
    controller.abort();

    const error = await settleWithin(Promise.resolve('post'), controller.signal, 'get_post').catch(
      (e: unknown) => e
    );
    expect(error).to.be.instanceOf(ReadDeadlineError);
  });

  it('is the promise itself without a deadline', () => {
    const promise = Promise.resolve('post');

    expect(settleWithin(promise, undefined, 'get_post')).to.equal(promise);
  });
});
