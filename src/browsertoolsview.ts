import * as vscode from "vscode";
import { classNameOf } from "./abap";
import {
  BrowserTool,
  confirmMessage,
  gitHubRepoOf,
  handOffName,
  HandOffFile,
  includeFileNames,
  inlineLink,
  linkFit,
  MAX_LINK,
  noRawMessage,
  OpenHost,
  openLimit,
  rawUrl,
  readUpTo,
  sameSource,
  srcLink,
  TOOL_NAMES,
  tooLongMessage,
  vfsRawUrl,
} from "./browsertools";
import { CONFIG_SECTION } from "./settings";

/*
 * The plumbing of "Open in Browser Playground", "Open in Layout Editor" and
 * "Copy Share Link" for both entries: the class in the active editor (and,
 * for the playground, its include files beside it), the question before the
 * source leaves the editor, the GitHub address of a class too long for a
 * link, the browser and the clipboard. What a link says is `browsertools.ts`.
 *
 * Allowed in Restricted Mode: nothing of the workspace runs, no workspace
 * setting decides where the link goes (the addresses are constants), and the
 * question is a user setting a workspace cannot turn off. What leaves is the
 * text the user is looking at, on their explicit command.
 */

const CONFIRM_SETTING = "browserTools.confirm";
const FETCH_TIMEOUT_MS = 15_000;

type Log = (line: string) => void;

export function registerBrowserTools(context: vscode.ExtensionContext, log: Log): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("abap2ui5.openInPlayground", (uri?: vscode.Uri) => openIn("playground", log, uri)),
    vscode.commands.registerCommand("abap2ui5.openInLayoutEditor", (uri?: vscode.Uri) => openIn("layout", log, uri)),
    vscode.commands.registerCommand("abap2ui5.copyShareLink", (uri?: vscode.Uri) => copyShareLink(log, uri))
  );
}

/** Where `env.openExternal` sends a link: a browser UI opens it itself, a
 *  desktop UI hands it to its OS - known only without a remote connection. */
function openHost(): OpenHost {
  if (vscode.env.uiKind === vscode.UIKind.Web) {
    return { kind: "web" };
  }
  if (vscode.env.remoteName || typeof process === "undefined") {
    return { kind: "desktop", os: "unknown" };
  }
  return { kind: "desktop", os: process.platform === "win32" ? "windows" : "other" };
}

/** The class document the command is about: the editor/explorer uri it was
 *  invoked on, else the active editor. */
async function classDocument(uri: vscode.Uri | undefined): Promise<vscode.TextDocument | undefined> {
  let doc: vscode.TextDocument | undefined;
  if (uri instanceof vscode.Uri) {
    doc = await vscode.workspace.openTextDocument(uri).then(
      (d) => d,
      () => undefined
    );
  }
  doc ??= vscode.window.activeTextEditor?.document;
  if (!doc) {
    void vscode.window.showErrorMessage("abap2UI5: open the .clas.abap file of a class first.");
    return undefined;
  }
  const isClassFile = /\.clas\.abap$/i.test(doc.uri.path);
  if (!isClassFile && !/\bclass\s+[\w/]+\s+definition\b/i.test(doc.getText())) {
    void vscode.window.showErrorMessage(
      `abap2UI5: ${doc.uri.path.split("/").pop()} is not a class - the browser tools open the .clas.abap file of a class.`
    );
    return undefined;
  }
  return doc;
}

/** The text of a file beside `doc`: an open document's (unsaved edits
 *  included), else the file's, else undefined. */
async function siblingText(doc: vscode.TextDocument, fileName: string): Promise<string | undefined> {
  if (doc.uri.scheme === "untitled" || doc.uri.scheme === "adt") {
    return undefined;
  }
  const uri = doc.uri.with({ path: doc.uri.path.replace(/[^/]*$/, fileName) });
  const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
  if (open) {
    return open.getText();
  }
  try {
    return new TextDecoder("utf-8").decode(await vscode.workspace.fs.readFile(uri));
  } catch {
    return undefined;
  }
}

/** The files that travel: the class first, then (for the playground) the
 *  include files that exist beside it. */
async function handOffFiles(tool: BrowserTool, doc: vscode.TextDocument): Promise<HandOffFile[] | string> {
  const source = doc.getText();
  if (!source.trim()) {
    return `${doc.uri.path.split("/").pop()} is empty.`;
  }
  const fileName = doc.uri.path.split("/").pop() ?? "";
  const named = handOffName(tool, fileName, classNameOf(source, fileName));
  if ("error" in named) {
    return named.error;
  }
  const files: HandOffFile[] = [{ name: named.name, source }];
  if (tool === "playground" && /\.clas\.abap$/i.test(fileName)) {
    const travelling = includeFileNames(named.name);
    const onDisk = includeFileNames(fileName);
    for (let i = 0; i < onDisk.length; i++) {
      const text = await siblingText(doc, onDisk[i]);
      if (text !== undefined && text.trim()) {
        files.push({ name: travelling[i], source: text });
      }
    }
  }
  return files;
}

