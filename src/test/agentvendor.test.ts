import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "crypto";
import * as fs from "fs";
import * as path from "path";
import {
  AgentError,
  buildDelta,
  createAppClient,
  errorText,
  headerOf,
  fetchTransport,
  PROTOCOL,
  PROTOCOLS,
  RESPONSE_MAX_BYTES,
  validContextId,
  type FetchLike,
} from "../vendor/agent/appclient";
import {
  applyResponse,
  buildSnapshot,
  emptyState,
  followUpActions,
  MAX_VIEW_DEPTH,
  nameOfPath,
  protocolOf,
  SLOT_ORDER,
  viewChanges,
  type AgentSnapshot,
  type ScreenState,
} from "../vendor/agent/snapshot";
import {
  controlName,
  describeArg,
  evalExpression,
  parseBinding,
  parseViewXml,
  parseWire,
} from "../vendor/agent/viewxml";

/*
 * The agent-snapshot code vendored from abap2UI5/mcp-server
 * (scripts/vendor-agent.mjs -> src/vendor/agent/, fixtures ->
 * src/test/fixtures/agent/).
 *
 * Two halves. The first holds the COPIES to their record: every vendored file
 * matches the sha256 `source.json` recorded when it was copied, and every
 * module's header names that commit - so a hand edit fails here, offline, in
 * CI. (Whether the record still matches upstream is
 * `npm run agent-vendor:check`, which needs the source.) The second runs the
 * vendored modules the way mcp-server's own tests do - its recorded backend
 * sessions replayed through the protocol client - so a re-vendor that breaks
 * the behaviour the extension relies on fails here too, and every
 * declaration in the hand-written `.d.ts` files is exercised against the
 * real module.
 */

const ROOT = path.join(__dirname, "..");
const RECORD = JSON.parse(
  fs.readFileSync(path.join(ROOT, "src/vendor/agent/source.json"), "utf8")
) as {
  repository: string;
  commit: string;
  files: Record<string, { from: string; sha256: string }>;
};
const FIX = path.join(ROOT, "src/test/fixtures/agent");

interface Exchange {
  request: { S_FRONT: Record<string, unknown>; MODEL?: unknown };
  response: { S_FRONT: Record<string, unknown>; MODEL?: unknown };
}
interface Step {
  op: "start" | "act";
  arg: unknown;
  exchange?: Exchange;
}
const fixture = (name: string): { steps: Step[] } =>
  JSON.parse(fs.readFileSync(path.join(FIX, `${name}.json`), "utf8"));
const FIXTURES = fs
  .readdirSync(FIX)
  .filter((f) => f.endsWith(".json"))
  .map((f) => f.replace(/\.json$/, ""))
  .sort();

// ------------------------------------------------------- the copies ----

test("every vendored file matches the hash its record holds - no hand edits", () => {
  assert.equal(RECORD.repository, "abap2UI5/mcp-server");
  assert.match(RECORD.commit, /^[0-9a-f]{40}$/);
  const files = Object.keys(RECORD.files);
  assert.ok(files.length >= 4, "three modules and at least one fixture");
  for (const file of files) {
    const text = fs.readFileSync(path.join(ROOT, file), "utf8");
    assert.equal(
      createHash("sha256").update(text, "utf8").digest("hex"),
      RECORD.files[file].sha256,
      `${file} was edited after vendoring - change it in ${RECORD.repository} and run ` +
        "`npm run agent-vendor` instead"
    );
  }
});

test("every vendored module names its source and commit in its header", () => {
  for (const [file, { from }] of Object.entries(RECORD.files)) {
    if (!file.endsWith(".js")) {
      continue;
    }
    const head = fs.readFileSync(path.join(ROOT, file), "utf8").slice(0, 400);
    assert.match(head, /VENDORED - do not edit/);
    assert.ok(head.includes(`${RECORD.repository} ${from}`), file);
    assert.ok(head.includes(`at commit ${RECORD.commit}`), file);
  }
});

test("the vendored folders hold nothing the record does not know", () => {
  const listed = new Set(Object.keys(RECORD.files));
  for (const dir of ["src/vendor/agent", "src/test/fixtures/agent"]) {
    for (const f of fs.readdirSync(path.join(ROOT, dir))) {
      if (f.endsWith(".d.ts") || f === "source.json") {
        continue; // ours: the typings and the record itself
      }
      assert.ok(listed.has(`${dir}/${f}`), `${dir}/${f} is not vendored`);
    }
  }
});

