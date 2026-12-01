import type { LastAction, PrView, PrViews } from '../../types'

const MIN = 60_000
const REPO = 'https://github.com/acme/visor'

/** Sample PR views for `/inbox demo` and the Codex demo. */
export function demoPrViews(now: number): PrViews {
  return {
    branchRef: 'acme/visor#31',
    isFetching: false,
    views: {
      'acme/visor#31': {
        ref: 'acme/visor#31',
        number: 31,
        title: 'Add pinch-to-dismiss to glances',
        url: `${REPO}/pull/31`,
        isDraft: false,
        state: 'OPEN',
        base: 'main',
        mergeable: 'CONFLICTING',
        reviewDecision: 'CHANGES_REQUESTED',
        checks: [
          {
            name: 'format',
            bucket: 'pass',
            url: `${REPO}/actions/runs/1`,
            workflow: 'CI',
            startedAt: now - 16 * MIN,
            finishedAt: now - 16 * MIN + 19_000,
          },
          {
            name: 'unit tests',
            bucket: 'fail',
            url: `${REPO}/actions/runs/2`,
            workflow: 'CI',
            startedAt: now - 16 * MIN,
            finishedAt: now - 12 * MIN - 8_000,
          },
          {
            name: 'lint',
            bucket: 'fail',
            url: `${REPO}/actions/runs/3`,
            workflow: 'CI',
            startedAt: now - 16 * MIN,
            finishedAt: now - 15 * MIN - 19_000,
          },
          {
            name: 'device matrix',
            bucket: 'cancelled',
            url: `${REPO}/actions/runs/4/job/40`,
            workflow: 'E2E',
            startedAt: now - 16 * MIN,
            finishedAt: now - 9 * MIN,
          },
          { name: 'gesture e2e', bucket: 'pending', url: null, workflow: 'CI', startedAt: now - 2 * MIN },
        ],
        threads: [
          {
            id: 'DT1',
            author: 'sam',
            reply: null,
            isWaiting: true,
            isOutdated: false,
            isLinesChanged: false,
            path: 'src/view/Glance.tsx',
            line: 47,
            body: 'A glance flickers for one frame before it fades out. Can it wait for the fade?',
            url: `${REPO}/pull/31#discussion_r1`,
            at: now - 3 * 60 * MIN,
          },
          {
            id: 'DT2',
            author: 'sam',
            reply: {
              author: 'robin',
              body: 'Agreed, the glance you look at is the one you mean.',
              url: `${REPO}/pull/31#discussion_r3`,
              at: now - 5 * 60 * MIN,
            },
            isWaiting: true,
            isOutdated: true,
            isLinesChanged: false,
            path: 'src/input/gestures.ts',
            line: 87,
            body: 'Should a pinch dismiss only the glance you look at?',
            url: `${REPO}/pull/31#discussion_r2`,
            at: now - 26 * 60 * MIN,
          },
          {
            id: 'DT3',
            author: 'robin',
            reply: {
              author: 'you',
              body: 'Done in the latest push.',
              url: `${REPO}/pull/31#discussion_r5`,
              at: now - 2 * 60 * MIN,
            },
            isWaiting: false,
            isOutdated: false,
            isLinesChanged: false,
            path: 'src/view/glances.ts',
            line: 112,
            body: 'Can the angle come from gaze.ts instead of being computed again here?',
            url: `${REPO}/pull/31#discussion_r4`,
            at: now - 26 * 60 * MIN,
          },
          {
            id: 'DT4',
            author: 'review-bot',
            reply: null,
            isWaiting: true,
            isOutdated: true,
            isLinesChanged: true,
            path: 'src/input/gestures.ts',
            line: 114,
            body: 'A dismissed glance still takes pinches.',
            url: `${REPO}/pull/31#discussion_r6`,
            at: now - 50 * MIN,
          },
        ],
        isYours: true,
        wasSeenOpen: true,
        error: null,
      },
      'acme/visor#29': {
        ref: 'acme/visor#29',
        number: 29,
        title: 'Show the battery level as a glance',
        url: `${REPO}/pull/29`,
        isDraft: false,
        state: 'OPEN',
        base: 'main',
        mergeable: 'MERGEABLE',
        reviewDecision: 'APPROVED',
        checks: [
          { name: 'format', bucket: 'pass', url: null },
          { name: 'unit tests', bucket: 'pass', url: null },
        ],
        threads: [],
        isYours: true,
        wasSeenOpen: true,
        error: null,
      },
      'acme/visor#33': {
        ref: 'acme/visor#33',
        number: 33,
        title: 'Remember where each glance was pinned',
        url: `${REPO}/pull/33`,
        isDraft: true,
        state: 'OPEN',
        base: 'main',
        mergeable: 'MERGEABLE',
        reviewDecision: '',
        checks: [
          { name: 'format', bucket: 'pass', url: null },
          { name: 'unit tests', bucket: 'pending', url: null },
        ],
        threads: [],
        isYours: true,
        wasSeenOpen: true,
        error: null,
      },
      ...dismissedView(27, 'Try a lighter shadow under glances'),
      ...dismissedView(21, 'Bump the vision SDK to 4.2'),
    },
  }
}

/** A dismissed PR the session still keeps a view of, so its Reopen in the demo brings it back at once. */
function dismissedView(number: number, title: string): Record<string, PrView> {
  const ref = `acme/visor#${number}`

  return {
    [ref]: {
      ref,
      number,
      title,
      url: `${REPO}/pull/${number}`,
      isDraft: false,
      state: 'OPEN',
      base: 'main',
      mergeable: 'MERGEABLE',
      reviewDecision: '',
      checks: [{ name: 'unit tests', bucket: 'pass', url: null }],
      threads: [],
      isYours: true,
      wasSeenOpen: true,
      error: null,
    },
  }
}

/** The demo's Closed list on the PRs tab: two PRs the person dismissed, one merged and one closed without a merge. */
export function demoClosedPrs(now: number): Record<string, LastAction> {
  const closed = (number: number, text: string, prTitle: string, minutesAgo: number): [string, LastAction] => [
    `pr:acme/visor#${number}`,
    { kind: 'mark', action: 'pr-dismiss', text, prTitle, at: now - minutesAgo * MIN },
  ]

  return Object.fromEntries([
    closed(27, 'Dismissed', 'Try a lighter shadow under glances', 40),
    closed(26, 'Merged', 'Move the glance layout into its own module', 3 * 60),
    closed(24, 'Closed', 'Spike: scroll glances with hand tracking', 26 * 60),
    closed(21, 'Dismissed', 'Bump the vision SDK to 4.2', 3 * 24 * 60),
  ])
}
