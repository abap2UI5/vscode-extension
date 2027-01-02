import { test } from "node:test";
import assert from "node:assert/strict";
import { prepareAbap } from "@abap2ui5/linter/reconstruct";
import type { ViewNode } from "@abap2ui5/linter/reconstruct";
import { decodeEntities, parseXml, xmlToAbap } from "../xmltoabap";
import { chainFormatEdits } from "../chainformat";

const SAMPLE = `<mvc:View
  xmlns="sap.m"
  xmlns:mvc="sap.ui.core.mvc"
  xmlns:f="sap.f">
  <Page title="Products &amp; Prices">
    <!-- a comment the converter ignores -->
    <Table items="{/PRODUCTS}">
      <columns>
        <Column>
          <Text text="Name"/>
        </Column>
      </columns>
      <items>
        <ColumnListItem>
          <cells>
            <Text text="{NAME}"/>
          </cells>
        </ColumnListItem>
      </items>
    </Table>
    <f:Card/>
  </Page>
</mvc:View>`;

test("parseXml reads elements, attributes and nesting", () => {
  const { roots, warnings } = parseXml(SAMPLE);
  assert.equal(warnings.length, 0);
  assert.equal(roots.length, 1);
  const view = roots[0];
  assert.equal(view.name, "mvc:View");
  assert.equal(view.attrs.length, 3);
  const page = view.children[0];
  assert.equal(page.name, "Page");
  assert.deepEqual(page.attrs, [["title", "Products & Prices"]]);
  const table = page.children[0];
  assert.equal(table.name, "Table");
  assert.equal(table.children.length, 2); // columns, items
  assert.equal(page.children[1].name, "f:Card");
});

test("decodeEntities covers named and numeric entities", () => {
  assert.equal(decodeEntities("a &amp; b &lt;x&gt; &#65;&#x42;"), "a & b <x> AB");
});

/* String.fromCodePoint THROWS above U+10FFFF, so a numeric entity out of
 * range used to take the whole paste-as-ABAP conversion down with a
 * RangeError. It is left as written now, like an unknown named entity. */
test("decodeEntities leaves an out-of-range numeric entity alone", () => {
  assert.equal(decodeEntities("&#x110000;"), "&#x110000;");
  assert.equal(decodeEntities("&#99999999;"), "&#99999999;");
  assert.equal(decodeEntities("&#x10FFFF;"), String.fromCodePoint(0x10ffff));
  assert.equal(decodeEntities("&nosuch;"), "&nosuch;");
});

test("parseXml survives an out-of-range numeric entity in an attribute", () => {
  const { roots } = parseXml(`<Text text="&#x110000;"/>`);
  assert.equal(roots[0].attrs[0][1], "&#x110000;");
});

test("xmlToAbap emits the corpus chain style", () => {
  const { abap, warnings } = xmlToAbap(SAMPLE);
  assert.deepEqual(warnings, []);
  assert.match(abap, /DATA\(view\) = z2ui5_cl_ui5_view_builder=>factory\( \)\./);
  assert.match(abap, /view->ele\( n = `View` ns = `mvc`/);
  // namespace declarations become plain attributes - the `v =` column
  // aligned across the control's block (rule 5 of the house layout, which
  // the linter's chain writer keeps)
  assert.match(abap, /\)->a\( n = `xmlns` {5}v = `sap\.m`/);
  assert.match(abap, /\)->a\( n = `xmlns:f` {3}v = `sap\.f`/);
  // decoded entity survives into the literal
  assert.match(abap, /\)->a\( n = `title` v = `Products & Prices`/);
  // an aggregation without a namespace is positional
  assert.match(abap, /\)->ele\( `columns`/);
  // a namespaced control carries its prefix
  assert.match(abap, /\)->tag\( n = `Card` ns = `f` \)\./);
  // the statement ends once, at the deepest point - trailing ends dropped
  assert.match(abap, /client->view_display\( view->stringify\( \) \)\./);
});

