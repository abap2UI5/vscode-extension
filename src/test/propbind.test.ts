import { test } from "node:test";
import assert from "node:assert/strict";
import { controlCallAt } from "../context";
import {
  acceptClassOf,
  addEventEdits,
  attributeChoices,
  bindEdit,
  bindOffersByClass,
  boundAttributeOf,
  clientNameOf,
  defaultEventName,
  eventNameError,
  isRefusal,
  kindOfType,
  unbindEdit,
} from "../propbind";
import type { SpanEdit } from "../propedit";
import { prepareAbap } from "@abap2ui5/linter/reconstruct";
import type { ViewNode } from "@abap2ui5/linter/reconstruct";

/*
 * "Bind…" and "Add handler…" in the Control Properties view: which public
 * attributes a property is offered (by type), the binding call written -
 * `_bind( )`, never the removed `_bind_edit( )` - and the event wire plus the
 * WHEN branch the `event-without-handler` quick fix writes.
 */

const SOURCE = `CLASS zcl_x DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
    TYPES ty_flag TYPE abap_bool.
    TYPES: BEGIN OF ty_s,
             a TYPE string,
           END OF ty_s.
    TYPES ty_t TYPE STANDARD TABLE OF ty_s WITH EMPTY KEY.
    DATA name     TYPE string.
    DATA count    TYPE i.
    DATA amount   TYPE p LENGTH 10 DECIMALS 2.
    DATA visible  TYPE abap_bool VALUE abap_true.
    DATA: shown   TYPE ty_flag,
          s_row   TYPE ty_s,
          t_rows  TYPE ty_t.
    DATA ddic     TYPE zde_something.
    DATA copy     LIKE name.
    DATA o_ref    TYPE REF TO object.
  PRIVATE SECTION.
    DATA secret TYPE string.
ENDCLASS.
CLASS zcl_x IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).
    view->ele( n = \`View\` ns = \`mvc\`
        )->a( n = \`xmlns\` v = \`sap.m\`
        )->a( n = \`xmlns:mvc\` v = \`sap.ui.core.mvc\`
        )->ele( \`Page\`
            )->a( n = \`title\` v = \`Hello\`
            )->tag( \`Button\`
                )->a( n = \`id\`    v = \`save_btn\`
                )->a( n = \`text\`  v = \`Press me\`
                )->a( n = \`press\` v = client->_event( \`GO\` )
            )->tag( \`Input\`
                )->a( n = \`value\` v = client->_bind( name ) ).
    client->view_display( view->stringify( ) ).
    CASE client->get_event( ).
      WHEN \`GO\`.
        go( ).
      WHEN OTHERS.
    ENDCASE.
  ENDMETHOD.
ENDCLASS.
`;

function apply(source: string, edits: readonly SpanEdit[]): string {
  let out = source;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  }
  return out;
}

function callAt(source: string, needle: string) {
  const call = controlCallAt(source, source.indexOf(needle));
  assert.ok(call, `a control at ${needle}`);
  return call;
}

/** The attributes of the control named `name` in the reconstruction. */
function attrsOf(source: string, name: string): Array<[string, string]> {
  let found: Array<[string, string]> = [];
  const walk = (node: ViewNode): void => {
    if (node.name === name) {
      found = node.attrs as Array<[string, string]>;
    }
    node.children.forEach(walk);
  };
  prepareAbap(source).nodes.forEach(walk);
  return found;
}

test("the public attributes with what their type holds, local TYPES followed", () => {
  const kinds = Object.fromEntries(attributeChoices(SOURCE).map((c) => [c.name, c.kind]));
  assert.deepEqual(kinds, {
    name: "text",
    count: "number",
    amount: "number",
    visible: "boolean",
    shown: "boolean", // ty_flag -> abap_bool
    s_row: "structure",
    t_rows: "table",
    ddic: "unknown", // a data element: not guessed
    copy: "unknown", // LIKE: not followed
  });
  assert.ok(!("secret" in kinds), "PRIVATE is not bindable");
  assert.ok(!("o_ref" in kinds), "a reference is not bindable");
  assert.equal(kindOfType("STANDARD TABLE OF string WITH EMPTY KEY"), "table");
  assert.equal(kindOfType("string_table"), "table");
  assert.equal(kindOfType("c LENGTH 10"), "text");
  assert.equal(kindOfType("zif_x=>ty_y"), "unknown");
});

