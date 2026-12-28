// SPDX-License-Identifier: MIT
/** packages/common/src/zip.ts — .zip archives: reading (central directory, zip64, cp437 or UTF-8 names, CRC) and deflate writing. */
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";

/** Bytes 0x80 to 0xFF of the cp437 codec (0x00 to 0x7F = ASCII). */
const CP437_HAUT =
  "ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»" +
  "░▒▓│┤╡╢╖╕╣║╗╝╜╛┐" +
  "└┴┬├─┼╞╟╚╔╩╦╠═╬╧" +
  "╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀" +
  "αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0";
const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_FIN = 0x06054b50;
const SIG_FIN64 = 0x06064b50;
const SIG_LOCALISATEUR64 = 0x07064b50;
const OCTETS_SIG_FIN = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const VERSION_MAX_EXTRACTION = 63;
const NOMS_COMPRESSION: Readonly<Record<number, string>> = {
  1: "shrink",
  2: "reduce",
  3: "reduce",
  4: "reduce",
  5: "reduce",
  6: "implode",
  7: "tokenize",
  9: "deflate64",
  10: "implode",
  18: "terse",
  19: "lz77",
  97: "wavpack",
  98: "ppmd",
};

type TypeErreurZip =
  "BadZipFile" | "NotImplementedError" | "RuntimeError" | "UnicodeDecodeError" | "EOFError" | "KeyError";

/** Zip error; `type` = error class name. */
export class ErreurZip extends Error {
  readonly type: TypeErreurZip;

  constructor(type: TypeErreurZip, message: string) {
    super(message);
    this.name = type;
    this.type = type;
  }
}

export type DateHeureZip = [number, number, number, number, number, number];

/** `ZipInfo` lu du répertoire central. */
export interface MembreZip {
  /** `filename` : coupé au premier NUL, ou nom Unicode de l'extra 0x7075. */
  nom: string;
  /** `orig_filename`, comparé au nom de l'en-tête local. */
  nomOrigine: string;
  versionCreation: number;
  systemeCreation: number;
  versionExtraction: number;
  drapeaux: number;
  methode: number;
  dateHeure: DateHeureZip;
  crc: number;
  tailleCompressee: number;
  taille: number;
  attributsExternes: number;
  decalage: number;
  finDecalage: number;
}

function decoderNom(octets: Uint8Array, utf8: boolean): string {
  if (!utf8) {
    let s = "";
    for (const o of octets) s += o < 0x80 ? String.fromCharCode(o) : CP437_HAUT.charAt(o - 0x80);
    return s;
  }
  try {
    return UTF8_STRICT.decode(octets);
  } catch {
    throw new ErreurZip("UnicodeDecodeError", "file name is not valid UTF-8");
  }
}

function assainir(nom: string): string {
  const i = nom.indexOf("\0");
  return i >= 0 ? nom.slice(0, i) : nom;
}

/** `_EndRecData` : enregistrement de fin (sans ou avec commentaire), complété par celui de zip64. */
function finArchive(
  o: Buffer,
): { taille: number; decalage: number; position: number; zip64: boolean } | null {
  const n = o.length;
  if (n < 22) return null;
  let position: number;
  if (o.readUInt32LE(n - 22) === SIG_FIN && o.readUInt16LE(n - 2) === 0) position = n - 22;
  else {
    position = o.lastIndexOf(OCTETS_SIG_FIN);
    if (position < Math.max(n - 65535 - 22, 0) || position + 22 > n) return null;
  }
  const fin = {
    taille: o.readUInt32LE(position + 12),
    decalage: o.readUInt32LE(position + 16),
    position,
    zip64: false,
  };
  const localisateur = position - 20;
  if (localisateur < 0 || o.readUInt32LE(localisateur) !== SIG_LOCALISATEUR64) return fin;
  if (o.readUInt32LE(localisateur + 4) !== 0 || o.readUInt32LE(localisateur + 16) > 1)
    throw new ErreurZip("BadZipFile", "zipfiles that span multiple disks are not supported");
  const r = localisateur - 56;
  if (r < 0 || o.readUInt32LE(r) !== SIG_FIN64) return fin;
  return {
    taille: Number(o.readBigUInt64LE(r + 40)),
    decalage: Number(o.readBigUInt64LE(r + 48)),
    position,
    zip64: true,
  };
}

