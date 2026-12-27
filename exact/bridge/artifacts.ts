import { randomBytes } from 'node:crypto'
import { endPreview, type Preview } from './previews'

const CACHE_LIMIT = 60 * 1024 * 1024
const MAX_DOWNLOADS = 32
const TTL = 5 * 60 * 1000
const downloads = new Map<string, { bytes: Buffer; name: string; expires: number }>()

function prune() {
  const now = performance.now()
  for (const [id, value] of downloads) if (value.expires <= now) downloads.delete(id)
}

/** Keeps a file no preview can show, such as an archive, and gives the address that downloads it. Ends its preview. */
export function keepDownload({ token, name, bytes }: Preview): string {
  endPreview(token)
  prune()
  const used = [...downloads.values()].reduce((sum, value) => sum + value.bytes.length, 0)
  if (downloads.size >= MAX_DOWNLOADS || used + bytes.length > CACHE_LIMIT)
    throw new Error('Too many files are open. Try again in a few minutes.')
  const id = randomBytes(32).toString('hex')
  downloads.set(id, { bytes, name, expires: performance.now() + TTL })
  setTimeout(() => downloads.delete(id), TTL).unref()
  return `/api/artifacts/${id}`
}

/** The answer that saves a file on the device that asked. */
export function downloadOf({ name, bytes }: { name: string; bytes: Buffer }): Response {
  const encoded = encodeURIComponent(name).replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16))
  return new Response(new Uint8Array(bytes), {
    headers: {
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'content-type': 'application/octet-stream',
      'content-disposition': `attachment; filename*=UTF-8''${encoded}`,
      'content-security-policy': "sandbox; default-src 'none'; base-uri 'none'; form-action 'none'",
    },
  })
}

export function artifactResponse(id: string): Response {
  prune()
  const value = /^[a-f0-9]{64}$/.test(id) ? downloads.get(id) : undefined
  if (!value)
    return new Response('This file link expired. Open it again from its Inbox row.', {
      status: 404,
      headers: { 'cache-control': 'no-store' },
    })
  return downloadOf(value)
}
