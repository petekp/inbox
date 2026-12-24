import { createHash } from 'node:crypto'
import { unlink } from 'node:fs/promises'
import { resolve } from 'node:path'
import { runtimeRoot } from '../tools/paths'
import { isDeviceName } from './device-name'
import {
  hasPrivateFolder,
  isMissing,
  makePrivateFolder,
  privateNames,
  readPrivate,
  UnreadablePathError,
} from './private-files'
import { atomicWrite } from './receipt-store'

/** The command whose code let a device in: `bun run open` or `bun run pair`. */
export type AccessKind = 'open' | 'pair'

/** A browser or phone that holds a key. Its file is named by the key's hash, and `code` is the id of its code. */
export type Device = { hash: string; name: string; kind: AccessKind; madeAt: number; code: string }

const DEVICE_FILE = /^([a-f0-9]{64})\.json$/

export const hashOf = (value: string) => createHash('sha256').update(value).digest('hex')
export const isAccessKind = (value: unknown): value is AccessKind => value === 'open' || value === 'pair'
const folderOf = (root: string) => resolve(root, 'devices')
const fileOf = (root: string, hash: string) => resolve(folderOf(root), `${hash}.json`)

async function readDevice(root: string, hash: string): Promise<Device | null> {
  const file = fileOf(root, hash)
  const saved = (await readPrivate(file)) as Partial<Record<keyof Device, unknown>> | null
  if (saved === null) return null
  const { name, kind, madeAt, code } = saved
  const isWhole = isDeviceName(name) && isAccessKind(kind) && typeof madeAt === 'number' && typeof code === 'string'
  if (!isWhole) throw new UnreadablePathError(file)
  return { hash, name, kind, madeAt, code }
}

/** Every device, oldest first, and the files of those that cannot be read. Throws when their folder cannot be. */
export async function listDevices(root = runtimeRoot): Promise<{ devices: Device[]; damaged: string[] }> {
  const devices: Device[] = []
  const damaged: string[] = []
  for (const name of await privateNames(folderOf(root))) {
    const hash = DEVICE_FILE.exec(name)?.[1]
    if (hash === undefined) continue
    try {
      const device = await readDevice(root, hash)
      if (device !== null) devices.push(device)
    } catch (error) {
      if (!(error instanceof UnreadablePathError)) throw error
      damaged.push(error.path)
    }
  }
  return { devices: devices.sort((a, b) => a.madeAt - b.madeAt), damaged }
}

/** Whether a device holds `key`. Read from its file each time, so a removed device stops at its next request. */
export async function isDeviceKey(key: string, root = runtimeRoot): Promise<boolean> {
  return (await hasPrivateFolder(folderOf(root))) && (await readDevice(root, hashOf(key))) !== null
}

export async function addDevice({ hash, ...device }: Device, root = runtimeRoot): Promise<void> {
  await makePrivateFolder(folderOf(root))
  await atomicWrite(fileOf(root, hash), JSON.stringify(device))
}

export async function removeDevice(hash: string, root = runtimeRoot): Promise<void> {
  await unlink(fileOf(root, hash)).catch(error => {
    if (!isMissing(error)) throw error
  })
}
