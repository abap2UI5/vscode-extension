import { test } from "node:test";
import assert from "node:assert/strict";
import * as path from "path";
import {
  buildFileOf,
  DEBUG_PREFIX,
  displayValue,
  LocalDebugSession,
  parseDebugInfo,
  parseDebugLine,
  verifyBreakpoints,
  type DapMessage,
  type LocalDebugInfo,
  type Stops,
} from "../localdebug";

/*
 * The local backend's debugger, protocol side: where a breakpoint sits, the
 * host's lines, and a whole DAP session against a host that answers the way
 * the playground's runtime half does (src/vendor/playground/debug.js).
 */

const STOPS: Stops = {
  "zcl_app.clas.abap": [
    { cls: "ZCL_APP", method: "ON_EVENT", start: 10, end: 20, lines: [12, 15, 20], blind: [] },
    { cls: "ZCL_APP", method: "GAPS", start: 30, end: 40, lines: [32, 36, 40], blind: [34] },
  ],
};

test("a breakpoint on a statement stays; elsewhere in the method it moves to the next one", () => {
  const v = verifyBreakpoints("zcl_app.clas.abap", [{ line: 12 }, { line: 13 }], STOPS);
  assert.deepEqual(v[0], { line: 12, verified: true });
  assert.deepEqual(v[1], { line: 15, verified: true });
});

test("a breakpoint is not moved past a statement without a line, nor onto one already taken, nor outside a method", () => {
  const v = verifyBreakpoints("zcl_app.clas.abap", [{ line: 33 }, { line: 34 }, { line: 5 }, { line: 13 }, { line: 15 }], STOPS);
  assert.equal(v[0].verified, false);
  assert.match(v[0].message ?? "", /would not be the one asked for/);
  assert.equal(v[1].verified, false);
  assert.match(v[1].message ?? "", /gives this statement no line/);
  assert.equal(v[2].verified, false);
  assert.match(v[2].message ?? "", /not inside a method/);
  // 13 would move to 15, which has a breakpoint of its own
  assert.equal(v[3].verified, false);
  assert.deepEqual(v[4], { line: 15, verified: true });
});

