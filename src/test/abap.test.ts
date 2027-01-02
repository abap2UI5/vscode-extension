import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isStoredExample,
  classNameOf,
  isAppClass,
  appClassInfoOf,
  isAppClassDeep,
  isAppInfoDeep,
  methodImplementations,
  superclassOf,
  usesBuilder,
} from "../abap";

test("an app class is recognised in both INTERFACES spellings", () => {
  assert.ok(isAppClass("CLASS zcl_a DEFINITION.\n  INTERFACES z2ui5_if_app.\n"));
  // The chained form is just as common - and used to fall through, so F9
  // silently toggled a breakpoint instead of launching the app.
  assert.ok(isAppClass("  INTERFACES: z2ui5_if_app.\n"));
  assert.ok(isAppClass("  INTERFACES:\n    z2ui5_if_app,\n    if_serializable_object.\n"));
  assert.ok(isAppClass("  interfaces z2ui5_if_app ."));
});

test("the app interface counts anywhere in a chained INTERFACES", () => {
  // one comma further than the colon bug: listed after another interface,
  // the app interface used to fall through exactly the same way
  assert.ok(isAppClass("  INTERFACES: if_serializable_object, z2ui5_if_app.\n"));
  assert.ok(
    isAppClass(
      "  INTERFACES:\n    if_serializable_object,\n    z2ui5_if_app.\n"
    )
  );
  // but never across a statement boundary
  assert.equal(
    isAppClass("  INTERFACES if_serializable_object.\n  DATA z2ui5_if_app TYPE string.\n"),
    false
  );
});

test("a class implementing something else is not an app", () => {
  assert.equal(isAppClass("INTERFACES z2ui5_if_app_types."), false);
  assert.equal(isAppClass("INTERFACES if_oo_adt_classrun."), false);
  assert.equal(
    isAppClass("INTERFACES: if_serializable_object, z2ui5_if_app_types."),
    false
  );
});

test("only the generic builder counts as checkable", () => {
  assert.ok(usesBuilder("DATA(v) = z2ui5_cl_ui5_view_builder=>factory( )."));
  assert.ok(usesBuilder("z2ui5_cl_ui5_view_builder=>FACTORY( )"));
  // The typed builder is on its way out and deliberately not reconstructed.
  assert.equal(usesBuilder("DATA(v) = z2ui5_cl_xml_view=>factory( )."), false);
});

test("the class name comes from the definition, upper-cased", () => {
  assert.equal(
    classNameOf("CLASS zcl_my_app DEFINITION PUBLIC.", "whatever.abap"),
    "ZCL_MY_APP"
  );
});

test("a class name quoted in a comment does not win", () => {
  const source = [
    '" CLASS zcl_from_the_docs DEFINITION',
    "* CLASS zcl_old DEFINITION",
    "CLASS zcl_real DEFINITION PUBLIC FINAL.",
  ].join("\n");
  assert.equal(classNameOf(source, "x.clas.abap"), "ZCL_REAL");
});

test("without a definition the file name is used", () => {
  assert.equal(classNameOf("* nothing here", "/tmp/zcl_fallback.clas.abap"), "ZCL_FALLBACK");
  assert.equal(classNameOf("", "zcl_plain.abap"), "ZCL_PLAIN");
});

test("a DEFINITION DEFERRED is an announcement, not the definition", () => {
  const source = [
    "CLASS lcl_helper DEFINITION DEFERRED.",
    "CLASS zcl_app DEFINITION PUBLIC INHERITING FROM zcl_app_base.",
    "  PUBLIC SECTION.",
    "ENDCLASS.",
  ].join("\n");
  assert.equal(classNameOf(source, "zcl_app.clas.abap"), "ZCL_APP");
  // the deferred line used to answer for the real class - with no
  // INHERITING FROM, so an app behind it went unrecognised
  assert.equal(superclassOf(source), "ZCL_APP_BASE");
  // a file holding only local classes still names its first one
  assert.equal(
    classNameOf("CLASS lcl_only DEFINITION.\nENDCLASS.", "x.abap"),
    "LCL_ONLY"
  );
});

