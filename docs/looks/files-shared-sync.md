# Files: shared modules for the band, sync state and press checks

Part of [the look map](../looks.md#files).

| File | Role |
| --- | --- |
| `core/view/band.ts` | Shared module. The band's counts, the label of its inbox button (`bandOpenLabel`), whether the rows may be missing some, and what the band reads with no counts: "Nothing needed", with a running mark while the ledger's sync state is checking, or "May be out of date" while it is stale or unavailable. While the agent's own dialog waits, it reads that the agent is waiting. |
| `core/view/sync-state.ts` | Shared module. `viewSync` derives the sync state of each source the view draws from: the ledger, the Status page, each PR's view and the turn. `SyncInputs` carries what only the host knows: a read that failed, a PR fetch that runs, a turn it could not read, and the demo. `PR_FRESH_MS` is how old a PR's view may be and still count as fresh. |
| `core/view/settled-line.ts` | Shared module. `settledLine` says where a settled row's Cancel or Undo goes, at the end of the result's line or under it, and how much of the line the result has. |
| `core/domain/stops.ts` | Shared module. `withApiError` gives a stop its `apiError`, read from `detail` for a stop an older build saved. |
| `core/domain/preconditions.ts` | Shared module. A press check, `Precondition`, is what must still hold when a host applies a press. `rowVersion` hashes a row's content. `refusal` gives the text of the first check that fails, or null. `PRESS_LIFETIME_MS` limits the age of a Herdr press or remote command. Herdr adds a shorter deadline with `withRemoteExpiry` in All and Fleet. Crossing machines alone does not shorten a Current session press. `preconditionsOf` reads checks from a file. |
| `core/domain/short-hash.ts` | Shared module. The short hash that row versions and choice ids use. |
| `core/view/press-preconditions.ts` | Shared module. `drawnVersions` gives the version of each row a view draws and each drawn PR's head commit. `sessionView` passes it each open row, each Closed history row, the goal and the session. `drawnPreconditions` gives the checks a press carries from the view it was pressed in. `missingCheck` says why an answer, a reply or a merge from a press file is refused when it lacks the check it needs. `sessionView` hashes each row's version from its `versionsOf` session, such as the one a host published. |
| `core/runtime/pressed-before-typed.ts` | Shared module. `givePressedBefore` takes the presses still waiting for Cancel when the person sends a typed message with no turn running, and returns the note that gives them to the agent beside it. `pressedBeforeRead` marks them arrived, and `pressedBeforeRefused` opens their rows again when the host refused the typed message. |
| `core/runtime/held-waits.ts` | Shared module. `HeldWaits`, what a host that keeps messages itself says each one waits for, and `withWaitsMarked`, which marks the held messages that wait for the person's next one. |
