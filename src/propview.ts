import * as vscode from "vscode";
import { ControlCall, controlCallAt } from "./context";
import { removeAttributeEdit, sameMessage, setAttributeEdit, SpanEdit } from "./propedit";
import { createNonce, propertyEditorHtml } from "./webview";
import { memberInfo } from "./metadata";
import { snapshot } from "./snapshot";
import { usesBuilder } from "./abap";
import { controlMessage, unboundValue } from "./propform";
import {
  AcceptClass,
  acceptClassOf,
  addEventEdits,
  bindEdit,
  defaultEventName,
  eventNameError,
  isRefusal,
  unbindEdit,
} from "./propbind";
import { addChildEdits } from "./propchild";
import { CONFIG_SECTION } from "./settings";

/*
 * The "Control Properties" view: the control under the cursor as a form.
 *
 * Inspect already answers "which builder call wrote this control"; this view
 * answers the next question - "and what may it have?" - editably. The rows
 * are the attributes the chain writes (enum properties as dropdowns, the
 * UI5 metadata supplying the values), and the add-row offers every member the
 * control accepts but the chain does not set yet. Beyond literals the form
 * binds a property to a public attribute of the class (`client->_bind( )`,
 * switched or taken back to a literal - `propbind.ts`), wires an event to a
 * new handler (`client->_event( )` plus the WHEN branch of the
 * `event-without-handler` quick fix) and adds a child control to one of the
 * control's aggregations (`propchild.ts`). What it offers follows the UI5
 * floor the view check compares against - newer members, events and
 * controls are shown disabled with their `@since` (`propform.ts`). Every
 * change is an ordinary text edit of the class, computed `vscode`-free;
 * undo works, the linter re-checks.
 */

export const PROPERTIES_VIEW_ID = "abap2ui5.properties";
const VIEW_ID = PROPERTIES_VIEW_ID;

/** The UI5 floor the view check compares a document against - handed in by
 *  each entry, since the desktop and the web build read it differently. */
export type FloorOf = (doc: vscode.TextDocument) => string | undefined;

interface Shown {
  uri: vscode.Uri;
  tokenStart: number;
}

/** How far around the cursor a builder call has to appear for a full scan to
 *  be worth it. A chain writes one call per line, so a cursor inside a
 *  control block always has one nearby - a cursor in ordinary ABAP does not,
 *  and used to pay a whole-file `controlCallAt` every 200ms anyway. */
const CALL_WINDOW = 10000;