test("a LOCAL FRIENDS statement does not name the include after the class", () => {
  // the standard test include: opening it used to put ZCL_BASE (not an
  // app) into the index in place of the real base class
  const include = [
    "CLASS ltcl_test DEFINITION DEFERRED.",
    "CLASS zcl_base DEFINITION LOCAL FRIENDS ltcl_test.",
    "CLASS ltcl_test DEFINITION FINAL FOR TESTING.",
    "ENDCLASS.",
  ].join("\n");
  assert.equal(classNameOf(include, "zcl_base.clas.testclasses.abap"), "LTCL_TEST");
  assert.equal(
    classNameOf("CLASS zcl_base DEFINITION LOCAL FRIENDS ltcl_test.", "zcl_base.clas.testclasses.abap"),
    "ZCL_BASE.CLAS.TESTCLASSES"
  );
});

test("errorTokens pulls paths and quoted names out of an error text", () => {
  const { errorTokens } = require("../abap") as typeof import("../abap");
  const tokens = errorTokens(
    `Failed to load "sap/m/Tabel" - binding /MT_TRAVELS/STATUS resolved to undefined`
  );
  assert.ok(tokens.includes("/MT_TRAVELS/STATUS"));
  assert.ok(tokens.includes("sap/m/Tabel"));
  // longest first, so the specific token wins the lookup
  assert.equal(tokens[0].length >= tokens[tokens.length - 1].length, true);
  assert.deepEqual(errorTokens("nothing to see"), []);
});

test("declarationSpan finds the TYPES field, else the DATA line", () => {
  const { declarationSpan } = require("../abap") as typeof import("../abap");
  const src =
    "CLASS zcl_x DEFINITION PUBLIC.\n" +
    "  PUBLIC SECTION.\n" +
    "    TYPES: BEGIN OF ty_s_travel,\n" +
    "             id TYPE string,\n" +
    "             status TYPE string,\n" +
    "           END OF ty_s_travel.\n" +
    "    DATA mt_travels TYPE STANDARD TABLE OF ty_s_travel WITH EMPTY KEY.\n" +
    "    DATA mv_title TYPE string.\n" +
    "ENDCLASS.\n";
  const field = declarationSpan(src, "/MT_TRAVELS/STATUS");
  assert.ok(field);
  assert.equal(src.slice(field!.start, field!.end), "status");
  const root = declarationSpan(src, "/MV_TITLE");
  assert.ok(root);
  assert.equal(src.slice(root!.start, root!.end), "mv_title");
  // a relative path (a row field) resolves through the TYPES block too:
  // its single segment is not a DATA variable, so the root fallback misses
  // and the field lookup must have answered
  const rel = declarationSpan(src, "/MT_TRAVELS/ID");
  assert.equal(src.slice(rel!.start, rel!.end), "id");
  assert.equal(declarationSpan(src, "/NOPE"), undefined);
});

test("declarationSpan does not land on a commented-out declaration", () => {
  const { declarationSpan } = require("../abap") as typeof import("../abap");
  const src = [
    '" DATA mv_title TYPE string - the old spot',
    "CLASS zcl_x DEFINITION PUBLIC.",
    "  PUBLIC SECTION.",
    "    DATA mv_title TYPE string.",
    "ENDCLASS.",
  ].join("\n");
  const span = declarationSpan(src, "/MV_TITLE");
  assert.ok(span);
  assert.equal(src.slice(span!.start, span!.end), "mv_title");
  assert.equal(src.slice(0, span!.start).split("\n").length, 4, "the comment won");
});

test("declarationSpan goes to the attribute, not to a field of the same name", () => {
  const { declarationSpan } = require("../abap") as typeof import("../abap");
  const src = [
    "CLASS zcl_x DEFINITION PUBLIC.",
    "  PUBLIC SECTION.",
    "    TYPES: BEGIN OF ty_s_order,",
    "             name TYPE string,",
    "           END OF ty_s_order.",
    "    TYPES: BEGIN OF ty_s_item,",
    "             name TYPE string,",
    "           END OF ty_s_item,",
    "           ty_t_item TYPE STANDARD TABLE OF ty_s_item WITH EMPTY KEY.",
    "    DATA mt_item TYPE ty_t_item.",
    "    DATA ms_item TYPE ty_s_item.",
    "    DATA name TYPE string.",
    "    DATA mv_copy LIKE name.",
    "ENDCLASS.",
  ].join("\n");
  const line = (path: string) => {
    const span = declarationSpan(src, path);
    return span && src.slice(0, span.start).split("\n").length;
  };
  assert.equal(line("/NAME"), 12, "the row type's field won");
  assert.equal(line("/MV_COPY"), 13, "a LIKE declaration is one as well");
  // two row types with a field of that name: the one the attribute has
  assert.equal(line("/MS_ITEM/NAME"), 7);
  assert.equal(line("/MT_ITEM/NAME"), 7, "through the table type");
});

