/** A second right run of a replay whose step allows two right answers, as a recorded model wrote it. */
export const OTHER_GOOD_RUNS: Record<string, string[]> = {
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
