import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as path from "path";
import { GRAMMAR_EXTENSION, hasAbapGrammar, shouldOfferGrammar } from "../grammarhint";

const ROOT = path.join(__dirname, "..");

test("an ABAP grammar is a grammar contributed for the language abap", () => {
  assert.equal(hasAbapGrammar([]), false);
  assert.equal(hasAbapGrammar([undefined, null, {}, { contributes: {} }, { contributes: { grammars: "x" } }]), false);
  assert.equal(
    hasAbapGrammar([{ contributes: { grammars: [{ language: "abap", scopeName: "source.abap", path: "./abap.json" }] } }]),
    true
  );
  // another language's grammar, and an injection grammar that names none
  assert.equal(hasAbapGrammar([{ contributes: { grammars: [{ language: "cds", scopeName: "source.cds" }] } }]), false);
  assert.equal(hasAbapGrammar([{ contributes: { grammars: [{ scopeName: "abap.injection", injectTo: ["source.abap"] }] } }]), false);
});

test("this extension itself provides no ABAP grammar - which is why the notice exists", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(hasAbapGrammar([manifest]), false, "the extension ships a grammar now: drop the notice");
  // ...and it does make *.abap the language the notice is about
  const abap = manifest.contributes.languages.find((l: { id: string }) => l.id === "abap");
  assert.ok(abap.extensions.includes(".abap"));
});

test("the notice: once per window, for ABAP, only without a grammar and until dismissed", () => {
  const base = { languageId: "abap", hasGrammar: false, dismissed: false, shownInWindow: false };
  assert.equal(shouldOfferGrammar(base), true);
  assert.equal(shouldOfferGrammar({ ...base, languageId: "xml" }), false);
  assert.equal(shouldOfferGrammar({ ...base, hasGrammar: true }), false);
  assert.equal(shouldOfferGrammar({ ...base, dismissed: true }), false);
  assert.equal(shouldOfferGrammar({ ...base, shownInWindow: true }), false);
});

test("the offered extension is the one app-template's projects recommend", () => {
  const template = fs.readFileSync(path.join(ROOT, "src", "data", "app-template.json"), "utf8");
  assert.ok(template.includes(GRAMMAR_EXTENSION), `${GRAMMAR_EXTENSION} is no longer in app-template's recommendations`);
});
