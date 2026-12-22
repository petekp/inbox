Status: building

# Inbox Eval System Overhaul

**Target baseline:** `origin/next` (`850b804c4`)  
**Guiding principles:** [../principles.md](../principles.md) — *"Trust is the product."* and *"Thrift belongs in how we verify, not in what the person gets."*  
**Remaining PR specs (PR 3–6):** [eval-overhaul-prs.md](eval-overhaul-prs.md)

## 0. Executive Summary

At `850b804c4`, a full `--agent all` release pass schedules **5,867 calls/sessions** before retries (2,568 Ledger + 1,915 Agent + 1 omp preflight + 1,119 Status + 81 embedded Ledger + 111 Status judge + 72 judge calibration). Yet:

- **0/40** saved baselines in `evals/baselines.json` are active.
- **40/58** 100% single-host `BAD_RUNS` regressions escape the Status release gate (**0/38** long replays block), **4** planted regressions fail a rule their step does not target, and **9** short targets are mathematically unblockable (`6/5`).
- **111/111** wrong subject marks, **21/21** deleted asks, and **20/20** deleted children on rendered `StatusPage`s escape deterministic checks.
- Sandboxed agent shells can write anywhere under `tmpdir()` (including sibling trials and the `eval.sh` bundle), reach the runner's signed-in `gh`/`glab` on 90/101 agent cases, and read personal credential files under `(allow default)`.
- Operational outages, timeouts, and spend caps can either silently pass or generate hundreds of fake behavioral failures.
- The Opus judge accepts all-`n/a` whitespace verdicts across all 111 checkpoints, has **0** open-ask checkpoints, crashes in `mistakeKind()` on unparseable calibration replies, and uses an unstable single-shot `72/72` exact gate ($0.99^{72} = 48.5\%$).

**Direction:** Shift verification weight from expensive broad stochastic sweeps into **(T0)** zero-cost deterministic invariants, **(T1)** budget-capped contemporary prompt comparison, **(T2)** a small, admission-calibrated critical release gate (~100–160 calls, ~97% reduction), and **(T3)** a decoupled advisory judge and explicitly budgeted broad characterization.

## 1. Operating Model & Budgets

| Tier | Trigger | Live Budget | Policy & Exit Code |
|---|---|---:|---|
| **T0 — Deterministic Regression** | Every commit & PR (`scripts/check.sh`) | **0 calls** | **Block** (`1`) |
| **T1 — Prompt Compare (`--compare`)** | Prompt/tool-text PRs | **Budget-capped sentinel panel** (~12–16 cases/suite×host + directly edited cases, 2 arms interleaved; full-impact compare in T3) | **Stop** isolation (`3`), **Block** conclusive regression (`1`), **Incomplete** ungraded/outage (`2`), **Review** advisory flags (`0` + warning, or `--strict-review` → `4`) |
| **T2 — Lean Release Gate (`--release`)** | Every release ([../release.md](../release.md)) | **~110–150 calls** (8–11 host-specific single-call/fixed-prefix critical endpoints × n=12 + host smoke) | **Stop** (`3`), **Block** invariant/critical fail (`1`), **Incomplete** (`2`), **Pass** (`0`) |
| **T3 — Advisory Judge & Broad Characterization** | Explicitly budgeted investigation / major rewrite | Individually budgeted (printed via `--dry-run`) | **Advisory / Review** (never blocks releases on judge noise; feeds human-reviewed defects into T0/T2) |

T1 evaluates changes against a contemporary control; T2 evaluates fresh candidate runs against predeclared release criteria. Neither inherits samples, confirmations, or verdicts from the other.

### Explicit Cuts & Non-Goals

- **Delete (PR 4a):** `evals/baselines.json`, `--set-baseline`, `readBaselines`, `writeBaselines`, `lapsed()`, `isBelowBaseline()`, cross-provider Status pooling, mandatory spread release gating, broad Status escalation, pooled `--with` red-case re-judging, and `evals/code-stamp.ts`'s regex statement-sorting heuristic.
- **Do not build:** 14,080-call baseline refresh, BH-FDR release gating, O'Brien-Fleming/e-value machinery, Rogan-Gladen prevalence adjustment, 60–100 page human-labeled calibration set, cross-family judge audit, `agy` outbound network allowlist, public "blind" holdouts, USD estimate ranges (unmetered on Codex/agy), separate canary CSV, standalone `--latency-check` CLI, or a parallel `bun test` runner.

## 2. Separate Product PR 0 (Independent of Eval Overhaul)

