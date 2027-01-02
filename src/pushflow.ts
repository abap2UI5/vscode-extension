import { classNameOf } from "./abap";
import { CLASS_PARTS, ClassPart, partFileName, partOfFileName } from "./adtmessages";
import { AdtRequest, AdtWriteDeps, productionRefusal, pushClass, PushResult } from "./adtwrite";
import { CONFIRM_TIMEOUT_MS, type ConfirmAnswer } from "./agentapps";
import { isNewer } from "./previewcore";
import { originOf, sapClientOf } from "./urls";

/*
 * Push and Activate as ONE flow for both of its callers - `vscode`-free.
 *
 * The command (Ctrl+F3 on a class file, "abap2UI5: Push and Activate") and
 * the system MCP server's `push_and_activate` tool (agentloop.ts) run the
 * same steps in the same order, so an agent goes through every guard the
 * user's path has and none is re-implemented beside it:
 *
 *   1. Restricted Mode refused;
 *   2. the class's files read - the user's dirty editors are saved first,
 *      an agent's call is refused while one of them holds unsaved changes
 *      (the tool pushes what is on disk, and saving the user's buffer behind
 *      their back would push something nobody looked at);
 *   3. the system: the user's path may pick one (`ensureSystem`), an agent's
 *      call takes the active one and never switches; the local backend has
 *      no ADT and is refused;
 *   4. a production profile on the system's origin refused, before anything
 *      is asked or sent;
 *   5. the connection (certificate trust, logon, proxy) - the host's, with
 *      no certificate question from an agent's call;
 *   6. the modal before the first push of a class to a system in this
 *      window - for an agent's call it says that an agent asks, and its
 *      answer is that call's confirmation;
 *   7. for an agent's later calls, while `abap2ui5.agent.confirmActions` is
 *      on: the T11 question (Allow / Allow for This Session / Deny);
 *   8. the conflict check: the server's `changedAt` against the last push
 *      or F9, a diff on offer;
 *   9. the push itself (`adtwrite.ts`), where the transport request is
 *      asked of the USER when the system wants one - never answered by the
 *      agent, never invented.
 *
 * Every question of an agent's call waits at most `CONFIRM_TIMEOUT_MS` (the
 * T11 timeout); no answer by then declines, and nothing is sent. Agent calls
 * run one at a time, so two of them never put two dialogs up at once. The
 * user's own path has no deadline - the user is looking at it.
 *
 * Every outcome that reached the system is kept as an `ActivationRecord` in
 * the window's `ActivationLog` (memory only, never persisted), which the
 * `get_activation_result` tool reads.
 */

/** Who asked for the push. */
export type PushCaller = "user" | "agent";

/** The system as the flow needs it. */
export interface PushSystem {
  name: string;
  role?: string;
  /** The built-in "Local (transpiled)" profile - no ADT there. */
  local?: boolean;
  /** The external launch URL of a class. */
  launchUrlFor(className: string): string;
}

/** A class's files as read. */
export interface ClassFiles {
  /** The text of each part there is a file for. */
  sources: Partial<Record<ClassPart, string>>;
  /** Parts whose open editor holds unsaved changes (none after a save). */
  dirty: ClassPart[];
}

/** A local refusal: why nothing was sent. `reported` when the host has
 *  told the user already (a certificate refusal, a failed logon). */
export interface Refusal {
  refused: string;
  reported?: boolean;
}

export interface FirstPushQuestion {
  caller: PushCaller;
  className: string;
  /** "DEV (host:port)". */
  where: string;
  /** How many of the class's files go. */
  fileCount: number;
  /** Aborted once the answer no longer counts (an agent's deadline). */
  signal: AbortSignal;
}

export interface ConflictQuestion {
  caller: PushCaller;
  className: string;
  where: string;
  serverChangedAt: string;
  seen: string;
  signal: AbortSignal;
}

export interface AgentPushQuestion {
  className: string;
  system: string;
  where: string;
  /** The files that go, relative to the workspace. */
  files: string[];
  signal: AbortSignal;
}

export interface TransportQuestion {
  caller: PushCaller;
  className: string;
  reason: string;
  signal: AbortSignal;
}

