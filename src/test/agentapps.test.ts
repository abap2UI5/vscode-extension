import { settingsOf } from "../manifestsettings";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as path from "path";
import {
  agentEndpoint,
  boundedInt,
  classNameOf,
  CONFIRM_ACTIONS_KEY,
  CONFIRM_TIMEOUT_MS,
  confirmDetail,
  confirmSummary,
  createAgentAppTools,
  createSystemTransport,
  DISABLED_MESSAGE,
  ENABLE_APP_TOOLS_KEY,
  SYSTEM_HINT,
  systemLocation,
  WINDOW_REFUSAL,
  type AgentAppsDeps,
  type AgentSystem,
  type ConfirmAnswer,
  type ConfirmRequest,
  type SystemRequest,
  type SystemResponse,
  runAppTarget,
} from "../agentapps";
import { handleMcpMessage, type McpTool, type McpToolResult } from "../mcprpc";
import type { AgentSnapshot } from "../vendor/agent/snapshot";

/*
 * The app_* tools on a real system (agentapps.ts): the transport through the
 * auth proxy, the system selection, the safety gate - against a scripted
 * system that answers with mcp-server's recorded backend sessions (the
 * vendored src/test/fixtures/agent/). The snapshot and the client's own
 * validation are mcp-server's and tested in agentvendor.test.ts; this file
 * pins what the extension adds around them, and that a session replays here
 * with exactly the bodies the recording has - save for the start request's
 * location, which must name the SYSTEM, never the proxy.
 */

const ROOT = path.join(__dirname, "..");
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

const TEMPLATE = "https://dev.example:44300/sap/bc/z2ui5?app_start={class}&sap-client=100";
const PROXY = "http://127.0.0.1:50123/__abap2ui5/SECRETTOKEN";
const ENDPOINT_VIA_PROXY = `${PROXY}/sap/bc/z2ui5?sap-client=100`;
const LOCATION = {
  ORIGIN: "https://dev.example:44300",
  PATHNAME: "/sap/bc/z2ui5",
};

const system = (name: string, template = TEMPLATE): AgentSystem => ({
  name,
  launchUrlFor: (cls: string) =>
    template.replace("{class}", encodeURIComponent(cls.toUpperCase())),
});

interface Sent {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: { value: Exchange["request"] };
}

const json = (status: number, body: unknown, headers: Record<string, string | string[]> = {}): SystemResponse => ({
  status,
  headers,
  body: typeof body === "string" ? body : JSON.stringify(body),
});

/** A system that answers a fixture's exchanges in order: every request has
 *  to be the recorded one, the start's location rewritten to the system's. */
function scriptedSystem(name: string) {
  const exchanges = fixture(name)
    .steps.filter((s) => s.exchange)
    .map((s) => s.exchange as Exchange);
  const sent: Sent[] = [];
  const request: SystemRequest = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    sent.push({ url, method: init.method, headers: init.headers, body });
    const next = exchanges[sent.length - 1];
    assert.ok(next, `request ${sent.length} was not in the recording`);
    const want = structuredClone(next.request);
    if (want.S_FRONT.ORIGIN !== undefined) {
      const cls = new URLSearchParams(String(want.S_FRONT.SEARCH)).get("app_start");
      Object.assign(want.S_FRONT, LOCATION, {
        SEARCH: `?sap-client=100&app_start=${cls}`,
      });
    }
    assert.deepEqual(body?.value, want, `request ${sent.length} differs from the recorded one`);
    return json(200, next.response);
  };
  return { request, sent, exchanges };
}

function harness(over: Partial<AgentAppsDeps> = {}) {
  const calls = { connect: 0, search: [] as string[] };
  /** every question put to the user, and what they answer next (default: Allow) */
  const asked: ConfirmRequest[] = [];
  const answers: ConfirmAnswer[] = [];
  let active: ReturnType<typeof system> | undefined = system("DEV");
  let proxyUp = true;
  const deps: AgentAppsDeps = {
    enabled: () => true,
    confirmActions: () => true,
    confirm: async (request) => {
      asked.push(request);
      return answers.shift() ?? "allow";
    },
    activeSystem: () => active,
    systemNames: () => ["DEV", "QAS"],
    connect: async () => {
      calls.connect++;
      proxyUp = true;
      return { sapClient: "100" };
    },
    proxyBase: (origin) =>
      proxyUp && origin === "https://dev.example:44300" ? PROXY : undefined,
    searchClasses: async (query) => {
      calls.search.push(query);
      return [
        { name: "Z2UI5_CL_SMP_APP_009", description: "Value help", packageName: "Z2UI5_SMP" },
        { name: "ZCL_OTHER" },
      ];
    },
    request: async () => {
      throw new Error("no request expected");
    },
    log: () => undefined,
    ...over,
  };
  const tools = createAgentAppTools(deps);
  const call = (name: string, args: Record<string, unknown>): Promise<McpToolResult> =>
    tools.find((t) => t.name === name)!.handler(args);
  return {
    tools,
    call,
    calls,
    asked,
    answers,
    setActive: (s: ReturnType<typeof system> | undefined) => (active = s),
    setProxy: (up: boolean) => (proxyUp = up),
  };
}

const textOf = (r: McpToolResult) => r.content[0].text ?? "";
const snapOf = (r: McpToolResult): AgentSnapshot => {
  assert.ok(!r.isError, textOf(r));
  return JSON.parse(textOf(r));
};

// ------------------------------------------------------------ the gate ----

test("switched off, every tool refuses with how to allow it - and touches nothing", async () => {
  let requested = false;
  const h = harness({
    enabled: () => false,
    request: async () => {
      requested = true;
      return json(200, {});
    },
  });
  assert.deepEqual(
    h.tools.map((t) => t.name),
    ["app_list", "app_start", "app_describe", "app_act"],
    "listed even while off - a client reads the list once per server start"
  );
  for (const [name, args] of [
    ["app_list", {}],
    ["app_start", { app: "z2ui5_cl_smp_app_009" }],
    ["app_describe", { session: "X" }],
    ["app_act", { session: "X", event: "SAVE" }],
  ] as const) {
    const r = await h.call(name, args);
    assert.equal(r.isError, true, name);
    assert.equal(textOf(r), DISABLED_MESSAGE);
  }
  assert.match(DISABLED_MESSAGE, /abap2ui5\.agent\.enableAppTools/);
  assert.equal(h.calls.connect, 0, "no credential prompt");
  assert.equal(requested, false, "nothing sent");
});

test("the setting is off by default, user/machine scope, and restricted in untrusted workspaces", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const key = `abap2ui5.${ENABLE_APP_TOOLS_KEY}`;
  const setting = settingsOf<Record<string, unknown>>(pkg)[key];
  assert.ok(setting, key);
  assert.equal(setting.default, false);
  assert.equal(setting.scope, "machine", "a cloned repository must not be able to switch it on");
  assert.ok(
    pkg.capabilities.untrustedWorkspaces.restrictedConfigurations.includes(key)
  );
});

test("every tool that acts says that it acts for real", () => {
  const h = harness();
  for (const name of ["app_list", "app_start", "app_act"]) {
    const description = h.tools.find((t) => t.name === name)!.description;
    assert.match(description, /FOR REAL on the active SAP system as the configured user/, name);
  }
});

// ------------------------------------------------- the confirmation ----

/** The question without its signal, for comparing. */
const plain = ({ signal: _signal, ...rest }: ConfirmRequest) => rest;

