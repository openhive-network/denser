import {Remarkable} from 'remarkable';
import {Log} from '../../Log';
import {HtmlDOMParser, HtmlDOMParserError} from './embedder/HtmlDOMParser';

/** What a body references, in order of first appearance; tags and account names lowercased. */
export interface ContentMetadata {
    hashtags: string[];
    usertags: string[];
    images: string[];
    links: string[];
}

// Extraction never mutates the document, so the URL builders and asset sizes are never used.
const EXTRACTION_OPTIONS = {
    width: 640,
    height: 480,
    hideImages: false,
    baseUrl: 'https://hive.blog/',
    imageProxyFn: (url: string) => url,
    hashtagUrlFn: (tag: string) => `/trending/${tag}`,
    usertagUrlFn: (account: string) => `/@${account}`
};

/**
 * Hashtags, mentioned accounts, images and links of a markdown (or `<html>`-wrapped) body,
 * extracted the way condenser's ReplyEditor does: the body is rendered with Remarkable
 * (`html`, `breaks`) and read by the HtmlReady port in non-mutating mode. A body the parser
 * refuses (elements nested deeper than it walks) has no metadata, so that it can still be sent.
 */
export function extractContentMetadata(body: string): ContentMetadata {
    const html = /^<html>/.test(body) ? body : `<html>${new Remarkable({html: true, breaks: true}).render(body)}</html>`;
    let state;
    try {
        state = new HtmlDOMParser(EXTRACTION_OPTIONS).setMutateEnabled(false).parse(html).getState();
    } catch (error) {
        if (!(error instanceof HtmlDOMParserError)) throw error;
        // Not the error itself: its stack holds a frame per nesting level.
        Log.log().warn('content-metadata: %s, the body has no metadata', error.message);
        return {hashtags: [], usertags: [], images: [], links: []};
    }
    return {
        hashtags: [...state.hashtags],
        usertags: [...state.usertags],
        images: [...state.images],
        links: [...state.links]
    };
}
