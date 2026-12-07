// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/comptes.test.ts — console › Comptes : tri par colonne, filtres, sélection, actions groupées (groupe, mot de passe, suppression par saisie du mot), origine de l'accès (table, résultat en direct de l'éditeur de compte). */
import type { CompteConsole } from "@elpis/contracts";
import * as Vue from "vue";
import { createApp, h, nextTick, proxyRefs, ref } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import PageComptes from "../../src/components/admin/PageComptes.vue";
import { setupAdmin } from "../../src/features/admin/console";
import { CLE_ADMIN } from "../../src/features/admin/domaine";
import type { DomaineAdmin } from "../../src/features/admin/domaine";
import type { GroupeAffiche } from "../../src/features/admin/etat";
import type { CtxAdmin, RefsAdmin } from "../../src/features/admin/types";
import { GestionnaireSession } from "../../src/features/auth/session";
import { ClientHttp } from "../../src/platform/http/client";
import { json, vider } from "../aides";

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

const compte = (id: number, nom: string, extra: Partial<CompteConsole> = {}): CompteConsole =>
  ({
    id,
    username: nom,
    is_admin: 0,
    group_ids: [],
    group_names: "",
    sandbox_used_mb: 0,
    sandbox_quota_mb: 0,
    llm_effective_engine_keys: [],
    llm_effective_can_manage_models: true,
    ...extra,
  }) as unknown as CompteConsole;

const MOTEURS = [
  { key: "a", label: "Alpha", kind: "local", provider_type: "llama", enabled: true },
  { key: "b", label: "Beta", kind: "local", provider_type: "llama", enabled: true },
  { key: "c", label: "Gamma", kind: "cloud", provider_type: "openai", enabled: true },
];
const groupe = (
  id: number,
  name: string,
  llm_engine_keys: string[] | null,
  llm_can_manage_models: boolean | null,
): GroupeAffiche => ({
  id,
  name,
  description: null,
  member_count: 0,
  llm_engine_keys,
  llm_can_manage_models,
});
/** Dev et Veille disent Non aux modèles ; Ops dit Oui ; Tous ouvre tout ; Libre et Data ne règlent pas les modèles. */
const GROUPES = [
  groupe(10, "Dev", ["a"], false),
  groupe(11, "Data", ["a", "b"], null),
  groupe(12, "Ops", null, true),
  groupe(13, "Tous", ["*"], null),
  groupe(14, "Libre", null, null),
  groupe(15, "Veille", ["c"], false),
  groupe(16, "Vide", [], null),
];

function monter(
  opts: {
    typed?: boolean;
    confirme?: boolean;
    propage?: boolean;
    refus?: Record<string, { statut: number; detail: string }>;
    moteurs?: typeof MOTEURS;
    groupes?: GroupeAffiche[];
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
    const refus = Object.entries(opts.refus ?? {}).find(([suffixe]) => url.endsWith(suffixe))?.[1];
    if (refus) return Promise.resolve(json({ detail: refus.detail }, refus.statut));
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
    openConfirm: (titre: string) => {
      confirmations.push(titre);
      return Promise.resolve(opts.confirme ?? false);
    },
    openChoice: () => Promise.resolve("save"),
    ...(opts.typed === false
      ? {}
      : {
          openTypedConfirm: (_t: string, _x: string, mot: string) => {
            mots.push(mot);
            return Promise.resolve(true);
          },
        }),
    nextTick: () => Vue.nextTick(),
    loadPublicConfig: () => undefined,
    systemAlert: ref(""),
  };
  const A = setupAdmin(Vue, refs, ctx, new ClientHttp(new GestionnaireSession(), fetchFaux));
  A.usersList.value = [
    compte(1, "root", { is_admin: 1, group_ids: [], group_names: "" }),
    compte(2, "alice", { group_ids: [10], group_names: "dev", sandbox_used_mb: 90, sandbox_quota_mb: 100 }),
    compte(3, "bob", { llm_effective_engine_keys: ["a", "b"] }),
    compte(4, "carole", { group_ids: [10, 11], group_names: "dev, design" }),
  ];
  A.groupsList.value = opts.groupes ?? [];
  A.admLlmAccessOptions.value = [...(opts.moteurs ?? [])];
  return { A, appels, mots, refs, toasts, genres, confirmations };
}

