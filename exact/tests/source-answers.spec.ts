import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, expect, test } from 'bun:test'
import { publishedSessionPath } from '../../core/remote/herdr'
import { emptySession } from '../../core/view/session-files'

const SESSION = '11111111-1111-4111-8111-111111111111'
const bridge = (name: string) => JSON.stringify(resolve(import.meta.dir, '../bridge', name))
let root = ''

afterEach(() => rm(root, { recursive: true, force: true }))

async function runtimeFile(name: string, value: unknown) {
  await writeFile(join(root, name), JSON.stringify(value))
  await chmod(join(root, name), 0o600)
}

async function outputOf(program: string, path: string) {
  await writeFile(join(root, 'program.ts'), program)
  const run = Bun.spawn([process.execPath, join(root, 'program.ts')], {
    env: { PATH: path, INBOX_RUNTIME_ROOT: root, XDG_STATE_HOME: join(root, 'state') },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
    run.exited,
  ])
  if (code !== 0) throw new Error(stderr)
  return JSON.parse(stdout.trim())
}

test('a Codex app that stops answering is named by its Mac, and only while a chat there had something open', async () => {
  root = await mkdtemp(join('/tmp', 'ixs-'))
  const socket = join(root, 'c.sock')
  const profile = 'a'.repeat(64)
  await runtimeFile('desktop-hosts.json', [{ socket, profile, name: 'This Mac' }])

  const { up, down, upAgain, quietDown } = await outputOf(
    `import net from 'node:net';
import { chmodSync, rmSync } from 'node:fs';
import { selectedView, sessionDirectory } from ${bridge('catalog.ts')};
const socket = ${JSON.stringify(socket)};
const session = ${JSON.stringify(emptySession())};
const start = asks => new Promise(ready => {
  const server = net.createServer(client => client.on('data', data => {
    const { operation } = JSON.parse(String(data));
    const now = Date.now();
    const chat = { id: '${SESSION}', name: 'Fix login', project: '/repo', working: false, available: true, fresh: true, error: '', asks, findings: 0, prs: 0 };
    const view = { sessionId: '${SESSION}', name: 'Fix login', projectFolder: '/repo', writtenAt: now, serverNow: now, version: '1', isFetchingPrs: false, remoteActions: [], remoteHistoryAfter: 0, receipts: {}, viewers: {}, session, warnings: [] };
    client.end(JSON.stringify({ ok: true, profile: '${profile}', result: operation === 'list' ? { version: 1, sessions: [chat] } : view }) + '\\n');
  }));
  server.listen(socket, () => { chmodSync(socket, 0o600); ready(server); });
});
const stop = server => new Promise(done => server.close(() => { rmSync(socket, { force: true }); done(); }));
const read = async () => {
  const { error } = await sessionDirectory();
  const { banners } = await selectedView('scope:all', 0);
  return { error, banners: banners.map(b => b.title + ' ' + b.body) };
};
const asking = await start(1);
const up = await read();
await stop(asking);
const down = await read();
const quiet = await start(0);
const upAgain = await read();
await stop(quiet);
const quietDown = await read();
console.log(JSON.stringify({ up, down, upAgain, quietDown }));`,
    `${join(import.meta.dir, 'blocked-hc')}:/usr/bin:/bin`,
  )
  const nothing = { error: '', banners: [] }
  expect(up).toEqual(nothing)
  expect(upAgain).toEqual(nothing)
  expect(quietDown).toEqual(nothing)
  expect(down.banners).toHaveLength(1)
  expect(down.banners[0]).toContain("Can't reach the Codex app on ")
  expect(down.banners[0]).toContain('"Fix login"')
  expect(down.error).toContain('the Codex app on ')
  expect(JSON.stringify(down)).not.toContain('This Mac')
})

test('a Mac too slow to answer keeps its last loaded sessions, and one that refuses reads as disconnected', async () => {
  root = await mkdtemp(join('/tmp', 'ixs-'))
  const appHome = join(root, 'app')
  const terminal = { address: 't1', state: 'live', foreground: { argv: ['claude'] } }
  const listed = { ...terminal, status: { app: 'claude-code', state: 'idle' }, labels: { 'inbox.session': SESSION } }
  await runtimeFile('session-connection.json', { session: SESSION, terminal: 't1', socket: join(root, 's'), appHome })
  const path = publishedSessionPath(appHome, SESSION)
  await mkdir(resolve(path, '..'), { recursive: true })
  const envelope = { format: 1, host: 'claude-code', agent: 'Claude', sessionId: SESSION, terminal: 't1' }
  await writeFile(path, JSON.stringify({ ...envelope, writtenAt: Date.now(), session: emptySession() }))
  const hc = join(root, 'hc')
  await writeFile(
    hc,
    `#!/bin/sh
case "$(cat ${join(root, 'mode')})" in slow) exec sleep 30 ;; refused) echo 'not connected' >&2; exit 1 ;; esac
case "$(cat)" in *machine.list*) result='{"machines":[]}' ;; *) result='${JSON.stringify({ terminals: [listed] })}' ;; esac
echo '{"jsonrpc":"2.0","id":1,"result":'"$result"'}'
`,
  )
  await chmod(hc, 0o700)

  const { answered, slow, refused } = await outputOf(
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
