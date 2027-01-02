import {
  abapBindingContextAt,
  abapContextAt,
  abapNsMap,
  bindableAttributes,
  bindArgumentAt,
  BindingContext,
  checkedEvents,
  eventLiteralAt,
  eventRaises,
  whenBranches,
  whenLiteralAt,
  WriteContext,
  xmlContextAt,
  xmlNsMapAt,
} from "./context";
import {
  absoluteOffers,
  PathKind,
  PathOffer,
  relativeOffers,
  resolvePathKind,
  rowShapeFor,
} from "./bindingpaths";
import {
  controlInfo,
  controlsIn,
  describeControl,
  describeMember,
  deprecationText,
  librariesIn,
  memberInfo,
  MemberInfo,
  membersOf,
  Section,
  Snapshot,
  valuesFor,
} from "./metadata";

/*
 * Completion and hover from the bundled UI5 metadata - the `vscode`-free
 * core. `context.ts` answers where the cursor is, `metadata.ts` answers
 * what may go there; this module combines the two into plain offers
 * (label, kind, documentation, span) that `language.ts` only has to wrap
 * into VS Code types. Everything interesting - which entries, in which
 * order, with which documentation - is decided here, where the test suite
 * can reach it.
 */

export const VIEW_XML_RE = /\.(view|fragment)\.xml$/i;

/** Which analysis a document gets - the builder's method chains, or plain
 *  XML. A `*.view.xml` is XML whatever language id it was given. */
export function isXmlView(fileName: string, text: string): boolean {
  return VIEW_XML_RE.test(fileName) || /^\s*</.test(text);
}

function contextAt(
  text: string,
  fileName: string,
  offset: number
): WriteContext | undefined {
  return isXmlView(fileName, text)
    ? xmlContextAt(text, offset)
    : abapContextAt(text, offset);
}

/**
 * Attributes the XML view framework itself handles on every control, so no
 * control's metadata declares them - the linter's own list (`SPECIAL_ATTRS`
 * in its properties rules, which accept them anywhere) minus the rare ones.
 * `id` and `class` are on nearly every control of a real view, and neither
 * was offered nor explained: completion listed the snapshot's members alone.
 */
const FRAMEWORK_ATTRIBUTES: ReadonlyArray<{ name: string; doc: string }> = [
  {
    name: "id",
    doc:
      "**id** - the control's id, unique in the view. What `byId`, a frontend " +
      "action addressing a control and a popover's anchor refer to it by. " +
      "Handled by the XML view itself, on every control.",
  },
  {
    name: "class",
    doc:
      "**class** - CSS classes added to the control (`addStyleClass`), " +
      "blank-separated: `sapUiSmallMargin sapUiContentPadding`. Handled by the " +
      "XML view itself, on every control.",
  },
  {
    name: "binding",
    doc:
      "**binding** - an element binding (`bindElement`): the path relative " +
      "bindings of this control and its children resolve against, e.g. " +
      "`{/selected}`. Handled by the XML view itself, on every control.",
  },
];

/** The framework attribute of that name, if it is one. */
function frameworkAttribute(name: string): { name: string; doc: string } | undefined {
  return FRAMEWORK_ATTRIBUTES.find((attr) => attr.name === name);
}

/** Members are offered properties-first: that is what a view writes most. */
const SECTION_ORDER: Record<Section, string> = {
  properties: "1",
  aggregations: "2",
  associations: "3",
  events: "4",
};

/** What one completion entry is - the section for members, so the plumbing
 *  can pick the icon that reads right in the list. */
export type CompletionKind =
  | "control"
  | Section
  | "value"
  | "namespace"
  | "binding-path"
  | "binding-table";

export interface CompletionEntry {
  label: string;
  kind: CompletionKind;
  detail?: string;
  /** Markdown for the details pane. For controls and members this is a lazy
   *  getter: one list holds hundreds of entries, and only the highlighted one
   *  ever shows its documentation - the plumbing reads it in
   *  `resolveCompletionItem`, not while building the list. */
  documentation?: string;
  sortText?: string;
  deprecated?: boolean;
}

