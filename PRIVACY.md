# Privacy Policy — VECTRA

**Effective Date:** December 23, 2026

**VECTRA** (*Virtual Execution, Control & Task Reasoning Agent*) is an open-source, client-side Chrome extension with **no developer backend, no analytics, and no telemetry**.

## Data Storage
- Settings, preferences, domain blocklists, and any API keys you enter are stored **locally on your device** using `chrome.storage.local`.
- Session transcripts and temporary overlay state are stored in memory / `chrome.storage.session` and cleared when you click the clear button or close the browser.

## Data Sent to Third Parties
- When you submit a voice or text task, VECTRA sends the compact DOM snapshot of the active tab—and, when vision is enabled, a compressed viewport screenshot with password, payment, OTP, and custom-selector fields masked—**directly from your browser to the AI provider you configured** (e.g., Google Gemini, OpenAI, Anthropic, OpenRouter, DeepSeek, or your own local Ollama / LM Studio server).
- If you enable optional cloud voice engines (OpenAI Whisper/TTS or Gemini Live), audio is streamed directly to that provider using your own API key.
- If you use **DOM-only privacy mode** or **local Ollama**, no screenshots or data leave your computer.

## Permissions Used
- `activeTab`, `tabs`, `scripting`, `<all_urls>`: Read interactive elements, capture visible tab screenshots (with sensitive fields masked), display the floating capsule/border/annotations, and execute actions requested by you.
- `storage`: Persist your settings, API keys, and safety blocklists locally.
- `sidePanel`: Display the VECTRA Side Panel control hub and run single-origin microphone recognition.
- `offscreen`: Handle optional Whisper audio recording, OpenAI TTS playback, and Gemini Live duplex audio.

## Security Safeguards
- Password, credit card, OTP, and user-defined selectors are masked before screenshots and redacted (`[REDACTED]`) in DOM snapshots.
- High-risk actions (payments, deletions, sending messages/emails, authentication changes, uploads/downloads) require explicit user confirmation.
- Pre-populated domain blocklist prevents operation on listed sensitive sites.

## Contact
Questions or issues can be opened at https://github.com/HimangshuSharma01/VECTRA/issues.
