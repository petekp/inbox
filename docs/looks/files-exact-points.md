# Files: a question's points in the Exact Web and iOS looks

Part of [the look map](../looks.md#files). The rest of the Exact app is in [its own list](files-exact.md), and the rules of the page are in [their own list of owners](owners-question-points.md).

The page shows one point at a time. It opens out of the question's row and closes back into it. On the iPhone it is drawn over the list. On the web it has a route of its own, so the browser's Back closes it. The contract decides what the page shows. A Swift module on the iPhone and a script on the web move it, since both have to follow a finger in every frame.

| File | Role |
| --- | --- |
| `exact/points-page.contract` | The page: the top bar, one page of the pager for each point, and the size of each picture. The `hatch` names are the parts the modules move. |
| `exact/point-parts.contract` | A point's picture, its words, Before and After, and the button that opens what the picture shows. |
| `exact/points-dock.contract` | The foot of the page: the strip of small pictures or the comment's field, and OK and Comment. |
| `exact/points-model.contract` | The wire shapes of the page, its presses and the pictures. |
| `exact/app-points.contract` | Part of the app: runs the shared page's moves, keeps the answers on the device, and loads the pictures of the points nearest the one on screen first. |
| `exact/app-points-page.contract` | Part of the app: the fingers, keys and pointer on the open page, its route on the web, and the row it opens from. |
| `exact/points-source.ts` | Shared client/bridge helper. The part of a session the page reads, with a name in place of each path on the agent's computer. |
| `exact/client-points.ts` | Exact client adapter. Saves the answers (`app:/data/points.json`), and loads each picture into a file on the device. It asks again whether a picture changed, and empties the folder of pictures that are a day old. |
| `exact/bridge/points-view.ts` | Exact helper host. Gives the app a question's points without the paths of their files, and the row's Answer each point button. |
| `exact/bridge/scoped-points.ts` | Exact helper host. The same for a question in All sessions, a group or a coordinator's page. |
| `exact/bridge/point-pictures.ts` | Exact helper host. Serves a picture by a key that only a view it has sent can name, with its size, and says why one cannot be drawn. |
| `exact/tools/points-rules.ts` | The page's moves and words on the device. Runs the shared controller, which `exact/tools/prepare-client.ts` puts in the app's code, and answers with the page to draw and the presses to send. The session, not the answer to the press, says whether a Cancel brought the answers back. |
| `exact/modules/web/points.js` | Exact web module. Finds the parts of the page as they come and go. |
| `exact/modules/web/points-stage.js` | Exact web module. Opens the page out of its row, closes it back, and follows a finger that drags it down or from the left edge. |
| `exact/modules/web/points-pager.js` | Exact web module. Turns the page after a press, and hands it to a finger that catches it. |
| `exact/modules/web/points-keyboard.js` | Exact web module. Lifts the foot with the keyboard, and keeps Safari from moving the page to the field. |
| `exact/modules/web/points-edge.js` | Exact web module. Reads the color of a picture's own edge, which fills the space around it. Has the browser decode the pictures before the page opens, and hides each one until it has loaded. |
| `exact/modules/web/spring.js` | Exact web module. The spring and the frame clock that move the page. |
| `exact/modules/apple/PointsScreen.swift` | Exact iOS module. Holds the parts of the page and gives each to the file that moves it. |
| `exact/modules/apple/PointsStage.swift` | Exact iOS module. The moves of `points-stage.js`. It also keeps VoiceOver and a tap on the status bar on the page while it is open. |
| `exact/modules/apple/PointsCard.swift` | Exact iOS module. Draws the page at any size between its row and the whole screen. |
| `exact/modules/apple/PointsRow.swift` | Exact iOS module. Finds the page's row in the list and takes a picture of its words. |
| `exact/modules/apple/PointsPager.swift` | Exact iOS module. The moves of `points-pager.js`. It keeps the point on screen through a rotation, and hides Before and After while the picture is zoomed. |
| `exact/modules/apple/PointsDock.swift` | Exact iOS module. Lifts the foot with the keyboard, on the keyboard's own curve. |
| `exact/modules/apple/PictureEdge.swift` | Exact iOS module. The rule of `points-edge.js`, for a file on the iPhone. |
| `exact/modules/apple/Spring.swift` | Exact iOS module. The spring and the frame clock that move the page. |
