#!/usr/bin/env bash
# The mocha unit suites of packages/renderer and packages/transaction, and the
# node:test suites of scripts/ci-helpers, .aidev, scripts/check-*-translations (with scripts/korean-translations and scripts/translation-usage), packages/eslint-config-custom, scripts/check-beekeeper-lockfile, scripts/check-workerbee-patch, scripts/check-playwright-test-ids, playwright/support, packages/ui, packages/smart-signer, packages/common-hiveio-packages,
# apps/blog and apps/wallet (run through node's TypeScript type stripping), and the
# integration site's upkeep check (stack/integration/test-upkeep.sh: bash with stand-ins
# for docker, git, df and curl): the `baseline` slot and the `unit` suite of the quick,
# full and canary slots.
# No server, no network: playwright/support/secret-redaction.test.ts runs a small
# Playwright suite on a page it sets itself, in the image's Chromium.
# Each package writes junit (mocha's built-in xunit reporter) to test-results/unit/, the per-test evidence AIDEV reads from the binding's
# `artifacts:` path; the exit code is the verdict.
set -euo pipefail

cd "$(dirname "$0")/.."

# shellcheck source=pnpm-deps.sh
source .aidev/pnpm-deps.sh
# shellcheck source=junit-helpers.sh
source .aidev/junit-helpers.sh

# Last-run-wins: a report left by an earlier run must not be read as this one's.
rm -rf test-results/unit
mkdir -p test-results/unit

status=0
for pkg in renderer transaction; do
    echo "== mocha packages/$pkg" >&2
    junit="$PWD/test-results/unit/$pkg.xml"
    run_with_junit_fallback "$junit" "$pkg" pnpm --filter "@hive/$pkg" test --reporter xunit \
        --reporter-option "output=$junit" < /dev/null || status=1
done

