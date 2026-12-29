// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/ecritures.ts — editor writes in the sandbox, made by its agent (chunk, folder, deletion, rename, copy, emptying); refusals of the agent as HTTP errors of the editor. */
import { HttpError, journalDe, trimChars } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { RESTART_SANDBOX, estErreurAgent } from "@elpis/sandbox";
import type { ErreurAgent } from "@elpis/sandbox";
import { stripWorkPrefix } from "@elpis/security";

import type { AgentClient } from "./agent";

/** Refus de l'agent → réponse HTTP de l'éditeur (mêmes statuts et messages que les scripts d'avant ; le front s'y fie). */
const HTTP_AGENT: ReadonlyMap<string, readonly [number, unknown]> = new Map<
  string,
  readonly [number, unknown]
>([
  ["not_found", [404, "Not found"]],
  ["exists", [409, "An item already has this name"]],
  ["is_dir", [409, { code: "is_dir", message: "A folder has this name" }]],
  ["not_dir", [409, { code: "not_dir", message: "An item of the path is a file, not a folder" }]],
  ["not_file", [409, { code: "not_file", message: "This path is not a regular file" }]],
  ["outside_root", [403, "Symbolic link outside the sandbox: writing refused"]],
  ["inside", [400, "A folder cannot be copied or moved into itself"]],
  ["denied", [403, "Access denied in the sandbox"]],
  ["read_only", [403, "Read-only location"]],
  ["no_space", [507, "No disk space left in the sandbox"]],
  ["too_large", [413, "Content too large"]],
  ["bad_path", [400, "Invalid path"]],
  ["name_too_long", [400, "Name too long"]],
  ["invalid", [400, "Invalid name or path"]],
  ["loop", [400, "Too many nested symbolic links"]],
  ["bad_regex", [400, "Invalid regular expression"]],
  ["bad_request", [400, "Invalid request"]],
  ["not_empty", [409, "Folder not empty"]],
  ["cross_device", [409, "Cannot move between two volumes"]],
  ["changed", [412, { code: "conflict", message: "The file has changed on the disk" }]],
]);
const INDISPONIBLE: ReadonlySet<string> = new Set(["agent_unavailable", "container_down", "transport"]);

/** `agent_http` : `AgentError` → erreur HTTP de l'éditeur (503 panne, 502 réponse invalide, 504 délai, sinon la table). */
export function agentHttp(e: ErreurAgent, libelle: string): HttpError {
  if (INDISPONIBLE.has(e.code))
    return new HttpError(503, "Sandbox environment stopped: try again in a few moments.");
  if (e.code === "bad_response")
    return new HttpError(502, `${libelle}: invalid response from the sandbox environment`);
  if (e.code === "agent_outdated") return new HttpError(503, RESTART_SANDBOX);
  if (e.code === "timeout") return new HttpError(504, `${libelle}: timed out`);
  const [statut, detail] = HTTP_AGENT.get(e.code) ?? [500, `${libelle}: ${e.code}`];
  return new HttpError(statut, typeof detail === "object" ? { ...(detail as Dict) } : detail);
}

/** `_agent` : `op(agent)` ; un refus de l'agent en erreur HTTP (`agent_http`, `libelle`). */
export async function parAgent<A, T>(agent: A, libelle: string, op: (a: A) => Promise<T>): Promise<T> {
  try {
    return await op(agent);
  } catch (e) {
    if (estErreurAgent(e)) throw agentHttp(e, libelle);
    throw e;
  }
}

/** `_validate_rel_path` : vue conteneur ramenée au relatif ; vide, absolu ou `..` refusés avant tout appel à l'agent. */
export function validateRelPath(rel: unknown): string {
  if (typeof rel !== "string" || !rel.trim()) throw new HttpError(400, "Path required");
  const rp = stripWorkPrefix(rel);
  if (!rp.trim()) throw new HttpError(400, "Path required");
  if (rp.startsWith("/") || rp.startsWith("\\"))
    throw new HttpError(400, "Absolute path refused: use a relative path");
  if (rp.replaceAll("\\", "/").split("/").includes("..")) throw new HttpError(403, "Path with '..' refused");
  return rp;
}

/** `sandbox_append_chunk` : un morceau d'un import par morceaux (`truncate` : 1er morceau) ; rend la taille du fichier provisoire. */
export async function sandboxAppendChunk(
  agent: AgentClient,
  rel: string,
  data: Uint8Array,
  o: { truncate: boolean },
): Promise<number> {
  const rp = validateRelPath(rel);
  const r = await parAgent(agent, "Upload (chunk)", (a) =>
    a.append(rp, data, { parents: o.truncate, truncate: o.truncate }),
  );
  return Number(r.size);
}

export async function sandboxMkdir(agent: AgentClient, rel: string): Promise<void> {
  const rp = validateRelPath(rel);
  await parAgent(agent, "Folder creation", (a) => a.fsop("mkdir", { path: rp, parents: true }));
}

/** `sandbox_delete` : fichier, lien (lui-même) ou dossier (récursivement) ; absent : rien ; la racine est refusée. */
export async function sandboxDelete(agent: AgentClient, rel: string): Promise<void> {
  const r = stripWorkPrefix(rel).trim();
  if (r === "" || r === ".") throw new HttpError(400, "Invalid target for deletion");
  const rp = validateRelPath(rel);
  const norm = trimChars(rp, "/");
  if (!norm || norm === "." || norm === "/work" || norm === "work")
    throw new HttpError(400, "Invalid target for deletion");
  await parAgent(agent, "Deletion", (a) => a.fsop("remove", { path: rp, recursive: true, missing_ok: true }));
}

/** `sandbox_rename` : cible existante refusée ; `overwrite` (promotion d'un `.part`) remplace un FICHIER, jamais un dossier. */
export async function sandboxRename(
  agent: AgentClient,
  ancien: string,
  nouveau: string,
  o: { overwrite?: boolean } = {},
): Promise<void> {
  const src = validateRelPath(ancien);
  const dst = validateRelPath(nouveau);
  await parAgent(agent, "Rename", (a) =>
    a.fsop("rename", { src, dst, overwrite: o.overwrite ?? false, parents: true }),
  );
}

/** `sandbox_copy` : fichier ou dossier (modes gardés, liens copiés tels quels) ; cible existante refusée. */
export async function sandboxCopy(agent: AgentClient, srcRel: string, dstRel: string): Promise<void> {
  const src = validateRelPath(srcRel);
  const dst = validateRelPath(dstRel);
  await parAgent(agent, "Copy", (a) => a.fsop("copy", { src, dst, parents: true }));
}

/** `sandbox_clear` : vide /work (pas /work lui-même), au mieux ; rend le nombre d'entrées retirées. */
export async function sandboxClear(agent: AgentClient, uid: number): Promise<number> {
  const r = await parAgent(agent, "Sandbox emptying", (a) => a.clear());
  if (r.failed > 0)
    journalDe("sandbox").warn(`[sandbox] emptying of sandbox ${uid}: ${r.failed} entry(ies) not deleted`);
  return r.removed;
}
