# UI fuzz: the Codex tab and the mod's looks

Status: building.

This is part of [the UI fuzz plan](ui-fuzz.md). It covers the two looks that run outside the fuzzer's own process: the Codex tab in a headless browser, and the mod's terminal and desktop looks in Claude Code's plugin test engine.

## Codex tab

`./scripts/fuzz.sh --look codex [--seed N] [--runs N]` serves the built tab with `codex/scripts/tab-page.sh` on port 4795. It drives the page in a headless Chrome through agent-browser, in the session `inbox-fuzz-codex`, and closes both when it ends. It builds the Codex bundle in `codex/plugin/dist` from the working tree first, so a run tests the sources it sees. It refuses to start when a server already answers port 4795, since that server, such as a tab page left from an earlier check, would serve its own bundle. The build leaves `codex/plugin/dist` changed on a branch that changes the tab; never commit it. A case is a theme, a width of 360, 520 or 800 pixels, reduced motion on or off, and a list of events: waits, keys, typing, and clicks on the n-th row, button or tab.

`drive` in `fuzz/codex-page.ts` runs inside the page. It opens a new thread, so each case starts from the demo session. It fires each event at the tab's iframe, then samples every animation frame until the page has been still for 1.5 s. A click sends pointer and mouse events before the click, as a person's does. It checks these rules on each frame:

