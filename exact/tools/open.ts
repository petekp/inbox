import { rm, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { openingPage } from '../bridge/access-pages'
import { cancelOpening, isOpeningPending, OPENING_LIFETIME_MS, startOpening } from '../bridge/browser-keys'
import { port } from '../bridge/connection-settings'
import { HELPER_HEADER } from '../wire-schema'
import { command, runtimeRoot } from './paths'

const helper = `http://127.0.0.1:${port}`
const answer = await fetch(helper).catch(() => null)
if (answer?.headers.get(HELPER_HEADER) !== '1') {
  console.error(`Inbox’s helper is not running at ${helper}. Start it with “bun run start”, then run this again.`)
  process.exit(1)
}

const file = resolve(runtimeRoot, `open-${randomUUID()}.html`)
let isOpened = false
try {
  await writeFile(file, openingPage(helper, await startOpening()), { mode: 0o600, flag: 'wx' })
  await command(['open', file])
  const deadline = Date.now() + OPENING_LIFETIME_MS
  while (!isOpened && Date.now() < deadline) {
    await Bun.sleep(200)
    isOpened = !(await isOpeningPending())
  }
} finally {
  await rm(file, { force: true })
  if (!isOpened) await cancelOpening()
}
if (!isOpened) {
  console.error('No browser opened Inbox within two minutes. Run this again.')
  process.exit(1)
}
console.log('Inbox is open in your browser, which keeps its access.')
