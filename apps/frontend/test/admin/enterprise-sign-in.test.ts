// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/enterprise-sign-in.test.ts — console › SSO OpenID Connect: status card and prerequisites, local sign-in on click, sources, four-step wizard (creation, derived id, write-only secret, stable steps, ticks, reason of the "Active" box), active source, server errors, frozen fields, confirmations. */
import { REGEX_ID_FOURNISSEUR } from "@elpis/contracts";
import { afterEach, describe, expect, it } from "vitest";

import { resetLoadTracking } from "../../src/features/admin/load-tracking";
import { json, vider } from "../aides";
import {
  OIDC,
  click,
  tick,
  demonter,
  el,
  step,
  state as etatAide,
  mount,
  type,
  tous,
} from "./account-linking-help";

const state = (over: Record<string, unknown> = {}) => etatAide([], over);
const ACTIF = { ...OIDC, enabled: true, active: true, tested: true };
const READY = { ...OIDC, tested: true };
const PREREQUISITES = { public_url_https: true, cookie_secure: true, local_admins: 1 };
const DISCARDED = "Actif : seuls le nom et la revérification sont enregistrés";
const text = (sel: string): string => el(sel)?.textContent?.trim() ?? "";
/** Annonces de la page : les toasts, sans celui d'un chargeur voisin que le faux serveur ne sert pas. */
const announcements = (m: { toasts: string[] }): string[] =>
  m.toasts.filter((t) => !t.startsWith("Liste des moteurs"));
const currentStep = (): string | null | undefined => el('[aria-current="step"]')?.getAttribute("data-etape");
const faites = (): (string | null)[] =>
  tous("[data-etape]")
    .filter((n) => n.querySelector(".sr-only"))
    .map((n) => n.getAttribute("data-etape"));

/** Ce qu'entend un lecteur d'écran : le texte sans les éléments cachés (aria-hidden). */
function read(n: Element | null): string {
  const copie = n?.cloneNode(true) as Element | undefined;
  copie?.querySelectorAll('[aria-hidden="true"]').forEach((x) => x.remove());
  return (copie?.textContent ?? "").replace(/\s+/gu, " ").trim();
}

afterEach(() => {
  demonter();
  resetLoadTracking();
});

async function open(m: ReturnType<typeof mount>): Promise<void> {
  await m.A.loadEnterpriseAuth();
  await vider();
}

async function edit(m: ReturnType<typeof mount>, id = "sso"): Promise<void> {
  m.A.authEdit(id);
  await vider();
}