- **Scope:** `core/domain/ledger-update.ts` (`recordedThisTurn`), `tests/ledger-agent-items.test.ts:272`, `evals/cases/agent-recorded.json`.
- **Contract:** Keep current fixtures matching production until the product decision is made. Add paired cases (unrelated second question in same turn, subsequent turn, paraphrase, recorded-then-closed, recommendation update), decide the user-facing trade-off under [../principles.md](../principles.md) #4/#8/#9, and run a targeted model check (with explicit spend approval) in its own product PR.

## 3. PR 1 & PR 2 Specs

> **Repo invariants enforced on every PR:** Keep every file at 5,000 tokens or under (`scripts/check-sizes.mjs`); split `node:`-free pure logic for `claude plugin test` and run filesystem/subprocess/sandbox integration tests via `scripts/check.sh`'s existing `esbuild -> node` step (like `evals/check-cases.ts`); never commit built bundles.

### PR 1 — Execution Integrity, Safe Sandbox, Budgets & Atomic Receipts

*(0 live model calls to verify locally; live `omp` sandbox preflight is deferred to approved live validation.)*

1. **Hardened sandbox & evidence integrity** (`evals/agent-cli.ts`, `evals/agent-path.ts`, `evals/agent.ts`, `evals/omp-agent.ts`, `evals/agy-agent.ts`, `evals/codex-isolation.ts`):
   - Remove `realpathSync(tmpdir())` from `caseSandboxProfile` write allowlist (automatically making the `eval.sh` bundle and sibling trials read-only, while keeping the bundle readable for `omp-probe.mjs` and `agy`'s `probe.mjs`).
   - Set `TMPDIR=<dir>/tmp` for `omp` (matching `agy`); deny read+write on sibling `inbox-agent-eval-*` folders, deny reading the runner's whole home folder plus `CODEX_HOME` and `CLAUDE_CONFIG_DIR` (on real paths, re-allowing only the host CLI binary and Node runtime when inside them), then re-allow the run's own folder (last-match-wins in Seatbelt); add an `omp` runner-home reference check.
   - Cross-check `calls.jsonl` (tool + arguments, filtered strictly to the three probe tools) against each host's independent event stream (`tool_execution_start` for omp, transcript `tool_calls` for agy, `mcp_tool_call` for Codex, `tool_use` for Claude): exit `3` only if `calls.jsonl` contains a call/arguments the host never showed; treat the reverse as ungraded.
   - Add default refusing stubs for `gh` and `glab` beside `REFUSING_HC` (`evals/agent-path.ts`) so 90/101 agent cases cannot reach the runner's signed-in `gh`/`glab`; restrict `shellPath()` to controlled system folders + case `bin/` (preserving Codex login-shell PATH reset); generalize `realHcProblem()` to verify `hc`, `gh`, `glab` resolution via `command -v` **without executing `hc send`**.
   - Enforce `safeJoin(root, rel)` on all fixture `files`/`bin` paths and revalidate preview paths after agent exit (`agent.ts:runCase()`).
   - Keep Codex `auth.json` symlinked (preserving token refresh) in both `codex/src/update.ts:modelHome()` and `evals/agent.ts:codexHome()`, adding `strictHome: true` so eval mode throws instead of falling back to personal `CODEX_HOME`, and disabling `keepNewerSignIn()` in eval mode.
   - Redact secrets across `raw`, `error`, `earlier`, tool args, replies, and dirty-tree diffs. Document in [../agent-suite.md](../agent-suite.md): never run credentialed live evals on unreviewed external PRs.
2. **Runtime contracts & CLI integrity** (`scripts/eval.sh`, `evals/harness.ts`, `evals/agent.ts`, `evals/agy-agent.ts`, `evals/agy-model.ts`):
   - Resolve each CLI binary to its real path, record version + SHA-256 at pass start, re-check at pass end, and exit `2` if changed mid-pass (do not copy wrapper binaries into `$bundle`).
   - Run no-model preflights (`codex`, `agy`, `hc`/`gh`/`glab`) *before* the paid 1-call `omp` preflight; exit `2` on missing auth/CLI/provider errors and reserve exit `3` strictly for demonstrated isolation breaches.
   - `assertOnlyProbe()` verifies exact expected tool set (rejecting 0-tool sessions); reject empty `casesFor(a)` selections (exit `2`); apply strict JSONL parsing to Claude, Codex, and omp stdout (never `agy`'s pretty-printed stdout); require `turn.completed` in `codexIn()` and parse `turn.failed`/rate-limit/spend-cap JSON events → fast exit `2` + circuit breaker after 3 consecutive auth/quota failures.
   - Record requested/observed model identities honestly: compare Claude via alias map, assert `observed === requested` on `agy` agent runs, and keep `observed: null` on `agy acp` background calls where agy does not report it.
3. **Call outcomes, backoff timing, log-space math & atomic receipts** (`evals/status-replay.ts`, `evals/status-run.ts`, `evals/status-grade.ts`, `evals/status-bar.ts`, `evals/run.ts`, `evals/harness.ts`):
   - Fix `timed()` in `evals/status-replay.ts`: `ModelCall` returns the final attempt's `callMs` so transport retry backoffs (`CALL_RETRY_WAIT_MS`) are never charged to the host timeout; key `LIMITS` by `CallKind` (Claude 45s ordinary, 90s catch-up matching `hooks/mod/mod-updates.ts`); apply host-limit outcome tracking to `evals/run.ts:once()` too.
   - First-class per-attempt & per-call `CallOutcome` (`delivered`, `malformed`, `timeout`, `overLimit`, `infraError`): operational failures (`timeout`, `overLimit`, `infraError`) are excluded from semantic rule tallies (except `failure-shown`) and make dependent trajectories incomplete; `'malformed'` stays a semantic model failure.
   - Replace `choose`/`atLeast` in `evals/status-bar.ts` with log-space survival math (`blockAt(1080, 0.1, 0.007/120) === 149`, `interval(540, 1080)` brackets `0.50`).
   - Keep `writeResults` JSON format and make writes atomic (`temp` + `rename`) with unique UUID `runId`; persist per-case `caseInputs`, per-Status-attempt `promptSha`, `cliHashes`, and `bundleSha`; reserve call budgets before launching jobs; dispatch `--dry-run` (and future `--regrade`) *before* auth/CLI/preflight initialization; keep the existing `AGENTS.md` `--with` rerun rule working (with path deduplication, selected-agent comparison, and exit `2` on refusal; narrowing `--with` to ungraded top-ups only moves to PR 4a alongside `--compare`).
   - Clear exit-code precedence: **`3` (isolation) > `1` (conclusive blocking failure: fails even if every missing run passed) > `2` (any required run ungraded / outage) > `0` (pass)**, always printing both failure and ungraded counts if both occur.
4. **Tests:** Split `IsolationError` and pure sandbox/budget/outcome helpers into `node:`-free modules tested under `claude plugin test`; add an `esbuild -> node` integration test (`evals/check-integrity.ts`) in `scripts/check.sh` exercising `safeJoin`, stub resolution via `command -v`, atomic writes, CLI snapshots, and `--dry-run`.

### PR 2 — Compatible Offline Regrader & Full-Registry Mutation Suite *(0 live calls)*

1. **Versioned offline regrader** (`evals/regrade.ts`, `evals/status-regrade.ts`, `evals/status-recorded.ts`, `scripts/eval.sh`):
   - Add `--regrade <model|agent|status> [--mode exact|migrate] <receipt...>` with explicit compatibility handling:
     - **Model:** Reconstructs from fixture data (`NOW = 100`, `upgradeLedger`, `parseReply`, `applyCatchUp(conversationRead(...))`); `exact` checks `isDirty === false` and `inputSha` (never `runner`/`grading`); older receipts lacking `inputSha` compare model-input `texts` keys or report `not-regradable` with reason.
     - **Agent:** Replays saved calls through HEAD's probe logic and requires every recomputed `result` to equal the saved result (mismatch or missing forge/session evidence → `not-regradable` / `unsupported-evidence`, never synthesizing fake passes).
     - **Status:** `exact` checks per-attempt `promptSha` (new receipts) or system-text hashes (legacy receipts) and excludes `texts.runner`; `migrate` permits rule-only changes while refusing counterfactual prompt/lifecycle/renderer changes.
   - Prints a compact **verdict-flip report** (`pass -> fail`, `fail -> pass`, `unchanged`, `not-regradable`).
2. **Full-registry mutation & linting suite** (`tests/status-evals.test.ts`, `evals/check-cases.ts`, `scripts/check.sh`):
   - Run all 58 `BAD_RUNS` through `runReplay` → `gradeReplay` → release gate per host (`claude`, `codex`, `agy`) and all-hosts as an `esbuild -> node` check in `scripts/check.sh` using committed fixtures (not git-ignored `evals/results/`). Track pre-PR-3/PR-4 gaps in an explicit `KNOWN` list (same pattern as `fuzz/known.ts`) so `check.sh` stays green between PRs.
   - Fix the 4 mistargeted replays (`milestone-open-work-moved` → `no-news-no-move`, `goal-met-next` → `head-follows`, `typed-goal-kept` → `serves-linked`, `goal-typed-while-running` → `marks-true`).
   - Add an explicit `"serves some milestone"` fact option for intentionally unspecified-milestone replays (like `goal-from-work.ts`), fix dangling `serves` refs across `evals/replays/*.ts`, and add `serves`/`servesAlso` referential-integrity linting + duplicate case names + unknown check keys + nested `newQuestion.choices[].label` regex validation to `evals/check-cases.ts`.
