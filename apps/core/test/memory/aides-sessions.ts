// SPDX-License-Identifier: MIT
/** apps/core/test/memory/aides-sessions.ts — remplissage d'une base et rejeu des recherches de sessions décrites par la spec de migration-kit/vecteurs/memoire_sessions.py. */
import type { Base, Executeur } from "@elpis/db";

import { upsertChat } from "../../src/chat/stockage";
import type { MessageAIndexer } from "../../src/memory/sessions";
import { sessionIndexMessages, sessionMessageByRef, sessionSearchSnippets } from "../../src/memory/sessions";

export interface Recherche {
  type: "fts" | "snippets" | "ref";
  uid: number | null;
  query?: string;
  limit?: unknown;
  roles?: string[] | null;
  ref?: unknown;
}

export interface SpecSessions {
  utilisateurs: string[];
  chats: [number, string, string][];
  corpus: MessageAIndexer[];
  recherches: Recherche[];
}

export type Reponse = { valeur: unknown } | { erreur: string };

const integerOrAbsent = (v: unknown): v is number | undefined => v === undefined || Number.isInteger(v);

/** The vector gives `limit` or `ref` as text, a float, a boolean, `null` or a list: no caller passes one (the tool only forwards integers), so these rows are retired; so is a query whose words are separated by U+001C to U+001F, which only Python counts as white space. */
export function retiredRow(r: Recherche): boolean {
  // The full-text search of whole messages has no caller and is gone: its rows are not replayed.
  return (
    r.type === "fts" ||
    !integerOrAbsent("limit" in r ? r.limit : undefined) ||
    ("query" in r &&
      typeof r.query === "string" &&
      [...r.query].some((c) => (c.codePointAt(0) ?? 0) >= 0x1c && (c.codePointAt(0) ?? 0) <= 0x1f)) ||
    (r.type === "ref" && !Number.isInteger(r.ref))
  );
}

/** Comptes, chats et messages de la spec, dans l'ordre (ids 1…n comme en Python). */
export async function remplirSessions(base: Base, spec: SpecSessions): Promise<void> {
  for (const nom of spec.utilisateurs)
    await base.run(
      "INSERT INTO users(username, pass_salt, pass_hash, created_at, settings_json) VALUES (?,?,?,?,?)",
      [nom, "s", "h", 0, "{}"],
    );
  for (const [uid, id, titre] of spec.chats) await upsertChat(base, uid, id, titre, [], 1_700_000_000);
  const n = await sessionIndexMessages(base, spec.corpus);
  if (n !== spec.corpus.length) throw new Error(`indexation partielle : ${n} sur ${spec.corpus.length}`);
}

/** The searches of the spec in order; a retired row (see `retiredRow`) gives `null`. */
export async function rejouerRecherches(
  x: Executeur,
  recherches: readonly Recherche[],
): Promise<(Reponse | null)[]> {
  const sortie: (Reponse | null)[] = [];
  for (const r of recherches) {
    if (retiredRow(r)) {
      sortie.push(null);
      continue;
    }
    const limit = "limit" in r && typeof r.limit === "number" ? r.limit : undefined;
    let valeur: unknown;
    if (r.type === "snippets")
      valeur = await sessionSearchSnippets(x, r.uid, r.query ?? "", limit, r.roles ?? null);
    else valeur = await sessionMessageByRef(x, r.uid, typeof r.ref === "number" ? r.ref : 0);
    sortie.push({ valeur });
  }
  return sortie;
}

/** Plein texte retiré, comme le fait le script Python : déclencheurs et table FTS5 en SQLite, colonne générée en PostgreSQL. */
export async function degraderPleinTexte(base: Base): Promise<void> {
  if (base.dialecte === "postgres") {
    await base.run("ALTER TABLE session_messages DROP COLUMN content_tsv");
    return;
  }
  for (const nom of ["sm_ai", "sm_ad", "sm_au"]) await base.run(`DROP TRIGGER IF EXISTS ${nom}`);
  await base.run("DROP TABLE session_messages_fts");
}
