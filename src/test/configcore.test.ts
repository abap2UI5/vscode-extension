import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyBaselineMap,
  dirOf,
  joinPath,
  nearestConfig,
  optionsFromConfig,
  optionsFromSettings,
  parseBaseline,
  parseLintConfig,
  settingsForSystem,
} from "../configcore";
import { findingKey } from "@abap2ui5/linter/baseline";
import { KNOWN } from "@abap2ui5/linter/config";
import type { LintConfig } from "@abap2ui5/linter/config";
import type { CheckOptions } from "../lintconfig";

/*
 * What an abap2ui5lint.jsonc means for a check - the half both builds share.
 * The desktop reads the file with `fs` and the web through workspace.fs; if
 * these decisions ever differed, the editor in a browser would check against
 * something CI does not, which is the defect the module exists to prevent.
 */

const SETTINGS = { minUi5: "1.71", distribution: "sapui5", allow: ["sap.m.X.y"] };

test("the repo config wins where it speaks, the settings fill in the rest", () => {
  // the parsed shape: the linter's validation has folded `ui5` into minUi5
  const options = optionsFromConfig(
    { minUi5: "1.120", rules: { "duplicate-id": false } },
    "/repo/abap2ui5lint.jsonc",
    SETTINGS
  );
  assert.equal(options.minUi5, "1.120");
  assert.equal(options.distribution, "sapui5"); // untouched by the config
  assert.deepEqual(options.rules, { "duplicate-id": false });
  assert.equal(options.configFile, "/repo/abap2ui5lint.jsonc");
});

test("the two allow lists merge rather than one replacing the other", () => {
  const options = optionsFromConfig(
    { allow: ["sap.m.GenericTile.systemInfo", "sap.m.X.y"] },
    "/repo/abap2ui5lint.jsonc",
    SETTINGS
  );
  assert.deepEqual(options.allow.sort(), ["sap.m.GenericTile.systemInfo", "sap.m.X.y"]);
});

test("a baseline is resolved against the config file, not the workspace root", () => {
  const options = optionsFromConfig(
    { baseline: "baseline.json" },
    "/repo/apps/travel/abap2ui5lint.jsonc",
    SETTINGS
  );
  assert.equal(options.baseline, "/repo/apps/travel/baseline.json");
  assert.equal(
    optionsFromConfig({ baseline: "../shared/base.json" }, "/repo/apps/abap2ui5lint.json", SETTINGS)
      .baseline,
    "/repo/shared/base.json"
  );
});

test("a baseline that is not a path is a typo, not a crash", () => {
  // `"baseline": true` fed to the path work would throw out of every check
  // that resolves options - once per keystroke on the live path
  for (const typo of [true, 1, {}, ""]) {
    const options = optionsFromConfig(
      { baseline: typo } as unknown as LintConfig,
      "/repo/abap2ui5lint.jsonc",
      SETTINGS
    );
    assert.equal(options.baseline, undefined);
  }
  // and the parse itself refuses it, with the CLI's own words
  assert.throws(
    () => parseLintConfig('{ "baseline": true }', "/repo/abap2ui5lint.jsonc"),
    /\/repo\/abap2ui5lint\.jsonc: 'baseline' must be a file path/
  );
});

test("JSONC comments parse, and a broken config names the file", () => {
  const raw = parseLintConfig(
    `{
  // the floor our system serves
  "ui5": "1.120",
}`,
    "/repo/abap2ui5lint.jsonc"
  );
  // normalised the way loadConfig normalises: `ui5` arrives as `minUi5`
  assert.equal(raw.minUi5, "1.120");
  assert.throws(
    () => parseLintConfig("{ nope", "/repo/abap2ui5lint.jsonc"),
    /\/repo\/abap2ui5lint\.jsonc: not valid JSONC/
  );
});

