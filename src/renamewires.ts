/*
 * renamewires - what an id and what a bound attribute are called, everywhere
 * the class says it.
 *
 * abap2UI5 wires two halves of an app together with strings. A control gets
 * `a( n = `id` v = `TABLE` )` in the view; ABAP addresses it as a literal in a
 * CONTROL_BY_ID / SET_FOCUS / SCROLL_TO / SCROLL_INTO_VIEW /
 * KEYBOARD_SET_MODE wire, or as `popover_display( by_id = `TABLE` )`. An
 * attribute is `DATA mv_title` in the class and `{/MV_TITLE}` in the view.
 *
 * Neither half is a symbol any ABAP tooling can follow: to the compiler the
 * string is a string. So renaming an id today means grep, and forgetting one
 * end produces the defect the linter has a rule for - a wire that addresses
 * nothing and silently does nothing at runtime, with no error anywhere.
 *
 * This module finds both ends. `vscode`-free, because the finding is the hard
 * part and the WorkspaceEdit around it is not.
 */

import {
  abapSpans,
  abapStatements,
  blankComments,
  blankNonCode,
  blankNonCodeKeepEmbeds,
  declaredNames,
  type AbapStatement,
} from "./abapscan";

import {
  eventNameAt,
  eventNameSpans,
  whenBranches,
  whenNameAt,
  type NamedSpan,
} from "./context";

/** The frontend actions whose first argument is a control id. Same set the
 *  linter's `frontend-action-unknown-id` judges - a wire naming an id no view
 *  declares does nothing at all, not even a console line. */
const ID_ACTIONS = [
  "control_by_id",
  "set_focus",
  "scroll_to",
  "scroll_into_view",
  "keyboard_set_mode",
];

/** Markers after which the FIRST literal is a control id. */
const ID_MARKERS = new RegExp(
  String.raw`(?:\b(?:${ID_ACTIONS.join("|")})\b|\bby_id\s*=|\bn\s*=\s*['\`]id['\`])`,
  "gi"
);

/** How far after a marker the id may sit. A wire spans a `VALUE #( ( … ) )`
 *  table, so it is not the next few characters - but it is never a screen. */
const MARKER_REACH = 400;

interface Literal {
  start: number;
  end: number;
  text: string;
}

/**
 * Everything the detectors read out of one source, derived on demand.
 *
 * The lexing used to happen per detector per call - one F2 walks
 * `eventNameAt`, `idAt`, `attributeAt` and then the span collectors, and
 * each of them re-lexed the whole class.
 *
 * `abapscan.ts` now memoises the lex itself, so the spans and the two blanked
 * copies are shared with every other feature in the window rather than only
 * with the next detector here. What is left for this cache is the DERIVED
 * shapes - the literal list, the statements, the names a
 * declaration statement introduces - and each of them is built the first time
 * it is asked for, so a detector that only wants the literals no longer pays
 * for the statement split as well.
 */
class Lexed {
  private literalList?: Literal[];
  private statementList?: AbapStatement[];
  /** `declaredNames` per statement index - `declares( )` walks every
   *  statement, and every walk used to re-blank and re-parse each one. */
  private names?: Array<ReturnType<typeof declaredNames>>;

  constructor(readonly source: string) {}

  /** Every string literal with its content span, from the shared lexer.
   *
   *  This used to be its own scan, and it read a `'` inside a `" comment` as
   *  the start of a literal - one apostrophe in one comment ("that's the
   *  wire") then swallowed the rest of the file, and F2 found no wires at
   *  all. Silently: the rename went through on the id alone and the binding
   *  it belonged to kept pointing at the old name, which is the exact defect
   *  this module exists to prevent. */
  get literals(): Literal[] {
    if (!this.literalList) {
      this.literalList = abapSpans(this.source)
        .filter((span) => span.kind === "literal")
        .map((span) => ({
          start: span.start,
          end: span.end,
          text: this.source.slice(span.start, span.end),
        }));
    }
    return this.literalList;
  }

  /** The source with only comments blanked. */
  get code(): string {
    return blankComments(this.source);
  }

  /** The source with everything non-code blanked. */
  get blanked(): string {
    return blankNonCode(this.source);
  }

  get statements(): AbapStatement[] {
    if (!this.statementList) {
      this.statementList = abapStatements(this.source);
    }
    return this.statementList;
  }

