// SPDX-License-Identifier: MIT
/** packages/browser/src/mode.ts — service navigateur d'un compte, dans son bac (socket de `<P>/.elpis-agent`, jeton du bac), et la requête qui le joint. */
import { closeSync, constants, fstatSync, openSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { AGENT_RUN_DIR, BROWSER_HOST_NAMES, BROWSER_STATES_DIR, BROWSER_UID } from "@elpis/sandbox";
import { isErrno, warnThrottled } from "@elpis/common";
import { config, racineDepot, safeSandboxName } from "@elpis/config";
import { O_PATH } from "@elpis/security";
import { Agent, request } from "undici";

import { warnNameOnly } from "./trace";

const O_CLOEXEC = 0o2000000;
/** Sous-dossier des jetons dans le dossier d'exécution de l'hôte d'outils. */
const DOSSIER_JETONS = "navigateur";

/** Dossier des jetons du navigateur des bacs, privé à l'hôte d'outils (0700) : `RUNTIME_DIRECTORY` (son unité systemd), sinon `<racine>/user_db/run` ; jamais dans `<P>`. */
export function dossierJetonsNavigateur(): string {
  const run = (process.env["RUNTIME_DIRECTORY"] ?? "").split(":")[0] ?? "";
  return path.posix.join(run !== "" ? run : path.posix.join(racineDepot(), "user_db", "run"), DOSSIER_JETONS);
}

/** Bornes des lectures au service d'un bac (le bac est hostile) ; réglables par les tests. */
export const reglagesServiceBac = {
  /** Octets d'une réponse du service du bac lus au plus (captures et PDF compris) ; au-delà, la requête échoue. */
  reponseMax: 64 * 1024 * 1024,
  /** Account of a service whose start did not say it. */
  uid: BROWSER_UID,
};

/** Service navigateur d'un compte, dans son bac : socket unix sur l'hôte et jeton du bac. */
export interface ServiceNavigateur {
  readonly socket: string;
  readonly jeton: string;
  /** Account of the service on this host: a token never goes to a socket that another one made, the agent's shell writing in that folder too. */
  readonly uid?: number;
}

/** Chemins sur l'hôte du navigateur d'un compte : `<P>` (`<SANDBOX_DIR>/<nom sûr>`), socket du service, socket du relais, certificat, états de session sauvés, jetons du service et du relais (dossier d'exécution de l'hôte). */
export function cheminsNavigateurBac(username: string): {
  dossier: string;
  socket: string;
  relais: string;
  ca: string;
  etats: string;
  jeton: string;
  jetonRelais: string;
} {
  const dossier = path.posix.join(config.SANDBOX_DIR, safeSandboxName(username));
  const run = path.posix.join(dossier, AGENT_RUN_DIR);
  return {
    dossier,
    socket: path.posix.join(run, BROWSER_HOST_NAMES.socket),
    relais: path.posix.join(run, BROWSER_HOST_NAMES.relay),
    ca: path.posix.join(run, BROWSER_HOST_NAMES.ca),
    etats: path.posix.join(dossier, BROWSER_STATES_DIR),
    jeton: path.posix.join(dossierJetonsNavigateur(), `${safeSandboxName(username)}.service.token`),
    jetonRelais: path.posix.join(dossierJetonsNavigateur(), `${safeSandboxName(username)}.relay.token`),
  };
}

/** Jeton lu dans un fichier de l'hôte (première ligne, `""` s'il manque) et, pour celui du service, son compte sur cet hôte (deuxième ligne). */
export function jetonDuBac(chemin: string): [jeton: string, uid: string] {
  try {
    const [jeton = "", uid = ""] = readFileSync(chemin, "utf8").split("\n");
    return [jeton.trim(), uid.trim()];
  } catch (e) {
    if (!isErrno(e, "ENOENT")) warnNameOnly("[browser] relay token file unreadable", e);
    return ["", ""];
  }
}

/** LE résolveur : service navigateur du bac du compte `username` ; ne démarre rien. */
export function serviceNavigateur(username: string): ServiceNavigateur {
  const c = cheminsNavigateurBac(username);
  const [jeton, uid] = jetonDuBac(c.jeton);
  return { socket: c.socket, jeton, ...(uid === "" ? {} : { uid: Number(uid) }) };
}

/** Services des bacs dont le jeton existe (service lancé par l'hôte d'outils en marche) : un par dossier de `SANDBOX_DIR`, nom sûr d'un compte. */
export function servicesDesBacs(): ServiceNavigateur[] {
  let noms: string[];
  try {
    noms = readdirSync(config.SANDBOX_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name);
  } catch (e) {
    if (!isErrno(e, "ENOENT")) warnThrottled("[browser] sandbox folder not listed", e);
    return [];
  }
  return noms.map(serviceNavigateur).filter((s) => s.jeton !== "");
}

/** En-têtes d'appel d'un service : `authorization` quand il a un jeton. */
function enTetesDuService(s: ServiceNavigateur, autres: Record<string, string> = {}): Record<string, string> {
  return s.jeton ? { ...autres, authorization: `Bearer ${s.jeton}` } : { ...autres };
}

interface OptionsRequeteService {
  readonly methode?: string;
  readonly entetes?: Record<string, string>;
  readonly corps?: string | Buffer;
  readonly delaiMs: number;
  readonly signal?: AbortSignal;
}

/** Socket du bac saisi sans suivre de lien et vérifié, compte du service compris (le bac écrit dans ce dossier) : descripteur à fermer ; erreur `ENOENT`/`ENOTSOCK` sinon. */
function saisirSocket({ socket, uid = reglagesServiceBac.uid }: ServiceNavigateur): number {
  const fd = openSync(socket, O_PATH | constants.O_NOFOLLOW | O_CLOEXEC);
  let ok: boolean;
  try {
    const st = fstatSync(fd);
    ok = st.isSocket() && st.uid === uid;
  } catch {
    ok = false;
  }
  if (!ok) {
    closeSync(fd);
    throw Object.assign(new Error(`${socket}: not the socket of the browser service`), { code: "ENOTSOCK" });
  }
  return fd;
}

/** Requête au service d'un compte (`chemin` avec sa requête) : statut et corps ; les échecs de transport lèvent comme undici (codes `E…`, `UND_ERR_*`). */
export async function requeteService(
  s: ServiceNavigateur,
  chemin: string,
  o: OptionsRequeteService,
): Promise<{ statut: number; corps: Buffer }> {
  const options = {
    method: (o.methode ?? "GET") as "GET",
    headers: enTetesDuService(s, o.entetes ?? {}),
    body: o.corps,
    headersTimeout: o.delaiMs,
    bodyTimeout: o.delaiMs,
    ...(o.signal ? { signal: o.signal } : {}),
  };
  const fd = saisirSocket(s);
  const agent = new Agent({
    connect: { socketPath: `/proc/self/fd/${fd}`, timeout: 5_000 },
    maxResponseSize: reglagesServiceBac.reponseMax,
  });
  try {
    const r = await request(`http://browser${chemin}`, { ...options, dispatcher: agent });
    return { statut: r.statusCode, corps: Buffer.from(await r.body.arrayBuffer()) };
  } finally {
    await agent.close().catch((e: unknown) => warnThrottled("[browser] service connection not closed", e));
    closeSync(fd);
  }
}
