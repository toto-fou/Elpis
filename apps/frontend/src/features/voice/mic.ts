// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/voice/mic.ts — microphone, speech detection and WAV: cuts what is said into utterances (between two silences) rendered as 16 kHz mono WAV, the format whisper expects. */
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import { voiceCompat } from "./compat.ts";

export type MicState = "stopped" | "starting" | "calibrating" | "listening" | "speaking" | "suspended";

export interface MicOptions {
  sampleRate?: number;
  silenceMs?: number;
  minUtteranceMs?: number;
  maxUtteranceSec?: number;
  prerollMs?: number;
  onUtterance?: (wav: Blob, durationMs: number, reason: string) => unknown;
  onLevel?: (rms01: number) => unknown;
  onState?: (state: MicState) => unknown;
  onError?: (message: string) => unknown;
}

interface InfosMicro {
  state: MicState;
  noise: number;
  peak: number;
  entryThreshold: number;
  exitThreshold: number;
  utterancesSent: number;
  utterancesDropped: number;
  captureRate: number;
  msPerFrame: number;
  echoCancellation: boolean | null;
}

export interface VoiceMic {
  start(): Promise<void>;
  stop(emitRest?: boolean): Promise<void>;
  suspend(): void;
  resume(): void;
  state(): MicState;
  infos(): InfosMicro;
  _resampled: typeof resample;
  _wavFromPcm: typeof wavFromPcm;
  _frameReceived(pcm: Float32Array, rms: number): void;
}

type ResolvedOptions = Required<MicOptions>;

let urlWorklet = "";

/** URL of the capture worklet, emitted hashed by the build; set once by the bridge. */
export function setWorkletUrl(url: string): void {
  urlWorklet = url;
}

// Downsampling with a windowed-sinc low-pass filter (Blackman), evaluated at the exact position of each output sample.
const PHASES = 64;
const ZEROS = 8;
const kernels = new Map<string, { half: number; table: Float32Array[] }>();

function kernelFor(ratio: number): { half: number; table: Float32Array[] } {
  const key = ratio.toFixed(6);
  const existing = kernels.get(key);
  if (existing) return existing;
  const fc = 0.46 / ratio;
  const half = Math.ceil(ZEROS * ratio);
  const width = 2 * half + 1;
  const table: Float32Array[] = new Array<Float32Array>(PHASES + 1);
  for (let ph = 0; ph <= PHASES; ph++) {
    const offset = ph / PHASES;
    const h = new Float32Array(width);
    let sum = 0;
    for (let k = 0; k < width; k++) {
      const x = k - half - offset;
      const arg = 2 * Math.PI * fc * x;
      const sinc = x === 0 ? 1 : Math.sin(arg) / arg;
      const w =
        Math.abs(x) >= half
          ? 0
          : 0.42 + 0.5 * Math.cos((Math.PI * x) / half) + 0.08 * Math.cos((2 * Math.PI * x) / half);
      h[k] = sinc * w;
      sum += h[k] ?? 0;
    }
    for (let k = 0; k < width; k++) h[k] = (h[k] ?? 0) / (sum || 1);
    table[ph] = h;
  }
  const n = { half, table };
  kernels.set(key, n);
  return n;
}

