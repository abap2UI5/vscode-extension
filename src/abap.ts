import { abapStatements, blankComments, blankNonCode, declaredNames } from "./abapscan";

/*
 * ABAP source helpers.
 *
 * Everything here is a pure function over source text — no `vscode` import,
 * on purpose: these are the pieces the test suite can exercise directly, and
 * they are also the pieces that used to be one-off regexes scattered across
 * `extension.ts` and `viewcheck.ts`, where they drifted apart.
 */

/**
 * What makes a class an abap2UI5 app. The colon is what the first version of
 * this regex missed: `INTERFACES: z2ui5_if_app.` is the chained form and just
 * as common as the plain one, and F9 silently fell through to "toggle
 * breakpoint" for every class written that way. The next miss was the comma:
 * `INTERFACES: if_serializable_object, z2ui5_if_app.` lists the app interface
 * anywhere in the chain, so the whole statement is searched - `[^.]` keeps the
 * search inside ONE statement, which only works over blanked source where a
 * period in a literal or comment is already gone.
 */
export const APP_INTERFACE_RE = /\binterfaces\b[^.]*?\bz2ui5_if_app\b/i;

/** True when the source ITSELF writes `INTERFACES z2ui5_if_app`. */
export function isAppClass(source: string): boolean {
  return APP_INTERFACE_RE.test(blankNonCode(source));
}

/**
 * The superclass a class definition names, upper-cased, or undefined for a
 * root class.
 *
 * Read out of the `CLASS … DEFINITION …` statement only - `INHERITING FROM`
 * may not be looked for in the whole file, where a comment or a second class
 * in the same include would answer for the first one. Comments are blanked
 * first for the same reason.
 */
export function superclassOf(source: string): string | undefined {
  const def = classDefinitionIn(blankNonCode(source));
  return def
    ? /\binheriting\s+from\s+([\w/]+)/i.exec(def.statement)?.[1].toUpperCase()
    : undefined;
}

/**
 * Whether a class is an abap2UI5 app, INCLUDING one that inherits the
 * interface from a superclass.
 *
 * A shared base class carrying `INTERFACES z2ui5_if_app` and the lifecycle
 * methods, with each app redefining them, is a common way to keep a team's
 * apps uniform - and to the editor those apps looked like ordinary classes:
 * F9, the CodeLens, the apps tree and the navigation map all went quiet
 * (abap2UI5/vscode-extension#81).
 *
 * `sourceOf` answers with the source of a class by upper-cased name, or
 * undefined when this window cannot see it - which is the normal case for a
 * base class that lives in another package. Then the answer is "not an app",
 * the same as before, rather than a guess.
 */
export function isAppClassDeep(
  source: string,
  sourceOf: (className: string) => string | undefined,
  maxDepth = 16
): boolean {
  let text: string | undefined = source;
  const seen = new Set<string>();
  for (let depth = 0; depth <= maxDepth && text !== undefined; depth++) {
    if (isAppClass(text)) {
      return true;
    }
    const parent = superclassOf(text);
    // a cycle is not legal ABAP, but a half-written buffer is not legal ABAP
    // either and must not hang the editor
    if (!parent || seen.has(parent)) {
      return false;
    }
    seen.add(parent);
    text = sourceOf(parent);
  }
  return false;
}

/**
 * What the app-class index remembers about one class: everything
 * `isAppInfoDeep` needs and nothing more. It used to keep the full source
 * text per class - megabytes across a big workspace - although the only two
 * questions ever asked of an indexed class are "does it write the interface"
 * and "what does it inherit from".
 */
export interface AppClassInfo {
  isApp: boolean;
  /** Upper-cased, or undefined for a root class. */
  superclass?: string;
}

/** The index entry for one source - both answers derived once, at indexing
 *  time, instead of re-derived from stored text on every lookup. */
export function appClassInfoOf(source: string): AppClassInfo {
  return { isApp: isAppClass(source), superclass: superclassOf(source) };
}

/**
 * `isAppClassDeep` over an index of {@link AppClassInfo} instead of source
 * texts: the class in front of us is still judged from its source (it is the
 * one text the caller holds anyway), and every hop up the inheritance chain
 * reads the two remembered answers. Same guards - an unknown parent is "not
 * an app", never a guess, and a cycle in a half-written buffer terminates.
 */
