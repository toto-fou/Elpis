// SPDX-License-Identifier: MIT
/** apps/toolhost/src/files/archives.ts — miroir des skills poussé par main et export / import de `/work` (routes_files.py `/skills-mirror`, `/export`, `/import`) : archive extraite sous le dossier du compte, ou produite et extraite par l'agent du conteneur. */
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { estErreurAgent, invalidateSandboxUsage } from "@elpis/sandbox";
import { HttpError } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { agentHttp } from ".";
import type { ExtractResult } from ".";
import { lireFormulaire, parseInput, receivedFile } from "@elpis/http";
import type { FichierRecu } from "@elpis/http";
import { invalidateSkillsScanCache } from "@elpis/skills";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import type { DefinitionRoute } from "../app";
import { snapshotBeforeImport } from "../sandbox/instantanes";
import { ouvrirArchive, relayer } from "./aides";
import { viaAgent, jsonReply, uidDe } from "./common";
import type { FilesContext } from "./common";
import { quotaOctetsImport } from "./quota";
import { ArchiveTropGrosse, ErreurTar, extraireTarBorne } from "./tar";

const MIO = 1024 * 1024;
const MIROIR_MAX = 32 * MIO;
const IMPORT_MAX_BYTES = 2 * 1024 * MIO;
const WORK_MAX_BYTES = 8 * 1024 * MIO;
const WORK_MAX_ENTREES = 500_000;
const WORK_PARCOURS_S = 240.0;
const TROP_WORK = `/work too large for an archive (> ${WORK_MAX_BYTES / (1024 * MIO)} GiB or ${WORK_MAX_ENTREES} files)`;

function route(
  methode: "GET" | "POST",
  chemin: string,
  traiter: (q: FastifyRequest, r: FastifyReply) => Promise<unknown>,
): DefinitionRoute {
  return { methode, chemin, processus: ["toolhost"], acces: "enveloppe", traiter };
}

const archiveForm = z.object({ archive: receivedFile });

/** `archive: UploadFile = File(...)` ; au-delà de `maxi`, le fichier reçu est tronqué (la route juge sa taille). */
async function archiveRecue(q: FastifyRequest, maxi: number): Promise<FichierRecu> {
  const f = await lireFormulaire(q, { limiteFichier: maxi + 1 });
  return parseInput("body", archiveForm, { archive: f.get("archive") }).archive;
}

/** `api_sandbox_skills_mirror` : `<compte>/skills` (hors du montage /work) remplacé par l'archive tar(.gz) du store de skills de main ; skill_run_script le relit aussitôt (cache de scan vidé). */
async function miroirSkills(ctx: FilesContext, q: FastifyRequest): Promise<Dict> {
  const uid = uidDe(q);
  const P = path.posix.dirname(await ctx.bac.racine(uid));
  const archive = await archiveRecue(q, MIROIR_MAX);
  if (archive.taille > MIROIR_MAX) throw new HttpError(413, `File too large (cap: ${MIROIR_MAX / MIO} MB).`);
  const donnees = await readFile(archive.chemin);
  const cible = `${P}/skills`;
  const tmp = `${P}/.skills-mirror.tmp`;
  if (existsSync(tmp)) rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  let n: number;
  try {
    n = await extraireTarBorne(donnees, tmp, { maxTotal: 256 * MIO, maxMembres: 20_000 });
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true });
    if (e instanceof ArchiveTropGrosse) throw new HttpError(413, "archive too large once decompressed");
    if (e instanceof ErreurTar) throw new HttpError(400, "invalid archive");
    throw e;
  }
  if (existsSync(cible)) rmSync(cible, { recursive: true, force: true });
  renameSync(tmp, cible);
  invalidateSkillsScanCache();
  return { ok: true, files: n };
}

/** `api_sandbox_import` : un instantané d'abord (import annulé s'il échoue), puis `/work` remplacé par l'archive, extraite par l'agent dans les bornes du compte. */
async function importer(ctx: FilesContext, q: FastifyRequest): Promise<Dict> {
  const uid = uidDe(q);
  const archive = await archiveRecue(q, IMPORT_MAX_BYTES);
  if (archive.taille > IMPORT_MAX_BYTES) throw new HttpError(413, "archive too large");
  const maxTotal = await quotaOctetsImport(ctx.rappel, uid);
  let meta: Dict;
  try {
    meta = await snapshotBeforeImport(uid);
  } catch (e) {
    if (!(e instanceof Error) || e.constructor !== Error) throw e;
    throw new HttpError(
      409,
      `Import canceled, /work unchanged: the snapshot to take first failed: ${e.message}`,
    );
  }
  let res: ExtractResult;
  try {
    const agent = await ctx.bac.agent(uid);
    res = await agent.extract(
      "",
      { chemin: archive.chemin },
      { maxBytes: maxTotal, maxFile: maxTotal, maxMembers: WORK_MAX_ENTREES },
    );
  } catch (e) {
    if (!estErreurAgent(e)) throw e;
    if (e.code === "too_large")
      throw new HttpError(
        413,
        "archive too large once decompressed (account quota or number of files exceeded)",
      );
    if (e.code === "bad_archive") throw new HttpError(400, "invalid archive");
    throw agentHttp(e, "Import");
  }
  invalidateSandboxUsage(uid);
  return {
    ok: true,
    files: res.files,
    conflicts: res.conflicts,
    conflict_paths: res.conflict_paths.slice(0, 50).map((x) => Array.from(x).slice(0, 512).join("")),
    snapshot: { id: meta["id"] ?? null, name: meta["name"] ?? null },
  };
}

export function routesArchives(ctx: FilesContext): DefinitionRoute[] {
  return [
    route("POST", "/api/sandbox/skills-mirror", async (q, r) => jsonReply(r, await miroirSkills(ctx, q))),
    route("GET", "/api/sandbox/export", async (q, r) => {
      const uid = uidDe(q);
      const agent = await viaAgent("Export", () => ctx.bac.agent(uid));
      const flux = await ouvrirArchive(agent, [""], "Export", TROP_WORK, {
        format: "tgz",
        maxBytes: WORK_MAX_BYTES,
        maxFiles: WORK_MAX_ENTREES,
        deadlineS: WORK_PARCOURS_S,
      });
      return relayer(r, flux, "work.tar.gz", "application/gzip", ctx.journal, {
        "cache-control": "no-store",
      });
    }),
    route("POST", "/api/sandbox/import", async (q, r) => jsonReply(r, await importer(ctx, q))),
  ];
}
