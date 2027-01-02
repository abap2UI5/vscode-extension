import { test } from "node:test";
import assert from "node:assert/strict";
import {
  attributeAt,
  attributeSpans,
  declaredIds,
  idAt,
  idCompletionAt,
  idLiterals,
  idSpans,
  renameNameError,
  renameSpans,
  renameSpelling,
  renameTargetAt,
  wireReferences,
} from "../renamewires";

/*
 * The two names an abap2UI5 app ties itself together with, and the rule that
 * makes finding them safe: POSITION decides what a literal is, never its text.
 */

const SOURCE = `CLASS zcl_app DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
    DATA mv_title TYPE string.
    DATA mt_tab TYPE STANDARD TABLE OF ty_row WITH EMPTY KEY.
  PRIVATE SECTION.
    METHODS view_display.
ENDCLASS.

CLASS zcl_app IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
    " mv_title is set here
    mv_title = \`Hello\`.
    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).
    view->ele( n = \`Page\` )->a( n = \`title\` v = client->_bind( mv_title )
        )->ele( n = \`Table\` )->a( n = \`id\` v = \`TABLE\`
        )->a( n = \`items\` v = client->_bind( mt_tab )
        )->tag( n = \`Text\` )->a( n = \`text\` v = \`{/MV_TITLE}\`
        )->tag( n = \`Input\` )->a( n = \`value\` v = \`{/MT_TAB/COLUMN}\` ).
    client->follow_up_action( client->_event_client(
        action = z2ui5_if_client=>cs_event-control_by_id
        t_arg  = VALUE #( ( \`TABLE\` ) ( \`setBusy\` ) ( \`true\` ) ) ) ).
    client->popover_display( by_id = \`TABLE\` xml = popover->stringify( ) ).
  ENDMETHOD.
ENDCLASS.`;

// ---------------------------------------------------------------------------
// Control ids
// ---------------------------------------------------------------------------

test("the id is found where it is declared and everywhere it is addressed", () => {
  const spans = idSpans(SOURCE, "TABLE");
  // the a( n = `id` ), the CONTROL_BY_ID wire, the popover anchor
  assert.equal(spans.length, 3);
  for (const span of spans) {
    assert.equal(SOURCE.slice(span.start, span.end), "TABLE");
  }
});

test("position decides what an id is, not the text", () => {
  // `setBusy` follows the id in the same wire and reads like a name; a
  // rename that took it would break the wire it belongs to
  const found = idLiterals(SOURCE).map((s) => s.name);
  assert.ok(!found.includes("setBusy"));
  assert.ok(!found.includes("true"));
  // and a control NAME is not an id either
  assert.ok(!found.includes("Table"));
  assert.ok(!found.includes("Page"));
});

test("the cursor has to be on the id itself", () => {
  const at = SOURCE.indexOf("`TABLE`") + 2;
  assert.equal(idAt(SOURCE, at)?.name, "TABLE");
  assert.equal(idAt(SOURCE, SOURCE.indexOf("`Page`") + 2), undefined);
});

test("an id nothing addresses is still renameable from its declaration", () => {
  const lonely = "view->ele( n = `Text` )->a( n = `id` v = `LONELY` ).";
  assert.deepEqual(
    idSpans(lonely, "LONELY").map((s) => s.name),
    ["LONELY"]
  );
});

// ---------------------------------------------------------------------------
// Bound attributes
// ---------------------------------------------------------------------------

test("an attribute is renamed in the class AND in the paths that bind it", () => {
  const spans = attributeSpans(SOURCE, "mv_title");
  const kinds = spans.map((s) => SOURCE.slice(s.start, s.end));
  // DATA declaration, the assignment, the _bind( ) argument, and {/MV_TITLE}
  assert.equal(spans.length, 4);
  assert.ok(kinds.includes("mv_title"));
  assert.ok(kinds.includes("MV_TITLE"));
});

test("a path INTO a structure renames only its root segment", () => {
  const spans = attributeSpans(SOURCE, "mt_tab");
  const texts = spans.map((s) => SOURCE.slice(s.start, s.end));
  assert.ok(texts.includes("MT_TAB"));
  // COLUMN is a field of the row, not the attribute being renamed
  assert.ok(!texts.includes("COLUMN"));
});

test("comments and unrelated text are left alone", () => {
  const spans = attributeSpans(SOURCE, "mv_title");
  const commentAt = SOURCE.indexOf('" mv_title is set here') + 2;
  assert.ok(!spans.some((s) => s.start === commentAt));
});

test("a nested segment is left alone even when a declared name reads the same", () => {
  /*
   * Regression: the path pattern matched EVERY `/SEG`, so a class declaring
   * both `DATA title` and a row type with a `title` field had the nested
   * `{/MT_TAB/TITLE}` rewritten along with the attribute - the row binding
   * then resolved to nothing and the column rendered empty, silently.
   */
  const source = `CLASS zcl_app DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
    DATA mt_tab TYPE STANDARD TABLE OF ty_row WITH EMPTY KEY.
    DATA title TYPE string.
ENDCLASS.
CLASS zcl_app IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).
    view->ele( n = \`Page\` )->a( n = \`title2\` v = \`{/TITLE}\`
        )->tag( n = \`Text\` )->a( n = \`text\` v = \`{/MT_TAB/TITLE}\` ).
    client->view_display( view->stringify( ) ).
  ENDMETHOD.
ENDCLASS.`;
  const spans = attributeSpans(source, "title");
  const nested = source.indexOf("{/MT_TAB/TITLE}") + "{/MT_TAB/".length;
  assert.ok(spans.length > 0, "the attribute itself is renameable");
  assert.ok(
    !spans.some((s) => s.start === nested),
    "the nested TITLE stays what it is - a field of the row"
  );
  const root = source.indexOf("{/TITLE}") + 2;
  assert.ok(spans.some((s) => s.start === root), "the root path is renamed");
});

