# Running an app without a system

*abap2UI5: Select System* offers a built-in profile, **Local (transpiled)**,
next to the configured systems - and F9 offers it when no system is
configured at all. On that profile F9:

1. saves the open ABAP documents of the project and collects every class,
   interface, table and data element of the folder the class lives in -
   `.abapgit.xml`'s `STARTING_FOLDER`, else `src/`, else the project folder
   (a class outside it is built from its own folder);
2. transpiles them against `@abap2ui5/node-runtime` - the release the
   project's `abaplint.jsonc` pins (from 1.145.0 on), else the latest - with
   [mcp-server](https://github.com/abap2UI5/mcp-server)'s npm backend, the
   build `abap2ui5-unit` uses;
3. serves them on `127.0.0.1` and loads `/?app_start=<CLASS>` through the
   extension's auth proxy into the usual preview. UI5 itself comes from
   `sdk.openui5.org`.

The build log is in the **abap2UI5 Local Backend** output. The first start
installs the runtime (about 60 MB, into the extension's global storage) and
fetches open-abap-core with `git`, so it needs Node.js 22, npm, git and the
network and takes a minute; a rebuild takes seconds. A **save** of an object
in the built folder (unless `abap2ui5.reloadOn` is `never`) and
**Ctrl+F3** rebuild, restart and reload - there is no activation, the file on
disk is the version. F9 with nothing changed only reloads.

The program is mcp-server, pinned to one exact version
(`localBackend.mcpServer` in the extension's `package.json`): a checkout
under `abap2ui5.mcp.reposRoot` when there is one, else
`npx --yes -p @abap2ui5/mcp-server@<version>`, which npm caches after the
first run. mcp-server has no `serve` command yet, so the extension ships a
small launcher (`dist/localbackend-host.mjs`) that calls its build and host
functions.

What to know:

- **It runs the repository's code** - transpiled, on your machine. It is
  never started in Restricted Mode, and it stops with the window, when
  another system is selected and when it is rebuilt.
- **Nothing is reachable from outside.** The server listens on `127.0.0.1`
  only, refuses a request not addressed to loopback, and answers 404 to
  every request without a random per-start token that only the auth proxy
  holds; the preview talks to the proxy alone. With `openMode` `external`
  the app opens in the tab instead - a browser could not reach it.
- **Only what the folder holds exists.** A class that reads a database
  table the folder does not define, or calls a class it does not contain,
  fails in the transpiled runtime - as it would in `abap2ui5-unit`.
- **`<class>.mock.json` is not applied.** The backend has no way yet to
  preset an app's attributes before its first `main( )`; the app starts with
  what its own code initialises, and the output says so when a mock file is
  there.
- No ADT behind it: *Check System Connection*, *Run an App from the System*
  and the agent app tools do not work on this profile.
- Desktop only.

## Debugging an app without a system

*abap2UI5: Debug App (No System)* (or F5 with the launch configuration
"Debug App (No System)", debugger type `abap2ui5-local`) starts the app in
the active editor on the **Local (transpiled)** backend with a debugger:

- set a breakpoint with a click left of the line number - in an app class
  **F9** runs the app instead of toggling one;
- breakpoints in the `.abap` files of the built folder - the class and its
  local-class include - with a condition if wanted (`lv_x = 5`,
  `lv_a > lv_b`, `lv_x IS INITIAL`). A breakpoint on a comment, a `DATA` or
  an `ELSE` moves to the next statement of the method, as SAP's does;
- *Continue*, *Step Over*, *Step Into*, *Step Out* and *Pause*; the call
  stack; per frame its locals and parameters, `me`'s attributes (a static
  method: the class's static attributes) and the system fields. Structures,
  tables (in blocks of 50 rows), objects and references open in the
  Variables view, and a value can be changed there;
- watches and hovers - a variable path (`ls_s-comp`, `lt_t[ 2 ]-field`,
  `me->attr`, `zcl_x=>attr`, `sy-subrc`), never an expression: nothing typed
  is run as code;
- the exception filter **RAISE EXCEPTION** stops where your code raises
  one, and `BREAK-POINT` stops too.

It is the [browser playground](https://github.com/abap2UI5/browser-playground)'s
debugger, run in the local backend: the build installs `@abaplint/core`
next to the runtime once (for abaplint's statements), and each of your
transpiled classes is served with a hook in front of every statement -
on disk the build stays as the transpiler wrote it. A plain F9 reuses a
host started for debugging; a save rebuilds and keeps the breakpoints.

Limits, enforced:

- **Only the workspace's own classes are stepped** - the classes of the
  built folder. abap2UI5 and the standard library are not instrumented:
  *Step Into* a framework call steps over it, the stack shows your frames
  above one line for the framework, and a breakpoint in a file outside the
  build stays unverified.
- **Never a real system.** There is no attach and no configuration that
  names a system; the debugger exists only for the local profile.
- **Desktop only**, and not in Restricted Mode (the local backend is not).
- While stopped, the proxy keeps the roundtrip open; the app's own frontend
  gives up a roundtrip after its request timeout (ten minutes in current
  abap2UI5 releases) and shows "No backend response". The app's roundtrips
  are handled one at a time while the debugger is on.
- A runtime error (a division by zero raised by the runtime, not a `RAISE`)
  is not stopped at; it ends the roundtrip with its dump, as before.
