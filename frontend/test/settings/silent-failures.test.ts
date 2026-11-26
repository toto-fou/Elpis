// SPDX-License-Identifier: MIT
/** frontend/test/settings/silent-failures.test.ts — settings: a failed request is shown to the user and traced, never swallowed. */
import { ref } from "vue";
import * as Vue from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { creerApparence } from "../../src/features/settings/apparence";
import { creerArchives } from "../../src/features/settings/archives";
import {
  configurerSkinsPerso,
  importerSkin,
  listerSkinsPerso,
  verifierSkin,
} from "../../src/features/settings/skins-perso";
import type { CtxReglages, ReglagesApp, VueReglages } from "../../src/features/settings/types";
import { journal } from "../../src/platform/journal";
import { json } from "../aides";
import type { CorpsPerso } from "@elpis/contracts";

const CORPS = { id: "x", label: "X", tokens: { light: {} } } as unknown as CorpsPerso;
let avertir: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  avertir = vi.spyOn(journal, "avertir").mockImplementation(() => undefined);
});
afterEach(() => avertir.mockRestore());

function contexte(fetchAuth: CtxReglages["fetchAuth"]) {
  const toasts: { message: string; type?: string }[] = [];
  const ctx = {
    showToast: (message: string, type?: string) => void toasts.push({ message, type }),
    openConfirm: async () => true,
    fetchAuth,
  } as unknown as CtxReglages;
  return { ctx, toasts };
}
const casse = (): Promise<Response | null> => Promise.reject(new Error("boom"));

describe("skins perso: list", () => {
  it("403 means the feature is off (null); any other failure throws and is traced", async () => {
    configurerSkinsPerso(async () => json({ detail: "x" }, 403));
    expect(await listerSkinsPerso()).toBeNull();
    configurerSkinsPerso(async () => json({ detail: "x" }, 500));
    await expect(listerSkinsPerso()).rejects.toThrow("personal skins list unavailable");
    configurerSkinsPerso(casse);
    await expect(listerSkinsPerso()).rejects.toThrow();
    expect(avertir).toHaveBeenCalledOnce();
    expect(String(avertir.mock.calls[0]?.[0])).toContain("[settings] personal skins");
  });

  it("a rejected verify or import keeps its user message and leaves a trace", async () => {
    configurerSkinsPerso(casse);
    expect(await verifierSkin(CORPS)).toEqual({
      ok: false,
      message: "Vérification impossible (réseau ou session).",
    });
    expect(await importerSkin(CORPS)).toEqual({
      type: "echec",
      message: "Import impossible (réseau ou session).",
    });
    expect(avertir).toHaveBeenCalledTimes(2);
  });
});

describe("Apparence: personal skins load", () => {
  it("shows an error notice when the list cannot be read, and hides the section", async () => {
    const { ctx, toasts } = contexte(async () => null);
    const a = creerApparence(Vue as unknown as VueReglages, ref({} as unknown as ReglagesApp), ctx, {
      persistKeys: async () => true,
    } as never);
    await a.chargerSkinsPerso();
    expect(a.persoDispo.value).toBe(false);
    expect(toasts).toEqual([
      { message: "Habillages personnels indisponibles : demandez à votre administrateur.", type: "error" },
    ]);
  });
});

describe("Archives", () => {
  it("list, restore and delete failures show an error notice", async () => {
    const { ctx, toasts } = contexte(casse);
    const a = creerArchives(Vue as unknown as VueReglages, ctx);
    await a.loadArchives();
    await a.restoreArchive("c1");
    await a.deleteArchive("c1");
    expect(toasts.map((t) => t.type)).toEqual(["error", "error", "error"]);
    expect(toasts[0]?.message).toBe("Liste des archives indisponible : rechargez la page.");
    expect(avertir).toHaveBeenCalledTimes(3);
  });
});
