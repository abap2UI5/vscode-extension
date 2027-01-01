import { test } from "node:test";
import assert from "node:assert/strict";
import { cachedUnderConfig, dropCachesIfConfigChanged, sweepCache, clearSweepCache } from "../viewcheckcaches";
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
