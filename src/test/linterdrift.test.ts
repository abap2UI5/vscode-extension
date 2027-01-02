import { test } from "node:test";
import assert from "node:assert/strict";
import {
  declaredSpec,
  differs,
  driftKey,
  driftToShow,
  driftMessage,
  driftOf,
  installedVersion,
  projectLinters,
  satisfies,
  workflowSpecs,
} from "../linterdrift";

/*
 * Does the project's CI judge with the linter the editor bundles? The cases
 * are the ones that happened: a template pinned two minor releases behind,
 * a range that excluded the current linter, a workflow pinned to an old npx
 * spec - and the ones that must stay quiet.
 */

const BUNDLED = "0.13.2";

test("satisfies: the shapes a linter dependency is written in", () => {
  const cases: Array<[string, boolean]> = [
    ["^0.13.0", true],
    ["^0.11.3", false],
    ["^0.13.3", false],
    ["~0.13.1", true],
    ["~0.12.0", false],
    ["0.13.x", true],
    ["0.13", true],
    ["0", true],
    ["0.12", false],
    ["*", true],
    ["", true],
    [">=0.12.0", true],
    [">=0.12.0 <0.13.0", false],
    [">= 0.12 < 1", true],
    ["0.12.0 - 0.13.5", true],
    ["0.10.0 - 0.12", false],
    ["^0.11.0 || ^0.13.0", true],
    ["^0.11.0 || ^0.12.0", false],
    ["0.13.2", true],
    ["=0.13.1", false],
    [">0.13", false],
    ["<=0.13", true],
    ["<0.13.2", false],
    ["^1.0.0", false],
    ["v0.13.2", true],
  ];
  for (const [range, expected] of cases) {
    assert.equal(satisfies(BUNDLED, range), expected, `${BUNDLED} in "${range}"`);
  }
});

test("satisfies: no verdict on what is not a range", () => {
  for (const range of ["latest", "next", "github:abap2UI5/linter", "file:../linter", "workspace:*", "main"]) {
    assert.equal(satisfies(BUNDLED, range), undefined, range);
  }
  assert.equal(satisfies("dev", "^0.13.0"), undefined);
});

test("differs: an exact version by major.minor, a range by exclusion", () => {
  assert.equal(differs(BUNDLED, "0.13.0"), false);
  assert.equal(differs(BUNDLED, "0.13.9"), false);
  assert.equal(differs(BUNDLED, "0.12.4"), true);
  assert.equal(differs(BUNDLED, "1.13.2"), true);
  assert.equal(differs(BUNDLED, "^0.11.3"), true);
  assert.equal(differs(BUNDLED, "^0.13.0"), false);
  assert.equal(differs(BUNDLED, "latest"), undefined);
  assert.equal(differs("", "^0.13.0"), undefined);
});

test("the three readers", () => {
  assert.equal(installedVersion(`{"name":"@abap2ui5/linter","version":"0.11.3"}`), "0.11.3");
  assert.equal(installedVersion(`{"version":"weird"}`), undefined);
  assert.equal(installedVersion("not json"), undefined);
  assert.equal(declaredSpec(`{"devDependencies":{"@abap2ui5/linter":"^0.11.3"}}`), "^0.11.3");
  assert.equal(declaredSpec(`{"dependencies":{"@abap2ui5/linter":" 0.13.2 "}}`), "0.13.2");
  assert.equal(declaredSpec(`{"devDependencies":{"other":"1"}}`), undefined);
  assert.equal(declaredSpec("{"), undefined);
  assert.deepEqual(
    workflowSpecs(
      [
        "jobs:",
        "  lint:",
        "    steps:",
        "      - uses: abap2UI5/linter@v0",
        "      # - uses: abap2UI5/linter@v0.1.0",
        "      - run: npx --yes @abap2ui5/linter@0.12.1 --config x.jsonc",
        '      - run: npm i -D "@abap2ui5/linter@^0.11.3"',
        '      - run: npx --yes "@abap2ui5/linter@$VER"',
        "      - run: npx @abap2ui5/linter@${{ env.V }}",
        "      - run: npx @abap2ui5/linter",
      ].join("\n")
    ),
    ["v0", "0.12.1", "^0.11.3"]
  );
});

