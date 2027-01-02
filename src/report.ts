/*
 * The bug report this extension can write about itself.
 *
 * "It does not work" is expensive to answer, and this setup makes it more so:
 * the same window can hold a checked-out repository AND classes opened
 * straight from a system through ADT, and almost every difference in
 * behaviour between the two comes down to one thing - which SCHEME a document
 * has. That is invisible in a screenshot, invisible in the Problems panel,
 * and it was invisible in the log too.
 *
 * So the report says it for every open document, next to the answers that
 * depend on it: is this checkable, does it build a view, which config governs
 * it. Together with the versions and the recent log lines that is most of
 * what a diagnosis needs, in one paste.
 *
 * `vscode`-free: the collecting is plumbing, the SHAPE is the part worth
 * testing - especially the redaction, since a report that leaks a token or a
 * password is worse than no report at all.
 */

import { plural } from "./text";

export interface ReportDocument {
  /** As `labelOf` names it - a file name, or the class for an ADT document. */
  label: string;
  /** `file`, `adt`, `abapfs`, … - the distinction the whole report exists for. */
  scheme: string;
  languageId: string;
  checkable: boolean;
  usesBuilder: boolean;
  /** The config file governing it, or undefined when the settings do. */
  configFile?: string;
  /** How many findings it currently carries. */
  findings?: number;
}

export interface ReportInput {
  extensionVersion: string;
  vscodeVersion: string;
  platform: string;
  /** "desktop", "web", or the remote name. */
  host: string;
  workspaceFolders: string[];
  documents: ReportDocument[];
  /** The `abap2ui5.*` settings, already flattened to key -> value. */
  settings: Record<string, unknown>;
  renderGate: { installed: boolean; cli?: string; pin?: string };
  systems: {
    configured: number;
    active?: string;
    proxyRunning: boolean;
    /** How many origins carry a pinned certificate - the COUNT only: which
     *  hosts they are is nothing a public issue needs. */
    pinnedCertificates?: number;
    /** The logon mechanism of each configured system, by its name - the
     *  KIND only (`basic`, `certificate`, `oauth`), never a secret or a file path. */
    logon?: Array<{ name: string; auth: string }>;
    /** The mechanism the running proxy logs on with. */
    proxyLogon?: string;
    /** The hostnames this window knows - never shown, taken OUT of the
     *  report wherever they stand without a url around them. */
    hosts?: readonly string[];
  };
  /** Other extensions that matter here - the ADT ones above all. */
  relatedExtensions: string[];
  /** Newest last. */
  recentLog: string[];
}

/**
 * The credential-bearing query parameters of a launch URL, blanked in place.
 *
 * Exported on its own because the report is not the only place these end up:
 * a launch URL may carry `sap-user`/`sap-password`, and every request the
 * preview makes then passes through the proxy - into the traffic channel,
 * into what the MCP `get_traffic` tool hands an agent, and into the
 * proxy-status log lines. "Never log credentials" has to hold for those too,
 * and a second copy of this rule is how one of them would drift.
 */
export function redactQueryCredentials(text: string): string {
  return text.replace(
    /([?&](?:sap-user|sap-password|password|user)=)[^&\s]*/gi,
    "$1<redacted>"
  );
}

/**
 * Anything that could carry a credential, a token or an internal hostname.
 *
 * Deliberately blunt: a report is pasted into a public issue, and a redaction
 * that is too eager costs a detail, while one that is too clever costs a
 * password. The shape survives - `https://<host>:44300` still says "https on
 * 44300" - because that shape is usually the diagnostic part.
 */
