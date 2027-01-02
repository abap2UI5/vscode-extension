/*
 * The z2ui5_if_client method reference - the knowledge behind the `client->`
 * hover and completion.
 *
 * The UI5 controls have the bundled metadata snapshot; the abap2UI5 client
 * API itself (`_bind`, `_event`, `view_display`, the popup family - the
 * methods every app calls) had nothing, so the one thing the linter could
 * only report AFTER the fact (popover_display takes xml, not val) is now
 * offered BEFORE it: signature and ABAP Doc, parsed from the interface
 * source by scripts/generate-client-api.mjs and shipped as JSON next to the
 * bundle.
 *
 * `vscode`-free: pure lookups over the bundled data, so the test suite can
 * drive the cursor logic without an editor.
 */

import * as fs from "fs";
import * as path from "path";

export interface ClientMethod {
  name: string;
  signature: string;
  doc: string;
  /** Set when the interface's own abapdoc declares the method obsolete -
   *  completion strikes it through and sorts it last. */
  obsolete?: boolean;
}

/*
 * The reference ships NEXT to the bundle (`dist/client-api.json`, copied
 * there by `esbuild.js` like `properties.json`) and is read on the first
 * `client->` completion or hover, not at activation - as an imported JSON
 * module it was 59 KB of the bundle parsed by every window. Same pattern as
 * `snapshot.ts`: the desktop reads the file beside `__dirname`, the web
 * entry hands the text in through `setClientApiText` (there is no `fs` in a
 * browser host), and a file that cannot be read is an empty reference, with
 * the reason in `clientApiError`.
 */
const FILE = path.join(__dirname, "client-api.json");

let methods: ClientMethod[] | undefined;
let byName: Map<string, ClientMethod> | undefined;
let failure: string | undefined;

function adopt(raw: string): void {
  const parsed = JSON.parse(raw) as { methods?: unknown };
  if (!Array.isArray(parsed.methods)) {
    throw new Error("client-api.json carries no methods array");
  }
  methods = parsed.methods as ClientMethod[];
  byName = new Map(methods.map((m) => [m.name.toLowerCase(), m]));
  failure = undefined;
}

/** Web build only: the reference arrives as text, read through
 *  `vscode.workspace.fs`. */
export function setClientApiText(raw: string): void {
  try {
    adopt(raw);
  } catch (err) {
    failure = err instanceof Error ? err.message : String(err);
    methods = [];
    byName = new Map();
  }
}

function loaded(): ClientMethod[] {
  if (methods === undefined) {
    try {
      adopt(fs.readFileSync(FILE, "utf8"));
    } catch (err) {
      failure = err instanceof Error ? err.message : String(err);
      methods = [];
      byName = new Map();
    }
  }
  return methods as ClientMethod[];
}

/** Why the reference is empty, or undefined when it loaded. */
export function clientApiError(): string | undefined {
  loaded();
  return failure;
}

export function clientMethods(): ClientMethod[] {
  return loaded();
}

export function clientMethod(name: string): ClientMethod | undefined {
  loaded();
  return byName?.get(name.toLowerCase());
}

/*
 * `client` must stand as its own word: `lo_http_client->execute( )` calls some
 * other client entirely, and offering the z2ui5 API on it would mislead.
 * `me->client->x` still counts - the `>` in front of `client` is not a word
 * character. Spelled as an alternation rather than a lookbehind so the web
 * bundle does not depend on regex lookbehind support.
 */

/** The method name with its span when the cursor sits on `client-><name>`
 *  (anywhere within the name), undefined otherwise. */
export function clientCallSpanAt(
  line: string,
  character: number
): { name: string; start: number; end: number } | undefined {
  const re = /(?:^|[^\w])client->(\w+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    const start = m.index + m[0].length - m[1].length;
    const end = start + m[1].length;
    if (character >= start && character <= end) {
      return { name: m[1], start, end };
    }
  }
  return undefined;
}

/** The method name when the cursor sits on `client-><name>` (anywhere within
 *  the name), undefined otherwise. `me->client->x` counts too. */
export function clientCallAt(line: string, character: number): string | undefined {
  return clientCallSpanAt(line, character)?.name;
}

/** True when the cursor is completing a `client->` member (right after the
 *  arrow, or inside the partial name being typed). */
export function isClientCompletion(lineUpToCursor: string): boolean {
  return /(?:^|[^\w])client->\w*$/i.test(lineUpToCursor);
}

