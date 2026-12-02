# Working on this fork

This repository is maintained independently; branches and pull requests target this fork, not the upstream project. Current app code lives in `frontend/src/` and `frontend/src-tauri/`. The former Python backend has been removed.

1. Branch from the intended base in this fork. For stacked PRs, target the previous PR's branch until it merges.
2. Keep changes scoped, check existing issues and PRs in this fork for overlapping work, and follow [AGENTS.md](AGENTS.md) when using a coding agent.
3. Run the checks relevant to your changes. For native or audio behavior, exercise the desktop app with appropriate permissions and models; [BUILDING.md](docs/BUILDING.md) covers the sidecar and toolchain.
4. In the PR, describe the change, related work, exact verification results, and platform limitations. Use synthetic or redacted examples; never attach private recordings, transcripts, credentials, or raw logs.

Agents require explicit authorization for **each** commit, push, issue, PR, or comment. Local editing does not grant publication permission.

See [architecture](docs/architecture.md), [Linux setup](docs/building_in_linux.md), and [PR template](.github/pull_request_template.md). Contributions are licensed under [MIT](LICENSE.md).
