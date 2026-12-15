// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/provider-rights.test.ts — console › SSO source, Access step: "Roles and groups" section (collapsed, off, bodies sent when changing step, typed confirmation, 2FA), sign-in test with rights, Accounts page (managed role, 409). */
import { afterEach, describe, expect, it } from "vitest";

import { rightsRows } from "../../src/features/admin/identity";
import { resetLoadTracking } from "../../src/features/admin/load-tracking";
import { json } from "../aides";
import {
  OIDC,
  click,
  tick,
  compteConsole,
  demonter,
  el,
  step,
  state,
  mount,
  type,
  tous,
  vider,
} from "./account-linking-help";

afterEach(() => {
  demonter();
  resetLoadTracking();
});

const PUT_SSO = "PUT /api/admin/auth/providers/sso";
const SSO_2FA = { ...OIDC, required_acr: ["mfa"], mfa_acr: ["mfa"] };
const GROUPS = [
  { id: 7, name: "développeurs" },
  { id: 8, name: "support" },
];
const RAISON_BLOQUE = "Groupes admin sans 2FA exigée : enregistrement indisponible";

/** Ouvre la source `id` à l'étape `n` (3, Accès, par défaut) ; aucune modification ne part en y allant. */
async function open(prov: unknown, id: string, opts: { accepter?: boolean } = {}, n = 3) {
  const m = mount(state([prov]), opts);
  m.A.groupsList.value = GROUPS as never;
  await m.A.loadEnterpriseAuth();
  m.A.authEdit(id);
  await vider();
  await step(n);
  return m;
}
const section = (): HTMLDetailsElement | null => el<HTMLDetailsElement>("[data-droits-section]");
const addAdmin = async (g: string): Promise<void> => {
  await type("#ent-admin-groupe", g);
  await click("[data-admin-ajouter]");
};
const next = (): HTMLButtonElement | null => el<HTMLButtonElement>("#ent-suivant");
const save = (): Promise<void> => click("#ent-suivant");
const surEtape = (n: number): boolean => el(`[data-etape-corps="${n}"]`) !== null;
const sent = (m: { corps: Record<string, unknown[]> }, key: string) =>
  m.corps[key]?.[0] as Record<string, unknown>;

describe("section Rôles et groupes : état d'origine", () => {
  it("est repliée, éteinte, sans avertissement", async () => {
    await open(SSO_2FA, "sso");
    expect(el('[data-etape-corps="3"] [data-droits-section]')).not.toBeNull();
    expect(section()?.open).toBe(false);
    expect(el<HTMLInputElement>("#ent-roles-actif")?.checked).toBe(false);
    expect(el<HTMLInputElement>("#ent-groupes-actif")?.checked).toBe(false);
    expect(el("[data-avertissement-admin]")).toBeNull();
    expect(el("[data-exiger-second-facteur]")).toBeNull();
  });

  it("sans ces options, le corps envoyé ne porte ni roles ni group_map ni confirm_admin_mapping", async () => {
    const m = await open(SSO_2FA, "sso", {}, 1);
    m.reponses[PUT_SSO] = [json(state([SSO_2FA]))];
    await type("#ent-label", "SSO bis");
    await save();
    const c = sent(m, PUT_SSO);
    expect(c["label"]).toBe("SSO bis");
    expect(Object.keys(c)).not.toContain("roles");
    expect(Object.keys(c)).not.toContain("group_map");
    expect(Object.keys(c)).not.toContain("confirm_admin_mapping");
    expect(m.mots).toEqual([]);
    expect(surEtape(2)).toBe(true);
  });

  it("le test d'un fournisseur sans option n'envoie rien de plus", async () => {
    const m = await open(SSO_2FA, "sso", {}, 1);
    m.reponses["POST /api/admin/auth/providers/test"] = [json({ ok: true, steps: [] })];
    await click("#ent-tester");
    const c = sent(m, "POST /api/admin/auth/providers/test");
    expect(Object.keys(c)).not.toContain("roles");
    expect(Object.keys(c)).not.toContain("group_map");
  });
});