const NEARBY_CALL = /->\s*(?:ele|tag|a)\s*\(/i;

export class PropertyEditorProvider implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;
  private shown?: Shown;
  /** The last scan, keyed by uri, version and cursor offset - visibility
   *  toggles and debounced duplicate events re-render without re-scanning. */
  private lastScan?: { key: string; call: ControlCall | undefined };
  /** The last form message, keyed by document version, control and floor. */
  private lastForm?: { key: string; message: unknown };
  /** The last message the webview was sent - an identical one is not sent
   *  again (`sameMessage`). Forgotten whenever the view is (re)resolved or
   *  becomes visible: a hidden webview view is torn down by the host, and
   *  what it showed before has to be posted afresh. */
  private lastPosted: unknown;

  /** Posts `message` unless it is what the webview already shows. */
  private post(view: vscode.WebviewView, message: unknown): void {
    if (sameMessage(this.lastPosted, message)) {
      return;
    }
    this.lastPosted = message;
    void view.webview.postMessage(message);
  }

  /** The form once more although nothing changed: after a refused edit its
   *  field holds a value the class does not have. */
  private restore(): void {
    this.lastPosted = undefined;
    this.refresh();
  }

  constructor(
    private readonly log: (m: string) => void,
    private readonly floorOf: FloorOf
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true };
    view.webview.html = propertyEditorHtml(createNonce());
    view.webview.onDidReceiveMessage((msg) => {
      // The form writes a WorkspaceEdit back into the class. A rejection here
      // had nowhere to land, so an edit that did not apply looked exactly
      // like one that did - the field showed the new value and the source
      // still said the old one.
      this.onMessage(msg).catch((err: unknown) => {
        vscode.window.showWarningMessage(
          `abap2UI5: the property could not be changed - ${String(err)}`
        );
      });
    });
    view.onDidChangeVisibility(() => {
      this.lastPosted = undefined;
      this.refresh();
    });
    this.lastPosted = undefined;
    this.refresh();
  }

  /** Recomputes the control under the active editor's cursor and renders. */
  refresh(): void {
    const view = this.view;
    if (!view || !view.visible) {
      return;
    }
    const editor = vscode.window.activeTextEditor;
    const text = editor?.document.getText();
    if (
      !editor ||
      editor.document.languageId !== "abap" ||
      !text ||
      !usesBuilder(text)
    ) {
      this.shown = undefined;
      this.post(view, {
        type: "none",
        reason:
          "Open an ABAP class that builds views with z2ui5_cl_ui5_view_builder - the " +
          "control under the cursor appears here.",
      });
      return;
    }
    const offset = editor.document.offsetAt(editor.selection.active);
    const key = `${editor.document.uri.toString()}@${editor.document.version}:${offset}`;
    let call: ControlCall | undefined;
    if (this.lastScan?.key === key) {
      call = this.lastScan.call;
    } else {
      const nearby = text.slice(
        Math.max(0, offset - CALL_WINDOW),
        offset + CALL_WINDOW
      );
      call = NEARBY_CALL.test(nearby) ? controlCallAt(text, offset) : undefined;
      this.lastScan = { key, call };
    }
    if (!call) {
      this.shown = undefined;
      this.post(view, {
        type: "none",
        reason:
          "Place the cursor on an ele( ) / tag( ) builder call - its " +
          "control's properties appear here.",
      });
      return;
    }
    this.shown = { uri: editor.document.uri, tokenStart: call.tokenStart };
    let floor: string | undefined;
    try {
      floor = this.floorOf(editor.document);
    } catch {
      floor = undefined; // an unreadable repository config filters nothing
    }
    // the form of one control in one version of the document, per floor: the
    // cursor moving inside a control block does not compute it again
    const formKey = `${editor.document.uri.toString()}@${editor.document.version}:${call.tokenStart}:${floor ?? ""}`;
    if (this.lastForm?.key !== formKey) {
      this.lastForm = { key: formKey, message: controlMessage(snapshot(), call, text, floor) };
    }
    this.post(view, this.lastForm.message);
  }

  private async onMessage(msg: unknown): Promise<void> {
    const message = msg as {
      type?: string;
      name?: string;
      value?: string;
      attribute?: string;
      event?: string;
      aggregation?: string;
      control?: string;
      tokenStart?: number;
    };
    const shown = this.shown;
    if (!shown) {
      return;
    }
    /*
     * The form names an attribute, not a control - so a message that left the
     * webview while a debounced refresh( ) repointed `shown` at a DIFFERENT
     * control (the cursor moved, or a queued render was still showing the old
     * one) used to be applied to the new one: the tokenStart guard below then
     * validated the NEW control and happily appended the attribute there.
     * The control message carries its own tokenStart and the webview echoes
     * it back, so a stale message is refused and the form re-rendered.
     *
     * A message WITHOUT one is not refused: the host and the webview markup
     * are released together but not necessarily edited together, and an older
     * webview must keep working rather than go silently read-only.
     */
    if (
      typeof message.tokenStart === "number" &&
      message.tokenStart !== shown.tokenStart
    ) {
      this.log(
        `properties: ignoring a ${message.type ?? "?"} for a control that is ` +
          "no longer shown"
      );
      this.refresh();
      return;
    }
    const doc = vscode.workspace.textDocuments.find(
      (d) => d.uri.toString() === shown.uri.toString()
    );
    if (!doc) {
      return;
    }
    if (message.type === "reveal") {
      await vscode.window.showTextDocument(doc, {
        selection: new vscode.Range(
          doc.positionAt(shown.tokenStart),
          doc.positionAt(shown.tokenStart)
        ),
      });
      return;
    }
    if (!["set", "remove", "bind", "unbind", "addEvent", "addChild"].includes(message.type ?? "")) {
      return;
    }
    // The document may have changed since the render - re-derive the call
    // from its anchor before computing the edit.
    const text = doc.getText();
    const call = controlCallAt(text, shown.tokenStart);
    if (!call || call.tokenStart !== shown.tokenStart) {
      this.refresh();
      return;
    }
    if (message.type === "bind" || message.type === "unbind") {
      await this.bind(doc, text, call, message.type, String(message.name ?? ""), String(message.attribute ?? ""));
      return;
    }
    if (message.type === "addEvent") {
      await this.addEvent(doc, text, call, String(message.event ?? ""));
      return;
    }
    if (message.type === "addChild") {
      await this.addChild(doc, text, call, String(message.aggregation ?? ""), String(message.control ?? ""));
      return;
    }
    const name = String(message.name ?? "");
    const edit =
      message.type === "set"
        ? setAttributeEdit(text, call, name, String(message.value ?? ""))
        : removeAttributeEdit(text, call, name);
    if (!edit) {
      vscode.window.showInformationMessage(
        `abap2UI5: ${name} cannot be edited here - it carries an expression ` +
          "or the chain layout is unusual. Edit the a( ) call directly."
      );
      this.restore();
      return;
    }
    const workspaceEdit = new vscode.WorkspaceEdit();
    workspaceEdit.replace(
      doc.uri,
      new vscode.Range(doc.positionAt(edit.start), doc.positionAt(edit.end)),
      edit.text
    );
    const applied = await vscode.workspace.applyEdit(workspaceEdit);
    this.log(
      `properties: ${message.type} ${name} on ${call.label} ` +
        (applied ? "applied" : "FAILED")
    );
    this.refresh();
  }
  /** Applies span edits of one class as one undoable WorkspaceEdit. */
  private async apply(
    doc: vscode.TextDocument,
    edits: readonly SpanEdit[],
    what: string
  ): Promise<boolean> {
    const workspaceEdit = new vscode.WorkspaceEdit();
    for (const edit of edits) {
      workspaceEdit.replace(
        doc.uri,
        new vscode.Range(doc.positionAt(edit.start), doc.positionAt(edit.end)),
        edit.text
      );
    }
    const applied = await vscode.workspace.applyEdit(workspaceEdit);
    this.log(`properties: ${what} ${applied ? "applied" : "FAILED"}`);
    this.refresh();
    return applied;
  }

  /** "Bind…": `client->_bind( attribute )` for `member`, or back to a
   *  literal (the metadata's default) for "unbind". */
  private async bind(
    doc: vscode.TextDocument,
    text: string,
    call: ControlCall,
    kind: "bind" | "unbind",
    member: string,
    attribute: string
  ): Promise<void> {
    const data = snapshot();
    const info = call.control ? memberInfo(data, call.control, member) : undefined;
    let result;
    if (kind === "unbind" && info?.section === "aggregations") {
      result = { error: `${member} is an aggregation - it has no literal to go back to; remove the attribute instead.` };
    } else if (kind === "unbind") {
      result = unbindEdit(text, call, member, unboundValue(data, call.control, member));
    } else {
      const accepts: AcceptClass =
        (info && acceptClassOf(info.type, info.section, !!(info.type && data.__enums?.[info.type]))) ||
        "any";
      result = bindEdit(text, call, member, attribute, accepts);
    }
    if (isRefusal(result)) {
      void vscode.window.showInformationMessage(`abap2UI5: ${result.error}`);
      this.restore();
      return;
    }
    await this.apply(doc, [result], `${kind} ${member}${attribute ? ` to ${attribute}` : ""} on ${call.label}`);
  }

  /** "Add handler…": asks for the event name, then wires it and adds the
   *  WHEN branch the class's event dispatcher lacks. */
  private async addEvent(
    doc: vscode.TextDocument,
    text: string,
    call: ControlCall,
    event: string
  ): Promise<void> {
    const name = await vscode.window.showInputBox({
      title: `abap2UI5: Handler for ${call.label} ${event}`,
      prompt: "The event name the handler's WHEN branch compares against",
      value: defaultEventName(call, event),
      validateInput: (value) => eventNameError(value.trim()),
    });
    if (name === undefined) {
      return;
    }
    // the input box gave the user time - the document may have moved on
    const now = doc.getText();
    const current = now === text ? call : controlCallAt(now, call.tokenStart);
    if (!current || current.tokenStart !== call.tokenStart) {
      this.refresh();
      return;
    }
    const plan = addEventEdits(now, current, event, name.trim());
    if (isRefusal(plan)) {
      void vscode.window.showInformationMessage(`abap2UI5: ${plan.error}`);
      return;
    }
    const applied = await this.apply(doc, plan.edits, `event ${event} -> ${plan.name} on ${call.label}`);
    if (applied && plan.handler === "none") {
      void vscode.window.showInformationMessage(
        `abap2UI5: ${event} raises '${plan.name}' now - the class has no ` +
          "CASE client->get_event( ) to add its handler to, so add one yourself."
      );
    }
  }

  /** "Add child": the control into the aggregation, then the cursor onto it
   *  so the form follows the new control. */
  private async addChild(
    doc: vscode.TextDocument,
    text: string,
    call: ControlCall,
    aggregation: string,
    control: string
  ): Promise<void> {
    const plan = addChildEdits(text, call, snapshot(), aggregation, control);
    if (isRefusal(plan)) {
      void vscode.window.showInformationMessage(`abap2UI5: ${plan.error}`);
      return;
    }
    const applied = await this.apply(doc, plan.edits, `child ${control} into ${call.label}.${aggregation}`);
    if (applied) {
      const at = doc.positionAt(plan.reveal);
      await vscode.window.showTextDocument(doc, {
        selection: new vscode.Range(at, at),
        preserveFocus: false,
      });
    }
  }
}

export function registerPropertyEditor(
  context: vscode.ExtensionContext,
  log: (m: string) => void,
  floorOf: FloorOf = () =>
    vscode.workspace.getConfiguration(CONFIG_SECTION).get<string>("viewCheck.minUi5", "1.71")
): PropertyEditorProvider {
  const provider = new PropertyEditorProvider(log, floorOf);
  let timer: NodeJS.Timeout | undefined;
  const schedule = () => {
    if (timer) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => provider.refresh(), 200);
  };
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(VIEW_ID, provider),
    vscode.window.onDidChangeTextEditorSelection(schedule),
    vscode.window.onDidChangeActiveTextEditor(schedule),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document === vscode.window.activeTextEditor?.document) {
        schedule();
      }
    }),
    // the floor the offers are filtered by
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration(`${CONFIG_SECTION}.viewCheck`)) {
        schedule();
      }
    }),
    { dispose: () => timer && clearTimeout(timer) }
  );
  log("properties: control property editor registered");
  return provider;
}
