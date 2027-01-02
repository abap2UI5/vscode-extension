import * as vscode from "vscode";

/*
 * The desktop smoke test, run INSIDE a real VS Code extension host by
 * `@vscode/test-electron` (`npm run test:desktop`).
 *
 * The web bundle has had `src/web/test/suite.ts` for a while, and it earned
 * its place immediately: it caught a view check that threw a `TypeError` on
 * every document while every registration assertion stayed green. The desktop
 * side had no equivalent, and it is the larger half - `src/extension.ts`, the
 * `Session` wiring, and `dist/properties.json` being resolved next to the
 * bundle that is actually packaged. `npm test` bundles the `vscode`-free
 * modules for plain Node and cannot activate any of it.
 *
 * So this asserts the three things only a real host can answer:
 *
 *   1. `dist/extension.js` loads and `activate( )` returns without throwing -
 *      a module that newly drags in something the host does not provide, or a
 *      constructor that throws during the wiring, fails here.
 *   2. The desktop-only commands are registered. These are exactly the ones
 *      the web suite CANNOT check, because the web entry deliberately does not
 *      register them.
 *   3. The metadata snapshot was found next to the bundle. There is no probe
 *      API to ask - `activate( )` returns void - so this drives the property
 *      gate end to end and insists on a real diagnostic. A missing
 *      `dist/properties.json` makes the gate run against nothing and find
 *      nothing, silently; that is the exact failure `snapshot.ts` logs about
 *      and nothing else notices. `unknown-property` can only be produced by a
 *      snapshot that loaded, parsed and reached the rules.
 *
 * Deliberately NOT asserted: anything needing a real SAP system, and the
 * render gate (it downloads a Chromium bundle at runtime; `viewCheck.render`
 * is false by default and the workspace this runs in pins it off).
 */

/** Commands the DESKTOP activation must register. Chosen to be the ones the
 *  web entry does not have, so this is not a second copy of the web suite:
 *  F9 and the system plumbing, the workspace-wide check, and the screenshot
 *  command - all of them behind `src/extension.ts` and its `Session`. */
const EXPECTED_COMMANDS = [
  "abap2ui5.run",
  "abap2ui5.activate",
  "abap2ui5.selectSystem",
  "abap2ui5.checkConnection",
  "abap2ui5.checkWorkspace",
  "abap2ui5.screenshot",
  "abap2ui5.showTraffic",
  "abap2ui5.runUnitTests",
  "abap2ui5.tryExample",
  "abap2ui5.inspectRoundtrip",
  "abap2ui5.controlExplorer",
  "abap2ui5.livePreview",
  "abap2ui5.compareServer",
  "abap2ui5.editMock",
  "abap2ui5.toggleFavorite",
  "abap2ui5.showModel",
  // Shared with the web host, but the desktop registration is a different
  // code path and has broken on its own before.
  "abap2ui5.checkViews",
  "abap2ui5.newApp",
];

async function waitFor<T>(
  what: string,
  probe: () => T | undefined,
  timeoutMs = 30000
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await new Promise((done) => setTimeout(done, 100));
  }
}

function codesOf(diagnostics: readonly vscode.Diagnostic[]): string[] {
  return diagnostics.map((d) =>
    typeof d.code === "object" && d.code !== null
      ? String((d.code as { value: string | number }).value)
      : String(d.code)
  );
}

/** What `activate.ts` exports: whether the main bundle is loaded, and why. */
interface Entry {
  readonly awake: boolean;
  readonly reason: string;
  readonly handedOver: readonly string[];
  readonly developmentVisible: boolean;
}

/**
 * A window that only activated because a plain XML file was opened: the
 * entry must sleep (no main bundle), still answer for everything the manifest
 * contributes, and load the main bundle the moment one of those is used -
 * with the main bundle working afterwards as if it had been there all along.
 *
 * One host per way of waking, because a window cannot go back to sleep.
 * The workspace the runner writes for these holds a `pom.xml` and nothing of
 * abap2UI5's.
 */