describe("section Rôles et groupes : groupes administrateurs", () => {
  it("un groupe administrateur saisi montre l'avertissement fixe", async () => {
    await open(SSO_2FA, "sso");
    await addAdmin("cn=admins");
    expect(el("[data-avertissement-admin]")?.textContent?.trim()).toBe(
      "⚠ Admin Elpis : commandes sur le serveur",
    );
    expect(el("[data-exiger-second-facteur]")).toBeNull();
  });

  it("l'enregistrement demande de taper « administrateur » puis envoie confirm_admin_mapping", async () => {
    const m = await open(SSO_2FA, "sso");
    await tick(el<HTMLInputElement>("#ent-roles-actif"));
    await addAdmin("cn=admins");
    m.reponses[PUT_SSO] = [json(state([SSO_2FA]))];
    await save();
    expect(m.mots).toEqual(["administrateur"]);
    const c = sent(m, PUT_SSO);
    expect(c["roles"]).toEqual({ enabled: true, admin_groups: ["cn=admins"], moderator_groups: [] });
    expect(c["confirm_admin_mapping"]).toBe(true);
    expect(surEtape(4)).toBe(true);
  });

  it("refuser la saisie n'envoie rien et laisse sur l'étape Accès", async () => {
    const m = await open(SSO_2FA, "sso", { accepter: false });
    await tick(el<HTMLInputElement>("#ent-roles-actif"));
    await addAdmin("cn=admins");
    await save();
    expect(m.mots).toEqual(["administrateur"]);
    expect(m.corps[PUT_SSO]).toBeUndefined();
    expect(surEtape(3)).toBe(true);
    await step(1);
    expect(m.mots).toEqual(["administrateur", "administrateur"]);
    expect(m.corps[PUT_SSO]).toBeUndefined();
    expect(surEtape(3)).toBe(true);
  });

  it("une liste inchangée ne rouvre pas la confirmation (libellé seul modifié)", async () => {
    const enreg = {
      ...SSO_2FA,
      roles: { enabled: true, admin_groups: ["cn=admins"], moderator_groups: [] },
    };
    const m = await open(enreg, "sso", {}, 1);
    m.reponses[PUT_SSO] = [json(state([enreg]))];
    await type("#ent-label", "SSO bis");
    await save();
    expect(m.mots).toEqual([]);
    const c = sent(m, PUT_SSO);
    expect(c["roles"]).toEqual(enreg.roles);
    expect(Object.keys(c)).not.toContain("confirm_admin_mapping");
  });

  it("une liste modifiée rouvre la confirmation", async () => {
    const enreg = {
      ...SSO_2FA,
      roles: { enabled: true, admin_groups: ["cn=admins"], moderator_groups: [] },
    };
    const m = await open(enreg, "sso");
    m.reponses[PUT_SSO] = [json(state([enreg]))];
    await addAdmin("cn=autres");
    await save();
    expect(m.mots).toEqual(["administrateur"]);
    expect(sent(m, PUT_SSO)["confirm_admin_mapping"]).toBe(true);
  });

  it("groupes modérateurs seuls : pas d'avertissement ni de confirmation", async () => {
    const m = await open(SSO_2FA, "sso");
    await tick(el<HTMLInputElement>("#ent-roles-actif"));
    await type("#ent-mod-groupe", "cn=mods");
    await click("[data-mod-ajouter]");
    expect(el("[data-avertissement-admin]")).toBeNull();
    m.reponses[PUT_SSO] = [json(state([SSO_2FA]))];
    await save();
    expect(m.mots).toEqual([]);
    expect(sent(m, PUT_SSO)["roles"]).toEqual({
      enabled: true,
      admin_groups: [],
      moderator_groups: ["cn=mods"],
    });
  });

  it("retirer tous les groupes d'un fournisseur déjà réglé envoie des listes vides", async () => {
    const enreg = { ...SSO_2FA, roles: { enabled: true, admin_groups: [], moderator_groups: ["cn=m"] } };
    const m = await open(enreg, "sso");
    m.reponses[PUT_SSO] = [json(state([enreg]))];
    await click('[aria-label="Retirer cn=m"]');
    await tick(el<HTMLInputElement>("#ent-roles-actif"));
    await save();
    expect(sent(m, PUT_SSO)["roles"]).toEqual({ enabled: false, admin_groups: [], moderator_groups: [] });
  });
});