test("a path into a named model is not the attribute", () => {
  /*
   * Regression (corpus fuzz): `${$parameters>/value}` is the event's own
   * parameter, `${$source>/text}` the source control's property and
   * `{device>/system}` the device model - none of them the app's attribute.
   * A class declaring `DATA value` had F2 rewrite the event argument along
   * with the attribute, and the frontend then sent nothing for it.
   */
  const source = `CLASS zcl_app DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
    DATA value TYPE string.
    DATA text TYPE string.
ENDCLASS.
CLASS zcl_app IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).
    view->tag( \`Input\`
        )->a( n = \`value\`  v = \`{/VALUE}\`
        )->a( n = \`change\` v = client->_event( val = \`VALIDATE\` arg = \`\${$parameters>/value}\` )
        )->a( n = \`description\` v = \`{device>/text}\`
        )->a( n = \`tooltip\` v = \`\${$source>/text}\` ).
    client->view_display( view->stringify( ) ).
  ENDMETHOD.
ENDCLASS.`;
  const value = attributeSpans(source, "value");
  assert.deepEqual(
    value.map((s) => source.slice(s.start - 1, s.end)),
    [" value", "/VALUE"],
    "the declaration and the default-model path - not $parameters>/value"
  );
  assert.equal(
    attributeAt(source, source.indexOf("$parameters>/value") + "$parameters>/".length),
    undefined,
    "the event parameter is not offered for an attribute rename"
  );
  const text = attributeSpans(source, "text");
  assert.ok(
    !text.some((s) => s.kind === "path"),
    "device>/text and $source>/text address other models"
  );
});

test("an icon URL is not a binding path", () => {
  const source = `CLASS zcl_app DEFINITION PUBLIC.
  PUBLIC SECTION.
    DATA delete TYPE string.
ENDCLASS.
CLASS zcl_app IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
    view->tag( n = \`Button\` )->a( n = \`icon\` v = \`sap-icon://delete\` ).
  ENDMETHOD.
ENDCLASS.`;
  const spans = attributeSpans(source, "delete");
  assert.ok(
    !spans.some((s) => source.slice(s.start - 2, s.start) === "//"),
    "sap-icon://delete keeps its icon"
  );
});

test("a structure field is not a rename target - its relative bindings are not tracked", () => {
  /*
   * A field is addressed by RELATIVE paths (`{TITLE}` inside the row
   * template) that no pattern here finds - offering the rename would
   * rewrite the declaration and leave the binding behind, the exact
   * half-renamed wire this module exists to prevent.
   */
  const source = `CLASS zcl_app DEFINITION PUBLIC.
  PUBLIC SECTION.
    TYPES: BEGIN OF ty_row,
             title TYPE string,
           END OF ty_row.
    DATA mt_tab TYPE STANDARD TABLE OF ty_row WITH EMPTY KEY.
ENDCLASS.`;
  assert.deepEqual(attributeSpans(source, "title"), []);
  assert.equal(
    attributeAt(source, source.indexOf("title TYPE") + 1),
    undefined
  );
});

test("a use that only looks like a component, a column or a type is renamed too", () => {
  const withUse = (use: string) => `CLASS zcl_app DEFINITION PUBLIC.
  PUBLIC SECTION.
    DATA mv_x TYPE string.
ENDCLASS.
CLASS zcl_app IMPLEMENTATION.
  METHOD main.
    ${use}
  ENDMETHOD.
ENDCLASS.`;
  for (const use of [
    "READ TABLE mt_tab TRANSPORTING NO FIELDS WITH KEY matnr = mv_x.",
    "LOOP AT mt_tab TRANSPORTING NO FIELDS WHERE matnr = mv_x.",
    "MODIFY mt_tab FROM ls TRANSPORTING a WHERE b = mv_x.",
    "SELECT * FROM (mv_x) INTO TABLE @mt_tab.",
    "SELECT (mv_x) FROM t INTO TABLE @mt_tab.",
    "SELECT a FROM t WHERE (mv_x) INTO TABLE @mt_tab.",
    "SELECT a FROM t ORDER BY (mv_x) INTO TABLE @mt_tab.",
    "SELECT a FROM t WHERE b = @( to_upper( mv_x ) ) INTO TABLE @mt_tab.",
    "MESSAGE lv_text TYPE mv_x.",
    "MESSAGE ID lv_id TYPE mv_x NUMBER lv_no.",
    "RAISE EXCEPTION TYPE zcx MESSAGE ID lv_id TYPE mv_x NUMBER lv_no.",
    "DESCRIBE FIELD a TYPE mv_x.",
  ]) {
    assert.equal(attributeSpans(withUse(use), "mv_x").length, 2, use);
  }
  for (const use of [
    "MODIFY mt_tab FROM ls TRANSPORTING mv_x.",
    "READ TABLE mt_tab TRANSPORTING NO FIELDS WITH KEY mv_x = lv_a.",
    "SELECT MAX( mv_x ) FROM t INTO @lv_a.",
    "SELECT a FROM t WHERE ( mv_x = @lv_a ) INTO TABLE @mt_tab.",
    "RAISE EXCEPTION TYPE mv_x.",
  ]) {
    assert.equal(attributeSpans(withUse(use), "mv_x").length, 1, use);
  }
});

