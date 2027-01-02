import * as fs from "fs";
import * as http from "http";
import * as vscode from "vscode";
import { randomBytes } from "crypto";
import { describe, severityOf } from "@abap2ui5/linter/findings";
import type { PropertyFinding } from "@abap2ui5/linter/properties";
import {
  authorizeMcpRequest,
  handleMcpBatch,
  McpTool,
  textResult,
  writeAnswer,
} from "./mcprpc";
import { searchClassRefs, searchClasses } from "./appsearch";
import {
  CONFIRM_ACTIONS_KEY,
  confirmDetail,
  confirmSummary,
  createAgentAppTools,
  ENABLE_APP_TOOLS_KEY,
  PROBE_CLASS,
  runAppTarget,
  type AgentSystem,
  type ConfirmAnswer,
  type ConfirmRequest,
} from "./agentapps";
import { createAgentLoopTools, type AgentLoopDeps } from "./agentloop";
import { snapshot } from "./snapshot";
import { isLoopbackHost, type SapProxy } from "./proxy";
import { runGate, VIEW_XML_RE } from "./gate";
import { workspaceClassIndex } from "./classindexfeed";
import { originOf, sapClientOf, withParams } from "./urls";
import { CONFIG_SECTION } from "./settings";
import { checkSettings } from "./checktarget";
import { optionsFromSettings } from "./configcore";

/*
 * The abap2UI5 SYSTEM MCP server - real-system tools for AI agents.
 *
 * The MCP server the extension already registers gives agents the dev
 * loop WITHOUT a system (sandbox deploy, transpiled run). This one is the
 * other half: it lives inside the extension, so it holds what only the
 * extension has - the configured systems, the stored credentials and the
 * auth proxy - and lets an agent search classes on the system and run an
 * app against it, screenshot included, or operate it semantically through
 * the abap2UI5 JSON protocol (the app_* tools, agentapps.ts - gated by
 * `abap2ui5.agent.enableAppTools`, and every acting step confirmed by the
 * user while `abap2ui5.agent.confirmActions` is on) - and hear back what
 * happened to the code it wrote: the activation result, a push of class
 * files with activation (`abap2ui5.agent.enablePush`), and the workspace's
 * unit tests (agentloop.ts).
 *
 * Hosted over plain streamable HTTP on 127.0.0.1 with a random path token,
 * and registered through the same MCP definition provider as it.
 */

export interface SystemMcpDeps {
  /** The configured launch systems, no prompting. */
  listSystems(): {
    active?: string;
    systems: Array<{ name: string; host: string; role?: string }>;
  };
  /**
   * The connect flow F9 uses: pick/keep the system, ensure credentials,
   * start the proxy. May prompt the user; undefined when they back out.
   */
  connect(): Promise<{ sapClient?: string } | undefined>;
  proxy: SapProxy;
  /** Launch URL of a class through the running proxy. */
  frameUrlFor(className: string): string | undefined;
  /** Headless screenshot of a URL; resolves to the PNG path. */
  screenshot(
    className: string,
    url: string,
    viewport?: { width: number; height: number }
  ): Promise<string | undefined>;
  /** The most recent proxy traffic-log lines, oldest first - when the host
   *  keeps them. Without it the `get_traffic` tool is not offered. */
  recentTraffic?(): string[];
  /** The active system with its EXTERNAL launch URL per class - when the
   *  host has one. Without it the app_* tools are not offered. */
  activeSystem?(): AgentSystem | undefined;
  /** The agent's back channel - activation results, push and activate,
   *  the workspace's unit tests (agentloop.ts). Without it those three
   *  tools are not offered. */
  agentLoop?: AgentLoopDeps;
  log: (m: string) => void;
}

const findingLine = (f: PropertyFinding): string =>
  `${f.severity ?? severityOf(f)} ${f.type}` +
  (typeof f.line === "number" ? ` line ${f.line}` : "") +
  `: ${f.message ?? describe(f)}`;

