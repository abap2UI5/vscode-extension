import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cachedUnderConfig,
  clearSweepCache,
  dropCachesIfConfigChanged,
  forgetDocument,
  keepRender,
  keptRender,
  renderEnded,
  renderStarted,
  sweepCache,
  takingOverRender,
} from "../viewcheckcaches";
import { configGeneration } from "../lintconfig";

/*
 * The one rule that empties the view check's result caches. It was not
 * testable while the module read the active system's generation out of a
 * `vscode` module; the generation is handed in now.
 */

const entry = { findings: [] } as never;

test("a changed check target drops the caches, an unchanged one keeps them", () => {
  dropCachesIfConfigChanged(1); // whatever was there: now filled under target 1
  sweepCache.set("/r/a.clas.abap", entry);
  dropCachesIfConfigChanged(1);
  assert.equal(sweepCache.size, 1, "same config, same target: the cache stays");
  dropCachesIfConfigChanged(2);
  assert.equal(sweepCache.size, 0, "another active system: what was gated for the old one is gone");
  sweepCache.set("/r/a.clas.abap", entry);
  dropCachesIfConfigChanged(2);
  assert.equal(sweepCache.size, 1);
  assert.equal(cachedUnderConfig, configGeneration(), "the caches are filled under the current config generation");
  clearSweepCache();
  assert.equal(sweepCache.size, 0);
});

test("a render verdict holds for the version it was given for, and for no other", () => {
  const key = "file:///r/render.clas.abap";
  keepRender(key, { version: 7, errors: ["boom"], clean: false });
  assert.deepEqual(keptRender(key, 7)?.errors, ["boom"], "a re-check of the same text shows it again");
  assert.equal(keptRender(key, 8), undefined, "an edited text has not been rendered");
  forgetDocument(key);
  assert.equal(keptRender(key, 7), undefined, "versions restart when a document is reopened");
});

test("a re-check that supersedes a render of the same text takes over what it was asked for", () => {
  const key = "file:///r/flight.clas.abap";
  const quiet = { render: false, announce: false };
  renderStarted(key, 1, 3, false);
  assert.deepEqual(takingOverRender(key, 3, quiet), { render: true, announce: false });
  assert.deepEqual(takingOverRender(key, 4, quiet), quiet, "typed in meanwhile: the render is void anyway");
  renderStarted(key, 2, 3, false); // the superseding run renders
  renderEnded(key, 1); // ... and the superseded one comes back late
  assert.equal(takingOverRender(key, 3, quiet).render, true, "the newer run is still under way");
  renderEnded(key, 2);
  assert.deepEqual(takingOverRender(key, 3, quiet), quiet);

  // "Check Views" under way, and the file is saved: the command still answers
  renderStarted(key, 3, 3, true);
  assert.deepEqual(takingOverRender(key, 3, { render: true, announce: false }), {
    render: true,
    announce: true,
  });
  renderEnded(key, 3);
});
