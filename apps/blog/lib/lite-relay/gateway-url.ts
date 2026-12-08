import { isSettingOff } from '../../../../packages/ui/config/setting-switch.ts';

/**
 * The configured gateway base URL (`DENSER_SERVER_LITE_GATEWAY_URL`, see `gateway.ts`), or none: also
 * none while the server's `REACT_APP_LITE_ENABLED` turns lite accounts off, so the relay routes answer
 * as unconfigured without calling out.
 */
export function liteGatewayUrl(): string | undefined {
  if (isSettingOff(process.env.REACT_APP_LITE_ENABLED)) return undefined;
  const url = (process.env.DENSER_SERVER_LITE_GATEWAY_URL ?? '').trim().replace(/\/+$/, '');
  return url === '' ? undefined : url;
}
