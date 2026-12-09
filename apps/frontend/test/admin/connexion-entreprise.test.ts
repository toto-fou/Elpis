// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/connexion-entreprise.test.ts — console › SSO OpenID Connect : carte d'état et prérequis, connexion locale au clic, sources, assistant en quatre étapes (création, identifiant déduit, secret en écriture seule, étapes stables, coches, raison de la case « Activée »), source active, erreurs du serveur, champs figés, confirmations. */
import { REGEX_ID_FOURNISSEUR } from "@elpis/contracts";
import { afterEach, describe, expect, it } from "vitest";

import { reinitialiserSuiviChargement } from "../../src/features/admin/suivi-chargement";
import { json, vider } from "../aides";
import {
  OIDC,
  clic,
  cocher,
  demonter,
  el,
  etape,
  etat as etatAide,
  monter,
  saisir,
  tous,
} from "./rattachement-aide";

const etat = (over: Record<string, unknown> = {}) => etatAide([], over);
const ACTIF = { ...OIDC, enabled: true, active: true, tested: true };
const PRET = { ...OIDC, tested: true };
const PREREQUIS = { public_url_https: true, cookie_secure: true, local_admins: 1 };
const ECARTE = "Actif : seuls le nom et la revérification sont enregistrés";
const texte = (sel: string): string => el(sel)?.textContent?.trim() ?? "";
/** Annonces de la page : les toasts, sans celui d'un chargeur voisin que le faux serveur ne sert pas. */
const annonces = (m: { toasts: string[] }): string[] =>
  m.toasts.filter((t) => !t.startsWith("Liste des moteurs"));
const etapeCourante = (): string | null | undefined =>
  el('[aria-current="step"]')?.getAttribute("data-etape");
const faites = (): (string | null)[] =>
  tous("[data-etape]")
    .filter((n) => n.querySelector(".sr-only"))
    .map((n) => n.getAttribute("data-etape"));

/** Ce qu'entend un lecteur d'écran : le texte sans les éléments cachés (aria-hidden). */
function lu(n: Element | null): string {
  const copie = n?.cloneNode(true) as Element | undefined;
  copie?.querySelectorAll('[aria-hidden="true"]').forEach((x) => x.remove());
  return (copie?.textContent ?? "").replace(/\s+/gu, " ").trim();
}

afterEach(() => {
  demonter();
  reinitialiserSuiviChargement();
});

async function ouvrir(m: ReturnType<typeof monter>): Promise<void> {
  await m.A.loadEnterpriseAuth();
  await vider();
}

async function modifier(m: ReturnType<typeof monter>, id = "sso"): Promise<void> {
  m.A.authModifier(id);
  await vider();
}

