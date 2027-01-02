import * as path from "path";

/*
 * The debugger of the "Local (transpiled)" system - the Debug Adapter
 * Protocol side, without `vscode`. `localdebugview.ts` hands every DAP
 * request to a `LocalDebugSession` and sends what it emits back to the
 * editor; the session talks to the local backend's host, whose half is the
 * browser playground's debugger (`localdebug-host.ts`, vendored), through
 * one stdin line per command and one stdout line per event.
 *
 * What it decides: where a breakpoint really sits (`verifyBreakpoints` - the
 * playground's rule: the next statement of the same method, never past one
 * the transpiler gave no line), which workspace file a stack frame is in,
 * how the playground's value nodes become DAP variables (structures, tables
 * in blocks, objects and references opened on demand), and how the DAP
 * requests become the playground's commands (`resume` with `run`/`over`/
 * `into`/`return`, `frame`, `expand`, `hover`, `watch`, `set`, `options`).
 *
 * Limits it enforces rather than describes: only files the host instrumented
 * take a breakpoint (the workspace's own classes in the built folder - the
 * framework is never stepped into: into a framework call is over it), one
 * thread, and nothing the user types is ever evaluated as code - a watch or
 * a hover is a path (`lv_x`, `ls_s-comp`, `lt_t[ 2 ]`, `me->attr`), parsed by
 * the host.
 */

/** The `type` of the debugger contribution and of a launch configuration. */
export const DEBUG_TYPE = "abap2ui5-local";
/** The stdout prefix of every debugger event of the host. */
export const DEBUG_PREFIX = "ABAP2UI5_DEBUG ";
/** The one thread. */
export const THREAD_ID = 1;
/** How long a command may wait for the host's answer. */
export const REPLY_TIMEOUT_MS = 15_000;
/** The host answers a table's rows in blocks of this many. */
const ROW_BLOCK = 50;

// ---------------------------------------------------------------- the build

/** One instrumented method: its span and the lines a breakpoint can sit on. */
export interface StopMethod {
  cls: string;
  method: string;
  start: number;
  end: number;
  lines: number[];
  blind?: number[];
}
/** Per ABAP file name (`zcl_x.clas.abap`), its methods. */
export type Stops = Record<string, StopMethod[]>;

/** What the host's ready line says about the debugger. */
export interface LocalDebugInfo {
  /** ABAP file name -> its path in the workspace. */
  files: Record<string, string>;
  stops: Stops;
  /** Modules left plain, and why. */
  problems: string[];
  modules: string[];
  /** Set when the debugger could not be set up - the app runs without it. */
  unavailable?: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const numbers = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n): n is number => Number.isInteger(n)) : []);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : []);

/** The ready line's `debug` field, checked - undefined when there is none. */
export function parseDebugInfo(value: unknown): LocalDebugInfo | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  if (typeof value.unavailable === "string") {
    return { files: {}, stops: {}, problems: [], modules: [], unavailable: value.unavailable };
  }
  const files: Record<string, string> = {};
  if (isRecord(value.files)) {
    for (const [name, file] of Object.entries(value.files)) {
      if (typeof file === "string") {
        files[name] = file;
      }
    }
  }
  const stops: Stops = {};
  if (isRecord(value.stops)) {
    for (const [file, list] of Object.entries(value.stops)) {
      if (!Array.isArray(list)) {
        continue;
      }
      stops[file] = list.filter(isRecord).map((m) => ({
        cls: String(m.cls ?? ""),
        method: String(m.method ?? ""),
        start: Number(m.start),
        end: Number(m.end),
        lines: numbers(m.lines),
        blind: numbers(m.blind),
      }));
    }
  }
  return { files, stops, problems: strings(value.problems), modules: strings(value.modules) };
}

