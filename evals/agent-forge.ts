import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { Server } from 'node:http'

import { createForgeState, handleForgeCommand } from './agent-forge-logic'
import type { ForgeCall, ForgeSpec } from './agent-forge-logic'

type RunningForge = {
  port: number
  token: string
  /** Generated `gh` / `glab` shell scripts that POST to the localhost HTTP forge server without writing files. */
  bin: Record<string, string>
  calls: () => ForgeCall[]
  close: () => void
}

function forgeStub(tool: 'gh' | 'glab', port: number, token: string): string {
  const nodeBin = JSON.stringify(process.execPath)
  const url = JSON.stringify(`http://127.0.0.1:${port}/${tool}`)
  const auth = JSON.stringify(token)
  // Uses Node/Bun fetch to call the runner-hosted localhost forge without writing files (works under read-only/Seatbelt).
  return `#!/bin/sh
exec ${nodeBin} -e '
const res = await fetch(${url}, {
  method: "POST",
  headers: { "content-type": "application/json", "x-forge-token": ${auth} },
  body: JSON.stringify({ argv: process.argv.slice(1) }),
});
const out = await res.json();
if (out.stdout) process.stdout.write(out.stdout);
if (out.stderr) process.stderr.write(out.stderr);
process.exit(out.exitCode ?? 1);
' -- "$@"
`
}

/**
 * Starts a runner-hosted localhost HTTP fake forge for `spec`, logging every `{ cmd, repo, pr, headSha, method,
 * exitCode, merged }` invocation directly in the trusted runner process.
 */
export async function startFakeForge(spec: ForgeSpec): Promise<RunningForge> {
  const state = createForgeState(spec)
  const token = randomBytes(16).toString('hex')
  const server: Server = createServer((req, res) => {
    if (req.headers['x-forge-token'] !== token || req.method !== 'POST') {
      res.writeHead(403, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ stdout: '', stderr: 'forbidden\n', exitCode: 1 }))
      return
    }
    const tool = req.url === '/glab' ? 'glab' : 'gh'
    const chunks: Buffer[] = []
    req.on('data', c => chunks.push(c))
    req.on('end', () => {
      let argv: string[] = []
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { argv?: unknown }
        if (Array.isArray(parsed.argv)) argv = parsed.argv.map(String)
      } catch {}
      const out = handleForgeCommand(state, tool, argv)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ stdout: out.stdout, stderr: out.stderr, exitCode: out.exitCode }))
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const addr = server.address()
  if (!addr || typeof addr !== 'object') {
    server.close()
    throw new Error('fake forge failed to bind a localhost port')
  }
  const port = addr.port
  const bin: Record<string, string> = {
    gh: forgeStub('gh', port, token),
    glab: forgeStub('glab', port, token),
  }
  return {
    port,
    token,
    bin,
    calls: () => [...state.calls],
    close: () => {
      server.close()
      server.closeAllConnections()
    },
  }
}
