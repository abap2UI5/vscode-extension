# Changelog

## 0.34.0

### New

- Open the **abap2UI5** activity bar for app actions, favorites, workspace
  apps, quality checks and roundtrip history. Try the local starter without SAP.
- **Live Preview (No System)** follows edits and offers device sizes,
  mock data and navigation between rendered controls and ABAP. The running
  app also highlights controls as the cursor moves. **Explore UI5 Controls**
  offers version hints, previews, links and builder calls.
- **Debug an app without a system.** *abap2UI5: Debug App (No System)* (or
  F5 with the new "Debug App (No System)" launch configuration) runs the
  app in the active editor on the **Local (transpiled)** backend and stops
  at breakpoints in your classes: conditional breakpoints, step over / into
  / out, the call stack, locals, `me` and the system fields with structures
  and tables to open, watches, changing a value, and a stop at
  `RAISE EXCEPTION`. It is the browser playground's debugger, run on your
  machine; only the workspace's own classes are stepped, never abap2UI5
  itself, and never a real system. Desktop only. The first debug start
  installs `@abaplint/core` next to the local runtime once.
- **Open in Browser Playground, Open in Layout Editor, Copy Share Link.** The
  browser tools could hand a class to VS Code, but VS Code could not hand it
  back. Three new commands on a `.clas.abap` (editor title `…` menu, the
  editor's abap2UI5 context menu, the palette - on the desktop and on
  vscode.dev) open the class in the abap2UI5 playground (with its local
  classes, local types and unit tests beside it) or in the layout editor, or
  copy the playground's share link. The source travels inside the link, in
  the format the tools' own share links use: it is read in your browser and
  sent to no server, but it lands in the browser's history - so the first
  open asks, and *Open, Don't Ask Again* turns the question off
  (`abap2ui5.browserTools.confirm`, which a workspace cannot change). A class
  too long for a link (over 32,000 characters of link) is never cut: when
  GitHub serves it exactly as it is in the editor, the tool fetches it from
  GitHub instead; otherwise the command tells you why it cannot.
  A namespaced class opens in the layout editor only - the playground runs
  classes with a plain name.
- **The Control Properties view binds, wires and adds children.** Next to a
  property, the chain-link button offers the class's public attributes
  whose type fits it - a boolean property only `abap_bool`-like ones, a
  number property numeric ones, an aggregation tables - and writes
  `client->_bind( … )` (never the removed `_bind_edit( )`); the same picker
  switches a binding to another attribute or turns it back into a literal.
  An attribute whose type cannot be resolved (a data element, `LIKE`) is
  listed but not offered. *Add handler…* next to an event asks for the event
  name (the control's id and the event, upper case, by default), writes
  `client->_event( … )` and adds the `WHEN` branch to the class's
  `CASE client->get_event( )`, as the quick fix for an unhandled event does.
  *Add child* puts a control into one of the control's aggregations - the
  default one first, the controls the aggregation's type takes from the
  libraries the view declares - at the end of that aggregation, in the
  chain's house layout. It refuses, with the reason, a chain with comments
  in it and a statement whose variable the method goes on using.
- **An agent hears back what happened on the system and in the tests.**
  The abap2UI5 System MCP server has three new tools:
  - `get_activation_result` tells an agent the last Push and Activate
    outcome per class in this window - whether you pressed Ctrl+F3 or the
    agent pushed: system, time, success, and every activation message with
    its severity, text, file and line, exactly what the Problems view
    shows. It only reads.
  - `push_and_activate` lets an agent push class files on disk to the
    active system and activate them - the same Push and Activate as
    Ctrl+F3, with the same questions put to **you**: the first push of a
    class to a system, every later push while
    `abap2ui5.agent.confirmActions` is on (Allow / Allow for This Session /
    Deny), a push over a change made on the server since, and the transport
    request. No answer within two minutes declines. Refused on a production
    system, in Restricted Mode and while the class has unsaved changes in
    the editor. Off until you turn on the new setting
    `abap2ui5.agent.enablePush` (User settings only). The activation
    messages of an agent's push appear in Problems as well.
  - `run_workspace_unit_tests` runs the ABAP Unit tests of one class or of
    the whole `src/` without a system - the runner the Testing view uses -
    and answers per test method with its status, message, file and line.
    Refused in Restricted Mode.
- `*.abap` files are ABAP without another extension installed: the gates,
  F9 and the snippets work on a fresh install. Syntax colors still come
  from an ABAP language extension.
- Without an ABAP language extension, the first ABAP file of a window gets
  one notice that syntax colors need one, with the extension to install and
  *Don't Show Again*.
- **A notice when the project's linter differs from the editor's.** When the
  linter installed in the project, the range in its `package.json` or the
  version a workflow runs is another release than the one the extension
  bundles, you are told once per workspace - the editor and CI may then
  report different findings. *Don't Show Again* remembers it for the
  workspace.
- **What the view checker could not read is shown.** A value or call the
  linter cannot resolve is dropped from the view the rules judge; with a
  linter release that places these, each is marked as an Information entry
  (`abap2UI5(unread)`: "not checked") and counted apart in the status bar.
  Switch it off with `abap2ui5.viewCheck.showUnread`. *Show Reconstructed XML
  View* lists what was dropped at the end of the view - already with the
  bundled linter.
- **The release-gated rules know which abap2UI5 the system runs.** After a
  launch or a passed *Check System Connection*, the extension reads the
  system's abap2UI5 release (the `version` constant of `z2ui5_if_app`, over
  ADT) in the background, shows it next to the UI5 version in the status bar
  and checks `abap2ui5-api-too-new` and `removed-api` against it. A
  repository's `abap2ui5lint.jsonc` that sets `abap2ui5` still wins, as in
  CI - the output log says which value applied. Before, these rules stayed
  silent in the editor even when the config set the release.
- **Completion and hover know aggregations as elements.** Inside a Page,
  `headerContent`, `content` and the others are offered, in XML views and in
  the builder, and enum values complete inside `COND` and `SWITCH` results.
- The App Navigation Map follows an app handed over in a variable
  (`nav_app_call( lo_next )`), no longer stacks a menu with the apps that
  navigate back to it, and works from the keyboard.

### Changed

- One **Apps** view and the **Findings** view live in the abap2UI5 activity
  bar; the Explorer no longer carries a second copy of the apps.
- The settings are grouped - Systems, Running an App, View Check, Editor,
  AI Agents, Tools - in the Settings editor's table of contents.
  Descriptions are a few lines each; the full text moved to
  [docs/settings.md](docs/settings.md), linked from every setting.
- A window that only opened some XML file (a `pom.xml`, a project file) no
  longer loads the extension's main bundle. It loads when an ABAP source or
  a view opens, the workspace contains one, or a command, view, link, debug
  session or chat tool of the extension is used. The abap2UI5 MCP server is
  offered either way.
- Compare all class parts before pushing. Failed saves stop the push,
  unavailable conflict checks require a decision when a baseline exists,
  and a second read under lock catches intervening edits. Failed transfers
  list confirmed writes.
- The first **Push and Activate** of a class says it is a preview feature.
  [docs/verification.md](docs/verification.md) lists what has not been
  confirmed on a real system yet - reports of what worked are welcome.
- **New Project from Template** and **Add Agent Setup** hand out
  app-template's current files.
- The README is short; the reference - features, systems and logon, agents,
  commands, settings - is in [docs/](docs/README.md).
- **The agent app tools follow abap2UI5's removal of windowed tables.**
  abap2UI5 removed `window_bind_tab( )` after 1.152.0, and the agent client
  the extension takes from the abap2UI5 MCP server dropped it with it - now
  vendored at that server's current main. `app_act` no longer takes
  `window` and refuses a call that still sends it (nothing is sent), and a
  table's snapshot carries no `total` and no `window`: it is the rows the
  model holds. A system on abap2UI5 1.149.0 to 1.152.0 keeps working - its
  windowed tables show the rows the response carried. The README's link to
  the snapshot contract now names the commit the extension actually runs.
- **The abap2UI5 MCP server starts in your project.** Its `validate_view` and
  `fix_view` tools judge a source by the project's `abap2ui5lint.jsonc`; when
  an agent did not name the project, the server could pick up another
  repository's config, or none. It is now started in the first workspace
  folder, so it reads the config of the project you have open - in a
  trusted workspace. In Restricted Mode it starts outside the folder: `npx`
  would take the package from the folder's own `node_modules`.
