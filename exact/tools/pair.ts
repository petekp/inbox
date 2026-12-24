import { port } from '../bridge/connection-settings'
import { failUnreadable, letIn, offerAccess } from './access-offer'

const helper = `http://127.0.0.1:${port}`
const showCode = (code: string) => {
  console.log(`Enter this code on the phone or browser you want to pair: ${code.slice(0, 4)} ${code.slice(4)}`)
  console.log('It works once, within five minutes.')
}
const offer = await offerAccess('pair', helper, showCode).catch(failUnreadable)
const { name } = letIn(offer, helper, 'The code ended and nothing was paired. Run this again.')
console.log(`Paired ${name}. To see or remove devices, run “bun run devices”.`)
