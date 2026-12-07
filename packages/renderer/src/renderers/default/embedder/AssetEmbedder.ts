import ow from 'ow';
import {LocalizationOptions} from '../Localization';
import {AbstractEmbedder} from './embedders/AbstractEmbedder';
import {InstagramEmbedder} from './embedders/InstagramEmbedder';
import {SpotifyEmbedder} from './embedders/SpotifyEmbedder';
import {ThreeSpeakEmbedder} from './embedders/ThreeSpeakEmbedder';
import {TwitchEmbedder} from './embedders/TwitchEmbedder';
import {TwitterEmbedder} from './embedders/TwitterEmbedder';
import {VimeoEmbedder} from './embedders/VimeoEmbedder';
import {YoutubeEmbedder} from './embedders/YoutubeEmbedder';

export class AssetEmbedder {
    private readonly options: AssetEmbedderOptions;
    private readonly localization: LocalizationOptions;
    private readonly embedders: AbstractEmbedder[];
    /** Random per document: only markers carrying it are expanded (see AbstractEmbedder) */
    private markerToken = '';

    public constructor(options: AssetEmbedderOptions, localization: LocalizationOptions) {
        AssetEmbedder.validate(options);
        this.options = options;
        this.localization = localization;
        this.embedders = [
            //
            new YoutubeEmbedder(),
            new VimeoEmbedder(),
            new TwitchEmbedder(options),
            new SpotifyEmbedder(),
            new ThreeSpeakEmbedder(),
            new InstagramEmbedder(),
            new TwitterEmbedder()
        ];
    }

    public static validate(o: AssetEmbedderOptions) {
        ow(o, 'AssetEmbedderOptions', ow.object);
        ow(o.ipfsPrefix, 'AssetEmbedderOptions.ipfsPrefix', ow.optional.string);
        ow(o.width, 'AssetEmbedderOptions.width', ow.number.integer.positive);
        ow(o.height, 'AssetEmbedderOptions.height', ow.number.integer.positive);
        ow(o.hideImages, 'AssetEmbedderOptions.hideImages', ow.boolean);
        ow(o.baseUrl, 'AssetEmbedderOptions.baseUrl', ow.string.nonEmpty);
        ow(o.imageProxyFn, 'AssetEmbedderOptions.imageProxyFn', ow.function);
        ow(o.hashtagUrlFn, 'AssetEmbedderOptions.hashtagUrlFn', ow.function);
        ow(o.usertagUrlFn, 'AssetEmbedderOptions.usertagUrlFn', ow.function);
    }

    /**
     * Starts a new document: embed markers written from now on carry a fresh random token, and
     * insertAssets expands only those. Text that merely looks like a marker stays text.
     */
    public startDocument(): void {
        const bytes = new Uint8Array(12);
        globalThis.crypto.getRandomValues(bytes);
        this.markerToken = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    }

    /**
     * Processes the input string and embeds media assets like videos, music, etc.
     * Uses the configured width and height from the embedder options.
     *
     * @param input - The input string containing URLs or markdown content to process
     * @returns The processed string with embedded media assets replacing the original URLs
     */
    public insertAssets(input: string): string {
        const size = {
            width: this.options.width,
            height: this.options.height
        };
        return this.insertMarkedEmbedsToRenderedOutput(input, size);
    }

    /**
     * Processes input text that contains embed markers and replaces them with actual embedded content.
     * This method is typically used after initial markdown rendering to handle any special embed markers.
     *
     * @param input - The input string containing embed markers to be processed
     * @param size - Object containing width and height dimensions for the embedded content
     * @param size.width - The width to use for embedded content
     * @param size.height - The height to use for embedded content
     * @returns The processed string with embed markers replaced by actual embedded content
     */
    public insertMarkedEmbedsToRenderedOutput(input: string, size: {width: number; height: number}): string {
        return AbstractEmbedder.insertAllEmbeds(this.embedders, input, size, this.markerToken);
    }

    public processTextNodeAndInsertEmbeds(node: HTMLObjectElement): {links: string[]; images: string[]} {
        const out: {links: string[]; images: string[]} = {links: [], images: []};

        for (const embedder of this.embedders) {
            const metadata = embedder.getEmbedMetadata(node);
            if (metadata) {
                node.data = node.data.replace(metadata.url, AbstractEmbedder.getEmbedMarker(metadata.id, embedder.type, this.markerToken));
                if (metadata.image) out.images.push(metadata.image);
                if (metadata.link) out.links.push(metadata.link);
            }
        }
        return out;
    }
}

export interface AssetEmbedderOptions {
    ipfsPrefix?: string;
    width: number;
    height: number;
    hideImages: boolean;
    /** Render every link as plain text (content of accounts listed as compromised) */
    disableLinks?: boolean;
    baseUrl: string;
    imageProxyFn: (url: string) => string;
    hashtagUrlFn: (hashtag: string) => string;
    usertagUrlFn: (account: string) => string;
}
