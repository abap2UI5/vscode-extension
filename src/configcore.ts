import { loadConfig, parseConfig } from "@abap2ui5/linter/config";
import type { LintConfig } from "@abap2ui5/linter/config";
import { applyBaseline } from "@abap2ui5/linter/baseline";
import type { PropertyFinding } from "@abap2ui5/linter/properties";
import type { CheckOptions, SettingsOptions } from "./lintconfig";

/*
 * configcore - what an `abap2ui5lint.jsonc` MEANS for a check, without
 * touching a filesystem.
 *
 * The desktop build reads the file with `fs` and the linter's own
 * `loadConfig`; the web build has neither and reads it through
 * `vscode.workspace.fs`. What both then do with the result has to be one
 * piece of code, or the two builds drift on precedence - which is the whole
 * defect this exists to prevent: an editor that checks against something CI
 * does not.
 *
 * Kept `fs`-free AND `path`-free on purpose. The web bundle's `fs` is a
 * shim that throws for every file not seeded, and the paths here are the
 * '/'-separated ones a workspace URI carries in both builds - node's `path`
 * on Windows would not keep them so - so the string work is done here.
 */

/** Config file names, in the linter's own discovery order. */
export const CONFIG_FILE_NAMES = ["abap2ui5lint.jsonc", "abap2ui5lint.json"];

/** The baseline the CLI reads when nothing names one: this file next to the
 *  config, when it is there (`DEFAULT_BASELINE_FILE` in the linter's
 *  lib/cli/support.mjs, which no subpath exports). */
export const DEFAULT_BASELINE_NAME = "abap2ui5lint-baseline.json";

/** The directory part of a '/'-separated path, "" for a bare file name. */
export function dirOf(filePath: string): string {
  const cut = filePath.lastIndexOf("/");
  return cut < 0 ? "" : filePath.slice(0, cut);
}

/**
 * `dir` + a name, without a `path` module - resolved the way the desktop
 * reader's `path.resolve( dirname( config ), baseline )` resolves it: an
 * absolute name stands on its own, and `.` and `..` segments are folded
 * wherever they appear.
 *
 * Only a leading run of `../` used to be folded, so `./../b.json`,
 * `lint/../b.json` and `/abs/b.json` came out as `/repo/app/../b.json`,
 * `/repo/app/lint/../b.json` and `/repo/app//abs/b.json`. On the web the
 * baseline was then read from a path no file system provider resolves, and
 * its findings were reported although the desktop editor and CI waived them;
 * the baseline key was off by the same segments.
 */
export function joinPath(dir: string, name: string): string {
  const joined = name.startsWith("/") || !dir ? name : `${dir}/${name}`;
  const absolute = joined.startsWith("/");
  const out: string[] = [];
  for (const segment of joined.split("/")) {
    if (segment === "" || segment === ".") {
      continue;
    }
    if (segment === "..") {
      if (out.length && out[out.length - 1] !== "..") {
        out.pop();
      } else if (!absolute) {
        out.push(segment); // above a relative start: kept, as path.join keeps it
      }
      continue;
    }
    out.push(segment);
  }
  return (absolute ? "/" : "") + out.join("/");
}

/**
 * The config governing a file: the nearest one at or above it.
 *
 * The CLI walks upward from each path and takes the first hit, so a monorepo
 * with a config per app checks each app against its own. Given the flat list a
 * workspace search returns, the same answer is the candidate whose directory
 * is the longest prefix of the file's - and among two in one directory, the
 * `.jsonc` the linter prefers.
 */
export function nearestConfig(
  filePath: string,
  configFiles: readonly string[]
): string | undefined {
  let best: string | undefined;
  let bestLength = -1;
  for (const candidate of configFiles) {
    const dir = dirOf(candidate);
    if (dir && !`${filePath}/`.startsWith(`${dir}/`)) {
      continue;
    }
    const rank = dir.length * 2 + (candidate.endsWith(".jsonc") ? 1 : 0);
    if (rank > bestLength) {
      best = candidate;
      bestLength = rank;
    }
  }
  return best;
}

/** The path of `name` beside the file `file` - at the root of a mount too,
 *  where `dirOf` has nothing left and the result would be relative. */
export function besideFile(file: string, name: string): string {
  return joinPath(dirOf(file) || (file.startsWith("/") ? "/" : ""), name);
}

/** A validated config, plus the one key `parseConfig` keeps that `loadConfig`
 *  resolves away: `extends`. */
export type ParsedLintConfig = LintConfig & { extends?: string };

