import * as vscode from "vscode";
import { writeChain } from "@abap2ui5/linter/chain-write";
import { versionAbove } from "./annotations";
import { checkSettings } from "./checktarget";
import { apiDocUrl, controlInfo, membersOf } from "./metadata";
import { snapshot } from "./snapshot";
import { previewExample } from "./viewpreview";
import { abapNsMap } from "./context";

export async function exploreControls(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  const data = snapshot();
  const floor = checkSettings().minUi5;
  const picks = Object.keys(data).sort().map(label => {
    const info = controlInfo(data, label);
    const warning = info?.since && floor && versionAbove(info.since, floor);
    return {
      label,
      description: [warning ? "$(warning) above target" : "", info?.since && "since " + info.since,
        info?.deprecated && "deprecated"].filter(Boolean).join(" · "),
    };
  });
  const control = await vscode.window.showQuickPick(picks, {
    title: "UI5 Control Explorer · target " + (floor || "unspecified"), placeHolder: "Search by library or control name",
  });
  if (!control) return;
  const full = control.label;
  const library = full.slice(0, full.lastIndexOf("."));
  const name = full.slice(library.length + 1);
  const props = membersOf(data, full).filter(m => m.section === "properties");
  const attr = ["text", "title", "placeholder", "value"].find(key =>
    props.some(p => p.name === key && p.type === "string"));
  const attrs = attr ? [{ name: attr, value: name }] : [];
  const namespaces = editor ? abapNsMap(editor.document.getText()) : {};
  const ns = Object.keys(namespaces).find(k => namespaces[k] === library) ?? (library === "sap.m" ? "" : "demo");
  const declare = ns && namespaces[ns] !== library ? [{ name: "xmlns:" + ns, value: library }] : [];
  const chain = writeChain({ name, ns, attrs: [...declare, ...attrs], children: [] }, { factory: "none" }).text;
  const insert = editor?.document.languageId === "abap";
  const choice = await vscode.window.showQuickPick([
    ...(insert ? [{ label: "Insert ABAP", description: "Inside a builder chain, before the closing parenthesis" }] : []),
    { label: "Preview", description: "Render this control without SAP" },
    { label: "API Docs", description: "Open ui5.sap.com" },
    { label: "Copy ABAP", description: chain.replace(/\s+/g, " ") },
  ], { title: full + (control.description ? " · " + control.description : "") });
  switch (choice?.label) {
    case "Insert ABAP":
      if (editor) await editor.insertSnippet(new vscode.SnippetString().appendText(chain));
      break;
    case "Copy ABAP":
      await vscode.env.clipboard.writeText(chain);
      break;
    case "API Docs":
      await vscode.env.openExternal(vscode.Uri.parse(apiDocUrl(full)));
      break;
    case "Preview": {
      const property = attr ? ' ' + attr + '="' + name + '"' : "";
      await previewExample(full, '<mvc:View xmlns:mvc="sap.ui.core.mvc" xmlns="sap.m" xmlns:demo="' +
        library + '"><Page title="' + full + '"><content><demo:' + name + property + '/></content></Page></mvc:View>');
    }
  }
}
