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

const VECTRA_LIVE_TOOLS = [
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
    description: 'Easy direct action: navigate the active tab directly to a known URL (e.g. https://www.youtube.com).',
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
    description: 'Easy direct action: natively zoom the active browser tab in, out, or reset to 100%.',
    parameters: {
      type: 'OBJECT',
      properties: {
        direction: { type: 'STRING', description: 'One of: in, out, reset' },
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
    description: 'Easy direct action: clear all on-screen visual highlights and arrows.',
    parameters: { type: 'OBJECT', properties: {} },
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
      if (!liveQuietMode && sc.outputTranscription?.text) {
        emit({ kind: 'gemini_transcript_out', text: sc.outputTranscription.text });
      }
      const parts = sc.modelTurn?.parts;
      if (!liveQuietMode && Array.isArray(parts)) {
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

chrome.runtime.onMessage.addListener((msg: ExtMessage) => {
  switch (msg.type) {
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
    case 'OFFSCREEN_SET_GEMINI_LIVE_MUTED':
      liveMicMutedForPrivacy = Boolean(msg.muted);
      break;
    case 'OFFSCREEN_SET_QUIET_MODE':
      liveQuietMode = Boolean(msg.quiet);
      if (liveQuietMode) {
        stopGeminiPlaybackQueue();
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
