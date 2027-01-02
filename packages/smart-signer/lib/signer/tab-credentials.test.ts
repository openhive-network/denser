import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  credentialEpoch,
  forgetAllTabCredentials,
  forgetDriveKeys,
  forgetTabCredentials,
  forgetTabWif,
  forgetTabWifKeys,
  getDriveKey,
  getTabWif,
  rememberDriveKey,
  rememberTabWif,
  tabWifKeyTypes
} from './tab-credentials.ts';

const IDLE_SECONDS = 900;
const IDLE_MS = IDLE_SECONDS * 1000;

/** Keeps a Drive key read with no sign-out in between */
const keepDriveKey = (username: string, keyType: string, wif: string, idleSeconds: number) =>
  rememberDriveKey(username, keyType, wif, idleSeconds, credentialEpoch(username));

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
});
afterEach(() => {
  forgetAllTabCredentials();
  mock.timers.reset();
});

describe('tab WIF keys', () => {
  it('keeps a key per account and key type', () => {
    rememberTabWif('alice', ['posting'], 'alice-posting');
    rememberTabWif('alice', ['active'], 'alice-active');
    rememberTabWif('alice2', ['posting'], 'alice2-posting');

    assert.equal(getTabWif('alice', 'posting'), 'alice-posting');
    assert.equal(getTabWif('alice', 'active'), 'alice-active');
    assert.equal(getTabWif('alice2', 'posting'), 'alice2-posting');
    assert.equal(getTabWif('alice2', 'active'), null);
  });

  it('names the key types one shared key is kept as', () => {
    rememberTabWif('alice', ['posting', 'active'], 'shared');
    rememberTabWif('bob', ['posting'], 'bob-posting');
    rememberTabWif('bob', ['active'], 'bob-active');

    assert.deepEqual(tabWifKeyTypes('alice', 'active'), ['posting', 'active']);
    assert.deepEqual(tabWifKeyTypes('bob', 'posting'), ['posting']);
    assert.deepEqual(tabWifKeyTypes('carol', 'posting'), []);
  });
});

describe('Google Drive keys', () => {
  it('keeps a key per account and role', () => {
    keepDriveKey('alice', 'posting', 'alice-posting', IDLE_SECONDS);
    keepDriveKey('alice', 'active', 'alice-active', IDLE_SECONDS);

    assert.equal(getDriveKey('alice', 'posting'), 'alice-posting');
    assert.equal(getDriveKey('alice', 'active'), 'alice-active');
    assert.equal(getDriveKey('alice', 'owner'), null);
    assert.equal(getDriveKey('bob', 'posting'), null);
  });

  it('forgets a key once its timer finds it unused for the idle time', () => {
    keepDriveKey('alice', 'posting', 'alice-posting', IDLE_SECONDS);

    mock.timers.tick(IDLE_MS - 1);
    mock.timers.tick(1);

    mock.timers.setTime(0);
    assert.equal(getDriveKey('alice', 'posting'), null);
  });

  it('restarts the idle time on every use', () => {
    keepDriveKey('alice', 'posting', 'alice-posting', IDLE_SECONDS);

    mock.timers.tick(IDLE_MS - 1);
    assert.equal(getDriveKey('alice', 'posting'), 'alice-posting');
    mock.timers.tick(IDLE_MS - 1);
    assert.equal(getDriveKey('alice', 'posting'), 'alice-posting');
    mock.timers.tick(IDLE_MS);
    assert.equal(getDriveKey('alice', 'posting'), null);
  });

  it('forgets a key unused for the idle time by the clock, its timer held back', () => {
    keepDriveKey('alice', 'posting', 'alice-posting', IDLE_SECONDS);

    mock.timers.setTime(IDLE_MS);
    assert.equal(getDriveKey('alice', 'posting'), null);
    mock.timers.setTime(0);
    assert.equal(getDriveKey('alice', 'posting'), null);
  });

  it('times each key on its own', () => {
    keepDriveKey('alice', 'posting', 'alice-posting', IDLE_SECONDS);
    mock.timers.tick(IDLE_MS / 2);
    keepDriveKey('alice', 'active', 'alice-active', IDLE_SECONDS);
    mock.timers.tick(IDLE_MS / 2);

    assert.equal(getDriveKey('alice', 'posting'), null);
    assert.equal(getDriveKey('alice', 'active'), 'alice-active');
  });

  it('keeping a key again replaces it and its idle time', () => {
    keepDriveKey('alice', 'posting', 'old', IDLE_SECONDS);
    mock.timers.tick(IDLE_MS - 1);
    keepDriveKey('alice', 'posting', 'new', IDLE_SECONDS * 2);
    mock.timers.tick(IDLE_MS);

    assert.equal(getDriveKey('alice', 'posting'), 'new');
  });
});

