// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/accounts.test.ts — console › Comptes : tri par colonne, filtres, sélection, actions groupées (groupe, mot de passe, suppression par saisie du mot), origine de l'accès (table, résultat en direct de l'éditeur de compte). */
import type { CompteConsole } from "@elpis/contracts";
import * as Vue from "vue";
import { createApp, h, nextTick, proxyRefs, ref } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import AccountsPage from "../../src/components/admin/AccountsPage.vue";
import { setupAdmin } from "../../src/features/admin/console";
import { ADMIN_KEY } from "../../src/features/admin/domain";
import type { AdminDomain } from "../../src/features/admin/domain";
import type { DisplayedGroup } from "../../src/features/admin/state";
import type { CtxAdmin, RefsAdmin } from "../../src/features/admin/types";
import { SessionManager } from "../../src/features/auth/session";
import { HttpClient } from "../../src/platform/http/client";
import { json, vider } from "../aides";

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

const account = (id: number, name: string, extra: Partial<CompteConsole> = {}): CompteConsole =>
  ({
    id,
    username: name,
    is_admin: 0,
    group_ids: [],
    group_names: "",
    sandbox_used_mb: 0,
    sandbox_quota_mb: 0,
    llm_effective_engine_keys: [],
    llm_effective_can_manage_models: true,
    ...extra,
  }) as unknown as CompteConsole;

const ENGINES = [
  { key: "a", label: "Alpha", kind: "local", provider_type: "llama", enabled: true },
  { key: "b", label: "Beta", kind: "local", provider_type: "llama", enabled: true },
  { key: "c", label: "Gamma", kind: "cloud", provider_type: "openai", enabled: true },
];
const group = (
  id: number,
  name: string,
  llm_engine_keys: string[] | null,
  llm_can_manage_models: boolean | null,
): DisplayedGroup => ({
  id,
  name,
  description: null,
  member_count: 0,
  llm_engine_keys,
  llm_can_manage_models,
});
/** Dev et Veille disent Non aux modèles ; Ops dit Oui ; Tous ouvre tout ; Libre et Data ne règlent pas les modèles. */
const GROUPS = [
  group(10, "Dev", ["a"], false),
  group(11, "Data", ["a", "b"], null),
  group(12, "Ops", null, true),
  group(13, "Tous", ["*"], null),
  group(14, "Libre", null, null),
  group(15, "Veille", ["c"], false),
  group(16, "Vide", [], null),
];

function mount(
  opts: {
    typed?: boolean;
    confirme?: boolean;
    propage?: boolean;
    refus?: Record<string, { statut: number; detail: string }>;
    moteurs?: typeof ENGINES;
    groupes?: DisplayedGroup[];
  } = {},
) {
  const appels: { url: string; methode: string; corps: unknown }[] = [];
  const mots: string[] = [];
  const toasts: string[] = [];
  const genres: (string | undefined)[] = [];
  const confirmations: string[] = [];
  const fetchFaux = (url: string, init?: RequestInit): Promise<Response> => {
    appels.push({
      url,
      methode: init?.method ?? "GET",
      corps: init?.body ? JSON.parse(String(init.body)) : null,
    });
    const refusal = Object.entries(opts.refus ?? {}).find(([suffix]) => url.endsWith(suffix))?.[1];
    if (refusal) return Promise.resolve(json({ detail: refusal.detail }, refusal.statut));
    if (url.endsWith("/llm/engine-options")) return Promise.resolve(json({ engines: opts.moteurs ?? [] }));
    if (url.endsWith("/suspend") && opts.propage !== undefined)
      return Promise.resolve(
        json({ ok: true, propagated: opts.propage, tokens_revoked: 2, oauth_revoked: 1 }),
      );
    return Promise.resolve(
      json({ ok: true, users: [], groups: [], network_profiles: [], desktop_targets: [] }),
    );
  };
  const refs: RefsAdmin = {
    user: ref({ id: 1, username: "root", role: "admin", is_admin: 1 }),
    isAdminView: ref(true),
  };
  const ctx: CtxAdmin = {
    showToast: (message: string, type?: string) => {
      toasts.push(message);
      genres.push(type);
    },
    openConfirm: (title: string) => {
      confirmations.push(title);
      return Promise.resolve(opts.confirme ?? false);
    },
    openChoice: () => Promise.resolve("save"),
    ...(opts.typed === false
      ? {}
      : {
          openTypedConfirm: (_t: string, _x: string, word: string) => {
            mots.push(word);
            return Promise.resolve(true);
          },
        }),
    nextTick: () => Vue.nextTick(),
    loadPublicConfig: () => undefined,
    systemAlert: ref(""),
  };
  const A = setupAdmin(Vue, refs, ctx, new HttpClient(new SessionManager(), fetchFaux));
  A.usersList.value = [
    account(1, "root", { is_admin: 1, group_ids: [], group_names: "" }),
    account(2, "alice", { group_ids: [10], group_names: "dev", sandbox_used_mb: 90, sandbox_quota_mb: 100 }),
    account(3, "bob", { llm_effective_engine_keys: ["a", "b"] }),
    account(4, "carole", { group_ids: [10, 11], group_names: "dev, design" }),
  ];
  A.groupsList.value = opts.groupes ?? [];
  A.admLlmAccessOptions.value = [...(opts.moteurs ?? [])];
  return { A, appels, mots, refs, toasts, genres, confirmations };
}

