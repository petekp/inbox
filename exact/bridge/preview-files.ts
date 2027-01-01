import { agentExec } from './core'
import type { HostBinding } from './binding'
import { FILE_REFUSALS } from '../../core/domain/file-text'

const MB = 1024 * 1024
/** The largest file a preview shows from this Mac, and from another machine, whose files arrive through Herdr. */
const FILE_LIMIT = { local: 25 * MB, remote: 5 * MB }
const READS_AT_ONCE = 2

export type PreviewKind = 'page' | 'picture' | 'pdf' | 'text' | 'other'

const PICTURES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  bmp: 'image/bmp',
}

const BESIDE_TYPES: Record<string, string> = {
  ...PICTURES,
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
}

/** The name endings of the files a page may load from beside itself. */
export const BESIDE_ENDINGS = Object.keys(BESIDE_TYPES)

const TEXT_FILE =
  /\.(txt|md|markdown|json|jsonl|csv|log|diff|patch|xml|yaml|yml|toml|ini|conf|env|js|mjs|jsx|ts|tsx|css|scss|sh|py|go|rs|swift|sql|contract)$/i
const TEXT_NAME = /^(readme|license|makefile|dockerfile)$/i

const extensionOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? ''

/** The type of a file a page may load from beside itself, or null for one it may not. */
export const besideType = (name: string): string | null => BESIDE_TYPES[extensionOf(name)] ?? null

export const isPicture = (name: string) => extensionOf(name) in PICTURES

function decodedAs(encoding: string, bytes: Buffer, keepsMark = false): string | null {
  try {
    return new TextDecoder(encoding as 'utf-8', { fatal: true, ignoreBOM: keepsMark }).decode(bytes)
  } catch {
    return null
  }
}

/** A file's whole text, with any byte-order mark, or null when it is not UTF-8. */
export const utf8Text = (bytes: Buffer): string | null => decodedAs('utf-8', bytes, true)

