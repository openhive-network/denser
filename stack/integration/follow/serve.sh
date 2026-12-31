#!/usr/bin/env bash
# Follow mode's server: serve /releases/<app>/current, the release follow.sh last
# swapped in, and move onto the next one when follow.sh repoints `current`.
#
#   serve.sh APP
#
# The server starts the way the production image starts it (react-env writing
# public/__ENV.js from this container's REACT_APP_* environment, then the standalone
# server.js through the release's cluster.mjs, which runs DENSER_WORKERS processes),
# from the release directory rather than from the checkout, so a build in the
# checkout never touches what is being served. A release packaged without cluster.mjs
# runs as one process. A server that exits ends this script, and the container's
# restart policy starts the current release again.
# /releases/<app>/serving.json names the release being served; a status file that
# cannot be written (a full disk) is reported and the server keeps running.
set -euo pipefail

app=${1:?usage: serve.sh APP}
dir=${FOLLOW_RELEASES:-/releases}/$app
react_env=${FOLLOW_SOURCE_DIR:-/src}/apps/$app/node_modules/.bin/react-env
# How long a stopped server may finish its open requests before it is killed. The loop
# below notices a signal up to 3 s late, and docker kills the container after 10 s.
stop_timeout=5

until [ -e "$dir/current/release.json" ]; do
    [ -n "${waiting:-}" ] || { echo "serve: $app: waiting for the first release (follow.sh builds it)"; waiting=1; }
    sleep 5
done

pid=""

# Whether a process of the server's group still runs; one that ended but was not yet
# reaped (a zombie) holds no port and does not count, as it would for `kill -0`.
group_running() {
    local file stat state pgrp
    for file in /proc/[0-9]*/stat; do
        { read -r stat < "$file"; } 2>/dev/null || continue
        # "pid (command) state ppid pgrp ...", where the command may hold spaces and ")"
        read -r state _ pgrp _ <<< "${stat##*) }"
        [ "$pgrp" != "$pid" ] || [ "$state" = Z ] || return 0
    done
    return 1
}

# Ends the whole group, not just react-env, which goes at once: the primary holds the
# port until its last worker has ended, and the next release needs that port.
stop() {
    [ -n "$pid" ] || return 0
    local deadline=$((SECONDS + stop_timeout)) killed=""
    kill -- -"$pid" 2>/dev/null || kill "$pid" 2>/dev/null || true
    while group_running; do
        if [ $SECONDS -ge $deadline ]; then
            [ -n "$killed" ] || echo "serve: $app: still running $stop_timeout s after SIGTERM; killing it" >&2
            killed=1
            kill -KILL -- -"$pid" 2>/dev/null || true
        fi
        sleep 0.2
    done
    wait "$pid" 2>/dev/null || true
    pid=""
}
trap 'stop; exit 0' TERM INT

write_serving() {
    if ! { printf '{"release":"%s","since":"%s"}\n' "$1" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$dir/serving.json.tmp" \
            && mv -f "$dir/serving.json.tmp" "$dir/serving.json"; } 2> /dev/null; then
        echo "serve: $app: could not write $dir/serving.json; serving $1 regardless" >&2
        rm -f "$dir/serving.json.tmp" 2> /dev/null || true
    fi
}

while true; do
    release=$(readlink "$dir/current")
    echo "serve: $app: starting $release"
    # The sidebar's version, read at runtime as in the production image's runner stage.
    revision=$(sed -n 's/.*"revision":"\([0-9a-f]*\)".*/\1/p' "$dir/$release/release.json")
    server=("$dir/$release/cluster.mjs" server.js)
    if [ ! -f "${server[0]}" ]; then
        echo "serve: $app: $release has no cluster.mjs; running one process, whatever DENSER_WORKERS says"
        server=(server.js)
    fi
    (cd "$dir/$release/apps/$app" && REACT_APP_GIT_COMMIT_SHA="$revision" exec setsid "$react_env" -- node "${server[@]}") &
    pid=$!
    write_serving "$release"
    while sleep 3; do
        if ! kill -0 "$pid" 2>/dev/null; then
            wait "$pid" && rc=0 || rc=$?
            echo "serve: $app: $release exited $rc" >&2
            exit 1
        fi
        [ "$(readlink "$dir/current")" = "$release" ] || break
    done
    echo "serve: $app: $release replaced by $(readlink "$dir/current")"
    stop
done
