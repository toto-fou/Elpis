// SPDX-License-Identifier: MIT
/** apps/core/test/voice/characterization-coercions.test.ts — what the voice folder reads today from its untyped sources: the `voice` section of config.json and the replies of the speech services. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Dict } from "@elpis/common";
import { configFileOf } from "@elpis/config";

import { detailHttp, listeModeles, synthesize, transcribe, silenceWav } from "../../src/voice/client";
import { readScores } from "../../src/voice/service-reply-schema";
import { configVoix, drapeauxVoix } from "../../src/voice/config";
import type { SttConfig, TtsConfig } from "../../src/voice/config";
import { VoiceError } from "../../src/voice/erreurs";
import { ReponseHttp } from "../../src/llm/client-http";
import { FauxLan } from "../faux-lan";
import type { ReponseScriptee } from "../faux-lan";

/** One line per case, `form -> outcome`: the tables stay reviewable. */
function tab(rows: readonly unknown[]): string {
  const cell = (c: unknown): string =>
    JSON.stringify(c, (_k, v: unknown) =>
      typeof v === "string" && v.length > 60
        ? `${v.slice(0, 12)}...(${v.length})`
        : typeof v === "number" && !Number.isFinite(v)
          ? String(v)
          : v,
    ) ?? "undefined";
  return `\n${rows.map((r) => (Array.isArray(r) ? r.map(cell).join("  ->  ") : cell(r))).join("\n")}\n`;
}

/** The part of a section the tables below look at. */
function lu(voice: unknown, section: "stt" | "tts", ...cles: string[]): unknown[] {
  const cfg = configVoix(configFileOf({ voice }))[section] as Dict;
  return cles.map((c) => cfg[c]);
}

