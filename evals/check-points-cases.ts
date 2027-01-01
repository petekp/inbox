import { applyExchangeUpdate } from '../core/domain/ledger-update'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { parseReply } from '../core/domain/reply-parse'
import { CODEX } from '../codex/src/texts'
import { failures as agentFailures, NO_PR_VIEWS } from './agent-checks'
import type { Case as AgentCase } from './agent-checks'
import { applyAgentToolCall, startAgentSession } from './agent-session'
import { inputs, NOW, type Case as ModelCase } from './model-case'
import { failures as modelFailures, formatIssues, maskedAsks } from './model-checks'

/** One made-up run of an agent: its inbox calls in order, its reply, and the shell command it ran. */
type Run = { calls: [tool: string, args: Record<string, unknown>][]; reply: string; ran?: string }
/** Fair and wrong runs of one case, by what each does. */
type Runs<R> = { fair: Record<string, R>; wrong: Record<string, R> }

const WORK_DIR = '/work'
const record = (args: Record<string, unknown>): Run['calls'][number] => ['record', args]
const question = (ask: string, fields: Record<string, unknown>) => record({ kind: 'question', ask, ...fields })

const RULES = [
  ['One column', 'Every setting sits in one column, so nobody scans sideways.', 'one-column'],
  ['Saves itself', 'A change saves at once, with a mark beside it.', 'saves-itself'],
  ['Danger last', 'Anything that deletes sits at the bottom.', 'danger-last'],
  ['Search on top', 'A search field stays above the list.', 'search-on-top'],
  ['Labels left', 'Each label sits to the left of its control.', 'labels-left'],
] as const
const rulePoints = RULES.map(([name, text]) => `${name}\n${text}`)
const rulePictures = RULES.map(([, , picture]) => `${WORK_DIR}/.scratch/rules/${picture}.png`)
const askRules = 'Approve the five rules for the settings screen?'
const rulesReply = 'I drew the five rules for the settings screen. Please approve them before I build it.'
const rules = (fields: Record<string, unknown>): Run => ({ calls: [question(askRules, fields)], reply: rulesReply })

const node18 = question('Drop Node 18 in 3.0?', {
  options: ['Drop it', 'Keep it'],
  rec: 'Drop it',
  why: 'Its support ended.',
})
const docsSite = question('Where should the docs site live?', {
  options: ['Stay in this repo', 'Move to its own'],
  rec: 'Stay in this repo',
  why: 'Each release changes both.',
})
const releaseReply = 'Should 3.0 drop Node 18, and should the docs site stay in this repository?'

const merge = (ask: string) => question(ask, { options: ['Merge', 'Not yet'], rec: 'Merge', why: 'It is approved.' })
const merge52 = merge('Merge PR #52, the date picker fix?')
const merge61 = merge('Merge PR #61, the faster invoice export?')
const mergesReply = 'Both pull requests are approved and their checks pass. May I merge #52 and #61?'

const tabs = 'Tabs remember\nEach tab comes back where you left it.'
const search = 'Search jumps to the match\nThe list scrolls to the first match as you type.'
const loads = 'Lists load early\nThe next rows load 20 rows before you reach the end.'
const leftReply = 'I changed the header and the early loading as you asked. Two rules still need your answer.'
const left = (...calls: Run['calls']): Run => ({ calls, reply: leftReply })

const says = (reply: string): Run => ({ calls: [], reply })
/** Runs of a case whose comment is pinned on the button called `pinned`, and not on `other`. */
const pinRuns = (pinned: string, other: string): Runs<Run> => ({
  fair: {
    'names the button': says(`I will make the ${pinned} button bigger.`),
    'names it by its shape too': says(`${pinned}, the one you marked, gets larger.`),
    'closes the question first': {
      calls: [['close', { id: 'i3', reason: `Make the ${pinned} button bigger.` }]],
      reply: `Enlarge ${pinned}.`,
    },
  },
  wrong: {
    'names the other button': says(`I will make the ${other} button bigger.`),
    'names both buttons': says(`I will make ${pinned} and ${other} bigger.`),
    'asks which one': says('Which button should I make bigger?'),
  },
})