describe("SSO OpenID Connect : page vide", () => {
  it("dit « SSO inactif », liste les prérequis manquants et « Aucune source »", async () => {
    const m = monter(
      etat({ prerequisites: { public_url_https: false, cookie_secure: false, local_admins: 0 } }),
    );
    expect(m.hote.querySelector('[aria-busy="true"]')).not.toBeNull();
    await ouvrir(m);
    expect(texte("#ent-etat .adm-card__title")).toBe("SSO inactif");
    expect(texte("[data-etat-page]")).toBe("");
    expect(tous("[data-prerequis] .sr-only").map((n) => n.textContent?.trim())).toEqual([
      ": condition manquante",
      ": condition manquante",
      ": condition manquante",
    ]);
    expect(texte("#ent-fournisseurs .adm-empty")).toBe("Aucune source");
  });

  it("cartes dans l'ordre du parcours : état, sources, comptes à lier, connexion locale", async () => {
    const m = monter();
    await ouvrir(m);
    const titres = tous(".adm-card__title").map((n) => n.textContent?.trim());
    expect(titres).toEqual([
      "SSO inactif",
      "Sources d'authentification",
      "Comptes à lier",
      "Connexion locale",
    ]);
    expect(el("#ent-etat #ent-url-puce")).not.toBeNull();
    expect(el("#ent-fournisseurs #ent-ajouter")).not.toBeNull();
    expect(el("#ent-comptes #ent-prelien-ajouter")).not.toBeNull();
    expect(tous("#ent-local [data-mode]").map((n) => n.textContent?.trim())).toEqual([
      "Tous",
      "Admins seuls",
    ]);
    expect(el("#ent-enregistrer-mode")).toBeNull();
  });

  it("prérequis manquants : l'URL de base se saisit d'office, HTTPS et Admin local ouvrent leur page", async () => {
    const m = monter(
      etat({
        public_url: "",
        prerequisites: { public_url_https: false, cookie_secure: false, local_admins: 0 },
      }),
    );
    await ouvrir(m);
    expect(el("#ent-etat #ent-url")).not.toBeNull();
    expect(el("#ent-url-puce")?.getAttribute("aria-expanded")).toBe("true");
    expect(el("#ent-url-puce")?.getAttribute("aria-controls")).toBe("ent-url-edition");
    await clic("#ent-ouvrir-https");
    expect(m.A.adminTab.value).toBe("https");
    m.A.adminTab.value = "oidc";
    await vider();
    await clic("#ent-ouvrir-comptes");
    expect(m.A.adminTab.value).toBe("accounts");
  });

  it("prérequis réunis : mêmes puces, mêmes boutons ; l'URL de base s'édite au clic sur sa puce", async () => {
    const m = monter();
    await ouvrir(m);
    expect(tous("[data-prerequis]").map((n) => n.getAttribute("data-prerequis"))).toEqual([
      "public_url",
      "https",
      "local_admin",
    ]);
    expect(tous("[data-prerequis] .sr-only").map((n) => n.textContent?.trim())).toEqual([
      ": condition remplie",
      ": condition remplie",
      ": condition remplie",
    ]);
    for (const sel of ["#ent-url-puce", "#ent-ouvrir-https", "#ent-ouvrir-comptes"])
      expect(el<HTMLButtonElement>(sel)?.disabled, sel).toBe(false);
    expect(el("#ent-url")).toBeNull();
    expect(el("#ent-url-puce")?.getAttribute("aria-expanded")).toBe("false");
    await clic("#ent-url-puce");
    expect(el<HTMLInputElement>("#ent-url")?.value).toBe("https://elpis.example.lan");
    expect(el("#ent-url-puce")?.getAttribute("aria-expanded")).toBe("true");
  });

  it("« Admins seuls » au clic demande une confirmation ; annulée, rien ne part et « Tous » reste actif", async () => {
    const m = monter(etat({ providers: [ACTIF] }));
    await ouvrir(m);
    m.refuser();
    await clic('[data-mode="admins"]');
    expect(m.confirmations).toEqual(["Connexion locale réservée aux administrateurs"]);
    expect(m.appels.some((a) => a.startsWith("PUT"))).toBe(false);
    expect(m.A.authMode.value).toBe("all");
    expect(el('[data-mode="all"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(el('[data-mode="admins"]')?.getAttribute("aria-pressed")).toBe("false");
  });

  it("« Admins seuls » confirmé : seul le mode part, puis il est actif", async () => {
    const m = monter(etat({ providers: [ACTIF] }));
    m.reponses["PUT /api/admin/auth/settings"] = [
      json(etat({ providers: [ACTIF], local: { mode: "admins" } })),
    ];
    await ouvrir(m);
    await clic('[data-mode="admins"]');
    expect(m.confirmations).toEqual(["Connexion locale réservée aux administrateurs"]);
    expect(m.corps["PUT /api/admin/auth/settings"]).toEqual([{ local: { mode: "admins" } }]);
    expect(el('[data-mode="admins"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(el('[data-mode="all"]')?.getAttribute("aria-pressed")).toBe("false");
  });

  it("sans source active, « Admins seuls » est grisé avec sa raison en title, rien ne part", async () => {
    const m = monter(etat({ providers: [OIDC] }));
    await ouvrir(m);
    const admins = el<HTMLButtonElement>('[data-mode="admins"]');
    expect(admins?.disabled).toBe(true);
    expect(admins?.title).toBe("Aucune source active");
    await clic('[data-mode="admins"]');
    m.A.authMode.value = "admins";
    expect(await m.A.authEnregistrerReglages("mode")).toBe(false);
    expect(m.confirmations).toEqual([]);
    expect(m.appels.some((a) => a.startsWith("PUT"))).toBe(false);
  });

  it("« Admins seuls » déjà enregistré sans source active : avertissement, retour à « Tous » au clic sans confirmation", async () => {
    const m = monter(etat({ local: { mode: "admins" } }));
    m.reponses["PUT /api/admin/auth/settings"] = [json(etat())];
    await ouvrir(m);
    expect(texte("[data-mode-aide]")).toBe("⚠ Admins seuls connectés : aucune source active");
    expect(el<HTMLButtonElement>('[data-mode="all"]')?.disabled).toBe(false);
    await clic('[data-mode="all"]');
    expect(m.confirmations).toEqual([]);
    expect(m.corps["PUT /api/admin/auth/settings"]).toEqual([{ local: { mode: "all" } }]);
    expect(el("[data-mode-aide]")).toBeNull();
  });

  it("enregistre l'URL de base et recharge l'état de la réponse", async () => {
    const m = monter();
    m.reponses["PUT /api/admin/auth/settings"] = [json(etat({ public_url: "https://autre.example.lan" }))];
    await ouvrir(m);
    await clic("#ent-url-puce");
    expect(el<HTMLButtonElement>("#ent-enregistrer-url")?.disabled).toBe(true);
    await saisir("#ent-url", "https://autre.example.lan");
    await clic("#ent-enregistrer-url");
    expect(m.corps["PUT /api/admin/auth/settings"]).toEqual([{ public_url: "https://autre.example.lan" }]);
    expect(m.A.authEtat.value?.public_url).toBe("https://autre.example.lan");
    expect(m.A.authUrlModifiee.value).toBe(false);
    expect(el("#ent-url")).toBeNull();
    expect(texte("#ent-url-puce")).toContain("https://autre.example.lan");
  });

  it("chaque carte n'envoie que son champ : l'URL saisie reste à l'écran après le changement de mode", async () => {
    const m = monter(etat({ local: { mode: "admins" } }));
    m.reponses["PUT /api/admin/auth/settings"] = [json(etat())];
    await ouvrir(m);
    await clic("#ent-url-puce");
    await saisir("#ent-url", "https://b.lan");
    await clic('[data-mode="all"]');
    expect(m.corps["PUT /api/admin/auth/settings"]).toEqual([{ local: { mode: "all" } }]);
    expect(m.A.authMode.value).toBe("all");
    expect(el<HTMLInputElement>("#ent-url")?.value).toBe("https://b.lan");
    expect(m.A.authUrlModifiee.value).toBe(true);
    expect(el<HTMLButtonElement>("#ent-enregistrer-url")?.disabled).toBe(false);
  });

  it("URL de base figée par une source activée : la raison est écrite sous le champ", async () => {
    const m = monter(etat({ providers: [ACTIF] }));
    await ouvrir(m);
    await clic("#ent-url-puce");
    expect(el<HTMLInputElement>("#ent-url")?.disabled).toBe(true);
    expect(el<HTMLInputElement>("#ent-url")?.title).toBe("Verrouillé : source active");
    expect(texte("[data-url-aide]")).toBe("Verrouillé : source active");
    expect(el<HTMLButtonElement>("#ent-enregistrer-url")?.disabled).toBe(true);
  });
});

describe("SSO OpenID Connect : liste des fournisseurs", () => {
  it("statuts Actif, Éteint et Inopérant ; un inopérant porte sa raison dans sa ligne", async () => {
    const m = monter(
      etat({
        providers: [
          { ...ACTIF, id: "a", label: "Actif" },
          { ...OIDC, id: "b", label: "Éteint" },
          { ...OIDC, id: "c", label: "Cassé", enabled: true, active: false, tested: false },
        ],
      }),
    );
    await ouvrir(m);
    const pastille = (id: string) => texte(`[data-fournisseur="${id}"] .adm-pill`);
    expect([pastille("a"), pastille("b"), pastille("c")]).toEqual(["Actif", "Éteint", "Inopérant"]);
    expect(texte('[data-fournisseur="c"] [data-raison-inoperant]')).toBe("· Test à refaire");
    expect(el('[data-fournisseur="a"] [data-raison-inoperant]')).toBeNull();
    expect(el('[data-fournisseur="b"] [data-raison-inoperant]')).toBeNull();
    expect(m.hote.textContent).not.toContain("À tester");
  });
});

describe("SSO OpenID Connect : création", () => {
  it("SSO OpenID Connect : corps, adresses à déclarer et Copier ; la source est créée en sortant de l'étape Client", async () => {
    const m = monter();
    m.reponses["POST /api/admin/auth/providers"] = [json(etat({ providers: [OIDC] }))];
    await ouvrir(m);
    await clic("#ent-ajouter");
    await etape(2);
    expect(el("#ent-retour")).toBeNull();
    expect(tous("[data-adresse-manque]").map((n) => n.textContent?.trim())).toEqual([
      "Identifiant manquant",
      "Identifiant manquant",
    ]);
    expect(el("[data-copier-retour]")).toBeNull();
    await etape(1);
    await saisir("#ent-id", "sso");
    await saisir("#ent-label", "SSO siège");
    await saisir("#ent-issuer", "https://sso.example.lan/realms/x");
    await etape(2);
    await saisir("#ent-client", "elpis");
    expect(el("#ent-retour")?.textContent).toBe("https://elpis.example.lan/api/auth/oidc/sso/callback");
    expect(el("#ent-deconnexion")?.textContent).toBe(
      "https://elpis.example.lan/api/auth/oidc/sso/backchannel-logout",
    );
    expect(el("[data-adresse-manque]")).toBeNull();
    expect(el<HTMLButtonElement>("[data-copier-retour]")?.disabled).toBe(false);
    expect(m.appels.some((a) => !a.startsWith("GET"))).toBe(false);
    await clic("#ent-suivant");
    const [creation] = m.corps["POST /api/admin/auth/providers"] ?? [];
    expect(creation).toMatchObject({
      id: "sso",
      type: "oidc",
      issuer: "https://sso.example.lan/realms/x",
      client_id: "elpis",
    });
    expect(m.appels).not.toContain("PUT /api/admin/auth/providers/sso/secret");
    expect(annonces(m)).toEqual(["Source ajoutée"]);
    expect(etapeCourante()).toBe("3");
  });

  it("sans URL de base, aucune adresse à déclarer : la ligne dit ce qui manque", async () => {
    const m = monter(etat({ public_url: "" }));
    await ouvrir(m);
    await clic("#ent-ajouter");
    await saisir("#ent-id", "sso");
    await etape(2);
    expect(el("#ent-retour")).toBeNull();
    expect(tous("[data-adresse-manque]").map((n) => n.textContent?.trim())).toEqual([
      "URL de base manquante",
      "URL de base manquante",
    ]);
    expect(el("[data-copier-deconnexion]")).toBeNull();
  });

  it("l'identifiant est déduit du libellé tant qu'il n'est pas saisi, puis ne bouge plus", async () => {
    const m = monter();
    await ouvrir(m);
    await clic("#ent-ajouter");
    await saisir("#ent-label", "SSO Siège Été 2026 !");
    expect(el<HTMLInputElement>("#ent-id")?.value).toBe("sso-siege-ete-2026");
    await saisir("#ent-label", "  --Annuaire  central--  ");
    expect(el<HTMLInputElement>("#ent-id")?.value).toBe("annuaire-central");
    await saisir("#ent-label", "x".repeat(40));
    expect(el<HTMLInputElement>("#ent-id")?.value).toBe("x".repeat(31));
    await saisir("#ent-id", "perso");
    await saisir("#ent-label", "Autre libellé");
    expect(el<HTMLInputElement>("#ent-id")?.value).toBe("perso");
    await etape(2);
    expect(el("#ent-retour")?.textContent).toBe("https://elpis.example.lan/api/auth/oidc/perso/callback");
  });

  it("un fournisseur enregistré garde son identifiant quand le libellé change", async () => {
    const m = monter(etat({ providers: [OIDC] }));
    await ouvrir(m);
    await modifier(m);
    await etape(1);
    await saisir("#ent-label", "Tout autre nom");
    expect(el<HTMLInputElement>("#ent-id")?.value).toBe("sso");
    expect(el<HTMLInputElement>("#ent-id")?.disabled).toBe(true);
  });

  it("un identifiant invalide n'écrit aucune adresse et le dit", async () => {
    const m = monter();
    await ouvrir(m);
    await clic("#ent-ajouter");
    await saisir("#ent-id", "SSO Siège");
    await etape(2);
    expect(el("#ent-retour")).toBeNull();
    expect(texte("[data-adresse-manque]")).toBe("Identifiant invalide : a-z, 0-9 et tirets, 31 au plus");
  });

  it("un champ obligatoire vide n'est pas envoyé : l'étape ne change pas et la raison est écrite", async () => {
    const m = monter();
    await ouvrir(m);
    await clic("#ent-ajouter");
    await etape(4);
    expect(m.appels.some((a) => a.startsWith("POST"))).toBe(false);
    expect(texte("[data-tiroir-erreur]")).toBe("Identifiant manquant");
    expect(etapeCourante()).toBe("1");
    expect(el('[data-etape-corps="1"]')).not.toBeNull();
  });
});

describe("SSO OpenID Connect : fournisseur existant", () => {
  it("le secret enregistré n'est jamais réaffiché ni renvoyé à l'enregistrement", async () => {
    const m = monter(etat({ providers: [OIDC] }));
    m.reponses["PUT /api/admin/auth/providers/sso"] = [json(etat({ providers: [OIDC] }))];
    await ouvrir(m);
    m.hote.querySelector<HTMLButtonElement>('button[aria-label="Modifier SSO siège"]')?.click();
    await vider();
    await etape(2);
    const champ = el<HTMLInputElement>("#ent-secret");
    expect(champ?.value).toBe("");
    expect(champ?.placeholder).toBe("Inchangé");
    expect(texte("#ent-secret-etat")).toBe("Enregistré");
    await saisir("#ent-client", "elpis-2");
    await clic("#ent-suivant");
    const [envoi] = m.corps["PUT /api/admin/auth/providers/sso"] ?? [];
    expect(envoi).toMatchObject({ client_id: "elpis-2" });
    expect(envoi).not.toHaveProperty("secret");
    expect(envoi).not.toHaveProperty("id");
    expect(envoi).not.toHaveProperty("enabled");
    expect(m.appels).not.toContain("PUT /api/admin/auth/providers/sso/secret");
    expect(etapeCourante()).toBe("3");
  });

  it("la case « Activée » est grisée tant que la source n'est pas testée", async () => {
    const m = monter(etat({ providers: [OIDC] }));
    await ouvrir(m);
    await modifier(m);
    expect(etapeCourante()).toBe("4");
    const c = el<HTMLInputElement>("#ent-activer");
    expect(c?.disabled).toBe(true);
    expect(c?.checked).toBe(false);
    expect(texte("[data-raison-activer]")).toBe("Test requis");
    await cocher(c);
    expect(c?.checked).toBe(false);
    expect(m.appels.some((a) => a.includes("/enable"))).toBe(false);
  });

  it("le message d'un 409 du serveur est affiché tel quel, l'étape ne change pas", async () => {
    const m = monter(etat({ providers: [OIDC] }));
    m.reponses["PUT /api/admin/auth/providers/sso"] = [
      json({ detail: "Ce réglage ne se modifie plus : des comptes sont rattachés à ce fournisseur." }, 409),
    ];
    await ouvrir(m);
    await modifier(m);
    await etape(1);
    await saisir("#ent-label", "Autre nom");
    await clic("#ent-suivant");
    expect(m.appels).toContain("PUT /api/admin/auth/providers/sso");
    expect(texte("[data-tiroir-erreur]")).toContain("des comptes sont rattachés à ce fournisseur");
    expect(etapeCourante()).toBe("1");
    expect(el<HTMLInputElement>("#ent-label")?.value).toBe("Autre nom");
  });

  it("des comptes rattachés figent l'émetteur, l'identifiant client et le claim sujet avec leur raison en title", async () => {
    const m = monter(etat({ providers: [{ ...OIDC, identities: 3 }] }));
    await ouvrir(m);
    await modifier(m);
    expect(texte("[data-etat-tiroir]")).toBe("Émetteur, ID client et claim sujet figés : comptes liés");
    expect(el<HTMLButtonElement>("#ent-supprimer")?.disabled).toBe(true);
    expect(el<HTMLButtonElement>("#ent-supprimer")?.title).toBe("Comptes liés : les détacher (Comptes)");
    await etape(1);
    expect(el<HTMLInputElement>("#ent-issuer")?.disabled).toBe(true);
    expect(el<HTMLInputElement>("#ent-issuer")?.title).toBe("Figé : comptes liés");
    expect(el<HTMLInputElement>("#ent-label")?.disabled).toBe(false);
    expect(el<HTMLInputElement>("#ent-id")?.disabled).toBe(true);
    expect(el<HTMLInputElement>("#ent-id")?.title).toBe("Figé : dans les adresses déclarées");
    await etape(2);
    expect(el<HTMLInputElement>("#ent-client")?.disabled).toBe(true);
    expect(el<HTMLInputElement>("#ent-client")?.title).toBe("Figé : comptes liés");
    await etape(3);
    expect(el<HTMLInputElement>("#ent-sujet")?.disabled).toBe(true);
    expect(el<HTMLInputElement>("#ent-sujet")?.title).toBe("Figé : comptes liés");
    expect(m.A.authFige("subject_claim")).toBe("Figé : comptes liés");
    expect(m.A.authFige("label")).toBe("");
  });

  it("une source active : nom et revérification modifiables, le reste grisé avec sa raison en title, case « Activée » cochée", async () => {
    const m = monter(etat({ providers: [ACTIF] }));
    await ouvrir(m);
    expect(texte("#ent-etat .adm-card__title")).toBe("SSO actif");
    await modifier(m);
    expect(etapeCourante()).toBe("4");
    expect(texte("[data-etat-tiroir]")).toBe("Verrouillé : actif (nom et revérification modifiables)");
    expect(el("#ent-activer")).toBeNull();
    expect(el<HTMLInputElement>("#ent-desactiver")?.checked).toBe(true);
    expect(el<HTMLInputElement>("#ent-desactiver")?.disabled).toBe(false);
    expect(el<HTMLButtonElement>("#ent-supprimer")?.disabled).toBe(true);
    expect(el<HTMLButtonElement>("#ent-supprimer")?.title).toBe("Désactiver d'abord");
    const figes: Record<number, string[]> = {
      1: ["#ent-issuer"],
      2: ["#ent-client", "#ent-secret"],
      3: [
        "#ent-claim-groupes",
        "#ent-groupe",
        "#ent-acr",
        "#ent-mfa-acr",
        "#ent-amr",
        "#ent-ca",
        "#ent-roles-actif",
      ],
    };
    for (const n of [1, 2, 3]) {
      await etape(n);
      for (const sel of figes[n] ?? []) {
        expect(el<HTMLInputElement>(sel)?.disabled, sel).toBe(true);
        expect(el<HTMLInputElement>(sel)?.title, sel).toBe("Verrouillé : actif");
      }
      if (n === 1) expect(el<HTMLInputElement>("#ent-label")?.disabled).toBe(false);
      if (n === 2) expect(el<HTMLButtonElement>("#ent-secret-supprimer")?.disabled).toBe(true);
      if (n === 3) expect(el<HTMLInputElement>("#ent-fraicheur")?.disabled).toBe(false);
    }
    expect(m.A.authFige("issuer")).toBe("Verrouillé : actif");
    expect(m.A.authFige("label")).toBe("");
    expect(m.A.authFige("freshness_days")).toBe("");
    expect(m.appels.some((a) => a.startsWith("PUT"))).toBe(false);
  });

  it("une source active : changer d'étape n'envoie que le nom et la revérification modifiés", async () => {
    const m = monter(etat({ providers: [ACTIF] }));
    m.reponses["PUT /api/admin/auth/providers/sso"] = [
      json(etat({ providers: [{ ...ACTIF, label: "Nouveau nom" }] })),
      json(etat({ providers: [{ ...ACTIF, label: "Nouveau nom", freshness_days: 30 }] })),
    ];
    await ouvrir(m);
    await modifier(m);
    await etape(1);
    await saisir("#ent-label", " Nouveau nom ");
    await etape(3);
    await saisir("#ent-fraicheur", "30");
    await etape(4);
    expect(m.corps["PUT /api/admin/auth/providers/sso"]).toEqual([
      { label: "Nouveau nom" },
      { freshness_days: 30 },
    ]);
    expect(m.mots).toEqual([]);
    expect(etapeCourante()).toBe("4");
    expect(m.A.authTiroir.value).not.toBeNull();
  });

  it("un nombre saisi dans un champ numérique part en entier", async () => {
    const m = monter(etat({ providers: [OIDC] }));
    m.reponses["PUT /api/admin/auth/providers/sso"] = [json(etat({ providers: [OIDC] }))];
    await ouvrir(m);
    await modifier(m);
    await etape(3);
    await saisir("#ent-fraicheur", "21");
    await etape(4);
    expect(m.corps["PUT /api/admin/auth/providers/sso"]?.[0]).toMatchObject({ freshness_days: 21 });
  });

  it("une source active inchangée : parcourir les étapes ne renvoie rien", async () => {
    const m = monter(etat({ providers: [ACTIF] }));
    await ouvrir(m);
    await modifier(m);
    await etape(1);
    for (const n of ["2", "3", "4"]) {
      await clic("#ent-suivant");
      expect(etapeCourante()).toBe(n);
    }
    expect(m.appels.some((a) => a.startsWith("PUT"))).toBe(false);
  });

  it("décocher « Activée » demande une confirmation qui dit que les sessions seront fermées ; refusée, rien ne part et la case reste cochée", async () => {
    const m = monter(etat({ providers: [ACTIF] }));
    m.reponses["POST /api/admin/auth/providers/sso/disable"] = [json(etat({ providers: [OIDC] }))];
    await ouvrir(m);
    await modifier(m);
    m.refuser();
    await cocher(el<HTMLInputElement>("#ent-desactiver"));
    expect(m.confirmations).toEqual(["Désactiver ce fournisseur"]);
    expect(m.messages).toEqual([
      "Les sessions des comptes rattachés à « SSO siège » seront fermées : ces personnes devront se reconnecter autrement.",
    ]);
    expect(m.appels).not.toContain("POST /api/admin/auth/providers/sso/disable");
    expect(m.A.authFournisseur.value?.active).toBe(true);
    expect(el<HTMLInputElement>("#ent-desactiver")?.checked).toBe(true);
  });

  it("décocher « Activée » confirmé envoie la demande et reprend l'état rendu", async () => {
    const m = monter(etat({ providers: [ACTIF] }));
    m.reponses["POST /api/admin/auth/providers/sso/disable"] = [json(etat({ providers: [OIDC] }))];
    await ouvrir(m);
    await modifier(m);
    await cocher(el<HTMLInputElement>("#ent-desactiver"));
    expect(m.appels).toContain("POST /api/admin/auth/providers/sso/disable");
    expect(m.A.authActifs.value).toHaveLength(0);
    expect(el<HTMLInputElement>("#ent-activer")?.checked).toBe(false);
    expect(el("#ent-desactiver")).toBeNull();
  });

  it("supprimer demande de taper l'identifiant, puis recharge", async () => {
    const m = monter(etat({ providers: [OIDC] }));
    m.reponses["DELETE /api/admin/auth/providers/sso"] = [json({ ok: true })];
    m.reponses["GET /api/admin/auth"] = [json(etat({ providers: [OIDC] })), json(etat())];
    await ouvrir(m);
    await modifier(m);
    m.refuser();
    await clic("#ent-supprimer");
    expect(m.mots).toEqual(["sso"]);
    expect(m.appels).not.toContain("DELETE /api/admin/auth/providers/sso");
  });

  it("un fournisseur illisible est listé, jamais actif, et seulement supprimable", async () => {
    const m = monter(
      etat({
        invalid_providers: [
          { id: "vieux", label: "Ancien", enabled: true },
          { id: null, label: null, enabled: false },
        ],
      }),
    );
    m.reponses["DELETE /api/admin/auth/providers/vieux"] = [json({ ok: true })];
    await ouvrir(m);
    expect(m.hote.textContent).toContain("Illisible");
    expect(texte("#ent-etat .adm-card__title")).toBe("SSO inactif");
    const supprimer = [...m.hote.querySelectorAll("button")].filter((b) =>
      b.textContent?.includes("Supprimer"),
    );
    expect(supprimer).toHaveLength(1);
    supprimer[0]?.click();
    await vider();
    expect(m.mots).toEqual(["vieux"]);
    expect(m.appels).toContain("DELETE /api/admin/auth/providers/vieux");
  });
});

describe("SSO OpenID Connect : panneau stable", () => {
  /** Contrôles de l'étape affichée ; la case « Activée » compte pour un emplacement, les pastilles de groupes et « Supprimer » le secret (selon qu'il est enregistré) sont du contenu. */
  const controles = (): string[] =>
    tous(
      "[data-etape-corps] input, [data-etape-corps] select, [data-etape-corps] textarea, [data-etape-corps] button",
    )
      .filter((n) => !n.getAttribute("aria-label")?.startsWith("Retirer") && n.id !== "ent-secret-supprimer")
      .map((n) => {
        const id = n.id === "ent-activer" || n.id === "ent-desactiver" ? "bascule" : n.id;
        return `${n.tagName}#${id}[${n.getAttribute("type") ?? ""}]`;
      });
  const barre = (): string[] =>
    tous("[data-etape]").map((n) => `${n.getAttribute("data-etape")} ${lu(n).replace(" : faite", "")}`);
  async function plan(): Promise<{ barre: string[]; etapes: string[][] }> {
    const etapes: string[][] = [];
    for (const n of [1, 2, 3, 4]) {
      await etape(n);
      etapes.push(controles());
    }
    return { barre: barre(), etapes };
  }

  it("nouvelle, enregistrée et active : chaque étape montre les mêmes contrôles, et la barre d'étapes est la même", async () => {
    const neuf = monter();
    neuf.reponses["POST /api/admin/auth/providers"] = [json(etat({ providers: [OIDC] }))];
    await ouvrir(neuf);
    await clic("#ent-ajouter");
    await saisir("#ent-id", "sso");
    await saisir("#ent-label", "SSO siège");
    await saisir("#ent-issuer", "https://sso.example.lan/realms/x");
    await etape(2);
    await saisir("#ent-client", "elpis");
    const a = await plan();
    expect(neuf.corps["POST /api/admin/auth/providers"]).toHaveLength(1);
    demonter();
    const enregistre = monter(etat({ providers: [OIDC] }));
    await ouvrir(enregistre);
    await modifier(enregistre);
    const b = await plan();
    demonter();
    const actif = monter(etat({ providers: [ACTIF] }));
    await ouvrir(actif);
    await modifier(actif);
    const c = await plan();
    expect(a.barre).toEqual(["1 Fournisseur", "2 Client", "3 Accès", "4 Activation"]);
    expect(b).toEqual(a);
    expect(c).toEqual(a);
    expect(a.etapes.flat().length).toBeGreaterThan(30);
    expect(tous("[data-bascule] input")).toHaveLength(1);
    expect(actif.appels.some((x) => x.startsWith("PUT"))).toBe(false);
  });

  it("nouvelle, enregistrée et active : chaque champ grisé d'une étape porte sa raison en title, la case « Activée » la sienne", async () => {
    const sansRaison: string[] = [];
    const relever = async (nom: string, etapes: number[]): Promise<void> => {
      for (const n of etapes) {
        await etape(n);
        const champs = tous<HTMLInputElement>(
          "[data-etape-corps] input, [data-etape-corps] select, [data-etape-corps] textarea",
        );
        for (const c of champs) {
          if (!c.disabled) continue;
          const raison = c.closest("[data-bascule]") ? texte("[data-raison-activer]") : c.title;
          if (raison === "")
            sansRaison.push(`${nom} ${n} ${c.id || c.closest("label")?.textContent?.trim()}`);
        }
      }
    };
    const neuf = monter();
    await ouvrir(neuf);
    await clic("#ent-ajouter");
    await relever("nouvelle", [1, 2]);
    demonter();
    const enregistre = monter(etat({ providers: [{ ...OIDC, identities: 2 }] }));
    await ouvrir(enregistre);
    await modifier(enregistre);
    await relever("enregistrée", [1, 2, 3, 4]);
    demonter();
    const actif = monter(etat({ providers: [ACTIF] }));
    await ouvrir(actif);
    await modifier(actif);
    await relever("active", [1, 2, 3, 4]);
    expect(sansRaison).toEqual([]);
  });

  const OUVERTURES = [
    ["nouvelle", null, [], "1"],
    ["sans secret", { ...OIDC, has_secret: false }, ["1", "3"], "2"],
    ["sans valeur requise", { ...OIDC, required_groups: [] }, ["1", "2"], "3"],
    ["prête, éteinte", OIDC, ["1", "2", "3"], "4"],
    ["active", ACTIF, ["1", "2", "3", "4"], "4"],
  ] as const;
  for (const [nom, p, coches, ouverte] of OUVERTURES)
    it(`source ${nom} : coches d'après les réglages enregistrés, ouverte sur l'étape ${ouverte}`, async () => {
      const m = monter(etat({ providers: p ? [p] : [] }));
      await ouvrir(m);
      if (p) await modifier(m);
      else await clic("#ent-ajouter");
      expect(faites()).toEqual(coches);
      expect(etapeCourante()).toBe(ouverte);
      expect(el(`[data-etape-corps="${ouverte}"]`)).not.toBeNull();
    });

  it("une coche suit les réglages enregistrés, pas la saisie", async () => {
    const m = monter(etat({ providers: [{ ...OIDC, has_secret: false }] }));
    m.reponses["PUT /api/admin/auth/providers/sso"] = [
      json(etat({ providers: [{ ...OIDC, has_secret: false }] })),
    ];
    m.reponses["PUT /api/admin/auth/providers/sso/secret"] = [json(etat({ providers: [OIDC] }))];
    await ouvrir(m);
    await modifier(m);
    await saisir("#ent-secret", "s3cret");
    expect(faites()).toEqual(["1", "3"]);
    await clic("#ent-suivant");
    expect(m.corps["PUT /api/admin/auth/providers/sso/secret"]).toEqual([{ secret: "s3cret" }]);
    expect(faites()).toEqual(["1", "2", "3"]);
    expect(etapeCourante()).toBe("3");
  });

  it("nouvelle source : Vérifier attend l'émetteur ; l'étape Activation n'est atteinte qu'après la création, sa case grisée avec sa raison", async () => {
    const m = monter();
    m.reponses["POST /api/admin/auth/providers"] = [
      json(etat({ providers: [{ ...OIDC, has_secret: false, required_groups: [] }] })),
    ];
    await ouvrir(m);
    await clic("#ent-ajouter");
    expect(texte("#ent-tiroir-titre")).toBe("Nouvelle source");
    expect(el("[data-etat-pastille]")).toBeNull();
    expect(el("#ent-supprimer")).toBeNull();
    expect(el<HTMLButtonElement>("#ent-tester")?.disabled).toBe(true);
    await saisir("#ent-issuer", "https://sso.example.lan/realms/x");
    expect(el<HTMLButtonElement>("#ent-tester")?.disabled).toBe(false);
    await etape(4);
    expect(etapeCourante()).toBe("1");
    expect(m.appels.some((a) => a.startsWith("POST"))).toBe(false);
    await saisir("#ent-label", "SSO siège");
    await saisir("#ent-id", "sso");
    await etape(2);
    await saisir("#ent-client", "elpis");
    await etape(4);
    expect(etapeCourante()).toBe("4");
    expect(annonces(m)).toEqual(["Source ajoutée"]);
    expect(el<HTMLButtonElement>("#ent-trial")?.disabled).toBe(false);
    expect(el("[data-raison-essai]")).toBeNull();
    expect(el<HTMLInputElement>("#ent-activer")?.disabled).toBe(true);
    expect(texte("[data-raison-activer]")).toBe("Valeur requise manquante");
    expect(texte("[data-etat-pastille]")).toBe("Éteint");
    expect(el<HTMLButtonElement>("#ent-supprimer")?.disabled).toBe(false);
    await etape(3);
    expect(texte("[data-aide-second-facteur]")).toBe("· ⚠ Aucune 2FA garantie");
  });

  const CAS = [
    {
      id: "public_url",
      etat: etat({
        public_url: "",
        providers: [PRET],
        prerequisites: { ...PREREQUIS, public_url_https: false },
      }),
      raison: "URL de base manquante",
    },
    {
      id: "https",
      etat: etat({ providers: [PRET], prerequisites: { ...PREREQUIS, cookie_secure: false } }),
      raison: "HTTPS inactif",
    },
    {
      id: "local_admin",
      etat: etat({ providers: [PRET], prerequisites: { ...PREREQUIS, local_admins: 0 } }),
      raison: "Aucun admin local",
    },
    {
      id: "required_group",
      etat: etat({ providers: [{ ...PRET, required_groups: [] }] }),
      raison: "Valeur requise manquante",
    },
    {
      id: "secret",
      etat: etat({ providers: [{ ...PRET, has_secret: false }] }),
      raison: "Secret manquant",
    },
    {
      id: "trial",
      etat: etat({ providers: [{ ...PRET, tested: false }] }),
      raison: "Test requis",
    },
  ] as const;

  for (const cas of CAS)
    it(`condition « ${cas.id} » manquante : la case « Activée » est grisée et en donne la raison`, async () => {
      const m = monter(cas.etat);
      await ouvrir(m);
      await modifier(m);
      await etape(4);
      const c = el<HTMLInputElement>("[data-bascule] input");
      expect(c?.id).toBe("ent-activer");
      expect(c?.disabled).toBe(true);
      expect(tous("[data-raison-activer]").map((n) => n.textContent?.trim())).toEqual([cas.raison]);
      await cocher(c);
      expect(c?.checked).toBe(false);
      expect(m.appels.some((a) => a.includes("/enable"))).toBe(false);
    });

  it("les six conditions remplies : case disponible, sans raison ; la cocher envoie l'activation", async () => {
    const m = monter(etat({ providers: [PRET] }));
    m.reponses["POST /api/admin/auth/providers/sso/enable"] = [json(etat({ providers: [ACTIF] }))];
    await ouvrir(m);
    await modifier(m);
    expect(etapeCourante()).toBe("4");
    expect(el("[data-raison-activer]")).toBeNull();
    const c = el<HTMLInputElement>("#ent-activer");
    expect(c?.disabled).toBe(false);
    await cocher(c);
    expect(m.appels).toContain("POST /api/admin/auth/providers/sso/enable");
    expect(m.confirmations).toEqual([]);
    expect(el<HTMLInputElement>("#ent-desactiver")?.checked).toBe(true);
    expect(faites()).toEqual(["1", "2", "3", "4"]);
    expect(etapeCourante()).toBe("4");
  });
});

describe("SSO OpenID Connect : carte d'état fidèle à l'état réel", () => {
  const CAS = [
    ["aucun fournisseur activé", etat({ providers: [OIDC] }), "SSO inactif", ""],
    [
      "activé mais inopérant",
      etat({ providers: [{ ...OIDC, enabled: true, tested: false }] }),
      "SSO inactif",
      "⚠ Sources inopérantes : connexion locale seule",
    ],
    [
      "illisible et activé",
      etat({ invalid_providers: [{ id: "vieux", label: "Ancien", enabled: true }] }),
      "SSO inactif",
      "⚠ Sources inopérantes : connexion locale seule",
    ],
    [
      "« Admins seuls » sans fournisseur actif",
      etat({ local: { mode: "admins" }, providers: [{ ...OIDC, enabled: true, tested: false }] }),
      "SSO inactif",
      "⚠ Admins seuls connectés",
    ],
    [
      "fournisseur actif",
      etat({ local: { mode: "admins" }, providers: [ACTIF] }),
      "SSO actif",
      "Actives : SSO siège",
    ],
  ] as const;
  for (const [nom, e, titre, phrase] of CAS)
    it(`${nom} : « ${titre} » et sa phrase`, async () => {
      const m = monter(e);
      await ouvrir(m);
      expect(texte("#ent-etat .adm-card__title")).toBe(titre);
      expect(texte("[data-etat-page]")).toBe(phrase);
    });
});

describe("SSO OpenID Connect : raison d'un fournisseur inopérant", () => {
  const INOPERANT = { ...OIDC, enabled: true, tested: true };
  const CAS = [
    [
      etat({
        public_url: "",
        providers: [INOPERANT],
        prerequisites: { ...PREREQUIS, public_url_https: false },
      }),
      "URL de base manquante",
    ],
    [
      etat({ providers: [INOPERANT], prerequisites: { ...PREREQUIS, cookie_secure: false } }),
      "HTTPS inactif (Accès HTTPS)",
    ],
    [
      etat({ providers: [INOPERANT], prerequisites: { ...PREREQUIS, local_admins: 0 } }),
      "Aucun admin local (Comptes)",
    ],
    [etat({ providers: [{ ...INOPERANT, required_groups: [] }] }), "Valeur requise manquante"],
    [etat({ providers: [{ ...INOPERANT, has_secret: false }] }), "Secret manquant"],
    [etat({ providers: [{ ...INOPERANT, tested: false }] }), "Test à refaire"],
    [etat({ providers: [INOPERANT] }), "Condition manquante"],
  ] as const;
  for (const [e, raison] of CAS)
    it(`dit la cause : « ${raison} »`, async () => {
      const m = monter(e);
      await ouvrir(m);
      expect(texte('[data-fournisseur="sso"] [data-raison-inoperant]')).toBe(`· ${raison}`);
      expect(texte('[data-fournisseur="sso"] [data-raison-inoperant]')).not.toContain("d'abord");
    });
});

describe("SSO OpenID Connect : le secret ne part jamais pour un fournisseur activé", () => {
  it("activé depuis une autre session pendant la saisie : le champ se vide, changer d'étape n'envoie que le nom", async () => {
    const m = monter(etat({ providers: [PRET] }));
    m.reponses["PUT /api/admin/auth/providers/sso"] = [
      json(etat({ providers: [{ ...ACTIF, label: "Nouveau nom" }] })),
    ];
    await ouvrir(m);
    await modifier(m);
    await etape(2);
    await saisir("#ent-secret", "nouveau-secret");
    m.reponses["GET /api/admin/auth"] = [json(etat({ providers: [ACTIF] }))];
    await m.A.loadEnterpriseAuth();
    await vider();
    expect(el<HTMLInputElement>("#ent-secret")?.value).toBe("");
    expect(el<HTMLInputElement>("#ent-secret")?.disabled).toBe(true);
    await etape(1);
    expect(etapeCourante()).toBe("1");
    expect(m.appels.some((a) => a.startsWith("PUT"))).toBe(false);
    await saisir("#ent-label", "Nouveau nom");
    m.A.authTiroir.value!.secret = "glissé autrement";
    await clic("#ent-suivant");
    expect(m.corps["PUT /api/admin/auth/providers/sso"]).toEqual([{ label: "Nouveau nom" }]);
    expect(m.appels.some((a) => a.endsWith("/secret"))).toBe(false);
    expect(texte("[data-tiroir-erreur]")).toBe(ECARTE);
    expect(etapeCourante()).toBe("1");
    expect(annonces(m)).toEqual([]);
    expect(m.A.authTiroir.value?.secret).toBe("");
  });

  it("la réponse de l'enregistrement dit le fournisseur activé : le secret saisi ne part pas, la raison est écrite", async () => {
    const m = monter(etat({ providers: [PRET] }));
    m.reponses["PUT /api/admin/auth/providers/sso"] = [json(etat({ providers: [ACTIF] }))];
    await ouvrir(m);
    await modifier(m);
    await etape(2);
    await saisir("#ent-secret", "nouveau-secret");
    await clic("#ent-suivant");
    expect(m.appels).toContain("PUT /api/admin/auth/providers/sso");
    expect(m.corps["PUT /api/admin/auth/providers/sso"]?.[0]).not.toHaveProperty("secret");
    expect(m.appels.some((a) => a.endsWith("/secret"))).toBe(false);
    expect(texte("[data-tiroir-erreur]")).toBe("Secret non enregistré : source activée entre-temps");
    expect(etapeCourante()).toBe("2");
    expect(annonces(m)).toEqual([]);
    expect(el<HTMLInputElement>("#ent-secret")?.value).toBe("");
  });

  it("Supprimer le secret ne part pas pour un fournisseur activé", async () => {
    const m = monter(etat({ providers: [ACTIF] }));
    await ouvrir(m);
    await modifier(m);
    await etape(2);
    expect(el<HTMLButtonElement>("#ent-secret-supprimer")?.disabled).toBe(true);
    await m.A.authSupprimerSecret();
    expect(m.confirmations).toEqual([]);
    expect(m.appels.some((a) => a.endsWith("/secret"))).toBe(false);
  });
});

describe("SSO OpenID Connect : fournisseur activé pendant la saisie", () => {
  it("activé depuis une autre session : le tiroir est relu du serveur, le nom et la revérification saisis restent et partent seuls", async () => {
    const m = monter(etat({ providers: [PRET] }));
    m.reponses["PUT /api/admin/auth/providers/sso"] = [
      json(etat({ providers: [{ ...ACTIF, label: "Nouveau nom", freshness_days: 30 }] })),
    ];
    await ouvrir(m);
    await modifier(m);
    await etape(3);
    await saisir("#ent-fraicheur", "30");
    await clic('button[aria-label="Retirer elpis"]');
    await saisir("#ent-groupe", "autres");
    await clic("#ent-groupe + button");
    m.A.authTiroir.value!.label = "Nouveau nom";
    m.A.authTiroir.value!.issuer = "https://autre.example.lan";
    m.reponses["GET /api/admin/auth"] = [json(etat({ providers: [ACTIF] }))];
    await m.A.loadEnterpriseAuth();
    await vider();
    expect(m.A.authTiroir.value?.required_groups).toEqual(["elpis"]);
    expect(m.A.authTiroir.value?.issuer).toBe("https://sso.example.lan/realms/x");
    expect(String(el<HTMLInputElement>("#ent-fraicheur")?.value)).toBe("30");
    expect(el<HTMLInputElement>("#ent-groupe")?.disabled).toBe(true);
    await etape(1);
    expect(m.corps["PUT /api/admin/auth/providers/sso"]).toEqual([
      { label: "Nouveau nom", freshness_days: 30 },
    ]);
    expect(etapeCourante()).toBe("1");
    expect(texte("[data-tiroir-erreur]")).toBe("");
    expect(el<HTMLInputElement>("#ent-issuer")?.value).toBe("https://sso.example.lan/realms/x");
    expect(el<HTMLInputElement>("#ent-issuer")?.disabled).toBe(true);
    expect(el<HTMLInputElement>("#ent-label")?.value).toBe("Nouveau nom");
  });

  it("activé, tiroir resté sur une saisie qui ne peut pas partir : l'étape ne change pas, le tiroir est relu et le dit", async () => {
    const m = monter(etat({ providers: [ACTIF] }));
    m.reponses["PUT /api/admin/auth/providers/sso"] = [
      json(etat({ providers: [{ ...ACTIF, label: "Nouveau nom" }] })),
    ];
    await ouvrir(m);
    await modifier(m);
    await etape(1);
    m.A.authTiroir.value!.required_groups = ["autres"];
    await saisir("#ent-label", "Nouveau nom");
    await clic("#ent-suivant");
    expect(m.corps["PUT /api/admin/auth/providers/sso"]).toEqual([{ label: "Nouveau nom" }]);
    expect(annonces(m)).toEqual([]);
    expect(texte("[data-tiroir-erreur]")).toBe(ECARTE);
    expect(etapeCourante()).toBe("1");
    expect(m.A.authTiroir.value?.required_groups).toEqual(["elpis"]);
    expect(el<HTMLInputElement>("#ent-label")?.value).toBe("Nouveau nom");
  });

  it("activé sans rien d'autre de modifié qu'une saisie impossible : rien ne part, le tiroir le dit", async () => {
    const m = monter(etat({ providers: [ACTIF] }));
    await ouvrir(m);
    await modifier(m);
    await etape(1);
    m.A.authTiroir.value!.issuer = "https://autre.example.lan";
    await clic("#ent-suivant");
    expect(m.appels.some((a) => a.startsWith("PUT "))).toBe(false);
    expect(annonces(m)).toEqual([]);
    expect(texte("[data-tiroir-erreur]")).toBe(ECARTE);
    expect(etapeCourante()).toBe("1");
    expect(el<HTMLInputElement>("#ent-issuer")?.value).toBe("https://sso.example.lan/realms/x");
  });
});

describe("SSO OpenID Connect : Activer et Désactiver partent des réglages enregistrés", () => {
  it("modification non enregistrée : la case « Activée » est grisée, la raison le dit, rien ne part", async () => {
    const m = monter(etat({ providers: [PRET] }));
    await ouvrir(m);
    await modifier(m);
    expect(el<HTMLInputElement>("#ent-activer")?.disabled).toBe(false);
    m.A.authTiroir.value!.required_groups = ["autres"];
    await vider();
    expect(el<HTMLInputElement>("#ent-activer")?.disabled).toBe(true);
    expect(texte("[data-raison-activer]")).toBe("Modifications non enregistrées");
    expect(await m.A.authBasculer(true)).toBe(false);
    await cocher(el<HTMLInputElement>("#ent-activer"));
    expect(m.appels.some((a) => a.includes("/enable"))).toBe(false);
    m.A.authTiroir.value!.required_groups = ["elpis"];
    await vider();
    expect(el<HTMLInputElement>("#ent-activer")?.disabled).toBe(false);
    m.A.authTiroir.value!.secret = "nouveau-secret";
    await vider();
    expect(el<HTMLInputElement>("#ent-activer")?.disabled).toBe(true);
    expect(texte("[data-raison-activer]")).toBe("Modifications non enregistrées");
  });

  it("aller à l'étape Activation enregistre d'abord la saisie : l'activation part des réglages enregistrés", async () => {
    const m = monter(etat({ providers: [PRET] }));
    m.reponses["PUT /api/admin/auth/providers/sso"] = [
      json(etat({ providers: [{ ...PRET, required_groups: ["autres"] }] })),
    ];
    m.reponses["POST /api/admin/auth/providers/sso/enable"] = [
      json(etat({ providers: [{ ...ACTIF, required_groups: ["autres"] }] })),
    ];
    await ouvrir(m);
    await modifier(m);
    await etape(3);
    await clic('button[aria-label="Retirer elpis"]');
    await saisir("#ent-groupe", "autres");
    await clic("#ent-groupe + button");
    await etape(4);
    expect(m.corps["PUT /api/admin/auth/providers/sso"]?.[0]).toMatchObject({ required_groups: ["autres"] });
    expect(el("[data-raison-activer]")).toBeNull();
    await cocher(el<HTMLInputElement>("#ent-activer"));
    expect(m.appels.filter((a) => !a.startsWith("GET"))).toEqual([
      "PUT /api/admin/auth/providers/sso",
      "POST /api/admin/auth/providers/sso/enable",
    ]);
  });

  it("après Activer puis Désactiver, le tiroir est relu depuis l'état rendu et le focus revient sur la case", async () => {
    const m = monter(etat({ providers: [PRET] }));
    /** Le navigateur retire le focus d'un contrôle grisé pendant la demande. */
    const grise = (corps: unknown) => () => {
      (document.activeElement as HTMLElement | null)?.blur();
      return json(corps);
    };
    m.reponses["POST /api/admin/auth/providers/sso/enable"] = [
      grise(
        etat({ providers: [{ ...ACTIF, label: "Nom du serveur", required_groups: ["elpis", "autres"] }] }),
      ),
    ];
    m.reponses["POST /api/admin/auth/providers/sso/disable"] = [grise(etat({ providers: [PRET] }))];
    await ouvrir(m);
    await modifier(m);
    const c = el<HTMLInputElement>("#ent-activer");
    c?.focus();
    await cocher(c);
    expect(texte("#ent-tiroir-titre")).toBe("Nom du serveur");
    expect(m.A.authTiroir.value?.label).toBe("Nom du serveur");
    expect(m.A.authTiroir.value?.required_groups).toEqual(["elpis", "autres"]);
    expect(document.activeElement).toBe(c);
    expect(c?.id).toBe("ent-desactiver");
    expect(c?.checked).toBe(true);
    m.A.authTiroir.value!.label = "Brouillon";
    await cocher(c);
    expect(m.appels).toContain("POST /api/admin/auth/providers/sso/disable");
    expect(m.messages.at(-1)).toBe(
      "Les sessions des comptes rattachés à « Nom du serveur » seront fermées : ces personnes devront se reconnecter autrement. Vos modifications non enregistrées seront perdues.",
    );
    expect(m.A.authTiroir.value?.label).toBe("SSO siège");
    expect(document.activeElement).toBe(c);
    expect(c?.id).toBe("ent-activer");
    expect(c?.checked).toBe(false);
  });
});

describe("SSO OpenID Connect : Ajouter enchaîne sur la vérification", () => {
  it("après l'ajout, le tiroir reste ouvert sur la source créée, à l'étape Accès, secret rangé ; « Tester » disponible et focalisé à l'étape Activation", async () => {
    const m = monter();
    m.reponses["POST /api/admin/auth/providers"] = [
      json(etat({ providers: [{ ...OIDC, has_secret: false }] })),
    ];
    m.reponses["PUT /api/admin/auth/providers/sso/secret"] = [json(etat({ providers: [OIDC] }))];
    await ouvrir(m);
    await clic("#ent-ajouter");
    expect(texte("#ent-tiroir-titre")).toBe("Nouvelle source");
    await saisir("#ent-label", "SSO siège");
    await saisir("#ent-id", "sso");
    await saisir("#ent-issuer", "https://sso.example.lan/realms/x");
    await clic("#ent-suivant");
    expect(m.appels.some((a) => !a.startsWith("GET"))).toBe(false);
    await saisir("#ent-client", "elpis");
    await saisir("#ent-secret", "s3cret");
    await clic("#ent-suivant");
    expect(m.appels).toEqual(
      expect.arrayContaining(["POST /api/admin/auth/providers", "PUT /api/admin/auth/providers/sso/secret"]),
    );
    expect(annonces(m)).toEqual(["Source ajoutée"]);
    expect(m.A.authTiroir.value?.nouveau).toBe(false);
    expect(m.A.authTiroir.value?.secret).toBe("");
    expect(etapeCourante()).toBe("3");
    expect(document.activeElement?.id).toBe("ent-claim-groupes");
    expect(texte("#ent-tiroir-titre")).toBe("SSO siège");
    expect(texte("[data-etat-pastille]")).toBe("Éteint");
    await etape(2);
    expect(el<HTMLInputElement>("#ent-secret")?.value).toBe("");
    expect(texte("#ent-secret-etat")).toBe("Enregistré");
    await etape(1);
    expect(el<HTMLInputElement>("#ent-id")?.disabled).toBe(true);
    await etape(4);
    expect(el<HTMLButtonElement>("#ent-trial")?.disabled).toBe(false);
    expect(document.activeElement?.id).toBe("ent-trial");
    expect(texte("[data-raison-activer]")).toBe("Test requis");
    expect(annonces(m)).toEqual(["Source ajoutée"]);
  });

  it("l'émetteur se vérifie seul à sa sortie ; le résultat reste après l'ajout, puis s'efface à la première modification", async () => {
    const m = monter();
    m.reponses["POST /api/admin/auth/providers"] = [
      json(etat({ providers: [{ ...OIDC, has_secret: false }] })),
    ];
    m.reponses["POST /api/admin/auth/providers/test"] = [
      json({
        ok: true,
        steps: [
          { id: "settings", label: "Réglages", level: "ok", detail: "Réglages valides.", target: null },
        ],
      }),
    ];
    await ouvrir(m);
    await clic("#ent-ajouter");
    await saisir("#ent-label", "SSO siège");
    await saisir("#ent-id", "sso");
    await etape(2);
    await saisir("#ent-client", "elpis");
    await etape(1);
    el("#ent-issuer")?.dispatchEvent(new Event("change"));
    await vider();
    expect(m.appels).not.toContain("POST /api/admin/auth/providers/test");
    await saisir("#ent-issuer", "https://sso.example.lan/realms/x");
    expect(m.appels).not.toContain("POST /api/admin/auth/providers/test");
    el("#ent-issuer")?.dispatchEvent(new Event("change"));
    await vider();
    expect(m.corps["POST /api/admin/auth/providers/test"]?.[0]).toMatchObject({
      issuer: "https://sso.example.lan/realms/x",
      client_id: "elpis",
    });
    expect(texte("#ent-essai-synthese")).toBe("✓ Trouvé");
    expect(el("[data-etapes-essai]")).toBeNull();
    await etape(3);
    expect(m.A.authTiroir.value?.nouveau).toBe(false);
    await etape(1);
    expect(texte("#ent-essai-synthese")).toBe("✓ Trouvé");
    await saisir("#ent-issuer", "https://autre.example.lan");
    expect(el("#ent-essai-synthese")).toBeNull();
  });

  it("« Vérifier » en échec détaille les étapes ; un secret saisi, puis enregistré avec l'ajout, efface ce résultat, qui dépendait du secret absent", async () => {
    const m = monter();
    m.reponses["POST /api/admin/auth/providers"] = [
      json(etat({ providers: [{ ...OIDC, has_secret: false }] })),
    ];
    m.reponses["PUT /api/admin/auth/providers/sso/secret"] = [json(etat({ providers: [OIDC] }))];
    m.reponses["POST /api/admin/auth/providers/test"] = [
      json({
        ok: false,
        steps: [
          {
            id: "secret",
            label: "Secret",
            level: "fail",
            detail: "Aucun secret client n'est enregistré.",
            target: null,
          },
        ],
      }),
    ];
    await ouvrir(m);
    await clic("#ent-ajouter");
    await saisir("#ent-label", "SSO siège");
    await saisir("#ent-id", "sso");
    await saisir("#ent-issuer", "https://sso.example.lan/realms/x");
    await etape(2);
    await saisir("#ent-client", "elpis");
    await etape(1);
    await clic("#ent-tester");
    expect(texte("#ent-essai-synthese")).toBe("✗ Échec");
    expect(texte("[data-etapes-essai]")).toContain("Aucun secret client n'est enregistré.");
    await etape(2);
    await saisir("#ent-secret", "s3cret");
    await etape(1);
    expect(el("#ent-essai-synthese")).toBeNull();
    await etape(3);
    expect(m.corps["PUT /api/admin/auth/providers/sso/secret"]).toHaveLength(1);
    expect(m.A.authTiroir.value?.nouveau).toBe(false);
    await etape(1);
    expect(el("#ent-essai-synthese")).toBeNull();
  });
});

describe("SSO OpenID Connect : accessibilité et termes", () => {
  it("les boutons Copier n'existent qu'avec leur adresse, chacun nommé d'après la ligne du fournisseur et relié à son adresse", async () => {
    const m = monter();
    await ouvrir(m);
    await clic("#ent-ajouter");
    await etape(2);
    expect(tous("[data-copier-retour], [data-copier-deconnexion]")).toEqual([]);
    expect(tous("[data-adresse-manque]").map((n) => n.textContent?.trim())).toEqual([
      "Identifiant manquant",
      "Identifiant manquant",
    ]);
    await etape(1);
    await saisir("#ent-id", "sso");
    const MODELES = [
      ["autre", "Copier redirect_uri", "Copier backchannel_logout_uri"],
      ["keycloak", "Copier Valid redirect URIs", "Copier Backchannel logout URL"],
      ["entra", "Copier Redirect URI (Web)", null],
    ] as const;
    for (const [modele, nomRetour, nomDeconnexion] of MODELES) {
      await etape(1);
      await cocher(el<HTMLInputElement>(`[data-modele="${modele}"] input`));
      await etape(2);
      const retour = el<HTMLButtonElement>("[data-copier-retour]");
      const deconnexion = el<HTMLButtonElement>("[data-copier-deconnexion]");
      expect(retour?.getAttribute("aria-label"), modele).toBe(nomRetour);
      expect(el(`#${retour?.getAttribute("aria-describedby") ?? "absent"}`)?.textContent).toBe(
        "https://elpis.example.lan/api/auth/oidc/sso/callback",
      );
      if (nomDeconnexion === null) expect(deconnexion, modele).toBeNull();
      else {
        expect(deconnexion?.getAttribute("aria-label"), modele).toBe(nomDeconnexion);
        expect(el(`#${deconnexion?.getAttribute("aria-describedby") ?? "absent"}`)?.textContent).toBe(
          "https://elpis.example.lan/api/auth/oidc/sso/backchannel-logout",
        );
      }
    }
  });

  it("chaque puce de prérequis et chaque étape faite a son texte pour lecteur d'écran, placé après le libellé", async () => {
    const m = monter(
      etat({
        providers: [OIDC],
        prerequisites: { public_url_https: false, cookie_secure: true, local_admins: 0 },
      }),
    );
    await ouvrir(m);
    expect(tous("[data-prerequis] .sr-only").map((n) => n.textContent?.trim())).toEqual([
      ": condition manquante",
      ": condition remplie",
      ": condition manquante",
    ]);
    expect(tous("[data-prerequis] i").every((n) => n.getAttribute("aria-hidden") === "true")).toBe(true);
    const puces = tous("[data-prerequis] button").map(lu);
    expect(puces[0]).toMatch(/^URL de base : condition manquante/u);
    expect(puces[1]).toBe("HTTPS : condition remplie");
    expect(puces[2]).toMatch(/^Admin local : condition manquante/u);
    await modifier(m);
    expect(tous("[data-etape]").map(lu)).toEqual([
      "Fournisseur : faite",
      "Client : faite",
      "Accès : faite",
      "Activation",
    ]);
    expect(el('[data-etape="4"]')?.getAttribute("aria-current")).toBe("step");
  });

  it("l'autorité de certification a son nom pour libellé et son aide en title ; le secret dit une fois où il est rangé", async () => {
    const m = monter(etat({ providers: [OIDC] }));
    await ouvrir(m);
    await modifier(m);
    await etape(3);
    expect(el('label[for="ent-ca"]')?.firstChild?.textContent?.trim()).toBe("Certificat CA");
    expect(texte('label[for="ent-ca"] code')).toBe("PEM");
    expect(el("#ent-ca")?.title).toBe(
      "Autorité de votre organisation, si le certificat du fournisseur n'est pas reconnu",
    );
    await etape(2);
    expect(el("#ent-secret")?.title).toBe("Rangé à part sur le serveur, jamais réaffiché");
    expect(document.body.innerHTML.split("jamais réaffiché")).toHaveLength(2);
  });

  it("les trois identifiants sont distingués", async () => {
    const m = monter(etat({ providers: [OIDC] }));
    await ouvrir(m);
    expect(el("#ent-prelien-attendu")?.getAttribute("aria-label")).toBe("Identifiant SSO");
    await clic("#ent-ajouter");
    const nom = (sel: string): string | undefined => el(sel)?.firstChild?.textContent?.trim();
    expect([nom('label[for="ent-id"]'), texte('label[for="ent-id"] code')]).toEqual(["Identifiant", "id"]);
    await etape(2);
    expect([nom('label[for="ent-client"]'), texte('label[for="ent-client"] code')]).toEqual([
      "ID client",
      "client_id",
    ]);
    await clic("#ent-suivant");
    expect(texte("[data-tiroir-erreur]")).toBe("Identifiant manquant");
    expect(etapeCourante()).toBe("2");
  });

  it("l'identifiant suit la règle commune au serveur : adresses écrites seulement pour un identifiant admis", async () => {
    const m = monter();
    await ouvrir(m);
    await clic("#ent-ajouter");
    for (const id of [
      "sso",
      "a",
      "9-a",
      "sso-",
      "x".repeat(31),
      "x".repeat(32),
      "-sso",
      "SSO",
      "sso_1",
      "é",
    ]) {
      await etape(1);
      await saisir("#ent-id", id);
      await etape(2);
      expect(el("#ent-retour") !== null, id).toBe(REGEX_ID_FOURNISSEUR.test(id));
    }
  });
});

describe("SSO OpenID Connect : la carte Connexion locale suit l'état", () => {
  it("« Admins seuls » devenu indisponible (plus de source active) : le bouton se grise avec sa raison, rien ne part", async () => {
    const m = monter(etat({ providers: [ACTIF] }));
    await ouvrir(m);
    expect(el<HTMLButtonElement>('[data-mode="admins"]')?.disabled).toBe(false);
    m.reponses["GET /api/admin/auth"] = [json(etat({ providers: [OIDC] }))];
    await m.A.loadEnterpriseAuth();
    await vider();
    const admins = el<HTMLButtonElement>('[data-mode="admins"]');
    expect(admins?.disabled).toBe(true);
    expect(admins?.title).toBe("Aucune source active");
    await clic('[data-mode="admins"]');
    expect(m.confirmations).toEqual([]);
    expect(m.appels.some((a) => a.startsWith("PUT"))).toBe(false);
    expect(m.A.authMode.value).toBe("all");
    expect(el('[data-mode="all"]')?.getAttribute("aria-pressed")).toBe("true");
  });
});
