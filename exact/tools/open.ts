import { port } from '../bridge/connection-settings'
import { failUnreadable, letIn, offerOpening } from './access-offer'
import { command } from './paths'

const helper = `http://127.0.0.1:${port}`
const offer = await offerOpening(helper, file => command(['open', file])).catch(failUnreadable)
letIn(offer, helper, 'The page ended and no browser opened Inbox. Run this again.')
console.log('Inbox is open in your browser, which keeps its access.')
