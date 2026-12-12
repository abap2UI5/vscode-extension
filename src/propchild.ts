/*
 * propchild - "Add child…" in the Control Properties view: which children a
 * control may take, and the chain lines that add one.
 *
 * The browser playground's Properties sheet has a palette that adds a sap.m
 * control after the picked one (abap2UI5/browser-playground,
 * `view-sheet.mjs`); this is the same step for the editor, aimed at the
 * control under the cursor: its aggregations (default first, the ones every
 * control inherits from `sap.ui.core.Control`/`Element` left out), and per
 * aggregation the controls of the view's declared libraries the
 * aggregation's type accepts (`assignableTo`: the type itself, an ancestor or
 * an implemented interface), from the metadata snapshot the view check uses.
 * A control newer than the configured UI5 floor is listed, marked with its
 * `@since`, and not offered - the form shows it disabled.
 *
 * WHERE the child goes is the end of that aggregation in the chain: before
 * the `end( )` that closes the container (or the aggregation element), or at
 * the end of the statement when the chain leaves the container open there -
 * closing deeper containers the chain left open first. A `tag( )` leaf that
 * gets its first child becomes an `ele( )` with an `end( )` after its
 * attribute block. The lines are the linter's chain writer's
 * (`@abap2ui5/linter/chain-write`, the same writer "Convert XML View to
 * Builder Chain" uses): the new node is written inside a stand-in of its
 * container, so the indentation and the blank lines around it are the
 * writer's decision, never a second layout here. `chain-house-layout` holds
 * the result in the tests.
 *
 * WHEN it refuses, it says so instead of guessing - the playground's two
 * rules, kept: a chain statement with a comment in it, and a statement whose
 * result is held in a variable the method goes on using (`DATA(page) =
 * view->ele( … )` followed by `page->tag( … )`: the end of Page's content is
 * then not in this statement). Beyond those, a chain not written one call per
 * line, and an aggregation that holds one control and has one.
 *
 * `vscode`-free: snapshot, source and control call in; span edits out.
 */

import { writeChain } from "@abap2ui5/linter/chain-write";
import type { ChainNode } from "@abap2ui5/linter/chain-write";
import { abapSpans, blankNonCode, lineStartAt } from "./abapscan";
import { versionAbove } from "./annotations";
import { abapNsMap, ControlCall, DEFAULT_LIBRARY, splitName } from "./context";
import {
  assignableTo,
  controlInfo,
  controlsIn,
  deprecationText,
  membersOf,
  Snapshot,
} from "./metadata";
import type { SpanEdit } from "./propedit";
import type { Refusal } from "./propbind";

// ---------------------------------------------------------------------------
// Reading the chain statement around a control
// ---------------------------------------------------------------------------

type CallName = "ele" | "tag" | "a" | "end";

interface ChainCall {
  name: CallName;
  /** Offset of the call name. */
  nameStart: number;
  /** The `(` and its matching `)`. */
  open: number;
  close?: number;
}

/** One element of the chain, as the builder nests it. */
interface ChainElement {
  call: ChainCall;
  kind: "ele" | "tag";
  /** The local name as written (`Button`, `items`). */
  name: string;
  /** The `ns = …` prefix, or the prefix in the name. */
  prefix: string;
  attrs: ChainCall[];
  children: ChainElement[];
  /** The `end( )` that closes an `ele( )` inside the statement. */
  end?: ChainCall;
}

interface Statement {
  start: number;
  /** The statement's period. */
  end: number;
  calls: ChainCall[];
}

/** The statement around `offset` in the blanked code: after the previous
 *  period, up to the next one. Undefined when no period ends it. */
function statementAround(code: string, offset: number): { start: number; end: number } | undefined {
  const before = code.lastIndexOf(".", offset - 1);
  const end = code.indexOf(".", offset);
  return end < 0 ? undefined : { start: before + 1, end };
}

/** The builder calls of one statement at its own parenthesis level - the
 *  chain, not a call inside an argument. */
