# Drawing limits for desktop design

Part of [The Claude desktop app](../claude-desktop-app.md).

The table of what desktop draws is in [panes, layout and color](what-desktop-draws-layout.md) and [buttons, input, focus and other elements](what-desktop-draws-controls.md).

Read this before designing any desktop UI for the inbox. It lists what a mod can draw in Code mode on engines 2.1.293 and 2.1.295, with a source and a status for each claim. Each claim is either verified live, stated in the docs or types, inferred, or unknown.

**What this means for the inbox's tabs:**
- A mod cannot customize the engine's pane tabs. The only thing a mod controls is the title text. Another `$.ui.open` with the same id changes that text, so a title can carry a count.
- Box and Button cannot make a whole tab, row or card clickable. A Box takes no clicks. A Button is only as big as its label and does not stretch.
- A `Client` can. It is a region a separate surface module draws, with a set width and height, and it gets pointer input over the whole region on desktop (live, 2026-10-09). Its module can post each click to the hooks module.

**Source key:**
- `types:N (Symbol)` is `.claude-plugin/types/claude-code/index.d.ts` line N, as written by engine 2.1.293. Each engine that loads the mod rewrites this file, so the line numbers drift. Find the line by the symbol (desktop.md:89).
- `mods.md:N` is `docs/reference/claude-code-mods.md`.
- `desktop.md:N` is `docs/reference/claude-desktop-app.md`.
- `live` means probes in this project's desktop Code-mode sessions. The attach, viewport, placement, band, copy and submit probes ran on 2026-10-08 (desktop.md:29-55). The drawing probes ran on 2026-10-09.
- The app downloads its engine copies into Application Support; they are not built into the app. Probes before 14:41 PDT on 2026-10-09 ran on 2.1.293. Later probes ran on 2.1.295 and say so (desktop.md:3, :129-133).

## What this rules out

