import {
  codeAction,
  commandAction,
  describedAction,
  filesAction,
  namingOperation,
  otherToolAction,
  permissionAsk,
  quoted,
  serverToolAction,
  siteOf,
  toolInput,
  type PermissionAsk,
  type ToolAction,
  type ToolInput,
  serverName,
} from './permission-text'

type Words = string | ((input: ToolInput) => string | ToolAction)

/** `verb` and what the call names, or `otherwise` when it names nothing. */
const named = (verb: string, name: string, otherwise: string): string => (name ? `${verb} ${name}` : otherwise)

const shell = ({ raw }: ToolInput) => commandAction(raw('command'), raw('description'))
const helperAgent = ({ raw }: ToolInput) =>
  named('start a helper agent:', describedAction(raw('description')), 'start a helper agent')

function searchFor({ file, raw }: ToolInput, everything: string, matching: string): string {
  const place = file('path')
  if (!raw('pattern')) return place ? `search ${place}` : everything

  return `${matching} ${quoted(raw('pattern'))}${place ? ` in ${place}` : ''}`
}

function fetchPage({ raw }: ToolInput): string {
  const site = siteOf(raw('url'))

  return site ? `read a page on ${site}` : 'read a web page'
}

function leaveWorktree({ raw, is }: ToolInput): string {
  if (raw('action') === 'keep') return 'leave its separate copy of the project'
  if (raw('action') !== 'remove') return 'leave or delete its separate copy of the project'

  return is('discard_changes')
    ? 'delete its separate copy of the project and the unsaved work in it'
    : 'delete its separate copy of the project'
}

function watch({ raw, object }: ToolInput): string | ToolAction {
  const said = describedAction(raw('description'))
  if (raw('command')) return commandAction(raw('command'), said && `watch ${said}`)

  const site = siteOf(toolInput(object('ws')).raw('url'))
  const watched = said || 'for changes'

  return site ? `watch ${watched} on ${site}` : `watch ${watched}`
}

const READS_CLOUD_TASKS = 'read your scheduled tasks in the cloud'
const CLOUD_TASKS: Readonly<Record<string, string>> = {
  '': 'read or change your scheduled tasks in the cloud',
  create: 'create a scheduled task in the cloud',
  update: 'change a scheduled task in the cloud',
  run: 'run a scheduled task in the cloud now',
  create_webhook_trigger: 'let another service start a task in the cloud',
  list: READS_CLOUD_TASKS,
  get: READS_CLOUD_TASKS,
  list_runs: READS_CLOUD_TASKS,
  get_run_log: READS_CLOUD_TASKS,
}

const LSP_LOOKUPS = [
  '',
  'goToDefinition',
  'findReferences',
  'hover',
  'documentSymbol',
  'workspaceSymbol',
  'goToImplementation',
  'prepareCallHierarchy',
  'incomingCalls',
  'outgoingCalls',
]

export const CODE_LOOKUP = 'use its code lookup tool'

function codeLookup({ raw, file }: ToolInput): string {
  return LSP_LOOKUPS.includes(raw('operation'))
    ? named('look up code in', file('filePath'), 'look up code')
    : namingOperation(CODE_LOOKUP, raw('operation'))
}

function scheduleTask({ raw, is }: ToolInput): string {
  if (!raw('cron')) return 'schedule a task'

  return is('recurring', true) ? 'schedule a task that repeats' : 'schedule a task for later'
}

function artifact(input: ToolInput): string {
  const page = input.raw('title') || input.file('file_path')
  switch (input.raw('action')) {
    case '':
      return page ? `publish ${quoted(page)} as a page on claude.ai` : 'publish or read your pages on claude.ai'
    case 'publish':
      return page ? `publish ${quoted(page)} as a page on claude.ai` : 'publish a page on claude.ai'
    case 'upload_asset':
      return `${filesAction('upload', [input.raw('file_path')])} to a page on claude.ai`
    case 'delete_asset':
      return 'delete a file from a page on claude.ai'
    case 'watch':
      return 'follow changes to a page on claude.ai'
    case 'unwatch':
      return 'stop following changes to a page on claude.ai'
    case 'pin':
      return 'pin a page on claude.ai'
    case 'unpin':
      return 'unpin a page on claude.ai'
    case 'share':
      return 'share a page on claude.ai with other people'
    case 'list':
    case 'read':
    case 'list_types':
    case 'status':
    case 'list_assets':
    case 'read_asset':
      return 'read your pages on claude.ai'
    default:
      return namingOperation('work with your pages on claude.ai', input.raw('action'))
  }
}

