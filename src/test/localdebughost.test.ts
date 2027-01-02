import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "events";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { pathToFileURL } from "url";
import {
  DBG_KEY,
  DBG_PRELUDE,
  debugBuild,
  decodeMappings,
  DEBUG_PREFIX,
  findDevModules,
  LOADER_HOOK,
  moduleParseError,
  roundtripGate,
  startDebugRuntime,
} from "../localdebug-host";
import { LocalDebugSession, parseDebugLine, type DapMessage } from "../localdebug";
import type { StatementStart } from "../vendor/playground/instrument";

/*
 * The debugger's half in the local backend's host (src/localdebug-host.ts):
 * the source maps the transpile wrote, which modules are the workspace's own,
 * the debug build of a real transpiled app class (app-template's starter app,
 * transpiled by @abaplint/transpiler-cli 2.14.41 for @abap2ui5/node-runtime
 * 1.152.0, with abaplint's statements recorded beside it), the runtime half
 * wired to a line sink, and the roundtrip gate.
 */

const FIXTURES = path.join(__dirname, "..", "src", "test", "fixtures", "localdebug");
const read = (f: string) => fs.readFileSync(path.join(FIXTURES, f), "utf8");

function statements(): Map<string, StatementStart[]> {
  const rec = JSON.parse(read("zcl_app_001.statements.json")) as { statements: Record<string, StatementStart[]> };
  return new Map(Object.entries(rec.statements));
}

/** The layout mcp-server's full build leaves: <ws>/runtime/<v>/apps/project/
 *  beside <ws>/local-sources (the source map names it relatively). */
function layout(): { ws: string; apps: string; box: string; module: string } {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "a2ui5-dbg-"));
  const apps = path.join(ws, "runtime", "1.152.0", "apps");
  const project = path.join(apps, "project");
  const box = path.join(ws, "local-sources");
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(box, { recursive: true });
  fs.writeFileSync(path.join(box, "zcl_app_001.clas.abap"), read("zcl_app_001.clas.abap"));
  fs.writeFileSync(path.join(box, "zcl_app_001.clas.xml"), "<xml/>");
  const module = path.join(project, "zcl_app_001.clas.mjs");
  fs.writeFileSync(module, read("zcl_app_001.clas.mjs.txt"));
  fs.writeFileSync(`${module}.map`, read("zcl_app_001.clas.mjs.map.json"));
  // a framework class: its map points into the package, not into the box
  fs.writeFileSync(path.join(project, "z2ui5_cl_x.clas.mjs"), "export {};\n");
  fs.writeFileSync(path.join(project, "z2ui5_cl_x.clas.mjs.map"), JSON.stringify({ sources: ["../../node_modules/x/z2ui5_cl_x.clas.abap"], mappings: "" }));
  // a module NAMED like a dev class whose map points elsewhere is not one
  fs.writeFileSync(path.join(apps, "zcl_app_001.clas.mjs"), "export {};\n");
  fs.writeFileSync(path.join(apps, "zcl_app_001.clas.mjs.map"), JSON.stringify({ sources: ["../elsewhere/zcl_app_001.clas.abap"], mappings: "" }));
  // and test classes are never instrumented
  fs.writeFileSync(path.join(project, "zcl_app_001.clas.testclasses.mjs"), "export {};\n");
  fs.writeFileSync(path.join(project, "zcl_app_001.clas.testclasses.mjs.map"), JSON.stringify({ sources: ["../../../../local-sources/zcl_app_001.clas.testclasses.abap"], mappings: "" }));
  return { ws, apps, box, module };
}

