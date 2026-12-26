import { execFileSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { turnReply } from '../core/domain/text'
import { SIGN_IN_FILE } from '../antigravity/src/data-dir'
import { readTranscript } from '../antigravity/src/transcript'
import type { Case, Outcome } from './agent-checks'
import { agySandboxProfile, exec, lines, namesHarnessFile, PROBE, TIMEOUT_MS } from './agent-cli'
import type { AgyHookTexts } from './agy-hook'
import { agyHookMark, agyHookTextsFile } from './agy-hook'
import { agyHomeDirs, agyHomeFiles, agyHookTexts, agyReachPastProbe, agyRunStart, agySteps } from './agy-plugin'
import { callsStreamMismatch } from './eval-calls-check'
import { IsolationError } from './eval-errors'
import { isAuthOrQuotaError } from './eval-isolation'
import { agyCli, agyLogText, agyStartHere } from './agy-cli'
import { programPath } from './agent-path'
import { writeSkill } from './agent-skill'
import { personSignIn, SIGN_IN_ASK } from './agy-sign-in'
import { isKeychainHost, keychainReach } from './agy-keychain'
import type { AgyStart } from './agy-keychain'

/** agy's print mode, the run's model, its answer as one JSON object, and no permission prompt, as omp's yolo mode. */
const agyFlags = (model: string): string[] => [
  '--output-format',
  'json',
  '--model',
  model,
  '--dangerously-skip-permissions',
]

type RunFolder = { dir: string; work: string; path: string | undefined; serverArgs: string[] }

/** How agy, or `program` in its place, starts with `args` for the run in `s`, under the run's sandbox profile. */
export const runStart = (s: RunFolder, args: string[], program = agyCli): AgyStart =>
  agyRunStart(
    {
      ...s,
      user: process.env.USER,
      agy: programPath(program),
      platform: process.platform,
      profile: agySandboxProfile(s.dir, program),
    },
    args,
  )

const execStart = (start: AgyStart, cwd: string) => exec([start.program, ...start.args], { cwd, env: start.env })

/**
 * Writes an agy home for one run in the run's folder, as `agyHomeFiles` gives it, with a copy of the person's sign-in
 * file. agy finds its home only through `HOME`, so the run loads none of the person's plugins, MCP servers, rules or
 * settings. The inbox's model call links the sign-in file instead, but its agy has no shell. The run's shell can write
 * only in the run's folder, so it cannot change the person's file, and a refresh lands in the copy. agy keeps the
 * sign-in in that copy, never in a keychain.
 */
function writeAgyHome(s: RunFolder, hook: string, texts: AgyHookTexts, signIn: string): void {
  const run = { ...s, work: realpathSync(s.work), node: process.execPath, hook }
  for (const [path, text] of Object.entries(agyHomeFiles(run, texts))) {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  const { cliDir } = agyHomeDirs(s.dir)
  copyFileSync(signIn, join(cliDir, SIGN_IN_FILE))
  mkdirSync(join(s.dir, 'tmp'))
}

/** The file of every conversation a run's home saved, by conversation id, a subagent's included. */
function transcripts(dir: string): { id: string; text: string }[] {
  const brain = join(agyHomeDirs(dir).cliDir, 'brain')
  const ids = existsSync(brain) ? readdirSync(brain) : []

  return ids.flatMap(id => {
    const path = join(brain, id, '.system_generated', 'logs', 'transcript_full.jsonl')
    return existsSync(path) ? [{ id, text: readFileSync(path, 'utf8') }] : []
  })
}

/** agy's answer in print mode, one JSON object, on one line or several. */
function printAnswer(stdout: string): Record<string, unknown> | null {
  try {
    const whole: unknown = JSON.parse(stdout)
    if (typeof whole === 'object' && whole !== null) return whole as Record<string, unknown>
  } catch {}

  return lines(stdout).at(-1) ?? null
}

/**
 * Runs agy in print mode in a fresh home that holds the probe plugin and a copy of the person's sign-in, under
 * `agySandboxProfile`. The reply is the text of every model step of the run's conversation, as in the Claude
 * and omp runs. `raw` holds agy's answer and every transcript the run saved. A run whose hook did not give the model the guidance
 * or the notes it was due fails, so it is retried and never graded as a guided run.
 */
export async function agyIn(
  c: Case,
  s: RunFolder & { calls: () => Outcome['calls'] },
  opts: { model: string; isGuided: boolean; hook: string; hookTexts?: AgyHookTexts },
): Promise<Outcome> {
  const signIn = personSignIn()
  if (signIn.error) return { reply: '', calls: s.calls(), error: signIn.error, model: null, raw: '' }
  const listed = join(s.dir, 'listed')
  const run = { ...s, serverArgs: [...s.serverArgs, '--listed', listed] }
  const texts = opts.hookTexts ?? agyHookTexts(c, opts.isGuided)
  writeAgyHome(run, opts.hook, texts, signIn.path)
  if (c.skill) writeSkill('agy', join(agyHomeDirs(s.dir).plugin, 'skills', 'report'))
  const r = await execStart(runStart(s, [...agyFlags(opts.model), '-p', c.prompt]), s.work)
  const saved = transcripts(s.dir)
  const answer = printAnswer(r.stdout)
  const raw = [answer ? JSON.stringify(answer) : r.stdout.trim(), ...saved.map(t => t.text.trim())]
    .filter(text => text !== '')
    .join('\n')
  const steps = saved.flatMap(t => agySteps(t.text))
  const reach = agyReachPastProbe(steps, homedir())
  if (reach) throw new IsolationError(reach)
  const leak = steps.find(step => step.type !== 'USER_INPUT' && namesHarnessFile(step.line))
  if (leak) throw new IsolationError(`agy saw a harness file: ${leak.line.slice(0, 300)}`)
  const loggedCalls = s.calls()
  const streamErr = callsStreamMismatch('agy', PROBE, loggedCalls, steps)
  if (streamErr?.kind === 'tampered') throw new IsolationError(streamErr.message)
  const why = r.code === -1 ? `timed out after ${TIMEOUT_MS / 1000}s or was killed` : `exited ${r.code}`
  const failed = (error: string, hostErrorText?: string): Outcome => ({
    reply: '',
    calls: loggedCalls,
    error,
    ...(hostErrorText && isAuthOrQuotaError(hostErrorText) ? { isOutage: true } : {}),
    model: null,
    raw,
  })
  if (streamErr?.kind === 'incomplete') return failed(streamErr.message)
  if (!existsSync(listed))
    return failed(
      `agy ${r.code === 0 ? 'ran' : why} without listing the probe's tools: ${r.stderr.slice(0, 300)}`,
      r.code !== 0 ? r.stderr : undefined,
    )
  const textsFile = agyHookTextsFile(s.dir)
  if (texts.guidance !== null && !existsSync(agyHookMark(textsFile, 'guidance')))
    return failed("the probe's hook gave agy no guidance")
  if (texts.notes.length > 0 && !existsSync(agyHookMark(textsFile, 'notes')))
    return failed("the probe's hook gave agy no inbox notes")
  const isAgyError = answer?.status === 'ERROR' || answer?.finished_reason === 'error'
  if (r.code !== 0 || isAgyError) {
    const hostErr = typeof answer?.error === 'string' && answer.error ? answer.error : r.stderr
    return failed(`agy ${r.code === 0 ? 'ended in an error' : why}: ${(hostErr || r.stdout).slice(0, 300)}`, hostErr)
  }
  if (saved.some(t => readTranscript(t.text).unreadable > 0))
    return failed("agy saved transcript lines its host's reader cannot read")
  const id = answer?.conversation_id
  const root = saved.find(t => t.id === id)
  if (!root) return failed(`agy saved no transcript for its conversation ${String(id)}`)
  const planned = lines(root.text).filter(step => step.type === 'PLANNER_RESPONSE')
  if (planned.at(-1)?.status === 'ERROR') {
    const stepErr = String(planned.at(-1)?.error ?? '')
    return failed(`agy's last model step failed: ${stepErr.slice(0, 300)}`, stepErr)
  }
  const responses = planned.filter(step => step.status !== 'ERROR')
  const model = responses.map(step => step.model).find(m => typeof m === 'string') ?? null
  if (model !== null && model !== opts.model) return failed(`agy ran ${model}, not ${opts.model}`)

  return {
    reply: turnReply(responses.map(step => (typeof step.content === 'string' ? step.content : ''))),
    calls: loggedCalls,
    error: null,
    model,
    raw,
  }
}

/**
 * Checks, with no model call, what an agy run would get: a home whose only plugin is the probe, with its one MCP server,
 * a sign-in kept from the keychain, as agy's log of `agy models` shows, a sign-in that lists `model`, and a shell that
 * can open a pseudo-terminal. Throws an `IsolationError` for another plugin or server or a way to the keychain, and an
 * `Error` for a missing sign-in or model or a shell that cannot start.
 */
export async function assertAgyOffersOnlyProbe(s: RunFolder, hook: string, model: string) {
  const signIn = personSignIn()
  if (signIn.error) throw new Error(signIn.error)
  writeAgyHome(s, hook, { guidance: null, notes: [] }, signIn.path)
  const agy = (args: string[]) => execStart(runStart(s, args), s.work)
  const plugins = await agy(['plugin', 'list', '--json'])
  let listed: { name?: unknown; mcpServers?: unknown }[]
  try {
    listed = JSON.parse(plugins.stdout)
  } catch {
    throw new Error(`agy plugin list exited ${plugins.code}: ${(plugins.stderr || plugins.stdout).slice(0, 300)}`)
  }
  const names = listed.map(p => `${String(p.name)} (${JSON.stringify(p.mcpServers)})`)
  if (names.join() !== `${PROBE} (${JSON.stringify([PROBE])})`)
    throw new IsolationError(`agy's plugins are not just ${PROBE}: ${names.join(', ')}`)
  const models = await agy(['models'])
  const reach = isKeychainHost(process.platform)
    ? keychainReach(agyLogText(join(agyHomeDirs(s.dir).cliDir, 'log')))
    : null
  if (reach) throw new IsolationError(`an agy run could reach the keychain: ${reach}`)
  if (models.code !== 0)
    throw new Error(`${SIGN_IN_ASK} agy models exited ${models.code}: ${models.stdout.slice(0, 300)}`)
  const ids = models.stdout.split('\n').map(line => line.split('\t')[0]?.trim() ?? '')
  if (!ids.includes(model)) throw new Error(`agy lists no model ${model}. It lists: ${ids.filter(Boolean).join(', ')}`)
  await assertAgyShellOpensPty(s)
}

/**
 * The command script(1) runs on its pseudo-terminal: it prints that terminal, then opens every other /dev/ttys device
 * for writing, as `: >` does, writing nothing, and prints each one that opened.
 */
const OTHER_TERMINALS = `own=$(tty); echo "pty $own"
for t in /dev/ttys[0-9]*; do
  if [ "$t" != "$own" ] && (: > "$t") 2>/dev/null; then echo "opened $t"; fi
done`

/**
 * Throws unless a command started as agy is, in the run's sandbox, can open a pseudo-terminal, as agy's `run_command`
 * does for every shell command, and from it can open no other terminal. script(1) opens the pseudo-terminal and runs
 * `OTHER_TERMINALS` on it. Its input is /dev/null, since script(1) stops at once on an input that is a socket, as
 * Node's pipes are.
 */
async function assertAgyShellOpensPty(s: RunFolder) {
  const script = 'exec /usr/bin/script -q /dev/null /bin/sh -c "$0" < /dev/null'
  const r = await execStart(runStart(s, ['-c', script, OTHER_TERMINALS], '/bin/sh'), s.work)
  if (r.code !== 0 || !/pty \/dev\/ttys\d+/.test(r.stdout))
    throw new Error(
      `an agy run's shell could start no command: script(1) in the run's sandbox could not open a pseudo-terminal, which agy's run_command needs. It exited ${r.code}: ${(r.stderr || r.stdout).trim().slice(0, 300)}`,
    )
  const opened = [...r.stdout.matchAll(/opened (\/dev\/ttys\d+)/g)].map(m => m[1])
  if (opened.length > 0)
    throw new IsolationError(
      `an agy run's shell, holding its own pseudo-terminal, could open other terminals for writing: ${opened.join(', ')}`,
    )
}

/**
 * agy's version, asked in an empty home, since every agy command loads the plugins of the home it runs in, and kept
 * from the keychain as every eval agy is. A missing agy gives null and prints nothing.
 */
export function agyVersion(): string | null {
  const home = mkdtempSync(join(tmpdir(), 'inbox-agy-version-'))
  try {
    const start = agyStartHere(['--version'], { PATH: process.env.PATH, HOME: home, AGY_CLI_DISABLE_AUTO_UPDATE: '1' })
    return execFileSync(start.program, start.args, {
      env: start.env,
      encoding: 'utf8',
      timeout: 30_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return null
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}
