import { test } from "node:test";
import assert from "node:assert/strict";
import {
  layoutGraph,
  navCallsOf,
  navGraph,
  navMapSvg,
  navTargetsOf,
} from "../navmap";

function app(name: string, body = ""): { fileName: string; source: string } {
  return {
    fileName: `${name.toLowerCase()}.clas.abap`,
    source: `CLASS ${name.toLowerCase()} DEFINITION PUBLIC.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
ENDCLASS.
CLASS ${name.toLowerCase()} IMPLEMENTATION.
  METHOD z2ui5_if_app~main.
    ${body}
  ENDMETHOD.
ENDCLASS.`,
  };
}

test("navTargetsOf reads NEW and factory forms, skips noise words", () => {
  assert.deepEqual(
    navTargetsOf("client->nav_app_call( NEW zcl_next_app( ) )."),
    ["ZCL_NEXT_APP"]
  );
  assert.deepEqual(
    navTargetsOf("client->nav_app_call( zcl_other=>factory( 42 ) )."),
    ["ZCL_OTHER"]
  );
  assert.deepEqual(
    navTargetsOf("client->nav_app_leave( client->get_app_prev( ) )."),
    []
  );
});

test("navGraph builds nodes for apps and external targets", () => {
  const graph = navGraph([
    app("ZCL_HOME", "client->nav_app_call( NEW zcl_detail( ) )."),
    app("ZCL_DETAIL", "client->nav_app_call( NEW zcl_unknown( ) )."),
    { fileName: "helper.clas.abap", source: "CLASS zcl_helper DEFINITION PUBLIC.\nENDCLASS." },
  ]);
  assert.deepEqual(
    graph.nodes.map((n) => [n.className, n.isApp]),
    [
      ["ZCL_HOME", true],
      ["ZCL_DETAIL", true],
      ["ZCL_UNKNOWN", false],
    ]
  );
  assert.deepEqual(
    graph.edges.map((e) => [e.from, e.to]),
    [
      ["ZCL_HOME", "ZCL_DETAIL"],
      ["ZCL_DETAIL", "ZCL_UNKNOWN"],
    ]
  );
  // every edge knows where its nav_app_call is written
  for (const edge of graph.edges) {
    assert.equal(typeof edge.offset, "number");
  }
});

test("layoutGraph puts roots left and targets one column right", () => {
  const layout = layoutGraph(
    navGraph([
      app("ZCL_HOME", "client->nav_app_call( NEW zcl_detail( ) )."),
      app("ZCL_DETAIL"),
    ])
  );
  const home = layout.nodes.find((n) => n.className === "ZCL_HOME")!;
  const detail = layout.nodes.find((n) => n.className === "ZCL_DETAIL")!;
  assert.ok(home.x < detail.x);
  assert.equal(layout.edges.length, 1);
  assert.ok(layout.width > 0 && layout.height > 0);
});

test("a navigation cycle still lays out instead of looping", () => {
  const layout = layoutGraph(
    navGraph([
      app("ZCL_A", "client->nav_app_call( NEW zcl_b( ) )."),
      app("ZCL_B", "client->nav_app_call( NEW zcl_a( ) )."),
    ])
  );
  assert.equal(layout.nodes.length, 2);
});

test("the SVG carries clickable app nodes and escapes names", () => {
  const svg = navMapSvg(
    layoutGraph(
      navGraph([app("ZCL_HOME", "client->nav_app_call( NEW zcl_detail( ) ).")])
    )
  );
  assert.ok(svg.includes('data-file="zcl_home.clas.abap"'));
  assert.ok(svg.includes(">ZCL_HOME</text>"));
  assert.ok(svg.includes('class="node ext"')); // the unresolved target
  assert.ok(svg.includes('marker-end="url(#arrow)"'));
  // native SVG tooltips: nodes say what a click does, edges which
  // navigation they are
  assert.ok(svg.includes("<title>ZCL_HOME (click to open the class)</title>"));
  assert.ok(svg.includes("<title>ZCL_DETAIL (source not in this workspace)</title>"));
  assert.ok(svg.includes("<title>ZCL_HOME -&gt; ZCL_DETAIL</title>"));
});

test("a namespaced class is a nav target", () => {
  // regression: the word pattern could only start at a letter, so `/dmo/...`
  // never matched and the edge silently vanished from the map
  const targets = navTargetsOf(
    "client->nav_app_call( NEW /dmo/cl_travel_app( ) )."
  );
  assert.deepEqual(targets, ["/DMO/CL_TRAVEL_APP"]);
});

