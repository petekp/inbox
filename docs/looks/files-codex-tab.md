# Files: the Codex tab page

Part of [the look map](../looks.md#files). The Codex host, server and hooks are in [Files: Codex](files-codex.md).

| File | Role |
| --- | --- |
| `codex/src/tab.tsx` | Codex adapter. The tab's entry: `App`, `draw`, the key and pointer listeners, and the start that connects to Codex. |
| `codex/src/tab-state.ts` | Codex adapter. The page's state. `tabState` holds each value that more than one tab file sets, and the file also holds the shared maps and sets and the row types. |
| `codex/src/tab-host.ts` | Codex adapter. The bridge to Codex: timers, `request` and `callTool`, the message listener, the host's theme, and `dispose`. |
| `codex/src/tab-config.ts` | Shared MCP App tab config. Selects Codex or Antigravity host name, client id, connect error and gone notice from `TAB_HOST`. |
| `codex/src/tab-delivery.ts` | Shared MCP App delivery. Drains server-queued `pendingMessages` sequentially over SEP-1865 `ui/message`, deduplicates by `deliveryId`, and reports outcomes to `inbox_delivery`. |
| `codex/src/tab-motion.ts` | Codex adapter. Motion: measured heights, the animation each row state starts, tab widths and folds. |
| `codex/src/tab-sight.ts` | Codex adapter. Whether a draw moves nothing: the person asked for less motion, the page is hidden, or it shows again and has not drawn its first read since. |
| `codex/src/tab-group-steps.ts` | Codex adapter. Steps the groups of Asks and Finds: a group that lost its last row stays drawn while it closes, and one that gets its first row opens from nothing. |
| `codex/src/tab-count-motion.ts` | Codex adapter. A tab's count that comes or goes fades while its box's width springs, so the tabs after it glide. |
| `codex/src/tab-collapse.ts` | Codex adapter. A closing or settling row's collapse: the height it comes to rest at and the fades of what it drew open. A closing row whose closed form changes during the close moves to its new rest height. |
| `codex/src/tab-panel-fade.ts` | Codex adapter. A row's panel fades: through a list of steps, the parts of a closing panel that fade, and a faint panel's close (`isFaintShort`). |
| `codex/src/tab-form-swap.ts` | Codex adapter. The fades of a row's change between its settled form and another: the form it leaves, drawn over the form it takes, fades out while the height holds, and the new form's lines fade in once the height moves. |
| `codex/src/tab-wake.ts` | Codex adapter. The timed work after a draw: scrolling the open row into view, and the draw when the next move ends. |
| `codex/src/tab-places.ts` | Codex adapter. Where the page was scrolled on each tab when the tab last showed, so a tab the person goes back to opens there, and a tab the look moved to or Help opens at its top. |
| `codex/src/tab-window.ts` | Codex adapter. The list's window under the tabs: its edges, the classes that show a fade at each, and the part where a row can be read. |
| `codex/src/tab-scroll.ts` | Codex adapter. Scrolls a row into view with the least move, on two of the row glides' springs in a row, so a scroll eases in and a new target keeps its speed. |
| `codex/src/tab-glide.ts` | Codex adapter. The Web Animations each move plays: the spring glide of a height or offset, and fades, eased out unless a fade asks to ease in. `endMoves` ends them all and lets go of what they hold, for a draw that moves nothing. It holds each animation `play` starts. A Status line's gliding copy and a new title's tint start theirs without it. |
| `codex/src/tab-new-keys.ts` | Codex adapter. Fades in the buttons a draw brings into a block it drew before, such as a row's buttons that come back as its reply field closes, once the block's box has nearly grown to hold them. |
| `codex/src/tab-title-motion.ts` | Codex adapter. When a row's title changes between its full and clamped forms while its line grows or shrinks: the lines both forms have in one draw, and the lines below them in a fade that runs while the line rests, so the line never cuts a line of the title that shows. |
| `codex/src/tab-title-forms.ts` | Codex adapter. Which form of its title a row draws, where the lines only one form has start, and whether two forms draw the same words in the same places. |
| `codex/src/tab-page-variables.ts` | Codex adapter. The shared spacing scale and motion lengths, set as the CSS variables the tab's styles read. |
| `codex/src/tab-fold-all.ts` | Codex adapter. `toggleStatusFold` opens or shuts a Status fold, with `foldMotion`, its list's motion key. `foldAllHere` applies a fold-all to the tab's folds through each fold's own toggle, so each animates and saves as a single click would, and `clickFold` turns an Option-click on a fold into a fold-all. |
| `codex/src/tab-title-cut.tsx` | Codex adapter. A row's title part, whose clamped form cuts the title at a word (`cutLine`), measured in a hidden copy at the part's width. |
| `codex/src/tab-settled-line.tsx` | Codex adapter. A settled row's or PR's title, with its result beside it when both fit on one line, else under it. |
| `codex/src/tab-settled-row.tsx` | Codex adapter. A row a press settled: its mark, its title and result, and the line of its Undo or Cancel. |
| `codex/src/tab-undo-line.tsx` | Codex adapter. The line of a settled row's or PR's Cancel or Undo under its result, which fades out and then shuts once the button stops working on a row that stays. |
| `codex/src/tab-title-tint.tsx` | Codex adapter. A row's title in a span whose tint a Web Animation fades from the clock's point, so a row drawn again mid-fade does not start over. |
| `codex/src/tab-response.tsx` | Codex adapter. The arrow before what the person sent, as an icon a screen reader names, and a press's result whose words wrap after it. |
| `codex/src/tab-motion-keys.ts` | Codex adapter. The motion keys of the Status page's rows, and which row draws the same line in the other list. |
| `codex/src/tab-line-move.ts` | Codex adapter. Moves a Status row that enters while the row for the same line in the other list leaves, as a subject does when Remove or Undo on the goal moves it, from the leaving row's box to its place, with its tree lines. `endLineMoves` ends every such move and hold at once, for a draw that moves nothing. |
| `codex/src/tab-line-holds.ts` | Codex adapter. Holds rows and tree lines out of sight during line glides or distant Status list shifts, keeps cleared rows faded across redraws, and restores them once glides settle, or at once in a draw that moves nothing. |
| `codex/src/tab-leave-in-place.ts` | Codex adapter. Keeps a shown Status row that fades out, such as one that leaves or one faded out of a glide's way, where it is drawn until its fade ends. So the layout moving under it, as when Undo on the goal opens the goal's space, does not slide it down the page. |
| `codex/src/tab-goal-label.ts` | Codex adapter. Fades the goal heading's label when it changes, as when "✓ Goal met" replaces "Goal": a copy of the old ✓, title and buttons fades out where they were, then the new ones fade in, so the title never shifts while it shows. |
| `codex/src/tab-goal-text.ts` | Codex adapter. Fades in the goal's text, such as the line that says no goal is set, after the lines it replaces have left. |
| `codex/src/tab-goal-place.ts` | Codex adapter. Places the lines under a met goal's heading, the note and the headings below at the text column, and under an open goal at the mark column, with the Status indent step. When a draw meets or reopens the goal, it opens the space each line takes on the way before the lines slide, then glides each line to its new height once the slide settles, so no line is cut while it rewraps. |
| `codex/src/tab-line-steps.ts` | Codex adapter. Steps lines that come and go, such as banners and a press's status, through the row states, so a line enters and leaves from its place. Says how a Status connector moves with the rows it joins. |
| `codex/src/tab-connectors.ts` | Codex adapter. Fades a Status connector in on the fade of the first row it joins, so the line waits with that row for its space to open. |
| `codex/src/tab-status-steps.ts` | Codex adapter. Turns the shared steps page into the Status tab's rows and the lines under the goal's text, and steps them with `stepLines`. |
| `codex/src/tab-goal-bar.tsx` | Codex adapter. The bar under the goal: its segments, and a place for each milestone a goal may still gain. |
| `codex/src/tab-work-fold-steps.ts` | Codex adapter. Steps the rows of an open Status fold through the row states, and provides them to the line that draws them. |
| `codex/src/tab-swap.ts` | Codex adapter. The swap to the server's newer page, and the state the old page hands to it. |
| `codex/src/tab-server-note.ts` | Codex adapter. `serverNoteOf`: the banner that says what keeps the server from running the installed build, or the page from matching it. |
| `codex/src/tab-ui.ts` | Codex adapter. Runs the tab on the shared controller: `dispatch` sends each event to `reduceUi` and runs the commands it returns, `read` and `poll` read the view, `pressRow` sends a press, and one timer wakes the tab at the controller's `nextWakeAt`. A press on a row waits behind a press drawn applied on it. |
| `codex/src/tab-failure-text.ts` | Codex adapter. `failureText`: why a call to the host failed, as a sentence. |
| `codex/src/tab-press.ts` | Codex adapter. Reads of the presses out in the controller's state that need no rows: the press out on a row, the Undos under way, and when the oldest press began. |
| `codex/src/tab-typed.ts` | Codex adapter. Sends edits to the server before the next input event, retries failed saves by row and restores drafts on a fresh page. Antigravity's pane uses it too. |
| `codex/src/tab-shown-press.ts` | Codex adapter. The tab view with the presses the tab draws applied before the server answers them, kept for as long as the view and those presses stay the same. |
| `codex/src/tab-rows.tsx` | Codex adapter. Each tab's rows, built from the view, with the actions each row's buttons press. |
| `codex/src/tab-part-gap.ts` | Codex adapter. `partAttrs` names a part of an open row and sets its top padding, and `--above` for the tree's strokes, from `partGap`. |
| `codex/src/tab-ask-tree.tsx` | Codex adapter. An open row's Holds up line and context, then its answers or results on the connector under them, as the panel's `.tree`. |
| `codex/src/tab-branches.tsx` | Codex adapter. Draws an open row's connector: its trunk, its arms and the buttons on each branch. |
| `codex/src/tab-parts.tsx` | Codex adapter. Parts several views draw: marks, group titles, banners, key buttons, the Undo place, inline text, and a row's feedback. |
| `codex/src/tab-parted.tsx` | Codex adapter. `Sep`, the ` · ` that leads each part of a `.parted` line, so a part that starts a line hides its dot. Its layout is in `tab-css/parted.css`. |
| `codex/src/tab-list.tsx` | Codex adapter. A list's rows: the motion state of each, the row line, its open panel, and settled rows with Undo. |
| `codex/src/tab-row-click.ts` | Codex adapter. Whether a press on an open row is on a control (`isOnControl`) or within its reach (`isByControl`), so the row keeps its form. |
| `codex/src/tab-panel-lines.ts` | Codex adapter. A row's press as its line draws it, and the motion state of the press status under an open row's buttons and its status lines above them, on every tab. |
| `codex/src/tab-held-after.ts` | Codex adapter. The status an open row's line keeps after its title while the row's status goes under its buttons, by `core/view/held-line.ts:stepHeldLine`. A status that lets go fades out, and the tab draws again when its fade ends. |
| `codex/src/tab-groups.tsx` | Codex adapter. The Asks and Finds tabs: their groups and empty lines. |
| `codex/src/tab-prs.tsx` | Codex adapter. The PRs tab: PR blocks, their keys, the order lines, and settled PRs. |
| `codex/src/tab-pr-steps.ts` | Codex adapter. The motion state of each PR block, PR row, PR group, press line and the tab's own buttons on the PRs tab, through the row states. |
| `codex/src/tab-pr-lines.ts` | Codex adapter. The press status under a PR block's buttons and under the order's changed line. |
| `codex/src/tab-status.tsx` | Codex adapter. The Status tab: the goal, its text field, offers, errors, and the main list of rows. |
| `codex/src/tab-status-pads.ts` | Codex adapter. The space above and below each Status row, which rows beside a leaving row take at once. |
| `codex/src/tab-status-pr.tsx` | Codex adapter. A PR's number, and the lines and buttons under a name on the Status tab. |
| `codex/src/tab-status-step.tsx` | Codex adapter. A step's row on the Status tab, with whom it waits on at the end of its name's line. |
| `codex/src/tab-status-line.tsx` | Codex adapter. A Status row with its keys and presses, and the fitting of merged lines to the width. |
| `codex/src/tab-status-field.tsx` | Codex adapter. The Status page's text field with its submit button and Cancel, for the goal and for a reply to a choice. |
| `codex/src/tab-status-suggested.tsx` | Codex adapter. The Status page's suggested goals, with the goal field in the place of the first one's name or of Something else…. |
| `codex/src/tab-shown.ts` | Codex adapter. The Status subject rows the tab had on screen since its last view request, which the request sends. |
| `codex/src/tab-status-summary.tsx` | Codex adapter. The lines under the goal's bar, Tell the agent to continue with its result, and the note on what changed. |
| `codex/src/tab-status-decided.tsx` | Codex adapter. The line that counts the choices the agent made alone, its list, and what an open choice shows. |
| `codex/src/tab-decided-steps.ts` | Codex adapter. Steps that line, its list, each choice and what an open one shows as they come and go. |
| `codex/src/tab-status-part.tsx` | Codex adapter. The block above an open row's buttons: its fold's note, its press note and its press error, as a line `stepLines` steps. |
| `codex/src/tab-status-name.tsx` | Codex adapter. A Status row's name line, cut so that it and its stall word fit the lines it may take. |
| `codex/src/tab-chrome.tsx` | Codex adapter. The tab bar, the footer's status, Help, and the demo toggle. |
| `codex/src/tab-herdr-ask.tsx` | Codex adapter. The question before the tab installs the inbox's Herdr mod, drawn as a banner under the tab bar with Install filled. Each press goes to the server through `inbox_press`, and the press's result goes by `messageEndsAt`. |
| `codex/src/row-actions.tsx` | Codex adapter. Maps shared actions to buttons and draws reply fields. Its production components have mounted tests. |
| `codex/src/tab.html` | Codex adapter. The tab's page shell. `codex/build.mjs` replaces each `/*TAB_CSS:name*/` line with `tab-css/name.css`, so the shell sets the order the styles apply in. |
| `codex/src/tab-css/` | Codex adapter. The tab's styles, one file per concern. |