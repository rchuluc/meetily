# Project tags and agent access

Open a saved meeting and choose **Add tag** to select a project or client. To add a new one, type its name and choose **Create**. Changes save immediately. Use the × on a tag to remove it from this meeting; it stays available in the picker for future meetings.

The MCP server also works with the unmodified desktop database, where tag searches return no matches. It uses stdio and opens `meeting_minutes.sqlite` read-only. Meetily can be closed. Tags are filters, not access controls: a configured client can read any saved meeting, and content it requests enters that agent's context.

Open **Settings → MCP** for copyable Codex and Claude Code configurations pointing at this app’s database and bundled server. These require [uv](https://docs.astral.sh/uv/).

Alternatively, run these commands from the repository root to register the source script for your user against the standard installation:

```sh
codex mcp add meetily -- "$(command -v uv)" run --script "$PWD/scripts/meetily_mcp.py"
claude mcp add --scope user meetily -- "$(command -v uv)" run --script "$PWD/scripts/meetily_mcp.py"
```

Keep the script at the registered path. To use another database, set `MEETILY_DATABASE` to its absolute path in the MCP server environment.

In a new Codex or Claude Code session, try: “Find the latest Meetily meeting tagged Acme. Read its transcript and notes, then list decisions with supporting quotes.” The tools are `list_meetings`, `read_transcript`, and `read_notes`. User notes and generated summaries are returned separately; either may be absent.

To disconnect:

```sh
codex mcp remove meetily
claude mcp remove meetily --scope user
```

## Try speaker identification with an MP3

For a recorded meeting, saving the transcript after recording stops automatically queues local speaker detection and word alignment. **Enhance** also queues both steps after a successful retranscription, replacing that meeting’s speaker assignments and corrections while keeping remembered voices. Jobs run one at a time while Meetily is open. The transcript remains available if speaker analysis fails.

1. In the speaker-enabled build, use **Import Audio** to import the MP3 and let Meetily finish transcribing. If the import action is hidden, enable **Settings → Beta → Import Audio & Retranscribe**.
2. Open the meeting’s **Transcript → Speakers** to review the automatically detected speakers (or select **Analyze speakers** if an earlier meeting has not been analyzed). The model estimates the number of voices and compares groups across multiple clean speech samples. The first run requires uv and an internet connection to download the Python runtime/dependencies and about 34 MB of models. Inference uses the local CPU and reads the saved recording into memory.
3. **Listen** to a sample, enter a name, and **Confirm**. This labels that speaker throughout this meeting. Choose **Remember voice** only if you want to save or replace a local profile by that name. Enrollment requires an isolated sample of at least two seconds.
4. Import a different call and analyze it. A strong match to a saved profile appears as **voice match** until you confirm. A short or ambiguous sample stays unnamed. To correct a segment, enable **Edit individual transcript assignments**. **Saved voice profiles → Forget** removes the saved embedding and unconfirmed matches, keeping manually confirmed names.
5. For paragraphs with several voices, choose **Speakers → Separate mixed turns**. This requires a downloaded local Whisper model in **Settings → Transcription**. Meetily transcribes the diarization intervals separately and aligns their words to the saved text. The transcript panel and `read_transcript` then return separate turns, including overlapping start/end times. Unmatched words can remain unattributed; blocks without enough evidence for two voices stay mixed. You can correct individual turns and reset the analysis without rewriting the original transcript.
6. Use the MCP entry from **this build’s Settings → MCP**. Ask: “Who committed to what in this meeting? Quote the transcript with timestamps and distinguish confirmed names from voice matches.” `read_transcript` preserves `speaker` (microphone/system) and adds `speaker_number`, `speaker_name`, and `attribution`. Use `audio_start_time` and `audio_end_time` for recording-relative citation times.

The models are [sherpa-onnx’s pyannote segmentation conversion](https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-segmentation-models) and [WeSpeaker VoxCeleb ResNet34](https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-recongition-models). Recordings and profiles stay on this computer; MCP exposes transcript attributions, not voice embeddings. Voice matches are suggestions, not identity verification.
