import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import net from 'node:net'
import { join, resolve } from 'node:path'
import { expect, test } from 'bun:test'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { emptySession } from '../../core/view/session-files'

test('Codex desktop selectedView gates read-only actions', async () => {
  const now = 1_700_000_000_000
  const root = await mkdtemp(join('/tmp', 'icx-'))
  const sockPath = join(root, 'c.sock')
  const profile = 'a'.repeat(64)
  const sessionId = '11111111-1111-4111-8111-111111111111'
  const session = structuredClone(emptySession())
  session.ledger.items.push({
    id: 'i1',
    kind: 'question',
    label: null,
    ask: 'Ship it?',
    options: ['Yes', 'No'],
    rec: null,
    helps: [],
    turn: 1,
    at: now - 60_000,
    from: 'record',
  })
  const server = net.createServer(socket => {
    let buf = ''
    socket.on('data', chunk => {
      buf += chunk.toString('utf8')
      const end = buf.indexOf('\n')
      if (end < 0) return
      const req = JSON.parse(buf.slice(0, end)) as { operation?: string }
      const result =
        req.operation === 'list'
          ? {
              version: 1,
              sessions: [
                {
                  id: sessionId,
                  name: 'Codex session',
                  project: '/tmp/repo',
                  working: false,
                  available: true,
                  fresh: true,
                  error: '',
                  asks: 0,
                  findings: 0,
                  prs: 0,
                },
              ],
            }
          : {
              sessionId,
              name: 'Codex session',
              projectFolder: '/tmp/repo',
              writtenAt: now,
              serverNow: now,
              version: '1',
              isFetchingPrs: false,
              remoteActions: REMOTE_ACTIONS,
              remoteHistoryAfter: 0,
              receipts: {},
              viewers: {},
              session,
              warnings: [],
            }
      socket.end(JSON.stringify({ ok: true, profile, result }) + '\n')
    })
  })
  try {
    await new Promise<void>(ok => server.listen(sockPath, ok))
    await chmod(sockPath, 0o600)
    const hostsFile = join(root, 'desktop-hosts.json')
    await writeFile(hostsFile, JSON.stringify([{ socket: sockPath, profile, name: 'Codex' }]))
    await chmod(hostsFile, 0o600)
    const catalogPath = resolve(import.meta.dir, '../bridge/catalog.ts')
    const probe = join(root, 'probe.ts')
    await writeFile(
      probe,
      `import { sessionDirectory, selectedView } from ${JSON.stringify(catalogPath)};
const dir = await sessionDirectory();
const entry = dir.entries.find(e => e.agent === 'Codex');
if (!entry) throw new Error('Missing Codex session');
const view = await selectedView(entry.id, 0, '', { folds: [], collapsed: [], collapses: [] });
console.log(JSON.stringify({ readOnly: view.readOnly, answerDisabled: view.asks[0]?.shownActions[0]?.disabled ?? null }));`,
    )
    const runProbe = async (protocol: string) => {
      const proc = Bun.spawn([process.execPath, probe], {
        env: {
          PATH: `${join(import.meta.dir, 'blocked-hc')}:${process.env.PATH ?? '/usr/bin:/bin'}`,
          INBOX_RUNTIME_ROOT: root,
          INBOX_EXPERIMENTAL_PROTOCOL: protocol,
          XDG_STATE_HOME: join(root, 'state'),
        },
        stdout: 'pipe',
        stderr: 'pipe',
      })
      const [stdout, stderr, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ])
      if (code !== 0) throw new Error(`Probe failed (${code}): ${stderr}`)
      return JSON.parse(stdout.trim()) as {
        readOnly: boolean
        answerDisabled: boolean | null
      }
    }
    const writable = await runProbe('2')
    expect(writable).toEqual({ readOnly: false, answerDisabled: false })
    const readOnly = await runProbe('1')
    expect(readOnly).toEqual({ readOnly: true, answerDisabled: true })
  } finally {
    server.close()
    await rm(root, { recursive: true, force: true })
  }
})
