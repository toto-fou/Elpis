// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/provider-trial.test.ts — console › SSO OpenID Connect: steps of a test (levels, grouping by target, empty list) and issuer check at step 1 of the drawer (automatic or "Check", unsaved settings without secret, clearing on input, failure, 429). */
import { createApp, defineComponent, h } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import TestSteps from "../../src/components/admin/TestSteps.vue";
import { resetLoadTracking } from "../../src/features/admin/load-tracking";
import { json, vider } from "../aides";
import {
  OIDC as OIDC_BASE,
  click,
  demonter,
  el,
  step,
  state as etatAide,
  mount,
  type,
} from "./account-linking-help";

const OIDC = { ...OIDC_BASE, issuer: "https://idp.example.lan", scopes: ["openid"] };
const state = (over: Record<string, unknown> = {}) => etatAide([], over);

const STEPS = [
  { id: "settings", label: "Réglages", level: "ok", detail: "Réglages valides.", target: null },
  { id: "tcp", label: "Connexion", level: "warn", detail: "Réponse lente.", target: "idp.example.lan:443" },
  {
    id: "tls",
    label: "Certificat",
    level: "fail",
    detail: "Certificat non reconnu.",
    target: "idp.example.lan:443",
  },
] as const;
const TEST = "POST /api/admin/auth/providers/test";

let appSteps: App | null = null;
afterEach(() => {
  appSteps?.unmount();
  appSteps = null;
  demonter();
  resetLoadTracking();
});

function mountSteps(steps: unknown[]): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  appSteps = createApp(defineComponent({ setup: () => () => h(TestSteps, { steps: steps as never }) }));
  appSteps.mount(host);
  return host;
}

/** Ouvre la source enregistrée sur l'étape 1 (Fournisseur), où se vérifie l'émetteur. */
async function openDrawer(m: ReturnType<typeof mount>): Promise<void> {
  await m.A.loadEnterpriseAuth();
  m.A.authEdit("sso");
  await vider();
  await step(1);
}

/** Nouvelle source remplie à l'étape 1, secret éventuel saisi à l'étape 2, retour à l'étape 1 ; rien n'est créé avant la sortie de l'étape Client. */
async function newSource(m: ReturnType<typeof mount>, secret = ""): Promise<void> {
  await m.A.loadEnterpriseAuth();
  await vider();
  await click("#ent-ajouter");
  await type("#ent-label", "SSO siège");
  await type("#ent-id", "sso");
  await type("#ent-issuer", "https://idp.example.lan");
  await step(2);
  if (secret) await type("#ent-secret", secret);
  await step(1);
}

const stepsDisplayed = (): Element[] => [...document.querySelectorAll("[data-etapes-essai] [data-etape]")];
const records = (m: ReturnType<typeof mount>): string[] =>
  m.appels.filter((a) => a.startsWith("PUT ") || a === "POST /api/admin/auth/providers");

describe("TestSteps", () => {
  it("rend les trois niveaux avec leur pictogramme et leur phrase", () => {
    const host = mountSteps([STEPS[0], { ...STEPS[1], target: null }, { ...STEPS[2], target: null }]);
    const levels = [...host.querySelectorAll("[data-etape]")].map((n) => n.getAttribute("data-niveau"));
    expect(levels).toEqual(["ok", "warn", "fail"]);
    const text = host.textContent ?? "";
    expect(text).toContain("✓");
    expect(text).toContain("⚠");
    expect(text).toContain("✗");
    expect(text).toContain("Certificat non reconnu.");
    expect(host.querySelector('[data-niveau="fail"]')?.className).toContain("text-red-600");
    expect(host.querySelector('[data-niveau="ok"]')?.className).not.toMatch(/red|amber|emerald/u);
    expect(host.querySelector("[data-etapes-essai]")?.getAttribute("aria-live")).toBeNull();
  });

  it("une seule cible : affichée discrètement sur chaque ligne, sans regroupement", () => {
    const host = mountSteps([STEPS[0], STEPS[1], STEPS[2]]);
    expect(host.querySelectorAll("[data-cible-groupe]")).toHaveLength(0);
    expect(host.textContent).toContain("idp.example.lan:443");
  });

  it("plusieurs cibles : les étapes d'une même cible sont regroupées sous elle", () => {
    const host = mountSteps([
      STEPS[0],
      { id: "a1", label: "Connexion", level: "ok", detail: "ok", target: "a.example.lan:636" },
      { id: "b1", label: "Connexion", level: "fail", detail: "refusée", target: "b.example.lan:636" },
      { id: "a2", label: "Certificat", level: "ok", detail: "ok", target: "a.example.lan:636" },
    ]);
    const targets = [...host.querySelectorAll("[data-cible-groupe]")].map((n) => n.textContent?.trim());
    expect(targets).toEqual(["a.example.lan:636", "b.example.lan:636"]);
    const groupeA = host.querySelectorAll("[data-groupe-essai]")[1];
    expect(groupeA?.querySelectorAll("[data-etape]")).toHaveLength(2);
  });

  it("liste vide : une phrase, aucune ligne", () => {
    const host = mountSteps([]);
    expect(host.querySelector("[data-etapes-vide]")).not.toBeNull();
    expect(host.querySelectorAll("[data-etape]")).toHaveLength(0);
  });
});