test("an attribute declared behind END OF, in the same statement, is no component", () => {
  const source = `CLASS zcl_app DEFINITION PUBLIC.
  PUBLIC SECTION.
    DATA: BEGIN OF ms_a.
    INCLUDE TYPE ty_b.
    DATA: inner TYPE string, END OF ms_a,
      mv_x TYPE string.
ENDCLASS.
CLASS zcl_app IMPLEMENTATION.
  METHOD main.
    mv_x = ms_a-inner.
  ENDMETHOD.
ENDCLASS.`;
  assert.equal(attributeSpans(source, "mv_x").length, 2);
  assert.deepEqual(attributeSpans(source, "inner"), []);
  assert.equal(attributeSpans(source, "ms_a").length, 3, "BEGIN OF, END OF and the use");
});

test("a parameter of another class's method of that name hides nothing", () => {
  const source = (own: string) => `CLASS lcl DEFINITION.
  PUBLIC SECTION.
    METHODS set IMPORTING mv_x TYPE string.
ENDCLASS.
CLASS lcl IMPLEMENTATION.
  METHOD set.
    a = mv_x.
  ENDMETHOD.
ENDCLASS.
CLASS zcl_app DEFINITION PUBLIC INHERITING FROM lcl.
  PUBLIC SECTION.
    DATA mv_x TYPE string.
    METHODS set${own}.
ENDCLASS.
CLASS zcl_app IMPLEMENTATION.
  METHOD set.
    CLEAR mv_x.
  ENDMETHOD.
ENDCLASS.`;
  assert.equal(attributeSpans(source(""), "mv_x").length, 2);
  assert.equal(attributeSpans(source(" REDEFINITION"), "mv_x").length, 1);
});

test("only a name the class declares is a rename target", () => {
  // a binding path into a nested structure, or a word that merely looks like
  // an attribute, must not offer a rename that would replace half a view
  assert.deepEqual(attributeSpans(SOURCE, "column"), []);
  assert.equal(attributeAt(SOURCE, SOURCE.indexOf("COLUMN") + 1), undefined);
});

test("the attribute is found from either of its two spellings", () => {
  assert.equal(attributeAt(SOURCE, SOURCE.indexOf("DATA mv_title") + 6)?.name, "mv_title");
  assert.equal(attributeAt(SOURCE, SOURCE.indexOf("{/MV_TITLE}") + 3)?.name, "MV_TITLE");
});

// ---------------------------------------------------------------------------
// What a comment must not do to a rename
// ---------------------------------------------------------------------------

test("an apostrophe in a comment does not hide the wires", () => {
  // regression: the scan read `don't` as the start of a literal, which then
  // ran to the next apostrophe anywhere in the file - every id after it
  // became invisible, so F2 renamed the declaration and left the wire behind
  const source = `CLASS zcl_app DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
ENDCLASS.

CLASS zcl_app IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
    " don't rename one end of this and not the other
    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).
    view->ele( n = \`Page\` )->ele( n = \`Table\` )->a( n = \`id\` v = \`TABLE\` ).
    client->follow_up_action( client->_event_client(
        action = z2ui5_if_client=>cs_event-control_by_id
        t_arg  = VALUE #( ( \`TABLE\` ) ( \`setSelected\` ) ) ) ).
  ENDMETHOD.
ENDCLASS.`;
  const spans = idSpans(source, "TABLE");
  assert.equal(spans.length, 2, "both ends of the wire are found");
  for (const span of spans) {
    assert.equal(source.slice(span.start, span.end), "TABLE");
  }
});

test("a type name is not an attribute that can be renamed", () => {
  // regression: any word inside a declaration statement counted as declared,
  // so F2 on `string` offered to rewrite every TYPE clause in the class
  const source = `CLASS zcl_app DEFINITION PUBLIC.
  PUBLIC SECTION.
    DATA mv_title TYPE string.
    DATA mv_other TYPE string.
ENDCLASS.`;
  const at = source.indexOf("string");
  assert.equal(attributeAt(source, at + 1), undefined, "no rename on a type");
  // the attribute itself is still renamable
  const attr = attributeAt(source, source.indexOf("mv_title") + 1);
  assert.equal(attr?.name, "mv_title");
});

test("a chained declaration makes every entry renamable", () => {
  const source = `CLASS zcl_app DEFINITION PUBLIC.
  PUBLIC SECTION.
    DATA: mv_title TYPE string,
          mv_count TYPE i.
ENDCLASS.`;
  assert.equal(attributeAt(source, source.indexOf("mv_count") + 1)?.name, "mv_count");
});

test("a marker inside a comment arms nothing", () => {
  /*
   * Read raw, "TODO use control_by_id here" armed the scan and the next
   * literal - a toast text - was recorded as a control id. F2 then offered to
   * rename it, and renaming a real id whose text matched rewrote it too,
   * because the other end is found by text.
   */
  const source = [
    "METHOD z2ui5_if_app~main.",
    "  \" TODO use control_by_id here",
    "  client->message_toast_display( `SAVE` ).",
    "ENDMETHOD.",
  ].join("\n");
  assert.deepEqual(
    idLiterals(source).map((s) => s.name),
    []
  );
});

test("a marker whose statement carries no literal does not reach the next one", () => {
  // `set_focus( lv_id )` passes a variable; the literal below belongs to the
  // statement after it and is not this wire's id
  const source = [
    "METHOD z2ui5_if_app~main.",
    "  client->set_focus( lv_id ).",
    "  client->message_toast_display( `SAVED` ).",
    "ENDMETHOD.",
  ].join("\n");
  assert.deepEqual(
    idLiterals(source).map((s) => s.name),
    []
  );
});

test("a marker with its id in the same statement is still found", () => {
  const source = [
    "METHOD z2ui5_if_app~main.",
    "  client->set_focus( `INPUT1` ).",
    "  client->message_toast_display( `SAVED` ).",
    "ENDMETHOD.",
  ].join("\n");
  assert.deepEqual(
    idLiterals(source).map((s) => s.name),
    ["INPUT1"]
  );
});

