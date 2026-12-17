'use client';

import { CondenserLoginNotice } from '@smart-signer/components/condenser-login-notice';
import { WALLET_CONDENSER_MIGRATION } from '../lib/condenser-migration';

/** Migrates a Condenser wallet user's settings into Denser wallet and offers to sign in with the Condenser login. */
export default function CondenserMigration() {
  return <CondenserLoginNotice profile={WALLET_CONDENSER_MIGRATION} />;
}
