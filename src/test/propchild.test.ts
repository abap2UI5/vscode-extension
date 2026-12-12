import { test } from "node:test";
import assert from "node:assert/strict";
import * as path from "path";
import { loadSnapshot } from "@abap2ui5/linter/properties";
import { controlCallAt } from "../context";
import { addChildEdits, childrenInfo, controlsFor, structureRefusal } from "../propchild";
import { isRefusal } from "../propbind";
import { controlMessage } from "../propform";
import { chainFormatEdits } from "../chainformat";
import { APP_TEMPLATES } from "../template";
import { prepareAbap } from "@abap2ui5/linter/reconstruct";
import type { ViewNode } from "@abap2ui5/linter/reconstruct";
import type { Snapshot } from "../metadata";
import type { SpanEdit } from "../propedit";

/*
 * "Add child…" in the Control Properties view: the aggregations and
 * candidates offered (against the REAL bundled snapshot, like
 * metadata.test.ts - a renamed section would empty the offers silently), the
 * chain lines written - held to the linter's own chain-house-layout rule -
 * and the refusals the browser playground's Properties sheet has.
 */

const data = loadSnapshot(path.join(__dirname, "properties.json")) as unknown as Snapshot;

/** The house layout, one chain hanging off factory( ), the shape of the
 *  view-chain-layout skill's own example. */
