/*
 * The bundled UI5 metadata snapshot.
 *
 * `esbuild.js` copies the linter's `data/properties.json` next to the bundle,
 * because a bundled `.mjs` cannot resolve its own package's data directory.
 * Three features read it — the property gate, completion and hover — so it is
 * loaded once, here, and handed out as data.
 *
 * If `dist/properties.json` is ever missing, the property gate runs with no
 * metadata and finds nothing at all, silently. `snapshotError( )` is what
 * makes that visible in the output channel instead.
 */

import * as path from "path";
import { loadSnapshot, snapshotFromJson } from "@abap2ui5/linter/properties";
import type { Snapshot } from "./metadata";

const FILE = path.join(__dirname, "properties.json");

let cached: Snapshot | undefined;
let failure: string | undefined;

/**
 * Web build only: the snapshot arrives as text, read through
 * `vscode.workspace.fs` (there is no `fs` in a browser extension host).
 * Parsed by the linter's own `snapshotFromJson` - what `loadSnapshot( )` does
 * minus the read - so every side table it hangs onto the controls map (the
 * enums, their per-value `@since`, the value-to-key table, the DataType
 * patterns, the model types, the UI5 version) arrives here too. This module
 * used to mirror that function by hand, and the copy lost `__enumSince`
 * once: `enum-value-too-new` never fired on vscode.dev. A broken payload
 * never throws (the caller is the web activation): it leaves an empty map
 * and the reason in `snapshotError( )`.
 */
export function setSnapshotText(raw: string): void {
  try {
    cached = snapshotFromJson(raw) as Snapshot;
    failure = undefined;
  } catch (err) {
    failure = err instanceof Error ? err.message : String(err);
    cached = {} as Snapshot;
  }
}

/** The controls map, or an empty one when the snapshot could not be read. */
export function snapshot(): Snapshot {
  if (cached === undefined) {
    try {
      cached = loadSnapshot(FILE) as Snapshot;
    } catch (err) {
      failure = err instanceof Error ? err.message : String(err);
      cached = {} as Snapshot;
    }
  }
  return cached;
}

/** Why the snapshot is unusable, or undefined when it loaded. */
export function snapshotError(): string | undefined {
  snapshot();
  return failure;
}

/** The UI5 version the snapshot was generated from — undefined for an older
 *  snapshot without the field. `loadSnapshot( )` (and `setSnapshotText( )`)
 *  already ride it along non-enumerably, so this costs no second read of a
 *  several-MB file — and it answers in the web host too, where there is no
 *  `fs` to re-read it with. */
export function snapshotUi5Version(): string | undefined {
  return snapshot().__ui5Version ?? undefined;
}
