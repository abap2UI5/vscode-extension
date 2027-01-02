import { test } from "node:test";
import assert from "node:assert/strict";
import { ClassIndex, ClassIndexOf, ClassIndexStore } from "../classindex";
import { ClassIndexSync, NOTIFY_DEBOUNCE_MS, SCAN_SLICE, ScannedSource } from "../classindexsync";

/*
 * When the class index is read, and when the checks hear of it - the
 * `vscode`-free half of `classindexfeed.ts`. Timers and turns are injected,
 * so nothing here waits on the clock.
 */

/** A minimal classIndexOf: the facts of every `CLASS x DEFINITION`, no reads.
 *  What the sync does with an index is the subject, not the index itself
 *  (`classindex.test.ts` holds the store to the real builder). */
const factsOnly: ClassIndexOf = (sources) => {
  const index: ClassIndex = new Map();
  for (const source of sources) {
    const m = /\bCLASS\s+(\w+)\s+DEFINITION\b([^.]*)/i.exec(source);
    if (m && !index.has(m[1].toLowerCase())) {
      index.set(m[1].toLowerCase(), {
        superclass: /INHERITING\s+FROM\s+(\w+)/i.exec(m[2])?.[1].toLowerCase() ?? null,
        csEvent: /cs_event/i.test(source),
        outsideReads: new Set(),
      });
    }
  }
  return index;
};

const cls = (name: string, extra = "") => `CLASS ${name} DEFINITION ${extra}.\nENDCLASS.\n`;