test("docs/agents.md links the snapshot contract at the vendored commit", () => {
  // scripts/vendor-agent.mjs moves the link with the pin; a link at another
  // commit documents a client the extension does not run
  const readme = fs.readFileSync(path.join(ROOT, "docs", "agents.md"), "utf8");
  const commits = [
    ...readme.matchAll(
      /https:\/\/github\.com\/abap2UI5\/mcp-server\/blob\/([0-9a-f]{40})\/docs\/agent-snapshot\.md/g
    ),
  ].map((m) => m[1]);
  assert.ok(commits.length >= 1, "docs/agents.md links docs/agent-snapshot.md at a commit");
  for (const commit of commits) {
    assert.equal(commit, RECORD.commit, "re-run `npm run agent-vendor` instead of editing the link");
  }
});

// ------------------------------------------------------- the parsers ----

test("viewxml: namespaces, bindings, expressions and wires", () => {
  const root = parseViewXml(
    '<mvc:View xmlns="sap.m" xmlns:mvc="sap.ui.core.mvc"><Input value="{/S/NAME}"/></mvc:View>'
  );
  const view = root.children[0];
  assert.equal(controlName(view), "sap.ui.core.mvc.View");
  assert.equal(controlName(view.children[0]), "sap.m.Input");
  assert.deepEqual(parseBinding("{/S/NAME}"), {
    kind: "path",
    path: "/S/NAME",
    model: "",
    relative: false,
  });
  assert.equal(parseBinding("{= ${/X} > 1 }").kind, "expression");
  assert.equal(
    evalExpression(
      "${/N} > 2 && ${/M} === 'A'",
      (p) => ({ "/N": 3, "/M": "A" } as Record<string, unknown>)[p]
    ),
    true
  );
  assert.equal(evalExpression("${/N}.toFixed(2)", () => 1), undefined, "no calls, no eval");
  const wire = parseWire(".eB(['SAVE'], ${NAME}, 'x')");
  assert.ok(wire && wire.fn === "eB");
  assert.equal(wire.event, "SAVE");
  assert.deepEqual(
    wire.args.map((a) => a.describe ?? a.value),
    ["$row:NAME", "x"]
  );
  assert.equal(describeArg("${$source>/text}").describe, "$source:text");
  assert.equal(nameOfPath("/XX/S_SCREEN/NAME"), "S_SCREEN-NAME");
  assert.deepEqual(buildDelta(["/T/1/Q"], { T: [{ Q: 1 }, { Q: 2 }] }), {
    T: { __delta: { 1: { Q: 2 } } },
  });
  // verbatim: the body is text/plain, a tag in it is text (protocol spec/errors.md)
  assert.equal(errorText(500, "<pre>boom</pre>"), "HTTP 500: <pre>boom</pre>");
  assert.equal(PROTOCOL, 3);
  assert.deepEqual([...PROTOCOLS], [2, 3]);
  assert.equal(headerOf({ "SAP-ContextId": ["c1"] }, "sap-contextid"), "c1");
  assert.equal(validContextId("undefined"), false);
});

// ----------------------------------------------------- the snapshot ----

const KEYS = [
  "snapshotVersion",
  "session",
  "app",
  "title",
  "layer",
  "fields",
  "actions",
  "tables",
  "messages",
  "texts",
  "unsupported",
];

function stateOf(name: string): ScreenState {
  let st = emptyState();
  for (const s of fixture(name).steps) {
    if (s.exchange) {
      st = applyResponse(st, s.exchange.response);
    }
  }
  return st;
}

test("every fixture's last screen is a snapshot v1 in the documented key order", () => {
  for (const name of FIXTURES) {
    const snap = buildSnapshot({ state: stateOf(name) });
    assert.deepEqual(Object.keys(snap), KEYS, name);
    assert.equal(snap.snapshotVersion, 1);
    assert.match(snap.session, /^[0-9A-F]{32}$/, name);
    for (const f of snap.fields) {
      assert.match(f.id, /^f\d+$/);
      assert.ok(["main", "popup", "popover"].includes(f.layer));
    }
    for (const a of snap.actions) {
      assert.match(a.id, /^a\d+$/);
      assert.ok(["screen", "row"].includes(a.scope));
    }
  }
});

