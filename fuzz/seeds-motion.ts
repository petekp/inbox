import { MAX_OPTIONS } from '../core/domain/field-limits'
import { emptySession } from '../core/view/session-files'
import type { Case } from './case'
import { demo, herdr, only } from './seed-cases'

const PRS = ['acme/visor#31', 'acme/visor#29', 'acme/visor#33']
const SUPER = 'Supercalifragilisticexpialidocious'

/** The demo session with only d16 open, its closed rows and its PRs. */
const d16Only: Case['session'] = {
  ...demo,
  ledger: { ...demo.ledger, items: demo.ledger.items.filter(i => i.id === 'd16'), findings: [] },
}

/**
 * Remove on the Status goal, then a Status answer that drops a subject and sets a new head `waitMs` later, while the
 * host takes the press 600 ms after it.
 */
const statusAfterRemove = (waitMs: number): Case => ({
  ...herdr(only([]), [
    { is: 'key', key: 'left' },
    { is: 'click', on: 'button', n: 1, label: 'Remove' },
    { is: 'wait', ms: waitMs },
    {
      is: 'status',
      lines: [
        'DROP: Flaky test | ',
        'HEAD: ❤️ heart Run npm login to authenticate with the npm registry | Fix the flaky test',
        'MILESTONE: done | Yes | No',
      ],
    },
  ]),
  takeAfterMs: 600,
  width: 140,
})

/** A question that comes, then closes as `j` selects the next row `waitMs` later, while it still enters. */
const closesWhileEntering = (waitMs: number) =>
  herdr(emptySession(), [
    { is: 'click', on: 'row', n: 5 },
    {
      is: 'record',
      args: {
        kind: 'question',
        ask: 'S',
        options: ['half \u001b[1'],
        rec: '',
        why: '',
        context: '',
        option_notes: [],
      },
    },
    {
      is: 'record',
      args: {
        kind: 'question',
        ask: 'F',
        options: [
          '\n\nleading newlines',
          'Fix the flaky test',
          'No',
          'Fix the flaky test',
          SUPER + 'Supercalifragilisticexpial',
        ],
        rec: 'No',
        why: SUPER.repeat(3) + 'Supercalifragilist',
        context: 'Fix the flaky test',
        steps: ['npm test'],
      },
    },
    { is: 'wait', ms: waitMs },
    { is: 'key', key: 'j' },
  ])

/** A question with seven options and notes, whose "All 7 options" unfolds four more. */
const UNFOLDED = {
  kind: 'question' as const,
  ask: 'R',
  options: [
    '> quote zero​width​spaces',
    'Yes',
    '✓ Done · Undo … ↵ ❯ `code` and **bold**',
    'No',
    'Decide whether the background sync should retry on every net',
    'Not now',
    'Yes, later',
  ],
  option_notes: [
    'Yes',
    '\u001b]8;;https://x\u0007link\u001b]8;;\u0007',
    '# Heading \n\nleading newlines',
    '✓ Done · Undo … ↵ ❯',
    '├─ └─ │',
    '◆ ◇ ● ○',
    '',
  ],
  design_choice: true,
}

