# Differences on purpose: keys on the Status

Part of [the look map](../looks.md#differences-on-purpose). The other keys, clicks and the reply field are in [Keys, clicks and replies](differences-input.md).

| Topic | Terminal | Desktop | Codex | Why | Where |
| --- | --- | --- | --- | --- | --- |
| View's key on the Status (`status-view-ask`, `status-view-link`) | `v` presses the selected row's View, and j and k move the selection. | Clicks only, as for every desktop Button. | Clicks only. | Pete's choice: the Codex Status has no row selection and is used by clicking, so View has no key there. | `codex/src/tab-status-line.tsx:StatusLine` |
| The goal's keys on the Status (`status-goal`) | `e` (Edit), `r` (Remove), `u` (Undo) and `s` (Set a goal) press the goal's buttons. j and k move the selection. | Clicks only, as for every desktop Button. | Clicks only. | The same reason as View's key: the Codex Status has no row selection and is used by clicking. | `codex/src/tab-status-line.tsx:statusKey` |
| The key of Other work's counts fold on the Status | j and k reach the fold in draw order, and `f` unfolds or folds it. | Clicks only, as for the Closed fold. | Clicks only. | The same reason as View's key: the Codex Status has no row selection and is used by clicking. | `codex/src/tab-status-line.tsx:StatusLine` |
| A parent's fold key on the Status (`status-parent-fold`) | j and k reach a subject or milestone with rows under it, and `f` folds or opens the selected one. Its chevron shows no key, as the counts fold's does not. A click on the chevron does the same. | A click across the name line. Desktop hotkeys do nothing. | A click on the name line, or Enter or Space while it has focus. No hotkey. | The same reason as View's key: the Codex Status has no row selection and is used by clicking. A focused button takes Enter and Space in every browser. | `codex/src/tab-status-line.tsx:StatusLine` |