function montePage(A: ReturnType<typeof mount>["A"]): HTMLElement {
  A.adminTab.value = "accounts";
  const domaine = proxyRefs({ ...A, user: { id: 1, username: "root" } }) as unknown as AdminDomain;
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp({ render: () => h(AccountsPage) });
  app.provide(ADMIN_KEY, domaine);
  app.mount(host);
  return host;
}

const names = (A: ReturnType<typeof mount>["A"]) => A.filteredSortedUsers.value.map((u) => u.username);

describe("tri et filtres", () => {
  it("trie chaque colonne, dans les deux sens", () => {
    const { A } = mount();
    A.toggleUsersSort("sandbox");
    expect(names(A)[3]).toBe("alice");
    A.toggleUsersSort("sandbox");
    expect(names(A)[0]).toBe("alice");
    A.toggleUsersSort("servers");
    expect(names(A).slice(0, 2)).toEqual(["alice", "carole"]);
    A.toggleUsersSort("role");
    expect(names(A)[0]).toBe("root");
    A.toggleUsersSort("group_names");
    expect(names(A).slice(0, 2)).toEqual(["root", "bob"]);
  });

  it("puces Admins et Sans groupe, combinables avec la recherche", () => {
    const { A } = mount();
    A.toggleUsersFilter("admin");
    expect(names(A)).toEqual(["root"]);
    A.toggleUsersFilter("admin");
    A.toggleUsersFilter("sans-groupe");
    expect(names(A)).toEqual(["root", "bob"]);
    A.usersSearch.value = "bo";
    expect(names(A)).toEqual(["bob"]);
  });
});

describe("sélection et actions groupées", () => {
  it("sélectionne la page, puis la vide ; la sélection suit la liste", () => {
    const { A } = mount();
    A.toggleAllChosen();
    expect(A.selectedAccounts.value).toHaveLength(4);
    A.toggleAllChosen();
    expect(A.selectedAccounts.value).toEqual([]);
    A.toggleChosenAccount(3);
    A.usersList.value = A.usersList.value.filter((u) => u.id !== 3);
    return nextTick().then(() => expect(A.selectedAccounts.value).toEqual([]));
  });

  it("ajout à un groupe : un PUT par compte, ses autres groupes gardés, déjà membres ignorés", async () => {
    const { A, appels } = mount();
    for (const id of [2, 3, 4]) A.toggleChosenAccount(id);
    await A.addSelectionToGroup(10);
    const puts = appels.filter((a) => a.methode === "PUT");
    expect(puts.map((p) => p.url)).toEqual(["/api/admin/users/3/groups"]);
    expect(puts[0]?.corps).toEqual({ group_ids: [10] });
  });

  it("réinitialisation : jamais un même mot de passe pour plusieurs comptes", async () => {
    const { A, appels } = mount();
    for (const id of [2, 3]) A.toggleChosenAccount(id);
    A.resetSelection();
    expect(A.resetLabel.value).toBe("");
    A.newPasswordInput.value = "Temporaire-1";
    await A.confirmReset();
    expect(appels.filter((a) => a.url === "/api/admin/reset-password")).toEqual([]);
  });

  it("réinitialisation : un seul compte sélectionné, le vôtre exclu", async () => {
    const { A, appels } = mount();
    for (const id of [1, 2]) A.toggleChosenAccount(id);
    A.resetSelection();
    expect(A.resetLabel.value).toBe(A.usersList.value.find((u) => u.id === 2)?.username);
    A.newPasswordInput.value = "Temporaire-1";
    await A.confirmReset();
    expect(appels.filter((a) => a.url === "/api/admin/reset-password").map((a) => a.corps)).toEqual([
      { target_id: 2, new_password: "Temporaire-1" },
    ]);
  });

  it("suppression : saisie du mot SUPPRIMER, puis seulement si la seconde question le dit, les sandboxes", async () => {
    const { A, appels, mots } = mount();
    for (const id of [1, 3]) A.toggleChosenAccount(id);
    await A.deleteSelection();
    expect(mots).toEqual(["SUPPRIMER"]);
    const dels = appels.filter((a) => a.methode === "DELETE");
    expect(dels.map((d) => d.url)).toEqual(["/api/admin/users/3"]);
  });

  it("suppression refusée : rien n'est envoyé", async () => {
    const { A, appels } = mount({ typed: false });
    A.toggleChosenAccount(3);
    await A.deleteSelection();
    expect(appels.filter((a) => a.methode === "DELETE")).toEqual([]);
  });
});

