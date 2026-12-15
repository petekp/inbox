#!/bin/sh
# Runs one of the plugin's programs with Node. agy runs every hook and the MCP server through this file:
#
#   /bin/sh <dist>/run-node.sh [--hook] <program> [arguments...]
#
# It runs the Node named in <dist>/node-path, which the install writes. When a Node version manager removed that Node,
# it asks the `node` on PATH for its version and its real path, since a version manager's shim can stay between agy
# and Node, and agy's hooks and server read agy's pid as their parent's. A Node @NODE_MAJOR@ or later replaces the one
# in node-path. Otherwise it says why on stderr and in herdr.log, and exits 1. With --hook it then prints {} and
# exits 0, as hook.mjs does when it fails, so a missing Node does not hold up agy.
#
# `exec` keeps Node in this process: Node's parent stays agy, and agy's signals and stdin reach Node.

umask 077
dist=${0%/*}
is_hook=false
if [ "$1" = --hook ]; then
    is_hook=true
    shift
fi
program=$1
runnable() { [ -f "$1" ] && [ -x "$1" ]; }

node=
[ -r "$dist/node-path" ] && IFS= read -r node < "$dist/node-path"
if runnable "$node"; then exec "$node" "$@"; fi

on_path=$(command -v node 2>/dev/null) || on_path=
if [ -n "$on_path" ]; then
    found=$(NODE_OPTIONS= "$on_path" -e "if (Number(process.versions.node.split('.')[0]) >= @NODE_MAJOR@) process.stdout.write(process.execPath)" < /dev/null 2> /dev/null) || found=
    case $found in
    /*)
        if runnable "$found"; then
            printf '%s\n' "$found" > "$dist/node-path.$$" 2> /dev/null && mv -f "$dist/node-path.$$" "$dist/node-path" 2> /dev/null
            rm -f "$dist/node-path.$$"
            exec "$found" "$@"
        fi
        ;;
    esac
    version=$(NODE_OPTIONS= "$on_path" --version < /dev/null 2> /dev/null) || version=
    found_text="the node on PATH, $on_path, is ${version:-a version it could not read}"
else
    found_text="no node is on PATH"
fi

home=${dist%/.gemini/config/plugins/inbox/dist}
message="Could not start ${program##*/}: it needs Node.js @NODE_MAJOR@ or later. The Node the inbox was installed with, ${node:-none}, is gone, and $found_text. Install Node.js @NODE_MAJOR@ or later, then run node antigravity/plugin/dist/install.mjs --home '$home' from your inbox clone."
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
if [ "$is_hook" = true ]; then
    printf '{}'
    exit 0
fi
exit 1
