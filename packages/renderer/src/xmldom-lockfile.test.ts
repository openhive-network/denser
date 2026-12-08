import {expect} from 'chai';
import {existsSync, readFileSync} from 'fs';
import 'mocha';
import {dirname, join} from 'path';

const MIN_XMLDOM_VERSION = [0, 8, 15];

/** The workspace's lockfile: the nearest pnpm-lock.yaml above the directory the tests run in */
function workspaceLockfile(): string {
    let directory = process.cwd();
    while (!existsSync(join(directory, 'pnpm-lock.yaml'))) {
        const parent = dirname(directory);
        if (parent === directory) {
            throw new Error(`no pnpm-lock.yaml above ${process.cwd()}`);
        }
        directory = parent;
    }
    return readFileSync(join(directory, 'pnpm-lock.yaml'), 'utf8');
}

function lockedXmldomVersions(lockYaml: string): string[] {
    const versions = new Set<string>();
    for (const match of lockYaml.matchAll(/^ {2}'@xmldom\/xmldom@([^'(:\s]+)/gm)) {
        versions.add(match[1]);
    }
    return [...versions];
}

function isAtLeast(version: string, minimum: number[]): boolean {
    const parts = version.split(/[.-]/).slice(0, 3).map(Number);
    for (let i = 0; i < minimum.length; i++) {
        if (parts[i] !== minimum[i]) {
            return parts[i] > minimum[i];
        }
    }
    return true;
}

describe('the lockfile', () => {
    it('resolves one copy of @xmldom/xmldom, at 0.8.15 or newer', () => {
        const versions = lockedXmldomVersions(workspaceLockfile());
        expect(versions).to.have.length(1);
        expect(isAtLeast(versions[0], MIN_XMLDOM_VERSION), versions[0]).to.equal(true);
    });

    it('compares versions by their numbers', () => {
        expect(isAtLeast('0.8.15', MIN_XMLDOM_VERSION)).to.equal(true);
        expect(isAtLeast('0.8.16', MIN_XMLDOM_VERSION)).to.equal(true);
        expect(isAtLeast('0.9.0', MIN_XMLDOM_VERSION)).to.equal(true);
        expect(isAtLeast('0.8.9', MIN_XMLDOM_VERSION)).to.equal(false);
        expect(isAtLeast('0.8.14', MIN_XMLDOM_VERSION)).to.equal(false);
        expect(isAtLeast('0.7.20', MIN_XMLDOM_VERSION)).to.equal(false);
    });
});