export function isAppInfoDeep(
  source: string,
  infoOf: (className: string) => AppClassInfo | undefined,
  maxDepth = 16
): boolean {
  if (isAppClass(source)) {
    return true;
  }
  let parent = superclassOf(source);
  const seen = new Set<string>();
  for (let depth = 0; depth < maxDepth && parent !== undefined; depth++) {
    if (seen.has(parent)) {
      return false;
    }
    seen.add(parent);
    const info = infoOf(parent);
    if (!info) {
      return false;
    }
    if (info.isApp) {
      return true;
    }
    parent = info.superclass;
  }
  return false;
}

/**
 * The generic builder, the only one the linter reconstructs views from.
 * `z2ui5_cl_xml_view` — the typed builder — is on its way out of abap2UI5 and
 * deliberately not checked.
 */
export const BUILDER_FACTORY_RE = /z2ui5_cl_ui5_view_builder\s*=>\s*factory/i;

/** True when the source builds its view with the generic builder. */
export function usesBuilder(source: string): boolean {
  return BUILDER_FACTORY_RE.test(source);
}

/*
 * The class name, upper-cased — what the launch URL's `{class}` is replaced
 * with. Anchored at the start of a line (leading whitespace allowed) so that
 * a `CLASS … DEFINITION` quoted inside a comment does not win over the real
 * one: both ABAP comment forms (`*` in column 1 and a leading `"`) put a
 * character other than whitespace in front of the keyword.
 */
const CLASS_DEF_RE = /^[ \t]*class\s+(\S+)\s+definition\b/gim;

/**
 * The first class the source actually DEFINES. A `CLASS lcl_x DEFINITION
 * DEFERRED.` in front of the real definition is only an announcement - taking
 * it for the definition returned the wrong class name and, worse, no
 * superclass at all, so an app inheriting the interface behind such a line
 * went unrecognised. `CLASS zcl_x DEFINITION LOCAL FRIENDS ltcl_test.` - the
 * standard opening of a test include - is no definition either: read as one,
 * the include claimed the class's own name, and opening it replaced the real
 * class in the app index (an app inheriting from it lost F9 and its lens).
 *
 * Takes the BLANKED source (`blankNonCode`): a `CLASS x DEFINITION.` at the
 * start of a line inside a multi-line string template - an app that generates
 * ABAP - is text, and read raw it won over the real definition further down.
 * Blanking keeps every offset, and a real definition is code, so its name
 * survives untouched.
 */
function classDefinitionIn(
  code: string
): { name: string; index: number; statement: string } | undefined {
  for (const m of code.matchAll(CLASS_DEF_RE)) {
    const dot = code.indexOf(".", m.index);
    const statement = code.slice(m.index, dot < 0 ? code.length : dot);
    if (/\bdeferred\b|\blocal\s+friends\b/i.test(statement)) {
      continue;
    }
    return { name: m[1], index: m.index, statement };
  }
  return undefined;
}

/** Class name from the source, falling back to the file name. Upper case. */
export function classNameOf(source: string, fileName: string): string {
  const def = classDefinitionIn(blankNonCode(source));
  if (def) {
    return def.name.toUpperCase();
  }
  const base = fileName.replace(/^.*[\\/]/, "");
  return base
    .replace(/\.clas\.abap$/i, "")
    .replace(/\.abap$/i, "")
    .toUpperCase();
}

/**
 * Character offset of the class definition, for the CodeLens anchor. Returns
 * 0 when the source has none, so the lens still lands somewhere sensible.
 */
export function classDefinitionOffset(source: string): number {
  return classDefinitionIn(blankNonCode(source))?.index ?? 0;
}

/**
 * Where a binding path is declared in the class - the target of Go to
 * Definition on `{/MT_TRAVELS/STATUS}`.
 *
 * Deliberately shallow: a path with more than one segment looks for the
 * LAST segment as a field inside a `TYPES BEGIN OF … END OF` block (that
 * is where the row fields live) - the block the root variable's declaration
 * names first, then any - and falls back to, or starts with for a single
 * segment, the root variable's own declaration. Following
 * the type chain precisely is the linter's business; for the jump, the
 * declaration line of the name under the cursor is what helps.
 */
