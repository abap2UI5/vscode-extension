import { isStoredExample } from "./abap";
import * as vscode from "vscode";
import * as os from "os";
import { mcpStatus, registerMcp } from "./mcp";
import { compatLine, readCompat } from "./compat";
import { registerCompatCheck } from "./compatcheck";
import { registerLinterDrift } from "./linterdriftview";
import { createSystemMcpServer } from "./mcpsystem";
import {
  installRenderGate,
  registerRenderGate,
  renderGateStatus,
} from "./rendergate";
import {
  baselineFileFor,
  baselineRootFor,
  findingsNow,
  optionsFor,
  recheckOpenDocuments,
  registerViewCheck,
} from "./viewcheck";
import { addAllToBaseline } from "./baselinefile";
import { clearBaselineCache } from "./lintconfig";
import { registerXmlPreview } from "./xmlpreview";
import { registerQuickFix } from "./quickfix";
import { registerLanguageFeatures } from "./language";
import { registerCodeLens } from "./codelens";
import { registerViewPreview } from "./viewpreview";
import { registerFindingsBar } from "./findingsbar";
import { registerExamples } from "./exampleview";
import { registerFindingsView } from "./findingsview";
import { registerChatTools } from "./chattoolsview";
import { registerInlineAnnotations } from "./inlineview";
import { registerDevelopment } from "./development";
import { registerAppView } from "./appview";
import { registerDiagnosticsReport } from "./diagnosticsreport";
import { classNameOf } from "./abap";
import { isAppSource, registerAppClasses } from "./appclasses";
import { originOf, proxiedUrl, shortUrl } from "./urls";
import { registerAppSearch } from "./appsearch";
import { registerOpenLink } from "./openlinkview";
import { registerNewApp, registerNewProject } from "./wizard";
import { registerAgentSetup } from "./agentsetupview";
import { registerConvert } from "./convert";
import { registerBrowserTools } from "./browsertoolsview";
import { registerNavMap } from "./navview";
import { PROPERTIES_VIEW_ID, registerPropertyEditor } from "./propview";
import type { MainApi, MainHost } from "./mainapi";
import { registerGrammarHint } from "./grammarhintview";
import { RETAINED_WEBVIEW_VIEWS } from "./relevance";
import { takeScreenshot } from "./screenshot";
import { killAllRunning } from "./childproc";
import { formatTrafficLine, isRoundtrip } from "./traffic";
import { registerRoundtripCommands } from "./roundtripview";
import { activateOrPush, registerPushActivate } from "./pushactivate";
import { agentLoopDeps } from "./agentloopview";
import { MODEL_SCHEME, registerModelView } from "./modelview";
import { registerMockFile } from "./mockfile";
import { registerUnitTests } from "./unittests";
import {
  isInBuiltFolder,
  isLocalTarget,
  rebuildAndReload,
  registerLocalBackend,
  stopLocalBackend,
} from "./localbackendview";
import { registerLocalDebug } from "./localdebugview";
import { registerTestExplorer } from "./testexplorer";
import { registerMigrateReport } from "./migratereport";
import { DEVICE_WIDTHS } from "./webview";
import { applyModelMessage, staleMessage } from "./previewcore";
import {
  ALLOW_UNAUTHORIZED_KEY,
  CONFIG_SECTION,
  OPEN_MODE_KEY,
  Session,
  TEMPLATE_KEY,
} from "./session";
import {
  applyModelAwaited,
  modelRootsOf,
  movePreview,
  postToShownApp,
  PreviewViewProvider,
  refreshPickers,
  reloadShownApp,
  requestModelDump,
  openTargetExternally,
} from "./preview";
import {
  checkConnection,
  makeConnectSystem,
  restartLogon,
  runApp,
  watchProxyStatus,
} from "./launch";
import { chooseClientCertificate, logOnInBrowser } from "./logonprompt";
import { loadServiceKey } from "./oauthprompt";
import { forgetTrustedCertificates } from "./certprompt";
import {
  activeSystem,
  allSystems,
  askForTemplate,
  clearCredentials,
  pickSystem,
  storeTemplate,
  activateTemplate,
} from "./systems";
import { profileNotes } from "./systemprofile";
import { checkTargetChanged, setCheckTargetSource } from "./checktarget";
import { knownRelease } from "./systemrelease";

/** Where the screenshot Save As dialog last saved to, per window. */
const SHOT_DIR_STATE = "abap2ui5.screenshotSaveDir";