describe("suppression d'un compte", () => {
  it("demande la saisie du mot SUPPRIMER puis supprime", async () => {
    const { A, appels, mots } = mount();
    await A.deleteUser(account(3, "bob"));
    expect(mots).toEqual(["SUPPRIMER"]);
    expect(appels.filter((a) => a.methode === "DELETE")).toHaveLength(1);
  });

  it("sans saisie confirmée, aucune suppression", async () => {
    const { A, appels } = mount({ typed: false });
    await A.deleteUser(account(3, "bob"));
    expect(appels.filter((a) => a.methode === "DELETE")).toEqual([]);
  });
});

describe("tableau", () => {
  it("colonnes triables, cases, barre d'actions groupées", async () => {
    const { A } = mount();
    A.adminTab.value = "accounts";
    const domaine = proxyRefs({ ...A, user: { id: 1, username: "root" } }) as unknown as AdminDomain;
    const host = document.createElement("div");
    document.body.appendChild(host);
    app = createApp({ render: () => h(AccountsPage) });
    app.provide(ADMIN_KEY, domaine);
    app.mount(host);
    await nextTick();
    expect(host.querySelectorAll("[data-tri]")).toHaveLength(7);
    expect(host.querySelector("[data-actions-groupees]")).toBeNull();
    host.querySelectorAll<HTMLInputElement>("[data-compte-choisi]")[1]?.click();
    await nextTick();
    expect(host.querySelector("[data-actions-groupees]")?.textContent).toContain("1 sélectionné(s)");
    host.querySelector<HTMLElement>('[data-filtre="admin"]')?.click();
    await nextTick();
    expect(host.querySelectorAll("[data-compte-choisi]")).toHaveLength(1);
    expect(host.querySelector(".adm-pill--warn")).toBeNull();
    host.querySelector<HTMLElement>('[data-tri="username"]')?.click();
    await nextTick();
    expect(host.querySelector("th[aria-sort='ascending']")?.textContent).toContain("Compte");
  });
});

