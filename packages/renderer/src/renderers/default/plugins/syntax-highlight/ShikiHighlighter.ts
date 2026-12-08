import {createHighlighterCoreSync, type GrammarState, type HighlighterCore, splitLines, type ThemedToken} from 'shiki/core';
import {createJavaScriptRegexEngine} from 'shiki/engine/javascript';
import c from 'shiki/langs/c.mjs';
import cpp from 'shiki/langs/cpp.mjs';
import css from 'shiki/langs/css.mjs';
import diff from 'shiki/langs/diff.mjs';
import docker from 'shiki/langs/docker.mjs';
import go from 'shiki/langs/go.mjs';
import html from 'shiki/langs/html.mjs';
import ini from 'shiki/langs/ini.mjs';
import java from 'shiki/langs/java.mjs';
import javascript from 'shiki/langs/javascript.mjs';
import json from 'shiki/langs/json.mjs';
import jsx from 'shiki/langs/jsx.mjs';
import markdown from 'shiki/langs/markdown.mjs';
import php from 'shiki/langs/php.mjs';
import python from 'shiki/langs/python.mjs';
import ruby from 'shiki/langs/ruby.mjs';
import rust from 'shiki/langs/rust.mjs';
import scss from 'shiki/langs/scss.mjs';
import shellscript from 'shiki/langs/shellscript.mjs';
import sql from 'shiki/langs/sql.mjs';
import toml from 'shiki/langs/toml.mjs';
import tsx from 'shiki/langs/tsx.mjs';
import typescript from 'shiki/langs/typescript.mjs';
import xml from 'shiki/langs/xml.mjs';
import yaml from 'shiki/langs/yaml.mjs';
import githubDark from 'shiki/themes/github-dark.mjs';
import githubLight from 'shiki/themes/github-light.mjs';
import {type ShikiBlockStyle, tokensToHtml} from './ShikiTokensHtml';
import type {BlockHighlighter, CodeHighlighter} from './SyntaxHighlighterLoader';

/**
 * Shiki's grammars are named one by one (no `shiki` bundle import), so only these reach the
 * client chunk and the server's traced files. Keep in sync with SyntaxHighlightLanguages.
 */
const GRAMMARS = [
    c,
    cpp,
    css,
    diff,
    docker,
    go,
    html,
    ini,
    java,
    javascript,
    json,
    jsx,
    markdown,
    php,
    python,
    ruby,
    rust,
    scss,
    shellscript,
    sql,
    toml,
    tsx,
    typescript,
    xml,
    yaml
];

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

    public tokenizeNextLine(timeLimitMs: number): void {
        if (this.done) return;
        this.tokens.push(this.tokenize(this.lines[this.tokens.length], timeLimitMs));
        while (this.lines[this.tokens.length] === '') this.tokens.push([]);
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
 * Builds the highlighter: the JavaScript regex engine (no WASM), both GitHub themes emitted as
 * `--shiki-light`/`--shiki-dark` custom properties (`defaultColor: false`), so one render serves
 * either colour scheme. A block is tokenized a line at a time, carrying the grammar state over.
 */
export function createShikiHighlighter(): CodeHighlighter {
    const highlighter = createHighlighterCoreSync({
        langs: GRAMMARS,
        themes: [githubLight, githubDark],
        engine: createJavaScriptRegexEngine()
    });
    const {themeName = '', rootStyle, fg = ''} = highlighter.codeToTokens('', {...TOKENS_OPTIONS, lang: 'text'});
    const blockStyle: ShikiBlockStyle = {themeName, rootStyle: rootStyle || '', inheritedStyle: fg.toLowerCase()};
    return {
        highlightBlock: (code, lang) => {
            // Fails here, not at the first line, for a language that is not loaded.
            highlighter.getLanguage(lang);
            return new ShikiBlockHighlighter(highlighter, code, lang, blockStyle);
        }
    };
}