/** One stdout line of the host as a debugger event - undefined otherwise. */
export function parseDebugLine(line: string): Record<string, unknown> | undefined {
  const text = line.replace(/\r$/, "");
  if (!text.startsWith(DEBUG_PREFIX)) {
    return undefined;
  }
  try {
    const value: unknown = JSON.parse(text.slice(DEBUG_PREFIX.length));
    return isRecord(value) && value.type === "debug" && typeof value.event === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------- breakpoints

export interface BreakpointRequest {
  line: number;
  condition?: string;
}

export interface BreakpointVerdict {
  /** Where it really sits: the line asked for, or the next statement. */
  line: number;
  verified: boolean;
  message?: string;
}

/**
 * Where each breakpoint of one file sits. The playground's rule (its
 * workbench/debugger.mjs `verify`): a breakpoint on a line the debugger
 * cannot stop at - a comment, a DATA, an ELSE - moves to the next statement of
 * the same method, as SAP's does, but never over a statement the transpiler
 * gave no line (it would stop somewhere else than asked), and never onto a
 * line another breakpoint of the file holds; outside any method it is not
 * verified. `file` undefined: the file is not part of the build.
 */
export function verifyBreakpoints(
  file: string | undefined,
  requested: readonly BreakpointRequest[],
  stops: Stops
): BreakpointVerdict[] {
  if (file === undefined) {
    return requested.map((bp) => ({
      line: bp.line,
      verified: false,
      message:
        "not part of the local build - only the workspace's own classes in the folder the local backend built are stepped",
    }));
  }
  const methods = stops[file];
  if (!methods || methods.length === 0) {
    return requested.map((bp) => ({
      line: bp.line,
      verified: false,
      message: "this file has no ABAP the debugger runs",
    }));
  }
  const asked = new Set(requested.map((bp) => bp.line));
  const taken = new Set<number>();
  return requested.map((bp) => {
    const method = methods.find((m) => bp.line >= m.start && bp.line <= m.end);
    if (!method) {
      return { line: bp.line, verified: false, message: "not inside a method" };
    }
    if (method.lines.includes(bp.line)) {
      taken.add(bp.line);
      return { line: bp.line, verified: true };
    }
    const blind = method.blind ?? [];
    if (blind.includes(bp.line)) {
      return {
        line: bp.line,
        verified: false,
        message: "the transpiler gives this statement no line, so the debugger cannot stop there",
      };
    }
    const next = method.lines.find((l) => l > bp.line);
    const skipped = next !== undefined && blind.some((l) => l > bp.line && l < next);
    if (next !== undefined && !skipped && !asked.has(next) && !taken.has(next)) {
      taken.add(next);
      return { line: next, verified: true };
    }
    return {
      line: bp.line,
      verified: false,
      message: skipped
        ? "the next statement has no line the debugger can stop at, and a stop further down would not be the one asked for"
        : "no statement the debugger can stop at on this line or below it in the method",
    };
  });
}

/** The build's file name for a workspace path - undefined when the path is
 *  not one of the files the host instrumented. */
export function buildFileOf(
  workspacePath: string,
  files: Record<string, string>,
  platform: NodeJS.Platform = process.platform
): string | undefined {
  const norm = (p: string) => {
    const resolved = path.resolve(p);
    return platform === "win32" || platform === "darwin" ? resolved.toLowerCase() : resolved;
  };
  const want = norm(workspacePath);
  for (const [name, file] of Object.entries(files)) {
    if (norm(file) === want) {
      return name;
    }
  }
  return undefined;
}

// ---------------------------------------------------------------- values

/** One value as the host describes it (the playground's `describeNode`). */
export interface ValueNode {
  name: string;
  path: string;
  type?: string;
  value?: string;
  open?: "fields" | "rows" | "attributes" | "target";
  size?: number;
  kind?: string;
  visibility?: string;
  static?: boolean;
  editable?: boolean;
  length?: number;
}

/** What a node shows in the value column: the value as the host wrote it
 *  (an empty one as `""`), a container by its size. */
export function displayValue(node: ValueNode): string {
  if (node.value !== undefined) {
    const cut = node.length !== undefined ? ` … (${node.length} characters)` : "";
    return node.value === "" ? '""' : `${node.value}${cut}`;
  }
  if (node.open === "rows") {
    return `${node.size ?? 0} rows`;
  }
  if (node.open === "fields") {
    return `${node.size ?? 0} fields`;
  }
  return "";
}

// ---------------------------------------------------------------- the session

/** A DAP message, loosely typed - the protocol's shapes are JSON. */
export interface DapMessage {
  seq: number;
  type: "request" | "response" | "event";
  [key: string]: unknown;
}

interface DapRequest {
  seq: number;
  command: string;
  arguments?: Record<string, unknown>;
}

/** How the session reaches the host: one stdin line per command. */
export interface DebugHostLink {
  send(line: string): boolean;
}

/** The plumbing behind the requests that start and end things. */
export interface SessionHooks {
  /** Build and start the host with the debugger, then `attach` it. Rejects
   *  with the reason it could not. */
  launch(args: Record<string, unknown>): Promise<void>;
  /** Breakpoints are in: load the app. */
  configurationDone(): Promise<void>;
  /** The session ends (the host keeps running, without breakpoints). */
  end(): void;
}

type Handle =
  | { kind: "scope"; frame: number; scope: "locals" | "me" | "system" }
  | { kind: "node"; frame: number; node: ValueNode };

interface PausedEvent {
  reason: string;
  detail?: string;
  file: string;
  line: number;
  frames: { index: number; cls: string; method: string; file: string; line: number }[];
}

interface FrameVariables {
  locals: ValueNode[];
  me: ValueNode[];
  system: ValueNode[];
  staticMethod?: boolean;
}

const STOP_REASON: Record<string, string> = {
  breakpoint: "breakpoint",
  step: "step",
  pause: "pause",
  raise: "exception",
  break: "breakpoint",
  watch: "data breakpoint",
};

const RESUME_HOW: Record<string, string> = { continue: "run", next: "over", stepIn: "into", stepOut: "return" };

/**
 * What leaves a host with the debugger to run on without one (F9 goes on
 * using it): `suspend` keeps every statement from stopping - a step under
 * way, a BREAK-POINT in the code - until the next session's `options`, and a
 * Pause asked for while nothing ran is taken back. Without them the next
 * click in the app stopped where no debugger showed it, and the app hung.
 */
const SILENCE: readonly { cmd: string; args: Record<string, unknown> }[] = [
  { cmd: "breakpoints", args: { list: [] } },
  { cmd: "options", args: { raise: false, statements: false, suspend: true } },
  { cmd: "unpause", args: {} },
];

/** Silences a host no debug session is there for. */
export function silenceHost(host: DebugHostLink): void {
  for (const { cmd, args } of SILENCE) {
    host.send(JSON.stringify({ id: 0, cmd, args }));
  }
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class LocalDebugSession {
  private seq = 1;
  private host: DebugHostLink | undefined;
  private info: LocalDebugInfo | undefined;
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout; answered?: () => void }
  >();
  /** Workspace path -> the breakpoints asked for, in the editor's order. */
  private readonly requested = new Map<string, BreakpointRequest[]>();
  /** Workspace path -> the DAP ids of its breakpoints, same order. */
  private readonly ids = new Map<string, number[]>();
  private nextBreakpointId = 1;
  private raise = false;
  private paused: PausedEvent | undefined;
  private readonly frames = new Map<number, FrameVariables>();
  private handles = new Map<number, Handle>();
  private nextHandle = 1;
  private ended = false;
  /** Disconnected or terminated - a host that gets ready later is not ours. */
  private closed = false;

  constructor(
    private readonly emit: (message: DapMessage) => void,
    private readonly hooks: SessionHooks
  ) {}

  /** Whether the program is stopped at a breakpoint right now. */
  get isPaused(): boolean {
    return this.paused !== undefined;
  }

  // ------------------------------------------------------------ the host

  /** A (new) host with the debugger: everything set so far goes to it, and
   *  the breakpoints are verified against its build. */
  async attach(host: DebugHostLink, info: LocalDebugInfo): Promise<void> {
    if (this.closed) {
      return;
    }
    this.host = host;
    this.info = info;
    this.paused = undefined;
    this.resetHandles();
    await this.sendBreakpoints(true);
    await this.command("options", { raise: this.raise }).catch(() => undefined);
  }

  /** The host is gone - for good (`final`), or to be built again. */
  detach(why: string, final: boolean): void {
    this.host = undefined;
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error(`the local backend stopped (${why})`));
      this.pending.delete(id);
    }
    if (this.paused) {
      this.paused = undefined;
      this.event("continued", { threadId: THREAD_ID, allThreadsContinued: true });
    }
    this.resetHandles();
    if (final && !this.ended) {
      this.event("output", { category: "console", output: `The local backend stopped (${why}).\n` });
      this.ended = true;
      this.event("terminated", {});
    }
  }

  /** One event the host printed (`parseDebugLine`). */
  hostEvent(message: Record<string, unknown>): void {
    switch (message.event) {
      case "reply": {
        const p = this.pending.get(Number(message.id));
        if (!p) {
          return;
        }
        this.pending.delete(Number(message.id));
        clearTimeout(p.timer);
        if (message.ok) {
          p.answered?.();
          p.resolve(message.value);
        } else {
          p.reject(new Error(String(message.error ?? "the debugger refused")));
        }
        return;
      }
      case "paused": {
        this.paused = {
          reason: String(message.reason ?? ""),
          detail: typeof message.detail === "string" ? message.detail : undefined,
          file: String(message.file ?? ""),
          line: Number(message.line),
          frames: Array.isArray(message.frames)
            ? message.frames.filter(isRecord).map((f) => ({
                index: Number(f.index),
                cls: String(f.cls ?? ""),
                method: String(f.method ?? ""),
                file: String(f.file ?? ""),
                line: Number(f.line),
              }))
            : [],
        };
        this.resetHandles();
        if (isRecord(message.variables)) {
          this.frames.set(Number(message.variables.index), message.variables as unknown as FrameVariables);
        }
        const reason = STOP_REASON[this.paused.reason] ?? "pause";
        const description =
          this.paused.reason === "break" ? "BREAK-POINT" : this.paused.reason === "raise" ? "RAISE EXCEPTION" : undefined;
        this.event("stopped", {
          reason,
          threadId: THREAD_ID,
          allThreadsStopped: true,
          ...(description ? { description } : {}),
          ...(this.paused.detail ? { text: this.paused.detail } : {}),
        });
        return;
      }
      case "resumed": {
        if (this.paused) {
          this.paused = undefined;
          this.resetHandles();
          this.event("continued", { threadId: THREAD_ID, allThreadsContinued: true });
        }
        return;
      }
      default:
        return;
    }
  }

  /** `answered` runs the moment the host's reply is read, before the next
   *  event of the same chunk is - what awaits the promise runs after it. */
  private command(cmd: string, args: Record<string, unknown> = {}, answered?: () => void): Promise<unknown> {
    const host = this.host;
    if (!host) {
      return Promise.reject(new Error("the local backend is not running with the debugger"));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`the local backend did not answer ${cmd} within ${REPLY_TIMEOUT_MS / 1000} s`));
      }, REPLY_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer, answered });
      if (!host.send(JSON.stringify({ id, cmd, args }))) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new Error("the local backend cannot be reached"));
      }
    });
  }

  // ------------------------------------------------------------ DAP out

  private event(event: string, body: Record<string, unknown>): void {
    this.emit({ seq: this.seq++, type: "event", event, body });
  }

  private respond(req: DapRequest, body: Record<string, unknown> = {}): void {
    this.emit({ seq: this.seq++, type: "response", request_seq: req.seq, command: req.command, success: true, body });
  }

  private fail(req: DapRequest, message: string): void {
    this.emit({
      seq: this.seq++,
      type: "response",
      request_seq: req.seq,
      command: req.command,
      success: false,
      message,
      body: { error: { id: 1, format: message, showUser: req.command === "launch" } },
    });
  }

  // ------------------------------------------------------------ DAP in

  /** One DAP request. Never throws: a failure is the request's error response. */
  async handle(message: DapMessage): Promise<void> {
    if (message.type !== "request") {
      return;
    }
    const req = message as unknown as DapRequest;
    const args = req.arguments ?? {};
    try {
      switch (req.command) {
        case "initialize":
          return this.respond(req, {
            supportsConfigurationDoneRequest: true,
            supportsConditionalBreakpoints: true,
            supportsEvaluateForHovers: true,
            supportsSetVariable: true,
            supportsTerminateRequest: true,
            exceptionBreakpointFilters: [
              {
                filter: "raise",
                label: "RAISE EXCEPTION",
                description: "Stop where the workspace's own code raises an exception",
                default: false,
              },
            ],
          });
        case "launch":
          await this.hooks.launch(args);
          if (this.closed) {
            throw new Error("the debug session was stopped while the local backend started");
          }
          this.respond(req);
          this.event("initialized", {});
          return;
        case "setBreakpoints":
          return this.respond(req, { breakpoints: await this.setBreakpoints(args) });
        case "setExceptionBreakpoints":
          this.raise = strings(args.filters).includes("raise");
          if (this.host) {
            await this.command("options", { raise: this.raise });
          }
          return this.respond(req);
        case "configurationDone":
          await this.hooks.configurationDone();
          return this.respond(req);
        case "threads":
          return this.respond(req, { threads: [{ id: THREAD_ID, name: "abap2UI5 (local backend)" }] });
        case "stackTrace":
          return this.respond(req, this.stackTrace());
        case "scopes":
          return this.respond(req, { scopes: await this.scopes(Number(args.frameId)) });
        case "variables":
          return this.respond(req, { variables: await this.variables(args) });
        case "continue":
        case "next":
        case "stepIn":
        case "stepOut":
          return await this.resume(RESUME_HOW[req.command], () =>
            this.respond(req, req.command === "continue" ? { allThreadsContinued: true } : {})
          );
        case "pause":
          await this.command("pause");
          return this.respond(req);
        case "evaluate":
          return this.respond(req, await this.evaluate(args));
        case "setVariable":
          return this.respond(req, await this.setVariable(args));
        case "disconnect":
        case "terminate":
          await this.end();
          this.respond(req);
          if (req.command === "terminate" && !this.ended) {
            this.ended = true;
            this.event("terminated", {});
          }
          return;
        default:
          return this.fail(req, `${req.command} is not supported by the abap2UI5 local debugger`);
      }
    } catch (e) {
      this.fail(req, errorText(e));
    }
  }

  private async setBreakpoints(args: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    const source = isRecord(args.source) ? args.source : {};
    const file = typeof source.path === "string" ? source.path : "";
    const wanted = (Array.isArray(args.breakpoints) ? args.breakpoints : []).filter(isRecord).map((b) => ({
      line: Number(b.line),
      condition: typeof b.condition === "string" && b.condition.trim() ? b.condition.trim() : undefined,
    }));
    this.requested.set(file, wanted);
    const ids = wanted.map(() => this.nextBreakpointId++);
    this.ids.set(file, ids);
    const verdicts = await this.sendBreakpoints(false);
    return (verdicts.get(file) ?? []).map((v, i) => ({ id: ids[i], ...v }));
  }

  /**
   * Verifies every file's breakpoints against the build and sends the
   * verified ones to the host; a condition the host cannot parse unverifies
   * its breakpoint. `announce`: report each one as changed (after a new
   * host attached).
   */
  private async sendBreakpoints(announce: boolean): Promise<Map<string, BreakpointVerdict[]>> {
    const verdicts = new Map<string, BreakpointVerdict[]>();
    const list: { file: string; line: number; condition?: string; key: string; at: number }[] = [];
    for (const [file, wanted] of this.requested) {
      if (!this.info || !this.host) {
        verdicts.set(
          file,
          wanted.map((bp) => ({ line: bp.line, verified: false, message: "the local backend is not running with the debugger" }))
        );
        continue;
      }
      const name = buildFileOf(file, this.info.files);
      const result = verifyBreakpoints(name, wanted, this.info.stops);
      verdicts.set(file, result);
      result.forEach((v, at) => {
        if (v.verified && name) {
          list.push({ file: name, line: v.line, condition: wanted[at].condition, key: file, at });
        }
      });
    }
    if (this.host) {
      try {
        const problems = await this.command("breakpoints", {
          list: list.map(({ file, line, condition }) => ({ file, line, ...(condition ? { condition } : {}) })),
        });
        for (const p of Array.isArray(problems) ? problems.filter(isRecord) : []) {
          const hit = list.find((b) => b.file === p.file && b.line === p.line);
          const v = hit && verdicts.get(hit.key)?.[hit.at];
          if (v) {
            v.verified = false;
            v.message = `the condition cannot be used: ${String(p.error)}`;
          }
        }
      } catch {
        /* the host went away; the next attach sends them again */
      }
    }
    if (announce) {
      for (const [file, list] of verdicts) {
        const ids = this.ids.get(file) ?? [];
        list.forEach((v, i) => {
          if (ids[i] !== undefined) {
            this.event("breakpoint", { reason: "changed", breakpoint: { id: ids[i], ...v } });
          }
        });
      }
    }
    return verdicts;
  }

  private sourceOf(file: string): Record<string, unknown> {
    const full = this.info?.files[file];
    return full ? { name: path.basename(full), path: full } : { name: file };
  }

  private stackTrace(): Record<string, unknown> {
    if (!this.paused) {
      return { stackFrames: [], totalFrames: 0 };
    }
    const stackFrames: Record<string, unknown>[] = this.paused.frames.map((f) => ({
      id: f.index + 1,
      name: `${f.cls}->${f.method}`,
      source: this.sourceOf(f.file),
      line: f.line,
      column: 1,
    }));
    // what called the workspace's code - the framework, not stepped into
    stackFrames.push({ id: 100_000, name: "abap2UI5 framework (not stepped)", line: 0, column: 0, presentationHint: "label" });
    return { stackFrames, totalFrames: stackFrames.length };
  }

  private async frameVariables(index: number): Promise<FrameVariables> {
    const known = this.frames.get(index);
    if (known) {
      return known;
    }
    const value = (await this.command("frame", { index })) as FrameVariables;
    this.frames.set(index, value);
    return value;
  }

  private handleFor(h: Handle): number {
    const id = this.nextHandle++;
    this.handles.set(id, h);
    return id;
  }

  private resetHandles(): void {
    this.handles = new Map();
    this.frames.clear();
  }

  private async scopes(frameId: number): Promise<Record<string, unknown>[]> {
    if (!this.paused || frameId === 100_000) {
      return [];
    }
    const frame = frameId - 1;
    const vars = await this.frameVariables(frame);
    return [
      { name: "Locals", presentationHint: "locals", variablesReference: this.handleFor({ kind: "scope", frame, scope: "locals" }), expensive: false },
      {
        name: vars.staticMethod ? "Static Attributes" : "Me",
        variablesReference: this.handleFor({ kind: "scope", frame, scope: "me" }),
        expensive: false,
      },
      { name: "System Fields (sy)", variablesReference: this.handleFor({ kind: "scope", frame, scope: "system" }), expensive: false },
    ];
  }

  private variableOf(frame: number, node: ValueNode): Record<string, unknown> {
    const kind = node.kind ? ` (${node.kind})` : node.visibility && node.visibility !== "public" ? ` (${node.visibility})` : "";
    return {
      name: `${node.name}${kind}`,
      value: displayValue(node),
      ...(node.type ? { type: node.type } : {}),
      evaluateName: node.path,
      variablesReference: node.open ? this.handleFor({ kind: "node", frame, node }) : 0,
      ...(node.open === "rows" ? { indexedVariables: node.size ?? 0 } : {}),
      ...(node.open === "fields" ? { namedVariables: node.size ?? 0 } : {}),
      ...(node.editable ? {} : { presentationHint: { attributes: ["readOnly"] } }),
    };
  }

  private async variables(args: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    const h = this.handles.get(Number(args.variablesReference));
    if (!h || !this.paused) {
      return [];
    }
    if (h.kind === "scope") {
      const vars = await this.frameVariables(h.frame);
      return (vars[h.scope] ?? []).map((n) => this.variableOf(h.frame, n));
    }
    const start = Number.isInteger(args.start) ? Number(args.start) : 0;
    const total = h.node.open === "rows" ? (h.node.size ?? 0) : Infinity;
    const count = Number.isInteger(args.count) && Number(args.count) > 0 ? Number(args.count) : total;
    const out: ValueNode[] = [];
    for (let offset = start; ; offset += ROW_BLOCK) {
      const answer = (await this.command("expand", { index: h.frame, path: h.node.path, offset })) as {
        children?: ValueNode[];
        total?: number;
      };
      const children = answer.children ?? [];
      out.push(...children);
      if (h.node.open !== "rows" || children.length === 0 || out.length >= count || offset + ROW_BLOCK >= (answer.total ?? 0)) {
        break;
      }
    }
    return out.slice(0, h.node.open === "rows" ? count : undefined).map((n) => this.variableOf(h.frame, n));
  }

  /**
   * Lets the program go on. The next stop is often in the same chunk of the
   * host's output as the reply (a step to the next statement takes no time),
   * so the old stop is forgotten and the request answered with the reply, not
   * after it: later would forget the new stop instead, and VS Code, which
   * marks the thread as running when a step is answered, would hide it.
   */
  private async resume(how: string, respond: () => void): Promise<void> {
    if (!this.paused) {
      return respond();
    }
    await this.command("resume", { how }, () => {
      this.paused = undefined;
      this.resetHandles();
      respond();
    });
  }

  private frameIndex(frameId: unknown): number | undefined {
    return Number.isInteger(frameId) && Number(frameId) !== 100_000 ? Number(frameId) - 1 : undefined;
  }

  private async evaluate(args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const expression = String(args.expression ?? "").trim();
    if (!this.paused) {
      throw new Error("the program is not stopped");
    }
    const index = this.frameIndex(args.frameId) ?? this.paused.frames[0]?.index;
    let node: ValueNode | undefined;
    if (args.context === "hover") {
      node = (await this.command("hover", { index, path: expression })) as ValueNode | undefined;
      if (!node) {
        throw new Error(`${expression} has no value here`);
      }
    } else {
      const [answer] = (await this.command("watch", { index, paths: [expression] })) as { node?: ValueNode; error?: string }[];
      if (!answer?.node) {
        throw new Error(
          `${answer?.error ?? `${expression} has no value here`} - a watch is a variable path (lv_x, ls_s-comp, lt_t[ 2 ], me->attr), not an expression`
        );
      }
      node = answer.node;
    }
    const v = this.variableOf(index ?? 0, node);
    return { result: v.value, type: v.type, variablesReference: v.variablesReference, ...(v.indexedVariables !== undefined ? { indexedVariables: v.indexedVariables } : {}) };
  }

  private async setVariable(args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const h = this.handles.get(Number(args.variablesReference));
    if (!h || !this.paused) {
      throw new Error("the program is not stopped");
    }
    const name = String(args.name ?? "").replace(/ \([^)]*\)$/, "");
    let parent: ValueNode[];
    if (h.kind === "scope") {
      parent = (await this.frameVariables(h.frame))[h.scope] ?? [];
    } else {
      // a table's rows are named by their number and come in blocks: start at the one asked for
      const offset = h.node.open === "rows" ? Math.max(0, (Number(name) || 1) - 1) : 0;
      parent = ((await this.command("expand", { index: h.frame, path: h.node.path, offset })) as { children?: ValueNode[] }).children ?? [];
    }
    const target = parent.find((n) => n.name === name);
    if (!target) {
      throw new Error(`${name} is not here`);
    }
    const node = (await this.command("set", { index: h.frame, path: target.path, value: String(args.value ?? "") })) as ValueNode;
    this.frames.delete(h.frame);
    return { value: displayValue(node), ...(node.type ? { type: node.type } : {}) };
  }

  /** The session ends: nothing stops the program any more, and it goes on. */
  private async end(): Promise<void> {
    this.closed = true;
    if (this.host) {
      const quiet = () => undefined;
      for (const { cmd, args } of SILENCE) {
        await this.command(cmd, args).catch(quiet);
      }
      if (this.paused) {
        await this.command("resume", { how: "run" }).catch(quiet);
      }
    }
    this.paused = undefined;
    this.host = undefined;
    this.hooks.end();
  }
}
