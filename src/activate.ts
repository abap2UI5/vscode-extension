import * as vscode from "vscode";
import { createRequire } from "module";
import type { MainApi, MainHost } from "./mainapi";
import { registerMcp } from "./mcp";
import {
  DocumentFacts,
  isRelevantDocument,
  isRelevantFileName,
  PROBE_TIMEOUT_MS,
  RETAINED_WEBVIEW_VIEWS,
  standInsOf,
  startDecision,
  WORKSPACE_PROBE_GLOB,
} from "./relevance";

/*
 * The desktop entry (`main` in package.json): decides whether this window
 * needs the extension at all, and loads the main bundle (`dist/extension.js`)
 * when it does - at once in a window with ABAP or a view in it, later or
 * never in a window that only activated because some XML file was opened.
 * `relevance.ts` holds the decision and says why this exists.
 *
 * While the extension sleeps, VS Code still considers it activated: a
 * command, a view or a link would go nowhere. So everything the manifest
 * contributes gets a stand-in that loads the main bundle and hands over:
 *
 *   commands              load, then run the command the main bundle registered
 *   tree views            the first look at the view loads; the real provider
 *                         registers for the same id
 *   webview views, links  in flight when they arrive - passed to the main
 *                         bundle through its `MainApi`
 *   debugger, chat tools  load, then start again / invoke again
 *
 * Every stand-in is disposed BEFORE the main bundle activates, so the main
 * bundle registers everything exactly as it does in a window that never
 * slept. The one exception is the MCP provider: VS Code asks it for the
 * servers the moment it is registered, so a stand-in could only wake every
 * window or offer nothing. It is registered for real instead (`registerMcp`,
 * the stdio server - it needs nothing of the main bundle), and the main
 * bundle adopts that registration and adds the system server to it.
 *
 * The web entry has no counterpart: a web extension is one bundle.
 */

interface MainModule {
  activate(context: vscode.ExtensionContext, host?: MainHost): MainApi;
  deactivate?(): void;
}

/** What the extension exports - for the in-host test, which has no other way
 *  to see whether the window sleeps. */
export interface EntryExports {
  /** Whether the main bundle is loaded. */
  readonly awake: boolean;
  /** Why it was loaded, or why it is not. */
  readonly reason: string;
  /** The webview views a stand-in passed on and the real provider resolved. */
  readonly handedOver: readonly string[];
}

let main: MainModule | undefined;
let api: MainApi | undefined;
let sleeping: vscode.Disposable | undefined;
/** What the main bundle adopts instead of registering again. */
const host: MainHost = {};
let reason = "";
const handedOver: string[] = [];

const factsOf = (doc: vscode.TextDocument): DocumentFacts => ({
  languageId: doc.languageId,
  fileName: doc.fileName,
  scheme: doc.uri.scheme,
});

/** Loads and activates the main bundle - once. Synchronous on purpose: a
 *  window that needs the extension gets it inside `activate`, as before. */
function wake(context: vscode.ExtensionContext, why: string): MainApi {
  if (api) {
    return api;
  }
  // first, so the main bundle finds every id free
  if (sleeping) {
    sleeping.dispose();
    sleeping = undefined;
    host.wokenBy = why;
  }
  reason = why;
  // `createRequire`, not `require`: the bundler would inline a literal
  // require, and the point is a second file that is read on demand
  main ??= createRequire(__filename)("./extension.js") as MainModule;
  api = main.activate(context, host);
  return api;
}