test("an ordinary target still resolves next to a namespaced one", () => {
  assert.deepEqual(
    navTargetsOf("client->nav_app_call( NEW zcl_next( ) )."),
    ["ZCL_NEXT"]
  );
});

test("an app that inherits the interface is on the map (issue #81)", () => {
  const base = `CLASS zcl_app_base DEFINITION PUBLIC ABSTRACT.
  PUBLIC SECTION.
    INTERFACES z2ui5_if_app.
ENDCLASS.
CLASS zcl_app_base IMPLEMENTATION.
ENDCLASS.`;
  const child = `CLASS zcl_child DEFINITION PUBLIC FINAL INHERITING FROM zcl_app_base.
ENDCLASS.
CLASS zcl_child IMPLEMENTATION.
  METHOD on_event.
    client->nav_app_call( NEW zcl_other( ) ).
  ENDMETHOD.
ENDCLASS.`;
  const other = `CLASS zcl_other DEFINITION PUBLIC INHERITING FROM zcl_app_base.
ENDCLASS.`;
  const graph = navGraph([
    { fileName: "zcl_app_base.clas.abap", source: base },
    { fileName: "zcl_child.clas.abap", source: child },
    { fileName: "zcl_other.clas.abap", source: other },
  ]);
  const apps = graph.nodes.filter((n) => n.isApp).map((n) => n.className).sort();
  assert.deepEqual(apps, ["ZCL_APP_BASE", "ZCL_CHILD", "ZCL_OTHER"]);
  assert.deepEqual(
    graph.edges.map((e) => [e.from, e.to]),
    [["ZCL_CHILD", "ZCL_OTHER"]]
  );
});

test("a commented-out or quoted nav_app_call draws no edge", () => {
  // regression: the scan read the raw source, so dead navigation - a
  // commented-out call, or one quoted inside a toast text - stayed on the
  // map as a live edge
  const source = [
    "METHOD z2ui5_if_app~main.",
    "  \" client->nav_app_call( NEW zcl_retired_app( ) ).",
    "* client->nav_app_call( NEW zcl_dead_app( ) ).",
    "  client->message_toast_display( 'we removed nav_app_call( NEW zcl_fake( ) ) here' ).",
    "  client->nav_app_call( NEW zcl_live_app( ) ).",
    "ENDMETHOD.",
  ].join("\n");
  assert.deepEqual(navTargetsOf(source), ["ZCL_LIVE_APP"]);
});

test("navCallsOf reports where each call is written", () => {
  const source = [
    "METHOD z2ui5_if_app~main.",
    "  client->nav_app_call( NEW zcl_detail( ) ).",
    "ENDMETHOD.",
  ].join("\n");
  const calls = navCallsOf(source);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].target, "ZCL_DETAIL");
  assert.equal(calls[0].offset, source.indexOf("nav_app_call"));
});

test("an edge carries the calling file and offset into the SVG", () => {
  const svg = navMapSvg(
    layoutGraph(
      navGraph([app("ZCL_HOME", "client->nav_app_call( NEW zcl_detail( ) ).")])
    )
  );
  assert.match(svg, /<path class="edge" data-file="zcl_home\.clas\.abap" data-offset="\d+"/);
});

test("a class whose base is not in the set stays off the map", () => {
  // the base class lives in another package this window cannot see - the
  // answer is "not an app", the same as before, rather than a guess
  const child = `CLASS zcl_child DEFINITION PUBLIC INHERITING FROM zcl_unknown_base.
ENDCLASS.`;
  const graph = navGraph([{ fileName: "zcl_child.clas.abap", source: child }]);
  assert.deepEqual(graph.nodes, []);
});

test("a CAST around the NEW names the class, not the type it is cast to", () => {
  // `CAST z2ui5_if_app( NEW zcl_x( ) )` used to draw an edge to the interface
  const source = [
    "METHOD z2ui5_if_app~main.",
    "  client->nav_app_call( CAST z2ui5_if_app( NEW zcl_detail( ) ) ).",
    "  client->nav_app_call( CAST zif_my_app( NEW zcl_other( ) ) ).",
    "  client->nav_app_call( CONV #( NEW zcl_third( ) ) ).",
    "ENDMETHOD.",
  ].join("\n");
  assert.deepEqual(
    navCallsOf(source).map((call) => call.target),
    ["ZCL_DETAIL", "ZCL_OTHER", "ZCL_THIRD"]
  );
});

