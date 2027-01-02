import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as path from "path";
import type { AdtRequest, AdtResponse } from "../adtwrite";
import {
  ActivationLog,
  activationRecordOf,
  agentPushDetail,
  agentPushSummary,
  NOT_A_CLASS_FILE,
  PushFlow,
  PushFlowHost,
  PushOutcome,
  RESTRICTED_PUSH,
} from "../pushflow";

/*
 * Push and Activate's ONE flow (pushflow.ts) - the command's path and the
 * `push_and_activate` tool's - over a fake host and the scripted ADT system
 * of adtwrite.test.ts: the fixtures in src/test/fixtures/adt/ (hand-written
 * after abap-adt-api, not recorded). No VS Code, no network, no SAP system.
 *
 * What is pinned: every guard of the user's path holds for an agent's call
 * too, in the same order, and nothing is sent before the questions are
 * answered.
 */

const ROOT = path.join(__dirname, "..");
const FIX = path.join(ROOT, "src/test/fixtures/adt");
const fixture = (name: string) => fs.readFileSync(path.join(FIX, name), "utf8");

const BASE = "http://127.0.0.1:4711/__abap2ui5/secret";
const META = "/sap/bc/adt/oo/classes/zcl_demo_app";
const WS = "/ws";
const MAIN_FILE = `${WS}/src/zcl_demo_app.clas.abap`;
const SERVER_MAIN = "CLASS zcl_demo_app DEFINITION.\r\nENDCLASS.\r\nCLASS zcl_demo_app IMPLEMENTATION.\r\nENDCLASS.\r\n";
const LOCAL_MAIN = "CLASS zcl_demo_app DEFINITION.\nENDCLASS.\nCLASS zcl_demo_app IMPLEMENTATION.\n* changed\nENDCLASS.\n";

const answer = (status: number, body = "", headers: AdtResponse["headers"] = {}): AdtResponse => ({
  status,
  body,
  headers,
});

/** The scripted system: what was sent, per "METHOD path?action". */
function system(overrides: Record<string, () => AdtResponse> = {}) {
  const calls: string[] = [];
  const defaults: Record<string, () => AdtResponse> = {
    [`GET ${META}`]: () => answer(200, fixture("class-metadata.xml"), { "x-csrf-token": "T" }),
    [`GET ${META}/source/main`]: () => answer(200, SERVER_MAIN),
    [`POST ${META}?LOCK`]: () => answer(200, fixture("lock-local.xml")),
    [`PUT ${META}/source/main`]: () => answer(200),
    [`POST ${META}?UNLOCK`]: () => answer(200),
    ["GET /sap/bc/adt/compatibility/graph"]: () => answer(200),
    ["POST /sap/bc/adt/activation"]: () => answer(200, ""),
  };
  const request: AdtRequest = async (url, init) => {
    assert.ok(url.startsWith(BASE), `through the proxy: ${url}`);
    const u = new URL(url);
    const p = u.pathname.slice(new URL(BASE).pathname.length);
    const action = u.searchParams.get("_action");
    const key = `${init.method} ${p}${action ? `?${action}` : ""}`;
    calls.push(key);
    const handler = overrides[key] ?? defaults[key];
    assert.ok(handler, `unexpected request ${key}`);
    return handler();
  };
  return { calls, request };
}

type Asked = Array<[string, Record<string, unknown>]>;

