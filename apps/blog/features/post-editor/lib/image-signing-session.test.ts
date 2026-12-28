import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

/** What the uploads and the proxy token meet outside themselves, and `events`: what they did, in order */
const h = {
  events: [] as string[],
  storedUser: { isLoggedIn: true, username: 'alice' },
  signOutEpoch: null as string | null,
  whileProcessing: () => {},
  whileSigning: () => {},
  errors: [] as unknown[]
};
const post = async (url: string) => {
  h.events.push(`post ${url}`);
  return { ok: true, json: async () => ({ url: 'https://images.example/uploaded', token: 'token' }) };
};
class StubFileReader extends EventTarget {
  result: ArrayBuffer = new ArrayBuffer(1);
  readAsArrayBuffer() {
    queueMicrotask(() => this.dispatchEvent(new Event('load')));
  }
}
Object.assign(globalThis, { imageSessionHarness: h, fetch: post, FileReader: StubFileReader });

const harness = (source: string) =>
  `data:text/javascript,${encodeURIComponent(`const h = globalThis.imageSessionHarness;\n${source}`)}`;
const file = (path: string) => new URL(path, import.meta.url).href;
const PROCESSING = harness(
  'export class ImageDecodeError extends Error {}' +
    ' export const processImageForUpload = async (file) => { await Promise.resolve(); h.whileProcessing(); return { file }; };'
);
const PUBLIC_VARS = harness('export const configuredImagesEndpoint = "https://images.example";');
// Under node's type stripping the aliases do not resolve, and type-only names do not load
const MODULES: Record<string, string> = {
  '@smart-signer/lib/signer/same-session-check': file('../../../../../packages/smart-signer/lib/signer/same-session-check.ts'),
  '@smart-signer/lib/signer/signed-in-check': file('../../../../../packages/smart-signer/lib/signer/signed-in-check.ts'),
  '@transaction/lib/signed-out': file('../../../../../packages/transaction/lib/signed-out.ts'),
  '@hive/common-hiveio-packages/sign-out-epoch': harness('export const getSignOutEpoch = () => h.signOutEpoch;'),
  '@smart-signer/lib/auth/user-localstore': harness('export const getUser = () => h.storedUser;'),
  '@smart-signer/lib/utils': harness('export const isStorageAvailable = () => true;'),
  '@smart-signer/lib/auth/use-user-client': harness(
    'export const useUserClient = () => ({ user: { isLoggedIn: true, username: "alice" } });'
  ),
  '@smart-signer/components/signer-provider': harness('export const useSignerContext = () => ({ loadSigner: h.loadSigner });'),
  '@ui/lib/logging': harness('export const getLogger = () => ({ error() {}, info() {} });'),
  '@ui/lib/handle-error': harness('export const handleError = (error) => h.errors.push(error);'),
  '@ui/lib/utils': harness('export const isCommunity = () => false;'),
  '@ui/config/public-vars': PUBLIC_VARS,
  '@hive/ui/config/public-vars': PUBLIC_VARS,
  '@ui/components/hooks/use-toast': harness('export const toast = () => {};'),
  '@/blog/features/post-rendering/lib/renderer': harness('export let getRenderer, getPreviewRenderer;'),
  '@/blog/features/layouts/user-profile/lib/social-links': harness(
    'export const SOCIAL_KEYS = []; export let normalizeSocialHandle, parseSocialHandles;'
  ),
  '@/blog/features/post-editor/lib/image-processing': PROCESSING,
  '@/blog/features/post-editor/lib/proxy-auth': harness(
    'export const collectExternalImageUrls = () => [], needsProxyAuth = () => true;'
  ),
  './image-processing': PROCESSING,
  './image-markdown': file('./image-markdown.ts'),
  '../image-decode-error-message': harness('export let ImageDecodeErrorMessage;'),
  './post-with-progress': harness(
    'export const postImageWithProgress = async (url) => (await (await fetch(url)).json()).url;'
  ),
  i18next: harness('export let TFunction;'),
  // Each hook runs once, as on the first render
  react: harness(
    'export const useCallback = (fn) => fn, useMemo = (fn) => fn(), useRef = (current) => ({ current }),' +
      ' useState = (initial) => [typeof initial === "function" ? initial() : initial, (value) => h.events.push(`token ${value}`)],' +
      ' useEffect = (fn) => { fn(); }; export let createElement, Dispatch, SetStateAction;'
  )
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const module = MODULES[specifier];
    if (module !== undefined) return { url: module, shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

const { onBatchImageUpload, onImageUpload } = await import('./utils.ts');
const { processAndUploadImg } = await import('../../account-settings/lib/utils.ts');
const { useProxyAuthToken: mountProxyAuthToken } = await import('../hooks/use-proxy-auth-token.ts');
const { SignedOutError } = await import('../../../../../packages/transaction/lib/signed-out.ts');

const signer = {
  username: 'alice',
  signChallenge: async () => {
    h.events.push('sign');
    await Promise.resolve();
    h.whileSigning();
    return 'signature';
  }
};
const loadSigner = (async () => signer) as never;
Object.assign(h, { loadSigner });

const LEAVING: Record<string, () => void> = {
  'signed out': () => {
    h.signOutEpoch = 'signed out';
    h.storedUser = { isLoggedIn: false, username: '' };
  },
  'switched account': () => {
    h.storedUser = { isLoggedIn: true, username: 'bob' };
  },
  'signed out and in again': () => {
    h.signOutEpoch = 'signed out';
  }
};
const image = () => new File(['x'], 'image');

/** Each upload, resolving with the error the user is shown, if any */
const UPLOADS: Record<string, () => Promise<unknown>> = {
  'the editor': async () => {
    await onImageUpload(image(), () => {}, 'alice', loadSigner);
    return h.errors[0];
  },
  'the profile settings': () =>
    processAndUploadImg(image(), 'alice', loadSigner, { maxDimension: 1, onProgress: () => {} }).then(
      () => undefined,
      (error: unknown) => error
    )
};

beforeEach(() => {
  h.events = [];
  h.errors = [];
  h.storedUser = { isLoggedIn: true, username: 'alice' };
  h.signOutEpoch = null;
  h.whileProcessing = () => {};
  h.whileSigning = () => {};
});

for (const [place, upload] of Object.entries(UPLOADS)) {
  describe(`an image upload of ${place}`, () => {
    it('is signed and sent', async () => {
      assert.equal(await upload(), undefined);
      assert.deepEqual(h.events, ['sign', 'post https://images.example/alice/signature']);
    });

    for (const [name, leave] of Object.entries(LEAVING)) {
      it(`signs nothing once the user ${name} while the image was processed`, async () => {
        h.whileProcessing = leave;
        assert.ok((await upload()) instanceof SignedOutError);
        assert.deepEqual(h.events, []);
      });

      it(`sends nothing once the user ${name} while asked to sign`, async () => {
        h.whileSigning = leave;
        assert.ok((await upload()) instanceof SignedOutError);
        assert.deepEqual(h.events, ['sign']);
      });
    }
  });
}

describe('an upload of several images', () => {
  it('signs none of those left once the user signed out, also after signing in again', async () => {
    h.whileSigning = LEAVING['signed out and in again'];
    const failed: number[] = [];
    const callbacks = {
      onFileStart() {},
      onFileProgress() {},
      onFileComplete() {},
      onFileError: (index: number) => failed.push(index),
      onAllComplete() {}
    };
    await onBatchImageUpload([image(), image()], () => {}, 'alice', loadSigner, callbacks);

    assert.deepEqual(h.events, ['sign']);
    assert.deepEqual(failed, [0, 1]);
  });
});

describe('the image proxy token', () => {
  for (const [name, leave] of Object.entries(LEAVING)) {
    it(`is not asked for once the user ${name} while the challenge was signed`, async () => {
      h.whileSigning = leave;
      await mountProxyAuthToken({ content: 'image' }).settleProxyAuth();
      assert.deepEqual(h.events, ['sign']);
    });

    it(`asks for no signature once the user ${name} while the signer loaded`, async () => {
      const token = mountProxyAuthToken({ content: 'image' });
      leave();
      await token.settleProxyAuth();
      assert.deepEqual(h.events, []);
    });
  }

  // Last: a token obtained is reused for the life of the page
  it('is signed for and obtained', async () => {
    await mountProxyAuthToken({ content: 'image' }).settleProxyAuth();
    assert.deepEqual(h.events, ['sign', 'post https://images.example/proxy-auth/alice/signature', 'token token']);
  });
});
