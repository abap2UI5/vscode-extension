import { test } from "node:test";
import assert from "node:assert/strict";
import { controlCallAt } from "../context";
import { removeAttributeEdit, sameMessage, setAttributeEdit, setExpressionEdit } from "../propedit";
import { APP_TEMPLATES } from "../template";
import { prepareAbap } from "@abap2ui5/linter/reconstruct";
import type { ViewNode } from "@abap2ui5/linter/reconstruct";

const SOURCE = `CLASS zcl_x DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
    DATA mv_value TYPE string.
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
                )->a( n = \`text\`  v = \`Press me\`
                )->a( n = \`press\` v = client->_event( \`GO\` )
            )->tag( \`Input\`
                )->a( n = \`value\` v = client->_bind( mv_value ) ).
    client->view_display( view->stringify( ) ).
  ENDMETHOD.
ENDCLASS.`;

function apply(source: string, edit: { start: number; end: number; text: string }): string {
  return source.slice(0, edit.start) + edit.text + source.slice(edit.end);
}

test("controlCallAt finds the control block under the cursor", () => {
  const at = SOURCE.indexOf("`Press me`");
  const call = controlCallAt(SOURCE, at)!;
  assert.equal(call.label, "Button");
  assert.equal(call.control, "sap.m.Button");
  assert.equal(call.attrs.length, 2);
  assert.deepEqual(
    call.attrs.map((a) => [a.name, a.literal]),
    [
      ["text", true],
      ["press", false],
    ]
  );
  assert.equal(call.attrs[1].value, "client->_event( `GO` )");
});

test("controlCallAt resolves the namespace of the root", () => {
  const call = controlCallAt(SOURCE, SOURCE.indexOf("`View`"))!;
  assert.equal(call.control, "sap.ui.core.mvc.View");
});

test("the cursor outside any control block finds nothing", () => {
  assert.equal(controlCallAt(SOURCE, SOURCE.indexOf("view_display")), undefined);
  assert.equal(controlCallAt(SOURCE, 0), undefined);
});

test("setAttributeEdit rewrites an existing literal in place", () => {
  const call = controlCallAt(SOURCE, SOURCE.indexOf("`Press me`"))!;
  const edit = setAttributeEdit(SOURCE, call, "text", "Go!")!;
  const next = apply(SOURCE, edit);
  assert.ok(next.includes("n = `text`  v = `Go!`"));
  assert.ok(!next.includes("Press me"));
});

test("setAttributeEdit escapes the literal's quote", () => {
  const call = controlCallAt(SOURCE, SOURCE.indexOf("`Press me`"))!;
  const edit = setAttributeEdit(SOURCE, call, "text", "a ` b")!;
  assert.equal(edit.text, "a `` b");
});

test("setAttributeEdit appends a new chain line for an unset member", () => {
  const call = controlCallAt(SOURCE, SOURCE.indexOf("`Press me`"))!;
  const edit = setAttributeEdit(SOURCE, call, "enabled", "false")!;
  const next = apply(SOURCE, edit);
  assert.ok(
    next.includes(
      ")->a( n = `press` v = client->_event( `GO` )\n" +
        "                )->a( n = `enabled` v = `false`\n"
    ),
    next.slice(edit.start - 120, edit.start + 120)
  );
});

test("an expression value is not rewritten", () => {
  const call = controlCallAt(SOURCE, SOURCE.indexOf("`Press me`"))!;
  assert.equal(setAttributeEdit(SOURCE, call, "press", "GO2"), undefined);
});

test("removeAttributeEdit drops the whole chain line", () => {
  const call = controlCallAt(SOURCE, SOURCE.indexOf("`Press me`"))!;
  const edit = removeAttributeEdit(SOURCE, call, "text")!;
  const next = apply(SOURCE, edit);
  assert.ok(!next.includes("Press me"));
  // the chain stays intact: tag directly followed by the press attribute
  assert.ok(
    next.includes(")->tag( `Button`\n                )->a( n = `press`")
  );
});

