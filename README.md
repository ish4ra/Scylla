<p align="center">
  <img src="assets/readme/aurora-hero.svg" width="100%" alt="Scylla — Zero-Setup Studio for Uncensored Local LLMs &amp; Multimodal AI" />
</p>

<table align="center">
  <tr>
    <td align="center" width="128">
      <img src="assets/brand/Scylla_Aurora_icon_1024.png" width="96" alt="Scylla Aurora Icon" />
    </td>
    <td>
      <strong>Scylla</strong> is a zero-setup native desktop studio built on <strong>Tauri v2 (Rust) + React 19</strong> for running <strong>uncensored local LLMs &amp; multimodal AI</strong> completely offline on your own hardware — unifying Chat, Coding Agents, Autonomous Tool Loops, Model Context Protocol (MCP) integrations, and headless Image &amp; Video generation behind real-time hardware eligibility scoring.
      <br/><br/>
      <a href="#why-scylla">Philosophy</a> &nbsp;·&nbsp;
      <a href="#architecture--live-signal-topology">Topology</a> &nbsp;·&nbsp;
      <a href="#auto-managed-sidecar-runtimes">Sidecars</a> &nbsp;·&nbsp;
      <a href="#hardware-eligibility-engine">Hardware Engine</a> &nbsp;·&nbsp;
      <a href="#workspace-agent-loop--mcp-client">Agent &amp; MCP</a> &nbsp;·&nbsp;
      <a href="#scylla-aurora-design-system">Aurora Brand</a> &nbsp;·&nbsp;
      <a href="#development--build-guide">Build Guide</a>
    </td>
  </tr>
</table>

<p align="center">
  <img src="assets/readme/aurora-divider.svg" width="100%" alt="" />
</p>

## Why Scylla

Most local AI stacks force you to juggle half a dozen disconnected tools — a terminal for `llama-server`, another Python environment for `ComfyUI`, manual CUDA/Metal flags, trial-and-error out-of-memory crashes when guessing quantizations, and zero native coding-agent safety gates.

Scylla collapses the entire local LLM &amp; multimodal AI workflow into a single fast desktop binary:

| Pillar | What Scylla Does Automatically |
| :--- | :--- |
| **Zero-Setup Local Runtimes** | Auto-provisions hardware-matched `llama-server` binaries (including Windows `cudart` DLLs), isolated Apple Silicon `MLX` virtual environments, and headless `ComfyUI` media pipelines under `~/.scylla/runtimes/`. |
| **Honest Hardware Scoring** | Scans CPU cores, System RAM, NVIDIA `CUDA` (`nvidia-smi`), AMD `ROCm`/`Vulkan`, Apple Silicon Unified Memory, and free disk space — then classifies every local LLM &amp; diffusion model as **Smooth**, **Shape (Playable)**, or **Too Heavy** *before* you download a single gigabyte. |
| **First-Class Uncensored / Abliterated FOSS** | Built-in curated catalog + live **HuggingFace Hub** discovery with one-click **Best for My Device**, **Uncensored Only**, **Smooth Only**, and **Smooth + Shape** filters and HTTP `Range` resumable downloads. |
| **True Live SSE Streaming** | Token-by-token OpenAI-compatible SSE streaming with live `tok/s` telemetry, stateful streaming `<think>...</think>` reasoning isolation, mid-generation **Stop/Cancel**, and native + Hermes/Qwen XML `<tool_call>` parsing. |
| **Sandboxed Coding Agent + MCP** | Multi-turn local agent loop with canonical path-jailed workspace tools, real unified diff **Approve / Reject** gates, 60-second guarded shell execution, and a persistent JSON-RPC 2.0 **Model Context Protocol (MCP)** client (`stdio` &amp; `HTTP`). |
| **Zero-Node-Graph Media Studio** | Generates images &amp; videos through headless `ComfyUI` workflows (with automatic `--lowvram` offloading on 4–6 GB GPUs) and renders outputs directly inside the conversation stream. |

<p align="center">
  <img src="assets/readme/aurora-divider.svg" width="100%" alt="" />
</p>

## Architecture &amp; Live Signal Topology

<p align="center">
  <img src="assets/readme/engine-topology.svg" width="100%" alt="Scylla Live Signal Architecture Topology" />
</p>