/** `_decodeExtra` : tailles et décalage zip64, nom Unicode (0x7075) au CRC du nom brut. */
function decoderExtra(m: MembreZip, extra: Buffer, crcNom: number): void {
  let reste = extra;
  while (reste.length >= 4) {
    const type = reste.readUInt16LE(0);
    const longueur = reste.readUInt16LE(2);
    if (longueur + 4 > reste.length)
      throw new ErreurZip(
        "BadZipFile",
        `Corrupt extra field ${type.toString(16).padStart(4, "0")} (size=${longueur})`,
      );
    let d = reste.subarray(4, longueur + 4);
    if (type === 0x0001) {
      const lire8 = (champ: string): number => {
        if (d.length < 8) throw new ErreurZip("BadZipFile", `Corrupt zip64 extra field. ${champ} not found.`);
        const v = Number(d.readBigUInt64LE(0));
        d = d.subarray(8);
        return v;
      };
      if (m.taille === 0xffffffff) m.taille = lire8("File size");
      if (m.tailleCompressee === 0xffffffff) m.tailleCompressee = lire8("Compress size");
      if (m.decalage === 0xffffffff) m.decalage = lire8("Header offset");
    } else if (type === 0x7075) {
      if (d.length < 5) throw new ErreurZip("BadZipFile", "Corrupt unicode path extra field (0x7075)");
      if (d[0] === 1 && d.readUInt32LE(1) === crcNom) {
        let nom: string;
        try {
          nom = UTF8_STRICT.decode(d.subarray(5));
        } catch {
          throw new ErreurZip("BadZipFile", "Corrupt unicode path extra field (0x7075): invalid utf-8 bytes");
        }
        if (nom) m.nom = assainir(nom);
      }
    }
    reste = reste.subarray(longueur + 4);
  }
}

/** Central directory of an archive, from its tail that starts at `base`: its start, its size, and the shift due to a prefix put before the archive. */
export function findDirectory(tail: Buffer, base = 0): { start: number; size: number; shift: number } {
  const end = finArchive(tail);
  if (end === null) throw new ErreurZip("BadZipFile", "File is not a zip file");
  const shift = base + end.position - end.taille - end.decalage - (end.zip64 ? 56 + 20 : 0);
  const start = end.decalage + shift;
  if (start < 0) throw new ErreurZip("BadZipFile", "Bad offset for central directory");
  return { start, size: end.taille, shift };
}

/** Membres du répertoire central (`_RealGetContents`) ; décalages corrigés d'un préfixe concaténé à l'archive, fin de chacun au début du suivant. */
export function membresDuRepertoire(
  donnees: Buffer,
  { start, size, shift }: ReturnType<typeof findDirectory>,
): MembreZip[] {
  const membres: MembreZip[] = [];
  for (let c = 0; c < size;) {
    if (c + 46 > donnees.length) throw new ErreurZip("BadZipFile", "Truncated central directory");
    if (donnees.readUInt32LE(c) !== SIG_CENTRAL)
      throw new ErreurZip("BadZipFile", "Bad magic number for central directory");
    const [ln, lx, lc] = [
      donnees.readUInt16LE(c + 28),
      donnees.readUInt16LE(c + 30),
      donnees.readUInt16LE(c + 32),
    ];
    const brut = donnees.subarray(c + 46, c + 46 + ln);
    const drapeaux = donnees.readUInt16LE(c + 8);
    const nom = decoderNom(brut, (drapeaux & 0x800) !== 0);
    const [t, d] = [donnees.readUInt16LE(c + 12), donnees.readUInt16LE(c + 14)];
    const m: MembreZip = {
      nom: assainir(nom),
      nomOrigine: nom,
      versionCreation: donnees[c + 4] ?? 0,
      systemeCreation: donnees[c + 5] ?? 0,
      versionExtraction: donnees[c + 6] ?? 0,
      drapeaux,
      methode: donnees.readUInt16LE(c + 10),
      dateHeure: [(d >> 9) + 1980, (d >> 5) & 0xf, d & 0x1f, t >> 11, (t >> 5) & 0x3f, (t & 0x1f) * 2],
      crc: donnees.readUInt32LE(c + 16),
      tailleCompressee: donnees.readUInt32LE(c + 20),
      taille: donnees.readUInt32LE(c + 24),
      attributsExternes: donnees.readUInt32LE(c + 38),
      decalage: donnees.readUInt32LE(c + 42),
      finDecalage: 0,
    };
    if (m.versionExtraction > VERSION_MAX_EXTRACTION)
      throw new ErreurZip("NotImplementedError", `zip file version ${(m.versionExtraction / 10).toFixed(1)}`);
    decoderExtra(m, donnees.subarray(c + 46 + ln, c + 46 + ln + lx), crc32(brut) >>> 0);
    m.decalage += shift;
    membres.push(m);
    c += 46 + ln + lx + lc;
  }
  let finDecalage = start;
  for (const m of membres.toSorted((a, b) => a.decalage - b.decalage).reverse()) {
    m.finDecalage = finDecalage;
    finDecalage = m.decalage;
  }
  return membres;
}

