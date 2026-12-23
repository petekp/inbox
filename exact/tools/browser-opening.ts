import { rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { openingPage } from '../bridge/access-pages'
import { cancelOpening, isOpeningPending, OPENING_LIFETIME_MS, startOpening } from '../bridge/browser-keys'
import { HELPER_HEADER } from '../wire-schema'
import { runtimeRoot } from './paths'

const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const

/**
 * Which helper answers at `helper`: one that asks for a browser's key, an older one that answers without it, or none.
 */
export async function helperAt(helper: string): Promise<'current' | 'older' | 'none'> {
  const answer = await fetch(`${helper}/assets/runtime-origin.json`).catch(() => null)
  if (answer?.headers.get(HELPER_HEADER) !== '1') return 'none'
  return answer.status === 403 ? 'current' : 'older'
}

/**
 * Saves a page that gives one browser its access, has `show` open it, and waits until a browser used it. The page and
 * its code are gone when this returns, also when the person stops the command.
 */
export async function offerOpening(
  helper: string,
  show: (file: string) => Promise<void>,
  root = runtimeRoot,
): Promise<'opened' | 'expired' | 'stopped'> {
  const file = resolve(root, `open-${randomUUID()}.html`)
  let isStopped = false
  let isOpened = false
  const stop = () => {
    isStopped = true
  }
  for (const signal of STOP_SIGNALS) process.once(signal, stop)
  try {
    await writeFile(file, openingPage(helper, await startOpening(root)), { mode: 0o600, flag: 'wx' })
    if (!isStopped) await show(file)
    const deadline = Date.now() + OPENING_LIFETIME_MS
    while (!isOpened && !isStopped && Date.now() < deadline) {
      await Bun.sleep(200)
      isOpened = !(await isOpeningPending(root))
    }
  } finally {
    await rm(file, { force: true })
    if (!isOpened) await cancelOpening(root)
    for (const signal of STOP_SIGNALS) process.off(signal, stop)
  }
  if (isOpened) return 'opened'
  return isStopped ? 'stopped' : 'expired'
}
