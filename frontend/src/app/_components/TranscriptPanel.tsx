import { VirtualizedTranscriptView } from '@/components/VirtualizedTranscriptView';
import { PermissionWarning } from '@/components/PermissionWarning';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import { Copy, GlobeIcon } from 'lucide-react';
import { useTranscripts } from '@/contexts/TranscriptContext';
import { useConfig } from '@/contexts/ConfigContext';
import { useRecordingState } from '@/contexts/RecordingStateContext';
import { usePermissionCheck } from '@/hooks/usePermissionCheck';
import { ModalType } from '@/hooks/useModalState';
import { useIsLinux } from '@/hooks/usePlatform';
import { useMemo } from 'react';

/**
 * TranscriptPanel Component
 *
 * Displays transcript content with controls for copying and language settings.
 * Uses TranscriptContext, ConfigContext, and RecordingStateContext internally.
 */

interface TranscriptPanelProps {
  // indicates stop-processing state for transcripts; derived from backend statuses.
  isProcessingStop: boolean;
  isStopping: boolean;
  showModal: (name: ModalType, message?: string) => void;
}

export function TranscriptPanel({
  isProcessingStop,
  isStopping,
  showModal
}: TranscriptPanelProps) {
  // Contexts
  const { transcripts, transcriptContainerRef, copyTranscript } = useTranscripts();
  const { transcriptModelConfig } = useConfig();
  const { isRecording, isPaused } = useRecordingState();
  const { checkPermissions, isChecking, hasSystemAudio, hasMicrophone } = usePermissionCheck();
  const isLinux = useIsLinux();

  // Convert transcripts to segments for virtualized view
  const segments = useMemo(() =>
    transcripts.map(t => ({
      id: t.id,
      timestamp: t.audio_start_time ?? 0,
      endTime: t.audio_end_time,
      text: t.text,
      confidence: t.confidence,
    })),
    [transcripts]
  );

  return (
    <section aria-label="Live transcript" className="flex min-h-0 w-full flex-1 flex-col bg-background">
      <div className="flex shrink-0 items-center justify-between gap-4 border-b border-border px-6 py-3">
        <div>
          <h2 className="text-sm font-semibold text-foreground">Live transcript</h2>
          <p className="text-xs text-muted-foreground">{transcripts.length} {transcripts.length === 1 ? 'segment' : 'segments'}</p>
        </div>
        <div className="flex items-center">
          <ButtonGroup>
            {transcripts?.length > 0 && (
              <Button variant="outline" size="sm" onClick={copyTranscript} title="Copy Transcript">
                <Copy />
                <span className="hidden md:inline">Copy</span>
              </Button>
            )}
            {transcriptModelConfig.provider === "localWhisper" && (
              <Button variant="outline" size="sm" onClick={() => showModal('languageSettings')} title="Language">
                <GlobeIcon />
                <span className="hidden md:inline">Language</span>
              </Button>
            )}
          </ButtonGroup>
        </div>
      </div>

      {/* Permission Warning - Not needed on Linux */}
      {!isRecording && !isChecking && !isLinux && (
        <div className="flex justify-center px-4 pt-4">
          <PermissionWarning
            hasMicrophone={hasMicrophone}
            hasSystemAudio={hasSystemAudio}
            onRecheck={checkPermissions}
            isRechecking={isChecking}
          />
        </div>
      )}

      {/* Transcript content */}
      <div className="min-h-0 flex-1">
        <div className="mx-auto h-full max-w-4xl">
          <div className="h-full">
            <VirtualizedTranscriptView
              scrollContainerRef={transcriptContainerRef}
              segments={segments}
              isRecording={isRecording}
              isPaused={isPaused}
              isProcessing={isProcessingStop}
              isStopping={isStopping}
              enableStreaming={isRecording}
              showConfidence={true}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
