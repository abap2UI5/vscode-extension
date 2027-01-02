import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as path from "path";

/*
 * The documentation's links lead somewhere.
 *
 * The README was split into a dozen pages under docs/, and the manifest, the
 * issue forms and the pages link into each other - by relative path inside
 * the repository, and by `github.com/.../blob/main/...` from places that are
 * read outside of it (a setting's description in the Settings editor, an
 * issue form). A renamed page or heading breaks those silently: nothing
 * else follows a link.
 *
 * Checked here: every relative link and every link into this repository's
 * own main branch names a file that exists, and a `#fragment` names a
 * heading of it. Links to other sites are not fetched.
 */

const ROOT = path.join(__dirname, "..");
const OWN = /https:\/\/github\.com\/abap2UI5\/vscode-extension\/(?:blob|tree)\/main\/([A-Za-z0-9_./-]+)(?:#([A-Za-z0-9_-]+))?/g;

const SKIP_DIRS = new Set(["node_modules", "dist", "dist-test", ".git", ".vscode-test", ".vscode-test-web", "coverage"]);

function walk(dir: string, keep: (file: string) => boolean, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, keep, out);
    } else if (keep(full)) {
      out.push(full);
    }
  }
  return out;
}

/** GitHub's anchor of a heading: lower case, punctuation dropped, spaces to
 *  hyphens; a repeated heading gets `-1`, `-2`. */
function anchorsOf(markdown: string): Set<string> {
  const anchors = new Set<string>();
  const seen = new Map<string, number>();
  const prose = markdown.replace(/```[\s\S]*?```/g, "");
  for (const match of prose.matchAll(/^#{1,6}\s+(.*)$/gm)) {
    const text = match[1]
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/`/g, "")
      .trim()
      .toLowerCase();
    const slug = text.replace(/[^\p{L}\p{N}_\- ]/gu, "").replace(/ /g, "-");
    const n = seen.get(slug) ?? 0;
    seen.set(slug, n + 1);
    anchors.add(n === 0 ? slug : `${slug}-${n}`);
  }
  for (const match of markdown.matchAll(/<a\s+(?:id|name)="([^"]+)"/g)) {
    anchors.add(match[1]);
  }
  return anchors;
}

const anchorCache = new Map<string, Set<string>>();
const anchorsIn = (file: string): Set<string> => {
  let anchors = anchorCache.get(file);
  if (!anchors) {
    anchors = anchorsOf(fs.readFileSync(file, "utf8"));
    anchorCache.set(file, anchors);
  }
  return anchors;
};

/** Why a link target is broken, or undefined. */
function broken(target: string, fragment: string | undefined): string | undefined {
  if (!fs.existsSync(target)) {
    return "no such file";
  }
  if (fragment && target.endsWith(".md") && !anchorsIn(target).has(fragment)) {
    return `no heading for #${fragment}`;
  }
  return undefined;
}

const rel = (file: string) => path.relative(ROOT, file).split(path.sep).join("/");
const markdownFiles = walk(ROOT, (file) => file.endsWith(".md"));

test("the heading anchors are GitHub's", () => {
  const anchors = anchorsOf(
    ["# Title", "## In depth", "### `abap2ui5.agent.enablePush`", "## What's new?", "## In depth", "```", "# not a heading", "```"].join("\n")
  );
  assert.deepEqual([...anchors], ["title", "in-depth", "abap2ui5agentenablepush", "whats-new", "in-depth-1"]);
});

test("every relative link in the documentation names a file and a heading that exist", () => {
  assert.ok(markdownFiles.length >= 20, "the markdown files were not found");
  const problems: string[] = [];
  for (const file of markdownFiles) {
    const prose = fs
      .readFileSync(file, "utf8")
      .replace(/```[\s\S]*?```/g, "")
      .replace(/`[^`\n]*`/g, "");
    for (const match of prose.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      const link = match[1];
      if (/^[a-z][a-z0-9+.-]*:/i.test(link)) {
        continue; // another site, mailto:, vscode: - not ours to resolve
      }
      const [linkPath, fragment] = link.split("#");
      const target = linkPath ? path.resolve(path.dirname(file), decodeURIComponent(linkPath)) : file;
      const why = broken(target, fragment);
      if (why) {
        problems.push(`${rel(file)}: (${link}) - ${why}`);
      }
    }
  }
  assert.deepEqual(problems, []);
});

test("every link into this repository's main branch names a file and a heading that exist", () => {
  // read outside the repository: a setting's [Details] link in the Settings
  // editor, an issue form, a message in the editor, the manual
  const sources = [
    path.join(ROOT, "package.json"),
    ...markdownFiles,
    ...walk(path.join(ROOT, ".github"), (file) => /\.ya?ml$/.test(file)),
    ...walk(path.join(ROOT, "src"), (file) => /\.(ts|mjs)$/.test(file) && !file.includes(`${path.sep}vendor${path.sep}`)),
  ];
  const problems: string[] = [];
  let links = 0;
  for (const file of sources) {
    if (file === __filename || rel(file) === "src/test/doclinks.test.ts") {
      continue;
    }
    for (const match of fs.readFileSync(file, "utf8").matchAll(OWN)) {
      links++;
      // a sentence's full stop is no part of the path
      const target = path.join(ROOT, match[1].replace(/[.,]+$/, ""));
      const why = broken(target, match[2]);
      if (why) {
        problems.push(`${rel(file)}: ${match[0]} - ${why}`);
      }
    }
  }
  assert.ok(links >= 10, "the [Details] links of the settings were not found");
  assert.deepEqual(problems, []);
});

test("the issue forms name commands that exist", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
    contributes: { commands: Array<{ title: string; category?: string }> };
  };
  const titles = new Set(manifest.contributes.commands.map((command) => `${command.category ?? "abap2UI5"}: ${command.title}`));
  const forms = walk(path.join(ROOT, ".github", "ISSUE_TEMPLATE"), (file) => /\.ya?ml$/.test(file));
  assert.ok(forms.length >= 2, "the issue forms were not found");
  let named = 0;
  for (const form of forms) {
    // a command is quoted with its category, as the Command Palette shows it
    for (const match of fs.readFileSync(form, "utf8").matchAll(/"(abap2UI5: [^"]+)"/g)) {
      named++;
      assert.ok(titles.has(match[1]), `${rel(form)} names ${match[1]}, which is no command of the extension`);
    }
  }
  assert.ok(named >= 2, "the forms no longer name the diagnostics command");
});
