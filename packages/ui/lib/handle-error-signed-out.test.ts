import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

interface ShownToast {
  description: { type: { name: string } };
  variant: string;
}

const harness = { toasts: [] as ShownToast[] };
const storage = new Map<string, string>();
const localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => storage.set(key, value),
  removeItem: (key: string) => storage.delete(key)
};
const browser: { localStorage: typeof localStorage | null } = { localStorage };
Object.assign(globalThis, { handleErrorHarness: harness, window: browser, localStorage });

const HANDLE_ERROR = new URL('./handle-error.tsx', import.meta.url);
const ALIASES: [prefix: string, directory: string][] = [
  ['@smart-signer/', '../../smart-signer/'],
  ['@hive/transaction/', '../../transaction/'],
  ['@transaction/', '../../transaction/'],
  ['@hive/ui/', '../'],
  ['@hive/common-hiveio-packages/', '../../common-hiveio-packages/src/hb-auth/'],
  ['@ui/', '../']
];
/** What handle-error.tsx imports for real: the error, the stored user and the JSX runtime */
const REAL_IMPORTS = ['@hive/transaction/lib/signed-out', '@smart-signer/lib/auth/user-localstore', 'react/jsx-runtime'];
const moduleUrl = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`;
const STUBS: Record<string, string> = {
  '@ui/lib/logging': moduleUrl('export const getLogger = () => ({ info() {}, warn() {}, error() {}, debug() {} });'),
  '@beam-australia/react-env': moduleUrl('export default () => undefined;'),
  '@ui/components/hooks/use-toast': moduleUrl(
    'export const UNTIL_DISMISSED = 0; export const toast = (props) => globalThis.handleErrorHarness.toasts.push(props);'
  )
};

const handleErrorSource = readFileSync(HANDLE_ERROR, 'utf8');

/** A module whose exports, those handle-error.tsx imports from `specifier`, are functions that find nothing */
function inertModule(specifier: string): string {
  const statement = handleErrorSource.split(';').find((part) => part.includes(`from '${specifier}'`)) ?? '';
  const names = /\{([^}]*)\}/.exec(statement)?.[1].split(',').map((name) => name.trim()) ?? [];
  const named = names.filter(Boolean).map((name) => `export function ${name}() {}`);
  return moduleUrl([...named, 'export default function () {}'].join('\n'));
}

/** The file an aliased or a relative import without extension names; neither resolves in node */
function realFile(specifier: string, parentURL: string | undefined): string | undefined {
  const alias = ALIASES.find(([prefix]) => specifier.startsWith(prefix));
  if (!alias && !specifier.startsWith('.')) return undefined;
  const base = alias
    ? new URL(alias[1] + specifier.slice(alias[0].length), import.meta.url).href
    : new URL(specifier, parentURL).href;
  return ['.ts', '.tsx'].map((extension) => base + extension).find((file) => existsSync(fileURLToPath(file)));
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in STUBS) return { url: STUBS[specifier], shortCircuit: true };
    if (context.parentURL === HANDLE_ERROR.href && !REAL_IMPORTS.includes(specifier))
      return { url: inertModule(specifier), shortCircuit: true };
    const url = realFile(specifier, context.parentURL);
    return url ? { url, shortCircuit: true } : nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    // Node strips types but transforms neither JSX nor the enums of the types user-localstore.ts imports
    if (!/^file:.*\.tsx?$/.test(url) || url.includes('/node_modules/')) return nextLoad(url, context);
    const { outputText } = ts.transpileModule(readFileSync(fileURLToPath(url), 'utf8'), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext }
    });
    return { format: 'module', source: outputText, shortCircuit: true };
  }
});

const { handleError } = await import('./handle-error.tsx');
const { SignedOutError } = await import('../../transaction/lib/signed-out.ts');

const storeUser = (user: { isLoggedIn: boolean; username: string }) =>
  storage.set('user', JSON.stringify({ ...user, loginType: 'wif', keyType: 'posting' }));

/** The name of the message component shown for an operation stopped now */
function messageShown(): string {
  handleError(new SignedOutError(), { method: 'transfer', params: {} });
  assert.equal(harness.toasts.length, 1);
  assert.equal(harness.toasts[0].variant, 'destructive');
  return harness.toasts[0].description.type.name;
}

describe('handleError on a SignedOutError', () => {
  beforeEach(() => {
    harness.toasts = [];
    storage.clear();
    browser.localStorage = localStorage;
  });

  it('says the sign-in changed while a user is signed in', () => {
    storeUser({ isLoggedIn: true, username: 'bob' });
    assert.equal(messageShown(), 'SignInChangedMessage');
  });

  it('says the user is signed out once a sign-out stored the signed-out user', () => {
    storeUser({ isLoggedIn: false, username: '' });
    assert.equal(messageShown(), 'SignedOutMessage');
  });

  it('says the user is signed out when no user is stored', () => {
    assert.equal(messageShown(), 'SignedOutMessage');
  });

  it('says the user is signed out when browser storage is unavailable', () => {
    storeUser({ isLoggedIn: true, username: 'bob' });
    browser.localStorage = null;
    assert.equal(messageShown(), 'SignedOutMessage');
  });
});
