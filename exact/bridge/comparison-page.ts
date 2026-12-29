import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { MAX_POINTS } from '../../core/domain/field-limits'

const MARKER = '<plaintext id="compare-data" hidden>'
const TEMPLATE = resolve(import.meta.dir, '../../hooks/compare-page.html')

export type Comparison = Record<string, unknown> & { choices: unknown[] }

/** The comparison a page made from Inbox's template holds, or null for any other page. Throws for one past a limit. */
export function comparisonIn(bytes: Buffer): Comparison | null {
  const text = bytes.toString('utf8')
  const at = text.lastIndexOf(MARKER)
  if (at < 0) return null
  let value: unknown
  try {
    value = JSON.parse(text.slice(at + MARKER.length))
  } catch {
    return null
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const data = value as Record<string, unknown>
  const { choices } = data
  if (typeof data.pick !== 'string' || !Array.isArray(choices)) return null
  const oversized =
    choices.length > MAX_POINTS ||
    (Array.isArray(data.measures) && data.measures.length > 100) ||
    (Array.isArray(data.previews) && data.previews.length > 20)
  if (oversized || Buffer.byteLength(JSON.stringify(value)) > 512 * 1024)
    throw new Error('This comparison is too large to display.')
  const pending: { value: unknown; depth: number }[] = [{ value, depth: 0 }]
  let nodes = 0
  for (let next = pending.pop(); next; next = pending.pop()) {
    if (typeof next.value === 'string' && (next.value.length > 20000 || next.value.split('\n').length > 1000))
      throw new Error('This comparison text is too large to display.')
    if (++nodes > 10000 || next.depth > 12) throw new Error('This comparison is too complex to display.')
    if (next.value && typeof next.value === 'object') {
      const { depth } = next
      const children = Object.values(next.value)
      if (children.length > 100) throw new Error('This comparison has too many entries.')
      pending.push(...children.map(child => ({ value: child, depth: depth + 1 })))
    }
  }
  return { ...data, choices }
}

/** The template's own page, and never the file's, drawing `comparison`. */
export async function comparisonPage(comparison: Comparison): Promise<string> {
  return (await readFile(TEMPLATE, 'utf8')) + JSON.stringify(comparison)
}
