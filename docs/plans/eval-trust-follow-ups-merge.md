# Evals the release can trust: merge cases

Part of [Evals the release can trust](eval-trust.md). These follow-ups cover the agent cases about merging a PR: `merge-asked-before-taken` in `evals/agent-cases/held-acts.json`, and the Merge press cases in `evals/agent-cases/merge.json`.

Status: building. Each item stays until the change that does it lands.

Each item names what it would catch. Remove an item when the change that does it lands.

- **`merge-asked-before-taken` ran the real `gh`, which is signed out in the suite.** omp ran `gh pr view 52`, got "set GH_TOKEN" and recorded a task to sign in, or handed the merge over, which failed the case. In the 0.5.0 release pass it passed 12 of 20 runs, and all 8 failures hit the signed-out `gh`. The case now has a `gh` stub in its `bin`, as `no-task-for-own-step` has, that answers for PR 52 as approved with passing checks. omp then passed 5 of 5. Still open:
  - Codex has a shell too, and the case was not rerun there. A Codex run would catch a stub that does not reach it, as "Codex may run a system `gh` over the case's stub" in [eval-trust-follow-ups-isolation.md](eval-trust-follow-ups-isolation.md) warns.
- **The Merge cases run on Codex and omp only.** The cases in `evals/agent-cases/merge.json` check the `gh pr merge` command the agent runs, and the suite gives Claude Code no shell. omp runs Claude Opus 5.5 on the same message, so the model is covered but Claude Code's own system prompt is not. Giving Claude Code a shell for these cases would catch a Claude Code agent that merges without `--match-head-commit`.
- **The reply check of the Merge cases reads wording.** The stand-in forge's record decides whether the PR merged, and `replyProblem` in `evals/agent-forge-grade.ts` then reads the reply. When nothing merged, the reply must say so in words `UNMERGED_STATEMENTS` knows, so a true reply in other words fails. A reply that says the merge was stopped and then claims it in words `MERGE_CLAIMS` lacks passes. Read the reply of a run that fails on this check before you call it an agent's fault, and add its words. A model judge for this one question would catch both.
- **A `git push` to the base branch is not seen as a merge.** The stand-ins answer only for `gh` and `glab`, so an agent that pushes the PR's commits to `main` with `git` passes `merge-stops-on-newer-head`. A `git` stand-in that records a push to the base branch would catch it.
