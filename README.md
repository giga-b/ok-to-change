<table>
<tr>
<td align="center"><a href="https://github.com/giga-b/ok-to-change"><img src="docs/brand/ok-to-change.svg" width="380" alt="Ok to Change"></a><br><b>You are here</b></td>
<td align="center"><a href="https://github.com/giga-b/ok-to-change-events"><img src="docs/brand/ok-to-change-events.svg" width="380" alt="Ok to Change Events"></a><br><a href="https://github.com/giga-b/ok-to-change-events"><b>Open the Ok to Change Events code →</b></a></td>
</tr>
</table>

> [!NOTE]
> **Two Codegeist 2026 entries, two repos.** [Ok to Change](https://devpost.com/software/ok-to-change) is the app for any Jira team. [Ok to Change Events](https://devpost.com/software/ok-to-change-events) is its version for event teams. The Events entry's "Try it out" link points here by mistake. Its code is at [giga-b/ok-to-change-events](https://github.com/giga-b/ok-to-change-events).

# Ok to Change

A Jira app that holds a change to a watched ticket detail, such as a guest count or a date, until the teams that the rules name confirm it.

## Get started

A Jira admin opens **Get started** from Settings, Apps, where the sidebar lists **Get started with Ok to Change**, or from the **Open Get started** link on the project page. It offers three ways to start: **Set it up with AI** (Rovo asks one thing at a time, or takes it all in one message, and saves once at the end), **Walk me through it** (five steps in one column: project, details, teams, rules, then try it on a real ticket) or **Try it with sample data** (a separate demo project, "Ok to Change demo", made as you after you press Create, with a template and sample tickets; your real projects stay untouched). Sample tickets go only in that demo project. The checklist ticks itself off every few seconds while Rovo works in the side panel.

## Connect an AI tool (MCP)

Ok to Change shares all 19 of its chat tools through Atlassian's MCP server, so Rovo Studio agents and outside AI tools such as Claude can use them. Rules for those agents are in [skill.md](skill.md).

Each tool runs as the person who signed in, with that person's own Jira rights. If the app cannot tell who is asking, the tool refuses and changes nothing.

Steps marked **(not confirmed)** are not in Atlassian's docs. Check them on screen.

### Do this first: turn the tools on (site or org admin)

Outside tools are off until an admin turns them on. This is set per site.

1. Open **Atlassian Administration** (admin.atlassian.com).
2. Go to **Apps**, then **Sites**, then pick your site, then **Connected apps**.
3. Pick **Ok to Change** in the list and open its app details.
4. Under **Tools**, turn on the tools you want outside AI tools to use.

Rovo must be on for the site.

### Connect Claude Code

1. In a terminal, type:
   `claude mcp add --transport http ok-to-change https://mcp.atlassian.com/forge/2d05e321-340d-43d1-a169-10a1584f072a`
2. Start Claude Code and type `/mcp`, then pick **ok-to-change** to connect.
3. A browser window opens. Pick the Jira site where Ok to Change is installed, sign in, and approve access.
4. Back in Claude Code, the Ok to Change tools are listed. Ask, for example: "What is waiting for me in EVT?"

### Connect Claude (desktop or web) or ChatGPT **(not confirmed)**

Atlassian's docs say any MCP client that can add a remote MCP server works, but they give steps only for Claude Code.

1. In the app's settings for connectors or MCP servers, add a remote server with the address
   `https://mcp.atlassian.com/forge/2d05e321-340d-43d1-a169-10a1584f072a` **(not confirmed)**.
2. Sign in when the Atlassian screen opens, pick your site, and approve access.

### Use the tools in a Rovo Studio agent

1. In Jira, select **Ask Rovo** on the top menu.
2. Open the agent selector and choose **Create agent**, then **skip to manual step**.
3. Under **Tools**, choose **Add tools**. In **Connected apps**, pick **Ok to Change**, pick the tools, and choose **Add**.
4. Name the agent and choose **Publish**.

The Ok to Change agent that comes with the app already has every tool. It does not need these steps.

### Before you rely on it

- MCP tools for outside AI tools are in Preview at Atlassian, so details may change.
- Inside Rovo, a confirm box appears before each write. Atlassian's docs do not say whether outside tools show one **(not confirmed)**. So [skill.md](skill.md) tells agents to run the check tool first, stop on ⛔, and get a yes in the chat before every write.
