import * as path from "path";
import { partOfFileName } from "./adtmessages";
import { capText } from "./chattools";
import { textResult, type McpTool, type McpToolResult } from "./mcprpc";
import type { ActivationRecord, PushOutcome } from "./pushflow";
import { discoverTests } from "./unitdiscovery";
import { outcomesFor, type UnitResult, type UnitStatus } from "./unitresults";
import { classOfFile, testIncludeFor } from "./unitrunner";

/*
 * The agent's back channel - three tools of the abap2UI5 System MCP server
 * (`mcpsystem.ts`) that tell an agent what happened to the code it wrote:
 *
 *   - `get_activation_result` (read-only): the window's last Push and
 *     Activate outcome per class - system, time, success, and every message
 *     with severity, text, workspace-relative file and line, exactly what
 *     Problems shows (T09). Memory only (`ActivationLog` in pushflow.ts).
 *   - `push_and_activate` (acting on the system): the class file(s) on disk
 *     pushed and activated through `pushflow.ts` - the SAME flow the command
 *     runs, so every guard of the user's path applies - answering with the
 *     same record. Off until `abap2ui5.agent.enablePush` is on.
 *   - `run_workspace_unit_tests` (acting on this machine only): the
 *     workspace's ABAP Unit tests through the runner the Testing view uses
 *     (`unitrunner.ts`, `unitresults.ts`), per test class and method with
 *     status, message, file and line. NOT `run_unit_tests`: mcp-server,
 *     which this extension registers in the same window, has a tool of that
 *     name for its deployed sandbox - two tools, one name, two meanings is a
 *     coin toss for the agent (the reason `run_app_on_system` is not
 *     `run_app`).
 *
 * Not language model tools: the chat tools (chattools.ts) are what NO MCP
 * server offers, so nothing is offered twice and nothing that acts needs its
 * gates a second time (T10, option a).
 *
 * `vscode`-free: what each tool accepts, refuses and answers is decided
 * here over injected `AgentLoopDeps` - covered by the test suite.
 */

export const ACTIVATION_RESULT_TOOL = "get_activation_result";
export const PUSH_TOOL = "push_and_activate";
export const UNIT_TESTS_TOOL = "run_workspace_unit_tests";

/** Every tool name of this module, in the order tools/list shows them. */
export const AGENT_LOOP_TOOL_NAMES = [ACTIVATION_RESULT_TOOL, PUSH_TOOL, UNIT_TESTS_TOOL] as const;

/** The setting that allows `push_and_activate`, under the `abap2ui5.`
 *  prefix. Its own switch rather than `agent.enableAppTools`: that one lets
 *  an agent operate APPS, this one lets it replace a class's SOURCE on the
 *  system - somebody who allowed the first has not allowed the second. */
export const ENABLE_PUSH_KEY = "agent.enablePush";

/** At most this many classes per call - each may ask the user. */
export const MAX_PUSH_FILES = 10;

/** What `push_and_activate` says while the setting is off. Listed anyway,
 *  for the reason `DISABLED_MESSAGE` (agentapps.ts) gives. */
export const PUSH_DISABLED_MESSAGE =
  "push_and_activate is switched off. It writes the class files on disk to the REAL SAP " +
  "system as the configured user and activates them. To allow it, set " +
  '"abap2ui5.agent.enablePush": true in the VS Code User settings (a workspace cannot set ' +
  "it). Nothing was sent.";

export const PUSH_RESTRICTED =
  "push_and_activate is not available in Restricted Mode: it writes source to the system as " +
  "the user. The user trusts the workspace first. Nothing was sent.";

export const UNIT_TESTS_RESTRICTED =
  "run_workspace_unit_tests is not available in Restricted Mode: the tests transpile and " +
  "execute this repository's code. The user trusts the workspace first. Nothing was run.";

/** A failure's text is the transpiled test's whole JavaScript error; past
 *  this it is cut. */
const MESSAGE_CAP = 2000;

// ---------------------------------------------------------------------------
// What the window hands in
// ---------------------------------------------------------------------------

export interface WorkspaceFolderRef {
  name: string;
  /** Absolute path. */
  path: string;
}

/** What one unit-test run asks for. */
export interface UnitTestTarget {
  /** The workspace folder the runner runs in. */
  cwd: string;
  /** The class (or its test include) to run alone. */
  classFile?: string;
}