test("a file is governed by the nearest config above it", () => {
  const configs = [
    "/repo/abap2ui5lint.jsonc",
    "/repo/apps/travel/abap2ui5lint.jsonc",
    "/other/abap2ui5lint.jsonc",
  ];
  assert.equal(
    nearestConfig("/repo/apps/travel/src/zcl_a.clas.abap", configs),
    "/repo/apps/travel/abap2ui5lint.jsonc"
  );
  assert.equal(
    nearestConfig("/repo/apps/other/src/zcl_b.clas.abap", configs),
    "/repo/abap2ui5lint.jsonc"
  );
  // a sibling repository's config governs nothing here
  assert.equal(nearestConfig("/elsewhere/zcl_c.clas.abap", configs), undefined);
});

test("in one directory the linter's preferred name wins", () => {
  assert.equal(
    nearestConfig("/repo/src/zcl_a.clas.abap", [
      "/repo/abap2ui5lint.json",
      "/repo/abap2ui5lint.jsonc",
    ]),
    "/repo/abap2ui5lint.jsonc"
  );
});

test("path helpers work on the '/'-separated paths a workspace URI carries", () => {
  assert.equal(dirOf("/repo/src/zcl_a.clas.abap"), "/repo/src");
  assert.equal(dirOf("file.abap"), "");
  assert.equal(joinPath("/repo", "./baseline.json"), "/repo/baseline.json");
  assert.equal(joinPath("", "baseline.json"), "baseline.json");
});

test("a baseline path resolves like the desktop reader's path.resolve", () => {
  // only a LEADING run of `../` was folded: these three used to keep their
  // `..` / `//`, and on the web the baseline was read from a path no file
  // system resolves - its findings came back although CI waived them
  assert.equal(joinPath("/repo/app", "./../b.json"), "/repo/b.json");
  assert.equal(joinPath("/repo/app", "lint/../b.json"), "/repo/app/b.json");
  assert.equal(joinPath("/repo/app", "/abs/b.json"), "/abs/b.json");
  assert.equal(joinPath("/repo/app", "../../../b.json"), "/b.json", "not above the root");
  assert.equal(joinPath("/repo/app/", "./x/./b.json"), "/repo/app/x/b.json");
  assert.equal(joinPath("/repo/app", "../b.json"), "/repo/b.json");
  // and the options a config produces carry the resolved file
  assert.equal(
    optionsFromConfig({ baseline: "./../b.json" } as never, "/repo/app/abap2ui5lint.jsonc", {
      minUi5: "1.71",
      distribution: null,
      allow: [],
    }).baseline,
    "/repo/b.json"
  );
});

test("the baseline waives what it covers and leaves the rest", () => {
  const findings = [
    { type: "unknown-binding-path", control: "sap.m.Input", value: "{/OLD}" },
    { type: "duplicate-id", control: "sap.m.Button", value: "GO" },
  ] as never[];
  // keyed by the linter's own function, so the test cannot pass against a
  // key format only this file believes in
  const stored = parseBaseline(
    JSON.stringify({
      findings: { [findingKey("src/zcl_a.clas.abap", findings[0])]: 1 },
    })
  );
  assert.ok(stored);
  const suppressed = applyBaselineMap(
    findings,
    stored,
    "/repo/abap2ui5lint-baseline.json",
    "/repo/src/zcl_a.clas.abap"
  );
  assert.equal(suppressed, 1);
  assert.equal(findings.length, 1);
  assert.equal((findings[0] as { type: string }).type, "duplicate-id");
});

test("a baseline that does not parse waives nothing", () => {
  // the CLI fails on one; hiding findings behind a broken file is the opposite
  assert.equal(parseBaseline("{ not json"), null);
});

// ---------------------------------------------------------------------------
// Rules: the settings', and the repository's over them
// ---------------------------------------------------------------------------

test("a rule the repository says nothing about is the settings' to decide", () => {
  const options = optionsFromConfig({}, "/repo/abap2ui5lint.jsonc", {
    minUi5: "1.71",
    distribution: "sapui5",
    allow: [],
    rules: { "unknown-binding-path": false },
  });
  assert.deepEqual(options.rules, { "unknown-binding-path": false });
});

