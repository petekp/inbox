import { randomBytes } from 'node:crypto'
import { basename } from 'node:path'
import type { HostBinding } from './binding'
import { comparisonIn, type Comparison } from '../../core/domain/comparison'
import { besidePath, besideType, isPicture, namedFiles } from '../../core/domain/page-files'
import { comparisonPage } from './comparison-page'
import { kindOf, pageText, readAgentFile, TooLargeError, type PreviewKind } from './preview-files'
import { endsAfter } from './time-limit'

const MB = 1024 * 1024
/** How long a preview's address works after its row opened it. */
export const PREVIEW_TTL_MS = 30 * 60 * 1000
const MAX_PREVIEWS = 8
const MAX_FILES = 100
const MAX_BYTES = 60 * MB
const MAX_BYTES_ALL = 120 * MB

export type PreviewSource = {
  binding: HostBinding
  path: string
  projectFolder: string | null
  /** The session's name, which the page's header shows. */
  session: string
  /** The preview files a question recorded for its options or points, when the file is the page Inbox wrote to show them. */
  optionPreviews: readonly string[] | null
}

const KIND_WORDS: Record<PreviewKind, string> = {
  page: 'Page',
  picture: 'Picture',
  pdf: 'PDF',
  text: 'File',
  other: 'File',
}

/** The device that opened a file. `isPaired` says whether it still has its key, without which the file's address ends. */
export type Opener = { isInApp: boolean; isPaired: () => Promise<boolean> }
type BesideFile = { content: Blob; type: string }
export type Preview = {
  token: string
  name: string
  kind: PreviewKind
  /** The two lines of the header over it: the file's name, and which session it comes from. */
  title: string
  from: string
  /** What the file holds, with a page's text as UTF-8. A blob, so answers to many requests share one copy. */
  content: Blob
  /** Inbox's own comparison page, which runs only its own script. */
  isComparison: boolean
  /** Whether the iPhone app opened it, whose web view closes what Safari leaves open to a page's script. */
  isInApp: boolean
  isPaired: () => Promise<boolean>
  /** The previews page that shows this one as an option, or null. */
  parent: Preview | null
  /** A closed preview's children end with it. */
  children: string[]
  source: PreviewSource
  isOwnFolder: boolean
  /** Which folder the file was in when it was opened. */
  folder: string
  named: Set<string>
  files: Map<string, Promise<BesideFile | null>>
  usedBytes: number
  leftOut: number
  /** Whether the page or its CSS names more files than `namedFiles` reads. */
  hasUnreadNames: boolean
  /** Whether a file the page names was refused, because the page could send out what the file holds. */
  hasFilesOff: boolean
  hasEnded: () => boolean
}
type Option = { parent: Preview; path: string; opened?: Promise<Preview | null> }

const previews = new Map<string, Preview>()
/** The options of an open previews page, each read when the page first shows it. */
const options = new Map<string, Option>()

export function endPreview(token: string): void {
  const preview = previews.get(token)
  previews.delete(token)
  options.delete(token)
  for (const child of preview?.children ?? []) endPreview(child)
}

function prune() {
  for (const preview of [...previews.values()]) if (preview.hasEnded()) endPreview(preview.token)
}

const isOpen = (preview: Preview) => previews.get(preview.token) === preview
const isWaitedFor = async (preview: Preview) => isOpen(preview) && (await preview.isPaired())
const usedByAll = () => [...previews.values()].reduce((sum, preview) => sum + preview.usedBytes, 0)
const opened = () => [...previews.values()].filter(preview => preview.parent === null)

function makeRoom(bytes: number) {
  for (const oldest of opened()) {
    const hasRoom = opened().length < MAX_PREVIEWS && usedByAll() + bytes <= MAX_BYTES_ALL
    if (hasRoom) return
    endPreview(oldest.token)
  }
}

const newToken = () => randomBytes(32).toString('hex')

async function readPreview(
  source: PreviewSource,
  { token, isInApp, isPaired, parent }: Opener & { token: string; parent: Preview | null },
): Promise<Preview> {
  const { bytes, isOwnFolder, folder } = await readAgentFile(source.binding, source.path, source.projectFolder, {
    isWanted: async () => parent === null || isWaitedFor(parent),
  })
  const name = basename(source.path)
  const kind = kindOf(name, bytes)
  const isOptionPage = source.optionPreviews !== null
  const text = kind === 'page' ? pageText(bytes) : ''
  const content = new Blob([kind === 'page' ? text : new Uint8Array(bytes)])
  const comparison = kind === 'page' ? comparisonIn(bytes.toString('utf8')) : null
  const { names, hasMore } = namedFiles(comparison === null ? text : '')
  const preview: Preview = {
    ...{ token, name, kind, content, isInApp, isPaired, parent, source, isOwnFolder, folder },
    title: isOptionPage ? 'Previews' : name,
    from: isOptionPage ? `From ${source.session}` : `${KIND_WORDS[kind]} from ${source.session}`,
    isComparison: comparison !== null,
    children: [],
    named: names,
    files: new Map(),
    usedBytes: content.size,
    leftOut: 0,
    hasUnreadNames: hasMore,
    hasFilesOff: false,
    hasEnded: parent?.hasEnded ?? endsAfter(PREVIEW_TTL_MS),
  }
  if (comparison !== null) preview.content = new Blob([await comparisonPage(withOptions(preview, comparison))])
  return preview
}

