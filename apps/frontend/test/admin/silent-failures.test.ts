// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/silent-failures.test.ts — console: a failed read or save is shown to the administrator, never swallowed. */
import * as Vue from "vue";
import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setupAdmin } from "../../src/features/admin/console";
import { chargementDe, chargementReussi } from "../../src/features/admin/suivi-chargement";
import type { CtxAdmin, RefsAdmin } from "../../src/features/admin/types";
import { GestionnaireSession } from "../../src/features/auth/session";
import { ClientHttp } from "../../src/platform/http/client";
import { journal } from "../../src/platform/journal";
import { json } from "../aides";

type Admin = ReturnType<typeof setupAdmin>;
type Reponse = () => Promise<Response | null>;

beforeEach(() => {
  vi.spyOn(journal, "avertir").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  chargementReussi("loadAdminConfig");
});

function monter(fetchAuth: Reponse) {
  const toasts: { message: string; type?: string }[] = [];
  const refs: RefsAdmin = {
    user: ref({ id: 1, username: "root", role: "admin", is_admin: 1 }),
    isAdminView: ref(true),
  };
  const ctx: CtxAdmin = {
    showToast: (message, type) => void toasts.push({ message, type }),
    fetchAuth,
    openConfirm: () => Promise.resolve(true),
    openChoice: () => Promise.resolve("save"),
    nextTick: () => Vue.nextTick(),
    loadPublicConfig: () => undefined,
    systemAlert: ref(""),
  };
  const A = setupAdmin(
    Vue,
    refs,
    ctx,
    new ClientHttp(new GestionnaireSession(), () => Promise.reject(new Error("down"))),
  );
  return { A, toasts };
}

const SANS_REPONSE: Reponse = async () => null;
const ERREUR_500: Reponse = async () => json({ detail: "x" }, 500);

const LECTURES: [string, (A: Admin) => Promise<unknown>][] = [
  ["security overview", (A) => A.loadSecurityOverview()],
  ["HTTPS status", (A) => A.loadHttpsStatus()],
  ["engine options", (A) => A.loadAdmLlmAccessOptions(true)],
  ["shared connectors", (A) => A.loadAdminLlmConnectors()],
  ["prompt preview", (A) => A.refreshPreview()],
  ["image key state", (A) => A.loadImageAdmin()],
  ["remote backup config", (A) => A.loadRemoteBackup()],
  ["sandbox containers", (A) => A.loadSandboxContainers()],
];

describe.each([
  ["no response (network error)", SANS_REPONSE],
  ["HTTP 500", ERREUR_500],
])("console reads with %s", (_nom, reponse) => {
  it.each(LECTURES)("%s shows an error notice", async (_lecture, appel) => {
    const { A, toasts } = monter(reponse);
    await appel(A);
    const erreurs = toasts.filter((t) => t.type === "error");
    expect(erreurs).toHaveLength(1);
    expect(erreurs[0]?.message).toMatch(/indisponible.*demandez à votre administrateur\.$/);
  });
});

describe("console saves", () => {
  it("agents save: no response and 500 each show a notice and return false", async () => {
    for (const reponse of [SANS_REPONSE, ERREUR_500]) {
      const { A, toasts } = monter(reponse);
      expect(await A.saveAgentsConfig()).toBe(false);
      expect(toasts.filter((t) => t.type === "error")).toHaveLength(1);
    }
  });

  it("group deletion that throws tells the administrator to check the list", async () => {
    const { A, toasts } = monter(() => Promise.reject(new Error("boom")));
    await A.confirmDeleteGroup({ id: 3, name: "g" } as never);
    expect(toasts.at(-1)).toEqual({
      message: "Suppression non confirmée : vérifiez la liste des groupes.",
      type: "error",
    });
  });
});

describe("config file that cannot be parsed", () => {
  it("keeps the form unavailable and unsavable instead of replacing it with defaults", async () => {
    const { A } = monter(async () => json({ content: "{ not json" }));
    await A.loadAdminConfig("main");
    expect(A.configForm.value).toBeNull();
    expect(await A.saveConfigStore()).toBe(false);
    const echec = chargementDe(["loadAdminConfig"]).echecs[0];
    expect(echec?.message).toContain("illisible");
  });
});
