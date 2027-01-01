import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { emptySession } from '../../core/view/session-files'
import { fixtureSession } from '../tools/fixture-state'
import { bridge, bridgeRoot, herdrHome, outputOf, runtimeFile, SESSION } from './bridge-program'

const profile = 'a'.repeat(64)
let root = ''

beforeEach(async () => {
  root = await bridgeRoot()
})
afterEach(() => rm(root, { recursive: true, force: true }))

async function withCodexApp(name: string, body: string) {
  const socket = join(root, 'c.sock')
  await runtimeFile(root, 'desktop-hosts.json', [{ socket, profile, name }])
  const asking = fixtureSession(Date.now())
  asking.presence.isTurnRunning = false
  return outputOf(
    root,
    `import net from 'node:net';
import os from 'node:os';
import { chmodSync, rmSync } from 'node:fs';
import { mock } from 'bun:test';
let computer = os.hostname();
mock.module('node:os', () => ({ ...os, default: os, hostname: () => computer }));
const { selectedView, sessionDirectory } = await import(${bridge('catalog.ts')});
const { desktopKeyOf } = await import(${bridge('desktop.ts')});
const socket = ${JSON.stringify(socket)};
const sessions = ${JSON.stringify([emptySession(), asking])};
const start = (asks, isShared = true, available = true, unsent = undefined) => new Promise(ready => {
  const server = net.createServer(client => client.on('data', data => {
    const { operation } = JSON.parse(String(data));
    const now = Date.now();
    const chat = { id: '${SESSION}', name: 'Fix login', project: '/repo', working: false, available, fresh: true, error: available ? '' : 'Could not read it.', asks, findings: 0, prs: 0, unsent };
    const view = { sessionId: '${SESSION}', name: 'Fix login', projectFolder: '/repo', writtenAt: now, serverNow: now, version: '1', isFetchingPrs: false, remoteActions: [], remoteHistoryAfter: 0, receipts: {}, viewers: {}, session: sessions[asks], warnings: [] };
    client.end(JSON.stringify({ ok: true, profile: '${profile}', result: operation === 'list' ? { version: 1, sessions: isShared ? [chat] : [] } : view }) + '\\n');
  }));
  server.listen(socket, () => { chmodSync(socket, 0o600); ready(server); });
});
const stop = server => new Promise(done => server.close(() => { rmSync(socket, { force: true }); done(); }));
const read = async () => {
  const { error, entries } = await sessionDirectory();
  const { banners } = await selectedView('scope:all', 0);
  const chat = entries.find(e => e.session === '${SESSION}');
  const listed = Object.fromEntries(entries.map(e => [e.name, { attention: e.attention, fresh: e.fresh }]));
  return { error, listed, banners: banners.map(b => b.title + ' ' + b.body), key: chat ? desktopKeyOf(chat) : null };
};
${body}`,
    `${join(import.meta.dir, 'blocked-hc')}:/usr/bin:/bin`,
  )
}

test('a Codex app that stops answering is named by its Mac, and only while a chat there had something open', async () => {
  const { up, down, upAgain, quietDown } = await withCodexApp(
    'This Mac',
    `const asking = await start(1);
const up = await read();
await stop(asking);
const down = await read();
const quiet = await start(0);
const upAgain = await read();
await stop(quiet);
const quietDown = await read();
console.log(JSON.stringify({ up, down, upAgain, quietDown }));`,
  )
  const nothing = { error: '', banners: [] }
  expect(up).toMatchObject(nothing)
  expect(upAgain).toMatchObject(nothing)
  expect(quietDown).toMatchObject(nothing)
  expect(down.banners).toHaveLength(1)
  expect(down.banners[0]).toContain("Can't reach the Codex app on ")
  expect(down.banners[0]).toContain('"Fix login"')
  expect(down.error).toContain('the Codex app on ')
  expect(JSON.stringify([down.error, down.banners])).not.toContain('This Mac')
})

test('a quiet chat the Codex app can no longer read gets a notice, also once the app is gone', async () => {
  const { quiet, unread, down } = await withCodexApp(
    'Studio',
    `const readable = await start(0);
const quiet = await read();
await stop(readable);
const damaged = await start(0, true, false);
const unread = await read();
await stop(damaged);
console.log(JSON.stringify({ quiet, unread, down: await read() }));`,
  )
  expect(quiet.banners).toEqual([])
  expect(unread.banners).toHaveLength(1)
  expect(unread.banners[0]).toContain('"Fix login"')
  expect(down.banners).toHaveLength(1)
})

test('the list names a message that waits in a Codex chat, on the chat and on All sessions', async () => {
  const { listed } = await withCodexApp(
    'Studio',
    `await start(0, true, true, 'Fix');
console.log(JSON.stringify(await read()));
process.exit(0);`,
  )
  expect(listed).toEqual({
    'All sessions': { attention: 'Not sent until you write in Fix login: Fix', fresh: true },
    'Fix login': { attention: 'Not sent until you write: Fix', fresh: true },
  })
})

test('a helper that starts while Codex is closed warns when the only chats it saved have ended', async () => {
  await withCodexApp(
    'Studio',
    `const shared = await start(0);
await read();
await stop(shared);
const unshared = await start(0, false);
await read();
await stop(unshared);
console.log('{}');`,
  )
  const { banners, listed } = await withCodexApp('Studio', 'console.log(JSON.stringify(await read()));')
  expect(listed['All sessions']).toEqual({ attention: '', fresh: false })
  expect(banners).toHaveLength(1)
  expect(banners[0]).toContain("Can't reach the Codex app on Studio")
})

for (const [name, first] of [
  ['', 'office'],
  ['This Mac', 'This Mac'],
] as const)
  test(`a chat keeps its key when the network renames a computer set up as "${name}"`, async () => {
    const keyOn = (computer: string) =>
      withCodexApp(
        name,
        `computer = '${computer}';
const server = await start(0);
const { key } = await read();
await stop(server);
console.log(JSON.stringify(key));`,
      )
    expect(await keyOn('office')).toBe(`codex-desktop:${first}:${SESSION}`)
    expect(await keyOn('cafe')).toBe(`codex-desktop:${first}:${SESSION}`)
  })

test('a Mac too slow to answer keeps its last loaded sessions, and one that refuses reads as disconnected', async () => {
  const { file, published } = await herdrHome(root)
  await Bun.write(file, published(emptySession()))

  const { answered, slow, refused } = await outputOf(
    root,
    `import { writeFileSync } from 'node:fs';
import { sessionDirectory } from ${bridge('catalog.ts')};
const read = async mode => {
  writeFileSync(${JSON.stringify(join(root, 'mode'))}, mode);
  const { entries, error } = await sessionDirectory();
  return { error, states: entries.filter(e => e.session === '${SESSION}').map(e => e.state) };
};
console.log(JSON.stringify({ answered: await read('up'), slow: await read('slow'), refused: await read('refused') }));
process.exit(0);`,
    `${root}:/usr/bin:/bin`,
  )
  expect(answered).toEqual({ error: '', states: ['active'] })
  expect(slow.states).toEqual(['active'])
  expect(slow.error).toContain('slow to answer')
  expect(refused.states).toEqual(['disconnected'])
  expect(refused.error).toContain("Can't reach Herdr on ")
}, 20_000)