// ---------------------------------------- the client, replayed sessions ----

const BASE = "http://127.0.0.1:4471/";

/** mcp-server's own replay: the fixture's exchanges answered in order, and
 *  any request that differs from the recorded one fails the test. */
function replay(name: string) {
  const exchanges = fixture(name)
    .steps.filter((s) => s.exchange)
    .map((s) => s.exchange as Exchange);
  const sent: Array<Exchange["request"]> = [];
  const fetchImpl: FetchLike = async (url, init) => {
    assert.equal(url, BASE);
    assert.equal(init.method, "POST");
    const body = JSON.parse(init.body ?? "").value;
    sent.push(body);
    const next = exchanges[sent.length - 1];
    assert.ok(next, `request ${sent.length} was not in the recording`);
    assert.deepEqual(body, next.request, `request ${sent.length} differs from the recorded one`);
    const text = JSON.stringify(next.response);
    return { ok: true, status: 200, text: async () => text };
  };
  return { fetchImpl, sent, exchanges };
}

async function run(name: string) {
  const r = replay(name);
  const client = createAppClient({ baseUrl: BASE, fetchImpl: r.fetchImpl });
  const snaps: AgentSnapshot[] = [];
  let snap: AgentSnapshot | undefined;
  for (const step of fixture(name).steps) {
    snap =
      step.op === "start"
        ? await client.start(String(step.arg))
        : await client.act(snap!.session, step.arg as object);
    snaps.push(snap);
  }
  assert.equal(r.sent.length, r.exchanges.length, `${name}: every recorded request was sent`);
  return { client, snaps, sent: r.sent };
}

test("every recorded session replays request for request through the vendored client", async () => {
  for (const name of FIXTURES) {
    await run(name);
  }
});

test("values travel as the model delta, the popup's model with the popup's event", async () => {
  const form = await run("form-381");
  assert.deepEqual(form.sent[1].MODEL, {
    MESSAGE: "hello agent",
    DOCK_TO_ANCHOR: true,
    MY: "left top",
  });
  const table = await run("table-011");
  assert.deepEqual(table.sent[2].MODEL, {
    T_TAB: { __delta: { 0: { TITLE: "changed" }, 1: { SELKZ: true } } },
  });
  const popup = await run("popup-009");
  assert.equal(popup.snaps[1].layer, "popup");
  assert.deepEqual(popup.sent[2].MODEL, {
    T_SUGGESTION_SEL: { __delta: { 2: { SELKZ: true } } },
  });
  const closed = await run("popup-012");
  assert.equal(closed.sent.length, 4, "@CLOSE_POPUP is performed locally");
  assert.equal(closed.snaps[2].session, closed.snaps[1].session);
});

test("a selection dialog is a table and its confirm is the pick, row-valued parameters filled from `row`", async () => {
  const select = await run("select-623");
  assert.deepEqual(select.sent[3].S_FRONT.T_EVENT_ARG, ["Notebook Basic 17"]);
  const f4 = await run("cgui-f4-06");
  const dialog = f4.snaps[3].tables[0];
  assert.equal(dialog.control, "sap.m.TableSelectDialog");
  assert.equal(dialog.selectionMode, "Single");
  assert.equal(dialog.selectionField, "ZZSELKZ");
  // ${$parameters>/selectedItem}.getBindingContext().getPath() of the picked row
  assert.deepEqual(f4.sent[4].S_FRONT.T_EVENT_ARG, ["/MR_VIEW/*/0"]);
  // the '*' node of a data reference carries the __delta (abap2UI5 #3026,
  // mcp-server #73)
  assert.deepEqual(f4.sent[4].MODEL, { MR_VIEW: { "*": { __delta: { 0: { ZZSELKZ: true } } } } });
  assert.equal(f4.snaps[4].fields.find((f: { name: string }) => f.name === "P_PLANT")?.value, "3000");
});

