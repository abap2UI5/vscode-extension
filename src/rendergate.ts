import * as vscode from "vscode";
import { LINTER_RELEASE } from "./linterrelease";
import * as fs from "fs";
import * as path from "path";
import { spawn } from "child_process";
import { createHash } from "crypto";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import { createRequire } from "module";
import { CONFIG_SECTION } from "./settings";
import { bundleTrust } from "./checkcore";

/**
 * `tar` is 86 KB of the bundle for the one command that installs the render
 * gate, so `esbuild.js` builds it into its own file next to the bundle
 * (`dist/rendergate-tar.js`, from `src/rendergate-tar.ts`) and it is loaded
 * here on first use. Through `createRequire`, not `require`: the bundler
 * would inline a literal `require("tar")`, and it must leave this one for
 * node to resolve at runtime.
 */
type Tar = typeof import("./rendergate-tar");
let tarModule: Tar | undefined;
/** Also the `tar` "Install Report Converter" reads its archives with. */
export function loadTar(): Tar {
  if (!tarModule) {
    tarModule = createRequire(__filename)(path.join(__dirname, "rendergate-tar.js")) as Tar;
  }
  return tarModule;
}

/*
 * Self-installing render gate: downloads the self-contained checker bundle
 * (CLI + OpenUI5 runtime + playwright, published by abap2UI5-linter's CI)
 * into the extension's global storage and fetches
 * Chromium through playwright's own CLI - everything runs with VS Code's
 * bundled Node.js, so no node, npm or PATH setup is required on the
 * machine.
 *
 * Bundle selection: the linter CI publishes every bundle twice - under a
 * rolling tag and under an immutable per-commit tag. This build uses the
 * bundle of exactly the linter release it bundles: `@abap2ui5/linter` is an
 * exact npm version (LINTER_PIN), and package.json's `linterRelease` records
 * the commit that version was published from (LINTER_COMMIT) - both injected
 * by esbuild.js - so what the render gate executes is what this release was
 * tested with.
 *
 * The rolling tag is NOT a fallback, and used to be. That made a merge to the
 * linter's main branch change what every already-installed extension
 * downloaded next - no version negotiation, no pull request, no changelog
 * between a commit there and a checker running on somebody's machine here. It
 * is the one path in this ecosystem where merging reaches end users directly,
 * and it reached them silently. A missing per-commit bundle is now an error
 * that says what to do, because "the bundled release's build is unavailable"
 * and "here is a different build" are not the same answer.
 *
 * `abap2ui5.viewCheck.rollingBundle` opts back in, for somebody deliberately
 * testing an unreleased linter.
 */

const ROLLING_BUNDLE_URL =
  "https://github.com/abap2UI5/linter/releases/download/render-gate-bundle/view-check-bundle.tgz";
// the bundled linter's npm version and the commit that version was published
// from (linterrelease.ts) - the per-commit bundle tag is cut from the latter,
// since the linter publishes no per-version bundle
const LINTER_PIN = LINTER_RELEASE.version;
const LINTER_COMMIT = LINTER_RELEASE.commit;
const PINNED_BUNDLE_URL = LINTER_COMMIT
  ? `https://github.com/abap2UI5/linter/releases/download/render-gate-bundle-${LINTER_COMMIT.slice(0, 12)}/view-check-bundle.tgz`
  : undefined;

let installing = false;

/**
 * Why the render gate could not be run, when it could not.
 *
 * It lives here, next to the install, rather than as a flag in `viewcheck.ts`,
 * because the two things that CLEAR it are here: a finished install started
 * from the palette command, and one started from "Update Render Gate" in
 * `extension.ts`. A flag in the check could be set by the check and reset by
 * nothing it can see - which is exactly how a successful install still left
 * every save reporting "render gate skipped" until the window was reloaded.
 */
let failureReason: string | undefined;

/** What the check may truthfully say about the render half before running it. */
export type RenderGateState =
  /** A checker is available - the gate can be started. */
  | { kind: "installed" }
  /** Nothing is installed; the check would fall back to npx. */
  | { kind: "missing" }
  /** An install is running right now - starting a checker from a directory
   *  being swapped underneath it is not worth the race. */
  | { kind: "busy" }
  /** Its checker failed to start in this session, and nothing has changed
   *  since that could have fixed it. */
  | { kind: "failed"; reason: string };

