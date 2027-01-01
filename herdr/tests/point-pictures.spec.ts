import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Run } from '../../core/domain/gh'
import { PointPictures, describedSize } from '../src/point-pictures'

const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

let appHome = ''
let agentFolder = ''
let machinesAsked: string[] = []

beforeEach(async () => {
  appHome = await mkdtemp(join(tmpdir(), 'inbox-pictures-'))
  agentFolder = await mkdtemp(join(tmpdir(), 'inbox-agent-'))
  machinesAsked = []
})
afterEach(async () => {
  await rm(appHome, { recursive: true })
  await rm(agentFolder, { recursive: true })
})

const run: Run = async args => {
  const child = Bun.spawn([...args], { stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
  return { code: await child.exited, stdout, stderr }
}

const writeNew = (path: string, text: string) => writeFile(path, text, { flag: 'wx' })

function lookPictures() {
  const pictures = new PointPictures({
    home: () => appHome,
    run,
    runOn: machine => {
      machinesAsked.push(machine)
      return run
    },
    write: writeNew,
  })
  const shown = async (path: string, machine: string | null = null) => {
    const first = pictures.shownOf(path, machine)
    if (pictures.isDue(path, machine, Date.now())) await pictures.copy(path, machine)
    return { first, then: pictures.shownOf(path, machine), isDue: pictures.isDue(path, machine, Date.now()) }
  }

  return { shown }
}

async function agentPicture() {
  const path = join(agentFolder, 'rule.png')
  await writeFile(path, Buffer.from(PIXEL, 'base64'))
  return path
}

for (const { place, machine } of [
  { place: 'this computer', machine: null },
  { place: 'another machine', machine: 'box-2' },
])
  test(`a picture on ${place} is drawn from a copy in the app home, which outlives the agent's file`, async () => {
    const path = await agentPicture()
    const { first, then, isDue } = await lookPictures().shown(path, machine)
    expect(first).toBeNull()
    if (then === null || !('path' in then)) throw new Error('no copy was made')
    expect(then.path).toMatch(/^inbox\/pictures\/.+-rule\.png$/)
    expect(then.size).toEqual({ width: 1, height: 1 })
    expect(isDue).toBe(false)
    expect((await readFile(join(appHome, then.path))).toString('base64')).toBe(PIXEL)
    expect(machinesAsked).toEqual(machine === null ? [] : [machine])
    await rm(path)
    expect((await lookPictures().shown(path, machine)).then).toEqual(then)
  })

test('two pictures of one name whose folders differ by two letters each get a copy of their own', async () => {
  const { shown } = lookPictures()
  const copies = []
  for (const folder of ['Ab', 'BA']) {
    await mkdir(join(agentFolder, folder))
    const path = join(agentFolder, folder, 'rule.png')
    await writeFile(path, Buffer.concat([Buffer.from(PIXEL, 'base64'), Buffer.from(folder)]))
    const { then } = await shown(path)
    if (then === null || !('path' in then)) throw new Error('no copy was made')
    copies.push((await readFile(join(appHome, then.path))).subarray(-folder.length).toString())
  }
  expect(copies).toEqual(['Ab', 'BA'])
})

test('two pages open at once each get the picture from another machine', async () => {
  const path = await agentPicture()
  const { shown } = lookPictures()
  for (const { then } of await Promise.all([shown(path, 'box-2'), shown(path, 'box-2')]))
    expect(then).toMatchObject({ size: { width: 1, height: 1 } })
})

test('a picture whose file is gone says so', async () => {
  const gone = join(agentFolder, 'gone.png')
  expect((await lookPictures().shown(gone)).then).toEqual({ problem: 'the file is missing' })
  expect((await lookPictures().shown(gone, 'box-2')).then).toEqual({ problem: 'the file is missing' })
})

test('a picture takes its shape from what the file says of itself, and none when it says nothing', () => {
  const said = (text: string) => describedSize(text)
  expect(said('PNG image data, 640 x 400, 8-bit/color RGBA, non-interlaced')).toEqual({ width: 640, height: 400 })
  expect(
    said('JPEG image data, JFIF standard 1.01, density 72x72, baseline, precision 8, 1200x900, components 3'),
  ).toEqual({
    width: 1200,
    height: 900,
  })
  expect(said('SVG Scalable Vector Graphics image\n<svg width="320" height="200" viewBox="0 0 32 20">')).toEqual({
    width: 320,
    height: 200,
  })
  expect(said('SVG Scalable Vector Graphics image\n<svg viewBox="0 0 32 20">')).toEqual({ width: 32, height: 20 })
  expect(said('RIFF (little-endian) data, Web/P image\n1600x900\n')).toEqual({ width: 1600, height: 900 })
  expect(said('data')).toBeNull()
})
