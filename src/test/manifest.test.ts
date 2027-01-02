import { settingsOf } from "../manifestsettings";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as path from "path";

/*
 * The manifest and the code drift silently: a command registered without a
 * `contributes.commands` entry never reaches the palette, an entry without
 * a registration errors at runtime - and `tsc` sees neither. This test
 * cross-checks the two, in both directions, by statically scanning every
 * source for `registerCommand("…")`.
 */

const ROOT = path.join(__dirname, "..");

interface Manifest {
  contributes: {
    commands: Array<{ command: string; title: string; category?: string }>;
    /** An entry is a command OR a nested submenu, never both. */
    menus?: Record<string, Array<{ command?: string; submenu?: string }>>;
    submenus?: Array<{ id: string; label: string }>;
    viewsWelcome?: Array<{ view: string; contents: string }>;
    views?: Record<string, Array<{ id: string; when?: string }>>;
    keybindings?: Array<{ command: string }>;
  };
}

const manifest = JSON.parse(
  fs.readFileSync(path.join(ROOT, "package.json"), "utf8")
) as Manifest;

/**
 * Commands registered in code but deliberately NOT contributed: internal
 * commands that take arguments and are only ever invoked programmatically
 * (from a code action, a webview, another command). Adding one here is a
 * statement that it must never appear in the palette.
 */
const NOT_CONTRIBUTED = new Set([
  // invoked by the quick-fix code action with (baselineFile, sourceFile,
  // finding) arguments - meaningless without them
  "abap2ui5.addToBaseline",
]);

