// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/essai-connexion-sso.test.ts — console › source SSO : algorithme du jeton, repli « 2FA » et sa ligne d'état, « Tester » de l'étape 4 (ouverture https seulement, interrogation bornée et arrêtée, décision, case « Activée » dégrisée, raison du grisé). */
import * as Vue from "vue";
import { RAISONS_ESSAI, schemaResultatEssaiBlanc } from "@elpis/contracts";
import type { ResultatEssaiBlanc } from "@elpis/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  lignesDroits,
  lignesRevendications,
  phraseDecision,
  RAISONS_ESSAI_PHRASES,
} from "../../src/features/admin/identite";
import { reinitialiserSuiviChargement } from "../../src/features/admin/suivi-chargement";
import { json, vider } from "../aides";
import {
  OIDC as OIDC_BASE,
  clic,
  demonter,
  el,
  etape,
  etat as etatAide,
  monter,
  saisir,
} from "./rattachement-aide";

const OIDC = {
  ...OIDC_BASE,
  label: "SSO",
  issuer: "https://idp.example.lan",
  id_token_alg: "RS256",
  scopes: ["openid"],
};
const etat = (over: Record<string, unknown> = {}) => etatAide([], over);

afterEach(() => {
  demonter();
  reinitialiserSuiviChargement();
});

const TRIAL = "/api/admin/auth/providers/sso/trial";
const PUT = "PUT /api/admin/auth/providers/sso";
const ETAPE_OK = { id: "discovery", label: "Découverte", level: "ok", detail: "Réussi.", target: null };
const RESULTAT = {
  at: 2000,
  ok: true,
  claims: {
    iss: "https://idp.example.lan",
    subject: "abc",
    identifier: "alice",
    name: "Alice <b>A</b>",
    email: "alice@example.lan",
    email_verified: true,
    acr: null,
    amr: ["pwd"],
    second_factor: null,
    groups: null,
  },
  decision: { outcome: "login", username: "alice", reason: null },
  warnings: ["Groupes tronqués."],
};

async function ouvrir(m: ReturnType<typeof monter>): Promise<void> {
  await m.A.loadEnterpriseAuth();
  m.A.authModifier("sso");
  await vider();
}
const pomper = async (ms = 0): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms);
  await Vue.nextTick();
};
const cliquer = async (id: string): Promise<void> => {
  el(id)?.click();
  await pomper();
};
const lignesAffichees = (liste: Element): [string, string][] =>
  [...liste.querySelectorAll("dt")].map((dt) => [
    dt.textContent?.trim() ?? "",
    dt.nextElementSibling?.textContent?.trim() ?? "",
  ]);

