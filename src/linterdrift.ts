/*
 * linterdrift - "does this project's CI judge with the linter this editor
 * bundles?"
 *
 * The editor checks with the `@abap2ui5/linter` release it was built with;
 * CI runs the project's own - the version its `package.json` installs, or
 * the one a workflow names. When the two differ they judge differently, and
 * nobody notices: consumers have lagged repeatedly (a template pinned a
 * caret range two minor releases behind, a server's range excluded the
 * current linter, a stale local linter turned a gate red). So the project's
 * linter is read from, in this order:
 *
 *   1. what is installed - `node_modules/@abap2ui5/linter/package.json`,
 *   2. what `package.json` declares (any dependency block),
 *   3. what a `.github/workflows/*.yml` names - the GitHub Action
 *      (`abap2UI5/linter@v…`) or an npm/npx spec (`@abap2ui5/linter@…`),
 *
 * and compared with the bundled release: an exact version differs when its
 * major.minor does, a range when it excludes the bundled version. A spec
 * that cannot be judged (a tag like `latest`, a branch, a variable, a git
 * URL) gives no verdict - never a guess.
 *
 * `vscode`-free: the plumbing (`linterdriftview.ts`) reads the files and
 * shows the one notice; every decision is here, with tests.
 */

/** Where the project's linter version was found. */
export type DriftSource = "installed" | "package.json" | "workflow";

/** The project's linter as one of its files states it. */
export interface ProjectLinter {
  source: DriftSource;
  /** The version or range as written there, `v` prefix dropped. */
  spec: string;
  /** The file it was read from, relative to the workspace folder. */
  file: string;
}

/** A disagreement worth the notice. */
export interface LinterDrift {
  bundled: string;
  project: ProjectLinter;
}

const PACKAGE = "@abap2ui5/linter";

// ---------------------------------------------------------------------------
// Versions and ranges - the subset of npm's semver a linter spec uses
// ---------------------------------------------------------------------------

type Version = [number, number, number];

/** `1.2.3` (a `v` prefix and a pre-release/build suffix tolerated) - or
 *  undefined. */
export function parseVersion(text: string): Version | undefined {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+][0-9A-Za-z.-]*)?$/.exec(text.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined;
}

function compare(a: Version, b: Version): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/** A partial version: `1`, `1.2`, `1.2.3`, with `x`/`X`/`*` for a missing
 *  part; undefined parts are wildcards. Undefined for anything else. */
type Partial = { major?: number; minor?: number; patch?: number };

function parsePartial(text: string): Partial | undefined {
  const t = text.trim().replace(/^v/i, "").replace(/[-+][0-9A-Za-z.-]*$/, "");
  if (t === "" || t === "*" || /^x$/i.test(t)) {
    return {};
  }
  const parts = t.split(".");
  if (parts.length > 3) {
    return undefined;
  }
  const out: number[] = [];
  for (const part of parts) {
    if (/^(?:x|\*)$/i.test(part)) {
      break;
    }
    if (!/^\d+$/.test(part)) {
      return undefined;
    }
    out.push(Number(part));
  }
  return { major: out[0], minor: out[1], patch: out[2] };
}

/** Lower bound (inclusive) and upper bound (exclusive) of one comparator. */
type Bounds = { min?: Version; max?: Version; maxIncl?: Version };

