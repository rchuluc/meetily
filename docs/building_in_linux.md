# Linux build and audio

Install the toolchain pinned in [`mise.toml`](../mise.toml) and the distro's Tauri/GTK and audio development libraries. For Ubuntu, the CI dependency set is a starting point:

```sh
sudo apt-get update
sudo apt-get install -y build-essential git libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf libasound2-dev libopenblas-dev libx11-dev libxtst-dev libxrandr-dev
```

Package availability differs by distribution. See [`.github/workflows/build-linux.yml`](../.github/workflows/build-linux.yml) for the current CI dependencies and [BUILDING.md](BUILDING.md) for pnpm installation and required `llama-helper` staging.

After that setup, from `frontend/`:

```sh
mise exec -- pnpm run tauri:dev
```

The `dev-gpu.sh` and `build-gpu.sh` wrappers can build and stage the helper automatically, but inspect them before use: they select acceleration and build targets based on local SDK detection. `TAURI_GPU_FEATURE` overrides their detected Whisper feature. See [GPU acceleration](GPU_ACCELERATION.md).

## System audio

Capture requires PulseAudio or PipeWire with its PulseAudio-compatible service (`pipewire-pulse`, called `pipewire-pulseaudio` on Fedora). PipeWire alone does not provide the required protocol. The `.deb` package declares the `libpulse0`, `libasound2`, and `libvulkan1` client libraries but does not install or select an audio server.

The microphone picker lists input sources; system audio lists playback sinks and records from their monitor sources. Available devices depend on the active OS sound-card profile. If no PulseAudio-compatible server is reachable, Meetily can fall back to an ALSA microphone endpoint, but system-audio capture is unavailable.

Default microphone and system selections follow OS default-device changes during recording. Explicit selections remain pinned until unavailable; a fallback does not overwrite the saved preference. See [audio pipeline](architecture.md#audio-pipeline) before changing capture behavior.
