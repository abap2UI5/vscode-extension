import * as vscode from "vscode";
import type { SapProxy } from "./proxy";
import { originOf } from "./urls";
import { checkTargetChanged } from "./checktarget";
import { showSystemRelease } from "./ui5detect";
import {
  readFrameworkRelease,
  readReleaseCache,
  ReleaseCache,
  withAnswer,
} from "./frameworkrelease";
import type { SystemProfile } from "./systems";

/*
 * The plumbing around `frameworkrelease.ts`: the release each system runs,
 * cached per origin in `globalState`, read back for the check target, and
 * refreshed IN THE BACKGROUND - after a launch (F9, and Select System's
 * relaunch of a running app) once per origin and session, and after every
 * passed connection check. The check never waits for it: it uses the last
 * known value, and a newly read one re-checks what is open
 * (`checkTargetChanged`).
 *
 * Select System without a running app starts no proxy for the new system -
 * reading it would mean a logon nobody asked for - so the cached value of
 * that system applies at once and the next launch or check refreshes it.
 */

const CACHE_KEY = "abap2ui5.frameworkRelease";

/** Origins read this session - the release changes with a pull into the
 *  system, not between two F9s. A connection check reads regardless. */
const readThisSession = new Set<string>();

function cacheOf(context: vscode.ExtensionContext): ReleaseCache {
  return readReleaseCache(context.globalState.get<unknown>(CACHE_KEY));
}

/** The release last read from a system, if any - what the check uses. The
 *  built-in local profile runs the workspace's own classes: none. */
export function knownRelease(
  context: vscode.ExtensionContext,
  system: SystemProfile | undefined
): string | undefined {
  if (!system || system.local) {
    return undefined;
  }
  const origin = originOf(system.template.replace(/\{class\}/gi, "x"));
  return origin ? cacheOf(context)[origin]?.release : undefined;
}

/**
 * Reads the system's abap2UI5 release through the running proxy and keeps
 * the answer. Fire-and-forget; silent on every failure path but the log.
 */
export async function refreshSystemRelease(
  context: vscode.ExtensionContext,
  proxy: SapProxy,
  origin: string,
  log: (m: string) => void,
  sapClient?: string,
  options: { force?: boolean } = {}
): Promise<void> {
  if (!options.force && readThisSession.has(origin)) {
    // read already - but the status bar may have shown another system since
    // (A, then B, then A again): it drops the release on a change of system,
    // and nothing put it back
    showSystemRelease(context, origin, cacheOf(context)[origin]?.release);
    return;
  }
  readThisSession.add(origin);
  const answer = await readFrameworkRelease(
    (path, accept, opts) => proxy.fetchFromSystem(path, accept, opts),
    sapClient
  );
  if (proxy.systemOrigin !== origin) {
    // the proxy forwards to another system by now (a switch while the read
    // was under way): the answer is not `origin`'s to keep
    readThisSession.delete(origin);
    log(`system-release: ${origin} is no longer the system the proxy serves - answer dropped`);
    return;
  }
  const before = cacheOf(context);
  const after = withAnswer(before, origin, answer, Date.now());
  if (answer.kind === "unknown") {
    // the last known value stays; asked again next session or next check
    readThisSession.delete(origin);
    log(
      `system-release: could not read the abap2UI5 release of ${origin} (${answer.reason})` +
        (before[origin] ? ` - keeping ${before[origin].release}` : "")
    );
    if (before[origin]) {
      showSystemRelease(context, origin, before[origin].release);
    }
    return;
  }
  log(
    answer.kind === "release"
      ? `system-release: ${origin} runs abap2UI5 ${answer.release}`
      : `system-release: ${origin} has no z2ui5_if_app=>version (HTTP ${answer.status}) - ` +
          "the release-gated rules stay silent unless abap2ui5lint.jsonc sets abap2ui5"
  );
  showSystemRelease(context, origin, after[origin]?.release);
  if (before[origin]?.release === after[origin]?.release) {
    if (after !== before) {
      await context.globalState.update(CACHE_KEY, after); // only the timestamp moved
    }
    return;
  }
  await context.globalState.update(CACHE_KEY, after);
  // the checks compare against the active system's release - re-check
  checkTargetChanged();
}
