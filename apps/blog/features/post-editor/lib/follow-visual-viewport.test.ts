import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const { followVisualViewport } = await import('./follow-visual-viewport.ts');

/** A phone whose viewports the test sets, with animation frames it runs by hand. */
class FakePhone extends EventTarget {
  visualViewport = Object.assign(new EventTarget(), { width: 390, height: 450, offsetTop: 300 });
  innerWidth = 390;
  innerHeight = 780;
  private frames = new Map<number, FrameRequestCallback>();
  private nextFrame = 1;

  requestAnimationFrame(callback: FrameRequestCallback): number {
    this.frames.set(this.nextFrame, callback);
    return this.nextFrame++;
  }

  cancelAnimationFrame(handle: number): void {
    this.frames.delete(handle);
  }

  /** Runs `count` frames, or until none is requested */
  runFrames(count = 1000): void {
    for (let i = 0; i < count && this.frames.size > 0; i++) {
      const pending = [...this.frames.values()];
      this.frames.clear();
      pending.forEach((callback) => callback(i));
    }
  }

  get pendingFrames(): number {
    return this.frames.size;
  }

  rotateToLandscape(): void {
    this.innerWidth = 844;
    this.innerHeight = 340;
    this.dispatchEvent(new Event('resize'));
  }
}

describe('followVisualViewport', () => {
  it('reports the geometry at once and nothing more while it does not change', () => {
    const phone = new FakePhone();
    const seen: number[] = [];
    followVisualViewport(phone, { onChange: (geometry) => seen.push(geometry.offsetTop) });
    phone.visualViewport.dispatchEvent(new Event('scroll'));
    phone.runFrames();
    assert.deepEqual(seen, [300]);
  });

  it('reads the visual viewport again on later frames, where a rotation changes it after its last event', () => {
    const phone = new FakePhone();
    const heights: number[] = [];
    followVisualViewport(phone, { onChange: (geometry) => heights.push(geometry.height) });

    phone.rotateToLandscape();
    phone.runFrames(3);
    // The keyboard settles in the new orientation with no event for it
    Object.assign(phone.visualViewport, { width: 844, height: 170, offsetTop: 150 });
    phone.runFrames();

    assert.deepEqual(heights, [450, 450, 170]);
    assert.equal(phone.pendingFrames, 0, 'it stops once the geometry holds still');
  });

  it('reports a settled change once, with the geometry it changed from', () => {
    const phone = new FakePhone();
    const settles: [number, number][] = [];
    followVisualViewport(phone, { onSettle: (from, to) => settles.push([from.layoutWidth, to.layoutWidth]) });

    phone.rotateToLandscape();
    phone.runFrames(2);
    Object.assign(phone.visualViewport, { width: 844, height: 170 });
    phone.runFrames();
    phone.dispatchEvent(new Event('resize'));
    phone.runFrames();

    assert.deepEqual(settles, [[390, 844]]);
  });

  it('stops following a geometry that never holds still', () => {
    const phone = new FakePhone();
    followVisualViewport(phone, {});
    phone.visualViewport.dispatchEvent(new Event('resize'));
    for (let i = 0; i < 1000 && phone.pendingFrames > 0; i++) {
      phone.visualViewport.offsetTop = i;
      phone.runFrames(1);
    }
    assert.equal(phone.pendingFrames, 0);
  });

  it('follows nothing once stopped', () => {
    const phone = new FakePhone();
    const seen: number[] = [];
    const stop = followVisualViewport(phone, { onChange: (geometry) => seen.push(geometry.layoutWidth) });
    phone.rotateToLandscape();
    stop();
    phone.runFrames();
    phone.rotateToLandscape();
    assert.equal(phone.pendingFrames, 0);
    assert.deepEqual(seen, [390, 844]);
  });
});
