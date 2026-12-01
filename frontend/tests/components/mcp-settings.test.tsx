import { afterAll, expect, mock, test } from 'bun:test';
import type { PropsWithChildren } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

const core = { ...await import('@tauri-apps/api/core') };
const tabs = { ...await import('../../src/components/ui/tabs') };
const setup = {
  server_name: 'meetily-dev',
  uv: 'C:\\Program Files\\uv\\uv.exe',
  script: 'C:\\Meetily Dev\\mcp\\meetily_mcp.py',
  database: 'C:\\Sample Data\\meeting_minutes.sqlite',
};
mock.module('@tauri-apps/api/core', () => ({ ...core, invoke: async () => setup }));
const container = ({ children }: PropsWithChildren) => <>{children}</>;
mock.module('../../src/components/ui/tabs', () => ({
  Tabs: container, TabsList: container, TabsTrigger: container, TabsContent: container,
}));
afterAll(() => {
  mock.module('@tauri-apps/api/core', () => core);
  mock.module('../../src/components/ui/tabs', () => tabs);
});

const { McpSettings } = await import('../../src/components/McpSettings');

test('copy buttons produce parseable client configs pointing to this build and database', async () => {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const copied: string[] = [];
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { writeText: async (text: string) => { copied.push(text); } },
  });
  let view: ReactTestRenderer | undefined;
  try {
    await act(async () => { view = create(<McpSettings />); });
    for (const button of view!.root.findAllByType('button')) {
      await act(async () => button.props.onClick());
    }
    expect(copied).toHaveLength(2);
    const expected = {
      command: setup.uv,
      args: ['run', '--script', setup.script],
      env: { MEETILY_DATABASE: setup.database },
    };
    expect(Bun.TOML.parse(copied[0])).toEqual({ mcp_servers: { 'meetily-dev': expected } });
    expect(JSON.parse(copied[1])).toEqual({ mcpServers: { 'meetily-dev': { ...expected, type: 'stdio' } } });
  } finally {
    act(() => view?.unmount());
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
  }
});