describe("tiroir SSO : réglages", () => {
  it("l'algorithme de signature a la liste du contrat, RS256 par défaut, et part dans le corps", async () => {
    const m = monter(etat({ providers: [OIDC] }));
    await ouvrir(m);
    await etape(3);
    expect(
      document.querySelector("details[data-section-tiroir='avance'] [data-id-token-alg]"),
    ).not.toBeNull();
    const sel = document.querySelector<HTMLSelectElement>("[data-id-token-alg]")!;
    expect(sel.value).toBe("RS256");
    expect([...sel.options].map((o) => o.value)).toEqual([
      "RS256",
      "RS384",
      "RS512",
      "PS256",
      "PS384",
      "PS512",
      "ES256",
      "ES384",
      "ES512",
      "EdDSA",
    ]);
    sel.value = "ES256";
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    await vider();
    m.reponses[PUT] = [json(etat({ providers: [{ ...OIDC, id_token_alg: "ES256" }] }))];
    await clic("#ent-suivant");
    expect((m.corps[PUT]?.[0] as Record<string, unknown>)["id_token_alg"]).toBe("ES256");
  });

  it("la ligne du second facteur reste en place et suit la règle du serveur : pour tous les comptes, pour les administrateurs seulement, ou aucun ; seuls les niveaux déclarés comptent", async () => {
    const m = monter(etat({ providers: [OIDC] }));
    await ouvrir(m);
    await etape(3);
    const f = m.A.authTiroir.value!;
    const ligne = async (acr: string, amr: string, mfa = "", admins = false) => {
      f.required_acr = acr;
      f.required_amr = amr;
      f.mfa_acr = mfa;
      f.roles_enabled = admins;
      f.admin_groups = admins ? ["admins"] : [];
      await vider();
      const texte = document.querySelector("[data-aide-second-facteur]")?.textContent?.trim() ?? "";
      expect(texte.startsWith("· ")).toBe(true);
      return texte.slice(2);
    };
    const AUCUN = "⚠ Aucune 2FA garantie";
    const ADMINS = "⚠ 2FA pour les admins seuls ; autres comptes :";
    expect(await ligne("", "")).toBe(AUCUN);
    expect(await ligne("", "mfa")).toBe("2FA pour tous : amr mfa");
    expect(await ligne("urn:gold", "", "urn:gold")).toBe("2FA pour tous : acr urn:gold");
    expect(await ligne("loa-5", "", "loa-5")).toBe("2FA pour tous : acr loa-5");
    expect(await ligne("gold silver", "otp, hwk", "silver gold")).toBe(
      "2FA pour tous : acr gold ou silver et amr otp ou hwk",
    );
    expect(await ligne("0 urn:gold", "MFA")).toBe("2FA pour tous : acr 0 ou urn:gold et amr MFA");
    expect(await ligne("", "pwd otp", "", true)).toBe(`${ADMINS} amr pwd ou otp`);
    expect(await ligne("", "otp hwk", "", true)).toBe(`${ADMINS} amr otp ou hwk`);
    expect(await ligne("0 urn:gold", "", "urn:gold", true)).toBe(`${ADMINS} acr 0`);
    expect(await ligne("1 urn:gold", "pwd mfa", "urn:gold", true)).toBe(`${ADMINS} acr 1 et amr pwd`);
    expect(await ligne("loa-2 loa-5", "", "loa-5", true)).toBe(`${ADMINS} acr loa-2`);
    expect(await ligne("", "", "loa-5", true)).toBe(`${ADMINS} sans 2FA`);
    expect(await ligne("urn:gold", "")).toBe(AUCUN);
    expect(await ligne("loa-2 loa-5", "", "", true)).toBe(AUCUN);
    expect(await ligne("2", "", "", true)).toBe(AUCUN);
    expect(await ligne("", "pwd otp")).toBe(AUCUN);
    expect(await ligne("0 urn:gold", "", "urn:gold")).toBe(AUCUN);
    expect(await ligne("1", "pwd", "", true)).toBe(AUCUN);
    const TOUJOURS = "⚠ Admins toujours refusés : aucun acr exigé n'est 2FA, aucun amr fort";
    expect(await ligne("loa-2", "", "loa-5", true)).toBe(TOUJOURS);
    expect(await ligne("1 2", "pwd", "3", true)).toBe(TOUJOURS);
    expect(await ligne("loa-2", "otp", "loa-5", true)).toBe(`${ADMINS} acr loa-2 et amr otp`);
    expect(await ligne("loa-2", "", "loa-5")).toBe(AUCUN);
    const avance = document.querySelector("details[data-section-tiroir='avance']");
    for (const id of ["#ent-acr", "#ent-mfa-acr", "#ent-amr"]) {
      expect(avance?.querySelector(id), id).toBeNull();
      expect(
        document.querySelector(`details[data-section-tiroir='second-facteur'] ${id}`),
        id,
      ).not.toBeNull();
    }
    const resume = document.querySelector("details[data-section-tiroir='second-facteur'] > summary");
    expect(resume?.querySelector("#ent-second-facteur")).not.toBeNull();
    expect(el("#ent-mfa-acr")?.title).toBe("acr délivrés seulement après une 2FA");
  });

  it("étape 3, repli « 2FA » : les trois champs du second facteur l'un sous l'autre, pleine largeur, dans l'ordre, chacun avec son libellé, son nom technique et son aide", async () => {
    const m = monter(etat({ providers: [OIDC] }));
    await ouvrir(m);
    await etape(3);
    const repli = document.querySelector<HTMLDetailsElement>(
      "details[data-section-tiroir='second-facteur']",
    )!;
    expect(repli.querySelector(":scope > summary")?.textContent).toMatch(/^\s*2FA/u);
    const champs = [...repli.querySelectorAll<HTMLElement>("[data-champ-acces]")];
    expect(champs.map((c) => c.dataset["champAcces"])).toEqual(["required_acr", "mfa_acr", "required_amr"]);
    const LIBELLES = ["acr exigés", "acr 2FA", "amr exigés"];
    champs.forEach((c, i) => {
      const nom = c.dataset["champAcces"] ?? "";
      expect(c.parentElement, nom).toBe(champs[0]?.parentElement);
      expect(c.closest(".grid"), nom).toBeNull();
      const champ = c.querySelector("input")!;
      const libelle = c.querySelector(`label[for='${champ.id}']`);
      expect(libelle?.querySelector("code")?.textContent, nom).toBe(nom);
      expect(libelle?.firstChild?.textContent?.trim(), nom).toBe(LIBELLES[i]);
      expect(champ.getAttribute("aria-describedby")?.split(" "), nom).toContain("ent-second-facteur");
      expect(champ.title.length, nom).toBeGreaterThan(10);
    });
  });

  it("le champ des niveaux qui prouvent un second facteur est relu des réglages et part dans le corps, vide compris", async () => {
    const p = { ...OIDC, required_acr: ["loa-2", "loa-5"], mfa_acr: ["loa-5"] };
    const m = monter(etat({ providers: [p] }));
    await ouvrir(m);
    await etape(3);
    expect(document.querySelector<HTMLInputElement>("#ent-mfa-acr")?.value).toBe("loa-5");
    m.reponses[PUT] = [
      json(etat({ providers: [{ ...p, freshness_days: 20 }] })),
      json(etat({ providers: [{ ...p, freshness_days: 20, mfa_acr: [] }] })),
    ];
    await saisir("#ent-fraicheur", "20");
    await etape(4);
    expect((m.corps[PUT]?.[0] as Record<string, unknown>)["mfa_acr"]).toEqual(["loa-5"]);
    await etape(3);
    expect(document.querySelector<HTMLInputElement>("#ent-mfa-acr")?.value).toBe("loa-5");
    await saisir("#ent-mfa-acr", "");
    await etape(4);
    expect(m.appels.filter((a) => a === PUT)).toHaveLength(2);
    expect((m.corps[PUT]?.[1] as Record<string, unknown>)["mfa_acr"]).toEqual([]);
  });
});

