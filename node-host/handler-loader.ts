import { stat } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

function load(url: string): Promise<unknown> {
  return import(url)
}

/**
 * Keeps one handler from the built module at `bundle()`, and makes it again whenever that file changes, so a host that
 * keeps its MCP server running gets each new build. `create` makes a handler from the module and the handler it
 * replaces, null for the first. Each import stays in memory until the process ends, which a reload per install allows. A
 * file that fails to load, as one caught mid-write, leaves the running handler in place, and is tried again only once it
 * changes.
 */
export function handlerLoader<M, H>({
  bundle,
  missing,
  create,
  isIdle = () => true,
  stop,
}: {
  /** The built module's path, or null once no installed copy is left. */
  bundle: () => Promise<string | null>
  /** Why no handler runs when `bundle` never gave a path. */
  missing: string
  create: (module: M, replaced: H | null) => H
  /** Whether nothing waits on state only this handler holds. While it is false, the handler stays. */
  isIdle?: (handler: H) => boolean
  /** Stops what a handler follows, once the newer one was made. */
  stop?: (handler: H) => void
}) {
  let running: { key: string; handler: H } | null = null
  let failed: { key: string; error: unknown } | null = null
  let loadError: string | null = null
  let isBundleGone = false
  let loading: Promise<H> | null = null
  const active = () => running?.handler ?? null

  async function newest(): Promise<H> {
    const path = await bundle()
    isBundleGone = path === null
    if (path === null) {
      if (running) return running.handler
      throw new Error(missing)
    }
    const { mtimeMs } = await stat(path).catch(() => ({ mtimeMs: -1 }))
    const key = `${pathToFileURL(path).href}?v=${mtimeMs}`
    if (running?.key === key) {
      loadError = null
      return running.handler
    }
    if (failed?.key !== key) {
      try {
        const module = (await load(key)) as M
        if (running && !isIdle(running.handler)) return running.handler
        const handler = create(module, running?.handler ?? null)
        if (running) stop?.(running.handler)
        running = { key, handler }
        loadError = null
        return handler
      } catch (error) {
        failed = { key, error }
        loadError = `${path}: ${message(error)}`
        process.stderr.write(`inbox: could not load ${loadError}\n`)
      }
    }
    if (running) return running.handler
    throw failed?.error
  }

  return {
    /** The handler for the next message, from the newest build that may run. Calls resolve in the order they came. */
    current(): Promise<H> {
      return (loading ??= newest().finally(() => {
        loading = null
      }))
    },
    /** The handler that runs once the calls to `current` so far ended. It loads none. */
    running: (): Promise<H | null> => (loading ? loading.then(active, active) : Promise.resolve(active())),
    loadError: () => loadError,
    isBundleGone: () => isBundleGone,
  }
}

type Handle = (message: never) => Promise<object | null | undefined>

/**
 * Answers each JSON-RPC line of stdin on stdout, with the handler `current` gives. Handlers start in arrival order, and
 * their replies finish in any order. Returns the open input.
 */
export function serveLines(current: () => Promise<Handle>) {
  const reply = (r: object) => void process.stdout.write(`${JSON.stringify(r)}\n`)
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity })
  input.on('line', line => {
    let request: { id?: unknown }
    try {
      request = JSON.parse(line)
    } catch {
      return
    }
    if (typeof request !== 'object' || request === null) return
    const refuse = (why: string) => {
      if (request.id !== undefined) reply({ jsonrpc: '2.0', id: request.id, error: { code: -32603, message: why } })
    }
    void current().then(
      handle =>
        handle(request as never).then(
          r => void (r && reply(r)),
          (err: unknown) => refuse(message(err)),
        ),
      (err: unknown) => refuse(`The inbox server could not load: ${message(err)}`),
    )
  })

  return input
}
