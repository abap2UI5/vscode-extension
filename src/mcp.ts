import * as vscode from "vscode";
import { CONFIG_SECTION } from "./settings";
import * as fs from "fs";
import * as path from "path";
import { SERVER_DIRS, checkoutHomes, serverCwd } from "./repolayout";
import { splitCommandLine } from "./commandline";

/*
 * MCP server registration: exposes the abap2UI5 MCP server
 * (https://github.com/abap2UI5/mcp-server) to every MCP client in this VS Code
 * window - Copilot agent mode, Claude Code, or any other extension speaking
 * MCP. The server gives agents the full abap2UI5 dev loop without an SAP
 * system: capability queries, static view validation, deploy, transpiled
 * build, headless run with screenshot.
 *
 * The server orchestrates sibling checkouts (abap2UI5, samples-controls,
 * samples, samples-stack, linter). Point `abap2ui5.mcp.reposRoot` at the
 * folder containing them and the matching *_HOME environment variables are
 * passed along.
 *
 * Activation: this registration does NOT need `onStartupFinished`. VS Code
 * generates an implicit `onMcpCollection:abap2ui5.mcp` activation event from
 * the `contributes.mcpServerDefinitionProviders` entry and activates the
 * extension itself whenever MCP discovery wants the provider (see
 * mcpConfiguration.ts's activationEventsGenerator in the VS Code sources) -
 * which is why the manifest lists only the language/workspaceContains events.
 */

const PROVIDER_ID = "abap2ui5.mcp";

function config() {
  return vscode.workspace.getConfiguration(CONFIG_SECTION);
}

/** Where the stdio server's command came from - part of the status report. */
export type StdioSource = "setting" | "local checkout" | "npx";

/** The command that starts the server: an explicit setting wins; a local
 *  checkout under the repos root is preferred; npx from the npm registry is
 *  the fallback. */
function resolveServerCommand(): { command: string[]; source: StdioSource } {
  const explicit = config().get<string>("mcp.command", "").trim();
  if (explicit) {
    // quotes honoured: a program path with a space in it (the normal shape
    // on Windows, and under "Application Support" on macOS) used to be split
    // into pieces that spawn could only fail on
    return { command: splitCommandLine(explicit), source: "setting" };
  }
  const root = config().get<string>("mcp.reposRoot", "").trim();
  if (root) {
    /* Every name the repository has carried, newest first - it was ai-mcp
     * before 2026-08. A hard-coded directory name here would stop finding a
     * checkout the day upstream renames, and fall back to npx without saying
     * so: the server would still start, from the network, ignoring the local
     * clone the user pointed at on purpose. */
    for (const dir of SERVER_DIRS) {
      const server = path.join(root, dir, "server.mjs");
      if (fs.existsSync(server)) {
        return { command: ["node", server], source: "local checkout" };
      }
    }
  }
  /* The published package, not `github:abap2UI5/mcp-server` - that resolved
   * to whatever main held on the day, cloned the whole repository and ran its
   * install. This is an immutable tarball of a tested release.
   *
   * Deliberately unpinned. The server's compatibility is with the CORPORA it
   * reads, not with this extension, so a version pinned here would express a
   * coupling that does not exist - and would then need a bump workflow and an
   * extension release to follow every server release. `latest` is also no
   * looser than what this line did before. */
  /* `-p … abap2ui5-mcp`, not the bare package name: from 0.2.0 on the
   * package has two bins (abap2ui5-mcp, abap2ui5-unit), and `npx <package>`
   * then stops with "could not determine executable to run" - the server
   * never started. Naming the bin works for every release. */
  return {
    command: ["npx", "--yes", "-p", "@abap2ui5/mcp-server", "abap2ui5-mcp"],
    source: "npx",
  };
}

/**
 * What the provider would resolve right now - the answer behind
 * "abap2UI5: Show MCP Status". Reads the same settings the provider reads,
 * so the report cannot drift from what a client actually gets.
 */
export function mcpStatus(): {
  stdioEnabled: boolean;
  stdioCommand: string[];
  stdioSource: StdioSource;
  /** The *_HOME variables handed to the stdio server. */
  env: Record<string, string>;
  systemEnabled: boolean;
} {
  const { command, source } = resolveServerCommand();
  return {
    stdioEnabled: config().get<boolean>("mcp.enabled", true),
    stdioCommand: command,
    stdioSource: source,
    env: serverEnv(),
    systemEnabled: config().get<boolean>("mcp.system", true),
  };
}

/** The *_HOME variables for the checkouts under `mcp.reposRoot` - what the
 *  stdio server is started with, and what "Run Unit Tests (No System)"
 *  (unittests.ts) hands the same package's runner, so both find the same
 *  clones. */
