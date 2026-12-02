# Build from source

Install [mise](https://mise.jdx.dev/) and run `mise install` in the repository root. [`mise.toml`](../mise.toml) pins Node.js, pnpm, Rust, and CMake. Platform SDKs are separate:

| Platform | Native prerequisites |
| --- | --- |
| macOS | Xcode Command Line Tools (`xcode-select --install`) |
| Windows | Visual Studio Build Tools with Desktop development with C++ |
| Linux | WebKitGTK 4.1, AppIndicator, ALSA, and other native libraries; see [Linux setup](building_in_linux.md) |

Install frontend dependencies in `frontend/`:

```sh
mise exec -- pnpm install --frozen-lockfile
```

## First-run sidecar setup

Tauri expects a target-suffixed `llama-helper` executable in `frontend/src-tauri/binaries/`. Installing pnpm dependencies does not create it.

From the repository root, build the helper and inspect the target:

```sh
CMAKE_DISABLE_FIND_PACKAGE_OpenSSL=TRUE mise exec -- cargo build -p llama-helper
mise exec -- rustc -vV
```

On Windows PowerShell, set `$env:CMAKE_DISABLE_FIND_PACKAGE_OpenSSL="TRUE"` before the Cargo command. This avoids an OpenSSL 4 incompatibility in the helper's bundled C++ library. Use the value after `host:` in `rustc -vV` as `<target-triple>`:

| Platform | Source | Destination |
| --- | --- | --- |
| macOS/Linux | `target/debug/llama-helper` | `frontend/src-tauri/binaries/llama-helper-<target-triple>` |
| Windows | `target/debug/llama-helper.exe` | `frontend/src-tauri/binaries/llama-helper-<target-triple>.exe` |

Create the destination directory and copy the binary only after the helper builds successfully. For a production bundle, build the helper with `--release` and stage `target/release/llama-helper` (or `.exe`) instead. For cross-compilation or a custom Cargo target directory, use the actual target triple and output path. Re-stage after changing the build target or removing the binary.

The helper supports `metal`, `cuda`, and `vulkan` features. Whisper has additional feature flags; do not pass Whisper-only flags (`coreml`, `hipblas`, `openblas`) to the helper.

## Run and verify

From `frontend/`, after sidecar staging:

| Command | Result |
| --- | --- |
| `mise exec -- pnpm run tauri:dev` | Desktop development app |
| `mise exec -- pnpm run tauri:build` | Production bundle (requires configured signing for updater artifacts) |
| `mise exec -- pnpm run tauri:build:dev` | Unsigned macOS `Meetily Dev.app`, with separate app data |
| `mise exec -- pnpm exec tsc --noEmit` | Frontend type check |
| `mise exec -- bun test tests` | Frontend tests (requires Bun) |
| `mise exec -- cargo test --lib` | Rust library tests, from `frontend/src-tauri/` |

The Tauri app, not `pnpm run dev` alone, exercises native commands, devices, and permissions. The macOS development bundle lands in `target/debug/bundle/macos/` at the repository root. For a local unsigned macOS production bundle without the updater signing key, run this from `frontend/`:

```sh
mise exec -- pnpm exec tauri build --bundles app --no-sign --ci --config '{"bundle":{"createUpdaterArtifacts":false}}'
```

For acceleration choices, see [GPU acceleration](GPU_ACCELERATION.md). On Windows, distribution workflows use a portable Vulkan build; local source builds depend on your installed toolchain. The maintained scripts and CI configurations are the source of truth for flags.

## Logs

Development builds log to the terminal and usually `logs-dev/` under the app data directory; release builds use `logs/`. `MEETILY_DEBUG_LOG=1` enables debug logs in installed macOS/Linux builds (set `$env:MEETILY_DEBUG_LOG="1"` in Windows PowerShell). `RUST_LOG` does not configure Meetily's app logger.

| Platform | App data directory |
| --- | --- |
| macOS | `~/Library/Application Support/com.meetily.ai` |
| Windows | `%APPDATA%\com.meetily.ai` |
| Linux | `${XDG_DATA_HOME:-$HOME/.local/share}/com.meetily.ai` |

Development bundles may use a separate identifier and app data directory. Do not share private recordings, transcripts, credentials, or unredacted logs.
