import { TTransactionPackType } from '@hiveio/wax';
import { getChain } from '@transaction/lib/chain';
import { signDigestWithWif } from '@smart-signer/lib/ephemeral-beekeeper';
import type { TransactionSigner } from '@smart-signer/lib/signer/signer';
import { verifyAuthorityOrThrow } from '@smart-signer/lib/signer/verify-authority';

/**
 * Signs a transaction with `wif`, a private key the user entered for that transaction, in place of the session's
 * signer: for a key no session holds, as the owner key a password change needs. Asks for nothing and keeps the key
 * nowhere. As with the other signers, the key must have the authority the operations need before anything is sent.
 */
export function oneTimeSigner(wif: string): TransactionSigner {
  const pack = TTransactionPackType.HF_26;
  return {
    pack,
    async signTransaction({ digest, transaction }) {
      const txBuilder = (await getChain()).createTransactionFromProto(transaction);
      if (digest !== txBuilder.sigDigest) throw new Error('Digests do not match');
      const signature = await signDigestWithWif(digest, wif);
      txBuilder.addSignature(signature);
      await verifyAuthorityOrThrow(txBuilder, pack, 'Entered');
      return signature;
    }
  };
}
