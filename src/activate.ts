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
 * slept - and the disposal is AWAITED. VS Code before 1.110 disposes a tree
 * provider asynchronously and then forgets whatever is registered under
 * its id: a main bundle that created its tree views in the same tick lost
 * all four of them (`NoTreeViewError` on every request, empty views until
 * the window was reloaded). So a wake out of a sleep is asynchronous, and
 * every stand-in waits for it. The one exception is the MCP provider: VS Code asks it for the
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
  /** Whether VS Code shows the main bundle's Development tree. */
  readonly developmentVisible: boolean;
}

let main: MainModule | undefined;
let api: MainApi | undefined;
/** The stand-ins of a sleeping window. Disposing them answers when every
 *  registration is really gone (see the header). */
interface StandIns {
  dispose(): Promise<void>;
}
let sleeping: StandIns | undefined;
/** The wake in flight - every caller gets the same one. */
let waking: Promise<MainApi> | undefined;
/** What the main bundle adopts instead of registering again. */
const host: MainHost = {};
let reason = "";
const handedOver: string[] = [];

const factsOf = (doc: vscode.TextDocument): DocumentFacts => ({
  languageId: doc.languageId,
  fileName: doc.fileName,
  scheme: doc.uri.scheme,
});

/** Loads and activates the main bundle - once. Synchronous: a window that
 *  needs the extension from the start gets it inside `activate`, as before. */
function load(context: vscode.ExtensionContext, why: string): MainApi {
  if (api) {
    return api;
  }
  reason = why;
  // `createRequire`, not `require`: the bundler would inline a literal
  // require, and the point is a second file that is read on demand
  main ??= createRequire(__filename)("./extension.js") as MainModule;
  api = main.activate(context, host);
  return api;
}

/** Ends the sleep: the stand-ins go - all the way, see the header - and
 *  then the main bundle loads and finds every id free. */
function wake(context: vscode.ExtensionContext, why: string): Promise<MainApi> {
  if (api) {
    return Promise.resolve(api);
  }
  waking ??= (async () => {
    const standIns = sleeping;
    sleeping = undefined;
    if (standIns) {
      host.wokenBy = why;
      await standIns.dispose();
    }
    return load(context, why);
  })();
  return waking;
}

/** `wake` for a caller that has nothing to wait for - an event, a timer. */
function rouse(context: vscode.ExtensionContext, why: string): void {
  wake(context, why).then(undefined, (err) => {
    console.error(`abap2UI5: the extension could not be loaded (${why})`, err);
  });
}

/** Registers the stand-ins and the watches that end the sleep. */
function sleep(context: vscode.ExtensionContext): StandIns {
  const subscriptions: vscode.Disposable[] = [];
  const timers = new Set<NodeJS.Timeout>();
  const soon = (why: string) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      rouse(context, why);
    }, 0);
    timers.add(timer);
  };
  const standIns = standInsOf(context.extension.packageJSON);

  for (const id of standIns.commands) {
    subscriptions.push(
      vscode.commands.registerCommand(id, async (...args: unknown[]) => {
        await wake(context, `the command ${id}`);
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
            const loaded = await wake(context, `the view ${id}`);
            await loaded.resolveWebviewView(id, view, resolveContext, token);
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
      handleUri: async (uri) => (await wake(context, "a vscode:// link")).handleUri(uri),
    })
  );
  for (const type of standIns.debugTypes) {
    subscriptions.push(
      vscode.debug.registerDebugConfigurationProvider(type, {
        // the main bundle brings the adapter and its own resolver: start
        // the same configuration again once both are there, and end this try
        resolveDebugConfiguration: async (folder, config) => {
          await wake(context, `a ${type} debug session`);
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
          invoke: async (options, token) => {
            await wake(context, `the chat tool ${name}`);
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
        rouse(context, "an ABAP source or a view was opened");
      }
    }),
    vscode.workspace.onDidCreateFiles((event) => {
      if (event.files.some((uri) => isRelevantFileName(uri.path))) {
        rouse(context, "an ABAP source or a view was created");
      }
    }),
    vscode.workspace.onDidRenameFiles((event) => {
      if (event.files.some((file) => isRelevantFileName(file.newUri.path))) {
        rouse(context, "a file was renamed to an ABAP source or a view");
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
        rouse(context, "the workspace search did not answer in time");
      }
    }, PROBE_TIMEOUT_MS);
    timers.add(timeout);
    vscode.workspace.findFiles(WORKSPACE_PROBE_GLOB, undefined, 1, mine.token).then(
      (found) => {
        clearTimeout(timeout);
        timers.delete(timeout);
        if (probe === mine && found.length) {
          rouse(context, "the workspace holds ABAP sources or views");
        }
      },
      () => {
        clearTimeout(timeout);
        timers.delete(timeout);
        if (probe === mine) {
          rouse(context, "the workspace search failed");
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
      // A tree provider's `dispose` returns a promise in VS Code (an async
      // function behind a `Disposable`): it resolves once the registration
      // is gone. Anything else returns nothing, which waits for nothing.
      const gone = subscriptions.splice(0).map((subscription) => subscription.dispose() as unknown);
      // settled, not all: a registration that failed is gone as well
      return Promise.allSettled(gone).then(() => undefined);
    },
  };
}

export function activate(context: vscode.ExtensionContext): EntryExports {
  const decision = startDecision(
    vscode.workspace.textDocuments.map(factsOf),
    (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.scheme)
  );
  if (decision.decision === "load") {
    load(context, decision.reason);
  } else {
    reason = decision.reason;
    sleeping = sleep(context);
    // with the window, when the main bundle never came
    context.subscriptions.push({ dispose: () => void sleeping?.dispose() });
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
    get developmentVisible() {
      return api?.developmentVisible() ?? false;
    },
  };
}

export function deactivate(): void {
  void sleeping?.dispose();
  sleeping = undefined;
  main?.deactivate?.();
}
