import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

/*
 * What nobody sees until a Monday run or a release went wrong. The
 * workflows run nowhere but on GitHub, so the parts of them that decide
 * something are held here: as text, and the `report` script of
 * bump-snapshot.yml by running it against a stand-in `gh`.
 */

const WORKFLOWS = path.join(__dirname, "..", ".github", "workflows");
const read = (name: string): string =>
  fs.readFileSync(path.join(WORKFLOWS, name), "utf8").replace(/\r\n/g, "\n");

/** The jobs of a workflow, name -> its lines without the comments. */
function jobsOf(text: string): Map<string, string> {
  const jobs = new Map<string, string>();
  const body = text.slice(text.search(/^jobs:$/m)).split("\n").slice(1);
  let name = "";
  for (const line of body) {
    const head = /^ {2}([\w-]+):\s*$/.exec(line);
    if (head) {
      name = head[1];
      jobs.set(name, "");
    } else if (name && !/^\s*#/.test(line)) {
      jobs.set(name, `${jobs.get(name)}${line}\n`);
    }
  }
  return jobs;
}

/** The shell text of the step whose name starts with `name`. */
function runOf(job: string, name: string): string {
  const step = job.slice(job.indexOf(`- name: ${name}`));
  const block = step.slice(step.indexOf("run: |\n") + "run: |\n".length).split("\n");
  const indent = /^ */.exec(block[0])![0].length;
  const end = block.findIndex((l) => l.trim() !== "" && /^ */.exec(l)![0].length < indent);
  return block.slice(0, end < 0 ? undefined : end).map((l) => l.slice(indent)).join("\n");
}

test("bump: a red gate turns an already open pull request into a draft", () => {
  // `draft: true` counts on creation only (create-pull-request); a bump that
  // was green last week and red this week kept a mergeable pull request
  const pr = jobsOf(read("bump-snapshot.yml")).get("pr")!;
  const claim = runOf(pr, "Work out what this PR can honestly claim");
  assert.deepEqual([...claim.matchAll(/draft=([\w-]+)/g)].map((m) => m[1]), ["false", "always-true"]);
});

test("bump: two runs of one bump never overlap", () => {
  assert.match(
    read("bump-snapshot.yml"),
    /^concurrency:\n {2}group: bump-\$\{\{ inputs\.branch \}\}\n {2}cancel-in-progress: false$/m
  );
});

test("bump: an unchanged copy still reaches the action that closes an obsolete pull request", () => {
  const pr = jobsOf(read("bump-snapshot.yml")).get("pr")!;
  const condition = pr.slice(0, pr.indexOf("runs-on:"));
  assert.match(condition, /outputs\.changed == 'false'/);
  // from main only: the action judges the branch against the ref it runs on
  assert.match(condition, /github\.ref == 'refs\/heads\/main'/);
  // and then there is no patch to fetch or apply
  assert.equal(pr.match(/^ {8}if: needs\.bump\.outputs\.handed-over == 'true'$/gm)?.length, 2);
});

/** Runs the `report` script; answers the `gh` calls that change something. */
function report(env: Record<string, string>, openIssue = ""): string[] {
  const script = runOf(jobsOf(read("bump-snapshot.yml")).get("report")!, "Open, refresh or close");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bump-report-"));
  try {
    const calls = path.join(dir, "calls");
    fs.writeFileSync(calls, "");
    const stub =
      'gh() { if [ "$1 $2" = "issue list" ]; then printf %s "$OPEN_ISSUE"; ' +
      'else printf "%s\\0" "$*" >> "$CALLS"; fi; }\n';
    const run = spawnSync("bash", ["-c", stub + script], {
      encoding: "utf8",
      env: {
        ...process.env,
        TITLE: "t",
        RUN_URL: "https://run",
        WORKFLOW: "Bump x",
        OPEN_ISSUE: openIssue,
        CALLS: calls,
        ...env,
      },
    });
    assert.equal(run.status, 0, run.stderr);
    return fs.readFileSync(calls, "utf8").split("\0").filter(Boolean);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("bump: a run that left no pull request behind is an issue, every other run is not", {
  skip: process.platform === "win32" ? "the workflow runs on Linux" : false,
}, () => {
  const green = { RESULT: "success", HANDED_OVER: "true", PR_RESULT: "success" };
  assert.deepEqual(report(green), []);
  assert.match(report(green, "7")[0], /^issue close 7 /);
  assert.deepEqual(report({ RESULT: "success", HANDED_OVER: "", PR_RESULT: "skipped" }), []);
  // a red gate has its draft
  assert.deepEqual(report({ RESULT: "failure", HANDED_OVER: "true", PR_RESULT: "success" }), []);
  // the regenerate step died
  assert.match(
    report({ RESULT: "failure", HANDED_OVER: "", PR_RESULT: "skipped" })[0],
    /^issue create .*before there was a change/s
  );
  // the pull request could not be opened - after a green gate and a red one
  for (const RESULT of ["success", "failure"]) {
    const failed = { RESULT, HANDED_OVER: "true", PR_RESULT: "failure" };
    assert.match(report(failed)[0], /^issue create .*`BUMP_PR_TOKEN` secret has expired/s);
    assert.match(report(failed, "7")[0], /^issue comment 7 /);
  }
});

test("release: every gate of ci.yml runs in a job the release waits for", () => {
  const release = jobsOf(read("release.yml"));
  const needs = /^ {4}needs: \[(.+)\]$/m.exec(release.get("release")!)![1].split(", ");
  /** What a job runs, as far as it is a gate - `test:coverage` repeats
   *  `npm test` for a table and gates nothing. */
  const gatesOf = (job: string): string[] =>
    [...job.matchAll(/\bnpm (?:test|run [\w:-]+)/g)]
      .map((m) => m[0])
      .filter((command) => command !== "npm run test:coverage");
  for (const [name, job] of jobsOf(read("ci.yml"))) {
    assert.ok(gatesOf(job).length > 0, `the scan reads nothing out of ${name}`);
    assert.ok(needs.includes(name), `the release job does not wait for ${name}`);
    assert.deepEqual(gatesOf(release.get(name) ?? ""), gatesOf(job), name);
  }
});
