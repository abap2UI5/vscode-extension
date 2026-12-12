/*
 * "Open in Browser Playground", "Open in Layout Editor" and "Copy Share
 * Link" - the half that decides, `vscode`-free so the test suite covers it
 * and web-safe (no `Buffer`, no node module) because the web entry registers
 * the commands too.
 *
 * The browser tools hand a class to each other and to this extension
 * (`openlink.ts` reads their `vscode://` link); this is the way back, in the
 * formats the tools read today:
 *
 *   the playground     https://abap2ui5.github.io/browser-playground/#2<payload>
 *   the layout editor  https://abap2ui5.github.io/browser-layout-editor/#playground=2<payload>
 *   either, by address <base>?src=<raw GitHub URL of the class>
 *
 * `2<payload>` is the playground's share fragment (its `src/share/share.mjs`,
 * `encodeFiles`): "2", then base64url without padding of the deflate-raw
 * compressed JSON `[{ name, source }]` - the first file is the app. The
 * layout editor writes and reads the same fragment behind `#playground=`
 * (its `src/handoff.js`, `filesFromPlaygroundFragment`) and edits the first
 * file only. Both tools fetch `?src=` from GitHub's raw hosts themselves.
 *
 * Neither tool limits a link's length (the playground caps what a fragment
 * INFLATES to, 8 MB); the limits here are the way there: MAX_LINK for any
 * link, and OS_OPEN_LIMIT for one VS Code hands to the operating system on
 * Windows without asking first. A source that does not fit
 * is never cut - it goes by its GitHub address, when that address serves
 * exactly the text in the editor, or not at all.
 */

export const PLAYGROUND_URL = "https://abap2ui5.github.io/browser-playground/";
export const LAYOUT_EDITOR_URL = "https://abap2ui5.github.io/browser-layout-editor/";

export type BrowserTool = "playground" | "layout";

export const TOOL_NAMES: Record<BrowserTool, string> = {
  playground: "Browser Playground",
  layout: "Layout Editor",
};

/** The longest link the commands write - far below what the browsers take
 *  (Chromium: 2 MB) and within what a chat message, an issue or a command
 *  line on any OS carries. */
export const MAX_LINK = 32_000;

/** The longest link handed to the operating system's opener without asking
 *  where that is Windows: its shell has refused or cut URLs past ~2048
 *  characters (Chromium's own opener does not even try past 2048), and
 *  behind a remote connection the extension cannot tell which OS opens it.
 *  A longer link is offered for the clipboard, or opened anyway on request -
 *  a cut link is refused by the tool ("could not be read"), never run. */
export const OS_OPEN_LIMIT = 2_000;

/** One file of the hand-over, as the tools name it. */
export interface HandOffFile {
  name: string;
  source: string;
}

/** A class file name the playground accepts as its app: abapGit's, lower
 *  case, no namespace (its `NAME_PATTERN` in `src/editor/files.mjs`). */
const PLAYGROUND_CLASS = /^[a-z][a-z0-9_]*\.clas\.abap$/;

/** The includes of a class the playground opens beside it - in this order. */
export const CLASS_INCLUDES = ["locals_def", "locals_imp", "testclasses"] as const;

/** The include files of `classFile` (`zcl_a.clas.abap` ->
 *  `zcl_a.clas.locals_def.abap`, …). */
export function includeFileNames(classFile: string): string[] {
  return CLASS_INCLUDES.map((include) => classFile.replace(/\.clas\.abap$/i, `.clas.${include}.abap`));
}

/**
 * The name the class travels under: the file's own name in lower case when it
 * is a class file, else the declared class's (`className`, from
 * `classNameOf`). A namespaced class (`/ns/cl_app`, `#ns#cl_app`) has no
 * name the playground takes - an error for the playground, the abapGit file
 * name for the layout editor, which reads only the source.
 */
