# Codex row states: Closed lines

Status: built.

These are the rules for the lines of an open Closed list in the Codex tab. [codex-row-states.md](codex-row-states.md) gives the state machine they move through.

- **A Closed line moves as a line does.** `stepFolds` in `codex/src/tab-closed-steps.ts` steps each line of an open Closed list through `stepLines`, on the Asks, Finds and PRs tabs alike. A line that joins the open list grows in, as when a settled row leaves into its fold, and a line that goes, as when Reopen or Undo brings its row back, leaves from its place and takes no presses while it leaves. The fold counts a line that leaves it until the line has left, so its count never drops while the line still shows under it. A line that newer lines push past the lines a fold shows leaves the list but stays in the fold, so it counts once. The Show earlier button under the list moves as a line does. It counts the lines of the fold that the list does not list, so it enters in the draw that pushes a line past the shown lines, as that line starts to leave, and it leaves in the draw that brings the last hidden line into the list. A list its fold opens draws its lines at rest and grows in as a whole.
