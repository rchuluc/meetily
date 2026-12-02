import type { CurrentMeeting } from './SidebarProvider';

export interface MeetingTagAssignment {
  meetingId: string;
  tag: string;
}

export function groupMeetingsByTag(
  meetings: CurrentMeeting[],
  tags: string[],
  assignments: MeetingTagAssignment[],
) {
  const byMeeting = new Map<string, string[]>();
  for (const { meetingId, tag } of assignments) {
    byMeeting.set(meetingId, [...(byMeeting.get(meetingId) ?? []), tag]);
  }

  return {
    untagged: meetings.filter(meeting => !byMeeting.get(meeting.id)?.length),
    folders: tags.map(tag => ({
      tag,
      meetings: meetings.filter(meeting =>
        byMeeting.get(meeting.id)?.some(value => value.toLowerCase() === tag.toLowerCase()),
      ),
    })),
    byMeeting,
  };
}
