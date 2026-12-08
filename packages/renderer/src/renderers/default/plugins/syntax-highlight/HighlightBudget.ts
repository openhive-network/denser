/** A monotonic clock in milliseconds, `performance.now()` by default. */
export type Clock = () => number;

const performanceClock: Clock = () => performance.now();

export interface HighlightBudgetOptions {
    /**
     * Whether blocks served from a cache (takeHighlighted) count against the blocks and bytes too
     * (the default); when false, those bound only the blocks highlighted anew.
     */
    limitsCachedBlocks?: boolean;
    /**
     * Whether the budget skips a block that has outrun budgets of no less time than it has left
     * (see SyntaxHighlightPlugin): for budgets a later one retries the blocks of, such as the
     * browser's per-task ones. False by default: a block the budget leaves plain is then always
     * one it took and counted (refused or timed out).
     */
    skipsOutrunBlocks?: boolean;
}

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
    private readonly limitsCachedBlocks: boolean;
    public readonly skipsOutrunBlocks: boolean;

    /**
     * @param maxMilliseconds - the time highlighting may take in total, counted only while spend runs
     * @param clock - the clock the time is read from
     */
    public constructor(
        maxBlocks: number,
        maxUtf8Bytes: number,
        private readonly maxMilliseconds = Infinity,
        private readonly clock: Clock = performanceClock,
        {limitsCachedBlocks = true, skipsOutrunBlocks = false}: HighlightBudgetOptions = {}
    ) {
        this.blocksLeft = maxBlocks;
        this.utf8BytesLeft = maxUtf8Bytes;
        this.limitsCachedBlocks = limitsCachedBlocks;
        this.skipsOutrunBlocks = skipsOutrunBlocks;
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

    /** How many blocks the budget has refused so far for their number or size, not for time. */
    public get refusedBlocks(): number {
        return this.refused;
    }

    /** How many blocks stayed plain so far because the time was spent. */
    public get timedOutBlocks(): number {
        return this.timedOut;
    }
}
