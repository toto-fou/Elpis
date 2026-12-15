// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/account-linking.test.ts — console › SSO OpenID Connect: prepared links, from the "Accounts to link" card of the page (chosen source or the only saved one), privileged account confirmed by a window. */
import { afterEach, describe, expect, it } from "vitest";

import { shortDateTime } from "../../src/features/admin/timestamps";
import { resetLoadTracking } from "../../src/features/admin/load-tracking";
import { json } from "../aides";
import {
  OIDC,
  click,
  compteConsole,
  demonter,
  el,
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

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const TITRE_PRIVILEGIE = "Lier un compte privilégié";
const AIDE_DISPENSE = "Identité vérifiée hors ligne ; identifiant non modifiable chez le fournisseur";
const AIDE_DISPENSE_ADMIN = "Jamais pour un administrateur ou un modérateur";
const titreDispense = (): string | undefined => el("#ent-prelien-dispense")?.closest("label")?.title;

describe("rattachements préparés", () => {
  const PRE = "/api/admin/auth/providers/sso/prelinks";
  const ITEM = {
    id: 7,
    username: "alice",
    expected: "alice@sso",
    waiver: true,
    expires_at: 2000000000,
  };
  const UTIL = [
    compteConsole(1, "root", { is_admin: 1 }),
    compteConsole(2, "alice"),
    compteConsole(3, "bob", { identity: { provider_id: "sso", ext_username: "bob" } }),
    compteConsole(4, "carole", { is_admin: 2 }),
  ];

  async function openSso(items: unknown[] = [ITEM]) {
    const m = mount(state([OIDC]), { utilisateurs: UTIL });
    m.reponses["GET " + PRE] = [json({ items })];
    await m.A.loadEnterpriseAuth();
    await vider();
    await wait(20);
    await vider();
    return m;
  }

  it("la carte « Comptes à lier » porte les liens préparés, sans ouvrir le tiroir ; seule source présélectionnée, sans sélecteur", async () => {
    const m = await openSso();
    expect(m.A.authForm.value).toBeNull();
    expect(document.querySelector(".adm-drawer")).toBeNull();
    const card = m.hote.querySelector("#ent-comptes[data-prelinks]");
    expect(card?.querySelector("#ent-prelien-h")?.textContent).toBe("Comptes à lier");
    expect(card?.querySelector("[data-prelink]")?.textContent).toContain("alice@sso");
    expect(el("#ent-prelien-fournisseur")).toBeNull();
    expect(el("[data-prelinks-raison]")?.textContent?.trim()).toBe("");
    expect(el<HTMLSelectElement>("#ent-prelien-compte")?.disabled).toBe(false);
    expect(m.appels).toContain("GET " + PRE);
    const describes = el("#ent-prelien-compte")?.getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(describes)?.textContent?.trim()).toBe("");
  });

  it("aucune source : carte visible, grisée, avec sa raison écrite", async () => {
    const m = mount(state([]), { utilisateurs: UTIL });
    await m.A.loadEnterpriseAuth();
    await vider();
    expect(el("[data-prelinks-raison]")?.textContent?.trim()).toBe("Aucune source");
    expect(el("#ent-prelien-fournisseur")).toBeNull();
    for (const sel of [
      "#ent-prelien-compte",
      "#ent-prelien-attendu",
      "#ent-prelien-dispense",
      "#ent-prelien-ajouter",
    ])
      expect(el<HTMLInputElement>(sel)?.disabled, sel).toBe(true);
    expect(m.appels.some((a) => a.includes("/prelinks"))).toBe(false);
  });

  it("aucune source : chaque champ grisé est décrit par la raison", async () => {
    const m = mount(state([]), { utilisateurs: UTIL });
    await m.A.loadEnterpriseAuth();
    await vider();
    for (const sel of ["#ent-prelien-compte", "#ent-prelien-attendu", "#ent-prelien-dispense"])
      expect(el(sel)?.getAttribute("aria-describedby")?.split(" ") ?? [], sel).toContain(
        "ent-prelien-raison",
      );
  });

  it("plusieurs fournisseurs : rien n'est choisi d'office, le choix charge la liste de ce fournisseur", async () => {
    const OTHER = { ...OIDC, id: "autre", label: "Autre" };
    const m = mount(state([OIDC, OTHER]), { utilisateurs: UTIL });
    m.reponses["GET /api/admin/auth/providers/autre/prelinks"] = [json({ items: [ITEM] })];
    m.reponses["POST /api/admin/auth/providers/autre/prelinks"] = [json(ITEM)];
    await m.A.loadEnterpriseAuth();
    await vider();
    expect(el<HTMLSelectElement>("#ent-prelien-fournisseur")?.value).toBe("");
    expect(el("#ent-prelien-fournisseur")?.getAttribute("aria-label")).toBe("Source");
    expect(el("[data-prelinks-raison]")?.textContent?.trim()).toBe("Source à choisir");
    expect(el<HTMLSelectElement>("#ent-prelien-compte")?.disabled).toBe(true);
    expect(m.appels.some((a) => a.includes("/prelinks"))).toBe(false);
    await type("#ent-prelien-fournisseur", "autre");
    await wait(20);
    await vider();
    expect(m.appels).toContain("GET /api/admin/auth/providers/autre/prelinks");
    expect(el("[data-prelinks-raison]")?.textContent?.trim()).toBe("");
    expect(el("[data-prelink]")?.textContent).toContain("alice@sso");
    await type("#ent-prelien-compte", "2");
    await type("#ent-prelien-attendu", "alice@sso");
    await click("#ent-prelien-ajouter");
    expect(m.corps["POST /api/admin/auth/providers/autre/prelinks"]).toHaveLength(1);
    expect(m.corps["POST " + PRE]).toBeUndefined();
  });

  it("compte privilégié : refuser la fenêtre de confirmation n'envoie rien", async () => {
    const m = await openSso([]);
    m.refuser();
    await type("#ent-prelien-compte", "1");
    await type("#ent-prelien-attendu", "root@sso");
    await click("#ent-prelien-ajouter");
    expect(m.confirmations).toEqual([TITRE_PRIVILEGIE]);
    expect(m.corps["POST " + PRE]).toBeUndefined();
    expect(el<HTMLSelectElement>("#ent-prelien-compte")?.value).toBe("1");
    expect(el<HTMLInputElement>("#ent-prelien-attendu")?.value).toBe("root@sso");
  });

  it("liste les rattachements préparés et propose les seuls comptes sans identité", async () => {
    await openSso();
    expect(el("[data-prelinks] [aria-label='Liens préparés']")).not.toBeNull();
    expect(el("[data-prelink]")?.textContent).toContain("alice");
    expect(el("[data-prelink]")?.textContent).toContain("alice@sso");
    expect(el("[data-prelink]")?.textContent).toContain("Sans ancien mot de passe");
    expect(el("[data-prelink] .font-medium")?.textContent).toBe("alice");
    expect(el("[data-prelink-attendu]")?.textContent).toBe("alice@sso");
    expect(el("[data-prelink-supprimer]")?.getAttribute("aria-label")).toBe("Supprimer le lien de alice");
    const options = tous<HTMLOptionElement>("#ent-prelien-compte option").map((o) => o.textContent?.trim());
    expect(options).toEqual(["Compte…", "root (administrateur)", "alice", "carole (modérateur)"]);
  });

  it("ajoute un rattachement : corps exact, dispense cochable pour un compte ordinaire, sans fenêtre de confirmation", async () => {
    const m = await openSso([]);
    m.reponses["POST " + PRE] = [json(ITEM)];
    m.reponses["GET " + PRE] = [json({ items: [ITEM] })];
    await type("#ent-prelien-compte", "2");
    await type("#ent-prelien-attendu", " alice@sso ");
    expect(titreDispense()).toBe(AIDE_DISPENSE);
    await click("#ent-prelien-dispense");
    await click("#ent-prelien-ajouter");
    expect(m.confirmations).toEqual([]);
    expect(m.corps["POST " + PRE]).toEqual([
      { user_id: 2, expected: "alice@sso", waiver: true, confirm_admin: false },
    ]);
    expect(el("[data-prelink]")).not.toBeNull();
  });

  it("administrateur : dispense grisée et décochée, liaison confirmée par la fenêtre", async () => {
    const m = await openSso([]);
    await click("#ent-prelien-dispense");
    expect(el<HTMLInputElement>("#ent-prelien-dispense")?.checked).toBe(true);
    await type("#ent-prelien-compte", "1");
    await type("#ent-prelien-attendu", "root@sso");
    const dispense = el<HTMLInputElement>("#ent-prelien-dispense");
    expect(dispense?.disabled).toBe(true);
    expect(dispense?.checked).toBe(false);
    expect(titreDispense()).toBe(AIDE_DISPENSE_ADMIN);
    m.reponses["POST " + PRE] = [json(ITEM)];
    await click("#ent-prelien-ajouter");
    expect(m.confirmations).toEqual([TITRE_PRIVILEGIE]);
    expect(m.messages[0]).toContain("« root »");
    expect(m.corps["POST " + PRE]).toEqual([
      { user_id: 1, expected: "root@sso", waiver: false, confirm_admin: true },
    ]);
  });

  it("modérateur : dispense grisée, liaison confirmée par la fenêtre, aide de la dispense affichée", async () => {
    const m = await openSso([]);
    expect(titreDispense()).toBe(AIDE_DISPENSE);
    await type("#ent-prelien-compte", "4");
    await type("#ent-prelien-attendu", "carole@sso");
    expect(el<HTMLInputElement>("#ent-prelien-dispense")?.disabled).toBe(true);
    expect(titreDispense()).toBe(AIDE_DISPENSE_ADMIN);
    m.reponses["POST " + PRE] = [json(ITEM)];
    await click("#ent-prelien-ajouter");
    expect(m.confirmations).toEqual([TITRE_PRIVILEGIE]);
    expect(m.messages[0]).toContain("« carole »");
    expect(m.corps["POST " + PRE]).toEqual([
      { user_id: 4, expected: "carole@sso", waiver: false, confirm_admin: true },
    ]);
  });

  it("l'échéance affichée est celle du serveur", async () => {
    const deadline = 1_700_000_000 + 72 * 3600;
    await openSso([{ ...ITEM, waiver: true, expires_at: deadline }]);
    expect(el("[data-prelink]")?.textContent).toContain("expire à " + shortDateTime(deadline));
  });

  it("une erreur 400 ou 409 affiche le détail du serveur", async () => {
    const m = await openSso([]);
    m.reponses["POST " + PRE] = [json({ detail: "Ce compte a déjà un rattachement préparé." }, 409)];
    await type("#ent-prelien-compte", "2");
    await type("#ent-prelien-attendu", "alice@sso");
    await click("#ent-prelien-ajouter");
    expect(el("[data-prelinks-erreur]")?.textContent).toContain("Ce compte a déjà un rattachement préparé.");
  });

  it("supprime un rattachement préparé après confirmation", async () => {
    const m = await openSso();
    m.reponses["DELETE " + PRE + "/7"] = [json({ ok: true })];
    m.reponses["GET " + PRE] = [json({ items: [] })];
    await click("[data-prelink-supprimer]");
    expect(m.confirmations).toEqual(["Supprimer ce lien préparé"]);
    expect(m.appels).toContain("DELETE " + PRE + "/7");
    expect(el("[data-prelink]")).toBeNull();
  });
});
