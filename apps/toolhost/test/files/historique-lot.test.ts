// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files/historique-lot.test.ts — an upload's history noted at once: one index rewrite for the batch, a path written twice keeps both versions, an unreadable entry is left alone, data that does not compress is stored as is. */
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { currentSession, dossierCompte, getBlob, recordWrites, shaOf } from "../../src/files/historique";
import { dossierTemporaire } from "./aides";

const ecritures = vi.hoisted(() => ({ index: 0 }));

vi.mock("node:fs", async (orig) => {
  const reel = await orig<typeof import("node:fs")>();
  return {
    ...reel,
    writeFileSync: (...a: Parameters<typeof reel.writeFileSync>) => {
      if (typeof a[0] === "string" && path.basename(a[0]).startsWith("index.json.")) ecritures.index++;
      return reel.writeFileSync(...a);
    },
  };
});

let racine: string;
let nettoyer: () => void;

beforeEach(() => {
  [racine, nettoyer] = dossierTemporaire("elpis-historique-lot-");
  vi.stubEnv("APP_FILE_HISTORY_DIR", racine);
  ecritures.index = 0;
});

afterEach(() => {
  vi.unstubAllEnvs();
  nettoyer();
});

const texte = (s: string): Buffer => Buffer.from(s.repeat(50));

async function index(uid: number): Promise<Record<string, { versions: { sha: string | null }[] } | number>> {
  return JSON.parse(
    readFileSync(path.join(dossierCompte(uid), await currentSession(uid), "index.json"), "utf-8"),
  );
}

describe("history of an upload", () => {
  it("40 files noted with one index rewrite, each with its version", async () => {
    const lot = Array.from({ length: 40 }, (_, i) => ({
      rel: `src/f${i}.ts`,
      avant: null,
      apres: texte(`f${i} `),
    }));
    await recordWrites(5, lot, "upload");
    expect(ecritures.index).toBe(1);
    const idx = await index(5);
    expect(Object.keys(idx)).toHaveLength(40);
    expect((idx["src/f7.ts"] as { versions: { sha: string }[] }).versions.map((v) => v.sha)).toEqual([
      shaOf(texte("f7 ")),
    ]);
  });

  it("a path written twice in one batch keeps both versions", async () => {
    await recordWrites(
      5,
      [
        { rel: "a.txt", avant: null, apres: texte("un ") },
        { rel: "b.txt", avant: null, apres: texte("b ") },
        { rel: "a.txt", avant: texte("un "), apres: texte("deux ") },
      ],
      "upload",
    );
    const a = (await index(5))["a.txt"] as { versions: { sha: string }[] };
    expect(a.versions.map((v) => v.sha)).toEqual([shaOf(texte("un ")), shaOf(texte("deux "))]);
  });

  it("an unreadable entry is left as it is; the rest of the batch is noted", async () => {
    await recordWrites(6, [{ rel: "x.txt", avant: null, apres: texte("x ") }], "upload");
    const p = path.join(dossierCompte(6), await currentSession(6), "index.json");
    writeFileSync(p, JSON.stringify({ ...JSON.parse(readFileSync(p, "utf-8")), "casse.txt": 5 }));
    await recordWrites(
      6,
      [
        { rel: "casse.txt", avant: null, apres: texte("c ") },
        { rel: "y.txt", avant: null, apres: texte("y ") },
      ],
      "upload",
    );
    const idx = await index(6);
    expect([idx["casse.txt"], Object.keys(idx).sort()]).toEqual([5, ["casse.txt", "x.txt", "y.txt"]]);
  });

  it("data that does not compress is stored as is (zlib level 0), text deflated; both read back", async () => {
    const photo = randomBytes(200 * 1024);
    const notes = texte("une ligne de notes ");
    await recordWrites(
      8,
      [
        { rel: "photo.jpg", avant: null, apres: photo },
        { rel: "notes.md", avant: null, apres: notes },
      ],
      "upload",
    );
    const blobs = path.join(dossierCompte(8), await currentSession(8), "blobs");
    const entete = (b: Buffer): string =>
      readFileSync(path.join(blobs, shaOf(b) as string))
        .subarray(0, 2)
        .toString("hex");
    expect([entete(photo), entete(notes)]).toEqual(["7801", "789c"]);
    expect([
      (await getBlob(8, shaOf(photo)))?.equals(photo),
      (await getBlob(8, shaOf(notes)))?.equals(notes),
    ]).toEqual([true, true]);
  });
});
