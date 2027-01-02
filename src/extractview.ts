/*
 * extractview - moving the tail of a builder chain into a method of its own.
 *
 * A view built with `z2ui5_cl_ui5_view_builder` is one statement, and a real
 * screen is a long one. The abap2UI5 answer is the handle idiom: a helper
 * method taking the builder as an importing parameter and returning it, so a
 * section of the view lives in a method with a name. The linter follows it
 * (a handle-typed helper is reconstructed, not counted as unattributable) -
 * but doing it by hand means splitting a chain without breaking its
 * parenthesis balance, inventing the parameter, and remembering to declare
 * the method in the right section.
 *
 * This is that edit, computed. `vscode`-free: what makes it correct is where
 * a chain may be cut, and that is string work with rules.
 *
 * The cut is deliberately restricted to a TAIL - from a chain-segment
 * boundary to the end of the statement. A middle section would have to hand
 * the handle back for the rest of the chain to continue from, which is
 * neither the corpus idiom nor readable; a tail produces exactly the shape
 * the samples use.
 */

import {
  abapStatements,
  blankNonCode,
  blankNonCodeKeepEmbeds,
  declaredNames,
  lineStartAt,
} from "./abapscan";

export interface ExtractEdit {
  start: number;
  end: number;
  text: string;
  /** What this edit does, for a refactor preview. */
  label: string;
}

export interface ExtractPlan {
  edits: ExtractEdit[];
  /** The variable the extracted method is handed. */
  handle: string;
}

/** Why an extraction was refused - shown to the user as it stands. */
export interface ExtractRefusal {
  error: string;
}

