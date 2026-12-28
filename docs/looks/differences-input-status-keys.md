# Differences on purpose: keys on the Status

Part of [the look map](../looks.md#differences-on-purpose). The other keys, clicks and the reply field are in [Keys, clicks and replies](differences-input.md).

| Topic | Terminal | Desktop | Codex | Why | Where |
| --- | --- | --- | --- | --- | --- |
| View's key on the Status (`status-view-ask`, `status-view-link`) | `v` presses the selected row's View, and j and k move the selection. | Clicks only, as for every desktop Button. | Clicks only. | Pete's choice: the Codex Status has no row selection and is used by clicking, so View has no key there. | `codex/src/tab-status-line.tsx:StatusLine` |
| The goal's keys on the Status (`status-goal`) | `e` (Edit), `r` (Remove), `u` (Undo) and `s` (Set a goal) press the goal's buttons. j and k move the selection. | Clicks only, as for every desktop Button. | Clicks only. | The same reason as View's key: the Codex Status has no row selection and is used by clicking. | `codex/src/tab-status-line.tsx:statusKey` |
| The key of a fold on the Status, the note on what changed included | j and k reach the fold in draw order, and `f` unfolds or folds it. | Clicks only. | Clicks only. | The same reason as View's key: the Codex Status has no row selection and is used by clicking. | `codex/src/tab-status-line.tsx:StatusLine` |
