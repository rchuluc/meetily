import { expect, test } from 'bun:test';
import { groupMeetingsByTag } from '../src/components/Sidebar/meetingFolders';

test('keeps all meetings visible and groups multi-tagged meetings in each matching folder', () => {
  const meetings = [
    { id: 'one', title: 'Planning' },
    { id: 'two', title: 'Review' },
    { id: 'three', title: 'Catch up' },
  ];
  const groups = groupMeetingsByTag(meetings, ['Acme', 'Design', 'Empty'], [
    { meetingId: 'one', tag: 'Acme' },
    { meetingId: 'one', tag: 'Design' },
    { meetingId: 'two', tag: 'acme' },
    { meetingId: 'deleted', tag: 'Design' },
  ]);

  expect(groups.folders.map(folder => [folder.tag, folder.meetings.map(meeting => meeting.id)])).toEqual([
    ['Acme', ['one', 'two']],
    ['Design', ['one']],
    ['Empty', []],
  ]);
  expect(groups.untagged.map(meeting => meeting.id)).toEqual(['three']);
  expect(meetings.map(meeting => meeting.id)).toEqual(['one', 'two', 'three']);
});
