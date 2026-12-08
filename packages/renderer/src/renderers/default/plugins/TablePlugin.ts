import {RendererPlugin} from './RendererPlugin';

const WRAPPER_OPEN = '<div  style="overflow-x: auto; width: 100%; display: block;">';
const WRAPPER_CLOSE = '</div>';

/**
 * Start and end tags of tables. The input is sanitizer output, where `<` in text and attribute
 * values is escaped, so every match is a real tag. A new regex per call: a global one keeps `lastIndex`.
 */
const tableTagPattern = (): RegExp => /<(\/?)table(?=[\s/>])[^>]*>/gi;

/**
 * Plugin that handles table rendering by wrapping tables in a scrollable container.
 * This ensures tables are responsive and don't break the layout on small screens.
 */
export class TablePlugin implements RendererPlugin {
    /** Unique identifier for the plugin */
    name = 'table-plugin';

    /**
     * Wraps every top-level table of the rendered HTML in a scrollable div. A table nested in
     * another stays unwrapped inside its cell, so a wrapper always closes after the end tag of the
     * table it opened before. A table left without an end tag stays unwrapped.
     * @param text - The HTML text containing table elements
     * @returns The processed HTML text with top-level tables wrapped in scrollable divs
     */
    postProcess(text: string): string {
        let output = '';
        let copiedUpTo = 0;
        let depth = 0;
        let topLevelStart = 0;
        const pattern = tableTagPattern();
        for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
            if (!match[1]) {
                if (depth === 0) topLevelStart = match.index;
                depth++;
            } else if (depth > 0) {
                depth--;
                if (depth === 0) {
                    const tableEnd = pattern.lastIndex;
                    output += text.slice(copiedUpTo, topLevelStart) + WRAPPER_OPEN + text.slice(topLevelStart, tableEnd) + WRAPPER_CLOSE;
                    copiedUpTo = tableEnd;
                }
            }
        }
        return output + text.slice(copiedUpTo);
    }
}
