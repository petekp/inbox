import { emptySession } from '../core/view/session-files'
import type { Case } from './case'
import { openIds } from './agent'
import { demo, herdr, only } from './seed-cases'

const replyThenClose = herdr(demo, [
  { is: 'wait', ms: 400 },
  { is: 'click', on: 'row', n: 0, label: 'd14' },
  { is: 'wait', ms: 400 },
  { is: 'click', on: 'button', n: 0, label: 'Reply' },
  { is: 'wait', ms: 300 },
  { is: 'close', n: openIds(demo).indexOf('d14'), answer: 'No' },
])

/** Fixed cases from bugs the Herdr look showed when the agent closes a row the person is acting on. */
export const CLOSE_SEEDS: {
  name: string
  issue: number
  isOpen: boolean
  rule: string
  detail?: string
  case: Case
}[] = [
  {
    name: 'closing a finding while its reply field and controls are fading in',
    issue: 1303,
    isOpen: false,
    rule: 'close-rise',
    case: {
      ...herdr(
        {
          ...demo,
          ledger: { ...demo.ledger, items: [], findings: demo.ledger.findings.filter(f => f.id === 'd23'), closed: [] },
        },
        [
          { is: 'click', on: 'tab', n: 0, label: 'find' },
          { is: 'key', key: 'a' },
          { is: 'wait', ms: 144 },
          { is: 'wait', ms: 66 },
          { is: 'wait', ms: 55 },
          { is: 'click', on: 'button', n: 0, label: 'Reply' },
        ],
      ),
      takeAfterMs: 600,
      outcomes: { deliver: ['accepted'], isHeldUntilRun: true, performFails: [true] },
    },
  },
  {
    name: 'the agent answering a selected question just after Reply, in a narrow pane',
    rule: 'cut',
    detail: 'status above d15',
    issue: 1285,
    isOpen: false,
    case: {
      ...herdr(only(['d15', 'd16', 'd17', 'd18'], ['acme/visor#21']), [
        { is: 'close', n: 2, reason: 'לשנות את שם הדף' },
        { is: 'close', n: 8, reason: '├─ └─ │' },
        { is: 'click', on: 'row', n: 4 },
        { is: 'wait', ms: 1431 },
        { is: 'click', on: 'row', n: 6 },
        { is: 'click', on: 'button', n: 3 },
        { is: 'close', n: 2, answer: 'No' },
      ]),
      takeAfterMs: 600,
      width: 26,
    },
  },
  {
    name: 'the agent closing a question 100 ms after w opens it',
    rule: 'vanish',
    detail: 'in i25',
    issue: 1287,
    isOpen: false,
    case: {
      ...herdr(only([]), [
        {
          is: 'record',
          args: {
            kind: 'question',
            ask: `https://example.com/${'path/'.repeat(13)}`,
            options: ['◆ ◇ ● ○'],
            context: '',
            option_notes: [],
            steps: [],
          },
        },
        { is: 'key', key: 'w' },
        { is: 'wait', ms: 100 },
        { is: 'close', n: 0, answer: 'ok' },
      ]),
      takeAfterMs: null,
    },
  },
  {
    name: 'the Send of a Reply field whose question the agent closes',
    rule: 'jump',
    detail: 'button d14 send',
    issue: 1289,
    isOpen: false,
    case: replyThenClose,
  },
  {
    name: "a Reply field's Cancel when the agent closes its question",
    rule: 'swap-in-place',
    detail: '"Cancel"',
    issue: 1293,
    isOpen: false,
    case: replyThenClose,
  },
  {
    name: 'Send soon after the agent closes the row being replied to, read for a status swap',
    rule: 'swap-in-place',
    detail: '"Sending reply: n"',
    issue: 1291,
    isOpen: false,
    case: herdr(only(['d13']), [
      { is: 'click', on: 'button', n: 2, label: 'Reply' },
      { is: 'key', key: 'n' },
      { is: 'close', n: 0, reason: 'Fix the flaky test' },
      { is: 'wait', ms: 50 },
      { is: 'click', on: 'button', n: 0, label: 'Send' },
    ]),
  },
  {
    name: 'an age kept on an unselected row after Undo until the agent settles it',
    issue: 1294,
    isOpen: false,
    rule: 'close-rise',
    detail: '"12m" in d13',
    case: herdr(only(['d11', 'd13']), [
      { is: 'click', on: 'button', n: 0, label: 'Pinch' },
      { is: 'wait', ms: 1015 },
      { is: 'click', on: 'button', n: 0, label: 'No' },
      { is: 'wait', ms: 180 },
      { is: 'key', key: 'u' },
      { is: 'click', on: 'button', n: 0, label: 'd11 undo' },
      { is: 'wait', ms: 178 },
      { is: 'close', n: 1, answer: 'No' },
    ]),
  },
  {
    name: 'the agent closing a finding after Fix removes its settled label and Undo',
    issue: 1294,
    isOpen: false,
    rule: 'vanish',
    detail: 'the button "Undo" in f1',
    case: {
      ...herdr(emptySession(), [
        { is: 'record', args: { kind: 'finding', finding_kind: 'issue', title: 'Flaky test', detail: 'Investigate' } },
        { is: 'click', on: 'button', n: 0, label: 'Fix' },
        { is: 'wait', ms: 197 },
        { is: 'close', n: 0, answer: 'Trailing' },
      ]),
      takeAfterMs: 20,
      lateMs: 160,
      width: 40,
      outcomes: { deliver: ['accepted'], isHeldUntilRun: true, performFails: [false] },
    },
  },
]
