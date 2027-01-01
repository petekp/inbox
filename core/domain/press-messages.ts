import type { Finding, GoalSuggestion, Item } from '../../types'
import { isQuestionBack } from './ask-match'
import { CLIENTS } from './clients'
import type { ClientId } from './client-features'
import { isAllOk, isOk, pointStates, removedComments, spotWords } from './point-answers'
import type { PointAnswers, PointState } from './point-answers'
import { fieldList } from './record-input'

function findingBody(finding: Finding): string[] {
  return [
    `${finding.kind === 'issue' ? 'Issue' : 'Opportunity'}: ${finding.title}`,
    finding.detail,
    ...(finding.path ? [`File: ${finding.path}`] : []),
  ]
}

const EXPLAIN_REPLY_FORM =
  'Keep it under 80 words of plain language, not counting a diagram: no jargon, and name each thing by what it does. Call each choice by its name as listed. When a small ASCII diagram would show it faster than words, such as steps in order or a before-and-after, put one in a code block in your reply.'

/** The message an answer to a question sends. A host whose agent reads answers in its own form supplies its own. */
export type AnswerMessage = (item: Item, answer: string) => string

/** What a host adds to the messages its presses send. */
export type PressTexts = {
  answerMessage?: AnswerMessage
  /** The absolute path of the page template for a comparison, in the host's own folder. */
  comparePage: string
  /** Whether a background subagent's report reaches the chat, so a Compare press may hand its work to one. */
  compareInBackground: boolean
}

/** The file name of the page template for a comparison, which each host ships in its own folder. */
export const COMPARE_PAGE_FILE = 'compare-page.html'

const COMPARE_IN_BACKGROUND =
  'Compare the choices in this question you asked me by trying them against the code, not from memory. If you can run a subagent in the background, hand it this work and tell me in one line that it started, so we can keep talking. Otherwise do it now.'

const COMPARE_IN_TURN =
  "Compare the choices in this question you asked me by trying them against the code, not from memory. Do it now, and reply with the result before this turn ends, because a background subagent's report after your turn ends may not reach this chat."

const compareRequest = (texts: Pick<PressTexts, 'comparePage' | 'compareInBackground'>) =>
  [
    texts.compareInBackground ? COMPARE_IN_BACKGROUND : COMPARE_IN_TURN,
    "For each choice, find out what it would change: read the code it touches, and where it is cheap, prototype it and run the tests or a small script. Work only in a folder Git ignores or a temporary folder. Leave every tracked file as it was, and never commit or push. Ask me before you call another model, or before you read my files or another session's data outside this repo.",
    `Then make a page from the inbox's comparison template. Write the comparison as JSON in the shape the comment at the top of the template shows, with the few measures that tell the choices apart. Put first the measures I would notice when using it, and judge the choices by those, not by how much code each takes. Build the page with: cat "${texts.comparePage}" <your JSON file> > <your page>.html`,
    "When the comparison is done, reply without a table, since the page holds the measures. Give your pick and say whether it changed, your reason in one line, one line on anything you did not expect, and the page's absolute path.",
    "Also call the inbox's record tool yourself with this question's ask and options as listed below, and the page's absolute path in steps. That updates the open question and marks it compared. It stays open, so do not close it. Call each choice by its name as listed.",
  ].join('\n\n')

/** A question or task as a message quotes it: its ask, then its options when it has some. */
function quotedAsk(item: Item): string {
  return `"${item.ask}"${item.options.length > 0 ? `\nOptions: ${item.options.join(' / ')}` : ''}`
}

function questionBackMessage(item: Item, answer: string): string {
  const about = item.kind === 'task' ? 'this task you left for me' : 'this question you asked me'

  return `About ${about}:\n${quotedAsk(item)}\n\nMy question about it: ${answer}`
}

/** `text` with each line after its first stepped in, so a comment's own lines cannot read as the message's. */
const steppedIn = (text: string) => text.trim().replace(/\n/g, '\n  ')

/** The place on the picture that the comment in `s` is about, with the picture's file when it is known. */
function placeOf({ answer, point, isCurrent }: PointState): string {
  if (!answer?.spot) return ''
  const before = isCurrent ? point.beforePreview : undefined
  const picture = answer.spot.picture ?? (answer.spot.isOnBefore ? before : answer.on.preview)

  return `, about the place ${spotWords(answer.spot)}${picture ? ` (${picture})` : ''}`
}

/**
 * The lines that say what the person answered about the question's points: `answers`, by point name, with those they
 * sent before. An OK counts only on the point as it is now. A comment always goes, and says so when the agent changed or
 * removed its point since.
 */