export function redact(text: string): string {
  return (
    // sap-user / sap-password style query parameters - the same rule the
    // traffic log and the proxy-status lines apply on their own
    redactQueryCredentials(text)
      // the proxy's own capability token, which authorizes a session
      .replace(/__abap2ui5\/[A-Za-z0-9_-]+/g, "__abap2ui5/<token>")
      /*
       * The authority of a url, in one pass: scheme, optional credentials,
       * host, optional port. One pass rather than three rules, because three
       * rules ran over each other's output - the host rule replaced the
       * `<user>` a previous rule had just written and left the real hostname
       * standing behind the `@`.
       *
       * The PORT stays. It is not a secret and it is frequently the answer:
       * 44300 is the HTTPS ICM, 50000 the Java stack, and "which port did it
       * even try" is a question this report should not need a second round
       * for. Loopback stays whole for the same reason - it says the proxy
       * answered rather than the system.
       */
      .replace(
        /(https?:\/\/)(?:([^/@\s]+)@)?([^/\s?#"']*)/gi,
        (_all, scheme: string, userinfo: string | undefined, host: string) => {
          const credentials = userinfo ? "<user>:<password>@" : "";
          const port = /:(\d+)$/.exec(host)?.[1];
          if (/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host)) {
            return `${scheme}${credentials}${host}`;
          }
          return `${scheme}${credentials}<host>${port ? `:${port}` : ""}`;
        }
      )
      /*
       * HTTP auth headers, should a log line ever quote one. Anchored on the
       * header NAME on purpose: a bare "Basic <word>" pattern would redact
       * ordinary prose ("Basic authentication failed"), while a quoted header
       * is unmistakable. The scheme survives - "Basic vs Bearer" is
       * frequently the diagnostic part; the credential never does.
       */
      .replace(
        /\b((?:proxy-)?authorization)(\s*[:=]\s*)(?:(basic|bearer|negotiate|digest)\s+)?\S+/gi,
        (_all, header: string, sep: string, scheme?: string) =>
          `${header}${sep}${scheme ? `${scheme} ` : ""}<redacted>`
      )
      // a bearer token after ANY header or key name (`x-token: Bearer …`,
      // `"token": "Bearer …"`) - the authorization rule above covers its own
      .replace(
        /(\b[\w-]+"?\s*[:=]\s*"?)(bearer)\s+(?!<redacted>)[^\s",;]+/gi,
        (_all, before: string, scheme: string) => `${before}${scheme} <redacted>`
      )
      // cookie headers, should a log line quote one: every value of the
      // header goes (the SAP session, the logon ticket, the proxy's own token
      // cookie), the names stay - they are the diagnostic part
      .replace(
        /\b(set-cookie|cookie)(\s*:\s*)([^\r\n]*)/gi,
        (_all, header: string, sep: string, value: string) =>
          `${header}${sep}${redactCookieValues(value, header.toLowerCase() === "set-cookie")}`
      )
      // the logon ticket and the ICF session anywhere else
      .replace(/\b(MYSAPSSO2|SAP_SESSIONID_[A-Za-z0-9_]*)=(?!<redacted>)[^;\s,"']*/g, "$1=<redacted>")
      // ...and as a cookie object of the DevTools protocol (the browser
      // logon reads them with Network.getCookies): the value follows the name
      .replace(
        /("name"\s*:\s*"(?:MYSAPSSO2|SAP_SESSIONID_[A-Za-z0-9_]*)"\s*,\s*"value"\s*:\s*")(?!<redacted>)[^"]*/g,
        "$1<redacted>"
      )
      // OAuth and certificate secrets in JSON or query strings
      .replace(
        /("?\b(?:access_token|refresh_token|id_token|client_secret|clientsecret|passphrase|password)"?\s*[:=]\s*"?)(?!<redacted>)[^"&\s,}]+/gi,
        "$1<redacted>"
      )
      .replace(/([?&]code=)[^&\s"']+/g, "$1<redacted>")
      // the OAuth logon (auth: "oauth"): the code, its PKCE verifier and the
      // state in a form body or a query, the code and the stored refresh
      // token in JSON, and the loopback callback's secret path segment -
      // as it is and inside an encoded redirect_uri
      .replace(
        /((?:^|[?&\s])(?:code|code_verifier|state|redirect_uri)=)(?!<redacted>)[^&\s"']+/gim,
        "$1<redacted>"
      )
      .replace(
        /("(?:code|code_verifier|refreshToken|accessToken|clientSecret)"\s*:\s*")(?!<redacted>)[^"]+/g,
        "$1<redacted>"
      )
      .replace(
        /(\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\/)[0-9a-f]{32}\b/gi,
        "$1<token>"
      )
  );
}

/**
 * The known hostnames of a text, blanked where no url gives them away. An
 * unnamed system is called by its host (`shortUrl`), so the log lines and the
 * "active" cell carry it bare - and so does `getaddrinfo ENOTFOUND <host>`.
 * A host without a dot (`dev`, `sap`) is taken out as a url writes it, in
 * lower case: in any spelling it would take "no SAP system" and the system
 * named DEV with it.
 */
export function redactHosts(text: string, hosts: readonly string[]): string {
  const names = [...new Set(hosts.map((host) => host.toLowerCase()))]
    .filter((host) => host && !/^(127\.0\.0\.1|localhost|\[::1\])$/.test(host))
    .sort((a, b) => b.length - a.length);
  const blank = (from: string, hostsIn: readonly string[], flags: string): string =>
    hostsIn.length
      ? from.replace(
          new RegExp(
            `(?<![\\w/-])(?<!\\w\\.)(?:${hostsIn
              .map((host) => host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
              .join("|")})(?![\\w-]|\\.\\w)`,
            flags
          ),
          "<host>"
        )
      : from;
  return blank(
    blank(text, names.filter((host) => host.includes(".")), "gi"),
    names.filter((host) => !host.includes(".")),
    "g"
  );
}

/**
 * The values of a `Cookie` header (`a=1; b=2`) or a `Set-Cookie` line
 * (`a=1; Path=/; HttpOnly`) blanked, the names kept. In a `Set-Cookie` only
 * the first pair is a cookie; the attributes after it stay as they are.
 */
function redactCookieValues(value: string, setCookie: boolean): string {
  return value
    .split(";")
    .map((part, index) => {
      if (setCookie && index > 0) {
        return part;
      }
      const eq = part.indexOf("=");
      return eq < 0 ? part : `${part.slice(0, eq)}=<redacted>`;
    })
    .join(";");
}

/**
 * One markdown table row, with the cells escaped enough for a table.
 *
 * The backslash goes first: escaping only the pipe turns a cell that already
 * ends in a backslash into `\\|`, an escaped backslash followed by a LIVE
 * column separator, so the row the escaping exists to keep intact is the row
 * it breaks. A Windows path in a diagnostic cell is exactly that input.
 */
function row(cells: string[]): string {
  return `| ${cells.map((c) => c.replace(/\\/g, "\\\\").replace(/\|/g, "\\|")).join(" | ")} |`;
}

function yesNo(value: boolean): string {
  return value ? "yes" : "no";
}

/**
 * The report as markdown - pasteable into an issue as it stands.
 *
 * Ordered by how often it turns out to be the answer: what is open and under
 * which scheme first, then the versions, then the settings, and the log last
 * because it is the longest.
 */
export function buildReport(input: ReportInput): string {
  const out: string[] = [];
  out.push("# abap2UI5 diagnostics");
  out.push("");

  out.push("## Open documents");
  out.push("");
  if (!input.documents.length) {
    out.push("_No ABAP or view document is open._");
  } else {
    out.push(
      row(["document", "scheme", "language", "checkable", "builder", "findings", "config"])
    );
    out.push(row(["---", "---", "---", "---", "---", "---", "---"]));
    for (const doc of input.documents) {
      out.push(
        row([
          doc.label,
          doc.scheme,
          doc.languageId,
          yesNo(doc.checkable),
          yesNo(doc.usesBuilder),
          doc.findings === undefined ? "-" : String(doc.findings),
          doc.configFile ?? "(settings)",
        ])
      );
    }
  }
  out.push("");

  out.push("## Environment");
  out.push("");
  out.push(row(["what", "value"]));
  out.push(row(["---", "---"]));
  out.push(row(["extension", input.extensionVersion]));
  out.push(row(["VS Code", input.vscodeVersion]));
  out.push(row(["platform", input.platform]));
  out.push(row(["host", input.host]));
  out.push(
    row([
      "workspace folders",
      input.workspaceFolders.length
        ? input.workspaceFolders.join(", ")
        : "(none - everything comes from open editors)",
    ])
  );
  out.push(
    row([
      "render gate",
      input.renderGate.installed
        ? `installed${input.renderGate.pin ? ` (linter ${input.renderGate.pin})` : ""}`
        : "not installed",
    ])
  );
  out.push(
    row([
      "systems",
      `${input.systems.configured} configured` +
        (input.systems.active ? `, active: ${input.systems.active}` : "") +
        `, proxy ${input.systems.proxyRunning ? "running" : "stopped"}` +
        (input.systems.pinnedCertificates === undefined
          ? ""
          : `, ${plural(input.systems.pinnedCertificates, "certificate")} trusted per system`) +
        (input.systems.proxyRunning && input.systems.proxyLogon
          ? `, proxy logs on with ${input.systems.proxyLogon}`
          : ""),
    ])
  );
  if (input.systems.logon?.length) {
    out.push(
      row([
        "logon per system",
        input.systems.logon.map((system) => `${system.name}: ${system.auth}`).join(", "),
      ])
    );
  }
  if (input.relatedExtensions.length) {
    out.push(row(["other extensions", input.relatedExtensions.join(", ")]));
  }
  out.push("");

  out.push("## Settings");
  out.push("");
  const keys = Object.keys(input.settings).sort();
  if (!keys.length) {
    out.push("_Everything at its default._");
  } else {
    out.push("```json");
    out.push(
      JSON.stringify(
        Object.fromEntries(keys.map((k) => [k, input.settings[k]])),
        null,
        2
      )
    );
    out.push("```");
  }
  out.push("");

  out.push(`## Recent log (${input.recentLog.length} lines)`);
  out.push("");
  out.push("```");
  out.push(...(input.recentLog.length ? input.recentLog : ["(nothing logged yet)"]));
  out.push("```");

  return redactHosts(redact(out.join("\n")), input.systems.hosts ?? []) + "\n";
}