/** The entry, with its documentation computed on first read. */
function withLazyDocumentation(
  entry: CompletionEntry,
  compute: () => string
): CompletionEntry {
  let computed: string | undefined;
  Object.defineProperty(entry, "documentation", {
    get: () => (computed ??= compute()),
    enumerable: true,
    configurable: true,
  });
  return entry;
}

/** The entries to offer, replacing the span `[start, end)` of the text. */
export interface CompletionOffer {
  start: number;
  end: number;
  entries: CompletionEntry[];
}

/** The predicate `abapBindingContextAt` needs: is this member of this
 *  control an aggregation (whose binding hands a row down)? */
function aggregationPredicate(data: Snapshot) {
  return (control: string, member: string): boolean =>
    membersOf(data, control).some(
      (m) => m.name === member && m.section === "aggregations"
    );
}

/**
 * Completions inside a `{…}` binding: the paths the derived model actually
 * has - the same shape the gate reports `unknown-binding-path` against, so
 * what is offered here is exactly what will not squiggle afterwards. Row
 * fields of the enclosing aggregation first, absolute paths after.
 */
function bindingEntries(
  binding: BindingContext,
  shape: unknown
): CompletionEntry[] {
  if (!shape) {
    return [];
  }
  const make = (offer: PathOffer, group: string): CompletionEntry => ({
    label: offer.path,
    kind: offer.table ? "binding-table" : "binding-path",
    detail: offer.table ? "table - what an aggregation binds" : "model path",
    sortText: `${group}${offer.path}`,
  });
  const entries: CompletionEntry[] = [];
  if (binding.aggregations.length) {
    const row = rowShapeFor(shape, binding.aggregations);
    if (row) {
      // The row the enclosing aggregation hands down - what a relative
      // path means right here.
      entries.push(...relativeOffers(row).map((offer) => make(offer, "0")));
    }
  }
  entries.push(...absoluteOffers(shape).map((offer) => make(offer, "1")));
  return entries;
}

/**
 * What to offer inside the name literal of a `client->_event( )` at `at`:
 * the events the class already handles - its `WHEN` branches and its
 * `check_on_event( )` tests - first, then the names its OTHER wires raise.
 * Spellings are kept apart on purpose: the runtime compares the raised name
 * with the handler letter for letter, so `save` next to a `WHEN \`SAVE\`` is
 * the wire that never fires, and picking the handler's spelling from this
 * list is what stops it.
 */
function eventNameEntries(text: string, at: number): CompletionEntry[] {
  const entries = new Map<string, CompletionEntry>();
  const handled = new Map<string, string>(); // upper-cased -> as written
  const add = (name: string, detail: string, group: string) => {
    if (!entries.has(name)) {
      entries.set(name, {
        label: name,
        kind: "events",
        detail,
        sortText: `${group}${name}`,
      });
    }
  };
  for (const branch of whenBranches(text)) {
    add(branch.name, "handled by a WHEN branch", "0");
    handled.set(branch.name.toUpperCase(), branch.name);
  }
  for (const name of checkedEvents(text)) {
    add(name, "handled by a check_on_event( ) test", "0");
    handled.set(name.toUpperCase(), name);
  }
  const raised = new Map<string, number>();
  for (const raise of eventRaises(text)) {
    if (raise.nameStart === at) {
      continue; // the literal being written is not a second wire
    }
    raised.set(raise.name, (raised.get(raise.name) ?? 0) + 1);
  }
  for (const [name, count] of raised) {
    const handler = handled.get(name.toUpperCase());
    add(
      name,
      handler !== undefined && handler !== name
        ? `raised ${count}× elsewhere in the view - its handler is spelled \`${handler}\``
        : `raised ${count}× elsewhere in the view - no handler yet`,
      "1"
    );
  }
  return [...entries.values()].sort((a, b) =>
    a.sortText!.localeCompare(b.sortText!)
  );
}

