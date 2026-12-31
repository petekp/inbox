# Files: a question's points in the Exact Web and iOS looks

Part of [the look map](../looks.md#files). The rest of the Exact app is in [its own list](files-exact.md), and the rules of the page are in [their own list of owners](owners-question-points.md).

The page shows one point at a time. On the iPhone the row shows a small stack of the question's pictures. The page opens out of the stack over the list, with each picture as large as the screen allows, and closes back into it. On the web the page opens out of the row and has a route of its own, so the browser's Back closes it. The contract decides what the page shows. A Swift module on the iPhone and a script on the web move it, since both have to follow a finger in every frame.

| File | Role |
| --- | --- |
| `exact/picture-page.contract` | The iPhone's page: the pictures' own view, and the words, close button, All good, Send, OK and Comment over it. |
| `exact/points-page.contract` | The web's page: the top bar, one page of the pager for each point, and the size of each picture. The `hatch` names are the parts the modules move. |
| `exact/pictures-ready.contract` | Draws pictures out of sight before the page needs them: all of them in a browser, and each SVG once on the iPhone, which cannot read one itself. |
| `exact/point-parts.contract` | A point's picture, its words, Before and After, and the button that opens what the picture shows. |
| `exact/points-dock.contract` | The foot of the web's page: the strip of small pictures or the comment's field, and OK and Comment. |
| `exact/points-model.contract` | The wire shapes of the page, its presses and the pictures. |
| `exact/app-points.contract` | Part of the app: runs the shared page's moves, keeps the answers on the device, and loads the pictures of the points nearest the one on screen first. |
| `exact/app-points-page.contract` | Part of the app: the fingers, keys and pointer on the open page, its route on the web, and the row it opens from. |
| `exact/points-source.ts` | Shared client/bridge helper. The part of a session the page reads, with a name in place of each path on the agent's computer. |
| `exact/client-points.ts` | Exact client adapter. Saves the answers (`app:/data/points.json`), and loads each picture into a file on the device. It asks again whether a picture changed, and empties the folder of pictures that are a day old. It loads each project's icon the same way, once. |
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
| `exact/modules/apple/PicturePages.swift` | Exact iOS module. Holds the parts of the page that the contract draws, reads what the contract says of it, and joins it to the stacks in the list. |
| `exact/modules/apple/PictureDeckView.swift` | Exact iOS module. The page: one picture for each point, side by side, with the words and buttons that stand over them. It tells the contract of a turn once the picture rests, since a redraw during a swipe takes longer than a frame. |
| `exact/modules/apple/PictureLeaf.swift` | Exact iOS module. One point's picture: its zoom, its sharpest copy, Before and After, and the swipe that goes on past its edge to the next picture. |
| `exact/modules/apple/PictureHand.swift` | Exact iOS module. What each touch does: a turn, a tap, a double tap for OK, and a drag that closes the page. It keeps each button to the point on screen. |
| `exact/modules/apple/PicturePins.swift` | Exact iOS module. A hold for a pin, and the pin under a finger. `takesPins` keeps both off. |
| `exact/modules/apple/PictureTyping.swift` | Exact iOS module. Makes room above the keyboard for the picture, the place a pin is on, or large words. |
| `exact/modules/apple/PictureFlight.swift` | Exact iOS module. The picture's way from the row's stack to the page and back, which a finger can stop. |
| `exact/modules/apple/PictureStack.swift` | Exact iOS module. The stack of up to three pictures in the row. |
| `exact/modules/apple/PictureCard.swift` | Exact iOS module. One picture cut to any size between a card of the stack and the whole picture. |
| `exact/modules/apple/PictureMarks.swift` | Exact iOS module. The pin, the mark of an OK, the segments at the top and the dark backdrop. |
| `exact/modules/apple/PictureStore.swift` | Exact iOS module. Reads the pictures off the main thread at the size each place needs, and lets go of those far from the one on screen. Gives a see-through picture a ground its ink can be read on. |
| `exact/modules/apple/PictureTicks.swift` | Exact iOS module. The haptics, as [the plan](../plans/several-points.md#haptics-on-the-iphone) lists them. |
| `exact/modules/apple/PointsDock.swift` | Exact iOS module. Lifts OK, Comment and the comment's field with the keyboard, on the keyboard's own curve. |
| `exact/modules/apple/Spring.swift` | Exact iOS module. The spring and the frame clock that move the page. |
