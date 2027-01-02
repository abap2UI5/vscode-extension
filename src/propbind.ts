/*
 * propbind - binding a property and wiring an event from the Control
 * Properties view, as text edits of the builder chain.
 *
 * Two of the visual builder's steps that the browser playground's Properties
 * sheet already takes (abap2UI5/browser-playground, `bind-options.mjs`):
 *
 *   - BIND instead of type: next to a property, the class's public instance
 *     attributes whose type fits the property's UI5 type, written as one
 *     `client->_bind( name )` - the one binder abap2UI5 has since 1.151.0
 *     (`_bind_edit( )` is removed; `_bind( )` writes user input back), in the
 *     spelling the class already calls its client by. A bound value can be
 *     switched to another attribute or turned back into a literal.
 *   - an EVENT is a handler: `client->_event( \`NAME\` )` as the attribute's
 *     value, plus the WHEN branch the quick fix for `event-without-handler`
 *     writes (`handlerstub.ts`, reused, never re-derived here).
 *
 * Which attributes exist and may be bound is `bindableAttributes( )`
 * (`contextevents.ts`) - the PUBLIC instance DATA the framework serializes,
 * the same list the `_bind( ` completion offers. What this module adds is
 * the TYPE of each, read off its declaration and followed through the
 * class's own `TYPES`, so a boolean property is offered abap_bool-like
 * attributes only and a number property numeric ones. A type that cannot be
 * resolved here (a DDIC data element, a `LIKE`, an interface's type) is
 * shown and REFUSED rather than guessed: a wrong-typed binding renders, and
 * then fails in the browser.
 *
 * `vscode`-free: source and control call in, span edits (or a sentence that
 * says why not) out.
 */

import { abapStatements, blankNonCode, declaredNames } from "./abapscan";
import { bindableAttributes, ControlCall, splitName, whenBranchOf } from "./context";
import { handlerStub } from "./handlerstub";
import { literalForExpressionEdit, setExpressionEdit, SpanEdit } from "./propedit";

/** Why an edit was not computed - said to the user as it stands. */
export interface Refusal {
  error: string;
}

export function isRefusal(value: unknown): value is Refusal {
  return !!value && typeof value === "object" && typeof (value as Refusal).error === "string";
}

/** What an ABAP attribute holds, as far as a binding cares. */
export type ValueKind = "boolean" | "number" | "text" | "table" | "structure" | "unknown";

/** One public attribute with its declared type. */
export interface AttributeChoice {
  name: string;
  /** The TYPE/LIKE clause as declared (`abap_bool`, `STANDARD TABLE OF …`). */
  type: string;
  kind: ValueKind;
}

/** What a member accepts as a binding - one of a handful of classes, so the
 *  form can carry one attribute list per class instead of one per member. */
export type AcceptClass = "boolean" | "number" | "text" | "enum" | "table" | "any";

const BOOLEAN_TYPES = new Set([
  "abap_bool",
  "abap_boolean",
  "boolean",
  "boole_d",
  "xfeld",
  "flag",
  "xsdboolean",
]);

const NUMBER_TYPES = new Set([
  "i",
  "int1",
  "int2",
  "int4",
  "int8",
  "f",
  "p",
  "decfloat16",
  "decfloat34",
]);

const TEXT_TYPES = new Set(["string", "c", "n", "d", "t", "sstring", "csequence"]);

/** DDIC table types every system has - the ones a view model actually uses. */
const TABLE_TYPES = new Set(["string_table", "stringtab"]);

/** Collapses a type clause to one spaced, lower-case line without the
 *  trailing `VALUE …` / `READ-ONLY` that is not part of the type. */
function normalizeClause(clause: string): string {
  return clause
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s+(?:VALUE|READ-ONLY)\b.*$/i, "")
    .toLowerCase();
}

/** The text between `DEFINITION` and the first `ENDCLASS.` of the source's
 *  first class - where its TYPES live. */
function definitionPart(source: string): { text: string; start: number } | undefined {
  const code = blankNonCode(source);
  const head = /\bCLASS\s+\w+\s+DEFINITION\b/i.exec(code);
  if (!head) {
    return undefined;
  }
  const end = /\bENDCLASS\s*\./i.exec(code.slice(head.index));
  const stop = end ? head.index + end.index : source.length;
  return { text: source.slice(head.index, stop), start: head.index };
}

/** The type clause after the declared name in one entry of a declaration
 *  (`name TYPE x`, `name LIKE y`) - undefined for anything else. */
function clauseAfter(entry: string): { keyword: string; type: string } | undefined {
  const m = /^\s*[A-Za-z_]\w*\s+(TYPE|LIKE)\s+([\s\S]*)$/i.exec(entry);
  return m ? { keyword: m[1].toUpperCase(), type: m[2] } : undefined;
}

