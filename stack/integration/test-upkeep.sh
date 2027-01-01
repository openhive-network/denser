#!/usr/bin/env bash
# Check follow mode's upkeep with stand-ins for docker, git, df and curl on PATH, so
# nothing on the host is touched (no image is really listed or removed):
#   - upgrade.sh with too little free disk (a faked df) skips the run (exit 6), says
#     DISK-LOW and disk_low in status/deployed.json, posts to RC_WEBHOOK_URL once a
#     day, even when status/ takes no writes, and first removes the superseded follow
#     and -subdirectory images, never one a container uses, the current one, the
#     previous release's, or another repository's;
#   - a follow image it can't resolve, or one outside denser's registry path,
#     removes nothing; an image docker refuses to remove is tried once a day;
#   - with enough free disk it goes past the guard (here to REFUSED: no checkout),
#     and a run that brings every app to the tip records its image and prunes;
#   - --quiet runs print nothing on stdout;
#   - a sync that brings in a changed upgrade.sh execs it once, the lock still held,
#     before anything is composed or applied; an unchanged one is not re-executed;
#   - the oauth check asks for the client of .env's chat provider, runs once per
#     revision and settings unless it fails, and is skipped without that client's secret;
#   - follow/serve.sh keeps its server running when serving.json can't be written,
#     and writes it again on the next release once it can;
#   - follow/serve.sh starts the release's own cluster.mjs (a primary and DENSER_WORKERS
#     workers; one process when unset), or plain server.js in a release without one, and
#     starts the next release, or exits, only once every process of the old one has
#     ended, killing one that does not end;
#   - follow/follow.sh puts docker/cluster.mjs in each release and makes a new release
#     when it changes;
#   - a failed `pnpm install` in follow/follow.sh is recorded in releases/install.json
#     and status/deployed.json says ROLLED-BACK with its log while the apps serve an
#     earlier commit; an install that succeeds clears it, and so do apps that serve
#     the checkout.
#
#   ./test-upkeep.sh
#
# Needs bash, node, python3 and setsid. Takes about 45 seconds. Prints "ok   NAME" or
# "FAIL NAME" per check.
#
# Exit: 0 every check passed; 1 one failed.
set -euo pipefail
cd "$(dirname "$0")"

failed=0
holds() { # holds NAME COMMAND...
    local name=$1
    shift
    if "$@"; then echo "ok   $name"; else echo "FAIL $name"; failed=1; fi
}
json() { python3 -c 'import json, sys; print(eval(sys.argv[2], {}, {"d": json.load(open(sys.argv[1]))}))' "$@"; }

t=$(mktemp -d)
serve_pid=""
trap '[ -z "$serve_pid" ] || kill "$serve_pid" 2>/dev/null || true; rm -rf "$t"' EXIT

repo=registry.gitlab.syncad.com/hive/denser
current_image=$repo/aidev-tests@sha256:cccc
previous_image=$repo/aidev-tests@sha256:old1
next_image=$repo/aidev-tests@sha256:dddd
head_rev=0123456789abcdef0123456789abcdef01234567
previous_rev=fedcba9876543210fedcba9876543210fedcba98
checkout=$t/checkout
site=$checkout/stack/integration
mkdir -p "$site/follow" "$checkout/.aidev" "$t/bin" "$t/run"
cp upgrade.sh "$site/"
cp follow/deployed.py follow/environment-image.sh "$site/follow/"
for apply in caddy-apply.sh varnish-apply.sh; do
    printf '#!/usr/bin/env bash\necho "%s" >> "$FAKE_CALLS"\n' "$apply" > "$site/$apply"
    chmod +x "$site/$apply"
