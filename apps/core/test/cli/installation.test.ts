// SPDX-License-Identifier: MIT
/** apps/core/test/cli/installation.test.ts — `exploitation.mjs admin` et `connecteur` de `./elpis configure` : base créée par le core, compte administrateur, préréglages de connecteur (la clé dans le coffre : installation-coffre.test.ts). */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { verifyUser } from "@elpis/auth";
import { invalidateConfigCache, overrideConfig } from "@elpis/config";
import { ouvrirBase } from "@elpis/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { commandeAdmin, commandeConnecteur } from "../../src/cli/installation";

let racine: string;
let restaurer: () => void;

async function appel(
  commande: typeof commandeAdmin,
  requete: unknown,
): Promise<{ code: number; reponse: Record<string, unknown> }> {
  let sortie = "";
  const texte = typeof requete === "string" ? requete : JSON.stringify(requete);
  const code = await commande(texte, { sortie: (t) => void (sortie += t), erreur: () => undefined });
  return { code, reponse: JSON.parse(sortie) as Record<string, unknown> };
}

async function avecBase<T>(f: (b: ReturnType<typeof ouvrirBase>) => Promise<T>): Promise<T> {
  const b = ouvrirBase({ backend: "sqlite", path: join(racine, "user_db", "app.db") });
  try {
    return await f(b);
  } finally {
    await b.fermer();
  }
}

beforeAll(() => {
  racine = mkdtempSync(join(tmpdir(), "elpis-installation-"));
  restaurer = overrideConfig({
    CONFIG_JSON_PATH: join(racine, "config.json"),
    DB_PATH: join(racine, "user_db", "app.db"),
    DB_BACKEND: "sqlite",
    DATA_DIR: racine,
  });
  invalidateConfigCache();
});

afterAll(() => {
  restaurer();
  invalidateConfigCache();
  rmSync(racine, { recursive: true, force: true });
});

describe("exploitation.mjs admin", () => {
  it("list crée la base comme au démarrage et la rend vide", async () => {
    expect(await appel(commandeAdmin, { action: "list" })).toEqual({
      code: 0,
      reponse: { ok: true, users: [] },
    });
    const migrations = await avecBase((b) =>
      b.get<{ n: number }>("SELECT COUNT(*) AS n FROM schema_migrations"),
    );
    expect(Number(migrations?.n)).toBeGreaterThan(0);
  });

  it("check et create refusent un nom invalide (code 1, message)", async () => {
    const check = await appel(commandeAdmin, { action: "check", username: "mauvais nom" });
    expect(check.code).toBe(1);
    expect(check.reponse).toMatchObject({
      ok: false,
      error: expect.stringContaining(
        "invalid username: only the characters A-Z a-z 0-9 _ - are allowed (no space nor accent, they would make the folder collide with another account's).",
      ),
    });
    expect((await appel(commandeAdmin, { action: "check", username: "chef" })).reponse).toEqual({ ok: true });
    const cree = await appel(commandeAdmin, {
      action: "create",
      username: "mauvais nom",
      password: "motdepasse",
    });
    expect(cree).toMatchObject({ code: 1, reponse: { ok: false } });
  });

  it("create pose un administrateur, must_change_pwd suivi ; mot de passe vide refusé", async () => {
    expect(
      (await appel(commandeAdmin, { action: "create", username: "chef", password: "" })).reponse,
    ).toEqual({
      ok: false,
      error: "empty password",
    });
    const cree = await appel(commandeAdmin, {
      action: "create",
      username: "chef",
      password: "motdepasse1",
      must_change_pwd: true,
    });
    expect(cree).toEqual({ code: 0, reponse: { ok: true } });
    expect((await appel(commandeAdmin, { action: "list" })).reponse).toEqual({
      ok: true,
      users: [{ username: "chef", is_admin: 1 }],
    });
    await avecBase(async (b) => {
      expect(await verifyUser(b, "chef", "motdepasse1")).not.toBeNull();
      const ligne = await b.get<{ must_change_pwd: number }>(
        "SELECT must_change_pwd FROM users WHERE username='chef'",
      );
      expect(Number(ligne?.must_change_pwd)).toBe(1);
    });
  });

  it("password closes the sessions of the account", async () => {
    const before = Date.now() / 1000;
    await appel(commandeAdmin, { action: "password", username: "chef", password: "motdepasse1" });
    await avecBase(async (b) => {
      const row = await b.get<{ session_min_ts: number }>(
        "SELECT session_min_ts FROM users WHERE username='chef'",
      );
      expect(Number(row?.session_min_ts)).toBeGreaterThanOrEqual(before);
      return {};
    });
  });

  it("password change le mot de passe ; compte inconnu, action inconnue et JSON illisible refusés", async () => {
    expect(
      (await appel(commandeAdmin, { action: "password", username: "chef", password: "nouveau-mdp" })).reponse,
    ).toEqual({ ok: true });
    await avecBase(async (b) => {
      expect(await verifyUser(b, "chef", "nouveau-mdp")).not.toBeNull();
      expect(await verifyUser(b, "chef", "motdepasse1")).toBeNull();
    });
    expect(
      (await appel(commandeAdmin, { action: "password", username: "personne", password: "x" })).reponse,
    ).toMatchObject({ ok: false, error: expect.stringContaining('account "personne" not found') });
    expect((await appel(commandeAdmin, { action: "supprimer" })).code).toBe(1);
    expect(await appel(commandeAdmin, "pas du json")).toMatchObject({ code: 1, reponse: { ok: false } });
    expect(await appel(commandeAdmin, "[]")).toMatchObject({ code: 1, reponse: { ok: false } });
  });
});

describe("exploitation.mjs admin : compte sans mot de passe local", () => {
  it("password refuse un compte sans mot de passe local et ne touche pas à son empreinte", async () => {
    await avecBase(async (b) => {
      await b.run("UPDATE users SET pass_hash='!' WHERE username='chef'");
      return {};
    });
    const r = await appel(commandeAdmin, { action: "password", username: "chef", password: "encore-un-mdp" });
    expect(r).toMatchObject({
      code: 1,
      reponse: { ok: false, error: expect.stringContaining('account "chef" has no local password') },
    });
    await avecBase(async (b) => {
      const ligne = await b.get<{ pass_hash: string }>("SELECT pass_hash FROM users WHERE username='chef'");
      expect(ligne?.pass_hash).toBe("!");
      expect(await verifyUser(b, "chef", "encore-un-mdp")).toBeNull();
      await b.run("UPDATE users SET pass_hash='x' WHERE username='chef'");
      return {};
    });
  });
});

describe("exploitation.mjs connecteur", () => {
  it("preset rend l'adresse et le protocole ; fournisseur inconnu refusé", async () => {
    expect((await appel(commandeConnecteur, { action: "preset", provider: "anthropic" })).reponse).toEqual({
      ok: true,
      wire: "anthropic",
      base_url: "https://api.anthropic.com",
      label: "Anthropic (Claude)",
    });
    expect(await appel(commandeConnecteur, { action: "preset", provider: "inconnu" })).toMatchObject({
      code: 1,
      reponse: { ok: false },
    });
  });
});
