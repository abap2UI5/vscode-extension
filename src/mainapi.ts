import type * as vscode from "vscode";
import type { McpRegistration } from "./mcp";

/*
 * What the main bundle (`extension.ts`) hands back to the entry
 * (`activate.ts`) that loaded it: the two things a stand-in of a sleeping
 * extension may already hold when the main bundle arrives - a webview view
 * VS Code asked to have resolved, and a link it asked to have handled. Both
 * are in flight, so re-registering the real provider would come too late for
 * them; the entry passes them on instead.
 *
 * Types only: this module is imported by both bundles and adds nothing to
 * either.
 */
export interface MainApi {
  /** The real provider's `resolveWebviewView` for the view with this id. */
  resolveWebviewView(
    viewId: string,
    view: vscode.WebviewView,
    context: vscode.WebviewViewResolveContext,
    token: vscode.CancellationToken
  ): Thenable<void> | void;
  /** The `vscode://abap2ui5.abap2ui5/…` handler. */
  handleUri(uri: vscode.Uri): Promise<void>;
  /** Whether VS Code shows the real Development tree. The in-host test's
   *  proof that a tree registered after a sleep is alive: a tree the host
   *  lost (the stand-in's disposal took the id with it) is never told that
   *  it is visible. */
  developmentVisible(): boolean;
}

/**
 * What the entry hands the main bundle when it loads it AFTER a sleep: the
 * one registration it made for real rather than as a stand-in (`registerMcp`
 * in `mcp.ts` says why). Absent in a window that never slept - the main
 * bundle then registers everything itself.
 */
export interface MainHost {
  mcp?: McpRegistration;
  /** What ended the sleep - the main bundle's first log line says it. */
  wokenBy?: string;
}