echo "== node --test scripts/ci-helpers" >&2
junit="$PWD/test-results/unit/ci-helpers.xml"
run_with_junit_fallback "$junit" ci-helpers node --test \
    --test-reporter=spec --test-reporter-destination=stdout \
    --test-reporter=junit --test-reporter-destination="$junit" \
    scripts/ci-helpers/*.test.js < /dev/null || status=1

echo "== node --test .aidev" >&2
junit="$PWD/test-results/unit/aidev.xml"
run_with_junit_fallback "$junit" aidev node --test \
    --test-reporter=spec --test-reporter-destination=stdout \
    --test-reporter=junit --test-reporter-destination="$junit" \
    .aidev/run-live-e2e.test.mjs .aidev/test-map.test.mjs .aidev/base-path-front.test.mjs .aidev/fixture-shards.test.mjs \
    .aidev/lighthouse-fixture/image-server.test.mjs .aidev/fixture-proxy-serve.test.mjs < /dev/null || status=1

echo "== node --test scripts/check-*-translations" >&2
junit="$PWD/test-results/unit/translations.xml"
run_with_junit_fallback "$junit" translations node --test \
    --test-reporter=spec --test-reporter-destination=stdout \
    --test-reporter=junit --test-reporter-destination="$junit" \
    scripts/check-wallet-translations.test.js scripts/check-blog-translations.test.js \
    scripts/check-smart-signer-translations.test.js scripts/korean-translations.test.js \
    scripts/translation-usage.test.js < /dev/null || status=1

echo "== node --test packages/eslint-config-custom" >&2
junit="$PWD/test-results/unit/eslint-config-custom.xml"
run_with_junit_fallback "$junit" eslint-config-custom node --test \
    --test-reporter=spec --test-reporter-destination=stdout \
    --test-reporter=junit --test-reporter-destination="$junit" \
    packages/eslint-config-custom/index.test.js < /dev/null || status=1

echo "== node --test scripts/check-beekeeper-lockfile" >&2
junit="$PWD/test-results/unit/beekeeper-lockfile.xml"
run_with_junit_fallback "$junit" beekeeper-lockfile node --test \
    --test-reporter=spec --test-reporter-destination=stdout \
    --test-reporter=junit --test-reporter-destination="$junit" \
    scripts/check-beekeeper-lockfile.test.js < /dev/null || status=1

echo "== node --test scripts/check-workerbee-patch" >&2
junit="$PWD/test-results/unit/workerbee-patch.xml"
run_with_junit_fallback "$junit" workerbee-patch node --test \
    --test-reporter=spec --test-reporter-destination=stdout \
    --test-reporter=junit --test-reporter-destination="$junit" \
    scripts/check-workerbee-patch.test.js < /dev/null || status=1

echo "== node --test scripts/check-playwright-test-ids" >&2
junit="$PWD/test-results/unit/playwright-test-ids.xml"
run_with_junit_fallback "$junit" playwright-test-ids node --test \
    --test-reporter=spec --test-reporter-destination=stdout \
    --test-reporter=junit --test-reporter-destination="$junit" \
    scripts/check-playwright-test-ids.test.js < /dev/null || status=1

echo "== node --test playwright/support" >&2
junit="$PWD/test-results/unit/playwright-support.xml"
run_with_junit_fallback "$junit" playwright-support node --test \
    --test-reporter=spec --test-reporter-destination=stdout \
    --test-reporter=junit --test-reporter-destination="$junit" \
    playwright/support/timeouts.test.ts playwright/support/broadcast/operations.test.ts \
    playwright/support/secret-redaction.test.ts < /dev/null || status=1

echo "== node --test packages/ui" >&2
junit="$PWD/test-results/unit/ui.xml"
run_with_junit_fallback "$junit" ui node --test \
    --test-reporter=spec --test-reporter-destination=stdout \
    --test-reporter=junit --test-reporter-destination="$junit" \
    packages/ui/lib/time-ago.test.ts packages/ui/lib/server-query-cache.test.ts \
    packages/ui/lib/site-url.test.ts packages/ui/lib/operation-mutation.test.ts \
    packages/ui/lib/account-name-rules.test.ts packages/ui/lib/asset-math.test.ts \
    packages/ui/lib/math-utils.test.ts packages/ui/lib/locale-format.test.ts \
    packages/ui/lib/followed-locale.test.ts \
    packages/ui/lib/memo-secret-check.test.ts packages/ui/lib/common-instrumentation.test.ts \
    packages/ui/lib/storage-with-ttl-notify.test.ts packages/ui/lib/storage-with-ttl.test.ts \
    packages/ui/lib/app-api-path.test.ts \
    packages/ui/lib/locale-cookie.test.ts packages/ui/lib/locale-negotiation.test.ts \
    packages/ui/lib/month-year.test.ts packages/ui/lib/pseudo-locale.test.ts \
    packages/ui/lib/session-time.test.ts packages/ui/lib/user-cancelled.test.ts \
    packages/ui/config/chat.test.ts packages/ui/config/api-sets.test.ts packages/ui/config/hiveauth.test.ts \
    packages/ui/config/lists/phishing.test.ts packages/ui/config/lists/compromised-accounts.test.ts \
    packages/ui/lib/passkey-signers.test.ts packages/ui/lib/sanitize-url.test.ts \
    packages/ui/lib/html-escape-json.test.ts packages/ui/lib/reputation.test.ts \
    packages/ui/lib/i18n-interpolation.test.ts packages/ui/lib/i18n-fallback-report.test.ts \
    packages/ui/lib/chunk-load-error.test.ts packages/ui/lib/api-set-switch-toast.test.ts \
    packages/ui/lib/api-sets-storage.test.ts \
    packages/ui/lib/api-sets-labels.test.ts \
    packages/ui/lib/sentry-deployment.test.ts packages/ui/lib/sentry-deferred-load.test.ts \
    packages/ui/lib/avatar-version.test.ts packages/ui/lib/avatar-utils.test.ts \
    packages/ui/components/hooks/use-toast.test.ts < /dev/null || status=1
echo "== node --test packages/smart-signer" >&2
junit="$PWD/test-results/unit/smart-signer.xml"
run_with_junit_fallback "$junit" smart-signer node --test \
    --test-reporter=spec --test-reporter-destination=stdout \
    --test-reporter=junit --test-reporter-destination="$junit" \
    packages/smart-signer/lib/oauth/return-url.test.ts \
    packages/smart-signer/lib/oauth/config.test.ts \
    packages/smart-signer/lib/oauth/handlers.test.ts \
    packages/smart-signer/lib/oauth/profile-text.test.ts \
    packages/smart-signer/lib/google-drive-urls.test.ts \
    packages/smart-signer/lib/condenser-migration.test.ts \
    packages/smart-signer/lib/validators/key-role.test.ts \
    packages/smart-signer/lib/validators/key-role-hint.test.ts \
    packages/smart-signer/lib/validators/translated-errors.test.ts \
    packages/smart-signer/lib/validators/validate-password.test.ts \
    packages/smart-signer/lib/validation-error-message.test.ts \
    packages/smart-signer/lib/validators/validate-key-authority.test.ts \
    packages/smart-signer/lib/memo-crypto.test.ts \
    packages/smart-signer/lib/ephemeral-beekeeper.test.ts \
    packages/smart-signer/lib/ephemeral-beekeeper-queue.test.ts \
    packages/smart-signer/lib/memo-layout.test.ts \
    packages/smart-signer/lib/metamask-snap-version.test.ts \
    packages/smart-signer/lib/signer/keychain-memo-crypto.test.ts \
    packages/smart-signer/lib/signer/peakvault-memo-crypto.test.ts \
    packages/smart-signer/lib/signer/peakvault-signing.test.ts \
    packages/smart-signer/lib/signer/wallet-request-rejected.test.ts \
    packages/smart-signer/lib/signer/binary-challenge.test.ts \
    packages/smart-signer/lib/storage-mixin.test.ts \
    packages/smart-signer/lib/signer/credential-storage.test.ts \
    packages/smart-signer/lib/signer/tab-credentials.test.ts \
    packages/smart-signer/lib/auth/key-protection.test.ts \
    packages/smart-signer/lib/signer/safe-storage-registration.test.ts \
    packages/smart-signer/lib/signer/prompted-key-registration.test.ts \
    packages/smart-signer/lib/signer/google-drive-wallet-errors.test.ts \
    packages/smart-signer/lib/signer/operation-summary.test.ts \
    packages/smart-signer/lib/signer/signer-passkey.test.ts \
    packages/smart-signer/lib/auth/accounts.test.ts \
    packages/smart-signer/lib/auth/chat-session.test.ts \
    packages/smart-signer/lib/auth/chat-sign-out.test.ts \
    packages/smart-signer/lib/auth/matrix-devices.test.ts \
    packages/smart-signer/lib/auth/matrix-login-token.test.ts \
    packages/smart-signer/lib/api-handlers/auth/logout.test.ts \
    packages/smart-signer/lib/csrf-protection.test.ts \
    packages/smart-signer/lib/google-drive-token-request.test.ts \
    packages/smart-signer/lib/api-handlers/chat/sso.test.ts \
    packages/smart-signer/lib/same-origin-request.test.ts \
    packages/smart-signer/lib/api-handlers/auth/challenge.test.ts \
    packages/smart-signer/lib/session.test.ts \
    packages/smart-signer/lib/api-handlers/auth/shared-session.test.ts \
    packages/smart-signer/lib/auth/auth-storage-desync.test.ts \
    packages/smart-signer/lib/hbauth-service.test.ts \
    packages/smart-signer/lib/auth/login-authority.test.ts \
    packages/smart-signer/lib/auth/user-localstore.test.ts \
    packages/smart-signer/lib/auth/sign-in-lock.test.ts \
    packages/smart-signer/lib/auth/added-key-sign-in.test.ts \
    packages/smart-signer/lib/auth/safe-storage-unlock.test.ts \
    packages/smart-signer/lib/auth/shown-active-check.test.ts \
    packages/smart-signer/lib/passkey-unlock/passkey-unlock-ceremony.test.ts \
    packages/smart-signer/lib/passkey-unlock/passkey-unlock.test.ts \
    packages/smart-signer/lib/passkey-unlock/passkey-unlock-store.test.ts \
    packages/smart-signer/components/auth/methods/use-linked-passkey-unlock.test.ts \
    packages/smart-signer/lib/auth-error.test.ts \
    packages/smart-signer/lib/fetch-json.test.ts \
    packages/smart-signer/lib/signer/unlock-hint.test.ts \
    packages/smart-signer/lib/signer/signed-in-check.test.ts \
    packages/smart-signer/lib/signer/google-drive-missing-key.test.ts \
    packages/smart-signer/lib/signer/google-drive-sign-in-cancelled.test.ts \
    packages/smart-signer/lib/passkey/signer-client.test.ts \
    packages/smart-signer/lib/passkey/posting-key-match.test.ts \
    packages/smart-signer/lib/hiveauth/session.test.ts \
    packages/smart-signer/lib/hiveauth/channel.test.ts \
    packages/smart-signer/lib/hiveauth/nonced-has-client.test.ts < /dev/null || status=1
echo "== node --test packages/common-hiveio-packages" >&2
junit="$PWD/test-results/unit/common-hiveio-packages.xml"
run_with_junit_fallback "$junit" common-hiveio-packages node --test \
    --test-reporter=spec --test-reporter-destination=stdout \
    --test-reporter=junit --test-reporter-destination="$junit" \
    packages/common-hiveio-packages/src/hb-auth/safe-storage-generation.test.ts \
    packages/common-hiveio-packages/src/hb-auth/hbauth-service.test.ts \
    packages/common-hiveio-packages/src/hb-auth/worker-release.test.ts \
    packages/common-hiveio-packages/src/hb-auth/safe-storage-lock.test.ts \
    packages/common-hiveio-packages/src/hb-auth/lite-wallet-client.test.ts < /dev/null || status=1
echo "== node --test packages/middleware" >&2
junit="$PWD/test-results/unit/middleware.xml"
run_with_junit_fallback "$junit" middleware node --test \
    --test-reporter=spec --test-reporter-destination=stdout \
    --test-reporter=junit --test-reporter-destination="$junit" \
    packages/middleware/lib/matcher.test.ts packages/middleware/lib/csp.test.ts \
    packages/middleware/lib/public-cache.test.ts packages/middleware/lib/locale-detection.test.ts < /dev/null || status=1
echo "== node --test apps/blog" >&2
junit="$PWD/test-results/unit/blog.xml"
run_with_junit_fallback "$junit" blog node --test \
    --test-reporter=spec --test-reporter-destination=stdout \
    --test-reporter=junit --test-reporter-destination="$junit" \
    apps/blog/lib/canonical-url.test.ts \
    apps/blog/lib/json-ld.test.ts \
    apps/blog/lib/structured-data.test.ts \
    apps/blog/lib/seo-robots.test.ts \
    apps/blog/lib/sitemap-entries.test.ts \
    apps/blog/lib/in-app-redirect-url.test.ts \
    apps/blog/lib/post-summary.test.ts \
    apps/blog/lib/chat-eligibility.test.ts \
    apps/blog/lib/fyp-api.test.ts \
    apps/blog/lib/cut-body.test.ts \
    apps/blog/lib/listed-content.test.ts \
    apps/blog/lib/matrix-login-token-route.test.ts \
    apps/blog/lib/fetch-matrix-login-token.test.ts \
    apps/blog/lib/service-unavailable.test.ts \
    apps/blog/lib/service-unavailable-english.test.ts \
    apps/blog/lib/body-image-url.test.ts \
    apps/blog/lib/site-path.test.ts \
    apps/blog/features/list-of-posts/lib/card-image-src.test.ts \
    apps/blog/features/list-of-posts/lib/card-image.test.ts \
    apps/blog/components/hooks/use-chat-token-request.test.ts \
    apps/blog/components/hooks/use-auto-retry.test.ts \
    apps/blog/features/layouts/user-profile/lib/social-links.test.ts \
    apps/blog/features/layouts/lib/explorer-url.test.ts \
    apps/blog/features/activity-log/lib/merge-notifications.test.ts \
    apps/blog/features/activity-log/lib/notification-source.test.ts \
    apps/blog/features/activity-log/lib/notification-message.test.ts \
    apps/blog/features/activity-log/lib/notification-href.test.ts \
    apps/blog/features/post-editor/lib/scroll-sync-anchors.test.ts \
    apps/blog/features/post-editor/lib/image-markdown.test.ts \
    apps/blog/features/post-editor/lib/mention-completion.test.ts \
    apps/blog/features/post-editor/lib/proxy-auth.test.ts \
    apps/blog/features/account-settings/lib/post-with-progress.test.ts \
    apps/blog/features/votes/hooks/logged-user-contexts.test.ts \
    apps/blog/features/votes/lib/viewer-vote.test.ts \
    apps/blog/features/votes/lib/removed-votes.test.ts \
    apps/blog/features/votes/lib/optimistic-total-votes.test.ts \
    apps/blog/features/post-rendering/lib/votes-before-payout.test.ts \
    apps/blog/features/post-rendering/lib/votes-after-payout.test.ts \
    apps/blog/features/post-rendering/lib/counted-votes.test.ts \
    apps/blog/features/post-rendering/lib/paginate-threads.test.ts \
    apps/blog/features/post-rendering/lib/community-description-html.test.ts \
    apps/blog/features/post-rendering/lib/twitch-iframes.test.ts \
    apps/blog/features/matrix-chat/lib/message-view.test.ts \
    apps/blog/features/matrix-chat/lib/outbox.test.ts \
    apps/blog/features/matrix-chat/lib/outgoing-queue.test.ts \
    apps/blog/features/matrix-chat/lib/chat-time.test.ts \
    apps/blog/features/matrix-chat/lib/back-pagination.test.ts \
    apps/blog/features/matrix-chat/lib/matrix-chat-sign-in.test.ts \
    apps/blog/features/matrix-chat/lib/login-token-gate.test.ts \
    apps/blog/features/matrix-chat/lib/matrix-chat-session.test.ts \
    apps/blog/features/matrix-chat/lib/rtc-transports-probe.test.ts \
    apps/blog/features/matrix-chat/lib/sdk-log-routing.test.ts \
    apps/blog/features/matrix-chat/lib/sender-label.test.ts \
    apps/blog/features/lite-account/lite-did.test.ts \
    apps/blog/features/lite-account/lite-wallet-errors.test.ts \
    apps/blog/features/lite-account/lite-reply-optimistic.test.ts \
    apps/blog/features/lite-account/use-lite-gateway-health.test.ts \
    apps/blog/features/lite-account/lite-endpoints.test.ts \
    apps/blog/features/lite-account/lite-root-post.test.ts \
    apps/blog/features/lite-account/lite-ownership.test.ts \
    apps/blog/features/lite-account/lite-manage-cache.test.ts \
    apps/blog/features/lite-account/lite-name-availability.test.ts \
    apps/blog/features/lite-account/lite-name-checker.test.ts \
    apps/blog/features/lite-account/lite-sign-in-handoff.test.ts \
    apps/blog/features/lite-account/lite-storage.test.ts \
    apps/blog/features/lite-account/lite-social.test.ts \
    apps/blog/features/lite-account/lite-social-state.test.ts \
    apps/blog/features/lite-account/lite-read-marker.test.ts \
    apps/blog/features/lite-account/lite-identity-record.test.ts \
    apps/blog/features/lite-account/lite-key-store.test.ts \
    apps/blog/features/lite-account/lite-authority-state.test.ts \
    apps/blog/features/lite-account/lite-passkey-label.test.ts \
    apps/blog/features/lite-account/lite-graduation-state.test.ts \
    apps/blog/features/lite-account/lite-graduation.test.ts \
    apps/blog/lib/lite-relay/gateway-paths.test.ts \
    apps/blog/lib/lite-relay/gateway-url.test.ts \
    apps/blog/playwright/tests/support/fixture-misses/known-misses.test.ts \
    apps/blog/playwright/tests/support/fixture-shards/shard-specs.test.ts < /dev/null || status=1
echo "== node --test apps/wallet" >&2
junit="$PWD/test-results/unit/wallet.xml"
run_with_junit_fallback "$junit" wallet node --test \
    --test-reporter=spec --test-reporter-destination=stdout \
    --test-reporter=junit --test-reporter-destination="$junit" \
    apps/wallet/i18n/settings.test.ts \
    apps/wallet/lib/history-filter.test.ts \
    apps/wallet/lib/transfer-suggestions.test.ts \
    apps/wallet/feature/delegations/lib/incoming-delegations.test.ts \
    apps/wallet/feature/transfers-page/lib/rc-amount.test.ts \
    apps/wallet/feature/transfers-page/lib/rc-display.test.ts \
    apps/wallet/playwright/tests/support/walletOperations.test.ts \
    apps/wallet/lib/encrypted-memo.test.ts \
    apps/wallet/lib/min-delegation.test.ts \
    apps/wallet/lib/scam-transfer-filter.test.ts \
    apps/wallet/lib/market-order-form.test.ts \
    apps/wallet/lib/financial-report.test.ts \
    apps/wallet/lib/financial-report-csv.test.ts \
    apps/wallet/lib/decimal-input.test.ts \
    apps/wallet/lib/dhf-funding.test.ts \
    apps/wallet/lib/dhf-faq.test.ts \
    apps/wallet/lib/proposals-list.test.ts \
    apps/wallet/lib/proposal-payments.test.ts \
    apps/wallet/lib/witness-row.test.ts \
    apps/wallet/lib/voters.test.ts \
    apps/wallet/lib/account-keys.test.ts \
    apps/wallet/lib/authority-checks.test.ts \
    apps/wallet/lib/change-password-keys.test.ts \
    apps/wallet/playwright/tests/support/contrast.test.ts < /dev/null || status=1
echo "== stack/integration/test-upkeep.sh" >&2
# One junit case per "ok   NAME" / "FAIL NAME" line it prints.
junit="$PWD/test-results/unit/integration-upkeep.xml"
upkeep_log="$(mktemp)"
upkeep_cases="$(mktemp)"
upkeep_status=0
stack/integration/test-upkeep.sh < /dev/null 2>&1 | tee "$upkeep_log" || upkeep_status=${PIPESTATUS[0]}
sed -n -e 's/^ok   \(.*\)$/case\t\1\tpass\t0\t/p' \
    -e 's|^FAIL \(.*\)$|case\t\1\tfail\t0\tcheck failed\t'"$upkeep_log"'|p' "$upkeep_log" > "$upkeep_cases"
if [ "$upkeep_status" -ne 0 ] && ! grep -q $'\tfail\t' "$upkeep_cases"; then
    printf 'case\ttest-upkeep.sh\tfail\t0\texited %s before a failing check\t%s\n' "$upkeep_status" "$upkeep_log" >> "$upkeep_cases"
fi
junit_write_cases "$junit" integration-upkeep "$upkeep_cases"
rm -f "$upkeep_log" "$upkeep_cases"
[ "$upkeep_status" -eq 0 ] || status=1
exit "$status"