describe("voice section: one key at a time", () => {
  it("enabled: forms of the gate; an address is needed for each service", () => {
    const forms: unknown[] = [true, false, "true", "yes", 1, 0, null, "", [], {}];
    expect(
      tab(
        forms.map((v) => {
          const cfg = configVoix(
            configFileOf({
              voice: { enabled: v, stt: { endpoint_url: "http://s" }, tts: { endpoint_url: "http://t" } },
            }),
          );
          return [v, cfg.enabled, drapeauxVoix(cfg)];
        }),
      ),
    ).toMatchInlineSnapshot(`
      "
      true  ->  true  ->  [true,true]
      false  ->  false  ->  [false,false]
      "true"  ->  true  ->  [true,true]
      "yes"  ->  true  ->  [true,true]
      1  ->  true  ->  [true,true]
      0  ->  false  ->  [false,false]
      null  ->  false  ->  [false,false]
      ""  ->  false  ->  [false,false]
      []  ->  false  ->  [false,false]
      {}  ->  false  ->  [false,false]
      "
    `);
  });

  it("verify: words, 0/1, text and non-text", () => {
    const forms: unknown[] = [
      true,
      false,
      "false",
      " OFF ",
      "0",
      "non",
      "no",
      "n",
      "yes",
      "oui",
      "1",
      0,
      1,
      2,
      "",
      null,
      "x",
      [],
      {},
    ];
    expect(
      tab(
        forms.map((v) => [
          v,
          ...lu({ stt: { verify: v }, tts: { verify: v } }, "stt", "verify"),
          ...lu({ tts: { verify: v } }, "tts", "verify"),
        ]),
      ),
    ).toMatchInlineSnapshot(`
      "
      true  ->  true  ->  true
      false  ->  false  ->  false
      "false"  ->  false  ->  false
      " OFF "  ->  false  ->  false
      "0"  ->  false  ->  false
      "non"  ->  false  ->  false
      "no"  ->  false  ->  false
      "n"  ->  false  ->  false
      "yes"  ->  true  ->  true
      "oui"  ->  true  ->  true
      "1"  ->  true  ->  true
      0  ->  false  ->  false
      1  ->  true  ->  true
      2  ->  true  ->  true
      ""  ->  true  ->  true
      null  ->  true  ->  true
      "x"  ->  true  ->  true
      []  ->  true  ->  true
      {}  ->  true  ->  true
      "
    `);
  });

  it("integer keys: timeout_sec (5..300), max_upload_mb (1..50), max_concurrent (1..8)", () => {
    const forms: unknown[] = [
      30,
      29.5,
      30.5,
      30.9,
      -5,
      "30",
      " 30 ",
      "30.5",
      "1e2",
      "0x10",
      "6_0",
      "",
      null,
      true,
      false,
      [30],
      {},
      1e30,
      "9".repeat(400),
      "nan",
      "inf",
      3,
      0,
      500,
    ];
    expect(
      tab(
        forms.map((v) => [
          v,
          ...lu(
            { stt: { timeout_sec: v, max_upload_mb: v, max_concurrent: v } },
            "stt",
            "timeout_sec",
            "max_upload_mb",
            "max_concurrent",
          ),
        ]),
      ),
    ).toMatchInlineSnapshot(`
      "
      30  ->  30  ->  30  ->  8
      29.5  ->  29  ->  29  ->  8
      30.5  ->  30  ->  30  ->  8
      30.9  ->  30  ->  30  ->  8
      -5  ->  5  ->  1  ->  1
      "30"  ->  30  ->  30  ->  8
      " 30 "  ->  30  ->  30  ->  8
      "30.5"  ->  30  ->  1  ->  1
      "1e2"  ->  30  ->  1  ->  1
      "0x10"  ->  30  ->  1  ->  1
      "6_0"  ->  30  ->  1  ->  1
      ""  ->  30  ->  10  ->  1
      null  ->  30  ->  10  ->  1
      true  ->  30  ->  1  ->  1
      false  ->  30  ->  1  ->  1
      [30]  ->  30  ->  1  ->  1
      {}  ->  30  ->  1  ->  1
      1e+30  ->  30  ->  1  ->  1
      "999999999999...(400)"  ->  30  ->  1  ->  1
      "nan"  ->  30  ->  1  ->  1
      "inf"  ->  30  ->  1  ->  1
      3  ->  5  ->  3  ->  3
      0  ->  5  ->  1  ->  1
      500  ->  300  ->  50  ->  8
      "
    `);
  });

  it("decimal keys: logprob_min (-5..0) and speed (0.5..2), rounded to 3 places", () => {
    const forms: unknown[] = [
      -1,
      -0.12345,
      -9,
      0.4,
      0.0005,
      "-0.7",
      " -0.7 ",
      "1e-1",
      "nan",
      "inf",
      "",
      null,
      true,
      [1],
      1.23456,
      2.5,
      0.5,
    ];
    expect(
      tab(
        forms.map((v) => [
          v,
          ...lu({ stt: { logprob_min: v } }, "stt", "logprob_min"),
          ...lu({ tts: { speed: v } }, "tts", "speed"),
        ]),
      ),
    ).toMatchInlineSnapshot(`
      "
      -1  ->  -1  ->  0.5
      -0.12345  ->  -0.123  ->  0.5
      -9  ->  -5  ->  0.5
      0.4  ->  0  ->  0.5
      0.0005  ->  0  ->  0.5
      "-0.7"  ->  -0.7  ->  0.5
      " -0.7 "  ->  -0.7  ->  0.5
      "1e-1"  ->  0  ->  0.5
      "nan"  ->  -1  ->  1
      "inf"  ->  -1  ->  1
      ""  ->  -1  ->  1
      null  ->  -1  ->  1
      true  ->  -1  ->  1
      [1]  ->  -1  ->  1
      1.23456  ->  0  ->  1.235
      2.5  ->  0  ->  2
      0.5  ->  0  ->  0.5
      "
    `);
  });

  it("text keys: endpoint_url, model, language, voice, token, prompt", () => {
    const forms: unknown[] = ["x", " X/ ", "", "  ", null, 5, true, [], {}, "http://h//", "é".repeat(2100)];
    const keys = ["endpoint_url", "model", "language", "token", "prompt"];
    expect(
      tab(
        forms.map((v) => [
          v,
          ...lu({ stt: Object.fromEntries(keys.map((k) => [k, v])) }, "stt", ...keys).map((x) =>
            typeof x === "string" && x.length > 40 ? x.length : x,
          ),
        ]),
      ),
    ).toMatchInlineSnapshot(`
      "
      "x"  ->  "x"  ->  "x"  ->  "x"  ->  "x"  ->  "x"
      " X/ "  ->  "X"  ->  "X/"  ->  "X/"  ->  "X/"  ->  " X/ "
      ""  ->  ""  ->  ""  ->  "fr"  ->  ""  ->  ""
      "  "  ->  ""  ->  ""  ->  "fr"  ->  ""  ->  ""
      null  ->  ""  ->  ""  ->  "fr"  ->  ""  ->  ""
      5  ->  ""  ->  ""  ->  "fr"  ->  ""  ->  ""
      true  ->  ""  ->  ""  ->  "fr"  ->  ""  ->  ""
      []  ->  ""  ->  ""  ->  "fr"  ->  ""  ->  ""
      {}  ->  ""  ->  ""  ->  "fr"  ->  ""  ->  ""
      "http://h//"  ->  "http://h"  ->  "http://h//"  ->  "http://h//"  ->  "http://h//"  ->  "http://h//"
      "éééééééééééé...(2100)"  ->  2100  ->  2100  ->  2100  ->  2100  ->  2000
      "
    `);
    expect(
      tab(
        forms.map((v) => [
          v,
          ...lu(
            { tts: { voice: v, endpoint_url: v, model: v, token: v } },
            "tts",
            "voice",
            "endpoint_url",
            "model",
            "token",
          ),
        ]),
      ),
    ).toMatchInlineSnapshot(`
      "
      "x"  ->  "x"  ->  "x"  ->  "x"  ->  "x"
      " X/ "  ->  "X/"  ->  "X"  ->  "X/"  ->  "X/"
      ""  ->  "fr_FR-siwis-medium"  ->  ""  ->  ""  ->  ""
      "  "  ->  "fr_FR-siwis-medium"  ->  ""  ->  ""  ->  ""
      null  ->  "fr_FR-siwis-medium"  ->  ""  ->  ""  ->  ""
      5  ->  "fr_FR-siwis-medium"  ->  ""  ->  ""  ->  ""
      true  ->  "fr_FR-siwis-medium"  ->  ""  ->  ""  ->  ""
      []  ->  "fr_FR-siwis-medium"  ->  ""  ->  ""  ->  ""
      {}  ->  "fr_FR-siwis-medium"  ->  ""  ->  ""  ->  ""
      "http://h//"  ->  "http://h//"  ->  "http://h"  ->  "http://h//"  ->  "http://h//"
      "éééééééééééé...(2100)"  ->  "éééééééééééé...(2100)"  ->  "éééééééééééé...(2100)"  ->  "éééééééééééé...(2100)"  ->  "éééééééééééé...(2100)"
      "
    `);
  });

  it("format: trimmed and in any case; an unknown word takes the default", () => {
    const forms: unknown[] = [
      "openai",
      " OpenAI ",
      "llama-audio",
      "piper-http",
      "elpis-tts",
      "whisper.cpp",
      "autre",
      "",
      null,
      5,
    ];
    expect(
      tab(
        forms.map((v) => [
          v,
          ...lu({ stt: { format: v } }, "stt", "format"),
          ...lu({ tts: { format: v } }, "tts", "format"),
        ]),
      ),
    ).toMatchInlineSnapshot(`
      "
      "openai"  ->  "openai"  ->  "openai"
      " OpenAI "  ->  "openai"  ->  "openai"
      "llama-audio"  ->  "llama-audio"  ->  "elpis-tts"
      "piper-http"  ->  "whisper.cpp"  ->  "piper-http"
      "elpis-tts"  ->  "whisper.cpp"  ->  "elpis-tts"
      "whisper.cpp"  ->  "whisper.cpp"  ->  "elpis-tts"
      "autre"  ->  "whisper.cpp"  ->  "elpis-tts"
      ""  ->  "whisper.cpp"  ->  "elpis-tts"
      null  ->  "whisper.cpp"  ->  "elpis-tts"
      5  ->  "whisper.cpp"  ->  "elpis-tts"
      "
    `);
  });

  it("the section itself: absent, null or not an object", () => {
    expect(
      tab(
        [null, "x", [], 5, { stt: "x", tts: [] }, { stt: null }].map((v) => [
          v,
          configVoix(configFileOf({ voice: v })),
        ]),
      ),
    ).toMatchInlineSnapshot(`
      "
      null  ->  {"enabled":false,"stt":{"endpoint_url":"","format":"whisper.cpp","model":"","language":"fr","prompt":"","token":"","logprob_min":-1,"timeout_sec":30,"max_upload_mb":10,"max_utterance_sec":30,"max_concurrent":1,"verify":true},"tts":{"endpoint_url":"","format":"elpis-tts","model":"","token":"","voice":"fr_FR-siwis-medium","speed":1,"timeout_sec":30,"max_chars":4000,"max_concurrent":2,"verify":true}}
      "x"  ->  {"enabled":false,"stt":{"endpoint_url":"","format":"whisper.cpp","model":"","language":"fr","prompt":"","token":"","logprob_min":-1,"timeout_sec":30,"max_upload_mb":10,"max_utterance_sec":30,"max_concurrent":1,"verify":true},"tts":{"endpoint_url":"","format":"elpis-tts","model":"","token":"","voice":"fr_FR-siwis-medium","speed":1,"timeout_sec":30,"max_chars":4000,"max_concurrent":2,"verify":true}}
      []  ->  {"enabled":false,"stt":{"endpoint_url":"","format":"whisper.cpp","model":"","language":"fr","prompt":"","token":"","logprob_min":-1,"timeout_sec":30,"max_upload_mb":10,"max_utterance_sec":30,"max_concurrent":1,"verify":true},"tts":{"endpoint_url":"","format":"elpis-tts","model":"","token":"","voice":"fr_FR-siwis-medium","speed":1,"timeout_sec":30,"max_chars":4000,"max_concurrent":2,"verify":true}}
      5  ->  {"enabled":false,"stt":{"endpoint_url":"","format":"whisper.cpp","model":"","language":"fr","prompt":"","token":"","logprob_min":-1,"timeout_sec":30,"max_upload_mb":10,"max_utterance_sec":30,"max_concurrent":1,"verify":true},"tts":{"endpoint_url":"","format":"elpis-tts","model":"","token":"","voice":"fr_FR-siwis-medium","speed":1,"timeout_sec":30,"max_chars":4000,"max_concurrent":2,"verify":true}}
      {"stt":"x","tts":[]}  ->  {"enabled":false,"stt":{"endpoint_url":"","format":"whisper.cpp","model":"","language":"fr","prompt":"","token":"","logprob_min":-1,"timeout_sec":30,"max_upload_mb":10,"max_utterance_sec":30,"max_concurrent":1,"verify":true},"tts":{"endpoint_url":"","format":"elpis-tts","model":"","token":"","voice":"fr_FR-siwis-medium","speed":1,"timeout_sec":30,"max_chars":4000,"max_concurrent":2,"verify":true}}
      {"stt":null}  ->  {"enabled":false,"stt":{"endpoint_url":"","format":"whisper.cpp","model":"","language":"fr","prompt":"","token":"","logprob_min":-1,"timeout_sec":30,"max_upload_mb":10,"max_utterance_sec":30,"max_concurrent":1,"verify":true},"tts":{"endpoint_url":"","format":"elpis-tts","model":"","token":"","voice":"fr_FR-siwis-medium","speed":1,"timeout_sec":30,"max_chars":4000,"max_concurrent":2,"verify":true}}
      "
    `);
  });
});

