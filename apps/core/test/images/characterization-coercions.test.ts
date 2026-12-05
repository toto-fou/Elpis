// SPDX-License-Identifier: MIT
/** apps/core/test/images/characterization-coercions.test.ts — what the images folder reads today from its untyped sources: the `image` section of config.json, the replies of the image services, group access, stored rows and account preferences. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createUser } from "@elpis/auth";
import type { Dict } from "@elpis/common";
import { configFileOf, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";

import { cleanPrefs, userAllowed } from "../../src/images/acces";
import { imageRequest, ImageError } from "../../src/images/base";
import { getImageConfig, imageReady } from "../../src/images/config";
import { listImages, refFor } from "../../src/images/magasin";
import { OpenAIProvider } from "../../src/images/openai";
import { parseJobProgress } from "../../src/images/engine-reply-schema";
import { SdcppProvider } from "../../src/images/sdcpp";
import { FauxMoteur } from "./faux-moteur";

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAAAwCAIAAAAuKetIAAAAUklEQVR4nO3PMQ0AIADAMEAI/qUgCxEcDcmqYJtn7/GzpQNeNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oDWgNaA1oF2vFwFk2XER3gAAAABJRU5ErkJggg==";
const json = (v: unknown): { texte: string } => ({ texte: JSON.stringify(v) });
const sansSuivi = (): void => undefined;

/** One line per case, `form -> outcome`: the tables stay reviewable. */
function tab(rows: readonly unknown[]): string {
  const cell = (c: unknown): string =>
    JSON.stringify(c, (_k, v: unknown) =>
      typeof v === "string" && v.length > 40
        ? `${v.slice(0, 12)}...(${v.length})`
        : typeof v === "bigint"
          ? `${v}n`
          : typeof v === "number" && !Number.isFinite(v)
            ? String(v)
            : v,
    ) ?? "undefined";
  return `\n${rows.map((r) => (Array.isArray(r) ? r.map(cell).join("  ->  ") : cell(r))).join("\n")}\n`;
}

/** The part of a config that the tables below look at. */
function lu(section: unknown, ...cles: string[]): unknown[] {
  const cfg = getImageConfig(configFileOf({ image: section })) as unknown as Dict;
  return cles.map((c) => cfg[c]);
}