const APP = `CLASS zcl_x DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
    DATA name    TYPE string.
    DATA t_items TYPE STANDARD TABLE OF string WITH EMPTY KEY.
ENDCLASS.
CLASS zcl_x IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
    DATA(view) = z2ui5_cl_ui5_view_builder=>factory(
        )->ele( n = \`View\` ns = \`mvc\`
            )->a( n = \`xmlns\`     v = \`sap.m\`
            )->a( n = \`xmlns:mvc\` v = \`sap.ui.core.mvc\`

            )->ele( \`Page\`
                )->a( n = \`title\` v = \`My App\`

                )->ele( \`List\`
                    )->a( n = \`items\` v = client->_bind( t_items )

                    )->ele( \`items\`
                        )->tag( \`StandardListItem\`
                            )->a( n = \`title\` v = \`{TITLE}\`

                    )->end(
                )->end(

                )->tag( \`Button\`
                    )->a( n = \`text\`  v = \`Save\`
                    )->a( n = \`press\` v = client->_event( \`SAVE\` ) ).
    client->view_display( view->stringify( ) ).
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

function added(source: string, needle: string, aggregation: string, control: string) {
  const plan = addChildEdits(source, callAt(source, needle), data, aggregation, control);
  assert.ok(!isRefusal(plan), isRefusal(plan) ? plan.error : "");
  const out = apply(source, plan.edits);
  return { out, plan };
}

/** The reconstructed view as `Name(child,child)` - what the chain BUILDS,
 *  read by the linter, so an insertion in the wrong container shows. */
function shape(source: string): string {
  const walk = (node: ViewNode): string => {
    const kids = node.children.map(walk).filter(Boolean);
    if (node.name === null) {
      return kids.join(",");
    }
    return kids.length ? `${node.name}(${kids.join(",")})` : node.name;
  };
  return prepareAbap(source).nodes.map(walk).join(";");
}

/** The layout findings of the linter's own rule - none for a house chain. */
function layoutFixes(source: string): number {
  return chainFormatEdits(source).length;
}

test("a control goes at the end of the default aggregation, in the house layout", () => {
  assert.equal(layoutFixes(APP), 0, "the fixture itself is in the house layout");
  const { out, plan } = added(APP, "`Page`", "content", "sap.m.Text");
  assert.ok(
    out.includes(
      "                    )->a( n = `press` v = client->_event( `SAVE` )\n" +
        "                )->tag( `Text` ).\n"
    ),
    out
  );
  assert.equal(layoutFixes(out), 0, "chain-house-layout has nothing to say");
  assert.ok(shape(out).includes("Page(List(items(StandardListItem)),Button,Text)"), shape(out));
  assert.equal(out.slice(plan.reveal, plan.reveal + 3), "tag", "the cursor lands on the new call");
});

test("a non-default aggregation gets its element, written by the chain writer", () => {
  const { out } = added(APP, "`Page`", "footer", "sap.m.OverflowToolbar");
  assert.ok(
    out.includes(
      "                    )->a( n = `press` v = client->_event( `SAVE` )\n" +
        "                )->ele( `footer`\n" +
        "                    )->tag( `OverflowToolbar`\n" +
        "\n" +
        "                )->end( ).\n"
    ),
    out
  );
  assert.equal(layoutFixes(out), 0);
  assert.ok(shape(out).includes("Button,footer(OverflowToolbar))"), shape(out));
});

test("an aggregation element already written takes the child, before its end( )", () => {
  const { out } = added(APP, "`List`", "items", "sap.m.StandardListItem");
  assert.ok(
    out.includes(
      "                            )->a( n = `title` v = `{TITLE}`\n" +
        "                        )->tag( `StandardListItem`\n" +
        "\n" +
        "                    )->end(\n"
    ),
    out
  );
  assert.equal(layoutFixes(out), 0);
  assert.ok(shape(out).includes("List(items(StandardListItem,StandardListItem))"), shape(out));
});

test("a container closed inside the statement gets the child in front of its end( )", () => {
  const { out } = added(APP, "`List`", "infoToolbar", "sap.m.Toolbar");
  assert.ok(
    out.includes(
      "                    )->end(\n" +
        "                    )->ele( `infoToolbar`\n" +
        "                        )->tag( `Toolbar`\n" +
        "\n" +
        "                    )->end(\n" +
        "                )->end(\n"
    ),
    out
  );
  assert.equal(layoutFixes(out), 0);
  assert.ok(shape(out).includes("List(items(StandardListItem),infoToolbar(Toolbar))"), shape(out));
});

test("containers the statement leaves open below the target are closed first", () => {
  // the chain stops inside List's items - a child of Page goes after them
  const open = APP.replace(
    /\n\n {20}\)->end\(\n {16}\)->end\(\n\n {16}\)->tag\( `Button`\n.*\n.*\)\.\n/,
    " ).\n"
  );
  assert.notEqual(open, APP);
  assert.equal(layoutFixes(open), 0);
  const { out } = added(open, "`Page`", "content", "sap.m.Button");
  assert.ok(
    out.includes(
      "                            )->a( n = `title` v = `{TITLE}`\n" +
        "\n" +
        "                    )->end(\n" +
        "                )->end(\n" +
        "\n" +
        "                )->tag( `Button` ).\n"
    ),
    out
  );
  assert.equal(layoutFixes(out), 0);
  assert.ok(shape(out).includes("Page(List(items(StandardListItem)),Button)"), shape(out));
});

const LEAVES = `CLASS zcl_x DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
ENDCLASS.
CLASS zcl_x IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).
    view->ele( \`Page\`
        )->tag( \`HBox\`
            )->a( n = \`width\` v = \`100%\`
        )->tag( \`Button\`
            )->a( n = \`text\` v = \`Go\`
        )->tag( \`VBox\` ).
    client->view_display( view->stringify( ) ).
  ENDMETHOD.
ENDCLASS.
`;

test("a tag( ) leaf that gets its first child becomes an ele( ) with an end( )", () => {
  assert.equal(layoutFixes(LEAVES), 0);
  const { out, plan } = added(LEAVES, "`HBox`", "items", "sap.m.Text");
  assert.ok(
    out.includes(
      "        )->ele( `HBox`\n" +
        "            )->a( n = `width` v = `100%`\n" +
        "\n" +
        "            )->tag( `Text`\n" +
        "\n" +
        "        )->end(\n" +
        "\n" +
        "        )->tag( `Button`\n"
    ),
    out
  );
  assert.equal(layoutFixes(out), 0);
  assert.equal(shape(out), "Page(HBox(Text),Button,VBox)");
  assert.equal(out.slice(plan.reveal, plan.reveal + 3), "tag");
});

test("a leaf that ends the statement keeps the statement's end on its new end( )", () => {
  const { out } = added(LEAVES, "`VBox`", "items", "sap.m.Text");
  assert.ok(
    out.includes(
      "        )->ele( `VBox`\n" +
        "            )->tag( `Text`\n" +
        "\n" +
        "        )->end( ).\n"
    ),
    out
  );
  assert.equal(layoutFixes(out), 0);
  assert.equal(shape(out), "Page(HBox,Button,VBox(Text))");
});

test("every app template takes a child in each of its containers", () => {
  let tried = 0;
  for (const template of APP_TEMPLATES) {
    const source = template.source;
    for (let at = source.indexOf("->ele("); at >= 0; at = source.indexOf("->ele(", at + 1)) {
      const call = controlCallAt(source, at + 2);
      if (!call?.control) {
        continue;
      }
      const info = childrenInfo(data, source, call, undefined);
      const target = info?.aggregations.find((a) => a.isDefault && !a.full);
      if (!info || info.refusal || !target) {
        continue;
      }
      const offer = (info.candidates[target.type] ?? []).find((c) => c.label === "Text" || c.label === "Title");
      if (!offer) {
        continue;
      }
      const plan = addChildEdits(source, call, data, target.name, offer.control);
      assert.ok(!isRefusal(plan), `${template.id} ${call.label}: ${isRefusal(plan) ? plan.error : ""}`);
      const out = apply(source, plan.edits);
      assert.equal(
        layoutFixes(out),
        layoutFixes(source),
        `${template.id} ${call.label}: no new layout finding`
      );
      assert.ok(
        shape(out).length > shape(source).length,
        `${template.id} ${call.label}: the reconstruction has the new control`
      );
      tried++;
    }
  }
  assert.ok(tried >= APP_TEMPLATES.length, `children were added ${tried} times`);
});

test("refused: a comment in the chain statement", () => {
  const commented = APP.replace(
    "                )->a( n = `title` v = `My App`\n",
    "                )->a( n = `title` v = `My App` \" the page\n"
  );
  const call = callAt(commented, "`Page`");
  assert.match(structureRefusal(commented, call) ?? "", /comments/);
  const plan = addChildEdits(commented, call, data, "content", "sap.m.Text");
  assert.ok(isRefusal(plan) && /comments/.test(plan.error));
  assert.match(childrenInfo(data, commented, call, "1.71")?.refusal ?? "", /comments/, "the form says it on the button");
  // a comment above the statement is not in the chain
  const above = APP.replace("    DATA(view) =", "    \" the view\n* built in one chain\n    DATA(view) =");
  assert.equal(structureRefusal(above, callAt(above, "`Page`")), undefined);
  assert.ok(!isRefusal(addChildEdits(above, callAt(above, "`Page`"), data, "content", "sap.m.Text")));
});

test("refused: a statement whose variable the method goes on using", () => {
  const split = `CLASS zcl_x DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
ENDCLASS.
CLASS zcl_x IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
    DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).
    DATA(page) = view->ele( \`Page\`
        )->a( n = \`title\` v = \`x\` ).
    page->tag( \`Button\`
        )->a( n = \`text\` v = \`Go\` ).
    client->view_display( view->stringify( ) ).
  ENDMETHOD.
ENDCLASS.
`;
  const plan = addChildEdits(split, callAt(split, "`Page`"), data, "content", "sap.m.Text");
  assert.ok(isRefusal(plan) && /`page` is used after this statement/.test(plan.error), JSON.stringify(plan));
  // the statement on the handle itself is not reused - a leaf there may grow
  const next = addChildEdits(split, callAt(split, "`Button`"), data, "customData", "sap.ui.core.CustomData");
  assert.ok(isRefusal(next), "Button's inherited aggregations are not offered");
  // and a variable used only to render the view is no reuse
  assert.equal(structureRefusal(APP, callAt(APP, "`Page`")), undefined);
});

test("refused: a filled single aggregation, a control the type does not take, a chain on one line", () => {
  const { out } = added(APP, "`Page`", "footer", "sap.m.Bar");
  const filled = addChildEdits(out, callAt(out, "`Page`"), data, "footer", "sap.m.Toolbar");
  assert.ok(isRefusal(filled) && /holds one control/.test(filled.error), JSON.stringify(filled));
  const wrongType = addChildEdits(APP, callAt(APP, "`Page`"), data, "footer", "sap.m.Button");
  assert.ok(isRefusal(wrongType) && /takes sap\.m\.IBar/.test(wrongType.error));
  const unknown = addChildEdits(APP, callAt(APP, "`Page`"), data, "nope", "sap.m.Text");
  assert.ok(isRefusal(unknown));
  const oneLine = APP.replace(
    "                    )->a( n = `text`  v = `Save`\n                    )->a( n = `press`",
    "                    )->a( n = `text`  v = `Save` )->a( n = `press`"
  );
  assert.notEqual(oneLine, APP);
  const squashed = addChildEdits(oneLine, callAt(oneLine, "`Page`"), data, "content", "sap.m.Text");
  assert.ok(isRefusal(squashed) && /one call per line/.test(squashed.error), JSON.stringify(squashed));
});

test("candidates: what the aggregation's type takes, interfaces included, newer ones marked", () => {
  const bars = controlsFor(data, "sap.m.IBar", APP, "1.71").map((c) => c.label);
  assert.ok(bars.includes("Bar") && bars.includes("OverflowToolbar") && bars.includes("Toolbar"), bars.join());
  assert.ok(!bars.includes("Button"));
  const content = controlsFor(data, "sap.ui.core.Control", APP, "1.71");
  const illustrated = content.find((c) => c.label === "IllustratedMessage");
  assert.ok(illustrated?.tooNew, "IllustratedMessage (1.98) is newer than 1.71");
  assert.equal(illustrated?.since, data["sap.m.IllustratedMessage"].since);
  assert.equal(content[0].label, "Bar", "the everyday controls come first");
  assert.ok(content.slice(0, content.findIndex((c) => !c.common)).every((c) => c.common));
  const firstNewer = content.findIndex((c) => c.tooNew);
  assert.ok(firstNewer > 0 && content.slice(firstNewer).every((c) => c.tooNew), "the newer ones come last");
  assert.ok(!content.some((c) => /Base$/.test(c.label)), "no abstract base classes");
  assert.ok(!content.some((c) => c.label.startsWith("_")), "no framework-internal controls");
  assert.ok(!controlsFor(data, "sap.ui.core.Control", APP, "1.120").find((c) => c.label === "IllustratedMessage")?.tooNew);
  // a library the view does not declare is not offered: sap.f is not declared here
  assert.ok(!content.some((c) => c.control.startsWith("sap.f.")));
  const withF = APP.replace("v = `sap.ui.core.mvc`", "v = `sap.ui.core.mvc`\n            )->a( n = `xmlns:f`   v = `sap.f`");
  assert.ok(controlsFor(data, "sap.ui.core.Control", withF, undefined).some((c) => c.label === "f:Card"));
});

test("the form: aggregations default first with counts, newer members and events marked", () => {
  const page = callAt(APP, "`Page`");
  const info = childrenInfo(data, APP, page, "1.71")!;
  assert.equal(info.aggregations[0].name, "content");
  assert.ok(info.aggregations[0].isDefault);
  assert.equal(info.aggregations[0].count, 2, "List and Button");
  assert.ok(!info.aggregations.some((a) => ["tooltip", "customData", "dependents", "layoutData"].includes(a.name)));
  const message = controlMessage(data, page, APP, "1.71") as {
    addable: Array<{ name: string; tooNew: boolean; since?: string; accepts?: string }>;
    events: Array<{ name: string; tooNew: boolean; wired?: string }>;
    floor: string;
  };
  assert.equal(message.floor, "1.71");
  const alignment = message.addable.find((m) => m.name === "titleAlignment");
  assert.ok(alignment?.tooNew, "titleAlignment (1.72) is shown as newer than 1.71");
  assert.equal(alignment?.accepts, "enum");
  assert.equal(message.addable.find((m) => m.name === "showHeader")?.accepts, "boolean");
  assert.ok(!message.addable.find((m) => m.name === "showHeader")?.tooNew);
  assert.ok(message.events.some((e) => e.name === "navButtonPress"));
  const button = controlMessage(data, callAt(APP, "`Button`"), APP, "1.71") as typeof message;
  assert.equal(button.events.find((e) => e.name === "press")?.wired, "client->_event( `SAVE` )");
  assert.ok(!button.events.some((e) => e.name === "tap"), "deprecated events are not offered");
  assert.ok(!button.events.some((e) => e.name === "validationError"), "nor what every element has");
  const list = controlMessage(data, callAt(APP, "`List`"), APP, "1.71") as typeof message;
  const itemAction = list.events.find((e) => e.name === "itemActionPress");
  assert.ok(itemAction?.tooNew, "an event newer than the floor is marked");
});