describe("SSO OpenID Connect : vérification de l'émetteur (étape 1)", () => {
  it("envoie les réglages du formulaire non enregistrés, jamais le secret saisi", async () => {
    const m = mount(state({ providers: [OIDC] }));
    m.reponses[TEST] = [json({ ok: true, steps: [STEPS[0]] })];
    await newSource(m, "jamais-envoye");
    await type("#ent-label", "SSO modifié");
    await click("#ent-tester");
    expect(m.appels.filter((a) => a === TEST)).toHaveLength(1);
    expect(records(m)).toEqual([]);
    const body = m.corps[TEST]?.[0] as Record<string, unknown>;
    expect(body["label"]).toBe("SSO modifié");
    expect(body["type"]).toBe("oidc");
    expect(body["id"]).toBe("sso");
    expect(body["issuer"]).toBe("https://idp.example.lan");
    expect(body).not.toHaveProperty("secret");
    expect(JSON.stringify(body)).not.toContain("jamais-envoye");
  });

  it("l'émetteur se vérifie seul à la validation du champ (change), ni à chaque frappe ni vide ; « Vérifier » relance à la main", async () => {
    const m = mount(state({ providers: [OIDC] }));
    m.reponses[TEST] = [json({ ok: true, steps: [STEPS[0]] })];
    await openDrawer(m);
    const field = el<HTMLInputElement>("#ent-issuer")!;
    await type("#ent-issuer", "https://idp2.example.lan");
    expect(m.appels.filter((a) => a === TEST)).toHaveLength(0);
    field.dispatchEvent(new Event("change", { bubbles: true }));
    await vider();
    expect(m.appels.filter((a) => a === TEST)).toHaveLength(1);
    expect((m.corps[TEST]?.[0] as Record<string, unknown>)["issuer"]).toBe("https://idp2.example.lan");
    expect(el("#ent-essai-synthese")?.textContent?.trim()).toBe("✓ Trouvé");
    expect(records(m)).toEqual([]);
    await click("#ent-tester");
    expect(m.appels.filter((a) => a === TEST)).toHaveLength(2);
    await type("#ent-issuer", "  ");
    field.dispatchEvent(new Event("change", { bubbles: true }));
    await vider();
    expect(m.appels.filter((a) => a === TEST)).toHaveLength(2);
    expect(el<HTMLButtonElement>("#ent-tester")?.disabled).toBe(true);
    expect(el<HTMLButtonElement>("#ent-tester")?.textContent?.trim()).toBe("Vérifier");
  });

  it("vérification réussie : « ✓ Trouvé » sans étapes détaillées, la case « Activée » reste grisée sans test de connexion", async () => {
    const m = mount(state({ providers: [OIDC] }));
    m.reponses[TEST] = [json({ ok: true, steps: [STEPS[0]] })];
    await openDrawer(m);
    await click("#ent-tester");
    expect(el("#ent-essai-synthese")?.textContent?.trim()).toBe("✓ Trouvé");
    expect(stepsDisplayed()).toHaveLength(0);
    await step(4);
    expect(el<HTMLInputElement>("#ent-activer")?.disabled).toBe(true);
    expect(el("[data-raison-activer]")?.textContent?.trim()).toBe("Test requis");
  });

  const READY = { ...OIDC, tested: true };
  const CAS_ACTIVATION: [string, Record<string, unknown>, string, string][] = [
    ["activable", READY, "", ""],
    ["secret manquant", { ...READY, has_secret: false }, "", "Secret manquant"],
    ["modifié, enregistré en changeant d'étape", READY, "Autre libellé", ""],
    ["déjà activé", { ...READY, enabled: true, active: true }, "", ""],
  ];
  for (const [name, p, label, reason] of CAS_ACTIVATION)
    it(`la vérification ne dit rien de l'activation ; la case « Activée » de l'étape 4 donne ce qui manque : ${name}`, async () => {
      const m = mount(state({ providers: [p] }));
      m.reponses[TEST] = [json({ ok: true, steps: [STEPS[0]] })];
      const PUT = "PUT /api/admin/auth/providers/sso";
      if (label) m.reponses[PUT] = [json(state({ providers: [{ ...p, label }] }))];
      await openDrawer(m);
      if (label) await type("#ent-label", label);
      await click("#ent-tester");
      expect(el("#ent-essai-synthese")?.textContent?.trim()).toBe("✓ Trouvé");
      expect(m.appels.filter((a) => a === PUT)).toHaveLength(0);
      if (label) expect((m.corps[TEST]?.[0] as Record<string, unknown>)["label"]).toBe(label);
      await step(4);
      expect(m.appels.filter((a) => a === PUT)).toHaveLength(label ? 1 : 0);
      if (label) expect((m.corps[PUT]?.[0] as Record<string, unknown>)["label"]).toBe(label);
      const caseActivee = el<HTMLInputElement>("[data-bascule] input")!;
      expect(caseActivee.checked).toBe(!!p["enabled"]);
      expect(caseActivee.disabled).toBe(reason !== "");
      expect(el("[data-raison-activer]")?.textContent?.trim() ?? "").toBe(reason);
    });

  it("une vérification ratée affiche « ✗ Échec » et ses étapes détaillées", async () => {
    const m = mount(state({ providers: [OIDC] }));
    m.reponses[TEST] = [json({ ok: false, steps: STEPS })];
    await openDrawer(m);
    await click("#ent-tester");
    expect(el("#ent-essai-synthese")?.textContent?.trim()).toBe("✗ Échec");
    expect(stepsDisplayed()).toHaveLength(3);
  });

  it("un simple avertissement n'est pas annoncé comme un échec", async () => {
    const m = mount(state({ providers: [OIDC] }));
    const avert = [
      { id: "tls", label: "Certificat", level: "warn", detail: "Échéance dans 12 jours.", target: null },
    ];
    m.reponses[TEST] = [json({ ok: true, steps: avert })];
    await openDrawer(m);
    await click("#ent-tester");
    expect(el("#ent-essai-synthese")?.textContent?.trim()).toBe("⚠ Trouvé, avec avertissement");
    expect(stepsDisplayed()).toHaveLength(1);
  });

  it("rien saisi : aucun secret dans la requête, ni l'indication d'un secret saisi", async () => {
    const m = mount(state({ providers: [OIDC] }));
    m.reponses[TEST] = [json({ ok: true, steps: [STEPS[0]] })];
    await openDrawer(m);
    await click("#ent-tester");
    const body = m.corps[TEST]?.[0] as Record<string, unknown>;
    expect(body).not.toHaveProperty("secret");
    expect(body).not.toHaveProperty("secret_entered");
  });

  it("secret saisi et pas encore enregistré : seule l'indication `secret_entered` part, et la saisir efface le contrôle précédent", async () => {
    const m = mount(state({ providers: [OIDC] }));
    m.reponses[TEST] = [json({ ok: true, steps: [STEPS[0]] }), json({ ok: true, steps: [STEPS[0]] })];
    await newSource(m);
    await click("#ent-tester");
    expect(el("#ent-essai-synthese")).not.toBeNull();
    expect(m.corps[TEST]?.[0]).not.toHaveProperty("secret_entered");
    await step(2);
    await type("#ent-secret", "secret-saisi-1");
    expect(m.A.authCheck.value).toBeNull();
    await step(1);
    expect(el("#ent-essai-synthese")).toBeNull();
    await click("#ent-tester");
    const body = m.corps[TEST]?.[1] as Record<string, unknown>;
    expect(body["secret_entered"]).toBe(true);
    expect(body).not.toHaveProperty("secret");
    expect(JSON.stringify(body)).not.toContain("secret-saisi-1");
    expect(records(m)).toEqual([]);
  });

  it("le secret saisi ne part pas dans la requête de test, n'est ni affiché ni gardé, et disparaît avec le tiroir", async () => {
    const SECRET = "S3cret-d-essai-unique";
    const log: string[] = [];
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((n) =>
      vi.spyOn(console, n).mockImplementation((...a: unknown[]) => void log.push(a.map(String).join(" "))),
    );
    try {
      const m = mount(state({ providers: [OIDC] }));
      m.reponses[TEST] = [json({ ok: true, steps: [STEPS[0]] })];
      await newSource(m, SECRET);
      await click("#ent-tester");
      const body = m.corps[TEST]?.[0] as Record<string, unknown>;
      expect(body).not.toHaveProperty("secret");
      for (const key of Object.keys(m.corps)) expect(JSON.stringify(m.corps[key])).not.toContain(SECRET);
      expect(m.appels.some((a) => a.includes(SECRET))).toBe(false);
      expect(JSON.stringify(m.A.authCheck.value)).not.toContain(SECRET);
      expect(JSON.stringify(m.A.authState.value)).not.toContain(SECRET);
      expect(document.body.textContent).not.toContain(SECRET);
      await step(2);
      expect(el<HTMLInputElement>("#ent-secret")?.type).toBe("password");
      expect(document.body.textContent).not.toContain(SECRET);
      m.A.authClose();
      await vider();
      expect(m.A.authForm.value).toBeNull();
      expect(JSON.stringify(m.A.authCheck.value)).not.toContain(SECRET);
      await click("#ent-ajouter");
      await step(2);
      expect(el<HTMLInputElement>("#ent-secret")?.value).toBe("");
      expect(JSON.stringify(m.A.authForm.value)).not.toContain(SECRET);
      expect(document.body.innerHTML).not.toContain(SECRET);
      expect(window.location.href).not.toContain(SECRET);
      expect(JSON.stringify({ ...window.localStorage })).not.toContain(SECRET);
      expect(JSON.stringify({ ...window.sessionStorage })).not.toContain(SECRET);
      expect(log.join("\n")).not.toContain(SECRET);
    } finally {
      spies.forEach((x) => x.mockRestore());
    }
  });

  it("un test ne recharge pas l'état", async () => {
    const m = mount(state({ providers: [OIDC] }));
    m.reponses[TEST] = [json({ ok: true, steps: [STEPS[0]] })];
    await openDrawer(m);
    await click("#ent-tester");
    expect(m.appels.filter((a) => a === TEST)).toHaveLength(1);
    expect(m.appels.filter((a) => a === "GET /api/admin/auth")).toHaveLength(1);
  });

  it("pendant la vérification : bouton grisé, indicateur d'attente, un seul envoi", async () => {
    const m = mount(state({ providers: [OIDC] }));
    let end: (r: Response) => void = () => undefined;
    m.reponses[TEST] = [() => new Promise<Response>((r) => (end = r))];
    await openDrawer(m);
    await click("#ent-tester");
    const b = el<HTMLButtonElement>("#ent-tester");
    expect(b?.disabled).toBe(true);
    const pending = el("[data-verification]");
    expect(pending?.textContent).toContain("Vérification…");
    expect(pending?.querySelector(".animate-spin")).not.toBeNull();
    await click("#ent-tester");
    el("#ent-issuer")?.dispatchEvent(new Event("change", { bubbles: true }));
    await vider();
    expect(m.appels.filter((a) => a === TEST)).toHaveLength(1);
    end(json({ ok: true, steps: [STEPS[0]] }));
    await vider();
    expect(el<HTMLButtonElement>("#ent-tester")?.disabled).toBe(false);
    expect(el("#ent-essai-synthese")).not.toBeNull();
    expect(el("[data-verification] .animate-spin")).toBeNull();
  });

  it("le résultat s'efface dès qu'un champ change", async () => {
    const m = mount(state({ providers: [OIDC] }));
    m.reponses[TEST] = [json({ ok: false, steps: STEPS })];
    await openDrawer(m);
    await click("#ent-tester");
    expect(el("#ent-essai-synthese")).not.toBeNull();
    expect(stepsDisplayed()).toHaveLength(3);
    await type("#ent-label", "Autre libellé");
    expect(el("#ent-essai-synthese")).toBeNull();
    expect(stepsDisplayed()).toHaveLength(0);
  });

  it("une réponse arrivée après une modification du formulaire est ignorée", async () => {
    const m = mount(state({ providers: [OIDC] }));
    let end: (r: Response) => void = () => undefined;
    m.reponses[TEST] = [() => new Promise<Response>((r) => (end = r))];
    await openDrawer(m);
    await click("#ent-tester");
    await type("#ent-label", "Autre libellé");
    end(json({ ok: true, steps: [STEPS[0]] }));
    await vider();
    expect(el("#ent-essai-synthese")).toBeNull();
    expect(el<HTMLButtonElement>("#ent-tester")?.disabled).toBe(false);
  });

  it("un 429 affiche le message du serveur", async () => {
    const m = mount(state({ providers: [OIDC] }));
    const detail = "Deux tests sont déjà en cours, réessayez dans un instant.";
    m.reponses[TEST] = [json({ detail }, 429)];
    await openDrawer(m);
    await click("#ent-tester");
    expect(el("#ent-essai-erreur")?.textContent?.trim()).toBe(detail);
    expect(el("#ent-essai-synthese")).toBeNull();
  });

  it("la carte Fournisseurs ne dit plus que le test est indisponible", async () => {
    const m = mount(state({ providers: [OIDC] }));
    await m.A.loadEnterpriseAuth();
    await vider();
    expect(m.hote.textContent).not.toContain("pas encore disponible");
  });
});
