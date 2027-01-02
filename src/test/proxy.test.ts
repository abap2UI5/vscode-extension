import { test } from "node:test";
import assert from "node:assert/strict";
import * as http from "http";
import * as https from "https";
import * as net from "net";
import * as zlib from "zlib";
import { AddressInfo } from "net";
import { X509Certificate } from "crypto";
import type { AuthStrategy } from "../authstrategy";
import { decideTrust, probeCertificate } from "../certtrust";
import {
  AdtStatusError,
  allowFraming,
  decodeBody,
  describeRejection,
  injectRuntimeHook,
  parseAdtClassRefs,
  rebasedReferer,
  requestHostname,
  rewriteSetCookie,
  SapProxy,
  withUtf8Charset,
} from "../proxy";

test("the hook lands right after <head>, before the UI5 bootstrap", () => {
  const html =
    `<!DOCTYPE html><html><head><script src="sap-ui-core.js"></script></head><body></body></html>`;
  const out = injectRuntimeHook(html);
  const hook = out.indexOf("__abap2ui5Runtime");
  assert.ok(hook > 0, "the hook is planted");
  assert.ok(hook < out.indexOf("sap-ui-core.js"), "and before the bootstrap");
  assert.ok(out.indexOf("<head>") < hook);
});

test("without a <head> the hook goes after <html>", () => {
  const out = injectRuntimeHook(`<html lang="en"><body>x</body></html>`);
  assert.ok(out.indexOf(`<html lang="en">`) < out.indexOf("__abap2ui5Runtime"));
  assert.ok(out.indexOf("__abap2ui5Runtime") < out.indexOf("<body>"));
});

test("a fragment that is still markup gets the hook in front", () => {
  const out = injectRuntimeHook(`<!doctype html><p>error page</p>`);
  assert.ok(out.startsWith("<script>"));
});

test("something that is not HTML at all stays untouched", () => {
  const body = `{"not": "html"}`;
  assert.equal(injectRuntimeHook(body), body);
});

test("the hook is injected once", () => {
  const out = injectRuntimeHook(`<html><head></head></html>`);
  assert.equal(out.split("abap2ui5-runtime-hook").length - 1, 1);
});

// ---------------------------------------------------------------------------
// TLS verification - the abap2ui5.allowUnauthorizedCerts plumbing
// ---------------------------------------------------------------------------

/* A self-signed certificate for 127.0.0.1/localhost (valid until 2126),
 * playing the SAP dev system the setting exists for: not signed by any CA
 * the trust store knows. */
const SELF_SIGNED_KEY = `-----BEGIN PRIVATE KEY-----
MIIEvgIBADANBgkqhkiG9w0BAQEFAASCBKgwggSkAgEAAoIBAQC9prmhH0BqKfRF
8tVrGj+T8hmIiR0+tOLDAK7P1H066P5vJ11c+3IH6jJQdjHiafdHgWNH1d8fEg1s
XrZrzRoxd419EU9knB0BNHZUyxhzNwyctxeCOGpwNUg3HYvBqDQqE5VvF9mNw1fm
7cAlRS8qtOCT8b39TXncKJG4IcSMp2F3NGN0ZDkk9wJGXvvbUl7zyXEnp7ueNvxx
bHgYilCFnOTGHYN4B+Oz8wcPMyzvtQc9pY1IpIEEsrLNJRe5N6/cL5qSPv4Wsamn
DvgO0NruTIwk+5vCEsH4wlXF+FF6aRl7RplJTYJmPXUbToBS9SAtPOEwQCYMGOwK
c/NCNR2dAgMBAAECggEAAPq0K9qSitR3dt1WOvTE/hwqg8EPgK7O7/UC3L8LEYDk
AB9wKjuAfygiBTaDCJla+0h2AogzxtWL8l1lLEEqy4rDlTEqcN7PKzMskZYF5OG/
I9ex3EyIciwNmNPt0DzF3i9r3rRnvXAUNgn6wMaEGUCbW0WM4Vq4ex7416j8T+yd
ZO7Oe/2aB08IVHs3l5hxqTxA2VgYkkIGbWgyLuNgJskoXeKB/fQF84ZCHWs8eizD
1+vnWbkieOC/YEcdRNHB7kT/h5RSJiRpq+h9qXr0+MCK9WGc5BY0HHophlz0h9O/
jNrvKQd756JEHLG3o4CaRF7E6Vs60rk5adaU4PV+sQKBgQDtlZO4d2LnWFQM9bvW
eYfFJOh3P3Gu8mV9UXgXgDrh3tl0BlCU+aWvC3XraPXnM+l/aTWvCuFfR3IXuvgZ
ZACvOCWjMMuBXc6i83Zl4LzpKs6q3sOPptP62SOQUV8zBHYyESpCjCnsLL8S+k+a
2v/qbBw98DZDWa4akJ/NmzAlbQKBgQDMWgFuj8HTOPQsVlaPvm5OqAx42zQoxVbP
LBc7hw5oyvdE15kUuYCZe+NQd8Qwzxc55icq/Ujw8BWcP+LTI3UYcuwsx18kXrHe
7vtMq4+ZejrWLIIZ0u5xYVoOwBILZgqSvQSwB3qBBHmYb2sydjMJRQo8JmarMfi9
om3sYfYq8QKBgQDLQeBzPJA84/BkdgcRYj+phf3rpzeXOIFjSUO4t1eozYK0JILk
MQByVRe5Ir7d4ietfVEUQ/a0EOenLan77vY28Y4hoyk3sA2Mk0WDu1VjFeBhhttA
FrXcMdCfMz6C4xpLkyvYaxmimFWP4t4f2aR/5aXzx4Jk9GBjEb/loxL5sQKBgF9z
mz+dfpe+/q7HFV/HP5cV/91j5pU0uDvFCIURrLVeOOm7GxIHI/6NU7x+dPGnid3N
l3YJIU0Jl86IONcOtN9art6rsdE3OjY7wr4pVMYHxfvMhmixkhb7tik1pjgUzdOE
3u+qTpp9EJ8XTCch9uzZhtJZzZMhoGJTwKythWLBAoGBANcniS3WWv0vemQcZHq0
YbHgM/XyqSyXNWcSWxnrYcTK0uQXrs70yWyy379ilUcVJQaVWudNjyXdNFAKM3TP
FzspidWDhN3PJaannyhSHu2a+yd7PFRA1RWJDSfid2nPB7L4Wwb314xTnBJS+mPR
HqlzWQi+DeMDJZvRM8VRlbqy
-----END PRIVATE KEY-----`;

const SELF_SIGNED_CERT = `-----BEGIN CERTIFICATE-----
MIIDJzCCAg+gAwIBAgIUVAuW4RycwmgqI0pKttlTP7GhATwwDQYJKoZIhvcNAQEL
BQAwFDESMBAGA1UEAwwJbG9jYWxob3N0MCAXDTI2MDgxMDIxMjEzOFoYDzIxMjYw
NzE3MjEyMTM4WjAUMRIwEAYDVQQDDAlsb2NhbGhvc3QwggEiMA0GCSqGSIb3DQEB
AQUAA4IBDwAwggEKAoIBAQC9prmhH0BqKfRF8tVrGj+T8hmIiR0+tOLDAK7P1H06
6P5vJ11c+3IH6jJQdjHiafdHgWNH1d8fEg1sXrZrzRoxd419EU9knB0BNHZUyxhz
NwyctxeCOGpwNUg3HYvBqDQqE5VvF9mNw1fm7cAlRS8qtOCT8b39TXncKJG4IcSM
p2F3NGN0ZDkk9wJGXvvbUl7zyXEnp7ueNvxxbHgYilCFnOTGHYN4B+Oz8wcPMyzv
tQc9pY1IpIEEsrLNJRe5N6/cL5qSPv4WsamnDvgO0NruTIwk+5vCEsH4wlXF+FF6
aRl7RplJTYJmPXUbToBS9SAtPOEwQCYMGOwKc/NCNR2dAgMBAAGjbzBtMB0GA1Ud
DgQWBBT1aWaIrjdeq0jWFZueDyqG6veZHzAfBgNVHSMEGDAWgBT1aWaIrjdeq0jW
FZueDyqG6veZHzAPBgNVHRMBAf8EBTADAQH/MBoGA1UdEQQTMBGCCWxvY2FsaG9z
dIcEfwAAATANBgkqhkiG9w0BAQsFAAOCAQEAq4WpiuaT00TjI3B6gsjX2sQFpU/d
LcrD2qlC+vF83WOGAGl7h5zgYl9gK8PmgDLIYgfZYMKSTBdE0ow/jveQLwdtDPBw
VSBPaLwbpVi7FrL40UG8dDCAWvMnYwWtcybx+W0fuZjPK/FEDot3SWDJbTyFSJAE
9bsLpl6K95pZOKf193k40wStxui/03R4NIKPVqVK8I6OnQ7N+omHIhEiY03OK80C
fYkHKjGur5RcsR7CxUccfV14xsT3wp3vYLmv/Hpz2Vo+y4GLK1C3pwsnjwWL9eBD
mnIc4E8lsievg68XwxDMIhbFuYLcbFC6+A1DYx0xLqtqYcXTATIYN6yXew==
-----END CERTIFICATE-----`;

/** SHA-256 of the fixture above - what a user would pin. */
const SELF_SIGNED_FINGERPRINT = new X509Certificate(SELF_SIGNED_CERT).fingerprint256;
/** A well-formed fingerprint of some other certificate. */
const OTHER_FINGERPRINT = Array.from({ length: 32 }, () => "0F").join(":");

/** An https "SAP system" answering 200 to everything - and counting what
 *  reached it, with or without credentials. */
function selfSignedSystem(): Promise<{
  origin: string;
  close: () => void;
  requests: { path: string; authorization?: string }[];
}> {
  const requests: { path: string; authorization?: string }[] = [];
  const server = https.createServer(
    { key: SELF_SIGNED_KEY, cert: SELF_SIGNED_CERT },
    (req, res) => {
      requests.push({
        path: String(req.url),
        authorization: req.headers.authorization,
      });
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("system answer");
    }
  );
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as AddressInfo).port;
      resolve({
        origin: `https://127.0.0.1:${port}`,
        close: () => {
          server.close();
          server.closeAllConnections();
        },
        requests,
      });
    });
  });
}

/** One GET through the started proxy. */
function throughProxy(
  proxy: SapProxy,
  path: string
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    http
      .get(`${proxy.origin}${path}`, (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c: string) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
      })
      .on("error", reject);
  });
}

