/**
 * SECURITY-CRITICAL: embed markers are expanded AFTER the sanitizer, on its output string.
 *
 * A marker is `~~~ embed:<token> <id> <type> ~~~`:
 * - <token> is random per rendered document (AssetEmbedder.startDocument). Text an author writes
 *   never carries it, so only markers the renderer itself put into a text node are candidates.
 * - <id> is limited to [\w/?=.-]: no character that could leave an HTML attribute.
 * - <type> is a provider name ([a-z0-9]+) and must be a known embedder's type. It must never be
 *   free text: the old `[^ ]*` let a "type" run through the closing quote and `>` of a tag, and the
 *   whole match was then removed from the sanitized HTML (attribute injection).
 *
 * insertAllEmbeds also expands a marker only where it stands in text. Whatever is not a complete,
 * known marker in text stays in the output exactly as it was: nothing is ever removed.
 *
 * DO NOT loosen these patterns without security review.
 * See: Issue #802, MR #815, MR #816 for security testing context.
 */
const EMBED_MARKER_START = '~~~ embed:';
const SAFE_EMBED_ID_PATTERN = /^([\w/?=.-]+) ([a-z0-9]+) ~~~/;

export abstract class AbstractEmbedder {
    public abstract type: string;

    /**
     * Extracts metadata from an HTML object element that represents an embed.
     * This method should analyze the provided element and return the necessary
     * information to create an embed marker and process the embed later.
     *
     * @param textNode - The HTML object element containing embed information
     * @returns EmbedMetadata object containing id, url, and optional image/link,
     *          or undefined if the element is not a valid embed for this embedder
     */
    public abstract getEmbedMetadata(textNode: HTMLObjectElement): EmbedMetadata | undefined;

    /**
     * Process an embed with the given ID and size constraints.
     * This method should be implemented by concrete embedders to handle their specific embed types.
     *
     * @param id - The unique identifier of the embed to process
     * @param size - Object containing width and height dimensions for the embed
     * @returns HTML string representation of the processed embed
     */
    public abstract processEmbed(id: string, size: {width: number; height: number}): string;

    /**
     * Creates a standardized embed marker string for a given embed ID and type.
     * These markers are used to identify where embeds should be inserted in the text.
     *
     * @param id - The unique identifier for the embed
     * @param type - The type of embed (e.g., 'youtube', 'vimeo', etc.)
     * @returns A formatted string in the format "~~~ embed:${id} ${type} ~~~"
     */
    public static getEmbedMarker(id: string, type: string, token: string) {
        return `${EMBED_MARKER_START}${token} ${id} ${type} ~~~`;
    }

    /**
     * Process and insert all embeds found in the input text using the provided embedders.
     * Looks for embed markers in the format "~~~ embed:${id} ${type} ~~~" and replaces them
     * with the processed embed content.
     *
     * @param embedders - Array of embedder instances that can process different types of embeds
     * @param input - The input text containing embed markers
     * @param size - Object containing width and height dimensions for the embed
     * @returns The text with all embed markers replaced with their processed content
     */
    public static insertAllEmbeds(embedders: AbstractEmbedder[], input: string, size: {width: number; height: number}, token: string): string {
        if (!token) {
            return input;
        }
        const markerStart = `${EMBED_MARKER_START}${token} `;
        const pieces = input.split(markerStart);
        const out = [pieces[0]];
        // The sanitizer escapes `<` and `>` in text and in attribute values, so in its output a raw
        // `<` or `>` is always a tag delimiter: the output so far ends inside a tag exactly when its
        // last `<` comes after its last `>`.
        let insideTag = AbstractEmbedder.endsInsideTag(pieces[0], false);

        for (let i = 1; i < pieces.length; i++) {
            const piece = pieces[i];
            const match = insideTag ? null : piece.match(SAFE_EMBED_ID_PATTERN);
            const embedder = match ? embedders.find((e) => e.type === match[2]) : undefined;
            if (match && embedder) {
                out.push(embedder.processEmbed(match[1], size));
                const rest = piece.substring(match[0].length);
                out.push(rest);
                insideTag = AbstractEmbedder.endsInsideTag(rest, false);
            } else {
                // Not a marker to expand (inside a tag, malformed, unknown type): keep it as text.
                out.push(markerStart, piece);
                insideTag = AbstractEmbedder.endsInsideTag(piece, insideTag);
            }
        }
        return out.join('');
    }

    /** Whether text that continues after `html` is inside a tag, given whether `html` started inside one. */
    private static endsInsideTag(html: string, startedInside: boolean): boolean {
        const lastOpen = html.lastIndexOf('<');
        const lastClose = html.lastIndexOf('>');
        if (lastOpen === -1 && lastClose === -1) {
            return startedInside;
        }
        return lastOpen > lastClose;
    }
}

export interface EmbedMetadata {
    /** The ID of the embed which will be used later on to convert it into rich embed */
    id: string;
    /** The URL from which the embed takes its source */
    url: string;
    /** Optional image to be used as a thumbnail */
    image?: string;
    /** Optional link detected */
    link?: string;
}