test("protocol 3 (abap2UI5 1.151.0 on) is read: VIEWS in slot order, ACTIONS as the follow-up actions", () => {
  const steps = fixture("agent-p3").steps.filter((s) => s.exchange);
  const start = steps[0].exchange!.response;
  assert.equal(protocolOf(start), 3);
  assert.deepEqual(SLOT_ORDER, ["MAIN", "NEST", "NEST2", "POPUP", "POPOVER"]);
  // the keys arrive as MAIN, POPOVER, POPUP - applied in SLOT_ORDER
  assert.deepEqual(
    viewChanges(start).map((c) => c.slot),
    ["MAIN", "POPUP", "POPOVER"]
  );
  assert.deepEqual(followUpActions(steps[1].exchange!.response), [
    ["MESSAGE_TOAST", "show", "saved ACME express=X priority=A"],
  ]);
  // protocol 2: the same two readers over the S_ACTION envelope
  const v2 = fixture("form-381").steps.find((s) => s.exchange)!.exchange!.response;
  assert.equal(protocolOf(v2), 2);
  assert.equal(viewChanges(v2)[0].slot, "MAIN");
  assert.equal(protocolOf({ S_FRONT: { ACTIONS: [] } }), 3, "a protocol-3 section without the number");
  assert.equal(protocolOf({ S_FRONT: {} }), 2, "a backend older than the field");
});

test("MODEL.__WINDOW of a backend up to 1.152.0 is ignored: no total, no window, never sent back", async () => {
  // abap2UI5 removed window_bind_tab after 1.152.0 and the client followed;
  // cgui-f4-06 was recorded on 1.149.0, its value help bound with it
  const f4 = await run("cgui-f4-06");
  assert.ok(f4.sent.every((b) => !b.MODEL || !("__WINDOW" in (b.MODEL as object))));
  assert.ok(f4.snaps[2].tables.every((t) => !("total" in t) && !("window" in t)));
  assert.ok(!JSON.stringify(f4.snaps).includes("__WINDOW"));
});

test("a response of a protocol the client does not read is refused whole", async () => {
  for (const [declared, adopted] of [[2, true], [3, true], [4, false]] as const) {
    const client = createAppClient({
      baseUrl: BASE,
      fetchImpl: async () => {
        const text = JSON.stringify({
          S_FRONT: {
            ID: "D1",
            APP: "ZCL_APP",
            PROTOCOL: declared,
            ...(declared === 2
              ? { S_ACTION: { T_SYSTEM: [["VIEW_SLOTS", "display", "MAIN", "<mvc:View xmlns:mvc=\"sap.ui.core.mvc\"/>"]] } }
              : { VIEWS: { MAIN: { XML: "<mvc:View xmlns:mvc=\"sap.ui.core.mvc\"/>" } } }),
          },
        });
        return { ok: true, status: 200, text: async () => text };
      },
    });
    const started = client.start("zcl_app");
    if (adopted) {
      assert.equal((await started).app, "ZCL_APP", `protocol ${declared}`);
    } else {
      await assert.rejects(
        started,
        (e: unknown) => e instanceof AgentError && /speaks protocol 2 and 3/.test(e.message)
      );
    }
  }
});

test("MessagePopover and MessageView items are messages with their own source", () => {
  const popover = buildSnapshot({ state: stateOf("cgui-popover-07") });
  assert.ok(
    popover.messages.some((m) => m.source === "popover" && m.type === "warning"),
    "the popover's item"
  );
  const view = buildSnapshot({ state: stateOf("messages-452") });
  const item = view.messages.find((m) => m.source === "messageview" && m.subtitle);
  assert.ok(item, "a MessageView item with its subtitle");
  assert.equal(typeof item.description, "string");
});

test("refusals name what is allowed, and nothing goes over the wire", async () => {
  const r = replay("popup-009");
  const client = createAppClient({ baseUrl: BASE, fetchImpl: r.fetchImpl });
  const s = (await client.start("z2ui5_cl_smp_app_009")).session;
  const rejects = (p: Promise<unknown>, re: RegExp) =>
    assert.rejects(p, (e: unknown) => e instanceof AgentError && re.test(e.message));
  await rejects(client.act(s, { event: "NOPE" }), /no action 'NOPE' on this screen - allowed events: /);
  await rejects(client.act(s, { values: { NOPE: 1 } }), /no field 'NOPE' on this screen - fields you can fill: /);
  await rejects(client.act(s, { row: 1 }), /`row` belongs to an event/);
  assert.equal(r.sent.length, 1, "only the start");
  assert.throws(() => client.describe("nope"), /unknown session 'nope'/);
});

