// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/silent-failures.test.ts — settings: a failed read or action is shown to the user, never swallowed. */
import { ref } from "vue";
import * as Vue from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createAppearance } from "../../src/features/settings/appearance";
import { createArchives } from "../../src/features/settings/archives";
import {
  configurePersonalSkins,
  importSkin,
  listPersonalSkins,
  verifySkin,
} from "../../src/features/settings/personal-skins";
import type { SettingsContext, AppSettings, VueApi } from "../../src/features/settings/types";
import { log } from "../../src/platform/log";
import { clientSurFetch, json } from "../aides";
import type { CorpsPerso } from "@elpis/contracts";

const CORPS = { id: "x", label: "X", tokens: { light: {} } } as unknown as CorpsPerso;
type Reponse = () => Promise<Response | null>;
const SANS_REPONSE: Reponse = async () => null;
const ERREUR_500: Reponse = async () => json({ detail: "x" }, 500);

beforeEach(() => {
  vi.spyOn(log, "warn").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

function contexte(reponse: Reponse) {
  const toasts: { message: string; type?: string }[] = [];
  const ctx = {
    showToast: (message: string, type?: string) => void toasts.push({ message, type }),
    openConfirm: async () => true,
    http: clientSurFetch(reponse),
  } as unknown as SettingsContext;
  return { ctx, toasts };
}

describe("personal skins list", () => {
  it("403 and 404 mean the feature is off; a 401 is announced by the session guard", async () => {
    configurePersonalSkins(clientSurFetch(async () => json({ detail: "x" }, 403)));
    expect(await listPersonalSkins()).toBeNull();
    configurePersonalSkins(clientSurFetch(async () => json({ detail: "x" }, 404)));
    expect(await listPersonalSkins()).toBeNull();
    configurePersonalSkins(clientSurFetch(async () => json({ detail: "x" }, 401)));
    expect(await listPersonalSkins()).toBeNull();
  });

  it("a server error or a lost network throws", async () => {
    configurePersonalSkins(clientSurFetch(ERREUR_500));
    await expect(listPersonalSkins()).rejects.toThrow("personal skins list unavailable");
    configurePersonalSkins(clientSurFetch(SANS_REPONSE));
    await expect(listPersonalSkins()).rejects.toThrow("personal skins list unavailable");
  });

  it("a rejected verify or import keeps its user message", async () => {
    configurePersonalSkins(clientSurFetch(SANS_REPONSE));
    expect(await verifySkin(CORPS)).toEqual({
      ok: false,
      message: "Vérification impossible (réseau ou session).",
    });
    expect(await importSkin(CORPS)).toEqual({
      type: "echec",
      message: "Import impossible (réseau ou session).",
    });
  });
});

describe("Apparence: personal skins load", () => {
  const monter = (reponse: Reponse) => {
    const { ctx, toasts } = contexte(reponse);
    const a = createAppearance(Vue as unknown as VueApi, ref({} as unknown as AppSettings), ctx, {
      persistKeys: async () => true,
    } as never);
    return { a, toasts };
  };

  it("a server error shows a notice and hides the section", async () => {
    const { a, toasts } = monter(ERREUR_500);
    await a.loadPersonalSkins();
    expect(a.personalAvailable.value).toBe(false);
    expect(toasts.filter((t) => t.type === "error").map((t) => t.message)).toEqual([
      "Habillages personnels indisponibles : demandez à votre administrateur.",
    ]);
  });

  it("a lost network shows the same notice, once", async () => {
    const { a, toasts } = monter(SANS_REPONSE);
    await a.loadPersonalSkins();
    expect(toasts.map((t) => t.message)).toEqual([
      "Habillages personnels indisponibles : demandez à votre administrateur.",
    ]);
  });

  it("a session that ended adds no notice (the guard announced it)", async () => {
    const { a, toasts } = monter(async () => json({ detail: "x" }, 401));
    await a.loadPersonalSkins();
    expect(toasts).toEqual([]);
  });
});

describe.each([
  ["no response", SANS_REPONSE, ["Erreur réseau", "Erreur réseau", "Erreur réseau"]],
  [
    "HTTP 500",
    ERREUR_500,
    [
      "Liste des archives indisponible : demandez à votre administrateur.",
      "Restauration impossible : réessayez ou demandez à votre administrateur.",
      "Suppression impossible : réessayez ou demandez à votre administrateur.",
    ],
  ],
])("Archives with %s", (_nom, reponse, messages) => {
  it("list, restore and delete each show one error notice", async () => {
    const { ctx, toasts } = contexte(reponse);
    const a = createArchives(Vue as unknown as VueApi, ctx);
    await a.loadArchives();
    await a.restoreArchive("c1");
    await a.deleteArchive("c1");
    expect(toasts.map((t) => t.type)).toEqual(["error", "error", "error"]);
    expect(toasts.map((t) => t.message)).toEqual(messages);
  });
});

describe("Archives: bulk delete and clears", () => {
  it("tells the chats which ones are gone, only once the server deleted them", async () => {
    for (const [reponse, gone] of [
      [async () => json({ ok: true, deleted: 1, items: [] }), [[["c1"]], [["c2", "c3"]], []]],
      [ERREUR_500, []],
    ] as const) {
      const { ctx } = contexte(reponse);
      const leaveDeletedChats = vi.fn((ids?: readonly string[]) => void ids);
      const a = createArchives(Vue as unknown as VueApi, { ...ctx, leaveDeletedChats });
      await a.deleteArchive("c1");
      a.archiveSelected.value = ["c2", "c3"];
      await a.deleteSelectedArchives();
      await a.clearAllChats();
      expect(leaveDeletedChats.mock.calls).toEqual(gone);
    }
  });

  it("a refused bulk delete or clear says so instead of staying silent", async () => {
    const { ctx, toasts } = contexte(ERREUR_500);
    const a = createArchives(Vue as unknown as VueApi, ctx);
    a.archiveSelected.value = ["c1"];
    await a.deleteSelectedArchives();
    await a.clearSandbox();
    await a.clearAllChats();
    expect(toasts.every((t) => t.type === "error")).toBe(true);
    expect(toasts).toHaveLength(3);
    expect(a.archiveSelected.value).toEqual(["c1"]);
  });

  it("a ended session adds no notice", async () => {
    const { ctx, toasts } = contexte(async () => json({ detail: "x" }, 401));
    const a = createArchives(Vue as unknown as VueApi, ctx);
    await a.loadArchives();
    expect(toasts).toEqual([]);
  });

  it("a partly failed bulk restore is one sentence of its own, not two glued ones", async () => {
    const toasts: { message: string; type?: string }[] = [];
    const ctx = {
      showToast: (message: string, type?: string) => void toasts.push({ message, type }),
      openConfirm: async () => true,
      http: clientSurFetch(async (url) => (url.includes("/c2/") ? json({ detail: "x" }, 500) : json({}))),
      loadChatsList: async () => undefined,
    } as unknown as SettingsContext;
    const a = createArchives(Vue as unknown as VueApi, ctx);
    a.archiveSelected.value = ["c1", "c2"];
    await a.unarchiveSelectedArchives();
    const restored = (): unknown[] => toasts.filter((x) => x.message.includes("restaurées"));
    expect(restored()).toEqual([{ message: "1 sur 2 conversations restaurées", type: "error" }]);
    a.archiveSelected.value = ["c1", "c3"];
    await a.unarchiveSelectedArchives();
    expect(restored()[1]).toEqual({ message: "2 conversations restaurées", type: "success" });
  });
});