export interface PushFlowHost {
  /** `workspace.isTrusted`. */
  trusted(): boolean;
  /** Reads the class's files beside `base` - for the user after saving the
   *  dirty ones. */
  readClass(base: string, caller: PushCaller, compareOnly?: boolean): Promise<ClassFiles>;
  /** The system to push to; undefined when the user backed out. */
  system(caller: PushCaller): Promise<PushSystem | Refusal | undefined>;
  /** What tells the active system from another one, without asking for one;
   *  undefined while none is chosen. */
  activeSystemKey(): string | undefined;
  /** Whether the system, or any profile on its origin, is production. */
  isProduction(system: PushSystem, origin: string): boolean;
  /** Certificate trust, logon and the proxy for `origin`: the proxy's base
   *  url (token included), or why not. */
  connect(system: PushSystem, origin: string, caller: PushCaller): Promise<{ base: string } | Refusal>;
  /** One ADT request (through the proxy's base). */
  request: AdtRequest;
  askFirstPush(question: FirstPushQuestion): Promise<"push" | "compare" | undefined>;
  askConflict(question: ConflictQuestion): Promise<"show" | "push" | undefined>;
  /** The T11 question for an agent's push. */
  confirmAgentPush(question: AgentPushQuestion): Promise<ConfirmAnswer | undefined>;
  askTransport(question: TransportQuestion): Promise<string | undefined>;
  /** `abap2ui5.agent.confirmActions`, read per call. */
  confirmActions(): boolean;
  /** Opens server vs. local of `part` in a diff. */
  showServerDiff(question: {
    deps: AdtWriteDeps;
    className: string;
    part: ClassPart;
    file: string;
    sources: ClassFiles["sources"];
    base: string;
    where: string;
    sapClient?: string;
  }): Promise<void>;
  /** The class's `changedAt` on the server; undefined when unknown. */
  serverChangedAt(className: string, sapClient: string | undefined): Promise<string | undefined>;
  /** The `changedAt` the preview last saw for the class on that system (F9). */
  previewChangedAt(systemName: string, className: string): string | undefined;
  /** Runs the push itself (the progress indicator, for instance). */
  progress<T>(className: string, run: () => Promise<T>): Promise<T>;
  /** A path as the user reads it (workspace-relative). */
  relative(file: string): string;
  now(): Date;
  log(message: string): void;
  /** Defaults to `CONFIRM_TIMEOUT_MS`. */
  questionTimeoutMs?: number;
}

// ---------------------------------------------------------------------------
// What a push leaves behind
// ---------------------------------------------------------------------------

/** One activation message as an agent reads it: the file it is in. */
export interface RecordedMessage {
  severity: "error" | "warning" | "info";
  text: string;
  /** Workspace-relative abapGit file. */
  file: string;
  /** 1-based. */
  line: number;
  /** 0-based. */
  column: number;
}

/** The outcome of one push that reached the system. */
export interface ActivationRecord {
  className: string;
  system: string;
  /** ISO time the outcome arrived. */
  time: string;
  caller: PushCaller;
  outcome: PushResult["outcome"];
  /** Activated without an error. */
  success: boolean;
  /** The files written (workspace-relative) - empty when nothing differed. */
  written: string[];
  transport?: string;
  /** Objects the answer lists as still inactive. */
  inactive: string[];
  /** For `refused` / `failed`: the system's or the client's sentence. */
  reason?: string;
  /** Exactly what Problems shows for the class. */
  messages: RecordedMessage[];
}

/** The window's last outcome per system and class - memory only. */
export class ActivationLog {
  readonly #records = new Map<string, ActivationRecord>();

  add(record: ActivationRecord): void {
    const key = `${record.system}\n${record.className.toUpperCase()}`;
    // re-inserted, so iteration order is the order of arrival
    this.#records.delete(key);
    this.#records.set(key, record);
  }