describe("section Rôles et groupes : confirmation à la création et au changement de sens", () => {
  const ADMINS = { enabled: true, admin_groups: ["cn=admins"], moderator_groups: [] };

  it("la création d'un fournisseur avec des groupes administrateurs demande la saisie et l'envoie", async () => {
    const m = mount(state([]), {});
    await m.A.loadEnterpriseAuth();
    m.A.authNew();
    await vider();
    const f = m.A.authForm.value;
    if (!f) throw new Error("tiroir absent");
    Object.assign(f, {
      id: "neuf",
      label: "Neuf",
      issuer: "https://idp.example",
      client_id: "elpis",
      required_acr: "mfa",
      mfa_acr: "mfa",
      roles_enabled: true,
      admin_groups: ["cn=admins"],
    });
    m.reponses["POST /api/admin/auth/providers"] = [json(state([SSO_2FA]))];
    await save();
    expect(m.mots).toEqual([]);
    expect(m.corps["POST /api/admin/auth/providers"]).toBeUndefined();
    await save();
    expect(m.mots).toEqual(["administrateur"]);
    expect(sent(m, "POST /api/admin/auth/providers")["confirm_admin_mapping"]).toBe(true);
  });

  for (const field of ["groups_claim", "required_acr", "required_amr", "mfa_acr"] as const)
    it(`un SSO : changer ${field} rouvre la confirmation`, async () => {
      const enreg = { ...SSO_2FA, roles: ADMINS };
      const m = await open(enreg, "sso");
      m.reponses[PUT_SSO] = [json(state([enreg]))];
      const f = m.A.authForm.value;
      if (!f) throw new Error("tiroir absent");
      f[field] = field === "groups_claim" ? "roles" : "mfa pwd";
      await vider();
      await save();
      expect(m.mots).toEqual(["administrateur"]);
      expect(sent(m, PUT_SSO)["confirm_admin_mapping"]).toBe(true);
    });

  it("le 400 d'un groupe Elpis inexistant affiche son détail", async () => {
    const m = await open(SSO_2FA, "sso");
    m.reponses[PUT_SSO] = [
      json({ detail: "Champ « group_map.map.group_id » : ce groupe n'existe pas." }, 400),
    ];
    await tick(el<HTMLInputElement>("#ent-groupes-actif"));
    await type("#ent-map-externe", "cn=dev");
    await type("#ent-map-groupe", "7");
    await click("[data-map-ajouter]");
    await save();
    expect(m.corps[PUT_SSO]).toHaveLength(1);
    expect(el("[data-tiroir-erreur]")?.textContent).toContain("ce groupe n'existe pas.");
    expect(surEtape(3)).toBe(true);
  });
});