test("a member's accept class: boolean, number, enum, text, table", () => {
  assert.equal(acceptClassOf("boolean", "properties", false), "boolean");
  assert.equal(acceptClassOf("int", "properties", false), "number");
  assert.equal(acceptClassOf("float", "properties", false), "number");
  assert.equal(acceptClassOf("sap.m.ButtonType", "properties", true), "enum");
  assert.equal(acceptClassOf("sap.ui.core.CSSSize", "properties", false), "text");
  assert.equal(acceptClassOf("string[]", "properties", false), "table");
  assert.equal(acceptClassOf("sap.m.ListItemBase", "aggregations", false), "table");
  assert.equal(acceptClassOf(undefined, "events", false), undefined, "an event is wired, not bound");
});

test("the offers per class: what fits, then the unknown-typed ones disabled", () => {
  const offers = bindOffersByClass(attributeChoices(SOURCE));
  const names = (cls: keyof typeof offers) =>
    offers[cls].filter((o) => o.enabled).map((o) => o.name);
  assert.deepEqual(names("boolean"), ["visible", "shown"]);
  assert.deepEqual(names("number"), ["count", "amount"]);
  assert.deepEqual(names("text"), ["name", "count", "amount"]);
  assert.deepEqual(names("enum"), ["name"]);
  assert.deepEqual(names("table"), ["t_rows"]);
  const disabled = offers.boolean.filter((o) => !o.enabled);
  assert.deepEqual(disabled.map((o) => o.name), ["ddic", "copy"]);
  assert.equal(disabled[0].note, "type not known here");
});

test("bind: a literal becomes client->_bind( attribute ), and the view binds it", () => {
  const button = callAt(SOURCE, "`Press me`");
  const edit = bindEdit(SOURCE, button, "text", "name", "text");
  assert.ok(!isRefusal(edit), isRefusal(edit) ? edit.error : "");
  const out = apply(SOURCE, [edit]);
  assert.ok(out.includes(")->a( n = `text`  v = client->_bind( name )\n"), out);
  assert.ok(!/_bind_edit/i.test(out), "never the removed binder");
  assert.ok(attrsOf(out, "Button").some(([k, v]) => k === "text" && v === "{/NAME}"));
});

test("bind: a member not written yet is appended as an a( ) line", () => {
  const button = callAt(SOURCE, "`Press me`");
  const out = apply(SOURCE, [bindEdit(SOURCE, button, "visible", "visible", "boolean") as SpanEdit]);
  assert.ok(
    out.includes(
      "                )->a( n = `press` v = client->_event( `GO` )\n" +
        "                )->a( n = `visible` v = client->_bind( visible )\n"
    ),
    out
  );
});

test("bind: switching the attribute, and back to a literal", () => {
  const input = callAt(SOURCE, "`Input`");
  assert.equal(boundAttributeOf(input.attrs[0].value), "name");
  const switched = apply(SOURCE, [bindEdit(SOURCE, input, "value", "count", "text") as SpanEdit]);
  assert.ok(switched.includes(")->a( n = `value` v = client->_bind( count ) )."), switched);
  const literal = apply(SOURCE, [unbindEdit(SOURCE, input, "value", "") as SpanEdit]);
  assert.ok(literal.includes(")->a( n = `value` v = `` )."), literal);
  const back = unbindEdit(SOURCE, input, "value", "it's `x`");
  assert.ok(!isRefusal(back));
  assert.ok(apply(SOURCE, [back]).includes("v = `it's ``x``` )."), "the literal is escaped");
});

test("bind refuses: unknown type, a type that does not fit, not public, an expression", () => {
  const button = callAt(SOURCE, "`Press me`");
  const unknown = bindEdit(SOURCE, button, "text", "ddic", "text");
  assert.ok(isRefusal(unknown) && /type of `ddic` \(zde_something\) is not known/.test(unknown.error));
  const wrong = bindEdit(SOURCE, button, "enabled", "name", "boolean");
  assert.ok(isRefusal(wrong) && /holds text/.test(wrong.error), JSON.stringify(wrong));
  const table = bindEdit(SOURCE, button, "text", "t_rows", "text");
  assert.ok(isRefusal(table));
  const hidden = bindEdit(SOURCE, button, "text", "secret", "text");
  assert.ok(isRefusal(hidden) && /not a public instance attribute/.test(hidden.error));
  const event = bindEdit(SOURCE, button, "press", "name", "text");
  assert.ok(isRefusal(event) && /expression/.test(event.error), "the event wire is not clobbered");
  assert.ok(isRefusal(unbindEdit(SOURCE, button, "press", "")), "and not unbound either");
  assert.ok(isRefusal(unbindEdit(SOURCE, button, "text", "")), "a literal has nothing to unbind");
});

