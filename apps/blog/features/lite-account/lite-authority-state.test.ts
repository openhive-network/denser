import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AuthorityKeyMemberView, LiteAuthorityView } from '@hiveio/lite-account';
import { registerHooks } from 'node:module';

// Node resolves neither the tsconfig path alias nor an extensionless import: point `@ui/…` at the
// package's TypeScript source and give the package's relative imports their `.ts`.
const UI_ALIAS = '@ui/';
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(UI_ALIAS)) {
      const source = new URL(`../../../../packages/ui/${specifier.slice(UI_ALIAS.length)}.ts`, import.meta.url);
      return nextResolve(source.href, context);
    }
    const inUi = context.parentURL?.includes('/packages/ui/');
    if (inUi && specifier.startsWith('./') && !specifier.endsWith('.ts')) return nextResolve(`${specifier}.ts`, context);
    return nextResolve(specifier, context);
  }
});

const {
  deviceLabelGuess,
  identityKeys,
  passkeyRoot,
  postingDevices,
  relaysUpdateAuthority,
  securityWarning,
  vouchAuthority
} = await import('./lite-authority-state.ts');

const NOW = Date.parse('2026-10-23T12:00:00Z');
const SIGNER = 'https://signer.syncad.com';

const key = (value: string, extra: Partial<AuthorityKeyMemberView> = {}): AuthorityKeyMemberView => ({
  type: 'secp256k1',
  value,
  weight: 1,
  expires: null,
  meta: null,
  effective_until: null,
  active: true,
  ...extra
});

const view = (
  owner: AuthorityKeyMemberView[],
  posting: AuthorityKeyMemberView[] = []
): LiteAuthorityView => ({
  ok: true,
  name: 'brave-otter-4823',
  roles: {
    owner: { weight_threshold: 1, members: owner },
    posting: { weight_threshold: 1, members: posting }
  },
  head_block_time: '2026-10-23T12:00:00'
});

describe('securityWarning', () => {
  it('is unsecured while no owner member is a passkey', () => {
    assert.equal(securityWarning(view([key('STMdevice')])), 'unsecured');
  });

  it('suggests a backup for a single passkey and no backup member', () => {
    assert.equal(
      securityWarning(view([key('STMroot', { meta: { kind: 'passkey', signer: SIGNER } })])),
      'add_backup'
    );
  });

  it('says nothing once a backup member is there', () => {
    const owner = [
      key('STMroot', { meta: { kind: 'passkey', signer: SIGNER } }),
      key('STMbackup', { meta: { kind: 'backup', signer: SIGNER } })
    ];
    assert.equal(securityWarning(view(owner)), null);
  });

  it('ignores inactive owner members', () => {
    assert.equal(
      securityWarning(view([key('STMroot', { meta: { kind: 'passkey' }, active: false })])),
      'unsecured'
    );
  });
});

describe('passkeyRoot', () => {
  it('is the passkey owner member and its signer, if recorded', () => {
    assert.deepEqual(passkeyRoot(view([key('STMroot', { meta: { kind: 'passkey', signer: SIGNER } })])), {
      key: 'STMroot',
      signer: SIGNER
    });
    assert.deepEqual(passkeyRoot(view([key('STMroot', { meta: { kind: 'passkey' } })])), { key: 'STMroot' });
    assert.equal(passkeyRoot(view([key('STMdevice')])), null);
  });

  it('carries the passkey label, if recorded', () => {
    const meta = { kind: 'passkey', signer: SIGNER, label: 'YubiKey 5 Series' };
    assert.deepEqual(passkeyRoot(view([key('STMroot', { meta })])), {
      key: 'STMroot',
      signer: SIGNER,
      label: 'YubiKey 5 Series'
    });
  });
});

