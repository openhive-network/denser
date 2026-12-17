import { getLogger } from '@hive/ui/lib/logging';
import { setStorageItem, getStorageItem, StorageTTL } from '@ui/lib/storage-with-ttl';
import { readLocaleCookie } from '@ui/lib/locale-cookie';
import {
  CONDENSER_LOGIN_KEYS,
  readCondenserLanguage,
  removeCondenserKeys,
  type CondenserMigrationProfile
} from '@smart-signer/lib/condenser-migration';
import { languages } from '@/blog/i18n/settings';
import { setLanguage } from '@/blog/utils/language';

// Direct localStorage access is intentional: we read/write Condenser's legacy
// keys which have no TTL structure.
/* eslint-disable no-restricted-globals */

const logger = getLogger('app');

// --- Condenser data format types ---

interface CondenserBeneficiary {
  username: string;
  percent: string;
}

interface CondenserTemplate {
  name: string;
  beneficiaries?: CondenserBeneficiary[];
  payoutType?: string;
  maxAcceptedPayout?: number | null;
  markdown?: string;
  title?: string;
  summary?: string;
  altAuthor?: string;
  tags?: string;
  community?: string;
}

interface CondenserDraft {
  formId?: string;
  title?: string;
  tags?: string;
  body?: string;
  summary?: string;
  altAuthor?: string;
  payoutType?: string;
  beneficiaries?: CondenserBeneficiary[];
  maxAcceptedPayout?: number | null;
}

// --- Denser data format types ---

interface DenserBeneficiary {
  account: string;
  weight: string;
}

interface DenserTemplate {
  templateTitle: string;
  title: string;
  postArea: string;
  postSummary: string;
  tags: string;
  author: string;
  category: string;
  beneficiaries: DenserBeneficiary[];
  maxAcceptedPayout: number;
  payoutType: string;
}

interface DenserDraft {
  title: string;
  postArea: string;
  postSummary: string;
  tags: string;
  author: string;
  category: string;
  beneficiaries: DenserBeneficiary[];
  maxAcceptedPayout: number;
  payoutType: string;
}

// --- Field conversion helpers ---

function convertBeneficiaries(condenserBeneficiaries?: CondenserBeneficiary[]): DenserBeneficiary[] {
  if (!Array.isArray(condenserBeneficiaries)) return [];
  return condenserBeneficiaries.map((b) => ({
    account: b.username || '',
    weight: b.percent || '0'
  }));
}

function convertMaxAcceptedPayout(condenserValue: number | null | undefined, payoutType?: string): number {
  if (condenserValue != null) return condenserValue;
  // Derive from payoutType when maxAcceptedPayout is not stored (e.g. condenser templates)
  if (payoutType === '0%') return 0; // decline payout
  return 1000000; // no limit
}

function isCondenserTemplate(item: unknown): item is CondenserTemplate {
  return typeof item === 'object' && item !== null && 'name' in item && !('templateTitle' in item);
}

/**
 * Converts Condenser payout type strings to Denser format.
 * Condenser: '50/50', '100%-power', '0%'
 * Denser:    '50%',   '100%',        '0%'
 */
function convertPayoutType(condenserType: string | undefined): string {
  const map: Record<string, string> = {
    '50/50': '50%',
    '100%-power': '100%',
    '0%': '0%'
  };
  return (condenserType && map[condenserType]) ?? '50%';
}

// --- Migration functions ---

/**
 * Migrates language preference from Condenser's `language` key to Denser's `NEXT_LOCALE` cookie.
 * Only migrates if NEXT_LOCALE cookie doesn't already exist.
 */
function migrateLanguage(): void {
  try {
    // Skip if Denser already has a language set via cookie
    if (readLocaleCookie()) return;

    const locale = readCondenserLanguage(languages);
    if (locale) {
      setLanguage(locale);
      logger.info('Condenser migration: language "%s" migrated to NEXT_LOCALE', locale);
    }
  } catch (error) {
    logger.error(error, 'Condenser migration: failed to migrate language');
  }
}

/**
 * Migrates post templates from Condenser format to Denser format.
 * Both use the same key `hivePostTemplates-{username}` but different field names.
 *
 * Condenser: { name, markdown, summary, altAuthor, community, beneficiaries: [{username, percent}] }
 * Denser:    { templateTitle, postArea, postSummary, author, category, beneficiaries: [{account, weight}] }
 */
