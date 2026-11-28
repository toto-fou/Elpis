// SPDX-License-Identifier: MIT
/** apps/core/test/admin-aides.test.ts — aides des routes de la console : config.json relu sur disque, écriture de valeurs natives seulement. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { lireConfigDisque, surchargerConfig, writeConfigJson } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

describe("config.json relu sur disque", () => {
  let dossier: string;
  let restaurer: () => void;

  beforeEach(() => {
    dossier = mkdtempSync(join(tmpdir(), "elpis-admin-aides-"));
    restaurer = surchargerConfig({ CONFIG_JSON_PATH: join(dossier, "config.json") });
  });

  afterEach(() => {
    restaurer();
    rmSync(dossier, { recursive: true, force: true });
  });

  it("absent = {}, JSON ou UTF-8 illisible = null, autre chose qu'un objet = {}", () => {
    expect(lireConfigDisque()).toEqual({});
    writeFileSync(join(dossier, "config.json"), "{ pas du json");
    expect(lireConfigDisque()).toBeNull();
    writeFileSync(join(dossier, "config.json"), Buffer.from([0x7b, 0xff, 0x7d]));
    expect(lireConfigDisque()).toBeNull();
    writeFileSync(join(dossier, "config.json"), "[1]");
    expect(lireConfigDisque()).toEqual({});
    writeFileSync(join(dossier, "config.json"), '{"a": 1.0}');
    expect(lireConfigDisque()).toEqual({ a: 1 });
  });

  it("writeConfigJson writes native values as JSON.stringify does; a bigint is refused, never written as digits", () => {
    writeConfigJson({ big: 2 ** 53, one: 1, half: 2.5, n: [Number.NaN], s: "é" });
    expect(readFileSync(join(dossier, "config.json"), "utf-8")).toBe(
      '{\n  "big": 9007199254740992,\n  "one": 1,\n  "half": 2.5,\n  "n": [\n    null\n  ],\n  "s": "é"\n}\n',
    );
    expect(() => writeConfigJson({ big: 12345678901234567890n })).toThrow(TypeError);
  });
});
