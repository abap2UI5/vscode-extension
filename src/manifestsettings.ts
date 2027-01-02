/*
 * `vscode`-free leaf: the settings a manifest declares, whatever shape
 * `contributes.configuration` has.
 *
 * VS Code takes one object or an array of titled sections. The extension
 * uses sections (the Settings editor shows them as a table of contents
 * instead of one list of thirty-seven), and everything that reads the
 * settings - the diagnostics report, the generated reference, the policy
 * tests - wants them as one map. Read them through here, never through
 * `configuration.properties`.
 */

export interface SettingsSection {
  title?: string;
  order?: number;
  properties?: Record<string, unknown>;
}

/** The sections, in the order the Settings editor shows them. One object
 *  counts as one section. */
export function settingsSections(manifest: unknown): SettingsSection[] {
  const configuration = (manifest as { contributes?: { configuration?: unknown } } | undefined | null)
    ?.contributes?.configuration;
  const sections = (Array.isArray(configuration) ? configuration : configuration ? [configuration] : []).filter(
    (section): section is SettingsSection => typeof section === "object" && section !== null
  );
  return sections
    .map((section, index) => ({ section, index }))
    .sort((a, b) => (a.section.order ?? 0) - (b.section.order ?? 0) || a.index - b.index)
    .map(({ section }) => section);
}

/** Every declared setting, id -> declaration, in section order. */
export function settingsOf<T = unknown>(manifest: unknown): Record<string, T> {
  const all: Record<string, T> = {};
  for (const section of settingsSections(manifest)) {
    for (const [id, property] of Object.entries(section.properties ?? {})) {
      all[id] = property as T;
    }
  }
  return all;
}
