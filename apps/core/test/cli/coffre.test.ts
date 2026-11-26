// SPDX-License-Identifier: MIT
/** apps/core/test/cli/coffre.test.ts — `./elpis vault status|rekey|doctor` et `./elpis secret ls` : source et kid de la clé, secrets d'une autre clé, rechiffrement journalisé (`vault.key.rekeyed`), métadonnées seules, codes de sortie. */
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { chiffrerSecret, configurerCoffre, lireCleCoffre, oublierConfigurationAudit } from "@elpis/security";
import type { ReglagesCoffre } from "@elpis/security";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { commandeSecret, commandeVault } from "../../src/cli/coffre";
import type { Sorties } from "../../src/cli/commun";
import { avecAuditCli } from "../../src/cli/journal-cli";
import { creerSecret } from "../../src/secrets/stockage";

let t: BaseDeTest;
let dossier: string;
let r: ReglagesCoffre;
let alice = 0;

beforeEach(async () => {
  dossier = mkdtempSync(join(tmpdir(), "elpis-coffre-cli-"));
  r = { systeme: join(dossier, "vault.key"), repli: join(dossier, "user_db", ".vault.key") };
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
  alice = await t.base.insertId(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at) VALUES ('alice', '', '', 0)",
  );
});

afterEach(async () => {
  await t.fermer();
  rmSync(dossier, { recursive: true, force: true });
});

/** Lance une commande ; la base de test n'est pas fermée par elle. */
async function lancer(
  f: typeof commandeVault,
  argv: string[],
  o: Partial<Parameters<typeof commandeVault>[2]> = {},
): Promise<{ code: number; sortie: string; erreur: string }> {
  let sortie = "";
  let erreur = "";
  const s: Sorties = { sortie: (x) => void (sortie += x), erreur: (x) => void (erreur += x) };
  const base = new Proxy(t.base, { get: (c, k) => (k === "fermer" ? async () => {} : Reflect.get(c, k, c)) });
  const code = await f(argv, s, { reglages: r, ouvrir: () => base, ...o });
  return { code, sortie, erreur };
}

/** kid d'une clé (8 premiers chiffres hexadécimaux de son SHA-256). */
function lireCleDe(octets: Buffer): string {
  return createHash("sha256").update(octets).digest("hex").slice(0, 8);
}

function poserCleSysteme(): Buffer {
  const octets = randomBytes(32);
  writeFileSync(r.systeme as string, `${octets.toString("base64")}\n`);
  return octets;
}

