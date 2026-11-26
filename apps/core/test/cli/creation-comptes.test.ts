// SPDX-License-Identifier: MIT
/** apps/core/test/cli/creation-comptes.test.ts — tout compte naît par `createUser` (validerNomUtilisateur sous le verrou d'écriture) : aucun autre `INSERT INTO users`, aucun `UPDATE users SET username`, insertions à table variable nommées ici. */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { isErrno } from "@elpis/common";

import { describe, expect, it } from "vitest";

const RACINE = fileURLToPath(new URL("../../../../", import.meta.url));

/** Insertions dont la table est une variable : copies de base entière, sans validation des noms comme le Python. */
const TABLE_VARIABLE: Readonly<Record<string, string>> = {
  "apps/core/src/ops/transfert.ts":
    "transfert SQLite → PostgreSQL (shared_infra/db/transfer.py) : base existante copiée telle quelle",
};

function sources(dossier: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dossier, { withFileTypes: true })) {
    const p = join(dossier, e.name);
    if (e.isDirectory()) out.push(...sources(p));
    else if (e.name.endsWith(".ts")) out.push(p);
  }
  return out;
}

describe("création des comptes", () => {
  it("un seul INSERT INTO users (createUser), aucun renommage, tables variables nommées", () => {
    const fichiers = ["apps", "packages"].flatMap((d) =>
      readdirSync(join(RACINE, d), { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .flatMap((e) => {
          try {
            return sources(join(RACINE, d, e.name, "src"));
          } catch (e) {
            if (!isErrno(e, "ENOENT")) throw e;
            return [];
          }
        }),
    );
    expect(fichiers.length).toBeGreaterThan(100);
    const insertions: string[] = [];
    const ecarts: string[] = [];
    for (const f of fichiers) {
      const rel = relative(RACINE, f);
      const texte = readFileSync(f, "utf-8");
      for (const m of texte.matchAll(
        /\b(?:INSERT|REPLACE)(?:\s+OR\s+[A-Z]+)?\s+INTO\s+(?:\w+\.)?[`"]?users[`"]?(?![\w.])/giu,
      ))
        insertions.push(`${rel}:${texte.slice(0, m.index).split("\n").length}`);
      // Colonnes d'un UPDATE de users (300 caractères, coupés au WHERE) : ni username, ni liste dynamique.
      for (const m of texte.matchAll(/\bUPDATE\s+(?:\w+\.)?[`"]?users[`"]?\s+SET\s+/giu)) {
        const debut = m.index + m[0].length;
        const colonnes = texte.slice(debut, debut + 300).split(/\bWHERE\b/iu)[0] ?? "";
        if (/\busername\b|\$\{/iu.test(colonnes))
          ecarts.push(`${rel} : UPDATE users SET username ou colonnes dynamiques`);
      }
      if (/\bINSERT(?:\s+OR\s+[A-Z]+)?\s+INTO\s+"?\$\{/iu.test(texte) && !(rel in TABLE_VARIABLE))
        ecarts.push(`${rel} : INSERT INTO \${table} non répertorié`);
    }
    expect(ecarts).toEqual([]);
    expect(insertions).toHaveLength(1);
    expect(insertions[0]).toMatch(/^packages\/auth\/src\/comptes\.ts:\d+$/u);
    const comptes = readFileSync(join(RACINE, "packages/auth/src/comptes.ts"), "utf-8");
    const createUser = comptes.slice(comptes.indexOf("export async function createUser("));
    expect(createUser.slice(0, createUser.indexOf("INSERT INTO users"))).toContain(
      "await validerNomUtilisateur(x, username);",
    );
  });
});