function migrateTemplates(username: string): void {
  try {
    const key = `hivePostTemplates-${username}`;

    // Use getStorageItem to handle both raw condenser JSON and TTL-wrapped format.
    // StorageCleanup may have already wrapped the raw data before this runs.
    const templates = getStorageItem<unknown[]>(key);
    if (!Array.isArray(templates) || templates.length === 0) return;

    // Check if any templates are in condenser format (has `name` instead of `templateTitle`)
    const hasCondenserFormat = templates.some(isCondenserTemplate);
    if (!hasCondenserFormat) return;

    const converted: DenserTemplate[] = templates.map((t) => {
      if (isCondenserTemplate(t)) {
        return {
          templateTitle: t.name,
          title: t.title || '',
          postArea: t.markdown || '',
          postSummary: t.summary || '',
          tags: t.tags || '',
          author: t.altAuthor || '',
          category: t.community || 'blog',
          beneficiaries: convertBeneficiaries(t.beneficiaries),
          maxAcceptedPayout: convertMaxAcceptedPayout(t.maxAcceptedPayout, t.payoutType),
          payoutType: convertPayoutType(t.payoutType)
        };
      }
      // Already in denser format, keep as-is
      return t as DenserTemplate;
    });

    setStorageItem(key, converted, StorageTTL.PERMANENT);
    logger.info('Condenser migration: %d templates migrated for user %s', converted.length, username);
  } catch (error) {
    logger.error(error, 'Condenser migration: failed to migrate templates for user %s', username);
  }
}

/**
 * Migrates the new-post draft from Condenser's `replyEditorData-submitStory`
 * to Denser's `postData-new-{username}`.
 *
 * Only migrates if the denser draft key doesn't already exist.
 */
function migrateDraft(username: string): void {
  try {
    const denserKey = `postData-new-${username}`;
    // Skip if Denser already has a draft for this user
    if (getStorageItem<DenserDraft>(denserKey)) return;

    const raw = localStorage.getItem('replyEditorData-submitStory');
    if (!raw) return;

    let draft: CondenserDraft;
    try {
      draft = JSON.parse(raw);
    } catch {
      return;
    }

    if (typeof draft !== 'object' || draft === null) return;

    // Only migrate if there's actual content
    if (!draft.body && !draft.title) return;

    const converted: DenserDraft = {
      title: draft.title || '',
      postArea: draft.body || '',
      postSummary: draft.summary || '',
      tags: draft.tags || '',
      author: draft.altAuthor || '',
      category: 'blog',
      beneficiaries: convertBeneficiaries(draft.beneficiaries),
      maxAcceptedPayout: convertMaxAcceptedPayout(draft.maxAcceptedPayout, draft.payoutType),
      payoutType: convertPayoutType(draft.payoutType)
    };

    setStorageItem(denserKey, converted, StorageTTL.DRAFT);
    logger.info('Condenser migration: post draft migrated for user %s', username);
  } catch (error) {
    logger.error(error, 'Condenser migration: failed to migrate draft for user %s', username);
  }
}

/**
 * Migrates reply/comment drafts from Condenser's `replyEditorData-{author}/{permlink}`
 * to Denser's `replyTo-/{author}/{permlink}-{username}`.
 *
 * Condenser stores reply drafts as JSON with a `body` field.
 * Denser stores them as plain strings (just the body text).
 *
 * Skips `replyEditorData-submitStory` (handled by `migrateDraft`) and `replyEditorData-rte` (not a draft).
 */
function migrateReplyDrafts(username: string): void {
  try {
    const prefix = 'replyEditorData-';
    const skipKeys = new Set([`${prefix}submitStory`, `${prefix}rte`]);
    let migratedCount = 0;

    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(prefix) || skipKeys.has(key)) continue;

      // Extract "author/permlink" from Condenser's formId.
      // Condenser uses: "replyEditorData-postFull-{author}/{permlink}-reply"
      let authorPermlink = key.slice(prefix.length);
      if (authorPermlink.startsWith('postFull-')) {
        authorPermlink = authorPermlink.slice('postFull-'.length);
      }
      if (authorPermlink.endsWith('-reply')) {
        authorPermlink = authorPermlink.slice(0, -'-reply'.length);
      }
      if (!authorPermlink || !authorPermlink.includes('/')) continue;

      const denserKey = `replyTo-/${authorPermlink}-${username}`;

      // Skip if Denser already has a draft for this reply
      if (getStorageItem<string>(denserKey)) continue;

      const raw = localStorage.getItem(key);
      if (!raw) continue;

      let body: string | undefined;
      try {
        const parsed = JSON.parse(raw);
        body = typeof parsed === 'object' && parsed !== null ? parsed.body : undefined;
      } catch {
        // Not valid JSON — skip
        continue;
      }

      if (!body) continue;

      setStorageItem(denserKey, body, StorageTTL.DRAFT);
      migratedCount++;
    }

    if (migratedCount > 0) {
      logger.info('Condenser migration: %d reply drafts migrated for user %s', migratedCount, username);
    }
  } catch (error) {
    logger.error(error, 'Condenser migration: failed to migrate reply drafts for user %s', username);
  }
}