/**
 * One interactive connect at a time, shared by every caller.
 *
 * Tool calls run concurrently - a batch is dispatched with `Promise.all`, and
 * separate POSTs are served in parallel anyway - so two `search_apps` calls
 * arriving together each ran `deps.connect( )`, and each of those may open a
 * QuickPick or a credential prompt. VS Code dismisses the first prompt when
 * the second opens, so BOTH calls came back with "the user cancelled the
 * system/credential picker" while the user cancelled nothing.
 *
 * The memoization lives here rather than in `makeConnectSystem` (launch.ts):
 * this is the only caller that can have two flows in flight at once, and the
 * F9 path must keep its own semantics.
 */
function shareConnect(
  connect: SystemMcpDeps["connect"]
): SystemMcpDeps["connect"] {
  let inFlight: ReturnType<SystemMcpDeps["connect"]> | undefined;
  return () => {
    if (!inFlight) {
      // cleared on settle, not kept: the next call must be able to prompt
      // again after the user backed out or the credentials changed
      const shared: ReturnType<SystemMcpDeps["connect"]> = connect().finally(
        () => {
          if (inFlight === shared) {
            inFlight = undefined;
          }
        }
      );
      inFlight = shared;
    }
    return inFlight;
  };
}

/**
 * The question agentapps.ts puts before an acting step: a modal, because the
 * step waits for it and a notification in the corner is missed. Closing the
 * dialog (Escape, its Cancel) is a no. A modal cannot be taken down again,
 * so one answered after the tool gave up (`request.signal`) is told that
 * its answer no longer counted - nothing is sent for it.
 */
async function confirmAgentStep(request: ConfirmRequest): Promise<ConfirmAnswer> {
  const allow = "Allow";
  const allowSession = "Allow for This Session";
  const deny = "Deny";
  const summary = confirmSummary(request);
  const choice = await vscode.window.showWarningMessage(
    `abap2UI5: an AI agent wants to ${summary}.`,
    {
      modal: true,
      detail:
        `${confirmDetail(request)}\n\n"${allowSession}" stops the questions for ` +
        `${request.className} on '${request.system}' until this window closes.`,
    },
    allow,
    allowSession,
    deny
  );
  if (request.signal.aborted) {
    if (choice === allow || choice === allowSession) {
      void vscode.window.showInformationMessage(
        `abap2UI5: the confirmation had already timed out - the agent was told you declined, ` +
          `and nothing was sent (${summary}).`
      );
    }
    return "deny";
  }
  return choice === allow ? "allow" : choice === allowSession ? "allow-session" : "deny";
}

