import * as vscode from "vscode";
import { classNameOf } from "./abap";
import { isAppSource, onDidRefreshAppClasses } from "./appclasses";
import { checkTargetChanged, onDidChangeCheckTarget } from "./checktarget";
import { exploreControls } from "./controlexplorer";
import { runLocal } from "./localbackendview";
import { abapNsMap, viewOutline } from "./context";
import { sourceControls } from "./inspect";
import { postToShownApp, requestModelDump } from "./preview";
import { activationRecords } from "./pushactivate";
import { PreviewSurface, Session } from "./session";
import { activeSystem, localSystem, setActive } from "./systems";
import { ensureAppTemplate } from "./apptemplatefile";
import { templateProjectFiles } from "./scaffold";
import { sapClientOf } from "./urls";

const FAVORITES = "abap2ui5.favorites";

function action(label: string, icon: string, command: string, ...args: string[]): vscode.TreeItem {
  const item = new vscode.TreeItem(label);
  item.iconPath = new vscode.ThemeIcon(icon);
  item.command = { command: "abap2ui5." + command, title: label, arguments: args };
  return item;
}

class Group extends vscode.TreeItem {
  constructor(title: string, readonly items: vscode.TreeItem[], expanded = false) {
    super(title, expanded ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
    this.id = title;
  }
}

async function tryExample(ctx: vscode.ExtensionContext, session: Session, provider: PreviewSurface) {
  if (!vscode.workspace.isTrusted) {
    return vscode.window.showWarningMessage("The local backend requires a trusted workspace.");
  }
  const profile = localSystem();
  const className = "ZCL_A2UI5_DEMO";
  await ensureAppTemplate(ctx);
  const dir = vscode.Uri.joinPath(ctx.globalStorageUri, "example");
  const uri = vscode.Uri.joinPath(dir, className.toLowerCase() + ".clas.abap");
  const file = vscode.workspace.fs;
  await file.createDirectory(dir);
  for (const part of templateProjectFiles("abap2ui5-demo", className)) {
    if (!part.path.endsWith(".clas.abap") && !part.path.endsWith(".clas.xml")) continue;
    const target = vscode.Uri.joinPath(dir, part.path.split("/").pop()!);
    try {
      await file.stat(target);
    } catch (error) {
      if (!(error instanceof vscode.FileSystemError && error.code === "FileNotFound")) throw error;
      await file.writeFile(target, new TextEncoder().encode(part.content));
    }
  }
  const doc = await vscode.workspace.openTextDocument(uri);
  if (doc.languageId !== "abap" && (await vscode.languages.getLanguages()).includes("abap")) {
    await vscode.languages.setTextDocumentLanguage(doc, "abap");
  }
  const editor = await vscode.window.showTextDocument(uri, { preview: false });
  await setActive(ctx, profile);
  checkTargetChanged();
  await runLocal(session, provider, profile, className, editor);
}

export function registerDevelopment(ctx: vscode.ExtensionContext, session: Session, provider: PreviewSurface): vscode.TreeView<vscode.TreeItem> {
  const changed = session.developmentChanged;
  const saved = new Map<string, number>();
  const favorites = () => ctx.workspaceState.get<string[]>(FAVORITES, []);
  const current = () => {
    const doc = vscode.window.activeTextEditor?.document;
    if (!doc || (doc.languageId !== "abap" && !/\.clas\.abap$/i.test(doc.fileName))) return;
    const source = doc.getText();
    if (isAppSource(source)) return classNameOf(source, doc.fileName);
  };
  function roots(): vscode.TreeItem[] {
    const profile = activeSystem(ctx);
    const client = profile && sapClientOf(profile.template);
    const system = action(profile?.name ?? "Select System", "server", "selectSystem");
    system.description = [client, profile?.role].filter(Boolean).join(" · ");
    const name = current();
    const favs = favorites();
    const recent = session.recentApps();
    const start = new Group("Get started", [
      action("Try a Local Example", "play-circle", "tryExample"),
      action("Create New App", "new-file", "newApp"),
      action("Connect SAP System", "plug", "setLaunchUrl"),
      action("Check Connection", "pulse", "checkConnection"),
    ], !profile);
    const items = [system, start];
    if (name) {
      const file = vscode.window.activeTextEditor?.document;
      const record = activationRecords(session, name).find(r => r.system === profile?.name);
      const run = action("Run App", "play", "run", name);
      const lastSave = file && saved.get(file.uri.toString());
      run.description = file?.isDirty ? "Unsaved" : profile?.local ? "Local" :
        lastSave && (!record || lastSave > Date.parse(record.time)) ? "Saved · activation unknown" :
          record ? "Last push: " + record.outcome : "Activation unknown";
      items.push(new Group(name, [
        run, action("Live Preview", "open-preview", "livePreview"),
        action("Edit Preview Data", "edit", "editMock"),
        ...(profile?.local ? [action("Debug Locally", "debug-alt", "debugLocalApp")] :
          file?.uri.scheme === "file" ? [
            action("Compare with Server", "diff", "compareServer"),
            action("Push and Activate", "cloud-upload", "pushActivate"),
          ] : [action("Activate", "check", "activate")]),
        action(favs.includes(name) ? "Remove Favorite" : "Add Favorite", "star-full", "toggleFavorite"),
      ], true));
    }
    if (session.currentTarget) {
      const model = action("Running Model", "json", "showModel");
      model.description = session.currentTarget.className + " · " + session.currentTarget.system;
      items.push(model);
    }
    if (favs.length) items.push(new Group("Favorites", favs.map(n => action(n, "star-full", "run", n))));
    if (recent.length) items.push(new Group("Recent", recent.map(n => action(n, "history", "run", n))));
    items.push(new Group("Quality", [
      action("Check View", "check", "checkViews"), action("Check Workspace", "checklist", "checkWorkspace"),
      action("Run Unit Tests", "beaker", "runUnitTests"), action("View Findings", "warning", "findings.focus"),
    ]), new Group("Tools", [
      action("Control Explorer", "symbol-class", "controlExplorer"),
      action("Examples", "book", "showExamples"), action("Report Converter", "replace-all", "migrateReport"),
      action("Agent Setup", "hubot", "addAgentSetup"), action("Navigation Map", "map", "showNavMap"),
    ], !name));
    return items;
  }
  // The outline is stable across cursor movements. Keep only the last document.
  let cache: { doc: vscode.TextDocument; version: number; name: string; controls: ReturnType<typeof sourceControls> } | undefined;
  let highlight: NodeJS.Timeout | undefined;
  let dirty = vscode.window.activeTextEditor?.document.isDirty;
  const refresh = () => changed.fire();
  const tree = vscode.window.createTreeView<vscode.TreeItem>("abap2ui5.development", {
    treeDataProvider: {
      onDidChangeTreeData: changed.event, getTreeItem: item => item,
      getChildren: item => item instanceof Group ? item.items : item ? [] : roots(),
    },
  });
  ctx.subscriptions.push(
    { dispose: () => clearTimeout(highlight) },
    vscode.workspace.onDidCloseTextDocument(doc => {
      if (cache?.doc === doc) cache = undefined;
    }),
    vscode.window.onDidChangeTextEditorSelection(event => {
      clearTimeout(highlight);
      const doc = event.textEditor.document;
      if (!session.currentTarget || doc.languageId !== "abap") return;
      highlight = setTimeout(() => {
        if (doc.isClosed || !session.currentTarget || event.textEditor !== vscode.window.activeTextEditor) return;
        if (cache?.doc !== doc || cache.version !== doc.version) {
          const source = doc.getText();
          cache = { doc, version: doc.version, name: classNameOf(source, doc.fileName),
            controls: sourceControls(viewOutline(source), abapNsMap(source)) };
        }
        const offset = doc.offsetAt(event.textEditor.selection.active);
        const hit = cache.name === session.currentTarget.className
          ? cache.controls.filter(c => offset >= c.node.start && offset <= c.node.end).pop() : undefined;
        postToShownApp(session, {
          type: "highlightControl",
          control: hit && { type: hit.type, id: hit.node.id, index: hit.index,
            count: cache.controls.filter(c => c.type === hit.type).length },
        });
      }, 120);
    }),
    tree,
    onDidChangeCheckTarget(() => changed.fire()),
    // an app that INHERITS z2ui5_if_app is "not an app" until the class index
    // has landed - without this its actions stayed away until the next
    // editor switch or save
    onDidRefreshAppClasses(() => changed.fire()),
    vscode.window.onDidChangeActiveTextEditor(editor => { dirty = editor?.document.isDirty; refresh(); }),
    vscode.workspace.onDidSaveTextDocument(doc => {
      if (doc.languageId === "abap") saved.set(doc.uri.toString(), Date.now());
      if (doc === vscode.window.activeTextEditor?.document) { dirty = false; refresh(); }
    }),
    vscode.workspace.onDidChangeTextDocument(e => {
      if (e.document === vscode.window.activeTextEditor?.document && e.document.isDirty !== dirty) {
        dirty = e.document.isDirty;
        refresh();
      }
    }),
    vscode.commands.registerCommand("abap2ui5.controlExplorer", () => exploreControls()),
    vscode.commands.registerCommand("abap2ui5.tryExample", () => tryExample(ctx, session, provider)),
    vscode.commands.registerCommand("abap2ui5.showModel", async () => {
      const target = session.currentTarget;
      if (!target) return vscode.window.showInformationMessage("Run an app in an embedded preview first.");
      const result = await requestModelDump(session);
      if (session.currentTarget === target) await session.modelView?.show(target.className, result);
    }),
    vscode.commands.registerCommand("abap2ui5.toggleFavorite", async () => {
      const old = favorites();
      const name = current() ?? await vscode.window.showQuickPick([...new Set([...old, ...session.recentApps()])],
        { title: "Toggle favorite" });
      if (!name) return;
      await ctx.workspaceState.update(FAVORITES, old.includes(name) ? old.filter(x => x !== name) : [name, ...old]);
      changed.fire();
    })
  );
  return tree;
}
