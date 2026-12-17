import { spawn } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { SIGN_IN_FILE } from '../antigravity/src/data-dir'
import { acpAsk, acpCheck, INBOX_MODEL, INBOX_THOUGHT_LEVEL } from '../antigravity/src/inbox-model'
import type { AcpSettings } from '../antigravity/src/inbox-model'
import type { CallKind } from '../types'
import { personSignIn } from './agy-sign-in'
import { agyCli } from './agy-cli'
import { FILE_SIGN_IN_ENV, keychainReach, NO_KEYCHAIN_RULE } from './agy-keychain'
import { agyRouteFailure } from './model-agents'
import type { Agent } from './model-agents'

/** agy's answer to one inbox model call. agy reports no model, token counts or cost. */
type AgyAnswer = { text: string | null; error: string | null }

/**
 * The agy route of a suite: the inbox model as the agy host calls it, and what its session runs on, as a session opened
 * with no prompt showed. `failure` says why the route cannot run, and then `ask` is null.
 */
type AgyRoute = {
  ask: ((prompt: string, system: string, kind: CallKind) => Promise<AgyAnswer>) | null
  settings: AcpSettings | null
  failure: string | null
  remove: () => void
}

/**
 * Starts `agy` with `args` under a sandbox that keeps it from the keychain, adding `--log-file logFile` when given, for
 * the host's `acpAsk` and `acpCheck`.
 */
const spawnKeptFromKeychain =
  (logFile?: string) => (args: string[], opts: { cwd: string; env: Record<string, string> }) =>
    spawn(
      'sandbox-exec',
      [
        '-p',
        `(version 1)(allow default)${NO_KEYCHAIN_RULE}`,
        agyCli,
        ...args,
        ...(logFile ? ['--log-file', logFile] : []),
      ],
      opts,
    )

/**
 * Starts the agy route: a scratch folder whose home holds only a copy of the person's sign-in file, and the host's own
 * `acpAsk` and `acpCheck` over it. Each call's agy folder links the copy, and the call reads nothing else of the
 * person's agy. Every agy start is kept from the keychain. Before any model call, it opens one session with no prompt,
 * as each call opens its own, with `checkSystem` as its agent's text, and reads agy's log of it to check that agy kept
 * its sign-in from the keychain. It never throws.
 */
export async function startAgyRoute(checkSystem: string): Promise<AgyRoute> {
  const signIn = personSignIn()
  if (signIn.error) return { ask: null, settings: null, failure: signIn.error, remove: () => undefined }
  const root = mkdtempSync(join(tmpdir(), 'inbox-eval-agy-'))
  const remove = removeOnExit(root)
  const home = join(root, 'home')
  const cliDir = join(home, '.gemini', 'antigravity-cli')
  const tmp = join(root, 'tmp')
  const dir = join(root, 'data')
  mkdirSync(cliDir, { recursive: true, mode: 0o700 })
  mkdirSync(tmp)
  mkdirSync(dir)
  copyFileSync(signIn.path, join(cliDir, SIGN_IN_FILE))
  // agy refreshes the sign-in by replacing a call folder's link with its own file, so no call writes this copy. Read-only,
  // a write through the link by a later agy fails instead of racing the other calls.
  chmodSync(join(cliDir, SIGN_IN_FILE), 0o400)
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    TMPDIR: tmp,
    USER: process.env.USER,
    AGY_CLI_DISABLE_AUTO_UPDATE: '1',
    ...FILE_SIGN_IN_ENV,
  }
  const config = { agy: agyCli, dir, personCliDir: cliDir, env, spawn: spawnKeptFromKeychain() }
  const checkLog = join(root, 'check.log')
  const why = { error: 'agy gave no answer' }
  const settings = await acpCheck({ ...config, spawn: spawnKeptFromKeychain(checkLog) })(checkSystem, r => {
    if (r.error) why.error = r.cause === 'sign-in' ? `${r.error}. Run agy and sign in.` : r.error
  })
  const reach = settings === null ? null : keychainReach(existsSync(checkLog) ? readFileSync(checkLog, 'utf8') : '')
  const failure =
    agyRouteFailure(settings, { model: INBOX_MODEL, thoughtLevel: INBOX_THOUGHT_LEVEL }, why.error) ??
    (reach && `an agy call could reach the keychain: ${reach}`)
  if (failure !== null) {
    remove()
    return { ask: null, settings, failure, remove: () => undefined }
  }
  const host = acpAsk(config)
  const ask = async (prompt: string, system: string, kind: CallKind): Promise<AgyAnswer> => {
    const heard = { error: 'agy gave no answer' }
    const text = await host(prompt, system, kind, r => {
      if (r.error) heard.error = r.error
      else if (r.cause === 'no-reply') heard.error = 'agy gave an empty reply'
    })

    return { text, error: text === null ? heard.error : null }
  }

  return { ask, settings, failure: null, remove }
}

const EXIT_SIGNALS: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP']

/**
 * Removes `folder` when the process exits, however the run ends: a normal end, `process.exit`, an uncaught throw or one
 * of `EXIT_SIGNALS`, which then ends the process as the signal would have. Returns the removal, to run sooner.
 */
function removeOnExit(folder: string): () => void {
  const remove = () => rmSync(folder, { recursive: true, force: true })
  const onSignal = (signal: NodeJS.Signals) => {
    remove()
    for (const s of EXIT_SIGNALS) process.removeListener(s, onSignal)
    process.kill(process.pid, signal)
  }
  process.once('exit', remove)
  for (const s of EXIT_SIGNALS) process.on(s, onSignal)

  return remove
}

const settingsText = (s: AcpSettings | null) =>
  `${s?.model ?? `${INBOX_MODEL}, though agy did not say so,`} at thought_level ${s?.thoughtLevel ?? 'unknown'}`

/** What `--preflight` prints for `agents`: the agy route's check, which calls no model, and the agents it has none for. */
export function preflightLine(agents: Agent[], agy: AgyRoute | null): string {
  if (agy?.failure) return `preflight: ${agy.failure}`
  const others = agents.filter(a => a !== 'agy')
  const none = others.length > 0 ? `. ${others.join(', ')}: no preflight` : ''
  if (!agy) return `preflight checked nothing${none}`

  return `preflight passed: agy, whose inbox model session runs ${settingsText(agy.settings)}${none}`
}
