'use client';

import { DEFAULT_WHISPER_MODEL } from '@/constants/modelDefaults';
import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { ChevronDown, ChevronRight, File, Folder, FolderOpen, FolderPlus, Settings, ChevronLeftCircle, ChevronRightCircle, Home, Trash2, Mic, Square, Plus, Pencil, NotebookPen, SearchIcon, X, Upload, RefreshCw, MoreHorizontal, Tag } from 'lucide-react';
import { useRouter, usePathname } from 'next/navigation';
import { useSidebar } from './SidebarProvider';
import type { CurrentMeeting } from '@/components/Sidebar/SidebarProvider';
import { ConfirmationModal } from '../ConfirmationModel/confirmation-modal';
import { ModelConfig } from '@/components/ModelSettingsModal';
import { SettingTabs } from '../SettingTabs';
import { TranscriptModelProps } from '@/components/TranscriptSettings';
import Analytics from '@/lib/analytics';
import { invoke } from '@tauri-apps/api/core';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { toast } from 'sonner';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { useImportDialog } from '@/contexts/ImportDialogContext';
import { useConfig } from '@/contexts/ConfigContext';

import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from "@/components/ui/dialog"
import { VisuallyHidden } from "@/components/ui/visually-hidden"

import { MessageToast } from '../MessageToast';
import { ComplianceNotification } from '../ComplianceNotification';
import { Input } from '../ui/input';
import { Button } from '../ui/button';
import { Label } from '../ui/label';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '../ui/input-group';
import { ThemeToggle } from '../ThemeToggle';
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '../ui/dropdown-menu';
import { groupMeetingsByTag, type MeetingTagAssignment } from './meetingFolders';

interface SidebarItem {
  id: string;
  title: string;
  type: 'folder' | 'file';
  children?: SidebarItem[];
}

