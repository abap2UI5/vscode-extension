# What the extension does

The short list is in the [README](../README.md); this page is the long one.
The manual with pictures of every feature is on the documentation site:
[abap2UI5 for VS Code](https://abap2ui5.github.io/docs/advanced/vscode.html).

## The abap2UI5 activity bar (desktop)

- **Try a Local Example** selects Local (transpiled) and opens the bundled
  starter class in extension storage. The first build needs a trusted
  workspace, Node, npm, Git and network access. Edits survive a restart.
  **Select System** switches back to SAP.
- **Live Preview (No System)** starts rendering after a 400 ms pause in
  typing. Rendering itself takes longer. Pick a device or compare all three.
  The panel keeps the last successful image when a render fails. **Edit
  Preview Data** opens the mock JSON or generates a skeleton. Live Preview
  follows valid JSON edits before you save. Use F9 to execute event handlers.
- **Install Render Gate** supplies the local renderer for clickable ABAP
  previews. Select a control to reveal its builder call, or move the cursor
  in the source to highlight it. Explicit IDs give the most reliable matches.
  Repeated controls without IDs use type and order when counts match. A
  custom checker without geometry support still produces ordinary pictures.
- **Explore UI5 Controls** searches the bundled API, flags controls newer
  than the active UI5 target and offers API docs, preview and ABAP insertion.
  Place the cursor just before the closing parenthesis in a builder chain.
  Some controls need a specific parent, binding or library to render.
- **Compare Class with Server** lists all parts before a push, including
  server-only files that will be kept. Choose a row to open its diff and Esc
  to leave the picker. Push separately when ready. The confirmation names
  the client when present in the launch URL. A failed save stops the push.
  After acquiring the lock the extension checks the source again. A partial
  write is reported with the confirmed parts. Review the system before retrying.
- **Roundtrips** lists the embedded app's recent events. Select one to
  inspect the request, response, model diff or view instructions versus the
  previous response in the same draft chain. The view comparison shows the
  protocol payload, which can be a delta. Replay keeps its confirmation.
  Bodies can contain business data. The history is held in memory only.

## Features

- **F9 runs the app** next to the source, and the cursor stays where it was.
  **Ctrl+F3** in a class opened from the system activates it through the
  *ABAP remote filesystem* extension and reloads the preview — activations
  done any other way (Eclipse, SE80) are noticed on the server too.
  In an app class **on disk** (an abapGit checkout, the layout app-template
  creates) Ctrl+F3 runs **Push and Activate** instead: the class and its local
  includes (`.clas.locals_def.abap`, `.clas.locals_imp.abap`,
  `.clas.testclasses.abap`) are written to the system over ADT - locked,
  written where they differ, unlocked, activated - and the preview reloads.
  The class must already exist on the system. For a class that is not an app
  (a helper, an exception) run *Push and Activate* from the Command Palette.
  You are asked before the first
  push of a class to a system in this window, shown a diff when the server changed since your
  last push or F9, and asked for a transport request when the system wants
  one; production systems and Restricted Mode are refused. Activation errors
  land in the Problems view on their line, in the file they belong to.
- **The preview is more than a browser tab**: device widths, themes and
  languages; runtime errors forwarded into the editor; a click-the-control →
  jump-to-the-builder-call inspector; the live JSON model; a traffic log with
  roundtrip timings; headless screenshots; and a pin that carries the model
  across a reload.
- **Static view checks while you type** — the linter's property gate in
  process, the abap2UI5 rules with it, the render gate on demand. Quick fixes,
  waivers that CI honours, and a findings view grouping the repository's
  findings by rule. An open `abaplint.jsonc` whose abap2UI5 pin is below the
  release the bundled linter assumes gets a warning on its `branch` line.
  When the project's own linter (installed in `node_modules`, declared in
  `package.json`, or named in a `.github/workflows/*.yml`) is another
  release than the one the editor bundles, one notice says so - CI may then
  report other findings than the editor. Where the checker cannot read a
  value or call of the view (a method result, a value filled at runtime),
  the rules do not judge it: with a linter release that places these, each
  is marked `abap2UI5(unread)` as an Information entry and counted apart in
  the status bar (`abap2ui5.viewCheck.showUnread`), and *Show Reconstructed
  XML View* lists what it dropped at the end of the view.

  ![A builder chain in the editor: the unknown property maxLenght on an Input is underlined in red, an obsolete _bind_edit( ) call in yellow, and the Quick Fix menu lists the fix for the obsolete binder next to the suppress and turn-off entries for both rules](../media/readme/view-check-quick-fix.png)