/** Registers the stand-ins and the watches that end the sleep. */
function sleep(context: vscode.ExtensionContext): vscode.Disposable {
  const subscriptions: vscode.Disposable[] = [];
  const timers = new Set<NodeJS.Timeout>();
  const soon = (why: string) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      wake(context, why);
    }, 0);
    timers.add(timer);
  };
  const standIns = standInsOf(context.extension.packageJSON);

  for (const id of standIns.commands) {
    subscriptions.push(
      vscode.commands.registerCommand(id, (...args: unknown[]) => {
        wake(context, `the command ${id}`);
        return vscode.commands.executeCommand(id, ...args);
      })
    );
  }
  for (const id of standIns.treeViews) {
    subscriptions.push(
      vscode.window.registerTreeDataProvider<vscode.TreeItem>(id, {
        getTreeItem: (item) => item,
        getChildren: () => {
          soon(`the view ${id}`);
          return [];
        },
      })
    );
  }
  for (const id of standIns.webviewViews) {
    subscriptions.push(
      vscode.window.registerWebviewViewProvider(
        id,
        {
          resolveWebviewView: async (view, resolveContext, token) => {
            await wake(context, `the view ${id}`).resolveWebviewView(id, view, resolveContext, token);
            handedOver.push(id);
          },
        },
        RETAINED_WEBVIEW_VIEWS.has(id)
          ? { webviewOptions: { retainContextWhenHidden: true } }
          : undefined
      )
    );
  }
  subscriptions.push(
    vscode.window.registerUriHandler({
      handleUri: (uri) => wake(context, "a vscode:// link").handleUri(uri),
    })
  );
  for (const type of standIns.debugTypes) {
    subscriptions.push(
      vscode.debug.registerDebugConfigurationProvider(type, {
        // the main bundle brings the adapter and its own resolver: start
        // the same configuration again once both are there, and end this try
        resolveDebugConfiguration: (folder, config) => {
          wake(context, `a ${type} debug session`);
          void vscode.debug.startDebugging(folder, config);
          return undefined;
        },
      })
    );
  }
  const lm = (vscode as { lm?: Partial<typeof vscode.lm> }).lm;
  if (typeof lm?.registerTool === "function" && typeof lm.invokeTool === "function") {
    const { registerTool, invokeTool } = lm;
    for (const name of standIns.languageModelTools) {
      subscriptions.push(
        registerTool.call(lm, name, {
          invoke: (options, token) => {
            wake(context, `the chat tool ${name}`);
            return invokeTool.call(
              lm,
              name,
              options as vscode.LanguageModelToolInvocationOptions<object>,
              token
            );
          },
        })
      );
    }
  }

  // not a stand-in, and not disposed by the load: see the header
  host.mcp = registerMcp(context, () => undefined);

  // ---- what ends the sleep without anybody using a stand-in ----
  subscriptions.push(
    vscode.workspace.onDidOpenTextDocument((doc) => {
      if (isRelevantDocument(factsOf(doc))) {
        wake(context, "an ABAP source or a view was opened");
      }
    }),
    vscode.workspace.onDidCreateFiles((event) => {
      if (event.files.some((uri) => isRelevantFileName(uri.path))) {
        wake(context, "an ABAP source or a view was created");
      }
    }),
    vscode.workspace.onDidRenameFiles((event) => {
      if (event.files.some((file) => isRelevantFileName(file.newUri.path))) {
        wake(context, "a file was renamed to an ABAP source or a view");
      }
    })
  );

  // The workspace's content, which VS Code's `workspaceContains` events ask
  // about too - but their answer arrives as an activation, and the extension
  // is activated already.
  let probe: vscode.CancellationTokenSource | undefined;
  const search = () => {
    probe?.cancel();
    probe?.dispose();
    probe = undefined;
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (!folders.length) {
      return;
    }
    const decision = startDecision(
      vscode.workspace.textDocuments.map(factsOf),
      folders.map((folder) => folder.uri.scheme)
    );
    if (decision.decision === "load") {
      soon(decision.reason);
      return;
    }
    const mine = (probe = new vscode.CancellationTokenSource());
    const timeout = setTimeout(() => {
      timers.delete(timeout);
      if (probe === mine) {
        wake(context, "the workspace search did not answer in time");
      }
    }, PROBE_TIMEOUT_MS);
    timers.add(timeout);
    vscode.workspace.findFiles(WORKSPACE_PROBE_GLOB, undefined, 1, mine.token).then(
      (found) => {
        clearTimeout(timeout);
        timers.delete(timeout);
        if (probe === mine && found.length) {
          wake(context, "the workspace holds ABAP sources or views");
        }
      },
      () => {
        clearTimeout(timeout);
        timers.delete(timeout);
        if (probe === mine) {
          wake(context, "the workspace search failed");
        }
      }
    );
  };
  subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(search));
  search();

  return {
    dispose: () => {
      probe?.cancel();
      probe?.dispose();
      probe = undefined;
      for (const timer of timers) {
        clearTimeout(timer);
      }
      timers.clear();
      for (const subscription of subscriptions.splice(0)) {
        subscription.dispose();
      }
    },
  };
}

export function activate(context: vscode.ExtensionContext): EntryExports {
  const decision = startDecision(
    vscode.workspace.textDocuments.map(factsOf),
    (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.scheme)
  );
  if (decision.decision === "load") {
    wake(context, decision.reason);
  } else {
    reason = decision.reason;
    sleeping = sleep(context);
    // with the window, when the main bundle never came
    context.subscriptions.push({ dispose: () => sleeping?.dispose() });
  }
  return {
    get awake() {
      return api !== undefined;
    },
    get reason() {
      return reason;
    },
    get handedOver() {
      return handedOver;
    },
  };
}

export function deactivate(): void {
  sleeping?.dispose();
  sleeping = undefined;
  main?.deactivate?.();
}
