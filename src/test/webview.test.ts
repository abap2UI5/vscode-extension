import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createNonce,
  navMapHtml,
  previewHtml,
  propertyEditorHtml,
  scriptJson,
  viewPreviewHtml,
  welcomeHtml,
} from "../webview";

const BASE = { nonce: "n0nce", hasLaunchUrl: true } as const;

test("the nonce is base64url from the crypto RNG, web-safe", () => {
  // Web Crypto, not node's "crypto" module - the web bundle does not shim the
  // latter, so this shape (24 bytes -> 32 base64url chars, no padding) is
  // what both hosts produce.
  const nonce = createNonce();
  assert.match(nonce, /^[A-Za-z0-9_-]{32}$/);
  assert.notEqual(nonce, createNonce());
});

test("the preview carries the runtime-error badge, reset on every load", () => {
  const html = previewHtml({
    frameUrl: "http://127.0.0.1:1234/sap/bc/z2ui5?app_start=ZCL_X",
    externalUrl: "https://host:44300/sap/bc/z2ui5?app_start=ZCL_X",
    className: "ZCL_X",
    theme: "",
    language: "",
    modelRoots: ["MT_ITEMS"],
    nonce: "n0nce",
  });
  assert.ok(html.includes('id="errors"'));
  // The roundtrip badge and the traffic log behind it.
  assert.ok(html.includes('id="rt"'));
  assert.ok(html.includes("showTraffic"));
  // Stateful reload: the pin, the capture command and the restore.
  assert.ok(html.includes('id="pin"'));
  assert.ok(html.includes("model-restore"));
  assert.ok(html.includes("'restore'"));
  assert.ok(html.includes('["MT_ITEMS"]'));
  // The screenshot button relays to the host command.
  assert.ok(html.includes('id="shot"'));
  assert.ok(html.includes("screenshot"));
  // The relay: the marked iframe messages reach the host as runtimeError.
  assert.ok(html.includes("__abap2ui5Runtime"));
  assert.ok(html.includes("runtimeError"));
  // A reload starts a clean count.
  assert.ok(html.includes("setErrorCount(0)"));
  // Inspect and model talk INTO the iframe and relay the answers out.
  assert.ok(html.includes('id="inspect"'));
  assert.ok(html.includes('id="model"'));
  assert.ok(html.includes("__abap2ui5Cmd"));
  assert.ok(html.includes("inspected"));
  assert.ok(html.includes("appModel"));
});

test("script interpolations cannot end the script element", () => {
  // JSON.stringify leaves `<` alone, so a value containing `</script>` would
  // close the nonce'd script and put markup behind it
  assert.equal(scriptJson("</script><script>x"), '"\\u003c/script>\\u003cscript>x"');
  const html = previewHtml({
    frameUrl: "http://127.0.0.1:1234/x?q=</script><script>alert(1)</script>",
    externalUrl: "https://host:44300/sap/bc/z2ui5?app_start=ZCL_X",
    className: "ZCL_X",
    theme: "",
    language: "",
    modelRoots: ["</script>"],
    nonce: "n0nce",
  });
  assert.ok(!html.includes("<script>alert"));
  assert.ok(!html.includes('["</script>"]'));
});

test("commands and the restored model go only to the page the preview loaded", () => {
  const html = previewHtml({
    frameUrl: "http://127.0.0.1:1234/sap/bc/z2ui5?app_start=ZCL_X",
    externalUrl: "https://host:44300/sap/bc/z2ui5?app_start=ZCL_X",
    className: "ZCL_X",
    theme: "",
    language: "",
    modelRoots: [],
    nonce: "n0nce",
  });
  assert.ok(html.includes("frameOrigin()"));
  assert.ok(
    !html.includes("contentWindow.postMessage(message, '*')"),
    "app commands are posted with a wildcard target again"
  );
});

