// SPDX-License-Identifier: MIT
/** apps/core/src/admin/securite.ts — HTTPS mode, listening address and restart as the console sees them. */
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";

import { bestEffort, errorMessage, estDict, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { RestartReason } from "@elpis/contracts";
import { portAnswers } from "@elpis/http";
import type { FastifyRequest } from "fastify";

import { hotePourConfig } from "../ecoute";
import { decouperHotePort } from "../web/urls-publiques";
import type { Journal } from "../journal";
import { estErreurOs } from "../ops/erreurs-os";

const SONDE_MS = 1_500;
const DELAI_RECHARGEMENT_S = 5;

/** Life cycle port: restart of main and reload of this process. */
export interface PortCycleVie {
  /** POST `/api/admin/internal/restart-self` of main over the loopback: true when main answered 200. */
  redemarrerMain(): Promise<boolean>;
  /** Reload of this process after `delaiS` seconds. */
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

/** Listening host the config would give; unreadable = loopback. */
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

/** Host (without port) by which the client reaches us, X-Forwarded-Host first. */
export function hotePublicDe(requete: FastifyRequest): string {
  const premier = (nom: string): string => {
    const v = requete.headers[nom];
    return (Array.isArray(v) ? v[0] : v) ?? "";
  };
  const fwd = (premier("x-forwarded-host").split(",")[0] ?? "").trim();
  return decouperHotePort(fwd || premier("host"))[0] || "127.0.0.1";
}

/** Access addresses after the switch (443 implicit). */
export function urlsHttps(hote: string, actif: boolean, ports: { main: number; admin: number }): Dict {
  if (actif) {
    const main = ports.main === 443 ? `https://${hote}/` : `https://${hote}:${ports.main}/`;
    return { main, admin: `https://${hote}:${ports.admin}/admin` };
  }
  return { main: `http://${hote}:8001/`, admin: `http://${hote}:8002/admin` };
}

/** Put in place by deploy/caddy/install_caddy.sh. */
const CADDY_CERTIFICATE = "/etc/caddy/elpis-pki/fullchain.pem";
/** Who signed the certificate of the front end, and until when it holds; `undefined` when it cannot be read. */
export function certificateOf(file = CADDY_CERTIFICATE): { issuer: string; valid_to: number } | undefined {
  return bestEffort(
    "[security/https] read certificate",
    () => {
      const { issuer, validTo } = new X509Certificate(readFileSync(file));
      return { issuer: /^(?:CN|O)=(.+)$/mu.exec(issuer)?.[1] ?? "", valid_to: Date.parse(validTo) / 1000 };
    },
    estErreurOs,
  );
}

/** Whether something listens on `hote:port` (1.5 s); `APP_HTTPS_CHECK_SKIP=1` bypasses. */
export function caddyEcoute(port: number, hote = "127.0.0.1"): Promise<boolean> {
  if (process.env["APP_HTTPS_CHECK_SKIP"] === "1") return Promise.resolve(true);
  return portAnswers(hote, port, SONDE_MS);
}

/** Maintenance window broadcast, restart of main then reload of this process; false when main did not acknowledge, or without a life cycle (nothing is broadcast). */
export async function redemarrerApp(dep: DependancesRedemarrage, reason: RestartReason): Promise<boolean> {
  if (!dep.cycleVie) {
    dep.journal.warn("[security/https] life cycle not wired: restart the server by hand");
    return false;
  }
  try {
    await dep.diffuser({ type: "restart", reason, started_at: dep.maintenant() });
  } catch (e) {
    dep.journal.warn(`[security/https] file broadcast failed: ${errorMessage(e)}`);
  }
  let ok: boolean;
  try {
    ok = await dep.cycleVie.redemarrerMain();
  } catch (e) {
    ok = false;
    dep.journal.warn(`[security/https] restart-self call failed: ${errorMessage(e)}`);
  }
  dep.cycleVie.programmerRechargement(DELAI_RECHARGEMENT_S);
  return ok;
}
