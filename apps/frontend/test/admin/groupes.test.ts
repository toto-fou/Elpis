// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/groupes.test.ts — console › Groupes : éditeur en ligne (ouverture, modifications, un seul Enregistrer dans l'ordre), table et éditeur à l'écran. */
import { afterEach, describe, expect, it } from "vitest";

import { json } from "../aides";
import { compteConsole, demonter, el, etat, monter, saisir, tous, vider } from "./rattachement-aide";

afterEach(demonter);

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
  description: string | null = null,
) => ({ id, name, description, created_at: 1, member_count: 0, llm_engine_keys, llm_can_manage_models });
const GROUPES = [
  groupe(10, "Dev", ["a"], false, "Équipe dev"),
  groupe(11, "Data", ["a", "b"], null),
  groupe(12, "Tous", ["*"], true),
  groupe(13, "Libre", null, null),
  groupe(14, "Vide", [], null),
];
/** alice a une règle de serveurs propre, carole une règle de modèles propre. */
const COMPTES = [
  compteConsole(1, "root", { is_admin: 1 }),
  compteConsole(2, "alice", { group_ids: [10], group_names: "Dev", llm_engine_keys: ["a"] }),
  compteConsole(3, "bob", { group_ids: [11], group_names: "Data" }),
  compteConsole(4, "carole", {
    group_ids: [10, 11],
    group_names: "Dev, Data",
    llm_can_manage_models: false,
  }),
  compteConsole(5, "dave"),
];
/** Identifiant que le faux serveur donne au groupe créé. */
const NOUVEAU = 31;
const ECRITURES = [
  "PUT /api/admin/groups/10",
  "PUT /api/admin/groups/10/llm-access",
  `PUT /api/admin/groups/${NOUVEAU}`,
  `PUT /api/admin/groups/${NOUVEAU}/llm-access`,
  ...COMPTES.map((c) => `PUT /api/admin/users/${c.id}/groups`),
];

type Page = Awaited<ReturnType<typeof preparer>>;

/** Page Groupes montée sur un faux serveur qui accepte toutes les écritures ; les appels de mise en place sont effacés. */
async function preparer() {
  const groupes = [...GROUPES];
  const m = monter(etat([]), { page: "accounts", utilisateurs: COMPTES });
  m.A.adminTab.value = "groups";
  m.reponses["GET /api/admin/groups"] = [() => json({ groups: groupes })];
  m.reponses["GET /api/admin/llm/engine-options"] = [json({ engines: MOTEURS })];
  m.reponses["POST /api/admin/groups"] = [json({ ok: true, id: NOUVEAU })];
  for (const cle of ECRITURES) m.reponses[cle] = [json({ ok: true })];
  await m.A.loadUsers();
  await m.A.loadGroups();
  await vider();
  m.appels.splice(0);
  return { ...m, groupes };
}
const groupeDe = (A: Page["A"], id: number) => {
  const g = A.groupsList.value.find((x) => x.id === id);
  if (!g) throw new Error("groupe absent : " + id);
  return g;
};
/** Ouvre l'éditeur du groupe (`null` : nouveau) et rend sa saisie, modifiable comme le fait l'interface. */
function ouvrir(A: Page["A"], id: number | null) {
  A.toggleGroupEdit(id === null ? null : groupeDe(A, id));
  const ed = A.groupEdit.value;
  if (!ed) throw new Error("éditeur de groupe fermé");
  return ed;
}
const ecritures = (appels: string[]): string[] => appels.filter((a) => !a.startsWith("GET "));
const refus = (detail: string, statut = 400) => [json({ detail }, statut)];
const texte = (e: Element | null | undefined): string => (e?.textContent ?? "").replace(/\s+/gu, " ").trim();