- **Customizing the engine's pane tabs.** Only `title` reaches a tab. Nothing styles, sizes, badges or replaces it. The title text can change, as with a count.
- **A whole-tab hit area built from Box or Button.** A Box takes no clicks. A Button sizes to its label and does not stretch, even in an absolute overlay. Draw the tabs in a Client instead.
- **Clickable whole rows or cards built from Box or Button.** Same reason as the tab bar.
- **Making a Button look like text or a tab.** `plain` still draws native chrome and a pointer highlight.
- **Styled content inside a Button**, such as colored counts, dim parts, chips or icons. Engine 2.1.293 takes only a string label.
- **Spacer or invisible Buttons made of spaces.** They have no size and take no clicks.
- **Keyboard-first design and key hints beside labels.** Hotkeys do nothing, and `action` chords are terminal only.
- **Column-exact alignment with spaces or character counts.** The font is proportional, about 1.25 characters per column.
- **Relying on `wrap="truncate-end"` to keep one line.** Text still wraps. Keep the text short.
- **Rules drawn with `─` and other box-drawing characters.** They wrap.
- **Single-side dividers.** A Box has no per-side borders.
- **Rounded corners, shadows, opacity, font sizes or font families.** No props exist for them.
- **Mixed Button-and-Text rows at text height.** A native button is taller than a text line.
- **Trying a prop just to see what happens.** One unsupported prop drops the mod's whole drawing.
- **Image or Raster.** They are not drawn on desktop. Svg is the only image route, and the mod receives no clicks from it.
- **Moving the focus to another Button with `$.ui.focus` after a press.** The pane scrolls to that Button, even when it is far from the press. After a click on a `Client`, or after typing in the composer, the app also draws a blue keyboard focus ring on it, and the Button's label stays bright while its press is pending, though `dimColor` asks for it dim. After a click on a native Button it drew no ring (live, Claude app 4.4212.0, engine 2.1.309; #128, #71). `$.ui.focus` also takes the keys from the composer: the render before it reported `isFocused: false`, and it still returned `{}`.
- **Giving a text field the keyboard from a Client click.** A click on a Client gives that Client the keys, and `onKey` gets them until Escape. A field that the click opens stays empty: typing goes to the Client, or stays in the composer when the composer held the keys. `ui.open` with `focus: true` still returns `{ isPlaced: true }`, `ui.focus` still returns `{}`, and the pane reports that it holds the keys (live, Claude app 4.4212.0, engine 2.1.309). The earlier probe on desktop 2.42304.0 with engine 2.1.299 is [#100966](https://github.com/anthropics/claude-code/issues/100966).
- **Redrawing the pane every fraction of a second.** While a settled row's leave bar redrew every 213 ms, clicks on the pane's Buttons did nothing. With one redraw at the end, they worked (live, 2.1.295, #100924).

## What works

- `Client` rows and fold lines: a click anywhere on them lands, they show hover, and the pane still scrolls with the pointer over them (live, 2.1.295).
- A docked pane whose width follows the person's drag. Fit content to `bodyColumns`.
- A reply field as wide as its row less the mark column. The field's Box shrinks the field to its line less Send, so a field beside the row's age column gets 44 pt less. `desktopFrame`'s `below` runs the field's line under the age column. At `bodyColumns` 26 (`listColumns` 24) in the docked pane, the line under the age column was 177 pt, the field 112 pt and Send 58 pt, and Send's right edge met the age's. The line beside the age column was 133 pt, with a 68 pt field. The code's estimate of the row's text width, `desktopRowTextPt`, read 123 pt for those 133 pt. The expanded pane kept the 180 pt field with Send and Cancel on its line (live, 2026-11-18, the app's accessibility frames in the inbox-ui VM).
- Native Buttons. `onPress` fires with surface `'desktop'`, and a click on a button's corners or edges presses it (live, 2.1.295).
- Giving a text field the keys after a native Button's press. The mod calls `$.ui.focus` for the field after the hook of the drawing that adds the field returns. That moved typing to the field in 3 of 3 tries each for Reply, a proposal's Edit and the goal's button, then labeled Change goal, where the pressed Button left that drawing. It also worked in one try each for Reply and the goal's button with text in the composer, and the composer kept its text (live, Claude app 4.4212.0, engine 2.1.309).
- Leaving the focus alone when a press or click removes the focused element. The pane reports `isFocused: false` until the next click, and that click still lands on the first try. Seen after a row's `Client` left as the row opened, then a click on a native Button and on another row's `Client`; after Done left, then a click on the next row's Button; and after an answer button left, then a click on the next row's answer (live, Claude app 4.4212.0, engine 2.1.309). On engine 2.1.295 the next click only gave the pane its focus back (#100874), and moving the focus to a Button the next drawing still had kept every next click working in a run of 19 presses.
- A `Client` for any click area larger than a Button label. Its module draws with Box and Text, gets pointer events over its whole region, and posts to the hooks module through `ui.message`.
- Giving a `Client` a height of 1.15 lines. It gets pointer input over all of it, but `surface.rows` leaves out the part of a line, and a pointer there reads `y` as 1. Pass the height in its props to take presses there (live, Claude app in the inbox-ui VM, 2026-12-31).
- A `Client` gets the `up` that ends a press, over its region or past its edges, and every held `move` between. The pane's seven `Client` controls acted on an `up` over the control the press began on, and did nothing on an `up` elsewhere after a drag off. A tab press dragged off and back on still acted, so the press survived the drag (live, Claude app in the inbox-ui VM, 2026-12-13, #1474).
- Scrolling the pane with the pointer over a `Client` (live, 2.1.295). On 2.1.293 the pane did not scroll there (#100923).
- A new `Client` over a copy the pane draws with its own Box and Text. The app draws a new `Client` 20 to 580 ms after the pane's own elements. It can show the `Client`'s new props a frame after the pane's own elements change, so a `Client` and the pane never change in step. Inside an absolute Box, a `Client` sits at the Box's top left, is only as tall as what it draws, and ignores `height: '100%'` (live, Claude app, 2026-11-23; #785).
- Keeping a `Client` running while it is hidden at zero height. A `Client` keeps its instance and its state while its key stays in the drawing. That held when it lay in a Box of height 0 with `overflow: 'hidden'`, in an absolute Box of height 0, at `height={0}` itself, and when it moved into another parent while hidden. Its `every` timer kept running, and its module read `surface.rows` as 1. The app drew nothing of it, and hovers and clicks over its place reached no other element and gave it no pointer events. Shown again, it drew in the first frame, with no blank, from its last render. That render had the hidden layout's width and props, so its text wrapped as there, and it drew the new ones by the next frame, about 200 ms later in the capture. A `Client` left out of one drawing came back as a new instance with its state reset (live, Claude app 6.28899.6, engine 2.1.330, 2026-11-24, a probe mod in the inbox-ui VM; #801). The terminal kept the instance in the same four forms and read `surface.rows` as 0 (live, Claude Code 2.1.331). The pane holds an open row's title and links `Client`s this way while the row waits on Undo (`hooks/pane/held-clients.tsx`).
- Hierarchy with `variant="primary"` (white filled) against the default (dark gray rounded).
- A Box `backgroundColor` and hover `backgroundColor` for row highlight. This is visual only, not clickable.
- Stable Button keys across redraws, which keep pane focus.
- Non-breaking spaces to pad a Button label. A long label shows an ellipsis.
- `$.ui.copy` and `$.prompt.submit({ asUser: true })`.
- The band draws, up to 12 rows here.

## Still unknown

- **How a Client maps a click to what it drew.** Pointer positions are whole cells, but desktop text is proportional. Check whether a Box with a set width in cells lines up with the cells the pointer reports.
- **Whether a Client keeps the pane's focus, takes keys after a click, and draws its own hover.** Draw tabs in a Client, then click, type and hover.
- **Whether desktop draws engine pane tabs, and whether they switch on click.** Open two mod panes in a desktop session, then screenshot and click.
- **Whether Cmd+\ closes a mod pane, and whether it pops out.** Try each in a desktop session. Where it docks is in "Live checks on desktop 3.1623.0".
- **Which `borderStyle` names other than `single` desktop honors.** Draw one Box per name and screenshot.
- **Text and Button hover, and scope groups, on desktop.** Draw each inside a keyed Box and hover.
- **Whether Buttons inside a `display: 'none'` Box stay hidden.** Draw one and screenshot.
- **How `role: 'dismiss'` looks.** Draw it in the pane and in the band.
- **Where a Link click opens, and whether `http://localhost` links work.** Click both kinds of link.
- **Whether Markdown link clicks reach `onLinkPress`.** Log presses while clicking a Markdown link.
- **Whether `ctrl+x tab` or `focus: true` focuses the pane on desktop, and whether keybindings.json applies.** Try each and read `isFocused`.
- **Toasts, status, `holdToasts` and `$.ui.selection` on desktop.** Call each and screenshot or log the result.
- **`$.ui.notify`.** Retest once the app runs 2.1.295. Check the session's engine version first.
- **The real redraw rate on desktop.** Log redraw timestamps under rapid state changes.
- **Which surface fires `onPress` when a terminal and the desktop share a session.** Attach both and click.
- **Whether the app shows failure and reload lines.** Break the mod with the watch variable set and look.
