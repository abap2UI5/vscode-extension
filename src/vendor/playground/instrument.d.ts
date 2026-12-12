/*
 * Types for the vendored instrument.js (abap2UI5/browser-playground
 * src/editor/instrument.mjs). Hand-written and THIS repository's own -
 * scripts/vendor-playground.mjs copies the JavaScript, not this file - so a
 * re-vendor that changes an export's shape has to update it here;
 * src/test/playgroundvendor.test.ts exercises both declarations.
 */

/** A statement from its first token to its last: rows 1-based, columns
 *  0-based, as the mappings count. */
export interface StatementStart {
  row: number;
  col: number;
  endRow: number;
  endCol: number;
  /** abaplint's statement type (`MethodImplementation`, `Raise`, ...). */
  type: string;
  cls: string;
  method: string;
  kernel?: boolean;
}

/** One instrumented method: the file and lines it spans, the lines a
 *  breakpoint can sit on, the statements that run but got no hook. */
export interface MethodInfo {
  cls: string;
  method: string;
  file: string;
  start: number;
  end: number;
  lines: number[];
  blind: number[];
  locals: string[];
}

/** One mapping of a generated position to the ABAP it came from: lines
 *  1-based, columns 0-based (the source-map convention). */
export interface Mapping {
  generated: { line: number; column: number };
  original: { line: number; column: number };
  source: string;
}

export function instrument(
  code: string,
  mappings: Mapping[],
  statements: Map<string, StatementStart[]>
): { js: string; methods: MethodInfo[] } | undefined;

/** Where each statement of an abaplint ABAPFile starts. */
export function statementStarts(abapFile: unknown): StatementStart[];
