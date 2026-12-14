import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { KeptServerCopies } from './server-copy.ts';

/** The blog's server as `fetchJson` reaches it: an answer per path, or a failure, and the requests made. */
interface ServerStandIn {
  answers: Record<string, unknown>;
  requests: { path: string; init: unknown }[];
}
const server: ServerStandIn = { answers: {}, requests: [] };
Object.assign(globalThis, { serverCopyTestServer: server });

const stub = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;

// Under node's type stripping the `@smart-signer/` and `@ui/` aliases do not resolve
const MODULES: Record<string, string> = {
  '@smart-signer/lib/fetch-json': stub(
    `const server = globalThis.serverCopyTestServer;
    export const fetchJson = async (path, init) => {
      server.requests.push({ path, init });
      if (!(path in server.answers)) throw new Error('HTTP 404 for ' + path);
      const answer = server.answers[path];
      if (answer instanceof Error) throw answer;
      return answer;
    };`
  ),
  '@ui/lib/app-api-path': stub('export const appApiPath = (path) => "/blog" + path;'),
  '@ui/lib/logging': stub('export const getLogger = () => ({ error: () => {}, info: () => {} });')
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (MODULES[specifier]) return { url: MODULES[specifier], shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

const { readServerCommentJsonMetadata, readServerPostingJsonMetadata, ServerCopyUnavailableError, signOverServerCopy } =
  await import('./server-copy.ts');

const PROFILE_PATH = '/blog/api/posting-metadata?account=alice';
const COMMENT_PATH = '/blog/api/comment-metadata?author=alice&permlink=re-bob-1';
const SERVER_COPY = JSON.stringify({ other_app: 1, profile: { about: 'old', witness_description: 'Seed node' } });

/** `RetryValues` in memory: a failed attempt keeps its copy, a successful one releases it. */
function keptCopies<T>(): KeptServerCopies<T> & { values: Map<string, T> } {
  const values = new Map<string, T>();
  return {
    values,
    peek: (scope) => values.get(scope),
    take: (scope, draw) => {
      if (!values.has(scope)) values.set(scope, draw());
      return values.get(scope) as T;
    },
    release: (scope) => void values.delete(scope),
    failed: () => {}
  };
}

/** A signer that records the copy each attempt signs over, and fails the attempts `failures` names. */
function recordingSigner(failures: Error[] = []) {
  const signed: string[] = [];
  return {
    signed,
    sign: async (copy: string) => {
      signed.push(copy);
      const failure = failures.shift();
      if (failure) throw failure;
      return `tx-${signed.length}`;
    }
  };
}

const readProfile = () => readServerPostingJsonMetadata('alice');

describe('signOverServerCopy', () => {
  beforeEach(() => {
    server.answers = {};
    server.requests = [];
  });

  it("signs over the copy the blog's server answers, read uncached", async () => {
    server.answers[PROFILE_PATH] = { postingJsonMetadata: SERVER_COPY };
    const kept = keptCopies<string>();
    const signer = recordingSigner();

    assert.equal(await signOverServerCopy('alice/profile', kept, readProfile, signer.sign), 'tx-1');

    assert.deepEqual(signer.signed, [SERVER_COPY]);
    assert.deepEqual(server.requests, [{ path: PROFILE_PATH, init: { cache: 'no-store' } }]);
    assert.equal(kept.values.size, 0);
  });

  it('signs nothing when the route fails, does not know the account, or answers no metadata', async () => {
    for (const answer of [new Error('HTTP 503'), undefined, { postingJsonMetadata: 7 }, null]) {
      server.answers = answer === undefined ? {} : { [PROFILE_PATH]: answer };
      const kept = keptCopies<string>();
      const signer = recordingSigner();

      await assert.rejects(
        signOverServerCopy('alice/profile', kept, readProfile, signer.sign),
        ServerCopyUnavailableError,
        String(answer)
      );

      assert.deepEqual(signer.signed, []);
      assert.equal(kept.values.size, 0);
    }
  });

  it('retries a failed attempt over the copy it signed, without reading the route again', async () => {
    server.answers[PROFILE_PATH] = { postingJsonMetadata: SERVER_COPY };
    const kept = keptCopies<string>();
    const broadcastFailure = new Error('HTTP 502');
    const signer = recordingSigner([broadcastFailure]);

    await assert.rejects(signOverServerCopy('alice/profile', kept, readProfile, signer.sign), broadcastFailure);
    server.answers[PROFILE_PATH] = new Error('HTTP 503');
    assert.equal(await signOverServerCopy('alice/profile', kept, readProfile, signer.sign), 'tx-2');

    assert.deepEqual(signer.signed, [SERVER_COPY, SERVER_COPY]);
    assert.equal(server.requests.length, 1);
    assert.equal(kept.values.size, 0);
  });
});

describe('readServerCommentJsonMetadata', () => {
  beforeEach(() => {
    server.answers = {};
    server.requests = [];
  });

  it("answers the comment's json_metadata as the blog's server reads it", async () => {
    const jsonMetadata = { app: 'peakd/2024.1', other_app: { pinned: true } };
    server.answers[COMMENT_PATH] = { jsonMetadata };

    assert.deepEqual(await readServerCommentJsonMetadata('alice', 're-bob-1'), jsonMetadata);
    assert.deepEqual(server.requests, [{ path: COMMENT_PATH, init: { cache: 'no-store' } }]);
  });

  it('rejects for an unknown comment, or an answer without json_metadata', async () => {
    await assert.rejects(readServerCommentJsonMetadata('alice', 're-bob-1'));
    server.answers[COMMENT_PATH] = {};
    await assert.rejects(readServerCommentJsonMetadata('alice', 're-bob-1'));
  });
});
