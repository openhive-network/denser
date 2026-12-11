#!/usr/bin/env node

/**
 * Blog Translation Validator: runs scripts/translation-validator.js on
 * apps/blog/locales with the blog's review policy.
 *
 * Usage: node scripts/check-blog-translations.js
 */

const path = require('path');
const { compareLocale, validateTranslations } = require('./translation-validator');

const POLICY = {
  /**
   * Keys whose value may legitimately be identical to English, per locale ('*'
   * for every locale): product names, abbreviations and words the language
   * borrows unchanged. Each entry needs a comment saying why.
   */
  identicalToEnglishAllowed: {
    '*': new Set([
      // Product, site, protocol and social platform names
      'navigation.profile_navbar.blog',
      'navigation.user_menu.login_method.keychain',
      'navigation.user_menu.login_method.peakvault',
      'navigation.user_menu.login_method.metamask',
      'navigation.user_menu.login_method.google',
      'navigation.user_menu.login_method.hiveauth',
      'user_profile.social.platforms.ig',
      'user_profile.social.platforms.yt',
      'user_profile.social.platforms.tg',
      'user_profile.social.platforms.bsky',
      'user_profile.social.platforms.dc',
      'user_profile.social.platforms.nostr',
      'user_profile.social.platforms.x',
      'navigation.sidebar.openhive_chat',
      // API names (bridge.*, hivemind's REST API, HAfAH, HiveSense), the same in every language
      'api_sets.set_titles.bridge',
      'api_sets.set_titles.hivemind_rest',
      'api_sets.set_titles.hafah',
      'api_sets.set_titles.hivesense',
      // The API sets panel's list separator (punctuation), the p95 statistic and the ms unit symbol
      'api_sets.panel.list_separator',
      'api_sets.panel.p95',
      'api_sets.panel.milliseconds',
      // Abbreviations
      'navigation.sidebar.faq',
      'navigation.main_nav_bar.ai_tag',
      'page_titles.faq',
      'communities.edit_props_dialog.nsfw',
      // Acknowledgement buttons
      'post_content.flag.ok',
      'vote_removal_dialog.confirm',
      // Example input formats (a Nostr public key prefix, a Bluesky handle), not text
      'settings_page.social_placeholders.nostr',
      'settings_page.social_placeholders.bsky',
      // A beneficiary's account and share: placeholders and punctuation only
      'submit_page.beneficiary_share'
    ]),
    pl: new Set([
      // Polish uses the same word
      'communities.mod',
      'communities.posts_count_one',
      'page_titles.blog'
    ]),
    es: new Set([
      // Lite accounts: borrowed words (blog, feed) and the passkey product term
      'lite_account.profile.tabs.blog',
      'lite_account.profile.tabs.feed',
      'lite_account.passkey.passkey_label',
      'lite_account.passkey.passkey_default_label',
      'lite_account.devices.passkey_title',
      'lite_account.devices.passkey_member',
      // Spanish uses the same word
      'page_titles.blog',
      'chat_widget.chat',
      'submit_page.spoiler',
      'navigation.profile_navbar.social',
      'navigation.profile_social_tab_navbar.personal',
      'communities.roles',
      'page_titles.sections.roles'
    ]),
    fr: new Set([
      // Lite accounts: borrowed word (blog) and the passkey product term
      'lite_account.profile.tabs.blog',
      'lite_account.passkey.passkey_label',
      'lite_account.passkey.passkey_default_label',
      'lite_account.devices.passkey_title',
      // French uses the same word
      'page_titles.blog',
      'submit_page.spoiler',
      'submit_page.toolbar.image',
      'global.time.minutes',
      'global.time.minutes_count_one',
      'global.time.minutes_count_many',
      'global.time.minutes_count_other',
      'global.notifications_region',
      'global.toast_announcement',
      'navigation.profile_navbar.social',
      'navigation.profile_navbar.notifications',
      'navigation.user_menu.notifications',
      'navigation.user_menu.notifications_count',
      'navigation.profile_social_tab_navbar.badges',
      'navigation.profile_notifications_tab_navbar.mentions',
      'communities.notes',
      'communities.titles.description',
      'post_content.suggestions.title',
      'select_sort.sort_comments.votes',
      'cards.post_card.votes_count_one',
      'cards.post_card.votes_count_many',
      'cards.post_card.votes_count_other',
      'post_content.footer.votes_count_one',
      'post_content.footer.votes_count_many',
      'post_content.footer.votes_count_other'
    ]),
    it: new Set([
      // Lite accounts: borrowed words (blog, feed, backup) and the passkey product term
      'lite_account.profile.tabs.blog',
      'lite_account.profile.tabs.feed',
      'lite_account.passkey.passkey_label',
      'lite_account.passkey.passkey_default_label',
      'lite_account.devices.passkey_title',
      'lite_account.devices.passkey_member',
      'lite_account.devices.backup_member',
      // Italian uses the same word
      'page_titles.blog',
      'chat_widget.chat',
      'submit_page.spoiler',
      'settings_page.endpoint',
      'cards.post_card.in',
      'post_content.in',
      'post_content.footer.in',
      'user_profile.lists.post_count.one',
      'user_profile.lists.list.accounts_count_one',
      'communities.posts_count_one'
    ])
  }
};

if (require.main === module) {
  validateTranslations({
    appName: 'Blog',
    localesDir: path.join(__dirname, '../apps/blog/locales'),
    policy: POLICY
  });
}

module.exports = {
  compareLocale: (reference, target, locale) => compareLocale(reference, target, locale, POLICY)
};
