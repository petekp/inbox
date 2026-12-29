#!/bin/sh
# Runs model eval cases. Exits 0 when every case passed, 1 when a case passed in fewer runs than its bar, 2 when a case
# had too few runs that could be graded, and 3 when the run stopped because a session could reach more than the stand-in
# inbox. Each run calls a model, so check.sh leaves this out.
#
# The default suite is the inbox model: the cases in evals/cases/ on Sonnet, the Codex model, agy's inbox model, or a
# set of them. Run it after a change to systemText or buildPrompt, and when a model alias moves.
#
# The agent suite is the agent that uses the inbox: the cases in evals/agent-cases/ on Claude Code with Opus,
# Codex, omp, agy, or a set of them. Each run gives the agent the shipped guidance and a stand-in for the inbox, and
# checks its inbox tool calls and its reply. Claude Code and Codex get an MCP server named probe. omp gets an
# extension, evals/omp-probe.ts, that registers the inbox tools as native omp tools. agy gets a plugin named probe in
# a fresh agy home: the same MCP server and a hook, evals/agy-probe-hook.ts, that gives the guidance and the inbox
# notes as the inbox's agy hooks do. Run it after a change to guidanceText, a tool description or a tool
# answer.
#
# The status suite is the Status call: the replays in evals/replays/ on Sonnet, the Codex model, agy's inbox model, or
# a set of them, 3 runs each by default. Fixed rules check the page after every step, and a replay fails a check that fails at
# a step in more than one run of three. The report also says which targeted steps reproduced their failure.
# --judge also runs the judge on Opus at each replay's checkpoints, after the rules are reported. It advises, and
# never changes the exit code. --judge-saved <results.json> judges a finished run's saved pages again without running
# its sessions, and --unjudged takes only the pages where a check has no verdict or a line was refused. Given the results
# file of an earlier --judge-saved, it goes on from that file's judgments. --judge-pages <folder> runs only the judge, on each
# page in that folder's set-1/ and set-2/. --judge-set 1 judges only set 1, as each revision of the judge's
# instructions does, and --case with --runs repeats some pages. The judge's pages are in evals/judge-pages/.
# --judge-saved exits 2 when a page it judged still has such a check or line. --judge-pages exits 2 only when a bad page has
# no verdict on the check it breaks, or a good page has none at all, and lists every other refused line. Both exit 3 when
# the run stopped, and 0 otherwise.
# Run the suite at each release, and after a
# change to STATUS_SYSTEM, statusPrompt or the code that applies a Status answer.
#
# The away suite is the call that says what changed while the person was away: the cases in evals/away-cases.ts on
# Sonnet, the Codex model, agy's inbox model, or a set of them, 5 runs each by default. It stops new calls at $0.75 of
# reported cost, or at --max-cost, and refuses settings that could spend over $1. Run it after a change to AWAY_SYSTEM,
# awayPrompt or the code that checks the sentences.
#
# Needs the claude CLI, or CLAUDE_CLI_PATH, for Sonnet and Opus, the codex CLI, or CODEX_CLI_PATH, for Codex, the
# omp CLI and a Claude sign-in in omp (run omp, then /login) for omp, and agy, or AGY_CLI_PATH, signed in for agy. Each agy run copies
# the sign-in file from ~/.gemini/antigravity-cli into its own home and loads nothing else from ~/.gemini. In the
# model and status suites, agy's inbox model runs through the agy host's own acpAsk, as docs/agent-suite.md says.
#
# Usage: ./scripts/eval.sh [--suite model|agent|status] [--agent claude|codex|omp|agy|both|all] [--preflight]
#                          [--dry-run] [--max-calls N] [--max-cost DOLLARS] [--parallel N]
#                          [--claude-model opus|haiku|...] [--omp-model provider/model] [--agy-model model]
#                          [--runs N] [--case name,name] [--out results.json]
#                          [--with first-results.json]
#        ./scripts/eval.sh --suite status [--agent claude|codex|agy|both|all] [--runs N] [--replay name,name]
#                          [--dry-run] [--max-calls N] [--max-cost DOLLARS] [--parallel N]
#                          [--judge] [--out results.json]
#        ./scripts/eval.sh --suite status --judge-saved results.json [--unjudged] [--agent ...] [--replay ...]
#        ./scripts/eval.sh --suite status --judge-pages folder [--judge-set 1|2] [--case page,page] [--runs N]
#        ./scripts/eval.sh --suite away [--agent claude|codex|agy|both|all] [--runs N] [--case name,name]
#                          [--dry-run] [--max-calls N] [--max-cost DOLLARS] [--parallel N] [--out results.json]
#                          [--with first-results.json]
#        ./scripts/eval.sh --compare <ref> [--suite model|agent|status|all] [--agent ...] [--runs N]
#                          [--confirm-runs N] [--cap K] [--case ...] [--replay ...] [--no-confirm]
#                          [--strict-review] [--dry-run] [--max-calls N] [--out results.json]
#        ./scripts/eval.sh --compare --aa [--suite ...] [--agent ...] [--runs N] [--dry-run]
#        ./scripts/eval.sh --release [--calibrate] [--suite model|agent|status|all] [--agent ...]
#                          [--endpoint id,...] [--runs N] [--dry-run] [--max-calls N] [--out results.json]
#        ./scripts/eval.sh --regrade <model|agent|status> [--mode exact|migrate] <results.json>...
# --case and --replay take a comma list, and each repeat of the flag adds its names. An unknown name stops the run before
# any model call.
# The default, --agent both, runs claude and codex. --agent all runs claude, codex, omp and agy in the agent suite, and
# claude, codex and agy in the model and status suites, which have no omp route.
# --claude-model sets the model of the Claude agent in the agent suite. It defaults to opus.
# --omp-model sets the model of the omp agent. It defaults to Claude Opus 5.5, which omp lists from 18.12.3. A run
# fails when omp runs another model, as it does for a model its catalog lacks.
# --agy-model sets the model of the agy agent, one `agy models` lists. It defaults to gemini-4-neon-medium.
# --preflight runs only the checks that call no model, Codex's and agy's, and stops: exit 0 when they pass, 3 when not.
# In the model and status suites it checks only agy: it opens an agy inbox model session with no prompt and prints the
# model and thought_level agy says the session runs on. Every run with agy does the same check first, and records
# what it printed as agySession in the results file.
# --no-guidance runs the agent suite without the guidance, as a control: a case that still passes tests the tool
# descriptions and the case's own prompt, not the guidance.
# Runs default to 8 for the model suite and 5 for the agent suite.
# --dry-run prints the planned calls and exits 0 without checking auth, CLIs, or preflights.
# --max-calls stops launching new calls once the reserved budget is reached, exiting 2 if runs remain ungraded.
# --max-cost does the same in the model, agent and Status suites once the cost agents reported reaches that many US dollars.
# A call out by then still finishes, so a run can end over it by the calls --parallel lets go at once. Only Claude
# reports its cost: Codex and agy add nothing to it, and neither does a Claude call that timed out.
# --parallel sets how many runs of the agent or Status suite go at once. It defaults to 6. Lower it when the account
# limits its calls per minute, which shows as calls that take a minute or time out.
# --regrade <model|agent|status> [--mode exact|migrate] <results.json>... regrades saved receipts offline with no
# model calls and no CLI/auth checks, printing a flip report (pass->fail, fail->pass, changed, unchanged,
# not-regradable). --mode exact (default) requires clean receipts, matching model-input hashes, complete expected runs
# from receipt args, and full evidence, exiting 4 on any flip (including fail->pass or per-step/rule changes) so
# weakened graders never pass silently. --mode migrate permits dirty receipts and missing legacy hashes (printing
# Caveats for dirty runs, unverified prompts, and unverified inputs) while still refusing counterfactual input, probe,
# or rendered-page mismatches. Regrade exit codes: 0 pass, 1 failed/blocked, 2 not-regradable/incomplete/bad args,
# 3 stopped receipt, 4 flips detected in exact mode.
# --compare <ref> runs contemporary interleaved candidate (HEAD) vs control (<ref>) evals scoped to impacted cases,
# capping broad impacts to predeclared sentinels plus directly edited cases and printing omitted coverage explicitly.
# Control refs must be an ancestor of origin/next or a v* release tag that includes evals/compare-slice.ts. Pass --aa
# instead of <ref> for a HEAD-vs-HEAD A/A smoke check. Exits 0 pass (or advisory review), 1 blocked regression,
# 2 incomplete/bad args, 3 stopped isolation/preflight, 4 review under --strict-review.
# --with tops up missing graded runs after an incomplete (exit 2) run. It refuses red-case pooling, already-complete
# cases, or files that tested other text, prompts, cases, grading bundles, models or CLI versions. To top up on an
# earlier claude, set CLAUDE_CLI_PATH to that version's program, such as one in ~/.local/share/claude/versions/.
#
# Every run writes its results, by default to evals/results/, which Git ignores: the commit, whether the tree had
# changes and their diff, the date, the CLI versions, a hash of what the run tested, and for each run the model that
# answered, its answer and its verdict. The agent suite also keeps each agent's raw output. A call that fails is tried
# twice more; a case whose calls keep failing is reported as not run. Neither suite reads your own CLAUDE.md or ~/.codex/AGENTS.md.

