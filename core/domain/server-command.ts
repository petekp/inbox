// Whether a command that still runs as a turn ends is a development server, which never ends and brings no result back to
// the agent. A command this file does not know counts as work the agent may wait on, such as a test run.

const LINE_BREAK = /\r?\n/
const STEP_BREAK = /&&|\|\||[;|&]/
const REDIRECT = /(?:\d*>>?&?|&>>?|<)\s*[^\s;|&]+/g
/** Quoted scripts, substitutions, groups and here-documents can hold any other command. */
const NESTED = /[`(){}]|<<|\b(?:sh|bash|zsh) -\w*c\b/

/** The first words of commands that end at once, and `tee`, which lasts as long as the command it reads. */
const PASSING = new Set(['cd', 'export', 'source', '.', 'set', 'echo', 'mkdir', 'rm', 'tee'])

const LEAD = /^(?:(?:env|exec|nohup)\s+|\w+=\S*\s+)+/
const RUNNER =
  /^(?:(?:npx|bunx|uvx)|(?:npm|pnpm|yarn|bun) (?:exec|dlx|x)|(?:uv|poetry|pipenv) run|bundle exec)(?: (?:-y|--yes|--))* /
const PROGRAM_FOLDER = /^\S*\//
const FINITE = / (?:build|test|check|lint|optimize)(?: |$)/

const SCRIPT_OPTION = String.raw`(?: (?:--prefix|--dir|--cwd|--filter|--workspace|-C|-F|-w)[ =]\S+| --silent| -s)*`
const SERVERS = [
  String.raw`(?:npm|pnpm|yarn|bun)${SCRIPT_OPTION}(?: run| run-script)?${SCRIPT_OPTION} (?:dev|serve)`,
  String.raw`vite(?: (?:dev|serve|preview))?(?= -|$)`,
  String.raw`(?:next|nuxt|nuxi|astro|remix|react-router|gatsby|wrangler|vercel|netlify|storybook) (?:dev|develop)`,
  String.raw`turbo(?: run)? dev`,
  String.raw`(?:next|expo|react-scripts) start`,
  String.raw`(?:ng|webpack|vue-cli-service|jekyll|mkdocs|hugo) serve`,
  String.raw`(?:webpack-dev-server|http-server|live-server|json-server|serve|uvicorn|gunicorn)`,
  String.raw`(?:rails|hugo) (?:server|s)`,
  String.raw`flask(?: --?\S+)* run`,
  String.raw`python3? -m http\.server`,
  String.raw`python3? (?:\S*/)?manage\.py runserver`,
  String.raw`php (?:-S|artisan serve)`,
]
const SERVER = new RegExp(`^(?:${SERVERS.join('|')})(?= |$)`)

function stepsOf(command: string): string[] {
  return command
    .split(LINE_BREAK)
    .flatMap(line => line.replace(REDIRECT, ' ').split(STEP_BREAK))
    .map(step => step.replace(/\s+/g, ' ').trim())
    .filter(step => step !== '')
}

function isServerStep(step: string): boolean {
  const program = step.replace(LEAD, '').replace(RUNNER, '').replace(PROGRAM_FOLDER, '')

  return SERVER.test(program) && !FINITE.test(program)
}

/** Whether `command` starts a development server and does nothing else that takes time. */
export function isServerCommand(command: string): boolean {
  if (NESTED.test(command)) return false
  const steps = stepsOf(command)
  const isPassing = (step: string) => PASSING.has(step.split(' ')[0] ?? '')

  return steps.some(isServerStep) && steps.every(step => isServerStep(step) || isPassing(step))
}

/**
 * Whether one of `running`, the commands that still run as a turn ends, is work whose end can bring the agent back. Null
 * stands for work whose command the host does not name.
 */
export const leavesWork = (running: readonly (string | null)[]): boolean =>
  running.some(command => command === null || !isServerCommand(command))