test("the emitted chain is a no-op for Format Document", () => {
  const { abap } = xmlToAbap(SAMPLE, "    ");
  assert.deepEqual(chainFormatEdits(abap), []);
});

test("the emitted chain reconstructs back to the same view", () => {
  const { abap } = xmlToAbap(SAMPLE, "    ");
  const source = `CLASS zcl_conv DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
ENDCLASS.
CLASS zcl_conv IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
${abap}
  ENDMETHOD.
ENDCLASS.`;
  const prep = prepareAbap(source);
  assert.ok(prep.usesBuilder);
  const names: string[] = [];
  const walk = (node: ViewNode): void => {
    if (node.name !== null) {
      names.push(node.ns ? `${node.ns}:${node.name}` : node.name);
    }
    node.children.forEach(walk);
  };
  prep.nodes.forEach(walk);
  assert.deepEqual(names, [
    "mvc:View",
    "Page",
    "Table",
    "columns",
    "Column",
    "Text",
    "items",
    "ColumnListItem",
    "cells",
    "Text",
    "f:Card",
  ]);

  /* The names alone do not prove the round trip: an attribute that was
   * dropped, reordered or mangled on the way through the builder chain looks
   * identical here. `title="Products &amp; Prices"` is the case that matters -
   * it decodes to a literal `&` and has to survive as one. So compare the
   * FULL tree the linter reconstructs against the one parseXml read from the
   * same source. (Verified to hold over 498 real corpus ports before being
   * pinned here; the extension's own CI has no corpus to run that against.) */
  const flatten = (nodes: ViewNode[], out: string[] = []): string[] => {
    for (const n of nodes) {
      if (n.name !== null) {
        const attrs = n.attrs.map(([k, v]) => `${k}=${v}`).sort().join(",");
        out.push(`${n.ns ? `${n.ns}:${n.name}` : n.name}{${attrs}}`);
      }
      flatten(n.children, out);
    }
    return out;
  };
  assert.deepEqual(flatten(prep.nodes), flatten(parseXml(SAMPLE).roots as ViewNode[]),
    "converting XML to a builder chain and reconstructing it must give the same tree, attributes included");
});

test("dropped text and mismatched tags are reported, not swallowed", () => {
  const { warnings } = xmlToAbap("<VBox><Text>hello</Text></VBox>");
  assert.ok(warnings.some((w) => w.includes("hello")));
  const bad = parseXml("<VBox><Text/></HBox>");
  assert.ok(bad.warnings.some((w) => w.includes("does not match")));
});

test("a Dialog root goes to popup_display, a view to view_display", () => {
  // the corpus (and the POPUP template) hands a dialog to popup_display -
  // a converted dialog sent through view_display renders nothing closable
  const dialog = xmlToAbap(
    `<Dialog xmlns="sap.m" title="D"><content><Text text="hi"/></content></Dialog>`
  );
  assert.match(dialog.abap, /client->popup_display\( view->stringify\( \) \)\./);
  assert.ok(!dialog.abap.includes("view_display"));
  const view = xmlToAbap(`<Page title="P"><Text text="hi"/></Page>`);
  assert.match(view.abap, /client->view_display\( view->stringify\( \) \)\./);
});

test("a fragment goes to the slot of the control in it", () => {
  // UI5 keeps a dialog in a `*.fragment.xml`, root core:FragmentDefinition -
  // it went to view_display, which cannot show a fragment at all
  const fragment = (body: string) =>
    xmlToAbap(
      `<core:FragmentDefinition xmlns="sap.m" xmlns:core="sap.ui.core">${body}</core:FragmentDefinition>`
    );
  const dialog = fragment(`<Dialog title="D"><Text text="hi"/></Dialog>`);
  assert.match(dialog.abap, /client->popup_display\( view->stringify\( \) \)\./);
  assert.deepEqual(dialog.warnings, []);
  assert.match(
    fragment(`<SelectDialog title="D"/>`).abap,
    /client->popup_display\( view->stringify\( \) \)\./
  );
  // a popover needs the control it opens at - a placeholder, and said so
  const popover = fragment(`<ResponsivePopover title="D"/>`);
  assert.match(
    popover.abap,
    /client->popover_display\( xml = view->stringify\( \) by_id = `ID_OF_THE_OPENER` \)\./
  );
  assert.ok(popover.warnings.some((w) => w.includes("by_id")));
});

