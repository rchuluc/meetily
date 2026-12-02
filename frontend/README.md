# Frontend and desktop app

`src/` contains the Next.js/React UI; `src-tauri/` contains the Rust desktop core. The UI calls Tauri commands and listens for native events. Use the full desktop app to test audio, permissions, persistence, and transcription.

From the repository root, run `mise install`. From this directory:

```sh
mise exec -- pnpm install --frozen-lockfile
```

Complete the [sidecar setup](../docs/BUILDING.md#first-run-sidecar-setup) before running either desktop command:

```sh
mise exec -- pnpm run tauri:dev
mise exec -- pnpm run tauri:build
```

`pnpm run dev` runs only the Next.js UI. Prefer the package scripts over the `clean_*` wrappers, which can remove dependencies and generated output.

See [build prerequisites](../docs/BUILDING.md), [Linux setup](../docs/building_in_linux.md), [GPU options](../docs/GPU_ACCELERATION.md), and [architecture](../docs/architecture.md).