test("the order of trust: installed, then package.json, then the workflows", () => {
  const files = {
    installed: `{"version":"0.13.1"}`,
    packageJson: `{"devDependencies":{"@abap2ui5/linter":"^0.11.3"}}`,
    workflows: [{ file: ".github/workflows/check.yml", text: "- uses: abap2UI5/linter@v0.12.0" }],
  };
  assert.deepEqual(
    projectLinters(files).map((p) => [p.source, p.spec, p.file]),
    [
      ["installed", "0.13.1", "node_modules/@abap2ui5/linter/package.json"],
      ["package.json", "^0.11.3", "package.json"],
      ["workflow", "0.12.0", ".github/workflows/check.yml"],
    ]
  );
  // installed agrees: nothing, whatever the other two say
  assert.equal(driftOf(BUNDLED, files), undefined);
  // not installed: the declared range decides
  const declared = driftOf(BUNDLED, { ...files, installed: undefined });
  assert.equal(declared?.project.source, "package.json");
  assert.equal(declared?.project.spec, "^0.11.3");
});

test("a consumer app pinned behind: the notice names both versions and what it means", () => {
  const drift = driftOf(BUNDLED, {
    packageJson: `{"devDependencies":{"@abap2ui5/linter":"^0.11.3"}}`,
    workflows: [],
  });
  assert.ok(drift);
  const message = driftMessage(drift);
  assert.ok(message.includes("0.13.2"));
  assert.ok(message.includes(`"^0.11.3"`));
  assert.ok(message.includes("package.json"));
  assert.match(message, /differ from what CI reports/);
  assert.match(driftMessage(drift, "app"), /\(app\/package\.json\)/);
  assert.equal(driftKey(drift), "0.13.2|package.json|^0.11.3");
});

test("a dismissed drift of one folder does not silence the next folder's", () => {
  const of = (spec: string) => ({
    folder: spec,
    drift: driftOf(BUNDLED, {
      packageJson: `{"devDependencies":{"@abap2ui5/linter":"${spec}"}}`,
      workflows: [],
    })!,
  });
  const found = [of("^0.11.3"), of("^0.10.0")];
  assert.equal(driftToShow(found, [])?.folder, "^0.11.3");
  assert.equal(driftToShow(found, [driftKey(found[0].drift)])?.folder, "^0.10.0");
  assert.equal(driftToShow(found, found.map((f) => driftKey(f.drift))), undefined);
});

test("only a workflow speaks: an old npx pin is drift, a tag or a major tag is not", () => {
  const wf = (text: string) => ({ workflows: [{ file: ".github/workflows/lint.yml", text }] });
  const old = driftOf(BUNDLED, wf("run: npx @abap2ui5/linter@0.12.0"));
  assert.equal(old?.project.spec, "0.12.0");
  assert.match(driftMessage(old!), /linter is 0\.12\.0 \(\.github\/workflows\/lint\.yml\)/);
  assert.equal(driftOf(BUNDLED, wf("uses: abap2UI5/linter@v0")), undefined);
  assert.equal(driftOf(BUNDLED, wf("run: npx @abap2ui5/linter@latest")), undefined);
  // an unjudgeable spec is skipped, the next one decides
  assert.equal(
    driftOf(BUNDLED, wf("run: npx @abap2ui5/linter@latest\nrun: npx @abap2ui5/linter@0.11.0"))?.project.spec,
    "0.11.0"
  );
});

test("nothing to say: no statement, an agreeing one, a development build", () => {
  assert.equal(driftOf(BUNDLED, { workflows: [] }), undefined);
  assert.equal(
    driftOf(BUNDLED, { packageJson: `{"devDependencies":{"@abap2ui5/linter":"0.13.2"}}`, workflows: [] }),
    undefined
  );
  assert.equal(
    driftOf("", { packageJson: `{"devDependencies":{"@abap2ui5/linter":"0.1.0"}}`, workflows: [] }),
    undefined
  );
});