done
site_env() { # site_env [LINE...]: .env with the site's settings and LINEs
    { echo SITE_HOST=test-upkeep.invalid
      echo DENSER_MIN_FREE_GB=5
      echo RC_WEBHOOK_URL=http://webhook.invalid/hooks/test
      [ $# = 0 ] || printf '%s\n' "$@"; } > "$site/.env"
}
profile() { printf 'environment:\n  kind: "container"\n  image: "%s"\n' "$1"; }
profile "$current_image" > "$checkout/.aidev/project.yaml"

# Releases: each app serves r2; blog's previous release r1 was built at
# $previous_rev, whose project.yaml names $previous_image.
for app in blog wallet; do
    mkdir -p "$site/releases/$app/r2"
    echo "{\"revision\":\"$head_rev\"}" > "$site/releases/$app/r2/release.json"
    ln -s r2 "$site/releases/$app/current"
    echo '{"release":"r2"}' > "$site/releases/$app/serving.json"
done
mkdir -p "$site/releases/blog/r1"
ln -s r1 "$site/releases/blog/previous"
previous_release() { echo "$1" > "$site/releases/blog/r1/release.json"; }
previous_release "{\"revision\":\"$previous_rev\"}"

# Each stand-in appends its arguments to $t/calls.
cat > "$t/bin/df" <<'STUB'
#!/usr/bin/env bash
echo "Filesystem 1-blocks Used Available Capacity Mounted on"
echo "/dev/fake 96000000000 0 $FAKE_FREE_BYTES 99% /"
STUB
# FAKE_GIT=ok: a clean checkout on its branch at the tip; otherwise no checkout.
# FAKE_HEAD: the commit it is at, instead of $head_rev.
# FAKE_NEW_UPGRADE: a script each merge puts in place of upgrade.sh, every time a
# different one.
cat > "$t/bin/git" <<STUB
#!/usr/bin/env bash
echo "git \$*" >> "\$FAKE_CALLS"
case "\$*" in
    "rev-parse HEAD") echo "\${FAKE_HEAD:-$head_rev}"; exit 0 ;;
    "show $previous_rev:.aidev/project.yaml") printf 'environment:\n  image: "%s"\n' "$previous_image"; exit 0 ;;
esac
[ "\${FAKE_GIT:-}" = ok ] || exit 1
case "\$*" in
    "symbolic-ref -q --short HEAD") echo aidev/integration ;;
    "rev-parse --short HEAD") echo 0123456 ;;
    "merge -q --ff-only origin/"*)
        [ -z "\${FAKE_NEW_UPGRADE:-}" ] && exit 0
        { cat "\$FAKE_NEW_UPGRADE"; echo "# pulled by \$\$"; } > "$site/upgrade.sh.new"
        chmod +x "$site/upgrade.sh.new"
        mv -f "$site/upgrade.sh.new" "$site/upgrade.sh" ;;
esac
exit 0
STUB
# A webhook post (a body on stdin) is recorded. The oauth check's request is sent to the
# sign-in page when its URL is FAKE_AUTHORIZE_URL, and otherwise refused as an unknown
# client's.
cat > "$t/bin/curl" <<'STUB'
#!/usr/bin/env bash
echo "curl $*" >> "$FAKE_CALLS"
if [[ " $* " != *" --data-binary "* ]]; then
    if [ "${*: -1}" = "${FAKE_AUTHORIZE_URL:-}" ]; then
        printf 'HTTP/2 302 \r\nlocation: https://test-upkeep.invalid/blog/login?oauth_return=true\r\n\r\n'
    else
        printf 'HTTP/2 400 \r\n\r\n'
    fi
    exit 0
fi
cat >> "$FAKE_POSTED"
echo >> "$FAKE_POSTED"
STUB
# Containers: c1 runs the blog-subdirectory image sha256:blogused. Images: the
# current follow image, the previous release's, a superseded tagged one, and an old
# -subdirectory one. FAKE_RM_REFUSE: a reference `image rm` refuses.
cat > "$t/bin/docker" <<STUB
#!/usr/bin/env bash
echo "docker \$*" >> "\$FAKE_CALLS"
id_of() {
    case "\$1" in
        "$current_image") echo sha256:cccc ;;
        "$previous_image") echo sha256:old1 ;;
        "$next_image") echo sha256:dddd ;;
        *) return 1 ;;
    esac
}
case "\$*" in
    "ps -aq") echo c1 ;;
    "inspect --format {{.Image}} c1") echo sha256:blogused ;;
    "image inspect --format {{.Id}} "*) id_of "\${*: -1}" || exit 1 ;;
    "image inspect "*) id_of "\${*: -1}" > /dev/null || exit 1 ;;
    "image ls "*" $repo/aidev-tests")
        echo "sha256:cccc $repo/aidev-tests:<none>"
        echo "sha256:dddd $repo/aidev-tests:<none>"
        echo "sha256:old1 $repo/aidev-tests:<none>"
        echo "sha256:old2 $repo/aidev-tests:2026-10-01" ;;
    "image ls "*" $repo/blog-subdirectory")
        echo "sha256:blogused $repo/blog-subdirectory:integration"
        echo "sha256:blogold $repo/blog-subdirectory:<none>" ;;
    "image ls "*) ;;
    "image rm "*)
        [ "\${*: -1}" != "\${FAKE_RM_REFUSE:-}" ] \\
            || { echo "Error response from daemon: conflict: unable to delete \${*: -1}" >&2; exit 1; } ;;
esac
exit 0
STUB
chmod +x "$t/bin/"*
export PATH=$t/bin:$PATH FAKE_CALLS=$t/calls FAKE_POSTED=$t/posted XDG_RUNTIME_DIR=$t/run
: > "$t/posted"

