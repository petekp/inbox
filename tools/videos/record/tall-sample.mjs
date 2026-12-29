// Adds rows to the demo's sample in a copy of the repo, so beat 12's tall windows are full of rows.
//
//   node tools/videos/record/tall-sample.mjs <copy>   then build the copy with INBOX_DEMO_RECORDING=1
//
// Give it a copy, such as one from `git archive`. It edits core/view/demo.ts there, and the shipped sample stays
// as it is.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const copy = process.argv[2]
if (!copy) throw new Error('tall-sample: name the copy to edit')
if (existsSync(join(copy, '.git'))) throw new Error('tall-sample: that is a checkout. Give it a copy without .git')

const ask = (id, kind, text, minutes, more = '') => `
        {
          id: '${id}',
          kind: '${kind}',
          label: null,
          from: 'record',
          ask: '${text}',
          options: [],
          rec: null,
          helps: [],
          turn: 11,
          at: now - ${minutes} * MIN,${more}
        },`

const finding = (id, kind, title, detail, path, minutes) => `
        {
          id: '${id}',
          kind: '${kind}',
          title: '${title}',
          detail: '${detail}',
          path: '${path}',
          at: now - ${minutes} * MIN,
        },`

const questions = [
  ask('d30', 'question', 'Let a glance follow you from room to room?', 44),
  ask('d31', 'question', 'Play a sound when a glance arrives?', 52),
  ask('d32', 'question', 'Keep dismissed glances for a day, or a week?', 58),
  ask('d39', 'question', 'Dim every glance at night?', 64),
].join('')

const tasks = [
  ask('d33', 'task', 'Try a pinch with gloves on', 31),
  ask('d34', 'task', 'Wear the glasses for an hour and note any eye strain', 36),
  ask('d35', 'task', 'Pick a chime for new glances', 52),
  ask('d40', 'task', 'Check the pinch on the older wristband', 61),
].join('')

const findings = [
  finding(
    'd36',
    'issue',
    'Two quick pinches dismiss two glances',
    'The second pinch lands on the glance behind the first, which the wearer never meant to dismiss.',
    'src/input/pinch.ts',
    70,
  ),
  finding(
    'd37',
    'issue',
    'Glances are hard to read against a white wall',
    'The text has no backing, so it fades into a bright background.',
    'src/view/Glance.tsx',
    80,
  ),
  finding(
    'd38',
    'opportunity',
    'Pairing could show how much battery is left',
    'The glasses already send their charge while they pair.',
    'src/pair/Pairing.tsx',
    150,
  ),
].join('')

const SECOND_QUESTION = `context: 'Testers sometimes dismissed the wrong glance and wanted it back.',
          options: ['Leave it gone', 'Bring it back'],
          optionDescriptions: {
            'Leave it gone': 'You can still ask for it by voice.',
            'Bring it back': 'It returns when your eyes rest on its old spot.',
          },`

const SECOND_TASK = `context: 'The new lenses are darker, so the text may be too faint outside.',
          options: ['Readable', 'Washed out'],
          optionDescriptions: {
            Readable: 'The text stays as it is.',
            'Washed out': 'The text gets a dark backing outdoors.',
          },`

const edits = [
  ["options: ['Leave it gone', 'Bring it back'],", SECOND_QUESTION],
  ["options: ['Readable', 'Washed out'],", SECOND_TASK],
  ['      ],\n      closed: [', `${questions}${tasks}\n      ],\n      closed: [`.replace(/^\n/, '')],
  ['      findings: [', `      findings: [${findings}`],
  ["d17: ['s2'] }", "d17: ['s2'], d16: ['s5'], d33: ['s1'], d34: ['s5'], d35: ['s1'], d40: ['s1'] }"],
  ['nextId: 25,', 'nextId: 41,'],
]

const path = join(copy, 'core/view/demo.ts')
let source = readFileSync(path, 'utf8')
for (const [from, to] of edits) {
  if (source.split(from).length !== 2) throw new Error(`tall-sample: demo.ts does not have exactly one ${from}`)
  source = source.replace(from, () => to)
}
writeFileSync(path, source)
