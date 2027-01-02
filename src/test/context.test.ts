import { test } from "node:test";
import assert from "node:assert/strict";
import {
  abapBindingContextAt,
  abapContextAt,
  abapNsMap,
  ContainerStack,
  controlCallAt,
  eventNameSpans,
  eventUsagesOf,
  whenBranches,
  whenBranchOf,
  whenLiteralAt,
  xmlContextAt,
  xmlNsMapAt,
  xmlNsMap,
} from "../context";

/** The cursor is marked with `‸` in the fixtures - easier to read than an
 *  offset, and it keeps the fixture and the position from drifting apart. */
function at(marked: string) {
  const offset = marked.indexOf("‸");
  assert.notEqual(offset, -1, "the fixture needs a ‸ for the cursor");
  return { source: marked.replace("‸", ""), offset };
}

function abapAt(marked: string) {
  const { source, offset } = at(marked);
  return abapContextAt(source, offset);
}

function xmlAt(marked: string) {
  const { source, offset } = at(marked);
  return xmlContextAt(source, offset);
}

const HEAD =
  "DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).\n" +
  "view->ele( n = `View` ns = `mvc`\n" +
  "    )->a( n = `xmlns` v = `sap.m`\n" +
  "    )->a( n = `xmlns:f` v = `sap.f`\n";

test("the xmlns declarations are read out of the builder calls", () => {
  assert.deepEqual(abapNsMap(HEAD), { "": "sap.m", f: "sap.f" });
  // The attribute-list spelling says the same thing.
  assert.deepEqual(abapNsMap("a = VALUE #( ( `xmlns:l=sap.ui.layout` ) )"), {
    l: "sap.ui.layout",
  });
});

test("a control name completes against the default namespace", () => {
  const context = abapAt(HEAD + "    )->tag( n = `Butt‸` )");
  assert.equal(context?.kind, "control");
  assert.equal(context?.library, "sap.m");
  assert.equal(context?.prefix, "Butt");
});

test("the ns argument decides the library", () => {
  const context = abapAt(HEAD + "    )->tag( n = `Ca‸` ns = `f` )");
  assert.equal(context?.kind, "control");
  assert.equal(context?.library, "sap.f");
});

test("a prefix baked into the name wins, and only the local part is replaced", () => {
  const { source, offset } = at(HEAD + "    )->tag( n = `f:Ca‸` )");
  const context = abapContextAt(source, offset);
  assert.equal(context?.library, "sap.f");
  assert.equal(context?.prefix, "Ca");
  assert.equal(source.slice(context!.start, context!.end), "Ca");
});

test("a member belongs to the control the a( ) is chained to", () => {
  const context = abapAt(HEAD + "    )->tag( n = `Button` )->a( n = `te‸` )");
  assert.equal(context?.kind, "member");
  assert.equal(context?.control, "sap.m.Button");
});

test("a second a( ) still belongs to the same control", () => {
  const context = abapAt(
    HEAD + "    )->tag( n = `Button` )->a( n = `text` v = `Hi` )->a( n = `ty‸` )"
  );
  assert.equal(context?.kind, "member");
  assert.equal(context?.control, "sap.m.Button");
});

test("a value knows both the control and the member it belongs to", () => {
  const context = abapAt(HEAD + "    )->tag( n = `Button` )->a( n = `type` v = `Emph‸` )");
  assert.equal(context?.kind, "value");
  assert.equal(context?.control, "sap.m.Button");
  assert.equal(context?.member, "type");
});

test("a result of COND / SWITCH is a value position, its condition is not", () => {
  const valueAt = (value: string) => {
    const context = abapAt(
      HEAD + "    )->tag( `Button` )->a( n = `type` v = " + value + " )."
    );
    return context && [context.kind, context.control, context.member, context.prefix];
  };
  const type = (prefix: string) => ["value", "sap.m.Button", "type", prefix];
  assert.deepEqual(valueAt("COND #( WHEN a = b THEN `Em‸` ELSE `Default` )"), type("Em"));
  assert.deepEqual(valueAt("COND string( WHEN a = `x` THEN `Default` ELSE `‸` )"), type(""));
  assert.deepEqual(valueAt("SWITCH #( lv WHEN `x`\n THEN `‸` )"), type(""));
  assert.deepEqual(
    valueAt("COND #( WHEN a = b THEN COND #( WHEN c = d THEN `‸` ) )"),
    type("")
  );
  assert.equal(valueAt("COND #( WHEN a = `‸` THEN `Default` )"), undefined);
  assert.equal(valueAt("lv && COND #( WHEN a = b THEN `‸` )"), undefined);
  assert.equal(valueAt("lo->get( `‸` )"), undefined);
});

test("an a( ) after end( ) belongs to the closed container, not the last tag", () => {
  // the builder (and the linter's reconstruction) pops on end( ): what
  // follows is an attribute of the container - reading it lexically offered
  // the tag's members where the gate validates the container's
  const context = abapAt(
    HEAD +
      "    )->ele( n = `VBox`\n" +
      "    )->tag( n = `Text` )->a( n = `text` v = `x`\n" +
      "    )->end(\n" +
      "    )->a( n = `wid‸` )"
  );
  assert.equal(context?.kind, "member");
  assert.equal(context?.control, "sap.m.VBox");
});

test("a commented-out xmlns declares nothing", () => {
  const source = HEAD + '    " )->a( n = `xmlns:x` v = `sap.x`\n';
  assert.equal(abapNsMap(source).x, undefined);
});

test("a control inside a comment is never the owner", () => {
  const context = abapAt(
    HEAD +
      "    )->tag( n = `Button` )\n" +
      '    " )->tag( n = `Table` ) - the old version\n' +
      "    view->a( n = `te‸` )"
  );
  assert.equal(context?.control, "sap.m.Button");
});

test("a builder call quoted inside a string is not a call", () => {
  // the quoted `->tag( )` sits between the Button and the attribute being
  // written, in a value literal of the same chain - it must not become the
  // owner. (An earlier version of this fixture put it in a `DATA(note) = …`
  // statement of its own and continued with `view->a( )`: a statement on
  // the ROOT handle, whose attribute the builder puts on the View - the
  // handle rule made that fixture say the opposite of what it tested.)
  const context = abapAt(
    HEAD +
      "    )->tag( n = `Button` )\n" +
      "    )->a( n = `tooltip` v = `->tag( n = ~Table~ )`\n".replace(/~/g, "'") +
      "    )->a( n = `te‸` )"
  );
  assert.equal(context?.control, "sap.m.Button");
});

test("a quotation mark inside a string template does not start a comment", () => {
  // Without template handling the `"` swallows the rest of the line, the
  // call never closes, and every context after it is wrong.
  const context = abapAt(
    HEAD +
      "    )->tag( n = `Text` )->a( n = `text` v = |He said \"hi\"| )\n" +
      "    )->tag( n = `Button` )->a( n = `te‸` )"
  );
  assert.equal(context?.kind, "member");
  assert.equal(context?.control, "sap.m.Button");
});

test("the ns argument itself completes to the declared prefixes", () => {
  const context = abapAt(HEAD + "    )->tag( n = `Card` ns = `‸` )");
  assert.equal(context?.kind, "namespace");
});

