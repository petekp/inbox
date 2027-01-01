import { chmod, mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { publishedSessionPath } from '../../core/remote/herdr'
import { emptySession } from '../../core/view/session-files'
import { SETTLED_MS } from '../../core/view/timing'
import { fixtureSession } from '../tools/fixture-state'
import { bridge, bridgeRoot, outputOf, runtimeFile, SESSION } from './bridge-program'

const FAR_SESSION = '22222222-2222-4222-8222-222222222222'

let root = ''

beforeEach(async () => {
  root = await bridgeRoot()
})
afterEach(() => rm(root, { recursive: true, force: true }))

const terminal = (address: string, session: string) => ({
  ...{ address, state: 'live', foreground: { argv: ['claude'] } },
  ...{ status: { app: 'claude-code', state: 'idle' }, labels: { 'inbox.session': session } },
})

async function twoComputers() {
  const homes = { here: join(root, 'app'), far: join(root, 'far') }
  await runtimeFile(root, 'session-connection.json', {
    ...{ session: SESSION, terminal: 't1', socket: join(root, 's'), appHome: homes.here },
  })
  await runtimeFile(root, 'remote-hosts.json', [{ name: 'studio', id: 'studio-id', appHome: homes.far }])
  const hc = join(root, 'hc')
  await writeFile(
    hc,
    `#!${process.execPath}
import { existsSync, readFileSync } from 'node:fs';
const [command, ...args] = process.argv.slice(2);
const ifFar = async () => { if (existsSync(${JSON.stringify(join(root, 'silent'))})) await Bun.sleep(Number(readFileSync(${JSON.stringify(join(root, 'silent'))}, 'utf8')) || 30_000); };
if (command === 'exec') {
  await ifFar();
  const ran = Bun.spawnSync(args.slice(args.indexOf('--') + 1));
  process.stdout.write(ran.stdout);
  process.exit(ran.exitCode);
}
const { id, method, params } = JSON.parse(await Bun.stdin.text());
if (method === 'file.read') await ifFar();
const result = {
  'machine.list': () => ({ machines: [{ name: 'studio', id: 'studio-id', state: 'connected' }] }),
  'terminal.list': () => (${JSON.stringify({ terminals: [terminal('t1', SESSION), terminal('studio/t2', FAR_SESSION)] })}),
  'terminal.get': () => (${JSON.stringify(terminal('studio/t2', FAR_SESSION))}),
  'file.read': () => ({ text: readFileSync(params.path, 'utf8'), first: 1, last: 1, lines: 1 }),
}[method]();
console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
`,
  )
  await chmod(hc, 0o700)
  const write = async (home: string, session: string, address: string, state: unknown) => {
    const file = publishedSessionPath(home, session)
    await mkdir(dirname(file), { recursive: true })
    const envelope = { format: 1, host: 'claude-code', agent: 'Claude', sessionId: session, terminal: address }
    await writeFile(file, JSON.stringify({ ...envelope, writtenAt: Date.now(), session: state }))
    return file
  }

  return {
    writeHere: (state: unknown) => write(homes.here, SESSION, 't1', state),
    writeFar: (state: unknown) => write(homes.far, FAR_SESSION, 't2', state),
  }
}

test('a change on this computer shows in time for its Undo while another computer does not answer, and the rows of that one stay', async () => {
  const { writeHere, writeFar } = await twoComputers()
  await writeFar(fixtureSession(Date.now()))
  const here = await writeHere(fixtureSession(Date.now()))
  const asking = await Bun.file(here).text()
  await writeHere(emptySession())
  const { before, after, tookMs } = await outputOf(
    root,
    `import { writeFileSync } from 'node:fs';
import { selectedView } from ${bridge('catalog.ts')};
const seen = async () => {
  const view = await selectedView('scope:all', 0, 'phone');
  return { here: view.asks.filter(a => a.id.includes('${SESSION}')).length, far: view.asks.filter(a => a.id.includes('${FAR_SESSION}')).length, banners: view.banners.length };
};
const before = await seen();
writeFileSync(${JSON.stringify(join(root, 'silent'))}, '');
await Bun.sleep(1100);
writeFileSync(${JSON.stringify(here)}, ${JSON.stringify(asking)});
const start = performance.now();
let after = await seen();
while (after.here === 0) after = await seen();
console.log(JSON.stringify({ before, after, tookMs: performance.now() - start }));
process.exit(0);`,
    `${root}:/usr/bin:/bin`,
  )
  expect(before.here).toBe(0)
  expect(before.far).toBeGreaterThan(0)
  expect(after).toEqual({ here: before.far, far: before.far, banners: before.banners })
  expect(tookMs).toBeLessThan(SETTLED_MS / 2)
}, 40_000)

test('a row pressed on a slow computer does not come back as it was before the press', async () => {
  const { writeFar } = await twoComputers()
  const far = await writeFar(emptySession())
  const pressed = await Bun.file(far).text()
  await writeFar(fixtureSession(Date.now()))
  const { before, after } = await outputOf(
    root,
    `import { writeFileSync } from 'node:fs';
import { selectedView } from ${bridge('catalog.ts')};
import { notePressedElsewhere } from ${bridge('federation.ts')};
const rows = async () => (await selectedView('scope:all', 0, 'phone')).asks.filter(a => a.id.includes('${FAR_SESSION}')).length;
const before = await rows();
writeFileSync(${JSON.stringify(join(root, 'silent'))}, '1500');
await Bun.sleep(1100);
writeFileSync(${JSON.stringify(far)}, ${JSON.stringify(pressed)});
notePressedElsewhere({ socket: ${JSON.stringify(join(root, 's'))}, machineId: 'studio-id', terminal: 'studio/t2', session: '${FAR_SESSION}' });
console.log(JSON.stringify({ before, after: await rows() }));
process.exit(0);`,
    `${root}:/usr/bin:/bin`,
  )
  expect(before).toBeGreaterThan(0)
  expect(after).toBe(0)
}, 40_000)
