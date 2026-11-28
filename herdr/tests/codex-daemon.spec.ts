import { expect, test } from 'bun:test'

import { isOnSharedDaemon } from '../../core/remote/codex-daemon'
import { follow } from '../src/follow'
import type { Where } from '../src/follow'

const DAEMON = '/opt/codex/bin/codex app-server --listen unix:// --analytics-default-enabled --managed-daemon'
const APP_SERVER = '/Applications/ChatGPT.app/Contents/Resources/codex app-server --analytics-default-enabled'

const ps = (...lines: string[]) => lines.join('\n')
const cli = (...args: string[]) => ({ pid: 200, argv: ['codex', ...args] })

test('a plain codex runs on the shared daemon when it started the daemon or the daemon ran before it', () => {
  expect(isOnSharedDaemon(cli(), ps('  200   100   01:00 codex', '  300   200   00:59 ' + DAEMON))).toBe(true)
  expect(isOnSharedDaemon(cli(), ps('  200   100   01:00 codex', '  300     1 1-02:00:00 ' + DAEMON))).toBe(true)
  expect(isOnSharedDaemon(cli('resume', '--last'), ps('200 100 01:00 codex', '300 1 05:00 ' + DAEMON))).toBe(true)
})

test('a codex runs on its own server when an option keeps it off the daemon, or the daemon started after it', () => {
  const older = ps('200 100 01:00 codex', '300 1 05:00 ' + DAEMON)
  for (const args of [
    ['--no-daemon'],
    ['-c', 'model="o3"'],
    ['-cmodel=o3'],
    ['--enable=x'],
    ['--search'],
    ['exec', 'hi'],
  ])
    expect(isOnSharedDaemon(cli(...args), older)).toBe(false)
  expect(isOnSharedDaemon(cli(), ps('200 100 01:00 codex', '300 1 00:30 ' + DAEMON))).toBe(false)
  expect(isOnSharedDaemon(cli(), ps('200 100 01:00 codex', '300 1 05:00 ' + APP_SERVER))).toBe(false)
  expect(isOnSharedDaemon(cli(), ps('300 1 05:00 ' + DAEMON))).toBe(false)
})

const codexTerminal = (address: string): Where => ({
  focused: { tab: 'tab1', terminal: address },
  panes: [{ tab: 'tab1', terminal: address }],
  terminals: [
    {
      address,
      labels: {},
      program: { key: 'codex', name: 'Codex', shell: false },
      foreground: { pid: 200, argv: ['codex'] },
    },
  ],
})

test('the look asks about a Codex only in a terminal on this machine', () => {
  const asked: number[] = []
  const isOn = (c: { pid: number }) => (asked.push(c.pid), true)
  expect(follow(codexTerminal('t1'), 'tab1', null, isOn)).toMatchObject({ is: 'no-inbox', isCodexOnSharedDaemon: true })
  expect(follow(codexTerminal('m2/t1'), 'tab1', null, isOn)).toMatchObject({ isCodexOnSharedDaemon: false })
  expect(asked).toEqual([200])
})