  /** The names the statement at `index` declares.
   *
   *  A `BEGIN OF` block may run over several statements - one `TYPES` per
   *  line, or a chain broken by `INCLUDE TYPE ty_base.` - and a statement
   *  read on its own says nothing about standing inside one: its fields came
   *  back as attributes of the class. So the nesting is carried along, up to
   *  the next statement that cannot be inside a block. */
  declaredIn(index: number): ReturnType<typeof declaredNames> {
    if (!this.names) {
      let depth = 0;
      this.names = this.statements.map((statement) => {
        const code = this.blanked.slice(statement.start, statement.start + statement.text.length);
        if (!DECLARATION.test(code)) {
          if (!/^\s*INCLUDE\b/i.test(code)) {
            depth = 0;
          }
          return [];
        }
        const edges = [...code.matchAll(/\b(BEGIN|END)\s+OF\b/gi)];
        // `END OF ms_a, mv_x TYPE string.` leaves the block midway, so the
        // nesting is asked per name. The structure's own name stands behind
        // its `BEGIN OF`, which is not a level above it.
        const before = depth;
        let passed = 0;
        const pass = (upTo: number): void => {
          for (; passed < edges.length && edges[passed].index < upTo; passed++) {
            depth = Math.max(0, depth + (edges[passed][1].toUpperCase() === "BEGIN" ? 1 : -1));
          }
        };
        const declared = declaredNames(statement.text).map((name) => {
          pass(name.at);
          const opens = /\bBEGIN\s+OF\s+(?:(?:ENUM|MESH)\s+)?$/i.test(code.slice(0, name.at));
          return before > 0 && depth - (opens ? 1 : 0) > 0 ? { ...name, component: true } : name;
        });
        pass(Infinity);
        return declared;
      });
    }
    return this.names[index];
  }

  /** The index of the statement `at` belongs to. */
  statementAt(at: number): number {
    let lo = 0;
    let hi = this.statements.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const statement = this.statements[mid];
      if (at <= statement.start + statement.text.length) {
        hi = mid;
      } else {
        lo = mid + 1;
      }
    }
    return lo;
  }
}

/** A statement `declaredNames` reads names out of - not the inline `DATA(…)`. */
const DECLARATION = /^\s*(?:CLASS-DATA|DATA|CONSTANTS|TYPES)\b(?!\()/i;

let cached: Lexed | undefined;

function lex(source: string): Lexed {
  if (cached && cached.source === source) {
    return cached;
  }
  cached = new Lexed(source);
  return cached;
}

/** The first literal starting after `from`, within reach AND before `limit`.
 *  Binary search - the literals are in source order. */
function literalAfter(
  all: readonly Literal[],
  from: number,
  limit: number
): Literal | undefined {
  let lo = 0;
  let hi = all.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (all[mid].start > from) {
      hi = mid;
    } else {
      lo = mid + 1;
    }
  }
  const hit = all[lo];
  return hit && hit.start - from <= MARKER_REACH && hit.start < limit
    ? hit
    : undefined;
}

/** One past the `.` that ends the statement `at` belongs to. A marker whose
 *  own statement carries no literal (`set_focus( lv_id )`) must not reach
 *  forward into the NEXT statement and bless whatever it says first. */
function statementEnd(statements: readonly AbapStatement[], at: number): number {
  let lo = 0;
  let hi = statements.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const statement = statements[mid];
    if (at < statement.start + statement.text.length) {
      hi = mid;
    } else {
      lo = mid + 1;
    }
  }
  const statement = statements[lo];
  return statement
    ? statement.start + statement.text.length
    : Number.MAX_SAFE_INTEGER;
}

/**
 * Every literal in the source that IS a control id - the `a( n = `id` v = … )`
 * that declares one and every wire that addresses one.
 *
 * Position decides, never the text: a literal is an id because it follows the
 * marker that makes it one. A `t_arg` whose second entry happens to read the
 * same as the id (`setValue`, say) is not one, and renaming it would break the
 * wire it belongs to.
 */
export function idLiterals(source: string): IdLiteral[] {
  return idLiteralScan(source, false);
}

/** Which end of a wire an id literal is: the `a( n = \`id\` v = … )` that
 *  DECLARES the id on a control, or an ABAP wire that addresses one. */
export type IdRole = "declaration" | "wire";

export interface IdLiteral extends NamedSpan {
  role: IdRole;
}

/** The marker that declares an id, as opposed to the ones that address one -
 *  see {@link ID_MARKERS}, whose first alternative this is. */
const DECLARING_MARKER = /^n\s*=/i;

