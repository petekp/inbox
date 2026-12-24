import { offerAccess, offerOpening } from '../tools/access-offer'

const [kind, helper, root] = process.argv.slice(2)
if (helper === undefined || root === undefined) throw new Error('Usage: waiting-opening.ts <kind> <helper> <root>')
const show = async () => console.log('waiting')
const offer = await (kind === 'open' ? offerOpening(helper, show, root) : offerAccess('pair', helper, show, root))
console.log(offer.state)
