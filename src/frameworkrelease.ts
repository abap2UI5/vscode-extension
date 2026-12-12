/*
 * frameworkrelease - "which abap2UI5 release does this system run?",
 * answered by the system.
 *
 * The linter's release-gated rules (`abap2ui5-api-too-new`, `removed-api`)
 * judge only when they know the release the app runs on - the `abap2ui5`
 * key of `abap2ui5lint.jsonc`. Without it they are silent, and most
 * repositories never set it. The connected system knows: the release is the
 * `version` constant of interface `z2ui5_if_app`
 * (`CONSTANTS version TYPE string VALUE \`1.152.0\`.`), and its source is one
 * ADT GET away through the proxy that already holds the credentials.
 *
 * Decisions only - the request goes through an injected fetch (the proxy's
 * `fetchFromSystem` in production, a fake in the tests), the cache is plain
 * data the caller keeps in `globalState`. Never on the check's path: the
 * check reads the last known value, and the read runs in the background
 * after a launch or a connection check (`systemrelease.ts`).
 *
 * `vscode`-free.
 */

/** The interface whose constant carries the release. A renamed installation
 *  (abaplint's rename, `zmyns_if_app`) carries the same constant under its
 *  own name; abap2UI5 ships no `/z2ui5/` namespaced variant, but a name
 *  with a namespace is encoded the way ADT addresses one. */
export const RELEASE_INTERFACE = "z2ui5_if_app";

/** The ADT path of an interface's main source. abap-adt-api reads a class's
 *  or interface's source at `<object uri>/source/main`, the object uri of an
 *  interface being `/sap/bc/adt/oo/interfaces/<name>`; a namespace's
 *  slashes travel percent-encoded (`%2fns%2fif_app`). */
export function interfaceSourcePath(name: string, sapClient?: string): string {
  return (
    "/sap/bc/adt/oo/interfaces/" +
    encodeURIComponent(name.toLowerCase()) +
    "/source/main" +
    (sapClient ? `?sap-client=${encodeURIComponent(sapClient)}` : "")
  );
}

/** A release as the linter's config takes it: `major.minor.patch`. */
const RELEASE_RE = /^\d+\.\d+\.\d+$/;

export function isRelease(value: unknown): value is string {
  return typeof value === "string" && RELEASE_RE.test(value);
}

/**
 * The `version` constant of an interface source, or undefined when it has
 * none. Comment lines (`*` in column 1) and line-end comments (`"`) are
 * skipped, so a commented-out old constant is not read; the keyword case
 * does not matter; the value may be a string template (backticks, the
 * framework's spelling) or a quoted literal, inside a chained `CONSTANTS:`
 * too. Only a `major.minor.patch` value counts - anything else is not a
 * release the linter could compare against.
 */
export function parseFrameworkRelease(source: string): string | undefined {
  const code = source
    .split(/\r?\n/)
    .map((line) => (line.startsWith("*") ? "" : stripLineComment(line)))
    .join("\n");
  const m =
    /(?:\bCONSTANTS\b\s*:?|,)\s*version\s+TYPE\s+string\s+VALUE\s+(`|')\s*([^`'\n]*?)\s*\1/i.exec(
      code
    );
  const value = m?.[2];
  return isRelease(value) ? value : undefined;
}

/** A line without its `"` comment - a `"` inside a literal or template is
 *  no comment. */
function stripLineComment(line: string): string {
  let quote: string | undefined;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) {
        quote = undefined;
      }
    } else if (c === "'" || c === "`" || c === "|") {
      quote = c;
    } else if (c === '"') {
      return line.slice(0, i);
    }
  }
  return line;
}

/** What the system said. `missing`: it answered, without the interface or
 *  without a release in it (an abap2UI5 older than the constant, or none
 *  installed). `unknown`: no usable answer (no ADT, no authorization, the
 *  network) - the last known value stays. */
export type ReleaseAnswer =
  | { kind: "release"; release: string }
  | { kind: "missing"; status: number }
  | { kind: "unknown"; reason: string };

/** The fetch the read goes through - `SapProxy.fetchFromSystem`'s shape. */
export type ReleaseFetch = (
  path: string,
  accept: string,
  options: { background: boolean }
) => Promise<{ status: number; body: string }>;

/**
 * Reads the release from the system. A background request: a 401 of this
 * probe neither trips the proxy's breaker nor asks for a new logon - a user
 * without ADT authorization keeps a working preview.
 */
export async function readFrameworkRelease(
  fetch: ReleaseFetch,
  sapClient?: string
): Promise<ReleaseAnswer> {
  let answer: { status: number; body: string };
  try {
    answer = await fetch(interfaceSourcePath(RELEASE_INTERFACE, sapClient), "text/plain, */*", {
      background: true,
    });
  } catch (err) {
    return { kind: "unknown", reason: err instanceof Error ? err.message : String(err) };
  }
  if (answer.status === 404) {
    return { kind: "missing", status: 404 };
  }
  if (answer.status !== 200) {
    return { kind: "unknown", reason: `HTTP ${answer.status}` };
  }
  const release = parseFrameworkRelease(answer.body);
  return release ? { kind: "release", release } : { kind: "missing", status: 200 };
}

/** The cache: per system origin, the release last read and when. An origin
 *  rather than a profile name: two profiles on one host (two clients) are
 *  one system, and repository objects are client-independent. */
export type ReleaseCache = Readonly<Record<string, { release: string; at: number }>>;

/** The cache as stored, read tolerantly - an entry that is not a release
 *  is dropped, never handed to the linter. */
export function readReleaseCache(raw: unknown): ReleaseCache {
  const out: Record<string, { release: string; at: number }> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return out;
  }
  for (const [origin, entry] of Object.entries(raw as Record<string, unknown>)) {
    const e = entry as { release?: unknown; at?: unknown } | null;
    if (e && isRelease(e.release)) {
      out[origin] = { release: e.release, at: typeof e.at === "number" ? e.at : 0 };
    }
  }
  return out;
}

/** The cache after an answer: a release replaces the entry, `missing`
 *  removes it (the system answered and has none), `unknown` keeps it. */
export function withAnswer(
  cache: ReleaseCache,
  origin: string,
  answer: ReleaseAnswer,
  now: number
): ReleaseCache {
  if (answer.kind === "release") {
    return { ...cache, [origin]: { release: answer.release, at: now } };
  }
  if (answer.kind === "missing" && cache[origin]) {
    const next = { ...cache };
    delete next[origin];
    return next;
  }
  return cache;
}

/** The status bar's tooltip line about the release - what the check does
 *  with it, and that a repository config wins. */
export function releaseTooltip(origin: string, release: string): string {
  return (
    `**${origin}** runs abap2UI5 ${release} (the \`version\` constant of ` +
    `\`${RELEASE_INTERFACE}\`). The view check judges the release-gated rules ` +
    "(abap2ui5-api-too-new, removed-api) against it - unless the repository's " +
    "`abap2ui5lint.jsonc` sets `abap2ui5`: the config wins, as in CI."
  );
}
