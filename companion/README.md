# VECTRA Optional Native Companion Helper

Chrome MV3 extensions cannot click browser-chrome UI (`+` new tab button, address bar) or emit OS-trusted keystrokes. This scaffold implements the Chrome Native Messaging framing protocol (`ai.vectra.companion`) so an optional local helper can be attached later.

VECTRA works completely without this helper; `src/shared/native-bridge.ts` degrades cleanly when not installed.

## Registering on macOS (Optional)
Create `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/ai.vectra.companion.json`:

```json
{
  "name": "ai.vectra.companion",
  "description": "VECTRA Optional OS Companion",
  "path": "/ABSOLUTE/PATH/TO/companion/vectra-companion.mjs",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://YOUR_EXTENSION_ID/"]
}
```
And add `"nativeMessaging"` to `manifest.json` `permissions` (only when you choose to enable the companion).
