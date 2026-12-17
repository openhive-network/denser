/**
 * This file is based on https://github.com/openhive-network/condenser/blob/master/src/app/utils/SanitizeConfig.js
 */
import ow from 'ow';
import sanitize from 'sanitize-html';
import {Log} from '../../../Log';
import {Localization, LocalizationOptions} from '../Localization';
import {StaticConfig} from '../StaticConfig';

export class TagTransformingSanitizer {
    private options: TagsSanitizerOptions;
    private localization: LocalizationOptions;
    private sanitizationErrors: string[] = [];
    private currentPostContext?: PostContext;
    private currentImageHints: ReadonlyMap<string, RenderedImageHints> = new Map();

    public constructor(options: TagsSanitizerOptions, localization: LocalizationOptions) {
        this.validate(options);
        Localization.validate(localization);

        this.localization = localization;
        this.options = options;
    }

    /**
     * Sanitizes HTML content by removing unsafe tags and attributes while transforming allowed tags according to configuration.
     * Uses the sanitize-html library with custom configuration for tag transformation.
     *
     * @param text - The HTML content to sanitize
     * @param postContext - Optional context about the post being rendered (for logging)
     * @param imageHints - The responsive sources and loading priority the renderer built, keyed by
     *   the image's `src`. An image's `srcset`, `sizes` and eager loading come only from here.
     * @returns A sanitized version of the HTML content with transformed tags and removed unsafe content
     */
    public sanitize(text: string, postContext?: PostContext, imageHints?: ReadonlyMap<string, RenderedImageHints>): string {
        this.currentPostContext = postContext;
        this.currentImageHints = imageHints ?? new Map();
        return sanitize(text, this.generateSanitizeConfig());
    }

    private formatPostContext(): string {
        if (!this.currentPostContext) return '';
        const { author, permlink } = this.currentPostContext;
        if (author && permlink) return ` in @${author}/${permlink}`;
        if (author) return ` by @${author}`;
        return '';
    }

    public getErrors(): string[] {
        return this.sanitizationErrors;
    }