/** What one unit-test run came to. */
export interface UnitRun {
  results: UnitResult[];
  /** The test includes the run covers, with their text - where each test
   *  method is declared. */
  includes: Array<{ file: string; text: string }>;
}

export interface AgentLoopDeps {
  /** `workspace.isTrusted`. */
  trusted(): boolean;
  /** `abap2ui5.agent.enablePush`, read per call. */
  pushEnabled(): boolean;
  /** The workspace folders on disk. */
  folders(): WorkspaceFolderRef[];
  exists(file: string): boolean;
  /** A path as the user reads it (workspace-relative). */
  relative(file: string): string;
  /** The window's activation records (newest first), `className`'s only
   *  when one is named. */
  activations(className?: string): ActivationRecord[];
  /** Push and Activate of the class `file` belongs to, as an agent's call. */
  push(file: string): Promise<PushOutcome>;
  /** Runs the runner once. */
  runUnitTests(target: UnitTestTarget): Promise<UnitRun>;
  log(message: string): void;
}

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

/** Within `dir` (or `dir` itself). */
function inside(dir: string, file: string): boolean {
  const rel = path.relative(dir, file);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/**
 * A file argument as an absolute path inside a workspace folder: absolute,
 * relative to a folder, or (multi-root) starting with a folder's name, the
 * way the editor writes workspace-relative paths. A path outside every
 * folder is refused - the tools act on the workspace, not on the disk.
 */
export function resolveWorkspaceFile(
  arg: string,
  folders: readonly WorkspaceFolderRef[],
  exists: (file: string) => boolean
): { file: string; folder: WorkspaceFolderRef } | { refused: string } {
  const wanted = arg.trim();
  if (!wanted) {
    return { refused: "an empty file name" };
  }
  if (!folders.length) {
    return { refused: "no workspace folder is open on disk" };
  }
  const candidates: string[] = [];
  if (path.isAbsolute(wanted)) {
    candidates.push(path.normalize(wanted));
  } else {
    const [first, ...rest] = wanted.split(/[\\/]/);
    for (const folder of folders) {
      if (rest.length && first === folder.name) {
        candidates.push(path.resolve(folder.path, ...rest));
      }
    }
    for (const folder of folders) {
      candidates.push(path.resolve(folder.path, wanted));
    }
  }
  const contained = candidates
    .map((file) => ({ file, folder: folders.find((f) => inside(f.path, file)) }))
    .filter((c): c is { file: string; folder: WorkspaceFolderRef } => !!c.folder);
  if (!contained.length) {
    return { refused: `${wanted} is outside the workspace folders` };
  }
  const found = contained.find((c) => exists(c.file));
  return found ?? { refused: `${wanted} does not exist in the workspace` };
}

/** `files` as a list of strings - a single string counts as one. */
export function filesArgument(value: unknown): string[] | { refused: string } {
  const list = typeof value === "string" ? [value] : value;
  if (!Array.isArray(list) || !list.length) {
    return { refused: "files is required: a list of class files, e.g. [\"src/zcl_my_app.clas.abap\"]" };
  }
  if (!list.every((entry) => typeof entry === "string" && entry.trim())) {
    return { refused: "files must be a list of non-empty file names" };
  }
  return list as string[];
}

/** The classes a push call means: one file per class (the first named),
 *  each resolved inside the workspace and a class file. */
export function pushTargets(
  files: readonly string[],
  folders: readonly WorkspaceFolderRef[],
  exists: (file: string) => boolean
): { targets: string[] } | { refused: string } {
  const targets: string[] = [];
  const bases = new Set<string>();
  for (const name of files) {
    const resolved = resolveWorkspaceFile(name, folders, exists);
    if ("refused" in resolved) {
      return { refused: `${resolved.refused} - nothing was pushed` };
    }
    const part = partOfFileName(resolved.file);
    if (!part) {
      return {
        refused:
          `${name} is not an ABAP class file (*.clas.abap, *.clas.locals_def.abap, ` +
          "*.clas.locals_imp.abap, *.clas.testclasses.abap) - nothing was pushed",
      };
    }
    const key = part.base.toLowerCase();
    if (!bases.has(key)) {
      bases.add(key);
      targets.push(resolved.file);
    }
  }
  if (targets.length > MAX_PUSH_FILES) {
    return { refused: `at most ${MAX_PUSH_FILES} classes per call - nothing was pushed` };
  }
  return { targets };
}

/** What `run_workspace_unit_tests` runs: one class, or a folder's src/. */
export function unitTestTarget(
  args: { file?: unknown; folder?: unknown },
  folders: readonly WorkspaceFolderRef[],
  exists: (file: string) => boolean
): UnitTestTarget | { refused: string } {
  const file = typeof args.file === "string" ? args.file.trim() : "";
  const folderName = typeof args.folder === "string" ? args.folder.trim() : "";
  if (file) {
    const resolved = resolveWorkspaceFile(file, folders, exists);
    if ("refused" in resolved) {
      return { refused: `${resolved.refused} - nothing was run` };
    }
    if (!classOfFile(resolved.file)) {
      return {
        refused: `${file} is neither a class (*.clas.abap) nor its test include (*.clas.testclasses.abap) - nothing was run`,
      };
    }
    const include = testIncludeFor(resolved.file) ?? resolved.file;
    if (!exists(include)) {
      return {
        refused:
          `${path.basename(resolved.file)} has no test include (${path.basename(include)}) - ` +
          "there are no unit tests to run",
      };
    }
    return { cwd: resolved.folder.path, classFile: resolved.file };
  }
  if (!folders.length) {
    return { refused: "no workspace folder is open on disk - nothing was run" };
  }
  if (folderName) {
    const folder = folders.find((f) => f.name === folderName);
    return folder
      ? { cwd: folder.path }
      : {
          refused: `no workspace folder '${folderName}' - open: ${folders.map((f) => `'${f.name}'`).join(", ")}`,
        };
  }
  if (folders.length > 1) {
    return {
      refused:
        "the workspace has several folders - name one with `folder` " +
        `(${folders.map((f) => `'${f.name}'`).join(", ")}) or a class with \`file\``,
    };
  }
  return { cwd: folders[0].path };
}

// ---------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------

/** JSON, capped like every chat answer. */
function jsonResult(value: unknown, isError = false): McpToolResult {
  const text = JSON.stringify(value, null, 2);
  const capped = capText(text);
  return textResult(
    capped.truncated
      ? `${capped.text}\n[Truncated: the answer is ${Math.round(capped.totalBytes / 1024)} KB - narrow the call.]`
      : text,
    isError
  );
}

/** One push call's answer per class. */
export function pushEntry(file: string, outcome: PushOutcome | undefined): Record<string, unknown> {
  if (!outcome) {
    return { file, status: "not-attempted", reason: "an earlier class of this call was declined" };
  }
  if (outcome.kind === "refused" || outcome.kind === "declined") {
    return { file, status: outcome.kind, reason: outcome.reason };
  }
  const { record } = outcome;
  return { file, status: record.outcome, ...record };
}

export interface UnitTestEntry {
  class: string;
  testClass: string;
  method: string;
  status: UnitStatus;
  fixture?: true;
  message?: string;
  expected?: string;
  actual?: string;
  file?: string;
  line?: number;
  /** `runner`: the line the runner reported; `declaration`: the method's
   *  declaration in the test include, because the runner reports none. */
  lineFrom?: "runner" | "declaration";
}

const cut = (message: string | undefined): string | undefined =>
  message === undefined || message.length <= MESSAGE_CAP
    ? message
    : `${message.slice(0, MESSAGE_CAP)}\n[cut at ${MESSAGE_CAP} characters]`;

/**
 * A run as one entry per test method of the includes it covers - the
 * runner's verdict where it names the method, "skipped" where it stopped
 * before it (never "passed"), the fixture that threw on its own entry, and
 * a class or run that broke as the error it is.
 */
export function unitTestReport(run: UnitRun, relative: (file: string) => string): Record<string, unknown> {
  const tests: UnitTestEntry[] = [];
  const covered = new Set<string>();
  for (const include of run.includes) {
    const cls = classOfFile(include.file) ?? "";
    covered.add(cls);
    const file = relative(include.file);
    const classes = discoverTests(include.text);
    const known = classes.flatMap((testClass) =>
      testClass.methods.map((method) => ({ cls, testClass: testClass.name, method: method.name, at: method.range }))
    );
    const outcomes = outcomesFor(run.results, known);
    known.forEach((test, i) => {
      const outcome = outcomes[i];
      const ownLine = outcome.line !== undefined && (!outcome.file || path.basename(outcome.file).toLowerCase() === path.basename(include.file).toLowerCase());
      tests.push({
        class: cls.toUpperCase(),
        testClass: test.testClass,
        method: test.method,
        status: outcome.status,
        ...(outcome.message !== undefined ? { message: cut(outcome.message) } : {}),
        ...(outcome.expected !== undefined ? { expected: outcome.expected, actual: outcome.actual } : {}),
        file,
        line: ownLine ? outcome.line : test.at.startLine + 1,
        lineFrom: ownLine ? "runner" : "declaration",
      });
    });
    for (const result of run.results) {
      if (!result.fixture || result.cls !== cls) {
        continue;
      }
      const testClass = classes.find((c) => c.name.toLowerCase() === result.testClass.toLowerCase());
      const fixture = testClass?.fixtures.find((f) => f.name.toLowerCase() === result.method.toLowerCase());
      const at = fixture?.range ?? testClass?.range;
      tests.push({
        class: cls.toUpperCase(),
        testClass: result.testClass,
        method: result.method,
        status: result.status,
        fixture: true,
        ...(result.message !== undefined ? { message: cut(result.message) } : {}),
        file,
        ...(result.line ? { line: result.line, lineFrom: "runner" as const } : at ? { line: at.startLine + 1, lineFrom: "declaration" as const } : {}),
      });
    }
  }
  // what the runner reported about a class whose include was not handed in
  for (const result of run.results) {
    if (!result.cls || covered.has(result.cls)) {
      continue;
    }
    tests.push({
      class: result.cls.toUpperCase(),
      testClass: result.testClass,
      method: result.method,
      status: result.status,
      ...(result.fixture ? { fixture: true as const } : {}),
      ...(result.message !== undefined ? { message: cut(result.message) } : {}),
      ...(result.file ? { file: result.file } : {}),
      ...(result.line ? { line: result.line, lineFrom: "runner" as const } : {}),
    });
  }
  const runWide = run.results.find((r) => !r.cls && r.status === "errored");
  const count = (status: UnitStatus) => tests.filter((t) => t.status === status).length;
  const failed = count("failed");
  const errored = count("errored");
  return {
    ok: !runWide && failed === 0 && errored === 0 && tests.length > 0,
    ...(runWide ? { error: cut(runWide.message) } : {}),
    passed: count("passed"),
    failed,
    errored,
    skipped: count("skipped"),
    tests,
    note:
      "The runner stops at the first failure: a method after it is skipped, not passed. It " +
      "reports no source line, so `line` is the test method's declaration unless `lineFrom` " +
      "says runner. Fix the first failure and run again.",
  };
}

// ---------------------------------------------------------------------------
// The tools
// ---------------------------------------------------------------------------

const MESSAGE_SHAPE =
  "each message with `severity` (error, warning, info), `text`, the workspace-relative abapGit " +
  "`file` it points into (<class>.clas.abap, .clas.locals_imp.abap, ...), `line` (1-based) and " +
  "`column` (0-based) - exactly what the Problems view shows";

export function createAgentLoopTools(deps: AgentLoopDeps): McpTool[] {
  return [
    {
      name: ACTIVATION_RESULT_TOOL,
      description:
        "The last Push and Activate outcome per class in this VS Code window - whether the user " +
        "pressed Ctrl+F3 on a class file or an agent called push_and_activate: `className`, " +
        "`system`, `time`, `caller` (user or agent), `outcome` (activated, activation-failed, " +
        "refused, failed), `success`, the `written` files, `transport`, `inactive` objects, and " +
        `\`messages\`, ${MESSAGE_SHAPE}. Use it after the user activated, to read the errors and ` +
        "fix the code. Kept in memory for this window only; an activation in another ABAP tool " +
        "is not seen. Read-only; no system contact.",
      inputSchema: {
        type: "object",
        properties: {
          class: {
            type: "string",
            description: "Optional class name, e.g. ZCL_MY_APP - only its outcome. Omit for every class.",
          },
        },
      },
      handler: async (args) => {
        const className = typeof args.class === "string" ? args.class.trim() : "";
        const records = deps.activations(className || undefined);
        if (!records.length) {
          return textResult(
            className
              ? `No Push and Activate of ${className.toUpperCase()} ran in this window yet.`
              : "No Push and Activate ran in this window yet - an activation in another ABAP tool is not seen here."
          );
        }
        return jsonResult({ activations: records });
      },
    },
    {
      name: PUSH_TOOL,
      description:
        "Pushes ABAP class files on disk to the ACTIVE SAP system and activates them - the " +
        'extension\'s own "Push and Activate" (Ctrl+F3), with every question it asks: the user ' +
        "confirms the first push of a class to a system, every later one while " +
        "abap2ui5.agent.confirmActions is on, a push over a change made on the server since, and " +
        "names the transport request when the system wants one - in a dialog; you cannot answer " +
        "them, and no answer within two minutes declines. `files`: one file per class (any of " +
        "its abapGit files: .clas.abap, .clas.locals_def.abap, .clas.locals_imp.abap, " +
        ".clas.testclasses.abap); all parts of the class go, only what differs from the server " +
        "is written. The class must exist on the system. Answers per class with the outcome of " +
        `get_activation_result: \`status\`, \`success\`, \`messages\` (${MESSAGE_SHAPE}) - or ` +
        "`refused` / `declined` with the reason. Refused: in Restricted Mode, on a production " +
        "system, while the file has unsaved changes in the editor. Writes FOR REAL on the active " +
        "SAP system as the configured user - only push what the user asked for. Answers only " +
        "while the user allows it (setting abap2ui5.agent.enablePush).",
      inputSchema: {
        type: "object",
        properties: {
          files: {
            type: "array",
            items: { type: "string" },
            description:
              "The class files, workspace-relative or absolute, e.g. [\"src/zcl_my_app.clas.abap\"] - " +
              `one per class, at most ${MAX_PUSH_FILES}.`,
          },
        },
        required: ["files"],
      },
      handler: async (args) => {
        if (!deps.trusted()) {
          return textResult(PUSH_RESTRICTED, true);
        }
        if (!deps.pushEnabled()) {
          return textResult(PUSH_DISABLED_MESSAGE, true);
        }
        const files = filesArgument(args.files);
        if ("refused" in files) {
          return textResult(files.refused, true);
        }
        const planned = pushTargets(files, deps.folders(), (f) => deps.exists(f));
        if ("refused" in planned) {
          return textResult(planned.refused, true);
        }
        const results: Array<Record<string, unknown>> = [];
        let stopped = false;
        for (const target of planned.targets) {
          const shown = deps.relative(target);
          if (stopped) {
            results.push(pushEntry(shown, undefined));
            continue;
          }
          const outcome = await deps.push(target);
          // the user said no: the next class is not put to them as well
          stopped = outcome.kind === "declined";
          results.push(pushEntry(shown, outcome));
        }
        return jsonResult({ results });
      },
    },
    {
      name: UNIT_TESTS_TOOL,
      description:
        "Runs the ABAP Unit tests of the WORKSPACE's classes on this machine, without a system - " +
        'the runner the Testing view and "Run Unit Tests (No System)" use (mcp-server\'s ' +
        "abap2ui5-unit: the framework at the release abaplint.jsonc pins, the classes " +
        "transpiled, the tests run in Node). `file`: a class or its test include for that " +
        "class alone; omit it for every class under the folder's src/ (`folder` names the " +
        "workspace folder when there are several). Answers `ok`, the counts, and `tests`: one " +
        "entry per test method with `class`, `testClass`, `method`, `status` (passed, failed, " +
        "errored, skipped), `message` (with `expected`/`actual` of a failed assert_equals), " +
        "`file` and `line`. The runner stops at the first failure. The first run clones and " +
        "builds the framework and can take minutes. Executes the repository's code locally; " +
        "refused in Restricted Mode. Not the abap2UI5 server's sandbox `run_unit_tests`, which " +
        "runs the deployed sandbox apps.",
      inputSchema: {
        type: "object",
        properties: {
          file: {
            type: "string",
            description:
              "Optional class file or its test include, e.g. src/zcl_my_app.clas.abap. Omit for every class.",
          },
          folder: {
            type: "string",
            description: "Optional workspace folder name, when the workspace has several and no `file` is given.",
          },
        },
      },
      handler: async (args) => {
        if (!deps.trusted()) {
          return textResult(UNIT_TESTS_RESTRICTED, true);
        }
        const target = unitTestTarget(args, deps.folders(), (f) => deps.exists(f));
        if ("refused" in target) {
          return textResult(target.refused, true);
        }
        deps.log(
          `agent: unit tests ${target.classFile ? `of ${deps.relative(target.classFile)}` : `in ${target.cwd}`}`
        );
        const run = await deps.runUnitTests(target);
        return jsonResult(unitTestReport(run, (f) => deps.relative(f)));
      },
    },
  ];
}