function pointLines(item: Item, answers: PointAnswers): string[] {
  const points = item.points ?? []
  const states = pointStates(points, answers)
  if (isAllOk(points, answers)) return [`OK: all ${points.length}.`]
  const label = (s: PointState) => `${s.number} ${s.point.name}`
  const oks = states.filter(s => s.isNew && isOk(s))
  const open = states.filter(s => !s.isAnswered)
  const outdated = states.filter(s => s.answer?.comment === null && !s.isCurrent).map(s => String(s.number))

  return [
    ...(oks.length > 0 ? [`OK: ${oks.map(label).join(', ')}.`] : []),
    ...states.flatMap(s =>
      s.isNew && s.answer && s.answer.comment !== null
        ? [
            `Comment on ${label(s)}${s.isCurrent ? '' : ', from before you changed it'}${placeOf(s)}: ${steppedIn(s.answer.comment)}`,
          ]
        : [],
    ),
    ...removedComments(points, answers).map(r => `Comment on "${r.name}", which you removed: ${steppedIn(r.comment)}`),
    ...(open.length > 0
      ? [
          `Not answered: ${open.map(label).join(', ')}.${outdated.length > 0 ? ` You changed ${fieldList(outdated)} after my OK.` : ''}`,
        ]
      : []),
  ]
}

export const messages = {
  /**
   * A typed question back goes as a question about the ask, so the agent answers it instead of closing the ask with it.
   * The person's text comes last, so line breaks in it cannot run into the quoted ask.
   */
  answer: (item: Item, answer: string) =>
    isQuestionBack(answer) ? questionBackMessage(item, answer) : `Re "${item.ask}": ${answer}`,
  /** The person's answers to a question's points, by point name. */
  points: (item: Item, answers: PointAnswers) => [`Re "${item.ask}":`, ...pointLines(item, answers)].join('\n'),
  explain: (item: Item) => {
    const what =
      item.kind === 'task'
        ? 'this task you left for me is about: why it came up, and what doing it involves'
        : 'this question you asked me is about: why it came up, what each choice would do, and which you would pick'

    return `Remind me what ${what}. ${EXPLAIN_REPLY_FORM} Don't act on it yet.\n${quotedAsk(item)}`
  },
  compare: (item: Item, texts: Pick<PressTexts, 'comparePage' | 'compareInBackground'>) =>
    `${compareRequest(texts)}\n${quotedAsk(item)}`,
  run: (item: Item, command: string) => `For "${item.ask}", run this:\n\`\`\`\n${command}\n\`\`\``,
  taskReply: (item: Item, words: string) =>
    isQuestionBack(words) ? questionBackMessage(item, words) : `Re the task you left for me, "${item.ask}": ${words}`,
  /** A reply to a choice the agent made alone. The agent never asked about it, so the message says what the choice was. */
  choice: (what: string, words: string) =>
    `About this choice you made without me:\n"${what}"\n\n${isQuestionBack(words) ? 'My question about it' : 'What to do instead'}: ${words}`,
  /** The person started a suggested goal. */
  startGoal: ({ text, evidence, steps }: GoalSuggestion) =>
    [
      `Let's start on this goal: "${text}"`,
      `Why now: ${evidence}`,
      'Steps:',
      ...steps.map((s, n) => `${n + 1}. ${s}`),
      'Begin with the first step.',
    ].join('\n'),
  /** The person changed the words of a goal they had just started. */
  startedGoalChanged: (from: string, to: string) =>
    `I changed the goal "${from}" to "${to}". Work toward the new goal from here.`,
  /** The person took a goal they had started off again. */
  goalTakenOff: (text: string) =>
    `I took the goal "${text}" off again, so stop work on it. Tell me in one line what you already changed for it.`,
  /** The person pressed Open on what their goal made, and nothing answered at its address. */
  startResult: (open: string) =>
    `I pressed Open on what you made for the goal, and nothing answers at ${open}. Start its server again, then open that page in my browser once it is up. If its address changed, also give the new one to the inbox's set_milestones tool in open.`,
  done: (asks: string[]) => (asks.length === 1 ? `Done: ${asks[0]}` : `Done:\n${asks.map(a => `- ${a}`).join('\n')}`),
  /**
   * A close reason over 80 characters is refused, so filing asks for the issue's key there.
   */
  finding: (finding: Finding, how: 'address' | 'issue' | 'explain' | 'discuss' | 'typed', words = '') => {
    const opening =
      how === 'address'
        ? 'Please address this finding you recorded:'
        : how === 'issue'
          ? "Please file an issue for this finding you recorded, in the issue tracker this project uses. If the project's docs, such as AGENTS.md, CONTRIBUTING or the README, name a tracker, use that one. If they name none, check each tracker you can reach for this project's issues, open or closed, through an issue tracker's tools or a command-line tool such as gh issue list --state all. Use a tracker only if it is the one that holds them. If none or more than one does, say which you found and leave the finding open. Also say so and leave it open if no tool you have reaches the tracker. Otherwise check whether an issue already exists, and if it does, use it instead of filing a duplicate. Then close the finding with the issue's key or number as the reason, and give me its link."
          : how === 'explain'
            ? `Remind me what this finding you recorded is about: why it matters, what fixing it would involve, and whether you would fix it now. ${EXPLAIN_REPLY_FORM} Don't act on it yet.`
            : how === 'discuss'
              ? "Let's talk through this finding you recorded before changing anything:"
              : 'About this finding you recorded:'

    return [opening, ...findingBody(finding), ...(how === 'typed' ? ['', words] : [])].join('\n')
  },
}

/** Whether a Compare press on `client` may hand its work to a background subagent, whose report reaches the chat. */
export function isCompareInBackground(client: ClientId): boolean {
  return CLIENTS[client].support['compare-in-background'].kind === 'full'
}