upgrade() { # upgrade FREE_BYTES: sets rc; stdout in $t/out, both streams in $t/upgrade.log
    : > "$t/calls"
    rc=0
    FAKE_FREE_BYTES=$1 "$site/upgrade.sh" --quiet > "$t/out" 2> "$t/err" < /dev/null || rc=$?
    cat "$t/out" "$t/err" > "$t/upgrade.log"
}
called() { grep -qxF "$1" "$t/calls"; }
not_called_like() { ! grep -qE "$1" "$t/calls"; }
posts() { grep -c . "$t/posted" || true; }
quiet_stdout() { [ ! -s "$t/out" ]; }
no_image_ls_or_rm() { not_called_like '^docker image (ls|rm)'; }
only_denser_listed() {
    [ "$(grep -c "^docker image ls .* $repo/[a-z-]*\$" "$t/calls")" = "$(grep -c '^docker image ls' "$t/calls")" ]
}
reset_notified() { rm -rf "${t:?}/run" && mkdir "$t/run" && : > "$t/posted"; }

# --- low disk, follow image unresolvable (a truncated project.yaml) ---
site_env
: > "$checkout/.aidev/project.yaml"
upgrade 1000000000
holds "unresolvable image: exit 6" test "$rc" = 6
holds "unresolvable image: no image listed or removed" no_image_ls_or_rm
holds "unresolvable image: says the prune was skipped" grep -q "cannot resolve the follow image; skipping the prune" "$t/upgrade.log"
profile "$current_image" > "$checkout/.aidev/project.yaml"

# --- low disk, a follow image outside denser's registry path, or a blank one ---
for foreign in docker.io/library/postgres:16 " " registry.gitlab.syncad.com/hive/denser/ \
        registry.gitlab.syncad.com/hive/denser-other/x:1; do
    site_env "DENSER_FOLLOW_IMAGE=$foreign"
    upgrade 1000000000
    holds "foreign image '$foreign': no image listed or removed" no_image_ls_or_rm
    holds "foreign image '$foreign': says why" grep -q "is not in registry.gitlab.syncad.com/hive/denser/; not removing any image" "$t/upgrade.log"
done
site_env
reset_notified

# --- low disk, no status/.follow-images yet; docker refuses one image ---
FAKE_RM_REFUSE=sha256:blogold upgrade 1000000000
holds "low disk: exit 6" test "$rc" = 6
holds "low disk: says DISK-LOW" grep -q "upgrade: DISK-LOW: 1000 MB free" "$t/upgrade.log"
holds "low disk: status DISK-LOW" test "$(json "$site/status/deployed.json" 'd["upgrade"]["status"]')" = DISK-LOW
holds "low disk: disk_low true" test "$(json "$site/status/deployed.json" 'd["disk_low"]')" = True
holds "low disk: free bytes reported" test "$(json "$site/status/deployed.json" 'd["disk_free_bytes"]')" = 1000000000
holds "low disk: no fetch, pull, build or compose" not_called_like '^git (fetch|merge|status)|^docker (pull|compose|run)'
holds "low disk: webhook posted" grep -q '"text": ":warning: denser integration site test-upkeep.invalid: 1000 MB free' "$t/posted"
holds "prune: superseded tagged follow image" called "docker image rm $repo/aidev-tests:2026-10-01"
holds "prune: superseded -subdirectory image by ID" called "docker image rm sha256:blogold"
holds "prune: current, previous release's and in-use images kept" not_called_like 'image rm .*(cccc|old1|blogused|blog-subdirectory:integration)'
holds "prune: only the follow and -subdirectory repositories listed" \
    test "$(grep -c "^docker image ls .* $repo/\(aidev-tests\|blog-subdirectory\|wallet-subdirectory\)\$" "$t/calls")/$(grep -c '^docker image ls' "$t/calls")" = 3/3
holds "prune: the refused image reported" grep -q "1 images were not removed" "$t/err"
holds "prune: the refused image recorded" grep -qx "$(date -u +%F) sha256:blogold" "$site/status/.prune-failed"
holds "prune: --quiet prints nothing on stdout" quiet_stdout

FAKE_RM_REFUSE=sha256:blogold upgrade 1000000000
holds "low disk again: exit 6" test "$rc" = 6
holds "low disk again: webhook not posted twice in a day" test "$(posts)" = 1
holds "low disk again: the refused image not tried again today" not_called_like '^docker image rm sha256:blogold$'
holds "low disk again: nothing on stdout" quiet_stdout
rm -f "$site/status/.prune-failed"