export function resample(pcm: Float32Array, from: number, to: number): Float32Array {
  if (from === to || pcm.length === 0) return pcm;
  const ratio = from / to;
  const n = Math.floor(pcm.length / ratio);
  const output = new Float32Array(n);
  if (ratio > 1) {
    const k = kernelFor(ratio);
    const half = k.half;
    const width = 2 * half + 1;
    const last = pcm.length - 1;
    for (let i = 0; i < n; i++) {
      const center = i * ratio;
      const base = Math.floor(center);
      const h = k.table[Math.round((center - base) * PHASES)] as Float32Array;
      const start = base - half;
      let acc = 0;
      if (start >= 0 && start + width - 1 <= last) {
        for (let j = 0; j < width; j++) acc += (pcm[start + j] ?? 0) * (h[j] ?? 0);
      } else {
        for (let j = 0; j < width; j++) {
          const idx = start + j;
          if (idx >= 0 && idx <= last) acc += (pcm[idx] ?? 0) * (h[j] ?? 0);
        }
      }
      output[i] = acc;
    }
  } else {
    // Upsampling by linear interpolation: rare case (8 kHz microphone).
    for (let i = 0; i < n; i++) {
      const pos = i * ratio;
      const j = Math.floor(pos);
      const f = pos - j;
      const a = pcm[j] || 0;
      const b = j + 1 < pcm.length ? (pcm[j + 1] ?? 0) : a;
      output[i] = a + (b - a) * f;
    }
  }
  return output;
}

function concat(frames: Float32Array[]): Float32Array {
  let total = 0;
  for (const t of frames) total += t.length;
  const out = new Float32Array(total);
  let pos = 0;
  for (const t of frames) {
    out.set(t, pos);
    pos += t.length;
  }
  return out;
}