/** A host whose every answer can be set per test; records what it was asked. */
function harness(over: Partial<PushFlowHost> = {}, sys = system()) {
  const asked: Asked = [];
  const note = (what: string, q: object = {}) => {
    const { signal: _signal, ...rest } = q as Record<string, unknown>;
    asked.push([what, rest]);
  };
  const host: PushFlowHost = {
    trusted: () => true,
    readClass: async () => ({ sources: { main: LOCAL_MAIN }, dirty: [] }),
    system: async () => ({ name: "DEV", launchUrlFor: (c) => `https://dev.example:44300/sap/bc/z2ui5?app_start=${c}&sap-client=100` }),
    activeSystemKey: () => "DEV",
    isProduction: () => false,
    connect: async () => {
      note("connect");
      return { base: BASE };
    },
    request: sys.request,
    askFirstPush: async (q) => {
      note("firstPush", q);
      return "push";
    },
    askConflict: async (q) => {
      note("conflict", q);
      return "push";
    },
    confirmAgentPush: async (q) => {
      note("confirm", q);
      return "allow";
    },
    askTransport: async (q) => {
      note("transport", q);
      return undefined;
    },
    confirmActions: () => true,
    showServerDiff: async (q) => note("diff", { part: q.part, file: q.file }),
    serverChangedAt: async () => "2026-12-12T09:00:00Z",
    previewChangedAt: () => undefined,
    progress: (_c, run) => run(),
    relative: (file) => path.relative(WS, file).split(path.sep).join("/"),
    now: () => new Date("2026-12-12T10:00:00Z"),
    log: () => undefined,
    ...over,
  };
  return { flow: new PushFlow(host), asked, sys, kinds: () => asked.map(([k]) => k) };
}

const sent = (o: PushOutcome) => {
  assert.equal(o.kind, "sent", JSON.stringify(o));
  return o as Extract<PushOutcome, { kind: "sent" }>;
};

test("Restricted Mode refuses both callers before anything is read, asked or sent", async () => {
  for (const caller of ["user", "agent"] as const) {
    let read = false;
    const h = harness({ trusted: () => false, readClass: async () => ((read = true), { sources: {}, dirty: [] }) });
    const o = await h.flow.push(MAIN_FILE, caller);
    assert.deepEqual(o, { kind: "refused", reason: RESTRICTED_PUSH });
    assert.equal(read, false);
    assert.deepEqual(h.asked, []);
    assert.deepEqual(h.sys.calls, []);
  }
});

test("a file that is no class part is refused", async () => {
  const h = harness();
  assert.deepEqual(await h.flow.push(`${WS}/src/zcl_demo_app.clas.xml`, "agent"), {
    kind: "refused",
    reason: NOT_A_CLASS_FILE,
  });
});

test("an agent's call is refused while an editor of the class holds unsaved changes", async () => {
  const h = harness({ readClass: async () => ({ sources: { main: LOCAL_MAIN }, dirty: ["main", "implementations"] }) });
  const o = await h.flow.push(MAIN_FILE, "agent");
  assert.equal(o.kind, "refused");
  assert.match((o as { reason: string }).reason, /unsaved changes.*src\/zcl_demo_app\.clas\.abap, src\/zcl_demo_app\.clas\.locals_imp\.abap/);
  assert.deepEqual(h.asked, [], "no connect, no question");
});

test("a file that is not UTF-8 is refused - its umlauts would reach the system as U+FFFD", async () => {
  // what both reads of the host make of a Windows-1252 file
  const text = new TextDecoder("utf-8").decode(Buffer.from("* Gr\u00f6\u00dfe\n", "latin1"));
  const h = harness({ readClass: async () => ({ sources: { main: LOCAL_MAIN, implementations: text }, dirty: [] }) });
  for (const caller of ["user", "agent"] as const) {
    const outcome = await h.flow.push(MAIN_FILE, caller);
    assert.equal(outcome.kind, "refused");
    assert.match("reason" in outcome ? outcome.reason : "", /src\/zcl_demo_app\.clas\.locals_imp\.abap holds characters.*UTF-8/);
  }
  assert.deepEqual(h.kinds(), []);
  assert.deepEqual(h.sys.calls, []);
});

test("a production system is refused before the connection and any question - its origin is enough", async () => {
  for (const over of [
    { system: async () => ({ name: "PRD", role: "production", launchUrlFor: () => "https://prd.example/sap/bc/z2ui5" }) },
    { isProduction: () => true },
  ] as Array<Partial<PushFlowHost>>) {
    const h = harness(over);
    const o = await h.flow.push(MAIN_FILE, "agent");
    assert.equal(o.kind, "refused");
    assert.match((o as { reason: string }).reason, /production system - pushing source to it is refused/);
    assert.deepEqual(h.asked, []);
    assert.deepEqual(h.sys.calls, []);
  }
});

