// SPDX-License-Identifier: MIT
/** apps/core/test/accounts/readers-characterization.test.ts — how the account routes read the session user id, the account row flags, and the settings document and config.json keys behind GET /api/settings. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { uidDeSession } from "../../src/accounts/http-routes";
import { lireReglages, reglageMascottes } from "../../src/accounts/reglages";
import { journalMuet } from "../aides";

describe("user id of a session", () => {
  // value stored under user_id -> reading
  const FORMS: [string, unknown, number | null | undefined][] = [
    ["absent", undefined, undefined],
    ["null", null, undefined],
    ["a whole number", 5, 5],
    ["integer text", "5", 5],
    ["padded integer text", " 5 ", 5],
    ["a whole float", 5.0, 5],
    ["a fraction", 5.7, 5],
    ["true", true, 1],
    ["fraction text", "5.0", null],
    ["text", "abc", null],
    ["blank text", "", null],
    ["a list", [], null],
    ["an object", {}, null],
  ];
  it.each(FORMS)("%s", (_name, value, expected) => {
    expect(uidDeSession(() => value)).toBe(expected);
  });
});

describe("config.json keys behind GET /api/settings", () => {
  let dossier = "";
  let restaurer: () => void = () => undefined;
  let t: BaseDeTest;
  let n = 0;

  beforeAll(async () => {
    dossier = mkdtempSync(join(tmpdir(), "elpis-accounts-char-"));
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
  });
  afterAll(async () => {
    restaurer();
    invalidateConfigCache();
    await t.fermer();
    rmSync(dossier, { recursive: true, force: true });
  });

  function useConfig(content: unknown): void {
    restaurer();
    n += 1;
    const chemin = join(dossier, `config-${n}.json`);
    writeFileSync(chemin, JSON.stringify(content), "utf-8");
    restaurer = surchargerConfig({ CONFIG_JSON_PATH: chemin });
    invalidateConfigCache();
  }

  const uid = async (settings: string): Promise<number> => {
    n += 1;
    return t.base.insertId(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, settings_json) VALUES (?, 's', 'h', 0, ?)",
      [`c${n}`, settings],
    );
  };

  // welcome.scene -> [on, active mascots (first 3), default]
  const SCENES: [string, unknown, [boolean, string[], string]][] = [
    ["absent", undefined, [true, ["boite_or", "flamme", "flamme_bleue"], "boite_or"]],
    ["switched off", { mascottes_on: false }, [false, [], ""]],
    [
      "on switched by text",
      { mascottes_on: "false" },
      [true, ["boite_or", "flamme", "flamme_bleue"], "boite_or"],
    ],
    ["on switched by 0", { mascottes_on: 0 }, [true, ["boite_or", "flamme", "flamme_bleue"], "boite_or"]],
    ["a list of active ones", { mascottes_actives: ["flamme", "nope", 5] }, [true, ["flamme"], "flamme"]],
    ["an empty list", { mascottes_actives: [] }, [true, ["boite_or", "flamme", "flamme_bleue"], "boite_or"]],
    [
      "a default that is active",
      { mascottes_actives: ["flamme", "elpis"], mascotte_defaut: "elpis" },
      [true, ["flamme", "elpis"], "elpis"],
    ],
    [
      "a default that is not active",
      { mascottes_actives: ["flamme"], mascotte_defaut: "elpis" },
      [true, ["flamme"], "flamme"],
    ],
    ["an empty default", { mascotte_defaut: "" }, [true, ["boite_or", "flamme", "flamme_bleue"], ""]],
    ["null", null, [true, ["boite_or", "flamme", "flamme_bleue"], "boite_or"]],
    ["a list", [1], [true, ["boite_or", "flamme", "flamme_bleue"], "boite_or"]],
  ];
  it.each(SCENES)("welcome scene %s", (_name, scene, expected) => {
    useConfig(scene === undefined ? {} : { welcome: { scene } });
    const [on, actives, defaut] = reglageMascottes();
    expect([on, actives.slice(0, 3), defaut]).toEqual(expected);
  });

  // app_info.name -> assistant_name
  const NAMES: [string, unknown, string][] = [
    ["text", "Jarvis", "Jarvis"],
    ["padded text", "  Jarvis ", "Jarvis"],
    ["blank text", "  ", "Elpis"],
    ["a number", 5, "Elpis"],
    ["null", null, "Elpis"],
  ];
  it.each(NAMES)("assistant name from %s", async (_name, value, expected) => {
    useConfig({ app_info: { name: value } });
    const doc = await lireReglages(t.base, await uid("{}"), journalMuet, "main");
    expect(doc["assistant_name"]).toBe(expected);
  });

  // app.enable_model_selector -> flag
  const SELECTOR: [string, unknown, boolean][] = [
    ["absent", undefined, false],
    ["true", true, true],
    ["false", false, false],
    ["1", 1, true],
    ["0", 0, false],
    ["text true", "true", true],
    ["text false", "false", true],
    ["null", null, false],
    ["blank text", "", false],
    ["a list", [], false],
    ["a non-empty list", [1], true],
  ];
  it.each(SELECTOR)("model selector %s", async (_name, value, expected) => {
    useConfig(value === undefined ? { app: {} } : { app: { enable_model_selector: value } });
    const doc = await lireReglages(t.base, await uid("{}"), journalMuet, "main");
    expect(doc["enable_model_selector"]).toBe(expected);
  });

  // stored welcome_mascot -> served welcome_mascot
  const MASCOTS: [string, string, unknown][] = [
    ["an active mascot", '{"welcome_mascot": "flamme"}', "flamme"],
    ["an unknown mascot", '{"welcome_mascot": "nope"}', "boite_or"],
    ["empty text", '{"welcome_mascot": ""}', ""],
    ["a number", '{"welcome_mascot": 5}', "boite_or"],
    ["zero", '{"welcome_mascot": 0}', 0],
    ["false", '{"welcome_mascot": false}', false],
    ["null", '{"welcome_mascot": null}', null],
    ["an empty list", '{"welcome_mascot": []}', []],
    ["a list", '{"welcome_mascot": ["flamme"]}', "boite_or"],
    ["absent", "{}", "boite_or"],
  ];
  it.each(MASCOTS)("stored welcome mascot: %s", async (_name, settings, expected) => {
    useConfig({});
    const doc = await lireReglages(t.base, await uid(settings), journalMuet, "main");
    expect(doc["welcome_mascot"]).toEqual(expected);
  });
});
