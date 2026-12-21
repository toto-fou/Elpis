// SPDX-License-Identifier: MIT
/** apps/toolhost/src/sandbox/console.ts — internal routes `/api/internal/sandboxes/*` of the console: health of the daemon, containers of the accounts, stop, destruction and cleaning of the idle ones; only the host runs docker. */
import { lstatSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import {
  appelDocker,
  containerName,
  decoderRemplace,
  findImageArchive,
  forgetPreviewIp,
  labelFilter,
  labelTpl,
  resetUserSandboxCache,
  sousVerrouDeCycle,
  which,
} from "@elpis/sandbox";
import { estDict, HttpError, journalDe, safeSlice, warnThrottled, integerFromText } from "@elpis/common";
import { config, safeSandboxName } from "@elpis/config";
import { numberParam, parseParams, textParam } from "@elpis/http";
import { z } from "zod";
import { auditEvent, usernameFor } from "@elpis/security";
import type { FastifyReply, FastifyRequest } from "fastify";

import type { DefinitionRoute } from "../app";
import { textLines } from "../mcp/fs/lines";
import { reponseJson } from "../socle";
import { uidDe } from "./routes-me";
import { warnUnlessAbsent } from "../redacted-cause";

const log = journalDe("sandbox");
/** Docker's output read as strict UTF-8: an invalid byte throws. */
const strictUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
/** A line of `docker ps --format` JSON: only the container name is read, the rest is forwarded as it came. */
const containerLineSchema = z.object({ name: z.string() });
const INDICE_DEMON =
  "Le daemon Docker n'est pas joignable. Vérifie :\n" +
  "  • sudo systemctl status docker\n" +
  "  • L'utilisateur de l'app a-t-il le droit (groupe docker) ?\n" +
  "  • Le socket /var/run/docker.sock existe-t-il ?";
const FORMAT_PS =
  '{"id":"{{.ID}}","name":"{{.Names}}","image":"{{.Image}}",' +
  '"state":"{{.State}}","status":"{{.Status}}","created":"{{.CreatedAt}}"}';

/** Times of the Docker calls (ms) and budget of the cleaning (below the core's own time), tuned by the tests. */
export const delaisDocker = {
  budgetGc: 240_000,
  version: 10_000,
  image: 10_000,
  ps: 15_000,
  inspect: 5_000,
  stop: 15_000,
  rm: 20_000,
};

/** Daemon (10 s), loaded image (10 s), archive on disk; the console adds the loading state of its process. */
async function controleSante(requete: FastifyRequest, reponse: FastifyReply): Promise<FastifyReply> {
  const image = parseParams(requete, { query: { image: textParam() } }).query.image;
  const r = await appelDocker(["version", "--format", "{{.Server.Version}}"], delaisDocker.version);
  if (r.delaiDepasse)
    return reponseJson(reponse, {
      daemon_ok: false,
      error: "Timeout — le daemon Docker ne répond pas",
      hint: "Vérifie : sudo systemctl status docker",
    });
  if (r.code !== 0)
    return reponseJson(reponse, {
      daemon_ok: false,
      error: safeSlice(decoderRemplace(r.erreur).trim().split("\n")[0] ?? "", 0, 300),
      hint: INDICE_DEMON,
    });
  const version = strictUtf8.decode(r.sortie).trim();
  const r2 = await appelDocker(["image", "inspect", image], delaisDocker.image);
  const chargee = !r2.delaiDepasse && r2.code === 0;
  const archive = chargee ? null : findImageArchive(image);
  return reponseJson(reponse, {
    daemon_ok: true,
    server_version: version,
    image,
    image_loaded: chargee,
    archive_available: archive !== null,
    archive_path: archive,
  });
}

/** Running containers labelled `elpis.user_id`, one raw line (name, account, labels) each; any docker error: no line. */
async function conteneursEnMarche(_requete: FastifyRequest, reponse: FastifyReply): Promise<FastifyReply> {
  const format =
    `{{.Names}}\t${labelTpl("user_id", true)}\t${labelTpl("username", true)}\t` +
    `${labelTpl("netcfg", true)}\t${labelTpl("spec", true)}\t${labelTpl("durci", true)}\t` +
    labelTpl("resolved", true);
  const r = await appelDocker(["ps", ...labelFilter("user_id"), "--format", format], delaisDocker.ps);
  const lignes: string[][] = [];
  if (!r.delaiDepasse && r.code === 0)
    for (const ligne of textLines(decoderRemplace(r.sortie))) {
      const parts = ligne.split("\t");
      if (parts.length >= 4) lignes.push(Array.from({ length: 7 }, (_, i) => parts[i] ?? ""));
    }
  return reponseJson(reponse, { containers: lignes });
}

/** Containers labelled `elpis.user_id`, account read again by `docker inspect`; 502 when `docker ps` fails. */
async function listerConteneurs(_requete: FastifyRequest, reponse: FastifyReply): Promise<FastifyReply> {
  const r = await appelDocker(
    ["ps", "-a", ...labelFilter("user_id"), "--format", FORMAT_PS],
    delaisDocker.ps,
  );
  if (r.delaiDepasse) throw new HttpError(502, "docker ps timeout");
  if (r.code !== 0) throw new HttpError(502, safeSlice(decoderRemplace(r.erreur).trim(), 0, 300));
  const conteneurs: unknown[] = [];
  for (const brute of textLines(strictUtf8.decode(r.sortie))) {
    const ligne = brute.trim();
    if (!ligne) continue;
    let c: unknown;
    try {
      c = JSON.parse(ligne);
    } catch (e) {
      if (!(e instanceof SyntaxError)) throw e;
      warnThrottled("sandbox: a container line was skipped", new Error("not JSON"));
      continue;
    }
    const named = containerLineSchema.safeParse(c);
    if (!named.success || !estDict(c)) {
      warnThrottled("sandbox: a container line was skipped", new Error("no container name"));
      continue;
    }
    const ri = await appelDocker(
      ["inspect", "--format", `${labelTpl("user_id")}|${labelTpl("username")}`, named.data.name],
      delaisDocker.inspect,
    );
    const etiquette = strictUtf8.decode(ri.sortie).trim();
    const i = etiquette.indexOf("|");
    const [uidTexte, nomCompte] = i < 0 ? [etiquette, ""] : [etiquette.slice(0, i), etiquette.slice(i + 1)];
    conteneurs.push({ ...c, user_id: integerFromText(uidTexte) ?? null, username: nomCompte || null });
  }
  return reponseJson(reponse, { containers: conteneurs, count: conteneurs.length });
}

/** Stop or destruction of the container of the envelope's account (action of the administrator, audited as such), under the life-cycle lock; nothing to do without docker, whose result is ignored. */
async function agirSurBac(
  requete: FastifyRequest,
  reponse: FastifyReply,
  action: "stop" | "destroy",
): Promise<FastifyReply> {
  const uid = uidDe(requete);
  if (which("docker") === null) return reponseJson(reponse, { ok: true });
  const username = await usernameFor(uid);
  const conteneur = containerName(safeSandboxName(username));
  const [args, delaiMs] =
    action === "stop"
      ? ([["stop", "-t", "5", conteneur], delaisDocker.stop] as const)
      : ([["rm", "-fv", conteneur], delaisDocker.rm] as const);
  try {
    await sousVerrouDeCycle(uid, () => appelDocker(args, delaiMs));
  } finally {
    if (action === "destroy") {
      forgetPreviewIp(uid);
      resetUserSandboxCache(uid);
    }
  }
  auditEvent({ userId: uid, username, action: `admin.sandbox.${action}`, details: { container: conteneur } });
  return reponseJson(reponse, { ok: true });
}

/** A container's account label names a sandbox folder only as one plain path component. */
function isFolderName(label: string): boolean {
  return label !== "" && label !== "." && label !== ".." && !label.includes("/");
}

/** Last activity in the `/work` of an account: mtime of the folder and of the logs of `.bg/` (links not followed); 0 when it cannot be read. */
function derniereActivite(travail: string): number {
  let dernier: number;
  try {
    dernier = statSync(travail).mtimeMs / 1000;
  } catch (e) {
    warnUnlessAbsent("sandbox: reading the work folder date", e);
    dernier = 0;
  }
  try {
    const bg = path.posix.join(travail, ".bg");
    if (statSync(bg).isDirectory() && !lstatSync(bg).isSymbolicLink()) {
      for (const nom of readdirSync(bg)) {
        try {
          dernier = Math.max(dernier, lstatSync(path.posix.join(bg, nom)).mtimeMs / 1000);
        } catch (e) {
          warnUnlessAbsent("sandbox: reading a background job log date", e);
          continue;
        }
      }
    }
  } catch (e) {
    warnUnlessAbsent("sandbox: reading the background jobs folder", e);
  }
  return dernier;
}

/** Stops the containers whose `/work` has been idle for `idle_kill_hours` (no more stops after `budgetGc`); returns the names of the stopped ones. */
export async function arreterInactifs(
  idleKillHours: number,
  maintenant = Date.now() / 1000,
): Promise<string[]> {
  if (which("docker") === null) return [];
  const seuil = idleKillHours * 3600;
  if (seuil <= 0) return [];
  const r = await appelDocker(["ps", ...labelFilter("user_id"), "--format", "{{.Names}}"], delaisDocker.ps);
  if (r.delaiDepasse || r.code !== 0) return [];
  const arretes: string[] = [];
  const echeance = Date.now() + delaisDocker.budgetGc;
  for (const brut of textLines(strictUtf8.decode(r.sortie))) {
    if (Date.now() >= echeance) break;
    const nom = brut.trim();
    if (!nom) continue;
    const r2 = await appelDocker(["inspect", "--format", labelTpl("username"), nom], delaisDocker.inspect);
    if (r2.delaiDepasse || r2.code !== 0) continue;
    const compte = strictUtf8.decode(r2.sortie).trim();
    const dernier = isFolderName(compte)
      ? derniereActivite(path.posix.join(config.SANDBOX_DIR, compte, "work"))
      : 0;
    if (maintenant - dernier > seuil) {
      await appelDocker(["stop", "-t", "5", nom], delaisDocker.stop);
      arretes.push(nom);
      log.info(`[sandbox-gc] container stoppé (idle ${Math.trunc(maintenant - dernier)}s) : ${nom}`);
    }
  }
  return arretes;
}

async function nettoyer(requete: FastifyRequest, reponse: FastifyReply): Promise<FastifyReply> {
  const heures = parseParams(requete, { query: { idle_kill_hours: numberParam() } }).query.idle_kill_hours;
  return reponseJson(reponse, { stopped: await arreterInactifs(heures) });
}

export function routesConsole(): DefinitionRoute[] {
  const route = (
    methode: "GET" | "POST",
    chemin: string,
    traiter: DefinitionRoute["traiter"],
  ): DefinitionRoute => ({ methode, chemin, processus: ["toolhost"], acces: "enveloppe", traiter });
  return [
    route("GET", "/api/internal/sandboxes/health", controleSante),
    route("GET", "/api/internal/sandboxes/running", conteneursEnMarche),
    route("GET", "/api/internal/sandboxes/containers", listerConteneurs),
    route("POST", "/api/internal/sandboxes/stop", (q, r) => agirSurBac(q, r, "stop")),
    route("POST", "/api/internal/sandboxes/destroy", (q, r) => agirSurBac(q, r, "destroy")),
    route("POST", "/api/internal/sandboxes/gc", nettoyer),
  ];
}