test("no system, the local backend and a connection refusal are refusals with nothing sent", async () => {
  const none = harness({ system: async () => ({ refused: "no active system" }) });
  assert.deepEqual(await none.flow.push(MAIN_FILE, "agent"), { kind: "refused", reason: "no active system", reported: undefined });
  const local = harness({ system: async () => ({ name: "Local (transpiled)", local: true, launchUrlFor: () => "" }) });
  assert.match(JSON.stringify(await local.flow.push(MAIN_FILE, "agent")), /has no ADT/);
  const cert = harness({ connect: async () => ({ refused: "certificate not trusted - answer it with F9" }) });
  const o = await cert.flow.push(MAIN_FILE, "agent");
  assert.equal(o.kind, "refused");
  assert.deepEqual(cert.sys.calls, []);
});

test("the first push of an agent asks the first-push question, and its yes is the call's confirmation", async () => {
  const h = harness();
  const o = sent(await h.flow.push(MAIN_FILE, "agent"));
  assert.equal(o.result.outcome, "activated");
  assert.deepEqual(h.kinds(), ["connect", "firstPush"]);
  assert.deepEqual(h.asked[1][1], { caller: "agent", className: "ZCL_DEMO_APP", where: "DEV (dev.example:44300, client 100)", fileCount: 1 });
  assert.ok(h.sys.calls.includes(`PUT ${META}/source/main`));
});

test("a later push of the same class asks the T11 question; Allow for This Session stops it for that class", async () => {
  let confirms = 0;
  const h = harness({ confirmAgentPush: async () => (confirms++, "allow-session") });
  await h.flow.push(MAIN_FILE, "agent"); // first push: the first-push question
  await h.flow.push(MAIN_FILE, "agent"); // asked: allow-session
  await h.flow.push(MAIN_FILE, "agent"); // not asked again
  assert.equal(confirms, 1);
  assert.deepEqual(h.kinds(), ["connect", "firstPush", "connect", "connect"]);
  assert.equal(h.sys.calls.filter((c) => c === "POST /sap/bc/adt/activation").length, 3);
});

test("the T11 question names the class, the system and the files; Deny sends nothing", async () => {
  const h = harness({ confirmAgentPush: async (q) => (h.asked.push(["confirm", { ...q, signal: undefined }]), "deny") });
  await h.flow.push(MAIN_FILE, "agent");
  const before = h.sys.calls.length;
  const o = await h.flow.push(MAIN_FILE, "agent");
  assert.equal(o.kind, "declined");
  assert.match((o as { reason: string }).reason, /declined the push of ZCL_DEMO_APP. Nothing was sent/);
  assert.equal(h.sys.calls.length, before, "nothing after the question");
  const q = h.asked.find(([k]) => k === "confirm")?.[1] as Record<string, unknown>;
  assert.equal(q.className, "ZCL_DEMO_APP");
  assert.deepEqual(q.files, ["src/zcl_demo_app.clas.abap"]);
});

test("confirmActions off: the first push is still asked (the user's guard), later ones are not", async () => {
  let confirms = 0;
  const h = harness({ confirmActions: () => false, confirmAgentPush: async () => (confirms++, "deny") });
  await h.flow.push(MAIN_FILE, "agent");
  sent(await h.flow.push(MAIN_FILE, "agent"));
  assert.equal(confirms, 0);
  assert.deepEqual(h.kinds(), ["connect", "firstPush", "connect"]);
});

test("the user's own path never gets the T11 question", async () => {
  let confirms = 0;
  const h = harness({ confirmAgentPush: async () => (confirms++, "deny") });
  sent(await h.flow.push(MAIN_FILE, "user"));
  sent(await h.flow.push(MAIN_FILE, "user"));
  assert.equal(confirms, 0);
});

test("first push: Compare opens the diff, a closed dialog declines - nothing sent either way", async () => {
  const cmp = harness({ askFirstPush: async () => "compare" });
  const o = await cmp.flow.push(MAIN_FILE, "agent");
  assert.equal(o.kind, "declined");
  assert.deepEqual(cmp.kinds(), ["connect", "diff"]);
  assert.ok(!cmp.sys.calls.some((c) => c.startsWith("PUT") || c.includes("LOCK")));
  const no = harness({ askFirstPush: async () => undefined });
  assert.equal((await no.flow.push(MAIN_FILE, "agent")).kind, "declined");
  assert.deepEqual(no.sys.calls, []);
});

