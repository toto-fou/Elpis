// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/silent-failures.test.ts — settings: a failed read or action is shown to the user, never swallowed. */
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
type Reponse = () => Promise<Response | null>;
const SANS_REPONSE: Reponse = async () => null;
const ERREUR_500: Reponse = async () => json({ detail: "x" }, 500);

beforeEach(() => {
  vi.spyOn(journal, "avertir").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

function contexte(fetchAuth: CtxReglages["fetchAuth"]) {
  const toasts: { message: string; type?: string }[] = [];
  const ctx = {
    showToast: (message: string, type?: string) => void toasts.push({ message, type }),
    openConfirm: async () => true,
    fetchAuth,
  } as unknown as CtxReglages;
  return { ctx, toasts };
}

describe("personal skins list", () => {
  it("403 and 404 mean the feature is off; no response is already announced by the client", async () => {
    configurerSkinsPerso(async () => json({ detail: "x" }, 403));
    expect(await listerSkinsPerso()).toBeNull();
    configurerSkinsPerso(async () => json({ detail: "x" }, 404));
    expect(await listerSkinsPerso()).toBeNull();
    configurerSkinsPerso(SANS_REPONSE);
    expect(await listerSkinsPerso()).toBeNull();
  });

  it("a server error or a rejected request throws", async () => {
    configurerSkinsPerso(ERREUR_500);
    await expect(listerSkinsPerso()).rejects.toThrow("personal skins list unavailable");
    configurerSkinsPerso(() => Promise.reject(new Error("boom")));
    await expect(listerSkinsPerso()).rejects.toThrow("boom");
  });

  it("a rejected verify or import keeps its user message", async () => {
    configurerSkinsPerso(() => Promise.reject(new Error("boom")));
    expect(await verifierSkin(CORPS)).toEqual({
      ok: false,
      message: "Vérification impossible (réseau ou session).",
    });
    expect(await importerSkin(CORPS)).toEqual({
      type: "echec",
      message: "Import impossible (réseau ou session).",
    });
  });
});

describe("Apparence: personal skins load", () => {
  const monter = (fetchAuth: Reponse) => {
    const { ctx, toasts } = contexte(fetchAuth);
    const a = creerApparence(Vue as unknown as VueReglages, ref({} as unknown as ReglagesApp), ctx, {
      persistKeys: async () => true,
    } as never);
    return { a, toasts };
  };

  it("a server error shows a notice and hides the section", async () => {
    const { a, toasts } = monter(ERREUR_500);
    await a.chargerSkinsPerso();
    expect(a.persoDispo.value).toBe(false);
    expect(toasts.filter((t) => t.type === "error").map((t) => t.message)).toEqual([
      "Habillages personnels indisponibles : demandez à votre administrateur.",
    ]);
  });

  it("no response adds no second notice (the client already announced it)", async () => {
    const { a, toasts } = monter(SANS_REPONSE);
    await a.chargerSkinsPerso();
    expect(toasts).toEqual([]);
  });
});

describe.each([
  ["no response", SANS_REPONSE],
  ["HTTP 500", ERREUR_500],
])("Archives with %s", (_nom, reponse) => {
  it("list, restore and delete each show an error notice", async () => {
    const { ctx, toasts } = contexte(reponse);
    const a = creerArchives(Vue as unknown as VueReglages, ctx);
    await a.loadArchives();
    await a.restoreArchive("c1");
    await a.deleteArchive("c1");
    expect(toasts.map((t) => t.type)).toEqual(["error", "error", "error"]);
    expect(toasts[0]?.message).toBe("Liste des archives indisponible : demandez à votre administrateur.");
  });
});
