# Files: the Exact build and install tools

Part of [the Exact Web and iOS files](files-exact.md). `exact/tools/` holds developer and install helpers, and the rules the client bundles (`client-shared.js` via `exact/tools/prepare-client.ts`).

| File | Role |
| --- | --- |
| `exact/tools/open.ts` | Run as `bun run open`. Opens Inbox in the Mac's default browser with a new code, and says whether the browser used it. Says to start a helper that is not running, and to restart an older one. |
| `exact/tools/pair.ts` | Run as `bun run pair`. Shows a code for one phone or browser, and names the device that used it. |
| `exact/tools/devices.ts` | Run as `bun run devices`. Lists the devices that have access, names a damaged file, and removes a device after the person confirms. |
| `exact/tools/access-offer.ts` | `offerAccess` makes a code, checks that the running helper reads it, and waits until a device used it. It ends the code, also when the person stops the command. `offerOpening` does this with the page `bun run open` opens. |
| `exact/tools/web-build.ts` | `buildWeb` builds the web bundle in a folder of its own under `.derived-data`, runs `rewriteWebStyles` and `rewriteWebMoves` on it, updates Exact's record of the files, and only then puts it in place of `exact/dist`. It refuses any other `--out`, and an `exact/dist` that holds files that are not a web build. |
| `exact/tools/web-moves.ts` | `rewriteWebMoves` changes one argument in the framework's built script: the stand-in it draws for a view whose height moves keeps its last size. Without it, the stand-in could end a frame early at no size, and the row it clips went blank for that frame. The build stops when the framework draws the move another way. |
| `exact/tools/web-styles.ts` | `rewriteWebStyles` takes five of the framework's `:has()` selectors out of the built style sheet. They match nothing Inbox draws, and freeze a long page in WebKit when a button is disabled or enabled. The build stops when the framework changes one or adds another, or when a view starts to draw what they style. |
| `exact/tools/reply-glide.ts` | For the web check that sends a reply with Enter while the list moves. `holdReplyGlide` keeps the list from gliding to an opened reply until the check has typed it, and `listGlides` lets it go and waits for it to start. On a computer that takes longer than 0.4 s to type the reply, the app's `isListGliding` ends before the list moves. |
| `exact/tools/ios-leaving.ts` | `keepLeavingDrawings` edits the framework's iPhone source before an iPhone build, so what leaves stays drawn until it has faded. The framework removes the icons of a leaving view as the fade starts, and cuts a tapped row to its closed height when the press on it ends. The build stops when the framework changes one of the edited lines. |
