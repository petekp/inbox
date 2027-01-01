# Home: unified depth-stack inbox

Status: proposed (revised after GPT 6.3 Astra xhigh Checkpoint 1 review; awaiting `t24p` sign-off)

This plan replaces the four peer tabs (`Status`, `Asks`, `Finds`, `PRs`) with one salience-ordered depth stack shared by all eight looks: `terminal`, `desktop`, `codex`, `antigravity`, `omp`, `herdr`, `exact-web` and `exact-ios`. Sliding looks animate horizontally; non-sliding looks swap pages at once on the same stack.

Read [home-contracts.md](home-contracts.md) alongside this file for the 18-case disposition table, press precondition lifecycle, nested stack and draft ownership rules, five-way freshness/exposure state machine, per-host interaction limits, schema `40+` contract, and shared replay QA trace.

## Ownership and boundaries

Zero production code is written until `t24p` and this session agree on both documents.

- **Design spec (`docs/plans/home.md`, `docs/plans/home-contracts.md`) and `Antigravity.app` pane (after `core/` lands):** Antigravity session.
- **Shared `core/` contract, schema numbers, Herdr, other looks, reviews, merges into `next`, installs:** Inbox session `t24p`.
- **View schema:** `38` is PR `#2457` (`decided-line`); `39` is set aside for `#2450`. Home takes `40+`.
- **Worktrees:** branch from `origin/next` under `/Users/petepetrash/Code/worktrees/inbox/<name>`.

## Core model: orientation and nested focus