/**
 * The aggregations an element in a control position may name instead of a
 * control: those of the control it is written into, which XML takes in the
 * parent's own namespace only (`<f:DynamicPage><f:title>`). The ones UI5
 * keeps to itself (`_internalHeader`) are left out.
 */
function slotsOf(data: Snapshot, context: WriteContext): MemberInfo[] {
  const { parent, library } = context;
  if (!parent || parent.slice(0, parent.lastIndexOf(".")) !== library) {
    return [];
  }
  return membersOf(data, parent).filter(
    (member) => member.section === "aggregations" && !member.name.startsWith("_")
  );
}

/**
 * The completion offer at one position, or undefined when nothing is
 * completable there. `shapeOf` supplies the derived model shape lazily -
 * deriving it walks the whole source, and most positions never need it.
 */
export function completionAt(
  text: string,
  fileName: string,
  offset: number,
  data: Snapshot,
  shapeOf: () => unknown
): CompletionOffer | undefined {
  // A binding being written wins over the enum values of the member - the
  // `{` says the value is a path, not a literal.
  if (!isXmlView(fileName, text)) {
    const binding = abapBindingContextAt(text, offset, aggregationPredicate(data));
    if (binding) {
      return {
        start: binding.start,
        end: binding.end,
        entries: bindingEntries(binding, shapeOf()),
      };
    }
    // Inside a `WHEN '…'` of the dispatch: the events the view raises are
    // the only names that belong there - and typos here are exactly the
    // silent wire breaks the rename exists for.
    const when = whenLiteralAt(text, offset);
    if (when) {
      const seen = new Map<string, { name: string; count: number }>();
      for (const raise of eventRaises(text)) {
        const key = raise.name.toUpperCase();
        const entry = seen.get(key);
        if (entry) {
          entry.count++;
        } else {
          seen.set(key, { name: raise.name, count: 1 });
        }
      }
      return {
        start: when.start,
        end: when.end,
        entries: [...seen.values()]
          .sort((a, b) => a.name.localeCompare(b.name))
          .map(({ name, count }) => ({
            label: name,
            kind: "events" as const,
            // the count says which wire is being picked up - the same
            // number the CodeLens words this way on the branch itself
            detail: `raised ${count}× in the view`,
          })),
      };
    }
    // The reverse position: inside the name literal of a `client->_event( )`
    // wire, the handlers the class already has. See `eventNameEntries`.
    const raise = eventLiteralAt(text, offset);
    if (raise) {
      return {
        start: raise.start,
        end: raise.end,
        entries: eventNameEntries(text, raise.start),
      };
    }
    // After `client->_bind( `: the attributes the framework can bind at all
    // - the PUBLIC instance DATA of the class. A CONSTANTS or CLASS-DATA
    // named here raises BINDING_ERROR at runtime, so neither is on the list.
    const bind = bindArgumentAt(text, offset);
    if (bind) {
      return {
        start: bind.start,
        end: bind.end,
        entries: bindableAttributes(text).map((attribute) => ({
          label: attribute.name,
          kind: attribute.table ? "binding-table" : "binding-path",
          detail: attribute.table
            ? "PUBLIC table attribute - what an aggregation binds"
            : "PUBLIC attribute",
        })),
      };
    }
  }

  const context = contextAt(text, fileName, offset);
  if (!context) {
    return undefined;
  }
  const span = { start: context.start, end: context.end };

  if (context.kind === "control" && context.library) {
    const parent = context.parent ?? "";
    const defaultSlot = controlInfo(data, parent)?.defaultAggregation;
    // the parent's own aggregations first: a handful of names, and the only
    // ones here that depend on where the element stands
    const slots = slotsOf(data, context).map((member) => {
      const deprecated = !!deprecationText(member.deprecated);
      return withLazyDocumentation(
        {
          label: member.name,
          kind: "aggregations" as const,
          detail:
            `aggregation of ${parent}` +
            (member.name === defaultSlot ? " · default aggregation" : ""),
          sortText: `${deprecated ? "1" : "0"}0${member.name}`,
          deprecated,
        },
        () => describeMember(data, parent, member.name)
      );
    });
    return {
      ...span,
      entries: [...slots, ...controlsIn(data, context.library).map((local) => {
        const full = `${context.library}.${local}`;
        const deprecated = !!deprecationText(data[full]?.deprecated);
        return withLazyDocumentation(
          {
            label: local,
            kind: "control" as const,
            detail: context.library,
            // struck through AND last - the list steers to the living API
            sortText: `${deprecated ? "1" : "0"}${local}`,
            deprecated,
          },
          () => describeControl(data, full)
        );
      })],
    };
  }

  if (context.kind === "member" && context.control) {
    const defaultAggregation = controlInfo(
      data,
      context.control
    )?.defaultAggregation;
    const members = membersOf(data, context.control);
    const declared = new Set(members.map((member) => member.name));
    // the framework's own attributes, after the control's properties - only
    // for a control the snapshot knows (nothing is offered for an unknown one)
    const framework: CompletionEntry[] = members.length
      ? FRAMEWORK_ATTRIBUTES.filter((attr) => !declared.has(attr.name)).map((attr) => ({
          label: attr.name,
          kind: "properties" as const,
          detail: "XML view attribute",
          documentation: attr.doc,
          sortText: `${SECTION_ORDER.properties}2${attr.name}`,
        }))
      : [];
    return {
      ...span,
      entries: [...members.map((member) => {
        // Own members before inherited ones, properties before the rest,
        // deprecated ones after their current siblings.
        const inherited = member.declaredOn === context.control ? "0" : "1";
        const deprecated = !!deprecationText(member.deprecated);
        const isDefault =
          member.section === "aggregations" &&
          member.name === defaultAggregation;
        return withLazyDocumentation(
          {
            label: member.name,
            kind: member.section,
            detail: isDefault
              ? `${member.type ?? member.section} · default aggregation`
              : member.type ?? member.section,
            sortText: `${SECTION_ORDER[member.section]}${inherited}${
              deprecated ? "1" : "0"
            }${member.name}`,
            deprecated,
          },
          () => describeMember(data, context.control!, member.name)
        );
      }), ...framework],
    };
  }

  if (context.kind === "value" && context.control && context.member) {
    // The xmlns VALUE is a library name, and the snapshot knows them all -
    // everything else in a value position comes from the member's type.
    if (/^xmlns(:|$)/i.test(context.member)) {
      return {
        ...span,
        entries: librariesIn(data).map((library) => ({
          label: library,
          kind: "namespace" as const,
          detail: "UI5 library",
        })),
      };
    }
    const values = valuesFor(data, context.control, context.member);
    const type = memberInfo(data, context.control, context.member)?.type;
    return {
      ...span,
      // The sortText keeps the snapshot's declaration order - `Default`
      // first for sap.m.ButtonType - instead of an alphabetical shuffle.
      entries: (values ?? []).map((value, ix) => ({
        label: value,
        kind: "value" as const,
        ...(type ? { detail: type } : {}),
        sortText: String(ix).padStart(3, "0"),
      })),
    };
  }

  if (context.kind === "namespace") {
    const map = VIEW_XML_RE.test(fileName) ? xmlNsMapAt(text, offset) : abapNsMap(text);
    return {
      ...span,
      entries: Object.entries(map)
        .filter(([prefix]) => prefix)
        .map(([prefix, library]) => ({
          label: prefix,
          kind: "namespace" as const,
          detail: library,
        })),
    };
  }

  return { ...span, entries: [] };
}

