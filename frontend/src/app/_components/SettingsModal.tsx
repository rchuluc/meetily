import { ModelConfig } from "@/components/ModelSettingsModal";
import { PreferenceSettings } from "@/components/PreferenceSettings";
import { DeviceSelection } from "@/components/DeviceSelection";
import { cachedDeviceLabel } from "@/lib/audioDevices";
import { LanguageSelection } from "@/components/LanguageSelection";
import { TranscriptSettings } from "@/components/TranscriptSettings";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { useConfig } from "@/contexts/ConfigContext";
import { useRecordingState } from "@/contexts/RecordingStateContext";

type modalType = "modelSettings" | "deviceSettings" | "languageSettings" | "modelSelector" | "errorAlert" | "chunkDropWarning";

/**
 * SettingsModals Component
 *
 * All settings modals consolidated into a single component.
 * Uses ConfigContext and RecordingStateContext internally - no prop drilling needed!
 */

interface SettingsModalsProps {
  modals: {
    modelSettings: boolean;
    deviceSettings: boolean;
    languageSettings: boolean;
    modelSelector: boolean;
    errorAlert: boolean;
    chunkDropWarning: boolean;
  };
  messages: {
    errorAlert: string;
    chunkDropWarning: string;
    modelSelector: string;
  };
  onClose: (name: modalType) => void;
}

