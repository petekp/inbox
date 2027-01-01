import { describe, expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { EMPTY } from '../core/domain/ledger'
import { closeItem, reopenItem } from '../core/domain/ledger-close'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { pictureHead, pointPicturePaths } from '../core/domain/point-pictures'
import type { PointPictures } from '../core/domain/point-pictures'
import { NO_TOOL_FILES } from '../core/domain/tool-files'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { copyPictures, PICTURES_MAX_BYTES, syncPointPictures } from '../core/runtime/point-pictures'
import type { PictureFiles } from '../core/runtime/point-pictures'
import { PREVIEW_PAGE_KEEP_MS, previewPlace } from '../core/runtime/preview-pages'
import type { PreviewPlace } from '../core/runtime/preview-pages'
import { recordItem } from '../core/runtime/record-tool'
import type { LastAction, Ledger, Session } from '../types'

const MINUTE = 60 * 1000
const DAY = 24 * 60 * MINUTE
const NOW = 100 * DAY
const FIELDS = { ...TOOL_FIELDS, record: [...TOOL_FIELDS.record, 'points', 'previews'] }

function png(width: number, height: number, mark = 0): Uint8Array {
  const bytes = new Uint8Array(40)
  bytes.set([0x89, 0x50, 0x4e, 0x47])
  new DataView(bytes.buffer).setUint32(16, width)
  new DataView(bytes.buffer).setUint32(20, height)
  bytes[39] = mark

  return bytes
}

const textBytes = (text: string, ...rest: number[]) =>
  Uint8Array.from([...[...text].map(c => c.charCodeAt(0)), ...rest])

type Saved = { bytes: Uint8Array; size: number; mtimeMs: number }

function memoryFiles(clock: { now: number }) {
  const saved = new Map<string, Saved>()
  const put = (path: string, bytes: Uint8Array, size = bytes.length) =>
    void saved.set(path, { bytes, size, mtimeMs: clock.now })
  const get = (path: string) => {
    const f = saved.get(path)
    if (!f) throw new Error(`no file ${path}`)
    return f
  }
  const files: PictureFiles = {
    list: async folder =>
      [...saved].flatMap(([path, f]) =>
        path.startsWith(`${folder}/`)
          ? [{ name: path.slice(folder.length + 1), size: f.size, mtimeMs: f.mtimeMs }]
          : [],
      ),
    read: async path => (saved.has(path) ? String.fromCharCode(...get(path).bytes) : null),
    write: async (path, text) => put(path, Uint8Array.from([...text].map(c => c.charCodeAt(0)))),
    remove: async path => void saved.delete(path),
    size: async path => saved.get(path)?.size ?? null,
    copy: async (from, to) => put(to, get(from).bytes, get(from).size),
    move: async (from, to) => {
      saved.set(to, get(from))
      saved.delete(from)
    },
    head: async (path, count) => get(path).bytes.subarray(0, count),
    contentId: async path =>
      get(path)
        .bytes.reduce((sum, byte) => (sum * 31 + byte) % 0xffffff, 7)
        .toString(16),
  }

  return {
    files,
    put,
    copies: () => [...saved.keys()].filter(p => /^\/state\d*\/inbox\/pictures\/[^/]+\.\w{3}$/.test(p)),
  }
}

let folders = 0
function world() {
  const clock = { now: NOW }
  const memory = memoryFiles(clock)
  const env = { XDG_STATE_HOME: `/state${folders++}` }
  const placeOf = (session: string): PreviewPlace => {
    const place = previewPlace(env, 'claude-code', session)
    if (!place) throw new Error('no state folder')
    return place
  }
  const copy = (raw: Record<string, unknown>, session = 'a', fields = FIELDS.record) =>
    copyPictures(memory.files, placeOf(session), pointPicturePaths(raw, fields), clock.now, () => undefined)
  const record = async (previews: string[], ledger: Ledger = { ...EMPTY, turn: 1 }, session = 'a') => {
    const raw = { kind: 'question', ask: 'Are the rules right?', points: ['Colors\nBlue', 'Motion\nFast'], previews }
    const pictures: PointPictures = await copy(raw, session)
    return recordItem(CLAUDE_CODE, ledger, raw, clock.now, FIELDS, [], undefined, { ...NO_TOOL_FILES, pictures })
  }
  const sync = (session: string, ledger: Ledger, lastActions: Session['lastActions'] = {}) =>
    syncPointPictures(memory.files, placeOf(session), { ledger, lastActions }, clock.now)

  return { ...memory, clock, copy, record, sync }
}

const previewsIn = (ledger: Ledger) => ledger.items[0]?.points?.map(p => p.preview)

test('a point shows a copy of its picture, which stays when the agent overwrites the file, and the new file reads as another picture', async () => {
  const w = world()
  w.put('/work/a.png', png(10, 10))
  w.put('/work/b.png', png(10, 10))
  const first = await w.record(['/work/a.png', '/work/b.png'])
  const [colors, motion] = previewsIn(first.ledger) ?? []
  expect(colors).toContain('/inbox/pictures/')
  expect(motion).toBe(colors)
  expect(w.copies()).toEqual([colors])

  w.put('/work/a.png', png(10, 10, 1))
  const second = await w.record(['/work/a.png', '/work/b.png'], first.ledger)
  const updated = previewsIn(second.ledger)?.[0]
  expect(updated).toContain('/inbox/pictures/')
  expect(updated).not.toBe(colors)
  expect(previewsIn(second.ledger)?.[1]).toBe(colors)
  expect(w.copies().length).toBe(2)
})

test('a picture that is missing or breaks a limit is left out, and the answer names its point and why', async () => {
  const w = world()
  w.put('/work/wide.png', png(8001, 10))
  w.put('/work/big.png', png(10, 10), 5 * 1024 * 1024 + 1)
  w.put('/work/text.png', new Uint8Array([1, 2, 3]))
  const r = await w.record(['/work/gone.png', '/work/wide.png'])
  expect(r.ledger.items[0]?.points?.map(p => p.noPicture)).toEqual([
    'the file is missing',
    'a side is over 8,000 pixels',
  ])
  expect(r.result).toContain(
    'The user sees no picture for "Colors" (the file is missing), "Motion" (a side is over 8,000 pixels).',
  )

  const again = await w.record(['/work/big.png', '/work/text.png'])
  expect(again.ledger.items[0]?.points?.map(p => p.noPicture)).toEqual([
    'it is over 5 MB',
    'it is not a PNG, JPEG, WebP, GIF or SVG',
  ])

  w.put('/work/cut.png', png(10, 10).subarray(0, 8))
  w.put('/work/page.svg', textBytes('<!doctype html><html><svg width="9"></svg></html>'))
  const broken = await w.record(['/work/cut.png', '/work/page.svg'])
  expect(broken.ledger.items[0]?.points?.map(p => p.noPicture)).toEqual([
    'its size could not be read',
    'it is not a PNG, JPEG, WebP, GIF or SVG',
  ])
  expect(w.copies()).toEqual([])
})

test('pages and links keep the path the agent gave, and a call with options, or to a tool that takes no points, copies nothing', async () => {
  const w = world()
  w.put('/work/a.png', png(10, 10))
  const r = await w.record(['/work/rules.html', 'https://example.com/a.png'])
  expect(previewsIn(r.ledger)).toEqual(['/work/rules.html', 'https://example.com/a.png'])
  expect((await w.copy({ kind: 'question', options: ['A', 'B'], previews: ['/work/a.png'] })).size).toBe(0)
  expect((await w.copy({ id: 'i1', previews: ['/work/a.png'] }, 'a', ['id', 'previews'])).size).toBe(0)
  expect(w.copies()).toEqual([])
})

describe('the pictures folder', () => {
  const large = 4 * 1024 * 1024
  const answered = { how: 'done', outcome: 'answered' } as const
  const fill = async (w: ReturnType<typeof world>, session: string, marks: number[], isClosed: boolean) => {
    for (const mark of marks) {
      w.put(`/work/${mark}.png`, png(10, 10, mark), large)
      const name = `${session}-${mark}`
      const { ledger } = await w.record([`/work/${mark}.png`, ''], undefined, name)
      w.clock.now += 2 * MINUTE
      await w.sync(name, isClosed ? closeItem(ledger, ledger.items[0]?.id ?? '', answered, w.clock.now) : ledger)
    }
  }
  const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i)

  test('makes room by removing the oldest pictures of closed questions, and none that an open one names', async () => {
    const w = world()
    await fill(w, 'open', range(0, 30), false)
    const open = w.copies()
    await fill(w, 'closed', range(30, 32), true)
    const closed = w.copies().slice(open.length)
    await fill(w, 'more', range(62, 2), false)
    const left = w.copies()
    expect(open.every(p => left.includes(p))).toBe(true)
    expect(closed.filter(p => !left.includes(p))).toEqual(closed.slice(0, 2))
    expect(left.length * large <= PICTURES_MAX_BYTES).toBe(true)
  })

  test('leaves out a new picture when open questions fill it', async () => {
    const w = world()
    await fill(w, 'open', range(0, 62), false)
    w.put('/work/new.png', png(10, 10, 99), large)
    const r = await w.record(['/work/new.png', ''])
    expect(r.ledger.items[0]?.points?.[0]?.noPicture).toBe('the pictures folder is full')
    expect(w.copies().length).toBe(62)
  })

  test('keeps an open question its picture after a late write of an older ledger, after Undo, and after the same picture comes again', async () => {
    const w = world()
    w.put('/work/a.png', png(10, 10), large)
    const { ledger } = await w.record(['/work/a.png', ''])
    const id = ledger.items[0]?.id ?? ''
    await w.sync('a', { ...EMPTY, turn: 1 })
    w.clock.now += 2 * MINUTE
    const closed = closeItem(ledger, id, answered, w.clock.now)
    await w.sync('a', closed)
    await w.sync('a', reopenItem(closed, id))
    w.clock.now += PREVIEW_PAGE_KEEP_MS + DAY
    await w.sync('other', EMPTY)
    expect(w.copies().length).toBe(1)

    await w.sync('a', closed)
    await w.record(['/work/a.png', ''], closed)
    w.clock.now += PREVIEW_PAGE_KEEP_MS + DAY
    await w.sync('other', EMPTY)
    expect(w.copies().length).toBe(1)
  })

  const recorded = async (w: ReturnType<typeof world>) => {
    w.put('/work/a.png', png(10, 10), large)
    const { ledger } = await w.record(['/work/a.png', ''])
    w.clock.now += 2 * MINUTE
    const closed = closeItem(ledger, ledger.items[0]?.id ?? '', answered, w.clock.now)
    return { ledger, closed, picture: previewsIn(ledger)?.[0] ?? '' }
  }

  test('keeps the picture that a comment was sent on, after the agent changes it and the comment is lost', async () => {
    const w = world()
    const { ledger, picture } = await recorded(w)
    w.put('/work/b.png', png(10, 10, 1))
    const changed = (await w.record(['/work/b.png', ''], ledger)).ledger
    const id = changed.items[0]?.id ?? ''
    const points = { Colors: { comment: 'Too dark', on: { text: 'Blue', preview: picture } } }
    const lost = { at: w.clock.now, points, delivery: { state: 'failed' as const, reason: 'cancelled' as const } }
    const last: LastAction = { kind: 'talk', action: 'type', text: 'Reply', at: w.clock.now, earlierSends: [lost] }
    const later = async (lastActions: Session['lastActions']) => {
      w.clock.now += 2 * MINUTE
      await w.sync('a', changed, lastActions)
      w.clock.now += PREVIEW_PAGE_KEEP_MS + DAY
      await w.sync('other', EMPTY)
    }

    await later({ [id]: last })
    expect(w.copies()).toContain(picture)
    await later({})
    expect(w.copies()).not.toContain(picture)
  })

  test('keeps a picture while the session or its fork has the question open, whichever closes it first', async () => {
    const w = world()
    const { ledger, closed, picture } = await recorded(w)
    await w.sync('fork', closed)
    await fill(w, 'full', range(1, 63), true)
    expect(w.copies()).toContain(picture)

    await w.sync('fork', ledger)
    await w.sync('a', closed)
    await fill(w, 'more', range(101, 63), true)
    expect(w.copies()).toContain(picture)

    await w.sync('fork', closed)
    await fill(w, 'last', range(170, 63), true)
    await fill(w, 'final', range(1, 10), true)
    expect(w.copies()).not.toContain(picture)
  })

  test('keeps the picture each of several sent answers to an open point was given to', async () => {
    const w = world()
    const { ledger, picture } = await recorded(w)
    const [item] = ledger.items
    const [point, ...others] = item?.points ?? []
    if (!item || !point) throw new Error('no point')
    const on = (preview: string) => ({ comment: 'Bluer', on: { text: point.text, preview } })
    const pinned = { ...on('/e.png'), spot: { x: 0.5, y: 0.5, isOnBefore: true as const, picture } }
    for (const given of [on(picture), pinned]) {
      const first = { ...given, at: 1 }
      const answer = { ...on('/b.png'), at: 3, before: { ...on('/c.png'), at: 2, before: first } }
      const shown = { ...point, preview: '/d.png', answer }
      await w.sync('a', { ...ledger, items: [{ ...item, points: [shown, ...others] }] })
      await fill(w, 'full', range(1, 63), true)
      expect(w.copies()).toContain(picture)
    }
  })

  test('keeps a picture for an hour after its question closes, while a fork or a refused message can still show it', async () => {
    const w = world()
    const { ledger, closed, picture } = await recorded(w)
    await w.sync('a', closed)
    await fill(w, 'full', range(1, 20), true)
    w.put('/work/more.png', png(10, 10, 99), PICTURES_MAX_BYTES - 21 * large + 1)
    const refused = await w.record(['/work/more.png', ''])
    expect(refused.ledger.items[0]?.points?.[0]?.noPicture).toBeDefined()
    expect(w.copies()).toContain(picture)

    await w.sync('fork', ledger)
    w.clock.now += PREVIEW_PAGE_KEEP_MS - DAY
    await fill(w, 'last', range(101, 70), true)
    expect(w.copies()).toContain(picture)
  })

  test('leaves a picture another process has just moved aside, however old it is, and clears one left there', async () => {
    const w = world()
    const { picture } = await recorded(w)
    const movedAt = w.clock.now + 30 * DAY
    const aside = `${picture.slice(0, picture.lastIndexOf('/'))}/new-${movedAt}-other-0`
    await w.files.move(picture, aside)
    w.clock.now = movedAt + MINUTE
    await w.sync('b', EMPTY)
    expect(await w.files.size(aside)).toBe(large)
    w.clock.now += DAY
    await w.sync('b', EMPTY)
    expect(await w.files.size(aside)).toBe(null)
  })

  test('keeps a picture another process holds just as it is being removed', async () => {
    const w = world()
    const { closed, picture } = await recorded(w)
    await w.sync('a', closed)
    const { move } = w.files
    w.files.move = async (from, to) => {
      await move(from, to)
      if (from === picture) await w.files.write(`${picture}.open-other`, '')
    }
    w.clock.now += PREVIEW_PAGE_KEEP_MS + DAY
    await w.sync('b', EMPTY)
    expect(w.copies()).toEqual([picture])
  })

  test('gives a fork the same copy of a picture it sends again, so an OK on it stands', async () => {
    const w = world()
    const { ledger, picture } = await recorded(w)
    const again = await w.record(['/work/a.png', ''], ledger, 'fork')
    expect(previewsIn(again.ledger)?.[0]).toBe(picture)
  })

  test("keeps a closed question's pictures for 14 days, and an open one's for as long as it is open", async () => {
    const w = world()
    await fill(w, 'open', [1], false)
    await fill(w, 'closed', [2], true)
    w.clock.now += PREVIEW_PAGE_KEEP_MS - DAY
    await w.sync('other', EMPTY)
    expect(w.copies().length).toBe(2)
    w.clock.now += 2 * DAY
    await w.sync('other', EMPTY)
    expect(w.copies().length).toBe(1)
    w.clock.now += 30 * DAY
    await w.sync('other', EMPTY)
    expect(w.copies().length).toBe(1)
  })
})