test("declarationSpan reads the statement-per-line BEGIN OF form too", () => {
  const { declarationSpan } = require("../abap") as typeof import("../abap");
  const src = [
    "CLASS zcl_x DEFINITION PUBLIC.",
    "  PUBLIC SECTION.",
    "    TYPES BEGIN OF ty_s_row.",
    "    TYPES id TYPE string.",
    "    TYPES END OF ty_s_row.",
    "    DATA mt_rows TYPE STANDARD TABLE OF ty_s_row WITH EMPTY KEY.",
    "ENDCLASS.",
  ].join("\n");
  const span = declarationSpan(src, "/MT_ROWS/ID");
  assert.ok(span, "the non-chained block form was not entered");
  assert.equal(src.slice(span!.start, span!.end), "id");
});

/*
 * An app that inherits the interface (abap2UI5/vscode-extension#81).
 *
 * A shared base class carrying `INTERFACES z2ui5_if_app` and the lifecycle
 * methods, with each app redefining them, is a common way to keep a team's
 * apps uniform. To the editor those apps looked like ordinary classes: F9,
 * the CodeLens, the apps tree and the navigation map all went quiet.
 */

const BASE = `CLASS zcl_app_base DEFINITION PUBLIC ABSTRACT CREATE PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
  PROTECTED SECTION.
    METHODS on_init ABSTRACT.
ENDCLASS.

CLASS zcl_app_base IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
  ENDMETHOD.
ENDCLASS.`;

const CHILD = `CLASS zcl_my_app DEFINITION PUBLIC FINAL CREATE PUBLIC
  INHERITING FROM zcl_app_base.
  PROTECTED SECTION.
    METHODS on_init REDEFINITION.
ENDCLASS.

CLASS zcl_my_app IMPLEMENTATION.
  METHOD on_init.
  ENDMETHOD.
ENDCLASS.`;

const resolver = (classes: Record<string, string>) => (name: string) =>
  classes[name.toUpperCase()];

test("superclassOf reads the name out of the definition statement", () => {
  assert.equal(superclassOf(CHILD), "ZCL_APP_BASE");
  assert.equal(superclassOf(BASE), undefined);
  assert.equal(
    superclassOf("CLASS zcl_x DEFINITION INHERITING FROM zcl_b FINAL."),
    "ZCL_B"
  );
});

test("superclassOf ignores a commented-out INHERITING FROM", () => {
  const source = [
    "* CLASS zcl_old DEFINITION INHERITING FROM zcl_wrong.",
    "CLASS zcl_x DEFINITION PUBLIC.",
    '  " INHERITING FROM zcl_also_wrong',
    "  PUBLIC SECTION.",
    "ENDCLASS.",
  ].join("\n");
  assert.equal(superclassOf(source), undefined);
});

test("superclassOf does not read a second class's parent", () => {
  const source = [
    "CLASS zcl_first DEFINITION PUBLIC.",
    "  PUBLIC SECTION.",
    "ENDCLASS.",
    "CLASS zcl_second DEFINITION INHERITING FROM zcl_base.",
    "ENDCLASS.",
  ].join("\n");
  assert.equal(superclassOf(source), undefined);
});

test("a class inheriting the interface is an app", () => {
  const sourceOf = resolver({ ZCL_APP_BASE: BASE });
  assert.equal(isAppClass(CHILD), false, "it does not write the interface");
  assert.equal(isAppClassDeep(CHILD, sourceOf), true);
  assert.equal(isAppClassDeep(BASE, sourceOf), true);
});

test("the chain is followed over several levels", () => {
  const middle = `CLASS zcl_mid DEFINITION PUBLIC INHERITING FROM zcl_app_base.
ENDCLASS.`;
  const leaf = `CLASS zcl_leaf DEFINITION PUBLIC INHERITING FROM zcl_mid.
ENDCLASS.`;
  const sourceOf = resolver({ ZCL_APP_BASE: BASE, ZCL_MID: middle });
  assert.equal(isAppClassDeep(leaf, sourceOf), true);
});

test("an unreachable base class means 'not an app', not a guess", () => {
  // the normal case for a base class in another package this window cannot see
  assert.equal(isAppClassDeep(CHILD, () => undefined), false);
});

test("a class that inherits from something unrelated is not an app", () => {
  const other = `CLASS zcl_other DEFINITION PUBLIC.
ENDCLASS.`;
  assert.equal(
    isAppClassDeep(CHILD, resolver({ ZCL_APP_BASE: other })),
    false
  );
});