    /**
     * Generates configuration for the sanitize-html library.
     *
     * @returns Configuration object for sanitize-html containing:
     * - Allowed HTML tags
     * - Allowed attributes for specific tags
     * - Allowed URL schemes
     * - Tag transformation rules for iframe, img, div, td, th, and a tags
     *
     * The configuration ensures:
     * - iframes are only allowed from whitelisted sources
     * - images are properly handled based on noImage setting
     * - div classes are restricted to a whitelist
     * - table cell alignment is preserved when valid
     * - links are processed for safety with optional nofollow and target attributes
     */
    private generateSanitizeConfig(): sanitize.IOptions {
        return {
            allowedTags: StaticConfig.sanitization.allowedTags,

            // SEE https://www.owasp.org/index.php/XSS_Filter_Evasion_Cheat_Sheet
            allowedAttributes: {
                // "src" MUST pass a whitelist (below)
                iframe: [
                    'src',
                    'width',
                    'height',
                    'frameborder',
                    'allowfullscreen',
                    'webkitallowfullscreen',
                    'mozallowfullscreen',
                    'sandbox',
                    'referrerpolicy',
                    'loading'
                ],

                // class attribute is strictly whitelisted (below)
                // and title is only set in the case of a phishing warning
                div: ['class', 'title', 'dir'],

                // style is subject to attack, filtering more below
                td: ['style', 'dir'],
                th: ['style', 'dir'],
                img: ['src', 'srcset', 'sizes', 'alt', 'loading', 'fetchpriority', 'decoding'],

                // title is only set in the case of an external link warning
                a: ['href', 'rel', 'title', 'class', 'target', 'id', 'dir'],

                // start attribute allows ordered lists to continue numbering after interruption
                ol: ['start', 'dir'],

                // dir is never the author's: always "auto" (below)
                ul: ['dir'],
                blockquote: ['dir'],
                table: ['dir'],
                p: ['dir'],
                h1: ['dir'],
                h2: ['dir'],
                h3: ['dir'],
                h4: ['dir'],
                h5: ['dir'],
                h6: ['dir'],
                li: ['dir'],
                center: ['dir'],
                details: ['dir'],
                summary: ['dir'],

                // language of a fenced code block, restricted to ^language-X$ (below)
                code: ['class']
            },
            allowedSchemes: ['http', 'https', 'hive'],
            transformTags: {
                iframe: (tagName: string, attributes: sanitize.Attributes) => {
                    const srcAtty = attributes.src;
                    for (const item of StaticConfig.sanitization.iframeWhitelist) {
                        if (item.re.test(srcAtty)) {
                            const src = typeof item.fn === 'function' ? item.fn(srcAtty) : srcAtty;
                            if (!src) {
                                break;
                            }
                            const iframeToBeReturned: sanitize.Tag = {
                                tagName: 'iframe',
                                attribs: {
                                    src,
                                    width: this.options.iframeWidth + '',
                                    height: this.options.iframeHeight + '',
                                    // some of there are deprecated but required for some embeds
                                    frameborder: '0',
                                    allowfullscreen: 'allowfullscreen',
                                    webkitallowfullscreen: 'webkitallowfullscreen',
                                    mozallowfullscreen: 'mozallowfullscreen',
                                    // Hardening (issue #934), forced values - author-supplied
                                    // sandbox/referrerpolicy are overwritten, never widened:
                                    // no top-navigation, origin-only referrer, lazy load.
                                    sandbox: 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox',
                                    referrerpolicy: 'origin',
                                    loading: 'lazy'
                                }
                            };
                            return iframeToBeReturned;
                        }
                    }
                    Log.log().warn(`Blocked iframe (not whitelisted)${this.formatPostContext()}: src="${srcAtty || '(empty)'}"`);
                    this.sanitizationErrors.push('Invalid iframe URL: ' + srcAtty);

                    const retTag: sanitize.Tag = {tagName: 'div', text: `(Unsupported ${srcAtty})`, attribs: {}};
                    return retTag;
                },
                img: (tagName, attribs) => {
                    if (this.options.noImage) {
                        const retTagOnImagesNotAllowed: sanitize.Tag = {
                            tagName: 'div',
                            text: this.localization.noImage,
                            attribs: {}
                        };
                        return retTagOnImagesNotAllowed;
                    }
                    // See https://github.com/punkave/sanitize-html/issues/117
                    const {src, alt} = attribs;
                    // eslint-disable-next-line security/detect-unsafe-regex
                    if (!/^(https?:)?\/\//i.test(src)) {
                        Log.log().warn(`Blocked image (invalid src)${this.formatPostContext()}: src="${src || '(empty)'}"`);
                        this.sanitizationErrors.push('An image in this post did not save properly.');
                        const retTagOnNoUrl: sanitize.Tag = {
                            tagName: 'img',
                            attribs: {src: 'brokenimg.jpg'}
                        };
                        return retTagOnNoUrl;
                    }

                    const atts: sanitize.Attributes = {};
                    atts.src = src.replace(/^http:\/\//i, '//'); // replace http:// with // to force https when needed
                    // srcset/sizes are set by HtmlDOMParser from the image proxy, never taken from the author
                    const hints = this.currentImageHints.get(src);
                    if (hints?.srcset) {
                        atts.srcset = hints.srcset;
                    }
                    if (hints?.srcset && hints.sizes) {
                        atts.sizes = hints.sizes;
                    }
                    if (alt && alt !== '') {
                        atts.alt = alt;
                    }
                    // Lazy-load off-screen images to reduce layout shifts during scroll sync
                    // and avoid blocking the main thread with eager decoding of large images.
                    // Only the LCP candidate HtmlDOMParser prioritizes loads eagerly.
                    if (hints?.prioritized) {
                        atts.loading = 'eager';
                        atts.fetchpriority = 'high';
                    } else {
                        atts.loading = 'lazy';
                    }
                    atts.decoding = 'async';
                    const retTag: sanitize.Tag = {tagName, attribs: atts};
                    return retTag;
                },
                // A block's direction follows its own text, not the reader's UI direction: a list's marker
                // side, a quote's border, a table's column order and the alignment of every line of a
                // paragraph, line breaks included. CSS cannot take the direction of a box from its content
                // (unicode-bidi: plaintext decides it per line), dir="auto" can.
                ol: (tagName, attribs) => {
                    const attys: sanitize.Attributes = {dir: 'auto'};
                    if (attribs.start) {
                        attys.start = attribs.start;
                    }
                    const retTag: sanitize.Tag = {tagName, attribs: attys};
                    return retTag;
                },
                ul: contentDirectedTag,
                blockquote: contentDirectedTag,
                table: contentDirectedTag,
                p: contentDirectedTag,
                h1: contentDirectedTag,
                h2: contentDirectedTag,
                h3: contentDirectedTag,
                h4: contentDirectedTag,
                h5: contentDirectedTag,
                h6: contentDirectedTag,
                li: contentDirectedTag,
                center: contentDirectedTag,
                details: contentDirectedTag,
                summary: contentDirectedTag,
                code: (tagName, attribs) => {
                    const attys: sanitize.Attributes = {};
                    const klass = attribs.class || '';
                    if (/^language-[a-z0-9_+-]{1,30}$/i.test(klass)) {
                        attys.class = klass.toLowerCase();
                    }
                    const retTag: sanitize.Tag = {tagName, attribs: attys};
                    return retTag;
                },
                div: (tagName, attribs) => {
                    const attys: sanitize.Attributes = {};
                    const classWhitelist = ['pull-right', 'pull-left', 'pull-columns', 'text-justify', 'text-rtl', 'text-center', 'text-right', 'videoWrapper', 'phishy'];
                    const validClass = classWhitelist.find((e) => attribs.class === e);
                    if (validClass) {
                        attys.class = validClass;
                    }
                    if (validClass === 'phishy' && attribs.title === this.localization.phishingWarning) {
                        attys.title = attribs.title;
                    }
                    // .text-rtl is the author's explicit direction (globals.css)
                    if (validClass !== 'text-rtl') {
                        attys.dir = 'auto';
                    }
                    const retTag: sanitize.Tag = {
                        tagName,
                        attribs: attys
                    };
                    return retTag;
                },
                td: (tagName, attribs) => {
                    const attys: sanitize.Attributes = {dir: 'auto'};
                    if (attribs.style === 'text-align:right') {
                        attys.style = 'text-align:right';
                    }
                    if (attribs.style === 'text-align:center') {
                        attys.style = 'text-align:center';
                    }
                    const retTag: sanitize.Tag = {
                        tagName,
                        attribs: attys
                    };
                    return retTag;
                },
                th: (tagName, attribs) => {
                    const attys: sanitize.Attributes = {dir: 'auto'};
                    if (attribs.style === 'text-align:right') {
                        attys.style = 'text-align:right';
                    }
                    if (attribs.style === 'text-align:center') {
                        attys.style = 'text-align:center';
                    }
                    const retTag: sanitize.Tag = {
                        tagName,
                        attribs: attys
                    };
                    return retTag;
                },
                a: (tagName, attribs) => {
                    // Every link is isolated in its own text's direction, never one the author picks: a
                    // URL as link text starts with a Latin letter, so its trailing "/", "?" or ")" stays
                    // at its end in a right-to-left block, and an Arabic link text keeps reading RTL.
                    const attys: sanitize.Attributes = {...attribs, dir: 'auto'};
                    let {href} = attribs;
                    if (href) {
                        href = href.trim();
                        attys.href = href;
                    }
                    // The last check of every link that is written. A link the link rules refuse is
                    // turned into text before the sanitizer runs; one that reaches this point some
                    // other way keeps its text and its isolation, and loses everything else.
                    if (href && this.options.isLinkAllowedFn && !this.options.isLinkAllowedFn(href)) {
                        const retTagOnRefusedLink: sanitize.Tag = {tagName, attribs: {dir: 'auto'}};
                        return retTagOnRefusedLink;
                    }
                    if (href && !this.options.isLinkSafeFn(href)) {
                        attys.rel = this.options.addNofollowToLinks ? 'nofollow noopener' : 'noopener';
                        // attys.title = this.localization.phishingWarning;
                        attys.target = this.options.addTargetBlankToLinks ? '_blank' : '_self';
                    } else {
                        // A link that stays on the site (or has no href) keeps no author-written rel:
                        // rel="opener" would hand the opened page this tab. target only as _blank.
                        delete attys.rel;
                        if (attys.target === '_blank') {
                            attys.rel = 'noopener';
                        } else {
                            delete attys.target;
                        }
                    }
                    if (href && this.options.addExternalCssClassToMatchingLinksFn(href)) {
                        attys.class = this.options.cssClassForExternalLinks ? this.options.cssClassForExternalLinks : '';
                    } else {
                        attys.class = this.options.cssClassForInternalLinks ? this.options.cssClassForInternalLinks : '';
                    }
                    const retTag: sanitize.Tag = {
                        tagName,
                        attribs: attys
                    };
                    return retTag;
                }
            }
        };
    }
    private validate(o: TagsSanitizerOptions) {
        ow(o, 'TagsSanitizerOptions', ow.object);
        ow(o.iframeWidth, 'TagsSanitizerOptions.iframeWidth', ow.number.integer.positive);
        ow(o.iframeHeight, 'TagsSanitizerOptions.iframeHeight', ow.number.integer.positive);
        ow(o.addNofollowToLinks, 'TagsSanitizerOptions.addNofollowToLinks', ow.boolean);
        ow(o.addTargetBlankToLinks, 'TagsSanitizerOptions.addTargetBlankToLinks', ow.optional.boolean);
        ow(o.cssClassForInternalLinks, 'TagsSanitizerOptions.cssClassForInternalLinks', ow.optional.string);
        ow(o.cssClassForExternalLinks, 'TagsSanitizerOptions.cssClassForExternalLinks', ow.optional.string);
        ow(o.noImage, 'TagsSanitizerOptions.noImage', ow.boolean);
        ow(o.isLinkSafeFn, 'TagsSanitizerOptions.isLinkSafeFn', ow.function);
        ow(o.isLinkAllowedFn, 'TagsSanitizerOptions.isLinkAllowedFn', ow.optional.function);
        ow(o.addExternalCssClassToMatchingLinksFn, 'TagsSanitizerOptions.addExternalCssClassToMatchingLinksFn', ow.function);
    }
}
function contentDirectedTag(tagName: string): sanitize.Tag {
    return {tagName, attribs: {dir: 'auto'}};
}

export interface TagsSanitizerOptions {
    iframeWidth: number;
    iframeHeight: number;
    addNofollowToLinks: boolean;
    addTargetBlankToLinks?: boolean;
    cssClassForInternalLinks?: string;
    cssClassForExternalLinks?: string;
    noImage: boolean;
    isLinkSafeFn: (url: string) => boolean;
    isLinkAllowedFn?: (url: string) => boolean;
    addExternalCssClassToMatchingLinksFn: (url: string) => boolean;
}

/** What HtmlDOMParser set on an image it proxied: the only source of its responsive and priority attributes */
export interface RenderedImageHints {
    srcset?: string;
    sizes?: string;
    prioritized: boolean;
}

export interface PostContext {
    author?: string;
    permlink?: string;
}