test("the repository wins for the rules it names", () => {
  // the editor and CI disagreeing about the same file is what this module
  // exists to prevent - a personal opinion cannot override a repo-wide one
  const options = optionsFromConfig(
    { rules: { "control-too-new": "error" } },
    "/repo/abap2ui5lint.jsonc",
    {
      minUi5: "1.71",
      distribution: "sapui5",
      allow: [],
      rules: { "control-too-new": false, "unknown-property": "hint" },
    }
  );
  assert.deepEqual(options.rules, {
    "control-too-new": "error", // the repository's
    "unknown-property": "hint", // untouched by it, so the setting's
  });
});

test("no opinion on either side leaves the gate its defaults", () => {
  const options = optionsFromConfig({}, "/repo/abap2ui5lint.jsonc", {
    minUi5: "1.71",
    distribution: "sapui5",
    allow: [],
  });
  assert.equal(options.rules, undefined);
});

/*
 * The web build used to read the config with a bare JSON.parse over the
 * stripped JSONC: no validation, no normalisation. So an unknown key the CLI
 * refuses was silently accepted, `"distribution": "OpenUI5"` reached the
 * property gate in a spelling it does not recognise - which turned
 * `sapui5-only-control` from the error CI reports into a hint - and a numeric
 * `ui5` stayed a number. `parseLintConfig` now IS the linter's parseConfig.
 */
test("the text is read the way the CLI reads it: validated and normalised", () => {
  /* `ui5` quoted: a NUMBER is the linter's to judge, and it changed its
   * mind - 0.8.5 read 1.96 as "1.96", the release after it refuses one,
   * because JSON reads 1.120 as 1.12. Pinning either answer here would fail
   * the pin bump for a decision this module only passes on. */
  const raw = parseLintConfig(
    '{ "ui5": "1.96", "distribution": "OpenUI5", "render": { "pages": 2 } }',
    "/repo/abap2ui5lint.jsonc"
  );
  assert.equal(raw.minUi5, "1.96", "ui5 becomes the minUi5 the gate compares");
  assert.equal(raw.distribution, "openui5", "the distribution is lower-cased");
  assert.equal(raw.render, true, "the object form of render is a boolean plus a pool size");
  assert.throws(
    () => parseLintConfig('{ "distrbution": "openui5" }', "/repo/abap2ui5lint.jsonc"),
    /\/repo\/abap2ui5lint\.jsonc: unknown key 'distrbution'/
  );
  assert.throws(
    () => parseLintConfig('{ "rules": { "no-such-rule": false } }', "/repo/abap2ui5lint.jsonc"),
    /no-such-rule/
  );
});

test("an extends is surfaced, not followed and not dropped", () => {
  // the web host has no second file to merge - the caller says so in the log
  const raw = parseLintConfig(
    '{ "extends": "../base.jsonc", "ui5": "1.120" }',
    "/repo/apps/abap2ui5lint.jsonc"
  );
  assert.equal(raw.extends, "../base.jsonc");
  assert.equal(raw.minUi5, "1.120");
});

test("render and ignore travel into the options - CI does not run what they switch off", () => {
  const options = optionsFromConfig(
    { render: false, ignore: ["^src/99/", "/generated/"] },
    "/repo/abap2ui5lint.jsonc",
    SETTINGS
  );
  assert.equal(options.render, false);
  assert.deepEqual(options.ignore, ["^src/99/", "/generated/"]);
  // and absent on both sides they stay absent - the gate keeps its defaults
  const plain = optionsFromConfig({}, "/repo/abap2ui5lint.jsonc", SETTINGS);
  assert.equal(plain.render, undefined);
  assert.equal(plain.ignore, undefined);
});

test("deprecatedAt travels into the options - CI reports what it reaches", () => {
  const options = optionsFromConfig(
    parseLintConfig('{ "ui5": "1.71", "deprecatedAt": "1.120" }', "/repo/abap2ui5lint.jsonc"),
    "/repo/abap2ui5lint.jsonc",
    SETTINGS
  );
  assert.equal(options.deprecatedAt, "1.120");
  assert.equal(optionsFromConfig({}, "/repo/abap2ui5lint.jsonc", SETTINGS).deprecatedAt, undefined);
});