/**
 * Parse an `abap2ui5lint.jsonc`'s TEXT, the way the CLI would.
 *
 * Through the linter's own `parseConfig`: the same JSONC stripping, the same
 * validation (an unknown key or rule id fails loudly, by design) and the same
 * normalisation - `ui5` folds into `minUi5` as a string, `distribution` is
 * lower-cased, `render: { pages }` becomes a boolean. A bare `JSON.parse`
 * skipped all of that, so the web build accepted a config the CLI refuses,
 * and read `"distribution": "OpenUI5"` as a spelling the property gate does
 * not recognise - which turned `sapui5-only-control` from the error CI
 * reports into a hint. Throws with the file named, as the CLI reports it.
 * `extends` is NOT followed - `loadConfigChain` does that.
 */
export function parseLintConfig(text: string, file: string): ParsedLintConfig {
  return parseConfig(file, text) as ParsedLintConfig;
}

/** How `loadConfigChain` reaches the files of a host without `fs`. */
export interface ConfigHost {
  read(path: string): Promise<string>;
  /** Puts a file where the linter's `fs` reads it; undefined takes it away. */
  seed(path: string, text: string | undefined): void;
}

/**
 * The config with its `extends` applied - a preset (`abap2ui5:strict`) or
 * another file, and that one's own base in turn. The merge is the linter's
 * `loadConfig`, over the files of the chain read and seeded here: a second
 * copy of "the base's baseline is relative to the base, the `rules` blocks
 * merge per id" would be one more thing to drift. Throws what `loadConfig`
 * throws (a base that is not there, a cycle).
 */
export async function loadConfigChain(
  file: string,
  text: string,
  host: ConfigHost
): Promise<LintConfig> {
  const chain: string[] = [];
  let current: string | undefined = file;
  let content: string | undefined = text;
  while (current && !chain.includes(current)) {
    chain.push(current);
    if (current !== file) {
      // a preset's name is no file either - `loadConfig` knows it as one
      content = await host.read(current).catch(() => undefined);
    }
    host.seed(current, content);
    let base: string | undefined;
    try {
      base = content === undefined ? undefined : parseLintConfig(content, current).extends;
    } catch {
      base = undefined; // `loadConfig` says what is wrong with it
    }
    current = base ? besideFile(current, base) : undefined;
  }
  return loadConfig(file);
}

/** What the active system's profile says about the UI5 it serves. */
export interface SystemTarget {
  name: string;
  minUi5?: string;
  distribution?: string;
  /** The abap2UI5 release last read from the system (`systemrelease.ts`) -
   *  a fact about the system rather than a profile field, cached per origin. */
  abap2ui5?: string;
}

/*
 * THE PRECEDENCE of `minUi5` and `distribution`, decided here and nowhere
 * else:
 *
 *   repository `abap2ui5lint.jsonc`  >  active system's profile  >  VS Code setting
 *
 * `settingsForSystem` is the second step (profile over setting),
 * `optionsFromConfig` the first (repo config over the result). The repo
 * config stays on top because CI checks against it and knows no system; the
 * profile beats the setting because it is the more specific word - the
 * setting is one value for every system. The web build has no systems and
 * never calls `settingsForSystem`: there the settings apply as they are.
 */

/**
 * The settings with the active system's profile laid over them: where the
 * profile names a `minUi5` or a `distribution`, that value replaces the
 * setting's. `allow` and `rules` are not per-system. No system, or a profile
 * that names neither: the settings unchanged (the same object).
 */
export function settingsForSystem(
  settings: SettingsOptions,
  system: SystemTarget | undefined
): SettingsOptions {
  if (!system || (!system.minUi5 && !system.distribution && !system.abap2ui5)) {
    return settings;
  }
  return {
    ...settings,
    minUi5: system.minUi5 || settings.minUi5,
    distribution: system.distribution || settings.distribution,
    ...(system.abap2ui5 ? { abap2ui5: system.abap2ui5 } : {}),
    system: {
      name: system.name,
      minUi5: !!system.minUi5,
      distribution: !!system.distribution,
      ...(system.abap2ui5 ? { abap2ui5: true } : {}),
    },
  };
}

/** The check options the settings alone produce - no repo config governs
 *  the file. */
export function optionsFromSettings(settings: SettingsOptions): CheckOptions {
  const { system, ...rest } = settings;
  const release =
    settings.abap2ui5 && system?.abap2ui5 ? { abap2ui5From: `system '${system.name}'` } : {};
  return system ? { ...rest, ...release, systemProfile: system.name } : { ...rest };
}

/*
 * THE PRECEDENCE of `abap2ui5`, the release the app runs on:
 *
 *   repository `abap2ui5lint.jsonc`  >  release read from the active system
 *
 * The config wins for the same reason as above - CI judges with it and knows
 * no system - and the log line says so when the two differ. Without either,
 * the release-gated rules stay silent, as in a configless CLI run.
 */