function montePage(A: ReturnType<typeof monter>["A"]): HTMLElement {
  A.adminTab.value = "accounts";
  const domaine = proxyRefs({ ...A, user: { id: 1, username: "root" } }) as unknown as DomaineAdmin;
  const hote = document.createElement("div");
  document.body.appendChild(hote);
  app = createApp({ render: () => h(PageComptes) });
  app.provide(CLE_ADMIN, domaine);
  app.mount(hote);
  return hote;
}

const noms = (A: ReturnType<typeof monter>["A"]) => A.filteredSortedUsers.value.map((u) => u.username);

describe("tri et filtres", () => {
  it("trie chaque colonne, dans les deux sens", () => {
    const { A } = monter();
    A.toggleUsersSort("sandbox");
    expect(noms(A)[3]).toBe("alice");
    A.toggleUsersSort("sandbox");
    expect(noms(A)[0]).toBe("alice");
    A.toggleUsersSort("servers");
    expect(noms(A).slice(0, 2)).toEqual(["alice", "carole"]);
    A.toggleUsersSort("role");
    expect(noms(A)[0]).toBe("root");
    A.toggleUsersSort("group_names");
    expect(noms(A).slice(0, 2)).toEqual(["root", "bob"]);
  });

  it("puces Admins et Sans groupe, combinables avec la recherche", () => {
    const { A } = monter();
    A.toggleUsersFilter("admin");
    expect(noms(A)).toEqual(["root"]);
    A.toggleUsersFilter("admin");
    A.toggleUsersFilter("sans-groupe");
    expect(noms(A)).toEqual(["root", "bob"]);
    A.usersSearch.value = "bo";
    expect(noms(A)).toEqual(["bob"]);
  });
});

describe("sélection et actions groupées", () => {
  it("sélectionne la page, puis la vide ; la sélection suit la liste", () => {
    const { A } = monter();
    A.toggleToutesChoisies();
    expect(A.comptesSelection.value).toHaveLength(4);
    A.toggleToutesChoisies();
    expect(A.comptesSelection.value).toEqual([]);
    A.toggleCompteChoisi(3);
    A.usersList.value = A.usersList.value.filter((u) => u.id !== 3);
    return nextTick().then(() => expect(A.comptesSelection.value).toEqual([]));
  });

  it("ajout à un groupe : un PUT par compte, ses autres groupes gardés, déjà membres ignorés", async () => {
    const { A, appels } = monter();
    for (const id of [2, 3, 4]) A.toggleCompteChoisi(id);
    await A.ajouterSelectionAuGroupe(10);
    const puts = appels.filter((a) => a.methode === "PUT");
    expect(puts.map((p) => p.url)).toEqual(["/api/admin/users/3/groups"]);
    expect(puts[0]?.corps).toEqual({ group_ids: [10] });
  });

  it("réinitialisation : jamais un même mot de passe pour plusieurs comptes", async () => {
    const { A, appels } = monter();
    for (const id of [2, 3]) A.toggleCompteChoisi(id);
    A.reinitialiserSelection();
    expect(A.resetLibelle.value).toBe("");
    A.newPasswordInput.value = "Temporaire-1";
    await A.confirmReset();
    expect(appels.filter((a) => a.url === "/api/admin/reset-password")).toEqual([]);
  });

  it("réinitialisation : un seul compte sélectionné, le vôtre exclu", async () => {
    const { A, appels } = monter();
    for (const id of [1, 2]) A.toggleCompteChoisi(id);
    A.reinitialiserSelection();
    expect(A.resetLibelle.value).toBe(A.usersList.value.find((u) => u.id === 2)?.username);
    A.newPasswordInput.value = "Temporaire-1";
    await A.confirmReset();
    expect(appels.filter((a) => a.url === "/api/admin/reset-password").map((a) => a.corps)).toEqual([
      { target_id: 2, new_password: "Temporaire-1" },
    ]);
  });

  it("suppression : saisie du mot SUPPRIMER, puis seulement si la seconde question le dit, les sandboxes", async () => {
    const { A, appels, mots } = monter();
    for (const id of [1, 3]) A.toggleCompteChoisi(id);
    await A.supprimerSelection();
    expect(mots).toEqual(["SUPPRIMER"]);
    const dels = appels.filter((a) => a.methode === "DELETE");
    expect(dels.map((d) => d.url)).toEqual(["/api/admin/users/3"]);
  });

  it("suppression refusée : rien n'est envoyé", async () => {
    const { A, appels } = monter({ typed: false });
    A.toggleCompteChoisi(3);
    await A.supprimerSelection();
    expect(appels.filter((a) => a.methode === "DELETE")).toEqual([]);
  });
});

