// SPDX-License-Identifier: MIT
/** apps/core/src/ops/zip-disque.ts — .zip archives on disk: writing (small members in one call, large ones streamed with their local header rewritten, stored when they do not compress, zip64) and member-by-member reading. */
import { open } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { crc32, createDeflateRaw, deflateRawSync } from "node:zlib";

import {
  archiveEnd,
  bestEffort,
  centralHeader,
  dataPosition,
  dosDateTime,
  ErreurZip,
  findDirectory,
  localHeader,
  localNameLength,
  memberContent,
  membresDuRepertoire,
  zip64End,
  zip64Extra,
} from "@elpis/common";
import type { DateHeureZip, MembreZip, WrittenMember } from "@elpis/common";

export const ZIP64_LIMIT = 2 ** 31 - 1;
const ZIP_FILECOUNT_LIMIT = 2 ** 16 - 1;
const ZIP64_VERSION = 45;
const DEFAULT_VERSION = 20;
/** Value of a 32-bit field whose real value is in the zip64 extra field. */
const IN_ZIP64 = 0xffffffff;
const QUEUE_MAX = 65535 + 22 + 20 + 56;
const STOCKE = 0;
const DEFLATE = 8;
/** Members up to this size are read whole and compressed in one call: no zlib stream per small file. */
const MEMBRE_PETIT = 1 << 20;
/** Head of a larger member deflated once to tell whether it compresses at all. */
const ECHANTILLON = 64 * 1024;
/** A sample that deflate does not shrink below this ratio is stored as is (images, archives, models). */
const RATIO_STOCKE = 0.95;
/** Deflate output chunk: fewer, larger writes than zlib's 16 KiB default. */
const MORCEAU_SORTIE = 256 * 1024;
/** Appends are gathered up to this size before one write: small members cost no write each. */
const TAMPON_ECRITURE = 1 << 20;

/** Deflate at level 1 of the head of `b` does not shrink it enough: the member is stored as is. */
function incompressible(b: Buffer): boolean {
  const echantillon = b.subarray(0, ECHANTILLON);
  return deflateRawSync(echantillon, { level: 1 }).length >= echantillon.length * RATIO_STOCKE;
}

/** `ZipInfo` à écrire : nom (coupé au premier NUL), date bornée par l'appelant, attributs (`st_mode << 16`), commentaire. */
interface InfoZip {
  nom: string;
  dateHeure: DateHeureZip;
  attributsExternes?: number;
  /** `force_zip64` (`zf.open(…, force_zip64=…)`) ; sinon zip64 dès que la taille annoncée × 1,05 dépasse la limite. */
  forceZip64?: boolean;
  tailleAnnoncee?: number;
}

interface Ecrit extends WrittenMember {
  /** `ZipInfo.extract_version` relevé par `FileHeader(zip64)` : 45 dès que l'en-tête local est en zip64. */
  version: number;
  commentaire: Buffer;
}

/** `ZipInfo.FileHeader(zip64)` : en-tête local, extra zip64 (tailles) quand il est demandé. */
function enTeteLocal(e: Ecrit, zip64: boolean): Buffer {
  if (!zip64) return localHeader(e, e.version);
  const sizes = zip64Extra([e.taille, e.tailleCompressee]);
  return localHeader({ ...e, taille: IN_ZIP64, tailleCompressee: IN_ZIP64 }, e.version, sizes);
}

interface OptionsEcrivain {
  /** Checked before each chunk of a member: an abort stops the archive. */
  readonly signal?: AbortSignal;
  /** Called after each chunk taken in (`octetsLus`, `noms`). */
  readonly progres?: () => void;
}

/** `zipfile.ZipFile(chemin, "w", ZIP_DEFLATED)` sur un fichier : membres écrits à la suite, appends regroupés, répertoire central à la fermeture. */
export class EcrivainZip {
  private readonly fichier: FileHandle;
  /** First failed write: the archive has a hole, so every later write and the close fail with it. */
  private casse: Error | null = null;
  private position = 0;
  /** Appended bytes not yet written; they start at `position - attente`. */
  private enAttente: Buffer[] = [];
  private attente = 0;
  private readonly ecrits: Ecrit[] = [];
  readonly noms: string[] = [];
  /** Source bytes taken in so far, the member being written included. */
  octetsLus = 0;
  private readonly signal: AbortSignal | undefined;
  private readonly progres: (() => void) | undefined;

