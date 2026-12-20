import type { Exchange, HostTask, Item, Session, SessionStatus } from '../../types'
import type { Host } from './model-text'
import { tasksText } from './host-tasks'
import { NL, personText } from './ledger-prompt'
import { asksText, idleText, NOT_SEEN, runningText, subjectsText } from './status-children'
import { DESCRIPTION_WORDS, FILED_FOR_LATER, NAME_WORDS, OPEN_SUBJECTS, TEXT_WORDS } from './status-limits'
import { GOAL_INPUT, GOAL_LINES, goalBlocks, goalRules, pendingChangeRule } from './status-prompt-goal'
import type { GoalPartId } from './status-prompt-goal'
import { clipMiddle, numberBlocks } from './text'
import { HEAD_FOCUS_RULES, NAMED_PIECES_RULE, OWN_CHILDREN_RULE, PARTS_RULE } from './status-plan-rules'

/** The host flags that choose which rules the Status call's system text holds. */
type StatusSystemParts = Pick<Host, 'splitsPlanIntoSubjects' | 'keepsFollowUpsOutsideDoneMilestones'>

const NO_PARTS: StatusSystemParts = {
  splitsPlanIntoSubjects: false,
  keepsFollowUpsOutsideDoneMilestones: false,
}

/**
 * The system text of the call that changes the Status tab's list, apart from the ledger call, leaving out the goal's
 * rules in `without`, with the rules the host flags in `parts` ask for.
 */
