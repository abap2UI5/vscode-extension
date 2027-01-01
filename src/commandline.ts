/*
 * `vscode`-free leaf: a configured command line as program and arguments.
 *
 * On its own because two bundles need it: the view check and the MCP
 * registration in the main bundle, and the MCP registration of a sleeping
 * extension in the entry bundle (`activate.ts`) - which must not pull in
 * `checkcore.ts`, and with it the linter.
 */

/**
 * A configured command line into program and arguments, honouring quotes.
 * Splitting on whitespace alone made every path with a space in it
 * unusable - `"C:\Program Files\nodejs\node.exe" cli.mjs` is the normal
 * shape of this setting on Windows, and it arrived as four broken pieces.
 */
export function splitCommandLine(line: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quote: '"' | "'" | undefined;
  let started = false;
  for (const ch of line.trim()) {
    if (quote) {
      if (ch === quote) {
        quote = undefined;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      started = true; // `""` is an argument, empty as it is
      continue;
    }
    if (/\s/.test(ch)) {
      if (current || started) {
        parts.push(current);
        current = "";
        started = false;
      }
      continue;
    }
    current += ch;
  }
  if (current || started) {
    parts.push(current);
  }
  return parts;
}
