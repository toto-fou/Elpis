// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-sauvegarde.ts — console › System › Data: backup built as a tracked task then downloaded, restore, remote copy and its settings. */
import { randomUUID } from "node:crypto";
import { rmSync, statSync } from "node:fs";
import { basename, dirname } from "node:path";

import { ErreurZip, HttpError } from "@elpis/common";
import { envInt } from "@elpis/config";
import type { Dict } from "@elpis/common";
import {
  schemaCorpsCleSauvegarde,
  schemaCorpsEnvoiSauvegarde,
  schemaCorpsEssaiSauvegarde,
  schemaCorpsMotDePasseSauvegarde,
  schemaCorpsSauvegardeDistante,
  schemaCorpsTacheSauvegarde,
} from "@elpis/contracts";
import type { BackupStep } from "@elpis/contracts";
import type { Base } from "@elpis/db";
import { lireFormulaire, parseBody, parseInput } from "@elpis/http";
import type { ValeurFormulaire } from "@elpis/http";
import { send } from "@fastify/send";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import type { CoreModule } from "../core-module";
import type { Journal } from "../journal";
import { auditerRequete } from "../audit-log/auditer";
import { routesOf } from "../routes";
import type { Famille } from "../routes";
import { instanceFolders, restoreFromZip } from "../ops/restore";
import type { RestoreFolders } from "../ops/restore";
import { errorText } from "../ops/erreurs-os";
import { BackupTimestampError, backupIncomplete, isBackupScope, makeBackupZip } from "../ops/backup";
import type { BackupScope } from "../ops/backup";
import {
  BackupSecretError,
  getRemoteConfig,
  keyFingerprint,
  normalizeRemoteConfig,
  runSend,
  runTest,
  saveRemoteConfig,
  storeRsyncPassword,
  storeSshKey,
  validateRemoteConfig,
} from "../ops/remote-backup";
import { diffConfig } from "./config-diff";
import { exigerLectureConsole } from "./garde-console";

const MO = 1024 * 1024;
/** A built archive waits this long for its download, then is removed. */
const GARDE_ARCHIVE_MS = 60 * 60 * 1000;
/** What the console reads of the remote backup besides its settings. */
const COMPUTED: ReadonlySet<string> = new Set([
  "key_present",
  "password_present",
  "next_run_at",
  "last_send",
]);

/** The console's backup: one at a time, built in the background, its archive kept until downloaded, cancelled, replaced or expired. */
interface Tache {
  readonly id: string;
  readonly scope: BackupScope;
  state: "running" | "done" | "error" | "cancelled";
  step: BackupStep | null;
  account: string | null;
  files: number;
  bytes: number;
  readonly started_at: number;
  finished_at: number | null;
  archive: { chemin: string; nom: string; taille: number } | null;
  error: string | null;
  readonly arret: AbortController;
  expiration: ReturnType<typeof setTimeout> | null;
}

function vueTache(t: Tache | null): Dict | null {
  if (t === null) return null;
  return {
    id: t.id,
    scope: t.scope,
    state: t.state,
    cancelling: t.state === "running" && t.arret.signal.aborted,
    step: t.step,
    account: t.account,
    files: t.files,
    bytes: t.bytes,
    started_at: t.started_at,
    finished_at: t.finished_at,
    filename: t.archive?.nom ?? null,
    size: t.archive?.taille ?? null,
    incomplete: t.archive !== null && backupIncomplete(t.archive.nom),
    error: t.error,
  };
}

function oublierArchive(t: Tache): void {
  if (t.expiration) clearTimeout(t.expiration);
  t.expiration = null;
  if (t.archive) rmSync(t.archive.chemin, { force: true });
  t.archive = null;
}

interface DependancesSauvegarde {
  readonly base: Base;
  readonly journal?: Journal;
  /** Environment read again at each restore (`APP_MAX_RESTORE_MB`). */
  readonly env?: NodeJS.ProcessEnv;
  /** Folders of the instance (tests); default: those of the configuration. */
  readonly dossiers?: () => RestoreFolders;
}

const route = routesOf(["admin"], "admin");

/** The restore form: an uploaded archive and an optional scope text. */
const RESTORE_FORM = z.object({
  file: z.object({ chemin: z.string(), taille: z.number() }),
  scope: z.string().optional(),
});

/** A form field as the restore form reads it: an empty text counts as absent. */
const formField = (v: ValeurFormulaire | undefined): ValeurFormulaire | undefined =>
  v === "" ? undefined : v;