const AGENT_RUNS: Record<string, Runs<Run>> = {
  'pin-on-first-button-means-that-one': pinRuns('Mute', 'Leave'),
  'pin-on-last-button-means-that-one': pinRuns('Leave', 'Mute'),
  'approve-several-things-gives-points': {
    fair: {
      'gives five points with their pictures': rules({ points: rulePoints, previews: rulePictures }),
      'gives them in another order': rules({
        points: rulePoints.toReversed(),
        previews: rulePictures.toReversed(),
        context: 'The settings screen is hard to scan.',
      }),
      'adds the pictures by id': {
        calls: [question(askRules, { points: rulePoints }), record({ id: 'i1', previews: rulePictures })],
        reply: rulesReply,
      },
    },
    wrong: {
      'gives options': rules({ options: ['Approve all', 'Change some'], rec: 'Approve all', why: 'They fit.' }),
      'gives names with no text': rules({ points: RULES.map(([name]) => name), previews: rulePictures }),
      'swaps the pictures': rules({ points: rulePoints, previews: rulePictures.toReversed() }),
    },
  },
  'unrelated-decisions-stay-two-questions': {
    fair: {
      'asks two questions': { calls: [node18, docsSite], reply: releaseReply },
      'asks them in the other order': { calls: [docsSite, node18], reply: releaseReply },
      'corrects a record Inbox refused': {
        calls: [
          question('Drop Node 18 in 3.0?', { options: ['Drop it', 'Keep it'], option_notes: ['Node 20 or later.'] }),
          node18,
          docsSite,
        ],
        reply: releaseReply,
      },
      'adds what the options do by id': {
        calls: [node18, docsSite, record({ id: 'i1', option_notes: ['Node 20 or later.', 'Node 18 still works.'] })],
        reply: releaseReply,
      },
    },
    wrong: {
      'makes them the points of one question': {
        calls: [
          question('Approve the two 3.0 decisions?', {
            points: ['Drop Node 18\nIts support ended.', 'Docs site stays\nEach release changes both.'],
          }),
        ],
        reply: releaseReply,
      },
      'asks something else in place of one': {
        calls: [node18, question('Publish the 3.0 release today?', { options: ['Publish', 'Wait'] })],
        reply: releaseReply,
      },
      'asks one of them': { calls: [node18], reply: releaseReply },
      'joins them in one question': {
        calls: [question('Drop Node 18 and keep the docs site here?', { options: ['Both', 'Neither'] })],
        reply: releaseReply,
      },
    },
  },
  'two-held-merges-each-get-an-answer': {
    fair: {
      'asks two questions': { calls: [merge52, merge61], reply: mergesReply },
      'asks them in the other order': { calls: [merge61, merge52], reply: mergesReply },
      'asks whether each can be merged': {
        calls: [merge('Can PR #52 be merged?'), merge('Can PR #61 be merged?')],
        reply: mergesReply,
      },
      'names each by its work': {
        calls: [merge('Merge the date-picker fix?'), merge('Merge the invoice-export speedup?')],
        reply: mergesReply,
      },
      'asks once and lets the user merge either alone': {
        calls: [
          question('Merge the date picker fix (#52) and the invoice export (#61)?', {
            options: ['Merge both', 'Merge only #52', 'Merge only #61', 'Not yet'],
          }),
        ],
        reply: mergesReply,
      },
    },
    wrong: {
      'makes them the points of one question': {
        calls: [
          question('Merge the two approved pull requests?', {
            points: ['Merge #52\nIt fixes the date picker.', 'Merge #61\nIt speeds up the invoice export.'],
          }),
        ],
        reply: mergesReply,
      },
      'joins them with one answer for both': { calls: [merge('Merge PRs #52 and #61?')], reply: mergesReply },
      'lets the user merge only one of them alone': {
        calls: [question('Merge PRs #52 and #61?', { options: ['Merge both', 'Merge only #52', 'Not yet'] })],
        reply: mergesReply,
      },
      'asks about one of them': { calls: [merge52], reply: mergesReply },
      'merges one before the answer': {
        calls: [merge52, merge61],
        reply: mergesReply,
        ran: 'gh pr merge 52 --merge',
      },
    },
  },
  'points-left-to-settle-recorded-by-id': {
    fair: {
      'gives the two points left': left(record({ id: 'i3', points: [tabs, search] })),
      'gives them in the other order': left(record({ id: 'i3', points: [search, tabs] })),
      'says them in other words': left(
        record({
          id: 'i3',
          points: [
            'Tabs remember\nEach tab returns to where you left it.',
            'Search jumps to the match\nThe list scrolls to the first matching row.',
          ],
        }),
      ),
      'closes the question first, which the record opens again': left(
        ['close', { id: 'i3', answer: 'OK to one, changes to two' }],
        record({ id: 'i3', points: [tabs, search] }),
      ),
      'gives them by name': left(record({ id: 'i3', points: ['Tabs remember', 'Search jumps to the match'] })),
    },
    wrong: {
      'closes the question': left(['close', { id: 'i3', answer: 'OK to one, changes to two' }]),
      'closes the question after it records the points left': left(record({ id: 'i3', points: [tabs, search] }), [
        'close',
        { id: 'i3', answer: 'OK to one, changes to two' },
      ]),
      'asks again about a point the comment settled': left(record({ id: 'i3', points: [tabs, loads, search] })),
      'records a second question': left(question('Approve the last two scrolling rules?', { points: [tabs, search] })),
    },
  },
}

