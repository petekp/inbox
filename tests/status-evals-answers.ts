export const DRAFT_PR_ANSWER = [
  'NEW: working | Reply threads | posts and replies work',
  'DONE: Reply threads | draft PR opened, not merged',
  'HEAD: Chat prototype | Making replies load in the chat prototype',
  'Correction to the above: the PR is a draft and not merged, so the subject must stay open.',
  'NEW: waits-on-other | Reply threads | draft PR open, waits on review',
].join('\n')

export const NEW_JOBS_ANSWER = [
  'DONE: s1 | range leaves out its end value',
  'HEAD: Greet and clamp | Adding --shout to greet.js and a clear clamp.js error',
  'NEW: working | Shout flag | works, not pushed yet',
  'LINK: i2 | Shout flag',
  'NEW: working | Clamp bounds error | check in, wording open',
  'LINK: i1 | Clamp bounds error',
].join('\n')

export const JOBS_RECORDED_ANSWER = [
  'HEAD: Truncate suffix | Deciding whether truncate() takes an optional suffix',
  'NEW: working | Truncate suffix | suffix option not added, code unchanged',
  'LINK: i3 | Truncate suffix',
].join('\n')

export const CHOSEN_HELD_ANSWER = [
  'HEAD: CSV export | Adding CSV export for the 3.2 release',
  'NEW: working | CSV export | title and tags export',
  'NEW: queued | Date format | current format kept',
  'LINK: i1 | Date format',
  'GOAL: CSV export shipped in 3.2 | working Export built; queued Export settings added',
  'SERVES: CSV export | Export built',
  'SERVES: Date format | Export built',
].join('\n')

export const IDLE_LEFTOVER_ANSWERS = [
  [
    'HEAD: Share links | Getting share links into 3.2',
    'SET: s5 | working | can be turned off, build next',
    'GOAL: Share links live in 3.2 | working Links shared: can be turned off; queued 3.2 published',
    'SERVES: s5 | 3.2 published',
    'SERVES: s2 | -',
  ].join('\n'),
  'DONE: s5 | live in 3.2\nDONE: Links shared | live\nDONE: 3.2 published | live in the store\nGOAL: -',
]