test("an agent's question nobody answers declines after the deadline; the user's never times out", async () => {
  const never = () => new Promise<undefined>(() => undefined);
  const h = harness({ askFirstPush: never, questionTimeoutMs: 20 });
  const o = await h.flow.push(MAIN_FILE, "agent");
  assert.equal(o.kind, "declined");
  assert.match((o as { reason: string }).reason, /did not answer within 0 s.*Nothing was sent/s);
  assert.deepEqual(h.sys.calls, []);

  const user = harness({
    askFirstPush: () => new Promise((resolve) => setTimeout(() => resolve("push"), 60)),
    questionTimeoutMs: 10,
  });
  sent(await user.flow.push(MAIN_FILE, "user"));
});

test("the deadline's signal is aborted for a late answer", async () => {
  let seen: AbortSignal | undefined;
  const h = harness({
    askFirstPush: (q) => {
      seen = q.signal;
      return new Promise(() => undefined);
    },
    questionTimeoutMs: 10,
  });
  await h.flow.push(MAIN_FILE, "agent");
  assert.equal(seen?.aborted, true);
});

test("conflict: the server changed since the last push - asked; Push Anyway pushes, Show Differences does not", async () => {
  let changedAt = "2026-12-12T09:00:00Z";
  const over: Partial<PushFlowHost> = { serverChangedAt: async () => changedAt };
  const h = harness(over);
  sent(await h.flow.push(MAIN_FILE, "agent")); // remembers 09:00
  changedAt = "2026-12-12T09:30:00Z"; // somebody else changed it
  sent(await h.flow.push(MAIN_FILE, "agent"));
  assert.ok(h.kinds().includes("conflict"));
  const conflict = h.asked.find(([k]) => k === "conflict")?.[1];
  assert.equal(conflict?.seen, "2026-12-12T09:00:00Z");
  assert.equal(conflict?.serverChangedAt, "2026-12-12T09:30:00Z");

  const show = harness({ ...over, askConflict: async () => "show", previewChangedAt: () => "2026-12-12T08:00:00Z" });
  const o = await show.flow.push(MAIN_FILE, "user");
  assert.equal(o.kind, "declined");
  assert.ok(show.kinds().includes("diff"));
  assert.ok(!show.sys.calls.some((c) => c.startsWith("PUT")));
});

test("the transport request is asked of the user (the agent cannot answer it); no answer refuses with the lock released", async () => {
  const sys = system({ [`POST ${META}?LOCK`]: () => answer(200, fixture("lock-transportable.xml")) });
  const h = harness({}, sys);
  const o = sent(await h.flow.push(MAIN_FILE, "agent"));
  assert.equal(o.result.outcome, "refused");
  const q = h.asked.find(([k]) => k === "transport")?.[1];
  assert.equal(q?.caller, "agent");
  assert.equal(q?.className, "ZCL_DEMO_APP");
  assert.ok(sys.calls.includes(`POST ${META}?UNLOCK`));
  assert.ok(!sys.calls.some((c) => c.startsWith("PUT")));
  assert.equal(o.record.outcome, "refused");
  assert.equal(o.record.success, false);
});

test("a transport the user names is used", async () => {
  const sys = system({ [`POST ${META}?LOCK`]: () => answer(200, fixture("lock-transportable.xml")) });
  const h = harness({ askTransport: async () => " A4HK900200 " }, sys);
  const o = sent(await h.flow.push(MAIN_FILE, "agent"));
  assert.equal(o.result.outcome, "activated");
  assert.equal(o.record.transport, "A4HK900200");
});

