import {createHighlighterCoreSync, type GrammarState, type HighlighterCore, type LanguageRegistration, splitLines, type ThemedToken} from 'shiki/core';
import {createJavaScriptRawEngine} from 'shiki/engine/javascript';
import githubDark from 'shiki/themes/github-dark.mjs';
import githubLight from 'shiki/themes/github-light.mjs';
import {grammarTopLevelPatterns} from './GrammarTopLevelPatterns';
import {type ShikiBlockStyle, tokensToHtml} from './ShikiTokensHtml';
import type {BlockHighlighter, GrammarLoadingHighlighter} from './SyntaxHighlighterLoader';

/**
 * Shiki's precompiled grammars: their Oniguruma patterns already converted to JavaScript regexes,
 * so the raw engine skips that conversion. Each is imported on its own (a chunk of its own in a
 * bundle) and named one by one, so only these reach the client chunks and the server's traced
 * files. Keep in sync with SyntaxHighlightLanguages.
 */
const GRAMMAR_LOADERS: Readonly<Record<string, () => Promise<{default: LanguageRegistration[]}>>> = Object.freeze({
    c: () => import('@shikijs/langs-precompiled/c'),
    cpp: () => import('@shikijs/langs-precompiled/cpp'),
    css: () => import('@shikijs/langs-precompiled/css'),
    diff: () => import('@shikijs/langs-precompiled/diff'),
    docker: () => import('@shikijs/langs-precompiled/docker'),
    go: () => import('@shikijs/langs-precompiled/go'),
    html: () => import('@shikijs/langs-precompiled/html'),
    ini: () => import('@shikijs/langs-precompiled/ini'),
    java: () => import('@shikijs/langs-precompiled/java'),
    javascript: () => import('@shikijs/langs-precompiled/javascript'),
    json: () => import('@shikijs/langs-precompiled/json'),
    jsx: () => import('@shikijs/langs-precompiled/jsx'),
    markdown: () => import('@shikijs/langs-precompiled/markdown'),
    php: () => import('@shikijs/langs-precompiled/php'),
    python: () => import('@shikijs/langs-precompiled/python'),
    ruby: () => import('@shikijs/langs-precompiled/ruby'),
    rust: () => import('@shikijs/langs-precompiled/rust'),
    scss: () => import('@shikijs/langs-precompiled/scss'),
    shellscript: () => import('@shikijs/langs-precompiled/shellscript'),
    sql: () => import('@shikijs/langs-precompiled/sql'),
    toml: () => import('@shikijs/langs-precompiled/toml'),
    tsx: () => import('@shikijs/langs-precompiled/tsx'),
    typescript: () => import('@shikijs/langs-precompiled/typescript'),
    xml: () => import('@shikijs/langs-precompiled/xml'),
    yaml: () => import('@shikijs/langs-precompiled/yaml')
});

/** A line this long or longer, in UTF-16 code units, is emitted untokenized, bounding regex work per line. */
const MAX_TOKENIZED_LINE_LENGTH = 400;

const THEMES = {light: 'github-light', dark: 'github-dark'};

const TOKENS_OPTIONS = {themes: THEMES, defaultColor: false, tokenizeMaxLineLength: MAX_TOKENIZED_LINE_LENGTH} as const;

/**
 * Shiki tokenizes a line once per theme (its grammar state holds theme colours, so one pass
 * cannot serve both), each pass taking up to its `tokenizeTimeLimit`: the line's limit is split
 * between them. At least 1 ms each, as 0 would mean no limit.
 */
function timeLimitPerTheme(lineTimeLimitMs: number): number {
    return Math.max(1, Math.floor(lineTimeLimitMs / Object.keys(THEMES).length));
}

/**
 * Subjects a regex is compiled on: V8 compiles a regex apart for one-byte strings and for two-byte
 * ones, which a line is when its post holds any character beyond Latin-1 (a curly quote), even
 * outside the code.
 */
const COMPILE_SUBJECTS = ['x', 'x\u2019'];

