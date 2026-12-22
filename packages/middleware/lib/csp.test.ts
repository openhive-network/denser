import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { SELECTABLE_API_NODES } from '../../ui/config/api-sets.ts';

// csp.ts imports the API sets, chat and HiveAuth config the way the apps' bundler resolves it, without the extension
// node's type stripping needs.
const UI_CONFIG_MODULES = new Set([
  '@hive/ui/config/api-sets',
  '@hive/ui/config/chat',
  '@hive/ui/config/hiveauth',
  '@hive/ui/config/sign-in-methods'
]);
registerHooks({
  resolve(specifier, context, nextResolve) {
    return nextResolve(UI_CONFIG_MODULES.has(specifier) ? `${specifier}.ts` : specifier, context);
  }
});
const { buildCsp, generateNonce, parseNonce, SECURITY_HEADERS } = await import('./csp.ts');
type HeaderEntry = { key: string; value: string };
const {
  BASELINE_SECURITY_HEADERS,
  BUNDLED_WORKER_CSP_HEADER,
  BUNDLED_WORKER_REQUEST,
  HB_AUTH_WORKER_CSP_HEADER
}: {
  BASELINE_SECURITY_HEADERS: HeaderEntry[];
  BUNDLED_WORKER_CSP_HEADER: HeaderEntry;
  BUNDLED_WORKER_REQUEST: { type: string; key: string; value: string };
  HB_AUTH_WORKER_CSP_HEADER: HeaderEntry;
} = createRequire(import.meta.url)('../baseline-headers.js');

const scriptSrcOf = (policy: string): string[] =>
  policy
    .split(';')
    .map((directive) => directive.trim().split(/\s+/))
    .find(([name]) => name === 'script-src')
    ?.slice(1) ?? [];

const connectSrcOf = (policy: string): string[] =>
  policy
    .split(';')
    .map((directive) => directive.trim().split(/\s+/))
    .find(([name]) => name === 'connect-src')
    ?.slice(1) ?? [];

/** `policy`'s directives, by name. */
const directivesOf = (policy: string): Map<string, string[]> =>
  new Map(
    policy.split(';').map((directive) => {
      const [name, ...sources] = directive.trim().split(/\s+/);
      return [name, sources];
    })
  );

const withAllowedApiNodes = (value: string | undefined, run: () => void) => {
  const saved = process.env.REACT_APP_ALLOWED_HIVE_API_NODES;
  if (value === undefined) delete process.env.REACT_APP_ALLOWED_HIVE_API_NODES;
  else process.env.REACT_APP_ALLOWED_HIVE_API_NODES = value;
  try {
    run();
  } finally {
    if (saved === undefined) delete process.env.REACT_APP_ALLOWED_HIVE_API_NODES;
    else process.env.REACT_APP_ALLOWED_HIVE_API_NODES = saved;
  }
};

const withNodeEnv = (value: string, run: () => void) => {
  const env = process.env as Record<string, string | undefined>;
  const saved = env.NODE_ENV;
  env.NODE_ENV = value;
  try {
    run();
  } finally {
    env.NODE_ENV = saved;
  }
};

test('script-src allows the given nonce and what it loads, with no inline or eval escape hatch', () => {
  withNodeEnv('production', () => {
    const scriptSrc = scriptSrcOf(buildCsp({}, 'bm9uY2U='));
    assert.ok(scriptSrc.includes("'nonce-bm9uY2U='"), scriptSrc.join(' '));
    assert.ok(scriptSrc.includes("'strict-dynamic'"));
    assert.ok(scriptSrc.includes("'wasm-unsafe-eval'"));
    assert.ok(!scriptSrc.includes("'unsafe-inline'"));
    assert.ok(!scriptSrc.includes("'unsafe-eval'"));
  });
});

test("script-src adds 'unsafe-eval' for next dev only", () => {
  withNodeEnv('development', () => {
    assert.ok(scriptSrcOf(buildCsp({}, 'bm9uY2U=')).includes("'unsafe-eval'"));
  });
});

test('connect-src allows every node users may pick', () => {
  withAllowedApiNodes(undefined, () => {
    const connectSrc = connectSrcOf(buildCsp({}, 'bm9uY2U='));
    for (const node of SELECTABLE_API_NODES) assert.ok(connectSrc.includes(node), `${node} missing: ${connectSrc.join(' ')}`);
  });
});

