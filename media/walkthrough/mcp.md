# Give your AI agent the abap2UI5 dev loop

The extension offers the [abap2UI5 MCP server](https://github.com/abap2UI5/mcp-server)
to every MCP client in the window — GitHub Copilot agent mode, Claude Code,
or any other extension speaking MCP. The server gives an agent the full
abap2UI5 development loop **without an SAP system**: capability queries,
static view validation, deploy into a local sandbox, build, and a headless
run that returns errors *and a screenshot*.

There is nothing to set up: the server is listed in `MCP: List Servers` as
**abap2UI5** and is started with `npx`, so Node.js has to be installed.
*"abap2UI5: Show MCP Status"* shows the command in use, and
`abap2ui5.mcp.enabled: false` removes the server. If you have checkouts of
`abap2UI5`, `samples-controls` and the other repositories in one folder,
point `abap2ui5.mcp.reposRoot` at it and the server works with those.

Next to it is **abap2UI5 System**, which the extension hosts itself: your
configured systems, a class search on the active one, a screenshot of an app
running there. It can only operate an app or push a class after you allow it
(`abap2ui5.agent.enableAppTools`, `abap2ui5.agent.enablePush`).

**Using Claude Code?** The abap2UI5 plugin is the alternative there: it
installs the same server together with the four abap2UI5 agent skills
(`build-an-app`, `view-chain-layout`, `abap-check`, `ui5-check`):

```
/plugin marketplace add abap2UI5/abap2UI5
/plugin install abap2ui5@abap2ui5
```

The server alone, outside VS Code:
`claude mcp add abap2ui5 -- npx --yes -p @abap2ui5/mcp-server abap2ui5-mcp`.
From 1.0 on, the server is also listed in the official MCP Registry as
`io.github.abap2UI5/mcp-server`. The setup for every client is on the
[AI page](https://abap2ui5.github.io/docs/get_started/ai.html) of the
documentation.
