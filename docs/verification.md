# Verified, and not yet verified

What the extension's tests prove, and what only a real SAP system can. This
page is the honest list of the second kind, so that a user of one of these
features knows to look twice - and so that a maintainer with a system at hand
knows what to try. The release checklist in
[RELEASING.md](../RELEASING.md#on-a-real-system) is the same list as steps.

## What is proven, and how

| Layer | Proven by |
| --- | --- |
| Every `vscode`-free module (the gates, the parsers, the proxy, the logon flows, the push protocol) | `npm test`: unit tests in plain Node, against local TLS servers, a fake UAA, a fake identity provider and ADT answers written from the protocol's description |
| Activation, the registrations, the property gate finding its snapshot, a sleeping window waking up | `npm run test:desktop`: a real VS Code, five hosts - on the current release and on the oldest one `engines.vscode` allows |
| The web entry | `npm run test:web`: a real browser host |
| What *Install Render Gate* runs | the bundle is held to a SHA-256 recorded in the build (`linterRelease.bundleSha256`); the recorded value is the one a download of the release asset hashed to |
| The local backend | one real roundtrip of the starter app, and a breakpoint stopping it (`localbackend.test.ts`, opt-in) |
| F9, reload on activation, the preview and its tools against SAP systems | daily use; not recorded in this repository |

## Preview features: built from the protocol, not yet confirmed on a system

These work against the stand-ins the tests use. The stand-ins were written
from documentation and from other clients' behaviour, **not recorded from a
system**, so each of these can still meet an answer it does not expect. Every
one fails closed - a push that cannot confirm a step stops and says which
parts were written.

| Feature | What is open |
| --- | --- |
| **Push and Activate** (Ctrl+F3 on a class on disk), **Compare Class with Server** | The ADT requests follow `abap-adt-api`; the fixtures are written from it. Open: lock, write, unlock and activation against each release line (7.5x, S/4HANA, ABAP Environment), the transport prompt, a class with all four includes, and activation messages landing on the right line of the right file. |
| **`auth: "oauth"`** (service key of an SAP BTP ABAP Environment) | Whether the UAA accepts a redirect to `http://127.0.0.1` on a random port; whether the host serving abap2UI5 accepts the bearer token directly; the logon from a Remote window. |
| **`auth: "browser"`** (SAML, Kerberos, a certificate from the OS store) | The session cookie names of real identity providers beyond `MYSAPSSO2` / `SAP_SESSIONID_*`; SPNEGO; how an expired session looks on each. |
| **`auth: "certificate"`** | Proven end to end against a local TLS server; a system's certificate-to-user mapping (CERTRULE) has not been in the loop. |
| **The trust prompt for a self-signed system** (`abap2ui5.allowUnauthorizedCerts` is off by default) | The prompt and a real self-signed system. |
| **Agent app tools and the agent back channel** (`abap2ui5.agent.enableAppTools`, `abap2ui5.agent.enablePush`) | The confirmation dialogs were never shown in a real session with an agent; a dialog that times out stays open and ignores a late answer - by design, but unobserved. |
| **Replay** in the roundtrip history | Whether a real backend accepts a replayed draft id with its stored session headers. |
| **The Testing view** for unit tests without a system | The runner reports no line, so a failure sits on the test method's declaration; the view itself was not looked at. |
| **Install Report Converter** | Installs report2UI5 from a pinned commit, each file checked by SHA-256; the download itself and a conversion afterwards were not run in the environment this was built in. |
| **Debug App (No System)** | A breakpoint stopped a real roundtrip through the adapter's logic; the VS Code UI around it (gutter, Variables view, F5) was not driven. |
| **The chat tools** (`abap2ui5.chatTools`) | Whether every host honours the `when` clause of a tool entry. |
| **SAP Business Application Studio** | Its Code-OSS version could not be confirmed from a primary source; check *Help > About* in a dev space against `engines.vscode`. |

## Why there are no recorded fixtures

The robust fix is a set of answers recorded from real systems, replayed in
`npm test`. Recording them needs a system per release line and a user with
ADT authorization, and the recordings must be scrubbed of host names, users
and transport numbers before they are committed. The extension has no
recorder for this: its traffic log keeps method, path, status, size and
duration, deliberately not the bodies. Until recordings exist, the rows above
stay open.

## Reporting

A short [report](https://github.com/abap2UI5/vscode-extension/issues/new?template=system-report.yml) naming
the feature, the system's release and what happened - "worked" included -
closes a row. **abap2UI5: Copy Diagnostics for a Bug Report** collects the
versions and settings, with host names and credentials already removed.
