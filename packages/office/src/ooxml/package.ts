// SPDX-License-Identifier: MIT
/** packages/office/src/ooxml/package.ts — an Office file as its parts, content types and relationships: opened within limits, changed part by part, written back with every untouched part byte for byte. */
import { posix } from "node:path";
import { promisify } from "node:util";
import { constants, deflateRaw } from "node:zlib";

import { ArchiveZip, ecrireZip, ErreurZip } from "@elpis/common";

import { OfficeError } from "../input/error";
import { childElements, parseXml, x, xmlText } from "./xml";
import type { XmlElement } from "./xml";

const PARTS_MAX = 5_000;
const EXPANDED_MAX = 200 * 1024 * 1024;
/** A large entry that shrinks more than this is refused as a decompression bomb. */
const RATIO_MAX = 200;
const CONTENT_TYPES = "[Content_Types].xml";
const RELATIONS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
const PACKAGE_RELATIONS = "http://schemas.openxmlformats.org/package/2006/relationships";
/** Relationship kinds whose address is not the usual one. */
const RELATION_TYPES: Readonly<Record<string, string>> = {
  "core-properties": `${PACKAGE_RELATIONS}/metadata/core-properties`,
};
const RELATIONS_TYPE = "application/vnd.openxmlformats-package.relationships+xml";
const MEDIA_TYPES: Readonly<Record<string, string>> = {
  png: "image/png",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
const PLAIN = "application/vnd.openxmlformats-officedocument.";
/** What the main part of a file is, and what it is once the file is a plain one. */
const PLAIN_TYPES: readonly (readonly [RegExp, string])[] = [
  [/wordprocessingml|ms-word/u, `${PLAIN}wordprocessingml.document.main+xml`],
  [/presentationml|ms-powerpoint/u, `${PLAIN}presentationml.presentation.main+xml`],
  [/spreadsheetml|ms-excel/u, `${PLAIN}spreadsheetml.sheet.main+xml`],
];
/** Kinds of links that lead to macros, and to the menus and keys that call them. */
const MACROS = /^(?:vbaProject|keyMapCustomizations|attachedToolbars)$/u;
/** Same date in every entry: the same content always gives the same file. */
const ENTRY_DATE: [number, number, number, number, number, number] = [1980, 1, 1, 0, 0, 0];

interface Relationship {
  id: string;
  /** Last segment of the relationship type: `styles`, `image`, `slideLayout`… */
  kind: string;
  type: string;
  /** Part name, or the address itself when external. */
  target: string;
  external: boolean;
}

const folderOf = (part: string): string => part.slice(0, part.lastIndexOf("/") + 1);
const relationsPart = (of: string): string => `${folderOf(of)}_rels/${of.slice(folderOf(of).length)}.rels`;

const extensionOf = (part: string): string => part.slice(part.lastIndexOf(".") + 1).toLowerCase();

/** The part a relationship target leads to, seen from the folder of its part. */
const resolve = (folder: string, target: string): string =>
  posix.resolve("/", target.startsWith("/") ? "" : folder, `./${target}`).slice(1);

/** A relationship as its part writes it, seen from the folder of the part it starts from. */
const relationElement = (folder: string, { id, type, target, external }: Relationship): XmlElement =>
  x("Relationship", {
    Id: id,
    Type: type,
    Target:
      external || target.startsWith("#")
        ? target
        : posix.relative(`/${folder}`, `/${target}`).replaceAll(" ", "%20"),
    TargetMode: external ? "External" : null,
  });

function decode(bytes: Uint8Array): string {
  const encoding =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? "utf-16le"
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? "utf-16be"
        : "utf-8";
  return new TextDecoder(encoding).decode(bytes);
}

/** What two spellings of a part name have in common: they differ by their case or their "%20" alone. */
const spelling = (name: string): string =>
  name
    .replace(/(?:%[0-9a-f]{2})+/giu, (bytes) => Buffer.from(bytes.replaceAll("%", ""), "hex").toString())
    .toLowerCase();

const refuse = (why: string, code = "bad_file"): OfficeError =>
  new OfficeError(`not a readable Office file: ${why}`, {
    code,
    fix: "check the file: it may be damaged, password-protected, or of another type than its extension says",
  });

type ZipEntry = ArchiveZip["membres"][number];
const compress = promisify(deflateRaw);
/** A larger part is compressed in pieces of this size, several at once. */
const PIECE = 1024 * 1024;

async function compressed(bytes: Uint8Array): Promise<Uint8Array> {
  const count = Math.ceil(bytes.length / PIECE);
  const pieces = Array.from({ length: count }, (_, i) =>
    compress(bytes.subarray(i * PIECE, (i + 1) * PIECE), {
      finishFlush: i < count - 1 ? constants.Z_SYNC_FLUSH : constants.Z_FINISH,
    }),
  );
  return Buffer.concat(await Promise.all(pieces));
}

/** Kinds of links a part names by their identifier, where it uses them. */
const NAMED_LINKS = new Set(
  "image hyperlink chart chartEx oleObject package audio video media aFChunk control header footer".split(
    " ",
  ),
);

export class OfficePackage {
  /** The file it was opened from, with the parts that were not read yet. */
  private source: { archive: ArchiveZip; file: Buffer; entries: Map<string, ZipEntry> } | null = null;
  /** The names of its parts, by their spelling. */
  private spellings = new Map<string, string>();
  private readonly bytes = new Map<string, Uint8Array>();
  private readonly trees = new Map<string, XmlElement>();
  private readonly changed = new Set<string>();
  private readonly links = new Map<string, Relationship[]>();
  private readonly defaults = new Map<string, string>([
    ["rels", RELATIONS_TYPE],
    ["xml", "application/xml"],
  ]);
  private readonly overrides = new Map<string, string>();
  /** Where the search for a free name goes on from, for each pattern. */
  private readonly nextFree = new Map<string, number>();

  /** Opens the bytes of a file; refuses what is not an Office file, or expands too much. */
  static open(file: Uint8Array): OfficePackage {
    const opened = new OfficePackage();
    try {
      const archive = new ArchiveZip(file);
      if (archive.membres.length > PARTS_MAX) throw refuse(`${archive.membres.length} parts`, "too_large");
      let expanded = 0;
      for (const entry of archive.membres) {
        expanded += entry.taille;
        const ratio = entry.taille / Math.max(1, entry.tailleCompressee);
        if (expanded > EXPANDED_MAX || (entry.taille > 10 * 1024 * 1024 && ratio > RATIO_MAX))
          throw refuse("it expands to too much data", "too_large");
      }
      const entries = new Map(
        archive.membres
          .filter((entry) => !entry.nom.endsWith("/"))
          .map((entry) => [entry.nom.replace(/^\/+/u, ""), entry]),
      );
      opened.source = { archive, file: Buffer.from(file.buffer, file.byteOffset, file.byteLength), entries };
      opened.spellings = new Map([...entries.keys()].map((name) => [spelling(name), name]));
    } catch (error) {
      if (error instanceof ErreurZip) throw refuse(error.message);
      throw error;
    }
    if (!opened.has(CONTENT_TYPES)) throw refuse("no content types");
    for (const type of childElements(parseXml(opened.text(CONTENT_TYPES)))) {
      const value = type.attributes["ContentType"] ?? "";
      if (type.name === "Default")
        opened.defaults.set((type.attributes["Extension"] ?? "").toLowerCase(), value);
      else
        opened.overrides.set(opened.named((type.attributes["PartName"] ?? "").replace(/^\/+/u, "")), value);
    }
    opened.forget(CONTENT_TYPES);
    return opened;
  }

  names(): string[] {
    return [...new Set([...(this.source?.entries.keys() ?? []), ...this.bytes.keys(), ...this.trees.keys()])];
  }

  has(name: string): boolean {
    return this.bytes.has(name) || this.trees.has(name) || (this.source?.entries.has(name) ?? false);
  }

  /** The part a name leads to, as the file spells it. */
  private named(name: string): string {
    return this.has(name) ? name : (this.spellings.get(spelling(name)) ?? name);
  }

  /** A part as the file it was opened from has it, unless it was replaced. */
  private original(name: string): Uint8Array | undefined {
    const entry = this.source?.entries.get(name);
    if (this.source === null || entry === undefined) return undefined;
    try {
      return this.source.archive.lire(entry);
    } catch (error) {
      if (error instanceof ErreurZip) throw refuse(error.message);
      throw error;
    }
  }

  /** The compressed bytes of a part left as it was. */
  private untouched(name: string): Uint8Array | undefined {
    const entry = this.source?.entries.get(name);
    if (!this.source || entry?.methode !== 8 || this.changed.has(name)) return undefined;
    const { file } = this.source;
    const start =
      entry.decalage + 30 + file.readUInt16LE(entry.decalage + 26) + file.readUInt16LE(entry.decalage + 28);
    return file.subarray(start, start + entry.tailleCompressee);
  }

  private forget(name: string): void {
    this.source?.entries.delete(name);
    this.trees.delete(name);
    this.bytes.delete(name);
    this.changed.delete(name);
  }

  contentType(name: string): string {
    return this.overrides.get(name) ?? this.defaults.get(extensionOf(name)) ?? "";
  }

  data(name: string): Uint8Array {
    const bytes = this.changed.has(name) ? undefined : (this.bytes.get(name) ?? this.original(name));
    if (bytes !== undefined) return bytes;
    const tree = this.trees.get(name);
    if (tree === undefined)
      throw new OfficeError(`the file is damaged (${name} is missing)`, { code: "bad_file" });
    return Buffer.from(xmlText(tree), "utf8");
  }

  /** The text of a part. */
  text(name: string): string {
    return decode(this.data(name));
  }

  /** The tree of a part, to read; a change made to it is written only after `edit`. */
  xml(name: string): XmlElement {
    let tree = this.trees.get(name);
    if (tree === undefined) {
      tree = parseXml(this.text(name));
      this.trees.set(name, tree);
    }
    return tree;
  }

  /** The tree of a part about to change: written back from the tree. */
  edit(name: string): XmlElement {
    const tree = this.xml(name);
    this.changed.add(name);
    return tree;
  }

  /** Adds or replaces a part. */
  set(name: string, content: XmlElement | Uint8Array, contentType?: string): string {
    this.forget(name);
    if (content instanceof Uint8Array) this.bytes.set(name, content);
    else {
      this.trees.set(name, content);
      this.changed.add(name);
    }
    const extension = extensionOf(name);
    if (contentType !== undefined) this.overrides.set(name, contentType);
    else if (!this.overrides.has(name) && !this.defaults.has(extension))
      this.defaults.set(extension, MEDIA_TYPES[extension] ?? "application/octet-stream");
    return name;
  }

  retype(name: string, contentType: string): void {
    this.overrides.set(name, contentType);
  }

  /** A free part name: `word/media/image{n}.png`. */
  free(pattern: string): string {
    for (let n = this.nextFree.get(pattern) ?? 1; ; n++) {
      const name = pattern.replace("{n}", String(n));
      if (this.has(name)) continue;
      this.nextFree.set(pattern, n);
      return name;
    }
  }

  /** Adds a picture once: the same bytes give the same part. */
  media(folder: string, bytes: Uint8Array, extension: string): string {
    for (const name of this.names()) {
      if (
        !name.startsWith(folder) ||
        (this.source?.entries.get(name)?.taille ?? bytes.length) !== bytes.length
      )
        continue;
      if (Buffer.compare(this.data(name), bytes) === 0) return name;
    }
    return this.set(this.free(`${folder}image{n}.${extension}`), bytes);
  }

  /** A copy of a part under a free name; what it leads to is shared, except parts of the kinds `own`, which are copied too. */
  copy(part: string, own: ReadonlySet<string>): string {
    const name = this.set(
      this.free(part.replace(/\d{0,9}(\.\w+)?$/u, "{n}$1")),
      this.data(part),
      this.overrides.get(part),
    );
    const list = this.relations(part).map((r) =>
      !r.external && own.has(r.kind) && this.has(r.target) ? { ...r, target: this.copy(r.target, own) } : r,
    );
    this.links.set(name, list);
    if (list.length > 0) this.touch(name);
    return name;
  }

  /** Relationships of a part ("" = of the package). */
  relations(of = ""): Relationship[] {
    let list = this.links.get(of);
    if (list === undefined) {
      const name = relationsPart(of);
      const folder = folderOf(of);
      list = !this.has(name)
        ? []
        : childElements(this.xml(name), "Relationship").map((r) => {
            const { Id = "", Type = "", Target = "", TargetMode = "" } = r.attributes;
            const external = TargetMode === "External";
            return {
              id: Id,
              type: Type,
              kind: Type.slice(Type.lastIndexOf("/") + 1),
              target: external || Target.startsWith("#") ? Target : this.named(resolve(folder, Target)),
              external,
            };
          });
      this.links.set(of, list);
    }
    return list;
  }

  /** Part a relationship id of `of` leads to; undefined when missing or external. */
  related(of: string, id: string | undefined): string | undefined {
    const found = this.relations(of).find((r) => r.id === id);
    return found && !found.external && this.has(found.target) ? found.target : undefined;
  }

  /** First part related to `of` by a relationship of this kind. */
  first(of: string, kind: string): string | undefined {
    return this.relations(of).find((r) => r.kind === kind && !r.external && this.has(r.target))?.target;
  }

  /** Links `of` to a part or an address; an identical link is reused. */
  relate(of: string, kind: string, target: string, external = false): string {
    const list = this.relations(of);
    const same = list.find((r) => r.kind === kind && r.target === target && r.external === external);
    if (same) return same.id;
    let n = list.length + 1;
    while (list.some((r) => r.id === `rId${n}`)) n += 1;
    const type = kind.includes("/") ? kind : (RELATION_TYPES[kind] ?? RELATIONS + kind);
    const link = { id: `rId${n}`, kind: type.slice(type.lastIndexOf("/") + 1), type, target, external };
    list.push(link);
    const part = relationsPart(of);
    if (this.changed.has(part)) this.xml(part).children.push(relationElement(folderOf(of), link));
    else this.touch(of);
    return link.id;
  }

  unrelate(of: string, id: string): void {
    const list = this.relations(of);
    const at = list.findIndex((r) => r.id === id);
    if (at < 0) return;
    list.splice(at, 1);
    this.touch(of);
  }

  /** Writes the relationships of a part again. */
  private touch(of: string): void {
    const links = this.relations(of).map((link) => relationElement(folderOf(of), link));
    this.set(relationsPart(of), x("Relationships", { xmlns: PACKAGE_RELATIONS }, links));
  }

  delete(name: string): void {
    for (const part of [name, relationsPart(name)]) {
      this.forget(part);
      this.overrides.delete(part);
    }
    this.nextFree.clear();
    this.links.delete(name);
  }

  /** Drops the links of a part its XML names no more; what only they led to goes when the file is pruned. */
  tidy(part: string): void {
    const named = new Set<string>();
    const visit = ({ attributes, children }: XmlElement): void => {
      for (const name in attributes) if (name.startsWith("r:")) named.add(attributes[name] ?? "");
      for (const node of children) if (typeof node !== "string") visit(node);
    };
    visit(this.xml(part));
    for (const { id, kind } of [...this.relations(part)])
      if (NAMED_LINKS.has(kind) && !named.has(id)) this.unrelate(part, id);
  }

  /** A template, a show or a file with macros becomes a plain file: Office refuses the others under a plain name. False when it was one already. */
  makePlain(): boolean {
    const main = this.first("", "officeDocument") ?? "";
    const type = this.contentType(main);
    const plain = PLAIN_TYPES.find(([kind]) => kind.test(type))?.[1];
    if (plain === undefined || type === plain) return false;
    this.retype(main, plain);
    const drop = (part: string): void => {
      const links = this.relations(part);
      this.delete(part);
      for (const { target, external } of links) if (!external && this.has(target)) drop(target);
    };
    for (const { id, kind, target } of [...this.relations(main)])
      if (MACROS.test(kind)) {
        this.unrelate(main, id);
        drop(target);
      }
    return true;
  }

  /** Deletes the parts no relationship reaches any more. */
  prune(): void {
    const reached = new Set<string>();
    const visit = (of: string): void => {
      reached.add(relationsPart(of));
      for (const link of this.relations(of))
        if (!link.external && this.has(link.target) && !reached.has(link.target)) {
          reached.add(link.target);
          visit(link.target);
        }
    };
    visit("");
    for (const name of this.names()) if (!reached.has(name)) this.delete(name);
  }

  /** The bytes of the file. */
  async write(): Promise<Uint8Array> {
    const names = this.names().sort((a, b) => rank(a) - rank(b));
    if (names.length >= PARTS_MAX)
      throw new OfficeError(`the file would hold ${names.length} parts, ${PARTS_MAX} at most`, {
        code: "too_large",
        fix: "make several files",
      });
    const types = x("Types", { xmlns: "http://schemas.openxmlformats.org/package/2006/content-types" }, [
      ...[...this.defaults].map(([Extension, ContentType]) => x("Default", { Extension, ContentType })),
      ...[...this.overrides]
        .filter(([name]) => this.has(name))
        .map(([name, ContentType]) => x("Override", { PartName: `/${name}`, ContentType })),
    ]);
    const entry = async (nom: string, donnees: Uint8Array, known?: Uint8Array) => {
      const stocke = known === undefined && /\.(?:png|jpe?g|gif|xlsx)$/iu.test(nom);
      const compresse = known ?? (!stocke && donnees.length > PIECE ? await compressed(donnees) : undefined);
      const made = { nom, donnees, dateHeure: ENTRY_DATE, attributsExternes: 0o644 << 16, stocke };
      return compresse ? { ...made, compresse } : made;
    };
    return ecrireZip([
      await entry(CONTENT_TYPES, Buffer.from(xmlText(types), "utf8")),
      ...(await Promise.all(names.map((name) => entry(name, this.data(name), this.untouched(name))))),
    ]);
  }
}

/** Package relationships first, then the parts, then the pictures: the order readers expect. */
const rank = (name: string): number =>
  name === "_rels/.rels" ? 0 : /\/(?:media|embeddings)\//u.test(name) ? 2 : 1;
