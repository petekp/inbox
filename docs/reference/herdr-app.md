# The Herdr app

Facts about the Herdr app that the inbox relies on, with how each was checked. The Herdr look's plan in [docs/plans/herdr-look.md](../plans/herdr-look.md) holds the facts its spike found.

## `terminal.list` through `hc connect`

Checked live on 2026-11-11 by sending the request `core/remote/hc-terminals.ts:terminalList` sends, `{"jsonrpc":"2.0","id":1,"method":"terminal.list","params":{}}` and a newline, to `hc connect` on its standard input.

- `hc connect` answered and exited 0 at the end of its input. It does not stay open.
- The answer is one line: `{"id": …, "jsonrpc": "2.0", "result": {"hidden_finished": …, "terminals": [...]}}`.
- Each entry in `terminals` has a `labels` object, empty when the terminal has no labels. A terminal's id, the value of `HC_TERMINAL_ID` in it, is the entry's `address`, such as `t3`.
- The terminal the request came from was in the list.
- Every entry had `state: "live"`. Finished terminals are left out of the list, and `hidden_finished` counts them.

The sweep relies on the last three facts. It removes nothing unless the list holds its own terminal's `address` and every entry has a `labels` object.

## `hc events --terminal`

Checked live on 2026-11-26 with hc 0.1.22, on a terminal `hc run --bg` made, by setting its `inbox.press` label twice with `hc label`.

- The first line is a snapshot, `{"channel":null,"seq":…,"terminals":[…]}`, so a reader wakes on it.
- Each label change is one line: `{"jsonrpc":"2.0","method":"event","params":{"data":{"labels":{…,"inbox.press":"press-1"}},"seq":…,"terminal":"t1mr","type":"labels"}}`. `hooks/mod/mod-herdr.ts:wakeLabelIn` reads this shape.
- `--doc <NAME>` follows a document by name. It does not follow labels, so the mod still follows the terminal and keeps its 10-second poll for an event it missed.

## Opening a mod pane beside a terminal

Checked live on 2026-12-19 with Herdr app 0.1.21 on a second Mac, in a scratch app home, with `herdr-app commands`, `ls`, `status` and `do`.

