import * as vscode from "vscode";
import { isAppSource } from "./appclasses";
import { readServerSource, sameSource } from "./adtwrite";
import {
  ActivationMessage,
  CLASS_PARTS,
  ClassPart,
  messagesByFile,
  partFileName,
  partOfFileName,
} from "./adtmessages";
import { CONFIRM_ACTIONS_KEY, nodeRequest, type ConfirmAnswer } from "./agentapps";
import { CONFIG_SECTION } from "./settings";
import { ensureCertificateTrust, reportTrustRefusal } from "./certprompt";
import { activateAndReload, makeConnectSystem } from "./launch";
import { postToShownApp, reloadShownApp } from "./preview";
import { staleMessage } from "./previewcore";
import {
  ActivationRecord,
  agentPushDetail,
  agentPushSummary,
  AgentPushQuestion,
  ClassFiles,
  PushCaller,
  PushFlow,
  PushFlowHost,
  PushOutcome,
  PushSystem,
} from "./pushflow";
import { Session } from "./session";
import { activeSystem, allSystems, ensureSystem, SystemProfile } from "./systems";
import { reportLogonFailure, strategyForSystem } from "./logonprompt";

/*
 * "abap2UI5: Push and Activate" (T07b) and the activation errors in Problems
 * (T09) - the VS Code plumbing. What is sent and what the answers mean is
 * `adtwrite.ts` / `adtmessages.ts`; the order of the guards and questions -
 * the same for the command and for the system MCP server's
 * `push_and_activate` tool - is `pushflow.ts`. All three are `vscode`-free
 * and tested; this module is the `PushFlowHost` (the files, the system, the
 * connection, the dialogs) and shows the outcome:
 *
 *   - every request goes to the auth proxy's loopback origin, so the
 *     credentials, the certificate pin and the logon strategy are the
 *     proxy's - no new outgoing connection is opened here;
 *   - the activation messages go into a diagnostic collection of their own,
 *     cleared for the class by the next successful activation - an agent's
 *     push included, so the user sees what the agent sees;
 *   - the user's own push is told in notifications, an agent's goes back to
 *     the agent (and the log).
 *
 * Ctrl+F3 (`abap2ui5.activate`) comes here for a `file:` ABAP class document
 * of an app (`activateOrPush`); an `adt:` document keeps the delegation to
 * the ABAP tooling in `launch.ts`.
 */

const SERVER_SCHEME = "abap2ui5-server";
const REQUEST_TIMEOUT_MS = 120_000;

/** The texts the diff editor's server side is served from. NOT dropped when
 *  the document closes: VS Code closes a virtual document it kept hidden for
 *  a few minutes and asks the provider again when the tab is returned to -
 *  a forgotten text showed the whole class as "local only" in a diff that
 *  was still open (modelview.ts met the same). The newest ones are kept. */
let diffId = 0;
const serverTexts = new Map<string, string>();
const MAX_SERVER_TEXTS = 40;

let diagnostics: vscode.DiagnosticCollection | undefined;
let flow: PushFlow | undefined;

