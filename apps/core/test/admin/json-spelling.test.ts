// SPDX-License-Identifier: MIT
/** apps/core/test/admin/json-spelling.test.ts — bytes the console writes to config.json and what the console's readers make of floats, long integers, NaN and text that is not JSON. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { lireConfigJson, modifierConfigJson } from "../../src/admin/config-sous-verrou";
import { lireEvenementsRecents } from "../../src/admin/journaux";
import { creerFamilleAdminConfig } from "../../src/admin/routes-config";
import { peutEtreJson } from "../../src/admin/trafic-llm";
import { journalDeTest } from "../audit-log/aides-journal";
import type { JournalDeTest } from "../audit-log/aides-journal";
import { appTest, journalMuet } from "../aides";

/** Kind and text of each decoded number, so a float wrapper, a long integer and NaN stay apart. */
function numbers(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap(numbers);
  if (typeof v === "bigint") return [`bigint ${v}`];
  if (typeof v === "number") return [`number ${v}`];
  if (v !== null && typeof v === "object") {
    if ("valeur" in v) return [`wrapper ${String(v)}`];
    return Object.values(v).flatMap(numbers);
  }
  return [];
}

let folder: string;
let file: string;
let restore: () => void;

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "elpis-admin-json-"));
  file = join(folder, "config.json");
  restore = surchargerConfig({ CONFIG_JSON_PATH: file });
});

afterAll(() => {
  restore();
  invalidateConfigCache();
  rmSync(folder, { recursive: true, force: true });
});

const write = (text: string): void => {
  writeFileSync(file, text);
  invalidateConfigCache();
};

describe("config.json written by the console", () => {
  let app: FastifyInstance;
  let j: JournalDeTest;

  beforeAll(async () => {
    j = journalDeTest("admin");
    app = await appTest({
      mode: "admin",
      familles: [creerFamilleAdminConfig({ journal: journalMuet, fermerClientCompression: async () => {} })],
      gardes: {
        admin: (req) => {
          req.utilisateur = { id: 1, username: "root" };
        },
        staff: (req) => {
          req.utilisateur = { id: 1, username: "root" };
        },
      },
    });
  });

  afterAll(async () => {
    await app.close();
    j.fermer();
  });

  const send = (method: "GET" | "POST" | "PATCH", url: string, payload?: string) =>
    app.inject({
      method,
      url,
      ...(payload === undefined ? {} : { headers: { "content-type": "application/json" }, payload }),
    });

  it("file page save: non-ASCII as is, plain JSON numbers (a long integer rounded), a final newline", async () => {
    write("{}");
    const content = '{"app": {"name": "Élise", "ratio": 1.0, "big": 12345678901234567890}}';
    const r = await send("POST", "/api/admin/config-file", JSON.stringify({ type: "main", content }));
    expect(r.statusCode).toBe(200);
    expect(readFileSync(file, "utf-8")).toBe(
      '{\n  "app": {\n    "name": "Élise",\n    "ratio": 1,\n    "big": 12345678901234567000\n  }\n}\n',
    );
  });

  it("file page save: NaN and text that is not JSON refused, the file unchanged", async () => {
    write("{}");
    const nan = await send(
      "POST",
      "/api/admin/config-file",
      JSON.stringify({ type: "main", content: '{"x": NaN}' }),
    );
    expect([nan.statusCode, nan.body]).toEqual([400, '{"detail":"Syntaxe JSON invalide."}']);
    expect(readFileSync(file, "utf-8")).toBe("{}");
    const broken = await send(
      "POST",
      "/api/admin/config-file",
      JSON.stringify({ type: "main", content: "{ x" }),
    );
    expect([broken.statusCode, broken.body]).toEqual([400, '{"detail":"Syntaxe JSON invalide."}']);
  });

  it("field change: stored numbers read as JSON numbers, the sent float kept by the request decoder, a final newline", async () => {
    write('{"app": {"ratio": 1.0, "name": "Élise", "big": 12345678901234567890}}');
    const r = await send(
      "PATCH",
      "/api/admin/config",
      '{"changes": [{"path": "app.max_upload_mb", "to": 2.0}]}',
    );
    expect([r.statusCode, r.body]).toEqual([200, '{"ok":true,"applied":1}']);
    expect(readFileSync(file, "utf-8")).toBe(
      '{\n  "app": {\n    "ratio": 1,\n    "name": "Élise",\n    "big": 12345678901234567168,\n' +
        '    "max_upload_mb": 2.0\n  }\n}\n',
    );
  });

  it("field change over a file that is not JSON: refused, file unchanged", async () => {
    write("{ x");
    const r = await send("PATCH", "/api/admin/config", '{"changes": [{"path": "app.name", "to": "a"}]}');
    expect(r.statusCode).toBe(500);
    expect(readFileSync(file, "utf-8")).toBe("{ x");
  });

  it.each([
    ["truncated", '{"llama": {"api_key": "marker-key", "label": ', {}],
    [
      "holding a bare NaN",
      '{"llama": {"api_key": "marker-key", "label": NaN}}',
      { llama: { api_key: "marker-key", label: Number.NaN } },
    ],
  ])(
    "config.json on disk %s: shown as masked text, every save refused; the read helper reads it per key (a bare NaN) or as {}",
    async (_form, text, read) => {
      write(text);
      const view = await send("GET", "/api/admin/config-file?type=main");
      expect(view.statusCode).toBe(200);
      expect((JSON.parse(view.body) as { content: string }).content).toBe(
        text.replace("marker-key", "********"),
      );
      const change = await send(
        "PATCH",
        "/api/admin/config",
        '{"changes": [{"path": "app.name", "to": "a"}]}',
      );
      expect(change.statusCode).toBe(500);
      expect(readFileSync(file, "utf-8")).toBe(text);
      const masked = await send(
        "POST",
        "/api/admin/config-file",
        JSON.stringify({ type: "main", content: '{"llama": {"api_key": "********"}}' }),
      );
      expect(masked.statusCode).toBe(409);
      expect(readFileSync(file, "utf-8")).toBe(text);
      const save = await send(
        "POST",
        "/api/admin/config-file",
        JSON.stringify({ type: "main", content: '{"a": 1}' }),
      );
      expect(save.statusCode).toBe(200);
      expect(readFileSync(file, "utf-8")).toBe('{\n  "a": 1\n}\n');
      write(text);
      expect(lireConfigJson()).toEqual(read);
      await expect(modifierConfigJson(() => undefined)).rejects.toMatchObject({ statusCode: 500 });
      expect(readFileSync(file, "utf-8")).toBe(text);
    },
  );

  it("file page view of a file holding a secret: masked text with plain JSON numbers and a final newline", async () => {
    write('{"llama": {"api_key": "marker-key", "temperature": 1.0, "label": "é"}}');
    const r = await send("GET", "/api/admin/config-file?type=main");
    expect(r.statusCode).toBe(200);
    expect((JSON.parse(r.body) as { content: string }).content).toBe(
      '{\n  "llama": {\n    "api_key": "********",\n    "temperature": 1,\n    "label": "é"\n  }\n}\n',
    );
  });
});

