// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/voice/worklet.ts — mic capture on the audio thread: 20 ms frames (samples and RMS level), loaded by module URL. */

interface PortAudio {
  onmessage: ((e: { data: { op?: string } | null }) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}
declare class AudioWorkletProcessor {
  readonly port: PortAudio;
}
declare const sampleRate: number;
declare function registerProcessor(name: string, ctor: new () => AudioWorkletProcessor): void;

class CaptureProcessor extends AudioWorkletProcessor {
  private readonly size = Math.max(128, Math.round(sampleRate * 0.02));
  private readonly buffer = new Float32Array(this.size);
  private written = 0;
  private active = true;

  constructor() {
    super();
    this.port.onmessage = (e) => {
      if (e.data && e.data.op === "stop") this.active = false;
    };
  }

  process(inputs: Float32Array[][]): boolean {
    if (!this.active) return false;
    const channel = inputs[0]?.[0];
    if (!channel || channel.length === 0) return true;
    let read = 0;
    while (read < channel.length) {
      const place = Math.min(this.size - this.written, channel.length - read);
      this.buffer.set(channel.subarray(read, read + place), this.written);
      this.written += place;
      read += place;
      if (this.written < this.size) continue;
      let sum = 0;
      for (let i = 0; i < this.size; i++) sum += (this.buffer[i] ?? 0) ** 2;
      const rms = Math.sqrt(sum / this.size);
      const copy = this.buffer.slice(0);
      this.port.postMessage({ pcm: copy, rms }, [copy.buffer]);
      this.written = 0;
    }
    return true;
  }
}

registerProcessor("capture-vocale", CaptureProcessor);
