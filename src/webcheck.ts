import * as fs from "fs";
import * as vscode from "vscode";
import { CONFIG_SECTION } from "./settings";
import { PublishedFindings, recheckSchedule, untilReady } from "./checkschedule";
import { DataGate } from "./web/startup";
import type { PropertyFinding } from "@abap2ui5/linter/properties";
import { GateOptions, runGate, VIEW_XML_RE } from "./gate";
import { cliCollects, isAllClassesFile, isCheckableSource, mayBeCheckable } from "./checkcore";
import { preparedAbapOf } from "./language";
import {
  isClassIndexReady,
  onDidChangeClassIndex,
  registerClassIndex,
  workspaceClassIndex,
} from "./classindexfeed";
import {
  dropFindingsOfGoneFiles,
  dropFindingsOnClose,
  showProblemsMessage,
  textSource,
  toDiagnostics,
  unreadDiagnostics,
} from "./diagnostics";
import { plural } from "./text";
import { isShadowScheme } from "./abap";
import type { CheckOptions, SettingsOptions } from "./lintconfig";
import {
  applyBaselineMap,
  CONFIG_FILE_NAMES,
  ConfigHost,
  DEFAULT_BASELINE_NAME,
  dirOf,
  joinPath,
  loadConfigChain,
  nearestConfig,
  optionsFromConfig,
  parseBaseline,
  parseLintConfig,
  ParsedLintConfig,
} from "./configcore";

/*
 * The view check of the web build: exactly the in-process property gate,
 * scheduled the way `viewcheck.ts` schedules it on desktop - live while
 * typing, on save, on open, on demand.
 *
 * What the desktop wrapper adds is what a browser extension host cannot do:
 * the render gate (a child process) and the workspace sweep over arbitrary
 * globs.
 *
 * The repo's `abap2ui5lint.jsonc` is NOT in that category, and used to be
 * treated as if it were - it is discovered with `fs` on desktop, so the web
 * build checked against the VS Code settings alone and quietly disagreed with
 * CI about the UI5 floor, the distribution, the allow list and every rule
 * severity. It is read here through `vscode.workspace.fs` instead, and what
 * the file MEANS is the shared decision in `configcore.ts` - one precedence,
 * two ways of reading a file.
 */

const LIVE_DEBOUNCE_MS = 400;

function config() {
  return vscode.workspace.getConfiguration(CONFIG_SECTION);
}

/**
 * The `viewCheck.rules` setting, in the shape `abap2ui5lint.jsonc` uses for
 * the same thing: rule id -> `false`, a severity, or `{ severity, exclude }`.
 *
 * Read fresh each time rather than cached - the check already runs per
 * keystroke, an object of a handful of entries costs nothing to fetch, and a
 * cache would be one more thing to invalidate when the setting changes.
 */
function ruleSettings(): Record<string, unknown> | undefined {
  const rules = config().get<Record<string, unknown>>("viewCheck.rules");
  return rules && Object.keys(rules).length > 0 ? rules : undefined;
}

function settings(): SettingsOptions {
  const cfg = config();
  return {
    minUi5: cfg.get<string>("viewCheck.minUi5", "1.71"),
    // "" is the default and means "not decided" - handed on as null, which
    // the linter treats as its own answer (a SAPUI5-only control is a hint)
    distribution: cfg.get<string>("viewCheck.distribution", "") || null,
    allow: cfg.get<string[]>("viewCheck.allow", []),
    rules: ruleSettings(),
  };
}

/* ---------------------------------------------------------------------------
 * The repo config, read the only way a browser host can
 *
 * `workspace.fs` is asynchronous and the gate is not - it runs on a keystroke
 * and has to answer now. So the configs are read ONCE into memory (there are
 * as many as a repository has apps, not as many as it has files) and re-read
 * when one changes. The same reason the desktop build memoises them on mtime.
 * ------------------------------------------------------------------------ */

/** path -> parsed config, or the error that says why it is not applied. */
const liveConfigs = new Map<string, { raw?: ParsedLintConfig; error?: string }>();
/** Baseline file path -> key/count map, loaded with the config that names it. */
const liveBaselines = new Map<string, Map<string, number> | null>();

/** The files the configs extend - under any name, so a saved one is noticed
 *  by its path and not by the watcher. */
let liveBases: ReadonlySet<string> = new Set();

