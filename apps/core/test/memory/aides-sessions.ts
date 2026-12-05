// SPDX-License-Identifier: MIT
/** apps/core/test/memory/aides-sessions.ts — filling a database and replaying the session searches listed by the recording's spec. */
import type { Base, Executeur } from "@elpis/db";

import { upsertChat } from "../../src/chat/stockage";
import type { MessageAIndexer } from "../../src/memory/sessions";
import { sessionIndexMessages, sessionMessageByRef, sessionSearchSnippets } from "../../src/memory/sessions";

export interface Recherche {
  type: "snippets" | "ref";
  uid: number | null;
  query?: string;
  limit?: number;
  roles?: string[] | null;
  ref?: number;
}

export interface SpecSessions {
  utilisateurs: string[];
  chats: [number, string, string][];
  corpus: MessageAIndexer[];
  recherches: Recherche[];
}

export type Reponse = { valeur: unknown };

/** Comptes, chats et messages de la spec, dans l'ordre (ids 1…n). */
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

/** The searches of the spec, in order. */
export async function rejouerRecherches(x: Executeur, recherches: readonly Recherche[]): Promise<Reponse[]> {
  const sortie: Reponse[] = [];
  for (const r of recherches) {
    let valeur: unknown;
    if (r.type === "snippets")
      valeur = await sessionSearchSnippets(x, r.uid, r.query ?? "", r.limit, r.roles ?? null);
    else valeur = await sessionMessageByRef(x, r.uid, r.ref ?? 0);
    sortie.push({ valeur });
  }
  return sortie;
}

/** Plein texte retiré, comme un déploiement sans plein texte : déclencheurs et table FTS5 en SQLite, colonne générée en PostgreSQL. */
export async function degraderPleinTexte(base: Base): Promise<void> {
  if (base.dialecte === "postgres") {
    await base.run("ALTER TABLE session_messages DROP COLUMN content_tsv");
    return;
  }
  for (const nom of ["sm_ai", "sm_ad", "sm_au"]) await base.run(`DROP TRIGGER IF EXISTS ${nom}`);
  await base.run("DROP TABLE session_messages_fts");
}
