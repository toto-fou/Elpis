// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/voice/playback.ts — reply playback as a queue: at most two syntheses requested at a time, played without gap or overlap, fade-out stop. */
import type { HttpClient } from "../../platform/http/client";
import { failureMessage } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";

interface ReaderContext {
  http: HttpClient;
  onState?: (active: boolean) => unknown;
  onError?: (message: string) => unknown;
}

export interface VoicePlayer {
  enqueue(text: string, auto?: boolean): void;
  stop(): void;
  newGeneration(): number;
  isActive(): boolean;
  lastText(): string;
  recentTexts(): string[];
  finishedSince(): number;
}

interface ElementFile {
  text: string;
  auto: boolean;
  gen: number;
  promise: Promise<Blob> | null;
  abandon: AbortController | null;
}

/** A hard cut makes a click: a 60 ms fade removes it. */
const FADE_MS = 60;
const FADE_STEP = 4;
/** A synthesis that never comes back would freeze the queue: 20 s is a failure. */
const SYNTHESIS_DELAY_MS = 20000;
/** Bounded overlap: the request for one sentence goes out while the previous one is read, no more than two in flight. */
const MAX_IN_FLIGHT = 2;

function isAbandon(e: unknown): boolean {
  return !!(e && (e as { name?: string }).name === "AbortError");
}

class ReadError extends Error {
  status?: number;
}

