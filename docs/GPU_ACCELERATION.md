# Acceleration

Whisper acceleration is selected at build time. The supported feature flags are declared in [`frontend/src-tauri/Cargo.toml`](../frontend/src-tauri/Cargo.toml); the default depends on the target platform. A GPU driver alone is not sufficient for a source build: the corresponding SDK and native compiler must be available.

| Platform | Options |
| --- | --- |
| macOS | Metal by default; Core ML can be enabled for Whisper on supported Apple Silicon builds |
| Windows | Distribution workflows build Vulkan-enabled Whisper with a portable CPU baseline; CUDA requires a source build with the NVIDIA toolkit |
| Linux | CUDA, Vulkan, HIP/ROCm, OpenBLAS, or CPU according to the installed toolchain |

From `frontend/`, after [sidecar setup](BUILDING.md#first-run-sidecar-setup), use the corresponding package script (`tauri:dev:metal`, `tauri:dev:cuda`, `tauri:dev:vulkan`, etc.) or set `TAURI_GPU_FEATURE` for the automatic wrapper:

```sh
TAURI_GPU_FEATURE=vulkan mise exec -- pnpm run tauri:dev
```

The sidecar has its own supported feature set: `metal`, `cuda`, and `vulkan`. `coreml`, `hipblas`, and `openblas` are Whisper features, not helper features. The `dev-gpu.sh`/`build-gpu.sh` wrappers map Whisper `coreml` to helper `metal`. If building manually, stage the helper built for the same platform and target.

For Linux native libraries and audio requirements, see [Linux build](building_in_linux.md). For Windows CI portability constraints, see [CI acceleration](../.github/workflows/ACCELERATION_GUIDE.md).
