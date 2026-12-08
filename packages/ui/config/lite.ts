import env from '@beam-australia/react-env';
import { isSettingOff } from './setting-switch.ts';

/**
 * Whether lite accounts are on: `REACT_APP_LITE_ENABLED` turns them off with `no` (also `false`,
 * `off`, `0`), reads included, and they are on otherwise. Read on every call, from the server's own
 * environment on the server and from `/__ENV.js` in the browser.
 */
export const isLiteEnabled = (): boolean => !isSettingOff(env('LITE_ENABLED'));
