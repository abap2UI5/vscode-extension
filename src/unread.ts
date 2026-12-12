/*
 * unread - the parts of a view the check could not read, as data.
 *
 * The linter rebuilds a class's view from its builder calls, and a value or
 * a call it cannot resolve (a method result, a variable filled at runtime,
 * an expression it does not model) is DROPPED from that view. Its notes say
 * so (`unresolved value expression dropped: …`, `unresolved template
 * expression: …`, `unparsed … call: …`), but the rules never see that part,
 * and the editor showed nothing - a clean file and a file whose view was
 * half invisible to the rules looked the same.
 *
 * A linter release after 0.13.2 places each of them: the reconstruction (and
 * the check result built from it) carries `unread: Array<{ line, column,
 * text }>`, 1-based into the checked source, `text` being the note. This
 * module reads that field FEATURE-DETECTED - absent, malformed or from an
 * older linter, the answer is "nothing to show", exactly the behaviour
 * before - and says what the editor shows for each entry. The wording is
 * presentation; what counts as unread is the linter's.
 *
 * `vscode`-free: the gate, the diagnostics, the reconstructed-XML preview
 * and the status bar all read it, and the tests drive it with fake results.
 */

/** One place in the checked source the reconstruction could not read. */
export interface UnreadSpot {
  /** 1-based line in the checked source. */
  line: number;
  /** 1-based column on that line. */
  column: number;
  /** The linter's note - what it could not read. */
  text: string;
}

/** The diagnostic code of an unread spot - not a rule id: nothing can be
 *  switched off, waived or baselined about it, because nothing was judged. */
export const UNREAD_CODE = "unread";

/** The diagnostic source of an unread spot. Deliberately NOT the findings'
 *  source (`DIAG_SOURCE`): everything that collects the linter's findings by
 *  that source - the quick fixes (suppress, turn off, baseline, fix all),
 *  the findings tree, the inline annotations, the chat tool - would
 *  otherwise treat a "the rules did not look here" note as a rule finding. */
export const UNREAD_SOURCE = "abap2UI5";

/** The notes of a reconstruction that mean "dropped from the view": the
 *  linter's own report counts exactly these (`report.mjs`, "read in part"). */
const DROPPED_NOTE = /^(?:unresolved|unparsed) /;

/**
 * The unread spots of a check result or a reconstruction - or undefined
 * when the object carries no `unread` field (a linter from before it): the
 * caller then behaves exactly as without the feature. Entries that are not
 * a positive line and column with a text are skipped one by one, never the
 * whole list.
 */
export function unreadOf(result: unknown): UnreadSpot[] | undefined {
  if (!result || typeof result !== "object") {
    return undefined;
  }
  const raw = (result as { unread?: unknown }).unread;
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const out: UnreadSpot[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const { line, column, text } = entry as Record<string, unknown>;
    if (
      typeof line !== "number" ||
      !Number.isInteger(line) ||
      line < 1 ||
      typeof text !== "string" ||
      !text.trim()
    ) {
      continue;
    }
    const col =
      typeof column === "number" && Number.isInteger(column) && column >= 1 ? column : 1;
    out.push({ line, column: col, text: text.trim() });
  }
  return out;
}

/** The message of an unread spot's diagnostic. */
export function unreadMessage(spot: UnreadSpot): string {
  return (
    "not checked: the view checker could not read this value - the rules did " +
    `not judge what it adds (${spot.text})`
  );
}

/**
 * Where an unread spot is shown, 0-based: from its column to the end of the
 * line's text when the line is known, otherwise an empty range at the column
 * (the editor widens that to the word there). Undefined for a line past the
 * end of the text - a result computed for a longer buffer.
 */
export function unreadSpan(
  spot: UnreadSpot,
  lineCount: number,
  lineText?: (line: number) => string
): { line: number; start: number; end: number } | undefined {
  const line = spot.line - 1;
  if (line >= lineCount) {
    return undefined;
  }
  if (!lineText) {
    return { line, start: spot.column - 1, end: spot.column - 1 };
  }
  const text = lineText(line);
  const start = Math.min(spot.column - 1, text.length);
  const end = Math.max(start, text.trimEnd().length);
  return { line, start, end };
}

/**
 * What the reconstructed-XML preview lists as dropped: the placed spots
 * when the linter places them, otherwise the reconstruction's own notes of
 * that kind (no position - the 0.13 linters have them already, and the
 * preview is the one place they were never shown).
 */
export function droppedOf(prep: { notes?: readonly string[] } | undefined): UnreadSpot[] | Array<{ text: string }> {
  const placed = unreadOf(prep);
  if (placed) {
    return placed;
  }
  return (prep?.notes ?? [])
    .filter((note) => typeof note === "string" && DROPPED_NOTE.test(note))
    .map((text) => ({ text }));
}

/**
 * The comment the reconstructed-XML preview ends with when something was
 * dropped - one line per entry, empty when nothing was. `--` cannot stand
 * inside an XML comment, so it is broken up.
 */
export function droppedComment(dropped: ReadonlyArray<{ text: string; line?: number; column?: number }>): string[] {
  if (!dropped.length) {
    return [];
  }
  const safe = (text: string): string => text.replace(/-(?=-)/g, "- ");
  return [
    "<!-- Not in this view: the view checker could not read the values and calls below,",
    "     so they are missing here and the rules did not judge what they add.",
    ...dropped.map(
      (d) =>
        `     ${typeof d.line === "number" ? `line ${d.line}${typeof d.column === "number" ? `:${d.column}` : ""} - ` : ""}${safe(d.text)}`
    ),
    "-->",
  ];
}

/** The status bar's sentence about unread spots, "" for none. */
export function unreadSentence(count: number): string {
  if (!count) {
    return "";
  }
  return count === 1
    ? "1 value the view checker could not read - the rules did not judge it."
    : `${count} values the view checker could not read - the rules did not judge them.`;
}
