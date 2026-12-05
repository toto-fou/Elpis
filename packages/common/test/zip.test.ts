// SPDX-License-Identifier: MIT
/** packages/common/test/zip.test.ts — the texts of a refused archive member name it as JSON does, and a date before 1980 is refused. */
import { describe, expect, it } from "vitest";

import { ArchiveZip, ecrireZip, ErreurZip } from "../src/zip";
import type { EntreeZipEcrite } from "../src/zip";

const entry = (nom: string, an = 2024): EntreeZipEcrite => ({
  nom,
  donnees: Buffer.from("x"),
  dateHeure: [an, 1, 2, 3, 4, 6],
  attributsExternes: 0o600 << 16,
});

/** The archive of `entry(nom)` with the encryption bit set on its central directory record. */
function encrypted(nom: string): ArchiveZip {
  const octets = ecrireZip([entry(nom)]);
  const central = octets.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  octets.writeUInt16LE(octets.readUInt16LE(central + 8) | 0x1, central + 8);
  return new ArchiveZip(octets);
}

describe("zip texts", () => {
  it("an encrypted member is refused with its name written as JSON", () => {
    const zip = encrypted("dossier/é.txt");
    const [membre] = zip.membres;
    if (membre === undefined) throw new Error("no member");
    expect(() => zip.lire(membre)).toThrow(ErreurZip);
    expect(() => zip.lire(membre)).toThrow(
      'File "dossier/é.txt" is encrypted, password required for extraction',
    );
  });

  it("a date before 1980 is refused with a plain Error", () => {
    let thrown: unknown = null;
    try {
      ecrireZip([entry("a.txt", 1979)]);
    } catch (e) {
      thrown = e;
    }
    if (!(thrown instanceof Error)) throw new Error("nothing thrown");
    expect(Object.getPrototypeOf(thrown)).toBe(Error.prototype);
    expect(thrown.message).toBe("ZIP does not support timestamps before 1980");
  });
});
