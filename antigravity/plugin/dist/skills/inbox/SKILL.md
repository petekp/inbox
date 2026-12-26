---
name: inbox
description: Opens Inbox, in the side pane of the Antigravity app or beside agy in the Herdr app. The user runs it by typing /inbox. Never activate it yourself.
---

The user sent `/inbox` to open Inbox.

If the MCP server `inbox_inbox` lists the tool `open_inbox`, you are in the Antigravity app. Call the tool once, through `call_mcp_tool` (ServerName `inbox_inbox`, ToolName `open_inbox`, no arguments). It opens Inbox in the side pane. Then reply with one line that says Inbox is open. If the call fails, reply with one line instead: the user can open Inbox from the side pane, with +, then Plugins, then Inbox.

If the server does not list `open_inbox`, call no tool, and do not say that Inbox opened. Reply with one line: in the Antigravity app, Inbox is in the side pane under +, then Plugins. In a terminal, the user can type `/inbox` to open Inbox beside agy in the Herdr app.