/** The entry of a declaration statement that starts at `at`: up to the comma
 *  of a chained declaration, or the end of the statement. */
function entryAt(text: string, at: number): string {
  const comma = text.indexOf(",", at);
  return text.slice(at, comma < 0 ? text.length : comma);
}

/** The class's local TYPES: name (lower case) -> a structure, or the clause
 *  it is declared with. */
function localTypes(source: string): Map<string, "structure" | string> {
  const out = new Map<string, "structure" | string>();
  const part = definitionPart(source);
  if (!part) {
    return out;
  }
  for (const statement of abapStatements(part.text)) {
    const code = blankNonCode(statement.text);
    if (!/^\s*TYPES\b/i.test(code)) {
      continue;
    }
    for (const declared of declaredNames(statement.text)) {
      if (declared.component) {
        continue;
      }
      const before = code.slice(Math.max(0, declared.at - 40), declared.at);
      if (/\bBEGIN\s+OF\s+$/i.test(before)) {
        out.set(declared.name.toLowerCase(), "structure");
        continue;
      }
      const clause = clauseAfter(entryAt(code, declared.at));
      if (clause && clause.keyword === "TYPE") {
        out.set(declared.name.toLowerCase(), normalizeClause(clause.type));
      }
    }
  }
  return out;
}

/**
 * What a declared type clause holds: a built-in type or a well-known one, a
 * table, or a local TYPES followed to what it is declared as. Everything
 * else - a DDIC data element, `LIKE`, `zif_x=>ty`, an ENUM - is "unknown".
 */
export function kindOfType(
  clause: string,
  types: Map<string, "structure" | string> = new Map(),
  depth = 0
): ValueKind {
  const type = normalizeClause(clause);
  if (!type || depth > 8) {
    return "unknown";
  }
  if (/^(?:(?:standard|sorted|hashed|any|index)\s+)?table\s+of\b/.test(type) || /^range\s+of\b/.test(type)) {
    return "table";
  }
  if (/^ref\s+to\b/.test(type)) {
    return "unknown";
  }
  const word = type.split(" ")[0];
  if (BOOLEAN_TYPES.has(word)) {
    return "boolean";
  }
  if (NUMBER_TYPES.has(word)) {
    return "number";
  }
  if (TEXT_TYPES.has(word)) {
    return "text";
  }
  if (TABLE_TYPES.has(word)) {
    return "table";
  }
  const local = types.get(word);
  if (local === "structure") {
    return "structure";
  }
  if (local !== undefined) {
    return kindOfType(local, types, depth + 1);
  }
  return "unknown";
}

/**
 * The attributes a `_bind( )` may take, each with its declared type and what
 * that type holds. The SET is `bindableAttributes( )`'s; only the types are
 * read here, from the same PUBLIC SECTION, statement by statement.
 */
export function attributeChoices(source: string): AttributeChoice[] {
  const bindable = bindableAttributes(source);
  if (!bindable.length) {
    return [];
  }
  const types = localTypes(source);
  const declared = new Map<string, { keyword: string; type: string }>();
  const code = blankNonCode(source);
  // `[^\S\r\n]*`, not `\s*` - see `bindableAttributes`
  const start = /^[^\S\r\n]*PUBLIC\s+SECTION\s*\./im.exec(code);
  if (start) {
    const from = start.index + start[0].length;
    const end = /^[^\S\r\n]*(?:PROTECTED\s+SECTION|PRIVATE\s+SECTION|ENDCLASS)\s*\./im.exec(code.slice(from));
    const section = source.slice(from, end ? from + end.index : source.length);
    for (const statement of abapStatements(section)) {
      const text = blankNonCode(statement.text);
      if (!/^\s*DATA\b/i.test(text)) {
        continue;
      }
      for (const name of declaredNames(statement.text)) {
        if (name.component) {
          continue;
        }
        const clause = clauseAfter(entryAt(text, name.at));
        if (clause) {
          declared.set(name.name.toLowerCase(), clause);
        }
      }
    }
  }
  return bindable.map((attribute) => {
    const clause = declared.get(attribute.name.toLowerCase());
    const type = clause ? normalizeClause(clause.type) : "";
    const kind: ValueKind = attribute.table
      ? "table"
      : !clause || clause.keyword === "LIKE"
        ? "unknown"
        : kindOfType(type, types);
    return { name: attribute.name, type: clause ? `${clause.keyword === "LIKE" ? "LIKE " : ""}${type}` : "", kind };
  });
}

