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
    private stopped = false;

    /**
     * @param maxMilliseconds - the time highlighting may take in total, counted only while spend runs
     * @param clock - the clock the time is read from
     */
    public constructor(
        maxBlocks: number,
        maxUtf8Bytes: number,
        private readonly maxMilliseconds = Infinity,
        private readonly clock: Clock = performanceClock
    ) {
        this.blocksLeft = maxBlocks;
        this.utf8BytesLeft = maxUtf8Bytes;
    }

    /**
     * Takes one block of `utf8Bytes` from the budget; false, taking nothing, when it does not fit,
     * or once a block was stopped (recordStopped).
     */
    public take(utf8Bytes: number): boolean {
        if (this.stopped) {
            this.refused++;
            return false;
        }
        if (this.millisecondsLeft() <= 0) {
            this.timedOut++;
            return false;
        }
        return this.takeBlock(utf8Bytes);
    }

    /**
     * Takes one block of `utf8Bytes` that is already highlighted (served from a cache) from the
     * budget's blocks and bytes, whatever time is left; false, taking nothing, when it does not fit.
     */
    public takeHighlighted(utf8Bytes: number): boolean {
        return this.takeBlock(utf8Bytes);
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

    /**
     * Records a block whose highlighting had to be stopped from outside (HighlightStoppedError): it
     * counts as timed out, and every block take is asked for afterwards is refused, so that one
     * budget stops at most one block.
     */
    public recordStopped(): void {
        this.timedOut++;
        this.stopped = true;
    }

    /**
     * Records a block left plain, taking nothing, because the highlighter could not take it (its
     * grammar is not loaded), or will not try it again (it had to be stopped on it before).
     */
    public recordRefused(): void {
        this.refused++;
    }

    /**
     * How many blocks the budget has refused so far: for their number or size, after a stopped
     * block, or recorded so (recordRefused); not for time. Like the timed out ones, they stayed
     * plain for now, not for good: a highlighter elsewhere may still highlight them.
     */
    public get refusedBlocks(): number {
        return this.refused;
    }

    /** How many blocks stayed plain so far because the time was spent. */
    public get timedOutBlocks(): number {
        return this.timedOut;
    }
}
