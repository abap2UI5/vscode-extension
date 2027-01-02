import { test } from "node:test";
import assert from "node:assert/strict";

/*
 * The generators' fetch (scripts/lib/snapshot.mjs). One 503 from
 * raw.githubusercontent.com ended the weekly app-template bump of 2026-12-28
 * with no pull request, so a transient answer is asked for again - and an
 * answer that IS one (403, 404) is not.
 */
const {
  fetchRetrying,
  isTransientStatus,
  FETCH_ATTEMPTS,
} = require("../../scripts/lib/snapshot.mjs");

/** A fetch that answers from a script of statuses (a number) or throws (a string). */
function scripted(steps: Array<number | string>) {
  const calls: string[] = [];
  const fetchFn = async (url: string, init: { signal?: AbortSignal }) => {
    calls.push(url);
    assert.ok(init.signal, "every try carries its own timeout");
    const step = steps[calls.length - 1];
    if (typeof step === "string") {
      throw new Error(step);
    }
    return { ok: step >= 200 && step < 300, status: step };
  };
  const pauses: number[] = [];
  const log: string[] = [];
  return {
    calls,
    pauses,
    log,
    opts: {
      fetchFn,
      sleep: async (ms: number) => { pauses.push(ms); },
      log: (line: string) => { log.push(line); },
    },
  };
}

test("fetch: which statuses are worth asking again for", () => {
  for (const status of [408, 429, 500, 502, 503, 504]) {
    assert.equal(isTransientStatus(status), true, String(status));
  }
  for (const status of [200, 301, 400, 401, 403, 404, 410]) {
    assert.equal(isTransientStatus(status), false, String(status));
  }
});

test("fetch: a 503 is tried again and the later answer stands", async () => {
  const s = scripted([503, 200]);
  const res = await fetchRetrying("https://example.test/a", {}, s.opts);
  assert.equal(res.status, 200);
  assert.equal(s.calls.length, 2);
  assert.deepEqual(s.pauses, [2000]);
  assert.match(s.log[0], /HTTP 503, try 1 of 3/);
});

test("fetch: a thrown fetch is tried again too", async () => {
  const s = scripted(["ECONNRESET", "timeout", 200]);
  const res = await fetchRetrying("https://example.test/a", {}, s.opts);
  assert.equal(res.status, 200);
  assert.deepEqual(s.pauses, [2000, 6000]);
});

test("fetch: the last answer is handed to the caller, transient or not", async () => {
  const s = scripted([503, 503, 503, 200]);
  const res = await fetchRetrying("https://example.test/a", {}, s.opts);
  assert.equal(res.status, 503);
  assert.equal(s.calls.length, FETCH_ATTEMPTS);
});

test("fetch: the last error is thrown to the caller", async () => {
  const s = scripted(["a", "b", "c"]);
  await assert.rejects(fetchRetrying("https://example.test/a", {}, s.opts), /^Error: c$/);
  assert.equal(s.calls.length, FETCH_ATTEMPTS);
});

test("fetch: an answer that is one is not asked for twice", async () => {
  for (const status of [403, 404]) {
    const s = scripted([status, 200]);
    const res = await fetchRetrying("https://example.test/a", {}, s.opts);
    assert.equal(res.status, status);
    assert.equal(s.calls.length, 1);
    assert.deepEqual(s.pauses, []);
  }
});
