import { expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { UNSTARTABLE_CODE } from '../../core/domain/gh'
import type { Run } from '../../core/domain/gh'
import { activation, agyArgs, hostActivation } from '../src/activation'
import type { ActivationFacts } from '../src/activation'
import { fixture } from './replay'

const AGY_PID = 19310
const tui = fixture<{ tuiCommand: string }>('spike-plugin.json').tuiCommand
const print = fixture<{ argv: string }>('hooks-print.json').argv
const facts: ActivationFacts = {
  agyPid: AGY_PID,
  args: agyArgs(tui),
  terminal: 't31',
  foregroundPid: AGY_PID,
  hasHerdrLook: true,
}

const why = (f: ActivationFacts) => {
  const a = activation(f)
  return a.isHost ? null : a.why
}

function installHerdrLook(appHome: string) {
  const modDir = join(appHome, 'mods', 'inbox')
  mkdirSync(modDir, { recursive: true })
  writeFileSync(join(modDir, 'mod.json'), '{"name":"inbox"}\n')
  writeFileSync(
    join(modDir, 'main.js'),
    '// Built by herdr/build.ts \n// Built at 2026-12-10T00:00:00.000Z. 2 characters follow.\n{}\n',
  )
}

test('the recorded interactive agy in the foreground of its Herdr terminal with the look installed runs the host', () => {
  expect(activation(facts)).toEqual({ isHost: true, terminal: 't31' })
})

test('interactive options keep the host, including -i prompts that mention -p and options after --', () => {
  for (const args of [
    '-i fix the build',
    '-i fix git add -p',
    '--prompt-interactive fix it',
    '--prompt-interactive=fix git add -p',
    '-c',
    '-r 3fbb',
    '--resume=3fbb',
    '--mode plan',
    '--model gemini-4-neon-low',
    '-- -p ignored',
  ])
    expect(why({ ...facts, args: agyArgs(`/home/person/.local/bin/agy ${args}`) })).toBeNull()
})

test('the recorded agy -p run and other one-prompt runs stay out', () => {
  expect(why({ ...facts, args: agyArgs(print) })).toBe('agy runs one prompt and exits')
  for (const args of ['--print hi', '--prompt hi', '--prompt=hi', '--model gemini -p hi'])
    expect(why({ ...facts, args: agyArgs(`agy ${args}`) })).toBe('agy runs one prompt and exits')
})

test('agy subcommands stay out, including after global flags', () => {
  for (const command of ['acp', 'conversations', 'usage', 'plugin', 'update']) {
    expect(why({ ...facts, args: agyArgs(`/home/person/.local/bin/agy ${command} --yes`) })).toBe(
      `agy runs its ${command} command`,
    )
  }
  expect(why({ ...facts, args: agyArgs('/home/person/.local/bin/agy --disable-telemetry acp') })).toBe(
    'agy runs its acp command',
  )
  expect(why({ ...facts, args: agyArgs('/home/person/.local/bin/agy --model gemini-4-neon-low acp') })).toBe(
    'agy runs its acp command',
  )
})

test('missing Herdr look, non-foreground process, or non-agy parent stay out', () => {
  expect(why({ ...facts, hasHerdrLook: false })).toBe('the Herdr inbox look is not installed')
  expect(why({ ...facts, foregroundPid: 4242 })).toBe("agy is not the terminal's foreground program")
  expect(why({ ...facts, foregroundPid: null })).toBe("agy is not the terminal's foreground program")
  expect(why({ ...facts, terminal: null })).toBe('agy runs outside a Herdr terminal')
  expect(why({ ...facts, args: null })).toBe('the parent process is not agy')
  expect(why({ ...facts, args: agyArgs('node ./hook.mjs') })).toBe('the parent process is not agy')
})

test('hostActivation caches per pid and start time, uses C/UTC ps, prunes dead pids, and checks the Herdr look', async () => {
  const root = mkdtempSync(join(tmpdir(), 'inbox-agy-activation-'))
  const dir = join(root, 'activation')
  const appHome = join(root, 'herdr-app')
  installHerdrLook(appHome)
  mkdirSync(dir, { recursive: true })
  const deadFile = join(dir, '44444-Thu-Dec-10-18-00-00-2026.json')
  const liveFile = join(dir, '55555-Thu-Dec-10-18-00-00-2026.json')
  writeFileSync(deadFile, JSON.stringify({ isHost: false, why: 'stale' }))
  writeFileSync(liveFile, JSON.stringify({ isHost: true, terminal: 't9' }))
  try {
    let startedAt = 'Thu Dec 10 19:01:02 2026'
    let hcCalls = 0
    let psEnv: Record<string, string> | undefined
    const run: Run = async (args, opts) => {
      if (args[0] === 'ps') {
        psEnv = opts.env
        return { code: 0, stdout: `${startedAt}     ${tui}\n`, stderr: '' }
      }
      if (args[0] === '/missing/hc') return { code: UNSTARTABLE_CODE, stdout: '', stderr: '' }
      hcCalls += 1
      return { code: 0, stdout: JSON.stringify({ foreground: { pid: AGY_PID, argv: tui.split(' ') } }), stderr: '' }
    }
    const env = { HC_TERMINAL_ID: 't31', HERDR_APP_HOME: appHome }
    const decide = () =>
      hostActivation({
        run,
        hc: ['/missing/hc', 'hc'],
        agyPid: AGY_PID,
        env,
        dir,
        isRunning: pid => pid === AGY_PID || pid === 55555,
      })

    expect(await decide()).toEqual({ isHost: true, terminal: 't31' })
    expect(psEnv).toEqual({ LC_ALL: 'C', TZ: 'UTC' })
    expect(existsSync(deadFile)).toBe(false)
    expect(existsSync(liveFile)).toBe(true)

    expect(await decide()).toEqual({ isHost: true, terminal: 't31' })
    expect(hcCalls).toBe(1)

    startedAt = 'Thu Dec 10 21:44:09 2026'
    expect(await decide()).toEqual({ isHost: true, terminal: 't31' })
    expect(hcCalls).toBe(2)

    const withoutLook = await hostActivation({
      run,
      hc: ['hc'],
      agyPid: AGY_PID + 1,
      env: { HC_TERMINAL_ID: 't31', HERDR_APP_HOME: join(root, 'empty-app-home') },
      dir,
      isRunning: () => true,
    })
    expect(withoutLook).toEqual({ isHost: false, why: 'the Herdr inbox look is not installed' })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('hostActivation saves no decision when hc get fails or exits non-zero, so a later call can succeed', async () => {
  const root = mkdtempSync(join(tmpdir(), 'inbox-agy-hc-fail-'))
  const dir = join(root, 'activation')
  const appHome = join(root, 'herdr-app')
  installHerdrLook(appHome)
  try {
    let hcOk = false
    const run: Run = async args => {
      if (args[0] === 'ps') return { code: 0, stdout: `Thu Dec 10 19:01:02 2026 ${tui}\n`, stderr: '' }
      if (!hcOk) return { code: 1, stdout: '', stderr: 'socket busy' }
      return { code: 0, stdout: JSON.stringify({ foreground: { pid: AGY_PID } }), stderr: '' }
    }
    const call = () =>
      hostActivation({
        run,
        hc: ['hc'],
        agyPid: AGY_PID,
        env: { HC_TERMINAL_ID: 't31', HERDR_APP_HOME: appHome },
        dir,
        isRunning: () => true,
      })

    expect(await call()).toEqual({ isHost: false, why: 'could not read the Herdr terminal' })
    hcOk = true
    expect(await call()).toEqual({ isHost: true, terminal: 't31' })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