/**
 * The one answer to "can the render half run right now, and if not why".
 *
 * `checkerInstalled` is the caller's half of it: which command would be run
 * (an explicit setting, a self-installed gate, a local checkout, or the npx
 * fallback) is resolved in `checkcore.ts` from the settings, and only the
 * caller has them.
 */
export function renderGateState(checkerInstalled: boolean): RenderGateState {
  if (installing) {
    return { kind: "busy" };
  }
  if (failureReason) {
    return { kind: "failed", reason: failureReason };
  }
  return checkerInstalled ? { kind: "installed" } : { kind: "missing" };
}

/** Record that the checker could not be started - the check calls this when
 *  spawning failed, so later saves skip the gate instead of paying for the
 *  same failure again. */
export function noteRenderGateFailure(reason: string): void {
  failureReason = reason;
}

/** Forget a recorded failure - whatever was wrong may have been fixed (a
 *  setting changed, a gate installed). The next check pays for one spawn to
 *  find out. */
export function clearRenderGateFailure(): void {
  failureReason = undefined;
}

function baseDir(context: vscode.ExtensionContext): string {
  return path.join(context.globalStorageUri.fsPath, "render-gate");
}

/** Path of the installed checker CLI, or undefined when not installed. */
export function renderGateCli(
  context: vscode.ExtensionContext
): string | undefined {
  const cli = path.join(baseDir(context), "cli.mjs");
  return fs.existsSync(cli) ? cli : undefined;
}

/** The browsers directory the installed gate uses (PLAYWRIGHT_BROWSERS_PATH). */
export function renderGateBrowsers(context: vscode.ExtensionContext): string {
  return path.join(baseDir(context), "browsers");
}

function runWithVsCodeNode(
  args: string[],
  extraEnv: Record<string, string>,
  log: (m: string) => void,
  signal?: AbortSignal
): Promise<void> {
  return new Promise((resolve, reject) => {
    // the signal is what makes Cancel work DURING the Chromium download -
    // without it the button only took effect once playwright was through
    const child = spawn(process.execPath, args, {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", ...extraEnv },
      signal,
      windowsHide: true, // no console window on Windows (childproc.ts)
    });
    let stderr = "";
    child.stdout.on("data", (c) => {
      const line = String(c).trim();
      if (line) {
        log(`render-gate: ${line.slice(0, 200)}`);
      }
    });
    child.stderr.on("data", (c) => (stderr += String(c)));
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`exit code ${code}${stderr ? `: ${stderr.slice(0, 300)}` : ""}`))
    );
  });
}

/** How long the bundle download may take before it is treated as stuck. A
 *  fetch without a limit that stalls silently never settles - and with it
 *  the install, whose guard flag then refuses every retry. */
const DOWNLOAD_TIMEOUT_MS = 5 * 60 * 1000;

/** Downloads to `dest` and returns the SHA-256 of what was written. */
async function download(
  url: string,
  dest: string,
  signal: AbortSignal
): Promise<string> {
  const res = await fetch(url, { signal });
  if (!res.ok || !res.body) {
    throw new Error(`download failed - HTTP ${res.status} for ${url}`);
  }
  const digest = createHash("sha256");
  await pipeline(
    Readable.fromWeb(res.body as import("stream/web").ReadableStream),
    async function* (source: AsyncIterable<Buffer>) {
      for await (const chunk of source) {
        digest.update(chunk);
        yield chunk;
      }
    },
    fs.createWriteStream(dest),
    { signal }
  );
  return digest.digest("hex");
}

/** Where the remembered digest of a bundle url lives. Keyed by url, so the
 *  rolling bundle (which is MEANT to change) and each per-commit bundle are
 *  tracked apart. */
const digestKey = (url: string): string => `abap2ui5.bundleDigest:${url}`;

/**
 * What this build is willing to execute from a downloaded archive.
 *
 * The DECISION is `bundleTrust` in `checkcore.ts` - it is the security policy
 * behind a runtime code download, so it is a pure function with tests rather
 * than a branch reachable only from a running install. What is left here is
 * what needs an editor: fetching the published checksum, reading and writing
 * the remembered digest, logging, and turning a rejection into a throw that
 * aborts the install before anything is unpacked.
 */
