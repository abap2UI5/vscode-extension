# Migrating a classic report

*Migrate Classic Report to abap2UI5* (Command Palette, or the context menu
of a `*.prog.abap` in the editor and the Explorer) converts a classic report
into a class of the [abap-cloud-gui](https://github.com/abap2UI5-addons/abap-cloud-gui)
addon, which keeps the programming model of a report: the event blocks as
methods, `write( )`, `alv( )` and `message( )` as calls. The converter is the
addon's own report2UI5 (`tools/report2ui5` in that repository - called
report2cloud, in `tools/report2cloud`, up to the addon's 1.0.0; a checkout of
either shape works), the converter behind the MCP server's `migrate_report`
tool. It is not on npm - and it needs no checkout either: the first time,
the command offers *Install* (or run *Install Report Converter* yourself),
one click that downloads the converter at the abap-cloud-gui commit this
extension release pins, unpacks only the converter's own files from it -
each checked against the size and SHA-256 recorded for it - and every npm
package of its parser, each checked against its lockfile integrity, into
the extension's storage (about 2 MB downloaded, 8 MB on disk). The
pinned commit moves with extension releases, never with the addon's branch.
Nothing is downloaded or run from there in Restricted Mode.

A checkout of your own still wins over the installed copy, in this order:
`abap2ui5.report2cloud.path`, then the `ABAP_CLOUD_GUI_HOME` environment
variable the MCP server reads, then an abap-cloud-gui folder under
`abap2ui5.mcp.reposRoot`, and only then the installed copy. A checkout you
named that does not hold the converter is reported as such - the command
does not quietly use the installed copy instead. A checkout of your own is
made with:

```sh
git clone https://github.com/abap2UI5-addons/abap-cloud-gui
cd abap-cloud-gui && npm ci
```

A checkout without its `npm ci` gets *Run npm ci*. The converter runs with
VS Code's own Node.js.

1. It asks for the class name - the converter's default, `zcl_` + the report
   name, is preselected - and whether to write next to the report or into
   another folder; existing files of that class are only replaced after you
   confirm.
2. The class (`.clas.abap`, `.clas.xml`, the report's local classes as
   `.clas.locals_def/_imp.abap`) and `<class>.migration.md` are written in
   abapGit format, with the report's text pool when its `.prog.xml` lies
   beside it. The class opens with the migration report beside it - the work
   list of TODOs and what the list does not carry over. (The 1.0.0 converter
   also listed the tables and APIs not released on ABAP Cloud; report2UI5
   converts the user interface only and copies the report's logic as it is
   written, so whether that runs on the target system is yours to check.)
3. A statement with no counterpart in a browser app (`CALL SCREEN`, a dynpro
   module, ...) is **refused** - which ones is the converter's decision, and
   report2UI5 refuses fewer than 1.0.0 did (it copies native SQL and batch
   input as written, for example): each one is
   an error in Problems, on the statement in the report, and no class is
   written. *Write Partial Result* writes the draft anyway, the refused
   statements marked in it.
4. When the new class builds a view of its own, *Preview View (No System)*
   and *Check Views* are offered on it. A plain report class draws its screen
   through `z2ui5_cl_cgui_report` and has no view of its own to check.

A namespaced class name (`/ns/cl_x`) is not offered here: the converter does
not turn such a name into abapGit's file names (`#ns#cl_x.clas.abap`) for
the class it writes.
