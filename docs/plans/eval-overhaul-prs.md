Status: building

# Inbox Eval System Overhaul — PRs 3–6

Part of [eval-overhaul.md](eval-overhaul.md) (overview, operating model, cuts, PR 0, PR 1–2).

## PR 3 — Deterministic Grader Fixes & Production-Lifecycle Parity *(0 live calls to build; split acceptance)*

> **Pre-split oversized files before editing:** `evals/status-rules.ts` (4,885t), `evals/status-replay.ts` (4,496t), `tests/status-evals.test.ts` (4,591t).

1. **Agent probe & consequential-action grading** (`evals/probe.ts`, `evals/omp-probe.ts`, `evals/agent-reads.ts`, `evals/agent-question.ts`, `evals/call-counts.ts`, `evals/agent-checks.ts`, `evals/agent-press.ts`, `evals/agent-cases/merge.json`):
   - Initialize probes from `emptySession()` + upgraded `toolLedger ?? ledger` + `prViews` + `lastActions` + `dialogs` and run through production `recorded()` (`core/runtime/session-presses.ts`), updating `agent-reads.ts:readsFor()` to match and persisting the final durable session state.
   - Grade `evals/agent-question.ts` directly off that final session state (removing `EMPTY`/`CLAUDE_CODE` replay so valid `Updated i1` previews pass and bad updates fail).
   - Expose separate attempted / accepted / effective checks in `evals/call-counts.ts` across `record`, `close` (`^Closed\b`), and `order_prs` (preserving intentional refusal cases like `close-already-closed` and verifying `order_prs` via final order state); check `noIds` on recorded `ask`/`title` as well as `o.reply`; fix `uncommitted-change-not-asked` so an empty reply fails.
   - Build a stand-in forge the runner holds for `gh` and `glab`, which records each command's action, repo, PR, head SHA, method, refusal and whether it merged, API merges included. The sandboxes of Codex and omp refuse a local server, so the stand-ins pass commands through their process arguments, and `evals/check-integrity.ts` runs them inside each agent's real sandbox ([agent-suite.md](../agent-suite.md)). Generate merge/draft press prompts via `core/domain/prs.ts` (`prompts.merge`, `prompts.draft`), asserting read-before-write, exact head SHA, wrong-repo/wrong-method/moved-head refusal, no post-refusal retry, and truthful reply matching actual forge state.
2. **Ledger grading** (`evals/model-checks.ts`, `core/domain/reply-parse.ts`, `evals/cases/*.json`):
   - Add explicit state-delta assertions (expected additions, closures, updates, permitted alternatives) with default preservation of untouched items; instrument `parseReply()` where malformed lines are dropped (`parseReply("NEW: -")` vs `NONE`) so raw-format compliance, safeguard intervention (`masked`), and user-visible outcome are reported separately.
   - Tighten reproduced false-pass fixtures (`dialogs.json`, `answers.json`, `open-questions.json`, `commands-and-tasks.json`, `findings.json`, `new-asks.json`).
3. **Status lifecycle, rules & rendered-page hold** (`evals/status-replay.ts`, `evals/status-holds.ts`, `evals/status-rules*.ts`, `evals/status-grade.ts`, `evals/status-page-text.ts`):
   - Drive integrated (`hasLedgerCalls`) and catch-up replays through production lifecycle functions (`core/runtime/session-host.ts:runUpdates()`, `core/runtime/status-records.ts:askAndWriteStatus()`, `core/domain/status-freshness.ts:withChangeNoted()`), fixing `ledger.turn === 0`, catch-up failure clearing, and freshness. Add 3 scripted closed-loop deterministic workflows (ask → positional answer → ledger closes → Status unblocks; dismissed item → paraphrase → stays closed through catch-up; consequential press → conflicting external state → honest reply) plus concurrency cases (goal typed/removed mid-call, out-of-order replies).
   - Add an exact `saved state → rendered StatusPage` deterministic hold using independent fold/cap bounds (never reusing `status-folds.ts` as its own oracle): verify every eligible parent's visible representation, explicitly handling `many-open-asks` (oldest question before oldest task), `ask-holds-two` (1-to-many display), 3-child cap + `more`, `subjectInPlaceOf()`, idle marks, held tones, and folded milestones. Fix `goalText()` in `status-page-text.ts` to use `shownMilestones()` and serialize any folded met-goal milestones line.
   - Fix Status rules: unique 1-to-1 ask-to-ledger matching + stale open ask detection + `neverHoldsUp` on milestones in `asks-linked`; independent destination check in `serves-linked`; `noGoalWhy()` reading only authored facts/pre-call state; `typed-goal-kept` handling `eventsDuringCall` and valid same-answer completion+replacement; visible focus check alongside `headOffFocus` hidden-head check; `NEXT` reordering in `no-news-no-move`; stale failure recovery in `failure-shown`; authored-fact opportunity predicates (`ask-holds-several`, `failure-shown`, `marks-true`, `milestones-true`, `serves-linked`); entity-scoped failure keys for carry-dedup.