describe("suppression d'un compte", () => {
  it("demande la saisie du mot SUPPRIMER puis supprime", async () => {
    const { A, appels, mots } = monter();
    await A.deleteUser(compte(3, "bob"));
    expect(mots).toEqual(["SUPPRIMER"]);
    expect(appels.filter((a) => a.methode === "DELETE")).toHaveLength(1);
  });

  it("sans saisie confirmée, aucune suppression", async () => {
    const { A, appels } = monter({ typed: false });
    await A.deleteUser(compte(3, "bob"));
    expect(appels.filter((a) => a.methode === "DELETE")).toEqual([]);
  });
});

describe("tableau", () => {
  it("colonnes triables, cases, barre d'actions groupées", async () => {
    const { A } = monter();
    A.adminTab.value = "accounts";
    const domaine = proxyRefs({ ...A, user: { id: 1, username: "root" } }) as unknown as DomaineAdmin;
    const hote = document.createElement("div");
    document.body.appendChild(hote);
    app = createApp({ render: () => h(PageComptes) });
    app.provide(CLE_ADMIN, domaine);
    app.mount(hote);
    await nextTick();
    expect(hote.querySelectorAll("[data-tri]")).toHaveLength(7);
    expect(hote.querySelector("[data-actions-groupees]")).toBeNull();
    hote.querySelectorAll<HTMLInputElement>("[data-compte-choisi]")[1]?.click();
    await nextTick();
    expect(hote.querySelector("[data-actions-groupees]")?.textContent).toContain("1 sélectionné(s)");
    hote.querySelector<HTMLElement>('[data-filtre="admin"]')?.click();
    await nextTick();
    expect(hote.querySelectorAll("[data-compte-choisi]")).toHaveLength(1);
    expect(hote.querySelector(".adm-pill--warn")).toBeNull();
    hote.querySelector<HTMLElement>('[data-tri="username"]')?.click();
    await nextTick();
    expect(hote.querySelector("th[aria-sort='ascending']")?.textContent).toContain("Compte");
  });
});

