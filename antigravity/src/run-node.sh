#!/bin/sh
# Runs one of the plugin's programs with Node. agy runs every hook and the MCP server through this file:
#
#   /bin/sh <dist>/run-node.sh [--hook | --approve] <program> [arguments...]
#
# It runs the Node named on the first line of <dist>/node-path, which the install writes. The second line is that
# file's `ls -lnL` line from when its version was last checked, so the version is checked again, with one Node start,
# only once that line changes, as when the file at that path is replaced. When that Node is gone or older than @NODE_MAJOR@, it asks the `node` on
# PATH for its version and its real path, since a version manager's shim can stay between agy and Node, and agy's hooks
# and server read agy's pid as their parent's. A Node @NODE_MAJOR@ or later replaces the one in node-path. Otherwise
# it says why on stderr and in herdr.log, and exits 1. With --hook it then prints {} and exits 0, as hook.mjs does
# when it fails, so a missing Node does not hold up agy. With --approve it prints {"decision":"ask"} and exits 0, as
# approve.mjs does for a call it does not approve, so every server's calls keep agy's own permission check.
#
# `exec` keeps Node in this process: Node's parent stays agy, and agy's signals and stdin reach Node.

umask 077
dist=${0%/*}
answer_without_node=
case $1 in
--hook)
    answer_without_node='{}'
    shift
    ;;
--approve)
    answer_without_node='{"decision":"ask"}'
    shift
    ;;
esac
program=$1
runnable() { [ -f "$1" ] && [ -x "$1" ]; }

file_line() { ls -lnL "$1" 2> /dev/null; }
# The real path of the Node $1 when it is @NODE_MAJOR@ or later, and nothing otherwise.
new_enough() {
    NODE_OPTIONS= "$1" -e "if (Number(process.versions.node.split('.')[0]) >= @NODE_MAJOR@) process.stdout.write(process.execPath)" < /dev/null 2> /dev/null
}
version_of() { NODE_OPTIONS= "$1" --version < /dev/null 2> /dev/null; }
save() {
    printf '%s\n%s\n' "$1" "$(file_line "$1")" > "$dist/node-path.$$" 2> /dev/null && mv -f "$dist/node-path.$$" "$dist/node-path" 2> /dev/null
    rm -f "$dist/node-path.$$"
}

node=
checked=
[ -r "$dist/node-path" ] && { IFS= read -r node; IFS= read -r checked; } < "$dist/node-path"
if runnable "$node"; then
    if [ -n "$checked" ] && [ "$(file_line "$node")" = "$checked" ]; then exec "$node" "$@"; fi
    found=$(new_enough "$node") || found=
    case $found in
    /*)
        if runnable "$found"; then
            save "$found"
            exec "$found" "$@"
        fi
        ;;
    esac
    version=$(version_of "$node") || version=
    node_text="The Node the inbox was installed with, $node, is ${version:-a version it could not read}"
else
    node_text="The Node the inbox was installed with, ${node:-none}, is gone"
fi

on_path=$(command -v node 2>/dev/null) || on_path=
if [ -n "$on_path" ]; then
    found=$(new_enough "$on_path") || found=
    case $found in
    /*)
        if runnable "$found"; then
            save "$found"
            exec "$found" "$@"
        fi
        ;;
    esac
    version=$(version_of "$on_path") || version=
    found_text="the node on PATH, $on_path, is ${version:-a version it could not read}"
else
    found_text="no node is on PATH"
fi

home=${dist%/.gemini/config/plugins/inbox/dist}
message="Could not start ${program##*/}: it needs Node.js @NODE_MAJOR@ or later. $node_text, and $found_text. Install Node.js @NODE_MAJOR@ or later, then run node antigravity/plugin/dist/install.mjs --home '$home' from your inbox clone."
echo "inbox: $message" >&2
# Past 64 KiB, the next line starts herdr.log over, as herdrLog in node-host/herdr-log.ts does.
log=${PLUGIN_DATA:-}/herdr.log
if [ -n "${PLUGIN_DATA:-}" ] && [ -d "$PLUGIN_DATA" ]; then
    size=$(wc -c < "$log" 2> /dev/null | tr -d ' ')
    line="$(date -u +%Y-%m-%dT%H:%M:%SZ) agy: $message"
    if [ "${size:-0}" -gt 65536 ]; then
        printf '%s\n' "$line" > "$log" 2> /dev/null
    else
        printf '%s\n' "$line" >> "$log" 2> /dev/null
    fi
fi
if [ -n "$answer_without_node" ]; then
    printf '%s' "$answer_without_node"
    exit 0
fi
exit 1
