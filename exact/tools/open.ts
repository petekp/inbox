import { port } from '../bridge/connection-settings'
import { helperAt, offerOpening } from './browser-opening'
import { command } from './paths'

const helper = `http://127.0.0.1:${port}`

function fail(why: string, code = 1): never {
  console.error(why)
  process.exit(code)
}

const running = await helperAt(helper)
if (running === 'none')
  fail(`Inbox’s helper is not running at ${helper}. Start it with “bun run start”, then run this again.`)
if (running === 'older')
  fail(
    `The helper running at ${helper} is an older version. Restart it: stop the one that runs, start it with “bun run start”, then run this again.`,
  )

const outcome = await offerOpening(helper, file => command(['open', file]))
if (outcome === 'stopped') fail('Stopped. No browser got access.', 130)
if (outcome === 'expired') fail('No browser opened Inbox within two minutes. Run this again.')
console.log('Inbox is open in your browser, which keeps its access.')
