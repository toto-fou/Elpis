// SPDX-License-Identifier: MIT
/** apps/toolhost/src/sandbox/instantanes.ts — instantanés du `/work` d'un compte (sandbox/routes_snapshots.py) : archive produite et extraite par l'agent du conteneur, progression en NDJSON, rétention, marqueur de restauration interrompue. */
import { randomBytes, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  createReadStream,
  fstatSync,
  lstatSync,
  mkdirSync,
  opendirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import type { FileHandle } from "node:fs/promises";
import { open } from "node:fs/promises";

import { agentFor, erreurAgent, estErreurAgent, PANNES_AGENT } from "@elpis/sandbox";
import type { ArchiveAgent, ErreurAgent } from "@elpis/sandbox";
import {
  arrondiPy,
  decoderUtf8,
  estAlnumPy,
  estDict,
  FlottantPy,
  HttpError,
  journalDe,
  messageErreurOs,
  pyJsonDumps,
  pyJsonLoads,
  pyJsonLoadsOctets,
  strPy,
  warnThrottled,
  safeSlice,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config, configFile, envInt, pyJoin, realpathPy } from "@elpis/config";
import { entrees, ouvrirFlux, py } from "@elpis/http";
import { usernameFor } from "@elpis/security";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";

import type { DefinitionRoute } from "../app";
import { reponseJson } from "../socle";
import { uidDe } from "./routes-me";
import { redactedCause, warnUnlessAbsent } from "../redacted-cause";
import { isJsonParseError } from "../json-error";
import {
  archiveCountsSchema,
  archiveProgressSchema,
  creationEventSchema,
  extractionReportSchema,
  readSnapshotCounts,
  readSnapshotMeta,
  SNAP_ID_RE,
} from "./snapshot-schema";
import type { SnapshotMeta } from "./snapshot-schema";

const NAME_MAX_LEN = 80;
const MAX_ENTREES = 500_000;
const RESTORE_MARKER_NAME = ".elpis_restore_incomplete";
const ENTETES_FLUX = {
  "content-type": "application/x-ndjson; charset=utf-8",
  "x-accel-buffering": "no",
  "cache-control": "no-cache",
  connection: "keep-alive",
  "content-encoding": "identity",
};

/** Comptes ayant une création ou une restauration en cours (verrou du process par compte). */
const occupes = new Set<number>();
/** `invalidate_sandbox_usage` (jauge de quota des routes de fichiers) : branché par la composition. */
let invaliderUsage: (uid: number) => void = () => undefined;

export function installerInvalidationUsage(f: ((uid: number) => void) | null): void {
  invaliderUsage = f ?? (() => undefined);
}

/** `SNAPSHOT_MAX_MEMBER_MB` (1024) et `SNAPSHOT_MAX_TOTAL_GB` (8), en octets. */
function plafonds(): { membre: number; total: number } {
  return {
    membre: (envInt(process.env, "SNAPSHOT_MAX_MEMBER_MB") ?? 1024) * 1024 * 1024,
    total: (envInt(process.env, "SNAPSHOT_MAX_TOTAL_GB") ?? 8) * 1024 * 1024 * 1024,
  };
}

/** `_safe_username` : nom du compte réduit aux alphanumériques Unicode, `-` et `_` (≠ safe_sandbox_name). */
export function nomDossierInstantanes(brut: string, uid: number): string {
  return (
    Array.from(brut)
      .filter((c) => estAlnumPy(c) || c === "-" || c === "_")
      .join("") || `user_${uid}`
  );
}

/** Refus de l'utilisateur quand le dossier des instantanés n'est pas celui attendu ; le détail va au journal. */
const INSTANTANES_INDISPONIBLES = "Instantanés indisponibles. Demandez à votre administrateur.";

/** Vrai dossier ouvert sans suivre de lien ; un lien ou autre chose : 403, détail au journal. */
function exigerDossier(chemin: string): void {
  let fd: number;
  try {
    fd = openSync(chemin, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  } catch (e) {
    journalDe("sandbox").warn(`[snapshots] ${chemin} refusé : ${messageErreurOs(e, chemin)}`);
    throw new HttpError(403, INSTANTANES_INDISPONIBLES);
  }
  closeSync(fd);
}

/** Descripteur d'un fichier ordinaire ouvert sans suivre de lien ; absent : ENOENT, lien ou autre entrée : erreur levée. */
function ouvrirFichier(chemin: string): number {
  const fd = openSync(chemin, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  if (!fstatSync(fd).isFile()) {
    closeSync(fd);
    throw Object.assign(new Error(`${chemin} : pas un fichier ordinaire`), { code: "EINVAL" });
  }
  return fd;
}

/** Contenu d'un fichier ordinaire lu sans suivre de lien (voir `ouvrirFichier`). */
function lireFichier(chemin: string): Buffer {
  const fd = ouvrirFichier(chemin);
  try {
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** Vrai si `chemin` est un fichier ordinaire, sans suivre de lien. */
function estFichier(chemin: string): boolean {
  try {
    return lstatSync(chemin).isFile();
  } catch (e) {
    warnUnlessAbsent("snapshots: checking a snapshot file", e);
    return false;
  }
}

/** Fichier écrit à neuf : entrée en place retirée (un lien l'est sans être suivi), puis créée en exclusif (0600). */
function ecrireNeuf(chemin: string, texte: string): void {
  try {
    unlinkSync(chemin);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  writeFileSync(chemin, texte, { encoding: "utf-8", flag: "wx", mode: 0o600 });
}

/** `<SANDBOX_DIR>/_snapshots`, créé à la demande, jamais un lien. */
function racineInstantanes(): string {
  const racine = pyJoin(realpathPy(config.SANDBOX_DIR), "_snapshots");
  mkdirSync(racine, { recursive: true });
  exigerDossier(racine);
  return racine;
}

/** `_user_snap_dir` : dossier du compte sous `_snapshots` (un seul composant), créé à la demande ; lien à sa place : 403. */
async function dossierCompte(uid: number): Promise<string> {
  const p = pyJoin(racineInstantanes(), nomDossierInstantanes(await usernameFor(uid), uid));
  try {
    mkdirSync(p);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
  exigerDossier(p);
  return p;
}

function exigerId(snapId: string): void {
  if (!SNAP_ID_RE.test(snapId)) throw new HttpError(400, "Invalid snapshot id");
}

/** `_read_meta` : objet JSON relu comme `json.loads`, `null` si absent ou illisible (UTF-8 invalide : levée). */
function lireMeta(chemin: string): unknown {
  let octets: Buffer;
  try {
    octets = lireFichier(chemin);
  } catch (e) {
    warnUnlessAbsent("snapshots: reading snapshot metadata", e);
    return null;
  }
  const texte = decoderUtf8(octets);
  try {
    return pyJsonLoads(texte, { mode: "natif" });
  } catch (e) {
    if (!isJsonParseError(e)) throw e;
    warnThrottled("snapshots: a metadata file is not JSON", redactedCause(e));
    return null;
  }
}

/** Readable snapshots whose archive exists, newest first; a metadata file that does not read is left out of the list, so retention never prunes it. */
async function listEntries(uid: number): Promise<SnapshotMeta[]> {
  const dossier = await dossierCompte(uid);
  const out: SnapshotMeta[] = [];
  const d = opendirSync(dossier);
  try {
    for (let e = d.readSync(); e !== null; e = d.readSync()) {
      if (!e.name.endsWith(".json")) continue;
      const raw = lireMeta(pyJoin(dossier, e.name));
      if (raw === null) continue;
      const entry = readSnapshotMeta(raw);
      if (entry === null || !estFichier(pyJoin(dossier, `${entry.id}.tar.gz`))) continue;
      out.push(entry);
    }
  } finally {
    d.closeSync();
  }
  return out.sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0));
}

/** Snapshots kept per account: `app.sandbox_max_snapshots`, read live, between 1 and 50. */
function maxInstantanes(): number {
  return Math.max(1, Math.min(50, configFile().app.sandbox_max_snapshots));
}

/** `_prune_old_snapshots` : les plus anciennes au-delà de la rétention supprimées, au mieux. */
async function elaguer(uid: number): Promise<number> {
  const garder = maxInstantanes();
  const dossier = await dossierCompte(uid);
  let n = 0;
  for (const { id } of (await listEntries(uid)).slice(garder)) {
    try {
      for (const f of [`${id}.tar.gz`, `${id}.json`])
        if (estFichier(pyJoin(dossier, f))) unlinkSync(pyJoin(dossier, f));
      n += 1;
    } catch (e) {
      warnThrottled("snapshots: pruning an old snapshot", redactedCause(e));
    }
  }
  return n;
}

/** Une ligne NDJSON : `json.dumps(ensure_ascii=False, separators=(",", ":"))` + `\n`. */
function ev(charge: Dict): string {
  return pyJsonDumps(charge, { ensureAscii: false, separators: [",", ":"] }) + "\n";
}

/** `_message_agent` : refus ou panne de l'agent en message pour l'utilisateur. */
function messageAgent(e: ErreurAgent, quoi: string): string {
  const mo = 1024 * 1024;
  const { membre, total } = plafonds();
  if (e.code === "too_large") {
    const limite = e.data["limit"];
    if (limite === "member")
      return `Archive refusée : un fichier dépasse le cap par membre (${Math.floor(membre / mo)} Mo ; SNAPSHOT_MAX_MEMBER_MB pour ajuster)`;
    if (limite === "total")
      return `Archive refusée : taille décompressée totale au-delà du cap (${Math.floor(total / mo)} Mo ; SNAPSHOT_MAX_TOTAL_GB pour ajuster)`;
    if (limite === "count") return `Archive refusée : plus de ${MAX_ENTREES} entrées`;
    return `Sandbox trop volumineuse pour une snapshot (plus de ${Math.floor(total / mo)} Mo ou ${MAX_ENTREES} entrées ; SNAPSHOT_MAX_TOTAL_GB pour ajuster)`;
  }
  if (e.code === "bad_archive") return `Archive invalide : ${e.message}`;
  if (e.code === "timeout") return `Erreur ${quoi} : délai dépassé`;
  if (PANNES_AGENT.includes(e.code)) return "Environnement sandbox indisponible — réessayez dans un instant.";
  return `Erreur ${quoi} : ${e.code}${e.message ? " — " + e.message : ""}`;
}

/** `time.strftime("Snapshot %d/%m/%Y %H:%M")`, heure locale. */
function nomParDefaut(): string {
  const d = new Date();
  const z = (n: number): string => String(n).padStart(2, "0");
  return `Snapshot ${z(d.getDate())}/${z(d.getMonth() + 1)}/${d.getFullYear()} ${z(d.getHours())}:${z(d.getMinutes())}`;
}

/** `str(e)` d'une panne inattendue. */
function texte(e: unknown): string {
  if (e instanceof HttpError) return `${e.statusCode}: ${strPy(e.detail)}`;
  if (typeof (e as { syscall?: unknown } | null)?.syscall === "string")
    return messageErreurOs(e, String((e as { path?: unknown }).path ?? ""));
  return e instanceof Error ? e.message : String(e);
}

/** `_create_snapshot_stream` : `preparing`, `start`, `progress`…, `done` (ou `error`) ; l'archive n'apparaît qu'entière. */
async function* fluxCreation(uid: number, nom: string): AsyncGenerator<string> {
  yield ev({ event: "preparing", phase: "snapshot" });
  if (occupes.has(uid)) {
    yield ev({ event: "error", message: "Une opération est déjà en cours sur la sandbox" });
    return;
  }
  occupes.add(uid);
  let provisoire: string | null = null;
  let fichier: FileHandle | null = null;
  let flux: ArchiveAgent | null = null;
  try {
    const snapId = randomUUID().replaceAll("-", "");
    const dossier = await dossierCompte(uid);
    const final = pyJoin(dossier, `${snapId}.tar.gz`);
    provisoire = pyJoin(dossier, `${snapId}.${randomBytes(6).toString("hex").slice(0, 8)}.tar.gz.tmp`);
    fichier = await open(provisoire, "wx", 0o600);
    const debut = Date.now() / 1000;
    const { total } = plafonds();
    flux = await (
      await agentFor(uid)
    ).archive([""], {
      format: "tgz",
      dirs: true,
      maxBytes: total,
      maxFiles: MAX_ENTREES,
      deadlineS: 240,
    });
    const plan = readFrame(archiveCountsSchema, flux.debut, "archive plan");
    const totalFichiers = plan.files;
    const totalOctets = plan.bytes;
    yield ev({ event: "start", phase: "snapshot", total_files: totalFichiers, total_bytes: totalOctets });
    for await (const x of flux) {
      if (Buffer.isBuffer(x)) {
        await fichier.write(x);
        continue;
      }
      const step = readFrame(archiveProgressSchema, x, "archive progress");
      const faits = step.files;
      const octets = step.bytes;
      const pct =
        totalOctets > 0
          ? (octets / totalOctets) * 100
          : totalFichiers > 0
            ? (faits / totalFichiers) * 100
            : 100;
      yield ev({
        event: "progress",
        phase: "snapshot",
        files_done: faits,
        total_files: totalFichiers,
        bytes_done: octets,
        total_bytes: totalOctets,
        pct: new FlottantPy(arrondiPy(Math.min(pct, 100), 1)),
        current_file: step.current,
      });
    }
    const endReport = readFrame(archiveCountsSchema, flux.fin ?? {}, "archive report");
    await flux.fermer();
    flux = null;
    await fichier.close();
    fichier = null;
    const meta: Dict = {
      id: snapId,
      name: safeSlice(nom.trim(), 0, NAME_MAX_LEN) || nomParDefaut(),
      ts: Math.trunc(Date.now() / 1000),
      duration_sec: new FlottantPy(arrondiPy(Date.now() / 1000 - debut, 2)),
      file_count: endReport.files,
      src_bytes: endReport.bytes,
      archive_bytes: lstatSync(provisoire).size,
    };
    renameSync(provisoire, final);
    provisoire = null;
    ecrireNeuf(pyJoin(dossier, `${snapId}.json`), pyJsonDumps(meta, { ensureAscii: false, indent: 2 }));
    const elaguees = await elaguer(uid);
    if (elaguees) meta["pruned"] = elaguees;
    yield ev({ event: "done", phase: "snapshot", snapshot: meta });
  } catch (e) {
    yield ev({
      event: "error",
      message: estErreurAgent(e) ? messageAgent(e, "snapshot") : `Erreur snapshot : ${texte(e)}`,
    });
  } finally {
    await flux
      ?.fermer()
      .catch((e: unknown) => warnThrottled("snapshots: closing the archive stream", redactedCause(e)));
    await fichier
      ?.close()
      .catch((e: unknown) => warnThrottled("snapshots: closing the archive file", redactedCause(e)));
    if (provisoire !== null) {
      try {
        unlinkSync(provisoire);
      } catch (e) {
        warnUnlessAbsent("snapshots: removing the temporary archive", e);
      }
    }
    occupes.delete(uid);
  }
}

/** `creer_snapshot` : instantané par le même chemin que le bouton (verrou compris) ; métadonnées, ou Error avec le message de l'échec. */
export async function creerSnapshot(uid: number, nom: string): Promise<Dict> {
  let meta: Dict | null = null;
  let erreur = "instantané interrompu";
  for await (const ligne of fluxCreation(uid, nom)) {
    const evt = creationEventSchema.parse(pyJsonLoads(ligne, { mode: "natif" }));
    if (evt.event === "done" && "snapshot" in evt) meta = evt.snapshot;
    else if (evt.event === "error" && "message" in evt && evt.message) erreur = evt.message;
  }
  if (!meta) throw new Error(erreur);
  return meta;
}

function leverMarqueur(dossier: string): void {
  try {
    unlinkSync(pyJoin(dossier, RESTORE_MARKER_NAME));
  } catch (e) {
    warnUnlessAbsent("snapshots: clearing the restore marker", e);
  }
}

/** `_restaurer` : extraction par l'agent (/work remplacé une fois l'archive entière extraite et bornée) ; marqueur levé à la réponse. */
async function restaurer(
  uid: number,
  dossier: string,
  archive: { fd: number; taille: number },
  envoye: { n: number },
): Promise<Dict> {
  const flux = createReadStream("", { fd: archive.fd, highWaterMark: 1 << 20 });
  let res: Dict;
  try {
    const { membre, total } = plafonds();
    res = await (
      await agentFor(uid)
    ).extract(
      "",
      { flux, taille: archive.taille },
      {
        maxBytes: total,
        maxFile: membre,
        maxMembers: MAX_ENTREES,
        onSent: (n) => {
          envoye.n += n;
        },
      },
    );
  } catch (e) {
    if (estErreurAgent(e) && e.status) leverMarqueur(dossier);
    throw e;
  } finally {
    flux.destroy();
    try {
      invaliderUsage(uid);
    } catch (e) {
      warnThrottled("snapshots: invalidating the usage gauge", redactedCause(e));
    }
  }
  leverMarqueur(dossier);
  return res;
}

/** `_restore_snapshot_stream` : `preparing`, `start`, `phase`, `progress`…, `done` ; un client parti n'interrompt pas la restauration. */
async function* fluxRestauration(uid: number, snapId: string): AsyncGenerator<string> {
  yield ev({ event: "preparing", phase: "restore" });
  if (occupes.has(uid)) {
    yield ev({ event: "error", message: "Une opération est déjà en cours sur la sandbox" });
    return;
  }
  occupes.add(uid);
  let tache: Promise<Dict> | null = null;
  try {
    exigerId(snapId);
    const dossier = await dossierCompte(uid);
    const chemin = pyJoin(dossier, `${snapId}.tar.gz`);
    if (!estFichier(chemin)) {
      yield ev({ event: "error", message: "Snapshot introuvable" });
      return;
    }
    const snapshotCounts = readSnapshotCounts(lireMeta(pyJoin(dossier, `${snapId}.json`)));
    const taille = Math.max(1, lstatSync(chemin).size);
    yield ev({
      event: "start",
      phase: "restore",
      total_files: snapshotCounts.files,
      total_bytes: snapshotCounts.bytes,
    });
    try {
      ecrireNeuf(
        pyJoin(dossier, RESTORE_MARKER_NAME),
        pyJsonDumps({ snap_id: snapId, ts: new FlottantPy(Date.now() / 1000) }),
      );
    } catch (e) {
      warnThrottled("snapshots: writing the restore marker", redactedCause(e));
    }
    yield ev({ event: "phase", phase: "extract" });
    let archive: { fd: number; taille: number };
    try {
      const fd = ouvrirFichier(chemin);
      archive = { fd, taille: fstatSync(fd).size };
    } catch (e) {
      warnUnlessAbsent("snapshots: opening the snapshot archive", e);
      leverMarqueur(dossier);
      yield ev({ event: "error", message: "Snapshot introuvable" });
      return;
    }
    const envoye = { n: 0 };
    let fini = false;
    tache = restaurer(uid, dossier, archive, envoye);
    tache.then(
      () => (fini = true),
      () => (fini = true),
    );
    while (!fini) {
      await Promise.race([
        // the failure itself is rethrown by `await tache` below
        tache.catch((e: unknown) =>
          journalDe("sandbox").debug(
            `snapshots: restore ended with ${e instanceof Error ? e.name : "an error"}`,
          ),
        ),
        new Promise((r) => setTimeout(r, 250)),
      ]);
      yield ev({
        event: "progress",
        phase: "extract",
        pct: new FlottantPy(arrondiPy(Math.min(99, (envoye.n * 100) / taille), 1)),
      });
    }
    const res = await tache;
    const restoreReport = readFrame(extractionReportSchema, res, "extraction report");
    yield ev({
      event: "done",
      phase: "restore",
      files_restored: restoreReport.files,
      bytes_restored: restoreReport.bytes,
      conflicts: restoreReport.conflicts,
      conflict_paths: restoreReport.conflict_paths.slice(0, 50).map((x) => safeSlice(x, 0, 512)),
    });
  } catch (e) {
    yield ev({
      event: "error",
      message: estErreurAgent(e) ? messageAgent(e, "restore") : `Erreur restore : ${texte(e)}`,
    });
  } finally {
    const en = tache;
    if (en === null) occupes.delete(uid);
    else
      void en.then(
        () => occupes.delete(uid),
        () => occupes.delete(uid),
      );
  }
}

/** A frame of the agent read by `schema`; one that does not fit is refused as an invalid agent response. */
function readFrame<T>(schema: z.ZodType<T>, trame: unknown, quoi: string): T {
  const r = schema.safeParse(trame);
  if (r.success) return r.data;
  throw erreurAgent("bad_response", `${quoi} frame does not fit`);
}

/** Réponse NDJSON écrite à la main ; le générateur est refermé (ses `finally` joués) si le client part. */
async function diffuser(
  reponse: FastifyReply,
  generateur: AsyncGenerator<string>,
  arret: AbortSignal | undefined,
): Promise<void> {
  const sortie = ouvrirFlux(reponse, ENTETES_FLUX, arret);
  try {
    for await (const ligne of generateur) {
      if (sortie.signal.aborted) break;
      await sortie.ecrire(ligne);
    }
  } finally {
    await generateur.return(undefined);
    sortie.fermer();
  }
}

function idChemin(requete: FastifyRequest): string {
  return entrees(requete, { path: { snap_id: py.str() } }).path.snap_id;
}

export function routesInstantanes(arret?: AbortSignal): DefinitionRoute[] {
  const route = (
    methode: "GET" | "POST" | "DELETE",
    chemin: string,
    traiter: (q: FastifyRequest, r: FastifyReply) => Promise<unknown>,
  ): DefinitionRoute => ({ methode, chemin, processus: ["toolhost"], acces: "enveloppe", traiter });
  return [
    route("POST", "/api/sandbox/snapshots/create", async (q, r) => {
      let nom = "";
      try {
        const corps = pyJsonLoadsOctets(q.corpsBrut);
        if (estDict(corps) && typeof corps["name"] === "string") nom = corps["name"];
      } catch (e) {
        // a missing or malformed body keeps the default name
        if (!isJsonParseError(e)) throw e;
      }
      await diffuser(r, fluxCreation(uidDe(q), nom), arret);
    }),
    route("GET", "/api/sandbox/snapshots", async (q, r) => {
      const uid = uidDe(q);
      const items = (await listEntries(uid)).map((m) => m.meta);
      const marqueur = pyJoin(await dossierCompte(uid), RESTORE_MARKER_NAME);
      let incomplet: unknown;
      try {
        incomplet = pyJsonLoads(decoderUtf8(lireFichier(marqueur)));
      } catch (e) {
        incomplet = (e as { code?: unknown }).code === "ENOENT" ? null : {};
      }
      return reponseJson(r.header("cache-control", "no-cache"), {
        items,
        max: maxInstantanes(),
        last_restore_incomplete: incomplet,
      });
    }),
    route("POST", "/api/sandbox/snapshots/:snap_id/restore", async (q, r) => {
      const uid = uidDe(q);
      const snapId = idChemin(q);
      exigerId(snapId);
      await diffuser(r, fluxRestauration(uid, snapId), arret);
    }),
    route("DELETE", "/api/sandbox/snapshots/restore-marker", async (q, r) => {
      const chemin = pyJoin(await dossierCompte(uidDe(q)), RESTORE_MARKER_NAME);
      try {
        unlinkSync(chemin);
      } catch (e) {
        if ((e as { code?: unknown }).code !== "ENOENT")
          throw new HttpError(500, `Impossible d'effacer le marqueur : ${messageErreurOs(e, chemin)}`);
      }
      return reponseJson(r, { ok: true });
    }),
    route("DELETE", "/api/sandbox/snapshots/:snap_id", async (q, r) => {
      const uid = uidDe(q);
      const snapId = idChemin(q);
      exigerId(snapId);
      const dossier = await dossierCompte(uid);
      const fichiers = [pyJoin(dossier, `${snapId}.tar.gz`), pyJoin(dossier, `${snapId}.json`)];
      if (!fichiers.some((f) => estFichier(f))) throw new HttpError(404, "Snapshot not found");
      let erreur: string | null = null;
      for (const f of fichiers) {
        try {
          if (estFichier(f)) unlinkSync(f);
        } catch (e) {
          erreur = messageErreurOs(e, f);
        }
      }
      if (erreur !== null) throw new HttpError(500, `Delete error: ${erreur}`);
      return reponseJson(r, { ok: true, id: snapId });
    }),
  ];
}