- **The whole UI5 API in completion and hover**, plus the binding paths your
  class's model actually has, and the `client->` API with its ABAP signature.
- **Write the view faster**: Format Document repairs a chain's indentation,
  Emmet-style abbreviations expand into one, Extract to View Method splits a
  long one, *Convert XML View to Builder Chain* turns a demo kit sample
  into ABAP, and the *Control Properties* view edits the attributes of the
  control under the cursor. It also binds a property to a public attribute
  of the class (only attributes whose type fits are offered, written as
  `client->_bind( … )`), wires an event to a new handler
  (`client->_event( … )` plus the `WHEN` branch in the class's
  `CASE client->get_event( )`), and adds a child control to one of the
  control's aggregations in the chain's house layout. What it offers follows
  the UI5 floor the view check uses: properties, events and controls newer
  than `viewCheck.minUi5` are shown greyed out with their `@since`.

  ![The Control Properties view beside a builder chain: with the cursor on the StepInput tag( ) call, the view lists the control's value, min, max and width attributes for editing and offers a field to add another property](../media/readme/control-properties.png)
- **See the view without a system** — *Preview View (No System)* renders what
  the class builds, with a device matrix and a compare-with-HEAD mode.

  ![Preview View (No System) beside the class source: the same view rendered by the render gate at 390x844 and at 1280x900, with the SAP Horizon theme and a model derived from the class](../media/readme/preview-device-matrix.png)
- **Run the app without a system** — pick *Local (transpiled)* in *Select
  System* and F9 transpiles the workspace's classes and runs them on this
  machine, in the same preview: events, the inspector, the live model and
  the traffic log work as against a system
  ([details](running-without-a-system.md)).
- **Debug the app without a system** — *Debug App (No System)*, or F5 with
  the launch configuration of that name, runs the app on *Local
  (transpiled)* and stops at breakpoints in your classes: stepping, the call
  stack, variables, watches
  ([details](running-without-a-system.md#debugging-an-app-without-a-system)).
- **Test without a system** — *Run Unit Tests (No System)* runs the app's
  ABAP Unit tests in the transpiled abap2UI5 backend through
  [mcp-server](https://github.com/abap2UI5/mcp-server)'s `abap2ui5-unit`, in
  a terminal, for one class or the whole `src/`: the editor's counterpart of
  `npm run test:unit` in a project from app-template. The same tests are
  listed in the Testing view, per test class and method, with each result on
  its method.
- **Migrate a classic report** — *Migrate Classic Report to abap2UI5* turns a
  `*.prog.abap` into an [abap-cloud-gui](https://github.com/abap2UI5-addons/abap-cloud-gui)
  report class with its converter report2UI5, opens the class beside its
  migration report and puts every statement it refuses into Problems
  ([details](migrating-a-report.md)).
- **Navigate an app**: the view hierarchy in the Outline pane, Go to Definition
  between an event and its `WHEN`, F2 renaming every literal an app is wired
  together with, Find All References (Shift+F12) listing the same places, and
  a navigation map of the workspace's apps.
- **Start an app you do not have open**: *Run an App from the System*
  searches the classes of the active system by name, *Run a Recently Launched
  App* lists this window's, *Toggle Favorite App* keeps one in the
  Development view.
- **See it at the line**: above an app class, *Run*, *Activate & reload*,
  *Check views* and *Autofix n findings* (`abap2ui5.codeLens`); at the end
  of a line, the finding (`abap2ui5.inlineFindings`), the UI5 version a
  control arrived in (`abap2ui5.inlineSince`), its deprecation
  (`abap2ui5.inlineDeprecated`) and what a public attribute adds to every
  roundtrip (`abap2ui5.inlineRoundtripCost`).
- **Snippets**: type `z2ui5` in an ABAP file - `z2ui5app` is a whole app
  class, `z2ui5table`, `z2ui5popup`, `z2ui5navto` or `z2ui5toast` a part of
  one, `z2ui5test` a test class for the `.clas.testclasses.abap` include.
- **Examples**: *Show Examples for This Control* finds the sample apps that
  use the control under the cursor - in your checkouts under
  `abap2ui5.mcp.reposRoot`, else in the catalogues on GitHub.
- **Change the running app's data**: the `{ }` button in the preview toolbar
  shows its model. *Apply the Model Document to the Running App* opens an
  editable copy of it; run on that copy, it puts your values into the app.
- **Adopt the check in an existing project**: the repository's
  `abap2ui5lint.jsonc` decides what the editor and CI report, with completion
  and validation while you edit it. *Rebuild the View-Check Baseline* records
  today's findings in the `baseline` file it names, or in
  `abap2ui5lint-baseline.json` beside it, so that only new ones are reported.
- **Open a class from a link**: `vscode://abap2ui5.abap2ui5/open?code=…`
  or `?src=<raw GitHub URL>` opens the class unsaved, ready for F9 - the
  link the browser tools' *Export ▾ Open in… ▸ VS Code* writes.
- **And back to the browser tools**: *Open in Browser Playground* and *Open
  in Layout Editor* (editor title `…` menu and the editor's abap2UI5
  context menu on a `.clas.abap`, desktop and vscode.dev) open the class in
  the [playground](https://abap2ui5.github.io/browser-playground/) - with
  its `locals_def` / `locals_imp` / `testclasses` includes beside it - or
  the [layout editor](https://abap2ui5.github.io/browser-layout-editor/);
  *Copy Share Link* puts the playground link in the clipboard. The source
  travels in the link itself, in the playground's share format (`#2…`;
  `#playground=2…` for the layout editor): read in the browser, sent to no
  server, but it ends up in the browser's history, so the first open asks
  (`abap2ui5.browserTools.confirm`, user settings only). A link longer than
  32,000 characters is never cut: when GitHub serves the class exactly as it
  is in the editor (pushed, public, unchanged), the tool fetches it from
  there (`?src=<raw URL>`, the class alone), otherwise the command says
  why and stops. On Windows, a link over 2,000 characters is offered for the
  clipboard first, because the shell may not hand it to the browser.
- **Templates**: *New App from Template* is a gallery of linter-clean
  skeletons; *New Project from Template* writes a whole
  [app-template](https://github.com/abap2UI5/app-template) project - the
  same files `npm create abap2ui5-app` writes: the gates, `AGENTS.md` with
  the essentials of building an app, the complete app-building guide as
  `.claude/skills/build-an-app/references/building-apps.md`, the four
  skills, and `npm run doctor` / `npm run add-addon`.
- **For AI agents**: the
  [abap2UI5 MCP server](https://github.com/abap2UI5/mcp-server) registered for
  every MCP client in the window, plus a second, in-extension server holding
  what only the extension has — the configured systems, the credentials and the
  proxy (`list_systems`, `search_apps`, `run_app_on_system`), and, once you
  allow it, the [app tools](agents.md#agent-app-tools-on-the-system) that let an agent
  operate an app on the system through its JSON protocol. *Add Agent Setup
  to Workspace* makes an existing project agent-ready: app-template's
  `AGENTS.md` and `docs/project.md`, `CLAUDE.md`, the four skills with their
  references (the app-building guide is one of them), `.mcp.json`, the two
  gates, `check.yml` and the scripts it and `npm run doctor` /
  `npm run add-addon` run, from the bundled snapshot - nothing overwritten,
  `package.json` and `.gitignore` merged, the gates pointed at your
  `STARTING_FOLDER`, the same files as
  `npm create abap2ui5-app@latest -- --agent-setup`. The setup for
  every agent, the Claude Code plugin among them, is on the
  [AI page](https://abap2ui5.github.io/docs/get_started/ai.html) of the
  documentation.
  The editor's own chat gets three read-only tools on top, `#abap2ui5Findings`,
  `#abap2ui5View` and `#abap2ui5Model`
  ([details](agents.md#chat-tools-in-the-editor)).
- **Report a problem**: *Copy Diagnostics for a Bug Report* collects the
  versions, the settings and the recent log, with host names and credentials
  removed.
- **Works in the browser** — vscode.dev, github.dev and browser-based SAP
  Business Application Studio get the language half.