test('connect-src adds the selectable nodes to the configured allowed API nodes', () => {
  withAllowedApiNodes('https://api.dev.openhive.network,https://api.hive.blog', () => {
    const connectSrc = connectSrcOf(buildCsp({}, 'bm9uY2U='));
    assert.ok(connectSrc.includes('https://api.dev.openhive.network'), connectSrc.join(' '));
    for (const node of SELECTABLE_API_NODES) assert.ok(connectSrc.includes(node), `${node} missing: ${connectSrc.join(' ')}`);
  });
});

test('style-src keeps its inline styles', () => {
  assert.match(buildCsp({}, 'bm9uY2U='), /style-src 'self' 'unsafe-inline'(;|$)/);
});

test('each generated nonce is new and passes parseNonce', () => {
  const nonces = new Set(Array.from({ length: 50 }, generateNonce));
  assert.equal(nonces.size, 50);
  for (const nonce of nonces) assert.equal(parseNonce(nonce), nonce);
});

test('parseNonce refuses a missing value and anything that is not base64', () => {
  assert.equal(parseNonce(null), undefined);
  assert.equal(parseNonce(undefined), undefined);
  assert.equal(parseNonce(''), undefined);
  assert.equal(parseNonce('abc"><script>alert(1)</script>'), undefined);
  assert.equal(parseNonce('a b'), undefined);
});

const frameSrcOf = (policy: string): string[] =>
  policy
    .split(';')
    .map((directive) => directive.trim().split(/\s+/))
    .find(([name]) => name === 'frame-src')
    ?.slice(1) ?? [];

const withChatEnv = (values: Record<string, string>, run: () => void) => {
  const keys = [
    'REACT_APP_CHAT_PROVIDER',
    'REACT_APP_MATRIX_ELEMENT_URL',
    'REACT_APP_MATRIX_HOMESERVER_URL',
    'REACT_APP_MATRIX_CHAT_CLIENT',
    'REACT_APP_SITE_DOMAIN'
  ];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) {
    if (key in values) process.env[key] = values[key];
    else delete process.env[key];
  }
  try {
    run();
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
};

const BLOG_FRAME_SRC = { frameSrc: ['https://www.youtube.com', 'https://openhive.chat'] };

test("frame-src admits Element's and the homeserver's origins in Matrix mode, keeping the app's list and its own origin", () => {
  withChatEnv(
    {
      REACT_APP_CHAT_PROVIDER: 'matrix',
      REACT_APP_MATRIX_CHAT_CLIENT: 'element',
      REACT_APP_MATRIX_ELEMENT_URL: 'https://chat.example.org/',
      REACT_APP_MATRIX_HOMESERVER_URL: 'https://matrix.example.org/',
      REACT_APP_SITE_DOMAIN: 'https://denser.example.org/blog'
    },
    () => {
      const frameSrc = frameSrcOf(buildCsp(BLOG_FRAME_SRC, 'bm9uY2U='));
      assert.ok(frameSrc.includes('https://chat.example.org'), frameSrc.join(' '));
      assert.ok(frameSrc.includes('https://matrix.example.org'), frameSrc.join(' '));
      assert.ok(frameSrc.includes('https://www.youtube.com'), frameSrc.join(' '));
      assert.ok(frameSrc.includes('https://denser.example.org'), frameSrc.join(' '));
    }
  );
});

test("frame-src keeps 'self' next to Element for an app with no frame list", () => {
  withChatEnv(
    {
      REACT_APP_CHAT_PROVIDER: 'matrix',
      REACT_APP_MATRIX_CHAT_CLIENT: 'element',
      REACT_APP_MATRIX_ELEMENT_URL: 'https://chat.example.org'
    },
    () => {
      assert.deepEqual(frameSrcOf(buildCsp({}, 'bm9uY2U=')), ['https://chat.example.org', "'self'"]);
    }
  );
});

test('frame-src lists Element and the homeserver once when they share an origin', () => {
  withChatEnv(
    {
      REACT_APP_CHAT_PROVIDER: 'matrix',
      REACT_APP_MATRIX_CHAT_CLIENT: 'element',
      REACT_APP_MATRIX_ELEMENT_URL: 'https://example.org/element',
      REACT_APP_MATRIX_HOMESERVER_URL: 'https://example.org'
    },
    () => {
      assert.deepEqual(frameSrcOf(buildCsp({}, 'bm9uY2U=')), ['https://example.org', "'self'"]);
    }
  );
});

