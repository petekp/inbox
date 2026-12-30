import type { Run } from '../../core/domain/gh'
import { isPidRunning } from '../../node-host/pid'

/** A running macOS app: its process, and the id macOS gives that launch of it, as `ASN:0x0-0x33033`. */
export type HostApp = { pid: number; asn: string }

const COMMAND_TIMEOUT_MS = 2000

/** Hiding an app hides its pages up to 80 ms before macOS names the next front app. */
const FRONT_SETTLE_MS = 150

async function outputOf(run: Run, args: string[]): Promise<string> {
  const r = await run(args, { cwd: '/', timeoutMs: COMMAND_TIMEOUT_MS })

  return r.code === 0 ? r.stdout : ''
}

const asnsIn = (text: string): string[] => text.match(/ASN:0x[\da-f]+-0x[\da-f]+/gi) ?? []

const frontAsn = async (run: Run) => asnsIn(await outputOf(run, ['lsappinfo', 'front']))[0] ?? null

/** The outermost process `pid` runs under, below launchd. */
function outermostAncestor(pid: number, processes: string): number | null {
  const parents = new Map(
    processes.split('\n').map(line => {
      const [child, parent] = line.trim().split(/\s+/).map(Number)
      return [child, parent]
    }),
  )
  const seen = new Set<number>()
  let current = pid
  for (let parent = parents.get(current); parent !== undefined && parent > 1; parent = parents.get(current)) {
    if (seen.has(parent)) return null
    seen.add(parent)
    current = parent
  }

  return current === pid ? null : current
}

/** The desktop app that process `pid` runs under, or null when it runs under none, as on a remote machine. */
async function hostAppOf(run: Run, pid: number): Promise<HostApp | null> {
  const appPid = outermostAncestor(pid, await outputOf(run, ['ps', '-axo', 'pid=,ppid=']))
  if (appPid === null) return null
  const [asn] = asnsIn(await outputOf(run, ['lsappinfo', 'find', `pid=${appPid}`]))

  return asn === undefined ? null : { pid: appPid, asn }
}

/** Whether `app` still runs with another app in front of it. False when macOS does not name the front app. */
export async function isAppBehind(run: Run, app: HostApp): Promise<boolean> {
  if (!isPidRunning(app.pid)) return false
  const front = await frontAsn(run)

  return front !== null && front !== app.asn
}

/**
 * Gives the desktop app that process `pid` runs under when another app came in front of it as its page hid, else null.
 * macOS names the other app before it hides the page of a covered window, and after it when the person hides the app.
 * An app that comes in front later, with the desktop app still shown, did not hide the page.
 */
export function makeCoveredHostApp(
  run: Run,
  pid: number,
  wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)),
): () => Promise<HostApp | null> {
  let found: HostApp | null = null

  return async () => {
    const front = await frontAsn(run)
    found ??= await hostAppOf(run, pid)
    const app = found
    if (app === null || front === null) return null
    if (front !== app.asn) return app
    await wait(FRONT_SETTLE_MS)
    if (!(await isAppBehind(run, app))) return null
    const shown = asnsIn(await outputOf(run, ['lsappinfo', 'visibleProcessList']))

    return shown.includes(app.asn) ? null : app
  }
}
