/**
 * Least-recently-used cache of highlighted blocks, bounded by entry count and by total size in
 * UTF-16 code units (keys included, since a key holds the block's source).
 *
 * Keyed by the grammar plus the exact source text: the Map hashes that content, and comparing the
 * full key on lookup means two different blocks can never share an entry, which a short digest
 * could not guarantee for crafted input. A cached `null` records a block that failed to highlight,
 * so a hostile block is not retried on every render. A value other than a string or null (a
 * record about the block) weighs nothing beyond its key.
 */
export class HighlightCache<V extends NonNullable<unknown> | null = string | null> {
    private readonly entries = new Map<string, V>();
    private size = 0;

    public constructor(
        private readonly maxEntries: number,
        private readonly maxCodeUnits: number
    ) {}

    public get(lang: string, code: string): V | undefined {
        const key = HighlightCache.key(lang, code);
        const value = this.entries.get(key);
        if (value === undefined) return undefined;
        this.entries.delete(key);
        this.entries.set(key, value);
        return value;
    }

    public set(lang: string, code: string, value: V): void {
        const key = HighlightCache.key(lang, code);
        const weight = HighlightCache.weight(key, value);
        if (weight > this.maxCodeUnits) return;
        this.remove(key);
        this.entries.set(key, value);
        this.size += weight;
        while (this.entries.size > this.maxEntries || this.size > this.maxCodeUnits) {
            const oldest = this.entries.keys().next().value;
            if (oldest === undefined) break;
            this.remove(oldest);
        }
    }

    public delete(lang: string, code: string): void {
        this.remove(HighlightCache.key(lang, code));
    }

    private remove(key: string): void {
        const value = this.entries.get(key);
        if (value === undefined) return;
        this.size -= HighlightCache.weight(key, value);
        this.entries.delete(key);
    }

    private static key(lang: string, code: string): string {
        return `${lang}\n${code}`;
    }

    private static weight(key: string, value: unknown): number {
        return key.length + (typeof value === 'string' ? value.length : 0);
    }
}
