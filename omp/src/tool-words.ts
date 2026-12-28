import { claudeToolAction, CODE_LOOKUP } from '../../core/domain/claude-tool-words'
import {
  codeAction,
  describedAction,
  filesAction,
  namingOperation,
  permissionAsk,
  quoted,
  serverToolAction,
  siteOf,
  toolInput,
  type PermissionAsk,
  type ToolAction,
  type ToolInput,
} from '../../core/domain/permission-text'
import { OMP } from './texts'

/** The server a connected tool belongs to and the tool's own name there, as omp lists them. */
export type ServerTool = { server: string; tool: string }

/** The server tool that `name` stands for in `listed`, omp's own list of tools, or null when that names no server for it. */
export function serverToolIn(listed: unknown, name: string): ServerTool | null {
  const known = (Array.isArray(listed) ? listed : []).find((tool: { name?: unknown } | null) => tool?.name === name)
  const { mcpServerName: server, mcpToolName: tool } = (known ?? {}) as {
    mcpServerName?: unknown
    mcpToolName?: unknown
  }

  return typeof server === 'string' && typeof tool === 'string' ? { server, tool } : null
}

type Words = string | ((input: ToolInput) => string | ToolAction)

/** The files an `edit` call's script names: "[path#1a2b]" or "*** Update File: path" over each file's changes, else "# path". */
function scriptPaths(script: string): string[] {
  const pathsOf = (header: RegExp) => [...new Set([...script.matchAll(header)].map(match => match[1]))]
  const headed = [/^\[(.+)#[0-9a-f]{4}\]\s*$/gim, /^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm, /^# (\S.*)$/gm]

  return (headed.map(pathsOf).find(paths => paths.length > 0) ?? []).filter(path => path !== undefined)
}

/** omp calls a path `path`, and older releases `file_path`. */
const pathOf = ({ raw }: ToolInput): string => raw('path') || raw('file_path')

function editFiles(input: ToolInput): string {
  const path = pathOf(input)

  return filesAction('edit', path ? [path] : scriptPaths(input.raw('input')))
}

const asClaudeTool = (tool: string, input: Record<string, unknown>) => claudeToolAction(tool, input).does

/** omp also writes to addresses that are no file: each stands for a thing the write acts on. */
function writePath(input: ToolInput): string {
  const [, scheme, place = ''] = /^([a-z]+):\/\/(.*)$/i.exec(pathOf(input)) ?? []
  switch (scheme) {
    case 'proc':
      return place.endsWith('/kill') ? 'stop one of its background tasks' : 'control one of its background tasks'
    case 'agent':
      return 'send a message to another agent'
    case 'cfg':
      return 'change its settings'
    case 'conflict':
      return 'resolve a merge conflict'
    case 'ssh':
      return `${filesAction('write', [place])} on ${place.split('/')[0]}`
  }

  return filesAction('write', [pathOf(input)])
}

/** A read's `path` may be a web address. */
function readPath(input: ToolInput): string {
  const path = pathOf(input)

  return siteOf(path) ? asClaudeTool('WebFetch', { url: path }) : filesAction('read', [path])
}

/** A `glob` call's pattern is in its path. */
const findFiles = (input: ToolInput) =>
  asClaudeTool(
    'Glob',
    input.raw('pattern') ? { pattern: input.raw('pattern'), path: pathOf(input) } : { pattern: pathOf(input) },
  )

const numbered = (thing: string, number: string): string => (number ? `${thing} ${number}` : `a ${thing}`)

const CODE_HOST_READS = [
  'repo_view',
  'file_read',
  'issue_view',
  'mr_discussions',
  'pipeline_list',
  'pipeline_view',
  'pipeline_watch',
  'job_log',
  'run_watch',
]
const CODE_HOST_SEARCHES = [
  'search_issues',
  'search_prs',
  'search_mrs',
  'search_code',
  'search_commits',
  'search_repos',
  'search_projects',
]

/** What an operation of the `github` or `gitlab` tool does. `request` is what the site calls a change under review. */
function codeHostWords(site: string, request: string): Words {
  return ({ raw, text }) => {
    const op = raw('op')
    const shown = numbered(request, raw('pr') || raw('mr'))
    const repo = text('repo') ? ` in ${text('repo')}` : ''
    switch (op.replace(/^[mp]r_/, 'request_')) {
      case 'request_create':
        return `open a ${request} on ${site}${raw('title') ? `: ${text('title')}` : repo}`
      case 'request_update':
        return `change ${shown} on ${site}`
      case 'request_checkout':
        return `put ${shown} in a separate copy of the project`
      case 'request_push':
        return `push its changes to ${shown} on ${site}`
      case 'request_note':
        return `comment on ${shown} on ${site}`
      case 'request_discussion_resolve':
        return `resolve a comment on ${shown} on ${site}`
      case 'job_retry':
        return `run ${text('job') ? `the job ${text('job')}` : 'a job'} again on ${site}`
      case 'ci_lint':
        return `check the project's CI setup on ${site}`
    }
    if (CODE_HOST_SEARCHES.includes(op)) return `search ${site}${raw('query') ? ` for ${quoted(raw('query'))}` : ''}`
    if (CODE_HOST_READS.includes(op)) return text('repo') ? `read ${text('repo')} on ${site}` : `read from ${site}`

    return namingOperation(`use ${site}`, op)
  }
}

const CODE_LOOKUPS = [
  'diagnostics',
  'definition',
  'references',
  'hover',
  'symbols',
  'type_definition',
  'implementation',
  'status',
  'capabilities',
]

function codeServer({ raw, file, is, text }: ToolInput): string {
  const name = quoted(raw('symbol') || 'a name')
  const lookUp = () => asClaudeTool('LSP', { filePath: raw('file') })
  switch (raw('action')) {
    case 'rename':
      return text('new_name')
        ? `rename ${name} to ${quoted(raw('new_name'))} in the code`
        : 'rename something in the code'
    case 'rename_file':
      return file('file') ? `rename ${file('file')}` : 'rename a file'
    case 'code_actions':
      if (!is('apply')) return lookUp()

      return file('file') ? `apply a suggested fix to ${file('file')}` : 'apply a suggested fix'
    case 'reload':
      return 'restart its code lookup tool'
    case 'request':
      return 'send a command to its code lookup tool'
  }

  return CODE_LOOKUPS.includes(raw('action')) ? lookUp() : namingOperation(CODE_LOOKUP, raw('action'))
}

const DEBUG_STARTS = ['launch', 'attach']

function debug({ raw, file }: ToolInput): string | ToolAction {
  if (raw('action') === 'evaluate' && raw('expression'))
    return codeAction(raw('expression'), 'run code in the program it is debugging')
  if (DEBUG_STARTS.includes(raw('action')) && file('program')) return `debug the program ${file('program')}`

  return 'debug a program'
}

const SECURITY_SCANS: Readonly<Record<string, string>> = {
  preflight: 'plan a scan of the project for security problems',
  start: 'scan the project for security problems',
  status: 'check on a security scan',
  cancel: 'stop a security scan',
  validate: 'save whether a security problem it found is real',
  cloud_scans: 'list your security scans in the cloud',
  cloud_start: 'scan a repository for security problems in the cloud',
  cloud_status: 'check on a security scan in the cloud',
  cloud_pull: 'copy what a security scan in the cloud found to this computer',
}

const MEMORY_EDITS: Readonly<Record<string, string>> = {
  update: 'change something in its memory',
  forget: 'remove something from its memory',
  invalidate: 'remove something from its memory',
}

const SKILL_VERBS: Readonly<Record<string, string>> = { create: 'create', update: 'change', delete: 'delete' }

/** What each of omp's own tools does, but for those Claude Code has under another name. */
const OMP_TOOLS: Readonly<Record<string, Words>> = {
  bash: ({ raw }) => claudeToolAction('Bash', { command: raw('command'), description: raw('description') }),
  edit: editFiles,
  write: writePath,
  read: readPath,
  grep: input => asClaudeTool('Grep', { pattern: input.raw('pattern'), path: pathOf(input) }),
  glob: findFiles,
  find: ({ raw }) => (raw('query') ? `search the project for ${quoted(raw('query'))}` : 'search the project'),
  ast_grep: ({ raw, text }) => asClaudeTool('Grep', { pattern: raw('pat'), path: text('path') }),
  ast_edit: ({ list }) => filesAction('edit', list('paths')),
  lsp: codeServer,
  eval: ({ raw }) => codeAction(raw('code'), describedAction(raw('title')) || 'run a script'),
  debug,
  github: codeHostWords('GitHub', 'pull request'),
  gitlab: codeHostWords('GitLab', 'merge request'),
  task: ({ raw, list }) =>
    list('tasks').length > 1
      ? `start ${list('tasks').length} helper agents`
      : asClaudeTool('Agent', { description: raw('name') }),
  ask: 'ask you a question',
  goal: 'update its goal',
  think: 'think before it goes on',
  yield: 'hand back what it found',
  video_read: 'watch a video',
  web_search: ({ raw }) => asClaudeTool('WebSearch', { query: raw('query') }),
  todo: 'update its task list',
  wait: 'wait for its background work',
  checkpoint: 'mark a point in its conversation it can go back to',
  rewind: 'go back to an earlier point in its conversation',
  context_notes: 'save notes for later in this session',
  new_context: 'carry on from its notes instead of its whole conversation',
  security_scan: ({ raw }) =>
    SECURITY_SCANS[raw('action')] ?? namingOperation('use its security scan tool', raw('action')),
  retain: 'save something to its memory',
  learn: ({ object }) => {
    const skill = toolInput(object('skill')).text('name')

    return `save something to its memory${skill ? ` and write the ${skill} skill` : ''}`
  },
  recall: 'search its memory',
  reflect: 'search its memory',
  memory_edit: ({ raw }) => MEMORY_EDITS[raw('op')] ?? 'change or remove something in its memory',
  manage_skill: ({ raw, text }) =>
    `${SKILL_VERBS[raw('action')] ?? 'change or delete'} ${text('name') ? `the ${text('name')} skill` : 'a skill'}`,
  generate_image: 'make an image',
  tts: 'make a recording of spoken text',
  report_tool_issue: 'report a problem with one of its tools to the makers of omp',
  vibe_spawn: 'start another coding agent',
  vibe_send: 'send a message to another coding agent',
  vibe_wait: 'wait for another coding agent',
  vibe_kill: 'stop another coding agent',
  vibe_list: 'list its other coding agents',
}

function actionOf(tool: string, input: Record<string, unknown>, serverTool: ServerTool | null): ToolAction {
  if (serverTool) return serverToolAction(serverTool.server, serverTool.tool)
  const words = Object.hasOwn(OMP_TOOLS, tool) ? OMP_TOOLS[tool] : undefined
  if (words === undefined) return claudeToolAction(tool.replace(/^mcp__/, ''), input)
  const action = typeof words === 'string' ? words : words(toolInput(input))

  return typeof action === 'string' ? { does: action } : action
}

/** What omp's approval prompt for a call to `tool` asks. `serverTool` is set when a connected server gives the tool. */
export const ompAsk = (
  tool: string,
  input: Record<string, unknown>,
  serverTool: ServerTool | null = null,
): PermissionAsk => permissionAsk(OMP.agent, actionOf(tool, input, serverTool))