export function statusSystem(without: readonly GoalPartId[] = [], parts: StatusSystemParts = NO_PARTS): string {
  const planParts = parts.splitsPlanIntoSubjects ? PARTS_RULE : NAMED_PIECES_RULE
  const ownChildren = parts.splitsPlanIntoSubjects ? OWN_CHILDREN_RULE : ''

  return `You keep the Overview of a coding session: one list of the subjects its work is about, for the person who works with the agent. They read it when they come back, to see what the work is for, where each part stands, and what changed.

You read the list as it is and one exchange, and answer with the changes the exchange makes. Code keeps the list, its order and every time. You never write the whole list.

Input:
- <head>: the top of the page, as title | description: what the session is focused on now. Never write it into a subject.
- <subjects>: the open subjects, one per line: id | status | name | where it stands | how long ago it last changed
- <finished>: subjects already done or dropped, one per line: id | done or dropped | name, then | ${NOT_SEEN} when it closed since the person last looked. Do not add them again.
- <running>: work apart from the turn, such as a subagent, a background task, a workflow or a delegate session, that runs, or that finished since you last read the list, one per line: id | kind | name | the subject it belongs to, or - when it has none yet | running, blocked at a question or an approval, or finished
- <asks>: the open questions and tasks the inbox shows the person, one per line: id | the ask | the subjects it holds up, or - when it has none yet | why the agent asked it, when it said
- <idle>: the subjects working or waiting on something that have not changed for a day or more and that no item in <asks> or <running> holds up, one per line: id | status | name | how long since it changed
- <tasks>: the agent's own task list, when it keeps one. It is evidence, not the list: write each subject at the level of the feature. A pending task for another part of the product, one the person would name on its own, is a queued subject. A completed task's work is done, even while a later task, such as running its tests, is still pending.
${GOAL_INPUT}
- <person>: what the person just sent
- <activity>: what the agent did this turn
- <reply>: what the agent said this turn, in order

Answer with lines only. No other text, and no corrections: every line you write is applied. The one way to change a line you wrote is to write NO CHANGE, then the whole answer again: NO CHANGE cancels every line before it. When the exchange changed nothing about where any subject stands, and the head still holds, answer with the one line NO CHANGE. Most exchanges change nothing.

Otherwise write only the lines that apply:
NEW: status | name | where it stands
SET: id or name | status | where it stands
DONE: id or name | where it ended
DROP: id or name | why
DROP: id or name | why | INTO id or name
WAS: id or name | the plan it replaces
LINK: running or ask id | subject id or name
HEAD: title | description
${GOAL_LINES}

A subject is one piece of the work that the person would name: a feature, a fix, a release, or a stream of work handed to another session. Keep at most ${OPEN_SUBJECTS} open.${planParts} A fix, an option, a review or a question inside a larger piece of work belongs to that subject: change its text instead, as in "critique points: 4 done". A problem, the fix for it and the fix's PR are one subject, whatever words the conversation uses for them, and so are a feature and the PR that builds it. A subject is never a command, a file, a commit, a test run or a tool call. A question to the person is never a subject of its own, and neither is a problem the agent noticed outside the work: the inbox shows those. A piece of work the person asked the agent to do in this exchange that no subject covers is its own subject, even when the agent stopped at once with a question or a task for the person about it.

The name is a label of at most ${NAME_WORDS} words, the handle the person would use for the work, such as "Agenda view", "Snooze glitch" or "Version 1.4.2". A number and its unit, as "2 GB", count as one word. It names the work, never a PR or issue number, and never what to do about it or what was found: not a sentence, a question, a task or a finding. Write "Map service", not "Choose which map service goes in first", and "Snooze timer glitch", not "A snoozed reminder rings again on the tablet app". The details go in where it stands. Where it stands is at most ${TEXT_WORDS} words: its state now, not what the agent did. When parts of the work differ in state, where it stands names each, as "Android works, iOS fails". When they do not fit in ${TEXT_WORDS} words, each part gets its own subject. Say what works or is fixed, not the step that got it there: never committed, pushed, rebuilt, restarted or tests passing. Never write a time, a date, or a word such as today, yesterday, ago or now. Code shows how long ago each subject changed.

The head says what the session is focused on now: the work the person would name if asked what this session is doing. It may cover several subjects. Its title is a label of at most ${NAME_WORDS} words, like a subject's name, such as "Month view" or "Version 5.2". Its description is at most ${DESCRIPTION_WORDS} words on what the session is doing about that focus, such as "Adding a month view to the planner app" or "Correcting the snooze glitch for version 5.2". It never adds work queued after the focus, as "then delivering 5.2" does. The description never repeats the title, and never says where one piece stands, such as "pull request awaiting approval". The head follows the same rules on time words as where it stands.

Write every name, where it stands, the head, the goal and each milestone in plain spoken words, so someone who was not in the session gets it on one read: everyday words, and each thing named by what it is. Write "Voice reminders | Siri done, Alexa next", not "Voice assistant parity | SiriKit verified; Alexa Skills pending". Never join two phrases with a semicolon: write a comma.

Status is one of: working, queued, waits-on-other.
- working: being worked on now, in this session or in a session it handed the work to, or stopped until the person answers an ask.${ownChildren} When the work stopped for another reason, it is queued, waits on something, or is done.
- queued: planned and not started, or set aside to come back to in this session.
- waits-on-other: it waits on something other than the person, such as a build, a review or another session.
Nothing waits on the person unless an item in <asks> holds it up. Never write that a subject waits on the person, their check or their answer: when the work needs them, the agent asks, and the inbox shows the ask.

Rules:
- Change a subject by its id. Write NEW only when no subject in <subjects> covers it: first check each one for the same work under another name, such as the bug a fix is for. When the same work in <finished> marked ${NOT_SEEN} turns out not done or breaks again, as a fixed bug that breaks again, SET its id to reopen it. A new target or a higher bar for finished work is a NEW subject. Every other finished subject stays finished: work on it that comes back, new work on the same outcome, a follow-up or a release is a NEW subject, never that one set working again.
- When work started and finished in this exchange, or <reply> says the agent finished work that no subject in <subjects> or <finished> covers, such as closing an issue, write NEW for it, then DONE with its name. A test run, a finding or work the reply only retells gets no line.
- When <reply> says work is finished, merged, pushed to the main branch, published or shipped, even in passing or at the end of a long reply, write DONE for each open subject and milestone that work finishes, by its id, and HEAD when the head's description names that work. When it says nothing waits on the person, no subject waits on them. NO CHANGE is wrong then.
- Write SET only when where a subject stands changed, or when its text says only what a running item is doing. Never reword a subject otherwise. When <reply> or an ask's reason reports something that happened to a subject's work since its text was written, such as a build that broke, where it stands changed: write SET, even when you also LINK an ask to it. Write the news, never the ask. An explanation or a detail is not news.
- Write DONE when a subject is finished, and DROP when it is abandoned or no longer true, with the reason. A subject is finished when all the work its name names is done. Work that goes through PRs is done once its last PR merges, not when its delegate finishes, its review comes back clean or its checks pass. A release is done when it is published. Work its name does not cover, such as a release or another change, is a NEW subject with a name that does not repeat the finished one's.
- Answer for each subject in <idle> with one line. Write DONE when its work is finished, as the exchange or where it stands says. Write DROP with why, such as "work moved on", when it was left behind. Write SET to keep it: working with where it stands now when this exchange works on it, queued when it is set aside to come back to in this session, or waits-on-other with what it waits on when it still waits on something outside the session, such as a vendor or a review.
- When the person files a piece for later, out of this session's plan, as into an issue or a backlog, write DONE with "${FILED_FOR_LATER}". Filed work does not finish a milestone: when filing leaves a milestone with no open work, write DONE for it when the work delivered for it met its outcome, DROP with "${FILED_FOR_LATER}" when the goal no longer needs its outcome, else SET it queued. A piece the person sets aside to come back to in this session stays queued.
- When the plan for a subject reverses, or another subject takes its work, write WAS with the plan it replaces. Use DROP with INTO when the work moved into another subject.
- Write LINK for each item in <asks> that has no subject yet, or when another subject's work also waits on it, one line for each subject whose work waits on it. An ask that holds up no subject or milestone gets no LINK. Link an ask only to a subject or milestone it holds up, never to one because it is the only one open or the head names it. When it holds up a piece of work the person asked for in this exchange that has no subject yet, write NEW for that piece, then LINK the ask to it. When the person has the agent record a question and says work depends on its answer, as in "change nothing until I answer", that work is open: write NEW for it, or LINK the question to the subject that already covers it, even when the reply recommends against the work. Its text says where the work stands, such as "not started", since code marks it as held. When the question asks whether to do the work at all, its answer is no goal: set none for that work alone. Work the person chose keeps its goal while a question holds up part of it. A recorded question that no work waits on holds up nothing: never link it to other open work. Never write an open ask or its options into a subject: code marks the subject while the ask is open, and the inbox shows the ask.
- Write LINK for each item in <running> that has no subject yet, naming the subject whose work it does. Never write NEW for an item in <running>: code draws it under its subject, with its label. That label says what the item is doing, so the subject's text never says it again in other words. It says what the label does not, such as what works or what is left: "Invoices work, receipts next", not "building the receipts" under "Receipt layout". Check each subject that has a running item on every exchange, even one about something else, such as a question or the goal's milestones: when its text in <subjects> says only what that item is doing, in any words, write SET with what the label leaves out, such as what works, what is left or whether its PR merged. When its result comes back in the exchange, change its subject with SET or DONE if the result changed where the subject stands. When an item finished, as <running> or the exchange shows, and no other item in <running> still works for its subject, a subject that stays working says in where it stands what works and what is left, so the person sees why it still works: "Receipts work, refunds next", not "delegate building receipts" or "delegate finished". When neither the exchange nor where it stands says what came of the finished item, say its work is done and not checked yet. Keep where it stands when it already says what came of the item or what is left. When what is left is another subject's work, the subject waits on it: write waits-on-other. Once all of its own work has merged, it is DONE, even when another subject's work follows. Work the exchange says the person is still doing on it, such as testing or tuning it, is its own work: it stays working until that is done. A release still waits until it is published.
- Check the head on every exchange against <subjects> and <finished>, not only against this exchange: work often moves on over many small exchanges with no one saying so. Write HEAD when <head> is empty, when it has no description while a subject is working, when the person asks for work that is not part of what the head names, or when a subject is working that is not part of what the head names, as when the work the head names finished and the session started on other work. Write HEAD too when its description says the session is doing work that <finished> shows done, or work it is no longer doing: when the title still names the focus, keep it word for word and write a new description.
${HEAD_FOCUS_RULES}

Goal:
${goalRules(without, parts)}`
}