test("an attribute written twice is converted once, and said so", () => {
  // the builder raises on a duplicate name - the converted class could not
  // show its view, and nothing in the result said why
  const { abap, warnings } = xmlToAbap(`<Text text="a" width="1rem" text="b"/>`);
  assert.equal(abap.match(/n = `text`/g)?.length, 1);
  assert.ok(abap.includes("v = `a`"));
  assert.ok(warnings.some((w) => w.includes("text of <Text> is written twice")));
});

test("skipped extra roots are named in the warning", () => {
  const { warnings } = xmlToAbap(`<Page title="P"/><Button text="B"/><Toolbar/>`);
  const warning = warnings.find((w) => w.includes("only the first"));
  assert.ok(warning, "the multi-root case warns");
  assert.ok(warning.includes("<Button>"), "names the first skipped root");
  assert.ok(warning.includes("<Toolbar>"), "names the second skipped root");
});

test("a childless root converts as a single tag", () => {
  const { abap } = xmlToAbap(`<Text text="hi"/>`);
  assert.match(abap, /view->tag\( `Text`/);
  assert.match(abap, /\)->a\( n = `text` v = `hi` \)\./);
});

test("a DOCTYPE with an internal subset is skipped whole", () => {
  // the subset's own `>`s used to cut the declaration short and leak `]>`
  // into the dropped-text warnings
  const { roots, droppedText, warnings } = parseXml(
    `<!DOCTYPE root [ <!ENTITY x "y"> ]>\n<Page title="t"/>`
  );
  assert.deepEqual(roots.map((r) => r.name), ["Page"]);
  assert.deepEqual(droppedText, []);
  assert.deepEqual(warnings, []);
});

test("a dropped multi-line text node warns on ONE line", () => {
  // the warning becomes a `" TODO:` comment - a newline inside it would put
  // the second half outside the comment, as stray code
  const { warnings } = xmlToAbap("<VBox><Text>line1\n   line2</Text></VBox>");
  assert.equal(warnings.length, 1);
  assert.ok(!warnings[0].includes("\n"));
  assert.ok(warnings[0].includes("line1 line2"));
});

test("a value too long for one line is split into && literals", () => {
  const long = "x".repeat(300);
  const { abap, warnings } = xmlToAbap(`<Text text="${long}"/>`, "    ");
  assert.deepEqual(warnings, []);
  for (const line of abap.split("\n")) {
    assert.ok(line.length <= 255, `line stays within ABAP's limit: ${line.length}`);
  }
  assert.match(abap, /&& `x+`/);
  // nothing of the value is lost
  const pieces = [...abap.matchAll(/`(x+)`/g)].map((m) => m[1]).join("");
  assert.equal(pieces, long);
});

test("a long value splits mid-chain too, and the chain goes on", () => {
  const long = "y".repeat(300);
  const { abap } = xmlToAbap(`<Page title="${long}"><Text text="hi"/></Page>`, "    ");
  for (const line of abap.split("\n")) {
    assert.ok(line.length <= 255);
  }
  const pieces = [...abap.matchAll(/`(y+)`/g)].map((m) => m[1]).join("");
  assert.equal(pieces, long);
  assert.match(abap, /\)->tag\( `Text`/);
});