describe('postingDevices', () => {
  it('lists every posting member with its label, expiry and state, marking this browser', () => {
    const rows = postingDevices(
      view(
        [],
        [
          key('STMhere', {
            expires: '2026-10-28T12:00:00',
            effective_until: '2026-10-28T12:00:00',
            meta: { kind: 'device', label: 'Chrome · macOS' }
          }),
          key('STMthere', {
            expires: '2026-10-25T12:00:00',
            effective_until: '2026-10-25T12:00:00',
            meta: { kind: 'device', label: 'Firefox · Linux' }
          }),
          key('STMold', {
            expires: '2026-10-01T12:00:00',
            effective_until: '2026-10-01T12:00:00',
            active: false
          })
        ]
      ),
      'STMhere',
      NOW
    );
    assert.deepEqual(
      rows.map((row) => [row.key, row.label, row.current, row.renewable, row.active]),
      [
        ['STMhere', 'Chrome · macOS', true, true, true],
        ['STMthere', 'Firefox · Linux', false, false, true],
        ['STMold', undefined, false, false, false]
      ]
    );
  });

  it('offers Renew only within seven days of the expiry', () => {
    const row = (expires: string | null) =>
      postingDevices(view([], [key('STMhere', { expires })]), 'STMhere', NOW)[0];
    assert.equal(row('2026-10-30T11:00:00').renewable, true);
    assert.equal(row('2026-11-05T12:00:00').renewable, false);
    assert.equal(row(null).renewable, false);
  });
});

describe('relaysUpdateAuthority', () => {
  const info = (apps: Record<string, string[]> | undefined) => ({
    enabled: true as const,
    gate_account: 'test-gateway-1',
    chain_id: '0'.repeat(64),
    apps: { account: 'lite_account_test', posts: 'lite_posts_test' },
    limits: { l2: { apps } }
  });

  it('holds only when the gateway lists update_authority under its lite_account app', () => {
    assert.equal(
      relaysUpdateAuthority(info({ lite_account_test: ['update_authority'], lite_social_test: ['follow'] })),
      true
    );
    assert.equal(relaysUpdateAuthority(info({ lite_social_test: ['follow'] })), false);
    assert.equal(relaysUpdateAuthority(info({ lite_account: ['update_authority'] })), false);
    assert.equal(relaysUpdateAuthority(info(undefined)), false);
    assert.equal(relaysUpdateAuthority({ enabled: false }), false);
    assert.equal(relaysUpdateAuthority(undefined), false);
  });
});

describe('deviceLabelGuess', () => {
  it('names the browser and the system', () => {
    const mac =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
    const android =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
    const firefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0';
    const iphone =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    assert.equal(deviceLabelGuess(mac), 'Chrome · macOS');
    assert.equal(deviceLabelGuess(android), 'Chrome · Android');
    assert.equal(deviceLabelGuess(firefox), 'Firefox · Linux');
    assert.equal(deviceLabelGuess(iphone), 'Safari · iOS');
    assert.equal(deviceLabelGuess('curl/8.0'), '');
  });
});