describe("désactivation d'un compte", () => {
  const desactive = (id: number, par: string): CompteConsole =>
    compte(id, id === 3 ? "bob" : "carole", { suspended_at: 1_700_000_000, suspended_by: par });

  it("l'infobulle nomme l'administrateur seulement quand c'est lui qui a désactivé", () => {
    const { A } = monter();
    expect(A.titreDesactivation(desactive(3, "admin"))).toContain("par un administrateur");
    expect(A.titreDesactivation(desactive(3, "cli"))).not.toContain("par un administrateur");
  });

  it("sans confirmation, aucun appel au serveur", async () => {
    const { A, appels, confirmations } = monter();
    await A.changerDesactivation(compte(3, "bob"), true);
    expect(confirmations).toEqual(["Désactiver bob ?"]);
    expect(appels.filter((a) => a.url.includes("/suspend"))).toEqual([]);
  });

  it("après confirmation : désactivation puis rechargement de la liste", async () => {
    const { A, appels, toasts } = monter({ confirme: true });
    await A.changerDesactivation(compte(3, "bob"), true);
    const envoi = appels.filter((a) => a.methode === "POST");
    expect(envoi.map((a) => a.url)).toEqual(["/api/admin/users/3/suspend"]);
    expect(appels.some((a) => a.url === "/api/admin/users-with-groups")).toBe(true);
    expect(toasts).toEqual(["bob : compte désactivé"]);
  });

  it("propagation confirmée : message de succès", async () => {
    const { A, toasts, genres } = monter({ confirme: true, propage: true });
    await A.changerDesactivation(compte(3, "bob"), true);
    expect(toasts).toEqual(["bob : compte désactivé"]);
    expect(genres).toEqual([undefined]);
  });

  it("propagation non reçue : avertissement sur les tâches en cours", async () => {
    const { A, appels, toasts, genres } = monter({ confirme: true, propage: false });
    await A.changerDesactivation(compte(3, "bob"), true);
    expect(toasts).toEqual([
      "bob : compte désactivé ; ses tâches en cours s'arrêteront à leur prochaine étape.",
    ]);
    expect(genres).toEqual(["warning"]);
    expect(appels.some((a) => a.url === "/api/admin/users-with-groups")).toBe(true);
  });

  it("réactivation après confirmation simple", async () => {
    const { A, appels, confirmations } = monter({ confirme: true });
    await A.changerDesactivation(desactive(3, "admin"), false);
    expect(confirmations).toEqual(["Réactiver bob ?"]);
    expect(appels.filter((a) => a.methode === "POST").map((a) => a.url)).toEqual([
      "/api/admin/users/3/unsuspend",
    ]);
  });

  it("un refus du serveur (409) affiche son message", async () => {
    const detail = "Impossible de suspendre le dernier administrateur actif.";
    const { A, toasts } = monter({
      confirme: true,
      refus: { "/suspend": { statut: 409, detail } },
    });
    await A.changerDesactivation(compte(1, "root", { is_admin: 1 }), true);
    expect(toasts).toEqual([detail]);
  });

  it("pastille « Désactivé » seulement sur un compte désactivé", async () => {
    const { A } = monter();
    A.usersList.value = A.usersList.value.map((u) => (u.id === 3 ? desactive(3, "admin") : u));
    const hote = montePage(A);
    await vider();
    const pastilles = hote.querySelectorAll("[data-compte-desactive]");
    expect(pastilles).toHaveLength(1);
    expect(pastilles[0]?.textContent).toContain("Désactivé");
    expect(pastilles[0]?.getAttribute("title")).toContain("par un administrateur");
  });

  it("le bouton change selon l'état du compte, et aucun sur son propre compte", async () => {
    const { A } = monter();
    A.usersList.value = A.usersList.value.map((u) => (u.id === 3 ? desactive(3, "admin") : u));
    const hote = montePage(A);
    A.toggleUserEdit(compte(1, "root", { is_admin: 1 }));
    await vider();
    expect(hote.querySelector("[data-desactivation]")).toBeNull();
    A.toggleUserEdit(compte(4, "carole"));
    await vider();
    expect(hote.querySelector("[data-desactiver]")).not.toBeNull();
    expect(hote.querySelector("[data-reactiver]")).toBeNull();
    A.toggleUserEdit(compte(3, "bob"));
    await vider();
    expect(hote.querySelector("[data-reactiver]")).not.toBeNull();
    expect(hote.querySelector("[data-desactiver]")).toBeNull();
  });

  it("le clic ne part qu'après confirmation", async () => {
    const { A, appels } = monter({ confirme: false });
    const hote = montePage(A);
    A.toggleUserEdit(compte(4, "carole"));
    await vider();
    hote.querySelector<HTMLElement>("[data-desactiver]")?.click();
    await vider();
    expect(appels.filter((a) => a.url.includes("/suspend"))).toEqual([]);
  });
});

type Domaine = ReturnType<typeof monter>["A"];

/** Ouvre l'éditeur du compte et rend sa saisie, modifiable comme le fait l'interface. */
function ouvrir(A: Domaine, u: CompteConsole) {
  A.toggleUserEdit(u);
  const ed = A.userEdit.value;
  if (!ed) throw new Error("éditeur de compte fermé");
  return ed;
}
const serveurs = (A: Domaine) =>
  A.userEditResultat.value?.serveurs.map((s) => [s.libelle, s.ok, s.via] as const);
const modeles = (A: Domaine) => {
  const m = A.userEditResultat.value?.modeles;
  return m && ([m.ok, m.via] as const);
};

