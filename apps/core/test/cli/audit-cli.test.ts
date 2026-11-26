// SPDX-License-Identifier: MIT
/** apps/core/test/cli/audit-cli.test.ts — `./elpis audit verify` : journal intègre (0), ligne falsifiée (1), ligne de commande invalide (2). */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { auditEvent, configureAudit, oublierConfigurationAudit } from "@elpis/security";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { commandeAudit } from "../../src/cli/audit";

let dossier: string;
let env: NodeJS.ProcessEnv;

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

beforeEach(() => {
  dossier = mkdtempSync(join(tmpdir(), "elpis-audit-cli-"));
  writeFileSync(join(dossier, "k"), "k".repeat(40));
  env = { ELPIS_AUDIT_DIR: join(dossier, "audit"), ELPIS_AUDIT_KEY_PATH: join(dossier, "k") };
  oublierConfigurationAudit();
  configureAudit({
    auditDir: join(dossier, "audit"),
    hmacKeyPath: join(dossier, "k"),
    maintenant: () => 1_800_000_000,
  });
  for (const action of ["auth.login", "admin.config.patch", "auth.logout"])
    auditEvent({ userId: 1, username: "a", action });
});

afterEach(() => {
  oublierConfigurationAudit();
  rmSync(dossier, { recursive: true, force: true });
});

describe("audit verify", () => {
  it("journal intègre : code 0 et résumé lisible", async () => {
    const s = sorties();
    const retenu: Record<string, unknown>[] = [];
    expect(await commandeAudit(["verify", "--to", "2030-01-01"], s, env, (d) => void retenu.push(d))).toBe(0);
    // Détails de la ligne `cli.audit.verify` du journal de sécurité.
    expect(retenu).toEqual([{ from: null, to: "2030-01-01", intact: true, status: "intact" }]);
    const texte = s.out.join("");
    expect(texte).toContain("lignes : 3");
    expect(texte).toContain("signatures : 3 valide(s), 0 invalide(s)");
    expect(texte).toContain("✓ intègre");
    expect(texte).toContain("rappel : une vérification locale ne protège pas contre le compte de service");
  });

  it("ligne falsifiée : code 1, position citée", async () => {
    const audit = join(dossier, "audit");
    const [nom] = readdirSync(audit);
    const lignes = readFileSync(join(audit, nom as string), "utf8").split("\n");
    lignes[1] = (lignes[1] as string).replace('"username":"a"', '"username":"x"');
    writeFileSync(join(audit, nom as string), lignes.join("\n"));
    const s = sorties();
    const retenu: Record<string, unknown>[] = [];
    expect(await commandeAudit(["verify"], s, env, (d) => void retenu.push(d))).toBe(1);
    expect(retenu).toEqual([{ from: null, to: null, intact: false, status: "anomalies" }]);
    expect(s.out.join("")).toContain(`✗ signatures invalides : ${nom}:2`);
  });

  it("clé explicite absente ou trop courte, ou lignes signées sans clé lisible : code 2 ; journal non signé : code 3", async () => {
    writeFileSync(join(dossier, "courte"), "abc");
    for (const cle of [join(dossier, "absente"), join(dossier, "courte")]) {
      const s = sorties();
      expect(await commandeAudit(["verify", "--key", cle], s, env)).toBe(2);
      expect(s.err.join("")).toMatch(/clé (absente|trop courte)/u);
    }
    const s = sorties();
    expect(
      await commandeAudit(["verify"], s, { ...env, ELPIS_AUDIT_KEY_PATH: join(dossier, "absente") }),
    ).toBe(2);
    expect(s.err.join("")).toContain("--key");
    oublierConfigurationAudit();
    rmSync(join(dossier, "audit"), { recursive: true, force: true });
    configureAudit({
      auditDir: join(dossier, "audit"),
      hmacKeyPath: join(dossier, "absente"),
      maintenant: () => 1_800_000_000,
    });
    auditEvent({ userId: 1, username: "a", action: "auth.login" });
    const nonSigne = sorties();
    expect(await commandeAudit(["verify"], nonSigne, env)).toBe(3);
    expect(nonSigne.out.join("")).toContain("NON vérifié");
    expect(
      await commandeAudit(["verify", "--from", "2030-02-01", "--to", "2030-01-01"], sorties(), env),
    ).toBe(2);
  });

  it("sans --to : fin du journal ancienne = code 3 avec le motif ; rejeu identique = avertissement ; fichiers retirés avant le kept_from = code 1", async () => {
    const audit = join(dossier, "audit");
    oublierConfigurationAudit();
    rmSync(audit, { recursive: true, force: true });
    configureAudit({ auditDir: audit, hmacKeyPath: join(dossier, "k"), maintenant: () => 1_700_000_000 });
    for (const action of ["auth.login", "auth.logout"]) auditEvent({ userId: 1, username: "a", action });
    const ancien = sorties();
    expect(await commandeAudit(["verify"], ancien, env)).toBe(3);
    expect(ancien.out.join("")).toMatch(/⚠ dernière ligne de .+ il y a \d+ j\n/u);
    expect(ancien.out.join("")).toContain(
      "NON vérifié : fin du journal non établie (--to pour une période close)",
    );
    const [nom] = readdirSync(audit);
    const lignes = readFileSync(join(audit, nom as string), "utf8")
      .split("\n")
      .filter(Boolean);
    writeFileSync(join(audit, nom as string), `${[...lignes, lignes[1]].join("\n")}\n`);
    const rejeu = sorties();
    expect(await commandeAudit(["verify", "--to", "2030-01-01"], rejeu, env)).toBe(0);
    expect(rejeu.out.join("")).toContain(
      `⚠ lignes reçues deux fois, identiques et signées (rejeu de la file rsyslog) : ${nom}:3`,
    );
    auditEvent({
      userId: null,
      username: null,
      action: "audit.purge",
      details: { newest: "2023-11-12", kept_from: "2023-11-13" },
    });
    const purge = sorties();
    expect(await commandeAudit(["verify", "--to", "2030-01-01"], purge, env)).toBe(1);
    expect(purge.out.join("")).toContain(
      `✗ fichiers manquants au début : ${nom} est postérieur au fichier gardé par la dernière purge`,
    );
  });

  it("ligne de commande invalide : code 2 et usage", async () => {
    for (const argv of [
      [],
      ["check"],
      ["verify", "--from", "07/11/2026"],
      ["verify", "--x", "1"],
      ["verify", "--to"],
    ]) {
      const s = sorties();
      const retenu: Record<string, unknown>[] = [];
      expect(await commandeAudit(argv, s, env, (d) => void retenu.push(d))).toBe(2);
      expect(retenu).toEqual([]);
      expect(s.err.join("")).toContain("usage : ./elpis audit verify");
    }
  });
});
