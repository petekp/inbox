# Live pass rows: follow-ups

Part of [Scripted release pass: follow-ups](release-pass-follow-ups.md). These are rows of the live pass, in step 4 of `docs/release.md` and in `docs/release-herdr.md`, that are out of date or missing. Gaps in how the pass runs in the VM are in [release-pass-follow-ups-vm.md](release-pass-follow-ups-vm.md).

Status: building. Each item stays until the change that does it lands.

- **The Status seen row in `docs/release-herdr.md` still waits on PR #400.** The row says nothing in the panel reports a look at the Status on `next`, so the check cannot pass. #400 closed on 2026-11-15 without merging, and #487 merged in its place that day. Since 07cf8cfc, `herdr/src/status-look.ts` reports each look at the Status, and #1073 counts a row as seen at the list's scroll. A pass that follows the row's words skips a check that can run, so a break in the Status fold ships unseen. Rewriting the row as a check to run would catch it.
- **The omp list in `docs/release.md` leaves out the Saved state row.** "After you change a saved field" in `docs/looks/after-a-change.md` says to load state the old build saved in the mod, Codex and omp. Step 4's omp list runs every other shared row but not Saved state, and its fresh `HOME` holds no state from the previous release. Adding Saved state to the omp list, run in a `HOME` the previous release used, would catch an `upgraded` in `omp/src/state.ts` that drops a field the old build saved.