# --- low disk, the previous release's image can't be told ---
previous_release '{"revision":null}'
upgrade 1000000000
holds "previous unknown: follow repository not listed" not_called_like "^docker image ls .* $repo/aidev-tests\$"
holds "previous unknown: -subdirectory images still removed" called "docker image rm sha256:blogold"
holds "previous unknown: follow images kept" not_called_like 'image rm .*aidev-tests|image rm sha256:(cccc|dddd|old1)'
previous_release "{\"revision\":\"$previous_rev\"}"

# --- low disk with status/ taking no writes: still one post a day ---
reset_notified
# Directories where the status files go: every write fails, even for root.
mkdir "$site/status/deployed.json.tmp" "$site/status/.disk-low-notified" "$site/status/.prune-failed.tmp"
for _ in 1 2 3; do FAKE_RM_REFUSE=sha256:blogold upgrade 1000000000; done
holds "status unwritable: three runs post once" test "$(posts)" = 1
holds "status unwritable: still exit 6" test "$rc" = 6
rmdir "$site/status/deployed.json.tmp" "$site/status/.disk-low-notified" "$site/status/.prune-failed.tmp"

# --- enough disk ---
upgrade 10000000000
holds "enough disk: past the guard (REFUSED, exit 3)" test "$rc" = 3
holds "enough disk: disk_low false" test "$(json "$site/status/deployed.json" 'd["disk_low"]')" = False
holds "enough disk: no prune" not_called_like '^docker image rm'

# --- a run that brings every app to the tip: records its image, then prunes ---
rm -f "$site/status/.follow-images"
echo "$head_rev $current_image" > "$site/status/.followed"
FAKE_GIT=ok upgrade 10000000000
holds "completed run: exit 0" test "$rc" = 0
holds "completed run: no build (tip and image unchanged)" not_called_like '^docker compose .* run '
holds "completed run: image recorded" test "$(cat "$site/status/.follow-images")" = "$current_image"
holds "completed run: superseded images removed" called "docker image rm $repo/aidev-tests:2026-10-01"
holds "completed run: previous release's image kept" not_called_like 'image rm .*(cccc|old1)'
holds "completed run: only denser repositories listed" only_denser_listed
holds "completed run: nothing on stdout" quiet_stdout

profile "$next_image" > "$checkout/.aidev/project.yaml"
FAKE_GIT=ok upgrade 10000000000
holds "new image: built" called "docker compose --progress quiet run --rm --no-deps -T follower bash stack/integration/follow/follow.sh once"
holds "new image: both images recorded, newest last" \
    test "$(paste -sd ' ' "$site/status/.follow-images")" = "$current_image $next_image"
holds "new image: the image before it removed" called "docker image rm sha256:old1"
holds "new image: current and previous images kept" not_called_like 'image rm .*(cccc|dddd)'
holds "new image: nothing on stdout" quiet_stdout

holds "unchanged upgrade.sh: not re-executed" test "$(grep -c '^git merge ' "$t/calls")/$(grep -c "new upgrade.sh" "$t/upgrade.log")" = 1/0

# --- a sync that brings in a changed upgrade.sh, which records that it ran and
# whether another run could take the lock ---
awk '{ print } /^flock -n 8 \|\|/ {
    print "echo \"ran $(flock -n status/.upgrade.lock true && echo unlocked || echo locked)\" >> \"$FAKE_MARKER\"" }' \
    upgrade.sh > "$t/new-upgrade.sh"
: > "$t/marker"
FAKE_GIT=ok FAKE_NEW_UPGRADE=$t/new-upgrade.sh FAKE_MARKER=$t/marker upgrade 10000000000
holds "new upgrade.sh: exit 0" test "$rc" = 0
holds "new upgrade.sh: ran once, in the same run, the lock held" test "$(paste -sd ' ' "$t/marker")" = "ran locked"
holds "new upgrade.sh: one re-exec" test "$(grep -c "the checkout brought a new upgrade.sh; running it" "$t/upgrade.log")" = 1
holds "new upgrade.sh: synced again by the new script only" test "$(grep -c '^git merge ' "$t/calls")" = 2
holds "new upgrade.sh: composed and applied once" \
    test "$(grep -cE '^docker compose up |^caddy-apply.sh$|^varnish-apply.sh$' "$t/calls")" = 3
cp upgrade.sh "$site/"

