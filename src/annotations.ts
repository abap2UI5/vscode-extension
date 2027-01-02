import type { ViewNode } from "@abap2ui5/linter/reconstruct";

/*
 * annotations - what the editor can say ABOUT a line without being asked.
 *
 * Two things, one mechanism. Both are patterns borrowed from ecosystems where
 * they became the feature nobody gives up again:
 *
 *   - the UI5 `@since` of the control or member being written, next to it
 *     (Version Lens, which puts the current version behind a dependency). The
 *     abap2UI5 question is permanent - "does my system have this yet?" - and
 *     the answer is already in the bundled metadata, but today it only arrives
 *     as a finding once the floor is crossed.
 *
 *   - what a PUBLIC attribute costs per roundtrip (Import Cost, which puts the
 *     bundle size behind an import). abap2UI5 serializes every PUBLIC
 *     attribute into the model on EVERY roundtrip, which is the kind of thing
 *     one knows and still forgets.
 *
 * `vscode`-free: deciding what a line deserves is string and metadata work,
 * and the decorations around it are plumbing.
 */

import { abapStatements, blankNonCode, declaredNames } from "./abapscan";
import { formatBytes } from "./traffic";

export interface Annotation {
  /** Character offset the annotation belongs to - the caller turns it into a
   *  line and hangs the text off its end. */
  offset: number;
  /** The short text shown after the line. */
  text: string;
  /** Worth a warning colour: a version above the floor, a cost worth seeing. */
  warn?: boolean;
  /** The longer form, for the hover. */
  tooltip?: string;
}

/**
 * Compare two UI5 versions. `1.71` < `1.120` - the reason this cannot be a
 * string or a float comparison, and the mistake that would make every control
 * introduced in a three-digit minor look ancient.
 */
export function versionAbove(version: string, floor: string): boolean {
  const parts = (v: string) => v.split(".").map((p) => Number(p) || 0);
  const [a, b] = [parts(version), parts(floor)];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const left = a[i] ?? 0;
    const right = b[i] ?? 0;
    if (left !== right) {
      return left > right;
    }
  }
  return false;
}

/** What the metadata knows about when something arrived. Injected, so the
 *  decision stays testable without loading a 4 MB snapshot. */
export interface SinceLookup {
  control(control: string): string | undefined;
  member(control: string, member: string): string | undefined;
}

/** The namespaces a node resolves against: one map for a whole class (the
 *  builder writes them all on the root), or a function answering per node -
 *  a raw XML view scopes them per element (`xmlNamespaceScopes`). */
export type NamespaceScope = Record<string, string> | ((node: ViewNode) => Record<string, string>);

/** `f:Card` + the namespaces in scope -> `sap.f.Card`. An UNDECLARED
 *  prefix resolves to nothing - falling back to the default namespace
 *  qualified `x:Card` as a sap.m control and annotated it with that
 *  control's version. */
function qualify(node: ViewNode, scope: NamespaceScope): string | undefined {
  if (!node.name) {
    return undefined;
  }
  const ns = typeof scope === "function" ? scope(node) : scope;
  const library = node.ns ? ns[node.ns] : ns[""];
  return library ? `${library}.${node.name}` : undefined;
}

/**
 * The namespaces in scope at every node of a tree `parseXml( )` read out of
 * a raw view or fragment - an element's own `xmlns` attributes over its
 * parent's, the way XML scopes them (and the linter's property gate resolves
 * its controls). The document's top-level elements share one scope, as the
 * linter keeps it for a second root. An unknown node answers the empty map.
 */
export function xmlNamespaceScopes(root: ViewNode): (node: ViewNode) => Record<string, string> {
  const scopes = new Map<ViewNode, Record<string, string>>();
  const own = (node: ViewNode): Record<string, string> => {
    const map: Record<string, string> = {};
    for (const [name, value] of node.attrs) {
      const m = /^xmlns(?::([\w.-]+))?$/.exec(name);
      if (m) {
        map[m[1] ?? ""] = String(value);
      }
    }
    return map;
  };
  const walk = (node: ViewNode, outer: Record<string, string>): void => {
    let scope = outer;
    if (node.name !== null) {
      const declared = own(node);
      if (Object.keys(declared).length) {
        scope = { ...outer, ...declared };
      }
    } else {
      const top: Record<string, string> = {};
      for (const child of node.children) {
        if (child.name !== null) {
          Object.assign(top, own(child));
        }
      }
      scope = { ...outer, ...top };
    }
    scopes.set(node, scope);
    for (const child of node.children) {
      walk(child, scope);
    }
  };
  walk(root, {});
  return (node) => scopes.get(node) ?? {};
}