test("a multi-line wire still reaches its id", () => {
  // the VALUE #( ( … ) ) table spans lines - the statement, not the line, is
  // what bounds the search
  const source = [
    "METHOD z2ui5_if_app~main.",
    "  client->follow_up_action( client->_event_client(",
    "      action = z2ui5_if_client=>cs_event-control_by_id",
    "      t_arg  = VALUE #( ( `TABLE` ) ( `setBusy` ) ( `true` ) ) ) ).",
    "ENDMETHOD.",
  ].join("\n");
  assert.deepEqual(
    idLiterals(source).map((s) => s.name),
    ["TABLE"]
  );
});

// ---------------------------------------------------------------------------
// What a renamed wire may be called
// ---------------------------------------------------------------------------

test("an attribute may not be renamed to something with a hyphen in it", () => {
  // one permissive `[\w-]+` test used to serve all three kinds, so
  // `mv_title` -> `mv-title` passed and the rename rewrote the DATA
  // declaration and every use into a component selector that does not compile
  const message = renameNameError("attribute", "mv-title");
  assert.ok(message, "a hyphen in an attribute name has to be refused");
  assert.match(message, /component selector/);
});

test("an attribute name is an ABAP identifier", () => {
  assert.equal(renameNameError("attribute", "mv_title"), undefined);
  assert.equal(renameNameError("attribute", "_hidden"), undefined);
  assert.equal(renameNameError("attribute", "MV_TITLE2"), undefined);
  for (const bad of ["1mv", "mv title", "mv.title", "", "mv#"]) {
    assert.ok(
      renameNameError("attribute", bad),
      `${JSON.stringify(bad)} is not an ABAP identifier`
    );
  }
  assert.equal(renameNameError("attribute", "m".repeat(30)), undefined);
  assert.match(
    renameNameError("attribute", "m".repeat(31)) ?? "",
    /at most 30 characters/
  );
});

test("an event name and a control id may carry a hyphen", () => {
  // they are STRINGS - nothing but the framework's own comparison reads them
  assert.equal(renameNameError("event", "SAVE-ALL"), undefined);
  assert.equal(renameNameError("id", "TABLE-1"), undefined);
  assert.match(renameNameError("event", "SAVE ALL") ?? "", /An event name/);
  assert.match(renameNameError("id", "TABLE.1") ?? "", /A control id/);
});

// ---------------------------------------------------------------------------
// attributeAt now delegates to attributeSpans - same answers, one walk
// ---------------------------------------------------------------------------

test("the attribute under the cursor is the one the spans agree on", () => {
  const at = SOURCE.indexOf("mv_title = ");
  const span = attributeAt(SOURCE, at + 2);
  assert.equal(span?.name, "mv_title");
  const spans = attributeSpans(SOURCE, "mv_title");
  assert.ok(
    spans.some((s) => s.start === span!.start && s.end === span!.end),
    "attributeAt has to answer with one of attributeSpans' own spans"
  );
});

test("a word the class does not declare is no attribute", () => {
  // `string` in `DATA mv_title TYPE string` - F2 on it used to offer a rename
  // that would have rewritten every TYPE clause in the class
  const at = SOURCE.indexOf("TYPE string") + "TYPE ".length;
  assert.equal(attributeAt(SOURCE, at + 1), undefined);
  assert.deepEqual(attributeSpans(SOURCE, "string"), []);
});

// ---------------------------------------------------------------------------
// Closing the wiring loop: which ids exist, and completing one where a wire
// addresses it
// ---------------------------------------------------------------------------

test("an id literal knows which end of the wire it is", () => {
  const roles = idLiterals(SOURCE).map((s) => [s.name, s.role]);
  assert.deepEqual(roles, [
    ["TABLE", "declaration"],
    ["TABLE", "wire"],
    ["TABLE", "wire"],
  ]);
});

test("only the view's own a( n = `id` ) declares an id", () => {
  assert.deepEqual(declaredIds(SOURCE), ["TABLE"]);
  // a wire alone declares nothing - completing from it would offer the typo
  const wireOnly = [
    "METHOD z2ui5_if_app~main.",
    "  client->set_focus( `INPUT1` ).",
    "ENDMETHOD.",
  ].join("\n");
  assert.deepEqual(declaredIds(wireOnly), []);
});

test("every declared id is offered once, in source order", () => {
  const source = [
    "METHOD z2ui5_if_app~main.",
    "  view->ele( n = `Page` )->tag( n = `Table` )->a( n = `id` v = `TABLE` )",
    "      )->tag( n = `Input` )->a( n = `id` v = `INPUT1` )",
    "      )->tag( n = `Other` )->a( n = `id` v = `TABLE` ).",
    "  client->set_focus( `` ).",
    "ENDMETHOD.",
  ].join("\n");
  const at = source.indexOf("set_focus( `") + "set_focus( `".length;
  const offer = idCompletionAt(source, at);
  assert.deepEqual(offer?.ids, ["TABLE", "INPUT1"]);
  // an empty literal is where somebody is about to type an id, so the span to
  // replace is empty and starts right where the cursor is
  assert.equal(offer?.prefix, "");
  assert.equal(offer?.start, at);
  assert.equal(offer?.end, at);
});

test("a half-typed id in a wire is replaced whole", () => {
  const source = [
    "METHOD z2ui5_if_app~main.",
    "  view->tag( n = `Table` )->a( n = `id` v = `TABLE` ).",
    "  client->popover_display( by_id = `TAB` ).",
    "ENDMETHOD.",
  ].join("\n");
  const start = source.indexOf("by_id = `") + "by_id = `".length;
  const offer = idCompletionAt(source, start + 2);
  assert.deepEqual(offer?.ids, ["TABLE"]);
  assert.equal(offer?.prefix, "TA");
  assert.equal(source.slice(offer!.start, offer!.end), "TAB");
});