describe("section Rôles et groupes : SSO sans second facteur", () => {
  /** Suivant grisé, et la barre d'étapes ne contourne pas le blocage : rien ne part, on reste sur Accès. */
  async function bloque(m: { corps: Record<string, unknown[]> }): Promise<void> {
    expect(next()?.disabled).toBe(true);
    await save();
    await step(4);
    expect(m.corps[PUT_SSO]).toBeUndefined();
    expect(surEtape(3)).toBe(true);
  }

  it("la phrase s'affiche et l'enregistrement est indisponible quand les rôles sont allumés", async () => {
    const m = await open(OIDC, "sso");
    await tick(el<HTMLInputElement>("#ent-roles-actif"));
    await addAdmin("cn=admins");
    expect(el("[data-exiger-second-facteur]")?.textContent?.trim()).toBe("2FA requise (Accès › 2FA)");
    await bloque(m);
    expect(m.mots).toEqual([]);
  });

  it("une exigence à un seul facteur (acr 1, amr pwd) laisse l'enregistrement indisponible, comme au serveur", async () => {
    const m = await open(OIDC, "sso");
    await tick(el<HTMLInputElement>("#ent-roles-actif"));
    await addAdmin("cn=admins");
    await type("#ent-acr", "1");
    await type("#ent-amr", "pwd");
    expect(el("[data-exiger-second-facteur]")?.textContent?.trim()).toBe("2FA requise (Accès › 2FA)");
    await bloque(m);
  });

  it("rôles éteints : la section dit d'exiger un second facteur pour les donner, l'enregistrement reste disponible", async () => {
    const m = await open(OIDC, "sso");
    m.reponses[PUT_SSO] = [json(state([OIDC]))];
    await addAdmin("cn=admins");
    expect(el("[data-exiger-second-facteur]")?.textContent?.trim()).toBe(
      "2FA requise pour les rôles (Accès › 2FA)",
    );
    expect(el("[data-raison-enregistrer]")).toBeNull();
    expect(next()?.disabled).toBe(false);
    await save();
    expect(m.corps[PUT_SSO]).toHaveLength(1);
  });

  it("rôles allumés : le pied du tiroir dit pourquoi Suivant est grisé, sans répéter la section", async () => {
    await open(OIDC, "sso");
    await tick(el<HTMLInputElement>("#ent-roles-actif"));
    await addAdmin("cn=admins");
    const pied = el("[data-raison-enregistrer]")?.textContent?.trim();
    expect(pied).toBe(RAISON_BLOQUE);
    expect(next()?.title).toBe(pied);
    expect(el("[data-exiger-second-facteur]")?.textContent?.trim()).not.toBe(pied);
  });

  it("niveaux exigés sans niveau qui prouve un second facteur (`loa-2 loa-5`) : enregistrement indisponible, quel que soit le nom des niveaux", async () => {
    const m = await open(OIDC, "sso");
    await tick(el<HTMLInputElement>("#ent-roles-actif"));
    await addAdmin("cn=admins");
    for (const acr of ["loa-2 loa-5", "2", "urn:gold mfa"]) {
      await type("#ent-acr", acr);
      expect(el("[data-exiger-second-facteur]")?.textContent?.trim(), acr).toBe("2FA requise (Accès › 2FA)");
      expect(next()?.disabled, acr).toBe(true);
      expect(el("[data-aide-second-facteur]")?.textContent?.trim(), acr).toBe("· ⚠ Aucune 2FA garantie");
    }
    await bloque(m);
  });

  it("déclarer un niveau qui prouve un second facteur rend l'enregistrement disponible et part dans le corps", async () => {
    const m = await open(OIDC, "sso");
    m.reponses[PUT_SSO] = [json(state([OIDC]))];
    await tick(el<HTMLInputElement>("#ent-roles-actif"));
    await addAdmin("cn=admins");
    await type("#ent-acr", "loa-2 loa-5");
    await type("#ent-mfa-acr", "loa-5");
    expect(el("[data-exiger-second-facteur]")).toBeNull();
    expect(el("[data-raison-enregistrer]")).toBeNull();
    expect(next()?.disabled).toBe(false);
    expect(el("[data-aide-second-facteur]")?.textContent?.trim()).toBe(
      "· ⚠ 2FA pour les admins seuls ; autres comptes : acr loa-2",
    );
    await save();
    expect(m.mots).toEqual(["administrateur"]);
    expect(sent(m, PUT_SSO)).toMatchObject({ required_acr: ["loa-2", "loa-5"], mfa_acr: ["loa-5"] });
  });

  it("le 409 du serveur est affiché tel quel", async () => {
    const m = await open(SSO_2FA, "sso");
    await tick(el<HTMLInputElement>("#ent-roles-actif"));
    await addAdmin("cn=admins,dc=example");
    m.reponses[PUT_SSO] = [
      json({ detail: "Confirmez que les membres de ces groupes deviennent administrateurs." }, 409),
    ];
    await save();
    expect(el("[data-tiroir-erreur]")?.textContent).toContain(
      "Confirmez que les membres de ces groupes deviennent administrateurs.",
    );
    expect(m.A.authForm.value).not.toBeNull();
    expect(surEtape(3)).toBe(true);
  });
});