/**
 * What a member of a control accepts as a binding, from its UI5 type and its
 * section: a boolean property a boolean, `int`/`float` a number, an enum one
 * of its names (text), `string[]` a table of strings, `any`/`object`
 * anything; an aggregation a table (its rows are the template's); an
 * association a control id (text). Undefined for events, which are wired,
 * not bound.
 */
export function acceptClassOf(
  type: string | undefined,
  section: string | undefined,
  isEnum: boolean
): AcceptClass | undefined {
  if (section === "events") {
    return undefined;
  }
  if (section === "aggregations") {
    return "table";
  }
  if (section === "associations") {
    return "text";
  }
  if (!type) {
    return "any";
  }
  if (type === "boolean") {
    return "boolean";
  }
  if (type === "int" || type === "float") {
    return "number";
  }
  if (type.endsWith("[]")) {
    return "table";
  }
  if (type === "any" || type === "object") {
    return "any";
  }
  return isEnum ? "enum" : "text";
}

/** Whether an attribute of `kind` may be bound where `accepts` is asked. */
export function fits(accepts: AcceptClass, kind: ValueKind): boolean {
  switch (accepts) {
    case "boolean":
      return kind === "boolean";
    case "number":
      return kind === "number";
    case "text":
      return kind === "text" || kind === "number";
    case "enum":
      return kind === "text";
    case "table":
      return kind === "table";
    case "any":
      return kind !== "unknown";
  }
}

/** One entry of a bind picker. */
export interface BindOffer {
  name: string;
  type: string;
  /** False for an attribute whose type is not known here - shown, not
   *  offered, with `note` saying why. */
  enabled: boolean;
  note?: string;
}

/** Every accept class with the attributes it may be bound to: the fitting
 *  ones, then the ones of unknown type (disabled). What the form carries. */
export function bindOffersByClass(
  choices: readonly AttributeChoice[]
): Record<AcceptClass, BindOffer[]> {
  const classes: AcceptClass[] = ["boolean", "number", "text", "enum", "table", "any"];
  const out = {} as Record<AcceptClass, BindOffer[]>;
  for (const accepts of classes) {
    const fitting = choices
      .filter((choice) => fits(accepts, choice.kind))
      .map((choice) => ({ name: choice.name, type: choice.type, enabled: true }));
    const unknown = choices
      .filter((choice) => choice.kind === "unknown")
      .map((choice) => ({
        name: choice.name,
        type: choice.type,
        enabled: false,
        note: "type not known here",
      }));
    out[accepts] = [...fitting, ...unknown];
  }
  return out;
}

/** The attribute a value binds when it is nothing but one plain
 *  `client->_bind( name )` (positional or `val =`, a `me->` allowed) - the
 *  shape the form may switch or unbind. Undefined for anything else. */
export function boundAttributeOf(value: string): string | undefined {
  const m =
    /^\s*[A-Za-z_][\w>-]*->_bind\(\s*(?:val\s*=\s*)?(?:me->)?([A-Za-z_]\w*)\s*\)\s*$/i.exec(value);
  return m ? m[1] : undefined;
}

/** What the class calls its client by - `client`, `mo_client`,
 *  `me->client` - read off a `->_bind( ` / `->_event( ` already there;
 *  `client` when there is none. */
