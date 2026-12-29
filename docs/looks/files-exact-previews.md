# Files: a row's file in the Exact Web and iOS looks

Part of [the look map](../looks.md#files). The rest of the Exact app is in [its own list](files-exact.md).

A row's file opens over the app on the iPhone and in a browser tab on the web. The helper reads the file, keeps it for 30 minutes and serves it at an address with a random token. The page runs in a sealed frame that cannot reach Inbox or the helper's other addresses. It cannot reach the network either, except in Safari and other browsers that leave WebRTC open. [The web differences](differences-exact-web.md) say what a hostile page can do there.

| File | Role |
| --- | --- |
| `exact/bridge/preview-routes.ts` | Exact helper host. `viewerFile` answers a tap on the iPhone with the picture or PDF its button names, in one request. `previewTabRoute` answers the rest that needs a device's key: opening a file in a tab, the tab, its note, and the picture or PDF of a press that also copies something. `previewFileRoute` answers what needs only the token: the file and what it shows. `answer` builds each answer's policy from nothing allowed. `canSendOut` names the browsers where a page's script files are off, and `OFF_WHERE_SENT` which files those are. `openedTab` tells the row whether its tab arrived. |
| `exact/bridge/previews.ts` | Exact helper host. Keeps the open files and their limits (`openPreview`, `besideFile`, `endPreview`). A question's previews page gets an address for each option's file the question recorded. |
| `exact/bridge/preview-files.ts` | Exact helper host. `readAgentFile` reads a file on the agent's machine, up to its size limit, and follows no link for a file beside a page. Says whether the page has its folder to itself, which kind of file it is, and which files iOS's own viewer shows (`viewerType`, and `opensInViewer` by name alone, before the file is read). |
| `exact/bridge/named-files.ts` | Exact helper host. `namedFiles` lists the files a page or its CSS names, and `besidePath` refuses a path outside the page's folder, a hidden one and one of another type. |
| `exact/bridge/comparison-page.ts` | Exact helper host. `comparisonIn` reads the comparison in a file an agent wrote, and `comparisonPage` draws it with Inbox's own page. |
| `exact/bridge/preview-html.ts` | Exact helper host. The tab with its header, the frame the iPhone app shows, an option at full size, and the pages for a picture and for text. On a phone or a tablet, `TAB_SCRIPT` gives a PDF the whole tab. |
| `exact/bridge/time-limit.ts` | Exact helper host. `endsAfter` ends an address on time even when the Mac slept. |
| `exact/bridge/artifacts.ts` | Exact helper host. Answers a file no page can show as a download (`downloadOf`). For the iPhone app, which hands it to Safari, it keeps the file at an address for five minutes (`keepDownload`, `artifactResponse`). |
| `exact/client-local-work.ts` | Exact client adapter. `localEffects` checks what the helper asks this device to do. `showFile` opens iOS's viewer at the tap, gives it the request that loads the file, and says whether the file showed, the person closed the viewer first, or why it failed. `expectPdf` has the iPhone get ready for a PDF once a listed row opens one. |
| `exact/app-preview.contract` | The iPhone app's pane for a page, text or an SVG: the file's name, its session and Done, over the frame. `openViewer` opens a picture or PDF in iOS's viewer instead. |
| `exact/modules/apple/Inbox.swift` | Exact iOS module. Before the pane's web view loads, turns on Lockdown Mode for it and lets it load only a preview's address. A page's scripts stay off until those rules are in place. Opens one file at a time in iOS's viewer, and keeps a tapped file waiting until a drawing's question has its answer. |
| `exact/modules/apple/FilePreview.swift` | Exact iOS module. iOS's own viewer for one picture or PDF: the zoom from its button, the Markup button, the question about a drawing, and deleting the iPhone's copy. |
| `exact/modules/apple/FileScreen.swift` | Exact iOS module. The screen around Quick Look: the bar, what shows until the file does, why a file did not load, and hiding the bar and the blur under it during a drag to close. |
| `exact/modules/apple/FileLoad.swift` | Exact iOS module. Loads the file with the device's key, only from the helper's own address, and gives up after 15 seconds of silence or 45 in all. |
| `exact/modules/apple/PdfWarmUp.swift` | Exact iOS module. Starts iOS's process for drawing PDFs with a hidden one-page PDF, so that the first PDF the person opens draws as fast as later ones. |
