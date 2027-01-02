# Systems and logon

## Adding a system

A system is a name and a **launch URL**: the address that starts an abap2UI5
app in the browser, with `{class}` where the class name goes.

```
https://host:44300/sap/bc/z2ui5?app_start={class}&sap-client=100
```

- *Connect SAP System* in the abap2UI5 activity bar (the command *Set Launch
  URL*) asks for it. One system needs no more than that.
- *Select System* > *Add a system...* adds another one and switches between
  them. They are kept in `abap2ui5.systems`, where each entry can also say
  how to log on, which UI5 version the system runs and that it is a
  production system ([all fields](settings.md#abap2ui5systems)).
- *Check System Connection* walks the route F9 takes - URL, host,
  certificate, logon, ICF path, page - and names the step that fails and its
  fix. Run it when the preview stays white.

## How the extension logs on

F9 loads the app through a local auth proxy that logs on to the system for
the preview, so the inspector, the live model, the traffic log, screenshots
and the system MCP tools all work. Each entry of `abap2ui5.systems` names how
that proxy logs on, in its `auth` field:

| `auth` | How | What is stored |
| --- | --- | --- |
| `"basic"` (default) | user and password, asked for once per host | both in the VS Code SecretStorage |
| `"certificate"` | an X.509 client certificate the system maps to your user - a `.pfx`/`.p12` file, or a PEM certificate and its key | the file PATH in VS Code's machine-local state, the passphrase in the SecretStorage; the file is read each time the proxy starts |
| `"oauth"` | OAuth 2.0 with the service key of an SAP BTP ABAP Environment instance: you log on in your default browser | the whole service key (it holds the client secret) and the refresh token in the SecretStorage; the access token in memory only |
| `"browser"` | you log on in a browser window the extension opens - whatever the system asks for (SAML 2.0 single sign-on, Kerberos, a certificate from the OS store, the logon form) | nothing: the system's session cookies (`MYSAPSSO2`, `SAP_SESSIONID_*`) are kept in memory for this VS Code window only |

```json
"abap2ui5.systems": [
  { "name": "DEV", "url": "https://dev:44300/sap/bc/z2ui5?app_start={class}&sap-client=100", "auth": "certificate" }
]
```

For a `"certificate"` system, F9 asks for the file the first time (or run
**abap2UI5: Choose Client Certificate**); a certificate that has expired, or
whose passphrase does not open it, is refused before anything is sent, and
one that expires within 14 days is warned about. A certificate kept in the
Windows certificate store or on a smart card with a non-exportable key cannot
be used this way. A self-signed server certificate is trusted per system as
before (*Trust This Certificate*), and both work together. A mechanism other
than basic that your user settings name for a host stays in effect when a
workspace lists the same host without it. **Clear Stored SAP Credentials**
forgets passwords, passphrases, certificate choices and service keys alike.

For an `"oauth"` system, run **abap2UI5: Load Service Key** and pick the
instance's service key (the JSON file from the BTP cockpit or `cf
service-key`; it needs `url` and a `uaa` block with `url`, `clientid` and
`clientsecret`, and both URLs must be https). A key issued for another host
than the system's launch URL is asked about before it is used. F9 then opens
your browser at the instance's UAA; after you log on there, the browser is
sent back to a one-time listener on `127.0.0.1` (a random port and a random
path, checked with `state` and PKCE), and the extension keeps the refresh
token. The access token is renewed before it runs out, silently; when the UAA
refuses the renewal, the preview says the logon has expired and **Log On
Again** opens the browser once more. The MCP tools and the agent app tools
never open a browser: they work while a refresh token is valid, and are
refused with a sentence naming F9 otherwise.

Not yet verified against a real ABAP Environment: whether its UAA accepts a
redirect to `http://127.0.0.1` on a random port (no setting fixes the port
yet - if your instance needs a fixed redirect URI, please open an issue),
whether the host that serves the abap2UI5 HTTP service accepts the bearer
token directly, and the logon from a Remote window (the callback goes through
VS Code's port forwarding).

For a `"browser"` system, F9 opens a browser window on the system's
abap2UI5 service the first time in a window (or run **abap2UI5: Log On in
Browser**). Log on there; once the system serves its page and has issued the
session cookie, the window closes and the app loads in the preview. The
browser is the Chromium **abap2UI5: Install Render Gate** downloads, or your
own Chrome or Edge named in `abap2ui5.logon.browserExecutable` (user
settings only). It runs with a fresh profile that is deleted afterwards and
is driven over a pipe, without a network port. Only `MYSAPSSO2` and
`SAP_SESSIONID_*` of the system's host are kept - the identity provider's
cookies stay in the deleted profile - and the proxy keeps both out of the
preview's own cookies. When the session runs out (the system redirects to
its identity provider, sends its logon form or answers 401) the preview says
so and offers **Log On Again**. The logon waits five minutes; closing the
window cancels it. The agent tools never open a browser: without a logon
they ask you to press F9 first. Desktop only; on a remote host without a
display the window cannot be shown.

**Check System Connection** reports a missing or refused client certificate
as its own step, an expired browser logon as one, and for a system that
answers without offering basic auth it names the `auth` field.

After a launch and after a passed connection check, the extension also reads
which abap2UI5 release the system runs - the `version` constant of
`z2ui5_if_app`, over ADT - in the background, and shows it next to the UI5
version in the status bar. The view check then judges the release-gated rules
(`abap2ui5-api-too-new`, `removed-api`) against it, unless the repository's
`abap2ui5lint.jsonc` sets `abap2ui5`: the config wins, as in CI. The last
value read is kept per system, so a check never waits for the network; a user
without ADT authorization simply keeps the old behaviour (the rules stay
silent).
