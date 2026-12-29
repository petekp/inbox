import { classifyHttpFailure, classifyTransportFailure } from './client-connection'
import { record, strings } from './client-view'
import type { NativeModule, Result } from './app.contract.d.ts'

type Work = Result<'prepareLocal'>
type Effect = Work['effects'][number]

const ADDRESSES: Record<string, RegExp> = {
  open: /^\/api\/artifacts\/[a-f0-9]{64}$/,
  preview: /^\/api\/previews\/[a-f0-9]{64}\/frame$/,
  pdf: /^\/preview\/[a-f0-9]{64}\/file$/,
  picture: /^\/preview\/[a-f0-9]{64}\/file$/,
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

/** What to say when the helper sends no answer, by the `URLError` code iOS gives or the status of the proxy before it. */
function noAnswerWords(origin: string): Record<string, string> {
  const words = (iosError: string) => classifyTransportFailure(new Error(iosError), { origin, onLine: true }).message
  const cannotFind = words('cannot find host')
  const notSecure = words('secure connection')
  const helperDown = classifyHttpFailure({ status: 502, body: null, isHelperHeader: false, origin }).message
  return {
    '-1001': words('timed out'),
    '-1003': cannotFind,
    '-1004': words('could not connect to the server'),
    '-1005': words('network connection was lost'),
    '-1006': cannotFind,
    '-1009': words('internet connection appears to be offline'),
    '-1200': notSecure,
    '-1201': notSecure,
    '-1202': notSecure,
    '-1203': notSecure,
    '-1204': notSecure,
    '502': helperDown,
    '503': helperDown,
    '504': helperDown,
  }
}

type ViewerFile = {
  /** The file's name, whose ending says which kind it is. */
  name: string
  /** The button the viewer grows out of. */
  buttonId: string
  url: string
  method: 'GET' | 'POST'
  body?: string
  headers: Record<string, string>
}

/** Has the iPhone get ready to show a PDF when a row opens one, since iOS takes seconds to draw its first. */
export function expectPdf(native: NativeModule | null | undefined, rows: Result<'loadInbox'>['asks']): void {
  const opensPdf = rows.some(row => row.allActions.some(({ viewerFile }) => /\.pdf$/i.test(viewerFile)))
  if (!opensPdf || !native?.available) return
  try {
    native.call({ expect: 'pdf' })
  } catch {
    // The web page's module takes no calls.
  }
}

/**
 * Opens iOS's own viewer now and loads the file into it. Resolves once the file shows, or with false when the person
 * closed the viewer first. Rejects with the words the viewer shows in place of the file.
 */
export async function showFile(native: NativeModule | null | undefined, file: ViewerFile): Promise<boolean> {
  if (!native?.available) throw new Error('This file opens in the Inbox iPhone app.')
  const { name, buttonId, ...request } = file
  native.call({ name, button: buttonId, ...request, failures: noAnswerWords(new URL(file.url).origin) })
  const { state, error } = await native.later({})
  if (state === 'failed') throw new Error(String(error))
  return state === 'shown'
}
