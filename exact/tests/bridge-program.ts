import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { publishedSessionPath } from '../../core/remote/herdr'

export const SESSION = '11111111-1111-4111-8111-111111111111'
export const bridge = (name: string) => JSON.stringify(resolve(import.meta.dir, '../bridge', name))
export const bridgeRoot = () => mkdtemp(join('/tmp', 'ixs-'))

export async function runtimeFile(root: string, name: string, value: unknown) {
  await writeFile(join(root, name), JSON.stringify(value))
  await chmod(join(root, name), 0o600)
}

export async function outputOf(root: string, program: string, path: string) {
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

export async function herdrHome(root: string) {
  const appHome = join(root, 'app')
  await runtimeFile(root, 'session-connection.json', {
    ...{ session: SESSION, terminal: 't1', socket: join(root, 's'), appHome },
  })
  const terminal = {
    ...{ address: 't1', state: 'live', foreground: { argv: ['claude'] } },
    ...{ status: { app: 'claude-code', state: 'idle' }, labels: { 'inbox.session': SESSION } },
  }
  const answer = (terminals: object[]) => JSON.stringify({ terminals })
  const hc = join(root, 'hc')
  await writeFile(
    hc,
    `#!/bin/sh
terminals='${answer([terminal])}'
case "$(cat ${join(root, 'mode')})" in
  slow) exec sleep 30 ;;
  refused) echo 'not connected' >&2; exit 1 ;;
  ended) terminals='${answer([])}' ;;
  moved) terminals='${answer([{ ...terminal, address: 't2' }])}' ;;
esac
case "$(cat)" in *machine.list*) result='{"machines":[]}' ;; *) result="$terminals" ;; esac
echo '{"jsonrpc":"2.0","id":1,"result":'"$result"'}'
`,
  )
  await chmod(hc, 0o700)
  const file = publishedSessionPath(appHome, SESSION)
  await mkdir(dirname(file), { recursive: true })
  const envelope = { format: 1, host: 'claude-code', agent: 'Claude', sessionId: SESSION }

  const published = (session: unknown, terminal = 't1') =>
    JSON.stringify({ ...envelope, terminal, writtenAt: Date.now(), session })

  return { file, published }
}
