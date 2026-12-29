import { pressRowId } from '../../core/view/pr-press'
import { isRemoteRowDigest } from '../../core/remote/remote-commands'
import { keepDownload } from './artifacts'
import { openPreview, type Opener, type PreviewSource } from './previews'
import { copyProblem, COPIED_FILE_LIMIT, FILE_REFUSALS } from '../../core/domain/file-text'
import { readAgentFile, TooLargeError, UnreadFileError, utf8Text, viewerType } from './preview-files'
import { isFilePath } from './row-view'
import { currentView } from './view'
import { selectedBinding } from './catalog'
import { bridgeLocalProvider } from './local-sessions'
import { isScopeId } from '../view-limits'
import { resolveScopedAction } from './scoped-actions'
import type { Effect } from '../../core/view/press-reducer'
import type { Result } from '../app.contract'

type Work = Omit<Result<'prepareLocal'>, 'sequence'>
type PressIdentity = { session: string; key: string; row: string; version: string }
type Request = PressIdentity & { operation: string }

function identityOf(value: unknown, otherFields: readonly string[] = []): PressIdentity {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid local action.')
  const v = value as Record<string, unknown>
  const knownFields = Object.keys(v).every(key => ['session', 'key', 'row', 'version', ...otherFields].includes(key))
  const validIdentity =
    typeof v.session === 'string' &&
    (/^[a-f0-9]{64}$/.test(v.session) || isScopeId(v.session)) &&
    typeof v.key === 'string' &&
    /^[a-f0-9]{64}$/.test(v.key) &&
    typeof v.row === 'string' &&
    v.row.length <= 1400 &&
    typeof v.version === 'string' &&
    isRemoteRowDigest(v.version)
  if (!knownFields || !validIdentity) throw new Error('Invalid local action identity.')
  return v as PressIdentity
}

function requestOf(value: unknown): Request {
  const identity = identityOf(value, ['operation'])
  const { operation } = value as { operation?: unknown }
  if (typeof operation !== 'string' || !/^[a-f0-9]{32}$/.test(operation))
    throw new Error('Invalid local action identity.')
  return { ...identity, operation }
}

/** An effect that shows no preview has no words for a preview's header. */
const NO_HEADER = { title: '', from: '' }
const CHANGED = 'This item changed. Refresh before opening or copying it.'

type LocalAction = {
  effects: readonly Exclude<Effect, { kind: 'send' }>[]
  /** Where the action's files are, or null when it opens none. */
  files: Omit<PreviewSource, 'path'> | null
}

/** A button on a session's own page, as that page is now. */
async function sessionAction(id: string, key: string, row: string, version: string | undefined): Promise<LocalAction> {
  const binding = await selectedBinding(id)
  const current = await currentView(0, binding, true)
  const allowed = current?.allowed.get(key)
  const isDrawnRow =
    allowed && pressRowId(allowed.press) === row && version !== undefined && current?.versions.get(row) === version
  if (!current || !isDrawnRow || allowed.disabled || !allowed.localEffects) throw new Error(CHANGED)
  const { press } = allowed
  const question = press.action === 'previews' ? current.session.ledger.items.find(item => item.id === press.id) : null
  return {
    effects: allowed.localEffects,
    files: {
      binding,
      projectFolder: current.projectFolder,
      session: current.snapshot.name || 'an agent session',
      optionPreviews: question ? Object.values(question.optionPreviews ?? {}) : null,
    },
  }
}

async function requestedAction(request: PressIdentity): Promise<LocalAction> {
  const isScopedView =
    isScopeId(request.session) || (await bridgeLocalProvider.findByCatalogId(request.session)) !== undefined
  if (!isScopedView) return sessionAction(request.session, request.key, request.row, request.version)
  const target = resolveScopedAction(request.key, request.session)
  if (!target || target.drawnRow !== request.row || target.version !== request.version) throw new Error(CHANGED)
  if (target.sessionButton !== undefined)
    return sessionAction(target.catalogId, target.sessionButton, target.rowId, target.expectedDigest)
  if (!target.localEffects) throw new Error(CHANGED)
  return { effects: target.localEffects, files: null }
}

function sourceOf(files: LocalAction['files'], path: string): PreviewSource {
  if (!files) throw new Error('This file must be opened on the agent’s computer.')
  if (!path || path.includes('\0') || !isFilePath(path)) throw new Error('This file target is unsupported.')
  return { ...files, path }
}

