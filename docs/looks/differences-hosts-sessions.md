# Differences on purpose: what each host draws of other sessions

Part of [the look map](../looks.md#differences-on-purpose).

| Topic | Terminal | Desktop | Codex | Why | Where |
| --- | --- | --- | --- | --- | --- |
| The next session on an empty tab (`next-session`) | Not drawn. An empty Asks or Finds keeps its text alone. | Same as terminal. | Same as terminal. | A pane or tab knows only its own session. Herdr's Inbox reads them all. | `core/view/next-session.ts:elsewhereOf`, `core/domain/clients-codex.ts` |
| A row that names another session (`named-session`) | No button to go there. The row closes once the one question it means is settled there, as in every look. | Same as terminal. | Same as terminal. | A mod cannot bring another terminal forward, and no known link opens a running session in the Claude app. Codex's `codex://threads/<id>` opens a chat and not its Inbox tab, where the question is, and nothing there brings a terminal forward. Herdr and Exact open the session on its Asks. | `core/view/go-there.ts:withGoThere`, `core/runtime/close-named-asks.ts:closeNamedAsks` |
