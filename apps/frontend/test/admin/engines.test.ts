// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/engines.test.ts — console › Inference: declared type (alias of `llama.engine`), shown profile, probe report (capabilities, advice, addresses) and "Test" button. */
import type { RapportMoteur } from "@elpis/contracts";
import { createApp, h, nextTick } from "vue";
import type { App, Component } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import EngineCapabilities from "../../src/components/admin/EngineCapabilities.vue";
import { consoleProfile, declaredType } from "../../src/features/admin/engines";
import { t as translate } from "../../src/platform/i18n";
import { loadSummary } from "../../src/features/chat/models/engine-load";

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

function rapport(fields: Partial<RapportMoteur> = {}): RapportMoteur {
  return {
    cle: "builtin",
    type: "sglang",
    libelle: "SGLang",
    base_url: "http://10.0.0.5:30000",
    joignable: true,
    version: "0.5.21",
    modeles: [{ id: "Qwen/Qwen3-8B", max_model_len: 32768 }],
    modele_declare: "Qwen/Qwen3-8B",
    modele_servi: "Qwen/Qwen3-8B",
    contexte: 32768,
    metriques: false,
    tokenisation: true,
    jetons_en_cache: null,
    parseurs_connus: true,
    parseur_reflexion: "qwen3",
    parseur_outils: null,
    concurrence: { max: 48 },
    chargement: false,
    cle_api: true,
    adresses: [
      { role: "santé", chemin: "/health", statut: 200, ok: true },
      { role: "métriques", chemin: "/metrics", statut: 404, ok: false },
    ],
    charge: null,
    conseils: [
      {
        code: "metriques",
        niveau: "avertissement",
        message: "Métriques indisponibles (cache KV, charge du moteur) : ajoutez --enable-metrics.",
      },
    ],
    sonde_a: 1,
    ...fields,
  };
}

function mount(props: Record<string, unknown>, surTester?: () => void): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp({ render: () => h(EngineCapabilities as Component, { ...props, onTest: surTester }) });
  app.mount(host);
  return host;
}

describe("type déclaré et profil de la console", () => {
  it("mêmes alias que le serveur ; inconnu = générique", () => {
    expect(["vllm", " SGLang ", "llama.cpp", "", "ollama", undefined, 3].map(declaredType)).toEqual([
      "vllm",
      "sglang",
      "llamacpp",
      "llamacpp",
      "generic",
      "llamacpp",
      "llamacpp",
    ]);
  });

  it("concurrency managed by each engine, with its option; no Elpis queue", () => {
    expect(consoleProfile("llamacpp")).toMatchObject({ port: 8080 });
    expect(translate(consoleProfile("llamacpp").concurrence)).toContain("--parallel");
    expect(consoleProfile("vllm")).toMatchObject({ port: 8000 });
    expect(translate(consoleProfile("vllm").concurrence)).toContain("--max-num-seqs");
    expect(consoleProfile("sglang")).toMatchObject({ port: 30000 });
    expect(translate(consoleProfile("sglang").concurrence)).toContain("--max-running-requests");
    for (const t of ["llamacpp", "vllm", "sglang", "generic"] as const)
      expect(Object.hasOwn(consoleProfile(t), "file"), t).toBe(false);
  });

  it("ligne de charge : seulement ce que le moteur expose", () => {
    expect(loadSummary(null)).toBe("");
    expect(loadSummary({ en_cours: 0, en_attente: null, debit_tps: 0, cache_prefixe_pct: null })).toBe(
      "0 en cours",
    );
    expect(
      loadSummary({
        en_cours: 2,
        en_attente: 1,
        debit_tps: 41.5,
        cache_prefixe_pct: 63,
        prefill_tps: 3800.4,
        ttft_s: 0.84,
      }),
    ).toBe(
      "2 en cours · 1 en attente · 41,5 jetons/s · prefill 3\u202f800 jetons/s · 1er jeton 0,8 s · cache de préfixe 63 %",
    );
    expect(loadSummary({ en_cours: 1, prefill_tps: 0, ttft_s: null })).toBe("1 en cours");
  });
});

describe("EngineCapabilities", () => {
  it("rapport : état, version, capacités, parseurs, conseil avec le drapeau, adresses", async () => {
    let clicks = 0;
    const host = mount({ report: rapport(), testable: true }, () => {
      clicks += 1;
    });
    await nextTick();
    const text = host.textContent?.replace(/\s+/g, " ") ?? "";
    expect(text).toContain("Joignable");
    expect(text).toContain("SGLang 0.5.21");
    expect(host.querySelector('[data-capacite="contexte"]')?.textContent).toMatch(/32\s768 jetons/u);
    expect(host.querySelector('[data-capacite="concurrence"]')?.textContent).toContain("par le moteur (48)");
    expect(host.querySelector('[data-capacite="reflexion"]')?.textContent).toContain("qwen3");
    expect(host.querySelector('[data-capacite="outils"]')?.textContent).toContain("sans parseur");
    expect(host.querySelector('[data-conseil="metriques"]')?.textContent).toContain("--enable-metrics");
    expect(host.querySelectorAll("details li")).toHaveLength(2);
    host.querySelector<HTMLButtonElement>("[data-tester-moteur]")?.click();
    expect(clicks).toBe(1);
  });

  it("injoignable : pas de grille, l'erreur seule ; sans rapport : pas encore sondé", async () => {
    const host = mount({
      report: rapport({
        joignable: false,
        conseils: [{ code: "injoignable", niveau: "erreur", message: "SGLang ne répond pas." }],
      }),
    });
    await nextTick();
    expect(host.textContent).toContain("Injoignable");
    expect(host.querySelectorAll("[data-capacite]")).toHaveLength(0);
    expect(host.querySelector("[data-tester-moteur]")).toBeNull();
    app?.unmount();
    const empty = mount({ report: null, testable: true });
    await nextTick();
    expect(empty.textContent).toContain("Pas encore sondé.");
  });
});