# --- the oauth check: the client of .env's chat provider ---
authorize="https://test-upkeep.invalid/blog/api/oauth/authorize?response_type=code"
denser_url="$authorize&client_id=denser&redirect_uri=https%3A%2F%2Fopenhive.chat%2F_oauth%2Fdenser"
matrix_url="$authorize&client_id=matrix&redirect_uri=https%3A%2F%2Fmatrix.invalid%2F_synapse%2Fclient%2Foidc%2Fcallback"
denser_secret=DENSER_SERVER_OAUTH_OPENHIVE_CHAT_SECRET=stand-in-denser-secret
matrix_secret=DENSER_SERVER_OAUTH_MATRIX_SECRET=stand-in-matrix-secret
oauth_run() { # oauth_run [SERVED_URL]: a completed run; the blog serves only SERVED_URL
    FAKE_GIT=ok FAKE_AUTHORIZE_URL=${1:-} upgrade 10000000000
}
oauth() { json "$site/status/oauth.json" "$1"; }
oauth_requests() { sed -n 's/^curl .* \(https:[^ ]*\)$/\1/p' "$t/calls"; }
no_secret_shown() { ! grep -q stand-in- "$site/status/oauth.json" "$t/calls" "$t/upgrade.log"; }

rm -f "$site/status/oauth.json"
site_env "$denser_secret"
oauth_run "$denser_url"
holds "oauth, no CHAT_PROVIDER: asks for the client denser" test "$(oauth_requests)" = "$denser_url"
holds "oauth, no CHAT_PROVIDER: ok" test "$(oauth 'd["status"], d["client"], d["http_code"]')" = "('ok', 'denser', 302)"
oauth_run "$denser_url"
holds "oauth, passed: not repeated" test -z "$(oauth_requests)"
FAKE_HEAD=$previous_rev oauth_run "$denser_url"
holds "oauth, another revision: checked again" test "$(oauth_requests)" = "$denser_url"

site_env "$denser_secret" CHAT_PROVIDER=matrix MATRIX_HOMESERVER_URL=https://matrix.invalid/
oauth_run "$matrix_url"
holds "oauth, matrix without its secret: no request" test -z "$(oauth_requests)"
holds "oauth, matrix without its secret: skipped with the reason" \
    test "$(oauth 'd["status"], d["client"], d["reason"]')" = "('skipped', 'matrix', 'DENSER_SERVER_OAUTH_MATRIX_SECRET is not set in .env')"
holds "oauth, matrix without its secret: not a failure" test "$rc/$(grep -c 'oauth' "$t/upgrade.log")" = 0/0
skipped_at=$(oauth 'd["at"]')
oauth_run "$matrix_url"
holds "oauth, skipped: neither requested nor recorded again" test "$(oauth_requests)/$(oauth 'd["at"]')" = "/$skipped_at"

site_env "$denser_secret" CHAT_PROVIDER=matrix MATRIX_HOMESERVER_URL=https://matrix.invalid/ "$matrix_secret"
oauth_run "$denser_url"
holds "oauth, matrix refused: asks for the client matrix with its callback" test "$(oauth_requests)" = "$matrix_url"
holds "oauth, matrix refused: fail" test "$(oauth 'd["status"], d["client"], d["http_code"]')" = "('fail', 'matrix', 400)"
holds "oauth, matrix refused: logged, the upgrade succeeds" \
    test "$rc/$(grep -c 'oauth check failed: authorize answered 400 for the client matrix' "$t/err")" = 0/1
oauth_run "$matrix_url"
holds "oauth, failed: checked again at the same revision" test "$(oauth_requests)" = "$matrix_url"
holds "oauth, matrix served: ok" \
    test "$(oauth 'd["status"], d["provider"], d["redirect_uri"]')" = "('ok', 'matrix', 'https://matrix.invalid/_synapse/client/oidc/callback')"
holds "oauth: no secret in the status, a command line or the log" no_secret_shown
oauth_run "$matrix_url"
holds "oauth, matrix passed: not repeated" test -z "$(oauth_requests)"

site_env "$denser_secret" CHAT_PROVIDER=matrix MATRIX_HOMESERVER_URL=https://other.invalid "$matrix_secret"
oauth_run
holds "oauth, homeserver changed: checked again with its callback" test "$(oauth_requests)" = "${matrix_url/matrix.invalid/other.invalid}"
site_env "$denser_secret" CHAT_PROVIDER=matrix "$matrix_secret"
oauth_run
holds "oauth, matrix without a homeserver: skipped with the reason" \
    test "$(oauth_requests)/$(oauth 'd["status"], d["reason"]')" = "/('skipped', 'MATRIX_HOMESERVER_URL is not set in .env')"
site_env
oauth_run
holds "oauth, denser without its secret: skipped with the reason" \
    test "$(oauth_requests)/$(oauth 'd["status"], d["reason"]')" = "/('skipped', 'DENSER_SERVER_OAUTH_OPENHIVE_CHAT_SECRET is not set in .env')"

