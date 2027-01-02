# Security policy

## Reporting a vulnerability

Please use the GitHub Security Advisory
["Report a Vulnerability"](https://github.com/abap2UI5/vscode-extension/security/advisories/new)
tab. Do not open a public issue for a security report.

Expect an acknowledgement within a few days. This project is developed
alongside other work, so a fix is agreed rather than promised by a date — the
advisory is where that conversation happens.

## Supported versions

Only the **latest version published to the Marketplace** is supported. A fix
ships as the next release rather than as a patch to an older line.

## What this extension is, from a security point of view

This is the one part of the ecosystem that holds credentials and talks to a
real system, so it is worth being precise about what it does with both:

- **Credentials live in VS Code's `SecretStorage`**, which is protected by the
  operating system's keychain — not in `settings.json`, not in the workspace,
  and not in any file this extension writes. That holds for the user and
  password, the passphrase of a client certificate, and the service key and
  refresh token of an OAuth logon (`src/logon.ts`). Of a client certificate
  only the file path is kept, in VS Code's machine-local state. The access
  token and the session cookies of a browser logon stay in memory; that
  logon's browser runs with a temporary profile, which is deleted afterwards.
  The command *"abap2UI5: Clear Stored SAP Credentials"* removes all of them.
- **Every local listener is on loopback only, behind a random secret.**
  `src/proxy.ts` binds `127.0.0.1` on an ephemeral port
  (`listen(0, "127.0.0.1")`), so it is not reachable from another machine on
  the network, and it answers only requests with a loopback `Host` that carry a
  per-start random path segment (or the HttpOnly cookie an authorized answer
  sets). The same holds for the extension's own MCP
  server (`src/mcpsystem.ts`) and the callback of an OAuth logon
  (`src/oauthflow.ts`); the local backend expects its secret in a header.
- **An https system is verified.** A certificate that cannot be verified is
  shown to you with its fingerprint; if you trust it, exactly that certificate
  is accepted for that system. Only `abap2ui5.allowUnauthorizedCerts` (off by
  default, user settings only) switches verification off.
- **The proxy logs on to the system you configured** - with the user and
  password, client certificate, OAuth token or session cookies its `auth`
  field names ([docs/systems.md](docs/systems.md)) - and rewrites
  `Origin` and `Referer` on the forwarded request so that origin-validating
  CSRF checks on the SAP side see the SAP host rather than the loopback one.
  That rewrite is what makes the preview work; it is also the part of this
  extension a report is most likely to be about, and such a report is very
  welcome.
- **It has no npm `dependencies`.** Nothing is installed alongside it, so the
  supply chain is the VSIX and the toolchain that built it. What the VSIX
  carries beyond the extension's own code is bundled in at build time from
  `devDependencies`: the linter, into the extension bundle; `tar`, the
  render-gate installer's archive library, into its own file next to it. The
  agent client vendored from abap2UI5/mcp-server (`src/vendor/agent/`) is
  bundled into its own file the same way, and so is the local backend's
  debugger, vendored from abap2UI5/browser-playground
  (`src/vendor/playground/`). Those three are loaded the first time they are
  needed, not on activation (`esbuild.js`).
- **The linter it bundles reads source; it never executes it.** The property
  gate parses ABAP and XML statically. The render gate, which does load a view
  in a browser, is the exception, and it is downloaded by this extension at
  runtime: *"Install Render Gate"* / *"Update Render Gate"* (`src/rendergate.ts`)
  fetch the linter's checker bundle from its immutable per-commit GitHub
  release tag `render-gate-bundle-<sha12>` — the release commit of exactly the
  linter version this build bundles — hold it to the SHA-256 this build
  records for it (`linterRelease.bundleSha256`, written with the linter bump
  and reviewed in its pull request, so a replaced release asset is refused
  on a first install too), unpack it into the
  extension's global storage and run it locally with a Chromium that
  playwright downloads. Only `abap2ui5.viewCheck.rollingBundle` (off by
  default) switches to the rolling tag that follows the linter's main. That
  download-and-execute path is the second part of this extension a report is
  likely to be about, and such reports are in scope here.
- **Three more things are downloaded and run, each only when its feature is
  used.** *"Install Report Converter"* fetches report2UI5 from a pinned commit,
  each file checked against a recorded SHA-256 and each npm package against
  its lockfile integrity. The local backend, the debugger and the unit tests
  run `@abap2ui5/mcp-server` through `npx` - the local backend at an exact
  version - which fetches the abap2UI5 framework and transpiles and runs the
  workspace's ABAP; none of that happens in Restricted Mode. And an MCP client
  that starts the **abap2UI5** server runs the latest `@abap2ui5/mcp-server`
  through `npx`, unless `abap2ui5.mcp.command` or `abap2ui5.mcp.reposRoot`
  names another one.
- **An AI agent acts on a system only after you allow it.** Operating an app
  (`abap2ui5.agent.enableAppTools`) and pushing code
  (`abap2ui5.agent.enablePush`) are off by default, can be switched on in the
  user settings only, ask you before each step (unless you turn
  `abap2ui5.agent.confirmActions` off), and are refused on a system marked
  as production ([docs/agents.md](docs/agents.md)). Without them an agent can
  search class names and start an app for a screenshot.

## Out of scope

- What the linter *reports* about your ABAP or your views — that is the
  product, not a vulnerability, and rule questions belong in
  [abap2UI5/linter](https://github.com/abap2UI5/linter/issues).
- The security of the SAP system you point the extension at. Whether an ICF
  node should be reachable, and with which authorisations, is a decision on
  that system.
