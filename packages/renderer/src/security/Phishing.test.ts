import {expect} from 'chai';
import 'mocha';
import {Phishing, hostInList, normalizeDomainList, urlHost} from './Phishing';

describe('Phishing', () => {
    describe('urlHost', () => {
        it('returns the host the browser opens', () => {
            expect(urlHost('HTTPS://T.CO/abc')).to.equal('t.co');
            expect(urlHost('https://user@T.co:443/abc')).to.equal('t.co');
            expect(urlHost('https://hive.blog@evil.com/')).to.equal('evil.com');
            expect(urlHost('https:\\\\t.co\\abc')).to.equal('t.co');
        });

        it('folds percent-encoding, full-width characters, ideographic dots and the trailing dot', () => {
            expect(urlHost('https://claim-hive%2Eblog/rewards')).to.equal('claim-hive.blog');
            expect(urlHost('https://claim-hive。blog/rewards')).to.equal('claim-hive.blog');
            expect(urlHost('https://ｔ.ｃｏ/abc')).to.equal('t.co');
            expect(urlHost('https://claim-hive.blog./rewards')).to.equal('claim-hive.blog');
        });

        it('does not depend on the locale for upper case', () => {
            expect(urlHost('https://CLAIM-HIVE.BLOG/')).to.equal('claim-hive.blog');
        });

        it('gives relative links a harmless host and returns null for unparseable URLs', () => {
            expect(urlHost('/@user/post')).to.equal('relative.invalid');
            expect(urlHost('#anchor')).to.equal('relative.invalid');
            expect(urlHost('//t.co/abc')).to.equal('t.co');
            expect(urlHost('https://exa mple.com/')).to.equal(null);
        });
    });

    describe('hostInList', () => {
        const list = normalizeDomainList(['evil.com', 'șteemit.com']);

        it('matches the host and its subdomains only', () => {
            expect(hostInList('evil.com', list)).to.equal(true);
            expect(hostInList('a.b.evil.com', list)).to.equal(true);
            expect(hostInList('notevil.com', list)).to.equal(false);
            expect(hostInList('evil.com.example.org', list)).to.equal(false);
        });

        it('matches Unicode list entries in their punycode form', () => {
            expect(hostInList(urlHost('https://șteemit.com/') as string, list)).to.equal(true);
            expect(hostInList('xn--teemit-2lc.com', list)).to.equal(true);
        });
    });

    describe('looksPhishy', () => {
        it('flags t.co in any spelling', () => {
            expect(Phishing.looksPhishy('https://t.co/IG04Mvq8bL')).to.equal(true);
            expect(Phishing.looksPhishy('HTTPS://T.CO/IG04Mvq8bL')).to.equal(true);
            expect(Phishing.looksPhishy('https://ｔ.ｃｏ/abc')).to.equal(true);
            expect(Phishing.looksPhishy('//t.co/abc')).to.equal(true);
        });

        it('flags listed domains behind encoded or Unicode dots', () => {
            expect(Phishing.looksPhishy('https://claim-hive.blog/rewards')).to.equal(true);
            expect(Phishing.looksPhishy('https://claim-hive%2Eblog/rewards')).to.equal(true);
            expect(Phishing.looksPhishy('https://claim-hive。blog/rewards')).to.equal(true);
            expect(Phishing.looksPhishy('https://claim-hive.blog./rewards')).to.equal(true);
            expect(Phishing.looksPhishy('https://get-hive.blog/airdrop/')).to.equal(true);
            expect(Phishing.looksPhishy('https://stemitwallet.com/')).to.equal(true);
        });

        it('does not flag hosts that only contain a listed domain as text', () => {
            expect(Phishing.looksPhishy('https://microsoft.com/')).to.equal(false);
            expect(Phishing.looksPhishy('https://reddit.com/r/hive')).to.equal(false);
            expect(Phishing.looksPhishy('https://example.com/?ref=t.co')).to.equal(false);
            expect(Phishing.looksPhishy('https://hive.blog/@user/post')).to.equal(false);
        });

        it('does not flag relative links and flags unparseable ones', () => {
            expect(Phishing.looksPhishy('/@user/post')).to.equal(false);
            expect(Phishing.looksPhishy('#anchor')).to.equal(false);
            expect(Phishing.looksPhishy('https://exa mple.com/')).to.equal(true);
        });
    });
});
