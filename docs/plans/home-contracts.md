# Home: contracts, edge cases, and host parity

Status: proposed (companion to `home.md`; awaiting `t24p` sign-off)

Companion to [home.md](home.md). Defines the invariants `core/` must enforce before any renderer implements Home, covering zero duplication, press safety, nested routing, freshness, per-host limits, schema `40+` compatibility, and the shared replay QA trace.

## 1. Artifact, reason, and presentation disposition

Every live obligation has one actionable owner; every retained artifact has a reachable destination; contextual references never add another badge or count.

| Ambiguous case | Required disposition |
| --- | --- |
| Host dialog also represented as an ask | One dialog presentation in Spotlight class 1. Suppress only the matching ask by identity. |
| Lost-turn banner and stopped-turn Spotlight row | One presentation for the same interruption. |
| Unlinked `stops_work` ask | Spotlight class 2 wins over `Outside this goal`. |
| Goal-linked ask with no active milestone | Spotlight class 5 (or 3 if irreversible) when human input is required. |
| Ask linked to a finished or paused milestone | Reevaluate live responsibility; an obsolete link cannot bury an open decision. |
| Blocking human task without an ask | Explicit Spotlight entry in class 2 (`stops_work`) or 4 (confirmed active-milestone blocker). |
| Urgent finding on a PR | Combine with the PR presentation when it describes the same remediation; keep independent decisions separate. |
| Non-blocking finding linked to an active milestone | Milestone detail only (excluded from floor `Findings`). |
| PR with failing CI, active repair, and overdue review | One PR presentation retaining the independent overdue-review obligation alongside active-repair progress. |
| Open PR linked to a finished milestone | Floor `PRs` unless independently promoted (finished work cannot own an open action). |
| Active repair without a live milestone | Retain with its underlying PR or finding; never drop its only reachable destination. |
| Easy-to-reverse choice without a milestone | Reachable history destination (`Done`, quiet section). |
| Met-goal finished result | One card directly under the met Goal Compass; never repeated in Spotlight or `Done` while displayed there. |
| Previously seen preview | Returns to its owning milestone or completed result; unlinked seen previews stay reachable in `Done` (or `Parked`). |
| Built, not in use yet also marked complete | `Parked` takes precedence over `Done` until activated. |
| Artifact linked to several milestones | Pick one active owner deterministically (`milestonePath` order); other links are contextual only. |
| Coordinator and child exposing the same action | Preserve the child's identity through roll-up; count once at every aggregate level. |
| Closed item with an unsent draft | Preserve draft independently of active classification (`Held row` rules below). |

## 2. Executable press and precondition lifecycle

Every executable press carries: `{ opId, sessionId, targetId, targetRevision, action, selectedLabel, expiresAt }`.

| State | Required behavior |
| --- | --- |
| **Queued** | Immediately visible, cancelable, and reachable from the originating row (or a temporary status row if the target disappeared) after popping back. |
| **Ready to dispatch** | Recheck target existence, `targetRevision`, authority, freshness, and expiry **at execution time** — including after a mid-turn hold. Remote 2-minute expiry is checked at execution, not press time. |
| **Preconditions changed** | Refuse execution (for example, PR moved from commit A to commit B, or question options changed). Show what changed and require a fresh choice. |
| **Sending** | Distinguish accepted dispatch from confirmed completion. Honesty rule: Cancel is offered only while cancellation can actually stop delivery. |
| **Acknowledgment lost** | Reconcile `opId` with the host before retrying. Never blindly double-send. |
| **Completed** | Show `Undo` only when a real reversal exists. |
| **Failed / refused** | Preserve the attempted selection and draft in place. Explain recovery clearly. |

Never authorize a newer commit, replaced option set, changed preview file, or reassigned session using a queued approval made against an earlier revision.

## 3. Nested focus stack, logical anchors, and draft ownership

Each stack entry holds:

```ts
type StackEntry = {
  route: RouteId
  originContext: RouteId | null
  targetId: string | null
  logicalAnchor: { itemId: string; offset: number } | null
}
```

- **Push new destination:** starts at `y = 0` (`logicalAnchor = null`).
- **Pop back:** restores the parent's `logicalAnchor`. If that row disappeared, restore the nearest surviving neighbor without jumping to the top.
- **Nested routes:**
  - `Compare` popped returns to its parent `Decision`.
  - A `Decision` opened from `Waiting Queue` returns to `Waiting Queue`.
  - `Next` inside a queued `Decision` replaces the current decision entry while keeping `Waiting Queue` as its parent.
- **Draft and pending-operation ownership:** keyed by `targetId`, completely independent of the stack array, route lifecycle, or Herdr's 8-session scroll handle LRU. Drafts survive reclassification, scroll eviction, and route removal.
- **Target closes while open:** keep the view open and show its settled outcome (`Handled`, `Closed by agent: …`). Never pop out from under the cursor. A closed question's unsent draft can **never** send against a replacement question — keep it available to copy, explicitly send as a new message where supported, or discard.
- **Live count crossing 1↔2 sessions:** preserve the active stack untouched until the person returns to the root.

## 4. Five-way freshness, exposure, and PR lifecycle

Separate five facts that older views conflated:

| Question | Evidence required |
| --- | --- |
| Is data current? | Source sync state and authoritative revision (`fresh`, `checking`, `stale`, `unavailable`). |
| Has the person returned? | Opening the project (snapshots previous `lastLookAt` **before** updating it; freezes `"Since"` summary for that visit). |
| Was this item actually displayed? | Viewport exposure of that item. Offscreen virtualized mounts (`near-view.ts`) and E0 opens do **not** count. |
| Did the person inspect it? | Opening its detail view. Opening a milestone never acknowledges linked previews. |
| Has the obligation ended? | Authoritative outcome or explicit dismissal. |

- **`"Nothing needed"`** requires fresh coverage of **every** source capable of producing a human obligation (ledger, open tasks/questions, PRs, host dialogs/stops).
- **Arrival tinting (`arrivals.ts`):** tint new information or a materially changed consequence once; never restart tinting on remount, reorder, or navigation transitions.
- **Dismissals & removed goal boundary:** preserve dismissals across cosmetic rewrites, option reorders, and reconnects (a genuinely new decision needs a new identity). Keep a durable goal boundary so ordinary activity does not silently resurrect a deliberately removed goal.
- **Autonomous-decision retirement (`Decided without you`):** track first exposure and inspection **per decision identity** (never per group count). Pause the 5-second open exposure timer when hidden or interacting. Retire eligible members individually; when a group shrinks from 2 to 1 during inspection, keep the view open without dropping the remaining decision.

### PR lifecycle transitions

Order updates by authoritative source revision so a stale green result arriving after a newer failure never reverses the view.

| Observed state | Presentation |
| --- | --- |
| CI running | Quiet PR or Milestone detail. |
| CI fails, no repair underway | Promote to Spotlight only if it blocks an active milestone; else Milestone/floor `PRs`. |
| Repair starts | Show active-repair progress with owner inside Milestone (never inside `Decided without you`). Preserve independent human obligations (for example, overdue review). |
| Repair stalls or retries exhausted | Promote the same PR presentation to Spotlight class 4 with the stalled reason. |
| Repair resumes | Clear the stalled reason after authoritative confirmation. |
| CI passes | Clear that failure; reevaluate remaining reasons independently. |
| Sync fails | Retain last-known context, mark uncertainty, and withhold freshness-dependent actions (`Ready to merge`). |

## 5. Per-host interaction boundaries

Shared behavior is identical across every host; each look uses geometry native to its platform.

