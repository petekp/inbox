import { joinPath } from '../domain/local-paths'

/**
 * The second line of the bundle `herdr/build.ts` writes: when it was built, as an ISO time, and how many characters
 * follow the line, so a host can tell a whole copy from one cut off mid-write.
 */
export const builtAtLine = (builtAt: string, length: number): string =>
  `// Built at ${builtAt}. ${length} characters follow.`

const BUILD_BANNER = '// Built by herdr/build.ts '
const BUILT_AT = /^\/\/ Built at (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)\. (\d+) characters follow\.$/

/** Whether `mainJs` is a build of the inbox's Herdr mod. */
const isInboxMod = (mainJs: string): boolean => mainJs.startsWith(BUILD_BANNER)

/**
 * When the inbox's Herdr mod in `mainJs` was built, or null when its second line names no time or the text after it
 * is not as long as that line says. Each `\r\n` counts as one character, as in the built file, since a Git checkout on
 * Windows can write them.
 */
export function modBuiltAt(written: string): string | null {
  const mainJs = written.replace(/\r\n/g, '\n')
  const firstEnd = mainJs.indexOf('\n')
  const secondEnd = firstEnd === -1 ? -1 : mainJs.indexOf('\n', firstEnd + 1)
  if (secondEnd === -1) return null
  const stamp = BUILT_AT.exec(mainJs.slice(firstEnd + 1, secondEnd))

  return stamp && mainJs.length - secondEnd - 1 === Number(stamp[2]) ? stamp[1]! : null
}

/**
 * The file calls a host installs the mod with. `kind` says what a path is itself, without following a link, and null
 * when nothing is there. `write` creates the folders it needs. `move` fails when `from` is gone, and a folder moved
 * onto an existing one may land inside it.
 */
export type ModFiles = {
  kind: (path: string) => Promise<'file' | 'folder' | 'link' | 'other' | null>
  read: (path: string) => Promise<string>
  write: (path: string, text: string) => Promise<void>
  makeFolder: (path: string) => Promise<void>
  move: (from: string, to: string) => Promise<void>
  removeFolder: (path: string) => Promise<void>
}

/** The mod a host carries: the files of `herdr/mods/inbox` and when they were built. */
type BundledMod = { mainJs: string; modJson: string; builtAt: string }

/** The mod a host carries in `folder`, or null when it cannot be read, names no build time or is cut off. */
async function bundledMod(read: ModFiles['read'], folder: string): Promise<BundledMod | null> {
  const [mainJs, modJson] = await Promise.all([
    read(joinPath(folder, 'main.js')),
    read(joinPath(folder, 'mod.json')),
  ]).catch(() => [])
  const builtAt = mainJs === undefined ? null : modBuiltAt(mainJs)

  return mainJs !== undefined && modJson !== undefined && builtAt ? { mainJs, modJson, builtAt } : null
}

/**
 * The mod in the Herdr app's mods folder. `own` is a link, a folder whose `main.js` or `mod.json` is not a plain file,
 * or a folder or file that is not a build of the inbox's mod: the person's own, which no host writes over. An `inbox`
 * build that names no time, or is cut off, has a null `builtAt`.
 */
type InstalledMod = { is: 'missing' } | { is: 'own' } | { is: 'inbox'; builtAt: string | null }

const modFolder = (appHome: string) => joinPath(appHome, 'mods', 'inbox')

async function installedMod(files: ModFiles, appHome: string): Promise<InstalledMod> {
  const kind = await files.kind(modFolder(appHome))
  if (kind === null) return { is: 'missing' }
  if (kind !== 'folder') return { is: 'own' }
  const fileKinds = await Promise.all(
    ['main.js', 'mod.json'].map(name => files.kind(joinPath(modFolder(appHome), name))),
  )
  if (fileKinds.some(k => k !== 'file')) return { is: 'own' }
  const mainJs = await files.read(joinPath(modFolder(appHome), 'main.js')).catch(() => null)
  if (mainJs === null || !isInboxMod(mainJs)) return { is: 'own' }

  return { is: 'inbox', builtAt: modBuiltAt(mainJs) }
}

