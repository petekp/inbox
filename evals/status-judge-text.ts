import { drawJudgeScene } from './judge-scene'
import type { JudgeScene } from './judge-scene'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { JudgePage, JudgePageSet } from './status-judge'

/** The files in `evals/status-judge/`, in the order the judge reads them. `evals/status-judge.md` lists the same. */
const JUDGE_PARTS = ['context', 'checks', 'answer']

/** The judge's system text: the parts in `evals/status-judge/` of the repo at `root`, with a blank line between. */
export function judgeSystemText(root: string): string {
  const read = (part: string) => readFileSync(join(root, 'evals', 'status-judge', `${part}.md`), 'utf8').trim()

  return JUDGE_PARTS.map(read).join('\n\n')
}

type StoredPage = Omit<JudgePage, 'page' | 'previous'> & {
  page: string | JudgeScene
  previous: string | JudgeScene | null
}

function readPage(path: string): JudgePage {
  const data: StoredPage = JSON.parse(readFileSync(path, 'utf8'))
  const draw = (value: string | JudgeScene) => (typeof value === 'string' ? value : drawJudgeScene(value))
  return { ...data, page: draw(data.page), previous: data.previous === null ? null : draw(data.previous) }
}

/** The judge's hand-written pages in `folder`: each page of set n is a JSON file in `set-<n>/`, read in name order. */
export function readJudgePages(folder: string, sets: JudgePageSet['set'][]): JudgePageSet[] {
  return sets.map(set => {
    const dir = join(folder, `set-${set}`)
    const pages = readdirSync(dir)
      .filter(name => name.endsWith('.json'))
      .sort()
      .map(name => readPage(join(dir, name)))

    return { set, pages }
  })
}