test("a control with no attributes appends one step under its own line", () => {
  const source = `    view->ele( n = \`View\` ns = \`mvc\`
        )->a( n = \`xmlns\` v = \`sap.m\`
        )->tag( \`Text\`
        )->end( ).`;
  const call = controlCallAt(source, source.indexOf("`Text`"))!;
  assert.equal(call.attrs.length, 0);
  const edit = setAttributeEdit(source, call, "text", "hi")!;
  const next = apply(source, edit);
  assert.ok(
    next.includes(")->tag( `Text`\n            )->a( n = `text` v = `hi`\n")
  );
});

test("the last attribute of a chain can be removed too", () => {
  // its `)` sits on its own line (`)->a( … ).`), which used to be refused as
  // "not chain style" - and that is the shape of the final attribute of
  // every chain, not an exotic layout
  const call = controlCallAt(SOURCE, SOURCE.indexOf("mv_value )"))!;
  const edit = removeAttributeEdit(SOURCE, call, "value");
  assert.ok(edit, "the edit is offered");
  const next = apply(SOURCE, edit!);
  assert.ok(!next.includes("n = `value`"), "the attribute is gone");
  // the chain still closes and the statement still ends - on the line of
  // the call that is now the last one, not on a line holding only `).`
  assert.ok(next.includes(")->tag( `Input` ).\n"), next);
  assert.ok(!/^\s*\)\.\s*$/m.test(next), next);
  // and the parens still balance
  const parens = (s: string, ch: string) => s.split(ch).length - 1;
  const chain = next.slice(next.indexOf("DATA(view)"), next.indexOf("client->view_display"));
  assert.equal(parens(chain, "("), parens(chain, ")"));
});

test("a value that would cross ABAP's 255-character line limit is refused", () => {
  const long = "x".repeat(300);
  const call = controlCallAt(SOURCE, SOURCE.indexOf("`Press me`"))!;
  // in place - the rewritten line would not survive an abapGit import
  assert.equal(setAttributeEdit(SOURCE, call, "text", long), undefined);
  // appended - the new line would not either
  assert.equal(setAttributeEdit(SOURCE, call, "enabled", long), undefined);
  // and a value that fits still goes through
  assert.ok(setAttributeEdit(SOURCE, call, "text", "x".repeat(100)));
});

test("rewriting a value with a doubled quote replaces all of it", () => {
  /*
   * The literal's span used to stop at the first half of a doubled quote, so
   * the editor showed "it" for `it``s fine` and writing "hello" produced
   * `hello``s fine` - silent corruption of the source it was asked to edit.
   */
  const source =
    "    view->tag( n = `Text` )->a( n = `text` v = `it``s fine` ).";
  const call = controlCallAt(source, source.indexOf("Text` )"));
  assert.ok(call);
  const attr = call.attrs.find((a) => a.name === "text");
  assert.equal(attr?.value, "it`s fine");

  const edit = setAttributeEdit(source, call, "text", "hello");
  assert.ok(edit);
  const after = source.slice(0, edit.start) + edit.text + source.slice(edit.end);
  assert.equal(
    after,
    "    view->tag( n = `Text` )->a( n = `text` v = `hello` )."
  );
});

test("a new value containing a quote is written escaped", () => {
  const source = "    view->tag( n = `Text` )->a( n = `text` v = `plain` ).";
  const call = controlCallAt(source, source.indexOf("Text` )"));
  assert.ok(call);
  const edit = setAttributeEdit(source, call, "text", "it`s fine");
  assert.ok(edit);
  const after = source.slice(0, edit.start) + edit.text + source.slice(edit.end);
  assert.equal(
    after,
    "    view->tag( n = `Text` )->a( n = `text` v = `it``s fine` )."
  );
  // and it reads back as what was asked for - the round trip closes
  const reread = controlCallAt(after, after.indexOf("Text` )"));
  assert.equal(
    reread?.attrs.find((a) => a.name === "text")?.value,
    "it`s fine"
  );
});