/**
 * Compiles `regex` for each of COMPILE_SUBJECTS: V8 interprets a regex's first run on a subject
 * and compiles it to machine code on the second.
 */
function compileRegex(regex: RegExp): void {
    for (const subject of COMPILE_SUBJECTS) {
        for (let run = 0; run < 2; run++) {
            regex.lastIndex = 0;
            regex.exec(subject);
        }
    }
}

class ShikiBlockHighlighter implements BlockHighlighter {
    private readonly lines: string[];
    private readonly tokens: ThemedToken[][] = [];
    private grammarState: GrammarState | undefined;

    public constructor(
        private readonly highlighter: HighlighterCore,
        code: string,
        private readonly lang: string,
        private readonly blockStyle: ShikiBlockStyle
    ) {
        this.lines = splitLines(code).map(([line]) => line);
    }

    public get done(): boolean {
        return this.tokens.length >= this.lines.length;
    }

    public tokenizeNextLine(timeLimitMs: number): number {
        if (this.done) return 0;
        const line = this.lines[this.tokens.length];
        this.tokens.push(this.tokenize(line, timeLimitMs));
        while (this.lines[this.tokens.length] === '') this.tokens.push([]);
        return line.length;
    }

    public toHtml(): string {
        const untokenized = this.lines.slice(this.tokens.length).map((line): ThemedToken[] => (line ? [{content: line, offset: 0}] : []));
        return tokensToHtml([...this.tokens, ...untokenized], this.blockStyle);
    }

    private tokenize(line: string, timeLimitMs: number): ThemedToken[] {
        // An empty line leaves the grammar state as it is, as in Shiki's own loop.
        if (!line) return [];
        const {tokens, grammarState} = this.highlighter.codeToTokens(line, {
            ...TOKENS_OPTIONS,
            lang: this.lang,
            grammarState: this.grammarState,
            tokenizeTimeLimit: timeLimitPerTheme(timeLimitMs)
        });
        this.grammarState = grammarState;
        return tokens[0] ?? [];
    }
}

/**
 * Builds the highlighter, with no grammar loaded: the JavaScript raw regex engine (no WASM, and
 * no pattern conversion), both GitHub themes emitted as `--shiki-light`/`--shiki-dark` custom
 * properties (`defaultColor: false`), so one render serves either colour scheme. A block is
 * tokenized a line at a time, carrying the grammar state over. A grammar's top-level rules can be
 * compiled a regex at a time (see GrammarLoadingHighlighter.topLevelCompileSteps).
 */
export function createShikiHighlighter(): GrammarLoadingHighlighter {
    const highlighter = createHighlighterCoreSync({
        langs: [],
        themes: [githubLight, githubDark],
        engine: createJavaScriptRawEngine()
    });
    const {themeName = '', rootStyle, fg = ''} = highlighter.codeToTokens('', {...TOKENS_OPTIONS, lang: 'text'});
    const blockStyle: ShikiBlockStyle = {themeName, rootStyle: rootStyle || '', inheritedStyle: fg.toLowerCase()};
    const topLevelPatterns = new Map<string, RegExp[]>();
    return {
        hasLanguage: (lang) => highlighter.getLoadedLanguages().includes(lang),
        highlightBlock: (code, lang) => {
            // Fails here, not at the first line, for a language that is not loaded.
            highlighter.getLanguage(lang);
            return new ShikiBlockHighlighter(highlighter, code, lang, blockStyle);
        },
        loadLanguage: async (lang) => {
            const loadGrammar = Object.prototype.hasOwnProperty.call(GRAMMAR_LOADERS, lang) ? GRAMMAR_LOADERS[lang] : undefined;
            if (!loadGrammar) throw new Error(`no grammar for ${lang}`);
            const grammars = (await loadGrammar()).default;
            highlighter.loadLanguageSync(grammars);
            for (const grammar of grammars) topLevelPatterns.set(grammar.name, grammarTopLevelPatterns(grammar));
        },
        topLevelCompileSteps: (lang) => (topLevelPatterns.get(lang) ?? []).map((regex) => () => compileRegex(regex))
    };
}
