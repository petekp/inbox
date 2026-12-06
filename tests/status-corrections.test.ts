import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { parseStatus } from '../core/domain/status'
import { opsOf } from './status-helpers'

test('a correction takes back the lines it restates or names, and the lines it keeps still apply', () => {
  expect(
    opsOf(
      'DONE: Fixture data | draft PR open\nHEAD: Fixtures | Making posts work\nCorrection: the PR is a draft, so the subject stays open.\nNEW: waits-on-other | Fixture data | draft PR open',
    ),
  ).toEqual([
    { kind: 'head', title: 'Fixtures', description: 'Making posts work' },
    { kind: 'new', status: 'waits-on-other', name: 'Fixture data', text: 'draft PR open' },
  ])
  expect(
    opsOf(
      'DONE: s2 | merged\nLINK: i3 | s3\nCorrection: the lines above must stand as written, and the ask also holds up s4.\nLINK: i3 | s4',
    ),
  ).toEqual([
    { kind: 'done', ref: 's2', text: 'merged' },
    { kind: 'link', ref: 'i3', subject: 's3' },
    { kind: 'link', ref: 'i3', subject: 's4' },
  ])
  expect(
    opsOf(
      'NEW: working | Search index | PR open\nDONE: Search index | PR open\nCorrections: ignore that DONE, since the PR is not merged.\nHEAD: Search | Speeding up search',
    ),
  ).toEqual([
    { kind: 'new', status: 'working', name: 'Search index', text: 'PR open' },
    { kind: 'head', title: 'Search', description: 'Speeding up search' },
  ])
  expect(
    opsOf('SET: s2 | done | merged\nCorrection: ignore the SET, s2 is not finished.\nSET: s3 | queued | next'),
  ).toEqual([{ kind: 'set', ref: 's3', status: 'queued', text: 'next' }])
  expect(opsOf('DONE: s2 | merged\nCorrection: the DONE is right, ignore my doubt above.')).toHaveLength(1)
  expect(
    opsOf(
      'NEW: working | Search index | PR open\nDONE: Search index | PR open\nCorrection: that DONE is wrong, since the PR is not merged. Ignore it.',
    ),
  ).toEqual([{ kind: 'new', status: 'working', name: 'Search index', text: 'PR open' }])
  expect(
    opsOf(
      'NEW: working | Comment fixes | built\nHEAD: Comments | Fixing comments\nCorrection: only the lines I mean to apply are the following.\nNEW: working | Comment audit | built',
    ),
  ).toEqual([{ kind: 'new', status: 'working', name: 'Comment audit', text: 'built' }])
  expect(
    opsOf(
      'NEW: working | Docs pass | started\nCorrection: only the status word was wrong; the following line fixes it.\nSET: s1 | waits-on-other | PR open',
    ),
  ).toHaveLength(2)
  for (const correction of [
    'The DONE is wrong, since the PR is not merged. Ignore it.',
    'That DONE is wrong, since the PR is not merged. Ignore it.',
    'Do NOT apply the DONE line.',
  ]) {
    expect(
      opsOf(`NEW: working | Search index | PR open\nDONE: Search index | PR open\nCorrection: ${correction}`),
    ).toEqual([{ kind: 'new', status: 'working', name: 'Search index', text: 'PR open' }])
  }
  expect(
    opsOf(
      'NEXT: Write the docs\nSET: s1 | done | shipped\nCorrection: ignore the next line, s1 is not done.\nSET: s1 | working | building',
    ),
  ).toEqual([
    { kind: 'next', ref: 'Write the docs' },
    { kind: 'set', ref: 's1', status: 'working', text: 'building' },
  ])
  for (const correction of [
    'only the line for s1 was wrong; the following line fixes it.',
    'only the one about s1 is wrong, the following SET replaces it.',
  ]) {
    expect(
      opsOf(
        `DONE: s2 | merged\nHEAD: Fixtures | Making posts work\nSET: s1 | done | shipped\nCorrection: ${correction}\nSET: s1 | waits-on-other | PR open`,
      ),
    ).toEqual([
      { kind: 'done', ref: 's2', text: 'merged' },
      { kind: 'head', title: 'Fixtures', description: 'Making posts work' },
      { kind: 'set', ref: 's1', status: 'waits-on-other', text: 'PR open' },
    ])
  }
  for (const correction of [
    'apply only the following.',
    'only the following lines apply.',
    'only the lines in the following answer apply.',
  ]) {
    expect(opsOf(`DONE: s2 | merged\nCorrection: ${correction}\nSET: s3 | queued | next`)).toHaveLength(1)
  }
  for (const correction of [
    'Only the following SET is new; the lines above stand.',
    'The lines above stand; only the following line is new.',
    'only the following line is new, and the rest still holds.',
    'only the following is new; the earlier lines still apply.',
    'only the following is new; everything above is unchanged.',
    'keep the lines above; only the following line is new.',
    'Only the following SET is new; the DONE above stands.',
    'only the following is new; the earlier DONE stands.',
    'only the following is new, so keep the DONE above.',
    'only the following is new; the above lines still stand.',
    'only the following is new; the lines above this correction remain valid.',
  ]) {
    expect(opsOf(`DONE: s2 | merged\nCorrection: ${correction}\nSET: s3 | queued | next`)).toHaveLength(2)
  }
  for (const correction of [
    'apply only the following; none of the lines above stand.',
    'apply only the following; the lines above do not stand.',
    'do not keep the lines above; apply only the following.',
    "don't keep the earlier lines; only the following apply.",
    'apply only the following; none of my lines above stand.',
    'apply only the following; neither line above stands.',
    'only the following lines apply; the others remain open.',
    'only the following lines apply; keep the rest open.',
    'apply only the following; the rest is unchanged.',
  ]) {
    expect(opsOf(`DONE: s2 | merged\nCorrection: ${correction}\nSET: s3 | queued | next`)).toHaveLength(1)
  }
  expect(
    opsOf(
      'DONE: s2 | merged\nCorrection: s1 counts as done only following the merge, so it stays open.\nSET: s1 | working | x',
    ),
  ).toHaveLength(2)
  expect(
    opsOf('NEW: working | Search | built\nDONE: s2 | merged\nCorrection: ignore the NEW and the DONE.'),
  ).toHaveLength(2)
  expect(parseStatus('Correction: nothing above applies.')).toBeNull()
})