/**
 * The `@since` of every control and every attribute a view writes.
 *
 * Only where the metadata HAS a version: a control declared in no release we
 * know about gets no annotation rather than a guess, and an aggregation the
 * snapshot does not model is silently skipped - the property gate is what
 * reports those, and saying it twice in two ways would be noise.
 */
export function sinceAnnotations(
  nodes: readonly ViewNode[],
  ns: NamespaceScope,
  floor: string,
  lookup: SinceLookup
): Annotation[] {
  const out: Annotation[] = [];
  const walk = (node: ViewNode) => {
    const control = qualify(node, ns);
    if (control && node.offset !== undefined) {
      const since = lookup.control(control);
      if (since) {
        out.push({
          offset: node.offset,
          text: since,
          warn: versionAbove(since, floor),
          tooltip: `${control} is available from UI5 ${since} (your floor is ${floor})`,
        });
      }
    }
    if (control) {
      for (const attr of node.attrs) {
        const [name, , offset] = attr as [string, string, number | undefined];
        if (offset === undefined) {
          continue;
        }
        const since = lookup.member(control, name);
        if (!since) {
          continue;
        }
        out.push({
          offset,
          text: since,
          warn: versionAbove(since, floor),
          tooltip: `${control} ${name} is available from UI5 ${since} (your floor is ${floor})`,
        });
      }
    }
    node.children.forEach(walk);
  };
  nodes.forEach(walk);
  return out.sort((a, b) => a.offset - b.offset);
}

/**
 * A deprecation next to every control and attribute the metadata deprecates.
 *
 * Same mechanism, sharper message: `@since` answers "does my system have this
 * yet?", this one answers "should I still be writing this at all?". The
 * lookup hands back the deprecation as one line (the metadata's own wording),
 * or undefined for anything current - so, like `@since`, nothing is guessed.
 */
export function deprecationAnnotations(
  nodes: readonly ViewNode[],
  ns: NamespaceScope,
  lookup: SinceLookup
): Annotation[] {
  const out: Annotation[] = [];
  const walk = (node: ViewNode) => {
    const control = qualify(node, ns);
    if (control && node.offset !== undefined) {
      const text = lookup.control(control);
      if (text) {
        out.push({
          offset: node.offset,
          text: "deprecated",
          warn: true,
          tooltip: `${control}: ${text}`,
        });
      }
    }
    if (control) {
      for (const attr of node.attrs) {
        const [name, , offset] = attr as [string, string, number | undefined];
        if (offset === undefined) {
          continue;
        }
        const text = lookup.member(control, name);
        if (!text) {
          continue;
        }
        out.push({
          offset,
          text: "deprecated",
          warn: true,
          tooltip: `${control} ${name}: ${text}`,
        });
      }
    }
    node.children.forEach(walk);
  };
  nodes.forEach(walk);
  return out.sort((a, b) => a.offset - b.offset);
}

// ---------------------------------------------------------------------------
// What a PUBLIC attribute costs per roundtrip
// ---------------------------------------------------------------------------

/** A declaration in the class's PUBLIC SECTION, with where its name stands. */
interface PublicAttribute {
  name: string;
  offset: number;
}

/**
 * The attributes the class ships. Only the PUBLIC section, because that is
 * exactly what abap2UI5 serializes - a protected attribute costs nothing per
 * roundtrip and would be a lie to annotate.
 */
