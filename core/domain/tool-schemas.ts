import { CLOSE_LIMITS, MAX_POINTS, MILESTONES_LIMITS, MIN_POINTS, POINT_LIMITS, RECORD_LIMITS } from './field-limits'
import { PICTURE_MAX_BYTES } from './point-pictures'
import { MAX_ORDERED_PRS } from './pr-fetch'
import { AGENT_STATUSES } from './status-agent-goal'
import { AGENT_MILESTONES_MAX, MILESTONES_MIN } from './status-limits'
import type { Session, ToolFields } from '../../types'

type LimitedFields = Record<keyof typeof RECORD_LIMITS, { type: string; description: string }>

/** `properties` with each limit of `RECORD_LIMITS` at the end of its field's description. */
function withLimits<P extends LimitedFields>(properties: P): P {
  const fields = Object.keys(RECORD_LIMITS) as (keyof typeof RECORD_LIMITS)[]
  const limited = fields.map(name => {
    const field = properties[name]
    const atMost = field.type === 'array' ? 'Each at most' : 'At most'
    const description = `${field.description} ${atMost} ${RECORD_LIMITS[name]} characters.`

    return [name, { ...field, description }]
  })

  return { ...properties, ...Object.fromEntries(limited) }
}

export const RECORD_SCHEMA = {
  type: 'object',
  properties: withLimits({
    id: {
      type: 'string',
      description:
        'To change an open question, task or finding instead of recording a new one: its id, such as i35 or f12. The fields you give replace its own, and the rest stay as they are. Give options or points only to replace all of them. A new rec drops the old why, so give why with it. Give kind to turn a question into a task or back.',
    },
    kind: {
      type: 'string',
      enum: ['question', 'task', 'finding'],
      description:
        'question: a decision only the user can make. task: a step only the user can do. finding: something outside the current task that deserves their attention.',
    },
    ask: {
      type: 'string',
      description:
        "For a question or task: what you need from the user, in at most 12 plain words, readable without your reply. Name the app a screen or feature belongs to, the user's own included.",
    },
    context: {
      type: 'string',
      description:
        'For a question: why it came up, in at most 20 plain words, so the user can answer without reading back through the conversation.',
    },
    options: {
      type: 'array',
      items: { type: 'string' },
      description:
        'For a question: the likely answers, which the user can pick in one press, at most 5 words each, in words the user would say, without links, URL parameters, file paths or names from code. Give at least one and at most 8, unless you give points. For a task that checks something whose outcome you need, such as whether a fix works on their screen: the outcomes the user can report, in the same form. Leave it out for a task you only need done, such as a sign-in.',
    },
    points: {
      type: 'array',
      items: { type: 'string' },
      description: `For a question: ${MIN_POINTS} to ${MAX_POINTS} things the user judges one by one, one text for each, in place of options, option_notes and rec. The first line is its name, at most ${POINT_LIMITS.name} characters. The lines after it say what the user would agree to, in at most ${POINT_LIMITS.text} characters of plain text. The user answers each with OK or a comment, or leaves it for later. A comment you can act on settles its point. While any is unsettled, do not close the question: record it by its id with only those points and their text. When one is left, give options for it instead.`,
    },
    option_notes: {
      type: 'array',
      items: { type: 'string' },
      description:
        'For a question: one note for each option, in the order of options, saying what picking it does, in at most 12 words each.',
    },
    previews: {
      type: 'array',
      items: { type: 'string' },
      description:
        'For a question: one image, page or file for each option, in the order of options, that shows what picking it looks like, each as an absolute file path or an https link. Give "" for an option with none. The user opens them side by side. With points, give one for each point, in their order.',
    },
    rec: {
      type: 'string',
      description:
        'For a question: the option you recommend, copied from options. Leave it out when you recommend none.',
    },
    why: {
      type: 'string',
      description:
        'For a question with rec: why you recommend it, as a short clause of at most 12 words, such as "it keeps the old API".',
    },
    steps: {
      type: 'array',
      items: { type: 'string' },
      description:
        'For a task: up to 3 things the user can do in one press, each written bare as a command, a file path or a link, and up to 3 plain instructions, such as "Wake the test phone", which the user reads under the ask. Start a step meant for another computer with "On <computer>: ", as in "On the test Mac: sudo reboot". For a question: up to 3 files or links that help the user decide, such as a page comparing the options, each file as an absolute path. A link is https, or http to this computer or a private network.',
    },
    design_choice: {
      type: 'boolean',
      description:
        'For a question: true when its options are designs or approaches you could try and show side by side, such as two layouts or two ways to build a feature. The user can then ask you to compare them. Leave it out for a fact, an approval or a preference.',
    },
    stops_work: {
      type: 'boolean',
      description:
        'For a question: true when you have work left and all of it waits for the answer. If that becomes so later, record the question by its id with true.',
    },
    finding_kind: {
      type: 'string',
      enum: ['issue', 'opportunity'],
      description: 'For a finding. issue: something wrong or risky. opportunity: something that could be better.',
    },
    title: { type: 'string', description: 'For a finding: what it is, in at most 12 plain words.' },
    detail: {
      type: 'string',
      description:
        'For a finding: why it matters, then what you would do and where, in at most 25 words. Keep what triggers the problem. Leave out how you found it and what the title already says.',
    },
    path: { type: 'string', description: 'For a finding: the file it is about, if one.' },
  }),
  required: ['kind'],
}

