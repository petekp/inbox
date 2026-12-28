#!/bin/sh
# Checks the mod: formatting with Prettier, that no file is over its token
# limit, with scripts/check-sizes.mjs, its plugin structure with
# `claude plugin validate`, the imports and docs that keep the looks in
# step, and the plugin directory's rules for the hooks module, with
# scripts/check-structure.mjs, that every export has an importer, with
# scripts/check-exports.mjs, that the plugin manifests give one version,
# with scripts/check-versions.mjs, that the comparison page matches its parts, with
# scripts/build-compare-page.mjs, that types/index.d.ts matches its parts, with
# scripts/build-types.mjs, that the inbox tools' input types match their
# schemas, with scripts/build-tool-inputs.mjs, that each host's copy of the skill for faults in Inbox matches its
# template, with scripts/build-report-skill.mjs, that no Codex server test waits on ticks, with
# scripts/check-tick-waits.mjs, that the Herdr look resets no lock only in a finally block, with
# scripts/check-finally-locks.mjs, that every hover and press fill in the Codex tab, the Herdr look and the desktop
# pane is a rounded box, with scripts/check-fill-shape.mjs, the shared core and node-host types with
# tsconfig.core.json, its types with tsc, and its tests with
# `claude plugin test`. Then that no Status replay pattern's short last word also matches longer words, with
# scripts/check-replay-patterns.ts. Then the Codex plugin in codex/, the omp extension in
# omp/, the Herdr look in herdr/, the Antigravity host in antigravity/ (each
# built into the working tree), the Exact client tests in exact/tests, that no action in the Exact app directly
# reads a state it has just assigned, with exact/tools/stale-read-check.ts, a reply sent in the built Exact web app, with
# exact/tools/send-check.ts, and, when the Herdr app is installed, a load of
# the built Herdr mod in the app's own runtime with `herdr-app check`. Then a short fixed-seed fuzz run of the Herdr
# look, the omp panel and the shared row stepper, with scripts/fuzz.sh, and the fuzz harness types with tsc. Last, on a
# branch other than next or
# main, that the branch keeps the fields other programs read, with
# scripts/check-listed-fields.mjs, and that its commits change no built bundle, with
# scripts/bundles.sh. Exits 1 if a required check fails or cannot run, and with the guard's status when the computer
# refuses a full run.
#
# Needs node, bun, the claude CLI and the Herdr app, whose type files the
# Herdr look's types check against. Prettier, TypeScript and esbuild come from
# the root package.json, at the versions the pull request checks run. Packages
# missing from a folder are installed from its lockfile.
#
# Usage: ./scripts/check.sh

set -eu

# A computer can hold a script that says when a full run may not start, such as while someone works on it.
guard=${HOME:-}/.agents/scripts/before-full-tests
if [ -x "$guard" ]; then "$guard" || exit; fi

# Bun's installer puts it here, which a background job's or an SSH command's PATH can lack.
PATH="$PATH:${HOME:-}/.bun/bin"

DIR=$(CDPATH='' cd "$(dirname "$0")/.." && pwd -P)
TOOLS="$DIR/node_modules/.bin"
if [ ! -x "$TOOLS/prettier" ] || [ ! -x "$TOOLS/tsc" ] || [ ! -x "$TOOLS/esbuild" ]; then
    echo "  - installing the root packages"
    if ! npm --prefix "$DIR" ci --ignore-scripts --no-audit --no-fund; then
        echo "  x not checked. The root packages could not be installed."
        exit 1
    fi
fi
status=0
log=$(mktemp)
herdr_scratch=
installing=
# The builds below write the bundles into the working tree. When they matched HEAD before, put them back on exit, so a
# commit after check.sh cannot pick them up. Bundles you built yourself stay.
restore_bundles=no
# shellcheck disable=SC2046
if git -C "$DIR" diff --quiet HEAD -- $("$DIR/scripts/bundles.sh" dirs); then
    restore_bundles=yes
fi
trap 'rm -f "$log"; [ -z "$herdr_scratch" ] || rm -rf "$herdr_scratch"
[ -z "$installing" ] || rm -rf "$installing"
[ "$restore_bundles" = no ] || "$DIR/scripts/bundles.sh" restore' EXIT

# Runs one check and prints the check's output only when it fails. A log that
# lists every test, as the root tests step's does, prints each failed test's
# name with the error under it and the totals, not the lines of the tests that
# passed. Other logs print whole. bun test prints no passed tests and puts a
# failure's error before its name, so its log is short and prints whole.
check() {
    label=$1
    shift
    if "$@" >"$log" 2>&1; then
        echo "  ok $label"
    else
        echo "  x $label"
        if grep -q '^(pass)' "$log" && grep -q '^(fail)' "$log"; then
            grep -A1 -E '^\(fail\)| pass$| fail$|^Ran ' "$log" | grep -v '^--$' | sed 's/^/      /'
        else
            sed 's/^/      /' "$log"
        fi
        status=1
    fi
}

