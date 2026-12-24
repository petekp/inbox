import { expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { UNSTARTABLE_CODE } from '../../core/domain/gh'
import type { Run } from '../../core/domain/gh'
import { activation, agyArgs, hostActivation } from '../src/activation'
import type { Activation, ActivationFacts } from '../src/activation'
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
  process: '19310-Thu-Dec-10-19-01-02-2026',
  agyPath: '/home/person/.local/bin/agy',
}

const why = (f: ActivationFacts) => {
  const a: Activation = activation(f)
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
  expect(activation(facts)).toEqual({
    isHost: true,
    mode: 'herdr',
    terminal: 't31',
    process: '19310-Thu-Dec-10-19-01-02-2026',
    agyPath: '/home/person/.local/bin/agy',
  })
})

test('Antigravity desktop language_server runs the host in desktop mode without Herdr', () => {
  expect(
    activation({
      ...facts,
      args: null,
      terminal: null,
      foregroundPid: null,
      hasHerdrLook: false,
      agyPath: null,
      isDesktop: true,
    }),
  ).toEqual({
    isHost: true,
    mode: 'desktop',
    process: facts.process,
    agyPath: null,
  })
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
    '--conversation 3fbb',
    '--effort high',
    '--project inbox',
    '--log-file /home/person/agy.log',
    '-- -p ignored',
  ])
    expect(why({ ...facts, args: agyArgs(`/home/person/.local/bin/agy ${args}`) })).toBeNull()
})

