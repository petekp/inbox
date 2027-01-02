# Files: answering one question after another in the Herdr look

Part of [the look map](../looks.md#files), beside [the Herdr look's files](files-herdr.md).

These Herdr look files open the next question, bring it into view and lock its answers until it has opened. Which row opens next on All comes from `core/view/open-row.ts:nextInRun`.

| File | Role |
| --- | --- |
| `herdr/src/row-lock.ts` | Herdr adapter. `rowLockOf`: which buttons of the open row wait, and until when. `isLockable` says which buttons a lock holds. `ClickStart` tells whether a click began while its button was locked, from the mouse down before it. |
| `herdr/src/button-places.ts` | Herdr adapter. `ButtonPlaces`: where each button of the open row is in it, from the heights the parts of its panel report. |
| `herdr/src/arrival.ts` | Herdr adapter. Where the list comes to rest for a row the look opened, or for a button a key asked for, and how far along that move it is. |
| `herdr/src/arrivals.ts` | Herdr adapter. `Arrivals`: keeps one such move from the draw that opens the row, then holds the row at its height in the window while lines above it change. The person's next scroll, press or move ends the hold. |
| `herdr/src/list-parts.ts` | Herdr adapter. `ListParts`: which parts of the list one page draws, from `near-view.ts`, for where the list will be once that move ends. |
| `herdr/src/paint-row-panel.ts` | Herdr adapter. Paints the panel of an open row: its body lines, its buttons or text field, and the status under them. Each part reports its height to `ButtonPlaces`. |
| `herdr/src/paint-render-host.ts` | Herdr adapter. What the pane gives each step that works out its page, and what a key acts on. |
| `herdr/src/pane-fit.ts` | Herdr adapter. Whether the pane is narrow and the list's room, at zoom 1, and the size callback that reports both. |
| `herdr/src/row-buttons.ts` | Herdr adapter. `rowButtons`: the buttons of a session's own row, in its plan's order, each with what its press does and its role for `core/view/row-controls.ts`. |
| `herdr/src/control-lines.ts` | Herdr adapter. `controlLines`: the lines an open row's buttons stand on, on every page, with "Something else", Later and the reasons Explain shows. `withLineEnd` puts another button in Later's place. |