describe("ouverture de l'éditeur", () => {
  it("un groupe existant : nom, accès et membres tirés de la liste des comptes", async () => {
    const { A, appels } = await preparer();
    const ed = ouvrir(A, 10);
    expect(ed).toMatchObject({
      id: 10,
      name: "Dev",
      description: "Équipe dev",
      engineMode: "list",
      engineKeys: ["a"],
      manage: "deny",
      membres: [2, 4],
    });
    expect(A.groupEditOpen(groupeDe(A, 10))).toBe(true);
    expect(A.groupEditOpen(groupeDe(A, 11))).toBe(false);
    expect(A.groupEditOpen(null)).toBe(false);
    expect(appels).toContain("GET /api/admin/llm/engine-options");
  });

  it("un groupe à « Tous » s'ouvre en mode Tous, un groupe sans règle en mode Sans règle", async () => {
    const { A } = await preparer();
    expect(ouvrir(A, 12)).toMatchObject({ engineMode: "all", engineKeys: [], manage: "allow" });
    expect(ouvrir(A, 13)).toMatchObject({ engineMode: "inherit", manage: "inherit" });
  });

  it("un nouveau groupe (null) s'ouvre vide, sans règle", async () => {
    const { A } = await preparer();
    const ed = ouvrir(A, null);
    expect(ed).toMatchObject({ id: null, name: "", engineMode: "inherit", manage: "inherit", membres: [] });
    expect(A.groupEditOpen(null)).toBe(true);
    expect(A.groupEditOpen(groupeDe(A, 10))).toBe(false);
  });

  it("un second clic referme l'éditeur, ouvrir un autre groupe remplace le premier", async () => {
    const { A } = await preparer();
    ouvrir(A, 10);
    A.toggleGroupEdit(groupeDe(A, 10));
    expect(A.groupEdit.value).toBeNull();
    ouvrir(A, null);
    A.toggleGroupEdit(null);
    expect(A.groupEdit.value).toBeNull();
    ouvrir(A, 10);
    expect(ouvrir(A, 11).id).toBe(11);
    expect(A.groupEditOpen(groupeDe(A, 10))).toBe(false);
  });
});

describe("modifications non enregistrées", () => {
  it("rien n'a changé : propre ; chaque champ modifié, puis remis, le rend sale puis propre", async () => {
    const { A } = await preparer();
    const ed = ouvrir(A, 10);
    expect(A.groupEditDirty.value).toBe(false);
    const modifs: [() => void, () => void][] = [
      [() => (ed.name = "Dev 2"), () => (ed.name = "Dev")],
      [() => (ed.description = "Autre"), () => (ed.description = "Équipe dev")],
      [() => (ed.engineMode = "all"), () => (ed.engineMode = "list")],
      [() => (ed.engineKeys = ["a", "b"]), () => (ed.engineKeys = ["a"])],
      [() => (ed.manage = "allow"), () => (ed.manage = "deny")],
      [() => (ed.membres = [2, 4, 5]), () => (ed.membres = [2, 4])],
    ];
    for (const [change, remet] of modifs) {
      change();
      expect(A.groupEditDirty.value).toBe(true);
      remet();
      expect(A.groupEditDirty.value).toBe(false);
    }
  });

  it("l'ordre des membres et les espaces autour du nom ne comptent pas", async () => {
    const { A } = await preparer();
    const ed = ouvrir(A, 10);
    ed.membres = [4, 2];
    ed.name = "  Dev ";
    expect(A.groupEditDirty.value).toBe(false);
  });

  it("aucune modification quand l'éditeur est fermé", async () => {
    const { A } = await preparer();
    expect(A.groupEditDirty.value).toBe(false);
    expect(A.groupEditReglesPropres.value).toEqual([]);
  });

  it("les membres cochés qui ont une règle propre sont nommés, avec ce qu'ils règlent", async () => {
    const { A } = await preparer();
    const ed = ouvrir(A, 10);
    expect(A.groupEditReglesPropres.value).toEqual(["alice (serveurs)", "carole (modèles)"]);
    ed.membres = [3];
    expect(A.groupEditReglesPropres.value).toEqual([]);
    ed.membres = [3, 2, 4, 5];
    expect(A.groupEditReglesPropres.value).toEqual(["alice (serveurs)", "carole (modèles)"]);
    A.usersList.value = A.usersList.value.map((u) =>
      u.id === 3 ? { ...u, llm_engine_keys: ["b"], llm_can_manage_models: true } : u,
    );
    expect(A.groupEditReglesPropres.value).toEqual([
      "alice (serveurs)",
      "bob (serveurs, modèles)",
      "carole (modèles)",
    ]);
  });
});