- `cut`: no text that shows at 0.2 opacity or more (`CUT_OPACITY` in `core/view/row-motion.ts`) has between 5% and 95% of its own text rect inside a box whose height is changing and that clips, or inside a clipping box that holds still after the text showed whole in the frame before, as when a line above the text grows in one draw. Frames within 50 ms of a page switch are left out, since a new page draws at rest. A page switch is any change of the `shown` class on a tab button, to another tab, to Help or back. The page sees it as the class changes, not once per frame. A key that switches no page, as Escape in a reply field, is not one. A panel turned back after its fade out ended fades in eased in (`turnBackFades`), and `docs/principles.md` lets the edge cut its last lines at up to about 0.45 opacity for at most 5 frames. The tab gives that fade's animation the id `TURN_BACK_FADE`. So a cut of text under that running animation, at `TURN_BACK_CUT_OPACITY` or less, counts only after `TURN_BACK_CUT_FRAMES` frames in a row (`core/view/turn-back-cut.ts`, #1235, #1239).
- `jump`: no box moves by a spike, a step of 8 px or more that is over three times the steps before and after it. The detail says whether the box grew, shrank or moved. A box pushed by a spike in a box above it is left out. A stall in a box above, a frame where its height stood still during its glide, is named as the cause. A move of a box that draws at 0.01 opacity or less in both frames of the step is left out, since nothing it draws shows, as when a Status row that faded out where it was drawn goes back to its place in the layout (#1236). Its height still counts, since a change there moves the boxes below. A step in the last frame before a page switch is left out when the new page does not draw the box. The step after it is then unknown, and a glide that has just started can grow its step more than threefold each frame (#1238).
- `reduced`: with reduced motion, no box moves in three frames in a row.
- Next: `reverse`, no box that shows moves one way and then back within one move, as the rows below a done milestone did on the Status tab when a click opened its fold while the rows Fold all had folded still faded (#1253). The `jump` rule misses it, since each step there is under 8 px.
- `bad-text` and `no-throw`: no text holds `NaN`, `undefined` or `[object Object]`, and the page throws no error.

Each new kind of failure, a rule and its issue or the kind of box, is shrunk by dropping events, then rerun three times. The report gives the case, the replay command and a capture of the frame where the rule first failed. To make the capture, the driver pauses every running animation at that frame.

Positions add the page's scroll offset, so a scroll does not count as a move. Runs are in real time, so a failure can come and go between runs. `--look all` leaves the Codex tab out for that reason.

Results so far, on seeds 1 to 3 with 30 to 50 cases each. The fixed seeds for #834 to #837 run before the generated cases, in `fuzz/seeds-codex.ts`:

- #834: a press's new line, or a PR comment's line from its thread, pushes full-opacity lines past the edge of its growing box.
- #835: Explain on a row that is still opening makes the row 24 px taller in one frame.
- #836: a row's height glide that starts again mid-move stands still for one frame, in about two of three runs.
- #837: Cancel on the Reply field brings the row's buttons back below the edge of its growing box.
- #863: a closing row's box cuts lines that are still fading out, at 21% to 42% opacity. Seed 2, case 9 finds it.
- #864: Copy's result on an open task wraps after the title and moves the buttons 20 px in one frame. Seed 2, case 28 finds it.
- Not filed: once in 100 cases of seed 863464, case 4 reported a row that grew 48.5 px and another that shrank 17.8 px in the same frame, after the Status tab's View task and a click on another row. It failed 0 of 3 shrunk runs and 0 of 5 replays, on this branch and on `next`. The rule counts steps per frame, not per ms, so one slow frame on a loaded machine may be enough.
- Not filed: once, a 12 px shrink and then a cut of "Reply" at 0.27 opacity, after ArrowUp, a 120 ms wait and a click on the open row. It came back in 1 of 3 replays.

The Codex run exits 0 only when every failure is known (`KNOWN` in `fuzz/known.ts`) and no seed fails differently from its issue. A seed whose issue is open but that now passes fails the run, and its line says to close the issue and mark the seed closed. A case whose tab page did not load, as can happen when the machine is under load, is judged neither passed nor failed. Its line says it could not run and why, and the run exits 2 when nothing failed. The seed for #836 fails in about 2 of 3 runs, so it can pass and fail the run. `check.sh` does not run this look, since it runs in real time.

Every seed for #834 to #837, #959, #968, #982, #987 and #1235 to #1238 now passes. The seeds of #863, #983 and #1235 had failed with cuts of a turned-back panel's eased-in fade, which the principles allow, until the `cut` rule allowed them too (#1239). #772 and #783 (open or close just after Undo) have no seed yet.

Not built yet: `vanish` and `plan-order`. The driver sends no agent events, so the seeds for #798 (Status subjects move into milestones) and #806 (Dismiss after Explain drops the result line) cannot run there.

## Terminal and desktop

`./scripts/fuzz.sh --look mod [--seed N] [--runs N]` writes the cases into one fuzz file, `fuzz/out/<run>/mod/cases.fuzz.ts`. It runs that file with `scripts/test-files.sh`, which copies a `fuzz/*.fuzz.ts` file into the test folder as a test. The plugin test engine passes no environment variables to a test, so the cases go in the file itself.

`fuzzMod` in `fuzz/mod-look.ts` starts a session in `tests/hooks-world.ts`, makes the agent's `record` calls, and mounts the pane in the terminal or desktop look. The pane is 30, 50, 80 or 120 columns wide, with room for every row. On the Asks and Finds tabs it checks:

- `drawn`: the pane draws its tabs. A pane that draws nothing at all was #830, where one control character in a row's text made Claude Code refuse the whole pane.
- `title`: each recorded row shows the first 8 letters and digits of its title, which a cut title still shows. In the terminal the rule reads the button that draws an open row's title, without the age at the end of its first line, and the whole of a closed row (#2420). It looks for the title in every row, so a missing title passes when another row's title starts with the same 8 letters.
- `bad-text` and `raw-escape`: no drawn text holds `NaN`, `undefined` or `[object Object]`, or a control character.

The shrinker drops records. On seeds 1 and 2 with 40 and 150 cases, no generated case fails. The fixed seeds in `MOD_SEEDS` (`fuzz/seeds-mod.ts`) hold the escape case of #830, and the wrapped title, the closed row and the title with a link of #2420. All are closed, so they must pass, and the run fails when one does not. An open issue's seed is expected to fail, and the run fails when it passes. `check.sh` does not run this look, since its fuzz step covers the Herdr look, the omp panel and the row stepper.

The terminal does not glide, and the test engine lays out no pixels, so neither look has motion rules. Desktop pixels need the VM. Plan order in both looks is already checked on the demo by the demo test in `tests/hooks.test.ts`. Next: presses, keys and widths of drawn lines in the terminal.