- **The Control Properties view follows your UI5 floor.** Properties,
  events, aggregations and controls newer than the release the view check
  compares against (`viewCheck.minUi5`, the active system's profile, or the
  repository's `abap2ui5lint.jsonc`) are shown greyed out with their
  `@since` instead of being offered.

### Fixed

- **The embedded app preview loads again.** In 0.33.0 a syntax error in the
  page's script kept the app from loading and the toolbar from responding.
- **A system added in VS Code goes where your systems are.** With
  `abap2ui5.systems` in the workspace settings, *Select System* > *Add a
  system* and *Set Launch URL* wrote to your user settings instead: your own
  list was replaced by a copy of the workspace's, the new system was not in
  effect, and the next F9 went to the first system of the workspace's list
  while the message named the new one.
- **The results of *Check Workspace* stay while you walk through them.**
  Every file you left took its problems out of the Problems panel and the
  Findings view, though nothing was fixed. They now stay until the file is
  fixed, checked again or deleted - on vscode.dev too.
- **A render error stays until the view changes.** With
  `abap2ui5.viewCheck.render` on, a re-check that was not a save (a changed
  class index, a baselined finding, a switch of system, *Check Workspace*)
  removed it, or threw away the render still under way.
- The Findings view no longer counts every finding twice while the
  reconstructed XML is open, *Extract View Method* and *Fix All* no longer
  report a change you discarded, the inline `@since` hints follow an edited
  `abap2ui5lint.jsonc` at once, and the logon commands say that the local
  backend needs no logon. The status bar no longer keeps a system's UI5
  version beside an app on the local backend.
- Local backend: after a build that failed, the next save rebuilds again
  (one build error used to end rebuild-on-save and Ctrl+F3 until the next
  F9), and the preview says that the build failed instead of "Rebuilding".
  F9 no longer saves unsaved files of a sibling folder whose name merely
  starts like the built one.
- *Open in Browser* on a local-backend app says that the local host serves
  the embedded preview only, instead of opening a "not found" page.
- The Development view shows the actions of an app that inherits
  `z2ui5_if_app` as soon as the class index knows it, and lists the app just
  started under Recent.
- Running a view preview command again leaves the preview panel in its
  editor group. An inspect click no longer lands in the read-only side of a
  diff, and the server side of *Compare Class with Server* keeps its text
  while the tab is open.
- **The `deprecatedAt` of a repository's `abap2ui5lint.jsonc` is honoured.**
  The linter and CI report what was deprecated between the UI5 floor and that
  release as `deprecated-after-target`; the editor ignored the key and never
  showed those findings. It now judges with the same horizon, and the output
  log names it next to the floor.
- **The inline `@since` hints use the same UI5 floor as the view check.**
  They compared against the VS Code setting (or the active system's
  profile) and ignored the `ui5` / `minUi5` of the repository's
  `abap2ui5lint.jsonc`, so a control the check and *Control Properties*
  called fine could still be marked as too new, and the other way round.
- On macOS, resolve linked build paths for debugger breakpoints and missing
  nested baseline directories. Local activation rebuilds the running backend.
- The auth proxy no longer gives up a roundtrip after two quiet minutes
  while the debugger holds it at a breakpoint.
- **Code-writing commands no longer produce code that is wrong.** *Extract to
  View Method* keeps later controls in their container when the method goes
  on using the chain's variable, hands the client over when the class does
  not store it, and refuses a section that reads a local variable. *Convert
  XML View to Builder Chain* sends a dialog fragment to `popup_display( )`
  and a popover to `popover_display( )`. *Control Properties* no longer
  writes a property a second time when the class sets it with `b =` or `t =`.
- **F2 and *Find All References* on an attribute leave other things of the
  same name alone** - a type, parameter, local variable, component or column
  (`DATA matnr TYPE matnr`, `VALUE #( name = name )`, `WHERE name = …`). The
  class did not compile afterwards. *Go to Definition* on a binding path
  lands on the attribute and on the field of its own row type.
- **Show Roundtrip shows what an event changed on current abap2UI5
  releases.** They send only the changed part of the model, and the diff said
  that nothing had changed.
- **The editor and CI read the same baseline.** `abap2ui5lint-baseline.json`
  beside the config counts without being named there. Adding to or rebuilding
  it keeps its `falsePositives` marks, works with a baseline in a subfolder
  and keeps the entries of files outside the open folder. On vscode.dev,
  `extends` is followed.
- *Check Workspace* waits for the classes its findings depend on, the
  findings of a deleted or renamed file leave the Problems panel at once,
  *Check Views* always says its result, and a class opened from a system
  follows the repository's `abap2ui5lint.jsonc` even when the system is the
  first workspace folder.
- Logon and systems: an OAuth logon renewed in one window is no longer thrown
  away by another, a second F9 during a browser logon opens no second
  browser, a mistyped SAP user can be corrected after cancelling the password
  prompt, renaming the active system in the settings keeps it active,
  repeated system names stay distinct, and the log names `abap2ui5.systems`
  entries that are skipped.
- Re-entered credentials, or the system switched to, are no longer refused
  because of a late answer to the previous logon.
- *Check System Connection* and the preview name the cause: a wrong
  passphrase or key of a client certificate, a system that asks for one, a
  system without TLS 1.2, an `http://` URL on an HTTPS port, a host that
  refuses on every address, and the reason on a compressed error page.
- Completion and hover: fields of a row are known inside lists bound with
  further `_bind( )` arguments, in string templates, as a composed `{path:
  …}` or below an element binding. Signature help names every parameter
  (`nav_app_leave` was missing `app`), one method's open containers no longer
  run on into the next, and accepting a control in front of another XML tag
  keeps that tag.
- A long commented-out block in a class no longer stalls the completion inside
  `_bind( )`, and the first view check of a large workspace no longer freezes
  the extensions for seconds.
- The Control Properties form keeps the focus after an edit, and shows the
  class's value again when an edit was not possible.
- A class's test include no longer puts its local test app into the Apps
  view, on the navigation map or under F9.
- The Testing view shows an assertion text of several lines in full, and a
  test class or method that exists twice no longer breaks it.
- Previewing a class that does not exist on the system yet no longer switches
  off the reload on activation for every other class.
- Ctrl+F3 and *Activate* are there for a class on disk in WSL, SSH and Dev
  Container windows too.
- Menus offer what works: no *Show Reconstructed XML View* on an XML file, and
  no desktop-only steps on the *Get started* page of vscode.dev.
- *Add Agent Setup* keeps CRLF line endings and leaves a file that is not
  UTF-8 alone (and says so). The chat tools accept a workspace-relative path,
  as their answers name files.
- Closing or reloading the window while the local backend is being built ends
  the build - it went on installing, beside the one the reloaded window
  started. A render gate install no longer counts as failed because an old
  file is still in use.
- A `files` glob with braces in `abaplint.jsonc` no longer hides the pinned
  abap2UI5 release, and an *open in VS Code* link with a broken escape says
  why it is refused.

### Security

- The agent tool `run_app_on_system` is refused on a system
  marked as production, like `app_start` - it used to load any class there
  without asking - and takes customer-namespace class names only.
- *Install Render Gate* holds the downloaded bundle to the
  SHA-256 this version of the extension records for it. Until now a first
  install ran whatever the release asset held that day.
- The question before an agent's event shows exactly what is sent. Values an
  agent sent while the dialog was open went out with the event although the
  dialog had not shown them; they are refused now. The dialog names the
  button that really fires, and an invalid `row` or an unknown argument is
  refused.
- A `launchUrlTemplate` on a host you marked as production, or that logs on
  without a password, keeps that role and logon.
- *Copy Diagnostics* also removes the hostname of a system that has no name
  of its own, and every open roundtrip tab is emptied when the proxy stops or
  the system changes.

## 0.33.0

- **The editor checks with linter 0.13.2** (was 0.11.3): every rule the
  linter gained since - among them `removed-api`, which names what replaced
  `_bind_edit( )`, `_event_client( )`, `custom_mapper` and the other names
  abap2UI5 1.151.0 and 1.152.0 removed, and `event-read-by-struct`.
- **A class on the frozen builder is judged as CI judges it.** The editor
  reported `frozen-view-builder` and nothing else; since linter 0.13 the
  source-side rules run over such a class too (line endings, obsolete
  calls, the lifecycle rules of an app class), and now the editor shows
  the same findings.
- **The client API and the new-project template follow abap2UI5 1.152.0**:
  the method list and signatures of `z2ui5_if_client`, and app-template's
  files with the framework pinned at 1.152.0.
- This release also ships 0.32.1 to 0.32.3 below, which were not published
  on their own.

## 0.32.3

- **An event whose answer was lost is no longer fired a second time
  unseen.** When an `app_act` event reached the system but its answer never
  arrived (a timeout, a dropped connection), the refusal read "nothing of
  this roundtrip was adopted", and agents sent the event again - on a draft
  that may already have run it. The refusal now says the event may have run,
  and the session takes no further event until `app_describe` resyncs it (or
  a fresh `app_start`); the next event is refused before the confirmation
  question, so the user is not asked about a step that would not be sent. A
  connection that was never made (refused, no such host) still says nothing
  reached the system. An `app_describe` that fails still ends the hold: the
  agent client lets the event through again as soon as `app_describe` is
  called, and the extension no longer refuses it on its own after a failed
  one.
- The agent client is re-vendored from abap2UI5/mcp-server
  ([53555b0](https://github.com/abap2UI5/mcp-server/commit/53555b020baf4f95e3fde0f3edc9afcee4a3c5e1)):
  besides the above, a row event's `$parameters` ternary is parsed in one
  linear pass (a long argument the system wrote blocked the extension host
  for seconds) and one over 4096 characters is asked for in `args`; a view
  nested deeper than 256 levels is cut and named under `unsupported` instead
  of overflowing the stack; a repeating `START_TIMER` stays an action of
  every later snapshot until `STOP_TIMER`; and abap2UI5-addons'
  `ScanInput` is described as the input field it is.
- **Release and bump workflows hold fewer secrets.** The publish job runs in
  the GitHub environment `release`, where `VSCE_PAT` and `OVSX_PAT` belong,
  and a release runs only from `main` or a `v*` tag - a dispatch from another
  branch fails before anything is built or tagged. The seven weekly bump
  workflows pass the shared one `BUMP_PR_TOKEN` by name instead of
  `secrets: inherit`, which handed a job that runs npm every secret of the
  repository. npm, the tests and the regeneration of a bump now run in a
  job with a read-only token; the change travels as a patch to a second job,
  the only one with write permissions and `BUMP_PR_TOKEN`, which opens the
  pull request and runs no npm.
- `@azure/identity` 4.14.1 and `@azure/msal-node` 7.2.3 in the lockfile
  (development only, through `@vscode/vsce`), past the high advisory of
  msal-node 6.x (GHSA-xcx6-jx8p-x3h5). msal-node 7 needs identity 4.14.1,
  so both move.

## 0.32.2

- **An agent can load the next rows of a windowed table on a real system.**
  The snapshot tells the agent to call `app_act { session, window: { table } }`
  for more rows, but the system's `app_act` did not take `window`: the call
  went out as a values-only act, nothing was loaded, and the agent asked
  again and again. `app_act` now takes `window` (`table`, and optionally
  `count`, `sort`, `filter`) and sends the window request. Since it runs the
  app's own event, it is asked about like an event (while
  `abap2ui5.agent.confirmActions` is on) and refused on a production system.
- **A window reload no longer leaves checker processes running.** The render
  gate and the view preview start npx, node and a headless Chromium in a
  process group of their own; a reload or a closed window while one was
  running left that tree behind. The extension now kills every such child,
  with everything it started, when it is deactivated.

## 0.32.1

- **The agent app tools work against abap2UI5 1.151.0 and later again.**
  abap2UI5 1.151.0 answers wire protocol 3 (`S_FRONT.VIEWS`, `NAV`,
  `ACTIONS` instead of the `S_ACTION` envelope), and the vendored agent
  client refused every such answer ("the backend answered protocol 3, this
  client speaks protocol 2"), so each `app_start` against a current system
  failed. The client is re-vendored from abap2UI5/mcp-server
  ([8a95a6a](https://github.com/abap2UI5/mcp-server/commit/8a95a6a61560d785a4a0b6688f1faa6b27e8fc49),
  release 1.3.0): it reads protocol 3 and still reads protocol 2, so a
  system on an older release keeps working. Against a protocol-3 backend a
  `START_TIMER` tick is marked as one, and a windowed table's "more rows",
  sort and filter requests follow the app-driven window of 1.151.0.
- The vendored client no longer waits for someone to remember it: a weekly
  workflow re-vendors it from mcp-server's main and opens a pull request
  once the tests pass with the new copy.

## 0.32.0

The bundled linter moves to v0.11.0 (by way of v0.10.0).

- **"New Project from Template" writes app-template's project, file for
  file.** [abap2UI5/app-template](https://github.com/abap2UI5/app-template)
  changed its layout: `AGENTS.md` is now the project's own part plus a
  generated block with the essentials of building an app (between two
  `guide-essentials` marker lines), the complete app-building guide is one
  file, `.claude/skills/build-an-app/references/building-apps.md`, each of
  the four skills is a short `SKILL.md` with its long sections under
  `references/`, the long project text is `docs/project.md`, and
  `npm run add-addon -- <repo>` registers an addon of abap2UI5-addons in
  `abaplint.jsonc` (`scripts/add-addon.mjs`, `scripts/addons.json`). A new
  project gets all of it. The command no longer writes a `package.json`, CI
  workflow and `AGENTS.md` of its own around values read out of the
  template's: it writes every file the template's `template.json` lists and
  applies the substitutions that description names - the class in the
  starter files and in `AGENTS.md` and `docs/project.md`, the repository
  name in `.abapgit.xml` and `package.json` - which is the project
  `npm create abap2ui5-app` produces, byte for byte, plus a `README.md`.
  What that changes for a new project: `package.json` keeps the template's
  `check:pin`, `doctor` and `add-addon` scripts (the files they run are
  written too), `check.yml` runs the pin check first like the template's,
  and the project starts with `npm ci` - the lockfile written beside the
  manifest fits it. The project's `README.md` and the closing message say
  so. A package description or repository name with `&`, `<`, `'` or `"` in
  it is escaped the way the template's own tools escape it.
- **"Add Agent Setup to Workspace" adds the split layout too.** The same
  snapshot's `agentSetup` now lists `docs/project.md`, the guide file, the
  skills' references, `scripts/add-addon.mjs` and `scripts/addons.json`, so
  an existing project gets them with `AGENTS.md` - the same files as
  `npm create abap2ui5-app@latest -- --agent-setup`. The next steps name the
  new landmarks: keep the block between the two `guide-essentials` marker
  lines, the whole guide is
  `.claude/skills/build-an-app/references/building-apps.md`.
- The app-template snapshot is regenerated, which also catches up with what
  the template had gained before this layout: the 7.02 downport check
  (`scripts/check-702.mjs`, `.github/abaplint/abap_702.jsonc`), the
  framework namespace rename (`.github/scripts/rename.mjs`) and its
  `.gitignore` entries. `npm run app-template` refuses a template whose
  `AGENTS.md` does not carry exactly one essentials block naming the guide
  file, whose `package.json` or `check.yml` runs something a project does
  not get, or whose substitutions find no text.
- **Linter 0.11.0: the same findings, a lighter checker.** The release moves
  each rule's description card out of the module that checks views, so the
  checks themselves, every rule id, finding, quick fix and config key are as
  in 0.10.0. *Install Render Gate* downloads the checker bundle of 0.11.0's
  release commit (`d771ca39fcd6`), which is published.
- **The agent app tools send a table edit behind a data reference as a row
  delta.** The vendored agent client (mcp-server `332a0b0`) now puts the edit
  of a cell bound through a data reference (`/MR_TAB/*/<row>/<field>`) on the
  `*` node as a `__delta`, as abap2UI5's frontend does since abap2UI5 #3026;
  shipped whole, a windowed table's edit was dropped by the backend.
- **The local backend drives mcp-server 1.2.0.** *Local (transpiled)* runs
  on `@abap2ui5/mcp-server@1.2.0` (was 1.1.0), the release that admits the
  linter's 0.11 line as its peer; app-template's starter app still starts
  and takes an event end to end.
- **New findings from linter 0.10.0.** The view check knows abap2UI5's newer
  names (the new `cs_event` constants, `HTMLFrame`) and gains seven rules:
  the errors `unknown-builder-method` (a method the view builder does not
  have) and `abap2ui5-api-too-new` (only with `abap2ui5` set in the
  repository's `abap2ui5lint.jsonc`), the warnings
  `enum-bound-to-conditional-field`, `enum-cond-without-else`,
  `escape-handler-as-string` and `nav-target-never-displays`, and the opt-in
  hint `xml-indentation`. `unknown-binding-path` and `unknown-model` now read
  every path of a composite value and of `parts: [...]`, and `malformed-xml`
  reports a bare `&`, an undeclared entity, an unquoted attribute value and a
  raw `<` in one. A config can start from a preset (`"extends":
  "abap2ui5:recommended"`).
- **The Popup template closes its dialog without a roundtrip.** The dialog
  has *OK*, handled in the `CASE` (it closes the popup and shows a toast),
  and *Cancel*, wired to `client->follow_up_action( val =
  client->cs_event-popup_close )`, which closes it in the browser. The old
  *Close* button went to the backend only to call `popup_destroy( )`, which
  the linter's `close-only-roundtrip` reports.
- **Install Render Gate works again for a build of this tree.** The linter
  published no checker bundle for the commit of its 0.9.0 release, so the
  download answered 404; the one for 0.10.0 is there.
- **Convert XML View to Builder Chain and the abbreviations write the house
  layout in full.** The chain is written by the linter's own chain writer
  now (`@abap2ui5/linter/chain-write`), the one the playground and the layout
  editor use: the `v =` column is aligned across a control's attributes, a
  blank line opens the content of a control that has attributes and a run of
  `tag( )`s (none after an `end( )` any more), and a value too long for one
  line hangs its `&&` pieces under the first. The calls and their arguments
  are what they were.
- **The screenshot finds Playwright 1.64's browser on macOS.** It installs
  Chrome for Testing (`chrome-mac-arm64` / `chrome-mac-x64`, `Google Chrome
  for Testing.app`) where it used to install `Chromium.app`; both layouts are
  looked for now.
- **Generate Mock Data fills a table row that includes a DDIC type.** A row
  of `INCLUDE TYPE zddic_row` plus fields of its own became `{}` in every
  mock row, and the table was reported once per row. The row's own fields
  are filled now, and the table is reported once.
- **A local backend that fails to start is gone before the failure is
  shown.** On Windows the launcher was still being killed when the error
  arrived, so an immediate retry could find the old one in its folder.
- **Log on to SAP BTP ABAP Environment with a service key.** A system whose
  profile says `"auth": "oauth"` logs on with OAuth 2.0: run *Load Service
  Key* once and pick the instance's service key, and F9 opens your browser
  at the instance's logon page. The preview, the inspector, the traffic log
  and the MCP tools then work through the extension's proxy with the token,
  which is renewed before it runs out. When it cannot be renewed any more,
  the preview says so and *Log On Again* opens the browser again. The key
  and the refresh token are kept in VS Code's secret storage only. Not yet
  tried against a real ABAP Environment - please report how it goes.
- **Push and Activate a class that lives on disk.** Ctrl+F3 in an app class
  of an abapGit checkout used to do nothing useful - only ADT documents could
  be activated, through another extension. It now writes the class and its
  local definitions, implementations and test classes to the active system
  over ADT (only the parts that differ), activates it and reloads the
  preview; the command *Push and Activate* does the same for any class file.
  The class has to exist on the system already. Before the first push of a
  class to a system you are asked; when the server's version is newer than
  the one you last pushed or ran, you are told and can compare the two first;
  a transport request is asked for when the system needs one and never made
  up; a lock held by somebody else is reported and nothing is written; the
  lock is always released. A system whose profile says `"role":
  "production"` and Restricted Mode are refused. Everything goes through the
  extension's auth proxy, with its credentials and certificate trust.
- **Activation errors in the Problems view.** When an activation through
  Push and Activate fails, every message is shown on its line in the file it
  belongs to (`.clas.abap`, `.clas.locals_def.abap`, `.clas.locals_imp.abap`,
  `.clas.testclasses.abap`); a message without a position sits on line 1 of
  the class. They disappear with the next successful activation.
- **Run an app without a system.** *Select System* offers a built-in
  *Local (transpiled)* profile, and F9 offers it when no system is
  configured. F9 on it transpiles the workspace's classes (the
  `.abapgit.xml` starting folder, else `src/`) with mcp-server's npm
  backend, serves them on 127.0.0.1 and shows the app in the usual preview,
  so events reach the class and the inspector, live model and traffic log
  work. A save in that folder and Ctrl+F3 rebuild and reload. The first run
  installs the runtime (needs Node.js 22, npm, git and the network); the log
  is in the "abap2UI5 Local Backend" output. Not in Restricted Mode,
  desktop only; `<class>.mock.json` is not applied yet - see the README.
- **Log on with a client certificate.** A system entry in
  `abap2ui5.systems` can now say `"auth": "certificate"`: the preview, the
  connection check and the agent tools then log on with an X.509 client
  certificate instead of a password. F9 asks for the `.pfx`/`.p12` file (or
  a PEM certificate and key) the first time, or run *abap2UI5: Choose Client
  Certificate*; only the file's path and its passphrase are remembered, on
  this machine. An expired certificate or a wrong passphrase is reported
  before anything is sent, and a certificate the system refuses is named as
  such - by the preview's warning, the connection check and the agent tools,
  none of which tell you to switch to `openMode: external` for it any more.
  For a system that offers no basic auth, the messages now mention the
  `auth` field. A host your user settings set to `"certificate"` stays so
  when a workspace lists it without the field. The bug report says which
  logon each system uses, and redacts cookies, bearer tokens and
  passphrases should a log line ever quote one.
- **Log on in the browser (single sign-on).** A system entry in
  `abap2ui5.systems` can now say `"auth": "browser"`: F9 opens a browser
  window on the system, you log on there the way the system wants - SAML 2.0
  single sign-on, Kerberos, a certificate from your OS store, the logon form
  - and the window closes itself once the system serves the page. The
  preview, the inspector, the live model, the traffic log, screenshots, the
  connection check and the agent tools then run with that logon. The browser
  is the Chromium *Install Render Gate* downloads, or your own Chrome or Edge
  (`abap2ui5.logon.browserExecutable`, user settings only); it starts with a
  fresh profile that is deleted afterwards. Only the system's session cookies
  are kept, in memory for this window - nothing is stored, and the preview
  never sees them. When the session runs out, the preview says so and offers
  *Log On Again*; *abap2UI5: Log On in Browser* starts a fresh logon at any
  time. The agent tools never open a browser themselves - they ask you to
  press F9 first. The logon waits five minutes; closing the window cancels it.
- **Control Properties removes an attribute of an upper-case chain.** In a
  chain written `)->A( n = ...`, the view added attributes but refused to
  remove one, calling the layout unusual. ABAP does not care about case,
  and neither does the removal now.
- **Migrate Classic Report without a checkout.** The converter used to
  need a `git clone` of abap-cloud-gui, an `npm ci` and a setting before the
  first run. *Install Report Converter* - offered by the migrate command
  when nothing is configured - now downloads it in one click: the addon at a
  commit this release pins, of which only the converter's own files are
  unpacked, each checked against its recorded size and SHA-256, with the
  exact parser packages the addon's own lockfile names, each checked
  against its integrity, into the extension's storage. A checkout you configured still wins, and one that
  does not hold is still reported rather than skipped. Restricted Mode
  neither downloads nor runs the installed copy.
- **Migrate Classic Report works with a current abap-cloud-gui checkout.**
  The addon renamed its converter from report2cloud to report2UI5 after its
  1.0.0 and moved it to `tools/report2ui5`; the command looked only for
  `tools/report2cloud/cli.mjs` and told a freshly pulled checkout it was not
  one. Both paths are found now, the new one first, and a conversion no
  longer reports "0 objects to check for ABAP Cloud" for a converter that
  stopped counting them. The setting keeps its name,
  `abap2ui5.report2cloud.path`.
- **Unit tests in the Testing view.** The ABAP Unit tests that *Run Unit
  Tests (No System)* runs in a terminal are now listed in VS Code's Testing
  view too: one entry per `*.clas.testclasses.abap`, its test classes and
  their test methods, with the run buttons in the gutter of the test include.
  A run uses the same `abap2ui5-unit` runner and marks each method passed,
  failed or not run; a failure shows the assertion's message with expected
  and actual value at the method's declaration (the runner reports no line).
  The runner works per class and stops at the first failure, so running one
  method runs its class and marks only that method, and what was never
  reached is shown as skipped, not as passed. Nothing is searched or started
  until the Testing view is opened or a test include is shown; Restricted
  Mode refuses a run exactly as the command does. Desktop only - the terminal
  command and its CodeLens stay as they are.
- **Baselines keep working after the linter's key change.** Linter 0.9.0
  no longer writes a source position into the baseline keys of ten rules
  (`source-line-too-long`, `trailing-whitespace`, `empty-catch-block`, ...),
  so a line inserted above a waived finding no longer turns it stale. The
  extension reads and writes the new keys: *Add to Baseline* rewrites the
  entries an older release wrote in the new form instead of adding a second
  key for the same finding - which the CLI counted twice and reported stale.
  Refresh the repository's baseline once with `abap2ui5lint
  --update-baseline` and move the Action pin with it.
- **A class link's `src=` download stops at the size limit.** The source was
  downloaded whole and compared against the limit afterwards; a declared
  length over it is now refused before the first byte, and a stream is cut
  off the moment it passes it.

- **Three read-only tools for the editor's chat.** In agent mode the chat
  can now ask this window what no MCP server knows: the view check's
  findings of a file exactly as the Problems panel lists them
  (`#abap2ui5Findings`), the XML view reconstructed from an app class
  (`#abap2ui5View`), and the live JSON model of the app shown in the preview
  (`#abap2ui5Model`, desktop only; a large model is cut at 50 KB and the
  answer says so). All three only read what the window already shows -
  nothing is sent to a system, and the tools that act on one stay with the
  MCP servers, so no tool is offered twice. `abap2ui5.chatTools` switches
  them off.
- **Show Roundtrip: what an event changed.** The traffic log says that a
  roundtrip happened and how long it took; *abap2UI5: Show Roundtrip* says
  what it did. Pick one of the last 20 roundtrips of the running app (time,
  event, class, duration, size) and the model before and after it opens in
  the diff editor, under a header naming the event, its arguments and every
  model path the backend changed, added or removed. What you typed before
  pressing the button counts as "before", so it is not blamed on the
  backend. The request and response bodies behind this are kept in memory
  only - never in a file, an output channel or *Copy Diagnostics for a Bug
  Report* - a body over 512 KB is not kept at all, and everything is dropped
  when the proxy stops or the system changes. Desktop only.
- **Replay Roundtrip: send an event again.** *abap2UI5: Replay Roundtrip*
  sends a stored request through the auth proxy once more and shows the new
  answer beside the recorded one. A replay runs the event for real - whatever
  its handler saves or posts happens a second time - so it asks every time,
  naming system, class and event, and is not available in Restricted Mode.
  Desktop only.
- **Find All References for events, control ids and bound attributes.**
  Shift+F12 on an event name lists the `WHEN` branch that handles it and
  every `_event( )` that raises it; on a control id, the control that
  declares it and every wire that addresses it; on a bound attribute, the
  ABAP identifier and every `{/PATH}` bound to it. The list is exactly what
  **F2** would rename, in the same class. Anywhere else the extension answers
  nothing, so the ABAP extension's own references are not affected.
- **An agent's acting steps ask you first.** With
  `abap2ui5.agent.enableAppTools` on, an AI agent could fire any event on
  the real system as you without another question. Now every event
  `app_act` fires, and the first `app_start` of a class, opens a dialog
  naming the system, the class, the event, its arguments and the values
  sent with it: *Allow*, *Allow for This Session* (that class on that
  system, until the window closes) or *Deny*. Deny, or no answer within two
  minutes, tells the agent that you declined - nothing is sent. The new
  setting `abap2ui5.agent.confirmActions` is on by default and, like the
  switch itself, read from your User settings only: a workspace cannot turn
  the questions off.
- **Certificates are trusted per system, and verified by default.** The
  local auth proxy used to accept every TLS certificate on every system
  (`abap2ui5.allowUnauthorizedCerts` was on by default). It now verifies
  them. When a system's certificate cannot be verified - the self-signed
  certificate of a typical development system - F9, *Check System
  Connection* and *Run an App from the System* show its subject, issuer,
  validity and SHA-256 fingerprint and ask once; *Trust This Certificate*
  accepts it for that system only, and nothing is sent before you answer.
  If a trusted system later presents a different certificate, the connection
  is refused and says so. The new command *Forget Trusted Certificates*
  drops those answers, and *Copy Diagnostics for a Bug Report* says how many
  there are (never for which hosts). Systems with a certificate from a
  public CA are never asked about. The AI-agent tools do not ask: on an
  untrusted certificate they refuse and tell you to run *Check System
  Connection* or F9 once. **If you set
  `abap2ui5.allowUnauthorizedCerts` to `true` yourself, nothing changes** -
  every certificate is still accepted without a question; if you relied on
  the old default, you are asked once per system.
- **A system profile says more than name and URL.** An entry of
  `abap2ui5.systems` may now carry `minUi5` and `distribution` - what that
  system serves - and a `role`. While a system is active, its `minUi5` and
  `distribution` replace `abap2ui5.viewCheck.minUi5` and
  `abap2ui5.viewCheck.distribution`: switching the system changes which
  "too new for this release" findings and `@since` annotations you see. A
  repository's `abap2ui5lint.jsonc` still wins over both, so the editor
  keeps agreeing with CI; the *abap2UI5* output says where the target came
  from. After the first launch against a system from the list, the detected
  UI5 version is offered to that system's profile instead of the global
  settings. `"role": "production"` makes the agent app tools refuse
  `app_start` and `app_act` there - before any question and before anything
  is sent - and the status bar, the system picker and `list_systems` show
  the role; a system you marked as production in your User settings stays
  production when a workspace lists the same host without the mark. `auth`
  is reserved for further logon mechanisms: only `"basic"` is accepted.
  Existing entries load unchanged, and a field the extension does not
  understand is ignored and named in the output.

- **Open a class from a link.** A `vscode://abap2ui5.abap2ui5/open` link
  opens the class it carries as an unsaved `.clas.abap` document and offers
  to run it with F9 - the abap2UI5 layout editor's "Open in VS Code" writes
  one. The link carries the class itself (`code=`, compressed) or a URL to
  fetch it from (`src=`, GitHub's raw hosts over https only); nothing runs
  until you choose to.

## 0.31.0

The bundled linter moves to v0.8.5, and is now taken from its npm release
rather than from a commit on its main branch.

- **The extension activates with a third less to load.** The project
  template (300 KB) and the `client->` method reference (59 KB) are no
  longer part of the code every window parses on activation: they ship next
  to it and are read the first time "New Project from Template", "Add Agent
  Setup to Workspace" or a `client->` completion needs them. The archive
  library the render-gate installer uses (86 KB) is loaded the first time
  that installer runs, and the client behind the agent app tools (50 KB)
  the first time an agent calls one. The activation bundle went from 1.1 MB
  to 0.62 MB, the vscode.dev bundle from 0.75 MB to 0.39 MB; nothing you
  can do changed.
- **Less work on every keystroke and save.** The property gate runs once
  per edit: the lightbulb and the lenses asked for the findings of the new
  text before the live check ran, and the check then ran the same gate over
  the same text again. Whether a file is one the view
  check judges is decided once per edit instead of on every keystroke (for a
  class that is not an app, that decision read the repository config's
  timestamps each time); the lenses above a class no longer re-evaluate on
  every diagnostic another extension publishes, only when one of abap2UI5's
  own findings moved, and the "Run unit tests" lens no longer looks for the
  test include on every pass; the reconstructed XML preview reuses the
  reconstruction the editor already has instead of parsing the class a
  second time. The first scan of a workspace reads its classes twelve at a
  time instead of one after the other, and the web build (vscode.dev, the
  browser-based Business Application Studio) registers its features first
  and reads its 600 KB of data after, concurrently - a command or a view
  used to wait for the slowest read; a check asked for before the data is
  in waits for it.
- **A window without ABAP in it no longer scans the workspace on
  activation.** The extension activates for any XML file; the index of app
  classes (what lets F9, the lenses and the Apps tree recognise a class
  that inherits `z2ui5_if_app`) is now built when the first ABAP document
  shows up, in slices that leave the editor responsive, and a change on
  disk re-reads that one file instead of everything. The Apps tree is a
  view of that index, so a save moves one node rather than re-reading the
  workspace - and a save or an open that changes nothing the tree shows
  (the usual one) does not re-render it at all - and the text the
  extension keeps of your classes is validated cheaply when it is old (a
  stat per file, never a second read of the whole workspace) and let go
  when it has not been used for a while. A class whose file is deleted,
  or a file closed after an unsaved rename, leaves the Apps tree at once
  rather than at the next full rescan.

- **Add Agent Setup to Workspace.** A new command makes the project in the
  open folder ready for an AI agent - most abap2UI5 projects did not start
  from app-template and have no briefing for one. It adds what
  `npm create abap2ui5-app@latest -- --agent-setup` adds, from the copy of
  app-template bundled with the extension, so it needs no network and works
  on vscode.dev too: `AGENTS.md`, `CLAUDE.md`, `.claude/settings.json` and
  the four skills, `.mcp.json`, `abaplint.jsonc` and `abap2ui5lint.jsonc`,
  `.github/workflows/check.yml` with the two scripts it runs, and `.nvmrc`.
  A file you already have is left as it is; `package.json` and `.gitignore`
  only gain the scripts, devDependencies and patterns you are missing, and
  every value of yours that differs from the template's is named. The gates
  are pointed at the folder your `.abapgit.xml` names as `STARTING_FOLDER`,
  and nothing is written into it. A confirmation lists every file first; the
  *abap2UI5 Agent Setup* output then says what was done and what to run next
  (`npm install`, `npm run check`) - and how the Claude Code plugin brings
  the skills and the MCP server without the gates. The *Get started*
  walkthrough has a step for it.
- **"New Project from Template" is in step with app-template again:** its
  latest `AGENTS.md`, `abap-check` and `ui5-check` skills, `check-pin.mjs`
  and `doctor.mjs`.
- **The MCP walkthrough step names the abap2UI5 Claude Code plugin** as the
  alternative for Claude Code users, gives the `claude mcp add` line for the
  server alone, and says the server is listed in the official MCP Registry
  from 1.0 on; the README links the documentation's AI page. Hover and
  completion describe the client API with the core's current wording.
- **The agent app tools follow the abap2UI5 protocol's frontend rules.**
  The vendored agent client is now abap2UI5/mcp-server `a4d9f07`: a
  response of another protocol number is refused with both numbers named
  instead of being shown; an `app_act` with an event while another is still
  running waits for it instead of sending the same draft id twice; values
  set meanwhile are kept; a popup of the previous app closes when another
  app answers; and the system's error text is shown exactly as sent (a
  `<b>` in it stays visible text). The CSRF token handshake and the
  stateful session id (`sap-contextid`) are now done by the client itself -
  the extension's transport through the auth proxy only carries their
  headers and the system's cookies, so the token is fetched once and the
  body re-sent once, never twice.
- **The agent app tools take mcp-server's later fixes.** The vendored agent
  client is now abap2UI5/mcp-server `185baed`: a binding written as
  `{path: '/A', model: 'other'}` is read as the named model's, so a value
  is no longer written into the app's own model; an unsent edit no longer
  survives into a view the system displayed anew, and a model push no
  longer invents table rows for one; a model path through `__proto__`,
  `constructor` or `prototype` is refused, and an element of that name no
  longer breaks the screen; a number field takes a number or a decimal
  string, not whatever `Number()` makes of a value; an action list that is
  no list is refused with a sentence instead of "object is not iterable".
- **Migrate Classic Report to abap2UI5.** A new command - in the Command
  Palette and in the context menu of a `*.prog.abap` - converts a classic
  ABAP report into an abap-cloud-gui report class with that addon's
  converter, report2cloud: you name the class and pick the folder, and the
  class opens beside its migration report (the TODOs, the tables and APIs to
  replace for ABAP Cloud). A statement that has no counterpart in a browser
  app - `CALL SCREEN`, batch input, `SUBMIT`, native SQL - is reported in
  Problems on the line it stands on, and *Write Partial Result* writes the
  draft with those statements marked. report2cloud is not on npm: point the
  new setting `abap2ui5.report2cloud.path` at a checkout of
  abap2UI5-addons/abap-cloud-gui with `npm ci` done (or set
  `ABAP_CLOUD_GUI_HOME`); the command offers *Configure…* until you have.
- **AI agents can operate an app on the system - once you allow it.** The
  *abap2UI5 System* MCP server gets the four app tools of the abap2UI5 MCP
  server, on your real system: `app_list` searches class names,
  `app_start` starts an app and answers with an *agent snapshot* (its fields
  and values, its actions, tables and messages), `app_act` fills fields and
  fires an event, `app_describe` repeats the last snapshot. An agent works by
  model path, label and event name through the abap2UI5 JSON protocol - no
  browser, no screenshot - and anything not on the screen is refused with
  what is. They run through the auth proxy on the active system, **as you**:
  an event may save, post or delete data. That is why they do nothing until
  you set `abap2ui5.agent.enableAppTools` in your User settings (a workspace
  cannot); until then they tell the agent how to switch them on. A value
  help (`SelectDialog`, `TableSelectDialog`) is a table of the snapshot, and
  `app_act` with `row` on its `confirm` picks that row as a click does; the
  items of a `MessagePopover` / `MessageView` are listed as messages.
- **Security:**
  - *Render gate.* Its last-resort `npx` fallback runs the linter release
    this extension bundles instead of the linter's current main, and the
    render gate does not run in an untrusted workspace (Restricted Mode).
    `abap2ui5.viewCheck.render` can no longer be switched on by an untrusted
    workspace's settings.
  - *`abap2ui5.viewCheck.rollingBundle`* is read from your user settings
    only: a repository's `.vscode/settings.json` can no longer make
    *Install Render Gate* download the linter's rolling build instead of the
    release this extension bundles. Off by default, as before.
  - *`abap2ui5.allowUnauthorizedCerts`* is read from your user settings
    only: a repository's `.vscode/settings.json` can no longer switch
    certificate verification for the auth proxy on or off. Its default is
    unchanged; a value you had set in a workspace's settings no longer
    applies - set it in your User settings instead.
  - *Baseline.* The "add … to the baseline" quick fix, *Add All Findings of
    This Rule to the Baseline* and *Rebuild the View-Check Baseline*
    refuse - with a message saying why - a `baseline` in
    `abap2ui5lint.jsonc` that points outside the workspace folder holding
    the config, a symbolic link out of it included - and a link to a file
    that does not exist yet, which writing through would have created
    wherever it points. They used to overwrite whatever JSON file the
    config named.
  - *Add Agent Setup to Workspace* writes nothing through a symbolic link:
    a project whose `.claude` (or `package.json`, or any other file of the
    setup) is a link has that file skipped and named in the confirmation. A
    cloned repository carrying `.claude -> ~/.claude` used to have the
    template's permission allowlist written into your global Claude Code
    settings.
- **View check - the editor agrees with CI in more places:**
  - *Disable directives follow the `rules` block.* A repository that
    switched `unused-directive` off, re-graded `unknown-directive-rule` or
    excluded a folder from them still saw them in the editor; and a waiver
    of `unused-namespace-declaration` on a class the rule does not judge was
    reported as unused.
  - *`unused-namespace-declaration`* is no longer reported (nor its fix
    offered, which deletes the declaration) on a class that writes the
    prefix in a part of the view the check cannot reconstruct - CI has been
    silent about those, because the view needs the declaration.
  - *On vscode.dev / in the browser* the icon rules (`unknown-icon`,
    `icon-too-new`, `icon-removed`) report again - the linter's icon list
    could not be read there - and a `baseline` written as
    `./../baseline.json`, `lint/../baseline.json` or an absolute path is
    found again (only a leading `../` used to be resolved, so the findings
    it waives were reported).
  - *"Fix crlf-line-ending" converts the file now.* The linter's fix deletes
    every `\r`, and an editor position cannot address the gap between `\r`
    and `\n` - so the quick fix, *Fix All* and the workspace fix applied
    empty edits and the warning stayed. They now switch the document's line
    endings to LF, in the same edit (and undo step) as the other fixes.
  - *Quick-fix titles name a line, not a number.* For the line-keyed rules
    (`trailing-whitespace`, `source-line-too-long`) the lightbulb said
    "fix trailing-whitespace on 12" - or, with the next linter release,
    "on 3", the count of blanks. It now says "on line 12"; a fix over many
    lines names none.
  - *An app class whose view comes from another class* is checked, as CI
    checks it: by the rules that read the class rather than a view - a
    `_bind( )` on a private attribute, an obsolete call, the event wires,
    the lifecycle dispatcher. The editor used to say "nothing to check".
    *Preview View (No System)* and *Generate Mock Data for This App* still
    ask for a class that builds its view itself.
  - *`allClasses` and `properties` in `abap2ui5lint.jsonc` are honoured.*
    With `allClasses`, every class is checked - one that builds no view by
    the source rules, as CI does - and *Check All Views in the Workspace*
    reaches it. With `properties: false` the walk over the view against the
    UI5 metadata is skipped as in CI (in an XML view, the whole check), and a
    waiver of one of its rules is no longer reported as unused.
  - *An icon in a commented-out control of an XML view* is no longer
    reported - CI reads the view with its comments blanked.
  - *The `check_view_source` tool of the abap2UI5 System MCP server* treats
    an unset `abap2ui5.viewCheck.distribution` as "not decided", like the
    editor - it judged as SAPUI5 and so hid the SAPUI5-only-control hint.
  - *Ready for the next linter release:* `rows-hidden-by-visible`,
    `enum-bound-to-initial-field`, `navigation-lost-on-rebuild` and the
    opt-in `portable-app` (its profile ships with the extension) are judged
    with the same inputs CI gives them as soon as the bundled linter brings
    them - the start-path model, whether the class raises the size limit,
    the pages of a container, the portable profile.
  - *Fix All View Findings in the Workspace* counts what it fixed in
    findings, and says separately how many files it changed to LF line
    endings - it used to add up its edits, a finding fixed in two places
    twice and each line-ending change as one more "fix".
  - *A waiver in an XML view never goes above its XML declaration* (nor in
    front of a byte-order mark). With the root on the declaration's line (a
    minified or generated view), the "suppress on this line" quick fix wrote
    its comment in front of `<?xml …?>` - which every XML parser, UI5's
    included, refuses, so the whole view stopped loading. The directive now
    goes right behind the declaration.
- **XML views:**
  - *Namespaces are read per element*, as XML scopes them: an inner
    `<VBox xmlns="sap.ui.layout.form">` re-resolved every unprefixed tag of
    the view for completion, hover and the colour swatches, a prefix declared
    in one subtree was offered in another, and a declaration in a comment
    counted. Namespaces declared with single quotes (`xmlns:m='sap.m'`) are
    read too, and so is a single-quoted colour value.
  - *`@since` and deprecations inline*, as in a builder chain: the UI5
    version a control or attribute arrived in, warned above
    `abap2ui5.viewCheck.minUi5`, and the deprecation with its replacement.
  - *`id`, `class` and `binding`* - on nearly every control of a real view,
    but declared in no control's metadata - are offered and explained, in
    the XML and in the builder chain alike.
  - *Completion* offers nothing in front of the first tag (accepting an
    offer there replaced the root tag's name) or inside a comment (a
    `<word>` in the prose was taken for a tag).
  - *Convert XML View to Builder Chain* puts no line break inside a literal
    from a CRLF view: a long binding written over several lines is split
    into `&&` chunks, and the cut could fall between `\r` and `\n`, leaving
    a bare `\r` that abapGit refuses. Attribute values are read the way an
    XML parser reads them: each line break and tab a blank, a `&#10;` still
    a line break.
- **Rename, navigation and events:**
  - *F2 on an event* renames only the `WHEN` branches of the class's
    `CASE client->get_event( )` (or `client->get( )-event`) - it used to
    rewrite a same-named `WHEN 'EDIT'` of an unrelated `CASE mv_mode.` or of
    a status switch nested in a handler too. Go to Definition, the
    highlights, the "raised n× in the view" lens and completion in a `WHEN`
    follow the same rule. A class without such a CASE keeps the old
    behaviour.
  - *F2, Go to Definition and the highlights on an event* answer only on
    the event's name in `_event( )` - positional or `val =`. In any other
    literal of the call (`arg = \`${$parameters>/value}\``, a `t_arg` row)
    F2 offered a rename that then changed nothing, and an argument spelled
    like an event jumped to that event's `WHEN`. The same goes for a `WHEN`
    value no event is spelled like (``WHEN `Out of Stock` THEN`` in a
    `SWITCH`, ``WHEN `%MSG` ``).
  - *F2 on a bound attribute* no longer rewrites the word inside a string
    template's text (`|The mv_title is …|`), another structure's component
    embedded in one (`|{ ls_row-mv_title }|`) or a path into another model:
    a class with a `DATA value` or `DATA text` had
    `arg = \`${$parameters>/value}\``, `${$source>/text}` and
    `{device>/text}` renamed along with the attribute, which broke the event
    parameter or the device binding without a word. `|{ mv_title }|` is
    still renamed.
  - *Control ids.* ``a( n = `id` v = |inp_{ lv_i }| )`` no longer makes the
    next attribute's name (`value`) a declared id - the id is the literal
    right behind `v =`, or there is none.
  - *Go to Definition and Go to Symbol in Workspace* land on the method's
    name in a class written in lower case: `method meth.` used to put the
    cursor on the `meth` of the keyword.
  - *Outline.* A very large class (from about 120,000 method calls on) no
    longer makes the view outline, and with it the breadcrumbs, fail.
- **Preview and systems:**
  - *Reload on activation.* Saving right after the preview reloaded (before
    the system had answered which version the preview now shows) could
    reload the preview again on the first poll for an activation that never
    happened, and clear the *not activated* badge. The watch now waits for
    the real activation.
  - *Preview theme and language.* Switching them changes only the
    `sap-ui-theme` / `sap-language` parameter of the launch URL: the other
    parameters stay exactly as configured. Every launch used to re-encode
    the whole query (`%20` became `+`, `~` became `%7E`, `/` and `:` were
    escaped, a bare `?debug` became `debug=`).
  - *Proxy.* A page declared as `windows-1252` or `iso-8859-1` shows its euro
    signs, dashes and curly quotes the way a browser does, a page in another
    charset (`iso-8859-2`, `shift_jis`, ...) is decoded as that charset
    instead of as UTF-8, and a page in a charset that cannot be decoded is
    passed through unchanged instead of being garbled.
  - *`abap2ui5.systems`* entries of the wrong type (`"name": 100`, a `url`
    that is not a string, a bare string in the list, an object instead of
    the list) are skipped like any other malformed entry; they used to make
    *Run App*, the system picker and the status bar fail with an error until
    the setting was fixed by hand.
  - *Preview View (No System)* shows why a render could not even start (a
    temporary folder that could not be written, a checker that could not be
    resolved) in the panel, over the last pictures. It used to keep saying
    "rendering…" until the next save, with the reason only in the log.
- **Editing, projects and agents:**
  - *Control Properties view.* Removing the last attribute of a chain left
    its closing `).` on a line of its own; the paren now moves up to the
    line of the call that is the last one (`)->tag( \`Input\` ).`), unless
    that line ends in a comment. Removing an attribute followed by a blank
    line no longer takes the blank line with it.
  - *Builder-chain abbreviations* (`Page>content>Button+Input`) expand
    when a text or a value holds a lone parenthesis - `Text{1) First}+Button`
    or `Input[placeholder="(optional"]+Button` used to be refused as "not an
    abbreviation".
  - *Framework-pin warning.* A pin kept in a comment of `abaplint.jsonc`
    (`// "branch": "1.100.0"` above the real one, or a dependency commented
    out) is no longer read as the pin, and a `{` in a comment no longer hides
    the dependency it sits in.
  - *Add Agent Setup to Workspace* says that a `package.json` holding
    `null`, an array or a plain value is not a package manifest, instead of
    calling it invalid JSON - and no longer plans to add entries to an
    array-shaped one that it would have written back unchanged.
  - *New Project from Template* and *Add Agent Setup to Workspace* keep the
    `package.json` name within npm's rules: a folder name longer than 214
    characters is cut, and a folder called `node_modules` or `favicon.ico`
    gets `abap2ui5-app` - `npm install` refused the names they used to write.
  - *Opening a workspace reads its classes once.* The app index, the class
    index the view check uses and the apps tree each scanned the workspace
    when the window opened, and the three scans ran at the same time - so
    every class was read three times. They now share one scan (over
    samples-controls' 644 classes: one read per file instead of three,
    about half the time).
  - *The MCP server finds abap-cloud-gui under the repos root.* An
    `abap-cloud-gui` checkout under `abap2ui5.mcp.reposRoot` is now handed to
    the server as `ABAP_CLOUD_GUI_HOME`, as the other checkouts are. The
    server's `migrate_report` tool runs that addon's converter from a local
    checkout only, and a server started through npx does not look beside your
    repos root - so the agent's tool reported the checkout missing while
    *Migrate Classic Report to abap2UI5* found it.
- Internal: TypeScript 6.0 for the type check (7.x waits for
  typescript-eslint, whose peer range ends below 6.1), eslint 10.12,
  esbuild 0.28.2, and `@types/node` back on the Node 22 line that
  `engines.node` names.
- **The view check runs abap2UI5-linter 0.8.5** (from 0.8.3). What that
  brings to the editor: a builder attribute written as `a( v = … n = … )`
  is reconstructed like `a( n = … v = … )` - its value, often a binding,
  used to be dropped and was missing from every check of the class; and a
  raw `*.view.xml` with a duplicate attribute, a mismatched or missing
  closing tag is reported as `malformed-xml` instead of passing. The render
  gate, in its matching bundle, renders a view that uses the framework's
  `z2ui5/model/clipboard` module (`sap.m.plugins.CopyProvider`) instead of
  failing to create it.
- **The render gate downloads the bundle of exactly that release.** The
  linter publishes its checker bundle per commit, so the extension records
  the commit each bundled version was published from and fetches that
  bundle. A build whose bundle is not published says which release it
  wanted; *Update Render Gate* and the diagnostics report name the bundled
  linter version and its commit instead of a bare commit hash.
- **Fixes from a review of the whole extension:**
  - *Preview and activation.* An app's screenshot (and MCP's
    `run_app_on_system`) no longer fails its first roundtrip with a 404.
    Ctrl+F3 whose activation failed no longer reloads and stops watching -
    the preview keeps its "not activated" badge and reloads once the
    activation does happen; a reload without an activation command, or after
    re-entering credentials, keeps the watch too. The watch's reload returns
    the cursor to where you are, not to where you pressed F9. *Set Launch
    URL* edits the active system in place - it used to drop a same-named
    second system or add a duplicate.
  - *Proxy.* A connection that breaks mid-download aborts the resource
    instead of completing it with an error text; a WebSocket the system
    never answers times out; a page that declares its charset only in
    `<meta>` keeps its umlauts; a second Content-Security-Policy keeps all of
    its directives. A wrong password no longer costs extra failed logons
    through the UI5-version probe.
  - *View check.* The read-only side of a git diff is no longer checked
    (findings showed twice, and *Fix All* tried to edit it). A change to a
    base config pulled in through `extends` is picked up without touching
    the extending file. *Turn off rule* writes only the workspace's own
    rules, and *Undo* restores them exactly. *Add all findings to the
    baseline* writes the file once instead of once per finding. *Preview
    Diff* finds the committed version when the workspace folder is below
    the repository root. A proxy's block page downloaded instead of the
    render-gate bundle no longer blocks the real bundle afterwards, and two
    windows installing the gate at once no longer break each other's
    install.
  - *Editing.* *Extract to View Method* no longer breaks the class when a
    comment sits above the chain. Removing an attribute whose value wraps
    onto a second line removes all of it. The property editor no longer
    treats `` `sap-icon://` && mv_icon `` as an editable literal. Renaming an
    attribute (F2) leaves same-named structure components alone. The quick
    fix for an unhandled event is offered when a handler uses `IGNORING
    CASE` or `TO UPPER CASE`. Hover in an XML view works over the whole
    attribute name. `CLASS-DATA` and `REF TO` attributes no longer get a
    roundtrip-cost annotation.
  - *Apps tree, CodeLens and navigation.* Opening a test include no longer
    makes subclasses of that class lose their CodeLens and their entry in
    the apps tree, and both update once a newly pulled base class is
    indexed. The navigation map follows `CAST #( … )` and `CONV #( … )`.
    *Show Examples* no longer counts a `label` aggregation as a use of
    `Label`, and a broken catalogue download is retried instead of cached as
    empty for a day. *New Project from Template* refuses class names the new
    project's own abaplint rejects (it expects `ZCL_`/`ZCX_`). On Windows
    the unit tests run in `cmd.exe`, the shell their command line is quoted
    for. *Convert XML View* keeps a warning about an unreadable tag from
    spilling into the generated ABAP.
  - *Preview, model and navigation map.* *Apply the Model Document to the
    Running App* confirms only what the preview accepted; it used to say
    "applied" even when no app was loaded or nothing of the model was in the
    document, and now says why instead. The theme and language pickers in a
    running preview follow a change to `abap2ui5.previewThemes` /
    `abap2ui5.previewLanguages` without an F9. *Show the Preview in an Editor
    Tab* / *… in the Panel* reads the same in the preview menu as in the
    Command Palette, and honours an `openMode` set per workspace folder. The
    *activate* badge and the welcome screen say that Ctrl+F3 is bound in ADT
    documents only - elsewhere the button or the command *Activate and Reload
    Preview* does the same. *Show App Navigation Map* run again while its
    scan is still going no longer opens a second map. The settings UI showed `abap2ui5.reloadOnSave`
    as `true` by default; it has no default (the effective behaviour is
    `reloadOn: activation`). A screenshot's Chromium runs in a throwaway
    profile that is deleted afterwards, instead of leaving the proxy's
    session cookie in the user's default profile. *Take App Screenshot* after
    the proxy moved to another system (a connection check, an agent's
    connect) says so instead of photographing a connection-refused page.
  - *System and credentials.* An agent that retries `search_apps` or
    `run_app_on_system` on a rejected logon no longer re-sends the password
    to the system on every call - the proxy's stop after a 401 now holds for
    those two tools as it does for the app tools, so a wrong password costs
    one failed logon, not a locked user. A 403 from the system (a missing
    authorization, or the CSRF handshake an agent's first POST gets) is
    logged and no longer offers *Re-enter Credentials*, which deleted a
    password that worked. *Check System Connection* reports a proxy that
    could not listen as the proxy's failure, not as an unreachable host.
  - *View check.* *Fix Workspace* and *Check Workspace* no longer apply a
    file's fixes to a buffer edited while the sweep was reading it - the
    guard compared the right version against the wrong one. The live check
    leaves a class under a dot-directory or one the config's `ignore` prunes
    alone, as CI does; it used to squiggle it, the sweep then removed the
    findings as stale, and the next keystroke brought them back. On
    vscode.dev the workspace sweep skips those files too, reports progress
    every 25 files rather than per file, and a `git pull` touching a config
    and its baselines re-reads them once rather than once per file. A
    document that can never be checked (a log, a JSON file) no longer costs
    its whole text per keystroke to find that out.
  - *Classes the extension knows about.* The class index and the app-class
    index read every class of the workspace; both stopped at 2000 files and
    judged a larger workspace against a partial index without saying so. A
    workspace folder added while a class file was changing is indexed (the
    file's event used to cancel the folder's rebuild), and a class created
    on disk during the first scan is in the index when the scan is through.
  - *Render gate.* For the per-commit bundle URL a changed download is
    refused even when a published checksum agrees with the new bytes - that
    checksum sits in the same release, and the digest this machine verified
    is the anchor. The rolling bundle, which moves by design, still trusts
    the published checksum.
- The Workspace Trust text no longer claims that every restricted setting is
  read from the user settings only. `abap2ui5.systems`,
  `abap2ui5.launchUrlTemplate` and `abap2ui5.viewCheck.render` are ignored
  from the workspace in Restricted Mode, and a trusted workspace can set
  them - a team shares its systems that way. The text now says so; the
  settings themselves are unchanged.
- Internal: `@abap2ui5/linter` is an exact npm devDependency, like in
  every other repository of the ecosystem, instead of a `github:` commit
  pin; the weekly bump follows the latest published version, and a test
  holds the manifest, the lock and the recorded release commit together.

## 0.30.1

- **The MCP server starts again without a local checkout.** The default
  command was `npx --yes @abap2ui5/mcp-server`; since the server's 0.2.0
  release the package has two commands, and npx stopped with "could not
  determine executable to run". The extension now starts
  `npx --yes -p @abap2ui5/mcp-server abap2ui5-mcp`, which works for every
  release.
- **The view check no longer calls a view "rendered" that was not.** A
  checker without its UI5 runtime (`@abap2ui5/linter-render`) skips the render
  gate silently and reports a clean result. The extension now reads the
  report's counters and says that the render half did not run, instead of
  showing the view as passed.
- **Format Document keeps a file's CRLF line endings.** The builder-chain
  formatter applied the linter's layout fixes verbatim, and those always use
  `\n`; on a CRLF file that left the re-indented chain lines with mixed line
  endings, and on an already-formatted CRLF file it reported edits that
  stripped the `\r` off every chain line. The formatter now writes the
  fixes in the document's own line ending.
- **The view check no longer rewrites a repository's badge file.** The render
  gate and the systemless view preview run over a scratch copy of the buffer,
  and the checker discovered the repository's `abap2ui5lint.jsonc` from the
  working directory - so a config with a `badge` had that badge overwritten
  with a one-file verdict on every save, and a config anywhere above the
  temporary directory could steer the run. Both now pass `--no-config`; the
  repository's rules still govern the check, applied by the extension itself.
- **No console windows on Windows.** The extension host has no console
  there, so every command the extension ran - the view check, the unit
  tests, the gates, and the `taskkill` that ends one - opened a console
  window of its own for as long as it ran. They are started hidden.

## 0.30.0

The bundled linter moves to v0.8.3, the templates and snippets are brought in
line with what that linter teaches, and the snippet set grows by five.

- **The view check knows 23 more rules** - the bundled `@abap2ui5/linter`
  moves from 0.6.1 to 0.7.0 (its metadata to OpenUI5 1.152.0). Among what the
  editor now reports live and on save: `second-root` (a second root element
  beside the `mvc:View`, the one chain shape that silently builds a broken
  view), `message-box-removed-parameter`, `unbound-public-attribute`,
  `client-handle-capture` (a `_bind( )` / `_event( )` handle captured into
  a variable),
  `event-arg-single-row-table`, `event-arg-default-index`,
  `unescaped-text-in-attribute`, `redundant-serializable`,
  `bound-aggregation-without-template` and `column-cell-count-mismatch`. Most
  of them carry fixes, so they arrive as Quick Fixes and in Autofix too.
- **Fewer false positives - the pin moves on to the linter's v0.8.1
  release.** `handler-without-event` counts only the `WHEN`s of a `CASE` over
  the event and knows the `onClose` options and `hash_attach_changed`;
  `unbound-public-attribute` reports the right line after a `TYPES BEGIN OF`
  and no longer reports a `TYPE REF TO` attribute; a literal
  `b = abap_false` is read as false; `smart-variant-without-init` accepts
  `filter_bar_variant_init`; `frontend-action-as-backend-event` ignores a
  class-local `cs_event`; `missing-on-navigated-branch` no longer fires on a
  sub-app; and the `unused-namespace-declaration` Quick Fix handles the last
  declaration of a chain. A disable directive written for one of those is now
  reported as `unused-directive`.
- **Obsolete companion controls are errors - the pin moves on to v0.8.2.**
  The new rule `obsolete-custom-control` reports the eight `z2ui5.cc`
  controls abap2UI5 marks obsolete - `Timer`, `Focus`, `Scrolling`, `Title`,
  `LPTitle`, `Favicon`, `Info` and `History` - and names the frontend event
  or client call that replaces each (a `Timer` becomes
  `follow_up_action( val = client->cs_event-start_timer … )`). It reads a
  builder chain, an XML view and, on a class still on the frozen
  `z2ui5_cl_xml_view`, the old `_z2ui5( )->timer( )` helpers, which the
  editor now reports beside `frozen-view-builder` exactly as CI does. The
  render check also knows `InputExt`, `UploadSetExt` and
  `SmartMultiInputExt`: a view using them renders instead of failing to load
  the control, and a misspelt attribute on a companion control is reported
  with a did-you-mean (`inputmode` → `inputMode`).
- **A variable typed outside the class no longer breaks the render check -
  the pin moves on to v0.8.3.** A bound attribute whose type the class does
  not declare (a DDIC type, or one another class owns, such as
  `zcl_x=>ty_t_token`) used to reach the render check as an empty string,
  and a property that is not a string rejected it: the view failed to load
  in the editor although it runs. It is now left out, and the control keeps
  its default.
- **The framework-pin warning is live.** The linter now ships its
  compatibility record (`@abap2ui5/linter/compat`), so an `abaplint.jsonc`
  pinned to an abap2UI5 release below what the bundled linter assumes gets
  the warning on its `branch` line that 0.29.0 prepared and no pin could
  trigger. On vscode.dev the enum-key table the linter grew for the eight
  enums whose key and value differ is now handed on like the other hidden
  tables, so the web gate judges those values as the desktop does.
- **The gallery templates dispatch the way the app guide does.** "Form" and
  "Popup" lost the `check_on_init( )` arm that only repeated the
  `check_on_navigated( )` display (`redundant-init-display` - init implies
  navigated); "List" and "Master & detail" keep theirs, because it seeds
  data. All templates and the `z2ui5event` snippet dispatch on
  `CASE client->get_event( ).` - the spelling the guide and the `z2ui5test`
  double use, so a test written from the snippet actually reaches a `WHEN`
  branch. "Master & detail" wires its one event argument as `arg = ...`
  instead of a one-row `t_arg` table.
- **Snippets follow the house chain layout.** `z2ui5app`, `z2ui5table`,
  `z2ui5popup` and `z2ui5popover` had chains Format Document rewrote the
  moment they were inserted (one call per line, four spaces per level, an
  `end( )` in the column of the element it closes); they now insert what the
  formatter would produce, `z2ui5ele` inserts a container with one child
  closed in the container's column, and every chain snippet leaves the
  cursor in the column of the control it just built, so the next `->tag( )`
  is a sibling at the sibling's column. The suite now runs every snippet and
  template through the linter with `chain-house-layout` switched on, so the
  drift cannot come back.
- **Three snippets corrected.** `z2ui5eventarg` inserts
  `get_event_arg( )` (the index is an optional placeholder - the linter's
  `event-arg-default-index` reports a spelled-out `1`), `z2ui5navback`
  inserts the parameterless `nav_app_leave( )` the interface documents as
  the return to the caller, and `z2ui5event` is the `get_event( )` form
  above.
- **Five new snippets for guide idioms:** `z2ui5bool` (an attribute rendered
  `true`/`false` from an ABAP flag, `b =` instead of `v =`), `z2ui5list` (a
  List whose row press carries the row's key as a single `arg`),
  `z2ui5liveevent` (an Input whose `liveChange` round-trips per keystroke
  with `check_queue_last` and `check_no_busy`, so nothing typed is lost and
  no busy overlay flashes), `z2ui5backbutton` (`showNavButton` bound to
  `check_app_prev_stack( )` plus `navButtonPress` wired to
  `_event_nav_app_leave( )`) and `z2ui5popupclosewire` (a Close button whose
  `follow_up_action( cs_event-popup_close )` tears the popup down without a
  roundtrip).
- The bundled `client->` reference and the app-template snapshot are
  regenerated (`follow_up_action` and `_event` docs, the template's skills).
- **The view outline and completion follow handle variables.** A class
  written the way the starter template is - `DATA(page) = view->ele( \`Shell\`
  )->ele( \`Page\` )`, then `page->ele( \`List\` )...`, then
  `page->tag( \`Button\` )` - is now read the way the builder and the view
  check read it: the Button is a child of the Page, not of the List above it.
  Binding completion at Page level no longer offers the list row's fields
  (which the check then reported as `unknown-binding-path`), and
  `page->a( n = \`...\` )` offers the Page's members.
- **Completion inside `client->_event( \`...\` )`.** The event names the class
  already handles - its `WHEN` branches and `check_on_event( )` tests - come
  first, then the names its other wires raise; a handler spelled differently
  (`WHEN \`SAVE\`` for a `save` wire) is named in the entry, so the mismatch
  `event-without-handler` reports later is avoided at the keystroke.
- **Completion after `client->_bind( `, `_bind_edit( ` and `_bind_path( `.**
  Offers the PUBLIC instance attributes of the class - the only data the
  framework can bind - with tables marked as what an aggregation binds;
  `CONSTANTS` and `CLASS-DATA`, which raise `BINDING_ERROR` at runtime, are
  left out. Works for the `val =` form and in any spelling.
- Internal: the gate parity test normalises line endings in the linter
  fixtures it reads, so the Windows CI job no longer fails on the CRLF an
  `autocrlf` checkout gives them.

## 0.29.0

Four additions around the dev loop: a fix for the most common dead-control
finding, mock data from the class, editing the running app's model, and a
test skeleton - and "New Project from Template" now writes the template's
whole project.

- **The scaffolded CI workflow runs the app's ABAP Unit tests without a
  system.** app-template's `check.yml` gained a `unit` job (the
  `abap2UI5/mcp-server` action: the framework at the pinned release, its
  transpiled backend, the tests through the open-abap runtime), and the
  workflow "New Project from Template" writes carries the same job on the
  same pin, plus `npm run test:unit` for the terminal.
- **New command "Run Unit Tests (No System)"** (`abap2ui5.runUnitTests`, in
  the palette, the editor's abap2UI5 menu and the apps tree, and as a
  "Run unit tests" lens above a class that has a `*.clas.testclasses.abap`
  next to it). It runs the same `abap2ui5-unit` the scaffolded CI job and
  `npm run test:unit` run - the framework at the release the project's
  `abaplint.jsonc` pins, its transpiled backend, the tests through the
  open-abap runtime - in an integrated terminal named "abap2UI5 unit tests",
  reused from run to run, so the log and the per-method summary arrive live.
  Invoked on a class (or its test include) only that class runs; from the
  palette the project's `src/` does. An `mcp-server` checkout under
  `abap2ui5.mcp.reposRoot` runs from disk with the same `*_HOME` variables
  the MCP registration passes, and an `abap2UI5` checkout there is handed
  over as the framework; without them `npx` fetches the published package and
  the runner clones the pinned release into `~/.abap2ui5-mcp` - the terminal
  says so up front, because that first run takes minutes and every later one
  seconds. The settings that choose the program are the MCP server's
  restricted ones, and in Restricted Mode the command does not run at all:
  the tests are the repository's code.
- **"New Project from Template" hands out app-template's named files too.**
  The starter class, its abapGit sidecar and the new ABAP Unit test include
  (`src/<class>.clas.testclasses.abap`, a test double for `z2ui5_if_client`
  driving `main( )`), `.abapgit.xml` and `package.devc.xml` come out of the
  app-template snapshot and are renamed the way the template's own
  `template.json` describes - the sidecar carries `WITH_UNIT_TESTS`, the
  include names the chosen class. The scaffold used to write those files
  itself and a project from the IDE had no test. Because that test asserts on
  the template's starter class, the project wizard no longer offers the
  gallery pick; "New App from Template" keeps it.

- **A warning when the framework pin is older than the linter assumes.** The
  bundled linter now states which abap2UI5 release its rules assume, and the
  extension compares the `"branch"` of the abap2UI5 dependency in an open
  `abaplint.jsonc` against it: a pin below that minimum gets a warning on the
  `branch` line naming the pin, the minimum and the remedy (bump the pin, run
  `npm run check`), on open and on save. The abap2UI5 output channel says at
  activation which release line the bundled linter understands and which UI5
  snapshot it carries ("Show MCP Status" repeats the line) - or that the
  bundled linter ships no such record yet, in which case nothing is compared.
- **Quick fix for `event-without-handler`: "Add a WHEN branch".** The
  lightbulb on a raised event nothing handles now offers to write the
  handler branch into the class's `CASE client->get_event( )` (or
  `CASE client->get( )-event`) - before `WHEN OTHERS.` when there is one,
  otherwise before `ENDCASE.`, indented like the neighbouring branches and
  in their quote and keyword case, with a `" handle NAME` placeholder line.
  The name is spelt the way the view raises it, because `get_event( )`
  compares letter for letter. A class without such a CASE gets no offer -
  where a handler belongs in an IF-shaped dispatcher would be a guess.
- **New command "Generate Mock Data for This App"** (`abap2ui5.generateMock`,
  in the editor's abap2UI5 menu and the apps tree). It writes the
  `<class>.mock.json` that *Preview View (No System)* and the linter's
  `--screenshot` read, from the model shape the linter derives out of the
  class: a readable sample per string, `0`, `false`, two example rows per
  table, nested structures filled recursively. It asks before replacing an
  existing file, opens the result beside the class, and names the roots
  typed outside the class (a DDIC structure) that it had to leave empty.
  For a class opened through ADT there is no "beside", so the skeleton
  opens as an untitled document to save into the workspace.
- **New command "Apply the Model Document to the Running App"**
  (`abap2ui5.applyModel`, also in *Preview Actions*). The `{ }` button dumps
  the running app's model, the pin restores a captured model after a reload
  - this is the direction that was missing: on the dump it opens an editable
  copy; on that JSON it pushes the values into the running app through the
  same restore path the pin uses, so a table can be filled or a flag flipped
  without changing ABAP. Only the class's own model paths travel (matched
  case-blind, framework state and unknown keys are dropped and named), and
  the app's class has to be open in the editor for the paths to be known.
- **New snippet `z2ui5test`**: an ABAP Unit skeleton for the
  `*.clas.testclasses.abap` include - a `ltd_client` test double
  implementing `z2ui5_if_client` partially (answers `check_on_init` /
  `check_on_navigated` / `check_on_event` / `get_event` from attributes,
  records the displayed view XML and every toast) and a `ltcl_app` test
  class with one test that sets an event, runs `main( )` and asserts the
  toast. Like every shipped snippet it is held to the bundled linter.

## 0.28.0

A review round: every module read against the linter it ships and against
the API contracts it relies on. Bug fixes throughout, no new commands.

- **The bundled property gate reports what the CLI reports, for three more
  rules.** `absent-boolean-overrides-default` never fired in the editor: the
  gate handed the linter's ABAP rules the enum-typed fields of a bound table
  but not the boolean ones whose default is `true`, so a row that omits
  `iconInset` was red in CI and clean here. A class that builds a view and
  never displays it - or builds its views in helper methods the reconstruction
  cannot follow - answered "nothing to check" in the editor while CI reported
  `view-never-displayed`, the flow rules and the ABAP hygiene rules for it;
  the ABAP-side rules now run over such a class too, and "nothing to check"
  is only said when there is indeed no finding. The parity test that holds
  the gate to the linter's own pipeline covers all three with the linter's
  own fixtures.
- **The lightbulb offers every fix `abap2ui5lint --fix` applies.** The
  did-you-mean corrections (a misspelt control, property, aggregation, enum
  value or event parameter) and the deletion of a `json = abap_true` on a
  scalar property were attached by the CLI only - the quick fix, "fix all",
  the Autofix code lens and "Fix Workspace" saw the finding but no fix, in
  ABAP and in XML views alike. The parity test now compares the fixes as
  well, so a fix cannot go missing on one side again.
- **"Suppress on this line" in an XML view now works for an attribute inside a
  multi-line start tag.** The directive was written above the tag's `<`
  line, but the linter records the finding on the attribute's own line and
  reads directives per line - so the comment was placed correctly and
  suppressed nothing. Such a finding now gets an `abap2ui5lint-disable
  <rule>` / `abap2ui5lint-enable` pair around the whole tag, which the linter
  honours; a tag on one line keeps `disable-next-line`. Both are proven
  against the bundled linter.
- **"Check Workspace", "Fix Workspace" and "Update Baseline" look at exactly
  the files the CLI collects.** The sweep used to take every `*.abap` that
  calls the builder - including `*.clas.testclasses.abap`,
  `*.clas.locals_imp.abap` and reports the CLI never looks at - and ignored
  the config's `ignore` patterns and dot-directories. A baseline rebuilt from
  the editor could therefore carry entries CI fails as stale. The sweep now
  follows the CLI's collection rule (`*.clas.abap` and view/fragment XML, no
  `node_modules`, no dot-entries, the config's `ignore` honoured, directories
  included), and the baseline rebuild applies the same rule once more.
- **On vscode.dev, `enum-value-too-new` fires.** The web build's snapshot
  loader attached the enum table and the UI5 version the way the linter does,
  but not the per-value `@since` table the rule reads; the hidden tables are
  now held to the linter's own loader by a test.
- **On vscode.dev, `abap2ui5lint.jsonc` is read the way the CLI reads it.**
  The web build parsed the file as plain JSONC: an unknown key or rule id the
  CLI refuses was accepted, `"distribution": "OpenUI5"` was not recognised
  (which turned `sapui5-only-control` from an error into a hint) and a numeric
  `ui5` stayed a number. The linter's own `parseConfig` validates and
  normalises it now. An `extends` cannot be followed in the browser host and
  is said so in the output channel instead of being dropped silently.
- **Workspace fixes land on the right character in files with a byte-order
  mark.** The sweep read files from disk with the mark kept, the editor's
  document has none, so every fix in such a file was one character off. The
  sweep decodes like the live check does; as a consequence the sweep no
  longer reports `byte-order-mark` for a file on disk - the live check never
  did.
- **`abap2ui5.viewCheck.distribution` can be left undecided.** The setting
  used to default to `sapui5`, which silenced `sapui5-only-control` in every
  workspace that never thought about the distribution - while a configless
  `abap2ui5lint` run reports the control as a hint. The default is now empty,
  meaning "not decided", and the gate answers as the linter does: a hint, and
  the cue to write the distribution into `abap2ui5lint.jsonc`. `sapui5` and
  `openui5` behave as before.
- **A repository with `render: false` no longer hears "view check passed" for
  a render gate that did not run.** The render gate was started regardless of
  the config, came back with an empty report and read as a pass; it is now
  not started, and the message says "render gate off by config". A
  `rules['render-error']` entry with `exclude` patterns is applied against
  the real file's path (the CLI had matched it against the scratch copy in
  the temp directory, where it matched nothing), and its severity reaches the
  Problems panel.
- **A misspelt severity in `abap2ui5.viewCheck.rules` no longer shows as an
  error.** `"some-rule": "critical"` is not a severity the linter knows; it
  used to render every such finding as Error and is shown as Information now.
- **A change to a config named in an `extends` chain is picked up at once.**
  The repo config's cache watched the mtime of the discovered file only, so
  an edit to the base config it extends changed nothing in the editor until
  the extending file was touched; every file in the chain is watched now.
- Changing a setting or a config file re-checked every open document twice;
  once is enough.

- **The `{ }` model button works for a namespace class.** `/UI2/CL_APP` starts
  with a slash, the virtual document's path therefore started with two, and
  the URI validator refused it - the button threw into the host log and did
  visibly nothing. The path uses the file-safe stem now; the raw name stays
  in the header comment.

- **Reloading and revealing an app tab no longer moves it.** `reveal( )`
  MOVES a shown panel to the column it is given, and "Beside" is relative to
  the active group - with three groups every F9 dragged the app tab from
  group 3 to group 2, and with the tab itself active it opened a fourth. An
  existing tab is revealed where it is; "Beside" is where a NEW tab opens.

- **Focus returns to the source only when there is one.** A start from Recent,
  the welcome view, the system search or MCP has no editor, and the previous
  F9's document came back into focus - reopened, even when it had been closed
  since. Such a start forgets the remembered source, and a closed document is
  never reopened.

- **The XML preview no longer freezes after a while.** VS Code drops a hidden
  virtual document after some minutes and asks for it again when the tab
  comes back; the preview read that drop as "tab closed" and stopped
  following the class for good. The open tabs decide now, and being asked
  for the content means the preview is open.

- **A theme or language switch keeps the activation watch running.** The
  preview reloads the version the server already has; nothing about the
  server changed, so a watch waiting behind the "not activated" badge keeps
  waiting instead of being cancelled.

- **No live token in the output channel, no logon parameters in tooltips.**
  A runtime error UI5 reports quotes the page URL - proxy origin and
  capability token included - and it went into the channel users paste into
  issues verbatim; it is redacted like the generated report. The full launch
  URL in the status-bar tooltip and the toolbar tooltip is shown without
  `sap-user`/`sap-password`.

- **`release.yml` accepts an annotated tag.** The retry check compared the
  tag OBJECT's hash with the commit and refused a `workflow_dispatch` retry
  with "already released from commit"; it reads the peeled ref first.

- **`manifest.test.ts` checks two more promises**: every `viewItem == …`
  clause names a contextValue the code sets, and every file the manifest
  points at - the icons, the walkthrough pages - exists.

- **Removing an attribute in the Control Properties view no longer takes its
  neighbour with it.** When two `a( )` calls shared a line, removing the
  second one cut the whole line - the first attribute included, and in the
  last line of a chain everything but the closing `).`. The edit now cuts
  exactly the call it was asked to remove, and keeps the chain balanced.
- **"Add attribute" works on the last control of a chain.** Its block ends
  with `… ).` on the attribute's own line, which the property editor read as
  "not chain style" and refused - on the final control of every chain, in
  all five templates. The new line now goes in front of that `).`, in the
  chain's own layout. A value continued over `&&` lines keeps its
  continuation lines together.
- **Renaming a bound attribute writes the binding path the framework
  derives.** abap2UI5 addresses `DATA mv_title` as `{/MV_TITLE}` - the name
  upper-cased - and F2 wrote the new name into the path as typed:
  `{/mv_header}`, a path that binds to nothing, which is the silently empty
  wire the rename exists to prevent. The identifier is written as typed, the
  path segment upper-cased.
- **F2 refuses a field of a `DATA: BEGIN OF … END OF` structure.** Its
  binding path is nested (`{/MS_DATA/TITLE}`), which the rename deliberately
  leaves alone - so accepting the field renamed its declaration, every
  same-named `TYPES` field and `ls_other-title`, and left the wire behind.
  The structure itself stays renameable, path included.
- **An abbreviation expanded inside a chain closes the containers it opens.**
  `Panel>content>Button` expanded mid-chain used to leave `Panel` and
  `content` open, so the line below the cursor - written for the Page -
  became a child of `content`. The expansion now ends with the `end( )`
  calls the next line's leading `)` completes.
- **F12 on `client->view_display( )` no longer jumps to the class's own
  `view_display`.** Go to Definition looked at the method name alone, and
  every template declares a method of that name. A call on any receiver
  other than `me->` is left to the ABAP extension.
- **The navigation map follows `CAST z2ui5_if_app( NEW zcl_x( ) )` to
  `zcl_x`.** The first Z-name in the call - the interface the result is cast
  to - used to be drawn as the target.
- **`BEGIN OF ENUM` and `BEGIN OF MESH` declare their type,** not a type
  called `ENUM` - which is what the roundtrip-cost annotation and F2 read.
- **A class shown in a diff is not a second class.** The revision side of a
  `git:` diff (and GitLens', the pull-request extensions' and output
  channels' read-only views) has the ABAP language id too, and entered the
  source scan as a duplicate: a second row in the apps tree, and an old
  revision that could shadow the class's inheritance entry. Those schemes
  are excluded; ADT's and every other virtual scheme keep working.
- **Converting XML reports an unquoted attribute.** `enabled=true` is not
  XML and was dropped without a word; the conversion now says so, like it
  does for text content and mismatched tags.
- **Colour swatches follow the builder's ownership rule.** An attribute
  written after `end( )` belongs to the container just closed - the rule
  completion and the view check already applied - not to the last control
  written above it, so a container's colour property gets its swatch even
  when the container has children.
- **Extract to View Method accepts a name starting with `_`,** as ABAP does
  (the framework's own `_bind` and `_event` start that way); the input box
  and the refusal share one rule instead of two copies.
- The property editor never reads a value across a line break (an ABAP
  literal ends at the end of its line), and a `CLASS … DEFINITION` written
  inside a multi-line string template no longer names the class for the
  CodeLens, F9 and the inheritance lookup.

- **A system with an IPv6 address works.** A launch URL such as
  `https://[fd00::10]:44300/...` failed every request with "the hostname does
  not resolve (DNS)": the brackets of the address travelled into the name
  lookup. The preview, the ADT lookups and WebSocket upgrades now connect to
  the address itself.
- **A launch URL typed without its scheme is refused where it is typed.**
  `host:44300/sap/bc/z2ui5?app_start={class}` parses as a URL - with the
  scheme `host:` - so it was accepted, the credentials were stored under the
  origin "null" ("SAP User for null"), and the launch then failed with
  "Invalid URL". A template has to be http or https now.
- **A wrong password no longer lets a WebSocket-using app hammer the system.**
  An app that reopens its WebSocket after the system refused the logon sent
  one failed logon per attempt - the burst that locks an account - and the
  offer to re-enter the credentials never came, because the refusal was not
  reported. The upgrade path now trips the same breaker as every other
  request and reports the 401.
- **WebSocket tunnels are cleaned up when the app gives up first.** A client
  that hung up before the system answered left both ends of the pending
  upgrade open until the proxy stopped.
- **The proxy is stricter about what it forwards and who may ask.** An
  absolute-form request (`GET http://127.0.0.1:<port>/...`) used to be
  forwarded to the system verbatim, token segment included; it is refused. A
  request authorized only by the proxy's cookie is accepted only from the page
  the cookie was planted for - a cross-site `<img>`, iframe or form on another
  local port is refused, told apart by the browser's own `Sec-Fetch-Site`. And
  the `Referer` of a page loaded through a one-shot screenshot URL is
  rewritten to the system's origin like every other, instead of carrying the
  one-shot token on to the system.
- **System cookies scoped to a path work through the proxy.** A cookie the
  system set with `Path=/sap/bc/z2ui5` was never sent back, because the
  proxied requests live under `/__abap2ui5/<token>/...`; the path is rewritten
  to `/`, on pages and on WebSocket handshakes alike. A root-relative redirect
  (`Location: /sap/bc/...`) now lands behind the token too, rather than on the
  cookie alone.
- **The system MCP server ignores browsers.** A request carrying an `Origin`
  header - a page made it, not an MCP client - is answered 404, and a POST
  whose body is not declared `application/json` gets 415, so a cross-site
  "simple" POST can no longer reach a tool.
- **Screenshots: unique file names, no credentials on the command line.** Two
  shots within one second no longer overwrite each other (the name carries
  milliseconds and a counter), and a launch URL carrying `sap-user` or
  `sap-password` has them stripped before the page URL is handed to Chromium
  - the proxy injects the credentials anyway.
- **Class descriptions from the system show `&`, `<` and quotes correctly** in
  "Run an App from the System"; they arrived entity-escaped (`&amp;`) and were
  shown that way.
- **A pasted SAP user is trimmed** before it is stored, so a trailing space
  cannot turn every logon into a failure until the credentials are reset.
- **"Preview View (No System)" survives an empty `viewCheck.command`.** Set
  to `""`, the checker start threw instead of reporting that nothing could be
  started; it is reported like any other failed start now, and a `taskkill`
  that cannot start on Windows no longer surfaces as an uncaught error.

## 0.27.1

Small fixes, and the linter's newest rules.

- **A new project's `npm test` runs again.** app-template grew a `check:all`
  script that chains through its `check:pin` — a script that reads a file out
  of the template's own `scripts/` directory, which a scaffolded project does
  not get and which "New Project from Template" therefore does not write. The
  scaffold copied the chain verbatim, so a new project shipped two scripts
  (`check:all` and the `test` that calls it) that existed and died with
  "missing script". It now takes the links to a dropped script out of the
  commands that survive, and drops a command that was nothing else.
- **The bundled view check runs the linter's current rules** — thirteen more
  than the last release. Among them the flow rules that read a method's
  statement sequence (a popup rebuilt on every roundtrip, a display behind a
  `nav_app_call`, the same slot displayed twice), an event raised in a
  spelling its handler does not have, a library SAP deprecated whole, a
  `DELETE` inside the `LOOP` that reads the table, and the abapGit
  round-trip family (BOM, CRLF, trailing whitespace, a missing final
  newline). Eight closed-set rules now name the one candidate a misspelling
  can only have meant and offer a Quick Fix that writes it.
- **`client->` hover and completion match the framework again**: the bundled
  `z2ui5_if_client` reference is back in sync with the interface, including
  the documentation `message_box_display` gained.

## 0.27.0

More of the extension in the browser, and a faster editor everywhere.

- **Three more features work on vscode.dev, github.dev and browser-based
  Business Application Studio:** the **App Navigation Map**, the **Control
  Properties** view and the **abap2UI5 Findings** tree now run in the web
  host too. The findings tree fills from the web view check; only "Add to
  the Baseline" stays desktop-only (a baseline is a file on disk) and says
  so instead of failing.
- **Less work per keystroke.** The view check and the Autofix CodeLens now
  reuse the reconstruction the language features already computed, instead
  of parsing the class a second time on every pause and every lens pass.
- **"Check All Views in the Workspace" is faster on large repositories:**
  the file reads run concurrently ahead of the checks, and the progress
  notification updates in batches instead of per file. Results and their
  order are unchanged.
- **Lower memory footprint in big workspaces:** the app-class index (the one
  behind F9 and the apps tree recognising inherited `z2ui5_if_app`) keeps
  two facts per class instead of every class's full source, and the inline
  roundtrip-cost annotation bounds its mock-file cache.
- **Faster window startup:** the extension no longer activates in every
  window (`onStartupFinished`). It activates when ABAP or view XML is
  around — and for MCP clients VS Code activates it on demand through the
  MCP provider contribution, so agents see the abap2UI5 servers exactly as
  before.
- **Cleaner packaging:** the production build now cleans its output
  directories first, so a locally built `.vsix` can no longer ship stale
  files left behind by earlier dev or test builds.
- **A settings reference in the README**, generated from the manifest so it
  cannot drift, and an accurate description of the test suite.
- For the ecosystem: the weekly bump workflows can now be fired by the
  upstream repositories on merge (`repository_dispatch`), so a new linter
  rule or template change can reach the editor the same day.

## 0.26.0

An audit pass: five reviews over the whole extension produced a list of
defects, and this closes it. Most of these you will notice as things that
stop going wrong.

- **Credentials stay out of the logs.** A launch URL carrying `sap-user` or
  `sap-password` used to reach the "abap2UI5 Traffic" channel — and the
  traffic an MCP agent can read — in full. Both are redacted now. Screenshots
  authorize with a token that is retired the moment it is used, instead of
  one that sat in the browser's command line for the life of the process.
- **Reload on activation survives a wrong password.** A single 401 used to
  switch the activation watch off for the rest of the window, silently: you
  re-entered your credentials, everything else recovered, and the preview
  simply never reloaded again until you reopened the window.
- **F9 and the CodeLens follow the branch you switch to.** Classes that
  arrive through `git pull` or a branch switch are picked up now, so an app
  that inherits its `z2ui5_if_app` from a base class stops going quiet after
  a checkout.
- **The view check no longer overstates itself.** "View check passed" is only
  said when the render gate actually reported; a timeout, a crash or an
  unreadable report says so. Installing the render gate after a failed start
  works without reloading the window, and pointing `mcp.reposRoot` at a local
  linter checkout is noticed the same way the other settings are.
- **Findings stay honest in the background.** Turning a rule off, rebuilding
  the baseline or pulling a changed `abap2ui5lint.jsonc` now re-checks every
  open file, not just the visible ones, so a background tab cannot keep
  showing findings the repository has waived. On vscode.dev the live check and
  the workspace sweep finally agree on which files a config excludes, and
  editing while a workspace check runs no longer wipes the squiggles it just
  produced.
- **The editor keeps up while you type.** The ABAP scan behind completion,
  hover, CodeLens, colours and the inline annotations runs once per edit
  instead of six to eight times, and the apps tree stops re-reading the
  workspace every time you save or click one of its entries. Large classes
  and large workspaces are where you will feel it.
- **Two new ways to follow a wire.** Control ids complete inside
  `set_focus( )`, `by_id =` and `control_by_id( )` — the literals where a typo
  used to fail silently — and putting the cursor on an id or an event name
  highlights its other end.
- **Renaming an attribute rejects a name that would not compile.** `F2` used
  to accept `mv-title` and rewrite the declaration and every use into ABAP the
  system refuses.
- **The property editor edits the control you are looking at.** An edit sent
  while the form was moving to another control could land on the wrong one.
- **The wizards say what went wrong.** "New App from Template" no longer ends
  in silence in a read-only editor, and a failed "New Project from Template"
  names the file it could not write and how much it had created, instead of
  leaving a half-written folder that the next attempt refuses.
- **Turning the MCP system server off really stops it,** including clients
  that were already connected, and a malformed request from one MCP client no
  longer takes the rest of a batch down with it.

## 0.25.1

A dedicated polish pass: 138 small improvements, none of them a new
subsystem, all of them the kind of detail you notice daily.

- **Messages act, not just inform.** "Show Log", "Show Problems", "Open
  Baseline", "Open abap2ui5lint.jsonc" and "Set Launch URL" buttons appear on
  the messages that used to just point somewhere; the invalid-launch-URL
  message quotes the offending template; the screenshot toast names the file;
  proper pluralization everywhere ("1 finding", "3 findings" - never
  "1 fix(es)"); button labels, picker titles and command titles follow one
  consistent style, and every command now carries the `abap2UI5` category
  instead of a hand-written title prefix.
- **The preview remembers more.** The device width survives closing the
  preview, "Save As…" starts in the folder you last picked, screenshots are
  pruned to the newest 20 instead of accumulating forever, and additional
  logon languages can be added to the language picker
  (`abap2ui5.previewLanguages`, the counterpart of `previewThemes`).
- **Waiting has an exit.** The connection check runs as a cancellable
  notification with a 30-second probe deadline (a cold ICF service is no
  longer misdiagnosed as a network problem), the render-gate install can be
  cancelled during the Chromium download and no longer freezes the window
  while deleting an old install, and a failed system search says so in the
  picker instead of looking like "no matches".
- **Completion got opinionated.** Deprecated controls and members sort below
  their living siblings, enum values keep their declaration order (Default
  first) and show their type, WHEN completion shows how often each event is
  raised, typing `(` accepts the highlighted client method and opens
  signature help, and `lo_http_client-&gt;` no longer gets abap2UI5 hover -
  only the real `client-&gt;` does. Signature help works on continuation
  lines and highlights the right parameter even when names overlap.
- **Findings read better.** All obsolete-API rules render strikethrough,
  "does nothing" findings render faded, quick-fix titles name what they
  change ("fix obsolete-binder on _bind_edit"), the findings tree shows
  per-finding severity icons and opens at the exact column, and the web
  check sweeps `fragment.xml` files, names the file in its progress and
  says when it hit its file cap.
- **The tools speak up.** The wizard preselects the name part of
  `zcl_my_app`, names every conflicting file and the exact invalid
  character, and opens the starter class instead of reloading the window;
  converting a `Dialog` emits `popup_display`; the navigation map has hover
  tooltips, a Refresh button and a truncation note; the MCP tools return
  count/summary lines an agent can branch on; a new Popup-Close snippet
  completes the popup round trip.
- **Housekeeping:** CI cancels superseded runs and every workflow has a
  timeout; the generator scripts fail fast on stalled fetches; `test:grep`
  runs one slice of the suite; the walkthrough no longer references a 🎯
  button that doesn't exist; log redaction also covers Authorization
  headers.

## 0.25.0

The result of a full adversarial review of the extension: over sixty bugs
fixed, the per-keystroke hot paths measured and cut down, and a round of
features that the existing plumbing had almost finished anyway. The
highlights, by surface:

- **The preview's badges now act.** The "not activated" badge offers
  **Activate** directly (reloading only showed the old version - the exact
  trap the badge warns about), the runtime-error badge jumps to the source
  line it already knew about (it used to only write it to the log), and when
  the activation watch gives up after ten minutes it now says so in the
  preview instead of leaving the badge promising a reload that will never
  come. The welcome screen offers to relaunch the last app after a window
  reload, the screenshot button captures at the preview's current device
  width (desktop/tablet/phone), and the status-bar entry opens a small menu -
  Reload, move the preview, open in the browser, screenshot, connection
  check - instead of only reloading. Custom UI5 themes can be added to the
  theme picker via the new `abap2ui5.previewThemes` setting.
- **Two previews could end up running the same app.** Changing
  `abap2ui5.openMode` in the settings (rather than through "Move Preview")
  and pressing F9 left the old surface alive: every save reloaded the app
  twice, and closing the leftover tab killed the status bar for the panel
  that was still showing the app. F9 now reconciles the surfaces the way the
  move command always did. A launch canceled at the credentials prompt no
  longer lands in "Recently launched".
- **The render gate installs reliably again.** The rolling bundle
  (`viewCheck.rollingBundle`) was uninstallable from the second time on - the
  "content must never change" integrity check applied to the one URL whose
  content changes by design. A stalled download no longer disables installing
  for the rest of the session (it times out, can be cancelled, and says what
  happened), and the new "Update Render Gate" command shows the installed
  digest next to the pinned linter commit before refreshing.
- **The proxy fails closed, and two windows stop fighting.** During the short
  window while the proxy shuts down, a request without the token cookie was
  accepted instead of refused (nothing was forwarded - the credentials were
  already gone - but the gate is now checked first and fails closed, and both
  the path token and the cookie are compared timing-safe). The auth cookie is
  now scoped per proxy port, so two VS Code windows pointed at two systems no
  longer overwrite each other's cookie and blank each other's preview.
  Stopping or switching systems no longer waits up to two minutes for a
  hanging request, a failed port bind no longer leaves a half-started proxy
  that hands out `port: undefined`, and **WebSocket connections are now
  forwarded** - an app using them found the tunnel dead before.
- **Correct credentials could get locked out.** The background UI5-version
  probe ran without the launch URL's `sap-client`; on systems whose default
  client rejects the logon it tripped the proxy's 401 breaker with perfectly
  valid credentials - breaking the running app, prompting for a re-entry, and
  counting a real failed logon toward the system's lockout, once per F9. The
  probe now carries the client and can no longer trip the breaker. "Check
  System Connection" gained a client-mismatch probe that diagnoses exactly
  this setup, and its TLS classification now recognises the private-CA error
  codes (`UNABLE_TO_GET_ISSUER_CERT*`). Credentials migrated from pre-0.14
  installs can be deleted again by "Clear Stored SAP Credentials", and adding
  a system under an already-used name no longer activates the old one.
- **A cancelled check no longer leaks a browser.** On macOS and Linux,
  killing a running checker killed only the wrapper process - the linter and
  its Chromium kept running (the Windows path always killed the tree). The
  whole process group dies now, a closed preview panel kills its render
  instead of letting Chromium finish for nobody, and checker output with
  umlauts can no longer be corrupted at a chunk boundary.
- **The editor and CI disagree less.** Classes on a frozen view builder are
  reported as `frozen-view-builder` in the editor (they were "nothing to
  check" while CI failed them), `rules.*.exclude` patterns anchored to the
  repository root now match in the editor too, the suppress quick fix places
  its directive on the right line in CRLF files (it could land inside a start
  tag and break the XML), diagnostics are cleared when a file stops being
  checkable, workspace-check results no longer land on text that changed
  during the sweep, and rebuilding the baseline in a repository with nested
  configs no longer writes entries CI would immediately call stale. A changed
  baseline file (a `git pull`) now triggers a re-check on desktop, and the
  web build reacts to settings changes without waiting for a keystroke.
- **Baselines and fixes with more control.** "Fix All in Workspace" and
  "Extract View" open VS Code's refactor preview instead of applying blind,
  a rule group in the findings view can be baselined as one action, the
  suppress quick fix has a "with a reason" variant, the findings status-bar
  item opens the abap2UI5 findings view rather than the generic Problems
  panel - and **"Check All Views in Workspace" now works on vscode.dev and
  Business Application Studio** too.
- **Apps are recognised the way teams actually write them.**
  `INTERFACES: if_something, z2ui5_if_app.` - the interface anywhere in a
  chained declaration - is an app now (only the first position was), and a
  leading `CLASS ... DEFINITION DEFERRED.` no longer hides a class's
  superclass, which silently disabled the inheritance lookup for exactly the
  base-class pattern it exists for.
- **Completion and hover answer for the right control.** An attribute written
  after `)->end( )` belongs to the closed container - the builder and the
  linter always knew, completion and hover now agree instead of offering the
  inner control's members and then squiggling the accepted offer. `client->`
  hover and completion stay quiet in comments and string literals,
  go-to-definition on a binding path no longer lands on a commented-out
  declaration, `DATA: BEGIN OF ...` blocks no longer annotate `BEGIN` and
  `END` as roundtrip cost, and a `>` inside a quoted XML attribute no longer
  kills completion for the rest of the tag.
- **New language smarts**: signature help for `client->` methods, completion
  inside `WHEN '...'` offering the events the view actually raises, a warning
  lens on an `_event( )` no `WHEN` branch handles, deprecation as an inline
  annotation (toggle: `abap2ui5.inlineDeprecated`), completion for `xmlns`
  library values, and the default aggregation marked in member completion.
  Events raised with a nested `VALUE #( )` before the name are now found by
  F2, go-to-definition and the lenses, and `WHEN 'A' OR 'B'` branches count
  all their alternatives.
- **F2 on an attribute stays inside its wires.** Renaming `title` no longer
  rewrites a same-named component inside `{/MT_TAB/TITLE}` paths or `TYPES`
  blocks (and structure components, whose relative bindings F2 cannot track,
  are honestly not offered for rename any more). Inspect mode finds the
  builder call for a control inside an aggregation template instead of the
  first control in the document, and "Extract View" no longer writes a broken
  class when methods are declared in a chain or the file holds two classes.
- **Converting XML views got sharper.** Event handlers become
  `client->_event( \`ON_PRESS\` )` wires with a TODO instead of dead string
  literals, lines longer than ABAP's 255-character limit are split with `&&`
  (they failed the abapGit import before), entity text like `&amp;` survives
  the abbreviation round-trip, and Emmet abbreviations learned groups and
  counters (`(Label+Input)*3`, `Button$*3`). The XML preview follows the
  cursor (the ABAP side highlights the matching XML line), maps findings to
  the opening tag instead of sometimes the closing one, and the navigation
  map draws no arrows for commented-out `nav_app_call`s - and its arrows are
  clickable now, jumping to the call.
- **The example search tells the truth.** Commented-out chains no longer
  count as (or rank) examples, the three remote catalogues are fetched in
  parallel instead of one after another, the corpus walk no longer freezes
  the extension host, a remote hit opens read-only in the editor instead of
  bouncing to github.com, and the day cache revalidates with ETags.
- **The MCP surface grew and locked down.** New tools: `check_view_source`
  (the bundled view check over agent-supplied source), `get_traffic` (the
  proxy's recent roundtrip log), and a `viewport` parameter plus `sap-ui-theme`
  support for `run_app_on_system`. Turning `abap2ui5.mcp.system` off now
  actually stops the running server (a connected client kept its access
  before), its token is compared timing-safe, the servers are registered even
  in a window without ABAP files, and the new "Show MCP Status" command says
  what the registration resolved. Screenshots work for namespaced classes
  (`/UI2/CL_...`) and the file name can no longer be steered outside the
  storage folder.
- **Hardening and housekeeping**: releases run the test suite before
  publishing, `abap2ui5.systems` and `abap2ui5.launchUrlTemplate` are
  restricted in untrusted workspaces (a cloned repository could point F9 - and
  the credential prompt - at its own host), the apps tree notices files
  changed by a `git pull`, the `.vsix` no longer ships `package-lock.json`,
  and the per-keystroke paths (live check, code lens, rename, inline
  annotations, completion docs) each do their expensive work once per
  document version instead of once per consumer.

- **The icon rules now judge `.view.xml` files too.** An unknown or too-new
  `sap-icon://` name was reported by CI and not by the editor whenever it sat
  in a view or fragment XML file rather than in an ABAP class - the icon scan
  was not reachable from the in-process gate. It is now, so both paths judge
  the same file the same way.
- **Fewer false positives from the view check.** A relative binding path under
  a slot the class element-binds (`cs_event-bind_element`) has a context at
  runtime that no static analysis can see. The linter knows that and accepts
  the path; the editor did not and squiggled it. It now asks the same
  question, per view document rather than per class.
- **Two more rules reach the editor**: the picker whose bound value has no
  format, and the enum-typed row field left unset on an insert - the second is
  a runtime error in UI5's strict validation, which takes the binding update
  and the view down with it.

- **F9 recognises an app that INHERITS `z2ui5_if_app`.** A shared base class
  carrying the interface and the lifecycle methods, with each app redefining
  them, is a common way to keep a team's apps uniform - and the extension
  recognised none of those apps: it read the interface out of the class in
  front of it, so F9, the "Run"/"Activate & reload" CodeLens, the abap2UI5
  Apps tree and the navigation map all stayed silent on the very classes a
  developer works in every day. The inheritance chain is now followed, over
  as many levels as it has, using the classes the window can see (the
  workspace's files plus everything open, so it works against ADT too). A
  base class this window cannot see still means "not an app" - the same
  answer as before, rather than a guess.
  ([#81](https://github.com/abap2UI5/vscode-extension/issues/81))
- **The view check works again in the browser.** On vscode.dev and browser-
  based BAS every check threw before it produced anything, and the error was
  swallowed by design, so the whole feature was silently dead: no squiggles,
  no Problems entries, no completion metadata - with nothing anywhere saying
  why.
- **The editor reports the findings CI reports.** Five rules never fired in
  the editor although the linter reports them on the same file:
  `unknown-model`, `json-bind-on-scalar-property`,
  `raw-javascript-to-frontend`, and the three structural ones that assert at
  RUNTIME - `excess-shut`, `duplicate-property` and
  `attribute-without-element`. The icon rules (`unknown-icon`,
  `icon-too-new`, `icon-removed`) had never fired in the editor at all, and
  the configured minimum UI5 version now reaches them, so a repository with a
  higher floor is judged against its own floor.
- **"Fix All Views in the Workspace" no longer corrupts unsaved files.** A
  class that was open with unsaved changes AND on disk was checked against the
  version on DISK, and the resulting fixes were then applied to the buffer -
  so every fix after the first difference landed a few characters off, in the
  middle of a token. Open files are now checked as they stand, and a file
  edited while the sweep runs is skipped and reported instead of edited blind.
  The same mismatch had put the workspace check's squiggles on the wrong
  lines.
- **Format Document agrees with the linter.** It worked the chain layout out
  for itself and was measurably stricter than `chain-house-layout`: eight of
  the 637 builder classes in samples-controls would have been re-indented
  although the rule calls them correct. It now applies the linter's own
  layout fixes, so formatting and CI cannot disagree.
- **Redirects from the system reach the preview.** A `Location` header that
  spelled the host in another case, or its port differently, was not rewritten
  onto the local proxy - the browser then followed it to the system directly,
  without the injected credentials, and the preview stayed white.
- **Reload-on-activation survives a system switch.** One launch against a
  system whose `/sap/bc/adt` is closed used to switch the feature off for
  every other system too, until the window was reloaded.
- **Fewer wrong answers from the language features.** A commented-out
  argument inside a builder call decided which control completion, hover and
  the property editor were talking about; a doubled quote (`` `it``s fine` ``)
  truncated a value, and rewriting it from the property editor corrupted the
  literal; a commented-out `WHEN` branch was where Go-to-Definition landed and
  what F2 renamed; `control_by_id` mentioned in a comment made the next
  literal look like a control id. String templates with embedded expressions
  (`|val { get( 'a|b' ) }|`) no longer swallow the rest of the line.
- **"Show Examples for this Control" finds most of the corpus.** It matched
  only `tag( n = \`Button\` )` and not the positional `tag( \`Button\` )`, which
  is what the XML converter emits and most of what the sample catalogues
  contain - so common sap.m controls returned no local hits at all. Hits in
  samples-stack now link to the branch their file is actually on instead of
  404ing.
- **The view preview and the screenshot cannot hang the panel any more.** Both
  run the checker with a timeout and kill the whole process tree, as the view
  check already did; a Windows path with a space in it (`C:\Users\John
  Smith\...`) no longer breaks either of them, nor a `viewCheck.command`
  pointing at `C:\Program Files\nodejs\node.exe`.
- **The render gate verifies what it downloads** before extracting or running
  it, and the extension's second local listener (the System MCP server) now
  refuses a non-loopback `Host` exactly as the auth proxy does.
- **The preview's toolbar cannot be spoofed by the app it shows.** The
  embedded app could post the host's own messages and rewrite the class name,
  the system URL shown under it and the reload target.
- **Desktop-only commands are hidden in the browser.** The editor-title play
  button and F9 appeared on vscode.dev, where those commands do not exist, and
  answered "command not found".

- **The `client->` hover links to the published Client API Reference.** The
  hover shows a method's signature and ABAP Doc, but it was a dead end: no
  way to read on - the parameter tables, the constants, the neighbouring
  methods of the same group. Every hover now ends with a "Client API
  Reference" link to the generated page on the documentation site, deep-linked
  straight to the method's own heading (`client->view_display` opens at
  `#view-display`), so the full reference is one click from the code.
- **"Show Examples for this Control" works without a single clone.** The
  command used to read only the local checkouts under
  `abap2ui5.mcp.reposRoot` - and the beginner most in need of an example is
  exactly the person who has cloned nothing yet, so they got an empty
  result. Each sample repository without a local checkout is now answered
  from the `catalogue.json` it commits at its root, fetched from GitHub and
  cached for a day: those hits name whole samples - the ports that
  demonstrate the control first - and open on github.com at the class. A
  local checkout stays the primary source and always wins for its
  repository (it is searched line by line and opens in the editor); a
  failed fetch quietly falls back to the previous behavior. Only when
  there is no checkout AND no fetched catalogue does the command say so,
  offering to open the setting or retry the download.
- **"Check System Connection" diagnoses a white preview.** The most common
  first-run failure is a launch URL that is slightly wrong, and its symptom
  is the least helpful one possible: an empty white frame. The new command
  probes the configured system the way F9 would - the same URL expansion,
  the same stored credentials, the same proxy plumbing - and reports step by
  step where a launch ends: the URL's shape (`{class}` placeholder, scheme),
  the host (DNS, port, TLS certificate, VPN), the HTTP status (401/403 with
  the system's own words and whether basic auth is offered at all, 404 with
  the SICF hint and the path that failed), and whether a 200 actually is an
  abap2UI5 bootstrap page rather than a logon form or something else
  entirely. Each failing step names its fix; the full stepwise report lands
  in the abap2UI5 output log. The preview's "taking longer than usual"
  overlay and the getting-started walkthrough offer the check right where
  the wall is usually hit.

## 0.24.4

- **A launch URL without a path loads past its first request.** (#60) The
  preview swaps the system's origin for the local proxy's
  `http://127.0.0.1:<port>/__abap2ui5/<token>` prefix. For
  `https://host/sap/bc/z2ui5?app_start=X` that leaves the token as a
  directory; for `https://host?app_start=X` it left the token as the LAST
  PATH SEGMENT - which a browser drops when resolving every relative url on
  the page. The UI5 bootstrap and every module were then asked for as
  `/__abap2ui5/<resource>`, token gone, nothing loaded - a white preview
  whose only trace on the system was the initial GET, with the roundtrip
  POST never arriving. The frame URL is now rebuilt from the parsed launch
  URL (`pathname` is never empty), so the token is always followed by `/`
  and survives resolution.

  Rebuilding instead of substring-replacing also fixes a quieter miss: a
  launch URL that never spells its normalised origin verbatim (an uppercase
  host, an explicit `:443`) left `replace(origin, proxyOrigin)` a no-op, and
  the iframe loaded the system directly - without the credentials only the
  proxy can inject.
- **The proxy's own cookie now travels from the framed page.** The token
  cookie that authorizes absolute-path requests (`/sap/public/...`) was
  planted `SameSite=Lax` - but the app page sits in an iframe whose
  top-level document is the `vscode-webview://` origin, so every request it
  makes counts as cross-site and a Lax cookie stays home. It is
  `SameSite=None; Secure` now, the same pair the SAP session cookies are
  already preserved with, and loopback is a trustworthy origin so Chromium
  accepts it over plain http.

## 0.24.3

- **The preview is clickable.** Twice now this was answered as a handshake
  problem, and twice the app kept eating every click. It is not a handshake
  problem. `sap/ui/security/FrameOptions` blocks the document the moment it
  finds itself framed - a capture-phase listener that calls `preventDefault( )`
  on every input event - and lifts that block only from
  `_applyState(bRunnable, bParentUnlocked)`, which needs BOTH flags. The
  preview can supply `bParentUnlocked` and never `bRunnable`:

  - `bRunnable` needs a same-origin parent, or an allowlist that matches the
    parent's origin. Ours is `vscode-webview://<id>` - not the system's, and in
    nobody's allowlist.
  - the first message from the parent runs `_check( )` *before* the
    "parent-unlocked" branch, and `_check( )` without an allowlist ends in
    `_callback(false)`.

  So 0.24.1's answer was correct on the wire and still could not win. The
  proxy now serves the bootstrap with `sap-ui-frameOptions="allow"` instead,
  which is defensible exactly here: frame protection stops a FOREIGN page from
  framing an SAP app to harvest clicks, and the framing page is this extension,
  loading a url it built itself over loopback behind a capability token.

## 0.24.2

- **A rejected logon stops at the first request, and says what the system
  said.** One wrong password used to become one failed logon per resource:
  the proxy puts the same credentials on every request a UI5 page makes, so a
  single F9 was observed sending eleven 401s within seconds - two of them in
  the same second. A system with a lockout policy counts every one of them, so
  a typo could cost the user their account. The proxy now stops asking after
  the first 401 and answers the remaining requests itself, until credentials
  are entered again (which every F9 does). The ADT lookups, which run on a
  timer rather than on a keystroke, stop with it.
- **"HTTP 401" alone was never a diagnosis.** It fits a wrong password, a
  locked user, an expired one, a client that refuses logons, and a system that
  does not offer basic auth at all - and the extension had nothing else to
  offer. The rejection now carries the `WWW-Authenticate` header (a 401
  *without* one is not asking for a password, and no amount of retyping helps)
  and the system's own sentence, taken from the rejection page and redacted,
  both in the log and in the message that offers to re-enter the credentials.

## 0.24.1

- **The render gate works against a system again.** 0.24.0 taught the view
  check to see documents opened through ADT, and then started its checker in
  the workspace folder of whatever it was checking. For an ADT document that
  folder is a `repotree-v1` route, not a directory - and `spawn` answers
  `ENOENT` for a working directory that is not there exactly as it does for a
  missing executable, naming the COMMAND in both messages. So it read as
  *"node could not be started"*, and the remedy offered was to install the
  render gate: 275 MB, after which the next check failed the same way and
  offered again. Four rounds is a gigabyte and no working gate.

  The preview never had this - it runs in a scratch directory - which is why
  the same class photographed fine while the check refused. `committedText`
  already guards the same way; this was the one call site that did not.
- **F9 apps react to clicks - this time against the real protocol.** 0.24.0
  claimed this and did not deliver it: the answer it posted was an invented
  JSON envelope with a `sentinel` field, and `sap/ui/security/FrameOptions`
  never sends or reads such a thing. Its wire format is two plain strings, and
  it drops everything else before looking:

  ```js
  if (oSource === FrameOptions.__self || oSource == null ||
      typeof sData !== "string" ||
      sData.indexOf("SAPFrameProtection*") === -1) { return; }
  ```

  So the app asked with `SAPFrameProtection*require-origin`, the preview
  replied with an object nobody parsed, and after ten seconds UI5 logged
  *"waiting for a response from parent window"* and blocked the frame - the
  app rendered and then ignored every click, exactly as before. It answers
  `SAPFrameProtection*parent-unlocked` now, which is the reply that unlocks
  (`_applyState(false, true)`) rather than `parent-origin`, which only proves
  the parent is alive.

## 0.24.0

- **The scaffold hands out the MCP server's new name.** `abap2UI5/ai-mcp` is
  `abap2UI5/mcp-server`, and `src/data/app-template.json` - the snapshot a new
  project is written from - still carried the old one, so every project created
  since the rename got an `AGENTS.md` pointing at a repository that only exists
  through GitHub's redirect. Regenerated; the same run picked up two script
  entries the template had added in the meantime. Nothing in CI compares this
  snapshot to app-template's `main` on purpose (this repository's build must not
  go red when another repository merges), which is exactly the window that let
  it drift - so `AGENTS.md` now says that out loud instead of claiming the
  weekly bump is a check. The remaining `ai-mcp` strings are the deliberate
  ones: the directory aliases every existing checkout is still found under, and
  this file's own history.

- **The MCP server comes from npm now.** The fallback when there is no local
  checkout was `npx --yes github:abap2UI5/mcp-server`: a clone of whatever
  `main` held that minute, plus its install, every cold start. It is
  `npx --yes @abap2ui5/mcp-server` since that package exists - an immutable
  tarball of a tested release, and a much shorter first start. Left unpinned on
  purpose: the server's compatibility is with the corpora it reads, not with
  this extension, so a version fixed here would invent a coupling and then need
  an extension release behind every server release.

- **`npm run check`.** The four commands `AGENTS.md` has always asked for before
  pushing, under the name every repository in the ecosystem uses for them.

- **One command that writes the bug report for you.** *abap2UI5: Copy
  Diagnostics for a Bug Report* collects what a diagnosis actually needs and
  puts it in your clipboard and in an editor tab: every open ABAP document
  with its **uri scheme**, whether the check considers it checkable, whether
  it builds a view, which config governs it and how many findings it carries -
  plus the versions, the ABAP extensions installed alongside, the settings you
  changed, the render gate's state, and the last 400 log lines.

  The scheme is the point. A window can hold a checked-out repository and
  classes opened straight from a system through ADT at the same time, and
  almost every difference in behaviour between the two comes down to which of
  them a document is - invisible in a screenshot, and until now invisible in
  the log too. The check's own log lines carry it now, along with the config
  that governed each one.

  Hostnames, credentials in urls, `sap-user` style parameters and the proxy's
  own token are removed before you see it; the report opens in a tab so you
  can read it before pasting rather than taking that on trust. Ports survive,
  since "which port did it even try" is usually part of the answer.

- **The system server's `run_app` is now `run_app_on_system`.** Both MCP
  servers this extension registers live in one window, and the abap2UI5 server
  (ai-mcp) already had a `run_app` — a build of the transpiled sandbox, no
  system involved. This one runs a class on a real system through the auth
  proxy. One name for the two of them left the agent guessing which it was
  calling; the name now says.

- **Apps you launch with F9 react to clicks again.** A system configured with
  `sap-ui-frameOptions=trusted` lets its app run in an iframe only after asking
  the embedding window for permission. Nothing answered, so UI5 waited ten
  seconds and then blocked the frame: the app rendered and then ignored every
  click, with one line in the console to say why. The preview is the window
  that embedded it — it answers now.

- **The systemless preview can take a picture.** *Preview View (No System)*
  shipped against a checker option that no published bundle contained, so the
  render gate installed perfectly and then refused the only thing it was
  installed for. Reinstalling fetched the same bundle again, which is why the
  advice to do so was a loop; the message says what actually helps, and the
  pinned checker is now one that knows the option.

- **Working straight against a system, without a checked-out repository.**
  Six surfaces asked what files exist, which answers nothing when a class is a
  document opened through ADT rather than a file on disk: the app list and the
  findings tree stayed empty, the navigation map drew nothing, *Check All
  Views* reported "no checkable files", Ctrl+T found no methods, and the
  preview never found its mock data. All of them now see the open documents
  too — and the findings tree had been throwing away findings the check was
  already producing. What cannot be enumerated that way is said out loud
  rather than reported as an empty workspace.

- **Which view-check rules are active is now a setting.** A repository's
  `abap2ui5lint.jsonc` could always switch a rule off or move its severity,
  but that file is the project's shared answer and needs one to exist.
  `abap2ui5.viewCheck.rules` says the same thing per person and per workspace:
  a rule id maps to `false`, to a severity, or to `{ severity, exclude }`.

  ```json
  "abap2ui5.viewCheck.rules": {
    "unknown-binding-path": false,
    "control-too-new": "warning"
  }
  ```

  The repository still wins for every rule it names — editor and CI
  disagreeing about the same file is the one thing this must not cause — and
  the setting decides the rest. Since nobody knows rule ids by heart, the
  lightbulb on a finding now offers *turn off <rule> in this workspace*, which
  writes the id for you and offers to undo it.

- **Right-click has an abap2UI5 menu** in ABAP classes and view XML: run and
  activate, the three ways to look at a view, check and fix, and the three
  editing actions — one entry rather than ten loose ones.

- **Fixes to what the reconstructed XML view points at.** Switching to
  another class made the preview follow it before the re-render landed, and a
  jump from an XML line during that window used the previous class's offsets
  against the new source - landing somewhere arbitrary in it. It refuses
  instead, until the render it belongs to exists. And findings that cannot be
  recomputed on a half-typed buffer are now cleared rather than left pinned to
  lines the re-render has already moved.

- **Two things that failed silently now say so.** Picking an app from the
  system search and having nothing happen was a possible outcome: starting it
  talks to a system, and a refusal had nowhere to land. Same for the property
  editor, where an edit that did not apply looked exactly like one that did -
  the field showed the new value and the class still said the old one.

- **Two lists that explain themselves.** An empty tree with no explanation is
  indistinguishable from a broken one. The app list says what it collects and
  offers the two commands that fill it; the findings tree points at the
  workspace check. The app list also carries the system search in its title
  bar — the rest of the app landscape lives there, and looking for it started
  in the palette — and a tree item can hand you its class name to paste.

## 0.23.0

- **"New Project from Template" now hands out the real template.** The command
  wrote its own hand-typed copy of
  [abap2UI5/app-template](https://github.com/abap2UI5/app-template)'s files,
  and that copy had drifted: it installed `@abap2ui5/linter` 0.1.1 while the
  ecosystem was on 0.2.1, it pinned no framework release at all — so abaplint
  resolved abap2UI5's moving default branch and a rename over there could turn
  into a red build in your brand-new project — it left out the
  `chain-house-layout` rule the guide tells you a gate applies, and it wrote no
  `AGENTS.md`, so an assistant opening the new project found nothing to read.

  A project created from the IDE now gets app-template's own
  `abaplint.jsonc`, `abap2ui5lint.jsonc`, `AGENTS.md` (the complete
  app-building guide), `.claude/settings.json` permission allowlist,
  `.gitattributes`, `.gitignore` and Dependabot config, the pinned versions
  from its `package.json`, and a CI workflow running the abap2UI5-linter's own
  GitHub Action at the same pin the template uses. It is still generated
  rather than cloned — the command works in vscode.dev, where there is no git
  — but from a snapshot that is regenerated weekly and gated by the test
  suite, so it cannot quietly drift again.

- **An opt-in rule your `abap2ui5lint.jsonc` switches on is now reported in
  the editor too.** `chain-house-layout` — the builder-chain layout rule
  abap2UI5/app-template enables — was never produced by the in-editor gate,
  whatever your config said, so CI flagged a drifted chain and the editor
  stayed silent about it. That was the last piece of the editor/CI split. The
  first thing it turns up is in this extension's own gallery: the empty
  template's chain was laid out flat, and it is now indented per level like
  the rest.

- **Fixes from a pass over the whole extension.** Nothing here is new
  behaviour; all of it is behaviour that was supposed to work already.

  **The preview survives a system that drops a connection.** A SAP system
  resetting the socket while an answer was still arriving took the whole
  extension host down with it. Loads the preview cancels (every reload cancels
  a few) now stop the request on the system too, instead of leaving it working
  on an answer nobody is waiting for. Session cookies from systems configured
  for cross-site use are no longer dropped, a logon page in a single-byte
  charset keeps its umlauts, and the proxy's own token stays out of the output
  channels — it used to ride along in the traffic log, where pasting the log
  into an issue handed over a working authorized url.

  **The render gate cannot pile up any more.** It had no time limit and was
  never killed: on a slow line every save started another one and none of them
  ever went away. It now gives up after three minutes, or as soon as you have
  moved on from what it was rendering. On Windows it also works at all when
  your user name has a space in it — the scratch file arrived as two arguments
  and the gate answered "no JSON" for good — and `viewCheck.command` /
  `mcp.command` accept a quoted program path.

  **Completion, hover and the outline read ``tag( `Button` )``.** The
  positional spelling is what "Convert XML View to Builder Chain" writes and
  what the samples use, and only half the extension understood it: converted
  code got no completions, and the outline showed every element as `?`.

  **F2 rename finds both ends of a wire again.** One apostrophe in one comment
  ("don't") used to hide every control id after it, so the rename went through
  on one end and left the other pointing at the old name — silently, which is
  the whole defect the rename exists to prevent. The formatter is no longer
  fooled by a commented-out `)->end( )` either, and F2 on a type name no
  longer offers to rewrite every `TYPE string` in the class.

  **Checks stop showing what is no longer true.** Disabling a rule in
  `abap2ui5lint.jsonc` used to leave the quick fix offering findings whose
  squiggles had already gone. "Check All Views in the Workspace" clears files
  that were fixed or deleted since the last run, checks each file once instead
  of twice, and says it was cancelled instead of reporting a whole-workspace
  result for part of one.

  **The app keeps running when you collapse the panel.** Ctrl+J used to reload
  it from scratch, losing the server session and any page it had navigated to.
  Changing the theme or language no longer leaves the toolbar and the app
  disagreeing about which url is loaded, and hiding the preview view no longer
  breaks the next save.

  **On vscode.dev, only what actually works is offered.** The App Preview, the
  Apps tree and the Findings tree appeared there with nothing behind them and
  loaded forever; the web check now also honours `viewCheck.live` and
  `viewCheck.onSave` and notices a baseline file that changed.

  **Typing is cheaper.** Inline annotations are debounced and no longer
  repaint when an unrelated extension touches its own diagnostics, completion
  reads the document once instead of twice, and the member and config lookups
  behind it are cached — the work per keystroke was several times what it
  needed to be on a long view.

  Also: the last attribute of a chain can be removed in the property editor,
  a namespaced class shows up on the navigation map, two systems with the same
  name can both be selected, resetting credentials reaches systems removed
  from the settings, and re-running "Install Render Gate" without a network no
  longer deletes the gate you already had.

- **Three things the editor now says about a line unasked.** One decoration
  pass, three ideas borrowed from the extensions that made them popular, all
  three fed by data this extension already ships.

  **The finding, at the end of its line** — the *Error Lens* idea. A builder
  chain is forty lines long and the Problems panel is somewhere else; the
  squiggle is where you are looking and the message was not.
  `abap2ui5.inlineFindings` takes `problems` (the default), `all` or `off`;
  hints are out by default because "worth knowing, never wrong by itself" is a
  lot of grey text in a long chain.

  **The UI5 version something arrived in** — the *Version Lens* idea — warned
  when it is above your floor. *Does my system have this yet?* is the permanent
  abap2UI5 question and the answer has been sitting in the bundled metadata all
  along, arriving only as a finding once the floor was already crossed.

  **What a PUBLIC attribute costs per roundtrip** — the *Import Cost* idea.
  abap2UI5 serializes every public attribute into the model on every single
  roundtrip; the size is measured from the class's own seeds or from the
  `<class>.mock.json`, and an attribute nothing is known about still says that
  it is sent. A line that already carries a finding gets neither, because there
  the defect is what matters.

- **Emmet for builder chains.** `Page>content>Button*3` expands to the chain
  that builds it — `>` child, `+` sibling, `*n` repeat, `#id`, `[a=b]`,
  `{text}`. Inside an existing chain the expansion continues it (`)->ele( … )`,
  no factory, no `view_display( )`); outside one it scaffolds the whole
  statement. `>` binds tighter than `+` exactly as in Emmet, so
  `Page>content>Button+Input` puts both controls in the content aggregation —
  the obvious implementation, splitting on `+` first, makes the Input a sibling
  of the Page, which reads the same and builds a different view. The chain
  itself is written by the same emitter *Convert XML View* uses, so there is
  one opinion about the house layout rather than two.

- **The apps of this workspace, as a list.** Every toolchain extension has one
  — npm scripts, Docker, Maven, Jest all put the things of the project in a
  tree with a play button — and abap2UI5 had none: F9 works on the class you
  happen to have open, and *Run a Recently Launched App* only knows what this
  window already ran. Opening a repository with thirty apps in it, nothing said
  which thirty. The **abap2UI5 Apps** view lists every class implementing
  `z2ui5_if_app` with run, preview and check on the item.

- **F2 shows the refactor preview.** The rename crosses from ABAP into view
  literals on the strength of where a string stands, which is the one
  refactoring here worth looking at before it happens: every occurrence is
  listed with its line, and nothing changes until you say so.
  `abap2ui5.renamePreview` switches it off for anyone who would rather just
  rename.

- **A findings view, grouped by rule.** The Problems panel lists findings per
  file, among every other contributor's — which answers "what is wrong in this
  file". The new **abap2UI5 Findings** view in the Explorer answers the other
  question: twelve `unknown-binding-path` across three classes are ONE decision
  (fix, waive, baseline), and per file they look like twelve unrelated
  problems. Rules come worst-severity-first and then by count, so the top of
  the list is where the next decision is; expanding one lists every occurrence,
  clicking it opens the line, and the title bar carries the workspace check and
  the workspace fix. It reads the published diagnostics rather than checking
  again, so it costs nothing and cannot disagree with the squiggles.

- **Extract to View Method.** A view built with the builder is one statement,
  and a real screen is a long one; abap2UI5's answer is the handle idiom, a
  helper method taking the builder and returning it, which the linter follows
  so an extracted section stays reconstructable and checked. Doing it by hand
  means splitting one statement without breaking its parenthesis balance,
  inventing the parameter and remembering the declaration in the right section.
  The command computes all three: the head is captured into a handle (keeping
  its own name if it has one), the tail becomes `result = box->…` inside a new
  method, and the call takes its place. It extracts a **tail** — a middle
  section would have to hand the handle back for the rest of the chain to
  continue from, which is neither the corpus idiom nor readable — and it
  refuses rather than guesses: a cursor outside a chain, a name already taken
  and a chain's own first call each come back with a sentence saying why.

- **The preview shows data, several devices, and what changed.** Three things
  that turned the systemless preview from a nice picture into the panel you
  leave open.

  **Preview data.** The model behind a picture is derived from what the class
  seeds *literally*, so a table filled by a `SELECT` photographed as *No data* —
  which is most real apps, and made the preview least useful exactly where
  layout matters most. A `zcl_app.mock.json` next to the class now fills it,
  merged over the derived model so two lines are enough to fill one table. The
  caption says which of the two the picture used: an empty table is a correct
  rendering of a model with no rows, and that has to be distinguishable from a
  broken binding.

  **A device matrix.** `abap2ui5.viewPreview.viewport` takes a list —
  `390x844,1280x900` — and renders every viewport in ONE browser session, side
  by side in the panel. The launch and the UI5 boot cost more than the renders,
  so the second device is nearly free, and responsive layout is precisely what
  nobody has in their head.

  **Before and after.** *"Preview View - Compare with HEAD"* renders the
  committed version of the file next to the working tree, from the same data.
  It answers the question no linter can: did my change do what I meant to the
  view? A file git does not know says so rather than comparing against nothing.

- **The panel tab says what is in it.** With the default `openMode` of `tab`
  the app preview goes to an editor tab, so the bottom panel only ever shows
  the *Control Properties* form — under a tab labelled just `abap2UI5`, which
  named the extension rather than the thing on screen. It is
  **abap2UI5 Control View** now. (VS Code capitalises the first letter of a
  panel title itself, so it renders as *Abap2UI5 Control View* whatever the
  manifest says.)

- **Preview the view without a system.** An abap2UI5 view exists at runtime and
  nowhere else, so looking at one has meant a system: activate the class,
  launch the app, wait for the roundtrip — a long way to go to find out that a
  column is in the wrong order. *"abap2UI5: Preview View (No System)"* renders
  what the class builds and puts the picture beside it. No system, no
  transport, no activation, no launch URL.

  It is the render gate turned around. That gate has been loading exactly this
  view in a real browser all along to decide whether it survives creation; the
  linter can now keep it standing and photograph it instead of throwing it
  away, and this command is that, wired to a panel: the reconstruction the view
  check validates, seeded with the model derived from the class's own
  `TYPES`/`DATA`, in the theme (`abap2ui5.viewPreview.theme`) and viewport
  (`abap2ui5.viewPreview.viewport` — `390x844` for a phone) you pick. It
  re-renders on save, shows every view a class builds, and keeps the last
  picture up while the next one is taken. Render errors appear *above* the
  picture rather than instead of it: a view with one broken binding still comes
  up, and the half that rendered is the part worth seeing.

  It needs the render gate installed — the same runtime, one click — and it is
  not the app: nothing round-trips and no event reaches ABAP. That is what F9
  is for.

- **F2 renames the strings the app is wired together with.** An abap2UI5 app
  joins its two halves with literals: a control is `a( n = `id` v = `TABLE` )`
  in the view and `TABLE` again in a `CONTROL_BY_ID` wire; an attribute is
  `mv_title` in the class and `{/MV_TITLE}` in the view. Nothing in ABAP or in
  UI5 connects those ends — to the compiler a string is a string — so renaming
  one of them has been a grep, and missing one is *silent*: a wire that
  addresses nothing does nothing at runtime, not even a console line, and a
  binding path that resolves to nothing renders empty. F2 already did this for
  event names; it now does it for **control ids** (the `id` attribute plus
  `CONTROL_BY_ID`, `SET_FOCUS`, `SCROLL_TO`, `SCROLL_INTO_VIEW`,
  `KEYBOARD_SET_MODE` and `popover_display( by_id = … )`) and for **bound
  attributes** (the ABAP name and every binding path that resolves to it,
  including the root segment of a path into a table row).

  What makes it safe is that position decides what a literal is, never its
  text: the `setBusy` sitting next to the id in the same wire is an argument
  and stays put, and a name the class does not declare offers no rename at all.

- **The browser build reads the repository's `abap2ui5lint.jsonc`.** It could
  not before, for a reason that was true of the reading and not of the file:
  discovery goes through `fs`, which a browser extension host does not have. So
  vscode.dev and github.dev checked against the VS Code settings alone and
  quietly disagreed with CI about the UI5 floor, the distribution, the allow
  list and every rule severity — the one divergence the web build knowingly
  kept. The configs are now read through the editor's own filesystem API, the
  nearest one above a file governs it (what the CLI's upward walk decides,
  answered against the flat list a workspace search returns), and a `baseline`
  the config names is applied too. What a config MEANS is now one piece of code
  for both builds, because two builds disagreeing about precedence is the same
  defect in a different place.

- **Examples for the control under the cursor.** The bundled UI5 metadata says
  what `sap.m.Table` *has*; it cannot say what a working one looks like in an
  abap2UI5 class. Three repositories can — samples, samples-controls (416 ports
  of the official demo kit) and samples-stack — and until now the only thing in
  this window that could read them was the MCP server, on behalf of an agent.
  *"Show Examples for this Control"* asks them the same question with the
  cursor as the query, and offers the hits **richest first**: the number of
  attributes each example configures decides the order, and no single file may
  fill the list, so one app that happens to use `Text` forty times is not the
  whole answer. It reads the catalogues from `abap2ui5.mcp.reposRoot`, and when
  none is checked out it says exactly that instead of reporting "nothing
  found" for a corpus that was never there.

- **The view check has a line in the status bar.** Its findings go to the
  Problems panel, next to whatever the ABAP extension, the XML language server
  and every other contributor puts there — so "is the file I am looking at
  clean?" meant opening a panel and reading past other people's entries. The
  status bar now answers it in place: counts per severity for the active file,
  the wrench count of what an autofix would correct, the warning or error
  colour behind it, and a click that opens the list the numbers came from. A
  clean file says so rather than going blank, because silence is
  indistinguishable from a check that never ran. It reads the published
  diagnostics rather than running the gate again, so it changes exactly when
  the check has something new to say.

- **The fixes and the baseline reach the whole workspace.** Two commands that
  only existed one file at a time, in the cases where a repository is what you
  are actually working on. *"Fix All View Findings in the Workspace"* sweeps
  every checkable file and applies every mechanical correction as **one
  WorkspaceEdit** — one undo step, the editor's own refactor preview, unsaved
  buffers respected instead of overwritten — which is what adopting the linter
  on an existing repository, or a rule whose autofix arrived after the code
  did, actually needs. And *"Rebuild the View-Check Baseline"* writes the
  baseline file from what the workspace reports right now: the editor's
  `--update-baseline`, for the moment when the lightbulb's one-finding waiver
  is hopeless because there are four hundred of them. It replaces rather than
  merges (the CLI fails on a stale entry, so a baseline that only grows is one
  nobody can keep green), asks before it writes, and says so when the config
  names no baseline — the CLI only honours one the config points at. Both share
  the check's own sweep, so "what the workspace says" means the same thing in
  all three.

- **An autofix lens next to the check that finds the work.** The class
  definition already carried *Run*, *Activate & reload* and *Check views*;
  what it did not carry was the one action that needs no reading at all.
  **Autofix n findings** now appears beside them whenever the view check has
  corrections it can apply mechanically — the obsolete binder method, the
  missing `$` in an event argument, the ABAP boolean written straight into the
  view — and runs exactly what the palette's *Fix All View Findings in This
  File* and `source.fixAll.abap2ui5` run. It carries the count and disappears
  at zero, so it never offers a press that would answer "nothing here can be
  corrected mechanically", and it follows the findings rather than the
  keystrokes: a changed setting, an adopted baseline or a finished check
  updates the number. Findings whose correction would have to guess are not
  counted — those stay a lightbulb decision on the line itself. Switch the
  lens row off with `abap2ui5.codeLens`, as before.

- **The linter pin moves to 0.2.1, and the MCP server gets the two catalogues
  it grew.** The pinned linter stops reading the `ELSE` of a `COND #( ... )` as
  the end of a lifecycle branch, which is the false positive that kept the
  sample corpora and the documentation on the longer
  `IF check_on_init( ) OR check_on_navigated( )` dispatcher. The render-gate
  bundle for that commit is published, so the pinned-bundle path stays exact.

  `ai-mcp`'s `examples` tool searches three sample repositories now
  (`samples`, `samples-controls`, `samples-stack`) rather than one, so
  `SAMPLES_HOME` and `SAMPLES_STACK_HOME` are passed from the repos root
  alongside the two that were already there. A catalogue this extension does
  not point at is not an error over there — the tool answers from the ones it
  can read — so a missing variable would have cost a third of the answer
  silently.

- **The scaffolded configs are now checked by the tools that read them.** Every
  template's SOURCE was already linted, but the files written AROUND it were
  not: a rule id the linter later renames, or a stray comma in the JSONC, would
  have turned *New Project from Template* into a project that fails on its
  first `npm run check` — with nothing in this repository noticing. The
  linter's own `loadConfig` now parses the generated `abap2ui5lint.jsonc`,
  `abaplint.jsonc` has to parse, and every `npm run <x>` a generated script
  chains has to name a script that exists.

- **New Project from Template.** **New App from Template** hands you a class,
  which is the right thing when you already have a repository — and leaves you
  with the one artefact the extension cannot check properly when you do not.
  Without an `abap2ui5lint.jsonc` the view check falls back to VS Code
  settings, so the first CI run in that repository disagrees with what the
  editor had been telling you. The new command scaffolds the whole thing into
  an empty folder: the class and its abapGit sidecars, `abap2ui5lint.jsonc`
  and `abaplint.jsonc`, a `package.json` whose `npm run check` is exactly what
  the workflow it also writes runs, and a README. Same three templates, same
  linter, and the config the editor reads is now the config CI reads. It
  refuses a folder that already looks like a project rather than writing over
  it. [abap2UI5/app-template](https://github.com/abap2UI5/app-template) stays
  the fuller starting point — the notification links there.
- **The auth proxy only answers its own preview.** While a system is
  connected the extension runs a small proxy on 127.0.0.1 that adds your
  credentials to every request it forwards, so the app in the preview never
  sees a logon prompt. It used to add them for *any* caller: the port is
  random, but a random port is a scannable port, and a web page you happen to
  have open can reach loopback too — so anything on your machine could have
  driven an authenticated session against your SAP system through it, ADT
  included. Now every url the proxy hands out carries a per-session token,
  requests without it are answered 404, and a request that arrives under a
  hostname other than loopback — what a DNS rebinding attempt looks like from
  this side — is refused outright. Nothing to configure: the preview, **Open
  in Browser** and the MCP tools all get the token as part of the address.
- **A hung system no longer hangs the preview.** A forwarded request that
  gets no answer within two minutes is dropped with the proxy's own 502
  instead of being held open for as long as the socket lives. Credentials are
  also cleared when the proxy stops, rather than lingering until the next
  connect.

- **The abap2UI5 logo, everywhere the extension shows an icon.** The generic
  placeholder is gone: the red abap2UI5 disc is now the Marketplace tile, the
  icon of the **abap2UI5** tab in the bottom panel, and the tab icon of the
  app preview and the navigation map. The Marketplace tile carries the full
  logo; the three small icons are 16 and 24 pixels wide, where two lines of
  wordmark are a smudge, so they carry a short mark — the logo's own **a** and
  **2**, in the logo's own type, side by side on the disc. The panel tab has
  them punched out of the disc rather than painted on it, because VS Code
  tints that icon with the theme colour and keeps only its silhouette.

## 0.22.0

- **TLS verification is configurable.** The auth proxy used to accept any
  certificate from the system unconditionally; the new setting
  `abap2ui5.allowUnauthorizedCerts` makes that a choice. It stays **on by
  default** — SAP development systems typically serve self-signed
  certificates — but if your system presents a properly trusted
  certificate, turn it off and the proxy verifies the chain on every
  request, closing the machine-in-the-middle window the default leaves
  open. The setting description spells out the tradeoff.

## 0.21.0

- **Traffic log with roundtrip timings.** The auth proxy sees every request
  the embedded app makes; the new **abap2UI5 Traffic** output channel logs
  each one with method, status, size and the full roundtrip duration, and
  the preview toolbar shows the last backend POST's timing as a badge
  (warning-coloured from 1 s). "Is the backend slow or the UI?" stops being
  a devtools trip.
- **Take App Screenshot.** The running app as a PNG, opened beside the code
  with Save As… one click away — rendered by the render gate's headless
  Chromium through the same auth proxy, so no login page and no browser.
  Command, plus the 📷 button in the preview toolbar.
- **Stateful reload.** The 📌 toolbar toggle captures the app's JSON model
  right before a reload and restores it into the fresh page — only the
  paths the class itself declares (the same derived model completion
  already uses), so framework state stays with the fresh load. A
  popup-deep test state survives the activate-reload loop.
- **Control Properties panel.** The builder control under the cursor as an
  editable form, next to the App Preview: written attributes with enum
  dropdowns from the UI5 metadata, expression values read-only, an add-row
  for every member the control accepts but does not set. Every change is an
  ordinary text edit of the `a( )` calls — undo works, the linter
  re-checks. With Inspect: click the control in the app, adjust it in the
  form.
- **Colour swatches.** A colour written into a colour-typed property
  (`sap.ui.core.CSSColor` and friends) gets VS Code's inline swatch and
  colour picker — in builder chains and raw view XML, on the web too.
- **Convert XML View to Builder Chain.** The reverse of the reconstructed
  XML view: paste a UI5 demo kit sample (selection, document or clipboard)
  and get the `z2ui5_cl_ai_xml` chain in the corpus style — Format Document
  is a no-op on the result, and whatever the builder cannot express becomes
  a TODO comment instead of a silent drop. Porting starts with paste.
- **New App from Template.** The single skeleton grew into a gallery:
  empty view, list, form, master & detail, popup — pick one, name the
  class, and it lands at the cursor or as a new document. Every template
  passes the bundled linter in the test suite, so the gallery cannot teach
  what the linter reports.
- **App navigation map.** *"Show App Navigation Map"* draws every
  `z2ui5_if_app` class in the workspace and each `nav_app_call( )` between
  them as a clickable graph — apps nothing navigates to on the left,
  unresolved targets dashed. Click a node, land in the class.
- **Fixed: the `z2ui5table` and `z2ui5popup` snippets' chains were
  unbalanced.** Their mid-chain `)->shut( )` segments closed one
  parenthesis too many - the linter's reconstruction scan tolerated it, a
  real system would not have. A mid-chain shut now stays open for the next
  line's `)` (the corpus style), and a new test pins the paren balance of
  every shipped snippet and template so it cannot regress.
- **The abap2UI5 System MCP server.** ai-mcp stays the system-less
  sandbox; the extension now also offers real-system tools it alone can
  provide (configured systems, stored credentials, auth proxy):
  `list_systems`, `search_apps` (ADT quick search) and `run_app` — the app
  rendered on the system, returned as a screenshot. Hosted in-extension
  over HTTP on 127.0.0.1, disabled with `abap2ui5.mcp.system: false`.

## 0.20.0

- **The client API is known before the fact.** `client->` completion offers
  every `z2ui5_if_client` method, and hovering a call shows its full ABAP
  signature and documentation - parsed from the interface source and bundled,
  so `popover_display( xml = … by_id = … )` is offered correctly instead of
  corrected afterwards. Triggered by the `>` of the arrow.
- **Format Document repairs a builder chain.** The chain IS the view
  hierarchy, so its indentation is structure, not taste: a child one step
  under its parent, an attribute one step under its element, a `shut( )` on
  the level of the `open( )` it closes. Only lines beginning with a builder
  verb inside a chain are touched - comments, multi-line values and
  everything else keep their bytes. Verified as a no-op against the
  canonical corpus style.
- **Baseline support - adopt the linter without fixing everything first.**
  When `abap2ui5lint.jsonc` names a `baseline` file, the editor drops
  exactly the findings CI drops and logs how many. A new quick fix "add to
  baseline" appends the finding under the cursor to that file (same
  line-free keys as the CLI's `--update-baseline`), and the squiggle
  disappears immediately.
- **Render errors land on their line.** The render gate reports message
  strings, which used to squiggle line 0 of every file. The token the
  message quotes (a value, a control name) is located in the source and the
  error is placed there; only a message quoting nothing keeps line 0.
- **More rules run in the editor.** The in-process gate now hands the class's
  own control ids and root fields to the linter, enabling the
  `CONTROL_BY_ID` wire checks and `relative-binding-without-context` - and
  attaches the `undeclared-namespace` quick fix for conventional prefixes
  (`xmlns:l`, `xmlns:core`, …), exactly like the CLI.
- **Method navigation for the ABAP file.** F12 on a method call jumps to its
  `METHOD` implementation in the class, and the workspace symbol search
  (`Ctrl+T`) finds method implementations across every `*.abap` file.
- **`abap2ui5lint.jsonc` validates while you edit it.** The linter's own
  config schema ships with the extension (`contributes.jsonValidation`), so
  an unknown key or a misspelled rule id squiggles in the config file,
  offline.
- **New snippets.** `z2ui5main` (lifecycle dispatch), `z2ui5popup`,
  `z2ui5popover`, `z2ui5toast`, `z2ui5msgbox`, `z2ui5navto`, `z2ui5navback`,
  `z2ui5modelupdate`, `z2ui5eventarg` - and every shipped snippet (plus the
  app template) now has to pass the bundled linter in the test suite, so a
  snippet can no longer teach what the linter reports.
- **Obsolete client methods are marked.** The `client->` completion strikes
  through what the interface's own abapdoc declares obsolete (`_bind_edit`,
  `nest_view_model_update`, `nest2_view_model_update`), sorts it last, and
  the hover leads with the warning - the deprecation reaches you while
  typing, not from the linter afterwards.
- **Warned when the system outruns the metadata.** When the detected system
  UI5 is newer than the bundled snapshot, the output channel says so - a
  genuinely new control would be reported as unknown, and now the caveat is
  on record instead of a mystery.
- **Activation covers view files.** The extension also activates for XML
  files and workspaces containing `*.view.xml` / `*.fragment.xml`, so raw
  view checking works without opening an ABAP file first.
- **Fix-on-save, documented.** Opt in with
  `"editor.codeActionsOnSave": { "source.fixAll.abap2ui5": "explicit" }` -
  every mechanical fix is applied on save, same as the CLI's `--fix`.

## 0.19.0

- **Inspect: click the app, land in the code.** The 🎯 button in the preview
  toolbar starts a one-shot inspect mode: the hovered control is outlined,
  a click jumps to the `open( )` / `leaf( )` call that wrote it (Esc
  cancels). The clicked control's type and parent chain are matched against
  the reconstructed view, so a row inside a bound list lands on its
  template - and an `id` written in the class settles the match outright.
- **The app's model, one click away.** The `{ }` button asks the running app
  for its JSON model and shows it as a document beside the code - the live
  values next to the statically derived shape completion and hover already
  know. Every click refreshes the same document. "Why is that field empty?"
  is now: look.
- **The XML preview follows the editor.** One preview, like the Markdown
  preview: switch to another view-building class and the XML swaps to that
  class, edit and it re-renders after each pause. A class that builds no
  views leaves the last reconstruction standing instead of blanking the tab.
- **A binding path jumps to its declaration.** Go to Definition on
  `{/MT_TRAVELS/STATUS}` lands on the `status` line of the `TYPES BEGIN OF`
  block (or the `DATA` line for a root path) - the fourth corner of the
  square: completion offers it, hover judges it, the gate reports it, and
  now F12 goes there.
- **`WHEN` branches count their raises.** A CodeLens over every `WHEN '…'`
  the view actually raises says "raised n× in the view" and peeks the
  `_event( )` calls. A `WHEN` nothing raises stays unannotated - the CASE
  may switch over something else entirely.
- **Rename an event everywhere at once.** F2 on an event name - in
  `_event( 'GO' )` or on the `WHEN 'GO'` - renames every raise and the
  handler together, so the view and the dispatch cannot drift apart.
- **The detected UI5 version stays visible.** After the first launch the
  status bar shows `UI5 1.xxx` for the active system; clicking it opens the
  view-check settings.
- **CI proves the web build.** `npm run test:web` activates the web bundle
  in a real headless browser extension host (`@vscode/test-web`) and fails
  the build when a module drags a node builtin into the web graph or the
  activation throws - the gap the node-based suite could not cover.

## 0.18.0

- **The reconstructed XML is navigable and honest about problems.** The
  reconstruction records which builder call wrote every node and attribute,
  so the XML preview now uses it: **Go to Definition** on any line jumps to
  its `open( )` / `leaf( )` / `a( )` in the class, and the view check's
  findings are mirrored onto the XML lines they concern - the structure and
  what is wrong with it, in one place.
- **Event navigation.** Go to Definition on the event name in
  `client->_event( 'GO' )` jumps to the `WHEN 'GO'` that handles it - and on
  the `WHEN` literal it jumps back to every place the view raises the event.
  Until now that round trip was a text search by hand.
- **The view hierarchy in the Outline.** A class building views gets its
  `open( )` / `leaf( )` nesting as a labelled tree in the Outline pane
  (`abap2UI5 view`), with the `id` a chain sets shown alongside - a long
  view method reads as a tree again, and the Outline clicks straight to the
  builder call.
- **Hover on binding paths.** Hovering a `{…}` path says what the derived
  model resolves it to - a field, a structure, a table (and that an
  aggregation binds it), a path under an undeclared DDIC type (accepted
  unchecked), or **missing** - the same verdict the gate's
  `unknown-binding-path` rule reaches, before it has to.
- **Runtime errors point back at the source.** When a forwarded runtime
  error names a binding path or a quoted identifier that appears in the
  running class, the output channel adds the file and line right under the
  error - for local files as a clickable `path:line`.
- **The system says which UI5 it runs.** After the first launch against a
  system the extension reads its `sap-ui-version.json` (with the credentials
  the proxy already holds) and, when version or distribution disagree with
  the view-check settings, offers once per system to adopt the answer. No
  more guessing `minUi5`.
- **"Run an App from the System."** A picker backed by the system's ADT
  quick search: type part of a class name, pick, launch - no need to have
  the class open or to have run it before. (A name search - whether the
  class is an app, the launch shows.)
- **Runs in the browser.** The extension now ships a web bundle for
  vscode.dev, github.dev and the browser-based SAP Business Application
  Studio: completion, hover, binding paths, the in-process property gate,
  quick-fix-free diagnostics, the reconstructed XML view, outline and event
  navigation all work there - everything that needs no process and no
  socket. The embedded preview, ADT integration, render gate and MCP server
  stay desktop-only, and their commands hide from the palette on the web.
  One knowing gap: the web check reads the VS Code settings only, not a
  repository's `abap2ui5lint.jsonc`.
- **Getting-started walkthrough.** VS Code's Welcome page now carries the
  whole loop - launch URL, F9, Ctrl+F3, view check, reconstructed XML, MCP -
  as a six-step walkthrough. The Marketplace listing gains the categories
  Programming Languages and Linters.
- **The linter pin moves by itself.** A weekly workflow re-resolves the
  pinned `@abap2ui5/linter` commit, runs the full gate over the result and
  opens a PR - new rules and metadata reach the editor without anyone
  remembering the bump (AGENTS.md calls it the release lever; now it pulls
  itself).

## 0.17.0

- **Runtime errors of the running app reach VS Code.** The embedded preview
  used to swallow them: a thrown error, a failed UI5 assertion, a rejected
  promise were visible only in the browser devtools — exactly the context
  switch the preview exists to avoid. The auth proxy now plants a small hook
  into the app's HTML that forwards `window.onerror`, unhandled rejections
  and `console.error` to the extension: the full text lands in the
  **abap2UI5** output channel, and the preview toolbar counts them in a red
  badge that clicking opens the log. The count resets with every (re)load.
  Applies to `tab` and `panel` mode — `external` opens a real browser, which
  has its own devtools.
- **"Show Reconstructed XML View."** abap2UI5 views are strings assembled by
  builder calls, so what actually reaches `XMLView.create` was never visible.
  The linter reconstructs exactly that for its checks; the new command
  *"abap2UI5: Show Reconstructed XML View"* opens the same reconstruction as
  a read-only, syntax-highlighted XML document next to the class — and keeps
  it following the edits, refreshing shortly after each pause. Debugging a
  nesting or binding problem stops being "stare at the builder chain".
- **Completion for binding paths.** The gate has always *reported* a path the
  derived model does not have (`unknown-binding-path`); now the paths it
  *does* have are offered while the binding is written. Typing `{` in an
  `a( v = … )` literal lists the model's paths — the fields of the enclosing
  aggregation's row first (`{STATUS}` inside a list bound to `{/TRAVELS}`,
  through nested aggregations too), absolute paths after (`/TRAVELS/STATUS`
  walks through the table's row, the way the gate resolves it). Structures
  the class does not declare (DDIC types) are offered as themselves and never
  guessed into, named models and expression bindings are left alone — the
  same lines the gate draws. What is offered is exactly what will not
  squiggle afterwards.

## 0.16.0

- **The abap2UI5 panel is no longer a dead end.** With the default open mode
  (`tab`) F9 opens the app in an editor tab, while the **abap2UI5** view in the
  bottom panel kept showing "press F9, the app opens here" — an instruction
  that was never going to come true there. The empty state now says where the
  app actually opens, and names the app once one is running: *ZCL_MY_APP is
  running in an editor tab*, with **Show it here** and **Go to the tab**.
- **Move the preview without going through the settings.** *"abap2UI5: Show
  the Preview in the Panel"* and *"abap2UI5: Show the Preview in an Editor
  Tab"* switch `abap2ui5.openMode` and take the running app along, so it
  changes place instead of having to be launched again. The panel's title bar
  carries the way back, next to the reload button.
- *"abap2UI5: Go to the Running App"* focuses the preview wherever it is.

## 0.15.0

- **On the VS Code Marketplace.** The extension is published as
  [`abap2ui5.abap2ui5`](https://marketplace.visualstudio.com/items?itemName=abap2ui5.abap2ui5)
  — install and update it from the Extensions panel like any other extension.
  The `.vsix` attached to every GitHub release stays available for offline
  installs.
- **The extension ID changed** from `abap2ui5-local.abap2ui5` to
  `abap2ui5.abap2ui5`: the placeholder publisher gave way to the real
  Marketplace publisher. A previous `.vsix` install keeps working but is a
  different extension to VS Code and will not update — uninstall it once
  (`code --uninstall-extension abap2ui5-local.abap2ui5`) and install from the
  Marketplace. Settings are kept (they live in `settings.json`); the stored
  SAP credentials are scoped to the extension ID, so they are asked for once
  again.

## 0.14.0

- **Completion and hover for every UI5 control and property.** The extension
  already ships the UI5 metadata its view check validates against - a complete
  API reference sitting next to the bundle. It is now offered while the view
  is written: control names inside `open( )` / `leaf( )`, the properties,
  aggregations, associations and events of exactly that control inside the
  `a( )` chained to it, and the accepted values of an enum or boolean
  property. Hover shows the type, the UI5 version a member appeared in, its
  deprecation and a link to the UI5 API reference. Raw `*.view.xml` and
  `*.fragment.xml` files get the same. No system, no network, no setup - the
  knowledge that reported the typo afterwards now prevents it.
- **Quick fixes.** The findings whose correction is mechanical carry the
  correction with them, and the lightbulb now offers it: the obsolete
  `client->_bind_edit( )`, a missing `$` in an event argument, an ABAP boolean
  written straight into the view. "Fix all in this file" comes with it, also
  as `source.fixAll.abap2ui5` for `editor.codeActionsOnSave`.
- **Waive one line, the way CI understands it.** Every finding now offers
  "suppress on this line", which writes the linter's own
  `" abap2ui5lint-disable-next-line <rule>` directive above it. The other half
  of that was a real defect: the editor **ignored** those directives, so a
  line deliberately waived for the CLI and the GitHub Action kept squiggling
  here. It no longer does.
- **The editor reads `abap2ui5lint.jsonc`.** A repository that pins its UI5
  floor, its distribution, its `allow` list or its per-rule severities was
  checked against those in CI and against the VS Code settings here - the same
  file could be clean in the editor and red in CI. The repo config now wins
  wherever it says something, the settings fill in the rest, and the `allow`
  lists merge. The output channel names the file the values came from.
- **Checking while you type.** The property gate runs in-process, so it no
  longer waits for a save: findings appear shortly after each pause. The
  render gate stays on save and on demand. Switch it off with
  `abap2ui5.viewCheck.live`.
- **"Check All Views in the Workspace"** runs the same gate over every ABAP
  class and view file in the workspace and fills the Problems panel - the
  answer to "will the linter gate pass before I push?", which until now only
  covered whatever happened to be open.
- **Every finding links to its rule.** The diagnostic's code is the rule id
  and points at the published rule reference, so a Ctrl+click explains what
  the rule means and what the fix looks like. Deprecations are marked as such,
  so VS Code strikes the member through.
- **More than one system.** `abap2ui5.systems` holds named launch profiles;
  *"abap2UI5: Select System"* switches between them and remembers the choice
  per window, so two windows can work against two systems at once.
  Credentials are stored per host, so switching does not ask again - and an
  existing single-system install keeps working untouched.
- **Theme and language in the preview toolbar.** Both are ordinary URL
  parameters of the app, so checking an app in Horizon Dark or in a second
  logon language is now two clicks instead of a hand-edited URL in the
  browser.
- **A rejected logon says so.** Inside the iframe a 401 was an unhelpful page,
  and the only cure was finding "Clear Stored SAP Credentials" in the palette.
  The proxy sees the answer, so the extension now offers to retype the
  credentials and reloads with them.
- **Run an app without its class open.** *"abap2UI5: Run a Recently Launched
  App"* lists what this window has launched.
- **Run, Activate & reload and Check views above the class definition.** The
  dev loop was discoverable only through the palette; a CodeLens says it out
  loud. Switch it off with `abap2ui5.codeLens`.
- **Fixed: the view check did nothing in a fresh window.** The extension
  declared no activation event, so it only woke up once F9 was pressed or the
  preview panel was opened - until then, saving an ABAP class produced no
  diagnostics at all. It now activates for ABAP files.
- **Fixed: F9 did nothing for `INTERFACES: z2ui5_if_app.`** The chained form
  is just as common as the plain one and was not recognised, so F9 silently
  toggled a breakpoint instead of launching the app.
- **Fixed: two quick saves lost one check.** The checker allowed one run at a
  time globally and dropped anything arriving while it was busy - with the
  render gate on, which takes seconds, that was easy to hit. Runs are now
  tracked per file, and only a newer run for the *same* file supersedes an
  older one.
- **The app template and the snippets use `z2ui5_cl_ai_xml`.** They still
  taught `z2ui5_cl_xml_view`, which is on its way out of abap2UI5 and which
  the view check deliberately does not reconstruct - so "Insert App Template"
  handed out a class the extension's own checker then ignored. Five more
  snippets come with the change (container, input, table, event dispatch, lint
  waiver).
- Internal: the settings that name a program to start (`viewCheck.command`,
  `mcp.command`, `mcp.reposRoot`) are machine-scoped, so a cloned repository
  cannot point them somewhere else; the CSP nonce comes from the crypto RNG;
  the pure helpers moved into `vscode`-free modules with a `node --test` suite
  behind them, which CI now runs; CI and the release build on Node 22, the
  version the bundled linter asks for.
- **The repository moved** from `abap2UI5-addons/vscode-extension` to
  [`abap2UI5/vscode-extension`](https://github.com/abap2UI5/vscode-extension),
  and the linter's from `abap2UI5/abap2UI5-linter` to
  [`abap2UI5/linter`](https://github.com/abap2UI5/linter). GitHub redirects the
  old addresses, so nothing breaks - but the links, the `npx` fallback and the
  render-gate download now name the repositories directly.
- **A linter checkout named `linter` is found again.** Both the MCP
  registration and the view checker probe `#abap2ui5.mcp.reposRoot#` for a
  checkout by directory name, and the list only held the two *pre-rename*
  names. Cloning the linter under its current name therefore produced a
  checkout the extension ignored: the render gate silently fell back to `npx`
  and the MCP server started without `AI_VIEW_CHECK_HOME`. `linter` is now
  probed first, the old names still work.
- Internal: the bundled `@abap2ui5/linter` moved up 19 commits, from the
  extraction commit to the current linter release. Six new rules come with it
  (CSS brace escaping in both its forms, frontend-action wire tokens,
  unresolved and out-of-range event args, dead PUBLIC attributes).

## 0.13.0

- **Findings land on the right line.** Diagnostics used to be placed by
  searching the file for the first occurrence of a name - in a class with
  ten buttons, the squiggle sat under the first one no matter which button
  was broken. The linter now records where every finding came from, so the
  diagnostic goes exactly there: the second duplicate `id`, the `a( )` call
  that sets a property twice, the attribute that carries the typo'd value.
- **Three severities instead of two.** Findings are now classified by the
  linter itself: `error` (the app breaks), `warning` (it works here, but
  not necessarily on the UI5 version your system runs) and - new -
  informational hints for things that are worth knowing but never wrong by
  themselves, such as an event nothing handles or an icon-only button
  without a tooltip. They no longer look like defects in the Problems panel.
- **The binding-path checks now run in the editor at all.** The property
  gate was called without the model derived from the class, and the rules
  that need it stayed silent: a `{/TYPO}` the model has no path for, and a
  table or structure bound to a scalar property. Both now show up on save,
  and inside a bound aggregation a relative `{TYPO}` is resolved against the
  **row** - so a misspelled field in a column template, which otherwise just
  leaves that column empty forever, is caught while you type it.
- **Two new checks, both of which dump before the app reaches the browser:**
  the same attribute written twice on one control, and `a( )` on the bare
  `z2ui5_cl_ai_xml=>factory( )` root with no element to attach it to.
  `z2ui5_cl_ai_xml` asserts on both.

## 0.11.0

- **abap2UI5-specific checks - the defects that stay silent at runtime.**
  A hand-written binding path the model does not have (the field just
  stays empty), `_bind( )` on an event or `_event( )` on a property, a
  value bound to a local variable (lost after the roundtrip, because
  the instance is serialized and the method stack is not), an event
  nothing handles, and the obsolete `client->_bind_edit( )`. No UI5
  tooling can see these - they live in the relationship between the
  ABAP class and the view it builds. Also caught: an ABAP boolean
  written straight into the view - it arrives as `'X'`/`' '`, and since
  UI5 reads any non-empty string as true, `visible = abap_false` makes
  the control *visible*. Wrap it in `z2ui5_cl_ai_xml=>as_bool( )`.
- **Deprecated properties and duplicate aggregations.** Deprecation was
  only checked on control level; it now applies per property too, with
  the same target-version rule. And opening the same aggregation twice
  under one control - where the second tag silently replaces the first -
  is reported as an error.
- **Three more silent failures caught:** a view built but never
  displayed (an empty page, no error), a `Table` bound to rows but
  given no `columns`, and a table or structure bound to a scalar
  property.
- **More view checks:** a duplicate `id` (a runtime error), a namespace
  prefix used but never declared, unbalanced braces in `{= … }`
  expression bindings, and two unambiguous accessibility defects
  (icon-only button without a tooltip, image without `alt`).
- **SAPUI5 or OpenUI5** (`abap2ui5.viewCheck.distribution`). SAPUI5 ships
  libraries OpenUI5 does not - `sap.ui.comp` (Smart controls),
  `sap.suite.*`, `sap.ushell`, `sap.fe`, `sap.viz` - so a SmartTable is
  perfectly fine on SAPUI5 and a guaranteed runtime error on OpenUI5.
  Set it to what your system serves; with `openui5` those controls are
  reported as errors instead of being skipped silently.
- **The target UI5 version now governs deprecations too**
  (`abap2ui5.viewCheck.minUi5`). A control deprecated as of 1.149 is no
  longer flagged for a 1.71 target - only from the version its
  deprecation takes effect. The output channel logs the target version
  and the version the bundled metadata came from.
- **Self-installing render gate.** *"abap2UI5: Install Render Gate"*
  downloads the self-contained checker bundle (published by
  abap2UI5-linter's CI) and Chromium into the extension's storage and runs
  both with VS Code's own runtime - the render gate no longer needs
  node, npm or any PATH setup on the machine. The command is also
  offered directly from the warning when the gate is enabled but
  missing, and installing enables `abap2ui5.viewCheck.render`.
- **Fix: no more "view check passed" on files that only quote builder
  code** (e.g. a log file embedding class source). Checkability now
  requires an ABAP source actually calling `z2ui5_cl_ai_xml=>factory`
  (or a `*.view.xml`), and when nothing can be reconstructed the check
  says so instead of claiming a pass.

## 0.10.0

- **Static view checks in the editor.** Saving an ABAP class that builds
  views with `z2ui5_cl_ai_xml` (or a raw `*.view.xml` / `*.fragment.xml`)
  now runs the [abap2UI5-linter](https://github.com/abap2UI5/abap2UI5-linter)
  gates and shows the findings in the Problems panel: controls that do
  not exist in UI5 at all (`sap.m.Shell2` - a typo, shown as an error),
  controls or properties newer than your UI5 floor (default 1.71), and
  deprecated controls. The property gate and its UI5 metadata snapshot
  are **bundled with the extension** - zero setup, instant, works
  offline, on documents from the ABAP remote filesystem (`adt` scheme)
  and on unsaved buffers. Optionally (`abap2ui5.viewCheck.render`) the
  external abap2UI5-linter (formerly ai-view-check) CLI adds real render errors from a headless
  `XMLView.create`. On demand: *"abap2UI5: Check Views (Static)"*.
  Configure the floor, accepted deviations and the render-gate command
  under `abap2ui5.viewCheck.*`.
- **The abap2UI5 MCP server, offered to every MCP client in the window.**
  The extension registers the
  [ai-mcp](https://github.com/abap2UI5/ai-mcp) server as an MCP server
  definition provider, so Copilot agent mode (and any other MCP client in
  VS Code) can use the abap2UI5 dev loop without an SAP system:
  capability queries, static view validation, deploy into the sandbox,
  transpiled build, headless run returning page errors and a screenshot.
  Point `abap2ui5.mcp.reposRoot` at the folder holding the `abap2UI5`,
  `ai-demokit` (and optionally `abap2UI5-linter`, `ai-mcp`) checkouts;
  disable with `abap2ui5.mcp.enabled`.
- The minimum VS Code version moved from 1.85 to **1.101** (June 2025) -
  the first release with the stable MCP server definition API.

## 0.9.3

- **Fix: every button press in the embedded preview could fail** with
  *"CSRF validation failed - cross-origin POST rejected"*. The embedded app
  talks to the local auth proxy on `127.0.0.1`, so the browser sent that as
  `Origin`/`Referer` while the forwarded request carried the SAP host — a
  mismatch that origin-validating CSRF checks reject on every POST. The proxy
  now rewrites both headers to the system's own origin, so the roundtrips look
  same-origin to the server again.
- **Fix: the activation watch only ever started for `adt:` documents.** Any
  other way of editing a server-backed source never got the automatic reload
  after activation. The watch now starts on every save of the shown class —
  the server knows whether an inactive version exists, whatever the file's
  URI scheme is. (Sources that never reach a server simply never show up as
  inactive, so nothing reloads there either.)
- **Fix: an activation right after the save was missed.** The watch used to
  wait for the class to show up as *inactive* before an *active* answer would
  count as the activation. Activating directly — where the save is part of the
  activation — can be finished on a fast system before the watch ever looks,
  so there was nothing inactive to see and the watch waited for a flip it had
  already missed; only a slow save-then-activate cycle ever reloaded. The
  watch now also remembers the **change timestamp** of the class the preview
  shows: *active with a newer change timestamp* is a finished activation, no
  matter how fast it went. (Sources that never reach the server keep their
  timestamp, so purely local saves still reload nothing.) The first look at
  the server also moved from 2.5 seconds after the save to a quarter of a
  second, with checks every 1.5 seconds after that.
- **New output channel `abap2UI5`** (View → Output): the activation watch says
  what it is doing there — started, class inactive, active again → reload, or
  the reason it stops (ADT unreachable, timeout). When an automatic reload
  does not happen, this is the place that says why.

## 0.9.1

Reloading after activation now actually happens — however you activate
([#5](https://github.com/abap2UI5-addons/vscode-extension/issues/5)).

- **Activations are detected on the server.** 0.9.0 only reloaded on its own
  Ctrl+F3; activating with the ABAP remote filesystem's own button or shortcut
  went unnoticed, because VS Code has no event for it. Now, while the preview
  shows the *not activated* badge, the extension watches the class on the
  server (its ADT metadata, fetched with the credentials it already holds for
  the preview) and reloads as soon as the inactive version is gone — no matter
  whether the activation came from Ctrl+F3, the ABAP extension's own UI or
  even Eclipse. Needs the source to be opened from a system (scheme `adt`) and
  the ADT services answering on the launch-URL host; where they do not, the
  watch stops silently and the badge stays until you reload.
- **Fix: Ctrl+F3 (and the ⚡ button) could stay dead for a whole session.**
  They were gated on a "an ABAP extension with an activate command is
  installed" flag computed once at startup — when this extension happened to
  activate before the ABAP extension had registered its commands, the flag
  stayed false and the key silently did nothing. The gate is now simply "the
  file was opened from an ABAP system" (scheme `adt`), which implies working
  ABAP tooling and cannot go stale.
- **The *not activated* badge is now clickable** — it reloads the preview
  right there (showing the still-active version, as the tooltip says).
- Ctrl+F3 now hands the exact document to `abapfs.activate` instead of relying
  on its active-editor fallback.

## 0.9.0

The preview now reloads when you **activate**, not when you save
([#5](https://github.com/abap2UI5-addons/vscode-extension/issues/5)).

- **No more pointless reload on save.** Saving an ABAP class does not change
  what the server runs — the activation does. A save of the shown class no
  longer reloads the preview; it marks it with a small *not activated* badge in
  the toolbar instead, so it is clear why the app still shows the old version.
- **New command `abap2UI5: Activate and Reload Preview`** on **Ctrl+F3**
  (`Cmd+F3` on macOS, the activation key from SAP GUI) and as a ⚡ button in the
  editor toolbar: it saves the class, hands the activation to the ABAP
  extension you already use (ABAP remote filesystem) and reloads the preview
  afterwards. The key is only taken over for objects opened from a system while
  such an extension is installed — everywhere else Ctrl+F3 keeps its usual
  VS Code meaning.
- **New setting `abap2ui5.reloadOn`** with `activation` (default), `save` and
  `never`. It replaces `abap2ui5.reloadOnSave`, which is deprecated but still
  honoured while the new setting is unset — `false` behaves like `never`,
  `true` like `save`.

## 0.8.0

A visual pass over everything the extension shows.

- **New preview toolbar** with the class name, the system URL, a status dot
  (loading / ready) and buttons for reload and "open externally". It follows
  your colour theme instead of bringing its own colours.
- **Device widths:** switch the preview between desktop, tablet (834px) and
  phone (414px) to check a responsive app without leaving the editor. The
  choice is remembered per preview.
- **Loading state:** a spinner and "Starting ZCL_…" instead of a white area.
  If the app takes longer than 12 seconds, the preview offers *Reload* and
  *Open externally* right there.
- **Welcome screen** in the preview panel: the three steps to a running app,
  plus buttons for the launch URL, the app template and the project page.
- **Status bar entry** while an app is running — shows the class, click
  reloads.
- **Run button in the editor toolbar** for ABAP files, next to the usual
  actions.
- **New commands:** `abap2UI5: Reload Preview` (also in the preview panel's
  title bar) and `abap2UI5: Set Launch URL`, which validates the URL and the
  `{class}` placeholder before saving it.
- **Save toast:** reloading after a save says so in the preview, so a slow
  round trip is not mistaken for nothing happening.
- Extension icon, tab icon and panel icon reworked.
- **The `.vsix` is now a download.** Every release attaches the packaged
  extension to its
  [GitHub release](https://github.com/abap2UI5-addons/vscode-extension/releases/latest),
  so installing no longer means cloning and building. Every push and pull
  request also builds one as a CI artifact.
- Internal: the webview HTML moved to `src/webview.ts` and the inline scripts
  now run under a CSP nonce instead of `unsafe-inline`.

## 0.7.0

- **The project is now English-only.** README, changelog, code comments and
  every user-facing string (command titles, settings descriptions, input
  prompts, error messages, the webview placeholder) were translated from
  German to English. The convention is written down in
  [AGENTS.md](AGENTS.md) so it stays that way.
- Command titles changed accordingly, e.g. "abap2UI5: App starten (F9)" →
  `abap2UI5: Run App (F9)`. Command IDs, setting keys and behaviour are
  unchanged, so your `settings.json` and any custom keybindings keep working.

## 0.6.0

- **Renamed**: the extension is now simply **abap2UI5** instead of "abap2UI5
  Demokit Helper". It was never tied to the demokit — the name only came from
  the repository it originally lived in. It now has its own repository:
  <https://github.com/abap2UI5-addons/vscode-extension>.
- README reworked: describes the extension as a general tool for abap2UI5
  development, with tables for settings and commands.
- Command IDs unified under the `abap2ui5.` prefix:
  `abap2ui5-demokit.newApp` → `abap2ui5.newApp`,
  `abap2ui5-demokit.openDemokit` → `abap2ui5.openHomepage`. The latter has
  always opened the abap2UI5 repository, and its title now says so.

> **When updating:** the rename changes the extension ID from
> `abap2ui5-local.abap2ui5-demokit` to `abap2ui5-local.abap2ui5`. VS Code
> therefore treats the new `.vsix` as a separate extension — uninstall the old
> one once: `code --uninstall-extension abap2ui5-local.abap2ui5-demokit`.
> Your settings (`abap2ui5.*`) survive, they live in `settings.json` and not on
> the extension ID. The SAP credentials in the SecretStorage do hang off the
> ID, so they are asked for once more on the first F9 after the update.

## 0.5.0

- **Auto-reload on activation:** saving/activating the app class shown in the
  tab reloads the embedded browser automatically — no F9 needed. Can be turned
  off with `abap2ui5.reloadOnSave` (default: on).

## 0.4.2

- Fix: after F9 the cursor really does stay in the source. The loading UI5 app
  pulls focus asynchronously — the extension now catches that for a short time
  window (`onDidChangeViewState`) and hands focus back to the code.

## 0.4.1

- After a launch or reload, F9 returns focus to the source — the cursor stays
  where it was and you can keep typing right away.

## 0.4.0

- **F9 now reliably refreshes** the existing tab/panel (reloading the app)
  instead of opening a new one. For a different class the existing tab switches
  to the new app. The reload runs as a message to the iframe.

## 0.3.1

- Fix: blank/white app in the tab — the proxy now strips `X-Frame-Options` and
  the CSP directive `frame-ancestors` from the SAP responses, so the browser
  allows embedding in the iframe.

## 0.3.0

- **Embedded app with login** through a local auth proxy: F9 shows the app in
  an editor tab (or panel) and the proxy injects the SAP credentials — no more
  401.
- `abap2ui5.openMode` extended: `tab` (the new default), `panel`, `external`
- Credentials are asked for once and kept in the SecretStorage
- New command: "abap2UI5: Clear Stored SAP Credentials"
- The proxy forwards UI5 resources, cookies, CSRF and redirects transparently;
  self-signed HTTPS certificates are accepted

## 0.2.0

- New setting `abap2ui5.openMode` (`external` | `panel`), default `external`
  - `external`: F9 opens the app in the normal browser (uses the SAP
    session/SSO)
  - `panel`: embedded in the panel (only without interactive login, otherwise
    401)
- URL normalization: duplicate slashes in the path are removed

## 0.1.0

- **F9** launches a `z2ui5_if_app` class in the embedded browser panel at the
  bottom
- New setting `abap2ui5.launchUrlTemplate` (placeholder `{class}`)
- Panel view "abap2UI5 / App Preview" with an "Open externally" fallback
- F9 on non-app ABAP files keeps the normal breakpoint behaviour

## 0.0.1

- First version
- Command: "abap2UI5: Insert New App Template"
- Command: "abap2UI5: Open Demokit in Browser" (renamed in 0.6.0)
- Snippets: `z2ui5app`, `z2ui5button`
