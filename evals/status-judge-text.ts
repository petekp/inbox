import { drawJudgeScene } from './judge-scene'
import type { JudgeScene } from './judge-scene'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { checksToAsk } from './status-judge-applies'
import type { JudgePage, JudgePageSet } from './status-judge-pages'

/** The files in `evals/status-judge/`, in the order the judge reads them. `evals/status-judge.md` lists the same. */
const JUDGE_PARTS = ['context', 'checks', 'checks-goal', 'answer']

/** The judge's system text: the parts in `evals/status-judge/` of the repo at `root`, with a blank line between. */
export function judgeSystemText(root: string): string {
  const read = (part: string) => readFileSync(join(root, 'evals', 'status-judge', `${part}.md`), 'utf8').trim()

  return JUDGE_PARTS.map(read).join('\n\n')
}

type Reference = { scenario: string } | { facts: string }
type StoredPage = Omit<JudgePage, 'page' | 'previous' | 'facts' | 'asked'> &
  Reference & { page: JudgeScene; previous: JudgeScene | null }

function readPage(folder: string, path: string): JudgePage {
  const data: StoredPage = JSON.parse(readFileSync(path, 'utf8'))
  let facts: string
  if ('scenario' in data) {
    if (!/^[a-z0-9-]+$/.test(data.scenario)) throw new Error(`Invalid calibration scenario in ${path}`)
    facts = readFileSync(join(folder, 'scenarios', `${data.scenario}.txt`), 'utf8').trimEnd()
  } else {
    facts = data.facts
  }
  const drawn = drawJudgeScene(data.page)

  return {
    ...data,
    facts,
    page: drawn.text,
    previous: data.previous === null ? null : drawJudgeScene(data.previous).text,
    asked: checksToAsk(drawn.page, drawn.milestoneIds, facts),
  }
}

/** The judge's hand-written pages in `folder`: each page of set n is a JSON file in `set-<n>/`, read in name order. */
export function readJudgePages(folder: string, sets: JudgePageSet['set'][]): JudgePageSet[] {
  return sets.map(set => {
    const dir = join(folder, `set-${set}`)
    const pages = readdirSync(dir)
      .filter(name => name.endsWith('.json'))
      .sort()
      .map(name => readPage(folder, join(dir, name)))

    return { set, pages }
  })
}
