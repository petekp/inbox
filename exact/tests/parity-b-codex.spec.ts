import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import net from 'node:net'
import { join, resolve } from 'node:path'
import { expect, test } from 'bun:test'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { emptySession } from '../../core/view/session-files'

test('Codex desktop selectedView updates rowVersion when Show earlier expands closed PRs and gates read-only actions', async () => {
  const now = 1_700_000_000_000
  const root = await mkdtemp(join('/tmp', 'icx-'))
  const sockPath = join(root, 'c.sock')
  const profile = 'a'.repeat(64)
  const sessionId = '11111111-1111-4111-8111-111111111111'
  const session = structuredClone(emptySession())
  for (let i = 0; i < 5; i++) {
    const ref = `acme/codex#${i + 1}`
    session.lastActions[`pr:${ref}`] = {
      kind: 'mark',
      action: 'pr-dismiss',
      text: 'Dismissed',
      at: now - (i + 1) * 60_000,
      turnsStarted: 1,
      prTitle: `Codex PR ${i + 1}`,
    }
  }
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
const first = await selectedView(entry.id, 0, '', { folds: ['pr'], earlier: [], collapsed: [], collapses: [] });
const more = await selectedView(entry.id, 0, '', { folds: ['pr'], earlier: ['pr'], collapsed: [], collapses: [] });
console.log(JSON.stringify({ firstCount: first.prClosed.length, moreCount: more.prClosed.length, sameVersion: first.rowVersion === more.rowVersion, readOnly: first.readOnly, firstReopenDisabled: first.prClosed[0]?.actions[0]?.disabled ?? null }));`,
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
        firstCount: number
        moreCount: number
        sameVersion: boolean
        readOnly: boolean
        firstReopenDisabled: boolean | null
      }
    }
    const writable = await runProbe('2')
    expect(writable).toEqual({
      firstCount: 3,
      moreCount: 5,
      sameVersion: false,
      readOnly: false,
      firstReopenDisabled: false,
    })
    const readOnly = await runProbe('1')
    expect(readOnly).toEqual({
      firstCount: 3,
      moreCount: 5,
      sameVersion: false,
      readOnly: true,
      firstReopenDisabled: true,
    })
  } finally {
    server.close()
    await rm(root, { recursive: true, force: true })
  }
})