/** Asks before the source goes into a public page's address, unless the
 *  user said not to. */
async function confirmSend(tool: BrowserTool, files: HandOffFile[]): Promise<boolean> {
  const config = vscode.workspace.getConfiguration(CONFIG_SECTION);
  if (config.get<boolean>(CONFIRM_SETTING, true) === false) {
    return true;
  }
  const OPEN = "Open";
  const ALWAYS = "Open, Don't Ask Again";
  const choice = await vscode.window.showWarningMessage(confirmMessage(tool, files), { modal: true }, OPEN, ALWAYS);
  if (choice === ALWAYS) {
    await config.update(CONFIRM_SETTING, false, vscode.ConfigurationTarget.Global);
  }
  return choice === OPEN || choice === ALWAYS;
}

/** The class's raw GitHub URL when GitHub serves exactly the editor's text
 *  there, else why not. Candidates: the `vscode-vfs` URI of vscode.dev, or
 *  the GitHub remotes of the Git repository the file is in, at HEAD's
 *  commit. Each is fetched and compared - that alone proves the commit is
 *  pushed, the repository public and the editor unchanged. */
function gitHubAddress(doc: vscode.TextDocument): Thenable<{ url: string } | { why: string }> {
  return vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `abap2UI5: looking for ${doc.uri.path.split("/").pop()} on GitHub…`,
    },
    () => lookUpOnGitHub(doc)
  );
}

async function lookUpOnGitHub(doc: vscode.TextDocument): Promise<{ url: string } | { why: string }> {
  const candidates: string[] = [];
  if (doc.uri.scheme === "vscode-vfs") {
    const url = vfsRawUrl(doc.uri.authority, doc.uri.path);
    if (url) {
      candidates.push(url);
    }
  } else if (doc.uri.scheme === "file") {
    candidates.push(...(await gitCandidates(doc.uri)));
  }
  if (candidates.length === 0) {
    return { why: "it is not in a Git repository with a GitHub remote" };
  }
  let why = "";
  for (const url of candidates.slice(0, 3)) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: "error" });
      if (!res.ok) {
        why = `GitHub answers ${res.status} for ${url} (a commit that is not pushed, or a private repository)`;
        continue;
      }
      const served = await readUpTo(res.body, doc.getText().length * 4 + 4096);
      if (served !== undefined && sameSource(served, doc.getText())) {
        return { url };
      }
      why = `the class on GitHub (${url}) is not the one in the editor - save, commit and push it first`;
    } catch (err) {
      why = `GitHub could not be reached (${err instanceof Error ? err.message : String(err)})`;
    }
  }
  return { why };
}

interface GitRepository {
  rootUri: vscode.Uri;
  state: {
    HEAD?: { commit?: string; upstream?: { remote: string } };
    remotes: { name: string; fetchUrl?: string; pushUrl?: string }[];
  };
}

/** Raw URLs of `uri` at HEAD's commit, one per GitHub remote - the
 *  upstream's first, then `origin`. Through the built-in Git extension's
 *  API; none where it is absent or disabled. */
async function gitCandidates(uri: vscode.Uri): Promise<string[]> {
  try {
    const ext = vscode.extensions.getExtension<{ getAPI(version: 1): { getRepository(uri: vscode.Uri): GitRepository | null } }>(
      "vscode.git"
    );
    if (!ext) {
      return [];
    }
    const api = (ext.isActive ? ext.exports : await ext.activate()).getAPI(1);
    const repo = api.getRepository(uri);
    const commit = repo?.state.HEAD?.commit;
    if (!repo || !commit) {
      return [];
    }
    const root = repo.rootUri.path.replace(/\/+$/, "");
    if (!uri.path.startsWith(`${root}/`)) {
      return [];
    }
    const path = uri.path.slice(root.length + 1);
    const upstream = repo.state.HEAD?.upstream?.remote;
    const remotes = [...repo.state.remotes].sort(
      (a, b) => rank(a.name, upstream) - rank(b.name, upstream)
    );
    const urls: string[] = [];
    for (const remote of remotes) {
      const gh = gitHubRepoOf(remote.fetchUrl ?? remote.pushUrl ?? "");
      const url = gh && rawUrl(gh.owner, gh.repo, commit, path);
      if (url && !urls.includes(url)) {
        urls.push(url);
      }
    }
    return urls;
  } catch {
    return [];
  }
}

const rank = (name: string, upstream: string | undefined) => (name === upstream ? 0 : name === "origin" ? 1 : 2);

async function openLink(url: string): Promise<boolean> {
  // a Uri, as the API takes it - see survivesOpenExternal for why every
  // link written here is safe to pass that way
  return vscode.env.openExternal(vscode.Uri.parse(url));
}