  /** Newest first; only `className`'s when one is named. */
  list(className?: string): ActivationRecord[] {
    const wanted = className?.trim().toUpperCase();
    return [...this.#records.values()]
      .filter((record) => !wanted || record.className.toUpperCase() === wanted)
      .reverse();
  }

  clear(): void {
    this.#records.clear();
  }
}

/** A push result as the record keeps it. */
export function activationRecordOf(input: {
  className: string;
  system: string;
  base: string;
  caller: PushCaller;
  result: PushResult;
  time: Date;
  relative: (file: string) => string;
}): ActivationRecord {
  const { result } = input;
  const head = {
    className: input.className,
    system: input.system,
    time: input.time.toISOString(),
    caller: input.caller,
    outcome: result.outcome,
  };
  if (result.outcome === "refused" || result.outcome === "failed") {
    return {
      ...head, success: false, inactive: [], reason: result.reason, messages: [],
      written: (result.written ?? []).map(part => input.relative(partFileName(input.base, part))),
    };
  }
  return {
    ...head,
    success: result.outcome === "activated",
    written: result.written.map((part) => input.relative(partFileName(input.base, part))),
    ...(result.corrNr ? { transport: result.corrNr } : {}),
    inactive: result.activation.inactive,
    messages: result.activation.messages.map((m) => ({
      severity: m.severity,
      text: m.text,
      file: input.relative(partFileName(input.base, m.part)),
      line: m.line,
      column: m.column,
    })),
  };
}

/** What one call of the flow came to. */
export type PushOutcome =
  /** Nothing was sent: a guard refused. */
  | { kind: "refused"; reason: string; reported?: boolean }
  /** Nothing was sent: the user said no, chose to compare first, backed out,
   *  or did not answer an agent's question in time. `silent` when the user
   *  backed out of their own command - nothing to tell them. */
  | { kind: "declined"; reason: string; silent?: boolean }
  /** The system was asked: the record says what came of it. */
  | {
      kind: "sent";
      record: ActivationRecord;
      result: PushResult;
      /** The class's file base path (absolute, without the part suffix). */
      base: string;
      className: string;
      system: PushSystem;
      where: string;
    };

export const RESTRICTED_PUSH =
  "Push and Activate writes source to the system as you - it is not available in " +
  "Restricted Mode. Trust the workspace first.";

export const NOT_A_CLASS_FILE =
  "Push and Activate works on an ABAP class file on disk (*.clas.abap and its local includes).";

/** The sentence for an agent's question nobody answered in time. */
export function timedOut(className: string, timeoutMs: number): string {
  return (
    `The user did not answer within ${Math.round(timeoutMs / 1000)} s, which counts as ` +
    `declined: ${className} was not pushed. Nothing was sent to the system. Do not retry ` +
    "unless the user asks for it."
  );
}

const declinedBy = (className: string, what: string): string =>
  `The user declined ${what} of ${className}. Nothing was sent to the system. Do not ` +
  "retry unless the user asks for it.";

/** The headline of the T11 question for an agent's push. */
export function agentPushSummary(question: Omit<AgentPushQuestion, "signal">): string {
  return `push ${question.className} to system '${question.system}' and activate it`;
}

/** The lines under it. */
export function agentPushDetail(question: Omit<AgentPushQuestion, "signal">): string {
  const shown = question.files.slice(0, 8);
  const more = question.files.length - shown.length;
  return [
    `The source of ${question.className} on ${question.where} is replaced by the local files and ` +
      "activated, under your user.",
    ...shown.map((file) => `- ${file}`),
    ...(more > 0 ? [`- and ${more} more`] : []),
  ].join("\n");
}

// ---------------------------------------------------------------------------
// The flow
// ---------------------------------------------------------------------------

export class PushFlow {
  /** Classes the first-push modal was answered yes for, per system. */
  readonly #confirmed = new Set<string>();
  /** The server's `changedAt` after this window's last push, per system
   *  and class. */
  readonly #pushedAt = new Map<string, string>();
  /** System + class an agent may push to without asking, until the window
   *  closes (Allow for This Session). */
  readonly #agentAllowed = new Set<string>();
  /** Agent calls, one at a time. */
  #agentTurn: Promise<unknown> = Promise.resolve();
  /** The push under way per class (its base path) - the next one waits. */
  readonly #classTurn = new Map<string, Promise<unknown>>();
  readonly activations = new ActivationLog();

  constructor(private readonly host: PushFlowHost) {}

  /** Push and activate the class `file` belongs to. */
  push(file: string, caller: PushCaller): Promise<PushOutcome> {
    const meant = this.host.activeSystemKey();
    if (caller === "user") {
      return this.#inTurn(file, caller, meant);
    }
    const turn = this.#agentTurn.then(() => this.#inTurn(file, caller, meant));
    this.#agentTurn = turn.catch(() => undefined);
    return turn;
  }

  /**
   * One push of a class at a time. A second Ctrl+F3 while the first is still
   * on its way met the first one's lock - "could not be locked", about the
   * user's own push - and its refusal replaced the record of the one that
   * went through. It waits instead, and reads the files when its turn comes,
   * so what was typed in between goes with it - but never to a system chosen
   * in between (`meant`).
   */
  #inTurn(file: string, caller: PushCaller, meant: string | undefined): Promise<PushOutcome> {
    const key = partOfFileName(file)?.base ?? file;
    const before = this.#classTurn.get(key) ?? Promise.resolve();
    const turn = before.then(() => this.#run(file, caller, { meant }));
    const done = turn
      .catch(() => undefined)
      .then(() => {
        if (this.#classTurn.get(key) === done) {
          this.#classTurn.delete(key);
        }
      });
    this.#classTurn.set(key, done);
    return turn;
  }

