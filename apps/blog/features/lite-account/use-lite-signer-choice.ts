'use client';

import { useState } from 'react';
import { configuredPasskeySigners } from '@ui/config/public-vars';
import { chooseSigner, type SignerChoice } from './lite-signer-choice';

export type LiteSignerChoice = SignerChoice & {
  /** The signer the flow opens: the trusted one, else the user's pick, else the choice's own; absent until picked. */
  signer?: string;
  /** The picker's value: the user's pick, else the choice's signer. */
  picked?: string;
  setPicked: (origin: string) => void;
};

/**
 * The configured signer a lite flow opens for the account whose recorded signer origins are
 * `recorded` (`chooseSigner`), with the user's pick among the configured ones when none is trusted.
 */
export function useLiteSignerChoice(recorded: readonly (string | undefined)[]): LiteSignerChoice {
  const [pick, setPicked] = useState<string>();
  const choice = chooseSigner(recorded, configuredPasskeySigners);
  const picked = pick ?? choice.signer;
  return { ...choice, signer: choice.trusted ?? picked, picked, setPicked };
}