/**
 * `comparison` with an address for each option's preview, `shown` in the page and `full` alone. A preview the question did
 * not record, or that no page can show, keeps only its name, in `elsewhere`.
 */
function withOptions(page: Preview, comparison: Comparison): Comparison {
  const choices = comparison.choices.map(choice => {
    if (!choice || typeof choice !== 'object') return choice
    const { preview, shown: _shown, full: _full, elsewhere: _elsewhere, ...rest } = choice as Record<string, unknown>
    if (typeof preview !== 'string' || preview === '') return rest
    const isRecorded = page.source.optionPreviews?.includes(preview) ?? false
    const canShow = preview.startsWith('/') && (isPicture(preview) || /\.html?$/i.test(preview))
    if (!isRecorded || !canShow) return { ...rest, elsewhere: preview }
    const token = newToken()
    options.set(token, { parent: page, path: preview })
    page.children.push(token)
    const files = `../../${token}/files/`
    return {
      ...rest,
      preview,
      shown: isPicture(preview) ? files + encodeURIComponent(basename(preview)) : files,
      full: `../../${token}/option`,
    }
  })
  return { ...comparison, choices }
}

/** Reads a row's file and gives it an address that works for `PREVIEW_TTL_MS`. */
export async function openPreview(source: PreviewSource, opener: Opener): Promise<Preview> {
  prune()
  const preview = await readPreview(source, { ...opener, token: newToken(), parent: null })
  makeRoom(preview.usedBytes)
  previews.set(preview.token, preview)
  setTimeout(() => endPreview(preview.token), PREVIEW_TTL_MS).unref()
  return preview
}

async function openOption(token: string, { parent, path }: Option): Promise<Preview | null> {
  const source = { ...parent.source, path, optionPreviews: null }
  const { isInApp, isPaired } = parent
  const preview = await readPreview(source, { token, isInApp, isPaired, parent }).catch(() => null)
  const hasRoom = preview !== null && isOpen(parent) && usedByAll() + preview.usedBytes <= MAX_BYTES_ALL
  if (preview === null || !hasRoom) {
    parent.leftOut += 1
    return null
  }
  parent.hasUnreadNames ||= preview.hasUnreadNames
  previews.set(token, preview)
  return preview
}

export async function previewAt(token: string): Promise<Preview | null> {
  prune()
  const preview = previews.get(token)
  const option = options.get(token)
  const opener = preview ?? option?.parent
  if (!opener || !(await opener.isPaired())) return null
  if (preview) return preview
  if (!option) return null
  option.opened ??= openOption(token, option)
  return option.opened
}

async function readBeside(preview: Preview, path: string, type: string): Promise<BesideFile | null> {
  const { binding, projectFolder } = preview.source
  let bytes: Buffer
  try {
    ;({ bytes } = await readAgentFile(binding, preview.source.path, projectFolder, {
      beside: { path, folder: preview.folder },
      isWanted: () => isWaitedFor(preview),
    }))
  } catch (error) {
    if (error instanceof TooLargeError) preview.leftOut += 1
    return null
  }
  const isPastLimit = preview.usedBytes + bytes.length > MAX_BYTES || usedByAll() + bytes.length > MAX_BYTES_ALL
  if (isPastLimit) {
    preview.leftOut += 1
    return null
  }
  preview.usedBytes += bytes.length
  if (type.startsWith('text/css')) {
    const { names, hasMore } = namedFiles(bytes.toString('utf8'), path)
    for (const name of names) preview.named.add(name)
    const tab = preview.parent ?? preview
    tab.hasUnreadNames ||= hasMore
  }
  return { content: new Blob([new Uint8Array(bytes)]), type }
}

/**
 * The file at `written`, a path from the page's folder. The page or its CSS must name the file, or it is a picture in the
 * page's own folder, whose name the page's script may build.
 */
export async function besideFile(preview: Preview, written: string): Promise<BesideFile | null> {
  if (preview.kind === 'picture' && written === preview.name) {
    const type = besideType(preview.name)
    return type === null ? null : { content: preview.content, type }
  }
  const path = besidePath(written)
  const type = path === null ? null : besideType(path)
  if (preview.kind !== 'page' || preview.isComparison || path === null || type === null) return null
  const isPictureInOwnFolder = preview.isOwnFolder && !path.includes('/') && isPicture(path)
  if (!preview.named.has(path) && !isPictureInOwnFolder) return null
  const known = preview.files.get(path)
  if (known) return known
  if (preview.files.size >= MAX_FILES) {
    preview.leftOut += 1
    return null
  }
  const read = readBeside(preview, path, type)
  preview.files.set(path, read)
  return read
}
