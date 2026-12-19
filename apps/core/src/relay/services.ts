// SPDX-License-Identifier: MIT
/** apps/core/src/relay/services.ts — appels de service vers l'hôte d'un compte : actifs (vision), miroir des skills, session d'historique au login. */
import { statSync } from "node:fs";
import { promisify } from "node:util";
import { gzip } from "node:zlib";

import { groupeDonnees, isErrno, warnThrottled } from "@elpis/common";
import { Agent, FormData, request } from "undici";

import { journal as journalDomaine } from "../journal";
import type { Journal } from "../journal";
import { urlAmont } from "./chemins";
import { isLoopback, sandboxHostFor } from "./hotes";
import { historySessionId } from "./host-replies-schema";
import { decrire } from "./http";
import { entetesRelais } from "./identite";
import { archiverDossier } from "./tar";
import { decouperCible } from "@elpis/http";

const gzipAsync = promisify(gzip);

export const FILE_HISTORY_SESSION_PATH = "/internal/file-history/session";

interface OptionsService {
  readonly delaiMs?: number;
  /** A heavier answer is given up (`fetchRelayedBytes`). */
  readonly maxBytes?: number;
  readonly journal?: Journal;
}

function agentBorne(connexionMs: number, lectureMs: number, maxResponseSize = -1): Agent {
  return new Agent({
    connect: { timeout: connexionMs },
    headersTimeout: lectureMs,
    bodyTimeout: lectureMs,
    maxResponseSize,
  });
}

/** Octets d'un chemin relayé (capture, trame) pour ce compte ; `null` sans hôte, hors préfixes, hors 200 ou en échec. */
export async function fetchRelayedBytes(
  uid: number,
  chemin: string,
  options: OptionsService = {},
): Promise<Buffer | null> {
  const delaiMs = options.delaiMs ?? 10_000;
  const hote = await sandboxHostFor(uid);
  if (hote === null || !hote.token) return null;
  const agent = agentBorne(delaiMs, delaiMs, options.maxBytes);
  try {
    const cible = decouperCible(chemin);
    const url = urlAmont(hote.url, cible.chemin, cible.requete);
    if (url === null) return null;
    const r = await request(url, {
      dispatcher: agent,
      method: "GET",
      headers: await entetesRelais(hote, uid),
    });
    if (r.statusCode !== 200) {
      await r.body.dump();
      return null;
    }
    return Buffer.from(await r.body.arrayBuffer());
  } catch (e) {
    (options.journal ?? journalDomaine("sandbox-relay")).info(`actif ${chemin} : ${decrire(e)}`);
    return null;
  } finally {
    void agent.destroy();
  }
}

/** Pousse le store de skills (tar.gz) vers l'hôte du compte : distant, ou de cette machine avec un compte par service (lui seul écrit le dossier des bacs) ; `false` en loopback sous un compte unique (main l'écrit), sans hôte ou en échec. */
export async function pushSkillsMirror(
  uid: number,
  dossier: string,
  options: OptionsService = {},
): Promise<boolean> {
  const delaiMs = options.delaiMs ?? 30_000;
  const hote = await sandboxHostFor(uid);
  if (hote === null || !hote.token) return false;
  if (isLoopback(hote.url) ? groupeDonnees() === null : !hote.relay) return false;
  try {
    if (!statSync(dossier).isDirectory()) return false;
  } catch (e) {
    if (!isErrno(e, "ENOENT") && !isErrno(e, "ENOTDIR"))
      warnThrottled("[relay] skills mirror source stat", e);
    return false;
  }
  const agent = agentBorne(delaiMs, delaiMs);
  try {
    const formulaire = new FormData();
    const archive = await gzipAsync(archiverDossier(dossier), { level: 9 });
    formulaire.append("archive", new Blob([archive], { type: "application/gzip" }), "skills.tar.gz");
    const r = await request(hote.url + "/api/sandbox/skills-mirror", {
      dispatcher: agent,
      method: "POST",
      headers: await entetesRelais(hote, uid),
      body: formulaire,
    });
    await r.body.dump();
    return r.statusCode === 200;
  } catch (e) {
    (options.journal ?? journalDomaine("sandbox-relay")).warn(
      `miroir des skills non poussé (${hote.id}) : ${decrire(e)}`,
    );
    return false;
  } finally {
    void agent.destroy();
  }
}

/** Session d'historique ouverte sur l'hôte du compte au login : bornée (3 s), jamais d'exception, avertissement en cas d'échec. */
export async function ouvrirSessionHistorique(
  uid: number,
  options: OptionsService = {},
): Promise<string | null> {
  const delaiMs = options.delaiMs ?? 3_000;
  const log = options.journal ?? journalDomaine("sandbox-relay");
  const signal = AbortSignal.timeout(delaiMs);
  const agent = agentBorne(Math.min(1_500, delaiMs), delaiMs);
  try {
    const hote = await sandboxHostFor(uid);
    if (hote === null) {
      log.warn("session d'historique non ouverte : aucun hôte d'outils déclaré (mcp.json › sandboxHosts)");
      return null;
    }
    if (!hote.token) {
      log.warn(`session d'historique non ouverte (${hote.id}) : hôte d'outils sans jeton de service`);
      return null;
    }
    const r = await request(hote.url + FILE_HISTORY_SESSION_PATH, {
      dispatcher: agent,
      method: "POST",
      headers: await entetesRelais(hote, uid),
      signal,
    });
    const texte = await r.body.text();
    const corps: unknown = r.statusCode === 200 ? JSON.parse(texte) : {};
    const id = historySessionId(corps);
    if (id !== null) return id;
    log.warn(`session d'historique non ouverte (${hote.id}) : HTTP ${r.statusCode}`);
  } catch (e) {
    log.warn(`session d'historique non ouverte : ${decrire(e)}`);
  } finally {
    void agent.destroy();
  }
  return null;
}
