import { test, expect } from '../support/fixture-proxy-test';
import {
  chainTimeIn,
  configureSigners,
  FOREIGN_SIGNER,
  holdIdentity,
  keyMember,
  mockPasskeyGateway,
  OTHER_DEVICE_KEY,
  OTHER_SIGNER,
  ROOT_KEY,
  securedIdentity,
  SIGNER,
  storedIdentity,
  stubSigners,
  TEST_KEYS,
  watchForeignSigner,
  type Authority
} from '../support/litePasskeyContext';

/**
 * A signer origin recorded for a lite account that this deployment does not configure, on the
 * `liteSocial` recording: the root's `meta.signer` in the gateway's authority read and the stored
 * identity's `signer` both name `FOREIGN_SIGNER`. The signer popup is the stub of the passkey specs.
 *
 *   LITE-ID-22 – one configured signer: the Devices tab names the recorded host as not offered here;
 *                Remove and Renew open the configured signer, never the recorded one, and the
 *                stored identity then records the configured signer
 *   LITE-ID-23 – two configured signers: the Devices tab shows the picker with none selected; the
 *                edit waits for a pick and opens the picked signer
 *
 * The sign-in dialog's case is LITE-ID-24 (liteIdentityPasskeySignIn.spec.ts), graduation's
 * LITE-GRAD-06 (liteGraduation.spec.ts).
 */

const LITE_NAME = 'lite-smoke-1016';
const DEVICES = `/@did:lite:${LITE_NAME}/devices`;

const foreignAuthority = (deviceExpires: string): Authority => ({
  owner: [keyMember(ROOT_KEY, { meta: { kind: 'passkey', signer: FOREIGN_SIGNER, label: 'YubiKey 5 Series' } })],
  posting: [
    keyMember(TEST_KEYS.postingPublicKey, {
      expires: deviceExpires,
      meta: { kind: 'device', label: 'Chrome · Linux', signer: FOREIGN_SIGNER }
    }),
    keyMember(OTHER_DEVICE_KEY, {
      expires: chainTimeIn(60),
      meta: { kind: 'device', label: 'Firefox · Android', signer: FOREIGN_SIGNER }
    })
  ]
});

const foreignIdentity = (deviceExpires: string) => ({
  ...securedIdentity(LITE_NAME, deviceExpires),
  signer: FOREIGN_SIGNER
});

test.use({ fixtureTestName: 'liteSocial' });

test.describe('Lite account signer not configured here (fixture-based, mocked gateway and signer)', () => {
  test('LITE-ID-22: with one signer, Remove and Renew open it, not the recorded one', async ({
    page,
    context
  }) => {
    const soon = chainTimeIn(5);
    await configureSigners(page, [SIGNER]);
    const opened = await stubSigners(context);
    const foreign = await watchForeignSigner(context);
    await holdIdentity(page, foreignIdentity(soon));
    const gateway = await mockPasskeyGateway(page, LITE_NAME, foreignAuthority(soon));
    await page.goto(DEVICES, { waitUntil: 'domcontentloaded' });

    const notice = page.getByTestId('lite-signer-not-configured');
    await expect(notice).toContainText('evil.example');
    await expect(page.getByTestId('lite-signer-picker')).toHaveCount(0);

    await page.locator(`[data-key="${OTHER_DEVICE_KEY}"]`).getByTestId('lite-device-remove').click();
    const rows = page.getByTestId('lite-device-row');
    await expect(rows).toHaveCount(1, { timeout: 30_000 });
    expect(opened).toEqual([SIGNER]);
    expect(await storedIdentity(page)).toMatchObject({ signer: SIGNER });
    // This browser's record now names the configured signer, ahead of the root's recorded one.
    await expect(notice).toHaveCount(0);

    await rows.first().getByTestId('lite-device-renew').click();
    await expect(rows.first().getByTestId('lite-device-renew')).toHaveCount(0, { timeout: 30_000 });
    expect(opened).toEqual([SIGNER, SIGNER]);
    expect(gateway.relayed).toHaveLength(2);
    expect(foreign).toEqual([]);
  });

  test('LITE-ID-23: with two signers, the picker has none selected and the picked one opens', async ({
    page,
    context
  }) => {
    await configureSigners(page, [SIGNER, OTHER_SIGNER]);
    const opened = await stubSigners(context);
    const foreign = await watchForeignSigner(context);
    // One expiry for both: a root edit refuses this browser's key with an expiry other than the stored one
    const expires = chainTimeIn(60);
    await holdIdentity(page, foreignIdentity(expires));
    const gateway = await mockPasskeyGateway(page, LITE_NAME, foreignAuthority(expires));
    await page.goto(DEVICES, { waitUntil: 'domcontentloaded' });

    await expect(page.getByTestId('lite-signer-not-configured')).toContainText('evil.example');
    const options = page.getByTestId('lite-signer-picker').getByTestId('lite-signer-option');
    await expect(options).toHaveCount(2);
    await expect(options.nth(0)).not.toBeChecked();
    await expect(options.nth(1)).not.toBeChecked();
    const remove = page.locator(`[data-key="${OTHER_DEVICE_KEY}"]`).getByTestId('lite-device-remove');
    await expect(remove).toBeDisabled();

    await page.locator(`[data-testid="lite-signer-option"][data-origin="${OTHER_SIGNER}"]`).click();
    await remove.click();
    await expect(page.getByTestId('lite-device-row')).toHaveCount(1, { timeout: 30_000 });
    expect(opened).toEqual([OTHER_SIGNER]);
    expect(gateway.relayed).toHaveLength(1);
    expect(await storedIdentity(page)).toMatchObject({ signer: OTHER_SIGNER });
    expect(foreign).toEqual([]);
  });
});
