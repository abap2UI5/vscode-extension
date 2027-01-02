import * as vscode from "vscode";
import { CONFIG_SECTION } from "./settings";
import { isUsableTemplate, originOf, shortUrl } from "./urls";
import { ProfileFields, profileFieldsOf, tightenAuth, tightenRoles, writeScopeOf } from "./systemprofile";
import { CLIENT_CERTIFICATES_KEY, withChoice } from "./clientcert";
import { secretKeysFor } from "./logon";
import { browserSessions } from "./browserlogon";

/*
 * The systems the extension can launch against.
 *
 * A single `launchUrlTemplate` covers exactly one system, which is not how
 * anybody works: there is a sandbox, a development system, and often a second
 * client on one of them. `abap2ui5.systems` holds them as named profiles, the
 * active one lives in the window's state (so two windows can point at two
 * systems at once), and the old single setting keeps working as the profile
 * used when the list is empty.
 *
 * Credentials follow the system, not the extension: they are stored per
 * origin in the SecretStorage, so switching systems does not mean re-entering
 * a password that is already known.
 */

const TEMPLATE_KEY = "launchUrlTemplate";
const SYSTEMS_KEY = "systems";
const ACTIVE_KEY = "abap2ui5.activeSystem";
/** The active system's launch URL beside its name - see `chosenSystem`. */
const ACTIVE_TEMPLATE_KEY = "abap2ui5.activeSystemTemplate";

/** The pre-0.14 secret keys - one user, one password, no origin. They are
 *  migrated to the origin-scoped ones on first use, so an existing install
 *  is not asked for its password again. */
const LEGACY_USER = "abap2ui5.user";
const LEGACY_PASS = "abap2ui5.pass";

export interface SystemProfile extends ProfileFields {
  /** What the picker and the status bar show. */
  name: string;
  /** URL template with the `{class}` placeholder. */
  template: string;
  // role, minUi5, distribution, auth: see `ProfileFields` (systemprofile.ts)
  /** The built-in "Local (transpiled)" profile (`localSystem`) - never a
   *  configured one: no `systems` entry can set this. */
  local?: true;
}

/** The built-in profile that needs no system: the workspace's classes,
 *  transpiled and served on this machine (`localbackend.ts`). Its template
 *  is a placeholder - the port is known only once the host runs - and F9
 *  branches on `local` before anything reads it. Not in `allSystems( )`:
 *  it has no credentials, no certificate and no entry in the settings. */
export const LOCAL_SYSTEM_NAME = "Local (transpiled)";
const LOCAL_ACTIVE = "abap2ui5:local";

export function localSystem(): SystemProfile {
  return {
    name: LOCAL_SYSTEM_NAME,
    template: "http://127.0.0.1/?app_start={class}",
    role: "development",
    local: true,
  };
}

const LOCAL_PICK = {
  label: LOCAL_SYSTEM_NAME,
  description: "no system - builds this workspace's classes and runs them on this machine",
};

function config() {
  return vscode.workspace.getConfiguration(CONFIG_SECTION);
}

/** One entry of the `systems` setting as configured - unchecked. */
type RawProfile = { name?: unknown; url?: unknown };

/** A configured string, trimmed - "" for anything that is not one. The
 *  settings are hand-edited JSON, and VS Code hands a value of the wrong
 *  type over as it is (the schema only underlines it). */
function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** The `systems` setting as a list - nothing when it is not an array. */
function rawProfiles(raw: unknown): RawProfile[] {
  return Array.isArray(raw) ? (raw as RawProfile[]) : [];
}

/**
 * The profiles a `systems` value configures. A malformed entry is skipped
 * rather than breaking the picker - the setting is hand-edited JSON. That
 * includes the wrong TYPE: `"name": 100`, a `url` that is not a string, a
 * bare string in the list or an object instead of the list used to throw
 * (`trim is not a function`, `not iterable`) out of every F9, the status
 * bar and the picker, until the setting was fixed by hand.
 */
