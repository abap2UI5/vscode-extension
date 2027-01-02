# Settings

Everything lives under the `abap2ui5.` prefix. The table is generated from
`package.json` with `npm run settings`, and `npm run settings:check` fails
when the two drift apart. It carries what the settings editor shows: one or
two sentences per setting. [In depth](#in-depth) has the rest for the
settings whose short text leaves something out - what exactly is asked,
stored or refused, and why a setting is read from your user settings only.

<!-- BEGIN GENERATED SETTINGS (npm run settings) -->
| Setting | Default | Description |
| --- | --- | --- |
| **Systems** | | |
| `abap2ui5.systems` | `[]` | The systems F9 can launch against. Pick the active one with **"abap2UI5: Select System"** - it is remembered per window, and credentials are stored per host. |
| `abap2ui5.launchUrlTemplate` | `""` | URL template used to launch an abap2UI5 app. The `{class}` placeholder is replaced with the (upper-cased) class name. |
| `abap2ui5.allowUnauthorizedCerts` | `false` | Accept **every** TLS certificate that cannot be verified, on **every** system, without asking. Off by default and normally not needed: F9 and **"abap2UI5: Check System Connection"** show an unverifiable certificate once and then trust it for that system only. |
| `abap2ui5.logon.browserExecutable` | `""` | The browser a system with `"auth": "browser"` logs on in - the full path of a Chrome, Edge or Chromium executable. Empty (the default): the Chromium **"abap2UI5: Install Render Gate"** downloads. It runs with a temporary profile that is deleted after the logon. |
| **Running an App** | | |
| `abap2ui5.openMode` | `"tab"` | How F9 opens the app: in an editor tab, in the bottom panel, or in your normal browser. The two embedded modes run through a **local auth proxy** that injects your SAP credentials (asked for once). |
| `abap2ui5.reloadOn` | `"activation"` | When the preview of the shown app class reloads by itself. A saved class is still inactive on the server, so the default waits for the activation - by **Ctrl+F3** or by any other tool: while the preview is marked *not activated*, the class is watched on the server. [Details](https://github.com/abap2UI5/vscode-extension/blob/main/docs/settings.md#abap2ui5reloadon). |
| `abap2ui5.reloadOnSave` |  | Reload the preview when the shown app class is saved. *(deprecated)* |
| `abap2ui5.previewThemes` | `[]` | Additional UI5 themes the preview's theme picker offers, merged after the built-in list - for a custom theme deployed on your system. |
| `abap2ui5.previewLanguages` | `[]` | Additional logon languages the preview's language picker offers, merged after the built-in list - passed to the app as `sap-language`. |
| `abap2ui5.codeLens` | `true` | Show *Run*, *Activate & reload*, *Check views* and *Autofix n findings* above the class definition of an abap2UI5 app. The autofix lens appears only while the view check has findings it can correct mechanically. |
| **View Check** | | |
| `abap2ui5.viewCheck.onSave` | `true` | Run the static view check every time a checkable file is saved: an ABAP class building views with `z2ui5_cl_ui5_view_builder`, or a raw `*.view.xml` / `*.fragment.xml`. Findings appear in the Problems panel. The command *"abap2UI5: Check Views (Static)"* runs the same check on demand. |
| `abap2ui5.viewCheck.live` | `true` | Also check while typing, shortly after each pause. Only the bundled property gate runs on a keystroke - it works in-process and needs no I/O; the render gate stays on save and on demand. |
| `abap2ui5.viewCheck.showUnread` | `true` | Mark the values and calls the view checker could not read - a method result, a value filled at runtime - as Information entries (`abap2UI5(unread)`), counted apart in the status bar. The rules do not judge them, so a clean file is clean only as far as it was read. Needs a linter release that places them; the bundled one does not yet. |
| `abap2ui5.viewCheck.minUi5` | `"1.71"` | The UI5 version to check against - **the version your system runs**. A control or property introduced after it is reported, and a deprecation only once it is in effect at that version. |
| `abap2ui5.viewCheck.distribution` | `""` | Which UI5 distribution the target system serves. SAPUI5 ships libraries OpenUI5 does not (`sap.ui.comp`, `sap.suite.*`, `sap.ushell`, `sap.fe`, ...): with `openui5` their controls are errors, with `sapui5` they are fine, and left unset they are hints. |
| `abap2ui5.viewCheck.rules` | `{}` | Which view-check rules are active, and how loudly. A rule id maps to `false` to switch it off, to `"hint"` / `"warning"` / `"error"` to change its severity, or to `{ "severity": …, "exclude": […] }`. |
| `abap2ui5.viewCheck.allow` | `[]` | Accepted deviations for the property gate, e.g. `sap.m.GenericTile.systemInfo` - each entry is passed to the checker as `--allow`. Merges with the `allow` list of a workspace's `abap2ui5lint.jsonc`. |
| `abap2ui5.viewCheck.render` | `false` | Also run the render gate: the reconstructed view is loaded with a real `XMLView.create` in headless Chromium. It needs the external checker - install it once with *"abap2UI5: Install Render Gate"*. |
| `abap2ui5.viewCheck.command` | `""` | Command that runs the [abap2UI5-linter](https://github.com/abap2UI5/linter) CLI **for the render gate** (the property gate is bundled and needs none), e.g. `node /home/me/linter/cli.mjs`. Empty: a checkout under `abap2ui5.mcp.reposRoot`, otherwise `npx` at the release commit of the bundled linter. |
| `abap2ui5.viewCheck.rollingBundle` | `false` | Download the render gate from the linter's **rolling** bundle instead of the immutable one of the bundled linter release. Off by default, and worth leaving off: the rolling bundle changes with every merge to the linter's main branch. Turn it on only to try an unreleased linter. |
| `abap2ui5.inlineFindings` | `"problems"` | Show the view check's message at the end of the line it concerns, next to the squiggle. A builder chain is long and the Problems panel is far away, so the message is put where you are already looking. |
| `abap2ui5.inlineSince` | `true` | Show the UI5 version a control or attribute arrived in, at the end of its line - warned when it is above `abap2ui5.viewCheck.minUi5`. The metadata ships with the extension, so this answers *"does my system have this yet?"* while you write the line rather than after the check runs. |
| `abap2ui5.inlineDeprecated` | `true` | Show a control's or attribute's deprecation at the end of its line, with the replacement the UI5 documentation names. Deprecations and `abap2ui5.inlineSince` share one decoration pass; this switch governs only the deprecation half. |
| `abap2ui5.inlineRoundtripCost` | `true` | Show what each **PUBLIC** attribute adds to a roundtrip, next to its declaration. abap2UI5 serializes every public attribute into the model on every roundtrip; the size is measured from the class's own literal seeds, or from a `<class>.mock.json` when there is one. |
| **Editor** | | |
| `abap2ui5.renamePreview` | `true` | Show the refactor preview when **F2** renames an event, a control id or a bound attribute, so every occurrence can be seen before it changes. |
| `abap2ui5.viewPreview.theme` | `"sap_horizon"` | The UI5 theme *"abap2UI5: Preview View (No System)"* renders in. Any theme name the runtime ships, e.g. `sap_horizon`, `sap_horizon_dark`, `sap_fiori_3`, `sap_belize`. |
| `abap2ui5.viewPreview.viewport` | `"1280x900"` | The viewport(s) the systemless preview renders at, `<width>x<height>` in CSS pixels - e.g. `390x844` to see the view the way a phone lays it out. **Several, comma-separated, become a device matrix**: `390x844,1280x900` renders both in one browser session and shows them side by side. The picture is taken full-page, so a view taller than the viewport is shown whole. |
| **AI Agents** | | |
| `abap2ui5.mcp.enabled` | `true` | Offer the [abap2UI5 MCP server](https://github.com/abap2UI5/mcp-server) to MCP clients in this window (Copilot agent mode and others). The server gives AI agents the abap2UI5 dev loop without an SAP system: capability queries, static view validation, deploy, build, headless run with screenshot. |
| `abap2ui5.mcp.system` | `true` | Also offer the **abap2UI5 System** MCP server, hosted by the extension itself: list the configured systems, search classes on the system, run an app through the auth proxy with a screenshot, report the last Push and Activate, run the workspace's unit tests. Acting on a system needs `abap2ui5.agent.enableAppTools` (operate an app) or `abap2ui5.agent.enablePush` (push class files). [Details](https://github.com/abap2UI5/vscode-extension/blob/main/docs/settings.md#abap2ui5mcpsystem). |
| `abap2ui5.chatTools` | `true` | Offer the editor's chat three read-only tools for what only this window knows: the view check's findings of a document as the Problems panel shows them (`#abap2ui5Findings`), the XML view reconstructed from an app class (`#abap2ui5View`) and the live JSON model of the app shown in the preview (`#abap2ui5Model`, desktop only). None of them contacts or changes a system - the tools that do stay with the MCP servers (`abap2ui5.mcp.system`). |
| `abap2ui5.agent.enableAppTools` | `false` | Allow the **abap2UI5 System** MCP server's app tools (`app_list`, `app_start`, `app_describe`, `app_act`) to operate abap2UI5 apps on the **real** active system: an AI agent fills fields and fires events through the abap2UI5 JSON protocol, **as the configured user** - an event runs for real and may save, post or delete data. Off by default; while it is off the tools stay listed and answer with how to allow them, sending nothing. User settings only: a workspace cannot turn it on. |
| `abap2ui5.agent.confirmActions` | `true` | Ask before every acting step of an AI agent on a system: each event fired with `app_act`, the first `app_start` of a class and every `push_and_activate` after a class's first push open a dialog naming the system, the class, the event and the values sent - **Allow**, **Allow for This Session** or **Deny**. No answer within two minutes declines, and nothing is sent. On by default. User settings only: a workspace cannot turn it off. [Details](https://github.com/abap2UI5/vscode-extension/blob/main/docs/settings.md#abap2ui5agentconfirmactions). |
| `abap2ui5.agent.enablePush` | `false` | Allow the **abap2UI5 System** MCP server's `push_and_activate` tool: an AI agent pushes class files on disk to the **real** active system and activates them, **as the configured user**. You are asked as for your own Ctrl+F3, and before every later push while `abap2ui5.agent.confirmActions` is on. Refused on a production system and in Restricted Mode. Off by default. User settings only: a workspace cannot turn it on. [Details](https://github.com/abap2UI5/vscode-extension/blob/main/docs/settings.md#abap2ui5agentenablepush). |
| `abap2ui5.mcp.command` | `""` | Command that starts the MCP server. Leave empty for the default: a local checkout under `abap2ui5.mcp.reposRoot` when present, otherwise `npx --yes -p @abap2ui5/mcp-server abap2ui5-mcp`. |
| `abap2ui5.mcp.reposRoot` | `""` | Folder containing sibling checkouts (`abap2UI5`, `samples-controls`, `samples`, `samples-stack`, and optionally `linter`, `mcp-server`, `abap-cloud-gui`). They are handed to the MCP server as `*_HOME` variables, and local `mcp-server` / `linter` checkouts found here are preferred over downloading via npx. |
| **Tools** | | |
| `abap2ui5.browserTools.confirm` | `true` | Ask before **Open in Browser Playground** and **Open in Layout Editor** put a class's source into the address of a page on abap2ui5.github.io. The page reads it in the browser and sends it to no server, but the link lands in the browser's history - and app source may be confidential. **Open, Don't Ask Again** in that dialog turns this off. On by default. User settings only: a workspace cannot turn it off. *Copy Share Link* never asks: it only copies. |
| `abap2ui5.report2cloud.path` | `""` | Folder of an [abap-cloud-gui](https://github.com/abap2UI5-addons/abap-cloud-gui) checkout (with `npm ci` done) whose converter *"abap2UI5: Migrate Classic Report to abap2UI5"* runs. Empty: the checkout `ABAP_CLOUD_GUI_HOME` names, otherwise the copy *"abap2UI5: Install Report Converter"* downloaded. |
<!-- END GENERATED SETTINGS -->

## In depth

A setting that is not listed below is described in full in the table above.

### `abap2ui5.systems`

The systems F9 can launch against. The active one is picked with the command **"abap2UI5: Select System"** and is remembered per window, so two windows can work against two systems at once. Credentials are stored per host, so switching does not ask again.

```json
[
  { "name": "DEV", "url": "https://dev:44300/sap/bc/z2ui5?app_start={class}&sap-client=100", "minUi5": "1.120", "distribution": "sapui5" },
  { "name": "Sandbox", "url": "https://box:44300/sap/bc/z2ui5?app_start={class}" },
  { "name": "PRD", "url": "https://prd:44300/sap/bc/z2ui5?app_start={class}", "role": "production" }
]
```

The fields of an entry beyond `name` and `url`, all optional:

| Field | Values | What it does |
| --- | --- | --- |
| `minUi5` | e.g. `"1.120"` | The UI5 version this system serves. While the system is active it replaces `abap2ui5.viewCheck.minUi5`; a repository's `abap2ui5lint.jsonc` wins over both. |
| `distribution` | `"sapui5"`, `"openui5"` | The UI5 distribution this system serves. While the system is active it replaces `abap2ui5.viewCheck.distribution`; a repository's `abap2ui5lint.jsonc` wins over both. |
| `role` | `"development"`, `"production"` | On a production system the agent tools refuse to start or operate apps (`run_app_on_system` included), Push and Activate and Replay Roundtrip are refused, and the status bar shows the role. |
| `auth` | `"basic"`, `"certificate"`, `"oauth"`, `"browser"` | How the auth proxy logs on to this system - see below. |

`auth`:

- `basic` (the default): user and password, asked for once per host and kept
  in the VS Code SecretStorage.
- `certificate`: an X.509 client certificate (`.pfx`/`.p12`, or PEM
  certificate and key) you choose per host with **"abap2UI5: Choose Client
  Certificate"**; the system maps it to your user. Only the file path
  (machine-local) and the passphrase (SecretStorage) are stored.
- `oauth`: OAuth 2.0 with a service key (SAP BTP ABAP Environment). Load the
  instance's service key per host with **"abap2UI5: Load Service Key"**, then
  log on in your browser. The key and the refresh token are kept in the
  SecretStorage, the access token in memory only.
- `browser`: a logon in a browser window the extension opens (the render
  gate's Chromium, or `abap2ui5.logon.browserExecutable`). Whatever the system
  asks for - SAML 2.0 single sign-on, Kerberos, a certificate from the OS
  store, the logon form - happens there, and the session cookies are kept in
  memory for this VS Code window only. Nothing is stored.

A profile can only tighten. A system you marked as `production` in your user
settings stays production when a workspace lists the same host without the
mark, and a mechanism other than `basic` that your user settings name for a
host stays in effect the same way. A field with a value the extension does
not understand is ignored and named in the *abap2UI5* output. The mechanisms
themselves - what is stored where, and what was verified against which kind
of system - are described in [auth.md](auth.md).

### `abap2ui5.allowUnauthorizedCerts`

Accept **every** TLS certificate that cannot be verified - self-signed certificates, private CAs not in the OS trust store, hostname mismatches - on **every** system, without asking. Off by default.

You normally do not need this: when a system's certificate cannot be verified, F9 and **"abap2UI5: Check System Connection"** show the certificate (subject, issuer, validity, SHA-256 fingerprint) and ask once whether to trust it. A trusted certificate is accepted for that system only, and the connection is refused if the system ever presents a different one. **"abap2UI5: Forget Trusted Certificates"** drops those answers. A system with a certificate from a public CA is never asked about.

**Security tradeoff:** while this is enabled, the connection to the system is encrypted but not authenticated - a machine-in-the-middle could present its own certificate and read the traffic, including the SAP credentials the local auth proxy injects.

This setting is read from your user settings only - a cloned repository cannot switch certificate verification off for you.

### `abap2ui5.logon.browserExecutable`

The browser a system with `"auth": "browser"` logs on in - the full path of a Chrome, Edge or Chromium executable. Empty (the default): the Chromium **"abap2UI5: Install Render Gate"** downloads. The browser is started with a fresh, temporary profile that is deleted after the logon, controlled over a pipe (no network port); the session cookies it hands over are kept in memory for this VS Code window only.

This setting is read from your user settings only - a cloned repository cannot choose which program is started.

### `abap2ui5.openMode`

How F9 opens the app.

- `tab`: embedded in an editor tab. Runs through a **local auth proxy** that injects your SAP credentials (asked for once) - no 401.
- `panel`: the same, but in the bottom panel area - the **abap2UI5 Preview** tab next to Terminal and Output.
- `external`: in the normal browser (reuses your existing login, no proxy needed).

The commands **"abap2UI5: Show the Preview in the Panel"** and **"abap2UI5: Show the Preview in an Editor Tab"** switch this setting and take a running app along, so the choice does not have to be made up front.

To reset the credentials, run the command **"abap2UI5: Clear Stored SAP Credentials"**.

### `abap2ui5.reloadOn`

When the preview of the shown app class reloads by itself.

- `activation`: on **Ctrl+F3** (*abap2UI5: Activate and Reload Preview*), which activates the class - through the *ABAP remote filesystem* extension in a class opened from the system, with *Push and Activate* in an app class on disk - and then reloads. An activation done any other way - the ABAP extension's own button, or Eclipse - is picked up too: while the preview is marked *not activated*, the class is watched on the server (through its ADT services) and the preview reloads as soon as it is active again. The **abap2UI5** output channel shows what the watch sees. Saving alone leaves the server on the active version, so it only marks the preview as *not activated*.
- `save`: on every save of the shown class.
- `never`: only on F9, the reload button or the status bar.

### `abap2ui5.viewCheck.command`

Command that runs the [abap2UI5-linter](https://github.com/abap2UI5/linter) CLI **for the render gate** - the property gate is bundled with the extension and needs no command. Leave empty for the default: a local checkout under `abap2ui5.mcp.reposRoot` when present (runs with VS Code's own Node.js), otherwise `npx --yes github:abap2UI5/linter` at the release commit of the linter this extension bundles.

Example for a local clone: `node /home/me/linter/cli.mjs`

This setting names a program the extension starts, so it is read from your user settings only - a cloned repository cannot point it somewhere else.

### `abap2ui5.viewCheck.render`

Also run the render gate: the reconstructed view is loaded with a real `XMLView.create` in headless Chromium. Unlike the bundled property gate this needs the external checker - install it once with *"abap2UI5: Install Render Gate"* (downloads the checker bundle and Chromium, runs with VS Code's own runtime), or provide your own via `abap2ui5.viewCheck.command` / `abap2ui5.mcp.reposRoot`.

The render gate starts an external process over the repository's code, so this setting is read from your user settings only in Restricted Mode, and the gate does not run there at all until the workspace is trusted.

### `abap2ui5.mcp.system`

Also offer the **abap2UI5 System** MCP server: real-system tools hosted by the extension itself - list the configured systems, search classes on the system (ADT quick search), run an app through the auth proxy with a headless screenshot, and - only with `abap2ui5.agent.enableAppTools` - operate an app through its JSON protocol; tell an agent the outcome of the last Push and Activate per class, run the workspace's unit tests without a system, and - only with `abap2ui5.agent.enablePush` - push and activate class files. Uses the same credentials the preview stores; the run tool needs the render gate's Chromium.

### `abap2ui5.agent.confirmActions`

Ask before every acting step of the **abap2UI5 System** MCP server's app tools (see `abap2ui5.agent.enableAppTools`): each event an AI agent fires with `app_act`, the first `app_start` of a class, and every `push_and_activate` after the first push of a class (see `abap2ui5.agent.enablePush`), opens a dialog naming the system, the class, the event, its arguments and the values sent with it - **Allow**, **Allow for This Session** (that class on that system, until the window closes) or **Deny**. Deny, or no answer within two minutes, tells the agent that you declined, and nothing is sent. On by default. User settings only: a workspace cannot turn it off.

### `abap2ui5.agent.enablePush`

Allow the **abap2UI5 System** MCP server's `push_and_activate` tool: an AI agent pushes class files on disk to the **real** active system and activates them, **as the configured user** - the same Push and Activate as Ctrl+F3, with the same questions: the first push of a class to a system, every later one while `abap2ui5.agent.confirmActions` is on, a push over a change made on the server since, and the transport request are put to you in a dialog. Refused on a production system and in Restricted Mode. Off by default; while it is off the tool stays listed and answers with how to allow it, sending nothing. User settings only: a workspace cannot turn it on.

### `abap2ui5.mcp.reposRoot`

Folder containing the checkouts the MCP server orchestrates (`abap2UI5`, `samples-controls`, `samples`, `samples-stack`, and optionally `linter`, `mcp-server`, `abap-cloud-gui`). The matching `A2UI5_HOME` / `SAMPLES_CONTROLS_HOME` / `SAMPLES_HOME` / `SAMPLES_STACK_HOME` / `AI_VIEW_CHECK_HOME` / `ABAP_CLOUD_GUI_HOME` environment variables are passed to the server, and local `mcp-server` / `linter` checkouts found here are preferred over downloading via npx.

What is found here decides which programs are started, so it is read from your user settings only.

### `abap2ui5.report2cloud.path`

Folder of an [abap-cloud-gui](https://github.com/abap2UI5-addons/abap-cloud-gui) checkout (with `npm ci` done) whose converter *"abap2UI5: Migrate Classic Report to abap2UI5"* runs - report2UI5 in `tools/report2ui5`, or report2cloud in `tools/report2cloud` in a checkout of the addon's 1.0.0; it is not on npm. Leave empty to use the checkout `ABAP_CLOUD_GUI_HOME` names, the variable the MCP server's `migrate_report` reads for the same purpose, or else the copy *"abap2UI5: Install Report Converter"* downloaded.

It decides which program is started, so it is read from your user settings only.

## Restricted Mode

The extension declares itself *limited* in an untrusted workspace, and the
settings above are the reason:

- **Never from a workspace, in any mode** (machine scope): the settings that
  name a program to start (`viewCheck.command`, `mcp.command`,
  `mcp.reposRoot`, `logon.browserExecutable`, `report2cloud.path`), that let
  an AI agent act on a system as you (`agent.enableAppTools`,
  `agent.enablePush`), that switch a confirmation off
  (`agent.confirmActions`, `browserTools.confirm`), that weaken the
  certificate check (`allowUnauthorizedCerts`) and that decide which build of
  the render gate is downloaded (`viewCheck.rollingBundle`). A cloned
  repository's `.vscode/settings.json` cannot set any of them.
- **Ignored from the workspace until you trust it**: `systems` and
  `launchUrlTemplate`, which decide the host F9 and the credential prompt talk
  to, and `viewCheck.render`. A trusted workspace can set them, so a team can
  share its systems in the repository.
- **Not run at all in Restricted Mode**: the render gate, the local backend,
  the unit-test runner (the tests are the repository's code), Push and
  Activate, Replay Roundtrip, and the install of the report converter.
- **Still started**: the MCP server and a report converter your user settings
  point at - both are programs you configured, not the repository. The MCP
  server starts outside the workspace folder there: `npx` would otherwise
  take the package from the folder's own `node_modules` or the registry its
  `.npmrc` names.
