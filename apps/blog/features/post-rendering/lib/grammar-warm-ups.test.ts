import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const { createGrammarWarmUps } = await import('./grammar-warm-ups.ts');

const SHORT_LINE = 'let x = 1;';
const LARGE_BLOCK = 'const value = compute(input) ?? fallback;\n'.repeat(200);

function recordingWarmUps() {
  const calls: { lang: string; sources: string[] }[] = [];
  const finishers: (() => void)[] = [];
  const warmUp = createGrammarWarmUps((lang, sources) => {
    calls.push({ lang, sources });
    return new Promise<void>((resolve) => finishers.push(resolve));
  });
  return { warmUp, calls, finishers };
}

describe('createGrammarWarmUps', () => {
  it('warms a language up once for bodies of no more code than its first', () => {
    const { warmUp, calls } = recordingWarmUps();
    const first = warmUp('javascript', [SHORT_LINE]);
    const second = warmUp('javascript', [SHORT_LINE.slice(0, 5)]);
    assert.equal(second, first);
    assert.deepEqual(calls, [{ lang: 'javascript', sources: [SHORT_LINE] }]);
  });

  it('warms each language up on its own code', () => {
    const { warmUp, calls } = recordingWarmUps();
    warmUp('javascript', [SHORT_LINE]);
    warmUp('python', [SHORT_LINE]);
    assert.deepEqual(
      calls.map(({ lang }) => lang),
      ['javascript', 'python']
    );
  });

  it('warms a language up again, after the first warm-up, on a body with much more code', async () => {
    const { warmUp, calls, finishers } = recordingWarmUps();
    warmUp('javascript', [SHORT_LINE]);
    let largeWarm = false;
    const large = warmUp('javascript', [LARGE_BLOCK]).then(() => (largeWarm = true));
    await Promise.resolve();
    assert.equal(calls.length, 1, 'the second warm-up waits for the first');
    finishers[0]();
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(calls[1], { lang: 'javascript', sources: [LARGE_BLOCK] });
    assert.equal(largeWarm, false);
    finishers[1]();
    await large;
    assert.equal(largeWarm, true);
  });

  it('measures growth against the largest code warmed up on, summing a body’s blocks', async () => {
    const { warmUp, calls, finishers } = recordingWarmUps();
    const first = warmUp('javascript', [LARGE_BLOCK]);
    warmUp('javascript', [SHORT_LINE]);
    warmUp('javascript', [LARGE_BLOCK, LARGE_BLOCK]);
    finishers[0]();
    await first;
    assert.equal(calls.length, 1, 'twice the code is not enough');
    warmUp('javascript', [LARGE_BLOCK, LARGE_BLOCK, SHORT_LINE]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(calls.length, 2);
  });
});
