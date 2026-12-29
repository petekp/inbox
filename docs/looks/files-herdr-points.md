# Files: a question's points in the Herdr look

Part of [the look map](../looks.md#files), beside [the Herdr look's files](files-herdr.md).

These Herdr look files draw the page of a question's points, which covers the whole Herdr window and shows one point at a time. The page's words, marks and buttons come from `core/view/points-page.ts`.

| File | Role |
| --- | --- |
| `herdr/src/points-field.ts` | Herdr adapter. The events that select a question and open its page. |
| `herdr/src/points-opener.ts` | Herdr adapter. `PointsOpener`: opens and closes the page as the pane's session page has it, once a draw of the pane has ended. It closes when the pane under it shows the row as it is by then. It opens as a Herdr dialog the size of the window, without a frame. |
| `herdr/src/points-link.ts` | Herdr adapter. What the page uses of the pane that opened it. The state it draws is the pane's, so an answer given there is in the row's draft. |
| `herdr/src/paint-points-window.ts` | Herdr adapter. `PointsWindow`: one draw of the page, its keys, and which pictures to have ready. |
| `herdr/src/paint-points-comment.ts` | Herdr adapter. The comment field, and where the keys go as it opens and closes. |
| `herdr/src/points-out.ts` | Herdr adapter. Draws the presses under way on the page: a Send or open button that is out, what an open did, and why the last Send did not go. |
| `herdr/src/points-art.ts` | Herdr adapter. What fills the window for a point: its picture, or its words where it has none. Also how large each is drawn, the order the pictures are fetched in, and the words a thumbnail reads for a point without a picture, or with a very tall one. |
| `herdr/src/points-layout.ts` | Herdr adapter. Where the bar, the picture, the band and its parts sit for a window's size. It does not depend on which point shows, so nothing moves between two. |
| `herdr/src/points-caption.ts` | Herdr adapter. The lines under the point's name: what an open did, a change by the agent, the person's comment, then the point's words. |
| `herdr/src/point-layers.ts` | Herdr adapter. `PointLayers`: the pictures that lie over each other while one point's fades in over the last. Before and After swap at once. |
| `herdr/src/point-pictures.ts` | Herdr adapter. `PointPictures`: copies each picture into the app home, the only place Herdr draws from, with a small copy, and reads its size. One on another machine is fetched through Herdr as text. Copies no page used for two days are deleted. |
| `herdr/src/picture-edge.ts` | Herdr adapter. The color most of a picture's border has, which fills the window around it. |
| `herdr/src/paint-points-art.ts` | Herdr adapter. Paints the picture or the words of each layer. |
| `herdr/src/paint-points-bar.ts` | Herdr adapter. Paints the bar over the picture: Back, the question, why the last Send did not go, All good and Send. |
| `herdr/src/paint-points-band.ts` | Herdr adapter. Paints the band under the picture: the strip of thumbnails with their marks, or the comment field with Done in it, then Before, After, the open button, OK and Comment. |
| `herdr/src/paint-points-caption.ts` | Herdr adapter. Paints the name and those lines at the band's left. Longer ones scroll in the same room. |
| `herdr/src/paint-points-parts.ts` | Herdr adapter. The pill button and the round mark those files share. |
| `herdr/src/sent-words.ts` | Herdr adapter. The words or answers a press sends, and how its row names them. |