function releaseOf(
  raw: LintConfig,
  configFile: string,
  settings: SettingsOptions
): Pick<CheckOptions, "abap2ui5" | "abap2ui5From" | "abap2ui5Shadowed"> {
  const fromConfig = typeof raw.abap2ui5 === "string" && raw.abap2ui5 ? raw.abap2ui5 : undefined;
  if (fromConfig) {
    const name = configFile.split(/[\\/]/).pop() ?? configFile;
    return {
      abap2ui5: fromConfig,
      abap2ui5From: name,
      ...(settings.abap2ui5 && settings.abap2ui5 !== fromConfig
        ? { abap2ui5Shadowed: settings.abap2ui5 }
        : {}),
    };
  }
  if (settings.abap2ui5) {
    return {
      abap2ui5: settings.abap2ui5,
      ...(settings.system ? { abap2ui5From: `system '${settings.system.name}'` } : {}),
    };
  }
  return {};
}

/**
 * The check options a parsed config produces, over the VS Code settings.
 *
 * The precedence is the CLI's: the repo config wins wherever it speaks, the
 * settings fill in the rest - except `allow`, where the two lists MERGE,
 * because a repo-wide allowance and a personal one are both meant.
 */
export function optionsFromConfig(
  raw: LintConfig,
  configFile: string,
  settings: SettingsOptions
): CheckOptions {
  // only a real path may become one: `"baseline": true` is a typo, and
  // string work on it would throw out of every check that resolves options
  const baseline =
    typeof raw.baseline === "string" && raw.baseline ? raw.baseline : undefined;
  return {
    // `ui5` has already been folded into `minUi5` by the linter's validation
    minUi5: raw.minUi5 ?? settings.minUi5,
    // the deprecation horizon (`deprecated-after-target`) - the config's
    // alone, as for the CLI: there is no setting for it
    deprecatedAt: raw.deprecatedAt,
    // the config's own word, or the settings' - and `null` when neither
    // decided, which the linter treats as its own answer (see gate.ts)
    distribution: raw.distribution ?? settings.distribution,
    allow: [...new Set([...(raw.allow ?? []), ...settings.allow])],
    /*
     * Per RULE, not per block: the repo decides about the rules it names and
     * the settings fill in the rest. A personal opinion about a rule the
     * repository has one about would put the editor and CI on different
     * answers for the same file, which is the disagreement this whole module
     * exists to prevent - while a rule the repository says nothing about is
     * nobody else's business.
     */
    rules: mergeRules(settings.rules, raw.rules),
    baseline: baseline ? besideFile(configFile, baseline) : undefined,
    configFile,
    // `render: false` switches CI's render gate off - the editor's must not
    // announce a pass for a gate the repository does not run
    render: raw.render,
    // the repo-level path patterns the CLI's walk prunes - what the workspace
    // sweep has to prune too, or a rebuilt baseline names files CI never sees
    ignore: raw.ignore,
    // `properties: false` (no property gate) and `allClasses` (every class
    // collected, a viewless one judged by the source rules) - both change
    // what CI reports, so both reach the gate
    properties: raw.properties,
    allClasses: raw.allClasses,
    // the release the app runs on: the config's, else the system's
    ...releaseOf(raw, configFile, settings),
    // named only while a value of the profile is actually in effect - the
    // log line answers "where did this floor come from"
    ...(settings.system &&
    ((settings.system.minUi5 && raw.minUi5 === undefined) ||
      (settings.system.distribution &&
        (raw.distribution === undefined || raw.distribution === null)) ||
      (settings.system.abap2ui5 && !raw.abap2ui5))
      ? { systemProfile: settings.system.name }
      : {}),
  };
}

/** The repo config's rules over the settings', entry by entry. Undefined
 *  when neither side has an opinion, so the gate keeps its own defaults. */
function mergeRules(
  fromSettings: Record<string, unknown> | undefined,
  fromConfig: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  if (!fromSettings && !fromConfig) {
    return undefined;
  }
  return { ...fromSettings, ...fromConfig };
}

/** A baseline file's text as key -> count. An unreadable one suppresses
 *  nothing: the CLI fails on it, and hiding findings behind a broken file
 *  would be the exact opposite of what it is for. */
export function parseBaseline(text: string): Map<string, number> | null {
  try {
    const raw = JSON.parse(text) as { findings?: Record<string, number> };
    return new Map(Object.entries(raw.findings ?? {}));
  } catch {
    return null;
  }
}

/**
 * Drop the findings a baseline covers. Same contract as the desktop path:
 * mutates `findings`, returns how many went, and leaves stale entries for CI
 * to fail on.
 */
export function applyBaselineMap(
  findings: PropertyFinding[],
  baseline: Map<string, number>,
  baselineFile: string,
  sourceFilePath: string
): number {
  if (!baseline.size || !findings.length) {
    return 0;
  }
  // applyBaseline consumes the counts in place - copy, so one keystroke's
  // check does not eat the budget of the next
  const results = [{ file: sourceFilePath, findings }];
  const { suppressed } = applyBaseline(results, new Map(baseline), dirOf(baselineFile));
  findings.length = 0;
  findings.push(...results[0].findings);
  return suppressed;
}
