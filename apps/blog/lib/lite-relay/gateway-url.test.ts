import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

const { liteGatewayUrl } = await import('./gateway-url.ts');

const VARIABLE = 'DENSER_SERVER_LITE_GATEWAY_URL';
const SWITCH = 'REACT_APP_LITE_ENABLED';
const original = process.env[VARIABLE];
const originalSwitch = process.env[SWITCH];

describe('liteGatewayUrl', () => {
  afterEach(() => {
    if (original === undefined) delete process.env[VARIABLE];
    else process.env[VARIABLE] = original;
    if (originalSwitch === undefined) delete process.env[SWITCH];
    else process.env[SWITCH] = originalSwitch;
  });

  it('names no gateway when the variable is unset, empty or blank', () => {
    delete process.env[VARIABLE];
    assert.equal(liteGatewayUrl(), undefined);
    process.env[VARIABLE] = '';
    assert.equal(liteGatewayUrl(), undefined);
    process.env[VARIABLE] = '  \t';
    assert.equal(liteGatewayUrl(), undefined);
  });

  it('uses the configured URL, trimmed and without trailing slashes', () => {
    process.env[VARIABLE] = ' https://steem-16.syncad.com/lite-gateway-api// ';
    assert.equal(liteGatewayUrl(), 'https://steem-16.syncad.com/lite-gateway-api');
    process.env[VARIABLE] = 'https://gateway.example';
    assert.equal(liteGatewayUrl(), 'https://gateway.example');
  });

  it('names no gateway while lite accounts are off, and the configured one otherwise', () => {
    process.env[VARIABLE] = 'https://gateway.example';
    for (const value of ['no', 'false', 'off', '0', ' NO ']) {
      process.env[SWITCH] = value;
      assert.equal(liteGatewayUrl(), undefined, value);
    }
    for (const value of ['yes', 'true', '']) {
      process.env[SWITCH] = value;
      assert.equal(liteGatewayUrl(), 'https://gateway.example', value);
    }
    delete process.env[SWITCH];
    assert.equal(liteGatewayUrl(), 'https://gateway.example');
  });
});
