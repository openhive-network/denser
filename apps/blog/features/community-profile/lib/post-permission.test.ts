import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getPostRestriction, type PostRestriction } from './post-permission.ts';

const SIGNED_OUT = null;

type RoleCase = [role: string | null, restriction: PostRestriction | null];

const OPEN_COMMUNITY: RoleCase[] = [
  [SIGNED_OUT, null],
  ['muted', 'muted'],
  ['guest', null],
  ['member', null],
  ['mod', null],
  ['admin', null],
  ['owner', null]
];

const MEMBERS_ONLY_COMMUNITY: RoleCase[] = [
  [SIGNED_OUT, null],
  ['muted', 'muted'],
  ['guest', 'members_only'],
  ['', 'members_only'],
  ['member', null],
  ['mod', null],
  ['admin', null],
  ['owner', null]
];

const CASES_BY_TYPE: [typeId: number, cases: RoleCase[]][] = [
  [1, OPEN_COMMUNITY],
  [2, MEMBERS_ONLY_COMMUNITY],
  [3, MEMBERS_ONLY_COMMUNITY]
];

describe('getPostRestriction', () => {
  for (const [typeId, cases] of CASES_BY_TYPE) {
    for (const [role, restriction] of cases) {
      it(`type ${typeId}, ${role === SIGNED_OUT ? 'signed out' : `role "${role}"`}: ${restriction ?? 'may post'}`, () => {
        assert.equal(getPostRestriction(typeId, role), restriction);
      });
    }
  }
});
