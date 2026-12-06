// SPDX-License-Identifier: MIT
/** apps/core/src/tools/todo/ecriture.ts — corps de `todowrite` : compte, liste précédente et persistance du chat par des ports, sans inscription MCP. */
import { estDict, warnThrottled } from "@elpis/common";
import type { Base } from "@elpis/db";

import { getChatTodos, setChatTodos } from "../../chat/stockage";
import { journal } from "../../journal";
import type { PortComptesMemoire } from "../../memory/ports";
import { safeUsername } from "../../memory/portee";
import { buildResult } from "./resultat";
import type { TodoNormalise } from "./normalisation";
import type { ResultatTodoWrite } from "./resultat";

/** Ce que `todowrite` lit et écrit hors de la liste : compte, liste du chat, enregistrement ; chaque fonction est best-effort côté appelant. */
export interface DependancesTodo {
  idUtilisateur(username: string): Promise<number | null>;
  lireTodos(uid: number, chatId: string): Promise<unknown[]>;
  ecrireTodos(uid: number, chatId: string, todos: readonly TodoNormalise[]): Promise<boolean>;
}

/** Ports de production : compte par `PortComptesMemoire`, liste dans `chats.meta_json["todos"]`. */
export function dependancesTodo(base: Base, comptes: PortComptesMemoire): DependancesTodo {
  return {
    idUtilisateur: (username) => comptes.idUtilisateur(username),
    lireTodos: (uid, chatId) => getChatTodos(base, uid, chatId),
    ecrireTodos: (uid, chatId, todos) => setChatTodos(base, uid, chatId, todos),
  };
}

/** `TodoItem.model_dump()` d'un élément déjà validé : une chaîne devient `{content}`, un dict ne garde que `content` et `status` (défaut ""). */
export function todoItemDump(it: unknown): { content: unknown; status: unknown } {
  if (typeof it === "string") return { content: it, status: "" };
  if (!estDict(it)) return { content: it, status: "" };
  return {
    content: Object.hasOwn(it, "content") ? it["content"] : null,
    status: Object.hasOwn(it, "status") ? it["status"] : "",
  };
}

/** `_user_id` : id du compte, `null` si inconnu ou en erreur. */
async function idDuCompte(dep: DependancesTodo, username: string): Promise<number | null> {
  try {
    return await dep.idUtilisateur(username);
  } catch (e) {
    warnThrottled("[todo] account lookup failed", e);
    return null;
  }
}

/** `_load_prev` : liste précédente du chat, vide sans chat résolu ou en erreur. */
export async function chargerPrecedente(
  dep: DependancesTodo,
  uid: number | null,
  chatId: string,
): Promise<unknown[]> {
  if (uid === null || !chatId || chatId === "default") return [];
  try {
    return await dep.lireTodos(uid, chatId);
  } catch (e) {
    warnThrottled("[todo] previous list unreadable, starting empty", e);
    return [];
  }
}

/** `_persist` : écrit la liste dans le chat ; faux sans chat résolu, chat inconnu ou erreur. */
export async function persister(
  dep: DependancesTodo,
  uid: number | null,
  chatId: string,
  todos: readonly TodoNormalise[],
): Promise<boolean> {
  if (uid === null || !chatId || chatId === "default") return false;
  try {
    return await dep.ecrireTodos(uid, chatId, todos);
  } catch (e) {
    journal("todowrite").debug(
      `[todowrite] persistence skipped: ${e instanceof Error ? e.message : String(e)}`,
    );
    return false;
  }
}

/** `_toolkit._safe_chat_id` : `[A-Za-z0-9_-]` gardés, « default » si rien ne reste. */
function chatIdSur(chatId: string): string {
  return chatId.replace(/[^A-Za-z0-9_-]/gu, "") || "default";
}

/** Corps de `todowrite` : compte et chat viennent de l'identité de l'appel (jamais des arguments), nettoyés comme `get_username`/`get_chat_id` du toolkit ; `todos` est la liste déjà validée. */
export async function todowrite(
  dep: DependancesTodo,
  identite: { username: string; chatId: string },
  todos: readonly unknown[] | null | undefined,
): Promise<ResultatTodoWrite> {
  const items = (todos ?? []).map(todoItemDump);
  const username = safeUsername(identite.username);
  const chatId = chatIdSur(identite.chatId);
  const uid = await idDuCompte(dep, username);
  const prev = await chargerPrecedente(dep, uid, chatId);
  return buildResult(items, prev, (lst) => persister(dep, uid, chatId, lst));
}
