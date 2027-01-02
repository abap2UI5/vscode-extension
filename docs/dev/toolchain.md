# Toolchain and supply chain

Facts a contributor - human or agent - cannot see from the code but will trip
over. [AGENTS.md](../../AGENTS.md) lists them by headline; this page is the
full text, with the incident behind each rule. Read the entry before touching
what it is about.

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
  published version (it also downloads the per-commit bundle before it
  opens a PR and records its SHA-256 as `linterRelease.bundleSha256`, and
  stops before the install when the dependency, the lock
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
  apart: the per-commit bundle is held to the digest the build records
  (`linterRelease.bundleSha256`, stamped as `LINTER_BUNDLE_SHA256`) - the
  release is not immutable on GitHub's side, and until 0.34.0 a first
  install trusted whatever the asset held that day; the rolling one is
  allowed to move and stays trust on first use. So what an installed extension executes for the render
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
  in another one — so `bump-data.yml` regenerates weekly instead and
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
  `bump-data.yml`, and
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
  script also moves docs/agents.md's link to mcp-server's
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
  and what to say in the PR. The three data snapshots (`client-api.json`,
  `app-template.json`, `repo-dirs.json`) share ONE caller, `bump-data.yml`,
  and so one pull request a week: they are generated files with the same
  review (read the diff, merge), and three pull requests for them were three
  times the noise. Vendored CODE stays one caller each - a red gate there is
  about one upstream. A generator's read retries a transient answer
  (`fetchRetrying` in `scripts/lib/snapshot.mjs`: 408, 429, 5xx, a thrown
  fetch - three tries), and a run that still dies before the gate opens an
  ISSUE titled "Weekly bump failed before it could open a pull request:
  <label>" (the `report` job), which the next green run closes. Before that
  a single 503 from raw.githubusercontent.com ended a Monday run red and
  unseen, and the snapshot stayed behind for weeks. They open their pull requests with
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

