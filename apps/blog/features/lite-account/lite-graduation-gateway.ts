import { relayL2, type L2Transaction } from '@hiveio/lite-account';
import { liteGatewayEndpoint } from './lite-endpoints.ts';
import { fetchLiteGraduation } from './lite-graduation-query.ts';

// `POST /graduate` is posted here, not through the package's `graduate`: that one drops the
// refusal's `account`, which names the account the gateway already created for this lite account.

/** The new Hive account's four public keys, as the owner-signed `link` carries them. */
export type LinkKeys = { owner: string; active: string; posting: string; memo: string };

/** `POST /graduate`: the lite account's owner-signed `link`, the only description of the account. */
export type GraduateRequest = { tx: L2Transaction };

/** The gateway's 202: the account it created; `keys` repeats the keys it created it with. */
export type GraduateAnswer = { account: string; link_trx_id: string | null; keys?: LinkKeys };

/** A gateway's refusal of `/graduate`; `account` is the one it created earlier for this lite account (`not_eligible`). */
export class LiteGraduateRefusal extends Error {
  readonly code: string;
  readonly account?: string;

  constructor(code: string, message: string, account?: string) {
    super(message);
    this.name = 'LiteGraduateRefusal';
    this.code = code;
    this.account = account;
  }
}

/** The gateway and the chain as the graduation uses them; `liteGraduationGateway` through the app's pass-through. */
export type GraduationGateway = {
  graduate: (request: GraduateRequest) => Promise<GraduateAnswer>;
  relayLink: (tx: L2Transaction) => Promise<unknown>;
  linkedAccount: (name: string) => Promise<string | null>;
  /** The chain's `database_api.find_accounts` entry of `name`, unchecked; null when there is none. */
  findAccount: (name: string) => Promise<unknown>;
};

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

function isLinkKeys(value: unknown): value is LinkKeys {
  return isObject(value) && ['owner', 'active', 'posting', 'memo'].every((role) => typeof value[role] === 'string');
}

function graduateAnswer(payload: unknown): GraduateAnswer | null {
  if (!isObject(payload) || payload.ok !== true || typeof payload.account !== 'string') return null;
  const linkTrxId = payload.link_trx_id;
  if (linkTrxId !== null && typeof linkTrxId !== 'string') return null;
  return { account: payload.account, link_trx_id: linkTrxId, ...(isLinkKeys(payload.keys) ? { keys: payload.keys } : {}) };
}

/** Posts `request` to the gateway's `/graduate`; rejects with `LiteGraduateRefusal` for anything but its 202. */
export async function postGraduate(request: GraduateRequest): Promise<GraduateAnswer> {
  let response: Response;
  try {
    response = await fetch(liteGatewayEndpoint('/graduate'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request)
    });
  } catch (error) {
    throw new LiteGraduateRefusal('relay_unavailable', error instanceof Error ? error.message : 'gateway unreachable');
  }
  const payload: unknown = await response.json().catch(() => null);
  const answer = response.ok ? graduateAnswer(payload) : null;
  if (answer) return answer;
  if (isObject(payload) && payload.ok === false && typeof payload.code === 'string') {
    const account = typeof payload.account === 'string' ? payload.account : undefined;
    throw new LiteGraduateRefusal(payload.code, String(payload.message ?? payload.code), account);
  }
  throw new LiteGraduateRefusal('relay_unavailable', `unexpected graduation answer (HTTP ${response.status})`);
}

async function findChainAccount(name: string): Promise<unknown> {
  // Loaded on use: the configured API set's client stays out of this module's static graph.
  const { getFindAccounts } = await import('@transaction/lib/hive-api');
  const { accounts } = await getFindAccounts(name);
  return accounts.find((account) => account.name === name) ?? null;
}

export const liteGraduationGateway: GraduationGateway = {
  graduate: postGraduate,
  relayLink: (tx) => relayL2(liteGatewayEndpoint(), tx),
  linkedAccount: async (name) => (await fetchLiteGraduation(name)).linked_account,
  findAccount: findChainAccount
};
