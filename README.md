# Meetily (fork)

Desktop meeting recorder built with Next.js and a Rust/Tauri core. It captures microphone and system audio, transcribes recordings locally with Whisper or Parakeet, and stores meetings in SQLite. Summaries use the configured local or cloud provider; cloud summaries send transcript text to that provider.

This fork is maintained independently. It includes meeting tags, read-only MCP access, and local speaker identification and transcript attribution. See [agent and speaker workflows](docs/meeting-agents.md).

## Build and run

Install [mise](https://mise.jdx.dev/) and the platform's native build tools. From the repository root:

```sh
mise install
cd frontend
mise exec -- pnpm install --frozen-lockfile
```

Prepare the `llama-helper` sidecar before starting Tauri; the exact build and staging steps are in [docs/BUILDING.md](docs/BUILDING.md#first-run-sidecar-setup). Then, from `frontend/`:

```sh
mise exec -- pnpm run tauri:dev
```

A standalone Next.js server does not exercise native commands or audio capture. Linux dependencies and audio-server requirements are in [docs/building_in_linux.md](docs/building_in_linux.md); acceleration options are in [docs/GPU_ACCELERATION.md](docs/GPU_ACCELERATION.md).

## Repository

| Path | Purpose |
| --- | --- |
| `frontend/src/` | Next.js/React UI |
| `frontend/src-tauri/` | Tauri commands, audio, transcription, summaries, SQLite |
| `llama-helper/` | Local summary sidecar |
| `scripts/` | MCP and speaker-analysis utilities |

The old Python/Docker backend is not part of this app. The Rust core retains database import support for older installations. See [architecture](docs/architecture.md) and [contributing](CONTRIBUTING.md).

## License

[MIT](LICENSE.md).