describe("désactivation d'un compte", () => {
  const desactive = (id: number, per: string): CompteConsole =>
    account(id, id === 3 ? "bob" : "carole", { suspended_at: 1_700_000_000, suspended_by: per });

  it("l'infobulle nomme l'administrateur seulement quand c'est lui qui a désactivé", () => {
    const { A } = mount();
    expect(A.deactivationTitle(desactive(3, "admin"))).toContain("par un administrateur");
    expect(A.deactivationTitle(desactive(3, "cli"))).not.toContain("par un administrateur");
  });

  it("sans confirmation, aucun appel au serveur", async () => {
    const { A, appels, confirmations } = mount();
    await A.changeDeactivation(account(3, "bob"), true);
    expect(confirmations).toEqual(["Désactiver bob ?"]);
    expect(appels.filter((a) => a.url.includes("/suspend"))).toEqual([]);
  });

  it("après confirmation : désactivation puis rechargement de la liste", async () => {
    const { A, appels, toasts } = mount({ confirme: true });
    await A.changeDeactivation(account(3, "bob"), true);
    const sending = appels.filter((a) => a.methode === "POST");
    expect(sending.map((a) => a.url)).toEqual(["/api/admin/users/3/suspend"]);
    expect(appels.some((a) => a.url === "/api/admin/users-with-groups")).toBe(true);
    expect(toasts).toEqual(["bob : compte désactivé"]);
  });

  it("propagation confirmée : message de succès", async () => {
    const { A, toasts, genres } = mount({ confirme: true, propage: true });
    await A.changeDeactivation(account(3, "bob"), true);
    expect(toasts).toEqual(["bob : compte désactivé"]);
    expect(genres).toEqual([undefined]);
  });

  it("propagation non reçue : avertissement sur les tâches en cours", async () => {
    const { A, appels, toasts, genres } = mount({ confirme: true, propage: false });
    await A.changeDeactivation(account(3, "bob"), true);
    expect(toasts).toEqual([
      "bob : compte désactivé ; ses tâches en cours s'arrêteront à leur prochaine étape.",
    ]);
    expect(genres).toEqual(["warning"]);
    expect(appels.some((a) => a.url === "/api/admin/users-with-groups")).toBe(true);
  });

  it("réactivation après confirmation simple", async () => {
    const { A, appels, confirmations } = mount({ confirme: true });
    await A.changeDeactivation(desactive(3, "admin"), false);
    expect(confirmations).toEqual(["Réactiver bob ?"]);
    expect(appels.filter((a) => a.methode === "POST").map((a) => a.url)).toEqual([
      "/api/admin/users/3/unsuspend",
    ]);
  });

  it("un refus du serveur (409) affiche son message", async () => {
    const detail = "Impossible de suspendre le dernier administrateur actif.";
    const { A, toasts } = mount({
      confirme: true,
      refus: { "/suspend": { statut: 409, detail } },
    });
    await A.changeDeactivation(account(1, "root", { is_admin: 1 }), true);
    expect(toasts).toEqual([detail]);
  });

  it("pastille « Désactivé » seulement sur un compte désactivé", async () => {
    const { A } = mount();
    A.usersList.value = A.usersList.value.map((u) => (u.id === 3 ? desactive(3, "admin") : u));
    const host = montePage(A);
    await vider();
    const badges = host.querySelectorAll("[data-compte-desactive]");
    expect(badges).toHaveLength(1);
    expect(badges[0]?.textContent).toContain("Désactivé");
    expect(badges[0]?.getAttribute("title")).toContain("par un administrateur");
  });

  it("le bouton change selon l'état du compte, et aucun sur son propre compte", async () => {
    const { A } = mount();
    A.usersList.value = A.usersList.value.map((u) => (u.id === 3 ? desactive(3, "admin") : u));
    const host = montePage(A);
    A.toggleUserEdit(account(1, "root", { is_admin: 1 }));
    await vider();
    expect(host.querySelector("[data-desactivation]")).toBeNull();
    A.toggleUserEdit(account(4, "carole"));
    await vider();
    expect(host.querySelector("[data-desactiver]")).not.toBeNull();
    expect(host.querySelector("[data-reactiver]")).toBeNull();
    A.toggleUserEdit(account(3, "bob"));
    await vider();
    expect(host.querySelector("[data-reactiver]")).not.toBeNull();
    expect(host.querySelector("[data-desactiver]")).toBeNull();
  });

  it("le clic ne part qu'après confirmation", async () => {
    const { A, appels } = mount({ confirme: false });
    const host = montePage(A);
    A.toggleUserEdit(account(4, "carole"));
    await vider();
    host.querySelector<HTMLElement>("[data-desactiver]")?.click();
    await vider();
    expect(appels.filter((a) => a.url.includes("/suspend"))).toEqual([]);
  });
});

type Domaine = ReturnType<typeof mount>["A"];

/** Ouvre l'éditeur du compte et rend sa saisie, modifiable comme le fait l'interface. */
function open(A: Domaine, u: CompteConsole) {
  A.toggleUserEdit(u);
  const ed = A.userEdit.value;
  if (!ed) throw new Error("éditeur de compte fermé");
  return ed;
}
const servers = (A: Domaine) => A.userEditResult.value?.servers.map((s) => [s.label, s.ok, s.via] as const);
const models = (A: Domaine) => {
  const m = A.userEditResult.value?.models;
  return m && ([m.ok, m.via] as const);
};