const CHAIN_CALL = /->\s*(ele|tag|a|end|shut|factory|stringify)\s*\(/i;

/*
 * Everything below reads the BLANKED source (see `abapscan.ts`): same length
 * and same offsets, with the content of literals, comments and templates
 * replaced by spaces. So a character that is still a `.` or a `-` there is one
 * in code, and a `'` inside a `" don't` comment neither opens a literal nor
 * hides the statement's real end. Scanning the source from the beginning to
 * answer "is this offset inside a literal" was also quadratic - the cost the
 * old version paid on every candidate, in a loop over the whole file.
 */

/** The ABAP statement around an offset: from after the previous `.` to the
 *  next one, both outside literals and comments. */
function statementAround(
  code: string,
  offset: number
): { start: number; end: number } | undefined {
  let start = 0;
  for (let i = offset; i > 0; i--) {
    if (code[i - 1] === ".") {
      start = i;
      break;
    }
  }
  const end = code.indexOf(".", offset);
  return end < 0 ? undefined : { start, end };
}

/** A `->` that begins a chain call, with the `)` closing the previous one
 *  staying behind. `view->ele(` is not one: it starts the chain, and there is
 *  nothing before it to leave behind. */
function isBoundary(code: string, at: number): boolean {
  if (code[at] !== "-" || code[at + 1] !== ">") {
    return false;
  }
  let before = at - 1;
  while (before >= 0 && /\s/.test(code[before])) {
    before--;
  }
  return code[before] === ")";
}

/**
 * The chain-segment boundary the cursor means.
 *
 * Forward on the cursor's own line first, then backwards. A chain is written
 * one call per line beginning `)->ele(`, so the cursor sits at the start of
 * that line or on its `)` - both are BEFORE the `->` they refer to, and
 * searching backwards alone would silently pick the previous call and extract
 * one section too much.
 */
function boundaryAt(code: string, offset: number): number | undefined {
  const lineEnd = code.indexOf("\n", offset);
  for (let i = offset; i < (lineEnd < 0 ? code.length : lineEnd); i++) {
    if (isBoundary(code, i)) {
      return i;
    }
  }
  for (let i = Math.min(offset, code.length - 2); i > 1; i--) {
    if (isBoundary(code, i)) {
      return i;
    }
  }
  return undefined;
}

/** Shift a block of lines so its shallowest line sits at `indent` spaces,
 *  keeping every relative step - the chain's own picture of its tree. */
function reindent(block: string, indent: number): string {
  const lines = block.split("\n");
  const depths = lines
    .slice(1)
    .filter((line) => line.trim())
    .map((line) => /^[ \t]*/.exec(line)?.[0].length ?? 0);
  const shallowest = depths.length ? Math.min(...depths) : 0;
  const shift = indent - shallowest;
  return lines
    .map((line, index) => {
      if (index === 0 || !line.trim()) {
        return line;
      }
      const current = /^[ \t]*/.exec(line)?.[0].length ?? 0;
      return " ".repeat(Math.max(0, current + shift)) + line.trimStart();
    })
    .join("\n");
}

/** One `CLASS … DEFINITION` / `CLASS … IMPLEMENTATION` part, up to its
 *  `ENDCLASS.`. Read from the BLANKED source: an `ENDCLASS.` in a comment
 *  or a literal ends nothing. */
interface ClassPart {
  name: string;
  kind: "definition" | "implementation";
  start: number;
  /** Offset of the part's `ENDCLASS`, or the end of the source when the
   *  part is still open. */
  endclass: number;
}

/** The class parts of a file, in order. Classes do not nest, so each
 *  `CLASS` pairs with the next `ENDCLASS.` - `DEFINITION DEFERRED` and
 *  `DEFINITION … LOAD` carry none and are skipped. */
function classParts(code: string): ClassPart[] {
  const parts: ClassPart[] = [];
  let open: ClassPart | undefined;
  const re = /\bCLASS\s+([\w/]+)\s+(DEFINITION|IMPLEMENTATION)\b|\bENDCLASS\s*\./gi;
  for (const m of code.matchAll(re)) {
    if (m[1]) {
      const dot = code.indexOf(".", m.index);
      const statement = code.slice(m.index, dot < 0 ? code.length : dot);
      if (/\bDEFERRED\b|\bLOAD\b/i.test(statement)) {
        continue;
      }
      open = {
        name: m[1].toUpperCase(),
        kind: m[2].toLowerCase() as ClassPart["kind"],
        start: m.index,
        endclass: code.length,
      };
      parts.push(open);
    } else if (open) {
      open.endclass = m.index;
      open = undefined;
    }
  }
  return parts;
}

/** Where the `METHODS` declaration goes inside the class's DEFINITION: the
 *  PROTECTED section if it has one (that is where the samples put view
 *  helpers), else PRIVATE, else just before the definition's ENDCLASS. */
function declarationPoint(code: string, definition: ClassPart): number {
  const part = code.slice(definition.start, definition.endclass);
  for (const section of [/\bPROTECTED\s+SECTION\s*\./i, /\bPRIVATE\s+SECTION\s*\./i]) {
    const m = section.exec(part);
    if (m) {
      return definition.start + m.index + m[0].length;
    }
  }
  return definition.endclass;
}

/** The code of the method the statement at `at` stands in, up to that
 *  statement - and the whole of it. Undefined outside a METHOD. */
function methodAround(
  code: string,
  at: number
): { name: string; start: number; end: number } | undefined {
  let found: RegExpMatchArray | undefined;
  for (const m of code.slice(0, at).matchAll(/\bMETHOD\s+([\w~/]+)[^.]*\./gi)) {
    found = m;
  }
  if (!found) {
    return undefined;
  }
  const end = /\bENDMETHOD\b/i.exec(code.slice(found.index));
  return {
    name: found[1],
    start: found.index! + found[0].length,
    end: end ? found.index! + end.index : code.length,
  };
}

/** The names only the method `from`..`to` knows: what its statements declare
 *  there, inline or not (field symbols with their brackets). */
function localNames(source: string, code: string, from: number, to: number): string[] {
  const out: string[] = [];
  const part = code.slice(from, to);
  for (const m of part.matchAll(/(?:\b(?:DATA|FINAL)|@DATA|\bFIELD-SYMBOL)\(\s*(<?\w+>?)\s*\)/gi)) {
    out.push(m[1]);
  }
  for (const m of part.matchAll(/\bFIELD-SYMBOLS\b([^.]*)\./gi)) {
    out.push(...(m[1].match(/<\w+>/g) ?? []));
  }
  for (const statement of abapStatements(source.slice(from, to))) {
    if (/^\s*(?:DATA|CONSTANTS)\b/i.test(blankNonCode(statement.text))) {
      out.push(
        ...declaredNames(statement.text)
          .filter((declared) => !declared.component)
          .map((declared) => declared.name)
      );
    }
  }
  return out;
}

/** The parameters `method` declares in this class - `client` for the
 *  interface's `main`, whose declaration is not in the file. */
function parametersOf(
  definition: string,
  method: string
): Array<{ name: string; client: boolean }> {
  if (/^z2ui5_if_app~main$/i.test(method)) {
    return [{ name: "client", client: true }];
  }
  const own = new RegExp(String.raw`^\s*${method}\s+(?:IMPORTING|EXPORTING|CHANGING|RETURNING)\b`, "i");
  for (const m of definition.matchAll(/\bMETHODS\b\s*:?([^.]*)\./gi)) {
    const entry = m[1].split(",").find((part) => own.test(part));
    if (entry) {
      return [...entry.matchAll(/(\w+)\s*\)?\s+(?:TYPE|LIKE)\b(\s+REF\s+TO\s+z2ui5_if_client\b)?/gi)].map(
        (p) => ({ name: p[1], client: !!p[2] })
      );
    }
  }
  return [];
}