  private constructor(fichier: FileHandle, options: OptionsEcrivain) {
    this.fichier = fichier;
    this.signal = options.signal;
    this.progres = options.progres;
  }

  /** Fichier existant (créé 0600 par l'appelant), tronqué. */
  static async ouvrir(chemin: string, options: OptionsEcrivain = {}): Promise<EcrivainZip> {
    const f = await open(chemin, "r+");
    await f.truncate(0);
    return new EcrivainZip(f, options);
  }

  /** A failed write is not an unreadable source file: it becomes a non-system error the backup does not skip. */
  private async ecrireA(octets: Buffer, position: number): Promise<void> {
    if (this.casse) throw this.casse;
    try {
      let fait = 0;
      while (fait < octets.length) {
        const { bytesWritten } = await this.fichier.write(
          octets,
          fait,
          octets.length - fait,
          position + fait,
        );
        fait += bytesWritten;
      }
    } catch (e) {
      this.casse = new Error(`archive write failed: ${e instanceof Error ? e.message : String(e)}`, {
        cause: e,
      });
      throw this.casse;
    }
  }

  /** Pending appends written in one call. */
  private async vider(): Promise<void> {
    if (this.attente === 0) return;
    const octets =
      this.enAttente.length === 1
        ? (this.enAttente[0] as Buffer)
        : Buffer.concat(this.enAttente, this.attente);
    const position = this.position - this.attente;
    this.enAttente = [];
    this.attente = 0;
    await this.ecrireA(octets, position);
  }

  /** Append at the end (gathered while small), or rewrite at `position` after the pending appends are out. */
  private async ecrire(octets: Buffer, position = this.position): Promise<void> {
    if (this.casse) throw this.casse;
    if (position !== this.position) {
      await this.vider();
      await this.ecrireA(octets, position);
      return;
    }
    this.enAttente.push(octets);
    this.attente += octets.length;
    this.position += octets.length;
    if (this.attente >= TAMPON_ECRITURE) await this.vider();
  }

