# Files: shared modules for the ledger

Part of [the look map](../looks.md#files).

| File | Role |
| --- | --- |
| `core/domain/ledger.ts` | Shared module. The empty ledger, how many sessions each host keeps, and the upgrade of a saved ledger. |
| `core/domain/ledger-reopen.ts` | Shared module. Which row opens again after the message of its press was not sent, and whether a row is open. |
| `core/domain/ledger-close.ts` | Shared module. Closing and reopening items and findings, pruning closed records, and whether a closed record counts as handled, dismissed or lapsed. |
| `core/domain/ledger-reading.ts` | Shared module. The Claude Code mod assigns separate ids while it cannot read the saved ledger (`withSeparateRowIds`). Once it can, `idsInSaved` and `savedReadAgain` bring current drafts and pending sends along with their rows. |
| `core/domain/ledger-update.ts` | Shared module. Applying a parsed update to the ledger, and adding findings and the items the agent records. |
| `core/domain/plain-text.ts` | Shared module. `plainText`: a text without its terminal controls and Markdown markers, which keeps the characters of paths, file patterns and code, and what opens each link it held. `plainAsk`: an ask as its row shows it, to compare with a saved one. |
| `core/domain/plain-rows.ts` | Shared module. Takes the Markdown out of a record call (`plainRecord`), the inbox model's update (`plainUpdate`) and a saved row (`plainItem`, `plainFinding`), so every look draws plain words. A link becomes a step of its row. |
| `core/domain/ledger-expiry.ts` | Shared module. Which open items expire, which turns count as the person's for that (`withPersonTurn`), the outcome each expired close saves, and the reason the agent reads for it. |
| `core/domain/ledger-update-checks.ts` | Shared module. What an update may close or change given the exchanges it read: answers meant for another item, copied close outcomes, messages from other agents, and option changes nobody said. |
| `core/domain/milestone-offer.ts` | Shared module. The row that offers to start the next milestone of the agent's plan: the plan and the OFFER line's rule in the ledger prompt (`planBlocks`), the parser, and the offer an answer makes (`withOfferRead`). |
| `core/view/milestone-offer-settled.ts` | Shared module. `withMilestoneOfferSettled`: when that row shows, hides, comes back and ends, and the held Start it takes back once the plan drops the step. |
| `core/domain/ledger-prompt.ts` | Shared module. What the ledger call reads: `systemText`, and the prompt `buildPrompt` builds from the ledger and the new exchange. |
| `core/domain/named-session.ts` | Shared module. `namedSession` finds the one running session a question or task sends the person to, and which of its open asks it means. |
| `core/domain/named-asks.ts` | Shared module. `settleNamedAsks` closes a question or task that only sent the person to another session, once that session has its answer. |
