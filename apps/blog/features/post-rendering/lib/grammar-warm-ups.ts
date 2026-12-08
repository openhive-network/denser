/** Warms `lang`'s grammar up on `sources`; resolves once the warm-up is over. Never rejects. */
export type WarmUpGrammar = (lang: string, sources: string[]) => Promise<void>;

/**
 * A language is warmed up again when a body brings more than this many times the code, in UTF-16
 * code units, its grammar was last warmed up on: the regexes of a larger block's constructs are
 * likely not compiled yet. Each re-warm at least doubles the size, so a page warms a grammar up a
 * few times at most however many bodies grow its code.
 */
const REWARM_GROWTH_FACTOR = 2;

const sizeOf = (sources: string[]) => sources.reduce((size, source) => size + source.length, 0);

/**
 * The grammar warm-ups of a page, by language. The returned function, given (lang, sources), starts
 * `warmUp` on the first code of a language, and again, after the warm-up under way, on code more
 * than REWARM_GROWTH_FACTOR times the largest it was warmed up on; otherwise it returns the warm-up
 * under way or done.
 */
export function createGrammarWarmUps(
  warmUp: WarmUpGrammar
): (lang: string, sources: string[]) => Promise<void> {
  const warmUps = new Map<string, { size: number; done: Promise<void> }>();
  return (lang, sources) => {
    const size = sizeOf(sources);
    const previous = warmUps.get(lang);
    if (previous && size <= previous.size * REWARM_GROWTH_FACTOR) return previous.done;
    const done = previous ? previous.done.then(() => warmUp(lang, sources)) : warmUp(lang, sources);
    warmUps.set(lang, { size, done });
    return done;
  };
}