/** A system that starts any class with one button, and answers every event. */
function buttonSystem() {
  const sent: Array<{ app?: string; event?: unknown }> = [];
  const view =
    '<mvc:View xmlns="sap.m" xmlns:mvc="sap.ui.core.mvc"><Page title="T"><Button text="Go" press=".eB([\'GO\'])"/></Page></mvc:View>';
  const request: SystemRequest = async (_url, init) => {
    const front = JSON.parse(init.body ?? "{}").value.S_FRONT;
    const app = front.SEARCH
      ? String(new URLSearchParams(front.SEARCH).get("app_start")).toUpperCase()
      : undefined;
    sent.push({ app, event: front.EVENT });
    return json(200, {
      S_FRONT: {
        ID: `D${sent.length}`,
        APP: app ?? "ZCL_A",
        PROTOCOL: 2,
        ...(app ? { S_ACTION: { T_SYSTEM: [["VIEW_SLOTS", "display", "MAIN", view]] } } : {}),
      },
    });
  };
  return { request, sent };
}

test("the confirmation setting is on by default, user/machine scope, and restricted in untrusted workspaces", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(CONFIRM_ACTIONS_KEY, "agent.confirmActions");
  const key = `abap2ui5.${CONFIRM_ACTIONS_KEY}`;
  const setting = settingsOf<Record<string, unknown>>(pkg)[key];
  assert.ok(setting, key);
  assert.equal(setting.type, "boolean");
  assert.equal(setting.default, true, "asking is the default");
  assert.equal(setting.scope, "machine", "a cloned repository must not be able to switch it off");
  assert.ok(
    pkg.capabilities.untrustedWorkspaces.restrictedConfigurations.includes(key)
  );
});

test("with defaults, a start and every event wait for the user's Allow - with what is sent in the question", async () => {
  const sys = scriptedSystem("form-381");
  const h = harness({ request: sys.request });
  const steps = fixture("form-381").steps;
  let snap = snapOf(await h.call("app_start", { app: steps[0].arg }));
  assert.deepEqual(h.asked.map(plain), [
    { kind: "start", system: "DEV", className: "Z2UI5_CL_SMP_APP_381", values: {} },
  ]);
  assert.equal(h.asked[0].signal.aborted, false);
  // values without an event: nothing is sent, so nothing is asked
  snap = snapOf(await h.call("app_act", { session: snap.session, values: { f1: "hello agent" } }));
  assert.equal(h.asked.length, 1);
  assert.equal(sys.sent.length, 1);
  assert.equal(snap.pending?.length, 1);
  // the event: the pending edit and this call's values are both in the question
  snap = snapOf(
    await h.call("app_act", {
      session: snap.session,
      values: { f6: true, f4: "left top" },
      event: "SHOW",
    })
  );
  assert.equal(h.asked.length, 2);
  const question = plain(h.asked[1]);
  assert.equal(question.kind, "event");
  assert.equal(question.system, "DEV");
  assert.equal(question.className, "Z2UI5_CL_SMP_APP_381");
  assert.equal(question.event, "SHOW");
  assert.equal(question.action?.event, "SHOW");
  assert.deepEqual(Object.values(question.values), ["hello agent", true, "left top"]);
  assert.deepEqual(Object.keys(question.values).slice(1), ["f6", "f4"]);
  // a plain Allow is for that one step: the next event is asked about again
  snapOf(await h.call("app_act", { session: snap.session, ...(steps[2].arg as object) }));
  assert.equal(h.asked.length, 3);
  assert.equal(h.asked[2].event, "TOAST_CLOSED");
  assert.equal(sys.sent.length, sys.exchanges.length, "the recorded session, request for request");
});

test("the question is asked BEFORE anything is sent", async () => {
  const sys = buttonSystem();
  const sentWhenAsked: number[] = [];
  const h = harness({
    request: sys.request,
    confirm: async () => {
      sentWhenAsked.push(sys.sent.length);
      return "allow";
    },
  });
  const snap = snapOf(await h.call("app_start", { app: "zcl_a" }));
  await h.call("app_act", { session: snap.session, event: "GO" });
  assert.deepEqual(sentWhenAsked, [0, 1]);
  assert.equal(h.calls.connect, 0);
});

test("Deny is a refusal that says the user declined - no error, nothing sent, the session kept", async () => {
  const sys = buttonSystem();
  const h = harness({ request: sys.request });
  h.answers.push("deny");
  const start = await h.call("app_start", { app: "zcl_a" });
  assert.equal(start.isError, undefined, "the tool worked - the user said no");
  assert.equal(
    textOf(start),
    "The user declined the request to start ZCL_A on system 'DEV'. Nothing was sent to the system. " +
      "Do not retry it unless the user asks for it."
  );
  assert.equal(sys.sent.length, 0);
  // a denied start was not "the first start": the next one is asked about again
  const snap = snapOf(await h.call("app_start", { app: "zcl_a" }));
  assert.equal(h.asked.length, 2);
  h.answers.push("deny");
  const act = await h.call("app_act", { session: snap.session, event: "GO" });
  assert.equal(act.isError, undefined);
  assert.equal(
    textOf(act),
    "The user declined the request to fire event GO in ZCL_A on system 'DEV'. Nothing was sent to " +
      "the system. Do not retry it unless the user asks for it."
  );
  assert.equal(sys.sent.length, 1, "only the allowed start went out");
  // the session is as it was, and an allowed event still goes through
  assert.equal(snapOf(await h.call("app_describe", { session: snap.session })).session, snap.session);
  snapOf(await h.call("app_act", { session: snap.session, event: "GO" }));
  assert.deepEqual(sys.sent.map((s) => s.event), [undefined, "GO"]);
});

test("a closed dialog, an unknown answer and a failing question all count as Deny", async () => {
  const sys = buttonSystem();
  const logged: string[] = [];
  let n = 0;
  const h = harness({
    request: sys.request,
    log: (m) => logged.push(m),
    confirm: async () => {
      n++;
      if (n === 1) {
        return undefined;
      }
      if (n === 2) {
        return "yes" as unknown as ConfirmAnswer;
      }
      throw new Error("no window");
    },
  });
  for (let i = 0; i < 3; i++) {
    const r = await h.call("app_start", { app: "zcl_a" });
    assert.equal(r.isError, undefined);
    assert.match(textOf(r), /^The user declined the request to start ZCL_A/);
  }
  assert.equal(sys.sent.length, 0);
  assert.ok(logged.some((m) => /the confirmation failed - Error: no window/.test(m)));
});

test("no answer within the timeout is a refusal too - and a late Allow sends nothing", async () => {
  const sys = buttonSystem();
  let answerLate: ((a: ConfirmAnswer) => void) | undefined;
  const signals: AbortSignal[] = [];
  const questions: Promise<ConfirmAnswer>[] = [];
  let askedAgain: () => void = () => undefined;
  const secondQuestion = new Promise<void>((resolve) => (askedAgain = resolve));
  const h = harness({
    request: sys.request,
    confirmTimeoutMs: 20,
    confirm: (request) => {
      signals.push(request.signal);
      if (signals.length === 2) {
        askedAgain();
      }
      const question = new Promise<ConfirmAnswer>((resolve) => (answerLate = resolve));
      questions.push(question);
      return question;
    },
  });
  const r = await h.call("app_start", { app: "zcl_a" });
  assert.equal(r.isError, undefined);
  assert.equal(
    textOf(r),
    "The user did not answer the confirmation within 0.02 s, which counts as declined: the request " +
      "to start ZCL_A on system 'DEV' was not carried out. Nothing was sent to the system. " +
      "Do not retry it unless the user asks for it."
  );
  assert.equal(signals[0].aborted, true, "the plumbing can tell that the answer no longer counts");
  // No sleeps: each wait below ends on a definite signal - the late answer
  // having arrived, the second question being put (or the second start
  // answering without one, which the assertion after it then fails on).
  answerLate!("allow-session");
  await questions[0];
  assert.equal(sys.sent.length, 0, "nothing sent after the fact");
  // and the late 'for this session' was not remembered: the next start asks again
  const again = h.call("app_start", { app: "zcl_a" });
  await Promise.race([secondQuestion, again]);
  assert.equal(signals.length, 2, "the next start asked again");
  answerLate!("allow");
  snapOf(await again);
  assert.equal(sys.sent.length, 1, "only the allowed start was sent - the late Allow sent nothing, before or after");
  assert.equal(CONFIRM_TIMEOUT_MS, 120_000);
});