async function sleepScenario(
  extension: vscode.Extension<Entry>,
  scenario: string
): Promise<void> {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    throw new Error("the desktop host opened no workspace folder");
  }
  const pom = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(folder.uri, "pom.xml"));
  await vscode.window.showTextDocument(pom);
  if (pom.languageId !== "xml") {
    throw new Error(`pom.xml is ${pom.languageId} in this host, not xml - the scenario proves nothing`);
  }
  const entry = await extension.activate();
  if (entry.awake) {
    throw new Error(`the extension loaded its main bundle for a pom.xml: ${entry.reason}`);
  }
  // ...and stays asleep once the workspace search has answered
  await new Promise((done) => setTimeout(done, 3000));
  if (entry.awake) {
    throw new Error(`the extension woke up with nothing of abap2UI5's in the window: ${entry.reason}`);
  }

  // asleep, every contributed command still exists
  const asleep = await vscode.commands.getCommands(true);
  const absent = EXPECTED_COMMANDS.filter((id) => !asleep.includes(id));
  if (absent.length) {
    throw new Error(`the sleeping extension has no stand-in for: ${absent.join(", ")}`);
  }

  switch (scenario) {
    case "sleep-command":
      // a stand-in loads the main bundle and runs the real command
      await vscode.commands.executeCommand("abap2ui5.refreshApps");
      if (!entry.awake) {
        throw new Error("a command did not wake the extension");
      }
      break;
    case "sleep-tree":
      await vscode.commands.executeCommand("abap2ui5.development.focus");
      await waitFor("the development view to wake the extension", () => entry.awake || undefined);
      // ...and the tree the main bundle registered for the same id is alive.
      // VS Code before 1.110 disposes a tree provider asynchronously and
      // takes the id with it: a main bundle that registered in the same tick
      // lost all four trees until the window was reloaded.
      await vscode.commands.executeCommand("abap2ui5.development.focus");
      await waitFor(
        "the real Development tree to be shown after the sleep",
        () => entry.developmentVisible || undefined
      );
      break;
    case "sleep-webview":
      // the view is in flight when the main bundle arrives: the entry hands
      // it to the real provider
      await vscode.commands.executeCommand("abap2ui5.properties.focus");
      await waitFor("the Control Properties view to wake the extension", () => entry.awake || undefined);
      // WHICH view the host asks for first is its business: opening the
      // panel container resolves the view on top of it, which is the app
      // preview. What matters is that a view a stand-in was handed came
      // out of the real provider.
      await waitFor(
        "the real provider to resolve the view a stand-in held",
        () => entry.handedOver.length > 0 || undefined
      );
      break;
    case "sleep-open": {
      // a view opened later: the main bundle loads and checks it, which also
      // proves the snapshot is found by a bundle that was loaded late
      const uri = vscode.Uri.joinPath(folder.uri, "late.view.xml");
      await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(LATE_VIEW));
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri));
      // the wake waits for the stand-ins to be gone - a moment, not a tick
      await waitFor("opening a view to wake the extension", () => entry.awake || undefined);
      const found = await waitFor("a diagnostic on the view opened after the sleep", () => {
        const all = vscode.languages.getDiagnostics(uri);
        return all.length ? all : undefined;
      });
      if (!codesOf(found).includes("unknown-property")) {
        throw new Error(`the late view got ${codesOf(found).join(", ")} - no unknown-property`);
      }
      break;
    }
    default:
      throw new Error(`unknown desktop scenario ${scenario}`);
  }

  // awake: the real registrations replaced the stand-ins, and the views
  // take their real providers
  const awake = await vscode.commands.getCommands(true);
  const missing = EXPECTED_COMMANDS.filter((id) => !awake.includes(id));
  if (missing.length) {
    throw new Error(`after waking, the extension did not register: ${missing.join(", ")}`);
  }
  await vscode.commands.executeCommand("abap2ui5.development.focus");
  await vscode.commands.executeCommand("abap2ui5.apps.focus");
  await vscode.commands.executeCommand("abap2ui5.properties.focus");
  await vscode.commands.executeCommand("abap2ui5.refreshApps");
}

/** The view of the `sleep-open` scenario - `BAD_VIEW` of the runner. */
const LATE_VIEW =
  '<mvc:View xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m">\n' +
  '  <Button text="Go" nosuchprop="x"/>\n' +
  "</mvc:View>\n";