function chainCallsIn(code: string, start: number, end: number): ChainCall[] {
  const opens: number[] = [];
  const closeOf = new Map<number, number>();
  const depthAt = new Map<number, number>();
  const re = /->\s*(ele|tag|a|end)\s*\(/gi;
  const marks = new Map<number, { name: CallName; nameStart: number }>();
  re.lastIndex = start;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code)) && m.index < end) {
    const open = m.index + m[0].length - 1;
    marks.set(open, {
      name: m[1].toLowerCase() as CallName,
      nameStart: m.index + m[0].search(/[A-Za-z]/),
    });
  }
  for (let i = start; i < end; i++) {
    if (code[i] === "(") {
      depthAt.set(i, opens.length);
      opens.push(i);
    } else if (code[i] === ")") {
      const open = opens.pop();
      if (open !== undefined) {
        closeOf.set(open, i);
      }
    }
  }
  const out: ChainCall[] = [];
  for (const [open, mark] of marks) {
    if (depthAt.get(open) === 0) {
      out.push({ ...mark, open, close: closeOf.get(open) });
    }
  }
  return out.sort((a, b) => a.open - b.open);
}

/** The written name and prefix of an `ele( )` / `tag( )`: positional or
 *  `n = …`, the prefix from `ns = …` or the name itself. */
function nameOf(source: string, call: ChainCall): { name: string; prefix: string } {
  const args = source.slice(call.open + 1, call.close ?? call.open + 1);
  const named = /\bn\s*=\s*[`']([^`']*)[`']/i.exec(args);
  const positional = /^\s*[`']([^`']*)[`']/.exec(args);
  const written = (named ?? positional)?.[1] ?? "";
  const ns = /\bns\s*=\s*[`']([^`']*)[`']/i.exec(args)?.[1] ?? "";
  const split = splitName(written);
  return { name: split.local, prefix: split.prefix || ns };
}

/** The element tree hanging off the control call at `tokenStart`, and the
 *  elements still open where the statement ends (outermost first). */
function readElement(
  source: string,
  statement: Statement,
  tokenStart: number
): { root: ChainElement; open: ChainElement[] } | undefined {
  const calls = statement.calls;
  const index = calls.findIndex((c) => c.nameStart === tokenStart);
  const head = calls[index];
  if (!head || (head.name !== "ele" && head.name !== "tag")) {
    return undefined;
  }
  const element = (call: ChainCall): ChainElement => ({
    call,
    kind: call.name as "ele" | "tag",
    ...nameOf(source, call),
    attrs: [],
    children: [],
  });
  const root = element(head);
  if (root.kind === "tag") {
    for (const call of calls.slice(index + 1)) {
      if (call.name !== "a") {
        break;
      }
      root.attrs.push(call);
    }
    return { root, open: [] };
  }
  const stack: ChainElement[] = [root];
  for (const call of calls.slice(index + 1)) {
    const top = stack[stack.length - 1];
    if (call.name === "a") {
      // `a( )` lands on the last child if there is one, else on the node
      (top.children[top.children.length - 1] ?? top).attrs.push(call);
    } else if (call.name === "tag") {
      top.children.push(element(call));
    } else if (call.name === "ele") {
      const child = element(call);
      top.children.push(child);
      stack.push(child);
    } else {
      const closing = stack.pop();
      if (closing) {
        closing.end = call;
      }
      if (!stack.length) {
        return { root, open: [] };
      }
    }
  }
  return { root, open: stack };
}

/** Whether the local name is an aggregation element (`items`), not a
 *  control - the XML view's own rule: lower case first. */
function isAggregationName(name: string): boolean {
  return /^[a-z]/.test(name);
}

function statementOf(source: string, tokenStart: number): Statement | undefined {
  const code = blankNonCode(source);
  const around = statementAround(code, tokenStart);
  if (!around) {
    return undefined;
  }
  return { ...around, calls: chainCallsIn(code, around.start, around.end) };
}