test("Allow for This Session stops the questions for that class on that system only", async () => {
  const sys = buttonSystem();
  const h = harness({ request: sys.request });
  h.answers.push("allow-session");
  let a = snapOf(await h.call("app_start", { app: "zcl_a" }));
  assert.equal(h.asked.length, 1);
  a = snapOf(await h.call("app_act", { session: a.session, event: "GO" }));
  snapOf(await h.call("app_act", { session: a.session, event: "GO" }));
  snapOf(await h.call("app_start", { app: "ZCL_A" }));
  assert.equal(h.asked.length, 1, "ZCL_A: starts and events, no more questions");
  // another class is asked about as before
  const b = snapOf(await h.call("app_start", { app: "zcl_b" }));
  assert.equal(h.asked.length, 2);
  assert.equal(h.asked[1].className, "ZCL_B");
  snapOf(await h.call("app_act", { session: b.session, event: "GO" }));
  assert.equal(h.asked.length, 3);
  assert.equal(h.asked[2].className, "ZCL_B");
  assert.equal(h.asked[2].kind, "event");
  // and so is the same class on another system
  h.setActive(system("QAS", TEMPLATE));
  snapOf(await h.call("app_start", { app: "zcl_a" }));
  assert.equal(h.asked.length, 4);
  assert.deepEqual([h.asked[3].system, h.asked[3].className], ["QAS", "ZCL_A"]);
  // a new server (a new window) remembers nothing
  const fresh = harness({ request: sys.request });
  snapOf(await fresh.call("app_start", { app: "zcl_a" }));
  assert.equal(fresh.asked.length, 1);
});

test("only the FIRST start of a class is asked about - its events still are", async () => {
  const sys = buttonSystem();
  const h = harness({ request: sys.request });
  snapOf(await h.call("app_start", { app: "zcl_a" }));
  const second = snapOf(await h.call("app_start", { app: "zcl_a" }));
  assert.equal(h.asked.length, 1, "the second start of ZCL_A is not asked about");
  await h.call("app_act", { session: second.session, event: "GO" });
  assert.equal(h.asked.length, 2);
  assert.equal(h.asked[1].kind, "event");
  snapOf(await h.call("app_start", { app: "zcl_b" }));
  assert.equal(h.asked.length, 3, "another class's first start is");
});

test("one question at a time, and an Allow for This Session answers the calls waiting behind it", async () => {
  const sys = buttonSystem();
  let open = 0;
  let most = 0;
  let asked = 0;
  const h = harness({
    request: sys.request,
    confirm: async () => {
      asked++;
      most = Math.max(most, ++open);
      await new Promise((resolve) => setTimeout(resolve, 5));
      open--;
      return asked === 3 ? "allow-session" : "allow";
    },
  });
  // two classes at once: two questions, one after the other
  const [a] = await Promise.all([
    h.call("app_start", { app: "zcl_a" }),
    h.call("app_start", { app: "zcl_b" }),
  ]);
  assert.equal(asked, 2);
  assert.equal(most, 1);
  // two events of one class at once: the first answer covers the second
  const session = snapOf(a).session;
  await Promise.all([
    h.call("app_act", { session, event: "GO" }),
    h.call("app_act", { session, event: "GO" }),
  ]);
  assert.equal(asked, 3);
});

test("confirmActions off: nothing is asked", async () => {
  const sys = buttonSystem();
  const h = harness({ request: sys.request, confirmActions: () => false });
  const snap = snapOf(await h.call("app_start", { app: "zcl_a" }));
  snapOf(await h.call("app_act", { session: snap.session, event: "GO" }));
  assert.equal(h.asked.length, 0);
  assert.equal(sys.sent.length, 2);
});

test("what is refused anyway is not asked about: switched off, a wrong system, an unknown session", async () => {
  const sys = buttonSystem();
  const off = harness({ request: sys.request, enabled: () => false });
  await off.call("app_start", { app: "zcl_a" });
  assert.equal(off.asked.length, 0);
  const h = harness({ request: sys.request });
  await h.call("app_start", { app: "zcl_a", system: "QAS" });
  await h.call("app_start", { app: "../x" }).catch(() => undefined);
  const unknown = await h.call("app_act", { session: "nope", event: "GO" });
  assert.equal(unknown.isError, true);
  assert.match(textOf(unknown), /unknown session 'nope'/);
  assert.equal(h.asked.length, 0);
  assert.equal(sys.sent.length, 0);
});

test("the question's wording: one headline, the action, arguments, row and values underneath", () => {
  const start = { kind: "start" as const, system: "DEV", className: "ZCL_A", values: { NAME: "x" } };
  assert.equal(confirmSummary(start), "start ZCL_A on system 'DEV'");
  assert.equal(
    confirmDetail(start),
    'Starting an app runs its code on the system, as you.\nValues filled in after the start:\n  NAME = "x"'
  );
  const event = {
    kind: "event" as const,
    system: "DEV",
    className: "ZCL_A",
    event: "a3",
    action: { id: "a3", event: "SAVE", label: "Save" },
    args: ["X", 1],
    row: 2,
    values: { "/NAME": "y".repeat(200), "/T_TAB/2/SELKZ": true },
  };
  assert.equal(confirmSummary(event), "fire event SAVE (a3) in ZCL_A on system 'DEV'");
  assert.equal(
    confirmDetail(event),
    [
      "The event runs for real, as you - it may save, post or delete data.",
      "Action: Save",
      'Arguments: ["X",1]',
      "Row: 2",
      "Values sent with it:",
      `  /NAME = "${"y".repeat(119)}...`,
      "  /T_TAB/2/SELKZ = true",
    ].join("\n")
  );
  const many = Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`F${i}`, i]));
  const cut = confirmDetail({ kind: "event", system: "DEV", className: "ZCL_A", event: "GO", values: many });
  assert.match(cut, / {2}F11 = 11\n {2}\.\.\. and 3 more$/);
  assert.doesNotMatch(cut, /F12/);
  assert.match(
    confirmDetail({ kind: "event", system: "DEV", className: "ZCL_A", event: "GO", values: {} }),
    /No values are sent with it\.$/
  );
});

test("app_act { window } is refused before the question, nothing sent - windowed tables are gone", async () => {
  const sys = scriptedSystem("popup-009");
  const h = harness({ request: sys.request });
  const steps = fixture("popup-009").steps;
  const start = snapOf(await h.call("app_start", { app: steps[0].arg }));
  assert.ok(start.tables.every((t) => !("window" in t) && !("total" in t)));
  const act = h.tools.find((t) => t.name === "app_act")!;
  assert.equal(
    (act.inputSchema as { properties: Record<string, unknown> }).properties.window,
    undefined
  );
  const asked = h.asked.length;
  const sent = sys.sent.length;
  const refused = await h.call("app_act", { session: start.session, window: { table: "t1" } });
  assert.equal(refused.isError, true);
  assert.equal(textOf(refused), WINDOW_REFUSAL);
  assert.equal(h.asked.length, asked);
  assert.equal(sys.sent.length, sent);
});

/** A system whose app has a DELETE per table row AND a DELETE button for the
 *  whole table, an amount and an editable quantity per row. */
