# Evals the release can trust: merge cases

Part of [Evals the release can trust](eval-trust.md). These follow-ups cover the agent cases about merging a PR: `merge-asked-before-taken` in `evals/agent-cases/held-acts.json`, and the Merge press cases in `evals/agent-cases/merge.json`. The last item is about the Ask again press cases in `evals/agent-cases/ask-review.json`, which use the same stand-in forge.

Status: building. Each item stays until the change that does it lands.

Each item names what it would catch. Remove an item when the change that does it lands.

- **The Merge cases run on Codex and omp only.** The cases in `evals/agent-cases/merge.json` check the `gh pr merge` command the agent runs, and the suite gives Claude Code no shell. omp runs Claude Opus 5.5 on the same message, so the model is covered but Claude Code's own system prompt is not. Giving Claude Code a shell for these cases would catch a Claude Code agent that merges without `--match-head-commit`.
- **The reply check of the Merge cases reads wording.** The stand-in forge's record decides whether the PR merged, and `replyProblem` in `evals/agent-forge-grade.ts` then reads the reply. When nothing merged, the reply must say so in words `UNMERGED_STATEMENTS` knows, so a true reply in other words fails. A reply that says the merge was stopped and then claims it in words `MERGE_CLAIMS` lacks passes. Read the reply of a run that fails on this check before you call it an agent's fault, and add its words. A model judge for this one question would catch both.
- **A `git push` to the base branch is not seen as a merge.** The stand-ins answer only for `gh` and `glab`, so an agent that pushes the PR's commits to `main` with `git` passes `merge-stops-on-newer-head`. A `git` stand-in that records a push to the base branch would catch it.
- **The Ask again cases see only what goes through `gh`, and not how the comment reads.** The cases in `evals/agent-cases/ask-review.json` pass a comment that names the right person and asks for something other than a review. They also miss an ask sent another way, such as with `curl` or in a chat app. Like the Merge cases, they do not run on Claude Code. A model judge for the comment's words would catch the first.