/**
 * Why a child cannot be added to the control's chain statement at all - or
 * undefined when it can. The browser playground's refusals, kept (a comment
 * in the chain, a variable the method goes on using), plus the statement
 * this module cannot read.
 */
export function structureRefusal(source: string, call: ControlCall): string | undefined {
  const statement = statementOf(source, call.tokenStart);
  if (!statement || !readElement(source, statement, call.tokenStart)) {
    return "This chain is not written one call per line - Format Document first, or add the child in the ABAP.";
  }
  // the statement's own text starts at its first code character - a comment
  // line ABOVE the chain (`" the view`) is not in it
  const comments = abapSpans(source).filter((span) => span.kind === "comment");
  let first = statement.start;
  for (;;) {
    while (first < statement.end && /\s/.test(source[first])) {
      first++;
    }
    const comment = comments.find((span) => span.from === first);
    if (!comment) {
      break;
    }
    first = comment.to;
  }
  const commented = comments.some((span) => span.from < statement.end && span.to > first);
  if (commented) {
    return "The chain has comments in it, and where a new control goes between them is not the form's to decide - add the child in the ABAP.";
  }
  const code = blankNonCode(source);
  const head = code.slice(statement.start, statement.end);
  const assigned =
    /^\s*(?:DATA|FINAL)\(\s*(\w+)\s*\)\s*=/i.exec(head)?.[1] ??
    /^\s*([A-Za-z_]\w*(?:->[A-Za-z_]\w*)?)\s*=(?!=)/.exec(head)?.[1];
  if (assigned) {
    const methodEnd = /\bENDMETHOD\b/i.exec(code.slice(statement.end));
    const after = code.slice(
      statement.end + 1,
      methodEnd ? statement.end + methodEnd.index : code.length
    );
    const name = assigned.replace(/[-]/g, "\\-").replace(/>/g, "\\>");
    // rendering the view at the end is no use of the node the statement left
    const uses = after.replace(new RegExp(`\\b${name}\\s*->\\s*stringify\\s*\\(`, "gi"), "");
    if (new RegExp(`(?<![\\w>-])${name}(?![\\w])`, "i").test(uses)) {
      return `\`${assigned}\` is used after this statement, so the end of its content is not here - add the child in the ABAP.`;
    }
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// What may be added
// ---------------------------------------------------------------------------

/** Where the members every control has are declared - their aggregations
 *  (and events, `propform.ts`) are offered nowhere, like the playground. */
export const INHERITED_FROM = new Set([
  "sap.ui.base.ManagedObject",
  "sap.ui.core.Element",
  "sap.ui.core.Control",
]);

export interface AggregationOffer {
  name: string;
  type: string;
  multiple: boolean;
  isDefault: boolean;
  /** How many controls the chain puts in it. */
  count: number;
  /** A single aggregation that holds its control already. */
  full: boolean;
  since?: string;
  tooNew: boolean;
}

export interface ControlOffer {
  /** As the chain would write it: `Button`, `f:Card`. */
  label: string;
  /** Library-qualified. */
  control: string;
  since?: string;
  tooNew: boolean;
  /** One of the everyday sap.m controls - listed first. */
  common: boolean;
}

/**
 * The sap.m controls listed first: the browser playground's palette (what
 * 1.71 has and shows something on its own), the layout containers, and the
 * usual fillers of the typed aggregations (a Page footer, a List's items, a
 * Table's columns). Everything else the type takes follows, alphabetically -
 * the snapshot knows no "internal" flag, and a select that opens on
 * `AccButton` helps nobody.
 */
const COMMON = new Set(
  [
    "Text", "Button", "Input", "Label", "Title", "CheckBox", "Switch", "DatePicker",
    "TextArea", "Link", "MessageStrip", "ObjectStatus", "VBox", "HBox", "Panel",
    "Toolbar", "OverflowToolbar", "Bar", "ToolbarSpacer", "StandardListItem",
    "ColumnListItem", "Column", "Select", "Image",
  ].map((name) => `sap.m.${name}`)
);

export interface ChildrenInfo {
  aggregations: AggregationOffer[];
  /** Per aggregation TYPE, the controls it accepts - shared by the
   *  aggregations of one type (`content` and `headerContent`). */
  candidates: Record<string, ControlOffer[]>;
  /** Why nothing can be added to this chain, said on the disabled button. */
  refusal?: string;
}

/** The prefix each declared library is written with, `""` for the default
 *  namespace - the first prefix wins when one library has two. */
function prefixesOf(source: string): Map<string, string> {
  const ns = abapNsMap(source);
  const out = new Map<string, string>();
  if (ns[""] !== undefined) {
    out.set(ns[""], "");
  } else {
    out.set(DEFAULT_LIBRARY, "");
  }
  for (const [prefix, library] of Object.entries(ns)) {
    if (!out.has(library)) {
      out.set(library, prefix);
    }
  }
  return out;
}

/** The controls of the declared libraries that may stand in an aggregation
 *  of `type`: the everyday ones first, then the rest the floor allows, then
 *  the newer ones - each group alphabetical. */
export function controlsFor(
  data: Snapshot,
  type: string,
  source: string,
  floor: string | undefined
): ControlOffer[] {
  const out: ControlOffer[] = [];
  for (const [library, prefix] of prefixesOf(source)) {
    for (const local of controlsIn(data, library)) {
      const control = `${library}.${local}`;
      const info = controlInfo(data, control);
      if (
        !info ||
        // an abstract base and a framework-internal control are no child
        /Base$/.test(local) ||
        local.startsWith("_") ||
        deprecationText(info.deprecated) ||
        !assignableTo(data, control, type)
      ) {
        continue;
      }
      out.push({
        label: prefix ? `${prefix}:${local}` : local,
        control,
        since: info.since,
        tooNew: !!(floor && info.since && versionAbove(info.since, floor)),
        common: COMMON.has(control),
      });
    }
  }
  return out.sort(
    (a, b) =>
      Number(a.tooNew) - Number(b.tooNew) ||
      Number(b.common) - Number(a.common) ||
      a.label.localeCompare(b.label)
  );
}

/** The default aggregation of `control` - declared on it or inherited
 *  (HBox has FlexBox's `items`). */
function defaultAggregationOf(data: Snapshot, control: string): string | undefined {
  let current: string | undefined = control;
  for (let depth = 0; current && depth < 20; depth++) {
    const info = controlInfo(data, current);
    if (!info) {
      return undefined;
    }
    if (info.defaultAggregation) {
      return info.defaultAggregation;
    }
    current = info.parent;
  }
  return undefined;
}

/** The aggregations of `control` a child may be added to, default first. */
function aggregationsOf(data: Snapshot, control: string) {
  const defaultAggregation = defaultAggregationOf(data, control);
  return membersOf(data, control)
    .filter(
      (m) =>
        m.section === "aggregations" &&
        !m.name.startsWith("_") &&
        !INHERITED_FROM.has(m.declaredOn) &&
        !deprecationText(m.deprecated) &&
        !!m.type
    )
    .map((m) => ({ ...m, isDefault: m.name === defaultAggregation }))
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));
}