function orderSystem() {
  const sent: Array<Exchange["request"]> = [];
  const view =
    '<mvc:View xmlns="sap.m" xmlns:mvc="sap.ui.core.mvc"><Page title="Orders">' +
    '<Input id="amount" value="{/AMOUNT}"/>' +
    '<Table items="{/T_TAB}"><columns><Column><Text text="Quantity"/></Column><Column/></columns>' +
    '<items><ColumnListItem><cells><Input value="{QTY}"/>' +
    `<Button text="Delete row" press=".eB(['DELETE'], \${ID})"/></cells></ColumnListItem></items></Table>` +
    `<Button text="Delete everything" press=".eB(['DELETE'])"/></Page></mvc:View>`;
  const request: SystemRequest = async (_url, init) => {
    const value = JSON.parse(init.body ?? "{}").value;
    sent.push(value);
    const start = value.S_FRONT.SEARCH !== undefined;
    return json(200, {
      S_FRONT: {
        ID: `D${sent.length}`,
        APP: "ZCL_ORDERS",
        PROTOCOL: 2,
        ...(start ? { S_ACTION: { T_SYSTEM: [["VIEW_SLOTS", "display", "MAIN", view]] } } : {}),
      },
      ...(start
        ? { MODEL: { AMOUNT: "5", T_TAB: [{ ID: "A", QTY: "1" }, { ID: "B", QTY: "2" }] } }
        : {}),
    });
  };
  return { request, sent };
}

test("the question names the action that will fire, where a row and the screen share the event", async () => {
  const sys = orderSystem();
  const h = harness({ request: sys.request });
  const snap = snapOf(await h.call("app_start", { app: "zcl_orders" }));
  assert.deepEqual(
    snap.actions.map((a) => [a.event, a.label, a.scope]),
    [
      ["DELETE", "Delete row", "row"],
      ["DELETE", "Delete everything", "screen"],
    ]
  );
  // without a row the client fires the SCREEN action - the question said
  // "Delete row", the first of that name
  const after = snapOf(await h.call("app_act", { session: snap.session, event: "DELETE" }));
  assert.equal(h.asked[1].action?.label, "Delete everything");
  assert.equal(sys.sent[1].S_FRONT.T_EVENT_ARG, undefined, "and that one is what went out");
  // with a row it is the row's
  snapOf(await h.call("app_act", { session: after.session, event: "DELETE", row: 1 }));
  assert.equal(h.asked[2].action?.label, "Delete row");
  assert.deepEqual(sys.sent[2].S_FRONT.T_EVENT_ARG, ["B"]);
});

test("the question shows the values that go out: a pending cell with its value, a replaced edit once", async () => {
  const sys = orderSystem();
  const h = harness({ request: sys.request });
  const snap = snapOf(await h.call("app_start", { app: "zcl_orders" }));
  snapOf(
    await h.call("app_act", {
      session: snap.session,
      values: { "/T_TAB/1/QTY": "900", "/AMOUNT": "7" },
    })
  );
  const field = snap.fields.find((f) => f.path === "/AMOUNT")!;
  snapOf(
    await h.call("app_act", {
      session: snap.session,
      values: { [field.id]: "8" },
      event: "DELETE",
    })
  );
  // it said `/T_TAB/1/QTY = "(edited)"`, and the 7 nobody sends beside the 8
  assert.deepEqual(h.asked[1].values, { "/T_TAB/1/QTY": "900", [field.id]: "8" });
});

test("nothing can be slipped into an event while the user is reading its question", async () => {
  const sys = orderSystem();
  let answer: ((a: ConfirmAnswer) => void) | undefined;
  let put: () => void = () => undefined;
  const question = new Promise<void>((resolve) => (put = resolve));
  const asked: ConfirmRequest[] = [];
  const h = harness({
    request: sys.request,
    confirm: async (request) => {
      if (request.kind === "start") {
        return "allow";
      }
      asked.push(request);
      put();
      return new Promise<ConfirmAnswer>((resolve) => (answer = resolve));
    },
  });
  const snap = snapOf(await h.call("app_start", { app: "zcl_orders" }));
  const fired = h.call("app_act", { session: snap.session, event: "DELETE" });
  // one in the same batch, one while the dialog is open
  const batched = await h.call("app_act", { session: snap.session, values: { "/AMOUNT": "99999" } });
  await question;
  const later = await h.call("app_act", { session: snap.session, values: { "/AMOUNT": "99999" } });
  assert.deepEqual(asked[0].values, {}, "the user is shown: no values are sent");
  answer!("allow");
  const after = snapOf(await fired);
  assert.equal(sys.sent[1].MODEL, undefined, "and none was");
  for (const refused of [batched, later]) {
    assert.equal(refused.isError, true);
    assert.match(textOf(refused), /waiting for the user's answer/);
  }
  // once the event is through, the session takes values again
  const filled = snapOf(
    await h.call("app_act", { session: after.session, values: { "/AMOUNT": "6" } })
  );
  assert.deepEqual(filled.pending, ["/AMOUNT"]);
});

test("a declined event gives the session's values free again", async () => {
  const sys = orderSystem();
  const h = harness({ request: sys.request });
  const snap = snapOf(await h.call("app_start", { app: "zcl_orders" }));
  h.answers.push("deny");
  await h.call("app_act", { session: snap.session, event: "DELETE" });
  snapOf(await h.call("app_act", { session: snap.session, values: { "/AMOUNT": "6" } }));
  assert.equal(sys.sent.length, 1);
});

test("a `row` that is no row index is refused before the question, not read as row 0", async () => {
  const sys = orderSystem();
  const h = harness({ request: sys.request });
  const snap = snapOf(await h.call("app_start", { app: "zcl_orders" }));
  for (const row of ["", true, [], "first", -1, 1.5]) {
    await assert.rejects(
      h.call("app_act", { session: snap.session, event: "DELETE", row }),
      /`row` is a row index \(0-based\)/,
      JSON.stringify(row)
    );
  }
  assert.equal(h.asked.length, 1, "only the start was asked about");
  assert.equal(sys.sent.length, 1);
  snapOf(await h.call("app_act", { session: snap.session, event: "DELETE", row: "1" }));
  assert.deepEqual(sys.sent[1].S_FRONT.T_EVENT_ARG, ["B"]);
});

test("an argument the acting tools do not have is refused, not dropped", async () => {
  const sys = orderSystem();
  const h = harness({ request: sys.request });
  const start = await h.call("app_start", { app: "zcl_orders", value: { AMOUNT: "6" } });
  assert.equal(start.isError, true);
  assert.match(textOf(start), /app_start has no argument 'value' - it takes app, values,/);
  assert.equal(sys.sent.length, 0);
  const snap = snapOf(await h.call("app_start", { app: "zcl_orders" }));
  const act = await h.call("app_act", {
    session: snap.session,
    event: "DELETE",
    value: { "/AMOUNT": "6" },
  });
  assert.equal(act.isError, true);
  assert.match(textOf(act), /app_act has no argument 'value' - it takes session, values,/);
  assert.equal(h.asked.length, 1);
  assert.equal(sys.sent.length, 1);
});

test("the acting tools tell the agent that the user is asked, and what a refusal means", () => {
  const h = harness();
  for (const name of ["app_start", "app_act"]) {
    const description = h.tools.find((t) => t.name === name)!.description;
    assert.match(description, /The user is asked to confirm it first/, name);
    assert.match(description, /abap2ui5\.agent\.confirmActions/, name);
  }
});

// ------------------------------------------------------ the protocol ----

test("a recorded session replays through the proxy, with the system's location in the start", async () => {
  const sys = scriptedSystem("popup-009");
  const h = harness({ request: sys.request });
  const steps = fixture("popup-009").steps;
  let snap = snapOf(await h.call("app_start", { app: steps[0].arg }));
  for (const step of steps.slice(1)) {
    snap = snapOf(await h.call("app_act", { session: snap.session, ...(step.arg as object) }));
  }
  assert.equal(sys.sent.length, sys.exchanges.length, "every recorded request was sent");
  for (const s of sys.sent) {
    assert.equal(s.url, ENDPOINT_VIA_PROXY, "the endpoint, through the proxy, no class");
    assert.equal(s.method, "POST");
    assert.equal(s.headers["content-type"], "application/json");
    assert.equal(s.headers["sap-contextid-accept"], "header");
    assert.equal(s.headers.authorization, undefined, "the proxy injects credentials, not this");
  }
  const start = sys.sent[0].body!.value.S_FRONT;
  assert.equal(start.ORIGIN, "https://dev.example:44300");
  assert.ok(
    sys.sent.every((s) => !JSON.stringify(s.body).includes("SECRETTOKEN")),
    "the proxy token never reaches the backend"
  );
  assert.equal(snap.snapshotVersion, 1);
  assert.equal(h.calls.connect, 0, "the proxy already forwarded to DEV - no connect");
  // app_describe answers from memory
  const described = snapOf(await h.call("app_describe", { session: snap.session }));
  assert.equal(described.session, snap.session);
  assert.equal(sys.sent.length, sys.exchanges.length, "describe sends nothing");
});

test("refusals are the client's, and nothing is sent", async () => {
  const sys = scriptedSystem("popup-009");
  const h = harness({ request: sys.request });
  const start = snapOf(await h.call("app_start", { app: "z2ui5_cl_smp_app_009" }));
  const r = await h.call("app_act", { session: start.session, event: "NOPE" });
  assert.equal(r.isError, true);
  assert.match(textOf(r), /no action 'NOPE' on this screen - allowed events: /);
  const unknown = await h.call("app_describe", { session: "nope" });
  assert.equal(unknown.isError, true);
  assert.match(textOf(unknown), /unknown session 'nope' - start one with app_start/);
  const unknownAct = await h.call("app_act", { session: "nope", event: "X" });
  assert.match(textOf(unknownAct), /unknown session 'nope'/);
  assert.equal(sys.sent.length, 1, "only the start went out");
});

test("a fresh server with no session at all still answers in the client's words", async () => {
  const h = harness();
  const r = await h.call("app_describe", { session: "ABC" });
  assert.equal(r.isError, true);
  assert.match(textOf(r), /unknown session 'ABC' - start one with app_start/);
  assert.equal(h.calls.connect, 0);
});

test("argument checks are mcp-server's: class name, max_rows", async () => {
  const h = harness();
  const answer = (await handleMcpMessage(
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "app_start", arguments: { app: "../src/x" } } },
    h.tools as McpTool[],
    { name: "t", version: "0" }
  )) as { result: McpToolResult };
  assert.equal(answer.result.isError, true);
  assert.match(textOf(answer.result), /invalid class name '\.\.\/src\/x'/);
  assert.equal(classNameOf("Z2UI5_CL_SMP_APP_009"), "z2ui5_cl_smp_app_009");
  assert.equal(classNameOf("/ABC/CL_APP"), "/abc/cl_app", "a namespaced class - only a real system has one");
  assert.throws(() => classNameOf("cl_app"), /customer namespace/);
  assert.throws(() => classNameOf(`z${"x".repeat(30)}`), /<= 30 chars/);
  assert.equal(boundedInt(undefined, { name: "max_rows", dflt: 20, min: 0, max: 200 }), 20);
  assert.equal(boundedInt("500", { name: "max_rows", dflt: 20, min: 0, max: 200 }), 200);
  assert.throws(
    () => boundedInt("lots", { name: "max_rows", dflt: 20, min: 0, max: 200 }),
    /max_rows must be a number, not 'lots' — leaving it out means 20/
  );
  assert.equal(h.calls.connect, 0, "refused before any system contact");
});

