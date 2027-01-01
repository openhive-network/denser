/**
 * Based on: https://github.com/openhive-network/condenser/blob/master/src/shared/HtmlReady.js
 */

import * as xmldom from '@xmldom/xmldom';
import ow from 'ow';
import ChainedError from 'typescript-chained-error';
import {Log} from '../../../Log';
import {LinkSanitizer} from '../../../security/LinkSanitizer';
import {Localization, LocalizationOptions} from '../Localization';
import type {RenderedImageHints} from '../sanitization/TagTransformingSanitizer';
import {AssetEmbedder, AssetEmbedderOptions} from './AssetEmbedder';
import {YoutubeEmbedder} from './embedders/YoutubeEmbedder';
import {AccountNameValidator} from './utils/AccountNameValidator';
import linksRe, {isLocalUrl, any as linksAny} from './utils/Links';

const LITE_DID_PREFIX = 'did:lite:';
// @hiveio/lite-account's LITE_NAME_PATTERN (isValidLiteName).
const LITE_NAME_PATTERN = /^(?=.{3,16}$)[a-z][a-z0-9-]+[a-z0-9](\.[a-z][a-z0-9-]+[a-z0-9])*$/;

/**
 * Deepest element nesting that is rendered. The tree walk, xmldom's serializer and its element
 * lookups recurse once per level, so a body of a few thousand nested tags overflowed the stack: the
 * server at about 6000 levels, Chromium at 3000 (measured 2026-12-05). A tag that is opened again
 * instead of closed nests in xmldom's tree, so sloppy real posts do get deep: the deepest of 1182
 * sampled bodies was between 65 and 128 levels. The limit sits well between the two.
 */
const MAX_NESTING_DEPTH = 1000;

/**
 * An iframe element that stands inside this many other iframe elements is still walked, so its links
 * and images are checked and its source is reported, but it is not copied into a wrapper of its own.
 * The copy serializes and parses the whole subtree again, so a chain of several hundred nested iframe
 * elements took many seconds (quadratic time). A browser shows nothing of what stands inside an iframe
 * element, and the first levels are wrapped as before.
 */
const MAX_WRAPPED_IFRAME_NESTING = 3;

/** Longest plain-text URL that is shown as an image (see linkify) */
const MAX_LINKIFIED_IMAGE_URL_LENGTH = 2048;

export class HtmlDOMParser {
    private options: HtmlDOMParserOptions;
    private localization: LocalizationOptions;
    private linkSanitizer: LinkSanitizer;
    public embedder: AssetEmbedder;

    private domParser = new xmldom.DOMParser({
        errorHandler: {
            warning: () => {
                /* */
            },
            error: () => {
                /* */
            }
        }
    });
    private xmlSerializer = new xmldom.XMLSerializer();
    private state: State;
    private imageHints = new Map<string, RenderedImageHints>();
    private mutate = true;
    private parsedDocument: Document | undefined = undefined;
    // above 0 while the content of an iframe element is walked
    private iframeDepth = 0;
    private dropUnescapedNodes = true;

    public constructor(options: HtmlDOMParserOptions, localization: LocalizationOptions = Localization.DEFAULT) {
        HtmlDOMParser.validate(options);
        Localization.validate(localization);
        this.options = options;
        this.localization = localization;
        this.linkSanitizer = new LinkSanitizer({
            baseUrl: this.options.baseUrl,
            disableLinks: this.options.disableLinks
        });

        this.embedder = new AssetEmbedder(
            {
                ipfsPrefix: this.options.ipfsPrefix,
                width: this.options.width,
                height: this.options.height,
                hideImages: this.options.hideImages,
                imageProxyFn: this.options.imageProxyFn,
                hashtagUrlFn: this.options.hashtagUrlFn,
                usertagUrlFn: this.options.usertagUrlFn,
                baseUrl: this.options.baseUrl
            },
            localization
        );

        this.state = {
            hashtags: new Set(),
            usertags: new Set(),
            htmltags: new Set(),
            images: new Set(),
            links: new Set()
        };
    }

    public setMutateEnabled(mutate: boolean): HtmlDOMParser {
        this.mutate = mutate;
        return this;
    }

    /**
     * Whether the tree walk drops what xmldom writes back unescaped (see UNESCAPED_NODE_TYPES and
     * emptyScriptText). On by default. A renderer that does not run the sanitizer on the result
     * turns it off: no second parser reads the result then, and SecurityChecker reports its script tags.
     */
    public setDropUnescapedNodes(drop: boolean): HtmlDOMParser {
        this.dropUnescapedNodes = drop;
        return this;
    }

    /**
     * Parses HTML content and processes it for embedded content, links, images, and tags.
     *
     * @param html - The HTML string to parse
     * @returns The current HtmlDOMParser instance for method chaining
     * @throws {HtmlDOMParserError} When parsing fails
     *
     * @example
     * const parser = new HtmlDOMParser(options);
     * parser.parse('<p>Hello <a href="https://example.com">world</a></p>');
     */
    public parse(html: string): HtmlDOMParser {
        // Reset state for each parse call to prevent memory leaks when parser is reused.
        // This matches the original condenser behavior where fresh state is created per call.
        this.state = {
            hashtags: new Set(),
            usertags: new Set(),
            htmltags: new Set(),
            images: new Set(),
            links: new Set()
        };
        this.imageHints = new Map();

        this.embedder.startDocument();

        try {
            const doc: Document = this.domParser.parseFromString(removeXmlOnlyMarkup(preprocessHtml(html)), 'text/html');
            this.traverseDOMNode(doc);
            if (this.mutate) this.postprocessDOM(doc);

            this.parsedDocument = doc;
        } catch (error) {
            throw new HtmlDOMParserError('Parsing error', error as Error);
        }
        return this;
    }

    public getState(): State {
        if (!this.parsedDocument) throw new HtmlDOMParserError('Html has not been parsed yet');
        return this.state;
    }

    /** The responsive sources and loading priority set on each proxied image, keyed by its final `src` */
    public getImageHints(): ReadonlyMap<string, RenderedImageHints> {
        return this.imageHints;
    }

    public getParsedDocument(): Document {
        if (!this.parsedDocument) throw new HtmlDOMParserError('Html has not been parsed yet');
        return this.parsedDocument;
    }

    public getParsedDocumentAsString(): string {
        return this.xmlSerializer.serializeToString(this.getParsedDocument());
    }

    /**
     * Recursively traverses the DOM tree and processes nodes based on their types.
     *
     * This method performs the following operations:
     * - Collects HTML tags encountered during traversal
     * - Processes special tags (img, iframe, a) and text nodes
     * - Updates the parser's state with found tags, links, and images
     * - Applies mutations to the DOM if mutation is enabled
     *
     * @param node - The DOM node to traverse (Document or ChildNode)
     * @param depth - The current depth in the DOM tree (used for recursion)
     * @private
     */
    private traverseDOMNode(node: Document | ChildNode, depth = 0) {
        if (!node || !node.childNodes) {
            return;
        }
        if (depth > MAX_NESTING_DEPTH) {
            throw new HtmlDOMParserError(`Elements are nested deeper than ${MAX_NESTING_DEPTH} levels`);
        }

        Array.from(node.childNodes).forEach((child) => {
            if (this.dropUnescapedNodes && UNESCAPED_NODE_TYPES.includes(child.nodeType)) {
                node.removeChild(child);
                return;
            }

            const tag = (child as any).tagName ? (child as any).tagName.toLowerCase() : null;
            if (tag) {
                this.state.htmltags.add(tag);
                // The sanitizer reads `HREF` and `SRC` as `href` and `src`: so must the checks below.
                lowercaseAttributeNames(child as Element);
            }

            if (IMAGE_TAG_NAMES.includes(tag)) {
                this.processImgTag(child as HTMLObjectElement);
            } else if (tag === 'iframe') {
                // processIframeTag replaces the iframe by a copy. Its content is walked first, so
                // that the copy holds only links and images the checks have seen.
                this.iframeDepth++;
                try {
                    this.traverseDOMNode(child, depth + 1);
                } finally {
                    this.iframeDepth--;
                }
                this.processIframeTag(child as HTMLObjectElement, this.iframeDepth < MAX_WRAPPED_IFRAME_NESTING);
                return;
            } else if (tag === 'a') {
                this.processLinkTag(child as HTMLObjectElement);
            } else if (tag === 'script' && this.dropUnescapedNodes) {
                emptyScriptText(child as Element);
            } else if (child.nodeName === '#text') {
                this.processTextNode(child as HTMLObjectElement);
            }

            this.traverseDOMNode(child, depth + 1);
        });
    }

