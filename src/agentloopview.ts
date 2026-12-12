import * as vscode from "vscode";
import * as fs from "fs";
import * as path from "path";
import { CONFIG_SECTION } from "./settings";
import { SERVER_DIRS } from "./repolayout";
import { checkoutEnv } from "./mcp";
import { run } from "./childproc";
import { AgentLoopDeps, ENABLE_PUSH_KEY, UnitRun, UnitTestTarget } from "./agentloop";
import { activationRecords, pushForAgent } from "./pushactivate";
import { RUN_TIMEOUT_MS } from "./testexplorer";
import { resultsOfRun } from "./unitresults";
import { resolveUnitRunner, testIncludeFor, unitTestArgs, unitTestCommandLine } from "./unitrunner";
import { Session } from "./session";

/*
 * The plumbing behind `agentloop.ts` (desktop only - the system MCP server
 * is): the workspace folders, the opt-in, the push through `pushactivate.ts`
 * and a unit-test run through the same runner, arguments and report the
 * Testing view uses (`unitrunner.ts`, `childproc.run`, `unitresults.ts`).
 */

const INCLUDE_GLOB = "**/*.clas.testclasses.abap";

/** The test includes a run covers: the class's own, or every one under the
 *  folder the runner walks. Read from the editor where one is open. */
async function includesOf(target: UnitTestTarget, walked: string): Promise<UnitRun["includes"]> {
  const files = target.classFile
    ? [testIncludeFor(target.classFile) ?? target.classFile]
    : (
        await vscode.workspace.findFiles(
          new vscode.RelativePattern(path.resolve(target.cwd, walked), INCLUDE_GLOB),
          "**/node_modules/**"
        )
      ).map((uri) => uri.fsPath);
  const out: UnitRun["includes"] = [];
  for (const file of files) {
    const open = vscode.workspace.textDocuments.find((d) => d.uri.scheme === "file" && d.uri.fsPath === file);
    try {
      out.push({ file, text: open ? open.getText() : await fs.promises.readFile(file, "utf8") });
    } catch {
      // gone since - the runner's verdict is still reported
    }
  }
  return out;
}

async function runUnitTests(target: UnitTestTarget, log: (m: string) => void): Promise<UnitRun> {
  const env = checkoutEnv();
  const home = env.A2UI5_HOME;
  const runner = resolveUnitRunner({
    reposRoot: vscode.workspace.getConfiguration(CONFIG_SECTION).get<string>("mcp.reposRoot", ""),
    serverDirs: SERVER_DIRS,
    exists: (file) => fs.existsSync(file),
  });
  const args = unitTestArgs({
    cwd: target.cwd,
    classFile: target.classFile,
    home,
    json: true,
    exists: (dir) => fs.existsSync(dir),
  });
  log(`agent: (${runner.source}) ${unitTestCommandLine(runner, args, process.platform)} - in ${target.cwd}`);
  const outcome = await run(runner.cmd, [...runner.args, ...args], {
    cwd: target.cwd,
    env: { ...process.env, ...env },
    // npx is npx.cmd on Windows, which only a shell starts
    shell: process.platform === "win32" && runner.cmd === "npx",
    timeoutMs: RUN_TIMEOUT_MS,
  });
  const results = resultsOfRun(outcome, { cmd: runner.cmd, timeoutMs: RUN_TIMEOUT_MS }) ?? [
    { cls: "", testClass: "", method: "", status: "errored" as const, message: "The run was stopped." },
  ];
  // the first argument is the folder the runner walks (unitTestArgs)
  return { results, includes: await includesOf(target, args[0]) };
}

/** The dependencies of the agent's back-channel tools in this window. */
export function agentLoopDeps(session: Session): AgentLoopDeps {
  const log = (m: string) => session.log(m);
  return {
    trusted: () => vscode.workspace.isTrusted,
    // read per call, like the app tools' switch: off stops the next call
    pushEnabled: () =>
      vscode.workspace.getConfiguration(CONFIG_SECTION).get<boolean>(ENABLE_PUSH_KEY, false) === true,
    folders: () =>
      (vscode.workspace.workspaceFolders ?? [])
        .filter((folder) => folder.uri.scheme === "file")
        .map((folder) => ({ name: folder.name, path: folder.uri.fsPath })),
    exists: (file) => fs.existsSync(file),
    relative: (file) => vscode.workspace.asRelativePath(file, true),
    activations: (className) => activationRecords(session, className),
    push: (file) => pushForAgent(session, file),
    runUnitTests: (target) => runUnitTests(target, log),
    log,
  };
}
