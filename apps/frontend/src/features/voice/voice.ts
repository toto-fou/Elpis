// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/voice/voice.ts — dictation and read-aloud in the chat: utterances transcribed after the draft, sentence-by-sentence reading of replies, echo guard. */
import { schemaReponseEtatVoix, schemaReponseTranscription } from "@elpis/contracts";
import { computed, ref, watch } from "vue";
import type { Ref } from "vue";

import type { HttpClient } from "../../platform/http/client";
import { failureMessage } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";

import { voiceCompat } from "./compat.ts";
import type { VoiceDiagnostic } from "./compat.ts";
import { createVoicePlayer } from "./playback.ts";
import type { VoicePlayer } from "./playback.ts";
import { createVoiceMic } from "./mic.ts";
import type { MicState, VoiceMic, MicOptions } from "./mic.ts";
import { createSegmenter } from "./segmenter.ts";
import type { Segmenter } from "./segmenter.ts";

interface MessageVocal {
  role?: string;
  content?: unknown;
}

interface VoiceSettings {
  voice_input_enabled?: boolean;
  voice_reply_enabled?: boolean;
  voice_reply_tools_enabled?: boolean;
  [key: string]: unknown;
}

interface VoiceFeatures {
  voice_stt?: boolean;
  voice_tts?: boolean;
  [key: string]: unknown;
}

export interface VoiceRefs {
  settings?: Ref<VoiceSettings | null | undefined>;
  features?: Ref<VoiceFeatures | null | undefined>;
  inputMessage: Ref<string>;
  inputRef?: Ref<{ focus?: () => void } | null | undefined>;
  messages?: Ref<MessageVocal[]>;
}

export interface VoiceContext {
  http: HttpClient;
  showToast(message: string, type?: string): void;
  announce?: (message: string) => void;
  autoResize?: () => void;
  nextTick?: (fn: () => void) => unknown;
  /** Test substitutions: microphone, browser diagnosis. */
  deps?: {
    createMic?: (options: MicOptions) => VoiceMic;
    diagnostic?: () => VoiceDiagnostic;
  };
}

interface EchoContext {
  suspect: boolean;
  recents: string[];
}