test('a correction keeps the earlier lines when it says they stand and also negates something else', () => {
  for (const correction of [
    'nothing else changes and the lines above stand; apply only the following:',
    'the DONE above is not wrong and still stands; add only the following:',
    'nothing above is wrong and the lines above stand, so add only the following:',
    'the lines above stand; only the following line is new:',
    's1 is not finished, but the lines above stand; apply only the following:',
    'the DONE above is right and still stands; add only the following:',
    'the lines above stand with no other change; apply only the following:',
    'the lines above still stand no matter what; apply only the following:',
    'the lines above stand with no exceptions; apply only the following:',
    'the DONE above still applies with no edits; apply only the following:',
  ]) {
    expect(opsOf(`DONE: s2 | merged\nCorrection: ${correction}\nSET: s3 | queued | next`)).toEqual([
      { kind: 'done', ref: 's2', text: 'merged' },
      { kind: 'set', ref: 's3', status: 'queued', text: 'next' },
    ])
  }
  for (const correction of [
    "apply only the following; the previous lines don't stand.",
    'apply only the following; the lines above no longer hold.',
    'apply only the following; not all of the lines above stand.',
    'apply only the following; the DONE above is wrong and no longer stands.',
    'apply only the following; the DONE above is wrong and still stands.',
    'apply only the following; the lines above stand no more.',
    'apply only the following; the lines above stand not.',
    'apply only the following; the lines above hold no longer.',
    'apply only the following; the lines above stand in no way.',
    'apply only the following; do not let the lines above stand.',
    "apply only the following; don't say the lines above stand.",
    'apply only the following; I do not think the lines above stand.',
    'apply only the following; it is not true that the lines above stand.',
    'apply only the following; it is not the case that the lines above stand.',
    'apply only the following; nothing in the lines above stands.',
    'apply only the following; not a single line above stands.',
    'apply only the following; not every line above stands.',
  ]) {
    expect(opsOf(`DONE: s2 | merged\nCorrection: ${correction}\nSET: s3 | queued | next`)).toHaveLength(1)
  }
})

test('a correction that says not to leave out a line keeps it', () => {
  for (const correction of [
    'do not ignore the DONE line.',
    "don't disregard that DONE.",
    'that DONE is right. Do not ignore it.',
  ]) {
    expect(opsOf(`NEW: working | Search | built\nDONE: s2 | merged\nCorrection: ${correction}`)).toHaveLength(2)
  }
  expect(
    opsOf('DONE: s2 | merged\nCorrection: do not ignore the DONE line, ignore the SET line.\nSET: s3 | queued | next'),
  ).toEqual([
    { kind: 'done', ref: 's2', text: 'merged' },
    { kind: 'set', ref: 's3', status: 'queued', text: 'next' },
  ])
  expect(
    opsOf('SET: s2 | done | merged\nCorrection: do not ignore the SET line; ignore the DONE.\nSET: s3 | queued | next'),
  ).toEqual([
    { kind: 'done', ref: 's2', text: 'merged' },
    { kind: 'set', ref: 's3', status: 'queued', text: 'next' },
  ])
  expect(
    opsOf('DONE: s2 | merged\nSET: s3 | queued | next\nCorrection: do not ignore the SET line; ignore the DONE.'),
  ).toEqual([{ kind: 'set', ref: 's3', status: 'queued', text: 'next' }])
  expect(
    opsOf('NEW: working | Search | built\nDONE: s2 | merged\nCorrection: do not keep that DONE, ignore it.'),
  ).toHaveLength(1)
})

test('a correction that leaves out one line and says not to leave out another takes back only the first', () => {
  for (const correction of [
    'ignore the DONE line, but do not ignore the NEW line.',
    'the DONE is wrong; ignore it. Do not ignore the NEW.',
    'ignore the earlier DONE line.',
    'don’t apply the DONE line.',
    'that previous DONE was wrong. Ignore it.',
    'no — ignore the DONE line.',
    'nothing changed — disregard the DONE line.',
  ]) {
    expect(opsOf(`NEW: working | Search | built\nDONE: s2 | merged\nCorrection: ${correction}`)).toEqual([
      { kind: 'new', status: 'working', name: 'Search', text: 'built' },
    ])
  }
})
