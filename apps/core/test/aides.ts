// SPDX-License-Identifier: MIT
/** apps/core/test/aides.ts — test app with a silent journal, its calls as a signed-in account or as the tool host, request of headers alone, recent lines of the security log, audit line reduced to its v0 fields. */
import { readdirSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";

import { HttpError, isErrno } from "@elpis/common";

import { etatEcritureAudit, IDENTITY_HEADER } from "@elpis/security";
import type { FastifyInstance, FastifyRequest } from "fastify";

import { creerApp } from "../src/app";
import type { OptionsApp } from "../src/app";
import { Journal } from "../src/journal";

export const lignesJournal: string[] = [];
export const journalMuet = new Journal({ niveau: "trace", sortie: (l) => lignesJournal.push(l) });

export function appTest(
  options: Partial<OptionsApp> & Pick<OptionsApp, "familles">,
): Promise<FastifyInstance> {
  return creerApp({ mode: "main", journal: journalMuet, ...options });
}

/** Session guard that believes the `x-uid` header. */
export function sessionOfHeader(req: FastifyRequest): void {
  if (req.headers["x-uid"] === undefined) throw new HttpError(401, "not logged in");
  req.utilisateur = { id: Number(req.headers["x-uid"]), username: null };
}

type Method = "GET" | "POST" | "PUT" | "DELETE";

/** Calls as the account `uid`, which `sessionOfHeader` reads; a body goes in JSON. */
export const callsAs =
  (app: () => FastifyInstance) => (uid: number, method: Method, url: string, payload?: object) =>
    app().inject({ method, url, headers: { "x-uid": String(uid) }, payload });

/** Calls of the tool host: its service token, and the signed envelope of an account. */
export const callsOfToolHost =
  (app: () => FastifyInstance, service: string) =>
  (method: Method, url: string, envelope: string | null, payload?: object) =>
    app().inject({
      method,
      url,
      headers: { authorization: `Bearer ${service}`, ...(envelope && { [IDENTITY_HEADER]: envelope }) },
      payload,
    });

/** Première ligne de la réponse à des en-têtes seuls annonçant `octets` (corps jamais envoyé) ; « aucune réponse » après 5 s : le serveur attendait le corps. */
export function enTetesSeules(
  port: number,
  methode: string,
  chemin: string,
  entetes = "",
  octets = 50 * 1024 * 1024,
): Promise<string> {
  return new Promise((fini) => {
    const s = connect(port, "127.0.0.1", () =>
      s.write(
        `${methode} ${chemin} HTTP/1.1\r\nHost: lan.test\r\ncontent-type: application/json\r\n${entetes}` +
          `Content-Length: ${octets}\r\nConnection: close\r\n\r\n`,
      ),
    );
    const delai = setTimeout(() => {
      s.destroy();
      fini("aucune réponse");
    }, 5_000);
    let d = "";
    s.on("data", (m: Buffer) => {
      d += m.toString("latin1");
      if (!d.includes("\r\n")) return;
      clearTimeout(delai);
      s.destroy();
      fini(d.slice(0, d.indexOf("\r\n")));
    });
    s.on("error", () => undefined);
  });
}

/** Lignes du journal de sécurité configuré (tous ses fichiers), plus récentes d'abord ; `actionPrefix` et `limit` (100) comme l'ancien `readRecentAuditLines`. */
export function lignesAuditRecentes(
  f: { limit?: number; actionPrefix?: string } = {},
): Record<string, unknown>[] {
  const dossier = etatEcritureAudit().dossier;
  const sortie: Record<string, unknown>[] = [];
  let noms: string[];
  try {
    noms = readdirSync(dossier).filter((n) => /^audit-\d{4}-\d{2}-\d{2}\.jsonl$/u.test(n));
  } catch (e) {
    if (!isErrno(e, "ENOENT")) throw e;
    return sortie;
  }
  for (const nom of noms.sort().reverse())
    for (const ligne of readFileSync(join(dossier, nom), "utf8").split("\n").reverse()) {
      if (!ligne) continue;
      const rec = JSON.parse(ligne) as Record<string, unknown>;
      if (f.actionPrefix && !String(rec["action"] ?? "").startsWith(f.actionPrefix)) continue;
      sortie.push(rec);
      if (sortie.length >= (f.limit ?? 100)) return sortie;
    }
  return sortie;
}

/** Ligne du journal de sécurité (v0 ou v1) réduite aux champs du format Python : les vecteurs v0 restent comparables. */
export function champsAuditV0(ligne: string): Record<string, unknown> {
  const { action, details, service, ts, user_id, username } = JSON.parse(ligne) as Record<string, unknown>;
  return { action, details, service, ts, user_id, username };
}

/** Actions du journal de sécurité ajoutées par le TS : écarts voulus à la référence Python, retirés des lignes comparées aux vecteurs. */
export const ACTIONS_PROPRES_AU_TS: ReadonlySet<string> = new Set([
  "admin.audit.search",
  "auth.bootstrap",
  "auth.logout",
  "auth.password.change",
  "auth.password.change.denied",
  "admin.user.create",
  "admin.user.delete",
  "admin.user.role",
  "admin.user.suspend",
  "admin.user.unsuspend",
  "admin.user.password_reset",
  "admin.user.groups",
  "admin.group.create",
  "admin.group.update",
  "admin.group.delete",
  "admin.oauth_client.delete",
  "admin.security.https",
  "admin.security.listen",
  "admin.config.patch",
  "admin.config.file_save",
  "admin.config.compression",
  "admin.metrics.export",
  "admin.runs.export",
  "admin.llm_traffic.read",
  "admin.llm_traffic.delete",
  "admin.restart",
  "admin.restart.failed",
]);

/** Lignes d'audit brutes sans les actions propres au TS. */
export function sansActionsTs(lignes: readonly string[]): string[] {
  return lignes.filter(
    (l) => !ACTIONS_PROPRES_AU_TS.has(String((JSON.parse(l) as { action?: unknown }).action)),
  );
}

/** A recorded run body without `wait_ms`, a stored run measure the REST rows do not serve. */
export function withoutRunWait(corps: string): string {
  return corps.replaceAll(/"wait_ms":\d+,|\n *"wait_ms": \d+,/gu, "");
}