async function verifyBundle(
  context: vscode.ExtensionContext,
  url: string,
  actual: string,
  log: (m: string) => void
): Promise<void> {
  let published: string | undefined;
  try {
    const res = await fetch(`${url}.sha256`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) {
      // `<hex>  view-check-bundle.tgz`, the shasum(1) format
      const hex = /\b([0-9a-f]{64})\b/i.exec(await res.text())?.[1];
      published = hex?.toLowerCase();
    }
  } catch {
    // no checksum asset published, or offline mid-install - fall through to
    // the remembered digest, which is the check that does not need the network
  }
  const decision = bundleTrust({
    url,
    actual,
    published,
    remembered: context.globalState.get<string>(digestKey(url)),
    // The rolling tag is republished on every linter merge - a changed
    // digest there is the expected case, not the alarm.
    rolling: url === ROLLING_BUNDLE_URL,
    // the build's own record speaks for the per-commit bundle only
    pinned: url === PINNED_BUNDLE_URL ? LINTER_RELEASE.bundleSha256 || undefined : undefined,
  });
  if (!decision.accept) {
    throw new Error(decision.message);
  }
  log(decision.log);
}

/** Remembers the digest of a bundle that INSTALLED - not of one that merely
 *  downloaded: a proxy's 200 block page was accepted as the first install,
 *  failed to extract, and its hash then refused the real bundle at that url
 *  for good ("changed since it was last installed"). */
async function rememberBundle(
  context: vscode.ExtensionContext,
  url: string,
  actual: string
): Promise<void> {
  await context.globalState.update(digestKey(url), actual);
}

/** Install leftovers of a window that crashed mid-install - each can be a
 *  third of a gigabyte. Only old ones: a younger one may be another
 *  window's install in progress. */
async function removeStaleStaging(dir: string): Promise<void> {
  const parent = path.dirname(dir);
  const prefix = `${path.basename(dir)}.installing`;
  let names: string[];
  try {
    names = await fs.promises.readdir(parent);
  } catch {
    return;
  }
  for (const name of names) {
    if (!name.startsWith(prefix)) {
      continue;
    }
    const full = path.join(parent, name);
    try {
      const { mtimeMs } = await fs.promises.stat(full);
      if (Date.now() - mtimeMs > STALE_STAGING_MS) {
        await fs.promises.rm(full, { recursive: true, force: true });
      }
    } catch {
      // gone already, or not ours to remove
    }
  }
}

/** Removes what an install no longer needs. A file still held - by the
 *  download a Cancel just ended, by a check running from the old gate - is a
 *  leftover, never the install's outcome: thrown, it reported a finished
 *  install as failed, and swallowed the message of one that did fail. */
