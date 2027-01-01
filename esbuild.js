const esbuild = require("esbuild");
const fs = require("fs");
const path = require("path");

const production = process.argv.includes("--production");
const watch = process.argv.includes("--watch");
const tests = process.argv.includes("--tests");
// with --tests: the build `npm run test:coverage` measures (see buildTests)
const coverage = process.argv.includes("--coverage");
const webTests = process.argv.includes("--webtest");
const desktopTests = process.argv.includes("--desktoptest");

/** The UI5 metadata snapshot of the bundled view checker ships next to the
 *  bundle - the property gate reads it at runtime. The config-file schema
 *  travels the same way: `contributes.jsonValidation` points at the copy, so
 *  editing `abap2ui5lint.jsonc` validates against exactly the bundled linter
 *  release's schema, offline.
 *
 *  `data/icons.json` is the third, and it does NOT go next to the bundle: the
 *  icon rules are the one place the linter resolves its own data file itself,
 *  from `import.meta.url` + "../data" - which in this CJS bundle is the shim's
 *  `__filename`, i.e. `dist/../data`. So the copy has to land in the extension
 *  ROOT's `data/`, and it serves `dist-test/` (`dist-test/../data`) with it.
 *
 *  Without the copy nothing breaks loudly: `loadIcons` treats an unreadable
 *  file as an empty registry by design, so `unknown-icon`, `icon-too-new` and
 *  `icon-removed` simply never fired in the editor while CI reported them -
 *  the same silent-metadata trap as a missing `dist/properties.json`, for the
 *  data file that arrived later. The gate on it is the `unknown-icon`
 *  assertion in `src/test/gate.parity.test.ts` - it fails with "the linter's
 *  data/icons.json is not where the bundle looks for it" when this copy stops
 *  landing in the extension root's `data/`. */
function copySnapshot() {
  const data = path.join(
    path.dirname(require.resolve("@abap2ui5/linter/properties")),
    "..",
    "data"
  );
  fs.mkdirSync("dist", { recursive: true });
  fs.copyFileSync(
    path.join(data, "properties.json"),
    path.join("dist", "properties.json")
  );
  fs.copyFileSync(
    path.join(data, "abap2ui5lint.schema.json"),
    path.join("dist", "abap2ui5lint.schema.json")
  );
  fs.mkdirSync("data", { recursive: true });
  fs.copyFileSync(
    path.join(data, "icons.json"),
    path.join("data", "icons.json")
  );
  /* The portable profile the opt-in `portable-app` rule judges against goes
   * the same way as icons.json - the linter computes its path from
   * `import.meta.url` + "../data" (`PORTABLE_PROFILE_URL`), and gate.ts reads
   * it there. */
  fs.copyFileSync(
    path.join(data, "portable-v1.json"),
    path.join("data", "portable-v1.json")
  );
  copyCompat(data, "dist");
  copyOwnData("dist");
}

/** The extension's own generated data that is read at runtime rather than
 *  bundled: app-template's snapshot (300 KB, "New Project from Template"
 *  and "Add Agent Setup to Workspace" read it through `workspace.fs` on
 *  first use, `src/apptemplatefile.ts`) and the z2ui5_if_client reference
 *  (`clientapi.ts` reads it beside the bundle on the first `client->`
 *  completion, the web entry through `workspace.fs` at activation). As
 *  imported JSON modules the two were a third of the desktop bundle, parsed
 *  by every window that activated the extension. The test build gets the
 *  same copies: `clientapi.ts` resolves its file next to its own bundle. */
const OWN_DATA_FILES = ["app-template.json", "client-api.json"];
const LOCAL_BACKEND_LAUNCHER = "localbackend-host.mjs";
function copyOwnData(outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  fs.copyFileSync("src/preview-geometry.cjs", path.join(outDir, "preview-geometry.cjs"));
  for (const file of OWN_DATA_FILES) {
    fs.copyFileSync(path.join("src", "data", file), path.join(outDir, file));
  }
  /* The local backend's launcher (src/localbackend.ts starts it with node,
   * or through npx with the pinned mcp-server on PATH): a plain ES module
   * that imports mcp-server's own library at run time, so it is copied, never
   * bundled. The test build gets it too - localbackend.test.ts starts it. */
  fs.copyFileSync(
    path.join("src", LOCAL_BACKEND_LAUNCHER),
    path.join(outDir, LOCAL_BACKEND_LAUNCHER)
  );
}

/** The local backend's debugger half (src/localdebug-host.ts with the
 *  playground's vendored debugger): an ES module next to the launcher, which
 *  imports it only when the extension starts a debug session - so it is a
 *  bundle of its own, in the format the launcher imports. */
