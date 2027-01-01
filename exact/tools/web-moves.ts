import { readdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

/**
 * While a view's size moves, the framework draws a stand-in of it and clips the view to the stand-in. The stand-in's
 * size comes only from its own animation, which can end a frame before the view's. It then measures 0 by 0, and the
 * whole view is blank for that frame. An animation that keeps its last size has no such frame.
 */
const KEEPS_LAST = /(\w+)=\{\.\.\.\w+,fill:`both`\}/
const STAND_IN_SIZE = /(\.box\.animate\((?:(?!\.animate\().)*?height:`\$\{\w+\}px`\}\}\),)(\w+)\)/

export function withHeldStandIns(script: string): string {
  const keepsLast = KEEPS_LAST.exec(script)?.[1]
  if (keepsLast === undefined || !STAND_IN_SIZE.test(script))
    throw new Error('The framework draws a size move another way. Update exact/tools/web-moves.ts, or delete it.')
  return script.replace(STAND_IN_SIZE, (_, animation: string) => `${animation}${keepsLast})`)
}

export async function rewriteWebMoves(dist: string): Promise<void> {
  const scripts = (await readdir(dist)).filter(name => /^presence-glue-.*\.js$/.test(name))
  if (scripts.length !== 1)
    throw new Error(`${dist} has ${scripts.length} presence-glue scripts, not one. Update exact/tools/web-moves.ts.`)
  for (const name of scripts) {
    const file = resolve(dist, name)
    await writeFile(file, withHeldStandIns(await readFile(file, 'utf8')))
  }
}
