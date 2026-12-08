const OFF_VALUES = new Set(['no', 'false', 'off', '0']);

/** Whether an on/off setting says off: `no`, `false`, `off` or `0`, in any case; unset or anything else is on. */
export const isSettingOff = (value: string | undefined): boolean =>
  OFF_VALUES.has(value?.trim().toLowerCase() ?? '');