test("an inheritance cycle in a half-written buffer terminates", () => {
  const a = "CLASS zcl_a DEFINITION PUBLIC INHERITING FROM zcl_b.\nENDCLASS.";
  const b = "CLASS zcl_b DEFINITION PUBLIC INHERITING FROM zcl_a.\nENDCLASS.";
  assert.equal(isAppClassDeep(a, resolver({ ZCL_A: a, ZCL_B: b })), false);
});

/*
 * The same walk over the app-class INDEX (appclasses.ts): it remembers per
 * class only `{ isApp, superclass }`, not the source, so the lookup has its
 * own entry point - and it must keep answering exactly like the source-fed
 * walk did.
 */

const infoResolver = (classes: Record<string, string>) => (name: string) => {
  const source = classes[name.toUpperCase()];
  return source === undefined ? undefined : appClassInfoOf(source);
};

test("appClassInfoOf keeps exactly the two answers the walk asks", () => {
  assert.deepEqual(appClassInfoOf(BASE), { isApp: true, superclass: undefined });
  assert.deepEqual(appClassInfoOf(CHILD), {
    isApp: false,
    superclass: "ZCL_APP_BASE",
  });
});

test("the info walk recognises inheritance like the source walk", () => {
  const middle = `CLASS zcl_mid DEFINITION PUBLIC INHERITING FROM zcl_app_base.
ENDCLASS.`;
  const leaf = `CLASS zcl_leaf DEFINITION PUBLIC INHERITING FROM zcl_mid.
ENDCLASS.`;
  const infoOf = infoResolver({ ZCL_APP_BASE: BASE, ZCL_MID: middle });
  assert.equal(isAppInfoDeep(CHILD, infoOf), true, "one hop");
  assert.equal(isAppInfoDeep(leaf, infoOf), true, "two hops");
  assert.equal(isAppInfoDeep(BASE, infoOf), true, "writes it itself");
});

test("the info walk answers 'not an app' for an unknown parent, not a guess", () => {
  assert.equal(isAppInfoDeep(CHILD, () => undefined), false);
});

test("the info walk terminates on a cycle and rejects an unrelated chain", () => {
  const a = "CLASS zcl_a DEFINITION PUBLIC INHERITING FROM zcl_b.\nENDCLASS.";
  const b = "CLASS zcl_b DEFINITION PUBLIC INHERITING FROM zcl_a.\nENDCLASS.";
  assert.equal(isAppInfoDeep(a, infoResolver({ ZCL_A: a, ZCL_B: b })), false);
  const other = "CLASS zcl_other DEFINITION PUBLIC.\nENDCLASS.";
  assert.equal(
    isAppInfoDeep(CHILD, infoResolver({ ZCL_APP_BASE: other })),
    false
  );
});

test("a METHOD line inside a string template is not an implementation", () => {
  // an app generating ABAP writes method lines into a template - reading the
  // source raw handed Ctrl+T a phantom symbol for the generated text
  const source =
    "METHOD real_one.\n" +
    "  DATA(gen) = |first line\n" +
    "METHOD phantom.\n" +
    "|.\n" +
    "ENDMETHOD.\n";
  const methods = methodImplementations(source);
  assert.deepEqual(
    methods.map((m) => m.name),
    ["real_one"]
  );
  // the offsets still point into the original source
  assert.equal(
    source.slice(methods[0].start, methods[0].end),
    "real_one"
  );
});

test("a method's offset is its name, not a look-alike inside the keyword", () => {
  // lower-case `method meth.` - the name used to be searched for in the
  // matched line, and `meth` (or `e`, `od`, ...) is found inside `method`
  const source =
    "CLASS zcl_x IMPLEMENTATION.\r\n" +
    "  method meth.\r\n" +
    "  endmethod.\r\n" +
    "  method e.\r\n" +
    "  endmethod.\r\n" +
    "ENDCLASS.\r\n";
  const methods = methodImplementations(source);
  assert.deepEqual(
    methods.map((m) => [m.name, m.start, source.slice(m.start - 7, m.end)]),
    [
      ["meth", source.indexOf("meth."), "method meth"],
      ["e", source.indexOf("e."), "method e"],
    ]
  );
});

// ---------------------------------------------------------------------------
// Whose method a call names - what F12 may jump to
// ---------------------------------------------------------------------------

test("a bare call or one on me-> is the class's own method", () => {
  const { isOwnMethodCall } = require("../abap") as typeof import("../abap");
  assert.equal(isOwnMethodCall("    "), true);
  assert.equal(isOwnMethodCall("    me->"), true);
  assert.equal(isOwnMethodCall("    ME->"), true);
  assert.equal(isOwnMethodCall("    DATA(view) = "), true);
});