async function readText(uri: vscode.Uri): Promise<string | undefined> {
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

/** Whether `doc` is a class file on disk whose class is an app - Ctrl+F3's
 *  question. */
async function isAppClassFile(doc: vscode.TextDocument): Promise<boolean> {
  if (doc.languageId !== "abap" || doc.uri.scheme !== "file") {
    return false;
  }
  const file = partOfFileName(doc.uri.fsPath);
  if (!file) {
    return false;
  }
  const main =
    file.part === "main"
      ? doc.getText()
      : await readText(vscode.Uri.file(partFileName(file.base, "main")));
  return main !== undefined && isAppSource(main);
}

/**
 * Ctrl+F3: a `file:` class document of an app is pushed and activated
 * through ADT; everything else (an `adt:` document above all) keeps the
 * delegation to the installed ABAP tooling.
 */
export async function activateOrPush(session: Session): Promise<void> {
  const doc = vscode.window.activeTextEditor?.document;
  if (doc && !activeSystem(session.ctx)?.local && (await isAppClassFile(doc))) {
    await pushAndActivate(session, doc.uri);
    return;
  }
  await activateAndReload(session);
}

/** Whether `system`, or any profile on the same origin, is a production
 *  system - the workspace's list must not be able to hide one. */
function isProduction(system: PushSystem, origin: string): boolean {
  if (system.role === "production") {
    return true;
  }
  return allSystems().some((other) => {
    if (other.role !== "production") {
      return false;
    }
    try {
      return new URL(other.template.replace(/\{class\}/gi, "X")).origin === origin;
    } catch {
      return false;
    }
  });
}

function showMessages(base: string, messages: readonly ActivationMessage[]): void {
  if (!diagnostics) {
    return;
  }
  clearClass(base);
  for (const [file, list] of messagesByFile(base, messages)) {
    diagnostics.set(
      vscode.Uri.file(file),
      list.map((m) => {
        const line = Math.max(0, m.line - 1);
        const range = new vscode.Range(line, m.column, line, Number.MAX_SAFE_INTEGER);
        const d = new vscode.Diagnostic(
          range,
          m.text,
          m.severity === "error"
            ? vscode.DiagnosticSeverity.Error
            : m.severity === "warning"
              ? vscode.DiagnosticSeverity.Warning
              : vscode.DiagnosticSeverity.Information
        );
        d.source = "abap2UI5 activation";
        return d;
      })
    );
  }
}

function clearClass(base: string): void {
  for (const part of CLASS_PARTS) {
    diagnostics?.delete(vscode.Uri.file(partFileName(base, part)));
  }
}

/** Tells the user that a question was answered after an agent's deadline -
 *  a modal cannot be taken down, so its late answer is ignored out loud. */
function lateAnswer(signal: AbortSignal, answeredYes: boolean, what: string): boolean {
  if (!signal.aborted) {
    return false;
  }
  if (answeredYes) {
    void vscode.window.showInformationMessage(
      `abap2UI5: the question had already timed out - the agent was told you declined, and nothing was sent (${what}).`
    );
  }
  return true;
}

const BY_AGENT = "An AI agent asks: ";

/** The T11 question for an agent's push. */
async function confirmAgentPush(question: AgentPushQuestion): Promise<ConfirmAnswer> {
  const allow = "Allow";
  const allowSession = "Allow for This Session";
  const deny = "Deny";
  const summary = agentPushSummary(question);
  const choice = await vscode.window.showWarningMessage(
    `abap2UI5: an AI agent wants to ${summary}.`,
    {
      modal: true,
      detail:
        `${agentPushDetail(question)}\n\n"${allowSession}" stops the questions for pushes of ` +
        `${question.className} to '${question.system}' until this window closes.`,
    },
    allow,
    allowSession,
    deny
  );
  if (lateAnswer(question.signal, choice === allow || choice === allowSession, summary)) {
    return "deny";
  }
  return choice === allow ? "allow" : choice === allowSession ? "allow-session" : "deny";
}

/** The plumbing behind `pushflow.ts`. */
function hostFor(session: Session): PushFlowHost {
  const log = (m: string) => session.log(m);
  const agentConnect = makeConnectSystem(session, { askAboutCertificates: false });
  /** The profile behind each system handed to the flow - the logon needs
   *  the profile itself (one `ensureSystem` just created included). */
  const profiles = new WeakMap<PushSystem, SystemProfile>();
  const profileOf = (system: PushSystem): SystemProfile | undefined => profiles.get(system);
  const asSystem = (profile: SystemProfile): PushSystem => {
    const system: PushSystem = {
      name: profile.name,
      role: profile.role,
      local: profile.local,
      launchUrlFor: (className) => session.urlFor(profile, className),
    };
    profiles.set(system, profile);
    return system;
  };

  return {
    trusted: () => vscode.workspace.isTrusted,
    readClass: async (base: string, caller: PushCaller, compareOnly = false): Promise<ClassFiles> => {
      const sources: Partial<Record<ClassPart, string>> = {};
      const dirty: ClassPart[] = [];
      for (const part of CLASS_PARTS) {
        const partUri = vscode.Uri.file(partFileName(base, part));
        const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === partUri.toString());
        if (open?.isDirty && !compareOnly) {
          if (caller === "user") {
            if (!(await open.save()) || open.isDirty) dirty.push(part);
          } else {
            dirty.push(part);
          }
        }
        const text = await readText(partUri);
        if (text !== undefined) {
          sources[part] = text;
        }
      }
      return { sources, dirty };
    },
    activeSystemKey: () => {
      const profile = activeSystem(session.ctx);
      return profile && `${profile.name}|${profile.template}`;
    },
    system: async (caller) => {
      if (caller === "user") {
        const profile = await ensureSystem(session.ctx);
        return profile && asSystem(profile);
      }
      // an agent's push goes to the active system, never to one it picks
      const profile = activeSystem(session.ctx);
      return profile
        ? asSystem(profile)
        : { refused: 'no active system - the user picks one with "abap2UI5: Select System"' };
    },
    isProduction,
    connect: async (system, origin, caller) => {
      if (caller === "agent") {
        // the connect the other MCP tools use: no certificate question, and
        // no restart of a proxy that already forwards there (its breaker
        // holds after a rejected logon)
        if (!(session.proxy.isRunning && session.proxy.systemOrigin === origin)) {
          try {
            if (!(await agentConnect())) {
              return { refused: "the user cancelled the system/credential picker - nothing was pushed" };
            }
          } catch (err) {
            return { refused: err instanceof Error ? err.message : String(err) };
          }
        }
        if (!session.proxy.isRunning || session.proxy.systemOrigin !== origin) {
          return { refused: `the auth proxy is not connected to ${new URL(origin).host} - nothing was pushed` };
        }
        return { base: session.proxy.origin };
      }
      const trust = await ensureCertificateTrust(session, origin, { interactive: true });
      if (!trust.trusted) {
        log(`push: not pushed - ${trust.message}`);
        reportTrustRefusal(trust);
        return { refused: trust.message, reported: true };
      }
      // the system's own logon (basic, client certificate, ...) - the same
      // factory F9 starts the proxy with, never an assumed password
      const profile = profileOf(system);
      if (!profile) {
        return { refused: `system ${system.name} is no longer configured` };
      }
      let auth;
      try {
        auth = await strategyForSystem(session.ctx, profile, origin, { mayAsk: true, log });
      } catch (err) {
        reportLogonFailure(err, log);
        return { refused: err instanceof Error ? err.message : String(err), reported: true };
      }
      if (!auth) {
        return { refused: "the logon was cancelled", reported: true };
      }
      try {
        await session.proxy.start(origin, auth);
      } catch (err) {
        const reason = `could not start the proxy - ${err instanceof Error ? err.message : String(err)}`;
        vscode.window.showErrorMessage(`abap2UI5: ${reason}`);
        return { refused: reason, reported: true };
      }
      return { base: session.proxy.origin };
    },
    request: (url, init) => nodeRequest(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }),
    askFirstPush: async ({ caller, className, where, fileCount, signal }) => {
      const PUSH = "Push and Activate";
      const COMPARE = "Compare with Server";
      const pick = await vscode.window.showWarningMessage(
        `abap2UI5: ${caller === "agent" ? BY_AGENT : ""}Push ${className} to ${where} and activate it?`,
        {
          modal: true,
          detail:
            `The source of ${className} on ${where} is replaced by the local files ` +
            `(${fileCount} of them) and activated, under your user. ` +
            `After a successful activation with a known timestamp, this window remembers your choice for this class and system. ` +
            // docs/verification.md: the write path is built from the ADT
            // protocol's description, not yet confirmed release by release
            `Push and Activate is a preview feature: compare first when in doubt.`,
        },
        PUSH,
        COMPARE
      );
      if (caller === "agent" && lateAnswer(signal, pick === PUSH, `push ${className}`)) {
        return undefined;
      }
      return pick === PUSH ? "push" : pick === COMPARE ? "compare" : undefined;
    },
    askConflict: async ({ caller, className, where, serverChangedAt, seen, signal }) => {
      const SHOW = "Show Differences";
      const PUSH = "Push Anyway";
      const pick = await vscode.window.showWarningMessage(
        `abap2UI5: ${caller === "agent" ? BY_AGENT : ""}${serverChangedAt ? className + " changed on " + where : "Could not verify the current version of " + className + " on " + where}.`,
        {
          modal: true,
          detail: !serverChangedAt ? "Changes by others may be overwritten. Compare first or explicitly accept this risk." : `Server: ${serverChangedAt}, last seen here: ${seen}. Pushing replaces that change with the local files.`,
        },
        SHOW,
        PUSH
      );
      if (caller === "agent" && lateAnswer(signal, pick === PUSH, `push ${className}`)) {
        return undefined;
      }
      return pick === SHOW ? "show" : pick === PUSH ? "push" : undefined;
    },
    confirmAgentPush,
    askTransport: async ({ caller, className, reason, signal }) => {
      // the deadline of an agent's call closes the input box with it
      const cancel = new vscode.CancellationTokenSource();
      const onAbort = () => cancel.cancel();
      signal.addEventListener("abort", onAbort);
      try {
        const answer = await vscode.window.showInputBox(
          {
            title: `abap2UI5: Transport request for ${className}${caller === "agent" ? " (pushed by an AI agent)" : ""}`,
            prompt: `${reason} Enter the transport request to record the change in (e.g. A4HK900123).`,
            ignoreFocusOut: true,
            validateInput: (v) =>
              /^[A-Za-z0-9]{4,20}$/.test(v.trim()) ? undefined : "A transport request number, e.g. A4HK900123",
          },
          cancel.token
        );
        return signal.aborted ? undefined : answer?.trim().toUpperCase() || undefined;
      } finally {
        signal.removeEventListener("abort", onAbort);
        cancel.dispose();
      }
    },
    // read per call; anything but an explicit `false` asks (as agentapps.ts)
    confirmActions: () =>
      vscode.workspace.getConfiguration(CONFIG_SECTION).get<boolean>(CONFIRM_ACTIONS_KEY, true) !== false,
    showServerDiff: async ({ deps, className, base, sources, where, sapClient }) => {
      const rows = [];
      for (const part of CLASS_PARTS) {
        const local = sources[part];
        const remote = await readServerSource(deps, className, part, sapClient);
        if (local === undefined && remote === undefined) continue;
        const status = local === undefined ? "Server only · kept" : remote === undefined ? "Local only"
          : sameSource(remote, local) ? "Unchanged" : "Modified";
        const file = partFileName(base, part);
        rows.push({ label: vscode.workspace.asRelativePath(file), description: status, remote, file, local, part });
      }
      const publish = (text: string) => {
        const key = String(++diffId);
        serverTexts.set(key, text);
        for (const old of serverTexts.keys()) {
          if (serverTexts.size <= MAX_SERVER_TEXTS) break;
          serverTexts.delete(old);
        }
        return vscode.Uri.from({ scheme: SERVER_SCHEME, path: `/${key}.abap` });
      };
      while (true) {
        const row = await vscode.window.showQuickPick(rows, {
          title: `${className} · ${where} · server ↔ local`, placeHolder: "Open a file to compare, Esc to finish",
        });
        if (!row) return;
        await vscode.commands.executeCommand("vscode.diff", publish(row.remote ?? ""),
          row.local === undefined ? publish("") : vscode.Uri.file(row.file),
          `${className} (${row.part}): ${where} ↔ local`, { preview: false });
        if (rows.length === 1) return;
      }
    },
    serverChangedAt: async (className, sapClient) =>
      (await session.proxy.fetchClassState(className, sapClient)).changedAt,
    previewChangedAt: (systemName, className) =>
      session.currentTarget?.className === className && session.currentTarget.system === systemName
        ? session.watch.shownChangedAt(className)
        : undefined,
    progress: async (className, run) =>
      vscode.window.withProgress(
        { location: vscode.ProgressLocation.Window, title: `abap2UI5: pushing ${className}` },
        run
      ),
    relative: (file) => vscode.workspace.asRelativePath(file, true),
    now: () => new Date(),
    log,
  };
}