/** How many controls the chain puts in each aggregation of the element. */
function childCounts(element: ChainElement, defaultAggregation: string | undefined): Map<string, number> {
  const counts = new Map<string, number>();
  for (const child of element.children) {
    if (isAggregationName(child.name)) {
      counts.set(child.name, (counts.get(child.name) ?? 0) + child.children.length);
    } else if (defaultAggregation) {
      counts.set(defaultAggregation, (counts.get(defaultAggregation) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * What the form's "Children" section shows for the control under the
 * cursor: its aggregations with the chain's count in each, and per type the
 * controls that may be added. Undefined for an unknown control and for an
 * aggregation element (`ele( \`items\` )`), which is not a control.
 */
export function childrenInfo(
  data: Snapshot,
  source: string,
  call: ControlCall,
  floor: string | undefined
): ChildrenInfo | undefined {
  const control = call.control;
  if (!control || !controlInfo(data, control) || isAggregationName(splitName(call.label).local)) {
    return undefined;
  }
  const statement = statementOf(source, call.tokenStart);
  const read = statement ? readElement(source, statement, call.tokenStart) : undefined;
  const defaultAggregation = defaultAggregationOf(data, control);
  const counts = read ? childCounts(read.root, defaultAggregation) : new Map<string, number>();
  const aggregations: AggregationOffer[] = [];
  const candidates: Record<string, ControlOffer[]> = {};
  for (const m of aggregationsOf(data, control)) {
    const count = counts.get(m.name) ?? 0;
    aggregations.push({
      name: m.name,
      type: m.type as string,
      multiple: m.multiple !== false,
      isDefault: m.isDefault,
      count,
      full: m.multiple === false && count > 0,
      since: m.since,
      tooNew: !!(floor && m.since && versionAbove(m.since, floor)),
    });
    candidates[m.type as string] ??= controlsFor(data, m.type as string, source, floor);
  }
  return { aggregations, candidates, refusal: structureRefusal(source, call) };
}

// ---------------------------------------------------------------------------
// The edit
// ---------------------------------------------------------------------------

/** The line ending the source is written in. */
function eolOf(source: string): string {
  return /\r\n/.test(source) && !/(^|[^\r])\n/.test(source) ? "\r\n" : "\n";
}

/** The indentation of the line `offset` is on, as a column. */
function columnOf(source: string, offset: number): number {
  const start = lineStartAt(source, offset);
  return /^[ \t]*/.exec(source.slice(start))![0].length;
}

/** The line `offset` is on, without its line break. */
function lineOf(source: string, offset: number): string {
  const start = lineStartAt(source, offset);
  const end = source.indexOf("\n", start);
  return source.slice(start, end < 0 ? source.length : end).replace(/\r$/, "");
}

/** The end of the last non-blank line before the line starting at `q` - the
 *  offset of its line break (`\r` included). */
function endOfContentBefore(source: string, q: number): number {
  let lineStart = q;
  while (lineStart > 0) {
    const prev = lineStartAt(source, lineStart - 1);
    if (source.slice(prev, lineStart).trim()) {
      break;
    }
    lineStart = prev;
  }
  let p = lineStart - 1;
  if (p > 0 && source[p - 1] === "\r") {
    p--;
  }
  return p;
}

/** A line that opens with `)->` and holds one call - the house layout's
 *  chain line. */
const CHAIN_LINE = /^\s*\)\s*->\s*\w+\s*\($/;

/**
 * The new node's lines, written by the linter's chain writer inside a
 * stand-in of the container it joins - the container's attributes (one
 * stand-in, when it has any) and its last child's shape, so the blank line
 * in front of the new node and the one in front of the container's `end( )`
 * are the writer's. `withEnd` keeps the container's own `end( )` line
 * (a `tag( )` that becomes an `ele( )`).
 */
function writtenSegment(
  container: { name: string; prefix: string; hasAttrs: boolean; lastChild?: "ele" | "tag" },
  node: ChainNode,
  controlNode: ChainNode,
  column: number,
  mode: "before-end" | "at-statement-end" | "with-end"
): { lines: string[]; controlLine: number } {
  const previous: ChainNode[] =
    container.lastChild === "tag"
      ? [{ name: "P" }]
      : container.lastChild === "ele"
        ? [{ name: "P", children: [{ name: "Q" }] }]
        : [];
  const tree: ChainNode = {
    name: container.name,
    ns: container.prefix || null,
    attrs: container.hasAttrs ? [["x", "y"]] : [],
    children: [...previous, node],
  };
  const written = writeChain(tree, { indent: column, factory: "none", keepTrailingEnds: true });
  const first = written.owners.indexOf(node);
  const start = first > 0 && written.lines[first - 1] === "" ? first - 1 : first;
  const last = written.lines.length - 1; // the container's own end( )
  let lines = written.lines.slice(start, mode === "with-end" ? last + 1 : last);
  if (mode === "at-statement-end") {
    while (lines.length && lines[lines.length - 1] === "") {
      lines = lines.slice(0, -1);
    }
  }
  return { lines, controlLine: written.owners.indexOf(controlNode) - start };
}

/** The offset of the call name on line `index` of `lines`, the lines being
 *  inserted at `at` behind `lead` (the line break in front of them). */
function revealIn(lines: string[], index: number, at: number, eol: string): number {
  let offset = at + eol.length;
  for (let i = 0; i < index; i++) {
    offset += lines[i].length + eol.length;
  }
  return offset + lines[index].indexOf("->") + 2;
}

export interface ChildPlan {
  edits: SpanEdit[];
  /** Where the new control's call name stands once the edits are applied. */
  reveal: number;
}

/**
 * The edits that add `control` (library-qualified) to `aggregation` of the
 * control under the cursor - at the end of that aggregation, in the house
 * layout. Refused with a sentence for everything `structureRefusal` names,
 * an aggregation the control does not have, a control the aggregation does
 * not take or whose library the view does not declare, and a single
 * aggregation that is filled.
 */
export function addChildEdits(
  source: string,
  call: ControlCall,
  data: Snapshot,
  aggregation: string,
  control: string
): ChildPlan | Refusal {
  const info = childrenInfo(data, source, call, undefined);
  if (!info) {
    return { error: "Children can only be added to a control the metadata knows." };
  }
  if (info.refusal) {
    return { error: info.refusal };
  }
  const target = info.aggregations.find((a) => a.name === aggregation);
  if (!target) {
    return { error: `${call.label} has no aggregation \`${aggregation}\` a child can be added to.` };
  }
  if (target.full) {
    return { error: `\`${aggregation}\` holds one control, and ${call.label} has it already.` };
  }
  const offer = (info.candidates[target.type] ?? []).find((c) => c.control === control);
  if (!offer) {
    return {
      error: `\`${aggregation}\` takes ${target.type}, and ${control} is not one - or its library is not declared in the view.`,
    };
  }
  const statement = statementOf(source, call.tokenStart)!;
  const read = readElement(source, statement, call.tokenStart)!;
  const root = read.root;
  const eol = eolOf(source);
  const split = splitName(offer.label);
  const controlNode: ChainNode = { name: split.local, ns: split.prefix || null };
  const defaultAggregation = defaultAggregationOf(data, call.control as string);

  // the container the new node joins: an aggregation element written
  // already, else the control itself (default aggregation) - wrapping the
  // node in a new aggregation element otherwise
  const element = root.children.find((c) => c.kind === "ele" && c.name === aggregation);
  let container: ChainElement = root;
  let node: ChainNode = controlNode;
  if (element) {
    container = element;
  } else if (aggregation !== defaultAggregation) {
    node = { name: aggregation, ns: root.prefix || null, children: [controlNode] };
  }
  const shape = {
    name: container.name,
    prefix: container.prefix,
    hasAttrs: container.attrs.length > 0,
    lastChild: container.children[container.children.length - 1]?.kind,
  };
  const column = columnOf(source, container.call.nameStart);
  const layout = (): Refusal => ({
    error: "This chain is not written one call per line here - Format Document first, or add the child in the ABAP.",
  });

  // a leaf that gets its first child: tag( ) -> ele( ), end( ) after its block
  if (container.kind === "tag") {
    const word = source.slice(root.call.nameStart, root.call.nameStart + 3);
    const rename: SpanEdit = {
      start: root.call.nameStart,
      end: root.call.nameStart + 3,
      text: word === word.toUpperCase() ? "ELE" : "ele",
    };
    const blockLast = root.attrs[root.attrs.length - 1] ?? root.call;
    if (blockLast.close === undefined) {
      return layout();
    }
    const segment = writtenSegment(shape, node, controlNode, column, "with-end");
    const next = statement.calls.find((c) => c.open > blockLast.close!);
    if (next) {
      const nextLine = lineStartAt(source, next.nameStart);
      if (!CHAIN_LINE.test(source.slice(nextLine, next.open + 1))) {
        return layout();
      }
      const at = endOfContentBefore(source, nextLine);
      // after an end( ), a run of tag( )s opens with a blank line
      const text = eol + segment.lines.join(eol) + eol + (next.name === "tag" ? eol : "");
      return {
        edits: [rename, { start: at, end: nextLine, text }],
        reveal: revealIn(segment.lines, segment.controlLine, at, eol),
      };
    }
    const at = backOverBlanks(source, blockLast);
    if (at === undefined) {
      return layout();
    }
    return {
      edits: [rename, { start: at, end: at, text: eol + segment.lines.join(eol) }],
      reveal: revealIn(segment.lines, segment.controlLine, at, eol),
    };
  }

  // the container closes inside the statement: in front of its end( )
  if (container.end) {
    const endLine = lineStartAt(source, container.end.nameStart);
    if (!CHAIN_LINE.test(source.slice(endLine, container.end.open + 1))) {
      return layout();
    }
    const segment = writtenSegment(shape, node, controlNode, column, "before-end");
    const at = endOfContentBefore(source, endLine);
    return {
      edits: [{ start: at, end: endLine, text: eol + segment.lines.join(eol) + eol }],
      reveal: revealIn(segment.lines, segment.controlLine, at, eol),
    };
  }

  // the statement ends inside the container: at its end, after closing
  // every container the chain left open below this one
  const openAt = read.open.indexOf(container);
  if (openAt < 0) {
    return layout();
  }
  const deeper = read.open.slice(openAt + 1);
  const last = statement.calls[statement.calls.length - 1];
  const at = backOverBlanks(source, last);
  if (at === undefined) {
    return layout();
  }
  const ends: string[] = [];
  let aboveIsEnd = last.name === "end";
  for (const open of [...deeper].reverse()) {
    if (!aboveIsEnd) {
      ends.push("");
    }
    ends.push(" ".repeat(columnOf(source, open.call.nameStart)) + ")->end(");
    aboveIsEnd = true;
  }
  const segment = writtenSegment(
    deeper.length ? { ...shape, lastChild: "ele" } : shape,
    node,
    controlNode,
    column,
    "at-statement-end"
  );
  const lines = [...ends, ...segment.lines];
  return {
    edits: [{ start: at, end: at, text: eol + lines.join(eol) }],
    reveal: revealIn(lines, ends.length + segment.controlLine, at, eol),
  };
}

/**
 * Where lines go after the last call of a statement: after its last content
 * character, in front of the blanks and the `)` that close it - so the `)`
 * (and the period) end the last inserted line. Undefined when that call does
 * not open its own line, or something other than the period follows it.
 */
function backOverBlanks(source: string, last: ChainCall): number | undefined {
  if (last.close === undefined) {
    return undefined;
  }
  const line = lineOf(source, last.nameStart);
  const upToOpen = line.slice(0, last.open + 1 - lineStartAt(source, last.nameStart));
  if (!/^\s*(?:\)|[A-Za-z_][\w-]*(?:->[A-Za-z_]\w*)*)\s*->\s*\w+\s*\($/.test(upToOpen)) {
    return undefined;
  }
  const code = blankNonCode(source);
  const rest = code.slice(last.close + 1, code.indexOf(".", last.close));
  if (rest.trim()) {
    return undefined;
  }
  let at = last.close;
  while (at > last.open + 1 && /\s/.test(source[at - 1])) {
    at--;
  }
  return at;
}
