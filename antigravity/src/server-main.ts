// Antigravity starts this process once and keeps it running while the plugin on disk changes. So it only reads lines and
// passes each to the handler module, which it imports again whenever that module's file changes. A running process
// keeps this file's code until it ends.

import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { handlerLoader, serveLines } from '../../node-host/handler-loader'
import type { createHandler } from './server-handler'

declare const LOADER_BUILD: string

type Handler = ReturnType<typeof createHandler>

const startedAt = Date.now()
const bundle = join(dirname(fileURLToPath(import.meta.url)), 'server-handler.mjs')

const loader = handlerLoader<{ createHandler: typeof createHandler }, Handler>({
  bundle: async () => (existsSync(bundle) ? bundle : null),
  missing: `no ${bundle}`,
  create: (module, replaced): Handler =>
    module.createHandler({
      startedAt,
      loaderBuild: LOADER_BUILD,
      handover: replaced?.handover() ?? null,
      loadError: loader.loadError,
      isBundleGone: loader.isBundleGone,
    }),
  isIdle: handler => handler.isIdle(),
  stop: handler => handler.stop(),
})

const input = serveLines(loader.current)
// The handler follows presses and the terminal from the start, before agy sends its first message.
void loader.current().catch(() => undefined)
const endAndExit = () =>
  void loader
    .running()
    .then(handler => handler?.end())
    .finally(() => process.exit(0))
input.on('close', endAndExit)
// A closed terminal hangs up agy's whole process group, this server included, before agy closes its stdin.
process.on('SIGHUP', endAndExit)
process.on('SIGTERM', endAndExit)
