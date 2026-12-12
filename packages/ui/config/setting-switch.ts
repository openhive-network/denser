const OFF_VALUES = new Set(['no', 'false', 'off', '0']);
const ON_VALUES = new Set(['yes', 'true', 'on', '1']);

/** Whether an on/off setting says off: `no`, `false`, `off` or `0`, in any case; unset or anything else is on. */
export const isSettingOff = (value: string | undefined): boolean =>
  OFF_VALUES.has(value?.trim().toLowerCase() ?? '');

/** Whether an off-by-default setting says on: `yes`, `true`, `on` or `1`, in any case; unset or anything else is off. */
export const isSettingOn = (value: string | undefined): boolean => ON_VALUES.has(value?.trim().toLowerCase() ?? '');