test("the declaring literal itself is not completed", () => {
  // it is the source of truth for what the id is called - offering the ids it
  // defines back into it says nothing
  const source = [
    "METHOD z2ui5_if_app~main.",
    "  view->tag( n = `Table` )->a( n = `id` v = `TABLE` ).",
    "ENDMETHOD.",
  ].join("\n");
  const at = source.indexOf("v = `TABLE") + "v = `".length;
  assert.equal(idCompletionAt(source, at + 1), undefined);
});

test("a literal that is no id offers nothing", () => {
  const source = [
    "METHOD z2ui5_if_app~main.",
    "  view->tag( n = `Table` )->a( n = `id` v = `TABLE` ).",
    "  client->message_toast_display( `Saved` ).",
    "ENDMETHOD.",
  ].join("\n");
  const at = source.indexOf("`Saved`") + 2;
  assert.equal(idCompletionAt(source, at), undefined);
});

test("a wire quoted in a comment is not an id position", () => {
  const source = [
    "METHOD z2ui5_if_app~main.",
    "  view->tag( n = `Table` )->a( n = `id` v = `TABLE` ).",
    "  \" client->set_focus( `TABLE` ) once lived here",
    "ENDMETHOD.",
  ].join("\n");
  const at = source.indexOf("set_focus( `TABLE`") + "set_focus( `".length;
  assert.equal(idCompletionAt(source, at + 1), undefined);
});

// ---------------------------------------------------------------------------
// What a rename WRITES: the two spellings of one attribute
// ---------------------------------------------------------------------------

test("attribute spans say which spelling they take", () => {
  const spans = attributeSpans(SOURCE, "mv_title");
  const byKind = (kind: string) =>
    spans.filter((s) => s.kind === kind).map((s) => SOURCE.slice(s.start, s.end));
  // the declaration, the assignment and the _bind( ) argument are identifiers
  assert.deepEqual(byKind("identifier"), ["mv_title", "mv_title", "mv_title"]);
  // the root segment of the binding path is the framework's derived spelling
  assert.deepEqual(byKind("path"), ["MV_TITLE"]);
});

test("a path span is written upper-cased, an identifier as typed", () => {
  /*
   * Regression: the typed name went into every span verbatim, so renaming
   * mv_title to mv_header wrote `{/mv_header}` into the view - a path the
   * framework never derives (it upper-cases the attribute name), i.e. the
   * silently empty wire the rename exists to prevent.
   */
  assert.equal(
    renameSpelling({ name: "MV_TITLE", start: 0, end: 8, kind: "path" }, "mv_header"),
    "MV_HEADER"
  );
  assert.equal(
    renameSpelling({ name: "mv_title", start: 0, end: 8, kind: "identifier" }, "mv_header"),
    "mv_header"
  );
  // an event name or a control id has no kind and is a string written as typed
  assert.equal(renameSpelling({ name: "TABLE", start: 0, end: 5 }, "my-table"), "my-table");
});

test("a component of a BEGIN OF structure is not a rename target", () => {
  /*
   * Its binding path is nested (`{/MS_DATA/TITLE}`), which the root-segment
   * pattern leaves alone on purpose - so accepting the component renamed the
   * declaration, an unrelated TYPES field of the same name and `ls_other-title`,
   * and left the TITLE segment of the wire behind.
   */
  const source = `CLASS zcl_app DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
    TYPES: BEGIN OF ty_other,
             title TYPE string,
           END OF ty_other.
    DATA: BEGIN OF ms_data,
            title TYPE string,
          END OF ms_data.
ENDCLASS.
CLASS zcl_app IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
    DATA ls_other TYPE ty_other.
    ls_other-title = \`x\`.
    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).
    view->tag( n = \`Text\` )->a( n = \`text\` v = \`{/MS_DATA/TITLE}\` ).
    client->view_display( view->stringify( ) ).
  ENDMETHOD.
ENDCLASS.`;
  assert.deepEqual(attributeSpans(source, "title"), []);
  assert.equal(
    attributeAt(source, source.indexOf("title TYPE string,\n          END") + 1),
    undefined,
    "F2 on the component is refused"
  );
  // the structure itself stays renameable, root segment included
  const spans = attributeSpans(source, "ms_data");
  assert.ok(spans.some((s) => s.kind === "path" && source.slice(s.start, s.end) === "MS_DATA"));
  assert.ok(spans.some((s) => s.kind === "identifier" && source.slice(s.start, s.end) === "ms_data"));
});

test("a same-named component or another object's member is not the attribute", () => {
  /*
   * regression: with the attribute declared, every `\bname\b` outside
   * literals and comments was renamed - the field of an unrelated row type,
   * `ls_row-name` and another class's `=>name` with it, which then no longer
   * compiled. An object reference stays renamed: `r_result->name` in a
   * factory is this class's own attribute.
   */
  const source = `CLASS zcl_app DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
    TYPES: BEGIN OF ty_row,
             name TYPE string,
           END OF ty_row.
    DATA name TYPE string.
ENDCLASS.
CLASS zcl_app IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
    DATA ls_row TYPE ty_row.
    ls_row-name = name.
    me->name = lo_other->name && zcl_other=>name && lif_x~name.
    DATA(lv_rest) = strlen( name ) - name.
    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).
    view->tag( n = \`Text\` )->a( n = \`text\` v = \`{/NAME}\` ).
    client->view_display( view->stringify( ) ).
  ENDMETHOD.
ENDCLASS.`;
  const spans = attributeSpans(source, "name");
  const lines = spans.map((s) => {
    const lineStart = source.lastIndexOf("\n", s.start) + 1;
    return `${source.slice(lineStart, s.start).trim()}|${source.slice(s.start, s.end)}`;
  });
  assert.deepEqual(lines, [
    "DATA|name",
    "ls_row-name =|name",
    "me->|name",
    "me->name = lo_other->|name",
    "DATA(lv_rest) = strlen(|name",
    "DATA(lv_rest) = strlen( name ) -|name",
    "view->tag( n = `Text` )->a( n = `text` v = `{/|NAME",
  ]);
});

