# Roadmap

What is open. Short on purpose: the task list that built most of the
extension is finished and archived in
[docs/dev/roadmap-2026.md](docs/dev/roadmap-2026.md) - the `T01` to `T19` a
source comment names are there.

Read [AGENTS.md](AGENTS.md) before working on any of this. One item per pull
request; a user-visible change gets a `CHANGELOG.md` entry.

## Verification on real systems

The largest open item is not code. The features listed in
[docs/verification.md](docs/verification.md) work against stand-ins written
from documentation; none of those rows has been closed by an observation on
a system yet.

- [ ] Walk through *On a real system* in [RELEASING.md](RELEASING.md) on an
      on-premise system and on an ABAP Environment, and record the result per
      row in `docs/verification.md`.
- [ ] Record ADT answers for Push and Activate from real systems (lock,
      write, unlock, activation with and without messages, the transport
      prompt), scrub them, and replay them in `src/test/adtwrite.test.ts` in
      place of the hand-written fixtures. Needs a recorder: the traffic log
      keeps no bodies, by design.
- [ ] The F9 picture for the README: the app beside its source. It needs a
      running preview; an attempt to capture the local example in a headless
      VS Code got the editor and the preview frame, but not the app in it.

## Blocked on another repository

- [ ] **T03 (b)**: namespaced classes in *Migrate Classic Report* -
      report2UI5 does not write `#ns#` file names yet.
- [ ] The local backend drives mcp-server's internals at an exact pin until
      mcp-server ships a `serve` bin; switch when it does
      (`localBackend.mcpServer` in `package.json`).
- [ ] `<class>.mock.json` is not applied by the local backend: there is no
      seam for it in the runtime yet.

## Security hardening

- [ ] **Pin the render gate bundle by digest.** *Install Render Gate*
      downloads a bundle and runs code out of it. For the per-commit URL the
      only check on a first install is the `.sha256` beside the bundle - the
      same release, so whoever can replace the one can replace the other
      (`bundleTrust` in `src/checkcore.ts` says so, and a test pins it as the
      policy's limit). Record the bundle's SHA-256 next to `commit` in
      `linterRelease` (written by `bump-linter.yml`, reviewed in its pull
      request, stamped by `esbuild.js` like `LINTER_COMMIT`) and have
      `bundleTrust` refuse a pinned-URL bundle with another digest. The
      rolling URL stays trust on first use. `report2ui5install.ts` already
      works this way (a pinned commit plus a digest per file).

## Smaller

- [ ] A fixed redirect port for `auth: "oauth"`, if a UAA turns out to
      refuse a random one (see `docs/verification.md`).
- [ ] The web entry has no cheap-activation stage (`src/activate.ts` is
      desktop only): a web extension is one bundle. Measure whether
      `onLanguage:xml` costs enough in vscode.dev to be worth narrowing.
