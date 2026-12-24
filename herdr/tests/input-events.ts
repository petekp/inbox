export const PLAIN_CLICK = {
  click_count: 1,
  modifiers: { shift: false, control: false, alt: false, platform: false, function: false },
}

export const keyEvent = (keystroke: string) => {
  const held = (name: string) => keystroke.includes(`${name}-`)
  const modifiers = { ...PLAIN_CLICK.modifiers, platform: held('cmd'), control: held('ctrl'), alt: held('alt') }
  const char = keystroke.replace(/^((cmd|ctrl|alt)-)+/, '')
  return { keystroke, key_char: char.length === 1 ? char : undefined, modifiers }
}
