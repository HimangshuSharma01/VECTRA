// Offscreen AudioWorkletProcessor that captures mono 16kHz PCM16 frames
// in 2048-sample (~128ms) chunks without deprecated ScriptProcessorNode.

const CHUNK_SAMPLES = 2048;

class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Int16Array(CHUNK_SAMPLES);
    this.offset = 0;
    this.stopped = false;
    this.port.onmessage = (ev) => {
      if (ev.data && ev.data.type === 'stop') {
        this.stopped = true;
      }
    };
  }

  process(inputs) {
    if (this.stopped) return false;
    const input = inputs[0] && inputs[0][0];
    if (!input || input.length === 0) return true;

    let readIdx = 0;
    while (readIdx < input.length) {
      const remaining = CHUNK_SAMPLES - this.offset;
      const toCopy = Math.min(remaining, input.length - readIdx);
      for (let i = 0; i < toCopy; i++) {
        const s = Math.max(-1, Math.min(1, input[readIdx + i] || 0));
        this.buffer[this.offset + i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      this.offset += toCopy;
      readIdx += toCopy;

      if (this.offset >= CHUNK_SAMPLES) {
        const out = this.buffer;
        this.buffer = new Int16Array(CHUNK_SAMPLES);
        this.offset = 0;
        this.port.postMessage(out.buffer, [out.buffer]);
      }
    }
    return true;
  }
}

registerProcessor('vectra-pcm-capture', PcmCaptureProcessor);