/** The first line of the signature, for the completion detail column. */
export function signatureHead(method: ClientMethod): string {
  return method.signature.split("\n")[0].replace(/\s+/g, " ").trim();
}

/** The parameter a signature line declares: `name TYPE …`, or `VALUE(name)
 *  TYPE …` for one passed by value. */
const PARAMETER_LINE = /^\s+(?:VALUE\(\s*(\w+)\s*\)|(\w+))\s+TYPE\b/i;

/** The parameters of a method in signature order, each with the line that
 *  declares it. `RETURNING` ends the list - the result is not a parameter to
 *  fill. An IMPORTING one passed by value is: `nav_app_leave` takes
 *  `VALUE(app)`, and leaving it out had signature help name `event` first. */
export function signatureParameterLines(
  method: ClientMethod
): Array<{ name: string; declaration: string }> {
  const out: Array<{ name: string; declaration: string }> = [];
  for (const line of method.signature.split("\n")) {
    if (/^\s*RETURNING\b/i.test(line)) {
      break;
    }
    const m = PARAMETER_LINE.exec(line);
    if (m) {
      out.push({ name: m[1] ?? m[2], declaration: line.trim() });
    }
  }
  return out;
}

/** The parameter names of a method, in signature order. */
export function signatureParameters(method: ClientMethod): string[] {
  return signatureParameterLines(method).map((parameter) => parameter.name);
}

/**
 * The client call whose argument list is OPEN at the end of the line prefix,
 * with the parameter being written (`val` in `client->_event( val = ‸`).
 * Undefined when the innermost open parenthesis is not a `client->` call -
 * signature help inside some other call's arguments would mislead.
 *
 * The prefix should have literals and comments blanked (`blankNonCode`), so
 * an `=` inside a string does not pass for a parameter assignment.
 */
export function clientSignatureContext(
  lineUpToCursor: string
): { method: ClientMethod; parameter?: string } | undefined {
  let depth = 0;
  // the call's OWN argument text: a `name = …` or a comparison inside nested
  // parentheses (`s_ctrl = VALUE #( a = b ) ‸`) names no parameter of it
  let own = "";
  for (let i = lineUpToCursor.length - 1; i >= 0; i--) {
    const c = lineUpToCursor[i];
    if (c === ")") {
      depth++;
    } else if (c === "(") {
      if (depth === 0) {
        const m = /(?:^|[^\w])client->(\w+)\s*$/i.exec(
          lineUpToCursor.slice(0, i)
        );
        const method = m && clientMethod(m[1]);
        if (!method) {
          return undefined;
        }
        // the `=` of `zcl_pop=>factory( )` assigns nothing
        const named = /(\w+)\s*=(?!>)(?:[^=]|=>)*$/.exec(own);
        return { method, parameter: named?.[1].toLowerCase() };
      }
      depth--;
    } else if (depth === 0) {
      own = c + own;
    }
  }
  return undefined;
}

/** The published Client API reference - the docs site's page generated from
 *  the same interface this bundled JSON is parsed from
 *  (docs/scripts/generate-api-reference.mjs). */
export const API_REFERENCE_PAGE =
  "https://abap2ui5.github.io/docs/resources/api.html";

/** The reference page's anchor for one method, or undefined when none can be
 *  derived.
 *
 *  The docs generator writes each method as a `` ### `name` `` heading and
 *  VitePress slugs it with its default slugify: the heading's text content
 *  (the bare name - backticks and the obsolete badge are not part of it),
 *  runs of separator characters (underscore included) collapsed to one
 *  hyphen, leading and trailing separators trimmed, a leading digit guarded
 *  with `_`, all lowercased. Method names are ABAP identifiers
 *  ([A-Za-z0-9_]), for which this is exactly the rule below - so
 *  `view_display` -> `view-display`, `_bind_edit` -> `bind-edit`,
 *  `nest2_view_display` -> `nest2-view-display`, as the deployed page
 *  writes them. */
export function apiReferenceAnchor(name: string): string | undefined {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/^(\d)/, "_$1");
  return slug === "" ? undefined : slug;
}

/** The reference URL for one method: deep-linked to its heading when an
 *  anchor is derivable, the top of the page otherwise. */
export function apiReferenceUrl(name: string): string {
  const anchor = apiReferenceAnchor(name);
  return anchor === undefined
    ? API_REFERENCE_PAGE
    : `${API_REFERENCE_PAGE}#${anchor}`;
}