    /**
     * Processes an anchor tag in the DOM, handling link sanitization and phishing protection.
     *
     * This method:
     * - Extracts the href URL from the anchor tag
     * - Adds the URL to the state's links collection
     * - If mutation is enabled:
     *   - Sanitizes the link to protect against phishing attempts
     *   - For potentially dangerous links:
     *     - Replaces the anchor with a div containing phishing warning
     *     - Adds 'phishy' class and warning title
     *   - For safe links:
     *     - Updates the href attribute with the sanitized URL
     *
     * @param child - The anchor element to process
     * @private
     *
     * @example
     * // Safe link:
     * // Input:  <a href="http://example.com">Link</a>
     * // Output: <a href="http://example.com">Link</a>
     *
     * // Suspicious link:
     * // Input:  <a href="http://suspicious-site.com">Link</a>
     * // Output: <div class="phishy" title="[phishing warning]">Link / http://suspicious-site.com</div>
     */
    private processLinkTag(child: HTMLObjectElement) {
        const parent = child.parentNode;
        if (!parent) return;

        const url = child.getAttribute('href');
        if (url) {
            this.state.links.add(url);
            if (this.mutate) {
                const urlTitle = child.textContent || '';
                const sanitizedLink = this.linkSanitizer.sanitizeLink(url, urlTitle);
                if (sanitizedLink === false) {
                    const phishyDiv = (child.ownerDocument as Document).createElement('div');
                    phishyDiv.textContent = `${child.textContent} / ${url}`;
                    phishyDiv.setAttribute('title', this.localization.phishingWarning);
                    phishyDiv.setAttribute('class', 'phishy');
                    parent.insertBefore(phishyDiv, child);
                    parent.removeChild(child);
                } else {
                    child.setAttribute('href', sanitizedLink);
                }
            }
        }
    }

    /**
     * Processes an iframe tag in the DOM, wrapping it in a div for responsive display.
     *
     * This method:
     * - Extracts and reports the iframe's source URL
     * - If mutation is enabled:
     *   - Wraps the iframe in a div with class 'videoWrapper' for responsive sizing
     *   - Only wraps if not already wrapped in a videoWrapper div
     * - Maintains the original iframe attributes and content
     *
     * @param child - The iframe element to process
     * @param wrap - Whether the iframe may be copied into a wrapper (false for deeply nested ones)
     * @private
     *
     * @example
     * // Input:  <iframe src="https://youtube.com/embed/123"></iframe>
     * // Output: <div class="videoWrapper"><iframe src="https://youtube.com/embed/123"></iframe></div>
     */
    private processIframeTag(child: HTMLObjectElement, wrap: boolean) {
        const url = child.getAttribute('src');
        if (url) this.reportIframeLink(url);

        if (!this.mutate || !wrap) {
            return;
        }

        const tag = (child as any).parentNode.tagName ? (child as any).parentNode.tagName.toLowerCase() : (child as any).parentNode.tagName;
        if (tag === 'div' && (child as any).parentNode.getAttribute('class') === 'videoWrapper') {
            return;
        }
        const html = this.xmlSerializer.serializeToString(child);
        const wrapper = this.domParser.parseFromString(`<div class="videoWrapper">${html}</div>`);
        const parent = child.parentNode;
        if (parent) {
            parent.appendChild(wrapper);
            parent.removeChild(child);
        }
    }

    /**
     * Reports an iframe's source URL by extracting and storing its metadata.
     * Currently only processes YouTube links, extracting video ID and thumbnail URL.
     *
     * @param url - The source URL of the iframe to process
     * @private
     *
     * @example
     * // For a YouTube iframe with URL 'https://www.youtube.com/embed/dQw4w9WgXcQ'
     * // Adds the following to state:
     * // - links: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
     * // - images: 'https://img.youtube.com/vi/dQw4w9WgXcQ/0.jpg'
     */
    private reportIframeLink(url: string) {
        const yt = YoutubeEmbedder.getYoutubeMetadataFromLink(url);
        if (yt) {
            this.state.links.add(yt.url);
            this.state.images.add('https://img.youtube.com/vi/' + yt.id + '/0.jpg');
        }
    }

    /**
     * Processes an image tag in the DOM, handling its source URL and applying necessary transformations.
     *
     * This method:
     * - Extracts the source URL from the img tag
     * - Adds the URL to the state's image collection
     * - If mutation is enabled:
     *   - Normalizes the URL protocol (converts relative protocols to https)
     *   - Updates the src attribute if the URL was modified
     *
     * @param child - The img element to process
     * @private
     */
    private processImgTag(child: HTMLObjectElement) {
        lowercaseAttributeNames(child);
        const url = child.getAttribute('src');
        if (url) {
            this.state.images.add(url);
            if (this.mutate) {
                let url2 = this.normalizeUrl(url);
                if (/^\/\//.test(url2)) {
                    url2 = 'https:' + url2;
                }
                if (url2 !== url) {
                    child.setAttribute('src', url2);
                }
            }
        }
    }

    /**
     * Processes a text node in the DOM, handling special content like hashtags, mentions, and links.
     *
     * This method:
     * - Skips processing if the text node is within <code> or <a> tags
     * - Processes embedded content through AssetEmbedder
     * - Converts plain text URLs into clickable links
     * - Processes hashtags and mentions
     * - Updates the state with found links and images
     *
     * If mutation is enabled and content changes:
     * - Creates a new span element with the processed content
     * - Replaces the original text node with the new span
     *
     * @param child - The text node to process (as HTMLObjectElement)
     * @returns The new node if content was mutated, undefined otherwise
     * @throws Logs error if processing fails but continues execution
     *
     * @example
     * // Input text node: "Check out #hive and @user"
     * // Output: <span>Check out <a href="/tag/hive">#hive</a> and <a href="/@user">@user</a></span>
     */
    private processTextNode(child: HTMLObjectElement) {
        try {
            const tag = (child.parentNode as any).tagName ? (child.parentNode as any).tagName.toLowerCase() : (child.parentNode as any).tagName;
            if (tag === 'code') {
                return;
            }
            if (tag === 'a') {
                return;
            }
            // text inside an iframe element stays as written, as before: only its links and images are checked
            if (this.iframeDepth > 0) {
                return;
            }

            if (!child.data) {
                return;
            }

            const embedResp = this.embedder.processTextNodeAndInsertEmbeds(child);
            embedResp.images.forEach((img) => this.state.images.add(img));
            embedResp.links.forEach((link) => this.state.links.add(link));

            const data = this.xmlSerializer.serializeToString(child);
            const content = this.linkify(data);
            if (this.mutate && content !== data) {
                const parent = child.parentNode;
                if (parent) {
                    // Parse linkified content and insert children directly (without span wrapper)
                    // This fixes issue #632 where span wrappers could break table cell rendering
                    const tempDoc = this.domParser.parseFromString(`<span>${content}</span>`);
                    const wrapper = tempDoc.childNodes[0] as Element;
                    if (wrapper && wrapper.childNodes) {
                        // xmldom 0.8 rebuilds the parent's whole childNodes list on every insertBefore,
                        // so inserting n links one by one took quadratic time (seconds for a paragraph
                        // of mentions). Its rebuild is skipped while the document's change counter is 0;
                        // removeChild below rebuilds the list once. Without that counter (another
                        // xmldom) this is the plain loop it was.
                        const ownerDocument: any = parent.ownerDocument || parent;
                        const changeCounter = ownerDocument && ownerDocument._inc;
                        if (changeCounter) {
                            ownerDocument._inc = 0;
                        }
                        try {
                            Array.from(wrapper.childNodes).forEach((newChild) => {
                                parent.insertBefore(newChild.cloneNode(true), child);
                            });
                        } finally {
                            if (changeCounter) {
                                ownerDocument._inc = changeCounter + 1;
                            }
                        }
                    }
                    parent.removeChild(child);
                }
                return;
            }
        } catch (error) {
            Log.log().error(error);
        }
    }