test("the client is called what the class calls it", () => {
  assert.equal(clientNameOf(SOURCE), "client");
  assert.equal(clientNameOf("x = mo_client->_event( `A` )."), "mo_client");
  assert.equal(clientNameOf("x = me->client->_bind( a )."), "me->client");
  assert.equal(clientNameOf("\" client2->_bind( a ) in a comment"), "client");
  const other = SOURCE.replace(/client->_(bind|event)/g, "mo_client->_$1");
  const edit = bindEdit(other, callAt(other, "`Press me`"), "text", "name", "text") as SpanEdit;
  assert.equal(edit.text, "mo_client->_bind( name )");
});

test("event: the wire and a WHEN branch before WHEN OTHERS", () => {
  const page = callAt(SOURCE, "`Page`");
  assert.equal(defaultEventName(page, "navButtonPress"), "PAGE_NAVBUTTONPRESS");
  const input = callAt(SOURCE, "`Input`");
  const plan = addEventEdits(SOURCE, input, "submit", "INPUT_SUBMIT");
  assert.ok(!isRefusal(plan), isRefusal(plan) ? plan.error : "");
  assert.equal(plan.handler, "added");
  const out = apply(SOURCE, plan.edits);
  assert.ok(
    out.includes(
      "                )->a( n = `value` v = client->_bind( name )\n" +
        "                )->a( n = `submit` v = client->_event( `INPUT_SUBMIT` ) )."
    ),
    out
  );
  assert.ok(
    out.includes(
      "      WHEN `GO`.\n        go( ).\n" +
        "      WHEN `INPUT_SUBMIT`.\n" +
        '        " handle INPUT_SUBMIT\n' +
        "      WHEN OTHERS.\n"
    ),
    out
  );
  assert.ok(attrsOf(out, "Input").some(([k]) => k === "submit"));
});

test("event: the default name follows the control's id", () => {
  const button = callAt(SOURCE, "`Press me`");
  assert.equal(defaultEventName(button, "press"), "SAVE_BTN_PRESS");
});

test("event: a name handled already gets no second branch; no dispatcher, no branch", () => {
  const input = callAt(SOURCE, "`Input`");
  const shared = addEventEdits(SOURCE, input, "submit", "GO");
  assert.ok(!isRefusal(shared));
  assert.equal(shared.handler, "exists");
  assert.equal(shared.edits.length, 1);
  const noCase = SOURCE.replace(/ {4}CASE[\s\S]*ENDCASE\.\n/, "");
  const lone = addEventEdits(noCase, callAt(noCase, "`Input`"), "submit", "X");
  assert.ok(!isRefusal(lone));
  assert.equal(lone.handler, "none");
  assert.equal(lone.edits.length, 1);
});

test("event refuses: a wired event, an invalid name", () => {
  const button = callAt(SOURCE, "`Press me`");
  const wired = addEventEdits(SOURCE, button, "press", "OTHER");
  assert.ok(isRefusal(wired) && /written on this control already/.test(wired.error));
  assert.ok(eventNameError("1ABC"));
  assert.ok(eventNameError("A B"));
  assert.ok(eventNameError(""));
  assert.equal(eventNameError("SAVE_2"), undefined);
  assert.ok(isRefusal(addEventEdits(SOURCE, callAt(SOURCE, "`Input`"), "submit", "a b")));
});

test("attributeChoices: a long commented-out block costs one pass, not one per line", () => {
  const block = "* lv_x = do_something( iv_a = 1 ).\n".repeat(10_000);
  const source =
    block +
    "CLASS zcl_a DEFINITION PUBLIC.\n  PUBLIC SECTION.\n    DATA mv_a TYPE string.\n" +
    block +
    "  PRIVATE SECTION.\n    DATA mv_b TYPE string.\nENDCLASS.\n";
  const started = Date.now();
  assert.deepEqual(attributeChoices(source), [{ name: "mv_a", type: "string", kind: "text" }]);
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
});