test("outside a literal there is nothing to offer", () => {
  assert.equal(abapAt(HEAD + "    )->tag( n = `Button` )‸ "), undefined);
  assert.equal(abapAt("DATA(x) = ‸1."), undefined);
});

test("raw XML: the tag name, an attribute and a value", () => {
  const head = '<mvc:View xmlns="sap.m" xmlns:mvc="sap.ui.core.mvc" xmlns:f="sap.f">\n';
  const tag = xmlAt(head + "  <Butt‸");
  assert.equal(tag?.kind, "control");
  assert.equal(tag?.library, "sap.m");

  const prefixed = xmlAt(head + "  <f:Ca‸");
  assert.equal(prefixed?.library, "sap.f");

  const attribute = xmlAt(head + '  <Button te‸');
  assert.equal(attribute?.kind, "member");
  assert.equal(attribute?.control, "sap.m.Button");

  const value = xmlAt(head + '  <Button type="Emph‸"');
  assert.equal(value?.kind, "value");
  assert.equal(value?.control, "sap.m.Button");
  assert.equal(value?.member, "type");
});

test("raw XML: a name being typed in front of a tag leaves that tag alone", () => {
  for (const [marked, prefix] of [
    ['<Page xmlns="sap.m"><‸</Page>', ""],
    ['<Page xmlns="sap.m"><Bu‸</Page>', "Bu"],
    ['<Page xmlns="sap.m"><Bu‸<Text/></Page>', "Bu"],
  ]) {
    const { source } = at(marked);
    const context = xmlAt(marked);
    assert.equal(context?.kind, "control");
    assert.equal(source.slice(context!.start, context!.end), prefix);
  }
});

test("raw XML: a value without its closing quote ends on its own line", () => {
  const marked = '<Button xmlns="sap.m" type="Em‸\n  text="Save"/>';
  const context = xmlAt(marked);
  assert.equal(context?.member, "type");
  assert.equal(at(marked).source.slice(context!.start, context!.end), "Em");
  // one that is closed on a later line still is a value position
  const multi = xmlAt('<Button xmlns="sap.m" text="a‸\n  b" type="x"/>');
  assert.equal(multi?.member, "text");
});

test("raw XML: between two tags there is nothing to offer", () => {
  assert.deepEqual(xmlNsMap('<mvc:View xmlns="sap.m">'), { "": "sap.m" });
  assert.equal(xmlAt('<mvc:View xmlns="sap.m">\n  ‸\n</mvc:View>'), undefined);
});

test("raw XML: namespaces are scoped to the element that declares them", () => {
  const head =
    '<mvc:View xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m">\n' +
    "  <Page>\n" +
    '    <VBox xmlns="sap.ui.layout.form" xmlns:f="sap.f">\n' +
    "      <f:Card/>\n" +
    "    </VBox>\n";
  // an inner default namespace re-resolves its own subtree only
  assert.equal(xmlAt(head + "    <Button ‸")?.control, "sap.m.Button");
  // ... and a prefix declared in a closed subtree is not declared here
  assert.equal(xmlAt(head + "    <f:Ca‸"), undefined);
  // inside the declaring subtree both hold
  const inner =
    '<mvc:View xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m">\n' +
    '  <VBox xmlns="sap.ui.layout.form" xmlns:f="sap.f">\n';
  assert.equal(xmlAt(inner + "    <f:Card ‸")?.control, "sap.f.Card");
  assert.equal(xmlAt(inner + "    <SimpleForm ‸")?.control, "sap.ui.layout.form.SimpleForm");
  // an element's own declarations count for that element
  assert.equal(
    xmlAt('<mvc:View xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m">\n  <f:Card xmlns:f=\'sap.f\' ‸')?.control,
    "sap.f.Card"
  );
  // between tags: the innermost open element's scope
  const between = inner + "    ‸";
  const offset = between.indexOf("‸");
  assert.equal(xmlNsMapAt(between.replace("‸", ""), offset)[""], "sap.ui.layout.form");
});

test("raw XML: a declaration inside a comment declares nothing", () => {
  const source =
    '<!-- was: <mvc:View xmlns:f="sap.f" xmlns="sap.ui.layout.form"> -->\n' +
    '<mvc:View xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m">\n';
  assert.deepEqual(xmlNsMap(source), { mvc: "sap.ui.core.mvc", "": "sap.m" });
  assert.equal(xmlAt(source + "  <f:Ca‸"), undefined);
  assert.equal(xmlAt(source + "  <Button ‸")?.control, "sap.m.Button");
});

// ---------------------------------------------------------------------------
// Binding paths
// ---------------------------------------------------------------------------

/** `items` is the only aggregation - enough resolution for these fixtures. */
const isAggregation = (_control: string, member: string) => member === "items";

function bindingAt(marked: string) {
  const { source, offset } = at(marked);
  return abapBindingContextAt(source, offset, isAggregation);
}

test("a { in a value literal is a binding being written", () => {
  const context = bindingAt(
    HEAD + "    )->tag( n = `Text` )->a( n = `text` v = `{/NA‸` )"
  );
  assert.equal(context?.prefix, "/NA");
  assert.deepEqual(context?.aggregations, []);
});

test("the replace span covers the whole path written so far", () => {
  const { source, offset } = at(
    HEAD + "    )->tag( n = `Text` )->a( n = `text` v = `{/NA‸ME}` )"
  );
  const context = abapBindingContextAt(source, offset, isAggregation);
  assert.equal(source.slice(context!.start, context!.end), "/NAME");
});

test("inside an aggregation template the bound path is known", () => {
  const context = bindingAt(
    HEAD +
      "    )->ele( n = `List` )->a( n = `items` v = `{/TRAVELS}`\n" +
      "    )->tag( n = `Text` )->a( n = `text` v = `{‸` )"
  );
  assert.deepEqual(context?.aggregations, ["/TRAVELS"]);
});

test("nested aggregations stack, outermost first", () => {
  const context = bindingAt(
    HEAD +
      "    )->ele( n = `List` )->a( n = `items` v = `{/TRAVELS}`\n" +
      "    )->ele( n = `List` )->a( n = `items` v = `{STOPS}`\n" +
      "    )->tag( n = `Text` )->a( n = `text` v = `{‸` )"
  );
  assert.deepEqual(context?.aggregations, ["/TRAVELS", "STOPS"]);
});

test("an end( ) closes its container's row context", () => {
  const context = bindingAt(
    HEAD +
      "    )->ele( n = `List` )->a( n = `items` v = `{/TRAVELS}`\n" +
      "    )->end(\n" +
      "    )->tag( n = `Text` )->a( n = `text` v = `{‸` )"
  );
  assert.deepEqual(context?.aggregations, []);
});

test("a container's own attributes are outside its row context", () => {
  const context = bindingAt(
    HEAD +
      "    )->ele( n = `List` )->a( n = `items` v = `{/TRAVELS}`" +
      " )->a( n = `headerText` v = `{‸` )"
  );
  assert.deepEqual(context?.aggregations, []);
});

