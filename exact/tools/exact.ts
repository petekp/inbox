import { resolve } from 'node:path'
import { prepareClient } from './prepare-client'
import { keepLeavingDrawings } from './ios-leaving'
import { appRoot, command, sdkRoot } from './paths'
import { buildWeb } from './web-build'

await prepareClient()
const args = process.argv.slice(2)
if (args[0] === 'web-build') await buildWeb(args)
else {
  if (args[0] === 'ios') await keepLeavingDrawings(sdkRoot)
  await command([process.execPath, resolve(appRoot, 'exact.mjs'), ...args])
}