/*
 * Two a-calls on one line. The guard used to check only that the LINE started
 * with an a-call, never that it was the attribute's own - so removing the
 * second one cut the whole line, first attribute included, and the
 * same-line-close variant left nothing but `).` behind.
 */
const SHARED = `    view->ele( \`Page\`
        )->tag( \`Input\`
            )->a( n = \`text\` v = \`Hello\` )->a( n = \`type\` v = \`Email\`
        )->tag( \`Button\`
            )->a( n = \`text\` v = \`Go\` )->a( n = \`type\` v = \`Emphasized\` ).`;

test("removing a later a-call on a shared line keeps the first one", () => {
  const call = controlCallAt(SHARED, SHARED.indexOf("`Email`"))!;
  assert.equal(call.label, "Input");
  const edit = removeAttributeEdit(SHARED, call, "type");
  assert.ok(edit, "the edit is offered");
  const next = apply(SHARED, edit!);
  assert.ok(
    next.includes(
      ")->tag( `Input`\n            )->a( n = `text` v = `Hello`\n        )->tag( `Button`"
    ),
    next
  );
  assert.ok(!next.includes("Email"));
});

test("removing a later a-call that closes on its own line keeps the first one", () => {
  const call = controlCallAt(SHARED, SHARED.indexOf("`Emphasized`"))!;
  assert.equal(call.label, "Button");
  const edit = removeAttributeEdit(SHARED, call, "type");
  assert.ok(edit, "the edit is offered");
  const next = apply(SHARED, edit!);
  assert.ok(next.endsWith(")->a( n = `text` v = `Go` )."), next);
  assert.ok(!next.includes("Emphasized"));
  const parens = (s: string, ch: string) => s.split(ch).length - 1;
  assert.equal(parens(next, "("), parens(next, ")"));
});

test("removing the first a-call of a shared line leaves the second in place", () => {
  const call = controlCallAt(SHARED, SHARED.indexOf("`Email`"))!;
  const next = apply(SHARED, removeAttributeEdit(SHARED, call, "text")!);
  assert.ok(
    next.includes(")->tag( `Input`\n            )->a( n = `type` v = `Email`\n"),
    next
  );
  assert.ok(!next.includes("Hello"));
});

test("the normal shape still drops the whole line", () => {
  // the guard must not refuse the usual line-per-attribute layout
  const call = controlCallAt(SOURCE, SOURCE.indexOf("`Press me`"))!;
  const edit = removeAttributeEdit(SOURCE, call, "text")!;
  const lineStart = SOURCE.lastIndexOf("\n", SOURCE.indexOf("`Press me`")) + 1;
  assert.equal(edit.start, lineStart);
  assert.equal(SOURCE[edit.end - 1], "\n");
});

test("the last control of every template chain takes a new attribute", () => {
  /*
   * Its block ends `)->a( … ).` - the close on the same line as the a-call -
   * which used to make appendAt -1, so "add attribute" was refused on the
   * LAST control of every chain, in all five templates.
   */
  for (const template of APP_TEMPLATES) {
    const source = template.source;
    const ends = [...source.matchAll(/^[ \t]*\)->(?:a|tag)\( .*\)\.$/gm)];
    assert.ok(ends.length > 0, `${template.id}: has chain ends`);
    for (const end of ends) {
      const call = controlCallAt(source, end.index + end[0].indexOf("->") + 2);
      assert.ok(call, `${template.id}: a control at the chain end`);
      assert.ok(call.appendAt >= 0, `${template.id}: appendAt for ${call.label}`);
      const edit = setAttributeEdit(source, call, "zz_probe", "1");
      assert.ok(edit, `${template.id}: the edit is offered for ${call.label}`);
      const next = apply(source, edit);
      // the new line sits between the block's last line and its ` ).`
      const stripped = end[0].replace(/\s*\)\.$/, "");
      const indent = /^[ \t]*/.exec(end[0])![0] + (call.attrs.length ? "" : "    ");
      assert.ok(
        next.includes(`${stripped}\n${indent})->a( n = \`zz_probe\` v = \`1\` ).`),
        `${template.id}:\n${next.slice(edit.start - 200, edit.start + 120)}`
      );
      // and the linter's reconstruction puts it on that very control
      const owners: string[] = [];
      const walk = (node: ViewNode): void => {
        if (node.name !== null && node.attrs.some(([key]) => key === "zz_probe")) {
          owners.push(node.name);
        }
        node.children.forEach(walk);
      };
      prepareAbap(next).nodes.forEach(walk);
      assert.deepEqual(owners, [call.label.replace(/^.*:/, "")], template.id);
    }
  }
});

