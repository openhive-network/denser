import { isSettingOff } from '../../../ui/config/setting-switch.ts';

/**
 * Test stub for `@ui/config/lite`, whose `@beam-australia/react-env` the mocha + ts-node runner does
 * not resolve: reads the setting as `env()` does on a server, from `process.env` on every call.
 */
export const isLiteEnabled = (): boolean => !isSettingOff(process.env.REACT_APP_LITE_ENABLED);
