// SPDX-License-Identifier: MIT
/** apps/core/test/groupes.test.ts — groupes et suppression complète d'un compte rejoués contre accounts/groups.py et users.delete_user_full (vecteurs), sur SQLite et PostgreSQL. */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  createGroup,
  createUser,
  deleteGroup,
  ErreurGroupe,
  getAllUsersWithGroups,
  getGroup,
  listGroups,
  setUserGroups,
  updateGroup,
} from "@elpis/auth";
import { comparePointsDeCode, pyJsonDumps, pyJsonLoads } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { ErreurIntegrite, initialiserBase } from "@elpis/db";
import type { Valeur } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { deleteUserFull } from "../src/accounts/suppression";
import { root as racineImages } from "../src/images/magasin";
import { deletePrincipalRows } from "../src/llm/acces-moteurs";

interface Etape {
  op: string;
  name?: string;
  description?: string;
  id?: number;
  uid?: number;
  ids?: number[];
  sql?: string;
  params?: Valeur[];
  rel?: string;
}

const V = JSON.parse(readFileSync(new URL("./vecteurs/groupes.json", import.meta.url), "utf-8")) as {
  comptes: [string, number][];
  t0: number;
  etapes: Etape[];
  sorties: ({ r: string } | { erreur: string; message: string })[];
};

const MOTEURS = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);

const TABLES: Record<string, string> = {
  groups: 'SELECT id, name, description FROM "groups" ORDER BY id',
  user_groups: "SELECT user_id, group_id FROM user_groups ORDER BY user_id, group_id",
  politiques:
    "SELECT principal_type, principal_id, engine_keys, can_manage_models FROM llm_engine_policies ORDER BY principal_type, principal_id",
  users: "SELECT id FROM users ORDER BY id",
  chats: "SELECT id, user_id FROM chats ORDER BY id",
  saved_prompts: "SELECT user_id FROM saved_prompts ORDER BY id",
  shared_prompts: "SELECT from_user_id, to_user_id FROM shared_prompts ORDER BY id",
  tool_tokens: "SELECT user_id, token_hash FROM tool_tokens ORDER BY id",
  oauth_tokens: "SELECT user_id FROM oauth_tokens ORDER BY id",
  oauth_codes: "SELECT user_id FROM oauth_codes ORDER BY code_hash",
  generated_images: "SELECT id, user_id FROM generated_images ORDER BY id",
};

/** PostgreSQL agrège les groupes d'un compte dans un ordre libre (`string_agg` sans ORDER BY), comme le Python sur PostgreSQL. */
function sansOrdreAgrege(texte: string): string {
  const v = pyJsonLoads(texte) as unknown;
  if (!Array.isArray(v)) return texte;
  for (const u of v as Dict[]) {
    if (typeof u["group_names"] === "string")
      u["group_names"] = u["group_names"].split(", ").sort(comparePointsDeCode).join(", ");
    if (Array.isArray(u["group_ids"]))
      u["group_ids"] = [...(u["group_ids"] as number[])].sort((a, b) => a - b);
  }
  return pyJsonDumps(v, { ensureAscii: false });
}

/** The text of a recorded list of accounts without its `"_settings": {...}` members. */
function withoutRawSettings(text: string): string {
  const key = ', "_settings": ';
  let out = "";
  let from = 0;
  for (let at = text.indexOf(key); at >= 0; at = text.indexOf(key, from)) {
    out += text.slice(from, at);
    let end = at + key.length;
    for (let depth = 0; ;) {
      const c = text[end++];
      if (c === "{") depth++;
      else if (c === "}" && --depth === 0) break;
    }
    from = end;
  }
  return out + text.slice(from);
}