test("source map mappings decode to 1-based lines and 0-based columns", () => {
  assert.deepEqual(decodeMappings("AAAA;AACA,EAAC", ["a.abap"]), [
    { generated: { line: 1, column: 0 }, original: { line: 1, column: 0 }, source: "a.abap" },
    { generated: { line: 2, column: 0 }, original: { line: 2, column: 0 }, source: "a.abap" },
    { generated: { line: 2, column: 2 }, original: { line: 2, column: 1 }, source: "a.abap" },
  ]);
  // a negative delta, a segment without a source, and an empty line
  assert.deepEqual(
    decodeMappings("AAEA;;AAFD,C", ["a"]).map((m) => [m.generated.line, m.original.line, m.original.column]),
    [
      [1, 3, 0],
      [3, 1, -1],
    ]
  );
  assert.throws(() => decodeMappings("A!", ["a"]), /not a source map segment/);
  // the real map: the class implementation starts on ABAP line 23
  const map = JSON.parse(read("zcl_app_001.clas.mjs.map.json")) as { mappings: string; sources: string[] };
  const first = decodeMappings(map.mappings, map.sources)[0];
  assert.deepEqual(first.generated, { line: 7, column: 0 });
  assert.deepEqual(first.original, { line: 23, column: 0 });
  assert.match(read("zcl_app_001.clas.abap").split("\n")[22], /^CLASS zcl_app_001 IMPLEMENTATION\./);
});

test("only the modules transpiled from the collected sources are the workspace's own", () => {
  const l = layout();
  try {
    const found = findDevModules(l.apps, l.box);
    assert.deepEqual(found.map((m) => m.file), [l.module]);
  } finally {
    fs.rmSync(l.ws, { recursive: true, force: true });
  }
});

