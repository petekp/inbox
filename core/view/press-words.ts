// What a press reads while the agent works on it, and once its message has arrived, by the press's action.

const WORKING_LABELS: Record<string, string> = {
  explain: 'Explaining…',
  compare: 'Comparing…',
  discuss: 'Discussing…',
  'thread-discuss': 'Discussing…',
  'thread-draft': 'Drafting a reply…',
  'pr-rank-again': 'Ranking…',
  'pr-conflicts': 'Resolving conflicts…',
  'pr-ask-review': 'Asking for a review…',
  'pr-address-all': 'Addressing…',
  'pr-merge': 'Merging…',
  'pr-fix-all': 'Fixing…',
  'pr-merge-order': 'Merging…',
  'pr-merge-first': 'Merging…',
  'thread-address': 'Addressing…',
  'check-fix': 'Fixing…',
  'start-result': 'Starting…',
}

/** What the press of `action` reads while the agent works on it. `text` is the button's label. */
export const workingLabel = (action: string, text: string): string | undefined =>
  action === 'pr-fix-all' && text.startsWith('Address') ? 'Addressing…' : WORKING_LABELS[action]

export const DONE_LABELS: Record<string, (text: string) => string> = {
  address: () => 'Handed off',
  issue: () => 'Asked to file',
  discuss: () => 'Discussed',
  explain: () => 'Explained',
  compare: () => 'Compared',
  dismiss: () => 'Dismissed',
  type: () => 'Replied',
  'thread-address': () => 'Addressed',
  'thread-discuss': () => 'Discussed',
  'thread-draft': () => 'Drafted a reply',
  'pr-conflicts': () => 'Asked to resolve conflicts',
  'pr-ask-review': () => 'Told the agent to ask again',
  'pr-merge': () => 'Asked to merge',
  'pr-merge-order': () => 'Asked to merge',
  'pr-merge-first': () => 'Asked to merge',
  'pr-fix-all': text => (text.startsWith('Address') ? 'Asked to address all' : 'Asked to fix'),
  'pr-address-all': text => text.replace(/^Address\b/, 'Addressed'),
  'check-fix': () => 'Asked to fix',
  'pr-rank-again': () => 'Ranked',
}
