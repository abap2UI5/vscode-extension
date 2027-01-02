import { settingsOf } from "../manifestsettings";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as path from "path";
import {
  ACTIVATION_RESULT_TOOL,
  AGENT_LOOP_TOOL_NAMES,
  AgentLoopDeps,
  createAgentLoopTools,
  ENABLE_PUSH_KEY,
  filesArgument,
  MAX_PUSH_FILES,
  PUSH_DISABLED_MESSAGE,
  PUSH_RESTRICTED,
  PUSH_TOOL,
  pushTargets,
  resolveWorkspaceFile,
  UNIT_TESTS_RESTRICTED,
  UNIT_TESTS_TOOL,
  unitTestReport,
  unitTestTarget,
} from "../agentloop";
import { handleMcpMessage, type McpToolResult } from "../mcprpc";
import type { ActivationRecord, PushOutcome } from "../pushflow";
import { parseUnitReport, resultsOfRun } from "../unitresults";

/*
 * The agent's back channel (agentloop.ts): the three tools' contract - names,
 * schemas, what each refuses before anything happens - and the answers they
 * shape. The push itself is pushflow.test.ts's; here it is a fake.
 */

const ROOT = path.join(__dirname, "..");
/* native on every platform: D:\ws\... on Windows, /ws/... elsewhere */
const P = (posix: string): string => path.resolve(posix);
const WS = P("/ws");
const FOLDERS = [{ name: "app", path: WS }];
const FILES = new Set([
  path.join(WS, "src/zcl_a.clas.abap"),
  path.join(WS, "src/zcl_a.clas.locals_imp.abap"),
  path.join(WS, "src/zcl_a.clas.testclasses.abap"),
  path.join(WS, "src/zcl_b.clas.abap"),
  path.join(WS, "src/zcl_a.clas.xml"),
  P("/elsewhere/zcl_x.clas.abap"),
]);
const exists = (f: string) => FILES.has(f);

const RECORD: ActivationRecord = {
  className: "ZCL_A",
  system: "DEV",
  time: "2026-12-12T10:00:00.000Z",
  caller: "user",
  outcome: "activation-failed",
  success: false,
  written: ["src/zcl_a.clas.abap"],
  inactive: ["ZCL_A"],
  messages: [{ severity: "error", text: 'Field "X" is unknown.', file: "src/zcl_a.clas.abap", line: 14, column: 8 }],
};

function harness(over: Partial<AgentLoopDeps> = {}) {
  const pushed: string[] = [];
  const ran: unknown[] = [];
  const deps: AgentLoopDeps = {
    trusted: () => true,
    pushEnabled: () => true,
    folders: () => FOLDERS,
    exists,
    relative: (f) => path.relative(WS, f).split(path.sep).join("/"),
    activations: (cls) => (!cls || cls.toUpperCase() === "ZCL_A" ? [RECORD] : []),
    push: async (file) => {
      pushed.push(file);
      return { kind: "sent", record: RECORD } as unknown as PushOutcome;
    },
    runUnitTests: async (target) => {
      ran.push(target);
      return { results: [], includes: [] };
    },
    log: () => undefined,
    ...over,
  };
  const tools = createAgentLoopTools(deps);
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<McpToolResult> => {
    const tool = tools.find((t) => t.name === name);
    assert.ok(tool, name);
    return tool.handler(args);
  };
  return { tools, call, pushed, ran };
}

const textOf = (r: McpToolResult) => r.content[0]?.text ?? "";

// ------------------------------------------------------------ contract ----

test("the three tools, their names and their schemas", () => {
  const { tools } = harness();
  assert.deepEqual(tools.map((t) => t.name), ["get_activation_result", "push_and_activate", "run_workspace_unit_tests"]);
  assert.deepEqual([...AGENT_LOOP_TOOL_NAMES], tools.map((t) => t.name));
  const schema = (name: string) => tools.find((t) => t.name === name)!.inputSchema;
  assert.deepEqual(schema(ACTIVATION_RESULT_TOOL), {
    type: "object",
    properties: { class: { type: "string", description: schemaDescription(tools, ACTIVATION_RESULT_TOOL, "class") } },
  });
  assert.deepEqual(Object.keys((schema(PUSH_TOOL) as { properties: object }).properties), ["files"]);
  assert.deepEqual((schema(PUSH_TOOL) as { required: string[] }).required, ["files"]);
  assert.equal((schema(PUSH_TOOL) as { properties: { files: { type: string } } }).properties.files.type, "array");
  assert.deepEqual(Object.keys((schema(UNIT_TESTS_TOOL) as { properties: object }).properties), ["file", "folder"]);
  assert.equal((schema(UNIT_TESTS_TOOL) as { required?: string[] }).required, undefined);
});