    /**
     * Processes text content to convert various elements into clickable links.
     *
     * This method handles three types of conversions:
     * 1. Plain text URLs into clickable links or images
     * 2. Hashtags (#tag) into links to tag pages
     * 3. User mentions (@user) into links to user profiles
     *
     * Processing rules:
     * - URLs:
     *   - Image URLs are converted to <img> tags
     *   - .exe and .zip URLs are left as plain text
     *   - Suspicious URLs are wrapped in warning divs
     *   - Other URLs become clickable links
     *
     * - Hashtags:
     *   - Must start with # followed by letters/numbers
     *   - Pure numbers (e.g., #123) are not converted
     *   - Converted to links using hashtagUrlFn
     *
     * - User mentions:
     *   - Must be valid account names
     *   - Converted to links using usertagUrlFn
     *   - Invalid usernames remain as plain text
     *
     * @param content - The text content to process
     * @returns Processed content with converted links
     *
     * @example
     * // Plain URL
     * linkify("Check https://example.com")
     * // Returns: 'Check <a href="https://example.com">https://example.com</a>'
     *
     * // Image URL
     * linkify("See https://example.com/img.jpg")
     * // Returns: 'See <img src="https://example.com/img.jpg" />'
     *
     * // Hashtag
     * linkify("Check #hive")
     * // Returns: 'Check <a href="/tag/hive">#hive</a>'
     *
     * // User mention
     * linkify("Hello @user")
     * // Returns: 'Hello <a href="/@user">@user</a>'
     */
    private linkify(content: string) {
        // plaintext links
        content = content.replace(linksAny('gi'), (ln) => {
            // a longer URL stays a link: no image proxy takes it, and the image test is quadratic in its length
            if (ln.length <= MAX_LINKIFIED_IMAGE_URL_LENGTH && linksRe.image.test(ln)) {
                this.state.images.add(ln);
                return `<img src="${this.normalizeUrl(ln)}" alt="Embedded Image" />`;
            }

            // do not linkify .exe or .zip urls
            if (/\.(zip|exe)$/i.test(ln)) {
                return ln;
            }

            // do not linkify phishy links
            const sanitizedLink = this.linkSanitizer.sanitizeLink(ln, ln);
            if (sanitizedLink === false) {
                return `<div title='${this.localization.phishingWarning}' class='phishy'>${ln}</div>`;
            }

            this.state.links.add(sanitizedLink);
            return `<a href="${this.normalizeUrl(ln)}">${sanitizedLink}</a>`;
        });

        // hashtag; a mention or hashtag link is isolated with dir="auto", so in a right-to-left line its
        // leading "@" or "#" stays on the side of the Latin name it belongs to ("@user", not "user@")
        content = content.replace(/(^|\s)(#[-a-z\d]+)/gi, (tag) => {
            if (/#[\d]+$/.test(tag)) {
                return tag;
            } // Don't allow numbers to be tags
            const space = /^\s/.test(tag) ? tag[0] : '';
            const tag2 = tag.trim().substring(1);
            const tagLower = tag2.toLowerCase();
            this.state.hashtags.add(tagLower);
            if (!this.mutate) {
                return tag;
            }
            const tagUrl = this.options.hashtagUrlFn(tagLower);
            return space + `<a href="${tagUrl}" dir="auto">${tag.trim()}</a>`;
        });

        // usertag (mention), or a lite account's mention by its DID (@did:lite:<name>)
        // Cribbed from https://github.com/twitter/twitter-text/blob/v1.14.7/js/twitter-text.js#L90
        content = content.replace(/(^|[^a-zA-Z0-9_!#$%&*@＠/]|(^|[^a-zA-Z0-9_+~.-/#]))[@＠](did:lite:[-.a-z\d]*[a-z\d]|[a-z][-.a-z\d]+[a-z\d])/gi, (_match, preceeding1, preceeding2, user) => {
            // include the preceeding matches if they exist
            const preceedings = (preceeding1 || '') + (preceeding2 || '');
            if (/^did:lite:/i.test(user)) {
                return preceedings + this.linkifyLiteMention(user);
            }
            const userLower = user.toLowerCase();
            const valid = AccountNameValidator.validateAccountName(userLower, this.localization) == null;

            if (valid && this.state.usertags) {
                this.state.usertags.add(userLower);
            }

            if (!this.mutate) {
                return `${preceedings}${user}`;
            }

            const userTagUrl = this.options.usertagUrlFn(userLower);
            return valid ? `${preceedings}<a href="${userTagUrl}" dir="auto">@${user}</a>` : `${preceedings}@${user}`;
        });
        return content;
    }

    /**
     * A lite account's mention (`did:lite:<name>`, without its `@`): a link to its profile
     * (`usertagUrlFn` of the DID) showing `@<name>`, titled with the DID, by which a stylesheet can
     * badge it. Not a Hive account, so it is not one of the usertags. A DID with an invalid lite name
     * stays text.
     */
    private linkifyLiteMention(did: string) {
        const name = did.slice(LITE_DID_PREFIX.length).toLowerCase();
        if (!this.mutate || !LITE_NAME_PATTERN.test(name)) {
            return `@${did}`;
        }
        const liteDid = `${LITE_DID_PREFIX}${name}`;
        return `<a href="${this.options.usertagUrlFn(liteDid)}" title="${liteDid}" dir="auto">@${name}</a>`;
    }

    /**
     * Performs post-processing operations on the parsed DOM.
     *
     * This method applies final transformations to the document after the main parsing
     * is complete. It handles two specific operations:
     * 1. Image hiding - If hideImages option is enabled, replaces images with their URLs
     * 2. Image proxifying - If image proxying is enabled, adds proxy URLs to images
     *
     * These operations are only performed if mutation is enabled in the parser.
     *
     * @param doc - The Document object to post-process
     * @private
     */
    private postprocessDOM(doc: Document) {
        this.hideImagesIfNeeded(doc);
        this.proxifyImagesIfNeeded(doc);
    }

    /**
     * Replaces image elements with their URLs if image hiding is enabled.
     *
     * This method checks if both mutation and hideImages options are enabled.
     * If they are, it:
     * 1. Finds all img elements in the document
     * 2. Creates a pre element with class 'image-url-only' for each image
     * 3. Sets the pre element's text content to the image's src URL
     * 4. Replaces the original img element with the pre element
     *
     * @param doc - The Document object containing the DOM to process
     * @private
     *
     * @example
     * // Input:  <img src="https://example.com/image.jpg">
     * // Output: <pre class="image-url-only">https://example.com/image.jpg</pre>
     */
    private hideImagesIfNeeded(doc: Document) {
        if (this.mutate && this.options.hideImages) {
            for (const image of getImages(doc)) {
                const pre = doc.createElement('pre');
                pre.setAttribute('class', 'image-url-only');
                pre.appendChild(doc.createTextNode(image.getAttribute('src') || ''));
                const parent = image.parentNode;
                if (parent) {
                    parent.appendChild(pre);
                    parent.removeChild(image);
                }
            }
        }
    }

    /**
     * Applies image proxying to all images in the document if enabled.
     *
     * This method checks if both mutation is enabled and image hiding is disabled.
     * If these conditions are met, it calls proxifyImages to process all image URLs
     * in the document through the configured image proxy.
     *
     * @param doc - The Document object containing the DOM to process
     * @private
     *
     * @example
     * // With imageProxyFn = url => `https://images.example.com/${url}`
     * // Input:  <img src="https://original.com/image.jpg">
     * // Output: <img src="https://images.example.com/https://original.com/image.jpg">
     */
    private proxifyImagesIfNeeded(doc: Document) {
        if (this.mutate && !this.options.hideImages) {
            this.proxifyImages(doc);
        }
    }

    /**
     * Applies proxy URLs to all non-local images in the document.
     *
     * This method:
     * - Finds all img elements in the document
     * - For each image with a non-local URL (its parsed host is not localhost or (*.)hive.blog, see isLocalUrl):
     *   - Transforms the src URL using the configured imageProxyFn
     * - Local images are left unchanged
     * - Every image gets its responsive sources and loading hints
     *
     * @param doc - The Document object containing the DOM to process
     * @private
     *
     * @example
     * // With imageProxyFn = url => `https://proxy.com/${url}`
     * // Input:  <img src="https://example.com/image.jpg">
     * // Output: <img src="https://proxy.com/0x0/https://example.com/image.jpg">
     */
    private proxifyImages(doc: Document) {
        if (!doc) {
            return;
        }
        getImages(doc).forEach((node, index) => {
            const url: string = node.getAttribute('src') || '';
            if (!isLocalUrl(url)) {
                node.setAttribute('src', this.options.imageProxyFn(url));
            }
            this.setResponsiveSources(node, url);
            this.setLoadingPriority(node, index);
            this.recordImageHints(node);
        });
    }

    /**
     * Replaces any author-supplied `srcset`/`sizes` with the configured responsive sources,
     * so every candidate an image can load from goes through the image proxy.
     *
     * @param node - The img element to update
     * @param url - The image's original (unproxied) URL, passed to imageSrcSetFn
     * @private
     */
    private setResponsiveSources(node: Element, url: string) {
        node.removeAttribute('srcset');
        node.removeAttribute('sizes');
        const srcset = this.options.imageSrcSetFn?.(url);
        if (!srcset) {
            return;
        }
        node.setAttribute('srcset', srcset);
        if (this.options.imageSizes) {
            node.setAttribute('sizes', this.options.imageSizes);
        }
    }

    /**
     * Sets the loading hints: the first image loads eagerly at high priority when
     * prioritizeFirstImage is enabled, every other image is lazy-loaded.
     *
     * @param node - The img element to update
     * @param index - The image's position among the document's images
     * @private
     */
    private setLoadingPriority(node: Element, index: number) {
        node.removeAttribute('fetchpriority');
        if (this.options.prioritizeFirstImage && index === 0) {
            node.setAttribute('loading', 'eager');
            node.setAttribute('fetchpriority', 'high');
        } else {
            node.setAttribute('loading', 'lazy');
        }
    }

    private recordImageHints(node: Element) {
        const src = node.getAttribute('src') || '';
        const previous = this.imageHints.get(src);
        this.imageHints.set(src, {
            srcset: node.getAttribute('srcset') || undefined,
            sizes: node.getAttribute('sizes') || undefined,
            prioritized: previous?.prioritized || node.getAttribute('fetchpriority') === 'high'
        });
    }

    private static validate(o: HtmlDOMParserOptions) {
        AssetEmbedder.validate(o);
        ow(o.imageSrcSetFn, 'HtmlDOMParserOptions.imageSrcSetFn', ow.optional.function);
        ow(o.imageSizes, 'HtmlDOMParserOptions.imageSizes', ow.optional.string);
        ow(o.prioritizeFirstImage, 'HtmlDOMParserOptions.prioritizeFirstImage', ow.optional.boolean);
    }

    /**
     * Normalizes URLs by handling IPFS protocol conversions.
     *
     * This method performs the following transformations:
     * - If ipfsPrefix is configured and the URL uses IPFS protocol:
     *   - Converts URLs in format //ipfs/xxx, /ipfs/xxx, or ipfs://xxx
     *   - Transforms them into ${ipfsPrefix}/xxx
     *
     * @param url - The URL to normalize
     * @returns The normalized URL string. If no transformations apply, returns the original URL
     *
     * @example
     * // With ipfsPrefix = 'https://ipfs.io'
     * normalizeUrl('ipfs://QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG')
     * // Returns: 'https://ipfs.io/QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
     */
    private normalizeUrl(url: any) {
        if (this.options.ipfsPrefix) {
            // Convert //ipfs/xxx  or /ipfs/xxx or ipfs://xxx into  ${ipfsPrefix}/xxx
            if (linksRe.ipfsProtocol.test(url)) {
                const [protocol] = url.match(linksRe.ipfsProtocol);
                const cid = url.replace(protocol, '');
                return `${this.options.ipfsPrefix.replace(/\/+$/, '')}/${cid}`;
            }
        }
        return url;
    }
}

export interface HtmlDOMParserOptions extends AssetEmbedderOptions {
    /** Returns a `srcset` of proxied candidates for an image's original URL, or '' to serve `src` only */
    imageSrcSetFn?: (url: string) => string;
    /** `sizes` attribute added to images that get a `srcset` */
    imageSizes?: string;
    /** Load the first image eagerly at high fetch priority instead of lazily */
    prioritizeFirstImage?: boolean;
}

export interface State {
    hashtags: Set<string>;
    usertags: Set<string>;
    htmltags: Set<string>;
    images: Set<string>;
    links: Set<string>;
}

export class HtmlDOMParserError extends ChainedError {
    public constructor(message?: string, cause?: Error) {
        super(message, cause);
    }
}

// Node types xmldom writes back as they were written, not escaped: CDATA section, entity reference,
// processing instruction, comment, document type. The sanitizer shows nothing of them, and its parser
// can read tags in them which no check here has seen, so the tree walk drops them.
const UNESCAPED_NODE_TYPES = [4, 5, 7, 8, 10];

/**
 * xmldom also writes the text of a script element back unescaped, and it reads that text on to
 * `</script>` where the sanitizer's parser ends the element at `</script x>` or `</SCRIPT>`: tags
 * after that point were text here and are markup there. The sanitizer shows nothing of a script
 * element, so its text is emptied.
 */
function emptyScriptText(script: Element) {
    for (let child = script.firstChild; child; child = child.nextSibling) {
        if (child.nodeType === 3) {
            (child as Text).deleteData(0, (child as Text).data.length);
        }
    }
}

// The tag names the sanitizer writes as an img element: its parser reads `<image>` as `<img>`, like a browser.
const IMAGE_TAG_NAMES = ['img', 'image'];

/**
 * Every image element of the document, whatever the case of its tag name: xmldom keeps `<IMG>` as
 * written, while the sanitizer, which lowercases it, keeps it as an image.
 */
function getImages(doc: Document): Element[] {
    return Array.from(doc.getElementsByTagName('*')).filter((element) => IMAGE_TAG_NAMES.includes(element.tagName.toLowerCase()));
}

/** Renames `SRC`/`SrcSet`-style attributes to lowercase, as an HTML parser reads them; a lowercase one already there wins */
function lowercaseAttributeNames(element: Element) {
    for (const {name, value} of Array.from(element.attributes)) {
        const lowercase = name.toLowerCase();
        if (lowercase === name) {
            continue;
        }
        element.removeAttribute(name);
        if (!element.hasAttribute(lowercase)) {
            element.setAttribute(lowercase, value);
        }
    }
}

/**
 * Takes the constructs only an XML parser knows out of the body, before the XML parse.
 *
 * xmldom reads `<?...?>` and `<!DOCTYPE ...>` as nodes of their own, up to THEIR end (`?>`, or a `>`
 * outside quotes), and the tree walk never sees what is inside. The sanitizer's HTML parser ends the
 * same constructs at the first `>` and reads what follows as ordinary tags, so links and images written
 * in there got past the link rules and the image proxy. xmldom also spends quadratic time on long runs
 * of `<!` and `<?`.
 *
 * Each construct is handled here the way the sanitizer's parser reads it, so the rendered result of
 * honest text does not change:
 * - `<?...` and a doctype are removed up to the first `>`;
 * - a CDATA section is removed up to `]]>`;
 * - any other `<!...`, and whatever is never closed, becomes text (its `<` is escaped);
 * - comments are left alone (PreliminarySanitizer has replaced them already).
 * The closing `</html>` of the wrapper never counts as the end of a construct. One pass over the body.
 */
function removeXmlOnlyMarkup(html: string): string {
    const limit = html.endsWith('</html>') ? html.length - '</html>'.length : html.length;
    const nextDeclaration = forwardFinder(html, '<!');
    const nextInstruction = forwardFinder(html, '<?');
    const nextTagEnd = forwardFinder(html, '>');
    const nextCdataEnd = forwardFinder(html, ']]>');
    const parts: string[] = [];
    let pos = 0;
    for (;;) {
        const declaration = nextDeclaration(pos);
        const instruction = nextInstruction(pos);
        const open = declaration === -1 ? instruction : instruction === -1 ? declaration : Math.min(declaration, instruction);
        if (open === -1 || open >= limit) {
            break;
        }
        let end = -1; // where the construct ends when it is removed; -1: it becomes text instead
        if (open === instruction) {
            end = nextTagEnd(open + 2);
        } else if (html.startsWith('<!--', open)) {
            parts.push(html.slice(pos, open + 4));
            pos = open + 4;
            continue;
        } else if (html.startsWith('<![CDATA[', open)) {
            const close = nextCdataEnd(open + 9);
            end = close === -1 ? -1 : close + 2;
        } else if (isDoctypeLike(html, open)) {
            end = nextTagEnd(open + 2);
        }
        const kept = html.slice(pos, open);
        if (end === -1 || end >= limit) {
            parts.push(kept, '&lt;');
            pos = open + 1;
        } else {
            // a `<` right before a removed construct must not join what follows it into a new one
            parts.push(kept.endsWith('<') ? kept.slice(0, -1) + '&lt;' : kept);
            pos = end + 1;
        }
    }
    if (pos === 0) {
        return html;
    }
    parts.push(html.slice(pos));
    return parts.join('');
}

/**
 * Whether xmldom would read the `<!...` at `open` as a doctype: it does when the first token after
 * the `<` holds "!doctype" in any case (`/!doctype/i` on a run of characters other than white space,
 * `<`, `>`, `/` and `=`). This test is a little wider on purpose.
 */
function isDoctypeLike(html: string, open: number): boolean {
    let end = open + 1;
    while (end < html.length && !isDoctypeTokenEnd(html.charCodeAt(end))) {
        end++;
    }
    return /doctype/i.test(html.slice(open + 1, end));
}

function isDoctypeTokenEnd(code: number): boolean {
    return isHtmlSpace(code) || code === 0x3c || code === 0x3e || code === 0x2f || code === 0x3d;
}

/**
 * Preprocesses HTML content before parsing to handle special cases.
 *
 * This function performs the following transformations:
 * 1. Removes wrapping <p> tags from <details> elements
 * 2. Removes wrapping <p> tags from <center> elements
 * 3. Moves content after details/center tags outside of them
 *
 * @param child - The HTML string to preprocess
 * @returns The preprocessed HTML string
 */
function preprocessHtml(child: string) {
    try {
        if (typeof child === 'string') {
            child = preprocessDetails(child);
            child = preprocessCenter(child);
            child = preprocessPullColumns(child);
        }
    } catch (error) {
        console.log(error);
    }

    return child;
}

/**
 * Preprocesses HTML content to properly handle <details> tags.
 *
 * This function performs the following transformations:
 * 1. Removes wrapping <p> tags from <details> elements
 * 2. Moves any content that appears after <pre> tags outside of the <details> element
 *
 * @param html - The HTML string to preprocess
 * @returns The preprocessed HTML string with properly formatted <details> elements
 *
 * @example
 * const processed = preprocessDetails('<p><details></p>Content<p></details></p>');
 * // Returns: '<details>Content</details>'
 */
function preprocessDetails(html: string): string {
    // Remove wrapping <p> from details
    html = unwrapDetailsParagraphs(html);
    // Move content after details outside of it
    html = moveContentAfterPreOutside(html, '<details>', '</details>');
    return html;
}

/*
 * The fix-up passes below do what one regular expression each did before. Those expressions
 * retried a scan to the end of the body from every possible start, which took seconds to a
 * minute on a crafted 64 KB body (quadratic or cubic time). Each function here finds the same
 * matches, leftmost first and without overlap, in one pass over the body, and names the
 * expression it replaces. Keep them equivalent: posts rely on the exact output.
 */

/** A forward search for `needle` that remembers its last answer; `from` must never decrease between calls. */
function forwardFinder(html: string, needle: string): (from: number) => number {
    let found = -2; // -2: not searched yet, -1: no further occurrence
    return (from: number): number => {
        if (found === -1) {
            return -1;
        }
        if (found === -2 || found < from) {
            found = html.indexOf(needle, from);
        }
        return found;
    };
}

function isHtmlSpace(code: number): boolean {
    // the characters `\s` matches
    return (
        code === 0x20 ||
        (code >= 0x09 && code <= 0x0d) ||
        code === 0xa0 ||
        code === 0x1680 ||
        (code >= 0x2000 && code <= 0x200a) ||
        code === 0x2028 ||
        code === 0x2029 ||
        code === 0x202f ||
        code === 0x205f ||
        code === 0x3000 ||
        code === 0xfeff
    );
}

/** Index after skipping `\s*` backwards from `end`, not going below `min`. */
function skipSpaceBackwards(html: string, end: number, min: number): number {
    let i = end;
    while (i > min && isHtmlSpace(html.charCodeAt(i - 1))) {
        i--;
    }
    return i;
}

/** Was: html.replace(/<p>\s*(<details>[\s\S]*?<\/details>)\s*<\/p>/g, '$1') */
function unwrapDetailsParagraphs(html: string): string {
    const open = /<p>\s*<details>/g;
    const close = /<\/details>\s*<\/p>/g;
    const parts: string[] = [];
    let pos = 0;
    let start: RegExpExecArray | null;
    while ((start = open.exec(html)) !== null) {
        const detailsStart = start.index + start[0].length - '<details>'.length;
        close.lastIndex = start.index + start[0].length;
        const end = close.exec(html);
        if (!end) {
            break; // no `</details>\s*</p>` after this start, so none after any later start
        }
        parts.push(html.slice(pos, start.index), html.slice(detailsStart, end.index + '</details>'.length));
        pos = end.index + end[0].length;
        open.lastIndex = pos;
    }
    if (pos === 0) {
        return html;
    }
    parts.push(html.slice(pos));
    return parts.join('');
}

/**
 * Was: html.replace(/(<open>[\s\S]*?<\/pre>)([\s\S]*?)(<\/close>)/g, '$1$3$2')
 * for <details>...</details> and <center>...</center>.
 */
function moveContentAfterPreOutside(html: string, openTag: string, closeTag: string): string {
    const parts: string[] = [];
    let pos = 0;
    for (;;) {
        const start = html.indexOf(openTag, pos);
        if (start === -1) {
            break;
        }
        const pre = html.indexOf('</pre>', start + openTag.length);
        if (pre === -1) {
            break;
        }
        const preEnd = pre + '</pre>'.length;
        const close = html.indexOf(closeTag, preEnd);
        if (close === -1) {
            break; // nothing closes after the first </pre>, so nothing closes after a later one
        }
        parts.push(html.slice(pos, preEnd), closeTag, html.slice(preEnd, close));
        pos = close + closeTag.length;
    }
    if (pos === 0) {
        return html;
    }
    parts.push(html.slice(pos));
    return parts.join('');
}

/**
 * Preprocesses HTML content to properly handle <center> tags.
 *
 * Remarkable wraps block-level HTML tags in <p> tags in various ways depending
 * on surrounding blank lines. This function normalizes the output so that
 * <center> blocks are standalone elements, preventing centering from "leaking"
 * to content outside the <center> block.
 *
 * @param html - The HTML string to preprocess
 * @returns The preprocessed HTML string with properly formatted <center> elements
 */
function preprocessCenter(html: string): string {
    // Step 1: Remove <p> wrapping around standalone </center>
    // Remarkable places </center> in its own <p> when there's a blank line before it
    html = html.replace(/<p>\s*<\/center>\s*<\/p>/g, '</center>');

    // Step 1b: Extract </center> from paragraphs that also contain other content
    // Remarkable produces <p><img ...></center></p> when </center> follows content
    // without a blank line separating them → <p><img ...></p>\n</center>
    html = extractTrailingCenterClose(html);

    // Step 2: Remove wrapping <p> from self-contained center blocks
    // (the match never crosses a </p> boundary)
    html = unwrapCenterParagraphs(html);

    // Step 2b: Handle <p><inline-tags><center>content</center></inline-tags></p>
    // Remarkable generates this from e.g. **<center>text</center>** producing
    // <p><strong><center>text</center></strong></p>. Rearrange so the block-level
    // <center> is on the outside: <center><strong>text</strong></center>
    html = moveCenterOutsideInlineTags(html);

    // Step 3: When <center> opens inside a paragraph, extract it
    // <p>text<center>content</p> → <p>text</p>\n<center>content
    // <p><center>content</p> → <center>content
    html = extractCenterOpenFromParagraph(html);

    // Step 4: Remove orphaned </p> after <center> content (from paragraph split above)
    // <center>content</p> → <center>content (only when no <p> opens before the </p>)
    html = removeOrphanedParagraphClose(html);

    // Step 5: Move content after </pre> outside of center
    html = moveContentAfterPreOutside(html, '<center>', '</center>');
    return html;
}

/**
 * For the first `</p>` at `pEnd`: where the `</center>` starts that ends the text before it
 * (whitespace aside), or -1 when that text does not end with `</center>`.
 */
function trailingCenterClose(html: string, pEnd: number): number {
    const textEnd = skipSpaceBackwards(html, pEnd, 0);
    const centerStart = textEnd - '</center>'.length;
    return centerStart >= 0 && html.startsWith('</center>', centerStart) ? centerStart : -1;
}

/** Was: html.replace(/(<p>(?:(?!<\/p>)[\s\S])+?)\s*<\/center>\s*<\/p>/g, '$1</p>\n</center>') */
function extractTrailingCenterClose(html: string): string {
    const nextParagraphEnd = forwardFinder(html, '</p>');
    const parts: string[] = [];
    let pos = 0;
    let from = 0;
    let knownEnd = -1;
    let knownCenter = -1;
    for (;;) {
        const start = html.indexOf('<p>', from);
        if (start === -1) {
            break;
        }
        const contentStart = start + '<p>'.length;
        const pEnd = nextParagraphEnd(contentStart);
        if (pEnd === -1) {
            break; // no </p> after this <p>, so none after any later one
        }
        if (pEnd !== knownEnd) {
            knownEnd = pEnd;
            knownCenter = trailingCenterClose(html, pEnd);
        }
        // the paragraph must hold at least one character before its closing </center>
        if (knownCenter > contentStart) {
            const keepEnd = skipSpaceBackwards(html, knownCenter, contentStart + 1);
            parts.push(html.slice(pos, keepEnd), '</p>\n</center>');
            pos = pEnd + '</p>'.length;
            from = pos;
        } else {
            from = contentStart;
        }
    }
    if (pos === 0) {
        return html;
    }
    parts.push(html.slice(pos));
    return parts.join('');
}

/** Was: html.replace(/<p>\s*(<center>(?:(?!<\/p>)[\s\S])*?<\/center>)\s*<\/p>/g, '$1') */
function unwrapCenterParagraphs(html: string): string {
    const open = /<p>\s*<center>/g;
    const nextParagraphEnd = forwardFinder(html, '</p>');
    const parts: string[] = [];
    let pos = 0;
    let knownEnd = -1;
    let knownCenter = -1;
    let start: RegExpExecArray | null;
    while ((start = open.exec(html)) !== null) {
        const centerStart = start.index + start[0].length - '<center>'.length;
        const contentStart = start.index + start[0].length;
        const pEnd = nextParagraphEnd(contentStart);
        if (pEnd === -1) {
            break;
        }
        if (pEnd !== knownEnd) {
            knownEnd = pEnd;
            knownCenter = trailingCenterClose(html, pEnd);
        }
        if (knownCenter >= contentStart) {
            parts.push(html.slice(pos, start.index), html.slice(centerStart, knownCenter + '</center>'.length));
            pos = pEnd + '</p>'.length;
            open.lastIndex = pos;
        } else {
            open.lastIndex = start.index + 1;
        }
    }
    if (pos === 0) {
        return html;
    }
    parts.push(html.slice(pos));
    return parts.join('');
}

/**
 * Was: html.replace(/<p>\s*((?:<(?:strong|em|b|i|u|s|del|strike|span)\b[^>]*>\s*)+)<center>([\s\S]*?)<\/center>\s*((?:<\/(?:strong|em|b|i|u|s|del|strike|span)>\s*)+)<\/p>/gi,
 *                    '<center>$1$2$3</center>')
 */
function moveCenterOutsideInlineTags(html: string): string {
    const open = /<p>\s*((?:<(?:strong|em|b|i|u|s|del|strike|span)\b[^>]*>\s*)+)<center>/gi;
    const close = /<\/center>\s*((?:<\/(?:strong|em|b|i|u|s|del|strike|span)>\s*)+)<\/p>/gi;
    const parts: string[] = [];
    let pos = 0;
    let start: RegExpExecArray | null;
    while ((start = open.exec(html)) !== null) {
        const contentStart = start.index + start[0].length;
        close.lastIndex = contentStart;
        const end = close.exec(html);
        if (!end) {
            break; // no closing sequence after this start, so none after any later start
        }
        parts.push(html.slice(pos, start.index), '<center>', start[1], html.slice(contentStart, end.index), end[1], '</center>');
        pos = end.index + end[0].length;
        open.lastIndex = pos;
    }
    if (pos === 0) {
        return html;
    }
    parts.push(html.slice(pos));
    return parts.join('');
}

/**
 * Was: html.replace(/<p>((?:(?!<\/p>)[\s\S])*?)(<center>)/g, (_match, before, centerTag) =>
 *          before.trim() ? `<p>${before}</p>\n${centerTag}` : centerTag)
 */
function extractCenterOpenFromParagraph(html: string): string {
    const nextParagraphEnd = forwardFinder(html, '</p>');
    const nextCenter = forwardFinder(html, '<center>');
    const parts: string[] = [];
    let pos = 0;
    let from = 0;
    for (;;) {
        const start = html.indexOf('<p>', from);
        if (start === -1) {
            break;
        }
        const contentStart = start + '<p>'.length;
        const center = nextCenter(contentStart);
        if (center === -1) {
            break; // no <center> after this <p>, so none after any later one
        }
        const pEnd = nextParagraphEnd(contentStart);
        if (pEnd !== -1 && pEnd < center) {
            // this paragraph ends before the next <center>; so does every <p> opened inside it
            from = pEnd + '</p>'.length;
            continue;
        }
        const before = html.slice(contentStart, center);
        parts.push(html.slice(pos, start), before.trim() ? `<p>${before}</p>\n<center>` : '<center>');
        pos = center + '<center>'.length;
        from = pos;
    }
    if (pos === 0) {
        return html;
    }
    parts.push(html.slice(pos));
    return parts.join('');
}

/** Was: html.replace(/(<center>(?:(?!<p[ >])[\s\S])*?)<\/p>/g, '$1') */
function removeOrphanedParagraphClose(html: string): string {
    const nextParagraphEnd = forwardFinder(html, '</p>');
    const nextOpenWithSpace = forwardFinder(html, '<p ');
    const nextOpenBare = forwardFinder(html, '<p>');
    const parts: string[] = [];
    let pos = 0;
    let from = 0;
    for (;;) {
        const start = html.indexOf('<center>', from);
        if (start === -1) {
            break;
        }
        const contentStart = start + '<center>'.length;
        const pEnd = nextParagraphEnd(contentStart);
        if (pEnd === -1) {
            break; // no </p> after this <center>, so none after any later one
        }
        const a = nextOpenWithSpace(contentStart);
        const b = nextOpenBare(contentStart);
        const opens = a === -1 ? b : b === -1 ? a : Math.min(a, b);
        if (opens !== -1 && opens < pEnd) {
            from = contentStart; // a paragraph opens first: the </p> is not orphaned
            continue;
        }
        parts.push(html.slice(pos, pEnd));
        pos = pEnd + '</p>'.length;
        from = pos;
    }
    if (pos === 0) {
        return html;
    }
    parts.push(html.slice(pos));
    return parts.join('');
}

/** Result of extracting content from a div tag */
interface DivContentResult {
    /** The inner content of the div (between opening and closing tags) */
    content: string;
    /** Total length consumed including the opening and closing tags */
    length: number;
}

// Constants for div tag parsing
const DIV_OPEN_TAG = '<div';
const DIV_CLOSE_TAG = '</div>';
const DIV_OPEN_TAG_LENGTH = DIV_OPEN_TAG.length;
const DIV_CLOSE_TAG_LENGTH = DIV_CLOSE_TAG.length;

/**
 * Checks if a character indicates the end of a tag name.
 * Valid div tags end with '>' or whitespace, not alphanumeric (e.g., <divider> is not <div>).
 */
function isTagNameTerminator(char: string): boolean {
    return char === '' || char === '>' || /\s/.test(char);
}

/**
 * The `<div` and `</div>` tags of one body, indexed once so that every column extraction of a
 * pull-column pass finds its closing tag without walking the div tags inside the column.
 */
interface DivTagIndex {
    /**
     * The offset of the `</div>` that closes a div whose content starts at `from`: the first one
     * after which the `</div>` tags from `from` on outnumber the div opening tags, or -1.
     */
    closeFor: (from: number) => number;
    /** The offset of the last `</div>` in the body, or -1 */
    lastClose: number;
}

function indexDivTags(html: string): DivTagIndex {
    // The div opening and closing tags in body order, and the nesting depth before each of them
    const offsets: number[] = [];
    const depths: number[] = [];
    // closingTag[i]: the tag that brings the depth below depths[i] first, from tag i on, or -1
    const closingTag: number[] = [];
    // Tags whose closing tag is not found yet; their depths never decrease towards the top
    const open: number[] = [];
    let depth = 0;
    let lastClose = -1;
    let nextOpen = html.indexOf(DIV_OPEN_TAG);
    let nextClose = html.indexOf(DIV_CLOSE_TAG);

    while (nextOpen !== -1 || nextClose !== -1) {
        const opens = nextOpen !== -1 && (nextClose === -1 || nextOpen < nextClose);
        const offset = opens ? nextOpen : nextClose;
        if (opens) {
            nextOpen = html.indexOf(DIV_OPEN_TAG, offset + DIV_OPEN_TAG_LENGTH);
            // `<divider>` and the like are not div tags
            if (!isTagNameTerminator(html.charAt(offset + DIV_OPEN_TAG_LENGTH))) {
                continue;
            }
        } else {
            nextClose = html.indexOf(DIV_CLOSE_TAG, offset + DIV_CLOSE_TAG_LENGTH);
            lastClose = offset;
        }

        const tag = offsets.length;
        offsets.push(offset);
        depths.push(depth);
        closingTag.push(-1);
        open.push(tag);
        if (opens) {
            depth++;
        } else {
            while (open.length > 0 && depths[open[open.length - 1]] >= depth) {
                closingTag[open[open.length - 1]] = tag;
                open.pop();
            }
            depth--;
        }
    }

    const closeFor = (from: number): number => {
        // The first tag at or after `from`
        let low = 0;
        let high = offsets.length;
        while (low < high) {
            const middle = (low + high) >>> 1;
            if (offsets[middle] < from) {
                low = middle + 1;
            } else {
                high = middle;
            }
        }
        const tag = low < offsets.length ? closingTag[low] : -1;
        return tag === -1 ? -1 : offsets[tag];
    };

    return { closeFor, lastClose };
}

const DIV_START_PATTERN = /<div[\s>]/iy;

/**
 * Extracts content from a div tag, properly handling nested divs.
 * Returns the content between the opening tag and its matching closing tag.
 *
 * @param html - The HTML string holding the div tag
 * @param start - The position of the div tag in `html`
 * @param divTags - The div tags of `html`
 * @returns Object with content and the length consumed from `start`, or null if no match
 */
function extractDivContent(html: string, start: number, divTags: DivTagIndex): DivContentResult | null {
    DIV_START_PATTERN.lastIndex = start;
    if (!DIV_START_PATTERN.test(html)) {
        return null;
    }

    const openTagEnd = html.indexOf('>', start);
    if (openTagEnd === -1) {
        return null;
    }

    const contentStart = openTagEnd + 1;
    const close = divTags.closeFor(contentStart);
    if (close === -1) {
        return null; // Malformed HTML - no closing tag
    }

    return {
        content: html.substring(contentStart, close),
        length: close + DIV_CLOSE_TAG_LENGTH - start
    };
}

/**
 * Preprocesses HTML to handle pull-left/pull-right column pairs.
 *
 * Many Hive posts use adjacent pull-left and pull-right divs for bilingual content,
 * often with malformed HTML (unquoted attributes, missing closing divs). This function:
 * 1. Fixes unquoted class attributes on div tags
 * 2. Detects adjacent pull-left + pull-right pairs and wraps them in a flex container
 * 3. Handles optional text-justify wrapper divs and orphaned closing tags
 * 4. Properly handles nested divs inside pull-left/pull-right (e.g., text-justify)
 *
 * @param html - The HTML string to preprocess
 * @returns The preprocessed HTML with properly structured column pairs
 */
function preprocessPullColumns(html: string): string {
    // Step 1: Fix unquoted div class attributes: <div class=text-justify> → <div class="text-justify">
    html = html.replace(/<div\s+class=([^\s>"'][^\s>]*)/gi, '<div class="$1"');

    // Step 2: Process pull-left + pull-right pairs (either order) using proper div matching
    // This handles nested divs correctly (e.g., text-justify inside pull-right)
    return processPullColumnPairs(html);
}

/** A column found by a column pattern */
interface ColumnStart {
    /** Start position of the match, wrapper included */
    matchStart: number;
    /** Position of the pull div's opening tag */
    pullDivStart: number;
}

/**
 * The positions of a column matched by a pattern whose first group is everything before
 * the pull div's opening tag.
 */
function columnStartOf(match: RegExpExecArray): ColumnStart {
    return { matchStart: match.index, pullDivStart: match.index + match[1].length };
}

/** Result of finding a column pair in HTML */
interface ColumnPairMatch {
    /** Start position of the match in the original HTML */
    matchStart: number;
    /** End position (exclusive) of the match in the original HTML */
    endPos: number;
    /** Content of the first column */
    firstContent: string;
    /** Content of the second column */
    secondContent: string;
}

/**
 * Creates a regex pattern to find the start of a pull-left or pull-right column,
 * capturing what stands before the pull div and the column's class.
 * Handles optional text-justify wrapper before the pull div.
 */
function createColumnStartPattern(): RegExp {
    return /((?:<div\s+class="text-justify"\s*>\s*)?)<div\s+class="(pull-left|pull-right)"\s*>/gi;
}

/**
 * Creates a regex pattern to find the second column after the first.
 * Handles optional whitespace, empty paragraphs, and text-justify wrappers.
 * The pattern is sticky: set its `lastIndex` to where the second column must begin.
 * Its first group is what stands before the pull div.
 * The white space around the optional `</div>` is written as `\s*(?:</div>\s*)?`: it accepts the same
 * text as `\s*(?:</div>)?\s*`, but a long run of white space is read once instead of once per split.
 */
function createSecondColumnPattern(className: string): RegExp {
    return new RegExp(`(\\s*(?:</div>\\s*)?(?:<p>\\s*</p>\\s*)*(?:<div\\s+class="text-justify"\\s*>\\s*)?)<div\\s+class="${className}"\\s*>`, 'iy');
}

/**
 * Inline tags that commonly wrap pull-column content in bilingual posts.
 * When these are opened inside a column but closed outside (straddling the div boundary),
 * xmldom drops the column's closing </div> tags, breaking the entire document structure.
 */
const INLINE_TAGS = ['i', 'b', 'em', 'strong', 'u', 's', 'del', 'strike', 'span', 'sup', 'sub'];

/**
 * Attempts to find a column pair starting at the given first column.
 * Both pull divs are taken where their patterns matched them, so no text between a column
 * and its pair is skipped whatever the case or spacing of their tags.
 * @returns The column pair match or null if no valid pair found
 */
function findColumnPair(
    html: string,
    { matchStart, pullDivStart }: ColumnStart,
    secondClass: string,
    divTags: DivTagIndex
): ColumnPairMatch | null {
    // Extract the first column content
    const firstCol = extractDivContent(html, pullDivStart, divTags);
    if (!firstCol) {
        return null;
    }

    // Look for the second column after the first one
    const afterFirstCol = pullDivStart + firstCol.length;

    // Check if second column follows
    const secondPattern = createSecondColumnPattern(secondClass);
    secondPattern.lastIndex = afterFirstCol;
    const secondMatch = secondPattern.exec(html);
    if (!secondMatch) {
        return null;
    }

    const secondPullDivStart = columnStartOf(secondMatch).pullDivStart;
    const secondCol = extractDivContent(html, secondPullDivStart, divTags);
    if (!secondCol) {
        return null;
    }

    // Calculate end position (including any trailing orphaned closing tags)
    let endPos = secondPullDivStart + secondCol.length;

    // Consume trailing orphaned inline closing tags and optional </div> from text-justify wrapper.
    // Pattern: optional whitespace, then any sequence of orphaned inline closing tags (e.g. </i>)
    // and optionally a </div> that closed a text-justify wrapper.
    const trailingPattern = new RegExp(
        `(\\s*(?:<\\/(?:${INLINE_TAGS.join('|')})>\\s*)*)(?:<\\/div>)?`,
        'iy'
    );
    trailingPattern.lastIndex = endPos;
    const trailingMatch = trailingPattern.exec(html);
    if (trailingMatch && trailingMatch[0].length > 0) {
        endPos += trailingMatch[0].length;
    }

    return {
        matchStart,
        endPos,
        firstContent: firstCol.content,
        secondContent: secondCol.content
    };
}

/**
 * Finds unclosed inline tags in column content and closes them.
 *
 * Bilingual posts often use patterns like:
 *   <div class="pull-right"><i><div class="text-justify">...</div></div></i></div>
 *
 * After extractDivContent captures the pull-right content, the <i> is included
 * but </i> falls outside (it comes after the pull-right closing tag in the source).
 * When buildPullColumnsHtml wraps this content, the unclosed <i> prevents xmldom
 * from matching the </div> closing tags (block close inside open inline = invalid XML),
 * causing them to be silently dropped.
 *
 * This function detects such unclosed tags and appends closing tags to fix the nesting.
 *
 * @returns Object with the fixed content and any orphaned closing tags that were consumed
 */
function closeUnclosedInlineTags(content: string): { fixedContent: string; closingTags: string } {
    let closingTags = '';

    for (const tag of INLINE_TAGS) {
        const openPattern = new RegExp(`<${tag}(?:\\s[^>]*)?>`, 'gi');
        const closePattern = new RegExp(`</${tag}>`, 'gi');
        const opens = (content.match(openPattern) || []).length;
        const closes = (content.match(closePattern) || []).length;

        for (let j = 0; j < opens - closes; j++) {
            closingTags += `</${tag}>`;
        }
    }

    return { fixedContent: content + closingTags, closingTags };
}

/**
 * Builds the pull-columns wrapper HTML for a column pair.
 * Closes any unclosed inline tags in column content to prevent xmldom
 * from dropping the wrapper's closing </div> tags.
 */
function buildPullColumnsHtml(firstClass: string, secondClass: string, firstContent: string, secondContent: string): string {
    const first = closeUnclosedInlineTags(firstContent);
    const second = closeUnclosedInlineTags(secondContent);
    return `<div class="pull-columns"><div class="${firstClass}">${first.fixedContent}</div><div class="${secondClass}">${second.fixedContent}</div></div>`;
}

/**
 * Processes pull column pairs in the HTML, wrapping them in a flex container.
 * Handles nested divs properly by counting depth.
 *
 * Both orders (pull-left + pull-right and pull-right + pull-left) are matched in a single
 * left-to-right scan, so a column already wrapped is never paired again. A second pass
 * over the output could pair the last column of one wrapper with the next column and
 * consume the wrapper's closing tag, nesting all following content inside a flex row.
 *
 * @param html - The HTML string to process
 * @returns Processed HTML with column pairs wrapped
 */
function processPullColumnPairs(html: string): string {
    const startPattern = createColumnStartPattern();
    let divTags: DivTagIndex | undefined;
    const parts: string[] = [];
    let lastIndex = 0;
    let match;

    while ((match = startPattern.exec(html)) !== null) {
        // Indexed on the first column only: most bodies have none
        divTags ??= indexDivTags(html);
        if (divTags.lastClose < match.index) {
            break; // no column after this point can be closed
        }
        const firstClass = match[2].toLowerCase();
        const secondClass = firstClass === 'pull-left' ? 'pull-right' : 'pull-left';
        const columnPair = findColumnPair(html, columnStartOf(match), secondClass, divTags);

        if (!columnPair) {
            continue;
        }

        // Add text before this match
        parts.push(html.substring(lastIndex, columnPair.matchStart));

        // Add the wrapped columns
        parts.push(buildPullColumnsHtml(firstClass, secondClass, columnPair.firstContent, columnPair.secondContent));

        lastIndex = columnPair.endPos;
        startPattern.lastIndex = columnPair.endPos;
    }

    // Add remaining text
    parts.push(html.substring(lastIndex));

    return parts.join('');
}