export function SettingsModals({
  modals,
  messages,
  onClose,
}: SettingsModalsProps) {
  // Contexts
  const {
    modelConfig,
    setModelConfig,
    models,
    modelOptions,
    error,
    selectedDevices,
    setSelectedDevices,
    selectedLanguage,
    setSelectedLanguage,
    transcriptModelConfig,
    setTranscriptModelConfig,
    showConfidenceIndicator,
    toggleConfidenceIndicator,
  } = useConfig();

  const { isRecording } = useRecordingState();

  return <>
    {/* Legacy Settings Modal */}
    <Dialog open={modals.modelSettings} onOpenChange={open => { if (!open) onClose("modelSettings"); }}>
        <DialogContent className="flex max-h-[90vh] max-w-4xl flex-col overflow-hidden">
          {/* Header */}
          <DialogHeader><DialogTitle>Preferences</DialogTitle></DialogHeader>

          {/* Content - Scrollable */}
          <div className="flex-1 overflow-y-auto flex flex-col gap-8">
            {/* General Preferences Section */}
            <PreferenceSettings />

            {/* Divider */}
            <div className="flex flex-col gap-4">
              <Separator />
              <h4 className="text-lg font-semibold text-gray-900 mb-4">AI Model Configuration</h4>
              <div className="space-y-4">
                <div>
                  <Label id="summary-model-label" className="mb-1 block">
                    Summarization Model
                  </Label>
                  <div className="flex gap-2">
                    <Select
                      value={modelConfig.provider}
                      onValueChange={(value) => {
                        const provider = value as ModelConfig['provider'];
                        setModelConfig({
                          ...modelConfig,
                          provider,
                          model: modelOptions[provider][0]
                        });
                      }}
                    >
                      <SelectTrigger aria-labelledby="summary-model-label" className="w-auto min-w-36"><SelectValue /></SelectTrigger>
                      <SelectContent><SelectGroup>
                        <SelectItem value="builtin-ai">Built-in AI</SelectItem>
                        <SelectItem value="claude">Claude</SelectItem>
                        <SelectItem value="groq">Groq</SelectItem>
                        <SelectItem value="ollama">Ollama</SelectItem>
                        <SelectItem value="openrouter">OpenRouter</SelectItem>
                        <SelectItem value="openai">OpenAI</SelectItem>
                      </SelectGroup></SelectContent>
                    </Select>

                    <Select
                      value={modelConfig.model}
                      onValueChange={(value) => setModelConfig((prev: ModelConfig) => ({ ...prev, model: value }))}
                    >
                      <SelectTrigger aria-label="Summarization model" className="min-w-0 flex-1"><SelectValue /></SelectTrigger>
                      <SelectContent><SelectGroup>
                        {modelOptions[modelConfig.provider].map((model: string) => (
                          <SelectItem key={model} value={model}>{model}</SelectItem>
                        ))}
                      </SelectGroup></SelectContent>
                    </Select>
                  </div>
                </div>
                {modelConfig.provider === 'ollama' && (
                  <div>
                    <h4 className="text-lg font-bold mb-4">Available Ollama Models</h4>
                    {error && (
                      <div className="bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded mb-4">
                        {error}
                      </div>
                    )}
                      <div className="grid max-h-[400px] gap-4 overflow-y-auto pr-2">
                        {models.map((model) => (
                        <Button
                          type="button"
                          variant={modelConfig.model === model.name ? "secondary" : "outline"}
                          key={model.id}
                          className="h-auto flex-col items-start p-4 text-left"
                          onClick={() => setModelConfig((prev: ModelConfig) => ({ ...prev, model: model.name }))}
                        >
                          <span className="font-bold">{model.name}</span>
                          <span className="text-muted-foreground">Size: {model.size}</span>
                          <span className="text-muted-foreground">Modified: {model.modified}</span>
                        </Button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Footer */}
          <DialogFooter><Button onClick={() => onClose('modelSettings')}>Done</Button></DialogFooter>
        </DialogContent>
    </Dialog>

    {/* Device Settings Modal */}
    <Dialog open={modals.deviceSettings} onOpenChange={open => { if (!open) onClose('deviceSettings'); }}>
      <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">
          <DialogHeader><DialogTitle>Audio Device Settings</DialogTitle></DialogHeader>

          <DeviceSelection
            selectedDevices={selectedDevices}
            onDeviceChange={setSelectedDevices}
            disabled={isRecording}
          />

          <DialogFooter>
            <Button
              onClick={() => {
                const micDevice = selectedDevices.micDevice ? cachedDeviceLabel(selectedDevices.micDevice) : 'Default';
                const systemDevice = selectedDevices.systemDevice ? cachedDeviceLabel(selectedDevices.systemDevice) : 'Default';
                toast.success("Devices selected", {
                  description: `Microphone: ${micDevice}, System Audio: ${systemDevice}`
                });
                onClose('deviceSettings');
              }}
            >
              Done
            </Button>
          </DialogFooter>
      </DialogContent>
    </Dialog>

    {/* Language Settings Modal */}
    <Dialog open={modals.languageSettings} onOpenChange={open => { if (!open) onClose('languageSettings'); }}>
      <DialogContent className="max-h-[90vh] max-w-md overflow-y-auto">
          <DialogHeader><DialogTitle>Language Settings</DialogTitle></DialogHeader>

          <LanguageSelection
            selectedLanguage={selectedLanguage}
            onLanguageChange={setSelectedLanguage}
            disabled={isRecording}
            provider={transcriptModelConfig.provider}
          />

          <DialogFooter>
            <Button
              onClick={() => onClose('languageSettings')}
            >
              Done
            </Button>
          </DialogFooter>
      </DialogContent>
    </Dialog>

    {/* Model Selection Modal */}
    <Dialog open={modals.modelSelector} onOpenChange={open => { if (!open) onClose('modelSelector'); }}>
      <DialogContent className="flex max-h-[90vh] max-w-4xl flex-col overflow-hidden">
          {/* Fixed Header */}
          <DialogHeader>
            <DialogTitle>
              {messages.modelSelector ? 'Speech Recognition Setup Required' : 'Transcription Model Settings'}
            </DialogTitle>
            {messages.modelSelector && <DialogDescription>{messages.modelSelector}</DialogDescription>}
          </DialogHeader>

          {/* Scrollable Content */}
          <div className="flex-1 overflow-y-auto">
            <TranscriptSettings
              transcriptModelConfig={transcriptModelConfig}
              setTranscriptModelConfig={setTranscriptModelConfig}
              onModelSelect={() => onClose('modelSelector')}
            />
          </div>

          {/* Fixed Footer */}
          <DialogFooter className="flex items-center justify-between gap-4 border-t pt-4 sm:justify-between">
            {/* Confidence Indicator Toggle */}
            <div className="flex items-center gap-3">
              <Switch id="show-confidence" checked={showConfidenceIndicator} onCheckedChange={toggleConfidenceIndicator} />
              <div className="flex flex-col gap-1">
                <Label htmlFor="show-confidence">Show Confidence Indicators</Label>
                <p className="text-xs text-muted-foreground">Display colored dots showing transcription confidence quality</p>
              </div>
            </div>

            <Button
              variant="secondary"
              onClick={() => onClose('modelSelector')}
            >
              {messages.modelSelector ? 'Cancel' : 'Done'}
            </Button>
          </DialogFooter>
      </DialogContent>
    </Dialog>

    {/* Error Alert Modal */}
    <Dialog open={modals.errorAlert} onOpenChange={open => { if (!open) onClose('errorAlert'); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Recording Stopped</DialogTitle></DialogHeader>
        <Alert variant="destructive" role="alert">
          <AlertTitle>Recording Stopped</AlertTitle>
          <AlertDescription>{messages.errorAlert}</AlertDescription>
        </Alert>
        <DialogFooter><Button onClick={() => onClose('errorAlert')}>Dismiss</Button></DialogFooter>
      </DialogContent>
    </Dialog>

    {/* Chunk Drop Warning Modal */}
    <Dialog open={modals.chunkDropWarning} onOpenChange={open => { if (!open) onClose('chunkDropWarning'); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Transcription Performance Warning</DialogTitle></DialogHeader>
        <Alert role="alert"><AlertDescription>{messages.chunkDropWarning}</AlertDescription></Alert>
        <DialogFooter><Button onClick={() => onClose('chunkDropWarning')}>Dismiss</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  </>
}
