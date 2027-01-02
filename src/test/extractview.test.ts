import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareAbap } from "@abap2ui5/linter/reconstruct";
import type { ViewNode } from "@abap2ui5/linter/reconstruct";
import { ExtractPlan, planExtract } from "../extractview";

/*
 * Moving the tail of a chain into a method. What is asserted is what would
 * otherwise have to be checked by hand every time: that the halves are both
 * balanced ABAP, that the handle is passed rather than invented twice, and
 * that everything the planner will not do is refused with a reason.
 */

const SOURCE = `CLASS zcl_app DEFINITION PUBLIC.

  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
    DATA name TYPE string.

  PROTECTED SECTION.
    DATA client TYPE REF TO z2ui5_if_client.

ENDCLASS.

CLASS zcl_app IMPLEMENTATION.

  METHOD z2ui5_if_app~main.

    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).

    view->ele( n = \`View\` ns = \`mvc\`
        )->a( n = \`xmlns\` v = \`sap.m\`
        )->ele( n = \`Page\` )->a( n = \`title\` v = \`Demo\`
        )->ele( n = \`content\`
        )->tag( n = \`Button\` )->a( n = \`text\` v = \`Go\` ).

    client->view_display( view->stringify( ) ).

  ENDMETHOD.

ENDCLASS.`;

/** Apply a plan the way the command does - back to front. */
function apply(source: string, plan: ExtractPlan): string {
  let out = source;
  for (const edit of plan.edits) {
    out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
  }
  return out;
}

function planAt(source: string, marker: string, name = "render_button") {
  const plan = planExtract(source, source.indexOf(marker), name);
  assert.ok(!("error" in plan), `refused: ${"error" in plan ? plan.error : ""}`);
  return plan as ExtractPlan;
}

test("the tail becomes a method and the head keeps a handle", () => {
  const out = apply(SOURCE, planAt(SOURCE, ")->tag( n = `Button`"));
  // the head is captured and closed
  assert.ok(out.includes("DATA(content) = view->ele( n = `View`"));
  // the call takes the handle
  assert.ok(out.includes("render_button( content )."));
  // the method exists, is declared, and hangs off the parameter
  assert.ok(out.includes("METHODS render_button"));
  assert.ok(out.includes("box           TYPE REF TO z2ui5_cl_ui5_view_builder"));
  assert.ok(out.includes("result = box->tag( n = `Button` )"));
  assert.ok(out.includes("ENDMETHOD."));
});

test("both halves stay balanced ABAP", () => {
  const out = apply(SOURCE, planAt(SOURCE, ")->ele( n = `content`"));
  const opens = (out.match(/\(/g) ?? []).length;
  const closes = (out.match(/\)/g) ?? []).length;
  assert.equal(opens, closes);
  // the chain that was one statement is now two, each ending in a period
  assert.ok(/\)\.\n\n\s+render_button\( content \)\./.test(out));
});

test("a chain already captured keeps its own handle", () => {
  const captured = SOURCE.replace("    view->ele( n = `View`", "    DATA(page) = view->ele( n = `View`");
  const plan = planAt(captured, ")->tag( n = `Button`");
  assert.equal(plan.handle, "page");
  const out = apply(captured, plan);
  assert.ok(out.includes("render_button( page )."));
  // no second capture of the same chain
  assert.ok(!out.includes("DATA(content)"));
});

test("the extracted block keeps the shape of the tree it draws", () => {
  const out = apply(SOURCE, planAt(SOURCE, ")->ele( n = `Page`"));
  const body = out.slice(out.indexOf("METHOD render_button"));
  const first = body.split("\n").find((l) => l.includes("result = box"));
  assert.ok(first);
  // the statement starts at the method's own indent, and every continuation
  // line of the chain stays deeper than it - which is the only picture of the
  // view's tree a chain has
  assert.equal(/^[ \t]*/.exec(first)?.[0].length, 4);
  const continuations = body
    .split("\n")
    .filter((l) => l.trimStart().startsWith(")->"))
    .map((l) => /^[ \t]*/.exec(l)?.[0].length ?? 0);
  assert.ok(continuations.length >= 2);
  assert.ok(
    continuations.every((indent) => indent > 4),
    `continuations stay deeper than the statement (${continuations.join(",")})`
  );
});