test('the recorded agy -p run and other one-prompt runs stay out, even after a value flag without a value', () => {
  expect(why({ ...facts, args: agyArgs(print) })).toBe('agy runs one prompt and exits')
  for (const args of ['--print hi', '--prompt hi', '--prompt=hi', '--model gemini -p hi', '-r -p hi'])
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

test('hostActivation saves process and agyPath per pid and start time, uses C/UTC ps, prunes dead pids, and checks the Herdr look, which a saved yes counts as to be installed', async () => {
  const root = mkdtempSync(join(tmpdir(), 'inbox-agy-activation-'))
  const dir = join(root, 'activation')
  const appHome = join(root, 'herdr-app')
  installHerdrLook(appHome)
  mkdirSync(dir, { recursive: true })
  const deadFile = join(dir, '44444-Thu-Dec-10-18-00-00-2026.json')
  const liveFile = join(dir, '55555-Thu-Dec-10-18-00-00-2026.json')
  writeFileSync(deadFile, JSON.stringify({ isHost: false, why: 'stale' }))
  writeFileSync(liveFile, JSON.stringify({ isHost: true, terminal: 't9', process: '55555-old', agyPath: 'agy' }))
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

    const expected: Activation = {
      isHost: true,
      mode: 'herdr',
      terminal: 't31',
      process: `${AGY_PID}-Thu-Dec-10-19-01-02-2026`,
      agyPath: '/home/person/.local/bin/agy',
    }
    expect(await decide()).toEqual(expected)
    expect(psEnv).toEqual({ LC_ALL: 'C', TZ: 'UTC' })
    expect(existsSync(deadFile)).toBe(false)
    expect(existsSync(liveFile)).toBe(true)
    expect(JSON.parse(readFileSync(join(dir, `${expected.process}.json`), 'utf8'))).toEqual({ ...expected, format: 3 })

    expect(await decide()).toEqual(expected)
    expect(hcCalls).toBe(1)

    startedAt = 'Thu Dec 10 21:44:09 2026'
    expect(await decide()).toEqual({
      isHost: true,
      mode: 'herdr',
      terminal: 't31',
      process: `${AGY_PID}-Thu-Dec-10-21-44-09-2026`,
      agyPath: '/home/person/.local/bin/agy',
    })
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

    const yesAppHome = join(root, 'yes-app-home')
    mkdirSync(join(yesAppHome, 'inbox'), { recursive: true })
    writeFileSync(join(yesAppHome, 'inbox', 'herdr-mod.json'), JSON.stringify({ format: 1, answer: 'yes', at: 1 }))
    startedAt = 'Thu Dec 10 22:00:00 2026'
    const toInstall = await hostActivation({
      run,
      hc: ['hc'],
      agyPid: AGY_PID,
      env: { HC_TERMINAL_ID: 't31', HERDR_APP_HOME: yesAppHome },
      dir,
      isRunning: () => true,
    })
    expect(toInstall).toMatchObject({ isHost: true, terminal: 't31' })

    const inPane = await hostActivation({
      run,
      hc: ['hc'],
      agyPid: AGY_PID + 2,
      env: { HERDR_PANE_ID: 'p1', HC_TERMINAL_ID: 't31', HERDR_APP_HOME: appHome },
      dir,
      isRunning: () => true,
    })
    expect(inPane).toEqual({ isHost: false, why: 'agy runs outside a Herdr terminal' })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('hostActivation saves no decision, and answers undecided, when hc get fails, exits non-zero, or reports no foreground pid', async () => {
  const root = mkdtempSync(join(tmpdir(), 'inbox-agy-hc-fail-'))
  const dir = join(root, 'activation')
  const appHome = join(root, 'herdr-app')
  installHerdrLook(appHome)
  try {
    let mode: 'fail' | 'no-pid' | 'bad-json' | 'ok' = 'fail'
    const run: Run = async args => {
      if (args[0] === 'ps') return { code: 0, stdout: `Thu Dec 10 19:01:02 2026 ${tui}\n`, stderr: '' }
      if (mode === 'fail') return { code: 1, stdout: '', stderr: 'socket busy' }
      if (mode === 'no-pid')
        return { code: 0, stdout: JSON.stringify({ status: { app: 'antigravity', state: 'idle' } }), stderr: '' }
      if (mode === 'bad-json') return { code: 0, stdout: 'not json', stderr: '' }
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

    expect(await call()).toEqual({ isHost: false, why: 'could not read the Herdr terminal', isUndecided: true })
    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([])

    mode = 'no-pid'
    expect(await call()).toEqual({
      isHost: false,
      why: "agy is not the terminal's foreground program",
      isUndecided: true,
    })
    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([])

    mode = 'bad-json'
    expect(await call()).toEqual({
      isHost: false,
      why: "agy is not the terminal's foreground program",
      isUndecided: true,
    })
    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([])

    mode = 'ok'
    expect(await call()).toEqual({
      isHost: true,
      mode: 'herdr',
      terminal: 't31',
      process: `${AGY_PID}-Thu-Dec-10-19-01-02-2026`,
      agyPath: '/home/person/.local/bin/agy',
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('hostActivation reads an agy path that has spaces, two in a row too, into a decision saved in the earlier format, keeps its answer while another program holds the terminal, and decides nothing while ps cannot name the program', async () => {
  const root = mkdtempSync(join(tmpdir(), 'inbox-agy-space-'))
  const appHome = join(root, 'herdr-app')
  installHerdrLook(appHome)
  try {
    for (const program of ['/opt/Agent Tools/agy', '/opt/Agent  Tools/agy']) {
      let isProgramUnread = true
      const run: Run = async args => {
        if (args[0] !== 'ps')
          return { code: 0, stdout: JSON.stringify({ foreground: { pid: AGY_PID + 1 } }), stderr: '' }
        const isProgramOnly = args.includes('comm=') && !args.includes('command=')
        if (isProgramOnly && isProgramUnread) return { code: 1, stdout: '', stderr: 'timed out' }
        const stdout = isProgramOnly ? `${program}\n` : `Thu Dec  3 19:01:02 2026     ${program} --model example\n`
        return { code: 0, stdout, stderr: '' }
      }
      const dir = join(root, 'activation', program.replaceAll(' ', '_').replaceAll('/', '-'))
      const call = () =>
        hostActivation({
          run,
          hc: ['hc'],
          agyPid: AGY_PID,
          env: { HC_TERMINAL_ID: 't31', HERDR_APP_HOME: appHome },
          dir,
          isRunning: () => true,
        })
      expect(await call()).toEqual({ isHost: false, why: 'the parent process is not agy', isUndecided: true })
      expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([])
      const processId = `${AGY_PID}-Thu-Dec-3-19-01-02-2026`
      mkdirSync(dir, { recursive: true })
      writeFileSync(
        join(dir, `${processId}.json`),
        JSON.stringify({ isHost: true, terminal: 't31', process: processId, agyPath: 'Tools/agy' }),
      )
      isProgramUnread = false
      const decided = {
        isHost: true as const,
        mode: 'herdr' as const,
        terminal: 't31',
        process: processId,
        agyPath: program,
      }
      expect(await call()).toEqual(decided)
      isProgramUnread = true
      expect(await call()).toEqual(decided)
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('hostActivation re-evaluates format-2 false decisions and activates Antigravity desktop language_server', async () => {
  const root = mkdtempSync(join(tmpdir(), 'inbox-agy-desktop-'))
  const dir = join(root, 'activation')
  mkdirSync(dir, { recursive: true })
  const processId = '93562-Thu-Dec-24-05-47-02-2026'
  writeFileSync(
    join(dir, `${processId}.json`),
    JSON.stringify({ isHost: false, why: 'the parent process is not agy', format: 2 }),
  )
  const comm = '/Applications/Antigravity.app/Contents/Resources/bin/language_server'
  const cmd = `${comm} --standalone --override_ide_name antigravity --subclient_type hub --app_data_dir antigravity`
  try {
    const run: Run = async args => {
      if (args.includes('comm=') && !args.includes('command=')) return { code: 0, stdout: `${comm}\n`, stderr: '' }
      if (args[0] === 'ps') return { code: 0, stdout: `Thu Dec 24 05:47:02 2026     ${cmd}\n`, stderr: '' }
      return { code: 1, stdout: '', stderr: 'hc should not be called' }
    }
    const decision = await hostActivation({
      run,
      hc: ['hc'],
      agyPid: 93562,
      env: {},
      dir,
      isRunning: () => true,
    })
    expect(decision).toEqual({ isHost: true, mode: 'desktop', process: processId, agyPath: null })
    expect(JSON.parse(readFileSync(join(dir, `${processId}.json`), 'utf8'))).toEqual({
      ...decision,
      format: 3,
    })

    const cliId = '93563-Thu-Dec-24-05-47-03-2026'
    writeFileSync(
      join(dir, `${cliId}.json`),
      JSON.stringify({ isHost: false, why: 'the Herdr inbox look is not installed', format: 2 }),
    )
    const cliRun: Run = async args => {
      if (args.includes('comm=') && !args.includes('command='))
        return { code: 0, stdout: `${tui.split(' ')[0]}\n`, stderr: '' }
      if (args[0] === 'ps') return { code: 0, stdout: `Thu Dec 24 05:47:03 2026     ${tui}\n`, stderr: '' }
      return { code: 1, stdout: '', stderr: 'hc should not be called' }
    }
    const cliDecision = await hostActivation({
      run: cliRun,
      hc: ['hc'],
      agyPid: 93563,
      env: { HC_TERMINAL_ID: 't31' },
      dir,
      isRunning: () => true,
    })
    expect(cliDecision).toEqual({ isHost: false, why: 'the Herdr inbox look is not installed' })
    expect(JSON.parse(readFileSync(join(dir, `${cliId}.json`), 'utf8')).format).toBe(3)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
