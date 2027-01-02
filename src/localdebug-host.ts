import * as fs from "fs";
import * as path from "path";
import { register } from "module";
import { pathToFileURL } from "url";
import {
  instrument,
  statementStarts,
  type Mapping,
  type MethodInfo,
  type StatementStart,
} from "./vendor/playground/instrument";
import {
  debugCommand,
  installDebugger,
  operationEnded,
  setDebugSink,
  type DebugMessage,
} from "./vendor/playground/debug";
import { DEBUG_PREFIX } from "./localdebug";

/*
 * The debugger's half inside the local backend's host process - `vscode`-free,
 * bundled on its own as `dist/localdebug-host.mjs` (an ES module, esbuild.js)
 * and imported by the launcher (`localbackend-host.mjs`) only when the
 * extension starts it with `ABAP2UI5_LOCAL_DEBUG=1`.
 *
 * It is the browser playground's debugger, run in Node (its
 * docs/design/debugger.md): the transpiler has no option for statement hooks,
 * so the playground writes them into the transpiler's output, guided by the
 * source mappings and abaplint's statements (`instrument`, vendored), and the
 * hooks call its runtime half (`abap.dbg`, vendored). What is this module's
 * own is the glue the playground does not need:
 *
 * - the mappings come from the `.mjs.map` files the transpile wrote beside
 *   each module (`write_source_map: true` in mcp-server's build), so they are
 *   decoded here (`decodeMappings`);
 * - the statements come from `@abaplint/core`, which the build installs into
 *   the runtime directory when asked for its lint tooling (`withLint`);
 * - only the workspace's own classes are instrumented - a module counts when
 *   its source map points into the folder the launcher collected the sources
 *   into (`findDevModules`); the framework stays the package's, untouched;
 * - the instrumented code never touches the disk: a module loader hook
 *   (`module.register`) hands it to the import of the module's URL, so the
 *   next plain start finds the build exactly as the transpile wrote it;
 * - `abap.dbg` is put on the runtime by the instrumented module itself, on its
 *   first line (the runtime object is created by the build's own init.mjs,
 *   after this module ran);
 * - the events go out on stdout as `ABAP2UI5_DEBUG {...}` lines, the commands
 *   come in on stdin, one JSON object per line: no listener, nothing another
 *   process can reach.
 */

export { DEBUG_PREFIX };
/** The global the instrumented modules take `abap.dbg` from. */
export const DBG_KEY = "abap2ui5.localDebug";

// ---------------------------------------------------------------- source maps

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** A source map's `mappings` as the playground's instrument( ) takes them:
 *  generated and original lines 1-based, columns 0-based, the source as the
 *  map names it. Segments without a source (a generated column alone) are
 *  left out. */