// ---------------------------------------------------------------------------
// What it refuses
// ---------------------------------------------------------------------------

test("a cursor outside a chain is refused, not guessed at", () => {
  const plan = planExtract(SOURCE, SOURCE.indexOf("DATA name TYPE string"), "render_x");
  assert.ok("error" in plan && /not a view builder chain/.test(plan.error));
});

test("a name that is not a name, or one already taken, is refused", () => {
  const bad = planExtract(SOURCE, SOURCE.indexOf(")->tag("), "2fast");
  assert.ok("error" in bad && /method name/i.test(bad.error));
  const taken = planExtract(
    SOURCE.replace("  PROTECTED SECTION.", "  PROTECTED SECTION.\n    METHODS render_button."),
    SOURCE.indexOf(")->tag("),
    "render_button"
  );
  assert.ok("error" in taken && /already declares/.test(taken.error));
});

test("a 30-character name - ABAP's limit - is a legal name", () => {
  const name = "render_the_whole_button_area_x"; // 30 characters
  assert.equal(name.length, 30);
  const plan = planExtract(SOURCE, SOURCE.indexOf(")->tag("), name);
  assert.ok(!("error" in plan), `refused: ${"error" in plan ? plan.error : ""}`);
});

test("a chained METHODS: declaration takes the name too", () => {
  // regression: `METHODS: view_display, render_button.` declares just as
  // well as the plain form, but the guard missed it - the plan then wrote a
  // second declaration and the class stopped compiling
  const taken = planExtract(
    SOURCE.replace(
      "  PROTECTED SECTION.",
      "  PROTECTED SECTION.\n    METHODS: view_display, render_button."
    ),
    SOURCE.indexOf(")->tag("),
    "render_button"
  );
  assert.ok("error" in taken && /already declares/.test(taken.error));
});

test("a method name in a comment declares nothing", () => {
  const plan = planExtract(
    SOURCE.replace(
      "  PROTECTED SECTION.",
      "  PROTECTED SECTION.\n    \" TODO write METHODS render_button here"
    ),
    SOURCE.indexOf(")->tag("),
    "render_button"
  );
  assert.ok(!("error" in plan), `refused: ${"error" in plan ? plan.error : ""}`);
});

test("a section named in a comment is not an insertion point", () => {
  // regression: `declarationPoint` searched the raw source, and a comment
  // mentioning `PROTECTED SECTION.` had the METHODS block inserted into its
  // middle - splitting the comment and leaving its tail behind as code
  const source = `CLASS zcl_app DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
    " later: move helpers to the PROTECTED SECTION. of this class
ENDCLASS.

CLASS zcl_app IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).
    view->ele( n = \`Page\`
        )->tag( n = \`Button\` )->a( n = \`text\` v = \`Go\` ).
    client->view_display( view->stringify( ) ).
  ENDMETHOD.
ENDCLASS.`;
  const out = apply(source, planAt(source, ")->tag("));
  // the comment line survives in one piece
  assert.ok(out.includes('" later: move helpers to the PROTECTED SECTION. of this class'));
  // and the declaration sits inside the definition, before its ENDCLASS
  const decl = out.indexOf("METHODS render_button");
  assert.ok(decl >= 0 && decl < out.indexOf("CLASS zcl_app IMPLEMENTATION"));
});

