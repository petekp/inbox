/**
 * Wire contract version shared between the Exact clients (`exact/app.ts`) and helper (`exact/bridge/server.ts`).
 *
 * Exact's native decoder rejects unknown fields, so any addition, removal, rename or type change in a wire `shape`
 * under `exact/model.contract`, `exact/goal-model.contract` or `exact/points-model.contract` must bump `VIEW_SCHEMA`, update `WIRE_SHAPE_FINGERPRINT`, and keep older/newer client
 * mismatch responses clear in `exact/bridge/client-schema.ts`.
 */
export const VIEW_SCHEMA = 41
export const VIEW_SCHEMA_HEADER = 'x-inbox-view-schema'
export const HELPER_HEADER = 'x-inbox-helper'
/** A point's picture's width and height, as in "1200x800", or '' for a picture that does not say them. */
export const PICTURE_SIZE_HEADER = 'x-inbox-picture-size'

/** The `code` of a helper's answer whose `error` is a row's whole result: why a file's text was not copied. */
export const COPY_REFUSED = 'copy-refused'

/** Top-level shapes decoded from helper HTTP responses by `exact/app.ts`. */
export const WIRE_ROOT_SHAPES = ['Inbox', 'Directory', 'Receipt', 'ViewerAck', 'LocalWork', 'HelpInfo'] as const

/** SHA-256 hex digest of `canonicalWireSchema(wireContracts)` for `VIEW_SCHEMA`. */
export const WIRE_SHAPE_FINGERPRINT = '7e5b6f25457f22127bb18b6dcfe5f9c9117cc8f106540a231373720d31da0950'

type ContractShapes = Record<string, Record<string, string>>

/** Parses every `shape <Name>` block from a `.contract` file into field -> type maps. */
export function parseContractShapes(source: string): ContractShapes {
  const shapes: ContractShapes = {}
  let currentFields: Record<string, string> | null = null
  for (const line of source.split(/\r?\n/)) {
    const heading = /^shape\s+([A-Za-z_]\w*)\s*$/.exec(line)
    if (heading) {
      const name = heading[1]
      if (!name) throw new Error(`Malformed shape heading: ${line}`)
      const fields: Record<string, string> = {}
      shapes[name] = fields
      currentFields = fields
      continue
    }
    if (currentFields !== null) {
      const field = /^  ([A-Za-z_]\w*):\s*(.+?)\s*$/.exec(line)
      if (field) {
        const key = field[1]
        const type = field[2]
        if (!key || !type) throw new Error(`Malformed shape field: ${line}`)
        currentFields[key] = type
        continue
      }
      if (line.trim() !== '') currentFields = null
    }
  }
  return shapes
}

/** Canonical text of every wire `shape` transitively reachable from `WIRE_ROOT_SHAPES`. */
export function canonicalWireSchema(source: string): string {
  const shapes = parseContractShapes(source)
  const visited = new Set<string>()
  const pending: string[] = [...WIRE_ROOT_SHAPES]
  while (pending.length > 0) {
    const name = pending.pop()
    if (!name || visited.has(name)) continue
    const fields = shapes[name]
    if (!fields) continue
    visited.add(name)
    for (const type of Object.values(fields)) {
      const base = type.replace(/\[\]$/, '')
      if (shapes[base] && !visited.has(base)) pending.push(base)
    }
  }
  return (
    [...visited]
      .sort()
      .map(name => {
        const fields = shapes[name]
        if (!fields) throw new Error(`Missing parsed shape: ${name}`)
        return (
          `shape ${name}\n` +
          Object.entries(fields)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([field, type]) => `  ${field}: ${type}`)
            .join('\n')
        )
      })
      .join('\n\n') + '\n'
  )
}
