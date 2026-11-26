// SPDX-License-Identifier: MIT
/** apps/core/test/cli/auth-commande.test.ts — `./elpis auth status|off` : `off` éteint tous les fournisseurs, rouvre le mot de passe local, coupe les sessions des comptes rattachés, écrit `auth.cli.off` au journal et ne touche à aucune autre clé de config.json. */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createUser, getUser } from "@elpis/auth";
import { surchargerConfig, invalidateConfigCache } from "@elpis/config";
import { initialiserBase, ouvrirBase } from "@elpis/db";
import type { Base } from "@elpis/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { commandeAuth } from "../../src/cli/identite";
import { avecAuditCli } from "../../src/cli/journal-cli";
import { oidcValide } from "../identity/aides";

let racine: string;
let restaurer: () => void;
let base: Base;

function sorties(): {
  sortie: (t: string) => void;
  erreur: (t: string) => void;
  out: string[];
  err: string[];
} {
  const out: string[] = [];
  const err: string[] = [];
  return { sortie: (t) => void out.push(t), erreur: (t) => void err.push(t), out, err };
}

const chemin = (): string => join(racine, "config.json");
const lire = (): Record<string, unknown> =>
  JSON.parse(readFileSync(chemin(), "utf8")) as Record<string, unknown>;
const ecrire = (c: unknown): void => {
  writeFileSync(chemin(), JSON.stringify(c, null, 2));
  invalidateConfigCache();
};

beforeEach(async () => {
  racine = mkdtempSync(join(tmpdir(), "elpis-auth-cli-"));
  mkdirSync(join(racine, "audit"));
  restaurer = surchargerConfig({
    CONFIG_JSON_PATH: chemin(),
    DB_PATH: join(racine, "app.db"),
    DB_BACKEND: "sqlite",
  });
  invalidateConfigCache();
  base = ouvrirBase({ backend: "sqlite", path: join(racine, "app.db") });
  await initialiserBase(base);
});
afterEach(async () => {
  await base.fermer();
  restaurer();
  invalidateConfigCache();
  rmSync(racine, { recursive: true, force: true });
});

const ouvrir = (): Base => ouvrirBase({ backend: "sqlite", path: join(racine, "app.db") });
const env = (): NodeJS.ProcessEnv => ({
  ELPIS_AUDIT_DIR: join(racine, "audit"),
  ELPIS_VAULT_KEY: Buffer.alloc(32, 7).toString("base64"),
});

describe("auth status", () => {
  it("instance sans section : réglages d'aujourd'hui, aucun fournisseur", async () => {
    const s = sorties();
    expect(await commandeAuth(["status"], s, { env: env(), ouvrir })).toBe(0);
    const t = s.out.join("");
    expect(t).toContain("Mot de passe local : tous les comptes");
    expect(t).toContain("Fournisseurs : aucun");
    expect(t).toContain("Administrateurs locaux actifs : 0");
  });

  it("connexion sécurisée annoncée « au prochain démarrage » : cookie Secure ET HTTPS en service, `same_site: none` n'y suffit pas", async () => {
    const dit = async (security: unknown): Promise<string> => {
      ecrire({ security });
      const s = sorties();
      expect(await commandeAuth(["status"], s, { env: env(), ouvrir })).toBe(0);
      return s.out.join("");
    };
    const oui = "Connexion sécurisée (https) : oui (au prochain démarrage)";
    const non = "Connexion sécurisée (https) : non (au prochain démarrage)";
    expect(await dit({ https: { enabled: true }, session: { https_only: true } })).toContain(oui);
    expect(await dit({ session: { https_only: true } })).toContain(non);
    expect(await dit({ https: { enabled: false }, session: { same_site: "none" } })).toContain(non);
    expect(await dit({ https: { enabled: true }, session: { same_site: "none" } })).toContain(oui);
    expect(await dit({})).toContain(non);
  });

  it("fournisseurs : id, type, activé, actif (inopérant si activé sans être actif), testé ; un fournisseur illisible est dit tel", async () => {
    await createUser(base, "chef", "mdp-chef-1", { isAdmin: 1 });
    ecrire({
      auth: {
        local: { mode: "admins" },
        providers: [oidcValide({ id: "autre", enabled: true }), { id: "casse", enabled: true }, oidcValide()],
      },
    });
    const s = sorties();
    expect(await commandeAuth(["status"], s, { env: env(), ouvrir })).toBe(0);
    const t = s.out.join("");
    expect(t).toContain("administrateurs seulement");
    expect(t).toContain("Administrateurs locaux actifs : 1");
    expect(t).toMatch(
      /Fournisseur autre {2}type oidc {2}activé oui {2}actif non \(inopérant\) {2}testé non/u,
    );
    expect(t).toMatch(/Fournisseur sso {2}type oidc {2}activé non {2}actif non {2}testé non/u);
    expect(t).toMatch(/Fournisseur casse {2}réglages illisibles {2}activé oui {2}actif non \(inopérant\)/u);
    expect(t).not.toMatch(/allumé|éteint/u);
  });

  it("usage : argument inconnu ou en trop, code 2", async () => {
    for (const argv of [[], ["x"], ["status", "x"], ["off", "--force"]]) {
      const s = sorties();
      expect(await commandeAuth(argv, s, { env: env(), ouvrir }), argv.join(" ")).toBe(2);
      expect(s.err.join("")).toContain("usage");
    }
  });
});