test("both halves land in the class the chain lives in", () => {
  // regression: the declaration went into the FIRST class with a section
  // (the base class) while the implementation went before the LAST
  // ENDCLASS - the halves ended up in different classes and neither compiled
  const source = `CLASS zcl_base DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
  PROTECTED SECTION.
    DATA client TYPE REF TO z2ui5_if_client.
ENDCLASS.
CLASS zcl_base IMPLEMENTATION.
ENDCLASS.

CLASS zcl_app DEFINITION PUBLIC INHERITING FROM zcl_base.
  PUBLIC SECTION.
ENDCLASS.
CLASS zcl_app IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).
    view->ele( n = \`Page\`
        )->tag( n = \`Button\` )->a( n = \`text\` v = \`Go\` ).
    client->view_display( view->stringify( ) ).
  ENDMETHOD.
ENDCLASS.`;
  const out = apply(source, planAt(source, ")->tag("));
  const decl = out.indexOf("METHODS render_button");
  const impl = out.indexOf("METHOD render_button.");
  assert.ok(decl > out.indexOf("CLASS zcl_app DEFINITION"), "declared in zcl_app");
  assert.ok(decl < out.indexOf("CLASS zcl_app IMPLEMENTATION"), "declared in the definition");
  assert.ok(impl > out.indexOf("CLASS zcl_app IMPLEMENTATION"), "implemented in zcl_app");
  // the base class is untouched
  assert.ok(!out.slice(0, out.indexOf("CLASS zcl_app")).includes("render_button"));
});

test("every edit says what it does, for a refactor preview", () => {
  const plan = planAt(SOURCE, ")->tag( n = `Button`");
  assert.ok(plan.edits.length >= 3);
  for (const edit of plan.edits) {
    assert.ok(edit.label.trim(), "each edit carries a label");
  }
  assert.ok(plan.edits.some((e) => /Declare render_button/.test(e.label)));
  assert.ok(plan.edits.some((e) => /Implement render_button/.test(e.label)));
});

test("the first call of a chain has no head to leave behind", () => {
  // `view->ele( )` - there is nothing before it to keep
  const plan = planExtract(SOURCE, SOURCE.indexOf("view->ele( n = `View`") + 4, "render_all");
  assert.ok("error" in plan && /No chain call starts here/.test(plan.error));
});

test("an apostrophe in a comment does not move the statement's end", () => {
  // regression: the literal scan ignored comments, so `don't` opened a
  // literal that ran on and every period after it was read as being inside
  // one - the statement then ran past its real end and the cut was wrong
  const source = `CLASS zcl_app DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
  PROTECTED SECTION.
ENDCLASS.

CLASS zcl_app IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
    " don't touch the layout below
    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).
    view->ele( n = \`Page\`
        )->ele( n = \`VBox\`
            )->a( n = \`text\` v = \`Hi\`
        )->end( ).
  ENDMETHOD.
ENDCLASS.`;
  const at = source.indexOf(")->ele( n = `VBox`");
  const plan = planExtract(source, at, "render_box");
  assert.ok(!("error" in plan), `refused: ${JSON.stringify(plan)}`);
});

test("a chain written inside client->view_display( ) is refused, not mangled", () => {
  /*
   * The classic one-statement style. Cut at a `)->`, the head keeps an
   * unclosed `view_display(` and the tail carries a `)` and a `stringify( )`
   * that belong to it - the result was a head that does not compile and a
   * method body with a foreign call and a spare paren.
   */
  const source = [
    "CLASS zcl_x DEFINITION PUBLIC.",
    "  PUBLIC SECTION.",
    "    INTERFACES z2ui5_if_app.",
    "ENDCLASS.",
    "",
    "CLASS zcl_x IMPLEMENTATION.",
    "  METHOD z2ui5_if_app~main.",
    "    client->view_display( z2ui5_cl_ui5_view_builder=>factory(",
    "      )->ele( `Page`",
    "      )->tag( `Button`",
    "      )->stringify( ) ).",
    "  ENDMETHOD.",
    "ENDCLASS.",
  ].join("\n");
  const plan = planExtract(source, source.indexOf(")->tag("), "build_button");
  assert.ok("error" in plan, "the shape was not refused");
  assert.match(plan.error, /inside another call/);
});