/** Problems, the preview and the log after an outcome that reached the
 *  system - for both callers; the notifications for the user's own push. */
function showOutcome(session: Session, outcome: PushOutcome, caller: PushCaller): void {
  session.developmentChanged.fire();
  const tell = caller === "user";
  if (outcome.kind !== "sent") {
    session.log(`push: ${outcome.kind} - ${outcome.reason}`);
    if (tell && outcome.kind === "refused" && !outcome.reported) {
      vscode.window.showWarningMessage(`abap2UI5: ${outcome.reason}`);
    } else if (tell && outcome.kind === "declined" && !outcome.silent) {
      vscode.window.showInformationMessage(`abap2UI5: ${outcome.reason}`);
    }
    return;
  }
  const { result, className, where, base, system } = outcome;
  if (result.outcome === "refused" || result.outcome === "failed") {
    session.log(`push: ${className} ${result.outcome} - ${result.reason}`);
    if (tell) {
      vscode.window.showErrorMessage(`abap2UI5: ${result.reason}`);
    }
    return;
  }
  const written = result.written.length ? result.written.join(", ") : "nothing changed";
  const transport = result.corrNr ? ` (transport request ${result.corrNr})` : "";
  const by = caller === "agent" ? " (asked by an agent)" : "";
  if (result.outcome === "activation-failed") {
    showMessages(base, result.activation.messages);
    const errors = result.activation.messages.filter((m) => m.severity === "error").length;
    session.log(
      `push: ${className} written (${written})${transport}${by}, activation failed - ${errors} error(s)` +
        (result.activation.inactive.length ? `, inactive: ${result.activation.inactive.join(", ")}` : "")
    );
    if (session.currentTarget?.className === className && session.currentTarget.system === system.name) {
      postToShownApp(session, staleMessage("Not activated - see the Problems view"));
    }
    if (tell) {
      vscode.window.showErrorMessage(
        `abap2UI5: ${className} was written to ${where} but not activated - ` +
          (errors ? `${errors} error(s), see the Problems view.` : "it is still inactive there.")
      );
    }
    return;
  }
  // activated: warnings stay, errors are gone
  showMessages(base, result.activation.messages);
  if (!result.activation.messages.length) {
    clearClass(base);
  }
  session.log(`push: ${className} written (${written})${transport}${by} and activated`);
  if (session.currentTarget?.className === className && session.currentTarget.system === system.name) {
    reloadShownApp(session, "Reloaded after activation", { bounceFocus: true });
  } else if (tell) {
    vscode.window.showInformationMessage(`abap2UI5: ${className} activated on ${where}${transport}.`);
  }
}

