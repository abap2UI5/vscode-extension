/*
 * `vscode`-free: is this window one the extension has anything to do in?
 *
 * `onLanguage:xml` activates the extension for ANY XML file - a pom.xml, an
 * Android layout, a .csproj - and there is no narrower activation event for
 * "a UI5 view". Activation used to mean the whole bundle (about 1 MB parsed),
 * the session's channels and status item, the watchers and every provider,
 * in a window that never sees an ABAP class or a view.
 *
 * So the extension has a small entry (`activate.ts`) that asks this module
 * first. A window with something of abap2UI5's in it loads the main bundle at
 * once, exactly as before. A window whose only reason to activate was a plain
 * XML file sleeps: `activate.ts` registers stand-ins for what the manifest
 * contributes (`standInsOf`) and loads the main bundle the moment one of them
 * is used, a relevant document opens, or the workspace turns out to hold
 * ABAP after all.
 *
 * The decision errs on the side of loading: every case this module is not
 * sure about is "load", which is the behaviour the extension always had.
 */

/** What the decision needs to know of an open document. */
export interface DocumentFacts {
  languageId: string;
  fileName: string;
  scheme: string;
}

const VIEW_XML_RE = /\.(view|fragment)\.xml$/i;

/** The glob the sleeping extension searches the workspace with - the three
 *  `workspaceContains:` activation events of the manifest as one pattern
 *  (`relevance.test.ts` holds the two together). */
export const WORKSPACE_PROBE_GLOB = "**/*.{clas.abap,view.xml,fragment.xml}";

/** How long that search may take before the extension stops waiting and
 *  loads. VS Code's own `workspaceContains` activates on a search that times
 *  out as well; a workspace too large to answer is not proof of "no ABAP". */
export const PROBE_TIMEOUT_MS = 5000;

/** The webview views that keep their context while hidden - the stand-in
 *  registers with the same option the real provider does, because the option
 *  belongs to the registration the view is created under. */
export const RETAINED_WEBVIEW_VIEWS: ReadonlySet<string> = new Set(["abap2ui5.preview"]);

/** A file name the extension works on: any ABAP source, a raw view, a fragment. */
export function isRelevantFileName(fileName: string): boolean {
  return /\.abap$/i.test(fileName) || VIEW_XML_RE.test(fileName);
}

/** A document the extension works on - by language, by name, or because it
 *  comes from a system through ADT (`adt:`, the ABAP remote filesystem). */
export function isRelevantDocument(doc: DocumentFacts): boolean {
  return doc.languageId === "abap" || doc.scheme === "adt" || isRelevantFileName(doc.fileName);
}

/** An XML document that is none of the extension's business. */
export function isPlainXml(doc: DocumentFacts): boolean {
  return doc.languageId === "xml" && !isRelevantDocument(doc);
}

/** The folder schemes the workspace search is trusted to answer for quickly
 *  and completely. Anything else - `adt:` (a search would go to the system),
 *  a virtual file system - loads without asking. */
const SEARCHABLE_SCHEMES: ReadonlySet<string> = new Set(["file", "vscode-remote"]);

export interface StartDecision {
  /** `load`: the main bundle now. `sleep`: stand-ins, and the probe when there
   *  are folders to search. */
  decision: "load" | "sleep";
  /** For the log line the main bundle writes when it is loaded later. */
  reason: string;
}

/**
 * What the entry does at activation.
 *
 * VS Code does not say WHICH activation event fired, so the one case worth
 * sleeping for is recognised by what it leaves behind: a plain XML document
 * is open and nothing relevant is. Without an XML document the trigger was
 * something else - a command, a view, a link, an MCP client, the workspace's
 * content - and all of those load, as they always did.
 */
export function startDecision(
  documents: readonly DocumentFacts[],
  folderSchemes: readonly string[]
): StartDecision {
  if (documents.some(isRelevantDocument)) {
    return { decision: "load", reason: "an ABAP source or a view is open" };
  }
  if (!documents.some(isPlainXml)) {
    return { decision: "load", reason: "not started by an XML file" };
  }
  const foreign = folderSchemes.find((scheme) => !SEARCHABLE_SCHEMES.has(scheme));
  if (foreign !== undefined) {
    return { decision: "load", reason: `a workspace folder on ${foreign}: cannot be searched cheaply` };
  }
  return { decision: "sleep", reason: "only plain XML is open" };
}

/** What the manifest contributes that needs something registered for it. */
export interface StandIns {
  commands: string[];
  treeViews: string[];
  webviewViews: string[];
  debugTypes: string[];
  languageModelTools: string[];
}

interface ManifestShape {
  contributes?: {
    commands?: Array<{ command?: unknown }>;
    views?: Record<string, Array<{ id?: unknown; type?: unknown }>>;
    debuggers?: Array<{ type?: unknown }>;
    languageModelTools?: Array<{ name?: unknown }>;
  };
}

const strings = (values: unknown[]): string[] =>
  values.filter((value): value is string => typeof value === "string" && value !== "");

/**
 * The stand-ins a sleeping extension owes the host, read off the manifest -
 * never a second list: a command, a view or a tool added to `package.json`
 * is covered without an edit here.
 */
export function standInsOf(manifest: unknown): StandIns {
  const contributes = (manifest as ManifestShape | undefined)?.contributes ?? {};
  const views = Object.values(contributes.views ?? {}).flat();
  return {
    commands: strings((contributes.commands ?? []).map((entry) => entry.command)),
    treeViews: strings(views.filter((view) => view.type !== "webview").map((view) => view.id)),
    webviewViews: strings(views.filter((view) => view.type === "webview").map((view) => view.id)),
    debugTypes: strings((contributes.debuggers ?? []).map((entry) => entry.type)),
    languageModelTools: strings((contributes.languageModelTools ?? []).map((entry) => entry.name)),
  };
}
