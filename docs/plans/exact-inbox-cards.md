# A coordinator's page in Exact

Status: proposed. Herdr has this page. [All sessions, by project](all-sessions-goals-first.md) plans the page for every session.

## What each part needs

| Part | Today | Change |
| --- | --- | --- |
| Blocked helpers and coordinators | `buildScopedView` gets no terminals. A helper goes by its starter's Status, which can be 30 seconds old, and a coordinator blocked in its own terminal has no line | The helper passes each terminal's live status as `terminals`, as `herdr/src/terminal-records.ts:liveTerminalOf` does. |
| Presses | One `button` around a line | Each line that opens a page is one button and takes clicks over its whole shape. On iOS each is at least 44 pt tall. |

## A coordinator's page

Exact lists a coordinator twice in its session picker: once under Fleets, with everything it runs, and once under Sessions, with its own inbox. Herdr has one page for it, from `core/view/coordinator-page.ts`, and Exact's two entries become one the same way:

- It opens the coordinator's own Status. The sessions it runs follow at the end under one heading, Sessions, one line each, the ones that wait on the person first, and each coordinator among them has the sessions it runs joined under it. `withHelperNames` in `core/view/coordinator-status.ts` names the helpers on that Status. A press opens a session's page. A session the Status shows under a piece of work opens from its row there and is not listed again. A line has the mark Asks gives the first thing that waits in the session or under it: a stopped turn, then an open dialog or a blocked helper, then a question, then a task.
- Asks, Finds and PRs show its own rows, then those of every session under it, each with its session's name. Stopped turns, open dialogs and blocked helpers lead Asks.
- Resume all on Asks includes the coordinator's own stopped turn.
- The counts on the tabs include those sessions, by the rule the coordinator's own counts have. Asks counts questions and tasks. PRs counts each PR once, and only those whose summary has `needsYou`. An empty tab says "Nothing needed" only when each of them was read.
- The Fleets heading and the Fleet scope go, with `groupScopedAsks`, `groupScopedFindings` and `scopedStatusRows` once All no longer needs them. Until then Exact keeps its Fleet page as it is.

The page needs the coordinator's own view and its group's in one answer from the helper, where today each scope is its own request.