export function declarationSpan(
  source: string,
  path: string
): { start: number; end: number } | undefined {
  const segments = path.split("/").filter(Boolean);
  if (!segments.length) {
    return undefined;
  }
  const escape = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // over blanked comments, so a commented-out declaration (`" DATA mv_x TYPE
  // string - the old spot`) is not where the jump lands - same offsets, so
  // every index found here still points into the source
  const code = blankComments(source);

  const declaration = attributeDeclaration(source, segments[0]);
  if (segments.length > 1) {
    const field = segments[segments.length - 1];
    const fieldRe = new RegExp(`\\b(${escape(field)})\\s+TYPE\\b`, "i");
    // `TYPE ty_s_row`, or `TYPE ty_t_rows` and that one's `TABLE OF ty_s_row`
    const named = wordsIn(declaration?.clause);
    for (const m of code.matchAll(/\b(\w+)\s+TYPE\s+([^.,]*\bTABLE\s+OF\s+\w+)/gi)) {
      if (named.has(m[1].toUpperCase())) {
        wordsIn(m[2]).forEach((word) => named.add(word));
      }
    }
    let first: { start: number; end: number } | undefined;
    // both block shapes: the chained `BEGIN OF x, … END OF x` and the
    // statement-per-line `TYPES BEGIN OF x. TYPES f TYPE …. TYPES END OF x.`
    for (const block of code.matchAll(/(BEGIN\s+OF\s+(\w+))([\s\S]*?)END\s+OF/gi)) {
      const m = fieldRe.exec(block[3]);
      if (!m) {
        continue;
      }
      const start = block.index + block[1].length + m.index;
      const span = { start, end: start + field.length };
      if (named.has(block[2].toUpperCase())) {
        return span;
      }
      first ??= span;
    }
    if (first) {
      return first;
    }
  }
  if (declaration) {
    return { start: declaration.start, end: declaration.end };
  }
  const root = segments[0];
  const m = new RegExp(`\\b(${escape(root)})\\s+TYPE\\b`, "i").exec(code);
  return m ? { start: m.index, end: m.index + root.length } : undefined;
}

function wordsIn(text = ""): Set<string> {
  return new Set([...text.matchAll(/\w+/g)].map((m) => m[0].toUpperCase()));
}

/** Where the source declares the attribute `name`, and the clause behind it -
 *  not a field of a structure, which may well be called the same and usually
 *  stands further up. */
function attributeDeclaration(
  source: string,
  name: string
): { start: number; end: number; clause: string } | undefined {
  for (const statement of abapStatements(source)) {
    if (!/\bDATA\b|\bCONSTANTS\b/i.test(statement.text)) {
      continue;
    }
    const code = blankNonCode(statement.text);
    if (/^\s*TYPES\b/i.test(code)) {
      continue;
    }
    for (const declared of declaredNames(statement.text)) {
      if (!declared.component && declared.name.toUpperCase() === name.toUpperCase()) {
        const end = declared.at + declared.name.length;
        return {
          start: statement.start + declared.at,
          end: statement.start + end,
          clause: code.slice(end).split(",")[0],
        };
      }
    }
  }
  return undefined;
}

/**
 * Every METHOD implementation in the source, with the offset of its name -
 * what the workspace symbol search and "go to method" navigate to. ABAP
 * method names may carry `~` (interface implementations) and `/` (namespaced
 * interfaces), so the name class is wider than `\w`.
 */
export function methodImplementations(
  source: string
): Array<{ name: string; start: number; end: number }> {
  const out: Array<{ name: string; start: number; end: number }> = [];
  // over blanked source: a line-start `METHOD x.` inside a multi-line string
  // template (an app generating ABAP) is text, not a method - reading it raw
  // handed Ctrl+T a phantom symbol. Offsets are preserved, and a real METHOD
  // line is code, so its name survives the blanking untouched.
  const code = blankNonCode(source);
  for (const m of code.matchAll(/^([ \t]*METHOD\s+)([\w~/]+)\s*[.\n]/gim)) {
    // counted past the keyword, never searched for: `method meth.` (or
    // `method e.`) found the name INSIDE the lower-case keyword, and F12 and
    // Ctrl+T landed on `method` instead of the method's name
    const start = m.index + m[1].length;
    out.push({ name: m[2], start, end: start + m[2].length });
  }
  return out;
}

