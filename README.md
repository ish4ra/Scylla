<p align="center">
  <img src="assets/brand/Studio_icon_OLED_1024.png" width="112" alt="Scylla Icon" />
</p>

<h1 align="center">Scylla</h1>

<p align="center">
  <strong>All-in-one local, uncensored AI Agent Studio</strong> — Chat, Coding Agent, Autonomous Agent, Image &amp; Video generation in one zero-setup desktop app with real-time hardware eligibility scanning.
</p>

---

## Core Highlights

- **Zero-Setup Local Studio:** Clean Antigravity / Claude-inspired desktop interface built on **Tauri v2 (Rust) + React 19 + Tailwind CSS v4**. Auto-detects existing local runtimes (`Ollama`, `LM Studio`, `llama-server`, `ComfyUI`) and orchestrates local OpenAI-compatible inference without terminal setup.
- **Automatic Hardware Scanner (`scylla-core`):** Scans CPU cores, System RAM, Apple Silicon Unified Memory (`Metal / MLX`), NVIDIA (`CUDA` via `nvidia-smi`), AMD (`ROCm / Vulkan`), and disk space.
- **Smart Eligibility Tiers (`Smooth` / `Shape` / `Too Heavy`):**
  - **Smooth (Emerald):** Full GPU or Apple Silicon Unified Memory acceleration.
  - **Shape / Playable (Amber):** Automatic hybrid GPU + System RAM offload (`-ngl` layer recommendations) or `--lowvram` media execution — calibrated for real-world hardware like **4 GB VRAM + 32 GB RAM** Windows PCs and **M1 16 GB** Macs.
  - **Too Heavy (Rose):** Clearly flagged before downloading.
- **Any FOSS Model + First-Class Uncensored / Abliterated Support:**
  - Curated catalog across **Chat**, **Coding**, **Agentic (Tool-Use)**, **Vision**, **Image**, **Video**, and **Audio**.
  - Live **HuggingFace Hub** search with one-click **Best for My Device**, **Uncensored Only**, **Smooth Only**, and **Smooth + Shape** filters.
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

# Run frontend tests & build
npm run typecheck
npm test
npm run build

# Run Rust core tests
cargo test -p scylla-core --manifest-path src-tauri/Cargo.toml

# Run native Tauri desktop app
npm run tauri dev
```

## Architecture

```text
scylla/
├── assets/brand/                 # Preserved 1024x1024 RGBA brand masters + MANIFEST.json
├── src/
│   ├── components/               # Sidebar, ModelHubView, WorkspaceView, SettingsCustomizerView
│   ├── lib/                      # Eligibility engine, Curated catalog, Live HuggingFace client, Themes
│   └── stores/                   # Zustand studio state
└── src-tauri/
    ├── crates/scylla-core/       # Headless-testable Rust engine (hardware, eligibility, engine, downloads, agent_tools)
    └── src/                      # Tauri v2 IPC command bridge
```

## License

MIT License — see [LICENSE](LICENSE).