const Sidebar: React.FC = () => {
  const router = useRouter();
  const pathname = usePathname();
  const {
    currentMeeting,
    setCurrentMeeting,
    sidebarItems,
    isCollapsed,
    toggleCollapse,
    handleRecordingToggle,
    searchTranscripts,
    searchResults,
    isSearching,
    meetings,
    setMeetings,
    refetchMeetings,
    serverAddress
  } = useSidebar();

  // Get recording state from RecordingStateContext (single source of truth)
  const { isRecording } = useRecordingState();
  const { openImportDialog } = useImportDialog();
  const { betaFeatures } = useConfig();
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set(['meetings']));
  const [folderTags, setFolderTags] = useState<string[] | null>(null);
  const [folderLoadFailed, setFolderLoadFailed] = useState(false);
  const [tagAssignments, setTagAssignments] = useState<MeetingTagAssignment[]>([]);
  const [folderEditor, setFolderEditor] = useState<{ previous?: string; value: string } | null>(null);
  const [folderToDelete, setFolderToDelete] = useState<string | null>(null);
  const [folderBusy, setFolderBusy] = useState(false);
  const [updatingMeetingId, setUpdatingMeetingId] = useState<string | null>(null);
  const folderRequest = React.useRef(0);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showModelSettings, setShowModelSettings] = useState(false);
  const [modelConfig, setModelConfig] = useState<ModelConfig>({
    provider: 'ollama',
    model: '',
    whisperModel: '',
    apiKey: null,
    ollamaEndpoint: null
  });
  const [transcriptModelConfig, setTranscriptModelConfig] = useState<TranscriptModelProps>({
    provider: 'localWhisper',
    model: DEFAULT_WHISPER_MODEL,
  });
  const [settingsSaveSuccess, setSettingsSaveSuccess] = useState<boolean | null>(null);

  // State for edit modal
  const [editModalState, setEditModalState] = useState<{ isOpen: boolean; meetingId: string | null; currentTitle: string }>({
    isOpen: false,
    meetingId: null,
    currentTitle: ''
  });
  const [editingTitle, setEditingTitle] = useState<string>('');

  const refreshFolders = useCallback(async () => {
    const request = ++folderRequest.current;
    try {
      const [tags, assignments] = await Promise.all([
        invoke<string[]>('list_meeting_tags'),
        invoke<MeetingTagAssignment[]>('list_meeting_tag_assignments'),
      ]);
      if (request !== folderRequest.current) return;
      setFolderTags(tags);
      setTagAssignments(assignments);
      setFolderLoadFailed(false);
    } catch (error) {
      if (request !== folderRequest.current) return;
      setFolderTags(null);
      setFolderLoadFailed(true);
      toast.error('Could not load meeting folders', { description: String(error) });
    }
  }, []);

  useEffect(() => {
    void refreshFolders();
    window.addEventListener('meeting-tags-updated', refreshFolders);
    return () => {
      folderRequest.current++;
      window.removeEventListener('meeting-tags-updated', refreshFolders);
    };
  }, [refreshFolders]);

  const groups = useMemo(
    () => groupMeetingsByTag(meetings, folderTags ?? [], tagAssignments),
    [meetings, folderTags, tagAssignments],
  );

  const saveFolder = async () => {
    if (!folderEditor || folderBusy) return;
    const name = folderEditor.value.trim();
    if (!name || Array.from(name).length > 80 || name.includes(',')) {
      toast.error('Use a folder name of 1–80 characters without commas.');
      return;
    }
    if (folderEditor.previous === name) {
      setFolderEditor(null);
      return;
    }
    setFolderBusy(true);
    try {
      if (folderEditor.previous) {
        await invoke('rename_meeting_tag', { oldName: folderEditor.previous, newName: name });
        setExpandedFolders(previous => {
          const next = new Set(previous);
          if (next.delete(`tag:${folderEditor.previous}`)) next.add(`tag:${name}`);
          return next;
        });
      } else {
        await invoke('create_meeting_tag', { name });
        setExpandedFolders(previous => new Set(previous).add(`tag:${name}`));
      }
      setFolderEditor(null);
      window.dispatchEvent(new Event('meeting-tags-updated'));
    } catch (error) {
      toast.error(String(error));
    } finally {
      setFolderBusy(false);
    }
  };

  const deleteFolder = async () => {
    if (!folderToDelete) return;
    setFolderBusy(true);
    try {
      await invoke('delete_meeting_tag', { name: folderToDelete });
      setFolderToDelete(null);
      window.dispatchEvent(new Event('meeting-tags-updated'));
    } catch (error) {
      toast.error(String(error));
    } finally {
      setFolderBusy(false);
    }
  };

  const setFolderMembership = async (meetingId: string, tag: string, checked: boolean) => {
    if (updatingMeetingId) return;
    const existing = groups.byMeeting.get(meetingId) ?? [];
    const next = checked ? [...existing, tag] : existing.filter(value => value.toLowerCase() !== tag.toLowerCase());
    setUpdatingMeetingId(meetingId);
    try {
      await invoke('set_meeting_tags', { meetingId, tags: next });
      window.dispatchEvent(new CustomEvent('meeting-tags-updated', { detail: { meetingId } }));
    } catch (error) {
      toast.error(String(error));
    } finally {
      setUpdatingMeetingId(null);
    }
  };

  // useEffect(() => {
  //   if (settingsSaveSuccess !== null) {
  //     const timer = setTimeout(() => {
  //       setSettingsSaveSuccess(null);
  //     }, 3000);
  //   }
  // }, [settingsSaveSuccess]);


  const [deleteModalState, setDeleteModalState] = useState<{ isOpen: boolean; itemId: string | null }>({ isOpen: false, itemId: null });

  useEffect(() => {
    // Note: Don't set hardcoded defaults - let DB be the source of truth
    const fetchModelConfig = async () => {
      // Only make API call if serverAddress is loaded
      if (!serverAddress) {
        console.log('Waiting for server address to load before fetching model config');
        return;
      }

      try {
        const data = await invoke('api_get_model_config') as any;
        if (data && data.provider !== null) {
          // Fetch API key if not included and provider requires it
          if (data.provider !== 'ollama' && !data.apiKey) {
            try {
              const apiKeyData = await invoke('api_get_api_key', {
                provider: data.provider
              }) as string;
              data.apiKey = apiKeyData;
            } catch (err) {
              console.error('Failed to fetch API key:', err);
            }
          }
          setModelConfig(data);
        }
      } catch (error) {
        console.error('Failed to fetch model config:', error);
      }
    };

    fetchModelConfig();
  }, [serverAddress]);


  useEffect(() => {
    // Note: Don't set hardcoded defaults - let DB be the source of truth
    const fetchTranscriptSettings = async () => {
      // Only make API call if serverAddress is loaded
      if (!serverAddress) {
        console.log('Waiting for server address to load before fetching transcript settings');
        return;
      }

      try {
        const data = await invoke('api_get_transcript_config') as any;
        if (data && data.provider !== null) {
          setTranscriptModelConfig(data);
        }
      } catch (error) {
        console.error('Failed to fetch transcript settings:', error);
      }
    };
    fetchTranscriptSettings();
  }, [serverAddress]);

  // Listen for model config updates from other components
  useEffect(() => {
    const setupListener = async () => {
      const { listen } = await import('@tauri-apps/api/event');
      const unlisten = await listen<ModelConfig>('model-config-updated', (event) => {
        console.log('Sidebar received model-config-updated event:', event.payload);
        setModelConfig(event.payload);
      });

      return unlisten;
    };

    let cleanup: (() => void) | undefined;
    setupListener().then(fn => cleanup = fn);

    return () => {
      cleanup?.();
    };
  }, []);



  // Handle model config save
  const handleSaveModelConfig = async (config: ModelConfig) => {
    try {
      await invoke('api_save_model_config', {
        provider: config.provider,
        model: config.model,
        whisperModel: config.whisperModel,
        apiKey: config.apiKey,
        ollamaEndpoint: config.ollamaEndpoint,
      });

      setModelConfig(config);
      console.log('Model config saved successfully');
      setSettingsSaveSuccess(true);

      // Emit event to sync other components
      const { emit } = await import('@tauri-apps/api/event');
      await emit('model-config-updated', config);

      // Track settings change
      await Analytics.trackSettingsChanged('model_config', `${config.provider}_${config.model}`);
    } catch (error) {
      console.error('Error saving model config:', error);
      setSettingsSaveSuccess(false);
    }
  };

  const handleSaveTranscriptConfig = async (updatedConfig?: TranscriptModelProps) => {
    try {
      const configToSave = updatedConfig || transcriptModelConfig;
      const payload = {
        provider: configToSave.provider,
        model: configToSave.model,
        apiKey: configToSave.apiKey ?? null
      };
      console.log('Saving transcript config with payload:', payload);

      await invoke('api_save_transcript_config', {
        provider: payload.provider,
        model: payload.model,
        apiKey: payload.apiKey,
      });


      setSettingsSaveSuccess(true);

      // Track settings change
      const transcriptConfigToSave = updatedConfig || transcriptModelConfig;
      await Analytics.trackSettingsChanged('transcript_config', `${transcriptConfigToSave.provider}_${transcriptConfigToSave.model}`);
    } catch (error) {
      console.error('Failed to save transcript config:', error);
      setSettingsSaveSuccess(false);
    }
  };

  // Handle search input changes
  const handleSearchChange = useCallback(async (value: string) => {
    setSearchQuery(value);

    // If search query is empty, just return to normal view
    if (!value.trim()) return;

    // Search through transcripts
    await searchTranscripts(value);

    // Make sure the meetings folder is expanded when searching
    if (!expandedFolders.has('meetings')) {
      const newExpanded = new Set(expandedFolders);
      newExpanded.add('meetings');
      setExpandedFolders(newExpanded);
    }
  }, [expandedFolders, searchTranscripts]);

  // Combine search results with sidebar items
  const filteredSidebarItems = useMemo(() => {
    if (!searchQuery.trim()) return sidebarItems;

    // If we have search results, highlight matching meetings
    if (searchResults.length > 0) {
      // Get the IDs of meetings that matched in transcripts
      const matchedMeetingIds = new Set(searchResults.map(result => result.id));

      return sidebarItems
        .map(folder => {
          // Always include folders in the results
          if (folder.type === 'folder') {
            if (!folder.children) return folder;

            // Filter children based on search results or title match
            const filteredChildren = folder.children.filter(item => {
              // Include if the meeting ID is in our search results
              if (matchedMeetingIds.has(item.id)) return true;

              // Or if the title matches the search query
              return item.title.toLowerCase().includes(searchQuery.toLowerCase());
            });

            return {
              ...folder,
              children: filteredChildren
            };
          }

          // For non-folder items, check if they match the search
          return (matchedMeetingIds.has(folder.id) ||
            folder.title.toLowerCase().includes(searchQuery.toLowerCase()))
            ? folder : undefined;
        })
        .filter((item): item is SidebarItem => item !== undefined); // Type-safe filter
    } else {
      // Fall back to title-only filtering if no transcript results
      return sidebarItems
        .map(folder => {
          // Always include folders in the results
          if (folder.type === 'folder') {
            if (!folder.children) return folder;

            // Filter children based on search query
            const filteredChildren = folder.children.filter(item =>
              item.title.toLowerCase().includes(searchQuery.toLowerCase())
            );

            return {
              ...folder,
              children: filteredChildren
            };
          }

          // For non-folder items, check if they match the search
          return folder.title.toLowerCase().includes(searchQuery.toLowerCase()) ? folder : undefined;
        })
        .filter((item): item is SidebarItem => item !== undefined); // Type-safe filter
    }
  }, [sidebarItems, searchQuery, searchResults, expandedFolders]);


  const handleDelete = async (itemId: string) => {
    console.log('Deleting item:', itemId);
    const payload = {
      meetingId: itemId
    };

    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('api_delete_meeting', {
        meetingId: itemId,
      });
      console.log('Meeting deleted successfully');
      const updatedMeetings = meetings.filter((m: CurrentMeeting) => m.id !== itemId);
      setMeetings(updatedMeetings);

      // Track meeting deletion
      Analytics.trackMeetingDeleted(itemId);

      // Show success toast
      toast.success("Meeting deleted successfully", {
        description: "All associated data has been removed"
      });

      // If deleting the active meeting, navigate to home
      if (currentMeeting?.id === itemId) {
        setCurrentMeeting({ id: 'intro-call', title: '+ New Call' });
        router.push('/');
      }
    } catch (error) {
      console.error('Failed to delete meeting:', error);
      toast.error("Failed to delete meeting", {
        description: error instanceof Error ? error.message : String(error)
      });
    }
  };

  const handleDeleteConfirm = () => {
    if (deleteModalState.itemId) {
      handleDelete(deleteModalState.itemId);
    }
    setDeleteModalState({ isOpen: false, itemId: null });
  };

  // Handle modal editing of meeting names
  const handleEditStart = (meetingId: string, currentTitle: string) => {
    setEditModalState({
      isOpen: true,
      meetingId: meetingId,
      currentTitle: currentTitle
    });
    setEditingTitle(currentTitle);
  };

  const handleEditConfirm = async () => {
    const newTitle = editingTitle.trim();
    const meetingId = editModalState.meetingId;

    if (!meetingId) return;

    // Prevent empty titles
    if (!newTitle) {
      toast.error("Meeting title cannot be empty");
      return;
    }

    try {
      await invoke('api_save_meeting_title', {
        meetingId: meetingId,
        title: newTitle,
      });

      // Update local state
      const updatedMeetings = meetings.map((m: CurrentMeeting) =>
        m.id === meetingId ? { ...m, title: newTitle } : m
      );
      setMeetings(updatedMeetings);

      // Update current meeting if it's the one being edited
      if (currentMeeting?.id === meetingId) {
        setCurrentMeeting({ id: meetingId, title: newTitle });
      }

      // Track the edit
      Analytics.trackButtonClick('edit_meeting_title', 'sidebar');

      toast.success("Meeting title updated successfully");

      // Close modal and reset state
      setEditModalState({ isOpen: false, meetingId: null, currentTitle: '' });
      setEditingTitle('');
    } catch (error) {
      console.error('Failed to update meeting title:', error);
      toast.error("Failed to update meeting title", {
        description: error instanceof Error ? error.message : String(error)
      });
    }
  };

  const handleEditCancel = () => {
    setEditModalState({ isOpen: false, meetingId: null, currentTitle: '' });
    setEditingTitle('');
  };

  const toggleFolder = (folderId: string) => {
    // Normal toggle behavior for all folders
    const newExpanded = new Set(expandedFolders);
    if (newExpanded.has(folderId)) {
      newExpanded.delete(folderId);
    } else {
      newExpanded.add(folderId);
    }
    setExpandedFolders(newExpanded);
  };

  // Expose setShowModelSettings to window for Rust tray to call
  useEffect(() => {
    (window as any).openSettings = () => {
      setShowModelSettings(true);
    };

    // Cleanup on unmount
    return () => {
      delete (window as any).openSettings;
    };
  }, []);

  const renderCollapsedIcons = () => {
    if (!isCollapsed) return null;

    const isHomePage = pathname === '/';
    const isMeetingPage = pathname?.includes('/meeting-details');
    const isSettingsPage = pathname === '/settings';

    return (
      <TooltipProvider>
        <div className="flex flex-col items-center space-y-4 mt-4">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button" variant={isHomePage ? "secondary" : "ghost"} size="icon"
                aria-label="Home"
                onClick={() => router.push('/')}
              >
                <Home aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">
              <p>Home</p>
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button" variant="destructive" size="icon"
                aria-label={isRecording ? "Recording in progress" : "Start recording"}
                onClick={handleRecordingToggle}
                disabled={isRecording}
                className="rounded-full"
              >
                {isRecording ? (
                  <Square aria-hidden="true" />
                ) : (
                  <Mic aria-hidden="true" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">
              <p>{isRecording ? "Recording in progress..." : "Start Recording"}</p>
            </TooltipContent>
          </Tooltip>

          {betaFeatures.importAndRetranscribe && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button" variant="secondary" size="icon" aria-label="Import audio"
                  onClick={() => openImportDialog()}
                >
                  <Upload aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right">
                <p>Import Audio</p>
              </TooltipContent>
            </Tooltip>
          )}

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button" variant={isMeetingPage ? "secondary" : "ghost"} size="icon"
                aria-label="Meeting notes"
                onClick={() => {
                  if (isCollapsed) toggleCollapse();
                  setExpandedFolders(previous => new Set(previous).add('meetings'));
                }}
              >
                <NotebookPen aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">
              <p>Meeting Notes</p>
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button" variant={isSettingsPage ? "secondary" : "ghost"} size="icon"
                aria-label="Settings"
                onClick={() => router.push('/settings')}
              >
                <Settings aria-hidden="true" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">
              <p>Settings</p>
            </TooltipContent>
          </Tooltip>

          <ThemeToggle />
        </div>
      </TooltipProvider>
    );
  };

  // Find matching transcript snippet for a meeting item
  const findMatchingSnippet = (itemId: string) => {
    if (!searchQuery.trim() || !searchResults.length) return null;
    return searchResults.find(result => result.id === itemId);
  };

  const renderItem = (item: SidebarItem, depth = 0) => {
    const isActive = item.type === 'file' && currentMeeting?.id === item.id;
    const isMeetingItem = item.id.includes('-') && !item.id.startsWith('intro-call');

    // Check if this item has a matching transcript snippet
    const matchingResult = isMeetingItem ? findMatchingSnippet(item.id) : null;
    const hasTranscriptMatch = !!matchingResult;

    if (isCollapsed) return null;

    return (
      <div key={item.id}>
        <div
          className={`group flex min-w-0 items-center text-sm transition-colors ${isActive ? 'bg-sidebar-accent text-sidebar-accent-foreground font-semibold' :
            hasTranscriptMatch ? 'bg-sidebar-accent' : 'hover:bg-sidebar-accent'}`}
          style={{ paddingLeft: `${depth * 12 + 4}px` }}
        >
          <Button
            type="button"
            variant="ghost"
            title={item.title}
            aria-current={isActive ? "page" : undefined}
            className="h-auto min-h-9 min-w-0 flex-1 justify-start gap-0 whitespace-normal px-2 py-1 text-left hover:bg-transparent"
            onClick={() => {
                setCurrentMeeting({ id: item.id, title: item.title });
                const basePath = item.id.startsWith('intro-call') ? '/' :
                  item.id.includes('-') ? `/meeting-details?id=${item.id}` : `/notes/${item.id}`;
                router.push(basePath);
            }}
          >
            <span className="flex w-full flex-col">
              <span className="flex w-full min-w-0 items-center">
                {isMeetingItem ? (
                  <span className="mr-2 flex size-5 shrink-0 items-center justify-center">
                    <File className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  </span>
                ) : (
                  <span className="mr-2 flex size-5 shrink-0 items-center justify-center">
                    <Plus className="size-3.5 text-foreground" aria-hidden="true" />
                  </span>
                )}
                <span className="min-w-0 flex-1 truncate">{item.title}</span>
              </span>

              {/* Show transcript match snippet if available */}
              {hasTranscriptMatch && (
                <span className="mt-1 ml-8 line-clamp-2 border border-sidebar-border bg-sidebar-accent p-1.5 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">Match:</span> {matchingResult.matchContext}
                </span>
              )}
            </span>
          </Button>
          {item.type === 'file' && isMeetingItem && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Actions for ${item.title}`}>
                  <MoreHorizontal aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-48">
                <DropdownMenuItem onSelect={() => handleEditStart(item.id, item.title)}>
                  <Pencil aria-hidden="true" /> Rename
                </DropdownMenuItem>
                {folderTags && folderTags.length > 0 && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel>Folders</DropdownMenuLabel>
                  </>
                )}
                {folderTags?.map(tag => (
                  <DropdownMenuCheckboxItem key={tag}
                    disabled={updatingMeetingId !== null ||
                      ((groups.byMeeting.get(item.id)?.length ?? 0) >= 32 &&
                        !groups.byMeeting.get(item.id)?.some(value => value.toLowerCase() === tag.toLowerCase()))}
                    checked={groups.byMeeting.get(item.id)?.some(value => value.toLowerCase() === tag.toLowerCase()) ?? false}
                    onCheckedChange={checked => void setFolderMembership(item.id, tag, checked === true)}>
                    {tag}
                  </DropdownMenuCheckboxItem>
                ))}
                <DropdownMenuItem onSelect={() => setDeleteModalState({ isOpen: true, itemId: item.id })}
                  className="text-destructive focus:text-destructive">
                  <Trash2 aria-hidden="true" /> Delete meeting
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>
    );
  };

  const renderFolder = (id: string, title: string, count: number, children: SidebarItem[], icon: 'all' | 'tag' | 'untagged') => {
    const expanded = expandedFolders.has(id);
    return (
      <div key={id}>
        <div className="group flex min-w-0 items-center">
          <Button type="button" variant="ghost" aria-expanded={expanded}
            className="h-9 min-w-0 flex-1 justify-start gap-2 px-2 text-left text-sm font-medium"
            onClick={() => toggleFolder(id)}>
            {expanded ? <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" /> :
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />}
            {icon === 'tag' ? (expanded ? <FolderOpen className="size-4 shrink-0" aria-hidden="true" /> : <Folder className="size-4 shrink-0" aria-hidden="true" />) :
              icon === 'untagged' ? <Tag className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" /> :
                <NotebookPen className="size-4 shrink-0" aria-hidden="true" />}
            <span className="min-w-0 flex-1 truncate">{title}</span>
            <span className="text-xs tabular-nums text-muted-foreground">{count}</span>
          </Button>
          {icon === 'tag' && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Folder actions for ${title}`}>
                  <MoreHorizontal aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => setFolderEditor({ previous: title, value: title })}>Rename folder</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setFolderToDelete(title)} className="text-destructive focus:text-destructive">Delete folder</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {expanded && (
          <div className="ml-3 border-l border-sidebar-border">
            {children.length ? children.map(child => renderItem(child, 1)) :
              <p className="px-5 py-2 text-xs text-muted-foreground">
                {icon === 'tag' ? 'Add meetings from their ••• menu' : 'No meetings here'}
              </p>}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="fixed top-0 left-0 h-screen z-40">
      {/* Floating collapse button */}
      <Button
        type="button" variant="outline" size="icon"
        aria-label={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
        onClick={toggleCollapse}
        className="absolute -right-4 top-5 z-50 bg-sidebar"
      >
        {isCollapsed ? (
          <ChevronRightCircle className="w-6 h-6" />
        ) : (
          <ChevronLeftCircle className="w-6 h-6" />
        )}
      </Button>

      <div
        className={`h-screen bg-sidebar text-sidebar-foreground border-r border-sidebar-border flex flex-col transition-[width] duration-200 ${isCollapsed ? 'w-16' : 'w-64'
          }`}
      >
        {/*  Header with traffic light spacing */}
        <div className="flex-shrink-0 border-b border-sidebar-border pt-5">

          {/* Title container */}



          <div className="flex-1">
            {!isCollapsed && (
              <div className="px-3 pb-3">
                <div className="mb-5 px-2 text-sm font-bold tracking-[0.16em] text-sidebar-foreground">MEETILY</div>
                <div className="relative">
                  <InputGroup >
                    <InputGroupInput aria-label="Search meetings and transcripts" placeholder='Search meetings...' value={searchQuery}
                      onChange={(e) => handleSearchChange(e.target.value)}
                    />
                    <InputGroupAddon>
                      <SearchIcon />
                    </InputGroupAddon>
                    {searchQuery &&
                      <InputGroupAddon align={'inline-end'}>
                        <InputGroupButton
                          onClick={() => handleSearchChange('')}
                        >
                          <X />
                        </InputGroupButton>
                      </InputGroupAddon>
                    }
                  </InputGroup>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Main content - scrollable area */}
        <div className="flex-1 flex flex-col min-h-0">
          {/* Fixed navigation items */}
          <div className="flex-shrink-0">
            {!isCollapsed && (
              <Button type="button" variant="ghost"
                onClick={() => router.push('/')}
                className={`mx-3 mt-3 h-9 w-[calc(100%-1.5rem)] justify-start px-3 text-sm font-medium ${pathname === '/' ? 'bg-sidebar-accent text-sidebar-accent-foreground' : ''}`}
              >
                <Home className="w-4 h-4 mr-2" />
                <span>Home</span>
              </Button>
            )}
          </div>

          {/* Content area */}
          <div className="flex-1 flex flex-col min-h-0">
            {renderCollapsedIcons()}
            {/* Meeting Notes section header */}
            {!isCollapsed && (
              <div className="mx-3 mt-4 flex h-9 shrink-0 items-center gap-1 px-2">
                <span className="min-w-0 flex-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Meeting Notes</span>
                {searchQuery && isSearching && <span className="text-xs text-muted-foreground">Searching…</span>}
                <Button type="button" variant="ghost" size="icon-sm" aria-label="New folder" title="New folder"
                  onClick={() => setFolderEditor({ value: '' })}>
                  <FolderPlus aria-hidden="true" />
                </Button>
                <Button type="button" variant="ghost" size="icon-sm" aria-label="Refresh meetings" title="Refresh meetings"
                  onClick={() => { void refetchMeetings(); void refreshFolders(); }}>
                  <RefreshCw aria-hidden="true" />
                </Button>
              </div>
            )}

            {/* Scrollable meeting tree */}
            {!isCollapsed && (
              <div className="min-h-0 flex-1 overflow-y-auto">
                <div className="mx-3 pb-4">
                  {folderEditor && (
                    <div className="flex items-center gap-1 px-2 py-1">
                      <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <Input autoFocus aria-label="Folder name" placeholder="Folder name"
                        className="h-8 min-w-0 flex-1"
                        value={folderEditor.value} disabled={folderBusy}
                        onChange={event => setFolderEditor({ ...folderEditor, value: event.target.value })}
                        onKeyDown={event => {
                          if (event.key === 'Enter') void saveFolder();
                          if (event.key === 'Escape') setFolderEditor(null);
                        }} />
                      <Button type="button" size="sm" disabled={folderBusy} onClick={() => void saveFolder()}>Save</Button>
                      <Button type="button" size="icon-sm" variant="ghost" aria-label="Cancel folder edit"
                        onClick={() => setFolderEditor(null)}><X aria-hidden="true" /></Button>
                    </div>
                  )}
                  {searchQuery.trim() ? (
                    filteredSidebarItems
                      .filter(item => item.type === 'folder')
                      .flatMap(item => item.children ?? [])
                      .map(item => renderItem(item))
                  ) : (
                    <>
                      {folderLoadFailed ? (
                        <Button type="button" variant="ghost" size="sm" onClick={() => void refreshFolders()}
                          className="mt-2 text-muted-foreground">Folders unavailable. Retry</Button>
                      ) : folderTags !== null ? (
                        <>
                          {groups.folders.length > 0 && (
                            <p className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Folders</p>
                          )}
                          {groups.folders.map(({ tag, meetings: members }) =>
                            renderFolder(`tag:${tag}`, tag, members.length,
                              members.map(meeting => ({ ...meeting, type: 'file' as const })), 'tag'))}
                          {groups.untagged.length > 0 && renderFolder('untagged', 'Untagged', groups.untagged.length,
                            groups.untagged.map(meeting => ({ ...meeting, type: 'file' as const })), 'untagged')}
                        </>
                      ) : null}
                      <div className={groups.folders.length > 0 ? 'mt-3 border-t border-sidebar-border pt-2' : ''}>
                        {renderFolder('meetings', 'All meetings', meetings.length,
                          sidebarItems[0]?.children ?? [], 'all')}
                      </div>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        {!isCollapsed && (

          <div className="flex-shrink-0 p-3 border-t border-sidebar-border">
            <Button
              type="button" variant="default"
              onClick={handleRecordingToggle}
              disabled={isRecording}
              className="w-full"
            >
              {isRecording ? (
                <>
                  <Square className="w-4 h-4 mr-2" />
                  <span>Recording in progress...</span>
                </>
              ) : (
                <>
                  <Mic className="w-4 h-4 mr-2" />
                  <span>Start Recording</span>
                </>
              )}
            </Button>

            {betaFeatures.importAndRetranscribe && (
              <Button
                type="button" variant="secondary"
                onClick={() => openImportDialog()}
                className="mt-1 w-full"
              >
                <Upload className="w-4 h-4 mr-2" />
                <span>Import Audio</span>
              </Button>
            )}

            <div className="mt-3 flex items-center justify-between border-t border-sidebar-border pt-2">
              <Button
                type="button" variant="ghost" size="sm"
                onClick={() => router.push('/settings')}
              >
                <Settings className="w-4 h-4" />
                <span>Settings</span>
              </Button>
              <ThemeToggle />
            </div>
          </div>
        )}
      </div>

      {/* Confirmation Modal for Delete */}
      <ConfirmationModal
        isOpen={deleteModalState.isOpen}
        text="Are you sure you want to delete this meeting? This action cannot be undone."
        onConfirm={handleDeleteConfirm}
        onCancel={() => setDeleteModalState({ isOpen: false, itemId: null })}
      />
      <ConfirmationModal
        isOpen={folderToDelete !== null}
        text={`Delete “${folderToDelete}”? Meetings in this folder will keep their other tags. No meetings will be deleted.`}
        onConfirm={() => void deleteFolder()}
        onCancel={() => setFolderToDelete(null)}
      />

      {/* Edit Meeting Title Modal */}
      <Dialog open={editModalState.isOpen} onOpenChange={(open) => {
        if (!open) handleEditCancel();
      }}>
        <DialogContent className="sm:max-w-[425px]">
          <VisuallyHidden>
            <DialogTitle>Edit Meeting Title</DialogTitle>
          </VisuallyHidden>
          <div className="py-4">
            <h3 className="text-lg font-semibold mb-4">Edit Meeting Title</h3>
            <div className="space-y-4">
              <div>
                <Label htmlFor="meeting-title" className="mb-2 block">
                  Meeting Title
                </Label>
                <Input
                  id="meeting-title"
                  type="text"
                  value={editingTitle}
                  onChange={(e) => setEditingTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      handleEditConfirm();
                    } else if (e.key === 'Escape') {
                      handleEditCancel();
                    }
                  }}
                  placeholder="Enter meeting title"
                  autoFocus
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="secondary"
              onClick={handleEditCancel}
            >
              Cancel
            </Button>
            <Button type="button"
              onClick={handleEditConfirm}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default Sidebar;