# --- serve.sh with an unwritable serving.json ---
releases=$t/releases
mkdir -p "$releases/blog/r1/apps/blog" "$releases/blog/r2/apps/blog" "$t/src/apps/blog/node_modules/.bin"
echo '{"revision":"aaaa"}' > "$releases/blog/r1/release.json"
echo '{"revision":"bbbb"}' > "$releases/blog/r2/release.json"
ln -s r1 "$releases/blog/current"
# A directory where the status file's .tmp goes: the write fails even for root.
mkdir "$releases/blog/serving.json.tmp"
printf '#!/usr/bin/env bash\nexec sleep 60\n' > "$t/src/apps/blog/node_modules/.bin/react-env"
chmod +x "$t/src/apps/blog/node_modules/.bin/react-env"
FOLLOW_RELEASES=$releases FOLLOW_SOURCE_DIR=$t/src bash follow/serve.sh blog > "$t/serve.log" 2>&1 &
serve_pid=$!
sleep 5
holds "serve: still running after a failed serving.json write" kill -0 "$serve_pid"
holds "serve: says it could not write serving.json" grep -q "could not write .*serving.json; serving r1 regardless" "$t/serve.log"
holds "serve: no serving.json" test ! -e "$releases/blog/serving.json"
rmdir "$releases/blog/serving.json.tmp"
ln -sfn r2 "$releases/blog/current"
sleep 5
holds "serve: moved onto the next release" grep -q "starting r2" "$t/serve.log"
holds "serve: serving.json written once it can be" test "$(json "$releases/blog/serving.json" 'd["release"]')" = r2
kill "$serve_pid"
wait "$serve_pid" 2>/dev/null || true
serve_pid=""

# --- serve.sh with the launcher and DENSER_WORKERS ---
# As the real react-env: runs the command as a child and ends at once on SIGTERM.
printf '#!/usr/bin/env bash\nshift\n"$@"\nexit $?\n' > "$t/src/apps/blog/node_modules/.bin/react-env"
cluster_releases=$t/cluster-releases
# The stand-in server: answers with its release and pid. Each process appends a line to
# $FAKE_STARTS as it starts: release, pid, parent pid, and how many processes of other
# releases' lines still run. On SIGTERM it ends after $FAKE_LINGER_MS, but in the
# release "stuck" the first worker never does.
cat > "$t/server.js" <<'STUB'
const fs = require('node:fs');
const path = require('node:path');
const release = path.basename(path.resolve(__dirname, '../..'));
const starts = process.env.FAKE_STARTS;
const running = (pid) => {
  try {
    return !/\) Z /.test(fs.readFileSync(`/proc/${pid}/stat`, 'utf8'));
  } catch {
    return false;
  }
};
const earlier = fs.readFileSync(starts, 'utf8').split('\n').filter(Boolean).map((line) => line.split(' '));
const left = new Set(earlier.filter(([name]) => name !== release).flatMap(([, pid, ppid]) => [pid, ppid]));
fs.appendFileSync(starts, `${release} ${process.pid} ${process.ppid} ${[...left].filter(running).length}\n`);
const stuck = release === 'stuck' && require('node:cluster').worker?.id === 1;
const server = require('node:http').createServer((_req, res) => {
  res.setHeader('connection', 'close');
  res.end(`${release} ${process.pid}`);
});
server.listen(Number(process.env.PORT), '127.0.0.1');
process.on('SIGTERM', () => {
  if (stuck) return;
  server.close();
  setTimeout(() => process.exit(143), Number(process.env.FAKE_LINGER_MS));
});
STUB
for release in plain first stuck last; do
    mkdir -p "$cluster_releases/blog/$release/apps/blog"
    echo '{"revision":"aaaa"}' > "$cluster_releases/blog/$release/release.json"
    cp "$t/server.js" "$cluster_releases/blog/$release/apps/blog/"
    [ "$release" = plain ] || cp ../../docker/cluster.mjs "$cluster_releases/blog/$release/"
