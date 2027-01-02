/**
 * Based on: https://github.com/openhive-network/condenser/blob/master/src/shared/HtmlReady.test.js
 */
import {expect} from 'chai';
import 'mocha';
import {AssetEmbedderOptions} from './AssetEmbedder';
import {HtmlDOMParser} from './HtmlDOMParser';

const TIMING_RUNS = 5;
const PULL_COLUMN_SLOWDOWN_LIMIT = 40;
const PULL_COLUMN_GROWTH_OPENERS = 1400;
const PULL_COLUMN_GROWTH_FACTOR = 4;
const PULL_COLUMN_GROWTH_LIMIT = 2.5;
const IFRAME_NESTING_SLOWDOWN_LIMIT = 10;

/**
 * The fastest of a few runs of each callback, taken in turns: a run the host delayed does not
 * decide the result, and a stretch of host load slows every callback alike.
 */
function fastestRunsMs(...runs: Array<() => void>): number[] {
    const fastest = runs.map(() => Infinity);
    for (let i = 0; i < TIMING_RUNS; i++) {
        runs.forEach((run, index) => {
            const started = performance.now();
            run();
            fastest[index] = Math.min(fastest[index], performance.now() - started);
        });
    }
    return fastest;
}

describe('HtmlDOMParser', () => {
    const htmlParserOptions: AssetEmbedderOptions = {
        ipfsPrefix: '',
        imageProxyFn: (url: string) => url,
        usertagUrlFn: (account: string) => `/@${account}`,
        hashtagUrlFn: (hashtag: string) => `/trending/${hashtag}`,
        baseUrl: 'https://hive.blog/',
        width: 640,
        height: 480,
        hideImages: false
    };

    it('should allow links where the text portion and href contains hive.blog', () => {
        const dirty =
            '<xml xmlns="http://www.w3.org/1999/xhtml"><a href="https://hive.blog/signup" xmlns="http://www.w3.org/1999/xhtml">https://hive.blog/signup</a></xml>';
        const parser = new HtmlDOMParser(htmlParserOptions);
        const res = parser.parse(dirty).getParsedDocumentAsString();
        expect(res).to.equal(dirty);
    });

    it('should allow in-page links ', () => {
        const dirty = '<xml xmlns="http://www.w3.org/1999/xhtml"><a href="#some-link" xmlns="http://www.w3.org/1999/xhtml">a link location</a></xml>';
        const parser = new HtmlDOMParser(htmlParserOptions);
        const res = parser.parse(dirty).getParsedDocumentAsString();
        expect(res).to.equal(dirty);

        const externalDomainDirty =
            '<xml xmlns="http://www.w3.org/1999/xhtml"><a href="https://anotherwebsite.com/apples#some-link" xmlns="http://www.w3.org/1999/xhtml">Another website\'s apple section</a></xml>';
        const externalDomainResult = parser.parse(externalDomainDirty).getParsedDocumentAsString();
        expect(externalDomainResult).to.equal(externalDomainDirty);
    });

    it('should not allow links where the text portion contains hive.blog but the link does not', () => {
        const dirty =
            '<xml xmlns="http://www.w3.org/1999/xhtml"><a href="https://steamit.com/signup" xmlns="http://www.w3.org/1999/xhtml">https://hive.blog/signup</a></xml>';
        const cleansed =
            '<xml xmlns="http://www.w3.org/1999/xhtml"><div title="Link expanded to plain text; beware of a potential phishing attempt" class="phishy">https://hive.blog/signup / https://steamit.com/signup</div></xml>';
        const res = new HtmlDOMParser(htmlParserOptions).parse(dirty).getParsedDocumentAsString();
        expect(res).to.equal(cleansed);

        const cased =
            '<xml xmlns="http://www.w3.org/1999/xhtml"><a href="https://steamit.com/signup" xmlns="http://www.w3.org/1999/xhtml">https://hive.blog/signup</a></xml>';
        const cleansedcased =
            '<xml xmlns="http://www.w3.org/1999/xhtml"><div title="Link expanded to plain text; beware of a potential phishing attempt" class="phishy">https://hive.blog/signup / https://steamit.com/signup</div></xml>';
        const rescased = new HtmlDOMParser(htmlParserOptions).parse(cased).getParsedDocumentAsString();
        expect(rescased).to.equal(cleansedcased);

        const withuser =
            '<xml xmlns="http://www.w3.org/1999/xhtml"><a href="https://steamit.com/signup" xmlns="http://www.w3.org/1999/xhtml">https://official@hive.blog/signup</a></xml>';
        const cleansedwithuser =
            '<xml xmlns="http://www.w3.org/1999/xhtml"><div title="Link expanded to plain text; beware of a potential phishing attempt" class="phishy">https://official@hive.blog/signup / https://steamit.com/signup</div></xml>';
        const reswithuser = new HtmlDOMParser(htmlParserOptions).parse(withuser).getParsedDocumentAsString();
        expect(reswithuser).to.equal(cleansedwithuser);

        const noendingslash = '<xml xmlns="http://www.w3.org/1999/xhtml"><a href="https://steamit.com" xmlns="http://www.w3.org/1999/xhtml">https://hive.blog</a></xml>';
        const cleansednoendingslash =
            '<xml xmlns="http://www.w3.org/1999/xhtml"><div title="Link expanded to plain text; beware of a potential phishing attempt" class="phishy">https://hive.blog / https://steamit.com</div></xml>';
        const resnoendingslash = new HtmlDOMParser(htmlParserOptions).parse(noendingslash).getParsedDocumentAsString();
        expect(resnoendingslash).to.equal(cleansednoendingslash);

        // make sure extra-domain in-page links are also caught by our phishy link scan.
        const domainInpage =
            '<xml xmlns="http://www.w3.org/1999/xhtml"><a href="https://steamit.com#really-evil-inpage-component" xmlns="http://www.w3.org/1999/xhtml">https://hive.blog</a></xml>';
        const cleanDomainInpage =
            '<xml xmlns="http://www.w3.org/1999/xhtml"><div title="Link expanded to plain text; beware of a potential phishing attempt" class="phishy">https://hive.blog / https://steamit.com#really-evil-inpage-component</div></xml>';
        const resDomainInpage = new HtmlDOMParser(htmlParserOptions).parse(domainInpage).getParsedDocumentAsString();
        expect(resDomainInpage).to.equal(cleanDomainInpage);

        // anchor links including hive.blog should be allowed
        const inpage =
            '<xml xmlns="http://www.w3.org/1999/xhtml"><a href="#https://steamit.com/unlikelyinpagelink" xmlns="http://www.w3.org/1999/xhtml">Go down lower for https://hive.blog info!</a></xml>';
        const cleanInpage =
            '<xml xmlns="http://www.w3.org/1999/xhtml"><a href="#https://steamit.com/unlikelyinpagelink" xmlns="http://www.w3.org/1999/xhtml">Go down lower for https://hive.blog info!</a></xml>';
        const resinpage = new HtmlDOMParser(htmlParserOptions).parse(inpage).getParsedDocumentAsString();
        expect(resinpage).to.equal(cleanInpage);

        const noprotocol =
            '<xml xmlns="http://www.w3.org/1999/xhtml"><a href="https://steamit.com/" xmlns="http://www.w3.org/1999/xhtml">for a good time, visit hive.blog today</a></xml>';
        const cleansednoprotocol =
            '<xml xmlns="http://www.w3.org/1999/xhtml"><div title="Link expanded to plain text; beware of a potential phishing attempt" class="phishy">for a good time, visit hive.blog today / https://steamit.com/</div></xml>';
        const resnoprotocol = new HtmlDOMParser(htmlParserOptions).parse(noprotocol).getParsedDocumentAsString();
        expect(resnoprotocol).to.equal(cleansednoprotocol);
    });

    // TODO: Fix span wrapping inconsistency between environments - see #801
    it.skip('should allow more than one link per post', () => {
        const somanylinks = '<xml xmlns="http://www.w3.org/1999/xhtml">https://foo.com and https://blah.com</xml>';
        const htmlified =
            '<xml xmlns="http://www.w3.org/1999/xhtml"><span><a href="https://foo.com">https://foo.com</a> and <a href="https://blah.com">https://blah.com</a></span></xml>';
        const res = new HtmlDOMParser(htmlParserOptions).parse(somanylinks).getParsedDocumentAsString();
        expect(res).to.equal(htmlified);
    });

    // TODO: Fix span wrapping inconsistency between environments - see #801
    it.skip('should link usernames', () => {
        const textwithmentions = '<xml xmlns="http://www.w3.org/1999/xhtml">@username (@a1b2, whatever</xml>';
        const htmlified = '<xml xmlns="http://www.w3.org/1999/xhtml"><span><a href="/@username" dir="auto">@username</a> (<a href="/@a1b2" dir="auto">@a1b2</a>, whatever</span></xml>';
        const res = new HtmlDOMParser(htmlParserOptions).parse(textwithmentions).getParsedDocumentAsString();
        expect(res).to.equal(htmlified);
    });

    it('should detect only valid mentions', () => {
        const textwithmentions = '@abc @xx (@aaa1) @_x @eee, @fff! https://x.com/@zzz/test';
        const res = new HtmlDOMParser(htmlParserOptions).setMutateEnabled(false).parse(textwithmentions).getState();
        const usertags = Array.from(res.usertags).join(',');
        expect(usertags).to.equal('abc,aaa1,eee,fff');
    });

    it('should not count a lite mention by DID as a Hive usertag', () => {
        const text = '@abc meets @did:lite:alice';
        const res = new HtmlDOMParser(htmlParserOptions).setMutateEnabled(false).parse(text).getState();
        expect(Array.from(res.usertags)).to.deep.equal(['abc']);
    });

    it('should not link usernames at the front of linked text', () => {
        const nameinsidelinkfirst = '<xml xmlns="http://www.w3.org/1999/xhtml"><a href="https://hive.blog/signup">@hihi</a></xml>';
        const htmlified = '<xml xmlns="http://www.w3.org/1999/xhtml"><a href="https://hive.blog/signup">@hihi</a></xml>';
        const res = new HtmlDOMParser(htmlParserOptions).parse(nameinsidelinkfirst).getParsedDocumentAsString();
        expect(res).to.equal(htmlified);
    });

    it('should not link usernames in the middle of linked text', () => {
        const nameinsidelinkmiddle = '<xml xmlns="http://www.w3.org/1999/xhtml"><a href="https://hive.blog/signup">hi @hihi</a></xml>';
        const htmlified = '<xml xmlns="http://www.w3.org/1999/xhtml"><a href="https://hive.blog/signup">hi @hihi</a></xml>';
        const res = new HtmlDOMParser(htmlParserOptions).parse(nameinsidelinkmiddle).getParsedDocumentAsString();
        expect(res).to.equal(htmlified);
    });

    it('should make relative links absolute with https by default', () => {
        const noRelativeHttpHttpsOrHive = '<xml xmlns="http://www.w3.org/1999/xhtml"><a href="land.com"> zippy </a> </xml>';
        const cleansedRelativeHttpHttpsOrHive = '<xml xmlns="http://www.w3.org/1999/xhtml"><a href="https://land.com"> zippy </a> </xml>';
        const resNoRelativeHttpHttpsOrHive = new HtmlDOMParser(htmlParserOptions).parse(noRelativeHttpHttpsOrHive).getParsedDocumentAsString();
        expect(resNoRelativeHttpHttpsOrHive).to.equal(cleansedRelativeHttpHttpsOrHive);
    });

    it('should allow the hive uri scheme for vessel links', () => {
        const noRelativeHttpHttpsOrHive = '<xml xmlns="http://www.w3.org/1999/xhtml"><a href="hive://veins.com"> arteries </a> </xml>';
        const cleansedRelativeHttpHttpsOrHive = '<xml xmlns="http://www.w3.org/1999/xhtml"><a href="hive://veins.com"> arteries </a> </xml>';
        const resNoRelativeHttpHttpsOrHive = new HtmlDOMParser(htmlParserOptions).parse(noRelativeHttpHttpsOrHive).getParsedDocumentAsString();
        expect(resNoRelativeHttpHttpsOrHive).to.equal(cleansedRelativeHttpHttpsOrHive);
    });

    // TODO: Fix span wrapping inconsistency between environments - see #801
    it.skip('should not mistake usernames in valid comment urls as mentions', () => {
        const url = 'https://hive.blog/spam/@test-safari/34gfex-december-spam#@test-safari/re-test-safari-34gfex-december-spam-20180110t234627522z';
        const prefix = '<xml xmlns="http://www.w3.org/1999/xhtml">';
        const suffix = '</xml>';
        const input = prefix + url + suffix;
        const expected = prefix + '<span><a href="' + url + '">' + url + '</a></span>' + suffix;
        const result = new HtmlDOMParser(htmlParserOptions).parse(input).getParsedDocumentAsString();
        expect(result).to.equal(expected);
    });

    it('should not modify text when mention contains invalid username', () => {
        const body = 'valid mention match but invalid username..@usernamewaytoolong';
        const prefix = '<xml xmlns="http://www.w3.org/1999/xhtml">';
        const suffix = '</xml>';
        const input = prefix + body + suffix;
        const result = new HtmlDOMParser(htmlParserOptions).parse(input).getParsedDocumentAsString();
        expect(result).to.equal(input);
    });

    it('should detect urls that are phishy', () => {
        const dirty =
            '<xml xmlns="http://www.w3.org/1999/xhtml"><a href="https://steewit.com/signup" xmlns="http://www.w3.org/1999/xhtml">https://hive.blog/signup</a></xml>';
        const cleansed =
            '<xml xmlns="http://www.w3.org/1999/xhtml"><div title="Link expanded to plain text; beware of a potential phishing attempt" class="phishy">https://hive.blog/signup / https://steewit.com/signup</div></xml>';
        const res = new HtmlDOMParser(htmlParserOptions).parse(dirty).getParsedDocumentAsString();
        expect(res).to.equal(cleansed);
    });

    describe('markup an XML parser and an HTML parser read differently', () => {
        const phishy = '<div title="Link expanded to plain text; beware of a potential phishing attempt" class="phishy">';
        const proxying = {...htmlParserOptions, imageProxyFn: (url: string) => `https://proxy.example/${url}`};
        const render = (html: string, options = htmlParserOptions) => new HtmlDOMParser(options).parse(`<html>${html}</html>`).getParsedDocumentAsString();

        it('applies the link rules to an upper-case HREF', () => {
            const res = render('<p><a HREF="https://steewit.com/signup">sign up</a></p>');
            expect(res).to.include(phishy);
            expect(res).to.not.include('<a ');
        });

        it('keeps one href when both cases are written, and checks that one', () => {
            const res = render('<p><a HREF="https://steewit.com/signup" href="https://example.com/">x</a></p>');
            expect(res).to.include('<a href="https://example.com/">x</a>');
            expect(res).to.not.include('steewit');
        });

        it('proxies an image written with upper-case tag or attribute names', () => {
            const res = render('<p><IMG src="https://example.com/a.png"> <img SRC="https://example.com/b.png"></p>', proxying);
            expect(res).to.include('src="https://proxy.example/https://example.com/a.png"');
            expect(res).to.include('src="https://proxy.example/https://example.com/b.png"');
        });

        it('proxies and hides an image written as <image>', () => {
            const body = '<p><image src="https://example.com/a.png"></image></p>';
            expect(render(body, proxying)).to.include('src="https://proxy.example/https://example.com/a.png"');
            const hidden = render(body, {...proxying, hideImages: true});
            expect(hidden).to.include('<pre class="image-url-only">https://example.com/a.png</pre>');
            expect(hidden).to.not.include('<image');
        });

        it('sees links and images written inside a processing instruction', () => {
            const res = render('<?x > <a href="https://steewit.com/signup">sign up</a> <img src="https://example.com/a.png"> ?> tail', proxying);
            expect(res).to.include(phishy);
            expect(res).to.not.include('<a ');
            expect(res).to.include('src="https://proxy.example/https://example.com/a.png"');
            expect(res).to.not.include('<?');
        });

        it('sees links written inside a doctype', () => {
            const res = render('<!DOCTYPE x SYSTEM "> <a href=\'https://steewit.com/signup\'>sign up</a> "> tail');
            expect(res).to.include(phishy);
            expect(res).to.not.include('<a ');
            expect(res).to.not.include('DOCTYPE');
        });

        it('does not let a removed construct join its neighbours into a new one', () => {
            const res = render('<<?x>!DOCTYPE y SYSTEM "> <a href=\'https://steewit.com/signup\'>sign up</a> "> tail');
            expect(res).to.include(phishy);
            expect(res).to.not.include('<a ');
            const nested = render('<<?x>?y > <a href="https://steewit.com/signup">sign up</a> ?> tail');
            expect(nested).to.include(phishy);
            expect(nested).to.not.include('<a ');
        });

        it('removes a CDATA section and keeps other stray markup as text', () => {
            const html = (inner: string) => `<html xmlns="http://www.w3.org/1999/xhtml">${inner}</html>`;
            expect(render('a<![CDATA[ > <a href="https://steewit.com/signup">x</a> ]]>b')).to.equal(html('ab'));
            expect(render('1 <3 and <!x y> z')).to.equal(html('1 &lt;3 and &lt;!x y&gt; z'));
        });

        it('makes a construct that is never closed text, without touching the wrapper', () => {
            const html = (inner: string) => `<html xmlns="http://www.w3.org/1999/xhtml">${inner}</html>`;
            expect(render('<p>a</p><? never closed')).to.equal(html('<p>a</p>&lt;? never closed'));
            expect(render('<p>a</p><!DOCTYPE never closed')).to.equal(html('<p>a</p>&lt;!DOCTYPE never closed'));
            expect(render('<p>a</p><![CDATA[ never closed')).to.equal(html('<p>a</p>&lt;![CDATA[ never closed'));
        });

        it('empties a script element of everything xmldom reads into it', () => {
            const html = (inner: string) => `<html xmlns="http://www.w3.org/1999/xhtml">${inner}</html>`;
            expect(render('a<script>var x = "<b>";</script>b')).to.equal(html('a<script></script>b'));
            // an HTML parser ends these scripts at the first end tag, xmldom at the last one
            for (const end of ['</script x>', '</script >', '</SCRIPT>', '</script\n>']) {
                const inside = `${end}<a href="//steewit.com/signup">sign up</a><img src="//example.com/a.png">`;
                expect(render(`<p>a</p><script>${inside}</script><p>b</p>`, proxying)).to.equal(html('<p>a</p><script></script><p>b</p>'));
            }
            const escaped = '&lt;/script x&gt;&lt;a href="//steewit.com/signup"&gt;sign up&lt;/a&gt;';
            const foreign = render(`<SCRIPT xmlns="urn:x">${escaped}</SCRIPT>tail`);
            expect(foreign).to.not.include('steewit');
            expect(foreign).to.include('tail');
            // an element xmldom reads inside a script element is checked like any other
            const element = render('<script xmlns="urn:x"><script></script><a href="//steewit.com/signup">sign up</a></script>');
            expect(element).to.include(phishy);
            expect(element).to.not.include('<a ');
        });

        it('stays fast on long runs of script elements', () => {
            const started = Date.now();
            render('<script/>'.repeat(7000));
            render('<script>x</script>'.repeat(3500));
            expect(Date.now() - started).to.be.lessThan(2000);
        });

        it('checks links and images inside an iframe element before the iframe is copied', () => {
            const inside = '<a href="https://steewit.com/signup">sign up</a><img src="https://example.com/a.png">see @alice';
            const res = render(`<iframe src="https://example.com/x">${inside}</iframe>`, proxying);
            expect(res).to.include(phishy);
            expect(res).to.not.include('<a ');
            expect(res).to.include('src="https://proxy.example/https://example.com/a.png"');
            // the text inside stays as written
            expect(res).to.include('see @alice</iframe>');
            const nested = render(`<iframe src="https://example.com/x"><b><iframe src="https://example.com/y">${inside}</iframe></b></iframe>`, proxying);
            expect(nested).to.include(phishy);
            expect(nested).to.not.include('<a ');
        });

        it('stays fast on long runs of declarations and instructions', () => {
            const started = Date.now();
            render('<!'.repeat(32000));
            render('<?x>'.repeat(16000));
            render('<![CDATA['.repeat(7000));
            expect(Date.now() - started).to.be.lessThan(2000);
        });

        it('stays fast on long runs of pull-left openers with one closing tag', () => {
            const renderRuns = (className: string) => {
                const opener = `<div class="${className}">`;
                // 64 KB nested too deep to render: the column pass still runs on all of it first
                expect(() => render(opener.repeat(2800) + '</div>')).to.throw('Parsing error');
                return render(`${opener.repeat(900)}${'x'.repeat(50000)}</div>`);
            };
            const rendered = renderRuns('pull-left');
            expect(rendered).to.include('x'.repeat(50000));
            expect(rendered).to.not.include('pull-columns');
            // Timed against the same bodies without the column class, which skip the column pass, so host
            // load slows both sides. The column pass adds little to them; the cubic pass of #1823 made them
            // over 500 times as slow.
            const [pullTime, baselineTime] = fastestRunsMs(
                () => renderRuns('pull-left'),
                () => renderRuns('plain-left')
            );
            expect(pullTime).to.be.lessThan(PULL_COLUMN_SLOWDOWN_LIMIT * baselineTime);
        }).timeout(30000);

        it('keeps the pull-left render time linear in the number of nested openers', () => {
            const renderNested = (className: string, openers: number) => () => {
                expect(() => render(`<div class="${className}">`.repeat(openers) + '</div>')).to.throw('Parsing error');
            };
            const larger = PULL_COLUMN_GROWTH_OPENERS * PULL_COLUMN_GROWTH_FACTOR;
            const [pullSmall, pullLarge, plainSmall, plainLarge] = fastestRunsMs(
                renderNested('pull-left', PULL_COLUMN_GROWTH_OPENERS),
                renderNested('pull-left', larger),
                renderNested('plain-left', PULL_COLUMN_GROWTH_OPENERS),
                renderNested('plain-left', larger)
            );
            // How much faster the pull-left time grows than the time of the same bodies without the column
            // class, so host speed cancels out: about 1 for a linear column pass, about the growth factor
            // (4) for a quadratic one.
            const growth = pullLarge / pullSmall / (plainLarge / plainSmall);
            expect(growth).to.be.lessThan(PULL_COLUMN_GROWTH_LIMIT);
        }).timeout(30000);

        it('stays fast on a long run of white space after a column with no second column', () => {
            const renderSpaced = (className: string) => () => render(`<div class="${className}">a</div>${' '.repeat(60000)}x`);
            expect(renderSpaced('pull-left')()).to.include('pull-left');
            // Timed against the same body without the column class, which skips the column pass
            const [pullTime, baselineTime] = fastestRunsMs(renderSpaced('pull-left'), renderSpaced('plain-left'));
            expect(pullTime).to.be.lessThan(PULL_COLUMN_SLOWDOWN_LIMIT * baselineTime);
        }).timeout(30000);

        it('pairs two columns across what may stand between them, and not across anything else', () => {
            const pair = (between: string) => render(`<div class="pull-left">L</div>${between}<div class="pull-right">R</div>`);
            for (const between of ['', ' \n\t ', '</div>', ' </div> ', '<p></p>', ' <p> </p> <p></p> ', '</div><p></p><div class="text-justify">']) {
                expect(pair(between), JSON.stringify(between)).to.include('class="pull-columns"');
            }
            for (const between of ['x', '</div></div>', '<p>x</p>', '<div class="text-justify"></div>', '<p></p></div>']) {
                expect(pair(between), JSON.stringify(between)).to.not.include('class="pull-columns"');
            }
        });

        it('keeps the text before a later pair when a column differs in case or spacing', () => {
            const pair = '<div class="pull-left">L</div><div class="pull-right">R</div>';
            for (const column of ['<div class="PULL-LEFT">', '<DIV class="pull-left">', '<div  class="Pull-Left">', '<div class="pull-left" >']) {
                const res = render(`${column}a</div><p>middle</p>${pair}`);
                // xmldom may move the text out of an upper-case div closed in lower case, but keeps it
                expect(res, column).to.match(/>a</);
                expect(res, column).to.include('<p>middle</p>');
                expect(res, column).to.include('<div class="pull-columns"><div class="pull-left">L</div><div class="pull-right">R</div></div>');
            }
            for (const second of ['<div class="PULL-RIGHT">', '<DIV class="pull-right">', '<div  class="pull-right">']) {
                const res = render(`<div class="pull-left">a</div>${second}b</div><p>middle</p>${pair}`);
                expect(res, second).to.include('<div class="pull-columns"><div class="pull-left">a</div><div class="pull-right">b</div></div>');
                expect(res, second).to.include('<p>middle</p>');
                expect(res, second).to.include('<div class="pull-left">L</div><div class="pull-right">R</div></div>');
            }
        });

        it('stays fast on deeply nested iframe elements and still checks what stands inside them', () => {
            const inside = '<a href="https://steewit.com/signup">sign up</a>';
            const renderNested = (tag: string) => () =>
                render(`<${tag} src="https://example.com/x">`.repeat(900) + inside + `</${tag}>`.repeat(900));
            const res = renderNested('iframe')();
            expect(res).to.include(phishy);
            expect(res).to.not.include('<a ');
            // Timed against the same nesting of a tag that is not copied into a wrapper
            const [iframeTime, baselineTime] = fastestRunsMs(renderNested('iframe'), renderNested('span'));
            expect(iframeTime).to.be.lessThan(IFRAME_NESTING_SLOWDOWN_LIMIT * baselineTime);
        }).timeout(30000);

        it('wraps an iframe element, and the iframe elements nested in it up to three levels, as before', () => {
            const nested = (levels: number) => render('<iframe src="https://example.com/x">'.repeat(levels) + '</iframe>'.repeat(levels));
            const count = (html: string, piece: string) => html.split(piece).length - 1;
            expect(count(nested(1), 'class="videoWrapper"')).to.equal(1);
            expect(count(nested(2), 'class="videoWrapper"')).to.equal(2);
            expect(count(nested(3), 'class="videoWrapper"')).to.equal(3);
            // deeper ones are kept, but not copied into a wrapper of their own
            expect(count(nested(8), 'class="videoWrapper"')).to.equal(3);
            expect(count(nested(8), '<iframe')).to.equal(8);
        });

        it('reports the source of an iframe element nested deeper than the wrapped levels', () => {
            const deepest = '<iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ"></iframe>';
            const outer = '<iframe src="https://example.com/x">'.repeat(5);
            const state = new HtmlDOMParser(htmlParserOptions)
                .parse(`<html>${outer}${deepest}${'</iframe>'.repeat(5)}</html>`)
                .getState();
            expect([...state.links]).to.include('https://www.youtube.com/embed/dQw4w9WgXcQ');
            expect([...state.images]).to.include('https://img.youtube.com/vi/dQw4w9WgXcQ/0.jpg');
        });

        it('refuses elements nested deeper than the limit and renders below it', () => {
            const nested = (levels: number) => '<b>'.repeat(levels) + 'x' + '</b>'.repeat(levels);
            expect(render(nested(900))).to.include('x');
            expect(() => render(nested(1100))).to.throw('Parsing error');
            expect(() => render(nested(9000))).to.throw('Parsing error');
            // a tag opened again instead of closed nests too
            expect(render('<h4>x'.repeat(900) + '</h4>')).to.include('x');
            expect(() => render('<h4>x'.repeat(1100) + '</h4>')).to.throw('Parsing error');
        });
    });

    it('should not omit text on same line as youtube link', () => {
        const testString = '<html><p>before text https://www.youtube.com/watch?v=NrS9vvNgx7I after text</p></html>';
        const htmlified = /^<html xmlns="http:\/\/www\.w3\.org\/1999\/xhtml"><p>before text ~~~ embed:[0-9a-f]{24} NrS9vvNgx7I youtube ~~~ after text<\/p><\/html>$/;
        const res = new HtmlDOMParser(htmlParserOptions).parse(testString).getParsedDocumentAsString();
        expect(res).to.match(htmlified);
    });

    it('should not omit text on same line as vimeo link', () => {
        const testString = '<html><p>before text https://vimeo.com/193628816/ after text</p></html>';
        const htmlified = /^<html xmlns="http:\/\/www\.w3\.org\/1999\/xhtml"><p>before text ~~~ embed:[0-9a-f]{24} 193628816 vimeo ~~~ after text<\/p><\/html>$/;
        const res = new HtmlDOMParser(htmlParserOptions).parse(testString).getParsedDocumentAsString();
        expect(res).to.match(htmlified);
    });
});