/**
 * Whether a call written as `<before>name( )` can be one of THIS class's own
 * methods - `before` being the line text in front of the name. A bare call
 * and one on `me->` are; a call on any other receiver (`client->`, `super->`,
 * `zcl_x=>`, the result of another call) is somebody else's method, however
 * the name reads. F12 used to look at the name alone, and every gallery
 * template declares a `view_display` of its own - so on
 * `client->view_display( )` it jumped to the class's method of that name.
 */
export function isOwnMethodCall(before: string): boolean {
  const selector = /([\w~/)]+)?\s*(?:->|=>)\s*$/.exec(before);
  if (!selector) {
    return true;
  }
  return selector[1]?.toLowerCase() === "me";
}

/**
 * Document schemes whose ABAP is a COPY of a class, not the class: the
 * revision side of a `git:` diff, GitLens' and the pull-request extensions'
 * read-only views, an output channel echoing source. Their language id is
 * `abap` all the same, so they used to enter the source scan (deduplicated by
 * uri only) as a second class of the same name - a duplicate row in the apps
 * tree, and an old revision that could override the class's index entry.
 *
 * A DENY list, deliberately: `adt:`, `abapfs:`, `untitled:` and whatever
 * scheme the next ADT client chooses must keep working without a change here.
 */
const SHADOW_SCHEMES = new Set([
  "git",
  "gitlens",
  "gitlens-git",
  "pr",
  "review",
  "output",
  "vscode-userdata",
  "search-editor",
  "debug",
]);

/** Whether a document under this scheme only shows a COPY of a file (see
 *  `SHADOW_SCHEMES`) - nothing to index, check or fix. */
export function isShadowScheme(scheme: string): boolean {
  return SHADOW_SCHEMES.has(scheme.toLowerCase());
}

/** Whether a document is ABAP source this window should know about - by
 *  language id first, because an ADT document's path may carry no extension
 *  worth testing; never for a scheme that only shows a copy of a class. */
export function isAbapSourceDocument(doc: {
  languageId: string;
  scheme: string;
  path: string;
}): boolean {
  if (SHADOW_SCHEMES.has(doc.scheme.toLowerCase())) {
    return false;
  }
  return doc.languageId === "abap" || /\.abap$/i.test(doc.path);
}

/**
 * Whether a path is one of a class's abapGit INCLUDES (`zcl_x.clas.
 * testclasses.abap`, `.locals_def.`, `.locals_imp.`, `.macros.`) rather than
 * the class. What an include defines is local to its class: a test double
 * writing `INTERFACES z2ui5_if_app` is no app a system can launch, and the
 * class lists must not take it for one while the include is open.
 */
export function isClassInclude(path: string): boolean {
  return /\.clas\.(?:testclasses|locals_def|locals_imp|macros)\.abap$/i.test(path);
}

/**
 * Tokens in a runtime error message worth looking up in the class: binding
 * paths (`/MT_TRAVELS/STATUS`) and quoted names - the pieces UI5 error texts
 * carry that also appear verbatim in the source. Longest first, so the most
 * specific token is tried before its fragments; de-duplicated.
 */
export function errorTokens(message: string): string[] {
  const out = new Set<string>();
  for (const m of message.matchAll(/\/[A-Z0-9_]{2,}(?:\/[A-Z0-9_]+)*/g)) {
    out.add(m[0]);
  }
  for (const m of message.matchAll(/['"]([^'"\n]{3,60})['"]/g)) {
    out.add(m[1]);
  }
  return [...out].sort((a, b) => b.length - a.length);
}

/** VS Code can reopen the bundled example through vscode-userdata because
 * it lives in extension storage. It is the editable original, not a copy. */
export function isStoredExample(uri: { scheme: string; path: string }): boolean {
  return uri.scheme === "vscode-userdata" &&
    /\/globalStorage\/abap2ui5\.abap2ui5\/example\/zcl_a2ui5_demo\.clas\.abap$/i.test(uri.path);
}