  /** One member: a small one compressed in one call and written once, a larger one streamed (deflated, or stored when its head does not compress) with its header rewritten; a failing source leaves its partial member closed, then the error is thrown. */
  async ajouterFlux(
    info: InfoZip,
    source: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  ): Promise<number> {
    const nomTexte = ((i) => (i >= 0 ? info.nom.slice(0, i) : info.nom))(info.nom.indexOf("\0"));
    const date = dosDateTime(info.dateHeure);
    if (info.dateHeure[0] > 2107) throw new Error("'H' format requires 0 <= number <= 65535");
    const ascii = /^\p{ASCII}*$/u.test(nomTexte);
    const zip64 = (info.forceZip64 ?? false) || (info.tailleAnnoncee ?? 0) * 1.05 > ZIP64_LIMIT;
    const e: Ecrit = {
      version: zip64 ? ZIP64_VERSION : DEFAULT_VERSION,
      methode: DEFLATE,
      // Own memory, never a slice of Buffer's shared pool: kept until the central directory, a slice would keep its whole pool slab.
      nom: Buffer.alloc(Buffer.byteLength(nomTexte, "utf8"), nomTexte, "utf8"),
      drapeaux: ascii ? 0 : 0x800,
      ...date,
      crc: 0,
      tailleCompressee: 0,
      taille: 0,
      decalage: this.position,
      attributsExternes: (info.attributsExternes ?? 0) || 0o600 << 16,
      commentaire: Buffer.alloc(0),
    };
    const it = (async function* () {
      yield* source;
    })();
    const suivant = async (): Promise<Buffer | null> => {
      this.signal?.throwIfAborted();
      const r = await it.next();
      if (r.done) return null;
      this.octetsLus += r.value.byteLength;
      this.progres?.();
      return Buffer.from(r.value.buffer, r.value.byteOffset, r.value.byteLength);
    };
    const tete: Buffer[] = [];
    let lu = 0;
    let fini = false;
    let echec: unknown = null;
    try {
      while (lu <= MEMBRE_PETIT) {
        const b = await suivant();
        if (b === null) {
          fini = true;
          break;
        }
        tete.push(b);
        lu += b.length;
      }
    } catch (x) {
      echec = x;
      fini = true;
    }
    const debut = tete.length === 1 ? (tete[0] as Buffer) : Buffer.concat(tete, lu);
    if (fini) {
      e.crc = crc32(debut) >>> 0;
      e.taille = lu;
      const comprime = lu > ECHANTILLON && incompressible(debut) ? debut : deflateRawSync(debut);
      const donnees = comprime.length < debut.length ? comprime : debut;
      e.methode = donnees === debut ? STOCKE : DEFLATE;
      e.tailleCompressee = donnees.length;
      await this.ecrire(enTeteLocal(e, zip64));
      await this.ecrire(donnees);
    } else {
      if (incompressible(debut)) e.methode = STOCKE;
      await this.ecrire(enTeteLocal(e, zip64));
      const debutDonnees = this.position;
      const compter = (b: Buffer): void => {
        e.crc = crc32(b, e.crc) >>> 0;
        e.taille += b.length;
      };
      if (e.methode === STOCKE) {
        compter(debut);
        await this.ecrire(debut);
        try {
          for (let b = await suivant(); b !== null; b = await suivant()) {
            compter(b);
            await this.ecrire(b);
          }
        } catch (x) {
          echec = x;
        }
      } else {
        const deflate = createDeflateRaw({ chunkSize: MORCEAU_SORTIE });
        const sortie: Buffer[] = [];
        deflate.on("data", (b: Buffer) => sortie.push(b));
        const vider = async (): Promise<void> => {
          if (sortie.length) await this.ecrire(Buffer.concat(sortie.splice(0)));
        };
        const pousser = async (b: Buffer): Promise<void> => {
          compter(b);
          if (!deflate.write(b)) await new Promise((r) => deflate.once("drain", r));
          await vider();
        };
        try {
          await pousser(debut);
          for (let b = await suivant(); b !== null; b = await suivant()) await pousser(b);
        } catch (x) {
          echec = x;
        }
        await new Promise<void>((ok, ko) => {
          deflate.once("end", ok);
          deflate.once("error", ko);
          deflate.end();
        });
        await vider();
      }
      e.tailleCompressee = this.position - debutDonnees;
      if (!zip64) {
        if (e.taille > ZIP64_LIMIT) throw new Error("File size too large, try using force_zip64");
        if (e.tailleCompressee > ZIP64_LIMIT)
          throw new Error("Compressed size too large, try using force_zip64");
      }
      await this.ecrire(enTeteLocal(e, zip64), e.decalage);
    }
    this.ecrits.push(e);
    this.noms.push(nomTexte);
    if (echec !== null)
      throw echec instanceof Error ? echec : new Error("source stream failed", { cause: echec });
    return e.taille;
  }

  /** `zf.writestr(nom, texte)` : date courante, droits 0600. */
  async ecrireTexte(nom: string, texte: string, dateHeure: DateHeureZip): Promise<void> {
    const octets = Buffer.from(texte, "utf8");
    await this.ajouterFlux({ nom, dateHeure, tailleAnnoncee: octets.length }, [octets]);
  }

  /** Commentaire du dernier membre écrit (`zf.filelist[-1].comment`). */
  commenterDernier(commentaire: string): void {
    const e = this.ecrits.at(-1);
    if (e) e.commentaire = Buffer.from(commentaire, "utf8");
  }