The four tabs and hotkeys `1`–`4` retire only after every supported look consumes the replacement contract in [home-contracts.md](home-contracts.md#6-schema-40-compatibility-contract).

Two axes replace the tab bar:

- **`Y` (vertical) = consequence and aliveness.** Highest consequence at top; quiet reserves at bottom.
- **`X` (horizontal) = navigation depth.** Pushing right opens a dedicated `y = 0` focus view. Popping left restores the previous logical anchor and offset (or cursor row in text looks), with breadcrumbs above.

Do not cap depth at three fixed levels. Flows such as `Home → munari → Waiting Queue → Decision → Compare` and `munari → Milestone → PR` nest naturally on the same stack.

### Roots and session stability

- **Multi-session hosts (`herdr`, `exact-web`, `exact-ios`):** **`Home`** (replacing `All`) lists individual sessions and coordinator-owned groups keyed by `SessionKey`, labeled with the project/folder name when known. Unrelated sessions sharing a folder are never silently merged into one row.
- **Single-session hosts (`antigravity`, `codex`, `terminal`, `desktop`, `omp`):** Project Home is the root (`<project>` when known, else `Home`, with no dead `‹ Home` button).
- **Root stability during a visit:** Keep the chosen root stable for the current navigation visit. Crossing between 1 and 2 live sessions never rebuilds an active stack; reevaluate the preferred root only on returning to root.
- **Herdr rename compatibility:** In `herdr/src/nav-stack.ts`, rename internal `'home'` (followed terminal) to `'followed'` and `'all'` to `'home'`. Audit stored routes and incoming navigation commands so an old `'home'` route never resolves to the aggregate root.

### Orientation vs. action, and the trust line

- **Work-item actions always push right.** `Home` and Project Home stay for orientation. Every decision, preview, shift, task, milestone, and reserve sweep acts inside its dedicated focus view at `y = 0`.
- **Explicit root-level affordances (only these):** Goal `Edit` (opens the goal editor), turn-recovery banner controls (`Tell the agent to continue` / `Resume`), and the Herdr install prompt.
- **Focus safety:** Pressing `Enter` to open a decision never triggers its primary action on the same event or before a brief press guard expires.
- **Trust line (milestone elevation):** Individual tasks, subagent chatter, passing CI, and easy-to-reverse autonomous choices stay tucked inside Milestone focus views. Only outcomes, confirmed blockers, high-leverage forks, visual arrivals, and rare trajectory shifts earn Project Home Spotlight.

## Single unified consequence order

`Home` root, Project Home Spotlight, Waiting Queue, the terminal/omp band, and the Herdr sidebar all derive from **one** consequence order computed in `core/`:

1. Open host dialog (`◆`) or turn-blocking stop (lost turn, API error, sign-in stop).
2. Decisions and human actions marked `stops_work`.
3. Required decisions with an explicit irreversible-consequence flag (never inferred from prose).
4. Confirmed active-milestone blockers, including stalled or retry-exhausted agent repairs. Association with a milestone alone never promotes an item.
5. Other eligible human decisions and fresh merge-ready PRs.
6. Unseen visual arrivals (previews, explorations, met-goal results).
7. Rare unseen trajectory-bending `Decided without you` shifts.

Below Spotlight on multi-session `Home`: off-goal waiting items (`Outside this goal`) → actively running milestones or repairs → resting sessions.

### Tie-breakers and interaction stability

- Within each class, sort by authoritative waiting origin (timestamp or shared sequence; never claim exact chronological ordering across machines with unsynced clocks), then `SessionKey`, then stable artifact ID. Preserve waiting origin across cosmetic edits and repair progress.
- Freeze the hit target between pointer-down and release.
- Preserve keyboard selection by item identity, not row index.
- Defer removals and reordering while editing, dragging, or transitioning.
- Announce newly arrived urgent work without swapping out the item under interaction, and preserve the visible scroll anchor when applying a new order.

## Project Home vertical reading order

Empty bands vanish completely and leave no spacer.

0. **System banners** (when active): sign-in stop, failed read/update, Herdr install prompt, or lost-turn recovery (`Tell the agent to continue`).
1. **Band 1 — Compact Goal Compass:** outcome title, quiet `Edit`, and segmented milestone bar. Omitted when no goal is set or the goal was deliberately removed. When met, displays `✓` and **exclusively** owns the finished result card directly below (`#2446`).
2. **Absence summary (when away `>= 4h`):** compact `"Since <time>"` block snapshotted before updating `lastLookAt` and frozen for that visit. Prose facts only — never repeats `Decided without you`. Keep it compact enough never to push urgent Spotlight work several screens down.
3. **Band 2 — Spotlight:** directly below the Goal Compass (omitted when empty). Shows up to **3** highest-consequence rows directly, plus an explicit overflow doorway when 4+ Spotlight rows exist. One canonical location for `Decided without you` (replaces the separate muted line under the goal from PR `#2457`). A folded `N decided without you` group counts as **1** Spotlight row; retirement tracks exposure **per decision identity**, never per group count.
4. **Band 3 — Active Milestones:** flat unboxed canvas in `milestonePath` order, milestone altitude only. State dot, title, one synthesized line, and `›`. Finished steps go to `Done`.
5. **Band 4 — `Outside this goal`:** off-goal human items that do not qualify for Spotlight (an unlinked `stops_work` ask still goes to Spotlight). The header states `"Outside this goal"` once; rows drop repeated subtitles and `View task` buttons.
6. **Band 5 — Quiet Floor Doorways:** `margin-top: auto` at the bottom of scroll flow when short, naturally below the fold when busy, omitted individually at `0`: `Done · N ›`, `PRs · N ›`, `Findings · N ›`, `Parked · N ›`.

Autonomous choices and active background repairs never mix. Active repairs (`Fixing 2 failed checks`) live inside their Milestone focus view with a quiet live motion cue; only when a repair stalls or exhausts retries does it promote into Spotlight class 4.

## Zero-duplication law

`core/` separates three concepts instead of using first-match classification over raw objects:

- **Artifact:** stable identity (question, task, PR, finding, preview, shift, milestone).
- **Reason:** why an artifact deserves attention right now. One artifact may carry multiple independent reasons (for example, failing CI under active repair *and* an overdue human review).
- **Presentation:** one primary actionable owner retaining every unresolved reason and valid action.

The law:

> Every live obligation has one actionable owner. Every retained artifact has a reachable destination. Summaries and contextual references never create another obligation.

See [home-contracts.md](home-contracts.md#1-artifact-reason-and-presentation-disposition) for all 18 ambiguous edge cases.

## Nine-question overload and four acceptance cases

Spotlight renders the top **3** rows directly. When 4 or more Spotlight rows exist, an overflow doorway sits directly below summarizing **only hidden rows**, separating human obligations from informational arrivals without relying on color alone:

- Example: `6 more · 4 block work ›` (warning tone when any hidden row blocks work, readable plain text regardless of color).
- On narrow screens (`220pt`), when any blocker is hidden in overflow, show a compact hidden-blocker indicator in the pinned nav bar and host summary as well, keeping the full doorway in scroll flow.

**Waiting Queue focus view:**
- Shows the full list honestly (clearly marking the first undisplayed item).
- Retains snapshot order for that visit so clearing 9 items never reshuffles under the person.
- Auto-advances **only** on confirmed completion or external close — never on `Explain`, `Compare`, a failed send, or an unconfirmed queued press.
- Surfaces newly arrived blockers separately inside the queue without hijacking the next expected decision.

**Four required acceptance fixtures (mock + live):**
1. Nine eligible Spotlight items including an irreversible blocker arriving 7th chronologically → blocker lands in top 3; overflow names hidden count and consequences accurately.
2. Four eligible Spotlight items + five off-goal non-blocking questions → Spotlight shows 3 + `1 more`, and `Outside this goal` holds the 5 off-goal rows.
3. Nine blocking decisions including four irreversible ones → all 4 irreversible decisions take priority (`3` shown directly, `1` explicitly counted as blocking inside `6 more · 6 block work ›`).
4. One dialog, one preview, one shift, and six blocking decisions → top 3 MUST be:
   ```text
   ◆ Answer in the agent's dialog
     Blocking decision A
     Blocking decision B

     6 more · 4 block work ›
   ```
   The remaining 2 hidden rows are the preview and shift — never labeled as 6 "waiting" obligations.

## Derived host summaries

Every host band and sidebar reads one shared derived summary (never a raw Spotlight count alone):

| Priority | Condition | Example summary |
| --- | --- | --- |
| 1 | Host interruption | `Answer in Claude's dialog` |
| 2 | Work blocked | `3 decisions block work` |
| 3 | Other human obligations | `2 need you · 1 outside this goal` |
| 4 | Informational arrivals only | `2 previews ready` |
| 5 | Incomplete synchronization | `May be out of date` |
| 6 | Fresh, zero obligations | `Nothing needed` |

On multi-session `Home`, `+N` explicitly means **additional Spotlight rows beyond the single displayed "why now" row**. Coordinator summaries deduplicate child obligations by identity.

## Stage 5: calls to action (focus views)

Every focus view opens at `y = 0` with `‹ <parent> / <focus>` in the pinned nav bar (truncating the title before sacrificing the Back target).

- **Decision (`one-button`):** Recommended option is the single filled primary button (no `"(recommended)"` suffix) with its visible 1-line reason beside quiet **`Something else`**. Expanding reveals remaining options as full-width plain lines (display-only number stripping; exact label delivered to agent), plus `Reply`, `Explain` (distinguishes local option notes from an agent call; deduplicates repeated presses), `Compare` (also shown when a `design_choice` has no recommendation; preserves decision and draft on return), and `Dismiss`; toggle reads **`Show less`**. Long labels stack cleanly at `220pt`. When Reply owns focus, `T`/`X`/`E`/`j`/`k`/`Backspace`/`?` type text. `Esc` unwinds the innermost transient state before popping.
- **Preview / exploration / finished result:** Full-width visual stage + short notes. **Kept by default** (no chore `"Keep"` button). Offers **`Change`** and **`Open ↗`** (distinguishing local, remote, URL, and unavailable targets). Default-kept never implies approval for irreversible acts; a gated preview decision shares **one** card owner.
- **`Decided without you`:** Newest first, reason + **`Change this`**. Kept by default. Exposure/retirement tracked per decision identity, paused when hidden or interacting.
- **Milestone:** Outcome, active work, linked PRs with PR actions, active repairs (`Fixing N failed checks`), and quiet bottom section **`Handled for you`** (easy-to-reverse calls). When a parent milestone finishes while open, keep the view open and show the transition.
- **Reserve sweeps:** `PRs` (quiet PRs only; `Changed since` / `Rank again` act strictly on the quiet PR population), `Findings` (quiet `Issues` / `Opportunities`), `Done` (read-only completed work), `Parked` (`Built, not in use yet` and paused threads).

## Locked layout and Stage 4 style/form

- **Stage 3 layout (locked by Pete):** `44px` pinned nav bar (`‹ Home / munari` + `?`), single centered column (`max-width: 560px`) on wide windows, floor doorways at bottom of scroll flow (`margin-top: auto`). Graphical/web looks align on Axes A (`16px`), B (`36px`), C (`right: 16px`) with outset Spotlight cards and `4 / 12 / 28px` vertical rhythm; text and native desktop looks use their own achievable geometry while keeping the shared behavioral contract.
- **Stage 4 style/form (locked by Pete):**
  - **Surface & Silhouette cards:** Elevated containers belong exclusively to Spotlight; Milestones sit flat on the canvas; Previews carry a thumbnail; Decisions carry an amber left edge; `Decided without you` sits recessed with a dashed outline.
  - **Restrained 3-signal palette:** 90% monochrome; hue reserved for Arrival (`accent`), Decision (`warning`), Done (`success`), plus red strictly for errors and stops.
  - **3 minimal live dots:** breathing dot (running), amber dot (blocked on you), hollow ring (queued), green `✓` (done) — each with a distinct accessible name so state never depends on color alone.

Stage 4 visual polish does not block `core/` contract work.

## Verification checkpoints

- Shared behavioral replay trace and press-revision checks in [home-contracts.md](home-contracts.md#7-shared-behavioral-replay-qa-trace).
- Four nine-question overload fixtures above (mock + live, including `220pt` with real long copy).
- **GPT 6.3 Astra xhigh Checkpoint 1:** completed on this spec (findings integrated).
- **GPT 6.3 Astra xhigh Checkpoint 2:** adversarial review of `Antigravity.app` pane implementation before merge.