describe("origine de l'accès dans la table", () => {
  const regle = (id: number, extra: Partial<CompteConsole>): CompteConsole => compte(id, "u" + id, extra);

  it("compte administrateur : Admin, quels que soient ses groupes", () => {
    const { A } = monter({ groupes: GROUPES });
    const u = regle(1, {
      is_admin: 1,
      group_ids: [10, 12],
      llm_engine_source: "admin",
      llm_manage_source: "admin",
    });
    expect(A.admLlmAccessServersVia(u)).toBe("Admin");
    expect(A.admLlmAccessManageVia(u)).toBe("Admin");
  });

  it("règle propre : Compte, sans citer les groupes", () => {
    const { A } = monter({ groupes: GROUPES });
    const u = regle(3, { group_ids: [10, 11], llm_engine_source: "user", llm_manage_source: "user" });
    expect(A.admLlmAccessServersVia(u)).toBe("Compte");
    expect(A.admLlmAccessManageVia(u)).toBe("Compte");
  });

  it("sans règle ni groupe réglant : Défaut", () => {
    const { A } = monter({ groupes: GROUPES });
    const u = regle(3, { group_ids: [14], llm_engine_source: "default", llm_manage_source: "default" });
    expect(A.admLlmAccessServersVia(u)).toBe("Défaut");
    expect(A.admLlmAccessManageVia(u)).toBe("Défaut");
  });

  it("source illisible : Illisible", () => {
    const { A } = monter({ groupes: GROUPES });
    const u = regle(3, { llm_engine_source: "unreadable", llm_manage_source: "unreadable" });
    expect(A.admLlmAccessServersVia(u)).toBe("Illisible");
    expect(A.admLlmAccessManageVia(u)).toBe("Illisible");
  });

  it("serveurs via deux groupes : seuls ceux qui ont une règle de serveurs sont cités, dans l'ordre du compte", () => {
    const { A } = monter({ groupes: GROUPES });
    const u = regle(3, { group_ids: [10, 12, 11], llm_engine_source: "groups" });
    expect(A.admLlmAccessServersVia(u)).toBe("via Dev, Data");
  });

  it("modèles via les groupes : seuls ceux qui donnent la valeur retenue sont cités", () => {
    const { A } = monter({ groupes: GROUPES });
    const non = regle(3, {
      group_ids: [10, 11, 15],
      llm_manage_source: "groups",
      llm_effective_can_manage_models: false,
    });
    expect(A.admLlmAccessManageVia(non)).toBe("via Dev, Veille");
    const oui = regle(4, {
      group_ids: [10, 11, 12],
      llm_manage_source: "groups",
      llm_effective_can_manage_models: true,
    });
    expect(A.admLlmAccessManageVia(oui)).toBe("via Ops");
  });

  it("groupes inconnus de la liste : le mot « Groupes », sans nom inventé", () => {
    const { A } = monter({ groupes: GROUPES });
    const u = regle(3, { group_ids: [99], llm_engine_source: "groups", llm_manage_source: "groups" });
    expect(A.admLlmAccessServersVia(u)).toBe("Groupes");
    expect(A.admLlmAccessManageVia(u)).toBe("Groupes");
  });
});

