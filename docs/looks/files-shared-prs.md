# Files: shared modules for PRs

Part of [the look map](../looks.md#files).

| File | Role |
| --- | --- |
| `core/runtime/host-prs.ts` | Shared module. `fetchPrs`, which fetches a session's PRs through the host's gh, reads the views and the limit the host's sessions share, and stops under a limit until it resets, and `isPrFetchDue`, `isPrPollDue`, `addsTabPr` and `prFetchTracker`, which say when to fetch again. `isPrPollDue` also waits while the mod's fetch runs. |
| `core/domain/pr-query.ts` | Shared module. The one GraphQL query that reads every tracked PR, `prsQuery`, and how its answer is read: `readPrsAnswer` finds each PR's node or its own error, `readPrNode` makes a view of a node, `runFailureOf` says why a whole gh run gave no PRs, and `limitResetOf` reads when GitHub's limit resets. |
| `core/view/pr-refresh.ts` | Shared module. The top of the PRs tab after a fetch that could not read every PR: `refreshProblem`, why the PRs are not all current, and `prRefreshView`, the line with Refresh PRs and its press status. |
| `core/domain/gh.ts` | Shared module. `ghFinder` finds a gh that starts, and `ghIn` runs it, over a host's command runner. `gitPlaceIn` reads a folder's git branch and its GitHub repository over the same runner. It picks the repository from the remotes the way gh does: `upstream`, then `github`, then `origin`, then any other remote on GitHub. |
| `core/domain/text.ts` | Shared module. Clipping, code-block formatting, relative ages and a turn's reply. |
| `core/domain/prs.ts` | Shared module. PR parsing, readiness and prompts. |
| `core/domain/pr-checks.ts` | Shared module. Which checks fail, which were cancelled, the GitHub Actions run a check belongs to, the failing check that cancelled another, and `blockingChecks`, the checks that wait on the person. |
| `core/view/pr-tab.ts` | Shared module. What each PR press does, in `applyPrPress`, and the PR button plans: `threadActions`, `checkActions`, `prBlockActions`, and `prClearActions` for Clear merged and closed. `withFinishedPrsSettled` settles a tab PR that a fetch first finds merged or closed, and the old branch PR once the branch has another PR or none. |
| `core/domain/pr-fetch.ts` | Shared module. Which linked PRs the tab tracks, the line that names the older ones it leaves out, the Open PR help step for any linked PR, and `fetchTracked`, which reads the tracked PRs through a host's gh runner in one query, skips merged and lately read ones, and names the cause when a whole fetch fails. |
| `core/view/pr-rows.ts` | Shared module. PR row ids, each PR row's mark, title and meta line, which PR rows wait on the person, the gh notices, including the one for a cause that stopped the whole fetch, and the tone of each PR status. |
| `core/view/pr-views.ts` | Shared module. The PR blocks a look draws and their order, which PR views a session keeps, and whether the person dismissed a PR. |
| `core/view/pr-closed.ts` | Shared module. The PRs tab's Closed list, Reopen's press, which links a dismissed PR and reads it back when its view is gone, and the read that keeps a reopened PR on the tab. |
| `core/view/pr-order.ts` | Shared module. The agent's PR order: the order's lines above the PR blocks, the "Other PRs" line above the PRs it does not rank and the rule for when that line draws, the statuses it records, and its Rank again button. |
| `core/view/pr-press.ts` | Shared module. The PR press types, the open or refresh each press runs, the row each press records on, and the helpers the PR button plans share, which add "again" to a label, add Try again, and mark the button whose press is out. |
