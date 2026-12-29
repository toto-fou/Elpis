// SPDX-License-Identifier: MIT
/** apps/core/test/llm/file-process.test.ts — the chat's model-loading state read from the router inventory, and the engine's broadcast to main and the admin. */
import "./environnement-fournisseurs";

import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { overrideConfig } from "@elpis/config";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { configurerChiffrement } from "@elpis/security";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { CycleDeVie } from "../../src/cycle";
import { brancherEvenements } from "../../src/events/branchement";
import { SystemEvents } from "../../src/events/systeme";
import { brancherDiffusionLlm, brancherLlm } from "../../src/llm/branchement";
import {
  installerRelaisModeles,
  modelCache,
  refreshModelsEverywhere,
  viderCacheModeles,
} from "../../src/llm/cache-modeles";
import { closeLlmClient } from "../../src/llm/client-http";
import { invalidate as oublierCaps } from "../../src/llm/providers/llama-capacites";
import { viderInventaires } from "../../src/llm/providers/llama-modeles";
import { closeAdminClient } from "../../src/llm/llama-http";
import { invalidateAllModelCaches } from "../../src/llm/modeles";
import { EngineRef } from "../../src/llm/moteurs";
import { etatFile } from "../../src/llm/scheduler/process";
import { broadcast, installerDiffusion } from "../../src/llm/ports";
import { journalMuet } from "../aides";
import { appAuthentifiee, environnementAuth, JETON_INTERNE, SOURCE_TEST } from "../events/aides";
import { fauxLlama, portFerme } from "./faux-serveur";
import type { FauxServeur } from "./faux-serveur";

type Dict = Record<string, unknown>;

const PROPS_ROUTEUR = { build_info: "b10545-abc", role: "router", total_slots: 1 };
const INVENTAIRE = {
  data: [
    { id: "golden-model", status: { value: "loaded" } },
    { id: "m", status: { value: "unloaded" } },
  ],
};
let dossier: string;

beforeAll(() => {
  dossier = mkdtempSync(path.join(tmpdir(), "elpis-file-process-"));
  configurerChiffrement({ cleEnv: "unit-test-master-key", fichierCle: path.join(dossier, ".k") });
});

afterAll(() => {
  rmSync(dossier, { recursive: true, force: true });
});

/** Engine pointed at a fake llama-server, caches reset. */
function moteurSur(llama: FauxServeur): () => Promise<void> {
  const restaurer = overrideConfig({
    LLAMA_URL: `${llama.url}/v1/chat/completions`,
    LLAMA_PROVIDER_TYPE: "llamacpp",
    LLAMA_MODEL: "golden-model",
    CONFIG_JSON_PATH: path.join(dossier, "absent.json"),
  });
  oublierCaps();
  viderInventaires();
  invalidateAllModelCaches();
  viderCacheModeles();
  return async () => {
    viderCacheModeles();
    restaurer();
    await closeLlmClient();
    await closeAdminClient();
  };
}

describe("model-loading state of the chat", () => {
  let t: BaseDeTest;
  let llama: FauxServeur;
  let finir: () => Promise<void>;

  beforeEach(async () => {
    t = ouvrirBaseDeTest("sqlite");
    await initDb(t.base);
    await t.base.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES ('bob', 's', 'h', 0, 0)",
    );
    brancherLlm(t.base);
    llama = await fauxLlama({ props: PROPS_ROUTEUR, modeles: INVENTAIRE });
    finir = moteurSur(llama);
  });

  afterEach(async () => {
    await finir();
    await llama.arreter();
    await t.fermer();
  });

  it("loading state: the router inventory read (ready, loading); an engine without on-demand loading is ready", async () => {
    expect(await etatFile("golden-model")).toEqual({ kind: "ready" });
    expect(await etatFile("m")).toEqual({
      kind: "loading",
      model: "m",
      loaded: "golden-model",
      position: 1,
      active: 1,
      est_ms: 15000,
    });
    const cloud = new EngineRef({ key: "conn:9", baseRoot: "http://127.0.0.1:1", providerType: "openai" });
    expect(await etatFile("gpt", cloud)).toEqual({ kind: "ready", model: "gpt" });
    expect(await etatFile(null, cloud)).toEqual({ kind: "ready", model: "" });
  });
});

describe("diffusion du moteur (refresh_models_everywhere)", () => {
  it("main publie model_status sur le canal lu par l'admin ; dans l'admin, seul main émet les model_status et le relais le fait rafraîchir (une requête), sans échec si main est absent", async () => {
    const env = await environnementAuth();
    const llama = await fauxLlama({ props: PROPS_ROUTEUR, modeles: INVENTAIRE });
    const finir = moteurSur(llama);
    const cycle = new CycleDeVie(journalMuet);
    let rafraichis = 0;
    const evt = brancherEvenements({
      mode: "main",
      cycle,
      auth: env.dep,
      redemarrage: SOURCE_TEST,
      journal: journalMuet,
      rafraichirModeles: () => {
        rafraichis += 1;
      },
    });
    const { app } = await appAuthentifiee("main", evt.famille, env.dep);
    await app.listen({ port: 0, host: "127.0.0.1" });
    try {
      brancherDiffusionLlm({ systemEvents: evt.systemEvents });
      await refreshModelsEverywhere();
      const publies = (evt.canal?.lire(0).entrees ?? []).map((e) => JSON.parse(e.donnees) as Dict);
      expect(publies).toMatchObject([
        { type: "model_status", data: { models: ["golden-model", "m"], server_reachable: true } },
      ]);
      expect(rafraichis).toBe(0);

      const busAdmin = new SystemEvents();
      const vus: Dict[] = [];
      busAdmin.surDiffusion((m) => void vus.push(m));
      viderCacheModeles();
      const urlMain = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
      brancherDiffusionLlm({
        systemEvents: busAdmin,
        versMain: { url: urlMain, jeton: () => JETON_INTERNE, journal: journalMuet },
      });
      await refreshModelsEverywhere();
      expect(rafraichis).toBe(1);
      expect(vus).toEqual([]);
      expect(modelCache).toMatchObject({ models: ["golden-model", "m"] });
      expect(evt.canal?.lire(0).entrees).toHaveLength(1);
      broadcast({ type: "log", message: "[LLM] journal de l'admin", level: "INFO" });
      broadcast({ type: "model_changed", data: {} });
      expect(busAdmin.getRecentLogs().map((e) => e.message)).toEqual(["[LLM] journal de l'admin"]);
      expect(vus.map((m) => m["type"])).toEqual(["model_changed"]);

      brancherDiffusionLlm({
        systemEvents: busAdmin,
        versMain: { url: `http://127.0.0.1:${await portFerme()}`, jeton: () => JETON_INTERNE },
      });
      await expect(refreshModelsEverywhere()).resolves.toBeUndefined();
      expect(rafraichis).toBe(1);
    } finally {
      installerDiffusion(null);
      expect(() => broadcast({ type: "log" }), "nothing to tell before the bus is connected").not.toThrow();
      installerRelaisModeles(null);
      await app.close();
      await finir();
      await llama.arreter();
      await env.t.fermer();
    }
  });
});
