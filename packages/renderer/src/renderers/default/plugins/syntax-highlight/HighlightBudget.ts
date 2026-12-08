/** A monotonic clock in milliseconds, `performance.now()` by default. */
export type Clock = () => number;

const performanceClock: Clock = () => performance.now();

/**
 * How much code may be highlighted within one render: at most a number of blocks, a total size
 * of their sources in UTF-8 bytes, and a total time spent highlighting them. Shared by every body
 * of that render (see SyntaxHighlightPlugin.withBudget), or of several renders; a block that no
 * longer fits stays plain, and so does one whose time runs out while it is highlighted.
 */
export class HighlightBudget {
    private blocksLeft: number;
    private utf8BytesLeft: number;
    private spentMilliseconds = 0;
    private spendingSince: number | undefined;
    private refused = 0;
    private timedOut = 0;
    private skipped = 0;

    /**
     * @param maxMilliseconds - the time highlighting may take in total, counted only while spend runs
     * @param clock - the clock the time is read from
     * @param limitsCachedBlocks - whether blocks served from a cache (takeHighlighted) count against
     *   the blocks and bytes too; when false, those bound only the blocks highlighted anew
     * @param skipsOutrunBlocks - whether a block that has outrun budgets with as much time as this
     *   one has left is skipped instead of tried again (see SyntaxHighlightPlugin). Only for budgets
     *   whose skipped blocks a later budget tries again: the browser's per-task budgets
     */
    public constructor(
        maxBlocks: number,
        maxUtf8Bytes: number,
        private readonly maxMilliseconds = Infinity,
        private readonly clock: Clock = performanceClock,
        private readonly limitsCachedBlocks = true,
        public readonly skipsOutrunBlocks = false
    ) {
        this.blocksLeft = maxBlocks;
        this.utf8BytesLeft = maxUtf8Bytes;
    }

    /** Takes one block of `utf8Bytes` from the budget; false, taking nothing, when it does not fit. */
    public take(utf8Bytes: number): boolean {
        if (this.millisecondsLeft() <= 0) {
            this.timedOut++;
            return false;
        }
        return this.takeBlock(utf8Bytes);
    }

    /**
     * Takes one block of `utf8Bytes` that is already highlighted (served from a cache) from the
     * budget's blocks and bytes, whatever time is left, unless the budget does not limit such
     * blocks; false, taking nothing, when it does not fit.
     */
    public takeHighlighted(utf8Bytes: number): boolean {
        return !this.limitsCachedBlocks || this.takeBlock(utf8Bytes);
    }

    /** Whether no time has been spent yet: a block taken now has all of the budget's time. */
    public isUnspent(): boolean {
        return this.spentMilliseconds === 0 && this.spendingSince === undefined;
    }

    private takeBlock(utf8Bytes: number): boolean {
        if (this.blocksLeft < 1 || utf8Bytes > this.utf8BytesLeft) {
            this.refused++;
            return false;
        }
        this.blocksLeft--;
        this.utf8BytesLeft -= utf8Bytes;
        return true;
    }

    /** Runs `highlight`, the highlighting of one block, taking the time it takes from the budget. */
    public spend<T>(highlight: () => T): T {
        const startedAt = this.clock();
        this.spendingSince = startedAt;
        try {
            return highlight();
        } finally {
            this.spentMilliseconds += this.clock() - startedAt;
            this.spendingSince = undefined;
        }
    }

    /** The time left for highlighting, also while spend runs; 0 or less once it is spent. */
    public millisecondsLeft(): number {
        const spending = this.spendingSince === undefined ? 0 : this.clock() - this.spendingSince;
        return this.maxMilliseconds - this.spentMilliseconds - spending;
    }

    /** Records a block taken from the budget whose highlighting ran out of time: it stays plain. */
    public recordTimedOut(): void {
        this.timedOut++;
    }

    /** Records a block skipped because it outran earlier budgets with no less time: it stays plain. */
    public recordSkipped(): void {
        this.skipped++;
    }

    /** How many blocks the budget has refused so far for their number or size, not for time. */
    public get refusedBlocks(): number {
        return this.refused;
    }

    /** How many blocks stayed plain so far because the time was spent. */
    public get timedOutBlocks(): number {
        return this.timedOut;
    }

    /** How many blocks stayed plain so far because they outran earlier budgets (recordSkipped). */
    public get skippedBlocks(): number {
        return this.skipped;
    }
}
