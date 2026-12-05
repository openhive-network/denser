import {Log} from '../../../../Log';
import {AbstractEmbedder, EmbedMetadata} from './AbstractEmbedder';

export class ThreeSpeakEmbedder extends AbstractEmbedder {
    public type = '3speak';

    /**
     * Matches 3Speak video URLs.
     * Video IDs are in format: username/permlink (Hive account format)
     * - Username: lowercase alphanumeric, dots, dashes (2-16 chars)
     * - Permlink: lowercase alphanumeric, dashes
     *
     * An optional subdomain (e.g. `play.3speak.tv`) is allowed so the WHOLE URL is
     * captured. Without it the match started at `3speak.tv`, leaving `https://play.`
     * behind and splitting the link into two parts (issue #922).
     */
    private static readonly coreRegex = /3[sS]peak\.(?:tv|online|co)\/(?:watch|embed)\?v=([a-z0-9][a-z0-9.-]{1,15}\/[a-z0-9][a-z0-9-]*)/;

    /**
     * The match of
     *   /(?:https?:\/\/)?(?:[a-z0-9-]+\.)?3[sS]peak\.(?:tv|online|co)\/(?:watch|embed)\?v=(<id>)/
     * in `text`, found without that expression: its optional subdomain made the search retry from
     * every character of a long word (quadratic time on any long run of letters, digits or dashes).
     * Here the fixed part is found first and the optional subdomain and scheme are read backwards.
     */
    private static matchLink(text: string): {url: string; id: string} | undefined {
        const core = ThreeSpeakEmbedder.coreRegex.exec(text);
        if (!core) {
            return undefined;
        }
        let start = core.index;
        if (start > 0 && text.charCodeAt(start - 1) === 0x2e /* . */) {
            let label = start - 1;
            while (label > 0 && ThreeSpeakEmbedder.isLabelChar(text.charCodeAt(label - 1))) {
                label--;
            }
            if (label < start - 1) {
                start = label;
            }
        }
        if (start >= 8 && text.startsWith('https://', start - 8)) {
            start -= 8;
        } else if (start >= 7 && text.startsWith('http://', start - 7)) {
            start -= 7;
        }
        return {url: text.slice(start, core.index + core[0].length), id: core[1]};
    }

    /** [a-z0-9-] */
    private static isLabelChar(code: number): boolean {
        return (code >= 0x61 && code <= 0x7a) || (code >= 0x30 && code <= 0x39) || code === 0x2d;
    }

    public getEmbedMetadata(input: string | HTMLObjectElement): EmbedMetadata | undefined {
        const url = typeof input === 'string' ? input : input.data;
        try {
            // Clean the URL by trimming whitespace and removing leading newlines
            const cleanUrl = url.trim().replace(/^\n+/, '');

            // Check if this contains a 3speak URL
            const match = ThreeSpeakEmbedder.matchLink(cleanUrl);
            if (match) {
                return match;
            }
        } catch (error) {
            Log.log().error(error);
        }
        return undefined;
    }

    public processEmbed(id: string, size: {width: number; height: number}): string {
        // Privacy facade: render a lightweight branded placeholder and emit NO third-party
        // request here. The play.3speak.tv player iframe (watch?mode=iframe&layout=desktop,
        // issue #922) is built and injected only when the reader clicks play
        // (see rendererContainer). A reader who scrolls past never contacts 3Speak. See #934.
        // No thumbnail is fetched: 3Speak exposes no deterministic per-video thumbnail URL,
        // so a generic placeholder is used rather than leaking a request to derive one.
        return `<div class="threeSpeakWrapper videoWrapper"><div class="threespeak-facade embed-facade" data-embed="threespeak" data-threespeak-id="${id}" data-width="${size.width}" data-height="${size.height}"><span class="embed-facade-label">3Speak</span><button class="embed-play-btn" aria-label="Play video"></button></div></div>`;
    }
}