/** The file a row's button opens and the row's name for it, for the browser tab the press opened. */
export async function filePressOf(value: unknown): Promise<{ source: PreviewSource; name: string }> {
  const { effects, files } = await requestedAction(identityOf(value))
  const [file, ...others] = effects.flatMap(effect =>
    effect.kind === 'open' && isFilePath(effect.target) ? [effect] : [],
  )
  if (!file || others.length > 0) throw new Error('This button opens no file.')
  return { source: sourceOf(files, file.target), name: file.name }
}

async function fileEffect(
  source: PreviewSource,
  name: string,
  opener: Opener,
  hasPictureViewer: boolean,
): Promise<Work['effects'][number]> {
  const preview = await openPreview(source, opener)
  const { token, name: fileName, title, kind, hasUnreadNames } = preview
  const from = hasUnreadNames ? `${preview.from}. It names too many files to show them all.` : preview.from
  const shown = { name, title, from, isCommand: false }
  if (kind === 'other') return { ...shown, kind: 'open', value: keepDownload(preview) }
  const isForViewer = kind === 'pdf' || (hasPictureViewer && viewerType(kind, fileName) !== null)
  return isForViewer
    ? { ...shown, kind, title: fileName, value: `/preview/${token}/file` }
    : { ...shown, kind: 'preview', value: `/api/previews/${token}/frame` }
}

/** Why a file's text was not copied. Its message is the row's whole result, in the words every look uses. */
export class CopyRefusedError extends Error {}

/** The text of the file a Copy step names, as it is now on the agent's computer. */
async function copiedFile({ binding, path, projectFolder }: PreviewSource, name: string): Promise<string> {
  const failure = (why: string) => new CopyRefusedError(`Could not copy ${name}: ${why}`)
  const { bytes } = await readAgentFile(binding, path, projectFolder, { maxBytes: COPIED_FILE_LIMIT }).catch(error => {
    if (error instanceof TooLargeError) throw failure(FILE_REFUSALS['too-large'])
    throw failure(FILE_REFUSALS[error instanceof UnreadFileError ? error.why : 'unread'])
  })
  const text = utf8Text(bytes)
  if (text === null) throw failure('it is not a text file')
  const problem = copyProblem(text)
  if (problem !== null) throw failure(problem)

  return text
}

/** The address of the tab a browser opens for a press, whose file `filePressOf` finds. */
const tabAddress = ({ session, key, row, version }: PressIdentity) =>
  `/preview/open?${new URLSearchParams({ session, key, row, version })}`

/**
 * The iPhone app gets each file at once. A browser gets the address of a tab that opens it. An app from before the
 * picture viewer does not say `hasPictureViewer`, and gets a picture in its pane.
 */
export async function prepareLocal(value: unknown, opener: Opener, hasPictureViewer = false): Promise<Work> {
  const request = requestOf(value)
  const action = await requestedAction(request)
  const effects: Work['effects'] = []
  for (const effect of action.effects) {
    if (effect.kind === 'copy') {
      if (Buffer.byteLength(effect.text) > COPIED_FILE_LIMIT) throw new Error('This text is too large to copy here.')
      effects.push({ ...NO_HEADER, kind: 'copy', value: effect.text, name: effect.name, isCommand: effect.isCommand })
    } else if (effect.kind === 'copy-file') {
      const text = await copiedFile(sourceOf(action.files, effect.path), effect.name)
      effects.push({ ...NO_HEADER, kind: 'copy', value: text, name: effect.name, isCommand: false })
    } else if (effect.kind === 'open') {
      if (!/^https:/i.test(effect.target)) {
        const source = sourceOf(action.files, effect.target)
        effects.push(
          opener.isInApp
            ? await fileEffect(source, effect.name, opener, hasPictureViewer)
            : { ...NO_HEADER, kind: 'tab', value: tabAddress(request), name: effect.name, isCommand: false },
        )
        continue
      }
      const url = new URL(effect.target)
      if (url.protocol !== 'https:' || url.username || url.password)
        throw new Error('This link must be opened on the agent’s computer.')
      effects.push({ ...NO_HEADER, kind: 'open', value: url.href, name: effect.name, isCommand: false })
    } else throw new Error('This action must run on the agent’s computer.')
  }
  if (effects.length === 0) throw new Error('This action has no local effect.')
  return {
    ok: true,
    error: '',
    id: request.operation,
    session: request.session,
    row: request.row,
    version: request.version,
    effects,
  }
}