describe("section Rôles et groupes : groupes Elpis", () => {
  it("une correspondance se compose avec la liste des groupes Elpis et part dans le corps", async () => {
    const m = await open(SSO_2FA, "sso");
    expect(tous<HTMLOptionElement>("#ent-map-groupe option").map((o) => o.textContent)).toEqual([
      "Groupe Elpis…",
      "développeurs",
      "support",
    ]);
    expect(el<HTMLButtonElement>("[data-map-ajouter]")?.disabled).toBe(true);
    await tick(el<HTMLInputElement>("#ent-groupes-actif"));
    await type("#ent-map-externe", "cn=dev,dc=example");
    await type("#ent-map-groupe", "7");
    await click("[data-map-ajouter]");
    expect(el("[data-correspondance]")?.textContent).toContain("cn=dev,dc=example");
    expect(el("[data-correspondance]")?.textContent).toContain("développeurs");
    m.reponses[PUT_SSO] = [json(state([SSO_2FA]))];
    await save();
    expect(sent(m, PUT_SSO)["group_map"]).toEqual({
      enabled: true,
      map: [{ external: "cn=dev,dc=example", group_id: 7 }],
    });
    expect(m.mots).toEqual([]);
  });

  it("un groupe Elpis disparu reste lisible et une correspondance se retire", async () => {
    const enreg = {
      ...SSO_2FA,
      group_map: { enabled: true, map: [{ external: "cn=x", group_id: 99 }] },
    };
    await open(enreg, "sso");
    expect(el("[data-correspondance]")?.textContent).toContain("Groupe n°99");
    await click('[aria-label="Retirer la correspondance cn=x"]');
    expect(el("[data-correspondance]")).toBeNull();
  });
});

const RIGHTS = {
  roles_enabled: true,
  groups_enabled: true,
  readable: true,
  role: "moderator" as const,
  groups: [{ id: 7, name: "développeurs" }],
  missing_group_ids: [] as number[],
  admin_ignored: false,
};

describe("rightsRows", () => {
  it("rien sans option ni résultat", () => {
    expect(rightsRows(null)).toEqual([]);
    expect(rightsRows({ ...RIGHTS, roles_enabled: false, groups_enabled: false })).toEqual([]);
  });
  it("rôle et groupes obtenus", () => {
    expect(rightsRows(RIGHTS)).toEqual(["Rôle : modérateur", "Groupes Elpis : développeurs"]);
    expect(rightsRows({ ...RIGHTS, groups: [] })[1]).toBe("Groupes Elpis : aucun");
  });
  it("groupes absents : aucune autre ligne de droits", () => {
    expect(rightsRows({ ...RIGHTS, readable: false })).toEqual([
      "Groupes illisibles : rôle et groupes inchangés",
    ]);
  });
  it("administrateurs ignorés et groupes Elpis disparus", () => {
    const l = rightsRows({ ...RIGHTS, admin_ignored: true, missing_group_ids: [4, 5] });
    expect(l).toContain("Groupes admin ignorés : 2FA non exigée");
    expect(l).toContain("2 groupes Elpis disparus");
    expect(rightsRows({ ...RIGHTS, missing_group_ids: [4] })).toContain("1 groupe Elpis disparu");
  });
});

describe("essai de connexion SSO : droits affichés", () => {
  it("montre le rôle et les groupes Elpis du résultat", async () => {
    const m = await open(SSO_2FA, "sso", {}, 4);
    m.A.authTrial.value = {
      at: 1,
      ok: true,
      claims: null,
      decision: { outcome: "login", username: "alice", reason: null },
      rights: RIGHTS,
      warnings: [],
    };
    await vider();
    const t = el("[data-droits-essai]")?.textContent ?? "";
    expect(t).toContain("Rôle : modérateur");
    expect(t).toContain("Groupes Elpis : développeurs");
  });
  it("sans droits dans le résultat, aucune ligne", async () => {
    const m = await open(SSO_2FA, "sso", {}, 4);
    m.A.authTrial.value = {
      at: 1,
      ok: true,
      claims: null,
      decision: { outcome: "login", username: "alice", reason: null },
      rights: null,
      warnings: [],
    };
    await vider();
    expect(el("[data-droits-essai]")).toBeNull();
  });
});

