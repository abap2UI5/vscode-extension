/*
 * `vscode`-free: does this VS Code color ABAP, and should the user be told
 * that it does not.
 *
 * The extension makes `*.abap` the language `abap` (so the gates, F9 and the
 * snippets work on a fresh install) but ships no grammar: tokenising ABAP is
 * an ABAP language extension's job, and several exist. Without one the file
 * is ABAP in the status bar and plain white text in the editor - which reads
 * as this extension being broken. So the first ABAP document of a window
 * gets one notice naming the fix, unless some extension already provides a
 * grammar or the user said not to be told again.
 */

/** The ABAP language extension the notice offers - the one app-template
 *  recommends in its `.vscode/extensions.json`. */
export const GRAMMAR_EXTENSION = "larshp.vscode-abap";

/** The global-state key of "Don't Show Again". */
export const GRAMMAR_HINT_DISMISSED = "abap2ui5.grammarHint.dismissed";

interface ManifestShape {
  contributes?: { grammars?: Array<{ language?: unknown; scopeName?: unknown }> };
}

/** Whether any of these extension manifests contributes a TextMate grammar
 *  for the language `abap`. An injection grammar (no `language`) does not
 *  count: it colors nothing on its own. */
export function hasAbapGrammar(manifests: readonly unknown[]): boolean {
  return manifests.some((manifest) => {
    const grammars = (manifest as ManifestShape | undefined | null)?.contributes?.grammars;
    return Array.isArray(grammars) && grammars.some((grammar) => grammar?.language === "abap");
  });
}

export interface GrammarHintFacts {
  /** The document that was opened. */
  languageId: string;
  /** `hasAbapGrammar` over the installed extensions. */
  hasGrammar: boolean;
  /** The user chose "Don't Show Again". */
  dismissed: boolean;
  /** The notice was shown in this window already. */
  shownInWindow: boolean;
}

/** Whether to show the notice for this document. */
export function shouldOfferGrammar(facts: GrammarHintFacts): boolean {
  return facts.languageId === "abap" && !facts.hasGrammar && !facts.dismissed && !facts.shownInWindow;
}