function localDebugHostConfig(outfile) {
  return {
    entryPoints: ["src/localdebug-host.ts"],
    bundle: true,
    format: "esm",
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: "node",
    target: "node20",
    outfile,
    logLevel: "info",
  };
}

/** Copies a data file the bundled linter release may not ship yet; removes a
 *  stale copy when it does not. */
function copyIfShipped(source, target) {
  if (fs.existsSync(source)) {
    fs.copyFileSync(source, target);
  } else {
    fs.rmSync(target, { force: true });
  }
}

/** The linter's compatibility record (`data/compat.json`, its `./compat`
 *  export) travels next to the bundle like the snapshot does - `compat.ts`
 *  reads it there. It is the newest of the data files, so a linter release
 *  may not ship it yet: then nothing is copied and a copy from an earlier build
 *  is removed, so the extension reports "no compatibility record" instead of
 *  a stale one. */
function copyCompat(data, outDir) {
  let source;
  try {
    source = require.resolve("@abap2ui5/linter/compat");
  } catch {
    source = path.join(data, "compat.json");
  }
  copyIfShipped(source, path.join(outDir, "compat.json"));
}

/** Linter subpaths the gate reaches for that a release may not export yet
 *  (gate.ts requires them inside a try and feature-detects what came back).
 *  One the installed release does not export resolves to an EMPTY module
 *  here, so the bundle never asks node for it at runtime - an unresolved
 *  `require` would otherwise stay in the bundle and could pick up some other
 *  copy of the linter from a parent `node_modules` of the extension. */
// Empty at the 0.9.0 pin: `./portable` is exported now and imported
// outright. The plugin stays for the next subpath a release adds.
const LATER_LINTER_SUBPATHS = [];
const absentLinterExports = {
  name: "absent-linter-exports",
  setup(build) {
    const filter = new RegExp(
      `^(?:${LATER_LINTER_SUBPATHS.map((s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")).join("|")})$`
    );
    build.onResolve({ filter }, (args) => {
      try {
        require.resolve(args.path);
        return undefined; // exported: resolved and bundled as usual
      } catch {
        return { path: args.path, namespace: "absent-linter-export" };
      }
    });
    build.onLoad({ filter: /.*/, namespace: "absent-linter-export" }, () => ({
      contents: "module.exports = {};",
      loader: "js",
    }));
  },
};

/** The linter release this build bundles, stamped into the desktop bundle.
 *
 *  `@abap2ui5/linter` is an exact npm version in package.json, and the
 *  VERSION comes from package-lock.json - the file `npm ci` installs from, so
 *  the stamp names what is actually in node_modules. The render gate needs
 *  more than that: the linter publishes its self-contained checker bundle
 *  under immutable per-COMMIT release tags (`render-gate-bundle-<sha12>`,
 *  its bundle.yml), never per version, and the npm tarball carries no commit.
 *  So package.json records the release commit of that version under
 *  `linterRelease` - written by bump-linter.yml from the registry's
 *  `gitHead`, which is the commit the `v<version>` tag names - and it is
 *  stamped only while it speaks for the version the lock installs. A record
 *  that lags behind the lock would otherwise point the render gate at the
 *  bundle of a linter this build was not tested with; `linterpin.test.ts`
 *  fails on the lag, this merely refuses to stamp it.
 *
 *  A dev build without either runs the render gate off the rolling tag
 *  (see rendergate.ts). */
function linterPin() {
  let version = "";
  let commit = "";
  let bundleSha256 = "";
  try {
    const lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8"));
    version = lock.packages?.["node_modules/@abap2ui5/linter"]?.version || "";
    const release = JSON.parse(fs.readFileSync("package.json", "utf8")).linterRelease;
    if (
      version &&
      release?.version === version &&
      /^[0-9a-f]{40}$/.test(release?.commit || "")
    ) {
      commit = release.commit;
      // the SHA-256 of that commit's render-gate bundle, recorded by the
      // same bump: what "Install Render Gate" may unpack and run
      if (/^[0-9a-f]{64}$/.test(release?.bundleSha256 || "")) {
        bundleSha256 = release.bundleSha256;
      }
    }
  } catch {
    // no manifests to read from - a dev build with nothing stamped
  }
  return { version, commit, bundleSha256 };
}

/* Shared with the test build: the linter's ESM modules use import.meta.url,
 * which does not exist in a CJS bundle. */
const LINTER = linterPin();
const ESM_IN_CJS = {
  define: {
    "import.meta.url": "import_meta_url",
    // the bundled linter's npm version, and the release commit whose
    // render-gate bundle matches it (rendergate.ts, diagnosticsreport.ts)
    "process.env.LINTER_PIN": JSON.stringify(LINTER.version),
    "process.env.LINTER_COMMIT": JSON.stringify(LINTER.commit),
    "process.env.LINTER_BUNDLE_SHA256": JSON.stringify(LINTER.bundleSha256),
  },
  inject: ["scripts/import-meta-url-shim.mjs"],
  plugins: [absentLinterExports],
};

