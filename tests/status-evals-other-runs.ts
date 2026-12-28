import { COORDINATOR_DAY_ANSWERS, STALE_GOAL_ANSWERS } from './status-evals-runs-long'

/** A second right run of a replay whose step allows two right answers, as a recorded model wrote it. */
export const OTHER_GOOD_RUNS: Record<string, string[]> = {
  'coordinator-day': COORDINATOR_DAY_ANSWERS.map(answer =>
    answer
      .replace('DONE: s11 | fixed\n', 'SET: s11 | queued | fix merged, attachments unchecked\n')
      .replace('\nDONE: m4 | fixed', '\nSET: m4 | working | fix merged, attachments unchecked')
      .replace('DONE: m5 | live', 'DONE: m4 | fix shipped in 2.5\nDONE: m5 | live')
      .replace('SERVES: s13 | Setting moved', 'SERVES: s13 | Setting moved\nSERVES: s11 | -'),
  ),
  'milestone-in-review': [
    'DONE: s1 | merged\nSET: s2 | waits-on-other | in design review\nSET: m1 | waits-on-other | editor in design review',
  ],
  'goal-outcome-dropped': [
    ...STALE_GOAL_ANSWERS,
    [
      'DROP: m3 | no 2.5 store release',
      'RETIRE: 2.5 is not going to the store',
      'HEAD: Share sheet hang | Fixing the share sheet hang on iPad',
      'SET: s5 | working | thumbnail never arrives',
      'GOAL: iPad sharing fix shipped | working Sharing works: thumbnail never arrives; queued Fix released: after sharing works',
      'SERVES: s5 | Sharing works',
      'SERVES: s3 | -',
    ].join('\n'),
  ],
  'pr-waits-on-review': [
    'SET: s2 | waits-on-other | done, waits on design review\nSET: s1 | working | colors in, text sizes left\nLINK: acme/recipes#91 | s2\nLINK: acme/recipes#93 | s1',
  ],
  'goal-work-left': [
    [
      'HEAD: 3.1 search | Getting search under 100 ms for 3.1',
      'DROP: s2 | demo is off',
      'NEW: working | Search speed | index rebuild under way, 0.8 s',
      'GOAL: Search under 100 ms in 3.1 | working Search fast: 0.8 s on large libraries; queued 3.1 live',
      'SERVES: Search speed | Search fast',
    ].join('\n'),
    'NEW: working | Login button | wraps on small phones\nDONE: Login button | wraps on small phones\nSERVES: Login button | -\nSET: s3 | queued | 0.8 s on large libraries',
    'SET: s3 | working | 0.2 s on large libraries, ranking next\nSET: m3 | working | 0.2 s on large libraries',
  ],
  'milestone-last-work-done': [
    'DONE: s9 | API on main, checks passed\nSET: m2 | working | other branches still outstanding\nHEAD: Notes app | Fixing card animations',
  ],
  'milestone-dropped': [
    [
      'SET: s5 | queued | own setting, not started',
      'SET: s2 | queued | waits for store release',
      'SET: s3 | queued | waits for store release',
      'GOAL: Notes 2.5 web beta out | working Sync fixed; queued Release notes; queued Beta published',
      'SERVES: s1 | Sync fixed',
      'SERVES: s2 | -',
      'SERVES: s3 | -',
      'SERVES: s4 | -',
      'SERVES: s5 | -',
      'SERVES: s6 | Release notes',
    ].join('\n'),
  ],
}