describe("replies of the speech services", () => {
  let lan: FauxLan;
  beforeAll(async () => {
    lan = await FauxLan.demarrer();
  });
  afterAll(async () => {
    await lan.arreter();
  });

  const section = (format: string): SttConfig => ({
    ...configVoix(configFileOf({})).stt,
    format,
    endpoint_url: lan.url,
  });
  const voix = (format: string, extra: Partial<TtsConfig> = {}): TtsConfig => ({
    ...configVoix(configFileOf({})).tts,
    format,
    endpoint_url: lan.url,
    ...extra,
  });

  async function issue<T>(p: Promise<T>): Promise<unknown> {
    try {
      return await p;
    } catch (e) {
      if (e instanceof VoiceError) return [e.name, e.statut, e.message, e.code ?? null];
      return ["crash", (e as Error).name, (e as Error).message];
    }
  }

  const rep = (...r: ReponseScriptee[]): void => {
    lan.reponses = r;
  };
  const brut = (texte: string): ReponseScriptee => ({ statut: 200, texte, type: "application/json" });

  it("whisper.cpp transcription: the forms of the body", async () => {
    const corps: (string | ReponseScriptee)[] = [
      '{"text": " bonjour ", "segments": [{"avg_logprob": -0.2, "no_speech_prob": 0.1}, {"avg_logprob": -0.4, "no_speech_prob": 0.3}]}',
      '{"text": "a", "segments": [{"avg_logprob": true, "no_speech_prob": "0.2"}, 5, null, {"avg_logprob": 1.0}]}',
      '{"text": "a", "segments": [{"avg_logprob": NaN, "no_speech_prob": Infinity}]}',
      '{"text": "a", "segments": "abc"}',
      '{"text": "a", "segments": {"x": 1}}',
      '{"text": "a", "segments": 5}',
      '{"text": "a", "segments": null}',
      '{"text": "a", "segments": []}',
      '{"text": 5}',
      '{"text": true}',
      '{"text": ["a", "b"]}',
      '{"text": null}',
      '{"text": ""}',
      "{}",
      '"bonjour"',
      '"  "',
      "5",
      "true",
      "false",
      "null",
      '["a"]',
      "[]",
      "<html>erreur</html>",
      "  texte brut  ",
      "",
    ];
    const out: unknown[] = [];
    for (const c of corps) {
      rep(typeof c === "string" ? brut(c) : c);
      out.push([c, await issue(transcribe(silenceWav(), section("whisper.cpp"), 1000))]);
    }
    expect(tab(out)).toMatchInlineSnapshot(`
      "
      "{\\"text\\": \\" b...(127)"  ->  {"text":"bonjour","avg_logprob":-0.30000000000000004,"no_speech_prob":0.3}
      "{\\"text\\": \\"a\\"...(106)"  ->  {"text":"a","avg_logprob":1,"no_speech_prob":null}
      "{\\"text\\": \\"a\\"...(77)"  ->  {"text":"a","avg_logprob":null,"no_speech_prob":null}
      "{\\"text\\": \\"a\\", \\"segments\\": \\"abc\\"}"  ->  {"text":"a","avg_logprob":null,"no_speech_prob":null}
      "{\\"text\\": \\"a\\", \\"segments\\": {\\"x\\": 1}}"  ->  {"text":"a","avg_logprob":null,"no_speech_prob":null}
      "{\\"text\\": \\"a\\", \\"segments\\": 5}"  ->  {"text":"a","avg_logprob":null,"no_speech_prob":null}
      "{\\"text\\": \\"a\\", \\"segments\\": null}"  ->  {"text":"a","avg_logprob":null,"no_speech_prob":null}
      "{\\"text\\": \\"a\\", \\"segments\\": []}"  ->  {"text":"a","avg_logprob":null,"no_speech_prob":null}
      "{\\"text\\": 5}"  ->  ["VoiceRefus",502,"Réponse inattendue du moteur vocal.",0]
      "{\\"text\\": true}"  ->  ["VoiceRefus",502,"Réponse inattendue du moteur vocal.",0]
      "{\\"text\\": [\\"a\\", \\"b\\"]}"  ->  ["VoiceRefus",502,"Réponse inattendue du moteur vocal.",0]
      "{\\"text\\": null}"  ->  {"text":"","avg_logprob":null,"no_speech_prob":null}
      "{\\"text\\": \\"\\"}"  ->  {"text":"","avg_logprob":null,"no_speech_prob":null}
      "{}"  ->  {"text":"","avg_logprob":null,"no_speech_prob":null}
      "\\"bonjour\\""  ->  {"text":"bonjour","avg_logprob":null,"no_speech_prob":null}
      "\\"  \\""  ->  {"text":"","avg_logprob":null,"no_speech_prob":null}
      "5"  ->  ["VoiceRefus",502,"Réponse inattendue du moteur vocal.",0]
      "true"  ->  ["VoiceRefus",502,"Réponse inattendue du moteur vocal.",0]
      "false"  ->  ["VoiceRefus",502,"Réponse inattendue du moteur vocal.",0]
      "null"  ->  {"text":"","avg_logprob":null,"no_speech_prob":null}
      "[\\"a\\"]"  ->  ["VoiceRefus",502,"Réponse inattendue du moteur vocal.",0]
      "[]"  ->  ["VoiceRefus",502,"Réponse inattendue du moteur vocal.",0]
      "<html>erreur</html>"  ->  {"text":"<html>erreur</html>","avg_logprob":null,"no_speech_prob":null}
      "  texte brut  "  ->  {"text":"texte brut","avg_logprob":null,"no_speech_prob":null}
      ""  ->  {"text":"","avg_logprob":null,"no_speech_prob":null}
      "
    `);
  });

  it("llama-audio transcription: the chat reply forms", async () => {
    const corps: unknown[] = [
      { choices: [{ message: { content: "Bonjour" } }] },
      { choices: [{ message: { content: "<think>x</think> salut" } }] },
      { choices: [{ message: { content: "```\ntexte\n```" } }] },
      {
        choices: [
          {
            message: {
              content: [
                { type: "text", text: "a" },
                { type: "text", text: "b" },
              ],
            },
          },
        ],
      },
      { choices: [{ message: { content: [{ text: "a" }, 5, null, { x: 1 }] } }] },
      { choices: [{ message: { content: [{ text: 5 }] } }] },
      { choices: [{ message: { content: null } }] },
      { choices: [{ message: { content: 5 } }] },
      { choices: [{ message: { content: true } }] },
      { choices: [{ message: {} }] },
      { choices: [{}] },
      { choices: [] },
      { choices: "x" },
      {},
      [],
      "x",
    ];
    const out: unknown[] = [];
    for (const c of corps) {
      rep({ statut: 200, json: c });
      out.push([c, await issue(transcribe(silenceWav(), section("llama-audio"), 1000))]);
    }
    expect(tab(out)).toMatchInlineSnapshot(`
      "
      {"choices":[{"message":{"content":"Bonjour"}}]}  ->  {"text":"Bonjour","avg_logprob":null,"no_speech_prob":null}
      {"choices":[{"message":{"content":"<think>x</think> salut"}}]}  ->  {"text":"salut","avg_logprob":null,"no_speech_prob":null}
      {"choices":[{"message":{"content":"\`\`\`\\ntexte\\n\`\`\`"}}]}  ->  {"text":"texte","avg_logprob":null,"no_speech_prob":null}
      {"choices":[{"message":{"content":[{"type":"text","text":"a"},{"type":"text","text":"b"}]}}]}  ->  {"text":"a b","avg_logprob":null,"no_speech_prob":null}
      {"choices":[{"message":{"content":[{"text":"a"},5,null,{"x":1}]}}]}  ->  {"text":"a","avg_logprob":null,"no_speech_prob":null}
      {"choices":[{"message":{"content":[{"text":5}]}}]}  ->  {"text":"","avg_logprob":null,"no_speech_prob":null}
      {"choices":[{"message":{"content":null}}]}  ->  ["VoiceRefus",502,"Réponse inattendue du moteur audio.",0]
      {"choices":[{"message":{"content":5}}]}  ->  ["VoiceRefus",502,"Réponse inattendue du moteur audio.",0]
      {"choices":[{"message":{"content":true}}]}  ->  ["VoiceRefus",502,"Réponse inattendue du moteur audio.",0]
      {"choices":[{"message":{}}]}  ->  ["VoiceRefus",502,"Réponse inattendue du moteur audio.",0]
      {"choices":[{}]}  ->  ["VoiceRefus",502,"Réponse inattendue du moteur audio.",0]
      {"choices":[]}  ->  ["VoiceRefus",502,"Réponse inattendue du moteur audio.",0]
      {"choices":"x"}  ->  ["VoiceRefus",502,"Réponse inattendue du moteur audio.",0]
      {}  ->  ["VoiceRefus",502,"Réponse inattendue du moteur audio.",0]
      []  ->  ["VoiceRefus",502,"Réponse inattendue du moteur audio.",0]
      "x"  ->  ["VoiceRefus",502,"Réponse inattendue du moteur audio.",0]
      "
    `);
  });

  it("error bodies: the detail of a refusal", () => {
    const bodies = [
      '{"error": {"message": "boom"}}',
      '{"error": "boom"}',
      '{"error": {"message": 5}}',
      '{"error": {"code": 5}, "message": 12}',
      '{"error": 5}',
      '{"error": ""}',
      '{"detail": "d"}',
      '{"detail": 5}',
      '{"detail": ["x"]}',
      "[]",
      "plain text",
      "",
    ];
    const reponse = (t: string): ReponseHttp =>
      new ReponseHttp({
        statusCode: 500,
        request: { method: "POST", url: "http://x" },
        content: new TextEncoder().encode(t),
        headers: {},
      });
    expect(tab(bodies.map((b) => [b, detailHttp(reponse(b))]))).toMatchInlineSnapshot(`
      "
      "{\\"error\\": {\\"message\\": \\"boom\\"}}"  ->  "boom"
      "{\\"error\\": \\"boom\\"}"  ->  "boom"
      "{\\"error\\": {\\"message\\": 5}}"  ->  "{\\"error\\": {\\"message\\": 5}}"
      "{\\"error\\": {\\"code\\": 5}, \\"message\\": 12}"  ->  "{\\"error\\": {\\"code\\": 5}, \\"message\\": 12}"
      "{\\"error\\": 5}"  ->  "{\\"error\\": 5}"
      "{\\"error\\": \\"\\"}"  ->  "{\\"error\\": \\"\\"}"
      "{\\"detail\\": \\"d\\"}"  ->  "d"
      "{\\"detail\\": 5}"  ->  "{\\"detail\\": 5}"
      "{\\"detail\\": [\\"x\\"]}"  ->  "{\\"detail\\": [\\"x\\"]}"
      "[]"  ->  "[]"
      "plain text"  ->  "plain text"
      ""  ->  ""
      "
    `);
  });

  it("segment scores", () => {
    const forms: Dict[] = [
      { segments: [{ avg_logprob: -0.5, no_speech_prob: 0.2 }] },
      { segments: [{ avg_logprob: true }, { avg_logprob: false }] },
      { segments: [] },
      { segments: "ab" },
      { segments: [1, "x", null, []] },
      {},
    ];
    expect(tab(forms.map((f) => [f, readScores(f)]))).toMatchInlineSnapshot(`
      "
      {"segments":[{"avg_logprob":-0.5,"no_speech_prob":0.2}]}  ->  [-0.5,0.2]
      {"segments":[{"avg_logprob":true},{"avg_logprob":false}]}  ->  [null,null]
      {"segments":[]}  ->  [null,null]
      {"segments":"ab"}  ->  [null,null]
      {"segments":[1,"x",null,[]]}  ->  [null,null]
      {}  ->  [null,null]
      "
    `);
  });

  it("model lists: OpenAI-style bodies", async () => {
    const corps: unknown[] = [
      { data: [{ id: "b" }, { id: "a" }, { id: "b" }] },
      { data: [{ model: "m1" }, { name: "n1" }, { id: "", model: "m2" }, "plain", "  "] },
      { data: [{ id: 5 }, { id: true }, 5, null, [], {}] },
      { models: [{ id: "x" }] },
      { data: [], models: [{ id: "y" }] },
      { data: "x" },
      { data: 5 },
      ["a", { id: "b" }],
      [],
      {},
      "x",
      5,
      null,
    ];
    const out: unknown[] = [];
    for (const c of corps) {
      rep({ statut: 200, json: c });
      out.push([c, await issue(listeModeles("stt", { ...section("openai"), model: "a" }))]);
    }
    rep(brut("<html>"));
    out.push(["<html>", await issue(listeModeles("stt", section("openai")))]);
    expect(tab(out)).toMatchInlineSnapshot(`
      "
      {"data":[{"id":"b"},{"id":"a"},{"id":"b"}]}  ->  {"models":[{"id":"b","label":"b"},{"id":"a","label":"a"}],"current":"a","source":"GET /v1/models"}
      {"data":[{"model":"m1"},{"name":"n1"},{"id":"","model":"m2"},"plain","  "]}  ->  {"models":[{"id":"m1","label":"m1"},{"id":"n1","label":"n1"},{"id":"m2","label":"m2"},{"id":"plain","label":"plain"}],"current":null,"source":"GET /v1/models"}
      {"data":[{"id":5},{"id":true},5,null,[],{}]}  ->  {"models":[],"current":null,"source":"GET /v1/models"}
      {"models":[{"id":"x"}]}  ->  {"models":[{"id":"x","label":"x"}],"current":"x","source":"GET /v1/models"}
      {"data":[],"models":[{"id":"y"}]}  ->  {"models":[{"id":"y","label":"y"}],"current":"y","source":"GET /v1/models"}
      {"data":"x"}  ->  {"models":[],"current":null,"source":"GET /v1/models"}
      {"data":5}  ->  {"models":[],"current":null,"source":"GET /v1/models"}
      ["a",{"id":"b"}]  ->  {"models":[{"id":"a","label":"a"},{"id":"b","label":"b"}],"current":"a","source":"GET /v1/models"}
      []  ->  {"models":[],"current":null,"source":"GET /v1/models"}
      {}  ->  {"models":[],"current":null,"source":"GET /v1/models"}
      "x"  ->  {"models":[],"current":null,"source":"GET /v1/models"}
      5  ->  {"models":[],"current":null,"source":"GET /v1/models"}
      null  ->  {"models":[],"current":null,"source":"GET /v1/models"}
      "<html>"  ->  ["VoiceRefus",502,"Réponse inattendue du moteur vocal (JSON attendu).",0]
      "
    `);
  });

  it("voices: elpis-tts and Piper bodies", async () => {
    const elpis: unknown[] = [
      { installed: [{ name: "v1", quality: "medium" }, { name: "v2" }], default: "v2" },
      { installed: [{ name: 5, quality: 3 }, { name: "" }, 5, null, { quality: "x" }] },
      { installed: "x" },
      { installed: 5 },
      { installed: [], default: 5 },
      [],
      "x",
    ];
    const out: unknown[] = [];
    for (const c of elpis) {
      rep({ statut: 200, json: c });
      out.push(["elpis", c, await issue(listeModeles("tts", voix("elpis-tts", { voice: "v1" })))]);
    }
    const piper: [unknown, unknown][] = [
      [
        {
          v1: { audio: { quality: "medium" } },
          v2: {},
          v3: 5,
          v4: { audio: 5 },
          v5: { audio: { quality: 5 } },
        },
        { voice: { name: "v1" } },
      ],
      [[], {}],
      ["x", { voice: 5 }],
      [{ a: {} }, []],
      [{ a: {} }, { voice: { name: 5 } }],
    ];
    for (const [voices, info] of piper) {
      rep({ statut: 200, json: voices }, { statut: 200, json: info });
      out.push([
        "piper",
        voices,
        info,
        await issue(listeModeles("tts", voix("piper-http", { voice: "v2" }))),
      ]);
    }
    expect(tab(out)).toMatchInlineSnapshot(`
      "
      "elpis"  ->  {"installed":[{"name":"v1","quality":"medium"},{"name":"v2"}],"default":"v2"}  ->  {"models":[{"id":"v1","label":"v1 (medium)"},{"id":"v2","label":"v2"}],"current":"v2","source":"GET /voices"}
      "elpis"  ->  {"installed":[{"name":5,"quality":3},{"name":""},5,null,{"quality":"x"}]}  ->  {"models":[],"current":null,"source":"GET /voices"}
      "elpis"  ->  {"installed":"x"}  ->  {"models":[],"current":null,"source":"GET /voices"}
      "elpis"  ->  {"installed":5}  ->  {"models":[],"current":null,"source":"GET /voices"}
      "elpis"  ->  {"installed":[],"default":5}  ->  {"models":[],"current":null,"source":"GET /voices"}
      "elpis"  ->  []  ->  {"models":[],"current":null,"source":"GET /voices"}
      "elpis"  ->  "x"  ->  {"models":[],"current":null,"source":"GET /voices"}
      "piper"  ->  {"v1":{"audio":{"quality":"medium"}},"v2":{},"v3":5,"v4":{"audio":5},"v5":{"audio":{"quality":5}}}  ->  {"voice":{"name":"v1"}}  ->  {"models":[{"id":"v1","label":"v1 (medium)"},{"id":"v2","label":"v2"},{"id":"v3","label":"v3"},{"id":"v4","label":"v4"},{"id":"v5","label":"v5"}],"current":"v1","source":"GET /voices"}
      "piper"  ->  []  ->  {}  ->  {"models":[],"current":null,"source":"GET /voices"}
      "piper"  ->  "x"  ->  {"voice":5}  ->  {"models":[],"current":null,"source":"GET /voices"}
      "piper"  ->  {"a":{}}  ->  []  ->  {"models":[{"id":"a","label":"a"}],"current":"a","source":"GET /voices"}
      "piper"  ->  {"a":{}}  ->  {"voice":{"name":5}}  ->  {"models":[{"id":"a","label":"a"}],"current":"a","source":"GET /voices"}
      "
    `);
  });

  it("synthesis: audio and its type", async () => {
    const out: unknown[] = [];
    for (const r of [
      { statut: 200, octets: "UklGRg==" },
      { statut: 200, octets: "UklGRg==", type: "text/html" },
      { statut: 200, octets: "UklGRg==", type: "audio/mpeg; codecs=x" },
      { statut: 200, octets: "" },
    ] as ReponseScriptee[]) {
      rep(r);
      const o = await issue(synthesize("x", voix("elpis-tts")));
      out.push([r, Array.isArray(o) && o[0] instanceof Uint8Array ? [o[0].length, o[1]] : o]);
    }
    expect(tab(out)).toMatchInlineSnapshot(`
      "
      {"statut":200,"octets":"UklGRg=="}  ->  [4,"audio/wav"]
      {"statut":200,"octets":"UklGRg==","type":"text/html"}  ->  [4,"audio/wav"]
      {"statut":200,"octets":"UklGRg==","type":"audio/mpeg; codecs=x"}  ->  [4,"audio/mpeg"]
      {"statut":200,"octets":""}  ->  ["VoiceRefus",502,"Le moteur de synthèse a rendu un son vide.",0]
      "
    `);
  });
});