describe("image section: one key at a time", () => {
  it("enabled: forms of the gate", () => {
    const forms: unknown[] = [true, false, "true", "yes", 1, 0, null, "", " true ", [], {}, "TRUE"];
    expect(tab(forms.map((v) => [v, ...lu({ enabled: v }, "enabled")]))).toMatchInlineSnapshot(`
      "
      true  ->  true
      false  ->  false
      "true"  ->  true
      "yes"  ->  true
      1  ->  true
      0  ->  false
      null  ->  false
      ""  ->  false
      " true "  ->  true
      []  ->  false
      {}  ->  false
      "TRUE"  ->  true
      "
    `);
  });

  it("verify and enhance_enabled: words, 0/1, text and non-text", () => {
    const forms: unknown[] = [
      true,
      false,
      "false",
      "FALSE",
      " off ",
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
      "  ",
      null,
      "x",
      [],
      {},
      [0],
    ];
    expect(tab(forms.map((v) => [v, ...lu({ verify: v, enhance_enabled: v }, "verify", "enhance_enabled")])))
      .toMatchInlineSnapshot(`
        "
        true  ->  true  ->  true
        false  ->  false  ->  false
        "false"  ->  false  ->  false
        "FALSE"  ->  false  ->  false
        " off "  ->  false  ->  false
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
        "  "  ->  true  ->  true
        null  ->  true  ->  true
        "x"  ->  true  ->  true
        []  ->  true  ->  true
        {}  ->  true  ->  true
        [0]  ->  true  ->  true
        "
      `);
  });

  it("integer keys: the forms of timeout_sec (bounds 10..1800) and max_n (1..8)", () => {
    const forms: unknown[] = [
      60,
      60.9,
      -5,
      "60",
      " 60 ",
      "60.5",
      "1e2",
      "0x10",
      "6_0",
      "",
      null,
      true,
      false,
      [60],
      {},
      1e30,
      "9".repeat(400),
      "nan",
      "inf",
    ];
    expect(tab(forms.map((v) => [v, ...lu({ timeout_sec: v, max_n: v }, "timeout_sec", "max_n")])))
      .toMatchInlineSnapshot(`
        "
        60  ->  60  ->  8
        60.9  ->  60  ->  8
        -5  ->  10  ->  1
        "60"  ->  60  ->  8
        " 60 "  ->  60  ->  8
        "60.5"  ->  180  ->  1
        "1e2"  ->  180  ->  1
        "0x10"  ->  180  ->  1
        "6_0"  ->  180  ->  1
        ""  ->  180  ->  4
        null  ->  180  ->  4
        true  ->  180  ->  1
        false  ->  180  ->  1
        [60]  ->  180  ->  1
        {}  ->  180  ->  1
        1e+30  ->  180  ->  1
        "999999999999...(400)"  ->  180  ->  1
        "nan"  ->  180  ->  1
        "inf"  ->  180  ->  1
        "
      `);
  });

  it("text keys: url, model, provider, edit_mode, size_policy, api_key_enc", () => {
    const forms: unknown[] = ["x", " X/ ", "", null, 5, true, [], {}, " OPENAI ", "autre", "http://h/v1//"];
    const keys = ["url", "model", "provider", "edit_mode", "size_policy", "api_key_enc"];
    expect(tab(forms.map((v) => [v, ...lu(Object.fromEntries(keys.map((k) => [k, v])), ...keys)])))
      .toMatchInlineSnapshot(`
        "
        "x"  ->  "x"  ->  "x"  ->  "sdcpp"  ->  "init"  ->  "free"  ->  "x"
        " X/ "  ->  "X"  ->  "X/"  ->  "sdcpp"  ->  "init"  ->  "free"  ->  "X/"
        ""  ->  ""  ->  ""  ->  "sdcpp"  ->  "init"  ->  "free"  ->  ""
        null  ->  ""  ->  ""  ->  "sdcpp"  ->  "init"  ->  "free"  ->  ""
        5  ->  ""  ->  ""  ->  "sdcpp"  ->  "init"  ->  "free"  ->  ""
        true  ->  ""  ->  ""  ->  "sdcpp"  ->  "init"  ->  "free"  ->  ""
        []  ->  ""  ->  ""  ->  "sdcpp"  ->  "init"  ->  "free"  ->  ""
        {}  ->  ""  ->  ""  ->  "sdcpp"  ->  "init"  ->  "free"  ->  ""
        " OPENAI "  ->  "OPENAI"  ->  "OPENAI"  ->  "openai"  ->  "init"  ->  "fixed"  ->  "OPENAI"
        "autre"  ->  "autre"  ->  "autre"  ->  "sdcpp"  ->  "init"  ->  "free"  ->  "autre"
        "http://h/v1//"  ->  "http://h/v1"  ->  "http://h/v1//"  ->  "sdcpp"  ->  "init"  ->  "free"  ->  "http://h/v1//"
        "
      `);
  });

  it("groups: the forms of the list and of its elements", () => {
    const forms: unknown[] = [
      [],
      [3],
      ["3"],
      [" 3 "],
      [3, 3, 4],
      [0],
      [-1],
      ["x"],
      [3.5],
      [true],
      [null],
      [[1]],
      "1,2",
      3,
      null,
      "",
      {},
    ];
    const long = Array.from({ length: 205 }, (_, i) => i + 1);
    expect((lu({ groups: long }, "groups")[0] as number[]).length).toBe(200);
    expect(tab(forms.map((v) => [v, ...lu({ groups: v }, "groups")]))).toMatchInlineSnapshot(`
      "
      []  ->  []
      [3]  ->  [3]
      ["3"]  ->  [3]
      [" 3 "]  ->  [3]
      [3,3,4]  ->  [3,4]
      [0]  ->  [0]
      [-1]  ->  [0]
      ["x"]  ->  [0]
      [3.5]  ->  [0]
      [true]  ->  [0]
      [null]  ->  [0]
      [[1]]  ->  [0]
      "1,2"  ->  [0]
      3  ->  [0]
      null  ->  []
      ""  ->  []
      {}  ->  [0]
      "
    `);
  });

  it("sizes, ca_pem and the section itself", () => {
    expect(
      tab(
        [["1024x1024"], ["bad"], [5], "1024x1024", null, [], ["1024X1024", " 512x512 "]].map((v) => [
          v,
          ...lu({ provider: "openai", size_policy: "fixed", sizes: v }, "sizes"),
        ]),
      ),
    ).toMatchInlineSnapshot(`
      "
      ["1024x1024"]  ->  ["1024x1024"]
      ["bad"]  ->  ["1024x1024","1536x1024","1024x1536"]
      [5]  ->  ["1024x1024","1536x1024","1024x1536"]
      "1024x1024"  ->  ["1024x1024","1536x1024","1024x1536"]
      null  ->  ["1024x1024","1536x1024","1024x1536"]
      []  ->  ["1024x1024","1536x1024","1024x1536"]
      ["1024X1024"," 512x512 "]  ->  ["1024x1024","512x512"]
      "
    `);
    expect(
      tab(
        [null, "x", [], 5, JSON.parse('{"__proto__": 1}')].map((s) => [
          s,
          ...lu(s, "enabled", "url", "timeout_sec"),
        ]),
      ),
    ).toMatchInlineSnapshot(`
      "
      null  ->  false  ->  ""  ->  180
      "x"  ->  false  ->  ""  ->  180
      []  ->  false  ->  ""  ->  180
      5  ->  false  ->  ""  ->  180
      {"__proto__":1}  ->  false  ->  ""  ->  180
      "
    `);
    expect(
      tab(
        ["pem", "  pem  ", "", null, 5, "a".repeat(65 * 1024)].map((v) => [
          String(v).slice(0, 8),
          String(lu({ ca_pem: v }, "ca_pem")[0]).length,
        ]),
      ),
    ).toMatchInlineSnapshot(`
      "
      "pem"  ->  3
      "  pem  "  ->  3
      ""  ->  0
      "null"  ->  0
      "5"  ->  0
      "aaaaaaaa"  ->  0
      "
    `);
  });
});