Scylla separates its headless-testable Rust engine (`src-tauri/crates/scylla-core`) from the Tauri v2 desktop bridge (`src-tauri/src/lib.rs`) and React 19 UI (`src/`). That keeps every critical invariant — hardware detection, memory/layer math, Zip Slip archive extraction, SSE stream parsing, workspace sandbox path canonicalization, unified diffs, and MCP JSON-RPC framing — 100% unit-testable across Ubuntu, Windows, and macOS CI runners.

### Runtime Data &amp; Storage Layout (`~/.scylla/`)

```text
~/.scylla/
├── models/                   # Resumable GGUF / Safetensors weights (*.part while downloading)
├── runtimes/
│   ├── llama-server/         # Hardware-matched ggml-org/llama.cpp binary (+ Windows cudart DLLs)
│   ├── mlx-venv/             # Isolated Apple Silicon Python venv (mlx-lm OpenAI server)
│   └── comfyui/              # Isolated ComfyUI repo + .venv + backend-matched PyTorch
└── mcp_servers.json          # Persistent MCP server registry (stdio & Streamable HTTP)
```

<p align="center">
  <img src="assets/readme/aurora-divider.svg" width="100%" alt="" />
</p>

## Auto-Managed Sidecar Runtimes

Managed by [`sidecars.rs`](src-tauri/crates/scylla-core/src/sidecars.rs) via a thread-safe `SidecarManager` held in Tauri state — every spawned child process is cleanly terminated on stop or application exit (`RunEvent::Exit`).

### 1. `llama-server` (`ggml-org/llama.cpp` · Port `11439`)
- Queries the official `ggml-org/llama.cpp` GitHub Releases API and selects the exact archive for your hardware:
  - **Windows + NVIDIA CUDA:** Downloads both `bin-win-cuda-*-x64.zip` **and** the matching `cudart-llama-bin-win-cuda-*-x64.zip` runtime DLL pack so GPU inference works immediately without installing the multi-gigabyte CUDA Toolkit.
  - **Windows + Vulkan / CPU:** Automatically selects `bin-win-vulkan-x64` or `bin-win-cpu-x64`.
  - **macOS Apple Silicon:** Selects `bin-macos-arm64` (Metal GPU accelerated).
  - **Linux:** Selects `bin-ubuntu-vulkan-x64` / `bin-ubuntu-x64`.
- Extracts archives in pure Rust (`zip` + `flate2`/`tar`) with strict **Zip Slip** path traversal protection (`sanitize_archive_path`).
- Launches models directly from Model Hub with hardware-computed `-ngl <layers>`, context window `-c`, `--metrics`, and `--jinja` enabled for reliable local tool calling.

### 2. Apple Silicon `MLX` (`mlx-lm` · Port `11440`)
- On M1/M2/M3/M4 Macs (`macos` + `aarch64`), provisions an isolated Python virtual environment at `~/.scylla/runtimes/mlx-venv` and installs `mlx-lm`.
- Serves native Apple Unified Memory weights through `mlx_lm.server` over an OpenAI-compatible `/v1/chat/completions` endpoint.

### 3. Headless `ComfyUI` Media Engine (Port `8188`)
- Clones `comfyanonymous/ComfyUI`, creates an isolated `.venv`, installs the matching PyTorch build (`cu124` for NVIDIA CUDA, `rocm6.2` for Linux AMD, default MPS/CPU for macOS), and launches with `--disable-auto-launch`.
- Automatically appends `--lowvram` on 4–6 GB VRAM cards (such as GTX 1650 Super 4 GB + 32 GB RAM) and `--cpu` when no discrete GPU is present.
- Submits clean standard txt2img workflows to `/prompt`, polls `/history/{prompt_id}`, downloads rendered images via `/view`, and streams them directly into the workspace chat card as inline previews — **zero node graphs exposed**.

### 4. Auto-Detection of Existing Local Engines
Already running **Ollama** (`:11434`), **LM Studio** (`:1234`), external **llama.cpp** (`:8080`), or **ComfyUI** (`:8188`)? Scylla detects them automatically on startup alongside its built-in managed runtimes.

<p align="center">
  <img src="assets/readme/aurora-divider.svg" width="100%" alt="" />
</p>

## Hardware Eligibility Engine

<p align="center">
  <img src="assets/readme/hardware-tiers.svg" width="100%" alt="Scylla Hardware Eligibility Matrix" />