test("a picture's kind and size come from its first bytes", () => {
  const jpeg = Uint8Array.from([
    0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc4, 0, 3, 9, 0xff, 0xc2, 0, 17, 8, 0x01, 0x02, 0x03, 0x04,
  ])
  expect(pictureHead(jpeg)).toEqual({ kind: 'jpg', width: 0x304, height: 0x102 })
  expect(pictureHead(jpeg.subarray(0, 12))).toEqual({ kind: 'jpg', width: null, height: null })
  expect(pictureHead(textBytes('GIF89a', 0x10, 0x01, 0x20, 0))).toEqual({ kind: 'gif', width: 272, height: 32 })
  expect(pictureHead(textBytes('RIFF....WEBPVP8X', 10, 0, 0, 0, 0, 0, 0, 0, 0xff, 0x01, 0, 0x1f, 0, 0))).toEqual({
    kind: 'webp',
    width: 512,
    height: 32,
  })
  expect(pictureHead(textBytes('RIFF....WEBPVP8L', 0, 0, 0, 0, 0x2f, 0xff, 0xc1, 0x07, 0))).toEqual({
    kind: 'webp',
    width: 512,
    height: 32,
  })
  expect(pictureHead(textBytes('RIFF....WEBPVP8 ', 0, 0, 0, 0, 0, 0, 0, 0x9d, 0x01, 0x2a, 0, 2, 32, 0))).toEqual({
    kind: 'webp',
    width: 512,
    height: 32,
  })
  const prolog = '<?xml version="1.0"?>\n<!-- <p> --><!DOCTYPE svg [<!ENTITY a "b">]>\n'
  expect(pictureHead(textBytes(`${prolog}<svg width="9">`))?.kind).toBe('svg')
  expect(pictureHead(textBytes('<html>'))).toBe(null)
})
