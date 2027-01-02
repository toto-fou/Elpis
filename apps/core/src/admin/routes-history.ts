// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-history.ts — console: the settings changed from it, who changed them and what they were, read back from the security log. */
import { settingChangeSchema } from "@elpis/contracts";
import type { SettingsHistory } from "@elpis/contracts";
import type { Executeur } from "@elpis/db";
import { intParam, parseParams, textParam } from "@elpis/http";
import { auditWriteState } from "@elpis/security";
import { z } from "zod";

import { chercherJournal } from "../audit-log/recherche";
import type { EntreeJournal } from "../audit-log/recherche";
import type { CoreModule } from "../core-module";
import { routesOf } from "../routes";
import type { Famille } from "../routes";

const PAGE = 50;
/** Text of the lines that change settings; the others are passed over without being parsed. */
const CHANGES = '"changes":[';
/** The log of a large installation is read back for so long, then the page asks for more. */
const BUDGET = { budgetOctets: 256 * 1024 * 1024, budgetMs: 800 };
/** Holder of a right in the path of its change. */
const HOLDER = /^rights\.(?:group|user):\d+(?=\.)/u;
const savedSchema = z.object({ changes: z.array(settingChangeSchema).min(1), more: z.number().default(0) });

/** What a line of the log changed; a source of sign-in being created is no change of its settings. */
function saveOf({ ts, username, action, details }: EntreeJournal): SettingsHistory["saves"] {
  const saved = savedSchema.safeParse(details);
  if (!saved.success || ts === null || action === "admin.auth.provider.create") return [];
  return [{ at: ts, by: username, ...saved.data }];
}

/** Present names of the groups and the accounts whose rights changed. */
async function namesOf(x: Executeur, saves: SettingsHistory["saves"]): Promise<SettingsHistory["names"]> {
  const holders = new Set(
    saves.flatMap(({ changes }) => changes.flatMap(({ path }) => HOLDER.exec(path)?.[0].slice(7) ?? [])),
  );
  const names: SettingsHistory["names"] = {};
  for (const [kind, table, column] of [
    ["group:", '"groups"', "name"],
    ["user:", "users", "username"],
  ] as const) {
    const ids = [...holders]
      .filter((holder) => holder.startsWith(kind))
      .map((h) => Number(h.slice(kind.length)));
    if (ids.length)
      for (const { id, name } of await x.all<{ id: number; name: string }>(
        `SELECT id, ${column} AS name FROM ${table} WHERE id IN (${ids.map(() => "?").join(",")})`,
        ids,
      ))
        names[kind + id] = name;
  }
  return names;
}

export const historyFamily = (base: Executeur): Famille => ({
  nom: "admin-history",
  routes: [
    routesOf(["admin"], "admin")("GET", "/api/admin/settings-history", async (req, rep) => {
      const { cursor, limit } = parseParams(req, {
        query: { cursor: textParam().default(""), limit: intParam().default(PAGE) },
      }).query;
      const page = await chercherJournal({
        dossier: auditWriteState().dossier,
        filtres: { du: "", au: "9999-12-31", issue: "success", texte: CHANGES },
        limite: limit,
        curseur: cursor || null,
        ...BUDGET,
      });
      void rep.headers({ "cache-control": "no-store" });
      const saves = page.events.flatMap(saveOf);
      return { saves, names: await namesOf(base, saves), cursor: page.cursor };
    }),
  ],
});

export const module: CoreModule = { name: "admin-history", routes: (ctx) => historyFamily(ctx.base) };