async function removeLeftover(
  dir: string,
  log: (m: string) => void
): Promise<void> {
  try {
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (err) {
    log(`render-gate: ${dir} left behind - ${String(err)}`);
  }
}

const STALE_STAGING_MS = 24 * 60 * 60 * 1000;

/** Download the checker bundle and Chromium into global storage. Returns
 *  true when the gate is ready afterwards. `showLog` reveals the output
 *  channel the failure message points at - one click instead of a hunt
 *  through View → Output. */
export async function installRenderGate(
  context: vscode.ExtensionContext,
  log: (m: string) => void,
  showLog?: () => void
): Promise<boolean> {
  if (installing) {
    log("render-gate: an install is already running - not starting a second one");
    return false;
  }
  installing = true;
  const dir = baseDir(context);
  // Built next to the real directory and swapped in only once it holds a
  // working gate: installing over the top used to delete the installation
  // first, so re-running the command offline left the user with no gate at
  // all instead of the one they already had.
  // Unique per attempt: global storage is shared by every window, and two
  // windows installing at once (both accepted the offer) removed and
  // overwrote each other's download under one fixed name.
  const staging = `${dir}.installing-${process.pid}-${Date.now().toString(36)}`;
  const previous = `${dir}.previous`;
  const aborter = new AbortController();
  const timeout = setTimeout(
    () => aborter.abort(new Error("download timed out")),
    DOWNLOAD_TIMEOUT_MS
  );
  try {
    return await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: "abap2UI5: installing the render gate",
        cancellable: true,
      },
      async (progress, token) => {
        token.onCancellationRequested(() =>
          aborter.abort(new Error("install cancelled"))
        );
        progress.report({ message: "downloading the checker bundle (~30 MB)..." });
        log(`render-gate: installing to ${dir}`);
        // rm/promises: the leftovers can be a third of a gigabyte (Chromium
        // included), and a sync removal blocks the whole extension host
        await removeStaleStaging(dir);
        fs.mkdirSync(staging, { recursive: true });
        const tgz = path.join(staging, "bundle.tgz");
        const allowRolling = vscode.workspace
          .getConfiguration(CONFIG_SECTION)
          .get<boolean>("viewCheck.rollingBundle", false);

        let bundleUrl: string;
        let digest: string;
        if (PINNED_BUNDLE_URL && !allowRolling) {
          try {
            bundleUrl = PINNED_BUNDLE_URL;
            digest = await download(PINNED_BUNDLE_URL, tgz, aborter.signal);
            log(
              `render-gate: bundle ${LINTER_COMMIT.slice(0, 12)} (the release commit of the bundled linter ${LINTER_PIN})`
            );
          } catch (e) {
            if (aborter.signal.aborted) {
              throw aborter.signal.reason instanceof Error
                ? aborter.signal.reason
                : e;
            }
            throw new Error(
              `no render-gate bundle published for linter ${LINTER_PIN} ` +
                `(release commit ${LINTER_COMMIT.slice(0, 12)}), which is the one this extension build was tested against. ` +
                `Update the extension - a newer build bundles a linter release that has one - or set ` +
                `abap2ui5.viewCheck.rollingBundle to accept the linter's current main instead. ` +
                `(${e instanceof Error ? e.message : String(e)})`
            );
          }
        } else {
          bundleUrl = ROLLING_BUNDLE_URL;
          digest = await download(ROLLING_BUNDLE_URL, tgz, aborter.signal);
          log(
            PINNED_BUNDLE_URL
              ? "render-gate: rolling bundle (abap2ui5.viewCheck.rollingBundle) - this is the linter's current main, not the release this build bundles"
              : "render-gate: rolling bundle - this build names no linter release commit"
          );
        }

        // before anything out of the archive is unpacked, let alone run
        progress.report({ message: "verifying the download..." });
        await verifyBundle(context, bundleUrl, digest, log);
        // the downloads the deadline guards are through - disarmed here so
        // it cannot fire a pointless abort into a long Chromium install
        clearTimeout(timeout);

        progress.report({ message: "extracting..." });
        await loadTar().x({ file: tgz, cwd: staging });
        await fs.promises.rm(tgz, { force: true });
        if (!fs.existsSync(path.join(staging, "cli.mjs"))) {
          throw new Error("bundle did not contain cli.mjs");
        }
        if (token.isCancellationRequested) {
          throw new Error("install cancelled");
        }

        progress.report({
          message: "downloading Chromium for headless rendering (one time)...",
        });
        await runWithVsCodeNode(
          [
            path.join(staging, "node_modules", "playwright", "cli.js"),
            "install",
            "chromium",
          ],
          { PLAYWRIGHT_BROWSERS_PATH: path.join(staging, "browsers") },
          log,
          aborter.signal
        );
        if (token.isCancellationRequested) {
          throw new Error("install cancelled");
        }

        // the download is through and the bundle is complete - only now does
        // the installation that was there make way
        await fs.promises.rm(previous, { recursive: true, force: true });
        if (fs.existsSync(dir)) {
          fs.renameSync(dir, previous);
        }
        try {
          fs.renameSync(staging, dir);
        } catch (err) {
          if (fs.existsSync(previous) && !fs.existsSync(dir)) {
            fs.renameSync(previous, dir); // put the old one back
          }
          throw err;
        }
        await removeLeftover(previous, log);
        await rememberBundle(context, bundleUrl, digest);

        log("render-gate: installed");
        /* There is a working gate now, so whatever failed to start before is
         * no longer what the check will run. Resetting it HERE covers every
         * caller - the palette command, the one-time offer, "Update Render
         * Gate" - and the config event the `update` below fires does not:
         * when `viewCheck.render` was already true (the very state in which
         * spawning failed) VS Code fires nothing at all. */
        clearRenderGateFailure();
        await vscode.workspace
          .getConfiguration(CONFIG_SECTION)
          .update("viewCheck.render", true, vscode.ConfigurationTarget.Global);
        vscode.window.showInformationMessage(
          "abap2UI5: render gate installed - from now on view checks also " +
            "render the view in headless Chromium."
        );
        return true;
      }
    );
  } catch (err) {
    // an aborted spawn reports a generic AbortError - the reason the abort
    // was requested with ("install cancelled", "download timed out") is the
    // message worth showing
    const cause =
      aborter.signal.aborted && aborter.signal.reason instanceof Error
        ? aborter.signal.reason
        : err;
    log(`render-gate: install failed - ${String(cause)}`);
    /*
     * Only the half-built one goes - whatever was installed before is still
     * where it was, and still works.
     *
     * `previous` goes with it. A failure AFTER the swap leaves the old
     * installation parked under that name, and nothing but the next install
     * attempt would ever remove it - which is a third of a gigabyte
     * (Chromium included) sitting in global storage for someone who just
     * decided not to try again.
     */
    await removeLeftover(staging, log);
    if (fs.existsSync(dir)) {
      await removeLeftover(previous, log);
    }
    const buttons = showLog ? ["Show Log"] : [];
    void vscode.window
      .showErrorMessage(
        `abap2UI5: render gate install failed (${String(cause).slice(0, 120)}). ` +
          "Details in the abap2UI5 output channel.",
        ...buttons
      )
      .then((pick) => {
        if (pick === "Show Log") {
          showLog?.();
        }
      });
    return false;
  } finally {
    clearTimeout(timeout);
    installing = false;
  }
}