/** Loose comparison for the echo guard: punctuation and case are ignored. */
function normalized(t: string | null | undefined): string {
  return (t || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Timeout of a transcription: covers the server's (10 s + 3 x the duration, up to 180 s) with a margin. */
function transcriptionDelay(durationMs: unknown): number {
  const s = (Number(durationMs) || 0) / 1000;
  return Math.min(210000, Math.max(45000, (30 + 3 * s) * 1000));
}

export function createVoice(refs: VoiceRefs, ctx: VoiceContext) {
  const { settings, features, inputMessage, inputRef, messages } = refs;
  const { http, showToast } = ctx;

  const voiceState = ref<MicState>("stopped");
  const voiceLevel = ref(0);
  const voiceBusy = ref(false);
  const voiceReading = ref(false);
  const voiceReadingIdx = ref(-1);

  let micro: VoiceMic | null = null;
  let reader: VoicePlayer | null = null;
  let segmenteur: Segmenter | null = null;
  let toolSegmenter: Segmenter | null = null;
  let resumeMic: ReturnType<typeof setTimeout> | null = null;
  let anchor = -1;
  let lastInserted = "";
  let spokenMain = "";
  let spokenTools = "";
  let saidThisTurn = false;
  let mutedThisTurn = false;

  // Synchronous lock set before any await: a double click would create two microphones, the first of which could no longer be stopped.
  let startInProgress = false;
  let startCancelled = false;
  let session = 0;
  let nextNumber = 0;
  let nextToInsert = 0;
  let results = new Map<number, string | null>();
  let inFlight = 0;

  const compat = (ctx.deps?.diagnostic ?? voiceCompat)();
  const micAvailable = compat.dictation.ok;
  const readAvailable = compat.read.ok;

  const voiceCanDictate = computed(
    () => !!(micAvailable && features?.value?.voice_stt && settings?.value?.voice_input_enabled),
  );
  const voiceCanRead = computed(() => !!(readAvailable && features?.value?.voice_tts));
  const voiceAutoRead = computed(() => !!(voiceCanRead.value && settings?.value?.voice_reply_enabled));
  const voiceAutoReadTools = computed(
    () => !!(voiceAutoRead.value && settings?.value?.voice_reply_tools_enabled),
  );

  function player(): VoicePlayer {
    if (reader) return reader;
    const p = createVoicePlayer({
      http,
      onState: (active) => {
        voiceReading.value = active;
        if (!active && !(reader && reader.isActive())) voiceReadingIdx.value = -1;
        if (!micro) return;
        if (active) {
          if (resumeMic) {
            clearTimeout(resumeMic);
            resumeMic = null;
          }
          micro.suspend();
        } else {
          // 400 ms: the time for the reverb tail to fall.
          resumeMic = setTimeout(() => {
            resumeMic = null;
            if (micro && voiceState.value !== "stopped") micro.resume();
          }, 400);
        }
      },
      onError: (message) => showToast(message, "error"),
    });
    reader = p;
    return p;
  }

  function speakMessage(idx: number, text: unknown): void {
    if (!voiceCanRead.value) return;
    if (voiceReadingIdx.value === idx) {
      stopSpeaking();
      return;
    }
    const p = player();
    p.stop();
    const seg = createSegmenter({ first: 60, next: 200 });
    const chunks = seg.push(String(text || "")).concat(seg.flush());
    if (!chunks.length) {
      showToast(t("chat:voice.nothing_to_read"));
      return;
    }
    voiceReadingIdx.value = idx;
    for (const m of chunks) p.enqueue(m, false);
  }

  function stopSpeaking(): void {
    if (reader) reader.stop();
    voiceReadingIdx.value = -1;
  }

  /** Queues chunks and records that the user spoke this turn. */
  function dis(chunks: string[] | null | undefined): void {
    if (mutedThisTurn || !chunks || !chunks.length) return;
    const p = player();
    for (const m of chunks) p.enqueue(m, true);
    saidThisTurn = true;
  }

  /** Last assistant message displayed: a resume extends its text, already read. */
  function shownAssistantText(): string {
    const list = messages?.value;
    if (!Array.isArray(list)) return "";
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      if (m && m.role === "assistant") return String(m.content || "");
      if (m && m.role === "user") return "";
    }
    return "";
  }

  function onAssistantStart(resume?: boolean): void {
    segmenteur = null;
    toolSegmenter = null;
    spokenMain = "";
    spokenTools = "";
    saidThisTurn = false;
    mutedThisTurn = false;
    if (!voiceAutoRead.value) return;
    segmenteur = createSegmenter({ first: 40, next: 160 });
    if (resume) spokenMain = shownAssistantText();
    player().newGeneration();
  }

  /** The body of the reply, at the render's pace. */
  function onAssistantStream(accumulated: unknown): void {
    if (!voiceAutoRead.value || !segmenteur) return;
    const all = String(accumulated || "");
    if (all.indexOf(spokenMain) !== 0) {
      // Body rewritten (resume, regeneration): re-sync without reading again what was already spoken.
      spokenMain = all;
      return;
    }
    const delta = all.slice(spokenMain.length);
    if (!delta) return;
    spokenMain = all;
    dis(segmenteur.push(delta));
  }

  /** What the assistant announces before a tool call: separate buffer, reset at each tool turn. */
  function onAssistantToolStream(accumulated: unknown): void {
    if (!voiceAutoReadTools.value || mutedThisTurn) return;
    const all = String(accumulated || "");
    if (!toolSegmenter) toolSegmenter = createSegmenter({ first: 40, next: 160 });
    if (all.indexOf(spokenTools) !== 0) {
      // New tool turn: the rest of the previous one is flushed before continuing.
      dis(toolSegmenter.flush());
      spokenTools = "";
    }
    const delta = all.slice(spokenTools.length);
    if (!delta) return;
    spokenTools = all;
    dis(toolSegmenter.push(delta));
  }

  function onAssistantFinal(fullText: unknown, cancelled?: boolean): void {
    const toolsEnd = toolSegmenter;
    toolSegmenter = null;
    // An interrupted generation is not read: the user has just asked for silence.
    if (cancelled) {
      segmenteur = null;
      spokenMain = "";
      spokenTools = "";
      stopSpeaking();
      return;
    }
    if (toolsEnd) dis(toolsEnd.flush());
    if (!voiceAutoRead.value || !segmenteur) {
      segmenteur = null;
      return;
    }
    const all = String(fullText || "");
    if (spokenMain && all.indexOf(spokenMain) === 0) {
      dis(segmenteur.push(all.slice(spokenMain.length)));
    } else if (!saidThisTurn) {
      // Nothing was spoken for the turn: a short reply arrived in one block.
      dis(segmenteur.push(all));
    }
    // Otherwise nothing: the server's text does not line up with what was said; a silent end beats a repeated reply.
    dis(segmenteur.flush());
    segmenteur = null;
    spokenMain = "";
    spokenTools = "";
  }

  function inserted(text: string): void {
    const current = String(inputMessage.value || "");
    if (anchor < 0 || anchor > current.length) anchor = current.length;
    // If the last insertion is no longer where expected, re-anchor at the end rather than overwrite typing.
    if (lastInserted && current.slice(anchor - lastInserted.length, anchor) !== lastInserted) {
      anchor = current.length;
    }
    const before = current.slice(0, anchor);
    const after = current.slice(anchor);
    const separator = before && !/\s$/.test(before) ? " " : "";
    const appended = separator + text;
    inputMessage.value = before + appended + after;
    anchor += appended.length;
    lastInserted = appended;
    // A programmatic write does not trigger `autoResize`: the area would stay one line high.
    if (ctx.nextTick) {
      ctx.nextTick(() => {
        if (ctx.autoResize) ctx.autoResize();
      });
    } else if (ctx.autoResize) {
      ctx.autoResize();
    }
  }

  /** Inserts, in speaking order, everything that arrived; a discarded utterance keeps its place with `null`. */
  function empty(): void {
    while (results.has(nextToInsert)) {
      const text = results.get(nextToInsert);
      results.delete(nextToInsert);
      nextToInsert++;
      if (text) inserted(text);
    }
  }

  function newSession(): void {
    session++;
    nextNumber = 0;
    nextToInsert = 0;
    results = new Map();
  }

  /** Text echo guard: an utterance started less than 800 ms after a reading and contained in what was said is not the user's. */
  function isEcho(text: string, context: EchoContext | null): boolean {
    if (!context || !context.suspect) return false;
    const heard = normalized(text);
    if (!heard) return false;
    return normalized(context.recents.join(" ")).indexOf(heard) >= 0;
  }

  /** Stops dictation on a service failure: a single message; the microphone does not send into the void. */
  function dictationFailure(message: string, mySession: number): void {
    if (mySession !== session) return;
    showToast(message, "error");
    newSession();
    void stopped(false);
  }

  async function onUtterance(blob: Blob, durationMs: number): Promise<void> {
    const mySession = session;
    const number = nextNumber++;
    // Echo context frozen at the end of the utterance, not on return.
    let echo: EchoContext | null = null;
    if (reader) {
      const end = reader.finishedSince();
      echo = {
        suspect: end < (Number(durationMs) || 0) + 800,
        recents: reader.recentTexts ? reader.recentTexts() : [reader.lastText()],
      };
    }
    const form = new FormData();
    form.append("file", blob, "dictee.wav");
    inFlight++;
    voiceBusy.value = true;
    const abandon = new AbortController();
    let expire = false;
    const timer = setTimeout(() => {
      expire = true;
      abandon.abort();
    }, transcriptionDelay(durationMs));
    let text: string | null = null;
    try {
      const r = await http.request(
        "/api/voice/transcribe",
        { method: "POST", body: form, signal: abandon.signal },
        { schema: schemaReponseTranscription },
      );
      if (r.type === "aborted") {
        dictationFailure(expire ? t("chat:voice.engine_silent") : t("chat:voice.interrupted"), mySession);
        return;
      }
      if (r.type === "expired" || r.type === "stale") {
        // The end of session is announced by the guard: dictation stops without a second message.
        if (mySession === session) {
          newSession();
          void stopped(false);
        }
        return;
      }
      if (r.type === "network") {
        dictationFailure(t("chat:voice.engine_unreachable"), mySession);
        return;
      }
      if (r.type !== "ok") {
        const message =
          failureMessage(r, t("chat:voice.transcription_failed_retry"), {
            detail: true,
          }) ?? t("chat:voice.transcription_failed");
        // An utterance refused on its own (too long, format) is not a failure; everything else stops dictation.
        if (r.type === "rejected" && (r.status === 400 || r.status === 413 || r.status === 415)) {
          if (mySession === session) showToast(message, "error");
        } else {
          dictationFailure(`${message} ${t("chat:voice.stopped")}`, mySession);
        }
        return;
      }
      const j = r.value;
      const heard = j.text.trim();
      if (!heard) {
        // The server answers 200 with an empty text for an unusable utterance: it is reported only for a sentence of one second or more.
        const ms = Number(j.duration_ms) || 0;
        const reason = j.rejected;
        if (mySession === session && reason && reason !== "trop court" && ms >= 1000) {
          showToast(t("chat:voice.not_recognized"));
        }
        return;
      }
      if (isEcho(heard, echo)) return;
      text = heard;
    } catch (e) {
      dictationFailure(
        t("chat:voice.transcription_error", { message: e instanceof Error ? e.message : String(e) }),
        mySession,
      );
    } finally {
      clearTimeout(timer);
      inFlight = Math.max(0, inFlight - 1);
      voiceBusy.value = inFlight > 0;
      if (mySession === session) {
        results.set(number, text);
        empty();
      }
    }
  }

  /** Server limits, re-read at each start: a change in the console applies without reloading. */
  async function loadCaps(): Promise<{ maxUtteranceSec: number; sampleRate: number }> {
    const r = await http.request("/api/voice/status", {}, { schema: schemaReponseEtatVoix });
    if (r.type === "ok") {
      return {
        maxUtteranceSec: Number(r.value.max_utterance_sec) || 30,
        sampleRate: Number(r.value.sample_rate) || 16000,
      };
    }
    log.warnThrottled("voice:limits", "[voice] voice limits unavailable, defaults kept:", r.type);
    return { maxUtteranceSec: 30, sampleRate: 16000 };
  }

  let vu: HTMLElement | null = null;
  function setLevel(v: number): void {
    if (!vu || !vu.isConnected) vu = document.getElementById("voice-vu");
    if (vu) vu.style.width = `${(2 + v * 14).toFixed(1)}px`;
  }

  function createMic(settings: { maxUtteranceSec: number; sampleRate: number }): VoiceMic {
    return (ctx.deps?.createMic ?? createVoiceMic)({
      sampleRate: settings.sampleRate,
      maxUtteranceSec: settings.maxUtteranceSec,
      onUtterance,
      onLevel: setLevel,
      onState: (e) => {
        voiceState.value = e;
        if (e === "stopped") setLevel(0);
      },
      onError: (message) => {
        showToast(message, "error");
        // A microphone error stops only dictation: the reading in progress is not involved.
        newSession();
        void stopped(false);
      },
    });
  }

  async function toggleDictation(): Promise<void> {
    if (!voiceCanDictate.value || startInProgress) return;
    if (voiceState.value !== "stopped") {
      await stopped(true);
      return;
    }
    startInProgress = true;
    startCancelled = false;
    try {
      // A dictation that starts during a reading cuts the voice: it is a "let me speak".
      if (reader && reader.isActive()) stopSpeaking();
      const settings = await loadCaps();
      if (startCancelled) return;
      micro = createMic(settings);
      anchor = String(inputMessage.value || "").length;
      lastInserted = "";
      await micro.start();
    } finally {
      startInProgress = false;
    }
    if (voiceState.value !== "stopped" && ctx.announce) ctx.announce(t("chat:voice.on"));
    if (inputRef?.value?.focus) {
      try {
        inputRef.value.focus();
      } catch (err) {
        log.debug("[voice] input focus skipped:", err);
      }
    }
  }

  async function stopped(emitRest: boolean): Promise<void> {
    if (resumeMic) {
      clearTimeout(resumeMic);
      resumeMic = null;
    }
    if (micro) await micro.stop(!!emitRest);
    setLevel(0);
  }

  /** Stops dictation alone, when the message is sent; what is still being transcribed is abandoned. */
  function stopDictation(): void {
    if (voiceState.value === "stopped" && !startInProgress) return;
    if (startInProgress) startCancelled = true;
    newSession();
    void stopped(false);
  }

  /** Stops everything, dictation and reading (logout, conversation change). */
  function cancelVoice(): void {
    newSession();
    void stopped(false);
    stopSpeaking();
    segmenteur = null;
    toolSegmenter = null;
    mutedThisTurn = true;
  }

  /** Escape: first the voice speaking, then on the second Escape the microphone; true if something was interrupted. */
  function voiceEscape(): boolean {
    if (voiceReading.value || voiceReadingIdx.value >= 0 || (reader && reader.isActive())) {
      stopSpeaking();
      segmenteur = null;
      toolSegmenter = null;
      mutedThisTurn = true;
      return true;
    }
    if (voiceState.value !== "stopped") {
      void stopped(true);
      return true;
    }
    return false;
  }

  // Unticking "Dictation" during a dictation: the button disappears, the microphone must stop with it.
  watch(voiceCanDictate, (possible) => {
    if (!possible && voiceState.value !== "stopped") void stopped(false);
  });

  let stoppedCache = false;
  const onVisibility = (): void => {
    if (document.hidden && voiceState.value !== "stopped") {
      stoppedCache = true;
      void stopped(true);
    } else if (!document.hidden && stoppedCache) {
      stoppedCache = false;
      showToast(t("chat:voice.stopped_hidden"));
    }
  };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);

  return {
    voiceState,
    voiceLevel,
    voiceBusy,
    voiceReading,
    voiceReadingIdx,
    voiceCanDictate,
    voiceCanRead,
    voiceAutoRead,
    voiceMicAvailable: micAvailable,
    toggleDictation,
    stopDictation,
    cancelVoice,
    voiceEscape,
    speakMessage,
    stopSpeaking,
    onAssistantStart,
    onAssistantStream,
    onAssistantToolStream,
    onAssistantFinal,
    _createSegmenter: createSegmenter,
    _release: (): void => {
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
    },
  };
}

export type VoiceSurface = ReturnType<typeof createVoice>;
