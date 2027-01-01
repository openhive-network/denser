#!/usr/bin/env bash
# Every unit-test file of the tree (*.test.{ts,tsx,js,mjs}): the mocha suites of
# packages/renderer and packages/transaction, and a node:test run per group of the
# rest (test_group below; TypeScript through node's type stripping), plus the
# integration site's upkeep check (stack/integration/test-upkeep.sh: bash with stand-ins
# for docker, git, df and curl; it mostly waits, so it runs beside the others and its
# output is printed after theirs): the `baseline` slot and the `unit` suite of the quick,
# full and canary slots. The files are found, not listed: one that no group claims and
# no exclusion names fails the suite under its own name.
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

# Every *.test.{ts,tsx,js,mjs} file of the tree: tracked and new untracked ones when
# git works in the workspace, else a walk of the tree.
list_test_files() {
    if git -c safe.directory='*' rev-parse --is-inside-work-tree > /dev/null 2>&1; then
        git -c safe.directory='*' ls-files --cached --others --exclude-standard -- \
            '*.test.ts' '*.test.tsx' '*.test.js' '*.test.mjs'
    else
        find . \( -name node_modules -o -name .git -o -name npm-common-config -o -name .next \
            -o -name .turbo -o -name dist -o -name test-results -o -name playwright-report \
            -o -name coverage -o -name .nyc_output \) -prune -o -type f \
            \( -name '*.test.ts' -o -name '*.test.tsx' -o -name '*.test.js' -o -name '*.test.mjs' \) \
            -print | sed 's#^\./##'
    fi | sort -u
}

# The suite a test file runs in: mocha-renderer and mocha-transaction are their
# packages' mocha globs (package.json `test`, *.test.ts only: another extension there
# is left unclaimed rather than claimed and never run), every other group a node --test run
# (TypeScript through node's type stripping). "exclude" marks a file no unit run
# takes; an empty answer is a file no group claims, which fails the suite.
test_group() {
    case "$1" in
        # Playwright's own test files, run by the e2e suites. Its support helpers'
        # node:test files are unit tests and fall through to their app's group.
        */playwright/tests/support/*) ;;
        */playwright/tests/* | playwright/tests/*) echo exclude; return ;;
    esac
    case "$1" in
        packages/renderer/src/*.test.ts) echo mocha-renderer ;;
        packages/transaction/lib/*.test.ts) echo mocha-transaction ;;
        scripts/ci-helpers/*) echo ci-helpers ;;
        scripts/ci/*) echo ci-scripts ;;
        .aidev/*) echo aidev ;;
        docker/*) echo docker ;;
        scripts/check-beekeeper-lockfile.test.*) echo beekeeper-lockfile ;;
        scripts/check-playwright-test-ids.test.*) echo playwright-test-ids ;;
        scripts/*translation*.test.*) echo translations ;;
        scripts/*/*) ;;
        scripts/*) echo scripts ;;
        packages/eslint-config-custom/*) echo eslint-config-custom ;;
        playwright/support/*) echo playwright-support ;;
        packages/ui/*) echo ui ;;
        packages/smart-signer/*) echo smart-signer ;;
        packages/common-hiveio-packages/*) echo common-hiveio-packages ;;
        packages/middleware/*) echo middleware ;;
        apps/blog/*) echo blog ;;
        apps/wallet/*) echo wallet ;;
    esac
}

NODE_TEST_GROUPS=(ci-helpers ci-scripts aidev docker translations eslint-config-custom beekeeper-lockfile
    playwright-test-ids scripts playwright-support ui smart-signer
    common-hiveio-packages middleware blog wallet)

declare -A group_files=()
unclaimed=()
while IFS= read -r file; do
    [ -f "$file" ] || continue
    group="$(test_group "$file")"
    case "$group" in
        exclude | mocha-*) ;;
        "") unclaimed+=("$file") ;;
        *) group_files[$group]+="$file"$'\n' ;;
    esac
done < <(list_test_files)

# Starts CMD in the background in a process group of its own, whose id is $!, so that
# stopping it reaches everything it started.
start_group() {
    set -m
    "$@" < /dev/null &
    set +m
}

upkeep_check() { stack/integration/test-upkeep.sh > "$upkeep_log" 2>&1; }

upkeep_pid=""
tests_pid=""
upkeep_log="$(mktemp)"
upkeep_cases="$(mktemp)"
cleanup() {
    local pid
    for pid in $tests_pid $upkeep_pid; do
        kill -- -"$pid" 2> /dev/null || true
    done
    rm -f "$upkeep_log" "$upkeep_cases"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Runs one group of tests and waits for it. Bash holds a signal back until a foreground
# command ends but not during `wait`, so a stopped suite ends at once.
run_tests() {
    local rc=0
    start_group run_with_junit_fallback "$@"
    tests_pid=$!
    wait "$tests_pid" || rc=$?
    tests_pid=""
    return "$rc"
}

status=0
start_group upkeep_check
upkeep_pid=$!

if [ "${#unclaimed[@]}" -gt 0 ]; then
    echo "== unclaimed test files" >&2
    unclaimed_cases="$(mktemp)"
    for file in "${unclaimed[@]}"; do
        echo "unit: no runner for $file: give its directory a group in test_group of .aidev/run-unit-tests.sh, or exclude it there with the reason" >&2
        printf 'case\t%s\tfail\t0\tno unit runner claims this test file (test_group in .aidev/run-unit-tests.sh)\n' "$file" >> "$unclaimed_cases"
    done
    junit_write_cases "$PWD/test-results/unit/unclaimed.xml" unclaimed "$unclaimed_cases"
    rm -f "$unclaimed_cases"
    status=1
fi

for pkg in renderer transaction; do
    echo "== mocha packages/$pkg" >&2
    junit="$PWD/test-results/unit/$pkg.xml"
    run_tests "$junit" "$pkg" pnpm --filter "@hive/$pkg" test --reporter xunit \
        --reporter-option "output=$junit" || status=1
done

for group in "${NODE_TEST_GROUPS[@]}"; do
    [ -n "${group_files[$group]:-}" ] || continue
    mapfile -t files < <(printf '%s' "${group_files[$group]}")
    echo "== node --test $group (${#files[@]} files)" >&2
    junit="$PWD/test-results/unit/$group.xml"
    run_tests "$junit" "$group" node --test \
        --test-reporter=spec --test-reporter-destination=stdout \
        --test-reporter=junit --test-reporter-destination="$junit" \
        "${files[@]}" || status=1
done

echo "== stack/integration/test-upkeep.sh" >&2
# One junit case per "ok   NAME" / "FAIL NAME" line it prints.
junit="$PWD/test-results/unit/integration-upkeep.xml"
upkeep_status=0
wait "$upkeep_pid" || upkeep_status=$?
upkeep_pid=""
cat "$upkeep_log"
sed -n -e 's/^ok   \(.*\)$/case\t\1\tpass\t0\t/p' \
    -e 's|^FAIL \(.*\)$|case\t\1\tfail\t0\tcheck failed\t'"$upkeep_log"'|p' "$upkeep_log" > "$upkeep_cases"
if [ "$upkeep_status" -ne 0 ] && ! grep -q $'\tfail\t' "$upkeep_cases"; then
    printf 'case\ttest-upkeep.sh\tfail\t0\texited %s before a failing check\t%s\n' "$upkeep_status" "$upkeep_log" >> "$upkeep_cases"
fi
junit_write_cases "$junit" integration-upkeep "$upkeep_cases"
[ "$upkeep_status" -eq 0 ] || status=1
exit "$status"