test("a string template's text is no attribute, its embeds may be", () => {
  /*
   * regression: the identifier search read the raw source, so the word in a
   * template's TEXT (`|The mv_title is …|`) was renamed - and the selector
   * check read a copy with the whole template blanked, so the `ls_row-` of
   * `|{ ls_row-mv_title }|` was invisible and another structure's component
   * was renamed as this class's attribute.
   */
  const source = [
    "CLASS zcl_app DEFINITION PUBLIC.",
    "  PUBLIC SECTION.",
    "    DATA mv_title TYPE string.",
    "ENDCLASS.",
    "CLASS zcl_app IMPLEMENTATION.",
    "  METHOD x.",
    "    DATA ls_row TYPE ty_row.",
    "    mv_title = `a`.",
    "    client->message_toast_display( |The mv_title is { mv_title }| ).",
    "    DATA(lv) = |{ ls_row-mv_title }|.",
    "    lv = |{ |nested mv_title { to_upper( mv_title ) }| } 'mv_title'|.",
    "    lv = |{ cond( val = 'mv_title' ) }|.",
    "    lv = ls_row-mv_title.",
    "  ENDMETHOD.",
    "ENDCLASS.",
  ].join("\n");
  const spans = attributeSpans(source, "mv_title");
  const where = spans.map((s) => {
    const lineStart = source.lastIndexOf("\n", s.start) + 1;
    return `${source.slice(0, s.start).split("\n").length}:${s.start - lineStart}`;
  });
  assert.deepEqual(where, ["3:9", "8:4", "9:54", "11:41"]);
  // the text occurrence is not even a rename target under the cursor
  const inText = source.indexOf("The mv_title") + 6;
  assert.equal(attributeAt(source, inText), undefined);
  const inEmbed = source.indexOf("{ mv_title }") + 4;
  assert.equal(attributeAt(source, inEmbed)?.name, "mv_title");
});

test("the declaring n = `id` takes its value from v = right behind it", () => {
  /*
   * regression: the declaration borrowed the wires' reach and took the first
   * literal anywhere after the marker - past a `v = |inp_{ lv_i }|` (a
   * template, not a literal) into the next attribute, so `value` became a
   * declared id and F2 on it rewrote the property name.
   */
  const source = [
    "CLASS zcl_app IMPLEMENTATION.",
    "  METHOD view.",
    "    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).",
    "    view->ele( `Page` )",
    "        )->tag( `Input`",
    "        )->a( n = `id` v = |inp_{ lv_i }|",
    "        )->a( n = `value` v = client->_bind_edit( mv_value )",
    "        )->tag( `Button`",
    "        )->a( n = `id` v = client->_bind( mv_id )",
    "        )->a( n = `text` v = `Go` )",
    "        )->tag( `Text`",
    "        )->a( n = `id`",
    "              v = `TXT` ).",
    "    client->follow_up_action( client->_event_client( val = client->cs_event-set_focus t_arg = VALUE #( ( |inp_1| ) ) ) ).",
    "    client->set_focus( `TXT` ).",
    "  ENDMETHOD.",
    "ENDCLASS.",
  ].join("\n");
  assert.deepEqual(
    idLiterals(source).map((l) => [l.name, l.role]),
    [
      ["TXT", "declaration"],
      ["TXT", "wire"],
    ]
  );
  assert.deepEqual(declaredIds(source), ["TXT"]);
  assert.equal(idSpans(source, "value").length, 0);
  assert.equal(idSpans(source, "text").length, 0);
  assert.equal(idSpans(source, "TXT").length, 2);
});

// ---------------------------------------------------------------------------
// Find All References: the spans F2 would edit, nothing else
// ---------------------------------------------------------------------------

const WIRED = `CLASS zcl_app DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
    DATA mv_title TYPE string.
    DATA mv_mode TYPE string.
ENDCLASS.

CLASS zcl_app IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
    " SAVE and TABLE and mv_title in a comment are no reference
    CASE client->get_event( ).
      WHEN 'SAVE'.
        mv_title = \`Saved\`.
        client->follow_up_action( client->_event_client(
            action = z2ui5_if_client=>cs_event-set_focus
            t_arg  = VALUE #( ( \`TABLE\` ) ) ) ).
      WHEN 'CANCEL'.
        client->message_toast_display( \`SAVE\` ).
    ENDCASE.
    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).
    view->ele( n = \`Page\` )->a( n = \`title\` v = client->_bind( mv_title )
        )->ele( n = \`Table\` )->a( n = \`id\` v = \`TABLE\`
        )->tag( n = \`Text\` )->a( n = \`text\` v = \`{/MV_TITLE}\`
        )->tag( n = \`Button\` )->a( n = \`press\` v = client->_event( 'SAVE' )
        )->tag( n = \`Button\` )->a( n = \`press\` v = client->_event( val = 'SAVE' )
        )->tag( n = \`Button\` )->a( n = \`press\` v = client->_event( 'CANCEL' ) ).
    client->popover_display( by_id = \`TABLE\` xml = view->stringify( ) ).
  ENDMETHOD.
ENDCLASS.`;

