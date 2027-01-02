import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as path from "path";
import {
  DocumentFacts,
  isPlainXml,
  isRelevantDocument,
  isRelevantFileName,
  RETAINED_WEBVIEW_VIEWS,
  standInsOf,
  startDecision,
  WORKSPACE_PROBE_GLOB,
} from "../relevance";

/*
 * The entry's decision (`relevance.ts`): does this window get the main
 * bundle now, or does the extension sleep. What it does in a real host -
 * the stand-ins, the hand-over, the waking - is `src/test/desktop/suite.ts`.
 */

const ROOT = path.join(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));

const doc = (fileName: string, languageId: string, scheme = "file"): DocumentFacts => ({
  fileName,
  languageId,
  scheme,
});

test("relevance: the documents the extension works on", () => {
  assert.equal(isRelevantDocument(doc("/r/src/zcl_app.clas.abap", "abap")), true);
  // by name alone: no ABAP language extension, the document is plain text
  assert.equal(isRelevantDocument(doc("/r/src/zcl_app.clas.abap", "plaintext")), true);
  assert.equal(isRelevantDocument(doc("/r/src/zprog.prog.abap", "plaintext")), true);
  // by language alone: an untitled class
  assert.equal(isRelevantDocument(doc("Untitled-1", "abap", "untitled")), true);
  // from a system, whatever the ABAP remote filesystem calls it
  assert.equal(isRelevantDocument(doc("/DEV/Classes/ZCL_APP", "plaintext", "adt")), true);
  assert.equal(isRelevantDocument(doc("/r/webapp/Main.view.xml", "xml")), true);
  assert.equal(isRelevantDocument(doc("/r/webapp/Dialog.FRAGMENT.XML", "xml")), true);

  assert.equal(isRelevantDocument(doc("/r/pom.xml", "xml")), false);
  assert.equal(isRelevantDocument(doc("/r/README.md", "markdown")), false);
  assert.equal(isRelevantFileName("/r/view.xml"), false);
  assert.equal(isRelevantFileName("/r/abap.txt"), false);
});

test("relevance: plain XML is XML that is not a view", () => {
  assert.equal(isPlainXml(doc("/r/pom.xml", "xml")), true);
  assert.equal(isPlainXml(doc("/r/Main.view.xml", "xml")), false);
  assert.equal(isPlainXml(doc("/r/a.json", "json")), false);
});

test("start: a window with ABAP or a view in it loads at once", () => {
  for (const open of [
    [doc("/r/zcl_app.clas.abap", "abap")],
    [doc("/r/pom.xml", "xml"), doc("/r/Main.view.xml", "xml")],
    [doc("/r/pom.xml", "xml"), doc("/sys/ZCL_APP", "abap", "adt")],
  ]) {
    assert.equal(startDecision(open, ["file"]).decision, "load");
  }
});

test("start: without an XML document the trigger was something else - load, as always", () => {
  // a command, a view, a link, an MCP client, workspaceContains
  assert.equal(startDecision([], ["file"]).decision, "load");
  assert.equal(startDecision([], []).decision, "load");
  assert.equal(startDecision([doc("/r/README.md", "markdown")], ["file"]).decision, "load");
});

test("start: only plain XML open - sleep", () => {
  const open = [doc("/r/pom.xml", "xml"), doc("/r/README.md", "markdown")];
  assert.equal(startDecision(open, ["file"]).decision, "sleep");
  assert.equal(startDecision(open, ["vscode-remote"]).decision, "sleep");
  // no folder at all: nothing to search, and nothing of abap2UI5's to see
  assert.equal(startDecision(open, []).decision, "sleep");
});

test("start: a folder that cannot be searched cheaply loads rather than guesses", () => {
  const open = [doc("/r/pom.xml", "xml")];
  for (const scheme of ["adt", "vscode-vfs", "memfs"]) {
    const decision = startDecision(open, ["file", scheme]);
    assert.equal(decision.decision, "load", scheme);
    assert.match(decision.reason, new RegExp(scheme));
  }
});

test("the workspace probe asks what the manifest's workspaceContains events ask", () => {
  const events: string[] = manifest.activationEvents
    .filter((event: string) => event.startsWith("workspaceContains:"))
    .map((event: string) => event.slice("workspaceContains:".length));
  assert.ok(events.length > 0);
  const inGlob = /^\*\*\/\*\.\{(.+)\}$/.exec(WORKSPACE_PROBE_GLOB)?.[1].split(",") ?? [];
  assert.deepEqual(
    inGlob.map((suffix) => `**/*.${suffix}`).sort(),
    [...events].sort(),
    "a workspaceContains event and the sleeping extension's own search disagree"
  );
});

test("the stand-ins are read off the real manifest - every contribution that needs one", () => {
  const standIns = standInsOf(manifest);
  assert.equal(standIns.commands.length, manifest.contributes.commands.length);
  assert.ok(standIns.commands.includes("abap2ui5.run"));
  const views = Object.values(manifest.contributes.views).flat() as Array<{ id: string; type?: string }>;
  assert.deepEqual(
    [...standIns.treeViews, ...standIns.webviewViews].sort(),
    views.map((view) => view.id).sort()
  );
  assert.ok(standIns.webviewViews.includes("abap2ui5.preview"));
  assert.ok(standIns.treeViews.includes("abap2ui5.apps"));
  assert.deepEqual(standIns.debugTypes, manifest.contributes.debuggers.map((d: { type: string }) => d.type));
  assert.deepEqual(
    standIns.languageModelTools,
    manifest.contributes.languageModelTools.map((t: { name: string }) => t.name)
  );
  // the option a stand-in registers with names a view the manifest has
  for (const id of RETAINED_WEBVIEW_VIEWS) {
    assert.ok(standIns.webviewViews.includes(id), id);
  }
});

test("the stand-ins of a manifest without contributions are empty, not an exception", () => {
  for (const odd of [undefined, null, {}, { contributes: {} }, { contributes: { commands: [{}] } }]) {
    const standIns = standInsOf(odd);
    assert.deepEqual(standIns.commands, []);
    assert.deepEqual(standIns.treeViews, []);
  }
});

test("the manifest starts the entry, and the entry reaches the main bundle by name", () => {
  assert.equal(manifest.main, "./dist/activate.js");
  const entry = fs.readFileSync(path.join(ROOT, "src", "activate.ts"), "utf8");
  // through createRequire, so the bundler leaves a second file to be read on demand
  assert.match(entry, /createRequire\(__filename\)\("\.\/extension\.js"\)/);
  // every contribution kind a sleeping extension must answer for is either
  // a stand-in or the MCP provider the entry registers for real
  const STAND_IN = new Set(["commands", "views", "debuggers", "languageModelTools"]);
  const DECLARATIVE = new Set([
    "menus", "keybindings", "viewsContainers", "configuration", "languages", "snippets",
    "breakpoints", "jsonValidation", "walkthroughs", "submenus", "viewsWelcome",
  ]);
  for (const key of Object.keys(manifest.contributes)) {
    assert.ok(
      STAND_IN.has(key) || DECLARATIVE.has(key) || key === "mcpServerDefinitionProviders",
      `contributes.${key} is new: decide in relevance.ts/activate.ts what a sleeping extension owes it`
    );
  }
});
