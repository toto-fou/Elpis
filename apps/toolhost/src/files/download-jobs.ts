// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/download-jobs.ts — folders and selections of the sandbox downloaded in place: the agent's zip opened once (refused before any byte), then fetched by the browser's own download. */
import { randomUUID } from "node:crypto";

import { bestEffortDetached, HttpError } from "@elpis/common";
import { downloadJobBodySchema } from "@elpis/contracts";
import { parseBody, parseParams, textParam } from "@elpis/http";
import type { Traitement } from "@elpis/http";
import type { ArchiveAgent } from "@elpis/sandbox";

import type { DefinitionRoute } from "../app";
import { ARCHIVE_MAX_FILES, ARCHIVE_TOO_MANY, ARCHIVE_WALK_S, ouvrirArchive, relayer } from "./aides";
import { parAgent, relEditeur, reponseJson, uidDe } from "./commun";
import type { ContexteFichiers } from "./commun";
import { nomDe } from "./lecture";

const PICKUP_MS = 60_000;
const PENDING_PER_ACCOUNT = 3;

interface Job {
  readonly uid: number;
  readonly name: string;
  readonly archive: ArchiveAgent;
  readonly timer: ReturnType<typeof setTimeout>;
}

/** Deepest folder holding every path of the selection (`""` for the root). */
function parentOf(rels: readonly string[]): string {
  const first = (rels[0] ?? "").split("/").slice(0, -1);
  let n = first.length;
  for (const rel of rels) {
    const parts = rel.split("/");
    let i = 0;
    while (i < n && i < parts.length - 1 && parts[i] === first[i]) i++;
    n = i;
  }
  return first.slice(0, n).join("/");
}

export function routesDownloadJobs(ctx: ContexteFichiers): DefinitionRoute[] {
  const jobs = new Map<string, Job>();

  const take = (id: string): Job | undefined => {
    const j = jobs.get(id);
    jobs.delete(id);
    if (j) clearTimeout(j.timer);
    return j;
  };
  const drop = (id: string): void => {
    const j = take(id);
    if (j) bestEffortDetached(`[sandbox] download ${j.name}: close`, () => j.archive.fermer());
  };
  ctx.arret?.addEventListener("abort", () => {
    for (const id of [...jobs.keys()]) drop(id);
  });

  const start: Traitement = async (q, r) => {
    const uid = uidDe(q);
    const racine = await ctx.bac.racine(uid);
    const rels = [...new Set(parseBody(q, downloadJobBodySchema).paths.map((p) => relEditeur(racine, p)))];
    if ([...jobs.values()].filter((j) => j.uid === uid).length >= PENDING_PER_ACCOUNT)
      throw new HttpError(429, "Trop de téléchargements en attente : réessayez dans une minute.");
    const racineNom = nomDe(racine);
    const base = parentOf(rels);
    const agent = await parAgent("Archive", () => ctx.bac.agent(uid));
    const archive = await ouvrirArchive(agent, rels, "Archive", ARCHIVE_TOO_MANY, {
      base,
      prefix: rels.includes("") ? racineNom : "",
      format: "zip",
      maxBytes: Number.MAX_SAFE_INTEGER,
      maxFiles: ARCHIVE_MAX_FILES,
      deadlineS: ARCHIVE_WALK_S,
    });
    if (archive.debut.files === 0) {
      await archive.fermer();
      throw new HttpError(404, "Aucun fichier à télécharger.");
    }
    const id = randomUUID();
    const name = `${nomDe(rels.length === 1 ? (rels[0] ?? "") : base) || racineNom}.zip`;
    const timer = setTimeout(() => drop(id), PICKUP_MS);
    timer.unref();
    jobs.set(id, { uid, name, archive, timer });
    return reponseJson(r, { id, name, files: archive.debut.files, bytes: archive.debut.bytes });
  };

  const fetch: Traitement = async (q, r) => {
    const { id } = parseParams(q, { path: { id: textParam({ max: 64 }) } }).path;
    const j = jobs.get(id);
    if (!j || j.uid !== uidDe(q)) throw new HttpError(404, "Téléchargement introuvable ou déjà lancé.");
    take(id);
    return relayer(r, j.archive, j.name, "application/zip", ctx.journal);
  };

  const route = (methode: "GET" | "POST", chemin: string, traiter: Traitement): DefinitionRoute => ({
    methode,
    chemin,
    processus: ["toolhost"],
    acces: "enveloppe",
    traiter,
  });
  return [
    route("POST", "/api/sandbox/download/job", start),
    route("GET", "/api/sandbox/download/job/:id", fetch),
  ];
}