export function profilesFrom(raw: unknown): SystemProfile[] {
  const list: SystemProfile[] = [];
  for (const entry of rawProfiles(raw)) {
    const template = textOf(entry?.url);
    if (!isUsableTemplate(template)) {
      continue;
    }
    list.push({
      name: textOf(entry.name) || shortUrl(template),
      template,
      // the optional fields, each only when it holds a usable value - an
      // entry of name and url loads exactly as it always did
      ...profileFieldsOf(entry),
    });
  }
  return list;
}

/** The configured profiles - see `profilesFrom`. */
export function systems(): SystemProfile[] {
  return profilesFrom(config().get<unknown>(SYSTEMS_KEY, []));
}

/** The single-setting profile, i.e. what every version before the list had. */
function singleSystem(): SystemProfile | undefined {
  const template = textOf(config().get<unknown>(TEMPLATE_KEY, ""));
  return template ? { name: shortUrl(template), template } : undefined;
}

/** Every profile that can be launched: the list, plus the single setting when
 *  it names a system the list does not already contain. */
export function allSystems(): SystemProfile[] {
  return effectiveSystems(systems(), singleSystem(), shadowedSystems());
}

/**
 * The list and the single setting as one list of profiles. The single setting
 * has no fields of its own, so it takes the role and the logon mechanism of
 * the host from the list as well as from the shadowed scopes: a workspace's
 * `launchUrlTemplate` comes first, and naming another client of a production
 * system there made the active system one that nothing protects.
 */
export function effectiveSystems(
  list: readonly SystemProfile[],
  single: SystemProfile | undefined,
  shadowed: readonly SystemProfile[]
): SystemProfile[] {
  const tighten = (all: readonly SystemProfile[], by: readonly SystemProfile[]) =>
    tightenAuth(tightenRoles(all, by), by);
  const first =
    single && !list.some((s) => s.template === single.template)
      ? tighten([single], [...list, ...shadowed])
      : [];
  return withUniqueNames([...first, ...tighten(list, shadowed)]);
}

/** The profiles of the settings scopes the effective `systems` value
 *  shadows - a workspace's list replaces the user's, and must not take a
 *  `"role": "production"` away with it (`tightenRoles`). */
function shadowedSystems(): SystemProfile[] {
  const scopes = config().inspect<unknown>(SYSTEMS_KEY);
  if (!scopes) {
    return [];
  }
  const values = [scopes.workspaceFolderValue, scopes.workspaceValue, scopes.globalValue];
  const effective = values.findIndex((value) => value !== undefined);
  return effective < 0 ? [] : values.slice(effective + 1).flatMap(profilesFrom);
}

/**
 * The name is how a system is addressed - the picker shows it, the active one
 * is remembered by it, and a running app records which one it came from. Two
 * profiles configured with the SAME name therefore both resolved to the first:
 * the second could not be activated at all, and its checkmark sat on its
 * twin. Rather than refuse the configuration, the later one is numbered.
 */
export function withUniqueNames(all: SystemProfile[]): SystemProfile[] {
  // the names as configured count as taken from the start: numbered without
  // a look at them, the second "DEV" became the twin of a real "DEV (2)"
  const taken = new Set(all.map((system) => system.name));
  const seen = new Set<string>();
  return all.map((system) => {
    if (!seen.has(system.name)) {
      seen.add(system.name);
      return system;
    }
    const name = uniqueName(system.name, [...taken]);
    taken.add(name);
    return { ...system, name };
  });
}

/** `name`, numbered until no configured system already carries it - what a
 *  newly added system is called. The same numbering `withUniqueNames` shows
 *  for two profiles configured with one name, applied before storing. */
export function uniqueName(name: string, taken: readonly string[]): string {
  const used = new Set(taken);
  let unique = name;
  for (let i = 2; used.has(unique); i++) {
    unique = `${name} (${i})`;
  }
  return unique;
}

/**
 * The built-in local profile has nothing to log on to and no
 * `abap2ui5.systems` entry an `auth` could be set in: the logon commands
 * said to edit one, and opened their pickers for `127.0.0.1`. Says so and
 * answers true when `system` is that profile.
 */
export function needsNoLogon(system: SystemProfile): boolean {
  if (!system.local) {
    return false;
  }
  void vscode.window.showInformationMessage(
    `abap2UI5: ${system.name} runs on your machine and needs no logon. ` +
      'Pick a system with "abap2UI5: Select System" first.'
  );
  return true;
}

