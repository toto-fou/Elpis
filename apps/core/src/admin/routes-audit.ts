// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-audit.ts — console › security log (admins only): search, export, integrity check; retention, purge hold and expected forwarding. */
import { randomBytes } from "node:crypto";
import { finished, Readable } from "node:stream";

import { estInterSite } from "@elpis/auth";
import { bestEffort, estDict, HttpError } from "@elpis/common";
import { schemaCorpsReglagesJournal, schemaCorpsVerificationJournal } from "@elpis/contracts";
import { sousVerrouConfigJson, writeConfigJson } from "@elpis/config";
import { intParam, parseBody, parseParams, textParam } from "@elpis/http";
import { currentAuditKey, auditWriteState, AUDIT_DAY, verifierJournalAudit } from "@elpis/security";
import type { FastifyReply, FastifyRequest } from "fastify";

import { readConfigToRewrite } from "../ops/config-file";
import { sectionDict } from "./securite";
import { auditerLecture, auditerRequete } from "../audit-log/auditer";
import { securityLogState, forgetSecurityLogState } from "../audit-log/state";
import { exporterJournal } from "../audit-log/export";
import type { BilanExport, FormatExport } from "../audit-log/export";
import { chercherJournal } from "../audit-log/recherche";
import type { FiltresJournal, IssueFiltre } from "../audit-log/recherche";
import {
  CHAMPS_REGLAGES,
  ecrireTemoinGel,
  ecrireTemoinReglages,
  lireReglagesJournal,
  reglagesAvecTemoin,
  RETENTION_DEFAUT,
  RETENTION_MAX,
  RETENTION_MIN,
  validerReglagesJournal,
  vueReglages,
} from "../audit-log/reglages";
import type { ReglagesJournal, ReglagesJournalLus } from "../audit-log/reglages";
import type { CoreModule } from "../core-module";
import type { Journal } from "../journal";
import { routesOf } from "../routes";
import type { Famille } from "../routes";
import { exigerLectureConsole } from "./garde-console";

interface DependancesAdminAudit {
  readonly journal: Journal;
}

const route = routesOf(["admin"], "admin");

const PERIODE_MAX_JOURS = 1100;
const EXPORT_MAX_JOURS = 366;
const RECHERCHES_MAX = 2;
const EXPORTS_MAX = 2;
const LISTE_MAX = 100;
const ISSUES: readonly string[] = ["success", "failure", "unknown"];
const SANS_CACHE = { "cache-control": "no-store" };
const TEST_INTERVALLE_MS = 10_000;
/** Export with no byte read or written during this delay: connection cut, slot given back. */
const EXPORT_INACTIF_MS = 60_000;
let recherches = 0;
let exportsEnCours = 0;
let verification = false;
let dernierTest = 0;

const jourUtc = (t: number): string => new Date(t).toISOString().slice(0, 10);
/** A real YYYY-MM-DD day (round trip through Date: neither 2026-13-01 nor 2026-02-31). */
const jourValide = (j: string): boolean =>
  AUDIT_DAY.test(j) &&
  !Number.isNaN(Date.parse(j)) &&
  new Date(Date.parse(j)).toISOString().slice(0, 10) === j;
const lignesEnCause = (l: readonly { fichier: string; ligne: number }[]): { file: string; line: number }[] =>
  l.slice(0, LISTE_MAX).map((x) => ({ file: x.fichier, line: x.ligne }));
const ecartJours = (du: string, au: string): number => (Date.parse(au) - Date.parse(du)) / 86_400_000;

/** 400 on an invalid date, a reversed period or one of `max` days or more (absent bounds are not checked). */
function controlerPeriode(du: string | null, au: string | null, max: number): void {
  if ((du !== null && !jourValide(du)) || (au !== null && !jourValide(au)))
    throw new HttpError(400, "Dates expected in the format YYYY-MM-DD.");
  if (du === null || au === null) return;
  if (du > au) throw new HttpError(400, "The start date is after the end date.");
  if (ecartJours(du, au) >= max) throw new HttpError(400, `Period of at most ${max} days.`);
}

/** Query parameters of the journal filters, each empty when absent. */
const FILTER_PARAMS = {
  from: textParam().default(""),
  to: textParam().default(""),
  action: textParam().default(""),
  user: textParam().default(""),
  outcome: textParam().default(""),
  ip: textParam().default(""),
  service: textParam().default(""),
  q: textParam().default(""),
};