- `pane.split` takes `direction` (required), `pane`, `argv`, `mod` and `props`. It has no argument that keeps focus.
- A `pane.split` with `mod: inbox` on the pane of a tab not on screen answered `{"pane":"<id>"}` and left the shown tab and its focused pane as they were. A split in the tab on screen moved focus to the new pane.
- `herdr-app status` prints `zoom`, `font_size`, `ui_font_size`, `space`, `tab`, `focused_pane`, `layout`, `agent`, `floats`, `overlays` and `errors`. `focused_pane` and `tab` are null with no space open.
- `herdr-app ls` lists spaces, their tabs and each tab's terminals, with `terminal`, `pane`, `status`, `app`, `name` and `sub_agents`. It lists no mod pane.
- `pane.resize` with `px: 0` on a pane of the tab on screen exits 0 and changes no pixel of the window or its focus. On a pane in a tab not on screen it fails with "that pane isn't on screen". On a pane id the app does not have it fails with `no pane "<id>"`. So it tells whether a pane exists without focusing it.
- `pane.focus` on a pane id the app does not have fails with "no such pane". So does `pane.focus` with a `terminal` that has no pane, such as a sub-agent's in the background (checked live on 2026-12-26).
- `terminal.peek` with a `terminal` opens it over the tab, with keep and close controls, and adds no pane. Herdr's own agents list opens a sub-agent this way (checked live on 2026-12-26).
- A new inbox panel whose focus moved back to the terminal within 4 s still showed "Reading the inbox…" 20 s later, beside an idle agent. One that kept focus showed the session within 5 s. A build that wrote a file from the mod's read showed the read done about 4 s after the split. Its draw, a 0 px `pane.resize` it ran through `run`, and the file write all took effect only at the next window event. A `herdr-app do pane.resize` with `px: 0`, a focus change, or the agent writing to its terminal was such an event. That Mac's screen was locked, and whether the Herdr window was the frontmost app was not checked. Whether an unlocked screen has the same wait is an open question (#1743). On an unlocked screen with a person at it, a typed `/inbox:open` showed the inbox at once. A panel split without focus has not been tried there.
- A mod's `mod.json` can list `palette` entries, each an app command with fixed `args` (doc, added in Herdr 0.1.18). The args are fixed, so an entry cannot name the focused terminal. With no `pane`, `pane.split` splits the focused pane, and it fails while a layout's terminal block has focus (doc).

## The globals a mod gets

Herdr's mod runtime is gpui-shell 0.7.1, built into the Herdr app. It runs a mod on QuickJS, through the `rquickjs` crate. The app's binary names its engine files under `vendor/gpui-kit/crates/shell/src/engine/quickjs/`. The source of the app and of gpui-kit was not available, so this list comes from the runtime, not from source. Herdr's own repository, the terminal multiplexer, holds no gpui-kit or app code.

The list comes from the runtime itself. It was checked on 2026-11-18 with Herdr app 0.1.16, by running `herdr-app check` with a scratch `HERDR_APP_HOME` on a mod whose `main.js` throws `Object.getOwnPropertyNames(globalThis)` in its error. `herdr-app` is a link to the app's own binary, so `herdr-app check` and the window run the same gpui-shell 0.7.1. Whether the window's runtime installs the same globals as `herdr-app check` is unverified.

A mod's global object holds these 89 names. `HERDR_GLOBALS` in `herdr/tests/herdr-runtime.ts` holds the same list.

- The language's own: `AggregateError`, `Array`, `ArrayBuffer`, `AsyncDisposableStack`, `Atomics`, `BigInt`, `BigInt64Array`, `BigUint64Array`, `Boolean`, `DataView`, `Date`, `DisposableStack`, `Error`, `EvalError`, `FinalizationRegistry`, `Float16Array`, `Float32Array`, `Float64Array`, `Function`, `Infinity`, `Int8Array`, `Int16Array`, `Int32Array`, `InternalError`, `Iterator`, `JSON`, `Map`, `Math`, `NaN`, `Number`, `Object`, `Promise`, `Proxy`, `RangeError`, `ReferenceError`, `Reflect`, `RegExp`, `Set`, `SharedArrayBuffer`, `String`, `SuppressedError`, `Symbol`, `SyntaxError`, `TypeError`, `URIError`, `Uint8Array`, `Uint8ClampedArray`, `Uint16Array`, `Uint32Array`, `WeakMap`, `WeakRef`, `WeakSet`, `decodeURI`, `decodeURIComponent`, `encodeURI`, `encodeURIComponent`, `escape`, `globalThis`, `isFinite`, `isNaN`, `parseFloat`, `parseInt`, `undefined` and `unescape`. `InternalError` is QuickJS's own.
- What gpui-shell adds: `Blob`, `Buffer`, `Crypto`, `CryptoKey`, `DOMException`, `File`, `SubtleCrypto`, `URL`, `URLSearchParams`, `atob`, `btoa`, `console`, `crypto`, `fetch`, `localStorage`, `performance`, `process`, `queueMicrotask`, `sessionStorage` and `window`.
- Names that throw a `TypeError` when called: `setTimeout`, `setInterval`, `clearTimeout`, `clearInterval` and `require`. The error says what to use instead, such as "`setTimeout` is not available in the shell: use cx.timer.after(ms, callback)".

The global object also holds 232 names that start with `__`, which gpui-shell's own modules call. A mod has no use for them, and the load spec leaves them out.

A mod has none of the globals Node, Bun or a browser add beyond that list. That includes `Intl`, `eval`, `TextEncoder`, `TextDecoder`, `structuredClone`, `navigator`, `WebAssembly`, `Temporal` and `ShadowRealm`. `window` is an ordinary object, not the global object. Its own keys are the window calls in `gpui-kit.d.ts`, such as `paint_path`, `open_dialog` and `viewport_size`, plus `localStorage` and `sessionStorage`. `process` holds only `run`, `nextTick`, `exit`, `platform` and `arch`. `performance` holds `now` and `timeOrigin`.

The runtime freezes `Object.prototype`, `Array.prototype` and `String.prototype`, so a mod cannot add to them. The global object itself is not frozen. Whether the other built-in prototypes are frozen is unverified.

With no `Intl`, QuickJS formats dates and numbers its own way and ignores the options. `toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })` gives `08:33:05 PM`, with seconds. `(1234.5).toLocaleString()` gives `1234.5`. The load spec runs on Bun's formatting, so it cannot catch a difference in this output.

`herdr/tests/mod-load.spec.ts` loads the built `herdr/mods/inbox/main.js` with only these globals. After a Herdr app update, run the probe again and update `HERDR_GLOBALS` to match.

## Modes of the files a mod writes

Checked on 2026-12-26 with `herdr-app check` in a scratch app home.

- `writeTextFile` makes a missing folder with mode 0755 and a new file with mode 0644.
- It keeps the mode of a file it replaces, and of a folder that is there. So `herdr/src/io.ts` makes a private file with `sh` first, empty, then writes it.

## How often the app draws a mod

Checked on 2026-11-30 with Herdr app 0.1.18 in a VM, with a probe in the inbox's mod that logged the time of each `cx.notify()` and each render of its view.

- The app renders a view once per frame, not once per `cx.notify()`. Two notifies 1 to 10 ms apart gave one render, 10 to 25 ms after the first.
- Two notifies 12 or 20 ms apart gave two renders only when a frame boundary fell between them.
- Two writes to the session file 5 to 7 ms apart gave one load about 130 to 140 ms later, then one render. The folder watch merges writes that close together.

`runHerdr` in `fuzz/look-herdr.ts` draws the same way: every read and press asks for a draw, and one draw runs per 16 ms frame on the grid `herdr/tests/frame-grid.ts` gives, the grid `framesOf` uses.

## How long one call of a mod may run

Checked on 2026-12-23 with Herdr app 0.1.21 in a VM with 4 cores, with scratch mods in place of the inbox pane, quiet and with 24 busy programs. The rule for the clock is from `crates/herdr-shell/src/engine/quickjs/sandbox.rs` in [herdrdev/herdr-app](https://github.com/herdrdev/herdr-app).

- A render may run 50 ms. An event, a timer and `init` may run 500 ms.
- The engine looks at the clock once in every 10,000 steps of the script, and the time starts at a call's first look. So Herdr cannot stop a call of under 10,000 steps, however long a busy Mac makes it wait. `herdr/tests/row-steps.spec.ts` counts the steps of each row's draw.
- A render that is stopped, throws, or returns nothing shows an error over the view's last picture. A stopped timer shows nothing. No `catch` or `finally` of a stopped call runs.
- A view made with `cx.new` in `init`, an event or a timer can be kept and drawn as a child. Herdr gives each such view its own 50 ms, shows its error over that view alone, and draws it again only once it changed.
- An element from an earlier render cannot be used again: "this element belongs to a previous render pass".
- When a kept view goes, Herdr ends the tasks its events started, and drops the events of a text field that one of its events opened. Only a timer that a view sets in its own render belongs to that view.
- The app has one thread for the scripts and the window. A key typed in a terminal waits until a running call ends.

## `herdr-app check` and missing exports

Checked on 2026-11-26 with Herdr app 0.1.18, by running `herdr-app check` with a scratch `HOME` and `HERDR_APP_HOME`.

- A mod that names an export the `herdr` module lacks fails to load: "Could not find export 'notAThing' in module 'herdr…'", and the check fails. Reading the same name from `import * as herdr from 'herdr'` gives `undefined`. So the mod reads an export added in a recent app, such as `checking`, from the module (`herdr/src/main.ts:isChecking`).
- `checking()` is true during a check. `init()` runs there and the check then ends, so timers it starts never fire. 0.1.18 warned "a reload stranded script tasks that will never settle (1 a HostModule's async function, 3 cx.timer.every(ms, fn))" until the mod started no work while checking (`herdr/src/background.ts:startBackground`).
- The inbox's mod wrote no file to the scratch home during a check.
