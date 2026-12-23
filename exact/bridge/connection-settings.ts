import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { runtimeRoot } from '../tools/paths'

const saved: unknown = await readFile(resolve(runtimeRoot, 'private-connection.json'), 'utf8').then(
  text => JSON.parse(text),
  error => {
    if (error.code === 'ENOENT') return {}
    throw error
  },
)
if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error('Invalid private connection settings.')
const raw = saved as Record<string, unknown>
if (raw.origin !== undefined && typeof raw.origin !== 'string') throw new Error('The private origin must be a URL.')
if (raw.user !== undefined && typeof raw.user !== 'string') throw new Error('The Tailscale owner must be a login name.')
if (raw.port !== undefined && typeof raw.port !== 'number') throw new Error('The local port must be a number.')
const settings = { origin: raw.origin, user: raw.user, port: raw.port }

export const port = Number(process.env.INBOX_PORT ?? settings.port ?? 8877)
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid local Inbox port.')
const publicOrigin = process.env.INBOX_ORIGIN ?? settings.origin ?? `http://127.0.0.1:${port}`
/** The origin the clients are built for: the private HTTPS address, or the local one when none is set. */
export const origin = new URL(publicOrigin).origin
export const localOrigins: ReadonlySet<string> = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`])
/** The Tailscale login that may use the private origin, empty when none is set. */
export const expectedUser = process.env.INBOX_TAILSCALE_USER ?? settings.user ?? ''
