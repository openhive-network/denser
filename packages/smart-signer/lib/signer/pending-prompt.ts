/**
 * The answer of a prompt while it is open: requests arriving meanwhile share it, so the user sees
 * one dialog. Once the prompt settles, resolved or rejected, nothing is kept, so a typed password or
 * key does not outlive the prompt and the next request asks again.
 */
export class PendingPrompt<T> {
  private pending?: Promise<T>;

  /** The open prompt's answer, else the answer of the prompt `open` shows */
  ask(open: () => Promise<T>): Promise<T> {
    if (this.pending) return this.pending;
    const pending = open();
    this.pending = pending;
    // A newer prompt that replaced this one after `drop()` stays open
    const forget = () => {
      if (this.pending === pending) this.pending = undefined;
    };
    pending.then(forget, forget);
    return pending;
  }

  /** Lets the next request show a new prompt, also while this one is still open */
  drop(): void {
    this.pending = undefined;
  }
}
