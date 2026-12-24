import { rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { CODE_LIFETIME_MS, endCode, isCodeKnown, makeCode } from '../bridge/access-codes'
import { openingPage } from '../bridge/access-pages'
import { listDevices, type AccessKind, type Device } from '../bridge/devices'
import { UnreadablePathError } from '../bridge/private-files'
import { HELPER_HEADER } from '../wire-schema'
import { runtimeRoot } from './paths'

const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const

type HelperState = 'ready' | 'other-folder' | 'older' | 'none'
export type Offer = { state: 'let-in'; device: Device } | { state: 'ended' | 'stopped' | Exclude<HelperState, 'ready'> }

const askHelper = async (address: string) => {
  const answer = await fetch(address).catch(() => null)
  return answer?.headers.get(HELPER_HEADER) === '1' ? answer : null
}

/** Whether the helper at `helper` reads the folder that holds the code `id`, and what answers there if not. */
export async function helperAt(helper: string, id: string): Promise<HelperState> {
  const answer = await askHelper(`${helper}/api/code/${id}`)
  const body = (await answer?.json().catch(() => null)) as { isKnown?: unknown } | null | undefined
  if (typeof body?.isKnown === 'boolean') return body.isKnown ? 'ready' : 'other-folder'
  return (await askHelper(`${helper}/assets/runtime-origin.json`)) === null ? 'none' : 'older'
}

/**
 * Makes a code, has `show` give it to the person, and waits until a device used it or it ended. The code is gone when
 * this returns, also when the person stops the command.
 */
export async function offerAccess(
  kind: AccessKind,
  helper: string,
  show: (code: string) => Promise<void> | void,
  root = runtimeRoot,
): Promise<Offer> {
  let isStopped = false
  const stop = () => {
    isStopped = true
  }
  await listDevices(root)
  for (const signal of STOP_SIGNALS) process.once(signal, stop)
  try {
    const { id, code } = await makeCode(kind, root)
    let device: Device | null = null
    let state: HelperState
    try {
      state = await helperAt(helper, id)
      if (state === 'ready' && !isStopped) await show(code)
      const deadline = Date.now() + CODE_LIFETIME_MS[kind]
      while (state === 'ready' && !isStopped && Date.now() < deadline && (await isCodeKnown(id, root)))
        await Bun.sleep(200)
    } finally {
      device = await endCode(id, root)
    }
    if (device !== null) return { state: 'let-in', device }
    if (state !== 'ready') return { state }
    return { state: isStopped ? 'stopped' : 'ended' }
  } finally {
    for (const signal of STOP_SIGNALS) process.off(signal, stop)
  }
}

/** Offers access to the browser that `show` opens with a page that posts the code. The page is gone when this returns. */
export async function offerOpening(
  helper: string,
  show: (file: string) => Promise<void>,
  root = runtimeRoot,
): Promise<Offer> {
  const file = resolve(root, `open-${randomUUID()}.html`)
  const showPage = async (code: string) => {
    await writeFile(file, openingPage(helper, code), { mode: 0o600, flag: 'wx' })
    await show(file)
  }
  try {
    return await offerAccess('open', helper, showPage, root)
  } finally {
    await rm(file, { force: true })
  }
}

export function fail(why: string, code = 1): never {
  console.error(why)
  process.exit(code)
}

export const failUnreadable = (error: unknown): never => {
  if (error instanceof UnreadablePathError) fail(error.message)
  throw error
}

/** The device an offer let in. Ends the command with the reason when it let none in. */
export function letIn(offer: Offer, helper: string, ended: string): Device {
  switch (offer.state) {
    case 'let-in':
      return offer.device
    case 'none':
      return fail(`Inbox’s helper is not running at ${helper}. Start it with “bun run start”, then run this again.`)
    case 'older':
      return fail(
        `The helper running at ${helper} is an older version. Restart it: stop the one that runs, start it with “bun run start”, then run this again.`,
      )
    case 'other-folder':
      return fail('The helper that is running uses another Inbox folder. Run this in that one.')
    case 'stopped':
      return fail('Stopped. No device got access.', 130)
    case 'ended':
      return fail(ended)
  }
}