test("by default the proxy refuses a self-signed system - and says where to trust it", async () => {
  const system = await selfSignedSystem();
  const proxy = new SapProxy();
  const refusals: string[] = [];
  proxy.onTrustRefused = (message) => refusals.push(message);
  try {
    await proxy.start(system.origin, "user", "pass");
    // the direct fetch rejects with the refusal, Node's code kept for the
    // connection check...
    await assert.rejects(
      proxy.fetchFromSystem("/sap/bc/adt/probe"),
      (err: Error & { code?: string }) =>
        /certificate/i.test(err.message) &&
        /Check System Connection/.test(err.message) &&
        /F9/.test(err.message) &&
        err.code === "DEPTH_ZERO_SELF_SIGNED_CERT"
    );
    // ...and a forwarded request turns into the proxy's 502 with the same text
    const proxied = await throughProxy(proxy, "/sap/bc/z2ui5");
    assert.equal(proxied.status, 502);
    assert.match(proxied.body, /abap2UI5 proxy error/);
    assert.match(proxied.body, /Check System Connection/);
    assert.equal(system.requests.length, 0, "nothing reached the system");
    assert.ok(refusals.length >= 2, "both refusals were reported");
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("with the blanket override every self-signed system is accepted, unasked", async () => {
  const system = await selfSignedSystem();
  const proxy = new SapProxy();
  proxy.allowUnauthorized = true;
  // a pin that does not match is beside the point while the override is on
  proxy.pinFor = () => OTHER_FINGERPRINT;
  try {
    await proxy.start(system.origin, "user", "pass");
    const direct = await proxy.fetchFromSystem("/sap/bc/adt/probe");
    assert.equal(direct.status, 200);
    const proxied = await throughProxy(proxy, "/sap/bc/z2ui5");
    assert.equal(proxied.status, 200);
    assert.equal(proxied.body, "system answer");
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("flipping allowUnauthorized applies to the next request", async () => {
  // the setting listener mutates the running proxy - no restart involved
  const system = await selfSignedSystem();
  const proxy = new SapProxy();
  proxy.allowUnauthorized = true;
  try {
    await proxy.start(system.origin, "user", "pass");
    proxy.allowUnauthorized = false;
    await assert.rejects(proxy.fetchFromSystem("/probe"));
    proxy.allowUnauthorized = true;
    const ok = await proxy.fetchFromSystem("/probe");
    assert.equal(ok.status, 200);
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("a pinned origin connects while it presents the pinned certificate", async () => {
  const system = await selfSignedSystem();
  const proxy = new SapProxy();
  const asked: string[] = [];
  proxy.pinFor = (origin) => {
    asked.push(origin);
    return origin === system.origin ? SELF_SIGNED_FINGERPRINT : undefined;
  };
  try {
    await proxy.start(system.origin, "user", "pass");
    const direct = await proxy.fetchFromSystem("/sap/bc/adt/probe");
    assert.equal(direct.status, 200);
    const proxied = await throughProxy(proxy, "/sap/bc/z2ui5");
    assert.equal(proxied.status, 200);
    assert.equal(proxied.body, "system answer");
    // a second request - over a kept-alive connection or a new one - too
    assert.equal((await proxy.fetchFromSystem("/again")).status, 200);
    assert.equal(system.requests.length, 3);
    assert.ok(system.requests.every((r) => r.authorization?.startsWith("Basic ")));
    assert.ok(asked.every((origin) => origin === system.origin), "the pin is asked for by origin");
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("a pinned origin that presents another certificate is refused before anything is sent", async () => {
  const system = await selfSignedSystem();
  const proxy = new SapProxy();
  // the user trusted some OTHER certificate for this origin: from the
  // proxy's side that is exactly what a swapped certificate looks like
  proxy.pinFor = () => OTHER_FINGERPRINT;
  const refusals: string[] = [];
  proxy.onTrustRefused = (message) => refusals.push(message);
  try {
    await proxy.start(system.origin, "user", "pass");
    await assert.rejects(
      proxy.fetchFromSystem("/sap/bc/adt/probe"),
      (err: Error & { code?: string }) =>
        err.code === "CERT_PIN_MISMATCH" &&
        /changed since it was trusted/.test(err.message) &&
        err.message.includes(OTHER_FINGERPRINT) &&
        err.message.includes(SELF_SIGNED_FINGERPRINT) &&
        /Forget Trusted Certificates/.test(err.message)
    );
    const proxied = await throughProxy(proxy, "/sap/bc/z2ui5");
    assert.equal(proxied.status, 502);
    assert.match(proxied.body, /changed since it was trusted/);
    // the point of comparing BEFORE the request is written: no path, no
    // credentials, nothing at all arrived
    assert.equal(system.requests.length, 0);
    assert.equal(refusals.length, 2);
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("the pin is compared on every request, a kept-alive connection included", async () => {
  const system = await selfSignedSystem();
  const proxy = new SapProxy();
  let pin = SELF_SIGNED_FINGERPRINT;
  proxy.pinFor = () => pin;
  try {
    await proxy.start(system.origin, "user", "pass");
    assert.equal((await proxy.fetchFromSystem("/first")).status, 200);
    // the pin changes under an open connection (forgotten and re-pinned to
    // something else): the connection that was fine a moment ago is not
    pin = OTHER_FINGERPRINT;
    await assert.rejects(
      proxy.fetchFromSystem("/second"),
      (err: Error & { code?: string }) => err.code === "CERT_PIN_MISMATCH"
    );
    assert.deepEqual(system.requests.map((r) => r.path), ["/first"]);
    // and a forgotten pin falls back to verification, which refuses
    proxy.pinFor = () => undefined;
    await assert.rejects(
      proxy.fetchFromSystem("/third"),
      (err: Error & { code?: string }) => err.code === "DEPTH_ZERO_SELF_SIGNED_CERT"
    );
    assert.equal(system.requests.length, 1);
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("a WebSocket upgrade to a pinned origin with another certificate never leaves", async () => {
  const system = await selfSignedSystem();
  const proxy = new SapProxy();
  proxy.pinFor = () => OTHER_FINGERPRINT;
  try {
    await proxy.start(system.origin, "user", "pass");
    const url = new URL(proxy.origin);
    const closed = await new Promise<string>((resolve) => {
      const socket = net.connect(Number(url.port), "127.0.0.1", () => {
        socket.write(
          `GET ${url.pathname}/ws HTTP/1.1\r\nHost: 127.0.0.1:${url.port}\r\n` +
            "Connection: Upgrade\r\nUpgrade: websocket\r\n\r\n"
        );
      });
      let received = "";
      socket.on("data", (chunk) => (received += chunk.toString()));
      socket.on("close", () => resolve(received));
      socket.on("error", () => resolve(received));
    });
    assert.equal(closed, "", "the client is hung up on, no answer relayed");
    assert.equal(system.requests.length, 0);
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("the certificate probe reads the certificate without sending a request", async () => {
  const system = await selfSignedSystem();
  try {
    const peer = await probeCertificate(system.origin);
    assert.equal(peer.authorized, false);
    assert.equal(peer.authorizationError, "DEPTH_ZERO_SELF_SIGNED_CERT");
    assert.equal(peer.fingerprint256, SELF_SIGNED_FINGERPRINT);
    assert.match(String(peer.subject), /CN=localhost/);
    assert.match(String(peer.issuer), /CN=localhost/);
    assert.ok(peer.validFrom && peer.validTo);
    // what the interactive flow decides from it, before and after the answer
    assert.equal(decideTrust(peer, undefined), "unknown");
    assert.equal(decideTrust(peer, peer.fingerprint256), "pinned-match");
    assert.equal(decideTrust(peer, OTHER_FINGERPRINT), "pinned-mismatch");
    assert.equal(system.requests.length, 0);
  } finally {
    system.close();
  }
});

test("the certificate probe rejects when there is no TLS host to read", async () => {
  const plain = net.createServer((socket) => socket.destroy());
  await new Promise<void>((resolve) => plain.listen(0, "127.0.0.1", resolve));
  const port = (plain.address() as AddressInfo).port;
  try {
    await assert.rejects(probeCertificate(`https://127.0.0.1:${port}`, 2000));
    await assert.rejects(probeCertificate("not a url"));
  } finally {
    plain.close();
  }
});

test("ADT search answers reduce to unique class names", () => {
  const { parseAdtClassRefs } = require("../proxy") as typeof import("../proxy");
  const xml = `<?xml version="1.0"?><adtcore:objectReferences xmlns:adtcore="x">
    <adtcore:objectReference adtcore:type="CLAS/OC" adtcore:name="ZCL_APP_ONE" adtcore:description="d"/>
    <adtcore:objectReference adtcore:name="ZCL_APP_TWO" adtcore:type="CLAS/OC"/>
    <adtcore:objectReference adtcore:type="PROG/P" adtcore:name="ZREPORT"/>
    <adtcore:objectReference adtcore:type="CLAS/OC" adtcore:name="ZCL_APP_ONE"/>
  </adtcore:objectReferences>`;
  assert.deepEqual(
    parseAdtClassRefs(xml).map((ref) => ref.name),
    ["ZCL_APP_ONE", "ZCL_APP_TWO"]
  );
});

test("only a loopback Host passes the shared listener gate", () => {
  const { isLoopbackHost } = require("../proxy") as typeof import("../proxy");
  // the names a browser can legitimately have connected through
  assert.ok(isLoopbackHost("127.0.0.1"));
  assert.ok(isLoopbackHost("127.0.0.1:8080"));
  assert.ok(isLoopbackHost("[::1]"));
  assert.ok(isLoopbackHost("[::1]:8080"));
  assert.ok(isLoopbackHost("localhost"));
  assert.ok(isLoopbackHost("LOCALHOST:3000"));
  // anything else is a name that resolves here without being ours - the
  // DNS-rebinding shape the gate exists to refuse
  assert.ok(!isLoopbackHost("evil.example"));
  assert.ok(!isLoopbackHost("127.0.0.1.evil.example"));
  assert.ok(!isLoopbackHost("localhost.evil.example"));
  assert.ok(!isLoopbackHost("127.0.0.2"));
  assert.ok(!isLoopbackHost(""));
  assert.ok(!isLoopbackHost(undefined));
});

test("ADT search answers keep the short text and the package", () => {
  const { parseAdtClassRefs } = require("../proxy") as typeof import("../proxy");
  const xml =
    `<adtcore:objectReference adtcore:type="CLAS/OC" adtcore:name="ZCL_A" ` +
    `adtcore:description="My app" adtcore:packageName="ZPKG"/>` +
    `<adtcore:objectReference adtcore:type="CLAS/OC" adtcore:name="ZCL_B"/>`;
  const refs = parseAdtClassRefs(xml);
  assert.equal(refs[0].name, "ZCL_A");
  assert.equal(refs[0].description, "My app");
  assert.equal(refs[0].packageName, "ZPKG");
  assert.equal(refs[1].name, "ZCL_B");
  assert.equal(refs[1].description, undefined);
  assert.equal(refs[1].packageName, undefined);
});

// ---------------------------------------------------------------------------
// Who may use the proxy - the token, the Host check and the cookie
// ---------------------------------------------------------------------------

/** A plain http "SAP system" that keeps what it was asked for. */
function recordingSystem(): Promise<{
  origin: string;
  seen: { path: string; cookie?: string; referer?: string }[];
  close: () => void;
}> {
  const seen: { path: string; cookie?: string; referer?: string }[] = [];
  const server = http.createServer((req, res) => {
    seen.push({
      path: String(req.url),
      cookie: req.headers.cookie,
      referer: req.headers.referer,
    });
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("system answer");
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as AddressInfo).port;
      resolve({
        origin: `http://127.0.0.1:${port}`,
        seen,
        close: () => server.close(),
      });
    });
  });
}

/** One GET straight at the proxy's port, so the url and the headers are the
 *  test's to choose - what an attacker has and `throughProxy` does not. */
function rawGet(
  proxy: SapProxy,
  path: string,
  headers: Record<string, string> = {}
): Promise<{ status: number; body: string; setCookie: string[] }> {
  const port = new URL(proxy.origin).port;
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path, method: "GET", headers },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (c: string) => (body += c));
        res.on("end", () =>
          resolve({
            status: res.statusCode ?? 0,
            body,
            setCookie: res.headers["set-cookie"] ?? [],
          })
        );
      }
    );
    req.on("error", reject);
    req.end();
  });
}

/** The `/__abap2ui5/<token>` part of what the proxy hands out. */
const tokenPath = (proxy: SapProxy) => new URL(proxy.origin).pathname;

test("a request without the token never reaches the system", async () => {
  // the port is random but scannable, and every forwarded request carries the
  // system credentials - so this is the difference between a local port and
  // an authenticated session against the SAP system
  const system = await recordingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const answer = await rawGet(proxy, "/sap/bc/z2ui5");
    assert.equal(answer.status, 404);
    assert.deepEqual(system.seen, [], "nothing was forwarded");
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("a guessed token is refused as well", async () => {
  const system = await recordingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const answer = await rawGet(proxy, "/__abap2ui5/not-the-token/sap/bc/z2ui5");
    assert.equal(answer.status, 404);
    assert.deepEqual(system.seen, []);
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("with the token the system is reached, and sees its own path", async () => {
  const system = await recordingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const answer = await throughProxy(proxy, "/sap/bc/z2ui5?app_start=zcl_x");
    assert.equal(answer.status, 200);
    assert.equal(answer.body, "system answer");
    // the token is the proxy's own business - the system is asked for the
    // path it actually serves
    assert.equal(system.seen[0].path, "/sap/bc/z2ui5?app_start=zcl_x");
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("a foreign Host is refused - the shape of DNS rebinding", async () => {
  // a page on evil.example.com whose name resolves to 127.0.0.1 reaches this
  // port, but it reaches it under its own name
  const system = await recordingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const answer = await rawGet(proxy, `${tokenPath(proxy)}/sap/bc/z2ui5`, {
      host: "evil.example.com",
    });
    assert.equal(answer.status, 404);
    assert.deepEqual(system.seen, []);
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("the first answer plants the cookie an absolute path needs", async () => {
  // an app configured with an absolute bootstrap asks for /sap/public/... from
  // the server root, where no prefix of ours can travel with it
  const system = await recordingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const entry = await rawGet(proxy, `${tokenPath(proxy)}/sap/bc/z2ui5`);
    assert.equal(entry.status, 200);
    const planted = entry.setCookie.find((c) =>
      c.startsWith("__abap2ui5_proxy_")
    );
    assert.ok(planted, "the answer carries the cookie");
    assert.ok(
      planted!.startsWith(`__abap2ui5_proxy_${new URL(proxy.origin).port}=`),
      "named after the port - cookies are host-scoped, two windows are not"
    );
    assert.match(planted!, /HttpOnly/, "the page cannot read it back out");
    // in the preview the page sits in an iframe whose top-level document is
    // the vscode-webview:// origin - every request it makes is cross-site
    // there, and a Lax cookie stays home. None+Secure is what travels, and
    // loopback is trustworthy enough for Chromium to take Secure over http.
    assert.match(planted!, /SameSite=None/, "travels from the framed page");
    assert.match(planted!, /Secure/, "which None requires");

    const cookie = planted!.split(";")[0];
    const absolute = await rawGet(proxy, "/sap/public/bc/ui5_ui5/x.js", {
      cookie,
    });
    assert.equal(absolute.status, 200);
    assert.equal(system.seen[1].path, "/sap/public/bc/ui5_ui5/x.js");
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("the proxy's own cookie stops at the proxy", async () => {
  const system = await recordingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const token = tokenPath(proxy).split("/")[2];
    const port = new URL(proxy.origin).port;
    await rawGet(proxy, `${tokenPath(proxy)}/sap/bc/z2ui5`, {
      // its own cookie, another window's port-scoped one, and a pre-0.24
      // unscoped leftover - none of them is the system's business
      cookie:
        `sap-usercontext=x; __abap2ui5_proxy_${port}=${token}; ` +
        `__abap2ui5_proxy_9999=other; __abap2ui5_proxy=stale`,
    });
    assert.equal(system.seen[0].cookie, "sap-usercontext=x");
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("the cookie is port-scoped, so two proxies do not fight over it", async () => {
  // two windows, two systems at once is a supported setup - and cookies are
  // host-scoped, so one shared name meant the second proxy's cookie
  // overwrote the first's and broke its absolute-path requests
  const one = await recordingSystem();
  const two = await recordingSystem();
  const a = new SapProxy();
  const b = new SapProxy();
  try {
    await a.start(one.origin, "user", "pass");
    await b.start(two.origin, "user", "pass");
    const cookieOf = async (proxy: SapProxy) =>
      (await rawGet(proxy, `${tokenPath(proxy)}/entry`)).setCookie
        .find((c) => c.startsWith("__abap2ui5_proxy_"))!
        .split(";")[0];
    const cookieA = await cookieOf(a);
    const cookieB = await cookieOf(b);
    assert.notEqual(cookieA.split("=")[0], cookieB.split("=")[0]);
    // the browser sends BOTH to either port - each proxy takes its own
    const jar = `${cookieA}; ${cookieB}`;
    assert.equal((await rawGet(a, "/abs.js", { cookie: jar })).status, 200);
    assert.equal((await rawGet(b, "/abs.js", { cookie: jar })).status, 200);
    // the other proxy's cookie alone authorizes nothing
    assert.equal((await rawGet(a, "/abs.js", { cookie: cookieB })).status, 404);
  } finally {
    await a.stop();
    await b.stop();
    one.close();
    two.close();
  }
});

test("the gate fails closed while the proxy holds no token", async () => {
  // during stop( )'s close window the token is already cleared, and the
  // cookie comparison used to authorize a cookie-less request with
  // `undefined === undefined` - straight into the cleared state
  const system = await recordingSystem();
  const proxy = new SapProxy();
  const gate = proxy as unknown as {
    route(req: {
      headers: Record<string, string | undefined>;
      url?: string;
    }): string | undefined;
  };
  const cookieless = { headers: { host: "127.0.0.1" }, url: "/sap/bc/z2ui5" };
  try {
    assert.equal(gate.route(cookieless), undefined, "never started");
    await proxy.start(system.origin, "user", "pass");
    assert.equal(gate.route(cookieless), undefined, "running, but no token");
    await proxy.stop();
    assert.equal(gate.route(cookieless), undefined, "stopped");
    assert.equal(
      gate.route({
        headers: { host: "127.0.0.1" },
        url: "/__abap2ui5/undefined/sap/bc/z2ui5",
      }),
      undefined,
      "the cleared token is not addressable by its spelling"
    );
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("stopping takes the credentials with it", async () => {
  const system = await recordingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    assert.equal(proxy.isRunning, true);
    await proxy.stop();
    assert.equal(proxy.isRunning, false, "no credentials left behind");
  } finally {
    system.close();
  }
});

test("re-entering the same system keeps the proxy usable", async () => {
  // regression: the credentials are handed in before stop( ) runs, and stop( )
  // is what clears them - assigning in that order left a started proxy with
  // no authorization at all
  const system = await recordingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const first = proxy.origin;
    await proxy.start(system.origin, "user", "changed");
    assert.equal(proxy.origin, first, "same server, same token");
    assert.equal((await throughProxy(proxy, "/probe")).status, 200);
  } finally {
    await proxy.stop();
    system.close();
  }
});

/*
 * The one-shot token behind the screenshot: headless Chromium takes the page
 * only as a command-line argument, and an argument vector is readable by
 * every other process of this user - so what leaks there must be spent by
 * the time anyone reads it.
 */
test("a one-shot url authorizes exactly one request", async () => {
  const system = await recordingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const url = proxy.singleUseUrl(`${proxy.origin}/sap/bc/z2ui5?app_start=zcl_x`);
    assert.notEqual(url, `${proxy.origin}/sap/bc/z2ui5?app_start=zcl_x`);
    const path = new URL(url).pathname + new URL(url).search;

    const first = await rawGet(proxy, path);
    assert.equal(first.status, 200, "the shot's own request was refused");
    assert.equal(system.seen.length, 1);
    // and the answer plants the cookie the page's follow-ups ride on
    assert.ok(
      first.setCookie.some((c) => c.startsWith("__abap2ui5_proxy_")),
      "no cookie planted - the page could not load its resources"
    );

    const second = await rawGet(proxy, path);
    assert.equal(second.status, 404, "the one-shot token outlived its request");
    assert.equal(system.seen.length, 1, "a second request was forwarded");
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("a one-shot page's relative follow-ups reach the system's own paths", async () => {
  // the roundtrip POST goes to the page's location.href and relative
  // resources resolve against it - both still carry the spent token's
  // segment, and were forwarded with it
  const system = await recordingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const page = proxy.singleUseUrl(`${proxy.origin}/sap/bc/z2ui5?app_start=ZCL_X`);
    const pagePath = new URL(page).pathname + new URL(page).search;
    const shot = await rawGet(proxy, pagePath);
    const cookie = shot.setCookie
      .find((c) => c.startsWith("__abap2ui5_proxy_"))!
      .split(";")[0];
    const prefix = new URL(page).pathname.replace(/\/sap\/bc\/z2ui5$/, "");
    const follow = await rawGet(proxy, `${prefix}/sap/bc/z2ui5?app_start=ZCL_X`, { cookie });
    assert.equal(follow.status, 200);
    assert.equal(system.seen[1].path, "/sap/bc/z2ui5?app_start=ZCL_X");
    // without the cookie, the spent segment authorizes nothing
    const bare = await rawGet(proxy, `${prefix}/sap/bc/z2ui5`);
    assert.equal(bare.status, 404);
    assert.equal(system.seen.length, 2);
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("a one-shot token is never accepted out of a cookie", async () => {
  const system = await recordingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const url = proxy.singleUseUrl(`${proxy.origin}/x`);
    const oneShot = new URL(url).pathname.split("/")[2];
    const port = new URL(proxy.origin).port;
    const answer = await rawGet(proxy, "/sap/bc/z2ui5", {
      cookie: `__abap2ui5_proxy_${port}=${oneShot}`,
    });
    assert.equal(answer.status, 404);
    assert.deepEqual(system.seen, []);
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("one-shot tokens do not outlive the proxy that minted them", async () => {
  const one = await recordingSystem();
  const two = await recordingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(one.origin, "user", "pass");
    const url = proxy.singleUseUrl(`${proxy.origin}/x`);
    const path = new URL(url).pathname;
    await proxy.start(two.origin, "user", "pass");
    const answer = await rawGet(proxy, path);
    assert.equal(answer.status, 404, "a token from the old system still works");
    assert.deepEqual(two.seen, []);
  } finally {
    await proxy.stop();
    one.close();
    two.close();
  }
});

test("a url that is not this proxy's is handed back unchanged", async () => {
  const proxy = new SapProxy();
  // not running: nothing to mint against
  assert.equal(proxy.singleUseUrl("https://host:44300/x"), "https://host:44300/x");
  const system = await recordingSystem();
  try {
    await proxy.start(system.origin, "user", "pass");
    assert.equal(
      proxy.singleUseUrl("https://host:44300/x"),
      "https://host:44300/x"
    );
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("a different system gets a different token", async () => {
  const one = await recordingSystem();
  const two = await recordingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(one.origin, "user", "pass");
    const before = tokenPath(proxy);
    await proxy.start(two.origin, "user", "pass");
    assert.notEqual(tokenPath(proxy), before, "the old url is dead");
  } finally {
    await proxy.stop();
    one.close();
    two.close();
  }
});

// ---------------------------------------------------------------------------
// Stream lifecycle: what the system does to the extension host
// ---------------------------------------------------------------------------

test("a system that dies mid-body does not take the host down", async () => {
  // regression: the pass-through path piped without an error listener on the
  // response stream, and pipe( ) does not forward a source error - so an ICM
  // resetting the socket mid-answer raised an unhandled "error" event
  const server = http.createServer((req, res) => {
    res.writeHead(200, {
      "content-type": "application/javascript",
      "transfer-encoding": "chunked",
    });
    res.write("sap.ui.define(");
    // the connection dies with the body half sent - a chunked answer cut
    // short is what raises the error on the RESPONSE stream
    setTimeout(() => res.socket?.destroy(), 20);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;

  const proxy = new SapProxy();
  const unhandled: unknown[] = [];
  const onUnhandled = (err: unknown) => unhandled.push(err);
  process.on("uncaughtException", onUnhandled);
  try {
    await proxy.start(`http://127.0.0.1:${port}`, "user", "pass");
    // a client that watches both streams, so the only unhandled error left
    // in the process can be the proxy's own
    const settled = await Promise.race([
      new Promise<string>((resolve) => {
        const req = http.get(`${proxy.origin}/resources/x.js`, (res) => {
          res.on("data", () => undefined);
          res.on("error", () => resolve("settled"));
          res.on("end", () => resolve("settled"));
          res.on("close", () => resolve("settled"));
        });
        req.on("error", () => resolve("settled"));
      }),
      new Promise<string>((r) => setTimeout(() => r("hung"), 3000)),
    ]);
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(unhandled, [], "the error stayed inside the proxy");
    assert.equal(settled, "settled", "the client was not left hanging");
  } finally {
    process.off("uncaughtException", onUnhandled);
    await proxy.stop();
    server.close();
  }
});

test("a client that gives up cancels the request to the system", async () => {
  // the webview cancels in-flight loads on every reload; without this the
  // system keeps working on an answer nobody is waiting for
  let aborted = false;
  const server = http.createServer((req, res) => {
    req.on("aborted", () => (aborted = true));
    res.writeHead(200, { "content-type": "text/plain" });
    res.write("start"); // and then never finishes
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;

  const proxy = new SapProxy();
  try {
    await proxy.start(`http://127.0.0.1:${port}`, "user", "pass");
    const proxyPort = new URL(proxy.origin).port;
    await new Promise<void>((resolve) => {
      const req = http.request(
        {
          host: "127.0.0.1",
          port: proxyPort,
          path: `${tokenPath(proxy)}/slow`,
          method: "GET",
        },
        (res) => {
          res.on("data", () => req.destroy()); // give up on the first byte
          res.on("error", () => undefined);
        }
      );
      req.on("error", () => resolve());
      req.on("close", () => resolve());
      req.end();
    });
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(aborted, true, "the forwarded request was cancelled");
  } finally {
    await proxy.stop();
    server.close();
  }
});

test("the traffic log and the status reports never carry the token", async () => {
  // both end up in output channels users paste into issues, and the token is
  // what authorizes a session against the system
  const system = await recordingSystem();
  const proxy = new SapProxy();
  const paths: string[] = [];
  proxy.onResponse = (r) => paths.push(r.path);
  proxy.onTraffic = (t) => paths.push(t.path);
  try {
    await proxy.start(system.origin, "user", "pass");
    await throughProxy(proxy, "/sap/bc/z2ui5?app_start=zcl_x");
    const token = tokenPath(proxy).split("/")[2];
    assert.ok(paths.length >= 2, "both hooks reported");
    for (const path of paths) {
      assert.ok(!path.includes(token), `no token in ${path}`);
      assert.equal(path, "/sap/bc/z2ui5?app_start=zcl_x");
    }
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("a launch url without a path forwards a valid request line", async () => {
  // `https://host:44300?app_start=zcl_x` leaves the query right behind the
  // token, and `GET ?app_start=... HTTP/1.1` is not a request servers accept
  const system = await recordingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const answer = await rawGet(proxy, `${tokenPath(proxy)}?app_start=zcl_x`);
    assert.equal(answer.status, 200);
    assert.equal(system.seen[0].path, "/?app_start=zcl_x");
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("the pathless frame URL keeps the token through relative resolution", async () => {
  // proxiedUrl( ) turns `https://host?app_start=X` into `<prefix>/?app_start=X`
  // - token as a DIRECTORY. Both the document and a relative resource the page
  // resolves against it have to route, and the system has to see its own
  // paths, token-free. (Resolved against the old `<prefix>?app_start=X` shape,
  // the browser dropped the token segment and nothing ever loaded - the white
  // preview of issue #60.)
  const system = await recordingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const frameUrl = `http://127.0.0.1:${new URL(proxy.origin).port}${tokenPath(
      proxy
    )}/?app_start=zcl_x`;
    const doc = await rawGet(proxy, new URL(frameUrl).pathname + new URL(frameUrl).search);
    assert.equal(doc.status, 200);
    assert.equal(system.seen[0].path, "/?app_start=zcl_x");

    // what the browser asks for next: `resources/...` relative to the document
    const resource = new URL("resources/sap-ui-core.js", frameUrl);
    const answer = await rawGet(proxy, resource.pathname + resource.search);
    assert.equal(answer.status, 200);
    assert.equal(system.seen[1].path, "/resources/sap-ui-core.js");
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("a SameSite=None cookie keeps the Secure it needs to survive", async () => {
  // Chromium drops SameSite=None without Secure, so stripping it lost the
  // session cookie of every system configured per SAP's cross-site notes
  const server = http.createServer((req, res) => {
    res.writeHead(200, {
      "content-type": "text/plain",
      "set-cookie": [
        "SAP_SESSIONID_A4H_001=abc; Path=/; Domain=sap.example.com; SameSite=None; Secure",
        "sap-usercontext=sap-client=001; Path=/; Domain=sap.example.com; Secure",
      ],
    });
    res.end("ok");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;

  const proxy = new SapProxy();
  try {
    await proxy.start(`http://127.0.0.1:${port}`, "user", "pass");
    const answer = await rawGet(proxy, `${tokenPath(proxy)}/probe`);
    const session = answer.setCookie.find((c) => c.startsWith("SAP_SESSIONID"));
    const context = answer.setCookie.find((c) => c.startsWith("sap-usercontext"));
    assert.ok(session?.includes("Secure"), "SameSite=None keeps Secure");
    assert.ok(!session?.includes("Domain="), "the system's domain is gone");
    assert.ok(!context?.includes("Secure"), "an ordinary cookie loses Secure");
  } finally {
    await proxy.stop();
    server.close();
  }
});

test("an ISO-8859-1 page is injected without mangling its umlauts", () => {
  // an old ICM serves its logon and error pages in a single-byte charset;
  // toString("utf8") turned every umlaut on them into a replacement character
  const body = Buffer.from("<html><head></head><body>Anmeldung fehlgeschlagen: Prüfen</body></html>", "latin1");
  const text = decodeBody(body, "text/html; charset=iso-8859-1");
  assert.ok(text?.includes("Prüfen"), "decoded with the declared charset");
  assert.equal(
    withUtf8Charset("text/html; charset=iso-8859-1"),
    "text/html; charset=utf-8",
    "and leaves declared as what it now is"
  );
});

test("a body without a declared charset is read as UTF-8", () => {
  const text = decodeBody(Buffer.from("<html>Prüfen</html>", "utf8"), "text/html");
  assert.ok(text?.includes("Prüfen"));
  assert.equal(withUtf8Charset("text/html"), "text/html; charset=utf-8");
});

test("windows-1252 and ISO-8859-1 are decoded the way a browser does", () => {
  /*
   * regression: both were read as latin1, so the 0x80-0x9F range came out as
   * C1 controls - a browser decodes both labels as windows-1252 and shows a
   * euro sign and a dash there. "Preis: 5 € – gültig" in windows-1252:
   */
  const bytes = Buffer.from([
    0x50, 0x72, 0x65, 0x69, 0x73, 0x3a, 0x20, 0x35, 0x20, 0x80, 0x20, 0x96,
    0x20, 0x67, 0xfc, 0x6c, 0x74, 0x69, 0x67,
  ]);
  for (const label of ["windows-1252", "iso-8859-1", "ISO_8859-1:1987", "us-ascii", "cp1252"]) {
    assert.equal(
      decodeBody(bytes, `text/html; charset=${label}`),
      "Preis: 5 € – gültig",
      label
    );
  }
  // every byte of the range, against the Encoding Standard's index
  const high = Buffer.from(Array.from({ length: 32 }, (_, i) => 0x80 + i));
  assert.equal(
    decodeBody(high, "text/html; charset=windows-1252"),
    "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ"
  );
});

test("another single-byte charset is decoded as itself, not as UTF-8", () => {
  // regression: everything but the latin1 labels was read as UTF-8
  const polish = Buffer.from([0x5a, 0xb3, 0xf3, 0xb6, 0xe6]); // ISO-8859-2
  assert.equal(decodeBody(polish, "text/html; charset=iso-8859-2"), "Złóść");
  const meta = Buffer.concat([
    Buffer.from('<meta charset="iso-8859-2">', "latin1"),
    polish,
  ]);
  assert.equal(decodeBody(meta, "text/html"), '<meta charset="iso-8859-2">Złóść');
});

test("a charset nobody knows is not decoded at all", () => {
  // re-encoding a guess would mangle the page - the caller passes it through
  assert.equal(
    decodeBody(Buffer.from("<html>x</html>"), "text/html; charset=x-no-such-charset"),
    undefined
  );
});

test("a page in an unknown charset passes the proxy byte for byte", async () => {
  const bytes = Buffer.concat([
    Buffer.from("<html><head></head><body>", "latin1"),
    Buffer.from([0xa4, 0xe9, 0x80, 0xff]),
    Buffer.from("</body></html>", "latin1"),
  ]);
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=x-no-such-charset" });
    res.end(bytes);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const proxy = new SapProxy();
  try {
    await proxy.start(origin, "user", "pass");
    const answer = await new Promise<{ type: string; body: Buffer }>((resolve, reject) => {
      http
        .get(
          `${proxy.origin}/sap/bc/z2ui5`,
          { headers: { "sec-fetch-dest": "document" } },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (c: Buffer) => chunks.push(c));
            res.on("end", () =>
              resolve({
                type: String(res.headers["content-type"]),
                body: Buffer.concat(chunks),
              })
            );
          }
        )
        .on("error", reject);
    });
    assert.ok(answer.body.equals(bytes), "the body is untouched");
    assert.equal(answer.type, "text/html; charset=x-no-such-charset");
  } finally {
    await proxy.stop();
    server.close();
  }
});

// ---------------------------------------------------------------------------
// A rejected logon: what it says, and how often it says it
// ---------------------------------------------------------------------------

test("the rejection reason comes out of the page title", () => {
  const page =
    `<!DOCTYPE html><html><head><title>Logon Error Message</title></head>` +
    `<body><h1>User is locked</h1></body></html>`;
  assert.equal(describeRejection(page), "Logon Error Message");
});

test("without a title the flattened body has to do", () => {
  const page = `<!DOCTYPE html><html><body><h1>User  is locked.</h1></body></html>`;
  assert.equal(describeRejection(page), "User is locked.");
});

test("an empty rejection body says nothing rather than an empty string", () => {
  assert.equal(describeRejection(""), undefined);
  assert.equal(describeRejection("<html><title> </title></html>"), undefined);
});

test("the rejection reason is redacted before it is logged", () => {
  const reason = describeRejection("Logon to https://sap.internal:44300 failed");
  assert.ok(reason);
  assert.ok(!reason.includes("sap.internal"), reason);
  assert.ok(reason.includes("44300"), "the port is the diagnostic part");
});

/** A system that refuses every logon, the way the ICF does: 401, a realm, and
 *  an HTML page carrying the actual sentence. */
function rejectingSystem(): Promise<{
  origin: string;
  seen: string[];
  close: () => void;
}> {
  const seen: string[] = [];
  const server = http.createServer((req, res) => {
    seen.push(String(req.url));
    res.writeHead(401, {
      "content-type": "text/html",
      "www-authenticate": 'Basic realm="SAP NetWeaver Application Server"',
    });
    res.end("<html><head><title>User is locked</title></head></html>");
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as AddressInfo).port;
      resolve({
        origin: `http://127.0.0.1:${port}`,
        seen,
        close: () => server.close(),
      });
    });
  });
}

test("a rejection is reported with the realm and the system's own words", async () => {
  const system = await rejectingSystem();
  const proxy = new SapProxy();
  const seen: { authenticate?: string; reason?: string }[] = [];
  proxy.onResponse = (r) => seen.push(r);
  try {
    await proxy.start(system.origin, "user", "wrong");
    const answer = await throughProxy(proxy, "/sap/bc/z2ui5");
    assert.equal(answer.status, 401);
    assert.equal(seen.length, 1, "reported once, not once per body chunk");
    assert.match(seen[0].authenticate ?? "", /^Basic realm=/);
    assert.equal(seen[0].reason, "User is locked");
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("after a 401 the proxy stops asking the system again", async () => {
  // one wrong password used to become one failed logon per resource a UI5
  // page loads, which is what locks an account
  const system = await rejectingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "wrong");
    const first = await throughProxy(proxy, "/sap/bc/z2ui5");
    assert.equal(first.status, 401);
    const second = await throughProxy(proxy, "/sap/public/bc/ui5_ui5/x.js");
    assert.equal(second.status, 401, "the page still sees a 401");
    assert.match(second.body, /stopped repeating the request/);
    assert.deepEqual(system.seen, ["/sap/bc/z2ui5"], "only the first went out");
    await assert.rejects(
      proxy.fetchFromSystem("/sap/bc/adt/probe"),
      /rejected the stored credentials/,
      "and the polling lookups stop too"
    );
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("re-entered credentials let the proxy try again", async () => {
  const system = await rejectingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "wrong");
    await throughProxy(proxy, "/sap/bc/z2ui5");
    await proxy.start(system.origin, "user", "right");
    const retry = await throughProxy(proxy, "/sap/bc/z2ui5");
    assert.equal(retry.status, 401, "this system rejects everyone");
    assert.equal(system.seen.length, 2, "but the attempt was forwarded");
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("a rejection from the ADT lookups is reported too", async () => {
  // these run on a timer, so a logon that stopped working was silent here
  const system = await rejectingSystem();
  const proxy = new SapProxy();
  const seen: { status: number; reason?: string }[] = [];
  proxy.onResponse = (r) => seen.push(r);
  try {
    await proxy.start(system.origin, "user", "wrong");
    const answer = await proxy.fetchFromSystem("/sap/bc/adt/probe");
    assert.equal(answer.status, 401);
    assert.deepEqual(seen, [
      {
        status: 401,
        path: "/sap/bc/adt/probe",
        authenticate: 'Basic realm="SAP NetWeaver Application Server"',
        reason: "User is locked",
      },
    ]);
  } finally {
    await proxy.stop();
    system.close();
  }
});

// ---------------------------------------------------------------------------
// Frame protection: the preview has to be allowed to frame the app
// ---------------------------------------------------------------------------

test("the bootstrap leaves the proxy with frame options set to allow", () => {
  // verbatim from z2ui5_cl_ui5_http_handler
  const bootstrap =
    `<script id="sap-ui-bootstrap" src="/sap/public/bc/ui5_ui5/resources/sap-ui-core.js" ` +
    `data-sap-ui-compatVersion="edge" data-sap-ui-async="true" ` +
    `data-sap-ui-frameOptions="trusted" data-sap-ui-bindingSyntax="complex"></script>`;
  const out = allowFraming(bootstrap);
  assert.ok(!out.includes("trusted"), out);
  assert.ok(out.includes(`data-sap-ui-frameOptions="allow"`));
  // everything else about the tag survives
  assert.ok(out.includes(`data-sap-ui-bindingSyntax="complex"`));
  assert.ok(out.includes(`data-sap-ui-async="true"`));
});

test("the other spellings and quotings are rewritten too", () => {
  assert.ok(
    allowFraming(`<script data-sap-ui-frame-options='deny'></script>`).includes(
      `data-sap-ui-frame-options="allow"`
    )
  );
  assert.ok(
    allowFraming(`<script data-sap-ui-frameoptions=trusted></script>`).includes(
      `data-sap-ui-frameoptions="allow"`
    )
  );
  // an attribute that merely starts the same way is not this one
  const other = `<script data-sap-ui-frameOptionsConfig="{}"></script>`;
  assert.equal(allowFraming(other), other);
});

test("a page without the attribute is left exactly as it is", () => {
  const html = `<html><head><script src="sap-ui-core.js"></script></head></html>`;
  assert.equal(allowFraming(html), html);
});

/** A system that serves one HTML document, whatever is asked of it. */
function htmlSystem(html: string): Promise<{
  origin: string;
  close: () => void;
}> {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(html);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as AddressInfo).port;
      resolve({
        origin: `http://127.0.0.1:${port}`,
        close: () => server.close(),
      });
    });
  });
}

/** Asks the proxy the way the preview iframe does - only a document request
 *  is buffered and rewritten, a plain GET is piped through untouched. */
function throughProxyAsDocument(
  proxy: SapProxy,
  path: string
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    http
      .get(
        `${proxy.origin}${path}`,
        { headers: { "sec-fetch-dest": "document" } },
        (res) => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (c: string) => (body += c));
          res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
        }
      )
      .on("error", reject);
  });
}

test("an app page served through the proxy comes out framable", async () => {
  // end to end, because the rewrite only counts if it is on the path the
  // preview actually loads - and only HTML documents go through it
  const server = await htmlSystem(
    `<!DOCTYPE html><html><head>` +
      `<script id="sap-ui-bootstrap" data-sap-ui-frameOptions="trusted"></script>` +
      `</head><body></body></html>`
  );
  const proxy = new SapProxy();
  try {
    await proxy.start(server.origin, "user", "pass");
    const answer = await throughProxyAsDocument(proxy, "/sap/bc/z2ui5");
    assert.ok(answer.body.includes(`data-sap-ui-frameOptions="allow"`), answer.body);
    assert.ok(!answer.body.includes("trusted"));
    // and the runtime hook still lands, on the same body
    assert.ok(answer.body.includes("__abap2ui5Runtime"));
  } finally {
    await proxy.stop();
    server.close();
  }
});

test("a script whose end tag carries a space is still removed", () => {
  // </script > closes a script exactly as </script> does. A pattern that
  // insists on the bare form leaves the element in, the general tag strip
  // below then removes only its tags, and the script BODY is what reaches the
  // output channel - and from there a pasted bug report.
  const page =
    `<!DOCTYPE html><html><body>` +
    `<script >var sid = "SAP_SESSIONID_DEV_100";</script >` +
    `<h1>User is locked</h1></body></html>`;
  const reason = describeRejection(page);
  assert.equal(reason, "User is locked");
  assert.ok(!reason?.includes("SAP_SESSIONID"), reason);
});

test("a style whose end tag carries a space does not reach the log either", () => {
  const page =
    `<!DOCTYPE html><html><body>` +
    `<style\n>.x { color: red }</style\n>` +
    `<h1>Password must be changed</h1></body></html>`;
  assert.equal(describeRejection(page), "Password must be changed");
});

// ---------------------------------------------------------------------------
// fetchFromSystem: the cap, the abort, and the background flag
// ---------------------------------------------------------------------------

test("fetchFromSystem stops downloading a huge answer at the cap", async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end(Buffer.alloc(2 * 1024 * 1024, 0x61));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  const proxy = new SapProxy();
  try {
    await proxy.start(`http://127.0.0.1:${port}`, "user", "pass");
    const { status, body } = await proxy.fetchFromSystem("/big");
    assert.equal(status, 200);
    assert.ok(body.length >= 256 * 1024, "the answerable part is kept");
    assert.ok(body.length < 2 * 1024 * 1024, "the rest is not downloaded");
  } finally {
    await proxy.stop();
    server.close();
  }
});

test("fetchFromSystem can be aborted by its caller", async () => {
  // the app search supersedes its own lookups while the user types
  const server = http.createServer(() => {
    // never answers
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  const proxy = new SapProxy();
  try {
    await proxy.start(`http://127.0.0.1:${port}`, "user", "pass");
    const abort = new AbortController();
    const pending = proxy.fetchFromSystem("/slow", undefined, {
      signal: abort.signal,
    });
    setTimeout(() => abort.abort(), 20);
    await assert.rejects(pending);
  } finally {
    await proxy.stop();
    server.close();
  }
});

test("a background probe's 401 does not trip the retry breaker", async () => {
  // the UI5-version probes run against paths (and possibly a client) the
  // user never asked for - their rejection must not break the launch whose
  // own credentials are fine, and must not raise the re-logon prompt
  const system = await rejectingSystem();
  const proxy = new SapProxy();
  const reported: number[] = [];
  proxy.onResponse = (r) => reported.push(r.status);
  try {
    await proxy.start(system.origin, "user", "pass");
    const probe = await proxy.fetchFromSystem("/version", undefined, {
      background: true,
    });
    assert.equal(probe.status, 401, "the caller still sees the rejection");
    assert.deepEqual(reported, [], "but nobody is prompted over a probe");
    const real = await throughProxy(proxy, "/sap/bc/z2ui5");
    assert.equal(real.status, 401);
    assert.deepEqual(
      system.seen,
      ["/version", "/sap/bc/z2ui5"],
      "the real request still went out - the breaker was not tripped"
    );
  } finally {
    await proxy.stop();
    system.close();
  }
});

// ---------------------------------------------------------------------------
// Lifecycle: stopping under load
// ---------------------------------------------------------------------------

test("stopping does not wait for a request the system never answers", async () => {
  // stop( ) is what a system SWITCH awaits - held hostage by one hanging
  // forward, F9 against the new system used to stall for the full timeout
  const server = http.createServer(() => {
    // accepts and says nothing
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  const proxy = new SapProxy();
  try {
    await proxy.start(`http://127.0.0.1:${port}`, "user", "pass");
    const hung = new Promise<void>((resolve) => {
      const req = http.get(`${proxy.origin}/hang`, () => resolve());
      req.on("error", () => resolve());
    });
    await new Promise((r) => setTimeout(r, 50));
    const before = Date.now();
    await proxy.stop();
    assert.ok(Date.now() - before < 2000, "stop did not wait out the forward");
    await hung;
  } finally {
    await proxy.stop();
    server.close();
  }
});

test("a failed forward still writes a traffic entry", async () => {
  const dead = http.createServer();
  await new Promise<void>((r) => dead.listen(0, "127.0.0.1", r));
  const port = (dead.address() as AddressInfo).port;
  await new Promise<void>((r) => dead.close(() => r()));

  const proxy = new SapProxy();
  const entries: { status: number; path: string }[] = [];
  proxy.onTraffic = (t) => entries.push({ status: t.status, path: t.path });
  try {
    await proxy.start(`http://127.0.0.1:${port}`, "user", "pass");
    const answer = await throughProxy(proxy, "/x");
    assert.equal(answer.status, 502);
    assert.deepEqual(entries, [{ status: 502, path: "/x" }]);
  } finally {
    await proxy.stop();
  }
});

// ---------------------------------------------------------------------------
// WebSocket upgrades: same gate, same credentials
// ---------------------------------------------------------------------------

/** A system with one WebSocket endpoint that echoes what it receives. */
function upgradingSystem(extraHeaderLines: string[] = []): Promise<{
  origin: string;
  seen: { path?: string; auth?: string }[];
  close: () => void;
}> {
  const seen: { path?: string; auth?: string }[] = [];
  const server = http.createServer((_req, res) => res.end("plain"));
  server.on("upgrade", (req, socket) => {
    seen.push({ path: req.url, auth: String(req.headers.authorization ?? "") });
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
        "Upgrade: websocket\r\nConnection: Upgrade\r\n" +
        extraHeaderLines.map((line) => `${line}\r\n`).join("") +
        "\r\n"
    );
    socket.on("data", (chunk) => socket.write(chunk));
    socket.on("error", () => socket.destroy());
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as AddressInfo).port;
      resolve({
        origin: `http://127.0.0.1:${port}`,
        seen,
        close: () => server.close(),
      });
    });
  });
}

/** One raw upgrade attempt against the proxy - returns everything the
 *  socket said until it closed or answered the probe payload. */
function rawUpgrade(
  proxy: SapProxy,
  path: string
): Promise<string> {
  const port = Number(new URL(proxy.origin).port);
  return new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1", () => {
      socket.write(
        `GET ${path} HTTP/1.1\r\n` +
          `Host: 127.0.0.1:${port}\r\n` +
          "Upgrade: websocket\r\nConnection: Upgrade\r\n" +
          "Sec-WebSocket-Key: x\r\nSec-WebSocket-Version: 13\r\n\r\n"
      );
    });
    let buffer = "";
    let sent = false;
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      if (buffer.includes("ping")) {
        socket.end();
        resolve(buffer);
        return;
      }
      if (!sent && buffer.includes("\r\n\r\n")) {
        sent = true;
        socket.write("ping");
      }
    });
    socket.on("close", () => resolve(buffer));
    // a refused upgrade may surface as ECONNRESET rather than a clean close
    socket.on("error", () => resolve(buffer));
    setTimeout(() => {
      socket.destroy();
      resolve(buffer);
    }, 3000).unref();
  });
}

test("a WebSocket upgrade is forwarded, credentials injected", async () => {
  const system = await upgradingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const answer = await rawUpgrade(proxy, `${tokenPath(proxy)}/sap/bc/apc/ws`);
    assert.match(answer, /^HTTP\/1\.1 101 /, answer);
    assert.ok(answer.endsWith("ping"), "data flows both ways");
    assert.equal(system.seen.length, 1);
    assert.equal(system.seen[0].path, "/sap/bc/apc/ws", "token-free path");
    assert.match(system.seen[0].auth ?? "", /^Basic /, "auth injected");
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("a WebSocket upgrade without the token is refused", async () => {
  const system = await upgradingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const answer = await rawUpgrade(proxy, "/sap/bc/apc/ws");
    assert.equal(answer, "", "destroyed without an answer");
    assert.deepEqual(system.seen, [], "nothing was forwarded");
  } finally {
    await proxy.stop();
    system.close();
  }
});

// ---------------------------------------------------------------------------
// The review round: the address a request is opened against, what the gate
// refuses, what leaves the proxy, and the upgrade path's edge cases
// ---------------------------------------------------------------------------

test("an IPv6 literal loses its brackets on the way to the socket", () => {
  // URL.hostname keeps them, and Node hands "[fd00::10]" to getaddrinfo as a
  // NAME - ENOTFOUND, which the connection check read as a DNS failure
  assert.equal(
    requestHostname(new URL("https://[fd00::10]:44300/sap/bc/z2ui5")),
    "fd00::10"
  );
  assert.equal(requestHostname(new URL("http://[::1]:8000/")), "::1");
  assert.equal(
    requestHostname(new URL("https://sap.example.com:44300/")),
    "sap.example.com"
  );
  assert.equal(requestHostname(new URL("http://127.0.0.1:8000/")), "127.0.0.1");
});

test("a request to an IPv6 target does not fail in the name lookup", async () => {
  // nothing listens on [::1]:1 - this sandbox may not even have an IPv6
  // loopback - so the connect fails; whatever it says, it is not "the
  // hostname does not resolve", which is what the brackets turned it into
  const proxy = new SapProxy();
  try {
    await proxy.start("http://[::1]:1", "user", "pass");
    await assert.rejects(
      proxy.fetchFromSystem("/sap/bc/adt/probe", undefined, { timeoutMs: 3000 }),
      (err: NodeJS.ErrnoException) => {
        assert.notEqual(err.code, "ENOTFOUND", err.message);
        assert.ok(!/\[::1\]/.test(err.message), err.message);
        return true;
      }
    );
  } finally {
    await proxy.stop();
  }
});

test("an absolute-form request target is refused, cookie or not", async () => {
  // `GET http://127.0.0.1:<port>/__abap2ui5/<token>/x HTTP/1.1` is a
  // forward-proxy request nobody legitimately makes here - it used to fall
  // through to the cookie branch and go to the system VERBATIM, token and all
  const system = await recordingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const first = await rawGet(proxy, `${tokenPath(proxy)}/sap/bc/z2ui5`);
    const cookie = first.setCookie
      .find((c) => c.startsWith("__abap2ui5_proxy_"))!
      .split(";")[0];
    const port = new URL(proxy.origin).port;

    const withCookie = await rawGet(proxy, `${proxy.origin}/sap/bc/z2ui5`, {
      cookie,
    });
    assert.equal(withCookie.status, 404);
    const bare = await rawGet(proxy, `http://127.0.0.1:${port}/sap/bc/z2ui5`, {
      cookie,
    });
    assert.equal(bare.status, 404);
    const tokenOnly = await rawGet(proxy, `${proxy.origin}/x`);
    assert.equal(tokenOnly.status, 404);

    assert.equal(system.seen.length, 1, "only the origin-form request went out");
    assert.equal(system.seen[0].path, "/sap/bc/z2ui5");
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("the cookie authorizes the page it was planted for, not a cross-site requester", async () => {
  // the cookie is host-scoped and SameSite=None, so every page in the
  // webview's cookie jar carries it - a foreign <img>, iframe or form on
  // 127.0.0.1:<another port> rode it, with the Origin rewrite making the
  // request look same-origin to the system
  const system = await recordingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const first = await rawGet(proxy, `${tokenPath(proxy)}/sap/bc/z2ui5`);
    const cookie = first.setCookie
      .find((c) => c.startsWith("__abap2ui5_proxy_"))!
      .split(";")[0];

    for (const site of ["cross-site", "same-site"]) {
      const answer = await rawGet(proxy, "/sap/bc/z2ui5", {
        cookie,
        "sec-fetch-site": site,
      });
      assert.equal(answer.status, 404, site);
    }
    assert.equal(system.seen.length, 1, "a cross-site request was forwarded");

    // the page's own resources, a user-initiated navigation (the headless
    // screenshot), and a client that is not a browser at all
    for (const site of ["same-origin", "none", undefined]) {
      const answer = await rawGet(proxy, "/sap/public/bc/ui5_ui5/x.js", {
        cookie,
        ...(site ? { "sec-fetch-site": site } : {}),
      });
      assert.equal(answer.status, 200, String(site));
    }
    // a prefixed request is authorized by its token however it was initiated:
    // the iframe navigation itself is cross-site to the webview that frames it
    const framed = await rawGet(proxy, `${tokenPath(proxy)}/sap/bc/z2ui5`, {
      "sec-fetch-site": "cross-site",
    });
    assert.equal(framed.status, 200);
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("the Referer is rewritten by shape, whichever token the page carried", () => {
  const target = new URL("https://sap.example.com:44300/sap/bc/z2ui5");
  const base = "http://127.0.0.1:3000/__abap2ui5/longLivedTok3n_-x";
  const origin = "https://sap.example.com:44300";
  assert.equal(
    rebasedReferer(`${base}/sap/bc/z2ui5?app_start=X`, base, target),
    `${origin}/sap/bc/z2ui5?app_start=X`
  );
  // a page loaded through a one-shot url - a token the base never matched
  assert.equal(
    rebasedReferer("http://127.0.0.1:3000/__abap2ui5/oneShotTok3n/sap/bc/z2ui5", base, target),
    `${origin}/sap/bc/z2ui5`
  );
  assert.equal(
    rebasedReferer("http://127.0.0.1:3000/__abap2ui5/oneShotTok3n", base, target),
    `${origin}/`
  );
  // a cookie-authorized page, addressed without any token
  assert.equal(
    rebasedReferer("http://127.0.0.1:3000/sap/public/x.js", base, target),
    `${origin}/sap/public/x.js`
  );
  // not this proxy's: another port that merely starts with these digits, and
  // a foreign page
  assert.equal(
    rebasedReferer("http://127.0.0.1:30001/sap/bc/z2ui5", base, target),
    "http://127.0.0.1:30001/sap/bc/z2ui5"
  );
  assert.equal(
    rebasedReferer("https://idp.example.com/saml", base, target),
    "https://idp.example.com/saml"
  );
});

test("a one-shot page's follow-up requests carry a token-free Referer", async () => {
  // the rewrite knew only the long-lived base, so a page loaded for the
  // screenshot referred to itself with the one-shot token - spent, but
  // recognisable - in every request the system saw
  const system = await recordingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const page = proxy.singleUseUrl(`${proxy.origin}/sap/bc/z2ui5?app_start=ZCL_X`);
    const shot = await rawGet(proxy, new URL(page).pathname + new URL(page).search);
    const cookie = shot.setCookie
      .find((c) => c.startsWith("__abap2ui5_proxy_"))!
      .split(";")[0];
    await rawGet(proxy, "/sap/public/bc/ui5_ui5/x.js", { cookie, referer: page });
    assert.equal(
      system.seen[1].referer,
      `${system.origin}/sap/bc/z2ui5?app_start=ZCL_X`
    );
    // the preview's page, referring to itself the two ways it can
    await rawGet(proxy, `${tokenPath(proxy)}/sap/public/y.js`, {
      referer: `${proxy.origin}/sap/bc/z2ui5`,
    });
    assert.equal(system.seen[2].referer, `${system.origin}/sap/bc/z2ui5`);
    const port = new URL(proxy.origin).port;
    await rawGet(proxy, "/sap/public/z.js", {
      cookie,
      referer: `http://127.0.0.1:${port}/sap/public/bc/ui5_ui5/x.js`,
    });
    assert.equal(
      system.seen[3].referer,
      `${system.origin}/sap/public/bc/ui5_ui5/x.js`
    );
    // (the "system" here is loopback too, so only the token segment can be
    // asserted absent - a real system would see its own host)
    for (const entry of system.seen) {
      assert.ok(!/__abap2ui5/.test(entry.referer ?? ""), String(entry.referer));
    }
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("a cookie scoped to the system's path is rescoped to the proxy's root", () => {
  // a cookie set with Path=/sap/bc/z2ui5 is never sent with the
  // /__abap2ui5/<token>/sap/bc/z2ui5 requests the page actually makes
  assert.equal(
    rewriteSetCookie(
      "SAP_SESSIONID_A4H_001=abc; Path=/sap/bc/z2ui5; Domain=sap.example.com; Secure"
    ),
    "SAP_SESSIONID_A4H_001=abc; Path=/"
  );
  assert.equal(
    rewriteSetCookie("sap-usercontext=sap-client=001; path=/sap; HttpOnly"),
    "sap-usercontext=sap-client=001; Path=/; HttpOnly"
  );
  assert.equal(
    rewriteSetCookie("s=1; Path=/sap/bc; SameSite=None; Secure"),
    "s=1; Path=/; SameSite=None; Secure",
    "SameSite=None keeps Secure"
  );
  assert.equal(rewriteSetCookie("plain=1; HttpOnly"), "plain=1; HttpOnly");
});

test("path-scoped system cookies come through the proxy usable", async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, {
      "content-type": "text/plain",
      "set-cookie": [
        "x=1; Path=/sap/bc/z2ui5; HttpOnly",
        "y=2; path=/sap; SameSite=None; Secure",
        "z=3",
      ],
    });
    res.end("ok");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  const proxy = new SapProxy();
  try {
    await proxy.start(`http://127.0.0.1:${port}`, "user", "pass");
    const answer = await rawGet(proxy, `${tokenPath(proxy)}/sap/bc/z2ui5`);
    const system = answer.setCookie.filter((c) => !c.startsWith("__abap2ui5_proxy_"));
    assert.deepEqual(system, [
      "x=1; Path=/; HttpOnly",
      "y=2; Path=/; SameSite=None; Secure",
      "z=3",
    ]);
  } finally {
    await proxy.stop();
    server.close();
  }
});

test("a cookie planted on the WebSocket handshake is rebased like a page's", async () => {
  // the 101 was relayed header for header - a session cookie set on the
  // handshake kept the system's Domain and Path and was never sent back
  const system = await upgradingSystem([
    "Set-Cookie: SAP_SESSIONID_A4H_001=abc; Path=/sap/bc/apc; Domain=sap.example.com; Secure",
    "Set-Cookie: keep=me; Path=/; SameSite=None; Secure",
  ]);
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const answer = await rawUpgrade(proxy, `${tokenPath(proxy)}/sap/bc/apc/ws`);
    assert.match(answer, /^HTTP\/1\.1 101 /, answer);
    assert.match(answer, /\r\nSet-Cookie: SAP_SESSIONID_A4H_001=abc; Path=\/\r\n/);
    assert.match(answer, /\r\nSet-Cookie: keep=me; Path=\/; SameSite=None; Secure\r\n/);
    assert.ok(!/Domain=/.test(answer), "the system's domain is gone");
    assert.ok(answer.endsWith("ping"), "and the tunnel still works");
  } finally {
    await proxy.stop();
    system.close();
  }
});

/** A system that refuses every upgrade with 401 - the WebSocket counterpart
 *  of `rejectingSystem`. */
function upgradeRejectingSystem(): Promise<{
  origin: string;
  seen: string[];
  close: () => void;
}> {
  const seen: string[] = [];
  const server = http.createServer((_req, res) => res.end("plain"));
  server.on("upgrade", (req, socket) => {
    seen.push(String(req.url));
    socket.end(
      "HTTP/1.1 401 Unauthorized\r\n" +
        'WWW-Authenticate: Basic realm="SAP NetWeaver Application Server"\r\n' +
        "Content-Length: 0\r\nConnection: close\r\n\r\n"
    );
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as AddressInfo).port;
      resolve({
        origin: `http://127.0.0.1:${port}`,
        seen,
        close: () => server.close(),
      });
    });
  });
}

test("a WebSocket refused with 401 trips the breaker and is reported once", async () => {
  // an app reopening its socket after a wrong password sent one failed logon
  // per attempt - the burst the breaker exists to stop - and nobody heard
  // about the 401, so "Re-enter Credentials" never came
  const system = await upgradeRejectingSystem();
  const proxy = new SapProxy();
  const reported: { status: number; path: string; authenticate?: string }[] = [];
  proxy.onResponse = (r) => reported.push(r);
  try {
    await proxy.start(system.origin, "user", "wrong");
    const first = await rawUpgrade(proxy, `${tokenPath(proxy)}/sap/bc/apc/ws`);
    assert.match(first, /^HTTP\/1\.1 401 /, first);
    for (let attempt = 0; attempt < 4; attempt++) {
      const again = await rawUpgrade(proxy, `${tokenPath(proxy)}/sap/bc/apc/ws`);
      assert.equal(again, "", "answered locally, by hanging up");
    }
    assert.deepEqual(system.seen, ["/sap/bc/apc/ws"], "the system saw one attempt");
    assert.equal(reported.length, 1, "reported once");
    assert.equal(reported[0].status, 401);
    assert.equal(reported[0].path, "/sap/bc/apc/ws", "token-free path");
    assert.match(reported[0].authenticate ?? "", /^Basic realm=/);
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("a client that hangs up before the 101 leaves no tunnel behind", async () => {
  // the teardown was registered only once the system had answered: a client
  // gone before that left both sockets in `tunnels` until stop( )
  let systemSocketClosed = false;
  let upgradeArrived: () => void = () => {};
  const upgradeSeen = new Promise<void>((r) => (upgradeArrived = r));
  const server = http.createServer((_req, res) => res.end("plain"));
  server.on("upgrade", (_req, socket) => {
    // the system takes its time - and never answers, in fact. It reads, as a
    // real one does: a socket nobody reads would not notice the proxy's FIN.
    socket.resume();
    socket.on("end", () => socket.destroy());
    socket.on("close", () => (systemSocketClosed = true));
    socket.on("error", () => socket.destroy());
    upgradeArrived();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  const proxy = new SapProxy();
  const tunnels = (proxy as unknown as { tunnels: Set<unknown> }).tunnels;
  try {
    await proxy.start(`http://127.0.0.1:${port}`, "user", "pass");
    const proxyPort = Number(new URL(proxy.origin).port);
    const client = await new Promise<net.Socket>((resolve) => {
      const socket = net.connect(proxyPort, "127.0.0.1", () => resolve(socket));
      socket.on("error", () => {});
    });
    client.write(
      `GET ${tokenPath(proxy)}/sap/bc/apc/ws HTTP/1.1\r\n` +
        `Host: 127.0.0.1:${proxyPort}\r\n` +
        "Upgrade: websocket\r\nConnection: Upgrade\r\n" +
        "Sec-WebSocket-Key: x\r\nSec-WebSocket-Version: 13\r\n\r\n"
    );
    await upgradeSeen; // the system holds the request, unanswered
    assert.equal(tunnels.size, 1, "the pending client socket is tracked for stop( )");
    client.destroy(); // and the client leaves
    const deadline = Date.now() + 3000;
    while ((!systemSocketClosed || tunnels.size > 0) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(systemSocketClosed, "the request to the system was not taken down");
    assert.equal(tunnels.size, 0, "a tunnel was kept for a client that is gone");
  } finally {
    await proxy.stop();
    server.close();
  }
});

test("ADT answers arrive entity-escaped and are decoded", () => {
  const xml =
    `<adtcore:objectReference adtcore:type="CLAS/OC" adtcore:name="ZCL_SD" ` +
    `adtcore:description="Sales &amp; Distribution &lt;v2&gt; &quot;beta&quot; ` +
    `&apos;x&apos; &#169; &#x1F600;" adtcore:packageName="$TMP"/>`;
  assert.deepEqual(parseAdtClassRefs(xml), [
    {
      name: "ZCL_SD",
      description: `Sales & Distribution <v2> "beta" 'x' © \u{1F600}`,
      packageName: "$TMP",
    },
  ]);
  // an unknown or malformed entity is left as it is
  assert.equal(
    parseAdtClassRefs(
      `<adtcore:objectReference adtcore:type="CLAS/OC" adtcore:name="ZCL_A" adtcore:description="a &bogus; b &#; c"/>`
    )[0].description,
    "a &bogus; b &#; c"
  );
});

test("frame-ancestors is dropped from each of two CSP headers, nothing else", async () => {
  // Node joins duplicate CSP headers with ", "; split on ";" alone, the
  // second policy's first directive went with the first one's
  // frame-ancestors
  const server = http.createServer((_req, res) => {
    res.setHeader("content-security-policy", [
      "default-src 'self'; frame-ancestors 'self'",
      "script-src 'self'; frame-ancestors 'none'",
    ]);
    res.end("ok");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const proxy = new SapProxy();
  try {
    await proxy.start(origin, "user", "pass");
    const csp = await new Promise<string>((resolve, reject) => {
      http
        .get(`${proxy.origin}/x`, (res) => {
          res.resume();
          resolve(String(res.headers["content-security-policy"] ?? ""));
        })
        .on("error", reject);
    });
    assert.equal(csp, "default-src 'self', script-src 'self'");
  } finally {
    await proxy.stop();
    server.close();
  }
});

test("a document without a header charset is read by its <meta charset>", () => {
  const body = Buffer.from('<html><head><meta charset="ISO-8859-1"></head>Prüfen</html>', "latin1");
  assert.match(decodeBody(body, "text/html") ?? "", /Prüfen/);
  const equiv = Buffer.from(
    '<meta http-equiv="Content-Type" content="text/html; charset=iso-8859-1">Größe',
    "latin1"
  );
  assert.match(decodeBody(equiv, "text/html") ?? "", /Größe/);
  // the header still wins over the meta
  assert.match(
    decodeBody(Buffer.from('<meta charset="iso-8859-1">Prüfen', "utf8"), "text/html; charset=utf-8") ?? "",
    /Prüfen/
  );
});

// ---------------------------------------------------------------------------
// The rest of the forward and lookup paths
// ---------------------------------------------------------------------------

/** A plain http "SAP system" whose answers the test writes, keeping the path
 *  and the headers of every request that reached it. */
function scriptedSystem(
  answer: (req: http.IncomingMessage, res: http.ServerResponse, origin: string) => void
): Promise<{
  origin: string;
  seen: { path: string; headers: http.IncomingHttpHeaders }[];
  close: () => void;
}> {
  const seen: { path: string; headers: http.IncomingHttpHeaders }[] = [];
  let origin = "";
  const server = http.createServer((req, res) => {
    seen.push({ path: String(req.url), headers: req.headers });
    answer(req, res, origin);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      resolve({
        origin,
        seen,
        close: () => {
          server.close();
          server.closeAllConnections();
        },
      });
    });
  });
}

test("the system lookups refuse before start, and dispose stops the proxy", async () => {
  const proxy = new SapProxy();
  await assert.rejects(proxy.fetchFromSystem("/sap/bc/adt/x"), /proxy not started/);
  await assert.rejects(proxy.fetchClassState("ZCL_X"), /proxy not started/);
  const system = await recordingSystem();
  try {
    await proxy.start(system.origin, "user", "pass");
    assert.equal(proxy.isRunning, true);
    const port = new URL(proxy.origin).port;
    proxy.dispose();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(proxy.isRunning, false);
    await assert.rejects(proxy.fetchFromSystem("/sap/bc/adt/x"), /proxy not started/);
    // the port is closed with it, not merely forgotten
    await assert.rejects(
      new Promise((resolve, reject) =>
        http.get(`http://127.0.0.1:${port}/`, resolve).on("error", reject)
      )
    );
    assert.deepEqual(system.seen, []);
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("the class state is read off the ADT answer's root element", async () => {
  const system = await scriptedSystem((req, res) => {
    if (String(req.url).startsWith("/sap/bc/adt/oo/classes/zcl_missing")) {
      res.writeHead(404).end();
      return;
    }
    if (String(req.url).startsWith("/sap/bc/adt/oo/classes/zcl_bare")) {
      res.writeHead(200, { "content-type": "application/xml" }).end("<class:abapClass/>");
      return;
    }
    res.writeHead(200, { "content-type": "application/xml" });
    // the first occurrences are the root's; an include further down carries
    // its own version and must not win
    res.end(
      '<class:abapClass adtcore:version="inactive" adtcore:changedAt="2026-07-29T23:28:37Z">' +
        '<class:include adtcore:version="active" adtcore:changedAt="2020-01-01T00:00:00Z"/>' +
        "</class:abapClass>"
    );
  });
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    assert.deepEqual(await proxy.fetchClassState("ZCL_APP", "100"), {
      version: "inactive",
      changedAt: "2026-07-29T23:28:37Z",
    });
    // ADT addresses the class in lower case, the client rides as a parameter
    assert.equal(system.seen[0].path, "/sap/bc/adt/oo/classes/zcl_app?sap-client=100");
    assert.deepEqual(await proxy.fetchClassState("ZCL_BARE"), {
      version: undefined,
      changedAt: undefined,
    });
    assert.equal(system.seen[1].path, "/sap/bc/adt/oo/classes/zcl_bare");
    await assert.rejects(proxy.fetchClassState("ZCL_MISSING"), (err: unknown) => {
      assert.ok(err instanceof AdtStatusError);
      assert.equal(err.status, 404);
      return true;
    });
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("a lookup whose answer dies mid-body rejects instead of resolving short", async () => {
  const system = await scriptedSystem((_req, res) => {
    res.writeHead(200, { "content-type": "text/plain", "content-length": "1000" });
    res.write("partial");
    setTimeout(() => res.socket?.destroy(), 20);
  });
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    await assert.rejects(proxy.fetchFromSystem("/sap/bc/adt/x"));
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("the Origin a POST carries is the system's own on the way out", async () => {
  // the browser sends the proxy's origin; an origin-validating CSRF check
  // on the system rejects that mismatch
  const system = await scriptedSystem((_req, res) => res.end("ok"));
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const answer = await rawGet(proxy, `${tokenPath(proxy)}/sap/bc/z2ui5`, {
      origin: "http://127.0.0.1:1",
    });
    assert.equal(answer.status, 200);
    assert.equal(system.seen[0].headers.origin, system.origin);
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("a redirect to the system itself is rebased onto the proxy", async () => {
  const system = await scriptedSystem((req, res, origin) => {
    if (req.url === "/start") {
      res.writeHead(302, { location: `${origin}/sap/bc/z2ui5?app_start=zcl_x` }).end();
      return;
    }
    res.writeHead(302, { location: "https://idp.example.com/login" }).end();
  });
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const location = (path: string) =>
      new Promise<string | undefined>((resolve, reject) => {
        http
          .get(`${proxy.origin}${path}`, (res) => {
            res.resume();
            resolve(res.headers.location);
          })
          .on("error", reject);
      });
    assert.equal(await location("/start"), `${proxy.origin}/sap/bc/z2ui5?app_start=zcl_x`);
    // somewhere else entirely stays where it pointed
    assert.equal(await location("/elsewhere"), "https://idp.example.com/login");
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("a CSP made of frame-ancestors alone is dropped, not sent empty", async () => {
  const system = await scriptedSystem((_req, res) => {
    res.setHeader("content-security-policy", "frame-ancestors 'self'");
    res.setHeader("content-security-policy-report-only", "frame-ancestors 'none'; img-src 'self'");
    res.end("ok");
  });
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const headers = await new Promise<http.IncomingHttpHeaders>((resolve, reject) => {
      http
        .get(`${proxy.origin}/x`, (res) => {
          res.resume();
          resolve(res.headers);
        })
        .on("error", reject);
    });
    assert.equal("content-security-policy" in headers, false);
    assert.equal(headers["content-security-policy-report-only"], "img-src 'self'");
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("an HTML document too big to be the app page streams through untouched", async () => {
  const big = "<html><head></head><body>" + "x".repeat(6 * 1024 * 1024) + "</body></html>";
  const system = await scriptedSystem((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    // in pieces, so the cap is crossed with some of it already buffered
    for (let i = 0; i < big.length; i += 1024 * 1024) {
      res.write(big.slice(i, i + 1024 * 1024));
    }
    res.end();
  });
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const answer = await throughProxyAsDocument(proxy, "/huge");
    assert.equal(answer.status, 200);
    assert.equal(answer.body.length, big.length, "nothing lost, nothing added");
    assert.equal(answer.body, big);
    assert.ok(!answer.body.includes("__abap2ui5Runtime"), "no hook in a passed-through body");
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("a request the breaker answers is still logged as the 401 it got", async () => {
  const system = await rejectingSystem();
  const proxy = new SapProxy();
  const entries: { status: number; path: string; bytes: number }[] = [];
  proxy.onTraffic = (t) => entries.push({ status: t.status, path: t.path, bytes: t.bytes });
  try {
    await proxy.start(system.origin, "user", "wrong");
    await throughProxy(proxy, "/sap/bc/z2ui5");
    await throughProxy(proxy, "/sap/public/bc/ui5_ui5/x.js");
    assert.deepEqual(system.seen, ["/sap/bc/z2ui5"]);
    assert.deepEqual(entries.at(-1), { status: 401, path: "/sap/public/bc/ui5_ui5/x.js", bytes: 0 });
    assert.equal(entries.length, 2, "one entry per request, the short-circuited one included");
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("the bare token url and a spent one-shot's bare url both mean the root", async () => {
  const system = await recordingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    const bare = await rawGet(proxy, tokenPath(proxy));
    assert.equal(bare.status, 200);
    assert.equal(system.seen[0].path, "/");

    const shot = proxy.singleUseUrl(`${proxy.origin}/sap/bc/z2ui5`);
    const shotPath = new URL(shot).pathname;
    const first = await rawGet(proxy, shotPath);
    assert.equal(first.status, 200);
    const cookie = first.setCookie
      .find((c) => c.startsWith("__abap2ui5_proxy_"))!
      .split(";")[0];
    const prefix = shotPath.replace(/\/sap\/bc\/z2ui5$/, "");
    const follow = await rawGet(proxy, prefix, { cookie });
    assert.equal(follow.status, 200);
    assert.equal(system.seen[2].path, "/");
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("minting more one-shot urls than are kept drops the oldest unused one", async () => {
  const system = await recordingSystem();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, "user", "pass");
    // eight are kept (SINGLE_USE_MAX); the ninth pushes the first out
    const shots = Array.from({ length: 9 }, (_, i) =>
      new URL(proxy.singleUseUrl(`${proxy.origin}/shot/${i}`)).pathname
    );
    assert.equal(new Set(shots).size, 9, "every shot is its own token");
    assert.equal((await rawGet(proxy, shots[0])).status, 404, "the oldest was not dropped");
    assert.equal((await rawGet(proxy, shots[1])).status, 200);
    assert.equal((await rawGet(proxy, shots[8])).status, 200);
    assert.deepEqual(
      system.seen.map((s) => s.path),
      ["/shot/1", "/shot/8"]
    );
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("a quiet request is given up after the forward timeout - unless the debugger holds it", async () => {
  // a system that answers after 400 ms of silence, like a roundtrip stopped
  // at a breakpoint of the local backend's debugger
  const system = http.createServer((_req, res) => {
    setTimeout(() => res.end("late answer"), 400);
  });
  await new Promise<void>((r) => system.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(system.address() as AddressInfo).port}`;
  const proxy = new SapProxy();
  proxy.forwardTimeoutMs = 120;
  try {
    await proxy.start(origin, "user", "pass");
    const quiet = await throughProxy(proxy, "/sap/bc/z2ui5");
    assert.equal(quiet.status, 502);
    assert.match(quiet.body, /no answer within 120 ms/);

    let held = true;
    proxy.setForwardHold(() => held);
    const answered = await throughProxy(proxy, "/sap/bc/z2ui5");
    assert.equal(answered.status, 200);
    assert.equal(answered.body, "late answer");

    // cleared: given up again
    held = false;
    proxy.setForwardHold(undefined);
    assert.equal((await throughProxy(proxy, "/sap/bc/z2ui5")).status, 502);
  } finally {
    await proxy.stop();
    await new Promise((r) => system.close(r));
  }
});

// ---------------------------------------------------------------------------
// A late answer, a pending logon, a compressed rejection
// ---------------------------------------------------------------------------

test("a late 401 to the previous logon does not stop the one entered since", async () => {
  const held: http.ServerResponse[] = [];
  const system = await scriptedSystem((req, res) => {
    if (req.headers.authorization === `Basic ${Buffer.from("u:old").toString("base64")}`) {
      held.push(res); // the slow rejection of a burst
      return;
    }
    res.writeHead(200, { "content-type": "text/plain" }).end("welcome");
  });
  const proxy = new SapProxy();
  const reported: number[] = [];
  proxy.onResponse = ({ status }) => reported.push(status);
  try {
    await proxy.start(system.origin, "u", "old");
    const forwarded = throughProxy(proxy, "/a");
    const looked = proxy.fetchFromSystem("/b");
    while (held.length < 2) {
      await new Promise((r) => setTimeout(r, 5));
    }
    await proxy.start(system.origin, "u", "new");
    for (const res of held) {
      res.writeHead(401, { "www-authenticate": 'Basic realm="SAP"' }).end("no");
    }
    assert.equal((await forwarded).status, 401);
    assert.equal((await looked).status, 401);
    assert.deepEqual(reported, [], "nobody is asked to re-enter a logon that was replaced");
    const answer = await throughProxy(proxy, "/c");
    assert.equal(answer.status, 200, answer.body);
  } finally {
    await proxy.stop();
    system.close();
  }
});

test("a 401 of the system switched away from does not stop the next one", async () => {
  let late: http.ServerResponse | undefined;
  const old = await scriptedSystem((_req, res) => {
    late = res;
  });
  const next = await scriptedSystem((_req, res) => {
    res.writeHead(200, { "content-type": "text/plain" }).end("welcome");
  });
  const proxy = new SapProxy();
  try {
    await proxy.start(old.origin, "u", "old");
    const looked = proxy.fetchFromSystem("/sap/bc/adt/x");
    while (!late) {
      await new Promise((r) => setTimeout(r, 5));
    }
    await proxy.start(next.origin, "u", "new");
    late.writeHead(401).end("no");
    assert.equal((await looked).status, 401);
    assert.equal((await throughProxy(proxy, "/c")).status, 200);
  } finally {
    await proxy.stop();
    old.close();
    next.close();
  }
});

/** A logon whose renewal takes until the test lets it go. */
function renewingLogon(): { auth: AuthStrategy; asked: () => number; release: () => void } {
  let asked = 0;
  let release: () => void = () => {};
  const renewed = new Promise<void>((r) => (release = r));
  return {
    auth: {
      kind: "test",
      requestHeaders: () => ({}),
      onUnauthorized: () => "ignore",
      prepare: () => {
        asked++;
        return renewed;
      },
    },
    asked: () => asked,
    release: () => release(),
  };
}

const until = async (done: () => boolean, ms = 3000): Promise<void> => {
  const deadline = Date.now() + ms;
  while (!done() && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 5));
  }
};

test("stopping does not wait for a WebSocket whose logon is still being renewed", async () => {
  const system = await scriptedSystem((_req, res) => void res.end("x"));
  const logon = renewingLogon();
  const proxy = new SapProxy();
  try {
    await proxy.start(system.origin, logon.auth);
    const port = Number(new URL(proxy.origin).port);
    const client = net.connect(port, "127.0.0.1");
    client.on("error", () => {});
    client.write(
      `GET ${tokenPath(proxy)}/sap/bc/apc/ws HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n` +
        "Upgrade: websocket\r\nConnection: Upgrade\r\n\r\n"
    );
    await until(() => logon.asked() === 1);
    let stopped = false;
    void proxy.stop().then(() => (stopped = true));
    await until(() => stopped, 1000);
    assert.ok(stopped, "a switch of system awaits this stop");
  } finally {
    logon.release();
    await proxy.stop();
    system.close();
  }
});

test("a request whose client left while the logon was renewed is not sent", async () => {
  let connections = 0;
  const server = http.createServer((_req, res) => res.end("x"));
  server.on("connection", () => connections++);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const logon = renewingLogon();
  const proxy = new SapProxy();
  const traffic: number[] = [];
  proxy.onTraffic = ({ status }) => traffic.push(status);
  try {
    await proxy.start(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, logon.auth);
    const req = http.get(`${proxy.origin}/a`);
    req.on("error", () => {});
    await until(() => logon.asked() === 1);
    req.destroy();
    await new Promise((r) => setTimeout(r, 30));
    logon.release();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(connections, 0, "no connection is held open for it");
    assert.deepEqual(traffic, [0], "and the log has its line");
  } finally {
    await proxy.stop();
    server.close();
    server.closeAllConnections();
  }
});

test("the reason of a compressed rejection is read, not quoted as bytes", async () => {
  const page = "<html><title>User is locked</title><body>" + "x".repeat(9000) + "</body></html>";
  const system = await scriptedSystem((req, res) => {
    const plain = Buffer.from(page);
    const encoding = req.url === "/gzip" ? "gzip" : req.url === "/br" ? "br" : "unheard-of";
    const body =
      encoding === "gzip"
        ? zlib.gzipSync(plain)
        : encoding === "br"
          ? zlib.brotliCompressSync(plain)
          : Buffer.from([0x80, 0x81, 0xff, 0x02]);
    res.writeHead(403, { "content-type": "text/html", "content-encoding": encoding }).end(body);
  });
  const proxy = new SapProxy();
  const reasons: (string | undefined)[] = [];
  proxy.onResponse = ({ reason }) => reasons.push(reason);
  try {
    await proxy.start(system.origin, "user", "pass");
    for (const path of ["/gzip", "/br", "/other"]) {
      await throughProxy(proxy, path);
    }
    await until(() => reasons.length === 3);
    assert.deepEqual(reasons, ["User is locked", "User is locked", undefined]);
  } finally {
    await proxy.stop();
    system.close();
  }
});

// ---------------------------------------------------------------------------
// Where the hook goes, and where it does not
// ---------------------------------------------------------------------------

test("a <header>, or a <head> inside a comment, is not the document's head", () => {
  const headless =
    `<!doctype html><html><title>x</title><script src="sap-ui-core.js"></script>` +
    `<body><header>h</header></body></html>`;
  assert.ok(injectRuntimeHook(headless).startsWith("<!doctype html><html><script>/*abap2ui5-runtime-hook*/"));

  const commented =
    `<!-- keep this above <head> --><html><head lang="en"><title>x</title></head></html>`;
  const out = injectRuntimeHook(commented);
  assert.ok(out.includes(`<head lang="en"><script>/*abap2ui5-runtime-hook*/`), out.slice(0, 120));
});

test("HTML the app itself fetches is handed over as the system sent it", async () => {
  // jQuery's dataType "html" asks for text/html as a navigation does - the
  // hook in a fragment would run a second time once the app inserts it
  const fragment = `<div data-sap-ui-frameOptions="trusted">template</div>`;
  const server = await htmlSystem(fragment);
  const proxy = new SapProxy();
  try {
    await proxy.start(server.origin, "user", "pass");
    const headers = { accept: "text/html, */*; q=0.01" };
    const path = `${tokenPath(proxy)}/fragment.html`;
    const fetched = await rawGet(proxy, path, { ...headers, "sec-fetch-dest": "empty" });
    assert.equal(fetched.body, fragment);
    for (const dest of ["document", "iframe", "frame"]) {
      const navigated = await rawGet(proxy, path, { ...headers, "sec-fetch-dest": dest });
      assert.ok(navigated.body.includes("abap2ui5-runtime-hook"), dest);
    }
    // it still is HTML that was asked for - a logon that reads a form in
    // reply to a data request as its expiry must not read this one so
    const asked: boolean[] = [];
    await proxy.start(server.origin, {
      kind: "test",
      requestHeaders: () => ({}),
      onUnauthorized: () => "ignore",
      classifyAnswer: ({ expectsData }) => {
        asked.push(expectsData);
        return "ok";
      },
    });
    await rawGet(proxy, path, { ...headers, "sec-fetch-dest": "empty" });
    assert.deepEqual(asked, [false]);
    // a client that is no browser says nothing about the destination
    const silent = await rawGet(proxy, path, headers);
    assert.ok(silent.body.includes("abap2ui5-runtime-hook"));
  } finally {
    await proxy.stop();
    server.close();
  }
});

test("injectRuntimeHook: a page full of unclosed `<head` is read once", () => {
  const page = "<head ".repeat(50_000);
  const started = Date.now();
  assert.ok(injectRuntimeHook(page).endsWith(page));
  assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
  // no `>` behind any `<head`: the `<html>` in front of it takes the hook
  assert.ok(injectRuntimeHook(`<html>${page}`).startsWith("<html><script>"));
});
