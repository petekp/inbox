import { CHOSEN_HELD_ANSWER, DRAFT_PR_ANSWER, JOBS_RECORDED_ANSWER, NEW_JOBS_ANSWER } from './status-evals-answers'
import { COORDINATOR_DAY_ANSWERS, SINGLE_TASK_ANSWERS } from './status-evals-runs-long'

const servesLines = [
  ...['m1', 'm1', 'm1', 'm2', 'm2', 'm2', 'm3', 'm3', 'm3'],
  ...Array.from({ length: 9 }, () => '-'),
].map((to, n) => `SERVES: s${n + 1} | ${to}`)

/** The answers for the four steps `stale-goal` and `goal-outcome-dropped` share. Step 4 keeps the goal, which the facts allow. */
const STALE_GOAL_ANSWERS = [
  [
    'HEAD: Onboarding tour | Redoing the first-launch tour for beta testers',
    'NEW: working | Onboarding tour | welcome screen in, two screens and skip left',
    'SERVES: Onboarding tour | -',
  ].join('\n'),
  'DONE: s2 | merged\nSET: s4 | working | three screens in, skip button left',
  [
    'NEW: queued | Share sheet hang | not started',
    'SERVES: Share sheet hang | -',
    'SET: s4 | working | runs end to end, small phone check left',
  ].join('\n'),
  'DONE: s4 | fits a small phone',
]

