import {expect} from 'chai';
import 'mocha';
import type {LanguageRegistration} from 'shiki/core';
import {grammarTopLevelPatterns} from './GrammarTopLevelPatterns';

describe('grammarTopLevelPatterns', () => {
    const keyword = /\b(if|else)\b/dgv;
    const blockStart = /\{/dgv;
    const blockEnd = /\}/dgv;
    const nested = /\bnested\b/dgv;
    const grouped = /\d+/dgv;
    const unused = /\bunused\b/dgv;

    const grammar: LanguageRegistration = {
        name: 'sample',
        scopeName: 'source.sample',
        patterns: [{include: '#statements'}, {include: 'source.other'}, {include: '#missing'}],
        repository: {
            statements: {patterns: [{include: '#keywords'}, {include: '#block'}, {patterns: [{match: grouped}]}, {include: '$self'}]},
            keywords: {match: keyword},
            block: {begin: blockStart, end: blockEnd, patterns: [{match: nested}]},
            unused: {match: unused}
        }
    };

    it('gives the match or begin of every rule the top-level patterns reach, once each', () => {
        expect(grammarTopLevelPatterns(grammar)).to.deep.equal([keyword, blockStart, grouped]);
    });

    it('reaches every rule a JavaScript line starts in, the identifier among them', async () => {
        const [javascript] = (await import('@shikijs/langs-precompiled/javascript')).default;
        const sources = grammarTopLevelPatterns(javascript).map((regex) => regex.source);
        expect(sources).to.have.length.above(100);
        expect(sources).to.include('[\\$_\\p{Alpha}][\\$_\\p{Alpha}\\p{Nd}]*');
    });
});
