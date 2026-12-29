# Files: a question's points in the Herdr look

Part of [the look map](../looks.md#files), beside [the Herdr look's files](files-herdr.md).

These Herdr look files draw the page of a question's points and handle its keys and pictures. The page's words, marks and buttons come from `core/view/points-page.ts`.

| File | Role |
| --- | --- |
| `herdr/src/points-screen.ts` | Herdr adapter. `pointsDrawn`: the page's blocks for one draw, with the look's own presses on them, and the point it opens at. |
| `herdr/src/points-block.ts` | Herdr adapter. The page's blocks: the question, a point, its comment as text, and the buttons that send. |
| `herdr/src/draw-points.ts` | Herdr adapter. Builds those blocks from the shared page, with each point's picture and what its open button last did. |
| `herdr/src/points-out.ts` | Herdr adapter. Draws the presses under way on the page: a Send or open button that is out, what an open did, and why the last Send did not go. |
| `herdr/src/paint-points.ts` | Herdr adapter. Paints the page's blocks. A picture stands beside the words, or under them in a narrow pane, and a press on it enlarges it in place. A tall picture is drawn narrower until then, so the comment stays near its button. |
| `herdr/src/point-pictures.ts` | Herdr adapter. `PointPictures`: copies each picture into the app home, the only place Herdr draws from, and reads its size. One on another machine is fetched through Herdr as text. Copies no page used for two days are deleted. |
| `herdr/src/points-place.ts` | Herdr adapter. The page's title, and the ids of its comment fields, which tell a comment from a row's reply. |
| `herdr/src/points-field.ts` | Herdr adapter. The events that open the page and type in a comment, the words a comment field opens with, and whether typing changed the last line of the page. |
| `herdr/src/points-keys.ts` | Herdr adapter. What a key does on the page. Herdr takes Tab for its own focus move, so the page binds Tab and Shift-Tab to go between comments. |
| `herdr/src/sent-words.ts` | Herdr adapter. The words or answers a press sends, and how its row names them. |
| `herdr/src/page-bar.ts` | Herdr adapter. `barOf`: the bar's title and the pages above it, with Help and the points page over the session's page. |
