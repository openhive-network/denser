import env from '@beam-australia/react-env';
import { isSettingOff } from './setting-switch.ts';

/**
 * Whether fenced code blocks are highlighted: `REACT_APP_CODE_HIGHLIGHTING_ENABLED` turns it off
 * with `no` (also `false`, `off`, `0`), and it is on otherwise. Off, no block is highlighted and no
 * grammar is loaded, on the server or in the browser. Read from the server's own environment on
 * the server and from `/__ENV.js` in the browser.
 */
export const isCodeHighlightingEnabled = (): boolean => !isSettingOff(env('CODE_HIGHLIGHTING_ENABLED'));