| Look / Host | Transition | Host-specific contract & guardrails |
| --- | --- | --- |
| **Herdr** (`herdr`) | `260ms` slide (`slide.ts`); instant with macOS `reduceMotion` | Keep logical anchors separate from the 8 live scroll handles (reconstruct on eviction). Virtualized mounts do **not** count as exposure. Rapid Back during push must cancel cleanly without delivering actions to a partially transitioned page. Rename `'home'`→`'followed'` and `'all'`→`'home'` safely. |
| **Antigravity.app** (`antigravity`) | `220ms` CSS slide; instant under `prefers-reduced-motion` | Single-conversation root (`no named-session`, no multi-project `Home`). Drafts exceeding 8,000 characters keep all text, explain the limit before submit using the host's counting rule, and **never** silently truncate. Mid-turn holds recheck preconditions on dispatch. |
| **Codex** (`codex`) | `220ms` CSS slide; instant under `prefers-reduced-motion` | Page navigation holds exclusive motion ownership until the slide settles — internal `row-motion.ts` animations inside focus views wait until transition end. |
| **Claude desktop** (`desktop`) | **Instant single-draw swap** (no CSS, opacity, or transform) | Native `Client` whole-row hit targets and separate native label-sized buttons in focus views. No prescribed pixel rails or animated dots; native hierarchy + pinned breadcrumb bar convey state and depth. |
| **Claude terminal** (`terminal`) | **Instant text redraw** | Full wrapping for long questions and wide Unicode characters; visible keyboard cursor; minimum usable text dimensions; `j`/`k`/`↑`/`↓` step, `Enter` push, `Backspace` pop, `T`/`X`/`E` folded keys, `?` Help. |
| **omp** (`omp`) | **Instant text redraw** | Keys-only discovery: expose available keys in context (no hover/click dependency). Keep thin host adapter (`omp/src/host.ts` only imports omp). |
| **Exact Web** (`exact-web`) | `220ms` CSS slide; instant under `prefers-reduced-motion` | Browser Back maps 1-to-1 with popping exactly one stack route. |
| **Exact iOS** (`exact-ios`) | Native navigation push/pop | A canceled interactive swipe-back restores the same active view without committing a pop, exposure, acknowledgment, or retirement event. |

## 6. Schema 40 compatibility contract

`t24p` owns `core/`'s schema `40+` contract (after `38` PR `#2457` and `39` `#2450`). Renderers consume these derived outputs directly and never independently re-sort or recount raw artifacts:

- Stable identities for artifacts, reasons, presentations, and actions.
- Ordered Spotlight rows, overflow membership, and hidden consequence counts (disjoint human obligations vs. informational arrivals).
- Per-source freshness state and active pending-operation states (with `opId` and `targetRevision`).
- Navigation destinations and supported actions (including target kind: local, remote, URL, unavailable).
- Exposure/inspection event contracts owned by the host that actually displayed the viewport.

Required compatibility fixtures before rollout:
1. Old view payload + new client.
2. New view payload + old client.
3. Upgrade transition from PR `#2457` `decided-line` choices into unified Spotlight class 7.
4. Explicit unsupported-version fallback (no silent blank screen or misrouted press).

Retire `core/view/tabs.ts` hotkeys `1`–`4` only after all eight looks consume schema `40+`.

## 7. Shared behavioral replay QA trace

Replay this exact sequence through every look's controller/adapter before shipping:

```text
Open project after 4h absence
→ Receive 9 mixed items (incl. 1 late irreversible blocker)
→ Open overflow Waiting Queue
→ Start typing a reply on an item
→ Receive a higher-priority blocker
→ Original target closes externally
→ Pop back to Project Home
→ Synchronization fails
→ Restore connection
→ Return to draft
```

Assert after every step: active target, retained draft text, visible obligations, disjoint summary counts, permitted actions, and logical scroll anchor.

Repeat with a **queued merge/approval press whose target commit or option revision changes mid-turn**: verify **every** host refuses execution, explains what changed, and requires a fresh choice.

Stress-test `220pt` width using real long decision labels, a long project name, an error message, and an open reply keyboard.