/*
 * Every key the linter's config knows, accounted for. `deprecatedAt` was
 * accepted by the linter, passed on by mcp-server and dropped here - the
 * editor stayed silent about `deprecated-after-target` while CI reported it,
 * and no test noticed, because each mapping was tested one key at a time.
 * Here the linter's own `KNOWN` set is the list: a key it grows lands in
 * neither table below, and this test fails on the pin bump that brings it
 * instead of the key being lost without a word.
 */

/** Keys the extension maps: a value in the config's JSONC spelling, the
 *  option it must arrive as, and that option's expected value (over
 *  SETTINGS, whose values differ from every one written here). */
const MAPPED_KEYS: Record<string, { json: string; option: keyof CheckOptions; expect: unknown }> = {
  ui5: { json: '"1.120"', option: "minUi5", expect: "1.120" },
  minUi5: { json: '"1.120"', option: "minUi5", expect: "1.120" },
  deprecatedAt: { json: '"1.136"', option: "deprecatedAt", expect: "1.136" },
  abap2ui5: { json: '"1.140.0"', option: "abap2ui5", expect: "1.140.0" },
  distribution: { json: '"openui5"', option: "distribution", expect: "openui5" },
  allow: {
    json: '["sap.m.GenericTile.systemInfo"]',
    option: "allow",
    expect: ["sap.m.GenericTile.systemInfo", "sap.m.X.y"],
  },
  render: { json: "false", option: "render", expect: false },
  properties: { json: "false", option: "properties", expect: false },
  allClasses: { json: "true", option: "allClasses", expect: true },
  rules: { json: '{ "duplicate-id": false }', option: "rules", expect: { "duplicate-id": false } },
  baseline: { json: '"base.json"', option: "baseline", expect: "/repo/base.json" },
  ignore: { json: '["^src/99/"]', option: "ignore", expect: ["^src/99/"] },
};

/** Keys deliberately NOT mapped, each with the reason. */
const UNMAPPED_KEYS: Record<string, string> = {
  $schema: "editor completion for the JSONC file only - says nothing about a check",
  extends:
    "resolved before the mapping: the desktop's loadConfig merges the chain, " +
    "the web host surfaces the key unfollowed (parseLintConfig)",
  paths:
    "what a CLI run collects when it is given no paths; the editor checks the " +
    "document in front of it, and the sweep prunes by ignore",
  cache: "the CLI's result cache across runs; the editor memoises per document itself",
  failOn: "the exit code of a CLI run - the editor reports every finding with its severity",
  maxWarnings: "the exit code of a CLI run, like failOn",
  badge: "the shields.io files a CLI run writes - no editor output",
};

test("every key of the linter's config is mapped or deliberately unmapped", () => {
  for (const key of KNOWN) {
    const mapped = key in MAPPED_KEYS;
    const unmapped = key in UNMAPPED_KEYS;
    assert.ok(
      mapped || unmapped,
      `the linter's config knows '${key}', and the extension neither maps it ` +
        "(configcore.ts optionsFromConfig, CheckOptions in lintconfig.ts, gate.ts) " +
        "nor lists it in UNMAPPED_KEYS with a reason"
    );
    assert.ok(!(mapped && unmapped), `'${key}' is listed both as mapped and as unmapped`);
  }
  for (const key of [...Object.keys(MAPPED_KEYS), ...Object.keys(UNMAPPED_KEYS)]) {
    assert.ok(KNOWN.has(key), `'${key}' is listed here but the linter's config no longer knows it`);
  }
});

