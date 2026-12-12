#!/usr/bin/env node
/*
 * Vendors the debugger of abap2UI5/browser-playground into this extension,
 * for the "Local (transpiled)" system's debugger (src/localdebug-host.ts):
 *
 *   src/editor/instrument.mjs  -> src/vendor/playground/instrument.js
 *   src/runtime/debug.mjs      -> src/vendor/playground/debug.js
 *   src/runtime/app-state.mjs  -> src/vendor/playground/app-state.js
 *
 * Why vendored: the playground already debugs transpiled ABAP (its
 * docs/design/debugger.md). The transpiler has no option for statement
 * hooks, so the playground writes them into the transpiler's output, guided
 * by the source mappings and abaplint's statements (instrument.mjs), and its
 * runtime half (debug.mjs) is what those hooks call. The extension's local
 * backend runs the same transpiler's output, so it takes the same two
 * modules rather than a second instrumentation of its own. The playground is
 * a static site, not an npm package, so the code is copied, mechanically, at
 * a recorded COMMIT - the way scripts/vendor-agent.mjs copies mcp-server's
 * agent code.
 *
 * The transformations, and nothing else:
 *   - the sibling imports `./x.mjs` become `./x.js` (this package is
 *     CommonJS for TypeScript, which refuses an `.mjs` import from `.ts`);
 *   - debug.mjs posts its events to a browser worker's page
 *     (`self.postMessage`, only `inWorker`). The local backend is a Node
 *     process, so those two declarations are replaced by a settable sink
 *     (`setDebugSink`) - the one seam the host needs. The replacement is an
 *     exact match: when upstream changes those lines, this script refuses to
 *     vendor rather than guess.
 *
 * Every copy starts with a header naming the repository, the path and the
 * commit; `src/vendor/playground/source.json` records the commit and the
 * sha256 of every file written, and `src/test/playgroundvendor.test.ts`
 * (npm test, offline) fails when a copy no longer matches its hash.
 *
 *   node scripts/vendor-playground.mjs /path/to/browser-playground  (its HEAD)
 *   node scripts/vendor-playground.mjs /path/to/browser-playground --ref <rev>
 *   node scripts/vendor-playground.mjs --ref <sha>                  (GitHub raw)
 *   node scripts/vendor-playground.mjs [/path/to/checkout] --check
 *        (regenerates from the RECORDED commit in memory and fails when a
 *         committed copy differs)
 */
import { execFileSync } from "child_process";
import { createHash } from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { FETCH_TIMEOUT_MS, invokedDirectly } from "./lib/snapshot.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO = "abap2UI5/browser-playground";
const TOOL = "vendor-playground";
const VENDOR_DIR = "src/vendor/playground";
export const SOURCE_RECORD = `${VENDOR_DIR}/source.json`;

/** The modules, upstream path -> vendored path. */
export const MODULES = {
  "src/editor/instrument.mjs": `${VENDOR_DIR}/instrument.js`,
  "src/runtime/debug.mjs": `${VENDOR_DIR}/debug.js`,
  "src/runtime/app-state.mjs": `${VENDOR_DIR}/app-state.js`,
};

/** debug.mjs's transport to the playground's page, and what replaces it. */
export const WORKER_TRANSPORT =
  'const inWorker = typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope;\n' +
  "const post = (message) => {\n" +
  '  if (inWorker) self.postMessage({ type: "debug", ...message });\n' +
  "};\n";
export const NODE_TRANSPORT =
  "// VENDORED CHANGE (scripts/vendor-playground.mjs): the playground posts to\n" +
  "// its page from a browser worker; the local backend's host is a Node process\n" +
  "// that hands every event to the sink it set.\n" +
  "const inWorker = true;\n" +
  "let sink;\n" +
  "export function setDebugSink(fn) {\n" +
  "  sink = fn;\n" +
  "}\n" +
  "const post = (message) => {\n" +
  '  if (sink) sink({ type: "debug", ...message });\n' +
  "};\n";

/** The header every vendored module starts with. */
export function moduleHeader(from, commit) {
  return (
    "/*\n" +
    ` * VENDORED - do not edit. ${REPO} ${from}\n` +
    ` * at commit ${commit},\n` +
    " * copied by scripts/vendor-playground.mjs (`npm run playground-vendor`);\n" +
    " * the changes are the sibling imports ending in .js and, in debug.js, the\n" +
    " * worker transport replaced by a sink. `npm run playground-vendor:check`\n" +
    " * fails when this copy drifts from that commit. Change it upstream, then\n" +
    " * re-vendor.\n" +
    " */\n"
  );
}

/** One upstream module as it is vendored; throws when a transformation no
 *  longer applies. */
export function vendorModule(text, from, commit) {
  let body = text
    .replace(/\r\n/g, "\n")
    .replace(/from "\.\/(instrument|debug|app-state)\.mjs"/g, 'from "./$1.js"');
  if (from === "src/runtime/debug.mjs") {
    const at = body.indexOf(WORKER_TRANSPORT);
    if (at < 0 || body.indexOf(WORKER_TRANSPORT, at + 1) >= 0) {
      throw new Error(
        `${from}: the worker transport is no longer the exact block this script replaces - update WORKER_TRANSPORT/NODE_TRANSPORT after reading the new code`
      );
    }
    body = body.replace(WORKER_TRANSPORT, NODE_TRANSPORT);
  }
  return moduleHeader(from, commit) + body;
}