/** The offset `into` characters into the `nth` occurrence of `needle`. */
function offsetOf(needle: string, nth = 0, into = 1): number {
  let at = -1;
  for (let i = 0; i <= nth; i++) {
    at = WIRED.indexOf(needle, at + 1);
    assert.notEqual(at, -1, `occurrence ${nth} of ${needle}`);
  }
  return at + into;
}

/** What F2 would edit with the cursor at `offset`. */
function renameSpansAt(offset: number) {
  const target = renameTargetAt(WIRED, offset);
  assert.ok(target, "a rename target under the cursor");
  return { target, spans: renameSpans(WIRED, target) };
}

const lineOf = (start: number) =>
  WIRED.slice(WIRED.lastIndexOf("\n", start) + 1, WIRED.indexOf("\n", start)).trim();

test("references on an event equal the rename spans: the WHEN and every _event", () => {
  const cursor = offsetOf("_event( 'SAVE' )", 0, 10);
  const { target, spans } = renameSpansAt(cursor);
  assert.equal(target.kind, "event");
  const references = wireReferences(WIRED, cursor, true);
  assert.deepEqual(references, spans);
  assert.deepEqual(
    references.map((span) => lineOf(span.start).slice(0, 4)),
    ["WHEN", ")->t", ")->t"]
  );
  for (const span of references) {
    assert.equal(WIRED.slice(span.start, span.end), "SAVE");
  }
  // the toast text and the comment spell the event and are not one
  assert.ok(!references.some((span) => lineOf(span.start).includes("toast")));
  // from the WHEN end the answer is the same list
  assert.deepEqual(
    wireReferences(WIRED, offsetOf("WHEN 'SAVE'", 0, 7), true),
    spans
  );
});

test("references on a control id equal the rename spans", () => {
  const cursor = offsetOf("v = \`TABLE\`", 0, 6);
  const { target, spans } = renameSpansAt(cursor);
  assert.equal(target.kind, "id");
  const references = wireReferences(WIRED, cursor, true);
  assert.deepEqual(references, spans);
  // the set_focus wire, the declaring a( n = `id` ), the popover anchor
  assert.equal(references.length, 3);
  assert.deepEqual(
    wireReferences(WIRED, offsetOf("by_id = \`TABLE\`", 0, 10), true),
    spans
  );
});

test("references on a bound attribute equal the rename spans, either spelling", () => {
  const cursor = offsetOf("mv_title = ");
  const { target, spans } = renameSpansAt(cursor);
  assert.equal(target.kind, "attribute");
  const references = wireReferences(WIRED, cursor, true);
  assert.deepEqual(references, spans);
  // DATA, the assignment, the _bind( ) and the {/MV_TITLE} path
  assert.deepEqual(
    references.map((span) => span.kind),
    ["identifier", "identifier", "identifier", "path"]
  );
  assert.deepEqual(
    wireReferences(WIRED, offsetOf("{/MV_TITLE}", 0, 4), true),
    spans
  );
});

test("includeDeclaration decides whether the declaring span is listed", () => {
  const without = (cursor: number) =>
    wireReferences(WIRED, cursor, false).map((span) => lineOf(span.start));

  // an event is declared by the WHEN that handles it
  const event = without(offsetOf("_event( 'SAVE' )", 0, 10));
  assert.equal(event.length, 2);
  assert.ok(event.every((line) => line.includes("_event(")));

  // an id by the a( n = `id` v = … ) on the control
  const id = without(offsetOf("by_id = \`TABLE\`", 0, 10));
  assert.equal(id.length, 2);
  assert.ok(id.every((line) => !line.includes("n = `id`")));

  // an attribute by its DATA statement
  const attribute = without(offsetOf("{/MV_TITLE}", 0, 4));
  assert.equal(attribute.length, 3);
  assert.ok(attribute.every((line) => !line.startsWith("DATA mv_title")));
});

test("anything that F2 would not rename has no references here", () => {
  const nothing = [
    offsetOf("zcl_app"), // the class name
    offsetOf("z2ui5_if_app~main", 0, 14), // a method name
    offsetOf("get_event"), // a framework method
    offsetOf("string"), // a type
    offsetOf("\`Saved\`", 0, 3), // an ordinary literal
    offsetOf("\`SAVE\` )", 0, 3), // a literal spelling an event, in a toast
    offsetOf("\`Page\`", 0, 3), // a control name
    offsetOf("SAVE and TABLE"), // a comment
    offsetOf("view->ele"), // a local variable
    offsetOf("CASE client"), // a keyword
  ];
  for (const offset of nothing) {
    assert.equal(renameTargetAt(WIRED, offset), undefined, lineOf(offset));
    assert.deepEqual(wireReferences(WIRED, offset, true), [], lineOf(offset));
    assert.deepEqual(wireReferences(WIRED, offset, false), [], lineOf(offset));
  }
});

/** What a rename of `name` takes along, as `<line text>|<from here on>` of
 *  each identifier - readable where offsets are not. */
function renamed(source: string, name: string): string[] {
  return attributeSpans(source, name).map((s) => {
    const from = source.lastIndexOf("\n", s.start) + 1;
    const to = source.indexOf("\n", s.start);
    return `${source.slice(from, s.start).trim()}|${source.slice(s.start, to)}`;
  });
}

function classWith(declarations: string, body: string, methods = ""): string {
  return `CLASS zcl_app DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
${declarations}
${methods}
ENDCLASS.
CLASS zcl_app IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
${body}
  ENDMETHOD.
ENDCLASS.
`;
}

