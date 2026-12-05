// SPDX-License-Identifier: MIT
/** apps/core/test/voice/json-text.test.ts — JSON the voice client reads from the engines (transcription replies, per byte form) and sends them (synthesis request), compared on values. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { configFileOf } from "@elpis/config";

import { silenceWav, synthesize, transcribe } from "../../src/voice/client";
import { configVoix } from "../../src/voice/config";
import { FauxLan } from "../faux-lan";

const b64 = (...parts: (string | number[])[]): string =>
  Buffer.concat(parts.map((p) => (typeof p === "string" ? Buffer.from(p, "utf8") : Buffer.from(p)))).toString(
    "base64",
  );

describe("voice engines JSON (fake LAN engine)", () => {
  let lan: FauxLan;
  beforeAll(async () => {
    lan = await FauxLan.demarrer();
  });
  afterAll(async () => {
    await lan.arreter();
  });

  // JSON reply bytes -> transcription text (a reply that is not JSON is the text itself)
  const FORMS: [string, string, string][] = [
    ["non-ASCII", b64('{"text": " Été 日本 "}'), "Été 日本"],
    ["escaped non-ASCII", b64('{"text": "\\u00c9t\\u00e9"}'), "Été"],
    ["byte order mark", b64([0xef, 0xbb, 0xbf], '{"text": "bonjour"}'), "bonjour"],
    ["bare NaN score", b64('{"text": "bonjour", "no_speech_prob": NaN}'), "bonjour"],
    ["not JSON", b64("bonjour à tous"), "bonjour à tous"],
    ["invalid UTF-8", b64('{"text": "a', [0xff], '"}'), '{"text": "a\ufffd"}'],
  ];
  it.each(FORMS)("transcription reply: %s", async (_name, bytes, text) => {
    const cfg = { ...configVoix(configFileOf({})).stt, endpoint_url: lan.url };
    lan.reponses = [{ statut: 200, octets: bytes, type: "application/json" }];
    expect((await transcribe(silenceWav(), cfg, 1000)).text).toBe(text);
  });

  it("synthesis request: the JSON of the text, voice and speed", async () => {
    lan.reponses = [{ statut: 200, octets: "UklGRg==" }];
    lan.vues.length = 0;
    await synthesize("L'été, 日本.", {
      ...configVoix(configFileOf({})).tts,
      endpoint_url: lan.url,
      speed: 1.25,
    });
    expect(JSON.parse(Buffer.from(lan.vues[0]?.corps ?? "", "base64").toString())).toEqual({
      text: "L'été, 日本.",
      voice: "fr_FR-siwis-medium",
      speed: 1.25,
    });
    lan.reponses = [{ statut: 200, octets: "UklGRg==" }];
    lan.vues.length = 0;
    await synthesize("x", { ...configVoix(configFileOf({})).tts, endpoint_url: lan.url, speed: 1 });
    expect(Buffer.from(lan.vues[0]?.corps ?? "", "base64").toString()).toBe(
      '{"text":"x","voice":"fr_FR-siwis-medium","speed":1}',
    );
  });
});
