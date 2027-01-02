import * as path from "path";
import { renderRuleConfig, severityOf } from "@abap2ui5/linter/findings";
import { usesBuilder } from "./abap";
import { declaresApp, frozenBuilderOf, VIEW_XML_RE } from "./gate";
import { plural } from "./text";
import { unreadSentence } from "./unread";

/*
 * The `vscode`-free decisions behind the view check: what counts as
 * checkable, which command runs the external render gate, what its scratch
 * file must be called, and how its JSON report is read. `viewcheck.ts`
 * keeps the scheduling, the diagnostics and the process spawning - the
 * parts that need an editor - and asks here for everything that does not.
 */

/** A view of its own = a view/fragment XML, or an ABAP source calling the
 *  generic builder's factory - or a frozen builder's, which the gate answers
 *  with the linter's own `frozen-view-builder` finding. "ABAP source" means
 *  the abap language id or an *.abap file name - ABAP extensions differ in
 *  what they register, but a log or markdown file merely QUOTING builder
 *  code must not qualify. What the systemless preview and the mock generator
 *  need: something that builds a view. */
export function isViewSource(
  fileName: string,
  languageId: string | undefined,
  text: string
): boolean {
  if (VIEW_XML_RE.test(fileName)) {
    return true;
  }
  if (!isAbapSource(fileName, languageId)) {
    return false;
  }
  return usesBuilder(text) || frozenBuilderOf(text) !== undefined;
}

function isAbapSource(fileName: string, languageId: string | undefined): boolean {
  return languageId === "abap" || /\.abap$/i.test(fileName);
}

/**
 * Checkable = what the linter's `checkAbapSource` judges: a view source
 * ({@link isViewSource}), an APP class that builds no view (its view comes
 * from another class - CI judges it by the class rules, `declaresApp`), and,
 * under the config's `allClasses`, every `*.clas.abap` that is not a test
 * include (judged by the source-side rules). The view check used to stop at
 * the first, so CI's findings on the other two never reached the editor.
 */
export function isCheckableSource(
  fileName: string,
  languageId: string | undefined,
  text: string,
  opts: { allClasses?: boolean } = {}
): boolean {
  if (isViewSource(fileName, languageId, text)) {
    return true;
  }
  if (!isAbapSource(fileName, languageId)) {
    return false;
  }
  return declaresApp(text) || Boolean(opts.allClasses && isAllClassesFile(fileName));
}

/** Could this document be checkable at all, by name and language alone -
 *  what {@link isCheckableSource} decides before it reads the text. The
 *  live checks ask this first, so a document that can never be one (a log,
 *  a JSON file) costs no `getText( )` per keystroke. */
export function mayBeCheckable(fileName: string, languageId: string | undefined): boolean {
  return VIEW_XML_RE.test(fileName) || isAbapSource(fileName, languageId);
}

/** A file `allClasses` makes CI collect: a `*.clas.abap` that is not a
 *  `*.testclasses.abap` (the linter's walk skips those first). */
export function isAllClassesFile(fileName: string): boolean {
  return /\.clas\.abap$/i.test(fileName) && !/\.testclasses\.abap$/i.test(fileName);
}

/**
 * Would the CLI's directory walk reach this file? `collectFiles` in the
 * linter decides by NAME while walking a repository, and the workspace sweep
 * has to arrive at the same list - a baseline rebuilt from the editor is
 * keyed by file, and an entry for a file the CLI never collects is not
 * inert: it is STALE, and CI fails on it.
 *
 * The walk's rules, mirrored: an entry named `node_modules` or starting with
 * a dot is skipped at every level (a class parked under `.hidden/` is not
 * checked, and neither is `.zcl_app.clas.abap`); a file is a view or a
 * fragment XML, or a `*.clas.abap` that is not a `*.testclasses.abap` (so
 * `*.clas.locals_imp.abap` and `*.prog.abap` are out); and no `ignore` regex
 * of the config matches the path - tested against every directory on the
 * way down as well, because the CLI prunes a matching DIRECTORY before it
 * looks inside. `relPath` is '/'-separated and relative to the directory the
 * CLI walks from (the config's, or the repository root); `root` is that
 * directory's absolute spelling, because a discovered config joins its
 * `paths` onto its own dirname and a pattern may have been written against
 * the absolute form. The content half - does the class call a builder - is
 * `isCheckableSource`'s and stays there.
 */