describe("résultat en direct de l'éditeur de compte", () => {
  it("deux groupes : l'union des serveurs, avec le nom de chaque groupe qui ouvre chacun", () => {
    const { A } = monter({ moteurs: MOTEURS, groupes: GROUPES });
    ouvrir(A, compte(5, "dana", { group_ids: [10, 11] }));
    expect(serveurs(A)).toEqual([
      ["Alpha", true, "via Dev, Data"],
      ["Beta", true, "via Data"],
      ["Gamma", false, ""],
    ]);
  });

  it("un groupe à « Tous » ouvre tout, et se cite avec les autres", () => {
    const { A } = monter({ moteurs: MOTEURS, groupes: GROUPES });
    ouvrir(A, compte(5, "dana", { group_ids: [10, 13] }));
    expect(serveurs(A)).toEqual([
      ["Alpha", true, "via Dev, Tous"],
      ["Beta", true, "via Tous"],
      ["Gamma", true, "via Tous"],
    ]);
  });

  it("un groupe à liste vide n'ouvre rien", () => {
    const { A } = monter({ moteurs: MOTEURS, groupes: GROUPES });
    ouvrir(A, compte(5, "dana", { group_ids: [16] }));
    expect(serveurs(A)?.map((s) => s[1])).toEqual([false, false, false]);
  });

  it("règle propre en mode Liste : elle remplace les groupes, l'origine devient Compte", () => {
    const { A } = monter({ moteurs: MOTEURS, groupes: GROUPES });
    const ed = ouvrir(A, compte(5, "dana", { group_ids: [10, 11] }));
    ed.engineMode = "list";
    ed.engineKeys = ["c"];
    expect(serveurs(A)).toEqual([
      ["Alpha", false, ""],
      ["Beta", false, ""],
      ["Gamma", true, "Compte"],
    ]);
  });

  it("règle propre en mode Tous : tout est ouvert, origine Compte", () => {
    const { A } = monter({ moteurs: MOTEURS, groupes: GROUPES });
    const ed = ouvrir(A, compte(5, "dana", { group_ids: [10] }));
    ed.engineMode = "all";
    expect(serveurs(A)?.map((s) => [s[1], s[2]])).toEqual([
      [true, "Compte"],
      [true, "Compte"],
      [true, "Compte"],
    ]);
  });

  it("rôle passé à Administrateur dans la saisie : tout est ouvert, origine Admin", () => {
    const { A } = monter({ moteurs: MOTEURS, groupes: GROUPES });
    const ed = ouvrir(A, compte(5, "dana", { group_ids: [15] }));
    ed.engineMode = "list";
    ed.engineKeys = [];
    ed.manage = "deny";
    ed.role = "admin";
    expect(serveurs(A)?.map((s) => [s[1], s[2]])).toEqual([
      [true, "Admin"],
      [true, "Admin"],
      [true, "Admin"],
    ]);
    expect(modeles(A)).toEqual([true, "Admin"]);
  });

  it("sans règle ni groupe : tout est ouvert, origine Défaut", () => {
    const { A } = monter({ moteurs: MOTEURS, groupes: GROUPES });
    ouvrir(A, compte(5, "dana", { group_ids: [14] }));
    expect(serveurs(A)?.map((s) => [s[1], s[2]])).toEqual([
      [true, "Défaut"],
      [true, "Défaut"],
      [true, "Défaut"],
    ]);
    expect(modeles(A)).toEqual([true, "Défaut"]);
  });

  it("modèles : un groupe à Oui suffit, et seuls les groupes à Oui sont cités", () => {
    const { A } = monter({ moteurs: MOTEURS, groupes: GROUPES });
    ouvrir(A, compte(5, "dana", { group_ids: [10, 12, 15] }));
    expect(modeles(A)).toEqual([true, "via Ops"]);
  });

  it("modèles : Non seulement quand les groupes qui règlent disent tous Non", () => {
    const { A } = monter({ moteurs: MOTEURS, groupes: GROUPES });
    ouvrir(A, compte(5, "dana", { group_ids: [10, 11, 15] }));
    expect(modeles(A)).toEqual([false, "via Dev, Veille"]);
  });

  it("modèles : la règle propre du compte passe avant les groupes", () => {
    const { A } = monter({ moteurs: MOTEURS, groupes: GROUPES });
    const ed = ouvrir(A, compte(5, "dana", { group_ids: [12] }));
    ed.manage = "deny";
    expect(modeles(A)).toEqual([false, "Compte"]);
    ed.manage = "allow";
    expect(modeles(A)).toEqual([true, "Compte"]);
    ed.manage = "inherit";
    expect(modeles(A)).toEqual([true, "via Ops"]);
  });

  it("le résultat suit la saisie non enregistrée, sans aucun appel au serveur", async () => {
    const { A, appels } = monter({ moteurs: MOTEURS, groupes: GROUPES });
    const ed = ouvrir(A, compte(5, "dana", { group_ids: [10] }));
    await vider();
    const avant = appels.length;
    expect(serveurs(A)?.map((s) => s[1])).toEqual([true, false, false]);
    ed.groups = [10, 15];
    await nextTick();
    expect(serveurs(A)?.map((s) => s[1])).toEqual([true, false, true]);
    expect(modeles(A)).toEqual([false, "via Dev, Veille"]);
    ed.groups = [];
    await nextTick();
    expect(serveurs(A)?.map((s) => [s[1], s[2]])).toEqual([
      [true, "Défaut"],
      [true, "Défaut"],
      [true, "Défaut"],
    ]);
    expect(appels).toHaveLength(avant);
    expect(A.userEditDirty.value).toBe(true);
  });

  it("aucun résultat quand l'éditeur est fermé", () => {
    const { A } = monter({ moteurs: MOTEURS, groupes: GROUPES });
    expect(A.userEditResultat.value).toBeNull();
  });
});

