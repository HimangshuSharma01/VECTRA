import { FilesetResolver, GestureRecognizer } from '@mediapipe/tasks-vision';
import {
  GestureStabilityDebouncer,
  mapMediaPipeGestureToKind,
} from '../shared/local-gesture';
import { mapGeminiToolsToOpenAiRealtime, type GeminiToolDecl } from '../shared/live-provider';
import { processLocalMediaJob } from './local-media-processor';
import type { ExtMessage, OffscreenEvent } from '../shared/types';

function emit(event: OffscreenEvent): void {
  chrome.runtime.sendMessage({ type: 'OFFSCREEN_EVENT', event }).catch(() => {});
}

// ── OpenAI TTS Audio Playback ────────────────────────────────────────────────
let currentAudio: HTMLAudioElement | null = null;
let currentAudioUrl: string | null = null;

function stopTtsAudio(): void {
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.src = '';
    currentAudio = null;
  }
  if (currentAudioUrl) {
    URL.revokeObjectURL(currentAudioUrl);
    currentAudioUrl = null;
  }
  stopGeminiPlaybackQueue();
}

async function speakOpenAi(opts: {
  text: string;
  apiKey: string;
  baseUrl: string;
  model: string;
  voice: string;
}): Promise<void> {
  stopTtsAudio();
  const base = opts.baseUrl.replace(/\/+$/, '');
  try {
    emit({ kind: 'tts_started' });
    const resp = await fetch(`${base}/audio/speech`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${opts.apiKey}`,
      },
      body: JSON.stringify({
        model: opts.model || 'gpt-4o-mini-tts',
        voice: opts.voice || 'coral',
        input: opts.text,
        response_format: 'mp3',
      }),
    });
    if (!resp.ok) {
      throw new Error(`OpenAI TTS HTTP ${resp.status}`);
    }
    const blob = await resp.blob();
    currentAudioUrl = URL.createObjectURL(blob);
    currentAudio = new Audio(currentAudioUrl);
    currentAudio.onended = () => {
      stopTtsAudio();
      emit({ kind: 'tts_ended' });
    };
    currentAudio.onerror = () => {
      stopTtsAudio();
      emit({ kind: 'tts_error', error: 'Audio playback error' });
    };
    await currentAudio.play();
  } catch (err) {
    stopTtsAudio();
    emit({ kind: 'tts_error', error: err instanceof Error ? err.message : String(err) });
  }
}

// ── Whisper STT Recording ────────────────────────────────────────────────────
let whisperRecorder: MediaRecorder | null = null;
let whisperStream: MediaStream | null = null;
let whisperChunks: Blob[] = [];
let whisperConfig: { apiKey: string; baseUrl: string; model: string; lang?: string } | null = null;

async function startWhisper(cfg: { apiKey: string; baseUrl: string; model: string; lang?: string }): Promise<void> {
  stopWhisper();
  whisperConfig = cfg;
  whisperChunks = [];
  try {
    whisperStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    whisperRecorder = new MediaRecorder(whisperStream, { mimeType: 'audio/webm' });
    whisperRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) whisperChunks.push(e.data);
    };
    whisperRecorder.onstop = async () => {
      const chunks = whisperChunks;
      whisperChunks = [];
      const localCfg = whisperConfig;
      releaseWhisperStream();
      if (!localCfg || chunks.length === 0) {
        emit({ kind: 'whisper_stopped' });
        return;
      }
      const blob = new Blob(chunks, { type: 'audio/webm' });
      const fd = new FormData();
      fd.append('file', blob, 'speech.webm');
      fd.append('model', localCfg.model || 'whisper-1');
      if (localCfg.lang) fd.append('language', localCfg.lang.split('-')[0] ?? 'en');
      try {
        const base = localCfg.baseUrl.replace(/\/+$/, '');
        const resp = await fetch(`${base}/audio/transcriptions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${localCfg.apiKey}` },
          body: fd,
        });
        if (!resp.ok) throw new Error(`Whisper HTTP ${resp.status}`);
        const json = (await resp.json()) as { text?: string };
        emit({ kind: 'whisper_transcript', text: (json.text ?? '').trim() });
      } catch (err) {
        emit({ kind: 'whisper_error', error: err instanceof Error ? err.message : String(err) });
      }
    };
    whisperRecorder.start();
    emit({ kind: 'whisper_started' });
  } catch (err) {
    releaseWhisperStream();
    emit({ kind: 'whisper_error', error: err instanceof Error ? err.message : String(err) });
  }
}

function releaseWhisperStream(): void {
  if (whisperStream) {
    for (const track of whisperStream.getTracks()) track.stop();
    whisperStream = null;
  }
}

function stopWhisper(): void {
  if (whisperRecorder && whisperRecorder.state !== 'inactive') {
    whisperRecorder.stop();
  } else {
    releaseWhisperStream();
  }
  whisperRecorder = null;
}

// ── Gemini Live Full-Duplex Audio WebSocket ──────────────────────────────────
let liveWs: WebSocket | null = null;
let liveMicStream: MediaStream | null = null;
let liveAudioCtx: AudioContext | null = null;
let liveMicSource: MediaStreamAudioSourceNode | null = null;
let liveWorkletNode: AudioWorkletNode | null = null;
let liveMicMutedForPrivacy = false;
let liveQuietMode = false;
let liveTranslateLang = 'off';
let liveSessionSeq = 0;
let playbackCtx: AudioContext | null = null;
let nextPlayTime = 0;
let activeSources: AudioBufferSourceNode[] = [];

function stopGeminiPlaybackQueue(): void {
  for (const src of activeSources) {
    try {
      src.stop();
    } catch {
      // ignore
    }
  }
  activeSources = [];
  if (playbackCtx) {
    nextPlayTime = playbackCtx.currentTime;
  }
}

function playPcm24k(base64Pcm: string): void {
  if (!playbackCtx) {
    playbackCtx = new AudioContext({ sampleRate: 24000 });
    nextPlayTime = playbackCtx.currentTime;
  }
  const binary = atob(base64Pcm);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const int16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) float32[i] = (int16[i] ?? 0) / 32768;

  const buffer = playbackCtx.createBuffer(1, float32.length, 24000);
  buffer.copyToChannel(float32, 0);
  const src = playbackCtx.createBufferSource();
  src.buffer = buffer;
  src.connect(playbackCtx.destination);
  const startAt = Math.max(nextPlayTime, playbackCtx.currentTime + 0.02);
  src.start(startAt);
  nextPlayTime = startAt + buffer.duration;
  activeSources.push(src);
  src.onended = () => {
    activeSources = activeSources.filter((s) => s !== src);
  };
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i] ?? 0);
  return btoa(binary);
}

const VECTRA_LIVE_TOOLS: GeminiToolDecl[] = [
  {
    name: 'delegate_task',
    description:
      'Delegate ANY action requiring precision, clicking, typing, prompting an AI/chat box, searching, filling forms, selecting items, highlighting, writing notes, or multiple steps to VECTRA\'s accurate preset model (e.g. gemini-4-hydrogen). Include exact user intent and what is already open/visible on screen (for example, if a chat panel like Gemini is already open, explicitly state that so it does not toggle it closed).',
    parameters: {
      type: 'OBJECT',
      properties: {
        task: {
          type: 'STRING',
          description:
            'Complete, self-contained task description including current screen state (e.g. "Gemini is already open on the right. Type \'hello\' in its chat box and press Enter.").',
        },
      },
      required: ['task'],
    },
  },
  {
    name: 'inspect_page',
    description:
      'Read visible text and interactive DOM elements from the active tab to answer questions accurately without guessing.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'Optional keyword to filter relevant elements',
        },
      },
    },
  },
  {
    name: 'navigate_url',
    description: 'Easy direct action: navigate the active tab directly to a known website or web app URL (e.g. https://excalidraw.com, https://docs.google.com, https://www.youtube.com). Use whenever the user asks to open or launch a site.',
    parameters: {
      type: 'OBJECT',
      properties: {
        url: { type: 'STRING', description: 'Destination URL' },
      },
      required: ['url'],
    },
  },
  {
    name: 'scroll_page',
    description: 'Easy direct action: scroll the active webpage.',
    parameters: {
      type: 'OBJECT',
      properties: {
        direction: { type: 'STRING', description: 'One of: up, down, left, right, top, bottom' },
      },
      required: ['direction'],
    },
  },
  {
    name: 'zoom_page',
    description:
      'Easy direct action: zoom the active tab or Excalidraw canvas in, out, reset (100%), fit (show entire drawing on Excalidraw), or selection (focus pasted image/selected object on Excalidraw).',
    parameters: {
      type: 'OBJECT',
      properties: {
        direction: { type: 'STRING', description: 'One of: in, out, reset, fit, selection' },
      },
      required: ['direction'],
    },
  },
  {
    name: 'press_key',
    description: 'Easy direct action: press a simple keyboard key such as Escape, Enter, Tab, or ArrowDown.',
    parameters: {
      type: 'OBJECT',
      properties: {
        key: { type: 'STRING', description: 'Key name' },
      },
      required: ['key'],
    },
  },
  {
    name: 'split_screen',
    description: 'Easy direct action: split the current tab and the previous tab side-by-side.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'clear_annotations',
    description:
      'Easy direct action: ONLY clear VECTRA Guide overlay highlights, arrows, and callouts. NEVER call this to delete or clear shapes/drawings on Excalidraw or whiteboards (use clear_canvas instead).',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'clear_canvas',
    description:
      'Easy direct action: delete/clear drawings, shapes, or diagrams on Excalidraw or an active whiteboard canvas. Call this whenever the user says "delete it", "clear it", "clear canvas", "erase everything", or "wipe the drawing" on Excalidraw.',
    parameters: { type: 'OBJECT', properties: {} },
  },
  {
    name: 'set_action_mode',
    description:
      'Open or close VECTRA Action Live mode (camera Lens + live voice + live translated captions). Call with action="open" whenever the user says "open action mode", "turn on action mode", "open camera", "open lens", etc. Call with action="close" when they ask to close or exit Action mode.',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: { type: 'STRING', description: 'One of: open, close' },
        translateLang: {
          type: 'STRING',
          description:
            'Optional live translation target language (English, Hindi, Spanish, French, German, Japanese, Chinese, Korean, Arabic, or off).',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'set_translate_language',
    description:
      'Turn on, switch, or turn off live translated captions inside Action Live (e.g. Hindi, English, Spanish, French, German, Japanese, Chinese, Korean, Arabic, or off).',
    parameters: {
      type: 'OBJECT',
      properties: {
        language: {
          type: 'STRING',
          description:
            'Target language name (English, Hindi, Spanish, French, German, Japanese, Chinese, Korean, Arabic) or "off".',
        },
      },
      required: ['language'],
    },
  },
  {
    name: 'set_control_mode',
    description:
      'Turn VECTRA Gesture Control mode inside Action Live ON or OFF. Call with enabled=true when the user says "open control option", "open control mode", "turn on control mode", or "start gesture control".',
    parameters: {
      type: 'OBJECT',
      properties: {
        enabled: { type: 'BOOLEAN', description: 'true to turn Control mode on, false to turn it off.' },
      },
      required: ['enabled'],
    },
  },
  {
    name: 'bind_gesture',
    description:
      'Save/bind a hand gesture inside VECTRA Gesture Control to a browser action (go_back, go_forward, scroll_up, scroll_down, reload, new_tab, stop) or saved workflow name. VECTRA DOES support custom gesture bindings — call this tool instead of refusing!',
    parameters: {
      type: 'OBJECT',
      properties: {
        gesture: {
          type: 'STRING',
          description: 'One of: thumbs_up, thumbs_down, victory (two fingers), open_palm, fist, pointing_up, ok_sign',
        },
        actionOrWorkflow: {
          type: 'STRING',
          description: 'Built-in action (go_back, go_forward, scroll_up, scroll_down, reload, new_tab, stop) or workflow name.',
        },
      },
      required: ['gesture', 'actionOrWorkflow'],
    },
  },
];

async function startGeminiLive(opts: {
  apiKey: string;
  model: string;
  voiceName: string;
  systemInstruction: string;
  enableTools?: boolean;
}): Promise<void> {
  stopGeminiLive();
  const seq = ++liveSessionSeq;
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (err) {
    if (seq !== liveSessionSeq) return;
    emit({ kind: 'gemini_error', error: err instanceof Error ? err.message : String(err) });
    return;
  }

  // If stopGeminiLive() was called while waiting for getUserMedia, release immediately.
  if (seq !== liveSessionSeq) {
    for (const track of stream.getTracks()) track.stop();
    return;
  }
  liveMicStream = stream;

  const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(
    opts.apiKey
  )}`;
  const ws = new WebSocket(wsUrl);
  liveWs = ws;

  ws.onopen = async () => {
    if (seq !== liveSessionSeq || liveWs !== ws) {
      try {
        ws.close();
      } catch {
        // ignore
      }
      return;
    }
    const modelPath = opts.model.startsWith('models/') ? opts.model : `models/${opts.model}`;
    ws.send(
      JSON.stringify({
        setup: {
          model: modelPath,
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName: opts.voiceName || 'Puck' } },
            },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          systemInstruction: {
            parts: [{ text: opts.systemInstruction }],
          },
          ...(opts.enableTools ? { tools: [{ functionDeclarations: VECTRA_LIVE_TOOLS }] } : {}),
        },
      })
    );

    // Stream 16kHz PCM mic input via AudioWorkletNode (avoids deprecated ScriptProcessorNode).
    try {
      const ctx = new AudioContext({ sampleRate: 16000 });
      liveAudioCtx = ctx;
      await ctx.audioWorklet.addModule(chrome.runtime.getURL('pcm-worklet.js'));
      if (seq !== liveSessionSeq || liveWs !== ws || liveAudioCtx !== ctx || !liveMicStream) {
        void ctx.close().catch(() => {});
        return;
      }
      const src = ctx.createMediaStreamSource(liveMicStream);
      const worklet = new AudioWorkletNode(ctx, 'vectra-pcm-capture', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
      });
      worklet.port.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
        // Zero-knowledge privacy gate: drop PCM frames locally when a sensitive OTP/phone/login field is active
        if (liveMicMutedForPrivacy) return;
        if (seq !== liveSessionSeq || !liveWs || liveWs.readyState !== WebSocket.OPEN) return;
        if (!(ev.data instanceof ArrayBuffer)) return;
        liveWs.send(
          JSON.stringify({
            realtimeInput: {
              mediaChunks: [
                {
                  mimeType: 'audio/pcm;rate=16000',
                  data: arrayBufferToBase64(ev.data),
                },
              ],
            },
          })
        );
      };
      liveMicSource = src;
      liveWorkletNode = worklet;
      src.connect(worklet);
      // Connect silent output so Chromium keeps pulling audio quanta through the worklet.
      worklet.connect(ctx.destination);
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      emit({ kind: 'gemini_connected' });
    } catch (err) {
      if (seq !== liveSessionSeq) return;
      stopGeminiLive();
      emit({
        kind: 'gemini_error',
        error: err instanceof Error ? `Audio worklet error: ${err.message}` : String(err),
      });
    }
  };

  ws.onmessage = async (ev) => {
    try {
      const text = typeof ev.data === 'string' ? ev.data : await (ev.data as Blob).text();
      const msg = JSON.parse(text) as {
        toolCall?: {
          functionCalls?: Array<{ id?: string; name?: string; args?: Record<string, unknown> }>;
        };
        serverContent?: {
          interrupted?: boolean;
          inputTranscription?: { text?: string };
          outputTranscription?: { text?: string };
          modelTurn?: { parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }> };
        };
      };
      if (msg.toolCall?.functionCalls?.length) {
        for (const call of msg.toolCall.functionCalls) {
          if (call.id && call.name) {
            emit({
              kind: 'gemini_tool_call',
              id: call.id,
              name: call.name,
              args: call.args ?? {},
            });
          }
        }
      }
      const sc = msg.serverContent;
      if (!sc) return;
      if (sc.interrupted) {
        stopGeminiPlaybackQueue();
        emit({ kind: 'gemini_interrupted' });
      }
      if (sc.inputTranscription?.text) {
        emit({ kind: 'gemini_transcript_in', text: sc.inputTranscription.text });
      }
      const suppressVoiceOut = liveQuietMode || (Boolean(liveTranslateLang) && liveTranslateLang !== 'off');
      if (!suppressVoiceOut && sc.outputTranscription?.text) {
        emit({ kind: 'gemini_transcript_out', text: sc.outputTranscription.text });
      }
      const parts = sc.modelTurn?.parts;
      if (!suppressVoiceOut && Array.isArray(parts)) {
        for (const p of parts) {
          if (p.inlineData?.data && (p.inlineData.mimeType ?? '').includes('audio/pcm')) {
            playPcm24k(p.inlineData.data);
          }
        }
      }
    } catch {
      // ignore malformed frame
    }
  };

  ws.onerror = () => {
    emit({ kind: 'gemini_error', error: 'Gemini Live WebSocket error. Check your API key & model ID.' });
  };
  ws.onclose = (ev) => {
    if (liveWs === ws) {
      cleanupGeminiLive();
      emit({
        kind: 'gemini_disconnected',
        reason: ev.reason ? `Gemini Live closed: ${ev.reason}` : undefined,
      });
    }
  };
}

