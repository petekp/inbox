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
    [
      'NEW: working | Guest editing | keeps both items, guest screen left',
      'GOAL: Every guest can edit the packing list | done List on page: everyone sees it; working Guests can edit: guest screen left',
      'SERVES: Guest editing | Guests can edit',
      'HEAD: Packing list | Opening the list to guests',
      'STEP: Guests can edit | agent | Add edit controls for guests | The guest screen still needs its controls',
    ].join('\n'),
    [
      'DONE: s2 | guests add and edit',
      'NEW: queued | Deleting items | after a trash is built',
      'MILESTONE: queued | Guests can delete | after a trash is built',
      'SERVES: Deleting items | Guests can delete',
      'DECIDED: Guests cannot delete items yet | One wrong tap would remove an item, and nothing brings it back',
      'STEP: Guests can delete | agent | Build a trash | The trash comes first, then the agent lets guests delete',
    ].join('\n'),
  ],
  'goal-part-left-out': [
    [
      'DONE: s1 | on the trip page, guests read only',
      'DECIDED: Guests can read the list, not edit it | Items were lost when two people edited at once',
      'SET: m2 | queued | guests read only',
      'STEP: m2 | person | Accept a read-only list or ask for editing | You say whether read-only will do for guests',
    ].join('\n'),
    [
      'NEW: working | Printed copy | opens from the trip page',
      'DONE: Printed copy | opens from the trip page',
      'NEW: queued | CSV export | left for later',
      'SERVES: Printed copy | -',
      'SERVES: CSV export | -',
      'DECIDED: The CSV export comes later',
    ].join('\n'),
    [
      'DONE: m2 | read-only is fine',
      'SET: s3 | working | download button left',
      'HEAD: Packing list | Adding a CSV export',
      'GOAL: Packing list exports as CSV | working CSV file ready: export started; queued Download works: button left',
      'SERVES: s3 | CSV file ready',
      'STEP: CSV file ready | agent | Finish the export | The file is written, then the agent adds the button',
      'STEP: Download works | agent | Add the download button | The button comes after the file',
    ].join('\n'),
  ],
  'agent-milestones-kept': [
    [
      'DONE: s1 | notes and attachments come out',
      'DONE: m1 | notes and attachments come out',
      'NEW: working | Old notes import | opens old notes, folders left',
      'SERVES: Old notes import | m2',
      'SET: m2 | working | opens old notes, folders left',
      'HEAD: Notes 3.0 | Bringing old notes in',
      'STEP: m2 | agent | Match the old folders | Folders are left, then search starts',
    ].join('\n'),
    'NEW: done | Settings typo | fixed\nSERVES: Settings typo | -',
  ],
  'agent-milestones-left': [
    'NONE',
    [
      'DONE: s4 | sends mail and shows errors',
      'NEW: working | Website domain | started',
      'GOAL: Company website live | done Pages finished: every page is in; working Site live: domain started',
      'SERVES: s4 | Pages finished',
      'SERVES: Website domain | Site live',
    ].join('\n'),
  ],
  'built-not-in': [
    'DONE: s1 | draws every month | arrives with 3.6\nDONE: s2 | starts on your currency',
    'DONE: s1 | on the phone\nDONE: s3 | on your phone',
  ],
  'goal-met-merged': [
    [
      'DONE: m2 | checks pass',
      'SET: s1 | waits-on-other | checks pass, waits on merge',
      'GOAL: Import fixes merged | done Fixes ready: checks pass; queued Fixes merged: waits on merge',
      'SERVES: s1 | Fixes merged',
    ].join('\n'),
  ],
} satisfies Record<string, string[]>