test('frame-src leaves Matrix out unless the chat provider is Matrix', () => {
  withChatEnv(
    {
      REACT_APP_MATRIX_ELEMENT_URL: 'https://chat.example.org',
      REACT_APP_MATRIX_HOMESERVER_URL: 'https://matrix.example.org'
    },
    () => {
      const frameSrc = frameSrcOf(buildCsp(BLOG_FRAME_SRC, 'bm9uY2U='));
      assert.ok(!frameSrc.includes('https://chat.example.org'), frameSrc.join(' '));
      assert.ok(!frameSrc.includes('https://matrix.example.org'), frameSrc.join(' '));
      assert.ok(frameSrc.includes('https://openhive.chat'), frameSrc.join(' '));
    }
  );
});

test("the native chat client reaches the homeserver from the page (connect-src) and frames no Matrix origin", () => {
  withChatEnv(
    {
      REACT_APP_CHAT_PROVIDER: 'matrix',
      REACT_APP_MATRIX_ELEMENT_URL: 'https://chat.example.org',
      REACT_APP_MATRIX_HOMESERVER_URL: 'https://matrix.example.org/'
    },
    () => {
      const policy = buildCsp(BLOG_FRAME_SRC, 'bm9uY2U=');
      assert.ok(connectSrcOf(policy).includes('https://matrix.example.org'), connectSrcOf(policy).join(' '));
      const frameSrc = frameSrcOf(policy);
      assert.ok(!frameSrc.includes('https://chat.example.org'), frameSrc.join(' '));
      assert.ok(!frameSrc.includes('https://matrix.example.org'), frameSrc.join(' '));
    }
  );
});

test('connect-src leaves the homeserver out for Element and for Rocket.Chat', () => {
  for (const values of [
    { REACT_APP_CHAT_PROVIDER: 'matrix', REACT_APP_MATRIX_CHAT_CLIENT: 'element' },
    { REACT_APP_CHAT_PROVIDER: 'rocketchat' }
  ]) {
    withChatEnv({ ...values, REACT_APP_MATRIX_HOMESERVER_URL: 'https://matrix.example.org' }, () => {
      assert.ok(!connectSrcOf(buildCsp({}, 'bm9uY2U=')).includes('https://matrix.example.org'));
    });
  }
});

const withFypApiUrl = (value: string | undefined, run: () => void) => {
  const saved = process.env.REACT_APP_FYP_API_URL;
  if (value === undefined) delete process.env.REACT_APP_FYP_API_URL;
  else process.env.REACT_APP_FYP_API_URL = value;
  try {
    run();
  } finally {
    if (saved === undefined) delete process.env.REACT_APP_FYP_API_URL;
    else process.env.REACT_APP_FYP_API_URL = saved;
  }
};

test("connect-src admits the For You feed's origin when FYP_API_URL is set", () => {
  withFypApiUrl('https://fyp.example.org/haf-fyp-api', () => {
    const connectSrc = connectSrcOf(buildCsp({}, 'bm9uY2U='));
    assert.ok(connectSrc.includes('https://fyp.example.org'), connectSrc.join(' '));
  });
});

test('connect-src has no For You origin when FYP_API_URL is unset, empty or invalid', () => {
  for (const value of [undefined, '', 'not a url']) {
    withFypApiUrl(value, () => {
      const withoutFyp = connectSrcOf(buildCsp({}, 'bm9uY2U='));
      withFypApiUrl(undefined, () => {
        assert.deepEqual(withoutFyp, connectSrcOf(buildCsp({}, 'bm9uY2U=')));
      });
      assert.ok(!withoutFyp.includes('https://fyp.example.org'), withoutFyp.join(' '));
    });
  }
});

test('connect-src admits every hivemind REST node of HIVEMIND_REST_NODES, skipping invalid entries', () => {
  const saved = process.env.REACT_APP_HIVEMIND_REST_NODES;
  process.env.REACT_APP_HIVEMIND_REST_NODES = 'https://hm1.example.org/ not-a-url,https://hm2.example.org';
  try {
    const connectSrc = connectSrcOf(buildCsp({}, 'bm9uY2U='));
    assert.ok(connectSrc.includes('https://hm1.example.org'), connectSrc.join(' '));
    assert.ok(connectSrc.includes('https://hm2.example.org'), connectSrc.join(' '));
    assert.ok(!connectSrc.includes('not-a-url'), connectSrc.join(' '));
  } finally {
    if (saved === undefined) delete process.env.REACT_APP_HIVEMIND_REST_NODES;
    else process.env.REACT_APP_HIVEMIND_REST_NODES = saved;
  }
});

