// Which lines the person submits omp runs itself. omp fires `input` for those too, and does not say so. The built-in
// names are those of `BUILTIN_SLASH_COMMAND_DEFS` in omp 18.18.5, which `getCommands` leaves out.

/** omp's built-in commands that take words after them. */
const COMMANDS_WITH_WORDS: ReadonlySet<string> = new Set([
  'security',
  'setup',
  'providers',
  'plan',
  'vibe',
  'goal',
  'guided-goal',
  'loop',
  'queue',
  'switch',
  'fast',
  'slow',
  'skillful',
  'extended-context',
  'computer',
  'ratchet',
  'prewalk',
  'modelpreset',
  'effort',
  'advisor',
  'export',
  'dump',
  'collab',
  'join',
  'browser',
  'copy',
  'open',
  'todo',
  'session',
  'jobs',
  'usage',
  'stats',
  'changelog',
  'git',
  'local',
  'fork',
  'login',
  'logout',
  'mcp',
  'ssh',
  'compact',
  'shake',
  'handoff',
  'seance',
  'resume',
  'pin',
  'unpin',
  'btw',
  'tan',
  'omfg',
  'cleanse',
  'memory',
  'rename',
  'move',
  'wt',
  'worktree',
  'add-dir',
  'remove-dir',
  'marketplace',
  'plugins',
  'plugin',
  'skills',
  'force',
])

/** omp's built-in commands that take no words. omp sends a line with words after one to the agent. */
const COMMANDS_ALONE: ReadonlySet<string> = new Set([
  'settings',
  'plan-review',
  'model',
  'models',
  'trace',
  'share',
  'leave',
  'hotkeys',
  'tools',
  'context',
  'extensions',
  'status',
  'agents',
  'hub',
  'subagents',
  'branch',
  'rewind',
  'tree',
  'new',
  'fresh',
  'clear',
  'delete',
  'retry',
  'debug',
  'dirs',
  'exit',
  'restart',
  'reload-plugins',
  'live',
  'record',
  'pause',
  'forget-approvals',
  'quit',
  'q',
])

/** A shell line, a Python line, or `.`, which goes on with the turn. */
const RUN_BY_OMP = /^\s*(!|\$\$?\s|\.\s*$)/

const BUILT_IN = /^\/([^\s:]+)[\s:]*([^]*)$/

/** Whether omp runs `text` itself. `added` names the commands `getCommands` lists, which extensions, prompts and skills add. */
export function isRunByOmp(text: string, added: readonly string[]): boolean {
  if (RUN_BY_OMP.test(text)) return true
  const line = text.trim()
  const [, name = '', rest = ''] = BUILT_IN.exec(line) ?? []
  const isBuiltIn = COMMANDS_WITH_WORDS.has(name) || (COMMANDS_ALONE.has(name) && rest === '')

  return isBuiltIn || added.some(command => line.split(/\s/, 1)[0] === `/${command}`)
}
