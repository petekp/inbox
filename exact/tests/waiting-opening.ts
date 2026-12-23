import { offerOpening } from '../tools/browser-opening'

const outcome = await offerOpening('http://127.0.0.1:1', async () => console.log('waiting'), process.argv[2])
console.log(outcome)
