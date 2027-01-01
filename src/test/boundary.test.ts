import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as path from "path";

/*
 * The `vscode` boundary, as a test.
 *
 * The rule (AGENTS.md): the logic lives in modules that do not import
 * `vscode`, the VS Code modules are plumbing. It is what makes the logic
 * testable at all - this suite bundles the `vscode`-free modules for plain
 * Node - and it used to be a paragraph in AGENTS.md listing some ninety
 * file names by hand. A list nobody runs drifts; a module that quietly
 * gains `import * as vscode` only failed later, as a module-not-found in
 * whichever test happened to reach it.
 *
 * So the list is here, and it is the SHORT side: the modules that MAY import
 * `vscode`. Everything else under `src/` may not - neither directly nor
 * through a module that does. Adding a VS Code module means adding its name
 * below, in the same change; that line in the diff is the review.
 */

const SRC = path.join(__dirname, "..", "src");

/** The plumbing: every module that imports `vscode` at runtime. Paths are
 *  relative to `src/`. `import type` does not count - it is erased. */
const MAY_IMPORT_VSCODE: readonly string[] = [
  "abapsources.ts",
  "activate.ts",
  "agentloopview.ts",
  "agentsetupview.ts",
  "appclasses.ts",
  "appsearch.ts",
  "apptemplatefile.ts",
  "appview.ts",
  "browsertoolsview.ts",
  "certprompt.ts",
  "chattoolsview.ts",
  "checktarget.ts",
  "classindexfeed.ts",
  "codelens.ts",
  "compatcheck.ts",
  "controlexplorer.ts",
  "convert.ts",
  "development.ts",
  "diagnostics.ts",
  "diagnosticsreport.ts",
  "exampleview.ts",
  "extension.ts",
  "findingsbar.ts",
  "findingsview.ts",
  "inlineview.ts",
  "language.ts",
  "launch.ts",
  "linterdriftview.ts",
  "localbackendview.ts",
  "localdebugview.ts",
  "logonprompt.ts",
  "mcp.ts",
  "mcpsystem.ts",
  "migratereport.ts",
  "mockfile.ts",
  "modelview.ts",
  "navview.ts",
  "oauthprompt.ts",
  "openlinkview.ts",
  "preview.ts",
  "propview.ts",
  "pushactivate.ts",
  "quickfix.ts",
  "rendergate.ts",
  "roundtripview.ts",
  "screenshot.ts",
  "selector.ts",
  "session.ts",
  "systemrelease.ts",
  "systems.ts",
  "testexplorer.ts",
  "ui5detect.ts",
  "unittests.ts",
  "viewcheck.ts",
  "viewcheckoptions.ts",
  "viewcheckrender.ts",
  "viewchecksweep.ts",
  "viewpreview.ts",
  "web/extension.ts",
  "webcheck.ts",
  "wizard.ts",
  "xmlpreview.ts",
];

/**
 * Plumbing without an import of its own: a module that never names `vscode`
 * but loads one that does, and so cannot be bundled for plain Node either.
 * Listed apart because it is the smell this test exists to show - the aim is
 * an empty list, and a new entry needs a reason next to it.
 */
const VSCODE_THROUGH_OTHERS: readonly string[] = [
  // the view check's caches, keyed by what `checktarget.ts` and
  // `diagnostics.ts` (both plumbing) resolve; it is their state, split off
  "viewcheckcaches.ts",
];

/** The module sources this test reads: `src/` and `src/web/`, without the
 *  tests, the vendored copies and the declaration files. */
function modules(): string[] {
  const found: string[] = [];
  for (const dir of ["", "web"]) {
    for (const name of fs.readdirSync(path.join(SRC, dir))) {
      if (name.endsWith(".ts") && !name.endsWith(".d.ts")) {
        found.push(dir ? `${dir}/${name}` : name);
      }
    }
  }
  return found.sort();
}

/** The specifiers a module loads at runtime: `import`/`export ... from`,
 *  a bare `import "x"`, and a literal `require("x")`. `import type` and
 *  `export type` are erased by the compiler and carry no dependency. */
export function runtimeImports(source: string): string[] {
  // comments out first: the headers here quote import statements
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const found: string[] = [];
  const statement = /^\s*(import|export)\s+(type\s+)?[^;'"]*?from\s+["']([^"']+)["']/gm;
  for (let m = statement.exec(code); m; m = statement.exec(code)) {
    if (!m[2]) {
      found.push(m[3]);
    }
  }
  for (const m of code.matchAll(/^\s*import\s+["']([^"']+)["']/gm)) {
    found.push(m[1]);
  }
  for (const m of code.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)/g)) {
    found.push(m[1]);
  }
  return found;
}

const sourceOf = (rel: string) => fs.readFileSync(path.join(SRC, rel), "utf8");

/** A relative specifier as a module of `modules()`, or undefined (a package,
 *  a data file, a vendored copy). */