function boundsOf(comp: string): Bounds | undefined {
  const m = /^(\^|~>?|>=|<=|>|<|=)?\s*(.*)$/.exec(comp.trim());
  if (!m) {
    return undefined;
  }
  const op = m[1] ?? "";
  const p = parsePartial(m[2]);
  if (!p) {
    return undefined;
  }
  const { major, minor, patch } = p;
  const lo: Version = [major ?? 0, minor ?? 0, patch ?? 0];
  // the exclusive upper end of the partial's own x-range
  const xUpper = (): Version | undefined =>
    major === undefined
      ? undefined
      : minor === undefined
        ? [major + 1, 0, 0]
        : patch === undefined
          ? [major, minor + 1, 0]
          : undefined;
  switch (op) {
    case "^": {
      if (major === undefined) {
        return {};
      }
      const max: Version =
        major > 0 || minor === undefined
          ? [major + 1, 0, 0]
          : minor > 0 || patch === undefined
            ? [0, minor + 1, 0]
            : [0, 0, patch + 1];
      return { min: lo, max };
    }
    case "~":
    case "~>": {
      if (major === undefined) {
        return {};
      }
      return { min: lo, max: minor === undefined ? [major + 1, 0, 0] : [major, minor + 1, 0] };
    }
    case ">=":
      return { min: lo };
    case ">": {
      const upper = xUpper();
      return upper ? { min: upper } : major === undefined ? { max: [0, 0, 0] } : { min: [lo[0], lo[1], lo[2] + 1] };
    }
    case "<=": {
      const upper = xUpper();
      return upper ? { max: upper } : major === undefined ? {} : { maxIncl: lo };
    }
    case "<":
      return major === undefined ? { max: [0, 0, 0] } : { max: lo };
    default: {
      // bare or `=`: exact when full, else the partial's x-range
      if (major === undefined) {
        return {};
      }
      const upper = xUpper();
      return upper ? { min: lo, max: upper } : { min: lo, maxIncl: lo };
    }
  }
}

function within(v: Version, b: Bounds): boolean {
  return (
    (!b.min || compare(v, b.min) >= 0) &&
    (!b.max || compare(v, b.max) < 0) &&
    (!b.maxIncl || compare(v, b.maxIncl) <= 0)
  );
}

/**
 * Does `version` satisfy `range`? `^`, `~`, comparators, x-ranges, hyphen
 * ranges, `||` - the shapes a dependency on the linter is written in.
 * Undefined when the range is not one of them (`latest`, a git URL,
 * `file:`, `workspace:`) - no verdict.
 */
export function satisfies(version: string, range: string): boolean | undefined {
  const v = parseVersion(version);
  if (!v) {
    return undefined;
  }
  const alternatives = range.split("||");
  let any = false;
  for (const alternative of alternatives) {
    const set = alternative.trim();
    let comparators: Bounds[] = [];
    const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(set);
    if (hyphen) {
      const from = boundsOf(`>=${hyphen[1]}`);
      const to = boundsOf(`<=${hyphen[2]}`);
      if (!from || !to) {
        return undefined;
      }
      comparators = [from, to];
    } else {
      // `>= 1.2.0 < 2` - an operator may stand apart from its version
      const tokens = set.replace(/(\^|~>?|>=|<=|>|<|=)\s+/g, "$1").split(/\s+/).filter(Boolean);
      for (const token of tokens.length ? tokens : [""]) {
        const b = boundsOf(token);
        if (!b) {
          return undefined;
        }
        comparators.push(b);
      }
    }
    if (comparators.every((b) => within(v, b))) {
      any = true;
    }
  }
  return any;
}

// ---------------------------------------------------------------------------
// Reading the project's files
// ---------------------------------------------------------------------------

/** The version of an installed package's `package.json` text. */
export function installedVersion(packageJson: string): string | undefined {
  try {
    const version = (JSON.parse(packageJson) as { version?: unknown }).version;
    return typeof version === "string" && parseVersion(version) ? version : undefined;
  } catch {
    return undefined;
  }
}

/** The linter spec a project's `package.json` declares - in whichever
 *  dependency block it is - or undefined. */
export function declaredSpec(packageJson: string): string | undefined {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(packageJson) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  for (const block of [
    "devDependencies",
    "dependencies",
    "optionalDependencies",
    "peerDependencies",
  ]) {
    const deps = raw[block];
    if (deps && typeof deps === "object") {
      const spec = (deps as Record<string, unknown>)[PACKAGE];
      if (typeof spec === "string" && spec.trim()) {
        return spec.trim();
      }
    }
  }
  return undefined;
}

/**
 * The linter specs a workflow names, in file order: the GitHub Action's ref
 * (`uses: abap2UI5/linter@v0`) and every npm/npx spec
 * (`npx @abap2ui5/linter@0.13.2`, `npm i -D "@abap2ui5/linter@^0.13"`).
 * Comment lines are skipped; a spec built from a variable (`$VER`,
 * `${{ … }}`) is no spec.
 */
