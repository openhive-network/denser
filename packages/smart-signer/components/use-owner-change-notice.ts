import { useCallback, useRef, useState } from 'react';
import type { OwnerChangeNotice } from '@smart-signer/lib/owner-change';
import { readOwnerChange } from '@smart-signer/lib/read-owner-change';

/**
 * The owner-history notice of a credential field (`OwnerChangeNoticeView`): `check` reads it for a
 * key or password the field refused, `clear` drops it once the field or the account changes. A read
 * still running when `check` or `clear` is called again is dropped when it ends.
 */
export function useOwnerChangeNotice() {
  const [notice, setNotice] = useState<OwnerChangeNotice | null>(null);
  const latest = useRef(0);

  const check = useCallback(async (account: string, typed: string) => {
    const id = ++latest.current;
    const read = await readOwnerChange(account, typed);
    if (id === latest.current) setNotice(read);
  }, []);

  const clear = useCallback(() => {
    latest.current++;
    setNotice(null);
  }, []);

  return { notice, check, clear };
}
