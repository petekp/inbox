# Inbox UI Studio

Tune Inbox against its demo sessions in a browser. Edits stay in the preview until you apply a design file to your checkout.

## Run it

Use a Git checkout with Node.js 20 or newer, npm and Bun. From the Inbox root, install the repository tools and the app’s dependencies once.

```sh
npm ci --ignore-scripts
npm ci --prefix tools/inbox-ui-studio --ignore-scripts
```

For the latest merged Inbox design, start the live server from the same directory.

```sh
npm run inbox-ui-studio:next
```

Open the local URL it prints in a desktop browser. Leave the server running while you design. It checks `origin/next` every minute and builds previews from a separate copy of the client sources. Your working files stay untouched. The browser tab shows the source and commit. Press Ctrl-C in the terminal to stop the server.

To preview uncommitted changes in this checkout, use `npm run inbox-ui-studio:watch` instead. Both servers refresh the previews automatically. The **Live** view in Studio lets you interact with individual clients. You can stay in **Project** and still receive updates.

### When the source changes

Studio waits for you to finish editing and close any open dialog before reloading. It restores your view and carries your edits forward. A reload starts a new undo history. If a build fails, Studio shows a warning and keeps the last working preview.

If the source now matches your edit, Studio removes the override. If Inbox changed a setting you edited to a different value, open **Conflicts**. Compare the previous value, the new source value and yours. This includes calculated values such as a row gap that depends on base spacing.

Choose **Keep mine** or **Use source** for each conflict. If a setting disappears, Studio keeps your edit for review. You can copy its value before choosing **Discard edit**. Studio pauses writes to the linked design file and disables export until you resolve all conflicts.

### Offline snapshot

Run `npm run inbox-ui-studio` and open the printed file URL. The build writes `tools/inbox-ui-studio/dist/index.html` with the demo data, scripts, fonts and reference images inside. No server is needed. Rebuild and reload the page after changing the source.