test("the same view captured in a variable extracts normally", () => {
  const source = [
    "CLASS zcl_x DEFINITION PUBLIC.",
    "  PUBLIC SECTION.",
    "    INTERFACES z2ui5_if_app.",
    "ENDCLASS.",
    "",
    "CLASS zcl_x IMPLEMENTATION.",
    "  METHOD z2ui5_if_app~main.",
    "    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).",
    "    view->ele( `Page`",
    "      )->tag( `Button`",
    "      )->a( n = `text` v = `Go` ).",
    "    client->view_display( view->stringify( ) ).",
    "  ENDMETHOD.",
    "ENDCLASS.",
  ].join("\n");
  const plan = planExtract(source, source.indexOf(")->tag("), "build_button");
  assert.ok(!("error" in plan), `refused: ${"error" in plan ? plan.error : ""}`);
});

test("a selection reaching past stringify is refused", () => {
  const source = [
    "CLASS zcl_x DEFINITION PUBLIC.",
    "  PUBLIC SECTION.",
    "    INTERFACES z2ui5_if_app.",
    "ENDCLASS.",
    "",
    "CLASS zcl_x IMPLEMENTATION.",
    "  METHOD z2ui5_if_app~main.",
    "    DATA(xml) = z2ui5_cl_ui5_view_builder=>factory(",
    "      )->ele( `Page`",
    "      )->tag( `Button`",
    "      )->stringify( ).",
    "  ENDMETHOD.",
    "ENDCLASS.",
  ].join("\n");
  const plan = planExtract(source, source.indexOf(")->tag("), "build_button");
  assert.ok("error" in plan);
  assert.match(plan.error, /stringify/);
});

test("a method name may start with an underscore, like the framework's own", () => {
  const { methodNameError } = require("../extractview") as typeof import("../extractview");
  assert.equal(methodNameError("_render_section"), undefined);
  assert.equal(methodNameError("render_section"), undefined);
  assert.match(methodNameError("2fast") ?? "", /starts with a letter or _/);
  assert.match(methodNameError("a".repeat(31)) ?? "", /at most 30 characters/);
  assert.match(methodNameError("with-dash") ?? "", /letters, digits and _/);
  // the plan applies the same rule - the input box and the refusal used to
  // carry two copies, and both rejected the leading `_`
  const plan = planExtract(SOURCE, SOURCE.indexOf(")->tag("), "_render_button");
  assert.ok(!("error" in plan), "error" in plan ? plan.error : "");
});

test("a comment above the chain is not part of the head", () => {
  /*
   * regression: the head is the raw text after the previous period, so it
   * began with the comment line. The capture test did not match, and
   * `DATA(content) = ` went in front of the comment - into it, for a `"`
   * comment - so a chain already captured as `view` was captured a second
   * time and the statement no longer compiled.
   */
  const source = [
    "CLASS zcl_x DEFINITION PUBLIC.",
    "  PUBLIC SECTION.",
    "    INTERFACES z2ui5_if_app.",
    "ENDCLASS.",
    "",
    "CLASS zcl_x IMPLEMENTATION.",
    "  METHOD z2ui5_if_app~main.",
    "    \" the main view",
    "    DATA(view) = z2ui5_cl_ui5_view_builder=>factory(",
    "      )->ele( `Page`",
    "      )->tag( `Button`",
    "      )->a( n = `text` v = `Go` ).",
    "    client->view_display( view->stringify( ) ).",
    "  ENDMETHOD.",
    "ENDCLASS.",
  ].join("\n");
  const plan = planAt(source, ")->tag(", "build_button");
  assert.equal(plan.handle, "view");
  const out = apply(source, plan);
  assert.ok(out.includes("    \" the main view\n    DATA(view) = z2ui5_cl_ui5_view_builder"));
  assert.ok(!out.includes("DATA(content)"));
  assert.ok(out.includes("\n    build_button( view )."));
});