export function wavFromPcm(pcm: Float32Array, rate: number): Blob {
  const octets = new ArrayBuffer(44 + pcm.length * 2);
  const vue = new DataView(octets);
  const text = (pos: number, s: string): void => {
    for (let i = 0; i < s.length; i++) vue.setUint8(pos + i, s.charCodeAt(i));
  };
  text(0, "RIFF");
  vue.setUint32(4, 36 + pcm.length * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  vue.setUint32(16, 16, true);
  vue.setUint16(20, 1, true);
  vue.setUint16(22, 1, true);
  vue.setUint32(24, rate, true);
  vue.setUint32(28, rate * 2, true);
  vue.setUint16(32, 2, true);
  vue.setUint16(34, 16, true);
  text(36, "data");
  vue.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) {
    // Clipping before conversion: an overshoot would wrap through zero and be heard as a crackle.
    const v = Math.max(-1, Math.min(1, pcm[i] ?? 0));
    vue.setInt16(44 + i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return new Blob([octets], { type: "audio/wav" });
}

// Thresholds follow the ambient noise: the microphone's automatic gain moves the noise floor and the voice level.
const ENTRY_MULT = 3.0;
const OUTPUT_MULT = 1.8;
const ENTRY_MIN = 0.012;
const OUTPUT_MIN = 0.006;
const PEAK_SHARE = 0.35;
const SIGNIFICANT_PEAK = 0.018;
const ENTRY_FLOOR = 0.004;
const PEAK_DECAY = 0.999;
const NOISE_RISE = 1.01;
const NOISE_PEAK_SHARE = 0.3;
const NOISE_MAX = 0.15;
const SPEECH_CALIBRATION = 0.05;

interface AudioWindow {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

function noop(): void {
  return undefined;
}

export function createVoiceMic(options?: MicOptions): VoiceMic {
  const o: ResolvedOptions = Object.assign(
    {
      sampleRate: 16000,
      silenceMs: 600,
      minUtteranceMs: 250,
      maxUtteranceSec: 30,
      prerollMs: 300,
      onUtterance: noop,
      onLevel: noop,
      onState: noop,
      onError: noop,
    },
    options || {},
  );

  let ctx: AudioContext | null = null;
  let stream: MediaStream | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let node: AudioWorkletNode | null = null;
  // Each stop() changes the session: a start() whose await ends after a stop releases everything.
  let session = 0;
  let onTrackEnd: (() => void) | null = null;
  let state: MicState = "stopped";
  let suspended = false;
  let msPerFrame = 20;

  let noise = 0;
  let peak = 0;
  let entryThreshold = ENTRY_MIN;
  let exitThreshold = OUTPUT_MIN;
  let commits = 0;
  let rejections = 0;
  let calibration: number[] = [];
  let calibrationMs = 0;
  let speaks = false;
  let msSinceSilence = 0;
  let utteranceMs = 0;
  let speechMs = 0;
  let frames: Float32Array[] = [];
  let preroll: Float32Array[] = [];
  let maxPreroll = 16;

  function recomputeThresholds(): void {
    let entry = Math.max(ENTRY_MIN, noise * ENTRY_MULT);
    if (peak > SIGNIFICANT_PEAK) entry = Math.min(entry, Math.max(ENTRY_FLOOR, peak * PEAK_SHARE));
    let output = Math.max(OUTPUT_MIN, noise * OUTPUT_MULT);
    if (output >= entry) output = entry * 0.6;
    entryThreshold = entry;
    exitThreshold = output;
  }

  function setState(next: MicState): void {
    if (state === next) return;
    state = next;
    try {
      o.onState(state);
    } catch (err) {
      log.warnThrottled(
        "voice:microphone state callback threw",
        "[voice] microphone state callback threw:",
        err,
      );
    }
  }

  function reset(): void {
    speaks = false;
    msSinceSilence = 0;
    utteranceMs = 0;
    speechMs = 0;
    frames = [];
    preroll = [];
  }

  function commit(reason: string): void {
    const chunks = frames;
    frames = [];
    speaks = false;
    msSinceSilence = 0;
    const duration = utteranceMs;
    // The floor applies to sound, not to total duration: the pre-roll is silence.
    const audio = speechMs;
    utteranceMs = 0;
    speechMs = 0;
    if (state !== "suspended") setState("listening");
    if (audio < o.minUtteranceMs || chunks.length === 0) {
      rejections++;
      return;
    }
    commits++;
    try {
      const raw = concat(chunks);
      // `ctx` is absent in unit tests: the target rate short-circuits resampling.
      const sourceRate = ctx ? ctx.sampleRate : o.sampleRate;
      const pcm = resample(raw, sourceRate, o.sampleRate);
      void o.onUtterance(wavFromPcm(pcm, o.sampleRate), duration, reason);
    } catch (e) {
      log.warnThrottled("voice:chunking", "[voice] audio chunking failed:", errorName(e));
      o.onError(t("chat:voice.chunking_failed"));
    }
  }

  function frameReceived(pcm: Float32Array, rms: number): void {
    if (suspended) return;
    try {
      o.onLevel(Math.min(1, rms * 8));
    } catch (err) {
      log.warnThrottled("voice:level callback threw", "[voice] level callback threw:", err);
    }

    if (calibrationMs < 500) {
      // The pre-roll runs from now on: whoever speaks right after the click does not lose their first word.
      preroll.push(pcm);
      if (preroll.length > maxPreroll) preroll.shift();
      if (!(rms > SPEECH_CALIBRATION && calibration.length >= 3)) {
        calibration.push(rms);
        calibrationMs += msPerFrame;
        if (calibrationMs >= 500) {
          calibration.sort((a, b) => a - b);
          noise = calibration[Math.floor(calibration.length / 2)] || 0;
          recomputeThresholds();
          calibration = [];
          setState("listening");
        }
        return;
      }
      calibration.sort((a, b) => a - b);
      noise = Math.min(NOISE_MAX, calibration[0] || 0);
      recomputeThresholds();
      calibration = [];
      calibrationMs = 500;
      preroll.pop();
      setState("listening");
    }

    // Continuous tracking, speech included: the peak decays slowly, the floor follows the recent minimum.
    peak = Math.max(rms, peak * PEAK_DECAY);
    noise = Math.min(NOISE_MAX, Math.min(rms, noise * NOISE_RISE));
    if (peak > SIGNIFICANT_PEAK) noise = Math.min(noise, peak * NOISE_PEAK_SHARE);
    recomputeThresholds();

    if (!speaks) {
      preroll.push(pcm);
      if (preroll.length > maxPreroll) preroll.shift();
      if (rms > entryThreshold) {
        speaks = true;
        msSinceSilence = 0;
        utteranceMs = preroll.length * msPerFrame;
        speechMs = msPerFrame;
        frames = preroll.slice();
        preroll = [];
        setState("speaking");
      }
      return;
    }

    frames.push(pcm);
    utteranceMs += msPerFrame;
    // Hysteresis: we enter above `entryThreshold`, we leave only below `exitThreshold`.
    if (rms < exitThreshold) {
      msSinceSilence += msPerFrame;
    } else {
      msSinceSilence = 0;
      speechMs += msPerFrame;
    }
    if (msSinceSilence >= o.silenceMs) {
      commit("silence");
      return;
    }
    if (utteranceMs >= o.maxUtteranceSec * 1000) {
      commit("plafond");
      // The person is still speaking: we chain into a new utterance instead of waiting for the next onset.
      if (!suspended) {
        speaks = true;
        setState("speaking");
      }
    }
  }

  /** Opens the audio context at the target rate (Chromium resamples), then at the native rate if the browser refuses (Firefox, Safari). */
  async function opensContext(f: MediaStream): Promise<{ c: AudioContext; s: MediaStreamAudioSourceNode }> {
    const w = window as unknown as AudioWindow;
    const AC = (w.AudioContext || w.webkitAudioContext) as typeof AudioContext;
    const module = urlWorklet;
    let c: AudioContext | null = null;
    const compat = voiceCompat();
    if (!compat.directNativeRate) {
      try {
        c = new AC({ sampleRate: o.sampleRate });
        await c.audioWorklet.addModule(module);
        return { c, s: c.createMediaStreamSource(f) };
      } catch {
        try {
          if (c && c.state !== "closed") await c.close();
        } catch (err) {
          log.debug("[voice] audio context already closed:", err);
        }
      }
    }
    c = new AC();
    try {
      await c.audioWorklet.addModule(module);
      return { c, s: c.createMediaStreamSource(f) };
    } catch (e) {
      try {
        await c.close();
      } catch (err) {
        log.debug("[voice] audio context already closed:", err);
      }
      throw e;
    }
  }

  function errorName(e: unknown): string {
    return e instanceof Error ? e.name : "error";
  }

  async function start(): Promise<void> {
    if (state !== "stopped") return;
    const compat = voiceCompat();
    if (!compat.dictation.ok) {
      o.onError(compat.dictation.reason);
      return;
    }
    const maSession = ++session;
    setState("starting");
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setState("stopped");
      o.onError(t("chat:voice.mic_https"));
      return;
    }
    let f: MediaStream;
    try {
      f = await navigator.mediaDevices.getUserMedia({
        audio: {
          // Echo cancellation stops the microphone from hearing the read reply again; half-duplex remains the main guard.
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
    } catch (e) {
      if (maSession !== session) return;
      setState("stopped");
      const name = (e as { name?: string } | null)?.name || "";
      log.warnThrottled("voice:microphone", "[voice] microphone unavailable:", name || "error");
      o.onError(
        name === "NotAllowedError"
          ? t("chat:voice.mic_denied")
          : name === "NotFoundError"
            ? t("chat:voice.mic_not_found")
            : name === "NotReadableError"
              ? t("chat:voice.mic_busy")
              : t("chat:voice.mic_unavailable"),
      );
      return;
    }
    if (maSession !== session) {
      f.getTracks().forEach((p) => p.stop());
      return;
    }
    stream = f;

    try {
      const open = await opensContext(f);
      if (maSession !== session) {
        try {
          await open.c.close();
        } catch (err) {
          log.debug("[voice] audio context already closed:", err);
        }
        f.getTracks().forEach((p) => p.stop());
        return;
      }
      ctx = open.c;
      source = open.s;
      node = new AudioWorkletNode(ctx, "capture-vocale");
      msPerFrame = Math.round((Math.max(128, Math.round(ctx.sampleRate * 0.02)) / ctx.sampleRate) * 1000);
      maxPreroll = Math.max(1, Math.round(o.prerollMs / msPerFrame));
      node.port.onmessage = (e: MessageEvent<{ pcm?: Float32Array; rms?: number } | null>) => {
        if (e.data && e.data.pcm) frameReceived(e.data.pcm, e.data.rms || 0);
      };
      source.connect(node);
      // No connection to the destination: routing the microphone to the speakers would create feedback.
      if (ctx.state === "suspended") await ctx.resume();
    } catch (e) {
      if (maSession !== session) return;
      await stop();
      log.warnThrottled("voice:capture", "[voice] audio capture failed:", errorName(e));
      o.onError(t("chat:voice.capture_failed"));
      return;
    }
    if (maSession !== session) return;

    // Microphone unplugged or sharing revoked: without this listener the state stayed "listening" with a meter at zero.
    const track = f.getAudioTracks()[0];
    if (track && track.addEventListener) {
      onTrackEnd = () => {
        if (maSession !== session) return;
        void stop();
        o.onError(t("chat:voice.mic_disconnected"));
      };
      track.addEventListener("ended", onTrackEnd);
    }

    suspended = false;
    calibration = [];
    calibrationMs = 0;
    reset();
    setState("calibrating");
  }

  async function stop(emitRest?: boolean): Promise<void> {
    session++;
    if (emitRest && speaks) commit("arret");
    try {
      const track = stream?.getAudioTracks()[0];
      if (track && onTrackEnd) track.removeEventListener("ended", onTrackEnd);
    } catch (err) {
      log.debug("[voice] track listener already removed:", err);
    }
    onTrackEnd = null;
    suspended = false;
    try {
      if (node) {
        node.port.postMessage({ op: "stop" });
        node.disconnect();
      }
    } catch (err) {
      log.debug("[voice] audio node already detached:", err);
    }
    try {
      source?.disconnect();
    } catch (err) {
      log.debug("[voice] audio source already detached:", err);
    }
    // Tracks stopped one by one: closing the context does not free them and the OS microphone indicator would stay on.
    try {
      stream?.getTracks().forEach((p) => p.stop());
    } catch (err) {
      log.debug("[voice] tracks already stopped:", err);
    }
    try {
      if (ctx && ctx.state !== "closed") await ctx.close();
    } catch (err) {
      log.debug("[voice] audio context already closed:", err);
    }
    node = null;
    source = null;
    stream = null;
    ctx = null;
    reset();
    setState("stopped");
  }

  return {
    start,
    stop,
    /** Half-duplex: cuts listening while a reply is read (basic echo guard). */
    suspend() {
      if (state === "stopped") return;
      if (speaks) commit("suspension");
      suspended = true;
      reset();
      setState("suspended");
    },
    resume() {
      if (state === "stopped" || !suspended) return;
      suspended = false;
      reset();
      setState("listening");
    },
    state: () => state,
    infos() {
      let aec: boolean | null = null;
      try {
        const track = stream?.getAudioTracks()[0];
        const r = track && track.getSettings ? track.getSettings() : null;
        if (r && r.echoCancellation !== undefined) aec = !!r.echoCancellation;
      } catch (err) {
        log.debug("[voice] track settings unavailable:", err);
      }
      return {
        state,
        noise: Number(noise.toFixed(5)),
        peak: Number(peak.toFixed(5)),
        entryThreshold: Number(entryThreshold.toFixed(5)),
        exitThreshold: Number(exitThreshold.toFixed(5)),
        utterancesSent: commits,
        utterancesDropped: rejections,
        captureRate: ctx ? ctx.sampleRate : 0,
        msPerFrame,
        echoCancellation: aec,
      };
    },
    _resampled: resample,
    _wavFromPcm: wavFromPcm,
    _frameReceived: frameReceived,
  };
}
