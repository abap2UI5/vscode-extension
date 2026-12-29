# AGENTS.md

Single source of truth for agents working on the **abap2UI5 VS Code
extension** — the extension that launches `z2ui5_if_app` classes in an
embedded preview from the editor.

> These instructions OVERRIDE any default behavior and must be followed exactly.

## Language

**This entire project is in English.** All code, comments, identifiers, commit
messages, PR titles, PR descriptions, documentation, and any other text must be
written in English.

This explicitly includes **everything the user sees inside VS Code**:

- command titles in `contributes.commands`
- setting descriptions and `enumDescriptions` in `contributes.configuration`
- input-box titles and prompts, information/warning/error messages
- text rendered inside the webview (including `lang="en"` on the HTML)
- snippet names and descriptions

The extension was originally written in German and translated in 0.7.0. If you
find a German string anywhere, it is a leftover — translate it.

## Project layout

| Path | Purpose |
| --- | --- |
| `src/extension.ts` | Desktop activation: builds the `Session`, wires the preview surfaces, registers every command |
| `src/session.ts` | The desktop session object: all mutable state (shown app, tab, status bar, channels, proxy, focus bookkeeping) with one `dispose()` registered in `context.subscriptions` |
| `src/preview.ts` | The preview surfaces: panel view provider, editor tab, webview message handling, moving the app between tab and panel |
| `src/launch.ts` | F9 (`runApp`), the Ctrl+F3 activate-and-reload command, the proxy-status watch, the connect-system flow, the connection check command |
| `src/connectcheck.ts` | `vscode`-free: what the connection check's probes MEAN - launch-URL shape, DNS/TCP/TLS failure and HTTP-status classification, bootstrap-page detection - behind "Check System Connection" |
| `src/certtrust.ts` | `vscode`-free: certificate trust per system - what a presented certificate means for its origin (`decideTrust`: `trusted` / `pinned-match` / `pinned-mismatch` / `unknown`), the pin map keyed by https origin (SHA-256 fingerprints, `readPins` / `withPin`), the refusal wording, and `probeCertificate`, the handshake-only look at a host's certificate that sends no request |
| `src/certprompt.ts` | The plumbing around `certtrust.ts`: the pins in `globalState`, `ensureCertificateTrust` (the one modal that shows a certificate and asks, or the refusal for a flow without a UI), "Forget Trusted Certificates" |
| `src/previewcore.ts` | `vscode`-free preview core: the `AppTarget`, the load/stale messages, reload-trigger resolution, model roots, the recent-apps list, and what an edited model document may push into the running app (`applyModelMessage`) |
| `src/activationwatch.ts` | `vscode`-free activation watch: polls the class state on the server while the preview is stale and reloads on the observed activation |
| `src/web/startup.ts` | `vscode`-free: the web activation's ORDER - the registrations first, the data reads after, and the `DataGate` that holds the checks until the reads are in (a gate run before them would memoise an empty icon registry in the linter for the session; completion and hover need no holding) - `webstartup.test.ts`, since the in-host smoke test cannot run everywhere |
| `src/web/extension.ts` | Web-host activation (vscode.dev/BAS): registers the in-process features first, then loads the snapshot via `workspace.fs` (`startWeb`), registers the in-process features only - including the navigation map, the Control Properties view and the findings tree (fed by `webFindingsNow`, no baseline machinery) |
| `src/web/linterdata.ts` | `vscode`-free: the linter's own data files in the web build (`data/icons.json`) - read by the caller through `workspace.fs`, seeded into the `fs` shim under the path the linter reads |
| `src/webcheck.ts` | The web build's view check: the property gate scheduled live/on-save, repo config through `workspace.fs` (no render gate); every gate run waits on the entry's `DataGate`, and `webFindingsNow` answers nothing until it opens |
| `src/gate.ts` | The in-process property gate itself, shared by `viewcheck.ts` (desktop) and `webcheck.ts` (web) |
| `src/diagnostics.ts` | Findings -> VS Code diagnostics (ranges, severities, rule links), shared by both checks; `placeFindings` / `toDiagnosticsPlaced` split the two halves for the sweep, which places a disk file's findings while it has the text and publishes them later without it |
| `src/selector.ts` | The document selector all view providers share |
| `src/template.ts` | The app-class skeleton both entries insert |
| `src/ui5detect.ts` | Reads the system's `sap-ui-version.json` and offers to align the view-check settings; its status item also shows the system's abap2UI5 release (`showSystemRelease`) |
| `src/frameworkrelease.ts` | `vscode`-free: which abap2UI5 release a system runs - the `version` constant of `z2ui5_if_app` parsed out of its source (`parseFrameworkRelease`: comments skipped, any keyword case, backticks or quotes, a chained `CONSTANTS:`), read over ADT (`interfaceSourcePath`: `/sap/bc/adt/oo/interfaces/<name>/source/main`, a namespace percent-encoded) through an injected fetch as a background request (`readFrameworkRelease`: `release` / `missing` / `unknown`), and the per-origin cache it is kept in (`readReleaseCache`, `withAnswer`) |
| `src/systemrelease.ts` | Its plumbing: the cache in `globalState`, `knownRelease` for the check target (`extension.ts` lays it over the active system's profile; `configcore.ts` puts a repo config's `abap2ui5` above it), `refreshSystemRelease` in the background after a launch (once per origin and session) and a passed connection check, a changed value announced through `checkTargetChanged`. Never on the check's path |
| `src/linterdrift.ts` | `vscode`-free: does the project's own linter differ from the bundled one - the statements in order of trust (installed `node_modules/@abap2ui5/linter/package.json`, `package.json`'s dependency blocks, `.github/workflows/*.yml`: the Action's ref and npm/npx specs), the subset of npm semver a linter spec uses (`satisfies`; no verdict on tags, git URLs, variables), the verdict (an exact version by major.minor, a range by exclusion), the notice's wording and its dismissal key |
| `src/linterdriftview.ts` | Its plumbing: the files through `workspace.fs` per workspace folder, lazily (the first ABAP document or lint config the window shows), one non-modal notice per workspace and session with *Don't Show Again* in `workspaceState` (per pair of versions), a log line for every drift found |
| `src/unread.ts` | `vscode`-free: the places the view checker could not read - the `unread: Array<{ line, column, text }>` a linter release after 0.13.2 puts on the reconstruction and the check result, feature-detected (`unreadOf`: absent field = the old behaviour), the Information diagnostic's message, span, code (`unread`) and its own source (`abap2UI5`, never the findings' `DIAG_SOURCE`: the quick fixes, the findings tree, the inline annotations and the chat tool act on findings by that source), the reconstructed-XML preview's list of what was dropped (`droppedOf`: the placed spots, else the reconstruction's `unresolved`/`unparsed` notes), the status bar's sentence |
| `src/appsearch.ts` | "Run an App from the System": QuickPick over the ADT quick search |
| `src/openlink.ts` | `vscode`-free: what a `vscode://abap2ui5.abap2ui5/open` link means - `code=` (deflate-raw, base64url) or `src=` (https on GitHub's raw hosts only), the class file name, the size cap; links are untrusted input, any web page can open one |
| `src/openlinkview.ts` | The URI handler itself: fetches or unpacks the class, opens it as an untitled `.clas.abap`, offers F9 |
| `src/browsertools.ts` | `vscode`-free and web-safe (no `Buffer`): the way back to the browser tools - the links "Open in Browser Playground", "Open in Layout Editor" and "Copy Share Link" write (the playground's share fragment `2` + base64url of deflate-raw `[{ name, source }]`, `#<fragment>` for the playground, `#playground=<fragment>` for the layout editor, `?src=<raw URL>` for either), the name the class travels under (none for a namespaced class in the playground), the limits (`MAX_LINK` 32 000 for any link, `OS_OPEN_LIMIT` 2 000 before a link is handed to a Windows or unknown OS unasked - never cut), which links survive `env.openExternal`'s decode-and-`encodeURI` (`survivesOpenExternal`), the raw URL of a file from a GitHub remote or a vscode.dev `vscode-vfs` URI, and the texts |
| `src/browsertoolsview.ts` | Its plumbing, for both entries: the class document (and the playground's include files beside it), the question before the source goes into a public page's address (`abap2ui5.browserTools.confirm`), the GitHub address of a class too long for a link (the built-in Git extension's remotes at HEAD, or the `vscode-vfs` URI - fetched and compared with the editor's text, which alone proves it pushed, public and unchanged), the browser and the clipboard. Allowed in Restricted Mode |
| `src/inspect.ts` | Inspect mode's matcher: runtime control chain -> outline node (the builder call to jump to) |
| `src/modelview.ts` | The live-model document the preview's `{ }` button fills; "Apply the Model Document to the Running App" (registered in `extension.ts`) copies it for editing and pushes the edited JSON back through the pin's restore path |
| `src/webview.ts` | The module every webview page is imported from: re-exports the four `webview*.ts` files below and holds no markup of its own |
| `src/webviewshared.ts` | What the pages share: CSP nonce, HTML/script escaping, the theme / language / device-size lists, the inline icons, the base stylesheet (theme variables only) |
| `src/webviewpreview.ts` | HTML for the running app's preview: toolbar, theme/language pickers, device sizes, loading overlay, the page script |
| `src/webviewpanels.ts` | HTML for the pages that need no running app: the "Control Properties" form, the static view preview, the navigation map |
| `src/webviewwelcome.ts` | HTML for the welcome screen (the open-mode-aware empty state) |
| `src/proxy.ts` | Local reverse proxy that logs every request on with its `AuthStrategy` (basic auth, a client certificate, the session cookies of a browser logon) so the embedded iframe avoids a 401; authorized by the token in its own url. Holds `SapProxy` whole (the listener, the token gate, the certificate check per request, the roundtrip ring) and re-exports the free-standing helpers of the four `proxy*.ts` parts - the module everyone imports from; the parts never import it (`proxysplit.test.ts` pins both) |
| `src/proxyadt.ts` | `vscode`-free: the ADT side of the proxy as pure parsing and types - `AdtStatusError`, `AdtClassState`, `AdtClassRef`, `parseAdtClassRefs` |
| `src/proxyhtml.ts` | `vscode`-free: what the proxy does to an HTML document - `allowFraming`, `injectRuntimeHook` with the injected script, `RUNTIME_MESSAGE_MARKER`, the size limit for injection |
| `src/proxybody.ts` | `vscode`-free: reading a response body in the proxy - `describeRejection` (redacted) and its sniff limit, `decodeBody`, `withUtf8Charset` |
| `src/proxyheaders.ts` | `vscode`-free: the proxy's header-level rules, free of state - the token segment and `TOKEN_COOKIE`, the constant-time `tokensEqual`, `isLoopbackHost`, `rewriteSetCookie`, `rebasedReferer`, `requestHostname`, the hop-by-hop list |
| `src/authstrategy.ts` | `vscode`-free: how the proxy logs a request on to the system - `AuthStrategy` (the headers for every outgoing request; optionally `prepare( )` awaited before each request, cookies merged into the client's `Cookie` header with `takeSetCookie` for a sliding session, TLS options for the handshake, `classifyAnswer` for a redirect to the IdP or a logon form; what a 401 means - `rejected` / `expired` / `ignore` - and the `texts` the breaker answers with) and its implementations `BasicAuthStrategy` (the old breaker sentences verbatim, `BASIC_TEXTS`) and `CertificateAuthStrategy` (no header, the client certificate in the TLS options); the secret sits in a `#private` field that neither serializes nor prints. `InteractiveLogonRequired` is a logon that needs the user |
| `src/logon.ts` | `vscode`-free: `strategyFor(profile, origin, deps)` - the ONE place a profile's `auth` becomes a strategy, one `case` per mechanism, the secrets from injected `deps`; `secretKeysFor` (every mechanism's per-origin SecretStorage key, `session` reserved); the refusals for a flow without a UI (`certificateNeeded`, `oauthLogonNeeded`) |
| `src/oauth.ts` | `vscode`-free: OAuth 2.0 with a service key (`auth: "oauth"`, SAP BTP ABAP Environment) as decisions without I/O - the service key shapes accepted (`parseServiceKey`: `url` + `uaa.url`/`clientid`/`clientsecret`, the `credentials` wrapper, `endpoints.abap`; https only) and `keyOriginMismatch`, the SecretStorage entry (`StoredOAuth`: the whole key and the refresh token), PKCE `S256`, `state` and the authorize URL, `readCallback` (the state compared in constant time), the token requests over an injected `TokenPost` and what each answer means (`parseTokenAnswer`: `refused` / `client` / `transient` / `malformed`), `refreshDueAt` (80 % of the lifetime, a minute before the end at the latest), and `OAuthStrategy` - the bearer, the single-flight renewal in `prepare( )`, `InteractiveLogonRequired` when the UAA refuses it, one renewal after a 401 and `rejected` after a second |
| `src/oauthflow.ts` | `vscode`-free: the I/O of that logon - the loopback callback listener (`startCallbackListener`: `127.0.0.1`, a random port, a `randomBytes(16)` path, non-loopback `Host` refused, closed after the first callback on its path, timeout and abort), `postForm` (node `http`/`https`, capped, timed out) and `logOnInBrowser`, the authorization-code flow over an injected `openBrowser` |
| `src/oauthprompt.ts` | Its plumbing: "Load Service Key" (file picker, the mismatch question, the key into `abap2ui5.oauth:<origin>`), `ensureOAuthLogon` for `strategyFor` (renewal with the stored refresh token, else the browser through `env.openExternal` with a cancellable notification, one per origin at a time; `mayAsk: false` never opens a browser and throws `oauthLogonNeeded`) |
| `src/logonprompt.ts` | Its plumbing: `strategyForSystem` (basic via `ensureCredentials`, the certificate from `globalState` + SecretStorage + file, the OAuth logon from `ensureOAuthLogon`, the browser logon from `browserSessions` or a new logon with a cancellable progress notification - never for `mayAsk: false`), the file picker and passphrase prompt behind "Choose Client Certificate", "Log On in Browser", the executable pick (`abap2ui5.logon.browserExecutable`, else the render gate's Chromium via `findChromium`, else "Install Render Gate" / the setting), `reportLogonFailure` |
| `src/browserlogon.ts` | `vscode`-free: the browser logon of `auth: "browser"` (docs/auth.md 3.1) - `runBrowserLogon` (a headed Chromium over `cdp.ts` with a throwaway `--user-data-dir` under the given root, deleted on every path - leftovers of a crash by `removeStaleProfiles`; the launch page navigated to over the protocol, never in argv; done when a top-level 200 of the system's origin is not the logon form (`isAppAnswer`, `looksLikeLogonPage` of `connectcheck.ts`) AND a session cookie exists (`Network.getCookies`, HttpOnly included); timeout, closed window and abort end it as `BrowserLogonError`), which cookies are kept (`sessionCookiesOf`: `MYSAPSSO2` and `SAP_SESSIONID_*` of the host, nothing else), `BrowserSession` / `browserSessions` (MEMORY ONLY, per origin, `#private`), `BrowserLogonStrategy` (cookies only, `takeSetCookie` for the sliding session, `expired` on a 401, a redirect off the origin or to `/sap/saml2/`, or an HTML answer where data was expected - `browserAnswerVerdict`), `logonUrlOf`, `pickExecutable`, `browserLogonNeeded` (the MCP refusal naming F9) |
| `src/cdp.ts` | `vscode`-free: the minimal Chrome DevTools Protocol client over `--remote-debugging-pipe` (fd 3/4, NUL-framed JSON; no port): commands with ids, events, flattened target sessions, everything failed once the pipe closes; never logs a message (cookie values travel in them) |
| `src/clientcert.ts` | `vscode`-free: the client certificate of `auth: "certificate"` as data - the remembered choice per origin (`choiceFor` / `withChoice`, a PATH, read tolerantly), `loadClientCertificate` (reads the files, checks passphrase, key match and expiry - `notAfter` of a PKCS#12 through the secure context - warns 14 days ahead), and `clientCertificateRefusal`, the sentence for a server's TLS alert about the client side of the handshake |
| `src/systems.ts` | Named launch profiles, the active-system state, credentials per host |
| `src/systemprofile.ts` | `vscode`-free: what a `systems` entry may say beyond name and url - `role`, `minUi5`, `distribution`, `auth` (`AUTH_KINDS`: `basic`, `certificate`, `oauth`, `browser`) - parsed tolerantly (`profileFieldsOf`; what was ignored is `profileNotes`, logged once per change of the setting), `production` and a non-basic `auth` kept from the settings scopes a workspace's list shadows (`tightenRoles`, `tightenAuth`), the status bar's role text, and the detected UI5 version written back into an entry (`withDetectedUi5`) |
| `src/checktarget.ts` | The settings half of a desktop check's options: the four `viewCheck` settings with the active system's profile laid over them (`checkSettings`, the precedence itself is `settingsForSystem` in `configcore.ts`), and the change notice / generation the view check and the inline annotations re-check on |
| `src/viewcheck.ts` | Static view checks via abap2UI5-linter: live + on-save + on-demand + workspace, findings as diagnostics. The module everyone imports from; itself it holds the per-document check (`checkDocument`, its debounce timers and run generations, `findingsNow`) and the registration, and re-exports what lives in the four `viewcheck*` modules below |
| `src/viewcheckoptions.ts` | The view check's questions about a DOCUMENT (VS Code plumbing): `isCheckable` with its per-version memo, `hasOwnView`, `pickDocument`, the directory a repo config is discovered from, the options and the baseline root governing a file |
| `src/viewcheckrender.ts` | The view check's call of the external render gate: `checkerCommand` (the ladder itself is `checkcore.ts`), `spawnEnv`, and one run over a scratch copy with timeout and abandonment (`runRenderGate`); the extension context and the log opener registration hands in live here (`setRenderGateHost`). WHETHER the gate runs - trust, `render: false`, a failed or busy install - stays in `viewcheck.ts` |
| `src/viewcheckcaches.ts` | The view check's two result caches and the one rule that drops both (`dropCachesIfConfigChanged`): the per-document gate memo and the sweep's per-file cache, with the config and check-target generations they were filled under - assigned here only |
| `src/viewchecksweep.ts` | The view check over the whole workspace: `sweepWorkspace` and the three commands made of it (Check Workspace, Fix Workspace, Update Baseline); owns the `sweeping` flag that keeps a sweep's own opens from scheduling checks (`isSweeping`) |
| `src/compat.ts` | `vscode`-free: the bundled linter's compatibility record (`@abap2ui5/linter/compat`, copied next to the bundle by `esbuild.js` like the snapshot; null when the pin ships none) and what it says about a workspace's framework pin - the one parser of `abaplint.jsonc`'s `dependencies[].branch` (`scaffold.ts` uses it too), `compareRelease`, `compatVerdict`, the activation line |
| `src/compatcheck.ts` | The framework-pin check's plumbing: a warning on the `branch` line of an open `abaplint.jsonc` pinned below what the bundled linter assumes, on open and save |
| `src/checkschedule.ts` | The view check's `vscode`-free SCHEDULING, shared by `viewcheck.ts` and `webcheck.ts`: the per-document gate memo (`GateMemo` - one gate run per document version and config generation, seeded by whichever of `findingsNow` and `checkDocument` asks first; the lens/code-action refetch ~250 ms after a change used to gate, and the live check 400 ms after it gated the same text again), the order a re-check of every open document runs in (`recheckSchedule` - the visible editors at once, the rest `RECHECK_STAGGER_MS` apart; activation, a config change and a class-index change all re-check what is open) and the workspace sweep's loop (`sweepInBatches` - a batch's I/O staged together, the files gated in order, a turn for the host after every gated file), and what the sweep cache holds per file (`SweepEntry`, `sweepEntryOf`: the findings' ranges and a `textFingerprint`, never the text - it kept every red file's whole text until a config change) |
| `src/checkcore.ts` | The view check's `vscode`-free decisions: checkability (`isCheckableSource` - what the linter's `checkAbapSource` judges, a viewless app class and `allClasses` included - and `isViewSource`, what the systemless preview and the mock generator need), the workspace fix's tally, the render-gate command ladder, scratch-file naming, the JSON report parsing, where a disable directive may be written, what the view preview shows after a refresh that threw (`failedPreviewState`) |
| `src/childproc.ts` | `vscode`-free: the ONE way a checker is started - shell quoting of program AND arguments, timeout, kill of the whole process tree, "nobody is waiting any more", and the set of children still running that `killAllRunning` kills (tree and all) when the extension goes away - a disposable in `context.subscriptions` and `deactivate` in `extension.ts`, because a detached child outlives a window reload |
| `src/configcore.ts` | `vscode`/`fs`/`path`-free: what an `abap2ui5lint.jsonc` MEANS for a check (precedence, nearest-config discovery, baseline application) - shared by the desktop and web readers |
| `src/lintconfig.ts` | Discovers and merges the repo's `abap2ui5lint.jsonc` with the VS Code settings; applies its `baseline` file (mtime-cached) |
| `src/baselinefile.ts` | `vscode`-free: reading and writing the repository's baseline file - the linter's own keys, a baseline that does not parse never silently replaced, and every write confined to the workspace folder holding the config (`baselineWriteRefusal`, see Conventions) |
| `src/quickfix.ts` | Code actions: the linter's own fixes, "fix all", the disable-directive waiver, "add to baseline", and the one correction composed here - the WHEN branch for `event-without-handler` |
| `src/handlerstub.ts` | `vscode`-free: where a `WHEN` branch for an unhandled event goes in the class's `CASE client->get_event( )` and what it says - before `WHEN OTHERS`, else before `ENDCASE`, in the neighbours' indentation, quote and keyword case; nothing without such a CASE. The CASE region itself (`eventCaseRegion`, `ownLevel`) lives in `contextevents.ts` (re-exported by `context.ts`), which restricts the event rename, highlights, lens and Go-to-Definition to the WHENs at its own level |
| `src/language.ts` | The VS Code plumbing for completion/hover (`languagecore.ts` decides the offers); the chain formatter and method navigation |
| `src/context.ts` | `vscode`-free: "what is being written here?" - the position analysis behind completion, hover, the outline, the property editor and the event wires. The module everybody imports from; it only re-exports the five below (`contextsplit.test.ts` pins that its exports are unchanged and that none of the five imports it back) |
| `src/contextnames.ts` | `vscode`-free leaf: what both halves share - `WriteContext`, `DEFAULT_LIBRARY`, `splitName`, the library of a prefix |
| `src/contextscan.ts` | `vscode`-free, internal to the `context*` modules: the ABAP call scan (which call and which literal the cursor is in, memoised) and the argument readers (named, positional, doubled quotes, commented-out lines blanked) |
| `src/contextchain.ts` | `vscode`-free: the builder chain - `ContainerStack` (which control an `a( )` belongs to, handles included), `abapNsMap`, `abapContextAt`, `abapBindingContextAt`, `viewOutline`, `controlCallAt` |
| `src/contextevents.ts` | `vscode`-free: events and bindings in an ABAP source - the `_event( )` calls, the `CASE client->get_event( )` regions and their WHEN branches, the event spans a rename replaces, the `_bind( )` argument and the bindable attributes |
| `src/contextxml.ts` | `vscode`-free: raw view/fragment XML - the element tags with the namespaces in scope at each (`xmlScopedTags`, `xmlNsMapAt`, `xmlNsMap`) and `xmlContextAt` |
| `src/languagecore.ts` | The `vscode`-free completion/hover core: combines `context.ts` (where the cursor is) with `metadata.ts` + `bindingpaths.ts` (what may go there) into plain offers |
| `src/clientapi.ts` | The `z2ui5_if_client` method reference (signatures + docs) behind the `client->` hover and completion - `vscode`-free; read from `dist/client-api.json` beside the bundle on first use (the web entry hands the text in, like `snapshot.ts`) |
| `src/chainformat.ts` | Format Document for builder chains: hands on the linter's own `chain-house-layout` fixes (never a second layout algorithm) |
| `src/renderloc.ts` | Places a render-gate error message on the source line quoting its token |
| `scripts/generate-client-api.mjs` | Regenerates `src/data/client-api.json` from `z2ui5_if_client.intf.abap` (local checkout or GitHub raw) |
| `src/bindingpaths.ts` | Binding-path offers from the model shape the linter derives (`prepareAbap( ).modelShape`) |
| `src/viewpreview.ts` | "Preview View (No System)": runs the linter's `--screenshot` over the buffer and shows the PNGs in a panel that re-renders on save or, in Live Preview, on edits |
| `src/mockgen.ts` | `vscode`-free: a `<class>.mock.json` skeleton out of `prepareAbap( ).modelShape` - sample strings, 0, false, two rows per table, structures recursively, undeclared (DDIC) roots left `{}` and named |
| `src/mockfile.ts` | "Generate Mock Data for This App": writes the skeleton beside the class (asking before it replaces one), or opens it untitled for an ADT document |
| `src/xmlpreview.ts` | "Show Reconstructed XML View": virtual document + live refresh |
| `src/xmlformat.ts` | Pretty-printer for the reconstructed view trees (`prepareAbap( ).nodes`) |
| `src/renamewires.ts` | `vscode`-free: where a control id and a bound attribute are written - both ends of the strings an app is wired with, for F2; and the one answer to "what is under the cursor" and "which spans belong to it" (`renameTargetAt`, `renameSpans`) that F2 and Find All References (`wireReferences`) share |
| `src/extractview.ts` | `vscode`-free: the edits that move a chain tail into a handle-taking method (where a chain may be cut) |
| `src/examples.ts` | `vscode`-free: finds and ranks a control's uses in the sample catalogues |
| `src/catalogue.ts` | `vscode`-free: parses the sample repositories' committed `catalogue.json` (three sibling shapes, pinned in `src/test/fixtures/catalogue-*.json`) and matches a control against the entries |
| `src/exampleview.ts` | "Show Examples for this Control": catalogue discovery, the remote-catalogue fallback (fetch + day cache in memory and `globalState`), QuickPick, opens the hit (editor or GitHub) |
| `src/annotations.ts` | `vscode`-free: what a line deserves to be told about it - `@since` and deprecation per control/member (of a builder chain, and of a raw XML view through the linter's `parseXml`, each element in its own namespace scope - `xmlNamespaceScopes`), roundtrip cost per PUBLIC attribute |
| `src/inlineview.ts` | The one decoration pass that renders all three inline annotations (findings, `@since`/deprecation, cost) - for builder classes and raw XML views; `@since` compares against `optionsFor( ).minUi5`, the floor the view check uses; per editor and style it remembers what it last set (`decorationSignature`, `annotations.ts`) and skips `setDecorations` for an identical list - the pass runs twice per typing pause, and the second one repeated the first |
| `src/abbreviation.ts` | `vscode`-free: Emmet-style abbreviations -> element tree -> chain (emitted by `xmltoabap.ts`) |
| `src/development.ts` | Desktop development tree, local example, favorites, editor to app highlighting |
| `src/controlexplorer.ts` | Metadata picker, version hints, control examples and ABAP insertion |
| `src/preview-geometry.cjs` | Optional Node preload for the live render child. Records UI5 rectangles for each screenshot in the temporary render directory |
| `scripts/benchmark.mjs` | Synthetic scaling benchmark of outline, matching and model diff |
| `src/appview.ts` | The "abap2UI5 Apps" tree: every z2ui5_if_app class with run/preview/check - listed from the app-class index (`appClassEntries`), never from a sweep of its own, so a save moves one node - and the index announces a save or an open only when the entry changed (`sameAppClassEntry`), so most do not re-render the tree |
| `src/findingsview.ts` | The "abap2UI5 Findings" tree in the Explorer: the published diagnostics grouped by rule |
| `src/findingsbar.ts` | The view check's status-bar line: counts of the active file's findings, from the published diagnostics |
| `src/codelens.ts` | Run / Activate & reload / Check views / Autofix / Run unit tests (when a `*.clas.testclasses.abap` sits beside the class) above the class definition |
| `src/unitrunner.ts` | `vscode`-free: what "Run Unit Tests (No System)" decides - the runner (mcp-server's `scripts/ci-unit.mjs` from a checkout under `mcp.reposRoot`, else `npx -p @abap2ui5/mcp-server abap2ui5-unit`), its arguments (`src` or the class's folder, `--class` per class, `--home`, `--json` for the Testing view), the shell-quoted terminal line, the banner |
| `src/unitdiscovery.ts` | `vscode`-free: the test classes (`CLASS … FOR TESTING`) and test methods (`METHODS … FOR TESTING`) of a `*.clas.testclasses.abap` with the range each is declared at, plus the fixtures (`setup`, `class_setup`, …) - read off the blanked source, never the raw text |
| `src/unitresults.ts` | `vscode`-free: the runner's `--json` report as one result per test method (`parseUnitReport` - a report that is empty, cut off or not the runner's is ONE error result, never an exception) and what it says about each known method (`outcomesFor` - a method the report does not name is "not run", never "passed": the runner stops at the first failure), and a whole run as results (`resultsOfRun`: the report, or one error result for a runner that could not start or timed out - the Testing view and `run_workspace_unit_tests` share it). The report carries NO source position |
| `src/report2cloud.ts` | `vscode`-free: what "Migrate Classic Report to abap2UI5" decides - where abap-cloud-gui's converter CLI is - report2UI5's `tools/report2ui5/cli.mjs`, else 1.0.0's `tools/report2cloud/cli.mjs` (`cliIn`) - (`abap2ui5.report2cloud.path`, then `ABAP_CLOUD_GUI_HOME`, then a `cloudGui` directory under `mcp.reposRoot`, then the copy "Install Report Converter" installed - not handed in in Restricted Mode; an explicit answer that does not hold is reported, never skipped), the program and class names the CLI derives, its arguments, what its exit code and output mean (0 converted, 2 refused with `file:row:col - reason` lines, 1 wrong call, a missing `npm ci`), and the range a refusal underlines |
| `src/report2ui5install.ts` | `vscode`-free: what "Install Report Converter" does - the plan out of the `src/data/report2ui5.json` pin (codeload's tarball of the pinned abap-cloud-gui commit, then each npm package of the parser's closure; root `<storage>/report2ui5/<commit>/` with `tools/...` and `node_modules/...`), the verification before anything is written (each pinned file's size and SHA-256 of its unpacked content - the tarball's own bytes are not pinned, GitHub does not promise byte-stable archives; npm's SRI `integrity` of each package before it is read), the reading of the archives through an injected `tar` `Parser` (only the pinned files of the source tarball, refusing `..`, absolute paths, backslashes, links at or above a pinned file, any link in a package, duplicates, missing files), and the atomic finish (a staging directory renamed into place, older commits removed after) |
| `scripts/generate-report2ui5.mjs` | Regenerates `src/data/report2ui5.json` and package.json's `report2ui5Release` from abap-cloud-gui (a commit: `--ref`, a checkout's HEAD, or main's tip; its codeload tarball, or `--tarball <file>` - a `git archive` of the commit does as well): the CLI's import closure read by esbuild out of the archive, each file with its size and SHA-256, and the `@abaplint/core` closure out of the archive's own package-lock.json; `--check` fails when either file is stale |
| `src/migratereport.ts` | The command's plumbing: report pick (explorer/editor uri, active `.prog.abap`, open dialog), the installed copy's root (none in Restricted Mode) for the ladder's last rung, *Install* before *Configure…* when nothing is configured, "Install Report Converter" itself (refused in Restricted Mode; `fetch` with progress, cancellation, a timeout and a size cap; `tar` from `dist/rendergate-tar.js` through `loadTar`), class-name prompt, output folder, the overwrite question, the CLI through `childproc.run` with VS Code's own Node, refusals as diagnostics on the report, *Write Partial Result*, opening the class beside its migration report |
| `src/localbackend.ts` | `vscode`-free: what the "Local (transpiled)" system decides - the program (`resolveLocalHost`: an mcp-server checkout under `mcp.reposRoot`, else `npx --yes -p @abap2ui5/mcp-server@<localBackend.mcpServer> node <launcher>`), the folder it collects (`projectRootFor`, `sourceFolderFor`: `.abapgit.xml`'s STARTING_FOLDER, else `src`, else the project; a class outside it is built from its own folder), the node-runtime release (`runtimePinFor`, the `abaplint.jsonc` pin from 1.145.0 on), the launcher's environment, its one machine-readable stdout line (`parseLauncherLine`), the start with readiness, timeout and process-tree kill (`startLocalHost`), when F9 may reuse the running host (`sourceFingerprint`, `decideStart`), the proxy's `LocalBackendAuth` (the per-start token as an `AuthStrategy` header), and the honest note about `<class>.mock.json` (`mockNote`) |
| `src/localbackendview.ts` | Its plumbing (desktop only): F9 on the local profile (`runLocal`: Restricted Mode refusal, the class's file, saving dirty documents of the folder, build + (re)start with progress, the proxy pointed at the host, the preview without an activation watch), `rebuildAndReload` for a save in the built folder and Ctrl+F3, stopping on a system switch and with the window, the "abap2UI5 Local Backend" output channel |
| `src/localbackend-host.mjs` | The launcher the local profile starts - NOT bundled, copied to `dist/` (and `dist-test/`) by `esbuild.js`: imports mcp-server's `collectObjects`/`writeObjects` (`scripts/ci-unit.mjs`), `buildNpm` (`lib/npm-backend.mjs`) and `startHost` (`lib/npm-host.mjs`) from the pinned package, puts a constant-time token check in front of the host, prints `ABAP2UI5_LOCAL_READY {...}` or `ABAP2UI5_LOCAL_FAILED {...}`, and exits when its stdin closes. With `ABAP2UI5_LOCAL_DEBUG=1`: builds with `withLint` (for `@abaplint/core`), imports `localdebug-host.mjs` from beside itself, serves the debug build before the host starts, gates the roundtrips, reads debugger commands from stdin; a debugger it cannot set up is the ready line's `debug.unavailable`, never a failed start |
| `src/localdebug-host.ts` | `vscode`-free, bundled on its own as the ES module `dist/localdebug-host.mjs` (and `dist-test/`): the debugger's half in the host process - decodes the transpile's `.mjs.map` mappings, finds the workspace's own modules (`findDevModules`: the source map points into the collected folder; the framework and test classes never), instruments them with the vendored playground code (`debugBuild`, a parse check, the `abap.dbg` prelude on the first line), serves them through a `module.register` loader hook (the disk stays as the transpiler wrote it), wires the vendored runtime half to stdout lines (`startDebugRuntime`), and `roundtripGate` (POSTs one at a time, idle -> the playground's `operationEnded`) |
| `src/localdebug.ts` | `vscode`-free: the Debug Adapter Protocol side of that debugger - `verifyBreakpoints` (the playground's rule: next statement of the method, never past a blind one or onto a taken line, unverified outside the build), the host's ready-line `debug` field and `ABAP2UI5_DEBUG` lines, and `LocalDebugSession`: DAP requests to the playground's commands over stdin (breakpoints, options, resume run/over/into/return, pause, frame, expand in blocks of 50, watch, hover, set), host events to `stopped`/`continued`/`terminated`, re-verification after a rebuild |
| `src/localdebugview.ts` | Its plumbing (desktop only): the inline adapter (`DebugAdapterInlineImplementation`) for the `abap2ui5-local` debugger type, its configuration provider, "Debug App (No System)"; registers the session as the local backend's debug controller (`setDebugController` in `localbackendview.ts`), starts the debug host, shows the app after `configurationDone`, and sets the proxy's forward hold while stopped |
| `src/unittests.ts` | The command's plumbing: the one reused "abap2UI5 unit tests" terminal (recreated when cwd or the `*_HOME` env changed), the class from the tree node / lens / active editor, the Restricted Mode refusal |
| `src/testexplorer.ts` | The same tests in the Testing view (desktop only): a `TestController` with items per include / test class / method and one *Run* profile, run through `childproc.run` with `unitTestArgs` plus `--json`. Lazy - the workspace is searched when the Testing view asks, an include is parsed when it is expanded, opened or run; follows the test includes through the one watcher in `codelens.ts` (`onDidChangeTestInclude`). A failure is shown at the method's declaration, because the runner names no line |
| `src/mcp.ts` | Registers the abap2UI5 MCP server (mcp-server, started in the first local workspace folder) and the in-extension system server for MCP clients in the window; `checkoutEnv()` is the `*_HOME` set the unit-test runner shares |
| `src/mcprpc.ts` | Minimal MCP JSON-RPC dispatch (initialize, tools/list, tools/call) behind the system server |
| `src/chattools.ts` | `vscode`-free: the three read-only language model tools the editor's chat gets (`abap2ui5_get_view_findings`, `abap2ui5_get_reconstructed_view`, `abap2ui5_get_running_app_model`) - only what the window knows and no MCP server offers, so nothing is offered twice and none acts on a system (hence no `prepareInvocation`). Each tool is one `McpTool` over an injected `ChatToolHost`; `CHAT_TOOLS` is what `contributes.languageModelTools` is held to (`manifestEntry`, with the `when` that follows `abap2ui5.chatTools` and keeps the model tool out of the web host), `invokeChatTool` the adapter to the language-model-tool shape, and every answer is capped at 50 KB (`capText`) and says when it was cut. Imports `mcprpc.ts` as types only - that module pulls node's `crypto`, and this one is in the web bundle |
| `src/chattoolsview.ts` | The plumbing around it, shared by both entries: the findings out of the published diagnostics (never a check of its own), the view through `xmlpreview.ts`'s `reconstructedXmlOf`, the running app's model handed in by the desktop entry (`requestModelDump` in `preview.ts` - the `{ }` button's command, answered to the caller instead of a document), and the registration with `vscode.lm.registerTool` - feature-detected, and following `abap2ui5.chatTools` |
| `src/mcpsystem.ts` | The abap2UI5 System MCP server: HTTP host + the real-system tools (`list_systems`, `search_apps`, `run_app_on_system`, the app tools below, and the agent's back channel of `agentloop.ts`) |
| `src/agentloop.ts` | `vscode`-free: the agent's back channel, three tools of the system server over injected `AgentLoopDeps` - `get_activation_result` (read-only: the window's `ActivationLog` as JSON, each message with severity, text, workspace-relative file, line, column - what Problems shows), `push_and_activate` (Restricted Mode, then `abap2ui5.agent.enablePush` refused before anything; `files` resolved inside a workspace folder and to one file per class, `pushTargets`; each class through `pushflow.ts` as an agent's call; a declined class stops the rest) and `run_workspace_unit_tests` (refused in Restricted Mode; `unitTestTarget`: one class with its test include, a named folder or the only one; `unitTestReport`: one entry per test method of the covered includes through `outcomesFor` - skipped after the first failure, never passed -, the declaration's line where the runner reports none, fixtures and broken runs as their own entries, failure texts cut at 2000 characters). NOT `run_unit_tests`: mcp-server, registered in the same window, has a sandbox tool of that name. Not LM tools (T10 option a: nothing offered twice) |
| `src/agentloopview.ts` | Its plumbing (desktop only): the folders, the opt-in read per call, the push through `pushactivate.ts`'s `pushForAgent`, and the unit-test run with the runner, arguments (`--json`) and timeout the Testing view uses, through `childproc.run`, plus the test includes it covers (from the editor where one is open) |
| `src/agent-client.ts` | The entry of the `dist/agent-client.js` bundle (the vendored client, snapshot and viewxml alone) `agentapps.ts` loads on the first app_* call - ~50 KB that stays out of the activation bundle, the way `rendergate-tar.ts` keeps `tar` out; the test build puts the same file in `dist-test/` so the real loader runs in `npm test` |
| `src/agentapps.ts` | `vscode`-free: the agent app tools on a real system (`app_list`, `app_start`, `app_describe`, `app_act`) - the vendored client loaded through `createRequire` from `dist/agent-client.js` on first use (`agentClient( )`), the client's `transport` through the auth proxy (endpoint, method, cookies - the CSRF handshake and the `sap-contextid` per session are the vendored client's, the transport only carries their headers) and its `location` (the system's launch URL), the system selection and the `abap2ui5.agent.enableAppTools` gate around mcp-server's vendored client, and the confirmation of every acting step (`abap2ui5.agent.confirmActions`: an `app_act` event and the first `app_start` of a class wait for the injected `confirm` - the modal itself is `confirmAgentStep` in `mcpsystem.ts` - with a timeout, one question at a time, and the per-system-and-class *Allow for This Session* memory), and a session the client left out of sync (an event that may have run, its answer lost) refused BEFORE that question - the screen the question shows is read with an event-less `act`, never `describe`, which is the client's resync |
| `src/vendor/playground/` | VENDORED from abap2UI5/browser-playground (`src/editor/instrument.mjs`, `src/runtime/debug.mjs`, `src/runtime/app-state.mjs` as `.js`) at the commit `source.json` records - the playground's debugger; never edited here, the `.d.ts` beside each copy are this repository's own typings |
| `scripts/vendor-playground.mjs` | Copies those modules at a commit: the sibling imports to `.js`, and in `debug.js` the worker transport (`self.postMessage`) replaced by a settable sink (`setDebugSink`) - an exact-match replacement that refuses to vendor when upstream changed those lines; writes the header and `source.json`; `--check` fails when a copy drifts from the recorded commit; `bump-playground.yml` re-vendors from the playground's main weekly |
| `src/vendor/agent/` | VENDORED from abap2UI5/mcp-server (`lib/viewxml.mjs`, `lib/snapshot.mjs`, `lib/appclient.mjs` as `.js`) at the commit `source.json` records - never edited here; the `.d.ts` beside each copy are this repository's own typings |
| `scripts/vendor-agent.mjs` | Copies those modules and mcp-server's `test/fixtures/agent/*.json` (into `src/test/fixtures/agent/`) at a commit, writes the header and `source.json`, and moves the README's link to mcp-server's `docs/agent-snapshot.md` to that commit; `--check` fails when a copy or that link drifts from the recorded commit |
| `src/traffic.ts` | Formatting for the proxy's traffic log (the "abap2UI5 Traffic" channel and the roundtrip badge) |
| `src/roundtrips.ts` | `vscode`-free: the last 20 roundtrips' request and response bodies (`RoundtripBuffer`, owned by the proxy; a body over 512 KB decoded is not kept and the entry says so; IN MEMORY ONLY, in `#private` fields that neither serialize nor print - never a file, an output channel or the bug report - and emptied when the proxy stops or the system changes), what counts as the model before and after a roundtrip (the previous answer's `MODEL` plus the request's own delta -> this answer's `MODEL`, unknown rather than guessed when the chain is not stored), the changed/added/removed paths (`diffModels`), the event and its arguments out of the abap2UI5 request body, and the replay (`replayRoundtrip`: refused in Restricted Mode and on a production system before anything is asked, a confirmation every time, sent to the proxy's own loopback origin) |
| `src/roundtripview.ts` | "Show Roundtrip" / "Replay Roundtrip": the picker, the virtual documents both sides of the diff editor are served from (a map in memory, emptied with the ring), the modal confirmation |
| `src/adtwrite.ts` | `vscode`-free: Push and Activate's ADT write client over an injected request function (the `SystemRequest` shape of `agentapps.ts`): the class must exist (a 404 is refused before any lock), the CSRF token and the stateful session, the parts compared with the server and only what differs written under `_action=LOCK`, a missing test include created, `corrNr` from the lock answer or asked for (never invented), `_action=UNLOCK` in a `finally` once the lock is held, the activation. Every path, parameter and header is checked against the open-source ADT client abap-adt-api (named per step in the module's header); the fixtures in `src/test/fixtures/adt/` say which of its files each shape follows. Not run against a real system |
| `src/adtmessages.ts` | `vscode`-free: the activation answer (`chkl:messages`/`msg`, `ioc:inactiveObjects`) as `{ part, line, column, severity, text }` - the part from the href's path, the position from its `#start=line,col`, a message without one on line 1 of the main source - and the abapGit file of each part (`.clas.abap`, `.clas.locals_def.abap`, `.clas.locals_imp.abap`, `.clas.testclasses.abap`) |
| `src/pushflow.ts` | `vscode`-free: Push and Activate as ONE flow for the command and the `push_and_activate` tool (`PushFlow` over a `PushFlowHost`): Restricted Mode, the class's files (an agent's call refused while an editor of the class is dirty - the user's are saved), the system (an agent's call: the active one, never a pick; the local backend refused), a production profile on the origin - all before the connection; then the first-push modal (for an agent its yes is the call's confirmation), the T11 question for an agent's later pushes while `agent.confirmActions` is on (Allow / Allow for This Session per system and class / Deny), the conflict check with its diff, the push with the transport request asked of the USER. An agent's questions wait `CONFIRM_TIMEOUT_MS` at most (no answer declines, nothing sent) and agent calls run one at a time; every outcome that reached the system becomes an `ActivationRecord` in the window's `ActivationLog` (memory only, last per system and class) |
| `src/pushactivate.ts` | "Push and Activate" and Ctrl+F3 for a `file:` app class (`activateOrPush`; an `adt:` document keeps `launch.ts`'s delegation): the `PushFlowHost` - files, `ensureSystem` / the active system, certificate trust, logon and proxy (an agent's call through the MCP tools' connect, no certificate question), the modals and the transport input box (closed at an agent's deadline, a late modal answer ignored out loud), the server-vs-local diff, the requests through the proxy's loopback origin; then the outcome: the activation messages in a diagnostic collection of their own (cleared for the class by the next successful activation, an agent's push included), the reload, notifications for the user's own push only. `pushForAgent` and `activationRecords` are what `agentloopview.ts` calls |
| `src/rendergate.ts` | "Install / Update Render Gate": downloads the linter release's checker bundle and Chromium into global storage, verifies it, and resolves the installed CLI (see Toolchain). `tar` is loaded on first use from `dist/rendergate-tar.js`, the bundle `esbuild.js` builds from `src/rendergate-tar.ts` - 86 KB that stays out of the activation bundle |
| `src/report.ts` | `vscode`-free: the shape and the redaction of "Copy Diagnostics for a Bug Report" - the report this extension writes about itself (per open document: scheme, checkability, governing config) |
| `src/diagnosticsreport.ts` | The command's plumbing: collects what `report.ts` formats from the window (extensions, settings, documents, log lines, systems) |
| `src/screenshot.ts` | "Take App Screenshot": finds the render gate's Chromium and renders the proxied URL headless |
| `src/colors.ts` | Colour spans for colour-typed property values (the swatch/picker provider's logic) |
| `src/xmltoabap.ts` | "Convert XML View to Builder Chain": the forgiving XML parser and the handler-to-event wiring in front of the linter's chain writer (`@abap2ui5/linter/chain-write` - never a second layout here, the same way `chainformat.ts` hands on the rule's fixes) |
| `src/convert.ts` | The convert command's plumbing (source pick, result document) |
| `src/wizard.ts` | "New App from Template" (gallery pick, class name input) and "New Project from Template" (class name input, writing app-template's project - the gallery stays with the former, because the template's test include asserts on the template's own starter class) |
| `src/scaffold.ts` | `vscode`-free: every file a new project gets, as data — every file app-template's `template.json` lists (`files.shared` and `files.named`), from the `src/data/app-template.json` snapshot, with the substitutions that description names applied to the file it names them for (the class in the starter files, `AGENTS.md` and `docs/project.md`; the package text; the repository name in `.abapgit.xml` and `package.json`), plus the one file written here, the project's `README.md`. The snapshot is NOT bundled: it is handed in through `setAppTemplate` / `loadAppTemplate` (the suite passes the file, `apptemplate.test.ts` pins the registry) and `templateFiles( )` / `templateSpec( )` throw until it is |
| `src/apptemplatefile.ts` | Where that snapshot comes from at runtime, for both entries: `dist/app-template.json` next to the bundle (copied by `esbuild.js`), read through `workspace.fs` the first time "New Project from Template" or "Add Agent Setup to Workspace" runs - never at activation |
| `src/agentsetup.ts` | `vscode`/`fs`/`path`-free: what "Add Agent Setup to Workspace" writes into an EXISTING project - app-template's `agentSetup` key executed over the snapshot (the agent setup with `AGENTS.md`, `docs/project.md`, the four skills and their references - the app-building guide among them -, the gates, the CI job and the scripts it runs), ported function by function from that repository's `create/agent-setup.mjs` (never overwrite, `package.json`/`.gitignore` only gain entries, the gates pointed at `.abapgit.xml`'s `STARTING_FOLDER`, nothing planned into the source folder), decided as a plan over a `WorkspaceProbe` before anything is written |
| `src/agentsetupview.ts` | The command's plumbing, shared by both entries: the workspace folder, the modal confirmation listing what is written and skipped, a re-plan right before writing (a folder that changed under the dialog is refused), the writes through `workspace.fs`, the "abap2UI5 Agent Setup" output with the next steps |
| `scripts/coverage.mjs` | `npm run test:coverage`: runs the suite with `NODE_V8_COVERAGE` over the build of `node esbuild.js --tests --coverage` and prints a per-module line table for `src/` (into `$GITHUB_STEP_SUMMARY` in CI); the arithmetic - source-map segments, V8 ranges, the table - is `scripts/lib/coverage.mjs`, pinned by `src/test/coverage.test.ts` |
| `scripts/generate-app-template.mjs` | Regenerates `src/data/app-template.json` (the template's `files.shared` and `files.named`, BOM stripped, plus its `template.json`) from abap2UI5/app-template (local checkout or GitHub raw), refusing a template whose shape the scaffold or the extension's texts no longer fit; `--check` fails when it is stale |
| `src/rendergate-tar.ts` | The entry of the `dist/rendergate-tar.js` bundle (`tar` alone - `x`, and the `Parser` it unpacks with, which "Install Report Converter" reads its archives with) `rendergate.ts` loads on first use (`loadTar`, exported for `migratereport.ts`) |
| `src/repolayout.ts` | The sibling-checkout directory names, out of the generated `src/data/repo-dirs.json` snapshot, and the `*_HOME` variable each checkout is handed to mcp-server as (`checkoutHomes`); the directory the stdio server starts in, the first `file:` workspace folder (`serverCwd`) - mcp-server's `validate_view`/`fix_view` read that project's `abap2ui5lint.jsonc` when an agent names no `project_dir` |
| `scripts/generate-repo-dirs.mjs` | Regenerates `src/data/repo-dirs.json` from abap2UI5/mcp-server's `lib/repo-dirs.json` (local checkout or GitHub raw); `--check` fails when it is stale |
| `scripts/generate-settings.mjs` | Regenerates the settings table in `README.md` from `contributes.configuration`; `--check` fails when it is stale (`src/test/settings.test.ts`) |
| `scripts/generate-commands.mjs` | Regenerates the command table in `README.md` from `contributes.commands`, with the keys off `contributes.keybindings`; `--check` fails when it is stale (`src/test/commands.test.ts`). abap2UI5/docs sends the reader here for it — *"the full settings and command tables are in the repository README"* — and before it there was no command table: 43 commands, one of them named in the file |
| `src/propedit.ts` | Property-editor edits: set/add/remove one `a( )` attribute as a span edit - a literal, or an ABAP expression (`setExpressionEdit`: a `_bind( )` / `_event( )` over the literal or expression there, or an appended a-call) and back (`literalForExpressionEdit`) |
| `src/propview.ts` | The "Control Properties" webview view: cursor -> `controlCallAt` -> form (`propform.ts`) -> WorkspaceEdit; the bind / unbind / add-handler / add-child messages go to `propbind.ts` and `propchild.ts`, the event name through an input box; the UI5 floor is handed in by each entry (`optionsFor( ).minUi5` on desktop, `webFloorOf` in the web build) - the floor the view check compares the document against; a message identical to the last one posted is not posted again (`sameMessage` in `propedit.ts`), forgotten when the view is re-resolved or shown again |
| `src/propform.ts` | `vscode`-free: the form's message for the control under the cursor (`controlMessage`) - rows with what each may be bound to, addable members, the control's own events (not the ones every element has), children, and per accept class the attributes to bind; whatever is newer than the UI5 floor is listed with its `@since` and `tooNew`, shown disabled, never left out; `unboundValue` (the metadata default an unbound property goes back to) |
| `src/propbind.ts` | `vscode`-free: "Bind…" and "Add handler…" - the public attributes (`bindableAttributes( )`) with their declared type followed through the class's own `TYPES` (`attributeChoices`, `kindOfType`: boolean/number/text/table/structure, everything else `unknown` and refused, never guessed), what a member accepts (`acceptClassOf`), `client->_bind( x )` written in the class's own client spelling (`_bind_edit( )` is removed since abap2UI5 1.151.0 and never written), switched or unbound; ``client->_event( `NAME` )`` plus the WHEN branch from `handlerstub.ts` (reused, not re-derived) |
| `src/propchild.ts` | `vscode`-free: "Add child…" - the control's aggregations (default first, inherited Control/Element ones left out) with the chain's count in each, the controls of the declared libraries an aggregation's type takes (`assignableTo` in `metadata.ts`, interfaces included; newer than the floor marked), and the edit at the end of that aggregation: before the closing `end( )`, at the statement end (closing deeper open containers first), or turning a `tag( )` leaf into `ele( )` + `end( )`; the lines are the linter's chain writer's, written inside a stand-in of the container. Refuses a chain statement with a comment, a statement whose variable the method goes on using (the browser playground's two rules), a chain not one call per line, a filled single aggregation |
| `src/navmap.ts` | App navigation graph: nav_app_call extraction, column layout, SVG rendering |
| `src/navview.ts` | "Show App Navigation Map": workspace scan + the webview panel around the SVG |
| `src/snapshot.ts` | Loads the bundled UI5 metadata once, for the gate and the language features - the linter's `loadSnapshot` on the desktop, its `snapshotFromJson` over the text the web entry reads (`setSnapshotText`) |
| `src/abapscan.ts` | The ONE ABAP lexer: where the literals, comments and string templates are, and the blanked source every regex-reading feature runs over - plus `lineStartAt`, the line start that is right at offset 0 too (never `lastIndexOf("\n", offset - 1)`, which reads -1 as 0) |
| `src/classindex.ts` | `vscode`-free: the cross-file class index the linter's class-level rules read (superclass chain, `cs_event`, `outsideReads`) - built from the linter's own `classIndexOf`, assembled incrementally per file so a save recomputes one file, pinned to a full build in `classindex.test.ts`; disabled while the pinned linter exports no `classIndexOf`. Holds a file's text (and word set) only when the file reads through a reference (`->`, the one case `readsOf` re-reads it), a content hash (`hashOf`) for every other |
| `src/classindexsync.ts` | `vscode`-free: WHEN that index is read and when the checks hear of it - LAZY (nothing is read until a check first asks; the extension activates on any `*.clas.abap`, and indexing samples-controls' 644 classes costs ~0.7 s of the shared host), no partial index ever handed out (undefined until the first scan is in, then one change notice), saved state only (disk files, plus open documents without one), debounced change notices, everything stopped on dispose - `classindexsync.test.ts` |
| `src/classindexfeed.ts` | The plumbing around `classindexsync.ts` for both entries: the shared ABAP watcher, saves, opened/closed ADT documents, `workspace.fs` |
| `src/abapsources.ts` | "Which ABAP does this window know about?" — the workspace's files PLUS the open documents, so the features that used to glob work when a class comes from ADT rather than from disk. The shared text cache behind it (`sourcecache.ts`): reads twelve at a time (`mapInPool`), entries validated by a `stat` once past the TTL rather than re-read, the whole cache dropped five minutes after the last sweep - the comment block there says why each |
| `src/sourcecache.ts` | `vscode`-free: that cache itself (`SourceTextCache`) over an injected `stat`/`read` - a cold read stats the file in the same step (`Promise.all`), so the stamp is known from the first read on and the first validation past the TTL is a stat and not a second read of every file; the idle eviction, the invalidation guard, the working-set cap - `sourcecache.test.ts` runs both sweeps against a fake file system |
| `src/sharedscan.ts` | `vscode`-free: one scan in flight, joined by every caller that asks for the same thing while it runs and nothing changed since it started - what lets the app index, the class index and the apps tree share the cold scan at activation (`abapsources.ts`) |
| `src/appclasses.ts` | "Is this class an app?" answered across INHERITANCE: indexes the window's classes so `isAppSource` can follow `INHERITING FROM` to a base class that carries `z2ui5_if_app` (issue #81). LAZY - nothing is read until the window shows an ABAP document, a class with a superclass is asked about or the apps tree asks (the extension activates on any XML file); a watcher event re-reads that one file, a burst or a folder change rebuilds whole |
| `src/appindex.ts` | `vscode`-free: the app-class index's bookkeeping - per-document contributions, what a RENAME has to drop (never object identity against a memo), the entries the apps tree shows (`AppClassEntry`), the rebuild in slices of `BUILD_SLICE` with a yield between them that a newer rebuild supersedes (`buildAppIndex`), the chain walk over entries (`isAppEntry`) |
| `src/settings.ts` | `CONFIG_SECTION` — the settings prefix, in one dependency-free module so the web build can read it without pulling in the session |
| `src/linterrelease.ts` | `LINTER_RELEASE` — the linter version and release commit `esbuild.js` stamped (`LINTER_PIN`, `LINTER_COMMIT`), read there and nowhere else (`linterpin.test.ts` pins that) |
| `src/text.ts` | `plural(count, noun)` — the one pluralizer behind every counted string users read (dependency-free) |
| `src/abap.ts`, `src/urls.ts`, `src/metadata.ts` | The `vscode`-free helpers — see below |
| `src/test/` | `node --test` suite over exactly those modules |
| `src/test/apifloor.test.ts` | Every `contributes` key classified with the VS Code release it is stable in: none above `engines.vscode`, and the newest ones behind a named runtime guard (ROADMAP T15) |
| `src/test/desktop/` | The `@vscode/test-electron` smoke test: `suite.ts` runs inside a real VS Code, `runner.mjs` writes the throwaway workspace and launches it |
| `scripts/lib/snapshot.mjs` | The one lifecycle the snapshot generators share: upstream read (local checkout or GitHub raw), shape check, `--check` byte-compare, write |
| `snippets/` | ABAP snippets contributed to the editor |
| `media/` | Icons: `icon.svg` (panel), `icon-light/dark.svg` (preview tab), `icon.png` (gallery) |
| `esbuild.js` | Bundles `src/extension.ts` into `dist/extension.js` (plus `src/rendergate-tar.ts` into `dist/rendergate-tar.js` and `src/agent-client.ts` into `dist/agent-client.js`, both loaded on first use, and `src/localdebug-host.ts` into the ES module `dist/localdebug-host.mjs`, which the local backend's launcher imports when debugging), `src/web/extension.ts` into `dist/web/extension.js`, and `src/test/` into `dist-test/` (with its own `agent-client.js` and `localdebug-host.mjs`); copies the linter's data files and the extension's own two runtime-read snapshots (`app-template.json`, `client-api.json`) next to the bundles |
| `.github/workflows/` | `ci.yml` builds every push and PR, `release.yml` publishes a tagged `.vsix`, `bump-snapshot.yml` is the one implementation the eight weekly `bump-*.yml` callers share |

`dist/`, `dist-test/`, `node_modules/` and `*.vsix` are build output and are
not committed.

**The `vscode`-free boundary is load-bearing.** `abap.ts`, `urls.ts`,
`context.ts` (and the `contextnames.ts`, `contextscan.ts`, `contextchain.ts`,
`contextevents.ts`, `contextxml.ts` it re-exports), `metadata.ts`, `lintconfig.ts`, `snapshot.ts`,
`bindingpaths.ts`, `xmlformat.ts`, `gate.ts`, `template.ts`, `inspect.ts`,
`clientapi.ts`, `chainformat.ts`, `renderloc.ts`, `traffic.ts`, `scaffold.ts`, `childproc.ts`,
`colors.ts`, `xmltoabap.ts`, `propedit.ts`, `propform.ts`, `propbind.ts`, `propchild.ts`, `navmap.ts`, `mcprpc.ts`, `chattools.ts`, `examples.ts`,
`catalogue.ts`, `agentapps.ts` (and the vendored `src/vendor/agent/`),
`abapscan.ts`, `appindex.ts`, `classindex.ts`, `classindexsync.ts`, `sharedscan.ts`, `sourcecache.ts`, `checkschedule.ts`, `settings.ts`, `linterrelease.ts`, `text.ts`,
`configcore.ts` (which stays free of `path` too: it works on the
'/'-separated paths a workspace URI carries in both builds, which node's
`path` on Windows would not keep - the web shim, `scripts/web-shims/path.js`,
is a full POSIX `path` by now), `renamewires.ts`, `extractview.ts`, `annotations.ts`, `openlink.ts`, `browsertools.ts`,
`abbreviation.ts`, `connectcheck.ts`, `certtrust.ts`, `unread.ts`, `frameworkrelease.ts`, `linterdrift.ts`, `handlerstub.ts`, `mockgen.ts`, `agentsetup.ts`,
`unitrunner.ts`, `unitdiscovery.ts`, `unitresults.ts`, `pushflow.ts`, `agentloop.ts`, `localbackend.ts`, `localdebug.ts`, `localdebug-host.ts` (and the vendored `src/vendor/playground/`), `report2cloud.ts`, `report2ui5install.ts`, `report.ts`, `logon.ts`, `browserlogon.ts`, `cdp.ts`, `clientcert.ts`, `oauth.ts`, `oauthflow.ts`, `roundtrips.ts`, `adtwrite.ts`, `adtmessages.ts`, `baselinefile.ts`, `repolayout.ts`, `systemprofile.ts`, `web/linterdata.ts`, `web/startup.ts`,
`proxy.ts` with its parts `proxyadt.ts`, `proxyhtml.ts`, `proxybody.ts` and `proxyheaders.ts`, `authstrategy.ts`, `previewcore.ts`, `activationwatch.ts`, `languagecore.ts`,
`checkcore.ts`, `compat.ts` and `webview.ts` with its parts `webviewshared.ts`, `webviewpreview.ts`,
`webviewpanels.ts` and `webviewwelcome.ts` (HTML strings only — the state they render is
passed in) must not import `vscode`: the test suite bundles them for plain
Node, and an accidental import turns a unit test into a module-not-found
error. Put the interesting logic
there and keep the VS Code modules to plumbing — that is what made the regex
bugs (`INTERFACES:`, a class name inside a comment) testable at all.

**Every shipped piece of ABAP must pass the bundled linter.** The snippets
and the app template are corpus too: `src/test/snippets.test.ts` expands
each snippet, wraps it in a class and runs the linter's ABAP rules (plus the
full gate where a view is built) — zero error/warning findings, enforced by
`npm test`. A snippet that is a whole `*.clas.testclasses.abap` include
(`z2ui5test`, recognised by its `FOR TESTING`) is checked as that file
instead of being wrapped, and its structure is pinned in the same test
because abaplint is not part of the suite. API conventions come from the linter's rules and the
`z2ui5_if_client` abapdoc (the `obsolete` flags in `src/data/client-api.json`
are parsed from it), never from assumption: a method existing with the right
parameters says nothing about whether the ecosystem still wants it called —
that is exactly how an obsolete `_bind_edit` once made it into a snippet.
When the interface changes, regenerate with
`node scripts/generate-client-api.mjs /path/to/abap2UI5` and commit the JSON.

## Build and verify

Run all three before pushing. CI runs the same commands on every push and pull
request, so a failure there means you skipped this:

```bash
npm install
npm run check     # the three below, in order
```

```bash
npm run lint      # tsc --noEmit + eslint (eslint.config.mjs)
npm test          # esbuild -> dist-test, then node --test
npm run vsix      # vsce package - runs vscode:prepublish, i.e. the production build
```

`npm run check` is the ecosystem-wide name for "what CI will say about this
tree" — every repository has one, and it means the same thing in each. Here it
is the three commands above. `npm run vsix` covers `npm run package`: vsce runs
the `vscode:prepublish` script, which *is* the production build, so listing both
built the identical bundles twice — `ci.yml` had already worked that out and
avoided it, and `check` is now aligned with it. The two gates it does not
include are the in-host smoke tests, `npm run test:web` and
`npm run test:desktop`: each needs to download somebody else's VS Code, so
neither can run in a restricted environment. The paragraphs below say why.

The eslint config is tuned to the codebase (empty catch as best-effort
probe, the tests' mid-test `require()`), so a clean tree lints clean -
a finding is a real mistake, not a formatting opinion. There is
deliberately no Prettier: a full pass would reformat nearly every file,
and the gate exists to catch bugs, not to churn the history.

CI installs with `npm ci`, so `package-lock.json` has to stay in sync with
`package.json` — a lockfile left behind fails the build before anything else
runs.

CI additionally runs `npm run test:web`: the web bundle activated in a
headless browser host via `@vscode/test-web` (suite in
`src/web/test/suite.ts`). It needs to download VS Code web and a playwright
chromium, so it may not run in restricted environments — treat it as the CI
gate for "does the web build actually load", not as part of the local loop.

CI also runs `npm run test:desktop`: the desktop bundle activated in a real
VS Code by `@vscode/test-electron` (suite in `src/test/desktop/suite.ts`,
launcher in `src/test/desktop/runner.mjs`). It is the desktop counterpart of
`test:web` and answers what neither `npm test` nor `npm run vsix` can — that
`src/extension.ts` and the `Session` wiring survive a real activation, and that
`dist/properties.json` is found next to the bundle that is actually packaged.
There is no probe API for the last one, so the suite drives the property gate
end to end and insists on a real `unknown-property` diagnostic. It skips itself
(exit 0, with a notice) when there is no display or VS Code cannot be
downloaded; `ABAP2UI5_DESKTOP_TEST_REQUIRED=1`, which CI sets, turns every such
skip into a failure so "it quietly stopped running" cannot become normal.
`npm test` also runs on `windows-latest` in CI: `childproc.ts` exists for
cross-platform shell quoting and process-tree kill, and `checkcore.ts` /
`scaffold.ts` build paths — all of it used to be proven on Ubuntu only.

`npm run test:coverage` is a measurement, not a gate: the same suite with
Node's coverage collection on (`NODE_V8_COVERAGE`, no dependency) and a table
of line coverage per `src/` module, least covered first - CI's `build` job
puts it into the job summary. There is no threshold. It reads the test
build's source maps, and builds with `--coverage`, which only switches
tree-shaking off: a function no test imports is otherwise in no bundle, and
its module would look covered. `npm test` does not take the flag and runs the
modules as shipped. A line counts when the bundler emitted code for it, so
comments and types are not in the denominator - which is why the table is
computed in `scripts/lib/coverage.mjs` rather than by
`--experimental-test-coverage`, whose view through a source map counts them.
`npm run test:coverage -- src/a.ts src/b.ts` also prints the lines of the
named modules that have code and did not run (`uncoveredLines`).
Source maps exist in the test build and the development build only; the
`.vsix` carries none (`**/*.map` in `.vscodeignore`, and the production build
writes none).

## Releasing

The `.vsix` is not committed; users download it from the GitHub release.
Releasing is a tag:

1. Bump `version` in `package.json` and add the matching `CHANGELOG.md` section.
2. Either run the **Release** workflow from the Actions tab (it tags
   `v<version>` itself) or push the tag by hand:
   `git tag v<version> && git push origin v<version>`.

`release.yml` verifies that tag and `package.json` agree, refuses a version
that is already released, builds the `.vsix` and attaches it to the release,
using that version's changelog section as the release notes. **The changelog heading has to be exactly `## <version>`** — the
notes are extracted by matching that line, and a mismatch silently produces an
empty release body (the workflow falls back to a placeholder).

A release runs only from `main` (the manual run) or a `v*` tag: the `build`
job's first step fails on any other ref, before anything is built or tagged.

After the GitHub release, the same `.vsix` is published to the **VS Code
Marketplace** (as `abap2ui5.abap2ui5`) and to **Open VSX**. The `publish` job
runs in the GitHub environment `release` (deployment rule: branch `main` and
tags `v*`), and the two tokens are secrets of that environment, not of the
repository - no other job or workflow can read them. Each publish step
runs only when its token is configured and is skipped
with a notice otherwise: `VSCE_PAT` is an Azure DevOps personal access token
with the "Marketplace → Manage" scope for the `abap2ui5` publisher,
`OVSX_PAT` a token from open-vsx.org for the `abap2ui5` namespace. Do not
rename the `name` or `publisher` fields — together they are the Marketplace
identity (see Conventions).

## Conventions

- **Keep the manifest and the code in sync.** Every command registered with
  `registerCommand` needs a matching entry in `contributes.commands`, and vice
  versa — a mismatch only shows up at runtime, not in `tsc`.
- **Settings live under the `abap2ui5.` prefix** and are read through
  `CONFIG_SECTION`. Command IDs use the same prefix.
- **"An app" includes a class that INHERITS `z2ui5_if_app`.** `isAppClass`
  answers only for the source in front of it; every feature that decides
  whether something is an app — F9, the CodeLens, the apps tree, the
  navigation map — asks `isAppSource` (`appclasses.ts`) instead, which
  follows `INHERITING FROM` through the classes the window can see. A shared
  base class holding the interface is a common house pattern and used to make
  the whole extension go quiet on every app built that way. The lookup is
  synchronous by necessity (a CodeLens provider cannot await a scan), so the
  index is built in the background - lazily, in slices, and the first ask
  starts it; an unknown base class means "not an app", never a guess.
- **Activation stays cheap for a window without ABAP.** `onLanguage:xml`
  activates the whole extension for any XML file, and there is no narrower
  event. So nothing sweeps the workspace at activation: the app-class index
  (`appclasses.ts`), the class index (`classindexsync.ts`), the apps tree
  (built from the former) and the UI5 snapshot (`snapshot.ts`, read at the
  first gate or completion) all wait for the first ABAP document, the first
  check or the first ask. What activation still does: loads the bundle (~1.0
  MB production build at 0.33.0 - the render gate's `tar` and the vendored agent client are bundles of
  their own, loaded on first use), creates the session's channels and status item and the
  (empty) test controller - `testexplorer.ts` searches for test includes only when the Testing
  view asks -, reads the 1.5 KB
  `dist/compat.json`, registers the commands, providers and the four
  FileSystemWatchers (ABAP sources, test includes, lint configs, baselines),
  re-checks the checkable documents already open (the visible ones at once,
  the rest 50 ms apart - `checkschedule.ts`), and probes
  `mcp.reposRoot` with a few `existsSync` when that setting is set. The web
  entry additionally reads its three data files (snapshot, client API, icon
  data) concurrently, because a browser host has no `fs` to read them lazily
  with - after its registrations, not before them (`web/startup.ts`); only
  the checks wait for the reads.
- **The preview reloads on activation, not on save.** A saved ABAP class is
  still inactive on the server, so reloading would show the old version. Keys
  that other ABAP extensions own (F9, Ctrl+F3) are taken over only with a
  fallback: the command delegates to what the key would otherwise do.
- **Do not rename `name` or `publisher` casually.** Together they form the
  extension ID; changing it makes VS Code treat the result as a different
  extension, orphaning the old install and the SecretStorage entries (which are
  scoped per extension ID). Settings are unaffected — they live in
  `settings.json`.
- **Bump `version` and add a `CHANGELOG.md` entry** with every user-visible
  change. The changelog is written for users of the extension, not for
  reviewers of the diff.
- **Webview markup lives in the `src/webview*.ts` files** (`webviewshared.ts`,
  `webviewpreview.ts`, `webviewpanels.ts`, `webviewwelcome.ts`; everything
  else imports it through `src/webview.ts`, which only re-exports), styled only with `--vscode-*`
  theme variables so it works in light, dark and high-contrast themes. Inline
  `<style>`/`<script>` carry the CSP nonce - no `unsafe-inline`, and therefore
  no `style="..."` attributes in the markup either.
- **Never log or persist credentials** anywhere but `context.secrets`. The
  proxy holds them in memory only, inside its `AuthStrategy`
  (`authstrategy.ts`, `#private` fields). They are keyed by origin, one key
  per mechanism (`secretKeysFor` in `logon.ts`: `abap2ui5.user:<origin>` /
  `abap2ui5.pass:<origin>` for basic, `abap2ui5.cert:<origin>` for a client
  certificate's passphrase, `abap2ui5.oauth:<origin>` for OAuth's service
  key (it holds the client secret) and refresh token in one entry,
  `abap2ui5.session:` reserved for the browser logon); "Clear Stored SAP
  Credentials" deletes all of them. OAuth's access token lives in the
  strategy only. A client certificate's FILE PATH is no secret and
  lives in `globalState` per origin (`abap2ui5.clientCertificates`), never
  in a setting a workspace could write; the file is read when the proxy
  starts. Session cookies of a browser logon stay in memory only
  (`browserSessions` in `browserlogon.ts`, per origin, emptied by "Clear
  Stored SAP Credentials"; the browser's throwaway profile, which holds them
  on disk while it runs, is deleted after every logon), and the proxy keeps
  a cookie strategy's cookies and `MYSAPSSO2` out of the answers to the
  preview (`withoutOwnCookies`). A flow without a UI never opens the browser
  (`browserLogonNeeded`). Every new mechanism is one
  more `case` in `strategyFor`, never a call site that builds a strategy
  itself. `report.ts` redacts cookie values, bearer tokens, OAuth secrets
  and passphrases. The unscoped pre-0.14 keys are migrated on first use, so
  do not reuse those names for anything else.
- **Every local listener carries a secret in its path.** Both the auth proxy
  (`proxy.ts`) and the system MCP server (`mcpsystem.ts`) forward or act with
  the system credentials, and a port on 127.0.0.1 is reachable by every
  process on the machine and by any page that resolves a name to loopback.
  So: a `randomBytes(16)` token in the url, everything else answered 404, and
  a `Host` that is not loopback refused outright. `proxy.origin` hands the
  token out as part of the base url — callers swap the system origin for it
  and never see the token, and what the app asks for afterwards is relative
  to it. The one path that cannot inherit a prefix, an absolute bootstrap
  like `/sap/public/...`, is covered by the HttpOnly cookie the first
  authorized answer plants. Do not add a second listener without both.
  The local backend's host (`localbackend-host.mjs`, the "Local
  (transpiled)" system) is a listener the extension STARTS rather than
  owns, and it runs the repository's code: it binds `127.0.0.1` only (never
  `0.0.0.0`), keeps npm-host's loopback `Host`/`Origin` guard, and answers
  404 to every request without the per-start `randomBytes(16)` token in
  `x-abap2ui5-local-token` - a header rather than a path segment because the
  app's frontend computes its URLs from the page, and only the auth proxy
  sends it (`LocalBackendAuth`), so the webview reaches the host through the
  proxy and its token alone. The token goes to the child in its environment
  (argv is visible to every local user) and the launcher removes it from
  there before anything else runs. It is never started in Restricted Mode.
  The OAuth logon's callback listener (`startCallbackListener` in
  `oauthflow.ts`, `auth: "oauth"`) is one more, and keeps both: it lives for one browser
  logon only, binds `127.0.0.1` on a random port, its whole path is a
  `randomBytes(16)` segment (the redirect URI the UAA sends the browser
  back to), every other path is 404, a non-loopback `Host` is refused with
  403, the `state` is checked (and the code is worth nothing without the
  PKCE verifier, which never leaves the process), and it closes after
  the first callback on its path, whatever that said. It never logs the
  request URL, which carries the authorization code.
- **A setting that names a program to start is `"scope": "machine"`.**
  `viewCheck.command`, `mcp.command`, `mcp.reposRoot` and
  `logon.browserExecutable` (the browser a browser logon starts - it then
  holds the session cookies) decide which binary
  the extension spawns; machine scope keeps a cloned repository's
  `.vscode/settings.json` out of that decision. They are listed under
  `capabilities.untrustedWorkspaces.restrictedConfigurations`, together with
  `systems`, `launchUrlTemplate`, `agent.enableAppTools`, `agent.confirmActions`, `agent.enablePush`, `browserTools.confirm`, `report2cloud.path` (the
  abap-cloud-gui checkout whose report2cloud CLI the migrate command runs),
  `viewCheck.render`, `viewCheck.rollingBundle`, `allowUnauthorizedCerts` and
  `logon.browserExecutable` - fourteen settings a cloned repository must not
  be able to set. `agent.enableAppTools` is machine scope
  too, for the same reason in another shape: it lets an agent act on the
  system AS THE USER, so only the user's own settings may turn it on
  (`agentapps.test.ts` pins its scope, default and restriction).
  `agent.confirmActions` is its counterpart - on by default, it puts every
  acting step of that agent to the user first, so only the user's own
  settings may turn it OFF (pinned in the same test). `agent.enablePush`
  is machine scope for the first reason: it lets an agent replace a class's
  source on the system as the user (`push_and_activate`) - its own switch,
  because allowing an agent to operate apps is not allowing it to write
  code (`agentloop.test.ts` pins it).
  `browserTools.confirm` is the same shape: on by default, it asks before a
  class's source goes into the address of a browser tool's public page, so
  only the user's own settings may turn it off.
  `allowUnauthorizedCerts` is machine scope as well - it decides whether the
  proxy that injects the credentials verifies the system's certificate (off
  by default; the per-system answer is a pin, next bullet) - and
  so is `viewCheck.rollingBundle`, which decides which build of the render
  gate "Install Render Gate" downloads and runs. `SETTING_POLICY` in
  `manifest.test.ts` classifies EVERY setting (machine + restricted,
  restricted, or open), so a new one cannot land unclassified. And
  the render gate does not run at all in Restricted Mode (`viewcheck.ts`
  asks `workspace.isTrusted`); its last-resort `npx` fallback is pinned to
  `LINTER_COMMIT` like the bundle download (`checkcore.test.ts` pins both).
- **An unverifiable certificate is trusted per system, never by default.**
  The proxy verifies every https system unless `allowUnauthorizedCerts` is
  explicitly on (the blanket override) or the user pinned that origin's
  certificate: SHA-256 fingerprints in `globalState`, keyed by origin, which
  no workspace can write (`certtrust.ts`, `certprompt.ts`). A pinned origin
  is connected to with verification off, so the comparison is the proxy's
  own and happens on EVERY request before its first byte is written
  (`whenTrusted` in `proxy.ts` holds back `end( )`/`pipe( )` until the
  handshake has produced the peer certificate - the headers carry the
  credentials). Only F9, "Check System Connection" and "Run an App from the
  System" ask (`ensureCertificateTrust`, interactive); the MCP tools get a
  refusal that names the first two. Do not add a path that accepts an
  unverified certificate without a pin, and do not add a workspace-settable
  switch that weakens verification.
- **A system profile field may only tighten.** `abap2ui5.systems` can be set
  by a (trusted) workspace, so nothing in a profile may switch a security
  check off: `role: "production"` refuses things, `minUi5` / `distribution`
  only choose what the view check compares against, `auth` only chooses the
  mechanism (`AUTH_KINDS`; anything else ignored with a log line) - every
  secret, file and endpoint behind it is the user's own, never the
  profile's. Certificate trust is deliberately NOT a profile field. And
  because a workspace's list replaces the user's whole array, `tightenRoles`
  (`systemprofile.ts`) keeps `production` for every system on the origin of
  a production profile in a shadowed scope, and `tightenAuth` keeps a
  non-basic mechanism the same way - a repository cannot turn a certificate
  host back into a password prompt. The precedence of `minUi5` and
  `distribution` is decided in `configcore.ts` and nowhere else: repository
  `abap2ui5lint.jsonc` > active system's profile (`settingsForSystem`) >
  VS Code setting; the web build has no systems and never applies the
  middle step.
- **A file the repository's config names is confined before it is written.**
  The `baseline` of an `abap2ui5lint.jsonc` is replaced with JSON by "Add to
  Baseline" / "Update Baseline"; `baselinefile.ts` refuses every write whose
  target - symbolic links resolved - lies outside the workspace folder holding
  that config (`baselineWriteRefusal`, a required `root` on every writer).
- **The linter owns the rules, this extension owns the presentation.**
  Severity, wording, the `fixes` on a finding, the `rules` block and the
  `abap2ui5lint-disable…` directives all live in `@abap2ui5/linter` and are
  applied through it — never re-derived here. Two copies of that semantics is
  exactly how the editor and CI drifted apart before. **Format Document is the
  same rule, not a sibling of it**: `chainformat.ts` asks the linter for
  `chain-house-layout` (switching the opt-in rule on for that one call) and
  hands its whitespace-only fixes to the editor. It used to derive the layout
  itself, and was measurably stricter — eight of samples-controls' 637 builder
  classes would have been re-indented by the editor although the rule calls
  them correct. The **types** come from
  the linter too: it ships `types.d.ts` and declares it per subpath in its
  `exports` map, so `@abap2ui5/linter/reconstruct` and friends type-check
  straight out of `node_modules`. There used to be a hand-written
  `src/linter.d.ts` here; it was a second description of the same shapes and
  could only ever go stale. Do not reintroduce one — if a shape is missing or
  wrong, fix it in the linter.

## Toolchain & supply chain

Facts an agent cannot see from the code but will trip over:

- **The linter is the npm release `@abap2ui5/linter`, pinned to an EXACT
  version — and its release commit is recorded next to it.** `package.json`
  carries `"@abap2ui5/linter": "0.13.2"` (no caret: the bundle SHIPS this
  release, so what a fresh install resolves must be what the tests ran
  against), `package-lock.json` the registry tarball for `npm ci`, and the
  `linterRelease` block in `package.json` the commit that version was
  published from. That third thing exists for the render gate: the linter
  publishes its checker bundle under immutable per-COMMIT release tags
  (`render-gate-bundle-<sha12>`, its `bundle.yml`), never per version, and
  the npm tarball carries no commit — so without the record a build would
  have nothing to download but the rolling tag. `esbuild.js` stamps the
  version (`LINTER_PIN`) from the lock and the commit (`LINTER_COMMIT`) from
  the record, and only while the record speaks for the version the lock
  installs; `src/test/linterpin.test.ts` fails when the three disagree.
  Consequences: a new linter finding type is **invisible in the editor until
  the pin is bumped** — bump with
  `npm install --save-dev --save-exact @abap2ui5/linter@<version>` and set
  `linterRelease` to that version and
  `npm view @abap2ui5/linter@<version> gitHead`, then commit both files.
  `bump-linter.yml` does exactly that once a week against the latest
  published version (it also checks that the per-commit bundle exists before
  it opens a PR, and stops before the install when the dependency, the lock
  and `linterRelease` already name that release - `npm install` rewrites
  `package.json` in npm's layout, and a formatting-only diff used to open a
  "bump" PR that moved nothing). Until 0.30.2 the dependency was a `github:` spec pinned to
  a commit on the linter's main, the one consumer in the ecosystem that
  followed main; it now takes releases like everyone else, so a rule reaches
  the editor when the linter cuts a version. The sandbox note stays: the tree
  still pulls playwright, now through `@vscode/test-web`, so without the
  playwright CDN use `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci`.
- **`esbuild.js` carries two load-bearing hacks** — do not "clean them up":
  the `import.meta.url` define + `scripts/import-meta-url-shim.mjs` inject
  (ESM linter modules bundled into CJS), and `copySnapshot()`, which copies
  the linter's `data/properties.json` into `dist/` at build time (and
  `copyOwnData()`, which puts the extension's own `src/data/app-template.json`
  and `src/data/client-api.json` there too - and into `dist-test/` - because
  neither is bundled any more: together with `tar`, which has its own
  `dist/rendergate-tar.js`, they were 40% of a 1.1 MB activation bundle that
  every window parsed for two commands and one hover; the vendored agent
  client followed into `dist/agent-client.js`, 50 KB for four tools behind
  a setting that is off by default). If
  `dist/properties.json` is missing, the property gate runs with **no
  metadata and finds nothing**, and completion and hover go quiet with it —
  `snapshot.ts` logs why, which is the only signal you get. The test build
  copies the same file into `dist-test/`, because `snapshot.ts` resolves it
  next to its own bundle.
  `copySnapshot()` also copies the linter's **`data/icons.json` into the
  extension root's `data/`** — not next to the bundle. The icon rules are the
  one place the linter resolves its own data file, from `import.meta.url` +
  `"../data"`, which in this CJS bundle is `dist/../data` (and `dist-test/..`,
  so one copy serves both). Nothing fails when it is absent: `loadIcons`
  treats an unreadable file as an empty registry by design, so `unknown-icon`,
  `icon-too-new` and `icon-removed` simply never fired in the editor while CI
  reported them. `data/` is build output — gitignored, and packaged into the
  `.vsix` because `.vscodeignore` does not exclude it.
  The fourth data file is the linter's **`data/compat.json`** (its `./compat`
  export), copied to `dist/compat.json` (and `dist-test/`) by the same
  `copyCompat()` - `compat.ts` reads it there. A linter release from before
  the record ships none: then nothing is copied, a copy from an earlier build
  is removed, and the extension logs "the bundled linter ships no
  compatibility record" instead of comparing against a stale one. `compat.test.ts` tests
  the verdict over a fixture for that reason, and only checks the real file's
  shape when one is there.
- **`gate.ts` is a second CALLER of the linter's pipeline, never a second
  pipeline.** It exists because the two hosts feed the metadata snapshot in
  differently (desktop reads a file, the browser gets text through
  `workspace.fs`) while `checkAbapSource` only takes a *path*. Everything else
  it must do exactly as `lib/index.mjs` does — and it silently stopped:
  `models`, `jsonPaths`, `fromAbap`, `prep.structure` and `minUi5` had gone
  missing from the copy, each switching off whole rules (`unknown-model`,
  `json-bind-on-scalar-property`, `raw-javascript-to-frontend`, `excess-shut`
  / `duplicate-property` / `attribute-without-element`, and the icon floor)
  with no symptom beyond CI and the editor disagreeing. `gate.parity.test.ts`
  now diffs the two over fixtures and is the reason a sixth missing input
  fails a test instead of going quiet. A seventh, `abap2ui5` (the release
  the app runs on, which `abap2ui5-api-too-new` and `removed-api` judge
  against), was missing as well and slipped past it, because no parity
  fixture sets the release; it is passed on every `checkAbapRules` call now
  (`frameworkrelease.test.ts` pins that it reaches the rule). The XML branch runs `checkIcons`
  through the linter's `./icons` export (there was a time it could not, and
  the same file was judged differently by the editor and by CI).
  The cross-file inputs are plain imports of the pinned release: the
  `classIndex` `checkFiles` builds over a run (`classIndexOf`;
  `classindex.ts` assembles the same index over the workspace), the
  `matchLineEndings` pass `settle` ends with (the `gate.parity.test.ts`
  fixtures run as CRLF too), and `publicReadFromOutside`, which stands the
  two public-attribute rules down for a class another class reads. They
  used to sit behind a lookup of the export by name, for a pin (0.8.5) that
  did not have them yet; "the stand-ins for linter exports: none left" in
  `gate.parity.test.ts` fails if such a lookup comes back.
  The `settle` step is copied WHOLE, not just its calls: `applyDirectives`
  takes `{ rules, file, ran, stoodDown }` - the rules
  block for the directives' own findings (`unused-directive`,
  `unknown-directive-rule`), which rules ran, and which stood down on the
  source. The gate passed none of them for six releases, so a repository
  that switched `unused-directive` off still saw it in the editor. One
  stand-down lives in `checkAbapSource` itself and is exported by no
  function - `unused-namespace-declaration` over a class whose view is only
  partly reconstructed - so `gate.ts` ports it (`standDownUnusedNamespaces`),
  pinned by parity fixtures.
  The paths too, not only the inputs: `checkAbapSource` judges an APP class
  that builds no view (its view comes from another class) by
  `checkSourceRules` plus the `VIEWLESS_APP_RULE` subset of
  `checkAbapRules`, and under the config's `allClasses` any class by
  `checkSourceRules`; `properties: false` skips the property walk (an XML view
  then gets nothing at all). The gate answered "nothing to check" or walked
  anyway - so `isCheckableSource` (`checkcore.ts`) admits what the linter's
  `collectFiles` collects (pinned to it in `checkcore.test.ts`), and
  `CheckOptions` carries `properties` and `allClasses`. The preview and the
  mock generator ask `isViewSource` instead: a viewless app has nothing to
  render. More inputs are passed the same way: the start-path model per
  document (`initModel` / `initModelShape` / `initialFields` off
  `prepareAbap`), `sizeLimitRaised`, `containerPages`
  (`collectContainerPages`) and the opt-in `portable-app` (`./portable`; its
  profile `data/portable-v1.json` is copied like `icons.json` and seeded
  into the web shim). `declaresApp`, `VIEWLESS_APP_RULE`, `sizeLimitRaised`
  and `standDownUnusedNamespaces` come from the linter's `./check`; "the
  stand-ins for linter exports" in `gate.parity.test.ts` pin that the gate
  hands on the originals and that no port comes back. `esbuild.js`'s
  `absentLinterExports` plugin (empty list at the pin) is there for the next
  subpath a release adds: it resolves one the installed release does not
  export to an empty module, so no unresolved `require` is left for node to
  satisfy from some other `node_modules` at runtime.
  One known difference is left on purpose: CI's class index covers the
  files of the RUN (`checkFiles` builds it from what `collectFiles`
  collected), the editor's every class of the workspace - a non-app helper
  class that reads a popup's attributes counts here and not in CI. Measured
  over samples-controls, samples, samples-stack, abap2UI5, sapgui and popups
  it changes no finding anywhere; narrowing the editor would need `paths`,
  `ignore` and `allClasses` per config to be exact, and the linter's "of the
  run" is the half to fix.
  Run `npm test` against a linter checkout before a bump (a copy of this
  tree with `node_modules/@abap2ui5/linter` linked to `git archive` of the
  linter's branch): the parity tests show there what the next release
  changes.
- **The rule reference is coupled by URL, not by import.** Every diagnostic's
  code links to `https://abap2ui5.github.io/linter/#<rule-id>`, which the
  linter's `generate-rules-page` emits one anchor per rule for. The rule ids
  themselves come from the linter's exported `RULES`, so an id that stops
  existing stops being linked rather than producing a dead link — but the page
  URL is hard-coded in `diagnostics.ts` (`RULES_PAGE`) and moves with the linter's Pages
  deployment.
- **The snapshot's shape is a contract now.** `metadata.ts` reads
  `parent` / `members` / `properties` / `aggregations` / `associations` /
  `events` / `__enums` out of it for completion and hover. `metadata.test.ts`
  runs against the *real* bundled snapshot on purpose: a regenerated snapshot
  that renamed a section would pass any mocked test and silently empty the
  completion list.
- **The web bundle is built with node-builtin shims.** `esbuild.js` builds a
  second bundle (`dist/web/extension.js`, platform `browser`) from
  `src/web/extension.ts`; `fs`/`path`/`url` are aliased to
  `scripts/web-shims/*` because the linter computes a default snapshot path
  with them at import time. Nothing in the web graph may actually CALL `fs` —
  the snapshot arrives via `vscode.workspace.fs` and `setSnapshotText( )`.
  The one read that cannot be routed around is the linter's own: its icon
  rules load `data/icons.json` with `fs.readFileSync` (`checkAbapRules` takes
  no `iconData`), and a failed read is an empty registry by design - so on
  vscode.dev `unknown-icon`, `icon-too-new` and `icon-removed` were silently
  off. The web entry therefore reads the packaged `data/icons.json` through
  `workspace.fs` and seeds the `fs` shim with it (`src/web/linterdata.ts`,
  `seedFile` in `scripts/web-shims/fs.js`) before the first check, under the
  path the linter computes over the shims; `webshim.test.ts` pins that path
  to the linter's formula and runs the icon rule through a bundle built with
  `webConfig( )` itself (which `esbuild.js` exports for that). A new data
  file the linter reads itself belongs in `LINTER_DATA_FILES`.
  A module that newly pulls `child_process`/`os`/`crypto` into the web graph
  breaks the web build, which is why the desktop-only plumbing stays behind
  `extension.ts` and the shared pieces live in `gate.ts`/`diagnostics.ts`/
  `selector.ts`. `webview.ts` and its `webview*.ts` parts are web-safe in fact, not merely `vscode`-free:
  the nonce (`webviewshared.ts`) comes from Web Crypto (`globalThis.crypto.getRandomValues`), not
  node's `crypto` module - that one import used to be what kept every webview
  out of the web host. Desktop-only commands are hidden from the web palette
  with `"when": "!isWeb"` entries under `menus.commandPalette`.
- **The render gate is downloaded at runtime**, not bundled, and from the
  bundle of the linter release this build ships: `src/rendergate.ts` fetches
  `view-check-bundle.tgz` from the linter's immutable per-commit prerelease
  tag `render-gate-bundle-<sha12>`, where the SHA is `LINTER_COMMIT` — the
  release commit `linterRelease` records (previous bullet). The linter's
  `bundle.yml` publishes every bundle twice, under that per-commit tag and
  under the rolling tag `render-gate-bundle`, which follows its main. The
  rolling tag is **not** a fallback: a missing per-commit bundle is an error
  that names the release and says to update the extension, because
  "unavailable" and "a different build" are not the same answer. Only
  `abap2ui5.viewCheck.rollingBundle` (off by default) switches to the rolling
  tag, for somebody deliberately testing an unreleased linter, and a dev
  build with nothing stamped uses it too. `verifyBundle` treats the two
  apart: a per-commit URL whose bytes change is refused, the rolling one is
  allowed to move. So what an installed extension executes for the render
  gate changes only with a release of this extension — when debugging a
  render-gate report, "Update Render Gate" logs the release, the commit and
  the bundle URL in effect.
- **The editor/CI divergence is closed, keep it closed.** `src/lintconfig.ts`
  discovers the workspace's `abap2ui5lint.jsonc` through the linter's own
  `findConfigFrom`/`loadConfig` and lets it win over the VS Code settings, and
  `viewcheck.ts` applies the linter's `applyRules` and `applyDirectives`. Any
  new knob the linter's config grows belongs in that merge — and never as a
  second implementation of the JSONC parsing or the directive syntax here.
- **"New Project from Template" hands out abap2UI5/app-template's own files,
  from a snapshot - all of them, and nothing composed.**
  `src/data/app-template.json` (shipped as `dist/app-template.json`, read on
  first use - `src/apptemplatefile.ts`) carries every file that repository's
  `template.json` lists under `files.shared` (the configs, `package.json` and
  its lockfile, `check.yml`, `scripts/*.mjs` with `addons.json`, `AGENTS.md`,
  `docs/project.md`, `.claude/` with the four skills and their `references/`)
  and under `files.named` (the starter class, its sidecar, its test include,
  `.abapgit.xml`, `package.devc.xml`), each as the template has it,
  placeholder class and all. `scaffold.ts` writes every one of them and
  applies the substitutions `template.json` names (next bullet); the one file
  it writes itself is `README.md`, which the template lists under
  `templateOwn` ("a project writes its own"). The result is byte for byte the
  project `npm create abap2ui5-app` and the template's `scripts/rename.mjs`
  produce, plus that README. A snapshot rather
  than a clone because `abap2ui5.newProject` is registered in the WEB entry
  too and vscode.dev has neither git nor a child process — and because the
  content is then data the test suite can run through the bundled linter.
  The cost is drift, which is why there are two halves and only one of them
  runs in CI: `src/test/scaffold.test.ts` holds the scaffold to the snapshot
  (`npm test`), and `npm run app-template:check` holds the snapshot to
  app-template's main. That second half deliberately does **not** run in CI —
  this repository's build must not go red when somebody merges a pull request
  in another one — so `bump-app-template.yml` regenerates weekly instead and
  opens a pull request when the template moved. The cost of that choice is a
  window: between an upstream merge and the Monday bump the snapshot is stale,
  and only `npm run app-template:check` locally says so. **Do not re-type any of those files here, and do not compose one.** Re-typing is
  how the scaffold came to emit `@abap2ui5/linter@^0.1.1` against an ecosystem
  on 0.2.1, with no framework pin at all. Composing is how it nearly lost the
  app-building guide: the scaffold used to write its own `package.json`
  (the template's minus the scripts that ran files under `scripts/`), its own
  `check.yml` and its own `AGENTS.md` (a head written here above the
  framework guide, cut out of the template's `AGENTS.md` at a
  `> **Provenance:**` marker). The template then made its scripts shared
  files, moved the guide into ONE file -
  `.claude/skills/build-an-app/references/building-apps.md` - and left
  `AGENTS.md` with the project's own part plus a GENERATED block of the
  guide's essentials between two marker lines (`<!-- guide-essentials:begin
  ... -->` / `<!-- guide-essentials:end -->`); the marker the cut relied on
  was gone, and the composed files named commands (`npm run doctor`,
  `npm run add-addon`) the composed manifest did not have.
- **Which files those are, and what changes in them, is app-template's answer
  too.** That repository describes itself in `template.json` — `files.shared`
  (what a project takes), `files.named` (what carries a name in its path),
  what stays with the template and why, and the substitutions. The snapshot
  carries that spec alongside the files (`appTemplate.template`), the
  generator takes its file list from it, and `scaffoldFiles( )` executes it:
  `projectFilePaths( )` is `files.shared` plus `files.named`, and
  `substituteText` / `substitutePath` apply the spec's `substitutions` block
  literally to whichever file it names - the placeholder class in the listed
  files and paths in the listed cases (the ABAP, the sidecar, the test
  include, **and** `AGENTS.md` and `docs/project.md`, which name the starter
  class), one XML element for the package text, one element or JSON key for
  the repository name (`package.json`'s `name` is that JSON key - the rest of
  the manifest is the template's bytes, which is why its lockfile still fits
  and a new project starts with `npm ci`). The functions mirror app-template's
  `scripts/lib/substitute.mjs`, escaping included. `verbatimFilePaths( )` is
  what no substitution names. The scaffold
  used to write the starter class, sidecar and descriptors itself, and the day
  the template grew a `.clas.testclasses.abap` and `WITH_UNIT_TESTS` in the
  sidecar, a project from the IDE had neither. So a file or a substitution
  added to app-template reaches a new project here without an edit.
  mcp-server's `scaffold_app` executes the same description; the executors
  differ, the description does not. What the extension's own texts say about
  the layout - where the essentials are, where the whole guide is
  (`ESSENTIALS_BEGIN`, `ESSENTIALS_END`, `GUIDE_FILE` in `scaffold.ts`,
  mirrored in the generator) - is checked when the snapshot is generated: the
  generator refuses an `AGENTS.md` without exactly one essentials block that
  names the guide file, a `files.shared` without that file, a `package.json`
  script or `check.yml` step that runs something a project does not get, and
  a substitution that finds no text.
- **"Add Agent Setup to Workspace" executes the same snapshot's
  `agentSetup` key.** app-template's `template.json` says which of its
  shared files an EXISTING project takes (`agentSetup.files`), which two are
  merged rather than copied (`merge`: `package.json` as json, `.gitignore` as
  lines), and which text names the source folder (`sourceFolder`). Its
  create package runs it as `npm create abap2ui5-app@latest -- --agent-setup`;
  `src/agentsetup.ts` is a port of that package's `create/agent-setup.mjs`,
  one function per function, over a `WorkspaceProbe` instead of `fs` so the
  web entry registers the command too. Keep it a port: a rule changed
  upstream (a new merge kind, a new warning) is changed here the same way,
  and `src/test/agentsetup.test.ts` runs the planner against the REAL
  snapshot so a regenerated `agentSetup` it cannot execute fails `npm test`
  (the generator refuses one whose files are not all in `files.shared`, whose
  merge kind is unknown or whose source-folder edit finds no text). The two
  deliberate differences: nothing is planned into the project's source
  folder, and the pin warning reads `abaplint.jsonc`'s `"branch"` from the
  text instead of importing the project's `scripts/check-pin.mjs` - an
  extension must not execute a workspace's code, and the web host could not.
- **The sibling-checkout naming is mcp-server's, snapshotted here.** The MCP
  registration (`src/mcp.ts`), the view checker (`src/viewcheck.ts`) and the
  example catalogues (`src/exampleview.ts`) all probe a repos root by
  directory name — `linter` plus the **pre-rename aliases** `abap2UI5-linter`
  and `ai-view-check`, `samples-controls` plus `abap2UI5-api` and
  `ai-demokit`, and so on. That history belongs to `abap2UI5/mcp-server`, which is
  the component that RESOLVES the root; it owns it as data in
  `lib/repo-dirs.json`. `src/repolayout.ts` exports the lists out of
  `src/data/repo-dirs.json`, a generated snapshot of that file — same shape as
  app-template and the client API: `scripts/generate-repo-dirs.mjs`,
  `npm run repo-dirs:check` locally and a weekly regeneration through
  `bump-repo-dirs.yml`, and
  `src/test/repolayout.test.ts` holding the module to the snapshot in
  `npm test`. `cloudGui` (the abap-cloud-gui checkout report2cloud runs
  from) is an OPTIONAL key of the generator: taken when mcp-server's main
  carries it, absent until then, and `CLOUD_GUI_DIRS` reads an absent key as
  an empty list - so the repos-root rung of the migrate command's resolution
  switches on with the bump that brings the key in. Do not regenerate from a
  mcp-server branch to get it earlier: the next weekly bump against main
  would drop it again. **Add a directory name in mcp-server and regenerate here** — never
  by editing `repolayout.ts`. This used to be two hand-written lists with no
  gate between them, which is a rename that half-lands.
- **The local backend's debugger is the browser playground's, vendored at
  a COMMIT.** The playground debugs transpiled ABAP by writing statement
  hooks into the transpiler's output (the transpiler has no option for
  them) and running a runtime half those hooks call - its
  `docs/design/debugger.md`. The extension runs the same transpiler's output
  in the local backend, so it takes those two modules
  (`scripts/vendor-playground.mjs` -> `src/vendor/playground/`) instead of a
  second instrumentation; `src/test/playgroundvendor.test.ts` fails on a
  hand edit, `npm run playground-vendor:check -- <checkout>` on drift. Fix
  the debugger in the playground and re-vendor. The commit moves through
  `bump-playground.yml` (weekly, through `bump-snapshot.yml`, the shape of
  `bump-agent.yml`) or a hand re-vendor; a changed worker transport upstream
  makes the script refuse (a red regenerate step, no PR) - adapt
  `NODE_TRANSPORT` in the script to the new lines. What is the extension's own
  is the glue the playground does not need (source maps from disk, which
  modules are the workspace's, the loader hook, the stdin/stdout transport,
  the DAP) - `localdebug-host.ts` and `localdebug.ts`. The debugger never
  gets a listener of its own: commands go to the launcher's stdin, events
  come back on its stdout. Only the workspace's own classes are
  instrumented; it exists for the local profile only, never for a system.
- **The agent app tools run mcp-server's own code, vendored at a COMMIT.**
  `app_list`/`app_start`/`app_describe`/`app_act` exist in mcp-server against
  its transpiled backend; the snapshot they answer with ("agent snapshot v1",
  mcp-server's `docs/agent-snapshot.md`) is a contract three implementations
  share. So the snapshot builder, its parsers and the protocol client with
  its validation are mcp-server's `lib/snapshot.mjs`, `lib/viewxml.mjs` and
  `lib/appclient.mjs`, copied by `scripts/vendor-agent.mjs` into
  `src/vendor/agent/` - as `.js` (a `.mjs` import from this CommonJS
  TypeScript package is refused, TS1479), the sibling imports rewritten to
  match, a header naming repository, path and commit, and `source.json`
  recording the commit and every file's sha256. Unlike the `src/data/`
  snapshots this follows a recorded commit, not a branch: it is code, and a
  new version has to pass this repository's tests first. The commit moves
  only through `bump-agent.yml` (weekly, through `bump-snapshot.yml`: a
  re-vendor from mcp-server's main when one of the vendored files changed
  there, the full gate, a PR) or a hand re-vendor - a pin nobody moved
  refused abap2UI5 1.151.0's wire protocol 3 while main stayed green, which
  is why the workflow exists. A red gate means the new copy does not
  fit as it is: the run opens a DRAFT PR naming the failed commands (see
  the weekly bump workflows below) - re-vendor by hand on a branch of your
  own and update the `.d.ts`, the tests or `agentapps.ts` with it. The
  script also moves the README's link to mcp-server's
  `docs/agent-snapshot.md` to the vendored commit, and
  `agentvendor.test.ts` fails when that link names another commit. Two gates: `src/test/agentvendor.test.ts` (in `npm test`, offline)
  fails on a hand edit of a copy and replays mcp-server's recorded sessions
  through the vendored client; `npm run agent-vendor:check -- <checkout>`
  fails when the copies differ from the recorded commit. **Fix the snapshot
  in mcp-server and re-vendor** (`npm run agent-vendor -- <checkout> --ref
  <commit>`), never in the copy - and update the hand-written `.d.ts` beside
  it when an export changes shape. The copies are bundled apart from the
  extension (`src/agent-client.ts` -> `dist/agent-client.js`) and loaded by
  `agentapps.ts` on the first app_* call; the web build, which has no
  system MCP server, never pulls them in. What is the extension's own lives in
  `src/agentapps.ts`: the transport through the auth proxy and the system
  rules around the client. Every local-backend assumption of the client is
  an OPTION of mcp-server's `createAppClient` (its `docs/agent-snapshot.md`,
  "Embedding the client"), and the extension sets them instead of wrapping
  the client: `transport` (`createSystemTransport` - one roundtrip through
  the proxy, the CSRF resend inside it, `sap-contextid` keyed by the
  request's `draftId`), `location` (`systemLocation` - the start's
  ORIGIN/PATHNAME/SEARCH are the system's launch URL; the proxy url with its
  token must never reach the backend, which stores them), no `generation`
  (drafts live on the system, so no restart detection) and `backendHint`
  (`SYSTEM_HINT`, the connection check instead of mcp-server's `backend`
  tool). No `baseUrl`, no request rewriting, no message patching - a new
  local-backend assumption upstream belongs behind a new option there, not
  behind a wrapper here.
- **The local backend drives mcp-server's internals, pinned EXACTLY.**
  mcp-server 1.0.0 has no `serve` entry point (docs/systemless-preview.md,
  section 5), so `src/localbackend-host.mjs` imports `buildNpm`, `startHost`,
  `collectObjects` and `writeObjects` by path. The version it drives is
  `localBackend.mcpServer` in `package.json` - no range: `npx -p` installs
  exactly that into npm's npx cache, and the launcher takes the package off
  the `node_modules/.bin` npx puts on PATH only at that version. A checkout
  under `mcp.reposRoot` is used as it is, like the unit runner's.
  `bump-local-backend.yml` moves the pin weekly through `bump-snapshot.yml`;
  its regenerate step also fills the npx cache, so the gate's `npm test`
  runs the opt-in real test in `localbackend.test.ts` (app-template's
  starter class transpiled, started and sent an event through `SapProxy`)
  instead of skipping it. That test also runs locally whenever the npx
  cache holds the pinned version or `ABAP2UI5_LOCAL_BACKEND_MCP` names a
  checkout (it needs the network and git; `ABAP2UI5_LOCAL_BACKEND_WORKSPACE`
  keeps the runtime install between runs). When mcp-server ships a `serve`
  bin, switch to it and drop the deep imports.
- **The report converter is installed from a PINNED COMMIT, never a branch.**
  abap-cloud-gui publishes report2UI5 neither on npm nor as a release
  bundle, so "Install Report Converter" downloads codeload's tarball of one
  commit (`https://codeload.github.com/abap2UI5-addons/abap-cloud-gui/tar.gz/<sha>`)
  and the npm closure of `@abaplint/core` as that commit's package-lock.json
  resolves it. `src/data/report2ui5.json` records the commit, the CLI's
  files with the size and SHA-256 of each one's unpacked content, and each
  package's url and `integrity`; package.json's `report2ui5Release` repeats
  the commit as the
  record of which artefact a release installs (`report2ui5.test.ts` holds
  the two together and runs the install's shape check over the snapshot).
  `scripts/generate-report2ui5.mjs` writes both (in `package.json` the
  record alone: the text around it stays as it was written, and a record
  that already names the commit leaves the file untouched - a whole-file
  reprint used to turn a hand-formatted line into a "bump" PR),
  `npm run report2ui5:check` compares them with main (network), `bump-report2ui5.yml` moves the pin
  weekly through a PR - the converter a user runs changes only with a
  release of this extension. The generator needs `npm ci` (it reads the
  archive with `tar` and the import graph with esbuild, executing nothing of
  it) and so does that bump's regenerate step. Do NOT pin the tarball's
  own bytes: GitHub does not promise byte-stable compression of its
  archives, so a recorded archive checksum can stop matching codeload at
  any time and every install would refuse. What is pinned is the CONTENT -
  which is also why the snapshot can be generated offline from
  `git archive --format=tar.gz <commit>` of a checkout (`--tarball`). The
  install verifies each package before it reads it and each pinned file
  before anything is written, unpacks only the pinned files, refuses links and traversal, and renames a complete staging
  directory into `<globalStorage>/report2ui5/<commit>/`; it is the LAST rung
  of the migrate command's resolution (setting > `ABAP_CLOUD_GUI_HOME` >
  repos root > installed) and is neither downloaded nor run in Restricted
  Mode. `tar` is not bundled twice: the install reads through the `Parser`
  of `dist/rendergate-tar.js`.
- **The weekly bump workflows share one implementation.**
  `.github/workflows/bump-snapshot.yml` holds the shape (regenerate → diff →
  gate → open a pull request) and is called through `workflow_call`; the
  `bump-*.yml` callers are thin, carrying only the schedule, what to regenerate
  and what to say in the PR. They open their pull requests with
  `BUMP_PR_TOKEN` when that repository secret is configured, and with the
  default `GITHUB_TOKEN` otherwise — GitHub does not fire `pull_request`
  workflows for a PR opened with the default token, so **without the secret
  `ci.yml` never runs on a bump PR**, and the generated PR body says so
  outright instead of claiming a check that did not happen. Because of that the
  workflow itself runs the same four commands `ci.yml` runs (`lint`, `test`,
  `vsix`, `test:web`) before opening the PR. Each caller passes the secret
  by name (`secrets: BUMP_PR_TOKEN: ${{ secrets.BUMP_PR_TOKEN }}`), declared
  under `workflow_call.secrets` in `bump-snapshot.yml` — load-bearing: without
  it the secret is invisible in the called workflow and every bump silently
  falls back to the default token. Never `secrets: inherit`: that hands a job
  which runs a caller's regenerate script and an npm install every secret of
  the repository, `VSCE_PAT` and `OVSX_PAT` included. The regenerate script,
  npm and the gate run in the `bump` job with `contents: read` and no
  secret; the change goes as a patch artifact to the `pr` job, the only one
  with write permissions and `BUMP_PR_TOKEN`, which applies it and opens
  the pull request - and runs no npm. **A red gate opens a DRAFT pull
  request**: the four commands run to the end (`continue-on-error`), the
  patch is handed over anyway, `pr` runs on `!cancelled()` and opens the
  PR as a draft whose body names the commands that failed, and the run
  still ends red. A red gate used to be a red run in the Actions tab and
  nothing else - the agent client stayed behind mcp-server's main that
  way after a red Monday run nobody saw. Never merge such a draft as it is and never push onto
  its branch (the next run rewrites it): adapt on a branch of your own.
- **The `.vsix` size is a gate, not just a number.** `ci.yml` prints the
  package size and its file list and fails above `MAX_VSIX_MB`. 0.33.0 packages
  to ~1.1 MB, so the 5 MB limit is several times the package as headroom for
  the linter's `properties.json` drifting with the weekly pin — it exists to catch
  an accident (a test bundle, a downloaded VS Code, a `node_modules` tree),
  which is exactly how `dist/web/test.js` used to end up in locally built
  packages before `.vscodeignore` excluded it.

## Related repositories

| Repository | Purpose |
| --- | --- |
| [abap2UI5](https://github.com/abap2UI5/abap2UI5) | Core framework |
| [samples](https://github.com/abap2UI5/samples) | Sample applications |
| [samples-controls](https://github.com/abap2UI5/samples-controls) | Ported demo-kit samples (formerly `abap2UI5-api`, before that `ai-demokit` — where this extension used to live, until 0.6.0) |
| [abap2UI5-linter](https://github.com/abap2UI5/linter) | The view checker behind `src/viewcheck.ts` (the npm release, pinned exactly) and `src/rendergate.ts` (runtime download of that release's bundle) |
| [mcp-server](https://github.com/abap2UI5/mcp-server) | The MCP server `src/mcp.ts` registers for MCP clients in the window; its npm backend is what the "Local (transpiled)" system builds and serves with (`src/localbackend-host.mjs`, pinned exactly) |
