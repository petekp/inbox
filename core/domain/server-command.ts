// Whether a command that still runs as a turn ends is a development server, which runs until someone stops it and brings
// no result back to the agent. Only commands and options this file names count. Any other command counts as work the
// agent may wait on, such as a test run.

/** Quotes, escapes, comments, variables, groups and here-documents, which can hide another command. */
const UNREADABLE = /["'`\\#$(){}]|<</
const STEP_BREAK = /&&|\|\||[;|&\n]/
const REDIRECT = /(?:\d*>>?&?|&>>?|<)\s*[^\s;|&]+/g

/** A step that ends at once, and `tee`, which lasts as long as the command it reads. */
const PASSING = /^(?:cd \S+|export \w+=\S*|(?:source|\.) \S*bin\/activate|tee(?: -a)? \S+)$/

const LEAD = /^(?:(?:env|exec|nohup) |\w+=\S* )+/
const RUNNER =
  /^(?:npx|bunx|uvx|(?:npm|pnpm|yarn|bun) (?:exec|dlx|x)|(?:uv|poetry|pipenv) run|bundle exec)(?: (?:-y|--yes|--))* /
const TOOL_FOLDER = /^(?:\S*\/)?(?:node_modules\/\.bin|\.?venv\/bin)\//

const OPTION = String.raw`--?(?:p|port|H|host|hostname|b|bind|filter)(?:[ =][\w.:/@*-]+)?`
const FLAG = '--(?:open|reload|https|turbo|turbopack|strictPort)'
const OPTIONS = String.raw`(?: (?:${OPTION}|${FLAG}|--))*`
const NPM_FOLDER = String.raw`(?: (?:--prefix|--workspace|-C|-w)[ =]\S+)*`
const PACKAGE_FOLDER = String.raw`(?: (?:(?:--dir|--cwd|--filter|-C|-F)[ =]\S+|-w))*`

const SERVERS = [
  String.raw`npm${NPM_FOLDER}(?: run)?${NPM_FOLDER} (?:dev|serve)`,
  String.raw`(?:pnpm|yarn|bun)${PACKAGE_FOLDER}(?: run)?${PACKAGE_FOLDER} (?:dev|serve)`,
  'vite(?: dev| serve| preview)?',
  '(?:next|nuxt|nuxi|astro|remix|react-router|wrangler|storybook|turbo|turbo run) dev',
  '(?:next|expo|react-scripts) start',
  '(?:ng|webpack|vue-cli-service|jekyll|mkdocs) serve',
  '(?:http-server|live-server|webpack-dev-server)',
  '(?:hugo|rails|bin/rails) server',
  String.raw`(?:uvicorn|gunicorn) [\w.]+:\w+`,
  String.raw`flask(?: --app \S+)? run`,
  String.raw`python3? -m http\.server(?: \d+)?`,
  String.raw`python3? (?:\S*/)?manage\.py runserver(?: [\d.:]+)?`,
  String.raw`php -S \S+`,
  'php artisan serve',
]
const SERVER = new RegExp(`^(?:${SERVERS.join('|')})${OPTIONS}$`)

const stepsOf = (command: string): string[] =>
  command
    .replace(REDIRECT, ' ')
    .split(STEP_BREAK)
    .map(step => step.replace(/\s+/g, ' ').trim())
    .filter(step => step !== '')

const isServerStep = (step: string): boolean =>
  SERVER.test(step.replace(LEAD, '').replace(RUNNER, '').replace(TOOL_FOLDER, ''))

/** Whether `command` starts a development server and does nothing else that takes time. */
export function isServerCommand(command: string): boolean {
  if (UNREADABLE.test(command)) return false
  const steps = stepsOf(command)

  return steps.some(isServerStep) && steps.every(step => isServerStep(step) || PASSING.test(step))
}

/**
 * Whether one of `running`, the commands that still run as a turn ends, is work whose end can bring the agent back. Null
 * stands for work whose command the host does not name.
 */
export const leavesWork = (running: readonly (string | null)[]): boolean =>
  running.some(command => command === null || !isServerCommand(command))