/** The system F9 launches against. */
export function activeSystem(
  context: vscode.ExtensionContext
): SystemProfile | undefined {
  const chosen = context.workspaceState.get<string>(ACTIVE_KEY);
  if (chosen === LOCAL_ACTIVE) {
    return localSystem();
  }
  return chosenSystem(
    allSystems(),
    chosen,
    context.workspaceState.get<string>(ACTIVE_TEMPLATE_KEY)
  );
}

/**
 * The system that was chosen, in the list as it is now: by its launch URL,
 * else by its name (the URL was edited). Entries that share a name are
 * numbered by their order, so the name alone may be another one's by now. A system renamed in the settings - or renumbered, "DEV (2)"
 * once the first "DEV" is gone - used to count as not chosen at all, and the
 * next F9 went to the first system of the list without a word.
 */
export function chosenSystem(
  all: readonly SystemProfile[],
  name: string | undefined,
  template: string | undefined
): SystemProfile | undefined {
  return (
    all.find((s) => s.name === name && s.template === template) ??
    (template ? all.find((s) => s.template === template) : undefined) ??
    all.find((s) => s.name === name) ??
    all[0]
  );
}

export async function setActive(
  context: vscode.ExtensionContext,
  system: SystemProfile
): Promise<void> {
  await context.workspaceState.update(ACTIVE_KEY, system.local ? LOCAL_ACTIVE : system.name);
  await context.workspaceState.update(
    ACTIVE_TEMPLATE_KEY,
    system.local ? undefined : system.template
  );
}

// ---------------------------------------------------------------------------
// Asking for a launch URL
// ---------------------------------------------------------------------------

/** Asks for a launch URL template and validates it as it is typed. */
export async function askForTemplate(current: string): Promise<string | undefined> {
  const answer = (
    (await vscode.window.showInputBox({
      title: "abap2UI5: Set Launch URL",
      prompt: "URL template with {class} as the placeholder",
      value:
        current ||
        "https://host:44300/sap/bc/z2ui5?app_start={class}&sap-client=100",
      ignoreFocusOut: true,
      validateInput: (value) => {
        const trimmed = value.trim();
        if (!trimmed) {
          return "The launch URL must not be empty.";
        }
        if (!/\{class\}/i.test(trimmed)) {
          return "The URL needs the {class} placeholder.";
        }
        return isUsableTemplate(trimmed) ? undefined : "That is not a valid URL.";
      },
    })) ?? ""
  ).trim();
  return answer || undefined;
}

/**
 * The profile list with one entry's URL replaced, or undefined when no entry
 * carries `replacing`. Matched by URL, not by name: the name the picker shows
 * may be numbered (`DEV (2)`) or derived from the URL of an entry that has
 * none, and matching by it either missed - a new entry appended next to the
 * one being edited, which stayed active - or, for two entries configured with
 * one name, dropped BOTH and kept only the edited one.
 */
export function replaceTemplateIn(
  list: readonly RawProfile[],
  replacing: string,
  template: string
): RawProfile[] | undefined {
  const at = list.findIndex((entry) => textOf(entry?.url) === replacing);
  if (at < 0) {
    return undefined;
  }
  const next = [...list];
  next[at] = { ...list[at], url: template };
  return next;
}

/** The settings scope a write to `key` has to go to - see `writeScopeOf`. */
function targetOf(key: string): vscode.ConfigurationTarget {
  return writeScopeOf(config().inspect<unknown>(key), vscode.workspace.isTrusted) === "workspace"
    ? vscode.ConfigurationTarget.Workspace
    : vscode.ConfigurationTarget.Global;
}

/** Stores a launch URL. Editing (`replacing` = the edited system's current
 *  URL) changes that profile in place, wherever it lives - the list or the
 *  single setting. A new URL goes into the profile list when one is already
 *  in use, into the single setting otherwise - so the simple case stays
 *  simple. */
