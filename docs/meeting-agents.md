# Project tags and agent access

Open a saved meeting and choose **Add tag** to select a project or client. To add a new one, type its name and choose **Create**. Changes save immediately. Use the × on a tag to remove it from this meeting; it stays available in the picker for future meetings.

The MCP server also works with the unmodified desktop database, where tag searches return no matches. It uses stdio and opens `meeting_minutes.sqlite` read-only. Meetily can be closed. Tags are filters, not access controls: a configured client can read any saved meeting, and content it requests enters that agent's context.

Open **Settings → MCP** for copyable Codex and Claude Code configurations pointing at this app’s database and bundled server. These require [uv](https://docs.astral.sh/uv/).

Alternatively, run these commands from the repository root to register the source script for your user against the standard installation:

```sh
codex mcp add meetily -- "$(command -v uv)" run --script "$PWD/scripts/meetily_mcp.py"
claude mcp add --scope user meetily -- "$(command -v uv)" run --script "$PWD/scripts/meetily_mcp.py"
```

Keep the script at the registered path. To use another database, set `MEETILY_DATABASE` to its absolute path in the MCP server environment.

In a new Codex or Claude Code session, try: “Find the latest Meetily meeting tagged Acme. Read its transcript and notes, then list decisions with supporting quotes.” The tools are `list_meetings`, `read_transcript`, and `read_notes`. User notes and generated summaries are returned separately; either may be absent.

To disconnect:

```sh
codex mcp remove meetily
claude mcp remove meetily --scope user
```
