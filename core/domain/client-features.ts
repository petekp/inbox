/**
 * Every feature `core/domain/clients.ts` records each host's support for. `scripts/structure/clients.mjs` reads this union
 * with the TypeScript AST, so write each member as a string literal.
 */
export type FeatureId =
  | 'codex-desktop-companion'
  | 'remote-typed-reply-admission'
  | 'remote-draft-retention'
  | 'catch-up'
  | 'failed-update-recovery'
  | 'ledger-behind-state'
  | 'dialog-outcome'
  | 'dialog-answer'
  | 'dialog-answer-closes-copy'
  | 'dialog-descriptions'
  | 'open-dialog-asks'
  | 'tool-output-urls'
  | 'pr-link-from-output'
  | 'pr-arrivals'
  | 'prs-empty-hint'
  | 'gh-signed-out-notice'
  | 'gitlab-mrs'
  | 'link-open-rule'
  | 'fork-ledger'
  | 'band-and-stop-rows'
  | 'exchange-trigger'
  | 'settle-window'
  | 'fold-on-typed-message'
  | 'fold-waits-for-list-use'
  | 'version-label'
  | 'status-tab'
  | 'turn-working'
  | 'host-task-list'
  | 'hooks-need-trust'
  | 'compare-in-background'
  | 'compare-page'
  | 'running-marks'
  | 'title-tint'
  | 'pending-answer-mark'
  | 'tab-symbols'
  | 'dim-pressed-button'
  | 'pressed-state'
  | 'herdr-sidebar'
  | 'herdr-look'
  | 'herdr-open'
  | 'herdr-palette-open'
  | 'herdr-first-ask-open'
  | 'herdr-install'
  | 'herdr-other-machines'
  | 'status-children'
  | 'child-names'
  | 'status-failed-warning'
  | 'status-stale-line'
  | 'asks-holds-up-line'
  | 'asks-tree'
  | 'answers-side-by-side'
  | 'asks-context-line'
  | 'status-mid-turn-refresh'
  | 'ran-call-activity'
  | 'ran-call-delegates'
  | 'tool-result-line'
  | 'status-call-records'
  | 'pr-order'
  | 'pr-rank-again'
  | 'clear-merged-and-closed-prs'
  | 'pr-check-rerun'
  | 'pr-fetch-notice'
  | 'help-page'
  | 'status-view-ask'
  | 'status-view-link'
  | 'status-waits-on-pr'
  | 'status-goal'
  | 'goal-bar'
  | 'status-away-note'
  | 'decided-line'
  | 'status-away-call'
  | 'status-lost-turn'
  | 'status-faint-text'
  | 'supporting-text'
  | 'seen-on-screen'
  | 'status-idle-age'
  | 'question-back-stays-open'
  | 'collapse-rows'
  | 'fold-all'
  | 'show-explanation'
  | 'done-press-age'
  | 'delegate-asks'
  | 'asks-below'
  | 'record-earlier-answers'
  | 'named-pr-link'
  | 'session-summary'
  | 'press-preconditions'
  | 'task-results'
  | 'stopped-session-send'
  | 'option-previews'
  | 'remote-resume'
  | 'scoped-inbox'
  | 'resume-all'
  | 'not-taking-presses'
  | 'fault-report'
  | 'project-list'
  | 'named-session'
  | 'question-points'
  | 'agent-milestones'
  | 'goal-result'
  | 'milestone-offer'
  | 'suggested-goals'
  | 'stopping-questions-first'
  | 'pr-asks'

/** The hosts. Terminal and desktop share `claude-code`, since both run the mod. */
const CLIENT_IDS = ['claude-code', 'codex', 'omp', 'antigravity'] as const

/** A host. */
export type ClientId = (typeof CLIENT_IDS)[number]

/** Whether `id` names a host this build knows. A look older than a host reads an id it does not know. */
export const isClientId = (id: string): id is ClientId => CLIENT_IDS.some(known => known === id)

/** The name each host's agent goes by, in its guidance and on a page that lists sessions. */
export const AGENT_NAMES: Record<ClientId, string> = {
  'claude-code': 'Claude',
  codex: 'Codex',
  omp: 'omp',
  antigravity: 'Antigravity',
}

/** The agent a host id names, such as the `app` an agent reports to Herdr. Null for an id no host uses. */
export const agentNameOfApp = (app: unknown): string | null =>
  typeof app === 'string' && isClientId(app) ? AGENT_NAMES[app] : null

/**
 * The parity record: how each host supports each feature. `full` means the host does what the shared flow
 * describes. `different` means the person gets the feature another way. `unsupported` means the person gets none of it.
 */
type Support = { kind: 'full' } | { kind: 'different' | 'unsupported'; reason: string }

/**
 * One host's table, declared in `core/domain/clients-<host>.ts` and named in `CLIENTS` in `core/domain/clients.ts`. Write each entry
 * as an object literal with a string-literal `kind` and `reason`, because `scripts/structure/clients.mjs` reads the files
 * with the TypeScript AST. A feature that is not `full` also needs a row in "Differences on purpose" in `docs/looks.md`,
 * whose first column names the feature id in backticks. The check fails when the row is missing.
 */
export type Client = { support: Record<FeatureId, Support> }

/**
 * A look with no host of its own: it draws the session a host publishes, so a host's id never names it. Exact's web and
 * iOS clients, an early alpha, join this list as `exact-web` and `exact-ios`, each with its own table and Differences on
 * purpose parts named `differences-<id>`.
 */
export type PublishedLookId = 'herdr' | 'exact-web' | 'exact-ios'

/**
 * How a published look supports a feature. `host` means the publishing host does all of it and the look has no part,
 * so the host's own entry in `CLIENTS` says what the person gets. The other kinds mean what they mean for a host.
 */
type LookSupport = Support | { kind: 'host' }

/**
 * One published look's table, declared in `core/domain/clients-<look>.ts` and named in `PUBLISHED_LOOKS` in
 * `core/domain/clients.ts`, written as a host's table is. Its Differences on purpose rows compare it with the Codex tab.
 */
export type LookTable = { support: Record<FeatureId, LookSupport> }