export async function run(): Promise<void> {
  // 1. Activation.
  const extension = vscode.extensions.getExtension<Entry>("abap2ui5.abap2ui5");
  if (!extension) {
    throw new Error("abap2ui5.abap2ui5 is not present in the desktop host");
  }
  const scenario = process.env.ABAP2UI5_DESKTOP_SCENARIO ?? "";
  if (scenario) {
    await sleepScenario(extension, scenario);
    return;
  }
  const entry = await extension.activate();
  // a window with a view in its workspace never sleeps
  if (!entry.awake) {
    throw new Error(`the extension sleeps in a workspace with a view: ${entry.reason}`);
  }
  if (!extension.isActive) {
    throw new Error("abap2ui5.abap2ui5 did not become active");
  }

  // 2. Registrations.
  const commands = await vscode.commands.getCommands(true);
  const missing = EXPECTED_COMMANDS.filter((id) => !commands.includes(id));
  if (missing.length) {
    throw new Error(
      `the desktop activation did not register: ${missing.join(", ")}`
    );
  }

  await vscode.commands.executeCommand("abap2ui5.development.focus");
  await vscode.commands.executeCommand("abap2ui5.history.focus");
  await vscode.commands.executeCommand("abap2ui5.apps.focus");

  // 3. The property gate end to end, over a real file in a real workspace
  // folder - the desktop path, where the check resolves its repo config from
  // the document's own directory (an untitled buffer would skip exactly that).
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    throw new Error(
      "the test workspace folder is missing - the runner should have opened one"
    );
  }
  const uri = vscode.Uri.joinPath(folder.uri, "smoke.view.xml");
  const doc = await vscode.workspace.openTextDocument(uri);
  await vscode.window.showTextDocument(doc);
  await vscode.commands.executeCommand("abap2ui5.checkViews");

  const found = await waitFor("the view check to publish a diagnostic", () => {
    const diagnostics = vscode.languages.getDiagnostics(uri);
    return diagnostics.length > 0 ? diagnostics : undefined;
  });

  const codes = codesOf(found);
  if (!codes.includes("unknown-property")) {
    throw new Error(
      `the desktop check published ${found.length} diagnostic(s) but not the ` +
        `expected unknown-property: ${codes.join(", ")}. An empty or missing ` +
        `dist/properties.json next to the bundle looks exactly like this.`
    );
  }

  await sweptFindingsSurviveClosing(vscode.Uri.joinPath(folder.uri, "walked.view.xml"));

  // Opt in with an absolute path to a local linter CLI with its render runtime.
  const cli = process.env.ABAP2UI5_TEST_RENDER_CLI;
  if (cli) {
    for (const key of (process.env.ABAP2UI5_EMPTY_GIT_VALUES ?? "").split(",")) {
      if (/^GIT_CONFIG_VALUE_\d+$/.test(key)) process.env[key] ??= "";
    }
    await vscode.workspace.getConfiguration("abap2ui5").update(
      "viewCheck.command", 'node "' + cli + '"', vscode.ConfigurationTarget.Global);
    let watchdog: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      watchdog = setTimeout(() => reject(new Error("Demo timed out")), 90_000);
    });
    try {
      await Promise.race([validateDemo(), timeout]);
    } finally {
      clearTimeout(watchdog);
    }
  }
}

/**
 * 4. What *Check Workspace* found stays when the file is opened and closed
 * again - when VS Code closes the DOCUMENT is its own decision, which is why
 * this runs in a host - and goes once the file is gone.
 */
async function sweptFindingsSurviveClosing(uri: vscode.Uri): Promise<void> {
  const shown = () => vscode.languages.getDiagnostics(uri).length || undefined;
  void vscode.commands.executeCommand("abap2ui5.checkWorkspace");
  await waitFor("the workspace check to report the file nobody opened", shown);

  // `vscode.open`, not openTextDocument: that one keeps a reference of its
  // own, and the document would outlive its tab by minutes
  const openAndClose = async (between: () => Thenable<void>) => {
    const closed = new Promise<void>((resolve) => {
      const listener = vscode.workspace.onDidCloseTextDocument((doc) => {
        if (doc.uri.toString() === uri.toString()) {
          listener.dispose();
          resolve();
        }
      });
    });
    await vscode.commands.executeCommand("vscode.open", uri);
    await waitFor("the editor on the walked file", () =>
      vscode.window.activeTextEditor?.document.uri.toString() === uri.toString() || undefined
    );
    await new Promise((resolve) => setTimeout(resolve, 500)); // its check on open
    await between();
    await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
    await closed;
    await new Promise((resolve) => setTimeout(resolve, 500));
  };

  await openAndClose(async () => {});
  if (!shown()) {
    throw new Error("closing a file took away what the workspace check had found in it");
  }
  await openAndClose(() => vscode.workspace.fs.delete(uri));
  if (shown()) {
    throw new Error("a deleted file kept its findings after it was closed");
  }
}

async function validateDemo() {
  await vscode.commands.executeCommand("abap2ui5.tryExample");
  const example = vscode.workspace.textDocuments.find(d => d.fileName.endsWith("zcl_a2ui5_demo.clas.abap"));
  if (!example || example.languageId !== "abap") throw new Error("Missing ABAP demo class");
  await waitFor("the embedded app tab", () =>
    vscode.window.tabGroups.all.some(group => group.tabs.some(tab => tab.input instanceof vscode.TabInputWebview)) || undefined, 8000);
  await vscode.window.showTextDocument(example, vscode.ViewColumn.One);
  const live = await vscode.commands.executeCommand<{ pictures: number; targets: number }>("abap2ui5.livePreview");
  if (!live?.pictures || !live.targets) throw new Error("Demo render failed: " + JSON.stringify(live));
  console.log("Validated live preview", live);
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
}