/**
 * What "abap2UI5: Update Render Gate" reports before reinstalling: which
 * bundle URL is in effect (the per-commit one of the bundled release, or the
 * rolling tag), the linter release this build bundles, whether a gate is
 * installed at all, and the digest remembered for that URL - the
 * trust-on-first-use anchor `verifyBundle` compares the next download
 * against.
 */
export function renderGateStatus(context: vscode.ExtensionContext): {
  installed: boolean;
  bundleUrl: string;
  /** The npm version of the bundled linter; undefined in a dev build. */
  pinnedVersion?: string;
  /** The full SHA of the commit that version was published from, which names
   *  its render-gate bundle; undefined in a dev build. */
  pinnedCommit?: string;
  /** The remembered sha256 of the effective bundle URL, when one download
   *  from it has been verified before. */
  storedDigest?: string;
} {
  const allowRolling = vscode.workspace
    .getConfiguration(CONFIG_SECTION)
    .get<boolean>("viewCheck.rollingBundle", false);
  const bundleUrl =
    PINNED_BUNDLE_URL && !allowRolling ? PINNED_BUNDLE_URL : ROLLING_BUNDLE_URL;
  return {
    installed: renderGateCli(context) !== undefined,
    bundleUrl,
    pinnedVersion: LINTER_PIN || undefined,
    pinnedCommit: LINTER_COMMIT || undefined,
    storedDigest: context.globalState.get<string>(digestKey(bundleUrl)),
  };
}

/** One-time offer to install the gate; shown when the render gate is wanted
 *  (or would be useful) but nothing is installed. */
export async function offerInstall(
  context: vscode.ExtensionContext,
  log: (m: string) => void,
  reason: string,
  showLog?: () => void
): Promise<void> {
  const pick = await vscode.window.showInformationMessage(
    `abap2UI5: ${reason}`,
    "Install Render Gate",
    "Not Now"
  );
  if (pick === "Install Render Gate") {
    await installRenderGate(context, log, showLog);
  }
}

export function registerRenderGate(
  context: vscode.ExtensionContext,
  log: (m: string) => void,
  showLog?: () => void
): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("abap2ui5.installRenderGate", () =>
      installRenderGate(context, log, showLog)
    )
  );
}