/** Filters read from the query: period (last 7 days by default), action, account, outcome, IP, service, text; 400 on an invalid date. */
function lireFiltres(
  query: Readonly<Record<keyof typeof FILTER_PARAMS, string>>,
  maxJours: number,
): FiltresJournal {
  const au = query.to || jourUtc(Date.now());
  const du = query.from || (jourValide(au) ? jourUtc(Date.parse(au) - 6 * 86_400_000) : "");
  controlerPeriode(du, au, maxJours);
  if (query.outcome && !ISSUES.includes(query.outcome)) throw new HttpError(400, "Unknown outcome.");
  return {
    du,
    au,
    action: query.action.slice(0, 120) || null,
    utilisateur: query.user.slice(0, 120) || null,
    issue: (query.outcome || null) as IssueFiltre | null,
    ip: query.ip.slice(0, 64) || null,
    service: query.service.slice(0, 40) || null,
    texte: query.q.slice(0, 200) || null,
  };
}

/** Active filters, for the audit of an export (without the period, already carried apart). */
function filtresActifs(f: FiltresJournal): Record<string, string> {
  const actifs: Record<string, string> = {};
  for (const [cle, v] of Object.entries({
    action: f.action,
    user: f.utilisateur,
    outcome: f.issue,
    ip: f.ip,
    service: f.service,
    q: f.texte,
    exclude_markers: f.sansMarqueurs ? "1" : null,
  }))
    if (v) actifs[cle] = v;
  return actifs;
}

/** Reading of the journal under the cap of two searches at a time: 429 beyond. */
async function rechercheSousPlafond<T>(lire: () => Promise<T>): Promise<T> {
  if (recherches >= RECHERCHES_MAX)
    throw new HttpError(429, "Two searches are already running, try again in a moment.", {
      "Retry-After": "1",
    });
  recherches += 1;
  try {
    return await lire();
  } finally {
    recherches -= 1;
  }
}

async function rechercher(req: FastifyRequest, rep: FastifyReply): Promise<unknown> {
  exigerLectureConsole(req);
  const { query } = parseParams(req, {
    query: {
      ...FILTER_PARAMS,
      limit: intParam().default(100),
      cursor: textParam().default(""),
      exclude_markers: textParam().default(""),
    },
  });
  const filtres = lireFiltres(query, PERIODE_MAX_JOURS);
  if (query.exclude_markers === "1") filtres.sansMarqueurs = true;
  const page = await rechercheSousPlafond(() =>
    chercherJournal({
      dossier: auditWriteState().dossier,
      filtres,
      limite: query.limit,
      curseur: query.cursor || null,
    }),
  );
  // Each page is logged, after the read so as to stay out of its own results; the key leaves out the cursor: the pages of one search are counted.
  const actifs = filtresActifs(filtres);
  auditerLecture(req, "admin.audit.search", `events|${filtres.du}|${filtres.au}|${JSON.stringify(actifs)}`, {
    from: filtres.du,
    to: filtres.au,
    filters: actifs,
  });
  void rep.headers(SANS_CACHE);
  return { ...page, from: filtres.du, to: filtres.au };
}

/** Streamed export (POST, under the CSRF guard; two at a time): refused without a written record; stopped when the client disconnects or after 60 s of inactivity. */
async function exporter(req: FastifyRequest, rep: FastifyReply, journal: Journal): Promise<FastifyReply> {
  if (estInterSite(req.headers)) throw new HttpError(403, "Export refused: request from another site.");
  const { query } = parseParams(req, { query: { ...FILTER_PARAMS, format: textParam().default("csv") } });
  const filtres = lireFiltres(query, EXPORT_MAX_JOURS);
  if (query.format !== "csv" && query.format !== "jsonl") throw new HttpError(400, "Format csv or jsonl.");
  const format: FormatExport = query.format;
  if (exportsEnCours >= EXPORTS_MAX)
    throw new HttpError(429, "Two exports are already running, try again in a moment.", {
      "Retry-After": "5",
    });
  const echecsAvant = auditWriteState().echecs;
  auditerRequete(req, "admin.audit.export", {
    from: filtres.du,
    to: filtres.au,
    format,
    filters: filtresActifs(filtres),
  });
  if (auditWriteState().echecs > echecsAvant)
    throw new HttpError(503, "Export record not written to the security log: export refused.");
  exportsEnCours += 1;
  let libre = false;
  const liberer = (): void => {
    if (!libre) {
      libre = true;
      exportsEnCours -= 1;
    }
  };
  const arret = new AbortController();
  // `finished` also calls back for a response already closed (client gone during the guards): the slot does not leak.
  finished(rep.raw, () => {
    if (!rep.raw.writableEnded) arret.abort();
    liberer();
  });
  bestEffort("[admin] audit export inactivity timeout", () =>
    rep.raw.setTimeout(EXPORT_INACTIF_MS, () => rep.raw.destroy()),
  );
  const dossier = auditWriteState().dossier;
  const bilan: BilanExport = { lignes: 0, sautes: [] };
  async function* flux(): AsyncGenerator<Buffer> {
    try {
      yield* exporterJournal(dossier, filtres, format, bilan, arret.signal);
      auditerRequete(req, "admin.audit.export_done", {
        from: filtres.du,
        to: filtres.au,
        format,
        lines: bilan.lignes,
        skipped: bilan.sautes.length,
      });
      if (bilan.sautes.length)
        journal.warn(
          `[audit] security log export incomplete: ${bilan.sautes.length} unreadable file(s) (${bilan.sautes.slice(0, 5).join(", ")})`,
        );
    } finally {
      liberer();
    }
  }
  const nom = `elpis-audit_${filtres.du}_${filtres.au}.${format}`;
  return rep
    .headers({ ...SANS_CACHE, "content-disposition": `attachment; filename="${nom}"` })
    .type(format === "csv" ? "text/csv; charset=utf-8" : "application/x-ndjson")
    .send(Readable.from(flux()));
}

