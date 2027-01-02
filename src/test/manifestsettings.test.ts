import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as path from "path";
import { settingsOf, settingsSections } from "../manifestsettings";

const ROOT = path.join(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));

test("settings: one object and an array of sections read the same", () => {
  const a = { "x.a": { default: 1 } };
  const b = { "x.b": { default: 2 } };
  assert.deepEqual(settingsOf({ contributes: { configuration: { properties: { ...a, ...b } } } }), { ...a, ...b });
  assert.deepEqual(
    settingsOf({ contributes: { configuration: [{ title: "A", properties: a }, { title: "B", properties: b }] } }),
    { ...a, ...b }
  );
  for (const none of [undefined, null, {}, { contributes: {} }, { contributes: { configuration: [null, 3] } }]) {
    assert.deepEqual(settingsOf(none), {});
  }
});

test("settings: sections come in the order the Settings editor shows them", () => {
  const sections = settingsSections({
    contributes: { configuration: [{ title: "late", order: 2 }, { title: "first", order: 1 }, { title: "also late", order: 2 }] },
  });
  assert.deepEqual(sections.map((s) => s.title), ["first", "late", "also late"]);
});

test("the manifest's settings are sectioned: every section titled, ordered, and no setting twice", () => {
  const sections = settingsSections(manifest);
  assert.ok(sections.length >= 4, "the settings are one flat list again");
  const seen = new Set<string>();
  sections.forEach((section, index) => {
    assert.ok(section.title && section.title.length <= 40, `section ${index} needs a short title`);
    assert.equal(section.order, index + 1, `${section.title}: order follows the declaration, so the file reads as the editor shows it`);
    const ids = Object.keys(section.properties ?? {});
    assert.ok(ids.length > 0, `${section.title} is empty`);
    for (const id of ids) {
      assert.ok(id.startsWith("abap2ui5."), id);
      assert.ok(!seen.has(id), `${id} is declared in two sections`);
      seen.add(id);
    }
  });
  assert.deepEqual([...seen], Object.keys(settingsOf(manifest)));
});

test("inside a section the settings keep their declared order", () => {
  // without `order` the Settings editor sorts a section by name, and
  // "Allow Unauthorized Certs" stood above the list of systems
  for (const section of settingsSections(manifest)) {
    const orders = Object.values(section.properties ?? {}).map((property) => (property as { order?: number }).order);
    assert.deepEqual(orders, orders.map((_, index) => index + 1), `${section.title}: order follows the declaration`);
  }
  const systems = settingsSections(manifest).find((section) => section.title === "Systems");
  assert.equal(Object.keys(systems?.properties ?? {})[0], "abap2ui5.systems");
});

test("settings that belong together are in one section", () => {
  const sectionOf = (id: string) =>
    settingsSections(manifest).find((section) => id in (section.properties ?? {}))?.title;
  // what an agent may do is decided in one place
  for (const id of ["abap2ui5.agent.enableAppTools", "abap2ui5.agent.confirmActions", "abap2ui5.agent.enablePush", "abap2ui5.mcp.system"]) {
    assert.equal(sectionOf(id), "AI Agents", id);
  }
  // how a system is reached, and what is trusted about it
  for (const id of ["abap2ui5.systems", "abap2ui5.launchUrlTemplate", "abap2ui5.allowUnauthorizedCerts"]) {
    assert.equal(sectionOf(id), "Systems", id);
  }
});
