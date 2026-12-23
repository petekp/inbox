import type { Block } from './blocks'

/** What `read` gives of a block, read once for each block object. A block is never changed once it is built. */
function readOnce(read: (b: Block) => string): (b: Block) => string {
  const known = new WeakMap<Block, string>()

  return b => {
    const text = known.get(b) ?? read(b)
    known.set(b, text)
    return text
  }
}

/** The block as JSON. */
export const blockText = readOnce(b => JSON.stringify(b))

/** What a block reads as, apart from its age, so a minute that passes does not measure every row again. */
export const formOf = readOnce(b => JSON.stringify(b, (key, value: unknown) => (key === 'age' ? undefined : value)))