function idLiteralScan(source: string, includeEmpty: boolean): IdLiteral[] {
  /*
   * The markers are looked for in CODE, not in the raw text. Read raw, a
   * comment mentioning one ("TODO use control_by_id here") armed the scan,
   * and the next literal - the toast text on the line below - was recorded as
   * a control id. F2 then offered to rename it, and renaming a real id whose
   * text happened to match rewrote it too, because the other end is found by
   * text. `blankComments` keeps every offset - and keeps the literals, which
   * one of the markers reads (`n = \`id\``).
   */
  const { literals, code, blanked, statements } = lex(source);
  const out: IdLiteral[] = [];
  const seen = new Set<number>();
  for (const marker of code.matchAll(ID_MARKERS)) {
    const at = (marker.index ?? 0) + marker[0].length;
    const declaring = DECLARING_MARKER.test(marker[0]);
    const literal = literalAfter(literals, at, statementEnd(statements, at));
    if (!literal || seen.has(literal.start)) {
      continue;
    }
    // The declaring `n = \`id\`` takes its value from the `v =` right
    // behind it, or from nowhere: the wider reach is for a wire's
    // `VALUE #( ( … ) )`, and lent to the declaration it read past a
    // `v = |inp_{ lv_i }|` (a template, no literal) into the next
    // `a( n = \`value\` … )` and called `value` an id.
    if (declaring && !/^\s*v\s*=\s*$/i.test(code.slice(at, literal.start - 1))) {
      continue;
    }
    // A bracket closed on the way: the id was no literal (`( mv_id )
    // ( \`setBusy\` )` - the method is not it), or the marker is an event
    // named like an action (`_event( \`SET_FOCUS\` )`) and the literal
    // belongs to whatever the chain writes next. Not so in front of a THEN:
    // `by_id = COND #( WHEN a( ) = 1 THEN \`id\` )`.
    const way = blanked.slice(at, literal.start).split(/\b(?:THEN|ELSE)\b/i).pop() ?? "";
    if (!declaring && way.includes(")")) {
      continue;
    }
    // An EMPTY literal is nobody's id, so the readers skip it - but it is
    // exactly where somebody is about to type one, which is what the
    // completion below asks for.
    if (!literal.text && !includeEmpty) {
      continue;
    }
    seen.add(literal.start);
    out.push({
      name: literal.text,
      start: literal.start,
      end: literal.end,
      role: declaring ? "declaration" : "wire",
    });
  }
  return out.sort((a, b) => a.start - b.start);
}

/**
 * The ids this class DECLARES: the `a( n = \`id\` v = \`TABLE\` )` written on
 * a control, in source order and without duplicates.
 *
 * The other half of the wire - `set_focus( \`TABLE\` )`, `by_id = \`TABLE\``,
 * `control_by_id` - is judged against exactly this list by the linter's
 * `frontend-action-unknown-id`, and a wire naming an id no view declares does
 * nothing at all at runtime, not even a console line.
 */
export function declaredIds(source: string): string[] {
  // a Set for the membership test: `out.includes` per literal was quadratic
  // in the ids of a class, and a generated form declares hundreds
  const seen = new Set<string>();
  for (const literal of idLiterals(source)) {
    if (literal.role === "declaration") {
      seen.add(literal.name);
    }
  }
  return [...seen];
}

/** An id being written in a wire, with what may go there. */
export interface IdCompletion {
  /** What is already typed inside the literal. */
  prefix: string;
  /** The literal's content span - the range a completion replaces. */
  start: number;
  end: number;
  /** The ids the class declares, in source order. */
  ids: string[];
}

/**
 * The id-taking literal the cursor sits in, with the ids the class declares -
 * or undefined when the cursor is somewhere else.
 *
 * Only the WIRE end is completed. A typo there is the silent defect this
 * module exists around: the wire addresses nothing and does nothing, with no
 * error anywhere. The declaring `a( n = \`id\` … )` is the source of truth for
 * what an id is called and has nothing to be completed from.
 */
export function idCompletionAt(
  source: string,
  offset: number
): IdCompletion | undefined {
  const wire = idLiteralScan(source, true).find(
    (span) =>
      span.role === "wire" && offset >= span.start && offset <= span.end
  );
  if (!wire) {
    return undefined;
  }
  const ids = declaredIds(source);
  return ids.length
    ? {
        prefix: source.slice(wire.start, Math.max(wire.start, offset)),
        start: wire.start,
        end: wire.end,
        ids,
      }
    : undefined;
}

/** The id the cursor is on, if it is on one. */
export function idAt(source: string, offset: number): NamedSpan | undefined {
  return idLiterals(source).find(
    (span) => offset >= span.start && offset <= span.end
  );
}

/** Every place this id is written - what a rename has to replace together. */
export function idSpans(source: string, id: string): NamedSpan[] {
  return idLiterals(source).filter((span) => span.name === id);
}

// ---------------------------------------------------------------------------
// Bound attributes: the ABAP name and the binding path
// ---------------------------------------------------------------------------

