# Files: shared modules for scoped inboxes

Part of [the look map](../looks.md#files).

| File | Role |
| --- | --- |
| `core/domain/session-tree.ts` | Shared module. Platform-agnostic `SessionKey`, `SessionSummary`, `Scope` and coordinator/delegate tree resolution (`buildSessionTree`, `resolveScope`, `compareSummaryAsks`, `topologyFromEnv`). |
| `core/view/scoped-view.ts` | Shared module. `buildScopedView` projects `SessionSummary` lists and a `Scope` across Status, Asks, Finds and PRs with globally unique `scopedRowKey` keys, consolidated `degradedSources`, the `unreadSessions` count of sessions not read yet, PR branch-owner deduplication, and `marksChildStatusSeen` false in multi-session views. |
| `core/view/scoped-status.ts` | Shared module. `scopedStatusRows` orders sessions, asks and delegates for Herdr and Exact. It sets the session and delegate marks, decides which branches continue and folds quiet sessions. |
| `core/view/scoped-plan.ts` | Shared module. `scopedAskId` and `scopedAskMark` let Status refer to the same Asks row and show its mark. `scopedAskButtons`, `scopedFindingButtons` and `scopedPrButtons` give the buttons of a scoped ask, finding and PR row, their order, emphasis and keys, for Herdr and Exact. A row's keys are the shared `CHOICE_KEYS` for answers and `ACTION_KEYS` for the rest, as on every other look's rows; Go to session has none. A PR row's Open and Dismiss have none, as in `prBlockActions`, and its Dismiss is left out for the branch's own PR. A finding's Fix reads "Do it" for an opportunity, as in the Finds plan. A look that cannot show the session gets a dialog's answers instead of Go to session. |
| `core/remote/session-provider.ts` | Shared module. Transport-agnostic `SessionProvider` contract, tri-state `PressOutcome` (`taken`, `not-taken`, `unknown`), and `federateProviders`. |
| `core/remote/summary.ts` | Shared module. `sessionSummaryOf` extracts a compact `SessionSummary` from a `Session` and its `SessionView`. |
| `core/remote/local-provider.ts` | Shared module. `createLocalProvider` reads and writes local `summaries/` and `presses/` under `localStateFolder`, with `RegistryEntry` fallback and PID pruning. |
| `core/remote/session-summary.ts` | Shared module. `writeSessionSummary` writes a host's `SessionSummary` with its press outcomes, then removes the same client's summaries whose pid ended. `removeSessionSummary` removes one, with the registry entry an earlier build wrote. `sweepLocalState` removes what ended processes left in the state folder. Each host supplies the file calls. |
| `core/remote/local-press.ts` | Shared module. `localPressDrainer` reads a session's local press folder through `pressDrainer`. `startLocalPress` checks a press as a remote command and runs it, and records its outcome in a `pressOutcomeMap`. `isSummaryHere` tells whether a session's summary names this process. |
