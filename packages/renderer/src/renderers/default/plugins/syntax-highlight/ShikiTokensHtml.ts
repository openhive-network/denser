import type {ThemedToken} from 'shiki/core';

/** What the `<pre>` of every block carries: Shiki's theme classes and root style. */
export interface ShikiBlockStyle {
    themeName: string;
    rootStyle: string;
    /** the style of a token in the code's own colours, which it inherits from `<pre>` */
    inheritedStyle: string;
}

const HTML_ESCAPES: Readonly<Record<string, string>> = Object.freeze({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'});

const escapeHtml = (text: string): string => text.replace(/[&<>"]/g, (char) => HTML_ESCAPES[char] ?? char);

const isWhitespace = (text: string): boolean => /^\s*$/.test(text);

/** A token's colour custom properties as a style attribute value, e.g. `--shiki-light:#d73a49;--shiki-dark:#f97583`. */
function tokenStyle({htmlStyle = {}}: ThemedToken): string {
    return Object.entries(htmlStyle)
        .filter(([, value]) => value)
        .map(([property, value]) => `${property}:${value}`)
        .join(';');
}

function runHtml(style: string, text: string): string {
    return style ? `<span style="${escapeHtml(style)}">${escapeHtml(text)}</span>` : escapeHtml(text);
}

/**
 * One line, as compact as it renders the same: adjacent tokens of one style share a span,
 * whitespace takes the style of the token after it, and text in the code's own colours needs none.
 */
function lineHtml(tokens: ThemedToken[], inheritedStyle: string): string {
    const runs: string[] = [];
    let runStyle = '';
    let runText = '';
    let pendingWhitespace = '';
    for (const token of tokens) {
        if (isWhitespace(token.content)) {
            pendingWhitespace += token.content;
            continue;
        }
        const style = tokenStyle(token);
        const ownStyle = style.toLowerCase() === inheritedStyle ? '' : style;
        if (ownStyle !== runStyle) {
            if (runText) runs.push(runHtml(runStyle, runText));
            runStyle = ownStyle;
            runText = '';
        }
        runText += pendingWhitespace + token.content;
        pendingWhitespace = '';
    }
    runText += pendingWhitespace;
    if (runText) runs.push(runHtml(runStyle, runText));
    return `<span class="line">${runs.join('')}</span>`;
}

/** The `<pre class="shiki …">` HTML of a block's tokenized lines, in Shiki's own structure. */
export function tokensToHtml(lines: ThemedToken[][], {themeName, rootStyle, inheritedStyle}: ShikiBlockStyle): string {
    const code = lines.map((tokens) => lineHtml(tokens, inheritedStyle)).join('\n');
    return `<pre class="shiki ${escapeHtml(themeName)}" style="${escapeHtml(rootStyle)}" tabindex="0"><code>${code}</code></pre>`;
}
