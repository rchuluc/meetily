import { useEffect, useState, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import type { TranscriptSegmentData } from '@/types';

interface Speaker {
  id: number;
  number: number;
  name: string | null;
  attribution: 'unknown' | 'confirmed' | 'voice_match';
  can_remember: boolean;
}
interface Review {
  speakers: Speaker[];
  profiles: string[];
  labels: Record<string, number>;
  mixed: Record<string, number[]>;
  fragments: Record<string, {id: string; start: number; end: number; text: string; speaker_id: number | null; estimated: boolean}[]>;
}

function label(speaker: Speaker) {
  const name = speaker.name || `Speaker ${speaker.number}`;
  return speaker.attribution === 'voice_match' ? `${name} (voice match)` : name;
}

function SpeakerRow({ speaker, meetingId, busy, onSave }: {
  speaker: Speaker; meetingId: string; busy: boolean;
  onSave: (name: string, remember: boolean) => Promise<boolean>;
}) {
  const [name, setName] = useState(speaker.name || '');
  const [remember, setRemember] = useState(false);
  const [clip, setClip] = useState('');
  const [clipError, setClipError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    let url = '';
    setClip('');
    setClipError('');
    invoke<ArrayBuffer | number[]>('speaker_sample', { meetingId, speakerId: speaker.id }).then(bytes => {
      if (!active) return;
      const payload = Array.isArray(bytes) ? Uint8Array.from(bytes) : bytes;
      url = URL.createObjectURL(new Blob([payload], { type: 'audio/mpeg' }));
      setClip(url);
    }).catch(error => { if (active) setClipError(String(error)); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [meetingId, speaker.id, attempt]);
  return <form className="flex flex-wrap items-center gap-2 py-1" onSubmit={async e => {
    e.preventDefault();
    if (await onSave(name.trim(), remember)) setRemember(false);
  }}>
    <span>Speaker {speaker.number}{speaker.attribution === 'voice_match' && ' · Voice match'}</span>
    {clipError ? <div role="alert">{clipError} <Button size="sm" type="button"
      onClick={() => setAttempt(n => n + 1)}>Retry</Button></div> : clip ?
      <audio controls preload="metadata" aria-label={`Listen to Speaker ${speaker.number}`} src={clip}
        onError={() => setClipError('Could not decode this speaker preview.')} /> : <span>Loading preview…</span>}
    <Input className="w-auto" list="known-voices" maxLength={100}
      aria-label={`Name for speaker ${speaker.number}`} placeholder="Speaker name" value={name}
      onChange={e => setName(e.target.value)} />
    <div className="flex items-center gap-2">
      <Switch id={`remember-speaker-${speaker.id}`} disabled={!speaker.can_remember || busy}
        checked={remember} onCheckedChange={setRemember} />
      <Label htmlFor={`remember-speaker-${speaker.id}`}>Remember voice</Label>
    </div>
    <Button size="sm" disabled={busy || !name.trim()}>Confirm</Button>
  </form>;
}

export function SpeakerReview({ meetingId, transcriptRevision, segments, children }: {
  meetingId: string; transcriptRevision?: string; segments: TranscriptSegmentData[];
  children: (segments: TranscriptSegmentData[], renderLabel?: (id: string) => ReactNode) => ReactNode;
}) {
  const [review, setReview] = useState<Review>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    let active = true;
    const refresh = () => invoke<Review>('speaker_review', { meetingId }).then(value => {
      if (active) setReview(value);
    }).catch(reason => { if (active) setError(String(reason)); });
    const unlisten = listen<{meetingId: string; stage: string}>('speaker-analysis-status', ({payload}) => {
      if (active && payload.meetingId === meetingId && ['complete', 'failed'].includes(payload.stage)) void refresh();
    });
    void unlisten.then(() => { if (active) void refresh(); });
    return () => { active = false; void unlisten.then(stop => stop()); };
  }, [meetingId, transcriptRevision]);

  async function change(command: string, args: Record<string, unknown>) {
    setBusy(true);
    setError('');
    try {
      const result = await invoke(command, { meetingId, ...args });
      if (command === 'analyze_speakers') await invoke('split_speaker_turns', { meetingId });
      if (command === 'split_speaker_turns') toast.info(`Speaker assignments updated (${result}).`);
      setReview(await invoke<Review>('speaker_review', { meetingId }));
      return true;
    } catch (reason) { setError(String(reason)); setReview(await invoke<Review>('speaker_review', { meetingId })); return false; }
    finally { setBusy(false); }
  }
  const labels = { ...review?.labels };
  const display = segments.flatMap(segment => {
    const parts = review?.fragments[segment.id];
    if (!parts?.length) return [segment];
    return parts.map(part => {
      if (part.speaker_id !== null) labels[part.id] = part.speaker_id;
      return {id: part.id, timestamp: part.start, endTime: part.end, text: part.text};
    });
  });
  function renderLabel(id: string) {
    if (!review) return null;
    const speaker = review.speakers.find(item => item.id === labels[id]);
    const participants = review.speakers.filter(item => review.mixed[id]?.includes(item.id));
    const caption = participants.length ? `Multiple voices: ${participants.map(label).join(' + ')}` : 'Unattributed';
    if (!editing) return <small>{speaker ? label(speaker) : caption}</small>;
    return <Select disabled={busy} value={speaker ? String(speaker.id) : undefined}
      onValueChange={value => void change('correct_speaker', { transcriptId: id, speakerId: Number(value) })}>
      <SelectTrigger aria-label="Assign speaker for this segment" className="w-auto min-w-36">
        <SelectValue placeholder={caption} />
      </SelectTrigger>
      <SelectContent><SelectGroup>
        {review.speakers.map(item => <SelectItem key={item.id} value={String(item.id)}>{label(item)}</SelectItem>)}
      </SelectGroup></SelectContent>
    </Select>;
  }
  return <>
    <details className="max-h-[40vh] overflow-y-auto border-b px-4 py-2 text-sm"
      onToggle={e => { if (e.target === e.currentTarget) setExpanded(e.currentTarget.open); }}>
      <summary className="cursor-pointer font-medium">Speakers{review?.speakers.length ? ` (${review.speakers.length})` : ''}</summary>
      {review && (review.speakers.length ? <>
        <p className="my-2 text-muted-foreground">Listen and confirm a name for this meeting. Remember voice saves or replaces a local profile for future calls.</p>
        {display.some(row => !labels[row.id]) &&
          <Button size="sm" disabled={busy} onClick={() => void change('split_speaker_turns', {})}>
            {busy ? 'Working…' : 'Complete speaker assignments'}
          </Button>}
        <datalist id="known-voices">{review.profiles.map(name => <option key={name} value={name} />)}</datalist>
        {expanded && review.speakers.map(s => <SpeakerRow key={`${s.id}:${s.name}`} speaker={s} busy={busy} meetingId={meetingId}
          onSave={(name, remember) => change('name_speaker', { speakerId: s.id, name, remember })} />)}
        <div className="my-2 flex items-center gap-2">
          <Switch id="edit-speaker-assignments" checked={editing} onCheckedChange={setEditing} />
          <Label htmlFor="edit-speaker-assignments">Edit individual transcript assignments</Label>
        </div>
        {resetting ? <div>
          <p>Clear this meeting’s labels and corrections? Your transcript and remembered voices will be kept.</p>
          <Button size="sm" variant="outline" disabled={busy} onClick={async () => {
            if (await change('reset_meeting_speakers', {})) setResetting(false);
          }}>Clear labels</Button>
          <Button size="sm" variant="ghost" onClick={() => setResetting(false)}>Cancel</Button>
        </div> : <Button size="sm" variant="ghost" disabled={busy} onClick={() => setResetting(true)}>Reset analysis</Button>}
      </> : <div className="my-2 space-y-2">
        <p>Analyze the saved recording on this device. The first run needs uv and downloads two models (about 34 MB). No audio is uploaded.</p>
        <Button size="sm" disabled={busy} onClick={() => void change('analyze_speakers', {})}>
          {busy ? 'Analyzing…' : 'Analyze speakers'}
        </Button>
      </div>)}
      {review && review.profiles.length > 0 && <details className="my-2">
        <summary>Saved voice profiles</summary>
        {review.profiles.map(name => <Button key={name} size="sm" variant="ghost" disabled={busy}
          onClick={() => void change('forget_voice', { name })}>Forget {name}</Button>)}
      </details>}
      {error && <p role="alert">{error}</p>}
    </details>
    {children(display, review?.speakers.length ? renderLabel : undefined)}
  </>;
}
