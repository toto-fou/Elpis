// SPDX-License-Identifier: MIT
/** apps/core/src/routines/webhooks.ts — pièces pures de la livraison webhook (scheduling/routes_webhooks.py) : résumé d'événement, branche visée, limiteur de débit par IP. */
import { ErreurPython, estDict, safeSlice, pyJsonDumps, reprPy, splitlinesPy } from "@elpis/common";
import type { Dict } from "@elpis/common";

export const CORPS_MAX = 1024 * 1024;
export const CTX_CAP = 2000;
export const FENETRE_DEBIT_S = 60.0;
export const DEBIT_MAX = 120;
const IPS_MAX = 1024;
const CLES_GIT = ["repository", "pull_request", "head_commit", "pusher", "ref"];

/** An own property of a payload object; anything that is not an object, or lacks the key, gives undefined. */
function field(v: unknown, key: string): unknown {
  return estDict(v) && Object.hasOwn(v, key) ? v[key] : undefined;
}

/** A payload field that must be text: any other form reads as absent (""). */
const text = (v: unknown): string => (typeof v === "string" ? v : "");

/** A payload object that holds something: any other form reads as absent. */
const filled = (v: unknown): Dict | undefined => (estDict(v) && Object.keys(v).length > 0 ? v : undefined);

/** Number of a pull request as the sender wrote it (a whole number, or its text); `?` for any other form. */
function pullRequestNumber(pr: Dict): string {
  const n = field(pr, "number");
  if ((typeof n === "number" && Number.isFinite(n)) || typeof n === "bigint") return String(n);
  return typeof n === "string" && n !== "" ? n : "?";
}

/** `full_name` of the repository the payload names, "" when it names none. */
export function payloadRepository(payload: Dict): string {
  return text(field(field(payload, "repository"), "full_name"));
}

/** `json.dumps` du payload ; `str(payload)` si Python lèverait TypeError/ValueError. */
function serialiser(payload: Dict, indent?: number): string {
  try {
    return pyJsonDumps(
      payload,
      indent === undefined ? { ensureAscii: false } : { ensureAscii: false, indent },
    );
  } catch (e) {
    if (e instanceof TypeError || (e instanceof ErreurPython && e.type === "ValueError"))
      return reprPy(payload);
    throw e;
  }
}

/** `_event_summary`: the chosen Git fields, else the payload JSON (indented when it fits), cut at 2000 UTF-16 units; a field of the wrong type reads as absent. */
export function resumeEvenement(event: string, payload: Dict): string {
  const lignes = [`- type: ${event || "unknown"}`];
  if (!CLES_GIT.some((k) => Object.hasOwn(payload, k))) {
    if (Object.keys(payload).length > 0) {
      let corps = serialiser(payload);
      if (corps.length <= CTX_CAP - 200) corps = serialiser(payload, 2);
      if (corps.length > CTX_CAP - 200)
        corps = safeSlice(corps, 0, CTX_CAP - 200) + "\n… (payload truncated)";
      lignes.push("- payload:\n```json\n" + corps + "\n```");
    }
    return safeSlice(lignes.join("\n"), 0, CTX_CAP);
  }
  const depot = payloadRepository(payload);
  if (depot) lignes.push(`- repository: ${depot}`);
  const ref = text(field(payload, "ref"));
  if (ref) lignes.push(`- ref: ${ref}`);
  const pr = filled(field(payload, "pull_request"));
  if (pr !== undefined) {
    const base = text(field(field(pr, "base"), "ref"));
    const tete = text(field(field(pr, "head"), "ref"));
    lignes.push(
      `- pull request #${pullRequestNumber(pr)}: ${safeSlice(text(field(pr, "title")).trim(), 0, 200)}`,
    );
    if (base || tete) lignes.push(`- branches: ${tete} → ${base}`);
    const action = text(field(payload, "action"));
    if (action) lignes.push(`- action: ${action}`);
  }
  const premiere = splitlinesPy(text(field(field(payload, "head_commit"), "message")).trim())[0];
  if (premiere !== undefined) lignes.push("- last commit: " + safeSlice(premiere, 0, 200));
  const auteur =
    text(field(field(payload, "pusher"), "login")) || text(field(field(payload, "sender"), "login"));
  if (auteur) lignes.push(`- author: ${auteur}`);
  return safeSlice(lignes.join("\n"), 0, CTX_CAP);
}

/** `_branch_of` : PR → branche cible (base), push → `refs/heads/x` sans préfixe, sinon la ref telle quelle. */
export function brancheDe(_event: string, payload: Dict): string | null {
  const pr = filled(field(payload, "pull_request"));
  if (pr !== undefined) return text(field(field(pr, "base"), "ref")) || null;
  const ref = text(field(payload, "ref"));
  if (ref.startsWith("refs/heads/")) return ref.slice("refs/heads/".length);
  return ref || null;
}

/** `_rate_limited` : fenêtre glissante par IP, propre au process ; IP inactives purgées au-delà de 1024. */
export class LimiteurDebit {
  private readonly seaux = new Map<string, number[]>();

  limite(ip: string, maintenant: number = Date.now() / 1000): boolean {
    let seau = this.seaux.get(ip);
    if (seau === undefined) {
      seau = [];
      this.seaux.set(ip, seau);
    }
    const seuil = maintenant - FENETRE_DEBIT_S;
    while (seau.length && (seau[0] as number) < seuil) seau.shift();
    if (seau.length >= DEBIT_MAX) return true;
    seau.push(maintenant);
    if (this.seaux.size > IPS_MAX)
      for (const [k, v] of [...this.seaux])
        if (!v.length || (v[v.length - 1] as number) < seuil) this.seaux.delete(k);
    return false;
  }
}
