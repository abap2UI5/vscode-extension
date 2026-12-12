import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareAbap } from "@abap2ui5/linter/reconstruct";
import type { ViewNode } from "@abap2ui5/linter/reconstruct";
import {
  droppedComment,
  droppedOf,
  UNREAD_CODE,
  UNREAD_SOURCE,
  unreadMessage,
  unreadOf,
  unreadSentence,
  unreadSpan,
} from "../unread";
import { runGate } from "../gate";
import { sweepEntryOf } from "../checkschedule";
import { findingsBarText, findingsBarTooltip } from "../checkcore";
import { formatDocument, withTrailer } from "../xmlformat";
import type { CheckOptions } from "../lintconfig";

/*
 * The places the view checker could not read. The contract is a linter
 * release after 0.13.2's: `unread: Array<{ line, column, text }>` on the
 * reconstruction and the check result. The bundled linter has no such field,
 * so every test here hands in a fake result - and pins that WITHOUT the
 * field the behaviour is exactly the old one.
 */

const OPTIONS: CheckOptions = { minUi5: "1.71", allow: [], rules: {}, distribution: null };

const CLASS = [
  "CLASS zcl_unread DEFINITION PUBLIC CREATE PUBLIC.",
  "  PUBLIC SECTION.",
  "    INTERFACES z2ui5_if_app.",
  "ENDCLASS.",
  "CLASS zcl_unread IMPLEMENTATION.",
  "  METHOD z2ui5_if_app~main.",
  "    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).",
  "    view->ele( n = `View` ns = `mvc`",
  "        )->a( n = `xmlns` v = `sap.m`",
  "        )->a( n = `xmlns:mvc` v = `sap.ui.core.mvc`",
  "        )->ele( `Page`",
  "            )->a( n = `title` v = get_title( )",
  "            )->tag( n = `Text` ).",
  "    client->view_display( view->stringify( ) ).",
  "  ENDMETHOD.",
  "ENDCLASS.",
  "",
].join("\n");

const SPOT = { line: 12, column: 33, text: "unresolved value expression dropped: get_title( )" };

test("unreadOf: absent field is undefined - the caller then behaves as before", () => {
  assert.equal(unreadOf(undefined), undefined);
  assert.equal(unreadOf(null), undefined);
  assert.equal(unreadOf({ notes: ["unresolved value expression dropped: x"] }), undefined);
  assert.equal(unreadOf({ unread: "nope" }), undefined);
  assert.deepEqual(unreadOf({ unread: [] }), []);
});

test("unreadOf: keeps the well-formed entries and skips the rest one by one", () => {
  assert.deepEqual(
    unreadOf({
      unread: [
        SPOT,
        { line: 0, column: 1, text: "line 0 is no line" },
        { line: 3.5, column: 1, text: "fractional" },
        { line: 4, column: 2 }, // no text
        { line: 5, column: 0, text: "  column defaults to 1  " },
        null,
        "string",
      ],
    }),
    [SPOT, { line: 5, column: 1, text: "column defaults to 1" }]
  );
});

test("the message says what was not judged and quotes the note", () => {
  const message = unreadMessage(SPOT);
  assert.match(message, /^not checked: the view checker could not read this value - the rules did not judge what it adds/);
  assert.ok(message.includes(SPOT.text));
});

test("unreadSpan: column to the end of the line's text, empty without the text, none past the end", () => {
  const lines = CLASS.split("\n");
  assert.deepEqual(unreadSpan(SPOT, lines.length, (l) => lines[l]), {
    line: 11,
    start: 32,
    end: lines[11].trimEnd().length,
  });
  assert.deepEqual(unreadSpan(SPOT, lines.length), { line: 11, start: 32, end: 32 });
  assert.equal(unreadSpan({ ...SPOT, line: 99 }, lines.length), undefined);
  // a column past the line's end lands at its end, never beyond
  assert.deepEqual(unreadSpan({ line: 1, column: 500, text: "x" }, 3, () => "abc"), {
    line: 0,
    start: 3,
    end: 3,
  });
});

test("the source and code are not the findings' - nothing that acts on a rule finding sees it", () => {
  assert.equal(UNREAD_CODE, "unread");
  assert.notEqual(UNREAD_SOURCE, "abap2UI5-linter");
});

test("runGate: the bundled linter's reconstruction carries no `unread` - the result has none", () => {
  const result = runGate(CLASS, "src/zcl_unread.clas.abap", false, OPTIONS);
  assert.equal(result.unread, undefined);
});

