import { expect, test } from 'bun:test'

import { isOnSharedDaemon } from '../../core/remote/codex-daemon'
import { follow } from '../src/follow'
import type { Where } from '../src/follow'

const DAEMON = '/opt/codex/bin/codex app-server --listen unix:// --analytics-default-enabled --managed-daemon'
const APP_SERVER = '/Applications/ChatGPT.app/Contents/Resources/codex app-server --analytics-default-enabled'

const ps = (...lines: string[]) => lines.join('\n')
const cli = (...args: string[]) => ({ pid: 200, argv: ['codex', ...args] })

test('a plain codex runs on the shared daemon when it started the daemon or the daemon ran before it', () => {
  expect(isOnSharedDaemon(cli(), ps('  200 1   03:32 codex', '  300 200 02:50 ' + DAEMON))).toBe(true)
  const npmChild = ps('200 1 03:32 node', '250 200 03:31 codex', '300 250 02:50 ' + DAEMON)
  expect(isOnSharedDaemon({ pid: 200, argv: ['node', '/opt/codex/bin/codex.js'] }, npmChild)).toBe(true)
  expect(isOnSharedDaemon(cli(), ps('  200 1   01:00 codex', '  300 1   00:35 ' + DAEMON))).toBe(true)
  expect(isOnSharedDaemon(cli(), ps('  200 1   01:00 codex', '  300 1 1-02:00:00 ' + DAEMON))).toBe(true)
  expect(isOnSharedDaemon(cli('resume', '--last'), ps('200 1 01:00 codex', '300 1 05:00 ' + DAEMON))).toBe(true)
  expect(isOnSharedDaemon(cli('-m', 'o3', 'fix it'), ps('200 1 01:00 codex', '300 1 05:00 ' + DAEMON))).toBe(true)
  const npm = { pid: 200, argv: ['node', '/usr/local/lib/node_modules/@openai/codex/bin/codex.js'] }
  expect(isOnSharedDaemon(npm, ps('200 1 01:00 node', '300 1 05:00 ' + DAEMON))).toBe(true)
})

test('a codex runs on its own server when an option keeps it off the daemon, or another started the daemon', () => {
  const older = ps('200 1 01:00 codex', '300 1 05:00 ' + DAEMON)
  const ownServer = [['--no-daemon'], ['-c', 'model="o3"'], ['-cmodel=o3'], ['--enable=x'], ['--search'], ['--oss']]
  const noConversation = [['exec', 'hi'], ['-m', 'o3', 'exec', 'hi'], ['--version']]
  for (const args of [...ownServer, ...noConversation]) expect(isOnSharedDaemon(cli(...args), older)).toBe(false)
  const npmExec = { pid: 200, argv: ['node', '/opt/codex/bin/codex.js', 'exec', 'hi'] }
  expect(isOnSharedDaemon(npmExec, older)).toBe(false)
  expect(isOnSharedDaemon(cli(), ps('200 1 03:32 codex', '300 1 02:50 ' + DAEMON))).toBe(false)
  expect(isOnSharedDaemon(cli(), ps('200 1 03:32 codex', '250 1 03:40 codex', '300 250 02:50 ' + DAEMON))).toBe(false)
  expect(isOnSharedDaemon(cli(), ps('200 1 01:00 codex', '300 1 05:00 ' + APP_SERVER))).toBe(false)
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
      state: 'live',
      report: { app: 'codex' },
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
