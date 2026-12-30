import { modCommandStore } from './mod-command-log'
import { runOf } from './mod-commands'
import { configFolder, type EngineCalls } from './mod-engine-calls'
import type { HerdrCalls } from './mod-herdr'
import type { HistoryEngine } from './mod-history'
import { hostOf } from './mod-host'
import { lookForNewNamedAsks } from './mod-named-asks'
import { syncLook } from './mod-pane-open'
import type { Mod } from './mod-ports'
import { fetchPrs } from './mod-prs'
import { publishStatus } from './mod-publish'
import { tellAway } from './mod-updates'
import type { SaveEngine } from './mod-saves'
import { commit } from './mod-session-write'
import { hasStoreVersions, type StoreVersions } from './mod-store'
import { sendUi } from './mod-ui-loop'
import { runningSessions } from './running-sessions'

/** The engine calls `modFrom` builds the mod's clock, store, history, command and Herdr calls from, which `register.tsx` binds from `$`. */
export type Engine = Omit<EngineCalls, 'list'> &
  Mod['clock'] &
  Pick<HistoryEngine, 'stateEnv'> &
  Pick<HerdrCalls, 'read' | 'stat' | 'spawn' | 'log' | 'pluginRoot'> & {
    list: (folder: string) => Promise<{ name: string; kind: string; mtimeMs: number; size: number }[]>
    sessionId: () => Promise<string>
    version: () => Promise<{ base?: string; version?: string }>
    herdrEnv: HerdrCalls['env']
    store: Omit<SaveEngine['store'], 'versions'> & {
      getVersioned: StoreVersions['get']
      setVersioned: StoreVersions['set']
    }
  }

/** The parts of `Mod` that `register.tsx` binds from `$` as they are. */
type BoundParts = Pick<Mod, 'atoms' | 'pane' | 'conversation' | 'model' | 'setup' | 'writeSession'>

async function engineRelease(engine: Engine): Promise<string> {
  return Promise.resolve()
    .then(() => engine.version())
    .then(v => (typeof v?.base === 'string' && v.base) || (typeof v?.version === 'string' ? v.version : ''))
    .catch(() => '')
}

/** `$.store`'s versioned read and write, or null where the engine predates them. */
async function storeVersions(engine: Engine): Promise<StoreVersions | null> {
  if (!hasStoreVersions(await engineRelease(engine))) return null

  return { get: engine.store.getVersioned, set: engine.store.setVersioned }
}

/** The store, clock, debug log and running-conversation calls that `hooks/mod/mod-saves.ts` makes. */
function saveEngine(engine: Engine): SaveEngine {
  const { get, set, delete: remove, keys } = engine.store

  return {
    store: { get, set, delete: remove, keys, versions: () => storeVersions(engine) },
    sleep: engine.sleep,
    now: engine.now,
    after: engine.after,
    log: engine.log,
    runningSessions: () =>
      runningSessions({
        configFolder: () => configFolder(engine),
        sessionId: engine.sessionId,
        list: engine.list,
        read: engine.read,
        run: engine.run,
      }).catch(() => null),
    commands: (id, onChange) =>
      modCommandStore(
        {
          stateEnv: engine.stateEnv,
          exists: engine.exists,
          read: engine.read,
          write: engine.write,
          run: argv => runOf(engine)(argv, { cwd: '/', timeoutMs: 5000 }),
          now: engine.now,
          log: engine.log,
        },
        id,
        onChange,
      ),
  }
}

function herdrCalls(engine: Engine): HerdrCalls {
  return {
    run: runOf(engine),
    env: engine.herdrEnv,
    write: engine.write,
    read: engine.read,
    list: engine.list,
    stat: engine.stat,
    spawn: engine.spawn,
    now: engine.now,
    after: engine.after,
    every: engine.every,
    log: text => void engine.log(text),
    pluginRoot: engine.pluginRoot,
  }
}

/** What the mod's modules reach, from the engine calls and the parts bound to one hook's `$`. */
export function modFrom(engine: Engine, parts: BoundParts): Mod {
  const saves = saveEngine(engine)
  const m: Mod = {
    ...parts,
    clock: engine,
    saves,
    history: { ...saves, stateEnv: engine.stateEnv, fs: engine },
    commands: engine,
    herdr: herdrCalls(engine),
    pluginRoot: engine.pluginRoot,
    release: () => engineRelease(engine),
    commit: (owner, change) => commit(m, owner, change),
    sendUi: (events, surface) => sendUi(m, events, surface),
    publishStatus: (isEnding, isExit) => publishStatus(m, isEnding, isExit),
    tellAway: () => tellAway(m),
    lookForNamed: () => lookForNewNamedAsks(m).catch(() => undefined),
    syncLook: isOpen => syncLook(m, isOpen),
    hostOf: (owner, surface) => hostOf(m, owner, surface),
    fetchPrs: (findsBranchPr, isPress) => fetchPrs(m, findsBranchPr, isPress),
  }

  return m
}
