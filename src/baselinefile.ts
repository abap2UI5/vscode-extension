import * as fs from "fs";
import * as path from "path";
import { PropertyFinding } from "@abap2ui5/linter/properties";
import { baselineBase, findingKey, migrateKey, updateBaseline } from "@abap2ui5/linter/baseline";
import { cliCollects } from "./checkcore";

/*
 * Reading and appending to the repo's abap2ui5lint baseline file.
 *
 * Split out of `quickfix.ts` for the usual reason in this codebase: that
 * module imports `vscode` and therefore cannot be reached by the node test
 * bundle, while this is plain file handling with a rule worth pinning down -
 * a baseline that does not parse must not be silently replaced.
 */

const NOTE =
  "abap2ui5-linter baseline: findings that existed when the linter " +
  "was adopted. Suppressed on every run; NEW findings still fail, " +
  "a STALE entry fails too. Regenerate with --update-baseline.";

interface Baseline {
  note?: string;
  findings?: Record<string, number>;
  /** The entries marked as the linter's mistake rather than debt: key -> why
   *  the code is correct (`--report-false-positives` writes issues from it). */
  falsePositives?: Record<string, string>;
}

/**
 * The baseline as stored, or an empty one when the file does not exist yet.
 *
 * Throws when the file IS there and does not parse. That distinction is the
 * whole point: treating an unreadable baseline as an absent one would drop
 * every entry it carries on the next write, and a hand-edit or a merge
 * conflict is exactly how a baseline stops parsing.
 */
export function readBaseline(baselineFile: string): Baseline {
  let text: string | undefined;
  try {
    text = fs.readFileSync(baselineFile, "utf8");
  } catch {
    return {};
  }
  // a byte-order mark (Notepad, PowerShell) is no JSON - `loadBaseline` in
  // the linter drops it too, so such a file works in CI
  text = text.replace(/^\uFEFF/, "");
  if (!text.trim()) {
    return {};
  }
  const invalid = (why: string) =>
    new Error(
      `not a valid baseline file (${why}) - fix or delete it, ` +
        "adding to it now would discard every entry it already carries"
    );
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw invalid(String(err));
  }
  // valid JSON and no baseline: written over, whatever it held was gone
  if (!isObject(parsed)) {
    throw invalid("expected a JSON object");
  }
  const baseline = parsed as Baseline;
  if (baseline.findings !== undefined && !isObject(baseline.findings)) {
    throw invalid("'findings' must be an object");
  }
  return baseline;
}

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Resolve the nearest existing ancestor too. On macOS a new nested
 * directory under /var otherwise compares against its /private/var root. */
function realPath(file: string): string {
  let ancestor = path.resolve(file);
  const suffix: string[] = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync(ancestor), ...suffix);
    } catch (error) {
      const parent = path.dirname(ancestor);
      if (parent === ancestor || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      suffix.unshift(path.basename(ancestor));
      ancestor = parent;
    }
  }
}

/**
 * Why `baselineFile` must not be written, or undefined when it may be.
 *
 * The file is whatever the repository's `abap2ui5lint.jsonc` names, and
 * "Add to Baseline" / "Update Baseline" REPLACE it with JSON. Unconfined, a
 * cloned repository saying `"baseline": "../../.config/Code/User/settings.json"`
 * (or committing a symbolic link that goes there) had the editor overwrite a
 * file of the user's on the first click. So it has to lie inside `root` - the
 * workspace folder holding the config - once its links are resolved; without
 * a root there is nothing to confine it to, and nothing is written.
 */
export function baselineWriteRefusal(
  baselineFile: string,
  root: string | undefined
): string | undefined {
  if (!root) {
    return (
      `refusing to write ${baselineFile} - no abap2ui5lint.jsonc in an open ` +
      "folder names it as this file's baseline"
    );
  }
  /* A DANGLING link has no real path to compare: realPath( ) fell back to its
   * own folder, which is inside - and the write then created the link's
   * target, wherever it points. */
  let dangling = false;
  try {
    dangling = fs.lstatSync(baselineFile).isSymbolicLink() && !fs.existsSync(baselineFile);
  } catch {
    // not there at all - an ordinary new file
  }
  if (dangling) {
    return (
      `refusing to write ${baselineFile} - it is a symbolic link to a file that ` +
      "does not exist, and writing through it would create that file wherever " +
      "it points. Remove the link."
    );
  }
  const rel = path.relative(realPath(root), realPath(baselineFile));
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
    return (
      `refusing to write ${baselineFile} - the "baseline" of abap2ui5lint.jsonc ` +
      `lies outside the workspace folder ${root}. Point it at a file inside ` +
      "the repository."
    );
  }
  return undefined;
}

/** Throws the refusal, so no writer below can forget to ask. */
function assertWritable(baselineFile: string, root: string | undefined): void {
  const refusal = baselineWriteRefusal(baselineFile, root);
  if (refusal) {
    throw new Error(refusal);
  }
}

/** The one way a baseline is written: keys sorted for a stable diff, the
 *  stored note preserved, one trailing newline - shared by the append and
 *  the rebuild so the file format cannot fork. The `falsePositives` marks of
 *  `stored` stay for every key that is still an entry, as `--update-baseline`
 *  keeps them: the reason is somebody's own text, and it used to be gone
 *  after the first finding added from the editor. */