export function handOffName(
  tool: BrowserTool,
  fileName: string,
  className: string
): { name: string } | { error: string } {
  const base = fileName.replace(/^.*[\\/]/, "").toLowerCase();
  const name = /\.clas\.abap$/.test(base) ? base : `${className.toLowerCase().replace(/\//g, "#")}.clas.abap`;
  if (tool === "playground" && !PLAYGROUND_CLASS.test(name)) {
    return {
      error:
        `The playground opens classes with a plain abapGit name like zcl_my_app.clas.abap - ` +
        `${name} is not one (a namespaced class cannot run there).`,
    };
  }
  return { name };
}

// base64url without padding, the tools' `toBase64Url`: btoa over a binary
// string built a block at a time (spreading a whole array would hit the
// argument-count limit, a character at a time is quadratic in some engines).
const CHUNK = 0x8000;

export function toBase64Url(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + CHUNK)));
  }
  return btoa(parts.join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function deflateRaw(text: string): Promise<Uint8Array> {
  const stream = new Blob([new TextEncoder().encode(text)]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The playground's share fragment for `files` (without `#`): version "2",
 *  then the files - the same JSON the playground's `encodeFiles` writes. */
export async function playgroundFragment(files: HandOffFile[]): Promise<string> {
  const payload = JSON.stringify(files.map(({ name, source }) => ({ name, source })));
  return "2" + toBase64Url(await deflateRaw(payload));
}

/** The link that opens `files` in `tool` from the link itself. The layout
 *  editor takes the first file only, so only that one is packed for it. */
export async function inlineLink(tool: BrowserTool, files: HandOffFile[]): Promise<string> {
  if (tool === "layout") {
    return `${LAYOUT_EDITOR_URL}#playground=${await playgroundFragment(files.slice(0, 1))}`;
  }
  return `${PLAYGROUND_URL}#${await playgroundFragment(files)}`;
}

/**
 * The characters a link may consist of to reach the browser as written.
 * `env.openExternal` takes a `Uri`, and VS Code opens it as
 * `encodeURI(uri.toString(true))`: the percent escapes are DECODED first,
 * so a `%23` (a namespaced file name) becomes a fragment and a `%26` a
 * second parameter. Nothing the commands write needs an escape - a fragment
 * is base64url, a raw URL is checked here before it is used.
 */
const LINK_SAFE = /^[A-Za-z0-9\-._~:/?#=@!$'()*+,;]+$/;

export const survivesOpenExternal = (url: string): boolean => LINK_SAFE.test(url) && !url.includes("&");

/** The link that has `tool` fetch the class from `raw` itself, or undefined
 *  for a raw URL that would not survive the trip unchanged. */
export function srcLink(tool: BrowserTool, raw: string): string | undefined {
  if (!survivesOpenExternal(raw) || raw.includes("?") || raw.includes("#")) {
    return undefined;
  }
  return `${tool === "layout" ? LAYOUT_EDITOR_URL : PLAYGROUND_URL}?src=${raw}`;
}

/** Where a link may be opened from: the web host's browser takes any
 *  length, the desktop hands it to the OS - which on Windows (or an unknown
 *  OS, behind a remote connection) stops at OS_OPEN_LIMIT. */
export type OpenHost = { kind: "web" } | { kind: "desktop"; os: "windows" | "other" | "unknown" };

export function openLimit(host: OpenHost): number {
  return host.kind === "desktop" && host.os !== "other" ? OS_OPEN_LIMIT : MAX_LINK;
}

/** What a link of `length` characters can be used for. */
export type LinkFit = "open" | "copy-only" | "too-long";

export function linkFit(length: number, host: OpenHost): LinkFit {
  if (length > MAX_LINK) {
    return "too-long";
  }
  return length > openLimit(host) ? "copy-only" : "open";
}

// --- the GitHub address of a file -----------------------------------------

/** `owner/repo` of a GitHub remote URL (https, ssh, scp-like), or undefined. */
export function gitHubRepoOf(remote: string): { owner: string; repo: string } | undefined {
  const m =
    /^(?:https:\/\/(?:[^@/]+@)?github\.com\/|ssh:\/\/git@github\.com(?::\d+)?\/|git@github\.com:)([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(
      remote.trim()
    );
  return m ? { owner: m[1], repo: m[2] } : undefined;
}

/** The raw URL of `path` (relative to the repository root, `/`-separated)
 *  at `ref` - each segment escaped, the ref's slashes kept. */
export function rawUrl(owner: string, repo: string, ref: string, path: string): string {
  const seg = (s: string) => s.split("/").filter(Boolean).map(encodeURIComponent).join("/");
  return `https://raw.githubusercontent.com/${owner}/${repo}/${seg(ref)}/${seg(path)}`;
}

/**
 * The raw URL of a file vscode.dev / github.dev opened from GitHub: a
 * `vscode-vfs` URI whose authority is `github`, or `github+<hex of JSON>`
 * naming the ref (`{"v":1,"ref":{"type":…,"id":"main"}}`), and whose path is
 * `/<owner>/<repo>/<path in the repository>`. Without a ref it is the
 * repository's default branch, `HEAD` to raw.githubusercontent.com. Only a
 * candidate: the caller compares what it serves with the editor's text.
 */
export function vfsRawUrl(authority: string, path: string): string | undefined {
  const auth = /^github(?:\+([0-9a-f]+))?$/i.exec(authority);
  const parts = /^\/([^/]+)\/([^/]+)\/(.+)$/.exec(path);
  if (!auth || !parts) {
    return undefined;
  }
  let ref = "HEAD";
  if (auth[1]) {
    try {
      const hex = auth[1];
      let json = "";
      for (let i = 0; i + 1 < hex.length; i += 2) {
        json += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
      }
      const id = (JSON.parse(json) as { ref?: { id?: unknown } }).ref?.id;
      if (typeof id === "string" && id) {
        ref = id;
      }
    } catch {
      return undefined;
    }
  }
  return rawUrl(parts[1], parts[2], ref, parts[3]);
}

/** Whether what GitHub serves is the text in the editor - line endings and
 *  a byte-order mark aside, which neither tool distinguishes. */
export function sameSource(served: string, editor: string): boolean {
  const norm = (s: string) => s.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  return norm(served) === norm(editor);
}

/** A response body, read to at most `limit` bytes; undefined past it. */
export async function readUpTo(body: ReadableStream<Uint8Array> | null, limit: number): Promise<string | undefined> {
  if (!body) {
    return "";
  }
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8");
  let text = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      return text + decoder.decode();
    }
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      return undefined;
    }
    text += decoder.decode(value, { stream: true });
  }
}

// --- what the user is told --------------------------------------------------

/** The question before source leaves the editor for a public website. */
export function confirmMessage(tool: BrowserTool, files: HandOffFile[]): string {
  const what =
    files.length === 1
      ? files[0].name
      : `${files[0].name} and ${files.length - 1 === 1 ? files[1].name : `${files.length - 1} include files`}`;
  return (
    `Open ${what} in the ${TOOL_NAMES[tool]}? The source goes into the address of a page on ` +
    `abap2ui5.github.io and lands in your browser's history. The page reads it in the browser - ` +
    `it is not sent to a server - but do not do this with code that must not leave your company.`
  );
}

/** Why a source cannot travel in a link at all. */
export function tooLongMessage(name: string, length: number): string {
  return `${name} is too long for a link (${length.toLocaleString("en-US")} characters, links stop at ${MAX_LINK.toLocaleString("en-US")}).`;
}

/** The refusal when there is no GitHub address to send instead. */
export function noRawMessage(name: string, length: number, why: string): string {
  return (
    `${tooLongMessage(name, length)} It can go by its GitHub address instead, but ${why}. ` +
    `Commit and push the class to a public GitHub repository, or open the tool and paste the class there.`
  );
}