test("an unknown stored theme still shows as the selected value", () => {
  const html = previewHtml({
    frameUrl: "http://127.0.0.1:1234/sap/bc/z2ui5?app_start=ZCL_X",
    externalUrl: "https://host:44300/sap/bc/z2ui5?app_start=ZCL_X",
    className: "ZCL_X",
    theme: "custom_house_theme",
    language: "",
    modelRoots: [],
    nonce: "n0nce",
  });
  assert.ok(html.includes('<option value="custom_house_theme" selected>'));
});

test("themes and languages the host merged in reach their pickers", () => {
  // the previewThemes/previewLanguages settings arrive as the optional
  // entry lists - the built-in lists alone would silently drop them
  const html = previewHtml({
    frameUrl: "http://127.0.0.1:1234/sap/bc/z2ui5?app_start=ZCL_X",
    externalUrl: "https://host:44300/sap/bc/z2ui5?app_start=ZCL_X",
    className: "ZCL_X",
    theme: "",
    language: "",
    modelRoots: [],
    themes: [
      ["", "System theme"],
      ["z_house_theme", "House Theme"],
    ],
    languages: [
      ["", "Logon language"],
      ["CS", "Czech"],
    ],
    nonce: "n0nce",
  });
  assert.ok(html.includes('<option value="z_house_theme">House Theme</option>'));
  assert.ok(html.includes('<option value="CS">Czech</option>'));
});

test("the stale badge offers the activation, and the give-up toast is forced", () => {
  const html = previewHtml({
    frameUrl: "http://127.0.0.1:1234/sap/bc/z2ui5?app_start=ZCL_X",
    externalUrl: "https://host:44300/sap/bc/z2ui5?app_start=ZCL_X",
    className: "ZCL_X",
    theme: "",
    language: "",
    modelRoots: [],
    nonce: "n0nce",
  });
  assert.ok(html.includes('id="act"'));
  assert.ok(html.includes("abap2ui5.activate"));
  assert.ok(html.includes("msg.force"));
});

test("the activate badge does not promise Ctrl+F3 outside ADT documents", () => {
  const html = previewHtml({
    frameUrl: "http://127.0.0.1:1234/sap/bc/z2ui5?app_start=ZCL_X",
    externalUrl: "https://host:44300/sap/bc/z2ui5?app_start=ZCL_X",
    className: "ZCL_X",
    theme: "",
    language: "",
    modelRoots: [],
    nonce: "n0nce",
  });
  // the keybinding exists for `resourceScheme == adt` only
  assert.ok(html.includes("Ctrl+F3 in an ADT document"));
  assert.ok(!html.includes("reload (Ctrl+F3)"));
});

test("applyModel is answered in every branch, and the pickers can be rebuilt", () => {
  const html = previewHtml({
    frameUrl: "http://127.0.0.1:1234/sap/bc/z2ui5?app_start=ZCL_X",
    externalUrl: "https://host:44300/sap/bc/z2ui5?app_start=ZCL_X",
    className: "ZCL_X",
    theme: "",
    language: "",
    modelRoots: ["MT_ITEMS"],
    nonce: "n0nce",
  });
  // the host shows "applied" only on the ok reply - one answer per outcome
  const replies = html.match(/type: 'modelApplied', ok: (true|false)/g) ?? [];
  assert.equal(replies.filter((r) => r.endsWith("false")).length, 2);
  assert.equal(replies.filter((r) => r.endsWith("true")).length, 1);
  // a changed previewThemes / previewLanguages setting reaches the <select>s
  assert.ok(html.includes("msg.type === 'pickers'"));
  assert.ok(html.includes("fillSelect(themeEl, msg.themes, msg.theme)"));
  assert.ok(html.includes("fillSelect(languageEl, msg.languages, msg.language)"));
});

