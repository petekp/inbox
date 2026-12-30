# Differences on purpose: what each host draws of other sessions

Part of [the look map](../looks.md#differences-on-purpose).

| Topic | Terminal | Desktop | Codex | Why | Where |
| --- | --- | --- | --- | --- | --- |
| The person's projects on an empty tab (`project-list`) | Not drawn. An empty tab keeps its text alone. | Same as terminal. | Same as terminal. | A pane or tab knows only its own session. Herdr's Inbox reads them all. | `core/view/project-list.ts:projectList`, `core/domain/clients-codex.ts` |
| A row that names another session (`named-session`) | No button to go there. The row closes once the one question it means is settled there, as in every look. | Same as terminal. | Same as terminal. | A mod cannot bring another terminal forward, and no known link opens a running session in the Claude app. Codex's `codex://threads/<id>` opens a chat and not its Inbox tab, where the question is, and nothing there brings a terminal forward. Herdr and Exact open the session on its Asks. | `core/view/go-there.ts:withGoThere`, `core/runtime/close-named-asks.ts:closeNamedAsks` |
| When a question counts as stopping its agent (`stopping-questions-first`) | Once the turn ends, with no command that turn started and no helper of the agent's own still running. A command left from an earlier turn, such as a dev server, does not count. omp and Antigravity count the same. | Same as terminal. | Once the turn ends, with no helper of the agent's own still running. A command it left running does not count. A question taken from Codex's own dialog never stops the agent. | Codex's hooks do not say whether a command still runs. The dialog cannot say whether a question stops the agent, and the agent is told not to record that question again. | `core/domain/ask-order.ts:stopsAgent` |
