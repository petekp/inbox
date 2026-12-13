# Scoped Inbox

Status: built. Herdr and Exact draw scopes across sessions. Claude Code, Codex and omp keep their own views on one session. The [host plan](scoped-inbox-hosts.md) describes how hosts publish summaries and apply presses.

## Scope

- **All** lists sessions available to the look. Herdr reads published sessions. Exact also reads local summaries and shared Codex desktop sessions.
- **Fleet** shows a coordinator and its descendants.
- **Current session** in Herdr follows the focused terminal. All and Fleet stay pinned when focus changes.

## Facet rules in multi-session scopes

- **`Status`** draws a tree of session and coordinator nodes, delegates, and goals. Hanging asks under any node expand and act inline so the person can steer a fleet without switching tabs. Multi-session `Status` **never** advances an individual session's `lastLookAt` (`marksChildStatusSeen = false`).
- **`Asks`** keeps every open question, task, dialog, and resumable stop visible. Each row carries a session and row key (`${sessionKey}/${rowId}`). The shared mobile view sorts asks by urgency before grouping them:
  1. **Tier 1:** Stopped turns, permission gates, and live open dialogs.
  2. **Tier 2:** Standard questions and actionable tasks (oldest waiting first).
  3. **Tier 3:** Design-choice `Compare` questions and desktop-only tasks.
- **`Finds`** groups issues and opportunities by root ancestor or by session when there is no ancestor.
- **`PRs`** deduplicates PRs and merge requests by repository and number, nominating the branch-owner session (or most recently updated tracker) as the primary action owner and listing sibling sessions under "Also mentioned in".

## Honest degradation & remote safety

- Any unreachable or unreadable machine or provider is consolidated by `(provider, host)` into a banner at the top of the page.
- `canSayNothingNeeded` is `false` whenever any source in scope is degraded: Inbox never shows "Nothing needed" while part of the fleet cannot be read.
- `unreadSessions` counts the sessions in scope that the look knows of but has not read yet. While it is above 0, `canSayNothingNeeded` is `false`, and an empty Asks, Finds or PRs tab reads "Reading N sessions…" from `emptyTab`. Herdr passes each session its provider has not read yet, such as every session just after the app starts. Exact builds each scoped view after its reads end, so it passes none.
- Herdr applies a 24-hour limit to press files in Current session, even across machines. All and Fleet add a two-minute deadline with `withRemoteExpiry`. Exact uses the shorter deadline for local summary presses and protocol 2 commands.
- Press delivery outcomes use an explicit tri-state (`taken`, `not-taken`, `unknown`).

## Session discovery and grouping

The [shared modules](../looks/files-shared-scoped.md) build the session tree and the rows for each tab. Herdr and Exact use the same Status tree order. Each look draws its own controls.

- Herdr reads local and remote publishes through `herdr/src/herdr-provider.ts`.
- Exact combines Herdr publishes, Codex companion sessions and local summaries in `exact/bridge/federation.ts`. It skips a local summary when another source already lists that session.
- `core/remote/session-parent.ts:sessionParent` checks the `inbox.parent` label, then `fleet.parent`, then Herdr's parent terminal. A non-coordinator can fall back to the coordinator for its `fleet.domain`.
- `core/domain/session-tree.ts` reads `INBOX_PARENT` and `INBOX_ROLE` for local summaries and resolves cycles and missing parents.

## Where the controls appear

The Herdr scope bar and Exact's session picker select the scope. The Claude Code pane, Codex tab and omp panel publish sessions and accept scoped presses through their hosts. They have no scope bar of their own. The agy host on `next` uses Herdr's pane.