test("a host's dumpModel is answered to the host, the button's dump is not marked", () => {
  const html = previewHtml({
    frameUrl: "http://127.0.0.1:1234/sap/bc/z2ui5?app_start=ZCL_X",
    externalUrl: "https://host:44300/sap/bc/z2ui5?app_start=ZCL_X",
    className: "ZCL_X",
    theme: "",
    language: "",
    modelRoots: [],
    nonce: "n0nce",
  });
  // the host's message, handled after the "fromApp" refusal
  const at = html.indexOf("msg.type === 'dumpModel'");
  assert.ok(at > 0, "the dumpModel message is not handled");
  assert.ok(html.lastIndexOf("if (fromApp) { return; }", at) > 0);
  const branch = html.slice(at, html.indexOf("msg.type === 'applyModel'", at));
  // no app loaded: answered at once, marked for the host
  assert.ok(branch.includes("forHost: true, text: '', error: 'no app is loaded yet'"));
  // otherwise the { } button's own command, with the answer marked
  assert.ok(branch.includes("modelForHost = true;"));
  assert.ok(branch.includes("__abap2ui5Cmd: 'model'"));
  // the app's answer carries the mark once, and a click on the button clears it
  assert.ok(html.includes("forHost: forHost,"));
  assert.match(html, /addEventListener\('click', \(\) => \{\s*modelForHost = false;/);
});

test("the screenshot message names the device the preview shows", () => {
  const html = previewHtml({
    frameUrl: "http://127.0.0.1:1234/sap/bc/z2ui5?app_start=ZCL_X",
    externalUrl: "https://host:44300/sap/bc/z2ui5?app_start=ZCL_X",
    className: "ZCL_X",
    theme: "",
    language: "",
    modelRoots: [],
    nonce: "n0nce",
  });
  assert.ok(html.includes("type: 'screenshot', device: stage.dataset.device"));
});

test("the slow-load hint offers the connection check", () => {
  // The wall a wrong launch URL puts up is a frame that never loads - the
  // overlay that notices it is exactly where the diagnosis belongs.
  const html = previewHtml({
    frameUrl: "http://127.0.0.1:1234/sap/bc/z2ui5?app_start=ZCL_X",
    externalUrl: "https://host:44300/sap/bc/z2ui5?app_start=ZCL_X",
    className: "ZCL_X",
    theme: "",
    language: "",
    modelRoots: [],
    nonce: "n0nce",
  });
  assert.ok(html.includes('id="hint-check"'));
  assert.ok(html.includes("abap2ui5.checkConnection"));
});

test("in panel mode the empty state promises the app right here", () => {
  const html = welcomeHtml({ ...BASE, openMode: "panel" });
  assert.ok(html.includes("Your app runs here"));
  assert.ok(html.includes("the app opens here"));
  // Nothing to move: the panel is already where F9 opens.
  assert.ok(!html.includes("abap2ui5.previewInPanel"));
});

test("in tab mode it says where the app really opens, and offers the move", () => {
  const html = welcomeHtml({ ...BASE, openMode: "tab" });
  assert.ok(html.includes("F9 opens your app in an editor tab"));
  assert.ok(html.includes("abap2ui5.previewInPanel"));
});

test("external mode names the browser, not a tab", () => {
  const html = welcomeHtml({ ...BASE, openMode: "external" });
  assert.ok(html.includes("F9 opens your app in your browser"));
  assert.ok(html.includes("abap2ui5.previewInPanel"));
});

test("a running app replaces the first-run steps with where it is", () => {
  const html = welcomeHtml({
    ...BASE,
    openMode: "tab",
    runningClass: "ZCL_MY_APP",
  });
  assert.ok(html.includes("ZCL_MY_APP"));
  assert.ok(html.includes("is running in an editor tab"));
  assert.ok(html.includes("abap2ui5.revealApp"));
  // The steps are for starting an app - one is already running.
  assert.ok(!html.includes("<ol>"));
});

test("without a launch URL the first step is still the launch URL", () => {
  const html = welcomeHtml({ ...BASE, hasLaunchUrl: false, openMode: "tab" });
  assert.ok(html.includes("abap2ui5.setLaunchUrl"));
  assert.ok(!html.includes("abap2ui5.selectSystem"));
});

test("the last launched app is one click away on the welcome screen", () => {
  const html = welcomeHtml({ ...BASE, openMode: "tab", recentApp: "ZCL_LAST" });
  assert.ok(html.includes('data-run="ZCL_LAST"'));
  assert.ok(html.includes("Run ZCL_LAST"));
  assert.ok(html.includes("runRecent"));
});

test("the relaunch offer needs a launch URL and steps aside for a running app", () => {
  const noUrl = welcomeHtml({
    ...BASE,
    hasLaunchUrl: false,
    openMode: "tab",
    recentApp: "ZCL_LAST",
  });
  assert.ok(!noUrl.includes("data-run="));
  const running = welcomeHtml({
    ...BASE,
    openMode: "tab",
    runningClass: "ZCL_MY_APP",
    recentApp: "ZCL_LAST",
  });
  assert.ok(!running.includes("data-run="));
});

test("the recent app's name is escaped, not injected", () => {
  const html = welcomeHtml({
    ...BASE,
    openMode: "tab",
    recentApp: '"><img src=x onerror=alert(1)>',
  });
  assert.ok(!html.includes("<img"));
  assert.ok(html.includes("&lt;img"));
});

test("the class name is escaped, not injected", () => {
  const html = welcomeHtml({
    ...BASE,
    openMode: "tab",
    runningClass: "<img src=x onerror=alert(1)>",
  });
  assert.ok(!html.includes("<img"));
  assert.ok(html.includes("&lt;img"));
});

// ---------------------------------------------------------------------------
// The systemless view preview
// ---------------------------------------------------------------------------

const SHOT = {
  nonce: "n0nce",
  cspSource: "vscode-resource:",
  title: "ZCL_MY_APP",
  theme: "sap_horizon",
  viewport: "1280x900",
  data: "model derived from the class",
} as const;

test("the preview shows the picture it was given, and what it is of", () => {
  const html = viewPreviewHtml({
    ...SHOT,
    shots: [{ uri: "vscode-resource://tmp/view.png?v=1", label: "view.png" }],
    errors: [],
  });
  assert.ok(html.includes("vscode-resource://tmp/view.png?v=1"));
  assert.ok(html.includes("ZCL_MY_APP"));
  assert.ok(html.includes("sap_horizon"));
  assert.ok(html.includes("1280x900"));
  // images only, and only from the webview's own source
  assert.ok(html.includes("img-src vscode-resource:"));
  assert.ok(!html.includes("<script"));
});

test("render errors are shown WITH the picture, never instead of it", () => {
  const html = viewPreviewHtml({
    ...SHOT,
    shots: [{ uri: "u", label: "view.png" }],
    errors: ["CREATE: Cannot add direct child without default aggregation"],
  });
  assert.ok(html.includes("1 render error"));
  assert.ok(html.includes("Cannot add direct child"));
  assert.ok(html.includes('src="u"'));
});

test("no picture: the panel says why in one sentence", () => {
  const html = viewPreviewHtml({
    ...SHOT,
    shots: [],
    errors: [],
    problem: "The installed render gate does not know --screenshot yet.",
  });
  assert.ok(html.includes("does not know --screenshot yet"));
  assert.ok(!html.includes("<img"));
});

test("a class name from the buffer is escaped, not injected", () => {
  const html = viewPreviewHtml({
    ...SHOT,
    title: "<img src=x onerror=alert(1)>",
    shots: [],
    errors: ["<script>alert(1)</script>"],
  });
  assert.ok(!html.includes("<img src=x"));
  assert.ok(!html.includes("<script>alert"));
  assert.ok(html.includes("&lt;img"));
});

test("the caption says which data the picture shows", () => {
  // an empty table is a correct rendering of a model with no rows - without
  // this line it is indistinguishable from a broken binding
  const derived = viewPreviewHtml({ ...SHOT, shots: [], errors: [] });
  assert.ok(derived.includes("model derived from the class"));
  const mocked = viewPreviewHtml({
    ...SHOT,
    data: "zcl_travel.mock.json",
    shots: [{ uri: "u", label: "1280x900" }],
    errors: [],
  });
  assert.ok(mocked.includes("zcl_travel.mock.json"));
});

test("a first render with no picture yet says it is working", () => {
  // the very first run downloads nothing but still launches a browser -
  // an empty panel with no explanation reads as broken
  const html = viewPreviewHtml({ ...SHOT, shots: [], errors: [], busy: true });
  assert.ok(html.includes("Rendering the view in headless Chromium"));
  // once a (stale) picture exists it stays up instead of the loading line
  const rerender = viewPreviewHtml({
    ...SHOT,
    shots: [{ uri: "u", label: "1280x900" }],
    errors: [],
    busy: true,
  });
  assert.ok(!rerender.includes("Rendering the view in headless Chromium"));
});

test("several pictures are laid out to be seen at once", () => {
  // a device matrix and a before/after comparison are both about comparing,
  // and stacked they would be a scroll apart
  const html = viewPreviewHtml({
    ...SHOT,
    viewport: "390x844,1280x900",
    shots: [
      { uri: "a", label: "390x844" },
      { uri: "b", label: "1280x900" },
    ],
    errors: [],
  });
  assert.ok(html.includes('class="shots'));
  assert.ok(html.includes("390x844") && html.includes("1280x900"));
});

// ---------------------------------------------------------------------------
// UI5 frame protection - the wire format is two strings, not JSON
// ---------------------------------------------------------------------------

test("the preview answers UI5 frame protection in the format UI5 reads", () => {
  const html = previewHtml({
    frameUrl: "http://127.0.0.1:1234/sap/bc/z2ui5?app_start=ZCL_X",
    externalUrl: "https://host:44300/sap/bc/z2ui5?app_start=ZCL_X",
    className: "ZCL_X",
    theme: "",
    language: "",
    modelRoots: [],
    nonce: "n0nce",
  });

  // sap/ui/security/FrameOptions drops anything that is not a string
  // containing "SAPFrameProtection*" before it looks at it:
  //   typeof sData !== "string" || sData.indexOf("SAPFrameProtection*") === -1
  // so these two literals ARE the protocol.
  assert.ok(html.includes("SAPFrameProtection*require-origin"));
  assert.ok(html.includes("SAPFrameProtection*parent-unlocked"));

  // parent-origin only proves the parent is alive; it leaves the frame
  // blocked. A preview that embeds a url it built itself means unlocked.
  assert.ok(!html.includes("SAPFrameProtection*parent-origin"));

  // The regression this replaces: an invented JSON envelope. UI5 never sends
  // it and never reads it, so the app waited out its ten seconds and blocked
  // every click.
  assert.ok(!html.includes("sentinel"));
});

test("the preview refuses the host's own protocol from the app frame", () => {
  /*
   * The embedded app is not confined to the SAP system - it can link
   * anywhere, and any page in the iframe may postMessage to its parent. If
   * the listener took a 'load' from it, the toolbar would show a trusted
   * class name and system URL around an untrusted page, and the reload
   * button would reload THAT.
   *
   * event.source is the discriminator that cannot be forged, so it has to
   * stay in the emitted script.
   */
  const html = previewHtml({
    frameUrl: "http://127.0.0.1:1234/sap/bc/z2ui5?app_start=ZCL_X",
    externalUrl: "https://host:44300/sap/bc/z2ui5?app_start=ZCL_X",
    className: "ZCL_X",
    theme: "",
    language: "",
    modelRoots: [],
    nonce: "n0nce",
  });
  assert.ok(
    html.includes("event.source === frame.contentWindow"),
    "the provenance check is gone - the app frame can spoof the toolbar"
  );
  assert.ok(
    html.includes("if (fromApp) { return; }"),
    "the host-only branch is no longer gated on provenance"
  );
  // and the runtime marker is only honoured from the frame
  assert.ok(
    html.includes("fromApp ? msg.__abap2ui5Runtime : undefined"),
    "runtime messages are accepted from senders other than the app frame"
  );
});

test("the nav map wires clicks on nodes and on edges", () => {
  const html = navMapHtml({
    nonce: "n0nce",
    svg:
      '<svg><path class="edge" data-file="zcl_home.clas.abap" data-offset="42"/>' +
      '<g class="node" data-file="zcl_home.clas.abap"><rect/></g></svg>',
    appCount: 2,
    edgeCount: 1,
  });
  // nodes open the class, edges jump to the nav_app_call's offset
  assert.ok(html.includes(".node[data-file]"));
  assert.ok(html.includes(".edge[data-file] { cursor: pointer; pointer-events: stroke; }"));
  assert.ok(html.includes("offset: Number(edge.dataset.offset)"));
  // both handlers post the same 'open' message shape the host reads
  assert.ok(html.includes("{ type: 'open', file: node.dataset.file }"));
  assert.ok(html.includes("type: 'open'"));
  // the map's own refresh button posts the message navview.ts re-renders on
  assert.ok(html.includes('<button id="refresh">Refresh</button>'));
  assert.ok(html.includes("{ type: 'refresh' }"));
  // a full scan carries no cap note
  assert.ok(!html.includes("stopped at its file cap"));
});

test("a capped scan says the map may be incomplete", () => {
  const html = navMapHtml({
    nonce: "n0nce",
    svg: "<svg></svg>",
    appCount: 2,
    edgeCount: 1,
    truncated: true,
  });
  assert.ok(
    html.includes("The scan stopped at its file cap - apps beyond it may be missing.")
  );
});

test("an applied model document goes into the app through the restore path", () => {
  const html = previewHtml({
    frameUrl: "http://127.0.0.1:1234/sap/bc/z2ui5?app_start=ZCL_X",
    externalUrl: "https://host:44300/sap/bc/z2ui5?app_start=ZCL_X",
    className: "ZCL_X",
    theme: "",
    language: "",
    modelRoots: ["MT_ITEMS"],
    nonce: "n0nce",
  });
  // the host's message, handled after the "fromApp" refusal - the app frame
  // must not be able to push a model into itself through the preview
  const at = html.indexOf("msg.type === 'applyModel'");
  assert.ok(at > 0, "the applyModel message is not handled");
  assert.ok(html.lastIndexOf("if (fromApp) { return; }", at) > 0);
  // filtered to the class's roots once more, then the hook's restore command
  const branch = html.slice(at, at + 1400);
  assert.ok(branch.includes("filteredRestore("));
  assert.ok(branch.includes("__abap2ui5Cmd: 'restore'"));
  // and the host hears whether it went in
  assert.ok(branch.includes("type: 'modelApplied', ok: true"));
});

test("live pictures use a nonce, escape control labels and identify the source version", () => {
  const html = viewPreviewHtml({
    ...SHOT, live: true, version: 42, errors: [],
    shots: [{ uri: "view.png", label: "phone", boxes: [
      { x: 0, y: 0, w: 1, h: 1, label: "</title><script>unexpected", start: 5, end: 15 },
    ] }],
  });
  assert.match(html, /script nonce="n0nce"/);
  assert.match(html, /data-start="5"/);
  assert.match(html, /version: 42/);
  assert.ok(!html.includes("<script>unexpected"));
});

// ---------------------------------------------------------------------------
// the panels' page scripts, run against just enough of a document
// ---------------------------------------------------------------------------

type Listener = (event: unknown) => void;

class FakeElement {
  textContent = "";
  focused = 0;
  attributes: Record<string, string> = {};
  listeners: Record<string, Listener> = {};
  constructor(
    readonly tagName = "DIV",
    readonly dataset: Record<string, string> = {},
    readonly id = ""
  ) {}
  get innerHTML(): string {
    return this.textContent;
  }
  set innerHTML(html: string) {
    this.textContent = html;
  }
  addEventListener(type: string, run: Listener): void {
    this.listeners[type] = run;
  }
  setAttribute(name: string, value: string): void {
    this.attributes[name] = value;
  }
  querySelectorAll(): FakeElement[] {
    return [];
  }
  querySelector(_selector: string): FakeElement | null {
    return null;
  }
  contains(): boolean {
    return true;
  }
  focus(): void {
    this.focused++;
  }
}

/** Runs a page's inline script; `doc` is what its `document` answers. */
function runPage(html: string, doc: Record<string, unknown>, api: Record<string, unknown> = {}) {
  const script = /<script nonce="n0nce">([\s\S]*)<\/script>/.exec(html)![1];
  const posted: unknown[] = [];
  const timers: Array<() => void> = [];
  const listeners: Record<string, Listener> = {};
  new Function("document", "window", "acquireVsCodeApi", "setTimeout", "CSS", script)(
    Object.assign(doc, { createElement: () => new FakeElement() }),
    { addEventListener: (type: string, run: Listener) => (listeners[type] = run) },
    () => ({ postMessage: (message: unknown) => posted.push(message), ...api }),
    (run: () => void) => timers.push(run),
    { escape: (text: string) => text }
  );
  return { posted, listeners, runTimers: () => timers.splice(0).forEach((run) => run()) };
}

const inputWith = (value: string) => ({
  data: {
    type: "control",
    tokenStart: 7,
    label: "Input",
    control: "sap.m.Input",
    canAppend: false,
    rows: [{ name: "value", value, literal: true, accepts: "any" }],
  },
});

function propertyPage() {
  const root = new FakeElement();
  const title = new FakeElement("SPAN", {}, "title");
  const doc = {
    activeElement: null as FakeElement | null,
    hasFocus: () => true,
    getElementById: (id: string) => ({ root, title })[id] ?? null,
  };
  return { root, title, doc, ...runPage(propertyEditorHtml("n0nce"), doc) };
}

test("a form queued during an edit never replaces the newer one", () => {
  const page = propertyPage();
  page.doc.activeElement = new FakeElement("INPUT", { name: "value" });
  page.listeners.message(inputWith("older")); // arrives mid-edit: queued
  // Tab onto a button: the change is posted, and its answer is here before
  // the queue is looked at
  page.doc.activeElement = new FakeElement("BUTTON", { bind: "value" });
  page.listeners.focusout({});
  page.listeners.message(inputWith("newer"));
  page.runTimers();
  assert.match(page.root.innerHTML, /value="newer"/);
});

test("a re-rendered property form gives the focus back to the same field", () => {
  const page = propertyPage();
  const again = new FakeElement("BUTTON");
  const asked: string[] = [];
  page.root.querySelector = (selector: string) => {
    asked.push(selector);
    return again;
  };
  page.doc.activeElement = new FakeElement("BUTTON", { remove: "value" });
  page.listeners.message(inputWith("a"));
  assert.deepEqual(asked, ['[data-remove="value"]']);
  assert.equal(again.focused, 1);
  // the cursor moving in the editor re-renders the form too - the focus
  // stays in the editor then
  page.doc.hasFocus = () => false;
  page.listeners.message(inputWith("b"));
  assert.equal(again.focused, 1);
});

test("the property form's glyph buttons have names, its title takes the keyboard", () => {
  const page = propertyPage();
  page.listeners.message(inputWith("a"));
  assert.match(page.root.innerHTML, /aria-label="Bind value" aria-expanded="false"/);
  assert.match(page.root.innerHTML, /aria-label="Remove value"/);
  page.title.listeners.keydown({ key: "Enter", preventDefault() {} });
  assert.deepEqual(page.posted, [{ type: "reveal", tokenStart: 7 }]);
});

test("the nav map's nodes and arrows take the keyboard", () => {
  const node = new FakeElement("g", { file: "zcl_home.clas.abap" });
  const edge = new FakeElement("path", { file: "zcl_home.clas.abap", offset: "42" });
  const page = runPage(navMapHtml({ nonce: "n0nce", svg: "<svg></svg>", appCount: 2, edgeCount: 1 }), {
    querySelectorAll: (selector: string) => (selector.startsWith(".node") ? [node] : [edge]),
    getElementById: () => null,
  });
  for (const shape of [node, edge]) {
    assert.deepEqual(shape.attributes, { tabindex: "0", role: "button" });
  }
  let prevented = 0;
  const press = (key: string) => ({ key, preventDefault: () => prevented++ });
  node.listeners.keydown(press("Tab"));
  node.listeners.keydown(press("Enter"));
  edge.listeners.keydown(press(" "));
  assert.equal(prevented, 2);
  assert.deepEqual(page.posted, [
    { type: "open", file: "zcl_home.clas.abap" },
    { type: "open", file: "zcl_home.clas.abap", offset: 42 },
  ]);
});

test("every page's inline script parses", () => {
  // the scripts are text in a template literal: neither tsc nor eslint reads
  // them, and one lost backslash leaves a page with no script at all
  const nonce = "n0nce";
  const pages = {
    preview: previewHtml({
      frameUrl: "http://127.0.0.1:1/x",
      externalUrl: "https://host/x",
      className: "ZCL_APP",
      theme: "",
      language: "",
      modelRoots: ["MV"],
      reason: "the app's \"reason\"",
      nonce,
    }),
    properties: propertyEditorHtml(nonce),
    navMap: navMapHtml({ nonce, svg: "<svg></svg>", appCount: 1, edgeCount: 0 }),
    viewPreview: viewPreviewHtml({
      nonce, cspSource: "x", title: "t", shots: [], live: true, theme: "", viewport: "", data: "", errors: [],
    }),
    welcome: welcomeHtml({ ...BASE, openMode: "tab" }),
  };
  for (const [name, html] of Object.entries(pages)) {
    const scripts = [...html.matchAll(/<script nonce="n0nce">([\s\S]*?)<\/script>/g)];
    assert.ok(scripts.length, `${name} has a script`);
    for (const [, script] of scripts) {
      assert.doesNotThrow(() => new Function(script), `${name}: the script does not parse`);
    }
  }
});

test("the pinned model survives a second reload while the first is still loading", () => {
  const sent: Array<Record<string, unknown>> = [];
  const make = () =>
    Object.assign(new FakeElement(), {
      classList: { add() {}, remove() {}, toggle() {} },
      contentWindow: { postMessage: (message: Record<string, unknown>) => sent.push(message) },
    });
  const byId: Record<string, ReturnType<typeof make>> = {};
  const frame = () => byId.app;
  const page = runPage(
    previewHtml({
      frameUrl: "http://127.0.0.1:1/x",
      externalUrl: "https://host/x",
      className: "ZCL_APP",
      theme: "",
      language: "",
      modelRoots: ["MV"],
      nonce: "n0nce",
    }),
    { body: make(), querySelectorAll: () => [], getElementById: (id: string) => (byId[id] ??= make()) },
    { getState: () => ({ pin: true }), setState() {} }
  );
  const load = { data: { type: "load", className: "ZCL_APP", frameUrl: "http://127.0.0.1:1/x", externalUrl: "https://host/x" } };
  byId.name.textContent = "ZCL_APP";
  frame().listeners.load({});
  page.listeners.message(load); // the pin asks the running page for its model
  page.listeners.message({
    source: frame().contentWindow,
    data: { __abap2ui5Runtime: "model-restore", text: JSON.stringify({ MV: 5, INTERNAL: 1 }) },
  });
  page.listeners.message(load); // again, before the fresh page is there
  frame().listeners.load({});
  assert.deepEqual(sent.at(-1), { __abap2ui5Cmd: "restore", data: { MV: 5 } });
});