export function clientNameOf(source: string): string {
  const m = /([A-Za-z_]\w*(?:->[A-Za-z_]\w*)?)->_(?:bind|bind_path|event)\s*\(/i.exec(
    blankNonCode(source)
  );
  return m ? m[1] : "client";
}

const CHANGED_SINCE_RENDER =
  "The control changed since the form was drawn - try again.";

/**
 * The edit that binds `member` of the control to `attribute`: one
 * `client->_bind( attribute )` over the literal or the binding there, or an
 * appended a-call. Refused for an attribute the class does not declare
 * publicly, one whose type is not known here or does not fit the member,
 * and a value that is an expression other than a plain binding.
 */
export function bindEdit(
  source: string,
  call: ControlCall,
  member: string,
  attribute: string,
  accepts: AcceptClass
): SpanEdit | Refusal {
  const choice = attributeChoices(source).find(
    (c) => c.name.toLowerCase() === attribute.toLowerCase()
  );
  if (!choice) {
    return {
      error:
        `\`${attribute}\` is not a public instance attribute of the class - ` +
        "_bind( ) takes one of those (PUBLIC SECTION, DATA).",
    };
  }
  if (choice.kind === "unknown") {
    return {
      error:
        `The type of \`${choice.name}\`${choice.type ? ` (${choice.type})` : ""} is not known ` +
        `here, so whether it fits \`${member}\` cannot be told - write the binding in the ABAP.`,
    };
  }
  if (!fits(accepts, choice.kind)) {
    return {
      error: `\`${choice.name}\` holds ${describeKind(choice.kind)}, and \`${member}\` takes ${describeAccept(accepts)}.`,
    };
  }
  const existing = call.attrs.find((a) => a.name.toLowerCase() === member.toLowerCase());
  if (existing && !existing.literal && boundAttributeOf(existing.value) === undefined) {
    return {
      error:
        `\`${member}\` carries an expression the form does not rewrite - ` +
        "edit the a( ) call directly.",
    };
  }
  const edit = setExpressionEdit(
    source,
    call,
    member,
    `${clientNameOf(source)}->_bind( ${choice.name} )`
  );
  return edit ?? { error: `${member} cannot be bound here - the chain layout is unusual or the line would pass 255 characters.` };
}

/** The edit that turns a plain binding back into the literal `value`. */
export function unbindEdit(
  source: string,
  call: ControlCall,
  member: string,
  value: string
): SpanEdit | Refusal {
  const existing = call.attrs.find((a) => a.name.toLowerCase() === member.toLowerCase());
  if (!existing || existing.literal) {
    return { error: CHANGED_SINCE_RENDER };
  }
  if (boundAttributeOf(existing.value) === undefined) {
    return {
      error: `\`${member}\` carries an expression the form does not rewrite - edit the a( ) call directly.`,
    };
  }
  return (
    literalForExpressionEdit(source, call, member, value) ?? {
      error: `${member} cannot be unbound here - the line would pass 255 characters.`,
    }
  );
}

function describeKind(kind: ValueKind): string {
  switch (kind) {
    case "boolean":
      return "a boolean";
    case "number":
      return "a number";
    case "text":
      return "text";
    case "table":
      return "a table";
    case "structure":
      return "a structure";
    default:
      return "a value of unknown type";
  }
}

function describeAccept(accepts: AcceptClass): string {
  switch (accepts) {
    case "boolean":
      return "a boolean (abap_bool)";
    case "number":
      return "a number";
    case "text":
      return "text or a number";
    case "enum":
      return "one of its enum's names (text)";
    case "table":
      return "a table";
    default:
      return "a value";
  }
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

/** What an event name may be: what `get_event( )` compares against and the
 *  readers of a raise (`eventRaises`) recognise. */
const EVENT_NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,59}$/;

/** Why `name` cannot be an event name, or undefined. */
export function eventNameError(name: string): string | undefined {
  if (!name.trim()) {
    return "An event needs a name.";
  }
  if (!EVENT_NAME.test(name)) {
    return "Letters, digits, '_' and '-' only, starting with a letter (at most 60).";
  }
  return undefined;
}

/** The name an event handler is offered by default: the control's id (else
 *  its control name) and the event, upper case - `SAVE_BTN_PRESS`. */
export function defaultEventName(call: ControlCall, event: string): string {
  const id = call.attrs.find((a) => a.name.toLowerCase() === "id" && a.literal)?.value;
  const base = id && id.trim() ? id : splitName(call.label).local;
  return `${base}_${event}`
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
}

/** The edits that wire an event, and what happened to its handler. */
export interface EventPlan {
  edits: SpanEdit[];
  /** `added`: a WHEN branch is part of the edits; `exists`: the class
   *  handles the name already; `none`: the class has no
   *  `CASE client->get_event( )` to put one in. */
  handler: "added" | "exists" | "none";
  name: string;
}

/**
 * The edits that wire `event` of the control to `name`:
 * `client->_event( \`NAME\` )` as the attribute value, and - when the class
 * does not handle the name yet - the WHEN branch `handlerStub( )` writes for
 * the `event-without-handler` quick fix. Refused for an event the control
 * wires already and an invalid name.
 */
export function addEventEdits(
  source: string,
  call: ControlCall,
  event: string,
  name: string
): EventPlan | Refusal {
  const invalid = eventNameError(name);
  if (invalid) {
    return { error: invalid };
  }
  if (call.attrs.some((a) => a.name.toLowerCase() === event.toLowerCase())) {
    return {
      error: `${event} is written on this control already - edit or remove that a( ) first.`,
    };
  }
  const wire = setExpressionEdit(
    source,
    call,
    event,
    `${clientNameOf(source)}->_event( \`${name}\` )`
  );
  if (!wire) {
    return {
      error: `${event} cannot be added here - the chain layout is unusual or the line would pass 255 characters.`,
    };
  }
  if (whenBranchOf(source, name) !== undefined) {
    return { edits: [wire], handler: "exists", name };
  }
  const stub = handlerStub(source, name);
  if (!stub) {
    return { edits: [wire], handler: "none", name };
  }
  return {
    edits: [wire, { start: stub.offset, end: stub.offset, text: stub.text }],
    handler: "added",
    name,
  };
}
