// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/archive.ts — classeur ou document OOXML ouvert comme `zipfile.ZipFile` : membres lus en flux (`ZipExtFile`), taille plafonnée, CRC contrôlé à la fin. */
import { Readable } from "node:stream";
import { constants, crc32, createInflateRaw } from "node:zlib";

import { ArchiveZip, ErreurZip } from "@elpis/common";
import type { MembreZip } from "@elpis/common";

const BLOC = 1 << 16;

/** Flux d'un membre : `lire(n)` comme `ZipExtFile.read` (n octets sauf à la fin, -1 : tout). */
export class FluxMembre {
  private file: Buffer[] = [];
  private disponible = 0;
  private fini = false;
  private crc = 0;
  private erreurCrc: ErreurZip | null = null;
  private reste: number;
  private readonly source: AsyncIterator<Buffer>;
  private readonly membre: MembreZip;

  constructor(source: AsyncIterator<Buffer>, membre: MembreZip) {
    this.source = source;
    this.membre = membre;
    this.reste = membre.taille;
  }

  private async remplir(): Promise<boolean> {
    if (this.fini) return false;
    const r = await this.source.next();
    let morceau = r.done ? Buffer.alloc(0) : r.value;
    if (morceau.length > this.reste) morceau = morceau.subarray(0, this.reste);
    this.reste -= morceau.length;
    if (morceau.length) {
      this.crc = crc32(morceau, this.crc);
      this.file.push(morceau);
      this.disponible += morceau.length;
    }
    if (r.done || this.reste <= 0) {
      this.fini = true;
      await this.source.return?.();
      if (this.crc >>> 0 !== this.membre.crc)
        this.erreurCrc = new ErreurZip(
          "BadZipFile",
          `Bad CRC-32 for file ${JSON.stringify(this.membre.nom)}`,
        );
    }
    return morceau.length > 0 || !this.fini;
  }

  /** Le CRC faux lève à la lecture qui prend les derniers octets (comme `_update_crc`). */
  async lire(n = -1): Promise<Buffer> {
    while (n < 0 || this.disponible < n) if (!(await this.remplir()) && this.fini) break;
    const tout = this.file.length === 1 ? (this.file[0] as Buffer) : Buffer.concat(this.file);
    const pris = n < 0 ? tout : tout.subarray(0, n);
    const garde = tout.subarray(pris.length);
    this.file = garde.length ? [garde] : [];
    this.disponible = garde.length;
    if (this.fini && !garde.length && this.erreurCrc) {
      const e = this.erreurCrc;
      this.erreurCrc = null;
      throw e;
    }
    return pris;
  }

  async fermer(): Promise<void> {
    if (!this.fini) {
      this.fini = true;
      await this.source.return?.();
    }
  }
}

/** Archive lue en mémoire (le fichier du cache, plafonné par `max_bytes`). */
export class ArchiveOffice {
  readonly zip: ArchiveZip;

  constructor(octets: Buffer) {
    this.zip = new ArchiveZip(octets);
  }

  /** `getinfo(nom)` : le dernier membre de ce nom, `undefined` (KeyError) sinon. */
  info(nom: string): MembreZip | undefined {
    return this.zip.membres.findLast((m) => m.nom === nom);
  }

  /** `zf.open(info)` : contrôles de l'en-tête local, puis flux décompressé. */
  ouvrirMembre(m: MembreZip): FluxMembre {
    const compresse = this.zip.packed(m);
    const morceaux = function* (): Generator<Buffer> {
      for (let i = 0; i < compresse.length; i += BLOC) yield compresse.subarray(i, i + BLOC);
    };
    const flux =
      m.methode === 0
        ? Readable.from(morceaux(), { objectMode: false })
        : Readable.from(morceaux(), { objectMode: false }).pipe(
            createInflateRaw({ finishFlush: constants.Z_SYNC_FLUSH, chunkSize: BLOC }),
          );
    return new FluxMembre(flux[Symbol.asyncIterator]() as AsyncIterator<Buffer>, m);
  }

  /** Membre entier (`zf.read`), CRC compris. */
  async lireMembre(m: MembreZip): Promise<Buffer> {
    return this.ouvrirMembre(m).lire(-1);
  }
}