The app uses the pinned [Munari](https://github.com/petekp/munari) package by default. To test a locally built Munari checkout, set `MUNARI_DIR` to its root for the build.

## Check Asks in Claude desktop

The optional [desktop server](desktop/README.md) runs a copy of the mod in a dedicated test VM. After setup, use `npm run inbox-ui-studio:desktop -- --next` to follow `origin/next`. Omit `-- --next` to watch the current checkout.

Open its local URL and choose **Claude desktop** from the view menu. Wait for **Native** before judging the result. While you edit, **Simulation** shows the browser's approximation. After you pause, Studio restarts Claude in the VM and replaces the simulation with a lossless capture. This takes longer than changing the browser preview.

Start with the unedited design, then change a value. Press **B** to toggle between the original and edited frames. **Difference** compares matching captures. If you opened a saved design first, press **B** and wait for the original capture before switching back. **Refresh** requests a new capture. Hover over a capture for its source commit, app, OS, scale and time.

This view covers the dark Asks demo with the first question open. It shows one captured pixel per display pixel. The frame establishes what the VM showed at that size. It does not verify motion, clicks or a different display configuration.

## Try an edit

Inbox UI Studio opens in **Project** with all clients visible. Click **Project** to switch views. If your browser lacks WebGPU, choose **Live**.

Choose a page from the toolbar. Open **All clients** to hide or show clients. The menu stays open so you can change several at once. **Show all** restores the full set.

The panel button beside **More options** toggles the inspector. It starts collapsed on a narrow screen. Change the preview theme in **More options**. The tool stays dark.

## Project and compare

**Project** draws a neutral reference from Inbox’s shared session view, then separates the clients into 3D layers. Press Space to replay or pause. Open the layout menu at the right of the toolbar to scrub the transition, adjust depth, compare pixels or zoom. Choose **Layers** for spatial separation or **Grid** to read the clients side by side.

Hover or focus a spacing value to highlight the affected regions in each panel. Drag a gap to edit the shared value. A single undo restores the previous design. Arrows beside a panel name point to highlights above or below the view.

Blue regions follow the measured layout. Dashed amber marks on the text panels show fixed rows or marker columns. Dragging one changes the canonical value while the client keeps its cell spacing.

Hover or focus a color to highlight the text, marks and fills that use it. Click an element in any panel to select the shared value. Use the swatch or enter a hex color. Fills and supporting text can use a mixing ratio instead. Amber dashes mark a host-controlled color.

Project previews colors and vertical spacing on the GPU during edits. While the status reads **Preview**, edge blending and spacing are approximate. The client renderers replace the preview when you release the control or pause. Wait for **Preview** or **Updating…** to disappear before reading exact differences.

Pinch or Ctrl-scroll to zoom around the pointer. Use **+** and **−** to zoom around the center. Click the percentage inside the layout menu for actual size. **Fit** or **0** recenters every panel.

Drag the canvas to pan. Hold Space and drag or use the middle mouse button to pan over a gap. The arrow keys pan when the canvas has focus. Scrolling moves through all panels at Fit and pans the canvas when zoomed. Option-scroll or use **Scroll** to move the contents together at any zoom.

| Difference target | Compare                                                                |
| ----------------- | ---------------------------------------------------------------------- |
| Canonical         | Each client against the neutral rendering of the current shared design |
| Original          | Each sheet against its own unedited rendering                          |

RGB shows the absolute color difference. Equal samples are black. Heat uses cyan for lighter pixels and orange for darker pixels. Different line breaks, font rasterization and text controls can all create differences.

Project uses SnapDOM to rasterize the demo panels. A WebGPU material on each Munari Surface samples the shared, native and original textures. The scene keeps the previous complete set visible until the latest edit finishes painting. Zoom, pan, differences and panel positions update on the GPU without recapturing the page.

**Live** lets you interact with individual panes and includes the fixed phone and web reference. **Wipe** compares a pinned or original design with your edits. **Overlay** aligns a pair of clients by heading or panel top. In Wipe or Overlay, open the comparison settings beside the zoom control. Choose a shared value, then Shift-drag across a pane to adjust it.

Change **Base spacing** in the inspector. **Original** shows the source value when the preview differs from it. **Now** includes your edits. Resetting a row removes its override, so it can inherit a different value from Base spacing. Use **B** to switch between your changes and the source. Use **/** to search by label, app, file or constant. Undo and redo also work with Command or Control and Z, with Shift for redo.

| View    | What to try                                                                                                  |
| ------- | ------------------------------------------------------------------------------------------------------------ |
| Project | Step through the same page across all selected clients with the arrows.                                      |
| Inspect | Hover or focus a spacing control to see where it applies. Click a gap to reveal its control or drag to edit. |
| Motion  | Choose an action and scrub the timeline. Space plays or pauses it.                                           |

In **Live**, use the expand button to focus one client. Pick a client on the left and step through states with the arrows around the state name. **All pages** shows the four pages together. The back arrow returns to the comparison.

In **Live**, focus **Herdr** on **Status** to adjust **Connector X** under **Spacing**. Older versions also have **Connector depth**. Newer versions set the depth for each row.

**Inspect** keeps the focused client and state. Choose **All states** to see that client’s gallery. Click a preview’s name to inspect it.

Press **1** for the last comparison view, **2** for All states, **3** for Inspect or **4** for Motion. Edits carry across views.

## Use a design file

Open **More options** and choose **Export or open…**. After an edit, **Changes** opens the same dialog with the code diff and JSON file. Use **Open file** or drop a design on the page to load it once. Loading a different design stops any active sync.

In browsers that support file sync, choose which copy to start with.

- **Open and sync…** loads an existing design and asks for permission to edit it. The file stays unchanged until you edit the design. Undo starts with the opened design.
- **Save as and sync…** writes your current edits to a new file. Choose a new name to keep an existing file. Confirming **Replace** in the Save dialog overwrites that file.

While connected, edits move in both directions. The inspector footer and browser tab show the filename and save status. Click the footer to see the full filename, review changes or check why syncing stopped. **Saved** means the latest edits match the linked file. Browser storage alone does not count as a file save.

Choose **Stop syncing** to disconnect before linking another file. If both copies change between checks, sync stops and your browser keeps your edits.

Preview the diff from the repo root. The second command writes the edits into the checkout.

```sh
bun tools/inbox-ui-studio/apply.mjs inbox-ui-studio.json
bun tools/inbox-ui-studio/apply.mjs inbox-ui-studio.json --write
```

Each design records the full Git commit and a fingerprint of the Studio and client source files, including local edits. Studio checks both when it opens or syncs a design file. The apply command checks them too. A different commit, a changed source file, or a design from an older build without a fingerprint stops the import. Keep the original file and use its original Studio build to inspect those edits. The live server can carry your open browser draft across revisions through [conflict review](#when-the-source-changes).

The file holds the source expression that each edit replaces. The command checks the whole design before writing. It rejects unknown settings, invalid values and expressions that changed since export. Review the resulting Git diff before committing. Leave `dist/` out of commits.

## What the previews show

- Codex runs its tab in a frame with demo data and test colors. The Antigravity side pane uses the same tab code.
- Herdr runs its panel with browser substitutes for native drawing and springs. The agy CLI uses the Herdr look.
- Claude desktop and the Claude Code terminal run the mod with simulated controls and layout.
- omp renders its panel as text. Its preview omits pointer states.
- iPhone and web show fixed dark screenshots from an Exact demo. They do not respond to edits.

When you focus a client, the inspector puts settings used by that client first. A setting can apply on a different page, such as PR indent on omp’s PRs page. **Other clients** keeps the remaining settings and their edits available. **Reset all** clears edits across clients.

The client list comes from the preview mappings in `settings.json`. A different state, theme or font can give a different result. Inspect measures the selected part. Several settings can affect the same gap. Row and client overrides have their own groups. Other spacing holds common settings with no measured target in the current preview. Check a final change in the relevant host.

## Extend the tool

`settings.json` groups editable constants by source file and preview. Add a top-level constant or an object property there to make it searchable. Use a single-line initializer. Put common controls and their limits in `src/controls.js`. The build and the apply command both read the source through `settings.mjs`.

Add demo states to `preview/states.js`. For a new view, use the shared workspace in `src/workspace.js` and create a `Box` per preview. Register the view alongside the other tools in `src/page.js`.
