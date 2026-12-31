# Files: what the Herdr look keeps between draws

Part of [the look map](../looks.md#files), beside [the Herdr look's files](files-herdr.md).

A page of a large session takes longer to build than Herdr gives a draw. These Herdr look files keep what a build gave, and say when it is out of date.

| File | Role |
| --- | --- |
| `herdr/src/session-store.ts` | Herdr adapter. `SessionStore`: the sessions every inbox pane in the app draws, each with its file as last read, its view and its summary kept once. Herdr runs the mod's module code once for all its panes, so `main.ts` makes one store. All mods share one script memory, which a copy per pane fills. The store holds a session only while a pane lists it. Each pane runs its own reads, so a pane that closes stops none for another, and a read that ends after a newer one is dropped. A new file is kept once its view is built. A file read again unchanged keeps its view until `herdr/src/ages.ts:currentUntil`. That its file is gone or its machine is silent is kept at once, with no view build. |
| `herdr/src/view-cache.ts` | Herdr adapter. Keeps the session's view for one read, what it reads of the controller's state (`herdr/src/view-inputs.ts`) and one list of presses drawn applied. The look builds it where one of those or the clock changes it, in calls of its own, and a page reuses it. A page that holds no row in place takes the view built for the lists of several sessions instead of building its own. |
| `herdr/src/view-inputs.ts` | Herdr adapter. `viewInputsOf`: all a view reads of the controller's state, which `ViewCache` builds each view from. `viewInputsKey`: a key of all of it, so an input added to `Holds` counts without a change here. |
| `herdr/src/kept-steps.ts` | Herdr adapter. `KeptSteps`: a coordinator's step list, which each page draws, kept while its view and the sessions the coordinator runs hold the same, until `currentUntil`. `ViewCache` builds a new one before the page that draws it. |
| `herdr/src/ages.ts` | Herdr adapter. `hasAgeTurned`: whether an age the look draws, such as "5m" or "idle 2d", reads differently now than at an earlier time. `hasPageAgeTurned`: the same for a page of several sessions. A new age or a new way to read one goes in its list. `currentUntil`: until when a view or a step list says what a new build would. A new time after which the Status page reads differently goes in `limitsOf`. |