function writeBaseline(
  baselineFile: string,
  stored: Baseline,
  findings: Record<string, number>
): { entries: number; findings: number } {
  const sorted: Record<string, number> = {};
  for (const k of Object.keys(findings).sort()) {
    sorted[k] = findings[k];
  }
  const marks: Record<string, string> = {};
  for (const [k, reason] of Object.entries(stored.falsePositives ?? {}).sort()) {
    const key = migrateKey(k);
    if (Object.hasOwn(sorted, key)) {
      marks[key] = reason;
    }
  }
  // the config may name a folder that is not there yet - the CLI creates it
  fs.mkdirSync(path.dirname(baselineFile), { recursive: true });
  fs.writeFileSync(
    baselineFile,
    `${JSON.stringify(
      {
        note: stored.note ?? NOTE,
        findings: sorted,
        ...(Object.keys(marks).length ? { falsePositives: marks } : {}),
      },
      null,
      2
    )}\n`
  );
  return {
    entries: Object.keys(sorted).length,
    findings: Object.values(sorted).reduce((a, b) => a + b, 0),
  };
}

/**
 * The stored entries with every key in the bundled linter's form. Linter
 * 0.9.0 moved the source position ten rules used to write into a key field
 * out of the key (`migrateKey`); its readers map an old key to today's, but
 * an append that kept the old spelling next to the new one the linter would
 * write for the same finding left two keys for one finding - which the CLI
 * reads as one key counted twice and reports as stale. So an append rewrites
 * the file in the form the linter reads AND writes; a rebuild replaces every
 * entry anyway. Counts of keys that become one add up, as the linter's own
 * reader adds them.
 */
function migratedKeys(stored: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, count] of Object.entries(stored)) {
    const migrated = migrateKey(key);
    out[migrated] = (out[migrated] ?? 0) + count;
  }
  return out;
}

/** The keys one file's findings contribute, with their counts - what both the
 *  single-finding append and the whole-file rebuild are made of. */
export function baselineKeys(
  baselineFile: string,
  sourceFile: string,
  findings: readonly PropertyFinding[]
): string[] {
  const rel = path
    .relative(baselineBase(baselineFile), sourceFile)
    .split(path.sep)
    .join("/");
  return findings.map((finding) => findingKey(rel, finding));
}

/**
 * Rewrite the baseline from what the whole workspace reports right now - the
 * editor's form of `--update-baseline`.
 *
 * A REPLACEMENT, not a merge, and that is the point: the CLI fails on a stale
 * entry (one nothing produces any more), so a baseline that only ever grows
 * would be a file nobody can keep green. What it costs is that every waiver
 * here is a waiver of something that exists today, which is exactly the
 * promise a baseline makes.
 *
 * Replaced is what was LOOKED AT: the files handed in and everything under
 * `walked`, the folder the sweep covered. An entry of an existing file
 * elsewhere stays (the linter's own `updateBaseline`) - with only a subfolder
 * of the repository open, the rebuild used to drop every other entry.
 */
export function rebuildBaseline(
  baselineFile: string,
  files: ReadonlyArray<{ file: string; findings: readonly PropertyFinding[] }>,
  root: string | undefined,
  walked: readonly string[] = []
): { entries: number; findings: number } {
  assertWritable(baselineFile, root);
  const raw = readBaseline(baselineFile);
  const counted = updateBaseline(
    new Map(Object.entries(raw.findings ?? {})),
    files.map(({ file, findings }) => ({ file, findings: [...findings] })),
    baselineBase(baselineFile),
    { scope: [...walked] }
  );
  return writeBaseline(baselineFile, raw, Object.fromEntries(counted));
}

/**
 * Appends one finding to the baseline file - the same key and count semantics
 * `--update-baseline` writes, so the CLI recognises the entry. Returns the key
 * that was added. Every writer takes the `root` the file must lie in (see
 * `baselineWriteRefusal`) and throws without touching anything outside it.
 */
export function addToBaseline(
  baselineFile: string,
  sourceFile: string,
  finding: PropertyFinding,
  root: string | undefined
): string {
  return addAllToBaseline(
    baselineFile,
    [{ file: sourceFile, findings: [finding] }],
    root
  )[0];
}

/**
 * Appends many findings with ONE read and ONE write. "Add all findings of
 * this rule" used to call `addToBaseline` per finding - a full parse, sort
 * and rewrite each time, and every write fired the baseline watcher, which
 * re-checks every open document. Returns the keys added, in order.
 */
export function addAllToBaseline(
  baselineFile: string,
  files: ReadonlyArray<{ file: string; findings: readonly PropertyFinding[] }>,
  root: string | undefined
): string[] {
  assertWritable(baselineFile, root);
  const raw = readBaseline(baselineFile);
  const findings = migratedKeys(raw.findings ?? {});
  const added: string[] = [];
  for (const { file, findings: fileFindings } of files) {
    for (const key of baselineKeys(baselineFile, file, fileFindings)) {
      findings[key] = (findings[key] ?? 0) + 1;
      added.push(key);
    }
  }
  if (added.length) {
    writeBaseline(baselineFile, raw, findings);
  }
  return added;
}

/**
 * Does a swept file belong into the baseline of `governing` - would the CLI,
 * run over that config's directory, collect it and read this baseline for it?
 * Not a document without a file, not one another config governs, not one the
 * walk never reaches: an entry for any of those is STALE in CI.
 *
 * Judged from the CONFIG's directory. It used to be the baseline file's own:
 * with `"baseline": "lint/baseline.json"` every source lay "outside", and
 * the rebuild wrote an empty baseline over the one that was there. A key may
 * start with `../` - the CLI writes them so.
 */
export function belongsInBaseline(
  file: { path: string; configFile: string | undefined },
  governing: { configFile: string; ignore?: readonly string[] }
): boolean {
  const root = path.dirname(governing.configFile);
  return (
    file.configFile === governing.configFile &&
    cliCollects(path.relative(root, file.path), { ignore: governing.ignore, root })
  );
}