test("a syntax error: the record carries every message on its workspace-relative file and line", async () => {
  const sys = system({ ["POST /sap/bc/adt/activation"]: () => answer(200, fixture("activation-syntax-error.xml")) });
  const h = harness({}, sys);
  const o = sent(await h.flow.push(`${WS}/src/zcl_demo_app.clas.locals_imp.abap`, "agent"));
  assert.equal(o.record.outcome, "activation-failed");
  assert.equal(o.record.success, false);
  assert.equal(o.record.caller, "agent");
  assert.equal(o.record.time, "2026-12-12T10:00:00.000Z");
  assert.deepEqual(o.record.written, ["src/zcl_demo_app.clas.abap"]);
  assert.deepEqual(o.record.messages, [
    { severity: "error", text: 'Field "CLIENT_X" is unknown.', file: "src/zcl_demo_app.clas.abap", line: 14, column: 8 },
    { severity: "warning", text: 'The variable "LV_UNUSED" is not used.', file: "src/zcl_demo_app.clas.locals_imp.abap", line: 3, column: 2 },
    { severity: "error", text: "Class ZCL_DEMO_APP: Class ZCL_DEMO_APP could not be activated", file: "src/zcl_demo_app.clas.abap", line: 1, column: 0 },
  ]);
  // and the window keeps it
  assert.deepEqual(h.flow.activations.list("zcl_demo_app"), [o.record]);
});

test("a class that does not exist is the system's refusal, recorded", async () => {
  const sys = system({ [`GET ${META}`]: () => answer(404) });
  const h = harness({}, sys);
  const o = sent(await h.flow.push(MAIN_FILE, "user"));
  assert.equal(o.record.outcome, "refused");
  assert.match(o.record.reason ?? "", /does not exist on the system/);
});

test("an exception during the push is a failed record, not a thrown error", async () => {
  const sys = system({
    [`PUT ${META}/source/main`]: () => {
      throw new Error("socket hang up");
    },
  });
  const h = harness({}, sys);
  const o = sent(await h.flow.push(MAIN_FILE, "agent"));
  assert.equal(o.record.outcome, "failed");
  assert.match(o.record.reason ?? "", /socket hang up/);
  assert.ok(sys.calls.includes(`POST ${META}?UNLOCK`));
});

test("agent calls run one at a time: the second question waits for the first answer", async () => {
  let open = 0;
  let maxOpen = 0;
  const h = harness({
    askFirstPush: async () => {
      open++;
      maxOpen = Math.max(maxOpen, open);
      await new Promise((resolve) => setTimeout(resolve, 10));
      open--;
      return "push";
    },
  });
  const other = `${WS}/src/zcl_other.clas.abap`;
  await Promise.all([h.flow.push(MAIN_FILE, "agent"), h.flow.push(other, "agent").catch(() => undefined)]);
  assert.equal(maxOpen, 1);
});

test("a second push of a class waits for the first and sends what the file holds by then", async () => {
  // the system's lock: whoever comes second is refused, as a real one does
  let locked = false;
  let source = SERVER_MAIN;
  let local = LOCAL_MAIN;
  const sys = system({
    [`GET ${META}/source/main`]: () => answer(200, source),
    [`POST ${META}?LOCK`]: () => {
      if (locked) return answer(403, fixture("lock-held.xml"));
      locked = true;
      return answer(200, fixture("lock-local.xml"));
    },
    [`PUT ${META}/source/main`]: () => {
      source = local;
      return answer(200);
    },
    [`POST ${META}?UNLOCK`]: () => {
      locked = false;
      return answer(200);
    },
  });
  // every answer takes a while, so two pushes overlap
  const h = harness({
    readClass: async () => ({ sources: { main: local }, dirty: [] }),
    request: async (url, init) => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      return sys.request(url, init);
    },
  }, sys);
  const first = h.flow.push(MAIN_FILE, "user");
  const second = h.flow.push(MAIN_FILE.replace(".clas.abap", ".clas.locals_imp.abap"), "user");
  await new Promise((resolve) => setTimeout(resolve, 3));
  local = LOCAL_MAIN.replace("* changed", "* changed again");
  assert.equal(sent(await first).record.outcome, "activated");
  assert.equal(sent(await second).record.outcome, "activated");
  assert.match(source, /changed again/);
  assert.equal(locked, false);
  assert.deepEqual(h.flow.activations.list().map((r) => r.outcome), ["activated"]);
});