test("the complex aggregation binding syntax still names its path", () => {
  const context = bindingAt(
    HEAD +
      "    )->ele( n = `List` )->a( n = `items` v = `{path: '/TRAVELS', templateShareable: false}`\n" +
      "    )->tag( n = `Text` )->a( n = `text` v = `{‸` )"
  );
  assert.deepEqual(context?.aggregations, ["/TRAVELS"]);
});

test("named models, expressions and complex syntax are not completed", () => {
  const base = HEAD + "    )->tag( n = `Text` )->a( n = `text` v = ";
  assert.equal(bindingAt(base + "`{device>/NA‸` )"), undefined);
  assert.equal(bindingAt(base + "`{= ${/A} + ‸` )"), undefined);
  assert.equal(bindingAt(base + "`{path: '/NA‸'}` )"), undefined);
});

test("behind the closing brace the binding is over", () => {
  assert.equal(
    bindingAt(HEAD + "    )->tag( n = `Text` )->a( n = `text` v = `{/NAME} ‸` )"),
    undefined
  );
});

test("a { in the n argument is not a binding", () => {
  assert.equal(
    bindingAt(HEAD + "    )->tag( n = `Text` )->a( n = `{‸` )"),
    undefined
  );
});

test("an aggregation bound via client->_bind( ) still names its path", () => {
  const context = bindingAt(
    HEAD +
      "    )->ele( n = `List` )->a( n = `items` v = client->_bind( mt_travels )\n" +
      "    )->tag( n = `Text` )->a( n = `text` v = `{‸` )"
  );
  assert.deepEqual(context?.aggregations, ["/MT_TRAVELS"]);
});

test("an aggregation bound in any spelling the corpus uses names its path", () => {
  const rowsOf = (items: string) =>
    bindingAt(
      HEAD +
        `    )->ele( \`List\` )->a( n = \`items\` v = ${items}\n` +
        "    )->tag( `Text` )->a( n = `text` v = `{‸` )"
    )?.aggregations;
  for (const items of [
    "client->_bind( val = travels omit_initial = abap_true )",
    "client->_bind( val = travels omit_initial_paths = VALUE #( ( `A` ) ) )",
    "me->client->_bind( me->travels )",
    "mo_client->_bind( travels )",
    "|{ client->_bind( travels ) }|",
    "|\\{/TRAVELS\\}|",
    "|\\{path: '/TRAVELS'\\}|",
    "|\\{path: '{ client->_bind_path( travels ) }', templateShareable: false\\}|",
    "`{path:'` && client->_bind( val = travels path = abap_true ) && `', sorter: {path: 'X'} }`",
  ]) {
    assert.deepEqual(rowsOf(items), ["/TRAVELS"], items);
  }
});

test("an aggregation whose path cannot be read still hands a row down", () => {
  // the inner list's rows are unknown - not those of the list around it
  const nested = (items: string) =>
    bindingAt(
      HEAD +
        "    )->ele( `List` )->a( n = `items` v = `{/TRAVELS}`\n" +
        `    )->ele( \`List\` )->a( n = \`items\` v = ${items}\n` +
        "    )->tag( `Text` )->a( n = `text` v = `{‸` )"
    )?.aggregations;
  assert.deepEqual(nested("lv_items"), ["/TRAVELS", "?"]);
  assert.deepEqual(
    nested("client->_bind( val = travels custom_mapper = lo_mapper )"),
    ["/TRAVELS", "?"]
  );
  // a named model's rows leave the default model's context alone
  assert.deepEqual(nested("`{other>/ROWS}`"), ["/TRAVELS"]);
});

test("an element binding is a level of the context, the control's own included", () => {
  const rowsOf = (chain: string) => bindingAt(HEAD + chain)?.aggregations;
  const panel = "    )->ele( `Panel` )->a( n = `binding` v = ";
  assert.deepEqual(
    rowsOf(panel + "`{/SEL}`\n    )->tag( `Text` )->a( n = `text` v = `{‸` )"),
    ["/SEL"]
  );
  assert.deepEqual(
    rowsOf(
      panel +
        "`{/SEL}`\n    )->ele( `List` )->a( n = `items` v = `{STOPS}`\n" +
        "    )->tag( `Text` )->a( n = `text` v = `{‸` )"
    ),
    ["/SEL", "STOPS"]
  );
  // on the control itself, in front of the cursor or behind it
  const text = "    )->tag( `Text` )->a( n = `text` v = `{‸}` )->a( n = `binding` v = `{/SEL}` ).";
  assert.deepEqual(rowsOf(text), ["/SEL"]);
  // the binding does not resolve against itself, and nothing leaks behind it
  assert.deepEqual(rowsOf(panel + "`{‸` )"), []);
  assert.deepEqual(
    rowsOf(
      panel + "`{/SEL}`\n    )->end( )->tag( `Text` )->a( n = `text` v = `{‸` )"
    ),
    []
  );
  // a row of a table is bound, which one is not followed
  assert.deepEqual(
    rowsOf(
      panel +
        "|\\{{ client->_bind( val = t path = abap_true ) }/0\\}|\n" +
        "    )->tag( `Text` )->a( n = `text` v = `{‸` )"
    ),
    ["?"]
  );
});

test("a structure component bound via _bind flattens like the framework does", () => {
  const context = bindingAt(
    HEAD +
      "    )->ele( n = `List` )->a( n = `items` v = client->_bind( val = ms_data-rows )\n" +
      "    )->tag( n = `Text` )->a( n = `text` v = `{‸` )"
  );
  assert.deepEqual(context?.aggregations, ["/MS_DATA/ROWS"]);
});

// ---------------------------------------------------------------------------
// Outline and events
// ---------------------------------------------------------------------------

test("the outline nests the way the builder does", () => {
  const { viewOutline } = require("../context") as typeof import("../context");
  const src =
    HEAD +
    "    )->ele( n = `Page` )->a( n = `id` v = `main` )\n" +
    "    )->tag( n = `Text` )->a( n = `text` v = `Hi` )\n" +
    "    )->end(\n" +
    "    )->tag( n = `Button` ns = `m` ).\n";
  const roots = viewOutline(src);
  assert.equal(roots.length, 1);
  const view = roots[0];
  assert.equal(view.label, "mvc:View");
  assert.equal(view.container, true);
  assert.equal(view.children.length, 2); // Page, then the Button after end
  const page = view.children[0];
  assert.equal(page.label, "Page");
  assert.equal(page.id, "main");
  assert.deepEqual(page.children.map((c: { label: string }) => c.label), ["Text"]);
  assert.equal(view.children[1].label, "m:Button");
  // a parent spans its children
  assert.ok(page.end >= page.children[0].end);
  assert.ok(view.end >= page.end);
});

test("a second factory( ) starts a second root", () => {
  const { viewOutline } = require("../context") as typeof import("../context");
  const src = HEAD + "    )->tag( n = `Text` ).\n" + HEAD + "    )->tag( n = `Input` ).\n";
  const roots = viewOutline(src);
  assert.equal(roots.length, 2);
});

test("the outline of a class with very many calls does not overflow the stack", () => {
  // Regression (corpus fuzz, synthetic scale-up): the last call's end was
  // taken with Math.max(...calls) - one argument per call - and from about
  // 120,000 calls on the outline threw RangeError instead of answering
  const { viewOutline } = require("../context") as typeof import("../context");
  const src =
    HEAD + "    )->tag( n = `Text` ).\n" + "    x( ).\n".repeat(200000);
  const roots = viewOutline(src);
  assert.equal(roots.length, 1);
});

