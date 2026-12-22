import { existsSync, readFileSync, writeFileSync } from 'node:fs'

import { agyHookAnswer, agyHookMark } from './agy-hook'
import type { AgyHookTexts } from './agy-hook'

/**
 * The probe plugin's hook program in the agent eval's agy runs. It reads one hook payload on stdin and prints the answer
 * `agyHookAnswer` gives. Its argument names the file of texts the runner wrote for the case. When an answer gives the
 * guidance or the notes, it writes a file beside that one, which the runner checks and the next hooks read.
 */
const textsPath = process.argv[2]
if (!textsPath) throw new Error('Name the file of hook texts')
const texts: AgyHookTexts = JSON.parse(readFileSync(textsPath, 'utf8'))
const answer = agyHookAnswer(JSON.parse(readFileSync(0, 'utf8')), texts, existsSync(agyHookMark(textsPath, 'notes')))
if (answer.gave) writeFileSync(agyHookMark(textsPath, answer.gave), '')
process.stdout.write(JSON.stringify(answer.output))
