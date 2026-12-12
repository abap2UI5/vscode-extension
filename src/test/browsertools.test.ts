import { test } from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import {
  confirmMessage,
  gitHubRepoOf,
  handOffName,
  includeFileNames,
  inlineLink,
  LAYOUT_EDITOR_URL,
  linkFit,
  MAX_LINK,
  noRawMessage,
  OS_OPEN_LIMIT,
  playgroundFragment,
  PLAYGROUND_URL,
  rawUrl,
  readUpTo,
  sameSource,
  srcLink,
  survivesOpenExternal,
  toBase64Url,
  vfsRawUrl,
} from "../browsertools";

const HELLO =
  "CLASS zcl_hello DEFINITION PUBLIC.\n  PUBLIC SECTION.\n    INTERFACES z2ui5_if_app.\nENDCLASS.\n" +
  "CLASS zcl_hello IMPLEMENTATION.\n  METHOD z2ui5_if_app~main.\n    \" Größe – ünïcode\n  ENDMETHOD.\nENDCLASS.\n";

// --- the tools' own decoders, copied (MIT, abap2UI5) ------------------------
// abap2UI5/browser-playground src/share/share.mjs at dbc3993 (decodeFiles,
// inflateCapped, fromBase64Url) and abap2UI5/browser-layout-editor
// src/handoff.js at 892f4bc (filesFromPlaygroundFragment, inflate) - as they
// are there, typed. A link this extension writes must decode with these.

const fromBase64Url = (text: string) => {
  const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
};

const MAX_INFLATED = 8 * 1024 * 1024;