describe("filtres des éditeurs", () => {
  it("les groupes se filtrent par nom, sans tenir compte de la casse", () => {
    const { A } = monter({ moteurs: MOTEURS, groupes: GROUPES });
    ouvrir(A, compte(5, "dana"));
    expect(A.userEditGroupes.value).toHaveLength(GROUPES.length);
    A.userEditFiltreGroupes.value = "DA";
    expect(A.userEditGroupes.value.map((g) => g.name)).toEqual(["Data"]);
    A.userEditFiltreGroupes.value = "  vEILLE ";
    expect(A.userEditGroupes.value.map((g) => g.name)).toEqual(["Veille"]);
    A.userEditFiltreGroupes.value = "zzz";
    expect(A.userEditGroupes.value).toEqual([]);
  });

  it("le filtre des groupes est vidé à chaque ouverture d'un éditeur de compte", () => {
    const { A } = monter({ moteurs: MOTEURS, groupes: GROUPES });
    ouvrir(A, compte(5, "dana"));
    A.userEditFiltreGroupes.value = "dev";
    ouvrir(A, compte(6, "eli"));
    expect(A.userEditFiltreGroupes.value).toBe("");
  });

  it("les comptes d'un groupe se filtrent par nom, sans tenir compte de la casse", () => {
    const { A } = monter({ groupes: GROUPES });
    A.usersList.value = [...A.usersList.value, compte(5, "Alain")];
    A.toggleGroupEdit(null);
    expect(A.groupEditComptes.value.map((u) => u.username)).toEqual([
      "root",
      "alice",
      "bob",
      "carole",
      "Alain",
    ]);
    A.groupEditFiltre.value = "AL";
    expect(A.groupEditComptes.value.map((u) => u.username)).toEqual(["alice", "Alain"]);
    A.groupEditFiltre.value = " o";
    expect(A.groupEditComptes.value.map((u) => u.username)).toEqual(["root", "bob", "carole"]);
    A.groupEditFiltre.value = "zzz";
    expect(A.groupEditComptes.value).toEqual([]);
  });

  it("le filtre des comptes est vidé à chaque ouverture d'un éditeur de groupe", () => {
    const { A } = monter({ groupes: GROUPES });
    A.toggleGroupEdit(null);
    A.groupEditFiltre.value = "bo";
    A.toggleGroupEdit(GROUPES[0] ?? null);
    expect(A.groupEditFiltre.value).toBe("");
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
  ] as const)("serveurs %j, modèles %j : « %s »", (cles, gestion, attendu) => {
    const { A } = monter();
    expect(A.regleGroupe(groupe(1, "g", cles === null ? null : [...cles], gestion))).toBe(attendu);
  });
});

