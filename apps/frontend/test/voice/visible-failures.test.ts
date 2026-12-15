// SPDX-License-Identifier: MIT
/** apps/frontend/test/voice/visible-failures.test.ts — dictation: a refused or failing microphone is shown with a clear message, and unavailable server limits fall back to the defaults with a trace. */
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";

import { createVoiceMic } from "../../src/features/voice/mic";
import type { MicOptions } from "../../src/features/voice/mic";
import { createVoice } from "../../src/features/voice/voice";
import { clientSurFetch } from "../aides";

vi.mock("../../src/features/voice/compat.ts", () => ({
  voiceCompat: () => ({
    browser: { name: "test", version: 1, engine: "chromium" },
    dictation: { ok: true, reason: "" },
    read: { ok: true, reason: "" },
    directNativeRate: true,
    warning: null,
  }),
}));

let avertir: MockInstance;
let horloge = 0;
beforeEach(() => {
  // Each test starts after the throttle window of the previous one.
  horloge += 120_000;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(horloge);
  avertir = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const SUITE = "Réessayez, ou demandez à votre administrateur si le problème persiste.";

async function demarrerRefuse(erreur: unknown): Promise<string[]> {
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: () => Promise.reject(erreur) } });
  const messages: string[] = [];
  const micro = createVoiceMic({ onError: (m) => messages.push(m) });
  await micro.start();
  return messages;
}

describe("microphone start", () => {
  it.each([
    [
      "NotAllowedError",
      "Accès au micro refusé. Pour le réautoriser : icône à gauche de l'adresse, puis Micro.",
    ],
    ["NotFoundError", "Aucun micro détecté."],
    ["NotReadableError", "Micro occupé par une autre application."],
  ])("%s shows its mapped message", async (nom, message) => {
    expect(await demarrerRefuse(Object.assign(new Error("raw browser text"), { name: nom }))).toEqual([
      message,
    ]);
  });

  it("any other failure shows generic wording, never the raw browser message", async () => {
    const messages = await demarrerRefuse(new Error("device /dev/secret exploded"));
    expect(messages).toEqual(["Micro indisponible. " + SUITE]);
    expect(avertir).toHaveBeenCalled();
    expect(JSON.stringify(avertir.mock.calls)).not.toContain("secret");
  });
});

describe("server limits", () => {
  async function demarrerAvec(reponse: () => Response | null) {
    const options: MicOptions[] = [];
    const v = createVoice(
      {
        settings: ref({ voice_input_enabled: true }),
        features: ref({ voice_stt: true }),
        inputMessage: ref(""),
      },
      {
        http: clientSurFetch(() => reponse()),
        showToast: () => undefined,
        deps: {
          createMic: (o) => {
            options.push(o);
            return { start: () => Promise.resolve(), stop: () => Promise.resolve() } as never;
          },
        },
      },
    );
    await v.toggleDictation();
    return options[0];
  }

  it.each([
    ["a 500 response", () => new Response("{}", { status: 500 })],
    ["no response", () => null],
  ])("%s keeps the defaults and leaves a trace", async (_nom, rep) => {
    const o = await demarrerAvec(rep);
    expect(o).toMatchObject({ maxUtteranceSec: 30, sampleRate: 16000 });
    expect(avertir.mock.calls.some((c) => String(c[0]).includes("voice limits unavailable"))).toBe(true);
  });

  it("limits sent by the server are applied", async () => {
    const o = await demarrerAvec(
      () =>
        new Response(
          JSON.stringify({
            stt: true,
            tts: true,
            dictation: true,
            reply: false,
            language: "fr",
            sample_rate: 8000,
            max_utterance_sec: 12,
            max_upload_mb: 10,
            max_chars: 5000,
            voice: "x",
          }),
          { status: 200 },
        ),
    );
    expect(o).toMatchObject({ maxUtteranceSec: 12, sampleRate: 8000 });
  });
});
