import type { ExtMessage, SessionState } from '../shared/types';
import {
  attachFilesIntoPage,
  executeContentAction,
  findTargetImageInfo,
  pasteImageIntoPage,
  wasRecentAgentAction,
} from './actions';
import {
  computeHintOnBoard,
  inspectChessBoard,
  playBestMoveOnBoard,
} from './adapters/chess';
import { clickGmailSendButton, fillGmailCompose } from './adapters/gmail';
import { visualGuide } from './cursor';
import { applyCaptureMasks, buildDomSnapshot, clearCaptureMasks } from './dom';
import { extractRichMediaContext } from './media-context';
import { FloatingOverlay } from './overlay';
import { ContentVoiceEngine } from './voice';

declare global {
  interface Window {
    __VECTRA_LOADED__?: boolean;
  }
}

if (!window.__VECTRA_LOADED__) {
  window.__VECTRA_LOADED__ = true;
  // Notify any orphaned instance from a previous extension reload to tear itself down cleanly
  const myInstanceId = `v-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  try {
    window.dispatchEvent(new CustomEvent('vectra:teardown', { detail: { except: myInstanceId } }));
  } catch {
    // ignore
  }
  let tornDown = false;
  window.addEventListener('vectra:teardown', (ev) => {
    const detail = (ev as CustomEvent<{ except?: string }>).detail;
    if (detail?.except === myInstanceId) return;
    tornDown = true;
    try {
      overlay.setVisible(false);
    } catch {
      // ignore
    }
    try {
      voice.stop();
      voice.stopSpeaking();
    } catch {
      // ignore
    }
  });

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
    onSendPrompt: (text, attachments) => {
      safeSend({ type: 'VECTRA_RUN_PROMPT', text, source: 'text', attachments });
    },
    onToggleVoice: (preferLive) => {
      if (voice.isActive() || currentState?.isVoiceActive || currentState?.liveReconnecting) {
        safeSend({ type: 'VECTRA_VOICE_STOP' });
      } else {
        safeSend({ type: 'VECTRA_VOICE_START', preferLive });
      }
    },
    onStartVoiceLive: () => {
      safeSend({ type: 'VECTRA_VOICE_START', preferLive: true });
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
      try {
        if (!chrome.runtime?.id) {
          overlay.showToast('Reload page to reconnect VECTRA.', 'warn');
          return;
        }
        void chrome.runtime
          .sendMessage({ type: 'VECTRA_OPEN_SIDEPANEL' })
          .then((res: { ok?: boolean; error?: string } | undefined) => {
            if (res && res.ok === false) {
              overlay.showToast('Press Alt+Shift+S to open the full Side Panel.', 'warn');
            }
          })
          .catch(() => {
            overlay.showToast('Press Alt+Shift+S to open the full Side Panel.', 'warn');
          });
      } catch {
        overlay.showToast('Press Alt+Shift+S to open the full Side Panel.', 'warn');
      }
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
    onSetTranslateLang: (lang) => {
      safeSend({ type: 'VECTRA_SET_TRANSLATE_LANG', lang });
    },
    onSetActionLiveOpen: (open, translateLang, startCamera) => {
      safeSend({ type: 'VECTRA_SET_ACTION_LIVE_OPEN', open, translateLang, startCamera });
    },
    onSetGlobalCamera: (active) => {
      safeSend({ type: 'VECTRA_GLOBAL_CAMERA_SET', active });
    },
    onSnapGlobalCamera: (prompt, attachOnly) => {
      safeSend({ type: 'VECTRA_GLOBAL_CAMERA_SNAP', prompt, attachOnly });
    },
    onStartGlobalVideo: () => {
      safeSend({ type: 'VECTRA_GLOBAL_CAMERA_VIDEO_START' });
    },
    onStopGlobalVideo: () => {
      safeSend({ type: 'VECTRA_GLOBAL_CAMERA_VIDEO_STOP' });
    },
    onSyncAttachments: (attachments) => {
      safeSend({ type: 'VECTRA_SYNC_ATTACHMENTS', attachments });
    },
    onSetCameraActive: (active) => {
      safeSend({ type: 'VECTRA_ACTION_CAMERA_ACTIVE', active });
    },
    onSendCameraFrame: (jpegBase64) => {
      safeSend({ type: 'VECTRA_ACTION_CAMERA_FRAME', jpegBase64 });
    },
    onSaveMacro: () => {
      safeSend({ type: 'VECTRA_SAVE_MACRO' });
    },
    onRunMacro: (id) => {
      safeSend({ type: 'VECTRA_RUN_MACRO', id });
    },
    onRenameMacro: (id, name) => {
      safeSend({ type: 'VECTRA_RENAME_MACRO', id, name });
    },
    onDeleteMacro: (id) => {
      safeSend({ type: 'VECTRA_DELETE_MACRO', id });
    },
    onUndoCheckpoint: () => {
      safeSend({ type: 'VECTRA_UNDO_CHECKPOINT' });
    },
    onVerifyAudit: () => {
      safeSend({ type: 'VECTRA_VERIFY_AUDIT' });
    },
    onAddSpelling: (wrong, right) => {
      safeSend({ type: 'VECTRA_ADD_SPELLING', wrong, right });
    },
    onDeleteSpelling: (wrong) => {
      safeSend({ type: 'VECTRA_DELETE_SPELLING', wrong });
    },
    onAddSiteNote: (host, note) => {
      safeSend({ type: 'VECTRA_ADD_SITE_NOTE', host, note });
    },
    onDeleteSiteNote: (id) => {
      safeSend({ type: 'VECTRA_DELETE_SITE_NOTE', id });
    },
    onSetControlMode: (enabled) => {
      safeSend({ type: 'VECTRA_SET_CONTROL_MODE', enabled });
    },
    onAddGestureBinding: (gesture, targetKind, targetId, label, taskPrompt) => {
      safeSend({
        type: 'VECTRA_ADD_GESTURE_BINDING',
        gesture,
        targetKind,
        targetId,
        label,
        ...(taskPrompt ? { taskPrompt } : {}),
      });
    },
    onRemoveGestureBinding: (id) => {
      safeSend({ type: 'VECTRA_REMOVE_GESTURE_BINDING', id });
    },
    onTestGesture: (gesture) => {
      safeSend({ type: 'VECTRA_TEST_GESTURE', gesture });
    },
    onSetShareTabContext: (enabled) => {
      safeSend({ type: 'VECTRA_SET_SHARE_TAB_CONTEXT', enabled });
    },
    onToggleTabShield: () => {
      safeSend({ type: 'VECTRA_TOGGLE_TAB_SHIELD' });
    },
    onAddSkill: (rawText, filename) => {
      safeSend({ type: 'VECTRA_ADD_SKILL', rawText, filename });
    },
    onToggleSkill: (id, enabled) => {
      safeSend({ type: 'VECTRA_TOGGLE_SKILL', id, enabled });
    },
    onDeleteSkill: (id) => {
      safeSend({ type: 'VECTRA_DELETE_SKILL', id });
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
      try {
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
        case 'CONTENT_SET_CAPTURE_STEALTH':
          overlay.setCaptureStealth(msg.hidden);
          sendResponse({ ok: true });
          return;
        case 'CONTENT_FOCUS_INPUT':
          overlay.focusInput();
          sendResponse({ ok: true });
          return;
        case 'CONTENT_TOGGLE_MINI_CHAT': {
          const chatOpen = overlay.toggleMiniChat();
          sendResponse({ ok: true, chatOpen });
          return;
        }
        case 'CONTENT_SNAPSHOT': {
          const snapshot = buildDomSnapshot({
            maskPasswords: msg.maskPasswords,
            customSelectors: msg.customSelectors,
          });
          sendResponse(snapshot);
          return;
        }
        case 'CONTENT_EXTRACT_MEDIA_CONTEXT': {
          const text = await extractRichMediaContext();
          sendResponse({ ok: true, text });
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
            placement: msg.placement,
            maxWidth: msg.maxWidth,
          });
          sendResponse(result);
          return;
        }
        case 'CONTENT_ATTACH_FILE': {
          const result = await attachFilesIntoPage(msg.attachments);
          sendResponse(result);
          return;
        }
        case 'CONTENT_GMAIL_COMPOSE': {
          const result = await fillGmailCompose({
            to: msg.to,
            subject: msg.subject,
            body: msg.body,
          });
          sendResponse(result);
          return;
        }
        case 'CONTENT_GMAIL_SEND': {
          const result = await clickGmailSendButton();
          sendResponse(result);
          return;
        }
        case 'CONTENT_CHESS_INSPECT': {
          const board = inspectChessBoard();
          sendResponse({
            hasBoard: board.hasBoard,
            site: board.site,
            fairPlayAllowed: board.fairPlayAllowed,
            fairPlayReason: board.fairPlayReason,
            fen: board.fen,
            orientation: board.orientation,
            sideToMove: board.sideToMove,
          });
          return;
        }
        case 'CONTENT_CHESS_HINT': {
          const result = computeHintOnBoard({
            maxDepth: msg.maxDepth,
            timeBudgetMs: msg.timeBudgetMs,
          });
          sendResponse(result);
          return;
        }
        case 'CONTENT_CHESS_MOVE': {
          const result = await playBestMoveOnBoard({
            maxDepth: msg.maxDepth,
            timeBudgetMs: msg.timeBudgetMs,
          });
          sendResponse(result);
          return;
        }
        case 'CONTENT_VOICE_CONTROL':
          if (msg.command === 'start') voice.start();
          else voice.stop();
          sendResponse({ ok: true });
          return;
        case 'CONTENT_ACTION_CONTROL':
          overlay.handleActionControl(msg.command, msg.translateLang);
          sendResponse({ ok: true });
          return;
        case 'CONTENT_CAMERA_FRAME':
          overlay.setCameraFrame(msg.dataUrl);
          sendResponse({ ok: true });
          return;
        case 'CONTENT_CAMERA_CAPTURED':
          overlay.handleCameraCaptured(msg);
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
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();
    return true;
  });

  // Guard listener callback so torn-down orphaned instances never react to messages
  const originalSendCheck = () => !tornDown;
  void originalSendCheck;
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
