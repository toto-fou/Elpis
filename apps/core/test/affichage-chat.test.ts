// SPDX-License-Identifier: MIT
/** apps/core/test/affichage-chat.test.ts — préférences d'affichage du chat (déroulé, contexte, réflexions, métriques, densité) et `web_step_screenshots` : liste blanche, valeurs fermées, absentes par défaut, hors console. */
import { createUser, getUserSettings } from "@elpis/auth";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { schemaCorpsReglages } from "@elpis/contracts";

import { ADMIN_PORT_SETTINGS, writeAccountSettings } from "../src/settings/document";
import { journalMuet } from "./aides";

const WRITABLE: ReadonlySet<string> = new Set(Object.keys(schemaCorpsReglages.shape));

/** Closed-choice display settings and their values (the body schema's enums). */
const CHOICES: Readonly<Record<string, readonly string[]>> = {
  chat_workflow: ["classic", "work_block", "timeline", "terminal"],
  context_display: ["tokens", "fill", "percent", "ring"],
  thinking_display: ["collapsed", "expanded", "hidden"],
  footer_metrics: ["full", "essential", "hidden"],
  thread_density: ["comfortable", "compact"],
  editor_ui: ["skin", "classic"],
  ui_motion: ["system", "full", "reduced"],
};

/** The body schema's reading, then the writer: false when the schema refuses the body. */
async function write(uid: number, body: unknown): Promise<boolean> {
  const parsed = schemaCorpsReglages.safeParse(body);
  if (!parsed.success) return false;
  await writeAccountSettings(t.base, uid, parsed.data, "main", journalMuet);
  return true;
}

let t: BaseDeTest;
let alice: number;
let bob: number;

beforeAll(async () => {
  t = ouvrirBaseDeTest("sqlite");
  await initDb(t.base);
  alice = await createUser(t.base, "alice", "motdepasse-alice");
  bob = await createUser(t.base, "bob", "motdepasse-bob");
});
afterAll(async () => {
  await t.fermer();
});

describe("préférences d'affichage du chat", () => {
  it("préférences du compte, pas de la console", async () => {
    for (const [cle, valeurs] of Object.entries(CHOICES)) {
      expect(WRITABLE.has(cle)).toBe(true);
      expect(ADMIN_PORT_SETTINGS.has(cle)).toBe(false);
      expect(await write(alice, { [cle]: `${valeurs[0] ?? ""}-unknown` }), cle).toBe(false);
    }
  });

  it("absentes tant que le compte ne les a pas choisies", async () => {
    const s = await getUserSettings(t.base, alice);
    for (const cle of Object.keys(CHOICES)) expect(s).not.toHaveProperty(cle);
  });

  it("chaque valeur permise s'enregistre", async () => {
    for (const [cle, valeurs] of Object.entries(CHOICES))
      for (const v of valeurs) {
        expect(await write(alice, { [cle]: v })).toBe(true);
        expect((await getUserSettings(t.base, alice))[cle]).toBe(v);
      }
  });

  it("a value outside the list refuses the whole body and keeps the previous one", async () => {
    expect(await write(bob, { chat_workflow: "terminal" })).toBe(true);
    for (const v of ["Terminal", "autre", 1, true, null, ["terminal"]])
      expect(await write(bob, { chat_workflow: v, thread_density: "compact" }), String(v)).toBe(false);
    const s = await getUserSettings(t.base, bob);
    expect(s).toMatchObject({ chat_workflow: "terminal" });
    expect(s).not.toHaveProperty("thread_density");
    expect(await write(bob, { context_display: "barre" })).toBe(false);
    expect(await getUserSettings(t.base, bob)).not.toHaveProperty("context_display");
  });
});

describe("préférence web_step_screenshots (captures d'étape du navigateur)", () => {
  it("booléen strict du compte, absent par défaut (éteint), hors console", async () => {
    expect(WRITABLE.has("web_step_screenshots")).toBe(true);
    expect(ADMIN_PORT_SETTINGS.has("web_step_screenshots")).toBe(false);
    expect(await getUserSettings(t.base, alice)).not.toHaveProperty("web_step_screenshots");
    expect(await write(alice, { web_step_screenshots: "oui" })).toBe(false);
    expect(await write(alice, { web_step_screenshots: 0 })).toBe(false);
    expect(await getUserSettings(t.base, alice)).not.toHaveProperty("web_step_screenshots");
    expect(await write(alice, { web_step_screenshots: true })).toBe(true);
    expect((await getUserSettings(t.base, alice))["web_step_screenshots"]).toBe(true);
    expect(await write(alice, { web_step_screenshots: false })).toBe(true);
    expect((await getUserSettings(t.base, alice))["web_step_screenshots"]).toBe(false);
  });

  it("l'ancienne clé hide_web_screenshots n'est plus écrite", async () => {
    expect(WRITABLE.has("hide_web_screenshots")).toBe(false);
    expect(await write(bob, { hide_web_screenshots: true })).toBe(true);
    expect(await getUserSettings(t.base, bob)).not.toHaveProperty("hide_web_screenshots");
  });
});

describe("ancienne préférence classic_ui", () => {
  it("n'est plus une préférence du compte et n'est pas écrite", async () => {
    expect(WRITABLE.has("classic_ui")).toBe(false);
    expect(ADMIN_PORT_SETTINGS.has("classic_ui")).toBe(false);
    expect(await write(alice, { classic_ui: true })).toBe(true);
    expect(await getUserSettings(t.base, alice)).not.toHaveProperty("classic_ui");
  });
});