export function createVoicePlayer(ctx: ReaderContext): VoicePlayer {
  const http = ctx.http;
  const onState = ctx.onState || (() => undefined);
  const onError = ctx.onError || (() => undefined);

  let file: ElementFile[] = [];
  let generation = 0;
  let active = false;
  let pumpInProgress = false;
  let audio: HTMLAudioElement | null = null;
  let currentUrl: string | null = null;
  let fadeTimer: ReturnType<typeof setInterval> | null = null;
  let lastText = "";
  let endAt = 0;
  // Resolution of the clip in progress: `pause()` does not fire `ended`; without this handle a Stop left the queue suspended.
  let setEnd: (() => void) | null = null;
  const recents: string[] = [];

  function finishSet(): void {
    const f = setEnd;
    setEnd = null;
    if (f) f();
  }

  function setPlaying(next: boolean): void {
    if (active === next) return;
    active = next;
    if (!next) endAt = Date.now();
    try {
      void onState(active);
    } catch (err) {
      log.warnThrottled("voice:playback state callback threw", "[voice] playback state callback threw:", err);
    }
  }

  function abandonAll(): void {
    for (const e of file) {
      if (e.abandon) {
        try {
          e.abandon.abort();
        } catch (err) {
          log.debug("[voice] playback abort skipped:", err);
        }
      }
    }
    file = [];
  }

  function released(): void {
    if (currentUrl) {
      try {
        URL.revokeObjectURL(currentUrl);
      } catch (err) {
        log.debug("[voice] object URL already released:", err);
      }
      currentUrl = null;
    }
  }

  function feed(): void {
    let inFlight = 0;
    for (let i = 0; i < file.length && inFlight < MAX_IN_FLIGHT; i++) {
      const e = file[i];
      if (e && !e.promise) request(e);
      inFlight++;
    }
  }

  function request(element: ElementFile): void {
    const abandon = new AbortController();
    element.abandon = abandon;
    let expire = false;
    const timer = setTimeout(() => {
      expire = true;
      abandon.abort();
    }, SYNTHESIS_DELAY_MS);
    element.promise = (async (): Promise<Blob> => {
      const r = await http
        .bytes(
          "/api/voice/speak",
          { method: "POST", signal: abandon.signal },
          { json: { text: element.text, auto: !!element.auto } },
        )
        .finally(() => clearTimeout(timer));
      if (r.type === "ok") return r.value;
      if (r.type === "aborted" && expire) throw new Error(t("chat:voice.playback_silent"));
      // Intentional abort, end of session or stale reply: nothing to show (the end of session is announced elsewhere).
      if (r.type === "aborted" || r.type === "expired" || r.type === "stale")
        throw new DOMException("playback request abandoned", "AbortError");
      const message =
        failureMessage(r, t("chat:voice.playback_failed_retry"), {
          detail: true,
          network: t("chat:voice.playback_network"),
        }) ?? t("chat:voice.playback_failed");
      const err = new ReadError(message);
      if ("status" in r) err.status = r.status;
      throw err;
    })();
    // Without this sink, an aborted request surfaces as an "unhandled rejection" on each Escape.
    element.promise.catch((err: unknown) => log.debug("[voice] playback request rejected:", err));
  }

  function played(blob: Blob): Promise<void> {
    return new Promise<void>((resolve) => {
      released();
      setEnd = resolve;
      currentUrl = URL.createObjectURL(blob);
      if (!audio) audio = new Audio();
      audio.onended = finishSet;
      audio.onerror = finishSet;
      audio.volume = 1;
      audio.src = currentUrl;
      const p = audio.play() as Promise<void> | undefined;
      void p?.catch((e: unknown) => {
        // Playback refused for lack of a user gesture (voice reply enabled before any interaction).
        if (!isAbandon(e)) {
          void onError(t("chat:voice.playback_blocked"));
        }
        finishSet();
      });
    });
  }

  async function pump(): Promise<void> {
    if (pumpInProgress) return;
    pumpInProgress = true;
    try {
      while (file.length) {
        feed();
        const element = file[0];
        if (!element) break;
        if (element.gen !== generation) {
          file.shift();
          continue;
        }
        let blob: Blob;
        try {
          blob = await (element.promise as Promise<Blob>);
        } catch (e) {
          // The queue may have been replaced while waiting: we only touch our own element.
          if (file[0] === element) file.shift();
          if (element.gen === generation && !isAbandon(e)) {
            void onError((e instanceof Error && e.message) || t("chat:voice.playback_failed"));
            // A service failure applies to the whole reply: not one toast per sentence.
            abandonAll();
          }
          continue;
        }
        if (file[0] !== element) continue;
        file.shift();
        if (element.gen !== generation) continue;
        setPlaying(true);
        lastText = element.text;
        recents.push(element.text);
        if (recents.length > 3) recents.shift();
        await played(blob);
      }
    } finally {
      pumpInProgress = false;
      released();
      setPlaying(false);
    }
  }

  return {
    /** Queues a chunk; `auto` distinguishes automatic playback from the "read" click. */
    enqueue(text, auto) {
      const t = (text || "").trim();
      if (!t) return;
      file.push({ text: t, auto: !!auto, gen: generation, promise: null, abandon: null });
      feed();
      void pump();
    },
    /** Stops everything: queue emptied, requests abandoned, fade-out. */
    stop() {
      generation++;
      abandonAll();
      if (!audio || audio.paused) {
        // `play()` may still be pending: the clip has not started but `pump()` already awaits it.
        try {
          if (audio) audio.pause();
        } catch (err) {
          log.debug("[voice] audio element already released:", err);
        }
        finishSet();
        setPlaying(false);
        return;
      }
      if (fadeTimer) {
        clearInterval(fadeTimer);
        fadeTimer = null;
      }
      const step = audio.volume / FADE_STEP;
      const timer = setInterval(
        () => {
          if (!audio) {
            clearInterval(timer);
            fadeTimer = null;
            return;
          }
          audio.volume = Math.max(0, audio.volume - step);
          if (audio.volume <= 0.001) {
            clearInterval(timer);
            fadeTimer = null;
            try {
              audio.pause();
            } catch (err) {
              log.debug("[voice] audio element already released:", err);
            }
            audio.volume = 1;
            finishSet();
            released();
            setPlaying(false);
          }
        },
        Math.round(FADE_MS / FADE_STEP),
      );
      fadeTimer = timer;
    },
    /** Invalidates what is queued without cutting the current reading (reply regenerated). */
    newGeneration() {
      generation++;
      abandonAll();
      return generation;
    },
    isActive: () => active || file.length > 0,
    lastText: () => lastText,
    recentTexts: () => recents.slice(),
    finishedSince: () => (active ? 0 : Date.now() - endAt),
  };
}