/** Check of the signatures and of continuity over the period (one at a time), anomaly lists capped at 100. */
async function verifier(req: FastifyRequest, rep: FastifyReply): Promise<unknown> {
  const corps = parseBody(req, schemaCorpsVerificationJournal.optional()) ?? {};
  const du = corps.from || null;
  const au = corps.to || null;
  controlerPeriode(du, au, PERIODE_MAX_JOURS);
  if (verification) throw new HttpError(429, "A verification is already running.", { "Retry-After": "2" });
  verification = true;
  // Client gone: the check stops at the next file instead of reading the whole log again.
  const arret = new AbortController();
  const cesser = finished(rep.raw, () => {
    if (!rep.raw.writableEnded) arret.abort();
  });
  try {
    const cle = currentAuditKey();
    const r = await verifierJournalAudit({
      dossier: auditWriteState().dossier,
      du,
      au,
      cles: cle ? [cle] : [],
      signal: arret.signal,
    });
    auditerRequete(req, "admin.audit.verify", {
      from: du,
      to: au,
      status: r.statut,
      intact: r.integre,
      lines: r.lignes,
    });
    const t = r.totaux;
    return {
      from: du,
      to: au,
      status: r.statut,
      intact: r.integre,
      key_available: cle !== null,
      files: r.fichiers.length,
      first_file: r.fichiers[0] ?? null,
      last_file: r.fichiers.at(-1) ?? null,
      lines: r.lignes,
      v0_lines: r.v0,
      signed: r.signees,
      valid: r.valides,
      unsigned: r.sansSignature,
      unknown_key: r.cleInconnue,
      invalid_signatures: lignesEnCause(r.signaturesInvalides),
      unreadable: lignesEnCause(r.illisibles),
      gaps: r.trous.slice(0, LISTE_MAX).map((x) => ({
        file: x.fichier,
        line: x.ligne,
        host: x.hote,
        service: x.service,
        boot: x.boot,
        from: x.de,
        to: x.a,
        kind: x.nature,
      })),
      out_of_order: lignesEnCause(r.desordres),
      unverified: lignesEnCause(r.nonVerifiees),
      inconsistent: lignesEnCause(r.incoherences),
      misplaced: lignesEnCause(r.horsFichier),
      duplicates: lignesEnCause(r.doublons),
      writers: r.ecrivains.length,
      writers_without_stop: r.ecrivains.filter((e) => !e.arretPropre).length,
      uncertain_ends: r.finsIncertaines.slice(0, LISTE_MAX).map((f) => ({
        host: f.hote,
        service: f.service,
        boot: f.boot,
        last_ts: f.dernierTs,
        reason: f.raison,
      })),
      reasons: r.motifs.slice(0, LISTE_MAX).map((m) => ({
        kind: m.nature,
        host: m.hote,
        service: m.service,
        last_ts: m.dernierTs,
        day: m.jour ?? null,
        text: m.texte,
      })),
      totals: {
        invalid_signatures: t.signaturesInvalides,
        unreadable: t.illisibles,
        gaps: t.trous,
        out_of_order: t.desordres,
        unverified: t.nonVerifiees,
        inconsistent: t.incoherences,
        misplaced: t.horsFichier,
        late_v0: t.v0Tardives,
        duplicates: t.doublons,
      },
    };
  } catch (e) {
    if (arret.signal.aborted) throw new HttpError(499, "Verification interrupted.");
    throw e;
  } finally {
    cesser();
    verification = false;
  }
}