export const STATUS_SYSTEM = statusSystem()
export const PARTS_STATUS_SYSTEM = statusSystem([], {
  splitsPlanIntoSubjects: true,
  keepsFollowUpsOutsideDoneMilestones: true,
})

/** The Status call's system text for the host whose names are `names`. */
export function hostStatusSystem(names: Host): string {
  return statusSystem([], names)
}

/**
 * What the Status call reads besides the exchange: the Status before it, the open asks, the agent's task list, and
 * the time the running children are read at.
 */
export type StatusCallInput = { last: SessionStatus | null; asks: readonly Item[]; tasks: HostTask[]; now: number }

function headText(o: SessionStatus | null): string {
  if (!o?.head) return '(none yet)'

  return `${o.head.title} | ${o.head.description || '(no description yet)'}`
}

function statusBlocks({ last, asks, tasks, now }: StatusCallInput): string[] {
  const { open, finished } = subjectsText(last, now)
  const running = runningText(last, now)
  const held = asksText(last, asks)
  const list = tasksText(tasks)
  const idle = idleText(last, asks, now)

  return [
    ...goalBlocks(last, now),
    `<head>${NL}${headText(last)}${NL}</head>`,
    `<subjects>${NL}${open}${NL}</subjects>`,
    ...(finished === '' ? [] : [`<finished>${NL}${finished}${NL}</finished>`]),
    ...(running === '' ? [] : [`<running>${NL}${running}${NL}</running>`]),
    ...(held === '' ? [] : [`<asks>${NL}${held}${NL}</asks>`]),
    ...(idle === '' ? [] : [`<idle>${NL}${idle}${NL}</idle>`]),
    ...(list === '' ? [] : [`<tasks>${NL}${list}${NL}</tasks>`]),
  ]
}

