// SPDX-License-Identifier: MIT
/** apps/core/test/images/json-text.test.ts — JSON the images code reads (engine replies) and writes (`params_json`, the config copy, message fields, the gallery), compared on parsed values. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createUser } from "@elpis/auth";
import { cheminCopieConfigJson, config, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import type { Base } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { retirerCleHeritee } from "../../src/images/config";
import { Reply } from "../../src/images/http";
import { listImages, saveImages } from "../../src/images/magasin";
import { copyFields, sanitizeMeta, sanitizeRequest } from "../../src/images/messages";
import { png } from "./fabrique";

const ENGINES = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);
const bytes = (...parts: (string | number[])[]): Buffer =>
  Buffer.concat(parts.map((p) => (typeof p === "string" ? Buffer.from(p, "utf8") : Buffer.from(p))));

describe("engine reply read as JSON", () => {
  it("form → value", () => {
    const forms: [string, Buffer, unknown][] = [
      ["empty body", bytes(""), null],
      ["byte order mark", bytes([0xef, 0xbb, 0xbf], '{"a":1}'), { a: 1 }],
      ["non-ASCII", bytes('{"t":"été 日本"}'), { t: "été 日本" }],
      ["whole-number float", bytes('{"strength": 1.0}'), { strength: 1 }],
      [
        "bare NaN and Infinity",
        bytes('{"a": NaN, "b": [Infinity, -Infinity]}'),
        { a: null, b: [null, null] },
      ],
      ["NaN inside a string", bytes('{"a": "NaN"}'), { a: "NaN" }],
    ];
    expect(forms.map(([name, body]) => [name, new Reply(200, body).json()])).toEqual(
      forms.map(([name, , value]) => [name, value]),
    );
  });

  it.each([
    ["not JSON", bytes("<html>")],
    ["invalid UTF-8", bytes('{"a":"', [0xff], '"}')],
    ["truncated", bytes('{"a":')],
  ])("%s: throws", (_name, body) => {
    expect(() => new Reply(200, body).json()).toThrow();
  });
});

describe("message fields written for the browser", () => {
  it("strength and duration keep their value", () => {
    expect(Number(sanitizeRequest({ strength: 0.5 })?.["strength"])).toBe(0.5);
    expect(Number(sanitizeRequest({ strength: 1 })?.["strength"])).toBe(1);
    expect(Number(sanitizeMeta({ duration_s: 12 })?.["duration_s"])).toBe(12);
    expect(Number(sanitizeMeta({ duration_s: 3.27 })?.["duration_s"])).toBe(3.3);
    const dst: Record<string, unknown> = {};
    copyFields({ role: "assistant", image_meta: { model: "m", duration_s: 2 } }, dst);
    expect(JSON.parse(JSON.stringify(dst))).toEqual({ image_meta: { model: "m", duration_s: 2 } });
  });
});

describe.each(ENGINES)("stored image parameters and gallery (%s)", (engine) => {
  let t: BaseDeTest;
  let base: Base;
  let dir: string;
  let restore: () => void;
  beforeEach(async () => {
    t = ouvrirBaseDeTest(engine);
    base = t.base;
    await initialiserBase(base);
    dir = mkdtempSync(join(tmpdir(), "elpis-images-json-"));
    restore = surchargerConfig({
      DB_PATH: join(dir, "user_db", "app.db"),
      CONFIG_JSON_PATH: join(dir, "config.json"),
    });
    await createUser(base, "alice", "pw-alice-12");
  });
  afterEach(async () => {
    restore();
    await t.fermer();
    rmSync(dir, { recursive: true, force: true });
  });

  it("params_json holds the request parameters, seed and revised prompt, non-ASCII as is", async () => {
    const [ref] = await saveImages(base, 1, null, "un phare", {
      model: "m",
      params: {
        size: "64x48",
        provider: "sdcpp",
        negative_prompt: "flou, nuit étoilée",
        steps: 0,
        edit: false,
      },
      results: [
        {
          data: png(4, 4, [10, 20, 30, 255]),
          mime: "image/png",
          width: 4,
          height: 4,
          seed: 42,
          revisedPrompt: "un phare à l'aube",
          extra: {},
        },
      ],
      keep: 50,
      durationS: 1.5,
    });
    const row = await base.get<{ params_json: string; created_at: number }>(
      "SELECT params_json, created_at FROM generated_images WHERE id=?",
      [ref?.["id"] ?? ""],
    );
    expect(JSON.parse(row?.params_json ?? "null")).toEqual({
      size: "64x48",
      provider: "sdcpp",
      negative_prompt: "flou, nuit étoilée",
      steps: 0,
      edit: false,
      seed: 42,
      revised_prompt: "un phare à l'aube",
    });
    expect(row?.params_json).toBe(
      '{"size":"64x48","provider":"sdcpp","negative_prompt":"flou, nuit étoilée","steps":0,"edit":false,"seed":42,"revised_prompt":"un phare à l\'aube"}',
    );
    const [items] = await listImages(base, 1);
    expect(items.map((i) => [Number(i["created_at"]), i["revised_prompt"], i["seed"]])).toEqual([
      [row?.created_at, "un phare à l'aube", 42],
    ]);
  });
});

describe("old key removed from the configuration copy", () => {
  let dir: string;
  let restore: () => void;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "elpis-images-copy-"));
    restore = surchargerConfig({ CONFIG_JSON_PATH: join(dir, "config.json") });
    writeFileSync(config.CONFIG_JSON_PATH, "{}", "utf-8");
  });
  afterEach(() => {
    restore();
    rmSync(dir, { recursive: true, force: true });
  });

  it("the rest of the copy is kept: non-ASCII text as is, numbers by value", async () => {
    const copy = cheminCopieConfigJson();
    writeFileSync(
      copy,
      '{"image": {"api_key_enc": "x", "label": "Génération"}, "ratio": 1.0, "big": 12345, "list": [0.5]}',
      "utf-8",
    );
    expect(await retirerCleHeritee()).toEqual([copy]);
    const text = readFileSync(copy, "utf-8");
    expect(text).toContain("Génération");
    expect(text.endsWith("}\n")).toBe(true);
    expect(JSON.parse(text)).toEqual({ image: { label: "Génération" }, ratio: 1, big: 12345, list: [0.5] });
    expect(text.startsWith('{\n  "image": {\n    "label": "Génération"\n  },\n')).toBe(true);
  });

  it("a copy that is not JSON is left as is", async () => {
    const copy = cheminCopieConfigJson();
    writeFileSync(copy, '{"image": {"api_key_enc": "x"', "utf-8");
    expect(await retirerCleHeritee()).toEqual([]);
    expect(readFileSync(copy, "utf-8")).toBe('{"image": {"api_key_enc": "x"');
  });
});