export const CLOSE_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string', description: 'The id of the open item or finding, such as i35 or f32.' },
    answer: {
      type: 'string',
      description: `The user's answer, at most 8 words and ${CLOSE_LIMITS.answer} characters, when their own message answered it. Use their words, but when they picked by position or pointing, as "the second one", give the option they picked.`,
    },
    reason: {
      type: 'string',
      description: `Otherwise, why it is closed, in at most 8 words and ${CLOSE_LIMITS.reason} characters, such as "no longer applies: Inbox kept".`,
    },
  },
  required: ['id'],
}

export const ORDER_SCHEMA = {
  type: 'object',
  properties: {
    repo: { type: 'string', description: 'The repository, as owner/name.' },
    numbers: {
      type: 'array',
      items: { type: 'integer' },
      description: `The PR numbers, first to last, at most ${MAX_ORDERED_PRS}. Give an empty list to clear the order.`,
    },
    label: {
      type: 'string',
      description:
        'What the user does with the order, in at most 4 words, such as "Merge in this order" or "Review in this order". Required to set an order.',
    },
    why: {
      type: 'string',
      description:
        'The reason for this order, in one sentence, such as a PR that waits on another. Not a summary of each PR. Required to set an order.',
    },
  },
  required: ['numbers'],
}

export const MILESTONES_SCHEMA = {
  type: 'object',
  properties: {
    goal: {
      type: 'string',
      description: `The outcome the milestones lead to, such as "Billing moved to the new API". At most ${MILESTONES_LIMITS.goal} characters. Leave it out to keep the goal the user sees now. Another goal starts another list, without the milestones you do not name again.`,
    },
    milestones: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            description: 'The id the last answer gave this milestone, such as m3. Leave it out for a new one.',
          },
          name: {
            type: 'string',
            description: `What the user calls it, such as "Phase 2: import old invoices". At most ${MILESTONES_LIMITS.name} characters.`,
          },
          status: {
            type: 'string',
            enum: [...AGENT_STATUSES],
            description: 'Where it stands. Leave it out to keep its state, or for a new one that has not started.',
          },
        },
        required: ['name'],
      },
      description: `The whole list, first to last, ${MILESTONES_MIN} to ${AGENT_MILESTONES_MAX} of them. Group the phases of a longer plan. Required unless you give only open or picture.`,
    },
    remove: {
      type: 'array',
      items: { type: 'string' },
      description:
        'The ids of milestones to drop although they are done, under way or have work linked to them. Any other milestone you leave out of the list is dropped without this.',
    },
    user_asked: {
      type: 'boolean',
      description:
        'True only when the user asked you to change a goal they typed, or to set one after they removed it. An approved plan is not such a request.',
    },
    open: {
      type: 'string',
      description:
        'What the user opens to try what the work made: the full address, such as http://localhost:5173/?scene=paint, or an absolute path. An app, a program or a folder is shown in Finder, not started. An empty string takes it away.',
    },
    picture: {
      type: 'string',
      description: `An absolute path to a screenshot of it, with nothing private in it: a PNG, JPEG, WebP, GIF or SVG of at most ${PICTURE_MAX_BYTES / 1024 / 1024} MB.`,
    },
  },
}

/** The input fields of each inbox tool in this build. */
export const TOOL_FIELDS: ToolFields = {
  record: Object.keys(RECORD_SCHEMA.properties),
  close: Object.keys(CLOSE_SCHEMA.properties),
  order_prs: Object.keys(ORDER_SCHEMA.properties),
  set_milestones: Object.keys(MILESTONES_SCHEMA.properties),
}

/** The input fields of each inbox tool in 0.3.0. A session saved before sessions kept their fields gets these. */
export const V0_3_TOOL_FIELDS: ToolFields = {
  record: ['kind', 'ask', 'options', 'rec', 'steps', 'design_choice', 'finding_kind', 'title', 'detail', 'path'],
  close: ['id', 'answer', 'reason'],
  order_prs: ['repo', 'numbers', 'label', 'why'],
}

/** `fields` with those of this build that `input`, a call of `tool`, gives, since the agent's tool has each field it sends. */
export function withSentFields(fields: ToolFields, tool: keyof ToolFields, input: Record<string, unknown>): ToolFields {
  const listed = fields[tool] ?? []
  const added = (TOOL_FIELDS[tool] ?? []).filter(field => field in input && !listed.includes(field))
  return added.length === 0 ? fields : { ...fields, [tool]: [...listed, ...added] }
}

/** The fields of the inbox tools the session's agent has: those it saved, or 0.3.0's when it saved none. */
export function sessionToolFields(s: Pick<Session, 'toolFields'>): ToolFields {
  return s.toolFields ?? V0_3_TOOL_FIELDS
}