/** Bumped per read: one watcher event per touched file, a git pull touches
 *  a config and its baseline at once, and two reads interleaving across
 *  their awaits used to leave checks running against a half-filled map -
 *  and a deleted config's read error behind for good. */
let readGeneration = 0;

/** Reads every config into fresh maps and swaps them in only when no newer
 *  read started meanwhile. */
async function readWorkspaceConfigs(log: (m: string) => void): Promise<boolean> {
  const gen = ++readGeneration;
  const configs = new Map<string, { raw?: ParsedLintConfig; error?: string }>();
  const baselines = new Map<string, Map<string, number> | null>();
  const bases = new Set<string>();
  const found = await vscode.workspace.findFiles(
    `**/{${CONFIG_FILE_NAMES.join(",")}}`,
    "**/node_modules/**"
  );
  for (const uri of found) {
    let text: string;
    try {
      text = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
    } catch (err) {
      configs.set(uri.path, { error: String(err) });
      continue;
    }
    try {
      // validated, normalised and its `extends` followed by the linter's own
      // code - a config the CLI refuses is refused here too
      let raw: ParsedLintConfig = parseLintConfig(text, uri.path);
      if (raw.extends) {
        const seed = (fs as unknown as { seedFile: ConfigHost["seed"] }).seedFile;
        raw = await loadConfigChain(uri.path, text, {
          read: async (path) => {
            bases.add(path); // also one that is not there (yet)
            return new TextDecoder().decode(
              await vscode.workspace.fs.readFile(uri.with({ path }))
            );
          },
          seed,
        });
      }
      configs.set(uri.path, { raw });
      // named, or the default file beside the config when there is one
      const baseline = raw.baseline ?? DEFAULT_BASELINE_NAME;
      const file = joinPath(dirOf(uri.path), baseline);
      try {
        const stored = new TextDecoder().decode(
          await vscode.workspace.fs.readFile(uri.with({ path: file }))
        );
        baselines.set(file, parseBaseline(stored));
        configs.set(uri.path, { raw: { ...raw, baseline } });
      } catch {
        // a config naming a baseline that is not there is CI's to fail on
        if (raw.baseline) {
          baselines.set(file, null);
        }
      }
    } catch (err) {
      configs.set(uri.path, { error: err instanceof Error ? err.message : String(err) });
    }
  }
  if (gen !== readGeneration) {
    return false;
  }
  liveConfigs.clear();
  liveBaselines.clear();
  liveBases = bases;
  for (const [key, value] of configs) {
    liveConfigs.set(key, value);
  }
  for (const [key, value] of baselines) {
    liveBaselines.set(key, value);
  }
  log(
    configs.size
      ? `web: ${configs.size} abap2ui5lint config(s) found - ${[...configs.keys()].join(", ")}`
      : "web: no abap2ui5lint.jsonc in this workspace - checking against the VS Code settings"
  );
  return true;
}

/** The options one path is checked with - its nearest repo config over the
 *  settings, exactly as on desktop. Path-based so the workspace sweep can
 *  resolve a file it read without opening it as a document. */
function optionsForPath(path: string): CheckOptions {
  const base = settings();
  const file = nearestConfig(path, [...liveConfigs.keys()]);
  if (!file) {
    return base;
  }
  const entry = liveConfigs.get(file);
  if (!entry?.raw) {
    return { ...base, configFile: file, error: entry?.error };
  }
  return optionsFromConfig(entry.raw, file, base);
}

function options(doc: vscode.TextDocument): CheckOptions {
  return optionsForPath(doc.uri.path);
}

/** The UI5 floor the web check compares `doc` against - what the Control
 *  Properties view filters its offers by. */
export function webFloorOf(doc: vscode.TextDocument): string | undefined {
  return options(doc).minUi5;
}

/** The options plus the language features' memoised reconstruction of this
 *  document - one `prepareAbap` per version instead of one per consumer,
 *  exactly like the desktop check (see `GateOptions.prep`). */
function gateOptions(
  doc: vscode.TextDocument,
  opts: CheckOptions,
  isXml: boolean
): GateOptions {
  // the workspace's class index, as on desktop (classindexfeed.ts)
  return isXml
    ? opts
    : { ...opts, prep: preparedAbapOf(doc), classIndex: workspaceClassIndex() };
}