/*
 * Desktop activation: builds the session (all mutable state, one dispose),
 * wires the preview surfaces and the proxy, and registers every command.
 * The interesting logic lives in the modules this one calls -
 * `previewcore.ts` / `activationwatch.ts` are `vscode`-free and unit-tested,
 * `session.ts` / `preview.ts` / `launch.ts` are the VS Code plumbing.
 */

export function activate(context: vscode.ExtensionContext, host?: MainHost): MainApi {
  // The checkers' children (render gate, view preview: npx, node, Chromium)
  // run detached in their own process group and would outlive a window
  // reload - first, so it is in place even if a registration below throws.
  context.subscriptions.push({ dispose: killAllRunning });
  const session = new Session(context);
  const provider = new PreviewViewProvider(session);
  session.previewProvider = provider;
  // The activation watch's reload. `bounceFocus` like the save path and
  // Ctrl+F3: the user is in the editor - they just activated a class - and a
  // loading app grabbing focus would yank them out of it on exactly the
  // reload this extension exists to automate.
  // Where the focus goes back to is where the user is NOW: the position
  // remembered at the last F9 sent the cursor back there - another line,
  // another file - on every activation the watch noticed.
  session.reloadShown = (reason) => {
    const editor = vscode.window.activeTextEditor;
    if (editor) {
      session.rememberSource(editor);
    } else {
      session.forgetSource();
    }
    reloadShownApp(session, reason, { bounceFocus: true });
  };
  session.notifyShown = (message) => postToShownApp(session, message);
  const log = (message: string) => session.log(message);
  // What a "Show Log" button on a message does - the channel the message's
  // "see the output channel" points at, one click away.
  const showLog = () => session.output.show(true);

  // The session is the dispose chain: channels, status bar, proxy,
  // activation watch and the app tab all end with the extension.
  context.subscriptions.push(session);

  // First line of every session: which build is actually running.
  log(
    `extension ${String(context.extension.packageJSON.version ?? "?")} activated` +
      // a window that activated for a plain XML file and loaded this bundle
      // only now (`activate.ts`)
      (host?.wokenBy ? ` - loaded late, by ${host.wokenBy}` : "")
  );
  // Second line: which framework line the bundled linter understands - the
  // answer to "why does the check flag a call my release does not have".
  const compat = readCompat();
  log(`compat: ${compatLine(compat)}`);

  // The active system's profile may name the UI5 version and distribution
  // the view check compares against (checktarget.ts), and what a `systems`
  // entry says that nobody understands is named in the log rather than
  // silently dropped.
  // The system's abap2UI5 release rides along (`systemrelease.ts`): the last
  // value read from it, never a request on the check's path.
  setCheckTargetSource(() => {
    const system = activeSystem(context);
    if (!system) {
      return undefined;
    }
    const abap2ui5 = knownRelease(context, system);
    return abap2ui5 ? { ...system, abap2ui5 } : system;
  });
  const logProfileNotes = () =>
    profileNotes(
      vscode.workspace.getConfiguration(CONFIG_SECTION).get<unknown>("systems", [])
    ).forEach((note) => log(`systems: ${note}`));
  logProfileNotes();

  // Every request the embedded app makes goes through the proxy - log it
  // with its full roundtrip time, and feed the toolbar's badge with the
  // POSTs (the app's backend roundtrips). The same lines feed a bounded
  // ring so the system MCP server's `get_traffic` can hand an agent what
  // the traffic channel shows - an output channel cannot be read back.
  const TRAFFIC_RING_CAP = 200;
  const trafficRing: string[] = [];
  session.proxy.onTraffic = (entry) => {
    const line = formatTrafficLine(entry);
    session.trafficOutput.appendLine(line);
    trafficRing.push(line);
    if (trafficRing.length > TRAFFIC_RING_CAP) {
      trafficRing.shift();
    }
    if (isRoundtrip(entry)) {
      postToShownApp(session, { type: "roundtrip", ms: entry.durationMs });
    }
  };

  watchProxyStatus(session);
  // "Show Roundtrip" / "Replay Roundtrip": the last roundtrips' bodies, kept
  // by the proxy in memory only.
  registerRoundtripCommands(context, session);
  registerPushActivate(context, session);
  session.modelView = registerModelView(context, log);
  session.updateStatusItem();

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      PreviewViewProvider.viewId,
      provider,
      // The running app - its server session, whatever popup or detail page it
      // navigated to - would otherwise be torn down and reloaded from scratch
      // on every Ctrl+J, and messages posted while the panel was hidden went
      // nowhere. The tab surface has kept its context for the same reason.
      // (`RETAINED_WEBVIEW_VIEWS`: the entry's stand-in registers with the
      // same option.)
      { webviewOptions: { retainContextWhenHidden: RETAINED_WEBVIEW_VIEWS.has(PreviewViewProvider.viewId) } }
    ),
    // The optional class name serves the welcome screen's one-click relaunch;
    // the palette, F9 and the CodeLens pass nothing and keep the editor path.
    vscode.commands.registerCommand("abap2ui5.run", (className?: unknown) =>
      runApp(
        session,
        provider,
        typeof className === "string" ? className : undefined
      )
    ),
    vscode.commands.registerCommand("abap2ui5.reload", () => {
      if (!session.currentTarget) {
        vscode.window.showInformationMessage(
          "abap2UI5: no app is running yet - press F9 in an app class."
        );
        return;
      }
      // both surfaces, not just the tab - an app reloading in a hidden
      // panel looked like the command doing nothing at all
      if (session.appPanel) {
        session.appPanel.reveal(undefined, true);
      } else {
        provider.reveal();
      }
      reloadShownApp(session);
    }),
    // a class file on disk is pushed through ADT, an ADT document keeps
    // the delegation to the ABAP tooling (pushactivate.ts)
    vscode.commands.registerCommand("abap2ui5.activate", () =>
      activateOrPush(session)
    ),
    vscode.commands.registerCommand("abap2ui5.previewInPanel", () =>
      movePreview(session, provider, "panel")
    ),
    vscode.commands.registerCommand("abap2ui5.previewInTab", () =>
      movePreview(session, provider, "tab")
    ),
    // Where the app is depends on the open mode, so "show me the app" is a
    // command rather than something the user has to go looking for.
    vscode.commands.registerCommand("abap2ui5.revealApp", async () => {
      if (session.appPanel) {
        // where it is, not Beside: a column would move the tab
        session.appPanel.reveal(undefined, false);
        return;
      }
      if (provider.isShowing) {
        await vscode.commands.executeCommand(`${PreviewViewProvider.viewId}.focus`);
        return;
      }
      vscode.window.showInformationMessage(
        "abap2UI5: no app is running yet - press F9 in an app class."
      );
    }),
    // Launching does not need the class open: after the first F9 the app is
    // one command away from anywhere, which is what a preview next to a test
    // or a helper class actually needs.
    vscode.commands.registerCommand("abap2ui5.runRecent", async () => {
      const recent = session.recentApps();
      if (!recent.length) {
        vscode.window.showInformationMessage(
          "abap2UI5: no app launched yet in this window - press F9 in an app class."
        );
        return;
      }
      const pick = await vscode.window.showQuickPick(recent, {
        title: "abap2UI5: Run a Recently Launched App",
        placeHolder: "Recently launched in this window",
      });
      if (pick) {
        await runApp(session, provider, pick);
      }
    }),
    vscode.commands.registerCommand("abap2ui5.selectSystem", async () => {
      const system = await pickSystem(context);
      if (!system) {
        return;
      }
      if (!system.local) {
        stopLocalBackend("another system was selected");
      }
      provider.refreshWelcome();
      log(
        `system: now launching against ${system.name}` +
          (system.role ? ` (${system.role})` : "")
      );
      checkTargetChanged();
      if (session.currentTarget) {
        // Same app, other system - relaunch instead of reloading a URL that
        // no longer points where the user is looking.
        await runApp(session, provider, session.currentTarget.className);
      } else {
        vscode.window.showInformationMessage(
          `abap2UI5: launching against ${system.name}.`
        );
      }
    }),
    vscode.commands.registerCommand("abap2ui5.setLaunchUrl", async () => {
      // Edit the ACTIVE system, wherever it is stored. Writing the single
      // `launchUrlTemplate` while a profile list is configured did not edit
      // anything - it grew an extra system next to the one on screen.
      const selected = activeSystem(context);
      // the built-in local profile has no launch URL to edit
      const active = selected?.local ? undefined : selected;
      const current =
        active?.template ??
        vscode.workspace.getConfiguration(CONFIG_SECTION).get<string>(TEMPLATE_KEY, "");
      const template = await askForTemplate(current);
      if (!template) {
        return;
      }
      await storeTemplate(active?.name ?? shortUrl(template), template, active?.template);
      await activateTemplate(context, template);
      vscode.window.showInformationMessage(
        `abap2UI5: launch URL of ${active?.name ?? shortUrl(template)} saved.`
      );
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (
        e.affectsConfiguration(`${CONFIG_SECTION}.${TEMPLATE_KEY}`) ||
        e.affectsConfiguration(`${CONFIG_SECTION}.systems`) ||
        // The empty state says where F9 opens the app - that is this setting.
        e.affectsConfiguration(`${CONFIG_SECTION}.${OPEN_MODE_KEY}`)
      ) {
        provider.refreshWelcome();
      }
      if (
        e.affectsConfiguration(`${CONFIG_SECTION}.${TEMPLATE_KEY}`) ||
        e.affectsConfiguration(`${CONFIG_SECTION}.systems`)
      ) {
        // a profile's role, minUi5 or distribution may have changed
        if (e.affectsConfiguration(`${CONFIG_SECTION}.systems`)) {
          logProfileNotes();
        }
        session.updateStatusItem();
        checkTargetChanged();
      }
      // The pickers in a running preview were built from the lists at load
      // time - a theme added to the setting did not show up until the next F9.
      if (
        e.affectsConfiguration(`${CONFIG_SECTION}.previewThemes`) ||
        e.affectsConfiguration(`${CONFIG_SECTION}.previewLanguages`)
      ) {
        refreshPickers(session);
      }
      if (
        e.affectsConfiguration(`${CONFIG_SECTION}.${ALLOW_UNAUTHORIZED_KEY}`)
      ) {
        session.applyProxySettings();
      }
    }),
    // Shown app's class saved. A save alone does not change anything on the
    // server - the object has to be activated - so by default the preview only
    // says so instead of reloading.
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (doc.languageId !== "abap" || !session.currentTarget) {
        return;
      }
      if (!session.appPanel && !provider.isShowing) {
        return;
      }
      const trigger = session.reloadTrigger();
      if (trigger === "never") {
        return;
      }
      // The local backend has no activation: a save of any object it was
      // built from is the new version - rebuild, restart, reload.
      if (isLocalTarget(session.currentTarget)) {
        if ((doc.uri.scheme === "file" || isStoredExample(doc.uri)) && isInBuiltFolder(doc.uri.fsPath)) {
          void rebuildAndReload(session, "Rebuilt after save");
        }
        return;
      }
      // The cheap name check first: it dismisses every save of another class
      // before the full app-source scan runs.
      const text = doc.getText();
      if (classNameOf(text, doc.fileName) !== session.currentTarget.className) {
        return;
      }
      if (!isAppSource(text)) {
        return;
      }
      if (trigger === "activation") {
        postToShownApp(session, staleMessage("Saved - activate to update"));
        // Notice the activation itself — however it is done — and reload
        // then. Deliberately not limited to a URI scheme: whichever way the
        // source reaches the server, the server knows whether an inactive
        // version exists.
        session.watch.start();
        return;
      }
      // Keep focus in the code in case the reloading app tries to grab it.
      const ed = vscode.window.activeTextEditor;
      const inSavedSource = !!ed && ed.document === doc;
      if (inSavedSource) {
        session.rememberSource(ed);
      }
      reloadShownApp(session, "Reloaded after save", {
        bounceFocus: inSavedSource,
      });
    }),
    // The white-preview diagnosis: probes the configured launch URL the way
    // F9 would and says which step fails (URL, host, logon, ICF path, page).
    vscode.commands.registerCommand("abap2ui5.checkConnection", () =>
      checkConnection(session)
    ),
    vscode.commands.registerCommand("abap2ui5.resetCredentials", async () => {
      await clearCredentials(context);
      vscode.window.showInformationMessage(
        "abap2UI5: stored SAP credentials deleted."
      );
    }),
    // auth: "certificate" - which client certificate a host logs on with
    vscode.commands.registerCommand("abap2ui5.chooseClientCertificate", () =>
      chooseClientCertificate(session, async (system, origin) => {
        await restartLogon(session, system, origin);
      })
    ),
    // auth: "oauth" - which service key a host logs on with
    vscode.commands.registerCommand("abap2ui5.loadServiceKey", () =>
      loadServiceKey(session, async (system, origin) => {
        await restartLogon(session, system, origin);
      })
    ),
    // auth: "browser" - a fresh logon in the browser for the active system
    vscode.commands.registerCommand("abap2ui5.logOnInBrowser", () =>
      logOnInBrowser(session, async (system, origin) => {
        await restartLogon(session, system, origin);
      })
    ),
    vscode.commands.registerCommand("abap2ui5.forgetTrustedCertificates", () =>
      forgetTrustedCertificates(session)
    ),
    vscode.commands.registerCommand("abap2ui5.showTraffic", () => {
      session.trafficOutput.show(true);
    }),
    // `device` comes from the preview toolbar, so the PNG matches the width
    // the user is looking at; the palette passes nothing and gets desktop.
    vscode.commands.registerCommand("abap2ui5.screenshot", async (device?: unknown) => {
      if (!session.currentTarget || !session.proxy.isRunning) {
        vscode.window.showInformationMessage(
          "abap2UI5: run an app in tab or panel mode first - the screenshot " +
            "loads it through the auth proxy."
        );
        return;
      }
      /* The proxy may have been restarted for another system since the app
       * was shown (the connection check, an agent's connect) - then the
       * target's frameUrl still carries the old port and token, which
       * `singleUseUrl` hands back unchanged, and Chromium shot a
       * connection-refused page with a dead token in its argument vector.
       * The screenshot is of the app on the system the proxy forwards to,
       * or it is not taken. */
      const externalUrl = session.currentTarget.externalUrl;
      const url = proxiedUrl(externalUrl, session.proxy.origin);
      if (!url || session.proxy.systemOrigin !== originOf(externalUrl)) {
        vscode.window.showInformationMessage(
          "abap2UI5: the auth proxy now forwards to another system - run the app " +
            "again (F9) before taking a screenshot."
        );
        return;
      }
      // the same numbers the preview stage frames the app with
      const widths: Record<string, number | undefined> = DEVICE_WIDTHS;
      const width = typeof device === "string" ? widths[device] : undefined;
      const file = await takeScreenshot(
        context,
        {
          // A one-shot url: Chromium takes the page only as a command line
          // argument, which every process of this user can read. Minted from
          // the external url and the proxy as it runs NOW, not from the
          // frameUrl the app was shown with.
          url: session.proxy.singleUseUrl(url),
          className: session.currentTarget.className,
          width,
        },
        log,
        showLog
      );
      if (!file) {
        return;
      }
      await vscode.commands.executeCommand(
        "vscode.open",
        vscode.Uri.file(file),
        vscode.ViewColumn.Beside
      );
      const fileName = file.split(/[\\/]/).pop()!;
      const pick = await vscode.window.showInformationMessage(
        `abap2UI5: screenshot saved as ${fileName}.`,
        "Save As…"
      );
      if (pick === "Save As…") {
        // the dialog starts where the last screenshot was saved to - the
        // second save of a session is usually to the same place as the first
        const remembered = context.workspaceState.get<string>(SHOT_DIR_STATE);
        const base = remembered
          ? vscode.Uri.file(remembered)
          : (vscode.workspace.workspaceFolders?.[0]?.uri ??
            vscode.Uri.file(os.homedir()));
        const target = await vscode.window.showSaveDialog({
          defaultUri: vscode.Uri.joinPath(base, fileName),
          filters: { Images: ["png"] },
        });
        if (target) {
          await vscode.workspace.fs.copy(vscode.Uri.file(file), target, {
            overwrite: true,
          });
          await context.workspaceState.update(
            SHOT_DIR_STATE,
            vscode.Uri.joinPath(target, "..").fsPath
          );
        }
      }
    }),
    vscode.commands.registerCommand("abap2ui5.openHomepage", () =>
      vscode.env.openExternal(
        vscode.Uri.parse("https://github.com/abap2UI5/abap2UI5")
      )
    ),
    // The status-bar item's click: everything one does WITH a running
    // preview, in one QuickPick, instead of five commands to remember.
    vscode.commands.registerCommand("abap2ui5.previewMenu", async () => {
      const target = session.currentTarget;
      const mode = session.openMode();
      type Action = vscode.QuickPickItem & { run(): Thenable<unknown> | void };
      const items: Action[] = [
        {
          label: "$(refresh) Reload",
          description: target?.className,
          run: () => vscode.commands.executeCommand("abap2ui5.reload"),
        },
        mode === "panel"
          ? {
              label: "$(window) Show the Preview in an Editor Tab",
              run: () => vscode.commands.executeCommand("abap2ui5.previewInTab"),
            }
          : {
              label: "$(layout-panel) Show the Preview in the Panel",
              run: () => vscode.commands.executeCommand("abap2ui5.previewInPanel"),
            },
        {
          label: "$(link-external) Open in Browser",
          description: target ? shortUrl(target.externalUrl) : undefined,
          run: () =>
            target
              ? openTargetExternally(target)
              : vscode.window.showInformationMessage(
                  "abap2UI5: no app is running yet - press F9 in an app class."
                ),
        },
        {
          label: "$(device-camera) Take App Screenshot",
          run: () => vscode.commands.executeCommand("abap2ui5.screenshot"),
        },
        {
          label: "$(json) Apply the Model Document to the Running App",
          description: "edited values into the app, without touching ABAP",
          run: () => vscode.commands.executeCommand("abap2ui5.applyModel"),
        },
        {
          label: "$(plug) Check System Connection",
          run: () => vscode.commands.executeCommand("abap2ui5.checkConnection"),
        },
      ];
      const pick = await vscode.window.showQuickPick(items, {
        title: "abap2UI5: Preview Actions",
        placeHolder: target
          ? `${target.className} on ${target.system}`
          : "No app is running - press F9 in an app class to start one",
        // typing the class name or the host finds its action too
        matchOnDescription: true,
      });
      await pick?.run();
    }),
    /*
     * The model's other direction. The `{ }` button dumps the running app's
     * model into a read-only document; the pin restores a captured model
     * after a reload. This is the missing third: edit values in that dump
     * and push them into the running app - a table filled with test rows, a
     * flag flipped - without changing a line of ABAP. Two steps because the
     * dump is read-only: on the dump it opens an editable copy, on a JSON
     * document it sends the document through the pin's restore path.
     */
    vscode.commands.registerCommand("abap2ui5.applyModel", async () => {
      const editor = vscode.window.activeTextEditor;
      const doc = editor?.document;
      if (!doc || !["json", "jsonc"].includes(doc.languageId)) {
        vscode.window.showInformationMessage(
          "abap2UI5: open the model document first - the { } button in the " +
            "preview toolbar dumps the running app's model."
        );
        return;
      }
      if (doc.uri.scheme === MODEL_SCHEME) {
        const copy = await vscode.workspace.openTextDocument({
          language: "jsonc",
          content: doc.getText(),
        });
        await vscode.window.showTextDocument(copy, { preview: false });
        vscode.window.setStatusBarMessage(
          "abap2UI5: edit the values, then run the command again to apply them",
          8000
        );
        return;
      }
      const target = session.currentTarget;
      if (!target || (!session.appPanel && !provider.isShowing)) {
        vscode.window.showInformationMessage(
          "abap2UI5: no app is running in the preview - press F9 in an app class first."
        );
        return;
      }
      const result = applyModelMessage(doc.getText(), modelRootsOf(target.className));
      if ("error" in result) {
        vscode.window.showWarningMessage(`abap2UI5: cannot apply the model - ${result.error}`);
        return;
      }
      const applied = Object.keys(result.message.data);
      // "applied" only once the preview says so - it may refuse (no app
      // loaded, nothing of the model in the document) or not be listening.
      const reply = await applyModelAwaited(session, result.message);
      if (!reply.ok) {
        log(`model-apply: ${target.className} - not applied: ${reply.reason}`);
        vscode.window.showWarningMessage(
          `abap2UI5: the model was not applied - ${reply.reason}.`
        );
        return;
      }
      log(
        `model-apply: ${target.className} <- ${applied.join(", ")}` +
          (result.dropped.length ? ` (dropped: ${result.dropped.join(", ")})` : "")
      );
      vscode.window.setStatusBarMessage(
        `abap2UI5: applied ${applied.join(", ")} to ${target.className}` +
          (result.dropped.length
            ? ` - ${result.dropped.length} key(s) the class does not bind were dropped`
            : ""),
        6000
      );
    }),
    // Reinstall the render gate on demand - and say first what is installed:
    // the bundled linter release, its commit and the remembered bundle digest
    // are what a bug report about a render-gate finding needs.
    vscode.commands.registerCommand("abap2ui5.updateRenderGate", async () => {
      const status = renderGateStatus(context);
      log(
        `render-gate: ${status.installed ? "installed" : "not installed"} - ` +
          `bundled linter ${status.pinnedVersion ?? "none (dev build)"}` +
          `${status.pinnedCommit ? ` (release commit ${status.pinnedCommit.slice(0, 12)})` : ""}` +
          `, stored bundle digest ${
            status.storedDigest
              ? `${status.storedDigest.slice(0, 12)}…`
              : "none (nothing downloaded from this URL yet)"
          }`
      );
      log(`render-gate: bundle URL ${status.bundleUrl}`);
      const installed = await installRenderGate(context, log, showLog);
      // success and failure already speak for themselves (installRenderGate
      // shows both); the log ties the outcome to the digests above
      log(
        installed
          ? "render-gate: update finished"
          : "render-gate: update did not complete - see the messages above"
      );
    })
  );

  const connectSystem = makeConnectSystem(session);

  registerAppSearch(context, {
    proxy: session.proxy,
    connect: connectSystem,
    run: (className) => runApp(session, provider, className),
    recent: () => session.recentApps(),
    log,
  });

  // vscode://abap2ui5.abap2ui5/open?code=…|src=…: a class handed over by
  // another tool (the layout editor's "Open in VS Code") opens unsaved here.
  const handleUri = registerOpenLink(context, {
    log,
    run: (className) => runApp(session, provider, className),
  });

  // The system MCP server: the extension's systems, credentials and proxy,
  // offered to AI agents as tools (list/search/run-with-screenshot, and the
  // app_* tools that operate an app through its JSON protocol).
  const systemMcp = createSystemMcpServer(
    {
      listSystems: () => ({
        active: activeSystem(context)?.name,
        systems: allSystems().map((s) => ({
          name: s.name,
          host: shortUrl(s.template),
          role: s.role,
        })),
      }),
      // no certificate question from an agent's call: an untrusted
      // certificate is a refusal that says where to answer it
      connect: makeConnectSystem(session, { askAboutCertificates: false }),
      proxy: session.proxy,
      frameUrlFor: (className) => {
        const system = activeSystem(context);
        if (!system || system.local || !session.proxy.isRunning) {
          return undefined;
        }
        const externalUrl = session.urlFor(system, className);
        return proxiedUrl(externalUrl, session.proxy.origin);
      },
      screenshot: (className, url, viewport) =>
        takeScreenshot(
          context,
          {
            // same one-shot url as the command above - the token must not
            // stay valid in an argument vector
            url: session.proxy.singleUseUrl(url),
            className,
            width: viewport?.width,
            height: viewport?.height,
          },
          log,
          showLog
        ),
      recentTraffic: () => [...trafficRing],
      // the app_* tools: the external launch URL, never the proxied one -
      // agentapps.ts routes through the proxy itself and keeps its token out
      // of what the backend is told about its location
      activeSystem: () => {
        const system = activeSystem(context);
        // the local backend is not a system the agent tools may drive
        return system && !system.local
          ? {
              name: system.name,
              role: system.role,
              launchUrlFor: (className: string) =>
                session.urlFor(system, className),
            }
          : undefined;
      },
      // get_activation_result, push_and_activate, run_workspace_unit_tests
      agentLoop: agentLoopDeps(session),
      log,
    },
    String(context.extension.packageJSON.version ?? "0.0.0")
  );
  context.subscriptions.push({ dispose: () => systemMcp.dispose() });

  // What the MCP registration resolved - the answer to "why does my agent
  // not see the abap2UI5 tools". The system server's URL is shown as origin
  // only: the token path segment authorizes acting with the stored system
  // credentials and belongs in no message or log.
  context.subscriptions.push(
    vscode.commands.registerCommand("abap2ui5.showMcpStatus", () => {
      const status = mcpStatus();
      const stdio = status.stdioEnabled
        ? `${status.stdioCommand.join(" ")} (from ${status.stdioSource})`
        : "disabled (abap2ui5.mcp.enabled is off)";
      const systemUrl = systemMcp.currentUrl();
      const systemOrigin = (() => {
        if (!systemUrl) {
          return undefined;
        }
        try {
          return new URL(systemUrl).origin;
        } catch {
          return undefined;
        }
      })();
      const system = !status.systemEnabled
        ? "disabled (abap2ui5.mcp.system is off)"
        : systemOrigin
          ? `running on ${systemOrigin}`
          : "enabled, not started yet (starts when an MCP client asks for it)";
      log(`mcp: status - stdio server: ${stdio}`);
      const envEntries = Object.entries(status.env);
      if (status.stdioEnabled && envEntries.length) {
        log(
          `mcp: status - checkout env: ${envEntries
            .map(([key, value]) => `${key}=${value}`)
            .join(", ")}`
        );
      }
      log(`mcp: status - system server: ${system}`);
      log(`mcp: status - ${compatLine(compat)}`);
      void vscode.window
        .showInformationMessage(
          `abap2UI5 MCP - stdio server: ${stdio}; system server: ${system}. ` +
            "Details in the abap2UI5 output channel.",
          "Show Log"
        )
        .then((pick) => {
          if (pick === "Show Log") {
            showLog();
          }
        });
    })
  );

  // before the features that ask it whether a class is an app - an app that
  // inherits z2ui5_if_app is only recognised once the window's classes are
  // indexed (issue #81)
  registerAppClasses(context);
  registerNewApp(context);
  registerNewProject(context);
  registerAgentSetup(context);
  registerConvert(context, log);
  registerBrowserTools(context, log);
  registerNavMap(context, log);
  // the offers follow the floor the view check compares this document against
  const properties = registerPropertyEditor(context, log, (doc) => optionsFor(doc).minUi5);
  registerViewCheck(context, log, showLog);
  registerCompatCheck(context, compat, log);
  // the project's own linter against the bundled one - one notice when they
  // differ, because CI would then judge differently (linterdrift.ts)
  registerLinterDrift(context, log);
  registerXmlPreview(context, log, findingsNow);
  registerViewPreview(context, log);
  registerMockFile(context, log);
  registerUnitTests(context, log);
  // the "Local (transpiled)" system: its host ends with the window
  registerLocalBackend(context);
  // ... and its debugger (the browser playground's, run in that host)
  registerLocalDebug(context, session, provider);
  registerTestExplorer(context, log);
  registerMigrateReport(context, log);
  registerQuickFix(context, log);
  registerLanguageFeatures(context, log);
  registerCodeLens(context);
  registerFindingsBar(context);
  registerExamples(context, log);
  registerFindingsView(context, findingsNow, {
    // the desktop-only baseline machinery, injected so the view itself stays
    // web-safe (see findingsview.ts)
    baselineFileFor,
    // the files of one call share the baseline - and so the config naming it
    addAllToBaseline: (baselineFile, files) =>
      addAllToBaseline(
        baselineFile,
        files,
        files.length ? baselineRootFor(files[0].file) : undefined
      ),
    clearBaselineCache,
    recheckOpenDocuments,
  });
  // The chat's language model tools: what only the window knows. The
  // running app's model is the one that needs the preview.
  registerChatTools(context, "desktop", log, async () => {
    const className = session.currentTarget?.className;
    if (!className) {
      return {
        unavailable:
          "No app is running in the abap2UI5 preview. Run one first (F9 on an " +
          "app class), then ask again.",
      };
    }
    const reply = await requestModelDump(session);
    return reply.error
      ? { unavailable: `The model of ${className} could not be read: ${reply.error}.` }
      : { className, text: reply.text ?? "" };
  });
  registerInlineAnnotations(context, log);
  registerGrammarHint(context, log);
  registerAppView(context);
  const developmentTree = registerDevelopment(context, session, provider);
  registerDiagnosticsReport(context, session);
  registerRenderGate(context, log, showLog);
  if (host?.mcp) {
    // registered by the entry while the extension slept: one provider, not two
    host.mcp.adopt(log, systemMcp);
  } else {
    registerMcp(context, log, systemMcp);
  }

  // For the entry (`activate.ts`): what a stand-in of a sleeping extension
  // may hold already when this bundle is loaded - see `mainapi.ts`.
  const webviewViews: Record<string, vscode.WebviewViewProvider> = {
    [PreviewViewProvider.viewId]: provider,
    [PROPERTIES_VIEW_ID]: properties,
  };
  return {
    resolveWebviewView: (viewId, view, resolveContext, token) =>
      webviewViews[viewId]?.resolveWebviewView(view, resolveContext, token),
    handleUri,
    developmentVisible: () => developmentTree.visible,
  };
}

export function deactivate(): void {
  // Everything is torn down through context.subscriptions - the Session's
  // dispose( ) covers the proxy, the activation watch and the app tab. The
  // checkers' children once more here: a deactivate that runs without the
  // disposables (or before them) must not leave a detached tree behind;
  // killing twice is a no-op.
  killAllRunning();
}
