import { listDevices, removeDevice, type Device } from '../bridge/devices'
import { fail, failUnreadable } from './access-offer'

const SHORT_ID_LENGTH = 6
const { devices, damaged } = await listDevices().catch(failUnreadable)

const isUnique = (length: number) => new Set(devices.map(({ hash }) => hash.slice(0, length))).size === devices.length
let idLength = SHORT_ID_LENGTH
while (!isUnique(idLength)) idLength += 1

const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })
const describe = ({ name, kind, madeAt }: Device) =>
  `${name}, ${kind === 'pair' ? 'paired' : 'opened'} ${day.format(madeAt)} at ${time.format(madeAt)}`

const [action, typedId, ...rest] = process.argv.slice(2)
const isList = action === undefined
const isRemoval = action === 'remove' && typedId !== undefined && rest.length === 0
if (!isList && !isRemoval) fail('Run “bun run devices”, or “bun run devices remove” with a device’s id.')

if (isRemoval) {
  const matches = typedId.length < SHORT_ID_LENGTH ? [] : devices.filter(({ hash }) => hash.startsWith(typedId))
  const [device, second] = matches
  if (device === undefined) fail(`No device has the id ${typedId}. Run “bun run devices” to see them.`)
  if (second !== undefined) fail(`Two devices match ${typedId}. Run “bun run devices” to see their ids.`)
  const answer = prompt(`Remove ${describe(device)}? (y/N)`) ?? ''
  if (!/^y(es)?$/i.test(answer.trim())) fail('Nothing was removed.')
  await removeDevice(device.hash)
  console.log(`Removed ${device.name}. It has no access any more.`)
} else {
  for (const device of devices) console.log(`${device.hash.slice(0, idLength)}  ${describe(device)}`)
  if (devices.length === 0) console.log('No devices. To pair one, run “bun run pair”.')
  for (const file of damaged) console.log(`${file} cannot be read. Delete it, then pair that device again.`)
}