export const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");

function fail(message, code = 1) {
  console.error(`${TOOL}: ${message}`);
  process.exit(code);
}

function git(local, args) {
  return execFileSync("git", ["-C", local, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function upstream(local, commit) {
  if (local) {
    return { read: async (file) => git(local, ["show", `${commit}:${file}`]) };
  }
  return {
    read: async (file) => {
      const url = `https://raw.githubusercontent.com/${REPO}/${commit}/${file}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (!res.ok) {
        fail(`${url} -> HTTP ${res.status}`, 2);
      }
      return res.text();
    },
  };
}

async function resolveCommit(local, ref) {
  if (/^[0-9a-f]{40}$/.test(ref)) {
    return ref;
  }
  if (local) {
    return git(local, ["rev-parse", `${ref}^{commit}`]).trim();
  }
  const res = await fetch(`https://api.github.com/repos/${REPO}/commits/${ref}`, {
    headers: { accept: "application/vnd.github.sha" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    fail(`cannot resolve ${REPO}@${ref} -> HTTP ${res.status}`, 2);
  }
  return (await res.text()).trim();
}

/** Every vendored file, path -> content, for one commit. */
async function build(local, commit) {
  const src = upstream(local, commit);
  const files = {};
  const from = {};
  for (const [up, out] of Object.entries(MODULES)) {
    try {
      files[out] = vendorModule(await src.read(up), up, commit);
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    }
    from[out] = up;
  }
  const record = {
    note:
      `What scripts/vendor-playground.mjs copied from ${REPO}, at which commit, and ` +
      "the sha256 of every file it wrote. Generated - do not edit; " +
      "src/test/playgroundvendor.test.ts holds the copies to these hashes.",
    repository: REPO,
    commit,
    files: Object.fromEntries(
      Object.keys(files)
        .sort()
        .map((out) => [out, { from: from[out], sha256: sha256(files[out]) }])
    ),
  };
  files[SOURCE_RECORD] = `${JSON.stringify(record, null, 2)}\n`;
  return files;
}

function committedFiles() {
  const out = {};
  const abs = path.join(ROOT, VENDOR_DIR);
  if (fs.existsSync(abs)) {
    for (const f of fs.readdirSync(abs)) {
      if (!f.endsWith(".d.ts")) {
        out[`${VENDOR_DIR}/${f}`] = fs.readFileSync(path.join(abs, f), "utf8");
      }
    }
  }
  return out;
}

if (invokedDirectly(import.meta.url)) {
  const argv = process.argv.slice(2);
  const check = argv.includes("--check");
  const refAt = argv.indexOf("--ref");
  const ref = refAt >= 0 ? argv[refAt + 1] : undefined;
  if (refAt >= 0 && (!ref || ref.startsWith("--"))) {
    fail("--ref needs a value (a commit, tag or branch)");
  }
  const local = argv.find((a, i) => !a.startsWith("--") && !(refAt >= 0 && i === refAt + 1));
  const recordPath = path.join(ROOT, SOURCE_RECORD);
  const recorded = fs.existsSync(recordPath) ? JSON.parse(fs.readFileSync(recordPath, "utf8")).commit : undefined;

  if (check) {
    if (!recorded) {
      fail(`${SOURCE_RECORD} is missing - run \`npm run playground-vendor\` first`);
    }
    const want = await build(local, recorded);
    const have = committedFiles();
    const problems = [];
    for (const [file, text] of Object.entries(want)) {
      if (have[file] === undefined) {
        problems.push(`missing: ${file}`);
      } else if (have[file] !== text) {
        problems.push(`differs from ${REPO}@${recorded.slice(0, 12)}: ${file}`);
      }
    }
    for (const file of Object.keys(have)) {
      if (want[file] === undefined) {
        problems.push(`not vendored from upstream (remove it): ${file}`);
      }
    }
    if (problems.length) {
      console.error(`${TOOL}: the vendored debugger DRIFTED from ${REPO}@${recorded}:`);
      for (const p of problems) {
        console.error(`  ${p}`);
      }
      console.error(
        `Re-vendor with \`npm run playground-vendor -- /path/to/browser-playground --ref ${recorded}\` (or a newer commit) instead of editing the copies.`
      );
      process.exit(1);
    }
    console.log(`playground vendor: up to date with ${REPO}@${recorded.slice(0, 12)} (${Object.keys(want).length} files)`);
  } else {
    if (!local && !ref) {
      fail("name the source - a local checkout (its HEAD is taken) and/or --ref <commit>");
    }
    const commit = await resolveCommit(local, ref || "HEAD");
    const files = await build(local, commit);
    for (const file of Object.keys(committedFiles())) {
      if (files[file] === undefined) {
        fs.rmSync(path.join(ROOT, file));
      }
    }
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(ROOT, file)), { recursive: true });
      fs.writeFileSync(path.join(ROOT, file), text);
    }
    console.log(
      `playground vendor: ${Object.keys(files).length} files from ${REPO}@${commit}` +
        (recorded && recorded !== commit ? ` (was ${recorded.slice(0, 12)})` : "")
    );
  }
}