/** Every `registerCommand("abap2ui5.…")` in the sources, with its file. */
function registeredCommands(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "test") {
          continue; // fixtures in tests are not registrations
        }
        walk(full);
        continue;
      }
      if (!entry.name.endsWith(".ts")) {
        continue;
      }
      const text = fs.readFileSync(full, "utf8");
      for (const m of text.matchAll(
        /registerCommand\(\s*["'`]([^"'`]+)["'`]/g
      )) {
        const list = found.get(m[1]) ?? [];
        list.push(path.relative(ROOT, full));
        found.set(m[1], list);
      }
    }
  };
  walk(path.join(ROOT, "src"));
  return found;
}

const registered = registeredCommands();
const contributed = manifest.contributes.commands.map((c) => c.command);

test("the scan finds the registrations at all", () => {
  // guards the regex against a refactor that changes the call shape -
  // an empty scan would make the two direction tests pass vacuously
  assert.ok(registered.size >= 20, `only found ${registered.size} commands`);
  assert.ok(registered.has("abap2ui5.run"));
});

test("every contributed command is registered somewhere in the code", () => {
  const missing = contributed.filter((command) => !registered.has(command));
  assert.deepEqual(
    missing,
    [],
    "contributes.commands entries without a registerCommand - " +
      "these error at runtime when invoked"
  );
});

test("every registered command is contributed (or a documented exception)", () => {
  const missing = [...registered.keys()].filter(
    (command) =>
      !contributed.includes(command) && !NOT_CONTRIBUTED.has(command)
  );
  assert.deepEqual(
    missing,
    [],
    "registerCommand calls without a contributes.commands entry - " +
      "add the entry, or document the exception in NOT_CONTRIBUTED"
  );
});

test("the exception list does not go stale", () => {
  for (const command of NOT_CONTRIBUTED) {
    assert.ok(
      registered.has(command),
      `${command} is excepted but no longer registered - drop it from NOT_CONTRIBUTED`
    );
    assert.ok(
      !contributed.includes(command),
      `${command} is excepted but IS contributed now - drop it from NOT_CONTRIBUTED`
    );
  }
});

test("no command is contributed twice", () => {
  assert.equal(new Set(contributed).size, contributed.length);
});

test("menus and keybindings only reference contributed commands", () => {
  const known = new Set(contributed);
  const declaredSubmenus = new Set(
    (manifest.contributes.submenus ?? []).map((entry) => entry.id)
  );
  for (const [menu, entries] of Object.entries(
    manifest.contributes.menus ?? {}
  )) {
    for (const entry of entries) {
      // A menu entry is either a command or a nested submenu - the submenu
      // that puts every abap2UI5 action behind one right-click entry is the
      // second kind, and carries no command of its own.
      if (entry.submenu) {
        assert.ok(
          declaredSubmenus.has(entry.submenu),
          `menus.${menu} opens submenu ${entry.submenu}, which is not declared in contributes.submenus`
        );
        continue;
      }
      assert.ok(
        entry.command !== undefined && known.has(entry.command),
        `menus.${menu} references unknown command ${entry.command}`
      );
    }
  }
  // and every declared submenu is actually opened from somewhere, or it is
  // invisible to the user no matter what it holds
  for (const id of declaredSubmenus) {
    const opened = Object.values(manifest.contributes.menus ?? {}).some(
      (entries) => entries.some((entry) => entry.submenu === id)
    );
    assert.ok(opened, `submenu ${id} is declared but no menu opens it`);
  }
  for (const binding of manifest.contributes.keybindings ?? []) {
    assert.ok(
      known.has(binding.command),
      `keybinding references unknown command ${binding.command}`
    );
  }
});

test("Activate's button and key are offered on the same files", () => {
  /** What an entry asks of the file, without the clauses every entry has. */
  const fileCondition = (when: string | undefined): string =>
    (when ?? "")
      .split(" && ")
      .filter((part) => !/^(?:!isWeb|editorTextFocus|(?:editorLangId|resourceLangId) == abap)$/.test(part))
      .join(" && ");
  const entriesOf = (menu: string, command: string) =>
    (manifest.contributes.menus?.[menu] ?? []).filter((e) => e.command === command) as Array<{
      when?: string;
    }>;
  // the context menu has it on every ABAP file: with the Local backend it
  // rebuilds after an interface or a program was changed, too
  assert.equal(
    fileCondition(entriesOf("abap2ui5.editorContext", "abap2ui5.activate")[0]?.when),
    ""
  );
  const title = entriesOf("editor/title", "abap2ui5.activate");
  assert.equal(title.length, 1);
  const wanted = fileCondition(title[0].when);
  assert.match(wanted, /resourceScheme == adt/);
  const others = [
    ...((manifest.contributes.keybindings ?? []) as Array<{ command: string; when?: string }>).filter(
      (k) => k.command === "abap2ui5.activate"
    ),
  ];
  assert.equal(others.length, 1);
  for (const other of others) {
    assert.equal(fileCondition(other.when), wanted);
  }
});

test("the XML reconstruction is offered on ABAP only - an XML view has nothing to reconstruct", () => {
  // the submenu opens on XML files too, and the command answered there with
  // "open an ABAP class that builds views"
  const entry = (manifest.contributes.menus?.["abap2ui5.editorContext"] ?? []).find(
    (e) => e.command === "abap2ui5.showReconstructedXml"
  ) as { when?: string } | undefined;
  assert.match(entry?.when ?? "", /resourceLangId == abap/);
});

test("the welcome text of an empty view links only to real commands", () => {
  // These are the one thing a user sees when a tree has nothing to show, and
  // a link to a command that no longer exists fails silently on click.
  const known = new Set(contributed);
  const viewIds = new Set(
    Object.values(manifest.contributes.views ?? {}).flatMap((entries) =>
      entries.map((entry) => entry.id)
    )
  );
  for (const welcome of manifest.contributes.viewsWelcome ?? []) {
    assert.ok(
      viewIds.has(welcome.view),
      `viewsWelcome targets ${welcome.view}, which is not a contributed view`
    );
    for (const [, command] of welcome.contents.matchAll(
      /command:([\w.]+)/g
    )) {
      assert.ok(
        known.has(command),
        `the welcome text of ${welcome.view} links to unknown command ${command}`
      );
    }
  }
});

test("every command carries the abap2ui5 prefix and the shared category", () => {
  for (const entry of manifest.contributes.commands) {
    assert.match(entry.command, /^abap2ui5\./);
    // The palette prefix comes from the category, once - a title that
    // repeats it would render as "abap2UI5: abap2UI5: …".
    assert.equal(
      entry.category,
      "abap2UI5",
      `${entry.command} - every command carries category "abap2UI5"`
    );
    assert.ok(
      !entry.title.startsWith("abap2UI5"),
      `${entry.command} - the title must not repeat the category prefix`
    );
  }
});

/*
 * Desktop-only commands, and where they may appear.
 *
 * The web extension host registers a fraction of the commands: the language
 * features, the property gate, the wizards. Everything that needs a socket or
 * a process - the preview, F9, the ADT integration, the MCP server - exists
 * only in `src/extension.ts`. A contribution that offers one of those in the
 * web host is a button (or a key) that answers "command not found".
 *
 * `menus.commandPalette` has carried `"when": "!isWeb"` entries for this from
 * the start. The editor-title buttons and the keybindings did not, so on
 * vscode.dev a play button appeared over any ABAP file and F9 failed - which
 * is exactly the kind of drift no compiler sees.
 *
 * The web command set is computed the way the bundler sees it: walk the
 * relative imports out of `src/web/extension.ts` and collect every
 * `registerCommand` in the modules it actually reaches.
 */

/** Every `abap2ui5.*` command reachable from an entry point's import graph. */
function commandsReachableFrom(entry: string): Set<string> {
  const seen = new Set<string>();
  const found = new Set<string>();
  const visit = (file: string): void => {
    const resolved = [file, `${file}.ts`, path.join(file, "index.ts")].find(
      (candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile()
    );
    if (!resolved || seen.has(resolved)) {
      return;
    }
    seen.add(resolved);
    const text = fs.readFileSync(resolved, "utf8");
    for (const m of text.matchAll(/registerCommand\(\s*["'`]([^"'`]+)["'`]/g)) {
      found.add(m[1]);
    }
    // `import … from "./x"`, `export … from "./x"` and `import("./x")`
    for (const m of text.matchAll(/from\s+["'](\.[^"']+)["']|import\(\s*["'](\.[^"']+)["']/g)) {
      const spec = m[1] ?? m[2];
      visit(path.resolve(path.dirname(resolved), spec));
    }
  };
  visit(path.join(ROOT, entry));
  return found;
}

const webCommands = commandsReachableFrom("src/web/extension.ts");

test("the web entry really is a subset - the scan resolves something", () => {
  assert.ok(
    webCommands.has("abap2ui5.openHomepage"),
    "the web import walk found nothing - the scan is broken, not the manifest"
  );
  assert.ok(
    !webCommands.has("abap2ui5.run"),
    "abap2ui5.run is reachable from the web entry now - if the preview really " +
      "works there, the !isWeb gating below is what should change"
  );
});

const walkthroughs = (
  manifest as unknown as {
    contributes: {
      walkthroughs: Array<{
        steps: Array<{ id: string; description: string; when?: string; completionEvents?: string[] }>;
      }>;
    };
  }
).contributes.walkthroughs;

test("no contribution offers a desktop-only command in the web host", () => {
  const desktopOnly = (command: string): boolean =>
    command.startsWith("abap2ui5.") && !webCommands.has(command);
  const hidden = (when: string | undefined): boolean =>
    /!isWeb\b/.test(when ?? "") || (when ?? "").trim() === "false";

  /** Views carry their own `when`; a menu entry scoped to a view that does
   *  not exist in the web host cannot be reached there either. */
  const viewGate = new Map<string, string | undefined>();
  for (const entries of Object.values(manifest.contributes.views ?? {})) {
    for (const view of entries) {
      viewGate.set(view.id, (view as { when?: string }).when);
    }
  }
  const throughAGatedView = (when: string | undefined): boolean => {
    const view = /view\s*==\s*'?([\w.]+)'?/.exec(when ?? "")?.[1];
    return view !== undefined && hidden(viewGate.get(view));
  };

  /** A submenu is only as reachable as the places that open it. */
  const submenuGate = new Map<string, boolean>();
  for (const id of (manifest.contributes.submenus ?? []).map((e) => e.id)) {
    const openers = Object.values(manifest.contributes.menus ?? {}).flatMap(
      (entries) =>
        entries.filter((e) => e.submenu === id) as Array<{ when?: string }>
    );
    submenuGate.set(
      id,
      openers.length > 0 && openers.every((e) => hidden(e.when))
    );
  }

  const offenders: string[] = [];
  for (const [menu, entries] of Object.entries(manifest.contributes.menus ?? {})) {
    if (submenuGate.get(menu)) {
      continue; // every opener of this submenu is desktop-only
    }
    for (const entry of entries) {
      const when = (entry as { when?: string }).when;
      if (
        entry.command &&
        desktopOnly(entry.command) &&
        !hidden(when) &&
        !throughAGatedView(when)
      ) {
        offenders.push(`menus.${menu} -> ${entry.command}`);
      }
    }
  }
  for (const binding of manifest.contributes.keybindings ?? []) {
    const b = binding as { command: string; when?: string };
    if (desktopOnly(b.command) && !hidden(b.when)) {
      offenders.push(`keybinding ${b.command}`);
    }
  }
  // ...and the texts that carry a command link: an empty view's welcome text
  // and the walkthrough's steps, whose button is the first thing a new user
  // of the web host presses
  for (const welcome of manifest.contributes.viewsWelcome ?? []) {
    const when = (welcome as { when?: string }).when;
    for (const [, command] of welcome.contents.matchAll(/\(command:([\w.]+)/g)) {
      if (desktopOnly(command) && !hidden(when) && !hidden(viewGate.get(welcome.view))) {
        offenders.push(`viewsWelcome ${welcome.view} -> ${command}`);
      }
    }
  }
  for (const walkthrough of walkthroughs) {
    for (const step of walkthrough.steps) {
      // a step is finished by its command, link or not: one that names only
      // desktop commands describes something this host does not have
      const commands = [
        ...[...step.description.matchAll(/\(command:([\w.]+)/g)].map((m) => m[1]),
        ...(step.completionEvents ?? []).flatMap((event) => /^onCommand:(.+)$/.exec(event)?.[1] ?? []),
      ];
      for (const command of new Set(commands)) {
        if (desktopOnly(command) && !hidden(step.when)) {
          offenders.push(`walkthrough step ${step.id} -> ${command}`);
        }
      }
    }
  }
  assert.deepEqual(
    offenders,
    [],
    'these are not registered by the web entry and need "!isWeb" in their ' +
      'when clause - in the web host they fail with "command not found"'
  );
});

/*
 * The Command Palette can pass a command nothing. A command whose handler
 * NEEDS its argument - a tree node, a rule id, a finding - does nothing there
 * (or fails), so it is hidden with `"when": "false"` under
 * `menus.commandPalette` and stays reachable from the menu, lens or code
 * action that supplies the argument.
 *
 * "Needs" is read off the handler's signature, which makes it a convention:
 * a first parameter declared without `?` or a default says the command cannot
 * work without it. A handler that falls back to the active editor declares
 * the parameter optional (`node?: …`) and stays in the palette.
 */

/** The first parameter of every inline `registerCommand` handler: "required",
 *  "optional" (`?`, a default, a rest parameter) or "none". */
function handlerArguments(): Map<string, Array<"required" | "optional" | "none">> {
  const found = new Map<string, Array<"required" | "optional" | "none">>();
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "test") {
          walk(full);
        }
        continue;
      }
      if (!entry.name.endsWith(".ts")) {
        continue;
      }
      for (const m of fs
        .readFileSync(full, "utf8")
        .matchAll(
          /registerCommand\(\s*["'`]([^"'`]+)["'`]\s*,\s*(?:async\s*)?\(([^)]*)\)/g
        )) {
        // the first parameter alone, object types blanked so that their
        // commas, colons and `?` are not read as the parameter's own
        const first = m[2].replace(/\{[^}]*\}/g, "{}").split(",")[0].trim();
        const name = first.split(/[:=]/)[0].trim();
        const kind =
          first === ""
            ? "none"
            : name.endsWith("?") || name.startsWith("...") || /=(?!>)/.test(first)
              ? "optional"
              : "required";
        found.set(m[1], [...(found.get(m[1]) ?? []), kind]);
      }
    }
  };
  walk(path.join(ROOT, "src"));
  return found;
}

const handlerArgs = handlerArguments();

/** The commands `menus.commandPalette` hides everywhere. */
const paletteHidden = new Set(
  (
    (manifest.contributes.menus?.commandPalette ?? []) as Array<{
      command?: string;
      when?: string;
    }>
  )
    .filter((entry) => (entry.when ?? "").trim() === "false")
    .map((entry) => entry.command)
);

test("the signature scan reads every registration", () => {
  // a handler passed by reference (`registerCommand("x", handler)`) would
  // escape the scan, and the two tests below would pass it unjudged
  for (const [command, files] of registered) {
    assert.equal(
      handlerArgs.get(command)?.length,
      files.length,
      `${command} - register it with an inline arrow function, so its ` +
        "argument can be read off the registration"
    );
  }
  assert.deepEqual(handlerArgs.get("abap2ui5.copyAppName"), ["required"]);
  assert.deepEqual(handlerArgs.get("abap2ui5.generateMock"), ["optional"]);
  assert.deepEqual(handlerArgs.get("abap2ui5.reload"), ["none"]);
});

test("a command taking a required argument is hidden from the palette", () => {
  const offenders = contributed.filter(
    (command) =>
      handlerArgs.get(command)?.includes("required") &&
      !paletteHidden.has(command)
  );
  assert.deepEqual(
    offenders,
    [],
    "the palette passes no argument - hide these with " +
      '{ "command": …, "when": "false" } under menus.commandPalette, or ' +
      "declare the parameter optional if the handler works without it"
  );
});

test("a command hidden from the palette is one that takes an argument", () => {
  // the reverse: `"when": "false"` on a command that needs nothing takes it
  // away from the keyboard for no reason
  for (const command of paletteHidden) {
    assert.ok(
      command !== undefined && handlerArgs.get(command)?.includes("required"),
      `${command} is hidden from the palette but its handler requires no argument`
    );
  }
  assert.ok(paletteHidden.size > 0, "the palette hides something at all");
});

/*
 * Two more things the manifest can only promise: a `viewItem == …` clause
 * names a contextValue some tree item actually sets (a typo here hides the
 * menu entry with no error anywhere), and every file the manifest points at
 * - the extension icon, the container icon, the walkthrough pages - exists in
 * the tree that gets packaged.
 */
test("every viewItem in a when clause is a contextValue the code sets", () => {
  const set = new Set<string>();
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "test") {
          walk(full);
        }
        continue;
      }
      if (!entry.name.endsWith(".ts")) {
        continue;
      }
      for (const m of fs
        .readFileSync(full, "utf8")
        .matchAll(/contextValue\s*=\s*(?:["'`]([^"'`]+)["'`]|([^;]+));/g)) {
        if (m[1]) {
          set.add(m[1]);
        } else {
          // a conditional: every quoted alternative it can take
          for (const alt of m[2].matchAll(/["'`]([^"'`]+)["'`]/g)) {
            set.add(alt[1]);
          }
        }
      }
    }
  };
  walk(path.join(ROOT, "src"));
  assert.ok(set.size > 0, "the scan finds contextValue assignments at all");
  const referenced = new Set<string>();
  for (const entries of Object.values(manifest.contributes.menus ?? {})) {
    for (const entry of entries as Array<{ when?: string }>) {
      for (const m of (entry.when ?? "").matchAll(/viewItem\s*==\s*([\w.-]+)/g)) {
        referenced.add(m[1]);
      }
    }
  }
  assert.ok(referenced.size > 0, "the menus reference a viewItem at all");
  for (const value of referenced) {
    assert.ok(set.has(value), `viewItem ${value} is a contextValue set in src/`);
  }
});

test("every file the manifest points at exists", () => {
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
    icon?: string;
    contributes: {
      viewsContainers?: Record<string, Array<{ icon?: string }>>;
      walkthroughs?: Array<{
        steps: Array<{ media: { markdown?: string; image?: string; svg?: string } }>;
      }>;
    };
  };
  const files: string[] = [];
  if (raw.icon) {
    files.push(raw.icon);
  }
  for (const containers of Object.values(raw.contributes.viewsContainers ?? {})) {
    for (const container of containers) {
      // a codicon ($(name)) is not a file
      if (container.icon && !container.icon.startsWith("$(")) {
        files.push(container.icon);
      }
    }
  }
  for (const walkthrough of raw.contributes.walkthroughs ?? []) {
    for (const step of walkthrough.steps) {
      for (const file of [step.media.markdown, step.media.image, step.media.svg]) {
        if (file) {
          files.push(file);
        }
      }
    }
  }
  assert.ok(files.length >= 3, `the manifest names files at all (${files.length})`);
  for (const file of files) {
    assert.ok(fs.existsSync(path.join(ROOT, file)), `${file} exists`);
  }
});

// ---------------------------------------------------------------------------
// Which settings a repository may set
// ---------------------------------------------------------------------------

/*
 * A workspace's `.vscode/settings.json` arrives with every clone. A setting
 * that names a program to start (or decides which build of one is downloaded),
 * a host the credentials are sent to, a file to write, or that switches a
 * security check off must therefore not be the repository's to set:
 *
 * - "machine": read from the user's own settings only, trusted or not;
 * - "restricted": listed under `restrictedConfigurations`, so Restricted
 *   Mode ignores the workspace's value.
 *
 * Every contributed setting is classified here, so a new one cannot be added
 * without somebody deciding which class it is in.
 */
const SETTING_POLICY: Record<string, "machine+restricted" | "restricted" | "open"> = {
  // which binary is spawned
  "abap2ui5.viewCheck.command": "machine+restricted",
  "abap2ui5.mcp.command": "machine+restricted",
  "abap2ui5.mcp.reposRoot": "machine+restricted",
  "abap2ui5.report2cloud.path": "machine+restricted",
  // which build of the render gate is downloaded and run
  "abap2ui5.viewCheck.rollingBundle": "machine+restricted",
  // whether the auth proxy verifies the certificate of the host it sends the credentials to
  "abap2ui5.allowUnauthorizedCerts": "machine+restricted",
  // an agent acting on the system as the user
  "abap2ui5.agent.enableAppTools": "machine+restricted",
  // whether each acting step of that agent is put to the user first
  "abap2ui5.agent.confirmActions": "machine+restricted",
  // an agent replacing a class's source on the system as the user
  "abap2ui5.agent.enablePush": "machine+restricted",
  // whether the user is asked before a class's source goes into a public
  // page's address - only the user's own settings may turn it off
  "abap2ui5.browserTools.confirm": "machine+restricted",
  // which browser a browser logon starts (it then holds the session cookies)
  "abap2ui5.logon.browserExecutable": "machine+restricted",
  // where F9 and the credential prompt go - a team shares them per workspace,
  // so trusted workspaces keep them; credentials are stored per origin
  "abap2ui5.systems": "restricted",
  "abap2ui5.launchUrlTemplate": "restricted",
  // starts the render gate over the repository's code (which does not run
  // in Restricted Mode at all)
  "abap2ui5.viewCheck.render": "restricted",
  // presentation, check strictness, and switches that only turn features on
  // or off whose program/host is decided by the settings above
  "abap2ui5.codeLens": "open",
  // three read-only chat tools over what the window already shows
  "abap2ui5.chatTools": "open",
  "abap2ui5.openMode": "open",
  "abap2ui5.reloadOn": "open",
  "abap2ui5.reloadOnSave": "open",
  "abap2ui5.viewCheck.onSave": "open",
  "abap2ui5.viewCheck.live": "open",
  "abap2ui5.viewCheck.showUnread": "open",
  "abap2ui5.viewCheck.distribution": "open",
  "abap2ui5.viewCheck.minUi5": "open",
  "abap2ui5.viewCheck.allow": "open",
  "abap2ui5.viewCheck.rules": "open",
  "abap2ui5.inlineFindings": "open",
  "abap2ui5.inlineSince": "open",
  "abap2ui5.inlineDeprecated": "open",
  "abap2ui5.inlineRoundtripCost": "open",
  "abap2ui5.renamePreview": "open",
  "abap2ui5.previewThemes": "open",
  "abap2ui5.previewLanguages": "open",
  "abap2ui5.viewPreview.theme": "open", // validated (THEME_RE) before it reaches the CLI
  "abap2ui5.viewPreview.viewport": "open", // validated (VIEWPORT_RE) likewise
  "abap2ui5.mcp.enabled": "open",
  "abap2ui5.mcp.system": "open",
};

test("every setting is classified for what a cloned repository may set", () => {
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
    capabilities: { untrustedWorkspaces: { restrictedConfigurations: string[] } };
  };
  const properties = settingsOf<{ scope?: string; default?: unknown }>(raw);
  const restricted = new Set(raw.capabilities.untrustedWorkspaces.restrictedConfigurations);
  assert.deepEqual(
    Object.keys(properties).sort(),
    Object.keys(SETTING_POLICY).sort(),
    "a new setting needs a line in SETTING_POLICY"
  );
  for (const [key, policy] of Object.entries(SETTING_POLICY)) {
    const setting = properties[key];
    if (policy === "open") {
      assert.ok(!restricted.has(key), `${key} is restricted but classified open`);
      continue;
    }
    assert.ok(restricted.has(key), `${key} is not in restrictedConfigurations`);
    if (policy === "machine+restricted") {
      assert.equal(setting.scope, "machine", `${key} must be read from user settings only`);
    }
  }
  for (const key of restricted) {
    assert.ok(properties[key], `restrictedConfigurations names ${key}, which is no setting`);
  }
  // the rolling render-gate bundle is the user's choice (machine scope and
  // restricted, pinned above) - and off unless they make it
  assert.equal(properties["abap2ui5.viewCheck.rollingBundle"].default, false);
});

/*
 * The language model tools, the same way as the commands: a tool in the
 * manifest that no entry registers fails when the chat calls it, a
 * registered one the manifest does not list is refused by `registerTool`.
 * The registrations are data (`chatToolsOn` in `chattools.ts`, which
 * `registerChatTools` maps over), so the list is compared per surface: the
 * desktop entry registers everything, the web entry what carries no
 * `!isWeb` in its `when`.
 */
import { CHAT_TOOLS, chatToolsOn, manifestEntry } from "../chattools";

interface ToolEntry {
  name: string;
  when?: string;
}

const toolEntries = (
  JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
    contributes: { languageModelTools?: ToolEntry[] };
  }
).contributes.languageModelTools ?? [];

/** The surface an entry point registers its chat tools for. */
function chatToolSurfaceOf(entry: string): string | undefined {
  const text = fs.readFileSync(path.join(ROOT, entry), "utf8");
  return /registerChatTools\(\s*context,\s*"(desktop|web)"/.exec(text)?.[1];
}

test("the manifest's language model tools are the ones the desktop entry registers", () => {
  assert.equal(chatToolSurfaceOf("src/extension.ts"), "desktop");
  assert.deepEqual(
    toolEntries.map((entry) => entry.name),
    chatToolsOn("desktop").map((tool) => tool.name)
  );
});

test("the web entry registers exactly the tools the manifest offers in the web host", () => {
  assert.equal(chatToolSurfaceOf("src/web/extension.ts"), "web");
  assert.deepEqual(
    toolEntries
      .filter((entry) => !/!isWeb\b/.test(entry.when ?? ""))
      .map((entry) => entry.name),
    chatToolsOn("web").map((tool) => tool.name)
  );
  // and it is a real subset: the model tool needs the preview
  assert.ok(chatToolsOn("web").length < chatToolsOn("desktop").length);
});

test("every tool entry is the definition's, and follows the chatTools setting", () => {
  assert.deepEqual(toolEntries, CHAT_TOOLS.map(manifestEntry));
  for (const entry of toolEntries) {
    assert.match(entry.name, /^abap2ui5_[\w-]+$/);
    assert.match(entry.when ?? "", /\bconfig\.abap2ui5\.chatTools\b/);
  }
});

test("only chattoolsview.ts registers a language model tool", () => {
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "test") {
          walk(full);
        }
      } else if (
        entry.name.endsWith(".ts") &&
        /\bregisterTool\s*(<[^>]*>)?\(/.test(fs.readFileSync(full, "utf8"))
      ) {
        files.push(path.relative(path.join(ROOT, "src"), full));
      }
    }
  };
  walk(path.join(ROOT, "src"));
  assert.deepEqual(files, ["chattoolsview.ts"]);
});

/*
 * Every feature an ABAP source gets hangs on the language id `abap`: the F9
 * and Ctrl+F3 keybindings (`editorLangId == abap`), the editor-title and
 * context menus (`resourceLangId == abap`), the CodeLens, the Run button and
 * every language provider behind VIEW_SELECTOR's `{ language: "abap" }`, the
 * `onLanguage:abap` activation. No extension is required beside this one, so
 * on an install without an ABAP language extension a `zcl_app.clas.abap` was
 * Plain Text and the extension stayed silent on it - the manifest declared the
 * language for the one file name of the local example alone. It declares the
 * file extension now. Another extension's contribution to the same id (a
 * grammar, a language configuration) is merged with this one by VS Code.
 */
test("a .abap file is ABAP without another extension installed", () => {
  const languages = (manifest.contributes as unknown as {
    languages: Array<{ id: string; extensions?: string[] }>;
  }).languages;
  const abap = languages.find((l) => l.id === "abap");
  assert.ok(abap, "no `abap` entry under contributes.languages");
  assert.ok(abap.extensions?.includes(".abap"), "the `abap` language does not claim *.abap");
  // and nothing in the manifest names another id for the same sources
  const text = JSON.stringify(manifest);
  for (const id of text.match(/(?:editorLangId|resourceLangId) == (\w+)/g) ?? []) {
    assert.match(id, / == abap$/, id);
  }
});
