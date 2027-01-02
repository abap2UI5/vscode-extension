_This project is open source and developed alongside other projects or during free time. Contributions are greatly appreciated!_

Check out the contribution guidelines [here.](https://abap2ui5.github.io/docs/resources/contribution.html)

## Before opening a pull request

```bash
npm ci                 # PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 in a sandbox
npm run check          # lint, test, vsix - what CI will say about this tree
```

`npm run check` is `npm run lint` (tsc --noEmit && eslint .), `npm test` (the
vscode-free cores, driven headless) and `npm run vsix` (what the marketplace
would get - vsce runs the production build itself, so there is no separate
`npm run package` step).

Everything the user sees inside VS Code is in English, including command
titles and setting descriptions. [AGENTS.md](AGENTS.md) is the full contract:
the module map, what may import `vscode` and what may not, and the snapshots
(the linter pin, and `app-template.json`, `client-api.json`, `repo-dirs.json`
and `report2ui5.json` in `src/data/`) that must be regenerated rather than
edited - and the vendored code, which must be re-vendored rather than edited:
the agent client from mcp-server in `src/vendor/agent/` (`npm run
agent-vendor`) and the local debugger from the browser playground in
`src/vendor/playground/` (`npm run playground-vendor`). A new setting or
command also needs `npm run settings` / `npm run commands`, which regenerate
the tables in `docs/`.

## Development

```bash
npm install
npm run compile      # builds dist/ with esbuild
```

Open this repository in VS Code and press **F5** → a second VS Code window
(Extension Development Host) starts with the extension loaded.

Handy while developing: `npm run watch` rebuilds on every change,
`npm run lint` runs `tsc --noEmit` plus eslint, and `npm test` runs the unit
suite with `node --test` — several hundred tests over every `vscode`-free
module (bundled with the same esbuild config the extension ships with), plus
the cross-checks: the manifest against the registered commands, the property
gate against the linter's own pipeline, the snippets and templates through the
bundled linter. The in-host smoke tests (`npm run test:web`,
`npm run test:desktop`) each download a VS Code build and run in CI.

The agent app tools' snapshot code is
[mcp-server](https://github.com/abap2UI5/mcp-server)'s, vendored at a
recorded commit: `npm run agent-vendor -- /path/to/mcp-server [--ref <commit>]`
copies it into `src/vendor/agent/` (and the recorded sessions its tests replay
into `src/test/fixtures/agent/`), and `npm run agent-vendor:check -- /path/to/mcp-server`
fails when the copies drift from that commit. `npm test` fails on a hand edit
of a copy.

`npm run benchmark` measures outline parsing, control matching and model
comparison for 100, 1,000 and 3,000 elements. The desktop suite accepts
`ABAP2UI5_VSCODE_PATH` for an installed VS Code executable and
`ABAP2UI5_TEST_RENDER_CLI` for a local linter CLI with its render runtime to
exercise the sample app and clickable preview in an isolated profile.

## Packaging as a `.vsix`

```bash
npm install
npm run vsix
```

The result is a file such as `abap2ui5-<version>.vsix`.

> `vsce` is included as a devDependency, so `npm run vsix` uses the local
> version. Alternatively install it globally: `npm install -g @vscode/vsce`.

Every push and pull request builds the same `.vsix` in CI and attaches it to
the run as an artifact — handy for trying out a branch without building it
locally.

## Releasing

[RELEASING.md](RELEASING.md) is the checklist: the version, the changelog
section, the checks on a real system, and the **Release** workflow that tags,
builds and publishes.