export function cliCollects(
  relPath: string,
  opts: { ignore?: readonly string[]; root?: string } = {}
): boolean {
  const rel = relPath.replace(/\\/g, "/").replace(/^\.\//, "");
  const segments = rel.split("/").filter((s) => s !== "");
  if (!segments.length) {
    return false;
  }
  if (segments.some((s) => s === "node_modules" || s.startsWith("."))) {
    return false;
  }
  const base = segments[segments.length - 1];
  const named =
    VIEW_XML_RE.test(base) ||
    (base.endsWith(".clas.abap") && !base.endsWith(".testclasses.abap"));
  if (!named) {
    return false;
  }
  const patterns: RegExp[] = [];
  for (const p of opts.ignore ?? []) {
    try {
      patterns.push(new RegExp(p));
    } catch {
      // loadConfig refuses a pattern that does not compile - unreachable
      // through a config the linter accepted, harmless to skip otherwise
    }
  }
  if (!patterns.length) {
    return true;
  }
  const root = opts.root ? opts.root.replace(/\\/g, "/").replace(/\/$/, "") : undefined;
  for (let depth = 1; depth <= segments.length; depth++) {
    const prefix = segments.slice(0, depth).join("/");
    const forms = root ? [prefix, `${root}/${prefix}`] : [prefix];
    if (patterns.some((re) => forms.some((f) => re.test(f)))) {
      return false;
    }
  }
  return true;
}

/** The checker is a CLI working on files, but the document may be unsaved or
 *  not a file on disk at all (the `adt` scheme of the ABAP remote
 *  filesystem) - so the buffer is written to a scratch file first. The name
 *  matters: the checker only looks at `*.clas.abap` and view/fragment XML. */
export function scratchFileName(fileName: string): string {
  const base = path.basename(fileName);
  if (VIEW_XML_RE.test(base) || base.endsWith(".clas.abap")) {
    return base;
  }
  return `${path.parse(base).name}.clas.abap`;
}

// ---------------------------------------------------------------------------
// The external checker command
// ---------------------------------------------------------------------------

export interface CheckerCommand {
  cmd: string;
  args: string[];
  env: Record<string, string>;
  /** true when there is a real local installation to run - false means the
   *  npx fallback, which needs npm on the machine */
  installed: boolean;
}

// `splitCommandLine` lives in `commandline.ts` - a leaf the entry bundle can
// take without the linter this module imports.
export { splitCommandLine } from "./commandline";
import { splitCommandLine } from "./commandline";

/**
 * One argument as the platform's shell swallows it. On Windows the checker is
 * spawned through cmd.exe (npx is a `.cmd`, which Node cannot exec directly),
 * and with `shell: true` Node hands the arguments over unquoted - so a scratch
 * file under `C:\Users\John Smith\AppData\...` arrived as two arguments and
 * the gate answered "no JSON" for everyone whose profile has a space in it.
 * `%` and `!` at least force the quotes; cmd.exe expands `%VAR%` even inside
 * them, which no quoting can prevent. Elsewhere the arg is single-quoted for
 * `sh` - the current callers only use a shell on Windows, but the contract of
 * `RunOptions.shell` is that BOTH platforms are safe.
 */
export function quoteForShell(arg: string, platform: NodeJS.Platform): string {
  if (platform === "win32") {
    // an empty argument returned unquoted disappears entirely under a shell -
    // cmd.exe sees nothing between two spaces, so every argument after it
    // moves up one position
    if (arg === "") {
      return '""';
    }
    if (!/[\s&|<>^()"%!]/.test(arg)) {
      return arg;
    }
    return `"${arg.replace(/"/g, '""')}"`;
  }
  if (arg !== "" && !/[^\w@%+=:,./-]/.test(arg)) {
    return arg;
  }
  return `'${arg.replace(/'/g, "'\\''")}'`;
}

/** Everything the command resolution reads - handed in, so the decision
 *  itself needs neither settings nor a filesystem. */
export interface CheckerCommandInput {
  /** The `viewCheck.command` setting. */
  explicit: string;
  /** A render gate installed via "Install Render Gate", when present. */
  installedGate?: { cli: string; browsersPath: string };
  /** The `mcp.reposRoot` setting. */
  reposRoot: string;
  /** The checkout names probed under the repos root, `cli.mjs` inside. */
  checkoutDirs: readonly string[];
  exists: (file: string) => boolean;
  /** The release commit of the bundled linter (`LINTER_COMMIT`, stamped by
   *  esbuild.js from `linterRelease`) - what the npx fallback is pinned to.
   *  Empty in a dev build with nothing stamped. */
  linterCommit?: string;
}

/** The npx spec of the linter the last-resort fallback runs: the release
 *  commit this build ships when it is stamped, the repository's default
 *  branch only in a dev build without one. Unpinned, an installed extension
 *  ran whatever the linter's main said that day - code nobody had tested
 *  with this build, fetched and executed on a setting a repository can
 *  switch on. */
export function linterNpxSpec(commit: string | undefined): string {
  const pinned = (commit ?? "").trim();
  return /^[0-9a-f]{40}$/.test(pinned)
    ? `github:abap2UI5/linter#${pinned}`
    : "github:abap2UI5/linter";
}

/** The command used to run the external checker CLI for the render gate. An
 *  explicit setting wins; then a gate installed via "Install Render Gate";
 *  then a local linter checkout under the repos root (both run
 *  with VS Code's own Node.js); npx fetching from GitHub - at the bundled
 *  linter's release commit - is the last resort. */
export function resolveCheckerCommand(input: CheckerCommandInput): CheckerCommand {
  const explicit = input.explicit.trim();
  if (explicit) {
    const [cmd, ...args] = splitCommandLine(explicit);
    return { cmd, args, env: {}, installed: true };
  }
  if (input.installedGate) {
    return {
      cmd: "node",
      args: [input.installedGate.cli],
      env: { PLAYWRIGHT_BROWSERS_PATH: input.installedGate.browsersPath },
      installed: true,
    };
  }
  const root = input.reposRoot.trim();
  if (root) {
    for (const dir of input.checkoutDirs) {
      const cli = path.join(root, dir, "cli.mjs");
      if (input.exists(cli)) {
        return { cmd: "node", args: [cli], env: {}, installed: true };
      }
    }
  }
  return {
    cmd: "npx",
    args: ["--yes", linterNpxSpec(input.linterCommit)],
    env: {},
    installed: false,
  };
}

/** The extension host often runs with a minimal PATH (a GUI-launched VS Code
 *  on macOS misses /usr/local/bin and the Homebrew prefix) - the usual reason
 *  spawning npx fails. Returns the PATH value to spawn with. */
export function augmentedPath(
  platform: NodeJS.Platform,
  currentPath: string | undefined
): string | undefined {
  if (platform === "win32") {
    return currentPath;
  }
  const parts = (currentPath ?? "").split(path.delimiter);
  for (const p of ["/usr/local/bin", "/opt/homebrew/bin"]) {
    if (!parts.includes(p)) {
      parts.push(p);
    }
  }
  return parts.join(path.delimiter);
}

/** The directory a checker child is started in.
 *
 *  `spawn` reports ENOENT for a cwd that does not exist exactly as it does for
 *  a missing executable, and names the COMMAND in both messages. So a working
 *  directory that is not on disk reads as "node could not be started", which
 *  sends the reader after the runtime and offers them an install that cannot
 *  fix it - the render gate then reinstalls, fails the same way, and offers
 *  again.
 *
 *  A document opened through ADT is that case: its workspace folder is a
 *  `repotree-v1` path, not a directory. `committedText` in viewpreview.ts
 *  already guards the same way; this is the call site that did not.
 *
 *  `exists` is injected so this is decidable without touching a disk.
 */
export function checkerCwd(
  folder: { fsPath: string; scheme: string } | undefined,
  home: string,
  exists: (dir: string) => boolean
): string {
  if (!folder || folder.scheme !== "file" || !exists(folder.fsPath)) {
    return home;
  }
  return folder.fsPath;
}

// ---------------------------------------------------------------------------
// The status bar's one line
// ---------------------------------------------------------------------------

export interface FindingCounts {
  errors: number;
  warnings: number;
  hints: number;
  /** How many of them `fixAll` would correct mechanically. */
  fixable: number;  /** Places the view checker could not read (`unread.ts`) - not findings:
   *  nothing was judged there. Optional, 0 when absent. */
  unread?: number;
}

/**
 * What the status bar says about the current file.
 *
 * The Problems panel already lists the findings - mixed in with whatever the
 * ABAP extension, the XML language server and everything else reports, which
 * is exactly why a count of OUR findings is worth one line: it answers "is
 * this file clean?" without opening a panel and reading it.
 *
 * Clean says so out loud rather than going blank. A silent status bar is
 * indistinguishable from a check that is not running, and "did it even look at
 * this file?" is the question the check's own absence would raise.
 */
export function findingsBarText(counts: FindingCounts): string {
  const { errors, warnings, hints, fixable } = counts;
  const unread = counts.unread ?? 0;
  const total = errors + warnings + hints;
  // what the checker could not read rides along, apart from the findings:
  // a clean file with an unread value is clean only as far as it was read
  const notRead = unread ? ` $(eye-closed) ${unread}` : "";
  if (!total) {
    return `$(check) abap2UI5${notRead}`;
  }
  const parts = [
    errors ? `$(error) ${errors}` : "",
    warnings ? `$(warning) ${warnings}` : "",
    hints ? `$(info) ${hints}` : "",
    fixable ? `$(wrench) ${fixable}` : "",
  ].filter(Boolean);
  return parts.join(" ") + notRead;
}

/** The sentence under it - the counts spelled out, plus what a click does. */
export function findingsBarTooltip(counts: FindingCounts): string {
  // the counts never say what a click does, so the tooltip has to
  const CLICK = " Click to open the abap2UI5 Findings view.";
  const { errors, warnings, hints, fixable } = counts;
  const total = errors + warnings + hints;
  const notRead = unreadSentence(counts.unread ?? 0);
  if (!total) {
    return (
      `abap2UI5 view check: nothing found in this file.` +
      (notRead ? ` ${notRead}` : "") +
      CLICK
    );
  }
  const spelled = [
    errors ? `${errors} error${errors === 1 ? "" : "s"}` : "",
    warnings ? `${warnings} warning${warnings === 1 ? "" : "s"}` : "",
    hints ? `${hints} hint${hints === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  return (
    `abap2UI5 view check: ${spelled.join(", ")}.` +
    (fixable
      ? ` ${fixable} of them can be corrected mechanically.`
      : " None of them can be corrected mechanically.") +
    (notRead ? ` ${notRead}` : "") +
    CLICK
  );
}

// ---------------------------------------------------------------------------
// The screenshot run behind the systemless preview
// ---------------------------------------------------------------------------

/** A viewport as the CLI takes it - or a comma-separated list of them, which
 *  is the device matrix: `1280x900`, `390x844,1280x900`. */
export const VIEWPORT_RE = /^\d{2,5}x\d{2,5}(?:\s*,\s*\d{2,5}x\d{2,5})*$/i;
/** A UI5 theme name - a resource path inside the runtime, so an identifier. */
const THEME_RE = /^[a-z][a-z0-9_]*$/i;

export interface ScreenshotRequest {
  /** The file to photograph - the scratch copy of the buffer. */
  target: string;
  /** Where the PNG goes; several views number the name from here. */
  out: string;
  theme: string;
  viewport: string;
  /** Preview data file - the model the picture is rendered with. */
  model?: string;
}

/**
 * The linter call behind the preview. A bad theme or viewport falls back to
 * the CLI's own default rather than being passed on: the CLI would refuse the
 * whole run (exit 2), and a settings typo must not turn the preview into an
 * error message about argument syntax.
 */
export function screenshotArgs(request: ScreenshotRequest): string[] {
  const args = [request.target, "--screenshot", request.out];
  if (THEME_RE.test(request.theme)) args.push("--screenshot-theme", request.theme);
  if (VIEWPORT_RE.test(request.viewport)) {
    args.push("--screenshot-size", request.viewport.replace(/\s+/g, ""));
  }
  if (request.model) args.push("--screenshot-model", request.model);
  return args;
}

/**
 * What one written picture is OF, read back from the name the CLI gave it.
 *
 * The CLI names its files rather than reporting a structure - one path per
 * line is the whole machine contract - so the viewport and the document index
 * come back out of the name. Anything unrecognised keeps the bare file name,
 * which is still a truthful label.
 */
export function shotLabel(file: string, sizes: number): string {
  const name = file.replace(/^.*[\\/]/, "").replace(/\.png$/i, "");
  const size = /-(\d{2,5}x\d{2,5})$/.exec(name);
  const rest = size ? name.slice(0, -size[0].length) : name;
  const doc = /-(\d+)$/.exec(rest);
  const parts = [
    size && sizes > 1 ? size[1] : "",
    doc ? `view ${doc[1]}` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : `${name}.png`;
}

/** How many viewports a `viewport` setting asks for. */
export function viewportCount(viewport: string): number {
  return VIEWPORT_RE.test(viewport) ? viewport.split(",").length : 1;
}

/** The written PNG paths - the CLI prints those and nothing else on stdout,
 *  which is the whole machine contract of `--screenshot`. */
export function parseScreenshotOutput(stdout: string): string[] {
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /\.png$/i.test(line));
}

/**
 * Whether the resolved checker is simply too old to know the flag. The pinned
 * render gate is a release behind the linter's main branch for most of its
 * life, so "it does not do that yet" is a NORMAL state here and deserves the
 * one message that helps (update the gate) rather than the CLI's usage text.
 */
export function screenshotUnsupported(stderr: string): boolean {
  return /unknown option '--screenshot/.test(stderr);
}

/** The render errors the CLI reported alongside the pictures. They arrive on
 *  stderr as `abap2ui5lint: <file> - <what>`; the file is the scratch copy and
 *  says nothing to the reader, so only the message survives. */
export function parseScreenshotErrors(stderr: string): string[] {
  const out: string[] = [];
  for (const line of stderr.split(/\r?\n/)) {
    const hit = /^abap2ui5lint: .*? - (.+)$/.exec(line.trim());
    if (hit) out.push(hit[1]);
  }
  return out;
}

/**
 * What the view-preview panel shows after a refresh that THREW (a scratch
 * file that could not be written, a checker that could not be resolved): the
 * last pictures kept, the reason above them - and no `busy`. The panel is
 * painted busy before the render starts, and a refresh that ended in its
 * catch used to only log, so the panel said "rendering…" over the old
 * pictures until the next save, with nothing on screen saying why.
 */
export function failedPreviewState<S>(
  shown: { shots: S[]; errors: string[] },
  err: unknown
): { shots: S[]; errors: string[]; problem: string } {
  const why = err instanceof Error ? err.message : String(err);
  return {
    shots: shown.shots,
    errors: shown.errors,
    problem: `The preview could not be rendered - ${why}. Saving again runs it afresh.`,
  };
}

// ---------------------------------------------------------------------------
// What "fix all" would do
// ---------------------------------------------------------------------------

export interface PlannedFix {
  start: number;
  end: number;
  text: string;
}

/**
 * Every mechanical fix of a set of findings, as one ordered, non-overlapping
 * list - what a "fix all" run applies, and therefore also what the code lens
 * counts before anything is applied.
 *
 * Overlapping spans are left for the next run rather than resolved by
 * guesswork: the same rule the CLI's `--fix` follows, which is why both are
 * expected to be run until they report nothing. Zero-length insertions at the
 * position the previous fix ended still make it in - they touch nothing that
 * was already rewritten.
 */
export function plannedFixes(
  findings: Array<{ fixes?: PlannedFix[] }>
): PlannedFix[] {
  const planned: PlannedFix[] = [];
  let cursor = 0;
  const all = findings
    .flatMap((f) => f.fixes ?? [])
    .sort((a, b) => a.start - b.start || a.end - b.end);
  for (const fix of all) {
    if (fix.start < cursor) {
      continue;
    }
    planned.push(fix);
    cursor = fix.end;
  }
  return planned;
}

/** The rule whose fix is a line-ending change, not a set of spans. */
export const CRLF_RULE = "crlf-line-ending";

/**
 * What a set of findings' fixes become in the EDITOR - `plannedFixes( )`, with
 * the one rule whose spans an editor cannot apply taken out.
 *
 * `crlf-line-ending` fixes a CRLF file by deleting every `\r`, one span each.
 * That is right for `--fix`, which rewrites the text, and a no-op in VS Code:
 * a position cannot address the gap between `\r` and `\n` (`positionAt`
 * clamps an offset there to the end of the line), so each deletion arrived
 * as an EMPTY range and the lightbulb's "fix crlf-line-ending" - and every
 * "fix all" that included it - changed nothing and left the warning
 * standing. The editor's own way to say "this file is LF" is a line-ending
 * change of the document (`TextEdit.setEndOfLine`), which `toLf` asks for;
 * the caller writes it.
 *
 * `findings` counts the findings the plan resolves - the CRLF one included -
 * for the "fix all N findings" title; `byLineEnding` how many of them the
 * line-ending change resolves rather than a span.
 */
export function editorFixPlan(
  findings: Array<{ type?: string; fixes?: PlannedFix[] }>
): { spans: PlannedFix[]; toLf: boolean; findings: number; byLineEnding: number } {
  const crlf = findings.filter((f) => f.type === CRLF_RULE && f.fixes?.length);
  const rest = findings.filter((f) => f.type !== CRLF_RULE);
  const spans = plannedFixes(rest);
  const applied = new Set(spans);
  const covered = rest.filter((f) => (f.fixes ?? []).some((fix) => applied.has(fix))).length;
  return {
    spans,
    toLf: crlf.length > 0,
    findings: covered + crlf.length,
    byLineEnding: crlf.length,
  };
}

/**
 * What the workspace fix says it did. Its tally used to add the edits up -
 * every span, plus one for the line-ending change of each CRLF file - so a
 * finding fixed by two spans counted twice and "converted this file to LF"
 * counted as one more fix beside them. It counts FINDINGS now (what the
 * per-file "fix all N findings" counts too), and names the line-ending
 * change separately.
 */
export function workspaceFixSummary(t: { fixed: number; toLf: number; files: number }): string {
  const parts: string[] = [];
  if (t.fixed) {
    parts.push(plural(t.fixed, "fix"));
  }
  if (t.toLf) {
    parts.push(`${t.toLf} changed to LF line endings`);
  }
  return `edited ${plural(t.files, "file")}: ${parts.join(", ") || "nothing"}`;
}

/**
 * The lightbulb title of one finding's fix: "abap2UI5: fix <rule> on
 * <subject>", the subject being what changes.
 *
 * `member ?? value` used to be the subject, and for the line-keyed rules
 * neither is a name: the pinned linter keyed `trailing-whitespace` and
 * `source-line-too-long` by the line number in `member` ("fix
 * trailing-whitespace on 12"), and the next one moves it to `dedupe`, which
 * left `value` - the count of blanks - as the subject ("fix
 * trailing-whitespace on 3"). So a subject made of digits alone is no
 * subject; a single-span fix then says which LINE it changes, and a fix of
 * many spans (every `\r` of the file) says nothing it cannot back up.
 */
export function fixTitle(finding: {
  type: string;
  member?: unknown;
  value?: unknown;
  line?: number;
  fixes?: unknown[];
}): string {
  const named = [finding.member, finding.value]
    .filter((v): v is string | number => typeof v === "string" || typeof v === "number")
    .map((v) => String(v).trim())
    .find((v) => v !== "" && !/^\d+$/.test(v));
  if (named) {
    return `abap2UI5: fix ${finding.type} on ${named}`;
  }
  if (typeof finding.line === "number" && finding.line > 0 && (finding.fixes?.length ?? 0) === 1) {
    return `abap2UI5: fix ${finding.type} on line ${finding.line}`;
  }
  return `abap2UI5: fix ${finding.type}`;
}

// ---------------------------------------------------------------------------
// The render gate's report
// ---------------------------------------------------------------------------

export interface RenderResult {
  renderErrors: string[];
  skippedRender: boolean;
}

export type RenderReportParse =
  | { ok: true; result: RenderResult }
  | { ok: false; reason: "no-json" | "broken-json" | "not-rendered"; detail?: string };

/**
 * What became of the render half of one view check.
 *
 * The property gate always answers; the render gate may not - it can be
 * missing, busy being installed, killed on a timeout, or return something
 * that is not a report. Every one of those is a check that ran HALF, and the
 * only honest way to announce it is to say so - which needs the outcome as a
 * value rather than an empty `renderErrors` array indistinguishable from a
 * clean render.
 */
export type RenderGateOutcome =
  /** The gate ran and reported. */
  | "ok"
  /** The gate itself declined: the view is built in helper methods. */
  | "skipped-helpers"
  /** Not started: its checker could not be spawned earlier in this session. */
  | "skipped-not-started"
  /** Not started: an install of the gate is running right now. */
  | "skipped-busy"
  /** Started and killed after the deadline. */
  | "timeout"
  /** Started but could not be spawned at all. */
  | "spawn-failed"
  /** Ran, but produced no JSON or broken JSON. */
  | "no-report"
  /** Abandoned because the buffer moved on or a newer check superseded it. */
  | "abandoned"
  /** Not started: the repo's `abap2ui5lint.jsonc` says `render: false`, so
   *  CI does not render either - a "passed" here would claim a gate the
   *  repository switched off. */
  | "off-by-config"
  /** Not started: the workspace is not trusted (Restricted Mode), and the
   *  render gate starts an external process over the repository's code. */
  | "skipped-untrusted";

/**
 * The parenthesis appended to what the check says about itself, so a "view
 * check passed" never covers a half that did not run. Empty when the render
 * gate did report - there is nothing to qualify then.
 */
export function renderGateNote(outcome: RenderGateOutcome): string {
  switch (outcome) {
    case "ok":
      return "";
    case "skipped-helpers":
      return " (render gate skipped - view built in helper methods)";
    case "skipped-not-started":
      return " (render gate skipped - its checker could not be started)";
    case "skipped-busy":
      return " (render gate skipped - it is being installed)";
    case "timeout":
      return " (render gate skipped - it timed out)";
    case "spawn-failed":
      return " (render gate skipped - its checker could not be started)";
    case "no-report":
      return " (render gate skipped - it produced no report)";
    case "abandoned":
      return " (render gate skipped - superseded by a newer check)";
    case "off-by-config":
      return " (render gate off by config)";
    case "skipped-untrusted":
      return " (render gate skipped - the workspace is not trusted)";
  }
}

/** What became of the render errors after the repo's `rules['render-error']`
 *  entry had its say - the linter's own application, replicated for a gate
 *  that ran on a scratch copy of the file (see `settleRenderErrors`). */
export interface SettledRenderErrors {
  renderErrors: string[];
  /** The severity the entry re-weighs a render error to, when it names one. */
  severity?: FindingSeverity;
  /** How many errors the entry waived (`false`, or a matching `exclude`). */
  waived: number;
  /** The file is excluded and rendered clean - the CLI calls that out as a
   *  stale waiver to remove. */
  staleWaiver: boolean;
}

/**
 * Applies `rules['render-error']` to a render gate's answer the way the
 * linter's `checkFiles` does - `false` and a matching `exclude` drop the
 * errors, a severity decides what one counts as.
 *
 * The CLI applies this itself, but it is run here on a SCRATCH COPY of the
 * buffer in the temp directory: its `exclude` patterns are then matched
 * against `/tmp/abap2ui5-viewcheck-…/zcl_app.clas.abap` and match nothing,
 * so a file the repository waived kept its render error in the editor. So
 * the entry is applied again, over the spellings of the REAL file - absolute
 * and config-relative, exactly the two the property gate tries for the other
 * rules. `rendered` says whether the gate actually loaded the view; only then
 * can an excluded, clean file be a stale waiver.
 */
export function settleRenderErrors(
  renderErrors: readonly string[],
  rules: Record<string, unknown> | undefined,
  files: readonly (string | undefined)[],
  rendered = true
): SettledRenderErrors {
  const rc = renderRuleConfig(rules);
  if (!rc) {
    return { renderErrors: [...renderErrors], waived: 0, staleWaiver: false };
  }
  const forms = files.filter((f): f is string => !!f);
  for (const f of [...forms]) {
    if (f.includes("\\")) {
      forms.push(f.replace(/\\/g, "/"));
    }
  }
  const excluded =
    rc.off === true ||
    (rc.exclude?.some((re) => forms.some((f) => re.test(f))) ?? false);
  if (excluded) {
    return {
      renderErrors: [],
      waived: renderErrors.length,
      staleWaiver: !rc.off && rendered && renderErrors.length === 0,
    };
  }
  const severity = rc.severity;
  return {
    renderErrors: [...renderErrors],
    severity:
      severity === "error" || severity === "warning" || severity === "hint"
        ? severity
        : undefined,
    waived: 0,
    staleWaiver: false,
  };
}

// ---------------------------------------------------------------------------
// What may be executed out of a downloaded render-gate bundle
// ---------------------------------------------------------------------------

/** Everything the trust decision reads about one downloaded bundle. */
export interface BundleTrustInput {
  /** The url it came from - only reported, never fetched here. */
  url: string;
  /** SHA-256 of the bytes that were actually written, lower-case hex. */
  actual: string;
  /** The `<bundle>.sha256` sibling asset, when the publisher publishes one. */
  published?: string;
  /** The digest remembered for this url from an earlier verified install. */
  remembered?: string;
  /** The digest this BUILD records for the per-commit bundle
   *  (`linterRelease.bundleSha256`, reviewed in the bump's pull request and
   *  shipped inside the extension). Never set for the rolling tag. */
  pinned?: string;
  /** True for the ROLLING tag, which is republished on every linter merge -
   *  a changed digest there is expected, not an alarm. */
  rolling: boolean;
}

export type BundleTrustDecision =
  | {
      accept: true;
      reason: "pinned-match" | "published-match" | "first-install" | "unchanged" | "rolling-moved";
      /** What the log says about the decision. */
      log: string;
    }
  | {
      accept: false;
      reason: "pinned-mismatch" | "published-mismatch" | "immutable-moved";
      /** Why nothing was installed - shown to the user. */
      message: string;
    };

const shortDigest = (hex: string): string => hex.slice(0, 12);

/**
 * What this build is willing to execute from a downloaded archive.
 *
 * The bundle is fetched over HTTPS and then extracted and run with VS Code's
 * Node - so whoever can change that release asset chooses code that runs on
 * every machine that installs the gate. Pinning the URL to a per-commit tag
 * pins WHICH asset, not WHAT IS IN IT.
 *
 * Three checks:
 *
 * 0. The digest the build itself carries, for the per-commit url. It came
 *    into the repository with the linter bump, was reviewed there, and
 *    ships inside the extension - so it does not sit beside the bundle, and
 *    replacing the release asset does not move it. With it a FIRST install
 *    is checked too; it is the strongest word and is asked first.
 * 1. Trust-on-first-use, per url. A per-commit tag is supposed to be
 *    IMMUTABLE, so the same url answering with different bytes than last time
 *    is precisely the signal worth stopping on - it cannot happen by accident,
 *    and nothing published beside the bundle overrides it (the checksum asset
 *    sits in the same release, replaceable by the same hands).
 * 2. A `<bundle>.sha256` sibling asset, when the linter publishes one: a
 *    mismatch is refused outright, and for the rolling tag, whose bytes move
 *    by design, it is the only check there is. (It does not publish one
 *    today; this closes the gap the moment it does, with no release here.)
 *
 * Without the build's digest (the rolling tag, a dev build, a record that
 * lags) neither of the last two protects a first install against a bundle
 * that was already tampered with; say so rather than implying otherwise.
 *
 * The decision is a pure function because it IS the security policy - the
 * download, the global state and the progress notification around it are
 * plumbing, and a policy nothing can call without a running editor is a policy
 * nothing tests.
 */
export function bundleTrust(input: BundleTrustInput): BundleTrustDecision {
  const { actual, published, remembered, rolling, pinned } = input;
  if (!rolling && pinned) {
    if (pinned !== actual) {
      return {
        accept: false,
        reason: "pinned-mismatch",
        message:
          "bundle is not the one this version of the extension was built against: " +
          `expected sha256 ${shortDigest(pinned)}…, the download hashes to ${shortDigest(actual)}…. ` +
          "That URL names one immutable linter commit, so its content should never differ. " +
          "Nothing was installed.",
      };
    }
    return {
      accept: true,
      reason: "pinned-match",
      log: `render-gate: bundle sha256 ${shortDigest(actual)}… is the one this build records`,
    };
  }
  /* The immutable url's remembered digest is checked FIRST. The `.sha256`
   * sibling is fetched from the same release as the bundle, so whoever can
   * replace the one asset can replace the other, and a published checksum
   * that agreed with moved bytes used to override what this machine had
   * verified and installed from the very same url - the one case trust on
   * first use exists to catch. For a per-commit url the bytes may not move,
   * published checksum or not. The rolling tag moves by design; there the
   * published checksum is the stronger word (below). */
  if (!rolling && remembered && remembered !== actual) {
    return {
      accept: false,
      reason: "immutable-moved",
      message:
        "bundle changed since it was last installed from the same URL. That URL " +
        "names one immutable linter commit, so its content should never move" +
        (published === actual
          ? " - and a published checksum that agrees with the new bytes does not make it move legitimately"
          : "") +
        `. Expected ${shortDigest(remembered)}…, got ${shortDigest(actual)}…. ` +
        "Nothing was installed.",
    };
  }
  if (published) {
    if (published !== actual) {
      return {
        accept: false,
        reason: "published-mismatch",
        message:
          `bundle checksum mismatch - the published sha256 is ${shortDigest(published)}… ` +
          `but the download hashes to ${shortDigest(actual)}…. Nothing was installed.`,
      };
    }
    return {
      accept: true,
      reason: "published-match",
      log: `render-gate: bundle sha256 ${shortDigest(actual)}… matches the published checksum`,
    };
  }

  if (remembered && remembered !== actual) {
    if (!rolling) {
      return {
        accept: false,
        reason: "immutable-moved",
        message:
          "bundle changed since it was last installed from the same URL. That URL " +
          "names one immutable linter commit, so its content should never move. " +
          `Expected ${shortDigest(remembered)}…, got ${shortDigest(actual)}…. ` +
          "Nothing was installed.",
      };
    }
    return {
      accept: true,
      reason: "rolling-moved",
      log:
        `render-gate: rolling bundle moved since the last install ` +
        `(${shortDigest(remembered)}… -> ${shortDigest(actual)}…) - expected for a rolling tag; ` +
        `bundle sha256 ${shortDigest(actual)}…`,
    };
  }

  return {
    accept: true,
    reason: remembered ? "unchanged" : "first-install",
    log:
      `render-gate: bundle sha256 ${shortDigest(actual)}…` +
      (remembered
        ? " (unchanged since the last install)"
        : " (first install from this URL)"),
  };
}

/** Reads the render gate's stdout: the first `{` starts the JSON report
 *  (anything before it is npm/npx noise), `results[0]` carries the answer. */
export function parseRenderReport(stdout: string): RenderReportParse {
  const start = stdout.indexOf("{");
  if (start < 0) {
    return { ok: false, reason: "no-json" };
  }
  try {
    const report = JSON.parse(stdout.slice(start)) as {
      results?: Array<{ renderErrors?: string[]; skippedRender?: boolean }>;
      stats?: { documents?: number; rendered?: number; renderSkipped?: number };
    };
    const r = report.results?.[0];
    /* A linter without its render runtime (@abap2ui5/linter-render) does not
     * fail when --render is not given - it skips the gate and reports a clean
     * result: no renderErrors, skippedRender false. Read as it stands, that is
     * "passed" for a view nothing rendered. The stats tell the two apart: a
     * view (documents > 0) that was neither rendered nor skipped did not go
     * through the gate. A report without the counters (an older linter) is
     * read as before. */
    const st = report.stats;
    if (
      st &&
      typeof st.rendered === "number" &&
      (st.documents ?? 0) > 0 &&
      st.rendered === 0 &&
      (st.renderSkipped ?? 0) === 0 &&
      !r?.skippedRender &&
      !(r?.renderErrors ?? []).length
    ) {
      return { ok: false, reason: "not-rendered" };
    }
    return {
      ok: true,
      result: {
        renderErrors: r?.renderErrors ?? [],
        skippedRender: r?.skippedRender ?? false,
      },
    };
  } catch (err) {
    return { ok: false, reason: "broken-json", detail: String(err) };
  }
}

// ---------------------------------------------------------------------------
// The findings view: what the workspace reports, by rule
// ---------------------------------------------------------------------------

export type FindingSeverity = "error" | "warning" | "hint";

const FINDING_SEVERITIES: ReadonlySet<string> = new Set(["error", "warning", "hint"]);

/**
 * The severity a finding is SHOWN with, always one of the three the
 * diagnostics map knows. The linter's `applyRules` copies a `rules` entry's
 * severity onto the finding as written, and `viewCheck.rules` is not
 * validated the way `abap2ui5lint.jsonc` is - so `"unknown-property":
 * "critical"` used to reach `DIAGNOSTIC_SEVERITY["critical"]`, i.e.
 * `undefined`, which VS Code renders as an Error. The finding's own severity
 * counts when it is a real one, the linter's default for the rule
 * (`severityOf`) next, and a string neither side recognises is clamped to
 * the mildest visible level rather than the loudest.
 */
export function diagnosticSeverityKey(finding: {
  type: string;
  severity?: string;
}): FindingSeverity {
  for (const candidate of [finding.severity, severityOf(finding as never)]) {
    if (candidate && FINDING_SEVERITIES.has(candidate)) {
      return candidate as FindingSeverity;
    }
  }
  return "hint";
}

/**
 * How a source is named in a list. A file is its file name; a class opened
 * through ADT is a service path whose last segment is often `source` or
 * `main`, which names nothing - so the class name wins whenever the caller
 * has one, and the deepest segment that still looks like a name is the
 * fallback.
 */
export function sourceLabel(sourcePath: string, className?: string): string {
  if (className) {
    return className;
  }
  const segments = sourcePath.split("/").filter(Boolean);
  const GENERIC = new Set(["source", "main", "content", "objects"]);
  for (let i = segments.length - 1; i >= 0; i--) {
    if (!GENERIC.has(segments[i].toLowerCase())) {
      return segments[i];
    }
  }
  return segments[segments.length - 1] ?? sourcePath;
}

export interface RuleEntry {
  rule: string;
  severity: FindingSeverity;
  /**
   * Identity of the source the finding is in - an absolute path for a file,
   * the document uri for anything else. Only compared and counted here (how
   * many sources a rule spans, and the order they are listed in), never
   * resolved, so a class that lives on a system rather than on disk groups
   * exactly like a file does.
   */
  file: string;
  /** 0-based line, as VS Code counts them. */
  line: number;
  /** 0-based column of the finding on that line, when the collector has one -
   *  where opening the entry places the cursor. */
  character?: number;
  message: string;
}

export interface RuleGroup {
  rule: string;
  /** The worst severity this rule reports here - what colours the node. */
  severity: FindingSeverity;
  count: number;
  files: number;
  entries: RuleEntry[];
}

const SEVERITY_RANK: Record<FindingSeverity, number> = { error: 0, warning: 1, hint: 2 };

/**
 * The findings grouped by the rule that produced them.
 *
 * By RULE and not by file, which is the whole reason for a second view of
 * data the Problems panel already has: a file list answers "what is wrong
 * here", and the question this one is for is "what is wrong with this
 * repository" - twelve `unknown-binding-path` across three classes is one
 * decision (fix them, waive them, baseline them), and per-file it looks like
 * twelve.
 *
 * Ordered worst-first, then by how many there are: the top of the list is
 * where the next decision is.
 */
export function groupByRule(entries: readonly RuleEntry[]): RuleGroup[] {
  const groups = new Map<string, RuleEntry[]>();
  for (const entry of entries) {
    const list = groups.get(entry.rule);
    if (list) {
      list.push(entry);
    } else {
      groups.set(entry.rule, [entry]);
    }
  }
  return [...groups.entries()]
    .map(([rule, list]) => ({
      rule,
      severity: list
        .map((e) => e.severity)
        .reduce((worst, s) => (SEVERITY_RANK[s] < SEVERITY_RANK[worst] ? s : worst), "hint" as FindingSeverity),
      count: list.length,
      files: new Set(list.map((e) => e.file)).size,
      entries: [...list].sort(
        (a, b) => a.file.localeCompare(b.file) || a.line - b.line
      ),
    }))
    .sort(
      (a, b) =>
        SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
        b.count - a.count ||
        a.rule.localeCompare(b.rule)
    );
}

/** The line under a rule in the tree: how much of it there is, and where. */
export function ruleSummary(group: RuleGroup): string {
  return (
    `${group.count} finding${group.count === 1 ? "" : "s"} in ` +
    `${group.files} file${group.files === 1 ? "" : "s"}`
  );
}

/** The lines a suppression directive has to bracket: `open` is the line the
 *  directive goes ABOVE, `close` the last line the protected construct still
 *  occupies. Both 0-based; equal for anything that fits on one line. */
export interface DirectiveSpan {
  open: number;
  close: number;
}

/**
 * Which lines an `abap2ui5lint-disable…` directive has to go around.
 *
 * In ABAP the answer is always the finding's own line: a full-line `"` comment
 * is legal between any two lines of a statement, chain included, so
 * `disable-next-line` directly above it is right.
 *
 * XML is not so forgiving. The linter records a finding at the offset of the
 * ATTRIBUTE it is about, and a control written the way the corpus writes it
 * spreads its attributes over several lines:
 *
 *     <Button
 *       text="Go"
 *       nosuchprop="x"/>
 *
 * Inserting `<!-- … -->` above `nosuchprop` puts a comment INSIDE the start
 * tag, which is not well-formed XML - the view then fails to load at all,
 * which is a far worse outcome than the finding that was being waived. So for
 * XML the span climbs to the line the element's own `<` is on (`open`) and
 * runs to the line its `>` is on (`close`). A `disable-next-line` above
 * `open` would then protect the wrong line - the linter's directives are
 * line-based and the finding sits on the attribute's line - which is why
 * `suppressionEdits` writes a `disable`/`enable` pair around such a tag.
 *
 * Quotes and comments are honoured while scanning, so a `<` inside an
 * attribute value or an XML comment does not open a tag.
 */
export function directiveLine(text: string, line: number, isXml: boolean): DirectiveSpan {
  if (!isXml || line <= 0) {
    return { open: line, close: line };
  }
  const starts = lineStarts(text);
  const lineOf = (offset: number): number => {
    for (let n = starts.length - 1; n >= 0; n--) {
      if (starts[n] <= offset) {
        return n;
      }
    }
    return 0;
  };
  const cutoff = line < starts.length ? starts[line] : text.length;

  let tagStart = -1; // offset of the `<` of the start tag we are inside
  let quote = ""; // the attribute quote we are inside, if any
  let i = 0;
  while (i < cutoff && i < text.length) {
    if (tagStart < 0 && text.startsWith("<!--", i)) {
      const end = text.indexOf("-->", i + 4);
      i = end < 0 ? text.length : end + 3;
      continue;
    }
    const c = text[i];
    if (tagStart < 0) {
      // `<?xml … ?>` and `<!DOCTYPE …>` are not elements, but they close on
      // `>` like one, so treating them as a tag is harmless here.
      if (c === "<") {
        tagStart = i;
      }
      i++;
      continue;
    }
    if (quote) {
      if (c === quote) {
        quote = "";
      }
      i++;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
    } else if (c === ">") {
      tagStart = -1;
    }
    i++;
  }

  if (tagStart < 0) {
    return { open: line, close: line }; // between tags: the finding's own line is fine
  }
  // still inside the start tag: run on to the `>` that closes it, with the
  // quote state carried over - an unterminated tag runs to the end
  let closeAt = text.length - 1;
  while (i < text.length) {
    const c = text[i];
    if (quote) {
      if (c === quote) {
        quote = "";
      }
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === ">") {
      closeAt = i;
      break;
    }
    i++;
  }
  return { open: lineOf(tagStart), close: lineOf(Math.max(closeAt, 0)) };
}

/** Real offsets, not `length + 1` per line: a CRLF file is two characters
 *  per break, and the drift grew by one per line - enough to place a
 *  directive above the wrong line, or inside a start tag. */
function lineStarts(text: string): number[] {
  const starts: number[] = [0];
  for (let j = 0; j < text.length; j++) {
    if (text[j] === "\n") {
      starts.push(j + 1);
    }
  }
  return starts;
}

/** One insertion into the source: `text` goes in at character `offset`. */
export interface SuppressionEdit {
  offset: number;
  text: string;
}

/**
 * The edits that waive `rule` for the finding on `line` (0-based), in the
 * comment syntax of the file - the linter's own directives, which CI honours
 * too, rather than a setting only this editor knows about.
 *
 * ABAP, and an XML finding on a tag that fits on one line, get
 * `disable-next-line` directly above. An XML finding inside a MULTI-LINE start
 * tag gets a pair instead: `abap2ui5lint-disable <rule>` above the tag's `<`
 * line and `abap2ui5lint-enable` after the line its `>` is on. The linter's
 * `parseDirectives` reads that pair as a span over exactly those lines, so
 * the attribute line in between - where the finding really is - is covered;
 * a `disable-next-line` above the tag protected only the `<Button` line and
 * left the finding standing (checkcore.test.ts runs the pinned linter over
 * the result to prove the opposite now). Indented like the line the comment
 * goes above, so it does not stand out in otherwise aligned source; the
 * file's own line ending is used.
 */
export function suppressionEdits(
  text: string,
  line: number,
  isXml: boolean,
  rule: string
): SuppressionEdit[] {
  const starts = lineStarts(text);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const startOf = (n: number): number => (n < starts.length ? starts[n] : text.length);
  const indentOf = (n: number): string => {
    const at = startOf(n);
    return /^[ \t]*/.exec(text.slice(at, at + 200))?.[0] ?? "";
  };
  const comment = (directive: string): string =>
    isXml ? `<!-- ${directive} -->` : `" ${directive}`;
  const span = directiveLine(text, line, isXml);
  const indent = indentOf(span.open);
  /* Nothing may stand before an XML declaration - not even a comment: a
   * `<?xml …?>` that is not the first thing in the document is a fatal
   * error to every XML parser, UI5's included, so a waiver written above a
   * view that keeps its root on the declaration's line (a minified view, a
   * generated one) made the whole view fail to load. The directive goes
   * right behind the declaration instead, as a `disable` - which covers its
   * own line - closed after the line the tag ends on. */
  const prolog = isXml
    ? /^\uFEFF?[ \t]*<\?xml\b[^]*?\?>/.exec(text.slice(startOf(span.open)))
    : null;
  // the declaration is the first thing in the file - a byte-order mark
  // before it is not a thing (`trim` takes it, and \s matches it)
  if (prolog && !text.slice(0, startOf(span.open)).trim()) {
    const after = span.close + 1;
    return [
      {
        offset: startOf(span.open) + prolog[0].length,
        text: comment(`abap2ui5lint-disable ${rule}`),
      },
      after < starts.length
        ? { offset: starts[after], text: `${comment("abap2ui5lint-enable")}${eol}` }
        : { offset: text.length, text: `${eol}${comment("abap2ui5lint-enable")}` },
    ];
  }
  if (!isXml || span.open === span.close || line === span.open) {
    // a directive above `open` protects exactly the finding's line
    return [
      {
        offset: startOf(span.open),
        text: `${indent}${comment(`abap2ui5lint-disable-next-line ${rule}`)}${eol}`,
      },
    ];
  }
  const after = span.close + 1;
  const enable = comment("abap2ui5lint-enable");
  return [
    {
      offset: startOf(span.open),
      text: `${indent}${comment(`abap2ui5lint-disable ${rule}`)}${eol}`,
    },
    after < starts.length
      ? { offset: starts[after], text: `${indent}${enable}${eol}` }
      : // the tag closes on the file's last line, which has no line break
        // to insert after - the directive becomes the new last line
        { offset: text.length, text: `${eol}${indent}${enable}` },
  ];
}
