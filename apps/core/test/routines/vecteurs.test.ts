// SPDX-License-Identifier: MIT
/** apps/core/test/routines/vecteurs.test.ts — fonctions pures des routines rejouées contre le Python : validate_cron, normalisations et désérialisation du magasin. */
import { readFileSync } from "node:fs";

import { HttpError, pyJsonDumps } from "@elpis/common";
import { describe, expect, it } from "vitest";

import { validateCron } from "../../src/routines/cron";
import { MCP_SECRET_KEYS, routineNotificationTitle, stripMcpSecrets } from "../../src/routines/magasin";
import {
  KEEP_MAX,
  normKeep,
  normNotifyOn,
  NOTIFY_ON_VALUES,
  readRoutine,
  sanitizeRunFiles,
  sanitizeSkills,
} from "../../src/routines/rows-schema";
import { sansAgentsDeRoutine } from "../ecart-routines-sans-agents";
import { astral } from "../vecteurs-moteur";

type Cas<E, S> = { entree: E; sortie: S };

const V = JSON.parse(readFileSync(new URL("../vecteurs/routines.json", import.meta.url), "utf-8")) as {
  constantes: {
    keep_max: number;
    notify_on: string[];
    fichiers_max: number;
    chemin_max: number;
    cles_secretes: string[];
  };
  cron: { expr: string; ok?: string; statut?: number; detail?: string }[];
  skills: Cas<unknown, string[]>[];
  keep: Cas<unknown, number>[];
  notify_on: Cas<unknown, string>[];
  titres: Cas<[string | null, number, boolean], string>[];
  fichiers: (Cas<unknown, string[]> & { tuple: boolean })[];
  serveurs: Cas<unknown, string>[];
  lignes: Cas<string, string>[];
};

const texte = (v: unknown): string => pyJsonDumps(v, { ensureAscii: false });

describe("routines : constantes", () => {
  it("bornes et clés secrètes identiques, plus la référence au coffre et le drapeau de la migration 0029", () => {
    expect([KEEP_MAX, [...NOTIFY_ON_VALUES], [...MCP_SECRET_KEYS]]).toEqual([
      V.constantes.keep_max,
      V.constantes.notify_on,
      [...V.constantes.cles_secretes, "secret_id", "secret_error"],
    ]);
  });
});

describe("validate_cron", () => {
  it(`${V.cron.length} expressions : même normalisation, même 400 au même message`, () => {
    const obtenu = V.cron.map(({ expr }) => {
      try {
        return { expr, ok: validateCron(expr) };
      } catch (e) {
        if (!(e instanceof HttpError)) throw e;
        return { expr, statut: e.statusCode, detail: e.detail };
      }
    });
    expect(obtenu).toEqual(V.cron);
  });
});

describe("normalisations du magasin", () => {
  it("skills, compteurs, politique de notification, titres", () => {
    expect(V.skills.map((c) => sanitizeSkills(c.entree))).toEqual(V.skills.map((c) => c.sortie));
    // Retired: counts written as text (`"12"`, `"1_000"`, `"١٢"`…) never reach the store, an INTEGER column holds no text and the request validation converts first.
    const counts = V.keep.filter((c) => typeof c.entree !== "string");
    expect(counts.map((c) => normKeep(c.entree))).toEqual(counts.map((c) => c.sortie));
    expect(V.notify_on.map((c) => normNotifyOn(c.entree))).toEqual(V.notify_on.map((c) => c.sortie));
    expect(V.titres.map((c) => routineNotificationTitle(c.entree[0], c.entree[1], c.entree[2]))).toEqual(
      V.titres.map((c) => c.sortie),
    );
  });

  it("fichiers produits (listes ; un tuple Python est une liste JS) et secrets MCP retirés", () => {
    const fichiers = V.fichiers.filter((c) => !astral(c));
    expect(fichiers.map((c) => sanitizeRunFiles(c.entree))).toEqual(fichiers.map((c) => c.sortie));
    expect(V.serveurs.map((c) => texte(stripMcpSecrets(c.entree)))).toEqual(V.serveurs.map((c) => c.sortie));
  });

  /** Rows retired from the recorded matrix, by position: the form pins a side effect of Python's coercion, the float wrapper of the old reader, or a table that lacks columns. */
  const RETIRED_ROWS = new Set([
    1, // thinking_mode 2: Python truthiness of a count, a flag column holds 0 or 1
    2, // webhook_filter "x": a stored filter that is not an object is unreadable (null), it no longer reads as no filter
    3, // mcp_snapshot "null": the snapshot is always a list
    5, // mcp_snapshot holding 1.0, a 30-digit integer and the keys "2" and "10": float wrapper and bigint of the old "values" reader, and Python key order (native JSON parsing moves integer-like keys first)
    8, // connector_id "7": text in an INTEGER column
    9, // notify_keep "12": text in an INTEGER column
    15, // a row of a table without the columns added later: key order of the appended columns
  ]);

  it("rows read like `_row_to_routine` (key order, secret removed)", () => {
    // Écart voulu : le secret que le Python gardait en clair est chiffré par le coffre (`webhook_secret_enc`).
    const chiffree = (l: Record<string, unknown>): Record<string, unknown> =>
      Object.hasOwn(l, "webhook_secret")
        ? { ...l, webhook_secret: null, webhook_secret_enc: l["webhook_secret"] }
        : l;
    const kept = V.lignes.filter((_c, i) => !RETIRED_ROWS.has(i));
    expect(kept.length).toBe(V.lignes.length - RETIRED_ROWS.size);
    // The recorded text writes whole floats as `1700000000.0`: compared as JSON values, key order included.
    const asJson = (text: string): string => JSON.stringify(JSON.parse(text));
    expect(
      kept.map((c) => JSON.stringify(readRoutine(chiffree(JSON.parse(c.entree) as Record<string, unknown>)))),
    ).toEqual(kept.map((c) => asJson(sansAgentsDeRoutine(c.sortie))));
  });
});