// ---------------------------------------------------------------------------
// Hover
// ---------------------------------------------------------------------------

/** What the hover says about one resolved binding path. */
export const PATH_KIND_TEXT: Record<PathKind, string> = {
  table:
    "a **table** in the derived model - what an aggregation (`items`, `rows`, …) " +
    "binds. Inside its template, relative paths address one row.",
  structure: "a **structure** in the derived model.",
  field: "a **field** in the derived model - the binding resolves.",
  "unknown-shape":
    "below a structure this class does not declare (a DDIC or foreign type). " +
    "The view check accepts any path here rather than guess.",
  missing:
    "**not in the derived model** - the view check reports this as " +
    "`unknown-binding-path`, and at runtime the binding stays silently empty.",
};

/** Markdown to show for the span `[start, end)`. */
export interface HoverInfo {
  start: number;
  end: number;
  text: string;
}

/** Hover for a `{…}` path: what the derived model says about it. */
function bindingHoverAt(
  text: string,
  offset: number,
  data: Snapshot,
  shapeOf: () => unknown
): HoverInfo | undefined {
  const binding = abapBindingContextAt(text, offset, aggregationPredicate(data));
  if (!binding) {
    return undefined;
  }
  const path = text.slice(binding.start, binding.end);
  if (!path) {
    return undefined;
  }
  const shape = shapeOf();
  if (!shape) {
    return undefined;
  }
  let explained: string;
  if (path.startsWith("/")) {
    explained = PATH_KIND_TEXT[resolvePathKind(shape, path)];
  } else if (binding.aggregations.length) {
    const row = rowShapeFor(shape, binding.aggregations);
    explained = row
      ? PATH_KIND_TEXT[resolvePathKind(row, path)] +
        `\n\nRelative to the row of \`{${binding.aggregations[binding.aggregations.length - 1]}}\`.`
      : "a relative path - the enclosing aggregation binds something the " +
        "derived model cannot follow, so the row's fields are unknown here.";
  } else {
    explained =
      "a **relative path** - it addresses the row handed down by an " +
      "enclosing aggregation binding, and none is in effect here.";
  }
  return {
    start: binding.start,
    end: binding.end,
    text: `\`{${path}}\` — ${explained}`,
  };
}

