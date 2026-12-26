// SPDX-License-Identifier: MIT
/** apps/core/src/admin/securite.ts — mode HTTPS, écoute et redémarrage vus de la console (admin/security.py). */
import { connect } from "node:net";

import { estDict, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { RestartReason } from "@elpis/contracts";
import type { FastifyRequest } from "fastify";

import { hotePourConfig } from "../ecoute";
import { decouperHotePort } from "../web/urls-publiques";
import type { Journal } from "../journal";

const SONDE_MS = 1_500;
const DELAI_RECHARGEMENT_S = 5;

/** Ce que porte le lot du cycle de vie (B1-34) : redémarrage de main et rechargement de ce process. */
export interface PortCycleVie {
  /** POST `/api/admin/internal/restart-self` de main en boucle locale : vrai si main a répondu 200. */
  redemarrerMain(): Promise<boolean>;
  /** `schedule_self_reload` : rechargement de ce process après `delaiS` secondes. */
  programmerRechargement(delaiS: number): void;
}

interface DependancesRedemarrage {
  readonly journal: Journal;
  readonly diffuser: (message: Dict) => Promise<unknown>;
  readonly cycleVie?: PortCycleVie;
  readonly maintenant: () => number;
}

/** Section `cle` of a config.json object, created empty when absent; a section stored as anything but an object is a 500 and the file is never rewritten. */
export function sectionDict(parent: Dict, cle: string): Dict {
  if (!Object.hasOwn(parent, cle)) parent[cle] = {};
  const v = parent[cle];
  if (!estDict(v)) throw new Error(`config.json section "${cle}" is not an object`);
  return v;
}

/** `_bind_host` : hôte d'écoute que la config donnerait ; illisible = boucle locale. */
export function hoteDEcoute(cfg: Dict): string {
  try {
    return hotePourConfig(cfg);
  } catch (e) {
    warnThrottled("[admin] bind host unreadable, using loopback", e);
    return "127.0.0.1";
  }
}

/** Listen mode of `cfg`, "lan" or "local", whether or not HTTPS is on: the bind host that `security.listen` alone gives, read by `hotePourConfig` as at start-up. */
export function modeEcoute(cfg: Dict): string {
  const security = Object.hasOwn(cfg, "security") ? cfg["security"] : undefined;
  const probe = estDict(security)
    ? { security: { listen: Object.hasOwn(security, "listen") ? security["listen"] : null } }
    : { security };
  return hoteDEcoute(probe) === "0.0.0.0" ? "lan" : "local";
}

/** `_public_host` : hôte (sans port) par lequel le client nous joint, X-Forwarded-Host d'abord. */
export function hotePublicDe(requete: FastifyRequest): string {
  const premier = (nom: string): string => {
    const v = requete.headers[nom];
    return (Array.isArray(v) ? v[0] : v) ?? "";
  };
  const fwd = (premier("x-forwarded-host").split(",")[0] ?? "").trim();
  return decouperHotePort(fwd || premier("host"))[0] || "127.0.0.1";
}

/** `_https_urls` : adresses d'accès après bascule (443 implicite). */
export function urlsHttps(hote: string, actif: boolean, ports: { main: number; admin: number }): Dict {
  if (actif) {
    const main = ports.main === 443 ? `https://${hote}/` : `https://${hote}:${ports.main}/`;
    return { main, admin: `https://${hote}:${ports.admin}/admin` };
  }
  return { main: `http://${hote}:8001/`, admin: `http://${hote}:8002/admin` };
}

/** `_caddy_listening` : quelque chose écoute-t-il sur `hote:port` (1,5 s) ; `APP_HTTPS_CHECK_SKIP=1` court-circuite. */
export function caddyEcoute(port: number, hote = "127.0.0.1"): Promise<boolean> {
  if (process.env["APP_HTTPS_CHECK_SKIP"] === "1") return Promise.resolve(true);
  return new Promise((resolve) => {
    let so: ReturnType<typeof connect>;
    try {
      so = connect({ host: hote, port, timeout: SONDE_MS });
    } catch {
      resolve(false);
      return;
    }
    const fin = (ok: boolean): void => {
      so.destroy();
      resolve(ok);
    };
    so.once("connect", () => fin(true));
    so.once("timeout", () => fin(false));
    so.once("error", () => fin(false));
  });
}

/** `_restart_app` : fenêtre de maintenance diffusée, redémarrage de main puis rechargement de ce process ; faux si main n'a pas accusé, ou sans cycle de vie (rien n'est diffusé). */
export async function redemarrerApp(dep: DependancesRedemarrage, reason: RestartReason): Promise<boolean> {
  if (!dep.cycleVie) {
    dep.journal.warn("[security/https] life cycle not wired: restart the server by hand");
    return false;
  }
  try {
    await dep.diffuser({ type: "restart", reason, started_at: dep.maintenant() });
  } catch (e) {
    dep.journal.warn(`[security/https] file broadcast failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  let ok: boolean;
  try {
    ok = await dep.cycleVie.redemarrerMain();
  } catch (e) {
    ok = false;
    dep.journal.warn(
      `[security/https] restart-self call failed: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  dep.cycleVie.programmerRechargement(DELAI_RECHARGEMENT_S);
  return ok;
}