function cleanupGeminiLive(): void {
  stopGeminiPlaybackQueue();
  if (liveWorkletNode) {
    try {
      liveWorkletNode.port.postMessage({ type: 'stop' });
    } catch {
      // ignore
    }
    liveWorkletNode.port.onmessage = null;
    liveWorkletNode.disconnect();
    liveWorkletNode = null;
  }
  if (liveMicSource) {
    liveMicSource.disconnect();
    liveMicSource = null;
  }
  if (liveAudioCtx) {
    void liveAudioCtx.close().catch(() => {});
    liveAudioCtx = null;
  }
  if (liveMicStream) {
    for (const track of liveMicStream.getTracks()) track.stop();
    liveMicStream = null;
  }
  liveWs = null;
  liveMicMutedForPrivacy = false;
  liveQuietMode = false;
  liveTranslateLang = 'off';
}

function stopGeminiLive(): void {
  liveSessionSeq++;
  if (liveWs) {
    const ws = liveWs;
    liveWs = null;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    try {
      ws.close();
    } catch {
      // ignore
    }
  }
  cleanupGeminiLive();
}

// ── OpenAI Realtime Full-Duplex Audio + Tool Calling Engine ──────────────────
let openaiRtWs: WebSocket | null = null;
let openaiRtMicStream: MediaStream | null = null;
let openaiRtAudioCtx: AudioContext | null = null;
let openaiRtMicSource: MediaStreamAudioSourceNode | null = null;
let openaiRtWorkletNode: AudioWorkletNode | null = null;
let openaiRtSeq = 0;

