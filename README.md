<p align="center">
  <img src="assets/brand/Studio_icon_OLED_1024.png" width="112" alt="Scylla Icon" />
</p>

<h1 align="center">Scylla</h1>

<p align="center">
  <strong>All-in-one local, uncensored AI Agent Studio</strong> — Chat, Coding Agent, Autonomous Agent, MCP Tools, Image &amp; Video generation in one zero-setup desktop app with real-time hardware eligibility scanning.
</p>

---

## Core Highlights

- **Zero-Setup Local Studio:** Clean Antigravity / Claude-inspired desktop interface built on **Tauri v2 (Rust) + React 19 + Tailwind CSS v4**.
- **Auto-Managed Sidecar Provisioning (`sidecars.rs`):**
  - **`llama-server` (`ggml-org/llama.cpp`):** Auto-selects and extracts the hardware-matched binary (`Windows CUDA + cudart DLLs`, `Windows Vulkan`, `macOS Apple Silicon Metal`, `Linux`) with Zip Slip protection and automatic `-ngl` GPU layer offload.
  - **Apple Silicon `MLX` (`mlx-lm`):** One-click isolated Python virtual environment on M1/M2/M3/M4 Macs serving OpenAI-compatible inference over Unified Memory.
  - **`ComfyUI` Headless Media Sidecar:** One-click isolated installer + PyTorch backend selection, auto `--lowvram` tuning for 4–6 GB GPUs, and zero-node-graph image generation directly inside the chat stream.
- **True Live SSE Token Streaming (`engine.rs`):** Real-time token-by-token streaming with live tokens/sec telemetry, stateful streaming `<think>...</think>` reasoning separation, mid-stream Stop/Cancel, and native OpenAI + Hermes/Qwen XML `<tool_call>` parsing.
- **Real Workspace Agent Tool Loop + MCP (`agent_tools.rs` & `mcp.rs`):**
  - Sandboxed workspace tools (`list_files`, `read_file`, `search_files`, `write_file` with real unified diff previews, and `run_shell` with timeout guard).
  - Read-only tools auto-execute while mutating file writes, shell commands, and MCP tool calls pause at interactive **Approve / Reject** gates and resume the multi-turn agent loop automatically.
  - Built-in **Model Context Protocol (MCP)** JSON-RPC 2.0 client supporting both `stdio` and `HTTP` servers (`~/.scylla/mcp_servers.json`).
- **Automatic Hardware Scanner & Eligibility Tiers (`Smooth` / `Shape` / `Too Heavy`):**
  - **Smooth (Emerald):** Full GPU or Apple Silicon Unified Memory acceleration.
  - **Shape / Playable (Amber):** Automatic hybrid GPU + System RAM offload (`-ngl` recommendations) or `--lowvram` media execution — calibrated for real-world hardware like **4 GB VRAM + 32 GB RAM** Windows PCs and **M1 16 GB** Macs.
  - **Too Heavy (Rose):** Clearly flagged before downloading.
- **Any FOSS Model + First-Class Uncensored / Abliterated Support:** Curated catalog + live **HuggingFace Hub** search with HTTP `Range` resumable downloads and real-time progress bars.
- **Customizable Stealth UI:** Ships in **Stealth Monochrome** (`#0C0D10`) by default with built-in theme presets (**Scylla Violet**, **Obsidian Cyan**) and custom accent overrides.

## Brand Palette

| Ribbon Surface | Hex |
| --- | --- |
| Deepest shadow | `#1E0B5C` |
| Inside faces | `#3519A6` |
| Outer faces | `#5328D6` |
| Front face | `#7440EC` |
| Lightest highlight | `#9466F4` |

## Development

```bash
# Install frontend dependencies
npm install

# Run web preview
npm run dev

# Run frontend typecheck, tests & build
npm run typecheck
npm test
npm run build

# Run Rust core tests
cargo test -p scylla-core --manifest-path src-tauri/Cargo.toml

# Run native Tauri desktop app
npm run tauri dev
```

## Desktop Release Builds

GitHub Actions (`.github/workflows/release.yml`) builds native desktop installers for:

- **Windows (`x86_64-pc-windows-msvc`):** NSIS `.exe` installer (per-user) & `.msi` package + `SHA256SUMS-windows-x64.txt`
- **macOS Apple Silicon (`aarch64-apple-darwin`):** `.dmg` & `.app.tar.gz` (ad-hoc signed) + `SHA256SUMS-macos-arm64.txt`

Trigger manually via **Actions → Desktop Release Builds → Run workflow** for artifact-only beta builds, or push a `v*` tag to create a Draft GitHub Release.

## Architecture

```text
scylla/
├── assets/brand/                 # Preserved 1024x1024 RGBA brand masters + MANIFEST.json
├── .github/workflows/            # ci.yml (web + rust-core + desktop check) & release.yml (Win/macOS)
├── src/
│   ├── components/               # Sidebar, ModelHubView, WorkspaceView, SettingsCustomizerView
│   ├── lib/                      # Eligibility, Catalog, HuggingFace, Agent Loop, Tauri Bridge, Themes
│   └── stores/                   # Zustand studio state (streaming, sidecars, agent loop, MCP)
└── src-tauri/
    ├── crates/scylla-core/       # Headless-testable Rust engine (hardware, eligibility, sidecars, engine, downloads, agent_tools, mcp)
    └── src/                      # Tauri v2 IPC command & event bridge
```

## License

MIT License — see [LICENSE](LICENSE).
