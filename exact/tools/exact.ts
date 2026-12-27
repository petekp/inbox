import { resolve } from 'node:path'
import { prepareClient } from './prepare-client'
import { appRoot, command } from './paths'
import { buildWeb } from './web-build'

await prepareClient()
const args = process.argv.slice(2)
if (args[0] === 'web-build') await buildWeb(args)
else await command([process.execPath, resolve(appRoot, 'exact.mjs'), ...args])