test("an event-handler attribute is wired, not literalised", () => {
  const { abap, warnings } = xmlToAbap(
    `<Button text="Go" press=".onPress"/>`
  );
  assert.match(abap, /\)->a\( n = `press` v = client->_event\( `ON_PRESS` \)/);
  assert.match(abap, /\)->a\( n = `text` {2}v = `Go`/);
  assert.ok(warnings.some((w) => w.includes("ON_PRESS") && w.includes("WHEN")));
});

test("a bare handler on a known event attribute is wired too", () => {
  const { abap } = xmlToAbap(`<Button press="onSave"/>`);
  assert.match(abap, /v = client->_event\( `ON_SAVE` \)/);
});

test("a binding or plain value on an event-named attribute stays a literal", () => {
  const bound = xmlToAbap(`<Button press="{/HANDLER}"/>`);
  assert.match(bound.abap, /v = `\{\/HANDLER\}`/);
  const text = xmlToAbap(`<Text text="onPress"/>`);
  assert.match(text.abap, /v = `onPress`/);
});

test("an unquoted attribute is dropped WITH a warning", () => {
  // `enabled=true` is not XML - it used to vanish without a word, like a
  // typo the converter had silently forgiven
  const { roots, warnings } = parseXml(`<Button enabled=true text="Go"/>`);
  assert.deepEqual(roots[0].attrs, [["text", "Go"]]);
  assert.ok(
    warnings.some((w) => w.includes("enabled=true") && w.includes("<Button>") && w.includes("no quotes")),
    warnings.join("\n")
  );
  // and it reaches the conversion's own list
  assert.ok(xmlToAbap(`<Button enabled=true/>`).warnings.some((w) => w.includes("enabled=true")));
  // a quoted value holding an `=` is not mistaken for one
  assert.deepEqual(parseXml(`<Text text="a=b" tooltip='c=d'/>`).warnings, []);
});

test("a warning about an unreadable tag stays on one line", () => {
  // every warning becomes a one-line `" TODO:` comment in the result
  const { warnings } = parseXml("<Page><= more\n  </Page\n></Page>");
  const unreadable = warnings.filter((w) => w.startsWith("skipped an unreadable tag"));
  assert.equal(unreadable.length, 1);
  assert.ok(!/\n/.test(unreadable[0]), unreadable[0]);
});

test("a CRLF view's multi-line value converts to literals with no line break inside", () => {
  /* A binding written over several lines is common in the demo kit
   * (Checkout.view.xml's `value="{ path: …, constraints: { … } }"`). Long
   * enough to be split into `&&` chunks, a cut could fall between the `\r`
   * and the `\n` of a CRLF file, and `lit( )` turned only the `\n` into a
   * blank - the chunk kept a bare `\r`, which is a line break inside an ABAP
   * literal for VS Code and for abapGit alike. */
  const lines = Array.from({ length: 40 }, (_, i) => `\t\t\t\tpart${i}: 'x${i}',`);
  const xml = [
    `<mvc:View xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m">`,
    `\t<Input value="{`,
    ...lines,
    `\t\t\t}"/>`,
    `</mvc:View>`,
  ].join("\r\n");
  const { abap } = xmlToAbap(xml, "    ");
  assert.ok(!abap.includes("\r"), "a CR reached the converted source");
  assert.ok(abap.split("\n").every((line) => line.length <= 255));
  // the value is what an XML parser hands UI5: each line break (CRLF as one)
  // and each tab a blank
  const value = parseXml(xml).roots[0].children[0].attrs[0][1];
  assert.ok(!/[\r\n\t]/.test(value));
  assert.equal(value, parseXml(xml.replace(/\r\n/g, "\n")).roots[0].children[0].attrs[0][1]);
  assert.match(value, /^\{ {5}part0: 'x0', {5}part1/);
  // and a line break written as a character reference is one
  assert.equal(parseXml(`<Text text="a&#10;b"/>`).roots[0].attrs[0][1], "a\nb");
});