done
starts=$t/starts
# A free port below the range the kernel hands out: the port is free between two servers,
# and a test running beside this check that listens on port 0 must not be given it.
port=$(python3 - <<'PY'
import random, socket
first = int(open("/proc/sys/net/ipv4/ip_local_port_range").read().split()[0])
for port in random.sample(range(10000, first), 100):
    with socket.socket() as s:
        try:
            s.bind(("127.0.0.1", port))
        except OSError:
            continue
    print(port)
    break
else:
    raise SystemExit("test-upkeep: no free port below the ephemeral range")
PY
)
serve_cluster() { # serve_cluster RELEASE [NAME=VALUE...]: serve.sh in the background, on RELEASE
    ln -sfn "$1" "$cluster_releases/blog/current"
    : > "$starts"
    env -u DENSER_WORKERS PORT="$port" FAKE_STARTS="$starts" FAKE_LINGER_MS=1500 "${@:2}" \
        FOLLOW_RELEASES="$cluster_releases" FOLLOW_SOURCE_DIR="$t/src" bash follow/serve.sh blog > "$t/serve.log" 2>&1 &
    serve_pid=$!
}
stop_serve() { kill "$serve_pid"; wait "$serve_pid" 2>/dev/null || true; serve_pid=""; }
# The pids that answer 12 requests, once they are COUNT processes of RELEASE; nothing
# after 20 s without.
answering() { # answering RELEASE COUNT
    python3 - "$port" "$1" "$2" <<'PY'
import sys, time, urllib.request
port, release, count = sys.argv[1], sys.argv[2], int(sys.argv[3])
url = f"http://127.0.0.1:{port}/blog/api/health"
deadline = time.time() + 20
while time.time() < deadline:
    try:
        answers = {urllib.request.urlopen(url, timeout=5).read().decode() for _ in range(12)}
    except OSError:
        answers = set()
    if len(answers) == count and all(a.startswith(release + " ") for a in answers):
        print(*(a.split()[1] for a in answers))
        break
    time.sleep(0.2)
PY
}
started() { awk -v r="$1" '$1 == r { print $2 }' "$starts" | paste -sd ' '; }
parents() { awk -v r="$1" '$1 == r { print $3 }' "$starts" | sort -u; }
none_left_before() { [ "$(awk -v r="$1" '$1 == r { print $4 }' "$starts" | sort -u)" = 0 ]; }
command_line() { tr '\0' ' ' < "/proc/$1/cmdline"; }
same_pids() { [ -n "$1" ] && [ "$(tr ' ' '\n' <<< "$1" | sort)" = "$(tr ' ' '\n' <<< "$2" | sort)" ]; }
all_ended() { # every process $starts names and its parent
    local pid
    [ -s "$starts" ] || return 1
    for pid in $(awk '{ print $2, $3 }' "$starts"); do
        ! grep -qsv ') Z ' "/proc/$pid/stat" || return 1
    done
}

serve_cluster plain DENSER_WORKERS=3
holds "no launcher: one process answers" same_pids "$(answering plain 1)" "$(started plain)"
holds "no launcher: says so" grep -q "plain has no cluster.mjs; running one process" "$t/serve.log"
ln -sfn first "$cluster_releases/blog/current"
holds "3 workers: three processes answer" same_pids "$(answering first 3)" "$(started first)"
holds "3 workers: one primary, the release's own launcher" \
    test "$(command_line "$(parents first)")" = "node $cluster_releases/blog/first/cluster.mjs server.js "
holds "swap: the plain server ended before the next release started" none_left_before first
ln -sfn stuck "$cluster_releases/blog/current"
holds "swap: three new workers answer" same_pids "$(answering stuck 3)" "$(started stuck)"
holds "swap: the old primary and workers, which outlive react-env, ended before the next release started" none_left_before stuck
holds "swap: nothing killed that ends by itself" test "$(grep -c 'killing it' "$t/serve.log")" = 0
ln -sfn last "$cluster_releases/blog/current"
holds "stuck worker: the next release answers" same_pids "$(answering last 3)" "$(started last)"
holds "stuck worker: killed before the next release started" none_left_before last
holds "stuck worker: says so" grep -q "still running 5 s after SIGTERM; killing it" "$t/serve.log"
stop_serve
holds "stop: the primary and all workers ended" all_ended

serve_cluster last
holds "DENSER_WORKERS unset: one process answers" same_pids "$(answering last 1)" "$(started last)"
holds "DENSER_WORKERS unset: react-env's own child, no primary" \
    grep -q "/react-env -- node " <<< "$(command_line "$(parents last)")"
stop_serve
holds "DENSER_WORKERS unset: ended on stop" all_ended

