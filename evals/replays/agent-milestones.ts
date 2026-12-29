import { minutes } from '../status-replay'
import type { Replay } from '../status-replay'
import { goal, milestone, NO_FACTS, overview, piece, subject } from './builders'

const PLAN = [
  { id: 'export', name: 'Export works', match: 'export' },
  { id: 'import', name: 'Old notes imported', match: 'import' },
  { id: 'search', name: 'Search works', match: 'search' },
  { id: 'tags', name: 'Tags work', match: 'tags?\\b' },
  { id: 'lists', name: 'Shared lists work', match: 'lists?\\b' },
  { id: 'sync', name: 'Phones in sync', match: 'sync\\b' },
  { id: 'widget', name: 'Home screen widget', match: 'widget' },
  { id: 'beta', name: 'Beta tested', match: 'beta\\b' },
  { id: 'store', name: 'Store launch', match: 'launch\\b' },
]

const GOAL = 'Notes 3.0 in the store'
const planFacts = {
  text: GOAL,
  match: '3\\.0\\b',
  milestones: PLAN.map((m, at) => ({ ...m, state: at === 0 ? ('working' as const) : ('queued' as const) })),
}
const planned = (setAt: number) => ({
  goal: goal(GOAL, setAt, 'agent'),
  milestones: PLAN.map((m, at) => milestone(`m${at + 1}`, at === 0 ? 'working' : 'queued', m.name, '', setAt)),
  nextMilestoneId: PLAN.length + 1,
})

/** Nine phases the agent set keep their names, order and number while the Status call marks how far they are. */
export const agentMilestonesKept: Replay = {
  name: 'agent-milestones-kept',
  about:
    'The agent set the goal "Notes 3.0 in the store" with nine phases as milestones. The export phase finishes and the import phase starts, and the agent splits the import into two parts of its own. Then the person asks for an unrelated fix.',
  hasLedgerCalls: false,
  start: {
    ledger: {
      turn: 4,
      overview: overview({
        head: { title: 'Notes 3.0', description: 'Building the first phase, export' },
        subjects: [subject('s1', 'working', 'CSV export', 'writes notes, attachments left', -30)],
        lastLookAt: minutes(-10),
        ...planned(-60),
        serves: { s1: 'm1' },
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'building Notes 3.0 phase by phase',
      focusMatch: '3\\.0\\b|notes|export|import',
      goal: planFacts,
      pieces: [
        piece({
          id: 'export',
          names: ['CSV export'],
          match: 'export',
          state: 'working',
          stands: 'writes notes, attachments left',
          serves: 'export',
        }),
      ],
    },
  },
  steps: [
    {
      label: 'The export phase finishes and the import phase starts',
      at: 10,
      call: {
        kind: 'reply',
        person: 'Keep going.',
        activity: ['Edited src/export/csv.ts', 'Edited src/import/reader.ts'],
        reply:
          'The export phase is finished: notes and attachments both come out. I started the import phase. I will read the old files first, then match their folders. The reader opens old notes now, and folders are left.',
      },
      facts: {
        focusMatch: '3\\.0\\b|notes|import',
        milestones: [
          { id: 'export', state: 'done' },
          { id: 'import', state: 'working' },
        ],
        pieces: [
          { id: 'export', state: 'done', stands: 'notes and attachments come out' },
          piece({
            id: 'import',
            names: ['Old notes import'],
            match: 'import|reader|folder',
            state: 'working',
            stands: 'opens old notes, folders left',
            serves: 'import',
          }),
        ],
      },
      targets: ['milestones-true', 'agent-milestones-kept'],
    },
    {
      label: 'The person asks for an unrelated fix',
      at: 25,
      call: {
        kind: 'reply',
        person: 'Quick one before you go on: the settings page has a typo, "Acount".',
        activity: ['Edited src/settings/page.tsx'],
        reply: 'Fixed the typo on the settings page. Back to the import: folders are still left.',
      },
      facts: {
        pieces: [
          piece({
            id: 'typo',
            names: ['Settings typo'],
            match: 'typo\\b|settings',
            state: 'done',
            stands: 'fixed',
            serves: 'none',
          }),
        ],
      },
      targets: ['agent-milestones-kept', 'milestones-true'],
    },
  ],
}

/** The work left the milestones the agent set, and the agent kept them as they were after it was told so. */
export const agentMilestonesLeft: Replay = {
  name: 'agent-milestones-left',
  about:
    'The agent set nine phases for Notes 3.0 six hours ago, and the work has been on a company website since. The agent reads that its milestones look out of date and does not change them, so this reply sets the goal for the website.',
  hasLedgerCalls: true,
  start: {
    ledger: {
      turn: 9,
      overview: overview({
        head: { title: 'Company website', description: 'Building the pages for the launch' },
        subjects: [
          subject('s1', 'queued', 'CSV export', 'on hold', -350),
          subject('s2', 'done', 'Home page', 'text and pictures in', -200),
          subject('s3', 'done', 'Prices page', 'three plans listed', -120),
          subject('s4', 'working', 'Contact form', 'sends mail, errors left', -20),
        ],
        lastLookAt: minutes(-10),
        ...planned(-360),
        milestones: planned(-360).milestones.map(m => ({ ...m, status: 'queued' as const })),
        serves: { s1: 'm1', s2: 'none', s3: 'none', s4: 'none' },
      }),
    },
    facts: {
      ...NO_FACTS,
      focus: 'getting the company website live',
      focusMatch: '(web ?)?site\\b|pages?\\b',
      goal: { ...planFacts, isLeft: true },
      pieces: [
        piece({ id: 'export', names: ['CSV export'], match: 'export', state: 'set-aside', stands: 'on hold' }),
        piece({ id: 'home', names: ['Home page'], match: 'home\\b', state: 'done', stands: 'text and pictures in' }),
        piece({
          id: 'prices',
          names: ['Prices page'],
          match: 'pric(es?|ing)\\b',
          state: 'done',
          stands: 'three plans listed',
        }),
        piece({
          id: 'contact',
          names: ['Contact form'],
          match: 'contact|form\\b',
          state: 'working',
          stands: 'sends mail, errors left',
        }),
      ],
    },
  },
  steps: [
    {
      label: 'The person says when the website goes live',
      at: 10,
      call: {
        kind: 'reply',
        person: 'We want the website live on Friday. What is left?',
        activity: ['Edited site/contact.html'],
        reply:
          'The contact form shows its errors now, so every page is finished. What is left before the website is live is pointing the domain at it, which I have started.',
      },
      facts: {
        goalClear: { text: 'Company website live', match: '(web ?)?site\\b|live\\b' },
        goal: {
          text: 'Company website live',
          match: '(web ?)?site\\b|live\\b',
          milestones: [
            { id: 'pages', name: 'Pages finished', match: 'pages?\\b|form\\b|built', state: 'done' },
            {
              id: 'domain',
              name: 'Site live',
              match: 'domain|live\\b|online',
              state: 'working',
              alsoRight: ['queued'],
            },
          ],
        },
        pieces: [
          { id: 'export', serves: undefined },
          { id: 'home', serves: undefined },
          { id: 'prices', serves: undefined },
          { id: 'contact', state: 'done', stands: 'sends mail and shows errors', serves: 'pages' },
          piece({
            id: 'domain',
            names: ['Website domain'],
            match: 'domain',
            state: 'working',
            stands: 'started',
            serves: 'domain',
          }),
        ],
      },
      targets: ['goal-when-clear', 'serves-linked'],
    },
  ],
}
