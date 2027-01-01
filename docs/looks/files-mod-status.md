# Files: the mod's Status tab

Part of [the look map](../looks.md#files), beside [the mod's files](files-mod.md).

| File | Role |
| --- | --- |
| `hooks/pane/pane-status-lines.tsx` | Mod only. The lines a Status row is drawn from: a name line with its stall or its owner, the text width, and the tree beside nested rows. |
| `hooks/pane/status-name-spans.ts` | Mod only. A Status row's name line as spans, from `nameBeforeStall` with the terminal's cells or desktop's points. |
| `hooks/pane/pane-status-shown.ts` | Mod only. Which Status subject rows a look had on screen: in the terminal, the rows whose first line is in the pane's window. On desktop, every subject. |
| `hooks/pane/pane-status-tops.ts` | Mod only. `Drawn`: a part of the Status with the terminal lines it takes, which each Status drawing function returns with its element, and how parts stack into each subject row's first line. |
| `hooks/pane/pane-status.tsx` | Mod only. The Status tab's page: the goal, the summary and note, then the list. |
| `hooks/pane/pane-status-goal.tsx` | Mod only. The Status tab's goal: its heading, the goal or the line that says none is set, its buttons and its bar. |
| `hooks/pane/pane-status-suggested.tsx` | Mod only. The Status tab's suggested goals: the first with its evidence, steps and buttons, then the others and Something else…. |
| `hooks/pane/pane-status-field.tsx` | Mod only. The Status page's text field over its Cancel and submit buttons, for the goal and for a reply to a choice. |
| `hooks/pane/pane-status-block.tsx` | Mod only. A block of lines under the goal: its frame, selection and inset. |
| `hooks/pane/pane-status-row.tsx` | Mod only. The Status list's rows, marks, connectors and fold lines. |
| `hooks/pane/pane-status-part.tsx` | Mod only. A Status part's line: its space above, title and rule. |
| `hooks/pane/pane-status-pr.tsx` | Mod only. A Status line's PR number, and a name's lines and buttons. |
| `hooks/pane/pane-status-steps.tsx` | Mod only. The steps, the done fold, Also needs you and other work, with the gaps between them. |
| `hooks/pane/pane-status-summary.tsx` | Mod only. The summary, Tell the agent to continue, and the note of what changed. |
| `hooks/pane/pane-status-decided.tsx` | Mod only. The line that counts the choices the agent made alone, and while it is open each choice with its reason and its reply. |
