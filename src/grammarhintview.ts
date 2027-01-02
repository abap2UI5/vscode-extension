import * as vscode from "vscode";
import {
  GRAMMAR_EXTENSION,
  GRAMMAR_HINT_DISMISSED,
  hasAbapGrammar,
  shouldOfferGrammar,
} from "./grammarhint";

/*
 * The notice `grammarhint.ts` decides on: once per window, at the first ABAP
 * document, when no installed extension colors ABAP. Desktop and web alike
 * - vscode.dev has the same white text.
 */
export function registerGrammarHint(context: vscode.ExtensionContext, log: (m: string) => void): void {
  let shownInWindow = false;

  const offer = async (doc: vscode.TextDocument) => {
    const facts = {
      languageId: doc.languageId,
      // asked each time: an extension installed a minute ago counts
      hasGrammar: hasAbapGrammar(vscode.extensions.all.map((extension) => extension.packageJSON as unknown)),
      dismissed: context.globalState.get<boolean>(GRAMMAR_HINT_DISMISSED, false),
      shownInWindow,
    };
    if (!shouldOfferGrammar(facts)) {
      return;
    }
    shownInWindow = true;
    log("grammar: no installed extension provides an ABAP grammar - offering one");
    const SHOW = "Show ABAP Extension";
    const NEVER = "Don't Show Again";
    const pick = await vscode.window.showInformationMessage(
      "abap2UI5: ABAP files have no syntax colors here - no installed extension provides an ABAP grammar. " +
        "Everything else (F9, the checks, completion) works without one.",
      SHOW,
      NEVER
    );
    if (pick === SHOW) {
      await vscode.commands.executeCommand("workbench.extensions.search", `@id:${GRAMMAR_EXTENSION}`);
    } else if (pick === NEVER) {
      await context.globalState.update(GRAMMAR_HINT_DISMISSED, true);
    }
  };

  const ask = (doc: vscode.TextDocument) => {
    void offer(doc).then(undefined, (err) => log(`grammar: the notice failed - ${String(err)}`));
  };
  context.subscriptions.push(vscode.workspace.onDidOpenTextDocument(ask));
  // the document that activated the extension is open already
  const active = vscode.window.activeTextEditor?.document;
  if (active) {
    ask(active);
  }
}