test("event navigation finds the WHEN branch and the way back", () => {
  const {
    eventNameAt,
    eventUsagesOf,
    whenBranchOf,
    whenNameAt,
  } = require("../context") as typeof import("../context");
  const src =
    HEAD +
    "    )->tag( n = `Button` )->a( n = `press` v = client->_event( `GO` ) ).\n" +
    "    CASE client->get( )-event.\n" +
    "      WHEN `GO`.\n" +
    "        do_something( ).\n" +
    "    ENDCASE.\n";
  const inEvent = src.indexOf("`GO`") + 2;
  const ev = eventNameAt(src, inEvent);
  assert.equal(ev?.name, "GO");
  const target = whenBranchOf(src, "GO");
  assert.ok(target !== undefined && target > src.indexOf("CASE"));
  const inWhen = src.indexOf("WHEN `GO`") + 7;
  const back = whenNameAt(src, inWhen);
  assert.equal(back?.name, "GO");
  assert.equal(eventUsagesOf(src, "GO").length, 1);
});

test("a literal outside an _event call is not an event", () => {
  const { eventNameAt } = require("../context") as typeof import("../context");
  const src = HEAD + "    )->tag( n = `Text` )->a( n = `text` v = `GO` ).";
  assert.equal(eventNameAt(src, src.lastIndexOf("`GO`") + 2), undefined);
});

test("only the name literal of an _event call is the event", () => {
  /*
   * Regression (corpus fuzz): any literal inside `_event( )` counted, so F2
   * in `arg = \`${$parameters>/value}\`` offered to rename that as an
   * event and then renamed nothing, and an `arg` spelled like an event
   * jumped to its WHEN branch.
   */
  const { eventNameAt, eventNameSpans } = require("../context") as typeof import("../context");
  const src =
    HEAD +
    "    )->tag( n = `Input` )->a( n = `change` v = client->_event(\n" +
    "        val = `VALIDATE` arg = `${$parameters>/value}` ) )\n" +
    "    )->tag( n = `Button` )->a( n = `press` v = client->_event( `GO` t_arg = VALUE #( ( `SAVE` ) ) ) ).\n" +
    "    CASE client->get( )-event.\n" +
    "      WHEN `SAVE`.\n" +
    "    ENDCASE.\n";
  const at = (needle: string) => src.indexOf(needle) + 2;
  assert.equal(eventNameAt(src, at("${$parameters")), undefined, "an arg = literal is no event name");
  assert.equal(eventNameAt(src, at("`SAVE` )")), undefined, "a t_arg row is no event name");
  assert.equal(eventNameAt(src, at("`VALIDATE`"))?.name, "VALIDATE", "val = still is");
  assert.equal(eventNameAt(src, at("`GO`"))?.name, "GO", "and so is the positional one");
  // what eventNameAt answers is always one of the spans a rename writes
  for (const needle of ["`VALIDATE`", "`GO`"]) {
    const ev = eventNameAt(src, at(needle))!;
    assert.ok(eventNameSpans(src, ev.name).some((s) => s.start === ev.start));
  }
});

test("a WHEN value no event can be spelled is no event", () => {
  // Regression (corpus fuzz): `WHEN \`Out of Stock\` THEN` in a SWITCH, a
  // `WHEN \`%MSG\``, `WHEN \`/N\`` - whenNameAt answered with the value,
  // whenBranches (what F2 writes) never had it, and the rename was empty
  const { whenNameAt } = require("../context") as typeof import("../context");
  const src = [
    "    DATA(state) = SWITCH string( lv_status",
    "      WHEN `Out of Stock` THEN `Warning`",
    "      WHEN `IN_STOCK` THEN `Success` ).",
    "    CASE lv_code.",
    "      WHEN `/N`.",
    "    ENDCASE.",
  ].join("\n");
  assert.equal(whenNameAt(src, src.indexOf("Out of") + 2), undefined);
  assert.equal(whenNameAt(src, src.indexOf("/N") + 1), undefined);
  assert.equal(whenNameAt(src, src.indexOf("IN_STOCK") + 2)?.name, "IN_STOCK");
});

test("whenBranches and eventNameSpans see every naming of an event", () => {
  const {
    eventNameSpans,
    whenBranches,
  } = require("../context") as typeof import("../context");
  const src =
    HEAD +
    "    )->tag( n = `Button` )->a( n = `press` v = client->_event( `GO` ) ).\n" +
    "    )->tag( n = `Button` )->a( n = `press` v = client->_event( val = `GO` ) ).\n" +
    "    CASE client->get( )-event.\n" +
    "      WHEN `GO`.\n" +
    "      WHEN `STOP`.\n" +
    "    ENDCASE.\n";
  assert.deepEqual(
    whenBranches(src).map((b: { name: string }) => b.name),
    ["GO", "STOP"]
  );
  const spans = eventNameSpans(src, "GO");
  assert.equal(spans.length, 3); // two raises, one WHEN
  for (const span of spans) {
    assert.equal(src.slice(span.start, span.end), "GO");
  }
});

// ---------------------------------------------------------------------------
// The positional element name - the shape the XML converter emits
// ---------------------------------------------------------------------------

/*
 * `tag( \`Button\` )` is not an exotic spelling: a lone `n =` trips abaplint's
 * omit_parameter_name, so xmltoabap.ts writes the name positionally and the
 * corpus does too. Reading only `n = \`Button\`` meant the extension went
 * silent on the code it generates itself.
 */

test("a member belongs to a control named positionally", () => {
  const context = abapAt(HEAD + "    )->tag( `Button` )->a( n = `te‸` )");
  assert.equal(context?.kind, "member");
  assert.equal(context?.control, "sap.m.Button");
});

test("a value completes for a control named positionally", () => {
  const context = abapAt(
    HEAD + "    )->tag( `Button` )->a( n = `type` v = `Emph‸` )"
  );
  assert.equal(context?.kind, "value");
  assert.equal(context?.control, "sap.m.Button");
  assert.equal(context?.member, "type");
});

test("the positional name itself completes as a control", () => {
  const context = abapAt(HEAD + "    )->tag( `Butt‸` )");
  assert.equal(context?.kind, "control");
  assert.equal(context?.library, "sap.m");
  assert.equal(context?.prefix, "Butt");
});

test("a positional container still supplies the row context", () => {
  // the binding inside it is relative to the aggregation the container binds,
  // and resolving the container is what naming it positionally used to defeat
  const context = bindingAt(
    HEAD +
      "    )->ele( `List`\n" +
      "        )->a( n = `items` v = `{/MT_TAB}`\n" +
      "        )->tag( `Text` )->a( n = `text` v = `{‸}`\n"
  );
  assert.deepEqual(context?.aggregations, ["/MT_TAB"]);
});

test("the outline labels a positional element by its name", () => {
  const { viewOutline } = require("../context") as typeof import("../context");
  const src =
    "DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).\n" +
    "view->ele( `Page`\n" +
    "    )->tag( `Button` )->a( n = `text` v = `Go`\n" +
    ")->end( ).";
  const roots = viewOutline(src);
  assert.equal(roots[0].label, "Page", "not the old '?'");
  assert.equal(roots[0].children[0].label, "Button");
});