export async function storeTemplate(
  name: string,
  template: string,
  replacing?: string
): Promise<void> {
  const cfg = config();
  const list = rawProfiles(cfg.get<unknown>(SYSTEMS_KEY, []));
  if (replacing !== undefined) {
    const edited = replaceTemplateIn(list, replacing, template);
    if (edited) {
      await cfg.update(SYSTEMS_KEY, edited, targetOf(SYSTEMS_KEY));
      return;
    }
    if (textOf(cfg.get<unknown>(TEMPLATE_KEY, "")) === replacing) {
      await cfg.update(TEMPLATE_KEY, template, targetOf(TEMPLATE_KEY));
      return;
    }
  }
  if (list.length) {
    await cfg.update(
      SYSTEMS_KEY,
      [...list, { name, url: template }],
      targetOf(SYSTEMS_KEY)
    );
    return;
  }
  await cfg.update(TEMPLATE_KEY, template, targetOf(TEMPLATE_KEY));
}

/** Makes the system with this URL the active one - after an edit that may
 *  have changed the name it is remembered by (an unnamed profile is called
 *  after its URL). */
export async function activateTemplate(
  context: vscode.ExtensionContext,
  template: string
): Promise<void> {
  const system = allSystems().find((s) => s.template === template);
  if (system) {
    await setActive(context, system);
  }
}

/** The launch URL of the active system, asking for one when nothing is
 *  configured yet. */
export async function ensureSystem(
  context: vscode.ExtensionContext
): Promise<SystemProfile | undefined> {
  const active = activeSystem(context);
  if (active) {
    return active;
  }
  // Nothing configured: a launch URL, or the local backend - which is what
  // a fresh project without any system can run on at all.
  const way = await vscode.window.showQuickPick(
    [
      { label: "$(globe) Enter a launch URL...", description: "an abap2UI5 system", url: true },
      { ...LOCAL_PICK, label: `$(server-process) ${LOCAL_SYSTEM_NAME}`, url: false },
    ],
    { title: "abap2UI5: No System Configured Yet", placeHolder: "Where should the app run?" }
  );
  if (!way) {
    return undefined;
  }
  if (!way.url) {
    const local = localSystem();
    await setActive(context, local);
    return local;
  }
  const template = await askForTemplate("");
  if (!template) {
    return undefined;
  }
  await storeTemplate(shortUrl(template), template);
  return activeSystem(context);
}

/**
 * The system picker: every configured profile, plus the two ways to get a new
 * one. Also the place a second system is added from, so nobody has to find
 * the JSON setting to do it.
 */
