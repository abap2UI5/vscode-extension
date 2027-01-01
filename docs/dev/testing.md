# Build and verify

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
It starts five hosts: the plain one, and one per way a sleeping extension
wakes up (`src/activate.ts`; a command, a tree view, a webview view, a view
opened later) in a workspace that holds a `pom.xml` and nothing of abap2UI5's.
There is no probe API for the last one, so the suite drives the property gate
end to end and insists on a real `unknown-property` diagnostic. It skips itself
(exit 0, with a notice) when there is no display or VS Code cannot be
downloaded; `ABAP2UI5_DESKTOP_TEST_REQUIRED=1`, which CI sets, turns every such
skip into a failure so "it quietly stopped running" cannot become normal.
`npm test` also runs on `windows-latest` in CI: `childproc.ts` exists for
cross-platform shell quoting and process-tree kill, and `checkcore.ts` /
`scaffold.ts` build paths — all of it used to be proven on Ubuntu only.

CI runs those five hosts twice: on stable, and on the oldest VS Code
`engines.vscode` allows (`ABAP2UI5_VSCODE_VERSION=minimum`; any version
number works there too, and `ABAP2UI5_DESKTOP_SCENARIOS=sleep-tree,plain`
picks hosts). The second run exists because of a defect only the old end
had: before 1.110 a host disposes a tree provider asynchronously and then
forgets whatever is registered under its id, so a main bundle that created
its tree views in the tick the stand-ins were disposed in lost all of them
(`NoTreeViewError`, empty views until a reload). The `sleep-tree` host asks
whether the real Development tree is shown after the wake.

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