function buildTools(deps: SystemMcpDeps): McpTool[] {
  // every tool that may prompt goes through the shared flow, not deps.connect
  const connectFlow = shareConnect(() => deps.connect());
  /* The connect flow restarts the proxy's credentials, and that resets its
   * breaker after a rejected logon - so an agent that retries `search_apps`
   * or `run_app_on_system` on a wrong password re-sent it to the system once
   * per call, up to the lockout. The app_* tools skip the flow while the
   * proxy already forwards to the active system (`served` in agentapps.ts);
   * these two now do the same, and the breaker holds until the user acts. */
  const connect = async (): Promise<{ sapClient?: string } | undefined> => {
    const active = deps.activeSystem?.();
    if (active && deps.proxy.isRunning) {
      const launchUrl = active.launchUrlFor(PROBE_CLASS);
      const origin = originOf(launchUrl);
      if (origin && deps.proxy.systemOrigin === origin) {
        return { sapClient: sapClientOf(launchUrl) };
      }
    }
    return connectFlow();
  };
  const tools: McpTool[] = [
    {
      name: "list_systems",
      description:
        "Lists the abap2UI5 launch systems configured in this VS Code " +
        "window, and which one is active. No system contact.",
      inputSchema: { type: "object", properties: {} },
      handler: async () => {
        const { active, systems } = deps.listSystems();
        if (!systems.length) {
          return textResult(
            "No systems configured. The user adds one with the command " +
              '"abap2UI5: Select System" or the abap2ui5.systems setting.'
          );
        }
        return textResult(
          systems
            .map(
              (s) =>
                `${s.name === active ? "* " : "  "}${s.name}  (${s.host})` +
                (s.role ? `  [${s.role}]` : "")
            )
            .join("\n") +
            "\n\n* = active system" +
            (systems.some((s) => s.role === "production")
              ? "\n[production] = nothing is started, operated or pushed there: " +
                "run_app_on_system, app_start, app_act and push_and_activate are refused"
              : "")
        );
      },
    },
    {
      name: "search_apps",
      description:
        "Searches class names on the active SAP system (ADT quick search). " +
        "Use it to find abap2UI5 app classes to run. May ask the user for " +
        "credentials on first contact.",
      inputSchema: {
        type: "object",
        properties: {
          query: {
            type: "string",
            description: "Start of the class name, e.g. 'z2ui5' or 'zcl_travel'; `*` stands for any characters ('*travel').",
          },
        },
        required: ["query"],
      },
      handler: async (args) => {
        // required + `type: string` are the schema's, and the core validates
        // them before this runs; the length floor is this tool's own
        const query = String(args.query).trim();
        if (query.length < 2) {
          return textResult("query needs at least 2 characters", true);
        }
        const connection = await connect();
        if (!connection) {
          return textResult(
            "the user cancelled the system/credential picker",
            true
          );
        }
        const names = await searchClasses(deps.proxy, query, connection.sapClient);
        // the count up front, so a capped answer is tellable from a full one
        return textResult(
          names.length
            ? `${names.length} class${names.length === 1 ? "" : "es"} ` +
                `matching "${query}":\n${names.join("\n")}`
            : `no class matching "${query}" on the system`
        );
      },
    },
    {
      /* NOT `run_app`: the abap2UI5 MCP server (mcp-server) registers a tool of
       * that name in the same window, and it means something else - a build
       * of the transpiled sandbox, no system involved. Two tools with one
       * name and two semantics is a coin toss for the agent, so this one says
       * which of the two it is. */
      name: "run_app_on_system",
      description:
        "Runs an abap2UI5 app class on the active SAP system (through the " +
        "extension's auth proxy) in headless Chromium and returns a " +
        "screenshot of what it renders. The real-system counterpart of the " +
        "abap2UI5 server's sandbox `run_app`. Loading the app runs its " +
        "start code on the system, so it is refused on a system marked as " +
        "production. The optional `viewport` renders at a device width " +
        "(desktop is the default).",
      inputSchema: {
        type: "object",
        properties: {
          class: {
            type: "string",
            description: "The app class name, e.g. ZCL_MY_APP.",
          },
          theme: {
            type: "string",
            description:
              "Optional UI5 theme to render in, e.g. sap_horizon_dark.",
          },
          viewport: {
            type: "string",
            enum: ["desktop", "tablet", "phone"],
            description:
              "Optional viewport to render in: desktop (1280x900, the " +
              "default), tablet (834x1112) or phone (414x896).",
          },
        },
        required: ["class"],
      },
      handler: async (args) => {
        // the class name's shape and the production refusal - before and
        // after the connect flow (runAppTarget)
        const target = await runAppTarget(args.class, {
          activeSystem: deps.activeSystem?.bind(deps),
          connect,
          log: deps.log,
        });
        if ("refusal" in target) {
          return textResult(target.refusal, true);
        }
        const className = target.className;
        const theme = String(args.theme ?? "").trim();
        let url = deps.frameUrlFor(className);
        if (!url) {
          return textResult("could not build a launch URL - is a system configured?", true);
        }
        if (theme) {
          url = withParams(url, { "sap-ui-theme": theme });
        }
        const viewports: Record<string, { width: number; height: number }> = {
          desktop: { width: 1280, height: 900 },
          tablet: { width: 834, height: 1112 },
          phone: { width: 414, height: 896 },
        };
        const viewportKey = String(args.viewport ?? "desktop");
        const viewport = viewports[viewportKey];
        if (!viewport) {
          // Unreachable while the schema's enum and this map agree - the core
          // refuses anything else with -32602 first. Kept as the last resort
          // for an enum entry added without a size: rendering at the wrong
          // width silently reads as the app's fault.
          return textResult(
            `unknown viewport "${viewportKey}" - use desktop, tablet or phone`,
            true
          );
        }
        const file = await deps.screenshot(className, url, viewport);
        if (!file) {
          return textResult(
            "screenshot failed - likely the render gate's Chromium is not " +
              'installed yet (command "abap2UI5: Install Render Gate")',
            true
          );
        }
        // async: a full-page PNG read and base64-encoded synchronously
        // stalls the extension host for as long as it takes
        const png = (await fs.promises.readFile(file)).toString("base64");
        return {
          content: [
            {
              type: "text",
              text: `${className} rendered on the active system (${file})`,
            },
            { type: "image", data: png, mimeType: "image/png" },
          ],
        };
      },
    },
    {
      /* Distinct from the stdio server's validation tools on purpose - this
       * one takes SOURCE, not a workspace file, and judges by the editor's
       * settings. */
      name: "check_view_source",
      description:
        "Checks abap2UI5 view source without a system: the bundled property " +
        "gate (the same rules as the editor's static view check) over an " +
        "ABAP app class building views with z2ui5_cl_ui5_view_builder, or a " +
        "*.view.xml. Judged by the VS Code settings (UI5 floor, " +
        "distribution, allow list); a repository's abap2ui5lint.jsonc is " +
        "not read here.",
      inputSchema: {
        type: "object",
        properties: {
          source: {
            type: "string",
            description: "The complete ABAP class or XML view source.",
          },
          filename: {
            type: "string",
            description:
              "Optional file name, e.g. zcl_app.clas.abap or main.view.xml " +
              "- decides whether the source is read as ABAP or XML.",
          },
        },
        required: ["source"],
      },
      handler: async (args) => {
        const source = String(args.source);
        if (!source.trim()) {
          return textResult("source is required", true);
        }
        const filename = String(args.filename ?? "").trim() || "source.clas.abap";
        const isXml = VIEW_XML_RE.test(filename) || /^\s*</.test(source);
        // the settings with the active system's profile over them, as the
        // editor's check reads them (checktarget.ts)
        const gate = runGate(source, filename, isXml, {
          ...optionsFromSettings(checkSettings()),
          // judged against the window's other classes, as the editor is
          classIndex: isXml ? undefined : workspaceClassIndex(),
        });
        if (gate.nothingChecked) {
          return textResult(`nothing checked - ${gate.nothingChecked}`);
        }
        if (!gate.findings.length) {
          return textResult(`no findings${gate.helperNote}`);
        }
        // a summary line first, so the caller can branch on the counts
        // without parsing every finding
        const counts = new Map<string, number>();
        for (const f of gate.findings) {
          const severity = f.severity ?? severityOf(f);
          counts.set(severity, (counts.get(severity) ?? 0) + 1);
        }
        const breakdown = ["error", "warning", "hint"]
          .filter((severity) => counts.has(severity))
          .map((severity) => {
            const n = counts.get(severity)!;
            return `${n} ${severity}${n === 1 ? "" : "s"}`;
          })
          .join(", ");
        const total = gate.findings.length;
        return textResult(
          `${total} finding${total === 1 ? "" : "s"} (${breakdown})\n` +
            gate.findings.map(findingLine).join("\n")
        );
      },
    },
  ];
  if (deps.recentTraffic) {
    const recentTraffic = deps.recentTraffic.bind(deps);
    tools.push({
      name: "get_traffic",
      description:
        "Returns the extension's recent proxy traffic log - every request " +
        "the embedded app made through the auth proxy, with status and " +
        "roundtrip time. Use it to diagnose a run_app_on_system that " +
        "rendered blank or failed.",
      inputSchema: { type: "object", properties: {} },
      handler: async () => {
        const lines = recentTraffic();
        return textResult(
          lines.length
            ? lines.join("\n")
            : "no traffic recorded yet - run an app first"
        );
      },
    });
  }
  if (deps.activeSystem) {
    const activeSystem = deps.activeSystem.bind(deps);
    tools.push(
      ...createAgentAppTools({
        // read per call: turning the setting off stops the next call, with
        // no server restart (the tools stay listed - see DISABLED_MESSAGE)
        enabled: () =>
          vscode.workspace
            .getConfiguration(CONFIG_SECTION)
            .get<boolean>(ENABLE_APP_TOOLS_KEY, false) === true,
        // read per call as well; anything but an explicit `false` asks
        confirmActions: () =>
          vscode.workspace
            .getConfiguration(CONFIG_SECTION)
            .get<boolean>(CONFIRM_ACTIONS_KEY, true) !== false,
        confirm: confirmAgentStep,
        activeSystem,
        systemNames: () => deps.listSystems().systems.map((s) => s.name),
        connect,
        // only while the proxy forwards to THAT system: after a system switch
        // without a connect it still points at the previous one
        proxyBase: (origin) =>
          deps.proxy.isRunning && deps.proxy.systemOrigin === origin
            ? deps.proxy.origin
            : undefined,
        searchClasses: (query, sapClient) =>
          searchClassRefs(deps.proxy, query, sapClient),
        metadata: snapshot,
        log: deps.log,
      })
    );
  }
  if (deps.agentLoop) {
    tools.push(...createAgentLoopTools(deps.agentLoop));
  }
  return tools;
}