test("the debug build of a real transpiled app: hooks on every statement, a method table, a module that parses", () => {
  const l = layout();
  try {
    const build = debugBuild(findDevModules(l.apps, l.box), statements());
    assert.deepEqual(build.problems, []);
    assert.deepEqual(build.modules, ["zcl_app_001.clas.mjs"]);
    const js = build.sources[pathToFileURL(l.module).href];
    assert.equal(build.sources[pathToFileURL(fs.realpathSync(l.module)).href], js);
    assert.ok(js.startsWith(DBG_PRELUDE));
    assert.equal(moduleParseError(js), undefined);
    // every hook goes on a line that is already there
    assert.equal(js.split("\n").length, read("zcl_app_001.clas.mjs.txt").split("\n").length);
    assert.match(js, /abap\.dbg\.enter\(this, \$dbgm\[2\]/);
    assert.match(js, /if \(\$dbg\.hit\(98\)\) await \$dbg\.stop\(98\);/);
    assert.deepEqual(
      build.stops["zcl_app_001.clas.abap"].map((m) => [m.method, m.start, m.end, m.lines]),
      [
        ["Z2UI5_IF_APP~MAIN", 25, 44, [27, 32, 33, 34, 39, 41, 42, 44]],
        ["VIEW_DISPLAY", 46, 89, [50, 60, 68, 72, 83, 87, 89]],
        ["ON_EVENT", 91, 101, [93, 98, 101]],
        ["MODEL_INIT", 103, 106, [104, 106]],
      ]
    );
    // the original file is untouched - the hook serves the build
    assert.equal(fs.readFileSync(l.module, "utf8"), read("zcl_app_001.clas.mjs.txt"));
  } finally {
    fs.rmSync(l.ws, { recursive: true, force: true });
  }
});

test("a module whose instrumented code would not parse stays plain and is named", () => {
  const l = layout();
  try {
    const modules = findDevModules(l.apps, l.box);
    // statements that make the method look like it starts where it cannot
    const broken = new Map(statements());
    fs.writeFileSync(l.module, read("zcl_app_001.clas.mjs.txt").replace("async on_event() {", "async on_event() { {"));
    const build = debugBuild(modules, broken);
    assert.equal(build.modules.length, 0);
    assert.match(build.problems[0], /zcl_app_001\.clas\.mjs: the instrumented module does not parse/);
  } finally {
    fs.rmSync(l.ws, { recursive: true, force: true });
  }
});

test("the parse check takes an ES module's imports and export, and refuses a syntax error", () => {
  assert.equal(moduleParseError('import x from "y";\nimport "z";\nconst a = await f();\nexport {a};\n'), undefined);
  assert.match(moduleParseError("const a = ;\n") ?? "", /./);
});

test("the loader hook serves the build by URL and hands everything else on", async () => {
  const mod = (await import(`data:text/javascript,${encodeURIComponent(LOADER_HOOK)}`)) as {
    initialize(d: unknown): void;
    load(u: string, c: unknown, n: (u: string, c: unknown) => unknown): Promise<unknown>;
  };
  mod.initialize({ sources: { "file:///a.mjs": "export const a = 1;" } });
  assert.deepEqual(await mod.load("file:///a.mjs", {}, () => "next"), { format: "module", source: "export const a = 1;", shortCircuit: true });
  assert.equal(await mod.load("file:///b.mjs", {}, () => "next"), "next");
});

// ------------------------------------------------- the runtime half, wired

/** Just enough of @abaplint/runtime's types for the playground's value view. */
function fakeAbap(): Record<string, unknown> {
  class Base {
    constructor(public v: unknown = "") {}
    get(): unknown {
      return this.v;
    }
    set(v: { get(): unknown } | unknown): this {
      this.v = v && typeof v === "object" && "get" in v ? (v as { get(): unknown }).get() : v;
      return this;
    }
  }
  class Structure extends Base {}
  class Table extends Base {
    array(): unknown[] {
      return [];
    }
  }
  // every class the value view asks instanceof of, each its own
  const kinds = ["HashedTable", "ABAPObject", "DataReference", "FieldSymbol", "String", "Integer", "Character", "Float",
    "XString", "Integer8", "Packed", "DecFloat34", "Date", "Time", "Numc", "Hex", "UTCLong"];
  const types: Record<string, unknown> = { Structure, Table };
  for (const k of kinds) {
    types[k] = class extends Base {};
  }
  return {
    types,
    compare: { initial: (d: { get(): unknown }) => d.get() === "" || d.get() === 0, eq: (a: Base, b: Base) => a.get() === b.get() },
    builtin: { sy: { get: () => ({ subrc: new Base(0) }) } },
    Classes: {},
  };
}

test("the runtime half stops a hooked statement, answers commands as lines, and goes on when told", async () => {
  const lines: string[] = [];
  let onLine: (l: string) => void = () => undefined;
  const runtime = startDebugRuntime((l) => {
    lines.push(l);
    onLine(l);
  });
  const g = globalThis as Record<string, unknown>;
  const before = g.abap;
  g.abap = fakeAbap();
  try {
    // what the instrumented module's first line does
    new Function(DBG_PRELUDE)();
    const abap = g.abap as { dbg: { enter: (...a: unknown[]) => { hit(l: number): boolean; stop(l: number): Promise<void> }; leave(f: unknown): void } };
    assert.equal(abap.dbg, (globalThis as Record<symbol, unknown>)[Symbol.for(DBG_KEY)]);

    const events = (): Record<string, unknown>[] =>
      lines.map((l) => {
        assert.ok(l.startsWith(DEBUG_PREFIX) && l.endsWith("\n"));
        return JSON.parse(l.slice(DEBUG_PREFIX.length)) as Record<string, unknown>;
      });
    runtime.command(JSON.stringify({ id: 1, cmd: "breakpoints", args: { list: [{ file: "zcl_x.clas.abap", line: 7, condition: "lv_n = 3" }] } }));
    assert.deepEqual(events().at(-1), { type: "debug", event: "reply", id: 1, ok: true, value: [] });
    runtime.command("not json");
    runtime.command(JSON.stringify({ id: 2, cmd: "nonsense" }));
    assert.equal(events().at(-1)!.ok, false);

    const Base = (abap as unknown as { types: { Integer: new (v: unknown) => unknown } }).types.Integer;
    const lvN = new Base(0) as { set(v: unknown): void };
    const me = { constructor: { INTERNAL_NAME: "ZCL_X", ATTRIBUTES: {} } };
    const info = { cls: "ZCL_X", method: "RUN", file: "zcl_x.clas.abap", start: 5, end: 9, locals: ["lv_n"] };
    // the loop the instrumented code would be: stop at line 7 only when lv_n = 3
    const paused = new Promise<Record<string, unknown>>((resolve) => {
      onLine = (l) => {
        const e = JSON.parse(l.slice(DEBUG_PREFIX.length)) as Record<string, unknown>;
        if (e.event === "paused") {
          resolve(e);
        }
      };
    });
    const run = (async () => {
      const $dbg = abap.dbg.enter(me, info, (n: string) => (n === "lv_n" ? lvN : undefined));
      try {
        for (let i = 1; i <= 5; i++) {
          lvN.set(i);
          if ($dbg.hit(7)) await $dbg.stop(7);
        }
      } finally {
        abap.dbg.leave($dbg);
      }
    })();
    const stop = await paused;
    assert.equal(stop.line, 7);
    assert.equal(stop.reason, "breakpoint");
    assert.deepEqual((stop.frames as { method: string }[]).map((f) => f.method), ["RUN"]);
    const locals = (stop.variables as { locals: { name: string; value: string }[] }).locals;
    assert.deepEqual(locals.map((v) => [v.name, v.value]), [["lv_n", "3"]]);

    runtime.command(JSON.stringify({ id: 3, cmd: "breakpoints", args: { list: [] } }));
    runtime.command(JSON.stringify({ id: 4, cmd: "resume", args: { how: "run" } }));
    await run;
    assert.ok(events().some((e) => e.event === "resumed"));
    runtime.operationEnded();
  } finally {
    g.abap = before;
  }
});

/** A DAP session over the real runtime half, in one process. Everything the
 *  host writes in one go arrives in one go, as a pipe delivers it. `method`
 *  runs a method of hooked statements, one per line. */
async function overRuntime(
  body: (h: {
    request: (command: string, args?: Record<string, unknown>) => Promise<{ success: boolean; body: Record<string, unknown> }>;
    session: LocalDebugSession;
    out: DapMessage[];
    settle: () => Promise<void>;
    method: (lines: number[], kind?: (line: number) => number) => Promise<void>;
    operationEnded: () => void;
  }) => Promise<void>
): Promise<void> {
  const out: DapMessage[] = [];
  let chunk: string[] = [];
  const runtime = startDebugRuntime((line) => {
    if (chunk.length === 0) {
      setImmediate(() => {
        const lines = chunk;
        chunk = [];
        for (const l of lines) {
          session.hostEvent(parseDebugLine(l.trimEnd())!);
        }
      });
    }
    chunk.push(line);
  });
  const link = {
    send(line: string): boolean {
      setImmediate(() => runtime.command(line));
      return true;
    },
  };
  const info = {
    files: { "zcl_x.clas.abap": path.resolve("/w/zcl_x.clas.abap") },
    stops: { "zcl_x.clas.abap": [{ cls: "ZCL_X", method: "RUN", start: 1, end: 9, lines: [1, 2, 3, 4, 5] }] },
    problems: [],
    modules: [],
  };
  const session: LocalDebugSession = new LocalDebugSession((m) => out.push(m), {
    launch: () => session.attach(link, info),
    configurationDone: async () => undefined,
    end: () => undefined,
  });
  const g = globalThis as Record<string, unknown>;
  const before = g.abap;
  g.abap = fakeAbap();
  let seq = 1;
  try {
    new Function(DBG_PRELUDE)();
    const dbg = (g.abap as { dbg: { enter: (...a: unknown[]) => { hit(l: number, raise?: number): boolean; stop(l: number, kind?: number): Promise<void> }; leave(f: unknown): void } }).dbg;
    await body({
      session,
      out,
      request: async (command, args = {}) => {
        const s = seq++;
        await session.handle({ seq: s, type: "request", command, arguments: args });
        return out.find((m) => m.type === "response" && m.request_seq === s) as unknown as { success: boolean; body: Record<string, unknown> };
      },
      settle: async () => {
        for (let i = 0; i < 6; i++) {
          await new Promise((r) => setImmediate(r));
        }
      },
      method: async (lines, kind = () => 0) => {
        const me = { constructor: { INTERNAL_NAME: "ZCL_X", ATTRIBUTES: {} } };
        const info = { cls: "ZCL_X", method: "RUN", file: "zcl_x.clas.abap", start: 1, end: 9, locals: [] };
        const $dbg = dbg.enter(me, info, () => undefined);
        try {
          for (const line of lines) {
            // BREAK-POINT (2) is awaited unconditionally, as instrument( ) writes it
            if (kind(line) === 2 || $dbg.hit(line, kind(line))) {
              await $dbg.stop(line, kind(line));
            }
          }
        } finally {
          dbg.leave($dbg);
        }
      },
      operationEnded: () => runtime.operationEnded(),
    });
  } finally {
    g.abap = before;
  }
}

test("a step that stops again at once keeps its stop, and is answered before it", async () => {
  await overRuntime(async ({ request, session, out, settle, method, operationEnded }) => {
    await request("launch");
    await request("setBreakpoints", { source: { path: path.resolve("/w/zcl_x.clas.abap") }, breakpoints: [{ line: 2 }] });
    const run = method([1, 2, 3, 4]);
    await settle();
    assert.equal(session.isPaused, true);
    out.length = 0;
    await request("next", { threadId: 1 });
    await settle();
    // VS Code marks the thread as running when the step is ANSWERED: an
    // answer after the stop hides the stop
    assert.deepEqual(out.map((m) => m.command ?? m.event), ["next", "stopped"]);
    assert.equal(session.isPaused, true);
    const frames = (await request("stackTrace", { threadId: 1 })).body.stackFrames as { line: number }[];
    assert.equal(frames[0].line, 3);
    await request("continue", { threadId: 1 });
    await run;
    operationEnded();
  });
});

test("after the session ended nothing stops the app: no pending pause, no BREAK-POINT - and the next session stops again", async () => {
  await overRuntime(async ({ request, session, out, settle, method, operationEnded }) => {
    await request("launch");
    await request("pause", { threadId: 1 }); // the app is idle: it waits for the next statement
    await request("disconnect");
    out.length = 0;
    let done = false;
    const run = method([1, 2, 3], (line) => (line === 2 ? 2 : 0)).then(() => (done = true));
    await settle();
    assert.equal(done, true, "the app hangs at a stop no debugger shows");
    await run;
    operationEnded();
    assert.equal(session.isPaused, false);
  });
  await overRuntime(async ({ request, session, settle, method, operationEnded }) => {
    await request("launch");
    const run = method([1, 2, 3], (line) => (line === 2 ? 2 : 0));
    await settle();
    assert.equal(session.isPaused, true);
    await request("continue", { threadId: 1 });
    await run;
    operationEnded();
  });
});

// --------------------------------------------------------- the gate

class FakeRes extends EventEmitter {
  end(): void {
    this.emit("close");
  }
}

test("the roundtrip gate hands POSTs on one at a time, other requests at once, and reports idle", async () => {
  const handled: string[] = [];
  const open: Record<string, FakeRes> = {};
  let idle = 0;
  const gate = roundtripGate<{ method: string; url: string }, FakeRes>(
    (req, res) => {
      handled.push(req.url);
      open[req.url] = res;
    },
    () => idle++
  );
  const tick = () => new Promise((r) => setImmediate(r));
  gate({ method: "POST", url: "/a" }, new FakeRes());
  gate({ method: "POST", url: "/b" }, new FakeRes());
  gate({ method: "GET", url: "/ui5.js" }, new FakeRes());
  await tick();
  assert.deepEqual(handled, ["/ui5.js", "/a"]);
  open["/ui5.js"].end();
  assert.equal(idle, 0);
  open["/a"].end();
  await tick();
  assert.deepEqual(handled, ["/ui5.js", "/a", "/b"]);
  assert.equal(idle, 0);
  open["/b"].end();
  assert.equal(idle, 1);
});

test("a queued roundtrip whose client is gone before its turn does not hold up the ones after it", async () => {
  const handled: string[] = [];
  let idle = 0;
  const gate = roundtripGate<{ method: string; url: string }, FakeRes>(
    (req) => {
      handled.push(req.url);
    },
    () => idle++
  );
  const tick = () => new Promise((r) => setImmediate(r));
  const [a, b, c] = [new FakeRes(), new FakeRes(), new FakeRes()];
  gate({ method: "POST", url: "/a" }, a);
  gate({ method: "POST", url: "/b" }, b);
  gate({ method: "POST", url: "/c" }, c);
  await tick();
  b.end(); // given up while "/a" is stopped at a breakpoint - a response closes once
  a.end();
  await tick();
  assert.deepEqual(handled, ["/a", "/c"]);
  c.end();
  await tick();
  assert.equal(idle, 1);
});