function resolve(from: string, specifier: string, known: ReadonlySet<string>): string | undefined {
  if (!specifier.startsWith(".")) {
    return undefined;
  }
  const target = path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier));
  return known.has(`${target}.ts`) ? `${target}.ts` : undefined;
}

test("the import scanner sees runtime imports and skips erased ones", () => {
  const source = [
    'import * as vscode from "vscode";',
    'import type { A } from "./a";',
    'import { type B, c } from "./b";',
    'export { d } from "./d";',
    'export type { E } from "./e";',
    'import "./side";',
    'const lazy = require("./lazy");',
    '// import { no } from "./comment";',
    '/* import { no } from "./block"; */',
    "import {",
    "  f,",
    '} from "./multi";',
  ].join("\n");
  assert.deepEqual(runtimeImports(source).sort(), ["./b", "./d", "./lazy", "./multi", "./side", "vscode"]);
});

test("exactly the listed modules import vscode", () => {
  const listed = new Set(MAY_IMPORT_VSCODE);
  const importing = modules().filter((rel) => runtimeImports(sourceOf(rel)).includes("vscode"));
  for (const rel of importing) {
    assert.ok(
      listed.has(rel),
      `src/${rel} imports vscode and is not in MAY_IMPORT_VSCODE. If it is plumbing, add it there; ` +
        "if it holds logic, move the vscode part into a *view.ts beside it"
    );
  }
  for (const rel of MAY_IMPORT_VSCODE) {
    assert.ok(fs.existsSync(path.join(SRC, rel)), `MAY_IMPORT_VSCODE names src/${rel}, which does not exist`);
    assert.ok(importing.includes(rel), `src/${rel} no longer imports vscode - take it off MAY_IMPORT_VSCODE`);
  }
  assert.deepEqual([...MAY_IMPORT_VSCODE], [...MAY_IMPORT_VSCODE].sort(), "keep the list sorted");
});

test("no vscode-free module reaches vscode through another module", () => {
  const all = modules();
  const known = new Set(all);
  const plumbing = new Set([...MAY_IMPORT_VSCODE, ...VSCODE_THROUGH_OTHERS]);
  const edges = new Map<string, string[]>();
  for (const rel of all) {
    edges.set(
      rel,
      runtimeImports(sourceOf(rel))
        .map((specifier) => resolve(rel, specifier, known))
        .filter((target): target is string => target !== undefined)
    );
  }
  // a vscode-free module must not load a plumbing module, however deep
  for (const rel of all.filter((name) => !plumbing.has(name))) {
    const seen = new Set<string>([rel]);
    const queue: Array<{ at: string; via: string[] }> = [{ at: rel, via: [rel] }];
    for (let next = queue.shift(); next; next = queue.shift()) {
      for (const target of edges.get(next.at) ?? []) {
        assert.ok(
          !plumbing.has(target),
          `src/${rel} is vscode-free but loads vscode through ${[...next.via, target].join(" -> ")}`
        );
        if (!seen.has(target)) {
          seen.add(target);
          queue.push({ at: target, via: [...next.via, target] });
        }
      }
    }
  }
  // ...and the second list is exact: each entry loads plumbing, none imports vscode
  for (const rel of VSCODE_THROUGH_OTHERS) {
    assert.ok(!runtimeImports(sourceOf(rel)).includes("vscode"), `src/${rel} imports vscode itself - move it to MAY_IMPORT_VSCODE`);
    assert.ok(
      (edges.get(rel) ?? []).some((target) => plumbing.has(target)),
      `src/${rel} no longer loads a vscode module - take it off VSCODE_THROUGH_OTHERS`
    );
  }
  // the floor: a scanner that stopped matching would pass everything
  assert.ok(all.length - plumbing.size >= 90, "fewer than ninety vscode-free modules: the scan lost files");
  assert.ok([...edges.values()].some((targets) => targets.length >= 5), "the scan found no imports");
});

test("the entry bundle stays small: what activate.ts loads is vscode-free or listed, and never the main bundle's modules", () => {
  // `activate.ts` is parsed in every window that activates, the main bundle
  // only where the extension is needed. Whatever it imports lands in
  // dist/activate.js - an import of `extension.ts`, `session.ts` or a module
  // that pulls the linter would quietly make the entry the main bundle again.
  const ALLOWED = ["mainapi.ts", "mcp.ts", "relevance.ts"];
  const direct = runtimeImports(sourceOf("activate.ts")).filter((specifier) => specifier.startsWith("."));
  assert.deepEqual(direct.map((specifier) => `${specifier.slice(2)}.ts`).sort(), ["mcp.ts", "relevance.ts"]);
  for (const rel of ALLOWED) {
    assert.ok(fs.existsSync(path.join(SRC, rel)), rel);
  }
  const bundle = path.join(__dirname, "..", "dist", "activate.js");
  if (fs.existsSync(bundle)) {
    // 64 KB is generous for the unminified development build too
    assert.ok(fs.statSync(bundle).size < 64 * 1024, "dist/activate.js grew past 64 KB - something heavy is imported");
  }
});
