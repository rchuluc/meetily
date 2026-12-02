import { afterAll, expect, mock, test } from 'bun:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { PropsWithChildren } from 'react';

const core = { ...await import('@tauri-apps/api/core') };
const popover = { ...await import('../src/components/ui/popover') };
const command = { ...await import('../src/components/ui/command') };
const invoke = mock(async (cmd: string, args?: { tags?: string[] }) => {
  if (cmd === 'get_meeting_tags') return ['Existing'];
  if (cmd === 'list_meeting_tags') return ['Acme', 'Existing'];
  return args?.tags;
});
mock.module('@tauri-apps/api/core', () => ({ ...core, invoke }));

// Exercise the meeting picker logic without requiring a portal or DOM layout.
const container = ({ children }: PropsWithChildren) => <>{children}</>;
mock.module('../src/components/ui/popover', () => ({
  ...popover, Popover: container, PopoverTrigger: container, PopoverContent: container,
}));
mock.module('../src/components/ui/command', () => ({
  ...command, Command: container, CommandList: container, CommandGroup: container,
  CommandEmpty: container, CommandInput: 'input', CommandItem: 'option',
}));
afterAll(() => {
  mock.module('@tauri-apps/api/core', () => core);
  mock.module('../src/components/ui/popover', () => popover);
  mock.module('../src/components/ui/command', () => command);
});

const { MeetingTags } = await import('../src/components/MeetingDetails/MeetingTags');

test('selects a saved project without typing, creates a new one, and offers it again after removal', async () => {
  let view!: ReactTestRenderer;
  await act(async () => { view = create(<MeetingTags meetingId="meeting-a" />); });
  try {
    const options = () => view.root.findAllByType('option');
    const search = (query: string) => act(() => view.root.findByType('input').props.onValueChange(query));
    expect(options().map(item => item.props.value)).toEqual(['existing:Acme']);
    search(' aCme ');
    expect(options().map(item => item.props.value)).toEqual(['existing:Acme']);
    await act(async () => options()[0].props.onSelect());
    expect(invoke).toHaveBeenLastCalledWith('set_meeting_tags', { meetingId: 'meeting-a', tags: ['Existing', 'Acme'] });
    search(' Website ');
    expect(options()[0].props.value).toBe('new:Website');
    await act(async () => options()[0].props.onSelect());
    await act(async () => view.root.findByProps({ 'aria-label': 'Remove Website' }).props.onClick());
    expect(options().map(item => item.props.value)).toEqual(['existing:Website']);
  } finally {
    act(() => view.unmount());
  }
});
