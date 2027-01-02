import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as path from "path";

/*
 * The module table (docs/dev/modules.md), held to the tree.
 *
 * "Every new module gets a row" was a convention, kept by hand through some
 * hundred and eighty rows. It held - and a convention that holds only while
 * everybody remembers it is one file away from not holding. Both directions
 * are decidable, so both are decided here.
 */

const ROOT = path.join(__dirname, "..");
const TABLE = fs.readFileSync(path.join(ROOT, "docs", "dev", "modules.md"), "utf8");

/** The paths each row names: the code spans of its first cell. */
function rowPaths(): string[] {
  const paths: string[] = [];
  for (const line of TABLE.split(/\r?\n/)) {
    if (!line.startsWith("| `")) {
      continue;
    }
    const cell = line.split("|")[1] ?? "";
    for (const m of cell.matchAll(/`([^`]+)`/g)) {
      paths.push(m[1]);
    }
  }
  return paths;
}

test("every module directly under src/ has a row in docs/dev/modules.md", () => {
  const rows = new Set(rowPaths());
  const modules = fs
    .readdirSync(path.join(ROOT, "src"))
    .filter((name) => /\.(ts|cjs|mjs)$/.test(name) && !name.endsWith(".d.ts"));
  assert.ok(modules.length >= 150, "src/ lost most of its modules - the listing is wrong");
  for (const name of modules) {
    assert.ok(
      rows.has(`src/${name}`),
      `src/${name} has no row in docs/dev/modules.md - add one line saying what the module is for`
    );
  }
});

test("every row of the table names something that exists", () => {
  const paths = rowPaths();
  assert.ok(paths.length >= 150, "the table lost its rows - the parser no longer matches it");
  for (const named of paths) {
    if (named.includes("*")) {
      // a pattern row (`bump-*.yml`): its directory has to exist
      const dir = named.slice(0, named.lastIndexOf("/"));
      assert.ok(fs.existsSync(path.join(ROOT, dir)), `the row \`${named}\` is in a directory that does not exist`);
      continue;
    }
    assert.ok(
      fs.existsSync(path.join(ROOT, named.replace(/\/$/, ""))),
      `docs/dev/modules.md has a row for \`${named}\`, which does not exist - remove or rename the row`
    );
  }
});