describe("origine de l'accès dans la table", () => {
  const rule = (id: number, extra: Partial<CompteConsole>): CompteConsole => account(id, "u" + id, extra);

  it("compte administrateur : Admin, quels que soient ses groupes", () => {
    const { A } = mount({ groupes: GROUPS });
    const u = rule(1, {
      is_admin: 1,
      group_ids: [10, 12],
      llm_engine_source: "admin",
      llm_manage_source: "admin",
    });
    expect(A.admLlmAccessServersVia(u)).toBe("Admin");
    expect(A.admLlmAccessManageVia(u)).toBe("Admin");
  });

  it("règle propre : Compte, sans citer les groupes", () => {
    const { A } = mount({ groupes: GROUPS });
    const u = rule(3, { group_ids: [10, 11], llm_engine_source: "user", llm_manage_source: "user" });
    expect(A.admLlmAccessServersVia(u)).toBe("Compte");
    expect(A.admLlmAccessManageVia(u)).toBe("Compte");
  });

  it("sans règle ni groupe réglant : Défaut", () => {
    const { A } = mount({ groupes: GROUPS });
    const u = rule(3, { group_ids: [14], llm_engine_source: "default", llm_manage_source: "default" });
    expect(A.admLlmAccessServersVia(u)).toBe("Défaut");
    expect(A.admLlmAccessManageVia(u)).toBe("Défaut");
  });

  it("source illisible : Illisible", () => {
    const { A } = mount({ groupes: GROUPS });
    const u = rule(3, { llm_engine_source: "unreadable", llm_manage_source: "unreadable" });
    expect(A.admLlmAccessServersVia(u)).toBe("Illisible");
    expect(A.admLlmAccessManageVia(u)).toBe("Illisible");
  });

  it("serveurs via deux groupes : seuls ceux qui ont une règle de serveurs sont cités, dans l'ordre du compte", () => {
    const { A } = mount({ groupes: GROUPS });
    const u = rule(3, { group_ids: [10, 12, 11], llm_engine_source: "groups" });
    expect(A.admLlmAccessServersVia(u)).toBe("via Dev, Data");
  });

  it("modèles via les groupes : seuls ceux qui donnent la valeur retenue sont cités", () => {
    const { A } = mount({ groupes: GROUPS });
    const no = rule(3, {
      group_ids: [10, 11, 15],
      llm_manage_source: "groups",
      llm_effective_can_manage_models: false,
    });
    expect(A.admLlmAccessManageVia(no)).toBe("via Dev, Veille");
    const yes = rule(4, {
      group_ids: [10, 11, 12],
      llm_manage_source: "groups",
      llm_effective_can_manage_models: true,
    });
    expect(A.admLlmAccessManageVia(yes)).toBe("via Ops");
  });

  it("groupes inconnus de la liste : le mot « Groupes », sans nom inventé", () => {
    const { A } = mount({ groupes: GROUPS });
    const u = rule(3, { group_ids: [99], llm_engine_source: "groups", llm_manage_source: "groups" });
    expect(A.admLlmAccessServersVia(u)).toBe("Groupes");
    expect(A.admLlmAccessManageVia(u)).toBe("Groupes");
  });
});