async function openIn(tool: BrowserTool, log: Log, uri?: vscode.Uri): Promise<void> {
  const doc = await classDocument(uri);
  if (!doc) {
    return;
  }
  const files = await handOffFiles(tool, doc);
  if (typeof files === "string") {
    void vscode.window.showErrorMessage(`abap2UI5: ${files}`);
    return;
  }
  const name = files[0].name;
  const link = await inlineLink(tool, files);
  const host = openHost();
  const fit = linkFit(link.length, host);
  if (fit === "open") {
    if (!(await confirmSend(tool, files))) {
      return;
    }
    log(`browser tools: ${name} (${files.length} file(s)) opened in the ${TOOL_NAMES[tool]}, ${link.length} characters`);
    await openLink(link);
    return;
  }
  if (fit === "copy-only") {
    const OPEN = "Open Anyway";
    const COPY = "Copy Link";
    const choice = await vscode.window.showWarningMessage(
      `The link to ${name} is ${link.length.toLocaleString("en-US")} characters. Windows may refuse to hand a link over ` +
        `${openLimit(host).toLocaleString("en-US")} characters to the browser` +
        (host.kind === "desktop" && host.os === "unknown" ? " (behind a remote connection the extension cannot tell which system opens it)" : "") +
        ` - open it anyway, or copy it to paste into the browser's address bar.`,
      { modal: true },
      OPEN,
      COPY
    );
    if (choice === OPEN) {
      if (await confirmSend(tool, files)) {
        log(`browser tools: ${name} (${files.length} file(s)) opened in the ${TOOL_NAMES[tool]}, ${link.length} characters`);
        await openLink(link);
      }
    } else if (choice === COPY) {
      await vscode.env.clipboard.writeText(link);
      log(`browser tools: link to ${name} for the ${TOOL_NAMES[tool]} copied, ${link.length} characters`);
      void vscode.window.showInformationMessage(`abap2UI5: the link is in the clipboard - paste it into the browser's address bar.`);
    }
    return;
  }
  const address = await gitHubAddress(doc);
  const fromGitHub = "url" in address ? srcLink(tool, address.url) : undefined;
  if (!fromGitHub) {
    const why = "why" in address ? address.why : "its GitHub address has characters a link cannot carry";
    log(`browser tools: ${name} not opened - ${link.length} characters, ${why}`);
    void vscode.window.showErrorMessage(`abap2UI5: ${noRawMessage(name, link.length, why)}`);
    return;
  }
  // No privacy question here: GitHub serves this text to anybody already.
  const GITHUB = "Open from GitHub";
  const choice = await vscode.window.showInformationMessage(
    `${tooLongMessage(name, link.length)} GitHub has it exactly as it is in the editor - open it from there? ` +
      `The ${TOOL_NAMES[tool]} fetches ${"url" in address ? address.url : "it"}.`,
    { modal: true },
    GITHUB
  );
  if (choice === GITHUB) {
    log(`browser tools: ${name} opened in the ${TOOL_NAMES[tool]} from ${fromGitHub}`);
    await openLink(fromGitHub);
  }
}

async function copyShareLink(log: Log, uri?: vscode.Uri): Promise<void> {
  const doc = await classDocument(uri);
  if (!doc) {
    return;
  }
  const files = await handOffFiles("playground", doc);
  if (typeof files === "string") {
    void vscode.window.showErrorMessage(`abap2UI5: ${files}`);
    return;
  }
  const name = files[0].name;
  const link = await inlineLink("playground", files);
  if (link.length <= MAX_LINK) {
    await vscode.env.clipboard.writeText(link);
    log(`browser tools: share link to ${name} (${files.length} file(s)) copied, ${link.length} characters`);
    void vscode.window.showInformationMessage(
      `abap2UI5: share link copied - it opens ${files.length === 1 ? name : `${name} and its includes`} in the Browser Playground, ` +
        `with the source in the link itself (${link.length.toLocaleString("en-US")} characters). Whoever has the link can read the code.`
    );
    return;
  }
  const address = await gitHubAddress(doc);
  const fromGitHub = "url" in address ? srcLink("playground", address.url) : undefined;
  if (!fromGitHub) {
    const why = "why" in address ? address.why : "its GitHub address has characters a link cannot carry";
    log(`browser tools: no share link to ${name} - ${link.length} characters, ${why}`);
    void vscode.window.showErrorMessage(`abap2UI5: ${noRawMessage(name, link.length, why)}`);
    return;
  }
  await vscode.env.clipboard.writeText(fromGitHub);
  log(`browser tools: share link to ${name} copied as its GitHub address`);
  void vscode.window.showInformationMessage(
    `abap2UI5: ${tooLongMessage(name, link.length)} Copied a link that opens it from GitHub instead, where it is exactly as in the editor.`
  );
}