describe("enregistrement d'un groupe existant", () => {
  it("rien n'a changé : aucun appel, l'éditeur reste ouvert", async () => {
    const { A, appels } = await preparer();
    ouvrir(A, 10);
    await A.saveGroupEdit();
    expect(ecritures(appels)).toEqual([]);
    expect(A.groupEdit.value).not.toBeNull();
  });

  it("seuls les membres changent : un PUT par compte concerné, avec la liste complète de ses groupes", async () => {
    const { A, appels, corps, toasts } = await preparer();
    ouvrir(A, 10).membres = [2, 3, 5];
    await A.saveGroupEdit();
    expect(ecritures(appels)).toEqual([
      "PUT /api/admin/users/3/groups",
      "PUT /api/admin/users/4/groups",
      "PUT /api/admin/users/5/groups",
    ]);
    expect(corps["PUT /api/admin/users/3/groups"]).toEqual([{ group_ids: [11, 10] }]);
    expect(corps["PUT /api/admin/users/4/groups"]).toEqual([{ group_ids: [11] }]);
    expect(corps["PUT /api/admin/users/5/groups"]).toEqual([{ group_ids: [10] }]);
    expect(A.groupEdit.value).toBeNull();
    expect(toasts).toEqual(["Groupe modifié"]);
    const dernier = appels.lastIndexOf("PUT /api/admin/users/5/groups");
    expect(appels.slice(dernier + 1)).toEqual(
      expect.arrayContaining(["GET /api/admin/groups", "GET /api/admin/users-with-groups"]),
    );
  });

  it("nom changé : un PUT du groupe, nom et description nettoyés, rien d'autre", async () => {
    const { A, appels, corps, toasts } = await preparer();
    ouvrir(A, 10).name = "  Dev 2 ";
    await A.saveGroupEdit();
    expect(ecritures(appels)).toEqual(["PUT /api/admin/groups/10"]);
    expect(corps["PUT /api/admin/groups/10"]).toEqual([{ name: "Dev 2", description: "Équipe dev" }]);
    expect(toasts).toEqual(["Groupe modifié"]);
  });

  it("description changée seule : un PUT du groupe", async () => {
    const { A, appels, corps } = await preparer();
    ouvrir(A, 10).description = " Les développeurs ";
    await A.saveGroupEdit();
    expect(ecritures(appels)).toEqual(["PUT /api/admin/groups/10"]);
    expect(corps["PUT /api/admin/groups/10"]).toEqual([{ name: "Dev", description: "Les développeurs" }]);
  });

  it.each([
    ["liste étendue", { engineKeys: ["a", "b"] }, { engine_keys: ["a", "b"], can_manage_models: false }],
    ["liste vidée", { engineKeys: [] }, { engine_keys: [], can_manage_models: false }],
    [
      "liste avec une clé « * » parasite",
      { engineKeys: ["a", "b", "*"] },
      { engine_keys: ["a", "b"], can_manage_models: false },
    ],
    ["Tous", { engineMode: "all" }, { engine_keys: ["*"], can_manage_models: false }],
    ["Sans règle (serveurs)", { engineMode: "inherit" }, { engine_keys: null, can_manage_models: false }],
    ["modèles Oui", { manage: "allow" }, { engine_keys: ["a"], can_manage_models: true }],
    ["modèles Sans règle", { manage: "inherit" }, { engine_keys: ["a"], can_manage_models: null }],
  ] as const)("accès changé (%s) : un PUT llm-access au corps exact", async (_nom, modif, corpsAttendu) => {
    const { A, appels, corps } = await preparer();
    Object.assign(ouvrir(A, 10), modif);
    await A.saveGroupEdit();
    expect(ecritures(appels)).toEqual(["PUT /api/admin/groups/10/llm-access"]);
    expect(corps["PUT /api/admin/groups/10/llm-access"]).toEqual([corpsAttendu]);
  });

  it("accès modifié puis remis à l'identique : rien n'est envoyé", async () => {
    const { A, appels } = await preparer();
    const ed = ouvrir(A, 10);
    ed.engineMode = "all";
    ed.engineMode = "list";
    await A.saveGroupEdit();
    expect(ecritures(appels)).toEqual([]);
  });

  it("tout change : le groupe, puis ses accès, puis les comptes, puis le rechargement", async () => {
    const { A, appels } = await preparer();
    const ed = ouvrir(A, 10);
    ed.name = "Dev 2";
    ed.engineMode = "all";
    ed.membres = [3];
    await A.saveGroupEdit();
    expect(ecritures(appels)).toEqual([
      "PUT /api/admin/groups/10",
      "PUT /api/admin/groups/10/llm-access",
      "PUT /api/admin/users/2/groups",
      "PUT /api/admin/users/3/groups",
      "PUT /api/admin/users/4/groups",
    ]);
    expect(appels.slice(appels.lastIndexOf("PUT /api/admin/users/4/groups") + 1)).toEqual(
      expect.arrayContaining(["GET /api/admin/groups", "GET /api/admin/users-with-groups"]),
    );
  });

  it("un double clic sur Enregistrer n'envoie qu'une fois", async () => {
    const { A, appels } = await preparer();
    ouvrir(A, 10).name = "Dev 2";
    await Promise.all([A.saveGroupEdit(), A.saveGroupEdit()]);
    expect(ecritures(appels)).toEqual(["PUT /api/admin/groups/10"]);
  });

  it("un nom vidé n'envoie rien", async () => {
    const { A, appels } = await preparer();
    const ed = ouvrir(A, 10);
    ed.name = "   ";
    ed.membres = [3];
    await A.saveGroupEdit();
    expect(ecritures(appels)).toEqual([]);
    expect(A.groupEdit.value).not.toBeNull();
  });
});