/**
 * Migrates vote weights from Condenser's per-user keys to Denser's unified `votesValues`.
 *
 * Condenser: `voteWeight-{user}`, `voteWeightDown-{user}`, `voteWeight-{user}-comment`, `voteWeightDown-{user}-comment`
 *   Values: 100-10000 (where 10000 = 100%)
 * Denser: `votesValues` = { post: { upvote: [1-100], downvote: [1-100] }, comment: { upvote: [1-100], downvote: [1-100] } }
 *
 * Only migrates if `votesValues` doesn't already exist.
 */
function migrateVoteWeights(username: string): void {
  try {
    // Skip if Denser already has vote values
    if (getStorageItem('votesValues')) return;

    const postUp = localStorage.getItem(`voteWeight-${username}`);
    const postDown = localStorage.getItem(`voteWeightDown-${username}`);
    const commentUp = localStorage.getItem(`voteWeight-${username}-comment`);
    const commentDown = localStorage.getItem(`voteWeightDown-${username}-comment`);

    // Nothing to migrate
    if (!postUp && !postDown && !commentUp && !commentDown) return;

    // Convert from condenser range (100-10000) to denser range (1-100)
    const toPercent = (raw: string | null): number => {
      if (!raw) return 100;
      const val = Number(raw);
      if (isNaN(val) || val <= 0) return 100;
      return Math.max(1, Math.min(100, Math.round(val / 100)));
    };

    const votesValues = {
      post: {
        upvote: [toPercent(postUp)],
        downvote: [toPercent(postDown)]
      },
      comment: {
        upvote: [toPercent(commentUp)],
        downvote: [toPercent(commentDown)]
      }
    };

    setStorageItem('votesValues', votesValues, StorageTTL.PERMANENT);
    logger.info('Condenser migration: vote weights migrated for user %s', username);
  } catch (error) {
    logger.error(error, 'Condenser migration: failed to migrate vote weights for user %s', username);
  }
}

/**
 * Runs all data migrations that require a username.
 */
function migrateCondenserData(username: string): void {
  migrateTemplates(username);
  migrateDraft(username);
  migrateReplyDrafts(username);
  migrateVoteWeights(username);
}

/**
 * Removes known Condenser localStorage keys that are no longer needed.
 * Includes keys from migrated data (drafts, vote weights).
 */
function cleanupCondenserStorage(username: string): void {
  removeCondenserKeys(
    [
      'replyEditorData-rte',
      'replyEditorData-submitStory',
      `voteWeight-${username}`,
      `voteWeightDown-${username}`,
      `voteWeight-${username}-comment`,
      `voteWeightDown-${username}-comment`
    ],
    [
      /^showEditor-/,
      /^reblogged_/,
      /^featured-post-seen:/,
      /^promoted-post-seen:/,
      /^replyEditorData-/,
      /^voteWeight-/,
      /^voteWeightDown-/
    ]
  );
}

export const BLOG_CONDENSER_MIGRATION: CondenserMigrationProfile = {
  migratedFlagKey: 'condenser-migrated',
  logLabel: 'Condenser migration',
  migrateSettings: migrateLanguage,
  // Templates, drafts and vote weights are migrated before `cleanup` removes Condenser's copies;
  // these are synchronous and idempotent, so safe to run again when a Condenser login reappears.
  migrateUserData: migrateCondenserData,
  // No autopost2 means no condenser login — only remove migration markers,
  // not user data (replyEditorData-*, voteWeight-* etc.) which may belong to
  // users who have drafts/templates but never logged in via condenser.
  cleanupWithoutLogin: () => CONDENSER_LOGIN_KEYS.forEach((key) => localStorage.removeItem(key)),
  cleanup: cleanupCondenserStorage
};
