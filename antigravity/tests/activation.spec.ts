import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Run } from '../../core/domain/gh'
import { activation, hostActivation } from '../src/activation'
import type { ActivationFacts } from '../src/activation'
import { fixture } from './replay'

const AGY_PID = 19310
const tui = fixture<{ tuiCommand: string }>('spike-plugin.json').tuiCommand
const print = fixture<{ argv: string }>('hooks-print.json').argv
const facts: ActivationFacts = { agyPid: AGY_PID, command: tui, terminal: 't31', foregroundPid: AGY_PID }
const why = (f: ActivationFacts) => {
  const a = activation(f)
  return a.isHost ? null : a.why
}

test('the recorded interactive agy in the foreground of its Herdr terminal runs the host', () => {
  expect(activation(facts)).toEqual({ isHost: true, terminal: 't31' })
})

test('interactive options keep the host, though --prompt-interactive starts like --prompt', () => {
  for (const args of [
    '-i fix the build',
    '--prompt-interactive fix it',
    '-c',
    '-r 3fbb',
    '--resume=3fbb',
    '--mode plan',
  ])
    expect(why({ ...facts, command: `/home/person/.local/bin/agy ${args}` })).toBeNull()
})

test('the recorded agy -p run and other one-prompt runs stay out', () => {
  expect(why({ ...facts, command: print })).toBe('agy runs one prompt and exits')
  for (const args of ['--print hi', '--prompt hi', '--prompt=hi'])
    expect(why({ ...facts, command: `agy ${args}` })).toBe('agy runs one prompt and exits')
})

test('agy subcommands stay out, the inbox model call and its conversation clean among them', () => {
  for (const command of ['acp', 'conversations', 'usage', 'plugin', 'update'])
    expect(why({ ...facts, command: `/home/person/.local/bin/agy ${command} --yes` })).toBe(
      `agy runs its ${command} command`,
    )
})

test('an agy that is not the foreground of the terminal it inherited stays out', () => {
  expect(why({ ...facts, foregroundPid: 4242 })).toBe("agy is not the terminal's foreground program")
  expect(why({ ...facts, foregroundPid: null })).toBe("agy is not the terminal's foreground program")
  expect(why({ ...facts, terminal: null })).toBe('agy runs outside a Herdr terminal')
  expect(why({ ...facts, command: null })).toBe('the parent process is not agy')
  expect(why({ ...facts, command: 'node ./hook.mjs' })).toBe('the parent process is not agy')
})

test('the decision is made once per agy process and read back at later hooks, until the pid names a new process', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'inbox-agy-activation-'))
  try {
    const calls: string[][] = []
    let startedAt = 'Thu Dec 10 19:01:02 2026'
    const run: Run = async args => {
      calls.push(args)
      if (args[0] === 'ps') return { code: 0, stdout: `${startedAt}     ${tui}\n`, stderr: '' }
      return { code: 0, stdout: JSON.stringify({ foreground: { pid: AGY_PID, argv: tui.split(' ') } }), stderr: '' }
    }
    const decide = () => hostActivation({ run, hc: 'hc', agyPid: AGY_PID, env: { HC_TERMINAL_ID: 't31' }, dir })
    expect(await decide()).toEqual({ isHost: true, terminal: 't31' })
    expect(await decide()).toEqual({ isHost: true, terminal: 't31' })
    expect(calls).toEqual([
      ['ps', '-ww', '-o', 'lstart=', '-o', 'command=', '-p', String(AGY_PID)],
      ['hc', 'get', 't31', '--json'],
      ['ps', '-ww', '-o', 'lstart=', '-o', 'command=', '-p', String(AGY_PID)],
    ])
    startedAt = 'Thu Dec 10 21:44:09 2026'
    await decide()
    expect(calls.filter(args => args[0] === 'hc').length).toBe(2)
    const gone: Run = async () => ({ code: 1, stdout: '', stderr: '' })
    expect(await hostActivation({ run: gone, hc: 'hc', agyPid: AGY_PID, env: {}, dir })).toEqual({
      isHost: false,
      why: 'the parent process is not agy',
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
