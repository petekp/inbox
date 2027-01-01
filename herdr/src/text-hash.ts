/** A short name for `text`, the same each time, such as for a copy of the file it names. */
export function hashOf(text: string): string {
  let hash = 5381
  for (const char of text) hash = (Math.imul(hash, 33) + (char.codePointAt(0) ?? 0)) >>> 0

  return hash.toString(36)
}