  /** `_write_end_record` : répertoire central (extra zip64 au besoin), fin d'archive zip64 puis classique ; une écriture déjà manquée fait échouer la fermeture. */
  async fermer(): Promise<void> {
    try {
      if (this.casse) throw this.casse;
      const debut = this.position;
      for (const e of this.ecrits) {
        const beyond: number[] = [];
        const header = { ...e };
        if (e.taille > ZIP64_LIMIT || e.tailleCompressee > ZIP64_LIMIT) {
          beyond.push(e.taille, e.tailleCompressee);
          header.taille = IN_ZIP64;
          header.tailleCompressee = IN_ZIP64;
        }
        if (e.decalage > ZIP64_LIMIT) {
          beyond.push(e.decalage);
          header.decalage = IN_ZIP64;
        }
        const version = beyond.length ? ZIP64_VERSION : e.version;
        await this.ecrire(centralHeader(header, version, zip64Extra(beyond), e.commentaire));
      }
      const fin = this.position;
      let [nombre, taille, decalage] = [this.ecrits.length, fin - debut, debut];
      if (nombre > ZIP_FILECOUNT_LIMIT || decalage > ZIP64_LIMIT || taille > ZIP64_LIMIT) {
        await this.ecrire(zip64End(nombre, taille, decalage, fin));
        [nombre, taille, decalage] = [
          Math.min(nombre, 0xffff),
          Math.min(taille, 0xffffffff),
          Math.min(decalage, 0xffffffff),
        ];
      }
      await this.ecrire(archiveEnd(nombre, taille, decalage));
      await this.vider();
    } finally {
      await this.fichier.close();
    }
  }

  /** Abandon sans fin d'archive (l'appelant supprime le fichier). */
  async abandonner(): Promise<void> {
    await bestEffort("[backup] close abandoned archive", () => this.fichier.close());
  }
}

async function lirePosition(f: FileHandle, position: number, longueur: number): Promise<Buffer> {
  const b = Buffer.alloc(Math.max(0, longueur));
  let lu = 0;
  while (lu < b.length) {
    const { bytesRead } = await f.read(b, lu, b.length - lu, position + lu);
    if (bytesRead === 0) break;
    lu += bytesRead;
  }
  return b.subarray(0, lu);
}

/** `zipfile.ZipFile(chemin)` en lecture : répertoire central lu une fois, membres lus à la demande (en-tête local, chevauchement, CRC). */
export class LecteurZip {
  readonly membres: MembreZip[];
  private readonly fichier: FileHandle;
  private readonly parNom = new Map<string, MembreZip>();

  private constructor(fichier: FileHandle, membres: MembreZip[]) {
    this.fichier = fichier;
    this.membres = membres;
    for (const m of membres) this.parNom.set(m.nom, m);
  }

  /** `namelist()`. */
  noms(): string[] {
    return this.membres.map((m) => m.nom);
  }

  /** `zf.read(nom)` : le dernier membre de ce nom, comme `NameToInfo`. */
  async lireNom(nom: string): Promise<Buffer> {
    const m = this.parNom.get(nom);
    if (m === undefined)
      throw new ErreurZip("KeyError", `There is no item named ${JSON.stringify(nom)} in the archive`);
    return this.lire(m);
  }

  static async ouvrir(chemin: string): Promise<LecteurZip> {
    const f = await open(chemin, "r");
    try {
      const taille = (await f.stat()).size;
      const debutQueue = Math.max(0, taille - QUEUE_MAX);
      const queue = await lirePosition(f, debutQueue, taille - debutQueue);
      const directory = findDirectory(queue, debutQueue);
      const membres = membresDuRepertoire(await lirePosition(f, directory.start, directory.size), directory);
      return new LecteurZip(f, membres);
    } catch (e) {
      await f.close();
      throw e;
    }
  }

  /** `ZipFile.read(info)`. */
  async lire(m: MembreZip): Promise<Buffer> {
    const head = await lirePosition(this.fichier, m.decalage, 30);
    const name = await lirePosition(this.fichier, m.decalage + 30, localNameLength(m, head));
    const position = dataPosition(m, head, name);
    return memberContent(m, await lirePosition(this.fichier, position, m.tailleCompressee));
  }

  async fermer(): Promise<void> {
    await this.fichier.close();
  }
}