# When folder $1 has no packages, installs them with the command that follows. An install that fails or is stopped
# leaves none, so the next run tries again.
install_missing() {
    [ ! -d "$DIR/$1/node_modules" ] || return 0
    installing="$DIR/$1/node_modules"
    label="$1 packages"
    shift
    before=$status
    status=0
    check "$label" "$@"
    if [ "$status" = 0 ]; then status=$before; else rm -rf "$installing"; fi
    installing=
}

# First, since the core types step reads the Node types in codex/node_modules.
install_missing codex npm --prefix "$DIR/codex" ci --ignore-scripts --no-audit --no-fund
if command -v bun >/dev/null 2>&1; then
    for folder in omp herdr antigravity; do
        install_missing "$folder" bun install --cwd "$DIR/$folder" --frozen-lockfile --ignore-scripts
    done
fi

# Prettier reads .prettierignore and .gitignore from the folder it runs in.
cd "$DIR"
before=$status
check "prettier" "$TOOLS/prettier" --check .
[ "$status" = "$before" ] || echo "      Fix: node_modules/.bin/prettier --write ."

check "file sizes" node "$DIR/scripts/check-sizes.mjs"

check "plugin validate" claude plugin validate "$DIR"
check "structure" node "$DIR/scripts/check-structure.mjs"
check "exports" node "$DIR/scripts/check-exports.mjs"
check "versions" node "$DIR/scripts/check-versions.mjs"
check "compare page" node "$DIR/scripts/build-compare-page.mjs" --check
check "types parts" node "$DIR/scripts/build-types.mjs" --check
# The inbox tools' inputs come from their schemas, not from the MCP tools of
# the session that last wrote the engine types, which tsconfig.json leaves out.
check "tool inputs" node "$DIR/scripts/build-tool-inputs.mjs" --check
check "report skill" node "$DIR/scripts/build-report-skill.mjs" --check
check "tick waits" node "$DIR/scripts/check-tick-waits.mjs"
check "finally locks" node "$DIR/scripts/check-finally-locks.mjs"
check "fill shape" node "$DIR/scripts/check-fill-shape.mjs"
check "core types" "$TOOLS/tsc" --noEmit -p "$DIR/tsconfig.core.json"
# Claude Code writes these types into this folder when a session loads the mod
# from it, through --plugin-dir or CLAUDE_CODE_PLUGIN_DIRS, with or without -p.
# A session that only starts here writes none. The types name no paths, so a
# worktree that has none uses the main checkout's.
types="$DIR/.claude-plugin/types"
main=$(git -C "$DIR" worktree list --porcelain 2>/dev/null | sed -n '1s/^worktree //p')
if [ ! -e "$types" ] && [ -n "$main" ] && [ -f "$main/.claude-plugin/types/tsconfig.json" ]; then
    cp -R "$main/.claude-plugin/types" "$types"
    echo "  - types: copied from $main"
fi
if [ -f "$types/tsconfig.json" ]; then
    check "types" "$TOOLS/tsc" --noEmit -p "$DIR"
else
    echo "  x types: not checked. Start one interactive session to write them: claude --plugin-dir $DIR"
    status=1
fi
check "tests" claude plugin test "$DIR"

# The eval case files, with no model calls: every saved ledger loads, and every Compare case gives its press and
# checks that no close of the agent's takes effect. The check is TypeScript, so esbuild bundles it first.
cases=$(mktemp -d)
check "eval cases" sh -c '"$1/node_modules/.bin/esbuild" "$1/evals/check-cases.ts" --bundle --platform=node \
    --format=esm --outfile="$2/check-cases.mjs" --log-level=warning && node "$2/check-cases.mjs" "$1"' _ "$DIR" "$cases"
check "eval integrity" sh -c '"$1/node_modules/.bin/esbuild" "$1/evals/check-integrity.ts" --bundle --platform=node \
    --format=esm --outfile="$2/check-integrity.mjs" --log-level=warning && node "$2/check-integrity.mjs" "$1"' _ "$DIR" "$cases"
check "eval mutations" sh -c '"$1/node_modules/.bin/esbuild" "$1/evals/check-mutations.ts" --bundle --platform=node \
    --format=esm --outfile="$2/check-mutations.mjs" --log-level=warning && node "$2/check-mutations.mjs"' _ "$DIR" "$cases"
check "eval compare power" sh -c '"$1/node_modules/.bin/esbuild" "$1/evals/check-compare-power.ts" --bundle --platform=node \
    --format=esm --outfile="$2/check-compare-power.mjs" --log-level=warning && node "$2/check-compare-power.mjs"' _ "$DIR" "$cases"
