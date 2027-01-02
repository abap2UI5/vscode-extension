import type { GateResult } from "./gate";
import type { PlacedFindings } from "./diagnostics";
import { GateMemo, PublishedFindings, SweepEntry } from "./checkschedule";
import { configGeneration } from "./lintconfig";

/*
 * viewcheckcaches - the desktop view check's two result caches and the one
 * rule that empties both: the per-document gate memo (`memos`, read and
 * seeded by `findingsNow` and `checkDocument` in viewcheck.ts) and the
 * workspace sweep's per-file cache (`sweepCache`, filled by
 * viewchecksweep.ts). They sit in one module because
 * `dropCachesIfConfigChanged` drops them together, and the generations they
 * were filled under are assigned here and nowhere else - the other modules
 * import `cachedUnderConfig` as a read-only live binding.
 *
 * `vscode`-free: the active system's generation is handed in by the caller
 * (`checkTargetGeneration` lives with the settings reader in checktarget.ts,
 * which is plumbing), so the rule that empties the caches is a unit test.
 */

/**
 * The gate result of a document as it stands right now, memoised per
 * document on its version and the config generation - one slot per URI, so
 * two checkable editors side by side do not evict each other. `findingsNow`
 * and `checkDocument` both read and seed it (`GateMemo`), so whichever asks
 * first for a version runs the gate and the other reads the result: the
 * lens and code-action refetch ~250 ms after a change used to gate first,
 * and the live check 400 ms after it gated the identical text again.
 * `baselined` rides along so the check's log line is what it was.
 *
 * The quick-fix provider needs the findings, and it must not work off the
 * findings behind the diagnostics currently shown: a fix carries character
 * offsets into the source it was computed from, and between the last check
 * and the moment the lightbulb is opened the buffer may have moved.
 * Recomputing is a few milliseconds - applying a stale offset would corrupt
 * the file.
 */
export const memos = new GateMemo<{ gate: GateResult; baselined: number }>();

/** The config generation the memos and the sweep cache were filled under -
 *  see `configGeneration`. */
export let cachedUnderConfig = configGeneration();

/** The same for the active system: what its profile contributes to the
 *  options (`checkTargetGeneration` in checktarget.ts). Unset until the
 *  first call - which then drops two empty caches. */
let cachedUnderTarget: number | undefined;

/**
 * Drops both result caches when a config or the check target changed under
 * them - called right after options were resolved, which is when a changed
 * chain is noticed. `targetGeneration` is `checkTargetGeneration()`.
 */
export function dropCachesIfConfigChanged(targetGeneration: number): void {
  const now = configGeneration();
  if (now !== cachedUnderConfig || targetGeneration !== cachedUnderTarget) {
    cachedUnderConfig = now;
    cachedUnderTarget = targetGeneration;
    memos.clear();
    sweepCache.clear();
  }
}

/** Gate results per file, keyed on what the text was when it was gated - the
 *  open document's version, or the file's mtime. Pre-baseline, so one cache
 *  serves the check, the fix and the baseline rebuild alike; dropped whenever
 *  a config or a setting changes the answer. Never the text: the ranges and
 *  a fingerprint of it (`SweepEntry`). */
export const sweepCache = new Map<string, SweepEntry<PlacedFindings>>();

export function clearSweepCache(): void {
  sweepCache.clear();
}

/**
 * What the render gate last said about a document, per version. The gate
 * runs on save only - and every other check of the same text (the class
 * index moving 300 ms after that save, a baselined finding, a switch of
 * system, the workspace check) published its findings with NO render
 * errors, so a view that fails `XMLView.create` looked clean again without
 * anything having changed. Kept raw: the repository's waiver
 * (`rules['render-error']`) is applied when the answer is used, so an edited
 * config is honoured.
 */
export interface KeptRender {
  version: number;
  errors: string[];
  /** The render ran and reported no error - what a stale waiver is judged on. */
  clean: boolean;
}

const renders = new Map<string, KeptRender>();

/** A render run under way: the run's generation, the version it reads, and
 *  whether somebody asked for the result out loud. */
interface RenderInFlight {
  generation: number;
  version: number;
  announce: boolean;
}

const rendersInFlight = new Map<string, RenderInFlight>();

export function keepRender(key: string, render: KeptRender): void {
  renders.set(key, render);
}

/** The render verdict for exactly this version of the document, if any. */
export function keptRender(key: string, version: number): KeptRender | undefined {
  const kept = renders.get(key);
  return kept?.version === version ? kept : undefined;
}

export function renderStarted(
  key: string,
  generation: number,
  version: number,
  announce: boolean
): void {
  rendersInFlight.set(key, { generation, version, announce });
}

/** Ends the run of `generation` - a newer run's entry stays. */
export function renderEnded(key: string, generation: number): void {
  if (rendersInFlight.get(key)?.generation === generation) {
    rendersInFlight.delete(key);
  }
}

/**
 * The request a check starts with. One that finds a render of the SAME text
 * under way supersedes that run, whose answer is then thrown away - so it
 * takes over what the run was asked for: it has to render itself, or the
 * save's render verdict never arrives, and to say the result when the run
 * was the "Check Views" command, which otherwise ended without a word.
 */
export function takingOverRender<R extends { render: boolean; announce: boolean }>(
  key: string,
  version: number,
  asked: R
): R {
  const running = rendersInFlight.get(key);
  return running?.version === version
    ? { ...asked, render: true, announce: asked.announce || running.announce }
    : asked;
}

/** What closing a document may take away - see `PublishedFindings`. */
export const publishedFindings = new PublishedFindings();

/** A closed document: its versions restart at 1 when it is opened again. */
export function forgetDocument(key: string): void {
  renders.delete(key);
  rendersInFlight.delete(key);
  publishedFindings.forget(key);
}