export function statusPrompt(input: StatusCallInput, ex: Exchange): string {
  const person = personText(ex.person, ex.trigger)

  return [
    ...statusBlocks(input),
    `<person>${NL}${clipMiddle(person, 4000, 1500)}${NL}</person>`,
    `<activity>${NL}${clipMiddle(ex.activity.join(NL), 2500, 500)}${NL}</activity>`,
    `<reply>${NL}${clipMiddle(numberBlocks(ex.reply), 12000, 4000)}${NL}</reply>`,
    ...pendingChangeRule(input),
  ].join(NL)
}

/** The Status call for a turn that is still running: what the person sent, and the work so far. */
export function statusMidTurnPrompt(
  input: StatusCallInput,
  turn: Pick<Session['turn'], 'person' | 'trigger' | 'activity'>,
): string {
  return [
    'The turn is still running. Treat <person> and <activity> as the exchange so far: there is no reply yet. Answer with the changes the work so far makes. When the activity shows the work a subject names finished, write DONE for it now, though the turn runs on. Work that goes through a PR stays open until the PR merges, even before it is opened: write SET with where it stands, such as "Works, no pull request". It goes through a PR when the person, the plan or the activity names a PR or a branch for it, or <finished> shows the session\'s work merging through PRs. Where it stands says what works so far and what is left, never what the agent is doing or a file it changed: "Undo works, redo next", not "undo edits underway" or "writing the redo". When a piece has started and nothing in it works yet, say that: "Redo started, not working", not "redo edits begun, untested".',
    ...statusBlocks(input),
    `<person>${NL}${clipMiddle(personText(turn.person, turn.trigger), 4000, 1500)}${NL}</person>`,
    `<activity>${NL}${clipMiddle(turn.activity.join(NL), 2500, 500)}${NL}</activity>`,
    ...pendingChangeRule(input),
  ].join(NL)
}

/** Whether the Status has no subject yet, open or finished. */
const hasNoSubjects = (o: SessionStatus | null): boolean => o === null || o.subjects.length === 0

const CATCH_UP_START =
  'Treat the conversation in <conversation> as the exchange. Its start may be cut. Answer with the changes that bring the list to where the conversation ends. A conversation often names one piece of work several ways.'

/**
 * A catch-up over a list with subjects gives no line to finished work the conversation only retells. Over an empty list,
 * as when the inbox lost a resumed session's record, finished work gets its line, so the page shows where the session
 * has been.
 */
export function statusCatchUpPrompt(input: StatusCallInput, transcript: string): string {
  const intro = hasNoSubjects(input.last)
    ? `${CATCH_UP_START} The list has no subjects, since the inbox has no record of this conversation's work. Write HEAD, and write NEW for each piece of work in the conversation, then DONE with its name for each finished piece, so the list shows where the session has been and where it stands.`
    : `${CATCH_UP_START} Match each piece to its subject in <subjects> or <finished> before you write NEW. A finished piece that the conversation only retells gets no line.`

  return [
    intro,
    ...statusBlocks(input),
    `<conversation>${NL}${numberBlocks(transcript)}${NL}</conversation>`,
    ...pendingChangeRule(input),
  ].join(NL)
}