export function workflowSpecs(yaml: string): string[] {
  const out: string[] = [];
  for (const line of yaml.split(/\r?\n/)) {
    if (/^\s*#/.test(line)) {
      continue;
    }
    const re = /(@abap2ui5\/linter|\babap2UI5\/linter)@([^\s"'`#]+)/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line))) {
      const spec = m[2];
      if (!/[${}]/.test(spec)) {
        out.push(spec);
      }
    }
  }
  return out;
}

/** The project's files as the plumbing read them (undefined: not there). */
export interface ProjectFiles {
  installed?: string;
  packageJson?: string;
  /** `.github/workflows/*.y(a)ml`, path relative to the folder. */
  workflows: ReadonlyArray<{ file: string; text: string }>;
}

/** Every statement of the project's linter version, in the order they are
 *  trusted (installed, declared, workflows). */
export function projectLinters(files: ProjectFiles): ProjectLinter[] {
  const out: ProjectLinter[] = [];
  const installed = files.installed ? installedVersion(files.installed) : undefined;
  if (installed) {
    out.push({
      source: "installed",
      spec: installed,
      file: `node_modules/${PACKAGE}/package.json`,
    });
  }
  const declared = files.packageJson ? declaredSpec(files.packageJson) : undefined;
  if (declared) {
    out.push({ source: "package.json", spec: declared, file: "package.json" });
  }
  for (const { file, text } of files.workflows) {
    for (const spec of workflowSpecs(text)) {
      out.push({ source: "workflow", spec: spec.replace(/^v(?=\d)/, ""), file });
    }
  }
  return out;
}

/**
 * Does one statement disagree with the bundled release? An exact version
 * differs when its major.minor does; a range when it excludes the bundled
 * version. Undefined: no verdict (not a version, not a range).
 */
export function differs(bundled: string, spec: string): boolean | undefined {
  const b = parseVersion(bundled);
  if (!b) {
    return undefined;
  }
  const exact = parseVersion(spec);
  if (exact) {
    return exact[0] !== b[0] || exact[1] !== b[1];
  }
  const ok = satisfies(bundled, spec);
  return ok === undefined ? undefined : !ok;
}

/**
 * The drift to report for a project, or undefined. The FIRST statement that
 * can be judged decides - an installed version is what CI's `npm ci` puts
 * there too, so a workflow line below it is not consulted. Without any
 * judgeable statement (or with no bundled version - a development build),
 * nothing.
 */
export function driftOf(bundled: string, files: ProjectFiles): LinterDrift | undefined {
  for (const project of projectLinters(files)) {
    const verdict = differs(bundled, project.spec);
    if (verdict === undefined) {
      continue;
    }
    return verdict ? { bundled, project } : undefined;
  }
  return undefined;
}

/** What the notice says - both versions, where the project's came from, and
 *  what it means. */
export function driftMessage(drift: LinterDrift, folder?: string): string {
  const { project } = drift;
  const where =
    project.source === "installed"
      ? `installed in ${folder ? `${folder}/` : ""}node_modules`
      : project.source === "package.json"
        ? `${folder ? `${folder}/` : ""}package.json`
        : `${folder ? `${folder}/` : ""}${project.file}`;
  const what = parseVersion(project.spec) ? project.spec : `"${project.spec}"`;
  return (
    `abap2UI5: this editor checks views with linter ${drift.bundled}, but the ` +
    `project's own linter is ${what} (${where}). The two may judge differently - ` +
    "findings here can differ from what CI reports. Align the project's linter " +
    "version (or update the extension) to get the same answers."
  );
}

/** The drift the one notice of a window is about: the first folder's whose
 *  drift was not put away with "Don't Show Again" - taking the first of all,
 *  one dismissed folder silenced every folder after it. */
export function driftToShow<T extends { drift: LinterDrift }>(
  found: readonly T[],
  dismissed: readonly string[]
): T | undefined {
  return found.find(({ drift }) => !dismissed.includes(driftKey(drift)));
}

/** The key "Don't Show Again" stores: the bundled release and the project's
 *  statement - a later, different drift (an extension update, a bump that
 *  went the wrong way) is news again. */
export function driftKey(drift: LinterDrift): string {
  return `${drift.bundled}|${drift.project.source}|${drift.project.spec}`;
}