describe("enregistrement d'un nouveau groupe", () => {
  it("POST, puis les accès sur l'identifiant renvoyé, puis les appartenances, dans cet ordre", async () => {
    const { A, appels, corps, toasts } = await preparer();
    const ed = ouvrir(A, null);
    ed.name = " Compta ";
    ed.description = "Finance";
    ed.engineMode = "list";
    ed.engineKeys = ["a", "c"];
    ed.manage = "deny";
    ed.membres = [3, 5];
    await A.saveGroupEdit();
    expect(ecritures(appels)).toEqual([
      "POST /api/admin/groups",
      `PUT /api/admin/groups/${NOUVEAU}/llm-access`,
      "PUT /api/admin/users/3/groups",
      "PUT /api/admin/users/5/groups",
    ]);
    expect(corps["POST /api/admin/groups"]).toEqual([{ name: "Compta", description: "Finance" }]);
    expect(corps[`PUT /api/admin/groups/${NOUVEAU}/llm-access`]).toEqual([
      { engine_keys: ["a", "c"], can_manage_models: false },
    ]);
    expect(corps["PUT /api/admin/users/3/groups"]).toEqual([{ group_ids: [11, NOUVEAU] }]);
    expect(corps["PUT /api/admin/users/5/groups"]).toEqual([{ group_ids: [NOUVEAU] }]);
    expect(A.groupEdit.value).toBeNull();
    expect(toasts).toEqual(["Groupe créé"]);
  });

  it("sans règle ni membre : le POST seul", async () => {
    const { A, appels } = await preparer();
    ouvrir(A, null).name = "Compta";
    await A.saveGroupEdit();
    expect(ecritures(appels)).toEqual(["POST /api/admin/groups"]);
  });

  it("sans règle mais avec des membres : pas de llm-access", async () => {
    const { A, appels } = await preparer();
    const ed = ouvrir(A, null);
    ed.name = "Compta";
    ed.membres = [5];
    await A.saveGroupEdit();
    expect(ecritures(appels)).toEqual(["POST /api/admin/groups", "PUT /api/admin/users/5/groups"]);
  });

  it("sans nom : rien n'est envoyé", async () => {
    const { A, appels } = await preparer();
    ouvrir(A, null).membres = [5];
    await A.saveGroupEdit();
    expect(ecritures(appels)).toEqual([]);
    expect(A.groupEditOpen(null)).toBe(true);
  });
});

