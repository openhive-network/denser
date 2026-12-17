import {expect} from 'chai';
import {Localization} from '../Localization';
import {TagTransformingSanitizer} from './TagTransformingSanitizer';

const options = {
    iframeWidth: 100,
    iframeHeight: 100,
    addNofollowToLinks: false,
    addTargetBlankToLinks: false,
    cssClassForInternalLinks: 'internal',
    cssClassForExternalLinks: 'external',
    noImage: false,
    isLinkSafeFn: (url: string) => url != 'https://unsafe.com',
    addExternalCssClassToMatchingLinksFn: (url: string) => url != 'https://engrave.dev'
};

describe('TagTransformingSanitizer', () => {
    describe('a link the link rules refuse', () => {
        const refusing = {...options, isLinkAllowedFn: (url: string) => !url.includes('refused.example')};

        it('keeps its text and loses its attributes', () => {
            const sanitizer = new TagTransformingSanitizer(refusing, Localization.DEFAULT);
            const sanitized = sanitizer.sanitize('<a href=" https://refused.example/x " title="t" id="i">text</a> <a href="https://example.com">ok</a>');
            expect(sanitized).to.equal('<a dir="auto">text</a> <a href="https://example.com" dir="auto" class="external">ok</a>');
        });

        it('is not asked about an anchor without a target', () => {
            const sanitizer = new TagTransformingSanitizer({...options, isLinkAllowedFn: () => false}, Localization.DEFAULT);
            expect(sanitizer.sanitize('<a id="anchor">Example</a>')).to.equal('<a id="anchor" dir="auto" class="internal">Example</a>');
        });
    });

    describe('a', () => {
        [
            {
                description: 'should add internal class to internal links',
                input: '<a href="https://engrave.dev">Example</a>',
                expected: '<a href="https://engrave.dev" dir="auto" class="internal">Example</a>'
            },
            {
                description: 'should add external class to external links',
                input: '<a href="https://example.com">Example</a>',
                expected: '<a href="https://example.com" dir="auto" class="external">Example</a>'
            },
            {
                description: 'should remove unwanted attributes',
                input: '<a href="https://engrave.dev" media="all">engrave.dev</a>',
                expected: '<a href="https://engrave.dev" dir="auto" class="internal">engrave.dev</a>'
            },
            {
                description: 'should allow anchor links with no href',
                input: '<a id="anchor">Example</a>',
                expected: '<a id="anchor" dir="auto" class="internal">Example</a>'
            },
            {
                description: 'should drop an author-written rel and a named target on an internal link',
                input: '<a href="https://engrave.dev" rel="opener" target="hivewallet">Example</a>',
                expected: '<a href="https://engrave.dev" dir="auto" class="internal">Example</a>'
            },
            {
                description: 'should keep target _blank on an internal link, with rel noopener only',
                input: '<a href="https://engrave.dev" target="_blank" rel="opener">Example</a>',
                expected: '<a href="https://engrave.dev" target="_blank" dir="auto" rel="noopener" class="internal">Example</a>'
            },
            {
                description: 'should drop rel and target on a link with no href',
                input: '<a id="anchor" rel="opener" target="_top">Example</a>',
                expected: '<a id="anchor" dir="auto" class="internal">Example</a>'
            },
            {
                description: 'should keep dir="auto" on a link',
                input: '<a href="https://engrave.dev" dir="auto">@name</a>',
                expected: '<a href="https://engrave.dev" dir="auto" class="internal">@name</a>'
            },
            {
                description: 'should replace a direction the author picks for a link with dir="auto"',
                input: '<a href="https://engrave.dev" dir="rtl">@name</a> <a href="https://engrave.dev" dir="ltr">#tag</a>',
                expected: '<a href="https://engrave.dev" dir="auto" class="internal">@name</a> <a href="https://engrave.dev" dir="auto" class="internal">#tag</a>'
            },
            {
                description: 'should trim href',
                input: '<a href=" https://engrave.dev ">Example</a>',
                expected: '<a href="https://engrave.dev" dir="auto" class="internal">Example</a>'
            },
            // TODO: Fix phishing link title attribute - see #801
            // {
            //     description: 'should mark unsafe links as potentially phishing',
            //     input: '<a href="https://unsafe.com">Example</a>',
            //     expected:
            //         '<a href="https://unsafe.com" rel="noopener" title="Link expanded to plain text; beware of a potential phishing attempt" target="_self" class="external">Example</a>'
            // },
            {
                description: 'should not allow invalid schemes',
                input: '<a href="ptth://engrave.dev">Example</a>',
                expected: '<a dir="auto" class="external">Example</a>'
            }
        ].forEach(({description, expected, input}) => {
            it(description, () => {
                const sanitizer = new TagTransformingSanitizer(options, Localization.DEFAULT);
                const sanitized = sanitizer.sanitize(input);
                expect(sanitized).to.be.equal(expected);
            });
        });
    });

    describe('lists, quotes and tables', () => {
        it('take their direction from their own text, whatever direction the author wrote', () => {
            const sanitizer = new TagTransformingSanitizer(options, Localization.DEFAULT);
            const sanitized = sanitizer.sanitize(
                '<ul dir="rtl"><li>a</li></ul><ol dir="ltr" start="3" reversed><li>b</li></ol><blockquote dir="rtl">c</blockquote><table dir="rtl"><tr><td>d</td></tr></table>'
            );
            expect(sanitized).to.equal(
                '<ul dir="auto"><li dir="auto">a</li></ul><ol dir="auto" start="3"><li dir="auto">b</li></ol><blockquote dir="auto">c</blockquote><table dir="auto"><tr><td dir="auto">d</td></tr></table>'
            );
        });
    });

    describe('paragraphs, headings, cells, centered blocks and divs', () => {
        it('take their direction from their own text, whatever direction the author wrote', () => {
            const sanitizer = new TagTransformingSanitizer(options, Localization.DEFAULT);
            const sanitized = sanitizer.sanitize(
                '<p dir="ltr">a<br>Denser b</p><h2 dir="rtl">c</h2><center dir="ltr">d</center><div class="text-center" dir="rtl">e</div>' +
                    '<table><tr><th dir="ltr" style="text-align:center">f</th><td dir="rtl" style="text-align:right">g</td></tr></table>'
            );
            expect(sanitized).to.equal(
                '<p dir="auto">a<br />Denser b</p><h2 dir="auto">c</h2><center dir="auto">d</center><div class="text-center" dir="auto">e</div>' +
                    '<table dir="auto"><tr><th dir="auto" style="text-align:center">f</th><td dir="auto" style="text-align:right">g</td></tr></table>'
            );
        });

        it('give a details block and its summary each the direction of its own text', () => {
            const sanitizer = new TagTransformingSanitizer(options, Localization.DEFAULT);
            expect(sanitizer.sanitize('<details dir="rtl"><summary dir="rtl">Click to expand.</summary>a</details>')).to.equal(
                '<details dir="auto"><summary dir="auto">Click to expand.</summary>a</details>'
            );
        });

        it('leave a text-rtl div the direction its class gives', () => {
            const sanitizer = new TagTransformingSanitizer(options, Localization.DEFAULT);
            expect(sanitizer.sanitize('<div class="text-rtl" dir="ltr">a</div>')).to.equal('<div class="text-rtl">a</div>');
        });
    });

    describe('img', () => {
        const authorHints = '<img src="https://proxy.test/a.jpg" srcset="https://x.example/t.jpg 2x" sizes="50vw" loading="eager" fetchpriority="high">';

        it('drops the srcset, sizes and eager loading an image carries itself', () => {
            const sanitized = new TagTransformingSanitizer(options, Localization.DEFAULT).sanitize(authorHints);
            expect(sanitized).to.equal('<img src="https://proxy.test/a.jpg" loading="lazy" decoding="async" />');
        });

        it('takes srcset, sizes and priority from the renderer hints for the image src', () => {
            const hints = new Map([['https://proxy.test/a.jpg', {srcset: 'https://proxy.test/480/a.jpg 480w', sizes: '100vw', prioritized: true}]]);
            const sanitized = new TagTransformingSanitizer(options, Localization.DEFAULT).sanitize(authorHints, undefined, hints);
            expect(sanitized).to.equal(
                '<img src="https://proxy.test/a.jpg" srcset="https://proxy.test/480/a.jpg 480w" sizes="100vw" loading="eager" fetchpriority="high" decoding="async" />'
            );
        });

        it('applies no hints recorded for another src', () => {
            const hints = new Map([['https://proxy.test/b.jpg', {srcset: 'https://proxy.test/480/b.jpg 480w', prioritized: true}]]);
            const sanitized = new TagTransformingSanitizer(options, Localization.DEFAULT).sanitize(authorHints, undefined, hints);
            expect(sanitized).to.equal('<img src="https://proxy.test/a.jpg" loading="lazy" decoding="async" />');
        });
    });

    describe('iframe', () => {
        const iframeSrc = (html: string) => {
            const match = html.match(/<iframe[^>]* src="([^"]*)"/);
            return match ? match[1].replace(/&amp;/g, '&') : null;
        };

        [
            ['https://www.youtube.com/embed/KOnk7Nbqkhs', 'https://www.youtube.com/embed/KOnk7Nbqkhs'],
            ['https://player.twitch.tv/?channel=tfue', 'https://player.twitch.tv/?channel=tfue'],
            ['https://player.vimeo.com/video/179213493', 'https://player.vimeo.com/video/179213493'],
            ['https://3speak.online/embed?v=threespeak/iaarkpvf', 'https://play.3speak.tv/watch?v=threespeak/iaarkpvf&mode=iframe&layout=desktop']
        ].forEach(([src, expected]) => {
            it(`should keep a player iframe: ${src}`, () => {
                const sanitizer = new TagTransformingSanitizer(options, Localization.DEFAULT);
                expect(iframeSrc(sanitizer.sanitize(`<iframe src="${src}"></iframe>`))).to.equal(expected);
            });
        });

        [
            'https://www-youtube.com/embed/abc',
            'https://wwwqyoutube.com/embed/abc',
            'https://player-twitch.tv/?channel=abc',
            'https://playerqvimeo.com/video/123',
            'https://wqsoundcloud.com/player/?url=x&a=b',
            'https://example.org/frame?u=https://www.reddit.com/r/a/comments/b/c',
            'https://example.org/https://twitter.com/a/status/1'
        ].forEach((src) => {
            it(`should not keep an iframe from another host: ${src}`, () => {
                const sanitizer = new TagTransformingSanitizer(options, Localization.DEFAULT);
                const sanitized = sanitizer.sanitize(`<iframe src="${src}"></iframe>`);
                expect(sanitized).not.to.contain('<iframe');
                expect(sanitized).to.contain('(Unsupported ');
            });
        });
    });
});
