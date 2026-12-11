// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/echantillonnage.test.ts — réglages de génération rangés sur le compte, mode de longueur et effort de Claude. */
import * as Vue from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import { lireSurcharge, setupEchantillonnage } from "../../src/features/settings/echantillonnage";
import type { MetaMoteur } from "../../src/features/settings/echantillonnage";
import { clientSurFetch, json } from "../aides";

/** Montage avec un compte, un ancien stockage navigateur et les écritures PUT observées. */
function monterCompte(
  ancien: string | null,
  compte: Record<string, unknown> | null,
  answer: () => Response | null = () => json({ ok: true }),
) {
  const stock = new Map<string, string>(ancien === null ? [] : [["sampling_override", ancien]]);
  const puts: unknown[] = [];
  const toasts: string[] = [];
  const settings = Vue.ref<{ sampling_override?: unknown }>({});
  const s = setupEchantillonnage(
    Vue,
    {
      selectedModel: Vue.ref(""),
      activeModelIds: Vue.ref([]),
      selectedConnector: Vue.ref(""),
      selectedEngineMeta: Vue.ref<MetaMoteur | null>(null),
      settings,
      ctxUsage: Vue.ref(null),
    },
    {
      http: clientSurFetch(async (_url, init) => {
        puts.push(JSON.parse(String(init?.body)));
        return answer();
      }),
      stockage: { getItem: (k) => stock.get(k) ?? null, removeItem: (k) => void stock.delete(k) },
      showToast: (m: string) => void toasts.push(m),
    },
  );
  settings.value = compte === null ? {} : { sampling_override: compte };
  return { s, stock, puts, settings, toasts };
}

describe("Réglages rangés sur le compte", () => {
  afterEach(() => vi.useRealTimers());

  it("navigateur seul : écrit sur le compte (PUT sampling_override) puis oublié", async () => {
    vi.useFakeTimers();
    const { s, stock, puts } = monterCompte(JSON.stringify({ temperature: 0.3, max_tokens: 2000 }), null);
    await Vue.nextTick();
    expect(s.samplingOverride.value.temperature).toBe(0.3);
    await vi.advanceTimersByTimeAsync(0);
    expect(puts).toEqual([{ sampling_override: { temperature: 0.3, max_tokens: 2000 } }]);
    expect(stock.has("sampling_override")).toBe(false);
  });

  it("compte déjà renseigné : il fait foi, l'ancien stockage est oublié sans écriture", async () => {
    vi.useFakeTimers();
    const { s, stock, puts } = monterCompte(JSON.stringify({ temperature: 0.3 }), { temperature: 0.9 });
    await Vue.nextTick();
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.samplingOverride.value.temperature).toBe(0.9);
    expect(puts).toEqual([]);
    expect(stock.has("sampling_override")).toBe(false);
  });

  it("une saisie est écrite sur le compte après le délai, une seule fois", async () => {
    vi.useFakeTimers();
    const { s, puts } = monterCompte(null, {});
    await Vue.nextTick();
    s.samplingOverride.value.top_p = 0.5;
    await vi.advanceTimersByTimeAsync(700);
    expect(puts).toEqual([{ sampling_override: { top_p: 0.5 } }]);
  });

  it("a write the server fails refers to the administrator; a lost network keeps its text", async () => {
    vi.useFakeTimers();
    const write = async (answer: () => Response | null): Promise<string[]> => {
      const { s, toasts } = monterCompte(null, {}, answer);
      await Vue.nextTick();
      s.samplingOverride.value.top_p = 0.5;
      await vi.advanceTimersByTimeAsync(700);
      return toasts;
    };
    expect(await write(() => json({ detail: "Traceback (most recent call last)" }, 500))).toEqual([
      "Génération : réglages non enregistrés. Réessayez, ou demandez à votre administrateur si le problème persiste.",
    ]);
    expect(await write(() => null)).toEqual(["Génération : réglages non enregistrés (erreur réseau)."]);
  });
});

describe("Mode de longueur", () => {
  it("Auto : clé absente ; Limiter : valeur de la réserve ou 8 192 ; Auto efface, Limiter rend la dernière", async () => {
    const { s } = monterCompte(null, {});
    await Vue.nextTick();
    expect(s.modeLongueur.value).toBe("auto");
    s.choisirModeLongueur("limit");
    expect([s.modeLongueur.value, s.samplingOverride.value.max_tokens]).toEqual(["limit", 8192]);
    s.samplingOverride.value.max_tokens = 3000;
    await Vue.nextTick();
    s.choisirModeLongueur("auto");
    expect([s.modeLongueur.value, s.samplingOverride.value.max_tokens]).toEqual(["auto", null]);
    s.choisirModeLongueur("limit");
    expect(s.samplingOverride.value.max_tokens).toBe(3000);
  });
});

describe("Effort de Claude", () => {
  it("`max` relu depuis le compte ; une valeur inconnue est écartée", () => {
    expect(lireSurcharge({ reasoning_effort: "max" }).reasoning_effort).toBe("max");
    expect(lireSurcharge({ reasoning_effort: "ultra" }).reasoning_effort).toBeNull();
  });
});
