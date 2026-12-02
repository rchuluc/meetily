import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

interface McpSetup {
  server_name: string;
  uv: string;
  script: string;
  database: string;
}

export function McpSettings() {
  const [setup, setSetup] = useState<McpSetup>();
  const [error, setError] = useState('');

  useEffect(() => {
    invoke<McpSetup>('get_mcp_setup').then(setSetup).catch(reason => setError(String(reason)));
  }, []);

  const args = ['run', '--script', setup?.script];
  const configs = setup ? [
    {
      client: 'Codex',
      instructions: 'Add this entry to ~/.codex/config.toml.',
      text: [
        `[mcp_servers.${setup.server_name}]`,
        `command = ${JSON.stringify(setup.uv)}`,
        `args = ${JSON.stringify(args)}`,
        `[mcp_servers.${setup.server_name}.env]`,
        `MEETILY_DATABASE = ${JSON.stringify(setup.database)}`,
      ].join('\n'),
    },
    {
      client: 'Claude Code',
      instructions: 'Merge this server into .mcp.json in the project where you want to use it. These paths are specific to this computer.',
      text: JSON.stringify({ mcpServers: {
        [setup.server_name]: { type: 'stdio', command: setup.uv, args, env: { MEETILY_DATABASE: setup.database } },
      } }, null, 2),
    },
  ] : [];

  return (
    <section className="space-y-5 rounded-lg border bg-background p-6">
      <div>
        <h2 className="text-lg font-semibold">MCP agent access</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Connect an agent to this Meetily database. The server runs locally over stdio, even when Meetily is closed.
          Access is read-only across all meetings. Content the agent reads enters its context.
        </p>
      </div>
      <dl className="grid gap-1 text-sm sm:grid-cols-[auto_1fr] sm:gap-x-4">
        <dt><code>list_meetings</code></dt><dd>List meetings newest first, optionally filtered by project or client tag.</dd>
        <dt><code>read_transcript</code></dt><dd>Read transcript segments in order, one page at a time.</dd>
        <dt><code>read_notes</code></dt><dd>Read saved notes and the generated summary, when available.</dd>
      </dl>
      {setup ? (
        <div className="space-y-3">
          <h3 className="font-medium">Client configuration</h3>
          <p className="text-sm">Install uv, then configure your client below and start a new agent session.
            If an entry with the same name already exists, update it instead of adding a duplicate.</p>
          <Tabs defaultValue="Codex">
            <TabsList aria-label="MCP client">
              {configs.map(({ client }) => <TabsTrigger key={client} value={client}>{client}</TabsTrigger>)}
            </TabsList>
            {configs.map(({ client, instructions, text }) => (
              <TabsContent key={client} value={client} className="space-y-3">
                <p className="text-sm">{instructions}</p>
                <pre className="overflow-x-auto rounded-md bg-muted p-3 text-xs"><code>{text}</code></pre>
                <Button variant="outline" size="sm" onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(text);
                    toast.success('Configuration copied');
                  } catch {
                    toast.error('Select and copy the configuration manually.');
                  }
                }}><Copy aria-hidden="true" /> Copy configuration</Button>
              </TabsContent>
            ))}
          </Tabs>
          <p className="text-sm text-muted-foreground">Try asking: “What decisions were made in my latest meeting?”</p>
        </div>
      ) : <p role="status" className="text-sm">{error || 'Loading local configuration…'}</p>}
    </section>
  );
}