/**
 * The person's answer to whether hosts may install the mod, which every host reads. `installed` replaces a yes once
 * a host has installed it, so a mod the person removes afterwards stays removed. `newer` is an answer saved in a
 * format this build does not know, which it neither acts on nor writes over.
 */
type ModAnswer = 'yes' | 'no' | 'installed' | 'newer'

const ANSWER_FORMAT = 1
const answerPath = (appHome: string) => joinPath(appHome, 'inbox', 'herdr-mod.json')

/** The saved answer and when it was saved, or null when none can be read. */
async function savedRecord(files: ModFiles, appHome: string): Promise<{ answer: ModAnswer; at: number | null } | null> {
  try {
    const saved = JSON.parse(await files.read(answerPath(appHome))) as {
      format?: unknown
      answer?: unknown
      at?: unknown
    } | null
    const at = typeof saved?.at === 'number' ? saved.at : null
    const isNewerFormat = Number.isInteger(saved?.format) && (saved!.format as number) > ANSWER_FORMAT
    if (isNewerFormat) return { answer: 'newer', at }
    const answer = saved?.format === ANSWER_FORMAT ? saved.answer : null

    return answer === 'yes' || answer === 'no' || answer === 'installed' ? { answer, at } : null
  } catch {
    return null
  }
}

/** The saved answer, or null when none can be read. */
export const savedAnswer = async (files: ModFiles, appHome: string) =>
  (await savedRecord(files, appHome))?.answer ?? null

/**
 * What the app's mods folder holds at `mods/inbox`: nothing, a build of the inbox's mod, or the person's own. With
 * when the person's answer was saved, so a host can tell an answer given since it asked.
 */
export async function herdrModNow(
  files: ModFiles,
  appHome: string,
): Promise<{ installed: InstalledMod['is']; answer: ModAnswer | null; answeredAt: number | null }> {
  const [installed, record] = await Promise.all([installedMod(files, appHome), savedRecord(files, appHome)])

  return { installed: installed.is, answer: record?.answer ?? null, answeredAt: record?.at ?? null }
}

/** A name beside `name` for a write that moves into place, with the time the host wrote it. */
const temporaryName = (name: string, at: number) =>
  `${name}.${Math.round(at)}-${Math.random().toString(36).slice(2)}.tmp`

/** A temporary file or folder an install, update or answer writes under `<app home>/inbox/`, with its write time. */
const MOD_TEMPORARY = /^herdr-mod(?:\.json)?\.(\d{1,15})-[a-z0-9]{1,20}\.tmp$/

/** When a host wrote `name`, a temporary file or folder of the mod's under `<app home>/inbox/`, or null if it is not one. */
export function modTemporaryWrittenAt(name: string): number | null {
  const match = MOD_TEMPORARY.exec(name)

  return match ? Number(match[1]) : null
}

async function saveAnswer(files: ModFiles, appHome: string, answer: ModAnswer, at: number) {
  const path = answerPath(appHome)
  const temporary = temporaryName(path, at)
  await files.write(temporary, `${JSON.stringify({ format: ANSWER_FORMAT, answer, at })}\n`)
  await files.move(temporary, path)
}

type ModStep = 'ask' | 'install' | 'update' | null

/**
 * What a host does about the mod: ask the person, install it, replace an older build, or nothing. An installed build
 * stamped later than `now` counts as older, since its clock was wrong and it would otherwise block every update.
 */
function modStep(installed: InstalledMod, answer: ModAnswer | null, bundled: BundledMod, now: number): ModStep {
  if (installed.is === 'missing') return answer === 'yes' ? 'install' : answer === null ? 'ask' : null
  if (installed.is === 'own') return null
  const installedAt = installed.builtAt ?? ''
  const isFromTheFuture = installedAt > new Date(now).toISOString()
  const isOlder = bundled.builtAt > installedAt || (isFromTheFuture && bundled.builtAt !== installedAt)

  return isOlder ? 'update' : null
}

/**
 * Writes the bundled mod to a folder beside the app's mods folder, then moves it into place. An install moves the
 * whole folder. An update moves each changed file over the installed one, `main.js` last, so the installed mod is
 * whole after every step and Herdr reloads it in place. Either does nothing when another host got there first,
 * including when that makes the install's move fail.
 */