describe("page Comptes : rôle géré par le fournisseur", () => {
  const UTIL = [
    compteConsole(1, "root", { is_admin: 1 }),
    compteConsole(2, "alice", { is_admin: 2, role_managed: true }),
    compteConsole(3, "bob"),
  ];
  async function page() {
    const m = mount(state([OIDC]), { page: "accounts", utilisateurs: UTIL });
    await m.A.loadEnterpriseAuth();
    await m.A.loadUsers();
    await vider();
    return m;
  }
  const openEdit = async (m: Awaited<ReturnType<typeof page>>, id: number): Promise<void> => {
    const u = m.A.usersList.value.find((x) => x.id === id);
    if (!u) throw new Error("compte absent");
    m.A.toggleUserEdit(u);
    await vider();
  };

  const OPTIONS = "[data-role-gere] select[data-user-edit-first] option";

  it("un modérateur géré garde un sélecteur limité à son rôle et au rôle inférieur, avec la mention", async () => {
    const m = await page();
    await openEdit(m, 2);
    const bloc = el("[data-role-gere]");
    expect(tous<HTMLOptionElement>(OPTIONS).map((o) => o.value)).toEqual(["moderator", "user"]);
    expect(bloc?.textContent).toContain("géré par le fournisseur");
    expect(bloc?.querySelector(".adm-pill")?.getAttribute("title")).toBe(
      "Le rôle de ce compte est donné par un groupe de votre fournisseur d'identité. Vous pouvez seulement le rétrograder ; il sera recalculé à sa prochaine connexion.",
    );
  });

  it("un administrateur géré peut descendre à tout rôle inférieur", async () => {
    const m = mount(state([OIDC]), {
      page: "accounts",
      utilisateurs: [
        compteConsole(1, "root", { is_admin: 1 }),
        compteConsole(4, "carl", { is_admin: 1, role_managed: true }),
      ],
    });
    await m.A.loadEnterpriseAuth();
    await m.A.loadUsers();
    await vider();
    await openEdit(m, 4);
    expect(tous<HTMLOptionElement>(OPTIONS).map((o) => o.value)).toEqual(["admin", "moderator", "user"]);
  });

  it("un compte géré déjà utilisateur reste en lecture seule", async () => {
    const m = mount(state([OIDC]), {
      page: "accounts",
      utilisateurs: [
        compteConsole(1, "root", { is_admin: 1 }),
        compteConsole(5, "dora", { is_admin: 0, role_managed: true }),
      ],
    });
    await m.A.loadEnterpriseAuth();
    await m.A.loadUsers();
    await vider();
    await openEdit(m, 5);
    expect(el("[data-role-gere]")?.textContent).toContain("Utilisateur");
    expect(el("[data-user-edit] select[data-user-edit-first]")).toBeNull();
  });

  it("la rétrogradation d'un rôle géré part au serveur", async () => {
    const m = await page();
    await openEdit(m, 2);
    m.reponses["POST /api/admin/users/2/role"] = [json({ ok: true, role: "user" })];
    await type("[data-role-gere] select[data-user-edit-first]", "user");
    await click('[data-user-edit] button[type="submit"]');
    expect(m.corps["POST /api/admin/users/2/role"]?.[0]).toEqual({ role: "user" });
  });

  it("un compte non géré garde son sélecteur", async () => {
    const m = await page();
    await openEdit(m, 3);
    expect(el("[data-role-gere]")).toBeNull();
    expect(el("[data-user-edit] select[data-user-edit-first]")).not.toBeNull();
  });

  it("le 409 d'un changement de rôle affiche le détail du serveur", async () => {
    const m = await page();
    await openEdit(m, 3);
    m.reponses["POST /api/admin/users/3/role"] = [
      json(
        {
          detail:
            "Le rôle de ce compte est donné par votre fournisseur d'identité : vous pouvez seulement le rétrograder.",
        },
        409,
      ),
    ];
    await type("[data-user-edit] select[data-user-edit-first]", "moderator");
    await click('[data-user-edit] button[type="submit"]');
    expect(m.toasts).toContain(
      "Le rôle de ce compte est donné par votre fournisseur d'identité : vous pouvez seulement le rétrograder.",
    );
  });
});