test("a multi-line value keeps its continuation lines together", () => {
  // the close `)` here opens the last line of the VALUE, not a chain line of
  // its own - inserting at the newline before it split the `&&` off its literal
  const source = [
    "    view->tag( `Text`",
    "        )->a( n = `text` v = `aaa`",
    "            && `bbb` ).",
  ].join("\n");
  const call = controlCallAt(source, source.indexOf("Text`"))!;
  const edit = setAttributeEdit(source, call, "zz_probe", "1")!;
  assert.ok(edit);
  assert.equal(
    apply(source, edit),
    [
      "    view->tag( `Text`",
      "        )->a( n = `text` v = `aaa`",
      "            && `bbb`",
      "        )->a( n = `zz_probe` v = `1` ).",
    ].join("\n")
  );
});

test("removing an a-call whose arguments run onto a second line takes both", () => {
  // regression: its `)` ends the second line instead of opening it, but the
  // edit dropped only the first line and left `v = … ).` dangling in the chain
  const source = [
    "    view->tag( `Text`",
    "        )->a( n = `text`",
    "              v = `a long value` ).",
  ].join("\n");
  const call = controlCallAt(source, source.indexOf("Text`"))!;
  const edit = removeAttributeEdit(source, call, "text");
  assert.ok(edit, "the edit is offered");
  assert.equal(apply(source, edit!), "    view->tag( `Text` ).");
});

test("removing the last attribute leaves no line holding only the closing paren", () => {
  const source = [
    "    view->tag( `Input`",
    "        )->a( n = `value` v = `x`",
    "        )->a( n = `type` v = `Email` ).",
    "    client->view_display( view->stringify( ) ).",
  ].join("\n");
  const call = controlCallAt(source, source.indexOf("Input`"))!;
  const next = apply(source, removeAttributeEdit(source, call, "type")!);
  assert.equal(
    next,
    [
      "    view->tag( `Input`",
      "        )->a( n = `value` v = `x` ).",
      "    client->view_display( view->stringify( ) ).",
    ].join("\n")
  );
  // and CRLF: the `\r` of the line the paren moves onto stays its line end
  const crlf = source.replace(/\n/g, "\r\n");
  const crlfCall = controlCallAt(crlf, crlf.indexOf("Input`"))!;
  assert.equal(
    apply(crlf, removeAttributeEdit(crlf, crlfCall, "type")!),
    next.replace(/\n/g, "\r\n")
  );
});

test("the paren does not move onto a line that ends in a comment", () => {
  const source = [
    "    view->tag( `Input`",
    "        )->a( n = `value` v = `x` \" keep",
    "        )->a( n = `type` v = `Email` ).",
  ].join("\n");
  const call = controlCallAt(source, source.indexOf("Input`"))!;
  const next = apply(source, removeAttributeEdit(source, call, "type")!);
  // moved up, the `)` would be commented out and the chain left open
  assert.equal(
    next,
    [
      "    view->tag( `Input`",
      "        )->a( n = `value` v = `x` \" keep",
      "        ).",
    ].join("\n")
  );
});

