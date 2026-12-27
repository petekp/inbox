import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { prepareClient } from './prepare-client'
import { appRoot, command } from './paths'
import { rewriteWebStyles } from './web-styles'

await prepareClient()
const args = process.argv.slice(2)
await command([process.execPath, resolve(appRoot, 'exact.mjs'), ...args])
if (args[0] === 'web-build') {
  const { out } = parseArgs({ args, options: { out: { type: 'string' } }, strict: false }).values
  if (typeof out !== 'string') throw new Error('web-build needs --out <folder>')
  await rewriteWebStyles(resolve(appRoot, out), appRoot)
}