/** Seeds for blocks whose boxes and fades move out of step as a block moves, closes or changes form. */
export const MOTION_SEEDS: {
  name: string
  issue: number
  isOpen: boolean
  rule: string
  detail?: string
  case: Case
}[] = [
  {
    name: 'a PR merged while the PRs tab shows it',
    rule: 'motion-id',
    detail: 'fit status pr:acme/visor#31 became',
    issue: 1154,
    isOpen: false,
    case: {
      ...herdr(only([], PRS), [
        { is: 'click', on: 'tab', n: 7, label: 'prs' },
        { is: 'prs', n: 0, change: 'merged' },
      ]),
      takeAfterMs: 2000,
    },
  },
  {
    name: 'a PR closed after left from the Status tab',
    rule: 'motion-id',
    detail: 'fit status pr:acme/visor#31 became',
    issue: 1154,
    isOpen: false,
    case: {
      ...herdr(only([], PRS), [
        { is: 'click', on: 'tab', n: 0 },
        { is: 'key', key: 'left' },
        { is: 'prs', n: 0, change: 'closed' },
      ]),
      takeAfterMs: 600,
    },
  },
  {
    name: 'a question that closes while it still enters',
    rule: 'cut',
    detail: 'in its box panel i1',
    issue: 1155,
    isOpen: false,
    case: { ...closesWhileEntering(392), takeAfterMs: 2000, width: 40 },
  },
  {
    name: 'a question that closes as its content starts to fade in',
    rule: 'close-rise',
    detail: '"Reply" in i1',
    issue: 1163,
    isOpen: false,
    case: { ...closesWhileEntering(420), takeAfterMs: 2000, width: 40 },
  },
  {
    name: 'a question dismissed while it still enters',
    rule: 'close-rise',
    detail: '"Reply" in i1',
    issue: 1167,
    isOpen: false,
    case: {
      ...herdr(emptySession(), [
        { is: 'wait', ms: 41 },
        {
          is: 'record',
          args: {
            kind: 'question',
            ask: 'Yes',
            options: ['👩‍👩‍👧‍👦 family', 'No', 'Ship it', SUPER + 'Supercalifragilisticexpial', '├─ └─ │'],
            rec: 'Ship it',
            why: '❤️ heart',
            context: 'Rename the settings page',
          },
        },
        { is: 'wait', ms: 498 },
        { is: 'key', key: 'x' },
      ]),
      takeAfterMs: 200,
      width: 60,
    },
  },
  {
    name: 'a question dismissed after its entering state ends, while its content still fades in',
    rule: 'close-rise',
    detail: '"Reply" in i1',
    issue: 1167,
    isOpen: false,
    case: {
      ...herdr(emptySession(), [
        { is: 'wait', ms: 41 },
        {
          is: 'record',
          args: {
            kind: 'question',
            ask: 'Yes',
            options: ['👩‍👩‍👧‍👦 family', 'No', 'Ship it', SUPER + 'Supercalifragilisticexpial', '├─ └─ │'],
            rec: 'Ship it',
            why: '❤️ heart',
            context: 'Rename the settings page',
          },
        },
        { is: 'wait', ms: 540 },
        { is: 'key', key: 'x' },
      ]),
      takeAfterMs: 200,
      width: 60,
    },
  },
  {
    name: 'a question answered before its content fades in, in a narrow pane',
    rule: 'close-rise',
    detail: '"Ship it (recommended)" in i2',
    issue: 1167,
    isOpen: false,
    case: {
      ...herdr(emptySession(), [
        { is: 'key', key: 'w' },
        {
          is: 'record',
          args: { kind: 'finding', finding_kind: 'opportunity', title: '❤️ heart', detail: '  padded   ❤️ heart' },
        },
        {
          is: 'record',
          args: {
            kind: 'question',
            ask: 'Rename the settings page',
            options: ['Ship it', 'Rename the settings page', 'Ship it', 'Fix the flaky test', 'No'],
            rec: 'Ship it',
            why: 'Rename the settings page',
            steps: ['npm test'],
          },
        },
        { is: 'wait', ms: 432 },
        { is: 'click', on: 'button', n: 1 },
      ]),
      takeAfterMs: null,
      width: 24,
    },
  },
  {
    name: 'Reply just after an Open key press on a row that opened as another closed',
    rule: 'cut',
    detail: 'in its box status i1',
    issue: 1156,
    isOpen: false,
    case: {
      ...herdr(emptySession(), [
        {
          is: 'record',
          args: {
            kind: 'question',
            ask: 'Rename the settings page?',
            options: [
              ...Array.from({ length: MAX_OPTIONS - 1 }, (_, i) => `Option ${i + 1}`),
              '設定画面の名前を変更しますか',
            ],
            steps: ['https://example.com/a', '/repo/README.md'],
          },
        },
        { is: 'record', args: { kind: 'task', ask: 'No', steps: ['/repo/x', 'git push', 'https://example.com'] } },
        { is: 'click', on: 'row', n: 0, label: 'i2' },
        { is: 'wait', ms: 303 },
        { is: 'close', n: 7, answer: 'Done' },
        { is: 'wait', ms: 960 },
        { is: 'key', key: 'g' },
        { is: 'click', on: 'button', n: 7, label: 'Reply' },
      ]),
      width: 24,
    },
  },
  {
    name: 'Reply just after an Open key press on a row that opened as another closed, as the host takes the Open late',
    rule: 'fade-drop',
    detail: '"✓ Opened https://example.com/a"',
    issue: 1165,
    isOpen: false,
    case: {
      ...herdr(emptySession(), [
        {
          is: 'record',
          args: {
            kind: 'question',
            ask: 'Rename the settings page?',
            options: [
              ...Array.from({ length: MAX_OPTIONS - 1 }, (_, i) => `Option ${i + 1}`),
              '設定画面の名前を変更しますか',
            ],
            steps: ['https://example.com/a', '/repo/README.md'],
          },
        },
        { is: 'record', args: { kind: 'task', ask: 'No', steps: ['/repo/x', 'git push', 'https://example.com'] } },
        { is: 'click', on: 'row', n: 0, label: 'i2' },
        { is: 'wait', ms: 303 },
        { is: 'close', n: 7, answer: 'Done' },
        { is: 'wait', ms: 960 },
        { is: 'key', key: 'g' },
        { is: 'click', on: 'button', n: 7, label: 'Reply' },
      ]),
      takeAfterMs: 600,
      width: 24,
    },
  },
  {
    name: 'a Status answer with a new head after Remove on the Status goal',
    rule: 'cut',
    detail: 'in its box box head',
    issue: 1157,
    isOpen: false,
    case: statusAfterRemove(1200),
  },
  {
    name: 'a Status answer that lands in the frame the host takes Remove on the Status goal',
    rule: 'press-shows',
    detail: '"Set a goal"',
    issue: 1169,
    isOpen: false,
    case: statusAfterRemove(600),
  },
  ...[300, 500, 580].map(waitMs => ({
    name: `a Status answer ${waitMs} ms after Remove on the Status goal, before the host takes it`,
    rule: waitMs < 450 ? 'connector-gap' : 'connector-jump',
    ...(waitMs < 450 ? {} : { detail: '~to' }),
    issue: 1171,
    isOpen: false,
    case: statusAfterRemove(waitMs),
  })),
  {
    name: 'a Status answer 740 ms after Remove on the Status goal, as the head text fades in',
    rule: 'cut',
    detail: 'in its box box head',
    issue: 1177,
    isOpen: false,
    case: statusAfterRemove(740),
  },
  {
    name: 'a Status answer with a new goal in the same instant as Remove on the Status goal',
    rule: 'connector-jump',
    detail: 'm5~to',
    issue: 1176,
    isOpen: false,
    case: {
      ...herdr(only(['d11', 'd14']), [
        { is: 'click', on: 'tab', n: 4 },
        { is: 'click', on: 'button', n: 5, label: 'Remove' },
        { is: 'status', lines: ['GOAL: Ship the beta | done Release notes: written; queued Release notes'] },
      ]),
      takeAfterMs: 600,
    },
  },
  {
    name: 'Set a goal on the empty Status page as a Status answer brings a head',
    rule: 'cut',
    detail: 'text field goal',
    issue: 1173,
    isOpen: false,
    case: herdr(emptySession(), [
      { is: 'click', on: 'tab', n: 4 },
      { is: 'click', on: 'button', n: 0 },
      { is: 'wait', ms: 50 },
      { is: 'status', lines: ['HEAD: ◆ ◇ ● ○ | 👍🏽 ok two\nlines'] },
      { is: 'click', on: 'tab', n: 4 },
    ]),
  },
  {
    name: 'Cancel then Dismiss on a row whose field still fades in',
    rule: 'close-rise',
    detail: 'in d15',
    issue: 1174,
    isOpen: false,
    case: {
      ...herdr(only(['d15'], PRS), [
        { is: 'click', on: 'button', n: 0 },
        { is: 'wait', ms: 194 },
        { is: 'click', on: 'button', n: 1 },
        { is: 'click', on: 'button', n: 2 },
      ]),
      takeAfterMs: 20,
      width: 67,
    },
  },
  {
    name: 'Dismiss on the selected row',
    rule: 'fill-drop',
    detail: 'd15',
    issue: 1180,
    isOpen: false,
    case: { ...herdr(only(['d15'], PRS), [{ is: 'click', on: 'button', n: 2 }]), width: 67 },
  },
  {
    name: "a group heading's count that goes and comes back while it fades out",
    rule: 'vanish',
    detail: '" · 1"',
    issue: 1175,
    isOpen: false,
    case: {
      ...herdr(only(['d14'], PRS), [
        { is: 'click', on: 'button', n: 7 },
        { is: 'close', n: 7, answer: '- a list item' },
        { is: 'wait', ms: 99 },
        { is: 'record', args: { kind: 'task', ask: '◆ ◇ ● ○' } },
      ]),
      width: 220,
    },
  },
  {
    name: "a press as a row's age label ticks over",
    rule: 'press-shows',
    detail: '"6m" first showed',
    issue: 1158,
    isOpen: false,
    case: {
      ...herdr(d16Only, [
        ...[1275, 11640, 11700, 189, 1456, 532, 305].map(ms => ({ is: 'wait' as const, ms })),
        { is: 'click', on: 'button', n: 6, label: 'Copy preview URL' },
      ]),
      takeAfterMs: 2000,
      width: 10,
    },
  },
  {
    name: 'a row dismissed as a click comes back to its tab',
    rule: 'close-rise',
    detail: '"12m" in d13',
    issue: 1181,
    isOpen: false,
    case: herdr(only(['d13']), [
      { is: 'key', key: 'a' },
      { is: 'wait', ms: 366 },
      { is: 'key', key: 'u' },
      { is: 'click', on: 'tab', n: 7, label: 'prs' },
      { is: 'wait', ms: 864 },
      { is: 'click', on: 'tab', n: 5, label: 'needsYou' },
      { is: 'key', key: 'w' },
      { is: 'wait', ms: 102 },
      { is: 'key', key: 'right' },
    ]),
  },
  {
    name: 'Send soon after the agent closes the row being replied to',
    rule: 'jump',
    detail: 'panel d13',
    issue: 1188,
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
    name: 'a row clicked as the agent closes it, just after a page opens',
    rule: 'cut',
    detail: 'status above d11',
    issue: 1189,
    isOpen: false,
    case: herdr(only(['d11', 'd14', 'd15']), [
      { is: 'click', on: 'tab', n: 4, label: 'overview' },
      { is: 'click', on: 'button', n: 7, label: 'View task' },
      { is: 'wait', ms: 16 },
      { is: 'click', on: 'row', n: 4, label: 'd11' },
      { is: 'close', n: 3, reason: 'Done' },
    ]),
  },
  {
    name: 'an option pressed one frame after All options',
    rule: 'cut',
    detail: 'in its box panel i1',
    issue: 1190,
    isOpen: false,
    case: {
      ...herdr(emptySession(), [
        { is: 'record', args: UNFOLDED },
        { is: 'wait', ms: 600 },
        { is: 'click', on: 'button', n: 6, label: 'All 7 options' },
        { is: 'wait', ms: 16 },
        { is: 'click', on: 'button', n: 0, label: 'Yes' },
      ]),
      width: 140,
    },
  },
  {
    name: 'an option pressed while the options All options unfolded still wait to fade in',
    rule: 'close-rise',
    detail: '"├─ └─ │" in i1',
    issue: 1190,
    isOpen: false,
    case: {
      ...herdr(emptySession(), [
        { is: 'record', args: UNFOLDED },
        { is: 'click', on: 'button', n: 6, label: 'Explain' },
        { is: 'wait', ms: 35 },
        { is: 'key', key: '3' },
        { is: 'key', key: 'u' },
        { is: 'key', key: 'enter' },
        { is: 'click', on: 'button', n: 6, label: 'All 7 options' },
        { is: 'wait', ms: 300 },
        { is: 'click', on: 'button', n: 6 },
      ]),
      outcomes: {
        deliver: ['unconfirmed', 'unconfirmed', 'accepted', 'accepted', 'accepted', 'accepted', 'accepted', 'accepted'],
        isHeldUntilRun: false,
        performFails: [false, false, true, false, false, false, false, true],
      },
      width: 140,
    },
  },
  {
    name: 'another row selected just after a press on a row that is opening',
    rule: 'cut',
    detail: '"Sending…" shows at 1.00',
    issue: 1191,
    isOpen: false,
    case: {
      ...herdr(only(['d13', 'd14', 'd16']), [
        { is: 'click', on: 'button', n: 0, label: 'No (recommended)' },
        { is: 'key', key: 'e' },
        { is: 'wait', ms: 16 },
        { is: 'click', on: 'row', n: 2, label: 'd16' },
      ]),
      takeAfterMs: 2000,
    },
  },
  {
    name: 'a row opened again while its press is out',
    rule: 'vanish',
    detail: 'the status "Sending…" in d14',
    issue: 1192,
    isOpen: false,
    case: {
      ...herdr(only(['d14', 'd16']), [
        { is: 'key', key: 'e' },
        { is: 'wait', ms: 300 },
        { is: 'click', on: 'row', n: 1, label: 'd16' },
        { is: 'wait', ms: 1000 },
        { is: 'click', on: 'row', n: 0, label: 'd14' },
      ]),
      takeAfterMs: 2000,
    },
  },
  {
    name: 'a row closed again while its press is out, before its panel faded in',
    rule: 'jump',
    detail: 'panel d14',
    issue: 1196,
    isOpen: false,
    case: {
      ...herdr(only(['d14', 'd16']), [
        { is: 'key', key: 'e' },
        { is: 'wait', ms: 16 },
        { is: 'click', on: 'row', n: 1, label: 'd16' },
        { is: 'click', on: 'row', n: 0, label: 'd14' },
        { is: 'click', on: 'row', n: 1, label: 'd16' },
      ]),
      takeAfterMs: 2000,
    },
  },
  {
    name: 'Remove on the Status goal just after w folds every subject',
    rule: 'connector-gap',
    detail: 'fit s1',
    issue: 1233,
    isOpen: false,
    case: {
      ...herdr(only([]), [
        { is: 'key', key: 'left' },
        { is: 'key', key: 'w' },
        { is: 'click', on: 'button', n: 7, label: 'Remove' },
      ]),
      takeAfterMs: 20,
    },
  },
  {
    name: 'Remove on the Status goal 60 ms into the fold w starts',
    rule: 'connector-gap',
    detail: 'fit s1',
    issue: 1246,
    isOpen: false,
    case: {
      ...herdr(only([]), [
        { is: 'key', key: 'left' },
        { is: 'key', key: 'w' },
        { is: 'wait', ms: 60 },
        { is: 'click', on: 'button', n: 7, label: 'Remove' },
      ]),
      takeAfterMs: 20,
    },
  },
  {
    name: 'Remove on the Status goal 80 ms into the fold w starts',
    rule: 'connector-gap',
    detail: 'fit s1',
    issue: 1246,
    isOpen: false,
    case: {
      ...herdr(only([]), [
        { is: 'key', key: 'left' },
        { is: 'key', key: 'w' },
        { is: 'wait', ms: 80 },
        { is: 'click', on: 'button', n: 7, label: 'Remove' },
      ]),
      takeAfterMs: 20,
    },
  },
  {
    name: 'a row opened again before its close drew the status it added after its title',
    rule: 'cut',
    detail: 'Explaining…',
    issue: 1234,
    isOpen: false,
    case: {
      ...herdr(only(['d13', 'd14', 'd18']), [
        { is: 'click', on: 'button', n: 1, label: 'Yes' },
        { is: 'key', key: 'e' },
        { is: 'click', on: 'row', n: 0, label: 'd18' },
        { is: 'click', on: 'row', n: 4, label: 'd14' },
      ]),
      takeAfterMs: 20,
    },
  },
  {
    name: 'Fix on a PR check whose refresh fails, then j, so the check row closes as its error comes',
    rule: 'cut',
    detail: 'Could not refresh PR #31',
    issue: 1248,
    isOpen: false,
    case: herdr(only([], ['acme/visor#31']), [
      { is: 'click', on: 'tab', n: 7 },
      { is: 'click', on: 'row', n: 1 },
      { is: 'key', key: 'a' },
      { is: 'type', text: '' },
      { is: 'click', on: 'tab', n: 3 },
      { is: 'key', key: 'j' },
    ]),
  },
  {
    name: 'Fix on a PR check, then j, while the PRs page still takes its heights at once',
    rule: 'jump',
    detail: 'check CI / lint moved',
    issue: 1256,
    isOpen: false,
    case: herdr(only([], ['acme/visor#31']), [
      { is: 'click', on: 'tab', n: 7 },
      { is: 'click', on: 'row', n: 1 },
      { is: 'key', key: 'a' },
      { is: 'click', on: 'tab', n: 3 },
      { is: 'key', key: 'j' },
    ]),
  },
  {
    name: 'an answer by key on a question whose panel has not faded in yet',
    rule: 'connector-gap',
    detail: 'title d12',
    issue: 1250,
    isOpen: false,
    case: {
      ...herdr(only(['d11', 'd12']), [
        { is: 'click', on: 'button', n: 1, label: 'Flick' },
        { is: 'wait', ms: 193 },
        { is: 'key', key: 'b' },
      ]),
      takeAfterMs: 20,
    },
  },
  {
    name: 'a spent Undo that leaves after its message reads Queued, when the host sent it late',
    rule: 'vanish',
    detail: '"Undo" in d16',
    issue: 1252,
    isOpen: false,
    case: {
      ...herdr(only(['d12', 'd16']), [
        { is: 'click', on: 'button', n: 1, label: 'Bring it back' },
        { is: 'wait', ms: 193 },
        { is: 'key', key: 'b' },
        { is: 'wait', ms: 4800 },
      ]),
      takeAfterMs: 20,
    },
  },
]