const withSentryDsn = (value: string | undefined, run: () => void) => {
  const saved = process.env.REACT_APP_SENTRY_DSN;
  if (value === undefined) delete process.env.REACT_APP_SENTRY_DSN;
  else process.env.REACT_APP_SENTRY_DSN = value;
  try {
    run();
  } finally {
    if (saved === undefined) delete process.env.REACT_APP_SENTRY_DSN;
    else process.env.REACT_APP_SENTRY_DSN = saved;
  }
};

test("connect-src admits a self-hosted Sentry DSN's origin, scheme and port included", () => {
  withSentryDsn('https://key@sentry.example.org/3', () => {
    assert.ok(connectSrcOf(buildCsp({}, 'bm9uY2U=')).includes('https://sentry.example.org'));
  });
  withSentryDsn('http://key@127.0.0.1:9000/1', () => {
    assert.ok(connectSrcOf(buildCsp({}, 'bm9uY2U=')).includes('http://127.0.0.1:9000'));
  });
});

test("connect-src admits Sentry SaaS's ingest hosts for a sentry.io DSN, and no Sentry host without a DSN", () => {
  withSentryDsn('https://key@o1.ingest.us.sentry.io/2', () => {
    const connectSrc = connectSrcOf(buildCsp({}, 'bm9uY2U='));
    assert.ok(connectSrc.includes('https://*.ingest.us.sentry.io'), connectSrc.join(' '));
  });
  for (const value of [undefined, '']) {
    withSentryDsn(value, () => {
      const connectSrc = connectSrcOf(buildCsp({}, 'bm9uY2U='));
      assert.ok(!connectSrc.some((source) => source.includes('sentry')), connectSrc.join(' '));
    });
  }
});

const withHiveAuthEnv = (values: { enabled?: string; server?: string }, run: () => void) => {
  const saved = { enabled: process.env.REACT_APP_HIVEAUTH_ENABLED, server: process.env.REACT_APP_HIVEAUTH_SERVER };
  const assign = (key: string, value: string | undefined) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };
  assign('REACT_APP_HIVEAUTH_ENABLED', values.enabled);
  assign('REACT_APP_HIVEAUTH_SERVER', values.server);
  try {
    run();
  } finally {
    assign('REACT_APP_HIVEAUTH_ENABLED', saved.enabled);
    assign('REACT_APP_HIVEAUTH_SERVER', saved.server);
  }
};

test("connect-src admits the HiveAuth relay while HiveAuth is on, the configured one in place of the public one", () => {
  withHiveAuthEnv({}, () => {
    assert.ok(connectSrcOf(buildCsp({}, 'bm9uY2U=')).includes('wss://hive-auth.arcange.eu'));
  });
  withHiveAuthEnv({ server: 'wss://has.example.org:8443/relay' }, () => {
    const connectSrc = connectSrcOf(buildCsp({}, 'bm9uY2U='));
    assert.ok(connectSrc.includes('wss://has.example.org:8443'), connectSrc.join(' '));
    assert.ok(!connectSrc.includes('wss://hive-auth.arcange.eu'), connectSrc.join(' '));
  });
});

test('connect-src has no HiveAuth relay while HiveAuth is off', () => {
  withHiveAuthEnv({ enabled: 'no', server: 'wss://has.example.org' }, () => {
    const connectSrc = connectSrcOf(buildCsp({}, 'bm9uY2U='));
    assert.ok(!connectSrc.some((source) => source.startsWith('wss:')), connectSrc.join(' '));
  });
});

const withGoogleDriveEnv = (values: { clientId?: string; enabled?: string }, run: () => void) => {
  const keys = { clientId: 'REACT_APP_GOOGLE_DRIVE_CLIENT_ID', enabled: 'REACT_APP_GOOGLE_DRIVE_ENABLED' } as const;
  const saved = { clientId: process.env[keys.clientId], enabled: process.env[keys.enabled] };
  const assign = (key: string, value: string | undefined) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };
  assign(keys.clientId, values.clientId);
  assign(keys.enabled, values.enabled);
  try {
    run();
  } finally {
    assign(keys.clientId, saved.clientId);
    assign(keys.enabled, saved.enabled);
  }
};

