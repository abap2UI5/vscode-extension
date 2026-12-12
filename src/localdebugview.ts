import * as vscode from "vscode";
import { classNameOf } from "./abap";
import { isAppSource } from "./appclasses";
import { DEBUG_TYPE, LocalDebugSession, type DapMessage } from "./localdebug";
import { LocalHost } from "./localbackend";
import { runLocal, setDebugController, startDebugHost } from "./localbackendview";
import { PreviewSurface, Session } from "./session";
import { localSystem } from "./systems";

/*
 * The debugger of the "Local (transpiled)" system - its plumbing (desktop
 * only). The protocol logic is `localdebug.ts`; the host's half is the
 * browser playground's debugger (`localdebug-host.ts`).
 *
 * An inline debug adapter (`DebugAdapterInlineImplementation`): the DAP
 * messages never leave the extension host. A launch builds and starts the
 * local backend with the debugger (or reuses a running one that has it),
 * registers the session as the local backend's debug controller - so a save
 * that rebuilds keeps the debugger and re-sends the breakpoints - and, once
 * VS Code has sent the breakpoints, loads the app into the preview like F9
 * on the local profile does. Never a real system: there is no attach, and no
 * configuration names one. While the program is stopped, the auth proxy
 * holds the roundtrip open instead of giving it up after two minutes.
 */

/** The class to debug: the configuration's `class`, else the active editor's
 *  app class. */
function classToDebug(args: Record<string, unknown>): string | undefined {
  if (typeof args.class === "string" && /^[A-Za-z0-9_/]+$/.test(args.class.trim())) {
    return args.class.trim().toUpperCase();
  }
  const doc = vscode.window.activeTextEditor?.document;
  if (doc && doc.languageId === "abap" && isAppSource(doc.getText())) {
    return classNameOf(doc.getText(), doc.fileName).toUpperCase();
  }
  return undefined;
}

let active: LocalDebugSession | undefined;

class LocalDebugAdapter implements vscode.DebugAdapter {
  private readonly emitter = new vscode.EventEmitter<vscode.DebugProtocolMessage>();
  readonly onDidSendMessage = this.emitter.event;
  private readonly dap: LocalDebugSession;
  private attachedHost: LocalHost | undefined;
  private className = "";

  constructor(
    private readonly session: Session,
    private readonly provider: PreviewSurface
  ) {
    this.dap = new LocalDebugSession((m) => this.emitter.fire(m as vscode.DebugProtocolMessage), {
      launch: (args) => this.launch(args),
      configurationDone: () => this.showApp(),
      end: () => this.end(),
    });
  }

  private attach(host: LocalHost): void {
    if (this.attachedHost === host || !host.debug || host.debug.unavailable) {
      return;
    }
    this.attachedHost = host;
    void this.dap.attach(host, host.debug);
  }

  private async launch(args: Record<string, unknown>): Promise<void> {
    if (active && active !== this.dap) {
      throw new Error("a debug session of the local backend runs already - stop it first");
    }
    const className = classToDebug(args);
    if (!className) {
      throw new Error(
        'open an abap2UI5 app class in the editor, or name it in the launch configuration ("class": "ZCL_MY_APP")'
      );
    }
    this.className = className;
    active = this.dap;
    setDebugController({
      attached: (host) => this.attach(host),
      detached: (why, final) => {
        this.attachedHost = undefined;
        this.dap.detach(why, final);
      },
      event: (event) => this.dap.hostEvent(event),
    });
    this.session.proxy.setForwardHold(() => this.dap.isPaused);
    const host = await startDebugHost(this.session, className);
    if (!host) {
      this.end();
      throw new Error("the local backend did not start - see the abap2UI5 Local Backend output");
    }
    if (!host.debug || host.debug.unavailable) {
      this.end();
      throw new Error(
        `the debugger is not available: ${host.debug?.unavailable ?? "the local backend started without it"} - the app still runs with F9`
      );
    }
    this.attach(host);
  }

  private async showApp(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    const own =
      editor && editor.document.languageId === "abap" &&
      classNameOf(editor.document.getText(), editor.document.fileName).toUpperCase() === this.className
        ? editor
        : undefined;
    await runLocal(this.session, this.provider, localSystem(), this.className, own);
  }

  private end(): void {
    if (active === this.dap) {
      active = undefined;
      setDebugController(undefined);
      this.session.proxy.setForwardHold(undefined);
    }
    this.attachedHost = undefined;
  }

  handleMessage(message: vscode.DebugProtocolMessage): void {
    void this.dap.handle(message as DapMessage);
  }

  dispose(): void {
    this.end();
    this.emitter.dispose();
  }
}

/** The launch configuration "Debug App (No System)". */
function launchConfig(className?: string): vscode.DebugConfiguration {
  return {
    type: DEBUG_TYPE,
    request: "launch",
    name: "Debug App (No System)",
    ...(className ? { class: className } : {}),
  };
}

/** Registers the adapter, the configuration provider and the command. */
export function registerLocalDebug(ctx: vscode.ExtensionContext, session: Session, provider: PreviewSurface): void {
  ctx.subscriptions.push(
    vscode.debug.registerDebugAdapterDescriptorFactory(DEBUG_TYPE, {
      createDebugAdapterDescriptor: () =>
        new vscode.DebugAdapterInlineImplementation(new LocalDebugAdapter(session, provider)),
    }),
    vscode.debug.registerDebugConfigurationProvider(DEBUG_TYPE, {
      provideDebugConfigurations: () => [launchConfig()],
      resolveDebugConfiguration: (_folder, config) => {
        // F5 without a launch.json: the active editor's app
        if (!config.type && !config.request && !config.name) {
          return launchConfig(classToDebug({}));
        }
        return config;
      },
    }),
    vscode.commands.registerCommand("abap2ui5.debugLocalApp", async (className?: unknown) => {
      const name = classToDebug(typeof className === "string" ? { class: className } : {});
      if (!name) {
        void vscode.window.showWarningMessage(
          "abap2UI5: open an abap2UI5 app class to debug it on the local backend."
        );
        return;
      }
      const doc = vscode.window.activeTextEditor?.document;
      const folder = doc ? vscode.workspace.getWorkspaceFolder(doc.uri) : vscode.workspace.workspaceFolders?.[0];
      await vscode.debug.startDebugging(folder, launchConfig(name));
    })
  );
}
