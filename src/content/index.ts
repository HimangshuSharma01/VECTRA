import type { ExtMessage, SessionState } from '../shared/types';
import { executeContentAction, findTargetImageInfo, pasteImageIntoPage, wasRecentAgentAction } from './actions';
import { visualGuide } from './cursor';
import { applyCaptureMasks, buildDomSnapshot, clearCaptureMasks } from './dom';
import { FloatingOverlay } from './overlay';
import { ContentVoiceEngine } from './voice';

declare global {
  interface Window {
    __VECTRA_LOADED__?: boolean;
  }
}

if (!window.__VECTRA_LOADED__) {
  window.__VECTRA_LOADED__ = true;

  const safeSend = (message: ExtMessage): void => {
    try {
      if (!chrome.runtime?.id) {
        overlay.setVisible(false);
        return;
      }
      void chrome.runtime.sendMessage(message).catch(() => {});
    } catch {
      // Extension was reloaded while this tab stayed open — silence stale context error
      overlay.setVisible(false);
    }
  };

  let currentState: SessionState | null = null;
  let doubleEscEnabled = true;
  let pauseOnOverride = true;
  let lastEscTime = 0;

  const voice = new ContentVoiceEngine({
    onInterim: (text) => {
      safeSend({ type: 'VECTRA_VOICE_INTERIM', text });
    },
    onFinal: (text) => {
      safeSend({ type: 'VECTRA_VOICE_FINAL', text });
    },
    onState: (isVoiceActive, isSpeaking, error) => {
      safeSend({
        type: 'VECTRA_VOICE_STATE',
        isVoiceActive,
        isSpeaking,
        error,
      });
    },
  });

  const overlay = new FloatingOverlay({
    onSendPrompt: (text) => {
      safeSend({ type: 'VECTRA_RUN_PROMPT', text, source: 'text' });
    },
    onToggleVoice: () => {
      if (voice.isActive() || currentState?.isVoiceActive) {
        safeSend({ type: 'VECTRA_VOICE_STOP' });
      } else {
        safeSend({ type: 'VECTRA_VOICE_START' });
      }
    },
    onToggleTts: () => {
      const next = !(currentState?.ttsEnabled ?? false);
      if (!next) voice.stopSpeaking();
      safeSend({ type: 'VECTRA_SET_TTS', enabled: next });
    },
    onToggleQuiet: () => {
      const next = !(currentState?.quietMode ?? false);
      if (next) voice.stopSpeaking();
      safeSend({ type: 'VECTRA_SET_QUIET_MODE', quiet: next });
    },
    onStop: () => {
      voice.stopSpeaking();
      safeSend({ type: 'VECTRA_STOP', reason: 'Stopped by user.' });
    },
    onSetMode: (mode) => {
      safeSend({ type: 'VECTRA_SET_MODE', mode });
    },
    onConfirm: (confirmId, decision) => {
      safeSend({ type: 'VECTRA_CONFIRM_RESPONSE', confirmId, decision });
    },
    onOpenSidePanel: () => {
      safeSend({ type: 'VECTRA_OPEN_SIDEPANEL' });
    },
    onClearAnnotations: () => {
      visualGuide.clearAnnotations();
      safeSend({ type: 'VECTRA_CLEAR_ANNOTATIONS' });
    },
    onHide: () => {
      voice.cancel();
      voice.stopSpeaking();
      visualGuide.clearAnnotations();
      visualGuide.setScreenBorder('idle', false);
      overlay.setVisible(false);
      safeSend({ type: 'VECTRA_DISMISS_ALL' });
    },
    onDockChange: (anchor) => {
      safeSend({ type: 'VECTRA_SET_DOCK_ANCHOR', anchor });
    },
  });

  // Double-Escape hard kill-switch (Freefall/Skydive signature safety control)
  // Immediately hide the white screen border whenever this tab goes into the background
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      visualGuide.setScreenBorder('idle', false);
    }
  });

  window.addEventListener(
    'keydown',
    (ev) => {
      if (ev.isTrusted && ev.key === 'Escape' && doubleEscEnabled) {
        const now = performance.now();
        if (now - lastEscTime < 520) {
          lastEscTime = 0;
          voice.cancel();
          voice.stopSpeaking();
          visualGuide.clearAnnotations();
          overlay.showToast('Stopped (Esc × 2)', 'warn');
          safeSend({
            type: 'VECTRA_STOP',
            reason: 'Stopped via double Escape kill-switch.',
          });
          return;
        }
        lastEscTime = now;
        return;
      }

      // Pause Drive mode if user starts typing manually (ignore events inside VECTRA overlay)
      if (
        pauseOnOverride &&
        ev.isTrusted &&
        currentState?.status === 'acting' &&
        !wasRecentAgentAction(700) &&
        !(ev.target instanceof Element && ev.target.closest('#vectra-overlay-root'))
      ) {
        safeSend({
          type: 'VECTRA_USER_OVERRIDE',
          reason: 'Paused — you pressed a key.',
        });
      }
    },
    true
  );

  // Only pause Drive mode on intentional user interaction (clicking or typing on the page),
  // never on passive mouse movement / hovering so glancing at the screen doesn't interrupt tasks.
  window.addEventListener(
    'mousedown',
    (ev) => {
      if (!pauseOnOverride || !ev.isTrusted) return;
      if (currentState?.status !== 'acting' || wasRecentAgentAction(650)) return;
      const path = ev.composedPath();
      if (path.some((n) => n instanceof Element && n.id === 'vectra-overlay-root')) return;
      safeSend({
        type: 'VECTRA_USER_OVERRIDE',
        reason: 'Paused — you clicked on the page.',
      });
    },
    true
  );

  // Message handler from background service worker
  chrome.runtime.onMessage.addListener((msg: ExtMessage, _sender, sendResponse) => {
    void (async () => {
      switch (msg.type) {
        case 'VECTRA_PING_CONTENT':
          sendResponse({ ok: true });
          return;
        case 'CONTENT_STATE_SYNC':
          currentState = msg.state;
          if (msg.settings?.safety) {
            doubleEscEnabled = msg.settings.safety.doubleEscKillSwitch;
            pauseOnOverride = msg.settings.safety.pauseOnUserOverride;
          }
          if (msg.settings?.voice) {
            voice.configure({
              lang: msg.settings.voice.speechLang,
              ttsRate: msg.settings.voice.ttsRate,
              ttsVoice: msg.settings.voice.ttsVoice,
              bargeIn: msg.settings.voice.bargeInEnabled,
            });
          }
          overlay.updateState(msg.state);
          sendResponse({ ok: true });
          return;
        case 'CONTENT_SET_OVERLAY':
          overlay.setVisible(msg.visible);
          sendResponse({ ok: true });
          return;
        case 'CONTENT_FOCUS_INPUT':
          overlay.focusInput();
          sendResponse({ ok: true });
          return;
        case 'CONTENT_SNAPSHOT': {
          const snapshot = buildDomSnapshot({
            maskPasswords: msg.maskPasswords,
            customSelectors: msg.customSelectors,
          });
          sendResponse(snapshot);
          return;
        }
        case 'CONTENT_MASK_SENSITIVE':
          await applyCaptureMasks({
            maskPasswords: msg.maskPasswords,
            customSelectors: msg.customSelectors,
            showMarks: msg.showMarks,
          });
          sendResponse({ ok: true });
          return;
        case 'CONTENT_UNMASK_SENSITIVE':
          clearCaptureMasks();
          sendResponse({ ok: true });
          return;
        case 'CONTENT_EXEC_ACTION': {
          const result = await executeContentAction(msg.action);
          sendResponse(result);
          return;
        }
        case 'CONTENT_CLEAR_ANNOTATIONS':
          visualGuide.clearAnnotations();
          sendResponse({ ok: true });
          return;
        case 'CONTENT_FIND_IMAGE_URL': {
          sendResponse(
            findTargetImageInfo({
              id: msg.id,
              label: msg.label,
              x: msg.x,
              y: msg.y,
            })
          );
          return;
        }
        case 'CONTENT_PASTE_IMAGE': {
          const result = await pasteImageIntoPage({
            dataUrl: msg.dataUrl,
            filename: msg.filename,
            svg: msg.svg,
            copyOnly: msg.copyOnly,
          });
          sendResponse(result);
          return;
        }
        case 'CONTENT_VOICE_CONTROL':
          if (msg.command === 'start') voice.start();
          else voice.stop();
          sendResponse({ ok: true });
          return;
        case 'VECTRA_SPEAK':
          voice.speak(msg.text, msg.interrupt);
          sendResponse({ ok: true });
          return;
        case 'VECTRA_STOP_SPEAKING':
          voice.stopSpeaking();
          sendResponse({ ok: true });
          return;
        case 'CONTENT_TOAST':
          overlay.showToast(msg.text, msg.tone ?? 'info');
          sendResponse({ ok: true });
          return;
        default:
          sendResponse({ ok: false });
      }
    })();
    return true;
  });

  // Hydrate initial state on page load
  chrome.runtime
    .sendMessage({ type: 'VECTRA_GET_STATE' })
    .then((res: { state?: SessionState; settings?: { voice?: { speechLang: string; ttsRate: number; ttsVoice: string; bargeInEnabled: boolean }; safety?: { doubleEscKillSwitch: boolean; pauseOnUserOverride: boolean }; tuning?: { autoOpenOverlay: boolean } } } | undefined) => {
      if (!res?.state) return;
      currentState = res.state;
      if (res.settings?.safety) {
        doubleEscEnabled = res.settings.safety.doubleEscKillSwitch;
        pauseOnOverride = res.settings.safety.pauseOnUserOverride;
      }
      if (res.settings?.voice) {
        voice.configure({
          lang: res.settings.voice.speechLang,
          ttsRate: res.settings.voice.ttsRate,
          ttsVoice: res.settings.voice.ttsVoice,
          bargeIn: res.settings.voice.bargeInEnabled,
        });
      }
      if (res.state.overlayVisible || res.settings?.tuning?.autoOpenOverlay) {
        overlay.setVisible(true);
        overlay.updateState(res.state);
      }
    })
    .catch(() => {});
}