/** A deferred value - the scan resolves when the test says so. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** A fake clock: timers run when `flush( )` says so. */
function fakeTimers() {
  let next = 1;
  const timers = new Map<number, { fn: () => void; ms: number }>();
  return {
    setTimer: (fn: () => void, ms: number) => {
      const id = next++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimer: (h: unknown) => {
      timers.delete(h as number);
    },
    pending: () => [...timers.values()],
    flush: () => {
      const due = [...timers.entries()];
      timers.clear();
      for (const [, t] of due) {
        t.fn();
      }
    },
  };
}

/** Lets every queued microtask (and the yields) run. */
const settle = () => new Promise((r) => setImmediate(r));

function harness(
  files: Record<string, string>,
  opts: { indexOf?: ClassIndexOf; yieldTurn?: () => Promise<void> } = {}
) {
  const disk = new Map(Object.entries(files));
  const editors = new Map<string, string>();
  const clock = fakeTimers();
  let scans = 0;
  let gate: ReturnType<typeof deferred<void>> | undefined;
  let failScan = false;
  const changes: number[] = [];
  const store = new ClassIndexStore(opts.indexOf ?? factsOnly);
  const sync = new ClassIndexSync(store, {
    scan: async () => {
      scans++;
      if (gate) {
        await gate.promise;
      }
      if (failScan) {
        throw new Error("no workspace");
      }
      const out: ScannedSource[] = [...disk].map(([key, text]) => ({ key, text, fromEditor: false }));
      for (const [key, text] of editors) {
        if (!disk.has(key)) {
          out.push({ key, text, fromEditor: true });
        }
      }
      return out;
    },
    read: async (key) => {
      const text = disk.get(key);
      if (text === undefined) {
        throw new Error("gone");
      }
      return text;
    },
    onChange: () => changes.push(changes.length + 1),
    yieldTurn: opts.yieldTurn ?? (() => Promise.resolve()),
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  return {
    sync,
    store,
    disk,
    editors,
    clock,
    changes,
    scans: () => scans,
    hold: () => {
      gate = deferred<void>();
      return gate;
    },
    failNextScan: () => {
      failScan = true;
    },
  };
}

const names = (index: ClassIndex | undefined) => (index ? [...index.keys()].sort() : undefined);

test("nothing is read until a check asks for the index", async () => {
  const h = harness({ "file:///a": cls("zcl_a") });
  // the events before the first demand change nothing and read nothing
  await h.sync.fileChanged("file:///a");
  h.sync.saved("file:///a", cls("zcl_a"));
  h.sync.opened("adt://b", cls("zcl_b"));
  await settle();
  assert.equal(h.scans(), 0);
  assert.equal(h.store.size, 0);
  assert.equal(h.sync.isStarted, false);
});

test("the index is undefined until the first scan is in, then handed out - with one change notice", async () => {
  const h = harness({ "file:///a": cls("zcl_a"), "file:///b": cls("zcl_b", "INHERITING FROM zcl_a") });
  const held = h.hold();
  assert.equal(h.sync.index(), undefined, "the first call starts the scan, it does not wait for it");
  assert.equal(h.sync.stamp("file:///b"), "");
  assert.equal(h.scans(), 1);
  // a partial index is never handed out while the scan is running
  assert.equal(h.sync.index(), undefined);
  assert.equal(h.scans(), 1, "a second demand does not start a second scan");
  held.resolve();
  await settle();
  assert.deepEqual(names(h.sync.index()), ["zcl_a", "zcl_b"]);
  assert.deepEqual(h.changes, [1], "the checks hear once that the index is there");
  assert.match(h.sync.stamp("file:///b"), /zcl_a/);
  h.clock.flush();
  assert.deepEqual(h.changes, [1], "no second notice for the same content");
});

test("a disk change re-reads that file, debounced into one notice when the content moved", async () => {
  const h = harness({ "file:///a": cls("zcl_a"), "file:///b": cls("zcl_b") });
  h.sync.index();
  await settle();
  h.clock.flush();
  h.changes.length = 0;

  h.disk.set("file:///b", cls("zcl_b", "INHERITING FROM zcl_a"));
  await h.sync.fileChanged("file:///b");
  h.disk.set("file:///c", cls("zcl_c"));
  await h.sync.fileChanged("file:///c");
  assert.equal(h.clock.pending().length, 1, "one debounce timer for the burst");
  assert.equal(h.clock.pending()[0].ms, NOTIFY_DEBOUNCE_MS);
  h.clock.flush();
  assert.deepEqual(h.changes, [1]);
  assert.equal(h.sync.index()?.get("zcl_b")?.superclass, "zcl_a");
  assert.deepEqual(names(h.sync.index()), ["zcl_a", "zcl_b", "zcl_c"]);

  // a file deleted on disk leaves the index
  h.disk.delete("file:///c");
  await h.sync.fileChanged("file:///c");
  h.clock.flush();
  assert.deepEqual(names(h.sync.index()), ["zcl_a", "zcl_b"]);
  assert.deepEqual(h.changes, [1, 2]);

  // the same text again moves nothing, so nobody is told
  await h.sync.fileChanged("file:///a");
  h.clock.flush();
  assert.deepEqual(h.changes, [1, 2]);
});

test("a save is the file's text; an open file stays the disk's, a system class is its editor's", async () => {
  const h = harness({ "file:///a": cls("zcl_a") });
  h.sync.index();
  await settle();

  // opening a workspace file contributes nothing - its text came from disk
  h.sync.opened("file:///a", cls("zcl_unsaved_rename"));
  assert.deepEqual(names(h.sync.index()), ["zcl_a"]);
  h.sync.closed("file:///a");
  assert.deepEqual(names(h.sync.index()), ["zcl_a"], "closing it does not drop it");

  // a save is what counts
  h.sync.saved("file:///a", cls("zcl_a", "INHERITING FROM zcl_base"));
  assert.equal(h.sync.index()?.get("zcl_a")?.superclass, "zcl_base");

  // an ADT document is in while it is open, and gone when it is closed
  h.sync.opened("adt://sys/zcl_remote", cls("zcl_remote"));
  assert.deepEqual(names(h.sync.index()), ["zcl_a", "zcl_remote"]);
  h.sync.closed("adt://sys/zcl_remote");
  assert.deepEqual(names(h.sync.index()), ["zcl_a"]);
});

test("a folder change rescans, and a rescan asked for during a scan runs once after it", async () => {
  const h = harness({ "file:///a": cls("zcl_a") });
  h.sync.index();
  await settle();
  assert.equal(h.scans(), 1);

  const held = h.hold();
  h.disk.delete("file:///a");
  h.disk.set("file:///z", cls("zcl_z"));
  const first = h.sync.fileChanged(undefined);
  void h.sync.fileChanged(undefined);
  void h.sync.fileChanged(undefined);
  assert.equal(h.scans(), 2);
  held.resolve();
  await first;
  await settle();
  await settle();
  assert.equal(h.scans(), 3, "the requests during the scan fold into one more");
  assert.deepEqual(names(h.sync.index()), ["zcl_z"], "what the rescan did not find is gone");
});

test("a file created during the first scan is in the index once the scan is through", async () => {
  // the scan ends with retain( ) over what it globbed BEFORE the file landed;
  // a readOne racing it had its entry dropped there - and the key left in
  // onDisk, so opened( )/closed( ) ignored the class until its next change
  const h = harness({ "file:///a": cls("zcl_a") });
  const held = h.hold();
  h.sync.index(); // starts the first scan, held
  h.disk.set("file:///b", cls("zcl_b"));
  const during = h.sync.fileChanged("file:///b");
  held.resolve();
  await during;
  await settle();
  await settle();
  assert.equal(h.scans(), 1, "a single file is not a rescan");
  assert.deepEqual(names(h.sync.index()), ["zcl_a", "zcl_b"]);
  // and it IS the disk's: an editor opening it contributes nothing extra
  h.sync.opened("file:///b", cls("zcl_b", "INHERITING FROM zcl_a"));
  await settle();
  assert.equal(h.sync.index()?.get("zcl_b")?.superclass, null, "the disk's text stays");
});

test("a class opened, saved or closed while the scan runs keeps its editor's state", async () => {
  // a window restoring its tabs opens system classes one by one, and the first
  // one starts the scan: the scan ended with retain( ) over what it had seen
  // when it began, so the later ones were dropped until they were saved
  const files: Record<string, string> = { "file:///a": cls("zcl_a") };
  for (let i = 0; i < SCAN_SLICE; i++) {
    files[`file:///f${i}`] = cls(`zcl_f${i}`);
  }
  const yielded = deferred<void>();
  const h = harness(files, { yieldTurn: () => yielded.promise });
  h.editors.set("adt:///gone", cls("zcl_gone"));
  h.sync.index(); // starts the scan, which stops at its first slice
  await settle();
  h.sync.opened("adt:///b", cls("zcl_b"));
  h.sync.saved("file:///a", cls("zcl_a", "INHERITING FROM zcl_b"));
  h.sync.closed("adt:///gone");
  yielded.resolve();
  await settle();
  const index = h.sync.index();
  assert.ok(index, "the scan is through");
  assert.ok(index.has("zcl_b"), "the class opened meanwhile was dropped");
  assert.equal(index.has("zcl_gone"), false, "the class closed meanwhile came back");
  assert.equal(index.get("zcl_a")?.superclass, "zcl_b");
});

test("a save during the scan is not overwritten by what the scan had read", async () => {
  const h = harness({ "file:///a": cls("zcl_a") });
  const held = h.hold();
  h.sync.index();
  h.sync.saved("file:///a", cls("zcl_a", "INHERITING FROM zcl_b")); // the scan read the old text
  held.resolve();
  await settle();
  assert.equal(h.sync.index()?.get("zcl_a")?.superclass, "zcl_b");
});

test("a workspace that cannot be read still ends the wait - with what it had", async () => {
  const h = harness({ "file:///a": cls("zcl_a") });
  h.failNextScan();
  assert.equal(h.sync.index(), undefined);
  await settle();
  assert.equal(h.sync.isReady, true, "the checks are not left waiting on a scan that failed");
  assert.deepEqual(names(h.sync.index()), []);
  assert.deepEqual(h.changes, [1]);
});

test("the scan yields between slices, and dispose stops it, its timer and later rescans", async () => {
  const files: Record<string, string> = {};
  for (let i = 0; i < SCAN_SLICE * 3; i++) {
    files[`file:///c${i}`] = cls(`zcl_c${i}`);
  }
  let yields = 0;
  let resume: () => void = () => undefined;
  const h = harness(files, {
    yieldTurn: () => {
      yields++;
      return new Promise<void>((r) => {
        resume = r;
      });
    },
  });
  h.sync.index();
  while (yields === 0) {
    await settle();
  }
  assert.equal(h.store.size, SCAN_SLICE, "one slice, then the host gets a turn");
  h.sync.dispose();
  resume();
  await settle();
  assert.ok(h.store.size < SCAN_SLICE * 3, "a disposed scan stops at the next slice");
  assert.equal(h.sync.isReady, false);
  assert.deepEqual(h.changes, []);
  assert.equal(h.clock.pending().length, 0, "no timer outlives dispose");
  await h.sync.fileChanged(undefined);
  h.sync.saved("file:///c0", cls("zcl_other"));
  assert.equal(h.scans(), 1);
  assert.equal(h.sync.index(), undefined);
});

test("a class the linter's builder throws over is left out, not the end of the scan", async () => {
  const throwing: ClassIndexOf = (sources) => {
    if (sources.some((s) => s.includes("boom"))) {
      throw new Error("boom");
    }
    return factsOnly(sources);
  };
  const h = harness({ "file:///a": cls("zcl_a"), "file:///b": `${cls("zcl_b")}* boom` }, { indexOf: throwing });
  h.sync.index();
  await settle();
  assert.deepEqual(names(h.sync.index()), ["zcl_a"]);
  h.sync.saved("file:///a", `${cls("zcl_a")}* boom`);
  assert.deepEqual(names(h.sync.index()), [], "the class that now throws is out");
});

test("a class the linter throws over while reading the others still ends the first scan", async () => {
  // a workspace check waits for the index (`untilReady`): with the throw on
  // the way to `onChange` it waited forever
  const h = harness(
    { "file:///a": `${cls("zcl_a")}* TYPE REF TO zcl_b`, "file:///b": cls("zcl_b") },
    {
      indexOf: (sources) => {
        if (sources.length > 1) {
          throw new Error("boom");
        }
        return factsOnly(sources);
      },
    }
  );
  try {
    h.sync.index();
  } catch {
    // its callers answer for it
  }
  await settle();
  assert.equal(h.sync.isReady, true);
  assert.equal(h.changes.length, 1);
});

test("what the files read of each other is computed in slices too, not in one go at the end", async () => {
  // the `classIndexOf` calls with stubs beside the file are the reads; the
  // most of them between two turns is how long the host is held
  let sinceTurn = 0;
  let most = 0;
  let reads = 0;
  const files: Record<string, string> = {};
  const count = SCAN_SLICE * 3 + 7;
  for (let i = 0; i < count; i++) {
    files[`f${i}`] = `${cls(`zcl_${i}`)}* TYPE REF TO zcl_${(i + 1) % count}, lo->mv_a`;
  }
  const h = harness(files, {
    indexOf: (sources) => {
      if (sources.length > 1) {
        reads++;
        most = Math.max(most, ++sinceTurn);
      }
      return factsOnly(sources);
    },
    yieldTurn: () => {
      sinceTurn = 0;
      return Promise.resolve();
    },
  });
  h.sync.index();
  for (let i = 0; i < 50 && !h.sync.isReady; i++) {
    await settle();
  }
  assert.equal(h.sync.index()?.size, count);
  assert.equal(reads, count, "each file's reads once, none again at the end");
  assert.ok(most <= SCAN_SLICE, `${most} files in one turn`);
});