test("a call on any other receiver is somebody else's method", () => {
  // every gallery template declares a view_display of its own, and F12 on
  // `client->view_display( )` used to jump there
  const { isOwnMethodCall } = require("../abap") as typeof import("../abap");
  assert.equal(isOwnMethodCall("    client->"), false);
  assert.equal(isOwnMethodCall("    super->"), false);
  assert.equal(isOwnMethodCall("    zcl_helper=>"), false);
  assert.equal(isOwnMethodCall("    lo_app->mo_child->"), false);
  assert.equal(isOwnMethodCall("    zcl_x=>factory( )->"), false);
});

// ---------------------------------------------------------------------------
// Which documents are ABAP sources of this window
// ---------------------------------------------------------------------------

test("an ABAP document counts by language id, whatever its scheme", () => {
  const { isAbapSourceDocument } = require("../abap") as typeof import("../abap");
  for (const scheme of ["file", "adt", "abapfs", "untitled", "vscode-vfs"]) {
    assert.equal(
      isAbapSourceDocument({ languageId: "abap", scheme, path: "/ZCL_X" }),
      true,
      scheme
    );
  }
  // an .abap file whose language id was not set still counts
  assert.equal(
    isAbapSourceDocument({ languageId: "plaintext", scheme: "file", path: "/x/zcl_x.clas.abap" }),
    true
  );
  assert.equal(
    isAbapSourceDocument({ languageId: "plaintext", scheme: "file", path: "/x/readme.md" }),
    false
  );
});

test("a copy of a class in a diff or an output channel is not a source", () => {
  // the revision side of a `git:` diff has language id abap too - it used to
  // enter the scan as a second class of the same name (a duplicate row in the
  // apps tree, and an old revision overriding the class's index entry)
  const { isAbapSourceDocument } = require("../abap") as typeof import("../abap");
  for (const scheme of ["git", "gitlens", "pr", "review", "output"]) {
    assert.equal(
      isAbapSourceDocument({ languageId: "abap", scheme, path: "/x/zcl_x.clas.abap" }),
      false,
      scheme
    );
  }
});

test("a CLASS DEFINITION inside a string template does not name the class", () => {
  // an app that generates ABAP writes one at the start of a template line -
  // read raw, it won over the real definition further down
  const { classDefinitionOffset } = require("../abap") as typeof import("../abap");
  const source = [
    "CLASS lcl_gen IMPLEMENTATION.",
    "  METHOD emit.",
    "    rv_code = |",
    "CLASS zcl_fake DEFINITION PUBLIC INHERITING FROM zcl_fake_base.",
    "ENDCLASS.|.",
    "  ENDMETHOD.",
    "ENDCLASS.",
    "",
    "CLASS zcl_gen DEFINITION PUBLIC INHERITING FROM zcl_gen_base.",
    "  PUBLIC SECTION.",
    "ENDCLASS.",
  ].join("\n");
  assert.equal(classNameOf(source, "x.clas.abap"), "ZCL_GEN");
  assert.equal(superclassOf(source), "ZCL_GEN_BASE");
  assert.equal(classDefinitionOffset(source), source.indexOf("CLASS zcl_gen DEFINITION"));
});

test("only the guided example is an editable source under VS Code user data", () => {
  const path = "/profile/User/globalStorage/abap2ui5.abap2ui5/example/zcl_a2ui5_demo.clas.abap";
  assert.ok(isStoredExample({ scheme: "vscode-userdata", path }));
  assert.ok(!isStoredExample({ scheme: "git", path }));
  assert.ok(!isStoredExample({ scheme: "vscode-userdata", path: path.replace("demo", "other") }));
});

test("a class's includes are not classes of their own", () => {
  const { isClassInclude } = require("../abap") as typeof import("../abap");
  for (const include of ["testclasses", "locals_def", "locals_imp", "macros"]) {
    assert.ok(isClassInclude(`/src/zcl_app.clas.${include}.abap`), include);
  }
  assert.ok(isClassInclude("/src/ZCL_APP.CLAS.TESTCLASSES.ABAP"));
  // the class itself, a report, an ADT document without an extension
  for (const path of ["/src/zcl_app.clas.abap", "/src/zrep.prog.abap", "/sap/bc/adt/zcl_app"]) {
    assert.equal(isClassInclude(path), false, path);
  }
});