describe("config.json read by the console's read-modify-write helper", () => {
  it("plain JSON numbers (a long integer rounded); a bare NaN read as that number; text that is not JSON gives {}", () => {
    write('{"a": 2.0, "b": 12345678901234567890, "d": 0.5}');
    expect(numbers(lireConfigJson())).toEqual(["number 2", "number 12345678901234567000", "number 0.5"]);
    write('{"c": NaN}');
    expect(lireConfigJson()).toEqual({ c: Number.NaN });
    write("{ broken");
    expect(lireConfigJson()).toEqual({});
  });
});

describe("shared JSONL log read by the console", () => {
  it("each line decoded on its own: plain JSON numbers, lines with NaN or broken text skipped", async () => {
    const log = join(folder, "elpis.jsonl");
    writeFileSync(
      log,
      [
        '{"ts": 5.0, "message": "é"}',
        "{ broken",
        '{"ts": NaN, "message": "nan"}',
        '{"ts": 12345678901234567890, "message": "big"}',
        "",
      ].join("\n"),
    );
    const lines = await lireEvenementsRecents(log, {
      limit: 10,
      services: null,
      levels: null,
      categories: null,
      sinceTs: null,
    });
    expect(lines.flatMap(numbers)).toEqual(["number 5", "number 12345678901234567000"]);
  });
});

describe("stored LLM exchange columns read by the traffic console", () => {
  it("JSON decoded with plain numbers, a bare NaN of an older row as null; other text kept as is", () => {
    expect(peutEtreJson('{"a": 1.0, "b": NaN, "c": 12345678901234567890}')).toEqual({
      a: 1,
      b: null,
      c: 12345678901234567000,
    });
    expect(peutEtreJson("{ broken")).toBe("{ broken");
    expect(peutEtreJson('"é"')).toBe("é");
    expect(peutEtreJson("")).toBeNull();
  });
});