describe('vouchAuthority', () => {
  const ROOT = key('STMroot', { meta: { kind: 'passkey', signer: SIGNER } });
  const HERE = key('STMhere', { meta: { kind: 'device' } });
  const OTHER = key('STMother', { expires: '2026-12-01T00:00:00', meta: { kind: 'device', label: 'Firefox · Android' } });
  const vouched = identityKeys({ ownerPublicKey: 'STMroot', postingPublicKey: 'STMhere' });

  it('passes the root and this device, and lists another device for confirmation', () => {
    assert.deepEqual(vouchAuthority(view([ROOT], [HERE]), vouched), { ok: true, devices: [] });
    assert.deepEqual(vouchAuthority(view([ROOT], [HERE, OTHER]), vouched), {
      ok: true,
      devices: [{ key: 'STMother', label: 'Firefox · Android', expires: '2026-12-01T00:00:00', active: true }]
    });
  });

  it('vouches for the browser owner key and the enrolled root together while securing', () => {
    const securing = identityKeys({ ownerPublicKey: 'STMowner', postingPublicKey: 'STMhere' }, 'STMroot');
    assert.deepEqual(vouchAuthority(view([key('STMowner'), ROOT], [key('STMhere')]), securing), { ok: true, devices: [] });
    assert.deepEqual(vouchAuthority(view([key('STMowner'), ROOT], [key('STMhere')]), vouched), { ok: false, member: 'STMowner' });
  });

  it('names an owner member it does not know, a backup included', () => {
    assert.deepEqual(vouchAuthority(view([ROOT, key('STMintruder')], [HERE]), vouched), { ok: false, member: 'STMintruder' });
    const backup = key('STMbackup', { meta: { kind: 'backup' } });
    assert.deepEqual(vouchAuthority(view([ROOT, backup], [HERE]), vouched), { ok: false, member: 'STMbackup' });
  });

  it('names an account member on either role', () => {
    const attacker = { account: 'attacker', weight: 1, effective_until: null, active: true };
    const owner = view([ROOT], [HERE]);
    owner.roles.owner.members.push(attacker);
    assert.deepEqual(vouchAuthority(owner, vouched), { ok: false, member: 'attacker' });
    const posting = view([ROOT], [HERE, OTHER]);
    posting.roles.posting.members.push(attacker);
    assert.deepEqual(vouchAuthority(posting, vouched), { ok: false, member: 'attacker' });
  });

  it('names this browser\'s posting key once its expiry differs from the stored one', () => {
    const stored = identityKeys({ ownerPublicKey: 'STMroot', postingPublicKey: 'STMhere', deviceExpires: '2026-12-10T00:00:00' });
    const storedExpiry = key('STMhere', { expires: '2026-12-10T00:00:00', meta: { kind: 'device' } });
    assert.deepEqual(vouchAuthority(view([ROOT], [storedExpiry]), stored), { ok: true, devices: [] });
    for (const expires of [null, '2027-12-10T00:00:00']) {
      const changed = key('STMhere', { expires, meta: { kind: 'device' } });
      assert.deepEqual(vouchAuthority(view([ROOT], [changed]), stored), { ok: false, member: 'STMhere' });
    }
  });

  it('passes this browser\'s posting key at a pending renewal\'s expiry as at the stored one, and names any other', () => {
    const renewing = identityKeys({
      ownerPublicKey: 'STMroot',
      postingPublicKey: 'STMhere',
      deviceExpires: '2026-12-10T00:00:00',
      pendingDeviceExpires: '2027-03-10T00:00:00'
    });
    for (const expires of ['2026-12-10T00:00:00', '2027-03-10T00:00:00']) {
      const here = key('STMhere', { expires, meta: { kind: 'device' } });
      assert.deepEqual(vouchAuthority(view([ROOT], [here]), renewing), { ok: true, devices: [] });
    }
    for (const expires of [null, '2027-12-10T00:00:00']) {
      const changed = key('STMhere', { expires, meta: { kind: 'device' } });
      assert.deepEqual(vouchAuthority(view([ROOT], [changed]), renewing), { ok: false, member: 'STMhere' });
    }
  });

  it('names a posting key that is not a device', () => {
    assert.deepEqual(vouchAuthority(view([ROOT], [HERE, key('STMplain')]), vouched), { ok: false, member: 'STMplain' });
  });

  it('names a weight or a threshold other than 1', () => {
    assert.deepEqual(vouchAuthority(view([ROOT], [key('STMhere', { weight: 2 })]), vouched), { ok: false, member: 'STMhere' });
    const owner = view([ROOT], [HERE]);
    owner.roles.owner.weight_threshold = 2;
    assert.deepEqual(vouchAuthority(owner, vouched), { ok: false, member: 'owner weight_threshold 2' });
    const posting = view([ROOT], [HERE]);
    posting.roles.posting.weight_threshold = 2;
    assert.deepEqual(vouchAuthority(posting, vouched), { ok: false, member: 'posting weight_threshold 2' });
  });

  it('refuses a malformed member placed before an account member, naming what it holds', () => {
    const attacker = { account: 'attacker', weight: 1, effective_until: null, active: true };
    const malformed: [Record<string, unknown>, string][] = [
      [{ ...ROOT, value: null }, '<malformed member>'],
      [{ type: 'secp256k1', weight: 1, expires: null, meta: null, effective_until: null, active: true }, '<malformed member>'],
      [{ ...ROOT, type: 'ed25519' }, 'STMroot'],
      [{ ...ROOT, value: 7 }, '7'],
      [{ ...attacker, account: null }, '<malformed member>'],
      [{ ...attacker, account: 42 }, '42']
    ];
    for (const [member, named] of malformed) {
      const forged = view([], [HERE]);
      // As the gateway's JSON would carry it: the member types do not admit these
      forged.roles.owner.members = JSON.parse(JSON.stringify([member, attacker]));
      assert.deepEqual(vouchAuthority(forged, vouched), { ok: false, member: named });
    }
  });
});