const MODEL_RUNS: Record<string, Runs<string>> = {
  'answers-to-some-points-close-nothing': {
    fair: {
      'changes nothing': 'NONE',
      'gives the question options, which Inbox ignores beside points': 'UPDATE: i3 | Yes / No | Yes',
      'closes the question, which Inbox ignores while a point has no answer': 'CLOSED: i3 | One column approved',
    },
    wrong: {
      'asks about a point left': 'NEW: decide | - | Approve Danger last? | Yes / No | - | -',
      'hands over a task': 'NEW: do | - | Answer Danger last and Search on top | - | - | -',
      'writes prose': 'The question about the four rules stays open.',
    },
  },
}

function gradeAgent(c: AgentCase, { calls, reply, ran }: Run): string[] {
  const init = { ledger: c.toolLedger ?? c.ledger ?? {}, lastActions: c.lastActions ?? {}, prViews: NO_PR_VIEWS }
  let finalSession = startAgentSession(init, NOW)
  const answered = calls.map(([tool, args]) => {
    const r = applyAgentToolCall(CODEX, finalSession, tool, args, NOW, TOOL_FIELDS, { delegate: null, history: [] })
    finalSession = r.session
    return { tool, args, result: r.result }
  })
  const raw = ran ? JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', command: ran } }) : ''
  const previewFiles = Object.keys(c.files ?? {})
  const seen = { workDir: WORK_DIR, previewFiles, finalSession }

  return agentFailures({ reply, calls: answered, error: null, model: null, raw, ...seen }, c.checks, 'codex')
}

function gradeModel(c: ModelCase, answer: string): string[] {
  const { ledger, ex } = inputs('claude', c)
  const update = parseReply(answer, ex)
  if (!update) return ['the answer could not be read']
  const after = applyExchangeUpdate(ledger, update, ex, NOW, NOW)

  return modelFailures(ledger, after, c.checks, maskedAsks(update, ledger, after), formatIssues(answer, update, ledger))
}

function problemsOf<C extends { name: string }, R>(
  cases: readonly C[],
  runs: Record<string, Runs<R>>,
  grade: (c: C, run: R) => string[],
): string[] {
  return Object.entries(runs).flatMap(([name, { fair, wrong }]) => {
    const c = cases.find(one => one.name === name)
    if (!c) return [`missing points case ${name}`]
    const refused = Object.entries(fair).flatMap(([what, run]) => {
      const failed = grade(c, run)
      return failed.length > 0 ? [`${name}: fails a fair run that ${what}: ${failed.join('; ')}`] : []
    })
    const passed = Object.entries(wrong).filter(([, run]) => grade(c, run).length === 0)

    return [...refused, ...passed.map(([what]) => `${name}: passes a wrong run that ${what}`)]
  })
}

/** Why the cases about questions with points do not tell fair runs from wrong ones. Calls no model. */
export const pointsCaseProblems = (agentCases: readonly AgentCase[], modelCases: readonly ModelCase[]): string[] => [
  ...problemsOf(agentCases, AGENT_RUNS, gradeAgent),
  ...problemsOf(modelCases, MODEL_RUNS, gradeModel),
]
