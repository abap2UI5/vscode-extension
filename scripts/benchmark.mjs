/** Repeatable CPU measurements. Browser startup and SAP latency are excluded. */
import { build } from "esbuild";
import { performance } from "node:perf_hooks";
import { strict as assert } from "node:assert";
import { createRequire } from "node:module";
const { outputFiles } = await build({
  stdin: {
    contents: 'export { viewOutline, abapNsMap } from "./src/context"; export { sourceControls, controlBoxes } from "./src/inspect"; export { diffModels } from "./src/roundtrips";',
    resolveDir: process.cwd(),
  },
  bundle: true, write: false, format: "cjs", platform: "node",
});
const entry = { exports: {} };
new Function("module", "require", outputFiles[0].text)(entry, createRequire(import.meta.url));
const { viewOutline, abapNsMap, sourceControls, controlBoxes, diffModels } = entry.exports;
const results = [];
function measure(operation, count, task) {
  const values = [];
  for (let i = 0; i < 23; i++) {
    const start = performance.now();
    task(i);
    if (i >= 3) values.push(performance.now() - start);
  }
  values.sort((a, b) => a - b);
  results.push({ operation, count, median_ms: +values[9].toFixed(2), p95_ms: +values[18].toFixed(2) });
}
for (const count of [100, 1000, 3000]) {
  const buttons = Array.from({ length: count }, (_, i) => ({
    type: "sap.m.Button", id: "view--b" + i, x: 0, y: i / count, w: 1, h: 1 / count,
  }));
  const source = "DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).\n" +
    buttons.map((_, i) => "view->tag( n = `Button` )->a( n = `id` v = `b" + i + "` ).").join("\n");
  let controls;
  measure("Outline + namespace scan", count, i => {
    const text = source + '\n" edit ' + i;
    controls = sourceControls(viewOutline(text), abapNsMap(text));
    assert.equal(controls.length, count);
  });
  measure("Preview hit targets", count, () => assert.equal(controlBoxes(buttons, controls).length, count));
  const changed = buttons.map((item, i) => i % 10 ? item : { ...item, w: 0.5 });
  measure("Roundtrip model diff", count, () => assert.ok(diffModels(buttons, changed).length));
}
console.table(results);