export function checkoutEnv(): Record<string, string> {
  return serverEnv();
}

function serverEnv(): Record<string, string> {
  return checkoutHomes(config().get<string>("mcp.reposRoot", ""), (dir) =>
    fs.existsSync(dir)
  );
}

/** The in-extension system server (mcpsystem.ts), when the host has one. */
export interface SystemServer {
  url(): Promise<string>;
  stop?(): void;
}

/**
 * A registration that can be given its system server later.
 *
 * The entry (`activate.ts`) registers the provider in a window where the
 * extension sleeps: the stdio server needs nothing of the main bundle, and a
 * window that offers the abap2UI5 MCP server has to be able to start it -
 * VS Code asks for the definitions the moment the provider is registered,
 * so "load the main bundle when somebody asks" would load it in every
 * window. The system server does need the main bundle (the systems, the
 * credentials, the proxy); when that is loaded it adopts this registration
 * instead of making a second one, and the clients are told the list grew.
 */
export interface McpRegistration {
  adopt(log: (m: string) => void, system: SystemServer | undefined): void;
}

export function registerMcp(
  context: vscode.ExtensionContext,
  initialLog: (m: string) => void,
  initialSystem?: SystemServer
): McpRegistration | undefined {
  let log = initialLog;
  let system = initialSystem;
  // The MCP API arrived in VS Code 1.101 - keep working (minus MCP) on older
  // builds instead of failing activation.
  if (typeof vscode.lm?.registerMcpServerDefinitionProvider !== "function") {
    log("mcp: this VS Code has no MCP server definition API - skipping");
    return undefined;
  }

  const changed = new vscode.EventEmitter<void>();
  context.subscriptions.push(
    changed,
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration(`${CONFIG_SECTION}.mcp`)) {
        // "off" has to close the listener, not merely stop advertising it: a
        // client that already holds the URL could otherwise keep calling the
        // credential-backed tools until the window closes.
        if (system?.stop && !config().get<boolean>("mcp.system", true)) {
          system.stop();
          log("mcp: system server stopped (abap2ui5.mcp.system is off)");
        }
        changed.fire();
      }
    }),
    // the server's working directory is the first workspace folder - a
    // folder added or removed may change which project it reads its
    // abap2ui5lint.jsonc from
    vscode.workspace.onDidChangeWorkspaceFolders(() => changed.fire()),
    // ...and so does trust: an untrusted workspace is not started in at all
    vscode.workspace.onDidGrantWorkspaceTrust(() => changed.fire()),
    vscode.lm.registerMcpServerDefinitionProvider(PROVIDER_ID, {
      onDidChangeMcpServerDefinitions: changed.event,
      provideMcpServerDefinitions: async () => {
        const definitions: vscode.McpServerDefinition[] = [];
        if (config().get<boolean>("mcp.enabled", true)) {
          const resolved = resolveServerCommand();
          const [command, ...args] = resolved.command;
          const stdio = new vscode.McpStdioServerDefinition(
            "abap2UI5",
            command,
            args,
            serverEnv()
          );
          // started in the open project, so a validate_view / fix_view
          // without project_dir reads THIS repository's abap2ui5lint.jsonc
          // (see serverCwd) - in a trusted workspace only: npx resolves the
          // package out of the folder it starts in
          const cwd = serverCwd(vscode.workspace.workspaceFolders, vscode.workspace.isTrusted);
          if (cwd) {
            stdio.cwd = cwd;
          }
          definitions.push(stdio);
          // the source too: a reposRoot without a server checkout falls back
          // to npx, and this line is where that becomes visible
          log(
            `mcp: providing server definition (${resolved.source}) - ` +
              `${command} ${args.join(" ")}` +
              (cwd
                ? ` in ${cwd.fsPath}`
                : vscode.workspace.isTrusted
                  ? ""
                  : " (not in the workspace folder: the workspace is not trusted)")
          );
        }
        // The system server: real-system tools, hosted by the extension
        // itself over HTTP (see mcpsystem.ts).
        if (
          system &&
          config().get<boolean>("mcp.system", true) &&
          typeof vscode.McpHttpServerDefinition === "function"
        ) {
          try {
            const url = await system.url();
            definitions.push(
              new vscode.McpHttpServerDefinition(
                "abap2UI5 System",
                vscode.Uri.parse(url)
              )
            );
            log("mcp: providing the system server definition");
          } catch (err) {
            log(`mcp: system server failed to start - ${String(err)}`);
          }
        }
        return definitions;
      },
    })
  );
  log("mcp: server definition provider registered");
  return {
    adopt: (nextLog, nextSystem) => {
      log = nextLog;
      system = nextSystem;
      log("mcp: the provider registered while the extension slept now has the system server");
      changed.fire();
    },
  };
}