describe("tiroir SSO : essai de connexion", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function lancer(url: string | null, ok = true, steps: unknown[] = [ETAPE_OK]) {
    const m = monter(etat({ providers: [OIDC] }));
    await ouvrir(m);
    const ouvrirOnglet = vi.spyOn(window, "open").mockReturnValue(null);
    m.reponses["POST " + TRIAL] = [json({ ok, steps, url })];
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(new Date(1000 * 1500));
    await cliquer("#ent-trial");
    return { m, ouvrirOnglet };
  }
  const lectures = (m: ReturnType<typeof monter>) => m.appels.filter((a) => a === "GET " + TRIAL).length;

  it("ouvre l'adresse https dans un nouvel onglet sans opener", async () => {
    const { ouvrirOnglet } = await lancer("https://idp.example.lan/auth?x=1");
    expect(ouvrirOnglet).toHaveBeenCalledWith("https://idp.example.lan/auth?x=1", "_blank", "noopener");
  });

  it("n'ouvre rien quand l'adresse n'est pas https ou absente", async () => {
    for (const url of ["http://idp.example.lan/a", "javascript:alert(1)", null]) {
      const { ouvrirOnglet } = await lancer(url);
      expect(ouvrirOnglet).not.toHaveBeenCalled();
      demonter();
      vi.useRealTimers();
    }
  });

  it("étapes en échec : elles s'affichent, aucun onglet, aucune interrogation", async () => {
    const { m, ouvrirOnglet } = await lancer(null, false, [
      { id: "jwks", label: "Clés", level: "fail", detail: "Illisibles.", target: null },
    ]);
    expect(ouvrirOnglet).not.toHaveBeenCalled();
    expect(document.querySelector('[data-etape="jwks"]')).not.toBeNull();
    await pomper(10000);
    expect(lectures(m)).toBe(0);
  });

  it("interroge toutes les 2 s, ignore un résultat ancien, affiche la décision et recharge l'état", async () => {
    const { m } = await lancer("https://idp.example.lan/auth");
    m.reponses["GET " + TRIAL] = [
      json({ result: { ...RESULTAT, at: 100 } }),
      json({ result: { ...RESULTAT, at: 100 } }),
      json({ result: RESULTAT }),
    ];
    await pomper(2000);
    expect(lectures(m)).toBe(1);
    expect(el("#ent-trial-decision")).toBeNull();
    await pomper(2000);
    expect(lectures(m)).toBe(2);
    await pomper(2000);
    expect(lectures(m)).toBe(3);
    expect(el("#ent-trial-decision")?.textContent?.trim()).toBe("Connexion : alice");
    const liste = document.querySelector("[data-revendications]")!;
    expect(liste.closest("details")?.querySelector("summary")?.textContent?.trim()).toBe("Claims reçus");
    expect(new Map(lignesAffichees(liste)).get("Groupes")).toBe("absents ou illisibles");
    expect(liste.textContent).toContain("alice@example.lan (vérifié)");
    expect(liste.querySelector("b")).toBeNull();
    expect(document.querySelector("[data-avertissement-essai]")?.textContent).toBe("Groupes tronqués.");
    const lecturesEtat = m.appels.filter((a) => a === "GET /api/admin/auth").length;
    expect(lecturesEtat).toBeGreaterThan(1);
    await pomper(10000);
    expect(lectures(m)).toBe(3);
  });

  it("s'arrête au bout de 5 minutes avec un message", async () => {
    const { m } = await lancer("https://idp.example.lan/auth");
    m.reponses["GET " + TRIAL] = [json({ result: null })];
    await pomper(300000 + 4000);
    const n = lectures(m);
    expect(n).toBeGreaterThanOrEqual(100);
    expect(n).toBeLessThanOrEqual(151);
    expect(el("#ent-trial-erreur")?.textContent?.trim()).toBe("Test expiré ; relancer");
    await pomper(20000);
    expect(lectures(m)).toBe(n);
  });

  it("fermer le tiroir arrête l'interrogation", async () => {
    const { m } = await lancer("https://idp.example.lan/auth");
    m.reponses["GET " + TRIAL] = [json({ result: null })];
    await pomper(4000);
    const n = lectures(m);
    m.A.authFermer();
    await pomper(20000);
    expect(lectures(m)).toBe(n);
  });

  it("phrases de décision : création, refus en clair, jamais le texte du fournisseur", async () => {
    expect(phraseDecision({ outcome: "create", username: "bob", reason: null })).toBe("Création : bob");
    expect(phraseDecision({ outcome: "refuse", username: null, reason: "not_in_group" })).toBe(
      "Refus : aucun groupe requis",
    );
    expect(phraseDecision({ outcome: "refuse", username: null, reason: "<i>x</i>" as never })).toBe(
      "Refus : cause non précisée",
    );
    expect(phraseDecision({ outcome: "refuse", username: null, reason: "groups_unknown" })).toBe(
      "Refus : groupes absents ou illisibles",
    );
  });

  it("chaque raison que le serveur peut rendre à l'essai (liste fermée des contrats) a sa phrase dans la console ; une raison hors liste ne passe pas le schéma", () => {
    expect(Object.keys(RAISONS_ESSAI_PHRASES).sort()).toEqual([...new Set(RAISONS_ESSAI)].sort());
    for (const reason of RAISONS_ESSAI)
      for (const outcome of ["refuse", "error"] as const) {
        const p = phraseDecision({ outcome, username: null, reason });
        expect(p, reason).not.toContain("cause non précisée");
        expect(p, reason).toContain(RAISONS_ESSAI_PHRASES[reason]);
      }
    for (const reason of ["account_conflict", "name_invalid", "issuer_mismatch", "prelink_invalid"])
      expect(RAISONS_ESSAI, reason).toContain(reason);
    const brut = {
      ...RESULTAT,
      decision: { outcome: "refuse", username: null, reason: "texte du fournisseur" },
    };
    expect(schemaResultatEssaiBlanc.safeParse(brut).success).toBe(false);
  });

  it("échecs techniques : la cause, l'action à faire et l'étape ou le repli où la faire, sans détail interne", () => {
    const phrase = (reason: ResultatEssaiBlanc["decision"]["reason"]) =>
      phraseDecision({ outcome: "error", username: null, reason });
    expect(phrase("client_auth_rejected")).toBe(
      "Échec : authentification du client refusée ; vérifier le secret (Client) et Authentification client (Options avancées)",
    );
    expect(phrase("aud_untrusted")).toContain("retirer ces audiences chez le fournisseur");
    expect(phrase("alg_unexpected")).toContain("Signature du jeton (Options avancées)");
    expect(phrase("secret_missing")).toContain("(Client)");
    expect(phrase("code_rejected")).toContain("adresse de retour déclarée (Client)");
    expect(phrase("token_mismatch")).toContain("Émetteur (Fournisseur)");
    expect(phrase("unavailable")).toContain("revérifier l'émetteur (Fournisseur)");
    expect(phrase("prelink_invalid")).toContain("(Comptes à lier)");
    expect(phrase("settings_changed")).toContain("relancer le test");
    for (const r of RAISONS_ESSAI) {
      expect(RAISONS_ESSAI_PHRASES[r], r).not.toMatch(/lib:|OAUTH_|token_endpoint:|cause_/u);
      expect(RAISONS_ESSAI_PHRASES[r], r).not.toMatch(/section \d|carte « \d|Contrôler les réglages/u);
    }
  });

  it("décisions de compte : rattachement préparé avec preuve ou dispense, refus pour un compte nommé", () => {
    expect(phraseDecision({ outcome: "proof", username: "homonyme", reason: null })).toBe(
      "Lien après ancien mot de passe : homonyme (droits en baisse seulement)",
    );
    expect(phraseDecision({ outcome: "link", username: "jean", reason: null })).toBe(
      "Lien sans ancien mot de passe : jean",
    );
    expect(phraseDecision({ outcome: "refuse", username: "alice", reason: "suspended" })).toBe(
      "Refus pour alice : compte suspendu",
    );
    expect(phraseDecision({ outcome: "refuse", username: "homonyme", reason: "account_conflict" })).toBe(
      "Refus pour homonyme : compte local du même nom ; le lier (Comptes à lier)",
    );
  });

  it("nom pris par un compte déjà rattaché : pas de rattachement à préparer, mais l'action pour une personne à deux identités ; un compte local garde la sienne", async () => {
    const LOCAL = "Refus pour homonyme : compte local du même nom ; le lier (Comptes à lier)";
    const conflit = (conflict_linked?: boolean) =>
      phraseDecision({
        outcome: "refuse",
        username: "chloe-martin",
        reason: "account_conflict",
        ...(conflict_linked === undefined ? {} : { conflict_linked }),
      });
    expect(conflit(true)).toBe(
      "Refus pour chloe-martin : nom pris par un compte déjà lié (une identité par personne) ; renommer l'identifiant chez un fournisseur, ou supprimer le compte en trop (Comptes)",
    );
    expect(conflit(true)).not.toMatch(/local|Comptes à lier/u);
    expect(conflit(false)).toBe(LOCAL.replace("homonyme", "chloe-martin"));
    expect(conflit()).toBe(conflit(false));
    expect(
      phraseDecision({ outcome: "refuse", username: null, reason: "name_invalid", conflict_linked: true }),
    ).toBe(`Refus : ${RAISONS_ESSAI_PHRASES.name_invalid}`);
    const decision = { outcome: "refuse", username: "chloe-martin", reason: "account_conflict" };
    expect(schemaResultatEssaiBlanc.safeParse({ ...RESULTAT, decision }).success).toBe(true);
    expect(
      schemaResultatEssaiBlanc.safeParse({ ...RESULTAT, decision: { ...decision, conflict_linked: true } })
        .success,
    ).toBe(true);
    expect(
      schemaResultatEssaiBlanc.safeParse({ ...RESULTAT, decision: { ...decision, conflict_linked: "oui" } })
        .success,
    ).toBe(false);

    const { m } = await lancer("https://idp.example.lan/auth");
    m.reponses["GET " + TRIAL] = [
      json({ result: { ...RESULTAT, ok: false, decision: { ...decision, conflict_linked: true } } }),
    ];
    await pomper(2000);
    expect(el("#ent-trial-decision")?.textContent?.trim()).toBe(conflit(true));
  });

  it("refus : aucun rôle annoncé (les droits d'un refus ne sont pas rendus)", () => {
    expect(lignesDroits(null)).toEqual([]);
    const lisible = {
      roles_enabled: true,
      groups_enabled: false,
      readable: false,
      role: null,
      groups: [],
      missing_group_ids: [],
      admin_ignored: false,
    };
    expect(lignesDroits(lisible)).toEqual(["Groupes illisibles : rôle et groupes inchangés"]);
  });

  it("les revendications disent si le jeton prouve un second facteur et, sinon, ce qui manque selon les réglages", () => {
    const AMR = { required_acr: [], required_amr: ["pwd", "otp"], mfa_acr: [] };
    const ACR = { required_acr: ["loa-2", "loa-5"], required_amr: [], mfa_acr: ["loa-5"] };
    const LES_DEUX = { required_acr: [], required_amr: ["otp"], mfa_acr: ["loa-5"] };
    const RIEN = { required_acr: [], required_amr: [], mfa_acr: [] };
    const ligne = (
      c: Partial<NonNullable<ResultatEssaiBlanc["claims"]>>,
      e: Parameters<typeof lignesRevendications>[1] = ACR,
    ) => new Map(lignesRevendications({ ...RESULTAT.claims, ...c }, e)).get("2FA");
    const INSUFFISANTS = "amr insuffisants (mfa, mca, ou deux familles comme pwd et otp)";
    expect(ligne({ acr: "loa-5", second_factor: "acr" })).toBe("prouvée (acr)");
    expect(ligne({ acr: "1", amr: ["pwd", "otp"], second_factor: "amr" }, AMR)).toBe("prouvée (amr)");
    expect(ligne({ acr: "loa-2", second_factor: null })).toBe(
      `non prouvée : acr reçu non déclaré 2FA ; ${INSUFFISANTS}`,
    );
    expect(ligne({ acr: null, amr: [], second_factor: null })).toBe(
      "non prouvée : aucun acr reçu ; aucun amr reçu",
    );
    expect(ligne({ acr: "1", amr: ["pwd"], second_factor: null }, AMR)).toBe(`non prouvée : ${INSUFFISANTS}`);
    expect(ligne({ acr: "1", amr: [], second_factor: null }, AMR)).toBe("non prouvée : aucun amr reçu");
    expect(ligne({ acr: "1", amr: ["pwd"], second_factor: null }, LES_DEUX)).toBe(
      `non prouvée : acr reçu non déclaré 2FA ; ${INSUFFISANTS}`,
    );
    expect(ligne({ acr: "1", second_factor: null }, RIEN)).toBe("non prouvée : 2FA non exigée (Accès)");
    expect(new Map(lignesRevendications(RESULTAT.claims, ACR)).get("Groupes")).toBe("absents ou illisibles");
  });

  it("409 : détail affiché ; 409 avec canonical : phrase dédiée", async () => {
    const m = monter(etat({ providers: [OIDC] }));
    await ouvrir(m);
    m.reponses["POST " + TRIAL] = [json({ detail: "Désactivez d'abord le fournisseur." }, 409)];
    await clic("#ent-trial");
    expect(el("#ent-trial-erreur")?.textContent).toContain("Désactivez d'abord le fournisseur.");
    m.reponses["POST " + TRIAL] = [json({ detail: "Hôte", canonical: "https://elpis.example.lan" }, 409)];
    await clic("#ent-trial");
    expect(el("#ent-trial-erreur")?.textContent?.trim()).toBe(
      "Console à ouvrir depuis https://elpis.example.lan",
    );
  });

  it("la case « Activée » se dégrise quand l'état relu dit tested", async () => {
    const m = monter(etat({ providers: [OIDC] }));
    await ouvrir(m);
    expect(el("[data-etape-corps]")?.getAttribute("data-etape-corps")).toBe("4");
    expect(el<HTMLInputElement>("#ent-activer")?.disabled).toBe(true);
    expect(el("[data-raison-activer]")?.textContent?.trim()).toBe("Test requis");
    m.reponses["GET /api/admin/auth"] = [json(etat({ providers: [{ ...OIDC, tested: true }] }))];
    await m.A.loadEnterpriseAuth();
    await vider();
    expect(el<HTMLInputElement>("#ent-activer")?.disabled).toBe(false);
    expect(el("[data-raison-activer]")).toBeNull();
    expect(el("[data-teste]")?.textContent?.trim()).toBe("✓ Testé");
  });
});

describe("tiroir SSO : « Tester » toujours visible à l'étape 4", () => {
  it("grisé avec sa raison écrite : source activée, puis URL de base absente", async () => {
    const m = monter(etat({ providers: [{ ...OIDC, enabled: true, active: true, tested: true }] }));
    await ouvrir(m);
    expect(el("[data-etape-corps]")?.getAttribute("data-etape-corps")).toBe("4");
    expect(el<HTMLButtonElement>("#ent-trial")?.textContent?.trim()).toBe("Tester");
    expect(el<HTMLButtonElement>("#ent-trial")?.disabled).toBe(true);
    expect(el("[data-raison-essai]")?.textContent?.trim()).toBe("Désactiver d'abord");
    await clic("#ent-trial");
    expect(m.appels.some((a) => a.startsWith("POST " + TRIAL))).toBe(false);
    demonter();
    const sansAdresse = monter(etat({ public_url: "", providers: [OIDC] }));
    await ouvrir(sansAdresse);
    expect(el<HTMLButtonElement>("#ent-trial")?.disabled).toBe(true);
    expect(el("[data-raison-essai]")?.textContent?.trim()).toBe("URL de base manquante");
  });
});