async function writeMod(
  files: ModFiles,
  appHome: string,
  bundled: BundledMod,
  step: 'install' | 'update',
  now: number,
) {
  const name = temporaryName('herdr-mod', now)
  const temporary = joinPath(appHome, 'inbox', name)
  const target = modFolder(appHome)
  try {
    await files.write(joinPath(temporary, 'mod.json'), bundled.modJson)
    await files.write(joinPath(temporary, 'main.js'), bundled.mainJs)
    if (step === 'install') {
      await files.makeFolder(joinPath(appHome, 'mods'))
      if ((await files.kind(target)) !== null) return
      const isOtherFirst = await files.move(temporary, target).then(
        () => false,
        async (err: unknown) => {
          if ((await installedMod(files, appHome)).is === 'missing') throw err
          return true
        },
      )
      if (!isOtherFirst) await files.removeFolder(joinPath(target, name))

      return
    }
    if (modStep(await installedMod(files, appHome), null, bundled, now) !== 'update') return
    const installedJson = await files.read(joinPath(target, 'mod.json')).catch(() => null)
    if (installedJson !== bundled.modJson)
      await files.move(joinPath(temporary, 'mod.json'), joinPath(target, 'mod.json'))
    await files.move(joinPath(temporary, 'main.js'), joinPath(target, 'main.js'))
  } finally {
    await files.removeFolder(temporary).catch(() => undefined)
  }
}

/** What a host did about the mod. `ask` means the person has not said whether hosts may install it. */
export type HerdrModResult = { is: 'ask' | 'current' | 'installed' | 'updated' } | { is: 'failed'; text: string }

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/**
 * Keeps the inbox's mod in the app's mods folder current with the one in `bundledFolder`: it installs the mod after
 * the person's yes, and replaces an installed build of the inbox's mod that is older. It never writes through a link
 * or over a mod that is not the inbox's build, and it asks before the first install.
 */
export async function keepHerdrModCurrent(
  files: ModFiles,
  appHome: string,
  bundledFolder: string,
  now: number,
): Promise<HerdrModResult> {
  const bundled = await bundledMod(files.read, bundledFolder)
  if (!bundled) return { is: 'failed', text: `Could not read the inbox mod for Herdr in ${bundledFolder}.` }
  const step = await Promise.all([installedMod(files, appHome), savedAnswer(files, appHome)])
    .then(([installed, answer]) => modStep(installed, answer, bundled, now))
    .catch((err: unknown) => new Error(message(err)))
  if (step instanceof Error)
    return { is: 'failed', text: `Could not read the Herdr app's mods folder. ${step.message}` }
  if (step === null) return { is: 'current' }
  if (step === 'ask') return { is: 'ask' }
  try {
    await writeMod(files, appHome, bundled, step, now)
    if (step === 'install') await saveAnswer(files, appHome, 'installed', now)

    return { is: step === 'install' ? 'installed' : 'updated' }
  } catch (err) {
    return { is: 'failed', text: `Could not ${step} the inbox mod in Herdr. ${message(err)}` }
  }
}

export const NEWER_ANSWER_TEXT =
  'A newer build of the inbox saved the answer about its Herdr mod. Update the inbox here to answer again.'

/**
 * Saves the person's answer to whether hosts may install the mod, and installs it after a yes. A no stays until the
 * person answers again.
 */
export async function answerHerdrMod(
  files: ModFiles,
  appHome: string,
  bundledFolder: string,
  isYes: boolean,
  now: number,
): Promise<HerdrModResult> {
  if ((await savedAnswer(files, appHome)) === 'newer') return { is: 'failed', text: NEWER_ANSWER_TEXT }
  try {
    await saveAnswer(files, appHome, isYes ? 'yes' : 'no', now)
  } catch (err) {
    return { is: 'failed', text: `Could not save the answer about the inbox mod in Herdr. ${message(err)}` }
  }

  return isYes ? keepHerdrModCurrent(files, appHome, bundledFolder, now) : { is: 'current' }
}