/** `{/MV_TITLE}`, `${/MV_TITLE}`, `path: '/MV_TITLE'` - a ROOT path segment
 *  inside a view literal: the `/` opening the path, not one between two
 *  segments. `{/MT_TAB/COLUMN}`'s COLUMN is a field of the row type, not the
 *  attribute - matching every `/SEG` used to rewrite it whenever a declared
 *  name happened to read the same (and `sap-icon://…` URLs with it).
 *
 *  Nor one behind a `>`: `${$parameters>/value}`, `${$source>/text}` and
 *  `{device>/system}` address a NAMED model - the event's parameters, the
 *  source control, the device model - never the app's attributes. They are
 *  all over the corpus (`arg = \`${$parameters>/value}\`` in hundreds of
 *  samples), and a class with a `DATA value` had F2 rewrite the event
 *  parameter into `${$parameters>/NEW_NAME}`, which the frontend then
 *  resolved to nothing. */
const ROOT_PATH_SEGMENT = /(^|[^\w/>])\/([A-Z_][A-Z0-9_]*)/gi;

/** Statements that declare a CLASS ATTRIBUTE - what a binding path can
 *  resolve to. `TYPES` deliberately does not count: a structure field is
 *  addressed by RELATIVE paths (`{TITLE}`) this module does not track, so
 *  offering to rename one would rewrite the declaration and leave the
 *  binding behind - the half-renamed wire this module exists to prevent. */
const DECLARING = /^\s*(?:CLASS-DATA|DATA|CONSTANTS)\b/i;

/** An ABAP declaration of the attribute, which is what makes it a rename
 *  target rather than a coincidence: only a name the class DECLARES may be
 *  renamed, so a binding path into a nested structure is left alone. */
function declares(lexed: Lexed, name: string): boolean {
  // The name has to stand where a declaration puts the thing it introduces.
  // Any word inside the statement used to count, so `TYPE`, `string` and
  // `LENGTH` all looked declared - and F2 on the `string` in
  // `DATA mv_x TYPE string.` offered a rename that would have rewritten every
  // TYPE clause in the class.
  const blanked = lexed.blanked;
  const wanted = name.toUpperCase();
  return lexed.statements.some((statement, index) => {
    if (
      !DECLARING.test(
        blanked.slice(statement.start, statement.start + statement.text.length)
      )
    ) {
      return false;
    }
    // A component of a `BEGIN OF … END OF` structure is not an attribute
    // either: its path segment is nested (`{/MS_DATA/TITLE}`), which the
    // root-segment pattern below deliberately leaves alone - so accepting the
    // name here renamed the declaration and every same-named field elsewhere,
    // and left the binding behind.
    return lexed
      .declaredIn(index)
      .some(
        (declared) =>
          !declared.component && declared.name.toUpperCase() === wanted
      );
  });
}

/** The offsets of every `BEGIN OF … END OF` component a declaration names -
 *  a TYPES row field included, which `declares( )` never looks at. */
function componentOffsets(lexed: Lexed): Set<number> {
  const out = new Set<number>();
  lexed.statements.forEach((statement, index) => {
    for (const declared of lexed.declaredIn(index)) {
      if (declared.component) {
        out.add(statement.start + declared.at);
      }
    }
  });
  return out;
}

/**
 * Does the word at `at` stand on its own, or behind a selector that may
 * address this class's attribute? A component selector (`ls_row-name`) takes
 * no blank in ABAP, so `a - name` stays the subtraction it is; the class and
 * interface selectors are read across blanks, the way the chain style writes
 * them.
 *
 * `->` is renamed whatever the receiver: the type of `r_result` is not known
 * here, and the factory method that fills its own new instance
 * (`r_result->mv_text = i_text`) is the common case - skipped, the rename
 * left that line naming an attribute that no longer exists.
 */
function ownMember(code: string, at: number, ownClasses: Set<string>): boolean {
  if (code[at - 1] === "-") {
    return false;
  }
  const selector = /(\w*)\s*(->|=>|~)\s*$/.exec(code.slice(Math.max(0, at - 200), at));
  if (!selector || selector[2] === "->") {
    return true;
  }
  return selector[2] === "=>" && ownClasses.has(selector[1].toUpperCase());
}

/** `TYPE matnr`, `TYPE STANDARD TABLE OF matnr`, `TYPE REF TO matnr` - with
 *  `LIKE` in front it would be the attribute after all. */
const BEHIND_TYPE =
  /\bTYPE\s+(?:(?:STANDARD|SORTED|HASHED|INDEX|ANY)\s+)?(?:(?:TABLE|RANGE|LINE)\s+OF\s+)?(?:REF\s+TO\s+)?$/i;

/** `MESSAGE … TYPE mv_type`, `DESCRIBE FIELD a TYPE mv_kind` - a variable. */
const TYPE_IS_A_VALUE = /^\s*(?:(?:MESSAGE|DESCRIBE)\b|RAISE\b[\s\S]*\bMESSAGE\b)/i;

/** `CONV matnr( … )` - the type of a constructor expression. */
const BEHIND_CONSTRUCTOR =
  /\b(?:CONV|VALUE|NEW|CAST|EXACT|CORRESPONDING|COND|SWITCH|REDUCE|FILTER)\s+$/i;