const BODY_CAP = 1024 * 1024;

export interface SystemMcpServer {
  /** Starts (once) and resolves the server's URL, token path included. */
  url(): Promise<string>;
  /** The URL the server currently listens on, or undefined while it is not
   *  running. Unlike `url()` this never starts anything - it exists for
   *  status reporting, and its caller must strip the token path before
   *  showing the value anywhere. */
  currentUrl(): string | undefined;
  /** Closes the listener; a later url() starts a fresh one, new token
   *  included - what turning `abap2ui5.mcp.system` off means. */
  stop(): void;
  dispose(): void;
}

export function createSystemMcpServer(
  deps: SystemMcpDeps,
  version: string
): SystemMcpServer {
  const tools = buildTools(deps);
  const info = { name: "abap2UI5 System", version };
  let token = "";
  let server: http.Server | undefined;
  let starting: Promise<string> | undefined;
  let listeningUrl: string | undefined;

  const handle = async (
    req: http.IncomingMessage,
    res: http.ServerResponse
  ): Promise<void> => {
    /* The token in the path AND a loopback `Host`, both of them - the rule
     * every local listener here follows - plus what tells a browser's request
     * from a client's: no `Origin` header, and a body declared as JSON. All
     * of it decided in `authorizeMcpRequest` (mcprpc.ts), where the negative
     * cases are unit-tested. */
    const verdict = authorizeMcpRequest(
      {
        method: req.method,
        url: req.url,
        host: req.headers.host,
        origin: req.headers.origin,
        contentType: req.headers["content-type"],
      },
      `/${token}`,
      isLoopbackHost
    );
    if (verdict === "not-found") {
      res.writeHead(404).end();
      return;
    }
    if (verdict === "teardown") {
      res.writeHead(200).end(); // stateless - a session teardown is a no-op
      return;
    }
    if (verdict === "method-not-allowed") {
      res.writeHead(405, { allow: "POST, DELETE" }).end();
      return;
    }
    if (verdict === "unsupported-media-type") {
      res.writeHead(415).end();
      return;
    }
    let body = "";
    req.setEncoding("utf8");
    /* Not `for await` with a `return` inside: leaving the loop early calls
     * the iterator's return( ), which destroys the half-read request and the
     * socket with it - the 413 just written may never reach the client.
     * Collected on events instead, the rest of the body drained, and the
     * answer flushed before anything is torn down. */
    const tooLarge = await new Promise<boolean>((resolve, reject) => {
      let capped = false;
      req.on("data", (chunk: string) => {
        if (capped) {
          return;
        }
        body += chunk;
        if (body.length > BODY_CAP) {
          capped = true;
          body = "";
          req.resume();
        }
      });
      req.on("end", () => resolve(capped));
      req.on("error", reject);
    });
    if (tooLarge) {
      res.writeHead(413).end();
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "parse error" },
        })
      );
      return;
    }
    const messages = Array.isArray(parsed) ? parsed : [parsed];
    // one message per answer, and one failing message answered on its own -
    // never the whole request (see handleMcpBatch)
    await writeAnswer(
      res,
      handleMcpBatch(messages, tools, info, deps.log).then((answers) =>
        !answers.length ? undefined : Array.isArray(parsed) ? answers : answers[0]
      )
    );
  };

  let disposed = false;

  const stop = (): void => {
    const srv = server;
    server = undefined;
    starting = undefined;
    listeningUrl = undefined;
    if (!srv) {
      return;
    }
    srv.close();
    /* close( ) only stops NEW connections: an established keep-alive socket
     * survives it, and a request already in flight on one still completes -
     * so a client holding the URL could go on calling the credential-backed
     * tools after `abap2ui5.mcp.system` was turned off, which is exactly what
     * mcp.ts promises it cannot. closeAllConnections( ) severs them (Node
     * >= 18.2; the guard is for a host older than the extension's floor). */
    srv.closeAllConnections?.();
  };

  return {
    url(): Promise<string> {
      if (disposed) {
        // nothing would ever close a server started after dispose( ) - the
        // extension's own hook has already run
        return Promise.reject(new Error("the system MCP server is disposed"));
      }
      if (!starting) {
        const attempt = new Promise<string>((resolve, reject) => {
          token = randomBytes(16).toString("base64url");
          // captured per attempt: stop( ) can clear the shared `server` while
          // the listen is still in flight, and the callbacks must neither
          // dereference undefined nor leak the socket they just bound
          const srv = http.createServer((req, res) => {
            handle(req, res).catch((err) => {
              deps.log(`mcp-system: ${String(err)}`);
              if (!res.headersSent) {
                res.writeHead(500);
              }
              res.end();
            });
          });
          server = srv;
          const onStartError = (err: Error) => {
            if (server === srv) {
              server = undefined;
            }
            reject(err);
          };
          srv.once("error", onStartError);
          srv.listen(0, "127.0.0.1", () => {
            // From here an error belongs to a LISTENING server: run through
            // the start-up handler it forgot the server while it kept
            // listening, so stop( ) could no longer close the endpoint.
            srv.off("error", onStartError);
            srv.on("error", (err) => deps.log(`mcp-system: ${String(err)}`));
            if (server !== srv) {
              srv.close();
              reject(new Error("the system MCP server was stopped while starting"));
              return;
            }
            const addr = srv.address();
            const port = typeof addr === "object" && addr ? addr.port : 0;
            const url = `http://127.0.0.1:${port}/${token}`;
            listeningUrl = url;
            deps.log(`mcp-system: listening on 127.0.0.1:${port}`);
            resolve(url);
          });
        });
        // a listen that failed once must not be the answer forever: the
        // setting that turns this on can be toggled, and retrying is free
        const wrapped: Promise<string> = attempt.catch((err) => {
          if (starting === wrapped) {
            starting = undefined;
          }
          throw err;
        });
        starting = wrapped;
      }
      return starting;
    },
    currentUrl(): string | undefined {
      return server ? listeningUrl : undefined;
    },
    stop,
    dispose(): void {
      disposed = true;
      stop();
    },
  };
}