test("the type an attribute is named after is not the attribute", () => {
  // `DATA matnr TYPE matnr.` became `DATA material TYPE material.`
  const source = classWith(
    "    DATA matnr TYPE matnr.\n    DATA mt_matnr TYPE STANDARD TABLE OF matnr WITH EMPTY KEY.\n    DATA mv_like LIKE matnr.",
    "    matnr = CONV matnr( `1` ).\n    DATA(lr) = NEW matnr( matnr )."
  );
  assert.deepEqual(renamed(source, "matnr"), [
    "DATA|matnr TYPE matnr.",
    "DATA mv_like LIKE|matnr.",
    "|matnr = CONV matnr( `1` ).",
    "DATA(lr) = NEW matnr(|matnr ).",
  ]);
});

test("a parameter or component named in front of a = is not the attribute", () => {
  const source = classWith(
    "    DATA name TYPE string.",
    `    DATA(a1) = lo->read( name = name ).
    DATA(a2) = VALUE ty_row( id = 1 name = name ).
    mt = VALUE #( ( id = 1 name = name ) ( name = \`x\` ) ).
    mt = VALUE #( FOR r IN mt WHERE ( name = name ) ( r ) ).
    DATA(a3) = mt[ name = name ].
    CREATE OBJECT lo EXPORTING name = name.
    LOOP AT mt INTO ls WHERE name = name.
    READ TABLE mt WITH KEY name = name INTO ls.
    SORT mt BY name.
    SELECT name FROM ztab WHERE name = @name INTO TABLE @mt.`
  );
  assert.deepEqual(renamed(source, "name").slice(1), [
    "DATA(a1) = lo->read( name =|name ).",
    "DATA(a2) = VALUE ty_row( id = 1 name =|name ).",
    "mt = VALUE #( ( id = 1 name =|name ) ( name = `x` ) ).",
    "mt = VALUE #( FOR r IN mt WHERE ( name =|name ) ( r ) ).",
    "DATA(a3) = mt[ name =|name ].",
    "CREATE OBJECT lo EXPORTING name =|name.",
    "LOOP AT mt INTO ls WHERE name =|name.",
    "READ TABLE mt WITH KEY name =|name INTO ls.",
    "SELECT name FROM ztab WHERE name = @|name INTO TABLE @mt.",
  ]);
});

test("an assignment and a condition are still the attribute's", () => {
  const source = classWith(
    "    DATA name TYPE string.",
    `    name = \`x\`.
    IF name = \`x\` OR ( name = \`y\` AND name IS NOT INITIAL ).
    DATA(b1) = xsdbool( name = \`x\` ).
    DATA(b2) = COND #( WHEN name = \`x\` OR ( name = \`y\` ) THEN name ).
    client->message_toast_display( |{ name }| ).
    client->_bind( val = name ).
    mt = VALUE #( ( id = xsdbool( name = \`x\` ) ) ).`
  );
  const count = [...source.matchAll(/\bname\b/g)].length;
  assert.equal(renamed(source, "name").length, count, "every one of them is the attribute");
});

test("a method's own parameter or variable of that name is left alone", () => {
  const source =
    classWith(
      "    DATA name TYPE string.",
      "    set_name( name = name ).",
      "    METHODS: set_name IMPORTING !name TYPE string,\n      read LIKE name."
    ).replace(
      "  ENDMETHOD.\nENDCLASS.\n",
      `  ENDMETHOD.
  METHOD set_name.
    me->name = name.
  ENDMETHOD.
  METHOD local.
    DATA(name) = me->name.
    WRITE name.
  ENDMETHOD.
  METHOD plain.
    CLEAR name.
  ENDMETHOD.
ENDCLASS.
`
    );
  assert.deepEqual(renamed(source, "name"), [
    "DATA|name TYPE string.",
    "read LIKE|name.",
    "set_name( name =|name ).",
    "me->|name = name.",
    "DATA(name) = me->|name.",
    "CLEAR|name.",
  ]);
  // and the cursor on the parameter is on no attribute
  assert.equal(attributeAt(source, source.indexOf("!name") + 2), undefined);
});

test("a structure declared over several statements keeps its fields", () => {
  const source = classWith(
    `    TYPES BEGIN OF ty_row.
    TYPES name TYPE string.
    TYPES END OF ty_row.
    TYPES: BEGIN OF ty_wide, id TYPE i.
    INCLUDE TYPE ty_row.
    TYPES: title TYPE string, END OF ty_wide.
    DATA name TYPE string.
    DATA title TYPE string.
    DATA BEGIN OF ms_data.
    DATA only_here TYPE string.
    DATA END OF ms_data.`,
    "    name = title."
  );
  assert.deepEqual(renamed(source, "name"), ["DATA|name TYPE string.", "|name = title."]);
  assert.deepEqual(renamed(source, "title"), ["DATA|title TYPE string.", "name =|title."]);
  assert.deepEqual(renamed(source, "only_here"), [], "a field is no attribute");
});

test("a wire whose id is no literal does not take the next argument for it", () => {
  // the id comes from a variable or a template: the first LITERAL behind the
  // action is then its method, and F2 and the completion called that an id
  const dynamic = (id: string) =>
    classWith(
      "    DATA mv_id TYPE string.",
      `    client->follow_up_action( client->_event_client(
        action = client->cs_event-control_by_id
        t_arg  = VALUE #( ( ${id} ) ( \`setBusy\` ) ( \`true\` ) ) ) ).`
    );
  assert.deepEqual(idLiterals(dynamic("mv_id")), []);
  assert.deepEqual(idLiterals(dynamic("|row_{ mv_id }|")), []);
  assert.deepEqual(idLiterals(dynamic("`TABLE`")).map((l) => l.name), ["TABLE"]);
});

test("an event that is called like an action arms nothing behind it", () => {
  const source = classWith(
    "",
    `    view->tag( n = \`Button\` )->a( n = \`press\` v = client->_event( \`SET_FOCUS\` )
        )->a( n = \`text\` v = \`Focus\` ).`
  );
  assert.deepEqual(idLiterals(source), []);
});