/** What the configured baseline waives for this path, if it has one. */
function applyBaselineForPath(
  options: CheckOptions,
  path: string,
  findings: PropertyFinding[]
): number {
  const map = options.baseline ? liveBaselines.get(options.baseline) : undefined;
  return map && options.baseline
    ? applyBaselineMap(findings, map, options.baseline, path)
    : 0;
}

function applyBaselineFor(
  options: CheckOptions,
  doc: vscode.TextDocument,
  findings: PropertyFinding[]
): number {
  return applyBaselineForPath(options, doc.uri.path, findings);
}

/*
 * The web build's workspace sweep. Deliberately more modest than the desktop
 * one (viewcheck.ts): only the file shapes that are checkable by name -
 * `*.clas.abap` classes and view/fragment XML - capped like the other web
 * scans, read through `workspace.fs`, no render gate and no fix/baseline
 * rebuild. It answers the same question though: "will the linter gate pass
 * before I push?", from a browser host that cannot run the CLI.
 */
const SWEEP_GLOB = "**/*.{clas.abap,view.xml,fragment.xml}";
/** Same cap as the nav map's workspace scan - beyond this, a real index. */
const SWEEP_FILE_CAP = 500;

async function sweepWorkspaceWeb(
  diagnostics: vscode.DiagnosticCollection,
  log: (m: string) => void
): Promise<void> {
  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: "abap2UI5: checking views",
      cancellable: true,
    },
    async (progress, token) => {
      // as on desktop: no file is gated before the class index is in
      workspaceClassIndex();
      await untilReady(
        isClassIndexReady,
        onDidChangeClassIndex,
        (stop) => token.onCancellationRequested(stop)
      );
      const found = await vscode.workspace.findFiles(
        SWEEP_GLOB,
        "**/node_modules/**",
        SWEEP_FILE_CAP
      );
      // at the cap the sweep is partial, and "nothing found" must not read
      // as "everything checked"
      const capped = found.length >= SWEEP_FILE_CAP;
      // An open document wins over the file of the same name - it is what
      // the user is looking at, and it may hold unsaved changes.
      const open = new Map<string, vscode.TextDocument>();
      for (const doc of vscode.workspace.textDocuments) {
        open.set(doc.uri.toString(), doc);
      }
      const targets: Array<{ uri: vscode.Uri; open?: vscode.TextDocument }> =
        found.map((uri) => ({ uri, open: open.get(uri.toString()) }));
      const known = new Set(found.map((uri) => uri.toString()));
      for (const doc of vscode.workspace.textDocuments) {
        if (!known.has(doc.uri.toString()) && isCheckable(doc)) {
          targets.push({ uri: doc.uri, open: doc });
        }
      }

      /* Per file: what was published, and the version of the open document it
       * was gated against. Findings carry offsets into the text they were
       * computed from, so a buffer that was typed in while the sweep ran must
       * not be given ranges describing its old lines - the desktop sweep
       * refuses the same way. */
      const results: Array<{
        uri: vscode.Uri;
        diags: vscode.Diagnostic[];
        /** Where the check could not read the file - never a problem. */
        unread: vscode.Diagnostic[];
        version?: number;
      }> = [];
      let checked = 0;
      let problems = 0;
      /* Reported every PROGRESS_EVERY files plus the last, as on desktop: per
       * file it is a host roundtrip per entry, and the browser host is the
       * slower of the two. */
      const PROGRESS_EVERY = 25;
      let reported = 0;
      for (const [index, target] of targets.entries()) {
        if (token.isCancellationRequested) {
          break;
        }
        const uri = target.uri;
        if ((index + 1) % PROGRESS_EVERY === 0 || index === targets.length - 1) {
          progress.report({
            // the file's name too, like the desktop sweep - a bare counter
            // says nothing about where a slow scan is stuck
            message: `${index + 1}/${targets.length} - ${uri.path.split("/").pop() || uri.path}`,
            increment: ((index + 1 - reported) * 100) / targets.length,
          });
          reported = index + 1;
        }
        let text: string;
        // captured WITH the text: what is gated below describes this version
        // of the buffer and no later one
        const version = target.open?.version;
        if (target.open) {
          text = target.open.getText();
        } else {
          try {
            text = new TextDecoder().decode(
              await vscode.workspace.fs.readFile(uri)
            );
          } catch {
            continue;
          }
        }
        const isXml = VIEW_XML_RE.test(uri.path);
        const opts = optionsForPath(uri.path);
        // what the linter's collectFiles judges - see checkcore.isCheckableSource
        if (!isXml && !isCheckableSource(uri.path, "abap", text, { allClasses: opts.allClasses })) {
          continue;
        }
        // and only what its walk reaches (dot-directories, the config's
        // `ignore`) - the desktop sweep skipped those, this one checked them
        if (!target.open && !walkReaches(uri, opts)) {
          continue;
        }
        let gate;
        try {
          gate = runGate(
            text,
            uri.path,
            isXml,
            isXml ? opts : { ...opts, classIndex: workspaceClassIndex() }
          );
        } catch (err) {
          // one file that cannot be parsed is not a reason to stop the sweep
          log(`web: ${uri.path} skipped - ${String(err)}`);
          continue;
        }
        if (gate.nothingChecked) {
          continue;
        }
        applyBaselineForPath(opts, uri.path, gate.findings);
        // the captured text, never the buffer as it is now: `target.open` may
        // have moved on since it was read a few awaits ago
        const source = textSource(text);
        const diags = toDiagnostics(source, gate.findings, []);
        const unread = config().get<boolean>("viewCheck.showUnread", true)
          ? unreadDiagnostics(source, gate.unread)
          : [];
        results.push({ uri, diags, unread, version });
        checked++;
      }
      const cancelled = token.isCancellationRequested;
      const published = new Set<string>();
      const untouched = new Set<string>();
      let moved = 0;
      for (const result of results) {
        if (result.version !== undefined) {
          const doc = vscode.workspace.textDocuments.find(
            (d) => d.uri.toString() === result.uri.toString()
          );
          if (!doc || doc.version !== result.version) {
            // typed in while the sweep ran - its current diagnostics come
            // from the live check and describe the text it actually has
            moved++;
            untouched.add(result.uri.toString());
            continue;
          }
        }
        diagnostics.set(result.uri, [...result.diags, ...result.unread]);
        if (result.version !== undefined) {
          publishedFindings.published(result.uri.toString(), result.version);
        }
        published.add(result.uri.toString());
        problems += result.diags.length;
      }
      publishedFindings.sweptFiles(
        [...published].filter((key) => known.has(key)),
        !cancelled
      );
      if (!cancelled) {
        /* What the sweep did not find is no longer a problem - a fixed or
         * deleted file must not keep its squiggles forever. Reconciled rather
         * than cleared: a clear also threw away the live diagnostics of the
         * files skipped just above, leaving them looking clean. */
        const stale: vscode.Uri[] = [];
        diagnostics.forEach((uri) => {
          const key = uri.toString();
          if (!published.has(key) && !untouched.has(key)) {
            stale.push(uri);
          }
        });
        for (const uri of stale) {
          diagnostics.delete(uri);
        }
      }
      if (moved) {
        log(
          `web: workspace sweep - ${moved} file(s) not reported, ` +
            "edited while the sweep ran"
        );
      }
      const capNote = capped
        ? ` Only the first ${SWEEP_FILE_CAP} files were searched - the browser host caps the scan.`
        : "";
      log(
        `web: workspace sweep - ${checked} file(s) checked, ` +
          `${problems} problem(s)${cancelled ? " (cancelled)" : ""}` +
          (capped ? ` (capped at ${SWEEP_FILE_CAP} files)` : "")
      );
      const summary = cancelled
        ? `abap2UI5: cancelled after ${plural(checked, "file")} - ${plural(problems, "problem")} so far.`
        : !checked
          ? "abap2UI5: no checkable *.clas.abap or view/fragment XML files found in this workspace." +
            capNote
          : problems
            ? `abap2UI5: ${plural(problems, "problem")} in ${plural(checked, "file")} - see the Problems panel.` +
              capNote
            : `abap2UI5: ${plural(checked, "file")} checked, nothing found.${capNote}`;
      if (problems) {
        showProblemsMessage(summary, false);
      } else {
        vscode.window.showInformationMessage(summary);
      }
    }
  );
}

