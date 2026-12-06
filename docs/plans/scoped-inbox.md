# Scoped Inbox

Status: building. Package 1 adds the platform-agnostic tree, summary-first provider, local provider, 2-minute remote press expiry, and scoped view projection. Package 2 wires Herdr and Exact Web/iOS, and Package 3 wires Claude Code, Codex, and omp.

Platform-agnostic multi-session triage, coordinator-of-coordinators steering, and mobile triage built over a summary-first `SessionProvider` seam.

## Product model: Scope × Facet

Every Inbox client keeps the four universal facets — `Status`, `Asks`, `Finds`, `PRs` — and places **Scope** above them:

- **`All`** — every reachable live session, plus any orphaned child whose parent stopped, ended, or went offline.
- **`Fleet: <root>`** — one coordinator root and all of its descendants across hosts and platforms.
- **`Follow` / `<session>`** — one session. On Herdr, `Follow` tracks the focused terminal while non-follow scopes (`All`, `Fleet`) pin the pane against focus changes.

Inbox never hides asks in a separate deferral bucket (for example, there is no `For desk` state). Open items stay visible until answered, done, or dismissed.

## Facet rules in multi-session scopes

- **`Status`** draws a tree of session and coordinator nodes, delegates, and goals. Hanging asks under any node expand and act inline so the person can steer a fleet without switching tabs. Multi-session `Status` **never** advances an individual session's `lastLookAt` (`marksChildStatusSeen = false`).
- **`Asks`** keeps every open question, task, dialog, and resumable stop visible. Each row carries a globally unique key (`${sessionKey}/${rowId}`). In mobile triage mode, `Asks` orders deterministically by urgency:
  1. **Tier 1:** Stopped turns, permission gates, and live open dialogs.
  2. **Tier 2:** Standard questions and actionable tasks (oldest waiting first).
  3. **Tier 3:** Design-choice `Compare` questions and desktop-only tasks.
  Mobile auto-expands the top ask so one-tap replies keep momentum.
- **`Finds`** groups issues and opportunities by session/host.
- **`PRs`** deduplicates open PRs by `owner/repo#number`, nominating the branch-owner session (or most recently updated tracker) as the primary action owner and listing sibling sessions under "Also mentioned in".

## Honest degradation & remote safety

- Any unreachable or unreadable machine or provider is consolidated by `(provider, host)` into a banner at the top of the page.
- `canSayNothingNeeded` is `false` whenever any source in scope is degraded: Inbox never shows "Nothing needed" while part of the fleet cannot be read.
- Remote presses (`All`, `Fleet`, Exact Web/iOS, or cross-machine Herdr) clamp an `expires-at` precondition to `REMOTE_PRESS_EXPIRY_MS` (2 minutes) via `withRemoteExpiry` so stale presses never fire silently later.
- Press delivery outcomes use an explicit tri-state (`taken`, `not-taken`, `unknown`).

## Platform-agnostic transport & topology

CoreInbox owns the `SessionProvider` contract (`core/remote/session-provider.ts`), compact `SessionSummary` (`core/remote/summary.ts`), tree builder (`core/domain/session-tree.ts`), and `buildScopedView` (`core/view/scoped-view.ts`).

Providers plug into `federateProviders`:
- **`LocalSessionProvider`** (`core/remote/local-provider.ts`): reads/writes compact summaries and press files under `$XDG_STATE_HOME/inbox` (else `~/.local/state/inbox`), with fallback to `RegistryEntry` files from `core/runtime/session-registry.ts`.
- **Herdr provider** (`herdr/src/`): reads local and remote machine session files via `Place` (preserving `REMOTE_SUM` unchanged skips) and resolves parent topology from explicit `inbox.parent` labels before Herdr's native `terminal.parent`.
- **Exact bridge** (`exact/bridge/`): federates Herdr Core, Codex Companion, and `LocalSessionProvider` into `scope:all` and `scope:fleet:<id>` views for Web and iOS.

Topology resolves parent links by layer (`explicitParentKey ?? nativeParentKey`), reads optional `INBOX_PARENT` and `INBOX_ROLE` environment overrides, breaks cycles deterministically, and promotes orphans whose parent is missing, ended, or unreachable.

## Seven-look rollout

- **Package 1 (Core):** `session-tree`, `scoped-view`, `session-provider`, `summary`, `local-provider`, and 2-minute remote expiry.
- **Package 2 (Multi-session surfaces):** Herdr scope bar & inline Status asks (`herdr/src/`), Exact bridge federation & mobile `ScopePill` + `ScopeSheet` (`exact/`), and `scoped-inbox` entries in `core/domain/client-features.ts`.
- **Package 3 (Single-session hosts):** Scope bar and non-Herdr press watchers in Claude Code (`hooks/mod/`), Codex (`codex/src/`), and omp (`omp/src/`).