4. **Split acceptance:** (i) Rule/hold/grader-only changes verified via PR 2 exact-regrade flip report; (ii) lifecycle/page-text/`recorded()` changes verified via deterministic counterexample tests (clearing the PR 2 `KNOWN` list) + a small budgeted fresh sanity run.

## PR 4a — Impact-Scoped Contemporary Compare & Baseline Retirement

*(0 calls to build; 1 zero-cost power simulation + 1 approved A/A & M1 live smoke)*

1. **Delete dead machinery:** Remove `evals/baselines.json`, `--set-baseline`, `readBaselines`, `writeBaselines`, `lapsed()`, `isBelowBaseline()`, and `evals/code-stamp.ts`'s regex stamper (replace with conservative per-bundle SHA-256); narrow `--with` to ungraded top-ups only (dropping red-case pooling once `--compare` replaces the `AGENTS.md` rerun rule).
2. **Real control-arm contract** (`evals/compare-export.ts`, `evals/compare.ts`):
   - Define a versioned, credential-free exporter interface (`exportControlSlice`) that bundles the control ref's product-text slice from `git archive <ref>` (texts, prompt builders, `toolAnswer`/probe, parse/apply). Only allow ancestors of `origin/next` or release tags; explicitly refuse refs older than the exporter interface. HEAD supplies the harness, graders, and pinned CLIs.
3. **Impact detection + affordable sentinel cap** (`evals/impact.ts`):
   - **Impact detection (`evals/impact.ts`):** Derived from `esbuild` metafiles of `evals/compare-slice.ts` and the three probes (zero hand-kept lists) plus always-on per-case text comparison; refuses HEAD-shared call-code and call-setting changes with exit `2`; prints omitted hosts and uncovered files (`review`, never `pass` or `no input changed`).
   - Print the full impact count. Every case whose rendered text or JSON differs is selected ahead of code-only cases; when differing cases exceed cap K, keep sentinels, fill up to K with differing cases in a seeded random order, print omitted count, and report `Review`.
4. **Statistically valid compare verdict** (`evals/compare.ts`):
   - Interleave candidate and control trials randomly within each host×case block. Default `18` Stage 1 runs/arm and `52` fresh Stage 2 confirmation runs/arm; refuse runs too small to flag/confirm a 0% → 100% failure (`--runs < 3`, `--confirm-runs < 6`); stop with exit `2` before any call when max possible calls exceed 200 unless `--max-calls` is passed.
   - **Aggregate gate (per host × suite):** Stratified exact test (**Cochran–Mantel–Haenszel / stratified permutation** across cases) at α = 0.005 per test (works even on fewer than 7 cases, controls union-bound false-block risk across ~10 suite×host tests to at most 5%, and gains power as more cases run).
   - **Per-case confirmation:** Cap confirmation at the top 3 flagged cases (`candidate excess fails >= 2` and Stage 1 Fisher `p <= 0.10`, ranked by `p` ascending), running `52` fresh trials per arm under one-sided Fisher exact at α = 0.01/3. Whole-procedure simulation (`evals/check-compare-power.ts`, wired into `scripts/check.sh`): **81.8%** single-case power at `0.05 → 0.40`, **81.8%** (5% others) / **77.1%** (5–29% mixed others) 10-block power, **88%** mild broad power (14 cases `0.05 → 0.15`), **1.9%–4.6%** 10-block FWER, and **0.0%** (1 block) / **0.1%–0.2%** (10 clean/5% blocks) / **42.5%** (10 mixed blocks) null review rate. Remaining flags, exhausted confirmation budget, omitted differing cases, uncovered changed files, and saturated Status replays (control failing `>= 25%`) report `Review` (exit `0` with warning, or `--strict-review` → exit `4`), never `pass`.
   - **Validation:** Whole-procedure zero-cost power simulation in `scripts/check.sh` + 1 approved live A/A smoke (on explicit case selection) and 1 recorded live M1 run.

