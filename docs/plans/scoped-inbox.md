# Scoped Inbox

Status: built. Herdr and Exact draw scopes across sessions. Claude Code, Codex and omp keep their own views on one session. The [host plan](scoped-inbox-hosts.md) describes how hosts publish summaries and apply presses.

## Scope

- **All** lists sessions available to the look. Herdr reads published sessions. Exact also reads local summaries and shared Codex desktop sessions.
- A coordinator's page in Herdr and **Fleet** in Exact show a session and its descendants.
- Herdr shows one page at a time, as [its navigation stack](herdr-navigation-stack.md) says. A coordinator's page opens on Asks while something there waits, else on its Status. On All, the pane stays there as the focus changes.

## What appears in each scope

- Exact keeps asks inline on Status. Herdr's page of a coordinator puts them in its Asks, and the sessions it runs at the end of its Status. Its All lists each coordinator as a card that holds the asks of the sessions it runs, down to the next coordinator. Neither marks a child's Status as seen.
- Stops, permission prompts and dialogs come first. The supervisor's own asks follow. Each child group puts questions before tasks, with recent asks first within each urgency tier.
- Findings use the same groups, with issues before opportunities.
- **`PRs`** deduplicates PRs and merge requests by repository and number, nominating the branch-owner session (or most recently updated tracker) as the primary action owner and listing sibling sessions under "Also mentioned in".

## Honest degradation & remote safety

- Any unreachable or unreadable machine or provider is consolidated by `(provider, host, cause)`. The top of the page shows one banner for each cause, which names the sessions and says what to do.
- `canSayNothingNeeded` is `false` while an ask is open, a source in scope is degraded, a session's asks may be behind, or a message waits for the person's next one. Inbox never shows "Nothing needed" then.
- `unreadSessions` counts the sessions in scope that the look knows of but has not read yet. While it is above 0, `canSayNothingNeeded` is `false`, and an empty Asks, Finds or PRs tab reads "Reading N sessions…" from `emptyTab`. On a coordinator's Asks or Finds with rows in one group only, Herdr says the same on a line at the end, since the other group may still get rows. Herdr passes each session its provider has not read yet, such as every session just after the app starts. Exact builds each scoped view after its reads end, so it passes none.
- Herdr applies a 24-hour limit to press files in a single session, even across machines. A press on another session's row, on All or a coordinator's page, adds a two-minute deadline with `withRemoteExpiry`. Exact uses the shorter deadline for local summary presses and protocol 2 commands.
- Press delivery outcomes use an explicit tri-state (`taken`, `not-taken`, `unknown`).

## Session discovery and grouping

The [shared modules](../looks/files-shared-scoped.md) build the session tree and the rows for each tab. Each look draws its own controls.

- Herdr reads local and remote publishes through `herdr/src/herdr-provider.ts`.
- Exact combines Herdr publishes, Codex companion sessions and local summaries in `exact/bridge/federation.ts`. It skips a local summary when another source already lists that session.
- `core/remote/session-parent.ts:sessionParent` checks the `inbox.parent` label, then `fleet.parent`, then Herdr's parent terminal. A non-coordinator can fall back to the coordinator for its `fleet.domain`.
- `core/domain/session-role.ts` reads `INBOX_PARENT` and `INBOX_ROLE` for local summaries. `core/domain/session-tree.ts` resolves cycles and missing parents.

## Where the controls appear

In Herdr the bar at the top of a page names every page above it, All first, and a coordinator's page has the four tabs every session has. Exact's session picker selects the scope. The Claude Code pane, Codex tab and omp panel publish sessions and accept scoped presses through their hosts. They have no scope bar of their own. The agy host on `next` uses Herdr's pane.