function isCheckable(doc: vscode.TextDocument): boolean {
  // a diff's revision side is a copy - see the desktop isCheckable
  if (isShadowScheme(doc.uri.scheme)) {
    return false;
  }
  // the name first, before the buffer is joined - see the desktop decideCheckable
  if (!mayBeCheckable(doc.fileName, doc.languageId)) {
    return false;
  }
  const checkable =
    isCheckableSource(doc.fileName, doc.languageId, doc.getText()) ||
    // the repository config's `allClasses`, asked only for a class the content
    // test turned down - the same decision as the desktop isCheckable
    (isAllClassesFile(doc.fileName) && options(doc).allClasses === true);
  if (!checkable) {
    return false;
  }
  // and only what CI's walk reaches - the desktop live check and both
  // sweeps apply the same rule
  return walkReaches(doc.uri, options(doc));
}

/** Would the CLI's directory walk reach this file? The desktop sweep's rule
 *  (`cliCollects` from the governing config's directory, else the workspace
 *  folder), over posix uri paths - this build has no `path`. A document in
 *  no workspace folder has no place in that walk and stays. */
function walkReaches(uri: vscode.Uri, opts: CheckOptions): boolean {
  const root = opts.configFile
    ? dirOf(opts.configFile) || "/" // a workspace mounted at the root
    : vscode.workspace.getWorkspaceFolder(uri)?.uri.path;
  if (!root) {
    return true;
  }
  const prefix = root.endsWith("/") ? root : root + "/";
  if (!uri.path.startsWith(prefix)) {
    return true;
  }
  return cliCollects(uri.path.slice(prefix.length), { ignore: opts.ignore, root });
}