describe("éditeur de compte à l'écran", () => {
  const texte = (el: Element | null | undefined): string =>
    (el?.textContent ?? "").replace(/\s+/gu, " ").trim();
  const boutons = (hote: HTMLElement, zone: string): string[] =>
    [...hote.querySelectorAll(`${zone} [role="group"] button`)].map((b) => texte(b));
  const lignes = (hote: HTMLElement): string[][] =>
    [...hote.querySelectorAll("ul[data-resultat-acces] li")].map((li) => [
      texte(li.querySelector("span")),
      texte(li.querySelector(".adm-resultat__via")),
    ]);

  it("la table donne l'origine sous chaque valeur", async () => {
    const { A } = monter({ moteurs: MOTEURS, groupes: GROUPES });
    A.usersList.value = [
      compte(1, "root", { is_admin: 1, llm_engine_source: "admin", llm_manage_source: "admin" }),
      compte(2, "alice", { llm_engine_source: "default", llm_manage_source: "default" }),
      compte(3, "bob", { llm_engine_source: "user", llm_manage_source: "user" }),
      compte(4, "carole", {
        group_ids: [10, 11, 12],
        llm_engine_source: "groups",
        llm_manage_source: "groups",
        llm_effective_can_manage_models: true,
      }),
    ];
    const hote = montePage(A);
    await vider();
    const origines = (nom: string): string[] => {
      const ligne = hote.querySelector(`[aria-label="Sélectionner ${nom}"]`)?.closest("tr");
      return ["td[data-llm-servers]", "td[data-llm-manage]"].map((td) =>
        texte(ligne?.querySelector(`${td} [data-origine]`)),
      );
    };
    expect(origines("root")).toEqual(["Admin", "Admin"]);
    expect(origines("alice")).toEqual(["Défaut", "Défaut"]);
    expect(origines("bob")).toEqual(["Compte", "Compte"]);
    expect(origines("carole")).toEqual(["via Dev, Data", "via Ops"]);
  });

  it("le résultat a une ligne par serveur et une ligne Modèles ; les segments portent les mots Groupes, Tous, Liste", async () => {
    const { A } = monter({ moteurs: MOTEURS, groupes: GROUPES });
    const dana = compte(5, "dana", { group_ids: [10, 11] });
    A.usersList.value = [...A.usersList.value, dana];
    const hote = montePage(A);
    A.toggleUserEdit(dana);
    await vider();
    expect(lignes(hote)).toEqual([
      ["Alpha : ouvert", "via Dev, Data"],
      ["Beta : ouvert", "via Data"],
      ["Gamma : fermé", "—"],
      ["Modèles : interdit", "via Dev"],
    ]);
    expect(boutons(hote, "[data-llm-access-servers]")).toEqual(["Groupes", "Tous", "Liste"]);
    expect(boutons(hote, "[data-llm-access-manage]")).toEqual(["Groupes", "Oui", "Non"]);
  });

  it("choisir Liste puis cocher un serveur met le résultat à jour, sans appel d'enregistrement", async () => {
    const { A, appels } = monter({ moteurs: MOTEURS, groupes: GROUPES });
    const dana = compte(5, "dana", { group_ids: [10, 11] });
    A.usersList.value = [...A.usersList.value, dana];
    const hote = montePage(A);
    A.toggleUserEdit(dana);
    await vider();
    expect(hote.querySelector("[data-llm-access-list]")).toBeNull();
    [...hote.querySelectorAll<HTMLElement>("[data-llm-access-servers] button")]
      .find((b) => texte(b) === "Liste")
      ?.click();
    await vider();
    const cases = hote.querySelectorAll<HTMLInputElement>("[data-llm-access-list] input");
    expect(cases).toHaveLength(3);
    cases[2]?.click();
    await vider();
    expect(lignes(hote).slice(0, 3)).toEqual([
      ["Alpha : fermé", "—"],
      ["Beta : fermé", "—"],
      ["Gamma : ouvert", "Compte"],
    ]);
    expect(appels.filter((a) => a.methode !== "GET")).toEqual([]);
  });

  it("cocher un groupe dans la liste change le résultat et le filtre réduit la liste", async () => {
    const { A } = monter({ moteurs: MOTEURS, groupes: GROUPES });
    const dana = compte(5, "dana");
    A.usersList.value = [...A.usersList.value, dana];
    const hote = montePage(A);
    A.toggleUserEdit(dana);
    await vider();
    expect(lignes(hote)[0]).toEqual(["Alpha : ouvert", "Défaut"]);
    const filtre = hote.querySelector<HTMLInputElement>('input[aria-label="Filtrer les groupes"]');
    if (!filtre) throw new Error("filtre absent");
    filtre.value = "veil";
    filtre.dispatchEvent(new Event("input", { bubbles: true }));
    await vider();
    const cases = hote.querySelectorAll<HTMLInputElement>("[data-user-groupes] input");
    expect(cases).toHaveLength(1);
    cases[0]?.click();
    await vider();
    expect(lignes(hote)).toEqual([
      ["Alpha : fermé", "—"],
      ["Beta : fermé", "—"],
      ["Gamma : ouvert", "via Veille"],
      ["Modèles : interdit", "via Veille"],
    ]);
  });
});
