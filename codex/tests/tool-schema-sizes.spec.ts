import assert from 'node:assert/strict'
import { test } from 'node:test'

import { TOOLS } from '../src/server-tools'

const CODEX_DROPS_DESCRIPTIONS_ABOVE_BYTES = 5_000
const ROOM_BYTES = 50
const MEASURED_KEYS = new Set(['type', 'properties', 'required', 'items', 'enum', 'description'])

type Schema = { properties?: Record<string, object>; items?: object }

function unmeasuredKeys(schema: object): string[] {
  const { properties = {}, items }: Schema = schema
  const inside = [...Object.values(properties), ...(items ? [items] : [])]
  return [...Object.keys(schema).filter(key => !MEASURED_KEYS.has(key)), ...inside.flatMap(unmeasuredKeys)]
}

for (const { name, inputSchema } of TOOLS)
  test(`Codex shows its agent the field descriptions of ${name}`, () => {
    assert.deepEqual(
      unmeasuredKeys(inputSchema),
      [],
      'Codex may rewrite these schema keys before it measures the schema. Read codex-rs/tools/src/json_schema.rs in openai/codex, then measure them the same way here.',
    )
    const bytes = Buffer.byteLength(JSON.stringify(inputSchema))
    const mostBytes = CODEX_DROPS_DESCRIPTIONS_ABOVE_BYTES - ROOM_BYTES
    assert.ok(
      bytes <= mostBytes,
      `The input schema of ${name} takes ${bytes} bytes, and at most ${mostBytes} fit. Above ${CODEX_DROPS_DESCRIPTIONS_ABOVE_BYTES}, Codex removes every field description (DEFAULT_COMPACT_TOOL_SCHEMA_BYTES in codex-rs/tools/src/json_schema/compaction.rs in openai/codex). Shorten a description. See docs/reference/codex-plugins/checked-0.180.md.`,
    )
  })