test("a single-quoted attribute value is a value position", () => {
  // regression: only `"` was counted, so the cursor here looked like an
  // attribute NAME position and completing would have replaced the value
  const context = xmlAt(`<mvc:View xmlns="sap.m"><Button type='Emph‸'/></mvc:View>`);
  assert.equal(context?.kind, "value");
  assert.equal(context?.control, "sap.m.Button");
  assert.equal(context?.member, "type");
  assert.equal(context?.prefix, "Emph");
});

test("a double quote inside a single-quoted value does not end it", () => {
  const context = xmlAt(
    `<mvc:View xmlns="sap.m"><Button text='say "hi"' type='Emph‸'/></mvc:View>`
  );
  assert.equal(context?.kind, "value");
  assert.equal(context?.member, "type");
});

test("between attributes is still a name position", () => {
  const context = xmlAt(`<mvc:View xmlns="sap.m"><Button text='Go' ty‸/></mvc:View>`);
  assert.equal(context?.kind, "member");
  assert.equal(context?.prefix, "ty");
});

/*
 * Two things a call's argument text is not: raw, and quote-free.
 *
 * Every reader takes the FIRST match inside the parentheses, and in the
 * line-per-argument style a commented-out argument sits inside them too - so
 * a dead `n = ` line decided what control the cursor was on. And ABAP escapes
 * a quote by doubling it, which the literal patterns stopped at.
 */

test("a commented-out argument does not win over the real one", () => {
  const context = abapAt(
    [
      "    view->tag(",
      "       \" n = `Button` was wrong",
      "       n = `Text`",
      "    )->a( n = `text` v = `‸X` ).",
    ].join("\n")
  );
  assert.equal(context?.control, "sap.m.Text");
});

test("a commented-out attribute name does not win either", () => {
  const context = abapAt(
    [
      "    view->tag( n = `Button`",
      "        )->a(",
      "            \" n = `press`",
      "            n = `text` v = `‸X` ).",
    ].join("\n")
  );
  assert.equal(context?.member, "text");
});

test("a doubled quote is part of the literal, not the end of it", () => {
  // the whole written literal is the attribute's span, doubling included -
  // the property editor rewrites exactly this, and a span that stopped at the
  // first half left the tail of the old value behind
  const source =
    "    view->tag( n = `Text` )->a( n = `text` v = `it``s fine` ).";
  const call = controlCallAt(source, source.indexOf("Text` )"));
  const attr = call?.attrs.find((a) => a.name === "text");
  assert.ok(attr, "the attribute was not read at all");
  assert.equal(attr.literal, true);
  assert.equal(attr.value, "it`s fine", "the doubling should be unescaped");
  assert.equal(
    source.slice(attr.valueStart, attr.valueEnd),
    "it``s fine",
    "the span has to cover the literal AS WRITTEN"
  );
});

test("the positional name survives a doubled quote in an earlier argument", () => {
  const context = abapAt(
    [
      "    view->tag( `Text`",
      "        )->a( n = `text` v = `a``b`",
      "        )->a( n = `‸tooltip` v = `x` ).",
    ].join("\n")
  );
  assert.equal(context?.control, "sap.m.Text");
});

test("a commented-out WHEN branch is not where the event is handled", () => {
  /*
   * The FIRST match wins, so a dead branch left above a live one is where
   * Go-to-Definition landed - and F2 rewrote it as if it were code.
   */
  const source = [
    "CASE lv_event.",
    "* WHEN 'SAVE'.",
    "*   old_save( ).",
    "  WHEN 'SAVE'.",
    "    save( ).",
    "ENDCASE.",
  ].join("\n");
  const at = whenBranchOf(source, "SAVE");
  assert.ok(at !== undefined);
  assert.equal(
    source.slice(0, at).split("\n").length,
    4,
    "the dead branch was taken for the live one"
  );
  assert.deepEqual(
    whenBranches(source).map((b) => b.name),
    ["SAVE"]
  );
  assert.equal(eventNameSpans(source, "SAVE").length, 1);
});

test("a commented-out _event wire is not a usage", () => {
  const source = [
    "  view->tag( `Button`",
    '      " )->a( n = `press` v = client->_event( `SAVE` )',
    "      )->a( n = `press` v = client->_event( `SAVE` ) ).",
  ].join("\n");
  assert.equal(eventUsagesOf(source, "SAVE").length, 1);
});

test("a nested VALUE #( ) before val does not hide the raise", () => {
  /*
   * `[^)]*?` stood in for a parenthesis walk and stopped at the `)` of the
   * nested constructor - F2 then renamed the WHEN branch and silently left
   * this end of the wire behind.
   */
  const source =
    "view->a( n = `press` v = client->_event( t_arg = VALUE #( ( lv ) ) val = 'GO' ) ).\n" +
    "WHEN 'GO'.";
  assert.equal(eventUsagesOf(source, "GO").length, 1);
  const spans = eventNameSpans(source, "GO");
  assert.equal(spans.length, 2); // the raise and the WHEN
  for (const span of spans) {
    assert.equal(source.slice(span.start, span.end), "GO");
  }
});

test("a literal that is an argument, not the event name, is no usage", () => {
  const source =
    "view->a( n = `press` v = client->_event( val = 'GO' t_arg = VALUE #( ( `STOP` ) ) ) ).";
  assert.equal(eventUsagesOf(source, "STOP").length, 0);
  assert.equal(eventUsagesOf(source, "GO").length, 1);
});

test("every alternative of WHEN 'A' OR 'B' is a branch of its own", () => {
  const source = [
    "CASE lv_event.",
    "  WHEN 'SAVE' OR 'SAVE_ALL'.",
    "    save( ).",
    "ENDCASE.",
  ].join("\n");
  assert.deepEqual(
    whenBranches(source).map((b) => b.name),
    ["SAVE", "SAVE_ALL"]
  );
  // goto from the raise finds the branch whichever alternative names it
  assert.ok(whenBranchOf(source, "SAVE_ALL") !== undefined);
  // and the cursor on the second alternative is recognised
  const { whenNameAt } = require("../context") as typeof import("../context");
  const at = source.indexOf("SAVE_ALL") + 2;
  assert.equal(whenNameAt(source, at)?.name, "SAVE_ALL");
  // an OR outside a WHEN chain arms nothing
  const cond = "IF lv_a = 'X' OR lv_b = 'Y'.";
  assert.equal(whenNameAt(cond, cond.indexOf("Y") + 1), undefined);
});