/**
 * "abap2UI5: Push and Activate" for the class `uri` belongs to (the active
 * editor's when none is given).
 */
export async function pushAndActivate(session: Session, uri?: vscode.Uri): Promise<void> {
  const target = uri ?? vscode.window.activeTextEditor?.document.uri;
  if (vscode.workspace.isTrusted && (!target || target.scheme !== "file")) {
    vscode.window.showWarningMessage(
      "abap2UI5: Push and Activate works on an ABAP class file on disk (*.clas.abap and its local includes)."
    );
    return;
  }
  const outcome = await pushFlow(session).push(target?.fsPath ?? "", "user");
  showOutcome(session, outcome, "user");
}

/** The push of an agent's call (`push_and_activate`): the same flow, its
 *  outcome shown in Problems and handed back to the agent. */
export async function pushForAgent(session: Session, file: string): Promise<PushOutcome> {
  const outcome = await pushFlow(session).push(file, "agent");
  showOutcome(session, outcome, "agent");
  return outcome;
}

/** The window's activation records (`get_activation_result`). */
export function activationRecords(session: Session, className?: string): ActivationRecord[] {
  return pushFlow(session).activations.list(className);
}

function pushFlow(session: Session): PushFlow {
  flow ??= new PushFlow(hostFor(session));
  return flow;
}

/** Registers the command, the diagnostic collection and the diff's
 *  server-side documents. */
export function registerPushActivate(context: vscode.ExtensionContext, session: Session): void {
  diagnostics = vscode.languages.createDiagnosticCollection("abap2ui5-activation");
  context.subscriptions.push(
    diagnostics,
    vscode.commands.registerCommand("abap2ui5.compareServer", async () => {
      const uri = vscode.window.activeTextEditor?.document.uri;
      if (uri?.scheme !== "file") return vscode.window.showWarningMessage("Open an ABAP class on disk to compare.");
      showOutcome(session, await pushFlow(session).compare(uri.fsPath), "user");
    }),
    vscode.workspace.registerTextDocumentContentProvider(SERVER_SCHEME, {
      provideTextDocumentContent: (uri) =>
        serverTexts.get(uri.path.replace(/^\//, "").replace(/\.abap$/, "")) ?? "",
    }),
    vscode.commands.registerCommand("abap2ui5.pushActivate", (uri?: vscode.Uri) =>
      pushAndActivate(session, uri instanceof vscode.Uri ? uri : undefined)
    ),
    {
      dispose: () => {
        serverTexts.clear();
        flow?.activations.clear();
        flow = undefined;
      },
    }
  );
}