describe("image section: derived values", () => {
  it("max_concurrent follows the provider, default_side never exceeds max_side, sizes default for a fixed policy", () => {
    expect(
      tab([
        lu({ provider: "sdcpp", max_concurrent: 4 }, "max_concurrent"),
        lu({ provider: "openai", max_concurrent: 4 }, "max_concurrent"),
        lu({ max_side: 512, default_side: 2048 }, "max_side", "default_side"),
        lu({ provider: "openai", size_policy: "fixed" }, "sizes"),
        lu({ provider: "sdcpp", size_policy: "fixed" }, "size_policy"),
      ]),
    ).toMatchInlineSnapshot(`
      "
      1
      4
      512  ->  512
      ["1024x1024","1536x1024","1024x1536"]
      "free"
      "
    `);
  });

  it("imageReady needs the engine enabled and an address", () => {
    expect(
      tab(
        [
          { enabled: true, url: "http://h" },
          { enabled: true },
          { enabled: "true", url: "http://h" },
          { url: "http://h" },
        ].map((s) => [s, imageReady(getImageConfig(configFileOf({ image: s })))]),
      ),
    ).toMatchInlineSnapshot(`
      "
      {"enabled":true,"url":"http://h"}  ->  true
      {"enabled":true}  ->  false
      {"enabled":"true","url":"http://h"}  ->  true
      {"url":"http://h"}  ->  false
      "
    `);
  });
});