function schemaDescription(tools: ReturnType<typeof harness>["tools"], name: string, key: string): string {
  return (tools.find((t) => t.name === name)!.inputSchema as { properties: Record<string, { description: string }> })
    .properties[key].description;
}

test("no name collides with a tool the window already has - mcp-server's sandbox run_unit_tests above all", async () => {
  const existing = [
    // mcpsystem.ts and agentapps.ts
    "list_systems", "search_apps", "run_app_on_system", "check_view_source", "get_traffic",
    "app_list", "app_start", "app_describe", "app_act",
    // the abap2UI5 MCP server (mcp-server) this extension registers in the same window
    "run_unit_tests", "run_app", "build_backend", "deploy_app", "system_activate", "system_write_class",
    "system_unit_tests",
  ];
  for (const name of AGENT_LOOP_TOOL_NAMES) {
    assert.ok(!existing.includes(name), name);
  }
  // and tools/list carries them unchanged
  const { tools } = harness();
  const listed = (await handleMcpMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" }, tools, {
    name: "t",
    version: "1",
  })) as { result: { tools: Array<{ name: string }> } };
  assert.deepEqual(listed.result.tools.map((t) => t.name), [...AGENT_LOOP_TOOL_NAMES]);
});

test("the descriptions say what each does to whom", () => {
  const { tools } = harness();
  const description = (name: string) => tools.find((t) => t.name === name)!.description;
  assert.match(description(ACTIVATION_RESULT_TOOL), /Read-only; no system contact/);
  assert.match(description(PUSH_TOOL), /Writes FOR REAL on the active SAP system as the configured user/);
  assert.match(description(PUSH_TOOL), /abap2ui5\.agent\.enablePush/);
  assert.match(description(PUSH_TOOL), /abap2ui5\.agent\.confirmActions/);
  assert.match(description(PUSH_TOOL), /you cannot answer them/);
  assert.match(description(UNIT_TESTS_TOOL), /without a system/);
  assert.match(description(UNIT_TESTS_TOOL), /refused in Restricted Mode/);
  assert.match(description(UNIT_TESTS_TOOL), /Not the abap2UI5 server's sandbox `run_unit_tests`/);
});

test("the system MCP server offers them when the host hands the deps in", () => {
  const source = fs.readFileSync(path.join(ROOT, "src", "mcpsystem.ts"), "utf8");
  assert.match(source, /if \(deps\.agentLoop\) \{\s*tools\.push\(\.\.\.createAgentLoopTools\(deps\.agentLoop\)\);/);
  const extension = fs.readFileSync(path.join(ROOT, "src", "extension.ts"), "utf8");
  assert.match(extension, /agentLoop: agentLoopDeps\(session\)/);
});

test("the push setting is off by default, user/machine scope, and restricted in untrusted workspaces", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(ENABLE_PUSH_KEY, "agent.enablePush");
  const key = `abap2ui5.${ENABLE_PUSH_KEY}`;
  const setting = settingsOf<Record<string, unknown>>(pkg)[key];
  assert.ok(setting, key);
  assert.equal(setting.type, "boolean");
  assert.equal(setting.default, false);
  assert.equal(setting.scope, "machine", "a cloned repository must not be able to switch it on");
  assert.ok(pkg.capabilities.untrustedWorkspaces.restrictedConfigurations.includes(key));
});

// ------------------------------------------------- get_activation_result ----

test("get_activation_result: the records as JSON, filtered by class, a sentence when there are none", async () => {
  const h = harness();
  const all = await h.call(ACTIVATION_RESULT_TOOL);
  assert.equal(all.isError, undefined);
  assert.deepEqual(JSON.parse(textOf(all)), { activations: [RECORD] });
  const none = await h.call(ACTIVATION_RESULT_TOOL, { class: "zcl_b" });
  assert.equal(textOf(none), "No Push and Activate of ZCL_B ran in this window yet.");
  const empty = harness({ activations: () => [] });
  assert.match(textOf(await empty.call(ACTIVATION_RESULT_TOOL)), /another ABAP tool is not seen here/);
});

test("get_activation_result answers in Restricted Mode and with the push switched off - it only reads", async () => {
  const h = harness({ trusted: () => false, pushEnabled: () => false });
  assert.deepEqual(JSON.parse(textOf(await h.call(ACTIVATION_RESULT_TOOL))), { activations: [RECORD] });
});

// ----------------------------------------------------- push_and_activate ----

test("push: Restricted Mode first, then the switch - nothing pushed either way", async () => {
  const restricted = harness({ trusted: () => false, pushEnabled: () => false });
  const r = await restricted.call(PUSH_TOOL, { files: ["src/zcl_a.clas.abap"] });
  assert.equal(r.isError, true);
  assert.equal(textOf(r), PUSH_RESTRICTED);
  const off = harness({ pushEnabled: () => false });
  const o = await off.call(PUSH_TOOL, { files: ["src/zcl_a.clas.abap"] });
  assert.equal(o.isError, true);
  assert.equal(textOf(o), PUSH_DISABLED_MESSAGE);
  assert.match(PUSH_DISABLED_MESSAGE, /"abap2ui5\.agent\.enablePush": true/);
  assert.deepEqual([...restricted.pushed, ...off.pushed], []);
});

test("push: files are validated - one per class, inside the workspace, a class part", async () => {
  assert.deepEqual(filesArgument("src/zcl_a.clas.abap"), ["src/zcl_a.clas.abap"]);
  assert.ok("refused" in (filesArgument(undefined) as object));
  assert.ok("refused" in (filesArgument([]) as object));
  assert.ok("refused" in (filesArgument(["ok", 3]) as object));
  assert.deepEqual(
    pushTargets(["src/zcl_a.clas.abap", "src/zcl_a.clas.locals_imp.abap", path.join(WS, "src/zcl_b.clas.abap")], FOLDERS, exists),
    { targets: [path.join(WS, "src/zcl_a.clas.abap"), path.join(WS, "src/zcl_b.clas.abap")] }
  );
  assert.match(JSON.stringify(pushTargets(["src/zcl_a.clas.xml"], FOLDERS, exists)), /not an ABAP class file/);
  assert.match(JSON.stringify(pushTargets([P("/elsewhere/zcl_x.clas.abap")], FOLDERS, exists)), /outside the workspace/);
  assert.match(JSON.stringify(pushTargets(["../elsewhere/zcl_x.clas.abap"], FOLDERS, exists)), /outside the workspace/);
  assert.match(JSON.stringify(pushTargets(["src/zcl_nope.clas.abap"], FOLDERS, exists)), /does not exist/);
  const many = Array.from({ length: MAX_PUSH_FILES + 1 }, (_, i) => path.join(WS, "src", `zcl_${i}.clas.abap`));
  assert.match(JSON.stringify(pushTargets(many, FOLDERS, () => true)), /at most 10 classes/);

  const h = harness();
  const r = await h.call(PUSH_TOOL, { files: ["src/zcl_a.clas.xml"] });
  assert.equal(r.isError, true);
  assert.deepEqual(h.pushed, []);
});

test("resolveWorkspaceFile: relative, absolute, and multi-root paths that start with the folder's name", () => {
  const folders = [
    { name: "app", path: P("/ws/app") },
    { name: "lib", path: P("/ws/lib") },
  ];
  const files = new Set([P("/ws/app/src/zcl_a.clas.abap"), P("/ws/lib/src/zcl_l.clas.abap")]);
  const has = (f: string) => files.has(f);
  assert.deepEqual(resolveWorkspaceFile("lib/src/zcl_l.clas.abap", folders, has), {
    file: P("/ws/lib/src/zcl_l.clas.abap"),
    folder: folders[1],
  });
  assert.deepEqual(resolveWorkspaceFile("src/zcl_l.clas.abap", folders, has), {
    file: P("/ws/lib/src/zcl_l.clas.abap"),
    folder: folders[1],
  });
  assert.deepEqual(resolveWorkspaceFile(P("/ws/app/src/zcl_a.clas.abap"), folders, has), {
    file: P("/ws/app/src/zcl_a.clas.abap"),
    folder: folders[0],
  });
  assert.ok("refused" in resolveWorkspaceFile("  ", folders, has));
  assert.ok("refused" in resolveWorkspaceFile("x", [], has));
});

test("push: one entry per class with the record; a declined class stops the rest", async () => {
  const outcomes: PushOutcome[] = [
    { kind: "sent", record: RECORD } as unknown as PushOutcome,
    { kind: "declined", reason: "The user declined the push of ZCL_B." },
  ];
  const h = harness({ push: async () => outcomes.shift()! });
  FILES.add(path.join(WS, "src/zcl_c.clas.abap"));
  const r = await h.call(PUSH_TOOL, {
    files: ["src/zcl_a.clas.abap", "src/zcl_b.clas.abap", "src/zcl_c.clas.abap"],
  });
  FILES.delete(path.join(WS, "src/zcl_c.clas.abap"));
  assert.equal(r.isError, undefined);
  const { results } = JSON.parse(textOf(r));
  assert.equal(results.length, 3);
  assert.equal(results[0].file, "src/zcl_a.clas.abap");
  assert.equal(results[0].status, "activation-failed");
  assert.deepEqual(results[0].messages, RECORD.messages);
  assert.deepEqual(results[1], { file: "src/zcl_b.clas.abap", status: "declined", reason: "The user declined the push of ZCL_B." });
  assert.equal(results[2].status, "not-attempted");
});

// ---------------------------------------------- run_workspace_unit_tests ----

test("unit tests: refused in Restricted Mode, nothing run", async () => {
  const h = harness({ trusted: () => false });
  const r = await h.call(UNIT_TESTS_TOOL, {});
  assert.equal(r.isError, true);
  assert.equal(textOf(r), UNIT_TESTS_RESTRICTED);
  assert.deepEqual(h.ran, []);
});

test("unit tests: what runs - one class, a folder, or the only folder", () => {
  assert.deepEqual(unitTestTarget({ file: "src/zcl_a.clas.abap" }, FOLDERS, exists), {
    cwd: WS,
    classFile: path.join(WS, "src/zcl_a.clas.abap"),
  });
  assert.deepEqual(unitTestTarget({ file: "src/zcl_a.clas.testclasses.abap" }, FOLDERS, exists), {
    cwd: WS,
    classFile: path.join(WS, "src/zcl_a.clas.testclasses.abap"),
  });
  assert.match(JSON.stringify(unitTestTarget({ file: "src/zcl_b.clas.abap" }, FOLDERS, exists)), /has no test include/);
  assert.match(JSON.stringify(unitTestTarget({ file: "src/zcl_a.clas.locals_imp.abap" }, FOLDERS, exists)), /neither a class/);
  assert.deepEqual(unitTestTarget({}, FOLDERS, exists), { cwd: WS });
  const two = [...FOLDERS, { name: "lib", path: P("/lib") }];
  assert.match(JSON.stringify(unitTestTarget({}, two, exists)), /several folders.*'app', 'lib'/);
  assert.deepEqual(unitTestTarget({ folder: "lib" }, two, exists), { cwd: P("/lib") });
  assert.match(JSON.stringify(unitTestTarget({ folder: "nope" }, two, exists)), /no workspace folder 'nope'/);
  assert.match(JSON.stringify(unitTestTarget({}, [], exists)), /no workspace folder/);
});

const INCLUDE = [
  "CLASS ltcl_main DEFINITION FINAL FOR TESTING DURATION SHORT RISK LEVEL HARMLESS.",
  "  PRIVATE SECTION.",
  "    METHODS first FOR TESTING.",
  "    METHODS second FOR TESTING.",
  "    METHODS third FOR TESTING.",
  "ENDCLASS.",
  "CLASS ltcl_main IMPLEMENTATION.",
  "  METHOD first. ENDMETHOD.",
  "  METHOD second. ENDMETHOD.",
  "  METHOD third. ENDMETHOD.",
  "ENDCLASS.",
].join("\n");

test("unit tests: per method with status, message, file and the declaration's line; after the failure, skipped", async () => {
  const stdout = JSON.stringify({
    ok: false,
    results: [
      {
        cls: "zcl_a",
        testclasses: true,
        tests: [
          { object: "zcl_a", localClass: "ltcl_main", method: "first" },
          { object: "zcl_a", localClass: "ltcl_main", method: "second" },
        ],
        failed: {
          object: "zcl_a",
          localClass: "ltcl_main",
          method: "second",
          error: "Error\n    at x.mjs:1\n  msg: String { value: 'totals differ' }\n  expected: String { value: '3' }\n  actual: String { value: '4' }",
        },
      },
    ],
  });
  const h = harness({
    runUnitTests: async (target) => ({
      results: parseUnitReport(stdout, { code: 1 }),
      includes: [{ file: `${target.cwd}/src/zcl_a.clas.testclasses.abap`, text: INCLUDE }],
    }),
  });
  const r = await h.call(UNIT_TESTS_TOOL, { file: "src/zcl_a.clas.abap" });
  const report = JSON.parse(textOf(r));
  assert.equal(report.ok, false);
  assert.deepEqual([report.passed, report.failed, report.errored, report.skipped], [1, 1, 0, 1]);
  assert.deepEqual(
    report.tests.map((t: Record<string, unknown>) => [t.class, t.testClass, t.method, t.status, t.file, t.line, t.lineFrom]),
    [
      ["ZCL_A", "ltcl_main", "first", "passed", "src/zcl_a.clas.testclasses.abap", 3, "declaration"],
      ["ZCL_A", "ltcl_main", "second", "failed", "src/zcl_a.clas.testclasses.abap", 4, "declaration"],
      ["ZCL_A", "ltcl_main", "third", "skipped", "src/zcl_a.clas.testclasses.abap", 5, "declaration"],
    ]
  );
  assert.match(report.tests[1].message, /^totals differ\nexpected: 3\nactual: {3}4/);
  assert.equal(report.tests[1].expected, "3");
  assert.equal(report.tests[1].actual, "4");
  assert.match(report.tests[2].message, /stops at the first failure/);
});

test("unit tests: a runner line wins over the declaration, a fixture that threw is its own entry", () => {
  const report = unitTestReport(
    {
      results: [
        { cls: "zcl_a", testClass: "ltcl_main", method: "first", status: "passed", line: 8, file: "zcl_a.clas.testclasses.abap" },
        { cls: "zcl_a", testClass: "ltcl_main", method: "setup", status: "failed", fixture: true, message: "boom" },
      ],
      includes: [{ file: P("/ws/src/zcl_a.clas.testclasses.abap"), text: INCLUDE }],
    },
    (f) => path.relative(WS, f)
  );
  const tests = report.tests as Array<Record<string, unknown>>;
  assert.deepEqual([tests[0].line, tests[0].lineFrom], [8, "runner"]);
  const fixture = tests.find((t) => t.fixture);
  assert.equal(fixture?.method, "setup");
  assert.equal(fixture?.lineFrom, "declaration");
  assert.equal(fixture?.line, 1, "no setup declared: the test class's line");
});

test("unit tests: a broken run is the error, not a pass", () => {
  const results = resultsOfRun({ kind: "spawn-failed", error: new Error("ENOENT") }, { cmd: "npx", timeoutMs: 60000 })!;
  const report = unitTestReport({ results, includes: [{ file: P("/ws/src/zcl_a.clas.testclasses.abap"), text: INCLUDE }] }, (f) => f);
  assert.equal(report.ok, false);
  assert.match(String(report.error), /could not be started \(npx\): ENOENT/);
  assert.equal(report.errored, 3);
  assert.equal(resultsOfRun({ kind: "abandoned" }, { cmd: "npx", timeoutMs: 1 }), undefined);
  assert.match(
    resultsOfRun({ kind: "timeout", stdout: "", stderr: "" }, { cmd: "node", timeoutMs: 120000 })![0].message ?? "",
    /within 2 minutes/
  );
  // nothing found at all is not ok either
  assert.equal(unitTestReport({ results: [], includes: [] }, (f) => f).ok, false);
});

test("unit tests: a long failure text is cut", () => {
  const long = "x".repeat(5000);
  const report = unitTestReport(
    {
      results: [{ cls: "zcl_a", testClass: "ltcl_main", method: "first", status: "failed", message: long }],
      includes: [{ file: P("/ws/src/zcl_a.clas.testclasses.abap"), text: INCLUDE }],
    },
    (f) => f
  );
  const first = (report.tests as Array<{ message?: string }>)[0].message ?? "";
  assert.ok(first.length < 2100);
  assert.match(first, /\[cut at 2000 characters\]$/);
});