describe("SSO OpenID Connect : page vide", () => {
  it("dit « SSO inactif », liste les prérequis manquants et « Aucune source »", async () => {
    const m = mount(
      state({ prerequisites: { public_url_https: false, cookie_secure: false, local_admins: 0 } }),
    );
    expect(m.hote.querySelector('[aria-busy="true"]')).not.toBeNull();
    await open(m);
    expect(text("#ent-etat .adm-card__title")).toBe("SSO inactif");
    expect(text("[data-etat-page]")).toBe("");
    expect(tous("[data-prerequis] .sr-only").map((n) => n.textContent?.trim())).toEqual([
      ": condition manquante",
      ": condition manquante",
      ": condition manquante",
    ]);
    expect(text("#ent-fournisseurs .adm-empty")).toBe("Aucune source");
  });

  it("cartes dans l'ordre du parcours : état, sources, comptes à lier, connexion locale", async () => {
    const m = mount();
    await open(m);
    const titles = tous(".adm-card__title").map((n) => n.textContent?.trim());
    expect(titles).toEqual([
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
    const m = mount(
      state({
        public_url: "",
        prerequisites: { public_url_https: false, cookie_secure: false, local_admins: 0 },
      }),
    );
    await open(m);
    expect(el("#ent-etat #ent-url")).not.toBeNull();
    expect(el("#ent-url-puce")?.getAttribute("aria-expanded")).toBe("true");
    expect(el("#ent-url-puce")?.getAttribute("aria-controls")).toBe("ent-url-edition");
    await click("#ent-ouvrir-https");
    expect(m.A.adminTab.value).toBe("https");
    m.A.adminTab.value = "oidc";
    await vider();
    await click("#ent-ouvrir-comptes");
    expect(m.A.adminTab.value).toBe("accounts");
  });

  it("prérequis réunis : mêmes puces, mêmes boutons ; l'URL de base s'édite au clic sur sa puce", async () => {
    const m = mount();
    await open(m);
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
    await click("#ent-url-puce");
    expect(el<HTMLInputElement>("#ent-url")?.value).toBe("https://elpis.example.lan");
    expect(el("#ent-url-puce")?.getAttribute("aria-expanded")).toBe("true");
  });

  it("« Admins seuls » au clic demande une confirmation ; annulée, rien ne part et « Tous » reste actif", async () => {
    const m = mount(state({ providers: [ACTIF] }));
    await open(m);
    m.refuser();
    await click('[data-mode="admins"]');
    expect(m.confirmations).toEqual(["Connexion locale réservée aux administrateurs"]);
    expect(m.appels.some((a) => a.startsWith("PUT"))).toBe(false);
    expect(m.A.authMode.value).toBe("all");
    expect(el('[data-mode="all"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(el('[data-mode="admins"]')?.getAttribute("aria-pressed")).toBe("false");
  });

  it("« Admins seuls » confirmé : seul le mode part, puis il est actif", async () => {
    const m = mount(state({ providers: [ACTIF] }));
    m.reponses["PUT /api/admin/auth/settings"] = [
      json(state({ providers: [ACTIF], local: { mode: "admins" } })),
    ];
    await open(m);
    await click('[data-mode="admins"]');
    expect(m.confirmations).toEqual(["Connexion locale réservée aux administrateurs"]);
    expect(m.corps["PUT /api/admin/auth/settings"]).toEqual([{ local: { mode: "admins" } }]);
    expect(el('[data-mode="admins"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(el('[data-mode="all"]')?.getAttribute("aria-pressed")).toBe("false");
  });

  it("sans source active, « Admins seuls » est grisé avec sa raison en title, rien ne part", async () => {
    const m = mount(state({ providers: [OIDC] }));
    await open(m);
    const admins = el<HTMLButtonElement>('[data-mode="admins"]');
    expect(admins?.disabled).toBe(true);
    expect(admins?.title).toBe("Aucune source active");
    await click('[data-mode="admins"]');
    m.A.authMode.value = "admins";
    expect(await m.A.authSaveSettings("mode")).toBe(false);
    expect(m.confirmations).toEqual([]);
    expect(m.appels.some((a) => a.startsWith("PUT"))).toBe(false);
  });

  it("« Admins seuls » déjà enregistré sans source active : avertissement, retour à « Tous » au clic sans confirmation", async () => {
    const m = mount(state({ local: { mode: "admins" } }));
    m.reponses["PUT /api/admin/auth/settings"] = [json(state())];
    await open(m);
    expect(text("[data-mode-aide]")).toBe("⚠ Admins seuls connectés : aucune source active");
    expect(el<HTMLButtonElement>('[data-mode="all"]')?.disabled).toBe(false);
    await click('[data-mode="all"]');
    expect(m.confirmations).toEqual([]);
    expect(m.corps["PUT /api/admin/auth/settings"]).toEqual([{ local: { mode: "all" } }]);
    expect(el("[data-mode-aide]")).toBeNull();
  });

  it("enregistre l'URL de base et recharge l'état de la réponse", async () => {
    const m = mount();
    m.reponses["PUT /api/admin/auth/settings"] = [json(state({ public_url: "https://autre.example.lan" }))];
    await open(m);
    await click("#ent-url-puce");
    expect(el<HTMLButtonElement>("#ent-enregistrer-url")?.disabled).toBe(true);
    await type("#ent-url", "https://autre.example.lan");
    await click("#ent-enregistrer-url");
    expect(m.corps["PUT /api/admin/auth/settings"]).toEqual([{ public_url: "https://autre.example.lan" }]);
    expect(m.A.authState.value?.public_url).toBe("https://autre.example.lan");
    expect(m.A.authUrlChanged.value).toBe(false);
    expect(el("#ent-url")).toBeNull();
    expect(text("#ent-url-puce")).toContain("https://autre.example.lan");
  });

  it("chaque carte n'envoie que son champ : l'URL saisie reste à l'écran après le changement de mode", async () => {
    const m = mount(state({ local: { mode: "admins" } }));
    m.reponses["PUT /api/admin/auth/settings"] = [json(state())];
    await open(m);
    await click("#ent-url-puce");
    await type("#ent-url", "https://b.lan");
    await click('[data-mode="all"]');
    expect(m.corps["PUT /api/admin/auth/settings"]).toEqual([{ local: { mode: "all" } }]);
    expect(m.A.authMode.value).toBe("all");
    expect(el<HTMLInputElement>("#ent-url")?.value).toBe("https://b.lan");
    expect(m.A.authUrlChanged.value).toBe(true);
    expect(el<HTMLButtonElement>("#ent-enregistrer-url")?.disabled).toBe(false);
  });

  it("URL de base figée par une source activée : la raison est écrite sous le champ", async () => {
    const m = mount(state({ providers: [ACTIF] }));
    await open(m);
    await click("#ent-url-puce");
    expect(el<HTMLInputElement>("#ent-url")?.disabled).toBe(true);
    expect(el<HTMLInputElement>("#ent-url")?.title).toBe("Verrouillé : source active");
    expect(text("[data-url-aide]")).toBe("Verrouillé : source active");
    expect(el<HTMLButtonElement>("#ent-enregistrer-url")?.disabled).toBe(true);
  });
});

describe("SSO OpenID Connect : liste des fournisseurs", () => {
  it("statuts Actif, Éteint et Inopérant ; un inopérant porte sa raison dans sa ligne", async () => {
    const m = mount(
      state({
        providers: [
          { ...ACTIF, id: "a", label: "Actif" },
          { ...OIDC, id: "b", label: "Éteint" },
          { ...OIDC, id: "c", label: "Cassé", enabled: true, active: false, tested: false },
        ],
      }),
    );
    await open(m);
    const badge = (id: string) => text(`[data-fournisseur="${id}"] .adm-pill`);
    expect([badge("a"), badge("b"), badge("c")]).toEqual(["Actif", "Éteint", "Inopérant"]);
    expect(text('[data-fournisseur="c"] [data-raison-inoperant]')).toBe("· Test à refaire");
    expect(el('[data-fournisseur="a"] [data-raison-inoperant]')).toBeNull();
    expect(el('[data-fournisseur="b"] [data-raison-inoperant]')).toBeNull();
    expect(m.hote.textContent).not.toContain("À tester");
  });
});

describe("SSO OpenID Connect : création", () => {
  it("SSO OpenID Connect : corps, adresses à déclarer et Copier ; la source est créée en sortant de l'étape Client", async () => {
    const m = mount();
    m.reponses["POST /api/admin/auth/providers"] = [json(state({ providers: [OIDC] }))];
    await open(m);
    await click("#ent-ajouter");
    await step(2);
    expect(el("#ent-retour")).toBeNull();
    expect(tous("[data-adresse-manque]").map((n) => n.textContent?.trim())).toEqual([
      "Identifiant manquant",
      "Identifiant manquant",
    ]);
    expect(el("[data-copier-retour]")).toBeNull();
    await step(1);
    await type("#ent-id", "sso");
    await type("#ent-label", "SSO siège");
    await type("#ent-issuer", "https://sso.example.lan/realms/x");
    await step(2);
    await type("#ent-client", "elpis");
    expect(el("#ent-retour")?.textContent).toBe("https://elpis.example.lan/api/auth/oidc/sso/callback");
    expect(el("#ent-deconnexion")?.textContent).toBe(
      "https://elpis.example.lan/api/auth/oidc/sso/backchannel-logout",
    );
    expect(el("[data-adresse-manque]")).toBeNull();
    expect(el<HTMLButtonElement>("[data-copier-retour]")?.disabled).toBe(false);
    expect(m.appels.some((a) => !a.startsWith("GET"))).toBe(false);
    await click("#ent-suivant");
    const [creation] = m.corps["POST /api/admin/auth/providers"] ?? [];
    expect(creation).toMatchObject({
      id: "sso",
      type: "oidc",
      issuer: "https://sso.example.lan/realms/x",
      client_id: "elpis",
    });
    expect(m.appels).not.toContain("PUT /api/admin/auth/providers/sso/secret");
    expect(announcements(m)).toEqual(["Source ajoutée"]);
    expect(currentStep()).toBe("3");
  });

  it("sans URL de base, aucune adresse à déclarer : la ligne dit ce qui manque", async () => {
    const m = mount(state({ public_url: "" }));
    await open(m);
    await click("#ent-ajouter");
    await type("#ent-id", "sso");
    await step(2);
    expect(el("#ent-retour")).toBeNull();
    expect(tous("[data-adresse-manque]").map((n) => n.textContent?.trim())).toEqual([
      "URL de base manquante",
      "URL de base manquante",
    ]);
    expect(el("[data-copier-deconnexion]")).toBeNull();
  });

  it("l'identifiant est déduit du libellé tant qu'il n'est pas saisi, puis ne bouge plus", async () => {
    const m = mount();
    await open(m);
    await click("#ent-ajouter");
    await type("#ent-label", "SSO Siège Été 2026 !");
    expect(el<HTMLInputElement>("#ent-id")?.value).toBe("sso-siege-ete-2026");
    await type("#ent-label", "  --Annuaire  central--  ");
    expect(el<HTMLInputElement>("#ent-id")?.value).toBe("annuaire-central");
    await type("#ent-label", "x".repeat(40));
    expect(el<HTMLInputElement>("#ent-id")?.value).toBe("x".repeat(31));
    await type("#ent-id", "perso");
    await type("#ent-label", "Autre libellé");
    expect(el<HTMLInputElement>("#ent-id")?.value).toBe("perso");
    await step(2);
    expect(el("#ent-retour")?.textContent).toBe("https://elpis.example.lan/api/auth/oidc/perso/callback");
  });

  it("un fournisseur enregistré garde son identifiant quand le libellé change", async () => {
    const m = mount(state({ providers: [OIDC] }));
    await open(m);
    await edit(m);
    await step(1);
    await type("#ent-label", "Tout autre nom");
    expect(el<HTMLInputElement>("#ent-id")?.value).toBe("sso");
    expect(el<HTMLInputElement>("#ent-id")?.disabled).toBe(true);
  });

  it("un identifiant invalide n'écrit aucune adresse et le dit", async () => {
    const m = mount();
    await open(m);
    await click("#ent-ajouter");
    await type("#ent-id", "SSO Siège");
    await step(2);
    expect(el("#ent-retour")).toBeNull();
    expect(text("[data-adresse-manque]")).toBe("Identifiant invalide : a-z, 0-9 et tirets, 31 au plus");
  });

  it("un champ obligatoire vide n'est pas envoyé : l'étape ne change pas et la raison est écrite", async () => {
    const m = mount();
    await open(m);
    await click("#ent-ajouter");
    await step(4);
    expect(m.appels.some((a) => a.startsWith("POST"))).toBe(false);
    expect(text("[data-tiroir-erreur]")).toBe("Identifiant manquant");
    expect(currentStep()).toBe("1");
    expect(el('[data-etape-corps="1"]')).not.toBeNull();
  });
});

describe("SSO OpenID Connect : fournisseur existant", () => {
  it("le secret enregistré n'est jamais réaffiché ni renvoyé à l'enregistrement", async () => {
    const m = mount(state({ providers: [OIDC] }));
    m.reponses["PUT /api/admin/auth/providers/sso"] = [json(state({ providers: [OIDC] }))];
    await open(m);
    m.hote.querySelector<HTMLButtonElement>('button[aria-label="Modifier SSO siège"]')?.click();
    await vider();
    await step(2);
    const field = el<HTMLInputElement>("#ent-secret");
    expect(field?.value).toBe("");
    expect(field?.placeholder).toBe("Inchangé");
    expect(text("#ent-secret-etat")).toBe("Enregistré");
    await type("#ent-client", "elpis-2");
    await click("#ent-suivant");
    const [sending] = m.corps["PUT /api/admin/auth/providers/sso"] ?? [];
    expect(sending).toMatchObject({ client_id: "elpis-2" });
    expect(sending).not.toHaveProperty("secret");
    expect(sending).not.toHaveProperty("id");
    expect(sending).not.toHaveProperty("enabled");
    expect(m.appels).not.toContain("PUT /api/admin/auth/providers/sso/secret");
    expect(currentStep()).toBe("3");
  });

  it("la case « Activée » est grisée tant que la source n'est pas testée", async () => {
    const m = mount(state({ providers: [OIDC] }));
    await open(m);
    await edit(m);
    expect(currentStep()).toBe("4");
    const c = el<HTMLInputElement>("#ent-activer");
    expect(c?.disabled).toBe(true);
    expect(c?.checked).toBe(false);
    expect(text("[data-raison-activer]")).toBe("Test requis");
    await tick(c);
    expect(c?.checked).toBe(false);
    expect(m.appels.some((a) => a.includes("/enable"))).toBe(false);
  });

  it("le message d'un 409 du serveur est affiché tel quel, l'étape ne change pas", async () => {
    const m = mount(state({ providers: [OIDC] }));
    m.reponses["PUT /api/admin/auth/providers/sso"] = [
      json({ detail: "Ce réglage ne se modifie plus : des comptes sont rattachés à ce fournisseur." }, 409),
    ];
    await open(m);
    await edit(m);
    await step(1);
    await type("#ent-label", "Autre nom");
    await click("#ent-suivant");
    expect(m.appels).toContain("PUT /api/admin/auth/providers/sso");
    expect(text("[data-tiroir-erreur]")).toContain("des comptes sont rattachés à ce fournisseur");
    expect(currentStep()).toBe("1");
    expect(el<HTMLInputElement>("#ent-label")?.value).toBe("Autre nom");
  });

  it("des comptes rattachés figent l'émetteur, l'identifiant client et le claim sujet avec leur raison en title", async () => {
    const m = mount(state({ providers: [{ ...OIDC, identities: 3 }] }));
    await open(m);
    await edit(m);
    expect(text("[data-etat-tiroir]")).toBe("Émetteur, ID client et claim sujet figés : comptes liés");
    expect(el<HTMLButtonElement>("#ent-supprimer")?.disabled).toBe(true);
    expect(el<HTMLButtonElement>("#ent-supprimer")?.title).toBe("Comptes liés : les détacher (Comptes)");
    await step(1);
    expect(el<HTMLInputElement>("#ent-issuer")?.disabled).toBe(true);
    expect(el<HTMLInputElement>("#ent-issuer")?.title).toBe("Figé : comptes liés");
    expect(el<HTMLInputElement>("#ent-label")?.disabled).toBe(false);
    expect(el<HTMLInputElement>("#ent-id")?.disabled).toBe(true);
    expect(el<HTMLInputElement>("#ent-id")?.title).toBe("Figé : dans les adresses déclarées");
    await step(2);
    expect(el<HTMLInputElement>("#ent-client")?.disabled).toBe(true);
    expect(el<HTMLInputElement>("#ent-client")?.title).toBe("Figé : comptes liés");
    await step(3);
    expect(el<HTMLInputElement>("#ent-sujet")?.disabled).toBe(true);
    expect(el<HTMLInputElement>("#ent-sujet")?.title).toBe("Figé : comptes liés");
    expect(m.A.authFrozen("subject_claim")).toBe("Figé : comptes liés");
    expect(m.A.authFrozen("label")).toBe("");
  });

  it("une source active : nom et revérification modifiables, le reste grisé avec sa raison en title, case « Activée » cochée", async () => {
    const m = mount(state({ providers: [ACTIF] }));
    await open(m);
    expect(text("#ent-etat .adm-card__title")).toBe("SSO actif");
    await edit(m);
    expect(currentStep()).toBe("4");
    expect(text("[data-etat-tiroir]")).toBe("Verrouillé : actif (nom et revérification modifiables)");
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
      await step(n);
      for (const sel of figes[n] ?? []) {
        expect(el<HTMLInputElement>(sel)?.disabled, sel).toBe(true);
        expect(el<HTMLInputElement>(sel)?.title, sel).toBe("Verrouillé : actif");
      }
      if (n === 1) expect(el<HTMLInputElement>("#ent-label")?.disabled).toBe(false);
      if (n === 2) expect(el<HTMLButtonElement>("#ent-secret-supprimer")?.disabled).toBe(true);
      if (n === 3) expect(el<HTMLInputElement>("#ent-fraicheur")?.disabled).toBe(false);
    }
    expect(m.A.authFrozen("issuer")).toBe("Verrouillé : actif");
    expect(m.A.authFrozen("label")).toBe("");
    expect(m.A.authFrozen("freshness_days")).toBe("");
    expect(m.appels.some((a) => a.startsWith("PUT"))).toBe(false);
  });

  it("une source active : changer d'étape n'envoie que le nom et la revérification modifiés", async () => {
    const m = mount(state({ providers: [ACTIF] }));
    m.reponses["PUT /api/admin/auth/providers/sso"] = [
      json(state({ providers: [{ ...ACTIF, label: "Nouveau nom" }] })),
      json(state({ providers: [{ ...ACTIF, label: "Nouveau nom", freshness_days: 30 }] })),
    ];
    await open(m);
    await edit(m);
    await step(1);
    await type("#ent-label", " Nouveau nom ");
    await step(3);
    await type("#ent-fraicheur", "30");
    await step(4);
    expect(m.corps["PUT /api/admin/auth/providers/sso"]).toEqual([
      { label: "Nouveau nom" },
      { freshness_days: 30 },
    ]);
    expect(m.mots).toEqual([]);
    expect(currentStep()).toBe("4");
    expect(m.A.authForm.value).not.toBeNull();
  });

  it("un nombre saisi dans un champ numérique part en entier", async () => {
    const m = mount(state({ providers: [OIDC] }));
    m.reponses["PUT /api/admin/auth/providers/sso"] = [json(state({ providers: [OIDC] }))];
    await open(m);
    await edit(m);
    await step(3);
    await type("#ent-fraicheur", "21");
    await step(4);
    expect(m.corps["PUT /api/admin/auth/providers/sso"]?.[0]).toMatchObject({ freshness_days: 21 });
  });

  it("une source active inchangée : parcourir les étapes ne renvoie rien", async () => {
    const m = mount(state({ providers: [ACTIF] }));
    await open(m);
    await edit(m);
    await step(1);
    for (const n of ["2", "3", "4"]) {
      await click("#ent-suivant");
      expect(currentStep()).toBe(n);
    }
    expect(m.appels.some((a) => a.startsWith("PUT"))).toBe(false);
  });

  it("décocher « Activée » demande une confirmation qui dit que les sessions seront fermées ; refusée, rien ne part et la case reste cochée", async () => {
    const m = mount(state({ providers: [ACTIF] }));
    m.reponses["POST /api/admin/auth/providers/sso/disable"] = [json(state({ providers: [OIDC] }))];
    await open(m);
    await edit(m);
    m.refuser();
    await tick(el<HTMLInputElement>("#ent-desactiver"));
    expect(m.confirmations).toEqual(["Désactiver ce fournisseur"]);
    expect(m.messages).toEqual([
      "Les sessions des comptes rattachés à « SSO siège » seront fermées : ces personnes devront se reconnecter autrement.",
    ]);
    expect(m.appels).not.toContain("POST /api/admin/auth/providers/sso/disable");
    expect(m.A.authProvider.value?.active).toBe(true);
    expect(el<HTMLInputElement>("#ent-desactiver")?.checked).toBe(true);
  });

  it("décocher « Activée » confirmé envoie la demande et reprend l'état rendu", async () => {
    const m = mount(state({ providers: [ACTIF] }));
    m.reponses["POST /api/admin/auth/providers/sso/disable"] = [json(state({ providers: [OIDC] }))];
    await open(m);
    await edit(m);
    await tick(el<HTMLInputElement>("#ent-desactiver"));
    expect(m.appels).toContain("POST /api/admin/auth/providers/sso/disable");
    expect(m.A.authActive.value).toHaveLength(0);
    expect(el<HTMLInputElement>("#ent-activer")?.checked).toBe(false);
    expect(el("#ent-desactiver")).toBeNull();
  });

  it("supprimer demande de taper l'identifiant, puis recharge", async () => {
    const m = mount(state({ providers: [OIDC] }));
    m.reponses["DELETE /api/admin/auth/providers/sso"] = [json({ ok: true })];
    m.reponses["GET /api/admin/auth"] = [json(state({ providers: [OIDC] })), json(state())];
    await open(m);
    await edit(m);
    m.refuser();
    await click("#ent-supprimer");
    expect(m.mots).toEqual(["sso"]);
    expect(m.appels).not.toContain("DELETE /api/admin/auth/providers/sso");
  });

  it("un fournisseur illisible est listé, jamais actif, et seulement supprimable", async () => {
    const m = mount(
      state({
        invalid_providers: [
          { id: "vieux", label: "Ancien", enabled: true },
          { id: null, label: null, enabled: false },
        ],
      }),
    );
    m.reponses["DELETE /api/admin/auth/providers/vieux"] = [json({ ok: true })];
    await open(m);
    expect(m.hote.textContent).toContain("Illisible");
    expect(text("#ent-etat .adm-card__title")).toBe("SSO inactif");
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
  const bar = (): string[] =>
    tous("[data-etape]").map((n) => `${n.getAttribute("data-etape")} ${read(n).replace(" : faite", "")}`);
  async function plan(): Promise<{ barre: string[]; etapes: string[][] }> {
    const etapes: string[][] = [];
    for (const n of [1, 2, 3, 4]) {
      await step(n);
      etapes.push(controles());
    }
    return { barre: bar(), etapes };
  }

  it("nouvelle, enregistrée et active : chaque étape montre les mêmes contrôles, et la barre d'étapes est la même", async () => {
    const neuf = mount();
    neuf.reponses["POST /api/admin/auth/providers"] = [json(state({ providers: [OIDC] }))];
    await open(neuf);
    await click("#ent-ajouter");
    await type("#ent-id", "sso");
    await type("#ent-label", "SSO siège");
    await type("#ent-issuer", "https://sso.example.lan/realms/x");
    await step(2);
    await type("#ent-client", "elpis");
    const a = await plan();
    expect(neuf.corps["POST /api/admin/auth/providers"]).toHaveLength(1);
    demonter();
    const saved = mount(state({ providers: [OIDC] }));
    await open(saved);
    await edit(saved);
    const b = await plan();
    demonter();
    const actif = mount(state({ providers: [ACTIF] }));
    await open(actif);
    await edit(actif);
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
    const relever = async (name: string, etapes: number[]): Promise<void> => {
      for (const n of etapes) {
        await step(n);
        const fields = tous<HTMLInputElement>(
          "[data-etape-corps] input, [data-etape-corps] select, [data-etape-corps] textarea",
        );
        for (const c of fields) {
          if (!c.disabled) continue;
          const reason = c.closest("[data-bascule]") ? text("[data-raison-activer]") : c.title;
          if (reason === "")
            sansRaison.push(`${name} ${n} ${c.id || c.closest("label")?.textContent?.trim()}`);
        }
      }
    };
    const neuf = mount();
    await open(neuf);
    await click("#ent-ajouter");
    await relever("nouvelle", [1, 2]);
    demonter();
    const saved = mount(state({ providers: [{ ...OIDC, identities: 2 }] }));
    await open(saved);
    await edit(saved);
    await relever("enregistrée", [1, 2, 3, 4]);
    demonter();
    const actif = mount(state({ providers: [ACTIF] }));
    await open(actif);
    await edit(actif);
    await relever("active", [1, 2, 3, 4]);
    expect(sansRaison).toEqual([]);
  });

  const OPENINGS = [
    ["nouvelle", null, [], "1"],
    ["sans secret", { ...OIDC, has_secret: false }, ["1", "3"], "2"],
    ["sans valeur requise", { ...OIDC, required_groups: [] }, ["1", "2"], "3"],
    ["prête, éteinte", OIDC, ["1", "2", "3"], "4"],
    ["active", ACTIF, ["1", "2", "3", "4"], "4"],
  ] as const;
  for (const [name, p, ticked, ouverte] of OPENINGS)
    it(`source ${name} : coches d'après les réglages enregistrés, ouverte sur l'étape ${ouverte}`, async () => {
      const m = mount(state({ providers: p ? [p] : [] }));
      await open(m);
      if (p) await edit(m);
      else await click("#ent-ajouter");
      expect(faites()).toEqual(ticked);
      expect(currentStep()).toBe(ouverte);
      expect(el(`[data-etape-corps="${ouverte}"]`)).not.toBeNull();
    });

  it("une coche suit les réglages enregistrés, pas la saisie", async () => {
    const m = mount(state({ providers: [{ ...OIDC, has_secret: false }] }));
    m.reponses["PUT /api/admin/auth/providers/sso"] = [
      json(state({ providers: [{ ...OIDC, has_secret: false }] })),
    ];
    m.reponses["PUT /api/admin/auth/providers/sso/secret"] = [json(state({ providers: [OIDC] }))];
    await open(m);
    await edit(m);
    await type("#ent-secret", "s3cret");
    expect(faites()).toEqual(["1", "3"]);
    await click("#ent-suivant");
    expect(m.corps["PUT /api/admin/auth/providers/sso/secret"]).toEqual([{ secret: "s3cret" }]);
    expect(faites()).toEqual(["1", "2", "3"]);
    expect(currentStep()).toBe("3");
  });

  it("nouvelle source : Vérifier attend l'émetteur ; l'étape Activation n'est atteinte qu'après la création, sa case grisée avec sa raison", async () => {
    const m = mount();
    m.reponses["POST /api/admin/auth/providers"] = [
      json(state({ providers: [{ ...OIDC, has_secret: false, required_groups: [] }] })),
    ];
    await open(m);
    await click("#ent-ajouter");
    expect(text("#ent-tiroir-titre")).toBe("Nouvelle source");
    expect(el("[data-etat-pastille]")).toBeNull();
    expect(el("#ent-supprimer")).toBeNull();
    expect(el<HTMLButtonElement>("#ent-tester")?.disabled).toBe(true);
    await type("#ent-issuer", "https://sso.example.lan/realms/x");
    expect(el<HTMLButtonElement>("#ent-tester")?.disabled).toBe(false);
    await step(4);
    expect(currentStep()).toBe("1");
    expect(m.appels.some((a) => a.startsWith("POST"))).toBe(false);
    await type("#ent-label", "SSO siège");
    await type("#ent-id", "sso");
    await step(2);
    await type("#ent-client", "elpis");
    await step(4);
    expect(currentStep()).toBe("4");
    expect(announcements(m)).toEqual(["Source ajoutée"]);
    expect(el<HTMLButtonElement>("#ent-trial")?.disabled).toBe(false);
    expect(el("[data-raison-essai]")).toBeNull();
    expect(el<HTMLInputElement>("#ent-activer")?.disabled).toBe(true);
    expect(text("[data-raison-activer]")).toBe("Valeur requise manquante");
    expect(text("[data-etat-pastille]")).toBe("Éteint");
    expect(el<HTMLButtonElement>("#ent-supprimer")?.disabled).toBe(false);
    await step(3);
    expect(text("[data-aide-second-facteur]")).toBe("· ⚠ Aucune 2FA garantie");
  });

  const CAS = [
    {
      id: "public_url",
      etat: state({
        public_url: "",
        providers: [READY],
        prerequisites: { ...PREREQUISITES, public_url_https: false },
      }),
      raison: "URL de base manquante",
    },
    {
      id: "https",
      etat: state({ providers: [READY], prerequisites: { ...PREREQUISITES, cookie_secure: false } }),
      raison: "HTTPS inactif",
    },
    {
      id: "local_admin",
      etat: state({ providers: [READY], prerequisites: { ...PREREQUISITES, local_admins: 0 } }),
      raison: "Aucun admin local",
    },
    {
      id: "required_group",
      etat: state({ providers: [{ ...READY, required_groups: [] }] }),
      raison: "Valeur requise manquante",
    },
    {
      id: "secret",
      etat: state({ providers: [{ ...READY, has_secret: false }] }),
      raison: "Secret manquant",
    },
    {
      id: "trial",
      etat: state({ providers: [{ ...READY, tested: false }] }),
      raison: "Test requis",
    },
  ] as const;

  for (const cas of CAS)
    it(`condition « ${cas.id} » manquante : la case « Activée » est grisée et en donne la raison`, async () => {
      const m = mount(cas.etat);
      await open(m);
      await edit(m);
      await step(4);
      const c = el<HTMLInputElement>("[data-bascule] input");
      expect(c?.id).toBe("ent-activer");
      expect(c?.disabled).toBe(true);
      expect(tous("[data-raison-activer]").map((n) => n.textContent?.trim())).toEqual([cas.raison]);
      await tick(c);
      expect(c?.checked).toBe(false);
      expect(m.appels.some((a) => a.includes("/enable"))).toBe(false);
    });

  it("les six conditions remplies : case disponible, sans raison ; la cocher envoie l'activation", async () => {
    const m = mount(state({ providers: [READY] }));
    m.reponses["POST /api/admin/auth/providers/sso/enable"] = [json(state({ providers: [ACTIF] }))];
    await open(m);
    await edit(m);
    expect(currentStep()).toBe("4");
    expect(el("[data-raison-activer]")).toBeNull();
    const c = el<HTMLInputElement>("#ent-activer");
    expect(c?.disabled).toBe(false);
    await tick(c);
    expect(m.appels).toContain("POST /api/admin/auth/providers/sso/enable");
    expect(m.confirmations).toEqual([]);
    expect(el<HTMLInputElement>("#ent-desactiver")?.checked).toBe(true);
    expect(faites()).toEqual(["1", "2", "3", "4"]);
    expect(currentStep()).toBe("4");
  });
});

describe("SSO OpenID Connect : carte d'état fidèle à l'état réel", () => {
  const CAS = [
    ["aucun fournisseur activé", state({ providers: [OIDC] }), "SSO inactif", ""],
    [
      "activé mais inopérant",
      state({ providers: [{ ...OIDC, enabled: true, tested: false }] }),
      "SSO inactif",
      "⚠ Sources inopérantes : connexion locale seule",
    ],
    [
      "illisible et activé",
      state({ invalid_providers: [{ id: "vieux", label: "Ancien", enabled: true }] }),
      "SSO inactif",
      "⚠ Sources inopérantes : connexion locale seule",
    ],
    [
      "« Admins seuls » sans fournisseur actif",
      state({ local: { mode: "admins" }, providers: [{ ...OIDC, enabled: true, tested: false }] }),
      "SSO inactif",
      "⚠ Admins seuls connectés",
    ],
    [
      "fournisseur actif",
      state({ local: { mode: "admins" }, providers: [ACTIF] }),
      "SSO actif",
      "Actives : SSO siège",
    ],
  ] as const;
  for (const [name, e, title, phrase] of CAS)
    it(`${name} : « ${title} » et sa phrase`, async () => {
      const m = mount(e);
      await open(m);
      expect(text("#ent-etat .adm-card__title")).toBe(title);
      expect(text("[data-etat-page]")).toBe(phrase);
    });
});

describe("SSO OpenID Connect : raison d'un fournisseur inopérant", () => {
  const INOPERATIVE = { ...OIDC, enabled: true, tested: true };
  const CAS = [
    [
      state({
        public_url: "",
        providers: [INOPERATIVE],
        prerequisites: { ...PREREQUISITES, public_url_https: false },
      }),
      "URL de base manquante",
    ],
    [
      state({ providers: [INOPERATIVE], prerequisites: { ...PREREQUISITES, cookie_secure: false } }),
      "HTTPS inactif (Accès HTTPS)",
    ],
    [
      state({ providers: [INOPERATIVE], prerequisites: { ...PREREQUISITES, local_admins: 0 } }),
      "Aucun admin local (Comptes)",
    ],
    [state({ providers: [{ ...INOPERATIVE, required_groups: [] }] }), "Valeur requise manquante"],
    [state({ providers: [{ ...INOPERATIVE, has_secret: false }] }), "Secret manquant"],
    [state({ providers: [{ ...INOPERATIVE, tested: false }] }), "Test à refaire"],
    [state({ providers: [INOPERATIVE] }), "Condition manquante"],
  ] as const;
  for (const [e, reason] of CAS)
    it(`dit la cause : « ${reason} »`, async () => {
      const m = mount(e);
      await open(m);
      expect(text('[data-fournisseur="sso"] [data-raison-inoperant]')).toBe(`· ${reason}`);
      expect(text('[data-fournisseur="sso"] [data-raison-inoperant]')).not.toContain("d'abord");
    });
});

describe("SSO OpenID Connect : le secret ne part jamais pour un fournisseur activé", () => {
  it("activé depuis une autre session pendant la saisie : le champ se vide, changer d'étape n'envoie que le nom", async () => {
    const m = mount(state({ providers: [READY] }));
    m.reponses["PUT /api/admin/auth/providers/sso"] = [
      json(state({ providers: [{ ...ACTIF, label: "Nouveau nom" }] })),
    ];
    await open(m);
    await edit(m);
    await step(2);
    await type("#ent-secret", "nouveau-secret");
    m.reponses["GET /api/admin/auth"] = [json(state({ providers: [ACTIF] }))];
    await m.A.loadEnterpriseAuth();
    await vider();
    expect(el<HTMLInputElement>("#ent-secret")?.value).toBe("");
    expect(el<HTMLInputElement>("#ent-secret")?.disabled).toBe(true);
    await step(1);
    expect(currentStep()).toBe("1");
    expect(m.appels.some((a) => a.startsWith("PUT"))).toBe(false);
    await type("#ent-label", "Nouveau nom");
    m.A.authForm.value!.secret = "glissé autrement";
    await click("#ent-suivant");
    expect(m.corps["PUT /api/admin/auth/providers/sso"]).toEqual([{ label: "Nouveau nom" }]);
    expect(m.appels.some((a) => a.endsWith("/secret"))).toBe(false);
    expect(text("[data-tiroir-erreur]")).toBe(DISCARDED);
    expect(currentStep()).toBe("1");
    expect(announcements(m)).toEqual([]);
    expect(m.A.authForm.value?.secret).toBe("");
  });

  it("la réponse de l'enregistrement dit le fournisseur activé : le secret saisi ne part pas, la raison est écrite", async () => {
    const m = mount(state({ providers: [READY] }));
    m.reponses["PUT /api/admin/auth/providers/sso"] = [json(state({ providers: [ACTIF] }))];
    await open(m);
    await edit(m);
    await step(2);
    await type("#ent-secret", "nouveau-secret");
    await click("#ent-suivant");
    expect(m.appels).toContain("PUT /api/admin/auth/providers/sso");
    expect(m.corps["PUT /api/admin/auth/providers/sso"]?.[0]).not.toHaveProperty("secret");
    expect(m.appels.some((a) => a.endsWith("/secret"))).toBe(false);
    expect(text("[data-tiroir-erreur]")).toBe("Secret non enregistré : source activée entre-temps");
    expect(currentStep()).toBe("2");
    expect(announcements(m)).toEqual([]);
    expect(el<HTMLInputElement>("#ent-secret")?.value).toBe("");
  });

  it("Supprimer le secret ne part pas pour un fournisseur activé", async () => {
    const m = mount(state({ providers: [ACTIF] }));
    await open(m);
    await edit(m);
    await step(2);
    expect(el<HTMLButtonElement>("#ent-secret-supprimer")?.disabled).toBe(true);
    await m.A.authDeleteSecret();
    expect(m.confirmations).toEqual([]);
    expect(m.appels.some((a) => a.endsWith("/secret"))).toBe(false);
  });
});

describe("SSO OpenID Connect : fournisseur activé pendant la saisie", () => {
  it("activé depuis une autre session : le tiroir est relu du serveur, le nom et la revérification saisis restent et partent seuls", async () => {
    const m = mount(state({ providers: [READY] }));
    m.reponses["PUT /api/admin/auth/providers/sso"] = [
      json(state({ providers: [{ ...ACTIF, label: "Nouveau nom", freshness_days: 30 }] })),
    ];
    await open(m);
    await edit(m);
    await step(3);
    await type("#ent-fraicheur", "30");
    await click('button[aria-label="Retirer elpis"]');
    await type("#ent-groupe", "autres");
    await click("#ent-groupe + button");
    m.A.authForm.value!.label = "Nouveau nom";
    m.A.authForm.value!.issuer = "https://autre.example.lan";
    m.reponses["GET /api/admin/auth"] = [json(state({ providers: [ACTIF] }))];
    await m.A.loadEnterpriseAuth();
    await vider();
    expect(m.A.authForm.value?.required_groups).toEqual(["elpis"]);
    expect(m.A.authForm.value?.issuer).toBe("https://sso.example.lan/realms/x");
    expect(String(el<HTMLInputElement>("#ent-fraicheur")?.value)).toBe("30");
    expect(el<HTMLInputElement>("#ent-groupe")?.disabled).toBe(true);
    await step(1);
    expect(m.corps["PUT /api/admin/auth/providers/sso"]).toEqual([
      { label: "Nouveau nom", freshness_days: 30 },
    ]);
    expect(currentStep()).toBe("1");
    expect(text("[data-tiroir-erreur]")).toBe("");
    expect(el<HTMLInputElement>("#ent-issuer")?.value).toBe("https://sso.example.lan/realms/x");
    expect(el<HTMLInputElement>("#ent-issuer")?.disabled).toBe(true);
    expect(el<HTMLInputElement>("#ent-label")?.value).toBe("Nouveau nom");
  });

  it("activé, tiroir resté sur une saisie qui ne peut pas partir : l'étape ne change pas, le tiroir est relu et le dit", async () => {
    const m = mount(state({ providers: [ACTIF] }));
    m.reponses["PUT /api/admin/auth/providers/sso"] = [
      json(state({ providers: [{ ...ACTIF, label: "Nouveau nom" }] })),
    ];
    await open(m);
    await edit(m);
    await step(1);
    m.A.authForm.value!.required_groups = ["autres"];
    await type("#ent-label", "Nouveau nom");
    await click("#ent-suivant");
    expect(m.corps["PUT /api/admin/auth/providers/sso"]).toEqual([{ label: "Nouveau nom" }]);
    expect(announcements(m)).toEqual([]);
    expect(text("[data-tiroir-erreur]")).toBe(DISCARDED);
    expect(currentStep()).toBe("1");
    expect(m.A.authForm.value?.required_groups).toEqual(["elpis"]);
    expect(el<HTMLInputElement>("#ent-label")?.value).toBe("Nouveau nom");
  });

  it("activé sans rien d'autre de modifié qu'une saisie impossible : rien ne part, le tiroir le dit", async () => {
    const m = mount(state({ providers: [ACTIF] }));
    await open(m);
    await edit(m);
    await step(1);
    m.A.authForm.value!.issuer = "https://autre.example.lan";
    await click("#ent-suivant");
    expect(m.appels.some((a) => a.startsWith("PUT "))).toBe(false);
    expect(announcements(m)).toEqual([]);
    expect(text("[data-tiroir-erreur]")).toBe(DISCARDED);
    expect(currentStep()).toBe("1");
    expect(el<HTMLInputElement>("#ent-issuer")?.value).toBe("https://sso.example.lan/realms/x");
  });
});

describe("SSO OpenID Connect : Activer et Désactiver partent des réglages enregistrés", () => {
  it("modification non enregistrée : la case « Activée » est grisée, la raison le dit, rien ne part", async () => {
    const m = mount(state({ providers: [READY] }));
    await open(m);
    await edit(m);
    expect(el<HTMLInputElement>("#ent-activer")?.disabled).toBe(false);
    m.A.authForm.value!.required_groups = ["autres"];
    await vider();
    expect(el<HTMLInputElement>("#ent-activer")?.disabled).toBe(true);
    expect(text("[data-raison-activer]")).toBe("Modifications non enregistrées");
    expect(await m.A.authToggle(true)).toBe(false);
    await tick(el<HTMLInputElement>("#ent-activer"));
    expect(m.appels.some((a) => a.includes("/enable"))).toBe(false);
    m.A.authForm.value!.required_groups = ["elpis"];
    await vider();
    expect(el<HTMLInputElement>("#ent-activer")?.disabled).toBe(false);
    m.A.authForm.value!.secret = "nouveau-secret";
    await vider();
    expect(el<HTMLInputElement>("#ent-activer")?.disabled).toBe(true);
    expect(text("[data-raison-activer]")).toBe("Modifications non enregistrées");
  });

  it("aller à l'étape Activation enregistre d'abord la saisie : l'activation part des réglages enregistrés", async () => {
    const m = mount(state({ providers: [READY] }));
    m.reponses["PUT /api/admin/auth/providers/sso"] = [
      json(state({ providers: [{ ...READY, required_groups: ["autres"] }] })),
    ];
    m.reponses["POST /api/admin/auth/providers/sso/enable"] = [
      json(state({ providers: [{ ...ACTIF, required_groups: ["autres"] }] })),
    ];
    await open(m);
    await edit(m);
    await step(3);
    await click('button[aria-label="Retirer elpis"]');
    await type("#ent-groupe", "autres");
    await click("#ent-groupe + button");
    await step(4);
    expect(m.corps["PUT /api/admin/auth/providers/sso"]?.[0]).toMatchObject({ required_groups: ["autres"] });
    expect(el("[data-raison-activer]")).toBeNull();
    await tick(el<HTMLInputElement>("#ent-activer"));
    expect(m.appels.filter((a) => !a.startsWith("GET"))).toEqual([
      "PUT /api/admin/auth/providers/sso",
      "POST /api/admin/auth/providers/sso/enable",
    ]);
  });

  it("après Activer puis Désactiver, le tiroir est relu depuis l'état rendu et le focus revient sur la case", async () => {
    const m = mount(state({ providers: [READY] }));
    /** Le navigateur retire le focus d'un contrôle grisé pendant la demande. */
    const greyed = (body: unknown) => () => {
      (document.activeElement as HTMLElement | null)?.blur();
      return json(body);
    };
    m.reponses["POST /api/admin/auth/providers/sso/enable"] = [
      greyed(
        state({ providers: [{ ...ACTIF, label: "Nom du serveur", required_groups: ["elpis", "autres"] }] }),
      ),
    ];
    m.reponses["POST /api/admin/auth/providers/sso/disable"] = [greyed(state({ providers: [READY] }))];
    await open(m);
    await edit(m);
    const c = el<HTMLInputElement>("#ent-activer");
    c?.focus();
    await tick(c);
    expect(text("#ent-tiroir-titre")).toBe("Nom du serveur");
    expect(m.A.authForm.value?.label).toBe("Nom du serveur");
    expect(m.A.authForm.value?.required_groups).toEqual(["elpis", "autres"]);
    expect(document.activeElement).toBe(c);
    expect(c?.id).toBe("ent-desactiver");
    expect(c?.checked).toBe(true);
    m.A.authForm.value!.label = "Brouillon";
    await tick(c);
    expect(m.appels).toContain("POST /api/admin/auth/providers/sso/disable");
    expect(m.messages.at(-1)).toBe(
      "Les sessions des comptes rattachés à « Nom du serveur » seront fermées : ces personnes devront se reconnecter autrement. Vos modifications non enregistrées seront perdues.",
    );
    expect(m.A.authForm.value?.label).toBe("SSO siège");
    expect(document.activeElement).toBe(c);
    expect(c?.id).toBe("ent-activer");
    expect(c?.checked).toBe(false);
  });
});

describe("SSO OpenID Connect : Ajouter enchaîne sur la vérification", () => {
  it("après l'ajout, le tiroir reste ouvert sur la source créée, à l'étape Accès, secret rangé ; « Tester » disponible et focalisé à l'étape Activation", async () => {
    const m = mount();
    m.reponses["POST /api/admin/auth/providers"] = [
      json(state({ providers: [{ ...OIDC, has_secret: false }] })),
    ];
    m.reponses["PUT /api/admin/auth/providers/sso/secret"] = [json(state({ providers: [OIDC] }))];
    await open(m);
    await click("#ent-ajouter");
    expect(text("#ent-tiroir-titre")).toBe("Nouvelle source");
    await type("#ent-label", "SSO siège");
    await type("#ent-id", "sso");
    await type("#ent-issuer", "https://sso.example.lan/realms/x");
    await click("#ent-suivant");
    expect(m.appels.some((a) => !a.startsWith("GET"))).toBe(false);
    await type("#ent-client", "elpis");
    await type("#ent-secret", "s3cret");
    await click("#ent-suivant");
    expect(m.appels).toEqual(
      expect.arrayContaining(["POST /api/admin/auth/providers", "PUT /api/admin/auth/providers/sso/secret"]),
    );
    expect(announcements(m)).toEqual(["Source ajoutée"]);
    expect(m.A.authForm.value?.isNew).toBe(false);
    expect(m.A.authForm.value?.secret).toBe("");
    expect(currentStep()).toBe("3");
    expect(document.activeElement?.id).toBe("ent-claim-groupes");
    expect(text("#ent-tiroir-titre")).toBe("SSO siège");
    expect(text("[data-etat-pastille]")).toBe("Éteint");
    await step(2);
    expect(el<HTMLInputElement>("#ent-secret")?.value).toBe("");
    expect(text("#ent-secret-etat")).toBe("Enregistré");
    await step(1);
    expect(el<HTMLInputElement>("#ent-id")?.disabled).toBe(true);
    await step(4);
    expect(el<HTMLButtonElement>("#ent-trial")?.disabled).toBe(false);
    expect(document.activeElement?.id).toBe("ent-trial");
    expect(text("[data-raison-activer]")).toBe("Test requis");
    expect(announcements(m)).toEqual(["Source ajoutée"]);
  });

  it("l'émetteur se vérifie seul à sa sortie ; le résultat reste après l'ajout, puis s'efface à la première modification", async () => {
    const m = mount();
    m.reponses["POST /api/admin/auth/providers"] = [
      json(state({ providers: [{ ...OIDC, has_secret: false }] })),
    ];
    m.reponses["POST /api/admin/auth/providers/test"] = [
      json({
        ok: true,
        steps: [
          { id: "settings", label: "Réglages", level: "ok", detail: "Réglages valides.", target: null },
        ],
      }),
    ];
    await open(m);
    await click("#ent-ajouter");
    await type("#ent-label", "SSO siège");
    await type("#ent-id", "sso");
    await step(2);
    await type("#ent-client", "elpis");
    await step(1);
    el("#ent-issuer")?.dispatchEvent(new Event("change"));
    await vider();
    expect(m.appels).not.toContain("POST /api/admin/auth/providers/test");
    await type("#ent-issuer", "https://sso.example.lan/realms/x");
    expect(m.appels).not.toContain("POST /api/admin/auth/providers/test");
    el("#ent-issuer")?.dispatchEvent(new Event("change"));
    await vider();
    expect(m.corps["POST /api/admin/auth/providers/test"]?.[0]).toMatchObject({
      issuer: "https://sso.example.lan/realms/x",
      client_id: "elpis",
    });
    expect(text("#ent-essai-synthese")).toBe("✓ Trouvé");
    expect(el("[data-etapes-essai]")).toBeNull();
    await step(3);
    expect(m.A.authForm.value?.isNew).toBe(false);
    await step(1);
    expect(text("#ent-essai-synthese")).toBe("✓ Trouvé");
    await type("#ent-issuer", "https://autre.example.lan");
    expect(el("#ent-essai-synthese")).toBeNull();
  });

  it("« Vérifier » en échec détaille les étapes ; un secret saisi, puis enregistré avec l'ajout, efface ce résultat, qui dépendait du secret absent", async () => {
    const m = mount();
    m.reponses["POST /api/admin/auth/providers"] = [
      json(state({ providers: [{ ...OIDC, has_secret: false }] })),
    ];
    m.reponses["PUT /api/admin/auth/providers/sso/secret"] = [json(state({ providers: [OIDC] }))];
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
    await open(m);
    await click("#ent-ajouter");
    await type("#ent-label", "SSO siège");
    await type("#ent-id", "sso");
    await type("#ent-issuer", "https://sso.example.lan/realms/x");
    await step(2);
    await type("#ent-client", "elpis");
    await step(1);
    await click("#ent-tester");
    expect(text("#ent-essai-synthese")).toBe("✗ Échec");
    expect(text("[data-etapes-essai]")).toContain("Aucun secret client n'est enregistré.");
    await step(2);
    await type("#ent-secret", "s3cret");
    await step(1);
    expect(el("#ent-essai-synthese")).toBeNull();
    await step(3);
    expect(m.corps["PUT /api/admin/auth/providers/sso/secret"]).toHaveLength(1);
    expect(m.A.authForm.value?.isNew).toBe(false);
    await step(1);
    expect(el("#ent-essai-synthese")).toBeNull();
  });
});

describe("SSO OpenID Connect : accessibilité et termes", () => {
  it("les boutons Copier n'existent qu'avec leur adresse, chacun nommé d'après la ligne du fournisseur et relié à son adresse", async () => {
    const m = mount();
    await open(m);
    await click("#ent-ajouter");
    await step(2);
    expect(tous("[data-copier-retour], [data-copier-deconnexion]")).toEqual([]);
    expect(tous("[data-adresse-manque]").map((n) => n.textContent?.trim())).toEqual([
      "Identifiant manquant",
      "Identifiant manquant",
    ]);
    await step(1);
    await type("#ent-id", "sso");
    const MODELS = [
      ["autre", "Copier redirect_uri", "Copier backchannel_logout_uri"],
      ["keycloak", "Copier Valid redirect URIs", "Copier Backchannel logout URL"],
      ["entra", "Copier Redirect URI (Web)", null],
    ] as const;
    for (const [model, nomRetour, nomDeconnexion] of MODELS) {
      await step(1);
      await tick(el<HTMLInputElement>(`[data-modele="${model}"] input`));
      await step(2);
      const retour = el<HTMLButtonElement>("[data-copier-retour]");
      const logout = el<HTMLButtonElement>("[data-copier-deconnexion]");
      expect(retour?.getAttribute("aria-label"), model).toBe(nomRetour);
      expect(el(`#${retour?.getAttribute("aria-describedby") ?? "absent"}`)?.textContent).toBe(
        "https://elpis.example.lan/api/auth/oidc/sso/callback",
      );
      if (nomDeconnexion === null) expect(logout, model).toBeNull();
      else {
        expect(logout?.getAttribute("aria-label"), model).toBe(nomDeconnexion);
        expect(el(`#${logout?.getAttribute("aria-describedby") ?? "absent"}`)?.textContent).toBe(
          "https://elpis.example.lan/api/auth/oidc/sso/backchannel-logout",
        );
      }
    }
  });

  it("chaque puce de prérequis et chaque étape faite a son texte pour lecteur d'écran, placé après le libellé", async () => {
    const m = mount(
      state({
        providers: [OIDC],
        prerequisites: { public_url_https: false, cookie_secure: true, local_admins: 0 },
      }),
    );
    await open(m);
    expect(tous("[data-prerequis] .sr-only").map((n) => n.textContent?.trim())).toEqual([
      ": condition manquante",
      ": condition remplie",
      ": condition manquante",
    ]);
    expect(tous("[data-prerequis] i").every((n) => n.getAttribute("aria-hidden") === "true")).toBe(true);
    const chips = tous("[data-prerequis] button").map(read);
    expect(chips[0]).toMatch(/^URL de base : condition manquante/u);
    expect(chips[1]).toBe("HTTPS : condition remplie");
    expect(chips[2]).toMatch(/^Admin local : condition manquante/u);
    await edit(m);
    expect(tous("[data-etape]").map(read)).toEqual([
      "Fournisseur : faite",
      "Client : faite",
      "Accès : faite",
      "Activation",
    ]);
    expect(el('[data-etape="4"]')?.getAttribute("aria-current")).toBe("step");
  });

  it("l'autorité de certification a son nom pour libellé et son aide en title ; le secret dit une fois où il est rangé", async () => {
    const m = mount(state({ providers: [OIDC] }));
    await open(m);
    await edit(m);
    await step(3);
    expect(el('label[for="ent-ca"]')?.firstChild?.textContent?.trim()).toBe("Certificat CA");
    expect(text('label[for="ent-ca"] code')).toBe("PEM");
    expect(el("#ent-ca")?.title).toBe(
      "Autorité de votre organisation, si le certificat du fournisseur n'est pas reconnu",
    );
    await step(2);
    expect(el("#ent-secret")?.title).toBe("Rangé à part sur le serveur, jamais réaffiché");
    expect(document.body.innerHTML.split("jamais réaffiché")).toHaveLength(2);
  });

  it("les trois identifiants sont distingués", async () => {
    const m = mount(state({ providers: [OIDC] }));
    await open(m);
    expect(el("#ent-prelien-attendu")?.getAttribute("aria-label")).toBe("Identifiant SSO");
    await click("#ent-ajouter");
    const name = (sel: string): string | undefined => el(sel)?.firstChild?.textContent?.trim();
    expect([name('label[for="ent-id"]'), text('label[for="ent-id"] code')]).toEqual(["Identifiant", "id"]);
    await step(2);
    expect([name('label[for="ent-client"]'), text('label[for="ent-client"] code')]).toEqual([
      "ID client",
      "client_id",
    ]);
    await click("#ent-suivant");
    expect(text("[data-tiroir-erreur]")).toBe("Identifiant manquant");
    expect(currentStep()).toBe("2");
  });

  it("l'identifiant suit la règle commune au serveur : adresses écrites seulement pour un identifiant admis", async () => {
    const m = mount();
    await open(m);
    await click("#ent-ajouter");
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
      await step(1);
      await type("#ent-id", id);
      await step(2);
      expect(el("#ent-retour") !== null, id).toBe(REGEX_ID_FOURNISSEUR.test(id));
    }
  });
});

describe("SSO OpenID Connect : la carte Connexion locale suit l'état", () => {
  it("« Admins seuls » devenu indisponible (plus de source active) : le bouton se grise avec sa raison, rien ne part", async () => {
    const m = mount(state({ providers: [ACTIF] }));
    await open(m);
    expect(el<HTMLButtonElement>('[data-mode="admins"]')?.disabled).toBe(false);
    m.reponses["GET /api/admin/auth"] = [json(state({ providers: [OIDC] }))];
    await m.A.loadEnterpriseAuth();
    await vider();
    const admins = el<HTMLButtonElement>('[data-mode="admins"]');
    expect(admins?.disabled).toBe(true);
    expect(admins?.title).toBe("Aucune source active");
    await click('[data-mode="admins"]');
    expect(m.confirmations).toEqual([]);
    expect(m.appels.some((a) => a.startsWith("PUT"))).toBe(false);
    expect(m.A.authMode.value).toBe("all");
    expect(el('[data-mode="all"]')?.getAttribute("aria-pressed")).toBe("true");
  });
});