/** `name = …` - and `name-part = …`, which a structure's component may be. */
const ASSIGNED = /^(?:-\w+)*\s*=(?![>=])/;

/** A comparison, as a `WHERE` clause writes one. */
const COMPARED = /^(?:-\w+)*\s*(?:=(?![>=])|<|>|\b(?:EQ|NE|LT|LE|GT|GE|CP|NP|CS|NS|CO|CN|CA|NA|IN|IS|LIKE|BETWEEN)\b)/i;

/** The innermost bracket open at the end of `code`, or -1. */
function openBracket(code: string): number {
  let depth = 0;
  for (let i = code.length - 1; i >= 0; i--) {
    const c = code[i];
    if (c === ")" || c === "]") {
      depth++;
    } else if ((c === "(" || c === "[") && depth-- === 0) {
      return i;
    }
  }
  return -1;
}

/**
 * Whether the `name =` whose statement reads `before` up to it names a
 * parameter or a component: `lo->set( name = … )`, `VALUE #( ( name = … ) )`,
 * `mt_tab[ name = … ]`. False in a condition - `xsdbool( name = … )`,
 * `COND #( WHEN name = … )`, `IF ( name = … )` - where it is the attribute.
 */
function namesArgument(before: string): boolean {
  const open = openBracket(before);
  if (open < 0) {
    return /\b(?:EXPORTING|IMPORTING|CHANGING|RECEIVING|EXCEPTIONS)\b/i.test(before);
  }
  const opener = before.slice(0, open);
  if (before[open] === "[") {
    return true;
  }
  if (/\bWHERE\s*$/i.test(opener)) {
    return true; // VALUE #( FOR … WHERE ( name = … ) … )
  }
  const attached = /(?:\b(\w+)\s+)?([\w/>~#]+)$/.exec(opener);
  if (!attached) {
    // a bracket of its own: a row of a VALUE, or one inside a condition
    const row = openBracket(opener) >= 0 && !/\b(?:AND|OR|NOT|WHEN|WHILE|UNTIL)\s*$/i.test(opener);
    return row && namesArgument(opener);
  }
  const operator = attached[1]?.toUpperCase() ?? "";
  if (operator === "FILTER") {
    return true;
  }
  return !(
    ["COND", "SWITCH", "REDUCE"].includes(operator) ||
    /^(?:xsdbool|boolc|boolx)$/i.test(attached[2])
  );
}

/**
 * Whether the word at `at` only READS like the attribute: a type
 * (`DATA matnr TYPE matnr`), a parameter or component named in front of a `=`
 * (`VALUE #( name = name )` - the first of the two), a table's component
 * (`WHERE name = …`, `SORT … BY name`, `WITH KEY name`), a column of a SELECT,
 * or a parameter in a method's signature. A rename that took them along wrote
 * names into the class that nothing declares.
 */
function otherName(lexed: Lexed, code: string, at: number, end: number): boolean {
  const index = lexed.statementAt(at);
  const statement = lexed.statements[index];
  const before = code.slice(statement.start, at);
  const after = code.slice(end, statement.start + statement.text.length);
  if ((BEHIND_TYPE.test(before) && !TYPE_IS_A_VALUE.test(before)) || (after[0] === "(" && BEHIND_CONSTRUCTOR.test(before))) {
    return true;
  }
  if (/(?:->|=>)\s*$/.test(before)) {
    return false; // `me->name` is the attribute wherever it stands
  }
  const keyword = /^\s*([\w-]+)/.exec(before)?.[1].toUpperCase() ?? "";
  if (/^(?:CLASS-)?(?:METHODS|EVENTS)$/.test(keyword)) {
    return !/\b(?:LIKE(?:\s+LINE\s+OF)?|DEFAULT)\s+$/i.test(before);
  }
  if (DECLARATION.test(before)) {
    return /\bKEY\b[^,]*$/i.test(before);
  }
  if (ASSIGNED.test(after) && namesArgument(before)) {
    return true;
  }
  const open = openBracket(before);
  if (open >= 0) {
    if (keyword !== "SELECT" || (/(?:^|[^\w(])\($/.test(before) && after[0] === ")")) {
      return false; // `FROM (mv_table)` is a variable with the name in it
    }
    for (let at = open; at >= 0; at = openBracket(before.slice(0, at))) {
      if (before[at - 1] === "@") {
        return false; // a host expression, however deep inside
      }
    }
  }
  switch (keyword) {
    case "SORT":
      return /\bBY\b/i.test(before);
    case "SELECT":
      // with host variables escaped, whatever is not is a column
      return /@/.test(before + after) && !/@\s*$/.test(before);
    case "LOOP":
    case "READ":
    case "DELETE":
    case "MODIFY":
      return (
        /\b(?:COMPARING|TRANSPORTING)\b(?![\s\S]*\b(?:WHERE|KEY)\b)/i.test(before) ||
        (/\b(?:WHERE|KEY)\b/i.test(before) && !/@\s*$/.test(before) && COMPARED.test(after))
      );
  }
  return false;
}

/**
 * The stretches of the source where the bare word is a LOCAL name: the
 * methods with a parameter or a local variable called like the attribute.
 * Inside them only `me->name` is the attribute.
 */
function shadowedRanges(lexed: Lexed, name: string): Array<[number, number]> {
  const word = String.raw`\b${name}\b`;
  const parameter = new RegExp(
    String.raw`(?:!|\bVALUE\(\s*|\bREFERENCE\(\s*|\s)${name}\s*\)?\s+(?:TYPE|LIKE)\b`,
    "i"
  );
  const inline = new RegExp(String.raw`\b(?:DATA|FINAL)\(\s*${word}\s*\)`, "i");
  // per class: another class of the file may have a method of the same name.
  // A redefinition repeats no signature, so it takes any class's.
  const withParameter = new Set<string>();
  const redefined = new Set<string>();
  let owner = "";
  const out: Array<[number, number]> = [];
  let method: { start: number; shadowed: boolean } | undefined;
  lexed.statements.forEach((statement, index) => {
    const code = lexed.blanked.slice(statement.start, statement.start + statement.text.length);
    const opened = /^\s*(?:CLASS|INTERFACE)\s+([\w~/]+)/i.exec(code);
    if (opened) {
      owner = opened[1].toUpperCase();
      return;
    }
    const signature = /^\s*(?:CLASS-)?METHODS\b\s*:?([\s\S]*)$/i.exec(code);
    if (signature) {
      for (const entry of signature[1].split(",")) {
        const own = /^\s*([\w~/]+)/.exec(entry);
        if (own && parameter.test(entry.slice(own[0].length))) {
          withParameter.add(`${owner} ${own[1].toUpperCase()}`);
          withParameter.add(own[1].toUpperCase());
        } else if (own && /\bREDEFINITION\b/i.test(entry)) {
          redefined.add(`${owner} ${own[1].toUpperCase()}`);
        }
      }
      return;
    }
    const opening = /^\s*METHOD\s+([\w~/]+)/i.exec(code);
    if (opening) {
      method = {
        start: statement.start,
        shadowed:
          withParameter.has(`${owner} ${opening[1].toUpperCase()}`) ||
          (redefined.has(`${owner} ${opening[1].toUpperCase()}`) &&
            withParameter.has(opening[1].toUpperCase())),
      };
    } else if (method && /^\s*ENDMETHOD\b/i.test(code)) {
      if (method.shadowed) {
        out.push([method.start, statement.start]);
      }
      method = undefined;
    } else if (method && !method.shadowed) {
      method.shadowed =
        inline.test(code) ||
        (DECLARING.test(code) &&
          lexed
            .declaredIn(index)
            .some((d) => !d.component && d.name.toUpperCase() === name.toUpperCase()));
    }
  });
  return out;
}

/** Whether the class itself declares the name, and not only a method. */
function declaredOutsideMethods(
  lexed: Lexed,
  name: string,
  shadowed: ReadonlyArray<[number, number]>
): boolean {
  return lexed.statements.some(
    (statement, index) =>
      !shadowed.some(([from, to]) => statement.start >= from && statement.start < to) &&
      DECLARING.test(
        lexed.blanked.slice(statement.start, statement.start + statement.text.length)
      ) &&
      lexed
        .declaredIn(index)
        .some((d) => !d.component && d.name.toUpperCase() === name.toUpperCase())
  );
}

/** The two spellings of one attribute: the ABAP identifier as the class
 *  writes it, and the root segment of a binding path, which the framework
 *  derives from the identifier UPPER-cased. */
export type AttributeSpanKind = "identifier" | "path";

export interface AttributeSpan extends NamedSpan {
  kind: AttributeSpanKind;
}

/** A span F2 writes into. Event names and control ids are strings written
 *  exactly as typed; an attribute span carries which spelling it takes. */
export type RenameSpan = NamedSpan & { kind?: AttributeSpanKind };

/**
 * What a rename WRITES into one span. abap2UI5 derives a model path from the
 * attribute's name upper-cased (`mv_title` -> `{/MV_TITLE}`), so the typed
 * new name goes into a path span upper-cased too. Writing it as typed put
 * `{/mv_header}` into the view - an unknown binding path, which is the
 * silently empty wire the rename exists to prevent.
 */
export function renameSpelling(span: RenameSpan, newName: string): string {
  return span.kind === "path" ? newName.toUpperCase() : newName;
}

/**
 * Every place a public attribute's NAME is written: the ABAP identifier and
 * the binding paths that resolve to it.
 *
 * The two are one name with two spellings - `mv_title` in the class,
 * `{/MV_TITLE}` in the view - and nothing in either language connects them,
 * which is why renaming one and not the other is so easy and so silent: the
 * binding resolves to nothing and the control renders empty, with no error.
 *
 * Scope is this class, deliberately. An app class owns its model, the paths
 * are derived from its own declarations, and a rename that reached across a
 * repository on the strength of a regex would be a worse offer than a
 * confident local one.
 */
export function attributeSpans(source: string, name: string): AttributeSpan[] {
  const lexed = lex(source);
  if (!declares(lexed, name)) {
    return [];
  }
  const out: AttributeSpan[] = [];
  const components = componentOffsets(lexed);
  const ownClasses = new Set(
    [...lexed.blanked.matchAll(/\bCLASS\s+(\w+)\s+DEFINITION\b/gi)].map((m) =>
      m[1].toUpperCase()
    )
  );

  // the ABAP identifier, in code only: outside literals and comments, and
  // outside a string template's TEXT - but inside its `{ … }` embeds, which
  // are code (`|{ mv_title }|` names the attribute, `|The mv_title is|` does
  // not). The selector check below reads the same copy, so the `ls_row-` of
  // an embedded `|{ ls_row-mv_title }|` is seen too.
  const code = blankNonCodeKeepEmbeds(source);
  const identifier = new RegExp(String.raw`\b${name}\b`, "gi");
  let shadowed = shadowedRanges(lexed, name);
  if (!declaredOutsideMethods(lexed, name, shadowed)) {
    shadowed = []; // a local variable alone: it is the name being renamed
  }
  for (const match of code.matchAll(identifier)) {
    const at = match.index ?? 0;
    /*
     * The same word is not always this attribute: the field of a row type
     * (`TYPES: BEGIN OF ty_row, name TYPE …`), `ls_row-name`, another
     * class's `zcl_other=>name` or an interface's `lif_x~name`. Renaming
     * them along with it broke the class.
     */
    if (
      components.has(at) ||
      !ownMember(code, at, ownClasses) ||
      otherName(lexed, code, at, at + match[0].length)
    ) {
      continue;
    }
    if (
      shadowed.some(([from, to]) => at >= from && at < to) &&
      !/(?:->|=>)\s*$/.test(code.slice(Math.max(0, at - 80), at))
    ) {
      continue;
    }
    out.push({
      name: match[0],
      start: at,
      end: at + match[0].length,
      kind: "identifier",
    });
  }

  // the binding paths inside view literals, where the ROOT segment is the name
  for (const literal of lexed.literals) {
    if (!literal.text.includes("{") && !literal.text.includes("/")) {
      continue;
    }
    for (const segment of literal.text.matchAll(ROOT_PATH_SEGMENT)) {
      if (segment[2].toUpperCase() !== name.toUpperCase()) {
        continue;
      }
      const at =
        literal.start + (segment.index ?? 0) + segment[1].length + 1;
      out.push({
        name: segment[2],
        start: at,
        end: at + segment[2].length,
        kind: "path",
      });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** The attribute the cursor is on - as the ABAP identifier or as a path
 *  segment - provided the class declares it. */
export function attributeAt(source: string, offset: number): NamedSpan | undefined {
  const word = wordAt(source, offset);
  if (!word) {
    return undefined;
  }
  // `attributeSpans` runs the same `declares( )` check as its first line and
  // answers with nothing when the class does not declare the name - asking
  // here as well walked every statement of the class a second time, and F2
  // (which calls this and then the span collector) paid for four walks.
  return attributeSpans(source, word.name).find(
    (span) => offset >= span.start && offset <= span.end
  );
}

// ---------------------------------------------------------------------------
// What a renamed wire may be called
// ---------------------------------------------------------------------------

/** The three things F2 renames here. They do not share a spelling rule,
 *  because only two of them are strings. */
export type RenameKind = "event" | "id" | "attribute";

/** What the cursor is on, with the kind that decides everything after it. */
export interface RenameTarget {
  kind: RenameKind;
  span: NamedSpan;
}

/**
 * What the cursor is on, in the order the three can be told apart: an event
 * name (a literal in `_event( )` or `WHEN`), a control id (a literal in an
 * `id` attribute or an id-taking wire), or an attribute the class declares.
 *
 * The ONE answer to "what is under the cursor" - F2 and Find All References
 * both ask here, so the two cannot disagree about what a name is.
 */
export function renameTargetAt(
  source: string,
  offset: number
): RenameTarget | undefined {
  const event = eventNameAt(source, offset) ?? whenNameAt(source, offset);
  if (event) {
    return { kind: "event", span: event };
  }
  const id = idAt(source, offset);
  if (id) {
    return { kind: "id", span: id };
  }
  const attribute = attributeAt(source, offset);
  return attribute ? { kind: "attribute", span: attribute } : undefined;
}

/** Everywhere the target's name is written - by the kind already resolved,
 *  so the thing decided under the cursor is the thing replaced. */
export function renameSpans(source: string, target: RenameTarget): RenameSpan[] {
  const name = target.span.name;
  if (target.kind === "event") {
    return eventNameSpans(source, name);
  }
  if (target.kind === "id") {
    return idSpans(source, name);
  }
  return attributeSpans(source, name);
}

/**
 * The start offsets of the spans that DECLARE the target, out of the ones
 * `renameSpans` answers with: the `WHEN` branches that handle an event (where
 * Go to Definition lands), the `a( n = \`id\` v = … )` that puts an id on a
 * control, and the attribute's name in its `DATA` / `CLASS-DATA` /
 * `CONSTANTS` statement.
 */
function declaringStarts(source: string, target: RenameTarget): Set<number> {
  const wanted = target.span.name.toUpperCase();
  const out = new Set<number>();
  if (target.kind === "event") {
    for (const branch of whenBranches(source)) {
      if (branch.name.toUpperCase() === wanted) {
        out.add(branch.start);
      }
    }
    return out;
  }
  if (target.kind === "id") {
    for (const literal of idLiterals(source)) {
      if (literal.role === "declaration" && literal.name === target.span.name) {
        out.add(literal.start);
      }
    }
    return out;
  }
  const lexed = lex(source);
  const blanked = lexed.blanked;
  lexed.statements.forEach((statement, index) => {
    if (
      !DECLARING.test(
        blanked.slice(statement.start, statement.start + statement.text.length)
      )
    ) {
      return;
    }
    for (const declared of lexed.declaredIn(index)) {
      if (!declared.component && declared.name.toUpperCase() === wanted) {
        out.add(statement.start + declared.at);
      }
    }
  });
  return out;
}

/**
 * Find All References for the name at `offset`: exactly the spans F2 would
 * edit there, and nothing when the cursor is on anything else - an empty
 * answer leaves the question to whichever other provider knows the symbol.
 *
 * `includeDeclaration` false drops the declaring spans (see
 * `declaringStarts`); the scope is the rename's own and never wider.
 */
export function wireReferences(
  source: string,
  offset: number,
  includeDeclaration: boolean
): RenameSpan[] {
  const target = renameTargetAt(source, offset);
  if (!target) {
    return [];
  }
  const spans = renameSpans(source, target);
  if (includeDeclaration) {
    return spans;
  }
  const declaring = declaringStarts(source, target);
  return spans.filter((span) => !declaring.has(span.start));
}

/**
 * An event name and a control id are STRINGS - the framework compares them
 * with what the view wrote and nothing else reads them, so `-` is as good a
 * character as any and the corpus uses it.
 */
const WIRE_NAME = /^[\w-]+$/;

/**
 * An attribute is an ABAP IDENTIFIER, and the permissive string test used to
 * serve it as well: renaming `mv_title` to `mv-title` passed validation, and
 * the rename then rewrote the DATA declaration and every use into a component
 * selector that does not compile - silently, since nothing here reads ABAP
 * syntax. A declared name starts with a letter or an underscore, holds
 * letters, digits and underscores, and is at most 30 characters long.
 */
const ATTRIBUTE_NAME = /^[A-Za-z_]\w*$/;
const ATTRIBUTE_MAX_LENGTH = 30;

/** Why this new name cannot be used for this kind of target, or undefined
 *  when it can. */
export function renameNameError(
  kind: RenameKind,
  newName: string
): string | undefined {
  if (kind === "attribute") {
    if (!ATTRIBUTE_NAME.test(newName)) {
      return (
        "An attribute name starts with a letter or _ and may only contain " +
        "letters, digits and _ - a '-' would make it a component selector."
      );
    }
    return newName.length > ATTRIBUTE_MAX_LENGTH
      ? `An attribute name may be at most ${ATTRIBUTE_MAX_LENGTH} characters long.`
      : undefined;
  }
  return WIRE_NAME.test(newName)
    ? undefined
    : `${
        kind === "event" ? "An event name" : "A control id"
      } may only contain letters, digits, _ and -.`;
}

/** The identifier-ish word around an offset, in code and inside a binding
 *  path alike. */
function wordAt(source: string, offset: number): NamedSpan | undefined {
  let start = offset;
  let end = offset;
  const isWord = (ch: string) => /[\w]/.test(ch);
  while (start > 0 && isWord(source[start - 1])) {
    start--;
  }
  while (end < source.length && isWord(source[end])) {
    end++;
  }
  const name = source.slice(start, end);
  return name && /^[A-Za-z_]/.test(name) ? { name, start, end } : undefined;
}
