import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as http from "http";
import * as path from "path";
import { AddressInfo } from "net";
import {
  interfaceSourcePath,
  parseFrameworkRelease,
  readFrameworkRelease,
  readReleaseCache,
  releaseTooltip,
  withAnswer,
} from "../frameworkrelease";
import { SapProxy } from "../proxy";
import { optionsFromConfig, optionsFromSettings, settingsForSystem } from "../configcore";
import { describeOptions } from "../lintconfig";
import type { SettingsOptions } from "../lintconfig";
import { runGate } from "../gate";

/*
 * The abap2UI5 release a system runs: the `version` constant of
 * `z2ui5_if_app`, read over ADT. Nothing here talks to a real SAP system -
 * the parser runs over the framework's own interface source (a copy of
 * src/02/z2ui5_if_app.intf.abap in the fixtures), the read over a fake
 * fetch and, end to end, through `SapProxy` against a fake ADT server.
 */

const ROOT = path.join(__dirname, "..");
const INTERFACE = fs.readFileSync(
  path.join(ROOT, "src/test/fixtures/adt/z2ui5_if_app.intf.abap"),
  "utf8"
);

test("the framework's own interface source: its version constant", () => {
  assert.match(parseFrameworkRelease(INTERFACE) ?? "", /^\d+\.\d+\.\d+$/);
  assert.equal(
    parseFrameworkRelease("INTERFACE z2ui5_if_app PUBLIC.\n  CONSTANTS version TYPE string VALUE `1.152.0`.\nENDINTERFACE."),
    "1.152.0"
  );
});

test("upper case, a quoted literal, a chained CONSTANTS", () => {
  assert.equal(
    parseFrameworkRelease("INTERFACE Z2UI5_IF_APP PUBLIC.\n  CONSTANTS VERSION TYPE STRING VALUE `1.140.2`.\nENDINTERFACE."),
    "1.140.2"
  );
  assert.equal(parseFrameworkRelease("  CONSTANTS version TYPE string VALUE '1.135.0'."), "1.135.0");
  assert.equal(
    parseFrameworkRelease(
      "  CONSTANTS: origin TYPE string VALUE `https://x`,\n             version TYPE string VALUE `1.150.1`."
    ),
    "1.150.1"
  );
});

test("missing, commented out, not a release: undefined", () => {
  assert.equal(parseFrameworkRelease("INTERFACE z2ui5_if_app PUBLIC.\nENDINTERFACE."), undefined);
  assert.equal(parseFrameworkRelease("* CONSTANTS version TYPE string VALUE `1.1.1`."), undefined);
  assert.equal(parseFrameworkRelease(`  " CONSTANTS version TYPE string VALUE \`1.1.1\`.`), undefined);
  assert.equal(parseFrameworkRelease("  CONSTANTS version TYPE string VALUE `main`."), undefined);
  assert.equal(parseFrameworkRelease("  DATA version TYPE string VALUE `1.2.3`."), undefined);
  assert.equal(parseFrameworkRelease(""), undefined);
});

test("a namespaced interface: the same constant, the name encoded the ADT way", () => {
  // abap2UI5 ships no `/z2ui5/` variant (a rename uses a prefix), but a
  // namespaced copy carries the constant the same way
  assert.equal(
    parseFrameworkRelease("INTERFACE /z2ui5/if_app PUBLIC.\n  CONSTANTS version TYPE string VALUE `1.151.0`.\nENDINTERFACE."),
    "1.151.0"
  );
  assert.equal(
    interfaceSourcePath("/Z2UI5/IF_APP"),
    "/sap/bc/adt/oo/interfaces/%2Fz2ui5%2Fif_app/source/main"
  );
  assert.equal(
    interfaceSourcePath("z2ui5_if_app", "100"),
    "/sap/bc/adt/oo/interfaces/z2ui5_if_app/source/main?sap-client=100"
  );
});

test("readFrameworkRelease: a background GET of the interface source, each answer classified", async () => {
  const asked: Array<{ path: string; accept: string; background: boolean }> = [];
  const fetchWith =
    (status: number, body: string) =>
    async (p: string, accept: string, o: { background: boolean }) => {
      asked.push({ path: p, accept, background: o.background });
      return { status, body };
    };
  assert.deepEqual(await readFrameworkRelease(fetchWith(200, INTERFACE), "100"), {
    kind: "release",
    release: parseFrameworkRelease(INTERFACE),
  });
  assert.deepEqual(asked[0], {
    path: "/sap/bc/adt/oo/interfaces/z2ui5_if_app/source/main?sap-client=100",
    accept: "text/plain, */*",
    background: true,
  });
  assert.deepEqual(await readFrameworkRelease(fetchWith(404, "")), { kind: "missing", status: 404 });
  assert.deepEqual(await readFrameworkRelease(fetchWith(200, "INTERFACE x.\nENDINTERFACE.")), {
    kind: "missing",
    status: 200,
  });
  assert.deepEqual(await readFrameworkRelease(fetchWith(403, "no")), {
    kind: "unknown",
    reason: "HTTP 403",
  });
  assert.deepEqual(
    await readFrameworkRelease(async () => {
      throw new Error("proxy not started");
    }),
    { kind: "unknown", reason: "proxy not started" }
  );
});