/** The hover at one position, or undefined when there is nothing to say. */
export function hoverAt(
  text: string,
  fileName: string,
  offset: number,
  data: Snapshot,
  shapeOf: () => unknown
): HoverInfo | undefined {
  if (!isXmlView(fileName, text)) {
    const binding = bindingHoverAt(text, offset, data, shapeOf);
    if (binding) {
      return binding;
    }
  }
  const context = contextAt(text, fileName, offset);
  if (!context) {
    return undefined;
  }
  const span = { start: context.start, end: context.end };
  const word = text.slice(context.start, context.end);
  if (!word) {
    return undefined;
  }

  if (context.kind === "control" && context.library) {
    const explained =
      describeControl(data, `${context.library}.${word}`) ||
      (slotsOf(data, context).some((member) => member.name === word)
        ? describeMember(data, context.parent!, word)
        : "");
    return explained ? { ...span, text: explained } : undefined;
  }
  if (context.kind === "member" && context.control) {
    // describeMember answers "" for a name the metadata does not declare
    const explained =
      describeMember(data, context.control, word) ||
      (controlInfo(data, context.control) ? frameworkAttribute(word)?.doc : undefined);
    return explained ? { ...span, text: explained } : undefined;
  }
  // On a value, what helps is the member it belongs to: its type and, for
  // an enum, everything else that would have been allowed there.
  if (context.kind === "value" && context.control && context.member) {
    const explained = describeMember(data, context.control, context.member);
    return explained ? { ...span, text: explained } : undefined;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Colour-typed members
// ---------------------------------------------------------------------------

/** Whether a member takes a CSS colour - `sap.ui.core.CSSColor` (and the
 *  types derived from it) say so themselves; a string property whose name
 *  ends in "color" (`backgroundColor` on a few older controls) counts too. */
export function isColorMember(
  data: Snapshot,
  control: string,
  member: string
): boolean {
  const type = memberInfo(data, control, member)?.type;
  if (!type) {
    return false;
  }
  return /CSSColor$/.test(type) || (type === "string" && /color$/i.test(member));
}