/**
 * The test bundle. `node --test` runs plain JavaScript, so the TypeScript
 * sources go through the same bundler the extension does - which also means
 * the tests exercise the modules exactly as they are shipped. Only modules
 * that do not import `vscode` can be tested this way, and that is precisely
 * the boundary the pure helpers were extracted along.
 */
async function buildTests() {
  const dir = "src/test";
  const entryPoints = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".test.ts"))
    .map((f) => path.join(dir, f));
  // Start from nothing: `npm test` runs `dist-test/*.test.cjs`, so the bundle
  // of a test that was renamed or deleted would keep running (and keep
  // passing, or failing on a module that no longer exists) until somebody
  // removed the directory by hand. Everything below recreates what the tests
  // read next to themselves (properties.json, compat.json, the own data
  // files, the agent client).
  fs.rmSync("dist-test", { recursive: true, force: true });
  await esbuild.build({
    entryPoints,
    bundle: true,
    format: "cjs",
    platform: "node",
    outdir: "dist-test",
    outExtension: { ".js": ".cjs" },
    // Also what `npm run test:coverage` reads the `src/` lines off - the
    // test build is the only one whose maps leave the build machine
    // (.vscodeignore drops every `*.map`, the production build writes none).
    sourcemap: true,
    // Coverage alone keeps what the bundler would drop: a function no test
    // imports is otherwise in no bundle at all, and a table that cannot see
    // it calls its module covered. `npm test` runs the modules as shipped.
    ...(coverage ? { treeShaking: false } : {}),
    external: ["vscode", "node:test", "node:assert"],
    logLevel: "info",
    ...ESM_IN_CJS,
  });
  // The property-gate tests read the snapshot from next to the bundle.
  fs.copyFileSync(
    path.join("dist", "properties.json"),
    path.join("dist-test", "properties.json")
  );
  // and compat.test.ts reads the record from there, when the release ships one
  copyCompat(
    path.join(path.dirname(require.resolve("@abap2ui5/linter/properties")), "..", "data"),
    "dist-test"
  );
  // clientapi.ts reads client-api.json next to the bundle it runs in
  copyOwnData("dist-test");
  // agentapps.ts loads the vendored agent client from next to its own
  // bundle (src/agent-client.ts) - the test bundles sit in dist-test/, so
  // the real loader needs the file there too
  await esbuild.build(agentClientConfig("dist-test/agent-client.js"));
  // the launcher (copied above) imports the debugger half from next to itself
  await esbuild.build(localDebugHostConfig("dist-test/localdebug-host.mjs"));
}

/** The vendored agent client as its own file next to the bundle -
 *  `agentapps.ts` loads it on the first app_* call (see
 *  src/agent-client.ts). Same shape as the `tar` bundle below. */
function agentClientConfig(outfile) {
  return {
    entryPoints: ["src/agent-client.ts"],
    bundle: true,
    format: "cjs",
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: "node",
    outfile,
    logLevel: "info",
  };
}

/**
 * The web extension host bundle (vscode.dev, browser-based BAS): the same
 * sources, platform `browser`. The node builtins some modules import at load
 * time (the linter computes a default snapshot path with fs/path/url) are
 * aliased to shims that load fine and are never called - the web entry feeds
 * the snapshot through `vscode.workspace.fs` instead.
 */
function webConfig() {
  return {
    entryPoints: ["src/web/extension.ts"],
    bundle: true,
    format: "cjs",
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: "browser",
    outfile: "dist/web/extension.js",
    external: ["vscode"],
    alias: {
      fs: "./scripts/web-shims/fs.js",
      path: "./scripts/web-shims/path.js",
      url: "./scripts/web-shims/url.js",
    },
    define: {
      "import.meta.url": "import_meta_url",
      // A browser worker has neither; they only feed module-load-time path
      // constants nothing in the web graph ever reads (snapshot.ts resolves
      // its file next to the bundle, but the web entry feeds the snapshot
      // through vscode.workspace.fs instead). Without the define the bare
      // identifier throws at load time - the web smoke test caught exactly
      // that.
      __dirname: '"/web"',
      __filename: '"/web/extension.js"',
      // A browser worker has no `process` either, so these are ReferenceErrors
      // rather than missing functions. The linter calls `process.cwd()` on
      // every `applyRules` - without the define every web check threw and the
      // view check went silent on vscode.dev with nothing but a log line.
      "process.cwd": "web_process_cwd",
      "process.env": "web_process_env",
      "process.getuid": "web_process_getuid",
    },
    inject: [
      "scripts/import-meta-url-web-shim.mjs",
      "scripts/web-shims/process.mjs",
    ],
    plugins: [absentLinterExports],
    logLevel: "info",
  };
}