  get #timeoutMs(): number {
    return this.host.questionTimeoutMs ?? CONFIRM_TIMEOUT_MS;
  }

  /** A question, with the agent's deadline. The user's own path waits. */
  async #ask<T>(
    caller: PushCaller,
    question: (signal: AbortSignal) => Promise<T | undefined>
  ): Promise<T | undefined | "timeout"> {
    const expired = new AbortController();
    const asked = Promise.resolve()
      .then(() => question(expired.signal))
      .catch((err) => {
        this.host.log(`push: a question failed - ${String(err)}`);
        return undefined;
      });
    if (caller === "user") {
      return asked;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => {
        expired.abort();
        resolve("timeout");
      }, this.#timeoutMs);
    });
    try {
      return await Promise.race([asked, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  compare(file: string): Promise<PushOutcome> {
    return this.#run(file, "user", { compareOnly: true });
  }

  /** `meant` is the system that was active when the push was asked for. */
  async #run(
    file: string,
    caller: PushCaller,
    { compareOnly = false, meant }: { compareOnly?: boolean; meant?: string } = {}
  ): Promise<PushOutcome> {
    const host = this.host;
    if (!host.trusted()) {
      return { kind: "refused", reason: RESTRICTED_PUSH };
    }
    const named = partOfFileName(file);
    if (!named) {
      return { kind: "refused", reason: NOT_A_CLASS_FILE };
    }
    const { base, part } = named;
    const mainFile = partFileName(base, "main");
    const files = await host.readClass(base, caller, compareOnly);
    const main = files.sources.main;
    if (main === undefined) {
      return { kind: "refused", reason: `${host.relative(mainFile)} cannot be read - nothing was pushed.` };
    }
    const className = classNameOf(main, mainFile);
    if (!compareOnly && files.dirty.length) {
      const dirty = files.dirty.map((p) => host.relative(partFileName(base, p))).join(", ");
      return {
        kind: "refused",
        reason:
          `${className} has unsaved changes in the editor (${dirty}) - nothing was pushed. The ` +
          "push sends the files as they are on disk; the user saves or reverts the editor first.",
      };
    }
    const parts = CLASS_PARTS.filter((p) => files.sources[p] !== undefined);
    // A file that is not UTF-8 (a download from SAP GUI, an old editor) is
    // read with U+FFFD in place of every umlaut - and pushed, that is what the
    // system would hold from then on.
    const garbled = parts.filter((p) => files.sources[p]?.includes("\uFFFD"));
    if (!compareOnly && garbled.length) {
      const names = garbled.map((p) => host.relative(partFileName(base, p))).join(", ");
      return {
        kind: "refused",
        reason:
          `${names} holds characters that could not be read as UTF-8 (shown as \uFFFD) - nothing was ` +
          'pushed. Open the file with "Reopen with Encoding", then save it with UTF-8.',
      };
    }

    if (meant !== undefined && host.activeSystemKey() !== meant) {
      return {
        kind: "refused",
        reason:
          `The active system changed while the push of ${className} was waiting - nothing was ` +
          "pushed. Push again to send the class to the system that is active now.",
      };
    }
    const picked = await host.system(caller);
    if (!picked) {
      return { kind: "declined", reason: "No system was chosen - nothing was pushed.", silent: true };
    }
    if ("refused" in picked) {
      return { kind: "refused", reason: picked.refused, reported: picked.reported };
    }
    const system = picked;
    if (system.local) {
      return {
        kind: "refused",
        reason:
          `${system.name} has no ADT to push to - select an SAP system with "abap2UI5: Select ` +
          'System" first.',
      };
    }
    const externalUrl = system.launchUrlFor(className);
    const origin = originOf(externalUrl);
    if (!origin) {
      return { kind: "refused", reason: `the launch URL of ${system.name} is not a valid URL.` };
    }
    const sapClient = sapClientOf(externalUrl);
    const where = `${system.name} (${new URL(origin).host}${sapClient ? ", client " + sapClient : ""})`;
    if (system.role === "production" || host.isProduction(system, origin)) {
      host.log(`push: ${className} refused - ${system.name} is a production system`);
      return { kind: "refused", reason: productionRefusal(where) };
    }
    const key = `${origin}|${sapClient ?? ""}|${className}`;

    const connected = await host.connect(system, origin, caller);
    if ("refused" in connected) {
      return { kind: "refused", reason: connected.refused, reported: connected.reported };
    }

    const deps: AdtWriteDeps = {
      request: host.request,
      base: connected.base,
      log: (m) => host.log(m),
      askTransport: async ({ className: cls, reason }) => {
        const answer = await this.#ask(caller, (signal) =>
          host.askTransport({ caller, className: cls, reason, signal })
        );
        return answer === "timeout" ? undefined : answer?.trim() || undefined;
      },
    };
    const compare = async (): Promise<PushOutcome> => {
      await host.showServerDiff({ deps, sources: files.sources, base, className, part, file: partFileName(base, part), where, sapClient });
      return {
        kind: "declined",
        reason:
          `The user chose to compare ${className} with the server first - nothing was pushed. ` +
          "Wait for the user before you push again.",
        silent: true,
      };
    };

    if (compareOnly) return compare();

    // the first push of this class to this system in this window
    let stepConfirmed = false;
    if (!this.#confirmed.has(key)) {
      const pick = await this.#ask(caller, (signal) =>
        host.askFirstPush({ caller, className, where, fileCount: parts.length, signal })
      );
      if (pick === "timeout") {
        return { kind: "declined", reason: timedOut(className, this.#timeoutMs) };
      }
      if (pick === "compare") {
        return compare();
      }
      if (pick !== "push") {
        return { kind: "declined", reason: declinedBy(className, "the push"), silent: true };
      }
      stepConfirmed = true;
    }

    // every later push of an agent is put to the user, as every acting step
    // of the app tools is (T11)
    if (caller === "agent" && !stepConfirmed && host.confirmActions() && !this.#agentAllowed.has(key)) {
      const question = {
        className,
        system: system.name,
        where,
        files: parts.map((p) => host.relative(partFileName(base, p))),
      };
      const answer = await this.#ask(caller, (signal) => host.confirmAgentPush({ ...question, signal }));
      if (answer === "timeout") {
        host.log(`push: no answer within ${this.#timeoutMs / 1000} s - not allowed to ${agentPushSummary(question)}`);
        return { kind: "declined", reason: timedOut(className, this.#timeoutMs) };
      }
      if (answer === "allow-session") {
        this.#agentAllowed.add(key);
        host.log(`push: the user allowed pushes of ${className} to '${system.name}' for this session`);
      } else if (answer !== "allow") {
        host.log(`push: the user declined to ${agentPushSummary(question)}`);
        return { kind: "declined", reason: declinedBy(className, "the push") };
      }
    }

    // conflict check: newer on the server than what this window last saw?
    const seen = this.#pushedAt.get(key) ?? host.previewChangedAt(system.name, className);
    if (seen) {
      let serverChangedAt: string | undefined;
      try {
        serverChangedAt = await host.serverChangedAt(className, sapClient);
      } catch {
        // No verdict requires an explicit decision.
      }
      if (!serverChangedAt || isNewer(serverChangedAt, seen)) {
        const pick = await this.#ask(caller, (signal) =>
          host.askConflict({ caller, className, where, serverChangedAt: serverChangedAt ?? "", seen, signal })
        );
        if (pick === "timeout") {
          return { kind: "declined", reason: timedOut(className, this.#timeoutMs) };
        }
        if (pick === "show") {
          return compare();
        }
        if (pick !== "push") {
          return {
            kind: "declined",
            reason:
              `The user declined to overwrite ${className} on ${where}. Nothing was sent.`,
            silent: true,
          };
        }
      }
    }

    host.log(`push: ${className} to ${where}${caller === "agent" ? " (asked by an agent)" : ""}`);
    let result: PushResult;
    try {
      result = await host.progress(className, () => pushClass({ className, sources: files.sources, sapClient }, deps));
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      result = { outcome: "failed", reason: `Push and Activate of ${className} failed - ${reason}` };
    }
    const record = activationRecordOf({
      className,
      system: system.name,
      base,
      caller,
      result,
      time: host.now(),
      relative: (f) => host.relative(f),
    });
    this.activations.add(record);
    // Without a trustworthy baseline the next push needs a fresh decision.
    this.#confirmed.delete(key);
    if (result.outcome === "activated") {
      this.#pushedAt.delete(key);
      try {
        const changedAt = await host.serverChangedAt(className, sapClient);
        if (changedAt) {
          this.#pushedAt.set(key, changedAt);
          this.#confirmed.add(key);
        }
      } catch {
        this.#pushedAt.delete(key);
      }
    }
    return { kind: "sent", record, result, base, className, system, where };
  }
}
