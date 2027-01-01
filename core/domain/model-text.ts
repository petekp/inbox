import { AGENT_NAMES } from './client-features'

export function guidanceText(host: Host): string {
  return `# Inbox
${host.intro}

When a choice can be inferred from the work or is easy to undo, make it and say what you chose. When you ask the user to decide something, say which option you recommend and why, in one clause ("I'd go with B: it keeps the old API"). If you cannot recommend one, say what would decide it.

Before you hand the user a step, take it yourself when your tools reach it, such as running a command or checking a page. When a step needs the user's OK, such as merging, releasing or messaging someone, ask for it as a question and take the step when they say yes. Record a task only for a step your tools cannot reach, and say in your reply why you cannot take it.

When you ask the user to do something, such as review a page, sign in or run a command, give them what they need in the same reply: the link, file path or command, what to do there, and how the result gets back to you. If the result would stay where you cannot read it, such as in their browser, give them a way to send it to you. When you ask to run a job, say what runs, where, and its cost in money or time.

Ask in your reply as a direct question, and record the same ask in that turn with ${host.recordTool}, so it stays in the inbox after the conversation moves on. Record a decision, an approval or information you need as a question, with its likely answers as options and the one you recommend. Record an act you hold until the user says so the same way.${host.askRules === null ? '' : ` ${host.askRules}`} Ask a question you can offer no answers to in your reply only. Record a step only the user can take as a task, with steps. A check whose outcome you need, such as whether a fix works in the running app, is a task too, with the outcomes as options.

A finding is something you noticed that deserves the user's attention but is outside the current task: a bug, a risk, missing tests, tech debt, or a chance to improve something. Record it with ${host.recordTool} as a finding, then go on with the task; fixing it waits until the user asks. Record one too when you work around a problem instead of fixing it, such as copying files by hand because a tool does not reach them, and when part of your change cannot be checked from where you are. State those in your reply as well. Name any other finding in one sentence of 20 words or fewer.

${host.needsPlanRule ? `${planRule(host.milestonesTool)}\n\n` : ''}These are not findings. Handle them in the task and your reply instead:
- A problem in your own change or inside the task: fix it.
- A check you could run yourself: run it, or say in your reply that you have not.
- Progress, status, or an approach you tried and dropped: say it.
- Something only the user can do or decide, such as an approval, a sign-in or a choice: ask it, and record it as a question or task.

The latest "inbox:" text beside the user's prompt is the current state. It lists every open item and finding with its id, such as (close id: i35), and anything it does not list is closed. Check it before telling the user that something is open or waits on them. The user never sees the ids, so never write one to them: name an item or finding by what it says, as "the deploy task" or "the migration finding".

Close with ${host.closeTool}:
- When the user's message answers an open item, close it first, before other work, with their answer, and say in your reply what you took their answer to be.
- When an item is done or no longer applies, close it with a short reason, without waiting to be asked. Close a finding only when a change fixed it or the user asks you to close it, not when they put it off.
The answer to a question is the user's to give. Close a question with their answer, or once it no longer applies, and never with an answer of your own.`
}

/** Claude Code sends only this many characters of a tool's description when the tool is not behind tool search. */
export const MAX_TOOL_DESCRIPTION = 4096

const planRule = (milestonesTool: string) =>
  `When the user approves a plan with phases, or asks to set or change the goal or its milestones, set them in that turn with ${milestonesTool}, one milestone for each phase. A question about the plan, or a message that only names its phases, sets nothing. When you finish something the user can open, such as a page, a file or an app (an app is shown in Finder), give it in that turn with the same tool, also when no goal is set: its full address or path in open, and a screenshot in picture when you have one.`

/** `record`'s own description leaves too little room under `MAX_TOOL_DESCRIPTION` for the guidance, so `close` carries it. */
export function guidedCloseDescription(host: Host, description: string): string {
  return `${description}\n\n${guidanceText(host)}`
}

export type Host = {
  agent: string
  surface: string
  /** Where the person always sees how many items and findings are open, besides the surface; null when only the surface shows them. */
  band: string | null
  findingsIn: string
  /** Where the person sees their PRs. */
  prsIn: string
  /** Where the person sees the goal and its milestones. */
  statusIn: string
  /** The names the agent calls the inbox tools by. */
  recordTool: string
  closeTool: string
  milestonesTool: string
  /** The first paragraph of `guidanceText`: what the inbox shows the person, and where. */
  intro: string
  /**
   * Sentences the guidance adds after its held-act line, for ask rules the agent's own system prompt leaves out, or
   * null. See "Ask rules in the guidance" in docs/looks/differences-hosts.md, docs/looks/differences-omp-host.md and
   * docs/looks/differences-antigravity.md.
   */
  askRules: string | null
  /** Whether the guidance says when to call `milestonesTool`, for an agent that misses it in the tool's description. */
  needsPlanRule: boolean
  /** Whether a call of an inbox tool says if a subagent made it. Without it, `milestonesTool` guards work it would drop. */
  tellsSubagentCalls: boolean
  /**
   * Whether the person's next message tells the agent an answer nothing says arrived. Without it, the question stays
   * open with Try again. See docs/looks/owners-message-states.md.
   */
  tellsLostAnswers: boolean
  /**
   * Whether the Status call is told to give each part of the plan the person would name its own subject, and that a
   * session's own subagents keep a subject working. See "Differences on purpose" in docs/looks.md.
   */
  splitsPlanIntoSubjects: boolean
  /**
   * Whether the Status call is told that a follow-up fix found after a milestone's outcome belongs to the outcome that
   * still needs it, or under Other work. See "Differences on purpose" in docs/looks.md.
   */
  keepsFollowUpsOutsideDoneMilestones: boolean
}

export const CLAUDE_CODE: Host = {
  agent: AGENT_NAMES['claude-code'],
  surface: 'the /inbox pane',
  band: 'a band above their prompt',
  findingsIn: 'the Finds tab of the /inbox pane',
  prsIn: 'the PRs tab of the /inbox pane',
  statusIn: 'the Status tab of the /inbox pane',
  recordTool: 'mcp__inbox__record',
  closeTool: 'mcp__inbox__close',
  milestonesTool: 'mcp__inbox__set_milestones',
  splitsPlanIntoSubjects: false,
  keepsFollowUpsOutsideDoneMilestones: false,
  askRules: null,
  needsPlanRule: false,
  tellsSubagentCalls: true,
  tellsLostAnswers: true,
  intro:
    "The inbox plugin shows the user what waits on them: your open questions and the tasks only they can do, in the /inbox pane, and your findings, in the pane's Finds tab. A band above their prompt counts these, and their PRs that wait on them.",
}