describe("./elpis vault", () => {
  it("status : sans clé ni secret ; clé système ; secrets d'une autre clé (code 1)", async () => {
    let x = await lancer(commandeVault, ["status"]);
    expect([x.code, x.sortie]).toEqual([
      0,
      "Clé du coffre : aucune (posée en repli au premier secret ; sudo ./elpis vault setup pose /etc/elpis/vault.key)\nSecrets : 0 (0 de comptes, 0 d'instance)\n",
    ]);
    poserCleSysteme();
    configurerCoffre(r);
    await creerSecret(
      t.base,
      alice,
      { name: "a", kind: "token", value: "v" },
      { userId: null, username: null },
    );
    await creerSecret(
      t.base,
      null,
      { name: "b", kind: "token", value: "v" },
      { userId: null, username: null },
    );
    const kid = lireCleCoffre(r.systeme as string).kid;
    x = await lancer(commandeVault, ["status"]);
    expect([x.code, x.sortie]).toEqual([
      0,
      `Clé du coffre : ${r.systeme} (fichier système), kid ${kid}\nSecrets : 2 (1 de comptes, 1 d'instance)\n`,
    ]);
    poserCleSysteme();
    x = await lancer(commandeVault, ["status"]);
    expect(x.code).toBe(1);
    expect(x.sortie).toContain(
      `Chiffrés par une autre clé : 2 (kid ${kid} : 2) : ./elpis vault rekey --from`,
    );
    expect((await lancer(commandeVault, ["status", "x"])).code).toBe(2);
    expect((await lancer(commandeVault, ["setup"])).code).toBe(2);
  });

  it("doctor : repli signalé, clé système, secrets d'une autre clé, clé invalide", async () => {
    configurerCoffre(r);
    await creerSecret(
      t.base,
      alice,
      { name: "a", kind: "token", value: "v" },
      { userId: null, username: null },
    );
    let x = await lancer(commandeVault, ["doctor"]);
    expect(x.sortie).toMatch(
      /^warn\tcoffre \(Secrets\) : clé de repli .*\.vault\.key, emportée par les sauvegardes/u,
    );
    const repli = r.repli;
    poserCleSysteme();
    x = await lancer(commandeVault, ["doctor"]);
    expect(x.sortie.split("\n")[0]).toMatch(
      /^ok\tcoffre \(Secrets\) : clé .*vault\.key \(kid [0-9a-f]{8}\)$/u,
    );
    expect(x.sortie).toContain(
      `warn\tcoffre (Secrets) : 1 secret(s) chiffré(s) par une autre clé (kid ${lireCleCoffre(repli).kid} : 1)`,
    );
    writeFileSync(r.systeme as string, "abîmée\n");
    x = await lancer(commandeVault, ["doctor"]);
    expect(x.sortie).toMatch(/^warn\tcoffre \(Secrets\) : clé du coffre .* invalide/u);
    rmSync(join(dossier, "user_db"), { recursive: true, force: true });
    rmSync(r.systeme as string);
    await t.base.run("DELETE FROM vault_secrets");
    expect((await lancer(commandeVault, ["doctor"])).sortie).toBe(
      "info\tcoffre (Secrets) : aucune clé ni aucun secret (sudo ./elpis vault setup avant le premier secret)\n",
    );
  });

  it("rekey --from : secrets de l'ancienne clé rechiffrés, ligne `vault.key.rekeyed` au journal", async () => {
    configurerCoffre(r);
    const s = await creerSecret(
      t.base,
      alice,
      { name: "a", kind: "token", value: "v" },
      { userId: null, username: null },
    );
    poserCleSysteme();
    configurerCoffre(r);
    expect((await lancer(commandeVault, ["rekey"])).code).toBe(2);
    expect((await lancer(commandeVault, ["rekey", "--from", join(dossier, "absente")])).code).toBe(2);
    const journal = mkdtempSync(join(tmpdir(), "elpis-coffre-cli-journal-"));
    try {
      let sortie = "";
      const sorties: Sorties = { sortie: (x) => void (sortie += x), erreur: () => {} };
      const base = new Proxy(t.base, {
        get: (c, k) => (k === "fermer" ? async () => {} : Reflect.get(c, k, c)),
      });
      const code = await avecAuditCli(
        null,
        (retenir) =>
          commandeVault(["rekey", "--from", r.repli], sorties, { reglages: r, ouvrir: () => base, retenir }),
        { env: { ELPIS_AUDIT_DIR: journal, ELPIS_AUDIT_KEY_PATH: "/nonexistent" }, utilisateurOs: "admin" },
      );
      const ancien = lireCleCoffre(r.repli).kid;
      const nouveau = lireCleCoffre(r.systeme as string).kid;
      expect([code, sortie]).toEqual([0, `1 secret(s) rechiffré(s) (kid ${ancien} → ${nouveau}).\n`]);
      const lignes = readdirSync(journal)
        .flatMap((n) => readFileSync(join(journal, n), "utf8").split("\n"))
        .filter((l) => l.includes('"vault.key.rekeyed"'))
        .map((l) => JSON.parse(l) as Record<string, unknown>);
      expect(lignes).toHaveLength(1);
      expect(lignes[0]).toMatchObject({
        service: "cli",
        outcome: "success",
        details: { from_kid: ancien, to_kid: nouveau, rekeyed: 1, failed: 0, remaining: 0, os_user: "admin" },
      });
      const x = await lancer(commandeVault, ["rekey", "--from", r.systeme as string]);
      expect([x.code, x.sortie]).toEqual([
        0,
        `${r.systeme} est la clé courante (kid ${nouveau}) : rien à rechiffrer.\n`,
      ]);
      const enc = (await t.base.get<{ kid: string }>("SELECT kid FROM vault_secrets WHERE id = ?", [s.id]))
        ?.kid;
      expect(enc).toBe(nouveau);
    } finally {
      oublierConfigurationAudit();
      rmSync(journal, { recursive: true, force: true });
    }
  });

  it("rekey : secret altéré compté en échec (code 1)", async () => {
    configurerCoffre(r);
    await creerSecret(
      t.base,
      alice,
      { name: "a", kind: "token", value: "v" },
      { userId: null, username: null },
    );
    const ancienne = lireCleCoffre(r.repli);
    await t.base.run("UPDATE vault_secrets SET secret_enc = ?", [chiffrerSecret("v", "autre aad", ancienne)]);
    poserCleSysteme();
    configurerCoffre(r);
    const x = await lancer(commandeVault, ["rekey", "--from", r.repli]);
    expect([x.code, x.sortie]).toEqual([
      1,
      `0 secret(s) rechiffré(s) (kid ${ancienne.kid} → ${lireCleCoffre(r.systeme as string).kid}), 1 en échec.\n` +
        "1 secret(s) encore chiffré(s) par une autre clé : ./elpis vault status\n",
    ]);
    expect(x.erreur).toMatch(/secrets non rechiffrés .* secret:\d+\n/u);
  });

  it("rekey : secrets d'une clé tierce restants, code 3 (rien d'altéré)", async () => {
    configurerCoffre(r);
    await creerSecret(
      t.base,
      alice,
      { name: "a", kind: "token", value: "v" },
      { userId: null, username: null },
    );
    await t.base.run(
      "INSERT INTO vault_secrets (user_id, kind, name, scope_json, secret_enc, kid, created_at, updated_at) VALUES (?, 'token', 'tiers', '{}', 'v1.ffffffff.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA', 'ffffffff', 0, 0)",
      [alice],
    );
    poserCleSysteme();
    configurerCoffre(r);
    const x = await lancer(commandeVault, ["rekey", "--from", r.repli]);
    expect(x.code).toBe(3);
    expect(x.sortie).toContain("1 secret(s) rechiffré(s)");
    expect(x.sortie).toContain("1 secret(s) encore chiffré(s) par une autre clé");
  });

  it("clé perdue alors que des secrets existent : status (code 1) et doctor le disent", async () => {
    configurerCoffre(r);
    await creerSecret(
      t.base,
      alice,
      { name: "a", kind: "token", value: "v" },
      { userId: null, username: null },
    );
    rmSync(r.repli);
    const x = await lancer(commandeVault, ["status"]);
    expect(x.code).toBe(1);
    expect(x.sortie).toContain("Aucune clé pour les lire : restaurez /etc/elpis/vault.key");
    expect(x.sortie).not.toContain("Chiffrés par une autre clé");
    expect((await lancer(commandeVault, ["doctor"])).sortie).toMatch(
      /^warn\tcoffre \(Secrets\) : 1 secret\(s\) et aucune clé pour les lire : restaurez \/etc\/elpis\/vault\.key .*aucune clé de repli n'est créée tant qu'il reste des secrets/u,
    );
  });

  it("check-key : validateur partagé avec vault setup (kid, sinon motif et code 1), sans base ni clé courante", async () => {
    const o = Buffer.from(Array.from({ length: 32 }, (_, i) => (i * 7 + 3) % 256));
    const sans = {
      reglages: undefined,
      ouvrir: () => {
        throw new Error("base ouverte à tort");
      },
    };
    let x = await lancer(commandeVault, ["check-key"], {
      ...sans,
      entree: () => `${o.toString("base64")}\n`,
    });
    expect([x.code, x.sortie]).toEqual([0, `kid ${lireCleDe(o)}\n`]);
    x = await lancer(commandeVault, ["check-key"], {
      ...sans,
      entree: () => Buffer.alloc(32, 7).toString("hex"),
    });
    expect([x.code, x.erreur]).toEqual([
      1,
      "clé du coffre invalide : clé dégénérée (un seul octet répété)\n",
    ]);
    x = await lancer(commandeVault, ["check-key"], { ...sans, entree: () => o.toString("base64url") });
    expect(x.code).toBe(1);
    expect((await lancer(commandeVault, ["check-key", "x"])).code).toBe(2);
  });
});

