import {expect} from 'chai';
import {AbstractEmbedder} from './AbstractEmbedder';
import {YoutubeEmbedder} from './YoutubeEmbedder';
import {SpotifyEmbedder} from './SpotifyEmbedder';
import {VimeoEmbedder} from './VimeoEmbedder';
import {HtmlDOMParser} from '../HtmlDOMParser';

const TOKEN = '0123456789abcdef01234567';
const marker = (id: string, type: string) => `~~~ embed:${TOKEN} ${id} ${type} ~~~`;

describe('AbstractEmbedder', () => {
    describe('getEmbedMarker', () => {
        it('should create embed marker with correct format', () => {
            const marker = AbstractEmbedder.getEmbedMarker('abc123', 'youtube', TOKEN);
            expect(marker).to.equal(`~~~ embed:${TOKEN} abc123 youtube ~~~`);
        });
    });

    describe('SAFE_EMBED_ID_PATTERN security boundary', () => {
        const embedders: AbstractEmbedder[] = [
            new YoutubeEmbedder(),
            new SpotifyEmbedder(),
            new VimeoEmbedder()
        ];
        const size = {width: 640, height: 480};

        // Characters that MUST be blocked to prevent XSS
        const dangerousChars = [
            {char: '"', name: 'double quote'},
            {char: '<', name: 'less than'},
            {char: '>', name: 'greater than'},
            {char: "'", name: 'single quote'},
            {char: ';', name: 'semicolon'},
            {char: '(', name: 'open paren'},
            {char: ')', name: 'close paren'},
            {char: '{', name: 'open brace'},
            {char: '}', name: 'close brace'},
            {char: '`', name: 'backtick'},
            {char: ' ', name: 'space (in ID)'}
        ];

        dangerousChars.forEach(({char, name}) => {
            it(`blocks embed ID containing ${name}`, () => {
                // Craft a malicious embed marker with dangerous character
                const maliciousId = `dQw4w9WgXcQ${char}onclick=alert(1)`;
                const input = marker(maliciousId, 'youtube');

                const result = AbstractEmbedder.insertAllEmbeds(embedders, input, size, TOKEN);

                // The dangerous character should prevent the regex from matching,
                // so no iframe should be created
                expect(result).to.not.include('<iframe');
                // The original marker should remain as plain text (partially)
                expect(result).to.include('~~~');
            });
        });

        it('accepts valid alphanumeric YouTube ID', () => {
            const input = marker('dQw4w9WgXcQ', 'youtube');
            const result = AbstractEmbedder.insertAllEmbeds(embedders, input, size, TOKEN);

            // YouTube now uses facade pattern instead of iframe
            expect(result).to.include('youtube-facade');
            expect(result).to.include('data-youtube-id="dQw4w9WgXcQ"');
        });

        it('accepts valid ID with allowed special characters (/?=.-)', () => {
            // These characters are allowed by the pattern [\w/?=.-]+
            // Note: YouTube IDs don't contain these chars, but Spotify does
            const input = marker('embed/playlist/37i9dQZF1DXcBWIGoYBM5M', 'spotify');
            const result = AbstractEmbedder.insertAllEmbeds(embedders, input, size, TOKEN);

            expect(result).to.include('<iframe');
            expect(result).to.include('embed/playlist/37i9dQZF1DXcBWIGoYBM5M');
        });

        it('accepts valid Spotify embed ID', () => {
            const input = marker('embed/playlist/37i9dQZF1DXcBWIGoYBM5M', 'spotify');
            const result = AbstractEmbedder.insertAllEmbeds(embedders, input, size, TOKEN);

            expect(result).to.include('<iframe');
            expect(result).to.include('spotify.com/embed/playlist/37i9dQZF1DXcBWIGoYBM5M');
        });

        it('accepts valid Vimeo embed ID (facade)', () => {
            const input = marker('123456789', 'vimeo');
            const result = AbstractEmbedder.insertAllEmbeds(embedders, input, size, TOKEN);

            expect(result).to.include('vimeo-facade');
            expect(result).to.include('data-vimeo-id="123456789"');
            expect(result).to.not.include('<iframe');
        });

        it('handles multiple embeds with one malicious', () => {
            const input = [
                marker('dQw4w9WgXcQ', 'youtube'), // valid (uses facade, not iframe)
                marker('abc"onclick=alert(1)', 'youtube'), // malicious
                marker('123456789', 'vimeo') // valid (uses facade)
            ].join(' text between ');

            const result = AbstractEmbedder.insertAllEmbeds(embedders, input, size, TOKEN);

            // All video providers use the facade pattern now - no live iframes at render time
            const iframeCount = (result.match(/<iframe/g) || []).length;
            expect(iframeCount).to.equal(0);

            // Should include the valid embeds
            expect(result).to.include('youtube-facade');
            expect(result).to.include('data-youtube-id="dQw4w9WgXcQ"');
            expect(result).to.include('data-vimeo-id="123456789"');
        });

        it('leaves a marker without this document\'s token as text', () => {
            const input = '<p>~~~ embed:dQw4w9WgXcQ youtube ~~~ and ~~~ embed:ffffffffffffffffffffffff dQw4w9WgXcQ youtube ~~~</p>';
            expect(AbstractEmbedder.insertAllEmbeds(embedders, input, size, TOKEN)).to.equal(input);
        });

        it('expands nothing without a token', () => {
            const input = `<p>${marker('dQw4w9WgXcQ', 'youtube')}</p>`;
            expect(AbstractEmbedder.insertAllEmbeds(embedders, input, size, '')).to.equal(input);
        });

        it('leaves a marker of an unknown type as it is: nothing is removed', () => {
            const inputs = [
                `<p>${marker('abc', 'nosuchprovider')} tail</p>`,
                `<p>${marker('abc', '')} tail</p>`,
                `<p><a title="~~~ embed:${TOKEN} abc x">q</a> ~~~<a title="t">r</a></p>`,
                `<ol start="~~~ embed:${TOKEN} abc x"><li>q ~~~</li></ol>`
            ];
            for (const input of inputs) {
                expect(AbstractEmbedder.insertAllEmbeds(embedders, input, size, TOKEN)).to.equal(input);
            }
        });

        it('does not expand a marker inside a tag', () => {
            const input = `<p><a href="https://example.com/" title="${marker('dQw4w9WgXcQ', 'youtube')}" rel="nofollow">x</a></p>`;
            expect(AbstractEmbedder.insertAllEmbeds(embedders, input, size, TOKEN)).to.equal(input);
        });

        it('expands a marker in text after one that stayed inside a tag', () => {
            const input = `<p><a title="${marker('dQw4w9WgXcQ', 'youtube')}">x</a> ${marker('123456789', 'vimeo')}</p>`;
            const result = AbstractEmbedder.insertAllEmbeds(embedders, input, size, TOKEN);
            expect(result).to.include(`<a title="${marker('dQw4w9WgXcQ', 'youtube')}">x</a>`);
            expect(result).to.include('data-vimeo-id="123456789"');
            expect(result).to.not.include('youtube-facade');
        });

        it('preserves text around embed markers', () => {
            const input = `Before text ${marker('dQw4w9WgXcQ', 'youtube')} After text`;
            const result = AbstractEmbedder.insertAllEmbeds(embedders, input, size, TOKEN);

            expect(result).to.include('Before text');
            expect(result).to.include('After text');
            // YouTube now uses facade pattern
            expect(result).to.include('youtube-facade');
        });
    });

    describe('marker token of a rendered body', () => {
        const parser = new HtmlDOMParser({
            ipfsPrefix: '',
            imageProxyFn: (url: string) => url,
            usertagUrlFn: (account: string) => `/@${account}`,
            hashtagUrlFn: (hashtag: string) => `/trending/${hashtag}`,
            baseUrl: 'https://hive.blog/',
            width: 640,
            height: 480,
            hideImages: false
        });
        const markedBody = (html: string) => parser.parse(`<html>${html}</html>`).getParsedDocumentAsString();
        const tokenOf = (parsed: string) => {
            const match = parsed.match(/~~~ embed:([0-9a-f]+) dQw4w9WgXcQ youtube ~~~/);
            expect(match, parsed).to.not.equal(null);
            return match?.[1] ?? '';
        };
        const video = '<p>https://www.youtube.com/watch?v=dQw4w9WgXcQ</p>';

        it('is fresh for every body the same parser renders', () => {
            const tokens = new Set(Array.from({length: 20}, () => tokenOf(markedBody(video))));
            expect(tokens.size).to.equal(20);
            for (const token of tokens) {
                expect(token).to.match(/^[0-9a-f]{24}$/);
            }
        });

        it('does not expand a marker an author copied from an earlier render', () => {
            const earlier = tokenOf(markedBody(video));
            const copied = `<p>~~~ embed:${earlier} dQw4w9WgXcQ youtube ~~~</p>`;
            const rendered = parser.embedder.insertAssets(markedBody(copied));
            expect(rendered).to.include(`~~~ embed:${earlier} dQw4w9WgXcQ youtube ~~~`);
            expect(rendered).to.not.include('youtube-facade');
        });
    });
});