describe("résultat en direct de l'éditeur de compte", () => {
  it("deux groupes : l'union des serveurs, avec le nom de chaque groupe qui ouvre chacun", () => {
    const { A } = mount({ moteurs: ENGINES, groupes: GROUPS });
    open(A, account(5, "dana", { group_ids: [10, 11] }));
    expect(servers(A)).toEqual([
      ["Alpha", true, "via Dev, Data"],
      ["Beta", true, "via Data"],
      ["Gamma", false, ""],
    ]);
  });

  it("un groupe à « Tous » ouvre tout, et se cite avec les autres", () => {
    const { A } = mount({ moteurs: ENGINES, groupes: GROUPS });
    open(A, account(5, "dana", { group_ids: [10, 13] }));
    expect(servers(A)).toEqual([
      ["Alpha", true, "via Dev, Tous"],
      ["Beta", true, "via Tous"],
      ["Gamma", true, "via Tous"],
    ]);
  });

  it("un groupe à liste vide n'ouvre rien", () => {
    const { A } = mount({ moteurs: ENGINES, groupes: GROUPS });
    open(A, account(5, "dana", { group_ids: [16] }));
    expect(servers(A)?.map((s) => s[1])).toEqual([false, false, false]);
  });

  it("règle propre en mode Liste : elle remplace les groupes, l'origine devient Compte", () => {
    const { A } = mount({ moteurs: ENGINES, groupes: GROUPS });
    const ed = open(A, account(5, "dana", { group_ids: [10, 11] }));
    ed.engineMode = "list";
    ed.engineKeys = ["c"];
    expect(servers(A)).toEqual([
      ["Alpha", false, ""],
      ["Beta", false, ""],
      ["Gamma", true, "Compte"],
    ]);
  });

  it("règle propre en mode Tous : tout est ouvert, origine Compte", () => {
    const { A } = mount({ moteurs: ENGINES, groupes: GROUPS });
    const ed = open(A, account(5, "dana", { group_ids: [10] }));
    ed.engineMode = "all";
    expect(servers(A)?.map((s) => [s[1], s[2]])).toEqual([
      [true, "Compte"],
      [true, "Compte"],
      [true, "Compte"],
    ]);
  });

  it("rôle passé à Administrateur dans la saisie : tout est ouvert, origine Admin", () => {
    const { A } = mount({ moteurs: ENGINES, groupes: GROUPS });
    const ed = open(A, account(5, "dana", { group_ids: [15] }));
    ed.engineMode = "list";
    ed.engineKeys = [];
    ed.manage = "deny";
    ed.role = "admin";
    expect(servers(A)?.map((s) => [s[1], s[2]])).toEqual([
      [true, "Admin"],
      [true, "Admin"],
      [true, "Admin"],
    ]);
    expect(models(A)).toEqual([true, "Admin"]);
  });

  it("sans règle ni groupe : tout est ouvert, origine Défaut", () => {
    const { A } = mount({ moteurs: ENGINES, groupes: GROUPS });
    open(A, account(5, "dana", { group_ids: [14] }));
    expect(servers(A)?.map((s) => [s[1], s[2]])).toEqual([
      [true, "Défaut"],
      [true, "Défaut"],
      [true, "Défaut"],
    ]);
    expect(models(A)).toEqual([true, "Défaut"]);
  });

  it("modèles : un groupe à Oui suffit, et seuls les groupes à Oui sont cités", () => {
    const { A } = mount({ moteurs: ENGINES, groupes: GROUPS });
    open(A, account(5, "dana", { group_ids: [10, 12, 15] }));
    expect(models(A)).toEqual([true, "via Ops"]);
  });

  it("modèles : Non seulement quand les groupes qui règlent disent tous Non", () => {
    const { A } = mount({ moteurs: ENGINES, groupes: GROUPS });
    open(A, account(5, "dana", { group_ids: [10, 11, 15] }));
    expect(models(A)).toEqual([false, "via Dev, Veille"]);
  });

  it("modèles : la règle propre du compte passe avant les groupes", () => {
    const { A } = mount({ moteurs: ENGINES, groupes: GROUPS });
    const ed = open(A, account(5, "dana", { group_ids: [12] }));
    ed.manage = "deny";
    expect(models(A)).toEqual([false, "Compte"]);
    ed.manage = "allow";
    expect(models(A)).toEqual([true, "Compte"]);
    ed.manage = "inherit";
    expect(models(A)).toEqual([true, "via Ops"]);
  });

  it("le résultat suit la saisie non enregistrée, sans aucun appel au serveur", async () => {
    const { A, appels } = mount({ moteurs: ENGINES, groupes: GROUPS });
    const ed = open(A, account(5, "dana", { group_ids: [10] }));
    await vider();
    const before = appels.length;
    expect(servers(A)?.map((s) => s[1])).toEqual([true, false, false]);
    ed.groups = [10, 15];
    await nextTick();
    expect(servers(A)?.map((s) => s[1])).toEqual([true, false, true]);
    expect(models(A)).toEqual([false, "via Dev, Veille"]);
    ed.groups = [];
    await nextTick();
    expect(servers(A)?.map((s) => [s[1], s[2]])).toEqual([
      [true, "Défaut"],
      [true, "Défaut"],
      [true, "Défaut"],
    ]);
    expect(appels).toHaveLength(before);
    expect(A.userEditDirty.value).toBe(true);
  });

  it("aucun résultat quand l'éditeur est fermé", () => {
    const { A } = mount({ moteurs: ENGINES, groupes: GROUPS });
    expect(A.userEditResult.value).toBeNull();
  });
});

