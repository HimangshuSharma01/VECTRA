# VECTRA — Virtual Execution, Control & Task Reasoning Agent

An open-source, standalone **Chrome / Chromium (Manifest V3)** voice and screen-control browser agent—zero backend server required.

Talk or type to your browser. VECTRA observes the active tab through a **hybrid vision + Set-of-Marks DOM engine** (with password/sensitive fields masked before capture), streams actions line-by-line, frames the shared viewport with a moving white border, moves its own cursor in **Drive** mode, or draws highlights, arrows, and step badges in **Guide** mode.

## Features

- **Monochrome Black & White UI** — Minimal high-contrast Side Panel, Settings dashboard, and floating Shadow DOM capsule with zero visual clutter and a Gemini Live-style moving white screen border.
- **Side Panel Hub** — Full transcript & action timeline, quick-start chips, masked screenshot preview, provider switcher, 1-click mute/unmute toggle, and inline safety confirmation cards.
- **Drive vs Guide Modes**:
  - **Drive**: Animated pointer with click ripples, React/Vue-safe native input typing (with smart `SEARCH_BOX` vs `MESSAGE_BOX` vs `code_editor` detection for Ace/Monaco/CodeMirror and anti-search-bar guards), dynamic `Step k/N` Task Plan checklists with premature-completion blocking, dropdown selection, smooth scrolling, split-screen tiling, cross-tab Google Docs notes (`save_notes` / `write_notes`), before/after toggle-state detection, repeat-click loop breaker, keyboard shortcuts, direct cross-site navigation (even from `chrome://newtab`), and multi-tab switching.
  - **Guide**: Never clicks or mutates — draws pulsing white highlight spotlights, curved SVG arrows, numbered step badges, and auto-clamped callouts.
- **Bring Your Own Model (BYOM) — zero backend**:
  - Google Gemini (`gemini-4-hydrogen`, `gemini-helium`, `gemini-3.6-flash`, `gemini-3.5-flash-lite`, plus **Gemini Live 1** hybrid voice/screen duplex)
  - OpenAI (`gpt-4.1`, `gpt-4.1-mini`, `gpt-4o`, `gpt-4o-mini`, `o4-mini`)
  - Anthropic Claude (`claude-sonnet-4-20250514`, `claude-3-7-sonnet-latest`, etc.)
  - OpenRouter, DeepSeek, **Ollama (Local)**, **LM Studio**, and **Custom OpenAI-compatible** endpoints
  - Built-in **Test Connection** button with latency measurement.
- **Voice Pipeline**:
  - **Three voice modes**:
    - **Wake word** (`Wake` pill): say `"Hey Vectra"` or `"Hi Vectra"` to chime, open the floating capsule, and record one command (or run one-shot like *"Hey Vectra, open YouTube"*).
    - **Tap Mic**: toggle continuous **Live Voice** (uses **Gemini Live 1** hybrid duplex when enabled — easy actions like navigate/scroll/keys/split-screen run instantly, while accurate or multi-step tasks auto-route to your top Model ID preset such as `gemini-4-hydrogen`).
    - **Press & Hold Mic**: push-to-talk single command (release to send).
  - Continuous **Web Speech API** STT running inside the Side Panel origin (one-time mic permission for all websites, 2.2s silence grace timer, voice stop phrases).
  - Optional **OpenAI Whisper STT + OpenAI TTS**, natural browser voice picker with Preview, and opt-in **Gemini Live 1 Hybrid Duplex** WebSocket streaming (masked 960px frames).
  - Audio replies (TTS) default to **off** (silent chat mode); toggle anytime with the header Speaker icon.
- **Safety & Privacy Guardrails**:
  - Pre-capture privacy masking over password, credit-card, OTP, and custom CSS selector fields (including open Shadow DOMs & same-origin iframes), plus `[REDACTED]` DOM values and secret pattern scrubbing.
  - Confirmation gates for payments, deletes, sending messages/emails/forms (including Enter-to-send on messaging sites), auth changes, file transfers, and optional cross-domain navigation.
  - Human-override auto-pause on intentional click or typing (`isTrusted`, passive mouse hover won't interrupt), **double-`Escape` hard kill-switch**, editable domain blocklist, and **DOM-only** mode.

## Build & Load in Chrome

```bash
npm install
npm run check   # typecheck + build dist/ + run unit tests
```

1. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`, `arc://extensions`).
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the **`dist/`** folder.
4. Click the **VECTRA** toolbar icon to open the Side Panel, click the **gear icon**, choose a provider (e.g., **Google Gemini** with a free key from Google AI Studio, or **Ollama (Local)**), and click **Test Connection**.

### Using Local Ollama (Free & Offline)

Start Ollama allowing Chrome extension origins:

```bash
OLLAMA_ORIGINS="chrome-extension://*" OLLAMA_CONTEXT_LENGTH=8192 ollama serve
ollama pull gemma3:4b
```

Then select **Ollama (Local)** in VECTRA Settings and click **Test Connection**.

## Packaging for Chrome Web Store / Edge Add-ons

```bash
npm run check
cd dist
zip -r ../vectra-v1.2.0.zip . -x "*.map"
```

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Alt+Shift+D` | Toggle floating page capsule |
| `Alt+Shift+Space` | Start / stop voice listening |
| `Alt+Shift+S` | Open VECTRA side panel |
| `Alt+Shift+X` | Stop active agent |
| `Esc` × 2 | Hard kill-switch (on any page) |

*(Shortcuts can be customized anytime at `chrome://extensions/shortcuts`.)*

## Scripts

- `npm run build` — Bundle extension into `dist/`
- `npm run watch` — Rebuild on source changes
- `npm run typecheck` — Strict TypeScript check (`tsc --noEmit`)
- `npm run build:test && npm test` — Compile and run unit tests with `node:test`
- `npm run icons` — Regenerate monochrome `icons/icon{16,32,48,128}.png`
- `npm run check` — Run typecheck, build, and tests together

## Project Structure

```text
src/
  shared/       Types, BYOM provider catalog, storage, safety engine, NDJSON protocol, LLM client
  background/   MV3 service worker, stateful AgentOrchestrator, masked screenshot capture
  content/      Shadow DOM floating capsule, moving white border, cursor & Guide overlays, DOM engine, actions, voice
  sidepanel/    Side Panel control hub, single-origin voice engine & live transcript
  options/      Settings dashboard (providers, voice, safety, tuning, backup)
  offscreen/    MV3 offscreen audio engine (Whisper STT, OpenAI TTS, Gemini Live duplex WebSocket)
  permissions/  One-time microphone permission helper page
tests/          Unit tests for streaming parser, safety classifier, redactor, and LLM builders
```

## License

[MIT](LICENSE) — Privacy policy in [PRIVACY.md](PRIVACY.md).
