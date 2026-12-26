// SPDX-License-Identifier: MIT
/** apps/core/test/cli/audit-cli.test.ts — `./elpis audit verify` : journal intègre (0), ligne falsifiée (1), ligne de commande invalide (2). */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { auditEvent, configureAudit, forgetAuditConfiguration } from "@elpis/security";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { auditCommand } from "../../src/cli/audit";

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
  forgetAuditConfiguration();
  configureAudit({
    auditDir: join(dossier, "audit"),
    hmacKeyPath: join(dossier, "k"),
    maintenant: () => 1_800_000_000,
  });
  for (const action of ["auth.login", "admin.config.patch", "auth.logout"])
    auditEvent({ userId: 1, username: "a", action });
});

afterEach(() => {
  forgetAuditConfiguration();
  rmSync(dossier, { recursive: true, force: true });
});

describe("audit verify", () => {
  it("journal intègre : code 0 et résumé lisible", async () => {
    const s = sorties();
    const retenu: Record<string, unknown>[] = [];
    expect(await auditCommand(["verify", "--to", "2030-01-01"], s, env, (d) => void retenu.push(d))).toBe(0);
    // Détails de la ligne `cli.audit.verify` du journal de sécurité.
    expect(retenu).toEqual([{ from: null, to: "2030-01-01", intact: true, status: "intact" }]);
    const texte = s.out.join("");
    expect(texte).toContain("lines: 3");
    expect(texte).toContain("signatures: 3 valid, 0 invalid");
    expect(texte).toContain("✓ intact");
    expect(texte).toContain("note: a local check does not protect against the service account");
  });

  it("ligne falsifiée : code 1, position citée", async () => {
    const audit = join(dossier, "audit");
    const [nom] = readdirSync(audit);
    const lignes = readFileSync(join(audit, nom as string), "utf8").split("\n");
    lignes[1] = (lignes[1] as string).replace('"username":"a"', '"username":"x"');
    writeFileSync(join(audit, nom as string), lignes.join("\n"));
    const s = sorties();
    const retenu: Record<string, unknown>[] = [];
    expect(await auditCommand(["verify"], s, env, (d) => void retenu.push(d))).toBe(1);
    expect(retenu).toEqual([{ from: null, to: null, intact: false, status: "anomalies" }]);
    expect(s.out.join("")).toContain(`✗ invalid signatures: ${nom}:2`);
  });

  it("clé explicite absente ou trop courte, ou lignes signées sans clé lisible : code 2 ; journal non signé : code 3", async () => {
    writeFileSync(join(dossier, "courte"), "abc");
    for (const cle of [join(dossier, "absente"), join(dossier, "courte")]) {
      const s = sorties();
      expect(await auditCommand(["verify", "--key", cle], s, env)).toBe(2);
      expect(s.err.join("")).toMatch(/key (missing|too short)/u);
    }
    const s = sorties();
    expect(
      await auditCommand(["verify"], s, { ...env, ELPIS_AUDIT_KEY_PATH: join(dossier, "absente") }),
    ).toBe(2);
    expect(s.err.join("")).toContain("--key");
    forgetAuditConfiguration();
    rmSync(join(dossier, "audit"), { recursive: true, force: true });
    configureAudit({
      auditDir: join(dossier, "audit"),
      hmacKeyPath: join(dossier, "absente"),
      maintenant: () => 1_800_000_000,
    });
    auditEvent({ userId: 1, username: "a", action: "auth.login" });
    const nonSigne = sorties();
    expect(await auditCommand(["verify"], nonSigne, env)).toBe(3);
    expect(nonSigne.out.join("")).toContain("NOT verified");
    expect(await auditCommand(["verify", "--from", "2030-02-01", "--to", "2030-01-01"], sorties(), env)).toBe(
      2,
    );
  });

  it("sans --to : fin du journal ancienne = code 3 avec le motif ; rejeu identique = avertissement ; fichiers retirés avant le kept_from = code 1", async () => {
    const audit = join(dossier, "audit");
    forgetAuditConfiguration();
    rmSync(audit, { recursive: true, force: true });
    configureAudit({ auditDir: audit, hmacKeyPath: join(dossier, "k"), maintenant: () => 1_700_000_000 });
    for (const action of ["auth.login", "auth.logout"]) auditEvent({ userId: 1, username: "a", action });
    const ancien = sorties();
    expect(await auditCommand(["verify"], ancien, env)).toBe(3);
    expect(ancien.out.join("")).toMatch(/⚠ last line of .+ was \d+ d ago\n/u);
    expect(ancien.out.join("")).toContain(
      "NOT verified: end of the log not established (--to for a closed period)",
    );
    const [nom] = readdirSync(audit);
    const lignes = readFileSync(join(audit, nom as string), "utf8")
      .split("\n")
      .filter(Boolean);
    writeFileSync(join(audit, nom as string), `${[...lignes, lignes[1]].join("\n")}\n`);
    const rejeu = sorties();
    expect(await auditCommand(["verify", "--to", "2030-01-01"], rejeu, env)).toBe(0);
    expect(rejeu.out.join("")).toContain(
      `⚠ lines received twice, identical and signed (rsyslog queue replay): ${nom}:3`,
    );
    auditEvent({
      userId: null,
      username: null,
      action: "audit.purge",
      details: { newest: "2023-11-12", kept_from: "2023-11-13" },
    });
    const purge = sorties();
    expect(await auditCommand(["verify", "--to", "2030-01-01"], purge, env)).toBe(1);
    expect(purge.out.join("")).toContain(
      `✗ files missing at the start: ${nom} is later than the file kept by the last purge`,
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
      expect(await auditCommand(argv, s, env, (d) => void retenu.push(d))).toBe(2);
      expect(retenu).toEqual([]);
      expect(s.err.join("")).toContain("usage: ./elpis audit verify");
    }
  });
});
