# abap2UI5 for VS Code

Develop [abap2UI5](https://github.com/abap2UI5/abap2UI5) apps in VS Code:
**F9** runs the app next to its source, it reloads when you activate the
class, and the whole [abap2UI5 linter](https://github.com/abap2UI5/linter)
runs while you type - a broken view is a squiggle, not a blank screen.

Works with any system running abap2UI5, on-premise or cloud - and without
one: the bundled example runs on your machine.

![A builder chain in the editor: the unknown property maxLenght on an Input is underlined in red, an obsolete _bind_edit( ) call in yellow, and the Quick Fix menu lists the fix for the obsolete binder next to the suppress and turn-off entries for both rules](media/readme/view-check-quick-fix.png)

## Install

Search for *abap2UI5* in the Extensions panel, or:

```bash
code --install-extension abap2ui5.abap2ui5
```

Also on [Open VSX](https://open-vsx.org/extension/abap2ui5/abap2ui5)
(VSCodium, Theia, SAP Business Application Studio); every
[release](https://github.com/abap2UI5/vscode-extension/releases/latest)
carries the `.vsix` for an installation without Marketplace access.

Needs VS Code 1.101 or later. `*.abap` files are recognised without anything else installed. For syntax
colors, add an ABAP language extension such as
[ABAP](https://marketplace.visualstudio.com/items?itemName=larshp.vscode-abap).

## First steps

1. Open the **abap2UI5** icon in the activity bar.
2. **Try a Local Example** opens a starter app and runs it on your machine -
   no SAP system needed (the first run needs Node, npm, Git and network
   access).
3. For a system: **Connect SAP System** asks once for the launch URL, with
   `{class}` as the placeholder. Then press **F9** in any app class.

   ```
   https://host:44300/sap/bc/z2ui5?app_start={class}&sap-client=100
   ```

   If the preview stays white, **Check System Connection** names the step
   that fails and what fixes it. Single sign-on, a client certificate or a
   BTP service key: see [Systems and logon](docs/systems.md).

## What you get

- **Run**: F9 shows the app beside the source; **Ctrl+F3** activates and
  reloads. In an app class on disk (an abapGit checkout), Ctrl+F3 pushes the
  class to the system over ADT and activates it there; in a class opened
  from the system it activates through the *ABAP remote filesystem*
  extension.
- **A preview that is a tool**: device widths, themes, a click-the-control
  inspector, the live model, a roundtrip history with replay, screenshots.
- **View checks while you type**: unknown properties, controls newer than
  your UI5 release, obsolete API - with quick fixes and waivers CI honours.

  ![The Control Properties view beside a builder chain: with the cursor on the StepInput tag( ) call, the view lists the control's value, min, max and width attributes for editing and offers a field to add another property](media/readme/control-properties.png)
- **The UI5 API at hand**: completion and hover for every control, your
  model's binding paths, a control explorer, and a *Control Properties* view
  that edits the control under the cursor.
- **Without a system**: *Live Preview* renders the view while you type,
  *Local (transpiled)* runs and debugs the app, *Run Unit Tests* runs its
  ABAP Unit tests.

  ![Preview View (No System) beside the class source: the same view rendered by the render gate at 390x844 and at 1280x900, with the SAP Horizon theme and a model derived from the class](media/readme/preview-device-matrix.png)
- **Navigate and refactor**: the view tree in the Outline, Go to Definition
  from an event to its `WHEN`, rename and Find All References across the
  literals an app is wired with, Extract to View Method, XML view to
  builder chain.
- **Start and migrate**: app and project templates, snippets (type
  `z2ui5`), examples for the control under the cursor, and a converter from a
  classic report to an abap-cloud-gui class.
- **For AI agents**: the abap2UI5 MCP server for every MCP client in the
  window, chat tools, and - once you allow it - tools that operate an app on
  your system.
- **In the browser**: vscode.dev, github.dev and browser-based SAP Business
  Application Studio get the language half.

## Documentation

The manual, with every feature explained:
**[abap2UI5 for VS Code](https://abap2ui5.github.io/docs/advanced/vscode.html)**.

Reference, in this repository:

| | |
| --- | --- |
| [Features](docs/features.md) | the long version of the list above |
| [Systems and logon](docs/systems.md) | basic, client certificate, OAuth, browser single sign-on |
| [Running without a system](docs/running-without-a-system.md) | the local backend and its debugger |
| [AI agents](docs/agents.md) | the MCP servers, the app tools, what an agent is asked before |
| [Migrating a classic report](docs/migrating-a-report.md) | report2UI5 from the editor |
| [Commands](docs/commands.md) | every command with its key |
| [Settings](docs/settings.md) | every setting, and the ones worth a longer text |
| [Changelog](CHANGELOG.md) | what changed in which release |

## Verified and not yet verified

The extension is tested without an SAP system: unit tests over every module,
and smoke tests inside a real VS Code. What has **not** been confirmed on a
real system yet is listed in
[docs/verification.md](docs/verification.md) - above all the write path
(*Push and Activate*) and the logons beyond user and password. If you use
one of them, a short [report](https://github.com/abap2UI5/vscode-extension/issues/new?template=system-report.yml)
of what worked helps more than anything else.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). The project is English-only: code,
comments, commit messages, documentation and every string in the extension.

## License

MIT - see [LICENSE](LICENSE).
