import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);

// src/server-main.ts
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// ../node-host/handler-loader.ts
import { stat } from "node:fs/promises";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
var message = (err) => err instanceof Error ? err.message : String(err);
function load(url) {
  return import(url);
}
function handlerLoader({
  bundle: bundle2,
  missing,
  create,
  isIdle = () => true,
  stop
}) {
  let running = null;
  let failed = null;
  let loadError = null;
  let isBundleGone = false;
  let loading = null;
  const active = () => running?.handler ?? null;
  async function newest() {
    const path = await bundle2();
    isBundleGone = path === null;
    if (path === null) {
      if (running) return running.handler;
      throw new Error(missing);
    }
    const { mtimeMs } = await stat(path).catch(() => ({ mtimeMs: -1 }));
    const key = `${pathToFileURL(path).href}?v=${mtimeMs}`;
    if (running?.key === key) {
      loadError = null;
      return running.handler;
    }
    if (failed?.key !== key) {
      try {
        const module = await load(key);
        if (running && !isIdle(running.handler)) return running.handler;
        const handler = create(module, running?.handler ?? null);
        if (running) stop?.(running.handler);
        running = { key, handler };
        loadError = null;
        return handler;
      } catch (error) {
        failed = { key, error };
        loadError = `${path}: ${message(error)}`;
        process.stderr.write(`inbox: could not load ${loadError}
`);
      }
    }
    if (running) return running.handler;
    throw failed?.error;
  }
  return {
    /** The handler for the next message, from the newest build that may run. Calls resolve in the order they came. */
    current() {
      return loading ??= newest().finally(() => {
        loading = null;
      });
    },
    /** The handler that runs once the calls to `current` so far ended. It loads none. */
    running: () => loading ? loading.then(active, active) : Promise.resolve(active()),
    loadError: () => loadError,
    isBundleGone: () => isBundleGone
  };
}
function serveLines(current) {
  const reply = (r) => void process.stdout.write(`${JSON.stringify(r)}
`);
  const input2 = createInterface({ input: process.stdin, crlfDelay: Infinity });
  input2.on("line", (line) => {
    let request;
    try {
      request = JSON.parse(line);
    } catch {
      return;
    }
    if (typeof request !== "object" || request === null) return;
    const refuse = (why) => {
      if (request.id !== void 0) reply({ jsonrpc: "2.0", id: request.id, error: { code: -32603, message: why } });
    };
    void current().then(
      (handle) => handle(request).then(
        (r) => void (r && reply(r)),
        (err) => refuse(message(err))
      ),
      (err) => refuse(`The inbox server could not load: ${message(err)}`)
    );
  });
  return input2;
}

// src/server-main.ts
var startedAt = Date.now();
var bundle = join(dirname(fileURLToPath(import.meta.url)), "server-handler.mjs");
var loader = handlerLoader({
  bundle: async () => existsSync(bundle) ? bundle : null,
  missing: `no ${bundle}`,
  create: (module, replaced) => module.createHandler({
    startedAt,
    loaderBuild: "0136f4fe1b2b",
    handover: replaced?.handover() ?? null,
    loadError: loader.loadError,
    isBundleGone: loader.isBundleGone
  }),
  isIdle: (handler) => handler.isIdle(),
  stop: (handler) => handler.stop()
});
var input = serveLines(loader.current);
void loader.current().catch(() => void 0);
var endAndExit = () => void loader.running().then((handler) => handler?.end()).finally(() => process.exit(0));
input.on("close", endAndExit);
process.on("SIGHUP", endAndExit);
process.on("SIGTERM", endAndExit);