export function publicAttributes(source: string): PublicAttribute[] {
  // `[^\S\r\n]*`, not `\s*` - see `bindableAttributes` (contextevents.ts)
  const start = /^[^\S\r\n]*PUBLIC\s+SECTION\s*\./im.exec(source);
  if (!start) {
    return [];
  }
  const from = start.index + start[0].length;
  const rest = source.slice(from);
  const end = /^[^\S\r\n]*(?:PROTECTED\s+SECTION|PRIVATE\s+SECTION)\s*\.|^[^\S\r\n]*ENDCLASS\s*\./im.exec(rest);
  const section = rest.slice(0, end ? end.index : rest.length);
  const out: PublicAttribute[] = [];
  /*
   * Statement by statement, not line by line. A declaration comes in two
   * shapes - `DATA a TYPE x.` and the chained `DATA: a TYPE x,\n b TYPE y.` -
   * and in the chained one every entry after the first begins on a line that
   * says nothing about being a declaration. A per-line regex finds the first
   * and silently drops the rest.
   */
  for (const statement of statements(section)) {
    // instance DATA only, the rule `bindableAttributes` follows: a
    // CLASS-DATA is not part of the instance and a reference is not
    // serialized at all, so neither travels - labelling them as shipped
    // every roundtrip was the lie this annotation exists to avoid
    const text = blankNonCode(statement.text);
    if (!/^\s*DATA\b/i.test(text)) {
      continue;
    }
    // the names the statement DECLARES, not every word in it that is followed
    // by TYPE: a commented-out chain entry (`" old: mv_b TYPE string`) is
    // still part of the statement's text, and used to be annotated as if it
    // were an attribute the class ships. Components of a `BEGIN OF` block are
    // declared names but not attributes - the structure is what is shipped.
    for (const declared of declaredNames(statement.text)) {
      if (declared.component) {
        continue;
      }
      // the entry's own clause: up to the comma of a chained declaration
      const comma = text.indexOf(",", declared.at);
      if (/\bREF\s+TO\b/i.test(text.slice(declared.at, comma < 0 ? text.length : comma))) {
        continue;
      }
      out.push({
        name: declared.name,
        offset: from + statement.start + declared.at,
      });
    }
  }
  return out;
}

/** ABAP statements of a source fragment - see `abapStatements`. This used to
 *  track literals but not comments, so a `" done.` ended a statement that was
 *  still running and an `mv_b TYPE` inside a commented-out chain entry was
 *  read as a declaration and annotated. */
const statements = abapStatements;

/**
 * What each PUBLIC attribute adds to a roundtrip.
 *
 * The number comes from the model the picture would render with - the class's
 * own literal seeds, or the mock file when there is one - so it is measured
 * rather than guessed, and the label says which. Where the model knows
 * nothing (a table a SELECT fills at runtime), the annotation still says the
 * attribute IS shipped, because that is the fact worth seeing; inventing a
 * size for it would be worse than saying nothing.
 */
export function costAnnotations(
  source: string,
  model: Record<string, unknown>,
  fromMock: boolean
): Annotation[] {
  return publicAttributes(source).map(({ name, offset }) => {
    const value = model[name.toUpperCase()];
    if (value === undefined || value === null || value === "") {
      return {
        offset,
        text: "sent every roundtrip",
        tooltip:
          `${name.toUpperCase()} is PUBLIC, so abap2UI5 serializes it into the model on ` +
          "every roundtrip. Its size here is unknown - the derived model has no data for it.",
      };
    }
    const bytes = Buffer.byteLength(JSON.stringify(value), "utf8");
    return {
      offset,
      text: `${formatBytes(bytes)} / roundtrip`,
      // a model measured in KB is worth a second look: it travels in both
      // directions on every single event
      warn: bytes >= 2048,
      tooltip:
        `${name.toUpperCase()} is PUBLIC, so it is serialized into the model on every ` +
        `roundtrip - ${bytes} bytes as ${fromMock ? "the mock file" : "the class's own seeds"} ` +
        "fill it here.",
    };
  });
}

/** The slice of a `vscode.DecorationOptions` the signature reads - the
 *  range, the text after the line and the hover; `hoverMessage` is a string
 *  or a `MarkdownString` (`{ value }`). */
export interface PaintedDecoration {
  range: {
    start: { line: number; character: number };
    end: { line: number; character: number };
  };
  hoverMessage?: string | { value: string } | ReadonlyArray<string | { value: string }>;
  renderOptions?: { after?: { contentText?: string } };
}

/**
 * One string that identifies what a decoration list would paint, so a paint
 * whose result is what the editor already shows can skip `setDecorations`
 * (a host roundtrip per style, four per editor). The inline pass runs twice
 * per typing pause: 300 ms after the keystroke, and again when the live
 * check's diagnostics land ~400 ms after it - and the second paint almost
 * always re-sent the identical four lists.
 */
export function decorationSignature(list: readonly PaintedDecoration[]): string {
  const hover = (h: PaintedDecoration["hoverMessage"]): string => {
    if (h === undefined) {
      return "";
    }
    if (typeof h === "string") {
      return h;
    }
    if (Array.isArray(h)) {
      return (h as ReadonlyArray<string | { value: string }>).map(hover).join("\u0001");
    }
    return (h as { value: string }).value;
  };
  return list
    .map(
      (d) =>
        `${d.range.start.line}:${d.range.start.character}-${d.range.end.line}:${d.range.end.character}` +
        `\u0002${d.renderOptions?.after?.contentText ?? ""}\u0002${hover(d.hoverMessage)}`
    )
    .join("\u0003");
}