test("a WHEN of another CASE beside the dispatch is not an event branch", () => {
  /*
   * F2 on the event `EDIT` used to rewrite the `WHEN 'EDIT'` of a
   * `CASE mv_mode.` too - and Go-to-Definition, highlights and the lens
   * took it for a handler. Only the WHENs at the own level of the CASE
   * over the event are branches when the class has one.
   */
  const { whenNameAt } = require("../context") as typeof import("../context");
  const source = [
    "CLASS zcl_app IMPLEMENTATION.",
    "  METHOD z2ui5_if_app~main.",
    "    CASE mv_mode.",
    "      WHEN 'EDIT'.",
    "        lv_first = abap_true.",
    "    ENDCASE.",
    "    CASE client->get( )-event.",
    "      WHEN 'EDIT'.",
    "        CASE mv_status.",
    "          WHEN 'EDIT'.",
    "            lv_nested = abap_true.",
    "        ENDCASE.",
    "        mv_mode = 'EDIT'.",
    "    ENDCASE.",
    "    CASE mv_mode.",
    "      WHEN 'EDIT'.",
    "        lv_editable = abap_true.",
    "    ENDCASE.",
    "    view->tag( `Button` )->a( n = `press` v = client->_event( `EDIT` ) ).",
    "  ENDMETHOD.",
    "ENDCLASS.",
  ].join("\n");
  const lineOf = (offset: number) => source.slice(0, offset).split("\n").length;
  assert.deepEqual(
    eventNameSpans(source, "EDIT").map((span) => lineOf(span.start)),
    [8, 19],
    "only the dispatch's WHEN and the raise are renamed"
  );
  assert.deepEqual(
    whenBranches(source).map((b) => lineOf(b.start)),
    [8]
  );
  assert.equal(lineOf(whenBranchOf(source, "EDIT")!), 8);
  // the cursor on the unrelated WHENs is no event at all
  const lines = source.split("\n");
  const offsetOfLine = (line: number) =>
    lines.slice(0, line - 1).join("\n").length + 1;
  for (const line of [4, 10, 16]) {
    const inLiteral = offsetOfLine(line) + lines[line - 1].indexOf("EDIT") + 1;
    assert.equal(whenNameAt(source, inLiteral), undefined, `line ${line}`);
    assert.equal(whenLiteralAt(source, inLiteral), undefined, `line ${line}`);
  }
  const inDispatch = offsetOfLine(8) + lines[7].indexOf("EDIT") + 1;
  assert.equal(whenNameAt(source, inDispatch)?.name, "EDIT");
});

test("without a CASE over the event, every WHEN still counts", () => {
  // a dispatcher over a local (`CASE lv_event.`) has no head to find - the
  // fallback keeps its branches wired rather than going silent
  const source = [
    "    DATA(lv_event) = client->get( )-event.",
    "    CASE lv_event.",
    "      WHEN 'GO'.",
    "    ENDCASE.",
    "    CASE mv_mode.",
    "      WHEN 'GO'.",
    "    ENDCASE.",
  ].join("\n");
  assert.equal(whenBranches(source).length, 2);
});

test("a > inside a quoted attribute value does not end the XML tag", () => {
  const context = xmlAt(
    '<mvc:View xmlns="sap.m"><Button tooltip="a > b" te‸xt="x"/></mvc:View>'
  );
  assert.equal(context?.kind, "member");
  assert.equal(context?.control, "sap.m.Button");
  assert.equal(context?.prefix, "te");
});

test("a WHEN alternative chain longer than 200 characters still counts", () => {
  // twelve long alternatives push the last literal well past the old
  // 200-character lookback, which silently lost completion and rename there
  const names = Array.from(
    { length: 12 },
    (_, i) => `EVENT_WITH_A_VERY_LONG_NAME_${i}`
  );
  const chain = names.map((name) => `'${name}'`).join(" OR ");
  const source = `CASE ev.\n  WHEN ${chain} OR 'LAST'.\nENDCASE.`;
  assert.ok(chain.length > 200, "the fixture must exceed the old window");
  const inLast = source.indexOf("LAST") + 2;
  const span = whenLiteralAt(source, inLast);
  assert.ok(span, "the last alternative is still a WHEN literal");
  assert.equal(source.slice(span.start, span.end), "LAST");
});

/*
 * The attribute run - "every `a( )` up to the next structural call" - is read
 * by the property editor (`controlCallAt`) and by the binding-path context.
 * The list of what counts as structural used to be written out twice, once as
 * a `const` and once as a literal inside the other reader, which is a rule
 * that can only ever drift apart.
 */

test("an attribute run ends at the next structural call", () => {
  const source = [
    "    view->tag( n = `Text` )->a( n = `text` v = `mine`",
    "        )->tag( n = `Button` )->a( n = `text` v = `theirs`",
    "        )->end( )->a( n = `late` v = `no` ).",
  ].join("\n");
  const call = controlCallAt(source, source.indexOf("Text` )"));
  assert.deepEqual(
    call?.attrs.map((a) => a.value),
    ["mine"],
    "the run must stop at the tag( ) that opens the next control"
  );
});

test("factory( ) and stringify( ) end an attribute run too", () => {
  for (const structural of ["factory( )", "stringify( )"]) {
    const source = [
      "    view->tag( n = `Text` )->a( n = `text` v = `mine`",
      `        )->${structural}->a( n = \`late\` v = \`no\` ).`,
    ].join("\n");
    const call = controlCallAt(source, source.indexOf("Text` )"));
    assert.deepEqual(
      call?.attrs.map((a) => a.value),
      ["mine"],
      `${structural} has to end the run`
    );
  }
});

test("a literal in a call's arguments never spans lines, as in the lexer", () => {
  // the literal pattern read on to the next quote wherever it was, so an
  // unterminated value swallowed the line below it into one "literal" the
  // property editor then offered to rewrite
  const source = [
    "    view->tag( `Text` )->a( n = `text` v = `one",
    "        two` ).",
  ].join("\n");
  const call = controlCallAt(source, source.indexOf("Text` )"));
  assert.ok(call);
  assert.ok(
    !call.attrs.some((a) => a.literal && a.value.includes("\n")),
    JSON.stringify(call.attrs)
  );
});

test("a literal joined to more by && is an expression, not the value", () => {
  // regression: the value was read as the literal `sap-icon://` alone, and
  // the property editor then rewrote that first operand and kept `&& mv_icon`
  const source =
    "    view->tag( n = `Icon` )->a( n = `src` v = `sap-icon://` && mv_icon ).";
  const call = controlCallAt(source, source.indexOf("Icon` )"));
  const attr = call?.attrs.find((a) => a.name === "src");
  assert.ok(attr, "the attribute was not read at all");
  assert.equal(attr.literal, false);
  assert.equal(attr.value, "`sap-icon://` && mv_icon");
  // a literal followed by another named argument still is one
  const reversed = "    view->tag( n = `Icon` )->a( v = `sap-icon://home` n = `src` ).";
  const plain = controlCallAt(reversed, reversed.indexOf("Icon` )"))?.attrs[0];
  assert.equal(plain?.literal, true);
  assert.equal(plain?.value, "sap-icon://home");
});

test("ContainerStack follows the builder's ownership rule", () => {
  const stack = new ContainerStack<string>();
  assert.equal(stack.owner, undefined);
  stack.push("ele", "Page");
  assert.equal(stack.owner, "Page", "a container without children owns its attributes");
  stack.push("ele", "VBox");
  stack.push("tag", "Text");
  assert.equal(stack.owner, "Text", "the last child written");
  stack.push("end", "end");
  assert.equal(stack.owner, "VBox", "after end( ) the closed container is the owner");
  stack.push("end", "end");
  assert.equal(stack.owner, "Page");
  stack.push("end", "end");
  assert.equal(stack.owner, "Page", "an end( ) too many does not pop the root");
  stack.push("factory", "factory");
  assert.equal(stack.owner, undefined, "a fresh factory( ) starts over");
});