test("runGate: a reconstruction that places them hands them on, unchanged findings", () => {
  const prep = prepareAbap(CLASS);
  const plain = runGate(CLASS, "src/zcl_unread.clas.abap", false, { ...OPTIONS, prep });
  const placed = runGate(CLASS, "src/zcl_unread.clas.abap", false, {
    ...OPTIONS,
    prep: { ...prep, unread: [SPOT] } as typeof prep,
  });
  assert.deepEqual(placed.unread, [SPOT]);
  assert.deepEqual(
    placed.findings.map((f) => f.type),
    plain.findings.map((f) => f.type)
  );
  // an empty list is "nothing to show", not a field
  const none = runGate(CLASS, "src/zcl_unread.clas.abap", false, {
    ...OPTIONS,
    prep: { ...prep, unread: [] } as typeof prep,
  });
  assert.equal(none.unread, undefined);
});

test("runGate: a raw XML view has no reconstruction and no unread", () => {
  const xml = `<mvc:View xmlns="sap.m" xmlns:mvc="sap.ui.core.mvc"><Text text="x"/></mvc:View>`;
  assert.equal(runGate(xml, "a.view.xml", true, OPTIONS).unread, undefined);
});

test("the sweep cache keeps the spots, not the text", () => {
  const entry = sweepEntryOf("v1", { findings: [], unread: [SPOT] }, CLASS, () => "placed");
  assert.deepEqual(entry.unread, [SPOT]);
  assert.equal(sweepEntryOf("v1", { findings: [] }, CLASS, () => "placed").unread, undefined);
  // nothing checked: skipped whole
  assert.equal(
    sweepEntryOf("v1", { findings: [], unread: [SPOT], nothingChecked: "x" }, CLASS, () => "p").unread,
    undefined
  );
});

test("the status bar counts them apart - and says nothing new without them", () => {
  const zero = { errors: 0, warnings: 0, hints: 0, fixable: 0 };
  assert.equal(findingsBarText(zero), "$(check) abap2UI5");
  assert.equal(findingsBarText({ ...zero, unread: 0 }), "$(check) abap2UI5");
  assert.equal(findingsBarText({ ...zero, unread: 2 }), "$(check) abap2UI5 $(eye-closed) 2");
  assert.equal(
    findingsBarText({ ...zero, warnings: 1, unread: 1 }),
    "$(warning) 1 $(eye-closed) 1"
  );
  assert.match(findingsBarTooltip({ ...zero, unread: 2 }), /2 values the view checker could not read/);
  assert.doesNotMatch(findingsBarTooltip(zero), /could not read/);
  assert.equal(unreadSentence(0), "");
  assert.match(unreadSentence(1), /^1 value the view checker could not read - the rules did not judge it\.$/);
});

test("the reconstructed-XML preview: placed spots when the linter places them, else the dropped notes", () => {
  const notes = [
    "unresolved value expression dropped: get_title( )",
    "bound variable mv_x has no DATA declaration — mocked as string",
    "unparsed attribute call: a( foo )",
  ];
  assert.deepEqual(droppedOf({ notes }), [
    { text: notes[0] },
    { text: notes[2] },
  ]);
  assert.deepEqual(droppedOf({ notes, unread: [SPOT] } as never), [SPOT]);
  assert.deepEqual(droppedOf(undefined), []);
  assert.deepEqual(droppedComment([]), []);
  const comment = droppedComment([SPOT, { text: "unparsed element call: x--y" }]);
  assert.equal(comment[0].startsWith("<!--"), true);
  assert.equal(comment[comment.length - 1], "-->");
  assert.ok(comment.some((l) => l.includes(`line 12:33 - ${SPOT.text}`)));
  // `--` cannot stand inside an XML comment
  assert.ok(comment.slice(1, -1).every((l) => !l.includes("--")));
});

test("the bundled reconstruction's own notes reach the preview's list", () => {
  const prep = prepareAbap(CLASS);
  const dropped = droppedOf(prep);
  assert.ok(
    dropped.some((d) => /get_title/.test(d.text)),
    `the fixture stopped dropping get_title( ): ${JSON.stringify(prep.notes)}`
  );
});

test("withTrailer appends lines that render no builder call", () => {
  const view: ViewNode = { name: "Text", ns: null, attrs: [["text", "x"]], children: [] };
  const formatted = formatDocument([view], "ZCL_X");
  assert.equal(withTrailer(formatted, []), formatted);
  const trailed = withTrailer(formatted, ["<!-- a", "-->"]);
  assert.ok(trailed.text.endsWith("<!-- a\n-->\n"));
  assert.equal(trailed.text.split("\n").length, trailed.lineOffsets.length);
  assert.deepEqual(trailed.lineOffsets.slice(-2), [undefined, undefined]);
  assert.ok(trailed.text.startsWith(formatted.text));
});