/** Length of the name after the 30 bytes of a local header; a header cut short or of another kind is refused. */
export function localNameLength(m: MembreZip, head: Buffer): number {
  if (m.decalage < 0 || head.length < 30) throw new ErreurZip("BadZipFile", "Truncated file header");
  if (head.readUInt32LE(0) !== SIG_LOCAL)
    throw new ErreurZip("BadZipFile", "Bad magic number for file header");
  return head.readUInt16LE(26);
}

/** Position of the data of a member, its local header (30 bytes, then the name) checked against the central directory. */
export function dataPosition(m: MembreZip, head: Buffer, name: Buffer): number {
  if (m.drapeaux & 0x20) throw new ErreurZip("NotImplementedError", "compressed patched data (flag bit 5)");
  if (m.drapeaux & 0x40) throw new ErreurZip("NotImplementedError", "strong encryption (flag bit 6)");
  const listed = JSON.stringify(m.nomOrigine);
  if (decoderNom(name, (head.readUInt16LE(6) & 0x800) !== 0) !== m.nomOrigine)
    throw new ErreurZip("BadZipFile", `File name in directory ${listed} and header differ.`);
  const position = m.decalage + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
  if (position + m.tailleCompressee > m.finDecalage && m.finDecalage !== m.decalage)
    throw new ErreurZip("BadZipFile", `Overlapped entries: ${listed} (possible zip bomb)`);
  if (m.drapeaux & 0x1)
    throw new ErreurZip(
      "RuntimeError",
      `File ${JSON.stringify(m.nom)} is encrypted, password required for extraction`,
    );
  if (m.methode === 0 || m.methode === 8) return position;
  const label = NOMS_COMPRESSION[m.methode];
  throw new ErreurZip(
    "NotImplementedError",
    m.methode === 12 || m.methode === 14
      ? `compression type ${m.methode} not supported by this port`
      : label === undefined
        ? "That compression method is not supported"
        : `compression type ${m.methode} (${label})`,
  );
}

/** Content of a member from its bytes in the archive: inflated within its announced size, its CRC checked. */
export function memberContent(m: MembreZip, packed: Buffer): Buffer {
  if (packed.length < m.tailleCompressee) throw new ErreurZip("EOFError", "");
  const refusal = `Bad CRC-32 for file ${JSON.stringify(m.nom)}`;
  let content = packed;
  if (m.methode === 8) {
    try {
      content = inflateRawSync(packed, { maxOutputLength: Math.max(1, m.taille) });
    } catch (e) {
      throw new ErreurZip("BadZipFile", `${refusal} (${(e as Error).message})`);
    }
  }
  content = content.subarray(0, m.taille);
  if (crc32(content) >>> 0 !== m.crc) throw new ErreurZip("BadZipFile", refusal);
  return Buffer.from(content);
}

/** `zipfile.ZipFile(BytesIO(octets))` en lecture. */
export class ArchiveZip {
  readonly membres: MembreZip[];
  private readonly octets: Buffer;

  constructor(octets: Uint8Array) {
    const o = Buffer.from(octets.buffer, octets.byteOffset, octets.byteLength);
    this.octets = o;
    const directory = findDirectory(o);
    this.membres = membresDuRepertoire(
      o.subarray(directory.start, directory.start + directory.size),
      directory,
    );
  }

  /** Bytes of a member in the archive, its local header checked; fewer than announced when the archive is cut short. */
  packed(m: MembreZip): Buffer {
    const nameStart = m.decalage + 30;
    const head = this.octets.subarray(m.decalage, nameStart);
    const name = this.octets.subarray(nameStart, nameStart + localNameLength(m, head));
    const position = dataPosition(m, head, name);
    return this.octets.subarray(position, position + m.tailleCompressee);
  }

  /** `ZipFile.read(info)` : en-tête local vérifié, données décompressées, CRC contrôlé. */
  lire(m: MembreZip): Buffer {
    return memberContent(m, this.packed(m));
  }
}

/** Date locale d'un mtime en millisecondes, comme `time.localtime(st_mtime)[:6]`. */
export function dateHeureLocale(mtimeMs: number): DateHeureZip {
  const d = new Date(Math.floor(mtimeMs / 1000) * 1000);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()];
}

/** Fichier à écrire : nom, contenu, date, attributs (`st_mode << 16` ou `0o600 << 16`), `stocke` pour `ZIP_STORED`, `compresse` si déjà calculé. */
export interface EntreeZipEcrite {
  nom: string;
  donnees: Uint8Array;
  dateHeure: DateHeureZip;
  attributsExternes: number;
  stocke?: boolean;
  compresse?: Uint8Array;
}

/** A written member, as its two headers describe it. */
export interface WrittenMember extends Pick<
  MembreZip,
  "drapeaux" | "methode" | "crc" | "tailleCompressee" | "taille" | "decalage" | "attributsExternes"