/** Whether `code` reads the variable `name` - not a component or attribute
 *  behind a `-` / `->`, and not an argument name (`val = …`). */
function usesName(code: string, name: string): boolean {
  const re = new RegExp(String.raw`(?<![\w<>~-])${name}(?![\w>])(\s*=(?!=|>))?`, "gi");
  for (const m of code.matchAll(re)) {
    if (!m[1] || /\b(?:WHEN|AND|OR|NOT|IF|WHERE|xsdbool\(|boolc\()\s*$/i.test(code.slice(0, m.index))) {
      return true;
    }
  }
  return false;
}

/** An ABAP method name: a letter or `_` first (the framework's own
 *  `_bind`/`_event` start that way), then letters, digits and `_`, at most
 *  30 characters. The one rule for both the input box and the plan - the two
 *  used to carry their own copies, and both rejected the leading `_`. */
const NAME_RE = /^[a-z_][a-z0-9_]{0,29}$/i;

/** Why `name` cannot be a method name, or undefined when it can. */
export function methodNameError(name: string): string | undefined {
  if (NAME_RE.test(name)) {
    return undefined;
  }
  return name.length > 30
    ? `A method name has at most 30 characters - this one has ${name.length}.`
    : "A method name starts with a letter or _ and holds letters, digits and _.";
}

/**
 * The edits that move the selected tail of a chain into `methodName`.
 *
 * Refuses rather than guesses. Everything it will not do is something whose
 * result would have to be checked by hand anyway: a selection that is not a
 * chain, one that stops before the statement does, a name that is not a name.
 */
export function planExtract(
  source: string,
  selectionStart: number,
  methodName: string,
  builderClass = "z2ui5_cl_ui5_view_builder"
): ExtractPlan | ExtractRefusal {
  const nameError = methodNameError(methodName);
  if (nameError) {
    return { error: nameError };
  }
  // the statement and the cut are decided on code alone - a period or a `->`
  // inside a literal or a comment is neither a statement end nor a boundary
  const code = blankNonCode(source);
  // the name anywhere in a METHODS statement counts - the chained form
  // (`METHODS: a, b.`) declares just as well as the plain one, and a name
  // in a comment declares nothing
  if (new RegExp(String.raw`\bMETHODS\b[^.]*?\b${methodName}\b`, "i").test(code)) {
    return { error: `The class already declares a method called ${methodName}.` };
  }
  const statement = statementAround(code, selectionStart);
  if (!statement) {
    return { error: "The cursor is not inside a statement that ends with a period." };
  }
  const text = source.slice(statement.start, statement.end);
  if (!CHAIN_CALL.test(text)) {
    return { error: "This is not a view builder chain - put the cursor in one." };
  }
  const boundary = boundaryAt(code, selectionStart);
  if (boundary === undefined || boundary <= statement.start || boundary >= statement.end) {
    return {
      error:
        "No chain call starts here. Put the cursor on the `)->ele( )` or " +
        "`)->tag( )` that should become the first line of the new method.",
    };
  }
  const tail = source.slice(boundary, statement.end);
  if (!CHAIN_CALL.test(tail)) {
    return { error: "There is no chain call left after the cursor to extract." };
  }

  /*
   * The chain has to BE the statement, not sit inside another call.
   *
   * The classic one-statement style writes the whole view as an argument:
   *
   *     client->view_display( z2ui5_cl_ui5_view_builder=>factory(
   *       )->ele( `Page`
   *       )->stringify( ) ).
   *
   * Cutting that at a `)->` leaves a head with an unclosed `view_display(`
   * and a tail carrying a `)` and a `stringify( )` that belong to it - the
   * "extraction" then produced a head that does not compile and a method body
   * with a foreign call and a spare paren in it. Everything before the chain
   * begins must therefore be balanced; when it is not, this is a shape to
   * refuse rather than to guess at.
   */
  const chainStart = /(?:=>\s*factory\s*\(|\w\s*->\s*(?:ele|tag)\s*\()/i.exec(
    code.slice(statement.start, statement.end)
  );
  if (!chainStart) {
    return { error: "This is not a view builder chain - put the cursor in one." };
  }
  const before = code.slice(statement.start, statement.start + chainStart.index);
  let depth = 0;
  for (const c of before) {
    if (c === "(") {
      depth++;
    } else if (c === ")") {
      depth--;
    }
  }
  if (depth !== 0) {
    return {
      error:
        "This chain is written inside another call (client->view_display( … )). " +
        "Capture it in a variable first - DATA(view) = …factory( ) - then extract from that.",
    };
  }
  if (/->\s*stringify\s*\(/i.test(tail)) {
    return {
      error:
        "The selection reaches past the end of the view (stringify). Put the " +
        "cursor on the chain call that should start the new method.",
    };
  }

  /* The head has to end up in a variable, because that variable is what the
   * new method is handed. A chain already captured into one keeps its name -
   * re-capturing it would leave two handles for one chain. Both are read
   * from the blanked head: the raw one starts with any comment line above
   * the chain, which hid the capture and put `DATA(content) = ` in front of
   * the comment. */
  const headCode = code.slice(statement.start, boundary);
  const captured =
    /^\s*(?:(?:DATA|FINAL)\(\s*(\w+)\s*\)|(\w+(?:(?:->|=>|-)\w+)*))\s*=\s/i.exec(headCode);
  const method = methodAround(code, statement.start);
  const methodCode = method ? code.slice(method.start, method.end) : "";
  let handle = captured?.[1] ?? captured?.[2] ?? "content";
  // a second section taken out of the same method: `content` is the first
  // one's handle, and declaring it again does not compile
  for (let n = 2; !captured && new RegExp(`\\b${handle}\\b`, "i").test(methodCode); n++) {
    handle = `content${n}`;
  }
  // where the statement's code begins, and the indent of that line
  const at = statement.start + (headCode.length - headCode.trimStart().length);
  const indent =
    /^[ \t]*/.exec(source.slice(lineStartAt(source, at), at))?.[0] ?? "    ";

  /*
   * A captured handle the method goes on building with (`DATA(page) = … ` and
   * then `page->tag( … )`) has to stand where the WHOLE chain left it. Cut,
   * it stands where the head ends - what follows landed in the wrong
   * container, in a view that still renders. The method returns the chain's
   * end, so it goes back into the handle. `stringify( )` renders from the
   * root wherever the handle stands and needs none of it.
   */
  const after = method ? code.slice(statement.end + 1, method.end) : "";
  const readOn =
    !!captured &&
    usesName(after.replace(new RegExp(`${handle}\\s*->\\s*stringify\\s*\\(`, "gi"), ""), handle);
  if (readOn && /^\s*FINAL\(/i.test(headCode)) {
    return {
      error:
        `The method goes on building with ${handle} after this statement, and FINAL( ) ` +
        "cannot be assigned again - write DATA( ) there first.",
    };
  }

  /*
   * The insertion points belong to the class the statement lives in - a file
   * may hold more than one, and both used to be found file-wide: the
   * declaration went into the FIRST class with a PROTECTED/PRIVATE section
   * (a base class above, say) while the implementation went before the LAST
   * ENDCLASS, and the halves ended up in different classes. Read from the
   * blanked source, so an `ENDCLASS.` or `PROTECTED SECTION.` in a comment
   * anchors nothing either.
   */
  const parts = classParts(code);
  const implementation = parts.find(
    (part) =>
      part.kind === "implementation" &&
      part.start <= statement.start &&
      statement.start < part.endclass
  );
  const definition = implementation
    ? parts.find(
        (part) => part.kind === "definition" && part.name === implementation.name
      )
    : undefined;
  if (!implementation || !definition) {
    return { error: "This file does not look like a class - no ENDCLASS found." };
  }

  /*
   * What the section reads has to exist in the new method. The client is
   * handed over when it is the calling method's parameter and no attribute
   * (an app that works in `main` alone never stores it); any other local of
   * the method is not this edit's to turn into a parameter or an attribute.
   */
  const definitionCode = code.slice(definition.start, definition.endclass);
  const tailCode = blankNonCodeKeepEmbeds(source).slice(boundary, statement.end);
  const isAttribute = (name: string): boolean =>
    new RegExp(String.raw`\bme->${name}\b`, "i").test(code) ||
    abapStatements(definitionCode).some(
      ({ text: declaration }) =>
        /^\s*(?:CLASS-)?DATA\b/i.test(declaration) &&
        declaredNames(declaration).some((d) => d.name.toLowerCase() === name.toLowerCase())
    );
  const parameters = (method ? parametersOf(definitionCode, method.name) : []).filter(
    ({ name }) => usesName(tailCode, name) && !isAttribute(name)
  );
  const client = parameters.find((parameter) => parameter.client)?.name;
  const unseen = [
    ...parameters.filter((parameter) => !parameter.client).map(({ name }) => name),
    ...(method ? localNames(source, code, method.start, boundary) : []).filter((name) =>
      usesName(tailCode, name)
    ),
  ];
  if (unseen.length) {
    return {
      error:
        `This section uses ${[...new Set(unseen)].join(", ")}, which only the current method knows. ` +
        "Make it an attribute of the class first, or start the section below it.",
    };
  }
  const call = client
    ? `${methodName}( box = ${handle} ${client} = ${client} )`
    : `${methodName}( ${handle} )`;

  const edits: ExtractEdit[] = [];
  if (!captured) {
    // `view->ele( … )` becomes `DATA(content) = view->ele( … )`
    edits.push({
      start: at,
      end: at,
      text: `DATA(${handle}) = `,
      label: `Capture the chain in DATA(${handle})`,
    });
  }
  // the tail leaves the statement; the head closes with a period, and the
  // call to the new method follows it
  edits.push({
    start: boundary,
    end: statement.end + 1, // include the statement's own period
    text: `.\n\n${indent}${readOn ? `${handle} = ` : ""}${call}.`,
    label: `Cut the tail and call ${call}`,
  });

  const declareAt = declarationPoint(code, definition);
  edits.push({
    start: declareAt,
    end: declareAt,
    text:
      `\n\n    METHODS ${methodName}\n` +
      `      IMPORTING\n` +
      `        box           TYPE REF TO ${builderClass}\n` +
      (client ? `        ${client.padEnd(13)} TYPE REF TO z2ui5_if_client\n` : "") +
      `      RETURNING\n` +
      `        VALUE(result) TYPE REF TO ${builderClass}.`,
    label: `Declare ${methodName}`,
  });
  edits.push({
    start: implementation.endclass,
    end: implementation.endclass,
    text:
      `\n  METHOD ${methodName}.\n\n` +
      `    result = box${reindent(tail, 8).replace(/\s+$/, "")}.\n\n` +
      `  ENDMETHOD.\n\n`,
    label: `Implement ${methodName}`,
  });

  // applied back to front, so an earlier edit cannot move a later offset
  edits.sort((a, b) => b.start - a.start);
  return { edits, handle };
}
