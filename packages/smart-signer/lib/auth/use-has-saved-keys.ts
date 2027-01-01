'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { SAFE_STORAGE_KEYS_CHANGED_EVENT } from '@smart-signer/lib/signer/safe-storage-keys';
import { hasSavedKeys } from '@smart-signer/lib/auth/key-protection-browser';

/** Calls `onChange` after saved keys were moved into safe storage or forgotten, in this tab or another */
function subscribeSavedKeys(onChange: () => void): () => void {
  window.addEventListener(SAFE_STORAGE_KEYS_CHANGED_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(SAFE_STORAGE_KEYS_CHANGED_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

const getServerHasSavedKeys = () => false;

/** Whether a WIF key of `username` is saved unprotected in this browser; false on the server and while hydrating. */
export function useHasSavedKeys(username: string): boolean {
  const getHasSavedKeys = useCallback(() => hasSavedKeys(username), [username]);
  return useSyncExternalStore(subscribeSavedKeys, getHasSavedKeys, getServerHasSavedKeys);
}