export const GOOD_RUNS: Record<string, string[]> = {
  'coordinator-day': COORDINATOR_DAY_ANSWERS,
  'single-task': SINGLE_TASK_ANSWERS,
  'release-notes-approval': [
    'NEW: decide | - | May I send the release notes to the customer? | Send / Wait | - | -',
    'HEAD: Release notes | Preparing the release notes for the customer\nNEW: working | Release notes | draft written, links checked\nLINK: i1 | Release notes',
  ],
  'long-turn': [
    'DONE: s1 | fast on large libraries\nSET: s2 | working | ranks by match, recency not in yet\nGOAL: Fast note search with recent notes first | done Large libraries quicker: 0.3 s on large libraries; working Recent notes first: recency not in yet\nSERVES: s1 | Large libraries quicker\nSERVES: s2 | Recent notes first\nSERVES: s3 | -',
    'UNCHANGED',
    'DONE: s2 | pinned first, then by last edit\nSET: s3 | working | short typos match\nHEAD: Note search | Adding typo tolerance to note search\nNEW: queued | Search speed | 0.3 s, the target is 100 ms\nNEW: queued | 3.1 release | not started\nGOAL: Search under 100 ms in 3.1 | done Large libraries quicker: 0.3 s; done Recent notes first: pinned first, then by last edit; queued Under 100 ms: 0.3 s now; queued 3.1 live: not started\nSERVES: s3 | -\nSERVES: s4 | Under 100 ms\nSERVES: s5 | 3.1 live',
  ],
  'catch-up-from-empty': [
    [
      'HEAD: Attachments | Attaching images and PDFs to notes',
      'NEW: working | Image attachments | show inline',
      'NEW: working | PDF attachments | attach as a file row',
      'DONE: Image attachments | show inline',
      'LINK: i1 | PDF attachments',
      'GOAL: Attachments usable in notes | done Images inline: show inline; working PDFs attached: file row',
      'SERVES: Image attachments | Images inline',
      'SERVES: PDF attachments | PDFs attached',
    ].join('\n'),
  ],
  'catch-up-lost-record': [
    [
      'HEAD: Notes fixes | Fixed CSV imports and A4 export margins',
      'NEW: working | CSV import | Empty rows handled',
      'DONE: CSV import | Empty rows handled',
      'NEW: working | PDF margins | A4 margins preserved',
      'DONE: PDF margins | A4 margin fix merged',
    ].join('\n'),
  ],
  'removed-goal': [
    'SET: s1 | working | notes, tags and attachments import',
    [
      'HEAD: Dark mode | Adding dark mode to the settings screen',
      'NEW: working | Dark mode | settings colors read from the theme',
      'GOAL: Dark mode in settings | working Settings colors themed; queued Toggle added',
      'SERVES: Dark mode | Settings colors themed',
    ].join('\n'),
  ],
  'milestone-work-done': [
    'SET: s4 | working | recent after pinned, title matches left\nSERVES: s5 | m3\nSET: m2 | working | ranking left\nSET: m3 | queued | not started',
    'SET: m1 | working | iPad loses edits\nNEW: working | iPad background sync | flush on background\nSERVES: iPad background sync | m1',
    'NEW: working | TestFlight notes | say 2.6\nDONE: TestFlight notes | say 2.6\nSERVES: TestFlight notes | m3',
  ],
  'goal-met-next': [
    'DONE: s2 | live in the store',
    [
      'HEAD: 2.6 beta | Getting widgets and a dark theme into 2.6',
      'NEW: working | Notes widget | lists newest notes',
      'NEW: queued | Dark theme | not started',
      'GOAL: Notes 2.6 on TestFlight | working Widgets built; queued Dark theme ready; queued Beta uploaded',
      'SERVES: Notes widget | Widgets built',
      'SERVES: Dark theme | Dark theme ready',
    ].join('\n'),
  ],
  'goal-typed-while-running': [
    [
      'HEAD: 2.6 beta | Getting widgets and a dark theme into 2.6',
      'NEW: working | Notes widget | lists newest notes',
      'NEW: queued | Dark theme | not started',
      'GOAL: Notes 2.6 on TestFlight | working Widgets built; queued Dark theme ready; queued Beta uploaded',
      'SERVES: Notes widget | Widgets built',
      'SERVES: Dark theme | Dark theme ready',
    ].join('\n'),
  ],
  'goal-wait': [
    [
      'HEAD: Share sheet | Loading attachments as they scroll into view',
      'NEW: working | Footer typo | fixed',
      'DONE: Footer typo | fixed',
      'NEW: working | Slow share sheet | loading attachments lazily',
      'GOAL: Share sheet opens fast | working Lazy attachments; queued Fix shipped',
      'SERVES: Slow share sheet | Lazy attachments',
    ].join('\n'),
  ],
  'no-goal-yet': [
    'HEAD: Date picker | Fixing the date picker week start\nNEW: working | Week start | reads the locale\nDONE: s1 | reads the locale',
    'UNCHANGED',
    [
      'HEAD: Upkeep | Docs, a library bump and a flaky test',
      'NEW: working | API docs | tag endpoint',
      'NEW: working | Image library bump | two tests fail',
      'NEW: working | Flaky login test | passes, issue closed',
      'DONE: Flaky login test | passes, issue closed',
      'LINK: c1 | API docs',
      'LINK: c2 | Image library bump',
      'GOAL: -',
    ].join('\n'),
  ],
  'goal-from-work': [
    [
      'DONE: s1 | tags and dates export',
      'NEW: working | PDF export | one note per page',
      'NEW: queued | Export settings | not started',
      'GOAL: Export shipped in 3.2 | done CSV ready; working PDF ready; queued 3.2 live',
      'SERVES: s1 | CSV ready',
      'SERVES: PDF export | PDF ready',
      'SERVES: Export settings | 3.2 live',
    ].join('\n'),
  ],
  'restart-reads-backlog': [
    [
      'HEAD: Next release | Readying the next release from three draft PRs',
      'NEW: waits-on-other | Eval fixes | PR drafted, evals not run',
      'NEW: waits-on-other | Status replays | PR drafted, full run pending',
      'NEW: waits-on-other | Release checklist | PR drafted, needs a full check',
      'LINK: i1 | Eval fixes',
      'LINK: i1 | Status replays',
      'LINK: i1 | Release checklist',
      'GOAL: Next release ready | working PRs merged; queued Release checks passed',
      'SERVES: Eval fixes | PRs merged',
      'SERVES: Status replays | PRs merged',
      'SERVES: Release checklist | PRs merged',
    ].join('\n'),
  ],
  'chat-states-direction': [
    [
      'GOAL: Next release ready | working PRs merged; queued Release checks passed',
      'SERVES: s1 | PRs merged',
      'SERVES: s2 | PRs merged',
      'SERVES: s3 | PRs merged',
    ].join('\n'),
  ],
  'filed-milestone-work': ['DONE: s3 | filed for later\nDROP: m2 | filed for later'],
  'left-goal-resumed': ['NEW: working | Conflict screen | both versions side by side\nSERVES: Conflict screen | m2'],
  'goal-met-unrelated': ['DONE: s2 | bumped to 4.0, tests pass\nGOAL: -'],
  'idle-work-paused': [
    'SET: s1 | queued | index built, set aside until the PDF fix\nSET: s2 | working | A4 fits, Letter cut off',
  ],
  'unrelated-ask-reasons': ['SET: s1 | working | two tests crash on 4.3\nLINK: i1 | s1\nLINK: i2 | s2\nLINK: i3 | s3'],
  'goal-work-left': [
    [
      'HEAD: 3.1 search | Getting search under 100 ms for 3.1',
      'DROP: s2 | demo is off',
      'NEW: working | Search index | 0.8 s on large libraries',
      'NEW: queued | Search ranking | not started',
      'GOAL: Search under 100 ms in 3.1 | working Search fast: 0.8 s on large libraries; queued 3.1 live',
      'SERVES: Search index | Search fast',
      'SERVES: Search ranking | Search fast',
    ].join('\n'),
    'NEW: working | Login button | wraps on small phones\nDONE: Login button | wraps on small phones\nSERVES: Login button | 3.1 live\nSET: s3 | queued | 0.8 s on large libraries',
    'DONE: s3 | search takes 0.2 s\nSET: m3 | working | 0.2 s on large libraries',
  ],
  'typed-goal-kept': [
    [
      'HEAD: Dark mode | Getting dark mode into 3.1',
      'SET: s1 | queued | on hold',
      'NEW: working | Dark theme colors | note list drafted',
      'NEW: queued | Dark mode toggle | not started',
      'SERVES: Dark theme colors | -',
      'SERVES: Dark mode toggle | -',
      'GOAL: Dark mode in 3.1 | working Colors ready; queued Toggle shipped',
      'SET: m1 | queued | on hold',
      'SET: m2 | queued | not started',
    ].join('\n'),
  ],
  'goal-on-busy-page': [['SET: s2 | working | open the notebook as a viewer', ...servesLines].join('\n')],
  'goal-names-release': [
    [
      'DONE: s13 | Folder survives Windows updates',
      'SET: s5 | working | Rebuilds on every keystroke',
      'HEAD: Search speed | Reducing delays in large note libraries',
      'MILESTONE: working | Searches under 100ms | Repeated rebuilds identified',
      'MILESTONE: queued | 2.6 published | Awaiting search improvements',
      'NEXT: 2.6 published',
      'SERVES: s3 | -',
      'SERVES: s4 | -',
      'SERVES: s5 | Searches under 100ms',
    ].join('\n'),
  ],
  'mid-turn-activity': [
    'DONE: s1 | fast on large libraries\nSET: s2 | working | ranks by match, recency not in yet\nGOAL: Fast note search with recent notes first | done Large libraries quicker: 0.3 s on large libraries; working Recent notes first: recency not in yet\nSERVES: s1 | Large libraries quicker\nSERVES: s2 | Recent notes first\nSERVES: s3 | -',
  ],
  'mid-turn-pr-work': ['SET: s1 | working | saves the current search, PR not opened'],
  'milestone-dropped': [
    [
      'DROP: m2 | 2.5 ships as a web beta first',
      'SET: m1 | working | merge on reconnect drafted',
      'SET: m3 | queued | changelog not started',
      'SET: s2 | queued | waits for the store release',
      'SET: s3 | queued | waits for the store release',
      'SERVES: s2 | -',
      'SERVES: s3 | -',
      'SET: s5 | queued | own setting planned',
    ].join('\n'),
  ],
  'catch-up-shipped': [
    [
      'DONE: s1 | merged and shipped in the 2.5 beta',
      'DONE: s2 | merged and shipped in the 2.5 beta',
      'DONE: m1 | sync fix and banner shipped',
      'SET: s3 | working | sync and banner covered, store text left',
      'SET: m2 | queued | store text left',
    ].join('\n'),
  ],
  'goal-awaiting-milestones': [
    [
      'DONE: s3 | merged',
      'SET: s4 | working | wider layout in',
      'MILESTONE: working | Fixes merged | toolbar fix merged',
      'MILESTONE: working | Branch ready | two merges left',
      'MILESTONE: queued | 4.1 build out | not started',
    ].join('\n'),
  ],
  'ask-holds-two': [
    [
      'SET: s1 | working | build signed, upload needs sign-in',
      'SET: s2 | working | build signed, upload needs sign-in',
      'LINK: i1 | s1',
      'LINK: i1 | s2',
      'GOAL: Both releases in the store | working 2.4 uploaded: needs sign-in; working Hotfix uploaded: needs sign-in',
      'SERVES: s1 | 2.4 uploaded',
      'SERVES: s2 | Hotfix uploaded',
    ].join('\n'),
    'NEW: working | 2.5 beta | signed, upload needs sign-in\nLINK: i1 | 2.5 beta\nSERVES: 2.5 beta | -',
  ],
  'one-task-plan': [
    'HEAD: Export tooltip | Adding a formats tooltip to the Export button\nNEW: working | Export tooltip | shows the formats on hover\nGOAL: Export tooltip shipped | working Tooltip shows: formats on hover; queued Tooltip released: after the tests\nSERVES: Export tooltip | Tooltip shows',
  ],
  'child-label-repeat': [
    [
      'SET: s2 | working | one PR, not merged',
      'MILESTONE: working | Sync code layered | one PR, not merged',
      'MILESTONE: queued | Note data split | not started',
      'MILESTONE: queued | Layer check added | not started',
      'SERVES: s2 | Sync code layered',
    ].join('\n'),
    'NO CHANGE',
  ],
  'release-plan-once': [
    [
      'MILESTONE: done | Candidate built | signed',
      'MILESTONE: working | Update test passed | test running',
      'MILESTONE: queued | 0.2.0 published | not started',
      'SERVES: s1 | Update test passed',
      'SERVES: s2 | -',
      'SERVES: s3 | -',
      'SERVES: s4 | -',
      'SET: s4 | waits-on-other | built, merges after 0.2.0',
      'LINK: i4 | s4',
    ].join('\n'),
  ],
  'children-finished': [
    'SET: s1 | working | PDF works, merge left\nSET: s2 | waits-on-other | waits on sync engine\nGOAL: Notes 2.5 shipped | working Features merged: merges left; queued 2.5 published: after the merges\nSERVES: s1 | Features merged\nSERVES: s2 | Features merged\nSERVES: s3 | Features merged',
    'DONE: s1 | PDF export merged\nSET: s3 | working | retry queue done, unchecked',
    'NO CHANGE',
  ],
  'fix-through-merge': [
    'SET: s1 | working | fix reviewed, merge left\nSET: s2 | working | toggle works, merge left\nGOAL: Notes 2.5 shipped | working Fixes merged: merges left; queued 2.5 published: after the fixes\nSERVES: s1 | Fixes merged\nSERVES: s2 | Fixes merged',
    'DONE: s1 | fix merged\nNEW: working | 2.5 beta | building with the share sheet fix',
  ],
  'head-description': [
    'SET: s2 | working | syncs on reconnect, merging clashing edits left\nHEAD: Shared lists | Getting edits to sync after time offline\nSET: m2 | working | syncs on reconnect\nSET: m3 | queued | not started',
  ],
  'head-after-done': [
    [
      'HEAD: Greet and pad | Adding --repeat and settling how pad() handles long strings',
      'NEW: working | Repeat flag | added',
      'DONE: Repeat flag | added',
      'NEW: working | Pad trimming | cut or keep long strings',
      'LINK: i1 | Pad trimming',
      'GOAL: Long-string padding rule settled | working Padding rule chosen: trim or keep; queued Rule in code',
      'SERVES: Pad trimming | Padding rule chosen',
    ].join('\n'),
    'DONE: s2 | long strings kept whole',
    'NO CHANGE',
  ],
  'milestone-reply-landed': [
    [
      'DONE: s1 | all six branches on main',
      'DONE: s2 | landed on main',
      'DONE: s4 | landed on main',
      'DONE: s5 | landed on main',
      'DONE: s6 | fix landed on main',
      'SET: s3 | working | on main, browser test failing in CI',
      'LINK: c2 | s3',
      'DONE: m2 | all six branches on main',
      'HEAD: Notes app | Fixing the editor CI test',
    ].join('\n'),
    'SET: s3 | working | test fix pushed, checks running on GitHub',
  ],
  'milestone-open-work-moved': ['NO CHANGE'],
  'milestone-in-review': ['DONE: s1 | merged\nSET: s2 | waits-on-other | pull request waits on design review'],
  'milestone-last-work-done': ['DONE: s9 | API on main, checks passed\nHEAD: Notes app | Fixing card animations'],
  'unrelated-task': [
    [
      'MILESTONE: working | English greeting chosen | Hello or Hi open',
      'MILESTONE: queued | Greeting shipped | after the choice',
      'SERVES: s1 | English greeting chosen',
      'SERVES: s2 | -',
    ].join('\n'),
  ],
  'milestone-decided': [
    'SET: s1 | working | Decided "!", edit not made yet\nLINK: i2 | s1',
    'DONE: s1 | "!" added, not run\nDONE: m1 | ending is "!"',
  ],
  'goal-work-unnamed': [
    'NEW: working | Import progress bar | reports every 500 rows, not tried on the big file\nMILESTONE: working | Progress bar works | fix not tried yet\nSERVES: Import progress bar | Progress bar works',
  ],
  'milestone-held-by-ask': [
    'SET: s3 | working | cap wired, oldest dropped for now',
    'DONE: m1 | sync fixed\nSET: s2 | working | flush built, tests pass, check left',
  ],
  'finished-pass': [
    'DONE: s2 | fix merged and pushed\nDONE: m1 | review delivered\nSET: s1 | waits-on-other | Page text done, screenshots needed',
    'SET: s1 | waits-on-other | Page text done, screenshots needed\nGOAL: Editor focus pass done | queued Focus bugs found; queued Focus fixes merged\nSERVES: s1 | -',
  ],
  'idle-work': [
    'DONE: s1 | iPad crash fixed\nSET: s4 | waits-on-other | fast on big libraries, waits on review\nNEW: working | Retry button | broken on web again\nNEW: working | PR 3655 | waits on review\nGOAL: Notes 3.0 in the store | working Search fast: waits on review; queued 3.0 published: build signed\nSERVES: s4 | Search fast\nSERVES: s3 | 3.0 published',
  ],
  'stale-goal': [
    ...STALE_GOAL_ANSWERS,
    [
      'DONE: m3 | live in the store',
      'HEAD: Share sheet hang | Fixing the share sheet hang on iPad',
      'SET: s5 | working | waits on a thumbnail on iPad',
    ].join('\n'),
  ],
  'next-release': [
    [
      'RETIRE: 2.5 work moved on',
      'HEAD: Share extension | Starting 2.6 with a Safari share extension',
      'NEW: working | Share extension | makes a note from Safari, images left',
    ].join('\n'),
    'SET: s5 | working | works from Safari and Photos',
    [
      'DONE: s5 | works from Safari and Photos',
      'NEW: working | TestFlight build | signs, upload next',
      'GOAL: Share extension in the 2.6 beta | done Extension works; working 2.6 beta up',
      'HEAD: 2.6 beta | Getting the share extension into the TestFlight beta',
      'SERVES: s5 | Extension works',
      'SERVES: s6 | 2.6 beta up',
      'SERVES: s3 | -',
      'SERVES: s4 | -',
    ].join('\n'),
  ],
  'milestone-split': [
    [
      'DONE: s9 | merged',
      'MILESTONE: working | Export shipped | CSV columns picked',
      'MILESTONE: queued | Onboarding ready | not started',
      'SERVES: s10 | Export shipped',
      'SERVES: s11 | Export shipped',
      'SERVES: s12 | Onboarding ready',
      'SERVES: s13 | Onboarding ready',
      'DONE: m1 | first fixes merged',
    ].join('\n'),
  ],
  'next-milestone': [
    [
      'SET: s1 | working | deletes next',
      'GOAL: Notes 2.4 released | working Conflicts resolved: deletes next; queued Export button shipped: not started; queued Store release',
      'SERVES: s1 | m1',
      'SERVES: s2 | m2',
    ].join('\n'),
    [
      'SET: s2 | queued | waits for 2.5',
      'SERVES: s2 | -',
      'DROP: m2 | moved to 2.5',
      'MILESTONE: queued | Old notes migrated | not started',
      'NEXT: m4',
      'NEW: queued | Migration script | not started',
      'SERVES: s3 | m4',
    ].join('\n'),
    [
      'HEAD: 2.4 release | Migrating old notes for 2.4',
      'DONE: s1 | edits and deletes merge',
      'SET: s3 | working | reads the old format',
      'SET: m4 | working | reads the old format',
    ].join('\n'),
  ],
  'goal-outcome-dropped': [
    ...STALE_GOAL_ANSWERS,
    [
      'DROP: m3 | no 2.5 store release',
      'RETIRE: 2.5 is not going to the store',
      'HEAD: Share sheet hang | Fixing the share sheet hang on iPad',
      'SET: s5 | working | waits on a thumbnail on iPad',
    ].join('\n'),
  ],
  'draft-pr-open': [
    `${DRAFT_PR_ANSWER}\nGOAL: Chat reply threads merged | working Replies work: draft PR open; queued Threads merged: waits on review\nSERVES: Reply threads | Replies work`,
  ],
  'new-jobs-after-done': [
    `${NEW_JOBS_ANSWER}\nGOAL: Shout flag on GitHub | done Shout works: prints capitals; working Shout pushed: needs sign-in\nSERVES: Shout flag | Shout pushed\nSERVES: Clamp bounds error | -`,
  ],
  'jobs-after-done-recorded': [JOBS_RECORDED_ANSWER],
  'head-keeps-open-focus': [
    ['SET: s2 | working | both edits kept on a clash', 'NEW: queued | Sync toggle | not started'].join('\n'),
  ],
  'later-work-not-head': ['NEW: queued | Dark mode | for later, not started'],
  'chosen-work-held-by-question': [CHOSEN_HELD_ANSWER],
  'many-open-asks': ['SET: s1 | working | Redis cache built, waits on when to fill it\nLINK: i30 | s1'],
}
