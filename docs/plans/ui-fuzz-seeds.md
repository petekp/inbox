# UI fuzz seeds

Status: building.

This is part of [the UI fuzz plan](ui-fuzz.md), beside [its rules](ui-fuzz-rules.md). It gives the seeds every run checks first.

Recent bugs are seed cases in `fuzz/seeds.ts` and the files it gathers: `fuzz/seeds-press.ts` for those the press rules found, `fuzz/seeds-close.ts` for those that come when the agent closes a row the person is acting on, `fuzz/seeds-browse.ts` for an Undo or Cancel that runs out while the person uses the list, and `fuzz/seeds-jump.ts`, `fuzz/seeds-motion.ts`, `fuzz/seeds-pr.ts` and `fuzz/seeds-status.ts` by area. The Codex tab's are in `fuzz/seeds-codex.ts`. Every run checks them before its generated cases. A seed for a closed issue must pass, and the run fails when it does not. A seed for an open issue is expected to fail with its rule, and the run says so without failing. When it passes, the run fails and says to close the issue and mark the seed closed. A seed also fails when a click that names its target by `label` finds none, as after a button is renamed, and its line names the click.

A known failure in `KNOWN`, in `fuzz/known.ts`, matches on part of its detail, so keep that part as narrow as its issue. #832's part, any cut in a panel's box, also matched a cut that a tab shown again makes. That cut is now #898.

- Herdr: #771 (a row that settles while it opens), #811's second Copy press, #827's four seeds, #828's leave just after Explain, #832's collapse just after Explain, #833's fold of every Status fold, #950's, #956's click on another row while a Reply field opens, #957's Fix whose refresh fails, #967, #971, #972, #980, #981, #988, #991, #995, #997, #998, #999, #1000, #1001 and #1002 pass. #811's collapse right after Undo does not reproduce: the stand-in cuts no second title line.
- Open, from the press rules and the clicks that now reach buttons outside rows: Herdr #1005, #1006, #1007, #1008, #1009, #1010, #1013 and #1015. omp #1011 and Codex #1012 and #1014 pass.
- Herdr: #1007's seeds, #1017 and #1031, a tab count that went in one draw, pass. #1032, a Status answer during Remove on the goal, is open with two seeds. #1034, Undo 25 ms after Remove, passes. #1041, Undo 200 ms after Remove, passes. #1051, Undo 220 ms after Remove, passes. #1074, x on a selected finding that still closes after its reply was sent, passes. #1086, the agent answering a selected row 400 ms after Explain, passes. #1097, Send on a task row whose box still waits to open or still glides open, passes with two seeds.
- From the first runs: #827, #828, #830, #831, #832 and #833, each with its seed. #898 has its seed too. #829 was a false report from the frame replay animating a tab switch, and is closed.
- The Herdr motion seeds cover failed PR refreshes, delayed press outcomes, and a reply field that stays open while its question closes. The checks in #1284, #1285, #1287–#1293, #1299 and #1300 guard those transitions.
- The sequences from #1294 check the age of a restored row, Undo on a dismissed PR that moves, and Undo when the agent closes a finding after Fix.