export function creerFamilleSauvegarde(dep: DependancesSauvegarde): Famille {
  const env = (): NodeJS.ProcessEnv => dep.env ?? process.env;
  const journal = dep.journal;

  let tache: Tache | null = null;

  /** Builds the archive of `t` in the background; the job records its progress, then its archive or its failure. */
  const construire = async (t: Tache): Promise<void> => {
    try {
      const { file: chemin, name: nom } = await makeBackupZip(dep.base, t.scope, {
        ...(journal ? { journal } : {}),
        signal: t.arret.signal,
        onProgress: (p) => {
          t.step = p.step;
          t.account = p.account;
          t.files = p.files;
          t.bytes = p.bytes;
        },
      });
      t.archive = { chemin, nom, taille: statSync(chemin).size };
      if (t.arret.signal.aborted || tache !== t) {
        oublierArchive(t);
        t.state = "cancelled";
      } else {
        t.state = "done";
        t.expiration = setTimeout(() => oublierArchive(t), GARDE_ARCHIVE_MS);
        t.expiration.unref();
      }
    } catch (e) {
      if (t.arret.signal.aborted) t.state = "cancelled";
      else {
        t.state = "error";
        if (e instanceof BackupTimestampError) {
          journal?.warn(`[backup] date out of range in the console's backup: ${e.message}`);
          t.error = "The backup cannot be made: a file has a date out of range.";
        } else {
          journal?.error({ err: e }, "[backup] the console's backup failed");
          t.error = `The backup cannot be made: ${errorText(e)}`;
        }
      }
    } finally {
      t.finished_at = Date.now() / 1000;
    }
  };

  /** Starts the console's backup; a second one while one runs is refused. */
  const demarrer = (req: FastifyRequest): Dict => {
    const { scope } = parseBody(req, schemaCorpsTacheSauvegarde);
    if (!isBackupScope(scope)) throw new HttpError(400, "invalid scope");
    if (tache?.state === "running")
      throw new HttpError(
        409,
        tache.arret.signal.aborted
          ? "The canceled backup is stopping: start again in a moment."
          : "A backup is already running: wait for its end or cancel it.",
      );
    if (tache) oublierArchive(tache);
    const t: Tache = {
      id: randomUUID(),
      scope,
      state: "running",
      step: null,
      account: null,
      files: 0,
      bytes: 0,
      started_at: Date.now() / 1000,
      finished_at: null,
      archive: null,
      error: null,
      arret: new AbortController(),
      expiration: null,
    };
    tache = t;
    auditerRequete(req, "admin.backup.start", { scope });
    void construire(t);
    return { ok: true, job: vueTache(t) };
  };

  const lireTache = (_req: FastifyRequest, rep: FastifyReply): Dict => {
    void rep.headers({ "cache-control": "no-cache" });
    return { job: vueTache(tache) };
  };

  /** Stops the running build, or drops the archive waiting for its download. */
  const annuler = (req: FastifyRequest): Dict => {
    const t = tache;
    if (t?.state === "running") t.arret.abort();
    else if (t) {
      oublierArchive(t);
      tache = null;
    }
    auditerRequete(req, "admin.backup.cancel", { scope: t?.scope ?? null });
    return { ok: true };
  };

  /** The built archive, served whole then removed. */
  const telecharger = async (req: FastifyRequest, rep: FastifyReply): Promise<FastifyReply> => {
    exigerLectureConsole(req);
    const t = tache;
    if (t?.state !== "done" || t.archive === null)
      throw new HttpError(404, "No archive ready: start the backup again.");
    const { chemin, nom } = t.archive;
    const r = await send(req.raw, encodeURIComponent(basename(chemin)), {
      root: dirname(chemin),
      index: false,
      dotfiles: "allow",
      cacheControl: false,
      contentType: false,
    });
    if (r.type === "error" && r.statusCode >= 500) throw r.metadata.error;
    if (r.type !== "file" && r.statusCode !== 412 && r.statusCode !== 416) throw new HttpError(404);
    if (r.statusCode === 200)
      rep.raw.once("finish", () => {
        if (tache !== t) return;
        oublierArchive(t);
        tache = null;
      });
    const entetes: Record<string, string> = { ...(r.headers as Record<string, string>) };
    if (r.statusCode !== 304 && r.statusCode !== 416) entetes["content-type"] = "application/zip";
    entetes["content-disposition"] = `attachment; filename="${nom}"`;
    auditerRequete(req, "admin.backup.download", { scope: t.scope });
    if (backupIncomplete(nom)) entetes["x-backup-incomplete"] = "1";
    return rep.code(r.statusCode).headers(entetes).send(r.stream);
  };

  /** Form fields `file` and `scope` (default "full"); file limited by `APP_MAX_RESTORE_MB`, an unreadable archive is refused. */
  const restaurer = async (req: FastifyRequest, rep: FastifyReply): Promise<FastifyReply> => {
    const max = (envInt(env(), "APP_MAX_RESTORE_MB") ?? 500) * MO;
    const formulaire = await lireFormulaire(req, { limiteFichier: Math.max(0, max) + 1 });
    const { file, scope } = parseInput("body", RESTORE_FORM, {
      file: formField(formulaire.get("file")),
      scope: formField(formulaire.get("scope")),
    });
    const portee = scope ?? "full";
    if (!isBackupScope(portee)) throw new HttpError(400, "invalid scope");
    if (file.taille > max) throw new HttpError(413, `File too large (cap: ${Math.floor(max / MO)} MB).`);
    if (file.taille === 0) throw new HttpError(400, "Empty file");
    let resultat;
    try {
      resultat = await restoreFromZip(
        file.chemin,
        portee,
        (dep.dossiers ?? instanceFolders)(),
        dep.base,
        journal,
      );
    } catch (e) {
      auditerRequete(req, "admin.restore.failed", {
        size: file.taille,
        error: (e instanceof Error ? e.message : String(e)).slice(0, 200),
      });
      if (e instanceof ErreurZip && e.type === "BadZipFile") throw new HttpError(400, "Invalid ZIP file");
      throw e;
    }
    auditerRequete(req, "admin.restore", { size: file.taille });
    return rep.send({
      ok: true,
      scope: portee,
      restored: resultat.restored.length,
      errors: resultat.errors,
      restart_required: resultat.restored.some((r) => r.startsWith("db/") || r.startsWith("user_db/")),
      sessions_closed: resultat.dbReplaced,
    });
  };

  const lireConfig = (_req: FastifyRequest, rep: FastifyReply): Dict => {
    void rep.headers({ "cache-control": "no-cache" });
    return getRemoteConfig();
  };

  const enregistrerConfig = async (req: FastifyRequest): Promise<Dict> => {
    const corps = parseBody(req, schemaCorpsSauvegardeDistante);
    const [ok, err] = validateRemoteConfig(normalizeRemoteConfig(corps));
    if (!ok && corps.enabled === true) throw new HttpError(400, err);
    const before = getRemoteConfig();
    const config = await saveRemoteConfig(corps);
    const written = (read: Dict): Dict => ({
      backup: { remote: Object.fromEntries(Object.entries(read).filter(([k]) => !COMPUTED.has(k))) },
    });
    auditerRequete(req, "admin.backup.remote.update", { ...diffConfig(written(before), written(config)) });
    return { ok: true, config };
  };

  const cle = async (req: FastifyRequest, rep: FastifyReply): Promise<FastifyReply> => {
    const texte = parseBody(req, schemaCorpsCleSauvegarde).key;
    if (!texte.includes("PRIVATE KEY"))
      throw new HttpError(400, "Invalid private key (PEM/OpenSSH format expected)");
    const chemin = storeSshKey(texte);
    auditerRequete(req, "admin.backup.remote.key", {});
    return rep.send({ ok: true, fingerprint: await keyFingerprint(chemin) });
  };

  const motDePasse = (req: FastifyRequest, rep: FastifyReply): FastifyReply => {
    const mdp = parseBody(req, schemaCorpsMotDePasseSauvegarde).password;
    if (mdp.length > 1024) throw new HttpError(400, "Invalid password");
    let present: boolean;
    try {
      present = storeRsyncPassword(mdp);
    } catch (e) {
      if (e instanceof BackupSecretError) throw new HttpError(400, e.message);
      throw e;
    }
    auditerRequete(req, "admin.backup.remote.password", {});
    return rep.send({ ok: true, password_present: present });
  };

  const tester = async (req: FastifyRequest): Promise<Dict> => {
    const { password, ...form } = parseBody(req, schemaCorpsEssaiSauvegarde) ?? {};
    const tried = Object.keys(form).length ? form : undefined;
    const res = await runTest(tried, password);
    auditerRequete(req, "admin.backup.remote.test", {
      ok: res["ok"] === true,
      ...(tried ? { host: tried.host ?? "" } : {}),
    });
    return res;
  };

  const envoyer = async (req: FastifyRequest): Promise<Dict> => {
    const corps = parseBody(req, schemaCorpsEnvoiSauvegarde.optional()) ?? {};
    const res: Dict = await runSend(dep.base, corps.scope, journal ? { journal } : {});
    auditerRequete(req, "admin.backup.remote.send", { ok: res["ok"] === true });
    return res;
  };

  return {
    nom: "admin-sauvegarde",
    routes: [
      route("POST", "/api/admin/backup/job", demarrer),
      route("GET", "/api/admin/backup/job", lireTache),
      route("POST", "/api/admin/backup/job/cancel", annuler),
      route("GET", "/api/admin/backup/job/archive", telecharger),
      route("POST", "/api/admin/restore", restaurer),
      route("GET", "/api/admin/backup/remote", lireConfig),
      route("POST", "/api/admin/backup/remote", enregistrerConfig),
      route("POST", "/api/admin/backup/remote/key", cle),
      route("POST", "/api/admin/backup/remote/password", motDePasse),
      route("POST", "/api/admin/backup/remote/test", tester),
      route("POST", "/api/admin/backup/remote/send", envoyer),
    ],
  };
}

export const module: CoreModule = {
  name: "admin-backup",
  routes: (ctx) =>
    creerFamilleSauvegarde({ base: ctx.base, journal: ctx.journal.child({ domaine: "admin" }) }),
};