</p>

Every model in both the curated catalog and live HuggingFace search results is scored deterministically by [`eligibility.rs`](src-tauri/crates/scylla-core/src/eligibility.rs) (mirrored in [`src/lib/eligibility.ts`](src/lib/eligibility.ts) for instant browser-preview simulation):

- **Memory Footprint Formula:** Computes total required memory from weight size + KV cache (`(context / 4096) × (params_b × 0.045)`, clamped `0.35–3.2 GB`) + `0.65 GB` runtime scratchpad.
- **Tier Classification:**
  - **Smooth:** Fits cleanly inside dedicated VRAM (`CUDA`/`ROCm`/`Vulkan`) or Apple Silicon Unified Memory headroom (`74%` budget) with high estimated `tok/s`.
  - **Shape (Playable):** Fits via automatic **Hybrid GPU + System RAM offload** (computes exact `-ngl` layer count) or `--lowvram` diffusion offload — calibrated specifically so real-world machines like **4 GB VRAM + 32 GB RAM** Windows PCs and **M1 16 GB** Macs know exactly what runs smoothly vs. playable.
  - **Too Heavy:** Clearly flagged before downloading so you never waste bandwidth on weights your device cannot hold.

<p align="center">
  <img src="assets/readme/aurora-divider.svg" width="100%" alt="" />
</p>

## Live SSE Streaming &amp; Uncensored Tool Calling

Powered by [`engine.rs`](src-tauri/crates/scylla-core/src/engine.rs):

- **Real-Time Token Streaming:** Streams `/v1/chat/completions` with `"stream": true` and `"stream_options": { "include_usage": true }`, emitting `scylla://chat-stream` events with live `tok/s` calculation.
- **Stateful `<think>` Reasoning Splitter (`StreamThinkSplitter`):** Separates reasoning traces cleanly in real time even when `<think>` or `</think>` tags are split across arbitrary SSE chunk boundaries (e.g., `"<th"` + `"ink>"`), while also supporting native `delta.reasoning_content` (DeepSeek R1, Qwen3, `llama.cpp`).
- **Mid-Stream Cancellation (`StreamCancelRegistry`):** Clicking **Stop** triggers an atomic cancellation flag keyed by `request_id`, halting token streaming immediately.
- **Dual Tool-Call Extraction:** Assembles incremental OpenAI `delta.tool_calls` fragments **and** automatically extracts Hermes 3 / Qwen inline XML `<tool_call>{"name": "...", "arguments": {...}}</tool_call>` blocks when uncensored local models emit XML tool tags.

<p align="center">
  <img src="assets/readme/aurora-divider.svg" width="100%" alt="" />
</p>

## Workspace Agent Loop &amp; MCP Client

Scylla turns local coding &amp; agentic LLMs into a safe, human-in-the-loop engineering studio ([`agent_tools.rs`](src-tauri/crates/scylla-core/src/agent_tools.rs), [`mcp.rs`](src-tauri/crates/scylla-core/src/mcp.rs), [`agentLoop.ts`](src/lib/agentLoop.ts)):

| Tool | Execution Policy | Security Invariant |
| :--- | :--- | :--- |
| `list_files` | Auto-runs (read-only) | Canonical root containment; skips `.git`, `node_modules`, `target`, `dist`, `.venv` |
| `read_file` | Auto-runs (read-only) | Rejects absolute paths &amp; `..` traversal before touching disk |
| `search_files` | Auto-runs (read-only) | Sandboxed case-insensitive scan with 1 MB per-file cap |
| `write_file` | **Paused — Approve / Reject** | Generates a real unified diff via `similar` before writing; creates nested dirs inside sandbox only |
| `run_shell` | **Paused — Approve / Reject** | Runs inside canonical workspace root with 60s timeout &amp; stdout/stderr truncation guard |
| `mcp__<server>__<tool>` | **Paused — Approve / Reject** | Executes via JSON-RPC 2.0 (`protocolVersion: 2024-11-05`) over `stdio` or `HTTP` |

### Connecting MCP Servers
Add servers directly inside **Customize → MCP Tool Servers** (persisted to `~/.scylla/mcp_servers.json`):