describe.each(MOTEURS)("groupes et suppression d'un compte (%s)", (moteur) => {
  let t: BaseDeTest;
  let dossier: string;
  let restaurer: () => void;

  beforeAll(async () => {
    t = ouvrirBaseDeTest(moteur);
    await initialiserBase(t.base);
    dossier = mkdtempSync(join(tmpdir(), "elpis-groupes-"));
    restaurer = surchargerConfig({ DB_PATH: join(dossier, "user_db", "app.db") });
    for (const [nom, admin] of V.comptes)
      await createUser(t.base, nom, `mdp-${nom}`, { isAdmin: admin, maintenant: V.t0 });
  });

  afterAll(async () => {
    try {
      await t?.fermer();
    } finally {
      restaurer?.();
      if (dossier) rmSync(dossier, { recursive: true, force: true });
    }
  });

  async function etat(): Promise<Dict> {
    const out: Dict = {};
    for (const [k, sql] of Object.entries(TABLES))
      out[k] = (await t.base.valeurs(sql)).map((l) =>
        l.map((c) => (typeof c === "string" && /^\d+$/u.test(c) && k !== "chats" ? Number(c) : c)),
      );
    out["dossiers"] = existsSync(racineImages()) ? readdirSync(racineImages()).sort(comparePointsDeCode) : [];
    return out;
  }

  async function executer(e: Etape): Promise<unknown> {
    const b = t.base;
    switch (e.op) {
      case "lister":
        return listGroups(b);
      case "creer":
        return createGroup(b, e.name ?? "", e.description ?? "", V.t0);
      case "lire":
        return getGroup(b, e.id ?? 0);
      case "modifier":
        return updateGroup(b, e.id ?? 0, e.name ?? "", e.description ?? "");
      case "supprimer":
        return deleteGroup(b, e.id ?? 0, (x) => deletePrincipalRows(x, "group", e.id ?? 0, b));
      case "affecter":
        await setUserGroups(b, e.uid ?? 0, e.ids ?? []);
        return null;
      case "tous":
        return getAllUsersWithGroups(b);
      case "supprimer_compte":
        return deleteUserFull(b, e.uid ?? 0);
      case "sql":
        await b.run(e.sql ?? "", e.params ?? []);
        return null;
      case "fichier": {
        const p = join(racineImages(), e.rel ?? "");
        mkdirSync(dirname(p), { recursive: true });
        writeFileSync(p, "png");
        return null;
      }
      case "etat":
        return etat();
      default:
        throw new Error(`étape inconnue : ${e.op}`);
    }
  }

  /** A recorded result text with plain numbers (1.0 read as 1), as the account and group readers return them. */
  const plainNumbers = (text: string): string => pyJsonDumps(JSON.parse(text), { ensureAscii: false });

  it("rejoue le scénario et rend les mêmes résultats et le même état des tables (vecteurs)", async () => {
    for (const [i, e] of V.etapes.entries()) {
      const recorded = V.sorties[i];
      const attendu =
        recorded && "r" in recorded
          ? { r: plainNumbers(e.op === "tous" ? withoutRawSettings(recorded.r) : recorded.r) }
          : recorded;
      let obtenu: unknown;
      try {
        const lu = await executer(e);
        // The recorded `_settings` (the raw column) is replaced by the typed `settings`, which the console route consumes and drops: neither is compared.
        const r =
          e.op === "tous" && Array.isArray(lu) ? lu.map(({ settings: _settings, ...rest }) => rest) : lu;
        // Écart voulu : l'état de suspension (absent du Python) est retiré avant comparaison, à sa valeur par défaut exacte.
        obtenu = {
          r: pyJsonDumps(r ?? null, { ensureAscii: false }).replaceAll(
            ', "suspended_at": 0, "suspended_by": null',
            "",
          ),
        };
      } catch (x) {
        if (x instanceof ErreurGroupe) obtenu = { erreur: "ValueError", message: x.message };
        else if (x instanceof ErreurIntegrite) obtenu = { erreur: "IntegrityError", message: "" };
        else throw x;
      }
      if (
        moteur === "postgres" &&
        e.op === "tous" &&
        attendu &&
        "r" in attendu &&
        obtenu &&
        "r" in (obtenu as Dict)
      )
        expect(sansOrdreAgrege((obtenu as { r: string }).r), JSON.stringify(e)).toBe(
          sansOrdreAgrege(attendu.r),
        );
      else expect(obtenu, `${i} ${JSON.stringify(e)}`).toEqual(attendu);
    }
  });
});