function vue(r: ReglagesJournalLus): Record<string, unknown> {
  return { ...vueReglages(r), bounds: { min: RETENTION_MIN, max: RETENTION_MAX, default: RETENTION_DEFAUT } };
}

/** Test event (random nonce) to find again in the collector; at most one every 10 s. */
async function ecrireTest(req: FastifyRequest): Promise<unknown> {
  const t = Date.now();
  if (t - dernierTest < TEST_INTERVALLE_MS)
    throw new HttpError(429, "A test event was just written, try again in a few seconds.", {
      "Retry-After": "10",
    });
  dernierTest = t;
  const nonce = randomBytes(8).toString("hex");
  auditerRequete(req, "audit.test", { nonce });
  return { ok: true, nonce, ts: t / 1000 };
}

export function creerFamilleAdminAudit(dep: DependancesAdminAudit): Famille {
  /** Settings read and rewritten under the config.json lock; every change is audited (before, after). */
  async function ecrire(req: FastifyRequest): Promise<Record<string, unknown>> {
    const corps = parseBody(req, schemaCorpsReglagesJournal);
    const dossier = auditWriteState().dossier;
    const [avant, apres, brut] = await sousVerrouConfigJson(
      (): [ReglagesJournal, ReglagesJournal, unknown] => {
        const cfg = readConfigToRewrite();
        const securite = sectionDict(cfg, "security");
        const section = securite["audit"];
        const lus = reglagesAvecTemoin(section, dossier);
        // Unreadable retention on disk: a PUT of another field does not silently replace it with the default.
        if (lus.invalide && corps.retention_days === undefined)
          throw new HttpError(
            400,
            "The retention period written in config.json is unreadable: set it in this same save.",
          );
        const nouveaux = validerReglagesJournal(corps, lus);
        securite["audit"] = { ...nouveaux };
        writeConfigJson(cfg);
        const valeur = estDict(section) ? section["retention_days"] : undefined;
        return [lus, nouveaux, valeur];
      },
    );
    if (!ecrireTemoinGel(dossier, apres.hold ? apres.hold_reason : null))
      dep.journal.warn(`[audit] hold marker not ${apres.hold ? "set" : "removed"} in ${dossier}`);
    if (!ecrireTemoinReglages(dossier, apres))
      dep.journal.warn(`[audit] settings marker not written in ${dossier}`);
    // A hand-written value (text, float…) normalised by this PUT: its original form is kept in the record.
    const normalisee = brut !== undefined && brut !== avant.retention_days;
    const changes = CHAMPS_REGLAGES.filter(
      (k) => avant[k] !== apres[k] || (k === "retention_days" && normalisee),
    ).map((k) => ({
      path: `security.audit.${k}`,
      before: k === "retention_days" && normalisee ? brut : avant[k],
      after: apres[k],
    }));
    if (changes.length) {
      auditerRequete(req, "admin.audit.settings", { changes });
      dep.journal.info(
        `[audit] security log settings changed by uid=${String(req.utilisateur?.id)}: ` +
          `${changes.map((c) => c.path).join(", ")}`,
      );
    }
    forgetSecurityLogState();
    return vue(lireReglagesJournal(dossier));
  }

  return {
    nom: "admin-audit",
    routes: [
      route("GET", "/api/admin/audit/status", async (_req, rep) => {
        void rep.headers(SANS_CACHE);
        // Settings read at each call: if they changed on disk (config.json edited), the cached state is recomputed.
        const gardes = await securityLogState();
        const r = lireReglagesJournal(auditWriteState().dossier);
        const vu: Record<string, unknown> = vueReglages(r);
        const perime = Object.entries(vu).some(
          ([k, v]) => (gardes.retention as Record<string, unknown>)[k] !== v,
        );
        if (!perime) return gardes;
        forgetSecurityLogState();
        return securityLogState();
      }),
      route("POST", "/api/admin/audit/test", ecrireTest),
      route("GET", "/api/admin/audit/events", rechercher),
      route("POST", "/api/admin/audit/export", (req, rep) => exporter(req, rep, dep.journal)),
      route("POST", "/api/admin/audit/verify", verifier),
      route("GET", "/api/admin/audit/settings", async () =>
        vue(lireReglagesJournal(auditWriteState().dossier)),
      ),
      route("PUT", "/api/admin/audit/settings", ecrire),
    ],
  };
}

export const module: CoreModule = {
  name: "admin-audit",
  routes: (ctx) => creerFamilleAdminAudit({ journal: ctx.journal.child({ domaine: "admin" }) }),
};
