// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/voice/compat.ts — browser compatibility of voice: identification, capability detection, known workarounds. */
import { t } from "../../platform/i18n";

export interface BrowserInfo {
  name: string;
  version: number;
  engine: string;
}

interface Capability {
  ok: boolean;
  reason: string;
}

export interface VoiceDiagnostic {
  browser: BrowserInfo;
  dictation: Capability;
  read: Capability;
  directNativeRate: boolean;
  warning: string | null;
}

/** Diagnosis environment, supplied in tests; capabilities are read as they are. */
interface VoiceEnvironment {
  ua?: string;
  isSecureContext?: boolean;
  mediaDevices?: { getUserMedia?: unknown } | null;
  AudioContext?: unknown;
  AudioWorkletNode?: unknown;
  Audio?: unknown;
  fetch?: unknown;
  AbortController?: unknown;
}

/** Oldest proven or still-maintained versions, per engine. */
const MINIMUM: Readonly<Record<string, number>> = { firefox: 115, chromium: 100, safari: 16 };

/** Engines on which voice has been proven; others pass if they have the capabilities, with a warning. */
const TESTES: Readonly<Record<string, boolean>> = { firefox: true, chromium: true };

/** Name and major version from the User-Agent; order matters (Edge and Opera also announce Chrome). */
function identified(ua: unknown): BrowserInfo {
  const s = String(ua || "");
  let m: RegExpMatchArray | null;
  if ((m = s.match(/Firefox\/(\d+)/)) && !/Seamonkey/i.test(s)) {
    return { name: "Firefox", version: +(m[1] ?? 0), engine: "firefox" };
  }
  if ((m = s.match(/Edg(?:e|A|iOS)?\/(\d+)/)))
    return { name: "Edge", version: +(m[1] ?? 0), engine: "chromium" };
  if ((m = s.match(/OPR\/(\d+)/))) return { name: "Opera", version: +(m[1] ?? 0), engine: "chromium" };
  if ((m = s.match(/(?:Chrome|Chromium|CriOS)\/(\d+)/))) {
    return { name: "Chrome", version: +(m[1] ?? 0), engine: "chromium" };
  }
  if (/Safari\//.test(s) && (m = s.match(/Version\/(\d+)/))) {
    return { name: "Safari", version: +(m[1] ?? 0), engine: "safari" };
  }
  return { name: t("chat:voice.compat.unknown_browser"), version: 0, engine: "inconnu" };
}

function versionName(nav: BrowserInfo): string {
  return nav.version ? `${nav.name} ${nav.version}` : nav.name;
}

/** The computation on an explicit environment, testable without a browser. */
export function diagnose(env: VoiceEnvironment): VoiceDiagnostic {
  const nav = identified(env.ua);
  const minimum = MINIMUM[nav.engine];
  const tooOld = !!(minimum && nav.version && nav.version < minimum);

  let dictation: Capability = { ok: true, reason: "" };
  const AC = env.AudioContext;
  const protoAC = (AC as { prototype?: object } | undefined)?.prototype;
  if (tooOld) {
    dictation = {
      ok: false,
      reason: t("chat:voice.compat.too_old_dictation", {
        browser: versionName(nav),
        name: nav.name,
        minimum,
      }),
    };
  } else if (env.isSecureContext === false) {
    dictation = {
      ok: false,
      reason: t("chat:voice.compat.insecure"),
    };
  } else if (!env.mediaDevices || typeof env.mediaDevices.getUserMedia !== "function") {
    dictation = { ok: false, reason: t("chat:voice.compat.no_mic") };
  } else if (typeof AC !== "function") {
    dictation = { ok: false, reason: t("chat:voice.compat.no_audio") };
  } else if (typeof env.AudioWorkletNode !== "function" || !(protoAC && "audioWorklet" in protoAC)) {
    dictation = {
      ok: false,
      reason: t("chat:voice.compat.no_worklet", { browser: versionName(nav) }),
    };
  }

  let read: Capability = { ok: true, reason: "" };
  if (tooOld) {
    read = { ok: false, reason: t("chat:voice.compat.too_old_reading", { browser: versionName(nav) }) };
  } else if (
    typeof env.Audio !== "function" ||
    typeof env.fetch !== "function" ||
    typeof env.AbortController !== "function"
  ) {
    read = { ok: false, reason: t("chat:voice.compat.no_reading") };
  }

  const directNativeRate = nav.engine === "firefox" || nav.engine === "safari";

  let warning: string | null = null;
  if ((dictation.ok || read.ok) && !TESTES[nav.engine]) {
    warning = t("chat:voice.compat.untested", { browser: versionName(nav) });
  }

  return {
    browser: nav,
    dictation,
    read,
    directNativeRate,
    warning,
  };
}

interface VoiceWindow {
  isSecureContext?: boolean;
  AudioContext?: unknown;
  webkitAudioContext?: unknown;
  AudioWorkletNode?: unknown;
  Audio?: unknown;
  fetch?: unknown;
  AbortController?: unknown;
}

let cache: VoiceEnvironment | null = null;

/** Diagnosis of the current browser: the environment is cached, the texts follow the language. */
export function voiceCompat(): VoiceDiagnostic {
  if (cache) return diagnose(cache);
  const w: VoiceWindow = typeof window !== "undefined" ? (window as unknown as VoiceWindow) : {};
  const n = typeof navigator !== "undefined" ? navigator : undefined;
  cache = {
    ua: n?.userAgent,
    isSecureContext: w.isSecureContext,
    mediaDevices: n?.mediaDevices,
    AudioContext: w.AudioContext || w.webkitAudioContext,
    AudioWorkletNode: w.AudioWorkletNode,
    Audio: w.Audio,
    fetch: w.fetch,
    AbortController: w.AbortController,
  };
  return diagnose(cache);
}