export async function pickSystem(
  context: vscode.ExtensionContext
): Promise<SystemProfile | undefined> {
  const all = allSystems();
  const active = activeSystem(context);
  const items: Array<vscode.QuickPickItem & { system?: SystemProfile; add?: boolean }> =
    all.map((system) => ({
      label: system.name === active?.name && !active?.local ? `$(check) ${system.name}` : system.name,
      description:
        shortUrl(system.template) + (system.role ? ` · ${system.role}` : ""),
      system,
    }));
  items.push({
    ...LOCAL_PICK,
    label: active?.local ? `$(check) ${LOCAL_SYSTEM_NAME}` : `$(server-process) ${LOCAL_SYSTEM_NAME}`,
    system: localSystem(),
  });
  items.push({
    label: "$(add) Add a system...",
    description: "asks for a name and a launch URL",
    add: true,
  });

  const pick = await vscode.window.showQuickPick(items, {
    title: "abap2UI5: Select System",
    placeHolder: active ? `Currently: ${active.name}` : "No system configured yet",
    // the host under the name is just as recognisable as the name itself,
    // especially when the profiles are "DEV" and "DEV (2)"
    matchOnDescription: true,
  });
  if (!pick) {
    return undefined;
  }
  if (pick.add) {
    const name = (
      (await vscode.window.showInputBox({
        title: "abap2UI5: Name of the New System",
        prompt: "Shown in the picker and the status bar, e.g. DEV or Sandbox",
        ignoreFocusOut: true,
      })) ?? ""
    ).trim();
    if (!name) {
      return undefined;
    }
    const template = await askForTemplate("");
    if (!template) {
      return undefined;
    }
    // The name is how the active system is resolved, so a duplicate would
    // activate its TWIN instead of the system just added - numbered here,
    // the same way withUniqueNames presents two configured twins.
    const unique = uniqueName(name, allSystems().map((system) => system.name));
    // Adding a second system turns the single setting into the first entry of
    // the list, so both end up in the same place.
    const cfg = config();
    const existing = rawProfiles(cfg.get<unknown>(SYSTEMS_KEY, []));
    if (!existing.length) {
      const single = singleSystem();
      if (single) {
        existing.push({ name: single.name, url: single.template });
      }
    }
    existing.push({ name: unique, url: template });
    // where the list lives (targetOf): written to the user settings while a
    // workspace defines the list, the new system was not in effect - F9 went
    // to the first system of the workspace's list while the message named
    // the new one - and the user's own list was replaced by a copy
    await cfg.update(SYSTEMS_KEY, existing, targetOf(SYSTEMS_KEY));
    const added = allSystems().find((system) => system.name === unique);
    if (!added) {
      void vscode.window.showWarningMessage(
        `abap2UI5: ${unique} was saved, but it is not among the systems in effect - ` +
          "another settings scope defines abap2ui5.systems."
      );
      return undefined;
    }
    await setActive(context, added);
    return added;
  }
  if (pick.system) {
    await setActive(context, pick.system);
    return pick.system;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Credentials, per system
// ---------------------------------------------------------------------------

/** Secrets are keyed by origin: two clients on one host share a logon, two
 *  hosts do not. Exported for the test suite - the key SHAPE is a contract
 *  with every installed copy of the extension (AGENTS.md: do not reuse these
 *  names), and a silent change to it would ask every user for their password
 *  again. */
export function keysFor(origin: string): { user: string; pass: string } {
  const { user, pass } = secretKeysFor(origin);
  return { user, pass };
}

/**
 * The pre-0.14 unscoped secrets when they are what this origin should be
 * logged on with, undefined otherwise.
 *
 * Both halves matter: an origin that already has EITHER scoped secret keeps
 * what it has, and a half-written legacy pair is not adopted - a user without
 * a password would otherwise be stored against an origin it may not even
 * belong to, and the prompt for the missing half never comes back.
 */
export function legacyAdoption(
  scoped: { user?: string; pass?: string },
  legacy: { user?: string; pass?: string }
): Credentials | undefined {
  if (scoped.user || scoped.pass) {
    return undefined;
  }
  if (!legacy.user || !legacy.pass) {
    return undefined;
  }
  return { user: legacy.user, pass: legacy.pass };
}

/**
 * What was typed as the SAP user, as it is stored: trimmed. A user pasted
 * with a trailing space is a different user to the system, and every logon
 * with it failed until the credentials were reset - with nothing in the 401
 * saying why. Undefined for a cancelled or blank answer, which the caller
 * treats as "not now". The password is not touched: it may legitimately
 * carry the characters a trim would take.
 */
export function enteredUser(answer: string | undefined): string | undefined {
  const trimmed = answer?.trim();
  return trimmed ? trimmed : undefined;
}

export interface Credentials {
  user: string;
  pass: string;
}

/**
 * The credentials for one origin, asking for them once. A pre-0.14 install
 * has them under the old unscoped keys; those are adopted for the first
 * origin asked about and then removed, so nobody is prompted twice for a
 * password the extension already holds.
 */
export async function ensureCredentials(
  context: vscode.ExtensionContext,
  origin: string
): Promise<Credentials | undefined> {
  const secrets = context.secrets;
  const keys = keysFor(origin);
  let user = await secrets.get(keys.user);
  let pass = await secrets.get(keys.pass);

  if (!user && !pass) {
    // only worth two secret reads when this origin has nothing of its own;
    // legacyAdoption states that rule as well, and owns the decision
    const adopted = legacyAdoption(
      { user, pass },
      {
        user: await secrets.get(LEGACY_USER),
        pass: await secrets.get(LEGACY_PASS),
      }
    );
    if (adopted) {
      await secrets.store(keys.user, adopted.user);
      await secrets.store(keys.pass, adopted.pass);
      await secrets.delete(LEGACY_USER);
      await secrets.delete(LEGACY_PASS);
      // the migrated origin has to be findable for "Reset Credentials" too -
      // without this, credentials of a system later removed from the settings
      // were out of every deletion path's reach
      await rememberOrigin(context, origin);
      user = adopted.user;
      pass = adopted.pass;
    }
  }

  return completeCredentials(
    { user, pass },
    {
      user: (current) =>
        vscode.window.showInputBox({
          title: `abap2UI5: SAP User for ${originOf(origin) ?? origin}`,
          prompt: "User for logging on to the SAP system (same as in ADT)",
          value: current,
          ignoreFocusOut: true,
        }),
      pass: () =>
        vscode.window.showInputBox({
          title: `abap2UI5: SAP Password for ${originOf(origin) ?? origin}`,
          prompt: "Password (stored securely in the VS Code SecretStorage)",
          password: true,
          ignoreFocusOut: true,
        }),
      store: async (half, value) => {
        await secrets.store(keys[half], value);
        await rememberOrigin(context, origin);
      },
    }
  );
}

/**
 * Asks for what is missing of a logon, and stores each answer. A user stored
 * without a password is one whose password prompt was cancelled - maybe
 * because the user name was mistyped - so it is offered for editing again:
 * only the password used to be asked for from then on, and the typo stayed
 * until the credentials were cleared. Undefined when a prompt was cancelled.
 */
export async function completeCredentials(
  stored: { user?: string; pass?: string },
  ask: {
    user(current: string | undefined): Thenable<string | undefined>;
    pass(): Thenable<string | undefined>;
    store(half: "user" | "pass", value: string): Promise<void>;
  }
): Promise<Credentials | undefined> {
  let { user, pass } = stored;
  if (!user || !pass) {
    const entered = enteredUser(await ask.user(user));
    if (!entered) {
      return undefined;
    }
    if (entered !== user) {
      await ask.store("user", entered);
    }
    user = entered;
  }
  if (!pass) {
    pass = await ask.pass();
    if (!pass) {
      return undefined;
    }
    await ask.store("pass", pass);
  }
  return { user, pass };
}

/**
 * Origins this extension has stored credentials for. SecretStorage cannot be
 * enumerated, so a system removed from the settings used to take its password
 * out of reach: "Reset Credentials" only walked the CONFIGURED systems, and
 * nothing else could ever delete it.
 */
const STORED_ORIGINS_KEY = "abap2ui5.credentialOrigins";

export async function rememberOrigin(
  context: vscode.ExtensionContext,
  origin: string
): Promise<void> {
  const known = context.globalState.get<string[]>(STORED_ORIGINS_KEY, []);
  if (!known.includes(origin)) {
    await context.globalState.update(STORED_ORIGINS_KEY, [...known, origin]);
  }
}

/** Forgets the credentials of one origin, or of every system this extension
 *  has ever stored some for - configured today or not. */
export async function clearCredentials(
  context: vscode.ExtensionContext,
  origin?: string
): Promise<void> {
  const origins = origin
    ? [origin]
    : [
        ...new Set([
          ...allSystems()
            .map((s) => originOf(s.template))
            .filter((o): o is string => !!o),
          ...context.globalState.get<string[]>(STORED_ORIGINS_KEY, []),
        ]),
      ];
  // every mechanism's secrets (secretKeysFor): the password, a client
  // certificate's passphrase, the reserved session and OAuth keys
  for (const each of origins) {
    for (const key of Object.values(secretKeysFor(each))) {
      await context.secrets.delete(key);
    }
  }
  // a browser logon's session cookies live in memory only - dropped too
  if (origin) {
    browserSessions.forget(origin);
  } else {
    browserSessions.clear();
  }
  // and which certificate file was chosen - asked for again next time
  let chosen: unknown = context.globalState.get<unknown>(CLIENT_CERTIFICATES_KEY);
  for (const each of origins) {
    chosen = withChoice(chosen, each, undefined);
  }
  await context.globalState.update(
    CLIENT_CERTIFICATES_KEY,
    origin ? chosen : undefined
  );
  await context.secrets.delete(LEGACY_USER);
  await context.secrets.delete(LEGACY_PASS);
  if (!origin) {
    await context.globalState.update(STORED_ORIGINS_KEY, undefined);
  } else {
    const known = context.globalState.get<string[]>(STORED_ORIGINS_KEY, []);
    await context.globalState.update(
      STORED_ORIGINS_KEY,
      known.filter((each) => each !== origin)
    );
  }
}
