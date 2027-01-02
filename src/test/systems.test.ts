import { test } from "node:test";
import assert from "node:assert/strict";

/*
 * The credential-carrying decisions of `systems.ts`: the secret KEY shape, the
 * pre-0.14 unscoped-key migration, and the name dedup that decides which
 * profile "the active system" resolves to.
 *
 * `systems.ts` is VS Code plumbing (settings, SecretStorage, QuickPick) and
 * cannot be made `vscode`-free without a module of its own, which is a bigger
 * refactor than these three helpers are worth. So the module is loaded with
 * `vscode` stubbed - the ONE place in this suite that does so, and only
 * because what is under test here is the handling of stored credentials, which
 * had no test at all. Nothing below touches the stub: every function called is
 * pure. A new test that needs more of `vscode` than an empty configuration is
 * the signal to extract a core module instead of growing the stub.
 */
const Module = require("module");
const loadModule = Module._load;
Module._load = function (request: string, ...rest: unknown[]) {
  if (request === "vscode") {
    return {
      workspace: { getConfiguration: () => ({ get: (_k: string, d: unknown) => d }) },
    };
  }
  return loadModule.call(this, request, ...rest);
};

const {
  chosenSystem,
  completeCredentials,
  effectiveSystems,
  enteredUser,
  keysFor,
  legacyAdoption,
  profilesFrom,
  replaceTemplateIn,
  uniqueName,
  withUniqueNames,
} = require("../systems") as typeof import("../systems");

test("secrets are keyed by origin, under the documented names", () => {
  // AGENTS.md: keyed by origin (`abap2ui5.user:<origin>`), and the pre-0.14
  // unscoped names must not be reused for anything else. A silent change here
  // asks every installed copy for its password again.
  assert.deepEqual(keysFor("https://sap.example.com:44300"), {
    user: "abap2ui5.user:https://sap.example.com:44300",
    pass: "abap2ui5.pass:https://sap.example.com:44300",
  });
  // two clients on ONE host share a logon, two hosts do not
  assert.equal(
    keysFor("https://sap.example.com:44300").user,
    keysFor("https://sap.example.com:44300").user
  );
  assert.notEqual(
    keysFor("https://a.example.com").user,
    keysFor("https://b.example.com").user
  );
  // and neither key is the unscoped one an old install still carries
  assert.notEqual(keysFor("").user, "abap2ui5.user");
  assert.notEqual(keysFor("").pass, "abap2ui5.pass");
});

test("the pre-0.14 keys are adopted only by an origin that has none", () => {
  const legacy = { user: "DEVELOPER", pass: "secret" };
  assert.deepEqual(legacyAdoption({}, legacy), legacy);
  // an origin that already has either half keeps what it has - the legacy
  // pair belongs to whichever origin asked first, and overwriting a stored
  // logon with it would log the user on as somebody else
  assert.equal(legacyAdoption({ user: "OTHER", pass: "x" }, legacy), undefined);
  assert.equal(legacyAdoption({ user: "OTHER" }, legacy), undefined);
  assert.equal(legacyAdoption({ pass: "x" }, legacy), undefined);
  // a half-written legacy pair is not a logon
  assert.equal(legacyAdoption({}, { user: "DEVELOPER" }), undefined);
  assert.equal(legacyAdoption({}, { pass: "secret" }), undefined);
  assert.equal(legacyAdoption({}, {}), undefined);
  // an empty string is not a credential either
  assert.equal(legacyAdoption({}, { user: "", pass: "secret" }), undefined);
});

test("two profiles configured with one name are numbered, not merged", () => {
  // the name is how a system is addressed: the picker shows it, the active
  // one is remembered by it. Twins used to both resolve to the first.
  const numbered = withUniqueNames([
    { name: "DEV", template: "https://a/{class}" },
    { name: "DEV", template: "https://b/{class}" },
    { name: "DEV", template: "https://c/{class}" },
    { name: "QAS", template: "https://d/{class}" },
  ]);
  assert.deepEqual(
    numbered.map((s) => s.name),
    ["DEV", "DEV (2)", "DEV (3)", "QAS"]
  );
  // the templates travel untouched - only the presented name changes
  assert.deepEqual(
    numbered.map((s) => s.template),
    ["https://a/{class}", "https://b/{class}", "https://c/{class}", "https://d/{class}"]
  );
  assert.deepEqual(withUniqueNames([]), []);
  // a configured "DEV (2)" keeps its name - the numbering goes around it
  const names = (...given: string[]) =>
    withUniqueNames(given.map((name, i) => ({ name, template: `https://${i}/{class}` }))).map((s) => s.name);
  assert.deepEqual(names("DEV", "DEV (2)", "DEV"), ["DEV", "DEV (2)", "DEV (3)"]);
  assert.deepEqual(names("DEV", "DEV", "DEV (2)"), ["DEV", "DEV (3)", "DEV (2)"]);
});

