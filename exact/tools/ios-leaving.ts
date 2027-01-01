import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const KIT = 'host/apple/Sources/ExactKit'

type Edit = { from: string; to: string }

/** A leaving view stays on screen until it has faded. These edits keep all of it drawn until then. */
const EDITS: (Edit & { file: string })[] = [
  // The framework removes the drawing of each `svg` in a leaving view at the start of the fade.
  {
    file: `${KIT}/IOS/PresenceIOS.swift`,
    from: '            release(member.id) { _ in }\n',
    to: '            svg.leave(member.id)\n            release(member.id) { _ in }\n',
  },
  {
    file: `${KIT}/IOS/PresenceIOS.swift`,
    from: '        for member in ended.members { member.forget() }\n',
    to: '        for member in ended.members { svg.left(member.id); member.forget() }\n',
  },
  {
    file: `${KIT}/SvgScene.swift`,
    from: '    func forget(_ id: UInt32) {\n        if let scene = scenes.removeValue(forKey: id)',
    to: [
      '    private var leaving: [UInt32: SvgScene] = [:]',
      '    func leave(_ id: UInt32) { leaving[id] = scenes.removeValue(forKey: id) }',
      '    func left(_ id: UInt32) {',
      '        guard let scene = leaving.removeValue(forKey: id) else { return }',
      '        scene.reset(); scene.root.removeFromSuperlayer()',
      '    }',
      '',
      '    func forget(_ id: UInt32) {',
      '        if let scene = scenes.removeValue(forKey: id)',
    ].join('\n'),
  },
  // A tapped row closes while its press still shows. As the press ends, the framework clips the row to its closed height,
  // which cuts off the form that is fading there. Every other style change in the framework draws the held size again.
  {
    file: `${KIT}/PressPaint.swift`,
    from: '        applyStyle(s)\n        guard isParagraph else { return }\n',
    to: '        applyStyle(s)\n        if surface != nil { applySurface() }\n        guard isParagraph else { return }\n',
  },
]

function withEdit(source: string, file: string, { from, to }: Edit): string {
  if (source.includes(to)) return source
  if (source.split(from).length !== 2)
    throw new Error(`The framework changed ${file}. Update exact/tools/ios-leaving.ts, or delete it.`)
  return source.replace(from, () => to)
}

/** Writes nothing unless every edit fits, since the edits to the `svg` drawings only compile together. */
export async function keepLeavingDrawings(sdk: string): Promise<void> {
  const files = await Promise.all(
    [...new Set(EDITS.map(edit => edit.file))].map(async file => {
      const path = resolve(sdk, file)
      const source = await readFile(path, 'utf8')
      const edits = EDITS.filter(edit => edit.file === file)

      return { path, source, edited: edits.reduce((text, edit) => withEdit(text, file, edit), source) }
    }),
  )
  for (const { path, source, edited } of files) if (edited !== source) await writeFile(path, edited)
}