const GOOGLE_CLIENT_ID = 'client.apps.googleusercontent.com';
const googleSourcesOf = (policy: string): string[] =>
  [...directivesOf(policy).values()].flat().filter((source) => /google/.test(source));

test("Google Drive sign-in on: connect-src and script-src admit Google, frame-src only for an app that asks", () => {
  withGoogleDriveEnv({ clientId: GOOGLE_CLIENT_ID }, () => {
    const framing = directivesOf(buildCsp({ frameSrc: ["'self'"], frameGoogleSignIn: true }, 'bm9uY2U='));
    assert.ok(framing.get('connect-src')?.includes('https://www.googleapis.com'));
    assert.ok(framing.get('connect-src')?.includes('https://accounts.google.com'));
    assert.ok(framing.get('script-src')?.includes('https://accounts.google.com/gsi/'));
    assert.deepEqual(framing.get('frame-src'), ["'self'", 'https://accounts.google.com']);

    const notFraming = directivesOf(buildCsp({ frameSrc: ['https://www.youtube.com'] }, 'bm9uY2U='));
    assert.ok(!notFraming.get('frame-src')?.some((source) => source.includes('google')));
  });
});

test('Google Drive sign-in switched off or without a client id: the policy names no Google origin', () => {
  for (const values of [{ clientId: GOOGLE_CLIENT_ID, enabled: 'no' }, { clientId: GOOGLE_CLIENT_ID, enabled: 'off' }, {}]) {
    withGoogleDriveEnv(values, () => {
      const policy = buildCsp({ frameSrc: ["'self'"], frameGoogleSignIn: true }, 'bm9uY2U=');
      assert.deepEqual(googleSourcesOf(policy), [], JSON.stringify(values));
      assert.deepEqual(directivesOf(policy).get('frame-src'), ["'self'"]);
    });
  }
});

test('the baseline headers of every path agree with what the middleware sets, but run no script', () => {
  const nonceDirectives = directivesOf(buildCsp({}, 'bm9uY2U='));
  const keys = BASELINE_SECURITY_HEADERS.map(({ key }) => key);
  assert.ok(keys.includes('X-Frame-Options') && keys.includes('X-Content-Type-Options'), keys.join(', '));
  for (const { key, value } of BASELINE_SECURITY_HEADERS) {
    if (key === 'Content-Security-Policy') {
      const baseline = directivesOf(value);
      assert.deepEqual(baseline.get('script-src'), ["'none'"], value);
      assert.deepEqual(baseline.get('object-src'), ["'none'"], value);
      assert.deepEqual(baseline.get('default-src'), ["'self'"], value);
      for (const name of ['style-src', 'font-src', 'form-action', 'frame-ancestors']) {
        assert.deepEqual(baseline.get(name), nonceDirectives.get(name), name);
      }
      for (const source of baseline.get('img-src') ?? []) {
        assert.ok(nonceDirectives.get('img-src')?.includes(source), `img-src ${source}`);
      }
    } else {
      assert.equal(value, new Map(Object.entries(SECURITY_HEADERS)).get(key), key);
    }
  }
});

test("hb-auth's worker scripts run their own modules and WebAssembly, and nothing from elsewhere", () => {
  assert.equal(HB_AUTH_WORKER_CSP_HEADER.key, 'Content-Security-Policy');
  const worker = directivesOf(HB_AUTH_WORKER_CSP_HEADER.value);
  assert.deepEqual(worker.get('script-src'), ["'self'", "'wasm-unsafe-eval'"]);
  assert.deepEqual(worker.get('default-src'), ["'self'"]);
  assert.deepEqual(worker.get('connect-src'), ["'self'", 'data:']);
  assert.deepEqual(worker.get('object-src'), ["'none'"]);
});

test('the bundled Web Workers run their own chunks and nothing else, given only to worker script requests', () => {
  assert.equal(BUNDLED_WORKER_CSP_HEADER.key, 'Content-Security-Policy');
  const worker = directivesOf(BUNDLED_WORKER_CSP_HEADER.value);
  assert.deepEqual(worker.get('script-src'), ["'self'"]);
  assert.deepEqual(worker.get('default-src'), ["'self'"]);
  assert.deepEqual(worker.get('object-src'), ["'none'"]);
  assert.deepEqual(BUNDLED_WORKER_REQUEST, { type: 'header', key: 'sec-fetch-dest', value: 'worker' });
});
