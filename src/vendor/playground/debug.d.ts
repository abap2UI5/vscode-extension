/*
 * Types for the vendored debug.js (abap2UI5/browser-playground
 * src/runtime/debug.mjs, its worker transport replaced by a sink - see
 * scripts/vendor-playground.mjs). Hand-written and THIS repository's own; a
 * re-vendor that changes an export's shape has to update it here.
 * src/test/playgroundvendor.test.ts exercises every declaration.
 */

/** What the runtime half posts: `paused`, `resumed`, and the `reply` to a
 *  command. */
export interface DebugMessage {
  type: "debug";
  event: string;
  [key: string]: unknown;
}

/** Where every event goes (the playground: the page; here: the host's stdout). */
export function setDebugSink(fn: ((message: DebugMessage) => void) | undefined): void;

/** Puts `dbg` (enter/leave/methods, what the instrumented code calls) on the object. */
export function installDebugger(abap: object): void;

/** After an operation (a roundtrip) ran to its end: a pending step ends with it. */
export function operationEnded(op: string): void;

/** One command by name - answered through the sink as a `reply` event. */
export function debugCommand(data: { id?: number; cmd?: string; args?: Record<string, unknown> }): void;

export function parsePath(text: string): { root: string; steps: Record<string, unknown>[] };

export function parseCondition(text: string): { text: string; test: (frame: unknown) => boolean };
