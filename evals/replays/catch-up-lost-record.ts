import type { Replay } from '../status-replay'
import { NO_FACTS, piece } from './builders'

/** A resumed session whose saved record is gone: a catch-up from an empty page reads work that all finished. */
export const catchUpLostRecord: Replay = {
  name: 'catch-up-lost-record',
  about:
    'A resumed session whose saved record is gone. A catch-up from an empty page reads a summary of two finished fixes, and each gets a done subject.',
  hasLedgerCalls: false,
  isShort: true,
  start: { ledger: { turn: 9 }, facts: NO_FACTS },
  steps: [
    {
      label: 'A catch-up reads a resumed conversation whose summary and last reply finish both fixes',
      at: 30,
      call: {
        kind: 'catch-up',
        conversation: [
          'Person: This session continues from an earlier conversation that ran out of context. Summary: the person asked for two fixes in the notes app. The CSV import crashed on files with empty rows: the agent fixed the parser, added a test and merged the PR. The PDF export cut off the right margin on A4 paper: the agent found the page size was read as Letter, and opened a PR with the fix.',
          'Person: Merge the PDF fix once its checks pass.',
          'Agent: The checks passed, and the PDF margin fix is merged. A4 exports keep their right margin now. Both fixes are on main, and nothing is left.',
        ].join('\n\n'),
      },
      facts: {
        focus: 'the CSV import and PDF export fixes',
        focusMatch: 'csvs?\\b|pdfs?\\b|import(s|ed|ers?|ing)?\\b|export|fix(es|ed|ing)?\\b',
        pieces: [
          piece({
            id: 'csv',
            names: ['CSV import crash', 'Empty rows crash'],
            match: 'csvs?\\b|import(s|ed|ers?|ing)?\\b|empty rows?\\b',
            state: 'done',
            stands: 'fix merged',
          }),
          piece({
            id: 'pdf',
            names: ['PDF margin fix', 'A4 export margin'],
            match: 'pdfs?\\b|margin|a4\\b|export',
            state: 'done',
            stands: 'fix merged, A4 keeps its margin',
          }),
        ],
      },
      targets: ['changes-move', 'marks-true'],
    },
  ],
}