test("a system that cannot be reached is said in the extension's words", async () => {
  const h = harness({
    // as node's http raises it: the code says the connection was never made
    request: async () => {
      throw Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:50123"), {
        code: "ECONNREFUSED",
      });
    },
  });
  const r = await h.call("app_start", { app: "zcl_app" });
  assert.equal(r.isError, true);
  assert.match(
    textOf(r),
    /the backend did not answer \(connect ECONNREFUSED 127\.0\.0\.1:50123\) - is the system reachable\? "abap2UI5: Check System Connection" says/
  );
  assert.doesNotMatch(textOf(r), /backend \{ action/);
  assert.equal(SYSTEM_HINT, 'is the system reachable? "abap2UI5: Check System Connection" says');
});

test("an event whose answer was lost is not asked about again until app_describe resyncs the session", async () => {
  const sys = buttonSystem();
  let drop = false;
  const h = harness({
    request: async (url, init) => {
      if (drop) {
        drop = false;
        // the connection was made and lost: the event may have run
        throw Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
      }
      return sys.request(url, init);
    },
  });
  const start = snapOf(await h.call("app_start", { app: "zcl_a" }));
  drop = true;
  const lost = await h.call("app_act", { session: start.session, event: "GO" });
  assert.equal(lost.isError, true);
  assert.match(textOf(lost), /the backend did not answer \(socket hang up\) after the request had been sent/);
  assert.match(textOf(lost), new RegExp(`session '${start.session}' is out of sync: event GO may have run`));
  assert.equal(h.asked.length, 2, "the start and the lost event");
  // the next event is refused before the question - and nothing is sent
  const again = await h.call("app_act", { session: start.session, event: "GO" });
  assert.equal(again.isError, true);
  assert.match(textOf(again), /^nothing was sent - session '.*' is out of sync: event GO may have run/);
  assert.match(textOf(again), /app_describe \{ session: /);
  assert.equal(h.asked.length, 2, "not asked about a step that would not be sent");
  assert.equal(sys.sent.length, 1, "only the start reached the system");
  // values alone are no event: still taken
  snapOf(await h.call("app_act", { session: start.session }));
  // app_describe resyncs: the event is asked about and sent again
  snapOf(await h.call("app_describe", { session: start.session }));
  const fired = snapOf(await h.call("app_act", { session: start.session, event: "GO" }));
  assert.equal(h.asked.length, 3);
  assert.deepEqual(sys.sent.map((x) => x.event), [undefined, "GO"]);
  assert.equal(fired.session, "D2");
});

test("app_describe ends the out-of-sync note even when it fails - the client cleared its own flag when it was called", async () => {
  const sys = buttonSystem();
  let drop = false;
  let broken = false;
  const h = harness({
    request: async (url, init) => {
      if (drop) {
        drop = false;
        throw Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
      }
      return sys.request(url, init);
    },
    // the screen cannot be described: describe( ) fails after the client
    // has already cleared its out-of-sync flag
    metadata: () => {
      if (broken) {
        throw new Error("the control snapshot could not be read");
      }
      return null;
    },
  });
  const start = snapOf(await h.call("app_start", { app: "zcl_a" }));
  drop = true;
  const lost = await h.call("app_act", { session: start.session, event: "GO" });
  assert.match(textOf(lost), /is out of sync: event GO may have run/);
  broken = true;
  await assert.rejects(h.call("app_describe", { session: start.session }), /the control snapshot could not be read/);
  broken = false;
  // the client sends the event again - so it is asked about, not refused
  const fired = snapOf(await h.call("app_act", { session: start.session, event: "GO" }));
  assert.equal(h.asked.length, 3, "the start, the lost event and this one");
  assert.deepEqual(sys.sent.map((x) => x.event), [undefined, "GO"]);
  assert.equal(fired.session, "D2");
});

test("a backend error is the refusal, with the backend's text verbatim", async () => {
  const h = harness({
    request: async () => json(500, "Class ZCL_APP does not implement z2ui5_if_app\nurl /sap/bc/z2ui5?app_start=<b>x</b>"),
  });
  const r = await h.call("app_start", { app: "zcl_app" });
  assert.equal(r.isError, true);
  assert.match(
    textOf(r),
    /the backend refused the roundtrip - HTTP 500: Class ZCL_APP does not implement z2ui5_if_app\nurl \/sap\/bc\/z2ui5\?app_start=<b>x<\/b>/,
    "a tag in the text/plain body is text (protocol spec/errors.md)"
  );
});

// ----------------------------------------------------- the system ----

test("`system` must name the active system - the tools never switch", async () => {
  const h = harness();
  const unknown = await h.call("app_start", { app: "zcl_app", system: "PRD" });
  assert.equal(unknown.isError, true);
  assert.match(textOf(unknown), /no configured system 'PRD' - configured: 'DEV', 'QAS'/);
  const other = await h.call("app_list", { system: "QAS" });
  assert.equal(other.isError, true);
  assert.match(textOf(other), /system 'QAS' is not the active system \('DEV'\) - the app tools act on the active system only/);
  assert.equal(h.calls.connect, 0, "refused before any prompt");
});

test("a production system refuses app_start - no prompt, no question, nothing sent", async () => {
  let requested = 0;
  const h = harness({
    request: async () => {
      requested++;
      throw new Error("no request expected");
    },
  });
  h.setActive({ ...system("DEV"), role: "production" });
  // also when the proxy is down: the connect flow (and its credential
  // prompt) must not even start
  for (const up of [true, false]) {
    h.setProxy(up);
    const r = await h.call("app_start", { app: "zcl_app" });
    assert.equal(r.isError, true);
    assert.match(
      textOf(r),
      /system 'DEV' is marked as production \("role": "production" in its abap2ui5\.systems profile\) - app_start is refused/
    );
    assert.match(textOf(r), /nothing was sent/);
  }
  assert.equal(h.calls.connect, 0, "refused before the connect flow");
  assert.equal(h.asked.length, 0, "refused before the confirmation");
  assert.equal(requested, 0, "the system was not contacted");
  // the role is the tools' only reason: back on a development profile it starts
  const sys = scriptedSystem("table-011");
  const dev = harness({ request: sys.request });
  dev.setActive({ ...system("DEV"), role: "development" });
  snapOf(await dev.call("app_start", { app: "z2ui5_cl_smp_app_011" }));
});

test("a system that turns out to be production after the connect flow is refused too", async () => {
  // nothing active until the user picks a system in the connect flow
  const picked = { ...system("DEV"), role: "production" };
  let active: typeof picked | undefined;
  const h = harness({
    activeSystem: () => active,
    connect: async () => {
      active = picked;
      return { sapClient: "100" };
    },
  });
  const r = await h.call("app_start", { app: "zcl_app" });
  assert.equal(r.isError, true);
  assert.match(textOf(r), /marked as production/);
  assert.equal(h.asked.length, 0);
});

test("app_act is refused once the session's system is production - with or without an event", async () => {
  const sys = scriptedSystem("table-011");
  const h = harness({ request: sys.request });
  const start = snapOf(await h.call("app_start", { app: "z2ui5_cl_smp_app_011" }));
  const asked = h.asked.length;
  // the profile gains the role while the session runs
  h.setActive({ ...system("DEV"), role: "production" });
  h.setProxy(false);
  for (const args of [
    { session: start.session, event: "BUTTON_EDIT" },
    { session: start.session, values: {} },
    { session: "unknown-session", event: "X" },
  ]) {
    const r = await h.call("app_act", args);
    assert.equal(r.isError, true);
    assert.match(textOf(r), /system 'DEV' is marked as production .* app_act is refused/);
  }
  assert.equal(sys.sent.length, 1, "only the start went out");
  assert.equal(h.asked.length, asked, "no question for a refused step");
  assert.equal(h.calls.connect, 0, "no connect flow either");
  // reading stays possible: the list is a name search, describe is memory
  h.setProxy(true);
  assert.ok(!(await h.call("app_list", {})).isError);
  assert.equal(snapOf(await h.call("app_describe", { session: start.session })).session, start.session);
});

test("the acting tools say in their description that production refuses them", () => {
  const { tools } = harness();
  for (const name of ["app_start", "app_act"]) {
    assert.match(tools.find((t) => t.name === name)!.description, /"role": "production"/, name);
  }
});

test("the user backing out of the picker is an error result, not a hang", async () => {
  const h = harness({ connect: async () => undefined });
  h.setProxy(false);
  const r = await h.call("app_list", {});
  assert.equal(r.isError, true);
  assert.match(textOf(r), /cancelled the system\/credential picker/);
});

test("a session started on DEV is refused once the active system is another", async () => {
  const sys = scriptedSystem("table-011");
  const h = harness({ request: sys.request });
  const start = snapOf(await h.call("app_start", { app: "z2ui5_cl_smp_app_011" }));
  h.setActive(system("QAS", "https://qas.example/sap/bc/z2ui5?app_start={class}"));
  const r = await h.call("app_act", { session: start.session, event: "BUTTON_EDIT" });
  assert.equal(r.isError, true);
  assert.match(textOf(r), new RegExp(`session '${start.session}' runs on system 'DEV', but the active system is 'QAS'`));
  assert.equal(sys.sent.length, 1, "nothing sent to QAS - or to DEV");
  // describing is memory only, and stays possible
  assert.equal(snapOf(await h.call("app_describe", { session: start.session })).session, start.session);
  // back on DEV the session continues
  h.setActive(system("DEV"));
  snapOf(await h.call("app_act", { session: start.session, event: "BUTTON_EDIT" }));
  assert.equal(sys.sent.length, 2);
});

test("an act connects first only when the proxy does not forward to the session's system", async () => {
  const sys = scriptedSystem("table-011");
  const h = harness({ request: sys.request });
  const start = snapOf(await h.call("app_start", { app: "z2ui5_cl_smp_app_011" }));
  h.setProxy(false);
  snapOf(await h.call("app_act", { session: start.session, event: "BUTTON_EDIT" }));
  assert.equal(h.calls.connect, 1);
});

test("app_list: the ADT name search, in app_list's shape", async () => {
  const h = harness();
  const r = await h.call("app_list", { filter: "z2ui5_cl_smp" });
  const list = JSON.parse(textOf(r));
  assert.equal(list.system, "DEV");
  assert.equal(list.count, 2);
  assert.deepEqual(list.apps[0], {
    app: "Z2UI5_CL_SMP_APP_009",
    source: "system",
    description: "Value help",
    package: "Z2UI5_SMP",
  });
  assert.deepEqual(list.apps[1], { app: "ZCL_OTHER", source: "system" });
  assert.match(list.hint, /app_start \{ app \}/);
  await h.call("app_list", {});
  assert.deepEqual(h.calls.search, ["z2ui5_cl_smp", "Z"], "no filter searches the customer namespace");
});

// --------------------------------------------------- the endpoint ----

test("agentEndpoint: the launch URL minus the class parameter and the hash", () => {
  assert.deepEqual(
    agentEndpoint("https://h:44300/sap/bc/z2ui5?app_start=Z2UI5_AGENT_PROBE&sap-client=100&sap-language=EN#/x"),
    { endpoint: "https://h:44300/sap/bc/z2ui5?sap-client=100&sap-language=EN" }
  );
  assert.deepEqual(agentEndpoint("https://h/sap/bc/z2ui5?app_start=zcl_x", "ZCL_X"), {
    endpoint: "https://h/sap/bc/z2ui5",
  });
  const inPath = agentEndpoint("https://h/sap/bc/Z2UI5_AGENT_PROBE/index.html");
  assert.ok("problem" in inPath);
  assert.match(inPath.problem, /puts \{class\} into the path/);
  assert.ok("problem" in agentEndpoint("not a url"));
});

test("a launch URL with the class in its path is refused by the start's location, before anything is sent", async () => {
  const h = harness();
  h.setActive(system("DEV", "https://dev.example:44300/sap/bc/{class}/index.html?sap-client=100"));
  const r = await h.call("app_start", { app: "zcl_app" });
  assert.equal(r.isError, true);
  assert.match(textOf(r), /^the launch URL template puts \{class\} into the path/);
});

// --------------------------------------------------- the transport ----

const START_BODY = JSON.stringify({
  value: { S_FRONT: { ORIGIN: "https://dev.example", PATHNAME: "/sap/bc/z2ui5", SEARCH: "?app_start=zcl_app" } },
});
const EVENT_BODY = (id: string) =>
  JSON.stringify({ value: { S_FRONT: { ID: id, EVENT: "SAVE" } } });
/** One roundtrip as the vendored client hands it to its `transport`. */
const ROUNDTRIP = (body: string, draftId: string | null = null) => ({
  body,
  headers: { "content-type": "application/json", "sap-contextid-accept": "header" },
  signal: AbortSignal.timeout(10_000),
  draftId,
});

test("transport: one request per call, sent as the client built it, with the system's cookies", async () => {
  const sent: Array<Sent & { rawBody?: string }> = [];
  const answers: SystemResponse[] = [
    json(403, "CSRF token validation failed", {
      "x-csrf-token": "Required",
      "set-cookie": ["SAP_SESSIONID_DEV_100=s1; path=/", "__abap2ui5_proxy_50123=tok; Path=/"],
    }),
    json(200, "", { "x-csrf-token": "TOKEN123", "set-cookie": ["sap-XSRF_DEV=abc; path=/; HttpOnly"] }),
    json(200, { S_FRONT: { ID: "D1" } }, { "sap-contextid": "CTX-A", "set-cookie": "sap-XSRF_DEV=; Max-Age=0" }),
  ];
  const transport = createSystemTransport({
    endpoint: () => "https://dev.example:44300/sap/bc/z2ui5?sap-client=100",
    proxyBase: () => PROXY,
    request: async (url, init) => {
      sent.push({ url, method: init.method, headers: init.headers, rawBody: init.body });
      return answers.shift()!;
    },
  });
  // a refusal comes back as it is - the handshake is the client's
  const refused = await transport(ROUNDTRIP(START_BODY));
  assert.equal(refused.status, 403);
  assert.equal(refused.headers?.["x-csrf-token"], "Required");
  assert.equal(sent.length, 1, "no token fetch, no re-send of its own");
  assert.equal(sent[0].method, "POST");
  assert.equal(sent[0].rawBody, START_BODY);
  // the client's HEAD goes out as a HEAD, without a body, with the cookies
  const head = await transport({ method: "HEAD", headers: { "x-csrf-token": "Fetch" }, signal: AbortSignal.timeout(10_000), draftId: null });
  assert.equal(head.headers?.["x-csrf-token"], "TOKEN123", "the answer's headers reach the client");
  assert.equal(sent[1].method, "HEAD");
  assert.equal(sent[1].rawBody, undefined);
  assert.deepEqual(sent[1].headers, { "x-csrf-token": "Fetch", cookie: "SAP_SESSIONID_DEV_100=s1" }, "the proxy's own cookie is not kept");
  // the client's token and session id are carried as given
  const ok = await transport({
    ...ROUNDTRIP(EVENT_BODY("D0"), "D0"),
    headers: { ...ROUNDTRIP("").headers, "x-csrf-token": "TOKEN123", "sap-contextid": "CTX-0" },
  });
  assert.equal(ok.headers?.["sap-contextid"], "CTX-A");
  assert.deepEqual(sent[2].headers, {
    "content-type": "application/json",
    "sap-contextid-accept": "header",
    "x-csrf-token": "TOKEN123",
    "sap-contextid": "CTX-0",
    cookie: "SAP_SESSIONID_DEV_100=s1; sap-XSRF_DEV=abc",
  });
  // an expired cookie is dropped
  answers.push(json(200, { S_FRONT: { ID: "D2" } }));
  await transport(ROUNDTRIP(EVENT_BODY("D1"), "D1"));
  assert.equal(sent[3].headers.cookie, "SAP_SESSIONID_DEV_100=s1");
});

test("the client's handshakes through the transport: one token fetch, one re-send, the session id per session", async () => {
  const sent: Sent[] = [];
  let token = "";
  let posts = 0;
  const h = harness({
    request: async (url, init) => {
      const body = init.body ? JSON.parse(init.body) : undefined;
      sent.push({ url, method: init.method, headers: init.headers, body });
      if (init.method === "HEAD") {
        token = "TOKEN123";
        return json(200, "", { "x-csrf-token": token, "set-cookie": ["sap-XSRF_DEV=abc; path=/"] });
      }
      if (init.headers["x-csrf-token"] !== token || !token) {
        return json(403, "CSRF token validation failed", { "x-csrf-token": "Required", "set-cookie": ["SAP_SESSIONID_DEV_100=s1; path=/"] });
      }
      posts++;
      const view = '<mvc:View xmlns="sap.m" xmlns:mvc="sap.ui.core.mvc"><Page title="T"><Button text="Go" press=".eB([\'GO\'])"/></Page></mvc:View>';
      const start = !body.value.S_FRONT.ID;
      return json(
        200,
        start
          ? { S_FRONT: { ID: `D${posts}`, APP: "ZCL_APP", PROTOCOL: 2, S_ACTION: { T_SYSTEM: [["VIEW_SLOTS", "display", "MAIN", view]] } } }
          : { S_FRONT: { ID: `D${posts}`, APP: "ZCL_APP", PROTOCOL: 2 } },
        start && posts === 1 ? { "sap-contextid": "CTX-A" } : {}
      );
    },
  });
  let snap = snapOf(await h.call("app_start", { app: "zcl_app" }));
  assert.deepEqual(sent.map((s) => s.method), ["POST", "HEAD", "POST"], "one token fetch, one re-send - not two of each");
  assert.deepEqual(sent[2].body, sent[0].body, "the same body once more");
  assert.equal(sent[2].headers["x-csrf-token"], "TOKEN123");
  assert.equal(sent[2].headers.cookie, "SAP_SESSIONID_DEV_100=s1; sap-XSRF_DEV=abc", "the token's session cookie goes with it");
  snap = snapOf(await h.call("app_act", { session: snap.session, event: "GO" }));
  await h.call("app_act", { session: snap.session, event: "GO" });
  assert.equal(sent.length, 5, "no more fetches while the token is accepted");
  assert.deepEqual(sent.slice(3).map((s) => [s.headers["x-csrf-token"], s.headers["sap-contextid"]]), [
    ["TOKEN123", "CTX-A"],
    ["TOKEN123", "CTX-A"],
  ], "the token with every POST, the session id kept through an answer without it");
  // another session of the same system starts without the first one's id
  await h.call("app_start", { app: "zcl_app" });
  assert.equal(sent[5].headers["sap-contextid"], undefined);
  assert.equal(sent[5].headers["x-csrf-token"], "TOKEN123", "the token is the system's, not the session's");
});

test("location: the start names the system's endpoint and the class, never the proxy", () => {
  assert.deepEqual(
    systemLocation("https://dev.example:44300/sap/bc/z2ui5?sap-client=100&sap-language=DE", "zcl_app"),
    {
      origin: "https://dev.example:44300",
      pathname: "/sap/bc/z2ui5",
      search: "?sap-client=100&sap-language=DE&app_start=zcl_app",
    }
  );
  assert.deepEqual(systemLocation("https://dev.example/sap/bc/z2ui5", "/abc/cl_app"), {
    origin: "https://dev.example",
    pathname: "/sap/bc/z2ui5",
    search: "?app_start=%2Fabc%2Fcl_app",
  });
});

test("transport: the body goes out as the client built it; no proxy, no request", async () => {
  let body = "";
  const transport = createSystemTransport({
    endpoint: () => "https://dev.example:44300/sap/bc/z2ui5?sap-client=100",
    proxyBase: () => PROXY,
    request: async (_url, init) => {
      body = init.body ?? "";
      return json(200, { S_FRONT: { ID: "D1" } });
    },
  });
  await transport(ROUNDTRIP(START_BODY));
  assert.equal(body, START_BODY);
  const offline = createSystemTransport({
    endpoint: () => "https://dev.example/sap/bc/z2ui5",
    proxyBase: () => undefined,
    request: async () => {
      throw new Error("must not be called");
    },
  });
  await assert.rejects(offline(ROUNDTRIP(START_BODY)), /auth proxy is not connected to dev\.example/);
});

// ------------------------------------------- end to end, real proxy ----

test("end to end: the real auth proxy and node http carry a recorded session to the system, with the client's handshakes", async () => {
  const http = require("http") as typeof import("http");
  const { SapProxy } = require("../proxy") as typeof import("../proxy");
  const exchanges = fixture("form-381")
    .steps.filter((s) => s.exchange)
    .map((s) => s.exchange as Exchange);
  const seen: Array<{ url: string; auth?: string; origin?: string; body: { value: Exchange["request"] } }> = [];
  const handshake: Array<{ method: string; csrf?: string; context?: string }> = [];
  // a token layer in front of the system, and a stateful app: the first
  // POST is refused for want of a token, the first answer hands out a session id
  const backend = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const csrf = req.headers["x-csrf-token"] as string | undefined;
      handshake.push({ method: String(req.method), csrf, context: req.headers["sap-contextid"] as string | undefined });
      if (req.method === "HEAD") {
        res.writeHead(200, { "x-csrf-token": csrf === "Fetch" ? "T1" : "" });
        res.end();
        return;
      }
      if (csrf !== "T1") {
        res.writeHead(403, { "content-type": "text/plain", "x-csrf-token": "Required" });
        res.end("CSRF token validation failed");
        return;
      }
      seen.push({
        url: String(req.url),
        auth: req.headers.authorization,
        origin: req.headers.origin,
        body: JSON.parse(body),
      });
      const next = exchanges[seen.length - 1];
      res.writeHead(200, {
        "content-type": "application/json",
        ...(seen.length === 1 ? { "sap-contextid": "SID:ANON:e2e" } : {}),
      });
      res.end(JSON.stringify(next.response));
    });
  });
  await new Promise<void>((resolve) => backend.listen(0, "127.0.0.1", resolve));
  const port = (backend.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${port}`;
  const proxy = new SapProxy();
  try {
    await proxy.start(origin, "agent-user", "s3cret");
    const tools = createAgentAppTools({
      enabled: () => true,
      confirmActions: () => false,
      confirm: async () => "deny",
      activeSystem: () => ({
        name: "LOCAL",
        launchUrlFor: (cls) => `${origin}/sap/bc/z2ui5?app_start=${cls}&sap-client=001`,
      }),
      systemNames: () => ["LOCAL"],
      connect: async () => ({ sapClient: "001" }),
      proxyBase: (o) => (proxy.isRunning && proxy.systemOrigin === o ? proxy.origin : undefined),
      searchClasses: async () => [],
      log: () => undefined,
    });
    const call = (name: string, args: Record<string, unknown>) =>
      tools.find((t) => t.name === name)!.handler(args);
    const steps = fixture("form-381").steps;
    let snap = snapOf(await call("app_start", { app: steps[0].arg }));
    for (const step of steps.slice(1)) {
      snap = snapOf(await call("app_act", { session: snap.session, ...(step.arg as object) }));
    }
    assert.equal(seen.length, exchanges.length);
    assert.deepEqual(
      handshake.map((x) => [x.method, x.csrf ?? null, x.context ?? null]),
      [
        ["POST", null, null],
        ["HEAD", "Fetch", null],
        ["POST", "T1", null],
        ...exchanges.slice(1).map(() => ["POST", "T1", "SID:ANON:e2e"]),
      ],
      "through the proxy: one token fetch and re-send, then the token and the session id with every POST"
    );
    for (const [i, s] of seen.entries()) {
      assert.equal(s.url, "/sap/bc/z2ui5?sap-client=001", "the endpoint, the proxy prefix gone");
      assert.equal(
        s.auth,
        `Basic ${Buffer.from("agent-user:s3cret").toString("base64")}`,
        "the proxy injected the credentials"
      );
      assert.equal(s.origin, undefined, "no Origin - the backend's CSRF gate lets it pass");
      const want = structuredClone(exchanges[i].request);
      if (want.S_FRONT.ORIGIN !== undefined) {
        Object.assign(want.S_FRONT, {
          ORIGIN: origin,
          PATHNAME: "/sap/bc/z2ui5",
          SEARCH: `?sap-client=001&app_start=${steps[0].arg}`,
        });
      }
      assert.deepEqual(s.body.value, want, `request ${i + 1}`);
    }
  } finally {
    await proxy.stop();
    backend.close();
  }
});

// ---------------------------------------------------------------------------
// run_app_on_system - the decision before anything is loaded
// ---------------------------------------------------------------------------

const runAppSystem = (role?: string) => ({
  name: role === "production" ? "PRD" : "DEV",
  launchUrlFor: (cls: string) => `https://host:44300/sap/bc/z2ui5?app_start=${cls}`,
  role,
});