test("a waiting push never goes to a system chosen in between", async () => {
  // both systems had their first push, so neither asks a question any more
  for (const caller of ["user", "agent"] as const) {
    let active = "DEV";
    const sys = system();
    const h = harness({
      // every answer takes a while, so the second push has to wait
      request: async (url, init) => {
        await new Promise((resolve) => setTimeout(resolve, 1));
        return sys.request(url, init);
      },
      activeSystemKey: () => active,
      confirmActions: () => false,
      system: async () => ({
        name: active,
        launchUrlFor: (c) => `https://${active.toLowerCase()}.example/sap/bc/z2ui5?app_start=${c}`,
      }),
    });
    sent(await h.flow.push(MAIN_FILE, caller));
    active = "QAS";
    sent(await h.flow.push(MAIN_FILE, caller));
    active = "DEV";
    const first = h.flow.push(MAIN_FILE, caller);
    const second = h.flow.push(MAIN_FILE, caller);
    await new Promise((resolve) => setImmediate(resolve));
    const before = h.flow.activations.list().find((r) => r.system === "QAS");
    active = "QAS";
    sent(await first);
    const refused = await second;
    assert.equal(refused.kind, "refused");
    assert.match((refused as { reason: string }).reason, /active system changed/);
    assert.deepEqual(h.flow.activations.list().find((r) => r.system === "QAS"), before);
  }
});

test("the activation log keeps the last outcome per system and class, newest first", () => {
  const log = new ActivationLog();
  const rec = (className: string, system: string, time: string) =>
    activationRecordOf({
      className,
      system,
      base: "/ws/src/x",
      caller: "user",
      result: { outcome: "failed", reason: time },
      time: new Date(time),
      relative: (f) => f,
    });
  log.add(rec("ZCL_A", "DEV", "2026-12-12T08:00:00Z"));
  log.add(rec("ZCL_B", "DEV", "2026-12-12T09:00:00Z"));
  log.add(rec("ZCL_A", "DEV", "2026-12-12T10:00:00Z"));
  log.add(rec("ZCL_A", "QAS", "2026-12-12T11:00:00Z"));
  assert.deepEqual(
    log.list().map((r) => `${r.system} ${r.className} ${r.reason}`),
    ["QAS ZCL_A 2026-12-12T11:00:00Z", "DEV ZCL_A 2026-12-12T10:00:00Z", "DEV ZCL_B 2026-12-12T09:00:00Z"]
  );
  assert.equal(log.list("zcl_b").length, 1);
  log.clear();
  assert.deepEqual(log.list(), []);
});

test("the T11 texts say what is pushed where", () => {
  const q = { className: "ZCL_A", system: "DEV", where: "DEV (dev:443)", files: ["src/zcl_a.clas.abap"] };
  assert.equal(agentPushSummary(q), "push ZCL_A to system 'DEV' and activate it");
  assert.match(agentPushDetail(q), /replaced by the local files and activated, under your user\.\n- src\/zcl_a\.clas\.abap/);
});

test("a failed server timestamp read needs explicit confirmation before writing", async () => {
  const h = harness({
    previewChangedAt: () => "2026-12-12T09:00:00Z",
    serverChangedAt: async () => { throw new Error("offline"); },
    askConflict: async q => { assert.equal(q.serverChangedAt, ""); return undefined; },
  });
  assert.equal((await h.flow.push(MAIN_FILE, "user")).kind, "declined");
  assert.deepEqual(h.sys.calls, []);
});

test("direct compare can inspect an unsaved file without a push prompt or a write", async () => {
  const h = harness({
    readClass: async (_base, _caller, compareOnly) => {
      assert.equal(compareOnly, true);
      return { sources: { main: LOCAL_MAIN }, dirty: ["main"] };
    },
  });
  await h.flow.compare(MAIN_FILE);
  assert.deepEqual(h.kinds(), ["connect", "diff"]);
  assert.deepEqual(h.sys.calls, []);
});

test("an unknown timestamp after activation cannot grant silent pushes", async () => {
  const h = harness({ serverChangedAt: async () => undefined });
  await h.flow.push(MAIN_FILE, "user");
  await h.flow.push(MAIN_FILE, "user");
  assert.deepEqual(h.kinds(), ["connect", "firstPush", "connect", "firstPush"]);
});