function cleanupOpenAiRealtime(): void {
  stopGeminiPlaybackQueue();
  if (openaiRtWorkletNode) {
    try {
      openaiRtWorkletNode.port.postMessage({ type: 'stop' });
    } catch {
      // ignore
    }
    openaiRtWorkletNode.port.onmessage = null;
    openaiRtWorkletNode.disconnect();
    openaiRtWorkletNode = null;
  }
  if (openaiRtMicSource) {
    openaiRtMicSource.disconnect();
    openaiRtMicSource = null;
  }
  if (openaiRtAudioCtx) {
    void openaiRtAudioCtx.close().catch(() => {});
    openaiRtAudioCtx = null;
  }
  if (openaiRtMicStream) {
    for (const track of openaiRtMicStream.getTracks()) track.stop();
    openaiRtMicStream = null;
  }
  openaiRtWs = null;
  liveMicMutedForPrivacy = false;
  liveQuietMode = false;
  liveTranslateLang = 'off';
}

function stopOpenAiRealtime(): void {
  openaiRtSeq++;
  if (openaiRtWs) {
    const ws = openaiRtWs;
    openaiRtWs = null;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    try {
      ws.close();
    } catch {
      // ignore
    }
  }
  cleanupOpenAiRealtime();
}

async function mintOpenAiRealtimeToken(
  apiKey: string,
  baseUrl: string,
  model: string,
  voiceName: string
): Promise<string> {
  const restBase = (baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  try {
    const resp = await fetch(`${restBase}/realtime/sessions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        voice: voiceName || 'coral',
      }),
    });
    if (resp.ok) {
      const json = (await resp.json()) as {
        client_secret?: { value?: string };
        value?: string;
      };
      const ephemeral = json.client_secret?.value ?? json.value;
      if (ephemeral) return ephemeral;
    }
  } catch {
    // Fall back to direct key subprotocol for compatible gateways
  }
  return apiKey;
}

async function startOpenAiRealtime(opts: {
  apiKey: string;
  baseUrl: string;
  model: string;
  voiceName: string;
  systemInstruction: string;
  enableTools?: boolean;
}): Promise<void> {
  stopGeminiLive();
  stopOpenAiRealtime();
  const seq = ++openaiRtSeq;
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (err) {
    if (seq !== openaiRtSeq) return;
    emit({ kind: 'openai_rt_error', error: err instanceof Error ? err.message : String(err) });
    return;
  }
  if (seq !== openaiRtSeq) {
    for (const track of stream.getTracks()) track.stop();
    return;
  }
  openaiRtMicStream = stream;

  const model = (opts.model || 'gpt-4o-realtime-preview').trim();
  const voice = (opts.voiceName || 'coral').trim();
  const token = await mintOpenAiRealtimeToken(opts.apiKey.trim(), opts.baseUrl, model, voice);
  if (seq !== openaiRtSeq) {
    for (const track of stream.getTracks()) track.stop();
    openaiRtMicStream = null;
    return;
  }

  const httpBase = (opts.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const wsBase = httpBase.replace(/^http/i, 'ws');
  const wsUrl = `${wsBase}/realtime?model=${encodeURIComponent(model)}`;
  const ws = new WebSocket(wsUrl, [
    'realtime',
    `openai-insecure-api-key.${token}`,
    'openai-beta.realtime-v1',
  ]);
  openaiRtWs = ws;

  ws.onopen = async () => {
    if (seq !== openaiRtSeq || openaiRtWs !== ws) {
      try {
        ws.close();
      } catch {}
      return;
    }
    const suppressOut = liveQuietMode || (Boolean(liveTranslateLang) && liveTranslateLang !== 'off');
    ws.send(
      JSON.stringify({
        type: 'session.update',
        session: {
          modalities: suppressOut ? ['text'] : ['text', 'audio'],
          instructions: opts.systemInstruction,
          voice,
          input_audio_format: 'pcm16',
          output_audio_format: 'pcm16',
          input_audio_transcription: { model: 'whisper-1' },
          turn_detection: { type: 'server_vad' },
          ...(opts.enableTools
            ? { tools: mapGeminiToolsToOpenAiRealtime(VECTRA_LIVE_TOOLS), tool_choice: 'auto' }
            : {}),
        },
      })
    );

    try {
      const ctx = new AudioContext({ sampleRate: 24000 });
      openaiRtAudioCtx = ctx;
      await ctx.audioWorklet.addModule(chrome.runtime.getURL('pcm-worklet.js'));
      if (seq !== openaiRtSeq || openaiRtWs !== ws || openaiRtAudioCtx !== ctx || !openaiRtMicStream) {
        void ctx.close().catch(() => {});
        return;
      }
      const src = ctx.createMediaStreamSource(openaiRtMicStream);
      const worklet = new AudioWorkletNode(ctx, 'vectra-pcm-capture', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
      });
      worklet.port.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
        if (liveMicMutedForPrivacy) return;
        if (seq !== openaiRtSeq || !openaiRtWs || openaiRtWs.readyState !== WebSocket.OPEN) return;
        if (!(ev.data instanceof ArrayBuffer)) return;
        openaiRtWs.send(
          JSON.stringify({
            type: 'input_audio_buffer.append',
            audio: arrayBufferToBase64(ev.data),
          })
        );
      };
      openaiRtMicSource = src;
      openaiRtWorkletNode = worklet;
      src.connect(worklet);
      worklet.connect(ctx.destination);
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      emit({ kind: 'openai_rt_connected' });
    } catch (err) {
      if (seq !== openaiRtSeq) return;
      stopOpenAiRealtime();
      emit({
        kind: 'openai_rt_error',
        error: err instanceof Error ? `Audio worklet error: ${err.message}` : String(err),
      });
    }
  };

  ws.onmessage = async (ev) => {
    try {
      const text = typeof ev.data === 'string' ? ev.data : await (ev.data as Blob).text();
      const msg = JSON.parse(text) as {
        type?: string;
        delta?: string;
        transcript?: string;
        call_id?: string;
        name?: string;
        arguments?: string;
        error?: { message?: string };
      };
      const suppressVoiceOut = liveQuietMode || (Boolean(liveTranslateLang) && liveTranslateLang !== 'off');
      switch (msg.type) {
        case 'input_audio_buffer.speech_started':
          stopGeminiPlaybackQueue();
          emit({ kind: 'openai_rt_interrupted' });
          break;
        case 'conversation.item.input_audio_transcription.completed':
          if (msg.transcript?.trim()) {
            emit({ kind: 'openai_rt_transcript_in', text: msg.transcript.trim() });
          }
          break;
        case 'response.audio.delta':
          if (!suppressVoiceOut && msg.delta) {
            playPcm24k(msg.delta);
          }
          break;
        case 'response.audio_transcript.delta':
          if (!suppressVoiceOut && msg.delta) {
            emit({ kind: 'openai_rt_transcript_out', text: msg.delta });
          }
          break;
        case 'response.text.delta':
          if (!suppressVoiceOut && msg.delta) {
            emit({ kind: 'openai_rt_transcript_out', text: msg.delta });
          }
          break;
        case 'response.function_call_arguments.done':
          if (msg.call_id && msg.name) {
            let args: Record<string, unknown> = {};
            try {
              args = msg.arguments ? (JSON.parse(msg.arguments) as Record<string, unknown>) : {};
            } catch {
              args = {};
            }
            emit({
              kind: 'openai_rt_tool_call',
              id: msg.call_id,
              name: msg.name,
              args,
            });
          }
          break;
        case 'error':
          if (msg.error?.message) {
            emit({ kind: 'openai_rt_error', error: msg.error.message });
          }
          break;
      }
    } catch {
      // ignore malformed frame
    }
  };

  ws.onerror = () => {
    emit({
      kind: 'openai_rt_error',
      error: 'OpenAI Realtime WebSocket error. Check your OpenAI API key, billing, and realtime model ID.',
    });
  };
  ws.onclose = (ev) => {
    if (openaiRtWs === ws) {
      cleanupOpenAiRealtime();
      emit({
        kind: 'openai_rt_disconnected',
        reason: ev.reason ? `OpenAI Realtime closed: ${ev.reason}` : undefined,
      });
    }
  };
}

// ── Global Extension-Origin Camera Engine (works on EVERY website!) ──────────
let camStream: MediaStream | null = null;
let camVideo: HTMLVideoElement | null = null;
let camPreviewTimer: ReturnType<typeof setInterval> | null = null;
let camLiveTimer: ReturnType<typeof setInterval> | null = null;
let camSeq = 0;

// ── On-Device MediaPipe Hands / GestureRecognizer (0 API calls, <50ms) ───────
let localControlEnabled = false;
let localGestureTimer: ReturnType<typeof setInterval> | null = null;
let localGestureRecognizer: GestureRecognizer | null = null;
let localGestureInitPromise: Promise<boolean> | null = null;
let lastVideoTimestampMs = -1;
const localGestureDebouncer = new GestureStabilityDebouncer(2, 850, 2800);

async function ensureLocalGestureRecognizer(): Promise<boolean> {
  if (localGestureRecognizer) return true;
  if (localGestureInitPromise) return localGestureInitPromise;
  localGestureInitPromise = (async () => {
    try {
      const vision = await FilesetResolver.forVisionTasks(chrome.runtime.getURL('mediapipe'));
      localGestureRecognizer = await GestureRecognizer.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: chrome.runtime.getURL('mediapipe/gesture_recognizer.task'),
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        numHands: 1,
      });
      emit({ kind: 'local_gesture_status', available: true });
      return true;
    } catch (err) {
      localGestureRecognizer = null;
      emit({
        kind: 'local_gesture_status',
        available: false,
        reason: err instanceof Error ? err.message : String(err),
      });
      return false;
    } finally {
      localGestureInitPromise = null;
    }
  })();
  return localGestureInitPromise;
}

function stopLocalGestureLoop(): void {
  if (localGestureTimer) {
    clearInterval(localGestureTimer);
    localGestureTimer = null;
  }
  localGestureDebouncer.reset();
}

async function startLocalGestureLoop(): Promise<void> {
  stopLocalGestureLoop();
  if (!localControlEnabled || !camVideo) return;
  const ready = await ensureLocalGestureRecognizer();
  if (!ready || !localControlEnabled || !camVideo) return;
  const activeSeq = camSeq;
  localGestureTimer = setInterval(() => {
    if (
      activeSeq !== camSeq ||
      !localControlEnabled ||
      !localGestureRecognizer ||
      !camVideo ||
      camVideo.readyState < 2
    ) {
      return;
    }
    const nowMs = Math.max(lastVideoTimestampMs + 1, Math.round(performance.now()));
    lastVideoTimestampMs = nowMs;
    try {
      const t0 = performance.now();
      const res = localGestureRecognizer.recognizeForVideo(camVideo, nowMs);
      const latencyMs = Math.max(1, Math.round(performance.now() - t0));
      const top = res.gestures?.[0]?.[0];
      const landmarks = res.landmarks?.[0] ?? null;
      const mapped = mapMediaPipeGestureToKind(
        top?.categoryName ?? null,
        top?.score ?? 0,
        landmarks
      );
      const stable = localGestureDebouncer.push(mapped?.gesture ?? null, Date.now());
      if (stable && mapped) {
        emit({
          kind: 'local_gesture',
          gesture: stable,
          confidence: mapped.confidence,
          latencyMs,
        });
      }
    } catch {
      // ignore transient frame error
    }
  }, 120);
}

function grabCamFrame(maxW: number, quality: number): string | null {
  if (!camVideo || !camVideo.videoWidth || !camVideo.videoHeight) return null;
  const scale = Math.min(1, maxW / camVideo.videoWidth);
  const w = Math.max(1, Math.round(camVideo.videoWidth * scale));
  const h = Math.max(1, Math.round(camVideo.videoHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(camVideo, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', quality);
}

function stopGlobalCamera(): void {
  camSeq++;
  stopLocalGestureLoop();
  if (camPreviewTimer) {
    clearInterval(camPreviewTimer);
    camPreviewTimer = null;
  }
  if (camLiveTimer) {
    clearInterval(camLiveTimer);
    camLiveTimer = null;
  }
  if (camStream) {
    for (const t of camStream.getTracks()) t.stop();
    camStream = null;
  }
  if (camVideo) {
    camVideo.srcObject = null;
    camVideo.remove();
    camVideo = null;
  }
  emit({ kind: 'camera_stopped' });
}

async function startGlobalCamera(): Promise<boolean> {
  if (camStream && camVideo) {
    emit({ kind: 'camera_started' });
    return true;
  }
  const seq = ++camSeq;
  try {
    const perm = await navigator.permissions?.query({ name: 'camera' as PermissionName });
    if (perm && (perm.state === 'prompt' || perm.state === 'denied')) {
      emit({
        kind: 'camera_error',
        error: 'Click "Allow Camera" once in the opened tab to enable camera on every website.',
        needsPermission: true,
      });
      return false;
    }
  } catch {
    // permissions API optional
  }

  let stream: MediaStream;
  try {
    // Prefer front-facing user camera at native 4:3 (MacBook FaceTime HD / Center Stage)
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } },
      audio: false,
    });
  } catch (err) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    } catch (innerErr) {
      if (seq !== camSeq) return false;
      const msg = innerErr instanceof Error ? innerErr.message : err instanceof Error ? err.message : String(innerErr);
      const needsPerm = /not-?allowed|denied|dismissed/i.test(msg);
      emit({
        kind: 'camera_error',
        error: needsPerm
          ? 'Click "Allow Camera" once in the opened tab to enable camera on every website.'
          : `Camera unavailable: ${msg}`,
        needsPermission: needsPerm,
      });
      return false;
    }
  }

  if (seq !== camSeq) {
    for (const t of stream.getTracks()) t.stop();
    return false;
  }

  const video = document.createElement('video');
  video.autoplay = true;
  video.playsInline = true;
  video.muted = true;
  video.srcObject = stream;
  video.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:320px;height:180px;opacity:0;';
  document.body.appendChild(video);

  try {
    await video.play();
  } catch {
    // keep going — frames may still arrive
  }

  if (seq !== camSeq) {
    video.remove();
    for (const t of stream.getTracks()) t.stop();
    return false;
  }

  camStream = stream;
  camVideo = video;
  emit({ kind: 'camera_started' });

  // Smooth ~8fps 512px preview frames forwarded to the active tab's floating notch/chat dock
  // (keeps MacBook clarity without choking the MV3 service worker IPC or Live WebSocket heartbeat).
  camPreviewTimer = setInterval(() => {
    if (seq !== camSeq || !camVideo || camVideo.readyState < 2) return;
    const dataUrl = grabCamFrame(512, 0.72);
    if (dataUrl) emit({ kind: 'camera_frame', dataUrl });
  }, 125);

  // Throttled ~0.67fps frames streamed into Gemini Live WebSocket when open (avoids WS frame-rate disconnects)
  camLiveTimer = setInterval(() => {
    if (seq !== camSeq || !camVideo || !liveWs || liveWs.readyState !== WebSocket.OPEN) return;
    const dataUrl = grabCamFrame(512, 0.68);
    const b64 = dataUrl?.split(',')[1];
    if (b64) {
      liveWs.send(
        JSON.stringify({
          realtimeInput: {
            mediaChunks: [{ mimeType: 'image/jpeg', data: b64 }],
          },
        })
      );
    }
  }, 1500);

  if (localControlEnabled) {
    void startLocalGestureLoop();
  }

  return true;
}

async function snapGlobalCamera(opts: { prompt?: string; attachOnly?: boolean }): Promise<void> {
  const wasRunning = Boolean(camStream && camVideo);
  if (!wasRunning) {
    const ok = await startGlobalCamera();
    if (!ok) return;
    await new Promise((r) => setTimeout(r, 420));
  }
  const dataUrl = grabCamFrame(960, 0.85);
  if (dataUrl) {
    emit({
      kind: 'camera_snap',
      dataUrl,
      prompt: opts.prompt,
      attachOnly: opts.attachOnly,
    });
  } else {
    emit({ kind: 'camera_error', error: 'Camera frame not ready yet — try again in a moment.' });
  }
  if (!wasRunning) {
    stopGlobalCamera();
  }
}

chrome.runtime.onMessage.addListener((msg: ExtMessage, _sender, sendResponse) => {
  switch (msg.type) {
    case 'OFFSCREEN_PROCESS_MEDIA_JOB':
      void processLocalMediaJob(msg.job, msg.attachments)
        .then((res) => sendResponse(res))
        .catch((err) =>
          sendResponse({
            ok: false,
            message: `Local processing failed: ${err instanceof Error ? err.message : String(err)}`,
          })
        );
      return true;
    case 'OFFSCREEN_START_CAMERA':
      void startGlobalCamera();
      break;
    case 'OFFSCREEN_STOP_CAMERA':
      stopGlobalCamera();
      break;
    case 'OFFSCREEN_CAMERA_SNAP':
      void snapGlobalCamera({ prompt: msg.prompt, attachOnly: msg.attachOnly });
      break;
    case 'OFFSCREEN_START_WHISPER':
      void startWhisper(msg);
      break;
    case 'OFFSCREEN_STOP_WHISPER':
      stopWhisper();
      break;
    case 'OFFSCREEN_SPEAK_OPENAI':
      void speakOpenAi(msg);
      break;
    case 'OFFSCREEN_STOP_AUDIO':
      stopTtsAudio();
      break;
    case 'OFFSCREEN_START_GEMINI_LIVE':
      void startGeminiLive(msg);
      break;
    case 'OFFSCREEN_STOP_GEMINI_LIVE':
      stopGeminiLive();
      break;
    case 'OFFSCREEN_START_OPENAI_REALTIME':
      void startOpenAiRealtime(msg);
      break;
    case 'OFFSCREEN_STOP_OPENAI_REALTIME':
      stopOpenAiRealtime();
      break;
    case 'OFFSCREEN_OPENAI_RT_TOOL_RESPONSE':
      if (openaiRtWs && openaiRtWs.readyState === WebSocket.OPEN) {
        openaiRtWs.send(
          JSON.stringify({
            type: 'conversation.item.create',
            item: {
              type: 'function_call_output',
              call_id: msg.callId,
              output: JSON.stringify(msg.response),
            },
          })
        );
        if (!liveQuietMode && (!liveTranslateLang || liveTranslateLang === 'off')) {
          openaiRtWs.send(JSON.stringify({ type: 'response.create' }));
        }
      }
      break;
    case 'OFFSCREEN_OPENAI_RT_SEND_TEXT':
      if (openaiRtWs && openaiRtWs.readyState === WebSocket.OPEN) {
        openaiRtWs.send(
          JSON.stringify({
            type: 'conversation.item.create',
            item: {
              type: 'message',
              role: 'user',
              content: [{ type: 'input_text', text: msg.text }],
            },
          })
        );
        openaiRtWs.send(JSON.stringify({ type: 'response.create' }));
      }
      break;
    case 'OFFSCREEN_SET_GEMINI_LIVE_MUTED':
      liveMicMutedForPrivacy = Boolean(msg.muted);
      break;
    case 'OFFSCREEN_SET_QUIET_MODE':
      liveQuietMode = Boolean(msg.quiet);
      if (liveQuietMode) {
        stopGeminiPlaybackQueue();
      }
      if (openaiRtWs && openaiRtWs.readyState === WebSocket.OPEN) {
        const suppress = liveQuietMode || (Boolean(liveTranslateLang) && liveTranslateLang !== 'off');
        openaiRtWs.send(
          JSON.stringify({
            type: 'session.update',
            session: { modalities: suppress ? ['text'] : ['text', 'audio'] },
          })
        );
      }
      break;
    case 'OFFSCREEN_SET_TRANSLATE_LANG':
      liveTranslateLang = msg.lang || 'off';
      if (liveTranslateLang !== 'off') {
        stopGeminiPlaybackQueue();
      }
      if (openaiRtWs && openaiRtWs.readyState === WebSocket.OPEN) {
        const suppress = liveQuietMode || (Boolean(liveTranslateLang) && liveTranslateLang !== 'off');
        openaiRtWs.send(
          JSON.stringify({
            type: 'session.update',
            session: { modalities: suppress ? ['text'] : ['text', 'audio'] },
          })
        );
      }
      break;
    case 'OFFSCREEN_SET_CONTROL_MODE':
      localControlEnabled = Boolean(msg.enabled);
      if (localControlEnabled) {
        void startLocalGestureLoop();
      } else {
        stopLocalGestureLoop();
      }
      break;
    case 'OFFSCREEN_GEMINI_SEND_FRAME':
      if (liveWs && liveWs.readyState === WebSocket.OPEN) {
        liveWs.send(
          JSON.stringify({
            realtimeInput: {
              mediaChunks: [{ mimeType: 'image/jpeg', data: msg.jpegBase64 }],
            },
          })
        );
      }
      break;
    case 'OFFSCREEN_GEMINI_TOOL_RESPONSE':
      if (liveWs && liveWs.readyState === WebSocket.OPEN) {
        liveWs.send(
          JSON.stringify({
            toolResponse: {
              functionResponses: [
                {
                  id: msg.id,
                  name: msg.name,
                  response: msg.response,
                },
              ],
            },
          })
        );
      }
      break;
    case 'OFFSCREEN_GEMINI_SEND_TEXT':
      if (liveWs && liveWs.readyState === WebSocket.OPEN) {
        liveWs.send(
          JSON.stringify({
            clientContent: {
              turns: [{ role: 'user', parts: [{ text: msg.text }] }],
              turnComplete: true,
            },
          })
        );
      }
      break;
  }
});