for (const [key, { json, option, expect }] of Object.entries(MAPPED_KEYS)) {
  test(`the config key '${key}' arrives in the check options as '${option}'`, () => {
    const file = "/repo/abap2ui5lint.jsonc";
    const raw = parseLintConfig(`{ "${key}": ${json} }`, file);
    const options = optionsFromConfig(raw, file, SETTINGS);
    const value = options[option];
    assert.deepEqual(Array.isArray(value) ? [...value].sort() : value, expect);
    assert.notDeepEqual(
      value,
      optionsFromConfig({}, file, SETTINGS)[option],
      `'${key}' changes nothing - the mapping dropped it`
    );
  });
}

test("no distribution anywhere is null - the linter's own default, not sapui5", () => {
  const undecided = { ...SETTINGS, distribution: null };
  assert.equal(
    optionsFromConfig({}, "/repo/abap2ui5lint.jsonc", undecided).distribution,
    null
  );
  // the config's word still wins over an undecided setting
  assert.equal(
    optionsFromConfig({ distribution: "openui5" }, "/repo/abap2ui5lint.jsonc", undecided)
      .distribution,
    "openui5"
  );
});

// ------------------------------------------------- the active system ----

test("precedence of minUi5 and distribution: repo config > active system's profile > setting", () => {
  const FILE = "/repo/abap2ui5lint.jsonc";
  const settings = { minUi5: "1.71", distribution: null as string | null, allow: ["sap.m.X.y"] };
  const system = { name: "DEV", minUi5: "1.120", distribution: "openui5" };

  // 3. the setting alone
  assert.equal(settingsForSystem(settings, undefined), settings, "no system: the settings themselves");
  assert.equal(optionsFromSettings(settings).minUi5, "1.71");
  assert.equal(optionsFromSettings(settings).systemProfile, undefined);

  // 2. the profile over the setting
  const withSystem = settingsForSystem(settings, system);
  assert.equal(withSystem.minUi5, "1.120");
  assert.equal(withSystem.distribution, "openui5");
  assert.deepEqual(withSystem.allow, ["sap.m.X.y"], "allow is not per-system");
  const noConfig = optionsFromSettings(withSystem);
  assert.equal(noConfig.minUi5, "1.120");
  assert.equal(noConfig.distribution, "openui5");
  assert.equal(noConfig.systemProfile, "DEV");
  assert.equal("system" in noConfig, false, "the bookkeeping does not reach the gate");

  // 1. the repo config over both - each value on its own
  const both = optionsFromConfig({ minUi5: "1.96", distribution: "sapui5" }, FILE, withSystem);
  assert.equal(both.minUi5, "1.96");
  assert.equal(both.distribution, "sapui5");
  assert.equal(both.systemProfile, undefined, "nothing of the profile is in effect");
  const floorOnly = optionsFromConfig({ minUi5: "1.96" }, FILE, withSystem);
  assert.equal(floorOnly.minUi5, "1.96");
  assert.equal(floorOnly.distribution, "openui5", "the config is silent: the profile's word");
  assert.equal(floorOnly.systemProfile, "DEV");
  const silent = optionsFromConfig({}, FILE, withSystem);
  assert.equal(silent.minUi5, "1.120");
  assert.equal(silent.distribution, "openui5");
  assert.equal(silent.systemProfile, "DEV");
});

test("a profile that names one value leaves the other to the setting", () => {
  const settings = { minUi5: "1.71", distribution: "sapui5", allow: [] };
  const floor = settingsForSystem(settings, { name: "DEV", minUi5: "1.108" });
  assert.equal(floor.minUi5, "1.108");
  assert.equal(floor.distribution, "sapui5");
  const dist = settingsForSystem(settings, { name: "DEV", distribution: "openui5" });
  assert.equal(dist.minUi5, "1.71");
  assert.equal(dist.distribution, "openui5");
  // a profile of name and url changes nothing, and is not named as a source
  const plain = settingsForSystem(settings, { name: "DEV" });
  assert.equal(plain, settings);
  // a config that decides the one value the profile names: the profile is not in effect
  assert.equal(
    optionsFromConfig({ minUi5: "1.96" }, "/repo/abap2ui5lint.jsonc", floor).systemProfile,
    undefined
  );
});
