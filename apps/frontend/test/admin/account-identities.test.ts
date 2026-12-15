// SPDX-License-Identifier: MIT
/** apps/frontend/test/admin/account-identities.test.ts — console › Accounts: Sign-in column, detaching an identity, deletion note, reset hidden without a local password. */
import { afterEach, describe, expect, it } from "vitest";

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

const IDENTITY = { provider_id: "sso", ext_username: "alice.martin" };
const UTIL = [
  compteConsole(1, "root", { is_admin: 1 }),
  compteConsole(2, "alice", { identity: IDENTITY, has_local_password: false }),
  compteConsole(3, "bob"),
  compteConsole(4, "carole", { identity: { ...IDENTITY, provider_id: "disparu", ext_username: null } }),
];
const DETACH = "POST /api/admin/users/2/identity/detach";

async function open(accepter = true) {
  const m = mount(state([OIDC]), { page: "accounts", utilisateurs: UTIL, accepter });
  await m.A.loadEnterpriseAuth();
  await m.A.loadUsers();
  await vider();
  return m;
}
const row = (name: string): HTMLElement | null =>
  tous("tbody tr").find((tr) => tr.textContent?.includes(name) && tr.querySelector("[data-connexion]")) ??
  null;

describe("page Comptes : identités", () => {
  it("la colonne Connexion dit Locale, ou le fournisseur et l'identifiant externe", async () => {
    await open();
    expect(row("bob")?.querySelector("[data-connexion]")?.textContent?.trim()).toBe("Locale");
    const alice = row("alice")?.querySelector("[data-connexion]")?.textContent ?? "";
    expect(alice).toContain("SSO siège");
    expect(alice).toContain("alice.martin");
    expect(row("carole")?.querySelector("[data-connexion]")?.textContent).toContain("disparu");
    expect(tous("thead th").some((th) => th.textContent?.trim() === "Connexion")).toBe(true);
  });

  it("sans fournisseur ni identité, le tableau est celui d'avant : pas de colonne Connexion, bouton Désactiver gardé", async () => {
    const m = mount(state([]), {
      page: "accounts",
      utilisateurs: [compteConsole(1, "root", { is_admin: 1 }), compteConsole(3, "bob")],
    });
    await m.A.loadEnterpriseAuth();
    await m.A.loadUsers();
    await vider();
    expect(tous("thead th").some((th) => th.textContent?.trim() === "Connexion")).toBe(false);
    expect(tous("[data-connexion]")).toHaveLength(0);
    expect(tous("tbody tr").some((tr) => tr.textContent?.includes("bob"))).toBe(true);
  });

  it("la réinitialisation du mot de passe est masquée sans mot de passe local", async () => {
    await open();
    expect(row("alice")?.querySelector('[aria-label^="Réinitialiser"]')).toBeNull();
    expect(row("bob")?.querySelector('[aria-label^="Réinitialiser"]')).not.toBeNull();
  });

  it("« Détacher » n'existe que pour un compte à identité, jamais pour soi-même", async () => {
    await open();
    expect(row("alice")?.querySelector("[data-detacher]")).not.toBeNull();
    expect(row("bob")?.querySelector("[data-detacher]")).toBeNull();
    expect(row("root")?.querySelector("[data-detacher]")).toBeNull();
  });

  it("détacher demande un mot de passe temporaire et envoie la demande", async () => {
    const m = await open();
    m.reponses[DETACH] = [json({ ok: true })];
    await click("[data-detacher]");
    const dialogue = el('[aria-label="Détacher le compte"]');
    expect(dialogue?.textContent).toContain(
      "Le compte redeviendra local. La personne devra changer ce mot de passe à sa prochaine connexion.",
    );
    expect(el<HTMLButtonElement>("[data-detach-valider]")?.disabled).toBe(true);
    await type("[data-detach-mdp]", "Temporaire-123");
    await click("[data-detach-valider]");
    expect(m.corps[DETACH]).toEqual([{ new_password: "Temporaire-123" }]);
    expect(m.A.detachTarget.value).toBeNull();
    expect(m.appels.filter((a) => a === "GET /api/admin/users-with-groups")).toHaveLength(2);
  });

  it("le refus du serveur (politique de mot de passe) s'affiche et le dialogue reste ouvert", async () => {
    const m = await open();
    m.reponses[DETACH] = [json({ detail: "Mot de passe trop court." }, 400)];
    await click("[data-detacher]");
    await type("[data-detach-mdp]", "a");
    await click("[data-detach-valider]");
    expect(el('[aria-label="Détacher le compte"]')?.textContent).toContain("Mot de passe trop court.");
  });

  it("supprimer un compte à identité rappelle que ce n'est pas bannir", async () => {
    const m = await open();
    const mention =
      "Supprimer n'est pas bannir : le compte sera recréé à la prochaine connexion par le fournisseur d'identité. Pour interdire l'accès, désactivez-le.";
    expect(row("alice")?.querySelector('[aria-label="Supprimer alice"]')?.getAttribute("title")).toContain(
      mention,
    );
    expect(row("bob")?.querySelector('[aria-label="Supprimer bob"]')?.getAttribute("title")).not.toContain(
      "bannir",
    );
    const alice = m.A.usersList.value.find((u) => u.id === 2);
    if (!alice) throw new Error("compte absent");
    await m.A.deleteUser(alice);
    expect(m.textes.at(-1)).toContain(mention);
    const bob = m.A.usersList.value.find((u) => u.id === 3);
    if (!bob) throw new Error("compte absent");
    await m.A.deleteUser(bob);
    expect(m.textes.at(-1)).not.toContain("bannir");
  });
});
