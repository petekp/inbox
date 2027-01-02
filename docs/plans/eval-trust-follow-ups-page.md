# Evals the release can trust: drawn page check

Part of [Evals the release can trust](eval-trust.md), split from [eval-trust-follow-ups.md](eval-trust-follow-ups.md). The Status rule `rendered-page` compares the page text a reader sees with the saved Status, to catch a drawing fault. These are the faults it still misses.

Status: building. Each item stays until the change that does it lands.

Each item names what it would catch. Remove an item when the change that does it lands. The counts come from a review of [#1857](https://github.com/petekp/inbox/pull/1857) that put one fault at a time into saved pages.

- **`rendered-page` misses changed words in an ask, a child or the goal.** It caught 0 of 43 pages with an ask's words changed, 0 of 40 with a child's name or mark changed, and 0 of 204 with the goal's text changed. Comparing each of those lines with the saved Status would catch a page that draws the wrong text there.
- **`rendered-page` misses faults in the fold of finished work.** It caught 0 of 20 pages with the fold dropped and 0 of 3 with a wrong count. Checking that the fold is there, with the count of finished rows it holds, would catch both.
- **`rendered-page` seldom notices milestones in the wrong order.** It caught 13 of 202 pages with the milestones reversed. Comparing the order of the milestone lines with the saved order would catch the rest.
- **No replay step has finished work of an earlier goal that still waits for a release.** `notInYet` in `evals/status-rules-steps.ts` reads the current goal's milestones and the subjects, not `overview.pastSteps`, so its rules pass a page that leaves such a step out, or keeps it after its release. A step that replaces a goal while a finished step waits, and one that then releases it, with the rule reading `pastSteps`, would catch both.