describe("auth off", () => {
  it("éteint tout, rouvre le mot de passe local, coupe les sessions rattachées, journalise, ne touche à rien d'autre", async () => {
    const alice = await createUser(base, "alice", "mdp-alice-1");
    const bob = await createUser(base, "bob", "mdp-bob-1");
    await base.run(
      "INSERT INTO user_identities(user_id, provider_id, subject, issuer, linked_by, linked_at) VALUES(?,?,?,?,?,?)",
      [alice, "autre", "s1", "i", "admin", 1],
    );
    const autres = {
      app: { sandbox_quota_mb: 5120 },
      security: { session: { global_min_ts: 12.5 }, audit: { retention_days: 365 } },
      llm: { endpoints: [] },
    };
    const p2 = oidcValide({ enabled: true });
    ecrire({
      ...autres,
      auth: {
        public_url: "https://elpis.exemple.lan",
        local: { mode: "admins" },
        providers: [
          oidcValide({ id: "autre", enabled: true, required_groups: ["cn=a"] }),
          p2,
          "bizarre",
          { id: "casse", enabled: true },
        ],
      },
    });
    const s = sorties();
    const code = await avecAuditCli(
      "auth.cli.off",
      (retenir) => commandeAuth(["off"], s, { env: env(), ouvrir, retenir, maintenant: () => 1_900_000_000 }),
      { env: env(), racine, utilisateurOs: "operateur" },
    );
    expect(code).toBe(0);
    const apres = lire();
    const { auth, ...reste } = apres as {
      auth: { public_url: string; local: { mode: string }; providers: unknown[] };
    };
    expect(reste).toEqual(autres);
    expect(auth.public_url).toBe("https://elpis.exemple.lan");
    expect(auth.local.mode).toBe("all");
    expect(auth.providers).toEqual([
      { ...oidcValide({ id: "autre", enabled: false, required_groups: ["cn=a"] }) },
      { ...p2, enabled: false },
      "bizarre",
      { id: "casse", enabled: false },
    ]);
    const min = async (u: number): Promise<number> =>
      Number((await base.valeurs("SELECT session_min_ts FROM users WHERE id=?", [u]))[0]?.[0]);
    expect([await min(alice), await min(bob)]).toEqual([1_900_000_000, 0]);
    const [nom] = readdirSync(join(racine, "audit"));
    const lignes = readFileSync(join(racine, "audit", nom as string), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    const ligne = lignes.find((l) => l["action"] === "auth.cli.off");
    expect(ligne).toBeDefined();
    expect(ligne?.["details"]).toMatchObject({
      providers_disabled: ["autre", "sso", "casse"],
      local_mode_before: "admins",
      sessions_cut: 1,
      os_user: "operateur",
    });
    expect(JSON.stringify(ligne)).not.toMatch(/secret|password/iu);
    expect(s.out.join("")).toContain("Fournisseurs désactivés : 3");
  });

  it("rien d'activé : fichier inchangé, octet pour octet", async () => {
    ecrire({
      app: { x: 1 },
      auth: {
        public_url: "https://elpis.exemple.lan",
        local: { mode: "all" },
        providers: [oidcValide({ id: "autre" })],
      },
    });
    const avant = readFileSync(chemin(), "utf8");
    const s = sorties();
    expect(await commandeAuth(["off"], s, { env: env(), ouvrir })).toBe(0);
    expect(readFileSync(chemin(), "utf8")).toBe(avant);
    expect(s.out.join("")).toContain("Rien à désactiver : aucun fournisseur activé");
  });

  it("base en échec : fichier éteint, code 1 ; relancée, la commande coupe quand même les sessions, même d'un fournisseur sorti du fichier", async () => {
    const alice = await createUser(base, "alice", "mdp-alice-1");
    await base.run(
      "INSERT INTO user_identities(user_id, provider_id, subject, issuer, linked_by, linked_at) VALUES(?,?,?,?,?,?)",
      [alice, "parti", "s1", "i", "admin", 1],
    );
    ecrire({ auth: { local: { mode: "all" }, providers: [oidcValide({ id: "autre", enabled: true })] } });
    const enPanne = (): Base => {
      const b = ouvrir();
      b.ecriture = () => Promise.reject(new Error("base indisponible"));
      return b;
    };
    const s1 = sorties();
    expect(
      await commandeAuth(["off"], s1, { env: env(), ouvrir: enPanne, maintenant: () => 1_900_000_000 }),
    ).toBe(1);
    expect(s1.err.join("")).toContain("relancez");
    expect(JSON.stringify(lire())).toContain('"enabled":false');
    const min = async (): Promise<number> =>
      Number((await base.valeurs("SELECT session_min_ts FROM users WHERE id=?", [alice]))[0]?.[0]);
    expect(await min()).toBe(0);
    const s2 = sorties();
    expect(await commandeAuth(["off"], s2, { env: env(), ouvrir, maintenant: () => 1_900_000_000 })).toBe(0);
    expect(await min()).toBe(1_900_000_000);
    expect(s2.out.join("")).toContain("Sessions coupées : 1");
  });

  it("sans fichier ni section : rien n'est créé ; fichier illisible : refus, rien d'écrit", async () => {
    expect(await commandeAuth(["off"], sorties(), { env: env(), ouvrir })).toBe(0);
    expect(() => readFileSync(chemin(), "utf8")).toThrow();
    writeFileSync(chemin(), "{ pas du json");
    invalidateConfigCache();
    const s = sorties();
    expect(await commandeAuth(["off"], s, { env: env(), ouvrir })).toBe(1);
    expect(readFileSync(chemin(), "utf8")).toBe("{ pas du json");
    expect(s.err.join("")).toContain("illisible");
  });
});

describe("auth reactivate", () => {
  const lignesAudit = (): Record<string, unknown>[] =>
    readdirSync(join(racine, "audit")).flatMap((nom) =>
      readFileSync(join(racine, "audit", nom), "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Record<string, unknown>),
    );
  const suspendu = async (nom: string): Promise<number> => {
    const id = await createUser(base, nom, `mdp-${nom}-1`, { isAdmin: 1 });
    await base.run("UPDATE users SET suspended_at=?, suspended_by=? WHERE id=?", [1_800_000_000, 99, id]);
    return id;
  };
  const etat = async (id: number): Promise<unknown[]> =>
    (
      await base.valeurs("SELECT suspended_at, suspended_by, session_min_ts FROM users WHERE id=?", [id])
    )[0] ?? [];

  it("lève la suspension comme la console, remonte session_min_ts, journalise auth.cli.reactivate", async () => {
    const id = await suspendu("chef");
    const autre = await suspendu("autre");
    const s = sorties();
    const code = await avecAuditCli(
      "auth.cli.off",
      (retenir) =>
        commandeAuth(["reactivate", "chef"], s, {
          env: env(),
          ouvrir,
          retenir,
          maintenant: () => 1_900_000_000,
        }),
      { env: env(), racine, utilisateurOs: "operateur" },
    );
    expect(code).toBe(0);
    expect(await etat(id)).toEqual([0, null, 1_900_000_000]);
    expect((await etat(autre))[0]).toBe(1_800_000_000);
    expect((await getUser(base, "chef"))?.suspended_at).toBe(0);
    const ligne = lignesAudit().find((l) => String(l["action"]).startsWith("auth.cli."));
    expect(ligne?.["action"]).toBe("auth.cli.reactivate");
    expect(ligne?.["details"]).toMatchObject({
      user_id: id,
      username: "chef",
      previous_suspended_by: "99",
      previous_suspended_at: 1_800_000_000,
      os_user: "operateur",
    });
    expect(s.out.join("")).toContain("Compte chef réactivé");
  });

  it("compte inconnu ou non suspendu : code 1, une ligne d'échec au journal, rien n'est modifié", async () => {
    await createUser(base, "actif", "mdp-actif-1");
    for (const nom of ["inconnu", "actif"]) {
      const s = sorties();
      const code = await avecAuditCli(
        "auth.cli.off",
        (retenir) => commandeAuth(["reactivate", nom], s, { env: env(), ouvrir, retenir }),
        { env: env(), racine, utilisateurOs: "operateur" },
      );
      expect(code, nom).toBe(1);
    }
    const lignes = lignesAudit().filter((l) => l["action"] === "auth.cli.reactivate");
    expect(lignes.map((l) => l["outcome"])).toEqual(["failure", "failure"]);
    expect(lignes.map((l) => l["details"])).toMatchObject([
      { username: "inconnu", reason: "unknown_account", os_user: "operateur" },
      { username: "actif", reason: "not_suspended", os_user: "operateur" },
    ]);
  });

  it("usage : le nom du compte est obligatoire et unique", async () => {
    for (const argv of [["reactivate"], ["reactivate", "a", "b"], ["reactivate", ""]]) {
      const s = sorties();
      expect(await commandeAuth(argv, s, { env: env(), ouvrir }), argv.join(" ")).toBe(2);
      expect(s.err.join("")).toContain("reactivate");
    }
  });
});