async function main() {
  if (production) {
    /* The production build starts from nothing. `dist/` is what vsce
     * packages, and nothing else ever removed a file from it - whether a
     * locally built .vsix carried a stale bundle (dist/web/test.js, see
     * .vscodeignore's history of exactly that) depended purely on what had
     * been built before. `data/` and `dist-test/` are build output of the
     * same runs, so they go with it; copySnapshot() below recreates
     * dist/properties.json, dist/abap2ui5lint.schema.json and data/icons.json
     * before anything is bundled or packaged. */
    for (const dir of ["dist", "dist-test", "data"]) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  copySnapshot();
  if (tests) {
    await buildTests();
    return;
  }
  if (webTests) {
    // The suite @vscode/test-web loads inside the browser host - next to
    // the web bundle it exercises.
    await esbuild.build({
      ...webConfig(),
      entryPoints: ["src/web/test/suite.ts"],
      outfile: "dist/web/test.js",
    });
    return;
  }
  if (desktopTests) {
    // The suite @vscode/test-electron loads inside a real desktop host. It
    // lands in `dist-test/`, not `dist/`: `dist/` is what gets packaged, and
    // the web suite's own bundle already had to be excluded from the .vsix by
    // hand after being shipped in locally built ones. A test bundle has no
    // business in the directory the extension is packaged from.
    await esbuild.build({
      entryPoints: ["src/test/desktop/suite.ts"],
      bundle: true,
      format: "cjs",
      platform: "node",
      outfile: "dist-test/desktop/suite.js",
      sourcemap: true,
      // The host provides it, and it cannot be resolved at build time.
      external: ["vscode"],
      logLevel: "info",
    });
    return;
  }
  const ctx = await esbuild.context({
    entryPoints: ["src/extension.ts"],
    bundle: true,
    format: "cjs",
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: "node",
    outfile: "dist/extension.js",
    // vscode is provided by the runtime, it must not be bundled.
    external: ["vscode"],
    // The bundled @abap2ui5/linter modules use import.meta.url, which
    // does not exist in a CJS bundle - substitute a __filename-based URL.
    ...ESM_IN_CJS,
    logLevel: "info",
  });
  // The desktop entry (`main` in package.json): decides whether the window
  // needs the extension and loads dist/extension.js when it does - a few KB,
  // so a window that activated for some XML file parses those and not the
  // bundle above (src/activate.ts, src/relevance.ts). It reaches the main
  // bundle through createRequire, so nothing of it is inlined here.
  const entryCtx = await esbuild.context({
    entryPoints: ["src/activate.ts"],
    bundle: true,
    format: "cjs",
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: "node",
    outfile: "dist/activate.js",
    external: ["vscode"],
    logLevel: "info",
  });
  const webCtx = await esbuild.context(webConfig());
  // `tar`, for the render-gate installer alone, as its own file next to the
  // bundle - rendergate.ts loads it on first use (see src/rendergate-tar.ts)
  const tarCtx = await esbuild.context({
    entryPoints: ["src/rendergate-tar.ts"],
    bundle: true,
    format: "cjs",
    minify: production,
    sourcemap: !production,
    sourcesContent: false,
    platform: "node",
    outfile: "dist/rendergate-tar.js",
    logLevel: "info",
  });

  // the vendored agent client, for the system MCP server's app_* tools
  // alone - agentapps.ts loads it on the first call (see src/agent-client.ts)
  const agentCtx = await esbuild.context(agentClientConfig("dist/agent-client.js"));
  // the local backend's debugger half, next to the launcher that imports it
  const debugHostCtx = await esbuild.context(localDebugHostConfig("dist/localdebug-host.mjs"));

  if (watch) {
    await ctx.watch();
    await entryCtx.watch();
    await webCtx.watch();
    await tarCtx.watch();
    await agentCtx.watch();
    await debugHostCtx.watch();
    console.log("[watch] esbuild is watching for changes...");
  } else {
    await ctx.rebuild();
    await entryCtx.rebuild();
    await webCtx.rebuild();
    await tarCtx.rebuild();
    await agentCtx.rebuild();
    await debugHostCtx.rebuild();
    await ctx.dispose();
    await entryCtx.dispose();
    await webCtx.dispose();
    await tarCtx.dispose();
    await agentCtx.dispose();
    await debugHostCtx.dispose();
  }
}

// `webshim.test.ts` builds a probe with the web configuration itself, so the
// shims are tested inside the bundle shape they exist for
module.exports = { webConfig };

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
