// SPDX-License-Identifier: MIT
/** apps/core/test/voice/transcription-reply.test.ts — a transcription is decoded as JSON only when the reply says it is JSON. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { configFileOf } from "@elpis/config";

import { silenceWav, transcribe } from "../../src/voice/client";
import { configVoix } from "../../src/voice/config";
import { FauxLan } from "../faux-lan";

describe("transcription reply content type", () => {
  let lan: FauxLan;
  beforeAll(async () => {
    lan = await FauxLan.demarrer();
  });
  afterAll(async () => {
    await lan.arreter();
  });

  it("a plain-text reply whose text is valid JSON is the transcription", async () => {
    const cfg = { ...configVoix(configFileOf({})).stt, endpoint_url: lan.url };
    for (const texte of ["42", "true", '"quarante-deux"', "[1]", "null"]) {
      lan.reponses = [{ statut: 200, texte: ` ${texte} `, type: "text/plain" }];
      expect((await transcribe(silenceWav(), cfg, 1000)).text, texte).toBe(texte);
    }
  });

  it("a JSON reply is decoded", async () => {
    const cfg = { ...configVoix(configFileOf({})).stt, endpoint_url: lan.url };
    lan.reponses = [{ statut: 200, json: { text: " bonjour " } }];
    expect((await transcribe(silenceWav(), cfg, 1000)).text).toBe("bonjour");
  });
});