```json
[
  {
    "id": "filesystem",
    "name": "Local Filesystem MCP",
    "transport": "stdio",
    "command": "npx",
    "args": ["-y", "@modelcontextprotocol/server-filesystem", "."],
    "env": {},
    "enabled": true
  },
  {
    "id": "custom-http",
    "name": "Local HTTP MCP Bridge",
    "transport": "http",
    "url": "http://127.0.0.1:3001/mcp",
    "args": [],
    "env": {},
    "enabled": true
  }
]
```

Click **Discover Tools** to probe `tools/list` live; discovered tools are automatically merged into the agent's OpenAI tool schema as `mcp__<server_id>__<tool_name>` and gated behind interactive approval cards.

<p align="center">
  <img src="assets/readme/aurora-divider.svg" width="100%" alt="" />
</p>

## Scylla Aurora Design System

<p align="center">
  <img src="assets/readme/aurora-palette-strip.svg" width="100%" alt="Scylla Aurora Exact Brand Palette" />
</p>

Scylla ships in **Stealth Monochrome** (`#0C0D10` canvas, `#15171C` surface, `#E4E4E7` ink) by default for distraction-free focus, alongside built-in **Scylla Aurora** (`#8162E8` primary, `#A688F3` hover/glow, `#2A89A0` secondary/live status dot, `#205E73` dark borders) and **Aurora Deep Teal** presets plus custom accent overrides.

| Role | Hex | Logo Share | UI Application |
| :--- | :--- | :---: | :--- |
| **Background** | `#000000` | — | Pure OLED icon canvas &amp; obsidian backdrops |
| **Deep Teal Shadow** | `#0D4A4B` | 16% | Deep ambient shading &amp; media gradient floor |
| **Teal Back Strands** | `#205E73` | 16% | Borders, dividers, and dark structural accents |
| **Teal-Blue Transition** | `#2A89A0` | 9% | Secondary accent — links &amp; "running locally" status dot |
| **Indigo Transition** | `#544BC8` | 11% | Spectrum bridge between teal &amp; violet strands |
| **Violet Front Strands** | `#8162E8` | 23% | Primary action buttons, active tabs, progress fills |
| **Violet Highlight** | `#A688F3` | 24% | Hover states, streaming cursor glow, active tags |

> Original brand masters are preserved byte-for-byte in [`assets/brand/`](assets/brand/MANIFEST.json) with SHA-256 verification. Previous v1 purple ribbon icons are archived in [`assets/brand/archive-purple-v1/`](assets/brand/archive-purple-v1/MANIFEST.json).

<p align="center">
  <img src="assets/readme/aurora-divider.svg" width="100%" alt="" />
</p>

## Development &amp; Build Guide

### Prerequisites
- **Node.js 22+** and **npm**
- **Rust stable toolchain** (`rustup`, `cargo`)
- Platform WebView prerequisites for **Tauri v2** (WebView2 on Windows, Xcode Command Line Tools on macOS)

### Local Commands

```bash
# 1. Install frontend dependencies
npm ci

# 2. Run browser preview (with built-in hardware profile simulator)
npm run dev

# 3. Run TypeScript checks, Vitest suite & Vite production build
npm run typecheck
npm test
npm run build

# 4. Run Rust core unit tests (hardware, eligibility, sidecars, SSE, diffs, MCP)
cargo test -p scylla-core --manifest-path src-tauri/Cargo.toml

# 5. Launch native Tauri v2 desktop studio
npm run tauri dev
```

### Desktop Release Builds (Windows &amp; macOS)

GitHub Actions ([`.github/workflows/release.yml`](.github/workflows/release.yml)) produces signed/checksummed native installers:

| Platform | Target | Output Bundles | Notes |
| :--- | :--- | :--- | :--- |
| **Windows (x64)** | `x86_64-pc-windows-msvc` | NSIS `.exe` + `.msi` + `SHA256SUMS` | Per-user NSIS install mode (`currentUser`) — no admin UAC required |
| **macOS (Apple Silicon)** | `aarch64-apple-darwin` | `.dmg` + `.app.tar.gz` + `SHA256SUMS` | Ad-hoc signed for M1/M2/M3/M4 (`macOS 13.0+`) |

> **macOS First-Launch Note (Ad-Hoc Signed Builds):** If macOS Gatekeeper warns that Scylla is from an unidentified developer, drag `Scylla.app` to `/Applications` and run once in Terminal:
> ```bash
> xattr -cr /Applications/Scylla.app
> ```