describe('a Drive key read while its account may sign out', () => {
  for (const [name, forget] of [
    ['its Drive keys were forgotten', () => forgetDriveKeys('alice')],
    ['its secrets were forgotten', () => forgetTabCredentials('alice')],
    ['every secret was forgotten', () => forgetAllTabCredentials()]
  ] as const) {
    it(`is not kept when ${name} since the read began`, () => {
      const epoch = credentialEpoch('alice');
      forget();

      assert.equal(rememberDriveKey('alice', 'posting', 'alice-posting', IDLE_SECONDS, epoch), false);
      assert.equal(getDriveKey('alice', 'posting'), null);
    });
  }

  it('is kept when nothing, or only another account, was forgotten', () => {
    const epoch = credentialEpoch('alice');
    forgetTabCredentials('bob');

    assert.equal(rememberDriveKey('alice', 'posting', 'alice-posting', IDLE_SECONDS, epoch), true);
    assert.equal(getDriveKey('alice', 'posting'), 'alice-posting');
  });

  it('is kept when a key was replaced or expired meanwhile', () => {
    keepDriveKey('alice', 'posting', 'old', IDLE_SECONDS);
    const epoch = credentialEpoch('alice');
    keepDriveKey('alice', 'posting', 'newer', IDLE_SECONDS);
    mock.timers.tick(IDLE_MS);
    assert.equal(getDriveKey('alice', 'posting'), null);

    assert.equal(rememberDriveKey('alice', 'posting', 'read', IDLE_SECONDS, epoch), true);
    assert.equal(getDriveKey('alice', 'posting'), 'read');
  });
});

describe('forgetting', () => {
  it('forgets every secret of one account and keeps the others', () => {
    rememberTabWif('alice', ['posting', 'active'], 'alice-key');
    keepDriveKey('alice', 'posting', 'alice-drive', IDLE_SECONDS);
    rememberTabWif('alice2', ['posting'], 'alice2-key');
    keepDriveKey('alice2', 'posting', 'alice2-drive', IDLE_SECONDS);

    forgetTabCredentials('alice');

    assert.equal(getTabWif('alice', 'posting'), null);
    assert.equal(getTabWif('alice', 'active'), null);
    assert.equal(getDriveKey('alice', 'posting'), null);
    assert.equal(getTabWif('alice2', 'posting'), 'alice2-key');
    assert.equal(getDriveKey('alice2', 'posting'), 'alice2-drive');
  });

  it('forgets the WIF keys of one account alone, keeping its Drive keys', () => {
    rememberTabWif('alice', ['posting', 'active'], 'alice-key');
    keepDriveKey('alice', 'posting', 'alice-drive', IDLE_SECONDS);
    rememberTabWif('alice2', ['posting'], 'alice2-key');

    forgetTabWifKeys('alice');

    assert.equal(getTabWif('alice', 'posting'), null);
    assert.equal(getTabWif('alice', 'active'), null);
    assert.equal(getDriveKey('alice', 'posting'), 'alice-drive');
    assert.equal(getTabWif('alice2', 'posting'), 'alice2-key');
  });

  it('forgets the WIF key of one role alone, as no sign-out', () => {
    rememberTabWif('alice', ['posting', 'active'], 'alice-key');
    rememberTabWif('alice2', ['posting'], 'alice2-key');
    const epoch = credentialEpoch('alice');

    forgetTabWif('alice', 'posting');

    assert.equal(getTabWif('alice', 'posting'), null);
    assert.equal(getTabWif('alice', 'active'), 'alice-key');
    assert.equal(getTabWif('alice2', 'posting'), 'alice2-key');
    assert.equal(credentialEpoch('alice'), epoch);
  });

  it('forgets the Drive keys of one account alone, or everything of every account', () => {
    rememberTabWif('alice', ['posting'], 'alice-key');
    keepDriveKey('alice', 'posting', 'alice-posting', IDLE_SECONDS);
    keepDriveKey('alice', 'active', 'alice-active', IDLE_SECONDS);
    keepDriveKey('alice.two', 'posting', 'alice-two', IDLE_SECONDS);
    keepDriveKey('bob', 'posting', 'bob-drive', IDLE_SECONDS);

    forgetDriveKeys('alice');
    assert.equal(getDriveKey('alice', 'posting'), null);
    assert.equal(getDriveKey('alice', 'active'), null);
    assert.equal(getDriveKey('alice.two', 'posting'), 'alice-two');
    assert.equal(getTabWif('alice', 'posting'), 'alice-key');

    forgetAllTabCredentials();
    assert.equal(getTabWif('alice', 'posting'), null);
    assert.equal(getDriveKey('bob', 'posting'), null);
  });
});
