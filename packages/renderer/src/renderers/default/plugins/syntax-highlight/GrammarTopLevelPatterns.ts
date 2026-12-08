import type {LanguageRegistration} from 'shiki/core';

type GrammarRule = LanguageRegistration['patterns'][number];

/**
 * The precompiled regexes of a grammar's top-level rules: the `match` or `begin` of each rule its
 * `patterns` reach, through its own includes (`#name`, `$self`, `$base`) and rules that only group
 * patterns. These are the regexes the tokenizer tries at every position of a line outside any
 * nested rule. Includes of other grammars are not followed.
 */
export function grammarTopLevelPatterns(grammar: LanguageRegistration): RegExp[] {
    const patterns = new Set<RegExp>();
    const visited = new Set<GrammarRule>();
    const resolve = (include: string): GrammarRule | undefined => {
        if (include === '$self' || include === '$base') return {patterns: grammar.patterns};
        if (!include.startsWith('#')) return undefined;
        const name = include.slice(1);
        return Object.prototype.hasOwnProperty.call(grammar.repository ?? {}, name) ? grammar.repository[name] : undefined;
    };
    const visit = (rules: readonly GrammarRule[] | undefined): void => {
        for (const rule of rules ?? []) {
            if (visited.has(rule)) continue;
            visited.add(rule);
            const regex = rule.match ?? rule.begin;
            if (rule.include) {
                const included = resolve(rule.include);
                if (included) visit([included]);
            } else if (regex instanceof RegExp) patterns.add(regex);
            else if (!regex) visit(rule.patterns);
        }
    };
    visit(grammar.patterns);
    return [...patterns];
}