test("an uncaptured chain is captured below its comment, also with CRLF", () => {
  const source = [
    "CLASS zcl_x DEFINITION PUBLIC.",
    "  PUBLIC SECTION.",
    "    INTERFACES z2ui5_if_app.",
    "ENDCLASS.",
    "",
    "CLASS zcl_x IMPLEMENTATION.",
    "  METHOD z2ui5_if_app~main.",
    "    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).",
    "* the page",
    "    view->ele( `Page`",
    "      )->tag( `Button`",
    "      )->a( n = `text` v = `Go` ).",
    "    client->view_display( view->stringify( ) ).",
    "  ENDMETHOD.",
    "ENDCLASS.",
  ].join("\r\n");
  const out = apply(source, planAt(source, ")->tag(", "build_button"));
  assert.ok(out.includes("* the page\r\n    DATA(content) = view->ele( `Page`"));
  // the call keeps the statement's indent - the `\r` a CRLF line break left
  // in front of it used to make that the empty string
  assert.ok(/\n    build_button\( content \)\./.test(out));
});

/** A class without a client attribute around one method body. */
const app = (body: string[], definition: string[] = []) =>
  [
    "CLASS zcl_x DEFINITION PUBLIC.",
    "  PUBLIC SECTION.",
    "    INTERFACES z2ui5_if_app.",
    "    DATA mv_name TYPE string.",
    ...definition,
    "ENDCLASS.",
    "",
    "CLASS zcl_x IMPLEMENTATION.",
    "  METHOD z2ui5_if_app~main.",
    ...body,
    "  ENDMETHOD.",
    "ENDCLASS.",
  ].join("\n");

/** The element tree(s) a class builds, attributes included. */
function treeOf(source: string): unknown {
  const tree = (node: ViewNode): unknown =>
    node.name === null
      ? node.children.map(tree)
      : [node.name, node.attrs.map((a) => a.slice(0, 2)), node.children.map(tree)];
  return prepareAbap(source).nodes.map(tree);
}

test("a handle the method goes on building with stands at the chain's end again", () => {
  // regression: `page` was left where the head ends, so the Input after the
  // statement moved from the VBox into the Page - a view that still renders
  const source = app([
    "    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).",
    "    DATA(page) = view->ele( `Page`",
    "        )->ele( `VBox`",
    "            )->tag( `Button` ).",
    "    page->tag( `Input` ).",
    "    client->view_display( view->stringify( ) ).",
  ]);
  const out = apply(source, planAt(source, ")->ele( `VBox`", "render_box"));
  assert.ok(out.includes("\n    page = render_box( page ).\n    page->tag( `Input` )."), out);
  assert.deepEqual(treeOf(out), treeOf(source));
  // FINAL( ) cannot take it back
  const final = source.replace("DATA(page)", "FINAL(page)");
  const plan = planExtract(final, final.indexOf(")->ele( `VBox`"), "render_box");
  assert.ok("error" in plan && /FINAL/.test(plan.error));
});

test("FINAL( ) and an attribute capture the chain as DATA( ) does", () => {
  // regression: neither was recognised, and `DATA(content) = FINAL(view) = …`
  // does not compile
  for (const [capture, handle] of [["FINAL(view)", "view"], ["me->view", "me->view"]]) {
    const source = app([
      `    ${capture} = z2ui5_cl_ui5_view_builder=>factory(`,
      "        )->ele( `Page`",
      "            )->tag( `Button` ).",
      `    client->view_display( ${handle}->stringify( ) ).`,
    ]);
    const plan = planAt(source, ")->tag(");
    assert.equal(plan.handle, handle);
    assert.ok(!apply(source, plan).includes("DATA(content)"));
  }
});

test("a second section of one method gets a handle of its own", () => {
  // regression: `DATA(content)` twice in one method does not compile
  const source = app([
    "    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).",
    "    DATA(content) = view->ele( `Page` ).",
    "    content->ele( `VBox`",
    "        )->tag( `Button` ).",
    "    client->view_display( view->stringify( ) ).",
  ]);
  const out = apply(source, planAt(source, ")->tag("));
  assert.ok(out.includes("DATA(content2) = content->ele( `VBox`"), out);
  assert.ok(out.includes("render_button( content2 )."));
});