/** Findings per document, memoised on its version - the same contract
 *  `viewcheck.ts` exposes on desktop (the XML preview mirrors it). One slot
 *  per URI, and `check` seeds it, so publishing diagnostics and reading them
 *  back is one gate run, not two. */
const memos = new Map<string, { version: number; findings: PropertyFinding[] }>();

/** What closing a document may take away - see `PublishedFindings`. */
const publishedFindings = new PublishedFindings();

/** Opened by the web entry once its data reads are in (`src/web/startup.ts`):
 *  a gate run before them would memoise an empty icon registry in the
 *  linter for the session. Open from the start when nobody holds it. */
let dataGate: DataGate = (() => {
  const open = new DataGate();
  open.release();
  return open;
})();

export function webFindingsNow(doc: vscode.TextDocument): PropertyFinding[] {
  if (!dataGate.isOpen) {
    return []; // the check this would memoise has not been allowed to run yet
  }
  const key = doc.uri.toString();
  const memo = memos.get(key);
  if (memo && memo.version === doc.version) {
    return memo.findings;
  }
  if (!isCheckable(doc)) {
    return [];
  }
  const text = doc.getText();
  const isXml = VIEW_XML_RE.test(doc.fileName) || /^\s*</.test(text);
  const opts = options(doc);
  let gate;
  try {
    // `doc.uri.path`, the spelling the config lookup and the baseline use:
    // on vscode.dev `doc.fileName` is `uri.fsPath`, which for an
    // authority-carrying scheme (`vscode-vfs://github/owner/repo/...`) starts
    // with `//github/` and matches no config-relative `exclude` pattern at all
    gate = runGate(text, doc.uri.path, isXml, gateOptions(doc, opts, isXml));
  } catch {
    return []; // an unparsable buffer mid-edit is not worth reporting
  }
  applyBaselineFor(opts, doc, gate.findings);
  memos.set(key, { version: doc.version, findings: gate.findings });
  return gate.findings;
}