test("removing a middle attribute keeps the blank line that follows it", () => {
  const source = [
    "    view->ele( n = `View` ns = `mvc`",
    "        )->a( n = `xmlns` v = `sap.m`",
    "        )->a( n = `xmlns:mvc` v = `sap.ui.core.mvc`",
    "",
    "        )->ele( n = `Page`",
    "        )->a( n = `title` v = `x` ).",
  ].join("\n");
  const call = controlCallAt(source, source.indexOf("`View`"))!;
  const next = apply(source, removeAttributeEdit(source, call, "xmlns:mvc")!);
  assert.equal(
    next,
    [
      "    view->ele( n = `View` ns = `mvc`",
      "        )->a( n = `xmlns` v = `sap.m`",
      "",
      "        )->ele( n = `Page`",
      "        )->a( n = `title` v = `x` ).",
    ].join("\n")
  );
});

test("the Control Properties view skips a post that says what the webview already shows", () => {
  // every cursor pause used to post `{ type: "none" }` again
  const none = { type: "none", reason: "Place the cursor on an ele( ) call" };
  assert.ok(sameMessage(none, { ...none }), "an identical message is not sent again");
  assert.ok(!sameMessage(none, { ...none, reason: "Open an ABAP class" }));
  assert.ok(!sameMessage(undefined, none), "nothing posted yet: the first message goes out");
  const form = { type: "control", tokenStart: 120, rows: [{ name: "text", value: "a" }], addable: [] };
  assert.ok(sameMessage(form, JSON.parse(JSON.stringify(form))));
  assert.ok(!sameMessage(form, { ...form, tokenStart: 121 }), "another control is another form");
  assert.ok(
    !sameMessage(form, { ...form, rows: [{ name: "text", value: "b" }] }),
    "a changed value re-renders the form"
  );
  // a value JSON cannot express is never "the same" - a skipped post is the
  // one failure mode this must not have
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  const otherCyclic: Record<string, unknown> = {};
  otherCyclic.self = otherCyclic;
  assert.ok(!sameMessage(cyclic, otherCyclic));
  assert.ok(!sameMessage({ a: 1 }, { a: () => 1 }));
});

// ---------------------------------------------------------------------------
// Refusals: what the form must not touch
// ---------------------------------------------------------------------------

const ONE_LINE = "    view->tag( `Input` )->a( n = `value` v = `x` )->a( n = `type` v = `Email` ).";

test("a chain written on one line takes no appended attribute and gives none up", () => {
  const call = controlCallAt(ONE_LINE, ONE_LINE.indexOf("Input`"))!;
  assert.equal(call.label, "Input");
  assert.equal(call.appendAt, -1, "no line-per-segment layout to slide a line into");
  assert.equal(setAttributeEdit(ONE_LINE, call, "placeholder", "Mail"), undefined);
  // the a-call does not open its line: cutting lines would take the control
  assert.equal(removeAttributeEdit(ONE_LINE, call, "type"), undefined);
  // rewriting a literal in place needs no layout at all
  const edit = setAttributeEdit(ONE_LINE, call, "type", "Tel")!;
  assert.equal(apply(ONE_LINE, edit), ONE_LINE.replace("`Email`", "`Tel`"));
});

test("removing an attribute the control does not carry is no edit", () => {
  const call = controlCallAt(SOURCE, SOURCE.indexOf("`Press me`"))!;
  assert.equal(removeAttributeEdit(SOURCE, call, "icon"), undefined);
  // the lookup is case-insensitive, as ABAP names are
  assert.ok(removeAttributeEdit(SOURCE, call, "TEXT"));
});

