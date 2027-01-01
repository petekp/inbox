import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Comparison } from '../../core/domain/comparison'

const TEMPLATE = resolve(import.meta.dir, '../../hooks/compare-page.html')

/** The template's own page, and never the file's, drawing `comparison`. */
export async function comparisonPage(comparison: Comparison): Promise<string> {
  return (await readFile(TEMPLATE, 'utf8')) + JSON.stringify(comparison)
}
