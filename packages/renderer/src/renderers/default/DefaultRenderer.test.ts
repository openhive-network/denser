import {expect} from 'chai';
import {JSDOM} from 'jsdom';
import 'mocha';
import {Log} from '../../Log';
import {DefaultRenderer, RendererOptions} from './DefaultRenderer';
import {TwitterPlugin} from './plugins/TwitterPlugin';

describe('DefaultRender', () => {
    const defaultOptions: RendererOptions = {
        baseUrl: 'https://hive.blog/',
        breaks: true,
        skipSanitization: false,
        allowInsecureScriptTags: false,
        addTargetBlankToLinks: true,
        cssClassForInternalLinks: 'hive-test',
        cssClassForExternalLinks: 'hive-test external',
        addNofollowToLinks: true,
        doNotShowImages: false,
        assetsWidth: 640,
        assetsHeight: 480,
        imageProxyFn: (url: string) => url,
        usertagUrlFn: (account: string) => `https://hive.blog/@${account}`,
        hashtagUrlFn: (hashtag: string) => `/trending/${hashtag}`,
        isLinkSafeFn: (_url: string) => true, // !!url.match(/^(\/(?!\/)|https:\/\/hive.blog)/),
        addExternalCssClassToMatchingLinksFn: (url: string) => !url.match(/^(\/(?!\/)|https:\/\/hive.blog)/),
        plugins: []
    };

    const tests = [
        {name: 'Renders H1 headers correctly', raw: `# Header H1`, expected: '<h1 dir="auto">Header H1</h1>'},
        {name: 'Renders H4 headers correctly', raw: `#### Header H4`, expected: '<h4 dir="auto">Header H4</h4>'},
        {
            name: 'Renders headers and paragraphs correctly',
            raw: '# Header H1\n\nSome paragraph\n\n## Header H2\n\nAnother paragraph',
            expected: '<h1 dir="auto">Header H1</h1>\n<p dir="auto">Some paragraph</p>\n<h2 dir="auto">Header H2</h2>\n<p dir="auto">Another paragraph</p>'
        },
        {
            name: 'Renders hive mentions correctly',
            raw: 'Content @noisy another content',
            expected: '<p dir="auto">Content <a href="https://hive.blog/@noisy" dir="auto" class="hive-test">@noisy</a> another content</p>'
        },
        {
            name: 'Renders a lite mention by DID as a link to the lite profile, showing its name',
            raw: 'Thanks @did:lite:alice and @did:lite:Bob.Two-x!',
            expected:
                '<p dir="auto">Thanks <a href="https://hive.blog/@did:lite:alice" title="did:lite:alice" dir="auto" class="hive-test">@alice</a> and ' +
                '<a href="https://hive.blog/@did:lite:bob.two-x" title="did:lite:bob.two-x" dir="auto" class="hive-test">@bob.two-x</a>!</p>'
        },
        {
            name: 'Keeps a lite mention with an invalid lite name as text, without linking @did',
            raw: 'Hi @did:lite:ab there',
            expected: '<p dir="auto">Hi @did:lite:ab there</p>'
        },
        {
            name: 'Renders hive hashtags correctly',
            raw: 'Content #pl-nuda another content',
            expected: '<p dir="auto">Content <a href="/trending/pl-nuda" dir="auto" class="hive-test">#pl-nuda</a> another content</p>'
        },
        {
            name: 'Allows links embedded via <a> tags',
            raw: '<a href="https://hive.blog/utopian-io/@blockchainstudio/drugswars-revenue-and-transaction-analysis" class="hive-test">Drugwars - revenue and transaction analysis</a>',
            expected:
                '<p dir="auto"><a href="https://hive.blog/utopian-io/@blockchainstudio/drugswars-revenue-and-transaction-analysis" dir="auto" class="hive-test">Drugwars - revenue and transaction analysis</a></p>'
        },
        {
            name: 'Allows links embedded via <a> tags inside of markdown headers',
            raw: "## <a href='https://hive.blog/utopian-io/@blockchainstudio/drugswars-revenue-and-transaction-analysis' class='hive-test'>Drugwars - revenue and transaction analysis</a>",
            expected:
                '<h2 dir="auto"><a href="https://hive.blog/utopian-io/@blockchainstudio/drugswars-revenue-and-transaction-analysis" dir="auto" class="hive-test">Drugwars - revenue and transaction analysis</a></h2>'
        },
        {
            name: 'Allow for anchor id tags',
            raw: "<a id='anchor'></a>",
            expected: '<p dir="auto"><a id="anchor" dir="auto" class="hive-test"></a></p>'
        },
        {
            name: 'Allows links embedded via <a> tags with additional class added when condition is matching',
            raw: '<a href="https://www.google.com" class="hive-test">Google</a>',
            expected: '<p dir="auto"><a href="https://www.google.com" dir="auto" class="hive-test external">Google</a></p>'
        },
        {
            name: 'Should remove additional unsafe attributes from a tag',
            raw: "<a fake='test'></a>",
            expected: '<p dir="auto"><a dir="auto" class="hive-test"></a></p>'
        },
        {
            name: 'Spotify playlist link should be embedded correctly',
            raw: 'https://open.spotify.com/playlist/1zLvUhumbFIEdfxYQcgUxk',
            expected:
                '<p dir="auto"><div class="videoWrapper"><iframe src="https://open.spotify.com/embed/playlist/1zLvUhumbFIEdfxYQcgUxk" width="640" height="480" frameborder="0" webkitallowfullscreen mozallowfullscreen allowfullscreen allow="encrypted-media" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerpolicy="origin" loading="lazy"></iframe></div></p>'
        },
        {
            name: 'Spotify track link should be embedded correctly',
            raw: 'https://open.spotify.com/track/3Qm86XLflmIXVm1wcwkgDK',
            expected:
                '<p dir="auto"><div class="videoWrapper"><iframe src="https://open.spotify.com/embed/track/3Qm86XLflmIXVm1wcwkgDK" width="640" height="480" frameborder="0" webkitallowfullscreen mozallowfullscreen allowfullscreen allow="encrypted-media" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerpolicy="origin" loading="lazy"></iframe></div></p>'
        },
        {
            name: 'Spotify album link should be embedded correctly',
            raw: 'https://open.spotify.com/album/1zLvUhumbFIEdfxYQcgUxk',
            expected:
                '<p dir="auto"><div class="videoWrapper"><iframe src="https://open.spotify.com/embed/album/1zLvUhumbFIEdfxYQcgUxk" width="640" height="480" frameborder="0" webkitallowfullscreen mozallowfullscreen allowfullscreen allow="encrypted-media" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerpolicy="origin" loading="lazy"></iframe></div></p>'
        },
        {
            name: 'Spotify episode link should be embedded correctly',
            raw: 'https://open.spotify.com/episode/1zLvUhumbFIEdfxYQcgUxk',
            expected:
                '<p dir="auto"><div class="videoWrapper"><iframe src="https://open.spotify.com/embed-podcast/episode/1zLvUhumbFIEdfxYQcgUxk" width="640" height="480" frameborder="0" webkitallowfullscreen mozallowfullscreen allowfullscreen allow="encrypted-media" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerpolicy="origin" loading="lazy"></iframe></div></p>'
        },
        {
            name: 'Spotify show link should be embedded correctly',
            raw: 'https://open.spotify.com/show/1zLvUhumbFIEdfxYQcgUxk',
            expected:
                '<p dir="auto"><div class="videoWrapper"><iframe src="https://open.spotify.com/embed-podcast/show/1zLvUhumbFIEdfxYQcgUxk" width="640" height="480" frameborder="0" webkitallowfullscreen mozallowfullscreen allowfullscreen allow="encrypted-media" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerpolicy="origin" loading="lazy"></iframe></div></p>'
        },
        {
            name: 'Spotify artist link should be embedded correctly',
            raw: 'https://open.spotify.com/artist/1zLvUhumbFIEdfxYQcgUxk',
            expected:
                '<p dir="auto"><div class="videoWrapper"><iframe src="https://open.spotify.com/embed/artist/1zLvUhumbFIEdfxYQcgUxk" width="640" height="480" frameborder="0" webkitallowfullscreen mozallowfullscreen allowfullscreen allow="encrypted-media" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerpolicy="origin" loading="lazy"></iframe></div></p>'
        },
        {
            name: 'Spotify embed playlist via iframe should be embedded correctly',
            raw: '<iframe src="https://open.spotify.com/embed/playlist/1zLvUhumbFIEdfxYQcgUxk" width="640" height="360" frameborder="0" webkitallowfullscreen mozallowfullscreen allowfullscreen></iframe>',
            expected:
                '<div class="videoWrapper" dir="auto"><iframe src="https://open.spotify.com/embed/playlist/1zLvUhumbFIEdfxYQcgUxk" width="640" height="480" frameborder="0" allowfullscreen="allowfullscreen" webkitallowfullscreen="webkitallowfullscreen" mozallowfullscreen="mozallowfullscreen" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerpolicy="origin" loading="lazy"></iframe></div>'
        },
        {
            name: 'Spotify embed track via iframe should be embedded correctly',
            raw: '<iframe src="https://open.spotify.com/embed/track/3Qm86XLflmIXVm1wcwkgDK" width="640" height="360" frameborder="0" webkitallowfullscreen mozallowfullscreen allowfullscreen></iframe>',
            expected:
                '<div class="videoWrapper" dir="auto"><iframe src="https://open.spotify.com/embed/track/3Qm86XLflmIXVm1wcwkgDK" width="640" height="480" frameborder="0" allowfullscreen="allowfullscreen" webkitallowfullscreen="webkitallowfullscreen" mozallowfullscreen="mozallowfullscreen" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerpolicy="origin" loading="lazy"></iframe></div>'
        },
        {
            name: 'Spotify embed album via iframe should be embedded correctly',
            raw: '<iframe src="https://open.spotify.com/embed/album/1zLvUhumbFIEdfxYQcgUxk" width="640" height="360" frameborder="0" webkitallowfullscreen mozallowfullscreen allowfullscreen></iframe>',
            expected:
                '<div class="videoWrapper" dir="auto"><iframe src="https://open.spotify.com/embed/album/1zLvUhumbFIEdfxYQcgUxk" width="640" height="480" frameborder="0" allowfullscreen="allowfullscreen" webkitallowfullscreen="webkitallowfullscreen" mozallowfullscreen="mozallowfullscreen" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerpolicy="origin" loading="lazy"></iframe></div>'
        },
        {
            name: 'Spotify embed episode via iframe should be embedded correctly',
            raw: '<iframe src="https://open.spotify.com/embed-podcast/episode/1zLvUhumbFIEdfxYQcgUxk" width="640" height="360" frameborder="0" webkitallowfullscreen mozallowfullscreen allowfullscreen></iframe>',
            expected:
                '<div class="videoWrapper" dir="auto"><iframe src="https://open.spotify.com/embed-podcast/episode/1zLvUhumbFIEdfxYQcgUxk" width="640" height="480" frameborder="0" allowfullscreen="allowfullscreen" webkitallowfullscreen="webkitallowfullscreen" mozallowfullscreen="mozallowfullscreen" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerpolicy="origin" loading="lazy"></iframe></div>'
        },
        {
            name: 'Spotify embed show via iframe should be embedded correctly',
            raw: '<iframe src="https://open.spotify.com/embed-podcast/show/1zLvUhumbFIEdfxYQcgUxk" width="640" height="360" frameborder="0" webkitallowfullscreen mozallowfullscreen allowfullscreen></iframe>',
            expected:
                '<div class="videoWrapper" dir="auto"><iframe src="https://open.spotify.com/embed-podcast/show/1zLvUhumbFIEdfxYQcgUxk" width="640" height="480" frameborder="0" allowfullscreen="allowfullscreen" webkitallowfullscreen="webkitallowfullscreen" mozallowfullscreen="mozallowfullscreen" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerpolicy="origin" loading="lazy"></iframe></div>'
        },
        {
            name: 'Spotify embed artist via iframe should be embedded correctly',
            raw: '<iframe src="https://open.spotify.com/embed/artist/1zLvUhumbFIEdfxYQcgUxk" width="640" height="360" frameborder="0" webkitallowfullscreen mozallowfullscreen allowfullscreen></iframe>',
            expected:
                '<div class="videoWrapper" dir="auto"><iframe src="https://open.spotify.com/embed/artist/1zLvUhumbFIEdfxYQcgUxk" width="640" height="480" frameborder="0" allowfullscreen="allowfullscreen" webkitallowfullscreen="webkitallowfullscreen" mozallowfullscreen="mozallowfullscreen" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerpolicy="origin" loading="lazy"></iframe></div>'
        },
        {
            name: 'Youtube link with www should be embedded correctly',
            raw: 'https://www.youtube.com/watch?v=0nFkmd-A7jA',
            expected:
                '<p dir="auto"><div class="videoWrapper"><div class="youtube-facade embed-facade" data-embed="youtube" data-youtube-id="0nFkmd-A7jA" data-width="640" data-height="480" data-thumb="https://img.youtube.com/vi/0nFkmd-A7jA/hqdefault.jpg"><button class="youtube-play-btn embed-play-btn" aria-label="Play video"></button></div></div></p>'
        },
        {
            name: 'Youtube link without www should be embedded correctly',
            raw: 'https://youtube.com/watch?v=0nFkmd-A7jA',
            expected:
                '<p dir="auto"><div class="videoWrapper"><div class="youtube-facade embed-facade" data-embed="youtube" data-youtube-id="0nFkmd-A7jA" data-width="640" data-height="480" data-thumb="https://img.youtube.com/vi/0nFkmd-A7jA/hqdefault.jpg"><button class="youtube-play-btn embed-play-btn" aria-label="Play video"></button></div></div></p>'
        },
        {
            name: 'Youtube link with embed should be embedded correctly',
            raw: 'https://www.youtube.com/embed/0nFkmd-A7jA',
            expected:
                '<p dir="auto"><div class="videoWrapper"><div class="youtube-facade embed-facade" data-embed="youtube" data-youtube-id="0nFkmd-A7jA" data-width="640" data-height="480" data-thumb="https://img.youtube.com/vi/0nFkmd-A7jA/hqdefault.jpg"><button class="youtube-play-btn embed-play-btn" aria-label="Play video"></button></div></div></p>'
        },
        {
            name: 'Youtube shorted link with watch should be embedded correctly',
            raw: 'https://youtu.be/watch?v=0nFkmd-A7jA',
            expected:
                '<p dir="auto"><div class="videoWrapper"><div class="youtube-facade embed-facade" data-embed="youtube" data-youtube-id="0nFkmd-A7jA" data-width="640" data-height="480" data-thumb="https://img.youtube.com/vi/0nFkmd-A7jA/hqdefault.jpg"><button class="youtube-play-btn embed-play-btn" aria-label="Play video"></button></div></div></p>',
            skip: true // TODO: Fix YouTube shortened link parsing - see #801
        },
        {
            name: 'Youtube shorted link should be embedded correctly',
            raw: 'https://youtu.be/0nFkmd-A7jA',
            expected:
                '<p dir="auto"><div class="videoWrapper"><div class="youtube-facade embed-facade" data-embed="youtube" data-youtube-id="0nFkmd-A7jA" data-width="640" data-height="480" data-thumb="https://img.youtube.com/vi/0nFkmd-A7jA/hqdefault.jpg"><button class="youtube-play-btn embed-play-btn" aria-label="Play video"></button></div></div></p>'
        },
        {
            name: 'Youtube embed via iframe should be embedded correctly',
            raw: '<iframe width="560" height="315" src="https://www.youtube.com/embed/0nFkmd-A7jA" frameborder="0" allowfullscreen></iframe>',
            expected:
                '<div class="videoWrapper" dir="auto"><iframe src="https://www.youtube.com/embed/0nFkmd-A7jA" width="640" height="480" frameborder="0" allowfullscreen="allowfullscreen" webkitallowfullscreen="webkitallowfullscreen" mozallowfullscreen="mozallowfullscreen" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerpolicy="origin" loading="lazy"></iframe></div>'
        },
        {
            name: 'Vimeo link via iframe should be embedded correctly',
            raw: '<iframe src="https://player.vimeo.com/video/174544848?byline=0" width="640" height="360" frameborder="0" webkitallowfullscreen mozallowfullscreen allowfullscreen></iframe>',
            expected:
                '<div class="videoWrapper" dir="auto"><iframe frameborder="0" allowfullscreen="allowfullscreen" webkitallowfullscreen="webkitallowfullscreen" mozallowfullscreen="mozallowfullscreen" src="https://player.vimeo.com/video/174544848" width="640" height="480" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" referrerpolicy="origin" loading="lazy"></iframe></div>'
        },
        {
            name: 'Vimeo link should be embedded correctly',
            raw: 'https://vimeo.com/174544848',
            expected:
                '<p dir="auto"><div class="videoWrapper"><div class="vimeo-facade embed-facade" data-embed="vimeo" data-vimeo-id="174544848" data-width="640" data-height="480" data-thumb="https://vumbnail.com/174544848.jpg"><button class="embed-play-btn" aria-label="Play video"></button></div></div></p>'
        },
        {
            name: 'Vimeo link without player should be embedded correctly',
            raw: 'https://vimeo.com/174544848',
            expected:
                '<p dir="auto"><div class="videoWrapper"><div class="vimeo-facade embed-facade" data-embed="vimeo" data-vimeo-id="174544848" data-width="640" data-height="480" data-thumb="https://vumbnail.com/174544848.jpg"><button class="embed-play-btn" aria-label="Play video"></button></div></div></p>'
        }
    ];

    tests.forEach((test) => {
        const testFn = test.skip ? it.skip : it;
        testFn(test.name, () => {
            const renderer = new DefaultRenderer(defaultOptions);
            const rendered = renderer.render(test.raw).trim();

            const renderedNode = JSDOM.fragment(rendered);
            const comparisonNode = JSDOM.fragment(test.expected);

            Log.log().debug('rendered', rendered);
            Log.log().debug('expected', test.expected);

            expect(renderedNode.isEqualNode(comparisonNode)).to.be.equal(true);
        });
    });

    it('Gives a details block and its summary the direction of their own text', () => {
        const renderer = new DefaultRenderer(defaultOptions);
        const rendered = renderer.render('<details>\n<summary>Click to expand.</summary>\n\nHidden text\n\n</details>');
        const summary = JSDOM.fragment(rendered).querySelector('details > summary');

        expect(summary?.textContent).to.equal('Click to expand.');
        expect(summary?.getAttribute('dir')).to.equal('auto');
        expect(summary?.parentElement?.getAttribute('dir')).to.equal('auto');
    });

    it('Allows insecure script tags when allowInsecureScriptTags = true', () => {
        const renderer = new DefaultRenderer({...defaultOptions, allowInsecureScriptTags: true});
        const insecureContent = '<script src="">';
        renderer.render(insecureContent);
    });

    it('Does not allow insecure script tags when allowInsecureScriptTags = false', () => {
        const renderer = new DefaultRenderer({
            ...defaultOptions,
            skipSanitization: true,
            allowInsecureScriptTags: false
        });
        const insecureContent = '<script src="">';
        expect(() => renderer.render(insecureContent)).to.throw(/insecure content/);
    });

    it('Rejects mixed image tag', () => {
        const renderer = new DefaultRenderer({...defaultOptions});
        const markup = `<img src="![img.jpg](https://img.jpg)"/>`;
        const rendered = renderer.render(markup);

        const expected = `<p dir="auto"><img src="brokenimg.jpg" /></p>\n`;
        expect(rendered).to.be.equal(expected);
    });

    it('Should convert new lines to <br /> tags if breaks options is set to true for markdown input', () => {
        const renderer = new DefaultRenderer({...defaultOptions, breaks: true});
        const rendered = renderer.render(`test\ntest`).trim();
        expect(rendered).to.be.equal('<p dir="auto">test<br />\ntest</p>');
    });

    it('Should not convert new lines to <br> tags if breaks options is set to false for markdown input', () => {
        const renderer = new DefaultRenderer({...defaultOptions, breaks: false});
        const rendered = renderer.render(`test\ntest`).trim();
        expect(rendered).to.be.equal('<p dir="auto">test\ntest</p>');
    });

    it('Should not convert new lines to <br> tags if breaks options is set to true for html input', () => {
        const renderer = new DefaultRenderer({...defaultOptions, breaks: true});
        const rendered = renderer.render(`<p>test\ntest</p>`).trim();
        expect(rendered).to.be.equal('<p dir="auto">test\ntest</p>');
    });

    it('Gives a paragraph one direction for all its lines, the line after a break included', () => {
        const renderer = new DefaultRenderer({...defaultOptions, breaks: true});
        const rendered = renderer.render('مرحبا بكم\nDenser هو واجهة.\n\nAn English paragraph.').trim();
        expect(rendered).to.be.equal('<p dir="auto">مرحبا بكم<br />\nDenser هو واجهة.</p>\n<p dir="auto">An English paragraph.</p>');
    });

    it('Embeds a tweet the Twitter plugin found in a paragraph', () => {
        const renderer = new DefaultRenderer({...defaultOptions, plugins: [new TwitterPlugin()]});
        const rendered = renderer.render('https://x.com/hiveblocks/status/1234567890');
        expect(rendered).to.include(
            '<div id="tweet-1234567890-" class="twitter-tweet"><a href="https://x.com/hiveblocks/status/1234567890" target="_blank">https://x.com/hiveblocks/status/1234567890</a></div>'
        );
        expect(rendered).to.not.include('twitter-id-');
    });

    [
        `[Claim Rewards](https://t.co/IG04Mvq8bL)`,
        `Claim here https://t.co/IG04Mvq8bL now`,
        `<a href="HTTPS://T.CO/IG04Mvq8bL">Claim Rewards</a>`,
        `<a href="https://claim-hive%2Eblog/rewards">Claim Rewards</a>`,
        `<a href="https://claim-hive\u3002blog/rewards">Claim Rewards</a>`
    ].forEach((raw) => {
        it(`Should render a listed domain as text, not a link (${raw})`, () => {
            const renderer = new DefaultRenderer(defaultOptions);
            const rendered = renderer.render(raw).trim();
            expect(rendered).to.not.contain('<a ');
            expect(rendered).to.contain('class="phishy"');
        });
    });

    it('Should render every link as text if doNotShowLinks option is set to true', () => {
        const renderer = new DefaultRenderer({...defaultOptions, doNotShowLinks: true});
        const rendered = renderer
            .render(`[Claim Rewards](https://example.com/rewards) see https://example.org/x and <a href="https://hive.blog/@user">here</a>`)
            .trim();
        expect(rendered).to.not.contain('<a ');
        expect(rendered).to.contain('https://example.com/rewards');
        expect(rendered).to.contain('https://example.org/x');
    });

    [
        `<script></script x><a href="//stemitwallet.com/x">Claim Rewards</a></script>`,
        `text <script></script ><a href="//stemitwallet.com/x">Claim Rewards</a></script> tail`,
        `<html><script></SCRIPT><a href="//stemitwallet.com/x">Claim Rewards</a></script></html>`,
        `<iframe src="https://example.com/x"><a href="//stemitwallet.com/x"><img src="https://example.com/a.png"></a></iframe>`
    ].forEach((raw) => {
        it(`Should not link a listed domain from markup the link rules used to miss (${raw})`, () => {
            for (const options of [defaultOptions, {...defaultOptions, doNotShowLinks: true}]) {
                const rendered = new DefaultRenderer(options).render(raw);
                expect(rendered).to.not.contain('<a ');
                expect(rendered).to.not.contain('href');
            }
        });
    });

    it('Should keep mention and tag links if doNotShowLinks option is set to true', () => {
        const renderer = new DefaultRenderer({...defaultOptions, doNotShowLinks: true});
        const rendered = renderer.render('Content @noisy and #pl-nuda').trim();
        expect(rendered).to.equal(
            '<p dir="auto">Content <a href="https://hive.blog/@noisy" dir="auto" class="hive-test">@noisy</a> and <a href="/trending/pl-nuda" dir="auto" class="hive-test">#pl-nuda</a></p>'
        );
    });

    it('Isolates mention and hashtag links in a right-to-left line, so they read "@name" and "#tag"', () => {
        const rendered = new DefaultRenderer(defaultOptions).render('تمت المراجعة بواسطة @guest4test2 ضمن وسم #test.').trim();
        expect(rendered).to.equal(
            '<p dir="auto">تمت المراجعة بواسطة <a href="https://hive.blog/@guest4test2" dir="auto" class="hive-test">@guest4test2</a> ضمن وسم ' +
                '<a href="/trending/test" dir="auto" class="hive-test">#test</a>.</p>'
        );
    });

    it('Isolates a link whose text is a URL in a right-to-left line, so its trailing "/" stays at its end', () => {
        const rendered = new DefaultRenderer(defaultOptions).render('- الموقع الرسمي: https://sbaq.app/\n- [https://sbaq.app/](https://sbaq.app/)').trim();
        expect(rendered).to.equal(
            '<ul dir="auto">\n<li dir="auto">الموقع الرسمي: <a href="https://sbaq.app/" dir="auto" class="hive-test external">https://sbaq.app/</a></li>\n' +
                '<li dir="auto"><a href="https://sbaq.app/" dir="auto" class="hive-test external">https://sbaq.app/</a></li>\n</ul>'
        );
    });

    it('Should keep links if doNotShowLinks option is not set', () => {
        const renderer = new DefaultRenderer(defaultOptions);
        const rendered = renderer.render(`[Docs](https://example.com/docs)`).trim();
        expect(rendered).to.contain('<a href="https://example.com/docs"');
    });

    ['https://microsoft.com/', 'https://example.com/?ref=t.co', 'https://hive.blog/@user'].forEach((href) => {
        it(`Should keep a link whose host is not listed (${href})`, () => {
            const renderer = new DefaultRenderer(defaultOptions);
            const rendered = renderer.render(`<a href="${href}">link</a>`).trim();
            expect(rendered).to.contain(`href="${href}"`);
            expect(rendered).to.not.contain('class="phishy"');
        });
    });

    ['https://hive.blog.evil.com/x', 'https://hive.blog@evil.com/x'].forEach((href) => {
        it(`Should render a link naming the site but leading elsewhere as text (${href})`, () => {
            const renderer = new DefaultRenderer(defaultOptions);
            const rendered = renderer.render(`<a href="${href}">hive.blog</a>`).trim();
            expect(rendered).to.not.contain('<a ');
        });
    });

    it('Should keep a relative link whose text names the site', () => {
        const renderer = new DefaultRenderer(defaultOptions);
        const rendered = renderer.render(`<a href="/@user/post">my post on hive.blog</a>`).trim();
        expect(rendered).to.contain('href="/@user/post"');
    });

    it('Should add <pre> tag to hide images if doNotShowImages option is set to true', () => {
        const renderer = new DefaultRenderer({...defaultOptions, doNotShowImages: true});
        const rendered = renderer.render(`![img.jpg](https://img.jpg)`).trim();
        expect(rendered).to.be.equal('<p dir="auto"></p><pre>https://img.jpg</pre><p dir="auto"></p>');
    });

    it('Should add <pre> tag to hide images if doNotShowImages option is set to true for html input', () => {
        const renderer = new DefaultRenderer({...defaultOptions, doNotShowImages: true});
        const rendered = renderer.render(`<img src="https://img.jpg" />`).trim();
        expect(rendered).to.be.equal('<p dir="auto"></p><pre>https://img.jpg</pre><p dir="auto"></p>');
    });

    [
        '/ipfs/QmQqzMTavQgT4f4T5v6PWBp7XNKtoPmC9jvn12WPT3gkSE',
        '//ipfs/QmQqzMTavQgT4f4T5v6PWBp7XNKtoPmC9jvn12WPT3gkSE',
        `ipfs://QmQqzMTavQgT4f4T5v6PWBp7XNKtoPmC9jvn12WPT3gkSE`
    ].forEach((ipfsLink) => {
        it(`Should prefix ifps link (${ipfsLink}) with ipfsPrefix`, () => {
            const renderer = new DefaultRenderer({...defaultOptions, ipfsPrefix: 'https://gateway.io/ipfs'});
            const rendered = renderer.render(`![img.jpg](${ipfsLink})`).trim();
            expect(rendered).to.be.equal('<p dir="auto"><img src="https://gateway.io/ipfs/QmQqzMTavQgT4f4T5v6PWBp7XNKtoPmC9jvn12WPT3gkSE" alt="img.jpg" loading="lazy" decoding="async" /></p>');
        });
    });

    it('should prefix ipfs links with ipfsPrefix regardless if the prefix contains a trailing slash or not', () => {
        const renderer1 = new DefaultRenderer({...defaultOptions, ipfsPrefix: 'https://gateway.io/ipfs'});
        const renderer2 = new DefaultRenderer({...defaultOptions, ipfsPrefix: 'https://gateway.io/ipfs/'});
        const rendered1 = renderer1.render(`![img.jpg](ipfs://QmQqzMTavQgT4f4T5v6PWBp7XNKtoPmC9jvn12WPT3gkSE)`).trim();
        const rendered2 = renderer2.render(`![img.jpg](ipfs://QmQqzMTavQgT4f4T5v6PWBp7XNKtoPmC9jvn12WPT3gkSE)`).trim();
        expect(rendered1).to.be.equal('<p dir="auto"><img src="https://gateway.io/ipfs/QmQqzMTavQgT4f4T5v6PWBp7XNKtoPmC9jvn12WPT3gkSE" alt="img.jpg" loading="lazy" decoding="async" /></p>');
        expect(rendered2).to.be.equal('<p dir="auto"><img src="https://gateway.io/ipfs/QmQqzMTavQgT4f4T5v6PWBp7XNKtoPmC9jvn12WPT3gkSE" alt="img.jpg" loading="lazy" decoding="async" /></p>');
    });

    describe('responsive images', () => {
        const responsiveOptions: RendererOptions = {
            ...defaultOptions,
            imageProxyFn: (url: string) => `https://proxy.test/0x0/${url}`,
            imageSrcSetFn: (url: string) => (url.endsWith('.gif') ? '' : `https://proxy.test/480/${url} 480w, https://proxy.test/768/${url} 768w, https://proxy.test/1024/${url} 1024w`),
            imageSizes: 'calc(100vw - 42px)'
        };
        const twoImages = '![a](https://example.com/a.jpg)\n\n![b](https://example.com/b.jpg)';

        it('adds the proxied srcset and sizes next to the full-size src', () => {
            const rendered = new DefaultRenderer(responsiveOptions).render('![a](https://example.com/a.jpg)').trim();
            expect(rendered).to.equal(
                '<p dir="auto"><img src="https://proxy.test/0x0/https://example.com/a.jpg" ' +
                    'srcset="https://proxy.test/480/https://example.com/a.jpg 480w, https://proxy.test/768/https://example.com/a.jpg 768w, https://proxy.test/1024/https://example.com/a.jpg 1024w" ' +
                    'sizes="calc(100vw - 42px)" alt="a" loading="lazy" decoding="async" /></p>'
            );
        });

        it('serves src only when imageSrcSetFn returns no candidates', () => {
            const rendered = new DefaultRenderer(responsiveOptions).render('![a](https://example.com/a.gif)').trim();
            expect(rendered).to.equal('<p dir="auto"><img src="https://proxy.test/0x0/https://example.com/a.gif" alt="a" loading="lazy" decoding="async" /></p>');
        });

        it('drops an author-supplied srcset and sizes that would bypass the image proxy', () => {
            const rendered = new DefaultRenderer(defaultOptions).render('<p><img src="https://example.com/a.jpg" srcset="https://tracker.test/a.jpg 2x" sizes="50vw"></p>').trim();
            expect(rendered).to.not.include('tracker.test');
            expect(rendered).to.not.include('sizes=');
        });

        it('keeps no author srcset host, whatever the case of the tag or its container', () => {
            const renderer = new DefaultRenderer(responsiveOptions);
            for (const input of [
                '<img src="https://x.example/i.jpg" srcset="https://x.example/t.jpg 2x">',
                '<IMG SRC="https://x.example/i.jpg" SRCSET="https://x.example/t.jpg 2x">',
                '<image src="https://x.example/i.jpg" srcset="https://x.example/t.jpg 2x">',
                '<IMAGE SRC="https://x.example/i.jpg" SRCSET="https://x.example/t.jpg 2x">',
                '<svg><image src="https://x.example/i.jpg" href="https://x.example/t.jpg"></image></svg>',
                '<svg><img src="https://x.example/i.jpg" srcset="https://x.example/t.jpg 2x"></svg>',
                '<textarea><img src="https://x.example/i.jpg" srcset="https://x.example/t.jpg 2x"></textarea>'
            ]) {
                expect(renderer.render(input).replace(/https:\/\/proxy\.test\/\w+\/https:\/\/x\.example/g, '')).to.not.include('x.example', input);
            }
        });

        it('drops an author srcset on a local image, which keeps its own src', () => {
            const rendered = new DefaultRenderer(responsiveOptions).render('<p><img src="https://hive.blog/a.jpg" srcset="https://x.example/t.jpg 2x" sizes="50vw"></p>');
            expect(rendered).to.not.include('x.example');
            expect(rendered).to.include('srcset="https://proxy.test/480/https://hive.blog/a.jpg 480w');
        });

        it('proxies an image whose URL only mentions hive.blog', () => {
            const rendered = new DefaultRenderer(responsiveOptions).render('<p><img src="https://x.example/i.jpg?u=https://hive.blog"></p>');
            expect(rendered).to.include('src="https://proxy.test/0x0/https://x.example/i.jpg?u=https://hive.blog"');
        });

        it('proxies an image whose browser-parsed host is not hive.blog, in HTML and markdown', () => {
            const renderer = new DefaultRenderer(responsiveOptions);
            for (const url of [
                'https://hive.blog@x.example/i.jpg',
                'https://images.hive.blog:@x.example/i.jpg',
                '//hive.blog@x.example/i.jpg',
                'https://hive.blog&#9;x.example/i.jpg',
                'https://hive.blog&#10;.x.example/i.jpg'
            ]) {
                for (const input of [`<p><img src="${url}"></p>`, `![](${url})`]) {
                    const src = renderer.render(input).match(/<img src="([^"]*)"/)?.[1];
                    expect(src, input).to.match(/^https:\/\/proxy\.test\/0x0\//);
                }
            }
        });

        it('keeps images on localhost and (*.)hive.blog unproxied, in HTML and markdown', () => {
            const renderer = new DefaultRenderer(responsiveOptions);
            for (const url of ['https://images.hive.blog/p/a.jpg', 'https://hive.blog:8080/a.jpg', '//images.hive.blog/p/a.jpg', 'https://localhost/a.jpg']) {
                for (const input of [`<p><img src="${url}"></p>`, `![](${url})`]) {
                    const src = renderer.render(input).match(/<img src="([^"]*)"/)?.[1];
                    expect(src, input).to.equal(url.replace(/^\/\//, 'https://'));
                }
            }
        });

        it('prioritizes only the first image, never one the author marked eager', () => {
            const rendered = new DefaultRenderer({...responsiveOptions, prioritizeFirstImage: true}).render(
                '<p><img src="https://example.com/a.jpg"></p><p><img src="https://example.com/b.jpg" loading="eager" fetchpriority="high"></p>'
            );
            const loadingHints = [...rendered.matchAll(/<img [^>]*?(loading="\w+"(?: fetchpriority="\w+")?)/g)].map((m) => m[1]);
            expect(loadingHints).to.deep.equal(['loading="eager" fetchpriority="high"', 'loading="lazy"']);
        });

        it('loads the first image eagerly at high priority and the rest lazily when prioritizeFirstImage is set', () => {
            const rendered = new DefaultRenderer({...responsiveOptions, prioritizeFirstImage: true}).render(twoImages);
            const loadingHints = [...rendered.matchAll(/<img [^>]*?(loading="\w+"(?: fetchpriority="\w+")?)/g)].map((m) => m[1]);
            expect(loadingHints).to.deep.equal(['loading="eager" fetchpriority="high"', 'loading="lazy"']);
        });

        it('lazy-loads every image, whatever the author asked for, without prioritizeFirstImage', () => {
            const rendered = new DefaultRenderer(responsiveOptions).render('<p><img src="https://example.com/a.jpg" loading="eager" fetchpriority="high"></p>');
            expect(rendered).to.include('loading="lazy"');
            expect(rendered).to.not.include('eager');
            expect(rendered).to.not.include('fetchpriority');
        });
    });

    it('should wrap adjacent pull-left and pull-right divs in pull-columns container', () => {
        const renderer = new DefaultRenderer(defaultOptions);
        const raw = '<div class="pull-left"><p>Left</p></div>\n<div class="pull-right"><p>Right</p></div>';
        const rendered = renderer.render(raw).trim();
        expect(rendered).to.include('pull-columns');
        expect(rendered).to.include('pull-left');
        expect(rendered).to.include('pull-right');
    });

    it('should handle pull-left/pull-right with text-justify wrappers', () => {
        const renderer = new DefaultRenderer(defaultOptions);
        const raw = '<div class="text-justify">\n<div class="pull-left"><p>English</p></div>\n\n<div class="text-justify">\n<div class="pull-right"><p>Spanish</p></div>';
        const rendered = renderer.render(raw).trim();
        expect(rendered).to.include('pull-columns');
        expect(rendered).to.include('English');
        expect(rendered).to.include('Spanish');
    });

    it('should fix unquoted div class attributes and handle pull columns', () => {
        const renderer = new DefaultRenderer(defaultOptions);
        const raw = '<div class=text-justify>\n<div class="pull-left"><p>Left</p></div>\n\n<div class=text-justify>\n<div class="pull-right"><p>Right</p></div>';
        const rendered = renderer.render(raw).trim();
        expect(rendered).to.include('pull-columns');
    });

    it('should not wrap a single pull-left div in pull-columns', () => {
        const renderer = new DefaultRenderer(defaultOptions);
        const raw = '<div class="pull-left"><p>Floated content</p></div>\n\nSome other text';
        const rendered = renderer.render(raw).trim();
        expect(rendered).to.not.include('pull-columns');
        expect(rendered).to.include('pull-left');
    });

    it('should not wrap pull-left and pull-right separated by other content', () => {
        const renderer = new DefaultRenderer(defaultOptions);
        const raw = '<div class="pull-left"><p>Left</p></div>\n\n<p>Separator paragraph</p>\n\n<div class="pull-right"><p>Right</p></div>';
        const rendered = renderer.render(raw).trim();
        expect(rendered).to.not.include('pull-columns');
    });

    it('should handle reverse order pull-right then pull-left', () => {
        const renderer = new DefaultRenderer(defaultOptions);
        const raw = '<div class="pull-right"><p>Right</p></div>\n<div class="pull-left"><p>Left</p></div>';
        const rendered = renderer.render(raw).trim();
        expect(rendered).to.include('pull-columns');
    });

    it('should pair alternating pull-right/pull-left image divs without nesting wrappers or swallowing following content', () => {
        const renderer = new DefaultRenderer(defaultOptions);
        const raw = `<div class="pull-right">https://example.com/1.jpg</div>

<div class="pull-left">https://example.com/2.jpg</div>

<div class="pull-right">https://example.com/3.jpg</div>

<div class="pull-left">https://example.com/4.jpg</div>

* * *

### Location

Text after the images.`;
        const rendered = renderer.render(raw).trim();

        const wrappers = rendered.split('<div class="pull-columns" dir="auto">').slice(1);
        expect(wrappers).to.have.length(2);
        for (const wrapper of wrappers) {
            // Each wrapper holds exactly one right + one left column and closes before the next wrapper
            expect(wrapper).to.match(/^<div class="pull-right" dir="auto">.*?\.jpg.*?<\/div><div class="pull-left" dir="auto">.*?\.jpg.*?<\/div><\/div>/s);
        }

        // Content after the images is at div depth 0
        const beforeHr = rendered.substring(0, rendered.indexOf('<hr'));
        expect(rendered.indexOf('<hr')).to.be.greaterThan(-1);
        const opens = (beforeHr.match(/<div[\s>]/g) || []).length;
        const closes = (beforeHr.match(/<\/div>/g) || []).length;
        expect(opens).to.equal(closes, 'hr and following content must not be nested inside pull-columns');
        expect(rendered).to.include('Text after the images.');
    });

    it('should handle bilingual post with bold center headers in pull columns', () => {
        const renderer = new DefaultRenderer(defaultOptions);
        // Real-world pattern from bilingual Hive posts: unquoted attributes,
        // text-justify wrappers, **<center>Title</center>** markdown headers
        const raw =
            '<div class=text-justify>\n<div class="pull-left">\n\n**<center>INGLÉS</center>**\n\nHello fellow travelers.\n\n</div>\n\n<div class=text-justify>\n<div class="pull-right">\n\n**<center>ESPAÑOL</center>**\n\nHola amigos viajeros.\n</div>';
        const rendered = renderer.render(raw).trim();
        expect(rendered).to.include('pull-columns');
        // pull-right must NOT be nested inside pull-left — they must be siblings
        const pullLeftIdx = rendered.indexOf('pull-left');
        const pullRightIdx = rendered.indexOf('pull-right');
        const closeDivAfterLeft = rendered.indexOf('</div>', rendered.indexOf('>', pullLeftIdx) + 1);
        // pull-right should appear after pull-left's closing div
        expect(pullRightIdx).to.be.greaterThan(closeDivAfterLeft);
        expect(rendered).to.include('INGLÉS');
        expect(rendered).to.include('ESPAÑOL');
    });

    it('should handle nested text-justify inside pull-right (real-world bilingual post)', () => {
        const renderer = new DefaultRenderer(defaultOptions);
        // Real-world pattern: text-justify wraps everything, pull-right has nested text-justify
        // This is the exact structure from @josehany/the-waiting-is-over post
        const raw = `<div class="text-justify">
<div class="pull-left">

My day today was strange because it seemed like it was going to start badly.

</div>

<div class="pull-right">
<div class="text-justify">

Mi día de hoy fue extraño porque fue como que quiso comenzar mal.


</div></div>

<hr>`;
        const rendered = renderer.render(raw).trim();

        // Should have pull-columns wrapper
        expect(rendered).to.include('pull-columns');

        // Both columns should have their content
        expect(rendered).to.include('My day today was strange');
        expect(rendered).to.include('Mi día de hoy fue extraño');

        // The nested text-justify should be preserved inside pull-right
        expect(rendered).to.include('<div class="text-justify" dir="auto">');

        // Verify proper structure: pull-left and pull-right should be siblings inside pull-columns
        const pullColumnsStart = rendered.indexOf('pull-columns');
        const pullLeftStart = rendered.indexOf('pull-left', pullColumnsStart);
        const pullRightStart = rendered.indexOf('pull-right', pullColumnsStart);

        expect(pullLeftStart).to.be.greaterThan(pullColumnsStart);
        expect(pullRightStart).to.be.greaterThan(pullLeftStart);

        // Verify HTML is balanced - count div opens and closes
        const divOpens = (rendered.match(/<div/g) || []).length;
        const divCloses = (rendered.match(/<\/div>/g) || []).length;
        expect(divOpens).to.equal(divCloses);
    });

    it('should preserve nested divs content in pull columns', () => {
        const renderer = new DefaultRenderer(defaultOptions);
        // Test with multiple nested divs
        const raw = `<div class="pull-left"><div class="inner"><p>Left inner</p></div></div>
<div class="pull-right"><div class="nested"><div class="deep"><p>Right deep</p></div></div></div>`;
        const rendered = renderer.render(raw).trim();

        expect(rendered).to.include('pull-columns');
        expect(rendered).to.include('Left inner');
        expect(rendered).to.include('Right deep');

        // Verify HTML is balanced
        const divOpens = (rendered.match(/<div/g) || []).length;
        const divCloses = (rendered.match(/<\/div>/g) || []).length;
        expect(divOpens).to.equal(divCloses);
    });

    it('should close unclosed inline tags in pull columns so table is not nested inside parent divs', () => {
        const renderer = new DefaultRenderer(defaultOptions);
        // Pattern from bilingual posts: <i> wraps pull-right content but </i> is outside the div.
        // Without the fix, xmldom drops the pull-columns closing tags because <i> straddles the boundary,
        // causing the table to be nested inside the parent text-justify div.
        const raw = `<div class="text-justify">

<div class="pull-left">
<div class="text-justify">

Left content.

</div>

</div><div class="pull-right"><i>
<div class="text-justify">

Right content.

</div>
</div>
</i>
</div>

</div>

|**Resources**|
|-|
|[Link1](https://example.com)|`;
        const rendered = renderer.render(raw).trim();

        // Table should be outside all divs (depth 0)
        const beforeTable = rendered.substring(0, rendered.indexOf('<table'));
        let depth = 0;
        const divRegex = /<div[\s>]|<\/div>/g;
        let m;
        while ((m = divRegex.exec(beforeTable)) !== null) {
            depth += m[0].startsWith('</') ? -1 : 1;
        }
        expect(depth).to.equal(0, 'table should be at div depth 0, not nested inside parent divs');

        // HTML should be balanced overall
        const divOpens = (rendered.match(/<div[\s>]/g) || []).length;
        const divCloses = (rendered.match(/<\/div>/g) || []).length;
        expect(divOpens).to.equal(divCloses, 'HTML divs should be balanced');

        // Content should be preserved
        expect(rendered).to.include('pull-columns');
        expect(rendered).to.include('Left content');
        expect(rendered).to.include('Right content');
        expect(rendered).to.include('<table dir="auto">');
    });

    it('should handle multiple pull-column pairs inside text-center wrappers with italic', () => {
        const renderer = new DefaultRenderer(defaultOptions);
        // Multiple sections with text-center > pull-left/pull-right pairs, as in bilingual review posts
        const raw = `<div class="text-justify">

<div class="text-center">

<div class="pull-left">
<div class="text-justify">

Section 1 left.

</div>
</div><div class="pull-right"><i>
<div class="text-justify">

Section 1 right.

</div>
</div>
</i>
</div>

<div class="text-center">

<div class="pull-left">
<div class="text-justify">

Section 2 left.

</div>
</div><div class="pull-right"><i>
<div class="text-justify">

Section 2 right.

</div>
</div>
</i>
</div>

</div>
</div>
</div>

|**Table**|
|-|
|Row 1|`;
        const rendered = renderer.render(raw).trim();

        // Table should be outside all divs
        const beforeTable = rendered.substring(0, rendered.indexOf('<table'));
        let depth = 0;
        const divRegex = /<div[\s>]|<\/div>/g;
        let m;
        while ((m = divRegex.exec(beforeTable)) !== null) {
            depth += m[0].startsWith('</') ? -1 : 1;
        }
        expect(depth).to.equal(0, 'table should be at div depth 0');

        // Both sections should have pull-columns
        const pullColumnsCount = (rendered.match(/pull-columns/g) || []).length;
        expect(pullColumnsCount).to.be.greaterThanOrEqual(2, 'should have at least 2 pull-columns wrappers');

        // Content preserved
        expect(rendered).to.include('Section 1 left');
        expect(rendered).to.include('Section 1 right');
        expect(rendered).to.include('Section 2 left');
        expect(rendered).to.include('Section 2 right');
    });

    // TODO: Fix spoiler tag rendering - see #801
    it.skip('Renders spoiler tags correctly', () => {
        const renderer = new DefaultRenderer(defaultOptions);
        const raw = '>! [Click to reveal] Hidden content\n> More hidden text';
        const rendered = renderer.render(raw).trim();

        // Normalize both strings by removing extra whitespace
        const normalizeHtml = (html: string) => {
            return html.replace(/\s+/g, ' ').trim();
        };

        const expected = '<p></p><details><summary>Click to reveal</summary><p>Hidden content More hidden text</p></details><p></p>';

        expect(normalizeHtml(rendered)).to.equal(normalizeHtml(expected));
    });

    // TODO: Fix spoiler tag rendering - see #801
    it.skip('Renders spoiler tags correctly with no title provided with fallback title', () => {
        const renderer = new DefaultRenderer(defaultOptions);
        const raw = '>! [] Hidden content\n> More hidden text';
        const rendered = renderer.render(raw).trim();

        // Normalize both strings by removing extra whitespace
        const normalizeHtml = (html: string) => {
            return html.replace(/\s+/g, ' ').trim();
        };

        const expected = '<p></p><details><summary>Reveal spoiler</summary><p>Hidden content More hidden text</p></details><p></p>';

        expect(normalizeHtml(rendered)).to.equal(normalizeHtml(expected));
    });
});
