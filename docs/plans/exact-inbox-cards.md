# Coordinators as cards in Exact

Status: proposed. The Herdr look has the cards. Exact follows once they have been used there.

## What changes on All

All's Status tab draws `sessionsPage` from `core/view/scoped-cards.ts`, as Herdr does, in place of `scopedStatusRows`. From top to bottom it shows:

1. The notices for sessions it cannot read, as today.
2. Resume all, while an API error stopped two or more turns.
3. A card for each coordinator, with a border around all it holds. A coordinator that another one runs is inside that one's card, one step in, joined by the connector.
4. The other sessions, with no border. Those with something waiting come above the coordinators with nothing waiting.
5. The Quiet fold.

A card's header has the name, the machine's name when it is another machine, a parent it cannot reach, one sentence, and a ›. A press anywhere on it opens the coordinator's page. Under it come up to three rows that wait on the person, then how many more there are, which opens the page too. Blocked helpers and coordinators, stopped turns and open dialogs come before questions and tasks. A row from a session the coordinator runs names that session. A coordinator inside a card with nothing for the person, by `needsPerson` in `core/view/scoped-cards.ts`, takes one line: its name, then its sentence, cut to fit. Nothing folds. Rows open in place on Status, as asks do there today.

PRs and Finds keep their tabs, so Status does not list them. Herdr has no tabs on All and folds them at the end of the page.

## What each part needs

| Part | Today | Change |
| --- | --- | --- |
| Rows | `exact/bridge/scoped-view.ts:projectStatusRows` turns `scopedStatusRows` into `StatusLine`s | It turns `sessionsPage` into them for All. A header is a line of kind `card`. |
| Blocked helpers and coordinators | `buildScopedView` gets no terminals. A helper goes by its starter's Status, which can be 30 seconds old, and a coordinator blocked in its own terminal has no line | The helper passes each terminal's live status as `terminals`, as `herdr/src/terminal-records.ts:liveTerminalOf` does. |
| Header's data | `StatusLine` has the title, detail, depth, branch, fold state, count marks and actions | It gains how many more rows wait, and which card a line is in. This changes the wire, so `VIEW_SCHEMA` and its fingerprint change too. |
| Kept order | Nothing keeps it | `sessionsPage` takes the order the last view showed. The helper keeps it in memory for each viewer. The page sorts again when the person comes to All and after a helper restart, as Herdr's does. |
| Presses | One `button` around a line | The header is one button, and so is the line for the rows left out. Each takes clicks over its whole shape. On iOS each is at least 44 pt tall. |
| Colors | Theme tokens | The border's color in each theme. |
| Sizes | `layout.ts` numbers in the contracts | `CARD_BORDER_PT`, `CARD_RADIUS_PT`, `CARD_PAD_X_PT`, `CARD_PAD_TOP_PT` and `CARD_GAP_PT` in `core/view/layout.ts`. |
| Motion | `rowLayout` and `rowBgFade` | The same two. The border moves with the rows it holds. |

## A coordinator's page

Exact lists a coordinator twice in its session picker: once under Fleets, with everything it runs, and once under Sessions, with its own inbox. Herdr has one page for it, from `core/view/coordinator-page.ts`, and Exact's two entries become one the same way:

- It opens the coordinator's own Status. The sessions it runs follow at the end under one heading, Sessions, one line each, the ones that wait on the person first, and each coordinator among them has the sessions it runs joined under it. `withHelperNames` in `core/view/coordinator-status.ts` names the helpers on that Status. A press opens a session's page. A session the Status shows under a piece of work opens from its row there and is not listed again. A line has the mark Asks gives the first thing that waits in the session or under it: a stopped turn, then an open dialog or a blocked helper, then a question, then a task.
- Asks, Finds and PRs show its own rows, then those of every session under it, each with its session's name. Stopped turns, open dialogs and blocked helpers lead Asks.
- Resume all on Asks includes the coordinator's own stopped turn.
- The counts on the tabs include those sessions, by the rule the coordinator's own counts have. Asks counts questions and tasks. PRs counts each PR once, and only those whose summary has `needsYou`. An empty tab says "Nothing needed" only when each of them was read.
- The Fleets heading and the Fleet scope go, with `groupScopedAsks`, `groupScopedFindings` and `scopedStatusRows` once All no longer needs them. Until then Exact keeps its Fleet page as it is.

The page needs the coordinator's own view and its group's in one answer from the helper, where today each scope is its own request.

## To check before building

- Whether one viewer id lasts across a reload, since the kept order hangs on it.
- Two phones on one helper, each with its own order.
