'use client';

import { CondenserLoginNotice } from '@smart-signer/components/condenser-login-notice';
import { BLOG_CONDENSER_MIGRATION } from '../lib/condenser-migration';

/** Migrates a Condenser user's settings and data into Denser and offers to sign in with the Condenser login. */
export default function CondenserMigration() {
  return <CondenserLoginNotice profile={BLOG_CONDENSER_MIGRATION} />;
}