test("a later a-call on a shared line whose arguments wrap goes with its lines", () => {
  const wrapped = (close: string) =>
    [
      "    view->tag( `Input`",
      "        )->a( n = `value` v = `x` )->a( n = `type`",
      `            v = \`Email\`${close}`,
    ].join("\n");
  // its `)` opens the next line: the call and its continuation line go,
  // and that `)` takes over closing `value`
  const opening = wrapped("\n        )->tag( `Button` ).");
  const call = controlCallAt(opening, opening.indexOf("Input`"))!;
  assert.deepEqual(
    call.attrs.map((a) => a.name),
    ["value", "type"]
  );
  assert.equal(
    apply(opening, removeAttributeEdit(opening, call, "type")!),
    "    view->tag( `Input`\n        )->a( n = `value` v = `x`\n        )->tag( `Button` )."
  );
  // its `)` sits behind the value instead: no cut keeps the chain intact
  const trailing = wrapped(" )->tag( `Button` ).");
  const other = controlCallAt(trailing, trailing.indexOf("Input`"))!;
  assert.equal(other.attrs.length, 2);
  assert.equal(removeAttributeEdit(trailing, other, "type"), undefined);
});

test("the paren does not move up onto a blank line or a whole-line comment", () => {
  for (const above of ["", "* the type comes last"]) {
    const source = [
      "    view->tag( `Input`",
      "        )->a( n = `value` v = `x`",
      above,
      "        )->a( n = `type` v = `Email` ).",
    ].join("\n");
    const call = controlCallAt(source, source.indexOf("Input`"))!;
    const next = apply(source, removeAttributeEdit(source, call, "type")!);
    // the plain cut: the `)` stays on its own line, the line above untouched
    assert.equal(
      next,
      ["    view->tag( `Input`", "        )->a( n = `value` v = `x`", above, "        )."].join(
        "\n"
      ),
      JSON.stringify(above)
    );
  }
});

test("a message is the same as itself, and nothing is the same as nothing", () => {
  const form = { type: "control", rows: [] };
  assert.ok(sameMessage(form, form));
  assert.ok(sameMessage(undefined, undefined));
  assert.ok(!sameMessage(form, undefined));
});

test("an attribute of a chain written in upper case can be removed, as it can be added", () => {
  // ABAP is case-insensitive and the chain parser reads `)->A(` as an
  // attribute call - the removal used to match lower case only and refuse
  const upper = SOURCE.replace(/\)->a\(/g, ")->A(");
  const call = controlCallAt(upper, upper.indexOf("`Press me`"))!;
  const edit = removeAttributeEdit(upper, call, "text");
  assert.ok(edit, "the edit is offered");
  const next = apply(upper, edit!);
  assert.ok(!next.includes("Press me"));
  assert.ok(next.includes(")->tag( `Button`\n                )->A( n = `press`"), next);
  const last = controlCallAt(upper, upper.indexOf("mv_value )"))!;
  const tail = removeAttributeEdit(upper, last, "value");
  assert.ok(tail, "the last attribute too");
  assert.ok(apply(upper, tail!).includes(")->tag( `Input` ).\n"));
});

test("an attribute written with b = or t = is not written a second time", () => {
  // the builder takes a boolean as `b =` and a text as `t =` - the form does
  // not list those, so it offered the property as unset and appended a second
  // `a( )` of the same name, which the builder answers with an exception
  const source = SOURCE.replace(
    "v = `Press me`",
    "v = `Press me`\n                )->a( n = `enabled` b = mv_on\n                )->a( n = 'tooltip' t = mv_tip"
  );
  const call = controlCallAt(source, source.indexOf("`Press me`"))!;
  assert.equal(setAttributeEdit(source, call, "enabled", "true"), undefined);
  assert.equal(setExpressionEdit(source, call, "tooltip", "client->_bind( mv_value )"), undefined);
  // another attribute still goes in, and so does one only a neighbour has
  assert.ok(setAttributeEdit(source, call, "width", "5rem"));
  const input = controlCallAt(source, source.indexOf("`Input`"))!;
  assert.ok(setAttributeEdit(source, input, "enabled", "true"));
});
