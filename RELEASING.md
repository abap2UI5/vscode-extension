# Releasing

One tag produces one GitHub release with the `.vsix` attached, and — once the
tokens are configured — the same `.vsix` on the **VS Code Marketplace** and on
**Open VSX** (VSCodium, Theia, SAP Business Application Studio).

Everything mechanical lives in `.github/workflows/release.yml`; its header
comment is the reference. This file is the human checklist.

## How reversible is it?

A published version cannot be replaced, and deleting a single version is not
something either marketplace offers. What *is* possible is removing the
extension as a whole — `vsce unpublish abap2ui5.abap2ui5`, or the *Remove*
action on the Marketplace manage page — which takes every version with it and
is meant as an emergency exit, not as a correction.

The everyday correction is a new version: releasing `0.22.1` makes `0.22.0`
irrelevant, because everyone is updated automatically. What genuinely cannot
be taken back is the *publisher ID* — `abap2ui5` in `package.json` — so that
is the one thing worth getting right the first time.

The realistic failure mode is not "broken forever", it is "a bad version is
out for a few minutes". The fix is always the same: bump the patch version and
release again.

## One-time setup

**VS Code Marketplace**

1. Create the publisher `abap2ui5` on
   [marketplace.visualstudio.com/manage](https://marketplace.visualstudio.com/manage) —
   it must match `publisher` in `package.json` exactly, and cannot be renamed.
2. In Azure DevOps → *User settings* → *Personal Access Tokens*, create a token
   with **All accessible organizations** and the scope **Marketplace → Manage**.
3. Store it as the secret `VSCE_PAT` of the GitHub environment `release`
   (*Settings* → *Environments*), not as a repository secret: only the publish
   job can read it there.

**Open VSX**

1. Sign in on [open-vsx.org](https://open-vsx.org) with GitHub, create an
   access token.
2. Claim the namespace once — publishing into a namespace that does not exist
   fails:
   ```sh
   npx ovsx create-namespace abap2ui5 -p <token>
   ```
3. Store the token as the secret `OVSX_PAT` of the environment `release`.

Each publish step is skipped while its secret is unset, so a release works
before either account exists — it just stops at the GitHub release.

## Every release

1. Bump `version` in `package.json`.
2. Add the matching `## X.Y.Z` section to `CHANGELOG.md` — it becomes the
   release notes verbatim.
3. Either *Actions → Release → Run workflow* (the manifest decides the tag), or
   `git tag vX.Y.Z && git push origin vX.Y.Z`.

The workflow refuses to release when the tag and `package.json` disagree, so a
release is always reproducible from its tag.

Before step 3, on the commit to be released:

```sh
npm ci
npm run check                  # lint, unit tests, the .vsix and its size gate
xvfb-run -a npm run test:desktop   # a real VS Code; plain `npm run test:desktop` with a display
npm run test:web
```

### On a real system

The tests above never talk to SAP. Before a release that changed the proxy,
a logon, the launch, the activation watch or the push, install the `.vsix`
from `npm run vsix` in a clean window and walk through the part that changed.
Each line is one observation; note the system's release next to it.
[docs/verification.md](docs/verification.md) lists what has never been
observed - a line from there that works is worth an edit to that page.

Every release:

- [ ] F9 on an app class: the app appears beside the source, the cursor stays.
- [ ] Ctrl+F3 in a class opened through ADT: the preview reloads after the
      activation.
- [ ] Activate the class in another tool: the preview reloads by itself.
- [ ] **Check System Connection** passes, and the status bar shows the UI5
      and abap2UI5 release.
- [ ] A view with an unknown property shows the finding; the quick fix
      applies.
- [ ] A window with only a `pom.xml` open: the *abap2UI5* output channel does
      not exist until a command of the extension is run, and the command
      works.

When the push changed (`pushflow.ts`, `adtwrite.ts`, `pushactivate.ts`):

- [ ] **Compare Class with Server** on a class on disk lists every part.
- [ ] **Push and Activate** on a changed class: the first-push question, then
      the class is active on the system with the new source.
- [ ] Change the class on the system, push again: the conflict question,
      *Show Differences* shows the server's change.
- [ ] A class with a syntax error: the activation message sits on its line in
      the right file, and the system holds the inactive version.
- [ ] A system that asks for a transport request: the prompt, and the object
      on that request afterwards.
- [ ] A system with `"role": "production"`: refused.

When a logon changed (`auth*.ts`, `oauth*.ts`, `browserlogon*.ts`, `proxy.ts`):

- [ ] `basic`: asked once, F9 works after a restart without asking.
- [ ] `certificate`: the file is asked for once; a wrong passphrase is refused
      before anything is sent.
- [ ] `oauth`: **Load Service Key**, F9 opens the browser, the preview loads
      after the logon; again after the access token's lifetime.
- [ ] `browser`: the window opens, closes after the logon, the preview loads;
      **Log On Again** after the session ran out.
- [ ] A self-signed system: refused with the trust prompt, works after
      *Trust This Certificate*.

When the agent tools changed (`agent*.ts`, `mcpsystem.ts`):

- [ ] An MCP client lists the *abap2UI5 System* tools; `run_app_on_system`
      returns a picture.
- [ ] With `abap2ui5.agent.enableAppTools` on: `app_start` asks, then
      answers; with `abap2ui5.agent.confirmActions` on, `app_act` asks too.

Useful properties when something goes wrong:

- **Re-runs are safe.** An existing release gets its `.vsix` replaced rather
  than failing the run, and a tag already pointing at the same commit is
  treated as a retry — so a run that died on an expired token can simply be
  re-run once the secret is fixed.
- **Half-published releases can be finished.** The two marketplaces have
  separate credentials and fail independently. Neither lets a version be
  replaced, so a re-run meets `already exists` from whichever one succeeded;
  that message counts as done, and only the missing half is published. Both
  are attempted before the job gives up, so one broken token never hides the
  state of the other.
- **A wrong tag is not a release.** Before the publish steps run,
  `git push --delete origin vX.Y.Z` undoes it completely.

## Before the first release

Build the package locally and look at what is in it:

```sh
npm ci
npm run lint
npm run vsix          # writes abap2ui5-X.Y.Z.vsix and prints the file list
code --install-extension abap2ui5-X.Y.Z.vsix
```

Installing that `.vsix` is exactly what a Marketplace user gets, so trying it
once in a clean window is the cheapest possible dress rehearsal.