set -eu

DIR=$(CDPATH='' cd "$(dirname "$0")/.." && pwd -P)
# esbuild names each bundled file by its path from the folder it runs in, so it runs from the repo: a bundle
# started from another folder would hash differently in the results file. A syntax or bundle error exits 2 (not 1,
# which means a blocked eval failure).
esbuild() {
    (cd "$DIR" && "$DIR/codex/node_modules/.bin/esbuild" "$@") || exit 2
}
bundle=$(mktemp -d)
trap 'rm -rf "$bundle"' EXIT

# Offline regrading runs with zero model calls and before any CLI/auth checks.
if [ "${1:-}" = "--regrade" ]; then
    shift
    esbuild "$DIR/evals/regrade.ts" --bundle --platform=node --format=esm \
        --outfile="$bundle/regrade.mjs" --log-level=warning
    INBOX_EVAL_ROOT="$DIR" node "$bundle/regrade.mjs" "$@"
    exit $?
fi

if [ -n "${CLAUDE_CLI_PATH:-}" ]; then
    if [ ! -x "$CLAUDE_CLI_PATH" ]; then
        echo "CLAUDE_CLI_PATH is not a program: $CLAUDE_CLI_PATH" >&2
        exit 2
    fi
    mkdir "$bundle/bin"
    ln -s "$CLAUDE_CLI_PATH" "$bundle/bin/claude"
    PATH="$bundle/bin:$PATH"
    export PATH