async function inflateCapped(bytes: Uint8Array): Promise<Uint8Array> {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_INFLATED) {
      await reader.cancel();
      throw new Error("This link unpacks to more code than the playground opens.");
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The playground's decodeFiles. */
async function playgroundDecode(fragment: string, mainFile: string): Promise<{ name: string; source: string }[]> {
  const version = fragment?.[0];
  if (version !== "1" && version !== "2") {
    throw new Error("This link was not written by this playground.");
  }
  const inflated = await inflateCapped(fromBase64Url(fragment.slice(1)));
  const text = new TextDecoder().decode(inflated);
  if (version === "1") return [{ name: mainFile, source: text }];
  const files = JSON.parse(text);
  if (!Array.isArray(files) || files.length === 0 || files.some((f) => typeof f?.source !== "string")) {
    throw new Error("This link does not carry any ABAP.");
  }
  return files;
}

/** The layout editor's filesFromPlaygroundFragment. */
async function layoutEditorDecode(fragment: string): Promise<{ name: string; source: string }[]> {
  const inflate = async (bytes: Uint8Array) =>
    new TextDecoder().decode(
      await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer()
    );
  if (!fragment || fragment[0] !== "2") throw new Error("not a playground link of a version this editor reads");
  const files = JSON.parse(await inflate(fromBase64Url(fragment.slice(1))));
  if (
    !Array.isArray(files) ||
    !files.length ||
    files.some((f) => typeof f?.name !== "string" || typeof f?.source !== "string")
  ) {
    throw new Error("the link holds no files");
  }
  return files;
}

// --- links -------------------------------------------------------------------

test("a playground link decodes with the playground's own decoder, includes and umlauts and all", async () => {
  const files = [
    { name: "zcl_hello.clas.abap", source: HELLO },
    { name: "zcl_hello.clas.testclasses.abap", source: "CLASS ltcl DEFINITION FOR TESTING.\nENDCLASS.\n" },
  ];
  const link = await inlineLink("playground", files);
  assert.ok(link.startsWith(`${PLAYGROUND_URL}#2`), link);
  const fragment = new URL(link).hash.slice(1);
  assert.deepEqual(await playgroundDecode(fragment, "zcl_playground.clas.abap"), files);
});

test("a layout editor link carries the class behind #playground=, and only the class", async () => {
  const files = [
    { name: "zcl_hello.clas.abap", source: HELLO },
    { name: "zcl_hello.clas.locals_imp.abap", source: "* local classes\n" },
  ];
  const link = await inlineLink("layout", files);
  assert.ok(link.startsWith(`${LAYOUT_EDITOR_URL}#playground=2`), link);
  // what openClassFromPlayground( ) there does with location.hash
  const hash = new URL(link).hash;
  assert.ok(hash.startsWith("#playground="));
  assert.deepEqual(await layoutEditorDecode(hash.slice("#playground=".length)), files.slice(0, 1));
});

test("the fragment is the playground's JSON, deflate-raw, base64url without padding", async () => {
  const fragment = await playgroundFragment([{ name: "zcl_hello.clas.abap", source: HELLO }]);
  assert.match(fragment, /^2[A-Za-z0-9_-]+$/);
  const json = inflateRawSync(Buffer.from(fragment.slice(1), "base64url")).toString("utf8");
  // byte for byte what encodeFiles writes: JSON.stringify of { name, source }
  assert.equal(json, JSON.stringify([{ name: "zcl_hello.clas.abap", source: HELLO }]));
  const longer = HELLO.repeat(20);
  const packed = await playgroundFragment([{ name: "zcl_hello.clas.abap", source: longer }]);
  assert.ok(packed.length < longer.length / 4, "ABAP compresses");
});

test("toBase64Url is base64url without padding, also past one block", () => {
  for (const size of [0, 1, 2, 3, 0x8000 + 7]) {
    const bytes = Uint8Array.from({ length: size }, (_, i) => (i * 31 + 7) & 0xff);
    assert.equal(toBase64Url(bytes), Buffer.from(bytes).toString("base64url"));
  }
});

test("every link written survives openExternal's decode-and-encodeURI", async () => {
  const link = await inlineLink("layout", [{ name: "zcl_hello.clas.abap", source: HELLO }]);
  assert.ok(survivesOpenExternal(link));
  // what VS Code does to a Uri before the browser sees it, for these characters
  assert.equal(encodeURI(decodeURIComponent(link)), link);
  const raw = rawUrl("abap2UI5", "samples", "0123456789abcdef0123456789abcdef01234567", "src/zcl_hello.clas.abap");
  const src = srcLink("playground", raw);
  assert.equal(src, `${PLAYGROUND_URL}?src=${raw}`);
  assert.equal(new URL(src ?? "").searchParams.get("src"), raw, "the tool reads the raw URL back");
  assert.equal(encodeURI(decodeURIComponent(src ?? "")), src);
  assert.equal(srcLink("layout", raw), `${LAYOUT_EDITOR_URL}?src=${raw}`);
});

test("a raw URL that would not survive the trip is not sent", () => {
  // a namespaced class's file name is escaped - VS Code would decode %23 to a fragment
  const ns = rawUrl("o", "r", "main", "src/#ns#cl_app.clas.abap");
  assert.match(ns, /%23ns%23cl_app/);
  assert.equal(srcLink("layout", ns), undefined);
  assert.equal(srcLink("playground", "https://raw.githubusercontent.com/o/r/main/a.clas.abap?x=1&y=2"), undefined);
});

// --- names -------------------------------------------------------------------

test("the class travels under its abapGit file name, lower case", () => {
  assert.deepEqual(handOffName("playground", "/w/src/ZCL_Hello.clas.abap", "ZCL_HELLO"), { name: "zcl_hello.clas.abap" });
  assert.deepEqual(handOffName("playground", "Untitled-1", "ZCL_FROM_TEXT"), { name: "zcl_from_text.clas.abap" });
  assert.deepEqual(handOffName("layout", "source", "/NS/CL_APP"), { name: "#ns#cl_app.clas.abap" });
  const ns = handOffName("playground", "#ns#cl_app.clas.abap", "/NS/CL_APP");
  assert.ok("error" in ns && /namespaced class/.test(ns.error));
  assert.deepEqual(includeFileNames("ZCL_A.clas.abap"), [
    "ZCL_A.clas.locals_def.abap",
    "ZCL_A.clas.locals_imp.abap",
    "ZCL_A.clas.testclasses.abap",
  ]);
});

// --- limits ------------------------------------------------------------------

test("a link is opened, offered for the clipboard, or too long - never cut", () => {
  const web = { kind: "web" } as const;
  const linux = { kind: "desktop", os: "other" } as const;
  const windows = { kind: "desktop", os: "windows" } as const;
  const remote = { kind: "desktop", os: "unknown" } as const;
  assert.equal(linkFit(OS_OPEN_LIMIT, windows), "open");
  assert.equal(linkFit(OS_OPEN_LIMIT + 1, windows), "copy-only");
  assert.equal(linkFit(OS_OPEN_LIMIT + 1, remote), "copy-only", "the UI's OS is unknown behind a remote");
  assert.equal(linkFit(OS_OPEN_LIMIT + 1, linux), "open");
  assert.equal(linkFit(MAX_LINK, web), "open");
  for (const host of [web, linux, windows, remote]) {
    assert.equal(linkFit(MAX_LINK + 1, host), "too-long");
  }
});

// --- the GitHub address ----------------------------------------------------

test("GitHub remotes in every spelling git writes them", () => {
  const want = { owner: "abap2UI5", repo: "vscode-extension" };
  assert.deepEqual(gitHubRepoOf("https://github.com/abap2UI5/vscode-extension.git"), want);
  assert.deepEqual(gitHubRepoOf("https://github.com/abap2UI5/vscode-extension"), want);
  assert.deepEqual(gitHubRepoOf("https://user@github.com/abap2UI5/vscode-extension/"), want);
  assert.deepEqual(gitHubRepoOf("git@github.com:abap2UI5/vscode-extension.git"), want);
  assert.deepEqual(gitHubRepoOf("ssh://git@github.com/abap2UI5/vscode-extension.git"), want);
  assert.deepEqual(gitHubRepoOf("https://github.com/o/my.repo.git"), { owner: "o", repo: "my.repo" });
  assert.equal(gitHubRepoOf("https://gitlab.com/abap2UI5/vscode-extension.git"), undefined);
  assert.equal(gitHubRepoOf("https://github.com.evil.example/o/r.git"), undefined);
  assert.equal(gitHubRepoOf("/home/me/repo"), undefined);
});

test("raw URLs: segments escaped, a branch's slashes kept", () => {
  assert.equal(
    rawUrl("o", "r", "feature/x", "src/zcl_a.clas.abap"),
    "https://raw.githubusercontent.com/o/r/feature/x/src/zcl_a.clas.abap"
  );
});

test("vscode.dev's vscode-vfs URIs: the default branch, or the ref the authority names", () => {
  assert.equal(
    vfsRawUrl("github", "/abap2UI5/samples/src/zcl_a.clas.abap"),
    "https://raw.githubusercontent.com/abap2UI5/samples/HEAD/src/zcl_a.clas.abap"
  );
  const hex = Buffer.from(JSON.stringify({ v: 1, ref: { type: 4, id: "release/1.52" } })).toString("hex");
  assert.equal(
    vfsRawUrl(`github+${hex}`, "/o/r/src/zcl_a.clas.abap"),
    "https://raw.githubusercontent.com/o/r/release/1.52/src/zcl_a.clas.abap"
  );
  assert.equal(vfsRawUrl("azurerepos", "/o/r/x.clas.abap"), undefined);
  assert.equal(vfsRawUrl("github", "/o/r"), undefined);
  assert.equal(vfsRawUrl("github+zz", "/o/r/a"), undefined);
});

test("the served class counts as the editor's when only line endings or a BOM differ", () => {
  assert.ok(sameSource("﻿a\r\nb\r\n", "a\nb\n"));
  assert.ok(!sameSource("a\nb\n", "a\nb \n"));
});

test("readUpTo reads a body, and gives up past its limit", async () => {
  const body = (text: string) => new Blob([new TextEncoder().encode(text)]).stream();
  assert.equal(await readUpTo(body("Größe"), 100), "Größe");
  assert.equal(await readUpTo(body("x".repeat(200)), 100), undefined);
  assert.equal(await readUpTo(null, 100), "");
});

test("what the user is told names the files, the site and the limit", () => {
  const one = confirmMessage("playground", [{ name: "zcl_a.clas.abap", source: "" }]);
  assert.match(one, /Open zcl_a\.clas\.abap in the Browser Playground\?/);
  assert.match(one, /abap2ui5\.github\.io/);
  const two = confirmMessage("playground", [
    { name: "zcl_a.clas.abap", source: "" },
    { name: "zcl_a.clas.testclasses.abap", source: "" },
  ]);
  assert.match(two, /zcl_a\.clas\.abap and zcl_a\.clas\.testclasses\.abap/);
  assert.match(
    noRawMessage("zcl_a.clas.abap", 40_000, "it is not in a Git repository with a GitHub remote"),
    /too long for a link \(40,000 characters, links stop at 32,000\)\. It can go by its GitHub address instead, but it is not/
  );
});