describe("replies of the services", () => {
  let moteur: FauxMoteur;
  beforeAll(async () => {
    moteur = await FauxMoteur.demarrer();
  });
  afterAll(async () => {
    await moteur.arreter();
  });
  afterEach(() => {
    for (const cle of ["POST /sdcpp/v1/img_gen", "GET /sdcpp/v1/jobs/j1", "POST /sdcpp/v1/jobs/j1/cancel"])
      moteur.file(cle, []);
  });

  const req = (): ReturnType<typeof imageRequest> =>
    imageRequest({ prompt: "x", width: 64, height: 64, seed: 1 });

  async function issue(p: Promise<unknown>): Promise<unknown> {
    try {
      const r = (await p) as unknown;
      return Array.isArray(r) ? `${r.length} image(s)` : r;
    } catch (e) {
      if (!(e instanceof ImageError)) throw e;
      return [e.code, e.message, e.status];
    }
  }

  /** The job of a sd-server whose submission is `submission` and whose states are `etats`, polled without waiting. */
  async function job(submission: unknown, etats: unknown[]): Promise<{ issue: unknown; suivi: unknown[] }> {
    moteur.file("POST /sdcpp/v1/img_gen", [{ statut: 202, ...json(submission) }]);
    moteur.file(
      "GET /sdcpp/v1/jobs/j1",
      etats.map((e) => json(e)),
    );
    moteur.file("POST /sdcpp/v1/jobs/j1/cancel", [{ statut: 200, texte: "{}" }]);
    const suivi: unknown[] = [];
    const p = new SdcppProvider(moteur.url, { sondage: { premier: 0, max: 0 } }).generate(
      req(),
      (state, qp, info) => {
        suivi.push([state, qp ?? null, JSON.parse(JSON.stringify(info ?? null))]);
      },
    );
    return { issue: await issue(p), suivi };
  }

  const fini = { status: "completed", result: { images: [PNG] } };

  it("sd-server submission: the id forms", async () => {
    const out: unknown[] = [];
    for (const sub of [
      { id: "j1" },
      { id: "" },
      { id: 5 },
      { id: true },
      { id: ["j1"] },
      {},
      [],
      "j1",
      { id: "j1", status: 1 },
    ])
      out.push([sub, (await job(sub, [fini])).issue]);
    expect(tab(out as unknown[])).toMatchInlineSnapshot(`
      "
      {"id":"j1"}  ->  "1 image(s)"
      {"id":""}  ->  ["engine","Réponse de soumission illisible.",null]
      {"id":5}  ->  ["engine","Réponse de soumission illisible.",null]
      {"id":true}  ->  ["engine","Réponse de soumission illisible.",null]
      {"id":["j1"]}  ->  ["engine","Réponse de soumission illisible.",null]
      {}  ->  ["engine","Réponse de soumission illisible.",null]
      []  ->  ["engine","Réponse de soumission illisible.",null]
      "j1"  ->  ["engine","Réponse de soumission illisible.",null]
      {"id":"j1","status":1}  ->  "1 image(s)"
      "
    `);
  });

  it("sd-server job state: status, position and progress forms", async () => {
    const out: unknown[] = [];
    for (const etat of [
      { status: "queued", queue_position: 2 },
      { status: "queued", queue_position: 2.0 },
      { status: "queued", queue_position: "2" },
      { status: "queued", queue_position: true },
      { status: "queued", queue_position: -1 },
      { status: "Queued" },
      { status: "running", progress: 0.5 },
      { status: "generating", progress: "50" },
      { status: 3 },
      { status: null },
      {},
      [1, 2],
      "texte",
      null,
    ]) {
      const r = await job({ id: "j1" }, [etat, fini]);
      out.push([etat, r.issue, r.suivi]);
    }
    expect(tab(out as unknown[])).toMatchInlineSnapshot(`
      "
      {"status":"queued","queue_position":2}  ->  "1 image(s)"  ->  [["queued",2,{}]]
      {"status":"queued","queue_position":2}  ->  "1 image(s)"  ->  [["queued",2,{}]]
      {"status":"queued","queue_position":"2"}  ->  "1 image(s)"  ->  [["queued",null,{}]]
      {"status":"queued","queue_position":true}  ->  "1 image(s)"  ->  [["queued",null,{}]]
      {"status":"queued","queue_position":-1}  ->  "1 image(s)"  ->  [["queued",-1,{}]]
      {"status":"Queued"}  ->  "1 image(s)"  ->  [["Queued",null,{}]]
      {"status":"running","progress":0.5}  ->  "1 image(s)"  ->  [["running",null,{"pct":50}]]
      {"status":"generating","progress":"50"}  ->  "1 image(s)"  ->  [["generating",null,{}]]
      {"status":3}  ->  "1 image(s)"  ->  [["queued",null,{}]]
      {"status":null}  ->  "1 image(s)"  ->  [["queued",null,{}]]
      {}  ->  "1 image(s)"  ->  [["queued",null,{}]]
      [1,2]  ->  ["engine","État de génération illisible.",null]  ->  []
      "texte"  ->  ["engine","État de génération illisible.",null]  ->  []
      null  ->  ["engine","État de génération illisible.",null]  ->  []
      "
    `);
  });

  it("sd-server job end: result and error forms", async () => {
    const out: unknown[] = [];
    for (const fin of [
      { status: "completed", result: { images: [PNG] } },
      { status: "completed", result: { images: [{ b64_json: PNG }] } },
      { status: "completed", result: { images: [{ b64_json: 5 }] } },
      { status: "completed", result: { images: [5] } },
      { status: "completed", result: { images: [] } },
      { status: "completed", result: {} },
      { status: "completed", result: [PNG] },
      { status: "completed" },
      { status: "completed", result: { images: [PNG, "pas une image"] } },
      { status: "failed", error: { message: "boom" } },
      { status: "failed", error: "boom" },
      { status: "failed", error: 5 },
      { status: "failed", error: { message: 5 } },
      { status: "failed" },
      { status: "cancelled" },
    ]) {
      const r = await job({ id: "j1" }, [fin]);
      out.push([fin, r.issue]);
    }
    expect(tab(out as unknown[])).toMatchInlineSnapshot(`
      "
      {"status":"completed","result":{"images":["iVBORw0KGgoA...(188)"]}}  ->  "1 image(s)"
      {"status":"completed","result":{"images":[{"b64_json":"iVBORw0KGgoA...(188)"}]}}  ->  "1 image(s)"
      {"status":"completed","result":{"images":[{"b64_json":5}]}}  ->  ["engine","Image illisible renvoyée par le moteur.",null]
      {"status":"completed","result":{"images":[5]}}  ->  ["engine","Image illisible renvoyée par le moteur.",null]
      {"status":"completed","result":{"images":[]}}  ->  ["engine","Le moteur n'a renvoyé aucune image.",null]
      {"status":"completed","result":{}}  ->  ["engine","Le moteur n'a renvoyé aucune image.",null]
      {"status":"completed","result":["iVBORw0KGgoA...(188)"]}  ->  ["engine","Le moteur n'a renvoyé aucune image.",null]
      {"status":"completed"}  ->  ["engine","Le moteur n'a renvoyé aucune image.",null]
      {"status":"completed","result":{"images":["iVBORw0KGgoA...(188)","pas une image"]}}  ->  ["engine","Image illisible renvoyée par le moteur.",null]
      {"status":"failed","error":{"message":"boom"}}  ->  ["refused","Le moteur n'a pas pu générer l'image.",null]
      {"status":"failed","error":"boom"}  ->  ["refused","Le moteur n'a pas pu générer l'image.",null]
      {"status":"failed","error":5}  ->  ["refused","Le moteur n'a pas pu générer l'image.",null]
      {"status":"failed","error":{"message":5}}  ->  ["refused","Le moteur n'a pas pu générer l'image.",null]
      {"status":"failed"}  ->  ["refused","Le moteur n'a pas pu générer l'image.",null]
      {"status":"cancelled"}  ->  ["cancelled","Génération annulée par le moteur.",null]
      "
    `);
  });

  it("sd-server capabilities: the field forms", async () => {
    const out: unknown[] = [];
    for (const rep of [
      {
        model: { name: "a", stem: "b" },
        current_mode: "img_gen",
        limits: { max_width: 2048 },
        defaults_by_mode: { img_gen: { sample_steps: 20 } },
      },
      { model: { name: 5 }, current_mode: 5 },
      { model: "x", model_name: "y", limits: [1], defaults_by_mode: { img_gen: 5 } },
      { model: { name: true }, model_name: ["a"] },
      {},
      [],
      "x",
    ]) {
      moteur.file("GET /sdcpp/v1/capabilities", [json(rep)]);
      out.push([rep, await issue(new SdcppProvider(moteur.url).capabilities())]);
    }
    expect(tab(out as unknown[])).toMatchInlineSnapshot(`
      "
      {"model":{"name":"a","stem":"b"},"current_mode":"img_gen","limits":{"max_width":2048},"defaults_by_mode":{"img_gen":{"sample_steps":20}}}  ->  {"model":"b","mode":"img_gen","limits":{"max_width":2048},"defaults":{"sample_steps":20}}
      {"model":{"name":5},"current_mode":5}  ->  {"model":"","mode":"","limits":{},"defaults":{}}
      {"model":"x","model_name":"y","limits":[1],"defaults_by_mode":{"img_gen":5}}  ->  {"model":"y","mode":"","limits":{},"defaults":{}}
      {"model":{"name":true},"model_name":["a"]}  ->  {"model":"","mode":"","limits":{},"defaults":{}}
      {}  ->  {"model":"","mode":"","limits":{},"defaults":{}}
      []  ->  ["engine","Réponse illi...(46)",null]
      "x"  ->  ["engine","Réponse illi...(46)",null]
      "
    `);
  });

  it("OpenAI images: data item forms", async () => {
    const out: unknown[] = [];
    for (const rep of [
      { data: [{ b64_json: PNG, revised_prompt: "r" }] },
      { data: [{ b64_json: PNG, revised_prompt: 5 }] },
      { data: [{ b64_json: "" }] },
      { data: [{ b64_json: 5 }] },
      { data: [{ url: 5 }] },
      { data: [{ url: "http://elsewhere.test/x.png" }] },
      { data: [5, null, { b64_json: PNG }] },
      { data: [{ b64_json: PNG }, { b64_json: PNG }] },
      { data: [] },
      { data: "x" },
      { data: {} },
      [],
      "x",
    ]) {
      moteur.file("POST /v1/images/generations", [json(rep)]);
      const p = new OpenAIProvider(moteur.url, { model: "m" }).generate(req(), sansSuivi);
      out.push([rep, await issue(p)]);
    }
    expect(tab(out as unknown[])).toMatchInlineSnapshot(`
      "
      {"data":[{"b64_json":"iVBORw0KGgoA...(188)","revised_prompt":"r"}]}  ->  "1 image(s)"
      {"data":[{"b64_json":"iVBORw0KGgoA...(188)","revised_prompt":5}]}  ->  "1 image(s)"
      {"data":[{"b64_json":""}]}  ->  ["engine","Le moteur n'a renvoyé aucune image.",null]
      {"data":[{"b64_json":5}]}  ->  ["engine","Image illisible renvoyée par le moteur.",null]
      {"data":[{"url":5}]}  ->  ["engine","Image illisible renvoyée par le moteur.",null]
      {"data":[{"url":"http://elsewhere.test/x.png"}]}  ->  ["engine","Adresse d'im...(48)",null]
      {"data":[5,null,{"b64_json":"iVBORw0KGgoA...(188)"}]}  ->  ["engine","Le moteur n'a renvoyé aucune image.",null]
      {"data":[{"b64_json":"iVBORw0KGgoA...(188)"},{"b64_json":"iVBORw0KGgoA...(188)"}]}  ->  "1 image(s)"
      {"data":[]}  ->  ["engine","Le moteur n'a renvoyé aucune image.",null]
      {"data":"x"}  ->  ["engine","Le moteur n'a renvoyé aucune image.",null]
      {"data":{}}  ->  ["engine","Le moteur n'a renvoyé aucune image.",null]
      []  ->  ["engine","Le moteur n'a renvoyé aucune image.",null]
      "x"  ->  ["engine","Le moteur n'a renvoyé aucune image.",null]
      "
    `);
  });

  it("OpenAI models: the forms of the list", async () => {
    const out: unknown[] = [];
    for (const rep of [
      { data: [{ id: "b" }, { id: "a" }, { id: "a" }] },
      { data: [{ id: 5 }, { id: "" }, { id: null }, {}, 5, "x"] },
      { data: [{ id: true }, { id: ["x"] }] },
      { data: "x" },
      [],
    ]) {
      moteur.file("GET /v1/models", [json(rep)]);
      out.push([rep, await issue(new OpenAIProvider(moteur.url).listModels())]);
    }
    expect(tab(out as unknown[])).toMatchInlineSnapshot(`
      "
      {"data":[{"id":"b"},{"id":"a"},{"id":"a"}]}  ->  "2 image(s)"
      {"data":[{"id":5},{"id":""},{"id":null},{},5,"x"]}  ->  "0 image(s)"
      {"data":[{"id":true},{"id":["x"]}]}  ->  "0 image(s)"
      {"data":"x"}  ->  ["engine","Liste de modèles illisible.",null]
      []  ->  ["engine","Liste de modèles illisible.",null]
      "
    `);
  });

  it("progressInfo: forms the vectors do not hold", () => {
    const texts = [
      '{"progress": 50.0}',
      '{"progress": {"fraction": 0.5}}',
      '{"started": 12.0}',
      '{"started": 1e999}',
      '{"progress": {"step": 2, "steps": 4.0}}',
      '{"progress": {}, "step": 1, "steps": 4}',
      '{"progress": []}',
      '{"progress": null, "step": 1}',
      `{"preview": {"b64_json": "", "data": "${"D".repeat(40)}"}}`,
    ];
    expect(tab(texts.map((t) => [t, parseJobProgress(JSON.parse(t) as Dict)]))).toMatchInlineSnapshot(`
      "
      "{\\"progress\\": 50.0}"  ->  {"pct":50}
      "{\\"progress\\": {\\"fraction\\": 0.5}}"  ->  {"pct":50}
      "{\\"started\\": 12.0}"  ->  {"started_at":12}
      "{\\"started\\": 1e999}"  ->  {}
      "{\\"progress\\": {\\"step\\": 2, \\"steps\\": 4.0}}"  ->  {"pct":50}
      "{\\"progress\\": {}, \\"step\\": 1, \\"steps\\": 4}"  ->  {"pct":25}
      "{\\"progress\\": []}"  ->  {}
      "{\\"progress\\": null, \\"step\\": 1}"  ->  {}
      "{\\"preview\\": ...(81)"  ->  {"preview":"data:image/p...(62)","preview_key":"40:DDDDDDDDD...(43)"}
      "
    `);
  });
});