// ---------------------------------------------------------------------------
// Handle variables: a statement written on `page->` continues at Page
// ---------------------------------------------------------------------------

/** The scaffolded starter class's view method, shape for shape: the root
 *  captured in `view`, the Page in `page`, and every later statement written
 *  on the handle rather than chained on. */
const STARTER =
  "DATA(view) = z2ui5_cl_ui5_view_builder=>factory(\n" +
  "    )->ele( n  = `View`\n" +
  "            ns = `mvc`\n" +
  "        )->a( n = `xmlns`     v = `sap.m`\n" +
  "        )->a( n = `xmlns:mvc` v = `sap.ui.core.mvc` ).\n" +
  "DATA(page) = view->ele( `Shell`\n" +
  "    )->ele( `Page`\n" +
  "        )->a( n = `title` v = `My abap2UI5 App` ).\n" +
  "page->tag( `Input`\n" +
  "    )->a( n = `value` v = client->_bind( name ) ).\n" +
  "page->ele( `List`\n" +
  "    )->a( n = `items` v = client->_bind( t_items )\n" +
  "    )->ele( `items`\n" +
  "        )->tag( `StandardListItem`\n" +
  "            )->a( n = `title` v = `{PRODUCT}` ).\n" +
  "page->tag( `Button`\n" +
  "    )->a( n = `text`  v = `Save`\n" +
  "    )->a( n = `press` v = client->_event( `SAVE` ) ).\n" +
  "client->view_display( view->stringify( ) ).\n";

type LabelNode = { label: string; children: LabelNode[] };

/** The label tree of an outline, for a one-line comparison. */
function labelTree(nodes: LabelNode[]): unknown {
  return nodes.map((node) => ({ [node.label]: labelTree(node.children) }));
}

test("the outline follows a handle back to the element it holds", () => {
  const { viewOutline } = require("../context") as typeof import("../context");
  assert.deepEqual(labelTree(viewOutline(STARTER)), [
    {
      "mvc:View": [
        {
          Shell: [
            {
              Page: [
                { Input: [] },
                { List: [{ items: [{ StandardListItem: [] }] }] },
                // written on `page->` after the List chain: a child of Page,
                // not of the List the previous statement left open
                { Button: [] },
              ],
            },
          ],
        },
      ],
    },
  ]);
});

test("the outline agrees with the linter's reconstruction of the starter class", () => {
  // the real scaffolded class, and the tree the gate judges it by
  const { viewOutline } = require("../context") as typeof import("../context");
  const { prepareAbap } =
    require("@abap2ui5/linter/reconstruct") as typeof import("@abap2ui5/linter/reconstruct");
  const template = require("../data/app-template.json") as {
    files: Record<string, string>;
  };
  const source = template.files["src/zcl_app_001.clas.abap"];
  assert.ok(source, "the snapshot carries the starter class");
  type Node = { name: string | null; ns: string | null; children: Node[] };
  const linterTree = (nodes: Node[]): unknown =>
    nodes.map((n) => ({
      [n.ns ? `${n.ns}:${n.name}` : String(n.name)]: linterTree(n.children),
    }));
  const docs = prepareAbap(source).nodes as unknown as Node[];
  assert.equal(docs.length, 1);
  assert.deepEqual(labelTree(viewOutline(source)), linterTree(docs[0].children));
});

test("a view helper starts on the root, not inside the method above it", () => {
  const { viewOutline } = require("../context") as typeof import("../context");
  const helpers =
    "METHOD render_header.\n" +
    "  io_page->ele( `headerContent` )->ele( `Toolbar`\n" +
    "      )->tag( `Button` )->a( n = `text` v = `New` ).\n" +
    "ENDMETHOD.\n" +
    "METHOD render_table.\n";
  assert.deepEqual(
    labelTree(
      viewOutline(helpers + "  io_page->ele( `List` )->tag( `StandardListItem` ).\nENDMETHOD.\n")
    ),
    [
      { headerContent: [{ Toolbar: [{ Button: [] }] }] },
      { List: [{ StandardListItem: [] }] },
    ]
  );
  // what `io_page` points at is not in this method: no control, rather than
  // the Button the method above ended on
  assert.equal(abapAt(helpers + "  io_page->a( n = `‸` ).\n"), undefined);
  // a parameter named like the variable it is passed still resolves
  assert.equal(
    abapAt(
      "METHOD main.\n  DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).\n" +
        "  DATA(page) = view->ele( `Shell` )->ele( `Page` ).\n" +
        "  render( page ).\nENDMETHOD.\n" +
        "METHOD render.\n  page->a( n = `‸` ).\nENDMETHOD.\n"
    )?.control,
    "sap.m.Page"
  );
});

test("a member written on the handle belongs to the handle's element", () => {
  // right after the capture, Page has no children yet: page->a( ) is Page's
  const head = STARTER.slice(0, STARTER.indexOf("page->tag( `Input`"));
  assert.equal(abapAt(head + "page->a( n = `‸` ).\n")?.control, "sap.m.Page");
  // after a child was added, the builder attaches to that last child - the
  // same rule as inside a chain, and the same answer the linter gives
  assert.equal(
    abapAt(STARTER + "page->a( n = `‸` ).\n")?.control,
    "sap.m.Button"
  );
  // a chain on the handle: its own tag( ) owns the a( ), not the List's row
  assert.equal(
    abapAt(
      STARTER.slice(0, STARTER.indexOf("page->tag( `Button`")) +
        "page->tag( `Button` )->a( n = `‸` )"
    )?.control,
    "sap.m.Button"
  );
});

test("a binding written on the handle is outside the List's row context", () => {
  const isAggregation = (control: string, member: string) =>
    control === "sap.m.List" && member === "items";
  const before = STARTER.indexOf("page->tag( `Button`");
  const button = at(
    STARTER.slice(0, before) + "page->tag( `Button` )->a( n = `text` v = `{‸` )."
  );
  assert.deepEqual(
    abapBindingContextAt(button.source, button.offset, isAggregation)?.aggregations,
    [],
    "Page level: no row is handed down here"
  );
  const row = at(STARTER.replace("`{PRODUCT}`", "`{‸`"));
  assert.deepEqual(
    abapBindingContextAt(row.source, row.offset, isAggregation)?.aggregations,
    ["/T_ITEMS"],
    "inside the List's template the bound table is the row"
  );
});

test("a plain assignment captures a handle too, and an unknown one continues linearly", () => {
  const { viewOutline } = require("../context") as typeof import("../context");
  const src =
    "DATA(view) = z2ui5_cl_ui5_view_builder=>factory( ).\n" +
    "DATA box TYPE REF TO z2ui5_cl_ui5_view_builder.\n" +
    "box = view->ele( `Page` )->ele( `VBox` ).\n" +
    "box->tag( `Text` ).\n" +
    "view->tag( `Bar` ).\n" +
    "io_other->tag( `Late` ).\n";
  assert.deepEqual(labelTree(viewOutline(src)), [
    { Page: [{ VBox: [{ Text: [] }] }] },
    // `view` still points at the root, so Bar is a second root element…
    { Bar: [] },
    // …and a variable nothing assigned a chain to is walked as before, from
    // wherever the previous statement stopped
    { Late: [] },
  ]);
});