test("a file outside the build, or one without methods, takes no breakpoint", () => {
  const outside = verifyBreakpoints(undefined, [{ line: 3 }], STOPS);
  assert.equal(outside[0].verified, false);
  assert.match(outside[0].message ?? "", /only the workspace's own classes/);
  assert.equal(verifyBreakpoints("zif_x.intf.abap", [{ line: 3 }], STOPS)[0].verified, false);
});

test("a workspace path maps to the build's file name, case-insensitively where the file system is", () => {
  const files = { "zcl_app.clas.abap": "/w/src/zcl_app.clas.abap" };
  assert.equal(buildFileOf("/w/src/zcl_app.clas.abap", files, "linux"), "zcl_app.clas.abap");
  assert.equal(buildFileOf("/w/src/ZCL_APP.clas.abap", files, "linux"), undefined);
  assert.equal(buildFileOf("/w/src/ZCL_APP.clas.abap", files, "darwin"), "zcl_app.clas.abap");
  assert.equal(buildFileOf("/w/other/zcl_app.clas.abap", files, "linux"), undefined);
});

test("the ready line's debug field and the event lines are read defensively", () => {
  assert.equal(parseDebugInfo(undefined), undefined);
  assert.deepEqual(parseDebugInfo({ unavailable: "no core" })?.unavailable, "no core");
  const info = parseDebugInfo({
    files: { "a.clas.abap": "/a", bad: 3 },
    stops: { "a.clas.abap": [{ cls: "A", method: "M", start: 1, end: 3, lines: [2, "x"] }], junk: 5 },
    problems: ["p", 4],
  });
  assert.deepEqual(info?.files, { "a.clas.abap": "/a" });
  assert.deepEqual(info?.stops["a.clas.abap"][0].lines, [2]);
  assert.deepEqual(info?.problems, ["p"]);
  assert.equal(info?.unavailable, undefined);

  assert.deepEqual(parseDebugLine(`${DEBUG_PREFIX}{"type":"debug","event":"resumed"}\r`), { type: "debug", event: "resumed" });
  assert.equal(parseDebugLine(`${DEBUG_PREFIX}{"event":"resumed"}`), undefined);
  assert.equal(parseDebugLine(`${DEBUG_PREFIX}not json`), undefined);
  assert.equal(parseDebugLine("ABAP2UI5_LOCAL_READY {}"), undefined);
});

test("values: elementary as written, containers by their size", () => {
  assert.equal(displayValue({ name: "a", path: "a", value: "42" }), "42");
  assert.equal(displayValue({ name: "a", path: "a", value: "" }), '""');
  assert.equal(displayValue({ name: "a", path: "a", value: "x", length: 900 }), "x … (900 characters)");
  assert.equal(displayValue({ name: "t", path: "t", open: "rows", size: 3 }), "3 rows");
  assert.equal(displayValue({ name: "s", path: "s", open: "fields", size: 2 }), "2 fields");
});

// --------------------------------------------------------- a whole session

/** A host that answers like the playground's runtime half. */
class FakeHost {
  readonly sent: { id: number; cmd: string; args: Record<string, unknown> }[] = [];
  session!: LocalDebugSession;
  rows = Array.from({ length: 120 }, (_, i) => ({ name: String(i + 1), path: `lt[${i + 1}]`, value: `row ${i + 1}` }));

  send(line: string): boolean {
    const msg = JSON.parse(line) as { id: number; cmd: string; args: Record<string, unknown> };
    this.sent.push(msg);
    queueMicrotask(() => this.session.hostEvent({ type: "debug", event: "reply", id: msg.id, ok: true, value: this.answer(msg) }));
    return true;
  }

  answer(msg: { cmd: string; args: Record<string, unknown> }): unknown {
    switch (msg.cmd) {
      case "breakpoints":
        return (msg.args.list as { file: string; line: number; condition?: string }[])
          .filter((b) => b.condition === "lv_x ==")
          .map((b) => ({ file: b.file, line: b.line, error: "not a condition" }));
      case "frame":
        return { index: msg.args.index, locals: [{ name: "lv_caller", path: "lv_caller", value: "1", editable: true }], me: [], system: [] };
      case "expand": {
        if (msg.args.path === "lt") {
          const offset = Number(msg.args.offset);
          return { children: this.rows.slice(offset, offset + 50), total: this.rows.length, offset };
        }
        return { children: [{ name: "product", path: "ls-product", value: "Notebook", editable: true }] };
      }
      case "watch":
        return (msg.args.paths as string[]).map((p) => (p === "lv_x" ? { path: p, node: { name: p, path: p, value: "5", type: "i" } } : { path: p, error: `${p} is not known here` }));
      case "hover":
        return msg.args.path === "lv_x" ? { name: "lv_x", path: "lv_x", value: "5" } : undefined;
      case "set":
        return { name: "lv_x", path: msg.args.path, value: String(msg.args.value) };
      default:
        return true;
    }
  }
}

function harness(info: LocalDebugInfo) {
  const out: DapMessage[] = [];
  const host = new FakeHost();
  const calls: string[] = [];
  let seq = 1;
  const session = new LocalDebugSession((m) => out.push(m), {
    launch: async () => {
      calls.push("launch");
      await session.attach(host, info);
    },
    configurationDone: async () => {
      calls.push("show");
    },
    end: () => calls.push("end"),
  });
  host.session = session;
  const request = async (command: string, args: Record<string, unknown> = {}) => {
    const s = seq++;
    await session.handle({ seq: s, type: "request", command, arguments: args });
    const res = out.find((m) => m.type === "response" && m.request_seq === s) as Record<string, unknown> | undefined;
    assert.ok(res, `no response to ${command}`);
    return res as { success: boolean; message?: string; body: Record<string, unknown> };
  };
  const events = (name: string) => out.filter((m) => m.type === "event" && m.event === name);
  return { out, host, calls, session, request, events };
}

const SRC = path.resolve("/w/src/zcl_app.clas.abap");
const INFO: LocalDebugInfo = { files: { "zcl_app.clas.abap": SRC }, stops: STOPS, problems: [], modules: ["zcl_app.clas.mjs"] };

test("a session: launch, breakpoints, a stop, the stack, the variables, a step, the end", async () => {
  const h = harness(INFO);
  const init = await h.request("initialize", { adapterID: "abap2ui5-local" });
  assert.equal(init.body.supportsConditionalBreakpoints, true);
  assert.deepEqual((init.body.exceptionBreakpointFilters as { filter: string }[]).map((f) => f.filter), ["raise"]);

  assert.equal((await h.request("launch", {})).success, true);
  assert.equal(h.events("initialized").length, 1);
  assert.deepEqual(h.calls, ["launch"]);

  // 13 moves to 15; the bad condition is refused by the host and unverified
  const bps = await h.request("setBreakpoints", {
    source: { path: SRC },
    breakpoints: [{ line: 13 }, { line: 20, condition: "lv_x ==" }],
  });
  const list = bps.body.breakpoints as { line: number; verified: boolean; message?: string }[];
  assert.deepEqual([list[0].line, list[0].verified], [15, true]);
  assert.equal(list[1].verified, false);
  assert.match(list[1].message ?? "", /condition cannot be used/);
  const sentList = h.host.sent.filter((m) => m.cmd === "breakpoints").at(-1)!.args.list as { file: string; line: number }[];
  assert.deepEqual(sentList.map((b) => [b.file, b.line]), [["zcl_app.clas.abap", 15], ["zcl_app.clas.abap", 20]]);

  // a file outside the build
  const outside = await h.request("setBreakpoints", { source: { path: "/elsewhere/zcl_b.clas.abap" }, breakpoints: [{ line: 3 }] });
  assert.equal((outside.body.breakpoints as { verified: boolean }[])[0].verified, false);

  await h.request("setExceptionBreakpoints", { filters: ["raise"] });
  assert.deepEqual(h.host.sent.filter((m) => m.cmd === "options").at(-1)!.args, { raise: true });
  await h.request("configurationDone");
  assert.deepEqual(h.calls, ["launch", "show"]);

  // the host stops
  h.session.hostEvent({
    type: "debug",
    event: "paused",
    reason: "breakpoint",
    file: "zcl_app.clas.abap",
    line: 15,
    frames: [
      { index: 1, cls: "ZCL_APP", method: "ON_EVENT", file: "zcl_app.clas.abap", line: 15 },
      { index: 0, cls: "ZCL_APP", method: "Z2UI5_IF_APP~MAIN", file: "zcl_app.clas.abap", line: 12 },
    ],
    variables: {
      index: 1,
      locals: [
        { name: "lt", path: "lt", type: "table", open: "rows", size: 120 },
        { name: "ls", path: "ls", type: "ty_s", open: "fields", size: 1 },
        { name: "lv_x", path: "lv_x", type: "i", value: "5", editable: true, kind: "importing" },
      ],
      me: [{ name: "name", path: "me->name", value: "Ada", editable: true, visibility: "public" }],
      system: [{ name: "sy-subrc", path: "sy-subrc", value: "0", editable: true }],
    },
  });
  assert.equal(h.session.isPaused, true);
  const stopped = h.events("stopped").at(-1)!.body as Record<string, unknown>;
  assert.equal(stopped.reason, "breakpoint");
  assert.equal(stopped.threadId, 1);

  const threads = await h.request("threads");
  assert.equal((threads.body.threads as unknown[]).length, 1);
  const stack = (await h.request("stackTrace", { threadId: 1 })).body.stackFrames as Record<string, unknown>[];
  assert.deepEqual(
    stack.slice(0, 2).map((f) => [f.id, f.name, (f.source as { path: string }).path, f.line]),
    [
      [2, "ZCL_APP->ON_EVENT", SRC, 15],
      [1, "ZCL_APP->Z2UI5_IF_APP~MAIN", SRC, 12],
    ]
  );
  assert.equal(stack[2].presentationHint, "label");

  const scopes = (await h.request("scopes", { frameId: 2 })).body.scopes as { name: string; variablesReference: number }[];
  assert.deepEqual(scopes.map((s) => s.name), ["Locals", "Me", "System Fields (sy)"]);
  const locals = (await h.request("variables", { variablesReference: scopes[0].variablesReference })).body.variables as Record<string, unknown>[];
  assert.deepEqual(locals.map((v) => [v.name, v.value]), [["lt", "120 rows"], ["ls", "1 fields"], ["lv_x (importing)", "5"]]);
  assert.equal(locals[0].indexedVariables, 120);
  // the frame the stop carried was not asked for again
  assert.equal(h.host.sent.filter((m) => m.cmd === "frame").length, 0);

  // a table pages through the host's blocks of 50
  const rows = (await h.request("variables", { variablesReference: locals[0].variablesReference, start: 40, count: 70 })).body.variables as { name: string }[];
  assert.equal(rows.length, 70);
  assert.equal(rows[0].name, "41");
  assert.equal(rows[69].name, "110");
  const fields = (await h.request("variables", { variablesReference: locals[1].variablesReference })).body.variables as { name: string; value: string }[];
  assert.deepEqual(fields.map((f) => [f.name, f.value]), [["product", "Notebook"]]);

  // the calling frame's variables come from the host
  const callerScopes = (await h.request("scopes", { frameId: 1 })).body.scopes as { variablesReference: number }[];
  const callerLocals = (await h.request("variables", { variablesReference: callerScopes[0].variablesReference })).body.variables as { name: string }[];
  assert.deepEqual(callerLocals.map((v) => v.name), ["lv_caller"]);
  assert.deepEqual(h.host.sent.filter((m) => m.cmd === "frame").at(-1)!.args, { index: 0 });

  // watches and hovers are paths
  const watch = await h.request("evaluate", { expression: "lv_x", frameId: 2, context: "watch" });
  assert.equal(watch.body.result, "5");
  const bad = await h.request("evaluate", { expression: "lv_x + 1", frameId: 2, context: "watch" });
  assert.equal(bad.success, false);
  assert.match(bad.message ?? "", /a watch is a variable path/);
  const hover = await h.request("evaluate", { expression: "lv_x", frameId: 2, context: "hover" });
  assert.equal(hover.body.result, "5");

  // a value changed
  const set = await h.request("setVariable", { variablesReference: scopes[0].variablesReference, name: "lv_x (importing)", value: "7" });
  assert.equal(set.body.value, "7");
  assert.deepEqual(h.host.sent.filter((m) => m.cmd === "set").at(-1)!.args, { index: 1, path: "lv_x", value: "7" });

  // a row past the first block can be changed as well
  const row = await h.request("setVariable", { variablesReference: locals[0].variablesReference, name: "75", value: "new" });
  assert.equal(row.success, true, row.message);
  assert.deepEqual(h.host.sent.filter((m) => m.cmd === "set").at(-1)!.args, { index: 1, path: "lt[75]", value: "new" });

  // a step: the host is told "over", the stop is gone
  await h.request("next", { threadId: 1 });
  assert.deepEqual(h.host.sent.filter((m) => m.cmd === "resume").at(-1)!.args, { how: "over" });
  assert.equal(h.session.isPaused, false);
  assert.equal(((await h.request("stackTrace", { threadId: 1 })).body.stackFrames as unknown[]).length, 0);

  // the end: nothing is left in the host that could stop the app
  h.session.hostEvent({ type: "debug", event: "paused", reason: "raise", file: "zcl_app.clas.abap", line: 20, frames: [] });
  assert.equal((h.events("stopped").at(-1)!.body as Record<string, unknown>).reason, "exception");
  await h.request("disconnect");
  const tail = h.host.sent.slice(-4).map((m) => [m.cmd, m.args]);
  assert.deepEqual(tail, [
    ["breakpoints", { list: [] }],
    ["options", { raise: false, statements: false, suspend: true }],
    ["unpause", {}],
    ["resume", { how: "run" }],
  ]);
  assert.deepEqual(h.calls, ["launch", "show", "end"]);
});

test("a rebuild re-verifies the breakpoints against the new host; a final stop terminates", async () => {
  const h = harness({ ...INFO, stops: {} });
  await h.request("initialize");
  await h.request("launch");
  const first = await h.request("setBreakpoints", { source: { path: SRC }, breakpoints: [{ line: 12 }] });
  assert.equal((first.body.breakpoints as { verified: boolean }[])[0].verified, false);

  h.session.detach("rebuilding", false);
  assert.equal(h.events("terminated").length, 0);
  await h.session.attach(h.host, INFO);
  const changed = h.events("breakpoint").at(-1)!.body as { breakpoint: { verified: boolean; line: number } };
  assert.deepEqual([changed.breakpoint.verified, changed.breakpoint.line], [true, 12]);

  h.session.detach("the window closed", true);
  assert.equal(h.events("terminated").length, 1);
  const late = await h.request("pause");
  assert.equal(late.success, false);
});

test("a session stopped while the backend starts does not take the host that gets ready later", async () => {
  const out: DapMessage[] = [];
  const host = new FakeHost();
  let ready: () => void = () => undefined;
  const session: LocalDebugSession = new LocalDebugSession((m) => out.push(m), {
    launch: async () => {
      await new Promise<void>((resolve) => (ready = resolve));
      await session.attach(host, INFO);
    },
    configurationDone: async () => undefined,
    end: () => undefined,
  });
  host.session = session;
  const launched = session.handle({ seq: 1, type: "request", command: "launch", arguments: {} });
  await session.handle({ seq: 2, type: "request", command: "disconnect", arguments: {} });
  ready();
  await launched;
  assert.deepEqual(host.sent, []);
  assert.equal(out.filter((m) => m.event === "initialized").length, 0);
  assert.equal((out.find((m) => m.request_seq === 1) as Record<string, unknown>).success, false);
});

test("a launch that fails is the launch's error, shown to the user", async () => {
  const out: DapMessage[] = [];
  const session = new LocalDebugSession((m) => out.push(m), {
    launch: () => Promise.reject(new Error("the local backend did not start")),
    configurationDone: async () => undefined,
    end: () => undefined,
  });
  await session.handle({ seq: 1, type: "request", command: "launch", arguments: {} });
  const res = out[0] as Record<string, unknown>;
  assert.equal(res.success, false);
  assert.equal(res.message, "the local backend did not start");
  assert.equal((res.body as { error: { showUser: boolean } }).error.showUser, true);
  assert.equal(out.filter((m) => m.event === "initialized").length, 0);
});
