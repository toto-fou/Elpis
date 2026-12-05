// SPDX-License-Identifier: MIT
/** packages/common/test/mimetypes.test.ts — `TypesMime` gives the type of a file name as CPython 3.13's `mimetypes.MimeTypes().guess_type` does (recording). */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { contentTypeOf, TypesMime } from "../src/mimetypes";

type Attendu = [string | null, string | null] | { erreur: string };

const V = JSON.parse(readFileSync(new URL("./vecteurs/mimetypes.json", import.meta.url), "utf-8")) as {
  defaut: { url: string; strict: boolean; attendu: Attendu }[];
  lecture: { contenu: string; cas: { url: string; attendu: Attendu }[] };
};

/** A recorded row with a scheme (`ab:`, `http:`, `data:`) reads a URL; only file names are read. */
const isFileName = (url: string): boolean => !url.includes(":");

describe("mimetypes de CPython 3.13", () => {
  it("default tables: every known extension, suffixes and encodings of a file name", () => {
    const db = new TypesMime();
    const rows = V.defaut.filter((c) => isFileName(c.url));
    const gaps = rows.filter(
      (c) => JSON.stringify(db.typeDeFichier(c.url, c.strict)) !== JSON.stringify(c.attendu),
    );
    expect(gaps).toEqual([]);
    expect(rows.length).toBeGreaterThan(390);
  });

  it("fichier mime.types lu comme `read` : commentaires, sauts de ligne universels, extension remplacée", () => {
    const db = new TypesMime();
    db.lire(V.lecture.contenu);
    for (const c of V.lecture.cas) expect(db.typeDeFichier(c.url, true), c.url).toEqual(c.attendu);
  });

  it("contentTypeOf: the type of a file by the extension of its name, a name never read as a URL", () => {
    expect(contentTypeOf("a.html")).toMatch(/html/u);
    expect(contentTypeOf("rapport.PDF")).toBe("application/pdf");
    expect(contentTypeOf("notes.txt")).toBe("text/plain");
    expect(contentTypeOf("a.tar.gz")).toBe("application/x-tar");
    expect(contentTypeOf("a.svgz")).toBe("image/svg+xml");
    expect(contentTypeOf("data:x,y.png")).toBe("image/png");
    expect(contentTypeOf("ab:.png")).toBe("image/png");
    expect(contentTypeOf("Makefile")).toBeNull();
    expect(contentTypeOf(".bashrc")).toBeNull();
    expect(contentTypeOf("a.inconnu-de-tous")).toBeNull();
  });
});