test("ContainerStack: a handle holds its levels, a statement on it works on a copy", () => {
  const stack = new ContainerStack<string>();
  stack.beginStatement(undefined, "view");
  stack.push("factory");
  stack.beginStatement("view", "page");
  stack.push("ele", "Shell");
  stack.push("ele", "Page");
  stack.beginStatement("page");
  stack.push("ele", "List");
  stack.push("tag", "Item");
  assert.deepEqual(stack.containers, ["Shell", "Page", "List"]);
  assert.equal(stack.owner, "Item");
  stack.beginStatement("page");
  assert.deepEqual(stack.containers, ["Shell", "Page"], "back at the handle");
  assert.equal(stack.owner, "List", "the child the previous statement added is Page's last");
  stack.push("tag", "Button");
  assert.equal(stack.owner, "Button");
  stack.beginStatement("view");
  assert.deepEqual(stack.containers, [], "the root handle");
  assert.equal(stack.top, undefined);
  // a variable nothing captured: the walk simply continues
  stack.beginStatement("lo_unknown", "lv");
  stack.push("tag", "X");
  assert.equal(stack.owner, "X");
  stack.beginStatement("lv");
  assert.equal(stack.owner, "X", "what such a statement assigned is no handle");
});

// ---------------------------------------------------------------------------
// The wire's other end: _event( `…` ) and _bind( … ) positions
// ---------------------------------------------------------------------------

test("the event name literal of _event( ) is a completable position", () => {
  const { eventLiteralAt } = require("../context") as typeof import("../context");
  const positional = at("v = client->_event( `S‸` )");
  assert.deepEqual(eventLiteralAt(positional.source, positional.offset), {
    start: positional.offset - 1,
    end: positional.offset,
  });
  const named = at("v = client->_EVENT( VAL = `‸` t_arg = VALUE #( ( `x` ) ) )");
  assert.ok(eventLiteralAt(named.source, named.offset), "val =, in any case");
  const other = at("v = client->_event( val = `GO` arg = `‸` )");
  assert.equal(eventLiteralAt(other.source, other.offset), undefined, "another argument");
  const client = at("v = client->_event_client( val = `‸` )");
  assert.equal(eventLiteralAt(client.source, client.offset), undefined, "a client action");
  const nested = at("v = client->_event( t_arg = VALUE #( ( `‸` ) ) val = `GO` )");
  assert.equal(eventLiteralAt(nested.source, nested.offset), undefined, "an argument row");
});

test("checkedEvents reads the names check_on_event( ) tests for", () => {
  const { checkedEvents } = require("../context") as typeof import("../context");
  const src =
    "IF client->check_on_event( `SAVE` ).\n" +
    "ELSEIF client->check_on_event( val = 'CANCEL' ).\n" +
    "\" client->check_on_event( `OLD` ).\n" +
    "ENDIF.\n";
  assert.deepEqual(checkedEvents(src), ["SAVE", "CANCEL"]);
});

test("the argument of _bind( ) is a completable position until it is complete", () => {
  const { bindArgumentAt } = require("../context") as typeof import("../context");
  const open = at("v = client->_bind( ‸");
  assert.deepEqual(bindArgumentAt(open.source, open.offset), {
    prefix: "",
    start: open.offset,
    end: open.offset,
  });
  const named = at("v = client->_BIND( VAL = na‸me )");
  assert.deepEqual(bindArgumentAt(named.source, named.offset), {
    prefix: "na",
    start: named.offset - 2,
    end: named.offset + 2,
  });
  const me = at("v = client->_bind_edit( me->t_‸ )");
  assert.equal(bindArgumentAt(me.source, me.offset)?.prefix, "t_");
  const path = at("v = client->_bind_path( ‸ )");
  assert.ok(bindArgumentAt(path.source, path.offset));
  const done = at("v = client->_bind( name ‸");
  assert.equal(bindArgumentAt(done.source, done.offset), undefined, "argument complete");
  const flag = at("v = client->_bind( val = name path = ‸");
  assert.equal(bindArgumentAt(flag.source, flag.offset), undefined, "another argument");
  const literal = at("v = client->_bind( `‸` )");
  assert.equal(bindArgumentAt(literal.source, literal.offset), undefined, "a literal is no attribute");
  const elsewhere = at("v = client->_event( ‸ )");
  assert.equal(bindArgumentAt(elsewhere.source, elsewhere.offset), undefined);
});

test("bindableAttributes lists the PUBLIC instance DATA and nothing else", () => {
  const { bindableAttributes } = require("../context") as typeof import("../context");
  const src =
    "CLASS zcl_app DEFINITION PUBLIC.\n" +
    "  PUBLIC SECTION.\n" +
    "    INTERFACES z2ui5_if_app.\n" +
    "    TYPES: BEGIN OF ty_s_item,\n" +
    "             product TYPE string,\n" +
    "           END OF ty_s_item.\n" +
    "    CONSTANTS c_title TYPE string VALUE `x`.\n" +
    "    CLASS-DATA gv_count TYPE i.\n" +
    "    DATA t_items TYPE STANDARD TABLE OF ty_s_item WITH EMPTY KEY.\n" +
    "    DATA name    TYPE string.\n" +
    "    DATA: mv_a TYPE string,\n" +
    "          \" mv_old TYPE string,\n" +
    "          mt_b TYPE TABLE OF string,\n" +
    "          mo_c TYPE REF TO zcl_other.\n" +
    "    DATA: BEGIN OF ms_head,\n" +
    "            id TYPE string,\n" +
    "          END OF ms_head.\n" +
    "  PROTECTED SECTION.\n" +
    "    DATA client TYPE REF TO z2ui5_if_client.\n" +
    "    DATA mv_hidden TYPE string.\n" +
    "ENDCLASS.\n";
  assert.deepEqual(bindableAttributes(src), [
    { name: "t_items", table: true },
    { name: "name", table: false },
    { name: "mv_a", table: false },
    { name: "mt_b", table: true },
    { name: "ms_head", table: false },
  ]);
  assert.deepEqual(bindableAttributes("REPORT z.\n"), [], "no PUBLIC SECTION, nothing");
});

test("bindableAttributes: a long commented-out block costs one pass, not one per line", () => {
  const { bindableAttributes } = require("../context") as typeof import("../context");
  // every comment line is a blank line in the blanked source, and `^\s*` ran
  // to the end of the block from each: seconds for 10,000 lines
  const block = "* lv_x = do_something( iv_a = 1 ).\n".repeat(10_000);
  const source =
    block +
    "CLASS zcl_a DEFINITION PUBLIC.\n  PUBLIC SECTION.\n    DATA mv_a TYPE string.\n" +
    block +
    "  PRIVATE SECTION.\n    DATA mv_b TYPE string.\nENDCLASS.\n";
  const started = Date.now();
  assert.deepEqual(bindableAttributes(source), [{ name: "mv_a", table: false }]);
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
});
