import * as vscode from "vscode";
import { LINTER_RELEASE } from "./linterrelease";
import { driftKey, driftMessage, driftOf, LinterDrift, ProjectFiles } from "./linterdrift";

/*
 * The plumbing around `linterdrift.ts`: reads a workspace folder's linter
 * statements through `workspace.fs` and shows ONE non-modal notice per
 * workspace when the project's linter differs from the bundled one.
 *
 * Lazily, like everything else at activation: nothing is read until the
 * window shows an ABAP document or an `abap2ui5lint.jsonc` (the extension
 * activates on any XML file), and then once per session - plus once more
 * when a workspace folder is added. The log line is written every time a
 * drift is found; the notice only until "Don't Show Again" (kept in
 * `workspaceState`, for that pair of versions).
 */

const DISMISSED_KEY = "abap2ui5.linterDrift.dismissed";

async function readText(uri: vscode.Uri): Promise<string | undefined> {
  try {
    return new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
  } catch {
    return undefined;
  }
}

/** What a folder says about its linter - a few small files, no glob. */
async function projectFiles(folder: vscode.Uri): Promise<ProjectFiles> {
  const [installed, packageJson] = await Promise.all([
    readText(vscode.Uri.joinPath(folder, "node_modules", "@abap2ui5", "linter", "package.json")),
    readText(vscode.Uri.joinPath(folder, "package.json")),
  ]);
  const workflows: Array<{ file: string; text: string }> = [];
  const dir = vscode.Uri.joinPath(folder, ".github", "workflows");
  let entries: [string, vscode.FileType][] = [];
  try {
    entries = await vscode.workspace.fs.readDirectory(dir);
  } catch {
    // no workflows - fine
  }
  const names = entries
    .filter(([name, type]) => type === vscode.FileType.File && /\.ya?ml$/i.test(name))
    .map(([name]) => name)
    .sort();
  for (const name of names) {
    const text = await readText(vscode.Uri.joinPath(dir, name));
    if (text !== undefined) {
      workflows.push({ file: `.github/workflows/${name}`, text });
    }
  }
  return { installed, packageJson, workflows };
}

export function registerLinterDrift(
  context: vscode.ExtensionContext,
  log: (m: string) => void
): void {
  const bundled = LINTER_RELEASE.version;
  if (!bundled) {
    return; // a development build ships no stamped version to compare
  }
  const looked = new Set<string>();
  let notified = false;

  const lookAt = async (folders: readonly vscode.WorkspaceFolder[]) => {
    const found: Array<{ folder: vscode.WorkspaceFolder; drift: LinterDrift }> = [];
    for (const folder of folders) {
      const key = folder.uri.toString();
      if (looked.has(key)) {
        continue;
      }
      looked.add(key);
      const drift = driftOf(bundled, await projectFiles(folder.uri));
      if (drift) {
        log(
          `linter-drift: ${folder.name} - the project's linter is ${drift.project.spec} ` +
            `(${drift.project.file}), the editor bundles ${bundled}: findings may differ from CI`
        );
        found.push({ folder, drift });
      }
    }
    const first = found[0];
    if (!first || notified) {
      return;
    }
    const dismissed = context.workspaceState.get<string[]>(DISMISSED_KEY, []);
    if (dismissed.includes(driftKey(first.drift))) {
      return;
    }
    notified = true; // one notice per workspace and session
    const multiRoot = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
    const open = `Open ${first.drift.project.file.split("/").pop()}`;
    const never = "Don't Show Again";
    const pick = await vscode.window.showWarningMessage(
      driftMessage(first.drift, multiRoot ? first.folder.name : undefined),
      open,
      never
    );
    if (pick === never) {
      await context.workspaceState.update(DISMISSED_KEY, [
        ...dismissed,
        driftKey(first.drift),
      ]);
    } else if (pick === open) {
      await vscode.window.showTextDocument(
        vscode.Uri.joinPath(first.folder.uri, ...first.drift.project.file.split("/"))
      );
    }
  };

  /** The first ABAP document or lint config the window shows starts it. */
  const relevant = (doc: vscode.TextDocument | undefined): boolean =>
    !!doc &&
    (doc.languageId === "abap" ||
      /\.abap$/i.test(doc.fileName) ||
      /abap2ui5lint\.jsonc?$/i.test(doc.fileName));
  let started = false;
  const start = () => {
    if (started) {
      return;
    }
    started = true;
    void lookAt(vscode.workspace.workspaceFolders ?? []).catch((err) =>
      log(`linter-drift: ${String(err)}`)
    );
  };
  const maybeStart = (doc: vscode.TextDocument | undefined) => {
    if (relevant(doc)) {
      start();
    }
  };

  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((editor) => maybeStart(editor?.document)),
    vscode.workspace.onDidOpenTextDocument(maybeStart),
    vscode.workspace.onDidChangeWorkspaceFolders((e) => {
      if (started && e.added.length) {
        void lookAt(e.added).catch((err) => log(`linter-drift: ${String(err)}`));
      }
    })
  );
  if (vscode.workspace.textDocuments.some(relevant)) {
    start();
  }
}
