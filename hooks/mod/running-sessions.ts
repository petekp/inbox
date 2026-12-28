import { mapFiles } from '../../core/runtime/file-batches'

/** The engine calls that tell which Claude Code conversations run. */
type SessionsFolder = {
  /** Claude Code's configuration folder, or null when it is not known. */
  configFolder: () => Promise<string | null>
  /** The id of the conversation this process runs now. */
  sessionId: () => Promise<string>
  list: (folder: string) => Promise<{ name: string; kind: string }[]>
  read: (path: string) => Promise<string>
  run: (
    argv: string[],
    init: { cwd: string; timeoutMs: number },
  ) => Promise<{ exitCode: number; stdout: string; isStdoutTruncated?: boolean }>
}

type SessionFile = { pid: number; sessionId: string | null }

const PID_FILE = /^\d+\.json$/
const PS_TIMEOUT_MS = 5_000

function sessionFileOf(text: string): SessionFile | null {
  try {
    const { pid, sessionId } = (JSON.parse(text) ?? {}) as Partial<SessionFile>
    if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid < 1) return null
    return typeof sessionId === 'string' && sessionId.trim() !== '' ? { pid, sessionId } : null
  } catch {
    return null
  }
}

/**
 * The ids of the conversations Claude Code runs under this configuration folder, or null when they cannot be told.
 * Each running Claude Code process keeps `sessions/<pid>.json` there, with its `pid` and the `sessionId` of the
 * conversation it runs now. A file whose process has exited is not running. When `ps` cannot tell, every file counts.
 * When no file names this process's conversation, the folder is not what this reads, so the answer is null.
 */
export async function runningSessions(f: SessionsFolder): Promise<ReadonlySet<string> | null> {
  const files = await sessionFiles(f)
  if (!files) return null
  const ownId = await f.sessionId()
  const own = files.find(file => file.sessionId === ownId)
  if (!own) return null
  const live = await livePids(
    f,
    files.map(file => file.pid),
  )
  // `ps` lists this process whenever its answer can be trusted.
  const running = live?.has(own.pid) ? files.filter(file => live.has(file.pid)) : files
  const ids = new Set<string>()
  for (const file of running) {
    if (file.sessionId === null) return null
    ids.add(file.sessionId)
  }
  return ids
}

/** The session files in Claude Code's configuration folder, or null when the folder is not known. */
async function sessionFiles(f: Pick<SessionsFolder, 'configFolder' | 'list' | 'read'>): Promise<SessionFile[] | null> {
  const config = await f.configFolder()
  if (!config) return null
  const folder = `${config}/sessions`
  const names = (await f.list(folder)).filter(entry => entry.kind === 'file' && PID_FILE.test(entry.name))
  return mapFiles(names, async entry => {
    const file = await f.read(`${folder}/${entry.name}`).then(sessionFileOf, () => null)
    const pid = Number(entry.name.slice(0, -'.json'.length))
    if (!Number.isSafeInteger(pid) || pid < 1) throw new Error('Invalid session pid')
    return file?.pid === pid ? file : { pid, sessionId: null }
  })
}

/**
 * The pid of the Claude Code process that runs conversation `sessionId` now, by its session file. Null unless exactly
 * one such file's process runs, or, when `ps` cannot tell, unless exactly one file names it.
 */
export async function sessionPid(
  f: Pick<SessionsFolder, 'configFolder' | 'list' | 'read' | 'run'>,
  sessionId: string,
): Promise<number | null> {
  const pids = ((await sessionFiles(f)) ?? []).flatMap(file => (file.sessionId === sessionId ? [file.pid] : []))
  if (pids.length === 0) return null
  const live = await livePids(f, pids)
  const running = live ? pids.filter(pid => live.has(pid)) : pids
  const [only] = running

  return running.length === 1 && only !== undefined ? only : null
}

/** Whether a session file says that process `pid` is a Claude Code process, whatever conversation it runs. */
export async function hasSessionFile(f: Pick<SessionsFolder, 'configFolder' | 'read'>, pid: number): Promise<boolean> {
  const config = await f.configFolder()
  if (!config) return false
  const file = await f.read(`${config}/sessions/${pid}.json`).then(sessionFileOf, () => null)

  return file?.pid === pid
}

/** The pids among `pids` whose process runs, by one `ps`. Null when `ps` cannot run. */
export async function livePids(f: Pick<SessionsFolder, 'run'>, pids: number[]): Promise<ReadonlySet<number> | null> {
  try {
    const r = await f.run(['ps', '-p', pids.join(','), '-o', 'pid='], { cwd: '/', timeoutMs: PS_TIMEOUT_MS })

    if (r.exitCode !== 0 || r.isStdoutTruncated) return null
    return new Set(
      r.stdout
        .split('\n')
        .map(Number)
        .filter(pid => pid > 0),
    )
  } catch {
    return null
  }
}