test("the single launch URL takes the role and the logon of its host from the list", () => {
  // the setting has no fields: a workspace's launchUrlTemplate naming another
  // client of a production host came first, unmarked and with a password prompt
  const on = (client: number) => `https://prd.example:44300/x?app_start={class}&sap-client=${client}`;
  const prd = { name: "PRD", template: on(100), role: "production" as const, auth: "certificate" as const };
  const single = { name: "prd.example", template: on(200) };
  const [first, second] = effectiveSystems([prd], single, []);
  assert.deepEqual(first, { ...single, role: "production", auth: "certificate" });
  assert.deepEqual(second, prd);
  // from a shadowed scope, as before
  assert.equal(effectiveSystems([], single, [prd])[0].role, "production");
  // another host keeps what it says: nothing
  const other = { name: "dev", template: "https://dev.example/{class}" };
  assert.deepEqual(effectiveSystems([prd], other, [])[0], other);
  // within the list, two clients of one host still say it themselves
  const dev = { name: "DEV", template: on(300) };
  assert.deepEqual(effectiveSystems([prd, dev], undefined, [])[1], dev);
  // the same URL in both is one system, the list's
  assert.deepEqual(effectiveSystems([prd], { name: "x", template: on(100) }, []), [prd]);
});

test("the chosen system stays chosen when it is renamed or renumbered", () => {
  const prd = { name: "PRD", template: "https://prd/{class}" };
  const qas = { name: "QAS", template: "https://qas/{class}" };
  assert.equal(chosenSystem([prd, qas], "QAS", qas.template), qas);
  const renamed = { ...qas, name: "QAS 750" };
  assert.equal(chosenSystem([prd, renamed], "QAS", qas.template), renamed);
  // its URL was edited in the settings: the name still says which one it is
  const moved = { ...qas, template: "https://qas2/{class}" };
  assert.equal(chosenSystem([prd, moved], "QAS", qas.template), moved);
  // gone, never chosen, or chosen before the URL was remembered: the first
  assert.equal(chosenSystem([prd], "QAS", qas.template), prd);
  assert.equal(chosenSystem([prd, qas], undefined, undefined), prd);
  assert.equal(chosenSystem([prd, renamed], "QAS", undefined), prd);
  assert.equal(chosenSystem([], "QAS", qas.template), undefined);
  // two entries of one name, swapped in the settings: the number moved on
  const first = { ...qas, name: "DEV" };
  const second = { ...prd, name: "DEV (2)" };
  assert.equal(chosenSystem([first, second], "DEV (2)", qas.template), first);
});

test("a newly added system is numbered past the names already taken", () => {
  assert.equal(uniqueName("DEV", []), "DEV");
  assert.equal(uniqueName("DEV", ["QAS"]), "DEV");
  assert.equal(uniqueName("DEV", ["DEV"]), "DEV (2)");
  assert.equal(uniqueName("DEV", ["DEV", "DEV (2)"]), "DEV (3)");
  // the same shape withUniqueNames presents, so the two cannot disagree
  assert.equal(
    uniqueName("DEV", ["DEV"]),
    withUniqueNames([
      { name: "DEV", template: "https://a/{class}" },
      { name: "DEV", template: "https://b/{class}" },
    ])[1].name
  );
});

test("the SAP user is stored trimmed, and a blank answer is a cancel", () => {
  // a user pasted with a trailing space is a different user to the system -
  // every logon with it failed until the credentials were reset
  assert.equal(enteredUser(" DEVELOPER "), "DEVELOPER");
  assert.equal(enteredUser("developer"), "developer");
  assert.equal(enteredUser("   "), undefined);
  assert.equal(enteredUser(""), undefined);
  assert.equal(enteredUser(undefined), undefined);
});