test("CAST # and CONV # name no type - the next class is the target", () => {
  const { navCallsOf: calls } = require("../navmap") as typeof import("../navmap");
  assert.deepEqual(
    calls("client->nav_app_call( CAST #( zcl_next=>factory( ) ) ).").map((c) => c.target),
    ["ZCL_NEXT"]
  );
  assert.deepEqual(
    calls("client->nav_app_call( CAST z2ui5_if_app( NEW zcl_x( ) ) ).").map((c) => c.target),
    ["ZCL_X"]
  );
});

test("a call handing over a variable goes to the class the method put into it", () => {
  // the house style of half the apps: the instance first (it gets its
  // parameters), then the navigation - and the map drew no edge for it
  const target = (body: string) => navTargetsOf(app("ZCL_A", body).source);
  assert.deepEqual(
    target("DATA(lo_next) = NEW zcl_b( ).\n    lo_next->mv_id = `1`.\n    client->nav_app_call( lo_next )."),
    ["ZCL_B"]
  );
  assert.deepEqual(
    target("lo_next = zcl_b=>factory( zcl_c=>c_x ). client->nav_app_call( app = lo_next tag = `t` )."),
    ["ZCL_B"]
  );
  assert.deepEqual(
    target("DATA lo_next TYPE REF TO /dmo/cl_b.\n    CREATE OBJECT lo_next.\n    client->nav_app_call( lo_next )."),
    ["/DMO/CL_B"]
  );
  assert.deepEqual(
    target("CREATE OBJECT li_app TYPE zcl_b. client->nav_app_call( li_app )."),
    ["ZCL_B"]
  );
  // a menu: one call below the branches that chose the app
  assert.deepEqual(
    target(
      "CASE lv. WHEN 1. lo_next = NEW zcl_b( ). WHEN 2. lo_next = NEW zcl_c( ). ENDCASE.\n" +
        "    client->nav_app_call( lo_next )."
    ),
    ["ZCL_B", "ZCL_C"]
  );
});

test("a variable whose class is not written stays off the map", () => {
  const target = (body: string) => navTargetsOf(app("ZCL_A", body).source);
  assert.deepEqual(
    target("DATA li_app TYPE REF TO z2ui5_if_app. CREATE OBJECT li_app TYPE (lv_name). client->nav_app_call( li_app )."),
    []
  );
  assert.deepEqual(
    target("lo_next = lo_factory->create( zcl_b=>c_x ). client->nav_app_call( lo_next )."),
    []
  );
  assert.deepEqual(target("client->nav_app_call( lo_next->get_app( ) )."), []);
  // assigned after the call, or in another method
  assert.deepEqual(
    target(
      "client->nav_app_call( lo_next ). lo_next = NEW zcl_b( ).\n  ENDMETHOD.\n" +
        "  METHOD other.\n    client->nav_app_call( lo_next )."
    ),
    []
  );
  // an assignment to another object's component of that name
  assert.deepEqual(target("ls-lo_next = NEW zcl_b( ). client->nav_app_call( lo_next )."), []);
});

test("a menu its apps navigate back to is still the left column", () => {
  // nothing is without an incoming edge here, and every node used to fall
  // back to column 0
  const back = "client->nav_app_call( NEW zcl_menu( ) ).";
  const layout = layoutGraph(
    navGraph([
      app("ZCL_A", back),
      app("ZCL_B", back),
      app(
        "ZCL_MENU",
        "client->nav_app_call( NEW zcl_a( ) ). client->nav_app_call( NEW zcl_b( ) )."
      ),
    ])
  );
  const x = (name: string) => layout.nodes.find((n) => n.className === name)!.x;
  assert.ok(x("ZCL_MENU") < x("ZCL_A"), "the menu and its apps share a column");
  assert.equal(x("ZCL_A"), x("ZCL_B"));
});

test("a target whose base class is out of sight still opens its source", () => {
  const graph = navGraph([
    app("ZCL_A", "client->nav_app_call( NEW zcl_b( ) )."),
    {
      fileName: "zcl_b.clas.abap",
      source: "CLASS zcl_b DEFINITION INHERITING FROM zcl_unseen.\nENDCLASS.",
    },
  ]);
  const node = graph.nodes.find((n) => n.className === "ZCL_B");
  assert.deepEqual(node, { className: "ZCL_B", isApp: false, fileName: "zcl_b.clas.abap" });
});
