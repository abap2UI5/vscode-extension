import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "crypto";
import * as fs from "fs";
import * as path from "path";
import { instrument, statementStarts } from "../vendor/playground/instrument";
import { debugCommand, installDebugger, operationEnded, parseCondition, parsePath, setDebugSink } from "../vendor/playground/debug";
import { snapshot, typeOf } from "../vendor/playground/app-state";

/*
 * The browser playground's debugger, vendored (scripts/vendor-playground.mjs
 * -> src/vendor/playground/). Every copy matches the sha256 `source.json`
 * recorded when it was copied and names that commit in its header - so a
 * hand edit fails here, offline. Whether the record still matches upstream
 * is `npm run playground-vendor:check`, which needs the source. The modules'
 * behaviour is exercised by localdebughost.test.ts against a real transpiled
 * class; here every declaration of the hand-written `.d.ts` files is touched.
 */

const ROOT = path.join(__dirname, "..");
const RECORD = JSON.parse(fs.readFileSync(path.join(ROOT, "src/vendor/playground/source.json"), "utf8")) as {
  repository: string;
  commit: string;
  files: Record<string, { from: string; sha256: string }>;
};

test("the vendored playground debugger is byte-identical to what the script copied", () => {
  assert.equal(RECORD.repository, "abap2UI5/browser-playground");
  assert.match(RECORD.commit, /^[0-9a-f]{40}$/);
  assert.deepEqual(Object.keys(RECORD.files).sort(), [
    "src/vendor/playground/app-state.js",
    "src/vendor/playground/debug.js",
    "src/vendor/playground/instrument.js",
  ]);
  for (const [file, { from, sha256 }] of Object.entries(RECORD.files)) {
    const text = fs.readFileSync(path.join(ROOT, file), "utf8");
    assert.equal(createHash("sha256").update(text, "utf8").digest("hex"), sha256, `${file} was edited by hand - re-vendor instead`);
    assert.ok(text.startsWith("/*\n * VENDORED - do not edit."), file);
    assert.ok(text.includes(`${RECORD.repository} ${from}\n * at commit ${RECORD.commit},`), file);
  }
  // the one change to debug.js beyond the imports: the transport
  const debug = fs.readFileSync(path.join(ROOT, "src/vendor/playground/debug.js"), "utf8");
  assert.ok(debug.includes("VENDORED CHANGE"));
  assert.ok(!debug.includes("self.postMessage"));
});

test("every declaration of the vendored modules is there", () => {
  for (const fn of [instrument, statementStarts, debugCommand, installDebugger, operationEnded, parseCondition, parsePath, setDebugSink, snapshot, typeOf]) {
    assert.equal(typeof fn, "function");
  }
  assert.equal(instrument("const a = 1;", [], new Map()), undefined);
  assert.deepEqual(parsePath("lt_t[ 3 ]-field"), { root: "lt_t", steps: [{ index: 3 }, { field: "field" }] });
  assert.equal(parseCondition("lv_x = 5").text, "lv_x = 5");
  assert.throws(() => parseCondition("lv_x"), /is not a condition/);
  const holder: { dbg?: unknown } = {};
  installDebugger(holder);
  assert.equal(typeof holder.dbg, "object");
});
