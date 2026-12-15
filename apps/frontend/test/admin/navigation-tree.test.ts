// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/navigation-tree.test.ts — navigation dépliée de la console : arbre, filtre, rôle, rail. */

import { createApp, defineComponent, h, nextTick, ref } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import ConsoleSidebar from "../../src/components/admin/ConsoleSidebar.vue";
import { EXPANDED_TREE, filterTree, expandedGroupLabel } from "../../src/features/admin/tree";
import { ADMIN_KEY } from "../../src/features/admin/domain";
import type { AdminDomain } from "../../src/features/admin/domain";
import { NAV_ADMIN } from "../../src/features/admin/registry";

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

function mount(admin = true): { hote: HTMLElement; ouvertes: string[] } {
  const ouvertes: string[] = [];
  const tab = ref("images");
  const adm = {
    showSidebar: true,
    adminNav: NAV_ADMIN.entries,
    adminPage: NAV_ADMIN.pages["images"],
    get adminTab() {
      return tab.value;
    },
    adminIsAdmin: admin,
    overviewAttention: 0,
    settings: { assistant_name: "Elpis" },
    user: { username: "alice", role: "admin" },
    APP_SKINS: [],
    mainAppUrl: "/",
    adminMeOpen: false,
    goAdminPage: (id: string) => {
      ouvertes.push(id);
      return Promise.resolve(true);
    },
    goAdminEntry: () => undefined,
    openPalette: () => undefined,
  } as unknown as AdminDomain;
  const Root = defineComponent({
    setup() {
      return () => h(ConsoleSidebar);
    },
  });
  const hote = document.createElement("div");
  document.body.appendChild(hote);
  app = createApp(Root);
  app.provide(ADMIN_KEY, adm);
  app.mount(hote);
  return { hote, ouvertes };
}

describe("arbre déplié", () => {
  it("couvre chaque page du registre une seule fois", () => {
    const ids = EXPANDED_TREE.flatMap((g) => g.pages);
    expect([...ids].sort()).toEqual(Object.keys(NAV_ADMIN.pages).sort());
    expect(expandedGroupLabel("sandbox-agents")).toBe("Modèles & services");
    expect(expandedGroupLabel("https")).toBe("Utilisateurs & accès");
  });

  it("filtre par libellé de page ou de réglage, sans accent ni casse", () => {
    const labels = (q: string, admin = true) =>
      filterTree(NAV_ADMIN.pages, admin, q).flatMap((g) => g.pagesVisibles.map((p) => p.id));
    expect(labels("EXECUTIONS")).toContain("activity");
    expect(labels("securite", false)).not.toContain("logs");
    expect(labels("securite", true)).toContain("logs");
    expect(labels("certificat")).toContain("images");
    expect(labels("zzzz")).toEqual([]);
    expect(labels("", false)).not.toContain("accounts");
    expect(labels("", true)).toContain("accounts");
  });

  it("trouve la page SSO OpenID Connect par « oidc », « openid », « sso » et « entreprise », sans accent ni casse", () => {
    const ids = (q: string, admin = true) =>
      filterTree(NAV_ADMIN.pages, admin, q).flatMap((g) => g.pagesVisibles.map((p) => p.id));
    for (const q of ["oidc", "OpenID", "SSO", "entreprise", "Entreprise", "authentification unique"])
      expect(ids(q), q).toContain("oidc");
    expect(ids("oidc")).toEqual(["oidc"]);
    expect(ids("entreprise", false)).not.toContain("oidc");
    expect(NAV_ADMIN.pages["oidc"]?.label).toBe("SSO OpenID Connect");
    expect(expandedGroupLabel("oidc")).toBe("Utilisateurs & accès");
    expect(NAV_ADMIN.resolveLink("#oidc")).toEqual({ page: "oidc", tab: "" });
    expect(NAV_ADMIN.resolveLink("#enterprise-login")).toBeNull();
  });

  it("onglet réservé aux admins dans une page staff : Sécurité des Journaux, et Journalisation du Système", () => {
    const ids = (admin: boolean) =>
      filterTree(NAV_ADMIN.pages, admin, "").flatMap((g) => g.pagesVisibles.map((p) => p.id));
    expect(NAV_ADMIN.pages["logs"]?.role).toBe("staff");
    expect(NAV_ADMIN.roleOf("logs", "security")).toBe("admin");
    expect(NAV_ADMIN.roleOf("logs", "technical")).toBe("staff");
    expect(ids(false)).toContain("logs");
    expect(ids(false)).not.toContain("audit-logging");
    expect(ids(true)).toContain("audit-logging");
  });
});

describe("rail de la console", () => {
  it("tous les groupes dépliés et recherche qui filtre", async () => {
    const { hote, ouvertes } = mount();
    expect(hote.querySelector("[data-groupe='sandbox']")).not.toBeNull();
    expect(hote.querySelectorAll(".adm-nav__sub").length).toBe(Object.keys(NAV_ADMIN.pages).length - 1);
    const field = hote.querySelector<HTMLInputElement>("[data-recherche-pages]");
    field!.value = "voix";
    field!.dispatchEvent(new Event("input"));
    await nextTick();
    expect([...hote.querySelectorAll(".adm-nav__sub")].map((b) => b.textContent?.trim())).toEqual(["Voix"]);
    field!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(ouvertes).toEqual(["voice"]);
  });

  it("aucun résultat : message et aucune page", async () => {
    const { hote } = mount();
    const field = hote.querySelector<HTMLInputElement>("[data-recherche-pages]");
    field!.value = "zzzz";
    field!.dispatchEvent(new Event("input"));
    await nextTick();
    expect(hote.querySelector(".adm-nav-arbre__vide")?.textContent).toContain("Aucune page");
  });
});