describe("filtres des éditeurs", () => {
  it("les groupes se filtrent par nom, sans tenir compte de la casse", () => {
    const { A } = mount({ moteurs: ENGINES, groupes: GROUPS });
    open(A, account(5, "dana"));
    expect(A.userEditGroups.value).toHaveLength(GROUPS.length);
    A.userEditGroupFilter.value = "DA";
    expect(A.userEditGroups.value.map((g) => g.name)).toEqual(["Data"]);
    A.userEditGroupFilter.value = "  vEILLE ";
    expect(A.userEditGroups.value.map((g) => g.name)).toEqual(["Veille"]);
    A.userEditGroupFilter.value = "zzz";
    expect(A.userEditGroups.value).toEqual([]);
  });

  it("le filtre des groupes est vidé à chaque ouverture d'un éditeur de compte", () => {
    const { A } = mount({ moteurs: ENGINES, groupes: GROUPS });
    open(A, account(5, "dana"));
    A.userEditGroupFilter.value = "dev";
    open(A, account(6, "eli"));
    expect(A.userEditGroupFilter.value).toBe("");
  });

  it("les comptes d'un groupe se filtrent par nom, sans tenir compte de la casse", () => {
    const { A } = mount({ groupes: GROUPS });
    A.usersList.value = [...A.usersList.value, account(5, "Alain")];
    A.toggleGroupEdit(null);
    expect(A.groupEditAccounts.value.map((u) => u.username)).toEqual([
      "root",
      "alice",
      "bob",
      "carole",
      "Alain",
    ]);
    A.groupEditFilter.value = "AL";
    expect(A.groupEditAccounts.value.map((u) => u.username)).toEqual(["alice", "Alain"]);
    A.groupEditFilter.value = " o";
    expect(A.groupEditAccounts.value.map((u) => u.username)).toEqual(["root", "bob", "carole"]);
    A.groupEditFilter.value = "zzz";
    expect(A.groupEditAccounts.value).toEqual([]);
  });

  it("le filtre des comptes est vidé à chaque ouverture d'un éditeur de groupe", () => {
    const { A } = mount({ groupes: GROUPS });
    A.toggleGroupEdit(null);
    A.groupEditFilter.value = "bo";
    A.toggleGroupEdit(GROUPS[0] ?? null);
    expect(A.groupEditFilter.value).toBe("");
  });
});

describe("règle d'un groupe en quelques mots", () => {
  it.each([
    [null, null, "Sans règle"],
    [["*"], null, "Tous les serveurs"],
    [[], null, "Aucun serveur"],
    [["a"], null, "1 serveur"],
    [["a", "b"], null, "2 serveurs"],
    [["a", "b"], false, "2 serveurs · modèles non"],
    [["*", "a"], true, "Tous les serveurs · modèles oui"],
    [null, true, "modèles oui"],
    [null, false, "modèles non"],
  ] as const)("serveurs %j, modèles %j : « %s »", (keys, management, expected) => {
    const { A } = mount();
    expect(A.groupRule(group(1, "g", keys === null ? null : [...keys], management))).toBe(expected);
  });
});