# --- follow.sh packages the launcher and keys on it ---
package_src=$t/package-src
package_releases=$t/package-releases
mkdir -p "$package_src"/{.aidev,docker,scripts,node_modules/.bin,apps/blog/public,apps/blog/node_modules/.bin} "$t/package-bin"
echo 'runtime_id=stand-in' > "$package_src/.aidev/pnpm-deps.sh"
touch "$package_src/package.json" "$package_src/pnpm-workspace.yaml" "$package_src/scripts/precompress-static.mjs"
cp ../../docker/cluster.mjs "$package_src/docker/"
cat > "$package_src/node_modules/.bin/turbo" <<'STUB'
#!/usr/bin/env bash
echo '{"tasks":[{"taskId":"@hive/blog#build","hash":"same"}]}'
STUB
printf '#!/usr/bin/env bash\nexec sleep 60\n' > "$package_src/apps/blog/node_modules/.bin/react-env"
# `pnpm build` in apps/blog, and the start probe's request.
printf '#!/usr/bin/env bash\nmkdir -p .next/static .next/standalone/apps/blog/.next\n' > "$t/package-bin/pnpm"
printf '#!/usr/bin/env bash\necho 200\n' > "$t/package-bin/curl"
chmod +x "$package_src/node_modules/.bin/turbo" "$package_src/apps/blog/node_modules/.bin/react-env" "$t/package-bin/"*
package_once() { # sets rc and release, the one it left current
    rc=0
    PATH=$t/package-bin:$PATH FOLLOW_APPS=blog:/blog FOLLOW_RELEASES=$package_releases FOLLOW_SOURCE_DIR=$package_src \
        bash follow/follow.sh once > "$t/follow.log" 2>&1 < /dev/null || rc=$?
    release=$(readlink "$package_releases/blog/current" || true)
}
package_once
first_release=$release
holds "launcher: packaged in the release" cmp -s "$package_src/docker/cluster.mjs" "$package_releases/blog/current/cluster.mjs"
package_once
holds "launcher unchanged: the same release" test "$rc $release" = "0 $first_release"
echo '// changed' >> "$package_src/docker/cluster.mjs"
package_once
holds "launcher changed: a new release" test "$rc" = 0 -a "$release" != "$first_release"
holds "launcher changed: the new release has it" cmp -s "$package_src/docker/cluster.mjs" "$package_releases/blog/current/cluster.mjs"
holds "launcher changed: the release before keeps its own" \
    cmp -s ../../docker/cluster.mjs "$package_releases/blog/$first_release/cluster.mjs"

# --- follow.sh with a pnpm install that fails, then one that succeeds ---
install_src=$t/install-src
install_releases=$t/install-releases
mkdir -p "$install_src/.aidev" "$install_releases/blog/r1"
echo "{\"revision\":\"$previous_rev\"}" > "$install_releases/blog/r1/release.json"
ln -s r1 "$install_releases/blog/current"
echo '{"release":"r1"}' > "$install_releases/blog/serving.json"
follow_once() { # follow_once INSTALL_EXIT: sets rc; both streams in $t/follow.log
    printf 'echo "ERR_PNPM_NO_OFFLINE_TARBALL stand-in"\nruntime_id=stand-in\nreturn %s\n' "$1" \
        > "$install_src/.aidev/pnpm-deps.sh"
    rc=0
    FOLLOW_APPS=blog:/blog FOLLOW_RELEASES=$install_releases FOLLOW_SOURCE_DIR=$install_src \
        bash follow/follow.sh once > "$t/follow.log" 2>&1 < /dev/null || rc=$?
}
install_status() { # install_status [CHECKOUT]: deployed.json for the stand-in releases
    python3 follow/deployed.py --releases "$install_releases" --apps blog:/blog \
        --source follow:aidev/integration --checkout "${1:-$head_rev}" > "$t/install-deployed.json"
}
follow_once 1
install_status
holds "install failed: exit 1" test "$rc" = 1
holds "install failed: says so with the log" grep -q "pnpm install failed; every app keeps its release; log install.log" "$t/follow.log"
holds "install failed: log kept" grep -q ERR_PNPM_NO_OFFLINE_TARBALL "$install_releases/install.log"
holds "install failed: recorded at the commit" test "$(json "$install_releases/install.json" 'd["revision"]')" = "$head_rev"
holds "install failed: status ROLLED-BACK" test "$(json "$t/install-deployed.json" 'd["upgrade"]["status"]')" = ROLLED-BACK
holds "install failed: detail names the install and its log" \
    test "$(json "$t/install-deployed.json" 'd["upgrade"]["detail"]')" = "pnpm install failed at $head_rev (install.log); every app keeps its release"
holds "install failed: the app at its earlier commit" test "$(json "$t/install-deployed.json" 'd["services"]["blog"]["revision"]')" = "$previous_rev"
install_status "$previous_rev"
holds "install failed, apps serve the checkout: status OK" test "$(json "$t/install-deployed.json" 'd["upgrade"]["status"]')" = OK
# The stand-in tree has no turbo, so the app's build fails after the install.
follow_once 0
install_status
holds "install succeeded: the failure cleared" test ! -e "$install_releases/install.json"
holds "install succeeded: past the install to the app" grep -q "follow: blog: turbo could not hash the build task" "$t/follow.log"
holds "install succeeded: status OK" test "$(json "$t/install-deployed.json" 'd["upgrade"]["status"]')" = OK

exit $failed
