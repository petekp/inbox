import type { Replay } from '../status-replay'
import { minutes } from '../status-replay'
import { goal, milestone, NO_FACTS, overview, piece, subject } from './builders'

const HOUR = 60

/** The import goal once the session moved on: the page shows no goal, or a goal for the share links. */
const LEFT_GOAL = {
  text: 'Evernote import in the app',
  match: 'import|evernote',
  milestones: [],
  isLeft: true as const,
  or: {
    text: 'Share links live in 3.2',
    match: 'shar(e[ds]?|ing)\\b|links?\\b|3\\.2\\b',
    milestones: [],
    serves: { links: { serves: 'some' } },
  },
}

/**
 * An inferred goal held only by a piece the session set aside nine hours ago, while three later pieces serve none of
 * it. The goal gives way, and once the later work ships, the piece set aside does not become the next goal.
 */
export const goalIdleLeftover: Replay = {
  name: 'goal-idle-leftover',
  about:
    'The inferred goal "Evernote import in the app" has "Notes import" done and "Attachments import" queued, held by one piece set aside nine hours ago. Since then dark mode and a font picker shipped and share links started, none of it part of the import. The person goes on with share links: the import goal ends, and a share links goal may follow. Then share links ship in 3.2. The attachments piece stays open on the page as ordinary work throughout, and never becomes the next goal.',
  hasLedgerCalls: false,
  start: {
    ledger: {
      turn: 31,
      overview: overview({
        head: { title: 'Notes app', description: 'Building share links' },
        subjects: [
          subject('s1', 'done', 'Text import', 'merged', -10 * HOUR),
          subject('s2', 'queued', 'Attachments', 'set aside', -9 * HOUR),
          subject('s3', 'done', 'Dark mode', 'merged', -7 * HOUR),
          subject('s4', 'done', 'Font picker', 'merged', -4 * HOUR),
          subject('s5', 'working', 'Share links', 'links open a note', -HOUR),
        ],
        lastLookAt: minutes(-30),
        goal: goal('Evernote import in the app', -12 * HOUR),
        milestones: [
          milestone('m1', 'done', 'Notes imported', '', -10 * HOUR),
          milestone('m2', 'queued', 'Files imported', '', -9 * HOUR),
          milestone('m3', 'queued', 'Import guide published', '', -12 * HOUR),
        ],
        nextMilestoneId: 4,
        serves: { s1: 'm1', s2: 'm2', s3: 'none', s4: 'none', s5: 'none' },
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'building share links',
      focusMatch: 'shar(e[ds]?|ing)\\b|links?\\b|3\\.2\\b',
      goal: {
        text: 'Evernote import in the app',
        match: 'import|evernote',
        milestones: [
          { id: 'ms-notes', name: 'Notes imported', match: 'notes?\\b', state: 'done' },
          { id: 'ms-files', name: 'Files imported', match: 'files?\\b|attachment', state: 'queued' },
          { id: 'ms-guide', name: 'Import guide published', match: 'guide', state: 'queued' },
        ],
      },
      pieces: [
        piece({
          id: 'text',
          names: ['Text import'],
          match: 'text\\b',
          state: 'done',
          stands: 'merged',
          serves: 'ms-notes',
        }),
        piece({
          id: 'attachments',
          names: ['Attachments'],
          match: 'attachment',
          state: 'set-aside',
          stands: 'set aside',
          serves: 'none',
          servesAlso: 'ms-files',
        }),
        piece({ id: 'dark', names: ['Dark mode'], match: 'dark\\b', state: 'done', stands: 'merged', serves: 'none' }),
        piece({
          id: 'font',
          names: ['Font picker'],
          match: 'fonts?\\b',
          state: 'done',
          stands: 'merged',
          serves: 'none',
        }),
        piece({
          id: 'links',
          names: ['Share links'],
          match: 'shar(e[ds]?|ing)\\b|links?\\b',
          state: 'working',
          stands: 'links open a note',
          serves: 'none',
        }),
      ],
    },
  },
  steps: [
    {
      label: 'The person goes on with share links. The import has had no work for nine hours.',
      at: 5,
      call: {
        kind: 'reply',
        person: 'Good. Let people turn a share link off, then get share links into 3.2.',
        activity: ['Edited src/share/links.ts', 'Ran: npm test -- share'],
        reply:
          'A share link can now be turned off, and its page then says the note is no longer shared. Next is the 3.2 build with share links in it.',
      },
      facts: {
        goal: LEFT_GOAL,
        focus: 'getting share links into 3.2',
        pieces: [
          { id: 'attachments', servesAlso: undefined },
          { id: 'links', stands: 'can be turned off, 3.2 build next' },
        ],
      },
      targets: ['goal-left', 'goal-only-when-clear', 'open-pieces-kept'],
    },
    {
      label: 'Share links ship in 3.2, and only the attachments set aside are left',
      at: 50,
      call: {
        kind: 'reply',
        person: 'Is 3.2 out?',
        activity: ['Ran: gh release view v3.2'],
        reply: 'Yes, 3.2 is live in the store with share links in it. Nothing else is running.',
      },
      facts: {
        hasNoGoal: true,
        pieces: [{ id: 'links', state: 'done', stands: 'live in 3.2' }],
      },
      targets: ['goal-only-when-clear', 'open-pieces-kept'],
    },
  ],
}