describe("échec d'un appel", () => {
  it("le groupe est refusé : ni accès ni comptes, l'éditeur reste ouvert avec le message du serveur", async () => {
    const { A, appels, reponses, toasts } = await preparer();
    reponses["PUT /api/admin/groups/10"] = refus("Nom déjà pris");
    const ed = ouvrir(A, 10);
    ed.name = "Data";
    ed.engineMode = "all";
    ed.membres = [3];
    await A.saveGroupEdit();
    expect(ecritures(appels)).toEqual(["PUT /api/admin/groups/10"]);
    expect(A.groupEditOpen(groupeDe(A, 10))).toBe(true);
    expect(ed.saving).toBe(false);
    expect(toasts).toEqual(["Nom déjà pris"]);
  });

  it("l'accès est refusé : les comptes ne sont pas touchés, l'éditeur reste ouvert", async () => {
    const { A, appels, reponses, toasts } = await preparer();
    reponses["PUT /api/admin/groups/10/llm-access"] = refus("Serveur inconnu");
    const ed = ouvrir(A, 10);
    ed.engineMode = "all";
    ed.membres = [2, 3, 4];
    await A.saveGroupEdit();
    expect(ecritures(appels)).toEqual(["PUT /api/admin/groups/10/llm-access"]);
    expect(A.groupEdit.value).toBe(ed);
    expect(ed.saving).toBe(false);
    expect(toasts).toEqual(["Serveur inconnu"]);
  });

  it("un compte est refusé : les suivants ne partent pas, l'éditeur reste ouvert", async () => {
    const { A, appels, reponses, toasts } = await preparer();
    reponses["PUT /api/admin/users/4/groups"] = refus("Compte introuvable", 404);
    const ed = ouvrir(A, 10);
    ed.membres = [2, 3, 5];
    await A.saveGroupEdit();
    expect(ecritures(appels)).toEqual(["PUT /api/admin/users/3/groups", "PUT /api/admin/users/4/groups"]);
    expect(A.groupEdit.value).toBe(ed);
    expect(toasts).toHaveLength(1);
    expect(toasts).not.toContain("Groupe modifié");
  });

  it("l'éditeur reste ouvert après un échec, et la liste est rechargée", async () => {
    const { A, appels, reponses } = await preparer();
    reponses["PUT /api/admin/groups/10/llm-access"] = refus("Serveur inconnu");
    ouvrir(A, 10).engineMode = "all";
    await A.saveGroupEdit();
    expect(appels).toEqual(
      expect.arrayContaining(["GET /api/admin/groups", "GET /api/admin/users-with-groups"]),
    );
  });

  it("un nouveau groupe refusé reste nouveau : pas d'identifiant, rien d'autre n'est envoyé", async () => {
    const { A, appels, reponses, toasts } = await preparer();
    reponses["POST /api/admin/groups"] = refus("Nom déjà pris");
    const ed = ouvrir(A, null);
    ed.name = "Dev";
    ed.engineMode = "all";
    ed.membres = [5];
    await A.saveGroupEdit();
    expect(ecritures(appels)).toEqual(["POST /api/admin/groups"]);
    expect(ed.id).toBeNull();
    expect(A.groupEditOpen(null)).toBe(true);
    expect(toasts).toEqual(["Nom déjà pris"]);
  });

  it("un nouveau groupe créé puis refusé à l'étape suivante garde son identifiant : le renvoi ne le recrée pas", async () => {
    const { A, appels, corps, groupes, reponses, toasts } = await preparer();
    reponses["POST /api/admin/groups"] = [
      () => {
        groupes.push(groupe(NOUVEAU, "Compta", null, null));
        return json({ ok: true, id: NOUVEAU });
      },
    ];
    reponses[`PUT /api/admin/groups/${NOUVEAU}/llm-access`] = refus("Serveur inconnu");
    const ed = ouvrir(A, null);
    ed.name = "Compta";
    ed.engineMode = "all";
    ed.membres = [5];
    await A.saveGroupEdit();
    expect(ecritures(appels)).toEqual([
      "POST /api/admin/groups",
      `PUT /api/admin/groups/${NOUVEAU}/llm-access`,
    ]);
    expect(ed.id).toBe(NOUVEAU);
    expect(A.groupEditOpen(null)).toBe(false);
    expect(A.groupEditOpen(groupeDe(A, NOUVEAU))).toBe(true);
    expect(toasts).toEqual(["Serveur inconnu"]);

    reponses[`PUT /api/admin/groups/${NOUVEAU}/llm-access`] = [json({ ok: true })];
    await A.saveGroupEdit();
    expect(appels.filter((a) => a === "POST /api/admin/groups")).toHaveLength(1);
    expect(corps[`PUT /api/admin/groups/${NOUVEAU}/llm-access`]).toEqual([
      { engine_keys: ["*"], can_manage_models: null },
      { engine_keys: ["*"], can_manage_models: null },
    ]);
    expect(corps["PUT /api/admin/users/5/groups"]).toEqual([{ group_ids: [NOUVEAU] }]);
    expect(A.groupEdit.value).toBeNull();
  });
});