export function registerWebCheck(
  context: vscode.ExtensionContext,
  log: (m: string) => void,
  gate?: DataGate
): void {
  if (gate) {
    dataGate = gate;
  }
  const diagnostics =
    vscode.languages.createDiagnosticCollection("abap2ui5-view-check");
  const timers = new Map<string, NodeJS.Timeout>();

  const check = (doc: vscode.TextDocument, announce: boolean) => {
    if (!isCheckable(doc)) {
      // it may have STOPPED being checkable - the old findings must not
      // outlive the builder call they were about
      diagnostics.delete(doc.uri);
      if (announce) {
        vscode.window.showInformationMessage(
          "abap2UI5: open an ABAP class that builds views with " +
            "z2ui5_cl_ui5_view_builder (or a *.view.xml file) to check it."
        );
      }
      return;
    }
    const text = doc.getText();
    const isXml = VIEW_XML_RE.test(doc.fileName) || /^\s*</.test(text);
    const opts = options(doc);
    // the same warning the desktop check shows: a broken repo config means
    // the editor checks against something CI does not, and only logging it
    // is how nobody finds out
    if (opts.error && announce) {
      vscode.window.showWarningMessage(
        `abap2UI5: ${opts.configFile?.split("/").pop() ?? "abap2ui5lint.jsonc"} ` +
          `could not be read (${opts.error}) - checking with the VS Code settings instead.`
      );
    }
    let gate;
    try {
      // the same file identity the sweep hands the gate (`uri.path`) - see
      // webFindingsNow: with `doc.fileName` the live check and the sweep
      // disagreed about which `exclude` patterns apply
      gate = runGate(text, doc.uri.path, isXml, gateOptions(doc, opts, isXml));
    } catch (err) {
      // one keystroke's worth of unparsable buffer, not a reason to throw
      // out of a listener on every character
      log(`web: ${doc.fileName} could not be checked (${String(err)})`);
      return;
    }
    const waived = applyBaselineFor(opts, doc, gate.findings);
    memos.set(doc.uri.toString(), { version: doc.version, findings: gate.findings });
    publishedFindings.published(doc.uri.toString(), doc.version);
    if (gate.nothingChecked) {
      diagnostics.delete(doc.uri);
      if (announce) {
        vscode.window.showInformationMessage(
          `abap2UI5: nothing to check - ${gate.nothingChecked}.`
        );
      }
      return;
    }
    const diags = toDiagnostics(doc, gate.findings, []);
    // where the reconstruction could not read the source (unread.ts) - shown,
    // never counted as a problem
    diagnostics.set(doc.uri, [
      ...diags,
      ...(config().get<boolean>("viewCheck.showUnread", true)
        ? unreadDiagnostics(doc, gate.unread)
        : []),
    ]);
    if (announce) {
      if (opts.configFile) {
        log(
          `web: ${doc.fileName} checked against ${opts.configFile}` +
            (opts.error ? ` (NOT applied: ${opts.error})` : "") +
            (waived ? ` - ${waived} finding(s) waived by the baseline` : "")
        );
      }
      // a warning, as on desktop - the same result must not read one
      // severity in the browser and another in the editor
      if (diags.length) {
        showProblemsMessage(
          `abap2UI5: view check found ${plural(diags.length, "problem")} - see the Problems panel.`,
          true
        );
      } else {
        vscode.window.showInformationMessage("abap2UI5: view check passed.");
      }
    }
  };

  /* A command can be what activates the extension, and then it ran while the
   * repository's configs were still being read: the answer was given against
   * the VS Code settings, without the baseline - and nothing re-checked the
   * closed files a workspace check had reported on. */
  const configsRead = new DataGate();
  const whenReady = (run: () => void) =>
    dataGate.whenOpen(() => configsRead.whenOpen(run));

  const schedule = (doc: vscode.TextDocument, delay: number) => {
    const key = doc.uri.toString();
    const existing = timers.get(key);
    if (existing) {
      clearTimeout(existing);
    }
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        // held until the data reads are in - at activation the first
        // checks are scheduled before the snapshot and the icon data land
        dataGate.whenOpen(() => {
          if (!doc.isClosed) {
            check(doc, false);
          }
        });
      }, delay)
    );
  };

  /** Re-checks everything this window has open after the settings, a config
   *  file or a baseline changed.
   *
   *  Every open DOCUMENT, not only the visible editors: a checked file in a
   *  background tab otherwise keeps diagnostics computed under the old config
   *  until it is edited, saved or closed - the editor/CI drift this module
   *  exists to prevent. The gate is in-process and costs milliseconds. */
  const recheckOpen = () => {
    const visible = new Set(
      vscode.window.visibleTextEditors.map((editor) => editor.document.uri.toString())
    );
    const checkable = vscode.workspace.textDocuments.filter(isCheckable);
    // the visible editors at once, the rest staggered - as on desktop
    for (const { doc, delay } of recheckSchedule(checkable, (doc) =>
      visible.has(doc.uri.toString())
    )) {
      schedule(doc, delay);
    }
  };

  // the other classes are part of every ABAP verdict, on vscode.dev too
  registerClassIndex(context);

  context.subscriptions.push(
    diagnostics,
    { dispose: () => timers.forEach((t) => clearTimeout(t)) },
    onDidChangeClassIndex(() => {
      memos.clear();
      recheckOpen();
    }),
    vscode.commands.registerCommand("abap2ui5.checkViews", () => {
      const doc = vscode.window.activeTextEditor?.document;
      if (doc) {
        whenReady(() => check(doc, true));
      }
    }),
    // The workspace sweep, sized for the browser host - see sweepWorkspaceWeb.
    vscode.commands.registerCommand("abap2ui5.checkWorkspace", () =>
      whenReady(() => void sweepWorkspaceWeb(diagnostics, log))
    ),
    // The same two settings the desktop check honours. Turning live checking
    // off and still being checked on every keystroke in the browser is the
    // kind of difference nobody expects from the same setting.
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (config().get<boolean>("viewCheck.onSave", true)) {
        schedule(doc, 0);
      }
    }),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (!config().get<boolean>("viewCheck.live", true)) {
        return;
      }
      if (e.contentChanges.length) {
        schedule(e.document, LIVE_DEBOUNCE_MS);
      }
    }),
    vscode.workspace.onDidOpenTextDocument((doc) => schedule(doc, 0)),
    dropFindingsOfGoneFiles(diagnostics),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      // clear, not just forget: a timer dropped from the map still fires, and
      // its check publishes diagnostics for the document that was just closed
      // - right after this handler deleted them. They then sit in the Problems
      // panel for a file nothing is showing any more.
      const key = doc.uri.toString();
      const pending = timers.get(key);
      if (pending) {
        clearTimeout(pending);
      }
      timers.delete(key);
      dropFindingsOnClose(doc, diagnostics, publishedFindings);
      publishedFindings.forget(key);
      memos.delete(key);
    }),

    // The same reaction the desktop check has: the settings are part of every
    // answer, so a change re-checks what is open and drops the memoised
    // findings computed under the old ones.
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration(`${CONFIG_SECTION}.viewCheck`)) {
        memos.clear();
        recheckOpen();
      }
    })
  );

  /* A config file is part of the answer for every file it governs, so a
   * change to one invalidates the cache and re-checks what is open - the same
   * watcher the desktop build keeps.
   *
   * The baseline files the configs name are watched with them: they are read
   * once into `liveBaselines` and nothing else re-reads them, so a pull that
   * updated or emptied one left the editor waiving findings CI reports for
   * the rest of the session - the editor/CI drift this module exists to
   * prevent. Desktop re-reads per check and notices by itself. */
  const watcher = vscode.workspace.createFileSystemWatcher(
    `**/{${CONFIG_FILE_NAMES.join(",")},*baseline*.json}`
  );
  const reload = async () => {
    try {
      if (!(await readWorkspaceConfigs(log))) {
        return; // a newer read owns the result
      }
    } catch (err) {
      log(`web: could not read the abap2ui5lint configs - ${String(err)}`);
      // the open documents are still checked - under the settings alone, as
      // with no config at all; this used to be the one activation-time
      // re-check, and a provider hiccup left them unchecked until edited
    }
    configsRead.release();
    memos.clear();
    recheckOpen();
  };
  /* Debounced: a pull that touches a config and its baselines fires one
   * event per file, and each ran the whole findFiles + every readFile again
   * (the generation guard discards the stale RESULTS, not the I/O) and
   * re-gated every open document. */
  const RELOAD_DEBOUNCE_MS = 300;
  let reloadTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleReload = () => {
    if (reloadTimer !== undefined) {
      clearTimeout(reloadTimer);
    }
    reloadTimer = setTimeout(() => {
      reloadTimer = undefined;
      void reload();
    }, RELOAD_DEBOUNCE_MS);
  };
  // the watcher glob cannot exclude, and a dependency's baseline-named file
  // must not re-read every config in the workspace
  const changed = (uri: vscode.Uri) => {
    if (!uri.path.includes("/node_modules/")) {
      scheduleReload();
    }
  };
  context.subscriptions.push(
    watcher,
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (liveBases.has(doc.uri.path)) {
        scheduleReload();
      }
    }),
    watcher.onDidChange(changed),
    watcher.onDidCreate(changed),
    watcher.onDidDelete(changed),
    {
      dispose: () => {
        if (reloadTimer !== undefined) {
          clearTimeout(reloadTimer);
          reloadTimer = undefined;
        }
      },
    }
  );

  log("web: property gate registered (repo config through workspace.fs)");
  void reload();
}