check "eval release gate" sh -c '"$1/node_modules/.bin/esbuild" "$1/evals/check-release-gate.ts" --bundle --platform=node \
    --format=esm --outfile="$2/check-release-gate.mjs" --log-level=warning && node "$2/check-release-gate.mjs" "$1"' _ "$DIR" "$cases"
rm -rf "$cases"

# The patterns the Status replays' facts match a page with, with no model calls.
if command -v bun >/dev/null 2>&1; then
    check "replay patterns" bun "$DIR/scripts/check-replay-patterns.ts"
else
    echo "  x replay patterns: not checked. Install Bun: https://bun.sh"
    status=1
fi

# The Codex plugin in codex/: its bundles build, its types, and its tests. The
# build writes into the working tree, and the tests run the built bundles. Its tools come from its own package.json.
if [ -d "$DIR/codex/node_modules" ]; then
    check "codex build" npm --prefix "$DIR/codex" run --silent build
    check "codex types" npm --prefix "$DIR/codex" run --silent types
    check "codex tests" npm --prefix "$DIR/codex" test --silent
fi

# The omp extension in omp/: its bundle builds, its types and its tests. omp runs on Bun, and its
# types come from omp's own packages in omp/node_modules.
if ! command -v bun >/dev/null 2>&1; then
    echo "  x omp: not checked. Install Bun: https://bun.sh"
    status=1
elif [ -d "$DIR/omp/node_modules" ]; then
    check "omp build" npm --prefix "$DIR/omp" run --silent build
    check "omp types" npm --prefix "$DIR/omp" run --silent types
    check "omp tests" bun test --cwd "$DIR/omp" tests
fi

# The Herdr look in herdr/: its mod builds, its types and its tests, which load the built mod. Its types check against
# the type files of the Herdr app installed here, which herdr/herdr-types.ts copies in.
if ! command -v bun >/dev/null 2>&1; then
    echo "  x herdr: not checked. Install Bun: https://bun.sh"
    status=1
elif [ -d "$DIR/herdr/node_modules" ]; then
    check "herdr build" npm --prefix "$DIR/herdr" run --silent build
    check "herdr types" npm --prefix "$DIR/herdr" run --silent types
    check "herdr tests" bun test --cwd "$DIR/herdr" tests
    if [ -f "$DIR/herdr/.herdr-types/herdr.d.ts" ] && [ -d "$DIR/omp/node_modules" ]; then
        check "fuzz types" "$TOOLS/tsc" --noEmit -p "$DIR/fuzz/tsconfig.json"
    fi
fi

# The Antigravity host in antigravity/: its plugin builds, its types and its tests. The build copies the Herdr mod built
# above.
if ! command -v bun >/dev/null 2>&1; then
    echo "  x antigravity: not checked. Install Bun: https://bun.sh"
    status=1
elif [ -d "$DIR/antigravity/node_modules" ]; then
    check "antigravity build" npm --prefix "$DIR/antigravity" run --silent build
    check "antigravity types" npm --prefix "$DIR/antigravity" run --silent types
    check "antigravity tests" bun test --cwd "$DIR/antigravity" tests
fi

# The Exact Web and iOS clients in exact/: types and unit tests for bridge projection, recovery, motion and local actions.
if ! command -v bun >/dev/null 2>&1; then
    echo "  x exact: not checked. Install Bun: https://bun.sh"
    status=1