export function decodeMappings(mappings: string, sources: readonly string[]): Mapping[] {
  const out: Mapping[] = [];
  let source = 0;
  let line = 0;
  let column = 0;
  const groups = mappings.split(";");
  for (let g = 0; g < groups.length; g++) {
    let generated = 0;
    for (const segment of groups[g].split(",")) {
      if (segment === "") {
        continue;
      }
      const values: number[] = [];
      let value = 0;
      let shift = 0;
      for (const ch of segment) {
        const digit = BASE64.indexOf(ch);
        if (digit < 0) {
          throw new Error(`not a source map segment: ${segment}`);
        }
        value += (digit & 31) << shift;
        if (digit & 32) {
          shift += 5;
        } else {
          values.push(value & 1 ? -(value >>> 1) : value >>> 1);
          value = 0;
          shift = 0;
        }
      }
      generated += values[0] ?? 0;
      if (values.length < 4) {
        continue;
      }
      source += values[1];
      line += values[2];
      column += values[3];
      out.push({
        generated: { line: g + 1, column: generated },
        original: { line: line + 1, column },
        source: sources[source] ?? "",
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------- the build

interface SourceMapFile {
  sources?: string[];
  sourceRoot?: string;
  mappings?: string;
}

/** A transpiled module of the workspace's own. */
export interface DevModule {
  /** The module's absolute path. */
  file: string;
  /** Its source map, parsed. */
  map: SourceMapFile;
}

function isInside(dir: string, file: string): boolean {
  const rel = path.relative(dir, file);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/**
 * The modules under `appsDir` that were transpiled from the sources in
 * `boxDir` - the workspace's own classes, nothing of the framework: a module
 * named after one of the box's objects whose source map points into the box.
 * Test-class modules are left out (an app's roundtrip never runs them).
 */
export function findDevModules(appsDir: string, boxDir: string): DevModule[] {
  const objects = new Set<string>();
  for (const name of fs.readdirSync(boxDir)) {
    const m = /^([a-z0-9_]+\.(?:clas|intf))\./i.exec(name);
    if (m) {
      objects.add(m[1].toLowerCase());
    }
  }
  const out: DevModule[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules") {
          walk(full);
        }
        continue;
      }
      const m = /^([a-z0-9_]+\.(?:clas|intf))\.(?:[a-z_]+\.)?mjs$/i.exec(entry.name);
      if (!m || !objects.has(m[1].toLowerCase()) || /\.testclasses\.mjs$/i.test(entry.name)) {
        continue;
      }
      let map: SourceMapFile;
      try {
        map = JSON.parse(fs.readFileSync(`${full}.map`, "utf8")) as SourceMapFile;
      } catch {
        continue;
      }
      const sources = (map.sources ?? []).map((s) => path.resolve(dir, map.sourceRoot ?? "", s));
      if (sources.length > 0 && sources.every((s) => isInside(boxDir, s))) {
        out.push({ file: full, map });
      }
    }
  };
  walk(appsDir);
  return out.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}

/** The minimum of `@abaplint/core` this module uses. */
export interface AbaplintCore {
  Registry: new () => {
    addFile(file: unknown): unknown;
    parse(): unknown;
    getObjects(): Iterable<{ getABAPFiles?: () => { getFilename(): string }[] }>;
  };
  MemoryFile: new (name: string, text: string) => unknown;
}

/** abaplint's statements of every ABAP file in the box, by file name. */
export function statementsOf(core: AbaplintCore, boxDir: string): Map<string, StatementStart[]> {
  const reg = new core.Registry();
  for (const name of fs.readdirSync(boxDir)) {
    if (/\.(abap|xml)$/i.test(name)) {
      reg.addFile(new core.MemoryFile(name, fs.readFileSync(path.join(boxDir, name), "utf8")));
    }
  }
  reg.parse();
  const out = new Map<string, StatementStart[]>();
  for (const obj of reg.getObjects()) {
    if (typeof obj.getABAPFiles !== "function") {
      continue; // a table or a data element has no ABAP
    }
    for (const file of obj.getABAPFiles()) {
      out.set(path.basename(file.getFilename()), statementStarts(file));
    }
  }
  return out;
}

// esbuild keeps this a real AsyncFunction in the bundle
const AsyncFunction = (async () => undefined).constructor as new (...args: string[]) => unknown;

/** A static import or the module's export, which a function body cannot
 *  hold - blanked (the line kept) for the parse check. */
const MODULE_ONLY = /^\s*(?:import\s[^;]*\sfrom\s*["'][^"']+["'];?|import\s*["'][^"']+["'];?|export\s*\{[^}]*\};?)\s*$/;

/** Why `js`, an ES module, does not parse - undefined when it does. Its
 *  static imports and its export are blanked first; everything else the
 *  transpiler writes (top-level await, classes) parses as an async body. */
export function moduleParseError(js: string): string | undefined {
  const body = js
    .split("\n")
    .map((line) => (MODULE_ONLY.test(line) ? "" : line))
    .join("\n");
  try {
    new AsyncFunction(body);
    return undefined;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/** The line the instrumented module starts with, on its first line: the
 *  runtime half onto the runtime object, which the build's init.mjs created. */
export const DBG_PRELUDE = `globalThis.abap.dbg ??= globalThis[Symbol.for(${JSON.stringify(DBG_KEY)})]; `;

/** Per ABAP file, each method's span and the lines a breakpoint can sit on. */
export type Stops = Record<string, Pick<MethodInfo, "cls" | "method" | "start" | "end" | "lines" | "blind">[]>;

export interface DebugBuild {
  /** Module URL -> instrumented source, for the loader hook. */
  sources: Record<string, string>;
  stops: Stops;
  /** Modules left plain, and why - a breakpoint in them is not verified. */
  problems: string[];
  /** The instrumented modules' file names, for the log. */
  modules: string[];
}

/**
 * The debug build of the workspace's own modules: each instrumented, parsed,
 * and kept as the source its URL is served with. A module that cannot be
 * instrumented, or whose instrumented code does not parse, stays plain and
 * is named in `problems` - it costs its breakpoints, never the app.
 */
export function debugBuild(modules: DevModule[], statements: Map<string, StatementStart[]>): DebugBuild {
  const out: DebugBuild = { sources: {}, stops: {}, problems: [], modules: [] };
  for (const mod of modules) {
    const name = path.basename(mod.file);
    let result: ReturnType<typeof instrument>;
    try {
      const code = fs.readFileSync(mod.file, "utf8");
      result = instrument(code, decodeMappings(mod.map.mappings ?? "", mod.map.sources ?? []), statements);
    } catch (e) {
      out.problems.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    if (!result) {
      continue; // nothing to stop at (an interface)
    }
    const js = DBG_PRELUDE + result.js;
    const broken = moduleParseError(js);
    if (broken) {
      out.problems.push(`${name}: the instrumented module does not parse (${broken}) - it runs without breakpoints`);
      continue;
    }
    // Node resolves imports through symlinks by default. Keep the lexical
    // URL too for --preserve-symlinks and for callers using the build path.
    out.sources[pathToFileURL(mod.file).href] = js;
    out.sources[pathToFileURL(fs.realpathSync(mod.file)).href] = js;
    out.modules.push(name);
    for (const m of result.methods) {
      (out.stops[m.file] ??= []).push({
        cls: m.cls,
        method: m.method,
        start: m.start,
        end: m.end,
        lines: m.lines,
        blind: m.blind,
      });
    }
  }
  return out;
}

/** The loader hook: the instrumented source for its module's URL, every
 *  other import as Node would load it. A `data:` module - no file to ship. */
export const LOADER_HOOK =
  "let sources = {};" +
  "export function initialize(data) { sources = (data && data.sources) || {}; }" +
  "export async function load(url, context, next) {" +
  " if (Object.prototype.hasOwnProperty.call(sources, url)) return { format: 'module', source: sources[url], shortCircuit: true };" +
  " return next(url, context); }";

/** Serves the debug build's modules from now on (before the host imports them). */
export function serveDebugBuild(build: DebugBuild): void {
  register(`data:text/javascript,${encodeURIComponent(LOADER_HOOK)}`, { data: { sources: build.sources } });
}

// ---------------------------------------------------------------- the runtime

/** The runtime half, wired: `abap.dbg` where the instrumented modules find
 *  it, every event as a line through `write`, the commands from `command`. */
export function startDebugRuntime(write: (line: string) => void): {
  /** One stdin line: `{ id, cmd, args }`. Anything else is ignored. */
  command(line: string): void;
  /** A roundtrip (every request in flight) ended. */
  operationEnded(): void;
} {
  const holder: { dbg?: unknown } = {};
  installDebugger(holder);
  (globalThis as Record<symbol, unknown>)[Symbol.for(DBG_KEY)] = holder.dbg;
  setDebugSink((message: DebugMessage) => write(`${DEBUG_PREFIX}${JSON.stringify(message)}\n`));
  return {
    command(line) {
      let data: unknown;
      try {
        data = JSON.parse(line);
      } catch {
        return;
      }
      if (data && typeof data === "object" && typeof (data as { cmd?: unknown }).cmd === "string") {
        debugCommand(data as { id?: number; cmd: string; args?: Record<string, unknown> });
      }
    },
    operationEnded() {
      operationEnded("roundtrip");
    },
  };
}

/** The minimum of a request and a response the gate needs. */
interface GateRequest {
  method?: string;
}
interface GateResponse {
  once(event: "close", listener: () => void): unknown;
}

/**
 * In front of the host's handler while the debugger is on. The playground's
 * debugger runs one operation at a time (its worker does), and its stack is
 * one stack: so the app's roundtrips (POST) are handed on one at a time - a
 * second one waits for the first to be answered, also while that one is
 * stopped at a breakpoint. Everything else (the app's static files) goes
 * through at once. When nothing is in flight any more, `onIdle` - the
 * runtime half drops a step that was still pending with the roundtrip.
 */
export function roundtripGate<Q extends GateRequest, S extends GateResponse>(
  next: (req: Q, res: S) => void,
  onIdle: () => void
): (req: Q, res: S) => void {
  let inFlight = 0;
  let chain: Promise<void> = Promise.resolve();
  const settle = () => {
    inFlight--;
    if (inFlight === 0) {
      onIdle();
    }
  };
  return (req, res) => {
    inFlight++;
    // a response closes once: one given up while it waits for its turn has
    // to be noticed then, or its turn would never end
    let gone = false;
    res.once("close", () => (gone = true));
    if (String(req.method ?? "GET").toUpperCase() !== "POST") {
      res.once("close", settle);
      next(req, res);
      return;
    }
    const turn = chain.then(
      () =>
        new Promise<void>((done) => {
          if (gone) {
            settle();
            done();
            return;
          }
          let finished = false;
          const finish = () => {
            if (!finished) {
              finished = true;
              settle();
              done();
            }
          };
          res.once("close", finish);
          try {
            next(req, res);
          } catch {
            // the host's handler threw: the request is lost, the queue is not
            finish();
          }
        })
    );
    chain = turn.catch(() => undefined);
  };
}
