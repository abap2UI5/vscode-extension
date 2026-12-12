/*
 * propform - what the "Control Properties" form shows for the control under
 * the cursor, as one plain message: the written attributes (with what each
 * may be bound to), the members that can still be added, the control's own
 * events (not the ones every element has), and its children
 * (`propchild.ts`).
 *
 * Everything that is offered is filtered by the UI5 floor the view check
 * compares against (`viewCheck.minUi5`, the active system's profile, the
 * repository's `abap2ui5lint.jsonc` - the host hands it in): a member, an
 * event or a control newer than the floor is listed with its `@since` and
 * `tooNew`, and the form shows it disabled instead of leaving it out, so
 * "not offered" never reads as "does not exist".
 *
 * `vscode`-free: the snapshot, the call and the source in, data out - the
 * host posts it, the webview renders it (`webviewpanels.ts`).
 */

import { versionAbove } from "./annotations";
import { ControlCall } from "./context";
import {
  deprecationText,
  memberInfo,
  membersOf,
  Snapshot,
  valuesFor,
} from "./metadata";
import {
  acceptClassOf,
  attributeChoices,
  bindOffersByClass,
  boundAttributeOf,
} from "./propbind";
import { childrenInfo, INHERITED_FROM } from "./propchild";

/** Members offered for adding as a literal: what a value can express.
 *  Events are wired in their own section, aggregations take children. */
const ADDABLE_SECTIONS = new Set(["properties", "associations"]);

function newerThan(since: string | undefined, floor: string | undefined): boolean {
  return !!(floor && since && versionAbove(since, floor));
}

/** The form's message for `call`: written attributes as editable rows,
 *  everything else the control accepts as offers. */
export function controlMessage(
  data: Snapshot,
  call: ControlCall,
  source: string,
  floor: string | undefined
): Record<string, unknown> {
  const control = call.control;
  const isEnum = (type?: string) => !!(type && data.__enums?.[type]);
  const written = new Set(call.attrs.map((a) => a.name.toLowerCase()));
  const rows = call.attrs.map((attr) => {
    const info = control ? memberInfo(data, control, attr.name) : undefined;
    return {
      name: attr.name,
      value: attr.value,
      literal: attr.literal,
      type: info?.type,
      section: info?.section,
      values: control ? valuesFor(data, control, attr.name) : undefined,
      deprecated: !!(info && deprecationText(info.deprecated)),
      since: info?.since,
      tooNew: newerThan(info?.since, floor),
      // what the row may be bound to; none for an event or an unknown member
      accepts: info ? acceptClassOf(info.type, info.section, isEnum(info.type)) : undefined,
      // the attribute a plain `client->_bind( x )` names - switchable
      bound: attr.literal ? undefined : boundAttributeOf(attr.value),
    };
  });
  const members = control ? membersOf(data, control) : [];
  const addable = members
    .filter(
      (m) =>
        ADDABLE_SECTIONS.has(m.section) &&
        !written.has(m.name.toLowerCase()) &&
        !deprecationText(m.deprecated)
    )
    // properties before associations, each alphabetical - the snapshot's
    // own order interleaves inherited members, which nobody can scan
    .sort(
      (a, b) =>
        (a.section === b.section ? 0 : a.section === "properties" ? -1 : 1) ||
        a.name.localeCompare(b.name)
    )
    .map((m) => ({
      name: m.name,
      type: m.type,
      values: control ? valuesFor(data, control, m.name) : undefined,
      since: m.since,
      tooNew: newerThan(m.since, floor),
      accepts: acceptClassOf(m.type, m.section, isEnum(m.type)),
    }));
  const events = members
    .filter(
      (m) =>
        m.section === "events" &&
        !deprecationText(m.deprecated) &&
        // validationError, modelContextChange and the rest every element has
        !INHERITED_FROM.has(m.declaredOn)
    )
    .map((m) => {
      const wired = call.attrs.find((a) => a.name.toLowerCase() === m.name.toLowerCase());
      return {
        name: m.name,
        since: m.since,
        tooNew: newerThan(m.since, floor),
        wired: wired?.value,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    type: "control",
    // the anchor of the control this form is OF - echoed back with every
    // message, so a message from a form the host has since repointed can be
    // told from a current one
    tokenStart: call.tokenStart,
    label: call.label,
    control,
    canAppend: call.appendAt >= 0,
    floor: floor ?? null,
    rows,
    addable,
    events,
    bindChoices: bindOffersByClass(attributeChoices(source)),
    children: control ? (childrenInfo(data, source, call, floor) ?? null) : null,
  };
}

/** The literal a property goes back to when its binding is taken away: the
 *  metadata's default, else empty. */
export function unboundValue(data: Snapshot, control: string | undefined, member: string): string {
  const info = control ? memberInfo(data, control, member) : undefined;
  const value = info?.defaultValue;
  return value === undefined || value === null || typeof value === "object" ? "" : String(value);
}
