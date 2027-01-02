# VECTRA — Virtual Execution, Control & Task Reasoning Agent

An open-source, standalone **Chrome / Chromium (Manifest V3)** voice, vision, and browser-automation agent created by **Himangshu Sharma** — zero backend server required.

Talk or type to your browser. VECTRA observes the active tab through a **hybrid vision + Set-of-Marks DOM engine** (with passwords, OTPs, and sensitive fields masked before capture), executes routine tasks locally with **0-token fast paths**, moves its own cursor in **Drive** mode, or highlights targets with curved arrows and callouts in **Guide** mode.

## What's New in v2.3.0

- **Generalized Exact Pixel Maze Solver** — Clearance-weighted 8-bucket BFS (Dial's algorithm) with 1px wall-clearance chord pruning and `0.1`-precision rendering (`0` wall hits across circular, rectangular, polygonal, 2-gap closed-center, and inverted dark-mode mazes). Includes stealth 1-frame capture hiding VECTRA's overlay and an instant 0-token fast path for `"draw the maze"`, `"map out this maze"`, `"solve the maze"`, and `"trace this maze"`.
- **Visual Arrow-Linked Workflow Studio** — Dedicated `workflows.html` tab accessible from Settings → Manage Workflows to edit, prune, reorder, and expand consolidated multi-step workflows captured from entire chats.
- **0-Token Gmail Compose & Send** — Fills recipients, subject, and body and clicks send locally in ~0.5s with full confirmation gating before sending.
- **Local JellyKit-Compatible PDF & Image Toolkit** — Browser-local compression to target KB caps (e.g. `20 KB`–`200 KB`), PNG/JPG-to-PDF conversion, resize, passport photo sheets, EXIF stripping, rotation/grayscale, and an organized per-chat **Downloads** drawer — zero bytes uploaded.
- **Google Drive PDF Viewer Scrolling** — Detects inner/overlay PDF scroll containers and page indicators so multi-page PDFs scroll cleanly past page 1 instead of stopping early at the bottom of the outer window.
- **Universal Guide Mode Targeting** — Matches non-sensitive `<input>`/`<textarea>` values, `data-tooltip`, `data-title`, `aria-labelledby`, and `<label for="...">` with a wrong-target guard that refuses to point arrows at unrelated toolbar buttons.
- **Cross-Window Tab Switching & Tab Shield** — Natural-language and acronym-aware tab switching (e.g., `"go to the PDE tab"`) across Chrome windows, native Split View, and hard per-tab **Tab Shield** isolation excluding protected tabs from reads, audits, and actions.
- **Strict VECTRA Identity** — Consistently identifies as **VECTRA**, created by **Himangshu Sharma**, across all cloud/local providers and Live voice sessions.
- **Fast Local Chess Engine (Fair-Play Guarded)** — Zero-dependency PeSTO + iterative-deepening alpha-beta engine (`Perft`-verified) for FEN analysis, hints, puzzles, analysis boards, and bot/computer games — automatically blocked from auto-playing live human-vs-human games on `chess.com` and `lichess.org`.

## Core Features

- **Modern Minimal UI** — Floating Shadow DOM capsule (with smooth media-aware bottom-right AssistiveTouch parking), Side Panel hub, Settings dashboard, and Workflow Studio.
- **Drive vs. Guide Modes**:
  - **Drive**: Animated pointer with click ripples, React/Vue-safe input typing, untruncated Monaco/Ace/CodeMirror buffers via MAIN-world readers, `Step k/N` task plans with premature-completion blocking, dropdown selection, smooth scrolling, Docs toolbar zoom & image sizing, draw.io native XML pasting, Excalidraw diagram drafting, and cross-tab notes.
  - **Guide**: Non-destructive spotlight highlights, curved SVG arrows, numbered step badges, exact maze tracing, and in-video HUD marking.
- **Tiered Multi-Provider BYOM (Zero Backend)**:
  - Google Gemini (`gemini-3.5-flash-lite` primary worker, selective `gemini-4-hydrogen` / `helium` coaching & background audits, Search-grounded Q&A, and **Gemini Live 1** hybrid duplex audio/vision)
  - OpenAI (`gpt-4.1`, `gpt-4.1-mini`, `gpt-4o`, `gpt-4o-mini`, `o4-mini`), Anthropic Claude, OpenRouter, DeepSeek, **Ollama (Local)**, **LM Studio**, and custom OpenAI-compatible endpoints
  - Provider-adaptive Live routing, realistic per-model timeouts, cooldown bypass, and built-in **Test Connection** latency check.
- **Voice, Live Lens & On-Device Hand Gestures**:
  - `"Hey Vectra"` / `"Hi Vectra"` wake-word detection, continuous Web Speech API STT, push-to-talk, optional Whisper STT / OpenAI TTS, live duplex translation, and Action Live camera Lens.
  - Bundled **MediaPipe Tasks Vision** WASM + `gesture_recognizer.task` runs completely on-device (0 API calls) so hand gestures in Control Mode trigger quick actions or saved workflows.
- **Portable `SKILL.md` Workflows** — Import reusable Claude/Antigravity-style `SKILL.md` automations and run them directly via `@mention`, keyword trigger, or host scope.
- **Safety & Privacy Guardrails**:
  - Pre-capture privacy masking over password, card, OTP, and custom CSS selectors, `[REDACTED]` DOM scrubbing, and ephemeral **AES-256-GCM Sensitive Vault** tokens.
  - Confirmation gates for payments, deletes, sending messages/emails, uploads, and auth changes.
  - Per-tab **Tab Shield**, human-override pause (`isTrusted`), **double-`Escape` hard kill-switch**, editable domain blocklist, and **DOM-only** mode.

## Build & Load in Chrome

```bash
npm install
npm run check   # typecheck + build dist/ (8 bundles) + run unit tests
```

1. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`, `arc://extensions`).
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the **`dist/`** folder (or download `vectra-v2.3.0.zip` from GitHub Releases, unzip it, and load the extracted folder).
4. Click the **VECTRA** toolbar icon, open **Settings**, pick a provider (e.g., **Google Gemini** or **Ollama (Local)**), and click **Test Connection**.

### Automated Local Install Helpers

- **macOS / Linux:** `bash scripts/install.sh`
- **Windows (PowerShell):** `powershell -ExecutionPolicy Bypass -File scripts/install.ps1`

### Using Local Ollama (Free & Offline)

```bash
OLLAMA_ORIGINS="chrome-extension://*" OLLAMA_CONTEXT_LENGTH=8192 ollama serve
ollama pull gemma3:4b
```

Then select **Ollama (Local)** in VECTRA Settings and click **Test Connection**.

## Packaging a Release Zip

```bash
npm run check
npm run pack    # validates CWS limits & creates vectra-v2.3.0.zip (excludes *.map)
```

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Alt+Shift+D` | Toggle floating page capsule |
| `Alt+Shift+Space` | Start / stop voice listening |
| `Alt+Shift+S` | Open VECTRA side panel |
| `Alt+Shift+X` | Stop active agent |
| `Esc` × 2 | Hard kill-switch (on any page) |

*(Customize anytime at `chrome://extensions/shortcuts`.)*

## Scripts

- `npm run build` — Bundle extension into `dist/` (8 targets)
- `npm run watch` — Rebuild on source changes
- `npm run typecheck` — Strict TypeScript check (`tsc --noEmit`)
- `npm run build:test && npm test` — Compile and run unit tests with `node:test`
- `npm run test:e2e` — Run real-Chrome CDP E2E tests (`smoke.mjs` & `flows.mjs`)
- `npm run pack` — Validate manifest limits and build `vectra-v<version>.zip`
- `npm run icons` — Regenerate `icons/icon{16,32,48,128}.png`
- `npm run check` — Run typecheck, build, and all unit tests together

## Project Structure

```text
src/
  shared/       52 modules: protocol, providers, safety, vault, maze solver, local PDF/image,
                macros, skills, identity, tab shield, chess engine, verifier & telemetry
  background/   MV3 service worker, AgentOrchestrator, fast paths, capture & MAIN-world bridges
  content/      Shadow DOM overlay, cursor/Guide renderer, DOM engine, voice & site adapters
                (Gmail, Drive PDF scroll, Docs media, Excalidraw, code editors, visual query, chess)
  sidepanel/    Side Panel control hub, Downloads drawer & single-origin voice engine
  workflows/    Dedicated visual arrow-linked Workflow Studio tab
  options/      Settings dashboard (providers, voice, safety, tuning, skills, backup)
  offscreen/    Local PDF/image processor, Whisper STT, OpenAI TTS & Gemini Live duplex socket
  permissions/  One-time microphone & camera permission helper pages
scripts/        esbuild packer, icon generator, and cross-platform installers
tests/          51 unit test suites + real-Chrome CDP E2E tests (tests/e2e/)
```

## License

[MIT](LICENSE) — Privacy policy in [PRIVACY.md](PRIVACY.md).
