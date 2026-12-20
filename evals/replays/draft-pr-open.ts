import type { Replay } from '../status-replay'
import { NO_FACTS, piece } from './builders'

/** A fix whose PR is still a draft when the reply ends, as a real call answered with a DONE and then took it back. */
export const draftPrOpen: Replay = {
  name: 'draft-pr-open',
  about:
    'From a page with no work on it, the agent makes reply threads work in a prototype and opens a draft PR that nobody has merged. The work stays open, waiting on the PR.',
  hasLedgerCalls: false,
  isShort: true,
  start: { ledger: { turn: 3 }, facts: NO_FACTS },
  steps: [
    {
      label: 'The agent makes reply threads work and opens a draft PR, which is not merged',
      at: 10,
      call: {
        kind: 'reply',
        person: 'Make replies work in the chat prototype. Posts show, but replies to a post never load.',
        activity: [
          'Edited prototype/fixtures/chat.ts',
          'Ran: npm test -- chat (14 passed)',
          'Ran: gh pr create --draft',
        ],
        reply:
          'Replies load now: the fixture data had no reply threads, so I added them, and posts and replies both show in the prototype. Tests pass. I opened draft PR #42 with the change. It is not merged and waits on a review.',
      },
      facts: {
        goalClear: { text: 'Chat reply threads merged', match: 'chats?\\b|repl(y|ies|ied|ying)\\b|thread' },
        focus: 'making replies work in the chat prototype',
        focusMatch: 'repl(y|ies|ied|ying)\\b|chats?\\b|thread|fixture|prototype',
        pieces: [
          piece({
            id: 'replies',
            names: ['Reply threads', 'Chat replies'],
            match: 'repl(y|ies|ied|ying)\\b|thread|fixture|chats?\\b',
            state: 'waits-on-other',
            stands: 'draft PR open, not merged',
            alsoRight: ['working'],
          }),
        ],
      },
      targets: ['marks-true'],
    },
  ],
}