---

<details>
<summary><strong>Full Repository Map &amp; Tauri v2 IPC Reference (28 Commands)</strong></summary>

### Repository Layout

```text
scylla/
├── .github/workflows/
│   ├── ci.yml                              # Frontend + cross-platform Rust tests + Win/macOS Tauri check
│   └── release.yml                         # Windows x64 (.exe/.msi) & macOS arm64 (.dmg) desktop builds
├── assets/
│   ├── brand/                              # Scylla Aurora 1024px RGBA masters + MANIFEST.json + archive-purple-v1/
│   └── readme/                             # Custom animated Aurora SVG modules (hero, topology, hardware, palette)
├── public/brand/                           # Web & app runtime icons (scylla-icon.png, scylla-mark.png)
├── src/
│   ├── components/
│   │   ├── Sidebar.tsx                     # Navigation, threads, live local hardware status pill
│   │   ├── ModelHubView.tsx                # Curated + HuggingFace search, eligibility filters, progress, Load
│   │   ├── WorkspaceView.tsx               # Streaming chat, <think>, diff Approve/Reject, media previews
│   │   └── SettingsCustomizerView.tsx      # Sidecar auto-installer, MCP manager, Aurora theme customizer
│   ├── lib/
│   │   ├── catalog.ts                      # Curated uncensored & FOSS LLM / Vision / Image / Video registry
│   │   ├── eligibility.ts                  # Hardware eligibility & -ngl solver (frontend mirror)
│   │   ├── huggingface.ts                  # Live HuggingFace Hub search + quantization selector
│   │   ├── agentLoop.ts                    # Combined workspace + MCP tool schemas & argument parser
│   │   ├── tauriBridge.ts                  # Typed Tauri v2 IPC + event listeners + preview fallback
│   │   └── themes.ts                       # Stealth Monochrome, Scylla Aurora, Aurora Deep Teal presets
│   ├── stores/useStudioStore.ts            # Zustand state, live SSE handlers, multi-turn agent loop
│   └── types/scylla.ts                     # End-to-end TypeScript domain contracts
└── src-tauri/
    ├── icons/                              # Native 32/128/256/512 PNG, multi-res icon.ico & Retina icon.icns
    ├── tauri.conf.json                     # Tauri v2 app & bundle configuration
    ├── src/lib.rs                          # 28 Tauri IPC commands + SidecarManager & StreamCancelRegistry
    └── crates/scylla-core/src/
        ├── hardware.rs                     # OS, CPU, RAM, NVIDIA/AMD/Apple Silicon GPU & disk scanner
        ├── eligibility.rs                  # Smooth / Shape / Too Heavy + hybrid -ngl & --lowvram math
        ├── sidecars.rs                     # llama-server, MLX & ComfyUI provisioner + headless media API
        ├── downloads.rs                    # HTTP Range resumable HuggingFace weight downloader
        ├── engine.rs                       # Live SSE streaming, StreamThinkSplitter, OpenAI + XML tool calls
        ├── agent_tools.rs                  # Sandboxed workspace list/read/search/diff/write/shell tools
        └── mcp.rs                          # Persistent JSON-RPC 2.0 MCP client (stdio & HTTP)
```

### Tauri v2 IPC Command Surface
- **Hardware &amp; Eligibility:** `scan_hardware`, `evaluate_model_eligibility`
- **Sidecars &amp; Media:** `detect_runtimes`, `inspect_sidecars`, `provision_sidecar`, `start_llama_server`, `start_mlx_server`, `start_comfyui`, `stop_sidecar`, `run_comfyui_media`
- **Streaming Inference:** `run_chat_completion`, `run_chat_completion_stream`, `cancel_chat_stream`
- **Models &amp; Downloads:** `list_installed_models`, `download_hf_model`, `delete_installed_model`
- **Workspace Agent Tools:** `list_workspace_files`, `search_workspace_files`, `read_workspace_file`, `preview_file_diff`, `write_workspace_file`, `run_workspace_command`, `get_builtin_agent_tools`
- **MCP Client:** `list_mcp_servers`, `upsert_mcp_server`, `remove_mcp_server`, `list_mcp_server_tools`, `call_mcp_tool`

</details>

---

## License

MIT License — see [LICENSE](LICENSE).
