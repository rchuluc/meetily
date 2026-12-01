import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

export function MeetingTags({ meetingId }: { meetingId: string }) {
  const [tags, setTags] = useState<string[] | null>(null);
  const [catalog, setCatalog] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([
      invoke<string[]>('get_meeting_tags', { meetingId }),
      invoke<string[]>('list_meeting_tags'),
    ]).then(([selected, available]) => {
      if (active) {
        setTags(selected);
        setCatalog(available);
      }
    }).catch(() => { if (active) toast.error('Could not load meeting tags'); });
    return () => { active = false; };
  }, [meetingId]);

  const name = query.trim();
  const search = name.toLowerCase();
  const selected = new Set(tags?.map(tag => tag.toLowerCase()));
  const options = catalog.filter(tag => !selected.has(tag.toLowerCase()) && tag.toLowerCase().includes(search));
  const validName = !name.includes(',') && Array.from(name).length <= 80;
  const canCreate = name !== '' && validName && !catalog.some(tag => tag.toLowerCase() === search);

  async function save(next: string[]) {
    if (saving) return;
    setSaving(true);
    try {
      const saved = await invoke<string[]>('set_meeting_tags', { meetingId, tags: next });
      setTags(saved);
      setCatalog(previous => Array.from(new Set([...previous, ...saved])).sort((a, b) => a.localeCompare(b)));
      setOpen(false);
      setQuery('');
    } catch (error) {
      toast.error(String(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2 border-b bg-background px-4 py-2 text-sm">
      <span>Tags</span>
      {tags?.map(tag => (
        <Button key={tag} size="sm" variant="secondary" aria-label={`Remove ${tag}`}
          disabled={saving} onClick={() => save(tags.filter(item => item !== tag))}>
          {tag}<X aria-hidden="true" />
        </Button>
      ))}
      <Popover open={open} onOpenChange={next => { setOpen(next); setQuery(''); }}>
        <PopoverTrigger asChild>
          <Button size="sm" variant="outline" aria-expanded={open}
            disabled={tags === null || saving || tags.length >= 32}>
            <Plus aria-hidden="true" /> Add tag
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="p-0">
          <Command shouldFilter={false} label="Meeting tags">
            <CommandInput placeholder="Find or create a tag…" value={query} onValueChange={setQuery} />
            <CommandList>
              <CommandEmpty>
                {!validName ? 'Use up to 80 characters without commas.' :
                  selected.has(search) ? 'Already on this meeting.' : 'Type a name to create a tag.'}
              </CommandEmpty>
              <CommandGroup>
                {options.map(tag => (
                  <CommandItem key={tag} value={`existing:${tag}`} disabled={saving}
                    onSelect={() => save([...(tags ?? []), tag])}>{tag}</CommandItem>
                ))}
                {canCreate && (
                  <CommandItem value={`new:${name}`} disabled={saving}
                    onSelect={() => save([...(tags ?? []), name])}>
                    <Plus aria-hidden="true" /> Create “{name}”
                  </CommandItem>
                )}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
