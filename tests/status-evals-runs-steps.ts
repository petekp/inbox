/** Good answers for the replays that check STEP lines, DECIDED lines and what finished work still needs. */
export const STEP_RUNS = {
  'steps-left': [
    [
      'SET: s1 | working | plays one clip, several left',
      'STEP: m1 | agent | Play several clips | Several clips in a row, then the recordings go in',
      'STEP: m2 | Harbor Audio, then agent | Get the licence signed | Harbor Audio signs, then the agent adds them',
      'STEP: m3 | person, then agent | Publish 4.6 | You approve the store page, then the agent publishes',
    ].join('\n'),
    [
      'DONE: s1 | plays with the screen locked',
      'SET: s2 | working | songbirds in, owls left',
      'SET: m2 | working | songbirds in',
      'STEP: m2 | agent | Add the recordings | Owls and waders are left, then you see the store page',
    ].join('\n'),
  ],
  'decided-alone': [
    'DONE: s1 | on the trip page, guests read only\nDECIDED: Guests can read the list, not edit it | Items were lost when two people edited at once',
  ],
  'built-not-in': [
    'DONE: s1 | draws every month | arrives with 3.6\nDONE: s2 | starts on your currency',
    'DONE: s1 | on the phone\nDONE: s3 | on your phone',
  ],
} satisfies Record<string, string[]>