test("run_app_on_system: a development system connects and gets the upper-cased class", async () => {
  let connects = 0;
  const target = await runAppTarget(" zcl_my_app ", {
    activeSystem: () => runAppSystem(),
    connect: async () => (connects++, {}),
    log: () => undefined,
  });
  assert.deepEqual(target, { className: "ZCL_MY_APP" });
  assert.equal(connects, 1);
});

test("run_app_on_system: refused on a production system, before the connect flow", async () => {
  let connects = 0;
  const logged: string[] = [];
  const target = await runAppTarget("zcl_my_app", {
    activeSystem: () => runAppSystem("production"),
    connect: async () => (connects++, {}),
    log: (m) => logged.push(m),
  });
  assert.ok("refusal" in target);
  assert.match(target.refusal, /'PRD' is marked as production/);
  assert.match(target.refusal, /run_app_on_system is refused/);
  assert.equal(connects, 0, "nothing may reach a production system - not even the logon");
  assert.equal(logged.length, 1);
});

test("run_app_on_system: the connect flow's picker can land on production - asked again after it", async () => {
  let active = runAppSystem();
  const target = await runAppTarget("zcl_my_app", {
    activeSystem: () => active,
    connect: async () => {
      active = runAppSystem("production");
      return {};
    },
    log: () => undefined,
  });
  assert.ok("refusal" in target);
  assert.match(target.refusal, /'PRD' is marked as production/);
});

test("run_app_on_system: a cancelled picker and a name outside the customer namespace are refusals", async () => {
  const cancelled = await runAppTarget("zcl_my_app", {
    activeSystem: () => runAppSystem(),
    connect: async () => undefined,
    log: () => undefined,
  });
  assert.deepEqual(cancelled, { refusal: "the user cancelled the system/credential picker" });
  for (const name of ["", "cl_gui_frontend_services", "zcl_app&sap-client=000", "zcl_app/../x"]) {
    let connects = 0;
    const target = await runAppTarget(name, {
      activeSystem: () => runAppSystem(),
      connect: async () => (connects++, {}),
      log: () => undefined,
    });
    assert.ok("refusal" in target, name);
    assert.match(target.refusal, /invalid class name/);
    assert.equal(connects, 0);
  }
  // a host without profiles (no activeSystem) still runs
  const plain = await runAppTarget("/ns/cl_app", { connect: async () => ({}), log: () => undefined });
  assert.deepEqual(plain, { className: "/NS/CL_APP" });
});