describe("accounts, groups and stored rows", () => {
  let dossier: string;
  let restaurer: () => void;
  let t: BaseDeTest;
  const comptes: Record<string, number> = {};

  beforeEach(async () => {
    dossier = mkdtempSync(join(tmpdir(), "elpis-images-carac-"));
    restaurer = surchargerConfig({
      CONFIG_JSON_PATH: join(dossier, "config.json"),
      DB_PATH: join(dossier, "app.db"),
    });
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    comptes["admin"] = await createUser(t.base, "admin", "pw-admin-12", { isAdmin: 1 });
    comptes["alice"] = await createUser(t.base, "alice", "pw-alice-12");
    comptes["design"] = await t.base.insertId(
      `INSERT INTO "groups" (name, description, created_at) VALUES ('Design', '', 0)`,
    );
    await t.base.run("INSERT INTO user_groups (user_id, group_id) VALUES (?, ?)", [
      comptes["alice"],
      comptes["design"],
    ]);
  });
  afterEach(async () => {
    restaurer();
    await t.fermer();
    rmSync(dossier, { recursive: true, force: true });
  });

  it("who may generate, per form of the groups key", async () => {
    const g = comptes["design"] ?? 0;
    const forms: unknown[] = [
      [],
      [g],
      [`${g}`],
      [g, "x"],
      ["x"],
      [0],
      [-1],
      [g + 1],
      "1",
      g,
      null,
      {},
      [g + 1, g],
    ];
    const out: unknown[] = [];
    for (const groups of forms) {
      const cfg = getImageConfig(configFileOf({ image: { enabled: true, url: "http://h", groups } }));
      out.push([
        groups,
        ...(await Promise.all(["alice", "admin"].map((n) => userAllowed(t.base, comptes[n] ?? 0, cfg)))),
      ]);
    }
    expect(tab(out as unknown[])).toMatchInlineSnapshot(`
      "
      []  ->  true  ->  true
      [1]  ->  true  ->  true
      ["1"]  ->  true  ->  true
      [1,"x"]  ->  true  ->  true
      ["x"]  ->  false  ->  true
      [0]  ->  false  ->  true
      [-1]  ->  false  ->  true
      [2]  ->  false  ->  true
      "1"  ->  false  ->  true
      1  ->  false  ->  true
      null  ->  true  ->  true
      {}  ->  false  ->  true
      [2,1]  ->  true  ->  true
      "
    `);
  });

  it("an unknown account is a member of nothing, an administrator row with another flag form", async () => {
    const cfg = getImageConfig(configFileOf({ image: { enabled: true, url: "http://h", groups: [9999] } }));
    expect(String(await userAllowed(t.base, 987654, cfg))).toMatchInlineSnapshot(`"false"`);
    await t.base.run("UPDATE users SET is_admin=? WHERE id=?", [2, comptes["alice"] ?? 0]);
    expect(String(await userAllowed(t.base, comptes["alice"] ?? 0, cfg))).toMatchInlineSnapshot(`"false"`);
  });

  it("account preferences: the forms of image_prefs", () => {
    const forms: unknown[] = [
      {},
      null,
      "x",
      [],
      { ratio: " 16:9 ", side: "768", n: "2", enhance: true },
      { ratio: 5, side: 700.6, n: 2.9, enhance: 1 },
      { side: true, n: true, enhance: "true" },
      { side: null, n: null },
      { side: [512], n: {} },
      { side: 1e30, n: -1e30 },
      { side: "1e3", n: "0x2" },
      { side: " 512 ", n: " 3 " },
      { ratio: "16:9\n" },
    ];
    expect(tab(forms.map((v) => [v, cleanPrefs(v, getImageConfig(configFileOf({ image: { max_n: 4 } })))])))
      .toMatchInlineSnapshot(`
        "
        {}  ->  {"ratio":"1:1","side":1024,"n":1,"enhance":false}
        null  ->  {"ratio":"1:1","side":1024,"n":1,"enhance":false}
        "x"  ->  {"ratio":"1:1","side":1024,"n":1,"enhance":false}
        []  ->  {"ratio":"1:1","side":1024,"n":1,"enhance":false}
        {"ratio":" 16:9 ","side":"768","n":"2","enhance":true}  ->  {"ratio":"16:9","side":768,"n":2,"enhance":true}
        {"ratio":5,"side":700.6,"n":2.9,"enhance":1}  ->  {"ratio":"1:1","side":768,"n":2,"enhance":false}
        {"side":true,"n":true,"enhance":"true"}  ->  {"ratio":"1:1","side":1024,"n":1,"enhance":false}
        {"side":null,"n":null}  ->  {"ratio":"1:1","side":1024,"n":1,"enhance":false}
        {"side":[512],"n":{}}  ->  {"ratio":"1:1","side":1024,"n":1,"enhance":false}
        {"side":1e+30,"n":-1e+30}  ->  {"ratio":"1:1","side":2048,"n":1,"enhance":false}
        {"side":"1e3","n":"0x2"}  ->  {"ratio":"1:1","side":1024,"n":1,"enhance":false}
        {"side":" 512 ","n":" 3 "}  ->  {"ratio":"1:1","side":512,"n":3,"enhance":false}
        {"ratio":"16:9\\n"}  ->  {"ratio":"16:9","side":1024,"n":1,"enhance":false}
        "
      `);
  });

  it("rows of generated_images: reference and gallery forms", async () => {
    const base = {
      id: "a".repeat(32),
      width: 64,
      height: 32,
      mime: "image/png",
      params_json: '{"seed": 7}',
    };
    const forms: [string, Dict][] = [
      ["params_json seed 7", base],
      ["seed 7.0", { ...base, params_json: '{"seed": 7.0}' }],
      ['seed "7"', { ...base, params_json: '{"seed": "7"}' }],
      ["seed true", { ...base, params_json: '{"seed": true}' }],
      ["corrupt params_json", { ...base, params_json: "{corrupt" }],
      ["empty params_json", { ...base, params_json: "" }],
      ["params_json is a list", { ...base, params_json: "[1]" }],
      ["null params_json", { ...base, params_json: null }],
      ["params object wins", { ...base, params: { seed: 9 } }],
      ["params list", { ...base, params: [] }],
      ['width "64", height 32.0', { ...base, width: "64", height: 32.0 }],
      ["null width", { ...base, width: null }],
      ["null mime", { ...base, mime: null }],
    ];
    const out: unknown[] = [];
    for (const [label, row] of forms) {
      try {
        const { width, height, mime, seed } = refFor(row as unknown as Parameters<typeof refFor>[0]);
        out.push([label, { width, height, mime, seed }]);
      } catch (e) {
        out.push([label, (e as { type?: string }).type ?? (e as Error).name]);
      }
    }
    expect(tab(out)).toMatchInlineSnapshot(`
      "
      "params_json seed 7"  ->  {"width":64,"height":32,"mime":"image/png","seed":7}
      "seed 7.0"  ->  {"width":64,"height":32,"mime":"image/png","seed":7}
      "seed \\"7\\""  ->  {"width":64,"height":32,"mime":"image/png"}
      "seed true"  ->  {"width":64,"height":32,"mime":"image/png"}
      "corrupt params_json"  ->  {"width":64,"height":32,"mime":"image/png"}
      "empty params_json"  ->  {"width":64,"height":32,"mime":"image/png"}
      "params_json is a list"  ->  {"width":64,"height":32,"mime":"image/png"}
      "null params_json"  ->  {"width":64,"height":32,"mime":"image/png"}
      "params object wins"  ->  {"width":64,"height":32,"mime":"image/png","seed":7}
      "params list"  ->  {"width":64,"height":32,"mime":"image/png","seed":7}
      "width \\"64\\", height 32.0"  ->  {"width":64,"height":32,"mime":"image/png","seed":7}
      "null width"  ->  {"width":0,"height":32,"mime":"image/png","seed":7}
      "null mime"  ->  {"width":64,"height":32,"mime":null,"seed":7}
      "
    `);

    const uid = comptes["alice"] ?? 0;
    const insert = (id: string, extra: Dict = {}): Promise<unknown> => {
      const r: Dict = {
        id,
        user_id: uid,
        chat_id: null,
        prompt: "p",
        params_json: '{"revised_prompt": "r"}',
        model: "m",
        mime: "image/png",
        width: 8,
        height: 8,
        bytes: 1,
        rel_path: "x.png",
        thumb_rel_path: "",
        steps: 0,
        megapixels: 0,
        duration_s: null,
        created_at: 100,
        ...extra,
      };
      const cols = Object.keys(r);
      return t.base.run(
        `INSERT INTO generated_images (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`,
        Object.values(r) as never[],
      );
    };
    await insert("b".repeat(32));
    await insert("c".repeat(32), {
      chat_id: "",
      prompt: "",
      model: "",
      params_json: "{corrupt",
      created_at: 200,
    });
    await insert("d".repeat(32), {
      chat_id: "chat-1",
      params_json: '{"revised_prompt": 5}',
      created_at: 300,
    });
    const [items, suivant, total] = await listImages(t.base, uid, { limit: 2 });
    expect(tab([...items.map((i) => [i]), [suivant, total]])).toMatchInlineSnapshot(`
      "
      {"id":"dddddddddddddddddddddddddddddddd","url":"/api/images/...(44)","thumb_url":"/api/images/...(52)","width":8,"height":8,"mime":"image/png","chat_id":"chat-1","prompt":"p","model":"m","created_at":300}
      {"id":"cccccccccccccccccccccccccccccccc","url":"/api/images/...(44)","thumb_url":"/api/images/...(52)","width":8,"height":8,"mime":"image/png","chat_id":null,"prompt":"","model":"","created_at":200}
      200  ->  3
      "
    `);
  });
});