test("the client is handed over when it is only the method's parameter", () => {
  // regression: the new method wrote `client->_event( )` without knowing any
  // `client` - an app that works in main alone has no attribute for it
  const body = [
    "    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).",
    "    view->ele( `Page`",
    "        )->tag( `Button`",
    "            )->a( n = `press` v = client->_event( `GO` ) ).",
    "    client->view_display( view->stringify( ) ).",
  ];
  const source = app(body);
  const out = apply(source, planAt(source, ")->tag("));
  assert.ok(out.includes("render_button( box = content client = client )."), out);
  assert.match(out, /box {11}TYPE REF TO z2ui5_cl_ui5_view_builder\n {8}client {8}TYPE REF TO z2ui5_if_client\n/);
  assert.deepEqual(treeOf(out), treeOf(source));
  // an attribute needs no parameter
  const stored = app(body, ["  PROTECTED SECTION.", "    DATA client TYPE REF TO z2ui5_if_client."]);
  assert.ok(apply(stored, planAt(stored, ")->tag(")).includes("render_button( content )."));
});

test("a section reading a local of its method is refused", () => {
  const chain = (value: string) => [
    "    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).",
    "    view->ele( `Page`",
    "        )->tag( `Text`",
    `            )->a( n = \`text\` v = ${value} ).`,
    "    client->view_display( view->stringify( ) ).",
  ];
  const locals = [
    "    DATA(lv_text) = `Hi`.",
    "    DATA: lv_old TYPE string, val TYPE string.",
    "    LOOP AT mt_x ASSIGNING FIELD-SYMBOL(<row>).",
    "    ENDLOOP.",
  ];
  for (const [value, name] of [["lv_text", "lv_text"], ["|{ lv_old }!|", "lv_old"], ["<row>-name", "<row>"]]) {
    const source = app([...locals, ...chain(value)]);
    const plan = planExtract(source, source.indexOf(")->tag("), "render_text");
    assert.ok("error" in plan, `${value} was not refused`);
    assert.ok(plan.error.includes(`uses ${name}, which only`), plan.error);
  }
  // attributes, text and an argument called like a local are no such use
  for (const value of ["mv_name", "`lv_text`", "|lv_text|", "zcl_y=>get( val = mv_name )", "me->lv_text"]) {
    planAt(app([...locals, ...chain(value)]), ")->tag(", "render_text");
  }
});

test("a chain captured in FINAL( ) or an attribute keeps that handle too", () => {
  /* regression: `DATA(content) = ` went in front of the assignment that was
   * there - `DATA(content) = FINAL(page) = view->ele( … )`, which is no ABAP */
  for (const [written, handle] of [
    ["FINAL(page)", "page"],
    ["me->mo_page", "me->mo_page"],
    ["zcl_app=>page", "zcl_app=>page"],
  ]) {
    const captured = SOURCE.replace("    view->ele( n = `View`", `    ${written} = view->ele( n = \`View\``);
    const plan = planAt(captured, ")->tag( n = `Button`");
    assert.equal(plan.handle, handle);
    const out = apply(captured, plan);
    assert.ok(out.includes(`    ${written} = view->ele(`), out);
    assert.ok(out.includes(`render_button( ${handle} ).`));
    assert.ok(!out.includes("DATA(content)"));
  }
});

test("a second extraction in one method does not declare content twice", () => {
  const twice = SOURCE.replace(
    "    client->view_display(",
    "    view->ele( n = `Footer`\n        )->tag( n = `Link` ).\n\n    client->view_display("
  );
  const once = apply(twice, planAt(twice, ")->tag( n = `Button`"));
  const plan = planAt(once, ")->tag( n = `Link`", "render_footer");
  assert.equal(plan.handle, "content2");
  const out = apply(once, plan);
  assert.equal(out.match(/DATA\(content\)/g)?.length, 1);
  assert.ok(out.includes("DATA(content2) = view->ele( n = `Footer`"));
  assert.ok(out.includes("render_footer( content2 )."));
});