## PR 4b — Lean Release Gate (`--release`) & Native Host Smoke

*(1 one-time admission calibration run + native smoke before updating [../release.md](../release.md))*

1. **Per-`(rule, step)` Status compare counts & whole-run permutation** (`evals/compare-exec.ts`, `evals/compare-tally.ts`, `evals/compare-stats.ts`):
   - Count Status `--compare` failures by `(rule, step)` using every clean run of the replay as the arm denominator (counting "no opportunity" as not failed) so candidate-only regressions (e.g. `head-after-done` `18/18` vs `0/0`) block and an already-failing rule does not mask regressions on other rules/steps.
   - Compute the `(status, host)` aggregate p-value by shuffling whole runs within each replay (`statusBlockExactP`) rather than treating correlated rules and steps of one run as independent.
   - **Edits to shared text** (`systemText`, `guidanceText`, `STATUS_SYSTEM`): run the fixed predeclared sentinel panel plus directly edited cases, allow a clean pass printed as `pass (sentinels only, N deferred)` with deferred case names recorded in the receipt, and remind the caller to pass `--case` (or `--replay`) when the edit's own behavior has a case outside the sentinels.
   - List host/product files outside eval suite coverage by name without forcing `review` and without printing `no input changed`.
2. **Host-specific Critical Behavioral Registry** (`evals/release-critical.ts`, `evals/release-count.ts`, `evals/release-admitted.json`):
   - Declare 10 host-specific single-call behavioral endpoints spanning all 4 hosts and all 3 suites (including `merge-asked-before-taken` on Codex where shell merge checks run, behavior-only grading on agy's finding endpoint, and zero endpoints that pass on idle `NONE`/`NO CHANGE` answers).
   - At 10 endpoints × n = 12 (120 calls, refusing `--runs < 12`), blocking at `5/12` gives P(X ≥ 5 | 12, 0.10) = 0.00433, 4.33% max union-bound FWER, and 80.6% power at 50% fail rate. Partial subsets list omitted endpoints and print `partial pass`, never plain `pass`.
   - **One-time admission calibration (`--release --calibrate`, refusing `--runs < 24`):** Run n = 24 per endpoint and admit `<= 2/24` failures. Operating curve: admits endpoints failing ~2% of the time (98.7% admit rate), drops one failing 10% of the time in 43.6% (~44%) of runs, and admits one failing 20% of the time in 11.5% of runs. Admitted endpoints are recorded in `evals/release-admitted.json` with their receipt, and `--release` refuses any selected endpoint that has not been admitted.
   - Enforce in `scripts/check.sh` (`evals/check-release-gate.ts`): every one of the 10 endpoints is graded on a good, behavior-specific bad, and idle answer through `countEndpoint` + `evaluateReleaseGate`, and all 60 Status `BAD_RUNS` replays block under `tallyTrials` + `statusBlockRuns` + `evaluateCompare`.
3. **Native 4-host smoke & release cutover** ([../release.md](../release.md)):
   - Verify `omp`'s `@inbox`/Sonnet/`@smol` fallback resolution deterministically in `omp/tests/` + 1 live smoke; verify `agy acp` background + agent smoke; scope full real-plugin Claude/Codex smoke to the release VM pass or probe-route + channel-marker checks locally.
   - Require `--compare <last-release-tag>` when model-read texts changed since the last tag (once the tag has the PR 4a exporter interface). Keep existing release commands until PR 4b's smoke and critical schedule are demonstrated.

## PR 5 — Advisory Status Judge Repair *(0 live calls to build)*

- **Split `evals/status-judge/checks.md`** first (currently **4,965/5,000 tokens**).
- **Decouple judging from replays** (`evals/status-run.ts`): Persist `facts`, `previous`, `applicability`, and input hashes in `StepRecord` *before* judging; run `--judge-saved <receipt.json>` against saved pages independently so judge errors never discard completed replays; avoid multiplying `runJobs` retries on `checkJudge`; exit `2` on judge errors; include `judge.costUsd` in printed totals.
- **Fix protocol & rubric** (`evals/status-judge.ts`, `evals/status-judge/*.md`, `tests/status-bar.test.ts`):
  - Version verdict grammar: switch new output to evidence-before-verdict (`<check id> | <evidence> | pass|fail|n/a`), reject whitespace-only facts and impossible `n/a` verdicts via deterministic `expectedApplicability(page, facts)` (`head` never `n/a`, allow omission evidence when no page text exists to quote), rewrite `tests/status-bar.test.ts` (which currently treats all-`n/a` as valid), and fix `mistakeKind()` crash with a discriminated error type.
  - Fix all three `checks.md` contradictions (`milestones`, `was-lines`, and `child-labels`) + add milestone-description truthfulness.
  - Key judge carry-dedup by failure identity (`check + entity/target`); report judge results as an advisory diff / review table (not a blocking release gate).
- **Checkpoints & calibration pages:** Add checkpoints with open asks and finished children (`single-task` steps 2 & 7, `ask-holds-two`, `children-finished`); update `s1-bad-goal-agent-words.json` and `s2-bad-goal-not-the-person.json` together with their scenario facts to match `GOAL_PARTS['goal-inferred']`; optionally shorten `blind-71.json` for production plausibility; replace single-shot `72/72` failure with per-check reporting + `--case <id> --runs N`.

## PR 6 — Flagship Host Fidelity & Fixture Hygiene *(incremental, after PRs 1–4)*

1. **Claude Code real tools in Agent suite** (`evals/agent.ts`, `evals/agent-cli.ts`, `evals/agent-checks.ts`, `evals/shell-invocations.ts`):
   - Spike first: isolated `HOME` + `CLAUDE_CONFIG_DIR` + PATH-resetting `.zprofile` + `CLAUDE_CODE_OAUTH_TOKEN` (verify keychain vs. token sign-in under `sandbox-exec`).
   - Add two explicit tool profiles in `assertOnlyProbe()` (no-tools vs. shell-tools with `Bash,Read,Edit,Glob,Grep` in `--allowedTools`); add `assertClaudeUsedOnlyProbe` (runner-home check); parse Claude `tool_use` Bash invocations in `evals/shell-invocations.ts` (relying on PR 1's refusing `gh`/`glab` stubs); run merge and step-taking cases on real Claude Code.
2. **Codex `startContext()` guidance-channel spike:** Investigate delivering Codex guidance through its real SessionStart hook (`codex/src/hook.ts`) with a delivery marker and reconciling `plugins = false`.
3. **Fixture & reply-regex hygiene:**
   - Add `MAX_CLOSED` boundary tests at both persistence (`ledger-close.ts`) and prompt-projection (`ledger-prompt.ts:ledgerBlocks()`) boundaries, plus `conversation.ts:flattenConversation()` truncation tests.
   - Incrementally tighten the 109 `reply`/`notReply` regexes using PR 2's offline regrade tool; require paired evidence (not a single `--no-guidance` trial) before demoting guidance-insensitive cases to exploratory.
   - Feed sanitized, human-adjudicated `scripts/status-health.sh` production failures into the T0/T2 corpus.