describe("./elpis secret ls", () => {
  it("métadonnées seules, instance d'abord ; --user filtre ; compte inconnu : code 2", async () => {
    poserCleSysteme();
    configurerCoffre(r);
    const acteur = { userId: null, username: null };
    await creerSecret(
      t.base,
      alice,
      {
        name: "intranet",
        kind: "web-login",
        scope: { origins: ["https://a.lan"] },
        username: "adm",
        value: "TRES-SECRET",
      },
      acteur,
    );
    await creerSecret(
      t.base,
      null,
      { name: "openai", kind: "llm", scope: { connector_id: 2 }, value: "sk-SECRET" },
      acteur,
    );
    const x = await lancer(commandeSecret, ["ls"]);
    expect(x.code).toBe(0);
    const lignes = x.sortie.trimEnd().split("\n");
    expect(lignes[0]).toMatch(
      /^ID +PROPRIÉTAIRE +NOM +GENRE +PORTÉE +IDENTIFIANT +ÉTAT +VERSION +USAGES +DERNIER USAGE +CLÉ$/u,
    );
    expect(lignes[1]).toMatch(
      /^\d+ +\(instance\) +openai +llm +connecteur 2 +- +active +1 +0 +- +courante$/u,
    );
    expect(lignes[2]).toMatch(
      /^\d+ +alice +intranet +web-login +https:\/\/a\.lan +adm +active +1 +0 +- +courante$/u,
    );
    expect(x.sortie).not.toContain("SECRET");
    expect(
      (await lancer(commandeSecret, ["ls", "--user", "alice"])).sortie.trimEnd().split("\n"),
    ).toHaveLength(2);
    const inconnu = await lancer(commandeSecret, ["ls", "--user", "zed"]);
    expect([inconnu.code, inconnu.erreur]).toEqual([2, "compte inconnu : zed\n"]);
    expect((await lancer(commandeSecret, ["list"])).code).toBe(2);
    await t.base.run("DELETE FROM vault_secrets");
    expect((await lancer(commandeSecret, ["ls"])).sortie).toBe("Aucun secret.\n");
  });
});
