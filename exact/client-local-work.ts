import { record, strings } from './client-view'
import type { Result, Storage } from './app.contract.d.ts'

type Work = Result<'prepareLocal'>
type Effect = Work['effects'][number]

export const PDF_PATH = 'app:/tmp/preview.pdf'
const ADDRESSES: Record<string, RegExp> = {
  open: /^\/api\/artifacts\/[a-f0-9]{64}$/,
  preview: /^\/api\/previews\/[a-f0-9]{64}\/frame$/,
  pdf: /^\/preview\/[a-f0-9]{64}\/file$/,
  tab: /^\/preview\/open\?[^#]+$/,
}

/** The helper's path that ends a preview, from any address of it, or null for another address. */
export const previewPathOf = (address: string) => {
  const token = /\/(?:api\/previews|preview)\/([a-f0-9]{64})\//.exec(address)?.[1]
  return token === undefined ? null : `/preview/${token}`
}

const isPublicLink = (value: string) => {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password
  } catch {
    return false
  }
}

function isEffect(value: unknown): value is Effect {
  if (!record(value) || !strings(value, ['kind', 'value', 'name', 'title', 'from'])) return false
  if (typeof value.isCommand !== 'boolean') return false
  const { kind, value: target } = value as Effect
  return kind === 'copy' || (kind === 'open' && isPublicLink(target)) || (ADDRESSES[kind]?.test(target) ?? false)
}

/** What the helper's answer to a press asks this device to do, with whole addresses in place of the helper's paths. */
export function localEffects(
  value: unknown,
  asked: { id: string; session: string; row: string; version: string },
  api: string,
): Effect[] {
  const isAnswer =
    record(value) && value.ok === true && Object.entries(asked).every(([name, wanted]) => value[name] === wanted)
  const effects = isAnswer && Array.isArray(value.effects) ? value.effects : []
  if (effects.length === 0 || !effects.every(isEffect)) throw new Error('The local action could not be read.')
  return effects.map(effect => ({
    ...effect,
    value: effect.kind !== 'copy' && effect.value.startsWith('/') ? new URL(effect.value, api).href : effect.value,
  }))
}

export const deletePdf = (storage: Storage) => storage.fs.rm(PDF_PATH).catch(() => undefined)

/** `effect` with a PDF's file on this device in place of its address, which needs the device's key. */
export async function withPdfFile(effect: Effect, headers: Record<string, string>): Promise<Effect> {
  if (effect.kind !== 'pdf') return effect
  const response = await fetch(effect.value, { exactBodyTo: PDF_PATH, exactTimeout: 45000, redirect: 'error', headers })
  if (!response.ok) throw new Error('The PDF did not load. Try again.')
  return { ...effect, value: PDF_PATH }
}