describe("éditeur de compte à l'écran", () => {
  const text = (el: Element | null | undefined): string =>
    (el?.textContent ?? "").replace(/\s+/gu, " ").trim();
  const buttons = (host: HTMLElement, zone: string): string[] =>
    [...host.querySelectorAll(`${zone} [role="group"] button`)].map((b) => text(b));
  const rows = (host: HTMLElement): string[][] =>
    [...host.querySelectorAll("ul[data-resultat-acces] li")].map((li) => [
      text(li.querySelector("span")),
      text(li.querySelector(".adm-resultat__via")),
    ]);

  it("la table donne l'origine sous chaque valeur", async () => {
    const { A } = mount({ moteurs: ENGINES, groupes: GROUPS });
    A.usersList.value = [
      account(1, "root", { is_admin: 1, llm_engine_source: "admin", llm_manage_source: "admin" }),
      account(2, "alice", { llm_engine_source: "default", llm_manage_source: "default" }),
      account(3, "bob", { llm_engine_source: "user", llm_manage_source: "user" }),
      account(4, "carole", {
        group_ids: [10, 11, 12],
        llm_engine_source: "groups",
        llm_manage_source: "groups",
        llm_effective_can_manage_models: true,
      }),
    ];
    const host = montePage(A);
    await vider();
    const origines = (name: string): string[] => {
      const row = host.querySelector(`[aria-label="Sélectionner ${name}"]`)?.closest("tr");
      return ["td[data-llm-servers]", "td[data-llm-manage]"].map((td) =>
        text(row?.querySelector(`${td} [data-origine]`)),
      );
    };
    expect(origines("root")).toEqual(["Admin", "Admin"]);
    expect(origines("alice")).toEqual(["Défaut", "Défaut"]);
    expect(origines("bob")).toEqual(["Compte", "Compte"]);
    expect(origines("carole")).toEqual(["via Dev, Data", "via Ops"]);
  });

  it("le résultat a une ligne par serveur et une ligne Modèles ; les segments portent les mots Groupes, Tous, Liste", async () => {
    const { A } = mount({ moteurs: ENGINES, groupes: GROUPS });
    const dana = account(5, "dana", { group_ids: [10, 11] });
    A.usersList.value = [...A.usersList.value, dana];
    const host = montePage(A);
    A.toggleUserEdit(dana);
    await vider();
    expect(rows(host)).toEqual([
      ["Alpha : ouvert", "via Dev, Data"],
      ["Beta : ouvert", "via Data"],
      ["Gamma : fermé", "—"],
      ["Modèles : interdit", "via Dev"],
    ]);
    expect(buttons(host, "[data-llm-access-servers]")).toEqual(["Groupes", "Tous", "Liste"]);
    expect(buttons(host, "[data-llm-access-manage]")).toEqual(["Groupes", "Oui", "Non"]);
  });

  it("choisir Liste puis cocher un serveur met le résultat à jour, sans appel d'enregistrement", async () => {
    const { A, appels } = mount({ moteurs: ENGINES, groupes: GROUPS });
    const dana = account(5, "dana", { group_ids: [10, 11] });
    A.usersList.value = [...A.usersList.value, dana];
    const host = montePage(A);
    A.toggleUserEdit(dana);
    await vider();
    expect(host.querySelector("[data-llm-access-list]")).toBeNull();
    [...host.querySelectorAll<HTMLElement>("[data-llm-access-servers] button")]
      .find((b) => text(b) === "Liste")
      ?.click();
    await vider();
    const cases = host.querySelectorAll<HTMLInputElement>("[data-llm-access-list] input");
    expect(cases).toHaveLength(3);
    cases[2]?.click();
    await vider();
    expect(rows(host).slice(0, 3)).toEqual([
      ["Alpha : fermé", "—"],
      ["Beta : fermé", "—"],
      ["Gamma : ouvert", "Compte"],
    ]);
    expect(appels.filter((a) => a.methode !== "GET")).toEqual([]);
  });

  it("cocher un groupe dans la liste change le résultat et le filtre réduit la liste", async () => {
    const { A } = mount({ moteurs: ENGINES, groupes: GROUPS });
    const dana = account(5, "dana");
    A.usersList.value = [...A.usersList.value, dana];
    const host = montePage(A);
    A.toggleUserEdit(dana);
    await vider();
    expect(rows(host)[0]).toEqual(["Alpha : ouvert", "Défaut"]);
    const filter = host.querySelector<HTMLInputElement>('input[aria-label="Filtrer les groupes"]');
    if (!filter) throw new Error("filtre absent");
    filter.value = "veil";
    filter.dispatchEvent(new Event("input", { bubbles: true }));
    await vider();
    const cases = host.querySelectorAll<HTMLInputElement>("[data-user-groupes] input");
    expect(cases).toHaveLength(1);
    cases[0]?.click();
    await vider();
    expect(rows(host)).toEqual([
      ["Alpha : fermé", "—"],
      ["Beta : fermé", "—"],
      ["Gamma : ouvert", "via Veille"],
      ["Modèles : interdit", "via Veille"],
    ]);
  });
});