/** A page's text, in the encoding a browser would read it in: its byte-order mark's, UTF-8, or the one it declares. */
export function pageText(bytes: Buffer): string {
  const mark = bytes.subarray(0, 2).toString('hex')
  const marked = mark === 'fffe' ? 'utf-16le' : mark === 'feff' ? 'utf-16be' : 'utf-8'
  const declared = /<meta[^>]*\bcharset\s*=\s*["']?\s*([\w-]+)/i.exec(bytes.subarray(0, 1024).toString('latin1'))?.[1]
  return decodedAs(marked, bytes) ?? decodedAs(declared ?? 'windows-1252', bytes) ?? bytes.toString('latin1')
}

/** The type of a file the iPhone's own viewer shows, or null for one that needs the sealed frame, as an SVG does. */
export function viewerType(kind: PreviewKind, name: string): string | null {
  if (kind === 'pdf') return 'application/pdf'
  return kind === 'picture' && extensionOf(name) !== 'svg' ? besideType(name) : null
}

/** Whether the iPhone's own viewer opens a file of this name. */
export const opensInViewer = (name: string): boolean =>
  viewerType(extensionOf(name) === 'pdf' ? 'pdf' : isPicture(name) ? 'picture' : 'other', name) !== null

export function kindOf(name: string, bytes: Buffer): PreviewKind {
  if (/^html?$/.test(extensionOf(name))) return 'page'
  if (isPicture(name)) return 'picture'
  if (extensionOf(name) === 'pdf') return bytes.subarray(0, 5).toString('latin1') === '%PDF-' ? 'pdf' : 'other'
  const hasTextName = TEXT_FILE.test(name) || TEXT_NAME.test(name)
  return hasTextName && !bytes.includes(0) && utf8Text(bytes) !== null ? 'text' : 'other'
}

/** Whether a device may show a file of this name, which it learns for sure from the file's bytes. */
export const mayPreview = (name: string): boolean =>
  /^(html?|pdf)$/.test(extensionOf(name)) || isPicture(name) || TEXT_FILE.test(name) || TEXT_NAME.test(name)

/**
 * Reads one file on the agent's machine. The first argument is the opened file. With a second, it reads that path under
 * the opened file's folder instead, and follows no link on the way. With a last one, that folder must still be the same
 * folder, which its `folder` answer names. `ownFolder` says whether the folder is the page's
 * own: not a home, a Desktop, Documents or Downloads folder, a synced folder, a temporary folder's top or a repo's top.
 * It compares folders by their number on disk, since a Mac's disk takes a path in any letter case. A file it cannot give
 * for a reason it knows prints a `refused` of `FILE_REFUSALS`.
 */
const READ_FILE = `import os,sys,stat,json,base64,tempfile,errno
def refuse(why): print(json.dumps({'refused':why}));sys.exit()
path,beside,project,limit,known=sys.argv[1],sys.argv[2],sys.argv[3],int(sys.argv[4]),sys.argv[5]
if path.startswith('~/'): path=os.path.expanduser(path)
if not os.path.isabs(path):
 if not project or not os.path.isabs(project): refuse('no-folder')
 path=os.path.join(project,path)
folder=os.path.realpath(os.path.dirname(path))
def number(p):
 try: s=os.stat(p)
 except OSError: return None
 return (s.st_dev,s.st_ino)
def own(d):
 home=os.path.realpath(os.path.expanduser('~'))
 inHome=lambda *names:{number(os.path.join(home,n)) for n in names}
 plain={number(p) for p in ('/',home,os.path.dirname(home),'/tmp','/var/tmp',tempfile.gettempdir())}
 plain|=inHome('Desktop','Documents','Downloads')
 synced=inHome('Library/CloudStorage','Library/Mobile Documents')
 if number(d) in plain or os.path.exists(os.path.join(d,'.git')): return False
 while d!=os.path.dirname(d):
  up=os.path.dirname(d)
  named=os.path.basename(d).lower().startswith(('dropbox','onedrive','google drive','box','icloud'))
  if number(d) in synced or (named and number(up)==number(home)): return False
  d=up
 return True
flags=os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK
try:
 at=os.open(folder,os.O_RDONLY|os.O_DIRECTORY)
 opened='%d:%d'%(os.fstat(at).st_dev,os.fstat(at).st_ino)
 if known and opened!=known: raise ValueError('The folder changed since the file was opened.')
 *folders,name=(beside or os.path.basename(path)).split('/')
 for part in folders:
  inner=os.open(part,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW,dir_fd=at)
  os.close(at);at=inner
 fd=os.open(name,flags,dir_fd=at)
except (FileNotFoundError,NotADirectoryError): refuse('gone')
except OSError as error:
 if error.errno==errno.ELOOP and not beside and not os.path.exists(path): refuse('gone')
 raise
before=os.fstat(fd)
if not stat.S_ISREG(before.st_mode): refuse('not-a-file')
if before.st_size>limit:
 print(json.dumps({'size':before.st_size}));sys.exit()
data=bytearray()
while len(data)<=limit:
 part=os.read(fd,min(1048576,limit+1-len(data)))
 if not part:break
 data+=part
after=os.fstat(fd)
fields=lambda s:(s.st_dev,s.st_ino,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
if fields(before)!=fields(after) or len(data)!=before.st_size: refuse('changed')
print(json.dumps({'ownFolder':own(folder),'folder':opened,'data':base64.b64encode(data).decode('ascii')}))`

type ReadFile = { bytes: Buffer; isOwnFolder: boolean; folder: string }

/** A file larger than a preview shows. Its message is for the person. */
export class TooLargeError extends Error {}

type Refusal = keyof typeof FILE_REFUSALS

/** A file the agent's computer did not give, and why, when it said so. */
export class UnreadFileError extends Error {
  constructor(readonly why: Refusal) {
    super('Couldn’t read this file on the agent’s computer.')
  }
}

const isRefusal = (value: unknown): value is Refusal => typeof value === 'string' && Object.hasOwn(FILE_REFUSALS, value)

let reading = 0
const waiting: (() => void)[] = []

/** Runs `read` when fewer than `READS_AT_ONCE` run, unless `isWanted` says by then that nobody waits for it. */
async function inTurn<T>(isWanted: () => Promise<boolean>, read: () => Promise<T>): Promise<T> {
  if (reading >= READS_AT_ONCE) await new Promise<void>(resolve => waiting.push(resolve))
  else reading += 1
  try {
    if (!(await isWanted())) throw new Error('This file is no longer wanted.')
    return await read()
  } finally {
    const next = waiting.shift()
    if (next) next()
    else reading -= 1
  }
}

const inMegabytes = (bytes: number) => Math.ceil((bytes / MB) * 10) / 10

/**
 * The file at `path`, or the one at `beside.path` under its folder, while that is still the folder `beside.folder` names.
 * `path` may start at the session's project folder. `isWanted` is asked when the read's turn comes. A file over
 * `maxBytes` is not read.
 */
export async function readAgentFile(
  binding: HostBinding,
  path: string,
  projectFolder: string | null,
  {
    beside = { path: '', folder: '' },
    isWanted = async () => true,
    maxBytes = Infinity,
  }: { beside?: { path: string; folder: string }; isWanted?: () => Promise<boolean>; maxBytes?: number } = {},
): Promise<ReadFile> {
  const endpoint = binding.source === 'codex' ? null : binding
  const limit = Math.min(maxBytes, endpoint?.machineId ? FILE_LIMIT.remote : FILE_LIMIT.local)
  const reply = await inTurn(isWanted, () =>
    agentExec(
      endpoint,
      ['python3', '-c', READ_FILE, path, beside.path, projectFolder ?? '', String(limit), beside.folder],
      undefined,
      Math.ceil((limit * 4) / 3) + 16384,
    ),
  ).catch(() => {
    throw new UnreadFileError('unread')
  })
  const value = (reply && typeof reply === 'object' ? reply : {}) as Record<string, unknown>
  if (typeof value.size === 'number')
    throw new TooLargeError(
      `This file is ${inMegabytes(value.size)} MB. Inbox shows files up to ${inMegabytes(limit)} MB${endpoint?.machineId ? ' from another machine' : ''}.`,
    )
  if (isRefusal(value.refused)) throw new UnreadFileError(value.refused)
  const { data, ownFolder, folder } = value
  if (typeof data !== 'string' || typeof ownFolder !== 'boolean' || typeof folder !== 'string')
    throw new Error('The file could not be read.')
  return { bytes: Buffer.from(data, 'base64'), isOwnFolder: ownFolder, folder }
}
