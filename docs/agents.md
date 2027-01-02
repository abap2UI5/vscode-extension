# AI agents

What an agent can do through the extension, and what it is asked before.
The setup for every agent is on the
[AI page](https://abap2ui5.github.io/docs/get_started/ai.html) of the documentation.

## The two MCP servers

Both are registered for every MCP client in the window and appear in `MCP:
List Servers`; *Show MCP Status* says what is running.

- **abap2UI5** (`abap2ui5.mcp.enabled`) is the
  [abap2UI5 MCP server](https://github.com/abap2UI5/mcp-server): looking up
  the API and samples, checking a view, building and running an app in a
  sandbox, without an SAP system. It is started with `npx`, so it needs
  Node.js.
- **abap2UI5 System** (`abap2ui5.mcp.system`) is part of the extension and
  works with your configured systems and your stored logon. An agent can use
  these tools without further permission:

| Tool | What it does |
| --- | --- |
| `list_systems` | The configured systems and which one is active. No system contact. |
| `search_apps` | Class names on the active system that start with `query` (ADT quick search, at most 50). |
| `run_app_on_system` | Starts a class on the active system in headless Chromium and returns a screenshot. That runs the app's start code there, so it is refused on a production system. Needs *Install Render Gate*. |
| `check_view_source` | The editor's view check over source the agent passes in, with your VS Code settings. No system contact. |
| `get_traffic` | The recent lines of the traffic log: path, status and time of each request, no bodies. |

Everything that operates an app or writes code is in the next two sections
and off until you allow it.

## Chat tools in the editor

The editor's own chat (Copilot and others) gets three read-only tools for
what only this window knows. Name them in a prompt with `#`, or let the agent
pick them; `abap2ui5.chatTools` switches them off.

| Tool | What it answers |
| --- | --- |
| `#abap2ui5Findings` | The view check's findings of the active file, as the Problems panel shows them |
| `#abap2ui5View` | The XML view the active app class builds, reconstructed from its source |
| `#abap2ui5Model` | The live JSON model of the app in the preview (desktop only). It can hold business data. |

## Agent app tools on the system

The **abap2UI5 System** MCP server offers four tools that operate an
abap2UI5 app *semantically* on the active SAP system: an agent fills fields by
model path or label and fires events by name, over the same JSON protocol the
browser frontend speaks - no browser, no CSS selector, no screenshot. Every
answer is an **agent snapshot v1**: the fields with their values and whether
they are editable, the actions with their arguments, the tables, the
messages, some static text.

| Tool | What it does |
| --- | --- |
| `app_list` | Class names on the system, from the ADT quick search (`filter`: the start of the name, `*` as wildcard, default `Z`; at most 50). A name search: whether a class implements `z2ui5_if_app` is not checked. |
| `app_start` | Starts `app` and answers with its snapshot; optional `values` become pending edits, `max_rows` sizes the tables (default 20, max 200). |
| `app_describe` | The current snapshot of a `session`, from memory - nothing is sent. |
| `app_act` | Fills `values` and fires `event` (a name or an action id) with `args`/`row`, then answers with the new snapshot. Without `event` the values stay pending, as typing does in the browser. |

They are the same tools, with the same input, snapshot and refusals, as the
sandbox tools of the [abap2UI5 MCP server](https://github.com/abap2UI5/mcp-server)
(see its [`docs/agent-snapshot.md`](https://github.com/abap2UI5/mcp-server/blob/44404229f95d4d7568cc041d448b5f91d994736e/docs/agent-snapshot.md), at the vendored commit):
an event that is not on the screen, a field that is not editable, a choice
outside its values is refused with what *is* allowed, and nothing is sent.
The code behind the snapshot is that server's own, vendored into
`src/vendor/agent/` (see [Development](../CONTRIBUTING.md#development)). What differs on a
real system:

- **They act for real, as the configured user.** An event may save, post or
  delete data. So the tools answer only while
  `abap2ui5.agent.enableAppTools` is on - off by default, and settable in your
  User settings only, never by a workspace. While it is off they stay listed
  and answer with how to switch them on, without contacting the system.
- **Every acting step asks you first.** While
  `abap2ui5.agent.confirmActions` is on (the default; User settings only,
  too), each event `app_act` fires and the first `app_start` of a class
  opens a dialog that names the system, the class, the event, its arguments
  and the values sent with it: *Allow*, *Allow for This Session* (that class
  on that system, until the window closes) or *Deny*. Deny - or no answer
  within two minutes - tells the agent that you declined, and nothing is
  sent.
- **The active system.** Like `run_app_on_system` they work on the system
  *Select System* made active, through the auth proxy (the credentials stay
  there; the requests show in the traffic log). The optional `system`
  argument of `app_list`/`app_start` must name that system - the tools never
  switch. A session remembers its system, and `app_act` refuses it while
  another system is active.
- **The launch URL** must carry the class as a query parameter
  (`…/sap/bc/z2ui5?app_start={class}&sap-client=100`): the tools post to that
  endpoint without the class, as the browser posts to its own page. They
  handle what a browser would - a CSRF token layer in front of the system, a
  stateful session's `sap-contextid`, the system's cookies.
- `app_start` also accepts a namespaced class (`/ns/cl_app`).

## Agent back channel: activation, push, unit tests

An agent that writes code in the repository needs to hear what the system
and the tests say about it, so it can fix the code itself. The **abap2UI5
System** MCP server offers three tools for that:

| Tool | What it does |
| --- | --- |
| `get_activation_result` | The last Push and Activate outcome per class in this window - yours (Ctrl+F3) or an agent's: system, time, `success`, the files written, the transport request, and every activation message with `severity`, `text`, the workspace-relative `file`, `line` and `column` - exactly what the Problems view shows. `class` narrows it to one class. Read-only; kept in memory for the window only. An activation in another ABAP tool is not seen. |
| `push_and_activate` | Pushes the class file(s) named in `files` (one file per class, any of its abapGit files) to the active system and activates them, and answers per class with the same record - or why it was refused or declined. |
| `run_workspace_unit_tests` | Runs the ABAP Unit tests of one class (`file`) or of every class under the folder's `src/`, without a system, through the runner the Testing view uses, and answers per test method with `status` (passed, failed, errored, skipped), `message` (`expected`/`actual` of a failed `assert_equals`), `file` and `line`. |

- **`push_and_activate` is your Push and Activate, questions included.** It
  runs the same steps as Ctrl+F3, and every question goes to **you** in a
  dialog, never to the agent: the first push of a class to a system, every
  later push while `abap2ui5.agent.confirmActions` is on (*Allow*, *Allow
  for This Session* - that class on that system - or *Deny*), a push over a
  change made on the server since you last pushed or ran the class (with
  the diff on offer), and the transport request when the system wants one.
  No answer within two minutes counts as declined, and nothing is sent.
- **It is off until you allow it**: `abap2ui5.agent.enablePush`, User
  settings only - allowing the app tools (`abap2ui5.agent.enableAppTools`)
  does not allow an agent to write code. While it is off the tool stays
  listed and answers with how to switch it on.
- **What is refused before anything is asked or sent:** Restricted Mode, a
  system whose profile (or any profile on the same host) says
  `"role": "production"`, a file outside the workspace folders, and a class
  that has unsaved changes in the editor - the tool pushes what is on disk.
  It pushes to the active system and never switches; an untrusted
  certificate is a refusal that names F9 and *Check System Connection*, as
  for the other MCP tools.
- The activation messages of an agent's push appear in Problems like your
  own, and a running preview of the class reloads after the activation.
- **The unit tests run on this machine**: the repository's classes are
  transpiled and executed (mcp-server's `abap2ui5-unit`, see *Run Unit
  Tests (No System)*), so the tool is refused in Restricted Mode. It needs
  no further setting. The runner stops at the first failure - the methods
  after it are reported as skipped, not passed - and reports no source
  line, so `line` is the test method's declaration (`lineFrom` says which).
  The first run clones and builds the framework and can take minutes.
- The tool is not called `run_unit_tests`: the abap2UI5 MCP server in the
  same window has a tool of that name for its sandbox.

Nothing of this has been run against a real SAP system: the push is tested
against the ADT request and answer shapes of the open-source ADT client
abap-adt-api.
