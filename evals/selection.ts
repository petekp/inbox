/**
 * The items of `all` that a repeatable list flag names. Each repeat of the flag and each comma list in it adds its
 * names, and every item is selected when the flag is absent. Throws for an unknown name, naming the flag.
 */
export function selectNamed<T extends { name: string }>(all: T[], given: string[] | undefined, flag: string): T[] {
  const wanted = given?.flatMap(value => value.split(','))
  const unknown = (wanted ?? []).filter(n => !all.some(item => item.name === n))
  if (unknown.length > 0) throw new Error(`Unknown --${flag} ${unknown.join(', ')}`)

  return all.filter(item => !wanted || wanted.includes(item.name))
}
