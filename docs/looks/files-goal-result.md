# Files: what a met goal made

Part of [the look map](../looks.md#files). The rules are in [their own list of owners](owners-goal-result.md). The terminal, the Claude pane and omp draw the button in the files that draw the goal: `hooks/pane/pane-status-goal.tsx` and `omp/src/panel-goal.ts`.

| File | Role |
| --- | --- |
| `core/domain/goal-result.ts` | Shared module. What the agent gave to open, its picture, which goal it belongs to, and what a press on it opens. |
| `core/runtime/goal-result-field.ts` | Shared module. Reads the `open` and `picture` fields of a `set_milestones` call and writes the answer's line about them. |
| `core/runtime/result-server.ts` | Shared module. Turns a press on a page that nothing serves into the message that asks the agent to start it. |
| `core/view/goal-result-view.ts` | Shared module. The result on the Status page: its button, its note and the size of its picture. |
| `core/view/goal-result-press.ts` | Shared module. What a press on it runs on the session's own computer. |
| `node-host/result-picture.ts` | Shared Node adapter. The picture written out as text, for a tab whose page may load no file. |
| `codex/src/tab-result.tsx` | Codex adapter, drawn in Antigravity's pane too. The picture with the button on its corner, or the button alone. |
| `codex/src/tab-result-picture.ts` | Codex adapter. Asks the server for the picture once and keeps it. |
| `herdr/src/result-block.ts` | Herdr adapter. `ResultBlock`: what the page draws of the result, with how its press went. |
| `herdr/src/result-pictures.ts` | Herdr adapter. `ResultPictures`: copies the picture where the look can draw it, also from another machine. |
| `herdr/src/paint-result.ts` | Herdr adapter. Draws the picture with the button on its corner. |
| `exact/goal-model.contract` | The shapes the web and iPhone app read for the goal: its bar, its notes and what it made. |
| `exact/app-result.contract` | Which press the web and iPhone app use, and how it went. |
| `exact/status-result.contract` | Draws the picture with the button on its corner, or the button alone, for the web and the iPhone. |
| `exact/bridge/result-view.ts` | Exact's helper. Gives each device the press it can use and the name to ask the picture by. |
