# Files: shared modules for the ledger

Part of [the look map](../looks.md#files).

| File | Role |
| --- | --- |
| `core/domain/ledger.ts` | Shared module. The empty ledger, how many sessions each host keeps, and the upgrade of a saved ledger. |
| `core/domain/ledger-close.ts` | Shared module. Closing and reopening items and findings, pruning closed records, and whether a closed record counts as handled, dismissed or lapsed. |
| `core/domain/ledger-reading.ts` | Shared module. A saved ledger that could not be read at the start, once it can: the ids the rows added meanwhile get in it (`idsInSaved`), and the two ledgers as one (`savedReadAgain`). Only the Claude Code mod reads a ledger again. |
| `core/domain/ledger-update.ts` | Shared module. Applying a parsed update to the ledger, and adding findings and the items the agent records. |
| `core/domain/ledger-expiry.ts` | Shared module. Which open items expire, which turns count as the person's for that (`withPersonTurn`), the outcome each expired close saves, and the reason the agent reads for it. |
| `core/domain/ledger-update-checks.ts` | Shared module. What an update may close or change given the exchanges it read: answers meant for another item, copied close outcomes, messages from other agents, and option changes nobody said. |
| `core/domain/ledger-prompt.ts` | Shared module. What the ledger call reads: `systemText`, and the prompt `buildPrompt` builds from the ledger and the new exchange. |