fi
if [ -n "${AGY_CLI_PATH:-}" ]; then
    if [ ! -x "$AGY_CLI_PATH" ]; then
        echo "AGY_CLI_PATH is not a program: $AGY_CLI_PATH" >&2
        exit 2
    fi
    # agy's calls start in scratch folders, where a relative path names nothing.
    AGY_CLI_PATH="$(CDPATH='' cd "$(dirname "$AGY_CLI_PATH")" && pwd -P)/$(basename "$AGY_CLI_PATH")"
    export AGY_CLI_PATH
fi

# Impact-scoped contemporary A/B comparison against an ancestor of origin/next or a v* release tag (or --aa).
if [ "${1:-}" = "--compare" ]; then
    shift
    esbuild "$DIR/evals/compare.ts" "$DIR/evals/probe.ts" "$DIR/evals/omp-probe.ts" "$DIR/evals/agy-probe-hook.ts" \
        --bundle --platform=node --format=esm \
        --outdir="$bundle" --out-extension:.js=.mjs --log-level=warning
    INBOX_EVAL_ROOT="$DIR" node "$bundle/compare.mjs" "$@"
    exit $?
fi

# Lean release gate: host-specific critical behavioral smoke endpoints with exact binomial blocking.
if [ "${1:-}" = "--release" ]; then
    shift
    esbuild "$DIR/evals/release.ts" "$DIR/evals/probe.ts" "$DIR/evals/omp-probe.ts" "$DIR/evals/agy-probe-hook.ts" \
        --bundle --platform=node --format=esm \
        --outdir="$bundle" --out-extension:.js=.mjs --log-level=warning
    INBOX_EVAL_ROOT="$DIR" node "$bundle/release.mjs" "$@"
    exit $?
fi

suite=model
if [ "${1:-}" = "--suite" ]; then
    suite=${2:-}
    shift 2 || true
fi
case "$suite" in
    model)
        esbuild "$DIR/evals/run.ts" --bundle --platform=node --format=esm \
            --outfile="$bundle/run.mjs" --log-level=warning
        INBOX_EVAL_ROOT="$DIR" node "$bundle/run.mjs" --cases "$DIR/evals/cases" "$@"
        ;;
    agent)
        esbuild "$DIR/evals/agent.ts" "$DIR/evals/probe.ts" "$DIR/evals/omp-probe.ts" "$DIR/evals/agy-probe-hook.ts" \
            --bundle --platform=node --format=esm \
            --outdir="$bundle" --out-extension:.js=.mjs --log-level=warning
        INBOX_EVAL_ROOT="$DIR" node "$bundle/agent.mjs" --cases "$DIR/evals/agent-cases" "$@"
        ;;
    status)
        esbuild "$DIR/evals/status-run.ts" --bundle --platform=node --format=esm \
            --outfile="$bundle/status-run.mjs" --log-level=warning
        INBOX_EVAL_ROOT="$DIR" node "$bundle/status-run.mjs" "$@"
        ;;
    away)
        esbuild "$DIR/evals/away-run.ts" --bundle --platform=node --format=esm \
            --outfile="$bundle/away-run.mjs" --log-level=warning
        INBOX_EVAL_ROOT="$DIR" node "$bundle/away-run.mjs" "$@"
        ;;
    *)
        echo "Unknown suite: $suite. Use model, agent, status or away." >&2
        exit 2
        ;;
esac