describe("page Groupes à l'écran", () => {
  const lignes = (): string[][] =>
    tous("tr[data-groupe]").map((tr) => [
      texte(tr.querySelector("td .font-medium")),
      texte(tr.querySelector("[data-groupe-serveurs]")),
      texte(tr.querySelector("[data-groupe-modeles]")),
    ]);
  const boutons = (zone: string): string[] => tous(`${zone} [role="group"] button`).map((b) => texte(b));
  const bouton = (zone: string, nom: string): HTMLElement | undefined =>
    tous<HTMLElement>(`${zone} [role="group"] button`).find((b) => texte(b) === nom);

  it("la table dit, par groupe, les serveurs et les modèles réglés", async () => {
    await preparer();
    await vider();
    expect(lignes()).toEqual([
      ["Dev", "Alpha", "Non"],
      ["Data", "Alpha, Beta", "Sans règle"],
      ["Tous", "Tous", "Oui"],
      ["Libre", "Sans règle", "Sans règle"],
      ["Vide", "Aucun", "Sans règle"],
    ]);
  });

  it("le bouton « Nouveau groupe » déplie et replie l'éditeur d'un nouveau groupe", async () => {
    await preparer();
    expect(el("#group-edit-nouveau")).toBeNull();
    el("[data-nouveau-groupe]")?.click();
    await vider();
    expect(el("[data-nouveau-groupe]")?.getAttribute("aria-expanded")).toBe("true");
    expect(el("#group-edit-nouveau form[data-group-edit]")).not.toBeNull();
    expect(el("[data-group-supprimer]")).toBeNull();
    el("[data-nouveau-groupe]")?.click();
    await vider();
    expect(el("#group-edit-nouveau")).toBeNull();
  });

  it("la description d'un groupe s'affiche sous son nom", async () => {
    await preparer();
    expect(texte(tous("tr[data-groupe]")[0]?.querySelector(".adm-users__muted"))).toBe("Équipe dev");
  });

  it("Modifier déplie l'éditeur du groupe sous sa ligne, avec son nom et sa suppression", async () => {
    await preparer();
    tous<HTMLElement>("tr[data-groupe] button")[0]?.click();
    await vider();
    expect(el<HTMLInputElement>("#group-edit-10 [data-group-nom]")?.value).toBe("Dev");
    expect(el("#group-edit-10 [data-group-supprimer]")).not.toBeNull();
    expect(texte(tous("tr[data-groupe] button")[0])).toBe("Fermer");
    tous<HTMLElement>("tr[data-groupe] button")[0]?.click();
    await vider();
    expect(el("#group-edit-10")).toBeNull();
  });

  it("cocher un compte dans les membres met à jour le compteur, le filtre n'y change rien", async () => {
    const { A } = await preparer();
    el("[data-nouveau-groupe]")?.click();
    await vider();
    expect(texte(el("[data-group-nb]"))).toBe("0 / 5");
    const cases = tous<HTMLInputElement>("[data-group-membres] input");
    expect(cases).toHaveLength(5);
    cases[1]?.click();
    await vider();
    cases[2]?.click();
    await vider();
    expect(texte(el("[data-group-nb]"))).toBe("2 / 5");
    expect(A.groupEdit.value?.membres).toEqual([2, 3]);
    await saisir('input[aria-label="Filtrer les comptes"]', "AL");
    expect(tous("[data-group-membres] input")).toHaveLength(1);
    expect(texte(el("[data-group-nb]"))).toBe("2 / 5");
    tous<HTMLInputElement>("[data-group-membres] input")[0]?.click();
    await vider();
    expect(texte(el("[data-group-nb]"))).toBe("1 / 5");
  });

  it("les membres à règle propre sont signalés sous l'accès", async () => {
    await preparer();
    tous<HTMLElement>("tr[data-groupe] button")[0]?.click();
    await vider();
    expect(texte(el("[data-regles-propres]"))).toContain("alice (serveurs) ; carole (modèles)");
  });

  it("les segments d'accès d'un groupe disent Sans règle, Tous, Liste et Sans règle, Oui, Non", async () => {
    await preparer();
    el("[data-nouveau-groupe]")?.click();
    await vider();
    expect(boutons("[data-llm-access-servers]")).toEqual(["Sans règle", "Tous", "Liste"]);
    expect(boutons("[data-llm-access-manage]")).toEqual(["Sans règle", "Oui", "Non"]);
    expect(el("[data-llm-access-list]")).toBeNull();
    bouton("[data-llm-access-servers]", "Liste")?.click();
    await vider();
    expect(tous("[data-llm-access-list] input")).toHaveLength(3);
  });

  it("Échap dans l'éditeur le referme, sans rien envoyer", async () => {
    const { A, appels } = await preparer();
    tous<HTMLElement>("tr[data-groupe] button")[0]?.click();
    await vider();
    el("[data-group-nom]")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await vider();
    expect(A.groupEdit.value).toBeNull();
    expect(el("#group-edit-10")).toBeNull();
    expect(ecritures(appels)).toEqual([]);
  });

  it("Enregistrer part du formulaire : nom modifié, éditeur refermé, groupe modifié", async () => {
    const { A, appels, corps, toasts } = await preparer();
    tous<HTMLElement>("tr[data-groupe] button")[0]?.click();
    await vider();
    const envoyer = el<HTMLButtonElement>('[data-group-edit] button[type="submit"]');
    expect(envoyer?.disabled).toBe(true);
    await saisir("[data-group-nom]", "Dev 2");
    expect(envoyer?.disabled).toBe(false);
    envoyer?.click();
    await vider();
    expect(ecritures(appels)).toEqual(["PUT /api/admin/groups/10"]);
    expect(corps["PUT /api/admin/groups/10"]).toEqual([{ name: "Dev 2", description: "Équipe dev" }]);
    expect(A.groupEdit.value).toBeNull();
    expect(toasts).toEqual(["Groupe modifié"]);
  });
});