> {
  nom: Buffer;
  dosHeure: number;
  dosDate: number;
}

export function dosDateTime(date: DateHeureZip): Pick<WrittenMember, "dosHeure" | "dosDate"> {
  const [an, mois, jour, heure, minute, seconde] = date;
  if (an < 1980) throw new Error("ZIP does not support timestamps before 1980");
  return {
    dosHeure: (heure << 11) | (minute << 5) | Math.floor(seconde / 2),
    dosDate: ((an - 1980) << 9) | (mois << 5) | jour,
  };
}

/** Unsigned little-endian integers, each on as many bytes as its digit in `sizes`. */
function pack(sizes: string, ...values: number[]): Buffer {
  const out = Buffer.alloc(80);
  let at = 0;
  values.forEach((value, i) => {
    const size = Number(sizes[i]);
    if (size === 8) out.writeBigUInt64LE(BigInt(value), at);
    else out.writeUIntLE(value, at, size);
    at += size;
  });
  return out.subarray(0, at);
}

const EMPTY: Buffer = Buffer.alloc(0);
const SHARED_SIZES = "2222244422";

/** What both headers of a member hold, from the version to extract with to the length of the extra field. */
const shared = (e: WrittenMember, version: number, extra: Buffer): number[] => [
  version,
  e.drapeaux,
  e.methode,
  e.dosHeure,
  e.dosDate,
  e.crc,
  e.tailleCompressee,
  e.taille,
  e.nom.length,
  extra.length,
];

export function localHeader(e: WrittenMember, version = 20, extra = EMPTY): Buffer {
  const fields = pack(`4${SHARED_SIZES}`, SIG_LOCAL, ...shared(e, version, extra));
  return Buffer.concat([fields, e.nom, extra]);
}

/** Central directory header, of a file made under Unix. */
export function centralHeader(e: WrittenMember, version = 20, extra = EMPTY, comment = EMPTY): Buffer {
  const end = [comment.length, 0, 0, e.attributsExternes >>> 0, e.decalage];
  const madeBy = (3 << 8) | version;
  const fields = pack(`42${SHARED_SIZES}22244`, SIG_CENTRAL, madeBy, ...shared(e, version, extra), ...end);
  return Buffer.concat([fields, e.nom, extra, comment]);
}

/** Zip64 extra field: the sizes and the offset that 32 bits do not hold. */
export function zip64Extra(values: readonly number[]): Buffer {
  return values.length ? pack("22888", 1, 8 * values.length, ...values) : EMPTY;
}

/** End of a zip64 archive whose central directory stops at `end`: its record, then the locator of that record. */
export function zip64End(count: number, size: number, offset: number, end: number): Buffer {
  const record = [SIG_FIN64, 44, 45, 45, 0, 0, count, count, size, offset];
  return pack("48224488884484", ...record, SIG_LOCALISATEUR64, 0, end, 1);
}

export function archiveEnd(count: number, size: number, offset: number): Buffer {
  return pack("42222442", SIG_FIN, 0, 0, count, count, size, offset, 0);
}

/** Deflate zip headers (version 20, Unix system, UTF-8 if non ASCII). */
export function ecrireZip(entrees: readonly EntreeZipEcrite[]): Buffer {
  const morceaux: Uint8Array[] = [];
  const central: Buffer[] = [];
  let decalage = 0;
  for (const e of entrees) {
    const date = dosDateTime(e.dateHeure);
    const compresse = e.stocke ? e.donnees : (e.compresse ?? deflateRawSync(e.donnees));
    if (compresse.length > 0xffffffff || e.donnees.length > 0xffffffff || decalage > 0xffffffff)
      throw new ErreurZip("NotImplementedError", "zip64 not supported by this port");
    const m: WrittenMember = {
      nom: Buffer.from(e.nom, "utf8"),
      drapeaux: /^\p{ASCII}*$/u.test(e.nom) ? 0 : 0x800,
      methode: e.stocke ? 0 : 8,
      ...date,
      crc: crc32(e.donnees) >>> 0,
      tailleCompressee: compresse.length,
      taille: e.donnees.length,
      decalage,
      attributsExternes: e.attributsExternes,
    };
    morceaux.push(localHeader(m), compresse);
    central.push(centralHeader(m));
    decalage += 30 + m.nom.length + compresse.length;
  }
  const repertoire = Buffer.concat(central);
  if (entrees.length > 0xffff || decalage > 0xffffffff)
    throw new ErreurZip("NotImplementedError", "zip64 not supported by this port");
  return Buffer.concat([...morceaux, repertoire, archiveEnd(entrees.length, repertoire.length, decalage)]);
}
