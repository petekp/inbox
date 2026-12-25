import { join } from 'node:path'
import { parsers } from 'prettier/plugins/babel'

import { appModules, type openPanel } from './gpui-stand-in'
import { hostCall } from './host-tasks'

type Node = { type: string; start: number; end: number; [field: string]: unknown }
type InboxClass = NonNullable<Parameters<typeof openPanel>[0]>

const MAIN = join(import.meta.dir, '..', 'src', 'main.ts')
const COUNTER = '__step'

export const steps = { count: 0, stopAt: Infinity, isCounting: () => true }

let isAsking = false

const count = () => {
  if (isAsking) return
  isAsking = true
  const isCounted = steps.isCounting()
  isAsking = false
  if (!isCounted) return
  steps.count += 1
  if (steps.count < steps.stopAt || !hostCall.isRunning) return
  steps.stopAt = Infinity
  throw new Error('interrupted')
}

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && 'type' in value && 'start' in value

function childrenOf(node: Node): Node[] {
  return Object.entries(node).flatMap(([field, value]) =>
    field === 'loc' || field.endsWith('Comments') ? [] : [value].flat().filter(isNode),
  )
}

function countedPlaces(root: Node): { at: number; text: string }[] {
  const places: { at: number; text: string }[] = []
  const add = (at: number, added: string) => places.push({ at, text: added })
  const wrap = (node: Node) => {
    add(node.start, `(${COUNTER}(),`)
    add(node.end, ')')
  }
  const enter = (node: Node, isInChain = false) => {
    const { body, test, left } = node
    if (/^(Call|New|OptionalCall)Expression$/.test(node.type) && !isInChain) wrap(node)
    if (/^(For|While|DoWhile)/.test(node.type) && isNode(body)) {
      if (body.type === 'BlockStatement') add(body.start + 1, `${COUNTER}();${COUNTER}();`)
      else {
        add(body.start, `{${COUNTER}();${COUNTER}();`)
        add(body.end, '}')
      }
    }
    if (/^(If|Conditional)/.test(node.type) && isNode(test)) wrap(test)
    if (node.type === 'LogicalExpression' && isNode(left)) wrap(left)
    for (const child of childrenOf(node))
      enter(child, /^Optional/.test(node.type) && (child === node.object || child === node.callee))
  }
  enter(root)

  return places
}

function counted(text: string): string {
  const parse = parsers.babel.parse as (text: string, options: object) => { program: Node }
  let out = ''
  let from = 0
  const places = countedPlaces(parse(text, {}).program)
    .map((place, order) => ({ ...place, order }))
    .sort((a, b) => a.at - b.at || a.order - b.order)
  for (const { at, text: added } of places) {
    out += text.slice(from, at) + added
    from = at
  }

  return out + text.slice(from)
}

let built: Promise<InboxClass> | null = null

async function build(): Promise<InboxClass> {
  const { outputs } = await Bun.build({
    entrypoints: [MAIN],
    external: Object.keys(appModules),
    format: 'esm',
    target: 'browser',
  })
  const [output] = outputs
  if (!output) throw new Error('the mod did not build')
  Object.assign(globalThis, { [COUNTER]: count })
  const contents = counted(await output.text())
  Bun.plugin({
    name: 'counted-mod',
    setup: ({ module }) => void module('counted-inbox', () => ({ contents, loader: 'js' })),
  })

  return (await import('counted-inbox')).default
}

export const countedMod = (): Promise<InboxClass> => (built ??= build())
