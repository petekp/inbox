# Releasing: the Antigravity.app live pass

Part of [Releasing](release.md), step 4. In `Antigravity.app`, Inbox shows in the app's own side pane. In the `agy` CLI it shows in the Herdr app, and its rows are in [release.md](release.md#4-run-the-live-pass-in-each-look).

Install the plugin as [antigravity/README.md](../antigravity/README.md) says, on the test machine. Sign in to the app and to `agy`, since Inbox's own model calls run through `agy acp`. Note both versions. Work in new conversations set to "This computer". Hide the app's sidebar before a capture, since it can list conversations from the account's other machines.

Run the Install, Open and Opens by itself rows first. Then run the Question, Task, Finding, Reply while closing, Status, Collapse, Empty tabs, PR order, Tabs, PRs, Resume and Agent replies rows of [release.md](release.md#4-run-the-live-pass-in-each-look), and the rows below. Pick the tab before each check, and read each capture.

| Check | Do | Expect |
| --- | --- | --- |
| Install and update | Install the previous release and use it in a conversation with an open question. Then install the build under test over it, and restart the app. | The open question is still there, and the agent can record another. The app lists Inbox once under **+**, then Plugins. |
| Open | Open Inbox from **+**, then Plugins. Quit the app, start it again, and return to the conversation. | The pane shows the conversation's rows. The app does not bring the Inbox tab back after a restart, and opening it again shows the same rows. |
| Opens by itself | In a new conversation with the pane closed, have the agent record a finding, then a question. Type in the message box while it works. Close the pane, and have it record a second question. | The finding opens nothing. The first question opens Inbox, and the typing stays in the message box. The second question opens nothing. |
| Two conversations | Start two conversations, and have each record its first question within a few seconds of the other. | Each opens Inbox with its own question, and neither shows the other's. |
| `/inbox` | With the pane closed, type `/inbox` and press Enter twice. Do it again after closing the pane. Send it once more and press Stop at once, then send an ordinary message. | Each time, the agent calls `open_inbox` once, the pane opens, and the reply is one line. Asks, Finds and Status stay as they were. After Stop, no row stays queued, and the ordinary message gets its reply. |
| Presses | On open rows, press an answer, Explain, Discuss, Fix, Done, Dismiss and File issue. Press Undo after Done and after Dismiss, and Cancel after an answer and after File issue. | Each press shows its result on its row at once. The agent gets one message for each press that sends, and none after Cancel. Undo brings the row back. |
| Typed reply | Press Reply, type, and press Send. Open it again, type, switch tabs and return. | The agent gets the reply as your message. The draft is still there after the switch. |
| Press during a turn | While the agent works, press an answer. Do it again while a subagent runs. | The row reads "Queued", and the message goes out once, after the turn ends. |
| Background command | Have the agent start a command that runs for minutes in the background and reply. Then press Explain on a row. | The message goes out at once, the row shows its result, and Status updates before the command ends. |
| Cancelled turn | Stop a turn with the app's stop button. Then press an answer. | The running mark stops, and the answer reaches the agent. |
| Permission prompt | Have the agent run a command that needs permission. Deny it, then allow another. | Asks shows no row for the prompt, since no hook runs for one. The turn goes on or ends as the choice says, and no press stays queued after it. |
| Question dialog | Have the agent ask through the app's own question dialog. Answer it. Then have it ask again and press Skip, and a third time and stop the turn with the dialog open. | While a dialog is open, Asks shows its question, with no buttons. The row goes when the dialog closes. An answered question does not stay open. A skipped one becomes an Asks row with its choices. |
| Subagent | Have the agent start a subagent that records a finding. | The row shows in the conversation, and the subagent gets no session of its own. |
| Fork | Fork a conversation that has an open question, and open Inbox in the fork. Answer the question there. Then fork the parent a second time and send that fork a message first. | Both forks show the question before anything else is asked. The answer closes it only in the first fork. A fork from an earlier reply starts empty. |
| Compaction | Send `/compact` with a question open, then ask the agent what is open. | The question stays, and the agent names it. |
| Close the pane | Press an answer, and close the Inbox tab with its × before the message goes out. Repeat, and hide the side pane instead. | After ×, the row reads "Not sent: The Inbox pane is closed." and offers Try again when the pane opens. A hidden pane still sends. |
| Quit the app | Press an answer and quit the app during Undo. Start it again and open the conversation. | The message was not sent, and the row says so. |
| Leave the conversation | Press an answer and open another conversation at once. | The answer reaches the conversation it was pressed in, and no other. |
| Two windows | Open one conversation in two windows and press an answer in one. | The agent gets it once, and both panes show the same result. |
| Theme and width | Look at each tab in the light and the dark theme, with a wide pane and with the narrowest one. | No text is cut off. At the narrow width the tabs show symbols with their counts. |
