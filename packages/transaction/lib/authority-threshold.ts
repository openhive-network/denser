import type { PasswordChangeRole } from './password-change';

/** A role of an `AccountAuthorityUpdateOperation`, as far as the threshold check reads it */
export interface ThresholdRole {
  changed: boolean;
  value: { weight_threshold: number };
}

/**
 * The first changed owner, active or posting role whose weight threshold is below 1, or null. With
 * such a threshold the chain accepts that authority's transactions without any signature.
 */
export function roleWithThresholdBelowOne(role: (level: PasswordChangeRole) => ThresholdRole): PasswordChangeRole | null {
  for (const level of ['owner', 'active', 'posting'] as const) {
    const authority = role(level);
    if (authority.changed && !(authority.value.weight_threshold >= 1)) return level;
  }
  return null;
}