/** What each of Claude Code's own tools does. A tool that takes no name, file, command or site has fixed words. */
const CLAUDE_TOOLS: Readonly<Record<string, Words>> = {
  Bash: shell,
  PowerShell: shell,
  REPL: ({ raw }) => codeAction(raw('code'), describedAction(raw('description')) || 'run a script'),
  Monitor: watch,
  Edit: ({ raw }) => filesAction('edit', [raw('file_path')]),
  MultiEdit: ({ raw }) => filesAction('edit', [raw('file_path')]),
  Write: ({ raw }) => filesAction('write', [raw('file_path')]),
  NotebookEdit: ({ raw }) => filesAction('edit', [raw('notebook_path')]),
  Read: ({ raw }) => filesAction('read', [raw('file_path')]),
  LS: ({ file }) => named('list the files in', file('path'), 'list files'),
  Glob: input => searchFor(input, 'look for files', 'look for files named'),
  Grep: input => searchFor(input, 'search files', 'search files for'),
  LSP: codeLookup,
  WebFetch: fetchPage,
  WebSearch: ({ raw }) => (raw('query') ? `search the web for ${quoted(raw('query'))}` : 'search the web'),
  Skill: ({ text }) => (text('skill') ? `use the ${text('skill')} skill` : 'use a skill'),
  Agent: helperAgent,
  Task: helperAgent,
  Workflow: ({ raw, text }) =>
    named(
      'start a group of helper agents:',
      describedAction(raw('description')) || text('name'),
      'start a group of helper agents',
    ),
  SendMessage: ({ text }) =>
    text('to') ? `send a message to the agent ${text('to')}` : 'send a message to another agent',
  ListAgents: 'list your other agents',
  TaskStop: 'stop a task that runs in the background',
  TaskOutput: 'read the output of a task that runs in the background',
  McpTaskCheck: 'check on a task that runs in the background',
  EnterWorktree: ({ raw, file }) =>
    named(
      'work in a separate copy of the project named',
      raw('name') || file('path'),
      'work in a separate copy of the project',
    ),
  ExitWorktree: leaveWorktree,
  EnterPlanMode: 'make a plan before it changes anything',
  ExitPlanMode: 'carry out its plan',
  TodoWrite: 'update its task list',
  TaskCreate: 'add to its task list',
  TaskUpdate: 'update its task list',
  TaskGet: 'read its task list',
  TaskList: 'read its task list',
  CronCreate: scheduleTask,
  CronDelete: 'cancel a scheduled task',
  CronList: 'list its scheduled tasks',
  ScheduleWakeup: ({ is }) => (is('stop') ? 'stop starting again by itself' : 'start again by itself later'),
  RemoteTrigger: ({ raw }) =>
    CLOUD_TASKS[raw('action')] ?? namingOperation('work with your scheduled tasks in the cloud', raw('action')),
  Artifact: artifact,
  ArtifactCheck: 'check a page on claude.ai',
  ArtifactComments: 'read or change the comments on a page on claude.ai',
  ArtifactData: 'read or change the data of a page on claude.ai',
  Projects: ({ raw }) =>
    namingOperation('work with your projects on claude.ai', raw('method').replace(/^project_/, '')),
  SendToProject: ({ text }) =>
    named('send a message to your claude.ai project', text('project_name'), 'send a message to a project on claude.ai'),
  SendToProjectContext: 'read what it can send to a project on claude.ai',
  SavePlugin: 'save a plugin to your claude.ai account',
  PushNotification: 'send you a notification',
  SendUserFile: ({ list }) => filesAction('send you', list('files')),
  SendUserMessage: 'send you a message',
  AskUserQuestion: 'ask you a question',
  FetchInboxMessage: 'read a message sent to this session',
  ReadNotifications: "read this session's notifications",
  ListMcpResourcesTool: ({ raw }) => serverFiles('list', raw('server')),
  ReadMcpResourceTool: ({ raw }) => serverFiles('read', raw('server')),
  ReadMcpResourceDirTool: ({ raw }) => serverFiles('list', raw('server')),
  RefreshMcpTools: 'reload the tools of its connected apps',
  WaitForMcpServers: 'wait for its connected apps',
  ToolSearch: 'look up its other tools',
  Config: 'change its settings',
  OfferChromeSetup: 'offer to set up Claude in Chrome',
  ReportFindings: 'show you what its review found',
  EndConversation: 'end this conversation',
}

function serverFiles(verb: 'list' | 'read', server: string): string {
  const what = verb === 'list' ? 'list the files' : 'read a file'

  return server ? `${what} in ${serverName(server)}` : `${what} in its connected apps`
}

/** What a call to Claude Code's tool `tool` does. Other hosts give the names here for the tools of theirs that match. */
export function claudeToolAction(tool: string, input: Record<string, unknown>): ToolAction {
  const [, server, serverTool] = /^mcp__(.+?)__(.+)$/.exec(tool) ?? []
  if (server && serverTool) return serverToolAction(server, serverTool)
  const words = Object.hasOwn(CLAUDE_TOOLS, tool) ? CLAUDE_TOOLS[tool] : undefined
  if (words === undefined) return otherToolAction(tool)
  const action = typeof words === 'string' ? words : words(toolInput(input))

  return typeof action === 'string' ? { does: action } : action
}

/** What Claude's permission dialog for a call to `tool` asks. */
export const claudeAsk = (agent: string, tool: string, input: Record<string, unknown>): PermissionAsk =>
  permissionAsk(agent, claudeToolAction(tool, input))

/**
 * A permission row's title from an Inbox that put a tool's own name in it, as "Allow EnterWorktree?", in today's words.
 * Any other title stays as it is.
 */
export function withToolInWords(title: string, agent: string): string {
  const tool = /^Allow (\w+)\?$/.exec(title)?.[1]
  if (tool === undefined || !Object.hasOwn(CLAUDE_TOOLS, tool)) return title

  return `Allow ${claudeAsk(agent, tool, {}).text}?`
}