elif [ -d "$DIR/exact/tests" ]; then
    # app.contract.d.ts, which Git ignores, holds the types of this checkout's .contract files. Some of those files
    # (motion.contract, app.forma) are also generated, by prepare-client.ts. The types are rebuilt when the file is
    # missing or a .contract file is newer. The build needs the Exact framework and the packages exact/ installs from it.
    contract="$DIR/exact/app.contract.d.ts"
    exact_setup="bun run --cwd $DIR/exact setup, or in a worktree cp -c -R <main checkout>/.derived-data/exact-framework $DIR/.derived-data/, then bun install --cwd $DIR/exact --frozen-lockfile"
    build_exact_types() {
        bun "$DIR/exact/tools/prepare-client.ts" &&
            (cd "$DIR/exact" && bun exact.mjs contract types app.contract -o app.contract.d.ts)
    }
    contract_is_stale() {
        [ ! -f "$contract" ] || [ -n "$(find "$DIR/exact" -maxdepth 1 -name '*.contract' -newer "$contract" | head -n 1)" ]
    }
    if [ ! -d "$DIR/omp/node_modules/@types/bun" ]; then
        :
    elif ! contract_is_stale; then
        check "exact types" "$TOOLS/tsc" --noEmit -p "$DIR/exact/tsconfig.json"
    elif [ ! -d "$DIR/exact/node_modules/@exact" ] && ! bun install --cwd "$DIR/exact" --frozen-lockfile >/dev/null 2>&1; then
        echo "  - exact types: skipped, the Exact framework is not installed here. Set it up once: $exact_setup"
    else
        check "exact contract types" build_exact_types
        check "exact types" "$TOOLS/tsc" --noEmit -p "$DIR/exact/tsconfig.json"
    fi
    check "exact tests" bun test --cwd "$DIR/exact" tests

    # In an action, Exact gives a state's old value after the action assigns it. The compiler warns, and this fails on it.
    if [ ! -d "$DIR/.derived-data/exact-framework" ]; then
        echo "  - exact stale reads: skipped, the Exact framework is not installed here. Set it up once: $exact_setup"
    elif missing=$(bun "$DIR/exact/tools/stale-read-check.ts" --missing 2>/dev/null) && [ -n "$missing" ]; then
        echo "  - exact stale reads: skipped, $missing"
    else
        check "exact stale reads" bun "$DIR/exact/tools/stale-read-check.ts"
    fi

    # Builds the web app, opens it on made-up sessions in a browser with no window, types a reply and presses Send.
    if [ ! -d "$DIR/.derived-data/exact-framework" ]; then
        echo "  - exact web send: skipped, the Exact framework is not installed here. Set it up once: $exact_setup"
    elif missing=$(bun "$DIR/exact/tools/send-check.ts" --missing 2>/dev/null) && [ -n "$missing" ]; then
        echo "  - exact web send: skipped, $missing"
    else
        check "exact web send" bun "$DIR/exact/tools/send-check.ts"
    fi
fi

# The Herdr app's own check loads the built mod once in the app's runtime, which lacks globals Bun has, such as Intl.
# It runs on a copy of the mod folder, since it writes type files beside the mod. env -i leaves out HC_TERMINAL_ID and
# every HERDR_ variable of the shell, and HOME and HERDR_APP_HOME both name the scratch folder, so no variable the
# check reads names the real app home.
# The check exits 0 when the mod starts timers or tasks it cannot end, and only warns that a reload stranded them. The
# warning has to fail the step.
herdr_app_check() {
    app_log=$(mktemp)
    if ! env -i PATH="$PATH" HOME="$herdr_scratch/home" HERDR_APP_HOME="$herdr_scratch/home" \
        herdr-app check "$herdr_scratch/inbox" >"$app_log" 2>&1; then
        cat "$app_log"
        rm -f "$app_log"
        return 1
    fi
    cat "$app_log"
    if grep -q 'stranded script tasks' "$app_log"; then
        echo "The mod starts background work while the app checks it, and the check ends before that work can finish."
        echo "Start no timers or tasks when herdr.checking() is true, as herdr/src/background.ts does."
        rm -f "$app_log"
        return 1
    fi
    rm -f "$app_log"
}

if command -v herdr-app >/dev/null 2>&1; then
    herdr_scratch=$(mktemp -d)
    mkdir "$herdr_scratch/home" "$herdr_scratch/inbox"
    cp "$DIR/herdr/mods/inbox/main.js" "$DIR/herdr/mods/inbox/mod.json" "$herdr_scratch/inbox/"
    check "herdr app check" herdr_app_check
    rm -rf "$herdr_scratch"
    herdr_scratch=
else
    echo "  - herdr app check: skipped, herdr-app is not installed"
fi

# A short fixed-seed fuzz run of the Herdr look, the omp panel and the shared row stepper. It exits 0 when every failure
# is one an open issue describes (KNOWN in fuzz/known.ts), no seed fails differently from its issue, and no seed whose issue is open passes. It runs only where the
# omp and herdr checks above could run, which already say what is missing. Its reports go to fuzz/out/, which Git ignores.
if command -v bun >/dev/null 2>&1 && [ -d "$DIR/omp/node_modules" ] && [ -d "$DIR/herdr/node_modules" ]; then
    check "fuzz" "$DIR/scripts/fuzz.sh" --seed 1 --runs 12 --shrinks 0
fi

# A pull request keeps the fields docs/for-other-tools.md lists. It carries source only, and a bot commits the rebuilt
# bundles to next after it merges.
branch=$(git -C "$DIR" symbolic-ref -q --short HEAD || true)
case $branch in
'' | next | main) echo "  - listed fields, source only: skipped, HEAD is ${branch:-detached}" ;;
*)
    if git -C "$DIR" rev-parse -q --verify origin/next >/dev/null; then
        check "listed fields" node "$DIR/scripts/check-listed-fields.mjs" origin/next
        check "source only" "$DIR/scripts/bundles.sh" source-only origin/next
    else
        echo "  x listed fields, source only: not checked. Fetch next first: git fetch origin next"
        status=1
    fi
    ;;
esac

exit "$status"
