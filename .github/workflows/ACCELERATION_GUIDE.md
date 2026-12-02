# CI acceleration and portability

The build workflows under [`.github/workflows/`](.) own distribution settings. Local acceleration options are in [GPU_ACCELERATION.md](../../docs/GPU_ACCELERATION.md).

| Target | Distribution configuration |
| --- | --- |
| Windows | Vulkan-enabled Whisper; x64 with AVX2, without AVX-512 |
| macOS | Metal by default; optional Core ML on supported builds |
| Linux | OpenBLAS/CPU in CI; local builds can select an installed GPU toolchain |

For portable Windows artifacts, `build.yml`, `build-windows.yml`, and `build-devtest.yml` set `RUSTFLAGS=-C target-cpu=x86-64-v2` and point `CMAKE_PROJECT_INCLUDE` at [`force-portable-ggml.cmake`](../force-portable-ggml.cmake). The CMake hook disables `GGML_NATIVE` and AVX-512 for native Whisper; Rust flags alone do not configure that C/C++ code. The workflows isolate the Windows portable cache and run [`verify-portable-ggml.cjs`](../verify-portable-ggml.cjs) before bundling.

When changing Windows package flags, update all three workflows and keep the verifier in place. A locally working package is not evidence that it runs on the AVX2-only baseline; test the installer on that class of machine.
