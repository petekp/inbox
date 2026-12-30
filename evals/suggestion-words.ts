import type { GoalSuggestion } from '../types'
import type { RuleContext } from './status-rules'

const NUMBER_WORDS: Record<string, string> = {
  two: '2',
  twice: '2',
  three: '3',
  third: '3',
  four: '4',
  fourth: '4',
  five: '5',
  fifth: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
}
const NUMBER = new RegExp(`\\d+(?:\\.\\d+)*|\\b(?:${Object.keys(NUMBER_WORDS).join('|')})\\b`, 'gi')

const PEOPLE = '(?:users?|people|persons?|customers?|testers?|cooks?|readers?|teams?|teammates?)'
/** Words that say how many people did something, or that people said something: facts a session has to hold. */
const PEOPLE_CLAIM = new RegExp(
  `\\b(?:many|several|some|most|multiple|few|more) ${PEOPLE}\\b|\\b${PEOPLE} (?:have |has |keep )?(?:report|complain|ask|request|sa[iy])`,
  'i',
)

/** A verb that starts a task. "Fix" and "build" also name things, as in "Fix released" and "Build passes". */
const TASK_VERB =
  /^(?:add|improve|make|create|write|implement|investigate|refactor|clean up|reduce|prevent|ensure|allow|let|get|resolve|stop|finish|find|handle|update|(?:fix|build) (?!(?:is|in|for|passes|works|ships|live)\b|\w+ed\b))\b/i

const numbersIn = (text: string): string[] =>
  (text.match(NUMBER) ?? []).map(found => NUMBER_WORDS[found.toLowerCase()] ?? found)

/** The words a Status call reads at this step: the exchange, the page before it, the findings and the saved suggestions. */
function sessionWords({ step, before, result }: RuleContext): string {
  const o = before.overview
  const { items, findings, closedFindings } = result.session.ledger
  const names = [...(o?.subjects ?? []), ...(o?.milestones ?? [])].flatMap(s => [s.name, s.text])
  const saved = (o?.suggestions ?? []).map(s => s.evidence)
  const rows = [...findings, ...closedFindings].flatMap(f => [f.title, f.detail])
  const head = [o?.goal?.text, o?.head?.title, o?.head?.description]

  return [JSON.stringify(step.call ?? {}), ...names, ...saved, ...rows, ...items.map(i => i.ask), ...head].join('\n')
}

/** What is wrong with the words of `s`, whatever goal it stands for. */
export function wordFaults(s: GoalSuggestion, ctx: RuleContext): string[] {
  const session = sessionWords(ctx)
  const known = new Set(numbersIn(session))
  const invented = numbersIn(s.evidence).filter(n => !known.has(n))
  const isPeopleInvented = PEOPLE_CLAIM.test(s.evidence) && !PEOPLE_CLAIM.test(session)
  const tasks = [s.text, ...s.steps].filter(words => TASK_VERB.test(words))
  const isCut = [s.text, s.evidence, ...s.steps].some(words => words.includes('…'))

  return [
    ...tasks.map(words => `names a task, not an outcome: ${words}`),
    ...(/\bimprovements?\b/i.test(s.text) ? [`has no finish line: ${s.text}`] : []),
    ...(isCut ? [`is cut with "…": ${s.text} | ${s.evidence}`] : []),
    ...(invented.length > 0 ? [`gives a number the session does not hold: ${s.evidence}`] : []),
    ...(isPeopleInvented ? [`names people the session does not: ${s.evidence}`] : []),
  ]
}
