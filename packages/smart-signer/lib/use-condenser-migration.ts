'use client';

import { useCallback, useEffect, useState } from 'react';
import { getLogger } from '@hive/ui/lib/logging';
import { chooseCondenserLoginType, type CondenserLoginType } from './condenser-login-type';
import { takeOverCondenserLogin, type CondenserLoginData, type CondenserMigrationProfile } from './condenser-migration';

const logger = getLogger('app');

/** A Condenser login taken over, which the user is asked to sign in with. */
export interface CondenserLoginOffer {
  login: CondenserLoginData;
  loginType: CondenserLoginType;
}

/**
 * Takes over Condenser's settings, data and saved login on mount (`takeOverCondenserLogin`), as
 * `profile` says, and offers the user to sign in with that login, as `chooseCondenserLoginType`
 * picks. Nothing is signed here.
 *
 * @returns the offer, null when there is none or once `closeOffer` was called
 */
export function useCondenserMigration(profile: CondenserMigrationProfile): {
  offer: CondenserLoginOffer | null;
  closeOffer: () => void;
} {
  const [offer, setOffer] = useState<CondenserLoginOffer | null>(null);
  const closeOffer = useCallback(() => setOffer(null), []);

  useEffect(() => {
    try {
      const login = takeOverCondenserLogin(profile);
      const loginType = login && chooseCondenserLoginType(login);
      if (login && loginType) setOffer({ login, loginType });
    } catch (error) {
      logger.error(error, '%s failed', profile.logLabel);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { offer, closeOffer };
}