test("an event whose answer was lost leaves the session out of sync until describe resyncs it", async () => {
  const view =
    '<mvc:View xmlns="sap.m" xmlns:mvc="sap.ui.core.mvc"><Page title="T"><Button text="Go" press=".eB([\'GO\'])"/></Page></mvc:View>';
  const events: unknown[] = [];
  let drop = true;
  const client = createAppClient({
    baseUrl: BASE,
    backendHint: "",
    fetchImpl: async (_url, init) => {
      const front = JSON.parse(init.body ?? "{}").value.S_FRONT;
      events.push(front.EVENT);
      if (front.EVENT && drop) {
        // the connection was made and lost: the event may have run
        throw Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
      }
      const text = JSON.stringify({
        S_FRONT: {
          ID: `D${events.length}`,
          APP: "ZCL_APP",
          PROTOCOL: 2,
          ...(front.EVENT ? {} : { S_ACTION: { T_SYSTEM: [["VIEW_SLOTS", "display", "MAIN", view]] } }),
        },
      });
      return { ok: true, status: 200, text: async () => text };
    },
  });
  const s = (await client.start("zcl_app")).session;
  await assert.rejects(
    client.act(s, { event: "GO" }),
    (e: unknown) =>
      e instanceof AgentError &&
      /after the request had been sent/.test(e.message) &&
      new RegExp(`session '${s}' is out of sync: event GO may have run`).test(e.message)
  );
  drop = false;
  await assert.rejects(
    client.act(s, { event: "GO" }),
    (e: unknown) => e instanceof AgentError && /^nothing was sent - session '.*' is out of sync/.test(e.message)
  );
  assert.equal(events.length, 2, "the refused event was not sent");
  // an act without an event is a read: it does not resync
  assert.equal((await client.act(s, {})).session, s);
  await assert.rejects(client.act(s, { event: "GO" }), /nothing was sent/);
  assert.equal(client.describe(s).session, s);
  assert.equal((await client.act(s, { event: "GO" })).session, "D3");
});

test("a refused connection is said as one: nothing reached the backend, nothing is out of sync", async () => {
  const client = createAppClient({
    baseUrl: BASE,
    backendHint: "",
    fetchImpl: async () => {
      throw Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:1"), { code: "ECONNREFUSED" });
    },
  });
  await assert.rejects(
    client.start("zcl_app"),
    (e: unknown) =>
      e instanceof AgentError &&
      e.sent === undefined &&
      e.message === "the backend did not answer (connect ECONNREFUSED 127.0.0.1:1)"
  );
});

test("the default transport stops reading at its cap", async () => {
  assert.equal(RESPONSE_MAX_BYTES, 32 * 1024 * 1024);
  const chunk = new Uint8Array(1024).fill(0x20);
  const transport = fetchTransport({
    baseUrl: BASE,
    maxBytes: 4096,
    fetchImpl: async () => ({
      status: 200,
      body: (async function* () {
        for (;;) yield chunk;
      })(),
      text: async () => assert.fail("not read whole"),
    }),
  });
  await assert.rejects(
    transport({ method: "POST", body: "{}", headers: {}, signal: AbortSignal.timeout(5000), draftId: null }),
    (e: unknown) =>
      e instanceof AgentError && e.sent === "did" && /answered more than 4096 bytes/.test(e.message)
  );
});

test("a view nested deeper than MAX_VIEW_DEPTH is cut and named, not walked", () => {
  const depth = MAX_VIEW_DEPTH + 50;
  const xml =
    '<mvc:View xmlns="sap.m" xmlns:mvc="sap.ui.core.mvc">' +
    "<VBox>".repeat(depth) +
    "<Input value=\"{/X}\"/>" +
    "</VBox>".repeat(depth) +
    "</mvc:View>";
  const state = applyResponse(emptyState(), {
    S_FRONT: { ID: "D1", APP: "ZCL_APP", PROTOCOL: 3, VIEWS: { MAIN: { XML: xml } } },
    MODEL: { X: "a" },
  });
  assert.equal(emptyState().timer, null);
  assert.equal(state.timer, null);
  const snap = buildSnapshot({ state });
  assert.deepEqual(snap.fields, [], "the input lies below the cut");
  assert.ok(
    snap.unsupported.some((u) => u.includes(`nested deeper than ${MAX_VIEW_DEPTH} levels`)),
    snap.unsupported.join("\n")
  );
});