test("end to end through SapProxy against a fake ADT server", async () => {
  const seen: Array<{ url: string; authorization?: string; accept?: string }> = [];
  const server = http.createServer((req, res) => {
    seen.push({ url: req.url ?? "", authorization: req.headers.authorization, accept: req.headers.accept });
    if ((req.url ?? "").startsWith("/sap/bc/adt/oo/interfaces/z2ui5_if_app/source/main")) {
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end(INTERFACE);
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const proxy = new SapProxy();
  try {
    await proxy.start(origin, "dev", "secret");
    const answer = await readFrameworkRelease(
      (p, accept, o) => proxy.fetchFromSystem(p, accept, o),
      "001"
    );
    assert.deepEqual(answer, { kind: "release", release: parseFrameworkRelease(INTERFACE) });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, "/sap/bc/adt/oo/interfaces/z2ui5_if_app/source/main?sap-client=001");
    assert.equal(seen[0].authorization, `Basic ${Buffer.from("dev:secret").toString("base64")}`);
  } finally {
    await proxy.stop();
    server.closeAllConnections();
    server.close();
  }
});

test("the cache per origin: a release replaces, missing removes, unknown keeps", () => {
  const empty = readReleaseCache(undefined);
  const one = withAnswer(empty, "https://a", { kind: "release", release: "1.150.0" }, 5);
  assert.deepEqual(one, { "https://a": { release: "1.150.0", at: 5 } });
  assert.equal(withAnswer(one, "https://a", { kind: "unknown", reason: "x" }, 6), one);
  assert.deepEqual(withAnswer(one, "https://a", { kind: "missing", status: 404 }, 6), {});
  assert.equal(withAnswer(empty, "https://a", { kind: "missing", status: 404 }, 6), empty);
  // read tolerantly: never hand the linter what is not a release
  assert.deepEqual(
    readReleaseCache({
      "https://a": { release: "1.150.0", at: 1 },
      "https://b": { release: "main" },
      "https://c": "1.2.3",
      "https://d": { release: "1.2.3" },
    }),
    { "https://a": { release: "1.150.0", at: 1 }, "https://d": { release: "1.2.3", at: 0 } }
  );
  assert.deepEqual(readReleaseCache([1, 2]), {});
  assert.match(releaseTooltip("https://a", "1.150.0"), /config wins/);
});

const SETTINGS: SettingsOptions = { minUi5: "1.71", distribution: null, allow: [] };

test("precedence: the repository config's abap2ui5 over the system's - and the log says which", () => {
  const withSystem = settingsForSystem(SETTINGS, { name: "DEV", abap2ui5: "1.152.0" });
  assert.equal(withSystem.abap2ui5, "1.152.0");
  // no config: the system's
  const fromSystem = optionsFromSettings(withSystem);
  assert.equal(fromSystem.abap2ui5, "1.152.0");
  assert.equal(fromSystem.abap2ui5From, "system 'DEV'");
  assert.match(describeOptions(fromSystem), /, abap2UI5 1\.152\.0 from system 'DEV'$/);
  // a config without the key: still the system's
  const configWithout = optionsFromConfig({}, "/repo/abap2ui5lint.jsonc", withSystem);
  assert.equal(configWithout.abap2ui5, "1.152.0");
  assert.equal(configWithout.systemProfile, "DEV");
  // a config with it: the config wins, the system's value is named
  const configWith = optionsFromConfig(
    { abap2ui5: "1.140.0" },
    "/repo/abap2ui5lint.jsonc",
    withSystem
  );
  assert.equal(configWith.abap2ui5, "1.140.0");
  assert.equal(configWith.abap2ui5From, "abap2ui5lint.jsonc");
  assert.equal(configWith.abap2ui5Shadowed, "1.152.0");
  assert.equal(configWith.systemProfile, undefined);
  assert.match(describeOptions(configWith), /abap2UI5 1\.140\.0 from abap2ui5lint\.jsonc \(the config wins - the system runs 1\.152\.0\)/);
  // the same value is no shadowing
  assert.equal(
    optionsFromConfig({ abap2ui5: "1.152.0" }, "/repo/abap2ui5lint.jsonc", withSystem).abap2ui5Shadowed,
    undefined
  );
});

test("no release anywhere: nothing changes - the old objects and the old log line", () => {
  assert.equal(settingsForSystem(SETTINGS, { name: "DEV" }), SETTINGS);
  const plain = optionsFromSettings(SETTINGS);
  assert.equal(plain.abap2ui5, undefined);
  assert.doesNotMatch(describeOptions(plain), /abap2UI5/);
});

const RELEASE_GATED = [
  "CLASS zcl_rel DEFINITION PUBLIC CREATE PUBLIC.",
  "  PUBLIC SECTION.",
  "    INTERFACES z2ui5_if_app.",
  "ENDCLASS.",
  "CLASS zcl_rel IMPLEMENTATION.",
  "  METHOD z2ui5_if_app~main.",
  "    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).",
  "    view->ele( n = `View` ns = `mvc`",
  "        )->a( n = `xmlns` v = `sap.m`",
  "        )->a( n = `xmlns:mvc` v = `sap.ui.core.mvc`",
  "        )->tag( n = `Text` ).",
  "    client->view_display( view->stringify( ) ).",
  "    client->follow_up_action( client->_event_client( client->cs_event-offline_queue ) ).",
  "  ENDMETHOD.",
  "ENDCLASS.",
  "",
].join("\n");

test("the gate hands the release to the rules: abap2ui5-api-too-new judges with it, is silent without", () => {
  const base = { minUi5: "1.71", allow: [], rules: {}, distribution: null };
  const types = (abap2ui5?: string) =>
    runGate(RELEASE_GATED, "src/zcl_rel.clas.abap", false, { ...base, abap2ui5 }).findings.map(
      (f) => f.type
    );
  assert.ok(!types().includes("abap2ui5-api-too-new"), "judged without a release");
  assert.ok(types("1.140.0").includes("abap2ui5-api-too-new"), "not judged against 1.140.0");
  assert.ok(!types("1.152.0").includes("abap2ui5-api-too-new"), "reported on a release that has it");
});