test("a user whose password prompt was cancelled is offered for editing again", async () => {
  const secrets: { user?: string; pass?: string } = {};
  const offered: Array<string | undefined> = [];
  const logon = (user: string | undefined, pass: string | undefined) =>
    completeCredentials(secrets, {
      user: async (current) => {
        offered.push(current);
        return user;
      },
      pass: async () => pass,
      store: async (half, value) => void (secrets[half] = value),
    });
  // mistyped, noticed at the password prompt, cancelled
  assert.equal(await logon("MUELER", undefined), undefined);
  assert.deepEqual(await logon("MUELLER", "secret"), { user: "MUELLER", pass: "secret" });
  assert.deepEqual(secrets, { user: "MUELLER", pass: "secret" });
  assert.deepEqual(offered, [undefined, "MUELER"]);
  // complete: nothing is asked
  assert.deepEqual(await logon(undefined, undefined), { user: "MUELLER", pass: "secret" });
  assert.equal(offered.length, 2);
});

test("editing a launch URL replaces that profile in place, matched by URL", () => {
  const twins = [
    { name: "DEV", url: "https://a/x?app_start={class}" },
    { name: "DEV", url: "https://b/x?app_start={class}" },
  ];
  // the second twin (shown as "DEV (2)") is edited - the first one stays,
  // where matching by name dropped both
  assert.deepEqual(
    replaceTemplateIn(twins, "https://b/x?app_start={class}", "https://c/x?app_start={class}"),
    [
      { name: "DEV", url: "https://a/x?app_start={class}" },
      { name: "DEV", url: "https://c/x?app_start={class}" },
    ]
  );
  // an unnamed entry keeps having no name; order is kept
  assert.deepEqual(
    replaceTemplateIn([{ url: " https://a/x " }, { name: "Q", url: "https://q/x" }], "https://a/x", "https://n/x"),
    [{ url: "https://n/x" }, { name: "Q", url: "https://q/x" }]
  );
  // nothing in the list carries it - the caller looks elsewhere
  assert.equal(replaceTemplateIn(twins, "https://z/x", "https://n/x"), undefined);
});

test("a systems entry of the wrong type is skipped, not thrown over", () => {
  // VS Code hands a value of the wrong type over as it is; `.trim()` on a
  // number and `for...of` over an object threw out of F9, the status bar and
  // the picker until the setting was fixed by hand
  const url = "https://h/sap/bc/z2ui5?app_start={class}";
  assert.deepEqual(
    profilesFrom([
      { name: 100, url },
      { name: "BAD", url: 42 },
      "https://h/sap/bc/z2ui5?app_start={class}",
      null,
      { name: " DEV ", url: ` ${url} ` },
    ]),
    [
      { name: "h/sap/bc/z2ui5", template: url },
      { name: "DEV", template: url },
    ]
  );
  assert.deepEqual(profilesFrom({ name: "DEV", url }), []);
  assert.deepEqual(profilesFrom(undefined), []);
  assert.equal(replaceTemplateIn([{ url: 42 }, { url }] as never, url, "https://n/x?app_start={class}")?.[1]?.url, "https://n/x?app_start={class}");
});

test("a profile's optional fields load beside name and url - and a bad one costs only itself", () => {
  const url = "https://h/sap/bc/z2ui5?app_start={class}";
  assert.deepEqual(
    profilesFrom([
      // what every release before the fields wrote: loads as it always did
      { name: "DEV", url },
      { name: "PRD", url, role: "production", minUi5: "1.120", distribution: "sapui5", auth: "basic" },
      // wrong types and unknown words: the fields go, the entry stays
      { name: "ODD", url, role: 1, minUi5: 1.12, distribution: "ui5", auth: "sso" },
    ]),
    [
      { name: "DEV", template: url },
      {
        name: "PRD",
        template: url,
        role: "production",
        minUi5: "1.120",
        distribution: "sapui5",
        auth: "basic",
      },
      { name: "ODD", template: url },
    ]
  );
  // the fields travel through the name dedup
  assert.equal(
    withUniqueNames(profilesFrom([{ name: "A", url }, { name: "A", url, role: "production" }]))[1].role,
    "production"
  );
});
